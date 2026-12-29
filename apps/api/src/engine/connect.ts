import type { AddonEntry, AddonInfo, AddonManifest, EngineConfig, ServiceId } from '@sofiflix/shared';
import { z } from 'zod';
import { addonManifestSchema, fetchManifest, isPublicLink } from '../addons/stremio/protocol';
import { createStremioAddon } from '../addons/stremio/source';
import type { AddonSource } from '../addons/types';
import { getConnection, healthOf, saveFacts, type ConnectionRow } from '../db/connections';
import type { Env } from '../env';
import { unseal } from '../lib/crypto';
import { AppError, messageOf } from '../lib/errors';
import type { DebridService } from '../services/debrid/types';
import { SERVICES } from '../services/registry';

/* From a stored connection to something that can be asked. The only place where keys and links are decrypted. */
export const credentialContext = (userId: string, id: string) => `provider:${userId}:${id}`;

export async function readCredentials(env: Env, row: ConnectionRow): Promise<string> {
  const plain = row.credentials_enc ? await unseal(env.ENCRYPTION_KEY, credentialContext(row.user_id, row.id), row.credentials_enc) : null;
  if (plain === null) throw new AppError('provider_auth', `What was stored for ${row.name} cannot be read. Connect it again.`);
  return plain;
}

/* ---------- Services ---------- */

export interface ActiveService {
  id: ServiceId;
  name: string;
  shortName: string;
  /** 0 is the most preferred. */
  position: number;
  service: DebridService;
}

export async function loadService(env: Env, row: ConnectionRow, id: ServiceId, position = 0): Promise<ActiveService> {
  const { name, shortName, create } = SERVICES[id];
  return { id, name, shortName, position, service: create(await readCredentials(env, row)) };
}

export async function requireService(env: Env, userId: string, id: ServiceId): Promise<ActiveService> {
  const row = await getConnection(env.DB, userId, id);
  if (!row) throw new AppError('provider_auth', `Connect ${SERVICES[id].name} in the engine’s services first.`);
  return loadService(env, row, id);
}

/** The connected services the configuration has switched on, in its order. */
export async function loadServices(env: Env, rows: ConnectionRow[], config: EngineConfig): Promise<{ services: ActiveService[]; warnings: string[] }> {
  const warnings: string[] = [];
  const services = await Promise.all(config.services.filter((entry) => entry.enabled).map(async ({ id }, position) => {
    const row = rows.find((candidate) => candidate.id === id);
    if (!row) return null;
    return loadService(env, row, id, position).catch((error: unknown) => { warnings.push(messageOf(error)); return null; });
  }));
  return { services: services.filter((entry) => entry !== null), warnings };
}

/* ---------- Add-ons ---------- */

const facts = z.object({ manifest: addonManifestSchema, personal: z.boolean() });
export type AddonFacts = z.output<typeof facts>;

/** Connections made before the marketplace existed kept fewer facts, so those are looked up once more. */
export async function readFacts(env: Env, row: ConnectionRow): Promise<AddonFacts> {
  const stored = facts.safeParse(JSON.parse(row.config));
  if (stored.success) return stored.data;
  const address = new URL(await readCredentials(env, row));
  const fresh = { manifest: (await fetchManifest(address, env)).manifest, personal: !isPublicLink(address) };
  await saveFacts(env.DB, row.user_id, row.id, row.name, JSON.stringify(fresh));
  return fresh;
}

const unreadable = (row: ConnectionRow | undefined): AddonManifest => ({
  manifestId: '', name: row?.name ?? 'Missing add-on', version: null, description: null, host: '', resources: [], types: [], catalogs: [], idPrefixes: null, options: [], configurable: false, configurationRequired: false, p2p: false, adult: false,
});

/** What the dashboard shows about an add-on. Never its link. */
export async function describeAddon(env: Env, rows: ConnectionRow[], id: string): Promise<AddonInfo> {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) return { ...unreadable(row), id, personalLink: true, health: { ...healthOf(row), state: 'down', message: 'Its link is gone. Remove it and add it again.' } };
  try {
    const { manifest, personal } = await readFacts(env, row);
    return { ...manifest, id, personalLink: personal, health: healthOf(row) };
  } catch (error) {
    return { ...unreadable(row), id, personalLink: true, health: { ...healthOf(row), state: 'down', message: messageOf(error) } };
  }
}

export async function loadAddon(env: Env, rows: ConnectionRow[], id: string): Promise<{ name: string; source: AddonSource }> {
  const row = rows.find((candidate) => candidate.id === id);
  if (!row) throw new AppError('not_found', 'Its link is gone. Remove it and add it again.');
  const { manifest } = await readFacts(env, row);
  return { name: manifest.name, source: createStremioAddon(new URL(await readCredentials(env, row)), manifest, env) };
}

export interface ActiveAddon {
  id: string;
  name: string;
  position: number;
  timeoutMs: number;
  entry: AddonEntry;
  /** Set up on first use, so an add-on that cannot be loaded is reported like one that fails. */
  source(): Promise<AddonSource>;
}

export const loadAddons = (env: Env, rows: ConnectionRow[], config: EngineConfig): ActiveAddon[] =>
  config.addons.flatMap((entry, position) => {
    if (!entry.enabled) return [];
    const known = rows.find((row) => row.id === entry.id)?.name;
    let source: Promise<AddonSource> | undefined;
    return [{
      id: entry.id, name: entry.name ?? known ?? 'Missing add-on', position, timeoutMs: entry.timeoutMs ?? config.timeoutMs, entry,
      source: () => (source ??= loadAddon(env, rows, entry.id).then((addon) => addon.source)),
    }];
  });
