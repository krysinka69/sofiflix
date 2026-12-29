import type { SettingsPayload } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import * as libraryDb from '../db/library';
import { clearCatalogCache, preferencesSchema, savePreferences, saveTmdbToken } from '../db/preferences';
import { listConfigs, getConfig } from '../db/engine';
import type { AppBindings } from '../env';
import { seal } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { body } from '../lib/validate';
import { mainProfile } from '../middleware/security';
import { tmdbClient, tmdbTokenContext } from '../services/tmdb';

export const settings = new Hono<AppBindings>()
  .get('/', (c) => {
    const user = c.get('user');
    const source = user.tmdbTokenEnc ? 'settings' : c.env.TMDB_ACCESS_TOKEN ? 'secret' : null;
    return c.json({ preferences: user.preferences, tmdb: { configured: source !== null, source }, cacheClearedAt: user.cacheClearedAt } satisfies SettingsPayload);
  })
  .patch('/preferences', async (c) => {
    const changes = await body(c, preferencesSchema.partial());
    const { profileId, preferences } = c.get('user');
    const next = { ...preferences, ...changes };
    await savePreferences(c.env.DB, profileId, next);
    return c.json(next);
  })
  .put('/tmdb', mainProfile, async (c) => {
    const { token } = await body(c, z.object({ token: z.string().trim().regex(/^([a-f0-9]{32}|[\w-]+\.[\w-]+\.[\w-]+)$/, 'That does not look like a TMDB key.') }));
    const { userId } = c.get('user');
    try {
      await tmdbClient(c, token).verify();
    } catch (error) {
      if (error instanceof AppError && error.code === 'not_configured') throw new AppError('invalid_input', 'TMDB rejected that key.');
      throw error;
    }
    await saveTmdbToken(c.env.DB, userId, await seal(c.env.ENCRYPTION_KEY, tmdbTokenContext(userId), token));
    return c.body(null, 204);
  })
  .delete('/tmdb', mainProfile, async (c) => {
    await saveTmdbToken(c.env.DB, c.get('user').userId, null);
    return c.body(null, 204);
  })
  .delete('/cache', mainProfile, async (c) => {
    await clearCatalogCache(c.env.DB, c.get('user').userId);
    return c.body(null, 204);
  })
  .get('/export', async (c) => {
    const { userId, profileId, preferences } = c.get('user');
    const [watchlist, favorites, continueWatching, history, configs] = await Promise.all([
      libraryDb.listItems(c.env.DB, profileId, 'watchlist', 10_000), libraryDb.listItems(c.env.DB, profileId, 'favorites', 10_000),
      libraryDb.listContinue(c.env.DB, profileId), libraryDb.listHistory(c.env.DB, profileId, Number.MAX_SAFE_INTEGER, 10_000),
      listConfigs(c.env.DB, userId),
    ]);
    c.header('content-disposition', 'attachment; filename="sofiflix-export.json"');
    const engine = await Promise.all(configs.map(({ id }) => getConfig(c.env.DB, userId, id)));
    // Configurations hold neither keys nor add-on links.
    return c.json({ exportedAt: new Date().toISOString(), preferences, watchlist, favorites, continueWatching, history, engine });
  });
