import { defaultConfig, newAddonEntry, type ConfigSummary, type ConfigVersion, type EngineConfig } from '@sofiflix/shared';
import { randomToken } from '../lib/crypto';
import { AppError } from '../lib/errors';
import { readConfig } from '../engine/schema';
import { listConnections, pruneConnections } from './connections';

interface ConfigRow { id: string; name: string; data: string; active: number; updated_at: number }
export interface StoredConfig extends ConfigSummary { config: EngineConfig }

const KEEP_VERSIONS = 30;
/** Changes made in one sitting are taken back together. */
const SITTING = 5 * 60_000;
const MAX_CONFIGS = 20;

const toStored = (row: ConfigRow): StoredConfig => ({ id: row.id, name: row.name, active: row.active === 1, updatedAt: row.updated_at, config: readConfig(row.data) });

/** Carries over what was set up before configurations existed. */
async function firstConfig(db: D1Database, userId: string): Promise<EngineConfig> {
  const [rows, preferences] = await Promise.all([
    listConnections(db, userId), db.prepare('SELECT data FROM preferences WHERE user_id = ?').bind(userId).first<{ data: string }>(),
  ]);
  const config = defaultConfig();
  const premiumize = rows.find((row) => row.kind === 'premiumize');
  const options = JSON.parse(premiumize?.config ?? '{}') as { openSources?: boolean };
  config.services = config.services.map((entry) => (entry.id === 'premiumize' && premiumize ? { ...entry, enabled: premiumize.enabled === 1 && options.openSources !== false } : entry));
  config.addons = rows.flatMap((row) => (row.kind === 'stremio-addon' ? [{ ...newAddonEntry(row.id), enabled: row.enabled === 1, timeoutMs: row.timeout_ms }] : []));
  const old = JSON.parse(preferences?.data ?? '{}') as { maxResolution?: number; hideUnsupported?: boolean };
  const above: Record<number, string[]> = { 1440: ['2160p'], 1080: ['2160p', '1440p'], 720: ['2160p', '1440p', '1080p'], 480: ['2160p', '1440p', '1080p', '720p', '576p'] };
  config.filters.attributes.resolution.exclude = above[old.maxResolution ?? 0] ?? [];
  config.filters.hideUnplayable = old.hideUnsupported === true;
  return config;
}

export async function activeConfig(db: D1Database, userId: string): Promise<StoredConfig> {
  const find = () => db.prepare('SELECT * FROM engine_configs WHERE user_id = ? AND active = 1').bind(userId).first<ConfigRow>();
  const row = await find();
  if (row) return toStored(row);
  const now = Date.now();
  // Two requests can get here at once. The second insert then does nothing.
  await db.prepare('INSERT INTO engine_configs (id, user_id, name, data, active, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?5) ON CONFLICT DO NOTHING')
    .bind('main', userId, 'My configuration', JSON.stringify(await firstConfig(db, userId)), now).run();
  const created = await find();
  if (!created) throw new AppError('internal', 'The configuration could not be created.');
  return toStored(created);
}

export async function getConfig(db: D1Database, userId: string, id: string): Promise<StoredConfig> {
  const row = await db.prepare('SELECT * FROM engine_configs WHERE user_id = ? AND id = ?').bind(userId, id).first<ConfigRow>();
  if (!row) throw new AppError('not_found', 'That configuration does not exist.');
  return toStored(row);
}

export async function listConfigs(db: D1Database, userId: string): Promise<ConfigSummary[]> {
  const { results } = await db.prepare('SELECT id, name, active, updated_at FROM engine_configs WHERE user_id = ? ORDER BY created_at').bind(userId).all<Omit<ConfigRow, 'data'>>();
  return results.map((row) => ({ id: row.id, name: row.name, active: row.active === 1, updatedAt: row.updated_at }));
}

const keepVersion = (db: D1Database, userId: string, id: string, reason: string, now: number) =>
  db.prepare('INSERT INTO engine_versions (user_id, config_id, data, reason, created_at) SELECT user_id, id, data, ?3, ?4 FROM engine_configs WHERE user_id = ?1 AND id = ?2').bind(userId, id, reason, now);

/** Saves a configuration and keeps the one before it. `edit` marks small changes, which share one earlier copy. */
export async function saveConfig(db: D1Database, userId: string, id: string, config: EngineConfig, reason: string): Promise<void> {
  const now = Date.now();
  const last = reason === 'edit' ? await db.prepare('SELECT reason, created_at FROM engine_versions WHERE user_id = ? AND config_id = ? ORDER BY id DESC LIMIT 1').bind(userId, id).first<{ reason: string; created_at: number }>() : null;
  const sameSitting = last?.reason === 'edit' && now - last.created_at < SITTING;
  await db.batch([
    ...(sameSitting ? [] : [
      keepVersion(db, userId, id, reason, now),
      db.prepare('DELETE FROM engine_versions WHERE user_id = ?1 AND config_id = ?2 AND id NOT IN (SELECT id FROM engine_versions WHERE user_id = ?1 AND config_id = ?2 ORDER BY id DESC LIMIT ?3)').bind(userId, id, KEEP_VERSIONS),
    ]),
    db.prepare('UPDATE engine_configs SET data = ?, updated_at = ? WHERE user_id = ? AND id = ?').bind(JSON.stringify(config), now, userId, id),
  ]);
}

/** Two with the same name could not be told apart, so the second one gets a number. */
function freeName(name: string, taken: string[]): string {
  if (!taken.includes(name)) return name;
  const base = name.replace(/ \d+$/, '').slice(0, 55);
  let number = 2;
  while (taken.includes(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

export async function createConfig(db: D1Database, userId: string, wantedName: string, config: EngineConfig, activate: boolean): Promise<string> {
  const others = await listConfigs(db, userId);
  if (others.length >= MAX_CONFIGS) throw new AppError('invalid_input', `There is room for ${MAX_CONFIGS} configurations. Delete one first.`);
  const name = freeName(wantedName, others.map((other) => other.name));
  const id = randomToken(8);
  const now = Date.now();
  await db.prepare('INSERT INTO engine_configs (id, user_id, name, data, active, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)').bind(id, userId, name, JSON.stringify(config), now).run();
  if (activate) await activateConfig(db, userId, id);
  return id;
}

export async function activateConfig(db: D1Database, userId: string, id: string): Promise<void> {
  await getConfig(db, userId, id);
  await db.batch([
    db.prepare('UPDATE engine_configs SET active = 0 WHERE user_id = ? AND active = 1').bind(userId),
    db.prepare('UPDATE engine_configs SET active = 1 WHERE user_id = ? AND id = ?').bind(userId, id),
  ]);
}

export const renameConfig = (db: D1Database, userId: string, id: string, name: string) =>
  db.prepare('UPDATE engine_configs SET name = ? WHERE user_id = ? AND id = ?').bind(name, userId, id).run();

export async function deleteConfig(db: D1Database, userId: string, id: string): Promise<void> {
  if ((await getConfig(db, userId, id)).active) throw new AppError('invalid_input', 'This configuration is in use. Switch to another one first.');
  await db.batch([
    db.prepare('DELETE FROM engine_versions WHERE user_id = ? AND config_id = ?').bind(userId, id), db.prepare('DELETE FROM engine_configs WHERE user_id = ? AND id = ?').bind(userId, id),
  ]);
  await pruneConnections(db, userId);
}

export async function listVersions(db: D1Database, userId: string, id: string): Promise<ConfigVersion[]> {
  const { results } = await db.prepare("SELECT id, reason, created_at, json_array_length(data, '$.addons') AS addons FROM engine_versions WHERE user_id = ? AND config_id = ? ORDER BY id DESC").bind(userId, id)
    .all<{ id: number; reason: string; created_at: number; addons: number | null }>();
  return results.map((row) => ({ id: row.id, reason: row.reason, createdAt: row.created_at, addons: row.addons ?? 0 }));
}

export async function restoreVersion(db: D1Database, userId: string, id: string, version: number): Promise<void> {
  const row = await db.prepare('SELECT data FROM engine_versions WHERE user_id = ? AND config_id = ? AND id = ?').bind(userId, id, version).first<{ data: string }>();
  if (!row) throw new AppError('not_found', 'That earlier version is gone.');
  await saveConfig(db, userId, id, readConfig(row.data), 'restore');
}

/** Also removes links of add-ons that only those versions still used. */
export async function forgetVersions(db: D1Database, userId: string, id: string): Promise<void> {
  await db.prepare('DELETE FROM engine_versions WHERE user_id = ? AND config_id = ?').bind(userId, id).run();
  await pruneConnections(db, userId);
}
