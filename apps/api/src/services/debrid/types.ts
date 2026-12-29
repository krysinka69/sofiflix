import type { EpisodeKey, HealthState, MediaType, ServiceAccount, ServiceId, TransferState } from '@sofiflix/shared';
import type { PlaybackTarget, TorrentLocation } from '../../addons/types';

/*
 * A debrid service holds torrents and serves their files over https. To the
 * engine all services look the same, and none of them ever searches.
 */

export interface CacheState {
  cached: boolean;
  /** A version for browsers exists. */
  converted: boolean;
  fileName: string | null;
  sizeBytes: number | null;
}

/** Enough to pick the right file out of a torrent. */
export interface WantedFile {
  type: MediaType;
  titles: string[];
  year: number | null;
  /** Every numbering the file may use: TMDB's, and IMDb's if it differs. Empty for films. */
  episodes: EpisodeKey[];
}

export interface DebridService {
  account(signal: AbortSignal): Promise<ServiceAccount & { state: HealthState; message: string | null }>;
  /** In the same order as `hashes`. Null when the service has no way to ask. */
  check: ((hashes: string[], signal: AbortSignal) => Promise<CacheState[]>) | null;
  /** Throws "not_ready" when the service does not hold the torrent. Leaves nothing behind in the account then. */
  open(torrent: TorrentLocation, wanted: WantedFile, signal: AbortSignal): Promise<PlaybackTarget>;
  /** Asks the service to fetch something it does not hold yet. */
  prepare(torrent: TorrentLocation, title: string, wanted: WantedFile, signal: AbortSignal): Promise<{ transferId: string | null }>;
  transfer(id: string, signal: AbortSignal): Promise<TransferState>;
}

export interface ServiceDefinition {
  id: ServiceId;
  name: string;
  shortName: string;
  description: string;
  keyLabel: string;
  keyUrl: string;
  /** Checks a key with the service and returns what to store. */
  connect(key: string): Promise<string>;
  create(credential: string): DebridService;
  checksCache: boolean;
}
