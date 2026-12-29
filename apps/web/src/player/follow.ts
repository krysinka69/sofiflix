import { positionAt, type MemberState, type RoomAsk, type RoomState } from '@sofiflix/shared';
import { isBlocked } from './engine';

/** Further apart than this, the player jumps. Closer, it plays a little faster or slower until it fits. */
const FAR = 2;
/** After a jump of the room, everybody starts from the very same place. */
const EXACT = 0.3;
const NOTICEABLE = 0.1;
const SETTLED = 0.03;
/** A change of speed that nobody hears. */
const GENTLE = 0.08;

export interface Film { time: number; paused: boolean; speed: number }
export type Move = { type: 'none' } | { type: 'pause' } | { type: 'jump'; to: number } | { type: 'start'; inMs: number } | { type: 'speed'; speed: number };

/**
 * What a player that has enough loaded should do next to be where the room is.
 * `fresh` is set until it has reached the place of the last jump, and `ahead`
 * is how far to jump beyond the room, because loading takes a moment as well.
 */
export function steer(room: Pick<RoomState, 'moving' | 'position' | 'at' | 'rate'>, now: number, film: Film, fresh: boolean, ahead: number): Move {
  const target = positionAt(room, now);
  const drift = film.time - target;
  if (!room.moving) {
    if (!film.paused) return { type: 'pause' };
    return Math.abs(drift) > (fresh ? EXACT : FAR) ? { type: 'jump', to: target } : { type: 'none' };
  }
  if (film.paused) {
    // Somewhat ahead is fine: the room will be there in a moment.
    if (drift < -FAR || drift > Math.max(FAR, ahead + 1)) return { type: 'jump', to: target + ahead };
    return { type: 'start', inMs: Math.max(0, room.at - now, (drift / room.rate) * 1000) };
  }
  if (Math.abs(drift) > FAR) return { type: 'jump', to: target + ahead };
  const correcting = Math.abs(film.speed / room.rate - 1) > 0.001;
  const off = Math.abs(drift) > (correcting ? SETTLED : NOTICEABLE);
  const speed = off ? room.rate * (1 - Math.sign(drift) * Math.min(GENTLE, Math.max(0.02, Math.abs(drift) * 0.2))) : room.rate;
  return Math.abs(speed - film.speed) > 0.001 ? { type: 'speed', speed } : { type: 'none' };
}

export interface Lead {
  state: () => RoomState | null;
  /** The time on the server's clock. */
  now: () => number;
  ask: (ask: RoomAsk) => void;
  /** Whether the player holds the source of the room, and not still the one before. */
  matches: () => boolean;
  /** What the room thinks of this device. */
  seenAs: () => MemberState | null;
  onBlocked: () => void;
}

const EVERY = 250;
/** A shorter hiccup is not worth stopping everybody. */
const HICCUP = 1000;
/** How long a jump made here may take to come back from the room. */
const ECHO = 2000;

/** Keeps one video element in step with the room, and tells the room how it is doing. */
export class Follower {
  private step = -1;
  private fresh = true;
  private told: 'ready' | 'stalled' | 'ended' | null = null;
  private toldAt = 0;
  private blocked = false;
  /** What was last done to the element from here. Anything else was done by hand, for example with the keys of a headset. */
  private expected: 'playing' | 'paused' = 'paused';
  private jumpedTo: number | null = null;
  private jumpedAt = 0;
  private jumping = false;
  private ahead = 0.4;
  private loadingSince = 0;
  private quietUntil = 0;
  private asking: ReturnType<typeof setTimeout> | undefined;
  private starting: ReturnType<typeof setTimeout> | undefined;
  private readonly timer = setInterval(() => this.tick(), EVERY);
  private readonly events = new AbortController();

  constructor(private readonly video: HTMLVideoElement, private readonly lead: Lead) {
    const on = (names: string[], handler: () => void, target: EventTarget = video) => { for (const name of names) target.addEventListener(name, handler, { signal: this.events.signal }); };
    on(['canplay', 'playing', 'seeked', 'ended', 'waiting'], () => this.tick());
    on(['visibilitychange'], () => this.tick(), document);
    on(['pause'], () => this.byHand('pause'));
    on(['play'], () => this.byHand('play'));
    on(['seeking'], () => this.jumpedByHand());
  }

  dispose(): void {
    clearInterval(this.timer);
    clearTimeout(this.asking);
    clearTimeout(this.starting);
    this.events.abort();
    this.video.playbackRate = this.lead.state()?.rate ?? this.video.playbackRate;
  }

  /** Call when the room has news. */
  update(): void { this.quietUntil = 0; this.tick(); }

  /* What the viewer does here. It shows at once and is asked of the room. */
  toggle(): void {
    const state = this.lead.state();
    if (!state) return;
    if (this.video.ended && !state.playing) this.seek(0);
    if (state.playing) this.pause(); else if (this.loaded) this.play();
    this.quietUntil = performance.now() + ECHO;
    this.lead.ask({ type: state.playing ? 'pause' : 'play' });
  }
  seek(to: number): void {
    this.jump(to);
    this.quietUntil = performance.now() + ECHO;
    // Dragging makes many jumps. The room gets the last one.
    clearTimeout(this.asking);
    this.asking = setTimeout(() => { this.quietUntil = performance.now() + ECHO; this.lead.ask({ type: 'seek', position: to }); }, 200);
  }
  /** To be called from a tap, which is what the browser was waiting for. */
  begin(): void { this.blocked = false; this.play(); }

  private get loaded(): boolean { return this.video.readyState >= 3 && !this.video.seeking; }
  private pause(): void { clearTimeout(this.starting); this.expected = 'paused'; if (!this.video.paused) this.video.pause(); }
  private play(): void {
    this.expected = 'playing';
    void this.video.play().catch((error: unknown) => { if (isBlocked(error)) { this.expected = 'paused'; this.blocked = true; this.lead.onBlocked(); } });
  }
  /** Stops first. Told to jump while playing, Safari often freezes on the first picture. */
  private jump(to: number): void {
    this.pause();
    const last = Number.isFinite(this.video.duration) ? Math.max(0, this.video.duration - 0.1) : to;
    this.jumpedTo = Math.min(Math.max(0, to), last);
    this.jumpedAt = performance.now();
    this.jumping = true;
    this.video.currentTime = this.jumpedTo;
  }
  private tell(what: 'ready' | 'stalled' | 'ended'): void {
    if (this.told === what) return;
    this.told = what;
    this.toldAt = performance.now();
    this.lead.ask({ type: what, step: this.step });
  }

  tick(): void {
    const state = this.lead.state();
    const { video } = this;
    if (!state || performance.now() < this.quietUntil) return;
    if (!this.lead.matches()) { if (!state.moving) this.pause(); return; }
    if (state.step !== this.step) Object.assign(this, { step: state.step, fresh: true, told: null });
    // After a lost connection the room may have forgotten.
    if (this.told === 'ready' && this.lead.seenAs() === 'loading' && performance.now() - this.toldAt > 1500) this.told = null;
    const now = this.lead.now();
    if (video.ended) { if (state.moving && positionAt(state, now) > video.duration - FAR) this.tell('ended'); return; }

    // In the background a phone stops the film. The others go on, and this one catches up later.
    if (document.hidden && video.paused && state.moving) {
      if (this.told === 'ready') { this.told = null; this.lead.ask({ type: 'away' }); }
      return;
    }
    if (!this.loaded) {
      this.loadingSince ||= performance.now();
      if (this.told === 'ready' && state.moving && performance.now() - this.loadingSince > HICCUP) this.tell('stalled');
      return;
    }
    this.loadingSince = 0;
    if (this.jumping) {
      this.jumping = false;
      this.ahead = Math.min(6, Math.max(0.3, ((performance.now() - this.jumpedAt) / 1000) * 1.2));
    }

    const move = steer(state, now, { time: video.currentTime, paused: video.paused, speed: video.playbackRate }, this.fresh, this.ahead);
    if (move.type === 'jump') {
      // One jump at a time. What it could not reach, the next one will.
      if (this.fresh || performance.now() - this.jumpedAt > 1500) this.jump(move.to);
      return;
    }
    if (move.type === 'pause') this.pause();
    if (move.type === 'speed') video.playbackRate = move.speed;
    if (move.type === 'start') {
      clearTimeout(this.starting);
      if (this.blocked) { /* waits for the tap */ } else if (move.inMs < 15) this.play(); else this.starting = setTimeout(() => this.tick(), move.inMs);
    }
    // Where it was just stopped, it may still have to move to the exact place.
    if (move.type === 'pause' && this.fresh) return this.tick();
    this.fresh = false;
    this.tell('ready');
  }

  private byHand(what: 'play' | 'pause'): void {
    const state = this.lead.state();
    const wanted = what === 'pause' ? 'playing' : 'paused';
    if (!state || this.expected !== wanted || this.told !== 'ready' || document.hidden || this.video.ended || this.video.readyState < 2 || !this.lead.matches()) return;
    this.expected = what === 'pause' ? 'paused' : 'playing';
    if (what === 'pause' ? state.playing : !state.playing) { this.quietUntil = performance.now() + ECHO; this.lead.ask({ type: what }); }
  }
  private jumpedByHand(): void {
    const state = this.lead.state();
    const { currentTime } = this.video;
    if (!state || this.told !== 'ready' || this.fresh || !this.lead.matches() || (this.jumpedTo !== null && Math.abs(currentTime - this.jumpedTo) < 1) || Math.abs(currentTime - positionAt(state, this.lead.now())) < FAR + 0.5) return;
    this.seek(currentTime);
  }
}
