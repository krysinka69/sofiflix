import type { MediaType, MovieDetails, Person, TitleDetails, TitleState, Trailer, TvDetails } from '@sofiflix/shared';
import { Check, Heart, Play, Plus, Star } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Artwork } from '@/components/artwork';
import { Backdrop } from '@/components/backdrop';
import { Episodes } from '@/components/episodes';
import { Lift } from '@/components/lift';
import { PosterCard, PosterFallback } from '@/components/poster-card';
import { Row } from '@/components/row';
import { ErrorState, Skeleton } from '@/components/states';
import { TitleLogo } from '@/components/title-logo';
import { Button } from '@/components/ui/button';
import { Dialog, Tooltip } from '@/components/ui/overlay';
import { useMovie, useSaved, useTitleState, useTv } from '@/lib/queries';
import { cn, episodeCode, formatDate, formatRuntime, remainingLabel, watchPath } from '@/lib/utils';

function playTarget(details: TitleDetails, state: TitleState | undefined): { to: string; label: string; note: string | null } {
  const resume = state?.resume;
  if (details.type === 'movie') {
    return { to: watchPath(details), label: resume?.position ? 'Resume' : 'Play', note: resume?.position ? remainingLabel(resume.position, resume.duration) : null };
  }
  const first = details.seasons.find((season) => season.number > 0);
  const at = resume && 'season' in resume ? resume : { season: first?.number ?? 1, episode: 1, position: 0, duration: 0 };
  const code = episodeCode(at.season, at.episode);
  return { to: watchPath({ type: 'tv', id: details.id, season: at.season, episode: at.episode }), label: at.position ? `Resume ${code}` : `Play ${code}`, note: at.position ? remainingLabel(at.position, at.duration) : null };
}

const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => children ? <div><dt className="text-sm text-faint">{label}</dt><dd className="mt-0.5 text-[15px] text-ink">{children}</dd></div> : null;
/** Long titles are set smaller. */
const titleSize = (title: string) => (title.length <= 24 ? 'text-title' : title.length <= 48 ? 'text-[clamp(32px,4.4vw,64px)]' : 'text-[clamp(28px,3.4vw,48px)]');
const names = (people: Person[], role: string) => people.filter((p) => p.role.includes(role)).map((p) => p.name).join(', ');

function Facts({ details }: { details: TitleDetails }) {
  const language = new Intl.DisplayNames(undefined, { type: 'language' }).of(details.originalLanguage || 'en');
  return (
    <dl className="grid grid-cols-2 content-start gap-x-8 gap-y-4.5 sm:grid-cols-3 lg:grid-cols-1">
      <Fact label="Director">{names(details.crew, 'Director')}</Fact>
      <Fact label="Created by">{names(details.crew, 'Creator')}</Fact>
      <Fact label="Writer">{names(details.crew, 'Writer') || names(details.crew, 'Screenplay')}</Fact>
      <Fact label="Original title">{details.originalTitle !== details.title && details.originalTitle}</Fact>
      <Fact label="Original language">{language}</Fact>
      {details.type === 'movie'
        ? <Fact label="Released">{details.releaseDate && formatDate(details.releaseDate)}</Fact>
        : <><Fact label="Network">{details.networks.join(', ')}</Fact><Fact label="First aired">{details.firstAirDate && formatDate(details.firstAirDate)}</Fact><Fact label="Status">{details.status}</Fact><Fact label="Next episode">{details.nextAirDate && formatDate(details.nextAirDate)}</Fact></>}
      <Fact label="Look it up">
        <span className="flex gap-3">
          <a className="link" href={`https://www.themoviedb.org/${details.type}/${details.id}`} target="_blank" rel="noreferrer">TMDB</a>
          {details.externalIds.imdb && <a className="link" href={`https://www.imdb.com/title/${details.externalIds.imdb}`} target="_blank" rel="noreferrer">IMDb</a>}
        </span>
      </Fact>
    </dl>
  );
}

function Loading() {
  return <div className="gutter pt-[42vh]" aria-busy role="status" aria-label="Loading"><Skeleton className="h-16 w-full max-w-xl" /><Skeleton className="mt-5 h-5 w-72" /><Skeleton className="mt-6 h-24 w-full max-w-2xl" /><Skeleton className="mt-7 h-13 w-80" /></div>;
}

function View({ details }: { details: MovieDetails | TvDetails }) {
  const { data: state } = useTitleState(details.type, details.id);
  const watchlist = useSaved('watchlist', details);
  const favorites = useSaved('favorites', details);
  const [trailer, setTrailer] = useState<Trailer | null>(null);
  useEffect(() => { document.title = `${details.title} · Sofiflix`; return () => { document.title = 'Sofiflix'; }; }, [details.title]);

  const target = playTarget(details, state);
  const watched = details.type === 'movie' && state?.progress.some((p) => p.completed);
  const runtime = formatRuntime(details.type === 'movie' ? details.runtime : details.episodeRuntime);
  const seasons = details.type === 'tv' ? details.seasons.filter((s) => s.number > 0).length : 0;
  const related = details.recommendations.length >= 6 ? details.recommendations : [...details.recommendations, ...details.similar.filter((s) => !details.recommendations.some((r) => r.id === s.id))];
  const similar = details.similar.filter((s) => !related.some((r) => r.id === s.id));

  return (
    <div className="relative">
      <div aria-hidden className="absolute inset-x-0 top-0 h-[82vh] overflow-hidden">
        <Backdrop path={details.backdropPath} eager />
        <div className="absolute -inset-px bg-linear-to-t from-ground from-1% via-ground/55 via-40% to-transparent" />
        <div className="absolute inset-0 bg-linear-to-r from-ground/90 via-ground/65 via-45% to-transparent to-85%" />
        <div className="absolute inset-x-0 top-0 h-36 bg-linear-to-b from-ground/85 to-transparent" />
      </div>

      <div className="gutter relative flex min-h-[74vh] flex-col justify-end gap-x-12 pt-40 pb-14 lg:flex-row lg:items-end lg:justify-start">
        <div className="mb-7 hidden w-60 shrink-0 overflow-hidden rounded-cover lg:mb-0 lg:block xl:w-72">
          <div className="aspect-2/3"><Artwork path={details.posterPath} kind="poster" alt={`Poster for ${details.title}`} sizes="18rem" eager className="size-full" fallback={<PosterFallback title={details.title} />} /></div>
        </div>
        <div className="min-w-0 max-w-3xl">
          <TitleLogo heading path={details.logoPath} title={details.title} className="h-[clamp(5.5rem,10vw,10.5rem)] w-[min(34rem,100%)] object-left-bottom">
            <Lift text={details.title} className={titleSize(details.title)} />
          </TitleLogo>
          {details.tagline && <p className="mt-5 text-lg text-soft">{details.tagline}</p>}
          <p className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[15px] font-medium text-soft">
            {details.rating !== null && <Tooltip label={`${details.voteCount.toLocaleString()} votes on TMDB`}><span tabIndex={0} className="flex items-center gap-1.5 text-ink"><Star aria-hidden className="size-3.5 fill-current" />{details.rating.toFixed(1)}</span></Tooltip>}
            {details.year && <span>{details.year}</span>}
            {seasons > 0 && <span>{seasons === 1 ? '1 season' : `${seasons} seasons`}</span>}
            {runtime && <span>{runtime}</span>}
            {details.certification && <span className="border border-white/40 px-1.5 py-0.5 text-[13px] leading-none">{details.certification}</span>}
            {watched && <span className="flex items-center gap-1.5 text-ink"><Check aria-hidden className="size-4" />Watched</span>}
          </p>
          <ul className="mt-4 flex flex-wrap gap-2" aria-label="Genres">
            {details.genres.map((genre) => <li key={genre.id}><Link to={`/discover?type=${details.type}&genre=${genre.id}`} className="block border border-white/35 px-3 py-1.5 text-sm leading-tight font-medium transition hover:border-ink hover:bg-ink hover:text-ground">{genre.name}</Link></li>)}
          </ul>
          {details.overview && <p className="mt-5 max-w-2xl text-base leading-relaxed text-ink/90">{details.overview}</p>}
          <div className="mt-7 flex flex-wrap items-center gap-2.5">
            <Button variant="primary" size="lg" asChild><Link to={target.to}><Play className="fill-current" />{target.label}</Link></Button>
            {details.trailers[0] && <Button size="lg" onClick={() => setTrailer(details.trailers[0]!)}>Trailer</Button>}
            <Tooltip label={watchlist.saved ? 'Remove from watchlist' : 'Add to watchlist'}><Button size="icon-lg" onClick={watchlist.toggle} aria-pressed={watchlist.saved} aria-label={watchlist.saved ? 'Remove from watchlist' : 'Add to watchlist'}>{watchlist.saved ? <Check /> : <Plus />}</Button></Tooltip>
            <Tooltip label={favorites.saved ? 'Remove from favourites' : 'Add to favourites'}><Button size="icon-lg" onClick={favorites.toggle} aria-pressed={favorites.saved} aria-label={favorites.saved ? 'Remove from favourites' : 'Add to favourites'}><Heart className={cn(favorites.saved && 'fill-current')} /></Button></Tooltip>
            {target.note && <span className="ml-2 text-sm text-soft">{target.note}</span>}
          </div>
        </div>
      </div>

      <div className="relative space-y-10">
        <div className="gutter grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_15rem]">
          <div className="min-w-0">
            {details.type === 'tv' ? (
              <section aria-labelledby="episodes"><h2 id="episodes" className="display mb-5 text-xl">Episodes</h2>
                <Episodes key={`${details.id}-${state ? 'ready' : 'wait'}`} show={details} initialSeason={state?.resume && 'season' in state.resume ? state.resume.season : details.seasons[0]?.number ?? 1} />
              </section>
            ) : <Cast people={details.cast} />}
          </div>
          <Facts details={details} />
        </div>
        {details.type === 'tv' && <div className="gutter"><Cast people={details.cast} /></div>}
        {details.trailers.length > 1 && (
          <Row title="Trailers and clips" itemClassName="w-64 lg:w-72">
            {details.trailers.map((video) => (
              <button key={video.key} type="button" onClick={() => setTrailer(video)} className="group flex h-full w-full items-center gap-4 border border-line p-4 text-left transition hover:border-ink">
                <Play aria-hidden className="size-5 shrink-0 fill-current" />
                <span className="min-w-0"><span className="line-clamp-2 text-[15px] font-medium">{video.name}</span><span className="text-[13px] text-faint">{video.kind}</span></span>
              </button>
            ))}
          </Row>
        )}
        {related.length > 0 && <Row title="You might also like">{related.map((item) => <PosterCard key={item.id} item={item} />)}</Row>}
        {similar.length > 0 && <Row title="Similar titles">{similar.map((item) => <PosterCard key={item.id} item={item} />)}</Row>}
      </div>

      <Dialog open={!!trailer} onOpenChange={(open) => { if (!open) setTrailer(null); }} title={trailer?.name ?? 'Trailer'} hideHeader className="max-w-5xl overflow-visible bg-black p-0 [&>button]:-top-12 [&>button]:right-0">
        {trailer && <iframe className="aspect-video w-full" src={`https://www.youtube-nocookie.com/embed/${trailer.key}?autoplay=1&rel=0`} title={trailer.name} allow="autoplay; encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" allowFullScreen />}
      </Dialog>
    </div>
  );
}

function Cast({ people }: { people: Person[] }) {
  const [all, setAll] = useState(false);
  if (!people.length) return null;
  const shown = all ? people : people.slice(0, 12);
  return (
    <section aria-labelledby="cast">
      <h2 id="cast" className="display mb-5 text-xl">Cast</h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(13.5rem,1fr))] gap-x-5 gap-y-4">
        {shown.map((person) => (
          <li key={person.id} className="flex items-center gap-3.5">
            <span className="block size-14 shrink-0 overflow-hidden bg-raised"><Artwork path={person.profilePath} kind="profile" alt="" sizes="56px" className="size-full object-[50%_20%]" fallback={<span aria-hidden className="grid size-full display place-items-center text-lg text-faint">{person.name[0]}</span>} /></span>
            <span className="min-w-0"><span className="block truncate text-[15px] font-medium">{person.name}</span><span className="block truncate text-sm text-faint">{person.role}</span></span>
          </li>
        ))}
      </ul>
      {people.length > 12 && <Button size="sm" className="mt-6" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${people.length}`}</Button>}
    </section>
  );
}

export function Title({ type }: { type: MediaType }) {
  const id = Number(useParams()['id']);
  const movie = useMovie(id, type === 'movie');
  const show = useTv(id, type === 'tv');
  const query = type === 'movie' ? movie : show;
  if (query.data) return <View key={`${type}${id}`} details={query.data} />;
  if (query.error) return <div className="gutter grid min-h-dvh items-center"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>;
  return <Loading />;
}
