import type { LibraryList } from '@sofiflix/shared';
import { Link, useSearchParams } from 'react-router';
import { MediaGrid } from '@/components/media-grid';
import { PageHeader } from '@/components/shell';
import { EmptyState, ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/form';
import { useList } from '@/lib/queries';

export default function Watchlist() {
  const [params, setParams] = useSearchParams();
  const list: LibraryList = params.get('list') === 'favorites' ? 'favorites' : 'watchlist';
  const query = useList(list);
  const items = query.data ?? [];
  return (
    <>
      <PageHeader title={list === 'favorites' ? 'Favourites' : 'Watchlist'}>
        <Segmented label="List" value={list} onChange={(value) => setParams(value === 'watchlist' ? {} : { list: value }, { replace: true })} options={[{ value: 'watchlist', label: 'Watchlist' }, { value: 'favorites', label: 'Favourites' }]} />
      </PageHeader>
      <div className="gutter">
        {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          : query.data && !items.length ? (
            <EmptyState title={list === 'favorites' ? 'No favourites yet' : 'Nothing saved yet'} action={<Button variant="primary" asChild><Link to="/discover">Find something</Link></Button>}>
              {list === 'favorites' ? 'Press the heart on a title you love. Favourites also shape your recommendations.' : 'Press the plus on any poster to keep it here for later.'}
            </EmptyState>
          ) : <MediaGrid items={items} loading={query.isPending} />}
      </div>
    </>
  );
}
