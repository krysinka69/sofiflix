/* Subtitles as plain data: what is said, and from when to when. */

export interface Line { start: number; end: number; /** May hold <i>, <b> and <u>. Lines are separated by \n. */ text: string; /** Shown at the top, because something else is at the bottom. */ top: boolean }

const SECONDS = /(?:(\d+):)?(\d{1,2}):(\d{1,2})[.,](\d{1,3})/;
const seconds = (text: string) => {
  const [, h = '0', m = '0', s = '0', ms = '0'] = SECONDS.exec(text) ?? [];
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, '0')) / 1000;
};

/** Italics, bold and the place at the top are kept from the styling language of ASS files. Many SRT files use bits of it too. */
export function fromAss(text: string): { text: string; top: boolean } {
  const top = /\{[^}]*\\an?[789](?!\d)[^}]*\}/.test(text);
  // Drawings are shapes written as numbers.
  if (/\{[^}]*\\p[1-9]/.test(text)) return { text: '', top };
  const plain = text
    .replace(/\{([^}]*)\}/g, (_, codes: string) => [...codes.matchAll(/\\([ibu])(\d*)(?![a-z])/g)].map(([, tag, on]) => (Number(on) ? `<${tag}>` : `</${tag}>`)).join(''))
    .replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ');
  return { text: plain.trim(), top };
}

/** Reads SRT and WebVTT alike. */
export function parseLines(source: string): Line[] {
  const lines: Line[] = [];
  for (const block of source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const rows = block.split('\n');
    const at = rows.findIndex((row) => row.includes('-->'));
    if (at === -1) continue;
    const [from = '', to = ''] = rows[at]!.split('-->');
    if (!SECONDS.test(from) || !SECONDS.test(to)) continue;
    const { text, top } = fromAss(rows.slice(at + 1).join('\n'));
    const place = Number(/\bline:(-?\d+)/.exec(to)?.[1] ?? Number.NaN);
    const line = { start: seconds(from), end: seconds(to), text, top: top || (place >= 0 && place < 40) };
    if (line.text && line.end > line.start) lines.push(line);
  }
  return lines.sort((a, b) => a.start - b.start);
}

/** Everything on screen at one moment. */
export const linesAt = (lines: readonly Line[], time: number): Line[] => {
  let low = 0;
  let high = lines.length;
  while (low < high) { const middle = (low + high) >> 1; if (lines[middle]!.start <= time) low = middle + 1; else high = middle; }
  const shown: Line[] = [];
  // Lines can overlap, so a few earlier ones may still be on.
  for (let i = low - 1; i >= Math.max(0, low - 12); i--) if (lines[i]!.end > time) shown.unshift(lines[i]!);
  return shown;
};

/** What a language is called, for a code such as "en", "eng" or "pt-BR". */
const names = new Intl.DisplayNames('en', { type: 'language' });
export function languageName(code: string): string | null {
  try {
    const name = names.of(code);
    return name && name.toLowerCase() !== code.toLowerCase() ? name : null;
  } catch { return null; }
}

/* ---------- Drawing ---------- */

export interface Piece { text: string; italic: boolean; bold: boolean; underlined: boolean }
const SIGNS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };
const decode = (text: string) => text.replace(/&(#x?[0-9a-f]+|\w+);/gi, (whole, name: string) => {
  if (!name.startsWith('#')) return SIGNS[name.toLowerCase()] ?? whole;
  const code = name[1]?.toLowerCase() === 'x' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
  return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
});

/** Splits a subtitle into rows of plain text. Nothing in it is ever treated as HTML. */
export function rowsOf(text: string): Piece[][] {
  const on = { i: 0, b: 0, u: 0 };
  const rows: Piece[][] = [[]];
  const write = (part: string) => decode(part).split('\n').forEach((row, index) => {
    if (index) rows.push([]);
    if (row) rows.at(-1)!.push({ text: row, italic: on.i > 0, bold: on.b > 0, underlined: on.u > 0 });
  });
  for (const part of text.split(/(<\/?[a-z][^<>\n]*>|<\d[\d:.]*>)/i)) {
    const tag = /^<(\/?)([a-z]+)[^<>]*>$/i.exec(part);
    if (!tag) { if (!/^<\d[\d:.]*>$/.test(part)) write(part); continue; }
    const name = tag[2]!.toLowerCase();
    if (name === 'i' || name === 'b' || name === 'u') on[name] = Math.max(0, on[name] + (tag[1] ? -1 : 1));
    if (name === 'br') write('\n');
  }
  return rows.filter((row) => row.some((piece) => piece.text.trim()));
}

/* ---------- Timing ---------- */

/**
 * How much later (or earlier) subtitles have to come, so that they start when the
 * film's own do. Both follow the same speech, whatever their language. Null when
 * they do not fit together, for example because one is for a longer cut.
 */
export function findDelay(film: readonly number[], other: readonly number[]): number | null {
  const STEP = 0.1;
  const REACH = 120;
  const counts = new Int32Array((2 * REACH) / STEP + 3);
  for (const a of film) for (const b of other) if (Math.abs(a - b) <= REACH) counts[Math.round((a - b + REACH) / STEP) + 1]! += 1;
  let best = 1;
  const near = (at: number) => counts[at - 1]! + counts[at]! + counts[at + 1]!;
  for (let at = 1; at < counts.length - 1; at++) if (near(at) > near(best)) best = at;
  const middle = (best - 1) * STEP - REACH;
  const close = film.flatMap((a) => other.map((b) => a - b).filter((difference) => Math.abs(difference - middle) <= STEP * 1.5)).sort((a, b) => a - b);
  const usual = counts.reduce((sum, count) => sum + count, 0) / counts.length * 3;
  if (close.length < 6 || close.length < Math.min(film.length, other.length) * 0.3 || close.length < usual * 3) return null;
  return Math.round(close[close.length >> 1]! * 100) / 100;
}

/* ---------- Choosing ---------- */

const wordsIn = (name: string) => new Set(name.toLowerCase().replace(/\.(mkv|mp4|avi|m4v|webm|srt|vtt)$/, '').split(/[^a-z0-9]+/).filter(Boolean));
/** How well subtitles made for one release suit another: the parts their names share. */
export function likeness(name: string | null, fileName: string | null): number {
  if (!name || !fileName) return 0;
  const file = wordsIn(fileName);
  const own = [...wordsIn(name)];
  return own.filter((word) => file.has(word)).length - own.filter((word) => !file.has(word)).length * 0.1;
}
export const isForced = (name: string | null) => /\b(forced|signs?)\b/i.test(name ?? '');
export const isForDeaf = (name: string | null) => /\b(SDH|HI|CC)\b/.test(name ?? '') || /hearing.impaired/i.test(name ?? '');
