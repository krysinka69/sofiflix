import type { PlaybackSession, RoomTitle, Segment, SubtitleTrack } from '@sofiflix/shared';
import {
  ArrowLeft, Captions, FastForward, Keyboard, Layers, ListVideo, Maximize, Minimize, Pause, PictureInPicture2, Play, RotateCcw, RotateCw, SkipBack, SkipForward, SlidersHorizontal, Volume1, Volume2, VolumeX, X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Spinner } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Tooltip } from '@/components/ui/overlay';
import { usePreferences, useSegments } from '@/lib/queries';
import { cn, formatClock } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { useEngine, type EngineFailure } from './engine';
import { Follower } from './follow';
import { PauseScreen, type About } from './pause-screen';
import { outline, skipAt, skipLabel } from './skips';
import { SubtitleLayer } from './subtitle-layer';
import { useSubtitleStyle } from './subtitle-style';
import { SubtitlesScreen, type SubtitleLookup } from './subtitles-screen';
import { namesOf, TogetherButton, TogetherPanel } from './together';
import { MEMBER, type RoomHandle } from './use-room';
import { formatDelay, useSubtitles } from './use-subtitles';

const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const HIDE_AFTER = 2800;
/** How long the button to skip stays when the controls are hidden. */
const OFFER = 10_000;
const VOLUME = 'nuvio.volume';
type SidePanel = 'sources' | 'episodes' | 'options' | 'shortcuts' | 'together';
type Panel = SidePanel | 'subtitles';

export interface PlayerProps {
  /** What is playing. */
  what: RoomTitle;
  session: PlaybackSession;
  /** Found by add-ons. They arrive after playback has started, so they are not part of the session. */
  extraSubtitles: SubtitleLookup;
  title: string;
  subtitle: string | null;
  /** For the pause screen. */
  about: About;
  startAt: number;
  failure: { title: string; message: string } | null;
  /** Another source is being opened. */
  busy?: boolean;
  onFailure: (failure: EngineFailure) => void;
  onRetry: () => void;
  /** Called often while playing, and once more on pause, seek and exit. `finished` once the credits roll. */
  onProgress: (position: number, duration: number, urgent: boolean, finished: boolean) => void;
  onBack: () => void;
  onPrevious?: (() => void) | undefined;
  onNext?: (() => void) | undefined;
  nextLabel?: string | undefined;
  sources?: ReactNode;
  episodes?: ReactNode;
  together: {
    /** Null while watching alone. */
    room: RoomHandle | null;
    /** The session belongs to the source of the room, and not to the one before. */
    matches: boolean;
    starting: boolean;
    onStart: (position: number, rate: number) => void;
    onLeave: () => void;
  };
}

function IconButton({ label, onClick, children, pressed, className }: { label: string; onClick: () => void; children: ReactNode; pressed?: boolean; className?: string }) {
  return (
    <Tooltip label={label}>
      <button type="button" aria-label={label} onClick={onClick} {...(pressed === undefined ? {} : { 'aria-pressed': pressed })} className={cn('grid size-11 shrink-0 relative place-items-center max-sm:w-10 text-ink/90 transition hover:bg-white/14 hover:text-ink [&_svg]:size-5.5 after:absolute after:inset-x-2.5 after:bottom-0.5 after:h-0.5 after:origin-left after:bg-action after:transition-transform after:duration-300', pressed ? 'after:scale-x-100' : 'after:scale-x-0', className)}>{children}</button>
    </Tooltip>
  );
}

function SeekBar({ time, duration, buffered, onSeek }: { time: number; duration: number; buffered: number; onSeek: (time: number) => void }) {
  const [hover, setHover] = useState<number | null>(null);
  const share = (value: number) => (duration ? `${Math.min(100, (value / duration) * 100)}%` : '0%');
  return (
    <div
      className="group/seek relative flex h-6 grow items-center"
      onPointerMove={(event) => { const box = event.currentTarget.getBoundingClientRect(); setHover(Math.min(1, Math.max(0, (event.clientX - box.left) / box.width))); }}
      onPointerLeave={() => setHover(null)}
    >
      <div aria-hidden className="relative h-1 w-full overflow-hidden bg-white/25 transition-[height] group-hover/seek:h-1.5">
        <div className="absolute inset-y-0 left-0 bg-white/30" style={{ width: share(buffered) }} />
        <div className="absolute inset-y-0 left-0 bg-action" style={{ width: share(time) }} />
      </div>
      <span aria-hidden className="pointer-events-none absolute h-4.5 w-1 -translate-x-1/2 bg-ink opacity-0 transition-opacity group-focus-within/seek:opacity-100 group-hover/seek:opacity-100" style={{ left: share(time) }} />
      {hover !== null && duration > 0 && <span aria-hidden className="pointer-events-none absolute bottom-7 -translate-x-1/2 bg-ground px-2 py-1 text-[13px] font-medium" style={{ left: `${hover * 100}%` }}>{formatClock(hover * duration)}</span>}
      <input
        type="range" aria-label="Position" min={0} max={duration || 1} step={1} value={Math.min(time, duration || 1)} aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}`}
        onChange={(event) => onSeek(Number(event.target.value))} className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
      />
    </div>
  );
}

function OptionList<T extends string | number>({ title, options, value, onChange }: { title: string; options: { value: T; label: string }[]; value: T; onChange: (value: T) => void }) {
  return (
    <section className="mb-7">
      <h3 className="mb-2.5 text-sm text-faint">{title}</h3>
      <div role="radiogroup" aria-label={title} className="flex flex-wrap gap-1.5">
        {options.map((option) => (
          <button key={String(option.value)} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)} className={cn('min-h-10 border px-3.5 py-1.5 text-left text-[15px] font-medium transition', option.value === value ? 'border-ink bg-ink text-ground' : 'border-field text-soft hover:border-ink hover:text-ink')}>{option.label}</button>
        ))}
      </div>
    </section>
  );
}

const NONE: SubtitleTrack[] = [];
const NOTHING: Segment[] = [];
const SHORTCUTS: [string, string][] = [
  ['Space or K', 'Play or pause'], ['← and →', 'Skip back or ahead'], ['↑ and ↓', 'Volume'], ['M', 'Mute'], ['F', 'Full screen'], ['P', 'Picture in picture'], ['C', 'Subtitles on or off'], ['G and H', 'Subtitles earlier or later'],
  ['< and >', 'Slower or faster'], ['0 to 9', 'Jump to 0–90%'], ['I', 'Skip the intro or outro'], ['N', 'Next episode'], ['S', 'Sources'], ['Esc', 'Close a panel, then leave'],
];

export function Player({ what, session, extraSubtitles, title, subtitle, about, startAt, failure, busy = false, onFailure, onRetry, onProgress, onBack, onPrevious, onNext, nextLabel, sources, episodes, together }: PlayerProps) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const { seekStep, audioLanguage, subtitleLanguage, autoplayNext } = usePreferences();
  const { state, setInBand, setAudio } = useEngine(video, session, startAt, audioLanguage, onFailure);
  const subtitles = useSubtitles({ video, session, extra: extraSubtitles.data?.tracks ?? NONE, state, setInBand, language: subtitleLanguage });
  const [style, setStyle] = useSubtitleStyle();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [active, setActive] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [nextDismissed, setNextDismissed] = useState(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const { ended, time, duration, buffered, volume, muted } = state;
  const waiting = state.waiting || busy;

  /* Watching together: the room decides, and the player follows. */
  const { room, matches } = together;
  const follower = useRef<Follower | null>(null);
  const [refused, setRefused] = useState(false);
  const newest = useRef({ room, matches });
  useEffect(() => { newest.current = { room, matches }; });
  const code = room?.code;
  useEffect(() => {
    if (!code || !video.current) return;
    setRefused(false);
    const now = () => newest.current.room;
    const mine = new Follower(video.current, {
      state: () => now()?.latest() ?? null, now: () => now()?.now() ?? Date.now(), ask: (ask) => now()?.ask(ask), matches: () => newest.current.matches,
      seenAs: () => now()?.latest()?.members.find(({ id }) => id === MEMBER)?.state ?? null, onBlocked: () => setRefused(true),
    });
    follower.current = mine;
    return () => { mine.dispose(); follower.current = null; };
  }, [code, session]);
  const shared = room?.state ?? null;
  useEffect(() => { follower.current?.update(); }, [shared, matches]);
  const playing = shared ? shared.playing : state.playing;
  const rate = shared ? shared.rate : state.rate;
  const blocked = !!room && (refused || state.blocked);
  const begin = () => { setRefused(false); follower.current?.begin(); };
  /** Whom everybody waits for. A spinner says the same when it is this device. */
  const awaited = shared && !waiting ? shared.members.filter(({ id }) => id !== MEMBER && shared.waitingFor.includes(id)) : [];

  const { silent } = state;
  useEffect(() => { if (silent) toast('This file has no sound here', { detail: 'Browsers cannot decode its format. Another source will likely have sound.', duration: 10_000 }); }, [silent]);

  const remaining = duration - time;
  /* Intros and credits */
  const segments = useSegments(what, duration).data ?? NOTHING;
  const { tail, over } = useMemo(() => outline(segments, duration), [segments, duration]);
  const nearEnd = !!onNext && duration > 300 && (ended || (remaining > 0 && (tail === null ? remaining < 35 : time >= tail))) && !nextDismissed;
  const skip = nearEnd || ended ? null : skipAt(segments, time, duration);
  const skipKey = skip && `${skip.kind} ${skip.start}`;
  const [offered, setOffered] = useState(false);
  useEffect(() => {
    if (!skipKey) return;
    setOffered(true);
    const timer = setTimeout(() => setOffered(false), OFFER);
    return () => { clearTimeout(timer); setOffered(false); };
  }, [skipKey]);
  /** Paused and left alone: the controls make way for the pause screen. */
  const resting = !playing && !active && !panel && !failure && !waiting && !ended && !nearEnd && time > 0;
  const visible = panel !== 'subtitles' && !resting && (active || !playing || panel !== null || !!failure);
  const wake = useCallback(() => {
    setActive(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setActive(false), HIDE_AFTER);
  }, []);
  useEffect(() => { wake(); return () => clearTimeout(hideTimer.current); }, [wake, playing]);

  const toggle = useCallback(() => { const v = video.current; if (follower.current) follower.current.toggle(); else if (v) void (v.paused ? v.play().catch(() => {}) : v.pause()); }, []);
  const seek = useCallback((to: number) => { const v = video.current; if (!v || !Number.isFinite(v.duration)) return; if (follower.current) follower.current.seek(to); else v.currentTime = Math.min(Math.max(to, 0), v.duration - 0.1); }, []);
  const setVolume = useCallback((value: number) => {
    const v = video.current;
    if (!v) return;
    v.volume = Math.min(1, Math.max(0, value));
    v.muted = v.volume === 0;
    localStorage.setItem(VOLUME, String(v.volume));
  }, []);
  const setRate = useCallback((value: number) => { if (newest.current.room) newest.current.room.ask({ type: 'rate', rate: value }); else if (video.current) video.current.playbackRate = value; }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) return void document.exitFullscreen();
    if (frame.current?.requestFullscreen) return void frame.current.requestFullscreen().catch(() => {});
    // iPhones only allow full screen on the video itself.
    (video.current as unknown as { webkitEnterFullscreen?: () => void })?.webkitEnterFullscreen?.();
  }, []);
  const canPip = document.pictureInPictureEnabled;
  const togglePip = useCallback(() => {
    if (document.pictureInPictureElement) return void document.exitPictureInPicture();
    void video.current?.requestPictureInPicture?.().catch(() => toast.error('Picture in picture is not available for this video.'));
  }, []);

  const { chosen: subtitleOn, delay, setDelay, toggle: toggleSubtitles } = subtitles;
  const moveSubtitles = useCallback((by: number) => {
    if (!subtitleOn) return;
    setDelay(delay + by);
    toast(`Subtitles ${formatDelay(delay + by)}`, { key: 'subtitles', duration: 1500 });
  }, [subtitleOn, delay, setDelay]);

  useEffect(() => {
    const saved = Number(localStorage.getItem(VOLUME) ?? 1);
    if (video.current && saved >= 0 && saved <= 1) video.current.volume = saved;
  }, []);

  /* Progress: every tick is offered; the owner decides how often to store it. */
  const report = useRef(onProgress);
  const latest = useRef({ time: 0, duration: 0, finished: false });
  const finished = over !== null && time >= over;
  useEffect(() => { report.current = onProgress; });
  useEffect(() => {
    if (!duration || waiting && !time) return;
    latest.current = { time, duration, finished };
    report.current(time, duration, !playing, finished);
  }, [time, duration, playing, waiting, finished]);
  useEffect(() => {
    const save = () => { if (latest.current.duration) report.current(latest.current.time, latest.current.duration, true, latest.current.finished); };
    window.addEventListener('pagehide', save);
    return () => { window.removeEventListener('pagehide', save); save(); };
  }, []);

  /* Next episode */
  useEffect(() => { setNextDismissed(false); setCountdown(null); }, [session]);
  useEffect(() => {
    if (ended && onNext && autoplayNext && !nextDismissed) setCountdown((value) => value ?? 8);
    else setCountdown(null);
  }, [ended, onNext, autoplayNext, nextDismissed]);
  useEffect(() => {
    if (countdown === null) return;
    if (countdown === 0) return onNext?.();
    const timer = setTimeout(() => setCountdown((value) => (value === null ? null : value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [countdown, onNext]);

  useEffect(() => {
    const change = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', change);
    return () => document.removeEventListener('fullscreenchange', change);
  }, []);

  /* Keyboard */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey || target.closest('input:not([type=range]), textarea, select, [role=dialog]')) return;
      const v = video.current;
      if (!v) return;
      const onControl = !!target.closest('button, a');
      const actions: Record<string, () => void> = {
        k: toggle, arrowleft: () => seek(v.currentTime - seekStep), arrowright: () => seek(v.currentTime + seekStep), j: () => seek(v.currentTime - seekStep), l: () => seek(v.currentTime + seekStep),
        arrowup: () => setVolume(v.volume + 0.05), arrowdown: () => setVolume(v.volume - 0.05), m: () => { v.muted = !v.muted; }, f: toggleFullscreen, p: togglePip, c: toggleSubtitles, g: () => moveSubtitles(-0.1), h: () => moveSubtitles(0.1),
        '<': () => setRate(RATES.filter((r) => r < rate).at(-1) ?? RATES[0]!), '>': () => setRate(RATES.find((r) => r > rate) ?? RATES.at(-1)!),
        i: () => { if (skip) seek(skip.end); }, n: () => onNext?.(), s: () => sources && setPanel((p) => (p === 'sources' ? null : 'sources')), '?': () => setPanel((p) => (p === 'shortcuts' ? null : 'shortcuts')),
        escape: () => { if (panel) setPanel(null); else if (!document.fullscreenElement) onBack(); },
      };
      // Space presses the focused button, as people expect.
      if (!onControl) actions[' '] = toggle;
      const action = /^\d$/.test(event.key) ? () => seek((v.duration * Number(event.key)) / 10) : actions[event.key.toLowerCase()];
      if (!action) return;
      event.preventDefault();
      wake();
      action();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [toggle, seek, seekStep, setVolume, setRate, toggleFullscreen, togglePip, toggleSubtitles, moveSubtitles, onNext, onBack, panel, sources, wake, rate, skip]);

  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2;
  const panels: Record<SidePanel, { title: string; body: ReactNode }> = {
    sources: { title: 'Sources', body: sources },
    episodes: { title: 'Episodes', body: episodes },
    together: { title: 'Watch together', body: <TogetherPanel room={room} starting={together.starting} onStart={() => { video.current?.pause(); together.onStart(video.current?.currentTime ?? time, rate); }} onLeave={together.onLeave} /> },
    shortcuts: { title: 'Keyboard shortcuts', body: <dl className="space-y-2.5">{SHORTCUTS.map(([keys, what]) => <div key={keys} className="flex justify-between gap-4 text-[15px]"><dt className="font-medium">{keys}</dt><dd className="text-right text-soft">{what}</dd></div>)}</dl> },
    options: {
      title: 'Playback options',
      body: (
        <>
          {state.audio.length > 1 && <OptionList title="Sound" value={state.audioTrack ?? ''} onChange={setAudio} options={state.audio.map((t) => ({ value: t.id, label: t.label }))} />}
          <OptionList title="Speed" value={rate} onChange={setRate} options={RATES.map((r) => ({ value: r, label: r === 1 ? 'Normal' : `${r}×` }))} />
        </>
      ),
    },
  };

  return (
    <div
      ref={frame}
      className={cn('fixed inset-0 z-40 flex overflow-hidden bg-black select-none', !visible && panel !== 'subtitles' && 'cursor-none')}
      onPointerMove={(event) => { if (event.pointerType === 'mouse') wake(); }} onFocus={wake}
    >
      <div className="relative min-w-0 grow">
        <video
          ref={video} playsInline crossOrigin={undefined} className="absolute inset-0 size-full"
          onClick={(event) => { if ((event.nativeEvent as PointerEvent).pointerType === 'touch') { if (visible) setActive(false); else wake(); } else if (panel) setPanel(null); else toggle(); }}
          onDoubleClick={toggleFullscreen}
        />

        {waiting && !failure && !blocked && <div className="pointer-events-none absolute inset-0 grid place-items-center"><Spinner className="size-14 border-[3px]" label="Loading video" /></div>}
        {blocked && !failure && (
          <button type="button" onClick={begin} className="absolute inset-0 z-10 grid animate-fade place-items-center bg-black/55">
            <span className="grid justify-items-center gap-4"><span className="grid size-20 place-items-center bg-ground/80"><Play className="size-8 fill-current" /></span><span className="text-lg font-medium">Tap to start watching</span></span>
          </button>
        )}
        {awaited.length > 0 && !failure && !blocked && (
          <div role="status" className="absolute top-1/2 left-1/2 w-max max-w-[86vw] -translate-x-1/2 -translate-y-1/2 animate-arrive bg-ground/85 px-7 py-6 text-center">
            <p className="text-lg font-medium text-balance">Waiting for {namesOf(awaited)}</p>
            <Button size="sm" className="mt-4" onClick={() => room?.ask({ type: 'go' })}>Carry on without them</Button>
          </div>
        )}
        {!playing && !waiting && !failure && !nearEnd && !resting && !blocked && panel !== 'subtitles' && (
          <button type="button" onClick={toggle} aria-label="Play" className="absolute top-1/2 left-1/2 grid size-20 -translate-x-1/2 -translate-y-1/2 animate-fade place-items-center bg-ground/80 transition hover:bg-ink hover:text-ground"><Play className="size-8 fill-current" /></button>
        )}

        <PauseScreen about={about} shown={resting} />

        {failure && (
          <div role="alert" className="absolute inset-0 grid place-items-center bg-black/80 p-6">
            <div className="max-w-md animate-arrive">
              <h2 className="display text-[34px]">{failure.title}</h2>
              <p className="mt-3 leading-relaxed text-soft">{failure.message}</p>
              <div className="mt-6 flex flex-wrap gap-2.5">
                {sources && <Button variant="primary" onClick={() => setPanel('sources')}><Layers />Choose another source</Button>}
                <Button onClick={onRetry}><RotateCw />Try again</Button>
              </div>
            </div>
          </div>
        )}

        <div className={cn('pointer-events-none absolute inset-x-0 top-0 flex items-start gap-3 bg-linear-to-b from-black/80 to-transparent p-4 pb-24 transition-opacity duration-300 lg:p-6 lg:pb-28', visible ? 'opacity-100' : 'opacity-0')} inert={!visible}>
          <div className="pointer-events-auto"><IconButton label="Back" onClick={onBack}><ArrowLeft /></IconButton></div>
          <div className="min-w-0 pt-1.5"><p className="truncate text-lg font-medium">{title}</p>{subtitle && <p className="truncate text-[15px] text-soft">{subtitle}</p>}</div>
          <span className="grow" />
          {room && shared && !room.online && <p role="status" className="pt-2.5 text-[15px] text-soft">Reconnecting</p>}
          <TogetherButton room={room} pressed={panel === 'together'} onClick={() => setPanel(panel === 'together' ? null : 'together')} />
        </div>

        {skip && (offered || visible) && !resting && !failure && !blocked && panel !== 'subtitles' && (
          <button type="button" onClick={() => seek(skip.end)} className="absolute right-4 bottom-32 z-10 flex h-12 animate-arrive items-center gap-2.5 border border-white/45 bg-ground/85 px-5 text-[15px] font-medium transition-colors hover:border-ink hover:bg-ink hover:text-ground lg:right-8 [&_svg]:size-4.5">
            <FastForward className="fill-current" />{skipLabel(skip, what.type)}
          </button>
        )}

        {nearEnd && (
          <div className="absolute right-4 bottom-32 z-10 w-72 animate-arrive border-t-2 border-action bg-surface p-5 lg:right-8">
            <p className="text-sm text-faint">{countdown !== null ? `Next episode in ${countdown}` : 'Next episode'}</p>
            <p className="mt-1 truncate font-medium">{nextLabel}</p>
            <div className="mt-3.5 flex gap-2"><Button size="sm" variant="primary" onClick={onNext}><Play className="fill-current" />Play now</Button><Button size="sm" variant="ghost" onClick={() => setNextDismissed(true)}>Not now</Button></div>
          </div>
        )}

        <div className={cn('absolute inset-x-0 bottom-0 bg-linear-to-t from-black/90 via-black/55 to-transparent px-4 pt-24 pb-[max(1rem,env(safe-area-inset-bottom))] transition-opacity duration-300 lg:px-6 lg:pb-5', visible ? 'opacity-100' : 'pointer-events-none opacity-0')} inert={!visible}>
          <div className="flex items-center gap-3.5 text-[13px] font-medium text-soft">
            <span className="min-w-11 text-right text-ink">{formatClock(time)}</span>
            <SeekBar time={time} duration={duration} buffered={buffered} onSeek={seek} />
            <span className="min-w-11">−{formatClock(Math.max(0, remaining))}</span>
          </div>
          <div className="mt-1.5 flex items-center gap-0.5">
            <IconButton label={playing ? 'Pause' : 'Play'} onClick={toggle}>{playing ? <Pause className="fill-current" /> : <Play className="fill-current" />}</IconButton>
            <IconButton label={`Back ${seekStep} seconds`} onClick={() => seek(time - seekStep)}><RotateCcw /></IconButton>
            <IconButton label={`Ahead ${seekStep} seconds`} onClick={() => seek(time + seekStep)}><RotateCw /></IconButton>
            {onPrevious && <IconButton label="Previous episode" onClick={onPrevious} className="hidden sm:grid"><SkipBack className="fill-current" /></IconButton>}
            {onNext && <IconButton label="Next episode" onClick={onNext} className="hidden sm:grid"><SkipForward className="fill-current" /></IconButton>}
            <div className="group/volume hidden items-center sm:flex">
              <IconButton label={muted ? 'Unmute' : 'Mute'} onClick={() => { if (video.current) video.current.muted = !video.current.muted; }}><VolumeIcon /></IconButton>
              <input type="range" aria-label="Volume" min={0} max={1} step={0.05} value={muted ? 0 : volume} onChange={(event) => setVolume(Number(event.target.value))} className="h-1 w-0 cursor-pointer accent-action opacity-0 transition-all duration-200 group-focus-within/volume:w-24 group-focus-within/volume:opacity-100 group-hover/volume:w-24 group-hover/volume:opacity-100" />
            </div>
            <span className="grow" />
            <IconButton label="Subtitles" pressed={!!subtitleOn} onClick={() => setPanel('subtitles')}><Captions /></IconButton>
            <IconButton label="Playback options" pressed={panel === 'options'} onClick={() => setPanel(panel === 'options' ? null : 'options')}><SlidersHorizontal /></IconButton>
            {episodes && <IconButton label="Episodes" pressed={panel === 'episodes'} onClick={() => setPanel(panel === 'episodes' ? null : 'episodes')}><ListVideo /></IconButton>}
            {sources && <IconButton label="Sources" pressed={panel === 'sources'} onClick={() => setPanel(panel === 'sources' ? null : 'sources')}><Layers /></IconButton>}
            <IconButton label="Keyboard shortcuts" pressed={panel === 'shortcuts'} onClick={() => setPanel(panel === 'shortcuts' ? null : 'shortcuts')} className="hidden pointer-fine:lg:grid"><Keyboard /></IconButton>
            {canPip && <IconButton label="Picture in picture" onClick={togglePip} className="hidden sm:grid"><PictureInPicture2 /></IconButton>}
            <IconButton label={fullscreen ? 'Leave full screen' : 'Full screen'} onClick={toggleFullscreen}>{fullscreen ? <Minimize /> : <Maximize />}</IconButton>
          </div>
        </div>
        {!failure && !resting && <SubtitleLayer video={video} lines={subtitles.lines} delay={delay} style={style} raised={visible} />}
      </div>

      {panel === 'subtitles' && <SubtitlesScreen subtitles={subtitles} lookup={extraSubtitles} video={video} style={style} onStyle={setStyle} onClose={() => setPanel(null)} />}
      {panel && panel !== 'subtitles' && (
        <aside aria-label={panels[panel].title} className="absolute inset-y-0 right-0 z-20 w-full max-w-md shrink-0 animate-[slide_0.3s_var(--ease-out)] overflow-y-auto border-l border-line bg-ground p-5 select-text lg:static lg:w-md lg:p-7">
          <header className="mb-6 flex items-center justify-between"><h2 className="display text-xl">{panels[panel].title}</h2><Button variant="ghost" size="icon-sm" aria-label="Close" onClick={() => setPanel(null)}><X /></Button></header>
          {panels[panel].body}
        </aside>
      )}
    </div>
  );
}
