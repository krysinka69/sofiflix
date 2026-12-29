import type { DirectoryEntry, MarketplaceEntry, MarketplacePayload } from '@sofiflix/shared';
import { z } from 'zod';
import type { Env } from '../env';
import { sha256 } from '../lib/crypto';
import { messageOf } from '../lib/errors';
import { mapLimit } from '../lib/http';
import { logError } from '../lib/log';
import { outsideUrl } from '../lib/public-fetch';
import { baseOf, getJson, parseManifest } from './stremio/protocol';

/*
 * The marketplace is made of directories: public lists of add-ons in the format
 * Stremio publishes. Sofiflix's own source code lists none, so what is on offer
 * changes whenever a directory does, and the owner can add directories.
 */
const FRESH_SECONDS = 6 * 3600;
const MAX_ENTRIES = 1500;
const MAX_LISTS = 6;

const listed = z.object({ transportUrl: z.string(), transportName: z.string().nullish(), manifest: z.unknown() });
const listSchema = z.union([z.array(z.unknown()), z.object({ addons: z.array(z.unknown()) }).transform((v) => v.addons)]);
interface Stored { fetchedAt: number; entries: Omit<MarketplaceEntry, 'directory'>[] }

function readList(raw: unknown[]): Stored['entries'] {
  return raw.slice(0, MAX_ENTRIES).flatMap((item) => {
    const parsed = listed.safeParse(item);
    // Older lists also hold add-ons on transports that never reached the web.
    if (!parsed.success || !/^https:\/\/.+\/manifest\.json(\?|$)/.test(parsed.data.transportUrl) || !URL.canParse(parsed.data.transportUrl)) return [];
    const link = parsed.data.transportUrl;
    const read = parseManifest(parsed.data.manifest, new URL(link).host);
    if (!read) return [];
    const { manifestId, name, version, description, host, types, configurable, configurationRequired, p2p, adult, resources } = read.manifest;
    return [{ manifestId, name, version, description, host, types, configurable, configurationRequired, p2p, adult, link, resources: [...new Set(resources.map((resource) => resource.name))] }];
  });
}

async function fetchDirectory(raw: string, env: Env): Promise<Stored['entries']> {
  const url = outsideUrl(raw, env);
  const signal = AbortSignal.timeout(20_000);
  const reply = await getJson(url, env, z.unknown(), undefined, signal);
  const list = listSchema.safeParse(reply);
  if (list.success) return readList(list.data);
  // Some add-ons are directories themselves: their manifest names lists of other add-ons.
  const { addonCatalogs = [] } = parseManifest(reply, url.host) ?? {};
  if (!addonCatalogs.length) throw new Error('not a directory');
  const lists = await mapLimit(addonCatalogs.slice(0, MAX_LISTS), 3, ({ type, id }) =>
    getJson(new URL(`${baseOf(url)}/addon_catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`), env, listSchema, undefined, signal).catch(() => []));
  return readList(lists.flat());
}

const keyFor = async (url: string) => `directory:v1:${await sha256(url)}`;

async function readDirectory(directory: DirectoryEntry, env: Env, refresh: boolean): Promise<{ stored: Stored | null; error: string | null }> {
  const key = await keyFor(directory.url);
  const known = await env.CACHE.get<Stored>(key, 'json');
  if (known && !refresh && Date.now() - known.fetchedAt < FRESH_SECONDS * 1000) return { stored: known, error: null };
  try {
    const stored = { fetchedAt: Date.now(), entries: await fetchDirectory(directory.url, env) };
    // Kept for a week, so that a directory that is down for a day stays usable.
    await env.CACHE.put(key, JSON.stringify(stored), { expirationTtl: 7 * 86_400 });
    return { stored, error: null };
  } catch (error) {
    logError('directory_failed', error);
    const reason = error instanceof Error && error.message === 'not a directory' ? 'That address is not a list of add-ons.' : messageOf(error);
    return { stored: known, error: known ? `${reason} Showing the last copy.` : reason };
  }
}

export async function readMarketplace(directories: DirectoryEntry[], env: Env, refresh = false): Promise<MarketplacePayload> {
  const read = await Promise.all(directories.filter((directory) => directory.enabled).map(async (directory) => ({ directory, ...(await readDirectory(directory, env, refresh)) })));
  const seen = new Set<string>();
  const entries = read.flatMap(({ directory, stored }) => (stored?.entries ?? []).map((entry) => ({ ...entry, directory: directory.name })))
    .filter(({ link }) => !seen.has(link) && !!seen.add(link));
  return {
    entries,
    directories: read.map(({ directory, stored, error }) => ({ id: directory.id, name: directory.name, count: stored?.entries.length ?? 0, error, fetchedAt: stored?.fetchedAt ?? null })),
  };
}

/** Links from a public list hold nothing personal, so exports may include them. */
export async function isListed(link: string, directories: DirectoryEntry[], env: Env): Promise<boolean> {
  const lists = await Promise.all(directories.map(async ({ url }) => env.CACHE.get<Stored>(await keyFor(url), 'json')));
  return lists.some((list) => list?.entries.some((entry) => entry.link === link));
}
