import type { ContinueItem, MediaCard, Paged } from '@sofiflix/shared';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { Hero } from '@/components/hero';
import { LandscapeCard } from '@/components/landscape-card';
import { PosterRow, Row } from '@/components/row';
import { ErrorState } from '@/components/states';
import { api, ApiError } from '@/lib/api';
import { listOptions, useContinue, useLibraryMutation, useList, useRecommended } from '@/lib/queries';
import { cn, episodeCode, remainingLabel, watchPath } from '@/lib/utils';

const results = (page: Paged<MediaCard>) => page.results;

export function continueSubtitle(item: Pick<ContinueItem, 'season' | 'episode' | 'episodeTitle' | 'position' | 'duration'>): string | null {
  const parts = [
    item.season !== null && item.episode !== null ? episodeCode(item.season, item.episode) : null,
    item.position > 0 ? remainingLabel(item.position, item.duration) : item.episodeTitle ?? 'Up next',
  ];
  return parts.filter(Boolean).join(' · ') || null;
}

export default function Home() {
  const trendingMovies = useQuery({ ...listOptions('movie', 'trending'), select: results });
  const trendingShows = useQuery({ ...listOptions('tv', 'trending'), select: results });
  const popularMovies = useQuery({ ...listOptions('movie', 'popular'), select: results });
  const popularShows = useQuery({ ...listOptions('tv', 'popular'), select: results });
  const continueWatching = useContinue();
  const recommended = useRecommended();
  const watchlist = useList('watchlist');
  const dismiss = useLibraryMutation((item: ContinueItem) => api(`/library/continue/${item.type}/${item.id}`, { method: 'DELETE' }));

  if (trendingMovies.error instanceof ApiError && trendingMovies.error.code === 'not_configured') {
    return <div className="gutter grid min-h-dvh items-center"><ErrorState error={trendingMovies.error} /></div>;
  }

  // Alternate films and shows, and only feature titles that have a wide image.
  const wide = (cards: MediaCard[] | undefined) => (cards ?? []).filter((card) => card.backdropPath).slice(0, 3);
  const [films, shows] = [wide(trendingMovies.data), wide(trendingShows.data)];
  const featured = trendingMovies.data && !trendingShows.isPending ? films.flatMap((film, i) => [film, shows[i]]).filter((card) => card !== undefined) : undefined;

  const because = (index: number) => {
    const row = recommended.data?.because[index];
    return row && <PosterRow key={`${row.type}${row.id}`} title={`Because you watched ${row.title}`} query={{ ...recommended, data: row.cards }} />;
  };

  return (
    <>
      {!(trendingMovies.error && trendingShows.error) && <Hero items={featured} />}
      <div className={cn('relative space-y-8 lg:space-y-10', trendingMovies.error && trendingShows.error ? 'pt-28' : 'pt-0')}>
        {!!continueWatching.data?.length && (
          <Row title="Continue watching" itemClassName="w-[17.5rem] lg:w-[calc((100%-2*var(--gap))/3)]">
            {continueWatching.data.map((item) => (
              <LandscapeCard
                key={`${item.type}${item.id}`} to={watchPath(item)} title={item.title} subtitle={continueSubtitle(item)} imagePath={item.backdropPath} progress={item.duration ? item.position / item.duration : null}
                action={<button type="button" onClick={() => dismiss.mutate(item)} aria-label={`Remove ${item.title} from Continue watching`} className="grid size-10 place-items-center rounded-still bg-ground/85 transition hover:bg-ink hover:text-ground"><X className="size-4.5" /></button>}
              />
            ))}
          </Row>
        )}
        {recommended.data ? <PosterRow title="Recommended for you" query={{ ...recommended, data: recommended.data.forYou }} /> : !!continueWatching.data?.length && !recommended.error && <PosterRow title="Recommended for you" query={{ ...recommended, data: undefined }} />}
        <PosterRow title="Trending movies" query={trendingMovies} seeAll="/movies?list=trending" />
        <PosterRow title="Trending TV shows" query={trendingShows} seeAll="/tv?list=trending" />
        {because(0)}
        <PosterRow title="Popular movies" query={popularMovies} seeAll="/movies?list=popular" />
        {because(1)}
        <PosterRow title="Popular TV shows" query={popularShows} seeAll="/tv?list=popular" />
        {!!watchlist.data?.length && <PosterRow title="Recently added to your watchlist" query={{ data: watchlist.data.slice(0, 20), error: null, refetch: watchlist.refetch }} seeAll="/watchlist" />}
      </div>
    </>
  );
}
