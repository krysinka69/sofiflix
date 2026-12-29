import { fromAss, languageName, type Line } from './lines';

/*
 * Subtitles inside a Matroska file (.mkv), which browsers ignore. There are two
 * ways to them. When the player reads the film itself, because of its sound, the
 * Sieve picks them out of what passes by. When the browser reads the film, the
 * file's index says where each subtitle is, and BuiltIn fetches only those few
 * bytes, shortly before they are needed. The film is never loaded twice.
 * The format is described in RFC 9559.
 */

const ID = {
  header: 0x1a45dfa3, segment: 0x18538067, seekHead: 0x114d9b74, seek: 0x4dbb, seekId: 0x53ab, seekPosition: 0x53ac, info: 0x1549a966, scale: 0x2ad7b1,
  tracks: 0x1654ae6b, track: 0xae, number: 0xd7, type: 0x83, codec: 0x86, language: 0x22b59c, languageTag: 0x22b59d, name: 0x536e, forced: 0x55aa, hearing: 0x55ab,
  encodings: 0x6d80, encoding: 0x6240, compression: 0x5034, algorithm: 0x4254, stripped: 0x4255,
  cues: 0x1c53bb6b, point: 0xbb, time: 0xb3, positions: 0xb7, cueTrack: 0xf7, cueCluster: 0xf1, cueRelative: 0xf0, cueDuration: 0xb2,
  cluster: 0x1f43b675, group: 0xa0, block: 0xa1, duration: 0x9b, simple: 0xa3, clusterTime: 0xe7,
} as const;
const SUBTITLES = 0x11;
const TEXT = /^S_(TEXT\/)?(UTF8|ASCII|ASS|SSA|WEBVTT)$/;

/** Reads part of the file. May return less at its end. */
export type Read = (from: number, length: number) => Promise<Uint8Array>;
interface Element { id: number; from: number; to: number }
interface Point { time: number; cluster: number; relative: number; duration: number | null }
export interface BuiltInTrack {
  number: number;
  /** Two letters where there are two. */
  language: string | null;
  languageLabel: string;
  name: string | null;
  forced: boolean;
  hearing: boolean;
  codec: string;
  /** Bytes that were left out at the start of every subtitle, or "zlib". */
  packed: Uint8Array | 'zlib' | null;
  points: Point[];
}

/** A number whose first byte says how long it is. For identifiers that mark stays in. */
function variable(bytes: Uint8Array, at: number, keep: boolean): { value: number; next: number } | null {
  const first = bytes[at];
  if (!first) return null;
  const length = Math.clz32(first) - 23;
  if (at + length > bytes.length) return null;
  let value = keep ? first : first & (0xff >> length);
  let open = !keep && value === 0xff >> length;
  for (let i = 1; i < length; i++) { value = value * 256 + bytes[at + i]!; open &&= bytes[at + i] === 0xff; }
  return { value: open ? Number.POSITIVE_INFINITY : value, next: at + length };
}

function* elements(bytes: Uint8Array, from = 0, to = bytes.length): Generator<Element> {
  for (let at = from; at < to;) {
    const id = variable(bytes, at, true);
    const size = id && variable(bytes, id.next, false);
    if (!id || !size) return;
    yield { id: id.value, from: size.next, to: size.next + size.value };
    at = size.next + size.value;
  }
}
const inside = (bytes: Uint8Array, id: number, from = 0, to = bytes.length) => [...elements(bytes, from, to)].find((element) => element.id === id);
const part = (bytes: Uint8Array, { from, to }: Element) => bytes.subarray(from, to);
const number = (bytes: Uint8Array) => bytes.reduce((sum, byte) => sum * 256 + byte, 0);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes).replace(/\0+$/, '');

function readTrack(bytes: Uint8Array): (BuiltInTrack & { type: number }) | null {
  const values = new Map([...elements(bytes)].map((element) => [element.id, part(bytes, element)]));
  const value = (id: number) => { const found = values.get(id); return found ? number(found) : 0; };
  const word = (id: number) => { const found = values.get(id); return found ? text(found) : null; };
  // Without a language it is English. The format says so.
  const given = word(ID.languageTag) ?? word(ID.language) ?? 'eng';
  let language: string | null = null;
  try { language = Intl.getCanonicalLocales(given)[0]!.split('-')[0]!; } catch { /* Not a real code. */ }
  if (language === 'und') language = null;
  let packed: BuiltInTrack['packed'] = null;
  const encodings = values.get(ID.encodings);
  const encoding = encodings && inside(encodings, ID.encoding);
  const compression = encoding && inside(encodings, ID.compression, encoding.from, encoding.to);
  if (compression) {
    const algorithm = inside(encodings, ID.algorithm, compression.from, compression.to);
    const stripped = inside(encodings, ID.stripped, compression.from, compression.to);
    const kind = algorithm ? number(part(encodings, algorithm)) : 0;
    if (kind === 0) packed = 'zlib';
    else if (kind === 3 && stripped) packed = part(encodings, stripped).slice();
    else return null;
  }
  return {
    type: value(ID.type), number: value(ID.number), language, languageLabel: (language && (languageName(given) ?? languageName(language))) || 'Unknown language', name: word(ID.name)?.trim() || null,
    forced: value(ID.forced) === 1, hearing: value(ID.hearing) === 1, codec: word(ID.codec) ?? '', packed, points: [],
  };
}

async function inflate(bytes: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** The words of one subtitle, as it is stored in the file. */
async function wordsOf(track: BuiltInTrack, content: Uint8Array) {
  const plain = track.packed === 'zlib' ? await inflate(content) : track.packed ? new Uint8Array([...track.packed, ...content]) : content;
  const words = text(plain).replace(/\r\n?/g, '\n');
  // Order, layer, style, name, three margins and an effect come first.
  return fromAss(/ASS|SSA/.test(track.codec) ? words.split(',').slice(8).join(',') : words);
}

/** A subtitle and what surrounds it. `length` is missing when the file does not say how long it stays. */
interface Found { track: number; /** Counted from the start of the cluster. */ offset: number; length: number | null; content: Uint8Array }
function readBlock(bytes: Uint8Array, outer: Element): Found | null {
  const group = outer.id === ID.group ? new Map([...elements(bytes, outer.from, outer.to)].map((element) => [element.id, element])) : null;
  const block = group ? group.get(ID.block) : outer;
  const track = block && variable(bytes, block.from, false);
  if (!track) return null;
  const length = group?.get(ID.duration);
  // After the track number come a time of two bytes and a byte of flags.
  const offset = ((bytes[track.next]! << 8 | bytes[track.next + 1]!) << 16) >> 16;
  return { track: track.value, offset, length: length ? number(part(bytes, length)) : null, content: bytes.subarray(track.next + 3, block.to) };
}

interface Head {
  /** Where the segment starts. Positions in the file count from there. */
  base: number;
  /** Seconds in one tick. */
  scale: number;
  tracks: BuiltInTrack[] | null;
  /** Subtitles that cannot be read: mostly pictures, as on Blu-ray discs. */
  others: number;
  /** Where further parts are, by their identifier. */
  places: Map<number, number>;
}

function readTracks(list: Uint8Array): Pick<Head, 'tracks' | 'others'> {
  const all = [...elements(list)].flatMap((element) => (element.id === ID.track && element.to <= list.length ? readTrack(part(list, element)) : []));
  const tracks = all.filter((track): track is BuiltInTrack & { type: number } => track !== null && track.type === SUBTITLES && TEXT.test(track.codec));
  return { tracks, others: all.filter((track) => track?.type === SUBTITLES).length - tracks.length };
}

/** Reads as much as the first bytes of a file tell. Null when it is another kind of file. */
export function readHead(head: Uint8Array): Head | null {
  if (variable(head, 0, true)?.value !== ID.header) return null;
  const segment = inside(head, ID.segment);
  if (!segment) return null;
  const found: Head = { base: segment.from, scale: 0.001, tracks: null, others: 0, places: new Map() };
  for (const element of elements(head, segment.from)) {
    if (element.id === ID.cluster || element.to > head.length) break;
    const bytes = part(head, element);
    if (element.id === ID.info) found.scale = readScale(bytes);
    if (element.id === ID.tracks) Object.assign(found, readTracks(bytes));
    if (element.id === ID.cues) found.places.set(ID.cues, element.from - segment.from);
    if (element.id !== ID.seekHead) continue;
    for (const seek of elements(bytes)) {
      const id = inside(bytes, ID.seekId, seek.from, seek.to);
      const position = inside(bytes, ID.seekPosition, seek.from, seek.to);
      if (id && position) found.places.set(number(part(bytes, id)), number(part(bytes, position)));
    }
  }
  return found;
}
const readScale = (info: Uint8Array) => { const scale = inside(info, ID.scale); return (scale ? number(part(info, scale)) : 1_000_000) / 1e9; };

const HEAD = 64 * 1024;
const INDEX = 256 * 1024;
/** Enough for nearly every subtitle, together with the few bytes before it. */
const ONE = 1200;

export class BuiltIn {
  /** How long the start of a cluster is. The index counts from behind it, and does not say. */
  private shift = 0;

  private constructor(private readonly read: Read, private readonly head: Head, readonly tracks: BuiltInTrack[], readonly others: number) {}

  /** Null when this is another kind of file. Only lists what the index leads to: anything else would mean searching the whole film. */
  static async open(read: Read): Promise<BuiltIn | null> {
    const head = readHead(await read(0, HEAD));
    if (!head) return null;
    const find = async (id: number): Promise<Uint8Array | null> => {
      const at = head.places.get(id);
      if (at === undefined) return null;
      const start = await read(head.base + at, INDEX);
      const [element] = elements(start);
      if (element?.id !== id) return null;
      return element.to <= start.length ? part(start, element) : read(head.base + at + element.from, element.to - element.from);
    };
    if (!head.tracks) {
      const [list, info] = await Promise.all([find(ID.tracks), find(ID.info)]);
      if (list) Object.assign(head, readTracks(list));
      if (info) head.scale = readScale(info);
    }
    const tracks = head.tracks ?? [];
    const byNumber = new Map(tracks.map((track) => [track.number, track]));
    const index = tracks.length ? await find(ID.cues) : null;
    if (index) for (const point of elements(index)) {
      let time = 0;
      for (const element of elements(index, point.from, point.to)) {
        if (element.id === ID.time) time = number(part(index, element)) * head.scale;
        if (element.id !== ID.positions) continue;
        const values = new Map([...elements(index, element.from, element.to)].map((entry) => [entry.id, number(part(index, entry))]));
        const track = byNumber.get(values.get(ID.cueTrack) ?? 0);
        const [cluster, relative, duration] = [values.get(ID.cueCluster), values.get(ID.cueRelative), values.get(ID.cueDuration)];
        if (track && cluster !== undefined && relative !== undefined) track.points.push({ time, cluster, relative, duration: duration === undefined ? null : duration * head.scale });
      }
    }
    for (const track of tracks) track.points.sort((a, b) => a.time - b.time);
    const usable = tracks.filter(({ points }) => points.length > 0);
    return new BuiltIn(read, head, usable, head.others + tracks.length - usable.length);
  }

  async line(track: BuiltInTrack, index: number): Promise<Line | null> {
    const point = track.points[index]!;
    // The start of a cluster takes 5 to 12 bytes.
    const from = this.head.base + point.cluster + 5 + point.relative;
    let bytes = await this.read(from, ONE);
    for (const shift of [this.shift, 0, 1, 2, 3, 4, 5, 6, 7]) {
      const [outer] = elements(bytes, shift);
      if (!outer || (outer.id !== ID.group && outer.id !== ID.simple) || outer.to - outer.from > LARGEST) continue;
      if (outer.to > bytes.length) bytes = await this.read(from, outer.to);
      const found = readBlock(bytes, outer);
      if (found?.track !== track.number) continue;
      this.shift = shift;
      const next = track.points[index + 1]?.time ?? Number.POSITIVE_INFINITY;
      const length = point.duration ?? (found.length === null ? Math.min(4, next - point.time) : found.length * this.head.scale);
      return { start: point.time, end: point.time + length, ...(await wordsOf(track, found.content)) };
    }
    return null;
  }
}

/** Subtitles are tiny. Anything beyond this is a picture. */
const LARGEST = 64 * 1024;
const join = (a: Uint8Array, b: Uint8Array) => { const out = new Uint8Array(a.length + b.length); out.set(a); out.set(b, a.length); return out; };
const clusterAt = (bytes: Uint8Array, from: number) => {
  for (let at = bytes.indexOf(0x1f, from); at !== -1; at = bytes.indexOf(0x1f, at + 1)) if (bytes[at + 1] === 0x43 && bytes[at + 2] === 0xb6 && bytes[at + 3] === 0x75) return at;
  return -1;
};

/** Watches a film pass by and keeps the subtitles in it. */
export class Sieve {
  /** Null until the start of the film was seen, and for other kinds of files. */
  head: Head | null = null;
  readonly lines = new Map<number, Line[]>();
  /** Called when the tracks are known, and for every new line. */
  onChange: () => void = () => {};

  private start: Uint8Array | null = new Uint8Array(0);
  private next = 0;
  /** What is needed again together with the bytes that follow. */
  private rest: Uint8Array = new Uint8Array(0);
  private skip = 0;
  private lost = true;
  private time = 0;

  push(at: number, chunk: Uint8Array) {
    this.begin(at, chunk);
    if (at !== this.next) { this.rest = new Uint8Array(0); this.skip = 0; this.lost = true; }
    this.next = at + chunk.length;
    if (!this.head?.tracks?.length) return;
    if (this.skip >= chunk.length) { this.skip -= chunk.length; return; }
    const fresh = this.skip ? chunk.subarray(this.skip) : chunk;
    this.skip = 0;
    this.scan(this.rest.length ? join(this.rest, fresh) : fresh);
  }

  private begin(at: number, chunk: Uint8Array) {
    if (!this.start || at !== this.start.length) return;
    this.start = join(this.start, chunk);
    const head = readHead(this.start);
    if (head?.tracks || this.start.length > 4_000_000 || (this.start.length > 64 && !head && variable(this.start, 0, true)?.value !== ID.header)) {
      const { start } = this;
      this.start = null;
      this.head = head;
      if (!head?.tracks?.length) return;
      this.onChange();
      // The first pictures may have come along already.
      const first = start.length - chunk.length;
      if (first > 0) { this.next = at; this.lost = true; this.rest = start.slice(0, first); }
    }
  }

  private scan(bytes: Uint8Array) {
    const wait = (from: number) => { this.rest = bytes.slice(from); };
    let at = 0;
    for (;;) {
      if (this.lost) {
        const found = clusterAt(bytes, at);
        if (found === -1) return wait(Math.max(at, bytes.length - 3));
        at = found;
        this.lost = false;
      }
      const [element] = elements(bytes, at);
      if (!element) {
        if (bytes.length - at < 12) return wait(at);
        this.lost = true;
        at += 1;
        continue;
      }
      const { id, from, to } = element;
      if (id === ID.cluster) { at = from; continue; }
      const small = to - from <= LARGEST;
      if (id === ID.clusterTime || (small && (id === ID.group || id === ID.simple))) {
        const track = id === ID.simple ? variable(bytes, from, false) : null;
        if (id === ID.simple && !track) return wait(at);
        if (!track || this.head!.tracks!.some((other) => other.number === track.value)) {
          if (to > bytes.length) return wait(at);
          if (id === ID.clusterTime) this.time = number(part(bytes, element)); else void this.keep(readBlock(bytes, element), this.time);
        }
      }
      if (to > bytes.length) {
        this.rest = new Uint8Array(0);
        if (Number.isFinite(to)) this.skip = to - bytes.length; else this.lost = true;
        return;
      }
      at = to;
    }
  }

  private async keep(found: Found | null, cluster: number) {
    const track = found && this.head!.tracks!.find((other) => other.number === found.track);
    if (!track) return;
    const { scale } = this.head!;
    const start = (cluster + found.offset) * scale;
    // The bytes belong to someone else and may change while this waits.
    const words = await wordsOf(track, found.content.slice()).catch(() => null);
    if (!words?.text) return;
    const lines = this.lines.get(track.number) ?? [];
    // After a jump back the same ones come again.
    if (lines.some((line) => Math.abs(line.start - start) < 0.001 && line.text === words.text)) return;
    this.lines.set(track.number, [...lines, { start, end: start + (found.length === null ? 4 : found.length * scale), ...words }].sort((a, b) => a.start - b.start));
    this.onChange();
  }
}

/** Reads single pieces of a file on another host. */
export const readFrom = (url: string, signal: AbortSignal): Read => async (from, length) => {
  const response = await fetch(url, { headers: { range: `bytes=${from}-${from + length - 1}` }, credentials: 'omit', referrerPolicy: 'no-referrer', signal });
  if (response.status !== 206) {
    await response.body?.cancel();
    throw new Error(`The host answered with ${response.status}.`);
  }
  return new Uint8Array(await response.arrayBuffer());
};
