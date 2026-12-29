/* Copies the setup on this computer to the Sofiflix online: keys, add-ons, filters and preferences. Not what was watched. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { Writable } from 'node:stream';
import { parseEnv } from 'node:util';
import { copySetup, readSetup, signIn } from './copy-setup.mjs';
import { API, fail, readOnline, step } from './lib.mjs';

const args = process.argv.slice(2);
const address = args.find((arg) => !arg.startsWith('--')) ?? readOnline().site ?? fail('Say where your Sofiflix is: npm run copy:online -- https://movies.example.com');
const FOLDER = `${API}/.wrangler/state/v3/d1/miniflare-D1DatabaseObject`;

function openLocal() {
  const files = readdirSync(FOLDER).filter((name) => name.endsWith('.sqlite') && name !== 'metadata.sqlite')
    .map((name) => `${FOLDER}/${name}`).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  for (const file of files) {
    const db = new DatabaseSync(file, { readOnly: true });
    if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'engine_configs'").get()) return db;
    db.close();
  }
  return fail('There is no setup on this computer yet.');
}

function askHidden(question) {
  if (!process.stdin.isTTY) return Promise.resolve('');
  process.stdout.write(question);
  const lines = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: true });
  return new Promise((resolve) => { lines.question('', (answer) => { lines.close(); console.log(); resolve(answer); }); });
}

async function enter(password) {
  try {
    return await signIn(address, password);
  } catch (error) {
    if (error.status !== 403) throw error;
    const typed = await askHidden('The password online is not the one on this computer. Type the online one (it stays hidden): ');
    if (!typed) throw error;
    return signIn(address, typed);
  }
}

try {
  const secrets = parseEnv(readFileSync(`${API}/.dev.vars`, 'utf8'));
  const db = openLocal();
  const setup = await readSetup(async (sql) => db.prepare(sql).all(), secrets.ENCRYPTION_KEY);
  db.close();
  setup.tmdb ??= secrets.TMDB_ACCESS_TOKEN || null;
  console.log(`On this computer: ${setup.tmdb ? 'a' : 'no'} TMDB key, ${setup.services.length} service key(s), ${setup.configs.at(-1)?.addons.length ?? 0} add-on(s).`);
  if (args.includes('--check')) process.exit(0);

  step(`Copying to ${new URL(address).host}`);
  const request = await enter(secrets.OWNER_PASSWORD);
  try {
    const missing = await copySetup(setup, request, (part) => console.log(`✓ ${part}`));
    for (const { name, reason } of missing) console.log(`✗ ${name}: ${reason}`);
    console.log(missing.length ? '\nDone, except for the add-ons above.' : '\nDone. Reload Sofiflix in your browser.');
  } finally {
    await request('/session', 'DELETE').catch(() => {});
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
