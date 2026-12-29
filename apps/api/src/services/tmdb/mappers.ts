import type { Episode, MediaCard, MediaType, MovieDetails, Person, SeasonDetails, Trailer, TvDetails } from '@sofiflix/shared';
import type { z } from 'zod';
import type * as schemas from './schemas';

type RawMovie = z.output<typeof schemas.movieDetails>;
type RawTv = z.output<typeof schemas.tvDetails>;
type RawSeason = z.output<typeof schemas.seasonDetails>;

export const yearOf = (date: string): number | null => (/^\d{4}/.test(date) ? Number(date.slice(0, 4)) : null);

export function toCard(raw: schemas.RawListItem, fallback?: MediaType): MediaCard | null {
  const type = raw.media_type === 'movie' || raw.media_type === 'tv' ? raw.media_type : fallback;
  const title = raw.title ?? raw.name;
  if (!type || !title) return null;
  return {
    id: raw.id,
    type,
    title,
    year: yearOf(type === 'movie' ? raw.release_date : raw.first_air_date),
    posterPath: raw.poster_path,
    backdropPath: raw.backdrop_path,
    rating: raw.vote_count > 0 ? Math.round(raw.vote_average * 10) / 10 : null,
    overview: raw.overview,
    genreIds: raw.genre_ids,
  };
}

export const toCards = (raw: schemas.RawListItem[], fallback?: MediaType): MediaCard[] =>
  raw.map((item) => toCard(item, fallback)).filter((card) => card !== null);

type RawVideos = RawMovie['videos'];
const TRAILER_ORDER = ['Trailer', 'Teaser', 'Clip', 'Featurette', 'Behind the Scenes'];

function toTrailers(videos: RawVideos): Trailer[] {
  const rank = (kind: string) => {
    const index = TRAILER_ORDER.indexOf(kind);
    return index === -1 ? TRAILER_ORDER.length : index;
  };
  return (videos?.results ?? [])
    .filter((video) => video.site === 'YouTube' && /^[\w-]{6,20}$/.test(video.key))
    .map((video) => ({ key: video.key, name: video.name, kind: video.type, official: video.official }))
    .sort((a, b) => rank(a.kind) - rank(b.kind) || Number(b.official) - Number(a.official))
    .slice(0, 12);
}

const KEY_JOBS = ['Director', 'Screenplay', 'Writer', 'Novel', 'Original Music Composer', 'Director of Photography'];

function toCrew(crew: { id: number; name: string; job: string; profile_path: string | null }[]): Person[] {
  const people = new Map<number, Person>();
  for (const job of KEY_JOBS) {
    for (const member of crew.filter((c) => c.job === job)) {
      const known = people.get(member.id);
      if (known) known.role += `, ${job}`;
      else people.set(member.id, { id: member.id, name: member.name, role: job, profilePath: member.profile_path });
    }
  }
  return [...people.values()].slice(0, 8);
}

/** Lettering in the owner's language, then in English, then without any language. TMDB lists the best rated first. */
export function toLogo(raw: Pick<RawMovie, 'images'>, language: string): string | null {
  const logos = raw.images?.logos ?? [];
  const inLanguage = (wanted: string | null) => logos.find((logo) => (logo.iso_639_1 || null) === wanted);
  return (inLanguage(language.slice(0, 2)) ?? inLanguage('en') ?? inLanguage(null))?.file_path ?? null;
}

function sharedFields(raw: RawMovie | RawTv, type: MediaType, language: string) {
  return {
    id: raw.id,
    posterPath: raw.poster_path,
    backdropPath: raw.backdrop_path,
    rating: raw.vote_count > 0 ? Math.round(raw.vote_average * 10) / 10 : null,
    voteCount: raw.vote_count,
    overview: raw.overview,
    tagline: raw.tagline || null,
    genres: raw.genres,
    genreIds: raw.genres.map((genre) => genre.id),
    backdrops: (raw.images?.backdrops ?? []).filter((b) => !b.iso_639_1).slice(0, 8).map((b) => b.file_path),
    logoPath: toLogo(raw, language),
    status: raw.status || null,
    originalLanguage: raw.original_language,
    trailers: toTrailers(raw.videos),
    similar: toCards(raw.similar?.results ?? [], type),
    recommendations: toCards(raw.recommendations?.results ?? [], type),
    externalIds: { imdb: raw.external_ids?.imdb_id ?? null, tvdb: raw.external_ids?.tvdb_id ?? null },
  };
}

export function toMovie(raw: RawMovie, region: string, language: string): MovieDetails {
  const ratings = raw.release_dates?.results ?? [];
  const certificationIn = (country: string) =>
    ratings.find((r) => r.iso_3166_1 === country)?.release_dates.find((d) => d.certification)?.certification;
  return {
    ...sharedFields(raw, 'movie', language),
    type: 'movie',
    title: raw.title,
    originalTitle: raw.original_title || raw.title,
    year: yearOf(raw.release_date),
    releaseDate: raw.release_date || null,
    runtime: raw.runtime,
    certification: certificationIn(region) ?? certificationIn('US') ?? null,
    cast: (raw.credits?.cast ?? []).slice(0, 24).map((p) => ({ id: p.id, name: p.name, role: p.character, profilePath: p.profile_path })),
    crew: toCrew(raw.credits?.crew ?? []),
  };
}

export function toTv(raw: RawTv, region: string, language: string): TvDetails {
  const ratings = raw.content_ratings?.results ?? [];
  const ratingIn = (country: string) => ratings.find((r) => r.iso_3166_1 === country)?.rating;
  return {
    ...sharedFields(raw, 'tv', language),
    type: 'tv',
    title: raw.name,
    originalTitle: raw.original_name || raw.name,
    year: yearOf(raw.first_air_date),
    firstAirDate: raw.first_air_date || null,
    lastAirDate: raw.last_air_date || null,
    episodeRuntime: raw.episode_run_time[0] ?? null,
    certification: ratingIn(region) || ratingIn('US') || null,
    networks: raw.networks.map((network) => network.name),
    cast: (raw.aggregate_credits?.cast ?? []).slice(0, 24).map((p) => ({
      id: p.id, name: p.name, role: p.roles[0]?.character ?? '', profilePath: p.profile_path,
    })),
    crew: raw.created_by.map((p) => ({ id: p.id, name: p.name, role: 'Creator', profilePath: p.profile_path })),
    seasons: raw.seasons
      .filter((season) => season.episode_count > 0)
      .map((s) => ({ number: s.season_number, name: s.name, episodeCount: s.episode_count, year: yearOf(s.air_date), posterPath: s.poster_path }))
      // Specials (season 0) go last.
      .sort((a, b) => (a.number || Infinity) - (b.number || Infinity)),
    lastAired: raw.last_episode_to_air
      ? { season: raw.last_episode_to_air.season_number, episode: raw.last_episode_to_air.episode_number }
      : null,
    nextAirDate: raw.next_episode_to_air?.air_date || null,
  };
}

export function toSeason(raw: RawSeason): SeasonDetails {
  return {
    number: raw.season_number,
    name: raw.name,
    overview: raw.overview,
    posterPath: raw.poster_path,
    episodes: raw.episodes.map((e): Episode => ({
      id: e.id,
      season: e.season_number,
      episode: e.episode_number,
      title: e.name || `Episode ${e.episode_number}`,
      overview: e.overview,
      airDate: e.air_date || null,
      runtime: e.runtime,
      stillPath: e.still_path,
      rating: e.vote_average > 0 ? Math.round(e.vote_average * 10) / 10 : null,
    })),
  };
}
