import { flagOf, languageName, type FormatContext, type FormatValue } from '@sofiflix/shared';
import type { TitleIdentity } from '../services/tmdb/service';
import { parseRelease, resolutionLabel } from '../lib/release';
import type { Rules } from './rules';
import type { Stream } from './stream';

export interface Wanted { identity: Pick<TitleIdentity, 'type' | 'title' | 'originalLanguage' | 'year' | 'runtimeMinutes'>; season: number | null; episode: number | null }

const list = (values: string[]): FormatValue => (values.length ? values : null);
const two = (value: number) => String(value).padStart(2, '0');

/** Everything a template can use about one stream. */
export function contextOf(stream: Stream, { identity, season, episode }: Wanted, matched: ReturnType<Rules['matched']>): FormatContext {
  const release = stream.fileName ? parseRelease(stream.fileName.split('/').at(-1)!) : null;
  const seconds = identity.runtimeMinutes ? identity.runtimeMinutes * 60 : null;
  const [firstEpisode] = release?.episodes ?? [];
  return {
    stream: {
      resolution: resolutionLabel(stream.resolution), quality: stream.quality, encode: stream.videoCodec, visualTags: list(stream.hdr), audioTags: list(stream.audio), audioChannels: list(stream.channels),
      languages: list(stream.languages.map(languageName)), languageCodes: list(stream.languages.map((code) => code.toUpperCase())), languageEmojis: list(stream.languages.map(flagOf)),
      size: stream.sizeBytes, bitrate: stream.sizeBytes && seconds ? Math.round((stream.sizeBytes * 8) / seconds) : null, duration: seconds,
      filename: stream.fileName ?? stream.title, title: release?.titleIsExact ? release.title : null, year: release?.year ?? null, season: release?.season ?? null, episode: firstEpisode ?? null,
      seasonEpisode: release?.season != null && firstEpisode !== undefined ? `S${two(release.season)}E${two(firstEpisode)}` : null,
      releaseGroup: stream.releaseGroup, editions: list(stream.editions), edition: stream.editions[0] ?? null, container: stream.container, extension: stream.container, seeders: stream.seeders,
      type: stream.location.kind === 'torrent' ? (stream.service ? 'debrid' : 'p2p') : stream.location.kind === 'own' ? 'http' : 'external',
      playable: stream.playability === 'playable' ? true : stream.playability === 'unsupported' ? false : null, score: stream.score, keywordMatched: matched.keyword, regexMatched: matched.pattern,
      message: stream.note, description: stream.text?.body ?? null,
    },
    service: { id: stream.service?.id ?? null, name: stream.service?.name ?? null, shortName: stream.service?.shortName ?? null, cached: stream.availability === 'cached' ? true : stream.availability === 'uncached' ? false : null },
    addon: { name: stream.addon.name, others: list(stream.alsoFrom) },
    metadata: { title: identity.title, year: identity.year, type: identity.type === 'tv' ? 'series' : 'movie', season, episode, runtime: identity.runtimeMinutes },
    config: { addonName: 'Sofiflix' },
  };
}
