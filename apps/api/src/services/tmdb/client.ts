import type { z } from 'zod';
import { AppError } from '../../lib/errors';
import { fetchWithTimeout, readJson } from '../../lib/http';
import { logError } from '../../lib/log';
import { sha256 } from '../../lib/crypto';

const DEFAULT_BASE = 'https://api.themoviedb.org/3';
const STALE_FOR_SECONDS = 7 * 24 * 3600;
/** Raise it when the schemas keep more than before. Stored answers would lack the new parts. */
const SHAPE = 2;

export type QueryParams = Record<string, string | number | boolean | undefined>;

interface CacheEntry<T> {
  freshUntil: number;
  data: T;
}

export interface TmdbClientOptions {
  token: string;
  baseUrl?: string | undefined;
  cache: KVNamespace;
  /** Bumped by "Clear cache", which orphans every older entry at once. */
  cacheGeneration: number;
  waitUntil: (work: Promise<unknown>) => void;
}

/** Talks to TMDB. The credential stays in this class and never reaches a cache key or a log. */
export class TmdbClient {
  constructor(private readonly options: TmdbClientOptions) {}

  async get<S extends z.ZodType>(path: string, params: QueryParams, schema: S, ttlSeconds: number): Promise<z.output<S>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    search.sort();
    const cacheKey = `tmdb${SHAPE}:${this.options.cacheGeneration}:${await sha256(`${path}?${search}`)}`;
    const hit = await this.options.cache.get<CacheEntry<z.output<S>>>(cacheKey, 'json').catch(() => null);
    if (hit && hit.freshUntil > Date.now()) return hit.data;

    try {
      const data = await this.request(path, search, schema);
      const entry: CacheEntry<z.output<S>> = { freshUntil: Date.now() + ttlSeconds * 1000, data };
      this.options.waitUntil(
        this.options.cache
          .put(cacheKey, JSON.stringify(entry), { expirationTtl: ttlSeconds + STALE_FOR_SECONDS })
          .catch((error) => logError('cache_write_failed', error)),
      );
      return data;
    } catch (error) {
      // An old copy beats an empty page while TMDB is unreachable.
      if (hit && error instanceof AppError && (error.code === 'upstream_error' || error.code === 'upstream_timeout')) return hit.data;
      throw error;
    }
  }

  /** A single uncached call that proves the credential works. */
  async verify(): Promise<void> {
    const response = await this.send('/configuration', new URLSearchParams());
    await response.body?.cancel();
  }

  private async request<S extends z.ZodType>(path: string, search: URLSearchParams, schema: S): Promise<z.output<S>> {
    return readJson(await this.send(path, search), 'TMDB', schema);
  }

  private async send(path: string, search: URLSearchParams, attempt = 0): Promise<Response> {
    const { token, baseUrl } = this.options;
    const url = new URL(`${baseUrl || DEFAULT_BASE}${path}`);
    url.search = search.toString();
    const headers = new Headers({ accept: 'application/json' });
    // v4 read tokens are JWTs and go in a header. v3 keys are only accepted in the query.
    if (token.length > 40) headers.set('authorization', `Bearer ${token}`);
    else url.searchParams.set('api_key', token);

    const response = await fetchWithTimeout(url, 'TMDB', { headers, timeoutMs: 8000 });
    if (response.ok) return response;
    await response.body?.cancel();

    if (response.status === 429 && attempt === 0) {
      const wait = Math.min(Number(response.headers.get('retry-after')) || 1, 3);
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      return this.send(path, search, 1);
    }
    if (response.status >= 500 && attempt === 0) return this.send(path, search, 1);
    if (response.status === 401) throw new AppError('not_configured', 'TMDB rejected the API key. Check it in Settings.');
    if (response.status === 404) throw new AppError('not_found', 'TMDB has no entry for that title.');
    if (response.status === 429) throw new AppError('rate_limited', 'TMDB is limiting requests. Try again in a moment.');
    throw new AppError('upstream_error', `TMDB answered with an error (${response.status}).`);
  }
}
