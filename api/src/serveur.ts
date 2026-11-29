// API de 360° : connexion Google, session par cookie et progression des cours.
import http from "node:http";
import { config } from "./config.ts";
import {
  COOKIE_FLUX, COOKIE_SESSION, debuterConnexion, deballerFlux, hacherJeton, nouveauJetonSession, retourSur, terminerConnexion,
} from "./auth.ts";
import {
  creerSession, enregistrerUtilisateur, fusionnerProgression, lireProgressionUtilisateur, migrer, pool,
  purgerSessionsExpirees, supprimerSession, utilisateurDeSession, type Utilisateur,
} from "./db.ts";
import { lireProgression } from "./progression.ts";

const TAILLE_MAX_CORPS = 256 * 1024;

class ErreurHttp extends Error {
  statut: number;
  constructor(statut: number, message: string) {
    super(message);
    this.statut = statut;
  }
}

function lireCookies(req: http.IncomingMessage): Record<string, string> {
  const resultat: Record<string, string> = {};
  for (const morceau of (req.headers.cookie ?? "").split(";")) {
    const i = morceau.indexOf("=");
    if (i > 0) resultat[morceau.slice(0, i).trim()] = decodeURIComponent(morceau.slice(i + 1).trim());
  }
  return resultat;
}

function cookie(nom: string, valeur: string, maxAgeSecondes: number) {
  const attributs = [`${nom}=${encodeURIComponent(valeur)}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeSecondes}`];
  if (config.https) attributs.push("Secure");
  return attributs.join("; ");
}

function envoyerJson(res: http.ServerResponse, statut: number, corps: unknown) {
  res.writeHead(statut, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(corps));
}

function rediriger(res: http.ServerResponse, url: string, cookies: string[] = []) {
  res.writeHead(302, { location: url, "set-cookie": cookies, "cache-control": "no-store" });
  res.end();
}

async function lireCorpsJson(req: http.IncomingMessage): Promise<unknown> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new ErreurHttp(415, "JSON attendu");
  const morceaux: Buffer[] = [];
  let taille = 0;
  for await (const m of req) {
    taille += m.length;
    if (taille > TAILLE_MAX_CORPS) throw new ErreurHttp(413, "corps trop volumineux");
    morceaux.push(m);
  }
  try {
    return JSON.parse(Buffer.concat(morceaux).toString("utf8"));
  } catch {
    throw new ErreurHttp(400, "JSON invalide");
  }
}

/** Les requêtes qui modifient des données doivent venir du site lui-même (en plus de SameSite=Lax). */
function verifierOrigine(req: http.IncomingMessage) {
  if (req.headers.origin !== config.origine) throw new ErreurHttp(403, "origine refusée");
}

async function utilisateurConnecte(req: http.IncomingMessage): Promise<Utilisateur | null> {
  const jeton = lireCookies(req)[COOKIE_SESSION];
  return jeton ? utilisateurDeSession(hacherJeton(jeton)) : null;
}

async function exigerUtilisateur(req: http.IncomingMessage): Promise<Utilisateur> {
  const u = await utilisateurConnecte(req);
  if (!u) throw new ErreurHttp(401, "non connecté");
  return u;
}

async function ouvrirSession(res: http.ServerResponse, utilisateur: Utilisateur, retour: string) {
  const { jeton, hash } = nouveauJetonSession();
  await creerSession(hash, utilisateur.id);
  rediriger(res, retour, [cookie(COOKIE_SESSION, jeton, config.dureeSessionJours * 86_400), cookie(COOKIE_FLUX, "", 0)]);
}

async function traiter(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? "/", config.urlPublique);
  const route = `${req.method} ${url.pathname}`;

  switch (route) {
    case "GET /api/sante": {
      await pool.query("SELECT 1");
      return envoyerJson(res, 200, { ok: true });
    }

    case "GET /api/auth/google": {
      if (!config.google.clientId) throw new ErreurHttp(503, "connexion Google non configurée");
      const { url: destination, cookie: flux } = debuterConnexion(retourSur(url.searchParams.get("retour")));
      return rediriger(res, destination, [cookie(COOKIE_FLUX, flux, 600)]);
    }

    case "GET /api/auth/callback": {
      const etat = deballerFlux(lireCookies(req)[COOKIE_FLUX]);
      const code = url.searchParams.get("code");
      if (!etat || !code || url.searchParams.get("state") !== etat.state) {
        // Annulation par l'utilisateur, flux expiré ou state falsifié : retour au site sans session.
        return rediriger(res, "/?connexion=echec", [cookie(COOKIE_FLUX, "", 0)]);
      }
      const identite = await terminerConnexion(code, etat);
      const utilisateur = await enregistrerUtilisateur(identite.sub, identite.email, identite.nom, identite.photo);
      return ouvrirSession(res, utilisateur, etat.retour);
    }

    case "GET /api/auth/dev": {
      // Connexion factice pour le développement local uniquement (refusée en HTTPS par la configuration).
      if (!config.authDev) throw new ErreurHttp(404, "introuvable");
      const email = url.searchParams.get("email") ?? "dev@exemple.test";
      const utilisateur = await enregistrerUtilisateur(`dev:${email}`, email, "Compte de développement", null);
      return ouvrirSession(res, utilisateur, retourSur(url.searchParams.get("retour")));
    }

    case "POST /api/auth/deconnexion": {
      verifierOrigine(req);
      const jeton = lireCookies(req)[COOKIE_SESSION];
      if (jeton) await supprimerSession(hacherJeton(jeton));
      res.writeHead(204, { "set-cookie": cookie(COOKIE_SESSION, "", 0) });
      return res.end();
    }

    case "GET /api/moi": {
      const u = await exigerUtilisateur(req);
      return envoyerJson(res, 200, { nom: u.nom, email: u.email, photo: u.photo });
    }

    case "GET /api/progression": {
      const u = await exigerUtilisateur(req);
      return envoyerJson(res, 200, await lireProgressionUtilisateur(u.id));
    }

    case "POST /api/progression": {
      verifierOrigine(req);
      const u = await exigerUtilisateur(req);
      let recue;
      try {
        recue = lireProgression(await lireCorpsJson(req));
      } catch (e) {
        if (e instanceof ErreurHttp) throw e;
        throw new ErreurHttp(422, (e as Error).message);
      }
      return envoyerJson(res, 200, await fusionnerProgression(u.id, recue));
    }

    default:
      throw new ErreurHttp(404, "introuvable");
  }
}

const serveur = http.createServer((req, res) => {
  traiter(req, res).catch((e) => {
    if (res.headersSent) return res.destroy();
    if (e instanceof ErreurHttp) return envoyerJson(res, e.statut, { erreur: e.message });
    console.error(`${req.method} ${req.url}`, e);
    envoyerJson(res, 500, { erreur: "erreur interne" });
  });
});

await migrer();
setInterval(() => purgerSessionsExpirees().catch((e) => console.error("purge des sessions", e)), 6 * 3_600_000).unref();
serveur.listen(config.port, () => console.log(`API 360° sur le port ${config.port} (site : ${config.origine})`));

// Arrêt propre sur SIGTERM : on cesse d'accepter des connexions, on termine l'en-cours puis on ferme la base.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    serveur.close(() => pool.end().finally(() => process.exit(0)));
    serveur.closeIdleConnections();
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
