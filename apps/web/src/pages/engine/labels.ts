import { ATTRIBUTE_VALUES, languageName, UNKNOWN, type Attribute, type DedupeKey, type EnginePayload, type LimitKey, type SortKeyName, type SortRule } from '@sofiflix/shared';
import type { Option } from '@/components/ui/form';

/* How the engine's own words are shown to people. */

export const ATTRIBUTE_LABELS: Record<Attribute, string> = {
  resolution: 'Resolution', quality: 'Quality', videoCodec: 'Video codec', hdr: 'HDR format', audio: 'Audio format', channels: 'Audio channels', language: 'Language', releaseGroup: 'Release group',
  availability: 'Readiness', service: 'Service', addon: 'Add-on',
};

const AVAILABILITY: Record<string, string> = { cached: 'Ready in a service', direct: 'Direct link', unknown: 'Not known until opened', uncached: 'Has to be fetched first', external: 'On another site' };

/** Null for attributes without a fixed list, where the owner types the values. */
export function optionsFor(attribute: Attribute, { services, addons, active }: EnginePayload): Option<string>[] | null {
  if (attribute === 'releaseGroup') return null;
  if (attribute === 'service') return [...services.map(({ id, name }) => ({ value: id, label: name })), { value: UNKNOWN, label: 'No service' }];
  if (attribute === 'addon') return active.config.addons.map(({ id, name }) => ({ value: id, label: name ?? addons.find((addon) => addon.id === id)?.name ?? id }));
  if (attribute === 'availability') return ATTRIBUTE_VALUES.availability.map((value) => ({ value, label: AVAILABILITY[value]! }));
  const label = (value: string) => (attribute === 'language' ? (value === 'multi' ? 'Several languages' : languageName(value)) : value);
  const options = ATTRIBUTE_VALUES[attribute].map((value) => ({ value: value as string, label: label(value) }));
  if (attribute === 'language') options.sort((a, b) => Number(b.value === 'multi') - Number(a.value === 'multi') || a.label.localeCompare(b.label));
  return [...options, { value: UNKNOWN, label: 'Not in the name' }];
}

/** What the rule does as it is, and turned round. */
export const SORTS: Record<SortKeyName, [label: string, normal: string, reversed: string]> = {
  playable: ['Works here', 'Plays in this browser first', 'Plays in this browser last'],
  availability: ['Readiness', 'Ready to start first', 'Ready to start last'],
  score: ['Your points', 'Most points first', 'Fewest points first'],
  resolution: ['Resolution', 'Sharpest first', 'Least sharp first'],
  quality: ['Quality', 'Best origin first', 'Worst origin first'],
  language: ['Language', 'Preferred languages first', 'Preferred languages last'],
  hdr: ['HDR format', 'Richest first', 'Plain first'],
  videoCodec: ['Video codec', 'Most efficient first', 'Oldest first'],
  audio: ['Audio format', 'Best first', 'Simplest first'],
  channels: ['Audio channels', 'Most first', 'Fewest first'],
  size: ['File size', 'Largest first', 'Smallest first'],
  seeders: ['Seeders', 'Most first', 'Fewest first'],
  service: ['Service', 'In your order of services', 'Against your order'],
  addon: ['Add-on', 'In your order of add-ons', 'Against your order'],
  releaseGroup: ['Release group', 'Preferred groups first', 'Preferred groups last'],
  keyword: ['Words', 'Preferred words first', 'Preferred words last'],
  pattern: ['Patterns', 'Preferred patterns first', 'Preferred patterns last'],
  match: ['Title match', 'Closest title first', 'Closest title last'],
};
export const describeSort = ({ key, reverse }: SortRule) => SORTS[key][reverse ? 2 : 1];

export const DEDUPE: Record<DedupeKey, [label: string, help: string]> = {
  infoHash: ['Same torrent', 'The info hash and the file inside it are the same. Never wrong.'],
  fileName: ['Same file name', 'The names are the same once punctuation is ignored.'],
  release: ['Same release', 'Same title, resolution, quality, codec and release group, however the name is written.'],
  details: ['Same details', 'Everything known about the files is the same, including the size. Catches renamed copies, but can also merge two different files.'],
};

export const LIMITS: Record<LimitKey, string> = { total: 'In total', addon: 'From each add-on', service: 'From each service', resolution: 'For each resolution', quality: 'For each quality', releaseGroup: 'From each release group' };

export const TYPE_LABELS: Record<string, string> = { movie: 'Films', series: 'Shows', channel: 'Channels', tv: 'Live TV', anime: 'Anime' };
export const RESOURCE_LABELS: Record<string, string> = { stream: 'Streams', subtitles: 'Subtitles', catalog: 'Catalogues', meta: 'Details', addon_catalog: 'Add-on lists' };
/** Known names first, the rest as the add-on wrote them. */
export const named = (labels: Record<string, string>, values: readonly string[]) => [...new Set(values)].map((value) => labels[value] ?? value);

export const newId = () => crypto.randomUUID().slice(0, 13);
