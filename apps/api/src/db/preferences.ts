import { DEFAULT_PREFERENCES, DEFAULT_SUBTITLE_STYLE, SUBTITLE_FONTS, type Preferences } from '@sofiflix/shared';
import { z } from 'zod';

const color = z.string().regex(/^#[0-9a-f]{6}$/);
const percent = z.number().int().min(0).max(100);

export const preferencesSchema = z.object({
  language: z.string().regex(/^[a-z]{2}(-[A-Z]{2})?$/),
  region: z.string().regex(/^[A-Z]{2}$/),
  includeAdult: z.boolean(),
  reduceMotion: z.boolean(),
  cardSize: z.enum(['compact', 'comfortable', 'large']),
  autoplayNext: z.boolean(),
  autoSelectSource: z.boolean(),
  resumePlayback: z.boolean(),
  seekStep: z.literal([5, 10, 15, 30]),
  audioLanguage: z.string().regex(/^[a-z]{2}$/).nullable(),
  subtitleLanguage: z.string().regex(/^[a-z]{2}$/),
  subtitleStyle: z.object({
    font: z.enum(SUBTITLE_FONTS), size: z.number().int().min(50).max(250), bold: z.boolean(), color, opacity: percent.min(10), background: color, backgroundOpacity: percent,
    outline: z.boolean(), outlineColor: color, shadow: z.boolean(), offset: z.number().int().min(0).max(80),
  }).strict(),
}).strict() satisfies z.ZodType<Preferences>;

/** Fills gaps with defaults, so a stored row from an older version keeps working. */
export function readPreferences(json: string | null): Preferences {
  if (!json) return DEFAULT_PREFERENCES;
  try {
    const stored = JSON.parse(json) as Record<string, unknown>;
    // Settings that no longer exist are dropped, instead of making the others unreadable.
    const known = Object.fromEntries(Object.keys(DEFAULT_PREFERENCES).flatMap((key) => (stored[key] === undefined ? [] : [[key, stored[key]]])));
    const result = preferencesSchema.safeParse({ ...DEFAULT_PREFERENCES, ...known, subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE, ...(known['subtitleStyle'] ?? {}) } });
    return result.success ? result.data : DEFAULT_PREFERENCES;
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export const savePreferences = (db: D1Database, userId: string, preferences: Preferences) =>
  db.prepare(
    `INSERT INTO preferences (user_id, data, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (user_id) DO UPDATE SET data = ?2, updated_at = ?3`,
  ).bind(userId, JSON.stringify(preferences), Date.now()).run();

export const saveTmdbToken = (db: D1Database, userId: string, sealed: string | null) =>
  db.prepare(
    `INSERT INTO preferences (user_id, tmdb_token_enc, updated_at) VALUES (?1, ?2, ?3)
     ON CONFLICT (user_id) DO UPDATE SET tmdb_token_enc = ?2, updated_at = ?3`,
  ).bind(userId, sealed, Date.now()).run();

export const clearCatalogCache = (db: D1Database, userId: string) =>
  db.prepare(
    `INSERT INTO preferences (user_id, cache_generation, cache_cleared_at, updated_at) VALUES (?1, 1, ?2, ?2)
     ON CONFLICT (user_id) DO UPDATE SET cache_generation = cache_generation + 1, cache_cleared_at = ?2, updated_at = ?2`,
  ).bind(userId, Date.now()).run();
