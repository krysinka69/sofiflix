import type { Context, MiddlewareHandler } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppBindings } from '../env';
import { extendSession, findSession, SESSION_DAYS } from '../db/sessions';
import { readPreferences } from '../db/preferences';
import { sha256 } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { parseHostList } from '../lib/url-guard';

const DAY = 24 * 3600 * 1000;

const isHttps = (c: Context) => new URL(c.req.url).protocol === 'https:';
/** The __Host- prefix makes browsers insist on https, this host only, and no Domain. */
const cookieName = (c: Context) => (isHttps(c) ? '__Host-nuvio' : 'nuvio_dev');

export const readSessionCookie = (c: Context) => getCookie(c, cookieName(c));

export const writeSessionCookie = (c: Context, token: string) =>
  setCookie(c, cookieName(c), token, {
    httpOnly: true, secure: isHttps(c), sameSite: 'Strict', path: '/', maxAge: SESSION_DAYS * 24 * 3600,
  });

export const clearSessionCookie = (c: Context) =>
  deleteCookie(c, cookieName(c), { path: '/', secure: isHttps(c) });

/**
 * Requests must come from the site itself. There are no CORS headers for other
 * origins, and anything that changes state also needs a matching Origin.
 */
export const originGuard: MiddlewareHandler<AppBindings> = async (c, next) => {
  const origin = c.req.header('origin');
  const allowed = [new URL(c.req.url).origin, ...parseHostList(c.env.ALLOWED_ORIGINS)];
  const foreign = origin !== undefined && !allowed.includes(origin.toLowerCase());
  const changesState = !['GET', 'HEAD'].includes(c.req.method);
  if (foreign || (changesState && !origin)) throw new AppError('forbidden', 'This request came from another site.');
  await next();
  if (c.res.status === 101) return;
  c.header('cache-control', c.res.headers.get('cache-control') ?? 'private, no-store');
};

export const clientKey = (c: Context) => sha256(`ip:${c.req.header('cf-connecting-ip') ?? 'local'}`);

/** For requests that make the server contact many others. */
export const limitLookups: MiddlewareHandler<AppBindings> = async (c, next) => {
  const { success } = await c.env.RESOLVE_LIMITER.limit({ key: c.get('user').profileId });
  if (!success) throw new AppError('rate_limited', 'Too many lookups. Wait a minute and try again.');
  await next();
};

export const requireSession: MiddlewareHandler<AppBindings> = async (c, next) => {
  const token = readSessionCookie(c);
  const hash = token ? await sha256(token) : '';
  const session = token ? await findSession(c.env.DB, hash) : null;
  if (!session) throw new AppError('unauthenticated', 'Sign in to continue.');

  const { success } = await c.env.API_LIMITER.limit({ key: session.profile_id ?? session.user_id });
  if (!success) throw new AppError('rate_limited', 'Too many requests. Wait a minute and try again.');

  // Sliding expiry, refreshed at most once a day.
  if (session.expires_at - Date.now() < (SESSION_DAYS - 1) * DAY) {
    c.executionCtx.waitUntil(extendSession(c.env.DB, hash));
    writeSessionCookie(c, token!);
  }
  c.set('sessionHash', hash);
  c.set('user', {
    userId: session.user_id,
    profileId: session.profile_id ?? session.user_id,
    preferences: readPreferences(session.data),
    tmdbTokenEnc: session.tmdb_token_enc,
    cacheGeneration: session.cache_generation ?? 0,
    cacheClearedAt: session.cache_cleared_at,
  });
  await next();
};

/**
 * Pages say for whom they were opened. When somebody else was chosen in the
 * meantime, for example in another tab, nothing may end up in the wrong history.
 */
export const sameProfile: MiddlewareHandler<AppBindings> = async (c, next) => {
  const claimed = c.req.header('x-profile');
  if (claimed !== undefined && claimed !== c.get('user').profileId) throw new AppError('profile_changed', 'Somebody else is watching on this device now. Reload the page.');
  await next();
};

/** Keys, add-ons and filters are shared, so only the main profile changes them. This guards against accidents: everybody signs in with the same password. */
export const mainProfile: MiddlewareHandler<AppBindings> = async (c, next) => {
  const { userId, profileId } = c.get('user');
  if (userId !== profileId) throw new AppError('forbidden', 'Only the main profile can change this.');
  await next();
};
