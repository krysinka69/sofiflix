import { defaultConfig, newAddonEntry, type DiscoveryResult, type EngineConfig } from '@sofiflix/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BLANK, NotAsked, type AddonSource, type Candidate, type DiscoveryRequest } from '../src/addons/types';
import type { ActiveAddon, ActiveService } from '../src/engine/connect';
import { search } from '../src/engine/run';
import type { Env } from '../src/env';
import { createRef, readRef } from '../src/resolution/refs';
import type { DebridService } from '../src/services/debrid/types';

const env = { ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64') } as Env;
const identity = { type: 'movie' as const, tmdbId: 1, imdbId: 'tt0000001', tvdbId: null, title: 'Film', titles: ['Film'], originalLanguage: 'en', year: 2000, runtimeMinutes: null };
const film: DiscoveryRequest = { identity, season: null, episode: null, plays: null, imdbNumbering: async () => null };

let count = 0;
const candidate = (over: Partial<Candidate> = {}): Candidate =>
  ({ ...BLANK, location: { kind: 'own', locator: `loc-${++count}` }, title: 'Film', fileName: `Film ${count}.mp4`, sizeBytes: 100, resolution: 1080, container: 'mp4', playability: 'playable', ...over });
const torrent = (letter: string, fileIndex: number | null = null) => ({ kind: 'torrent' as const, infoHash: letter.repeat(40), fileIndex, fileName: null, trackers: [] });

interface Options { timeoutMs?: number; offers?: AddonSource['offers']; entry?: Partial<ActiveAddon['entry']> }
const addon = (id: string, streams: AddonSource['streams'], { timeoutMs = 1000, offers = () => true, entry = {} }: Options = {}): Omit<ActiveAddon, 'position'> => ({
  id, name: id, timeoutMs, entry: { ...newAddonEntry(id), ...entry }, source: async () => ({ offers, streams, open: async () => { throw new Error(); } }),
});
const service = (id: ActiveService['id'], check: DebridService['check'], position = 0): ActiveService => ({
  id, name: id, shortName: id, position, service: { check, account: async () => { throw new Error(); }, open: async () => { throw new Error(); }, prepare: async () => ({ transferId: null }), transfer: async () => { throw new Error(); } },
});
const holds = (...letters: string[]): DebridService['check'] => async (hashes) => hashes.map((hash) => ({ cached: letters.includes(hash[0]!), converted: false, fileName: null, sizeBytes: null }));

async function run(addons: Omit<ActiveAddon, 'position'>[], { services = [], config = () => {}, showAll = false, request = film, signal = new AbortController().signal }: { services?: ActiveService[]; config?: (config: EngineConfig) => void; showAll?: boolean; request?: DiscoveryRequest; signal?: AbortSignal } = {}) {
  const settings = defaultConfig();
  config(settings);
  const updates: DiscoveryResult[] = [];
  const results = search({
    config: settings, configName: 'Test', addons: addons.map((entry, position) => ({ ...entry, position })), services, request, showAll, warnings: [], signal, seal: (ref) => createRef(env, 'owner', 'play', ref),
  });
  for await (const update of results) updates.push(update);
  return { updates, last: updates.at(-1)! };
}
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe('asking add-ons', () => {
  it('keeps working when others crash, hang, cannot be loaded or do not apply', async () => {
    const broken = { ...addon('broken', async () => []), source: async () => { throw new Error('secret internals'); } };
    const { last } = await run([
      addon('crash', async () => { throw new TypeError('secret internals'); }), addon('hang', () => new Promise(() => {}), { timeoutMs: 60 }), addon('good', async () => [candidate()]),
      addon('skips', async () => { throw new NotAsked('Has no shows.'); }), addon('shows', async () => [candidate()], { offers: (_, type) => type === 'tv' }), broken,
    ]);
    expect(last.sources).toHaveLength(1);
    expect(last.reports.map((report) => report.status)).toEqual(['error', 'timeout', 'ok', 'skipped', 'skipped', 'error']);
    expect(JSON.stringify(last)).not.toContain('secret internals');
  });

  it('asks at the same time and shows the quick ones first', async () => {
    const slow = async () => { await wait(250); return [candidate()]; };
    const started = Date.now();
    const { updates } = await run([addon('a', slow), addon('b', slow), addon('quick', async () => [candidate()]), addon('c', slow)]);
    expect(Date.now() - started).toBeLessThan(450);
    expect(updates[0]).toMatchObject({ done: false, sources: [], config: 'Test' });
    expect(updates[1]!.sources.map((source) => source.addonId)).toEqual(['quick']);
    expect(updates[1]!.reports.map((report) => report.status)).toEqual(['pending', 'pending', 'ok', 'pending']);
    expect(updates.at(-1)!.done).toBe(true);
    // The three slow ones answer together, so they arrive in one update.
    expect(updates).toHaveLength(3);
    // The same source keeps its reference, so a choice made early stays valid.
    expect(updates.at(-1)!.sources.map((source) => source.ref)).toContain(updates[1]!.sources[0]!.ref);
  });

  it('never has more than five requests open, and starts the clock only when asked', async () => {
    let open = 0;
    let most = 0;
    const measured = async () => { open += 1; most = Math.max(most, open); await wait(60); open -= 1; return [candidate()]; };
    const { updates, last } = await run(Array.from({ length: 12 }, (_, i) => addon(`a${i}`, measured, { timeoutMs: 100 })));
    expect(most).toBe(5);
    expect(updates[0]!.reports.filter((report) => report.status === 'waiting')).toHaveLength(7);
    // The last ones wait longer than their own limit before their turn comes.
    expect(last.reports.every((report) => report.status === 'ok')).toBe(true);
  });

  it('gives the same order whoever answers first', async () => {
    const at = (id: string, ms: number) => addon(id, async () => { await wait(ms); return [candidate({ title: id, fileName: `${id}.mp4` })]; });
    expect((await run([at('one', 120), at('two', 0)])).last.sources.map((source) => source.title)).toEqual(['one', 'two']);
  });

  it('respects what an add-on is used for', async () => {
    const streams = vi.fn(async () => [candidate()]);
    const { last } = await run([addon('subs', streams, { entry: { resources: ['subtitles'] } }), addon('shows', streams, { entry: { types: ['tv'] } })]);
    expect(streams).not.toHaveBeenCalled();
    expect(last.reports).toMatchObject([{ addonId: 'shows', status: 'skipped' }]);
  });

  it('stops when the page is left', async () => {
    const stop = new AbortController();
    let seen: AbortSignal | undefined;
    setTimeout(() => stop.abort(), 40);
    const { updates } = await run([addon('slow', (_, signal) => { seen = signal; return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('stopped')))); })], { signal: stop.signal });
    expect(seen!.aborted).toBe(true);
    expect(updates.every((update) => !update.done)).toBe(true);
  });

  it('returns references that only the same user can open', async () => {
    const { last } = await run([addon('p', async () => [candidate({ location: { kind: 'own', locator: 'https://cdn.example.com/private.mp4' } })])]);
    expect(JSON.stringify(last)).not.toContain('cdn.example.com');
    const { ref } = last.sources[0]!;
    expect(await readRef(env, 'owner', 'play', ref)).toEqual({ kind: 'own', addon: 'p', locator: 'https://cdn.example.com/private.mp4' });
    await expect(readRef(env, 'stranger', 'play', ref)).rejects.toThrow();
    await expect(readRef(env, 'owner', 'subtitle', ref)).rejects.toThrow();
  });

  it('says when an add-on numbers the episode differently', async () => {
    const request: DiscoveryRequest = { identity: { ...identity, type: 'tv' }, season: 1, episode: 14, plays: null, imdbNumbering: async () => ({ season: 2, episode: 1 }) };
    const { last } = await run([addon('p', async (asked) => { await asked.imdbNumbering(); return [candidate({ location: torrent('a') })]; })], { request, services: [service('premiumize', holds('a'))] });
    expect(last.renumbered).toEqual({ season: 2, episode: 1 });
    expect(await readRef(env, 'owner', 'play', last.sources[0]!.ref)).toMatchObject({ wanted: { episodes: [{ season: 1, episode: 14 }, { season: 2, episode: 1 }] } });
  });
});

describe('services', () => {
  it('are asked once about each torrent, whoever found it', async () => {
    const check = vi.fn(async (hashes: string[]) => hashes.map((hash) => ({ cached: hash.startsWith('a'), converted: false, fileName: 'Film.2000.1080p.BluRay.x264.mp4', sizeBytes: 7 })));
    const { last } = await run([
      addon('one', async () => [candidate({ location: torrent('a', 0), fileName: null, resolution: null, sizeBytes: null }), candidate({ location: torrent('b') })]),
      addon('two', async () => { await wait(20); return [candidate({ location: torrent('b', 4), fileName: 'x' }), candidate({ location: torrent('c') })]; }),
    ], { services: [service('premiumize', check)] });
    expect(check.mock.calls.map(([hashes]) => hashes.map((hash) => hash[0]))).toEqual([['a', 'b'], ['c']]);
    expect(last.sources[0]).toMatchObject({ availability: 'cached', action: 'play', service: { id: 'premiumize' }, fileName: 'Film.2000.1080p.BluRay.x264.mp4', resolution: 1080, quality: 'Blu-ray', sizeBytes: 7 });
    expect(last.sources[1]).toMatchObject({ availability: 'uncached', action: 'prepare' });
  });

  it('back each other up, in the owner’s order', async () => {
    const services = [service('premiumize', holds('a')), service('torbox', holds('a', 'b'), 1), service('realdebrid', null, 2)];
    const { last } = await run([addon('x', async () => ['a', 'b', 'c'].map((letter) => candidate({ location: torrent(letter), title: letter })))], { services });
    expect(Object.fromEntries(last.sources.map((source) => [source.title, [source.service?.id, source.availability]]))).toEqual({
      a: ['premiumize', 'cached'], b: ['torbox', 'cached'],
      // Two services would have to fetch it. The third may have it, and is only asked when it is opened.
      c: ['realdebrid', 'unknown'],
    });
  });

  it('that fail leave the torrents listed', async () => {
    const { last } = await run([addon('x', async () => [candidate({ location: torrent('a') })])], { services: [service('premiumize', async () => { throw new Error('down'); })] });
    expect(last.sources[0]).toMatchObject({ availability: 'unknown', action: 'play' });
    expect(last.warnings).toEqual([expect.stringContaining('premiumize could not say')]);
  });

  it('are needed for torrents, but not for direct links', async () => {
    const { last } = await run([addon('x', async () => [candidate({ location: torrent('a') }), candidate()])]);
    expect(last.sources).toMatchObject([{ action: 'play', service: null, availability: 'direct' }, { action: 'none', playability: 'unsupported', service: null }]);
  });
});

it('applies the configuration to every update, and reports what it removed', async () => {
  const strict = (config: EngineConfig) => { config.filters.attributes.resolution.exclude = ['2160p']; };
  const addons = [addon('p', async () => [candidate({ resolution: 2160 }), candidate({ title: 'kept' })])];
  expect((await run(addons, { config: strict })).last).toMatchObject({ removed: [{ reason: 'Resolution', count: 1 }], sources: [{ title: 'kept' }] });
  expect((await run(addons, { config: strict, showAll: true })).last.sources).toHaveLength(2);
});
