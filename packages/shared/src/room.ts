import type { MediaType, ProfileColor, Source } from './index';

/*
 * Watching together. A room knows what is on, where it is and who is there.
 * Everybody's player follows it, and whatever one of them does is asked of the
 * room instead of being done alone.
 */

export interface RoomTitle { type: MediaType; id: number; season: number | null; episode: number | null }

export interface ChosenSource {
  /** The same sealed reference for everybody. Each device exchanges it for its own link. */
  ref: string;
  /** What it is, in a few words. */
  label: string;
  /** Lets any device find a similar one for the next episode. */
  like: Pick<Source, 'addonId' | 'resolution' | 'variant'>;
}
export interface RoomSource extends ChosenSource {
  /** The member whose device chose it. Should it fail there, that device looks for another. */
  by: string;
}

/** "failed" cannot play this source at all. */
export type MemberState = 'ready' | 'loading' | 'failed';

/** One device. The same person can be there twice. */
export interface RoomMember { id: string; profile: string; name: string; color: ProfileColor; picture: string | null; state: MemberState }

export interface RoomState {
  title: RoomTitle;
  /** Null until one was chosen for this title. */
  source: RoomSource | null;
  /** The member whose device looks for a source after a change of title. */
  lead: string;
  /** What was asked for. The film stands still all the same while somebody is loading. */
  playing: boolean;
  /** Whether the film is running. */
  moving: boolean;
  /** Seconds into the film, at the moment `at`. */
  position: number;
  /** On the clock of the server. Lies slightly ahead when the film starts, so that everybody starts at once. */
  at: number;
  rate: number;
  /** Goes up with every jump, source and title. Members report ready for a step. */
  step: number;
  /** Members the others are waiting for. */
  waitingFor: string[];
  members: RoomMember[];
}

export type RoomDeed = 'joined' | 'left' | 'play' | 'pause' | 'seek' | 'rate' | 'source' | 'title' | 'failed';
/** What just happened, for the message on everybody's screen. */
export interface RoomEvent { what: RoomDeed; by: string; name: string }

export type RoomAsk =
  | { type: 'ping'; sent: number }
  | { type: 'ready' | 'stalled' | 'failed' | 'ended'; step: number }
  /** The page is in the background and the film stopped there. Nobody waits for it. */
  | { type: 'away' }
  | { type: 'play' | 'pause' }
  /** Carry on without whoever is loading. */
  | { type: 'go' }
  | { type: 'seek'; position: number }
  | { type: 'rate'; rate: number }
  | { type: 'source'; source: ChosenSource }
  | { type: 'title'; title: RoomTitle };

export type RoomAnswer =
  | { type: 'state'; state: RoomState; event: RoomEvent | null }
  | { type: 'pong'; sent: number; now: number };

export interface NewRoom { title: RoomTitle; source: ChosenSource; member: string; playing: boolean; position: number; rate: number }

/** How many may watch together. */
export const MOST_MEMBERS = 30;

/** Where the film is at a moment on the clock of the server. */
export const positionAt = ({ moving, position, at, rate }: Pick<RoomState, 'moving' | 'position' | 'at' | 'rate'>, now: number): number =>
  (moving ? position + (Math.max(0, now - at) / 1000) * rate : position);
