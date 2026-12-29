import type { EpisodeKey } from '@sofiflix/shared';
import { z } from 'zod';
import { fetchWithTimeout, readJson } from '../lib/http';

/*
 * Cinemeta is Stremio's own metadata add-on, and the numbering it uses is the one
 * add-ons expect together with an IMDb id. Only the IMDb id is sent.
 * https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md
 */
const HOST = 'https://v3-cinemeta.strem.io';
const DAY = 24 * 3600;

const reply = z.object({
  meta: z.object({
    videos: z.array(z.object({
      season: z.number().int(), episode: z.number().int().nullish(), number: z.number().int().nullish(),
      name: z.string().nullish(), title: z.string().nullish(), released: z.string().nullish(), firstAired: z.string().nullish(), tvdb_id: z.number().nullish(),
    })).nullish(),
  }).nullish(),
});

export interface CinemetaEpisode extends EpisodeKey {
  title: string | null;
  /** YYYY-MM-DD */
  airDate: string | null;
  tvdbId: number | null;
}

export async function cinemetaEpisodes(imdbId: string, cache: KVNamespace, waitUntil: (work: Promise<unknown>) => void): Promise<CinemetaEpisode[]> {
  const key = `cinemeta:1:${imdbId}`;
  const hit = await cache.get<CinemetaEpisode[]>(key, 'json').catch(() => null);
  if (hit) return hit;
  const response = await fetchWithTimeout(`${HOST}/meta/series/${encodeURIComponent(imdbId)}.json`, 'Cinemeta', { timeoutMs: 4000 });
  const { meta } = await readJson(response, 'Cinemeta', reply);
  const episodes = (meta?.videos ?? []).flatMap((video): CinemetaEpisode[] => {
    const episode = video.episode ?? video.number;
    if (episode === null || episode === undefined) return [];
    return [{
      season: video.season, episode, title: video.name ?? video.title ?? null, tvdbId: video.tvdb_id ?? null,
      airDate: (video.firstAired ?? video.released)?.slice(0, 10) ?? null,
    }];
  });
  waitUntil(cache.put(key, JSON.stringify(episodes), { expirationTtl: DAY }).catch(() => {}));
  return episodes;
}
