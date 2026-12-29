import { AppError } from './errors';

/** Subtitle files are often saved in old Windows encodings rather than UTF-8. */
export function decodeSubtitle(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // windows-1250 covers Czech, Slovak, Polish and Hungarian, and matches 1252 for most Western letters.
    return new TextDecoder('windows-1250').decode(bytes);
  }
}

/** Browsers only accept WebVTT. SubRip differs in its header and its decimal commas. */
export function toWebVtt(source: string): string {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
  if (text.startsWith('WEBVTT')) return `${text}\n`;
  if (!/\d{1,2}:\d{2}:\d{2}[,.]\d{1,3}\s*-->/.test(text)) {
    throw new AppError('unsupported_media', 'That subtitle file is not in SRT or VTT format.');
  }
  const cues = text
    .replace(/(\d{1,2}:\d{2}:\d{2})[,.](\d{1,3})/g, (_, time: string, ms: string) => `${time.padStart(8, '0')}.${ms.padEnd(3, '0')}`)
    // Notes such as {\an8}, which move a line to the top, stay in for the player.
    .replace(/<\/?font[^>]*>/gi, '');
  return `WEBVTT\n\n${cues}\n`;
}

const LANGUAGE_TAGS: Record<string, [code: string, label: string]> = {
  en: ['en', 'English'], eng: ['en', 'English'], english: ['en', 'English'],
  cs: ['cs', 'Czech'], cz: ['cs', 'Czech'], cze: ['cs', 'Czech'], ces: ['cs', 'Czech'], czech: ['cs', 'Czech'],
  sk: ['sk', 'Slovak'], slo: ['sk', 'Slovak'], slk: ['sk', 'Slovak'], slovak: ['sk', 'Slovak'],
  de: ['de', 'German'], ger: ['de', 'German'], deu: ['de', 'German'], german: ['de', 'German'],
  fr: ['fr', 'French'], fre: ['fr', 'French'], fra: ['fr', 'French'], french: ['fr', 'French'],
  es: ['es', 'Spanish'], spa: ['es', 'Spanish'], spanish: ['es', 'Spanish'],
  it: ['it', 'Italian'], ita: ['it', 'Italian'], pl: ['pl', 'Polish'], pol: ['pl', 'Polish'],
  pt: ['pt', 'Portuguese'], por: ['pt', 'Portuguese'], ja: ['ja', 'Japanese'], jpn: ['ja', 'Japanese'],
};

/** Codes that subtitle sites made up, next to the standard ones. */
const SITE_CODES: Record<string, string> = { pob: 'pt-BR', pb: 'pt-BR', scc: 'sr', zht: 'zh-Hant', zhe: 'zh', spl: 'es-419', cz: 'cs', gr: 'el', jp: 'ja', ua: 'uk' };
const languageNames = new Intl.DisplayNames('en', { type: 'language' });

/** For providers that name the language themselves, as a code or a word. */
export function languageOf(tag: string): { language: string | null; label: string } {
  const text = tag.trim();
  const hit = LANGUAGE_TAGS[text.toLowerCase()];
  if (hit) return { language: hit[0], label: hit[1] };
  try {
    // Turns three-letter codes into two-letter ones: "ind" becomes "id".
    const [code = ''] = Intl.getCanonicalLocales(SITE_CODES[text.toLowerCase()] ?? text.replace(/_/g, '-'));
    const name = languageNames.of(code);
    if (name && name.toLowerCase() !== code.toLowerCase() && !code.startsWith('und')) return { language: code.split('-')[0]!, label: name };
  } catch { /* A name of its own, such as "Signs & Songs". */ }
  return { language: null, label: text.slice(0, 40) || 'Unknown' };
}

/**
 * The protocol has no place for the release a subtitle was made for. The
 * OpenSubtitles add-on sends it in fields of its own, and others put it into
 * the id, such as "v3+|12987684|Film.2010.WEBRip".
 */
export function releaseName({ id = '', url, subtitleFileName, movieReleaseName }: { id?: string | undefined; url: string; subtitleFileName?: string | null | undefined; movieReleaseName?: string | null | undefined }): string | null {
  const isName = (text: string) => text.length >= 6 && /[a-z]{3}/i.test(text) && /[\s._-]/.test(text) && !/^[0-9a-f-]{20,}$/i.test(text);
  const bare = (name: string) => name.replace(/\.(srt|vtt|sub|ass|ssa|txt)$/i, '').trim();
  const named = [subtitleFileName ?? '', movieReleaseName ?? '', id.split('|').at(-1)!].map(bare).find(isName);
  if (named) return named.slice(0, 200);
  let file = '';
  try { file = decodeURIComponent(new URL(url).pathname.split('/').at(-1) ?? ''); } catch { /* Not a usable address. */ }
  return /\.(srt|vtt|sub|ass)$/i.test(file) && isName(file.replace(/\.\w+$/, '')) ? file.replace(/\.\w+$/, '').slice(0, 200) : null;
}

/** Reads the language from names like "Film.en.srt" or "2_English.srt". */
export function subtitleLanguage(fileName: string): { language: string | null; label: string } {
  const parts = fileName.toLowerCase().replace(/\.(srt|vtt)$/, '').split(/[\s._\-()[\]]+/).reverse();
  for (const part of parts.slice(0, 3)) {
    const hit = LANGUAGE_TAGS[part];
    if (hit) return { language: hit[0], label: /forced/i.test(fileName) ? `${hit[1]} (forced)` : hit[1] };
  }
  return { language: null, label: fileName.replace(/\.(srt|vtt)$/i, '').slice(-40) };
}
