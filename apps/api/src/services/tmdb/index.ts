import type { Context } from 'hono';
import type { AppBindings } from '../../env';
import { unseal } from '../../lib/crypto';
import { AppError } from '../../lib/errors';
import { TmdbClient } from './client';
import { TmdbService } from './service';

export const tmdbTokenContext = (userId: string) => `tmdb:${userId}`;

export function tmdbClient(c: Context<AppBindings>, token: string): TmdbClient {
  return new TmdbClient({
    token,
    baseUrl: c.env.TMDB_API_BASE,
    cache: c.env.CACHE,
    cacheGeneration: c.get('user').cacheGeneration,
    waitUntil: (work) => c.executionCtx.waitUntil(work),
  });
}

/** A key entered in Settings wins over the one deployed as a secret. */
export async function tmdb(c: Context<AppBindings>): Promise<TmdbService> {
  const user = c.get('user');
  const stored = user.tmdbTokenEnc ? await unseal(c.env.ENCRYPTION_KEY, tmdbTokenContext(user.userId), user.tmdbTokenEnc) : null;
  const token = stored ?? c.env.TMDB_ACCESS_TOKEN;
  if (!token) throw new AppError('not_configured', 'Add a TMDB API key in Settings to load the catalogue.');
  return new TmdbService(tmdbClient(c, token), user.preferences);
}
