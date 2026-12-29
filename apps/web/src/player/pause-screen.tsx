import { TitleLogo } from '@/components/title-logo';
import { cn } from '@/lib/utils';

/** What the pause screen tells about the film or episode. */
export interface About {
  title: string;
  logoPath: string | null;
  /** The year and length of a film, or the number of an episode. */
  facts: string | null;
  episode: string | null;
  overview: string;
}

const Name = ({ title }: { title: string }) => <p className="display text-[clamp(30px,4.4vw,64px)] leading-[1.05] text-balance">{title}</p>;

/** Fades in over a paused film once nobody has touched anything for a moment. Clicks go through to the film. */
export function PauseScreen({ about, shown }: { about: About; shown: boolean }) {
  const { title, logoPath, facts, episode, overview } = about;
  return (
    <div aria-hidden={!shown} className={cn('pointer-events-none absolute inset-0 flex items-end bg-black/30 transition-opacity', shown ? 'opacity-100 duration-700' : 'opacity-0 duration-200')}>
      <div className="absolute inset-0 bg-linear-to-r from-black/75 via-black/25 to-transparent" />
      <div className="relative w-full max-w-2xl px-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] lg:px-12 lg:pb-16">
        <p className="mb-5 text-[15px] font-medium text-soft lg:mb-7">You’re watching</p>
        <TitleLogo path={logoPath} title={title} className="max-h-[min(18dvh,9.5rem)] max-w-[min(26rem,75%)] object-left"><Name title={title} /></TitleLogo>
        {facts && <p className="mt-5 text-[15px] font-medium text-soft lg:mt-6">{facts}</p>}
        {episode && <p className="mt-1.5 text-2xl font-semibold text-balance lg:text-[28px]">{episode}</p>}
        {overview && <p className="mt-3 line-clamp-8 max-w-xl leading-relaxed text-pretty text-ink/85 [@media(max-height:32rem)]:line-clamp-3">{overview}</p>}
      </div>
    </div>
  );
}
