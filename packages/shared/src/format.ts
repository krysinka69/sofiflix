import type { FormatSettings, FormatTemplate } from './engine';

/*
 * Templates for how a stream is written out. The syntax is the one people know
 * from AIOStreams, so templates can be shared between the two:
 *
 *   {stream.resolution}                          a value, or nothing when unknown
 *   {stream.size::bytes}                         changed by a modifier
 *   {service.cached::istrue["ready"||"wait"]}    one text or the other
 *   {stream.size::>1000::and::stream.quality::=Remux["big"||""]}
 *   {? · {stream.releaseGroup} ?}                left out when a value inside is missing
 *
 * This is a separate implementation. It runs on the server for real streams and
 * in the browser for the preview.
 */

export type FormatValue = string | number | boolean | string[] | null;
export type FormatContext = Record<string, Record<string, FormatValue | undefined>>;

interface Modifier { name: string; args: string[] }
interface Term { section: string; field: string; modifiers: Modifier[] }
type Joiner = 'and' | 'or' | 'xor';
type Node =
  | { kind: 'text'; text: string }
  | { kind: 'value'; terms: Term[]; joiners: Joiner[]; branches: Node[][] | null }
  | { kind: 'group'; nodes: Node[] };

export interface CompiledTemplate { nodes: Node[]; problems: string[] }

export const MAX_TEMPLATE = 6000;
const MAX_DEPTH = 8;
const MAX_OUTPUT = 1200;

/* ---------- Reading a template ---------- */

class Failure extends Error {}

class Reader {
  at = 0;
  readonly problems: string[] = [];
  constructor(readonly source: string) {}

  /** Reads until the end, or until `stop` at this level. */
  nodes(stop: string | null, depth: number): Node[] {
    if (depth > MAX_DEPTH) throw new Failure('Conditions are nested too deeply.');
    const out: Node[] = [];
    let text = '';
    const flush = () => { if (text) out.push({ kind: 'text', text }); text = ''; };
    while (this.at < this.source.length) {
      if (stop && this.source.startsWith(stop, this.at)) break;
      if (this.source[this.at] === '\\' && /[{}"'\\]/.test(this.source[this.at + 1] ?? '')) { text += this.source[this.at + 1]; this.at += 2; continue; }
      if (this.source[this.at] === '{') {
        const start = this.at;
        try {
          const node = this.source.startsWith('{?', this.at) ? this.group(depth) : this.value(depth);
          flush();
          out.push(node);
        } catch (error) {
          if (!(error instanceof Failure)) throw error;
          this.problems.push(`${error.message} Near “${this.source.slice(start, start + 30).replace(/\n/g, ' ')}”.`);
          // What cannot be read is shown as written, so the mistake is easy to spot.
          this.at = start + 1;
          text += '{';
        }
        continue;
      }
      text += this.source[this.at++];
    }
    flush();
    return out;
  }

  private group(depth: number): Node {
    this.at += 2;
    const nodes = this.nodes('?}', depth + 1);
    this.expect('?}', 'A {? group has no ?} at the end.');
    return { kind: 'group', nodes };
  }

  private value(depth: number): Node {
    this.at += 1;
    const terms = [this.term()];
    const joiners: Joiner[] = [];
    for (;;) {
      const joiner = /^::(and|or|xor)::/.exec(this.source.slice(this.at, this.at + 7))?.[1] as Joiner | undefined;
      if (!joiner) break;
      this.at += joiner.length + 4;
      joiners.push(joiner);
      terms.push(this.term());
    }
    let branches: Node[][] | null = null;
    if (this.source[this.at] === '[') {
      this.at += 1;
      branches = [this.branch(depth)];
      while (this.source.startsWith('||', this.at)) { this.at += 2; branches.push(this.branch(depth)); }
      this.expect(']', 'A condition has no ] at the end.');
    }
    this.expect('}', 'A value has no } at the end.');
    return { kind: 'value', terms, joiners, branches };
  }

  private branch(depth: number): Node[] {
    while (/\s/.test(this.source[this.at] ?? '')) this.at++;
    const quote = this.source[this.at];
    if (quote !== '"' && quote !== "'") throw new Failure('The texts of a condition have to be in quotes.');
    this.at += 1;
    const nodes = this.nodes(quote, depth + 1);
    this.expect(quote, 'A text has no closing quote.');
    while (/\s/.test(this.source[this.at] ?? '')) this.at++;
    return nodes;
  }

  private term(): Term {
    const name = /^([a-zA-Z]+)\.([a-zA-Z0-9]+)/.exec(this.source.slice(this.at, this.at + 80));
    if (!name) throw new Failure('A value is written like {stream.resolution}.');
    this.at += name[0].length;
    const modifiers: Modifier[] = [];
    while (this.source.startsWith('::', this.at) && !/^::(and|or|xor)::/.test(this.source.slice(this.at, this.at + 7))) {
      this.at += 2;
      modifiers.push(this.modifier());
    }
    return { section: name[1]!, field: name[2]!, modifiers };
  }

  private modifier(): Modifier {
    const rest = this.source.slice(this.at);
    const compare = /^(>=|<=|[=<>$^~])/.exec(rest)?.[1];
    if (compare) {
      this.at += compare.length;
      const value = /^(?:(?!::|\[|\}).)*/s.exec(this.source.slice(this.at))![0];
      this.at += value.length;
      return { name: compare, args: [value.trim()] };
    }
    const name = /^[a-zA-Z][a-zA-Z0-9]*/.exec(rest)?.[0];
    if (!name) throw new Failure('After :: comes the name of a modifier.');
    this.at += name.length;
    if (!(name.toLowerCase() in MODIFIERS)) this.problems.push(`There is no modifier called ${name}.`);
    const args: string[] = [];
    if (this.source[this.at] === '(') {
      this.at += 1;
      while (this.at < this.source.length && this.source[this.at] !== ')') args.push(this.argument());
      this.expect(')', `${name} has no ) at the end.`);
    }
    return { name: name.toLowerCase(), args };
  }

  private argument(): string {
    while (/\s/.test(this.source[this.at] ?? '')) this.at++;
    const quote = this.source[this.at];
    let value: string;
    if (quote === '"' || quote === "'") {
      const end = this.source.indexOf(quote, this.at + 1);
      if (end === -1) throw new Failure('A text has no closing quote.');
      value = this.source.slice(this.at + 1, end);
      this.at = end + 1;
    } else {
      value = /^[^,)]*/.exec(this.source.slice(this.at))![0];
      this.at += value.length;
      value = value.trim();
    }
    while (/[\s,]/.test(this.source[this.at] ?? '')) this.at++;
    return value;
  }

  private expect(text: string, problem: string) {
    if (!this.source.startsWith(text, this.at)) throw new Failure(problem);
    this.at += text.length;
  }
}

/* ---------- Modifiers ---------- */

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];
function bytes(value: number, base: number, digits: (size: number, unit: number) => number): string {
  let unit = 0;
  let size = value;
  while (size >= base && unit < UNITS.length - 1) { size /= base; unit++; }
  return `${Number(size.toFixed(digits(size, unit)))} ${UNITS[unit]}`;
}
const duration = (seconds: number) => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
};

/** One country for each language, for flags. */
const COUNTRY: Record<string, string> = {
  en: 'GB', cs: 'CZ', sk: 'SK', de: 'DE', fr: 'FR', es: 'ES', it: 'IT', pt: 'PT', pl: 'PL', hu: 'HU', uk: 'UA', ru: 'RU', nl: 'NL', sv: 'SE', no: 'NO', da: 'DK', fi: 'FI', el: 'GR', ro: 'RO',
  tr: 'TR', ar: 'SA', he: 'IL', hi: 'IN', ja: 'JP', ko: 'KR', zh: 'CN', vi: 'VN', th: 'TH',
};
export const flagOf = (language: string): string => {
  const country = COUNTRY[language];
  return country ? String.fromCodePoint(...[...country].map((letter) => 0x1f1e6 + letter.charCodeAt(0) - 65)) : language === 'multi' ? '🌐' : language;
};
let names: Intl.DisplayNames | undefined;
export const languageName = (code: string): string => {
  if (code === 'multi') return 'Multi';
  try { return (names ??= new Intl.DisplayNames('en', { type: 'language' })).of(code) ?? code; } catch { return code; }
};

const isEmpty = (value: FormatValue) => value === null || value === '' || (Array.isArray(value) && value.length === 0);
const textOf = (value: FormatValue): string => (value === null ? '' : Array.isArray(value) ? value.join(', ') : String(value));
const listOf = (value: FormatValue): string[] => (value === null ? [] : Array.isArray(value) ? value : [String(value)]);
const SMALL_CAPS = Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].map((letter, i) => [letter, [...'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'][i]!]));

/** For texts and lists of texts alike. */
const each = (change: (text: string, args: string[]) => string) => (value: FormatValue, args: string[]): FormatValue =>
  value === null ? null : Array.isArray(value) ? value.map((item) => change(item, args)) : change(String(value), args);
const number = (change: (value: number) => string) => (value: FormatValue): FormatValue => {
  const parsed = typeof value === 'number' ? value : value === null || value === '' ? NaN : Number(value);
  return Number.isFinite(parsed) ? change(parsed) : null;
};
const compare = (test: (text: string, wanted: string) => boolean) => (value: FormatValue, [wanted = '']: string[]): FormatValue =>
  (isEmpty(value) ? false : listOf(value).some((item) => test(item.toLowerCase(), wanted.toLowerCase())));
const measure = (test: (value: number, wanted: number) => boolean) => (value: FormatValue, [wanted = '']: string[]): FormatValue =>
  (isEmpty(value) ? false : test(Array.isArray(value) ? value.length : Number.parseFloat(String(value)), Number.parseFloat(wanted)));

const MODIFIERS: Record<string, (value: FormatValue, args: string[]) => FormatValue> = {
  upper: each((text) => text.toUpperCase()),
  lower: each((text) => text.toLowerCase()),
  title: each((text) => text.replace(/\p{L}[\p{L}'’]*/gu, (word) => word[0]!.toUpperCase() + word.slice(1).toLowerCase())),
  trim: each((text) => text.trim()),
  replace: each((text, [find = '', put = '']) => (find ? text.replaceAll(find, put) : text)),
  remove: each((text, args) => args.reduce((out, part) => (part ? out.replaceAll(part, '') : out), text)),
  truncate: each((text, [length = '']) => { const max = Math.max(1, Number(length) || 40); return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text; }),
  smallcaps: each((text) => [...text.toLowerCase()].map((letter) => SMALL_CAPS[letter] ?? letter).join('')),
  languagecode: each((text) => (text === 'multi' ? 'MULTI' : text.toUpperCase())),
  languageemoji: each((text) => flagOf(text)),
  languagename: each((text) => languageName(text)),
  length: (value) => (value === null ? null : Array.isArray(value) ? value.length : String(value).length),
  string: (value) => (value === null ? null : textOf(value)),
  bytes: number((value) => bytes(value, 1000, (_, unit) => (unit >= 3 ? 2 : 0))),
  bytes2: number((value) => bytes(value, 1024, (_, unit) => (unit >= 3 ? 2 : 0))),
  rbytes: number((value) => bytes(value, 1000, () => 0)),
  sbytes: number((value) => bytes(value, 1000, (size, unit) => (unit >= 3 && size < 100 ? 1 : 0))),
  time: number(duration),
  bitrate: number((value) => (value >= 1e6 ? `${Number((value / 1e6).toFixed(value < 1e7 ? 1 : 0))} Mbps` : `${Math.round(value / 1000)} kbps`)),
  join: (value, [separator = ', ']) => (isEmpty(value) ? null : listOf(value).join(separator.replaceAll('\\n', '\n'))),
  first: (value) => listOf(value)[0] ?? null,
  last: (value) => listOf(value).at(-1) ?? null,
  sort: (value) => (value === null ? null : [...listOf(value)].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))),
  reverse: (value) => (value === null ? null : [...listOf(value)].reverse()),
  unique: (value) => (value === null ? null : [...new Set(listOf(value))]),
  slice: (value, [from = '0', to]) => (value === null ? null : (Array.isArray(value) ? value : String(value)).slice(Number(from) || 0, to === undefined ? undefined : Number(to))),
  default: (value, [fallback = '']) => (isEmpty(value) ? fallback : value),
  exists: (value) => !isEmpty(value),
  istrue: (value) => (value === null ? null : value === true),
  isfalse: (value) => (value === null ? null : value === false),
  in: (value, args) => listOf(value).some((item) => args.some((arg) => arg.toLowerCase() === item.toLowerCase())),
  '=': compare((text, wanted) => text === wanted),
  '~': compare((text, wanted) => text.includes(wanted)),
  '^': compare((text, wanted) => text.startsWith(wanted)),
  $: compare((text, wanted) => text.endsWith(wanted)),
  '>': measure((a, b) => a > b), '>=': measure((a, b) => a >= b), '<': measure((a, b) => a < b), '<=': measure((a, b) => a <= b),
};
export const MODIFIER_NAMES = Object.keys(MODIFIERS).filter((name) => /^[a-z]/.test(name));

/* ---------- Writing a stream out ---------- */

/** Survives the removal of empty lines. */
const KEEP_LINE = '\u0001';

function evaluate({ terms, joiners }: Extract<Node, { kind: 'value' }>, context: FormatContext): FormatValue {
  const values = terms.map(({ section, field, modifiers }) => {
    if (section === 'tools') return field === 'newLine' ? KEEP_LINE : '';
    return modifiers.reduce<FormatValue>((value, { name, args }) => MODIFIERS[name]?.(value, args) ?? null, context[section]?.[field] ?? null);
  });
  const isTrue = (value: FormatValue) => value === true || (typeof value !== 'boolean' && !isEmpty(value));
  return joiners.reduce<FormatValue>((left, joiner, index) => {
    const [a, b] = [isTrue(left), isTrue(values[index + 1]!)];
    return joiner === 'and' ? a && b : joiner === 'or' ? a || b : a !== b;
  }, values[0]!);
}

function write(nodes: Node[], context: FormatContext, missing: { any: boolean }): string {
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') out += node.text;
    else if (node.kind === 'group') {
      const inner = { any: false };
      const text = write(node.nodes, context, inner);
      if (!inner.any) out += text;
    } else {
      const value = evaluate(node, context);
      if (!node.branches) {
        if (isEmpty(value)) missing.any = true;
        else out += textOf(value);
        continue;
      }
      const [yes, no, unsure] = node.branches;
      const chosen = value === null ? unsure ?? no : value === true || (value !== false && !isEmpty(value)) ? yes : no;
      out += write(chosen ?? [], context, { any: false });
    }
  }
  return out;
}

export function compileTemplate(source: string): CompiledTemplate {
  const reader = new Reader(source.slice(0, MAX_TEMPLATE));
  const nodes = reader.nodes(null, 0);
  const check = (list: Node[]) => {
    for (const node of list) {
      if (node.kind === 'group') check(node.nodes);
      if (node.kind !== 'value') continue;
      for (const { section, field } of node.terms) if (section !== 'tools' && !FIELD_NAMES.has(`${section}.${field}`)) reader.problems.push(`Sofiflix has no value called ${section}.${field}, so it stays empty.`);
      node.branches?.forEach(check);
    }
  };
  check(nodes);
  return { nodes, problems: [...new Set(reader.problems)].slice(0, 20) };
}

/** Lines left empty by missing values disappear, and so does a middle dot with nothing beside it. */
export function renderTemplate({ nodes }: CompiledTemplate, context: FormatContext): string {
  return write(nodes, context, { any: false })
    .split('\n')
    .map((line) => line.replace(/·(?:\s*·)+/g, '·').replace(/^\s*·\s*|\s*·\s*$/g, '').replace(/ {2,}/g, ' ').trim())
    .filter(Boolean).join('\n').replaceAll(KEEP_LINE, '\n').slice(0, MAX_OUTPUT);
}

export interface Formatted { title: string; body: string }

/** Prepares the chosen template once, then writes out one stream after another. */
export function createFormatter(settings: FormatSettings): (context: FormatContext) => Formatted {
  const template = findTemplate(settings);
  const title = compileTemplate(template.title);
  const body = compileTemplate(template.body);
  const replacements = settings.replacements.filter(({ find }) => find);
  const finish = (text: string) => replacements.reduce((out, { find, replace }) => out.replaceAll(find, replace), text);
  return (context) => ({ title: finish(renderTemplate(title, context)), body: finish(renderTemplate(body, context)) });
}

export const findTemplate = ({ template, custom }: Pick<FormatSettings, 'template' | 'custom'>): FormatTemplate =>
  [...BUILT_IN_TEMPLATES, ...custom].find((entry) => entry.id === template) ?? BUILT_IN_TEMPLATES[0]!;

/* ---------- What a template can use ---------- */

export const FORMAT_FIELDS: { name: string; about: string }[] = [
  { name: 'stream.resolution', about: '2160p, 1080p' }, { name: 'stream.quality', about: 'Remux, WEB-DL' }, { name: 'stream.encode', about: 'Video codec' }, { name: 'stream.visualTags', about: 'HDR formats, a list' },
  { name: 'stream.audioTags', about: 'Audio formats, a list' }, { name: 'stream.audioChannels', about: '5.1, 7.1, a list' }, { name: 'stream.languages', about: 'Language names, a list' },
  { name: 'stream.languageCodes', about: 'EN, CS, a list' }, { name: 'stream.languageEmojis', about: 'Flags, a list' }, { name: 'stream.size', about: 'Bytes. Use ::bytes' }, { name: 'stream.bitrate', about: 'Bits per second. Use ::bitrate' },
  { name: 'stream.duration', about: 'Seconds. Use ::time' }, { name: 'stream.filename', about: 'File name' }, { name: 'stream.title', about: 'Title in the file name' }, { name: 'stream.year', about: 'Year in the file name' },
  { name: 'stream.season', about: 'Season number' }, { name: 'stream.episode', about: 'Episode number' }, { name: 'stream.seasonEpisode', about: 'S01E02' }, { name: 'stream.releaseGroup', about: 'Release group' },
  { name: 'stream.editions', about: 'Extended, Remastered, a list' }, { name: 'stream.edition', about: 'The first of those' }, { name: 'stream.container', about: 'mkv, mp4' }, { name: 'stream.extension', about: 'The same' }, { name: 'stream.seeders', about: 'Number of seeders' },
  { name: 'stream.type', about: 'debrid, http, external' }, { name: 'stream.playable', about: 'Yes, no or unknown: works in this app' }, { name: 'stream.score', about: 'Points from your score rules' },
  { name: 'stream.keywordMatched', about: 'The preferred word it has' }, { name: 'stream.regexMatched', about: 'The preferred pattern it matches' }, { name: 'stream.message', about: 'Anything worth knowing' }, { name: 'stream.description', about: 'The add-on’s own text' },
  { name: 'service.name', about: 'Premiumize' }, { name: 'service.shortName', about: 'PM' }, { name: 'service.id', about: 'premiumize' }, { name: 'service.cached', about: 'Yes, no or unknown' },
  { name: 'addon.name', about: 'Who found it' }, { name: 'addon.others', about: 'Who else had it, a list' },
  { name: 'metadata.title', about: 'Title in the catalogue' }, { name: 'metadata.year', about: 'Its year' }, { name: 'metadata.type', about: 'movie or series' }, { name: 'metadata.season', about: 'Season you chose' }, { name: 'metadata.episode', about: 'Episode you chose' }, { name: 'metadata.runtime', about: 'Minutes' },
  { name: 'config.addonName', about: 'Sofiflix' },
];
const FIELD_NAMES = new Set(FORMAT_FIELDS.map((field) => field.name));

export const BUILT_IN_TEMPLATES: FormatTemplate[] = [
  {
    id: 'nuvio', name: 'Sofiflix',
    title: '{stream.resolution::replace("2160p","4K")::default("–")}',
    body: '{stream.filename::default("Unnamed video")}\n{stream.quality} · {stream.visualTags::join(" · ")} · {stream.encode} · {stream.audioTags::join(" · ")} · {stream.audioChannels::join(" · ")}\n{stream.size::sbytes} · {stream.languages::join(", ")} · {stream.releaseGroup} · {stream.container::upper}',
  },
  {
    id: 'compact', name: 'Compact',
    title: '{stream.resolution::replace("2160p","4K")::default("–")}',
    body: '{stream.quality::default("Video")}{? {stream.visualTags::first} ?} · {stream.encode} · {stream.size::sbytes} · {stream.languageCodes::join("/")}\n{service.shortName}{service.cached::istrue[" ready"||" to fetch"||""]} · {addon.name}',
  },
  {
    id: 'detailed', name: 'Detailed',
    title: '{stream.resolution::default("Unknown")}\n{service.shortName}{service.cached::istrue[" ⚡"||" ⏳"||""]}',
    body: '{stream.filename::default("Unnamed video")}\nVideo: {stream.quality} · {stream.encode} · {stream.visualTags::join(" · ")}\n{stream.audioTags::exists::or::stream.audioChannels::exists["Audio: {stream.audioTags::join(\' · \')} · {stream.audioChannels::join(\' · \')}"||""]}\n{stream.languages::exists["Languages: {stream.languages::join(\', \')}"||""]}\nSize: {stream.size::bytes::default("unknown")}{? · {stream.bitrate::bitrate} ?}{? · {stream.seeders} seeders ?}\nFrom {addon.name}{? · group {stream.releaseGroup} ?}',
  },
  {
    id: 'icons', name: 'Icons',
    title: '{service.cached::istrue["⚡ "||"⏳ "||""]}{stream.resolution::replace("2160p","4K")::default("–")}',
    body: '📄 {stream.filename::truncate(90)::default("Unnamed video")}\n🎥 {stream.quality::default("Video")} · {stream.encode} · {stream.visualTags::join(" · ")}\n{stream.audioTags::exists["🎧 {stream.audioTags::join(\' · \')} · {stream.audioChannels::join(\' · \')}"||""]}\n📦 {stream.size::sbytes::default("?")}{? · {stream.languageEmojis::join(" ")} ?}{? · 👤 {stream.seeders} ?}\n🔎 {addon.name}{? · {service.name} ?}',
  },
  { id: 'file-name', name: 'File name only', title: '{stream.resolution::default("–")}', body: '{stream.filename::default("Unnamed video")}' },
];

/** Made-up releases for trying templates and filters out. */
export const SAMPLE_CONTEXTS: { label: string; context: FormatContext }[] = [
  {
    label: 'Ready in a service',
    context: {
      stream: {
        resolution: '2160p', quality: 'WEB-DL', encode: 'HEVC', visualTags: ['Dolby Vision', 'HDR10+'], audioTags: ['Dolby Atmos', 'Dolby Digital Plus'], audioChannels: ['5.1'], languages: ['English', 'Czech'], languageCodes: ['EN', 'CS'], languageEmojis: ['🇬🇧', '🇨🇿'],
        size: 21_400_000_000, bitrate: 25_000_000, duration: 6840, filename: 'Open.Film.2024.2160p.WEB-DL.DV.HDR10+.DDP5.1.Atmos.H.265-SAMPLE.mkv', title: 'Open Film', year: 2024, season: null, episode: null, seasonEpisode: null, releaseGroup: 'SAMPLE', editions: null, edition: null,
        container: 'mkv', extension: 'mkv', seeders: 120, type: 'debrid', playable: null, score: 0, keywordMatched: null, regexMatched: null, message: null, description: null,
      },
      service: { id: 'premiumize', name: 'Premiumize', shortName: 'PM', cached: true }, addon: { name: 'Example add-on', others: ['Second add-on'] },
      metadata: { title: 'Open Film', year: 2024, type: 'movie', season: null, episode: null, runtime: 114 }, config: { addonName: 'Sofiflix' },
    },
  },
  {
    label: 'Direct link, little known',
    context: {
      stream: {
        resolution: '1080p', quality: null, encode: null, visualTags: null, audioTags: null, audioChannels: null, languages: null, languageCodes: null, languageEmojis: null, size: 1_900_000_000, bitrate: null, duration: null,
        filename: 'open-show-s01e02.mp4', title: 'open show', year: null, season: 1, episode: 2, seasonEpisode: 'S01E02', releaseGroup: null, editions: null, edition: null, container: 'mp4', extension: 'mp4', seeders: null, type: 'http', playable: true, score: 0,
        keywordMatched: null, regexMatched: null, message: null, description: null,
      },
      service: { id: null, name: null, shortName: null, cached: null }, addon: { name: 'Example add-on', others: null },
      metadata: { title: 'Open Show', year: 2023, type: 'series', season: 1, episode: 2, runtime: 42 }, config: { addonName: 'Sofiflix' },
    },
  },
];
