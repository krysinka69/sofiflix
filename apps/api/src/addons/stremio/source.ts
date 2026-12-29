import type { AddonManifest, EpisodeKey } from '@sofiflix/shared';
import { z } from 'zod';
import type { Env } from '../../env';
import { deliveryOf } from '../../lib/delivery';
import { AppError } from '../../lib/errors';
import { mimeForContainer } from '../../lib/playability';
import { fetchOutside, outsideUrl } from '../../lib/public-fetch';
import { extensionOf } from '../../lib/release';
import { languageOf, releaseName } from '../../lib/subtitles';
import type { AddonSource, SubtitleFile } from '../types';
import { addonVideoId, offers, requestResource } from './protocol';
import { addonLocatorSchema, toCandidate } from './streams';

/** More than anyone looks through, and enough to keep one add-on from using up the Worker's time. */
const MAX_RESULTS = 400;
const subtitleSchema = z.object({ id: z.union([z.string(), z.number()]).transform(String).optional(), url: z.string(), lang: z.string(), subtitleFileName: z.string().nullish().catch(null), movieReleaseName: z.string().nullish().catch(null) });

export function createStremioAddon(address: URL, manifest: AddonManifest, env: Env): AddonSource {
  return {
    offers: (resource, type) => offers(manifest, resource, type),

    async streams(request, signal) {
      const videoId = await addonVideoId(manifest, 'stream', request);
      const raw = await requestResource(address, env, 'stream', request.identity.type, videoId, {}, signal);
      const { season, episode, identity } = request;
      const episodes: EpisodeKey[] = season === null || episode === null ? [] : [{ season, episode }, (await request.imdbNumbering()) ?? { season, episode }];
      return raw.slice(0, MAX_RESULTS).flatMap((stream) => toCandidate(stream, { env, title: identity.title, episodes, plays: request.plays }) ?? []);
    },

    async subtitles(request, file, signal) {
      const videoId = await addonVideoId(manifest, 'subtitles', request);
      const extra = { ...(file.name ? { filename: file.name } : {}), ...(file.size ? { videoSize: String(file.size) } : {}) };
      const raw = await requestResource(address, env, 'subtitles', request.identity.type, videoId, extra, signal);
      return raw.slice(0, 800).flatMap((entry, index): SubtitleFile[] => {
        const parsed = subtitleSchema.safeParse(entry);
        return parsed.success ? [{ id: (parsed.data.id ?? String(index)).slice(0, 200), ...languageOf(parsed.data.lang), name: releaseName(parsed.data), source: { kind: 'url', url: parsed.data.url } }] : [];
      });
    },

    /**
     * Many add-ons answer with an address on their own host that redirects to the
     * video, often with the owner's key in it. That redirect is followed here, so
     * the browser gets the video's address and an error can be explained. Any
     * other host is left to the browser and never contacted from the server.
     */
    async open(locator, signal) {
      const { url: raw, fileName, subtitles } = addonLocatorSchema.parse(JSON.parse(locator));
      let url = outsideUrl(raw, env);
      let type: string | null = null;
      const isOwn = (target: URL) => target.host === address.host;
      if (isOwn(url)) {
        const result = await fetchOutside(url, 'The add-on', env, { headers: { range: 'bytes=0-0', 'user-agent': 'stream-client' }, timeoutMs: 30_000, signal }, isOwn);
        if ('leavesTo' in result) url = result.leavesTo;
        else {
          url = result.url;
          type = result.response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null;
          await result.response.body?.cancel();
          const { status } = result.response;
          if (status === 401 || status === 403) throw new AppError('provider_auth', 'The add-on refused to open this source. Its link or settings may have expired.');
          if (status === 404 || status === 410) throw new AppError('link_expired', 'The add-on no longer has this source. Pick another one.');
          if (status >= 400) throw new AppError('provider_error', `The add-on could not open this source (${status}).`);
          if (type && /^text\/html|^application\/json/.test(type)) throw new AppError('unsupported_media', 'The add-on answered with a page instead of a video.');
        }
      }
      const hls = !!type && /mpegurl/.test(type);
      return {
        url: url.toString(), fileName, delivery: hls ? 'hls' : deliveryOf(url.toString()),
        mimeType: hls || type?.startsWith('video/') ? type : mimeForContainer(extensionOf(fileName ?? '') ?? extensionOf(url.pathname)),
        subtitles: subtitles.map((track, index) => ({ id: String(index), ...languageOf(track.lang), source: { kind: 'url' as const, url: track.url } })),
      };
    },
  };
}
