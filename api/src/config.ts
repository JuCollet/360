// Configuration lue dans l'environnement au démarrage ; échoue tôt si une valeur manque.

function requise(nom: string): string {
  const v = process.env[nom];
  if (!v) throw new Error(`Variable d'environnement manquante : ${nom}`);
  return v;
}

const urlPublique = new URL(process.env.PUBLIC_URL ?? "http://localhost:4321");
const authDev = process.env.AUTH_DEV === "1";
if (authDev && urlPublique.protocol === "https:") {
  throw new Error("AUTH_DEV ne doit jamais être activé sur une URL publique en HTTPS");
}

export const config = {
  port: Number(process.env.PORT ?? 8787),
  databaseUrl: requise("DATABASE_URL"),
  urlPublique,
  /** Origine attendue dans l'en-tête Origin des requêtes qui modifient des données. */
  origine: urlPublique.origin,
  https: urlPublique.protocol === "https:",
  google: {
    clientId: authDev ? (process.env.GOOGLE_CLIENT_ID ?? "") : requise("GOOGLE_CLIENT_ID"),
    clientSecret: authDev ? (process.env.GOOGLE_CLIENT_SECRET ?? "") : requise("GOOGLE_CLIENT_SECRET"),
  },
  /** Clé HMAC qui signe le cookie temporaire du flux OAuth (state, nonce, PKCE). */
  secret: requise("SESSION_SECRET"),
  authDev,
  dureeSessionJours: 90,
};

export const urlRetourGoogle = new URL("/api/auth/callback", config.urlPublique).toString();
