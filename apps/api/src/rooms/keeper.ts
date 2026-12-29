import { MOST_MEMBERS, type NewRoom, type RoomAnswer, type RoomDeed, type RoomState } from '@sofiflix/shared';
import { z } from 'zod';
import { titleSchema } from '../engine/request';
import { sourceRef } from '../resolution/refs';
import { describe, join, leave, newSeat, obey, settle, stopWaiting, type Room, type Seat } from './room';

/** An empty room can be entered again for as long as its source can be opened. */
const KEEP = 12 * 3600_000;
/** More than anybody does by hand, and than a player reports. */
const ASKS = { count: 80, during: 10_000 };

const seconds = z.number().min(0).max(360_000);
const step = z.number().int().min(0);
export const roomTitle = titleSchema.transform(({ type, id, season, episode }) => ({ type, id, season: type === 'tv' ? season ?? null : null, episode: type === 'tv' ? episode ?? null : null }));
export const roomRate = z.number().min(0.25).max(4);
export const chosenSource = z.object({
  ref: sourceRef, label: z.string().max(120), like: z.object({ addonId: z.string().max(200), resolution: z.number().nullable(), variant: z.enum(['web', 'original']) }),
});
export { seconds as roomSeconds };

const asks = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), sent: z.number() }),
  z.object({ type: z.enum(['ready', 'stalled', 'failed', 'ended']), step }),
  z.object({ type: z.enum(['away', 'play', 'pause', 'go']) }),
  z.object({ type: z.literal('seek'), position: seconds }),
  z.object({ type: z.literal('rate'), rate: roomRate }),
  z.object({ type: z.literal('source'), source: chosenSource }),
  z.object({ type: z.literal('title'), title: roomTitle }),
]);

/** The parts of a Durable Object that a room uses. */
export interface Ground {
  sockets: () => WebSocket[];
  read: () => Promise<Room | undefined>;
  write: (room: Room) => Promise<void>;
  clear: () => Promise<void>;
  /** Null takes the alarm back. */
  wake: (at: number | null) => Promise<void>;
}

const OPEN = 1;

/**
 * Looks after one room. Between messages the server may forget everything here,
 * so the room is stored, and each connection carries its own seat.
 */
export class Keeper {
  private room: Room | undefined;
  private alarmAt: number | null | undefined;
  private readonly recent = new WeakMap<WebSocket, { since: number; count: number }>();

  constructor(private readonly ground: Ground) {}

  private async load(): Promise<Room | undefined> { return (this.room ??= await this.ground.read()); }
  /** Everybody but `gone`, in the order they came. */
  private present(gone?: WebSocket): { socket: WebSocket; seat: Seat }[] {
    return this.ground.sockets().filter((socket) => socket !== gone && socket.readyState === OPEN).map((socket) => ({ socket, seat: socket.deserializeAttachment() as Seat })).filter(({ seat }) => seat)
      .sort((a, b) => a.seat.came - b.seat.came);
  }

  async open({ title, source, member, playing, position, rate }: NewRoom): Promise<void> {
    const now = Date.now();
    this.room = { title, source: { ...source, by: member }, lead: member, playing, moving: false, position, at: now, rate, step: 0, waitUntil: null, emptySince: now };
    await this.save([]);
  }

  async look(): Promise<RoomState | null> {
    const room = await this.load();
    return room ? describe(room, this.present().map(({ seat }) => seat)) : null;
  }

  /** `socket` was accepted already. Says whether there is such a room, and space in it. */
  async enter(socket: WebSocket, id: string, person: Seat['person']): Promise<boolean> {
    const room = await this.load();
    const others = this.present(socket);
    if (!room || others.length >= MOST_MEMBERS) return false;
    // The same page again, after its connection was lost. The old one may not have noticed yet.
    const before = others.filter(({ seat }) => seat.id === id);
    socket.serializeAttachment(before[0] ? { ...before[0].seat, person } : newSeat(id, person, Date.now()));
    for (const old of before) { old.socket.serializeAttachment(null); close(old.socket, 1000, 'replaced'); }
    const seats = this.present();
    join(room, seats.map(({ seat }) => seat), Date.now());
    await this.settled(seats, before.length ? null : { what: 'joined', seat: seats.find(({ seat }) => seat.id === id)!.seat });
    return true;
  }

  async hear(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const now = Date.now();
    const recent = this.recent.get(socket);
    if (!recent || now - recent.since > ASKS.during) this.recent.set(socket, { since: now, count: 1 });
    else if ((recent.count += 1) > ASKS.count) return close(socket, 1008, 'too many messages');

    const ask = typeof message === 'string' && message.length < 20_000 ? asks.safeParse(parse(message)).data : undefined;
    if (!ask) return;
    if (ask.type === 'ping') return say(socket, JSON.stringify({ type: 'pong', sent: ask.sent, now } satisfies RoomAnswer));
    const room = await this.load();
    const present = this.present();
    const mine = present.find((one) => one.socket === socket);
    if (!room || !mine) return;
    const what = obey(room, present.map(({ seat }) => seat), mine.seat, ask, now);
    if (what !== undefined) await this.settled(present, what && { what, seat: mine.seat });
  }

  async part(socket: WebSocket): Promise<void> {
    const seat = socket.deserializeAttachment() as Seat | null;
    const room = await this.load();
    // Without a seat, somebody else has taken it over.
    if (!seat || !room) return;
    socket.serializeAttachment(null);
    const rest = this.present(socket);
    leave(room, rest.map((one) => one.seat), seat.id, Date.now());
    await this.settled(rest, { what: 'left', seat });
  }

  async ring(): Promise<void> {
    this.alarmAt = null;
    const room = await this.load();
    if (!room) return;
    const now = Date.now();
    const present = this.present();
    if (room.emptySince !== null && !present.length && now >= room.emptySince + KEEP) {
      this.room = undefined;
      return this.ground.clear();
    }
    const seats = present.map(({ seat }) => seat);
    if (room.waitUntil !== null && now >= room.waitUntil) stopWaiting(room, seats, now); else settle(room, seats, now);
    await this.settled(present, null);
  }

  /** Remembers how things stand now and tells everybody. */
  private async settled(present: { socket: WebSocket; seat: Seat }[], news: { what: RoomDeed; seat: Seat } | null): Promise<void> {
    for (const { socket, seat } of present) socket.serializeAttachment(seat);
    const seats = present.map(({ seat }) => seat);
    const answer = JSON.stringify({ type: 'state', state: describe(this.room!, seats), event: news && { what: news.what, by: news.seat.id, name: news.seat.person.name } } satisfies RoomAnswer);
    for (const { socket } of present) say(socket, answer);
    await this.save(seats);
  }

  private async save(seats: Seat[]): Promise<void> {
    const room = this.room!;
    await this.ground.write(room);
    const next = seats.length ? room.waitUntil : room.emptySince! + KEEP;
    if (next === this.alarmAt) return;
    this.alarmAt = next;
    await this.ground.wake(next);
  }
}

function parse(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}
/** Either side may be gone already. */
const say = (socket: WebSocket, text: string) => { try { socket.send(text); } catch { /* its close follows */ } };
const close = (socket: WebSocket, code: number, reason: string) => { try { socket.close(code, reason); } catch { /* closed before */ } };
