import type { AddonReport, DiscoveryResult, EngineConfig, EpisodeKey, Source } from '@sofiflix/shared';
import { NotAsked, type Candidate, type DiscoveryRequest } from '../addons/types';
import { AppError, messageOf } from '../lib/errors';
import { logError } from '../lib/log';
import type { PlayRef } from '../resolution/refs';
import type { CacheState } from '../services/debrid/types';
import type { ActiveAddon, ActiveService } from './connect';
import { isTorrent, toOffers, type Known } from './offers';
import { createPipeline } from './pipeline';
import type { Stream } from './stream';

/*
 * One search: asks the add-ons, asks the services what they hold, and hands
 * everything to the pipeline each time something new arrives. It never opens a
 * stream. That is the job of ../resolution.
 */

/** A Worker may wait for six replies at once. One place stays free for the services. */
const AT_ONCE = 5;
const CHECK_TIMEOUT = 12_000;
/** Add-ons that answer almost together are shown together, which saves work and flicker. */
const GATHER_MS = 70;

export interface Search {
  config: EngineConfig;
  configName: string;
  /** Switched on, in the owner's order. */
  addons: ActiveAddon[];
  services: ActiveService[];
  request: DiscoveryRequest;
  /** Sources with this sound come first. */
  audioLanguage?: string | null;
  showAll: boolean;
  /** Problems found while setting up. */
  warnings: string[];
  signal: AbortSignal;
  /** Encrypts where a stream is, before it goes to the browser. */
  seal(ref: PlayRef): Promise<string>;
}

/** Runs `work` with its own deadline. Racing also covers work that ignores its signal. */
async function within<T>(ms: number, name: string, outer: AbortSignal, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work(AbortSignal.any([controller.signal, outer])),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { controller.abort(); reject(new AppError('upstream_timeout', `${name} took too long to answer.`)); }, ms);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Remembers what each service holds, so a torrent found by several add-ons is asked about once. */
function createCacheCheck(services: ActiveService[], signal: AbortSignal, warn: (message: string) => void) {
  const known = new Map(services.map((active) => [active.id, new Map<string, CacheState | 'silent'>()]));
  const asked = new Map(services.map((active) => [active.id, new Map<string, Promise<void>>()]));

  const ask = async ({ id, name, service }: ActiveService, hashes: string[]) => {
    if (!service.check) return;
    const pending = asked.get(id)!;
    const fresh = hashes.filter((hash) => !pending.has(hash));
    if (fresh.length) {
      const answer = within(CHECK_TIMEOUT, name, signal, (inner) => service.check!(fresh, inner)).then(
        (states) => fresh.forEach((hash, index) => known.get(id)!.set(hash, states[index] ?? 'silent')),
        (error: unknown) => {
          logError('service_check_failed', error, { service: id });
          if (!signal.aborted) warn(`${name} could not say what it has ready. ${messageOf(error)}`);
          fresh.forEach((hash) => known.get(id)!.set(hash, 'silent'));
        },
      );
      fresh.forEach((hash) => pending.set(hash, answer));
    }
    await Promise.all(new Set(hashes.map((hash) => pending.get(hash))));
  };

  return {
    ask: (hashes: string[]) => Promise.all(hashes.length ? services.map((active) => ask(active, hashes)) : []),
    known: ({ id }: ActiveService, hash: string): Known => known.get(id)!.get(hash),
  };
}

/** Yields the whole picture each time something changes, so slow add-ons do not hold up the rest. */
export async function* search({ config, configName, addons, services, request, audioLanguage = null, showAll, warnings: early, signal, seal }: Search): AsyncGenerator<DiscoveryResult> {
  const { identity, season, episode } = request;
  const warnings = new Set(early);
  let numbering: EpisodeKey | null = null;
  const tracked: DiscoveryRequest = { ...request, imdbNumbering: async () => (numbering = await request.imdbNumbering()) };

  const asks = addons.filter(({ entry }) => entry.resources?.includes('stream') ?? true);
  const reports = new Map(asks.map((addon): [string, AddonReport] => [addon.id, { addonId: addon.id, name: addon.name, status: 'waiting', count: 0, latencyMs: 0, message: null }]));
  const pipeline = createPipeline(config, { identity, season, episode }, audioLanguage);
  const cache = createCacheCheck(services, signal, (message) => warnings.add(message));
  // Kept per add-on, so the order in which they answer never changes the result.
  const found = new Map<string, Stream[]>();

  /** Asks one add-on, and turns every way it can fail into a report. */
  async function ask(addon: ActiveAddon): Promise<void> {
    const started = Date.now();
    const report = (status: AddonReport['status'], count = 0, message: string | null = null) =>
      reports.set(addon.id, { addonId: addon.id, name: addon.name, status, count, message, latencyMs: Date.now() - started });
    report('pending');
    try {
      if (addon.entry.types && !addon.entry.types.includes(identity.type)) throw new NotAsked(identity.type === 'tv' ? 'Not used for shows.' : 'Not used for films.');
      const source = await addon.source();
      if (!source.offers('stream', identity.type)) {
        // Add-ons that only bring subtitles have no place in a list of sources.
        if (!source.offers('stream', identity.type === 'tv' ? 'movie' : 'tv')) return void reports.delete(addon.id);
        throw new NotAsked(identity.type === 'tv' ? 'Has no shows.' : 'Has no films.');
      }
      const candidates: Candidate[] = await within(addon.timeoutMs, addon.name, signal, (inner) => source.streams(tracked, inner));
      await cache.ask([...new Set(candidates.filter(isTorrent).map((candidate) => candidate.location.infoHash))]);
      found.set(addon.id, candidates.flatMap((candidate) => toOffers(candidate, addon, services, cache.known, request.plays)));
      report(candidates.length ? 'ok' : 'empty', candidates.length);
    } catch (error) {
      if (error instanceof NotAsked) return void report('skipped', 0, error.message);
      if (!signal.aborted) logError('addon_failed', error, { addon: addon.id });
      report(error instanceof AppError && error.code === 'upstream_timeout' ? 'timeout' : 'error', 0, messageOf(error));
    }
  }

  const refs = new Map<string, Promise<string>>();
  const refFor = (stream: Stream): Promise<string> => {
    const { location } = stream;
    if (location.kind === 'external') return Promise.resolve(`external:${location.url}`);
    const value: PlayRef = location.kind === 'own'
      ? { kind: 'own', addon: stream.addon.id, locator: location.locator }
      : {
        ...location, service: stream.service?.id ?? null, title: `${identity.title}${identity.year ? ` (${identity.year})` : ''}`,
        wanted: { type: identity.type, titles: identity.titles.slice(0, 4), year: identity.year, episodes: season === null || episode === null ? [] : [{ season, episode }, ...(numbering ? [numbering] : [])] },
      };
    const key = JSON.stringify(value);
    // Sealed once, so a stream keeps the same reference from one update to the next.
    const known = refs.get(key) ?? seal(value);
    refs.set(key, known);
    return known;
  };

  const snapshot = async (done: boolean): Promise<DiscoveryResult> => {
    const { streams, removed, duplicates } = pipeline(asks.flatMap((addon) => found.get(addon.id) ?? []), showAll);
    return {
      done, config: configName, reports: [...reports.values()], removed, duplicates, warnings: [...warnings],
      renumbered: numbering && (numbering.season !== season || numbering.episode !== episode) ? numbering : null,
      sources: await Promise.all(streams.map(async (stream): Promise<Source> => ({
        ref: await refFor(stream), addonId: stream.addon.id, addonName: stream.addon.name, alsoFrom: stream.alsoFrom, title: stream.title, fileName: stream.fileName,
        resolution: stream.resolution, quality: stream.quality, videoCodec: stream.videoCodec, audio: stream.audio, hdr: stream.hdr, languages: stream.languages, otherLanguage: stream.otherLanguage, mixedSound: stream.mixedSound, releaseGroup: stream.releaseGroup,
        sizeBytes: stream.sizeBytes, seeders: stream.seeders, container: stream.container, mimeType: stream.mimeType, variant: stream.variant, playability: stream.playability, availability: stream.availability,
        action: stream.action, service: stream.service && { id: stream.service.id, name: stream.service.name }, externalUrl: stream.location.kind === 'external' ? stream.location.url : null,
        note: stream.note, score: stream.score, formatted: stream.formatted,
      }))),
    };
  };

  let changed = Promise.withResolvers<void>();
  const queue = [...asks];
  let left = asks.length;
  const worker = async () => {
    for (let addon = queue.shift(); addon; addon = queue.shift()) {
      await ask(addon);
      left -= 1;
      changed.resolve();
    }
  };
  for (let i = 0; i < Math.min(AT_ONCE, asks.length); i++) void worker();

  yield await snapshot(left === 0);
  while (left > 0) {
    await changed.promise;
    if (left > 0) await new Promise((resolve) => setTimeout(resolve, GATHER_MS));
    changed = Promise.withResolvers<void>();
    if (signal.aborted) return;
    yield await snapshot(left === 0);
  }
}
