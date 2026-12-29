import { positionAt, type RoomAsk, type RoomState } from '@sofiflix/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Follower, steer } from '../src/player/follow';
import { namesOf } from '../src/player/together';
import { Clock } from '../src/player/use-room';

const STATE: RoomState = {
  title: { type: 'movie', id: 1, season: null, episode: null }, source: null, lead: 'a', playing: true, moving: true, position: 100, at: 0, rate: 1, step: 1, waitingFor: [], members: [],
};

describe('steering', () => {
  const at = (film: { time: number; paused?: boolean; speed?: number }, room: Partial<RoomState> = {}, now = 10_000, fresh = false) => steer({ ...STATE, ...room }, now, { paused: false, speed: 1, ...film }, fresh, 0.5);
  it('leaves a player alone that is where the room is', () => expect(at({ time: 110.05 })).toEqual({ type: 'none' }));
  it('closes small gaps with a speed nobody hears, and then returns to normal', () => {
    expect(at({ time: 109.5 })).toEqual({ type: 'speed', speed: 1.08 });
    expect(at({ time: 110.2 })).toEqual({ type: 'speed', speed: expect.closeTo(0.96) });
    expect(at({ time: 109.96, speed: 1.08 })).toEqual({ type: 'speed', speed: 1.02 });
    expect(at({ time: 109.99, speed: 1.02 })).toEqual({ type: 'speed', speed: 1 });
  });
  it('jumps over large gaps, a little ahead', () => { expect(at({ time: 90 })).toEqual({ type: 'jump', to: 110.5 }); expect(at({ time: 200, paused: true })).toEqual({ type: 'jump', to: 110.5 }); });
  it('starts everybody at the same moment', () => {
    expect(at({ time: 100, paused: true }, { at: 10_300 })).toEqual({ type: 'start', inMs: 300 });
    expect(at({ time: 110.4, paused: true })).toMatchObject({ type: 'start', inMs: expect.closeTo(400) });
    expect(at({ time: 109, paused: true })).toEqual({ type: 'start', inMs: 0 });
  });
  it('stands still with the room, exactly so after a jump', () => {
    const still = { moving: false };
    expect(at({ time: 100 }, still)).toEqual({ type: 'pause' });
    expect(at({ time: 101, paused: true }, still)).toEqual({ type: 'none' });
    expect(at({ time: 101, paused: true }, still, 10_000, true)).toEqual({ type: 'jump', to: 100 });
  });
});

/** A film that loads for a moment after each jump, and can be refused a start. */
class FakeVideo extends EventTarget {
  paused = true; ended = false; seeking = false; readyState = 4; playbackRate = 1; duration = 6000;
  loads = 300; refuse = false; plays = 0;
  private from = 100; private since = Date.now();
  get currentTime() { return this.paused || this.readyState < 3 ? this.from : this.from + ((Date.now() - this.since) / 1000) * this.playbackRate; }
  set currentTime(to: number) {
    this.from = to; this.since = Date.now(); this.seeking = true; this.readyState = 1;
    this.dispatchEvent(new Event('seeking'));
    setTimeout(() => { this.seeking = false; this.readyState = 4; this.since = Date.now(); this.dispatchEvent(new Event('seeked')); }, this.loads);
  }
  private settle() { this.from = this.currentTime; this.since = Date.now(); }
  play() {
    this.plays += 1;
    if (this.refuse) return Promise.reject(Object.assign(new Error('tap first'), { name: 'NotAllowedError' }));
    if (this.paused) { this.settle(); this.paused = false; this.dispatchEvent(new Event('play')); }
    return Promise.resolve();
  }
  pause() { if (!this.paused) { this.settle(); this.paused = true; this.dispatchEvent(new Event('pause')); } }
  /** The connection of the film dries up. */
  dry() { this.settle(); this.readyState = 2; this.dispatchEvent(new Event('waiting')); }
  flow() { this.since = Date.now(); this.readyState = 4; this.dispatchEvent(new Event('canplay')); }
}

describe('following', () => {
  let page: EventTarget & { hidden: boolean };
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
    page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('document', page);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  function build(first: Partial<RoomState> = {}) {
    const video = new FakeVideo();
    let state: RoomState = { ...STATE, at: Date.now(), ...first };
    const asked: RoomAsk[] = [];
    const seen = { refused: 0, matches: true };
    const follower = new Follower(video as unknown as HTMLVideoElement, { state: () => state, now: () => Date.now(), ask: (ask) => asked.push(ask), matches: () => seen.matches, seenAs: () => null, onBlocked: () => { seen.refused += 1; } });
    const change = (changes: Partial<RoomState>) => { state = { ...state, ...changes }; follower.update(); };
    return { video, follower, asked, seen, change, off: () => Math.abs(video.currentTime - positionAt(state, Date.now())), sent: (type: RoomAsk['type']) => asked.filter((ask) => ask.type === type) };
  }

  it('joins a film that is already running, and gets very close', () => {
    const { video, asked, off } = build({ position: 1000 });
    vi.advanceTimersByTime(5000);
    expect(video.paused).toBe(false);
    expect(off()).toBeLessThan(0.1);
    expect(asked).toEqual([{ type: 'ready', step: 1 }]);
  });

  it('gets there even when every jump takes long to load', () => {
    const { video, off } = build({ position: 1000 });
    video.loads = 3500;
    vi.advanceTimersByTime(20_000);
    expect(off()).toBeLessThan(0.15);
  });

  it('pauses, jumps and starts with the room', () => {
    const { video, asked, change } = build();
    vi.advanceTimersByTime(1000);
    change({ playing: false, moving: false, position: 101 });
    expect(video.paused).toBe(true);
    change({ step: 2, position: 2000, playing: true, moving: false });
    vi.advanceTimersByTime(1000);
    expect(video.currentTime).toBe(2000);
    expect(video.paused).toBe(true);
    expect(asked.at(-1)).toEqual({ type: 'ready', step: 2 });
    change({ moving: true, at: Date.now() + 300 });
    vi.advanceTimersByTime(290);
    expect(video.paused).toBe(true);
    vi.advanceTimersByTime(20);
    expect(video.paused).toBe(false);
  });

  it('says when it has to load, but not for a hiccup', () => {
    const { video, sent } = build();
    vi.advanceTimersByTime(1000);
    video.dry(); vi.advanceTimersByTime(600); video.flow(); vi.advanceTimersByTime(3000);
    expect(sent('stalled')).toHaveLength(0);
    video.dry(); vi.advanceTimersByTime(2000);
    expect(sent('stalled')).toHaveLength(1);
    video.flow(); vi.advanceTimersByTime(500);
    expect(sent('ready')).toHaveLength(2);
  });

  it('shows what was done here at once, and asks the room once', () => {
    const { video, follower, asked, change } = build();
    vi.advanceTimersByTime(1000);
    asked.length = 0;
    follower.toggle();
    expect(video.paused).toBe(true);
    vi.advanceTimersByTime(500);
    expect(asked).toEqual([{ type: 'pause' }]);
    change({ playing: false, moving: false, position: 101 });
    asked.length = 0;
    // Dragging along the line.
    for (const to of [200, 300, 400]) { follower.seek(to); vi.advanceTimersByTime(50); }
    expect(video.currentTime).toBe(400);
    vi.advanceTimersByTime(300);
    expect(asked).toEqual([{ type: 'seek', position: 400 }]);
    change({ step: 2, position: 400 });
    vi.advanceTimersByTime(500);
    expect(asked.slice(1)).toEqual([{ type: 'ready', step: 2 }]);
  });

  it('passes on the keys of a headset, but not its own doing', () => {
    const { video, asked, change } = build();
    vi.advanceTimersByTime(1000);
    change({ playing: false, moving: false, position: 101 });
    change({ playing: true, moving: true, at: Date.now() });
    vi.advanceTimersByTime(500);
    expect(asked).toEqual([{ type: 'ready', step: 1 }]);
    video.pause();
    expect(asked.at(-1)).toEqual({ type: 'pause' });
    change({ playing: false, moving: false });
    void video.play();
    expect(asked.at(-1)).toEqual({ type: 'play' });
    change({ playing: true, moving: true, at: Date.now() });
    vi.advanceTimersByTime(300);
    video.currentTime = 3000;
    vi.advanceTimersByTime(300);
    expect(asked.at(-1)).toEqual({ type: 'seek', position: 3000 });
  });

  it('does not hold up the others from the background', () => {
    const { video, asked } = build();
    vi.advanceTimersByTime(1000);
    page.hidden = true;
    video.pause();
    vi.advanceTimersByTime(1000);
    expect(asked.map(({ type }) => type)).toEqual(['ready', 'away']);
    page.hidden = false;
    vi.advanceTimersByTime(30_000);
    expect(asked.at(-1)).toEqual({ type: 'ready', step: 1 });
    expect(video.paused).toBe(false);
  });

  it('waits for a tap where the browser wants one', () => {
    const { video, follower, seen } = build();
    video.refuse = true;
    return vi.advanceTimersByTimeAsync(2000).then(async () => {
      expect(seen.refused).toBe(1);
      expect(video.plays).toBe(1);
      video.refuse = false;
      follower.begin();
      await vi.advanceTimersByTimeAsync(6000);
      expect(video.paused).toBe(false);
    });
  });

  it('keeps still while another source is on its way, and tells the room about the end once', () => {
    const { video, asked, seen, change } = build();
    vi.advanceTimersByTime(1000);
    seen.matches = false;
    change({ step: 2, moving: false });
    vi.advanceTimersByTime(1000);
    expect(video.paused).toBe(true);
    expect(asked).toHaveLength(1);
    seen.matches = true;
    change({ step: 3, position: 6000, moving: true, at: Date.now() });
    video.ended = true;
    vi.advanceTimersByTime(1000);
    expect(asked.slice(1)).toEqual([{ type: 'ended', step: 3 }]);
  });
});

describe('small things', () => {
  it('trusts the quickest answer about the time', () => {
    vi.useFakeTimers({ now: 50_000 });
    const clock = new Clock();
    clock.hear(1000, 9500, 2000);
    expect(clock.now()).toBe(58_000);
    clock.hear(3000, 11_050, 3100);
    expect(clock.now()).toBe(58_000);
    clock.hear(5000, 99_000, 9000);
    expect(clock.now()).toBe(58_000);
    vi.useRealTimers();
  });
  it('names people the way one says it', () => {
    const [a, b, c] = ['Anna', 'Petr', 'Klára'].map((name) => ({ name, profile: name }));
    expect([[], [a!], [a!, b!, a!], [a!, b!, c!]].map(namesOf)).toEqual(['', 'Anna', 'Anna and Petr', 'Anna, Petr and Klára']);
  });
});
