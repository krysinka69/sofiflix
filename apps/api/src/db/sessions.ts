import { randomToken, sha256 } from '../lib/crypto';

export const SESSION_DAYS = 30;
const DAY = 24 * 3600 * 1000;

export async function createSession(db: D1Database, userId: string): Promise<string> {
  const token = randomToken();
  const now = Date.now();
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now),
    // Only the hash is stored: a leaked database does not leak working sessions.
    db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256(token), userId, now, now + SESSION_DAYS * DAY),
  ]);
  return token;
}

export interface SessionRow {
  user_id: string;
  /** Null until somebody was chosen on this device. */
  profile_id: string | null;
  expires_at: number;
  data: string | null;
  tmdb_token_enc: string | null;
  cache_generation: number | null;
  cache_cleared_at: number | null;
}

/** Loads the session together with the preferences of whoever is watching, in one round trip. The TMDB key and its cache are shared. */
export function findSession(db: D1Database, tokenHash: string): Promise<SessionRow | null> {
  return db.prepare(
    `SELECT s.user_id, s.profile_id, s.expires_at, p.data, a.tmdb_token_enc, a.cache_generation, a.cache_cleared_at
     FROM sessions s LEFT JOIN preferences a ON a.user_id = s.user_id LEFT JOIN preferences p ON p.user_id = COALESCE(s.profile_id, s.user_id)
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  ).bind(tokenHash, Date.now()).first<SessionRow>();
}

export const extendSession = (db: D1Database, tokenHash: string) =>
  db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').bind(Date.now() + SESSION_DAYS * DAY, tokenHash).run();

export const deleteSession = (db: D1Database, tokenHash: string) =>
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();

export const deleteAllSessions = (db: D1Database, userId: string) =>
  db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId).run();

/* Sign-in throttling. Kept in D1 because it has to be exact, unlike the rate-limit binding. */
const WINDOW = 15 * 60 * 1000;
const PER_ADDRESS = 6;
const OVERALL = 40;

/**
 * Counts an attempt before the password is looked at, so that many at the same
 * moment cannot slip past the limit. Says whether this one may go ahead. An
 * address over its own limit no longer adds to the overall count, so that one
 * visitor cannot lock out everybody else.
 */
export async function admitLogin(db: D1Database, addressKey: string): Promise<boolean> {
  const now = Date.now();
  const count = async (key: string) => (await db.prepare(
    `INSERT INTO login_attempts (key, count, window_started_at) VALUES (?1, 1, ?2)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN window_started_at > ?3 THEN count + 1 ELSE 1 END,
       window_started_at = CASE WHEN window_started_at > ?3 THEN window_started_at ELSE ?2 END
     RETURNING count`,
  ).bind(key, now, now - WINDOW).first<number>('count'))!;
  return await count(addressKey) <= PER_ADDRESS && await count('all') <= OVERALL;
}

/** The right password clears its address, takes its own attempt back and tidies up old counts. */
export const forgiveLogin = (db: D1Database, addressKey: string) => db.batch([
  db.prepare('DELETE FROM login_attempts WHERE key = ? OR window_started_at < ?').bind(addressKey, Date.now() - WINDOW),
  db.prepare("UPDATE login_attempts SET count = count - 1 WHERE key = 'all' AND count > 0"),
]);
