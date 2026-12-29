import { MOST_MEMBERS, type NewRoom, type RoomState } from '@sofiflix/shared';
import { DurableObject } from 'cloudflare:workers';
import type { Env } from '../env';
import { Keeper } from './keeper';
import type { Room, Seat } from './room';

/** One room of people watching together. It sleeps between messages, with the connections staying open. */
export class WatchRoom extends DurableObject<Env> {
  private readonly keeper = new Keeper({
    sockets: () => this.ctx.getWebSockets(),
    read: () => this.ctx.storage.get<Room>('room'),
    write: (room) => this.ctx.storage.put('room', room),
    clear: () => this.ctx.storage.deleteAll(),
    wake: (at) => (at === null ? this.ctx.storage.deleteAlarm() : this.ctx.storage.setAlarm(at)),
  });

  // Methods, not fields: only those can be called from the worker.
  open(room: NewRoom): Promise<void> { return this.keeper.open(room); }
  look(): Promise<RoomState | null> { return this.keeper.look(); }

  /** Only the worker can reach this, and it has checked who is asking. */
  override async fetch(request: Request): Promise<Response> {
    const { id, person } = JSON.parse(decodeURIComponent(request.headers.get('x-seat')!)) as Pick<Seat, 'id' | 'person'>;
    // Ordinary answers, because a line that closes at once may never say why.
    const now = await this.keeper.look();
    if (!now) return new Response(null, { status: 404 });
    if (now.members.length >= MOST_MEMBERS && !now.members.some((member) => member.id === id)) return new Response(null, { status: 409 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    if (!await this.keeper.enter(server, id, person)) server.close(4404, 'no space');
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> { return this.keeper.hear(socket, message); }
  override async webSocketClose(socket: WebSocket): Promise<void> {
    await this.keeper.part(socket);
    // The browser considers itself connected until it is answered.
    try { socket.close(1000); } catch { /* answered already */ }
  }
  override webSocketError(socket: WebSocket): Promise<void> { return this.keeper.part(socket); }
  override alarm(): Promise<void> { return this.keeper.ring(); }
}
