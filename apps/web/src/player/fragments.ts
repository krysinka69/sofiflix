/*
 * Writes pictures as pieces of a fragmented MP4 (ISO/IEC 14496-12: moof + mdat).
 * A piece may start with any frame, not only a key frame. That is what lets
 * playback begin at once in files whose key frames are ten seconds apart.
 */

export interface Frame { data: Uint8Array; key: boolean; /** When it is shown, in seconds. */ at: number }

/** H.264 and HEVC never hold back more frames than this. */
const REORDER = 16;
const KEY = 0x02000000;
const DEPENDENT = 0x01010000;

function box(type: string, ...parts: Uint8Array[]): Uint8Array {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

function words(...values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 4);
  const view = new DataView(out.buffer);
  values.forEach((value, index) => view.setUint32(index * 4, value >>> 0));
  return out;
}

interface Sample { data: Uint8Array; key: boolean; duration: number; offset: number }

function fragment(sequence: number, start: number, samples: Sample[]): Uint8Array[] {
  const build = (dataOffset: number) => box('moof',
    box('mfhd', words(0, sequence)),
    box('traf',
      // Data offsets count from the start of this moof.
      box('tfhd', words(0x020000, 1)),
      box('tfdt', words(0x01000000, Math.floor(start / 2 ** 32), start)),
      // Version 1: each frame brings its duration, size, flags and a signed offset.
      box('trun', words(0x01000f01, samples.length, dataOffset, ...samples.flatMap((s) => [s.duration, s.data.length, s.key ? KEY : DEPENDENT, s.offset])))));
  const size = build(0).length;
  return [build(size + 8), box('mdat', ...samples.map((s) => s.data))];
}

/** The number of ticks in a second, as the header of the file states it. */
export function readTimescale(moov: Uint8Array): number {
  for (let i = 0; i + 24 < moov.length; i++) {
    if (moov[i] !== 0x6d || moov[i + 1] !== 0x64 || moov[i + 2] !== 0x68 || moov[i + 3] !== 0x64) continue; // mdhd
    const view = new DataView(moov.buffer, moov.byteOffset + i + 4);
    return view.getUint32(view.getUint8(0) === 1 ? 20 : 12);
  }
  throw new Error('The header names no timescale.');
}

/**
 * Frames arrive in the order they are decoded, with only the time they are shown.
 * The decoding times are those same times in rising order, so a frame can go out
 * once no earlier one can still follow.
 */
export class PictureWriter {
  private readonly frames: Frame[] = [];
  private readonly times: number[] = [];
  private sequence = 1;
  private lead: number | null = null;

  constructor(private readonly timescale: number, private readonly piece = 0.4) {}

  add(frame: Frame) {
    this.frames.push(frame);
    let at = this.times.length;
    while (at > 0 && this.times[at - 1]! > frame.at) at--;
    this.times.splice(at, 0, frame.at);
  }

  /** The next piece, or nothing while there is too little for one. */
  take(last = false): Uint8Array[] {
    const ready = last ? this.frames.length : this.frames.length - REORDER;
    if (ready < 1 || (!last && this.times[ready]! - this.times[0]! < this.piece)) return [];
    // Decoding starts a little earlier, so that no frame is due before it is decoded.
    this.lead ??= this.frames.reduce((most, frame, index) => Math.max(most, this.times[index]! - frame.at), 0);
    const { lead, timescale } = this;
    const ticks = (seconds: number) => Math.round(seconds * timescale);
    const samples = this.frames.slice(0, ready).map((frame, index): Sample => {
      const start = this.times[index]!;
      const next = this.times[index + 1] ?? start + (index > 0 ? start - this.times[index - 1]! : 0.04);
      return { data: frame.data, key: frame.key, duration: Math.max(1, ticks(next) - ticks(start)), offset: ticks(frame.at) - ticks(start) + ticks(lead) };
    });
    const start = ticks(this.times[0]!);
    this.frames.splice(0, ready);
    this.times.splice(0, ready);
    return fragment(this.sequence++, start, samples);
  }

  /** How far the pictures are shifted in the written pieces, in seconds. */
  get shift() { return Math.round((this.lead ?? 0) * this.timescale) / this.timescale; }
}
