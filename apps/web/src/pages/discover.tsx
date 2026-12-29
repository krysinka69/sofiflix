import type { MediaType } from '@sofiflix/shared';
import { useSearchParams } from 'react-router';
import { GenreFilter, parseNumber, parseSort, RatingFilter, SortFilter, YearFilter } from '@/components/filters';
import { MediaGrid } from '@/components/media-grid';
import { PageHeader } from '@/components/shell';
import { EmptyState, ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { useBrowse, useUnique } from '@/lib/queries';

export default function Discover() {
  const [params, setParams] = useSearchParams();
  const type: MediaType = params.get('type') === 'tv' ? 'tv' : 'movie';
  const filters = { type, genre: parseNumber(params.get('genre')), year: parseNumber(params.get('year')), minRating: parseNumber(params.get('rating')), sort: parseSort(params.get('sort')) ?? 'popularity' as const };
  const query = useBrowse(filters);
  const items = useUnique(query.data?.pages);

  const set = (key: string, value: string | number | undefined) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (value === undefined) next.delete(key); else next.set(key, String(value));
    if (key === 'type') next.delete('genre'); // Films and shows have different genres.
    return next;
  }, { replace: true });

  return (
    <>
      <PageHeader title="Discover">
        <Segmented label="Type" value={type} onChange={(value) => set('type', value)} options={[{ value: 'movie', label: 'Movies' }, { value: 'tv', label: 'TV shows' }]} />
      </PageHeader>
      <div className="gutter">
        <div className="mb-8 flex flex-wrap gap-2.5">
          <GenreFilter type={type} value={filters.genre} onChange={(v) => set('genre', v)} />
          <YearFilter value={filters.year} onChange={(v) => set('year', v)} />
          <RatingFilter value={filters.minRating} onChange={(v) => set('rating', v)} />
          <SortFilter value={filters.sort} onChange={(v) => set('sort', v)} />
        </div>
        {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          : !query.isPending && !items.length ? <EmptyState title="No titles match" action={<Button onClick={() => setParams({ type })}>Clear filters</Button>}>Try a wider year or rating, or another genre.</EmptyState>
          : <MediaGrid items={items} loading={query.isPending} hasMore={query.hasNextPage} loadingMore={query.isFetchingNextPage} onMore={() => void query.fetchNextPage()} />}
      </div>
    </>
  );
}
