// Google sign-in (OpenID Connect, authorization code flow with PKCE) and cookie sessions.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { config, googleRedirectUri } from "./config.ts";

const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_KEYS = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

/** __Host- prefix over HTTPS: cookie bound to the exact host, Secure and Path=/ mandatory. */
export const SESSION_COOKIE = config.https ? "__Host-session" : "session";
export const FLOW_COOKIE = config.https ? "__Host-oauth" : "oauth";

const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const hashToken = (token: string) => createHash("sha256").update(token).digest();

export function newSessionToken() {
  const token = randomToken(32);
  return { token, hash: hashToken(token) };
}

// OAuth flow cookie: HMAC-signed content, valid for ten minutes.
type FlowState = { state: string; nonce: string; verifier: string; returnTo: string; expiresAt: number };

function sign(value: string) {
  return createHmac("sha256", config.secret).update(value).digest("base64url");
}

export function sealFlowState(flow: FlowState) {
  const payload = Buffer.from(JSON.stringify(flow)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function openFlowState(value: string | undefined): FlowState | null {
  if (!value) return null;
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = Buffer.from(sign(payload));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return null;
  const flow = JSON.parse(Buffer.from(payload, "base64url").toString()) as FlowState;
  return flow.expiresAt > Date.now() ? flow : null;
}

/** Only accepts a local path on the site, to prevent open redirects. */
export function safeReturnPath(path: unknown): string {
  return typeof path === "string" && /^\/(?![/\\])[\w\-./%?=&#]*$/.test(path) ? path : "/";
}

export function startSignIn(returnTo: string) {
  const flow: FlowState = {
    state: randomToken(),
    nonce: randomToken(),
    verifier: randomToken(48),
    returnTo,
    expiresAt: Date.now() + 10 * 60_000,
  };
  const challenge = createHash("sha256").update(flow.verifier).digest("base64url");
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.search = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: googleRedirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: flow.state,
    nonce: flow.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: sealFlowState(flow) };
}

export type GoogleIdentity = { sub: string; email: string; name: string | null; picture: string | null };

/** Exchanges the code for an ID token and checks signature, issuer, audience, expiry and nonce. */
export async function finishSignIn(code: string, flow: FlowState): Promise<GoogleIdentity> {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      code,
      code_verifier: flow.verifier,
      grant_type: "authorization_code",
      redirect_uri: googleRedirectUri,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Google rejected the code exchange (${response.status})`);
  const { id_token: idToken } = (await response.json()) as { id_token?: string };
  if (!idToken) throw new Error("Google response without id_token");

  const { payload } = await jwtVerify(idToken, GOOGLE_KEYS, {
    issuer: GOOGLE_ISSUERS,
    audience: config.google.clientId,
    algorithms: ["RS256"],
  });
  if (payload.nonce !== flow.nonce) throw new Error("invalid nonce");
  if (typeof payload.sub !== "string" || typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("incomplete Google identity or unverified email");
  }
  return {
    sub: payload.sub,
    email: payload.email,
    name: typeof payload.name === "string" ? payload.name : null,
    picture: typeof payload.picture === "string" ? payload.picture : null,
  };
}
