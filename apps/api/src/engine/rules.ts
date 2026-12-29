import {
  ATTRIBUTES, compilePattern, FILE_ATTRIBUTES, OFFER_ATTRIBUTES, testPattern, type Attribute, type EngineConfig, type LimitKey, type ListRule, type MediaType, type ScoreRule, type SortKeyName, type SortRule,
} from '@sofiflix/shared';
import { naturalRank, plainWords, valuesOf, type Stream } from './stream';

/*
 * Filters, points, sorting and limits. Everything is prepared once per search,
 * because the same rules run again each time an add-on answers.
 */
const LABELS: Record<Attribute, string> = {
  resolution: 'Resolution', quality: 'Quality', videoCodec: 'Video codec', hdr: 'HDR format', audio: 'Audio format', channels: 'Audio channels', language: 'Language', releaseGroup: 'Release group',
  availability: 'Readiness', service: 'Service', addon: 'Add-on',
};
const LIMIT_LABELS: Record<LimitKey, string> = { total: 'Limit in total', addon: 'Limit per add-on', service: 'Limit per service', resolution: 'Limit per resolution', quality: 'Limit per quality', releaseGroup: 'Limit per release group' };

/** Counts what each rule removed, for the owner to see. */
export type Removed = Map<string, number>;
type Test = (stream: Stream) => string | null;
type Matcher = (stream: Stream) => boolean;

const lower = (values: string[]) => new Set(values.map((value) => value.toLowerCase()));
const has = (stream: Stream, attribute: Attribute, wanted: Set<string>) => valuesOf(stream, attribute).some((value) => wanted.has(value.toLowerCase()));

/** Remembers the answer per file, since names repeat across services and updates. */
function remembered(test: (text: string) => boolean, textOf: (stream: Stream) => string): Matcher {
  const known = new Map<string, boolean>();
  return (stream) => {
    const text = textOf(stream);
    let answer = known.get(text);
    if (answer === undefined) known.set(text, answer = test(text));
    return answer;
  };
}
const words = new WeakMap<object, string>();
const wordsOf = (stream: Stream): string => {
  // Copies of a stream share the file, but not the object. The location stays the same one.
  let text = words.get(stream.location);
  if (text === undefined) words.set(stream.location, text = plainWords([stream.fileName, stream.title, stream.text?.title, stream.text?.body].filter(Boolean).join(' \n ')));
  return text;
};
const keyword = (value: string): Matcher => {
  const wanted = plainWords(value);
  return wanted.trim() ? remembered((text) => text.includes(wanted), wordsOf) : () => false;
};
const pattern = (value: string): Matcher => {
  const compiled = compilePattern(value);
  return 'regex' in compiled ? remembered((text) => testPattern(compiled.regex, text), (stream) => stream.fileName ?? stream.title) : () => false;
};

interface Compiled { require: Matcher[]; exclude: Matcher[]; prefer: Matcher[]; keep: Matcher[] }
const compile = (rule: ListRule, one: (value: string) => Matcher): Compiled =>
  ({ require: rule.require.map(one), exclude: rule.exclude.map(one), prefer: rule.prefer.map(one), keep: rule.keep.map(one) });

export interface Rules {
  /** Judges the offer: whether it is ready, and from whom. Runs before duplicates are merged. */
  offers(streams: Stream[], removed: Removed): Stream[];
  score(streams: Stream[]): Stream[];
  /** Judges the file. Runs after duplicates are merged. */
  files(streams: Stream[], removed: Removed): Stream[];
  sort(streams: Stream[]): Stream[];
  limit(streams: Stream[], removed: Removed): Stream[];
  /** Whether its sound is in neither the wanted nor the original language, or in one of them next to others. */
  sound(stream: Stream): { otherLanguage: boolean; mixedSound: boolean };
  /** The preferred word and pattern a stream has, for templates. */
  matched(stream: Stream): { keyword: string | null; pattern: string | null };
}

/** The sound the owner wants to hear, and the one the title was made in. */
export interface Sound { wanted: string; original: string }

/** From best to worst. A mixed file has the sound as well, but often starts in a dub, and its other tracks may not play here. */
const HEARD = ['wanted', 'wanted-mixed', 'original', 'original-mixed', 'other'] as const;

/**
 * A release that names no language has the original sound. "MULTi" and "DUAL" stand for the original and a dub
 * in the language of whoever made the file, often French or Portuguese, and seldom say which.
 */
function soundOf({ languages, fileName }: Stream, { wanted, original }: Sound): (typeof HEARD)[number] {
  const several = languages.includes('multi');
  const named = languages.filter((language) => language !== 'multi');
  const foreign = named.some((language) => language !== wanted && language !== original);
  if (wanted === original) {
    if (several) return 'wanted-mixed';
    if (named.length && !named.includes(wanted)) return 'other';
    return foreign ? 'wanted-mixed' : 'wanted';
  }
  if (named.includes(wanted)) return foreign ? 'wanted-mixed' : 'wanted';
  // Spelled out like this, as anime releases do, it is the original and English.
  if (several && !foreign && wanted === 'en' && /\b(dual|multi)[ ._-]?audio\b/i.test(fileName ?? '')) return 'wanted-mixed';
  if (several || (foreign && named.includes(original))) return 'original-mixed';
  return foreign ? 'other' : 'original';
}

export function compileRules({ filters, sorting }: EngineConfig, type: MediaType, sound: Sound | '' | null = null): Rules {
  const keywords = compile(filters.keywords, keyword);
  const patterns = compile(filters.patterns, pattern);
  const keep: Matcher[] = [
    ...ATTRIBUTES.filter((key) => filters.attributes[key].keep.length).map((key): Matcher => { const wanted = lower(filters.attributes[key].keep); return (stream) => has(stream, key, wanted); }),
    ...keywords.keep, ...patterns.keep,
  ];

  const attributeTests = (attributes: readonly Attribute[]): Test[] => attributes.flatMap((key) => {
    const { exclude, require } = filters.attributes[key];
    const [unwanted, wanted] = [lower(exclude), lower(require)];
    const reason = LABELS[key];
    return [
      ...(unwanted.size ? [(stream: Stream) => {
        const values = valuesOf(stream, key).map((value) => value.toLowerCase());
        // A file with an unwanted language is still fine if it also has another one.
        return (key === 'language' ? values.every((value) => unwanted.has(value)) : values.some((value) => unwanted.has(value))) ? reason : null;
      }] : []),
      ...(wanted.size ? [(stream: Stream) => (has(stream, key, wanted) ? null : reason)] : []),
    ];
  });

  const size = filters.size[type];
  const offerTests = attributeTests(OFFER_ATTRIBUTES);
  /** A link to a streaming site is not a file: it has no resolution or size to judge, only words. */
  const isLink = (stream: Stream) => stream.action === 'external';
  const fileTests: Test[] = [
    ...(keywords.exclude.length ? [(stream: Stream) => (keywords.exclude.some((test) => test(stream)) ? 'Excluded words' : null)] : []),
    ...(patterns.exclude.length ? [(stream: Stream) => (patterns.exclude.some((test) => test(stream)) ? 'Excluded patterns' : null)] : []),
    ...[
      ...(filters.hideUnplayable ? [(stream: Stream) => (stream.playability === 'unsupported' || stream.action === 'none' ? 'Cannot play here' : null)] : []),
      ...attributeTests(FILE_ATTRIBUTES),
      ...(keywords.require.length ? [(stream: Stream) => (keywords.require.some((test) => test(stream)) ? null : 'Required words')] : []),
      ...(patterns.require.length ? [(stream: Stream) => (patterns.require.some((test) => test(stream)) ? null : 'Required patterns')] : []),
      ...(size.min !== null || size.max !== null ? [({ sizeBytes }: Stream) => (sizeBytes !== null && (sizeBytes < (size.min ?? 0) || sizeBytes > (size.max ?? Infinity)) ? 'Size' : null)] : []),
      ...(filters.minSeeders !== null ? [({ action, seeders }: Stream) => (action === 'prepare' && seeders !== null && seeders < filters.minSeeders! ? 'Seeders' : null)] : []),
      ...(filters.minScore !== null ? [({ score }: Stream) => (score < filters.minScore! ? 'Points' : null)] : []),
    ].map((test: Test): Test => (stream) => (isLink(stream) ? null : test(stream))),
  ];

  const run = (streams: Stream[], tests: Test[], removed: Removed) => (tests.length ? streams.filter((stream) => {
    let reason: string | null = null;
    for (const test of tests) if ((reason = test(stream))) break;
    if (!reason || stream.addon.passthrough || keep.some((test) => test(stream))) return true;
    removed.set(reason, (removed.get(reason) ?? 0) + 1);
    return false;
  }) : streams);

  const scoreTests = sorting.scores.map((rule: ScoreRule): { test: Matcher; points: number } => {
    if (rule.kind === 'keyword') return { test: keyword(rule.value), points: rule.points };
    if (rule.kind === 'pattern') return { test: pattern(rule.value), points: rule.points };
    const wanted = lower([rule.value]);
    return { test: (stream) => has(stream, rule.attribute!, wanted), points: rule.points };
  });
  const score = (stream: Stream) => scoreTests.reduce((sum, { test, points }) => (test(stream) ? sum + points : sum), 0);

  const compare = compileSort(sorting[type] ?? sorting.rules, filters.attributes, keywords.prefer, patterns.prefer, sound || null);
  const first = (tests: Matcher[], names: string[], stream: Stream) => { const index = tests.findIndex((test) => test(stream)); return index === -1 ? null : names[index]!; };

  return {
    offers: (streams, removed) => run(streams, offerTests, removed),
    score: (streams) => (scoreTests.length ? streams.map((stream) => ({ ...stream, score: score(stream) })) : streams),
    files: (streams, removed) => run(streams, fileTests, removed),
    sort: compare,
    limit(streams, removed) {
      const limits = (Object.entries(filters.limits) as [LimitKey, number | null][]).filter((entry): entry is [LimitKey, number] => entry[1] !== null);
      if (!limits.length) return streams;
      const counts = new Map<string, number>();
      const groups = (stream: Stream) => limits.flatMap(([key, max]) => {
        const value = key === 'total' ? '' : valuesOf(stream, key)[0]!;
        // Without a group there is nothing that repeats.
        return key === 'releaseGroup' && !stream.releaseGroup ? [] : [{ key, id: `${key}:${value}`, max }];
      });
      return streams.filter((stream) => {
        if (stream.addon.passthrough || isLink(stream)) return true;
        const own = groups(stream);
        const full = own.find(({ id, max }) => (counts.get(id) ?? 0) >= max);
        if (full) {
          removed.set(LIMIT_LABELS[full.key], (removed.get(LIMIT_LABELS[full.key]) ?? 0) + 1);
          return false;
        }
        for (const { id } of own) counts.set(id, (counts.get(id) ?? 0) + 1);
        return true;
      });
    },
    sound(stream) {
      const heard = sound && !isLink(stream) ? soundOf(stream, sound) : null;
      return { otherLanguage: heard === 'other', mixedSound: heard === 'wanted-mixed' || heard === 'original-mixed' };
    },
    matched: (stream) => ({ keyword: first(keywords.prefer, filters.keywords.prefer, stream), pattern: first(patterns.prefer, filters.patterns.prefer, stream) }),
  };
}

/** What works comes first, however sharp the rest is. */
export const usefulness = ({ action, playability }: Stream): number => {
  if (action === 'none' || playability === 'unsupported') return 4;
  if (action === 'prepare') return 3;
  if (action === 'external') return 2;
  return playability === 'playable' ? 0 : 1;
};

type Rank = (stream: Stream) => number;

function compileSort(rules: SortRule[], attributes: EngineConfig['filters']['attributes'], keywords: Matcher[], patterns: Matcher[], sound: Sound | null): (streams: Stream[]) => Stream[] {
  /**
   * Comes before the owner's own rules. Files that can start now go by what is heard. After them come those that
   * must be fetched first, then other languages, and at the very end what does not play.
   */
  const spoken: Rank = (stream) => {
    if (!sound) return 0;
    const useful = usefulness(stream);
    if (useful === 4) return 7;
    const heard = stream.action === 'external' ? 'original' : soundOf(stream, sound);
    if (heard === 'other') return 6;
    if (useful < 2) return HEARD.indexOf(heard);
    return heard.endsWith('mixed') ? 5 : 4;
  };
  const position = (tests: Matcher[]): Rank => (stream) => { const index = tests.findIndex((test) => test(stream)); return index === -1 ? tests.length : index; };
  /** Preferred values come first, in the owner's order, and the others after them in the usual one. */
  const byAttribute = (key: Attribute, otherwise?: Rank): Rank => {
    const preferred = new Map(attributes[key].prefer.map((value, index) => [value.toLowerCase(), index]));
    return (stream) => Math.min(...valuesOf(stream, key).map((value) => preferred.get(value.toLowerCase()) ?? preferred.size + (otherwise ? otherwise(stream) : naturalRank(key, value))));
  };
  // Unknown sizes and seeders come last, whichever way the rule runs.
  const amount = (read: (stream: Stream) => number | null): Rank => (stream) => { const value = read(stream); return value === null ? NaN : -value; };
  const RANK: Record<SortKeyName, () => Rank> = {
    playable: () => usefulness,
    availability: () => byAttribute('availability'), resolution: () => byAttribute('resolution'), quality: () => byAttribute('quality'), language: () => byAttribute('language'), hdr: () => byAttribute('hdr'),
    videoCodec: () => byAttribute('videoCodec'), audio: () => byAttribute('audio'), channels: () => byAttribute('channels'), releaseGroup: () => byAttribute('releaseGroup', () => 0),
    service: () => byAttribute('service', (stream) => stream.service?.position ?? 50), addon: () => byAttribute('addon', (stream) => stream.addon.position),
    score: () => (stream) => -stream.score, match: () => (stream) => -stream.matchScore, size: () => amount((stream) => stream.sizeBytes), seeders: () => amount((stream) => stream.seeders),
    keyword: () => position(keywords), pattern: () => position(patterns),
  };
  const ranks = [{ rank: spoken, sign: 1 }, ...rules.map(({ key, reverse }) => ({ rank: RANK[key](), sign: reverse ? -1 : 1 }))];
  const pinned = { top: -1, bottom: 1 };

  return (streams) => streams
    .map((stream, index) => ({ stream, index, keys: ranks.map(({ rank, sign }) => { const value = rank(stream); return Number.isNaN(value) ? Infinity : value * sign; }), pin: stream.addon.pin ? pinned[stream.addon.pin] : 0 }))
    .sort((a, b) => {
      if (a.pin !== b.pin) return a.pin - b.pin;
      for (let i = 0; i < a.keys.length; i++) if (a.keys[i] !== b.keys[i]) return a.keys[i]! - b.keys[i]!;
      return a.stream.addon.position - b.stream.addon.position || a.index - b.index;
    })
    .map(({ stream }) => stream);
}
