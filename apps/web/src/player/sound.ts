import type { PlaybackSession } from '@sofiflix/shared';
import type { AudioCodec, EncodedPacket, Input, InputAudioTrack, InputVideoTrack, VideoCodec } from 'mediabunny';
import { Connections } from './connection';
import { PictureWriter, readTimescale } from './fragments';
import { mayHaveSeveral, pickTrack } from './languages';

/*
 * Two kinds of files need help. Many have Dolby sound, which most browsers cannot
 * decode: they play the picture and stay silent. And Safari does not open MKV
 * files, although it knows the picture and sound inside. Some also start in the
 * wrong language, and most browsers offer no way to change that. This reads such a file
 * itself, copies the picture as it is, copies the sound or turns it into a format
 * the browser knows, and feeds both to the video element while it plays. Nothing
 * passes through the Sofiflix server.
 */

/** Seconds prepared ahead of the picture. Files in 4K take about 3 MB for each. */
const AHEAD = 20;
const BEHIND = 15;
/** A key frame that lands a millionth of a second before zero is thrown away, and everything up to the next one with it. */
const HAIR = 0.001;
const LOOK_TIMEOUT = 12_000;
/** What every browser decodes by itself. */
const COMMON: readonly (AudioCodec | null)[] = ['aac', 'opus', 'mp3', 'flac', 'vorbis'];
const LANGUAGE_NAMES = new Intl.DisplayNames(undefined, { type: 'language' });

export interface SoundTrack { label: string; language: string | null }
export interface Rebuilt {
  tracks: SoundTrack[];
  track: number;
  setTrack(index: number): void;
  /** The file has sound, but nobody here can decode it. */
  silent: boolean;
  /** The browser could play the file by itself, only in another language. */
  optional: boolean;
  destroy(): void;
}
/** "native": the browser plays this file by itself. "silent": nobody here can decode its sound. */
export type Look = 'native' | 'silent' | Rebuilt;

/** iPhones only have the managed kind. It works the same, but lets go of what it holds when memory runs short. */
const kinds = globalThis as { MediaSource?: typeof MediaSource; ManagedMediaSource?: typeof MediaSource };
const mediaSource = () => kinds.MediaSource ?? kinds.ManagedMediaSource;
const takes = (type: string) => mediaSource()?.isTypeSupported(type) ?? false;

/** Whether the contents of a file can be handed over in another container. */
export const canRepack = () => takes('video/mp4; codecs="avc1.640028"');
/** Whether sound can be converted as well. */
export const canRebuild = () => canRepack() && typeof AudioEncoder !== 'undefined' && typeof WebAssembly !== 'undefined';

/** Saves looking into files whose name already says that the sound is a common format, and mentions no second language. */
export function worthLooking(fileName: string | null): boolean {
  const name = fileName ?? '';
  return mayHaveSeveral(name) || !/\b(aac|opus|mp3|flac)/i.test(name) || /\b(dd[p+]?[\s.]?\d|e?-?ac-?3|dts|truehd|atmos|dolby)/i.test(name);
}

/** Links often end without the name of the file, and then only a look inside tells. */
export function mayBeMkv({ fileName, mimeType, url }: Pick<PlaybackSession, 'fileName' | 'mimeType' | 'url'>): boolean {
  const ending = [fileName, new URL(url).pathname].map((name) => /\.(mkv|webm|mp4|m4v|mov)$/i.exec(name ?? '')?.[1]?.toLowerCase()).find(Boolean);
  return ending ? ending === 'mkv' : !/mp4|webm|quicktime/.test(mimeType ?? '');
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function describe(code: string, name: string | null, index: number): SoundTrack {
  const language = code && code !== 'und' ? code : null;
  let spoken: string | null = null;
  try { spoken = language && (LANGUAGE_NAMES.of(language) ?? null); } catch { /* Not a real language code. */ }
  return { language, label: [spoken, name].filter(Boolean).join(', ') || `Track ${index + 1}` };
}

type Media = typeof import('mediabunny');

interface Options {
  element: HTMLVideoElement;
  url: string;
  startAt: number;
  signal: AbortSignal;
  /** The browser cannot open MKV files by itself. */
  repackMkv: boolean;
  /** The sound to start with, when the file has it. */
  language: string | null;
  /** The file can no longer be read. */
  onLost: () => void;
  /** Sees every part of the file that is read. */
  onBytes?: (at: number, bytes: Uint8Array) => void;
}

let registered = false;

/** Looks inside a file, and takes over playing it when its sound or its container needs help. Throws when the file cannot be read this way. */
export async function openWithSound({ element, url, startAt, signal, repackMkv, language, onLost, onBytes }: Options): Promise<Look> {
  const dolby = canRebuild() && !takes('audio/mp4; codecs="ec-3"') && !registered ? import('@mediabunny/ac3') : null;
  const [media, decoder] = await Promise.all([import('mediabunny'), dolby]);
  signal.throwIfAborted();
  if (decoder && !registered) { decoder.registerAc3Decoder(); registered = true; }
  const connections = new Connections(url, undefined, onBytes);
  const input = new media.Input({
    formats: [media.MATROSKA, media.WEBM, media.MP4, media.QTFF],
    source: new media.UrlSource(url, {
      requestInit: { referrerPolicy: 'no-referrer', credentials: 'omit' }, getRetryDelay: (attempts) => (connections.answered && attempts < 3 ? 0.5 * 2 ** attempts : null), handleUnhandledError: () => {},
      // Only one place is read at a time, but a jump should not have to wait until the old place is done.
      parallelism: 4, fetchFn: connections.fetch,
    }),
  });
  const close = () => { input.dispose(); connections.close(); };
  signal.addEventListener('abort', close, { once: true });
  try {
    const found = await Promise.race([look(media, input, repackMkv, language), pause(LOOK_TIMEOUT).then(() => { throw new Error('Reading the file took too long.'); })]);
    signal.throwIfAborted();
    if (typeof found === 'string') {
      close();
      return found;
    }
    return await rebuild(media, close, found, { element, url, startAt, signal, repackMkv, language, onLost });
  } catch (error) {
    close();
    throw error;
  }
}

/** `copy` is set when the browser takes the sound as it is. */
interface Sound { track: InputAudioTrack; copy: { codec: AudioCodec; type: string; config: AudioDecoderConfig } | null }
interface Found { video: InputVideoTrack; sounds: Sound[]; tracks: SoundTrack[]; first: number; duration: number; silent: boolean; optional: boolean }

async function readSound(track: InputAudioTrack): Promise<Sound | null> {
  const [codec, codecString, config] = await Promise.all([track.getCodec(), track.getCodecParameterString(), track.getDecoderConfig()]);
  const type = `audio/mp4; codecs="${codecString}"`;
  if (codec && codecString && config && takes(type)) return { track, copy: { codec, type, config } };
  return canRebuild() && await track.canDecode() ? { track, copy: null } : null;
}

async function look(media: Media, input: Input, repackMkv: boolean, wanted: string | null): Promise<Found | 'native' | 'silent'> {
  const [format, video, main, all] = await Promise.all([input.getFormat(), input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack(), input.getAudioTracks()]);
  const closed = repackMkv && format === media.MATROSKA;
  if (!video || (!closed && !main)) return 'native';
  const names = await Promise.all(all.map(async (track, index) => describe(await track.getLanguageCode(), await track.getName(), index)));
  const optional = !closed && COMMON.includes(await main!.getCodec());
  // With a sound that plays anyway, only another language is worth the effort.
  if (optional && pickTrack(names, all.indexOf(main!), wanted) === all.indexOf(main!)) return 'native';
  const sounds = (await Promise.all(all.map((track) => readSound(track).catch(() => null)))).filter((sound) => sound !== null);
  if (!sounds.length && !closed) return 'silent';
  // Films on Blu-ray often have the same language twice, once in a format that nobody here can decode.
  const tracks = sounds.map(({ track }) => names[all.indexOf(track)]!);
  const language = main && names[all.indexOf(main)]!.language;
  const own = sounds.findIndex(({ track }) => track === main);
  const usual = own >= 0 ? own : Math.max(0, tracks.findIndex((other) => other.language === language));
  const first = pickTrack(tracks, usual, wanted);
  if (optional && first === own) return 'native';
  const duration = await input.getDurationFromMetadata() ?? await input.computeDuration();
  return { video, sounds, tracks, first, duration, silent: all.length > 0 && !sounds.length, optional };
}

/** Filling starts at the key frame before the wanted position, so `from` can be earlier than that. */
interface Run { stopped: boolean; wanted: number; from: number; /** How far the picture is, and the sound. */ end: number; heard: number }

/** The start of an MP4 file for this picture format. The library writes it, as it knows how to describe each format. */
async function pictureHeader(media: Media, codec: VideoCodec, first: EncodedPacket, decoderConfig: VideoDecoderConfig): Promise<Uint8Array[]> {
  const header: Uint8Array[] = [];
  const keep = (data: Uint8Array) => { header.push(data.slice()); };
  const picture = new media.EncodedVideoPacketSource(codec);
  const output = new media.Output({ format: new media.Mp4OutputFormat({ fastStart: 'fragmented', onFtyp: keep, onMoov: keep }), target: new media.NullTarget() });
  output.addVideoTrack(picture);
  await output.start();
  await picture.add(first.clone({ timestamp: 0 }), { decoderConfig });
  await output.finalize();
  if (header.length !== 2) throw new Error('The picture could not be described.');
  return header;
}

async function rebuild(media: Media, close: () => void, { video, sounds, tracks, first, duration, silent, optional }: Found, { element, startAt, signal, onLost }: Options): Promise<Rebuilt> {
  const pictures = new media.EncodedPacketSink(video);
  const [codec, config, codecString, firstKey] = await Promise.all([video.getCodec(), video.getDecoderConfig(), video.getCodecParameterString(), pictures.getFirstKeyPacket()]);
  if (!codec || !config || !codecString || !firstKey) throw new Error('The picture has an unknown format.');
  const stereo = { numberOfChannels: 2, sampleRate: 48_000 };
  const bitrate = 192_000;
  const [soundCodec, soundName] = sounds.every(({ copy }) => copy) || await media.canEncodeAudio('aac', { ...stereo, bitrate }) ? ['aac', 'mp4a.40.2'] as const : ['opus', 'opus'] as const;
  const pictureType = `video/mp4; codecs="${codecString}"`;
  const soundType = (index: number) => sounds[index]!.copy?.type ?? `audio/mp4; codecs="${soundName}"`;
  if (!takes(pictureType) || !sounds.every((_, index) => takes(soundType(index)))) throw new Error('The browser cannot take this picture format in pieces.');
  const header = await pictureHeader(media, codec, firstKey, config);
  const timescale = readTimescale(header[1]!);
  signal.throwIfAborted();

  const source = new (mediaSource()!)();
  // The managed kind stays closed as long as the picture could still be sent to a television.
  const managed = !kinds.MediaSource;
  if (managed) element.disableRemotePlayback = true;
  const address = URL.createObjectURL(source);
  const events = new AbortController();
  const ending = AbortSignal.any([signal, events.signal]);
  const opened = new Promise<void>((resolve, reject) => {
    source.addEventListener('sourceopen', () => resolve(), { once: true });
    ending.addEventListener('abort', () => reject(new Error('Closed.')), { once: true });
  });
  element.src = address;
  await opened;
  source.duration = duration;
  const picture = source.addSourceBuffer(pictureType);
  const sound = sounds.length ? source.addSourceBuffer(soundType(first)) : null;
  const buffers = sound ? [picture, sound] : [picture];

  let track = first;
  let filled = first;
  /** The run that currently fills the buffers. Seeking away or changing the sound starts a new one. */
  let run: Run = { stopped: true, wanted: startAt, from: startAt, end: startAt, heard: startAt };

  const settled = async (buffer: SourceBuffer) => {
    while (buffer.updating) await new Promise<void>((resolve) => { buffer.addEventListener('updateend', () => resolve(), { once: true }); });
  };
  const drop = async (buffer: SourceBuffer, until: number) => {
    await settled(buffer);
    if (source.readyState === 'closed' || until <= 0 || !buffer.buffered.length || buffer.buffered.start(0) >= until) return;
    buffer.remove(0, until);
    await settled(buffer);
  };

  async function append(own: Run, buffer: SourceBuffer, data: Uint8Array) {
    while (!own.stopped) {
      await settled(buffer);
      if (own.stopped) return;
      try {
        buffer.appendBuffer(data as Uint8Array<ArrayBuffer>);
        return await settled(buffer);
      } catch (error) {
        if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error;
        // Full: drop what was watched, then wait for more of it.
        await drop(buffer, element.currentTime - 5);
        await pause(500);
      }
    }
  }

  /** Waits while there is plenty prepared, and lets go of what was watched. */
  async function keepPace(own: Run, buffer: SourceBuffer, reached: number) {
    // The element only gets to the wanted position once it has the first pieces.
    while (!own.stopped && reached - Math.max(element.currentTime, own.wanted) > AHEAD) await pause(200);
    const watched = element.currentTime - BEHIND;
    if (!own.stopped && buffer.buffered.length && buffer.buffered.start(0) < watched - BEHIND) await drop(buffer, watched);
  }

  async function fillPicture(own: Run, key: EncodedPacket, base: number) {
    const writer = new PictureWriter(timescale);
    const packets = pictures.packets(key);
    let started = false;
    const send = async (pieces: Uint8Array[]) => {
      if (!pieces.length || own.stopped) return;
      if (!started) {
        started = true;
        await settled(picture);
        if (own.stopped) return;
        picture.timestampOffset = base - writer.shift + HAIR;
        for (const part of header) await append(own, picture, part);
      }
      for (const piece of pieces) await append(own, picture, piece);
    };
    try {
      for await (const packet of packets) {
        if (own.stopped) return;
        // Frames shown before the starting point belong to a part that was not read.
        if (packet.timestamp < base) continue;
        writer.add({ data: packet.data, key: packet.type === 'key', at: packet.timestamp - base });
        await send(writer.take());
        own.end = Math.max(own.end, packet.timestamp);
        await keepPace(own, picture, packet.timestamp);
      }
      await send(writer.take(true));
    } finally {
      await packets.return();
    }
  }

  /** The sound from there on, piece by piece, with the way each one enters the file for the browser. */
  async function* soundFrom({ track: from, copy }: Sound, base: number) {
    if (copy) {
      const target = new media.EncodedAudioPacketSource(copy.codec);
      yield { target, at: null, add: null };
      const sink = new media.EncodedPacketSink(from);
      const start = await sink.getPacket(base) ?? await sink.getFirstPacket();
      if (!start) return;
      const packets = sink.packets(start);
      try {
        for await (const packet of packets) yield { target, at: packet.timestamp, add: () => target.add(packet.clone({ timestamp: packet.timestamp - base }), { decoderConfig: copy.config }) };
      } finally {
        await packets.return();
      }
      return;
    }
    const target = new media.AudioSampleSource({ codec: soundCodec, bitrate, transform: stereo });
    yield { target, at: null, add: null };
    const samples = new media.AudioSampleSink(from).samples(base);
    try {
      for await (const sample of samples) {
        const { timestamp } = sample;
        try {
          yield { target, at: timestamp, add: () => { sample.setTimestamp(timestamp - base); return target.add(sample); } };
        } finally {
          sample.close();
        }
      }
    } finally {
      await samples.return();
    }
  }

  async function fillSound(own: Run, sound: SourceBuffer, base: number) {
    const pieces: Uint8Array[] = [];
    const keep = (data: Uint8Array) => { pieces.push(data.slice()); };
    const send = async () => { while (pieces.length && !own.stopped) await append(own, sound, pieces.shift()!); };
    const index = track;
    const output = new media.Output({ format: new media.Mp4OutputFormat({ fastStart: 'fragmented', minimumFragmentDuration: 0.4, onFtyp: keep, onMoov: keep, onMoof: keep, onMdat: keep }), target: new media.NullTarget() });
    try {
      for await (const { target, at, add } of soundFrom(sounds[index]!, base)) {
        if (own.stopped) return;
        if (!add) {
          output.addAudioTrack(target);
          await output.start();
          await settled(sound);
          if (own.stopped) return;
          if (soundType(index) !== soundType(filled)) sound.changeType(soundType(index));
          filled = index;
          sound.timestampOffset = base + HAIR;
          continue;
        }
        if (at >= base) await add();
        if (own.stopped) return;
        await send();
        own.heard = Math.max(own.heard, at);
        await keepPace(own, sound, at);
      }
      if (own.stopped) return;
      await output.finalize();
      await send();
    } finally {
      if (output.state !== 'finalized') await output.cancel().catch(() => {});
    }
  }

  async function fill(own: Run) {
    for (const buffer of buffers) {
      await settled(buffer);
      if (own.stopped) return;
      if (source.readyState === 'open') buffer.abort();
      await drop(buffer, Number.POSITIVE_INFINITY);
    }
    const key = await pictures.getKeyPacket(own.wanted) ?? firstKey!;
    if (own.stopped) return;
    const base = key.timestamp;
    // The sound for this moment lies a little earlier in the file. Looked up first, both then read on from the
    // same place. Otherwise the picture takes the connection, and the sound waits until that is far ahead.
    if (sound) await new media.EncodedPacketSink(sounds[track]!.track).getPacket(base);
    if (own.stopped) return;
    own.from = Math.min(own.wanted, base);
    own.end = base;
    own.heard = base;
    try {
      await Promise.all([fillPicture(own, key, base), sound && fillSound(own, sound, base)]);
    } catch (error) {
      if (!own.stopped) throw error;
    }
    if (!own.stopped && source.readyState === 'open') source.endOfStream();
  }

  const restart = (from: number) => {
    run.stopped = true;
    const own: Run = { stopped: false, wanted: from, from, end: from, heard: from };
    run = own;
    // The last run may still wait for the host. It touches nothing once it is stopped, so this one can start.
    fill(own).catch((error: unknown) => {
      if (own.stopped || ending.aborted) return;
      console.warn('Reading the file stopped.', error);
      own.stopped = true;
      onLost();
    });
  };

  /** Watched parts are dropped after a while, so going back may need them again. */
  const isGone = (time: number) => buffers.some(({ buffered }) => buffered.length > 0 && time < buffered.start(0) - 0.1);
  let waiting: ReturnType<typeof setTimeout> | undefined;
  element.addEventListener('seeking', () => {
    const { currentTime } = element;
    // Close enough to what is there or about to arrive.
    if (!run.stopped && currentTime >= run.from - 0.1 && currentTime <= Math.max(run.end, run.wanted) + 2 && !isGone(currentTime)) return;
    clearTimeout(waiting);
    run.stopped = true;
    waiting = setTimeout(() => restart(element.currentTime), 150);
  }, { signal: ending });

  /** The managed kind may have let go of a part that was already written. Only then is it read again. */
  const lost = (time: number) => buffers.some((buffer) => {
    if ((buffer === picture ? run.end : run.heard) < time + 2) return false;
    return !Array.from({ length: buffer.buffered.length }, (_, i) => buffer.buffered.start(i) - 0.2 <= time && buffer.buffered.end(i) > time + 0.1).includes(true);
  });
  let checking: ReturnType<typeof setTimeout> | undefined;
  if (managed) {
    element.addEventListener('waiting', () => {
      clearTimeout(checking);
      checking = setTimeout(() => { if (!run.stopped && element.readyState < 3 && lost(element.currentTime)) restart(element.currentTime); }, 1000);
    }, { signal: ending });
  }

  const destroy = () => {
    clearTimeout(waiting);
    clearTimeout(checking);
    run.stopped = true;
    events.abort();
    URL.revokeObjectURL(address);
    if (managed) element.disableRemotePlayback = false;
    close();
  };
  signal.addEventListener('abort', destroy, { once: true });

  restart(startAt);
  return {
    tracks, silent, optional,
    get track() { return track; },
    setTrack(index) {
      if (index === track || !sounds[index]) return;
      track = index;
      restart(element.currentTime);
    },
    destroy,
  };
}
