import type { Candidate, TorrentLocation } from '../addons/types';
import { assessOriginal, mimeForContainer, type Plays } from '../lib/playability';
import { isVideoFile, parseRelease } from '../lib/release';
import type { CacheState } from '../services/debrid/types';
import type { ActiveAddon, ActiveService } from './connect';
import type { Stream } from './stream';

/*
 * One torrent can be opened by several services, and each of those is its own
 * offer. Which one is shown is decided later, by the rules for duplicates.
 */
export type TorrentCandidate = Candidate & { location: TorrentLocation };
export const isTorrent = (candidate: Candidate): candidate is TorrentCandidate => candidate.location.kind === 'torrent';
/** "silent" means the service was asked and did not answer. Undefined, that it cannot be asked. */
export type Known = CacheState | 'silent' | undefined;

/** Some add-ons only give a hash and a resolution. The service knows the name of the file. */
function fillFrom(candidate: TorrentCandidate, state: CacheState, plays: Plays): TorrentCandidate {
  const sized = { ...candidate, sizeBytes: candidate.sizeBytes ?? state.sizeBytes };
  if (candidate.fileName || !state.fileName || !isVideoFile(state.fileName)) return sized;
  const release = parseRelease(state.fileName);
  const videoCodec = candidate.videoCodec ?? release.videoCodec;
  const audio = candidate.audio.length ? candidate.audio : release.audio;
  const hdr = candidate.hdr.length ? candidate.hdr : release.hdr;
  return {
    ...sized, title: state.fileName, fileName: state.fileName, container: release.container, mimeType: mimeForContainer(release.container),
    resolution: candidate.resolution ?? release.resolution, quality: candidate.quality ?? release.quality, videoCodec, audio,
    hdr, channels: candidate.channels.length ? candidate.channels : release.channels,
    languages: candidate.languages.length ? candidate.languages : release.languages, releaseGroup: candidate.releaseGroup ?? release.releaseGroup, editions: candidate.editions.length ? candidate.editions : release.editions,
    ...assessOriginal(release.container, videoCodec, audio, plays, hdr),
  };
}

export function toOffers(candidate: Candidate, addon: ActiveAddon, services: ActiveService[], known: (service: ActiveService, hash: string) => Known, plays: Plays): Stream[] {
  const { id, pin, passthrough, ownText } = addon.entry;
  const from = { addon: { id, name: addon.name, position: addon.position, pin, passthrough, ownText }, alsoFrom: [], score: 0 };
  if (!isTorrent(candidate)) {
    const external = candidate.location.kind === 'external';
    return [{ ...candidate, ...from, service: null, availability: external ? 'external' : candidate.availability ?? 'direct', action: external ? 'external' : candidate.openable ? 'play' : 'none' }];
  }
  if (!services.length) {
    return [{ ...candidate, ...from, service: null, availability: 'unknown', action: 'none', playability: 'unsupported', note: 'This is a torrent. Connect a service such as Premiumize to open it.' }];
  }
  return services.map((active): Stream => {
    const { id: serviceId, name, shortName, position } = active;
    const service = { id: serviceId, name, shortName, position };
    const state = known(active, candidate.location.infoHash);
    if (!state || state === 'silent') {
      return { ...candidate, ...from, service, availability: 'unknown', action: 'play', note: candidate.note ?? (state ? `${name} did not say whether it has this ready.` : `${name} only finds out whether it has this when you open it.`) };
    }
    if (!state.cached) return { ...candidate, ...from, service, availability: 'uncached', action: 'prepare', note: `${name} has to fetch this first.` };
    // A converted version plays in browsers whatever the original format is.
    const converted = state.converted && candidate.matchScore >= 1 ? { playability: 'playable' as const, note: null } : {};
    return { ...fillFrom(candidate, state, plays), ...from, service, availability: 'cached', action: 'play', ...converted };
  });
}
