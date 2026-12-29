import type { MediaType } from '@sofiflix/shared';
import { Search as SearchIcon, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Artwork } from '@/components/artwork';
import { GenreFilter, parseNumber, parseSort, SortFilter, YearFilter } from '@/components/filters';
import { MediaGrid } from '@/components/media-grid';
import { PosterRow } from '@/components/row';
import { EmptyState, ErrorState } from '@/components/states';
import { Segmented } from '@/components/ui/form';
import { listOptions, useSearch, useUnique } from '@/lib/queries';
import { useDebounced } from '@/lib/use-debounced';
import { titlePath } from '@/lib/utils';
import { useQuery } from '@tanstack/react-query';

export default function SearchPage() {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('q') ?? '');
  const [suggesting, setSuggesting] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const q = useDebounced(text.trim(), 280);

  const typeParam = params.get('type');
  const type: MediaType | undefined = typeParam === 'movie' || typeParam === 'tv' ? typeParam : undefined;
  const filters = { q, type, genre: parseNumber(params.get('genre')), year: parseNumber(params.get('year')), sort: parseSort(params.get('sort')) };
  const query = useSearch(filters);
  const items = useUnique(query.data?.pages);
  const trending = useQuery({ ...listOptions('movie', 'trending'), select: (page) => page.results, enabled: !q });

  const set = (key: string, value: string | number | undefined) => setParams((old) => {
    const next = new URLSearchParams(old);
    if (value === undefined || value === '') next.delete(key); else next.set(key, String(value));
    return next;
  }, { replace: true });
  useEffect(() => { if (q !== (params.get('q') ?? '')) set('q', q); }, [q]); // Keeps the address shareable and the Back button useful.
  useEffect(() => { input.current?.focus(); }, []);

  const suggestions = suggesting && q && text.trim() === q ? items.slice(0, 6) : [];

  return (
    <div className="pt-6 lg:pt-10">
      <div className="gutter">
        <h1 className="sr-only">Search</h1>
        <form role="search" onSubmit={(event) => { event.preventDefault(); setSuggesting(false); input.current?.blur(); }} className="relative" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setSuggesting(false); }}>
          <SearchIcon aria-hidden className="pointer-events-none absolute top-1/2 left-0 size-6 -translate-y-1/2 text-faint lg:size-10" />
          <input
            ref={input} value={text} onChange={(event) => { setText(event.target.value); setSuggesting(true); }} onKeyDown={(event) => { if (event.key === 'Escape') setSuggesting(false); }}
            type="text" enterKeyHint="search" aria-label="Search movies and TV shows" placeholder="Movies and TV shows" maxLength={120} autoComplete="off" spellCheck={false}
            className="display h-24 w-full border-b-2 border-field bg-transparent pr-12 pl-10 text-[clamp(26px,5vw,72px)] transition-colors placeholder:text-field focus:border-action focus:outline-none sm:pl-[1.15em] lg:h-32"
          />
          {text && <button type="button" onClick={() => { setText(''); input.current?.focus(); }} aria-label="Clear search" className="absolute top-1/2 right-0 grid size-11 -translate-y-1/2 place-items-center text-faint hover:text-ink"><X /></button>}
          {suggestions.length > 0 && (
            <ul aria-label="Suggestions" className="absolute inset-x-0 top-full z-20 max-w-3xl animate-fade overflow-hidden border border-t-0 border-line bg-surface shadow-2xl">
              {suggestions.map((item) => (
                <li key={`${item.type}${item.id}`}>
                  <Link to={titlePath(item)} className="flex items-center gap-3.5 p-2.5 hover:bg-raised focus-visible:bg-raised">
                    <span className="block h-14 w-9.5 shrink-0 overflow-hidden rounded-[5px] bg-raised"><Artwork path={item.posterPath} kind="poster" alt="" sizes="40px" className="size-full" /></span>
                    <span className="min-w-0"><span className="block truncate font-medium">{item.title}</span><span className="text-sm text-faint">{[item.type === 'movie' ? 'Movie' : 'TV show', item.year].filter(Boolean).join(', ')}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </form>
        {q && (
          <div className="mt-6 mb-9 flex flex-wrap items-center gap-x-6 gap-y-2.5">
            <Segmented label="Type" value={type ?? 'all'} onChange={(v) => set('type', v === 'all' ? undefined : v)} options={[{ value: 'all', label: 'All' }, { value: 'movie', label: 'Movies' }, { value: 'tv', label: 'TV shows' }]} />
            <GenreFilter type={type} value={filters.genre} onChange={(v) => set('genre', v)} />
            <YearFilter value={filters.year} onChange={(v) => set('year', v)} />
            <SortFilter value={filters.sort ?? 'popularity'} onChange={(v) => set('sort', v === 'popularity' ? undefined : v)} />
          </div>
        )}
      </div>
      {!q ? <div className="pt-10"><PosterRow title="Trending now" query={trending} /></div> : (
        <div className="gutter" onClick={() => setSuggesting(false)}>
          {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} />
            : !query.isPending && !items.length ? <EmptyState title={`No matches for “${q}”`}>Check the spelling, or try the original title. Filters can also hide results.</EmptyState>
            : <MediaGrid items={items} loading={query.isPending} hasMore={query.hasNextPage} loadingMore={query.isFetchingNextPage} onMore={() => void query.fetchNextPage()} />}
        </div>
      )}
    </div>
  );
}
