import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TorrentLocation } from '../src/addons/types';
import type { WantedFile } from '../src/services/debrid/types';
import { SERVICES } from '../src/services/registry';

/* The replies here have the shape each service documents. No account is contacted. */
const KEY = 'test-key-123456';
const HASH = 'a'.repeat(40);
const torrent: TorrentLocation = { kind: 'torrent', infoHash: HASH, fileIndex: 0, fileName: null, trackers: ['udp://tracker.example.org:80'] };
const film: WantedFile = { type: 'movie', titles: ['Film'], year: 2024, episodes: [] };
const episode: WantedFile = { type: 'tv', titles: ['Show'], year: 2020, episodes: [{ season: 1, episode: 2 }] };
const signal = () => new AbortController().signal;

interface Call { method: string; path: string; form: Record<string, string>; auth: string | null }
let calls: Call[] = [];
type Reply = unknown | ((call: Call) => unknown);

/** `routes` maps "METHOD /path" to a reply. Numbers answer with just that status. */
function world(routes: Record<string, Reply>) {
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    const form = init.body ? Object.fromEntries((init.body as URLSearchParams | FormData).entries()) as Record<string, string> : Object.fromEntries(url.searchParams);
    const call = { method: init.method ?? 'GET', path: url.pathname, form, auth: new Headers(init.headers).get('authorization') };
    calls.push(call);
    const reply = routes[`${call.method} ${call.path}`];
    if (reply === undefined) throw new Error(`Unexpected request ${call.method} ${call.path}`);
    const value = typeof reply === 'function' ? (reply as (call: Call) => unknown)(call) : reply;
    if (value instanceof Response) return value;
    return typeof value === 'number' ? new Response(null, { status: value }) : Response.json(value);
  });
}
const paths = () => calls.map((call) => `${call.method} ${call.path}`);
beforeEach(() => { calls = []; vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Real-Debrid', () => {
  const at = (path: string) => `/rest/1.0${path}`;
  const { create, connect } = SERVICES.realdebrid;
  const info = (over: object = {}) => ({
    id: 'T1', hash: HASH.toUpperCase(), status: 'downloaded', progress: 100, links: ['https://real-debrid.com/d/ONE'],
    files: [{ id: 1, path: '/Film/sample.mkv', bytes: 10, selected: 0 }, { id: 2, path: '/Film/Film.2024.1080p.mkv', bytes: 5000, selected: 1 }], ...over,
  });
  const unrestricted = { download: 'https://s1.download.real-debrid.com/d/X/Film.mkv', filename: 'Film.mkv', filesize: 5000, mimeType: 'video/x-matroska', streamable: 1 };

  it('checks the key and reads the account', async () => {
    world({ [`GET ${at('/user')}`]: { id: 1, username: 'me', email: 'x@example.org', type: 'premium', premium: 100, expiration: '2030-01-01T00:00:00.000Z' } });
    expect(await connect(KEY)).toBe(KEY);
    expect(await create(KEY).account(signal())).toMatchObject({ username: 'me', plan: 'Premium', premiumUntil: Date.UTC(2030, 0, 1), state: 'ok' });
    expect(calls[0]!.auth).toBe(`Bearer ${KEY}`);
  });
  it('explains a wrong key', async () => {
    world({ [`GET ${at('/user')}`]: () => Response.json({ error: 'bad_token', error_code: 8 }, { status: 401 }) });
    await expect(connect(KEY)).rejects.toMatchObject({ code: 'provider_auth' });
    await expect(connect('has spaces in it')).rejects.toMatchObject({ code: 'invalid_input' });
  });
  it('opens a torrent it has, choosing only the film', async () => {
    let selected = false;
    world({
      [`GET ${at('/torrents')}`]: () => new Response(null, { status: 204 }), [`POST ${at('/torrents/addMagnet')}`]: () => Response.json({ id: 'T1', uri: 'x' }, { status: 201 }),
      [`GET ${at('/torrents/info/T1')}`]: () => (selected ? info() : info({ status: 'waiting_files_selection', links: [], files: info().files.map((file) => ({ ...file, selected: 0 })) })),
      [`POST ${at('/torrents/selectFiles/T1')}`]: () => { selected = true; return 204; }, [`POST ${at('/unrestrict/link')}`]: unrestricted,
    });
    expect(await create(KEY).open(torrent, film, signal())).toMatchObject({ url: unrestricted.download, fileName: 'Film.2024.1080p.mkv' });
    expect(calls.find((call) => call.path.endsWith('addMagnet'))!.form['magnet']).toBe(`magnet:?xt=urn:btih:${HASH}&tr=${encodeURIComponent('udp://tracker.example.org:80')}`);
    expect(calls.find((call) => call.path.includes('selectFiles'))!.form).toEqual({ files: '2' });
    expect(calls.at(-1)!.form).toEqual({ link: 'https://real-debrid.com/d/ONE' });
  });
  it('takes out what turned out not to be ready', async () => {
    let selected = false;
    world({
      [`GET ${at('/torrents')}`]: [], [`POST ${at('/torrents/addMagnet')}`]: { id: 'T1' }, [`GET ${at('/torrents/info/T1')}`]: () => info({ status: selected ? 'downloading' : 'waiting_files_selection', links: [] }),
      [`POST ${at('/torrents/selectFiles/T1')}`]: () => { selected = true; return 204; }, [`DELETE ${at('/torrents/delete/T1')}`]: 204,
    });
    await expect(create(KEY).open(torrent, film, signal())).rejects.toMatchObject({ code: 'not_ready' });
    expect(paths().at(-1)).toBe(`DELETE ${at('/torrents/delete/T1')}`);
  });
  it('uses what is already in the account, and never removes a running download', async () => {
    world({ [`GET ${at('/torrents')}`]: [info()], [`GET ${at('/torrents/info/T1')}`]: info(), [`POST ${at('/unrestrict/link')}`]: unrestricted });
    await create(KEY).open(torrent, film, signal());
    expect(paths()).not.toContain(`POST ${at('/torrents/addMagnet')}`);
    world({ [`GET ${at('/torrents')}`]: [info({ status: 'downloading' })] });
    await expect(create(KEY).open(torrent, film, signal())).rejects.toMatchObject({ code: 'not_ready', message: expect.stringContaining('still fetching') });
  });
  it('fetches on request and reports progress', async () => {
    world({ [`POST ${at('/torrents/addMagnet')}`]: { id: 'T1' }, [`GET ${at('/torrents/info/T1')}`]: info({ status: 'waiting_files_selection' }), [`POST ${at('/torrents/selectFiles/T1')}`]: 204 });
    expect(await create(KEY).prepare(torrent, 'Film (2024)', film, signal())).toEqual({ transferId: 'T1' });
    expect(calls[0]!.form['magnet']).toContain('&dn=Film%20(2024)');
    world({ [`GET ${at('/torrents/info/T1')}`]: info({ status: 'downloading', progress: 40 }) });
    expect(await create(KEY).transfer('T1', signal())).toEqual({ status: 'running', progress: 0.4, message: null });
    world({ [`GET ${at('/torrents/info/T1')}`]: info({ status: 'dead' }) });
    expect(await create(KEY).transfer('T1', signal())).toMatchObject({ status: 'failed' });
  });
  it('explains refusals', async () => {
    world({ [`GET ${at('/torrents')}`]: [], [`POST ${at('/torrents/addMagnet')}`]: () => Response.json({ error: 'infringing_file', error_code: 35 }, { status: 403 }) });
    await expect(create(KEY).open(torrent, film, signal())).rejects.toThrow('refuses this file');
  });
});

describe('AllDebrid', () => {
  const { create, connect } = SERVICES.alldebrid;
  const ok = (data: unknown) => ({ status: 'success', data });
  const fail = (code: string) => ({ status: 'error', error: { code, message: 'x' } });
  const files = { id: '7', files: [{ n: 'Show S01', e: [{ n: 'Show.S01E01.mkv', s: 10, l: 'https://alldebrid.com/f/one' }, { n: 'Show.S01E02.mkv', s: 10, l: 'https://alldebrid.com/f/two' }] }] };

  it('reads the account, and explains keys that do not work', async () => {
    world({ 'GET /v4/user': ok({ user: { username: 'me', email: 'x', isPremium: false, isTrial: true, premiumUntil: 0 } }) });
    expect(await create(KEY).account(signal())).toMatchObject({ plan: 'Trial', state: 'ok', premiumUntil: null });
    world({ 'GET /v4/user': fail('AUTH_BAD_APIKEY') });
    await expect(connect(KEY)).rejects.toMatchObject({ code: 'provider_auth' });
    world({ 'GET /v4/user': fail('AUTH_BLOCKED') });
    await expect(connect(KEY)).rejects.toThrow('blocked this key');
  });
  it('opens the right file from nested folders', async () => {
    world({
      'POST /v4.1/magnet/status': ok({ magnets: [] }), 'POST /v4/magnet/upload': ok({ magnets: [{ magnet: 'x', hash: HASH, name: 'Show', size: 20, ready: true, id: 7 }] }), 'POST /v4/magnet/files': ok({ magnets: [files] }),
      'POST /v4/link/unlock': ({ form }: Call) => ok({ link: form['link'] === 'https://alldebrid.com/f/two' ? 'https://dl.debrid.it/dl/x/Show.S01E02.mkv' : 'wrong', filename: 'x', filesize: 10, id: 'x' }),
    });
    expect(await create(KEY).open(torrent, episode, signal())).toMatchObject({ url: 'https://dl.debrid.it/dl/x/Show.S01E02.mkv', fileName: 'Show.S01E02.mkv' });
    expect(calls.find((call) => call.path === '/v4/magnet/upload')!.form['magnets[]']).toContain(HASH);
  });
  it('takes out what is not ready, unless the owner was fetching it already', async () => {
    const routes = (before: object[]) => ({ 'POST /v4.1/magnet/status': ok({ magnets: before }), 'POST /v4/magnet/upload': ok({ magnets: [{ id: 7, ready: false }] }), 'POST /v4/magnet/delete': ok({ message: 'x' }) });
    world(routes([]));
    await expect(create(KEY).open(torrent, episode, signal())).rejects.toMatchObject({ code: 'not_ready' });
    expect(calls.at(-1)).toMatchObject({ path: '/v4/magnet/delete', form: { id: '7' } });
    calls = [];
    world(routes([{ id: 7 }]));
    await expect(create(KEY).open(torrent, episode, signal())).rejects.toThrow('still fetching');
    expect(paths()).not.toContain('POST /v4/magnet/delete');
  });
  it('reports progress in either documented shape', async () => {
    const magnet = { id: 7, statusCode: 1, size: 100, downloaded: 25 };
    for (const magnets of [magnet, [magnet]]) {
      world({ 'POST /v4.1/magnet/status': ok({ magnets }) });
      expect(await create(KEY).transfer('7', signal())).toEqual({ status: 'running', progress: 0.25, message: null });
    }
    world({ 'POST /v4.1/magnet/status': ok({ magnets: [{ ...magnet, statusCode: 4, downloaded: 100 }] }) });
    expect(await create(KEY).transfer('7', signal())).toMatchObject({ status: 'finished' });
  });
  it('explains refusals for one torrent', async () => {
    world({ 'POST /v4.1/magnet/status': ok({ magnets: [] }), 'POST /v4/magnet/upload': ok({ magnets: [{ magnet: 'x', error: { code: 'MAGNET_MUST_BE_PREMIUM', message: 'x' } }] }) });
    await expect(create(KEY).open(torrent, film, signal())).rejects.toThrow('needs a premium account');
  });
});

describe('TorBox', () => {
  const at = (path: string) => `/v1/api${path}`;
  const { create, connect } = SERVICES.torbox;
  const ok = (data: unknown) => ({ success: true, error: null, detail: 'x', data });
  const details = { id: 5, download_finished: true, download_present: true, download_state: 'cached', progress: 1, files: [{ id: 0, name: 'Film/sample.mkv', size: 1 }, { id: 3, name: 'Film/Film.2024.1080p.mkv', size: 9000 }] };

  it('reads the account and explains keys that do not work', async () => {
    world({ [`GET ${at('/user/me')}`]: ok({ id: 1, plan: 2, premium_expires_at: '2030-01-01T00:00:00Z' }) });
    expect(await create(KEY).account(signal())).toMatchObject({ plan: 'Pro', premiumUntil: Date.UTC(2030, 0, 1), state: 'ok' });
    world({ [`GET ${at('/user/me')}`]: () => Response.json({ success: false, error: 'BAD_TOKEN', detail: 'x', data: null }, { status: 401 }) });
    await expect(connect(KEY)).rejects.toMatchObject({ code: 'provider_auth' });
  });
  it('says what it holds, in the order it was asked', async () => {
    world({ [`GET ${at('/torrents/checkcached')}`]: ok([{ name: 'x', size: 9, hash: HASH.toUpperCase(), files: [{ id: 0, name: 'Film/Film.2024.1080p.mkv', size: 9 }] }]) });
    expect(await create(KEY).check!(['b'.repeat(40), HASH], signal())).toEqual([
      { cached: false, converted: false, fileName: null, sizeBytes: null }, { cached: true, converted: false, fileName: 'Film.2024.1080p.mkv', sizeBytes: 9 },
    ]);
    world({ [`GET ${at('/torrents/checkcached')}`]: ok(null) });
    expect(await create(KEY).check!([HASH], signal())).toMatchObject([{ cached: false }]);
  });
  it('opens only what is ready, and sends the key where the documentation asks for it', async () => {
    world({ [`POST ${at('/torrents/createtorrent')}`]: ok({ hash: HASH, torrent_id: 5, auth_id: 'x', details }), [`GET ${at('/torrents/requestdl')}`]: ok('https://store.torbox.app/x/Film.mkv') });
    expect(await create(KEY).open(torrent, film, signal())).toMatchObject({ url: 'https://store.torbox.app/x/Film.mkv', fileName: 'Film.2024.1080p.mkv' });
    expect(calls[0]!.form).toMatchObject({ add_only_if_cached: 'true' });
    expect(calls[1]!.form).toEqual({ token: KEY, torrent_id: '5', file_id: '3' });
    world({ [`POST ${at('/torrents/createtorrent')}`]: () => Response.json({ success: false, error: 'DOWNLOAD_NOT_CACHED', detail: 'x', data: null }, { status: 400 }) });
    await expect(create(KEY).open(torrent, film, signal())).rejects.toMatchObject({ code: 'not_ready' });
  });
  it('fetches on request, reports progress and explains limits', async () => {
    world({ [`POST ${at('/torrents/createtorrent')}`]: ok({ torrent_id: 5 }), [`GET ${at('/torrents/myitem')}`]: ok({ ...details, download_finished: false, progress: 0.3, download_state: 'downloading', files: null }) });
    expect(await create(KEY).prepare(torrent, 'Film', film, signal())).toEqual({ transferId: '5' });
    expect(await create(KEY).transfer('5', signal())).toEqual({ status: 'running', progress: 0.3, message: null });
    world({ [`POST ${at('/torrents/createtorrent')}`]: () => Response.json({ success: false, error: 'ACTIVE_LIMIT', detail: 'x', data: null }, { status: 400 }) });
    await expect(create(KEY).prepare(torrent, 'Film', film, signal())).rejects.toThrow('too many active downloads');
  });
});

it('no service repeats a key in an error', async () => {
  for (const { create } of Object.values(SERVICES)) {
    vi.stubGlobal('fetch', async () => { throw new Error(`failed for ${KEY}`); });
    const credential = create === SERVICES.premiumize.create ? JSON.stringify({ apiKey: KEY, transport: 'body' }) : KEY;
    const error: Error = await create(credential).account(signal()).then(() => { throw new Error('should fail'); }, (e: Error) => e);
    expect(error.message).toContain('could not be reached');
    expect(error.message).not.toContain(KEY);
  }
});
