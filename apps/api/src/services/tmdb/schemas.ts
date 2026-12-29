import { z } from 'zod';

/* TMDB leaves fields out or sends null freely, so everything optional has a default.
   Unknown fields are dropped, which also keeps cached entries small. */
const text = z.string().nullish().transform((v) => v ?? '');
const path = z.string().nullish().transform((v) => v || null);
const num = z.number().nullish().transform((v) => v ?? 0);
const list = <S extends z.ZodType>(item: S) => z.array(item).nullish().transform((v) => v ?? []);

export const listItem = z.object({
  id: z.number(),
  media_type: z.string().optional(),
  title: z.string().optional(),
  name: z.string().optional(),
  release_date: text,
  first_air_date: text,
  poster_path: path,
  backdrop_path: path,
  vote_average: num,
  vote_count: num,
  popularity: num,
  overview: text,
  genre_ids: list(z.number()),
});
export type RawListItem = z.output<typeof listItem>;

export const pagedList = z.object({
  page: z.number(),
  total_pages: num,
  total_results: num,
  results: z.array(listItem),
});

export const genreList = z.object({ genres: z.array(z.object({ id: z.number(), name: z.string() })) });

const image = z.object({ file_path: z.string(), iso_639_1: z.string().nullish(), vote_average: num });
const castMember = z.object({ id: z.number(), name: text, character: text, profile_path: path });
const aggregateCastMember = z.object({ id: z.number(), name: text, profile_path: path, roles: list(z.object({ character: text })) });
const crewMember = z.object({ id: z.number(), name: text, job: text, profile_path: path });
const video = z.object({ key: z.string(), site: text, name: text, type: text, official: z.boolean().nullish().transform(Boolean) });
const alternative = z.object({ title: text });

const detailsBase = {
  id: z.number(),
  overview: text,
  tagline: text,
  poster_path: path,
  backdrop_path: path,
  vote_average: num,
  vote_count: num,
  status: text,
  original_language: text,
  genres: list(z.object({ id: z.number(), name: z.string() })),
  videos: z.object({ results: list(video) }).optional(),
  images: z.object({ backdrops: list(image), logos: list(image) }).optional(),
  similar: z.object({ results: list(listItem) }).optional(),
  recommendations: z.object({ results: list(listItem) }).optional(),
  external_ids: z.object({ imdb_id: path, tvdb_id: z.number().nullish().transform((v) => v ?? null) }).optional(),
};

export const movieDetails = z.object({
  ...detailsBase,
  title: z.string(),
  original_title: text,
  release_date: text,
  runtime: z.number().nullish().transform((v) => v || null),
  credits: z.object({ cast: list(castMember), crew: list(crewMember) }).optional(),
  alternative_titles: z.object({ titles: list(alternative) }).optional(),
  release_dates: z.object({
    results: list(z.object({ iso_3166_1: z.string(), release_dates: list(z.object({ certification: text })) })),
  }).optional(),
});

export const tvDetails = z.object({
  ...detailsBase,
  name: z.string(),
  original_name: text,
  first_air_date: text,
  last_air_date: text,
  episode_run_time: list(z.number()),
  networks: list(z.object({ name: z.string() })),
  created_by: list(z.object({ id: z.number(), name: text, profile_path: path })),
  seasons: list(z.object({ season_number: z.number(), name: text, episode_count: num, air_date: text, poster_path: path })),
  last_episode_to_air: z.object({ season_number: z.number(), episode_number: z.number() }).nullish(),
  next_episode_to_air: z.object({ air_date: text }).nullish(),
  aggregate_credits: z.object({ cast: list(aggregateCastMember) }).optional(),
  alternative_titles: z.object({ results: list(alternative) }).optional(),
  content_ratings: z.object({ results: list(z.object({ iso_3166_1: z.string(), rating: text })) }).optional(),
});

export const episodeDetails = z.object({
  name: text,
  air_date: text,
  external_ids: z.object({ tvdb_id: z.number().nullish().transform((v) => v ?? null) }).optional(),
});

export const seasonDetails = z.object({
  season_number: z.number(),
  name: text,
  overview: text,
  poster_path: path,
  episodes: list(z.object({
    id: z.number(),
    season_number: z.number(),
    episode_number: z.number(),
    name: text,
    overview: text,
    air_date: text,
    runtime: z.number().nullish().transform((v) => v || null),
    still_path: path,
    vote_average: num,
  })),
});
