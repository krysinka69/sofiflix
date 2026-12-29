import { SERVICE_IDS } from '@sofiflix/shared';
import { z } from 'zod';
import type { Env } from '../env';
import { seal, unseal } from '../lib/crypto';
import { AppError } from '../lib/errors';

/**
 * The browser never sees where a source is until playback starts. It gets a
 * sealed reference instead, tied to the user, the purpose and a time limit.
 */
const HOURS = 12;

/** What a reference looks like from outside. */
export const sourceRef = z.string().min(20).max(16_000).regex(/^[\w-]+$/);

const episodes = z.array(z.object({ season: z.number(), episode: z.number() }));
const playRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('own'), addon: z.string(), locator: z.string() }),
  z.object({
    kind: z.literal('torrent'), infoHash: z.string(), fileIndex: z.number().nullable(), fileName: z.string().nullable(), trackers: z.array(z.string()),
    /** Who opens it, or null when no service was connected. */
    service: z.enum(SERVICE_IDS).nullable(),
    title: z.string(), wanted: z.object({ type: z.enum(['movie', 'tv']), titles: z.array(z.string()), year: z.number().nullable(), episodes }),
  }),
]);
export type PlayRef = z.output<typeof playRef>;

const subtitleRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('own'), addon: z.string(), locator: z.string() }),
  z.object({ kind: z.literal('url'), url: z.string() }),
]);
export type SubtitleRef = z.output<typeof subtitleRef>;

const schemas = { play: playRef, subtitle: subtitleRef };
interface Payloads { play: PlayRef; subtitle: SubtitleRef }
export type RefPurpose = keyof Payloads;

export const createRef = <P extends RefPurpose>(env: Env, userId: string, purpose: P, value: Payloads[P]): Promise<string> =>
  seal(env.ENCRYPTION_KEY, `${purpose}:${userId}`, JSON.stringify({ v: value, e: Date.now() + HOURS * 3600_000 }));

export async function readRef<P extends RefPurpose>(env: Env, userId: string, purpose: P, ref: string): Promise<Payloads[P]> {
  const plain = await unseal(env.ENCRYPTION_KEY, `${purpose}:${userId}`, ref);
  if (plain === null) throw new AppError('invalid_input', 'That source reference is not valid.');
  const { v, e } = JSON.parse(plain) as { v: unknown; e: number };
  // References from an older version of the app are treated like expired ones.
  const parsed = schemas[purpose].safeParse(v);
  if (!parsed.success || !(e > Date.now())) throw new AppError('link_expired', 'This source list has expired. Look for sources again.');
  return parsed.data as Payloads[P];
}
