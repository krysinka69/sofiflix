import { MOST_MEMBERS, type RoomAnswer, type RoomAsk, type RoomEvent, type RoomState } from '@sofiflix/shared';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useProfile } from '@/lib/queries';

/** This page, for as long as it is open. It keeps its place in the room when the connection is lost for a moment. */
export const MEMBER = crypto.randomUUID();
export const roomLink = (code: string) => `${window.location.origin}/together/${code}`;

export interface RoomHandle {
  code: string;
  /** Null until the room has answered. */
  state: RoomState | null;
  /** False while the connection is being made again. */
  online: boolean;
  /** Always the newest, for whatever runs outside of rendering. */
  latest: () => RoomState | null;
  now: () => number;
  ask: (ask: RoomAsk) => void;
}

/** Finds out how far the server's clock is from this one. The quickest answer is the most exact. */
export class Clock {
  private offset = 0;
  private best = Infinity;
  hear(sent: number, theirs: number, now: number): void {
    const took = now - sent;
    // Clocks drift apart over an evening, so an old answer slowly loses its lead.
    if (took < 0 || took > this.best * 1.05 + 5) { this.best += 5; return; }
    this.best = took;
    this.offset = theirs - (sent + took / 2);
  }
  now(): number { return Date.now() + this.offset; }
}

const SILENCE = 45_000;

/** A live connection to a room. Null without a code. */
export function useRoom(code: string | null, { onEvent, onGone }: { onEvent: (event: RoomEvent) => void; onGone: (why: 'closed' | 'full') => void }): RoomHandle | null {
  const { me } = useProfile();
  const profile = me?.id;
  const [state, setState] = useState<RoomState | null>(null);
  const [online, setOnline] = useState(false);
  const newest = useRef<RoomState | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const clock = useRef(new Clock());
  const report = useRef({ onEvent, onGone });
  useEffect(() => { report.current = { onEvent, onGone }; });

  useEffect(() => {
    if (!code || !profile) return;
    let over = false;
    let tries = 0;
    let heard = Date.now();
    let again: ReturnType<typeof setTimeout> | undefined;
    const show = (next: RoomState | null) => { newest.current = next; setState(next); };
    const ping = () => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'ping', sent: Date.now() } satisfies RoomAsk)); };
    const quit = (why: 'closed' | 'full') => { over = true; report.current.onGone(why); };

    const connect = () => {
      const address = new URL(`/api/rooms/${code}/live?${new URLSearchParams({ member: MEMBER, profile })}`, window.location.href);
      address.protocol = address.protocol.replace('http', 'ws');
      const mine = new WebSocket(address);
      socket.current = mine;
      heard = Date.now();
      let opened = false;
      mine.onopen = () => { opened = true; for (const wait of [0, 150, 400, 900, 1800]) setTimeout(ping, wait); };
      mine.onmessage = ({ data }) => {
        if (socket.current !== mine) return;
        heard = Date.now();
        const answer = JSON.parse(data as string) as RoomAnswer;
        if (answer.type === 'pong') return clock.current.hear(answer.sent, answer.now, Date.now());
        tries = 0;
        setOnline(true);
        show(answer.state);
        if (answer.event && answer.event.by !== MEMBER) report.current.onEvent(answer.event);
      };
      mine.onclose = (event) => {
        if (over || socket.current !== mine) return;
        socket.current = null;
        setOnline(false);
        if (event.code === 4404) return quit('closed');
        void retry(opened);
      };
    };
    /** Browsers do not say why a connection was refused, so an ordinary request finds out. */
    const retry = async (opened: boolean) => {
      if (!opened) {
        try {
          const { members } = await api<RoomState>(`/rooms/${code}`);
          if (!over && members.length >= MOST_MEMBERS && !members.some(({ id }) => id === MEMBER)) return quit('full');
        } catch (error) {
          if (over) return;
          if (error instanceof ApiError && [401, 404].includes(error.status)) return quit('closed');
        }
      }
      if (over || socket.current) return;
      tries += 1;
      again = setTimeout(connect, Math.min(10_000, 400 * 2 ** tries));
    };
    /** A dead connection can take minutes to say so. */
    const renew = () => {
      const old = socket.current;
      socket.current = null;
      old?.close();
      clearTimeout(again);
      setOnline(false);
      connect();
    };
    const check = setInterval(() => {
      if (!socket.current) return;
      if (Date.now() - heard > SILENCE || socket.current.readyState > WebSocket.OPEN) renew(); else ping();
    }, 15_000);
    /** A phone that was locked, or changed from one network to another, finds out at once. */
    let probe: ReturnType<typeof setTimeout> | undefined;
    const back = () => {
      if (document.hidden || over) return;
      if (socket.current?.readyState !== WebSocket.OPEN) { if (!socket.current || socket.current.readyState > WebSocket.OPEN) renew(); return; }
      const asked = Date.now();
      ping();
      clearTimeout(probe);
      probe = setTimeout(() => { if (!over && socket.current && heard < asked) renew(); }, 3000);
    };
    document.addEventListener('visibilitychange', back);
    window.addEventListener('online', back);
    connect();
    return () => {
      over = true;
      clearInterval(check);
      clearTimeout(again);
      clearTimeout(probe);
      document.removeEventListener('visibilitychange', back);
      window.removeEventListener('online', back);
      const last = socket.current;
      socket.current = null;
      last?.close(1000);
      show(null);
      setOnline(false);
    };
  }, [code, profile]);

  return useMemo(() => (code ? {
    code, state, online, latest: () => newest.current, now: () => clock.current.now(),
    ask: (ask) => { if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify(ask)); },
  } : null), [code, state, online]);
}
