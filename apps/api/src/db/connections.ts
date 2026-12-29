import type { HealthState, ProviderHealth } from '@sofiflix/shared';

/*
 * Everything Sofiflix can reach: services and add-ons, one row each, with the key or
 * link encrypted. Whether and in which order they are used is up to the active
 * configuration, so the same connection can serve several configurations.
 */
export interface ConnectionRow {
  id: string;
  user_id: string;
  /** A service, or "stremio-addon". */
  kind: string;
  name: string;
  /** Facts that are not secret. For add-ons, the manifest. */
  config: string;
  credentials_enc: string | null;
  health_state: HealthState;
  health_message: string | null;
  health_latency_ms: number | null;
  health_checked_at: number | null;
  created_at: number;
  /** These three only seed the first configuration. */
  enabled: number;
  priority: number;
  timeout_ms: number | null;
}

export async function listConnections(db: D1Database, userId: string): Promise<ConnectionRow[]> {
  const { results } = await db.prepare('SELECT * FROM providers WHERE user_id = ? ORDER BY priority, created_at').bind(userId).all<ConnectionRow>();
  return results;
}

export const getConnection = (db: D1Database, userId: string, id: string) =>
  db.prepare('SELECT * FROM providers WHERE user_id = ? AND id = ?').bind(userId, id).first<ConnectionRow>();

/** Adds a connection, or replaces its key or link and forgets how it was doing. */
export const saveConnection = (db: D1Database, userId: string, row: { id: string; kind: string; name: string; config: string; credentialsEnc: string | null }) =>
  db.prepare(
    `INSERT INTO providers (id, user_id, kind, name, config, credentials_enc, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT DO UPDATE SET name = ?4, config = ?5, credentials_enc = ?6, health_state = 'unknown', health_message = NULL, health_latency_ms = NULL, health_checked_at = NULL`,
  ).bind(row.id, userId, row.kind, row.name, row.config, row.credentialsEnc, Date.now()).run();

export const saveFacts = (db: D1Database, userId: string, id: string, name: string, config: string) =>
  db.prepare('UPDATE providers SET name = ?, config = ? WHERE user_id = ? AND id = ?').bind(name, config, userId, id).run();

export const deleteConnection = (db: D1Database, userId: string, id: string) =>
  db.prepare('DELETE FROM providers WHERE user_id = ? AND id = ?').bind(userId, id).run();

export const saveHealth = (db: D1Database, userId: string, id: string, state: HealthState, message: string | null, latencyMs: number | null) =>
  db.prepare('UPDATE providers SET health_state = ?, health_message = ?, health_latency_ms = ?, health_checked_at = ? WHERE user_id = ? AND id = ?')
    .bind(state, message, latencyMs, Date.now(), userId, id).run();

/** Forgets add-on links that no configuration refers to any more, not even an earlier copy of one. */
export const pruneConnections = (db: D1Database, userId: string) =>
  db.prepare(
    `DELETE FROM providers WHERE user_id = ?1 AND kind = 'stremio-addon' AND created_at < ?2
     AND NOT EXISTS (SELECT 1 FROM engine_configs c WHERE c.user_id = ?1 AND instr(c.data, '"' || providers.id || '"'))
     AND NOT EXISTS (SELECT 1 FROM engine_versions v WHERE v.user_id = ?1 AND instr(v.data, '"' || providers.id || '"'))`,
  ).bind(userId, Date.now() - 60_000).run();

export const healthOf = (row: ConnectionRow | undefined): ProviderHealth =>
  ({ state: row?.health_state ?? 'unknown', message: row?.health_message ?? null, latencyMs: row?.health_latency_ms ?? null, checkedAt: row?.health_checked_at ?? null });
