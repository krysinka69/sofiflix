/*
 * A stand-in for the Premiumize API, for local development and UI checks only.
 * `npm run dev:fixtures` compiles its address into the worker; a normal build always talks to www.premiumize.me.
 *
 * Every video link leads to a freely available film or test stream, whatever the
 * file is called, so that playback can be tried without an account.
 */
const FILM = 'https://archive.org/download/his_girl_friday/his_girl_friday_512kb.mp4';
const GB = 1e9;
let next = 100;
const now = () => Math.floor(Date.now() / 1000);

let transfers = [
  { id: 't1', name: 'Holiday video.mp4', status: 'running', progress: 0.42, message: '3.1 MB/s' },
  { id: 't2', name: 'Lecture recording.mp4', status: 'finished', progress: 1, message: null },
  { id: 't3', name: 'Old archive.zip', status: 'error', progress: 0, message: 'The link does not work any more.' },
];

const ok = (data = {}) => ({ status: 'success', ...data });

const routes = {
  '/account/info': () => ok({ customer_id: '123456789', premium_until: now() + 86400 * 214, limit_used: 0.37, space_used: 41.6 * GB }),
  // "Holds" any torrent whose hash starts with an even hex digit.
  '/cache/check': (params) => { const items = [params['items[]'] ?? []].flat(); const held = items.map((hash) => /^[02468ace]/i.test(hash)); return ok({ response: held, transcoded: held.map((yes) => yes || null), filename: items.map(() => null), filesize: items.map(() => null) }); },
  '/transfer/directdl': () => ok({ content: [{ path: 'Sample/Sample.film.mp4', size: 0.5 * GB, link: FILM, stream_link: FILM, transcode_status: 'good_as_is' }] }),
  '/transfer/list': () => ok({ transfers: transfers.map((t) => { if (t.status === 'running') t.progress = Math.min(1, t.progress + 0.01); return t; }) }),
  '/transfer/create': ({ src }) => { const id = `t${next++}`; transfers.unshift({ id, name: decodeURIComponent(src.split('/').at(-1) || src), status: 'queued', progress: 0, message: null }); return ok({ id }); },
};

/** Any key that starts with "sample" is accepted. */
export function answerPremiumize(path, params) {
  if (!params.apikey?.startsWith('sample')) return { status: 'error', message: 'this is sample mode, so your own account cannot be used here. Start the app with "npm run dev" instead.' };
  return routes[path]?.(params) ?? { status: 'error', message: 'Unknown method.' };
}
