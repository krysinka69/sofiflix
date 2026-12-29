import type { MediaCard } from '@sofiflix/shared';
import { Check, Play, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useGenres, usePreferences, useSaved } from '@/lib/queries';
import { cn, titlePath, watchPath } from '@/lib/utils';
import { Artwork } from './artwork';
import { Backdrop } from './backdrop';
import { Lift } from './lift';
import { Skeleton } from './states';
import { Button } from './ui/button';

const SECONDS = 10;
/** Long titles are set smaller, so that they stay within three or four lines. */
const heroSize = (title: string) => (title.length <= 16 ? 'text-[clamp(46px,9vw,150px)]' : title.length <= 32 ? 'text-[clamp(40px,6.6vw,108px)]' : 'text-[clamp(34px,4.8vw,76px)]');

export function Hero({ items }: { items: MediaCard[] | undefined }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const { reduceMotion } = usePreferences();
  const count = items?.length ?? 0;
  const item = items?.[index];
  const still = paused || reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;

  useEffect(() => {
    if (still || count < 2) return;
    const timer = setTimeout(() => setIndex((i) => (i + 1) % count), SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [index, still, count]);

  const { data: genres } = useGenres();
  const { saved, toggle } = useSaved('watchlist', item);
  const genreNames = item ? item.genreIds.slice(0, 3).map((id) => genres?.[item.type].find((g) => g.id === id)?.name).filter(Boolean) : [];

  return (
    <section
      aria-label="Featured" className="relative flex min-h-[86dvh] flex-col justify-end pt-32 pb-8 lg:min-h-[88dvh] lg:pb-10"
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
    >
      {/* The picture runs on behind the first section below and fades out there. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -bottom-48 overflow-hidden lg:-bottom-76">
        {items?.map((other, i) => (
          // Only the current backdrop and the next one are loaded.
          (i === index || i === (index + 1) % count) && (
            <div key={other.id} className={cn('absolute inset-0 transition-opacity duration-1000', i === index ? 'opacity-100' : 'opacity-0')}>
              <Backdrop path={other.backdropPath} eager={i === 0} />
            </div>
          )
        ))}
        <div className="absolute -inset-px bg-[linear-gradient(to_top,var(--color-ground)_1%,rgb(24_24_24/0.88)_12%,rgb(24_24_24/0.62)_30%,rgb(24_24_24/0.34)_50%,transparent_76%)]" />
        <div className="absolute inset-0 bg-linear-to-r from-ground/80 via-ground/25 to-transparent to-75%" />
        <div className="absolute inset-x-0 top-0 h-36 bg-linear-to-b from-ground/85 to-transparent" />
      </div>

      {item ? (
        <div key={item.id} className="gutter relative">
          <Lift text={item.title} className={cn('max-w-[15ch] tracking-[-0.045em]', heroSize(item.title))} />
          <div className="animate-arrive">
            <p className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-1 text-[15px] font-medium text-soft">
              {item.year && <span>{item.year}</span>}
              {genreNames.length > 0 && <span>{genreNames.join(', ')}</span>}
            </p>
            <p className="mt-3.5 line-clamp-3 max-w-xl text-base leading-relaxed text-ink/85">{item.overview}</p>
            <div className="mt-7 flex flex-wrap gap-2.5">
              <Button variant="primary" size="lg" asChild><Link to={watchPath(item)}><Play className="fill-current" />Play</Link></Button>
              <Button size="lg" asChild><Link to={titlePath(item)}>Details</Link></Button>
              <Button size="icon-lg" onClick={toggle} aria-pressed={saved} aria-label={saved ? 'Remove from watchlist' : 'Add to watchlist'}>{saved ? <Check /> : <Plus />}</Button>
            </div>
          </div>
        </div>
      ) : (
        <div className="gutter relative" aria-hidden><Skeleton className="h-28 w-full max-w-3xl" /><Skeleton className="mt-6 h-16 w-full max-w-lg" /><Skeleton className="mt-7 h-13 w-72" /></div>
      )}

      {/* A strip of frames doubles as the picker. Its line shows when the next one comes. */}
      {count > 1 && (
        <div className="gutter relative mt-10 flex gap-2 lg:absolute lg:right-0 lg:bottom-10 lg:mt-0" role="group" aria-label="Choose featured title">
          {items!.map((other, i) => (
            <button
              key={other.id} type="button" onClick={() => setIndex(i)} aria-label={other.title} aria-current={i === index}
              className={cn('relative isolate aspect-video w-full max-w-28 overflow-hidden rounded-still bg-raised transition duration-300 lg:w-26', i === index ? 'opacity-100' : 'opacity-50 hover:opacity-100')}
            >
              <Artwork path={other.backdropPath} kind="still" alt="" sizes="7rem" className="size-full" />
              {i === index && <span key={index} className={cn('absolute inset-x-0 bottom-0 h-[3px] origin-left bg-action', !still && 'animate-[fill_linear_both]')} style={{ animationDuration: `${SECONDS}s` }} />}
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
