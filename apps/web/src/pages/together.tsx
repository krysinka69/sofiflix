import { ArrowRight } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import type { RoomState } from '@sofiflix/shared';
import { Link, useNavigate, useParams } from 'react-router';
import { Artwork } from '@/components/artwork';
import { Avatar } from '@/components/avatar';
import { Lift } from '@/components/lift';
import { EmptyState, ErrorState, Spinner } from '@/components/states';
import { TitleLogo } from '@/components/title-logo';
import { Button } from '@/components/ui/button';
import { api, ApiError } from '@/lib/api';
import { detailsOptions } from '@/lib/queries';
import { episodeCode, watchPath } from '@/lib/utils';
import { namesOf } from '@/player/together';

/** Where a link to a room leads. The tap on "Join" is also what lets browsers start the film with sound. */
export default function Together() {
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const room = useQuery({ queryKey: ['room', code], queryFn: ({ signal }) => api<RoomState>(`/rooms/${encodeURIComponent(code)}`, { signal }), staleTime: 0, gcTime: 0, refetchInterval: ({ state }) => (state.error ? false : 5000) });
  const title = room.data?.title;
  const details = useQuery({ ...detailsOptions(title?.type ?? 'movie', title?.id ?? 0), enabled: !!title }).data;

  if (room.error && !room.data) {
    return (
      <div className="gutter grid min-h-dvh items-center">
        {room.error instanceof ApiError && [400, 404].includes(room.error.status)
          ? <EmptyState title="This room is closed" action={<Button variant="primary" asChild><Link to="/">Go to Home</Link></Button>}>Nobody has been in it for a while, or the link is incomplete. Ask for a new one.</EmptyState>
          : <ErrorState error={room.error} onRetry={() => void room.refetch()} />}
      </div>
    );
  }
  if (!room.data || !title || !details) return <div className="grid min-h-dvh place-items-center"><Spinner className="size-12" /></div>;

  const { members } = room.data;
  const people = members.filter(({ profile }, index) => members.findIndex((other) => other.profile === profile) === index);
  return (
    <main className="relative grid min-h-dvh items-end">
      <div aria-hidden className="absolute inset-0 overflow-hidden">
        <Artwork path={details.backdropPath} kind="backdrop" alt="" sizes="100vw" eager className="size-full opacity-55" />
        <div className="absolute inset-0 bg-linear-to-t from-ground via-ground/60 to-ground/10" />
        <div className="absolute inset-0 bg-linear-to-r from-ground/80 to-transparent" />
      </div>
      <div className="gutter relative pt-24 pb-[max(3.5rem,env(safe-area-inset-bottom))] lg:pb-20">
        <TitleLogo heading path={details.logoPath} title={details.title} className="h-[clamp(4.5rem,10vw,9rem)] w-[min(30rem,100%)] object-left-bottom">
          <Lift text={details.title} className="text-[clamp(32px,5vw,76px)]" />
        </TitleLogo>
        {title.season !== null && title.episode !== null && <p className="mt-4 text-lg text-soft">{episodeCode(title.season, title.episode)}</p>}
        <div className="mt-7 flex min-h-7 flex-wrap items-center gap-3">
          {people.length > 0 && <span className="flex gap-1">{people.slice(0, 6).map((person) => <Avatar key={person.id} profile={person} small />)}</span>}
          <p className="text-[17px]">{people.length ? `${namesOf(people)} ${people.length > 1 ? 'are' : 'is'} here` : 'Nobody is here at the moment'}</p>
        </div>
        <div className="mt-7 flex gap-2.5">
          <Button variant="primary" size="lg" onClick={() => void navigate(`${watchPath(title)}?room=${encodeURIComponent(code)}`, { replace: true })}>Join<ArrowRight /></Button>
          <Button size="lg" asChild><Link to="/">Not now</Link></Button>
        </div>
      </div>
    </main>
  );
}
