import { describe, expect, it, vi } from 'vitest';
import { BuiltIn, Sieve } from '../src/player/built-in';
import { findDelay, fromAss, isForDeaf, isForced, likeness, linesAt, parseLines, rowsOf } from '../src/player/lines';
import { formatDelay, preferred, type SubtitleChoice } from '../src/player/use-subtitles';

const plain = (text: string) => rowsOf(text).map((row) => row.map((piece) => piece.text).join(''));

describe('reading subtitle files', () => {
  it('reads SRT, also with Windows line ends and a mark at the start', () => {
    expect(parseLines('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\nHello,\r\nyou\r\n\r\n2\r\n01:00:00,000 --> 01:00:01,000\r\nBye\r\n')).toEqual([
      { start: 1.5, end: 3, text: 'Hello,\nyou', top: false }, { start: 3600, end: 3601, text: 'Bye', top: false },
    ]);
  });
  it('reads VTT and puts lines at the top that belong there', () => {
    const lines = parseLines('WEBVTT\n\nNOTE by someone\n\n00:01.000 --> 00:02.000 line:5%\nUp\n\n00:03.000 --> 00:04.000\n{\\an8}Also up\n\n00:05.000 --> 00:06.000\nDown');
    expect(lines.map(({ text, top }) => [text, top])).toEqual([['Up', true], ['Also up', true], ['Down', false]]);
  });
  it('finds every line that is on screen, also when they overlap', () => {
    const lines = parseLines('1\n00:00:01,000 --> 00:00:10,000\nLong\n\n2\n00:00:02,000 --> 00:00:03,000\nShort\n');
    expect([0.5, 1, 2.5, 5, 10].map((time) => linesAt(lines, time).map(({ text }) => text).join('+'))).toEqual(['', 'Long', 'Long+Short', 'Long', '']);
  });
  it('turns the notes of ASS subtitles into styles', () => {
    expect(fromAss('{\\an8\\i1}Look{\\i0} up\\Nthere')).toEqual({ text: '<i>Look</i> up\nthere', top: true });
  });
});

describe('drawing', () => {
  it('knows italic, bold and underlined, and nothing else', () => {
    expect(rowsOf('<i>a</i> <b>b</b><script>c</script>')[0]).toEqual([
      { text: 'a', italic: true, bold: false, underlined: false }, { text: ' ', italic: false, bold: false, underlined: false },
      { text: 'b', italic: false, bold: true, underlined: false }, { text: 'c', italic: false, bold: false, underlined: false },
    ]);
    expect(plain('<img src=x onerror=alert(1)>Hi &lt;b&gt; &amp; &#39;you&#39;')).toEqual(["Hi <b> & 'you'"]);
    expect(plain('2 < 3 and 5 > 4')).toEqual(['2 < 3 and 5 > 4']);
  });
});

describe('timing', () => {
  // Uneven gaps, like speech.
  const film = Array.from({ length: 60 }, (_, i) => 20 + i * 7 + ((i * 37) % 11) * 0.43);
  it('finds how far subtitles are off', () => {
    expect(findDelay(film, film.map((time) => time + 30))).toBe(-30);
    expect(findDelay(film, film.filter((_, i) => i % 3).map((time, i) => time - 2.4 + (i % 2) * 0.05))).toBeCloseTo(2.4, 0);
    expect(findDelay(film, film)).toBe(0);
  });
  it('says so when they do not belong together', () => {
    expect(findDelay(film, Array.from({ length: 50 }, (_, i) => 11 + i * 9.3 + ((i * 53) % 17) * 0.61))).toBeNull();
    expect(findDelay([], film)).toBeNull();
  });
  it('writes a delay the short way', () => expect([0, 0.3, -1.25, -30].map(formatDelay)).toEqual(['0.0 s', '+0.3 s', '−1.25 s', '−30.0 s']));
});

describe('choosing', () => {
  it('prefers a release like the one that plays', () => {
    const file = 'Film.2010.1080p.WEBRip.x264-ABC.mkv';
    expect(likeness('Film.2010.1080p.WEBRip.x264-ABC', file)).toBeGreaterThan(likeness('Film.2010.BluRay.x264-XYZ', file));
    expect(likeness(null, file)).toBe(0);
  });
  it('recognises special kinds by their name', () => {
    expect([isForced('English (Forced)'), isForced('English'), isForDeaf('English SDH'), isForDeaf('Hi there')]).toEqual([true, false, true, false]);
  });
  const choice = (changes: Partial<SubtitleChoice>): SubtitleChoice => ({ id: 'x', kind: 'add-on', from: 'A', language: 'en', languageLabel: 'English', name: null, forced: false, deaf: false, best: false, ...changes });
  it('takes the one in the film first, and forced ones last', () => {
    const list = [choice({ id: 'forced', kind: 'built-in', forced: true }), choice({ id: 'other' }), choice({ id: 'own', kind: 'built-in' }), choice({ id: 'cs', language: 'cs', languageLabel: 'Czech' })];
    expect(preferred(list, { language: 'en' })?.id).toBe('own');
    expect(preferred(list, { language: 'en', kind: 'add-on' })?.id).toBe('other');
    expect(preferred(list, { language: 'cs' })?.id).toBe('cs');
    expect(preferred(list, { language: 'de' })).toBeUndefined();
  });
});

/* A film in miniature: two subtitle tracks, a picture-based one, and sound and pictures in between. */
const bytes = (value: number, size: number) => Array.from({ length: size }, (_, i) => Math.floor(value / 256 ** (size - 1 - i)) % 256);
const idBytes = (id: number) => bytes(id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1);
const element = (id: number, ...content: (number | number[])[]): number[] => { const body = content.flat(); return [...idBytes(id), 0x10 | (body.length >> 24), ...bytes(body.length % 2 ** 24, 3), ...body]; };
const string = (text: string) => [...new TextEncoder().encode(text)];
const track = (number: number, type: number, codec: string, language: string) => element(0xae, element(0xd7, number), element(0x83, type), element(0x86, string(codec)), element(0x22b59c, string(language)));
const spoken = (number: number, offset: number, length: number, words: string) => element(0xa0, element(0xa1, 0x80 | number, bytes(offset, 2), 0, string(words)), element(0x9b, bytes(length, 2)));
const picture = (size: number) => element(0xa3, 0x81, 0, 0, 0, Array.from({ length: size }, (_, i) => (i * 31) % 256));

function film(withIndex: boolean) {
  const info = element(0x1549a966, element(0x2ad7b1, bytes(1_000_000, 3)));
  const tracks = element(0x1654ae6b, track(1, 1, 'V_MPEG4/ISO/AVC', 'und'), track(2, 17, 'S_TEXT/UTF8', 'eng'), track(3, 17, 'S_TEXT/ASS', 'cze'), track(4, 17, 'S_HDMV/PGS', 'ger'));
  const clusters = [
    [1000, [picture(3000), spoken(2, 500, 1500, 'Hello\r\nthere'), picture(90_000), spoken(3, 600, 1000, '0,0,Default,,0,0,0,,{\\i1}Ahoj{\\i0}, světe')]],
    [9000, [picture(500), spoken(2, 250, 2000, 'Bye'), picture(40_000)]],
  ] as const;
  const written: number[] = [];
  const points: number[] = [];

  const seek = element(0x114d9b74, element(0x4dbb, element(0x53ab, idBytes(0x1c53bb6b)), element(0x53ac, bytes(0, 4))));
  const start = seek.length + info.length + tracks.length;
  for (const [time, blocks] of clusters) {
    const cluster = start + written.length;
    let inner = element(0xe7, bytes(time, 2));
    for (const block of blocks) {
      if (block[0] === 0xa0) points.push(...element(0xbb, element(0xb3, bytes(time + (block[11]! << 8 | block[12]!), 2)), element(0xb7, element(0xf7, block[10]! & 0x7f), element(0xf1, bytes(cluster, 4)), element(0xf0, bytes(inner.length, 4)))));
      inner = [...inner, ...block];
    }
    written.push(...element(0x1f43b675, inner));
  }
  const at = start + written.length;
  const seekTo = element(0x114d9b74, element(0x4dbb, element(0x53ab, idBytes(0x1c53bb6b)), element(0x53ac, bytes(at, 4))));
  const body = [...(withIndex ? seekTo : element(0xec, Array(seek.length - 5).fill(0))), ...info, ...tracks, ...written, ...(withIndex ? element(0x1c53bb6b, points) : [])];
  return new Uint8Array([...element(0x1a45dfa3, element(0x4282, string('matroska'))), ...element(0x18538067, body)]);
}

describe('subtitles inside a film', () => {
  const words = (sieve: Sieve, number: number) => (sieve.lines.get(number) ?? []).map(({ start, end, text }) => [start, end, text]);
  const english = [[1.5, 3, 'Hello\nthere'], [9.25, 11.25, 'Bye']];

  it.each([7, 1000, 65_536, 10_000_000])('are picked out while the film passes by in pieces of %i bytes', async (size) => {
    const file = film(false);
    const sieve = new Sieve();
    for (let at = 0; at < file.length; at += size) sieve.push(at, file.subarray(at, at + size));
    await vi.waitFor(() => expect(words(sieve, 2)).toEqual(english));
    expect(words(sieve, 3)).toEqual([[1.6, 2.6, '<i>Ahoj</i>, světe']]);
    expect(sieve.head).toMatchObject({ others: 1, tracks: [{ number: 2, language: 'en' }, { number: 3, language: 'cs' }] });
  });
  it('are found again after a jump, and none is kept twice', async () => {
    const file = film(false);
    const sieve = new Sieve();
    sieve.push(0, file.subarray(0, 20_000));
    sieve.push(60_000, file.subarray(60_000));
    sieve.push(0, file.subarray(0, 50_000));
    sieve.push(50_000, file.subarray(50_000));
    await vi.waitFor(() => expect(words(sieve, 2)).toEqual(english));
    expect(words(sieve, 3)).toHaveLength(1);
  });
  it('are fetched one by one with the help of the index', async () => {
    const file = film(true);
    const read = vi.fn(async (from: number, length: number) => file.slice(from, from + length));
    const found = await BuiltIn.open(read);
    expect(found?.tracks.map(({ number, points }) => [number, points.map(({ time }) => time)])).toEqual([[2, [1.5, 9.25]], [3, [1.6]]]);
    expect(found?.others).toBe(1);
    read.mockClear();
    expect(await found!.line(found!.tracks[0]!, 1)).toEqual({ start: 9.25, end: 11.25, text: 'Bye', top: false });
    expect(read.mock.calls.reduce((sum, [, length]) => sum + length, 0)).toBeLessThan(3000);
  });
  it('are left alone in other kinds of files', async () => {
    const other = new Uint8Array(5000).fill(0x47);
    const sieve = new Sieve();
    sieve.push(0, other);
    expect(sieve.head).toBeNull();
    expect(await BuiltIn.open(async (from, length) => other.slice(from, from + length))).toBeNull();
  });
});
