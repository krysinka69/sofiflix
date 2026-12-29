import { defaultConfig, type EngineConfig } from '@sofiflix/shared';
import { describe, expect, it } from 'vitest';
import { BLANK } from '../src/addons/types';
import { createPipeline } from '../src/engine/pipeline';
import type { Stream } from '../src/engine/stream';
import { assessOriginal } from '../src/lib/playability';
import { parseRelease } from '../src/lib/release';

const identity = { type: 'movie' as const, title: 'Film', originalLanguage: 'en', year: 2024, runtimeMinutes: 100 };
const film = { identity, season: null, episode: null };
const SERVICES = { premiumize: 'Premiumize', realdebrid: 'Real-Debrid', alldebrid: 'AllDebrid', torbox: 'TorBox' };
const GB = 1e9;

/** A stream as the engine sees it, described by its file name. */
function stream(fileName: string, over: Partial<Stream> & { from?: string; hash?: string; via?: keyof typeof SERVICES; index?: number | null } = {}): Stream {
  const { from = 'one', hash, via, index = null, ...rest } = over;
  const release = parseRelease(fileName);
  const names = Object.keys(SERVICES);
  return {
    ...BLANK, title: fileName, fileName, resolution: release.resolution, quality: release.quality, videoCodec: release.videoCodec, audio: release.audio, channels: release.channels, hdr: release.hdr,
    languages: release.languages, releaseGroup: release.releaseGroup, editions: release.editions, container: release.container, ...assessOriginal(release.container, release.videoCodec, release.audio),
    location: hash ? { kind: 'torrent', infoHash: hash.repeat(40), fileIndex: index, fileName, trackers: [] } : { kind: 'own', locator: `${from}/${fileName}` },
    addon: { id: from, name: from, position: ['one', 'two', 'three'].indexOf(from), pin: null, passthrough: false, ownText: false }, alsoFrom: [], score: 0,
    service: via ? { id: via, name: SERVICES[via], shortName: via, position: names.indexOf(via) } : null, availability: hash ? 'cached' : 'direct', action: 'play', ...rest,
  };
}
function run(streams: Stream[], change: (config: EngineConfig) => void = () => {}, { showAll = false, wanted = film as Parameters<typeof createPipeline>[1], sound = null as string | null } = {}) {
  const config = defaultConfig();
  change(config);
  const { streams: out, ...rest } = createPipeline(config, wanted, sound)(streams, showAll);
  return { ...rest, out, names: out.map((entry) => entry.fileName) };
}

const UHD = 'Film.2024.2160p.UHD.BluRay.REMUX.HEVC.DV.TrueHD.7.1-BIG.mkv';
const FHD = 'Film.2024.1080p.WEB-DL.H.264.AAC-MID.mp4';
const HD = 'Film.2024.720p.HDTV.H.264.AAC.CZ-LOW.mp4';
const CAM = 'Film.2024.1080p.HDCAM.H.264.AAC-BAD.mp4';
const all = () => [UHD, FHD, HD, CAM].map((name) => stream(name));

describe('filters', () => {
  it('remove nothing until something is chosen', () => {
    expect(run(all())).toMatchObject({ removed: [], out: { length: 4 } });
  });
  it('exclude, and say what each rule removed', () => {
    const { names, removed } = run(all(), ({ filters }) => { filters.attributes.quality.exclude = ['CAM']; filters.attributes.resolution.exclude = ['2160p']; });
    expect(names.sort()).toEqual([FHD, HD].sort());
    expect(removed).toEqual(expect.arrayContaining([{ reason: 'Resolution', count: 1 }, { reason: 'Quality', count: 1 }]));
  });
  it('require one of several values, which is strict about unknown ones', () => {
    const list = [...all(), stream('film.mp4')];
    expect(run(list, ({ filters }) => { filters.attributes.resolution.require = ['1080p', '720p']; }).names).not.toContain('film.mp4');
    expect(run(list, ({ filters }) => { filters.attributes.resolution.require = ['1080p', 'Unknown']; }).names).toContain('film.mp4');
  });
  it('keep preferred and required values apart', () => {
    const preferred = run(all(), ({ filters }) => { filters.attributes.resolution.prefer = ['720p']; });
    expect(preferred.names[0]).toBe(HD);
    expect(preferred.names).toHaveLength(4);
    expect(run(all(), ({ filters }) => { filters.attributes.resolution.require = ['720p']; }).names).toEqual([HD]);
  });
  it('judge links to streaming sites by their words and offer only', () => {
    const site = stream('Rakuten TV', { action: 'external', availability: 'external' });
    const left = (change: (config: EngineConfig) => void) => run([...all(), site], change).names.includes('Rakuten TV');
    expect(left(({ filters }) => { filters.attributes.resolution.require = ['1080p']; filters.keywords.require = ['film']; filters.limits.total = 1; })).toBe(true);
    expect(left(({ filters }) => { filters.keywords.exclude = ['rakuten']; })).toBe(false);
    expect(left(({ filters }) => { filters.attributes.availability.exclude = ['external']; })).toBe(false);
  });
  it('rescue what is always kept', () => {
    const { names } = run(all(), ({ filters }) => { filters.attributes.resolution.exclude = ['2160p', '720p']; filters.attributes.releaseGroup.keep = ['big']; });
    expect(names).toContain(UHD);
    expect(names).not.toContain(HD);
  });
  it.each<[string, (config: EngineConfig) => void, string[]]>([
    ['codec', ({ filters }) => { filters.attributes.videoCodec.exclude = ['HEVC']; }, [UHD]],
    ['HDR', ({ filters }) => { filters.attributes.hdr.exclude = ['Dolby Vision']; }, [UHD]],
    ['audio', ({ filters }) => { filters.attributes.audio.exclude = ['Dolby TrueHD']; }, [UHD]],
    ['channels', ({ filters }) => { filters.attributes.channels.exclude = ['7.1']; }, [UHD]],
    ['release group', ({ filters }) => { filters.attributes.releaseGroup.exclude = ['bad']; }, [CAM]],
    ['excluded words', ({ filters }) => { filters.keywords.exclude = ['hdcam', 'HDTV']; }, [CAM, HD]],
    ['required words', ({ filters }) => { filters.keywords.require = ['web-dl']; }, [UHD, HD, CAM]],
    ['excluded patterns', ({ filters }) => { filters.patterns.exclude = ['\\b(HD)?CAM\\b']; }, [CAM]],
    ['required patterns', ({ filters }) => { filters.patterns.require = ['/AAC/']; }, [UHD]],
  ])('work on %s', (_, change, gone) => {
    const { names } = run(all(), change);
    expect([...names, ...gone].sort()).toEqual([UHD, FHD, HD, CAM].sort());
  });
  it('leave out what cannot play, but not what plays without sound', () => {
    const silent = stream('Film.2024.1080p.WEB-DL.DDP5.1.H.264-X.mkv');
    expect(run([...all(), silent, stream('Film.2024.avi')], ({ filters }) => { filters.hideUnplayable = true; }).names).toEqual(expect.not.arrayContaining(['Film.2024.avi']));
    expect(run([silent], ({ filters }) => { filters.hideUnplayable = true; }).names).toHaveLength(1);
  });
  it('match whole words only', () => {
    expect(run([stream('Camelot.2024.1080p.mp4')], ({ filters }) => { filters.keywords.exclude = ['cam']; }).names).toHaveLength(1);
  });
  it('keep a file that also has another language', () => {
    const both = stream('Film.2024.1080p.CZ.ENG.mp4');
    expect(both.languages).toEqual(['en', 'cs']);
    expect(run([both, stream(HD)], ({ filters }) => { filters.attributes.language.exclude = ['cs']; }).names).toEqual([both.fileName]);
  });
  it('use separate sizes for films and shows, and leave unknown sizes alone', () => {
    const list = [stream(FHD, { sizeBytes: 20 * GB }), stream(HD, { sizeBytes: 2 * GB }), stream(CAM)];
    const limit = ({ filters }: EngineConfig) => { filters.size.movie.max = 10 * GB; filters.size.tv.min = 5 * GB; };
    expect(run(list, limit).names.sort()).toEqual([HD, CAM].sort());
    expect(run(list, limit, { wanted: { identity: { ...identity, type: 'tv' }, season: 1, episode: 1 } }).names.sort()).toEqual([FHD, CAM].sort());
  });
  it('tell ready from not ready, and services and add-ons apart', () => {
    const list = [stream(FHD, { hash: 'a', via: 'premiumize' }), stream(HD, { hash: 'b', via: 'torbox', availability: 'uncached', action: 'prepare', seeders: 1 }), stream(CAM, { from: 'two' })];
    expect(run(list, ({ filters }) => { filters.attributes.availability.exclude = ['uncached']; }).names).not.toContain(HD);
    expect(run(list, ({ filters }) => { filters.attributes.service.require = ['premiumize']; }).names).toEqual([FHD]);
    expect(run(list, ({ filters }) => { filters.attributes.addon.exclude = ['two']; }).names).not.toContain(CAM);
    expect(run(list, ({ filters }) => { filters.minSeeders = 5; }).names).not.toContain(HD);
  });
  it('limit how many are shown, best first', () => {
    const list = [stream(FHD), stream('Film.2024.1080p.BluRay.H.264.AAC-A.mp4'), stream('Film.2024.1080p.WEBRip.H.264.AAC-B.mp4'), stream(HD)];
    const { names, removed } = run(list, ({ filters }) => { filters.limits.resolution = 2; });
    expect(names).toEqual(['Film.2024.1080p.BluRay.H.264.AAC-A.mp4', FHD, HD]);
    expect(removed).toEqual([{ reason: 'Limit per resolution', count: 1 }]);
    expect(run(list, ({ filters }) => { filters.limits.total = 1; }).names).toHaveLength(1);
  });
  it('step aside when everything is asked for, and for trusted add-ons', () => {
    const strict = ({ filters }: EngineConfig) => { filters.attributes.resolution.require = ['1080p']; filters.limits.total = 1; };
    expect(run(all(), strict, { showAll: true })).toMatchObject({ removed: [], out: { length: 4 } });
    const trusted = stream(HD, { from: 'two' });
    trusted.addon.passthrough = true;
    expect(run([...all(), trusted], strict).out).toMatchObject([{ fileName: FHD }, { fileName: HD, alsoFrom: ['two'] }]);
  });
});

describe('sorting', () => {
  it('starts with what plays here, then the sharpest', () => {
    expect(run(all()).names).toEqual([FHD, CAM, HD, UHD]);
  });
  it('follows the rules in their order', () => {
    const sort = (...keys: ('resolution' | 'quality' | 'size' | 'language')[]) => ({ sorting }: EngineConfig) => { sorting.rules = keys.map((key) => ({ key, reverse: false })); };
    expect(run(all(), sort('resolution', 'quality')).names).toEqual([UHD, FHD, CAM, HD]);
    expect(run(all(), sort('quality', 'resolution')).names).toEqual([UHD, FHD, HD, CAM]);
    expect(run(all(), (config) => { sort('language', 'resolution')(config); config.filters.attributes.language.prefer = ['cs']; }).names[0]).toBe(HD);
  });
  it('can run backwards, with unknown sizes last either way', () => {
    const list = [stream(FHD, { sizeBytes: 5 * GB }), stream(HD, { sizeBytes: GB }), stream(CAM)];
    const size = (reverse: boolean) => ({ sorting }: EngineConfig) => { sorting.rules = [{ key: 'size', reverse }]; };
    expect(run(list, size(false)).names).toEqual([FHD, HD, CAM]);
    expect(run(list, size(true)).names).toEqual([HD, FHD, CAM]);
  });
  it('adds up points from different kinds of rules, and can require some', () => {
    const points = ({ sorting }: EngineConfig) => {
      sorting.rules = [{ key: 'score', reverse: false }];
      sorting.scores = [
        { id: 'a', label: '', kind: 'attribute', attribute: 'resolution', value: '720p', points: 50 }, { id: 'b', label: '', kind: 'keyword', attribute: null, value: 'WEB-DL', points: 40 },
        { id: 'c', label: '', kind: 'pattern', attribute: null, value: 'cam', points: -100 },
      ];
    };
    const { out } = run(all(), points);
    expect(out.map((entry) => [entry.fileName, entry.score])).toEqual([[HD, 50], [FHD, 40], [UHD, 0], [CAM, -100]]);
    expect(run(all(), (config) => { points(config); config.filters.minScore = 0; }).names).not.toContain(CAM);
  });
  it('has its own order for shows', () => {
    const change = ({ sorting }: EngineConfig) => { sorting.rules = [{ key: 'resolution', reverse: false }]; sorting.tv = [{ key: 'resolution', reverse: true }]; };
    expect(run(all(), change).names[0]).toBe(UHD);
    expect(run(all(), change, { wanted: { identity: { ...identity, type: 'tv' }, season: 1, episode: 1 } }).names[0]).toBe(HD);
  });
  it('follows the order of services and add-ons, and pins', () => {
    const list = [stream(FHD, { from: 'two', hash: 'b', via: 'realdebrid' }), stream(HD, { hash: 'a', via: 'premiumize' })];
    expect(run(list, ({ sorting }) => { sorting.rules = [{ key: 'service', reverse: false }]; }).names).toEqual([HD, FHD]);
    expect(run(list, ({ sorting }) => { sorting.rules = [{ key: 'addon', reverse: true }]; }).names).toEqual([FHD, HD]);
    list[1]!.addon.pin = 'bottom';
    expect(run(list, ({ sorting }) => { sorting.rules = [{ key: 'service', reverse: false }]; }).names).toEqual([FHD, HD]);
  });
});

describe('duplicates', () => {
  it('merge by hash, name the others and fill gaps', () => {
    const { out, duplicates } = run([stream(FHD, { hash: 'a', via: 'premiumize', seeders: 3 }), stream('', { hash: 'a', via: 'premiumize', from: 'two', fileName: null, title: 'Film', resolution: null, sizeBytes: 4 * GB, languages: ['cs'], seeders: 90 })]);
    expect(duplicates).toBe(1);
    expect(out).toMatchObject([{ fileName: FHD, sizeBytes: 4 * GB, languages: ['cs'], seeders: 90, alsoFrom: ['two'], addon: { id: 'one' } }]);
  });
  it('merge by name when sizes agree, and chain together', () => {
    const other = 'film 2024 1080p web-dl h 264 aac-mid.mkv';
    expect(run([stream(FHD, { sizeBytes: 100 }), stream(other, { from: 'two', sizeBytes: 103 })]).out).toHaveLength(1);
    expect(run([stream(FHD, { sizeBytes: 100 }), stream(other, { from: 'two', sizeBytes: 150 })]).out).toHaveLength(2);
    // The first two share a hash and the last two a name.
    expect(run([stream('x.mp4', { hash: 'a', fileName: null }), stream(FHD, { hash: 'a', from: 'two' }), stream(FHD, { from: 'three' })]).out).toMatchObject([{ alsoFrom: { length: 2 } }]);
  });
  it('merge the same release under different names', () => {
    const list = [stream('Film.2024.1080p.WEB-DL.H.264-MID.mp4', { sizeBytes: 100 }), stream('www.site.org - Film (2024) 1080p WEB-DL AAC H264-MID.mp4', { from: 'two', sizeBytes: 101 })];
    expect(run(list).out).toHaveLength(1);
    expect(run(list, ({ dedupe }) => { dedupe.by = ['infoHash', 'fileName']; }).out).toHaveLength(2);
  });
  it('can go by details, which needs a size', () => {
    const list = [stream('a.1080p.WEB-DL.mp4', { sizeBytes: 100 }), stream('b.1080p.WEB-DL.mp4', { from: 'two', sizeBytes: 100 }), stream('c.1080p.WEB-DL.mp4', { from: 'three' })];
    expect(run(list).out).toHaveLength(3);
    expect(run(list, ({ dedupe }) => { dedupe.by = ['details']; }).out).toHaveLength(2);
  });
  it('are not confused with files that only look alike', () => {
    expect(run([stream('film.mp4'), stream('film.mp4', { from: 'two' })]).out).toHaveLength(2);
    expect(run([stream(FHD, { variant: 'web' }), stream(FHD, { variant: 'original', from: 'two' })]).out).toHaveLength(2);
    expect(run([stream('S01E01.mkv', { hash: 'a', index: 1 }), stream('S01E02.mkv', { hash: 'a', index: 2 })]).out).toHaveLength(2);
  });
  it('choose by service, by add-on or by the sort order', () => {
    const copies = () => [stream(FHD, { hash: 'a', via: 'realdebrid' }), stream(FHD, { hash: 'a', via: 'premiumize', from: 'two', sizeBytes: 9 * GB })];
    const winner = (prefer: EngineConfig['dedupe']['prefer']) => run(copies(), (config) => { config.dedupe.prefer = prefer; config.sorting.rules = [{ key: 'size', reverse: false }]; }).out[0]!;
    expect(winner('service')).toMatchObject({ service: { id: 'premiumize' } });
    expect(winner('addon')).toMatchObject({ addon: { id: 'one' } });
    expect(winner('sorting')).toMatchObject({ sizeBytes: 9 * GB, addon: { id: 'two' } });
  });
  it('prefer a copy that is certainly ready', () => {
    const list = [stream(FHD, { hash: 'a', via: 'realdebrid', availability: 'unknown' }), stream(FHD, { hash: 'a', via: 'torbox' }), stream(FHD, { hash: 'a', via: 'alldebrid', availability: 'uncached', action: 'prepare' })];
    expect(run(list).out).toMatchObject([{ service: { id: 'torbox' }, availability: 'cached' }]);
  });
  it('can keep one per service or per add-on, and drop what must be fetched', () => {
    const list = () => [stream(FHD, { hash: 'a', via: 'premiumize' }), stream(FHD, { hash: 'a', via: 'premiumize', from: 'two' }), stream(FHD, { hash: 'a', via: 'torbox', availability: 'uncached', action: 'prepare' })];
    expect(run(list(), ({ dedupe }) => { dedupe.keep = 'per-service'; dedupe.dropUncached = false; }).out.map((entry) => entry.service?.id)).toEqual(['premiumize', 'torbox']);
    expect(run(list(), ({ dedupe }) => { dedupe.keep = 'per-service'; }).out).toHaveLength(1);
    expect(run(list(), ({ dedupe }) => { dedupe.keep = 'per-addon'; }).out.map((entry) => entry.addon.id)).toEqual(['one', 'two']);
  });
  it('stay when switched off, or for add-ons left out', () => {
    const list = [stream(FHD, { hash: 'a' }), stream(FHD, { hash: 'a', from: 'two' })];
    expect(run(list, ({ dedupe }) => { dedupe.enabled = false; })).toMatchObject({ duplicates: 0, out: { length: 2 } });
    expect(run(list, ({ dedupe }) => { dedupe.exempt = ['two']; }).out).toHaveLength(2);
  });
  it('never let an excluded copy take the place of a good one', () => {
    const list = [stream(FHD, { hash: 'a', via: 'premiumize' }), stream(FHD, { hash: 'a', via: 'torbox' })];
    expect(run(list, ({ filters }) => { filters.attributes.service.exclude = ['premiumize']; }).out).toMatchObject([{ service: { id: 'torbox' } }]);
  });
});

describe('formatting', () => {
  const custom = (title: string, body: string) => ({ format }: EngineConfig) => { format.template = 'mine'; format.custom = [{ id: 'mine', name: 'Mine', title, body }]; };
  it('changes what is written', () => {
    const list = () => [stream(UHD, { hash: 'a', via: 'premiumize', sizeBytes: 60 * GB })];
    expect(run(list()).out[0]!.formatted.title).toBe('4K');
    expect(run(list(), custom('{service.shortName}{service.cached::istrue["+"||"-"]} {stream.resolution}', '{stream.quality} {stream.visualTags::join(",")} {stream.size::bytes} {stream.releaseGroup}')).out[0]!.formatted)
      .toEqual({ title: 'premiumize+ 2160p', body: 'Remux Dolby Vision 60 GB BIG' });
  });
  it('applies replacements, and shows an add-on’s own text when asked', () => {
    expect(run([stream(FHD)], (config) => { custom('{stream.resolution}', 'x')(config); config.format.replacements = [{ find: '1080p', replace: 'Full HD' }]; }).out[0]!.formatted.title).toBe('Full HD');
    const own = stream(FHD, { text: { title: 'Their title', body: 'Their text' } });
    own.addon.ownText = true;
    expect(run([own]).out[0]!.formatted).toEqual({ title: 'Their title', body: 'Their text' });
  });
  it('knows the length of the film', () => {
    expect(run([stream(FHD, { sizeBytes: 6 * GB })], custom('{stream.bitrate::bitrate}', '{metadata.title} {metadata.year}')).out[0]!.formatted).toEqual({ title: '8 Mbps', body: 'Film 2024' });
  });
});

describe('the preferred sound', () => {
  const ITALIAN = 'Film.2024.2160p.WEB-DL.H.264.AAC.iTA-ONE.mp4';
  const BOTH = 'Film.2024.720p.WEB-DL.H.264.AAC.iTA.ENG-TWO.mp4';
  const MULTI = 'Film.2024.1080p.WEB-DL.H.264.AAC.MULTi-SIX.mp4';
  const KOREAN = 'Film.2024.2160p.WEB-DL.H.264.AAC.KOREAN-FOUR.mp4';
  const ENGLISH = 'Film.2024.720p.WEB-DL.H.264.AAC.ENG-FIVE.mp4';
  const korean = { ...film, identity: { ...identity, originalLanguage: 'ko' } };

  it('puts sources in other languages last, however sharp they are, and says so', () => {
    const { names, out, removed } = run([ITALIAN, BOTH, MULTI, FHD].map((name) => stream(name)), undefined, { sound: 'en' });
    // One that names no language has the original sound, which is English here.
    expect(names).toEqual([FHD, MULTI, BOTH, ITALIAN]);
    expect(out.map(({ otherLanguage }) => otherLanguage)).toEqual([false, false, false, true]);
    expect(out.map(({ mixedSound }) => mixedSound)).toEqual([false, true, true, false]);
    expect(removed).toEqual([]);
  });
  it('takes files with only English before those that also have a dub, as they often start in it', () => {
    // Names as releases of an American series have them, in the order they used to end up in.
    const found = [
      'Show.S01E01.MULTi.1080p.BluRay.x264-ONE.mkv', 'Show.S01E01.1080p.BluRay.x264.DUAL-WWW.EXAMPLE.COM.mkv', 'Show.S01E01.1080p.BluRay.DD5.1.x264-TWO.mkv', 'Show S01E01 Pilot 1080p HMAX WEB-DL DD5 1 H 264-THREE.mkv',
      'Show.S01E01.Pilot.1080p.BluRay.REMUX.VC-1.TrueHD.5.1-FOUR.mkv', 'Show.S01E01.2013.BDRemux.1080p.[Ukr.Eng].mkv', 'Show.S01E01.FRENCH.2160p.WEB-DL.H.264.AAC.mp4', 'Show.S01E01.MULTi.VFF.2160p.WEB-DL.H.264.AAC.mp4',
    ];
    const { names, out } = run(found.map((name) => stream(name)), undefined, { sound: 'en' });
    expect(new Set(names.slice(0, 3))).toEqual(new Set([found[2], found[3], found[4]]));
    expect(new Set(names.slice(3, 7))).toEqual(new Set([found[0], found[1], found[5], found[7]]));
    expect(names[7]).toBe(found[6]);
    expect(out.map(({ mixedSound }) => mixedSound)).toEqual([false, false, false, true, true, true, true, false]);
  });
  it('starts a mixed file rather than waiting for a clean one', () => {
    const waiting = stream(ENGLISH, { action: 'prepare', availability: 'uncached' });
    expect(run([waiting, stream(MULTI)], undefined, { sound: 'en' }).names).toEqual([MULTI, ENGLISH]);
  });
  it('knows that a mixed file of a foreign title may have no English at all', () => {
    const AUDIO = 'Film.2024.720p.WEB-DL.H.264.AAC.Dual.Audio-SEVEN.mp4';
    const FRENCH = 'Film.2024.2160p.WEB-DL.H.264.AAC.MULTi.VFF-EIGHT.mp4';
    expect(run([FRENCH, MULTI, FHD, AUDIO, BOTH, ENGLISH, ITALIAN].map((name) => stream(name)), undefined, { sound: 'en', wanted: korean }).names.slice(0, 1)).toEqual([ENGLISH]);
    expect(run([FRENCH, MULTI, FHD, AUDIO, ITALIAN].map((name) => stream(name)), undefined, { sound: 'en', wanted: korean }).names).toEqual([AUDIO, FHD, FRENCH, MULTI, ITALIAN]);
  });
  it('changes nothing without a preference', () => {
    const { names, out } = run([stream(FHD), stream(ITALIAN)]);
    expect(names).toEqual([ITALIAN, FHD]);
    expect(out.some(({ otherLanguage, mixedSound }) => otherLanguage || mixedSound)).toBe(false);
  });
  it('takes English before the original of a foreign title, and both before a third language', () => {
    expect(run([ITALIAN, KOREAN, FHD, ENGLISH].map((name) => stream(name)), undefined, { sound: 'en', wanted: korean }).names).toEqual([ENGLISH, KOREAN, FHD, ITALIAN]);
  });
  it('does not let a dubbed copy that must be fetched first hide the original', () => {
    const waiting = stream(ENGLISH, { action: 'prepare', availability: 'uncached' });
    expect(run([waiting, stream(KOREAN)], undefined, { sound: 'en', wanted: korean }).names).toEqual([KOREAN, ENGLISH]);
    expect(run([stream(ITALIAN), waiting], undefined, { sound: 'en' }).names).toEqual([ENGLISH, ITALIAN]);
  });
  it('keeps what does not play at the very end', () => {
    expect(run([stream(ENGLISH, { playability: 'unsupported' }), stream(ITALIAN)], undefined, { sound: 'en' }).names).toEqual([ITALIAN, ENGLISH]);
  });
});

it('handles thousands of streams quickly', () => {
  const list = Array.from({ length: 3000 }, (_, i) => stream(`Film.2024.${[2160, 1080, 720][i % 3]}p.WEB-DL.H.264.AAC-G${i % 700}.mkv`, { hash: (i % 16).toString(16), index: i % 900, from: ['one', 'two', 'three'][i % 3]!, sizeBytes: 1e9 + i * 1e6 }));
  const pipeline = createPipeline(defaultConfig(), film);
  const started = performance.now();
  expect(pipeline(list).streams.length).toBeGreaterThan(10);
  expect(performance.now() - started).toBeLessThan(1500);
});
