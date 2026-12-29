import { newAddonEntry, type AddonManifest, type AddonPreview, type EngineConfig } from '@sofiflix/shared';
import { getConnection, listConnections, saveConnection, saveFacts, saveHealth, type ConnectionRow } from '../db/connections';
import { credentialContext, readCredentials, readFacts, type AddonFacts } from '../engine/connect';
import type { Env } from '../env';
import { randomToken, seal } from '../lib/crypto';
import { AppError, messageOf } from '../lib/errors';
import { isListed } from './marketplace';
import { addonAddress, baseOf, fetchManifest, isPublicLink, offers, readOptions, withOptions } from './stremio/protocol';

const MAX_ADDONS = 40;
const KIND = 'stremio-addon';

const setupPage = (address: URL) => `${baseOf(address)}/configure`;
const usable = (manifest: AddonManifest) => (['stream', 'subtitles'] as const).some((resource) => offers(manifest, resource, 'movie') || offers(manifest, resource, 'tv'));

function problemWith(manifest: AddonManifest): string | null {
  if (!usable(manifest)) {
    const has = [...new Set(manifest.resources.map((resource) => resource.name))].filter((name) => name !== 'stream' && name !== 'subtitles');
    return manifest.resources.some((resource) => resource.name === 'stream')
      ? 'It has no films or shows, only other kinds of streams.' : `It offers ${has.length ? has.join(', ') : 'nothing'}, but no streams or subtitles. Sofiflix gets its catalogue from TMDB.`;
  }
  return manifest.configurationRequired && !manifest.options.length ? 'It has to be set up on its own page first. That page gives you a link to add here.' : null;
}

function warningsFor(manifest: AddonManifest): string[] {
  const prefixes = manifest.resources.filter((resource) => resource.name === 'stream' || resource.name === 'subtitles').map((resource) => resource.idPrefixes);
  const known = prefixes.some((list) => !list?.length || list.some((prefix) => ['tt', 'tmdb:', 'tvdb:'].some((id) => prefix.startsWith(id) || id.startsWith(prefix))));
  return [
    ...(manifest.p2p ? ['It finds torrents. Opening those needs a connected service.'] : []),
    ...(known ? [] : ['It only answers for its own catalogue, which cannot be matched to TMDB, so it will mostly find nothing.']),
    ...(manifest.adult ? ['It is marked as having adult content.'] : []),
  ];
}

const connectedLinks = (env: Env, rows: ConnectionRow[]) => Promise.all(rows.filter((row) => row.kind === KIND).map(async (row) => ({ id: row.id, link: await readCredentials(env, row).catch(() => null) })));

/** Reads an add-on's manifest and says what adding it would mean. Saves nothing. */
export async function inspectAddon(env: Env, userId: string, config: EngineConfig, link: string): Promise<AddonPreview> {
  const address = addonAddress(link, env);
  const { manifest } = await fetchManifest(address, env);
  const { values } = readOptions(address);
  const known = (await connectedLinks(env, await listConnections(env.DB, userId))).filter((entry) => entry.link === address.toString());
  return {
    manifest, problem: problemWith(manifest), warnings: warningsFor(manifest), setupUrl: manifest.configurable && !manifest.options.length ? setupPage(address) : null,
    installed: known.some((entry) => config.addons.some((addon) => addon.id === entry.id)), values: hidePasswords(manifest, values),
  };
}

const hidePasswords = (manifest: AddonManifest, values: Record<string, string>) =>
  Object.fromEntries(manifest.options.map(({ key, type, default: fallback }) => [key, type === 'password' ? '' : values[key] ?? fallback ?? '']));

/** Checks a link and its settings with the add-on, and works out what to store. */
async function prepare(env: Env, config: EngineConfig, link: string, values: Record<string, string> | null): Promise<{ address: URL; facts: AddonFacts }> {
  let address = addonAddress(link, env);
  let { manifest } = await fetchManifest(address, env);
  if (values && manifest.options.length) {
    address = withOptions(address, manifest.options, values);
    // Its settings can change what it offers. The list of settings only comes with the plain address.
    const configured = (await fetchManifest(address, env)).manifest;
    manifest = { ...configured, options: manifest.options, configurable: true, configurationRequired: false };
  }
  const problem = problemWith(manifest);
  if (problem) throw new AppError('invalid_input', problem);
  return { address, facts: { manifest, personal: !isPublicLink(address) && !(await isListed(address.toString(), config.directories, env)) } };
}

const store = async (env: Env, userId: string, id: string, { address, facts }: { address: URL; facts: AddonFacts }) => {
  await saveConnection(env.DB, userId, { id, kind: KIND, name: facts.manifest.name, config: JSON.stringify(facts), credentialsEnc: await seal(env.ENCRYPTION_KEY, credentialContext(userId, id), address.toString()) });
  await saveHealth(env.DB, userId, id, 'ok', null, null);
};

/** Connects an add-on and returns its id. A link that is already connected keeps its id. */
export async function connectAddon(env: Env, userId: string, config: EngineConfig, link: string, values: Record<string, string> | null): Promise<string> {
  const prepared = await prepare(env, config, link, values);
  const known = (await connectedLinks(env, await listConnections(env.DB, userId))).find((entry) => entry.link === prepared.address.toString());
  const id = known?.id ?? `${KIND}:${randomToken(6)}`;
  await store(env, userId, id, prepared);
  return id;
}

export function withAddon(config: EngineConfig, id: string): EngineConfig {
  if (config.addons.some((entry) => entry.id === id)) throw new AppError('invalid_input', 'That add-on is already in your list.');
  if (config.addons.length >= MAX_ADDONS) throw new AppError('invalid_input', `There is room for ${MAX_ADDONS} add-ons. Remove one first.`);
  return { ...config, addons: [...config.addons, newAddonEntry(id)] };
}

async function requireAddon(env: Env, userId: string, id: string): Promise<ConnectionRow> {
  const row = await getConnection(env.DB, userId, id);
  if (!row || row.kind !== KIND) throw new AppError('not_found', 'That add-on is not connected.');
  return row;
}

/** What the owner can change about a connected add-on: its answers, or the page where it is set up. */
export async function addonSetup(env: Env, userId: string, id: string): Promise<{ values: Record<string, string>; setupUrl: string | null }> {
  const row = await requireAddon(env, userId, id);
  const { manifest } = await readFacts(env, row);
  const address = new URL(await readCredentials(env, row));
  return { values: hidePasswords(manifest, readOptions(address).values), setupUrl: manifest.configurable && !manifest.options.length ? setupPage(address) : null };
}

/** Changes an add-on's link or settings. Its place in the list and its id stay. */
export async function changeAddon(env: Env, userId: string, config: EngineConfig, id: string, change: { link?: string | undefined; values?: Record<string, string> | undefined }): Promise<void> {
  const row = await requireAddon(env, userId, id);
  const current = await readCredentials(env, row);
  const { manifest } = await readFacts(env, row);
  let next: { address: URL; facts: AddonFacts };
  if (change.values) {
    // The stored list of settings is used, because a configured address may no longer repeat it.
    const address = withOptions(new URL(current), manifest.options, change.values);
    const configured = (await fetchManifest(address, env)).manifest;
    next = { address, facts: { manifest: { ...configured, options: manifest.options, configurable: true, configurationRequired: false }, personal: !isPublicLink(address) } };
  } else if (change.link) {
    next = await prepare(env, config, change.link, null);
    if (next.facts.manifest.manifestId !== manifest.manifestId) throw new AppError('invalid_input', `That link belongs to ${next.facts.manifest.name}. Add it as a new add-on instead.`);
  } else throw new AppError('invalid_input', 'There is nothing to change.');
  await store(env, userId, id, next);
}

/** Asks an add-on for its manifest again, which also picks up a new version. */
export async function checkAddon(env: Env, userId: string, id: string): Promise<void> {
  const started = Date.now();
  const row = await requireAddon(env, userId, id);
  try {
    const before = await readFacts(env, row);
    const { manifest } = await fetchManifest(new URL(await readCredentials(env, row)), env);
    const options = manifest.options.length ? manifest.options : before.manifest.options;
    await saveFacts(env.DB, userId, id, manifest.name, JSON.stringify({ manifest: { ...manifest, options, configurable: manifest.configurable || options.length > 0 }, personal: before.personal } satisfies AddonFacts));
    await saveHealth(env.DB, userId, id, usable(manifest) ? 'ok' : 'degraded', usable(manifest) ? null : 'It no longer offers streams or subtitles.', Date.now() - started);
  } catch (error) {
    await saveHealth(env.DB, userId, id, 'down', messageOf(error), Date.now() - started);
  }
}

