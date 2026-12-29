import { useEffect, useRef } from 'react';
import { PosterCard, PosterSkeleton, type CardItem } from './poster-card';
import { Button } from './ui/button';

interface MediaGridProps {
  items: CardItem[];
  loading: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onMore?: () => void;
}

export function MediaGrid({ items, loading, hasMore, loadingMore, onMore }: MediaGridProps) {
  const sentinel = useRef<HTMLDivElement>(null);
  const more = useRef(onMore);
  useEffect(() => { more.current = onMore; });
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore || loadingMore) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry?.isIntersecting) more.current?.(); }, { rootMargin: '900px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, items.length]);

  return (
    <>
      <ul className="grid grid-cols-[repeat(var(--across),minmax(0,1fr))] gap-x-(--gap) gap-y-7 lg:gap-y-9" aria-busy={loading}>
        {loading
          ? Array.from({ length: 18 }, (_, i) => <li key={i}><PosterSkeleton /></li>)
          : items.map((item) => <li key={`${item.type}${item.id}`} className="animate-fade"><PosterCard item={item} /></li>)}
      </ul>
      {hasMore && (
        <div ref={sentinel} className="flex justify-center py-10">
          <Button onClick={onMore} disabled={loadingMore}>{loadingMore ? 'Loading more' : 'Load more'}</Button>
        </div>
      )}
    </>
  );
}
