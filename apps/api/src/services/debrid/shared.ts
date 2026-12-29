import type { z } from 'zod';
import type { PlaybackTarget, SubtitleFile, TorrentLocation } from '../../addons/types';
import { deliveryOf } from '../../lib/delivery';
import { AppError } from '../../lib/errors';
import { fetchWithTimeout, readJson, type RequestOptions } from '../../lib/http';
import { mimeForContainer } from '../../lib/playability';
import { extensionOf, isSample, isSubtitleFile, isVideoFile, parseRelease } from '../../lib/release';
import { subtitleLanguage } from '../../lib/subtitles';
import { publicHttpsUrl } from '../../lib/url-guard';
import { chooseFile, type TorrentFile } from './files';
import type { WantedFile } from './types';

export const magnetOf = (torrent: TorrentLocation, name?: string) =>
  `magnet:?xt=urn:btih:${torrent.infoHash}${name ? `&dn=${encodeURIComponent(name)}` : ''}${torrent.trackers.map((tracker) => `&tr=${encodeURIComponent(tracker)}`).join('')}`;

export const notReady = (service: string) =>
  new AppError('not_ready', `${service} does not have this ready. You can ask it to fetch it, or pick another source.`);

export const refusedKey = (service: string) => new AppError('provider_auth', `${service} did not accept the API key.`);

/** Any reply is read as JSON, because services explain their errors in the body. */
export async function serviceJson<S extends z.ZodType>(service: string, url: string | URL, schema: S, options: RequestOptions): Promise<{ status: number; data: z.output<S> }> {
  const response = await fetchWithTimeout(url, service, { timeoutMs: 15_000, ...options, headers: { accept: 'application/json', ...(options.headers as Record<string, string> | undefined) } });
  if (response.status === 429) {
    await response.body?.cancel();
    throw new AppError('rate_limited', `${service} is limiting requests. Try again in a moment.`);
  }
  if (response.status >= 500) {
    await response.body?.cancel();
    throw new AppError('provider_error', `${service} is having problems (${response.status}).`);
  }
  // An empty list sometimes arrives as an empty body.
  if (response.status === 204) return { status: 204, data: schema.parse(null) };
  return { status: response.status, data: await readJson(response, service, schema) };
}

export const nameOf = (path: string) => path.split('/').at(-1) || path;

/** The one file that was asked for, or an explanation of why it cannot be told. */
export function requireFile<File extends TorrentFile>(files: File[], torrent: TorrentLocation, wanted: WantedFile): File {
  const file = chooseFile(files, torrent.fileName, wanted);
  if (file) return file;
  const videos = files.filter((entry) => isVideoFile(entry.path)).length;
  throw new AppError('provider_error', videos
    ? `This torrent has ${videos} videos, and none is clearly the ${wanted.type === 'tv' ? 'episode' : 'film'} you want. Pick another source.`
    : 'This torrent has no video in it. Pick another source.');
}

/** Checks the link a service returned before it goes to the browser. */
export function targetFor(url: string, name: string, { converted = false, subtitles = [] }: { converted?: boolean; subtitles?: SubtitleFile[] } = {}): PlaybackTarget {
  publicHttpsUrl(url);
  return { url, fileName: name, delivery: deliveryOf(url), mimeType: converted ? null : mimeForContainer(extensionOf(name)), subtitles };
}

/** Subtitles next to a film belong to it; in a season folder only the same episode's do. */
export function matchingSubtitles<File extends { name: string }>(videoName: string, siblings: File[]): File[] {
  const subtitles = siblings.filter((file) => isSubtitleFile(file.name));
  const video = parseRelease(videoName);
  const videos = siblings.filter((file) => isVideoFile(file.name) && !isSample(file.name));
  if (video.episodes.length) {
    return subtitles.filter((file) => {
      const release = parseRelease(file.name);
      return release.episodes.some((e) => video.episodes.includes(e)) && (release.season === null || release.season === video.season);
    }).slice(0, 20);
  }
  if (videos.length <= 1) return subtitles.slice(0, 20);
  const stem = videoName.replace(/\.[^.]+$/, '').toLowerCase();
  return subtitles.filter((file) => file.name.toLowerCase().startsWith(stem)).slice(0, 20);
}

/** Subtitle files that already have a link of their own. */
export const linkedSubtitles = (videoPath: string, files: { path: string; link: string | null }[]): SubtitleFile[] => {
  const name = nameOf(videoPath);
  const folder = videoPath.slice(0, -name.length);
  const siblings = files.flatMap(({ path, link }) => (link && path.startsWith(folder) ? [{ name: nameOf(path), link }] : []));
  return matchingSubtitles(name, siblings).map((entry, index) => ({ id: String(index), ...subtitleLanguage(entry.name), name: entry.name, source: { kind: 'url', url: entry.link } }));
};

/** Waits, unless the request is over. */
export const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  signal.addEventListener('abort', () => { clearTimeout(timer); reject(new AppError('upstream_timeout', 'That took too long.')); }, { once: true });
});

export const timeOf = (value: string | null | undefined): number | null => {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
};

export function keyShape(service: string, key: string): string {
  if (!/^[\w-]{8,200}$/.test(key)) throw new AppError('invalid_input', `That does not look like a key for ${service}.`);
  return key;
}
