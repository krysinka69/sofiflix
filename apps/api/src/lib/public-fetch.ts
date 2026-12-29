import type { Env } from '../env';
import { AppError } from './errors';
import { fetchWithTimeout, type RequestOptions } from './http';
import { publicHttpsUrl } from './url-guard';

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1';

/**
 * Checks an address the owner or an add-on supplied. Always a public https host,
 * except that local development may use add-ons running on the same computer.
 * ALLOW_LOCAL_ADDONS is never set by the deployment scripts.
 */
export function outsideUrl(raw: string, env: Pick<Env, 'ALLOW_LOCAL_ADDONS'>): URL {
  if (env.ALLOW_LOCAL_ADDONS === 'true' && URL.canParse(raw)) {
    const url = new URL(raw);
    if (isLoopback(url.hostname) && (url.protocol === 'http:' || url.protocol === 'https:')) return url;
  }
  return publicHttpsUrl(raw);
}

const MAX_HOPS = 4;

interface Hop { response: Response; url: URL }

/**
 * Follows redirects one at a time, so every address is checked before it is
 * contacted. With `stay`, a redirect to a host it refuses is returned instead
 * of being followed.
 */
export async function fetchOutside(
  start: URL, label: string, env: Pick<Env, 'ALLOW_LOCAL_ADDONS'>, options: RequestOptions, stay: (url: URL) => boolean = () => true,
): Promise<Hop | { leavesTo: URL }> {
  let url = start;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const response = await fetchWithTimeout(url, label, { ...options, redirect: 'manual' });
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null;
    if (!location) return { response, url };
    await response.body?.cancel();
    let next: URL;
    try {
      next = outsideUrl(new URL(location, url).toString(), env);
    } catch {
      throw new AppError('provider_error', `${label} redirected to an address that is not allowed.`);
    }
    if (!stay(next)) return { leavesTo: next };
    url = next;
  }
  throw new AppError('provider_error', `${label} redirected too many times.`);
}
