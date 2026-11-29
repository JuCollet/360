// Configuration read from the environment at startup; fails fast when a value is missing.

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable: ${name}`);
  return value;
}

const publicUrl = new URL(process.env.PUBLIC_URL ?? "http://localhost:4321");
const devAuth = process.env.AUTH_DEV === "1";
if (devAuth && publicUrl.protocol === "https:") {
  throw new Error("AUTH_DEV must never be enabled on a public HTTPS URL");
}

export const config = {
  port: Number(process.env.PORT ?? 8787),
  databaseUrl: required("DATABASE_URL"),
  publicUrl,
  /** Origin expected in the Origin header of requests that change data. */
  origin: publicUrl.origin,
  https: publicUrl.protocol === "https:",
  google: {
    clientId: devAuth ? (process.env.GOOGLE_CLIENT_ID ?? "") : required("GOOGLE_CLIENT_ID"),
    clientSecret: devAuth ? (process.env.GOOGLE_CLIENT_SECRET ?? "") : required("GOOGLE_CLIENT_SECRET"),
  },
  /** HMAC key signing the short-lived OAuth flow cookie (state, nonce, PKCE verifier). */
  secret: required("SESSION_SECRET"),
  devAuth,
  sessionDays: 90,
};

export const googleRedirectUri = new URL("/api/auth/callback", config.publicUrl).toString();
