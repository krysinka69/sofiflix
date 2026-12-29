import type { CatalogList, MediaType } from '@sofiflix/shared';
import { useSearchParams } from 'react-router';
import { MediaGrid } from '@/components/media-grid';
import { PageHeader } from '@/components/shell';
import { EmptyState, ErrorState } from '@/components/states';
import { Segmented, type Option } from '@/components/ui/form';
import { useBrowse, useUnique } from '@/lib/queries';

const LISTS: Record<MediaType, Option<CatalogList>[]> = {
  movie: [{ value: 'trending', label: 'Trending' }, { value: 'popular', label: 'Popular' }, { value: 'top_rated', label: 'Top rated' }, { value: 'airing', label: 'In cinemas' }, { value: 'upcoming', label: 'Upcoming' }],
  tv: [{ value: 'trending', label: 'Trending' }, { value: 'popular', label: 'Popular' }, { value: 'top_rated', label: 'Top rated' }, { value: 'airing', label: 'On air' }],
};

/** The Movies and TV Shows pages: TMDB's own lists, one grid. */
export function Browse({ type }: { type: MediaType }) {
  const [params, setParams] = useSearchParams();
  const lists = LISTS[type];
  const list = lists.find((l) => l.value === params.get('list'))?.value ?? 'trending';
  const query = useBrowse({ type, list, sort: 'popularity' });
  const items = useUnique(query.data?.pages);

  return (
    <>
      <PageHeader title={type === 'movie' ? 'Movies' : 'TV shows'}>
        <div className="no-scrollbar -mx-(--gutter) max-w-[100vw] overflow-x-auto px-(--gutter) lg:mx-0 lg:px-0">
          <Segmented label="List" value={list} options={lists} onChange={(value) => setParams({ list: value }, { replace: true })} />
        </div>
      </PageHeader>
      <div className="gutter">
        {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          : !query.isPending && !items.length ? <EmptyState title="Nothing here right now">TMDB has no titles in this list for your region. Try another list.</EmptyState>
          : <MediaGrid items={items} loading={query.isPending} hasMore={query.hasNextPage} loadingMore={query.isFetchingNextPage} onMore={() => void query.fetchNextPage()} />}
      </div>
    </>
  );
}
