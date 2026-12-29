import type { Episode, ProgressEntry, TvDetails } from '@sofiflix/shared';
import { Check, Play } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '@/lib/api';
import { useLibraryMutation, useSeason, useTitleState } from '@/lib/queries';
import { cn, formatDate, formatRuntime, watchPath } from '@/lib/utils';
import { Artwork } from './artwork';
import { WatchedLine } from './landscape-card';
import { ErrorState, Skeleton } from './states';
import { Select } from './ui/form';
import { Tooltip } from './ui/overlay';

const isAired = (episode: Episode) => !!episode.airDate && episode.airDate <= new Date().toISOString().slice(0, 10);

function EpisodeRow({ show, episode, entry, current, compact, onOpen, onChoose }: { show: TvDetails; episode: Episode; entry: ProgressEntry | undefined; current: boolean; compact: boolean; onOpen?: (() => void) | undefined; onChoose?: EpisodesProps['onChoose'] }) {
  const setWatched = useLibraryMutation((watched: boolean) => api('/library/watched', { method: 'PUT', body: { type: 'tv', id: show.id, season: episode.season, episode: episode.episode, watched } }));
  const aired = isAired(episode);
  const share = entry && !entry.completed && entry.duration ? entry.position / entry.duration : 0;
  const content = (
    <>
      <span className={cn('relative isolate block aspect-video shrink-0 overflow-hidden rounded-still bg-raised', compact ? 'w-32' : 'w-36 sm:w-52')}>
        <Artwork path={episode.stillPath} kind="still" alt="" sizes="13rem" className="size-full" fallback={<span className="display grid size-full place-items-center text-2xl text-white/25">{episode.episode}</span>} />
        {aired && <span aria-hidden className="absolute inset-0 grid place-items-center bg-black/40 opacity-0 transition group-hover:opacity-100"><Play className="size-7 fill-current" /></span>}
        {share > 0 && <WatchedLine share={share} className="inset-x-2.5 bottom-2" />}
      </span>
      <span className="min-w-0 grow">
        <span className={cn('block font-medium', compact ? 'text-[15px]' : 'text-base')}>{episode.episode}. {episode.title}{current && <span className="ml-2 text-sm text-soft">Playing now</span>}</span>
        <span className="mt-0.5 block text-[13px] text-faint">{[episode.airDate ? (aired ? formatDate(episode.airDate, { day: 'numeric', month: 'short', year: 'numeric' }) : `Airs ${formatDate(episode.airDate)}`) : 'No date yet', formatRuntime(episode.runtime)].filter(Boolean).join(' · ')}</span>
        {!compact && episode.overview && <span className="mt-1.5 hidden text-[15px] leading-relaxed text-soft sm:line-clamp-2">{episode.overview}</span>}
      </span>
    </>
  );
  return (
    <li className={cn('group relative flex items-center gap-2 border-t border-line py-3 pr-1 transition-colors', aired ? 'hover:bg-surface' : 'opacity-55', current && 'bg-raised before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-action')}>
      {aired
        ? <Link to={watchPath({ type: 'tv', id: show.id, season: episode.season, episode: episode.episode })} onClick={(event) => { if (onChoose) { event.preventDefault(); onChoose({ season: episode.season, episode: episode.episode }); } onOpen?.(); }} replace={compact} className="flex min-w-0 grow items-center gap-4">{content}</Link>
        : <div className="flex min-w-0 grow items-center gap-4">{content}</div>}
      {aired && !compact && (
        <Tooltip label={entry?.completed ? 'Mark as not watched' : 'Mark as watched'}>
          <button type="button" aria-pressed={!!entry?.completed} aria-label={`${entry?.completed ? 'Mark as not watched' : 'Mark as watched'}: episode ${episode.episode}`} onClick={() => setWatched.mutate(!entry?.completed)}
            className={cn('grid size-10 shrink-0 place-items-center border transition [&_svg]:size-4.5', entry?.completed ? 'border-ink bg-ink text-ground' : 'border-line text-faint hover:border-ink hover:text-ink')}><Check /></button>
        </Tooltip>
      )}
    </li>
  );
}

interface EpisodesProps { show: TvDetails; initialSeason: number; current?: { season: number; episode: number }; compact?: boolean; onOpen?: () => void; /** Instead of going there, for example because others are watching too. */ onChoose?: ((episode: { season: number; episode: number }) => void) | undefined }

export function Episodes({ show, initialSeason, current, compact = false, onOpen, onChoose }: EpisodesProps) {
  const [season, setSeason] = useState(initialSeason);
  const query = useSeason(show.id, season);
  const { data: state } = useTitleState('tv', show.id);
  if (!show.seasons.length) return <p className="text-soft">No episodes have been announced yet.</p>;
  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        {show.seasons.length > 1
          ? <Select label="Season" value={String(season)} onChange={(value) => setSeason(Number(value))} options={show.seasons.map((s) => ({ value: String(s.number), label: s.name || `Season ${s.number}` }))} />
          : <h3 className="text-[15px] font-medium">{show.seasons[0]!.name}</h3>}
        <p className="text-sm text-faint">{show.seasons.find((s) => s.number === season)?.episodeCount} episodes</p>
      </div>
      {query.error && !query.data ? <ErrorState error={query.error} onRetry={() => void query.refetch()} className="py-2" /> : (
        <ol className={'border-b border-line'}>
          {query.data
            ? query.data.episodes.map((episode) => (
                <EpisodeRow key={episode.id} show={show} episode={episode} compact={compact} onOpen={onOpen} onChoose={onChoose} current={current?.season === episode.season && current.episode === episode.episode}
                  entry={state?.progress.find((p) => p.season === episode.season && p.episode === episode.episode)} />
              ))
            : Array.from({ length: 5 }, (_, i) => <li key={i} className="border-t border-line py-3"><Skeleton className="h-28" /></li>)}
        </ol>
      )}
    </div>
  );
}
