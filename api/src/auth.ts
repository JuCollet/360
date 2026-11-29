// Connexion avec Google (OpenID Connect, flux par code d'autorisation avec PKCE) et sessions par cookie.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { config, urlRetourGoogle } from "./config.ts";

const GOOGLE_AUTORISATION = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_JETON = "https://oauth2.googleapis.com/token";
const GOOGLE_CLES = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));
const GOOGLE_EMETTEURS = ["https://accounts.google.com", "accounts.google.com"];

/** Préfixe __Host- en HTTPS : cookie lié à l'hôte exact, Secure et Path=/ obligatoires. */
export const COOKIE_SESSION = config.https ? "__Host-session" : "session";
export const COOKIE_FLUX = config.https ? "__Host-oauth" : "oauth";

const aleatoire = (octets = 32) => randomBytes(octets).toString("base64url");
export const hacherJeton = (jeton: string) => createHash("sha256").update(jeton).digest();

export function nouveauJetonSession() {
  const jeton = aleatoire(32);
  return { jeton, hash: hacherJeton(jeton) };
}

// Cookie du flux OAuth : contenu signé par HMAC, valable dix minutes.
type EtatFlux = { state: string; nonce: string; verifier: string; retour: string; expire: number };

function signer(valeur: string) {
  return createHmac("sha256", config.secret).update(valeur).digest("base64url");
}

export function emballerFlux(etat: EtatFlux) {
  const charge = Buffer.from(JSON.stringify(etat)).toString("base64url");
  return `${charge}.${signer(charge)}`;
}

export function deballerFlux(valeur: string | undefined): EtatFlux | null {
  if (!valeur) return null;
  const [charge, signature] = valeur.split(".");
  if (!charge || !signature) return null;
  const attendue = Buffer.from(signer(charge));
  const recue = Buffer.from(signature);
  if (attendue.length !== recue.length || !timingSafeEqual(attendue, recue)) return null;
  const etat = JSON.parse(Buffer.from(charge, "base64url").toString()) as EtatFlux;
  return etat.expire > Date.now() ? etat : null;
}

/** N'accepte qu'un chemin local du site, pour éviter toute redirection ouverte. */
export function retourSur(chemin: unknown): string {
  return typeof chemin === "string" && /^\/(?![/\\])[\w\-./%?=&#]*$/.test(chemin) ? chemin : "/";
}

export function debuterConnexion(retour: string) {
  const etat: EtatFlux = { state: aleatoire(), nonce: aleatoire(), verifier: aleatoire(48), retour, expire: Date.now() + 10 * 60_000 };
  const challenge = createHash("sha256").update(etat.verifier).digest("base64url");
  const url = new URL(GOOGLE_AUTORISATION);
  url.search = new URLSearchParams({
    client_id: config.google.clientId,
    redirect_uri: urlRetourGoogle,
    response_type: "code",
    scope: "openid email profile",
    state: etat.state,
    nonce: etat.nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return { url: url.toString(), cookie: emballerFlux(etat) };
}

export type IdentiteGoogle = { sub: string; email: string; nom: string | null; photo: string | null };

/** Échange le code contre un ID token et vérifie signature, émetteur, audience, expiration et nonce. */
export async function terminerConnexion(code: string, etat: EtatFlux): Promise<IdentiteGoogle> {
  const reponse = await fetch(GOOGLE_JETON, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.google.clientId,
      client_secret: config.google.clientSecret,
      code,
      code_verifier: etat.verifier,
      grant_type: "authorization_code",
      redirect_uri: urlRetourGoogle,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!reponse.ok) throw new Error(`Échange du code refusé par Google (${reponse.status})`);
  const { id_token: idToken } = (await reponse.json()) as { id_token?: string };
  if (!idToken) throw new Error("Réponse de Google sans id_token");

  const { payload } = await jwtVerify(idToken, GOOGLE_CLES, {
    issuer: GOOGLE_EMETTEURS,
    audience: config.google.clientId,
    algorithms: ["RS256"],
  });
  if (payload.nonce !== etat.nonce) throw new Error("nonce invalide");
  if (typeof payload.sub !== "string" || typeof payload.email !== "string" || payload.email_verified !== true) {
    throw new Error("identité Google incomplète ou e-mail non vérifié");
  }
  return {
    sub: payload.sub,
    email: payload.email,
    nom: typeof payload.name === "string" ? payload.name : null,
    photo: typeof payload.picture === "string" ? payload.picture : null,
  };
}
