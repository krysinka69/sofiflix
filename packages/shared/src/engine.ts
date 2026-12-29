import type { Availability, MediaType, ProviderHealth } from './index';

/*
 * The engine's configuration. It holds choices only. Keys and add-on links are
 * stored apart, encrypted, and this refers to them by id.
 */

/* ---------- What a file can be ---------- */

/** Every list runs from best to worst, which is the order used when nothing is preferred. */
export const ATTRIBUTE_VALUES = {
  resolution: ['2160p', '1440p', '1080p', '720p', '576p', '480p', '360p', '240p'],
  quality: ['Remux', 'Blu-ray', 'WEB-DL', 'WEBRip', 'WEB', 'HDTV', 'DVD', 'Screener', 'Telesync', 'CAM'],
  videoCodec: ['AV1', 'HEVC', 'VP9', 'H.264', 'MPEG-4', 'MPEG-2'],
  hdr: ['Dolby Vision', 'HDR10+', 'HDR10', 'HDR', 'HLG', 'SDR'],
  audio: ['Dolby Atmos', 'Dolby TrueHD', 'DTS:X', 'DTS-HD MA', 'DTS-HD', 'DTS', 'FLAC', 'Dolby Digital Plus', 'Dolby Digital', 'Opus', 'AAC', 'MP3'],
  channels: ['7.1', '6.1', '5.1', '2.0', '1.0'],
  language: ['multi', 'en', 'cs', 'sk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'hu', 'uk', 'ru', 'nl', 'sv', 'no', 'da', 'fi', 'el', 'ro', 'tr', 'ar', 'he', 'hi', 'ja', 'ko', 'zh', 'vi', 'th'],
  availability: ['cached', 'direct', 'unknown', 'uncached', 'external'],
} as const satisfies Record<string, readonly string[]>;

/** Stands for "the name does not say". */
export const UNKNOWN = 'Unknown';

/** What the file is. Judged after duplicates are merged. */
export const FILE_ATTRIBUTES = ['resolution', 'quality', 'videoCodec', 'hdr', 'audio', 'channels', 'language', 'releaseGroup'] as const;
/** Who offers it and how. Judged before, so nothing depends on an offer that was excluded. */
export const OFFER_ATTRIBUTES = ['availability', 'service', 'addon'] as const;
export const ATTRIBUTES = [...FILE_ATTRIBUTES, ...OFFER_ATTRIBUTES] as const;
export type Attribute = (typeof ATTRIBUTES)[number];

/* ---------- Filters ---------- */

export interface ListRule {
  /** Only streams with at least one of these stay. */
  require: string[];
  /** Streams with these are removed. */
  exclude: string[];
  /** In order. They only affect sorting. */
  prefer: string[];
  /** Streams with one of these stay, whatever the other filters say. */
  keep: string[];
}

export interface Range { min: number | null; max: number | null }

export const LIMIT_KEYS = ['total', 'addon', 'service', 'resolution', 'quality', 'releaseGroup'] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export interface FilterSettings {
  attributes: Record<Attribute, ListRule>;
  /** Whole words in the name or description. Upper and lower case are the same. */
  keywords: ListRule;
  /** Regular expressions, tested on the file name. */
  patterns: ListRule;
  /** Bytes. Streams of unknown size stay. */
  size: Record<MediaType, Range>;
  /** Only for torrents that still have to be fetched. */
  minSeeders: number | null;
  hideUnplayable: boolean;
  minScore: number | null;
  limits: Record<LimitKey, number | null>;
}

/* ---------- Sorting ---------- */

export const SORT_KEYS = [
  'playable', 'availability', 'score', 'resolution', 'quality', 'language', 'hdr', 'videoCodec', 'audio', 'channels', 'size', 'seeders', 'service', 'addon', 'releaseGroup', 'keyword', 'pattern', 'match',
] as const;
export type SortKeyName = (typeof SORT_KEYS)[number];
export interface SortRule { key: SortKeyName; reverse: boolean }

export interface ScoreRule {
  id: string;
  label: string;
  kind: 'attribute' | 'keyword' | 'pattern';
  /** Only for kind "attribute". */
  attribute: Attribute | null;
  value: string;
  points: number;
}

export interface SortSettings {
  rules: SortRule[];
  /** Null means the same as `rules`. */
  movie: SortRule[] | null;
  tv: SortRule[] | null;
  scores: ScoreRule[];
}

/* ---------- Duplicates ---------- */

export const DEDUPE_KEYS = ['infoHash', 'fileName', 'release', 'details'] as const;
export type DedupeKey = (typeof DEDUPE_KEYS)[number];

export interface DedupeSettings {
  enabled: boolean;
  /** Two streams are the same when any of these match. */
  by: DedupeKey[];
  /** How far sizes may differ, in percent. */
  sizeTolerance: number;
  keep: 'one' | 'per-service' | 'per-addon';
  /** What decides between copies that work equally well. */
  prefer: 'service' | 'addon' | 'sorting';
  /** Leaves out copies that must be fetched when another copy is ready. */
  dropUncached: boolean;
  /** Add-ons whose streams are never merged. */
  exempt: string[];
}

/* ---------- Formatting ---------- */

export interface FormatTemplate { id: string; name: string; title: string; body: string }
export interface FormatSettings {
  /** The id of a built-in or custom template. */
  template: string;
  custom: FormatTemplate[];
  /** Replaced in the finished text, in order. */
  replacements: { find: string; replace: string }[];
}

/* ---------- Services and add-ons ---------- */

export const SERVICE_IDS = ['premiumize', 'realdebrid', 'alldebrid', 'torbox'] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];
export interface ServiceEntry { id: ServiceId; enabled: boolean }

export const ADDON_RESOURCES = ['stream', 'subtitles'] as const;
export type AddonResource = (typeof ADDON_RESOURCES)[number];

export interface AddonEntry {
  /** Points at the stored link and manifest. */
  id: string;
  enabled: boolean;
  /** The owner's own name for it. Null means the add-on's. */
  name: string | null;
  timeoutMs: number | null;
  /** What to use it for. Null means everything it offers. */
  resources: AddonResource[] | null;
  types: MediaType[] | null;
  pin: 'top' | 'bottom' | null;
  /** Its streams skip filters and limits. */
  passthrough: boolean;
  /** Shows its own text instead of the formatter's. */
  ownText: boolean;
}

export interface DirectoryEntry { id: string; name: string; url: string; enabled: boolean }

export interface EngineConfig {
  version: 1;
  /** Position is priority. */
  services: ServiceEntry[];
  /** Position is priority. */
  addons: AddonEntry[];
  directories: DirectoryEntry[];
  /** For add-ons without a limit of their own. */
  timeoutMs: number;
  filters: FilterSettings;
  sorting: SortSettings;
  dedupe: DedupeSettings;
  format: FormatSettings;
}

/* ---------- Defaults ---------- */

export const emptyRule = (): ListRule => ({ require: [], exclude: [], prefer: [], keep: [] });
const rules = (...keys: SortKeyName[]): SortRule[] => keys.map((key) => ({ key, reverse: false }));

export const DEFAULT_DIRECTORIES: DirectoryEntry[] = [
  { id: 'stremio-community', name: 'Stremio community', url: 'https://api.strem.io/addonscollection.json', enabled: true },
  { id: 'stremio-official', name: 'Stremio official', url: 'https://v3-cinemeta.strem.io/addon_catalog/all/official.json', enabled: true },
];

export const DEFAULT_TIMEOUT = 15_000;
export const newAddonEntry = (id: string): AddonEntry =>
  ({ id, enabled: true, name: null, timeoutMs: null, resources: null, types: null, pin: null, passthrough: false, ownText: false });

export function defaultFilters(): FilterSettings {
  return {
    attributes: Object.fromEntries(ATTRIBUTES.map((key) => [key, emptyRule()])) as Record<Attribute, ListRule>,
    keywords: emptyRule(), patterns: emptyRule(),
    size: { movie: { min: null, max: null }, tv: { min: null, max: null } },
    minSeeders: null, hideUnplayable: false, minScore: null,
    limits: { total: 200, addon: null, service: null, resolution: null, quality: null, releaseGroup: null },
  };
}

export const defaultSorting = (): SortSettings =>
  ({ rules: rules('playable', 'availability', 'score', 'resolution', 'quality', 'language', 'match', 'addon', 'seeders', 'size'), movie: null, tv: null, scores: [] });

export const defaultDedupe = (): DedupeSettings =>
  ({ enabled: true, by: ['infoHash', 'fileName', 'release'], sizeTolerance: 5, keep: 'one', prefer: 'service', dropUncached: true, exempt: [] });

export const defaultConfig = (): EngineConfig => ({
  version: 1,
  services: SERVICE_IDS.map((id) => ({ id, enabled: true })),
  addons: [],
  directories: DEFAULT_DIRECTORIES.map((entry) => ({ ...entry })),
  timeoutMs: DEFAULT_TIMEOUT,
  filters: defaultFilters(), sorting: defaultSorting(), dedupe: defaultDedupe(),
  format: { template: 'nuvio', custom: [], replacements: [] },
});

/* ---------- What the browser is told ---------- */

export interface ServiceInfo {
  id: ServiceId;
  name: string;
  description: string;
  keyLabel: string;
  keyUrl: string;
  /** False when the service has no way to ask what it holds. */
  checksCache: boolean;
  connected: boolean;
  health: ProviderHealth;
}

export interface ServiceAccount {
  username: string | null;
  plan: string | null;
  premiumUntil: number | null;
  /** Share of the fair-use allowance already used, 0 to 1. */
  used: number | null;
}

export interface AddonOption {
  key: string;
  label: string;
  type: 'text' | 'number' | 'password' | 'checkbox' | 'select';
  options: string[];
  required: boolean;
  default: string | null;
}

/** An add-on as its manifest describes it. */
export interface AddonManifest {
  manifestId: string;
  name: string;
  version: string | null;
  description: string | null;
  host: string;
  resources: { name: string; types: string[] | null; idPrefixes: string[] | null }[];
  types: string[];
  catalogs: { type: string; name: string }[];
  idPrefixes: string[] | null;
  /** Settings the add-on lets Sofiflix show itself. */
  options: AddonOption[];
  configurable: boolean;
  configurationRequired: boolean;
  p2p: boolean;
  adult: boolean;
}

export interface AddonInfo extends AddonManifest {
  id: string;
  /** Its link holds personal settings, so exports leave it out. */
  personalLink: boolean;
  health: ProviderHealth;
}

export interface ConfigSummary { id: string; name: string; active: boolean; updatedAt: number }
export interface ConfigVersion { id: number; reason: string; createdAt: number; addons: number }

export interface EnginePayload {
  configs: ConfigSummary[];
  active: ConfigSummary & { config: EngineConfig };
  services: ServiceInfo[];
  /** Every add-on the active configuration uses. */
  addons: AddonInfo[];
}

/** What installing would add, shown before the owner agrees to it. */
export interface AddonPreview {
  manifest: AddonManifest;
  /** Why it cannot be added, or null when it can. */
  problem: string | null;
  /** It has to be set up on its own page first. */
  setupUrl: string | null;
  warnings: string[];
  installed: boolean;
  /** Current answers to `manifest.options`. Passwords come back empty. */
  values: Record<string, string>;
}

export interface MarketplaceEntry extends Pick<AddonManifest, 'manifestId' | 'name' | 'version' | 'description' | 'host' | 'types' | 'configurable' | 'configurationRequired' | 'p2p' | 'adult'> {
  link: string;
  directory: string;
  resources: string[];
}

export interface MarketplacePayload {
  entries: MarketplaceEntry[];
  directories: { id: string; name: string; count: number; error: string | null; fetchedAt: number | null }[];
}

export interface TransferState {
  status: 'running' | 'finished' | 'failed';
  /** 0 to 1. */
  progress: number | null;
  message: string | null;
}

/** An exported configuration. Links with personal settings and all keys are left out. */
export interface EngineExport {
  app: 'nuvio';
  kind: 'engine-config';
  exportedAt: string;
  name: string;
  config: EngineConfig;
  addons: { id: string; name: string; manifestId: string; host: string; link: string | null }[];
}

export interface ImportResult { payload: EnginePayload; missing: { name: string; host: string; reason: string }[] }

/** Groups availability the way people think about it. */
export const isReady = (availability: Availability) => availability === 'cached' || availability === 'direct';
