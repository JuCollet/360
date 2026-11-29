import pg from "pg";
import { config } from "./config.ts";
import { vide, type Progression } from "./progression.ts";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

/** Schéma créé au démarrage (idempotent) : suffisant tant que le modèle reste aussi simple. */
export async function migrer() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS utilisateurs (
      id            bigserial PRIMARY KEY,
      google_sub    text NOT NULL UNIQUE,
      email         text NOT NULL,
      nom           text,
      photo         text,
      cree_le       timestamptz NOT NULL DEFAULT now(),
      vu_le         timestamptz NOT NULL DEFAULT now(),
      dernier_cours integer,
      dernier_le    timestamptz
    );
    CREATE TABLE IF NOT EXISTS sessions (
      jeton_hash     bytea PRIMARY KEY,
      utilisateur_id bigint NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
      cree_le        timestamptz NOT NULL DEFAULT now(),
      expire_le      timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_utilisateur ON sessions (utilisateur_id);
    CREATE TABLE IF NOT EXISTS validations (
      utilisateur_id bigint NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
      cours          integer NOT NULL,
      score          smallint NOT NULL CHECK (score BETWEEN 0 AND 5),
      valide_le      timestamptz NOT NULL,
      PRIMARY KEY (utilisateur_id, cours)
    );
    CREATE TABLE IF NOT EXISTS ouvertures (
      utilisateur_id bigint NOT NULL REFERENCES utilisateurs(id) ON DELETE CASCADE,
      cours          integer NOT NULL,
      ouvert_le      timestamptz NOT NULL,
      PRIMARY KEY (utilisateur_id, cours)
    );
  `);
}

export type Utilisateur = { id: string; email: string; nom: string | null; photo: string | null };

export async function enregistrerUtilisateur(sub: string, email: string, nom: string | null, photo: string | null): Promise<Utilisateur> {
  const { rows } = await pool.query(
    `INSERT INTO utilisateurs (google_sub, email, nom, photo) VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, nom = EXCLUDED.nom, photo = EXCLUDED.photo, vu_le = now()
     RETURNING id, email, nom, photo`,
    [sub, email, nom, photo],
  );
  return rows[0];
}

export async function creerSession(jetonHash: Buffer, utilisateurId: string) {
  await pool.query(
    `INSERT INTO sessions (jeton_hash, utilisateur_id, expire_le) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [jetonHash, utilisateurId, config.dureeSessionJours],
  );
}

export async function utilisateurDeSession(jetonHash: Buffer): Promise<Utilisateur | null> {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.nom, u.photo FROM sessions s JOIN utilisateurs u ON u.id = s.utilisateur_id
     WHERE s.jeton_hash = $1 AND s.expire_le > now()`,
    [jetonHash],
  );
  return rows[0] ?? null;
}

export async function supprimerSession(jetonHash: Buffer) {
  await pool.query(`DELETE FROM sessions WHERE jeton_hash = $1`, [jetonHash]);
}

export async function purgerSessionsExpirees() {
  await pool.query(`DELETE FROM sessions WHERE expire_le <= now()`);
}

export async function lireProgressionUtilisateur(utilisateurId: string, client: pg.PoolClient | pg.Pool = pool): Promise<Progression> {
  const p = vide();
  const [v, o, u] = await Promise.all([
    client.query(`SELECT cours, score, valide_le FROM validations WHERE utilisateur_id = $1`, [utilisateurId]),
    client.query(`SELECT cours, ouvert_le FROM ouvertures WHERE utilisateur_id = $1`, [utilisateurId]),
    client.query(`SELECT dernier_cours, dernier_le FROM utilisateurs WHERE id = $1`, [utilisateurId]),
  ]);
  for (const r of v.rows) p.valides[r.cours] = { score: r.score, date: r.valide_le.toISOString() };
  for (const r of o.rows) p.ouverts[r.cours] = r.ouvert_le.toISOString();
  if (u.rows[0]?.dernier_cours != null) {
    p.dernier = u.rows[0].dernier_cours;
    p.dernierLe = u.rows[0].dernier_le?.toISOString() ?? null;
  }
  return p;
}

/** Fusionne la progression reçue dans celle de l'utilisateur (meilleur score, première ouverture, dernier cours récent). */
export async function fusionnerProgression(utilisateurId: string, recue: Progression): Promise<Progression> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [cours, { score, date }] of Object.entries(recue.valides)) {
      await client.query(
        `INSERT INTO validations (utilisateur_id, cours, score, valide_le) VALUES ($1, $2, $3, $4)
         ON CONFLICT (utilisateur_id, cours) DO UPDATE
         SET score = EXCLUDED.score, valide_le = EXCLUDED.valide_le
         WHERE EXCLUDED.score > validations.score
            OR (EXCLUDED.score = validations.score AND EXCLUDED.valide_le < validations.valide_le)`,
        [utilisateurId, Number(cours), score, date],
      );
    }
    for (const [cours, date] of Object.entries(recue.ouverts)) {
      await client.query(
        `INSERT INTO ouvertures (utilisateur_id, cours, ouvert_le) VALUES ($1, $2, $3)
         ON CONFLICT (utilisateur_id, cours) DO UPDATE SET ouvert_le = LEAST(ouvertures.ouvert_le, EXCLUDED.ouvert_le)`,
        [utilisateurId, Number(cours), date],
      );
    }
    if (recue.dernier != null) {
      await client.query(
        `UPDATE utilisateurs SET dernier_cours = $2, dernier_le = $3
         WHERE id = $1 AND (dernier_le IS NULL OR dernier_le < $3)`,
        [utilisateurId, recue.dernier, recue.dernierLe],
      );
    }
    const resultat = await lireProgressionUtilisateur(utilisateurId, client);
    await client.query("COMMIT");
    return resultat;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
