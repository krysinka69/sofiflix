import type { PlaybackSession, PreparedSource, ServiceId, SubtitleSearch, SubtitleTrack, TransferState } from '@sofiflix/shared';
import type { DiscoveryRequest, PlaybackTarget, SubtitleFile } from '../addons/types';
import { listConnections } from '../db/connections';
import { activeConfig } from '../db/engine';
import { loadAddon, loadAddons, requireService } from '../engine/connect';
import type { Env } from '../env';
import { AppError, messageOf } from '../lib/errors';
import { mapLimit, readLimited } from '../lib/http';
import { logError } from '../lib/log';
import { fetchOutside, outsideUrl } from '../lib/public-fetch';
import { decodeSubtitle, toWebVtt } from '../lib/subtitles';
import { createRef, readRef, type PlayRef } from './refs';

/*
 * Resolution: turns the one source the owner chose into something playable.
 * Discovery never does this, so no link is created for sources nobody opens.
 */
const TIMEOUT = 45_000;

async function openTarget(env: Env, userId: string, ref: PlayRef): Promise<{ target: PlaybackTarget; openedBy: string; addon: string | null }> {
  const signal = AbortSignal.timeout(TIMEOUT);
  if (ref.kind === 'torrent') {
    const { name, service } = await requireOwnService(env, userId, ref.service);
    return { target: await service.open(ref, ref.wanted, signal), openedBy: name, addon: null };
  }
  const { name, source } = await loadAddon(env, await listConnections(env.DB, userId), ref.addon);
  return { target: await source.open(ref.locator, signal), openedBy: name, addon: ref.addon };
}

function requireOwnService(env: Env, userId: string, service: ServiceId | null) {
  if (!service) throw new AppError('provider_auth', 'This source is a torrent. Connect a service such as Premiumize in the engine to open it.');
  return requireService(env, userId, service);
}

const toTrack = async (env: Env, userId: string, addon: string | null, { source, ...track }: SubtitleFile): Promise<SubtitleTrack> => ({
  ...track, name: track.name ?? null, from: null, url: `/api/resolution/subtitle?ref=${await createRef(env, userId, 'subtitle', source.kind === 'own' ? { ...source, addon: addon ?? '' } : source)}`,
});

export async function openSource(env: Env, userId: string, ref: string): Promise<PlaybackSession> {
  const { target, openedBy, addon } = await openTarget(env, userId, await readRef(env, userId, 'play', ref));
  return {
    url: target.url, delivery: target.delivery, mimeType: target.mimeType, fileName: target.fileName, openedBy,
    subtitles: await Promise.all(target.subtitles.map((subtitle) => toTrack(env, userId, addon, subtitle))),
  };
}

/** Asks the service to fetch a torrent it does not hold yet. Only ever on the owner's request. */
export async function prepareSource(env: Env, userId: string, ref: string): Promise<PreparedSource> {
  const source = await readRef(env, userId, 'play', ref);
  if (source.kind !== 'torrent') throw new AppError('invalid_input', 'This source does not need preparing.');
  const { id, name, service } = await requireOwnService(env, userId, source.service);
  return { service: { id, name }, ...(await service.prepare(source, source.title, source.wanted, AbortSignal.timeout(TIMEOUT))) };
}

export const transferState = async (env: Env, userId: string, service: ServiceId, id: string): Promise<TransferState> =>
  (await requireService(env, userId, service)).service.transfer(id, AbortSignal.timeout(15_000));

const PER_LANGUAGE = 25;
const PER_ADDON = 300;
/**
 * Asks subtitle add-ons about the file that is playing, and passes on what is
 * known after each answer. A slow or failing one does not hold up the others.
 */
export async function findSubtitles(env: Env, userId: string, request: DiscoveryRequest, file: { name: string | null; size: number | null }, send: (result: SubtitleSearch) => void, stop: AbortSignal): Promise<void> {
  const [rows, { config }] = await Promise.all([listConnections(env.DB, userId), activeConfig(env.DB, userId)]);
  const { type } = request.identity;
  const addons = loadAddons(env, rows, config).filter(({ entry }) => (entry.resources?.includes('subtitles') ?? true) && (entry.types?.includes(type) ?? true));
  const answers = new Map<string, { name: string; problem: string | null; tracks: SubtitleTrack[] }>();
  const report = (done: boolean) => {
    // In the owner's order, whoever was fastest.
    const known = addons.flatMap(({ id }) => answers.get(id) ?? []);
    send({ tracks: known.flatMap(({ tracks }) => tracks), asked: known.map(({ name, problem, tracks }) => ({ name, problem, found: tracks.length })), done });
  };
  await mapLimit(addons, 5, async (addon) => {
    try {
      const source = await addon.source();
      if (!source.subtitles || !source.offers('subtitles', type)) return;
      const files = await source.subtitles(request, file, AbortSignal.any([stop, AbortSignal.timeout(addon.timeoutMs)]));
      const counts = new Map<string, number>();
      // Some return hundreds. The first ones for each language are the best matches, and no language is lost.
      const best = files.map((subtitle) => { const place = (counts.get(subtitle.label) ?? 0) + 1; counts.set(subtitle.label, place); return { subtitle, place }; })
        .filter(({ place }) => place <= PER_LANGUAGE).sort((a, b) => a.place - b.place).slice(0, PER_ADDON);
      const tracks = await Promise.all(best.map(async ({ subtitle }, index) => ({ ...(await toTrack(env, userId, addon.id, subtitle)), id: `${addon.id}:${index}:${subtitle.id}`, from: addon.name })));
      answers.set(addon.id, { name: addon.name, problem: null, tracks });
    } catch (error) {
      if (stop.aborted) return;
      logError('subtitles_failed', error, { addon: addon.id });
      answers.set(addon.id, { name: addon.name, problem: messageOf(error), tracks: [] });
    }
    report(false);
  });
  report(true);
}

export async function readSubtitle(env: Env, userId: string, ref: string): Promise<string> {
  const source = await readRef(env, userId, 'subtitle', ref);
  if (source.kind === 'own') {
    const addon = await loadAddon(env, await listConnections(env.DB, userId), source.addon);
    if (!addon.source.subtitleText) throw new AppError('not_found', 'This add-on has no subtitles.');
    return toWebVtt(await addon.source.subtitleText(source.locator, AbortSignal.timeout(15_000)));
  }
  const result = await fetchOutside(outsideUrl(source.url, env), 'The subtitle host', env, { timeoutMs: 10_000 });
  if ('leavesTo' in result || !result.response.ok) throw new AppError('link_expired', 'The subtitle file could not be downloaded.');
  return toWebVtt(decodeSubtitle(await readLimited(result.response, 'The subtitle file', 3_000_000)));
}
