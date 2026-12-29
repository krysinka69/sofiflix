import { positionAt, type RoomAsk, type RoomDeed, type RoomMember, type RoomState } from '@sofiflix/shared';

/*
 * The rules of a room, without anything of the network or storage. Times are
 * milliseconds on the server's clock.
 */

/** A shared start lies this far ahead, so that the message reaches everybody first. */
export const LEAD = 300;
/** How long the others wait for somebody who is loading. */
export const PATIENCE = 25_000;
/** Whoever was left behind is not waited for again for a while. A weak connection would stop the film over and over. */
export const EXCUSED = 60_000;

/** What is kept of a room. */
export type Room = Omit<RoomState, 'waitingFor' | 'members'> & {
  /** When the others stop waiting. */
  waitUntil: number | null;
  /** Since when nobody has been there. */
  emptySince: number | null;
};

/** What is kept of each connection. */
export interface Seat {
  id: string;
  /** When they came. Connections are not listed in any order. */
  came: number;
  person: Pick<RoomMember, 'profile' | 'name' | 'color' | 'picture'>;
  /** The last step this device was ready for, or -1. */
  step: number;
  /** Set once it has caught up. Newcomers are not waited for: the film goes on and they join it. */
  joined: boolean;
  failed: boolean;
  /** Not waited for until it is ready after this moment. */
  excusedUntil: number;
}

export const newSeat = (id: string, person: Seat['person'], came: number): Seat => ({ id, came, person, step: -1, joined: false, failed: false, excusedUntil: 0 });

const waitedFor = (room: Room, seats: Seat[]) => (room.source ? seats.filter((seat) => seat.joined && !seat.failed && !seat.excusedUntil && seat.step !== room.step) : []);

export function describe(room: Room, seats: Seat[]): RoomState {
  const { waitUntil: _until, emptySince: _since, ...rest } = room;
  return {
    ...rest,
    waitingFor: room.playing ? waitedFor(room, seats).map(({ id }) => id) : [],
    members: seats.map(({ id, person, step, failed }) => ({ id, ...person, state: failed ? 'failed' : step === room.step ? 'ready' : 'loading' })),
  };
}

const freeze = (room: Room, now: number) => { room.position = positionAt(room, now); room.at = now; room.moving = false; };
/** Everybody has to load again before the film goes on. */
const nextStep = (room: Room, position: number, now: number) => Object.assign(room, { position, at: now, moving: false, step: room.step + 1, waitUntil: null });

/** Starts or stops the film, depending on who is ready. */
export function settle(room: Room, seats: Seat[], now: number): void {
  const waiting = waitedFor(room, seats);
  const run = room.playing && !!room.source && !waiting.length && seats.some(({ step }) => step === room.step);
  if (room.moving && !run) freeze(room, now);
  else if (!room.moving && run) Object.assign(room, { moving: true, at: now + (seats.length > 1 ? LEAD : 0) });
  room.waitUntil = room.playing && waiting.length ? room.waitUntil ?? now + PATIENCE : null;
}

function excuse(room: Room, seats: Seat[], now: number) {
  for (const seat of waitedFor(room, seats)) seat.excusedUntil = now + EXCUSED;
  room.waitUntil = null;
}
/** The others have waited long enough. */
export function stopWaiting(room: Room, seats: Seat[], now: number): void {
  excuse(room, seats, now);
  settle(room, seats, now);
}

export function join(room: Room, seats: Seat[], now: number): void {
  room.emptySince = null;
  settle(room, seats, now);
}

/** `seats` no longer has the one who left. */
export function leave(room: Room, seats: Seat[], id: string, now: number): void {
  if (!seats.length) {
    freeze(room, now);
    room.playing = false;
    room.emptySince = now;
  }
  if (room.lead === id && seats[0]) room.lead = seats[0].id;
  settle(room, seats, now);
}

/** Does what a member asks. Answers with what to tell the others, null for nothing, and undefined when nothing changed. */
export function obey(room: Room, seats: Seat[], seat: Seat, ask: Exclude<RoomAsk, { type: 'ping' }>, now: number): RoomDeed | null | undefined {
  const deed = act(room, seats, seat, ask, now);
  if (deed !== undefined) settle(room, seats, now);
  return deed;
}

function act(room: Room, seats: Seat[], seat: Seat, ask: Exclude<RoomAsk, { type: 'ping' }>, now: number): RoomDeed | null | undefined {
  // Reports about an earlier step say nothing about this one.
  if ('step' in ask && ask.step !== room.step) return undefined;
  switch (ask.type) {
    case 'ready':
      if (seat.excusedUntil <= now) seat.excusedUntil = 0;
      if (seat.step === room.step && !seat.failed) return undefined;
      Object.assign(seat, { step: room.step, joined: true, failed: false });
      return null;
    case 'stalled':
      if (seat.step === -1) return undefined;
      seat.step = -1;
      return null;
    case 'away':
      if (!seat.joined && seat.step === -1) return undefined;
      Object.assign(seat, { joined: false, step: -1 });
      return null;
    case 'failed':
      if (seat.failed) return undefined;
      Object.assign(seat, { failed: true, step: -1 });
      return 'failed';
    case 'ended':
      if (!room.playing) return undefined;
      freeze(room, now);
      room.playing = false;
      return null;
    case 'play':
      if (room.playing) return undefined;
      room.playing = true;
      return 'play';
    case 'pause':
      if (!room.playing) return undefined;
      freeze(room, now);
      room.playing = false;
      return 'pause';
    case 'go':
      excuse(room, seats, now);
      return null;
    case 'seek':
      nextStep(room, ask.position, now);
      return 'seek';
    case 'rate': {
      if (room.rate === ask.rate) return undefined;
      const { moving, at } = room;
      freeze(room, now);
      Object.assign(room, { rate: ask.rate, moving, at: Math.max(at, now) });
      return 'rate';
    }
    case 'source': {
      const first = !room.source;
      if (room.source?.ref === ask.source.ref) return undefined;
      nextStep(room, positionAt(room, now), now);
      room.source = { ...ask.source, by: seat.id };
      for (const other of seats) other.failed = false;
      return first ? null : 'source';
    }
    case 'title': {
      const { type, id, season, episode } = room.title;
      if (type === ask.title.type && id === ask.title.id && season === ask.title.season && episode === ask.title.episode) return undefined;
      nextStep(room, 0, now);
      Object.assign(room, { title: ask.title, source: null, lead: seat.id, playing: true });
      for (const other of seats) other.failed = false;
      return 'title';
    }
  }
}
