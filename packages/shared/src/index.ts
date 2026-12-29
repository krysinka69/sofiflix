/**
 * The contract between the web app and the API worker.
 * Everything that crosses the network is described here, once.
 */

export type MediaType = 'movie' | 'tv';

/* ---------- Catalogue ---------- */

export interface MediaCard {
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  rating: number | null;
  overview: string;
  genreIds: number[];
}

export interface Paged<T> {
  page: number;
  totalPages: number;
  totalResults: number;
  results: T[];
}

export type CatalogList = 'trending' | 'popular' | 'top_rated' | 'upcoming' | 'airing';

export interface Genre {
  id: number;
  name: string;
}

export interface GenreMap {
  movie: Genre[];
  tv: Genre[];
}

export interface Person {
  id: number;
  name: string;
  role: string;
  profilePath: string | null;
}

export interface Trailer {
  key: string;
  name: string;
  kind: string;
  official: boolean;
}

export interface ExternalIds {
  imdb: string | null;
  tvdb: number | null;
}

export interface SeasonSummary {
  number: number;
  name: string;
  episodeCount: number;
  year: number | null;
  posterPath: string | null;
}

interface TitleBase extends MediaCard {
  originalTitle: string;
  tagline: string | null;
  genres: Genre[];
  backdrops: string[];
  /** The title as its own lettering, on a transparent ground. */
  logoPath: string | null;
  voteCount: number;
  certification: string | null;
  status: string | null;
  originalLanguage: string;
  cast: Person[];
  crew: Person[];
  trailers: Trailer[];
  similar: MediaCard[];
  recommendations: MediaCard[];
  externalIds: ExternalIds;
}

export interface MovieDetails extends TitleBase {
  type: 'movie';
  runtime: number | null;
  releaseDate: string | null;
}

export interface TvDetails extends TitleBase {
  type: 'tv';
  episodeRuntime: number | null;
  firstAirDate: string | null;
  lastAirDate: string | null;
  networks: string[];
  seasons: SeasonSummary[];
  /** The newest episode that has actually aired. */
  lastAired: EpisodeKey | null;
  nextAirDate: string | null;
}

export type TitleDetails = MovieDetails | TvDetails;

export interface EpisodeKey {
  season: number;
  episode: number;
}

export interface Episode extends EpisodeKey {
  id: number;
  title: string;
  overview: string;
  airDate: string | null;
  runtime: number | null;
  stillPath: string | null;
  rating: number | null;
}

export interface SeasonDetails {
  number: number;
  name: string;
  overview: string;
  posterPath: string | null;
  episodes: Episode[];
}

export type SortKey = 'popularity' | 'rating' | 'newest' | 'oldest' | 'title';

/* ---------- Session ---------- */

export interface SessionInfo {
  authenticated: boolean;
  /** False until the owner password secret has been set on the worker. */
  configured: boolean;
  /** Who is watching on this device. Null until somebody was chosen. */
  profile: string | null;
  /** Empty until somebody has signed in. */
  profiles: Profile[];
}

export const PROFILE_COLORS = ['slate', 'sea', 'moss', 'sand', 'clay', 'rose', 'plum', 'ash'] as const;
export type ProfileColor = (typeof PROFILE_COLORS)[number];
/** Room for a family and their friends. The main profile counts too. */
export const MAX_PROFILES = 30;

/** Somebody who watches. Each has their own lists, positions, history and preferences. */
export interface Profile {
  id: string;
  name: string;
  color: ProfileColor;
  /** Address of their picture. Without one, the first letter of the name stands on the colour. */
  picture: string | null;
  /** The one profile that may change the keys, add-ons and filters everybody uses. */
  main: boolean;
}

export interface Recommendations {
  forYou: MediaCard[];
  /** Rows that each start from one title that was watched. */
  because: { type: MediaType; id: number; title: string; cards: MediaCard[] }[];
}

/* ---------- Preferences ---------- */

/** How subtitles look in the player. Sizes and distances are relative, so they fit every screen. */
export interface SubtitleStyle {
  font: (typeof SUBTITLE_FONTS)[number];
  /** Percent of the usual size. */
  size: number;
  bold: boolean;
  color: string;
  /** Percent. */
  opacity: number;
  background: string;
  backgroundOpacity: number;
  outline: boolean;
  outlineColor: string;
  shadow: boolean;
  /** Distance from the bottom, in percent of the height. */
  offset: number;
}
export const SUBTITLE_FONTS = ['default', 'system', 'serif', 'rounded', 'mono'] as const;
export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  font: 'default', size: 100, bold: false, color: '#ffffff', opacity: 100, background: '#000000', backgroundOpacity: 0, outline: true, outlineColor: '#000000', shadow: false, offset: 6,
};

export interface Preferences {
  language: string;
  region: string;
  includeAdult: boolean;
  reduceMotion: boolean;
  cardSize: 'compact' | 'comfortable' | 'large';
  autoplayNext: boolean;
  autoSelectSource: boolean;
  resumePlayback: boolean;
  seekStep: 5 | 10 | 15 | 30;
  /** The sound to start with, and the sources to list first. Null takes whatever each file brings. */
  audioLanguage: string | null;
  subtitleLanguage: string;
  subtitleStyle: SubtitleStyle;
}

export const DEFAULT_PREFERENCES: Preferences = {
  language: 'en-US',
  region: 'US',
  includeAdult: false,
  reduceMotion: false,
  cardSize: 'comfortable',
  autoplayNext: true,
  autoSelectSource: false,
  resumePlayback: true,
  seekStep: 10,
  audioLanguage: 'en',
  subtitleLanguage: 'en',
  subtitleStyle: DEFAULT_SUBTITLE_STYLE,
};

export interface SettingsPayload {
  preferences: Preferences;
  tmdb: { configured: boolean; source: 'secret' | 'settings' | null };
  cacheClearedAt: number | null;
}

/* ---------- What can be skipped ---------- */

/** "preview" shows scenes of the next episode. */
export type SegmentKind = 'intro' | 'recap' | 'credits' | 'preview';
/** In seconds, and within the length of the file. */
export interface Segment { kind: SegmentKind; start: number; end: number }

/* ---------- Library ---------- */

export type LibraryList = 'watchlist' | 'favorites';

export interface LibraryItem {
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  rating: number | null;
  addedAt: number;
}

export interface ProgressEntry {
  season: number | null;
  episode: number | null;
  position: number;
  duration: number;
  completed: boolean;
  updatedAt: number;
}

export interface TitleState {
  watchlist: boolean;
  favorite: boolean;
  progress: ProgressEntry[];
  /** Where pressing Play should take you. */
  resume: (EpisodeKey & { position: number; duration: number }) | { position: number; duration: number } | null;
}

export interface ContinueItem {
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  position: number;
  duration: number;
  updatedAt: number;
}

export interface HistoryItem {
  entryId: number;
  id: number;
  type: MediaType;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  season: number | null;
  episode: number | null;
  episodeTitle: string | null;
  position: number;
  duration: number;
  completed: boolean;
  watchedAt: number;
}

export interface ProgressUpdate {
  type: MediaType;
  id: number;
  season?: number | null;
  episode?: number | null;
  position: number;
  duration: number;
}

/* ---------- Connections ---------- */

export type HealthState = 'ok' | 'degraded' | 'down' | 'unknown';

export interface ProviderHealth {
  state: HealthState;
  message: string | null;
  latencyMs: number | null;
  checkedAt: number | null;
}

/* ---------- Sources and playback ---------- */

export type Playability = 'playable' | 'uncertain' | 'unsupported';
/** Formats that some browsers play and others do not. Each browser says which of these it can. */
export const BROWSER_FORMATS = ['mkv', 'hevc', 'dolby', 'vision'] as const;
export type BrowserFormat = (typeof BROWSER_FORMATS)[number];
export type Delivery = 'hls' | 'progressive';

/**
 * Whether a source can start now. "cached" means a service already holds it,
 * "direct" that it is an ordinary link and needs no service.
 */
export type Availability = 'cached' | 'direct' | 'unknown' | 'uncached' | 'external';

/**
 * What choosing a source does: play it, ask a service to fetch it first, or
 * open another site. "none" means nothing connected here can open it.
 */
export type SourceAction = 'play' | 'prepare' | 'external' | 'none';

/** One result of a search. It says nothing about where the file lives. */
export interface Source {
  /** Opaque, encrypted and short-lived. Exchange it for a URL when playback starts. */
  ref: string;
  addonId: string;
  addonName: string;
  /** Other add-ons that found the same file. */
  alsoFrom: string[];
  title: string;
  fileName: string | null;
  resolution: number | null;
  quality: string | null;
  videoCodec: string | null;
  audio: string[];
  hdr: string[];
  languages: string[];
  /** As far as anyone says, it has no sound in the preferred or the original language. */
  otherLanguage: boolean;
  /** It has that sound next to a dub in another language, and may well start in the dub. */
  mixedSound: boolean;
  releaseGroup: string | null;
  sizeBytes: number | null;
  seeders: number | null;
  container: string | null;
  /** Lets the browser check codec support itself with canPlayType. */
  mimeType: string | null;
  variant: 'web' | 'original';
  playability: Playability;
  availability: Availability;
  action: SourceAction;
  /** The service that would open it. Null for direct links and other sites. */
  service: { id: string; name: string } | null;
  /** Only for action "external". */
  externalUrl: string | null;
  note: string | null;
  score: number;
  /** Written out by the owner's template, or by the add-on itself. */
  formatted: { title: string; body: string };
}

export interface AddonReport {
  addonId: string;
  name: string;
  /** "waiting" has not been asked yet. "skipped" will not be, for example because it has no shows. */
  status: 'waiting' | 'pending' | 'ok' | 'empty' | 'error' | 'timeout' | 'skipped';
  /** Streams it returned, before duplicates and filters. */
  count: number;
  latencyMs: number;
  message: string | null;
}

/**
 * Discovery answers with a series of these, one per line. Each replaces the one
 * before it, and the last has `done` set.
 */
export interface DiscoveryResult {
  done: boolean;
  /** The name of the configuration that was used. */
  config: string;
  sources: Source[];
  reports: AddonReport[];
  /** What each rule removed, in the order the rules ran. */
  removed: { reason: string; count: number }[];
  /** Merged into another source because they are the same file. */
  duplicates: number;
  warnings: string[];
  /** Set when add-ons number this episode differently from TMDB. */
  renumbered: EpisodeKey | null;
}

/** What the subtitle add-ons answered, and which of them had nothing. */
export interface SubtitleSearch {
  tracks: SubtitleTrack[];
  asked: { name: string; found: number; problem: string | null }[];
  /** False while others are still being asked. */
  done: boolean;
}

export interface SubtitleTrack {
  id: string;
  /** The language, in words. */
  label: string;
  /** The file or release it was made for, where that is known. */
  name: string | null;
  /** The add-on that found it. Null when it came with the film. */
  from: string | null;
  language: string | null;
  url: string;
}

export interface PlaybackSession {
  url: string;
  delivery: Delivery;
  mimeType: string | null;
  fileName: string | null;
  subtitles: SubtitleTrack[];
  /** Who turned the source into this URL. */
  openedBy: string;
}

export interface PreparedSource {
  service: { id: string; name: string };
  transferId: string | null;
}

/* ---------- Errors ---------- */

export type ErrorCode =
  | 'unauthenticated' | 'forbidden' | 'invalid_input' | 'not_found' | 'rate_limited'
  | 'not_configured' | 'provider_auth' | 'provider_error' | 'upstream_error'
  | 'upstream_timeout' | 'link_expired' | 'not_ready' | 'unsupported_media' | 'profile_changed' | 'internal';

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string };
}

export * from './engine';
export * from './format';
export * from './pattern';
export * from './room';
