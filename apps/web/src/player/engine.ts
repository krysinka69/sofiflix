import type { PlaybackSession } from '@sofiflix/shared';
import type Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { playsNatively } from '@/lib/formats';
import { Sieve } from './built-in';
import { mayHaveSeveral, pickTrack } from './languages';
import { canRebuild, canRepack, mayBeMkv, openWithSound, worthLooking, type Rebuilt } from './sound';

export interface EngineTrack { id: string; label: string; language: string | null }

export interface EngineState {
  playing: boolean;
  /** True while there is nothing to show yet, or playback has stalled. */
  waiting: boolean;
  ended: boolean;
  time: number;
  duration: number;
  buffered: number;
  volume: number;
  muted: boolean;
  rate: number;
  hasPicture: boolean;
  /** Subtitles that the browser or the stream itself brings. */
  inBand: EngineTrack[];
  /** Who reads the file: the browser, or this player because of the sound. Null until that is decided. */
  route: 'browser' | 'own' | null;
  /** Holds the file's subtitles when this player reads it. */
  sieve: Sieve | null;
  audio: EngineTrack[];
  audioTrack: string | null;
  /** The picture plays, but nothing here can decode the sound. */
  silent: boolean;
  /** The browser starts nothing by itself and wants a tap first. */
  blocked: boolean;
}

export interface EngineFailure {
  /** "link" can be cured with a fresh URL; "format" cannot, and "slow" is not worth another wait. */
  kind: 'link' | 'format' | 'slow';
  message: string;
  at: number;
  /** Whether it ever got going. */
  played: boolean;
}

const INITIAL: EngineState = {
  playing: false, waiting: true, ended: false, time: 0, duration: 0, buffered: 0, volume: 1, muted: false, rate: 1, hasPicture: false,
  inBand: [], route: null, sieve: null, audio: [], audioTrack: null, silent: false, blocked: false,
};

/** Safari's list of sound tracks. Other browsers do not have it. */
interface NativeAudioTracks extends EventTarget { length: number; [index: number]: { label: string; language: string; enabled: boolean } }
const nativeAudio = (video: HTMLVideoElement) => (video as unknown as { audioTracks?: NativeAudioTracks }).audioTracks;

/** The name of the track that repeats our own subtitles where the browser shows the video alone. */
export const MIRROR = 'Sofiflix';
/** Playing with sound was refused because nobody has tapped the page yet. */
export const isBlocked = (error: unknown) => (error as Error | undefined)?.name === 'NotAllowedError';
const isSubtitle = (track: TextTrack) => (track.kind === 'subtitles' || track.kind === 'captions') && track.label !== MIRROR;
const idOf = (track: TextTrack, index: number) => track.id || `text-${index}`;
/** Browsers may switch on a track of their own liking. Only the wanted one is loaded. */
const applyInBand = (texts: TextTrack[], id: string | null) => texts.forEach((track, index) => {
  const mode = idOf(track, index) === id ? 'hidden' : 'disabled';
  if (track.mode !== mode) track.mode = mode;
});
/** How long a source may take to deliver anything. */
const STALL = 30_000;
const FORMAT_MESSAGE = 'This browser cannot play this file’s video or audio format.';

/**
 * Wraps the video element: picks HLS.js, native HLS or a plain file, mirrors
 * the element's state, and sorts failures into ones worth retrying or not.
 */
export function useEngine(video: RefObject<HTMLVideoElement | null>, session: PlaybackSession, startAt: number, audioLanguage: string | null, onFailure: (failure: EngineFailure) => void) {
  const [state, setState] = useState<EngineState>(INITIAL);
  const hls = useRef<Hls | null>(null);
  /** Set while the sound of the file is converted during playback. */
  const rebuilt = useRef<Rebuilt | null>(null);
  const start = useRef(startAt);
  const fail = useRef(onFailure);
  const wanted = useRef(audioLanguage);
  /** The subtitles in the stream that were asked for. */
  const shown = useRef<string | null>(null);
  useEffect(() => { start.current = startAt; fail.current = onFailure; wanted.current = audioLanguage; });

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    let played = false;
    let triedHls = session.delivery === 'hls';
    const events = new AbortController();
    const on = (name: string, handler: () => void, target: EventTarget = element) => target.addEventListener(name, handler, { signal: events.signal });
    const patch = (changes: Partial<EngineState>) => setState((old) => ({ ...old, ...changes }));

    const refused = (error: unknown) => patch({ playing: false, ...(isBlocked(error) && { blocked: true }) });

    /** Starts in the preferred language. After that the choice is the viewer's. */
    let settled = false;
    const settleLanguage = () => {
      const player = hls.current;
      const native = nativeAudio(element);
      const count = player ? player.audioTracks.length : native?.length ?? 0;
      if (settled || rebuilt.current || count < 2) return;
      settled = true;
      if (player) {
        const best = pickTrack(player.audioTracks.map(({ name, lang }) => ({ label: name, language: lang ?? null })), player.audioTrack, wanted.current);
        if (best >= 0 && best !== player.audioTrack) player.audioTrack = best;
        return;
      }
      const tracks = Array.from({ length: count }, (_, index) => native![index]!);
      const now = tracks.findIndex(({ enabled }) => enabled);
      const best = pickTrack(tracks, now, wanted.current);
      if (best !== now) tracks.forEach((track, index) => { track.enabled = index === best; });
    };

    const syncTracks = () => {
      const texts = [...element.textTracks].filter(isSubtitle);
      applyInBand(texts, shown.current);
      const sounds: EngineTrack[] = rebuilt.current ? rebuilt.current.tracks.map((track, index) => ({ id: String(index), ...track })) : hls.current
        ? hls.current.audioTracks.map((track, index) => ({ id: String(index), label: track.name || track.lang || `Track ${index + 1}`, language: track.lang ?? null }))
        : Array.from({ length: nativeAudio(element)?.length ?? 0 }, (_, index) => {
            const track = nativeAudio(element)![index]!;
            return { id: String(index), label: track.label || track.language || `Track ${index + 1}`, language: track.language || null };
          });
      const native = nativeAudio(element);
      const current = rebuilt.current ? rebuilt.current.track : hls.current ? hls.current.audioTrack : Array.from({ length: native?.length ?? 0 }, (_, i) => native![i]!.enabled).indexOf(true);
      patch({
        inBand: texts.map((track, index) => ({ id: idOf(track, index), label: track.label || track.language || `Subtitles ${index + 1}`, language: track.language?.split('-')[0] || null })),
        audio: sounds, audioTrack: current >= 0 ? String(current) : null,
      });
    };

    const failure = (kind: EngineFailure['kind'], message: string) => {
      if (!cancelled) fail.current({ kind, message, at: element.currentTime || start.current, played });
    };

    /** Some hosts accept a request and then never answer. The browser would wait forever. */
    let stalled: ReturnType<typeof setTimeout> | undefined;
    /** On the way to the first position, not playing yet. */
    let approaching = false;
    const expectMore = () => {
      clearTimeout(stalled);
      stalled = setTimeout(() => {
        // Nothing loads before the first click where the browser asks for one.
        if ((element.paused && !approaching) || element.readyState >= 3) return;
        failure(played ? 'link' : 'slow', played ? 'The source stopped answering.' : 'This source took too long to start.');
      }, STALL);
    };

    async function loadHls() {
      triedHls = true;
      const { default: HlsClass } = await import('hls.js');
      if (cancelled || !element) return;
      if (!HlsClass.isSupported()) {
        if (element.canPlayType('application/vnd.apple.mpegurl')) return loadFile();
        return failure('format', 'This browser cannot play streamed video.');
      }
      const player = new HlsClass({ startPosition: start.current > 0 ? start.current : -1, backBufferLength: 60 });
      hls.current = player;
      let mediaRetries = 0;
      let networkRetries = 0;
      player.on(HlsClass.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        const status = data.response?.code ?? 0;
        if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR && mediaRetries++ < 2) return player.recoverMediaError();
        // A refused segment means the link has expired. Anything else may be a brief outage.
        if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR && ![401, 403, 404, 410].includes(status) && networkRetries++ < 2) return player.startLoad();
        failure(data.type === HlsClass.ErrorTypes.NETWORK_ERROR ? 'link' : 'format', data.type === HlsClass.ErrorTypes.NETWORK_ERROR ? 'The stream stopped answering.' : FORMAT_MESSAGE);
      });
      player.on(HlsClass.Events.AUDIO_TRACKS_UPDATED, () => { settleLanguage(); syncTracks(); });
      player.on(HlsClass.Events.AUDIO_TRACK_SWITCHED, () => syncTracks());
      player.loadSource(session.url);
      player.attachMedia(element);
      void element.play().catch(refused);
    }

    const beginAt = (time: number) => {
      if (time > 0) element.addEventListener('loadedmetadata', () => { element.currentTime = Math.min(time, Math.max(0, element.duration - 5)); }, { once: true, signal: events.signal });
    };
    /** Dolby sound is converted on the way, MKV files are repackaged for Safari, and files that start in another language are switched. Everything else, and every file that cannot be read like that, goes straight to the browser. */
    async function loadFile() {
      if (!element) return;
      const target = start.current;
      const sieve = new Sieve();
      beginAt(target);
      const repackMkv = !playsNatively('mkv') && canRepack() && mayBeMkv(session);
      const switchSound = !!wanted.current && !nativeAudio(element) && canRepack() && mayHaveSeveral(session.fileName);
      if (repackMkv || switchSound || (!playsNatively('dolby') && canRebuild() && worthLooking(session.fileName))) {
        try {
          const found = await openWithSound({ element, url: session.url, startAt: target, signal: events.signal, repackMkv, language: wanted.current, onBytes: (at, bytes) => sieve.push(at, bytes), onLost: () => failure('link', 'The connection to this source was lost.') });
          if (cancelled) return;
          if (found === 'silent') patch({ silent: true });
          else if (found !== 'native') { rebuilt.current = found; syncTracks(); patch({ route: 'own', sieve, silent: found.silent }); }
        } catch {
          if (cancelled) return;
        }
      }
      if (!rebuilt.current) { element.src = session.url; patch({ route: 'browser' }); }
      // Rejected when the browser wants a click first. The play button is on screen for that.
      const play = () => { approaching = false; void element.play().catch(refused); };
      if (!rebuilt.current || target <= 0) return play();
      // Told to jump and play at once, Safari often freezes on the first picture.
      approaching = true;
      expectMore();
      element.addEventListener('seeked', play, { once: true, signal: events.signal });
    }

    on('error', () => {
      const code = element.error?.code;
      if (cancelled || !code || hls.current) return;
      if (rebuilt.current) {
        approaching = false;
        const { optional } = rebuilt.current;
        rebuilt.current.destroy();
        rebuilt.current = null;
        if (played) return failure('link', 'The connection to this source was lost.');
        // The browser refused the converted file, so it gets the original. That is silent or in another language, but it plays.
        beginAt(start.current);
        element.src = session.url;
        patch({ silent: !optional, audio: [], audioTrack: null, route: 'browser', sieve: null });
        return void element.play().catch(refused);
      }
      const looksLikeFile = /\.(mp4|m4v|webm|mkv|mov|avi|ts)$/i.test(new URL(session.url).pathname);
      if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED && !triedHls && !looksLikeFile) return void loadHls();
      if (code === MediaError.MEDIA_ERR_NETWORK || played) return failure('link', 'The connection to this source was lost.');
      if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
        // The same code covers a dead link and an unknown format, so the format hint decides.
        const known = !session.mimeType || element.canPlayType(session.mimeType) !== '';
        return failure(known ? 'link' : 'format', known ? 'This source did not open.' : FORMAT_MESSAGE);
      }
      failure('format', FORMAT_MESSAGE);
    });

    // Safari lists its tracks right after the metadata, and chooses by the language of the system.
    on('loadeddata', () => { if (!hls.current) settleLanguage(); });
    on('play', () => { expectMore(); patch({ playing: true, ended: false }); });
    on('pause', () => patch({ playing: false }));
    on('ended', () => patch({ ended: true, playing: false }));
    on('waiting', () => { expectMore(); patch({ waiting: true }); });
    on('seeking', () => { expectMore(); patch({ waiting: true, ended: false, time: element.currentTime }); });
    on('seeked', () => patch({ waiting: element.readyState < 3 }));
    on('playing', () => { played = true; patch({ waiting: false, playing: true, blocked: false, hasPicture: element.videoWidth > 0 }); });
    on('canplay', () => { clearTimeout(stalled); patch({ waiting: false }); });
    let listened = false;
    on('timeupdate', () => {
      patch({ time: element.currentTime });
      const { webkitAudioDecodedByteCount: heard } = element as { webkitAudioDecodedByteCount?: number };
      if (listened || heard === undefined || element.getVideoPlaybackQuality().totalVideoFrames < 100) return;
      listened = true;
      // Enough pictures to tell. Browsers skip a sound format they do not know without a word.
      if (heard === 0) patch({ silent: true });
    });
    on('durationchange', () => patch({ duration: Number.isFinite(element.duration) ? element.duration : 0 }));
    on('ratechange', () => patch({ rate: element.playbackRate }));
    on('volumechange', () => patch({ volume: element.volume, muted: element.muted }));
    on('progress', () => {
      for (let i = 0; i < element.buffered.length; i++) {
        if (element.buffered.start(i) <= element.currentTime + 1 && element.buffered.end(i) >= element.currentTime) return patch({ buffered: element.buffered.end(i) });
      }
    });
    for (const name of ['addtrack', 'removetrack', 'change']) on(name, () => syncTracks(), element.textTracks);
    const sounds = nativeAudio(element);
    if (sounds) for (const name of ['addtrack', 'change']) on(name, () => syncTracks(), sounds);

    setState((old) => ({ ...INITIAL, volume: element.volume, muted: element.muted, rate: old.rate, time: start.current }));
    if (session.delivery === 'hls') void loadHls(); else void loadFile();
    syncTracks();

    return () => {
      cancelled = true;
      clearTimeout(stalled);
      events.abort();
      hls.current?.destroy();
      hls.current = null;
      rebuilt.current?.destroy();
      rebuilt.current = null;
      element.removeAttribute('src');
      element.load();
    };
  }, [video, session]);

  /** Loads one of the stream's own subtitles, without letting the browser draw it. */
  const setInBand = useCallback((id: string | null): TextTrack | null => {
    shown.current = id;
    const texts = [...(video.current?.textTracks ?? [])].filter(isSubtitle);
    applyInBand(texts, id);
    return texts.find((track, index) => idOf(track, index) === id) ?? null;
  }, [video]);

  const setAudio = useCallback((id: string) => {
    const index = Number(id);
    if (rebuilt.current) {
      rebuilt.current.setTrack(index);
      setState((old) => ({ ...old, audioTrack: id }));
      return;
    }
    if (hls.current) hls.current.audioTrack = index;
    const native = video.current && nativeAudio(video.current);
    if (native) for (let i = 0; i < native.length; i++) native[i]!.enabled = i === index;
  }, [video]);

  return { state, setInBand, setAudio };
}
