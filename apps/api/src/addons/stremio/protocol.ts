import type { AddonManifest, AddonOption, AddonResource, MediaType } from '@sofiflix/shared';
import { z } from 'zod';
import type { Env } from '../../env';
import { AppError } from '../../lib/errors';
import { readJson } from '../../lib/http';
import { fetchOutside, outsideUrl } from '../../lib/public-fetch';
import { type DiscoveryRequest, NotAsked } from '../types';

/*
 * The Stremio add-on protocol, as documented at
 * https://github.com/Stremio/stremio-addon-sdk/tree/master/docs
 *
 * An add-on is a web address ending in /manifest.json. The manifest says which
 * resources it has, for which types and ids, and Sofiflix only asks for those.
 * People's settings, including keys for other services, are usually part of the
 * address, so the whole address is stored and handled like a password.
 */
const MAX_MANIFEST = 1_000_000;
const MAX_REPLY = 6_000_000;
const MANIFEST = '/manifest.json';

const text = (max: number) => z.string().nullish().catch(null).transform((v) => v?.trim().slice(0, max) || null);
const strings = z.array(z.unknown()).nullish().catch(null).transform((v) => v?.filter((entry): entry is string => typeof entry === 'string') ?? null);
const flag = z.unknown().optional().transform((v) => v === true);
const listOf = <S extends z.ZodType>(item: S) => z.array(z.unknown()).nullish().catch(null)
  // One entry that does not fit must not make the whole add-on unusable.
  .transform((v) => (v ?? []).flatMap((entry) => { const parsed = item.safeParse(entry); return parsed.success ? [parsed.data] : []; }));

const option = z.object({
  key: z.string().min(1).max(120), type: z.enum(['text', 'number', 'password', 'checkbox', 'select']), title: text(200), default: z.union([z.string(), z.number(), z.boolean()]).nullish(),
  options: strings, required: z.unknown().optional().transform((v) => v === true || v === 'true'),
}).transform((o): AddonOption => ({ key: o.key, label: o.title ?? o.key, type: o.type, options: o.options ?? [], required: o.required, default: o.default === undefined || o.default === null ? null : String(o.default) }));

const manifestSchema = z.object({
  id: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(200),
  version: text(60),
  description: text(600),
  types: strings,
  idPrefixes: strings,
  resources: listOf(z.union([z.string(), z.object({ name: z.string(), types: strings, idPrefixes: strings })])),
  catalogs: listOf(z.object({ type: z.string(), id: z.string(), name: text(120) })),
  addonCatalogs: listOf(z.object({ type: z.string(), id: z.string(), name: text(120) })),
  config: listOf(option),
  behaviorHints: z.object({ configurable: flag, configurationRequired: flag, p2p: flag, adult: flag }).nullish().catch(null),
});

export const addonManifestSchema = z.object({
  manifestId: z.string(), name: z.string(), version: z.string().nullable(), description: z.string().nullable(), host: z.string(),
  resources: z.array(z.object({ name: z.string(), types: z.array(z.string()).nullable(), idPrefixes: z.array(z.string()).nullable() })),
  types: z.array(z.string()), catalogs: z.array(z.object({ type: z.string(), name: z.string() })), idPrefixes: z.array(z.string()).nullable(),
  options: z.array(z.object({ key: z.string(), label: z.string(), type: z.enum(['text', 'number', 'password', 'checkbox', 'select']), options: z.array(z.string()), required: z.boolean(), default: z.string().nullable() })),
  configurable: z.boolean(), configurationRequired: z.boolean(), p2p: z.boolean(), adult: z.boolean(),
}) satisfies z.ZodType<AddonManifest>;

const TYPE_NAMES: Record<MediaType, string> = { movie: 'movie', tv: 'series' };

/** Turns what an add-on says about itself into the form Sofiflix keeps. Returns null when it is not a manifest. */
export function parseManifest(raw: unknown, host: string): { manifest: AddonManifest; addonCatalogs: { type: string; id: string }[] } | null {
  const parsed = manifestSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { data } = parsed;
  return {
    addonCatalogs: data.addonCatalogs,
    manifest: {
      manifestId: data.id, name: data.name.slice(0, 80), version: data.version, description: data.description, host,
      // A resource without its own limits takes the manifest's.
      resources: data.resources.slice(0, 20).map((resource) => (typeof resource === 'string' ? { name: resource, types: data.types, idPrefixes: data.idPrefixes } : { name: resource.name, types: resource.types ?? data.types, idPrefixes: resource.idPrefixes ?? data.idPrefixes })),
      types: (data.types ?? []).slice(0, 20), catalogs: data.catalogs.slice(0, 60).map(({ type, id, name }) => ({ type, name: name ?? id })), idPrefixes: data.idPrefixes,
      options: data.config.slice(0, 40),
      configurable: !!data.behaviorHints?.configurable || data.config.length > 0, configurationRequired: !!data.behaviorHints?.configurationRequired, p2p: !!data.behaviorHints?.p2p, adult: !!data.behaviorHints?.adult,
    },
  };
}

export const offers = (manifest: AddonManifest, resource: AddonResource, type: MediaType): boolean =>
  manifest.resources.some((entry) => entry.name === resource && (!entry.types || entry.types.includes(TYPE_NAMES[type])));

/** Accepts what people copy: https and stremio:// links, with or without /manifest.json. */
export function addonAddress(raw: string, env: Pick<Env, 'ALLOW_LOCAL_ADDONS'>): URL {
  const url = outsideUrl(raw.trim().replace(/^stremio:\/\//i, 'https://'), env);
  // A settings page belongs to the add-on beside it, and often has the settings in its own address.
  url.pathname = url.pathname.replace(/\/configure\/?$/, '');
  if (!url.pathname.endsWith(MANIFEST)) url.pathname = url.pathname.replace(/\/+$/, '') + MANIFEST;
  url.hash = '';
  return url;
}

export const baseOf = (address: URL): string => address.toString().replace(/\/manifest\.json(\?.*)?$/, '');

/** An address with nothing personal in it. Anything between the host and /manifest.json could be a key. */
export const isPublicLink = (address: URL): boolean => address.pathname === MANIFEST && !address.search;

/* ---------- Settings that Sofiflix shows itself ---------- */

/** Settings listed in a manifest travel as JSON in the last part of the address, as in Stremio's SDK. */
export function readOptions(address: URL): { base: string; values: Record<string, string> } {
  const base = baseOf(address);
  const last = base.slice(base.lastIndexOf('/') + 1);
  try {
    const parsed = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).parse(JSON.parse(decodeURIComponent(last)));
    return { base: base.slice(0, -last.length - 1), values: Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)])) };
  } catch {
    return { base, values: {} };
  }
}

export function withOptions(address: URL, options: AddonOption[], given: Record<string, string>): URL {
  const { base, values } = readOptions(address);
  const out: Record<string, string> = {};
  for (const { key, label, type, required, options: choices } of options) {
    // An empty password means "keep the one you have", because it is never shown.
    const value = (given[key] ?? '') || (type === 'password' ? values[key] ?? '' : '');
    if (type === 'checkbox') {
      if (value === 'on') out[key] = 'on';
      else if (required) throw new AppError('invalid_input', `${label} has to be switched on.`);
      continue;
    }
    if (!value) {
      if (required) throw new AppError('invalid_input', `${label} is required.`);
      continue;
    }
    if (type === 'number' && !Number.isFinite(Number(value))) throw new AppError('invalid_input', `${label} has to be a number.`);
    if (type === 'select' && !choices.includes(value)) throw new AppError('invalid_input', `${label} has an unknown choice.`);
    out[key] = value.slice(0, 2000);
  }
  const path = Object.keys(out).length ? `/${encodeURIComponent(JSON.stringify(out))}` : '';
  return new URL(`${base}${path}${MANIFEST}`);
}

/* ---------- Requests ---------- */

export async function getJson<S extends z.ZodType>(url: URL, env: Env, schema: S, maxBytes = MAX_REPLY, signal?: AbortSignal): Promise<z.output<S>> {
  const result = await fetchOutside(url, 'The add-on', env, {
    headers: { accept: 'application/json', 'user-agent': 'stream-client' }, timeoutMs: 60_000, ...(signal ? { signal } : {}),
  });
  if ('leavesTo' in result) throw new AppError('provider_error', 'The add-on redirected somewhere unexpected.');
  const { response } = result;
  if (response.ok) return readJson(response, 'The add-on', schema, maxBytes);
  await response.body?.cancel();
  if (response.status === 401 || response.status === 403) throw new AppError('provider_auth', `The add-on refused access (${response.status}). Its link or settings may have expired.`);
  if (response.status === 404) throw new AppError('not_found', 'There is no add-on at that address.');
  if (response.status === 429) throw new AppError('rate_limited', 'The add-on is limiting requests. Try again in a moment.');
  throw new AppError('provider_error', `The add-on answered with an error (${response.status}).`);
}

export async function fetchManifest(address: URL, env: Env, signal: AbortSignal = AbortSignal.timeout(15_000)) {
  const parsed = parseManifest(await getJson(address, env, z.unknown(), MAX_MANIFEST, signal), address.host);
  if (!parsed) throw new AppError('invalid_input', 'That address does not answer like a Stremio add-on.');
  return parsed;
}

/**
 * Translates a TMDB title into an id this add-on understands. An IMDb id is
 * the common language of add-ons, so it is tried first. TMDB ids go with
 * TMDB's episode numbers; IMDb and TVDB ids go with theirs.
 */
export async function addonVideoId(manifest: AddonManifest, resource: AddonResource, { identity, season, episode, imdbNumbering }: DiscoveryRequest): Promise<string> {
  const entry = manifest.resources.find((candidate) => candidate.name === resource && (!candidate.types || candidate.types.includes(TYPE_NAMES[identity.type])));
  if (!entry) throw new NotAsked(identity.type === 'tv' ? 'Has no shows.' : 'Has no films.');
  const prefixes = entry.idPrefixes?.length ? entry.idPrefixes : null;
  const accepts = (id: string) => !prefixes || prefixes.some((prefix) => id.startsWith(prefix));
  const forEpisode = (id: string, key: { season: number | null; episode: number | null } | null) => (identity.type === 'tv' && key ? `${id}:${key.season}:${key.episode}` : id);

  const imdb = identity.imdbId;
  if (imdb && accepts(imdb)) return forEpisode(imdb, await imdbNumbering());
  const tmdb = `tmdb:${identity.tmdbId}`;
  // Without declared prefixes, only an IMDb id is safe to assume.
  if (prefixes && accepts(tmdb)) return forEpisode(tmdb, { season, episode });
  const tvdb = identity.tvdbId ? `tvdb:${identity.tvdbId}` : null;
  if (tvdb && prefixes && accepts(tvdb)) return forEpisode(tvdb, await imdbNumbering());
  throw new NotAsked(imdb ? 'Uses its own catalogue ids, which cannot be matched to TMDB.' : 'Needs an IMDb id, and TMDB has none for this title.');
}

const items = (key: string) => z.object({ [key]: z.array(z.unknown()).nullish() }).transform((v) => (v as Record<string, unknown[] | null | undefined>)[key] ?? []);

export async function requestResource(address: URL, env: Env, resource: AddonResource, type: MediaType, videoId: string, extra: Record<string, string>, signal: AbortSignal): Promise<unknown[]> {
  const url = new URL(address);
  // Extra facts follow the id as one more part of the path.
  const facts = Object.keys(extra).length ? `/${Object.entries(extra).map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&')}` : '';
  url.pathname = `${url.pathname.slice(0, -MANIFEST.length)}/${resource}/${TYPE_NAMES[type]}/${encodeURIComponent(videoId)}${facts}.json`;
  return getJson(url, env, items(resource === 'stream' ? 'streams' : 'subtitles'), MAX_REPLY, signal);
}
