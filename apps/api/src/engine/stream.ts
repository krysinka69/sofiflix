import { ATTRIBUTE_VALUES, UNKNOWN, type AddonEntry, type Attribute, type Availability, type ServiceId, type SourceAction } from '@sofiflix/shared';
import type { Candidate } from '../addons/types';
import { resolutionLabel } from '../lib/release';

/** A stream once it is known who found it, who would open it, and what choosing it does. */
export interface Stream extends Omit<Candidate, 'availability'> {
  addon: Pick<AddonEntry, 'id' | 'pin' | 'passthrough' | 'ownText'> & { name: string; position: number };
  /** Other add-ons that had the same file. */
  alsoFrom: string[];
  availability: Availability;
  action: SourceAction;
  /** The service that would open it. */
  service: { id: ServiceId; name: string; shortName: string; position: number } | null;
  score: number;
}

const some = (values: readonly (string | null)[]): string[] => {
  const known = values.filter((value): value is string => !!value);
  return known.length ? known : [UNKNOWN];
};

/** What a stream counts as, in the words used by filters and sorting. "Unknown" when nothing says. */
export function valuesOf(stream: Stream, attribute: Attribute): string[] {
  switch (attribute) {
    case 'resolution': return some([resolutionLabel(stream.resolution)]);
    case 'quality': return some([stream.quality]);
    case 'videoCodec': return some([stream.videoCodec]);
    case 'hdr': return some(stream.hdr);
    case 'audio': return some(stream.audio);
    case 'channels': return some(stream.channels);
    case 'language': return some(stream.languages);
    case 'releaseGroup': return some([stream.releaseGroup]);
    case 'availability': return [stream.availability];
    case 'service': return some([stream.service?.id ?? null]);
    case 'addon': return [stream.addon.id];
  }
}

const RANKS = Object.fromEntries(Object.entries(ATTRIBUTE_VALUES).map(([key, values]) => [key, new Map(values.map((value, index) => [value.toLowerCase(), index]))])) as Record<string, Map<string, number>>;
// An unknown origin is likelier to be a normal copy than one filmed in a cinema.
RANKS['quality']!.set(UNKNOWN.toLowerCase(), ATTRIBUTE_VALUES.quality.indexOf('Screener') - 0.5);
// Both can start right away. No language is better than another until one is preferred.
RANKS['availability'] = new Map([['cached', 0], ['direct', 0], ['unknown', 1], ['external', 2], ['uncached', 3]]);
RANKS['language'] = new Map();

/** Lower is better. Without a preference, the usual order from best to worst. */
export const naturalRank = (attribute: Attribute, value: string): number => {
  const ranks = RANKS[attribute];
  return ranks?.size ? ranks.get(value.toLowerCase()) ?? 50 : 0;
};

/** Lower case words with single spaces, and one at each end, so whole words can be found with `includes`. */
export const plainWords = (text: string): string =>
  ` ${text.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/['’]/g, '').replace(/[^\p{L}\p{N}+]+/gu, ' ').trim()} `;
