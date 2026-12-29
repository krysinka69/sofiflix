import { MOST_MEMBERS, positionAt, type NewRoom, type RoomAnswer, type RoomAsk, type RoomState } from '@sofiflix/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keeper, type Ground } from '../src/rooms/keeper';
import { EXCUSED, LEAD, PATIENCE, type Room } from '../src/rooms/room';

/* A room with everything around it simulated: connections, storage and the alarm. */
const REF = 'r'.repeat(40);
const like = { addonId: 'one', resolution: 1080, variant: 'original' } as const;
const FILM: NewRoom = { title: { type: 'movie', id: 7, season: null, episode: null }, source: { ref: REF, label: '1080p', like }, member: 'member-anna', playing: false, position: 100, rate: 1 };

class Socket {
  readyState = 1;
  heard: RoomAnswer[] = [];
  closed: number | null = null;
  private attachment: string | undefined;
  serializeAttachment(value: unknown) { this.attachment = JSON.stringify(value); }
  deserializeAttachment() { return this.attachment === undefined ? null : JSON.parse(this.attachment) as unknown; }
  send(text: string) { this.heard.push(JSON.parse(text) as RoomAnswer); }
  close(code: number) { this.closed = code; this.readyState = 3; }
}

function build() {
  const sockets: Socket[] = [];
  const kept: { room?: string; alarm: number | null } = { alarm: null };
  const ground: Ground = {
    // In no order one could rely on.
    sockets: () => [...sockets].reverse() as unknown as WebSocket[],
    read: async () => (kept.room ? JSON.parse(kept.room) as Room : undefined), write: async (room) => { kept.room = JSON.stringify(room); }, clear: async () => { delete kept.room; }, wake: async (at) => { kept.alarm = at; },
  };
  let keeper = new Keeper(ground);
  const enter = async (id: string) => {
    vi.setSystemTime(Date.now() + 1);
    const socket = new Socket();
    sockets.push(socket);
    const inside = await keeper.enter(socket as unknown as WebSocket, id, { profile: id, name: id.replace('member-', ''), color: 'sea', picture: null });
    const state = () => (socket.heard.filter((answer) => answer.type === 'state').at(-1) as { state: RoomState }).state;
    return {
      socket, inside, state, event: () => (socket.heard.filter((answer) => answer.type === 'state').at(-1) as { event: { what: string; name: string } | null }).event,
      ask: (ask: RoomAsk) => keeper.hear(socket as unknown as WebSocket, JSON.stringify(ask)), raw: (text: string) => keeper.hear(socket as unknown as WebSocket, text),
      ready: () => keeper.hear(socket as unknown as WebSocket, JSON.stringify({ type: 'ready', step: state().step })),
      part: () => { socket.readyState = 3; sockets.splice(sockets.indexOf(socket), 1); return keeper.part(socket as unknown as WebSocket); },
      at: () => positionAt(state(), Date.now()),
    };
  };
  return {
    enter, kept, open: (changes: Partial<NewRoom> = {}) => keeper.open({ ...FILM, ...changes }), look: () => keeper.look(),
    /** Cloudflare puts rooms to sleep between messages. Only storage and the connections survive. */
    sleep: () => { keeper = new Keeper(ground); },
    ring: async () => { vi.setSystemTime(kept.alarm!); await keeper.ring(); },
  };
}
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);

describe('a room', () => {
  beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 }); });
  afterEach(() => { vi.useRealTimers(); });

  it('starts, pauses and jumps for everybody at once', async () => {
    const room = build();
    await room.open();
    const [anna, petr] = [await room.enter('member-anna'), await room.enter('member-petr')];
    expect(anna.event()).toMatchObject({ what: 'joined', name: 'petr' });
    await anna.ready(); await petr.ready();
    expect(petr.state()).toMatchObject({ playing: false, moving: false, position: 100 });

    await petr.ask({ type: 'play' });
    expect(anna.event()).toMatchObject({ what: 'play', name: 'petr' });
    expect(anna.state()).toMatchObject({ playing: true, moving: true, position: 100, at: Date.now() + LEAD });
    pass(LEAD + 10_000);
    expect(anna.at()).toBeCloseTo(110);
    room.sleep();

    await anna.ask({ type: 'pause' });
    expect(petr.state()).toMatchObject({ playing: false, moving: false });
    expect(petr.state().position).toBeCloseTo(110);

    await anna.ask({ type: 'play' });
    await anna.ask({ type: 'seek', position: 500 });
    expect(petr.state()).toMatchObject({ moving: false, playing: true, position: 500, waitingFor: ['member-anna', 'member-petr'] });
    await anna.ready();
    expect(petr.state()).toMatchObject({ moving: false, waitingFor: ['member-petr'] });
    await petr.ready();
    expect(petr.state()).toMatchObject({ moving: true, position: 500, waitingFor: [] });
  });

  it('changes the speed without losing its place', async () => {
    const room = build();
    await room.open({ playing: true });
    const anna = await room.enter('member-anna');
    await anna.ready();
    pass(10_000);
    await anna.ask({ type: 'rate', rate: 2 });
    pass(10_000);
    expect(anna.at()).toBeCloseTo(130);
  });

  it('does not stop for newcomers, but waits for whoever was already watching', async () => {
    const room = build();
    await room.open({ playing: true });
    const anna = await room.enter('member-anna');
    await anna.ready();
    pass(5000);
    const petr = await room.enter('member-petr');
    expect(anna.state()).toMatchObject({ moving: true, waitingFor: [] });
    expect(anna.state().members.map(({ state }) => state)).toEqual(['ready', 'loading']);
    await petr.ready();
    pass(5000);
    await petr.ask({ type: 'stalled', step: 0 });
    expect(anna.state()).toMatchObject({ moving: false, playing: true, waitingFor: ['member-petr'] });
    expect(anna.state().position).toBeCloseTo(110);
    pass(3000);
    await petr.ready();
    expect(anna.state()).toMatchObject({ moving: true });
    expect(anna.state().position).toBeCloseTo(110);
  });

  it('gives up waiting after a while, and does not stop again for the same one right after', async () => {
    const room = build();
    await room.open({ playing: true });
    const [anna, petr] = [await room.enter('member-anna'), await room.enter('member-petr')];
    await anna.ready(); await petr.ready();
    await petr.ask({ type: 'stalled', step: 0 });
    expect(room.kept.alarm).toBe(Date.now() + PATIENCE);
    room.sleep();
    await room.ring();
    expect(anna.state()).toMatchObject({ moving: true, waitingFor: [] });
    await petr.ready();
    await petr.ask({ type: 'stalled', step: 0 });
    expect(anna.state().moving).toBe(true);
    pass(EXCUSED + 1);
    await petr.ready();
    await petr.ask({ type: 'stalled', step: 0 });
    expect(anna.state().moving).toBe(false);
    // Nobody has to sit through it.
    await anna.ask({ type: 'go' });
    expect(anna.state().moving).toBe(true);
  });

  it('ignores reports about a place that everybody has left', async () => {
    const room = build();
    await room.open({ playing: true });
    const anna = await room.enter('member-anna');
    await anna.ready();
    await anna.ask({ type: 'seek', position: 9 });
    await anna.ask({ type: 'ready', step: 0 });
    expect(anna.state().moving).toBe(false);
    const before = anna.socket.heard.length;
    await anna.ask({ type: 'ended', step: 0 });
    expect(anna.socket.heard).toHaveLength(before);
  });

  it('moves to another episode together, once somebody has found a source', async () => {
    const room = build();
    await room.open({ title: { type: 'tv', id: 7, season: 1, episode: 1 }, playing: true });
    const [anna, petr] = [await room.enter('member-anna'), await room.enter('member-petr')];
    await anna.ready(); await petr.ready();
    const title = { type: 'tv', id: 7, season: 1, episode: 2 } as const;
    await petr.ask({ type: 'title', title });
    // Two people press the button at the same moment.
    await anna.ask({ type: 'title', title });
    expect(anna.state()).toMatchObject({ title, source: null, lead: 'member-petr', step: 1, position: 0, moving: false, playing: true });
    await anna.ready();
    expect(anna.state().moving).toBe(false);
    await petr.part();
    expect(anna.state().lead).toBe('member-anna');
    await anna.ask({ type: 'source', source: { ref: 's'.repeat(40), label: '720p', like } });
    expect(anna.state()).toMatchObject({ source: { label: '720p', by: 'member-anna' }, step: 2 });
    await anna.ready();
    expect(anna.state()).toMatchObject({ moving: true, position: 0 });
  });

  it('keeps going for the others when one device cannot play the source', async () => {
    const room = build();
    await room.open({ playing: true });
    const [anna, petr] = [await room.enter('member-anna'), await room.enter('member-petr')];
    await anna.ready();
    await petr.ask({ type: 'failed', step: 0 });
    expect(anna.event()).toMatchObject({ what: 'failed', name: 'petr' });
    expect(anna.state()).toMatchObject({ moving: true, waitingFor: [] });
    expect(anna.state().members[1]!.state).toBe('failed');
    pass(20_000);
    await petr.ask({ type: 'source', source: { ref: 's'.repeat(40), label: '720p', like } });
    expect(anna.state().position).toBeCloseTo(120, 0);
    expect(anna.state().members.map(({ state }) => state)).toEqual(['loading', 'loading']);
  });

  it('keeps a place through a lost connection', async () => {
    const room = build();
    await room.open({ playing: true });
    const [anna, petr] = [await room.enter('member-anna'), await room.enter('member-petr')];
    await anna.ready(); await petr.ready();
    const heard = anna.socket.heard.length;
    const again = await room.enter('member-petr');
    expect(petr.socket.closed).toBe(1000);
    // The old connection only now notices that it is gone.
    await petr.part();
    expect(again.state().members).toHaveLength(2);
    expect(again.state()).toMatchObject({ moving: true });
    expect(anna.socket.heard.slice(heard).every((answer) => answer.type === 'state' && answer.event === null)).toBe(true);
  });

  it('stops when the last one leaves, stays open for a while, and then goes', async () => {
    const room = build();
    await room.open({ playing: true });
    const anna = await room.enter('member-anna');
    await anna.ready();
    pass(60_000);
    await anna.part();
    pass(3_600_000);
    expect(await room.look()).toMatchObject({ playing: false, members: [] });
    expect((await room.look())!.position).toBeCloseTo(160);
    const back = await room.enter('member-anna');
    expect(back.inside).toBe(true);
    await back.part();
    room.sleep();
    await room.ring();
    expect(room.kept.room).toBeUndefined();
    expect(await room.look()).toBeNull();
    expect((await room.enter('member-petr')).inside).toBe(false);
  });

  it('answers with the time, and shrugs at nonsense and floods', async () => {
    const room = build();
    await room.open();
    const anna = await room.enter('member-anna');
    const count = () => anna.socket.heard.length;
    await anna.ask({ type: 'ping', sent: 5 });
    expect(anna.socket.heard.at(-1)).toEqual({ type: 'pong', sent: 5, now: Date.now() });
    const before = count();
    for (const text of ['', '{', '[]', '{"type":"seek"}', '{"type":"seek","position":-1}', '{"type":"rate","rate":99}', '{"type":"source","source":{"ref":"https://example.org/film.mp4"}}', '{"type":"title","title":{"type":"movie","id":"x"}}', `{"type":"play","x":"${'x'.repeat(30_000)}"}`]) await anna.raw(text);
    expect(count()).toBe(before);
    for (let i = 0; i < 100; i++) await anna.ask({ type: 'seek', position: i });
    expect(anna.socket.closed).toBe(1008);
  });

  it('has room for a limited number', async () => {
    const room = build();
    await room.open();
    for (let i = 0; i < MOST_MEMBERS; i++) expect((await room.enter(`member-${i}`)).inside).toBe(true);
    expect((await room.enter('member-late')).inside).toBe(false);
  });
});
