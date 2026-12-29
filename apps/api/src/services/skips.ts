import type { EpisodeKey, MediaType, Segment, SegmentKind } from '@sofiflix/shared';
import { z } from 'zod';
import type { DiscoveryRequest } from '../addons/types';
import { AppError } from '../lib/errors';
import { fetchWithTimeout, readJson } from '../lib/http';
import { logError } from '../lib/log';

/*
 * Where intros, recaps and credits are, from two open databases that viewers fill in.
 * Neither needs a key, and both are told nothing but the title.
 *
 * TheIntroDB knows how long the file was that the times were taken from, so its
 * times fit the file that is playing. IntroDB fills in what is missing there.
 * https://theintrodb.org/openapi.yaml · https://introdb.app/docs
 */
const THE_INTRO_DB = 'https://api.theintrodb.org/v4/media';
const INTRO_DB = 'https://api.introdb.app/segments';
const HOUR = 3600;
/** Raise it when `Found` changes. */
const SHAPE = 1;

/** Not yet compared with the file. No start means from the beginning, no end means to the very end. */
interface Stretch { start: number | null; end: number | null }
type Stretches = Partial<Record<SegmentKind, Stretch[]>>;
/** `length` is that of the file the times come from, where it is known. */
export interface Found { matched: Stretches & { length: number | null }; general: Stretches }

const milliseconds = z.array(z.object({ start_ms: z.number().nullish(), end_ms: z.number().nullish() })).nullish()
  .transform((list) => (list ?? []).map(({ start_ms: start, end_ms: end }): Stretch => ({ start: start == null ? null : start / 1000, end: end == null ? null : end / 1000 })));
const theIntroDbReply = z.object({ group_duration_ms: z.number().nullish(), intro: milliseconds, recap: milliseconds, credits: milliseconds, preview: milliseconds });

const seconds = z.object({ start_sec: z.number().nullish(), end_sec: z.number().nullish() }).nullish()
  .transform((one): Stretch[] => (one ? [{ start: one.start_sec ?? null, end: one.end_sec ?? null }] : []));
const introDbReply = z.object({ intro: seconds, recap: seconds, outro: seconds, post_credits: seconds });

async function ask<S extends z.ZodType>(url: string, query: Record<string, string | number>, label: string, schema: S): Promise<z.output<S> | null> {
  const address = new URL(url);
  for (const [key, value] of Object.entries(query)) address.searchParams.set(key, String(value));
  const response = await fetchWithTimeout(address, label, { timeoutMs: 5000, headers: { accept: 'application/json' }, redirect: 'manual' });
  if (response.ok) return readJson(response, label, schema, 200_000);
  await response.body?.cancel();
  // Nobody has added this title yet.
  if (response.status === 404) return null;
  throw new AppError('upstream_error', `${label} answered with an error (${response.status}).`);
}

const place = (key: EpisodeKey | null): Record<string, number> => (key ? { season: key.season, episode: key.episode } : {});

async function askTheIntroDb({ identity, season, episode }: DiscoveryRequest, length: number): Promise<Found['matched']> {
  const own = season !== null && episode !== null ? { season, episode } : null;
  const reply = await ask(THE_INTRO_DB, { tmdb_id: identity.tmdbId, ...place(own), duration_ms: length * 1000, details: 'true' }, 'TheIntroDB', theIntroDbReply);
  if (!reply) return { length: null };
  const { group_duration_ms: group, ...kinds } = reply;
  return { ...kinds, length: group ? group / 1000 : null };
}

async function askIntroDb({ identity, imdbNumbering }: DiscoveryRequest): Promise<Stretches> {
  if (!identity.imdbId) return {};
  const key = await imdbNumbering();
  const reply = await ask(INTRO_DB, { imdb_id: identity.imdbId, ...(key ? place(key) : { is_movie: 'true' }) }, 'IntroDB', introDbReply);
  if (!reply) return {};
  const [scene] = reply.post_credits;
  // The credits must not hide the scene that follows them.
  const credits = reply.outro.map(({ start, end }) => ({ start, end: scene?.start && start !== null && scene.start > start && (end === null || scene.start < end) ? scene.start : end }));
  return { intro: reply.intro, recap: reply.recap, credits };
}

/** An intro shorter than this is over before anybody finds the button. */
const SHORTEST = 5;
/** The credits come in the last part, everything that opens an episode in the first. */
const LATE = 0.7;
const EARLY = 0.6;
/** Files of the same version differ by this much, for example by the trailers at the end. */
const SAME_VERSION = 300;

/** Keeps the times that make sense for a file of this length. A longer or shorter cut has its credits somewhere else. */
export function fit(type: MediaType, length: number, { matched, general }: Found): Segment[] {
  const kinds: SegmentKind[] = type === 'movie' ? ['credits', 'preview'] : ['recap', 'intro', 'credits', 'preview'];
  const sensible = (from: Stretches, kind: SegmentKind): Segment[] => (from[kind] ?? []).flatMap(({ start, end }): Segment[] => {
    const opening = kind === 'intro' || kind === 'recap';
    // An intro may lack its start and credits their end, because those are the ends of the file.
    if (opening ? end === null : start === null) return [];
    const segment = { kind, start: Math.max(0, start ?? 0), end: Math.min(length, end ?? length) };
    if (segment.end - segment.start < SHORTEST || (opening ? segment.end > length * EARLY : segment.start < length * LATE)) return [];
    return [segment];
  });
  const ending = general.credits?.[0]?.end ?? null;
  const usable = [
    ...(matched.length === null || Math.abs(matched.length - length) <= SAME_VERSION ? [matched] : []),
    // Here only the end of the credits tells how long the file was.
    ...(ending === null || (ending < length + SAME_VERSION / 5 && ending > length - SAME_VERSION) ? [general] : []),
  ];
  return kinds.flatMap((kind) => usable.map((from) => sensible(from, kind)).find((list) => list.length) ?? []).sort((a, b) => a.start - b.start);
}

const knowsAnything = ({ matched: { length: _length, ...matched }, general }: Found) => [matched, general].some((from) => Object.values(from).some((list) => list.length));

/** `length` is that of the file that is playing, in seconds. */
export async function findSegments(request: DiscoveryRequest, length: number, cache: KVNamespace, waitUntil: (work: Promise<unknown>) => void): Promise<Segment[]> {
  const { identity: { type, tmdbId }, season, episode } = request;
  const key = `skips:${SHAPE}:${type}:${tmdbId}:${season ?? '-'}:${episode ?? '-'}:${Math.round(length / 10)}`;
  const hit = await cache.get<Found>(key, 'json').catch(() => null);
  if (hit) return fit(type, length, hit);

  const [matched, general] = await Promise.allSettled([askTheIntroDb(request, length), askIntroDb(request)]);
  for (const result of [matched, general]) if (result.status === 'rejected') logError('skips_failed', result.reason);
  if (matched.status === 'rejected' && general.status === 'rejected') throw matched.reason;
  const found: Found = { matched: matched.status === 'fulfilled' ? matched.value : { length: null }, general: general.status === 'fulfilled' ? general.value : {} };
  // Half an answer is used, and asked for again the next time.
  if (matched.status === 'fulfilled' && general.status === 'fulfilled') {
    // New episodes are often filled in within hours.
    waitUntil(cache.put(key, JSON.stringify(found), { expirationTtl: knowsAnything(found) ? 24 * HOUR : 2 * HOUR }).catch((error: unknown) => logError('cache_write_failed', error)));
  }
  return fit(type, length, found);
}
