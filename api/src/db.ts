import pg from "pg";
import { config } from "./config.ts";
import { emptyProgress, parseKey, progressKey, type Progress } from "./progress.ts";

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });

/**
 * Renames the schema created by the first release (French names) to English names, in place and
 * without data loss. Runs once: it does nothing when the old tables are absent.
 */
const RENAME_LEGACY_SCHEMA = `
  DO $$
  BEGIN
    IF to_regclass('public.utilisateurs') IS NOT NULL AND to_regclass('public.users') IS NULL THEN
      ALTER TABLE utilisateurs RENAME TO users;
      ALTER TABLE users RENAME COLUMN nom TO name;
      ALTER TABLE users RENAME COLUMN photo TO picture;
      ALTER TABLE users RENAME COLUMN cree_le TO created_at;
      ALTER TABLE users RENAME COLUMN vu_le TO seen_at;
      ALTER TABLE users RENAME COLUMN dernier_cours TO last_course;
      ALTER TABLE users RENAME COLUMN dernier_le TO last_at;
      ALTER TABLE users RENAME CONSTRAINT utilisateurs_pkey TO users_pkey;
      ALTER TABLE users RENAME CONSTRAINT utilisateurs_google_sub_key TO users_google_sub_key;
      ALTER SEQUENCE utilisateurs_id_seq RENAME TO users_id_seq;

      ALTER TABLE sessions RENAME COLUMN jeton_hash TO token_hash;
      ALTER TABLE sessions RENAME COLUMN utilisateur_id TO user_id;
      ALTER TABLE sessions RENAME COLUMN cree_le TO created_at;
      ALTER TABLE sessions RENAME COLUMN expire_le TO expires_at;
      ALTER TABLE sessions RENAME CONSTRAINT sessions_utilisateur_id_fkey TO sessions_user_id_fkey;
      ALTER INDEX sessions_utilisateur RENAME TO sessions_user_id;

      ALTER TABLE validations RENAME TO completions;
      ALTER TABLE completions RENAME COLUMN utilisateur_id TO user_id;
      ALTER TABLE completions RENAME COLUMN cours TO course;
      ALTER TABLE completions RENAME COLUMN valide_le TO completed_at;
      ALTER TABLE completions RENAME CONSTRAINT validations_pkey TO completions_pkey;
      ALTER TABLE completions RENAME CONSTRAINT validations_utilisateur_id_fkey TO completions_user_id_fkey;
      ALTER TABLE completions RENAME CONSTRAINT validations_score_check TO completions_score_check;

      ALTER TABLE ouvertures RENAME TO openings;
      ALTER TABLE openings RENAME COLUMN utilisateur_id TO user_id;
      ALTER TABLE openings RENAME COLUMN cours TO course;
      ALTER TABLE openings RENAME COLUMN ouvert_le TO opened_at;
      ALTER TABLE openings RENAME CONSTRAINT ouvertures_pkey TO openings_pkey;
      ALTER TABLE openings RENAME CONSTRAINT ouvertures_utilisateur_id_fkey TO openings_user_id_fkey;
    END IF;
  END
  $$;
`;

/** Schema created at startup (idempotent): enough while the model stays this simple. */
export async function migrate() {
  await pool.query(RENAME_LEGACY_SCHEMA);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id          bigserial PRIMARY KEY,
      google_sub  text NOT NULL UNIQUE,
      email       text NOT NULL,
      name        text,
      picture     text,
      created_at  timestamptz NOT NULL DEFAULT now(),
      seen_at     timestamptz NOT NULL DEFAULT now(),
      last_course integer,
      last_at     timestamptz
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash bytea PRIMARY KEY,
      user_id    bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );
    CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);
    CREATE TABLE IF NOT EXISTS completions (
      user_id      bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book         text NOT NULL DEFAULT '360',
      course       integer NOT NULL,
      score        smallint NOT NULL CHECK (score BETWEEN 0 AND 5),
      completed_at timestamptz NOT NULL,
      PRIMARY KEY (user_id, book, course)
    );
    CREATE TABLE IF NOT EXISTS openings (
      user_id   bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      book      text NOT NULL DEFAULT '360',
      course    integer NOT NULL,
      opened_at timestamptz NOT NULL,
      PRIMARY KEY (user_id, book, course)
    );
  `);
  await pool.query(ADD_BOOK_COLUMN);
}

/**
 * Several books: progress rows gain a book column. Rows written before belong to the 360 book
 * (the default), so existing progress is kept as is. Idempotent.
 */
const ADD_BOOK_COLUMN = `
  DO $$
  DECLARE t text;
  BEGIN
    FOREACH t IN ARRAY ARRAY['completions', 'openings'] LOOP
      EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS book text NOT NULL DEFAULT ''360''', t);
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.key_column_usage
        WHERE table_schema = 'public' AND table_name = t AND constraint_name = t || '_pkey' AND column_name = 'book'
      ) THEN
        EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I, ADD PRIMARY KEY (user_id, book, course)', t, t || '_pkey');
      END IF;
    END LOOP;
  END
  $$;
`;

export type User = { id: string; email: string; name: string | null; picture: string | null };

export async function upsertUser(sub: string, email: string, name: string | null, picture: string | null): Promise<User> {
  const { rows } = await pool.query(
    `INSERT INTO users (google_sub, email, name, picture) VALUES ($1, $2, $3, $4)
     ON CONFLICT (google_sub) DO UPDATE SET email = EXCLUDED.email, name = EXCLUDED.name, picture = EXCLUDED.picture, seen_at = now()
     RETURNING id, email, name, picture`,
    [sub, email, name, picture],
  );
  return rows[0];
}

export async function createSession(tokenHash: Buffer, userId: string) {
  await pool.query(
    `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [tokenHash, userId, config.sessionDays],
  );
}

export async function findSessionUser(tokenHash: Buffer): Promise<User | null> {
  const { rows } = await pool.query(
    `SELECT u.id, u.email, u.name, u.picture FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now()`,
    [tokenHash],
  );
  return rows[0] ?? null;
}

export async function deleteSession(tokenHash: Buffer) {
  await pool.query(`DELETE FROM sessions WHERE token_hash = $1`, [tokenHash]);
}

export async function deleteExpiredSessions() {
  await pool.query(`DELETE FROM sessions WHERE expires_at <= now()`);
}

export async function readUserProgress(userId: string, client: pg.PoolClient | pg.Pool = pool): Promise<Progress> {
  const p = emptyProgress();
  const [completions, openings, user] = await Promise.all([
    client.query(`SELECT book, course, score, completed_at FROM completions WHERE user_id = $1`, [userId]),
    client.query(`SELECT book, course, opened_at FROM openings WHERE user_id = $1`, [userId]),
    client.query(`SELECT last_course, last_at FROM users WHERE id = $1`, [userId]),
  ]);
  for (const r of completions.rows) p.completed[progressKey(r.book, r.course)] = { score: r.score, at: r.completed_at.toISOString() };
  for (const r of openings.rows) p.opened[progressKey(r.book, r.course)] = r.opened_at.toISOString();
  if (user.rows[0]?.last_course != null) {
    p.last = user.rows[0].last_course;
    p.lastAt = user.rows[0].last_at?.toISOString() ?? null;
  }
  return p;
}

/** Merges received progress into the user's (best score, first opening, most recent last course). */
export async function mergeUserProgress(userId: string, received: Progress): Promise<Progress> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [key, { score, at }] of Object.entries(received.completed)) {
      const { book, course } = parseKey(key)!;
      await client.query(
        `INSERT INTO completions (user_id, book, course, score, completed_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (user_id, book, course) DO UPDATE
         SET score = EXCLUDED.score, completed_at = EXCLUDED.completed_at
         WHERE EXCLUDED.score > completions.score
            OR (EXCLUDED.score = completions.score AND EXCLUDED.completed_at < completions.completed_at)`,
        [userId, book, course, score, at],
      );
    }
    for (const [key, at] of Object.entries(received.opened)) {
      const { book, course } = parseKey(key)!;
      await client.query(
        `INSERT INTO openings (user_id, book, course, opened_at) VALUES ($1, $2, $3, $4)
         ON CONFLICT (user_id, book, course) DO UPDATE SET opened_at = LEAST(openings.opened_at, EXCLUDED.opened_at)`,
        [userId, book, course, at],
      );
    }
    if (received.last != null) {
      await client.query(
        `UPDATE users SET last_course = $2, last_at = $3 WHERE id = $1 AND (last_at IS NULL OR last_at < $3)`,
        [userId, received.last, received.lastAt],
      );
    }
    const result = await readUserProgress(userId, client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}
