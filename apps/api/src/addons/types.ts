import type { AddonResource, Availability, Delivery, EpisodeKey, MediaType, Playability, SubtitleTrack } from '@sofiflix/shared';
import type { Plays } from '../lib/playability';
import type { TitleIdentity } from '../services/tmdb/service';

/*
 * What an add-on is asked, and what it answers. Finding streams ends here:
 * opening a torrent is the job of ../services, and playing it the browser's.
 */

export interface DiscoveryRequest {
  identity: TitleIdentity;
  /** TMDB's numbering. Null for films. */
  season: number | null;
  episode: number | null;
  /**
   * The numbering used with IMDb and TVDB ids, which sometimes splits seasons
   * differently from TMDB. Looked up once per search, on first use.
   */
  imdbNumbering(): Promise<EpisodeKey | null>;
  plays: Plays;
}

export interface TorrentLocation {
  kind: 'torrent';
  infoHash: string;
  /** Position inside the torrent. Services do not keep that order, so it only helps to spot duplicates. */
  fileIndex: number | null;
  fileName: string | null;
  trackers: string[];
}

/** Where a stream is. Encrypted before it leaves the server. */
export type SourceLocation =
  /** The add-on that found it also opens it. `locator` is anything it needs for that. */
  | { kind: 'own'; locator: string }
  | TorrentLocation
  /** A page on another site. */
  | { kind: 'external'; url: string };

/** One stream, in the form every add-on's answer is brought into. */
export interface Candidate {
  location: SourceLocation;
  title: string;
  fileName: string | null;
  sizeBytes: number | null;
  resolution: number | null;
  quality: string | null;
  videoCodec: string | null;
  audio: string[];
  channels: string[];
  hdr: string[];
  languages: string[];
  releaseGroup: string | null;
  editions: string[];
  container: string | null;
  mimeType: string | null;
  seeders: number | null;
  /** "web" is a version prepared for browsers; "original" is the file as stored. */
  variant: 'web' | 'original';
  playability: Playability;
  /** False when Sofiflix cannot even get at the file. One the browser cannot play may still be opened elsewhere. */
  openable: boolean;
  /** Only when the add-on itself knows. Torrents are checked with the services instead. */
  availability: Extract<Availability, 'cached' | 'direct' | 'uncached'> | null;
  note: string | null;
  /** How sure the add-on is that this is the right title, 0 and up. */
  matchScore: number;
  /** The add-on's own wording, for owners who prefer it. */
  text: { title: string; body: string } | null;
}

/** What is left when nothing is known. */
export const BLANK: Omit<Candidate, 'location' | 'title'> = {
  fileName: null, sizeBytes: null, resolution: null, quality: null, videoCodec: null, audio: [], channels: [], hdr: [], languages: [], releaseGroup: null, editions: [],
  container: null, mimeType: null, seeders: null, variant: 'original', playability: 'uncertain', openable: true, availability: null, note: null, matchScore: 1, text: null,
};

/** Thrown when an add-on cannot be asked about this title. Shown as "skipped", not as a failure. */
export class NotAsked extends Error {}

/** Where a subtitle file is. `url` is for files another service pointed to. */
export interface SubtitleFile extends Omit<SubtitleTrack, 'url' | 'name' | 'from'> {
  name?: string | null;
  source: { kind: 'own'; locator: string } | { kind: 'url'; url: string };
}

/** A media address the browser may load. Never an API address and never a download page. */
export interface PlaybackTarget {
  url: string;
  delivery: Delivery;
  mimeType: string | null;
  fileName: string | null;
  subtitles: SubtitleFile[];
}

/** One installed add-on, ready to be asked. */
export interface AddonSource {
  /** What it offers for this type. The engine asks for nothing else. */
  offers(resource: AddonResource, type: MediaType): boolean;
  streams(request: DiscoveryRequest, signal: AbortSignal): Promise<Candidate[]>;
  subtitles?(request: DiscoveryRequest, file: { name: string | null; size: number | null }, signal: AbortSignal): Promise<SubtitleFile[]>;
  /** Called when playback starts, so links are always fresh. */
  open(locator: string, signal: AbortSignal): Promise<PlaybackTarget>;
  /** The raw text of a subtitle file listed by `open`. */
  subtitleText?(locator: string, signal: AbortSignal): Promise<string>;
}
