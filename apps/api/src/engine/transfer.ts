import type { EngineConfig, EngineExport, ImportResult } from '@sofiflix/shared';
import { z } from 'zod';
import { connectAddon } from '../addons/manage';
import { isListed } from '../addons/marketplace';
import { listConnections } from '../db/connections';
import type { StoredConfig } from '../db/engine';
import type { Env } from '../env';
import { messageOf } from '../lib/errors';
import { mapLimit } from '../lib/http';
import { describeAddon, readCredentials } from './connect';
import { withIds } from './mentions';
import { parseConfig } from './schema';

/* Moving configurations between places. Keys never leave, and neither do links that hold someone's settings. */
export async function exportConfig(env: Env, userId: string, { name, config }: StoredConfig): Promise<EngineExport> {
  const rows = await listConnections(env.DB, userId);
  const addons = await mapLimit(config.addons, 5, async ({ id }) => {
    const info = await describeAddon(env, rows, id);
    const row = rows.find((candidate) => candidate.id === id);
    const own = !row ? null : await readCredentials(env, row).catch(() => null);
    // A link that looks personal may have been published in a directory since it was added.
    const link = own && info.personalLink && !(await isListed(own, config.directories, env)) ? null : own;
    return { id, name: info.name, manifestId: info.manifestId, host: info.host, link };
  });
  return { app: 'nuvio', kind: 'engine-config', exportedAt: new Date().toISOString(), name, config, addons };
}

export const importSchema = z.object({
  app: z.literal('nuvio', 'This file was not exported from Sofiflix.'), kind: z.literal('engine-config', 'This file is not a configuration.'), name: z.string().trim().min(1).max(60), config: z.unknown(),
  addons: z.array(z.object({ id: z.string().max(80), name: z.string().max(200), manifestId: z.string().max(200), host: z.string().max(300), link: z.string().max(8000).nullable() })).max(60),
});

/** Connects the add-ons an exported configuration used. The result says which ones have to be added by hand. */
export async function readImport(env: Env, userId: string, file: z.output<typeof importSchema>): Promise<{ config: EngineConfig; missing: ImportResult['missing'] }> {
  const config = parseConfig(file.config);
  const rows = await listConnections(env.DB, userId);
  const own = await mapLimit(rows.filter((row) => row.kind === 'stremio-addon'), 5, (row) => describeAddon(env, rows, row.id));
  const ids = new Map<string, string>();
  const missing: ImportResult['missing'] = [];
  // Each entry waits for the one before it, because two could share a link.
  for (const { id } of config.addons) {
    const listed = file.addons.find((addon) => addon.id === id);
    const known = own.find((addon) => addon.id === id && (!listed || addon.manifestId === listed.manifestId)) ?? own.find((addon) => listed && addon.manifestId === listed.manifestId && addon.host === listed.host);
    if (known) { ids.set(id, known.id); continue; }
    if (!listed?.link) {
      missing.push({ name: listed?.name ?? 'Unnamed add-on', host: listed?.host ?? '', reason: 'Its link holds personal settings, so it was left out of the file. Add it again yourself.' });
      continue;
    }
    try {
      ids.set(id, await connectAddon(env, userId, config, listed.link, null));
    } catch (error) {
      missing.push({ name: listed.name, host: listed.host, reason: messageOf(error) });
    }
  }
  return { config: withIds(config, ids), missing };
}
