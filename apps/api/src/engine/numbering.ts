import type { EpisodeKey } from '@sofiflix/shared';
import { normalizeTitle } from '../lib/release';
import type { CinemetaEpisode } from '../services/cinemeta';
import type { EpisodeFacts } from '../services/tmdb/service';

const DAY = 86_400_000;
const daysApart = (a: string | null, b: string | null): number => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / DAY : Infinity);
/** "Episode 4" is a placeholder, not a name. */
const nameOf = (title: string | null): string | null => {
  const name = normalizeTitle(title ?? '');
  return name && !/^(episode|chapter|part)? ?\d+$/.test(name) ? name : null;
};
const only = <T>(list: T[]): T | null => (list.length === 1 ? list[0]! : null);

/**
 * Finds a TMDB episode in the IMDb numbering. TMDB and IMDb usually agree, but
 * some shows are split into seasons differently, and asking an add-on for the
 * wrong number would return another episode.
 *
 * Returns the same numbers when they agree or when nothing better is certain.
 */
export function toImdbNumbering(wanted: EpisodeKey, facts: EpisodeFacts, episodes: CinemetaEpisode[]): EpisodeKey {
  const pick = ({ season, episode }: EpisodeKey): EpisodeKey => ({ season, episode });

  // The same TVDB record is proof, whatever the numbers say.
  if (facts.tvdbId) {
    const same = episodes.find((e) => e.tvdbId === facts.tvdbId);
    if (same) return pick(same);
  }

  const name = nameOf(facts.title);
  const sameNumber = episodes.find((e) => e.season === wanted.season && e.episode === wanted.episode);
  if (sameNumber) {
    // Broadcast dates shift by a day between time zones.
    if (daysApart(sameNumber.airDate, facts.airDate) <= 1.5 || (name && nameOf(sameNumber.title) === name)) return pick(wanted);
  }
  const named = name ? only(episodes.filter((e) => nameOf(e.title) === name)) : null;
  if (named) return pick(named);
  // Only useful when a single episode came out that day, which leaves out shows released all at once.
  const dated = facts.airDate ? only(episodes.filter((e) => e.season > 0 && daysApart(e.airDate, facts.airDate) <= 1.5)) : null;
  return dated ? pick(dated) : pick(wanted);
}
