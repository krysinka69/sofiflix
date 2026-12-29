import { positionAt, type ChosenSource, type MediaType, type PlaybackSession, type RoomTitle, type Source, type TvDetails } from '@sofiflix/shared';
import { ArrowLeft } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { Artwork } from '@/components/artwork';
import { Episodes } from '@/components/episodes';
import { Lift } from '@/components/lift';
import { TitleLogo } from '@/components/title-logo';
import { ErrorState, Spinner } from '@/components/states';
import { Button } from '@/components/ui/button';
import { api, ApiError, messageOf } from '@/lib/api';
import { queryClient, useAddonSubtitles, useDiscovery, useMovie, usePreferences, useSeason, useTitleState, useTv } from '@/lib/queries';
import { episodeCode, formatClock, formatRuntime, watchPath } from '@/lib/utils';
import { toast } from '@/lib/toast';
import type { EngineFailure } from './engine';
import { Player } from './player';
import { SourceList } from './source-list';
import { candidates, qualityLabel } from './support';
import { announce, namesOf, othersIn, TogetherButton, TogetherPanel } from './together';
import { MEMBER, useRoom } from './use-room';

const SAVE_EVERY = 15_000;
const WORTH_SAVING = 20;
/** With automatic start, how long a slower add-on gets to offer something better. */
const PATIENCE = 4000;
/** How many sources are tried in a row before the owner is asked. */
const TRIES = 5;
type Problems = ReadonlyMap<string, { message: string; absent: boolean }>;
type Previous = Pick<Source, 'ref' | 'addonId' | 'resolution' | 'variant'>;
const sameTitle = (a: RoomTitle, b: RoomTitle) => a.type === b.type && a.id === b.id && a.season === b.season && a.episode === b.episode;
const describeSource = ({ ref, addonId, addonName, resolution, variant }: Source): ChosenSource => ({
  ref, label: [resolution && qualityLabel(resolution), addonName].filter(Boolean).join(' from ').slice(0, 120), like: { addonId, resolution, variant },
});
const openSource = (ref: string) => api<PlaybackSession>('/resolution', { method: 'POST', body: { ref } });

/**
 * Opens a source and keeps it alive: an expired link is replaced once or twice before giving up.
 * Then `moveOn` may continue with another source. It says whether there is one.
 */
function usePlayback(moveOn?: { current: (at: number) => boolean }) {
  const [current, setCurrent] = useState<{ ref: string; session: PlaybackSession; startAt: number } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [failure, setFailure] = useState<{ title: string; message: string } | null>(null);
  /** What went wrong with which source. Ones a service turned out not to have (`absent`) can still be fetched. */
  const [problems, setProblems] = useState<Problems>(new Map());
  const remember = useCallback((ref: string, problem: { message: string; absent: boolean } | null) => setProblems((old) => {
    if (!problem && !old.has(ref)) return old;
    const next = new Map(old);
    if (problem) next.set(ref, problem); else next.delete(ref);
    return next;
  }), []);
  const attempts = useRef(0);
  const lastProblem = useRef(0);

  /** Answers with what went wrong, if anything. Whatever plays now carries on until the new source is there. */
  const open = useCallback(async (ref: string, startAt: number) => {
    setOpening(ref);
    try {
      const session = await openSource(ref);
      setFailure(null);
      setCurrent({ ref, session, startAt });
      remember(ref, null);
      return null;
    } catch (error) {
      remember(ref, { message: messageOf(error), absent: error instanceof ApiError && error.code === 'not_ready' });
      return messageOf(error);
    } finally {
      setOpening(null);
    }
  }, [remember]);

  const start = useCallback((ref: string, startAt: number) => { attempts.current = 0; return open(ref, startAt); }, [open]);
  const onFailure = useCallback((problem: EngineFailure) => {
    const giveUp = (title: string, message: string) => {
      if (moveOn?.current(problem.at)) return;
      toast.dismiss('skip');
      setFailure({ title, message });
    };
    // A few brief outages in the course of a long film are fine.
    if (Math.abs(problem.at - lastProblem.current) > 120) attempts.current = 0;
    lastProblem.current = problem.at;
    if (problem.kind === 'link' && attempts.current < (problem.played ? 2 : 1) && current) {
      attempts.current += 1;
      void open(current.ref, problem.at).then((wrong) => { if (wrong) giveUp('This source did not open', wrong); });
      return;
    }
    if (current) remember(current.ref, { message: problem.message, absent: false });
    if (problem.kind === 'format') giveUp('This file will not play here', `${problem.message} Pick another source, or copy its link and open it in VLC.`);
    else if (!problem.played) giveUp('This source did not open', 'Its host does not answer. Pick another source, or try again.');
    else giveUp('Playback stopped', `${problem.message} Pick another source, or try again.`);
  }, [current, open, remember, moveOn]);
  const stop = useCallback(() => { setCurrent(null); setFailure(null); }, []);
  return { current, opening, failure, problems, start, onFailure, stop, setFailure };
}

export default function Watch() {
  const params = useParams();
  const type: MediaType = params['season'] === undefined ? 'movie' : 'tv';
  const id = Number(params['id']);
  const season = type === 'tv' ? Number(params['season']) : null;
  const episode = type === 'tv' ? Number(params['episode']) : null;
  const navigate = useNavigate();
  const preferences = usePreferences();

  const movie = useMovie(id, type === 'movie');
  const show = useTv(id, type === 'tv');
  const title = type === 'movie' ? movie : show;
  const details = title.data;
  const seasonQuery = useSeason(id, season ?? undefined);
  const state = useTitleState(type, id);

  /* Watching together */
  const [search, setSearch] = useSearchParams();
  const code = search.get('room');
  const leave = useCallback(() => setSearch({}, { replace: true }), [setSearch]);
  const room = useRoom(code, {
    onEvent: (event) => { const now = room?.latest(); if (now) announce(event, now); },
    onGone: (why) => { toast(`This room is ${why}`, { detail: 'You are watching alone now.' }); leave(); },
  });
  const shared = room?.state ?? null;
  const here = !!shared && sameTitle(shared.title, { type, id, season, episode });
  /** The source everybody should have on now. */
  const wanted = here ? shared.source : null;
  /** This device looks for a source after a change of episode. */
  const leading = here && shared.lead === MEMBER;
  const target = useCallback(() => { const now = room?.latest(); return now ? positionAt(now, room!.now()) : 0; }, [room]);

  const [showAll, setShowAll] = useState(false);
  const [people, setPeople] = useState(false);
  const lookup = useDiscovery({ type, id, season, episode, showAll });
  const moveOn = useRef<(at: number) => boolean>(() => false);
  const playback = usePlayback(moveOn);
  const { problems } = playback;
  const sources = useMemo(() => (lookup.data?.sources ?? []).map((source): Source =>
    (problems.get(source.ref)?.absent && source.service ? { ...source, action: 'prepare', availability: 'uncached' } : source)), [lookup.data, problems]);
  const extraSubtitles = useAddonSubtitles({ type, id, season, episode }, playback.current?.session);
  const previous = useRef<Previous | null>(null);
  /** The source of the room that was opened here last. */
  const opened = useRef<string | null>(null);
  const key = `${type}/${id}/${season}/${episode}`;

  /* Where to start */
  const resumeAt = useMemo(() => {
    if (!preferences.resumePlayback) return 0;
    // "Resume" also covers something finished before and now being watched again.
    const resume = state.data?.resume;
    const entry = state.data?.progress.find((p) => p.season === season && p.episode === episode);
    const matches = resume && (season === null || ('season' in resume && resume.season === season && resume.episode === episode));
    const position = matches ? resume.position : entry && !entry.completed ? entry.position : 0;
    return position > 30 ? position : 0;
  }, [state.data, season, episode, preferences.resumePlayback]);

  /** The title that already started, by itself or by choice. */
  const handled = useRef<string | null>(null);
  const now = { key, sources, problems, startAt: playback.current?.startAt ?? 0, healthy: !!playback.current && !playback.failure };
  const latest = useRef(now);
  useEffect(() => { latest.current = now; });
  /** Sources that failed in a row, by themselves. */
  const skipped = useRef(0);
  const nextBest = useCallback((after: Previous | null, failed: ReadonlySet<string> = new Set()) => {
    if (skipped.current >= TRIES) return undefined;
    const next = candidates(latest.current.sources.filter(({ ref }) => !failed.has(ref) && !latest.current.problems.has(ref)), after)[0];
    if (next) {
      skipped.current += 1;
      toast('That source did not work', { key: 'skip', detail: `Trying ${[next.resolution && qualityLabel(next.resolution), next.addonName].filter(Boolean).join(' from ')} instead.` });
    }
    return next;
  }, []);
  /** Plays a source, or the next best one that works. With `keep`, whatever plays now stays when the first does not open. */
  const play = useCallback(async (source: Source, startAt: number, announce: boolean, keep = false) => {
    handled.current = key;
    const failed = new Set<string>();
    let wrong = '';
    for (let next: Source | undefined = source; next; next = nextBest(next, failed)) {
      wrong = await playback.start(next.ref, startAt) ?? '';
      // Leaving for another title ends the attempts.
      if (latest.current.key !== key) return playback.stop();
      if (!wrong) {
        previous.current = next;
        const { ref } = next;
        if (code) {
          // It opens here, so everybody gets it.
          opened.current = ref;
          return room?.ask({ type: 'source', source: describeSource(next) });
        }
        if (announce && startAt > 0) toast(`Resumed at ${formatClock(startAt)}`, { action: { label: 'Start over', onClick: () => void playback.start(ref, 0) } });
        return;
      }
      failed.add(next.ref);
      if (keep) return void toast.error(wrong, { key: 'skip' });
    }
    playback.setFailure({ title: 'This source did not open', message: wrong });
    toast.error(wrong, { key: 'skip' });
  }, [playback.start, playback.stop, playback.setFailure, nextBest, key, code, room]);
  const choose = useCallback((source: Source, startAt: number, announce: boolean) => { skipped.current = 0; void play(source, startAt, announce, latest.current.healthy); }, [play]);
  useEffect(() => {
    moveOn.current = (at) => {
      const now = room?.latest();
      if (now?.source && now.source.by !== MEMBER) {
        // It works for whoever chose it, so it is not swapped for everybody without asking.
        room!.ask({ type: 'failed', step: now.step });
        return false;
      }
      const next = nextBest(previous.current, new Set(previous.current ? [previous.current.ref] : []));
      if (next) void play(next, at, false);
      else if (now) room!.ask({ type: 'failed', step: now.step });
      return !!next;
    };
  }, [nextBest, play, room]);

  useEffect(() => { opened.current = null; playback.stop(); setShowAll(false); }, [key, playback.stop]);

  // Everybody goes where the room goes, and opens what it plays.
  const place = shared && !here ? watchPath(shared.title) : null;
  useEffect(() => { if (place) void navigate(`${place}?room=${encodeURIComponent(code!)}`, { replace: true }); }, [place, code, navigate]);
  const openShared = useCallback(async (source: ChosenSource) => {
    opened.current = source.ref;
    handled.current = key;
    previous.current = { ref: source.ref, ...source.like };
    const wrong = await playback.start(source.ref, target());
    if (!wrong || opened.current !== source.ref) return;
    const now = room?.latest();
    if (now) room!.ask({ type: 'failed', step: now.step });
    playback.setFailure({ title: 'This source did not open', message: wrong });
    toast.error(wrong, { key: 'skip' });
  }, [playback.start, playback.setFailure, target, room, key]);
  const open = useRef(openShared);
  useEffect(() => { open.current = openShared; });
  const wantedRef = wanted?.ref;
  useEffect(() => { if (wanted && opened.current !== wantedRef) void open.current(wanted); }, [wantedRef, key]);

  // Coming from another episode, or with the preference on, the best match starts by itself.
  const [waited, setWaited] = useState<string | null>(null);
  const finished = !!lookup.data?.done;
  const anyPlayable = candidates(sources).length > 0;
  useEffect(() => {
    if (finished || !anyPlayable) return;
    const timer = setTimeout(() => setWaited(key), PATIENCE);
    return () => clearTimeout(timer);
  }, [finished, anyPlayable, key]);
  useEffect(() => {
    if (handled.current === key || !(finished || waited === key) || state.isPending || (code && (!leading || wanted))) return;
    handled.current = key;
    if (!previous.current && !preferences.autoSelectSource) return;
    const best = candidates(sources, previous.current)[0];
    if (best) choose(best, code ? 0 : resumeAt, !code);
  }, [code, leading, wanted, key, finished, waited, sources, state.isPending, preferences.autoSelectSource, resumeAt, choose]);

  const create = useMutation({
    mutationFn: ({ position, rate }: { position: number; rate: number }) => {
      const current = playback.current!;
      const source = sources.find(({ ref }) => ref === current.ref);
      return api<{ code: string }>('/rooms', {
        method: 'POST',
        body: { title: { type, id, season, episode }, source: source ? describeSource(source) : { ref: current.ref, label: '', like: { addonId: '', resolution: null, variant: 'original' } }, member: MEMBER, playing: false, position, rate },
      });
    },
    onSuccess: (made) => { opened.current = playback.current?.ref ?? null; setSearch({ room: made.code }, { replace: true }); },
  });

  /* Progress */
  const lastSave = useRef({ at: 0, position: -1, finished: false });
  useEffect(() => { lastSave.current = { at: 0, position: -1, finished: false }; }, [key]);
  const position = useRef(0);
  const saveProgress = useCallback((at: number, duration: number, urgent: boolean, finished: boolean) => {
    position.current = at;
    if (at > latest.current.startAt + WORTH_SAVING) skipped.current = 0;
    const now = Date.now();
    // Whoever goes on to the next episode as soon as the credits start has watched this one.
    const news = urgent && finished && !lastSave.current.finished;
    if (at < WORTH_SAVING || (!news && (Math.abs(at - lastSave.current.position) < 1 || now - lastSave.current.at < (urgent ? 1500 : SAVE_EVERY)))) return;
    lastSave.current = { at: now, position: at, finished };
    api('/library/progress', { method: 'PUT', keepalive: true, body: { type, id, season, episode, position: at, duration, finished } })
      .then(() => queryClient.invalidateQueries({ queryKey: ['library'], refetchType: 'none' }), () => {}); // The next save covers a failed one.
  }, [type, id, season, episode]);
  useEffect(() => () => { void queryClient.invalidateQueries({ queryKey: ['library'] }); }, []);

  /* Neighbouring episodes */
  const neighbours = useMemo(() => (details?.type === 'tv' && season !== null && episode !== null ? findNeighbours(details, season, episode) : { previous: null, next: null }), [details, season, episode]);
  const go = useCallback((to: { season: number; episode: number }) => {
    if (room) room.ask({ type: 'title', title: { type: 'tv', id, ...to } });
    else void navigate(watchPath({ type: 'tv', id, ...to }), { replace: true });
  }, [navigate, id, room]);
  const back = useCallback(() => navigate(`/${type}/${id}`, { replace: true }), [navigate, type, id]);

  if (title.error && !details) return <div className="gutter grid min-h-dvh place-items-center"><ErrorState error={title.error} onRetry={() => void title.refetch()} /></div>;
  if (!details) return <div className="grid min-h-dvh place-items-center"><Spinner className="size-12" /></div>;

  const episodeInfo = seasonQuery.data?.episodes.find((e) => e.episode === episode);
  const subtitle = season !== null && episode !== null ? [episodeCode(season, episode), episodeInfo?.title].filter(Boolean).join(' · ') : details.year ? String(details.year) : null;
  const about = season !== null && episode !== null
    ? { title: details.title, logoPath: details.logoPath, facts: episodeCode(season, episode), episode: episodeInfo?.title ?? null, overview: episodeInfo?.overview || details.overview }
    : { title: details.title, logoPath: details.logoPath, facts: [details.year, details.type === 'movie' ? formatRuntime(details.runtime) : null].filter(Boolean).join(' · ') || null, episode: null, overview: details.overview };
  const nextTitle = neighbours.next && (neighbours.next.season === season ? seasonQuery.data?.episodes.find((e) => e.episode === neighbours.next!.episode)?.title : undefined);
  const list = (
    <SourceList
      result={lookup.data} sources={sources} problems={problems} error={lookup.error} searching={lookup.isFetching && !lookup.data?.done} selected={playback.current?.ref ?? null} opening={playback.opening}
      // Switching sources mid-film carries on from the same moment.
      onSelect={(source) => choose(source, code ? target() : playback.current ? position.current : resumeAt, !code && !playback.current)} onRefresh={() => void lookup.refetch()} showingAll={showAll} onShowAll={setShowAll}
    />
  );

  if (playback.current) {
    return (
      <Player
        key={key} what={{ type, id, season, episode }} session={playback.current.session} extraSubtitles={extraSubtitles} startAt={playback.current.startAt} title={details.title} subtitle={subtitle} about={about} failure={playback.opening ? null : playback.failure} onFailure={playback.onFailure} busy={!!playback.opening}
        onRetry={() => void playback.start(wanted?.ref ?? playback.current!.ref, code ? target() : position.current).then((wrong) => { if (wrong) playback.setFailure({ title: 'This source did not open', message: wrong }); })} onProgress={saveProgress} onBack={back} sources={list}
        onPrevious={neighbours.previous ? () => go(neighbours.previous!) : undefined} onNext={neighbours.next ? () => go(neighbours.next!) : undefined}
        nextLabel={neighbours.next ? [episodeCode(neighbours.next.season, neighbours.next.episode), nextTitle].filter(Boolean).join(' · ') : undefined}
        together={{ room, matches: !!wanted && playback.current.ref === wanted.ref, starting: create.isPending, onStart: (at, rate) => create.mutate({ position: at, rate }), onLeave: leave }}
        episodes={details.type === 'tv' && season !== null && episode !== null ? <Episodes compact show={details} initialSeason={season} current={{ season, episode }} onChoose={room ? go : undefined} /> : undefined}
      />
    );
  }

  /** On the way into a room, or to the source it plays. */
  const entering = !!code && (!here || (!!wanted && !problems.has(wanted.ref)));
  const leader = shared?.members.find(({ id: member }) => member === shared.lead);
  return (
    <div className="relative min-h-dvh">
      <div aria-hidden className="fixed inset-0">
        <Artwork path={details.backdropPath} kind="backdrop" alt="" sizes="100vw" eager className="size-full opacity-35" />
        <div className="absolute inset-0 bg-linear-to-r from-ground via-ground/80 to-ground/30" />
      </div>
      <div className="relative mx-auto max-w-4xl px-5 py-8 lg:mx-0 lg:ml-[8vw] lg:py-14">
        <div className="flex items-center justify-between gap-4">
          <Button variant="ghost" size="sm" onClick={back} className="-ml-4"><ArrowLeft />Back</Button>
          {room && shared && <TogetherButton room={room} pressed={people} onClick={() => setPeople(!people)} />}
        </div>
        {room && people && <div className="mt-4 max-w-md animate-arrive border border-line bg-ground p-5"><TogetherPanel room={room} starting={false} onStart={() => {}} onLeave={leave} /></div>}
        <TitleLogo heading path={details.logoPath} title={details.title} className="mt-6 h-[clamp(4.5rem,8vw,7.5rem)] w-[min(26rem,100%)] object-left-bottom">
          <Lift text={details.title} className="mt-8 text-[clamp(32px,4.6vw,68px)]" />
        </TitleLogo>
        {subtitle && <p className="mt-4 text-lg text-soft">{subtitle}</p>}
        {resumeAt > 0 && !code && <p className="mt-1 text-[15px] text-soft">Picks up at {formatClock(resumeAt)}</p>}
        {entering ? <p role="status" className="mt-11 flex items-center gap-4 text-lg"><Spinner className="size-7" />{shared && othersIn(shared).length ? `Joining ${namesOf(othersIn(shared))}` : 'Opening the room'}</p> : (
          <>
            <h2 className="display mt-11 mb-5 text-xl">{!code ? 'Choose a source' : leading || !leader ? 'Choose a source for everybody' : `${leader.name} is choosing a source`}</h2>
            {code && !leading && <p className="-mt-2 mb-6 text-[15px] text-soft">You can also pick one here. Everybody gets the same.</p>}
            {list}
          </>
        )}
      </div>
    </div>
  );
}

/** Works from season sizes, so it needs no extra requests. Stops at the last aired episode. */
function findNeighbours(show: TvDetails, season: number, episode: number) {
  const seasons = show.seasons.filter((s) => (season === 0 ? s.number === 0 : s.number > 0)).sort((a, b) => a.number - b.number);
  const index = seasons.findIndex((s) => s.number === season);
  const current = seasons[index];
  if (!current) return { previous: null, next: null };
  const before = seasons[index - 1];
  const after = seasons[index + 1];
  const previous = episode > 1 ? { season, episode: episode - 1 } : before ? { season: before.number, episode: before.episodeCount } : null;
  const next = episode < current.episodeCount ? { season, episode: episode + 1 } : after ? { season: after.number, episode: 1 } : null;
  const last = show.lastAired;
  const aired = next && (season === 0 || (last && (next.season < last.season || (next.season === last.season && next.episode <= last.episode))));
  return { previous, next: aired ? next : null };
}

