import type { BrowserFormat, Playability } from '@sofiflix/shared';

const MIME: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime', ogv: 'video/ogg',
  avi: 'video/x-msvideo', ts: 'video/mp2t', m2ts: 'video/mp2t', mpg: 'video/mpeg', mpeg: 'video/mpeg', wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv', m3u8: 'application/vnd.apple.mpegurl',
};

export const mimeForContainer = (container: string | null): string | null => (container ? MIME[container] ?? null : null);

/** What the browser that asks can play. Null when it did not say. */
export type Plays = readonly BrowserFormat[] | null;

const COMMON = ['mp4', 'm4v', 'webm', 'mov', 'mkv'];

/** Judges an original file. Anything that is not sure to work, sound included, is "uncertain" and never "playable". */
export function assessOriginal(container: string | null, videoCodec: string | null, audio: string[], plays: Plays = null, hdr: string[] = []): { playability: Playability; note: string | null } {
  const unsupported = (note: string) => ({ playability: 'unsupported' as const, note });
  const uncertain = (note: string) => ({ playability: 'uncertain' as const, note });
  const refused = (format: BrowserFormat) => plays !== null && !plays.includes(format);
  const video = (videoCodec ?? '').toLowerCase();
  const sound = audio.join(' ').toLowerCase();

  if (container === 'm3u8') return { playability: 'playable', note: null };
  if (container === 'ogv') return uncertain('Ogg video only plays in some browsers.');
  if (!container) return unsupported('The file format is not recognised.');
  if (!COMMON.includes(container)) return unsupported(`${container.toUpperCase()} files do not play in browsers.`);

  const mkv = container === 'mkv';
  const hevc = /hevc|265/.test(video);
  if (/mpeg-?4|xvid|divx/.test(video)) return unsupported('Browsers cannot decode this video format.');
  if (mkv && refused('mkv')) return unsupported('This browser does not play MKV files. A newer version of it does.');
  if (hevc && refused('hevc')) return unsupported('This browser cannot decode HEVC video.');

  // Without a normal HDR picture inside, a browser that does not know Dolby Vision shows purple and green.
  if (hdr.length === 1 && hdr[0] === 'Dolby Vision' && !plays?.includes('vision')) return uncertain('The colours will probably look wrong: Dolby Vision without normal HDR.');

  // Browsers skip sound they cannot decode and play the picture. A second track in a common format saves it.
  if (!/aac|opus|mp3|flac|vorbis/.test(sound)) {
    // Discs often carry the same sound once more as Dolby Digital, which the player then takes.
    const second = /dolby digital|ac-?3/.test(sound) && plays?.includes('dolby');
    if (/dts|truehd/.test(sound) && !second) return uncertain('Plays without sound: browsers cannot decode DTS or TrueHD.');
    if (/dolby|atmos|ac-?3/.test(sound) && !plays?.includes('dolby')) return uncertain(plays ? 'Plays without sound: this browser cannot decode Dolby.' : 'May play without sound: many browsers cannot decode Dolby.');
  }
  if (mkv && !plays) return uncertain('MKV files only play in some browsers.');
  if (hevc && !plays) return uncertain('HEVC video only plays in some browsers.');
  if (container === 'mov') return uncertain('QuickTime files only play in some browsers.');
  if (mkv && (!videoCodec || !audio.length)) return uncertain('Nothing says which video and sound formats are inside, so it may not play fully.');
  return { playability: 'playable', note: null };
}
