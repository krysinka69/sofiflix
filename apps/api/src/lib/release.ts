/** Reads what a file name says about a video. Pure text work, no network. */
export interface ReleaseInfo {
  /** Best guess at the title part, or the whole name when nothing marks its end. */
  title: string;
  /** True when a year, episode or quality tag showed where the title ends. */
  titleIsExact: boolean;
  year: number | null;
  season: number | null;
  episodes: number[];
  resolution: number | null;
  quality: string | null;
  videoCodec: string | null;
  /** Best first. One track is often described by several, such as TrueHD with Atmos. */
  audio: string[];
  /** Best first. */
  hdr: string[];
  channels: string[];
  languages: string[];
  releaseGroup: string | null;
  editions: string[];
  container: string | null;
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ts', 'm2ts', 'mpg', 'mpeg', 'wmv', 'flv', 'ogv', 'm3u8']);
const SUBTITLE_EXTENSIONS = new Set(['srt', 'vtt']);

export function extensionOf(name: string): string | null {
  return /\.([a-z0-9]{2,4})$/i.exec(name)?.[1]?.toLowerCase() ?? null;
}
export const isVideoFile = (name: string, mime?: string | null) =>
  VIDEO_EXTENSIONS.has(extensionOf(name) ?? '') || !!mime?.startsWith('video/');
export const isSubtitleFile = (name: string) => SUBTITLE_EXTENSIONS.has(extensionOf(name) ?? '');
export const isSample = (name: string) => /(^|[\s._\-/([])(sample|trailer|featurette|extras?)([\s._\-/)\]]|$)/i.test(name);

const QUALITY: [RegExp, string][] = [
  [/\bremux\b/i, 'Remux'],
  [/\b(blu-?ray|bdrip|brrip|bdremux)\b/i, 'Blu-ray'],
  [/\bweb-?dl\b/i, 'WEB-DL'],
  [/\bweb-?rip\b/i, 'WEBRip'],
  [/\bweb\b/i, 'WEB'],
  [/\bhdtv\b/i, 'HDTV'],
  [/\b(dvd-?scr|bd-?scr|web-?scr|screener|scr)\b/i, 'Screener'],
  [/\b(dvd(rip)?|dvd-?[59r])\b/i, 'DVD'],
  [/\b(telesync|hd-?ts|ts-?rip|telecine|hd-?tc|tc-?rip)\b/i, 'Telesync'],
  [/\b(cam|cam-?rip|hd-?cam)\b/i, 'CAM'],
];
const CODEC: [RegExp, string][] = [
  [/\b(x265|h[. ]?265|hevc)\b/i, 'HEVC'],
  [/\b(x264|h[. ]?264|avc)\b/i, 'H.264'],
  [/\bav1\b/i, 'AV1'],
  [/\bvp9\b/i, 'VP9'],
  [/\b(xvid|divx)\b/i, 'MPEG-4'],
  [/\bmpeg-?2\b/i, 'MPEG-2'],
];
/** One entry per family, because "DTS-HD MA" should not also count as plain DTS. */
const AUDIO: [RegExp, string][][] = [
  [[/\batmos\b/i, 'Dolby Atmos']],
  [[/\btrue-?hd/i, 'Dolby TrueHD']],
  [[/\bdts[-: ]?x\b/i, 'DTS:X'], [/\bdts-?hd[ -]?ma\b/i, 'DTS-HD MA'], [/\bdts-?hd\b/i, 'DTS-HD'], [/\bdts/i, 'DTS']],
  [[/\bflac/i, 'FLAC']],
  [[/\b(ddp|dd\+|e-?ac-?3)/i, 'Dolby Digital Plus'], [/\b(dd|ac-?3)(\b|\d)/i, 'Dolby Digital']],
  [[/\bopus/i, 'Opus']],
  [[/\baac/i, 'AAC']],
  [[/\bmp3\b/i, 'MP3']],
];
const EDITIONS: [RegExp, string][] = [
  [/\bextended\b/i, 'Extended'], [/\bdirector'?s cut\b/i, 'Director’s Cut'], [/\bfinal cut\b/i, 'Final Cut'], [/\btheatrical\b/i, 'Theatrical'], [/\bunrated\b/i, 'Unrated'], [/\buncut\b/i, 'Uncut'],
  [/\bremaster(ed)?\b/i, 'Remastered'], [/\bimax\b/i, 'IMAX'], [/\bcriterion\b/i, 'Criterion'], [/\bopen matte\b/i, 'Open Matte'], [/\bspecial edition\b/i, 'Special Edition'],
];
const LANGUAGES: [RegExp, string][] = [
  [/\b(multi|dual)\b/i, 'multi'],
  // Two letters only count in capitals, because episode titles have words like "En".
  [/\b(eng|english)\b/i, 'en'], [/\bEN\b/, 'en'], [/\bFR\b/, 'fr'], [/\b(cz|cze|czech|cesky|cz ?dab(ing)?)\b/i, 'cs'], [/\b(sk|slo|slovak|sk ?dab(ing)?)\b/i, 'sk'],
  [/\b(ger|german|deutsch)\b/i, 'de'], [/\b(fre|french|truefrench|subfrench|vostfr|vf[fqi2]?|vof)\b/i, 'fr'], [/\b(ita|italian)\b/i, 'it'],
  [/\b(spa|spanish|castellano|latino)\b/i, 'es'], [/\b(pol|polish|lektor)\b/i, 'pl'], [/\b(jpn|japanese)\b/i, 'ja'], [/\b(rus|russian)\b/i, 'ru'],
  [/\b(por|portuguese|dublado)\b/i, 'pt'], [/\b(hun|hungarian)\b/i, 'hu'], [/\b(ukr|ukrainian)\b/i, 'uk'], [/\b(tur|turkish)\b/i, 'tr'], [/\b(kor|korean)\b/i, 'ko'],
  [/\b(hin|hindi)\b/i, 'hi'], [/\b(chi|chinese|mandarin)\b/i, 'zh'], [/\b(dut|dutch|flemish)\b/i, 'nl'], [/\b(swe|swedish)\b/i, 'sv'], [/\b(vie|vietnamese)\b/i, 'vi'],
];

const EPISODE_PATTERNS = [
  /\bs(\d{1,2})[ ._-]*e(\d{1,3})(?:[ ._-]*(?:e|-e?)(\d{1,3}))?\b/i,
  /\b(\d{1,2})x(\d{2,3})\b/i,
  /\bseason[ ._-]*(\d{1,2})[ ._-]*episode[ ._-]*(\d{1,3})\b/i,
];

const RESOLUTION = /\b(2160|1440|1080|720|576|480|360|240)[pi]\b|\b(4k|uhd)\b/i;
const toResolution = (match: RegExpExecArray | null) => (match ? (match[1] ? Number(match[1]) : 2160) : null);

export type ReleaseTags = Pick<ReleaseInfo, 'resolution' | 'quality' | 'videoCodec' | 'audio' | 'hdr' | 'channels' | 'languages' | 'editions'>;

/** Reads quality marks from any text. `languageText` can be narrower, because titles contain words like "Italian". */
export function parseTags(text: string, languageText = text): ReleaseTags {
  return {
    resolution: toResolution(RESOLUTION.exec(text)),
    quality: firstMatch(text, QUALITY),
    videoCodec: firstMatch(text, CODEC),
    audio: AUDIO.flatMap((family) => firstMatch(text, family) ?? []),
    hdr: [
      ...(/\b(dolby ?vision|dovi|dv)\b/i.test(text) ? ['Dolby Vision'] : []),
      ...(/\bhdr10(\+|p\b|plus)/i.test(text) ? ['HDR10+'] : /\bhdr10\b/i.test(text) ? ['HDR10'] : /\bhdr\b/i.test(text) ? ['HDR'] : []),
      ...(/\bhlg\b/i.test(text) ? ['HLG'] : []), ...(/\bsdr\b/i.test(text) ? ['SDR'] : []),
    ],
    channels: channelsIn(text),
    editions: EDITIONS.filter(([pattern]) => pattern.test(text)).map(([, name]) => name),
    languages: [...new Set(LANGUAGES.filter(([pattern]) => pattern.test(languageText)).map(([, code]) => code))],
  };
}

/** Dots are often lost, so "5 1" right after a sound format counts as well as "5.1" anywhere. */
function channelsIn(text: string): string[] {
  const found = [...text.matchAll(/(?<![\d.])([125678])\.([01])(?![\d.])|(?:dd|ddp|dd\+|ac-?3|aac|dts|dts-?hd|ma|truehd|atmos|flac|opus|dts-?x)[ -]?([125678]) ([01])(?!\d)/gi)]
    .map((match) => `${match[1] ?? match[3]}.${match[2] ?? match[4]}`);
  const spoken = /\b([268])ch\b/i.exec(text)?.[1];
  if (spoken) found.push({ 2: '2.0', 6: '5.1', 8: '7.1' }[spoken]!);
  return [...new Set(found)].filter((value) => ['7.1', '6.1', '5.1', '2.0', '1.0'].includes(value)).sort().reverse();
}

const NOT_A_GROUP = /^(dl|rip|hd|ma|ray|sd|uhd|hdr|x|es|x?26[45]|\d+[pi]?|remux|web|bluray|sample|mkv|mp4|aac|dts|multi|dubbed|subbed)$/i;
/** The name after the last dash. Only looked for behind the title, so "Spider-Man" has none. */
function groupIn(tail: string, base: string): string | null {
  const name = /-\s?([\p{L}\p{N}]{2,25})$/u.exec(tail.replace(/\s*[[(][^\])]*[\])]\s*$/, '').trim())?.[1];
  if (name && !NOT_A_GROUP.test(name)) return name;
  // Anime releases put it first: "[Group] Show - 01".
  return /^\s*\[([^\]]{2,30})\]\s*\S/.exec(base)?.[1] ?? null;
}

const firstMatch = (text: string, table: [RegExp, string][]) => table.find(([pattern]) => pattern.test(text))?.[1] ?? null;

export function parseRelease(fileName: string): ReleaseInfo {
  const extension = extensionOf(fileName);
  const known = extension !== null && (VIDEO_EXTENSIONS.has(extension) || SUBTITLE_EXTENSIONS.has(extension));
  const container = known ? extension : null;
  const base = known ? fileName.slice(0, -(extension!.length + 1)) : fileName;
  // Drop a leading "[Group] " or "www.site.tld - ".
  const clean = base.replace(/^\s*\[[^\]]{1,30}\]\s*/, '').replace(/^www\.[^\s]+\s*-\s*/i, '');
  const text = clean.replace(/[._]+/g, ' ');

  let end = text.length;
  let season: number | null = null;
  const episodes: number[] = [];
  for (const pattern of EPISODE_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    season = Number(match[1]);
    const first = Number(match[2]);
    const last = match[3] ? Number(match[3]) : first;
    for (let e = first; e <= Math.min(last, first + 30); e++) episodes.push(e);
    end = Math.min(end, match.index);
    break;
  }
  if (season === null) {
    const pack = /\b(?:s|season )(\d{1,2})\b/i.exec(text);
    if (pack) {
      season = Number(pack[1]);
      end = Math.min(end, pack.index);
    }
  }

  const resolutionMatch = RESOLUTION.exec(text);
  if (resolutionMatch) end = Math.min(end, resolutionMatch.index);
  for (const [pattern] of [...QUALITY, ...CODEC]) {
    const match = pattern.exec(text);
    if (match && match.index > 0) end = Math.min(end, match.index);
  }

  // The last year before the tags is the release year, so "2001 A Space Odyssey 1968"
  // and "Blade Runner 2049 2017" both work. A year still to come belongs to the title.
  const years = [...text.matchAll(/(?<=^|[\s([])(?:19|20)\d{2}(?=$|[\s)\]])/g)]
    .filter((match) => match.index > 0 && Number(match[0]) <= new Date().getFullYear() + 1);
  const releaseYear = years.filter((match) => match.index <= end).at(-1) ?? years[0];
  if (releaseYear) end = Math.min(end, releaseYear.index);

  return {
    title: text.slice(0, end).replace(/[\s([{-]+$/, '').trim(),
    titleIsExact: end < text.length,
    year: releaseYear ? Number(releaseYear[0]) : null,
    season, episodes, container, releaseGroup: end < text.length ? groupIn(text.slice(end), base) : null,
    ...parseTags(text, text.slice(end)),
  };
}

export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKD').replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an) /, '');
}

/** Heights vary with the shape of the picture. These are the sizes people sort and filter by. */
export function resolutionLabel(height: number | null): string | null {
  if (!height) return null;
  const steps: [number, string][] = [[1800, '2160p'], [1200, '1440p'], [800, '1080p'], [620, '720p'], [530, '576p'], [420, '480p'], [300, '360p']];
  return steps.find(([least]) => height >= least)?.[1] ?? '240p';
}
