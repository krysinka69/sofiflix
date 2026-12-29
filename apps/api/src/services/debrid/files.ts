import type { EpisodeKey } from '@sofiflix/shared';
import { createMatcher } from '../../lib/matching';
import { isSample, isVideoFile, parseRelease } from '../../lib/release';
import type { WantedFile } from './types';

export interface TorrentFile {
  /** Path inside the torrent. */
  path: string;
  size: number | null;
}

const nameOf = (path: string) => path.split('/').at(-1) ?? path;

function isEpisode(path: string, { season, episode }: EpisodeKey): boolean {
  const segments = path.split('/').filter(Boolean);
  const release = parseRelease(segments.at(-1) ?? path);
  if (!release.episodes.includes(episode)) return false;
  const known = release.season ?? segments.slice(0, -1).reverse().map((segment) => parseRelease(segment).season).find((s) => s !== null) ?? null;
  return known === season;
}

/**
 * Picks the wanted video out of a torrent, which can hold a whole season or a
 * collection of films. Returns null when it is not clear which one is meant,
 * because playing the wrong episode is worse than saying so.
 */
export function chooseFile<File extends TorrentFile>(files: File[], hint: string | null, wanted: WantedFile): File | null {
  const videos = files.filter((file) => isVideoFile(file.path) && !isSample(nameOf(file.path))).sort((a, b) => (b.size ?? 0) - (a.size ?? 0));
  if (videos.length <= 1) return videos[0] ?? null;
  if (hint) {
    const name = nameOf(hint).toLowerCase();
    const exact = videos.find((file) => nameOf(file.path).toLowerCase() === name);
    if (exact) return exact;
  }
  if (wanted.type === 'tv') {
    for (const key of wanted.episodes) {
      const match = videos.find((file) => isEpisode(file.path, key));
      if (match) return match;
    }
    return null;
  }
  // Extras are much smaller than the film. If several are film-sized, the name has to decide.
  const large = videos.filter((file) => (file.size ?? 0) > (videos[0]!.size ?? 0) * 0.4);
  if (large.length === 1) return large[0]!;
  const matcher = createMatcher({ identity: { type: 'movie', titles: wanted.titles, year: wanted.year }, season: null, episode: null });
  const [best] = large.map((file) => ({ file, score: matcher.score(nameOf(file.path)).score })).filter((entry) => entry.score > 0).sort((a, b) => b.score - a.score);
  return best?.file ?? null;
}
