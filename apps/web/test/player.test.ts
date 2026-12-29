import type { Source } from '@sofiflix/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { episodeCode, formatClock, watchPath } from '../src/lib/utils';
import { apiStream } from '../src/lib/api';
import { browserFormats } from '../src/lib/formats';
import { candidates, filterSources, NO_FILTER, qualityLabel, readSubtitleFile, sortSources } from '../src/player/support';

const source = (changes: Partial<Source>): Source => ({
  ref: 'r', addonId: 'one', addonName: 'First', title: 'Film', fileName: 'film.mp4', sizeBytes: null, resolution: 1080, quality: null, videoCodec: 'H.264', audio: ['AAC'],
  hdr: [], languages: [], otherLanguage: false, mixedSound: false, container: 'mp4', variant: 'web', playability: 'playable', note: null, availability: 'direct', action: 'play', alsoFrom: [], ...changes,
} as Source);
const refs = (sources: Source[]) => sources.map((s) => s.ref).join('');
afterEach(() => vi.unstubAllGlobals());

describe('choosing a source', () => {
  it('takes the first playable one, never an unsupported one', () => {
    expect(refs(candidates([source({ ref: 'a', playability: 'unsupported' }), source({ ref: 'b' }), source({ ref: 'c' })]))).toBe('bc');
  });
  it('never starts something that has to be fetched or opened elsewhere', () => {
    expect(candidates([source({ action: 'prepare' }), source({ action: 'external' }), source({ action: 'none' }), source({ availability: 'uncached' })])).toEqual([]);
  });
  it('keeps the add-on and quality of the last episode', () => {
    const list = [source({ ref: 'a', addonId: 'other' }), source({ ref: 'b', resolution: 720 }), source({ ref: 'c' })];
    expect(refs(candidates(list, { addonId: 'one', resolution: 720, variant: 'web' }))).toBe('bca');
  });
  it('moves on to another add-on rather than to another language', () => {
    const list = [source({ ref: 'a', addonId: 'other' }), source({ ref: 'b', otherLanguage: true })];
    expect(refs(candidates(list, { addonId: 'one', resolution: 1080, variant: 'web' }))).toBe('ab');
    // The same goes for a file that has a dub next to the wanted sound.
    expect(refs(candidates([source({ ref: 'c', otherLanguage: true }), source({ ref: 'b', mixedSound: true }), list[0]!], { addonId: 'one', resolution: 1080, variant: 'web' }))).toBe('abc');
  });
  it('tells the server what this browser plays', () => {
    vi.stubGlobal('document', { createElement: () => ({ canPlayType: (type: string) => (/hvc1|matroska/.test(type) ? 'probably' : '') }) });
    expect(browserFormats()).toEqual(['mkv', 'hevc']);
    vi.unstubAllGlobals();
  });
  it('counts MKV in Safari, where the player repackages it, but not Dolby Vision', () => {
    const safari = (type: string) => /mp4/.test(type) && /avc1|hvc1|ec-3|dvh1|mp4a/.test(type);
    vi.stubGlobal('document', { createElement: () => ({ canPlayType: (type: string) => (safari(type) ? 'probably' : '') }) });
    expect(browserFormats()).toEqual(['hevc', 'dolby']);
    // An iPhone only has the managed kind.
    vi.stubGlobal('ManagedMediaSource', { isTypeSupported: safari });
    expect(browserFormats()).toEqual(['mkv', 'hevc', 'dolby']);
    vi.unstubAllGlobals();
  });
});

describe('filters and sorting', () => {
  const list = [
    source({ ref: 'a', resolution: 1080, quality: 'WEB-DL', languages: ['en'], sizeBytes: 5 }),
    source({ ref: 'b', resolution: 2160, quality: 'CAM', languages: ['cs', 'en'], sizeBytes: 1, addonId: 'x', addonName: 'X', alsoFrom: ['First'] }),
    source({ ref: 'c', resolution: null, quality: 'Remux', languages: ['multi'], sizeBytes: null, addonId: 'x', addonName: 'X' }),
    source({ ref: 'd', resolution: 1080, quality: null, sizeBytes: 9 }),
  ];
  it('filters by resolution, language and add-on', () => {
    expect(refs(filterSources(list, NO_FILTER))).toBe('abcd');
    expect(refs(filterSources(list, { ...NO_FILTER, resolution: '1080p' }))).toBe('ad');
    expect(refs(filterSources(list, { ...NO_FILTER, language: 'cs' }))).toBe('bc');
    expect(refs(filterSources(list, { ...NO_FILTER, addon: 'one' }, 'First'))).toBe('abd');
    expect(refs(filterSources(list, { resolution: '4K', language: 'cs', addon: 'x' }, 'X'))).toBe('b');
  });
  it('sorts, and keeps the given order between equals', () => {
    expect(['best', 'resolution', 'quality', 'size'].map((key) => refs(sortSources(list, key as 'best')))).toEqual(['abcd', 'badc', 'cabd', 'dabc']);
  });
});

describe('answers in pieces', () => {
  const reply = (chunks: string[], status = 200) => vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(c) { chunks.forEach((chunk) => c.enqueue(new TextEncoder().encode(chunk))); c.close(); } }), { status }));
  it('hands over each line, even when split in the middle', async () => {
    reply(['{"n":1}\n{"n"', ':2}\n{"n":3}\n']);
    const seen: number[] = [];
    expect(await apiStream<{ n: number }>('/x', {}, ({ n }) => seen.push(n))).toEqual({ n: 3 });
    expect(seen).toEqual([1, 2, 3]);
  });
  it('passes on the server’s message when it refuses', async () => {
    reply(['{"error":{"code":"rate_limited","message":"Too many."}}'], 429);
    await expect(apiStream('/x', {}, () => {})).rejects.toMatchObject({ code: 'rate_limited', message: 'Too many.' });
  });
});

describe('subtitle files', () => {
  const read = async (text: string | Uint8Array<ArrayBuffer>) => {
    return (await readSubtitleFile(new File([text], 'film.srt'))).map((line) => line.text).join('|');
  };
  it('reads SRT', async () => {
    expect(await read('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nHello, you\r\n')).toBe('Hello, you');
  });
  it('reads older Czech files that are not UTF-8', async () => {
    const line = new TextEncoder().encode('00:00:01,000 --> 00:00:02,000\n');
    expect(await read(new Uint8Array([...line, 0x9e, 0xe1, 0x62, 0x61]))).toBe('žába');
  });
  it('refuses files without subtitles', async () => {
    await expect(readSubtitleFile(new File(['hello'], 'a.srt'))).rejects.toThrow('no subtitles');
  });
});

it('formats labels', () => {
  expect([qualityLabel(2160), qualityLabel(720), qualityLabel(null)]).toEqual(['4K', '720p', 'Unknown']);
  expect([formatClock(65), formatClock(3725)]).toEqual(['1:05', '1:02:05']);
  expect(episodeCode(2, 7)).toBe('S2 E7');
  expect(watchPath({ type: 'tv', id: 5, season: 0, episode: 1 })).toBe('/watch/tv/5/0/1');
});
