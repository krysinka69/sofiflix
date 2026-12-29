import type { EngineTrack } from './engine';

type Track = Pick<EngineTrack, 'label' | 'language'>;

const english = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
/** "eng", "en-US" and "en" are the same language. Null for codes that are none, which streams do contain. */
function plain(code: string | null): string | null {
  if (!code) return null;
  try {
    const { language } = new Intl.Locale(code);
    return language !== 'und' && english.of(language) ? language : null;
  } catch { return null; }
}
/** Somebody talking about the film, or describing it, is not its sound. */
const ASIDE = /comment|descri|\bAD\b|karaoke|isolated/i;

/** Which sound track to start with: the current one, unless only another one is in the wanted language. */
export function pickTrack(tracks: Track[], current: number, wanted: string | null): number {
  if (!wanted) return current;
  const name = english.of(wanted)?.toLowerCase();
  const speaks = ({ language, label }: Track) => {
    const code = plain(language);
    return code ? code === wanted : !!name && label.toLowerCase().includes(name);
  };
  const fits = (track: Track | undefined) => !!track && speaks(track) && !ASIDE.test(track.label);
  if (fits(tracks[current])) return current;
  const other = tracks.findIndex(fits);
  return other === -1 ? current : other;
}

/** Names that mention another language, or several, are worth a look inside. */
export const mayHaveSeveral = (fileName: string | null) =>
  /\b(multi|dual|dub(bed)?|ita(lian)?|ger(man)?|deutsch|fre(nch)?|vf[fqi2]?|vof|spa(nish)?|latino|castellano|cze?(ch)?|slovak|pol(ish)?|hun(garian)?|rus(sian)?|ukr(ainian)?|hin(di)?|tam(il)?|tel(ugu)?|jpn|japanese|kor(ean)?|chi(nese)?|por(tuguese)?|tur(kish)?)\b/i.test((fileName ?? '').replace(/_/g, ' '));
