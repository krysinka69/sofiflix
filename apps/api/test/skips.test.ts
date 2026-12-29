import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DiscoveryRequest } from '../src/addons/types';
import { findSegments, fit, type Found } from '../src/services/skips';

const found = (matched: Partial<Found['matched']>, general: Found['general'] = {}): Found => ({ matched: { length: null, ...matched }, general });
const at = (start: number | null, end: number | null) => [{ start, end }];

describe('fitting times to a file', () => {
  it('prefers the times that belong to this file, and fills in what is missing', () => {
    expect(fit('tv', 3000, found({ length: 2990, intro: at(100, 160), credits: at(2900, null) }, { intro: at(90, 150), recap: at(0, 60), credits: at(2890, 2990) }))).toEqual([
      { kind: 'recap', start: 0, end: 60 }, { kind: 'intro', start: 100, end: 160 }, { kind: 'credits', start: 2900, end: 3000 },
    ]);
  });
  it('takes an open side for the end of the file, and only where that makes sense', () => {
    expect(fit('tv', 3000, found({ intro: at(null, 30) }))).toEqual([{ kind: 'intro', start: 0, end: 30 }]);
    expect(fit('tv', 3000, found({ intro: at(10, null), credits: at(null, 2990) }))).toEqual([]);
  });
  it('keeps every part of credits with scenes in between', () => {
    expect(fit('movie', 7561, found({ length: 7561, credits: [{ start: 7039, end: 7512 }, { start: 7546, end: 7561 }] })).map(({ start }) => start)).toEqual([7039, 7546]);
  });
  it('drops what cannot be right', () => {
    expect(fit('tv', 3000, found({ recap: at(0, 0), intro: at(2500, 2560), credits: at(900, 1000), preview: at(400, 460) }))).toEqual([]);
    expect(fit('tv', 1200, found({ credits: at(1250, null) }))).toEqual([]);
  });
  it('does not use the times of another cut', () => {
    // The long version still has half an hour to go where the credits of the short one start.
    const short = at(11_500, 12_000);
    expect(fit('movie', 13_700, found({ length: 12_000, credits: short }, { credits: short }))).toEqual([]);
    expect(fit('movie', 12_010, found({ length: 12_000, credits: short }))).toHaveLength(1);
    expect(fit('tv', 1400, found({}, { intro: at(50, 90), credits: at(2700, 2800) }))).toEqual([]);
  });
  it('offers no intro for films, where it would be the logos of the studios', () => expect(fit('movie', 7000, found({ intro: at(0, 38) }))).toEqual([]));
});

describe('asking both databases', () => {
  const store = new Map<string, string>();
  const cache = { get: async (key: string) => (store.has(key) ? JSON.parse(store.get(key)!) as unknown : null), put: async (key: string, value: string, options: { expirationTtl: number }) => { store.set(key, value); kept.push(options.expirationTtl); } } as unknown as KVNamespace;
  let kept: number[] = [];
  let asked: string[] = [];
  const world = (replies: Record<string, () => Response | Promise<Response>>) => vi.stubGlobal('fetch', async (input: URL) => { asked.push(input.href); return replies[input.hostname]!(); });
  const request = (over: object = {}): DiscoveryRequest => ({
    identity: { type: 'tv', tmdbId: 1396, imdbId: 'tt0903747', tvdbId: null, title: 'Show', titles: ['Show'], originalLanguage: 'en', year: 2008, runtimeMinutes: null, ...over },
    season: 5, episode: 10, plays: null, imdbNumbering: async () => ({ season: 6, episode: 2 }),
  });
  const film = (): DiscoveryRequest => ({ ...request({ type: 'movie', tmdbId: 1726, imdbId: 'tt0371746' }), season: null, episode: null, imdbNumbering: async () => null });
  const look = (what = request(), length = 3000) => findSegments(what, length, cache, (work) => void work);
  const none = () => Response.json({ error: 'none' }, { status: 404 });
  const empty = () => Response.json({ intro: null, recap: null, outro: null, post_credits: null });
  beforeEach(() => { store.clear(); kept = []; asked = []; vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('uses the numbering of each, and sends only the title and the length', async () => {
    world({ 'api.theintrodb.org': none, 'api.introdb.app': () => Response.json({ intro: { start_sec: 50.5, end_sec: 90 }, recap: null, outro: null }) });
    expect(await look()).toEqual([{ kind: 'intro', start: 50.5, end: 90 }]);
    expect(asked.sort()).toEqual(['https://api.introdb.app/segments?imdb_id=tt0903747&season=6&episode=2', 'https://api.theintrodb.org/v4/media?tmdb_id=1396&season=5&episode=10&duration_ms=3000000&details=true']);
  });
  it('stops the credits of a film before the scene that follows them', async () => {
    world({ 'api.theintrodb.org': none, 'api.introdb.app': () => Response.json({ outro: { start_sec: 7038, end_sec: 7550 }, post_credits: { start_sec: 7540, end_sec: 7580 } }) });
    expect(await look(film(), 7561)).toEqual([{ kind: 'credits', start: 7038, end: 7540 }]);
    expect(asked).toContain('https://api.introdb.app/segments?imdb_id=tt0371746&is_movie=true');
  });
  it('remembers for a day what it found, and only briefly that nobody knows', async () => {
    world({ 'api.theintrodb.org': none, 'api.introdb.app': empty });
    expect(await look()).toEqual([]);
    expect(await look()).toEqual([]);
    expect(asked).toHaveLength(2);
    world({ 'api.theintrodb.org': () => Response.json({ group_duration_ms: 1_400_000, intro: [{ start_ms: null, end_ms: 23_000 }] }), 'api.introdb.app': empty });
    await look(request(), 1400);
    expect(kept).toEqual([7200, 86_400]);
  });
  it('uses half an answer without keeping it, and says when there is none', async () => {
    world({ 'api.theintrodb.org': () => new Response('', { status: 500 }), 'api.introdb.app': () => Response.json({ intro: { start_sec: 50, end_sec: 90 } }) });
    expect(await look()).toHaveLength(1);
    expect(kept).toEqual([]);
    world({ 'api.theintrodb.org': () => new Response('', { status: 429 }), 'api.introdb.app': () => new Response('<html>') });
    await expect(look()).rejects.toMatchObject({ code: 'upstream_error' });
  });
});
