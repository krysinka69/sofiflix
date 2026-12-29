import type { MemberState, RoomEvent, RoomMember, RoomState } from '@sofiflix/shared';
import { Check, Copy, Share, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Avatar } from '@/components/avatar';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { toast } from '@/lib/toast';
import { cn, formatClock } from '@/lib/utils';
import { MEMBER, roomLink, type RoomHandle } from './use-room';

/** "Anna", "Anna and Petr", "Anna, Petr and Klára". Somebody with two devices is named once. */
export function namesOf(members: Pick<RoomMember, 'name' | 'profile'>[]): string {
  const names = members.filter(({ profile }, index) => members.findIndex((other) => other.profile === profile) === index).map(({ name }) => name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] ?? '';
}
export const othersIn = (state: RoomState | null) => state?.members.filter(({ id }) => id !== MEMBER) ?? [];

/** Says what somebody else just did. */
export function announce({ what, name }: RoomEvent, state: RoomState): void {
  const say = (text: string, detail?: string) => toast(text, { key: 'room', duration: detail ? 6000 : 2500, detail });
  switch (what) {
    case 'joined': return say(`${name} joined`);
    case 'left': return say(`${name} left`);
    case 'play': return say(`${name} pressed play`);
    case 'pause': return say(`${name} paused`);
    case 'seek': return say(`${name} skipped to ${formatClock(state.position)}`);
    case 'rate': return say(`${name} set the speed to ${state.rate === 1 ? 'normal' : `${state.rate}×`}`);
    case 'source': return say(`${name} switched the source`, state.source?.label);
    case 'title': return say(`${name} picked another episode`);
    case 'failed': return say(`${name} cannot play this source`, 'Choose another one for everybody, or carry on without them.');
  }
}

const STATES: Record<MemberState, string> = { ready: 'Watching', loading: 'Loading', failed: 'Cannot play this source' };

export function ShareLink({ code }: { code: string }) {
  const link = roomLink(code);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true), () => toast.error('Copy the link from the field instead.'));
  return (
    <div>
      <Input readOnly value={link} aria-label="Link to this room" onFocus={(event) => event.target.select()} className="text-soft" />
      <div className="mt-2.5 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void copy()}>{copied ? <Check /> : <Copy />}{copied ? 'Copied' : 'Copy link'}</Button>
        {!!navigator.share && <Button onClick={() => void navigator.share({ title: 'Watch together on Sofiflix', url: link }).catch(() => {})}><Share />Send</Button>}
      </div>
    </div>
  );
}

export function TogetherPanel({ room, starting, onStart, onLeave }: { room: RoomHandle | null; starting: boolean; onStart: () => void; onLeave: () => void }) {
  if (!room) {
    return (
      <>
        <p className="leading-relaxed text-soft">Send a link, and the film plays, pauses and skips for everybody at the same moment.</p>
        <Button variant="primary" className="mt-5" onClick={onStart} disabled={starting}>{starting ? 'Creating' : 'Create a link'}</Button>
      </>
    );
  }
  const alone = !othersIn(room.state).length;
  return (
    <>
      <ShareLink code={room.code} />
      <p className="mt-4 text-[15px] leading-relaxed text-soft">Whoever opens it needs the password for this site. {alone ? 'Press play once everybody is here.' : 'Anybody can play, pause and skip.'}</p>
      <h3 className="mt-8 mb-1 text-sm text-faint">Watching together</h3>
      <ul className="border-b border-line">
        {room.state?.members.map((member) => (
          <li key={member.id} className="flex items-center gap-3 border-t border-line py-2.5">
            <Avatar profile={member} small />
            <span className="min-w-0 grow truncate font-medium">{member.name}{member.id === MEMBER && <span className="font-normal text-faint"> (you)</span>}</span>
            <span className={cn('text-sm', member.state === 'failed' ? 'text-warn' : 'text-faint')}>{STATES[member.state]}</span>
          </li>
        ))}
      </ul>
      <Button className="mt-6" onClick={onLeave}>Leave</Button>
    </>
  );
}

/** Opens the panel, and shows who is there. */
export function TogetherButton({ room, pressed, onClick }: { room: RoomHandle | null; pressed: boolean; onClick: () => void }) {
  const members = room?.state?.members ?? [];
  const people = members.filter(({ profile }, index) => members.findIndex((other) => other.profile === profile) === index);
  return (
    <button type="button" onClick={onClick} aria-pressed={pressed} aria-label={people.length ? `Watching together: ${namesOf(people)}` : 'Watch together'} className="pointer-events-auto flex h-11 shrink-0 items-center gap-2.5 px-3 text-[15px] font-medium text-ink/90 transition hover:bg-white/14 hover:text-ink">
      {people.length
        ? <span className="flex items-center gap-1">{people.slice(0, 4).map((person) => <span key={person.id} className={cn('transition-opacity', person.state !== 'ready' && 'opacity-45')}><Avatar profile={person} small /></span>)}{people.length > 4 && <span className="ml-1 text-sm">+{people.length - 4}</span>}</span>
        : <><Users className="size-5.5" /><span className="max-sm:hidden">Watch together</span></>}
    </button>
  );
}
