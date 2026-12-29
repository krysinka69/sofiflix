import type {
  CatalogList, EpisodeKey, GenreMap, MediaCard, MediaType, MovieDetails, Paged, Preferences, SeasonDetails, SortKey, TitleDetails, TvDetails,
} from '@sofiflix/shared';
import { AppError, isAppError } from '../../lib/errors';
import { mapLimit } from '../../lib/http';
import type { QueryParams, TmdbClient } from './client';
import { toCards, toMovie, toSeason, toTv } from './mappers';
import * as schemas from './schemas';

const MINUTE = 60;
const HOUR = 60 * MINUTE;

const LIST_PATHS: Record<MediaType, Partial<Record<CatalogList, string>>> = {
  movie: {
    trending: '/trending/movie/week', popular: '/movie/popular', top_rated: '/movie/top_rated',
    upcoming: '/movie/upcoming', airing: '/movie/now_playing',
  },
  tv: {
    trending: '/trending/tv/week', popular: '/tv/popular', top_rated: '/tv/top_rated', airing: '/tv/on_the_air',
  },
};

const DISCOVER_SORT: Record<MediaType, Record<SortKey, string>> = {
  movie: {
    popularity: 'popularity.desc', rating: 'vote_average.desc', newest: 'primary_release_date.desc',
    oldest: 'primary_release_date.asc', title: 'title.asc',
  },
  tv: {
    popularity: 'popularity.desc', rating: 'vote_average.desc', newest: 'first_air_date.desc',
    oldest: 'first_air_date.asc', title: 'name.asc',
  },
};

export interface DiscoverFilters {
  type: MediaType;
  genre?: number | undefined;
  year?: number | undefined;
  minRating?: number | undefined;
  sort: SortKey;
  page: number;
}

export interface SearchFilters {
  q: string;
  type?: MediaType | undefined;
  genre?: number | undefined;
  year?: number | undefined;
  sort?: SortKey | undefined;
  page: number;
}

/** Everything a source provider needs to recognise a title. */
export interface TitleIdentity {
  type: MediaType;
  tmdbId: number;
  imdbId: string | null;
  tvdbId: number | null;
  title: string;
  /** Main, original and alternative titles, without duplicates. */
  titles: string[];
  /** As a two-letter code. */
  originalLanguage: string;
  year: number | null;
  /** Length of the film. Null for shows, whose episodes vary. */
  runtimeMinutes: number | null;
}

export interface EpisodeFacts {
  title: string;
  airDate: string | null;
  tvdbId: number | null;
}

export class TmdbService {
  constructor(private readonly client: TmdbClient, private readonly preferences: Preferences) {}

  private get locale(): QueryParams {
    return { language: this.preferences.language };
  }

  async list(type: MediaType, list: CatalogList, page: number): Promise<Paged<MediaCard>> {
    const path = LIST_PATHS[type][list];
    if (!path) throw new AppError('not_found', 'That list does not exist for TV shows.');
    const ttl = list === 'top_rated' ? 24 * HOUR : 3 * HOUR;
    const region = type === 'movie' && list !== 'trending' ? this.preferences.region : undefined;
    return this.paged(path, { ...this.locale, page, region }, type, ttl);
  }

  async genres(): Promise<GenreMap> {
    const [movie, tv] = await Promise.all((['movie', 'tv'] as const).map((type) =>
      this.client.get(`/genre/${type}/list`, this.locale, schemas.genreList, 7 * 24 * HOUR)));
    return { movie: movie!.genres, tv: tv!.genres };
  }

  async discover({ type, genre, year, minRating, sort, page }: DiscoverFilters): Promise<Paged<MediaCard>> {
    const today = new Date().toISOString().slice(0, 10);
    const dateField = type === 'movie' ? 'primary_release_date' : 'first_air_date';
    return this.paged(`/discover/${type}`, {
      ...this.locale,
      page,
      include_adult: this.preferences.includeAdult,
      sort_by: DISCOVER_SORT[type][sort],
      with_genres: genre,
      [type === 'movie' ? 'primary_release_year' : 'first_air_date_year']: year,
      'vote_average.gte': minRating,
      // Without a floor, a single 10/10 vote tops every "best rated" list.
      'vote_count.gte': sort === 'rating' || minRating ? 200 : sort === 'popularity' ? undefined : 20,
      [`${dateField}.lte`]: sort === 'newest' ? today : undefined,
    }, type, 6 * HOUR);
  }

  async search({ q, type, genre, year, sort, page }: SearchFilters): Promise<Paged<MediaCard>> {
    const types: MediaType[] = type ? [type] : ['movie', 'tv'];
    const fetchPage = (kind: MediaType, number: number) => this.paged(`/search/${kind}`, {
      ...this.locale,
      query: q,
      page: number,
      include_adult: this.preferences.includeAdult,
      [kind === 'movie' ? 'primary_release_year' : 'first_air_date_year']: year,
    }, kind, HOUR);

    const refined = genre !== undefined || (sort !== undefined && sort !== 'popularity');
    if (!refined) {
      if (type || year) {
        const pages = await Promise.all(types.map((kind) => fetchPage(kind, page)));
        return {
          page,
          totalPages: Math.max(...pages.map((p) => p.totalPages)),
          totalResults: pages.reduce((sum, p) => sum + p.totalResults, 0),
          results: interleave(pages.map((p) => p.results)),
        };
      }
      return this.paged('/search/multi', { ...this.locale, query: q, page, include_adult: this.preferences.includeAdult }, undefined, HOUR);
    }

    // TMDB cannot filter searches by genre or sort them, so the first pages are
    // collected and refined here. Everything matching comes back as one page.
    const jobs = types.flatMap((kind) => [1, 2, 3].map((number) => ({ kind, number })));
    const pages = await mapLimit(jobs, 3, ({ kind, number }) =>
      fetchPage(kind, number).catch((error: unknown) => {
        if (number === 1) throw error;
        return null;
      }));
    const seen = new Set<string>();
    const results = pages.flatMap((p) => p?.results ?? []).filter((card) => {
      const key = `${card.type}:${card.id}`;
      if (seen.has(key) || (genre !== undefined && !card.genreIds.includes(genre))) return false;
      seen.add(key);
      return true;
    });
    return { page: 1, totalPages: 1, totalResults: results.length, results: sortCards(results, sort) };
  }

  private rawMovie(id: number) {
    return this.client.get(`/movie/${id}`, {
      ...this.locale,
      append_to_response: 'credits,videos,images,similar,recommendations,external_ids,alternative_titles,release_dates',
      ...this.assetLanguages(),
    }, schemas.movieDetails, 24 * HOUR);
  }

  private rawTv(id: number) {
    return this.client.get(`/tv/${id}`, {
      ...this.locale,
      append_to_response: 'aggregate_credits,videos,images,similar,recommendations,external_ids,alternative_titles,content_ratings',
      ...this.assetLanguages(),
    }, schemas.tvDetails, 6 * HOUR);
  }

  private assetLanguages(): QueryParams {
    const language = this.preferences.language.slice(0, 2);
    const wanted = [...new Set([language, 'en'])].join(',');
    return { include_image_language: `${wanted},null`, include_video_language: `${wanted},null` };
  }

  async movie(id: number): Promise<MovieDetails> {
    return toMovie(await this.rawMovie(id), this.preferences.region, this.preferences.language);
  }

  async tv(id: number): Promise<TvDetails> {
    return toTv(await this.rawTv(id), this.preferences.region, this.preferences.language);
  }

  details(type: MediaType, id: number): Promise<TitleDetails> {
    return type === 'movie' ? this.movie(id) : this.tv(id);
  }

  async season(id: number, season: number): Promise<SeasonDetails> {
    return toSeason(await this.client.get(`/tv/${id}/season/${season}`, this.locale, schemas.seasonDetails, 6 * HOUR));
  }

  async identity(type: MediaType, id: number): Promise<TitleIdentity> {
    if (type === 'movie') {
      const raw = await this.rawMovie(id);
      return {
        type, tmdbId: id, imdbId: raw.external_ids?.imdb_id ?? null, tvdbId: null, title: raw.title,
        titles: unique([raw.title, raw.original_title, ...(raw.alternative_titles?.titles ?? []).map((t) => t.title)]),
        originalLanguage: raw.original_language, year: Number(raw.release_date.slice(0, 4)) || null, runtimeMinutes: raw.runtime || null,
      };
    }
    const raw = await this.rawTv(id);
    return {
      type, tmdbId: id, imdbId: raw.external_ids?.imdb_id ?? null, tvdbId: raw.external_ids?.tvdb_id ?? null, title: raw.name,
      titles: unique([raw.name, raw.original_name, ...(raw.alternative_titles?.results ?? []).map((t) => t.title)]),
      originalLanguage: raw.original_language, year: Number(raw.first_air_date.slice(0, 4)) || null, runtimeMinutes: null,
    };
  }

  /** What identifies one episode outside TMDB. In English, because that is what other databases use. */
  async episodeFacts(id: number, { season, episode }: EpisodeKey): Promise<EpisodeFacts> {
    const raw = await this.client.get(
      `/tv/${id}/season/${season}/episode/${episode}`, { language: 'en-US', append_to_response: 'external_ids' }, schemas.episodeDetails, 24 * HOUR,
    );
    return { title: raw.name, airDate: raw.air_date || null, tvdbId: raw.external_ids?.tvdb_id ?? null };
  }

  /** The episode after this one, if it has aired. */
  async nextEpisode(id: number, current: EpisodeKey): Promise<(EpisodeKey & { title: string }) | null> {
    const show = await this.tv(id);
    const last = show.lastAired;
    if (!last) return null;
    const seasons = show.seasons.map((s) => s.number).filter((n) => n > current.season).sort((a, b) => a - b);
    for (const season of current.season === 0 ? [0] : [current.season, ...seasons.slice(0, 1)]) {
      const details = await this.season(id, season).catch((error: unknown) => {
        if (isAppError(error) && error.code === 'not_found') return null;
        throw error;
      });
      const next = details?.episodes.find((e) => (season === current.season ? e.episode > current.episode : true));
      if (!next) continue;
      const aired = season === 0
        ? !!next.airDate && next.airDate <= new Date().toISOString().slice(0, 10)
        : next.season < last.season || (next.season === last.season && next.episode <= last.episode);
      return aired ? { season: next.season, episode: next.episode, title: next.title } : null;
    }
    return null;
  }

  /** What people who liked this title also liked. A short answer, unlike the full details. */
  async recommendations(type: MediaType, id: number): Promise<MediaCard[]> {
    return (await this.paged(`/${type}/${id}/recommendations`, { ...this.locale, page: 1 }, type, 24 * HOUR)).results;
  }

  private async paged(path: string, query: QueryParams, type: MediaType | undefined, ttl: number): Promise<Paged<MediaCard>> {
    const raw = await this.client.get(path, query, schemas.pagedList, ttl);
    return {
      page: raw.page,
      totalPages: Math.min(raw.total_pages, 500),
      totalResults: raw.total_results,
      results: toCards(raw.results, type),
    };
  }
}

const unique = (titles: string[]): string[] => [...new Set(titles.map((t) => t.trim()).filter(Boolean))];

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(...lists.map((l) => l.length), 0); i++) {
    for (const list of lists) if (i < list.length) out.push(list[i]!);
  }
  return out;
}

function sortCards(cards: MediaCard[], sort: SortKey | undefined): MediaCard[] {
  switch (sort) {
    case 'rating': return cards.sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0));
    case 'newest': return cards.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    case 'oldest': return cards.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
    case 'title': return cards.sort((a, b) => a.title.localeCompare(b.title));
    default: return cards;
  }
}
