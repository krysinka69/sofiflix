import type { EpisodeKey } from '@sofiflix/shared';
import { z } from 'zod';
import type { Env } from '../../env';
import { assessOriginal, mimeForContainer, type Plays } from '../../lib/playability';
import { outsideUrl } from '../../lib/public-fetch';
import { extensionOf, isVideoFile, parseRelease, parseTags } from '../../lib/release';
import { BLANK, type Candidate, type SourceLocation } from '../types';

/*
 * Turns one stream object into a candidate. The protocol only defines how to
 * reach the video. Everything about quality is free text meant for people, so it
 * is read from the file name when there is one, and from the description if not.
 */
const text = z.string().nullish().transform((v) => v?.trim() || null);
const streamSchema = z.object({
  url: text, ytId: text, infoHash: text, externalUrl: text, nzbUrl: text,
  fileIdx: z.coerce.number().int().nonnegative().nullish().catch(null),
  name: text, title: text, description: text,
  sources: z.array(z.string()).nullish().catch(null),
  subtitles: z.array(z.object({ url: z.string(), lang: z.string() })).nullish().catch(null),
  behaviorHints: z.object({
    filename: text, videoSize: z.coerce.number().positive().nullish().catch(null), notWebReady: z.boolean().nullish().catch(null),
    proxyHeaders: z.object({ request: z.record(z.string(), z.string()).nullish() }).nullish().catch(null),
  }).nullish().catch(null),
});

/** What the add-on's own `open` needs later. */
export const addonLocatorSchema = z.object({
  url: z.string(), fileName: z.string().nullable(), subtitles: z.array(z.object({ url: z.string(), lang: z.string() })),
});

const FLAGS: Record<string, string> = {
  GB: 'en', US: 'en', CZ: 'cs', SK: 'sk', DE: 'de', AT: 'de', FR: 'fr', IT: 'it', ES: 'es', MX: 'es', PL: 'pl', JP: 'ja', RU: 'ru', PT: 'pt', BR: 'pt',
  HU: 'hu', UA: 'uk', TR: 'tr', KR: 'ko', IN: 'hi', CN: 'zh', TW: 'zh', NL: 'nl', SE: 'sv', NO: 'no', DK: 'da', FI: 'fi', GR: 'el', RO: 'ro', VN: 'vi', TH: 'th', IL: 'he', SA: 'ar',
};
const flagLanguages = (value: string): string[] =>
  [...value.matchAll(/[\u{1F1E6}-\u{1F1FF}]{2}/gu)].flatMap(([flag]) => {
    const country = [...flag].map((letter) => String.fromCharCode(letter.codePointAt(0)! - 0x1f1e6 + 65)).join('');
    return FLAGS[country] ?? [];
  });

const UNITS: Record<string, number> = { mb: 1e6, gb: 1e9, tb: 1e12, mib: 2 ** 20, gib: 2 ** 30, tib: 2 ** 40 };
export function sizeIn(value: string): number | null {
  const match = /(\d+(?:[.,]\d+)?)\s?(MB|GB|TB|MiB|GiB|TiB)\b/i.exec(value);
  return match ? Math.round(Number(match[1]!.replace(',', '.')) * UNITS[match[2]!.toLowerCase()]!) : null;
}
const seedersIn = (value: string): number | null => {
  const match = /(?:👤|👥|🌱|\bseed(?:er)?s?\b:?)\s*(\d+)/iu.exec(value);
  return match ? Number(match[1]) : null;
};

/** Add-ons with their own debrid service mark what is ready with ⚡ or "[RD+]", and what is not with ⏳ or "download". */
function readinessIn(name: string): 'cached' | 'uncached' | null {
  if (/⏳|⬇|\buncached\b|\[\w{2,4}[ -]?download\]/iu.test(name)) return 'uncached';
  if (/⚡|\bcached\b|\binstant\b|\[\w{2,4}\+\]/iu.test(name)) return 'cached';
  return null;
}

/** A line that names a file: it ends like a video, or it is dotted and carries quality marks. */
const looksLikeFile = (line: string) => isVideoFile(line) || (/^\S+$/.test(line) && line.split(/[._-]/).length > 4 && parseTags(line.replace(/[._]+/g, ' ')).resolution !== null);
const withoutIcons = (line: string) => line.replace(/^[^\p{L}\p{N}[(]+/u, '').trim();

export interface StreamContext {
  env: Pick<Env, 'ALLOW_LOCAL_ADDONS'>;
  /** What the title is called, for streams that say nothing about themselves. */
  title: string;
  /** Every numbering that means the wanted episode. Empty for films. */
  episodes: EpisodeKey[];
  plays: Plays;
}

/** Older torrent hashes are written in base32. Services only know the usual form, 40 hex digits. */
function toHex(hash: string): string | null {
  const value = hash.toLowerCase();
  if (/^[a-f0-9]{40}$/.test(value)) return value;
  if (!/^[a-z2-7]{32}$/.test(value)) return null;
  const bits = [...value].map((char) => 'abcdefghijklmnopqrstuvwxyz234567'.indexOf(char).toString(2).padStart(5, '0')).join('');
  return bits.match(/.{4}/g)!.map((four) => Number.parseInt(four, 2).toString(16)).join('');
}

/** Returns null for kinds Sofiflix does not handle and for entries that do not fit the protocol. */
export function toCandidate(raw: unknown, { env, title, episodes, plays }: StreamContext): Candidate | null {
  const parsed = streamSchema.safeParse(raw);
  if (!parsed.success) return null;
  const stream = parsed.data;
  const description = [stream.description ?? stream.title, stream.name].filter(Boolean).join('\n');
  const lines = description.split('\n').map(withoutIcons).filter(Boolean);
  const magnet = /^magnet:\?.*\bxt=urn:btih:([a-z0-9]+)/i.exec(stream.url ?? '');
  const infoHash = stream.infoHash ?? magnet?.[1];
  const own = { title: stream.name ?? '', body: stream.description ?? stream.title ?? '' };
  const wording = own.title || own.body ? { title: own.title.slice(0, 200), body: own.body.slice(0, 1200) } : null;

  if (!stream.url && !infoHash) {
    const target = stream.externalUrl ?? (stream.ytId && /^[\w-]{6,20}$/.test(stream.ytId) ? `https://www.youtube.com/watch?v=${stream.ytId}` : null);
    if (!target || !URL.canParse(target) || new URL(target).protocol !== 'https:') return null;
    return {
      ...BLANK, location: { kind: 'external', url: target }, title: stream.name ?? new URL(target).hostname, playability: 'playable',
      note: (stream.description ?? stream.title)?.split('\n')[0]?.slice(0, 200) ?? null, text: wording,
    };
  }

  const fileName = stream.behaviorHints?.filename ?? lines.find(looksLikeFile) ?? null;
  const release = fileName ? parseRelease(fileName.split('/').at(-1)!) : null;
  // Emoji and separators break word boundaries, so they become spaces.
  const said = parseTags(description.replace(/[^\p{L}\p{N}\s.+-]+/gu, ' ').replace(/[_]+|\.(?!\d)|(?<!\d)\./g, ' '), '');
  const languages = [...new Set([...(release?.languages ?? []), ...flagLanguages(description)])];
  const shared = {
    title: fileName ?? (lines.find((line) => line.length > 14 && /\p{L}{3}/u.test(line) && sizeIn(line) === null) || title), fileName, languages,
    sizeBytes: stream.behaviorHints?.videoSize ?? sizeIn(description), seeders: seedersIn(description), variant: 'original' as const,
    resolution: release?.resolution ?? said.resolution, quality: release?.quality ?? said.quality, videoCodec: release?.videoCodec ?? said.videoCodec,
    audio: release?.audio.length ? release.audio : said.audio, hdr: release?.hdr.length ? release.hdr : said.hdr, channels: release?.channels.length ? release.channels : said.channels,
    releaseGroup: release?.releaseGroup ?? null, editions: release?.editions.length ? release.editions : said.editions, text: wording,
  };

  let location: SourceLocation;
  let container = release?.container ?? null;
  let verdict: Pick<Candidate, 'playability' | 'note'>;
  let openable = true;
  if (infoHash) {
    const hash = toHex(infoHash);
    if (!hash) return null;
    location = {
      kind: 'torrent', infoHash: hash, fileIndex: stream.fileIdx ?? null, fileName,
      trackers: (stream.sources ?? []).filter((source) => /^tracker:(udp|https?):\/\//.test(source)).map((source) => source.slice(8)).slice(0, 12),
    };
    verdict = container ? assessOriginal(container, shared.videoCodec, shared.audio, plays, shared.hdr) : { playability: 'uncertain', note: null };
  } else {
    let url: URL;
    try {
      url = outsideUrl(stream.url!, env);
    } catch {
      return { ...shared, availability: 'direct', location: { kind: 'own', locator: JSON.stringify({ url: stream.url!, fileName, subtitles: [] } satisfies z.input<typeof addonLocatorSchema>) }, container, mimeType: null, playability: 'unsupported', openable: false, note: 'Its address is not a public https address, so a browser on this site cannot load it.', matchScore: 1 };
    }
    container = container ?? (isVideoFile(url.pathname) ? extensionOf(url.pathname) : null);
    location = { kind: 'own', locator: JSON.stringify({ url: url.toString(), fileName, subtitles: (stream.subtitles ?? []).slice(0, 20) } satisfies z.input<typeof addonLocatorSchema>) };
    if (Object.keys(stream.behaviorHints?.proxyHeaders?.request ?? {}).length) {
      openable = false;
      verdict = { playability: 'unsupported', note: 'It needs special request headers, which a browser cannot send.' };
    } else if (container) {
      verdict = assessOriginal(container, shared.videoCodec, shared.audio, plays, shared.hdr);
    } else {
      // The kind of file is unknown, but its picture and sound can still be ones this browser cannot decode.
      verdict = assessOriginal('mp4', shared.videoCodec, shared.audio, plays, shared.hdr);
      if (verdict.playability === 'playable' && stream.behaviorHints?.notWebReady) verdict = { playability: 'uncertain', note: 'The add-on says this may not play in a browser.' };
    }
  }

  const readiness = infoHash ? null : readinessIn(stream.name ?? '');
  if (readiness === 'uncached' && verdict.playability !== 'unsupported') {
    verdict = { playability: 'uncertain', note: 'The add-on’s own service has to fetch this first, so it may not start right away.' };
  }

  // Add-ons match by id, so the name is only used to catch a clear mismatch.
  const wrongEpisode = !!release?.episodes.length && episodes.length > 0 && !episodes.some((wanted) =>
    release.episodes.includes(wanted.episode) && (release.season === null || release.season === wanted.season));
  if (wrongEpisode && verdict.playability !== 'unsupported') verdict = { playability: 'uncertain', note: 'The file name looks like a different episode.' };

  return { ...shared, location, container, mimeType: mimeForContainer(container), ...verdict, openable, matchScore: wrongEpisode ? 0.2 : 1, availability: infoHash ? null : readiness ?? 'direct' };
}
