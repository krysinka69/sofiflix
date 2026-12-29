import { webcrypto } from 'node:crypto';

/*
 * Reads a setup from one Sofiflix database and puts it into another Sofiflix through
 * its normal addresses, so everything is checked and encrypted there as if typed in.
 */
const OWNER = 'owner';

/** The reading half of apps/api/src/lib/crypto.ts. */
async function unseal(secret, context, sealed) {
  const key = await webcrypto.subtle.importKey('raw', Buffer.from(secret, 'base64'), 'AES-GCM', false, ['decrypt']);
  const bytes = Buffer.from(sealed, 'base64url');
  const plain = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: Buffer.from(context) }, key, bytes.subarray(12));
  return Buffer.from(plain).toString('utf8');
}

/** Premiumize's entry also says how its key is sent, which the other side finds out for itself. */
const keyOf = (stored) => (stored.startsWith('{') ? JSON.parse(stored).apiKey : stored);

/** `query` runs one statement and returns its rows. */
export async function readSetup(query, secret) {
  const [preferences] = await query(`SELECT data, tmdb_token_enc FROM preferences WHERE user_id = '${OWNER}'`);
  const rows = await query(`SELECT id, kind, name, config, credentials_enc FROM providers WHERE user_id = '${OWNER}' AND credentials_enc IS NOT NULL`);
  const configs = await query(`SELECT name, data FROM engine_configs WHERE user_id = '${OWNER}' ORDER BY active, created_at`);
  const open = (row) => unseal(secret, `provider:${OWNER}:${row.id}`, row.credentials_enc);

  const addons = new Map();
  const used = new Set(configs.flatMap(({ data }) => JSON.parse(data).addons.map(({ id }) => id)));
  for (const row of rows.filter(({ kind, id }) => kind === 'stremio-addon' && used.has(id))) {
    const { manifest } = JSON.parse(row.config);
    addons.set(row.id, { id: row.id, name: row.name, manifestId: manifest?.manifestId ?? '', host: manifest?.host ?? '', link: await open(row) });
  }
  return {
    tmdb: preferences?.tmdb_token_enc ? await unseal(secret, `tmdb:${OWNER}`, preferences.tmdb_token_enc) : null,
    preferences: JSON.parse(preferences?.data ?? '{}'),
    services: await Promise.all(rows.filter(({ kind }) => kind !== 'stremio-addon').map(async (row) => ({ id: row.id, name: row.name, key: keyOf(await open(row)) }))),
    // The one in use comes last, because each import switches to what it brought.
    configs: configs.map(({ name, data }) => {
      const config = JSON.parse(data);
      return { app: 'nuvio', kind: 'engine-config', name, config, addons: config.addons.flatMap(({ id }) => addons.get(id) ?? []) };
    }),
  };
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** Signs in and returns a function that asks the other Sofiflix for something. */
export async function signIn(address, password, send = fetch) {
  const { origin, protocol } = new URL(address);
  if (protocol !== 'https:') throw new Error('The address has to start with https://, because keys are sent to it.');
  let cookie = '';
  const request = async (path, method = 'GET', body = undefined) => {
    const init = {
      method, redirect: 'error', headers: { origin, 'x-requested-with': 'fetch', ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(90_000),
    };
    let response;
    // Everything but an import can be repeated safely when the connection drops.
    for (let left = path === '/engine/import' ? 0 : 3; !response; left--) {
      response = await send(`${origin}/api${path}`, init).catch(() => null);
      if (!response && left <= 0) throw new Error('The connection dropped. Run this again.');
      if (!response) await pause(1500);
    }
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const text = await response.text();
    const reply = text && response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : null;
    if (!response.ok) throw Object.assign(new Error(reply?.error?.message ?? `The site answered with ${response.status}.`), { status: response.status });
    return reply;
  };
  await request('/session', 'POST', { password });
  return request;
}

/** Returns the add-ons that could not be connected, with the reason. `say` reports each finished part. */
export async function copySetup(setup, request, say) {
  if (setup.tmdb) {
    await request('/settings/tmdb', 'PUT', { token: setup.tmdb });
    say('TMDB key');
  }
  for (const { id, name, key } of setup.services) {
    await request(`/engine/services/${id}`, 'PUT', { key });
    say(`${name} key`);
  }
  const { preferences } = await request('/settings');
  const known = Object.fromEntries(Object.entries(setup.preferences).filter(([name]) => name in preferences));
  if (Object.keys(known).length) await request('/settings/preferences', 'PATCH', known);

  const { active: before } = await request('/engine');
  const missing = [];
  let current = before;
  for (const file of setup.configs) {
    const result = await request('/engine/import', 'POST', file);
    missing.push(...result.missing);
    current = result.payload.active;
    say(`${current.config.addons.length} of ${file.config.addons.length} add-ons, with your filters and sorting`);
  }
  // An empty configuration that was there before is replaced. One with add-ons stays next to the new one.
  if (current.id !== before.id && !before.config.addons.length) {
    await request(`/engine/configs/${before.id}`, 'DELETE');
    await request(`/engine/configs/${current.id}`, 'PATCH', { name: setup.configs.at(-1).name });
  }
  return missing;
}
