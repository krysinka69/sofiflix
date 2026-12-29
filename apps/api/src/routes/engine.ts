import { SERVICE_IDS, type EnginePayload, type ImportResult, type ServiceAccount, type ServiceId } from '@sofiflix/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { addonSetup, changeAddon, checkAddon, connectAddon, inspectAddon, withAddon } from '../addons/manage';
import { readMarketplace } from '../addons/marketplace';
import { deleteConnection, healthOf, listConnections, saveConnection, saveHealth } from '../db/connections';
import * as db from '../db/engine';
import { credentialContext, describeAddon, requireService } from '../engine/connect';
import { withoutStrays } from '../engine/mentions';
import { sectionsSchema } from '../engine/schema';
import { exportConfig, importSchema, readImport } from '../engine/transfer';
import type { AppBindings } from '../env';
import { seal } from '../lib/crypto';
import { AppError, isAppError, messageOf } from '../lib/errors';
import { mapLimit } from '../lib/http';
import { body, params, query } from '../lib/validate';
import { limitLookups } from '../middleware/security';
import { SERVICES } from '../services/registry';

/*
 * Everything behind the engine's dashboard. Keys and add-on links only ever go
 * in: the one reply that contains links is an export, and only public ones.
 */
const MAX_CONFIG = 400_000;
const configId = z.object({ id: z.string().regex(/^[\w-]{1,40}$/) });
const addonId = z.object({ id: z.string().regex(/^[\w:-]{1,80}$/) });
const serviceId = z.object({ id: z.enum(SERVICE_IDS) });
const configName = z.object({ name: z.string().trim().min(1).max(60) });
const link = z.string().trim().min(3).max(8000);
const values = z.record(z.string().max(120), z.string().max(2000));

const active = (c: Context<AppBindings>) => db.activeConfig(c.env.DB, c.get('user').userId);

async function payload(c: Context<AppBindings>): Promise<EnginePayload> {
  const { userId } = c.get('user');
  const current = await active(c);
  const [rows, configs] = await Promise.all([listConnections(c.env.DB, userId), db.listConfigs(c.env.DB, userId)]);
  return {
    configs, active: current,
    services: SERVICE_IDS.map((id) => {
      const { name, description, keyLabel, keyUrl, checksCache } = SERVICES[id];
      const row = rows.find((candidate) => candidate.id === id);
      return { id, name, description, keyLabel, keyUrl, checksCache, connected: !!row, health: healthOf(row) };
    }),
    addons: await mapLimit(current.config.addons, 5, (entry) => describeAddon(c.env, rows, entry.id)),
  };
}

/** Asks a service about the account and remembers how that went. */
async function account(c: Context<AppBindings>, id: ServiceId): Promise<ServiceAccount> {
  const { userId } = c.get('user');
  const started = Date.now();
  try {
    const { state, message, ...rest } = await (await requireService(c.env, userId, id)).service.account(AbortSignal.timeout(15_000));
    await saveHealth(c.env.DB, userId, id, state, message, Date.now() - started);
    return rest;
  } catch (error) {
    await saveHealth(c.env.DB, userId, id, 'down', messageOf(error), Date.now() - started);
    if (!isAppError(error)) throw error;
    return { username: null, plan: null, premiumUntil: null, used: null };
  }
}

export const engine = new Hono<AppBindings>()
  .get('/', async (c) => c.json(await payload(c)))

  /* ---------- Configurations ---------- */
  .patch('/', async (c) => {
    const { userId } = c.get('user');
    const changes = await body(c, sectionsSchema, MAX_CONFIG);
    const { id, config } = await active(c);
    if (changes.addons) {
      const known = new Set([...(await listConnections(c.env.DB, userId)).map((row) => row.id), ...config.addons.map((entry) => entry.id)]);
      if (changes.addons.some((entry) => !known.has(entry.id))) throw new AppError('invalid_input', 'One of these add-ons is not connected.');
    }
    await db.saveConfig(c.env.DB, userId, id, withoutStrays({ ...config, ...changes }), 'edit');
    return c.json(await payload(c));
  })
  .post('/configs', async (c) => {
    const { userId } = c.get('user');
    const input = await body(c, configName.extend({ from: configId.shape.id.nullable().default(null) }));
    const { config } = input.from ? await db.getConfig(c.env.DB, userId, input.from) : await active(c);
    await db.createConfig(c.env.DB, userId, input.name, config, true);
    return c.json(await payload(c), 201);
  })
  .patch('/configs/:id', async (c) => {
    await db.renameConfig(c.env.DB, c.get('user').userId, params(c, configId).id, (await body(c, configName)).name);
    return c.json(await payload(c));
  })
  .post('/configs/:id/activate', async (c) => {
    await db.activateConfig(c.env.DB, c.get('user').userId, params(c, configId).id);
    return c.json(await payload(c));
  })
  .delete('/configs/:id', async (c) => {
    await db.deleteConfig(c.env.DB, c.get('user').userId, params(c, configId).id);
    return c.json(await payload(c));
  })
  .get('/configs/:id/versions', async (c) => c.json(await db.listVersions(c.env.DB, c.get('user').userId, params(c, configId).id)))
  .delete('/configs/:id/versions', async (c) => {
    await db.forgetVersions(c.env.DB, c.get('user').userId, params(c, configId).id);
    return c.body(null, 204);
  })
  .post('/configs/:id/versions/:version/restore', async (c) => {
    const { id, version } = params(c, configId.extend({ version: z.coerce.number().int().positive() }));
    await db.restoreVersion(c.env.DB, c.get('user').userId, id, version);
    return c.json(await payload(c));
  })
  .get('/configs/:id/export', async (c) => {
    const { userId } = c.get('user');
    const stored = await db.getConfig(c.env.DB, userId, params(c, configId).id);
    c.header('content-disposition', 'attachment; filename="sofiflix-engine.json"');
    return c.json(await exportConfig(c.env, userId, stored));
  })
  .post('/import', limitLookups, async (c) => {
    const { userId } = c.get('user');
    const file = await body(c, importSchema, MAX_CONFIG);
    const { config, missing } = await readImport(c.env, userId, file);
    // Always a new configuration, so an import never overwrites anything.
    await db.createConfig(c.env.DB, userId, file.name, config, true);
    return c.json({ payload: await payload(c), missing } satisfies ImportResult, 201);
  })

  /* ---------- Services ---------- */
  .put('/services/:id', limitLookups, async (c) => {
    const { userId } = c.get('user');
    const { id } = params(c, serviceId);
    const { key } = await body(c, z.object({ key: z.string().trim().min(1).max(400) }));
    const { name, connect } = SERVICES[id];
    // Only a key the service accepts is stored.
    const credential = await connect(key);
    await saveConnection(c.env.DB, userId, { id, kind: id, name, config: '{}', credentialsEnc: await seal(c.env.ENCRYPTION_KEY, credentialContext(userId, id), credential) });
    await account(c, id);
    return c.json(await payload(c));
  })
  .get('/services/:id/account', async (c) => c.json(await account(c, params(c, serviceId).id)))
  .delete('/services/:id', async (c) => {
    await deleteConnection(c.env.DB, c.get('user').userId, params(c, serviceId).id);
    return c.json(await payload(c));
  })

  /* ---------- Add-ons ---------- */
  .get('/marketplace', async (c) => {
    const { refresh } = query(c, z.object({ refresh: z.literal('1').optional() }));
    return c.json(await readMarketplace((await active(c)).config.directories, c.env, refresh === '1'));
  })
  .post('/addons/inspect', limitLookups, async (c) => {
    const input = await body(c, z.object({ link }));
    return c.json(await inspectAddon(c.env, c.get('user').userId, (await active(c)).config, input.link));
  })
  .post('/addons', limitLookups, async (c) => {
    const { userId } = c.get('user');
    const input = await body(c, z.object({ link, values: values.nullable().default(null) }));
    const id = await connectAddon(c.env, userId, (await active(c)).config, input.link, input.values);
    // Read again, because contacting the add-on takes a while and other changes may have been saved since.
    const current = await active(c);
    await db.saveConfig(c.env.DB, userId, current.id, withAddon(current.config, id), 'edit');
    return c.json(await payload(c), 201);
  })
  .get('/addons/:id/setup', async (c) => c.json(await addonSetup(c.env, c.get('user').userId, params(c, addonId).id)))
  .put('/addons/:id', limitLookups, async (c) => {
    const change = await body(c, z.object({ link: link.optional(), values: values.optional() }));
    await changeAddon(c.env, c.get('user').userId, (await active(c)).config, params(c, addonId).id, change);
    return c.json(await payload(c));
  })
  .post('/addons/:id/check', limitLookups, async (c) => {
    await checkAddon(c.env, c.get('user').userId, params(c, addonId).id);
    return c.json(await payload(c));
  });
