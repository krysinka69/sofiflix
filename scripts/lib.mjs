import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));
export const API = `${ROOT}apps/api`;
export const WEB = `${ROOT}apps/web`;
const WRANGLER = `${ROOT}node_modules/.bin/wrangler`;

/** The ids of your database and cache, and the address of your site. Kept apart, so they are never committed. */
const ONLINE = `${API}/.cloudflare.json`;
export const readOnline = () => (existsSync(ONLINE) ? JSON.parse(readFileSync(ONLINE, 'utf8')) : {});
export const saveOnline = (values) => writeFileSync(ONLINE, `${JSON.stringify({ ...readOnline(), ...values }, null, 2)}\n`);

/** Writes the settings with the real ids next to the committed ones, and returns what Wrangler needs to use them. */
export function online() {
  const { d1, kv } = readOnline();
  if (!d1 || !kv) fail('Cloudflare is not set up yet. Run "npm run setup:cloudflare" first.');
  let config = readFileSync(`${API}/wrangler.jsonc`, 'utf8');
  // With their names, because the ids for local data stay all zeros.
  for (const [zeros, real] of [['"database_id": "00000000-0000-0000-0000-000000000000"', `"database_id": "${d1}"`], ['"id": "00000000000000000000000000000000"', `"id": "${kv}"`]]) {
    if (!config.includes(zeros)) fail(`apps/api/wrangler.jsonc should contain ${zeros}.`);
    config = config.replace(zeros, real);
  }
  writeFileSync(`${API}/wrangler.online.jsonc`, config);
  return ['--config', 'wrangler.online.jsonc'];
}

export function fail(message) {
  console.error(`\n${message}`);
  process.exit(1);
}
export const step = (text) => console.log(`\n→ ${text}`);

/** Runs a command the user can watch and answer. Stops the script if it fails. */
export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: ROOT, ...options });
  if (result.status !== 0) fail(`"${[command.split('/').at(-1), ...args].join(' ')}" did not finish. Nothing after it was run.`);
}
export const wrangler = (args, options = {}) => run(WRANGLER, args, { cwd: API, ...options });

/** Runs Wrangler quietly and returns its output, or null if it failed. */
export function ask(args, options = {}) {
  const result = spawnSync(WRANGLER, args, { cwd: API, encoding: 'utf8', ...options });
  return result.status === 0 ? result.stdout : null;
}
export function askJson(args) {
  const text = ask(args);
  const start = text?.search(/[[{]/) ?? -1;
  if (start < 0) fail(`Wrangler gave no usable answer to "${args.join(' ')}".`);
  return JSON.parse(text.slice(start));
}

export function requireLogin() {
  const answer = ask(['whoami']);
  if (!answer || /not authenticated/i.test(answer)) fail('You are not signed in to Cloudflare. Run "npx wrangler login" first, then start this again.');
}
