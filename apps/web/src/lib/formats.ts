import { BROWSER_FORMATS, type BrowserFormat } from '@sofiflix/shared';
import { canRebuild, canRepack } from '@/player/sound';

const PROBES: Record<BrowserFormat, string> = { mkv: 'video/x-matroska; codecs="avc1.640028"', hevc: 'video/mp4; codecs="hvc1.1.6.L120.90"', dolby: 'video/mp4; codecs="ec-3"', vision: 'video/mp4; codecs="dvh1.05.06"' };
export const playsNatively = (format: BrowserFormat) => document.createElement('video').canPlayType(PROBES[format]) !== '';

/**
 * The server judges files, but only the browser knows what it can play. This goes with every search.
 * Dolby also counts when the player can convert it, and MKV when it can repackage it. A repackaged
 * file loses what Dolby Vision needs, so that only counts where MKV files play as they are.
 */
export function browserFormats(): BrowserFormat[] {
  return BROWSER_FORMATS.filter((format) => {
    if (format === 'vision') return playsNatively(format) && playsNatively('mkv');
    return playsNatively(format) || (format === 'dolby' && canRebuild()) || (format === 'mkv' && canRepack());
  });
}
