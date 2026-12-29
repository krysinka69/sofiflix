import type { ContinueItem, HistoryItem, LibraryItem, LibraryList, MediaCard, MediaType, ProgressEntry } from '@sofiflix/shared';

const NONE = -1;
const orNull = (value: number): number | null => (value === NONE ? null : value);

interface ItemRow {
  media_type: MediaType; tmdb_id: number; title: string; year: number | null;
  poster_path: string | null; backdrop_path: string | null; rating: number | null; added_at: number;
}

export async function listItems(db: D1Database, userId: string, list: LibraryList, limit = 500): Promise<LibraryItem[]> {
  const { results } = await db.prepare(
    'SELECT * FROM library_items WHERE user_id = ? AND list = ? ORDER BY added_at DESC LIMIT ?',
  ).bind(userId, list, limit).all<ItemRow>();
  return results.map((row) => ({
    id: row.tmdb_id, type: row.media_type, title: row.title, year: row.year, posterPath: row.poster_path,
    backdropPath: row.backdrop_path, rating: row.rating, addedAt: row.added_at,
  }));
}

export const addItem = (db: D1Database, userId: string, list: LibraryList, card: MediaCard) =>
  db.prepare(
    `INSERT INTO library_items (user_id, list, media_type, tmdb_id, title, year, poster_path, backdrop_path, rating, added_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
  ).bind(userId, list, card.type, card.id, card.title, card.year, card.posterPath, card.backdropPath, card.rating, Date.now()).run();

export const removeItem = (db: D1Database, userId: string, list: LibraryList, type: MediaType, id: number) =>
  db.prepare('DELETE FROM library_items WHERE user_id = ? AND list = ? AND media_type = ? AND tmdb_id = ?')
    .bind(userId, list, type, id).run();

interface ProgressRow { season: number; episode: number; position: number; duration: number; completed: number; updated_at: number }

export async function titleState(db: D1Database, userId: string, type: MediaType, id: number) {
  const [lists, progress, next] = await db.batch([
    db.prepare('SELECT list FROM library_items WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, type, id),
    db.prepare('SELECT season, episode, position, duration, completed, updated_at FROM progress WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, type, id),
    db.prepare('SELECT season, episode, position, duration FROM continue_watching WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, type, id),
  ]);
  const names = (lists!.results as { list: LibraryList }[]).map((row) => row.list);
  const resume = (next!.results as Pick<ProgressRow, 'season' | 'episode' | 'position' | 'duration'>[])[0];
  return {
    watchlist: names.includes('watchlist'),
    favorite: names.includes('favorites'),
    progress: (progress!.results as ProgressRow[]).map((row): ProgressEntry => ({
      season: orNull(row.season), episode: orNull(row.episode), position: row.position,
      duration: row.duration, completed: row.completed === 1, updatedAt: row.updated_at,
    })),
    resume: resume
      ? {
          position: resume.position, duration: resume.duration,
          ...(resume.season === NONE ? {} : { season: resume.season, episode: resume.episode }),
        }
      : null,
  };
}

export interface WatchedItem {
  card: Pick<MediaCard, 'id' | 'type' | 'title' | 'year' | 'posterPath' | 'backdropPath'>;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  position: number;
  duration: number;
  completed: boolean;
}

export interface UpNext { season: number; episode: number; title: string }

/** Records a position everywhere it matters, as one transaction. */
export async function saveProgress(db: D1Database, userId: string, item: WatchedItem, upNext: UpNext | null): Promise<void> {
  const { card } = item;
  const now = Date.now();
  const season = item.season ?? NONE;
  const episode = item.episode ?? NONE;

  // The next episode may have been started before; then it continues from there.
  const started = item.completed && upNext
    ? await db.prepare('SELECT position, duration FROM progress WHERE user_id = ? AND media_type = ? AND tmdb_id = ? AND season = ? AND episode = ? AND completed = 0')
        .bind(userId, card.type, card.id, upNext.season, upNext.episode).first<{ position: number; duration: number }>()
    : null;
  const next = item.completed
    ? upNext && { season: upNext.season, episode: upNext.episode, title: upNext.title, position: started?.position ?? 0, duration: started?.duration ?? 0 }
    : { season, episode, title: item.episodeTitle, position: item.position, duration: item.duration };

  await db.batch([
    db.prepare(
      `INSERT INTO progress (user_id, media_type, tmdb_id, season, episode, position, duration, completed, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
       ON CONFLICT DO UPDATE SET position = ?6, duration = ?7, completed = MAX(completed, ?8), updated_at = ?9`,
    ).bind(userId, card.type, card.id, season, episode, item.position, item.duration, item.completed ? 1 : 0, now),
    db.prepare(
      `INSERT INTO history (user_id, media_type, tmdb_id, season, episode, watched_on, title, episode_title, year, poster_path, backdrop_path, position, duration, completed, watched_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
       ON CONFLICT DO UPDATE SET position = ?12, duration = ?13, completed = MAX(completed, ?14), watched_at = ?15`,
    ).bind(
      userId, card.type, card.id, season, episode, new Date(now).toISOString().slice(0, 10), card.title, item.episodeTitle,
      card.year, card.posterPath, card.backdropPath, item.position, item.duration, item.completed ? 1 : 0, now,
    ),
    next
      ? db.prepare(
          `INSERT INTO continue_watching (user_id, media_type, tmdb_id, season, episode, title, episode_title, year, poster_path, backdrop_path, position, duration, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
           ON CONFLICT DO UPDATE SET season = ?4, episode = ?5, title = ?6, episode_title = ?7, year = ?8, poster_path = ?9, backdrop_path = ?10, position = ?11, duration = ?12, updated_at = ?13`,
        ).bind(userId, card.type, card.id, next.season, next.episode, card.title, next.title, card.year, card.posterPath, card.backdropPath, next.position, next.duration, now)
      : db.prepare('DELETE FROM continue_watching WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, card.type, card.id),
  ]);
}

interface ContinueRow {
  media_type: MediaType; tmdb_id: number; season: number; episode: number; title: string; episode_title: string | null;
  year: number | null; poster_path: string | null; backdrop_path: string | null; position: number; duration: number; updated_at: number;
}

export async function listContinue(db: D1Database, userId: string): Promise<ContinueItem[]> {
  const { results } = await db.prepare('SELECT * FROM continue_watching WHERE user_id = ? ORDER BY updated_at DESC LIMIT 24')
    .bind(userId).all<ContinueRow>();
  return results.map((row) => ({
    id: row.tmdb_id, type: row.media_type, title: row.title, year: row.year, posterPath: row.poster_path, backdropPath: row.backdrop_path,
    season: orNull(row.season), episode: orNull(row.episode), episodeTitle: row.episode_title,
    position: row.position, duration: row.duration, updatedAt: row.updated_at,
  }));
}

export const removeContinue = (db: D1Database, userId: string, type: MediaType, id: number) =>
  db.prepare('DELETE FROM continue_watching WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, type, id).run();

interface HistoryRow extends ContinueRow { id: number; completed: number; watched_at: number }

export async function listHistory(db: D1Database, userId: string, before: number, limit: number): Promise<HistoryItem[]> {
  const { results } = await db.prepare('SELECT * FROM history WHERE user_id = ? AND watched_at < ? ORDER BY watched_at DESC LIMIT ?')
    .bind(userId, before, limit).all<HistoryRow>();
  return results.map((row) => ({
    entryId: row.id, id: row.tmdb_id, type: row.media_type, title: row.title, year: row.year,
    posterPath: row.poster_path, backdropPath: row.backdrop_path, season: orNull(row.season), episode: orNull(row.episode),
    episodeTitle: row.episode_title, position: row.position, duration: row.duration, completed: row.completed === 1, watchedAt: row.watched_at,
  }));
}

export const removeHistoryEntry = (db: D1Database, userId: string, entryId: number) =>
  db.prepare('DELETE FROM history WHERE user_id = ? AND id = ?').bind(userId, entryId).run();

/** Clears what was watched, including positions, but keeps the watchlist and favourites. */
export const clearHistory = (db: D1Database, userId: string) =>
  db.batch(['history', 'progress', 'continue_watching'].map((table) => db.prepare(`DELETE FROM ${table} WHERE user_id = ?`).bind(userId)));

/** Marks one movie or episode as watched or unwatched by hand. A watched movie has nothing left to continue; a show has its other episodes. */
export async function setWatched(db: D1Database, userId: string, type: MediaType, id: number, season: number | null, episode: number | null, watched: boolean): Promise<void> {
  const mark = watched
    ? db.prepare(
        `INSERT INTO progress (user_id, media_type, tmdb_id, season, episode, position, duration, completed, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, 0, 1, ?) ON CONFLICT DO UPDATE SET completed = 1, updated_at = excluded.updated_at`,
      ).bind(userId, type, id, season ?? NONE, episode ?? NONE, Date.now())
    : db.prepare('DELETE FROM progress WHERE user_id = ? AND media_type = ? AND tmdb_id = ? AND season = ? AND episode = ?')
        .bind(userId, type, id, season ?? NONE, episode ?? NONE);
  await db.batch(watched && type === 'movie'
    ? [mark, db.prepare('DELETE FROM continue_watching WHERE user_id = ? AND media_type = ? AND tmdb_id = ?').bind(userId, type, id)]
    : [mark]);
}

/** What somebody watched and saved, latest first. */
export interface Taste {
  watched: { type: MediaType; id: number; title: string | null; /** How many films or episodes of it were finished. */ finished: number; /** The furthest anyone got, from 0 to 1. */ share: number }[];
  favorites: { type: MediaType; id: number }[];
  watchlist: { type: MediaType; id: number }[];
}

export async function tasteOf(db: D1Database, userId: string): Promise<Taste> {
  const [watched, saved] = await db.batch([
    db.prepare(
      `SELECT media_type AS type, tmdb_id AS id, SUM(completed) AS finished, MAX(CASE WHEN duration > 0 THEN position / duration ELSE 0 END) AS share,
         (SELECT title FROM history h WHERE h.user_id = p.user_id AND h.media_type = p.media_type AND h.tmdb_id = p.tmdb_id ORDER BY watched_at DESC LIMIT 1) AS title
       FROM progress p WHERE user_id = ? GROUP BY media_type, tmdb_id ORDER BY MAX(updated_at) DESC LIMIT 300`,
    ).bind(userId),
    db.prepare('SELECT media_type AS type, tmdb_id AS id, list FROM library_items WHERE user_id = ? ORDER BY added_at DESC LIMIT 300').bind(userId),
  ]);
  const items = saved!.results as { type: MediaType; id: number; list: LibraryList }[];
  const inList = (list: LibraryList) => items.filter((item) => item.list === list).map(({ type, id }) => ({ type, id }));
  return { watched: watched!.results as Taste['watched'], favorites: inList('favorites'), watchlist: inList('watchlist') };
}
