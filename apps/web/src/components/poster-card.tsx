import type { MediaCard } from '@sofiflix/shared';
import { Check, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useSaved } from '@/lib/queries';
import { cn, titlePath } from '@/lib/utils';
import { Artwork } from './artwork';
import { useCoverPreview } from './cover-preview';
import { Skeleton } from './states';

export type CardItem = Pick<MediaCard, 'id' | 'type' | 'title' | 'year' | 'posterPath' | 'backdropPath' | 'rating'>;

/** The red line that draws itself under a picture that is pointed at. */
export const HoverLine = () => <i aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] origin-left scale-x-0 bg-action transition-transform duration-500 ease-drive group-hover:scale-x-100 group-has-focus-visible:scale-x-100" />;

export const PosterFallback = ({ title }: { title: string }) => (
  <div className="flex h-full flex-col justify-end bg-raised p-4">
    <span className="display text-xl text-soft">{title}</span>
  </div>
);

export function PosterCard({ item, className }: { item: CardItem; className?: string }) {
  const { saved, toggle } = useSaved('watchlist', item);
  const { cover, handlers, preview } = useCoverPreview(item);
  return (
    <article className={cn('group @container relative', className)} {...handlers}>
      <Link to={titlePath(item)} className="block">
        <div ref={cover} className="relative isolate aspect-2/3 overflow-hidden rounded-cover bg-surface">
          <Artwork path={item.posterPath} kind="poster" alt="" sizes="(min-width: 64rem) 20vw, (min-width: 40rem) 30vw, 45vw" className="size-full transition duration-700 ease-drive group-hover:scale-[1.04]" fallback={<PosterFallback title={item.title} />} />
          <HoverLine />
        </div>
        <h3 className="cover-title mt-3.5 line-clamp-2" title={item.title}>{item.title}</h3>
        {item.year && <p className="cover-note mt-1">{item.year}</p>}
      </Link>
      <button
        type="button" onClick={toggle} aria-pressed={saved} aria-label={saved ? `Remove ${item.title} from watchlist` : `Add ${item.title} to watchlist`}
        className={cn(
          'absolute top-2.5 right-2.5 grid size-10 place-items-center rounded-still transition duration-200 hover:bg-ink hover:text-ground focus-visible:opacity-100 [&_svg]:size-4.5',
          saved ? 'bg-ink text-ground' : 'bg-ground/85 text-ink opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100',
        )}
      >
        {saved ? <Check /> : <Plus />}
      </button>
      {preview}
    </article>
  );
}

export const PosterSkeleton = () => (
  <div>
    <Skeleton className="aspect-2/3 rounded-cover" />
    <Skeleton className="mt-3.5 h-4.5 w-3/4" />
  </div>
);
