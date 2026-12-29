/* Checks everything, then updates the database, the API and the website, in that order. */
import { WEB, online, requireLogin, run, step, wrangler } from './lib.mjs';

const config = online();
requireLogin();

step('Type checks, tests and production build');
run('npm', ['run', 'check']);
step('Database tables');
wrangler(['d1', 'migrations', 'apply', 'sofiflix', '--remote', ...config]);
step('API worker');
wrangler(['deploy', ...config]);
step('Website');
wrangler(['pages', 'deploy', '--branch', 'main'], { cwd: WEB });
