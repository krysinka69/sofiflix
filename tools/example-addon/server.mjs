/*
 * A small add-on that follows Stremio's documented protocol. It works in Sofiflix,
 * in Stremio and in anything else that speaks it, and shows what your own add-on
 * needs: a manifest, and a list of streams for an IMDb id.
 *
 *   npm run example-addon      then add http://127.0.0.1:7010/demo/manifest.json
 *
 * http://127.0.0.1:7010/settings/manifest.json is a second one. It lists settings
 * in its manifest, which the app shows as a form, and it also sends subtitles.
 *
 * Every title here is under a Creative Commons licence, and every link is real.
 */
import { createServer } from 'node:http';

const PORT = 7010;
const archive = (item, file) => `https://archive.org/download/${item}/${file.split('/').map(encodeURIComponent).join('/')}`;

const manifest = {
  id: 'example.sofiflix.open-films', version: '1.0.0', name: 'Open films', description: 'Creative Commons films by Blender, and the independent show Pioneer One.',
  resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [],
};

/** `config` is part of the protocol: the app asks these questions and puts the answers in the address. */
const withSettings = {
  ...manifest, id: 'example.sofiflix.settings', name: 'Open films with settings', description: 'The same films, with subtitles and a few settings to try out. Any password works.', resources: ['stream', 'subtitles'],
  behaviorHints: { configurable: true, configurationRequired: true },
  config: [
    { key: 'word', type: 'password', title: 'Password', required: true },
    { key: 'language', type: 'select', title: 'Subtitle language', options: ['English', 'Czech'], default: 'English' },
    { key: 'torrents', type: 'checkbox', title: 'Also list torrents' },
  ],
};
const LINES = { English: ['[Birds are singing]', '[A very large rabbit yawns]'], Czech: ['[Ptáci zpívají]', '[Velmi velký králík zívá]'] };
const subtitleFile = (language) => `1\n00:00:01,000 --> 00:00:08,000\n${LINES[language][0]}\n\n2\n00:00:12,000 --> 00:00:30,000\n${LINES[language][1]}\n`;

const video = (name, url, filename, videoSize) => ({ name, description: filename, url, behaviorHints: { filename, videoSize } });
const torrent = (name, infoHash, fileIdx, description) => ({ name, infoHash, fileIdx, description });

/** Links on the add-on's own address, which lead on to the video. Add-ons that need a sign-in work this way. */
const redirects = {
  'sintel-2k': archive('Sintel', 'sintel-2048-stereo.mp4'),
  'tears-page': 'http://127.0.0.1:7010/demo/page',
};

const streams = (base) => ({
  // Big Buck Bunny
  'movie/tt1254207': [
    video('Archive', archive('BigBuckBunny_124', 'Content/big_buck_bunny_720p_surround.mp4'), 'Big.Buck.Bunny.2008.720p.WEB-DL.AAC.H.264.mp4', 61_878_609),
    torrent('Torrent 1080p', 'dd8255ecdc7ca55fb0bbf81323d87062db1f6d1c', 1, 'Big Buck Bunny 🇬🇧\n👤 80 💾 276 MB'),
    torrent('Torrent', 'b63eaa9720ee797667ef58ea35ef7d81ab5d1c16', null, 'Big Buck Bunny, Internet Archive copy\n👤 3'),
  ],
  // Sintel
  'movie/tt1727587': [
    { name: 'Redirect', description: 'Sintel.2010.1080p.WEB-DL.AAC.H.264.mp4', url: `${base}/play/sintel-2k`, behaviorHints: { filename: 'Sintel.2010.1080p.WEB-DL.AAC.H.264.mp4', videoSize: 282_690_045 } },
    video('Archive', archive('Sintel', 'sintel-2048-stereo_512kb.mp4'), 'Sintel.2010.240p.WEB-DL.AAC.mp4', 77_410_288),
    torrent('Torrent', '08ada5a7a6183aae1e09d831df6748d566095a10', null, 'Sintel 🇬🇧 🇩🇪 🇫🇷 🇪🇸\n👤 60 💾 129 MB'),
  ],
  // Tears of Steel
  'movie/tt2285752': [
    video('Archive', archive('Tears-of-Steel', 'tears_of_steel_1080p.mp4'), 'Tears.of.Steel.2012.360p.WEB-DL.AAC.H.264.mp4', 76_119_705),
    { name: 'Broken on purpose', description: 'Leads to a page instead of a video, to show the error message', url: `${base}/play/tears-page` },
  ],
  // Pioneer One, one entry per episode
  'series/tt1748166:1:1': [video('Archive', archive('pioneer-one', 'data/season 1/01.mp4'), 'Pioneer.One.S01E01.480p.WEB-DL.AAC.H.264.mp4', 179_548_652)],
  'series/tt1748166:1:2': [video('Archive', archive('pioneer-one', 'data/season 1/02.mp4'), 'Pioneer.One.S01E02.480p.WEB-DL.AAC.H.264.mp4', 222_822_931)],
  'series/tt1748166:1:3': [video('Archive', archive('pioneer-one-ep.-3-alone-in-the-night', 'PIONEER ONE Ep.3 Alone in the Night.mp4'), 'Pioneer.One.S01E03.720p.WEB-DL.AAC.H.264.mp4', 489_702_452)],
  'series/tt1748166:1:4': [video('Archive', archive('pioneer-one-ep.-4-triangular-diploma', 'PIONEER ONE Ep.4 Triangular Diploma.mp4'), 'Pioneer.One.S01E04.720p.WEB-DL.AAC.H.264.mp4', 519_616_399)],
  'series/tt1748166:1:5': [video('Archive', archive('pioneer-one-ep.-5-sea-change', 'PIONEER ONE Ep.5 Sea Change.mp4'), 'Pioneer.One.S01E05.720p.WEB-DL.AAC.H.264.mp4', 581_477_532)],
  'series/tt1748166:1:6': [video('Archive', archive('pioneer-one-ep.-6-war-of-the-world-3mp-4_202608', 'PIONEER ONE Ep.6 War of the World3mp4.mp4'), 'Pioneer.One.S01E06.720p.WEB-DL.AAC.H.264.mp4', 682_324_078)],
});

createServer((request, response) => {
  const { pathname } = new URL(request.url ?? '/', 'http://x');
  const json = (body, status = 200) => { response.writeHead(status, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); response.end(JSON.stringify(body)); };
  // Everything before the resource is the add-on's configuration: "/demo", "/settings" or "/settings/{answers}".
  const [, config = '', rest = ''] = /^((?:\/[^/]+)*?)(\/(?:manifest|stream|subtitles|play|page|words)(?:[./].*|$))/.exec(pathname) ?? [];
  let answers = {};
  try { answers = JSON.parse(decodeURIComponent(config.split('/')[2] ?? '{}')); } catch { return json({ err: 'bad configuration' }, 400); }
  const isSettings = config.startsWith('/settings');
  // The answers can hold a password, so they stay out of the log.
  console.log(request.method, config.split('/')[1] ?? '', decodeURIComponent(rest));

  if (rest === '/manifest.json') return json(!isSettings ? manifest : answers.word ? { ...withSettings, behaviorHints: { configurable: true }, config: undefined } : withSettings);
  const [, resource, type, id] = /^\/(stream|subtitles)\/(movie|series)\/([^/]+?)(?:\/[^/]+)?(?:\.json)?$/.exec(rest) ?? [];
  const title = `${type}/${decodeURIComponent(id ?? '')}`;
  if (resource === 'stream') return json({ streams: (streams(`http://127.0.0.1:${PORT}${config}`)[title] ?? []).filter((stream) => !isSettings || stream.url || answers.torrents) });
  if (resource === 'subtitles') return json({ subtitles: isSettings && title === 'movie/tt1254207' ? [{ id: '1', lang: answers.language === 'Czech' ? 'cze' : 'eng', url: `http://127.0.0.1:${PORT}/words/${answers.language ?? 'English'}` }] : [] });
  const language = /^\/words\/(\w+)$/.exec(rest)?.[1];
  if (language && Object.hasOwn(LINES, language)) { response.writeHead(200, { 'content-type': 'application/x-subrip; charset=utf-8' }); return response.end(subtitleFile(language)); }
  const target = redirects[/^\/play\/([\w-]+)$/.exec(rest)?.[1] ?? ''];
  if (target) { response.writeHead(302, { location: target }); return response.end(); }
  if (rest === '/page') { response.writeHead(200, { 'content-type': 'text/html' }); return response.end('<p>Not a video</p>'); }
  return json({ err: 'not found' }, 404);
}).listen(PORT, '127.0.0.1', () => console.log(`Example add-ons: http://127.0.0.1:${PORT}/demo/manifest.json and http://127.0.0.1:${PORT}/settings/manifest.json`));
