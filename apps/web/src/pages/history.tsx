import type { HistoryItem } from '@sofiflix/shared';
import { X } from 'lucide-react';
import { Link } from 'react-router';
import { LandscapeCard } from '@/components/landscape-card';
import { PageHeader } from '@/components/shell';
import { EmptyState, ErrorState, Skeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Confirm } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { useHistory, useLibraryMutation } from '@/lib/queries';
import { episodeCode, formatDay, remainingLabel, titlePath } from '@/lib/utils';

function groupByDay(items: HistoryItem[]): [string, HistoryItem[]][] {
  const days = new Map<string, HistoryItem[]>();
  for (const item of items) {
    const day = formatDay(item.watchedAt);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days];
}

const describe = (item: HistoryItem) => [
  item.season !== null && item.episode !== null ? episodeCode(item.season, item.episode) : null, item.episodeTitle, item.completed ? 'Finished' : remainingLabel(item.position, item.duration),
].filter(Boolean).join(' · ');

export default function History() {
  const query = useHistory();
  const remove = useLibraryMutation((entry: number) => api(`/library/history/${entry}`, { method: 'DELETE' }));
  const clear = useLibraryMutation(() => api('/library/history', { method: 'DELETE' }), 'History cleared');
  const items = query.data?.pages.flatMap((page) => page.items) ?? [];
  return (
    <>
      <PageHeader title="History">
        {items.length > 0 && <Confirm title="Clear all history?" description="This removes everything you have watched, your saved positions and Continue watching. Your watchlist and favourites stay. It cannot be undone." action="Clear history" onConfirm={() => clear.mutate(undefined)}>{(open) => <Button onClick={open}>Clear history</Button>}</Confirm>}
      </PageHeader>
      <div className="gutter space-y-14">
        {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} />
          : query.isPending ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-5">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="aspect-video rounded-cover" />)}</div>
          : !items.length ? <EmptyState title="Nothing watched yet" action={<Button variant="primary" asChild><Link to="/">Go to Home</Link></Button>}>Films and episodes appear here once you have watched the first few seconds.</EmptyState>
          : groupByDay(items).map(([day, entries]) => (
            <section key={day} aria-label={day}>
              <h2 className="display mb-5 text-xl">{day}</h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(20rem,100%),1fr))] gap-x-5 gap-y-10">
                {entries.map((item) => (
                  <li key={item.entryId}>
                    <LandscapeCard to={titlePath(item)} title={item.title} subtitle={describe(item)} imagePath={item.backdropPath} progress={item.completed ? null : item.duration ? item.position / item.duration : null}
                      action={<button type="button" aria-label={`Remove ${item.title} from history`} onClick={() => remove.mutate(item.entryId)} className="grid size-10 place-items-center rounded-still bg-ground/85 transition hover:bg-ink hover:text-ground"><X className="size-4.5" /></button>} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        {query.hasNextPage && <Button onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>Show older</Button>}
      </div>
    </>
  );
}
