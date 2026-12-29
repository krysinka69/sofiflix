import type { EpisodeKey } from '@sofiflix/shared';
import type { Context } from 'hono';
import { z } from 'zod';
import type { DiscoveryRequest } from '../addons/types';
import type { AppBindings } from '../env';
import { AppError } from '../lib/errors';
import { logError } from '../lib/log';
import type { Plays } from '../lib/playability';
import { episodeNumber, mediaType, seasonNumber, tmdbId } from '../lib/validate';
import { cinemetaEpisodes } from '../services/cinemeta';
import { tmdb } from '../services/tmdb';
import { toImdbNumbering } from './numbering';

export const titleSchema = z.object({ type: mediaType, id: tmdbId, season: seasonNumber.nullish(), episode: episodeNumber.nullish() });

/** Resolves a TMDB title into everything an add-on may need: names, other ids and episode numbers. */
export async function toRequest(c: Context<AppBindings>, input: z.output<typeof titleSchema>, plays: Plays = null): Promise<DiscoveryRequest> {
  const season = input.type === 'tv' ? input.season ?? null : null;
  const episode = input.type === 'tv' ? input.episode ?? null : null;
  if (input.type === 'tv' && (season === null || episode === null)) throw new AppError('invalid_input', 'Choose an episode first.');
  const catalogue = await tmdb(c);
  const identity = await catalogue.identity(input.type, input.id);

  const lookUp = async (): Promise<EpisodeKey | null> => {
    if (season === null || episode === null) return null;
    const wanted = { season, episode };
    if (!identity.imdbId) return wanted;
    try {
      const [facts, episodes] = await Promise.all([
        catalogue.episodeFacts(identity.tmdbId, wanted), cinemetaEpisodes(identity.imdbId, c.env.CACHE, (work) => c.executionCtx.waitUntil(work)),
      ]);
      return toImdbNumbering(wanted, facts, episodes);
    } catch (error) {
      // The numbers agree for most shows, so asking with TMDB's is better than not asking.
      logError('numbering_failed', error);
      return wanted;
    }
  };
  let numbering: Promise<EpisodeKey | null> | undefined;
  return { identity, season, episode, plays, imdbNumbering: () => (numbering ??= lookUp()) };
}
