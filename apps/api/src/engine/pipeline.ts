import { createFormatter, type EngineConfig, type Formatted } from '@sofiflix/shared';
import { dedupe } from './dedupe';
import { contextOf, type Wanted } from './describe';
import { compileRules, type Removed } from './rules';
import type { Stream } from './stream';

/** However generous the limits, a longer list only makes the page slow. */
const MAX_STREAMS = 500;

export interface Processed { streams: (Stream & { formatted: Formatted; otherLanguage: boolean; mixedSound: boolean })[]; removed: { reason: string; count: number }[]; duplicates: number }

/**
 * Turns everything the add-ons returned into the list the owner sees:
 * offer filters → duplicates → points → file filters → sorting → limits → text.
 * Pure: no network, no storage, and the same input always gives the same list.
 */
export function createPipeline(config: EngineConfig, wanted: Wanted, audioLanguage: string | null = null): (streams: Stream[], showAll?: boolean) => Processed {
  const rules = compileRules(config, wanted.identity.type, audioLanguage && { wanted: audioLanguage, original: wanted.identity.originalLanguage });
  const format = createFormatter(config.format);
  return (streams, showAll = false) => {
    const removed: Removed = new Map();
    const offered = showAll ? streams : rules.offers(streams, removed);
    const unique = dedupe(config.dedupe.prefer === 'sorting' ? rules.sort(rules.score(offered)) : offered, config.dedupe);
    const scored = rules.score(unique.streams);
    const sorted = rules.sort(showAll ? scored : rules.files(scored, removed));
    const limited = (showAll ? sorted : rules.limit(sorted, removed)).slice(0, MAX_STREAMS);
    return {
      duplicates: unique.merged,
      removed: [...removed].map(([reason, count]) => ({ reason, count })),
      streams: limited.map((stream) => ({
        ...stream, ...rules.sound(stream), formatted: stream.addon.ownText && stream.text ? { title: stream.text.title || stream.addon.name, body: stream.text.body } : format(contextOf(stream, wanted, rules.matched(stream))),
      })),
    };
  };
}
