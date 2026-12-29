import { describe, expect, it, vi } from 'vitest';
import { Connections } from '../src/player/connection';
import { PictureWriter, readTimescale } from '../src/player/fragments';
import { mayHaveSeveral, pickTrack } from '../src/player/languages';
import { mayBeMkv, worthLooking } from '../src/player/sound';

const SIZE = 1000;
/** A host with a file of 1000 bytes, each with its own position as its value. It delivers ten at a time. */
function host() {
  const open: { from: number; signal: AbortSignal; hangUp: () => void }[] = [];
  const ask = vi.fn(async (_: unknown, init?: RequestInit) => {
    const from = Number(/\d+/.exec(new Headers(init?.headers).get('range')!)![0]);
    let at = from;
    let gone = false;
    open.push({ from, signal: init!.signal!, hangUp: () => { gone = true; } });
    const body = new ReadableStream<Uint8Array>({
      pull(stream) {
        if (init!.signal!.aborted) return stream.error(new DOMException('Aborted', 'AbortError'));
        if (gone) return stream.error(new TypeError('network error'));
        if (at >= SIZE) return stream.close();
        stream.enqueue(Uint8Array.from({ length: 10 }, (_, i) => (at + i) % 256));
        at += 10;
      },
    }, { highWaterMark: 0 });
    return new Response(body, { status: 206, headers: { 'content-length': String(SIZE - from) } });
  });
  return { ask: ask as unknown as typeof fetch, calls: ask, open };
}
async function start(connections: Connections, from: number) {
  const controller = new AbortController();
  const response = await connections.fetch('x', { headers: { range: `bytes=${from}-` }, signal: controller.signal });
  const reader = response.body!.getReader();
  return { response, stop: () => controller.abort(), read: async () => (await reader.read()).value?.[0] ?? null };
}

describe('reading a file over one connection', () => {
  it('carries on with the open connection when reading continues at the same spot', async () => {
    const { ask, calls } = host();
    const connections = new Connections('https://host.test/a.mkv', ask);
    const first = await start(connections, 0);
    expect([await first.read(), await first.read()]).toEqual([0, 10]);
    first.stop();
    const second = await start(connections, 20);
    expect([await second.read(), await second.read()]).toEqual([20, 30]);
    expect(calls).toHaveBeenCalledTimes(1);
    expect(second.response.headers.get('content-length')).toBe('1000');
  });

  it('closes the old connection before it asks for another place', async () => {
    const { ask, open } = host();
    const connections = new Connections('https://host.test/a.mkv', ask);
    const first = await start(connections, 0);
    await first.read();
    first.stop();
    const second = await start(connections, 500);
    expect(open.map((entry) => [entry.from, entry.signal.aborted])).toEqual([[0, true], [500, false]]);
    expect(await second.read()).toBe(500 % 256);
  });

  it('lets the newest place go first and then returns to the older one, without a gap', async () => {
    const { ask, open } = host();
    const connections = new Connections('https://host.test/a.mkv', ask);
    const old = await start(connections, 0);
    expect(await old.read()).toBe(0);
    const jump = await start(connections, 500);
    const waiting = old.read();
    expect(await jump.read()).toBe(500 % 256);
    expect(open[0]!.signal.aborted).toBe(true);
    jump.stop();
    expect(await waiting).toBe(10);
    expect(open.map((entry) => entry.from)).toEqual([0, 500, 10]);
  });

  it('asks again when the host hung up during a pause', async () => {
    const { ask, open } = host();
    const connections = new Connections('https://host.test/a.mkv', ask);
    const first = await start(connections, 0);
    await first.read();
    first.stop();
    open[0]!.hangUp();
    const second = await start(connections, 10);
    expect(await second.read()).toBe(10);
    expect(open).toHaveLength(2);
  });

  it('reports a connection that breaks while reading, and passes on refusals', async () => {
    const { ask, open } = host();
    const connections = new Connections('https://host.test/a.mkv', ask);
    const first = await start(connections, 0);
    await first.read();
    open[0]!.hangUp();
    await expect(first.read()).rejects.toThrow('network error');
    const refused = new Connections('https://host.test/a.mkv', async () => new Response(null, { status: 403 }));
    expect((await refused.fetch('x', { headers: { range: 'bytes=0-' } })).status).toBe(403);
  });

  it('ends at the end of the file', async () => {
    const connections = new Connections('https://host.test/a.mkv', host().ask);
    const last = await start(connections, 990);
    expect([await last.read(), await last.read()]).toEqual([990 % 256, null]);
  });
});

/** Reads the times back out of a written piece. */
function readPiece([moof]: Uint8Array[], timescale: number) {
  const view = new DataView(moof!.buffer);
  const find = (type: string) => { for (let i = 4; i < moof!.length; i++) if (String.fromCharCode(...moof!.slice(i, i + 4)) === type) return i + 4; throw new Error(type); };
  const start = view.getUint32(find('tfdt') + 8);
  const run = find('trun');
  let decode = start;
  return Array.from({ length: view.getUint32(run + 4) }, (_, i) => {
    const at = run + 12 + i * 16;
    const frame = { decode, shown: (decode + view.getInt32(at + 12)) / timescale, size: view.getUint32(at + 4), key: view.getUint32(at + 8) === 0x02000000 };
    decode += view.getUint32(at);
    return frame;
  });
}

describe('writing pictures', () => {
  // One second of 25 pictures, in the order they are decoded: each fourth comes before the three it is needed for.
  const shown = [0, ...Array.from({ length: 24 }, (_, i) => { const group = Math.floor(i / 4) * 4; return group + [4, 2, 1, 3][i % 4]!; })];

  it('keeps every picture at its time, in pieces that follow each other', () => {
    const writer = new PictureWriter(1000, 0.2);
    const frames = [];
    for (const [index, n] of shown.entries()) {
      writer.add({ data: new Uint8Array(index + 1), key: index === 0, at: n / 25 });
      const piece = writer.take();
      if (piece.length) frames.push(...readPiece(piece, 1000));
    }
    expect(frames.length).toBeGreaterThan(4);
    frames.push(...readPiece(writer.take(true), 1000));
    expect(frames.map((f) => Math.round((f.shown - writer.shift) * 25))).toEqual(shown);
    expect(frames.map((f) => f.size)).toEqual(shown.map((_, i) => i + 1));
    expect(frames.map((f) => f.key)).toEqual(shown.map((_, i) => i === 0));
    expect(frames.every((f, i) => i === 0 || f.decode > frames[i - 1]!.decode)).toBe(true);
    expect(frames.every((f) => f.shown * 1000 >= f.decode)).toBe(true);
    expect(writer.take(true)).toEqual([]);
  });

  it('points to where the picture data starts', () => {
    const writer = new PictureWriter(1000);
    writer.add({ data: Uint8Array.of(7, 8, 9), key: true, at: 0 });
    const [moof, mdat] = writer.take(true) as [Uint8Array, Uint8Array];
    const run = [...moof.keys()].find((i) => String.fromCharCode(...moof.slice(i, i + 4)) === 'trun')! + 4;
    const all = new Uint8Array([...moof, ...mdat]);
    const offset = new DataView(moof.buffer).getInt32(run + 8);
    expect([...all.slice(offset)]).toEqual([7, 8, 9]);
  });

  it('reads the timescale of both kinds of header', () => {
    const header = (version: number, before: number) => { const out = new Uint8Array(60); out.set([0x6d, 0x64, 0x68, 0x64, version], 6); new DataView(out.buffer).setUint32(10 + before, 57600); return out; };
    expect([readTimescale(header(0, 12)), readTimescale(header(1, 20))]).toEqual([57600, 57600]);
  });
});

it('looks into files unless their name promises common sound', () => {
  expect(['Film.1080p.DDP5.1.mkv', 'Film.1080p.mkv', 'Film.AAC.DTS.mkv', null].map(worthLooking)).toEqual([true, true, true, true]);
  expect(['Film.1080p.AAC2.0.mkv', 'Film.1080p.x264.AAC.mp4', 'Film Opus.webm'].map(worthLooking)).toEqual([false, false, false]);
});

it('knows which files may be MKV, also when the link does not say', () => {
  const file = (fileName: string | null, url = 'https://host.test/dl/abc', mimeType: string | null = null) => mayBeMkv({ fileName, url, mimeType });
  expect([file('Film.mkv'), file(null, 'https://host.test/Film.MKV?token=x.mp4'), file(null), file('Film', undefined, 'video/x-matroska')]).toEqual([true, true, true, true]);
  expect([file('Film.mp4'), file('Film.webm'), file(null, 'https://host.test/film.mp4'), file(null, undefined, 'video/mp4')]).toEqual([false, false, false, false]);
});

describe('the language to start in', () => {
  const track = (language: string | null, label = '') => ({ language, label });
  it('switches to the wanted one, however its code is written', () => {
    expect(pickTrack([track('ita'), track('eng')], 0, 'en')).toBe(1);
    expect(pickTrack([track('it'), track('en-US')], 0, 'en')).toBe(1);
    expect(pickTrack([track('eng'), track('cze')], 0, 'cs')).toBe(1);
  });
  it('stays where it is when that is fine, or nothing better exists', () => {
    expect(pickTrack([track('eng'), track('eng', 'Stereo')], 1, 'en')).toBe(1);
    expect(pickTrack([track('ita'), track('fre')], 0, 'en')).toBe(0);
    expect(pickTrack([track('ita'), track('eng')], 0, null)).toBe(0);
    expect(pickTrack([], -1, 'en')).toBe(-1);
  });
  it('does not take a commentary for the film, and reads the name when there is no code', () => {
    expect(pickTrack([track('ita'), track('eng', 'English, Director’s commentary'), track('eng', 'English, 5.1')], 0, 'en')).toBe(2);
    expect(pickTrack([track('ita'), track('und', 'English 5.1')], 0, 'en')).toBe(1);
    expect(pickTrack([track('en', 'English'), track('sp', 'Spanish')], 0, 'es')).toBe(1);
    expect(pickTrack([track('ita'), track('not a code', 'x')], 0, 'en')).toBe(0);
  });
  it('looks into files whose name mentions other languages', () => {
    expect(['Film.2024.1080p.iTA.ENG.AAC.mp4', 'Film.MULTi.AAC.mkv', 'Film_Dual_Audio_AAC.mkv', 'Film.TRUEFRENCH.VFF.mkv'].map(mayHaveSeveral)).toEqual([true, true, true, true]);
    expect(['Film.2024.1080p.WEB-DL.AAC.mp4', 'Film.ENG.mp4', null].map(mayHaveSeveral)).toEqual([false, false, false]);
    expect(worthLooking('Film.2024.iTA.ENG.AAC.mp4')).toBe(true);
  });
});
