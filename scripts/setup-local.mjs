/* Prepares local development: secrets in apps/api/.dev.vars (never committed) and a local database. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, writeFileSync } from 'node:fs';

const file = new URL('../apps/api/.dev.vars', import.meta.url);
if (existsSync(file)) {
  console.log('Keeping the existing apps/api/.dev.vars.');
} else {
  writeFileSync(file, [
    '# Local development only. Not used in production and never committed.',
    `OWNER_PASSWORD="${randomBytes(12).toString('base64url')}"`,
    `ENCRYPTION_KEY="${randomBytes(32).toString('base64')}"`,
    '# Optional here: the key can also be entered in Settings.',
    'TMDB_ACCESS_TOKEN=""',
    'ALLOWED_ORIGINS="http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:8788"',
    '',
  ].join('\n'), { mode: 0o600 });
  console.log('Created apps/api/.dev.vars. Your local sign-in password is in that file, as OWNER_PASSWORD.');
}
const result = spawnSync('npm', ['run', 'db:migrate:local'], { stdio: 'inherit', cwd: new URL('..', import.meta.url), env: { ...process.env, CI: '1' } });
if (result.status) process.exit(result.status);
console.log('\nReady. Run "npm run dev" and open http://127.0.0.1:5173\nWithout a TMDB key, "npm run dev:fixtures" shows sample titles instead.');
