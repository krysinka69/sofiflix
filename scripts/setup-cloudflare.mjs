/*
 * One-time Cloudflare setup. Safe to run again: it only creates what is missing
 * and never replaces a secret that is already set.
 */
import { randomBytes } from 'node:crypto';
import { WEB, ask, askJson, fail, online, readOnline, requireLogin, run, saveOnline, step, wrangler } from './lib.mjs';

requireLogin();

step('Database');
if (!readOnline().d1) {
  const find = () => askJson(['d1', 'list', '--json']).find((database) => database.name === 'sofiflix');
  if (!find()) wrangler(['d1', 'create', 'sofiflix', '--no-update-config']);
  const id = find()?.uuid ?? fail('The database was not found after creating it.');
  saveOnline({ d1: id });
  console.log('Saved the database id in apps/api/.cloudflare.json.');
} else console.log('Already configured.');

step('Cache');
if (!readOnline().kv) {
  const find = () => askJson(['kv', 'namespace', 'list']).find((namespace) => namespace.title === 'sofiflix-cache');
  if (!find()) wrangler(['kv', 'namespace', 'create', 'sofiflix-cache', '--no-update-config']);
  const id = find()?.id ?? fail('The cache was not found after creating it.');
  saveOnline({ kv: id });
  console.log('Saved the cache id in apps/api/.cloudflare.json.');
} else console.log('Already configured.');

const config = online();

step('Database tables');
wrangler(['d1', 'migrations', 'apply', 'sofiflix', '--remote', ...config]);

// Secrets can only be added to a worker that exists. Until a password is set, the API refuses every sign-in.
step('API worker');
wrangler(['deploy', ...config]);

step('Secrets');
const secrets = askJson(['secret', 'list', '--format', 'json']).map((secret) => secret.name);
if (secrets.includes('ENCRYPTION_KEY')) console.log('ENCRYPTION_KEY is already set.');
else {
  const saved = ask(['secret', 'put', 'ENCRYPTION_KEY'], { input: randomBytes(32).toString('base64') });
  if (saved === null) fail('ENCRYPTION_KEY could not be saved.');
  console.log('Generated and saved ENCRYPTION_KEY.');
}
if (secrets.includes('OWNER_PASSWORD')) console.log('OWNER_PASSWORD is already set.');
else if (!process.stdin.isTTY) {
  console.log('OWNER_PASSWORD is not set yet. Nobody can sign in until it is: npm exec -w @sofiflix/api -- wrangler secret put OWNER_PASSWORD');
} else {
  console.log('Choose the password you will sign in with. Use at least 10 characters; a shorter one is refused by the app.');
  wrangler(['secret', 'put', 'OWNER_PASSWORD']);
}
if (!secrets.includes('TMDB_ACCESS_TOKEN')) console.log('No TMDB key is set. Enter it in Settings after signing in, or run: npm exec -w @sofiflix/api -- wrangler secret put TMDB_ACCESS_TOKEN');

step('Website');
if (ask(['pages', 'deployment', 'list', '--project-name', 'sofiflix'], { cwd: WEB }) === null) {
  wrangler(['pages', 'project', 'create', 'sofiflix', '--production-branch', 'main'], { cwd: WEB });
} else console.log('The Pages project already exists.');

console.log('\nSetup is complete. The ids are in apps/api/.cloudflare.json, which is not committed.');
run('npm', ['run', 'deploy']);
