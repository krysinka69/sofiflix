import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { PosterCard, PosterSkeleton, type CardItem } from './poster-card';
import { ErrorState } from './states';

/** A sideways-scrolling strip. Works by touch, trackpad, keyboard or its arrow buttons. */
export function Row({ title, seeAll, itemClassName = 'w-(--card)', children }: { title: string; seeAll?: string; itemClassName?: string; children: ReactNode[] }) {
  const strip = useRef<HTMLUListElement>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = strip.current;
    if (el) setEdges({ start: el.scrollLeft < 8, end: el.scrollLeft + el.clientWidth > el.scrollWidth - 8 });
  }, []);
  useEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (strip.current) observer.observe(strip.current);
    return () => observer.disconnect();
  }, [measure, children.length]);

  const scroll = (direction: 1 | -1) => strip.current?.scrollBy({ left: direction * strip.current.clientWidth * 0.82, behavior: 'smooth' });

  return (
    <section className="group/row relative" aria-label={title}>
      <header className="gutter mb-4 flex items-end justify-between gap-4">
        <h2 className="display text-xl">{title}</h2>
        {seeAll && <Link to={seeAll} className="caps shrink-0 border-b border-field pb-1.5 text-soft transition-colors hover:border-action hover:text-ink">See all<span className="sr-only"> {title}</span></Link>}
      </header>
      <ul ref={strip} onScroll={measure} className="no-scrollbar gutter flex snap-x scroll-px-(--gutter) gap-(--gap) overflow-x-auto overscroll-x-contain pb-1">
        {children.map((child, index) => <li key={index} className={cn('shrink-0 snap-start', itemClassName)}>{child}</li>)}
      </ul>
      {([-1, 1] as const).map((direction) => (
        <button
          key={direction} type="button" tabIndex={-1} aria-hidden onClick={() => scroll(direction)}
          className={cn(
            'absolute top-1/2 hidden h-16 w-11 -translate-y-1/2 place-items-center bg-ground/90 text-ink opacity-0 transition hover:bg-ink hover:text-ground pointer-fine:lg:grid',
            direction === -1 ? 'left-0' : 'right-0',
            (direction === -1 ? edges.start : edges.end) ? 'pointer-events-none' : 'group-hover/row:opacity-100',
          )}
        >
          {direction === -1 ? <ChevronLeft /> : <ChevronRight />}
        </button>
      ))}
    </section>
  );
}

export function PosterRow({ title, query, seeAll }: { title: string; query: { data: CardItem[] | undefined; error: unknown; refetch: () => unknown }; seeAll?: string }) {
  if (query.error && !query.data) {
    return <div className="gutter"><h2 className="display text-xl">{title}</h2><ErrorState error={query.error} onRetry={() => void query.refetch()} className="py-4" /></div>;
  }
  if (query.data?.length === 0) return null;
  return (
    <Row title={title} {...(seeAll ? { seeAll } : {})}>
      {query.data
        ? query.data.map((item) => <PosterCard key={`${item.type}${item.id}`} item={item} />)
        : Array.from({ length: 10 }, (_, i) => <PosterSkeleton key={i} />)}
    </Row>
  );
}
