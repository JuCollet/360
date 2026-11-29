// 360° API: Google sign-in, cookie session and course progress.
import http from "node:http";
import { config } from "./config.ts";
import {
  FLOW_COOKIE, SESSION_COOKIE, finishSignIn, hashToken, newSessionToken, openFlowState, safeReturnPath, startSignIn,
} from "./auth.ts";
import {
  createSession, deleteExpiredSessions, deleteSession, findSessionUser, mergeUserProgress, migrate, pool,
  readUserProgress, upsertUser, type User,
} from "./db.ts";
import { parseProgress } from "./progress.ts";

const MAX_BODY_BYTES = 256 * 1024;

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function readCookies(req: http.IncomingMessage): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) cookies[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return cookies;
}

function cookie(name: string, value: string, maxAgeSeconds: number) {
  const attributes = [`${name}=${encodeURIComponent(value)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSeconds}`];
  if (config.https) attributes.push("Secure");
  return attributes.join("; ");
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

function redirect(res: http.ServerResponse, url: string, cookies: string[] = []) {
  res.writeHead(302, { location: url, "set-cookie": cookies, "cache-control": "no-store" });
  res.end();
}

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new HttpError(415, "JSON expected");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "body too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "invalid JSON");
  }
}

/** Requests that change data must come from the site itself (on top of SameSite=Lax). */
function checkOrigin(req: http.IncomingMessage) {
  if (req.headers.origin !== config.origin) throw new HttpError(403, "origin not allowed");
}

async function currentUser(req: http.IncomingMessage): Promise<User | null> {
  const token = readCookies(req)[SESSION_COOKIE];
  return token ? findSessionUser(hashToken(token)) : null;
}

async function requireUser(req: http.IncomingMessage): Promise<User> {
  const user = await currentUser(req);
  if (!user) throw new HttpError(401, "not signed in");
  return user;
}

async function openSession(res: http.ServerResponse, user: User, returnTo: string) {
  const { token, hash } = newSessionToken();
  await createSession(hash, user.id);
  redirect(res, returnTo, [cookie(SESSION_COOKIE, token, config.sessionDays * 86_400), cookie(FLOW_COOKIE, "", 0)]);
}

async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? "/", config.publicUrl);
  const route = `${req.method} ${url.pathname}`;

  switch (route) {
    case "GET /api/health": {
      await pool.query("SELECT 1");
      return sendJson(res, 200, { ok: true });
    }

    case "GET /api/auth/google": {
      if (!config.google.clientId) throw new HttpError(503, "Google sign-in is not configured");
      const { url: destination, cookie: flowCookie } = startSignIn(safeReturnPath(url.searchParams.get("returnTo")));
      return redirect(res, destination, [cookie(FLOW_COOKIE, flowCookie, 600)]);
    }

    case "GET /api/auth/callback": {
      const flow = openFlowState(readCookies(req)[FLOW_COOKIE]);
      const code = url.searchParams.get("code");
      if (!flow || !code || url.searchParams.get("state") !== flow.state) {
        // Cancelled by the user, expired flow or forged state: back to the site without a session.
        return redirect(res, "/?signin=failed", [cookie(FLOW_COOKIE, "", 0)]);
      }
      const identity = await finishSignIn(code, flow);
      const user = await upsertUser(identity.sub, identity.email, identity.name, identity.picture);
      return openSession(res, user, flow.returnTo);
    }

    case "GET /api/auth/dev": {
      // Fake sign-in for local development only (refused over HTTPS by the configuration).
      if (!config.devAuth) throw new HttpError(404, "not found");
      const email = url.searchParams.get("email") ?? "dev@example.test";
      const user = await upsertUser(`dev:${email}`, email, "Development account", null);
      return openSession(res, user, safeReturnPath(url.searchParams.get("returnTo")));
    }

    case "POST /api/auth/logout": {
      checkOrigin(req);
      const token = readCookies(req)[SESSION_COOKIE];
      if (token) await deleteSession(hashToken(token));
      res.writeHead(204, { "set-cookie": cookie(SESSION_COOKIE, "", 0) });
      return res.end();
    }

    case "GET /api/me": {
      const user = await requireUser(req);
      return sendJson(res, 200, { name: user.name, email: user.email, picture: user.picture });
    }

    case "GET /api/progress": {
      const user = await requireUser(req);
      return sendJson(res, 200, await readUserProgress(user.id));
    }

    case "POST /api/progress": {
      checkOrigin(req);
      const user = await requireUser(req);
      let received;
      try {
        received = parseProgress(await readJsonBody(req));
      } catch (e) {
        if (e instanceof HttpError) throw e;
        throw new HttpError(422, (e as Error).message);
      }
      return sendJson(res, 200, await mergeUserProgress(user.id, received));
    }

    default:
      throw new HttpError(404, "not found");
  }
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    if (res.headersSent) return res.destroy();
    if (e instanceof HttpError) return sendJson(res, e.status, { error: e.message });
    console.error(`${req.method} ${req.url}`, e);
    sendJson(res, 500, { error: "internal error" });
  });
});

await migrate();
setInterval(() => deleteExpiredSessions().catch((e) => console.error("session cleanup", e)), 6 * 3_600_000).unref();
server.listen(config.port, () => console.log(`360° API listening on port ${config.port} (site: ${config.origin})`));

// Graceful shutdown on SIGTERM: stop accepting connections, finish in-flight requests, then close the pool.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    server.close(() => pool.end().finally(() => process.exit(0)));
    server.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
