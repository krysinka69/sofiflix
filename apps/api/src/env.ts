import type { Preferences } from '@sofiflix/shared';
import type { WatchRoom } from './rooms/watch-room';

export interface Env {
  DB: D1Database;
  CACHE: KVNamespace;
  API_LIMITER: RateLimit;
  RESOLVE_LIMITER: RateLimit;
  ROOMS: DurableObjectNamespace<WatchRoom>;

  // Secrets
  OWNER_PASSWORD?: string;
  ENCRYPTION_KEY?: string;
  TMDB_ACCESS_TOKEN?: string;

  // Plain configuration
  ALLOWED_ORIGINS?: string;
  /** Local development only: "true" accepts add-ons running on this computer. */
  ALLOW_LOCAL_ADDONS?: string;
  /** Local development only: points the TMDB client at the fixture server. */
  TMDB_API_BASE?: string;
}

export interface UserContext {
  /** Whose keys, add-ons and filters are used. */
  userId: string;
  /** Who is watching. Lists, positions, history and preferences belong to them. */
  profileId: string;
  preferences: Preferences;
  tmdbTokenEnc: string | null;
  cacheGeneration: number;
  cacheClearedAt: number | null;
}

export interface AppBindings {
  Bindings: Env;
  Variables: { user: UserContext; sessionHash: string };
}
