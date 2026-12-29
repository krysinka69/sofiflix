import type { DedupeSettings } from '@sofiflix/shared';
import { parseRelease, normalizeTitle, resolutionLabel } from '../lib/release';
import { usefulness } from './rules';
import type { Stream } from './stream';

/*
 * Finds streams that are the same file and keeps the most useful copy. Streams
 * that share any key are joined, and joined groups grow together: if A matches B
 * by hash and B matches C by name, all three are one file.
 */
class Groups {
  private readonly parent: number[];
  constructor(size: number) { this.parent = Array.from({ length: size }, (_, i) => i); }
  find(i: number): number {
    while (this.parent[i] !== i) i = this.parent[i] = this.parent[this.parent[i]!]!;
    return i;
  }
  join(a: number, b: number) { this.parent[this.find(b)] = this.find(a); }
}

const plainName = (name: string | null) => (name ?? '').split('/').at(-1)!.replace(/\.[a-z0-9]{2,4}$/i, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

interface Entry { index: number; stream: Stream; name: string }
type SameFile = (a: Entry, b: Entry) => boolean;

export function dedupe(streams: Stream[], settings: DedupeSettings): { streams: Stream[]; merged: number } {
  if (!settings.enabled) return { streams, merged: 0 };
  const groups = new Groups(streams.length);
  const exempt = new Set(settings.exempt);
  const by = new Set(settings.by);
  const similar = (a: number, b: number) => Math.abs(a - b) <= Math.max(a, b) * (settings.sizeTolerance / 100);
  const buckets = new Map<string, { entries: Entry[]; same: SameFile }>();
  const put = (key: string, entry: Entry, same: SameFile) => {
    // A converted version and its original are different files, whatever they share.
    const full = `${entry.stream.variant}|${key}`;
    const bucket = buckets.get(full);
    if (bucket) bucket.entries.push(entry);
    else buckets.set(full, { entries: [entry], same });
  };

  const always: SameFile = () => true;
  const sameInTorrent: SameFile = (a, b) => {
    // One torrent can hold a whole season, so the file inside has to be the same too.
    const [x, y] = [a.stream.location, b.stream.location];
    if (x.kind === 'torrent' && y.kind === 'torrent' && x.fileIndex !== null && y.fileIndex !== null) return x.fileIndex === y.fileIndex;
    return !a.name || !b.name || a.name === b.name;
  };
  const sameSizeOrLongName: SameFile = (a, b) => (a.stream.sizeBytes && b.stream.sizeBytes ? similar(a.stream.sizeBytes, b.stream.sizeBytes) : a.name.length >= 20);
  const sizesAgree: SameFile = (a, b) => !a.stream.sizeBytes || !b.stream.sizeBytes || similar(a.stream.sizeBytes, b.stream.sizeBytes);
  const sameSize: SameFile = (a, b) => !!a.stream.sizeBytes && !!b.stream.sizeBytes && similar(a.stream.sizeBytes, b.stream.sizeBytes);

  streams.forEach((stream, index) => {
    if (exempt.has(stream.addon.id)) return;
    const entry = { index, stream, name: plainName(stream.fileName) };
    const { location } = stream;
    if (location.kind === 'external') return put(`e:${location.url}`, entry, always);
    if (location.kind === 'own') put(`o:${stream.addon.id}:${location.locator}`, entry, always);
    else if (by.has('infoHash')) put(`t:${location.infoHash}`, entry, sameInTorrent);
    if (by.has('fileName') && entry.name) put(`n:${entry.name}`, entry, sameSizeOrLongName);
    if (by.has('release') && stream.fileName && stream.releaseGroup && stream.resolution) {
      const release = parseRelease(stream.fileName.split('/').at(-1)!);
      put(['r', normalizeTitle(release.title), release.year, release.season, release.episodes.join('-'), resolutionLabel(stream.resolution), stream.quality, stream.videoCodec, stream.hdr.join('+'), stream.releaseGroup.toLowerCase()].join('|'), entry, sizesAgree);
    }
    // Two different releases can look alike, so this one is off unless chosen, and always needs a size.
    if (by.has('details') && stream.sizeBytes) put(['d', resolutionLabel(stream.resolution), stream.quality, stream.videoCodec, stream.hdr.join('+'), stream.audio.join('+'), stream.languages.join('+')].join('|'), entry, sameSize);
  });

  for (const { entries, same } of buckets.values()) {
    // Neighbours in size are the only likely matches, which keeps large buckets quick.
    entries.sort((a, b) => (a.stream.sizeBytes ?? 0) - (b.stream.sizeBytes ?? 0));
    for (let i = 1; i < entries.length; i++) {
      for (let j = Math.max(0, i - 24); j < i; j++) if (same(entries[j]!, entries[i]!)) groups.join(entries[j]!.index, entries[i]!.index);
    }
  }

  const members = new Map<number, Stream[]>();
  streams.forEach((stream, index) => {
    const root = groups.find(index);
    const list = members.get(root);
    if (list) list.push(stream);
    else members.set(root, [stream]);
  });

  const kept = [...members.values()].flatMap((group) => (group.length === 1 ? group : pick(group, settings)));
  return { streams: kept, merged: streams.length - kept.length };
}

const NO_SERVICE = 50;
function compareCopies(prefer: DedupeSettings['prefer']) {
  const service = (stream: Stream) => stream.service?.position ?? NO_SERVICE;
  // A copy known to be ready beats one that may turn out not to be.
  const certain = (stream: Stream) => (stream.action === 'play' && stream.availability === 'unknown' ? 1 : 0);
  return (a: Stream, b: Stream) =>
    usefulness(a) - usefulness(b) || certain(a) - certain(b)
    // With "sorting", the list arrives sorted and sorting it again keeps that order.
    || (prefer === 'sorting' ? 0 : (prefer === 'service' ? service(a) - service(b) || a.addon.position - b.addon.position : a.addon.position - b.addon.position || service(a) - service(b)) || (b.seeders ?? 0) - (a.seeders ?? 0));
}

/** Expects at least two copies. */
function pick(group: Stream[], { keep, prefer, dropUncached }: DedupeSettings): Stream[] {
  const ready = dropUncached && group.some((stream) => stream.action === 'play');
  const usable = ready ? group.filter((stream) => stream.action !== 'prepare') : group;
  const ordered = [...usable].sort(compareCopies(prefer));
  const winners = new Map<string, Stream>();
  for (const stream of ordered) {
    const key = keep === 'one' ? '' : keep === 'per-service' ? stream.service?.id ?? '' : stream.addon.id;
    if (!winners.has(key)) winners.set(key, stream);
  }
  return [...winners.values()].map((winner) => complete(winner, group));
}

/** Copies often know different things about the same file. */
function complete(winner: Stream, group: Stream[]): Stream {
  // Trusted by one add-on is trusted, whichever copy is shown.
  const addon = { ...winner.addon, passthrough: group.some((stream) => stream.addon.passthrough) };
  const out = { ...winner, addon, alsoFrom: [...new Set(group.map((stream) => stream.addon.name))].filter((name) => name !== winner.addon.name) };
  for (const other of group) {
    if (other === winner) continue;
    for (const field of ['fileName', 'sizeBytes', 'resolution', 'quality', 'videoCodec', 'releaseGroup', 'container', 'mimeType'] as const) (out as Record<string, unknown>)[field] ??= other[field];
    for (const field of ['audio', 'channels', 'hdr', 'languages', 'editions'] as const) if (!out[field].length) out[field] = other[field];
    if (other.seeders !== null) out.seeders = Math.max(out.seeders ?? 0, other.seeders);
  }
  return out;
}
