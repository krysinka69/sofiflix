import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_PROFILES, newAddonEntry } from '@sofiflix/shared';
import { getPlatformProxy } from 'wrangler';
import app from '../src/index';
import type { Env } from '../src/env';
import { seal } from '../src/lib/crypto';
import { copySetup, readSetup, signIn } from '../../../scripts/copy-setup.mjs';
import { answer } from '../../../tools/fixtures/tmdb.mjs';

/*
 * Drives the real routes against a real local D1 and KV. Only the outside world
 * (TMDB, the services, add-ons and their directories) is simulated.
 */
const ORIGIN = 'https://nuvio.example.org';
const PASSWORD = 'a long owner password';
const PM_KEY = 'pmkey1234567890';

let env: Env;
let dispose: () => Promise<void>;
let cookie = '';
const calls: { url: URL; method: string; body: string }[] = [];
const pending: Promise<unknown>[] = [];
let blocked = false;
const rooms = new Map<string, unknown>();
let wordless = false;
/** Adds a sharp copy that is only in Italian. */
let dubbed = false;

const NOW = Math.floor(Date.now() / 1000);

/* A Stremio add-on, following the documented protocol. */
const CACHED = 'a'.repeat(40);
const UNCACHED = 'b'.repeat(40);
const SEASON = 'c'.repeat(40);
const ADDON = 'https://addons.example.org/secret-user-config/manifest.json';
const SECOND = 'https://second.example.org/manifest.json';
const DIRECTORY = 'https://directory.example.org/list.json';

function addon(url: URL): Response {
  const second = url.hostname === 'second.example.org';
  const path = decodeURIComponent(url.pathname).replace('/secret-user-config', '');
  const streams = (list: unknown[]) => json({ streams: list });
  if (path === '/manifest.json') {
    return json(second
      ? { id: 'org.second', name: 'Second', version: '1.0.0', description: 'Films only', resources: ['stream'], types: ['movie'], catalogs: [], idPrefixes: ['tt'] }
      : { id: 'org.first', name: 'First', version: '2.1.0', description: 'Films and shows', resources: ['catalog', { name: 'stream', types: ['movie', 'series'], idPrefixes: ['tt'] }], types: ['movie', 'series'], catalogs: [], behaviorHints: { p2p: true } });
  }
  if (path === '/catalogue/manifest.json') return json({ id: 'org.cat', name: 'Catalogue only', version: '1', resources: ['catalog', 'meta'], types: ['movie'], catalogs: [] });
  if (path === '/setup/manifest.json') return json({ id: 'org.setup', name: 'Needs setup', version: '1', resources: ['stream'], types: ['movie'], catalogs: [], behaviorHints: { configurationRequired: true } });
  if (path === '/form/manifest.json') return json({ id: 'org.form', name: 'With a form', version: '1', resources: ['stream'], types: ['movie'], catalogs: [], behaviorHints: { configurationRequired: true }, config: [{ key: 'token', type: 'password', title: 'Token', required: true }, { key: 'hd', type: 'checkbox', title: 'HD only' }] });
  if (/^\/form\/\{.*\}\/manifest\.json$/.test(path)) return json({ id: 'org.form', name: 'With a form', version: '1', resources: ['stream'], types: ['movie'], catalogs: [] });
  if (path === '/words/manifest.json') return json({ id: 'org.words', name: 'Words', version: '1', resources: ['subtitles'], types: ['movie'], idPrefixes: ['tt'], catalogs: [] });
  if (wordless && path.startsWith('/words/subtitles/')) return new Response('', { status: 503 });
  if (path.startsWith('/words/subtitles/movie/tt15239678/')) return json({ subtitles: [{ id: '1', url: 'https://second.example.org/words/one.srt', lang: 'cze' }, { id: '2', url: 'http://10.0.0.1/x.srt', lang: 'eng' }] });
  if (path === '/words/one.srt') return new Response('1\n00:00:01,000 --> 00:00:02,000\nSlova\n');
  if (path === '/stream/movie/tt15239678.json') {
    const shared = { infoHash: CACHED, name: '1080p', title: 'Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.x264.mkv\n👤 120 💾 5.2 GB' };
    return streams(second
      ? [shared, { name: 'Shop', externalUrl: 'https://shop.example.com/dune' }, { name: 'bad', externalUrl: 'javascript:alert(1)' }]
      : [
        shared, { infoHash: UNCACHED, name: '4K', title: 'Dune.Part.Two.2024.2160p.UHD.BluRay.REMUX.HEVC.TrueHD.mkv\n👤 40 💾 60 GB 🇬🇧 🇨🇿' },
        { url: 'https://addons.example.org/secret-user-config/play/1', name: 'Direct 720p', behaviorHints: { filename: 'Dune.Part.Two.2024.720p.WEBRip.x264.AAC.mp4', videoSize: 2_000_000_000 } },
        { url: 'https://addons.example.org/secret-user-config/broken', name: 'Direct 480p', behaviorHints: { filename: 'Dune.Part.Two.2024.480p.mp4' } },
        ...(dubbed ? [{ url: 'https://addons.example.org/secret-user-config/play/2', name: 'Direct 4K', behaviorHints: { filename: 'Dune.Part.Two.2024.iTA.2160p.WEB-DL.H.264.AAC.mp4' } }] : []),
        { nonsense: true }, 'junk', { nzbUrl: 'https://x.example.org/a.nzb' },
      ]);
  }
  if (path === '/stream/series/tt11280740:2:3.json') return streams([{ infoHash: SEASON, fileIdx: 2, name: '1080p', title: 'Severance.S02.1080p.WEB-DL.x264' }]);
  if (path === '/play/1') return new Response(null, { status: 302, headers: { location: 'https://video.example.net/dune-720.mp4' } });
  if (path === '/broken') return new Response('gone', { status: 404 });
  return streams([]);
}

function directDownload(src: string): unknown {
  const link = (file: string) => `https://cdn.premiumize.example.com/dl/${file}`;
  if (src.includes(CACHED)) {
    return { status: 'success', content: [
      { path: 'Dune/Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.x264.mkv', size: 5_200_000_000, link: link('dune.mkv'), stream_link: link('dune-web.mp4'), transcode_status: 'finished' },
      { path: 'Dune/Sample/dune.sample.mkv', size: 20_000_000, link: link('sample.mkv'), stream_link: null, transcode_status: 'not_applicable' },
      { path: 'Dune/Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.x264.cs.srt', size: 90_000, link: link('dune.srt') },
    ] };
  }
  if (src.includes(SEASON)) {
    return { status: 'success', content: [1, 2, 3, 4].map((e) => ({ path: `Severance S02/Severance.S02E0${e}.1080p.WEB-DL.x264.mp4`, size: 2e9 + e, link: link(`s02e0${e}.mp4`), stream_link: null, transcode_status: 'pending' })) };
  }
  return { status: 'error', message: 'Not cached.' };
}

function premiumizeAnswer(url: URL, body: URLSearchParams): unknown {
  if (body.get('apikey') !== PM_KEY) return { status: 'error', message: 'Not logged in.', code: 'authentication_failed' };
  switch (url.pathname.replace('/api', '')) {
    case '/account/info': return { status: 'success', customer_id: 123, premium_until: NOW + 86400, limit_used: 0.25, space_used: 1_000_000 };
    case '/cache/check': {
      const items = url.searchParams.getAll('items[]');
      return { status: 'success', response: items.map((hash) => hash === CACHED || hash === SEASON), transcoded: items.map((hash) => (hash === CACHED || hash === SEASON ? hash === CACHED : null)), filename: items.map(() => null), filesize: items.map(() => null) };
    }
    case '/transfer/directdl': return directDownload(body.get('src') ?? '');
    case '/transfer/create': return { status: 'success', id: 'new-transfer', name: 'x', type: 'savetocloud' };
    case '/transfer/list': return { status: 'success', transfers: [{ id: 't1', name: 'A film', status: 'running', progress: 0.5 }] };
    default: return { status: 'success' };
  }
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const json = (value: unknown, init?: ResponseInit) => Response.json(value, init);
const realFetch = globalThis.fetch;

async function fakeWorld(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input);
  const body = init?.body ? String(init.body) : '';
  calls.push({ url, method: init?.method ?? 'GET', body });
  switch (url.hostname) {
    case 'api.themoviedb.org': {
      if (new Headers(init?.headers).get('authorization') !== `Bearer ${env.TMDB_ACCESS_TOKEN}`) return json({}, { status: 401 });
      const found = answer(url.pathname.replace('/3', ''), url.searchParams);
      return found ? json(found) : json({}, { status: 404 });
    }
    case 'www.premiumize.me': return json(premiumizeAnswer(url, new URLSearchParams(body)));
    case 'cdn.premiumize.example.com': return new Response('1\n00:00:01,000 --> 00:00:02,000\nPísek\n');
    case 'api.theintrodb.org': return url.searchParams.get('tmdb_id') === '95396' ? json({ tvdb_id: 1, type: 'tv', group_duration_ms: 3_000_000, intro: [{ start_ms: 130_000, end_ms: 211_000 }], credits: [{ start_ms: 2_600_000, end_ms: null }] }) : json({ error: 'none', code: 'no_submissions' }, { status: 404 });
    case 'api.introdb.app': return json({ intro: null, recap: { start_sec: 0, end_sec: 40 }, outro: null, post_credits: null });
    case 'v3-cinemeta.strem.io': return json({ meta: { videos: [] } });
    case 'addons.example.org': case 'second.example.org': return addon(url);
    case 'directory.example.org': return url.pathname === '/list.json' ? json([
      { transportUrl: SECOND, transportName: 'http', manifest: { id: 'org.second', name: 'Second', version: '1.0.0', description: 'Films only', resources: ['stream'], types: ['movie'] } },
      { transportUrl: 'https://catalogue.example.org/manifest.json', transportName: 'http', manifest: { id: 'org.cat', name: 'Lists', resources: ['catalog'], types: ['movie'], behaviorHints: { adult: true } } },
      { transportUrl: 'ipfs://x', manifest: {} }, { transportUrl: 'https://broken.example.org/manifest.json', manifest: 'junk' }, 'junk',
    ]) : new Response('no', { status: 500 });
    case 'api.torbox.app': return json(url.pathname.endsWith('/user/me') ? { success: true, data: { plan: 1, premium_expires_at: null } } : { success: true, data: url.searchParams.get('hash')?.includes(UNCACHED) ? [{ name: 'x', size: 1, hash: UNCACHED }] : [] });
    case 'pictures.example.org': return ({
      '/me.jpg': () => new Response(JPEG, { headers: { 'content-type': 'application/octet-stream' } }),
      '/page': () => new Response('<html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }),
      '/drawing.svg': () => new Response('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>', { headers: { 'content-type': 'image/jpeg' } }),
      '/huge.jpg': () => new Response(JPEG, { headers: { 'content-length': '20000000' } }),
      '/private.jpg': () => new Response('no', { status: 403 }),
    }[url.pathname] ?? (() => new Response('gone', { status: 404 })))();
    case 'redirect.example.org': return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
    default: return realFetch(input, init);
  }
}

async function call(path: string, options: { method?: string; body?: unknown; origin?: string | null; cookie?: string; ip?: string; profile?: string; headers?: Record<string, string> } = {}) {
  const headers = new Headers({ ...options.headers, 'cf-connecting-ip': options.ip ?? '203.0.113.1' });
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  if (origin) headers.set('origin', origin);
  if (options.cookie ?? cookie) headers.set('cookie', options.cookie ?? cookie);
  if (options.body !== undefined) headers.set('content-type', 'application/json');
  if (options.profile) headers.set('x-profile', options.profile);
  const response = await app.request(`${ORIGIN}/api${path}`, { method: options.method ?? 'GET', headers, ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }) }, env, {
    waitUntil: (work: Promise<unknown>) => { pending.push(work); }, passThroughOnException() {}, props: {},
  } as unknown as ExecutionContext);
  const text = await response.text();
  const isJson = response.headers.get('content-type')?.includes('application/json');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: response.status, headers: response.headers, text, data: (isJson && text ? JSON.parse(text) : null) as any };
}

/** Discovery answers in lines. `data` is the last one, `updates` all of them. */
const discover = (body: Record<string, unknown>) => stream('/discovery', body);
const subtitles = (body: Record<string, unknown>) => stream('/resolution/subtitles', body);
/** For answers that arrive in pieces. `data` is the last one. */
async function stream(path: string, body: Record<string, unknown>) {
  const response = await call(path, { method: 'POST', body });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const updates = response.status === 200 ? response.text.trim().split('\n').map((line) => JSON.parse(line) as any) : [];
  return { status: response.status, text: response.text, updates, data: updates.at(-1) ?? response.data };
}

const MIGRATIONS = fileURLToPath(import.meta.resolve('../migrations'));
const migrate = (file: string) => {
  const sql = readFileSync(`${MIGRATIONS}/${file}`, 'utf8').replace(/^\s*--.*$/gm, '');
  return env.DB.batch(sql.split(';').map((s) => s.trim()).filter(Boolean).map((s) => env.DB.prepare(s)));
};

beforeAll(async () => {
  const proxy = await getPlatformProxy<Env>({ configPath: fileURLToPath(import.meta.resolve('../wrangler.jsonc')), persist: false });
  dispose = proxy.dispose;
  env = {
    // Set here, so that the developer's own .dev.vars cannot change what the tests check.
    ...proxy.env, ALLOW_LOCAL_ADDONS: 'false', OWNER_PASSWORD: PASSWORD, ENCRYPTION_KEY: Buffer.alloc(32, 9).toString('base64'), TMDB_ACCESS_TOKEN: 'x'.repeat(60),
    ALLOWED_ORIGINS: '', TMDB_API_BASE: '',
    // These tests ask and look up far more in a minute than a person would.
    API_LIMITER: { limit: async () => ({ success: true }) },
    RESOLVE_LIMITER: { limit: async () => ({ success: !blocked }) },
    // Rooms have tests of their own. This only remembers what it was asked.
    ROOMS: {
      getByName: (name: string) => ({
        open: async (room: unknown) => { rooms.set(name, room); }, look: async () => rooms.get(name) ?? null,
        fetch: async (_url: string, { headers }: { headers: Record<string, string> }) => Response.json({ name, seat: JSON.parse(decodeURIComponent(headers['x-seat']!)) as unknown }),
      }),
    } as unknown as Env['ROOMS'],
  };
  for (const file of readdirSync(MIGRATIONS).sort()) await migrate(file);
  vi.stubGlobal('fetch', fakeWorld);
  vi.spyOn(console, 'error').mockImplementation(() => {});

  const login = await call('/session', { method: 'POST', body: { password: PASSWORD } });
  expect(login.status).toBe(200);
  cookie = login.headers.get('set-cookie')!.split(';')[0]!;
});
beforeEach(() => { calls.length = 0; });
afterAll(async () => { await Promise.all(pending); vi.unstubAllGlobals(); await dispose(); });

describe('access', () => {
  it('sets a hardened session cookie and stores only its hash', async () => {
    const response = await call('/session', { method: 'POST', body: { password: PASSWORD } });
    expect(response.headers.get('set-cookie')).toMatch(/^__Host-nuvio=.*HttpOnly.*Secure.*SameSite=Strict/);
    const token = /=([^;]+)/.exec(response.headers.get('set-cookie')!)![1]!;
    const { results } = await env.DB.prepare('SELECT token_hash FROM sessions').all();
    expect(JSON.stringify(results)).not.toContain(token);
  });

  it('opens nothing but the sign-in without a session', async () => {
    // Taken from the app itself, so that a new route cannot be forgotten here.
    const routes = [...new Set(app.routes.filter(({ method }) => method !== 'ALL').map(({ method, path }) => `${method} ${path.replace('/api', '')}`))];
    expect(routes.length).toBeGreaterThan(40);
    const open: string[] = [];
    for (const route of routes) {
      const [method, path] = route.split(' ') as [string, string];
      const { status } = await call(path.replace(/:type/, 'movie').replace(/:\w+/g, '1'), { method, cookie: 'x=y', ...(method === 'GET' ? {} : { body: {} }) });
      if (status !== 401) open.push(route);
    }
    expect(open.sort()).toEqual(['GET /session', 'POST /session']);
  });

  it('refuses requests from other sites, and writes without an origin', async () => {
    expect((await call('/settings', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('/settings/cache', { method: 'DELETE', origin: null })).status).toBe(403);
    const response = await call('/settings');
    expect(response.headers.get('access-control-allow-origin')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });

  it('blocks repeated wrong passwords, even when the right one follows', async () => {
    const ip = '198.51.100.7';
    for (let i = 0; i < 6; i++) expect((await call('/session', { method: 'POST', body: { password: 'nope' }, ip })).status).toBe(403);
    expect((await call('/session', { method: 'POST', body: { password: PASSWORD }, ip })).status).toBe(429);
    expect((await call('/session', { method: 'POST', body: { password: PASSWORD }, ip: '198.51.100.8' })).status).toBe(200);
  });

  it('counts attempts made at the same moment', async () => {
    const tries = await Promise.all(Array.from({ length: 20 }, () => call('/session', { method: 'POST', body: { password: 'nope' }, ip: '198.51.100.20' })));
    expect(tries.filter(({ status }) => status === 403)).toHaveLength(6);
    expect(tries.filter(({ status }) => status === 429)).toHaveLength(14);
  });

  it('stops guessing from many addresses together, and does not count right passwords', async () => {
    await env.DB.prepare('DELETE FROM login_attempts').run();
    const enter = (password: string, ip: string) => call('/session', { method: 'POST', body: { password }, ip }).then(({ status }) => status);
    for (let i = 0; i < 45; i++) expect(await enter(PASSWORD, '198.51.100.30')).toBe(200);
    for (let i = 0; i < 40; i++) expect(await enter('nope', `198.51.101.${i}`)).toBe(403);
    expect(await enter('nope', '198.51.102.1')).toBe(429);
    await env.DB.prepare('DELETE FROM login_attempts').run();
  });

  it('ends a session on sign-out', async () => {
    const own = (await call('/session', { method: 'POST', body: { password: PASSWORD } })).headers.get('set-cookie')!.split(';')[0]!;
    expect((await call('/settings', { cookie: own })).status).toBe(200);
    expect((await call('/session', { method: 'DELETE', cookie: own })).status).toBe(204);
    expect((await call('/settings', { cookie: own })).status).toBe(401);
  });
});

describe('catalogue', () => {
  it('serves lists and caches them', async () => {
    const first = await call('/catalog/list/movie/trending');
    expect(first.data.results[0]).toMatchObject({ type: 'movie', title: 'Dune: Part Two', year: 2024 });
    await Promise.all(pending);
    calls.length = 0;
    await call('/catalog/list/movie/trending');
    expect(calls).toHaveLength(0);
  });
  it('starts afresh after the cache is cleared', async () => {
    await call('/settings/cache', { method: 'DELETE' });
    await call('/catalog/list/movie/trending');
    expect(calls).toHaveLength(1);
  });
  it('returns full details', async () => {
    expect((await call('/catalog/movie/693134')).data).toMatchObject({ runtime: 167, certification: 'PG-13', crew: [{ name: 'Denis Villeneuve', role: 'Director' }] });
    expect((await call('/catalog/tv/95396')).data).toMatchObject({ seasons: [{ number: 1 }, { number: 2 }], lastAired: { season: 2, episode: 10 } });
    expect((await call('/catalog/tv/95396/season/2')).data.episodes).toHaveLength(10);
  });
  it('searches with and without refinements', async () => {
    expect((await call('/catalog/search?q=dune')).data.results).toHaveLength(2);
    expect((await call('/catalog/search?q=the&genre=80&sort=rating')).data.results.map((r: { title: string }) => r.title).slice(0, 2)).toEqual(['The Godfather', 'The Shawshank Redemption']);
  });
  it('validates input and passes on 404s', async () => {
    expect((await call('/catalog/movie/abc')).status).toBe(400);
    expect((await call('/catalog/search?q=')).status).toBe(400);
    expect((await call('/catalog/list/tv/upcoming')).status).toBe(404);
    expect((await call('/catalog/movie/999')).status).toBe(404);
  });
});

describe('library', () => {
  it('keeps a watchlist', async () => {
    await call('/library/lists/watchlist/movie/27205', { method: 'PUT' });
    expect((await call('/library/lists/watchlist')).data).toMatchObject([{ id: 27205, title: 'Inception' }]);
    expect((await call('/library/state/movie/27205')).data).toMatchObject({ watchlist: true, favorite: false });
    await call('/library/lists/watchlist/movie/27205', { method: 'DELETE' });
    expect((await call('/library/lists/watchlist')).data).toEqual([]);
  });

  it('remembers a position, then clears it when the film ends', async () => {
    await call('/library/progress', { method: 'PUT', body: { type: 'movie', id: 157336, position: 1200, duration: 10140 } });
    expect((await call('/library/continue')).data).toMatchObject([{ id: 157336, season: null, position: 1200 }]);
    expect((await call('/library/state/movie/157336')).data.resume).toEqual({ position: 1200, duration: 10140 });
    const end = await call('/library/progress', { method: 'PUT', body: { type: 'movie', id: 157336, position: 10100, duration: 10140 } });
    expect(end.data).toEqual({ completed: true, upNext: null });
    expect((await call('/library/continue')).data).toEqual([]);
    expect((await call('/library/history')).data.items).toHaveLength(1);
  });

  it('has nothing left to continue once a film is marked as watched by hand', async () => {
    await call('/library/progress', { method: 'PUT', body: { type: 'movie', id: 27205, position: 1200, duration: 8880 } });
    await call('/library/watched', { method: 'PUT', body: { type: 'movie', id: 27205, watched: true } });
    expect((await call('/library/continue')).data).toEqual([]);
    expect((await call('/library/state/movie/27205')).data).toMatchObject({ progress: [{ completed: true }], resume: null });
    await call('/library/watched', { method: 'PUT', body: { type: 'movie', id: 27205, watched: false } });
    expect((await call('/library/state/movie/27205')).data.progress).toEqual([]);
  });

  it('moves on to the next episode, across seasons, and stops at the last', async () => {
    const watch = (season: number, episode: number) => call('/library/progress', { method: 'PUT', body: { type: 'tv', id: 95396, season, episode, position: 2990, duration: 3000 } });
    expect((await watch(1, 1)).data.upNext).toMatchObject({ season: 1, episode: 2 });
    expect((await watch(1, 9)).data.upNext).toMatchObject({ season: 2, episode: 1 });
    expect((await call('/library/continue')).data).toMatchObject([{ season: 2, episode: 1, position: 0 }]);
    expect((await watch(2, 10)).data.upNext).toBeNull();
    expect((await call('/library/continue')).data).toEqual([]);
  });

  it('continues a next episode that was already started', async () => {
    const save = (episode: number, position: number) => call('/library/progress', { method: 'PUT', body: { type: 'tv', id: 1396, season: 1, episode, position, duration: 3000 } });
    await save(4, 900);
    await save(3, 2990);
    expect((await call('/library/continue')).data).toMatchObject([{ id: 1396, season: 1, episode: 4, position: 900, duration: 3000 }]);
    await call('/library/continue/tv/1396', { method: 'DELETE' });
  });

  it('recommends from what was watched, leaving that out', async () => {
    const { forYou, because } = (await call('/catalog/recommended')).data;
    expect(forYou.length).toBeGreaterThan(3);
    expect(because[0]).toMatchObject({ title: expect.any(String) });
    expect([forYou, ...because.map((row: any) => row.cards)].flat().some((t: { id: number }) => t.id === 157336)).toBe(false);
  });

  it('needs an episode for shows', async () => {
    expect((await call('/library/progress', { method: 'PUT', body: { type: 'tv', id: 95396, position: 1, duration: 10 } })).status).toBe(400);
  });

  it('counts an episode as watched when its credits start early', async () => {
    const save = (finished?: boolean) => call('/library/progress', { method: 'PUT', body: { type: 'tv', id: 1396, season: 1, episode: 6, position: 2600, duration: 3000, ...(finished === undefined ? {} : { finished }) } });
    expect((await save()).data).toMatchObject({ completed: false });
    expect((await save(true)).data).toMatchObject({ completed: true });
  });

  it('tells where the intro and the credits are', async () => {
    const url = '/catalog/segments/tv/95396?season=2&episode=3&length=3000';
    const expected = [{ kind: 'recap', start: 0, end: 40 }, { kind: 'intro', start: 130, end: 211 }, { kind: 'credits', start: 2600, end: 3000 }];
    expect((await call(url)).data).toEqual(expected);
    const asked = calls.filter(({ url: { hostname } }) => /introdb/.test(hostname));
    expect(asked.map(({ url: { search } }) => search).sort()).toEqual(['?imdb_id=tt11280740&season=2&episode=3', '?tmdb_id=95396&season=2&episode=3&duration_ms=3000000&details=true']);
    // The next person gets the same answer without anybody being asked again.
    await Promise.all(pending);
    calls.length = 0;
    expect((await call(url)).data).toEqual(expected);
    expect(calls.filter(({ url: { hostname } }) => /introdb/.test(hostname))).toEqual([]);
    for (const wrong of ['/catalog/segments/tv/95396?length=3000', '/catalog/segments/tv/95396?season=2&episode=3', '/catalog/segments/tv/95396?season=2&episode=3&length=1e9', '/catalog/segments/book/1?length=3000']) expect((await call(wrong)).status).toBe(400);
  });
});

describe('profiles', () => {
  const login = async () => (await call('/session', { method: 'POST', body: { password: PASSWORD } })).headers.get('set-cookie')!.split(';')[0]!;
  const create = async (name: string, color = 'sea') => (await call('/profiles', { method: 'POST', body: { name, color } })).data.find((p: any) => p.name === name);
  /** A device of its own, on which somebody was chosen. */
  const device = async (id: string) => {
    const own = await login();
    expect((await call('/session/profile', { method: 'PUT', cookie: own, body: { id } })).data).toMatchObject({ authenticated: true, profile: id });
    return (path: string, options: Parameters<typeof call>[1] = {}) => call(path, { cookie: own, ...options });
  };

  it('asks who is watching after signing in, and tells nobody else who there is', async () => {
    const own = await login();
    expect((await call('/session', { cookie: own })).data).toEqual({ authenticated: true, configured: true, profile: null, profiles: [{ id: 'owner', name: 'Owner', color: 'slate', picture: null, main: true }] });
    expect((await call('/session', { cookie: 'x=y' })).data).toEqual({ authenticated: false, configured: true, profile: null, profiles: [] });
  });

  it('keeps history, positions, lists, recommendations and preferences apart', async () => {
    const anna = await device((await create('Anna')).id);
    const ben = await device((await create('Ben')).id);
    const main = { history: (await call('/library/history')).data.items.length, continue: (await call('/library/continue')).data };
    expect(main.history).toBeGreaterThan(0);
    expect((await anna('/library/history')).data.items).toEqual([]);
    expect((await anna('/catalog/recommended')).data).toEqual({ forYou: [], because: [] });

    await anna('/library/progress', { method: 'PUT', body: { type: 'movie', id: 693134, position: 5000, duration: 10_000 } });
    await anna('/library/lists/watchlist/movie/27205', { method: 'PUT' });
    await anna('/settings/preferences', { method: 'PATCH', body: { subtitleLanguage: 'cs' } });
    expect((await anna('/library/continue')).data).toMatchObject([{ id: 693134, position: 5000 }]);
    expect((await anna('/catalog/recommended')).data.forYou.length).toBeGreaterThan(3);

    for (const other of [ben, call]) {
      expect((await other('/library/state/movie/693134')).data).toMatchObject({ watchlist: false, resume: null, progress: [] });
      expect((await other('/library/lists/watchlist')).data).toEqual([]);
      expect((await other('/settings')).data.preferences.subtitleLanguage).toBe('en');
    }
    expect((await ben('/catalog/recommended')).data.forYou).toEqual([]);
    expect((await call('/library/continue')).data).toEqual(main.continue);
    expect(JSON.stringify((await ben('/settings/export')).data)).not.toContain('Dune');

    // Clearing one history leaves the others alone.
    await ben('/library/history', { method: 'DELETE' });
    expect((await anna('/library/history')).data.items).toHaveLength(1);
    expect((await call('/library/history')).data.items).toHaveLength(main.history);
  });

  it('refuses to save for somebody else after a switch in another tab', async () => {
    const [anna, ben] = (await call('/session')).data.profiles.slice(1);
    const phone = await device(anna.id);
    const save = { method: 'PUT', body: { type: 'movie', id: 27205, position: 3000, duration: 8880 }, profile: anna.id };
    expect((await phone('/library/progress', save)).status).toBe(200);
    await phone('/session/profile', { method: 'PUT', body: { id: ben.id }, profile: anna.id });
    const late = await phone('/library/progress', save);
    expect([late.status, late.data.error.code]).toEqual([409, 'profile_changed']);
    expect((await phone('/library/continue', { profile: ben.id })).data).toEqual([]);
  });

  it('lets only the main profile change what is shared', async () => {
    const anna = await device((await call('/session')).data.profiles[1].id);
    expect((await anna('/engine')).status).toBe(200);
    expect((await anna('/settings')).data.tmdb.configured).toBe(true);
    for (const [method, path] of [['PATCH', '/engine'], ['GET', '/engine/marketplace'], ['PUT', '/engine/services/premiumize'], ['GET', '/engine/addons/x/setup'], ['PUT', '/settings/tmdb'], ['DELETE', '/settings/tmdb'], ['DELETE', '/settings/cache']] as const) {
      expect([path, (await anna(path, { method, ...(method === 'GET' ? {} : { body: {} }) })).status]).toEqual([path, 403]);
    }
  });

  it('can be renamed and deleted, with everything in them, but the main one stays', async () => {
    const [main, anna] = (await call('/session')).data.profiles;
    const phone = await device(anna.id);
    expect((await call(`/profiles/${anna.id}`, { method: 'PUT', body: { name: ' Anička ', color: 'plum' } })).data[1]).toEqual({ ...anna, name: 'Anička', color: 'plum' });
    expect((await call(`/profiles/${main.id}`, { method: 'PUT', body: { name: 'Me', color: 'ash' } })).data[0]).toEqual({ id: 'owner', name: 'Me', color: 'ash', picture: null, main: true });
    expect((await call(`/profiles/${main.id}`, { method: 'DELETE' })).status).toBe(400);
    expect((await call(`/profiles/${anna.id}`, { method: 'DELETE' })).data.some((p: any) => p.id === anna.id)).toBe(false);
    for (const table of ['history', 'progress', 'continue_watching', 'library_items', 'preferences']) {
      expect((await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).bind(anna.id).first('n'))).toBe(0);
    }
    // Her phone is asked again, and does not write into the main profile by mistake.
    expect((await phone('/session')).data).toMatchObject({ authenticated: true, profile: null });
    expect((await phone('/library/continue', { profile: anna.id })).status).toBe(409);
  });

  it('fetches the picture behind a link, and nothing that is not one', async () => {
    const attempt = (link: string) => call('/profiles/picture', { method: 'POST', body: { link } });
    const found = await attempt('https://pictures.example.org/me.jpg');
    expect([found.status, found.headers.get('content-type'), found.headers.get('x-content-type-options')]).toEqual([200, 'image/jpeg', 'nosniff']);
    const messages = await Promise.all(['page', 'drawing.svg', 'huge.jpg', 'private.jpg', 'gone.jpg'].map(async (path) => (await attempt(`https://pictures.example.org/${path}`)).data.error.message));
    expect(messages).toEqual([expect.stringContaining('web page'), expect.stringContaining('not a picture'), expect.stringContaining('10 MB'), expect.stringContaining('does not hand out'), expect.stringContaining('no picture')]);
    const before = calls.length;
    for (const link of ['http://127.0.0.1/x.jpg', 'https://10.0.0.1/x.jpg', 'https://localhost/x.jpg', 'file:///etc/passwd', 'javascript:alert(1)']) expect([link, (await attempt(link)).status]).toEqual([link, 400]);
    expect(calls).toHaveLength(before);
    expect((await attempt('https://redirect.example.org/x.jpg')).data.error.message).toContain('not allowed');
    expect(calls.some(({ url }) => url.hostname === '169.254.169.254')).toBe(false);
  });

  it('keeps a picture until it is replaced, taken away or goes with its profile', async () => {
    const picture = JPEG.toString('base64');
    const cy = (await call('/profiles', { method: 'POST', body: { name: 'Cy', color: 'moss', picture } })).data.find((p: any) => p.name === 'Cy');
    expect(cy.picture).toMatch(/^\/api\/profiles\/[\w-]+\/picture\?v=\d+$/);
    const path = cy.picture.replace('/api', '');
    const shown = await call(path);
    expect([shown.status, shown.headers.get('content-type'), shown.headers.get('cache-control')]).toEqual([200, 'image/jpeg', expect.stringContaining('private')]);
    expect((await call(path, { cookie: 'x=y' })).status).toBe(401);

    const change = async (body: object) => (await call(`/profiles/${cy.id}`, { method: 'PUT', body: { name: 'Cy', color: 'sea', ...body } })).data.find((p: any) => p.id === cy.id);
    expect((await change({})).picture).toBe(cy.picture);
    expect((await change({ picture })).picture).not.toBe(null);
    expect((await change({ picture: null })).picture).toBe(null);
    expect((await call(path)).status).toBe(404);
    for (const wrong of ['<svg>'.repeat(40), Buffer.from('GIF89a'.repeat(40)).toString('base64'), 'A'.repeat(200_000), 'https://pictures.example.org/me.jpg'.repeat(4)]) {
      expect((await call(`/profiles/${cy.id}`, { method: 'PUT', body: { name: 'Cy', color: 'sea', picture: wrong } })).status).toBe(400);
    }

    await change({ picture });
    await call(`/profiles/${cy.id}`, { method: 'DELETE' });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_pictures').first('n')).toBe(0);
  });

  it('checks names, colours and how many there are', async () => {
    const attempt = (body: unknown) => call('/profiles', { method: 'POST', body }).then(({ status }) => status);
    expect(await Promise.all([{ name: ' ', color: 'sea' }, { name: 'x'.repeat(21), color: 'sea' }, { name: 'Cy', color: 'red' }, { name: 'Cy' }].map(attempt))).toEqual([400, 400, 400, 400]);
    expect((await call('/session/profile', { method: 'PUT', body: { id: 'nobody' } })).status).toBe(404);
    expect((await call('/profiles/nobody', { method: 'PUT', body: { name: 'Cy', color: 'sea' } })).status).toBe(404);
    const count = async () => (await call('/session')).data.profiles.length;
    const before = await count();
    const statuses = await Promise.all(Array.from({ length: MAX_PROFILES }, (_, i) => attempt({ name: `P${i}`, color: 'moss' })));
    expect(statuses.filter((status) => status === 200)).toHaveLength(MAX_PROFILES - before);
    expect(await count()).toBe(MAX_PROFILES);
    const { profiles } = (await call('/session')).data;
    for (const { id, main } of profiles) if (!main) await call(`/profiles/${id}`, { method: 'DELETE' });
  });
});

describe('watching together', () => {
  const room = { title: { type: 'movie', id: 693134 }, source: { ref: 'r'.repeat(60), label: '1080p', like: { addonId: 'one', resolution: 1080, variant: 'original' } }, member: 'member-anna', playing: false, position: 12.5, rate: 1 };
  it('opens a room for the account, under a name nobody can guess', async () => {
    const made = await call('/rooms', { method: 'POST', body: room });
    expect(made.status).toBe(201);
    expect(made.data.code).toMatch(/^[\w-]{12}$/);
    expect([...rooms.keys()]).toEqual([`owner:${made.data.code}`]);
    expect((await call(`/rooms/${made.data.code}`)).data).toMatchObject({ title: { id: 693134, season: null }, position: 12.5 });
    expect((await call('/rooms/aaaaaaaaaaaa')).status).toBe(404);
    expect((await call('/rooms/short')).status).toBe(400);
    for (const wrong of [{ title: { type: 'movie', id: 'x' } }, { source: { ...room.source, ref: 'https://example.org/film.mp4' } }, { position: -1 }, { rate: 50 }, { member: 'a b' }]) {
      expect((await call('/rooms', { method: 'POST', body: { ...room, ...wrong } })).status).toBe(400);
    }
  });
  it('lets in whoever is signed in, as the person they are', async () => {
    const { code } = (await call('/rooms', { method: 'POST', body: room })).data;
    const upgrade = { upgrade: 'websocket' };
    const enter = (query: string, options: Parameters<typeof call>[1] = {}) => call(`/rooms/${code}/live?${query}`, { headers: upgrade, ...options });
    const { status, data } = await enter('member=member-anna&profile=owner');
    expect(status).toBe(200);
    expect(data).toMatchObject({ name: `owner:${code}`, seat: { id: 'member-anna', person: { profile: 'owner' } } });
    expect((await enter('member=member-anna&profile=somebody-else')).data.error.code).toBe('profile_changed');
    expect((await enter('member=x&profile=owner')).status).toBe(400);
    expect((await enter('member=member-anna&profile=owner', { origin: 'https://evil.example' })).status).toBe(403);
    expect((await enter('member=member-anna&profile=owner', { cookie: 'x=y' })).status).toBe(401);
    expect((await call(`/rooms/${code}/live?member=member-anna&profile=owner`)).status).toBe(400);
  });
});

describe('settings', () => {
  it('prefers English sound until told otherwise', async () => {
    const save = (audioLanguage: unknown) => call('/settings/preferences', { method: 'PATCH', body: { audioLanguage } });
    expect((await call('/settings')).data.preferences.audioLanguage).toBe('en');
    expect((await save(null)).data.audioLanguage).toBeNull();
    expect((await call('/settings')).data.preferences.audioLanguage).toBeNull();
    expect((await save('english')).status).toBe(400);
    expect((await save('en')).data.audioLanguage).toBe('en');
  });
  it('saves valid preferences and refuses others', async () => {
    expect((await call('/settings/preferences', { method: 'PATCH', body: { language: 'cs-CZ', seekStep: 30 } })).data).toMatchObject({ language: 'cs-CZ', seekStep: 30 });
    expect((await call('/settings/preferences', { method: 'PATCH', body: { seekStep: 9 } })).status).toBe(400);
    expect((await call('/settings/preferences', { method: 'PATCH', body: { isAdmin: true } })).status).toBe(400);
    await call('/settings/preferences', { method: 'PATCH', body: { language: 'en-US', seekStep: 10 } });
  });
  it('checks a TMDB key before keeping it', async () => {
    const bad = await call('/settings/tmdb', { method: 'PUT', body: { token: 'aaa.bbb.ccc' } });
    expect(bad).toMatchObject({ status: 400 });
    expect((await call('/settings')).data.tmdb).toEqual({ configured: true, source: 'secret' });
  });
});

describe('Premiumize', () => {
  it('refuses a wrong key', async () => {
    expect((await call('/engine')).data).toMatchObject({ active: { id: 'main', name: 'My configuration' }, addons: [] });
    expect(await call('/engine/services/premiumize', { method: 'PUT', body: { key: 'wrongkey12345' } })).toMatchObject({ status: 424 });
    expect((await call('/engine')).data.services[0]).toMatchObject({ id: 'premiumize', connected: false });
  });

  it('connects, encrypts the key and keeps it out of every reply and URL', async () => {
    const connected = await call('/engine/services/premiumize', { method: 'PUT', body: { key: PM_KEY } });
    expect(connected.data.services).toMatchObject([{ id: 'premiumize', connected: true, health: { state: 'ok' } }, { id: 'realdebrid', connected: false }, { id: 'alldebrid' }, { id: 'torbox' }]);
    expect((await call('/engine/services/premiumize/account')).data).toMatchObject({ plan: 'Premium', used: 0.25 });
    expect(JSON.stringify(await env.DB.prepare('SELECT * FROM providers').all())).not.toContain(PM_KEY);
    for (const path of ['/engine', '/engine/configs/main/export', '/settings', '/settings/export', '/engine/services/premiumize/account']) expect((await call(path)).text).not.toContain(PM_KEY);
    expect(calls.some(({ url }) => url.href.includes(PM_KEY))).toBe(false);
  });

  it('opens what add-ons find, and never looks through the files in the account', async () => {
    expect((await discover({ type: 'movie', id: 693134 })).data).toMatchObject({ sources: [], reports: [] });
    expect((await call('/engine/addons', { method: 'POST', body: { link: 'cloud' } })).status).toBe(400);
    expect((await call('/premiumize/folder')).status).toBe(404);
    expect(calls.some(({ url }) => /\/(item|folder)\//.test(url.pathname))).toBe(false);
  });

  it('refuses a forged reference', async () => {
    expect((await call('/resolution', { method: 'POST', body: { ref: 'A'.repeat(80) } })).status).toBe(400);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
const engine = async () => (await call('/engine')).data as any;
const patch = (body: unknown) => call('/engine', { method: 'PATCH', body });
const add = (link: string, values?: Record<string, string>) => call('/engine/addons', { method: 'POST', body: { link, ...(values ? { values } : {}) } });
const dune = { type: 'movie', id: 693134 };
const open = (source: { ref: string }) => call('/resolution', { method: 'POST', body: { ref: source.ref } });
const asked = (host: string) => calls.filter((c) => c.url.hostname === host).map((c) => decodeURIComponent(c.url.pathname));
const byName = (data: any, part: string) => data.sources.find((s: { title: string }) => s.title.includes(part));

describe('add-ons', () => {
  it.each([
    ['http://addons.example.org/manifest.json', 'https'], ['https://10.0.0.5/manifest.json', 'IP addresses'], ['http://localhost:7000/manifest.json', 'https'], ['https://nothing.example.org/manifest.json', 'could not be reached'],
    ['https://addons.example.org/catalogue/manifest.json', 'It offers catalog, meta, but no streams'], ['https://addons.example.org/setup/manifest.json', 'set up on its own page first'],
    ['https://redirect.example.org/manifest.json', 'redirected to an address that is not allowed'],
  ])('refuses %s', async (link, reason) => {
    const response = await add(link);
    expect(response.status).toBeGreaterThanOrEqual(400);
    expect(response.data.error.message).toContain(reason);
    expect(calls.some((c) => c.url.hostname === '169.254.169.254')).toBe(false);
  });

  it('shows what an add-on is before saving it', async () => {
    const preview = await call('/engine/addons/inspect', { method: 'POST', body: { link: ADDON } });
    expect(preview.data).toMatchObject({ problem: null, setupUrl: null, installed: false, warnings: [expect.stringContaining('torrents')], manifest: { name: 'First', version: '2.1.0', host: 'addons.example.org', types: ['movie', 'series'], resources: [{ name: 'catalog' }, { name: 'stream' }] } });
    expect((await call('/engine/addons/inspect', { method: 'POST', body: { link: 'https://addons.example.org/setup/manifest.json' } })).data).toMatchObject({ problem: expect.stringContaining('own page'), setupUrl: null });
    expect((await engine()).addons).toEqual([]);
  });

  it('adds any compatible one, keeps the link secret, and refuses the same one twice', async () => {
    const first = await add(ADDON.replace('https:', 'stremio:'));
    expect(first).toMatchObject({ status: 201, data: { addons: [{ name: 'First', health: { state: 'ok' }, personalLink: true }] } });
    expect((await add(SECOND)).status).toBe(201);
    expect((await add(ADDON)).data.error.message).toContain('already');
    for (const path of ['/engine', '/engine/configs/main/export', '/settings/export']) expect((await call(path)).text).not.toContain('secret-user-config');
    for (const table of ['providers', 'engine_configs', 'engine_versions']) expect(JSON.stringify(await env.DB.prepare(`SELECT * FROM ${table}`).all())).not.toContain('secret-user-config');
  });

  it('asks every add-on about a film by IMDb id and reports as they answer', async () => {
    const { updates, data } = await discover(dune);
    expect(asked('addons.example.org')).toEqual(['/secret-user-config/stream/movie/tt15239678.json']);
    expect(asked('second.example.org')).toEqual(['/stream/movie/tt15239678.json']);
    expect(updates[0]).toMatchObject({ done: false, sources: [], config: 'My configuration' });
    expect(updates[0].reports.every((r: { status: string }) => r.status === 'pending')).toBe(true);
    expect(data.reports.map((r: any) => [r.name, r.status])).toEqual([['First', 'ok'], ['Second', 'ok']]);
  });

  it('merges duplicates and says what each source would do', async () => {
    const { data } = await discover(dune);
    const shared = data.sources.filter((s: { title: string }) => s.title.includes('DDP5.1.x264'));
    expect(shared).toMatchObject([{ availability: 'cached', action: 'play', playability: 'playable', service: { id: 'premiumize', name: 'Premiumize' }, seeders: 120, sizeBytes: 5_200_000_000, audio: ['Dolby Digital Plus'], addonName: 'First', alsoFrom: ['Second'] }]);
    expect(shared[0].formatted).toEqual({ title: '1080p', body: 'Dune.Part.Two.2024.1080p.WEB-DL.DDP5.1.x264.mkv\nWEB-DL · H.264 · Dolby Digital Plus · 5.1\n5.2 GB · MKV' });
    expect(data.duplicates).toBeGreaterThan(0);
    expect(byName(data, 'REMUX')).toMatchObject({ availability: 'uncached', action: 'prepare', resolution: 2160, quality: 'Remux', videoCodec: 'HEVC', languages: ['en', 'cs'] });
    expect(data.sources.filter((s: { action: string }) => s.action === 'external')).toMatchObject([{ externalUrl: 'https://shop.example.com/dune', title: 'Shop' }]);
    // Nothing about where files are reaches the browser.
    expect(JSON.stringify(data)).not.toMatch(/secret-user-config|video\.example\.net|aaaaaaaaaaaaaaaaaaaa|cdn\.premiumize/);
  });

  it('opens a torrent through its service, and only then', async () => {
    const { data } = await discover(dune);
    expect(calls.some((c) => c.url.pathname.includes('directdl') || c.url.pathname.includes('transfer/create'))).toBe(false);
    const opened = await open(byName(data, 'DDP5.1.x264'));
    expect(opened.data).toMatchObject({ url: 'https://cdn.premiumize.example.com/dl/dune-web.mp4', openedBy: 'Premiumize', subtitles: [{ language: 'cs' }] });
    expect((await call(opened.data.subtitles[0].url.replace('/api', ''))).text).toContain('Písek');
  });

  it('opens a direct stream through its add-on without a service, and hides the add-on link', async () => {
    const { data } = await discover(dune);
    calls.length = 0;
    const opened = await open(byName(data, '720p'));
    expect(opened.data).toMatchObject({ url: 'https://video.example.net/dune-720.mp4', openedBy: 'First' });
    expect(calls.map((c) => c.url.hostname)).toEqual(['addons.example.org']);
    expect((await open(byName(data, '480p'))).data.error).toMatchObject({ code: 'link_expired', message: expect.stringContaining('no longer has this source') });
  });

  it('fetches a torrent into the service only when asked, and reports progress', async () => {
    const { data } = await discover(dune);
    const prepared = await call('/resolution/prepare', { method: 'POST', body: { ref: byName(data, 'REMUX').ref } });
    expect(prepared).toMatchObject({ status: 202, data: { service: { id: 'premiumize', name: 'Premiumize' }, transferId: 'new-transfer' } });
    expect(new URLSearchParams(calls.at(-1)!.body).get('src')).toMatch(/^magnet:\?xt=urn:btih:b{40}&dn=Dune/);
    expect((await call('/resolution/prepare/premiumize/t1')).data).toEqual({ status: 'running', progress: 0.5, message: null });
    expect((await open(byName(data, 'REMUX'))).data.error).toMatchObject({ code: 'not_ready', message: expect.stringContaining('does not have this ready') });
    expect((await call('/resolution/prepare', { method: 'POST', body: { ref: byName(data, '720p').ref } })).status).toBe(400);
  });

  it('asks for the exact episode and opens that file from a season', async () => {
    const { data } = await discover({ type: 'tv', id: 95396, season: 2, episode: 3 });
    expect(asked('addons.example.org')).toEqual(['/secret-user-config/stream/series/tt11280740:2:3.json']);
    expect(asked('second.example.org')).toEqual([]);
    expect(data.reports.find((r: { name: string }) => r.name === 'Second')).toMatchObject({ status: 'skipped', message: 'Has no shows.' });
    const source = data.sources.find((s: { addonName: string }) => s.addonName === 'First');
    expect((await open(source)).data).toMatchObject({ url: 'https://cdn.premiumize.example.com/dl/s02e03.mp4', fileName: 'Severance.S02E03.1080p.WEB-DL.x264.mp4' });
  });

  it('can be renamed, reordered, limited, switched off and removed', async () => {
    const { active: { config } } = await engine();
    const [first, second] = config.addons;
    await patch({ addons: [{ ...second, name: 'Mine' }, { ...first, timeoutMs: 5000, types: ['tv'] }] });
    expect((await discover(dune)).data.reports).toMatchObject([{ name: 'Mine', status: 'ok' }, { name: 'First', status: 'skipped', message: 'Not used for films.' }]);
    expect((await engine()).active.config.addons.map((a: any) => a.timeoutMs)).toEqual([null, 5000]);
    await patch({ addons: [{ ...second, enabled: false }, first] });
    expect((await discover(dune)).data.reports).toMatchObject([{ name: 'First', status: 'ok' }]);
    expect((await patch({ addons: [{ ...first, timeoutMs: 1 }] })).status).toBe(400);
    expect((await patch({ addons: [{ ...first, id: 'stremio-addon:someone-else' }] })).data.error.message).toContain('not connected');
    expect((await patch({ addons: [first] })).data.addons.map((a: any) => a.name)).toEqual(['First']);
    // Its link is still known to the earlier version, so adding it again is quick and keeps its id.
    expect((await add(SECOND)).data.active.config.addons.at(-1).id).toBe(second.id);
  });

  it('that list their settings get a form, whose answers stay on the server', async () => {
    const form = 'https://addons.example.org/form/manifest.json';
    expect((await call('/engine/addons/inspect', { method: 'POST', body: { link: form } })).data).toMatchObject({ problem: null, manifest: { options: [{ key: 'token', type: 'password' }, { key: 'hd', type: 'checkbox' }] }, values: { token: '', hd: '' } });
    expect((await add(form, { hd: 'on' })).data.error.message).toBe('Token is required.');
    const { data } = await add(form, { token: 'my-secret-token', hd: 'on' });
    const { id } = data.addons.at(-1);
    expect(asked('addons.example.org').at(-1)).toBe('/form/{"token":"my-secret-token","hd":"on"}/manifest.json');
    const setup = await call(`/engine/addons/${id}/setup`);
    expect(setup.data).toEqual({ values: { token: '', hd: 'on' }, setupUrl: null });
    await call(`/engine/addons/${id}`, { method: 'PUT', body: { values: { token: '', hd: '' } } });
    expect(asked('addons.example.org').at(-1)).toBe('/form/{"token":"my-secret-token"}/manifest.json');
    expect((await engine()).addons.at(-1)).toMatchObject({ id, name: 'With a form', options: [{ key: 'token' }, { key: 'hd' }] });
    expect((await call('/engine')).text).not.toContain('my-secret-token');
    await patch({ addons: (await engine()).active.config.addons.filter((a: any) => a.id !== id) });
  });

  it('can bring subtitles for the file that is playing', async () => {
    const { data } = await add('https://second.example.org/words/manifest.json');
    const { id } = data.addons.at(-1);
    expect((await discover(dune)).data.reports.some((r: any) => r.addonId === id)).toBe(false);
    calls.length = 0;
    const found = await subtitles({ ...dune, fileName: 'Dune & co.mkv', sizeBytes: 123 });
    expect(asked('second.example.org')).toEqual(['/words/subtitles/movie/tt15239678/filename=Dune & co.mkv&videoSize=123.json']);
    expect(found.data).toMatchObject({ tracks: [{ label: 'Czech', language: 'cs', from: 'Words', name: null }, { label: 'English', from: 'Words' }], asked: [{ name: 'Words', found: 2, problem: null }] });
    // It says so when one fails, instead of only bringing nothing.
    wordless = true;
    expect((await subtitles(dune)).data).toEqual({ tracks: [], asked: [{ name: 'Words', found: 0, problem: expect.stringContaining('503') }], done: true });
    wordless = false;
    expect(found.text).not.toContain('second.example.org');
    expect((await call(found.data.tracks[0].url.replace('/api', ''))).text).toContain('Slova');
    // An address inside someone's network is refused when it is used.
    expect((await call(found.data.tracks[1].url.replace('/api', ''))).status).toBe(400);
    await patch({ addons: (await engine()).active.config.addons.filter((a: any) => a.id !== id) });
  });
});

it('limits how many lookups can be started', async () => {
  blocked = true;
  expect((await discover(dune)).status).toBe(429);
  expect((await add(SECOND)).status).toBe(429);
  blocked = false;
});

describe('the marketplace', () => {
  it('is read from directories, and leaves out what does not fit', async () => {
    await patch({ directories: [{ id: 'mine', name: 'Mine', url: DIRECTORY, enabled: true }, { id: 'down', name: 'Down', url: 'https://directory.example.org/down.json', enabled: true }] });
    const { data } = await call('/engine/marketplace');
    expect(data.entries.map((e: any) => [e.name, e.directory])).toEqual([['Second', 'Mine'], ['Lists', 'Mine']]);
    expect(data.entries.at(-1)).toMatchObject({ link: 'https://catalogue.example.org/manifest.json', resources: ['catalog'], adult: true });
    expect(data.directories).toMatchObject([{ name: 'Mine', count: 2, error: null }, { name: 'Down', count: 0, error: expect.stringContaining('500') }]);
    calls.length = 0;
    await call('/engine/marketplace');
    expect(asked('directory.example.org')).toEqual(['/down.json']);
    await call('/engine/marketplace?refresh=1');
    expect(asked('directory.example.org').sort()).toEqual(['/down.json', '/down.json', '/list.json']);
  });
});

describe('the engine’s settings', () => {
  it('filter, sort and format what is shown', async () => {
    const { active: { config } } = await engine();
    const attributes = { ...config.filters.attributes, resolution: { ...config.filters.attributes.resolution, exclude: ['2160p'] }, availability: { ...config.filters.attributes.availability, exclude: ['external'] } };
    const before = (await discover(dune)).data;
    await patch({
      filters: { ...config.filters, attributes }, sorting: { ...config.sorting, rules: [{ key: 'resolution', reverse: true }] },
      format: { template: 'mine', custom: [{ id: 'mine', name: 'Mine', title: 'R{stream.resolution}', body: '{addon.name}' }], replacements: [] },
    });
    const after = (await discover(dune)).data;
    expect(byName(before, 'REMUX')).toBeTruthy();
    expect(byName(after, 'REMUX')).toBeUndefined();
    expect(after.removed).toEqual(expect.arrayContaining([{ reason: 'Readiness', count: 1 }, { reason: 'Resolution', count: 1 }]));
    expect(after.sources[0].formatted).toEqual({ title: 'R480p', body: 'First' });
    expect((await discover({ ...dune, showAll: true })).data.sources.length).toBe(before.sources.length);
    await patch({ filters: config.filters, sorting: config.sorting, format: config.format });
  });

  it('list sources in another language than the preferred one last', async () => {
    const prefer = (audioLanguage: string | null) => call('/settings/preferences', { method: 'PATCH', body: { audioLanguage } });
    const list = async () => (await discover(dune)).data.sources.map((source: any) => [source.title.includes('iTA'), source.otherLanguage]);
    dubbed = true;
    const english = await list();
    expect(english.at(-1)).toEqual([true, true]);
    expect(english.flat().filter(Boolean)).toHaveLength(2);
    await prefer(null);
    expect((await list())[0]).toEqual([true, false]);
    await prefer('it');
    expect((await list())[0]).toEqual([true, false]);
    await prefer('en');
    dubbed = false;
  });

  it('refuse what makes no sense, and leave the rest as it was', async () => {
    const { active: { config } } = await engine();
    const bad = { ...config.filters, patterns: { require: [], exclude: ['(a+)+$'], prefer: [], keep: [] } };
    expect((await patch({ filters: bad })).data.error.message).toContain('can take forever');
    for (const body of [{ filters: {} }, { sorting: { ...config.sorting, rules: [{ key: 'nonsense', reverse: false }] } }, { timeoutMs: 5 }, { unknown: 1 }]) expect((await patch(body)).status).toBe(400);
    expect((await engine()).active.config).toEqual(config);
  });

  it('decide which service opens a torrent', async () => {
    const connected = await call('/engine/services/torbox', { method: 'PUT', body: { key: 'torbox-key-123' } });
    expect(connected.data.services[3]).toMatchObject({ id: 'torbox', connected: true });
    expect(byName((await discover(dune)).data, 'REMUX')).toMatchObject({ action: 'play', availability: 'cached', service: { id: 'torbox' } });
    const services = connected.data.active.config.services.map((s: any) => ({ ...s, enabled: s.id !== 'torbox' }));
    await patch({ services });
    expect(byName((await discover(dune)).data, 'REMUX')).toMatchObject({ action: 'prepare', service: { id: 'premiumize' } });
    await patch({ services: services.map((s: any) => ({ ...s, enabled: false })) });
    calls.length = 0;
    const { data } = await discover(dune);
    expect(calls.some((c) => c.url.pathname.includes('/cache/check'))).toBe(false);
    expect(byName(data, 'DDP5.1.x264')).toMatchObject({ action: 'none', playability: 'unsupported', note: expect.stringContaining('Connect a service') });
    await patch({ services: services.map((s: any) => ({ ...s, enabled: true })) });
    expect((await call('/engine/services/torbox', { method: 'DELETE' })).data.services[3].connected).toBe(false);
  });

  it('answer clearly when every add-on is switched off', async () => {
    const { active: { config } } = await engine();
    await patch({ addons: config.addons.map((a: any) => ({ ...a, enabled: false })) });
    calls.length = 0;
    expect(await discover(dune)).toMatchObject({ status: 200, updates: [{ done: true, sources: [], reports: [] }] });
    expect(calls.every((c) => c.url.hostname === 'api.themoviedb.org')).toBe(true);
    await patch({ addons: config.addons });
  });
});

describe('configurations', () => {
  it('are kept apart, and can be copied, renamed, switched and deleted', async () => {
    const created = await call('/engine/configs', { method: 'POST', body: { name: 'Second one' } });
    expect(created).toMatchObject({ status: 201, data: { active: { name: 'Second one' }, configs: [{ id: 'main', active: false }, { name: 'Second one', active: true }] } });
    const { id } = created.data.active;
    await patch({ timeoutMs: 9000 });
    await call(`/engine/configs/${id}`, { method: 'PATCH', body: { name: 'Renamed' } });
    expect((await call('/engine/configs/main/activate', { method: 'POST' })).data.active).toMatchObject({ id: 'main', config: { timeoutMs: 15_000 } });
    expect((await call('/engine/configs/main', { method: 'DELETE' })).data.error.message).toContain('in use');
    expect((await call(`/engine/configs/${id}/activate`, { method: 'POST' })).data.active).toMatchObject({ name: 'Renamed', config: { timeoutMs: 9000 } });
    await call('/engine/configs/main/activate', { method: 'POST' });
    expect((await call(`/engine/configs/${id}`, { method: 'DELETE' })).data.configs).toHaveLength(1);
    expect((await call('/engine/configs/nope/activate', { method: 'POST' })).status).toBe(404);
  });

  it('can go back to an earlier version', async () => {
    await call('/engine/configs/main/versions', { method: 'DELETE' });
    const { active: { config } } = await engine();
    await patch({ timeoutMs: 20_000 });
    await patch({ timeoutMs: 21_000 });
    const versions = (await call('/engine/configs/main/versions')).data;
    // Changes made in one sitting are taken back together.
    expect(versions).toMatchObject([{ reason: 'edit', addons: config.addons.length }]);
    expect((await call(`/engine/configs/main/versions/${versions[0].id}/restore`, { method: 'POST' })).data.active.config).toEqual(config);
    // Going back can itself be taken back.
    expect((await call('/engine/configs/main/versions')).data).toMatchObject([{ reason: 'restore' }, { reason: 'edit' }]);
  });

  it('can be exported and imported without keys or personal links', async () => {
    const { active } = await engine();
    const [first, second] = active.config.addons;
    await patch({ dedupe: { ...active.config.dedupe, exempt: [first.id, second.id] } });
    const file = await call('/engine/configs/main/export');
    expect(file.data.addons).toMatchObject([{ name: 'First', link: null }, { name: 'Second', link: SECOND }]);
    expect(file.text).not.toMatch(/secret-user-config|pmkey/);

    const back = await call('/engine/import', { method: 'POST', body: file.data });
    expect(back).toMatchObject({ status: 201, data: { missing: [], payload: { configs: { length: 2 }, active: { name: `${active.name} 2`, config: { addons: [{ id: first.id }, { id: second.id }] } } } } });
    await call('/engine/configs/main/activate', { method: 'POST' });
    await call(`/engine/configs/${back.data.payload.active.id}`, { method: 'DELETE' });

    // As on another installation, where neither add-on is known.
    const swap = (text: string) => text.replaceAll(first.id, 'stremio-addon:aaaa').replaceAll(second.id, 'stremio-addon:bbbb').replace('org.first', 'org.elsewhere').replace('"manifestId":"org.second"', '"manifestId":"org.second.old"');
    const elsewhere = await call('/engine/import', { method: 'POST', body: JSON.parse(swap(file.text)) });
    expect(elsewhere.data.missing).toMatchObject([{ name: 'First', reason: expect.stringContaining('personal settings') }]);
    const { config } = elsewhere.data.payload.active;
    expect(config.addons.map((a: any) => a.id)).toEqual([second.id]);
    expect(config.dedupe.exempt).toEqual([second.id]);
    await call('/engine/configs/main/activate', { method: 'POST' });
  });

  it('refuse files that are something else', async () => {
    for (const body of [{}, { app: 'other' }, { app: 'nuvio', kind: 'engine-config', name: 'x', addons: [], config: { version: 1, filters: { limits: { total: -4 } } } }]) {
      expect((await call('/engine/import', { method: 'POST', body })).status).toBe(400);
    }
  });

  it('forget the links of removed add-ons with their last version', async () => {
    const count = async () => (await env.DB.prepare("SELECT COUNT(*) AS n FROM providers WHERE kind = 'stremio-addon'").first<{ n: number }>())!.n;
    await env.DB.prepare('UPDATE providers SET created_at = 0').run();
    const before = await count();
    for (const { id, active } of (await engine()).configs) if (!active) await call(`/engine/configs/${id}`, { method: 'DELETE' });
    await patch({ addons: [] });
    expect(await count()).toBeGreaterThan(0);
    await call('/engine/configs/main/versions', { method: 'DELETE' });
    expect([before > 0, await count()]).toEqual([true, 0]);
  });

  it.each([['cloud', '0004_no_own_files.sql'], ['internet-archive', '0005_no_internet_archive.sql']])('lose the old built-in add-on %s, and nothing else', async (gone, file) => {
    const { active: { id, config: now } } = await engine();
    const entry = newAddonEntry('stremio-addon:kept');
    const config = { ...now, addons: [entry] };
    const old = JSON.stringify({ ...config, addons: [{ ...entry, id: gone }, { ...entry, name: 'Keep "me"' }] });
    await env.DB.batch([
      env.DB.prepare('UPDATE engine_configs SET data = ? WHERE id = ?').bind(old, id),
      env.DB.prepare("INSERT INTO engine_versions (user_id, config_id, data, reason, created_at) VALUES ('owner', ?, ?, 'edit', 0)").bind(id, old),
      env.DB.prepare("INSERT INTO providers (id, user_id, kind, name, config, created_at) VALUES (?1, 'owner', ?1, 'Old', '{}', 0)").bind(gone),
    ]);
    await migrate(file);
    expect((await engine()).active.config).toEqual({ ...config, addons: [{ ...entry, name: 'Keep "me"' }] });
    expect((await call(`/engine/configs/${id}/versions`)).data[0].addons).toBe(1);
    expect((await env.DB.prepare('SELECT id FROM providers').all()).results.map((row: any) => row.id)).toEqual(expect.arrayContaining(['premiumize']));
    expect(await env.DB.prepare('SELECT id FROM providers WHERE id = ?').bind(gone).first()).toBeNull();
    await env.DB.prepare('UPDATE engine_configs SET data = ? WHERE id = ?').bind(JSON.stringify(now), id).run();
  });

  it('are built from what was connected before they existed', async () => {
    const sealed = await seal(env.ENCRYPTION_KEY, 'provider:owner:stremio-addon:old', SECOND);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM engine_configs'),
      env.DB.prepare("UPDATE providers SET enabled = 1, priority = 100, config = '{\"openSources\":true}' WHERE id = 'premiumize'"),
      env.DB.prepare("INSERT INTO providers (id, user_id, kind, name, config, credentials_enc, priority, enabled, timeout_ms, created_at) VALUES ('stremio-addon:old', 'owner', 'stremio-addon', 'Second', '{\"id\":\"old shape\"}', ?, 50, 1, 7000, 0)").bind(sealed),
      env.DB.prepare("INSERT INTO preferences (user_id, data, updated_at) VALUES ('owner', '{\"language\":\"cs-CZ\",\"maxResolution\":1080,\"hideUnsupported\":true}', 0) ON CONFLICT (user_id) DO UPDATE SET data = excluded.data"),
    ]);
    const { active: { config }, addons } = await engine();
    expect(config.addons).toMatchObject([{ id: 'stremio-addon:old', enabled: true, timeoutMs: 7000 }]);
    expect(config.filters).toMatchObject({ hideUnplayable: true, attributes: { resolution: { exclude: ['2160p', '1440p'] } } });
    // The old row knew less about the add-on, so its manifest was read again.
    expect(addons[0]).toMatchObject({ manifestId: 'org.second', resources: [{ name: 'stream' }], personalLink: false });
    // Settings that no longer exist do not take the others with them.
    expect((await call('/settings')).data.preferences.language).toBe('cs-CZ');
  });
});

it('copies a whole setup to another installation, checked and encrypted there', async () => {
  const token = ['a', 'b', 'c'].map((letter) => letter.repeat(20)).join('.');
  const own = { key: env.ENCRYPTION_KEY, tmdb: env.TMDB_ACCESS_TOKEN };
  env.TMDB_ACCESS_TOKEN = token;
  expect((await call('/settings/tmdb', { method: 'PUT', body: { token } })).status).toBe(204);
  await call('/engine/services/premiumize', { method: 'PUT', body: { key: PM_KEY } });
  await add(ADDON);
  const before = await patch({ timeoutMs: 12_000 });
  const names = before.data.addons.map((a: any) => a.name);
  expect(names).toEqual(['Second', 'First']);
  const setup = await readSetup((sql: string) => env.DB.prepare(sql).all().then(({ results }) => results), own.key!);

  // The other installation has its own encryption key and an empty configuration.
  env.ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  await env.DB.batch(['engine_versions', 'engine_configs', 'providers', 'preferences'].map((table) => env.DB.prepare(`DELETE FROM ${table}`)));
  expect((await engine()).addons).toEqual([]);
  let drops = 1;
  const send = (async (url: string, init: RequestInit) => {
    if (url.endsWith('/engine') && drops-- > 0) throw new TypeError('fetch failed');
    return app.request(url, init, env, { waitUntil: (work: Promise<unknown>) => { pending.push(work); }, passThroughOnException() {}, props: {} } as unknown as ExecutionContext);
  }) as unknown as typeof fetch;
  await expect(signIn('http://nuvio.example.org', PASSWORD, send)).rejects.toThrow('https://');
  await expect(signIn(ORIGIN, 'not the password', send)).rejects.toMatchObject({ status: 403 });
  const said: string[] = [];
  setup.configs[0].config.addons.push(newAddonEntry('stremio-addon:here'));
  setup.configs[0].addons.push({ id: 'stremio-addon:here', name: 'Only here', manifestId: 'org.here', host: '127.0.0.1', link: 'http://127.0.0.1:7010/manifest.json' });
  const missing = await copySetup(setup, await signIn(ORIGIN, PASSWORD, send), (part: string) => said.push(part));

  expect(missing).toMatchObject([{ name: 'Only here' }]);
  expect(said).toEqual(['TMDB key', 'Premiumize key', '2 of 3 add-ons, with your filters and sorting']);
  const after = await engine();
  expect(after.configs).toMatchObject([{ name: 'My configuration', active: true }]);
  expect(after.addons.map((a: any) => a.name)).toEqual(names);
  expect(after.active.config).toMatchObject({ timeoutMs: 12_000, filters: before.data.active.config.filters });
  expect(after.services[0]).toMatchObject({ id: 'premiumize', connected: true, health: { state: 'ok' } });
  expect((await call('/settings')).data).toMatchObject({ tmdb: { configured: true, source: 'settings' }, preferences: { language: 'cs-CZ' } });
  expect((await discover(dune)).data.sources.length).toBeGreaterThan(0);
  expect(JSON.stringify([said, missing])).not.toMatch(/pmkey|secret-user-config|aaaaaaaaaa/);
  Object.assign(env, { ENCRYPTION_KEY: own.key, TMDB_ACCESS_TOKEN: own.tmdb });
});
