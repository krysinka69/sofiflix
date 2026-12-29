import { MAX_PROFILES, type Profile, type ProfileColor } from '@sofiflix/shared';
import { randomToken } from '../lib/crypto';

const MINE = '(id = ?1 OR account_id = ?1)';

export async function listProfiles(db: D1Database, accountId: string): Promise<Profile[]> {
  const { results } = await db.prepare(`SELECT id, name, color, account_id IS NULL AS main, p.updated_at AS picture FROM users LEFT JOIN profile_pictures p ON p.user_id = id WHERE ${MINE} ORDER BY main DESC, created_at, id`)
    .bind(accountId).all<{ id: string; name: string; color: ProfileColor; main: number; picture: number | null }>();
  // The number changes with the picture, so browsers may keep each one for good.
  return results.map(({ main, picture, ...profile }) => ({ ...profile, picture: picture === null ? null : `/api/profiles/${profile.id}/picture?v=${picture}`, main: main === 1 }));
}

/** Undefined leaves the picture as it is, and null takes it away. */
type Picture = string | null | undefined;

const storePicture = (db: D1Database, id: string, picture: Picture): D1PreparedStatement[] =>
  picture === undefined ? []
    : picture === null ? [db.prepare('DELETE FROM profile_pictures WHERE user_id = ?').bind(id)]
      // Selected from `users`, so that nothing is stored for a profile that was not added or is gone.
      : [db.prepare('INSERT INTO profile_pictures (user_id, data, updated_at) SELECT id, ?2, ?3 FROM users WHERE id = ?1 ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(id, picture, Date.now())];

export const readPicture = (db: D1Database, accountId: string, id: string): Promise<string | null> =>
  db.prepare(`SELECT data FROM profile_pictures JOIN users ON users.id = user_id WHERE user_id = ?2 AND ${MINE}`).bind(accountId, id).first<string>('data');

/** Starts with the preferences of the main profile. Null when there is no room for another. */
export async function createProfile(db: D1Database, accountId: string, name: string, color: ProfileColor, picture: Picture): Promise<string | null> {
  const id = randomToken(12);
  const now = Date.now();
  // Counted in the same statement, so that two at the same moment cannot both take the last place.
  const [added] = await db.batch([
    db.prepare(`INSERT INTO users (id, name, color, account_id, created_at) SELECT ?2, ?3, ?4, ?1, ?5 WHERE (SELECT COUNT(*) FROM users WHERE ${MINE}) < ?6`).bind(accountId, id, name, color, now, MAX_PROFILES),
    db.prepare('INSERT INTO preferences (user_id, data, updated_at) SELECT ?2, data, ?3 FROM preferences WHERE user_id = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?2)').bind(accountId, id, now),
    ...storePicture(db, id, picture),
  ]);
  return added!.meta.changes ? id : null;
}

export async function changeProfile(db: D1Database, accountId: string, id: string, name: string, color: ProfileColor, picture: Picture): Promise<boolean> {
  const { meta } = await db.prepare(`UPDATE users SET name = ?3, color = ?4 WHERE id = ?2 AND ${MINE}`).bind(accountId, id, name, color).run();
  if (!meta.changes) return false;
  await storePicture(db, id, picture)[0]?.run();
  return true;
}

/** Takes everything that belongs to it along. The main profile holds the keys, so it cannot go. */
export const deleteProfile = async (db: D1Database, accountId: string, id: string): Promise<boolean> =>
  (await db.prepare('DELETE FROM users WHERE id = ? AND account_id = ?').bind(id, accountId).run()).meta.changes > 0;

/** Remembers who is watching on this device. */
export const chooseProfile = async (db: D1Database, accountId: string, tokenHash: string, id: string): Promise<boolean> =>
  (await db.prepare(`UPDATE sessions SET profile_id = ?2 WHERE token_hash = ?3 AND user_id = ?1 AND EXISTS (SELECT 1 FROM users WHERE id = ?2 AND ${MINE})`).bind(accountId, id, tokenHash).run()).meta.changes > 0;
