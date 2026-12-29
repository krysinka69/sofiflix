import { describe, expect, it } from 'vitest';
import { addonAddress, addonVideoId, isPublicLink, offers, parseManifest, readOptions, withOptions } from '../src/addons/stremio/protocol';
import { sizeIn, toCandidate } from '../src/addons/stremio/streams';
import type { DiscoveryRequest } from '../src/addons/types';

const HASH = '0123456789abcdef0123456789abcdef01234567';
const read = (stream: unknown, episodes: { season: number; episode: number }[] = []) => toCandidate(stream, { env: {}, title: 'Film', episodes, plays: null });

describe('addresses', () => {
  it('accepts the forms people copy', () => {
    const forms = ['stremio://a.example.org/x/manifest.json', 'https://a.example.org/x/manifest.json', ' https://a.example.org/x/ '];
    expect(forms.map((form) => addonAddress(form, {}).href)).toEqual(Array(3).fill('https://a.example.org/x/manifest.json'));
    expect(addonAddress('https://a.example.org/manifest.json?key=1#top', {}).href).toBe('https://a.example.org/manifest.json?key=1');
  });
  it('allows this computer only in local development', () => {
    expect(() => addonAddress('http://127.0.0.1:7000/manifest.json', {})).toThrow();
    expect(addonAddress('http://127.0.0.1:7000/manifest.json', { ALLOW_LOCAL_ADDONS: 'true' }).port).toBe('7000');
    expect(() => addonAddress('http://192.168.1.4/manifest.json', { ALLOW_LOCAL_ADDONS: 'true' })).toThrow();
  });
});

describe('manifests', () => {
  const read = (raw: object) => parseManifest({ id: 'x', name: 'X', version: '1.0.0', ...raw }, 'x.example.org')!.manifest;

  it('describe what an add-on can do', () => {
    const manifest = read({
      description: 'About', types: ['movie', 'series'], idPrefixes: ['tt'], catalogs: [{ type: 'movie', id: 'top', name: 'Top' }, 'junk'], behaviorHints: { configurable: true, p2p: true, adult: false },
      resources: ['catalog', { name: 'stream', types: ['movie'], idPrefixes: ['tt', 'tmdb:'] }, { name: 'subtitles' }],
    });
    expect(manifest).toMatchObject({
      manifestId: 'x', name: 'X', version: '1.0.0', description: 'About', host: 'x.example.org', catalogs: [{ type: 'movie', name: 'Top' }], configurable: true, p2p: true, adult: false, configurationRequired: false,
      resources: [{ name: 'catalog', types: ['movie', 'series'], idPrefixes: ['tt'] }, { name: 'stream', types: ['movie'], idPrefixes: ['tt', 'tmdb:'] }, { name: 'subtitles', types: ['movie', 'series'] }],
    });
    expect([offers(manifest, 'stream', 'movie'), offers(manifest, 'stream', 'tv'), offers(manifest, 'subtitles', 'tv')]).toEqual([true, false, true]);
  });
  it('are read even when parts are wrong, but not when they are something else', () => {
    expect(read({ resources: ['stream', { nonsense: 1 }], types: 'movie', idPrefixes: null, behaviorHints: 'x', config: [{ title: 'has no key' }] })).toMatchObject({ resources: [{ name: 'stream', types: null }], options: [] });
    for (const other of [null, 'text', [], {}, { id: 'x' }]) expect(parseManifest(other, 'h')).toBeNull();
  });
  it('can list settings, which travel in the address as the SDK does it', () => {
    const { options } = read({ config: [{ key: 'token', type: 'password', title: 'Your key', required: true }, { key: 'hd', type: 'checkbox' }, { key: 'size', type: 'number' }, { key: 'lang', type: 'select', options: ['cs', 'en'], default: 'en' }] });
    expect(options.map((option) => [option.key, option.label, option.required])).toEqual([['token', 'Your key', true], ['hd', 'hd', false], ['size', 'size', false], ['lang', 'lang', false]]);
    const plain = new URL('https://a.example.org/manifest.json');
    const address = withOptions(plain, options, { token: 'a/b c', hd: 'on', size: '', lang: 'cs' });
    expect(address.href).toBe(`https://a.example.org/${encodeURIComponent('{"token":"a/b c","hd":"on","lang":"cs"}')}/manifest.json`);
    expect(readOptions(address)).toEqual({ base: 'https://a.example.org', values: { token: 'a/b c', hd: 'on', lang: 'cs' } });
    // A password that is left empty stays as it was.
    expect(readOptions(withOptions(address, options, { token: '', lang: 'en' })).values).toEqual({ token: 'a/b c', lang: 'en' });
    expect(() => withOptions(plain, options, {})).toThrow('Your key is required');
    expect(() => withOptions(plain, options, { token: 'x', size: 'big' })).toThrow('has to be a number');
    expect(() => withOptions(plain, options, { token: 'x', lang: 'xx' })).toThrow('unknown choice');
  });
  it('are only public when the address holds nothing else', () => {
    const forms = ['https://a.org/manifest.json', 'https://a.org/abcdef/manifest.json', 'https://a.org/manifest.json?key=1', 'https://a.org/%7B%7D/manifest.json'];
    expect(forms.map((form) => isPublicLink(new URL(form)))).toEqual([true, false, false, false]);
  });
});

describe('ids', () => {
  const info = ({ types = ['movie', 'series'], idPrefixes = ['tt'] }: { types?: string[]; idPrefixes?: string[] | null } = {}) => parseManifest({ id: 'x', name: 'X', resources: ['stream'], types, idPrefixes }, 'h')!.manifest;
  const show: DiscoveryRequest = {
    identity: { type: 'tv', tmdbId: 5, imdbId: 'tt55', tvdbId: 555, title: 'S', titles: ['S'], originalLanguage: 'en', year: 2020, runtimeMinutes: null }, season: 1, episode: 14, plays: null, imdbNumbering: async () => ({ season: 2, episode: 1 }),
  };
  const movie: DiscoveryRequest = { ...show, identity: { ...show.identity, type: 'movie' }, season: null, episode: null, imdbNumbering: async () => null };

  it('uses the numbering that belongs to each kind of id', async () => {
    expect(await addonVideoId(info(), 'stream', show)).toBe('tt55:2:1');
    expect(await addonVideoId(info({ idPrefixes: null }), 'stream', show)).toBe('tt55:2:1');
    expect(await addonVideoId(info({ idPrefixes: ['tmdb:'] }), 'stream', show)).toBe('tmdb:5:1:14');
    expect(await addonVideoId(info({ idPrefixes: ['tvdb:'] }), 'stream', show)).toBe('tvdb:555:2:1');
    expect(await addonVideoId(info({ idPrefixes: ['tmdb:', 'tt'] }), 'stream', movie)).toBe('tt55');
  });
  it('does not ask when there is no usable id or type', async () => {
    const noImdb = { ...movie, identity: { ...movie.identity, imdbId: null } };
    await expect(addonVideoId(info(), 'stream', noImdb)).rejects.toThrow('Needs an IMDb id');
    await expect(addonVideoId(info({ idPrefixes: null }), 'stream', noImdb)).rejects.toThrow('Needs an IMDb id');
    await expect(addonVideoId(info({ idPrefixes: ['kitsu:'] }), 'stream', movie)).rejects.toThrow('own catalogue ids');
    await expect(addonVideoId(info({ types: ['movie'] }), 'stream', show)).rejects.toThrow('Has no shows');
  });
});

describe('streams', () => {
  it('reads details from the file name, then from the text', () => {
    expect(read({ infoHash: HASH.toUpperCase(), fileIdx: 3, name: 'Addon\n4k DV', title: 'Film.2020.2160p.WEB-DL.DDP5.1.Atmos.DV.H.265-GRP.mkv\n👤 12 💾 18.4 GB ⚙️ Site\n🇬🇧 / 🇨🇿' })).toMatchObject({
      location: { kind: 'torrent', infoHash: HASH, fileIndex: 3 }, fileName: 'Film.2020.2160p.WEB-DL.DDP5.1.Atmos.DV.H.265-GRP.mkv', resolution: 2160, quality: 'WEB-DL',
      videoCodec: 'HEVC', audio: ['Dolby Atmos', 'Dolby Digital Plus'], channels: ['5.1'], hdr: ['Dolby Vision'], releaseGroup: 'GRP', availability: null, sizeBytes: 18_400_000_000, seeders: 12, languages: ['en', 'cs'], container: 'mkv', playability: 'uncertain',
    });
    // The real reply of Stremio's Public Domain Movies add-on.
    expect(read({ infoHash: HASH, title: '💾 1.51 GB', fileIdx: 0, name: '1080p' })).toMatchObject({ title: 'Film', fileName: null, resolution: 1080, sizeBytes: 1_510_000_000, playability: 'uncertain' });
  });

  it('judges direct links by what a browser can do', () => {
    const url = 'https://cdn.example.org/v/1';
    expect(read({ url: `${url}.mp4` })).toMatchObject({ playability: 'playable', container: 'mp4', location: { kind: 'own' } });
    expect(read({ url: `${url}.m3u8`, name: '720p' })).toMatchObject({ playability: 'playable', resolution: 720 });
    expect(read({ url, behaviorHints: { notWebReady: true } })).toMatchObject({ playability: 'uncertain' });
    expect(read({ url, name: '1080p DDP5.1' })).toMatchObject({ playability: 'uncertain', note: expect.stringContaining('without sound') });
    expect(read({ url, behaviorHints: { notWebReady: true, proxyHeaders: { request: { Referer: 'x' } } } })).toMatchObject({ playability: 'unsupported', openable: false, note: expect.stringContaining('headers') });
    expect(read({ url: 'http://cdn.example.org/a.mp4' })).toMatchObject({ playability: 'unsupported', openable: false });
    expect(read({ url: `${url}.mp4`, name: '[RD download] 1080p' })).toMatchObject({ availability: 'uncached', playability: 'uncertain' });
    expect(read({ url: `${url}.mp4`, name: '[RD+] 1080p' })).toMatchObject({ availability: 'cached', playability: 'playable' });
    expect(read({ url: `${url}.mp4`, name: '1080p' })).toMatchObject({ availability: 'direct' });
  });

  it('reads old torrent hashes, and keeps the add-on’s own words', () => {
    expect(read({ infoHash: 'AERUKZ4JVPG66AJDIVTYTK6N54ASGRLH', name: 'Name', description: 'Line 1\nLine 2' })).toMatchObject({ location: { infoHash: HASH }, text: { title: 'Name', body: 'Line 1\nLine 2' } });
  });

  it('turns magnet links, YouTube and web pages into the right kind', () => {
    expect(read({ url: `magnet:?xt=urn:btih:${HASH}&dn=x` })?.location).toMatchObject({ kind: 'torrent', infoHash: HASH });
    expect(read({ ytId: 'abcDEF12345' })?.location).toEqual({ kind: 'external', url: 'https://www.youtube.com/watch?v=abcDEF12345' });
    expect(read({ name: 'Shop', externalUrl: 'https://shop.example.org/f' })).toMatchObject({ title: 'Shop', location: { kind: 'external' } });
  });

  it('drops what does not fit the protocol', () => {
    for (const bad of [null, 'x', {}, { infoHash: 'short' }, { externalUrl: 'javascript:alert(1)' }, { externalUrl: 'stremio:///detail/movie/tt1' }, { nzbUrl: 'https://x.org/a.nzb' }]) expect(read(bad)).toBeNull();
  });

  it('notices a file for another episode', () => {
    const wanted = [{ season: 1, episode: 14 }, { season: 2, episode: 1 }];
    const name = (file: string) => read({ url: 'https://cdn.example.org/1.mp4', behaviorHints: { filename: file } }, wanted);
    expect(name('Show.S02E01.720p.mp4')).toMatchObject({ playability: 'playable', matchScore: 1 });
    expect(name('Show.S02E05.720p.mp4')).toMatchObject({ playability: 'uncertain', note: expect.stringContaining('different episode'), matchScore: 0.2 });
  });

  it('reads sizes in both unit systems', () => {
    expect(['💾 700 MB', '1,5 GB', '2 GiB', 'none'].map(sizeIn)).toEqual([700_000_000, 1_500_000_000, 2_147_483_648, null]);
  });
});
