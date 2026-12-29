import type { TitleIdentity } from '../services/tmdb/service';
import { normalizeTitle, parseRelease, type ReleaseInfo } from './release';

export interface Wanted {
  identity: Pick<TitleIdentity, 'type' | 'titles' | 'year'>;
  season: number | null;
  episode: number | null;
}

/** Prepared once per lookup, then applied to every file. */
export interface TitleMatcher {
  /** 0 means "not this title". Higher is more certain. */
  score(path: string): { score: number; release: ReleaseInfo };
}

export function createMatcher({ identity, season, episode }: Wanted): TitleMatcher {
  const names = new Set(identity.titles.map(normalizeTitle).filter(Boolean));
  const firstWords = new Set([...names].map((name) => name.split(' ')[0]!));

  const titleScore = (release: ReleaseInfo): number => {
    const name = normalizeTitle(release.title);
    if (!name) return 0;
    if (names.has(name)) return release.titleIsExact ? 1 : 0.8;
    // "Shogun 2024" for a show whose year is part of the file name but not of the title.
    if (identity.year && name.endsWith(` ${identity.year}`) && names.has(name.slice(0, -5))) return 0.95;
    return 0;
  };

  return {
    score(path) {
      const segments = path.split('/').filter(Boolean);
      const fileName = segments.at(-1) ?? path;
      const release = parseRelease(fileName);
      const none = { score: 0, release };

      // Cheap refusal first: large accounts hold thousands of files.
      const haystack = normalizeTitle(path);
      if (![...firstWords].some((word) => haystack.includes(word))) return none;

      let score = titleScore(release);
      let year = release.year;
      let folderSeason = release.season;
      // Episodes are often called "S01E02.mkv" inside a folder named after the show.
      for (const segment of segments.slice(0, -1).reverse()) {
        if (score && year !== null && folderSeason !== null) break;
        const folder = parseRelease(segment);
        if (!score) {
          score = titleScore(folder) * 0.9;
          if (score) year ??= folder.year;
        }
        folderSeason ??= folder.season;
      }
      if (!score) return none;

      if (identity.type === 'movie') {
        if (release.episodes.length || release.season !== null) return none;
        if (year !== null && identity.year !== null) {
          // Festival and wide releases can fall in neighbouring years.
          const gap = Math.abs(year - identity.year);
          if (gap > 1) return none;
          return { score: score + (gap === 0 ? 0.5 : 0.2), release };
        }
        return { score: score * 0.7, release };
      }

      if (episode === null || !release.episodes.includes(episode) || folderSeason !== season) return none;
      // Two shows can share a name; a year that is far off means the other one.
      if (year !== null && identity.year !== null && year < identity.year - 1) return none;
      return { score: score + 0.5, release };
    },
  };
}
