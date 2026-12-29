import type { AddonReport, DiscoveryResult, PlaybackSession, PreparedSource, Source, TransferState } from '@sofiflix/shared';
import { useQueries } from '@tanstack/react-query';
import { CircleAlert, CloudDownload, Copy, ExternalLink, LoaderCircle, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { FormattedText } from '@/components/formatted';
import { ErrorState, Skeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Segmented, Select } from '@/components/ui/form';
import { Tooltip } from '@/components/ui/overlay';
import { api, messageOf } from '@/lib/api';
import { useEngineState, useProfile } from '@/lib/queries';
import { cn, episodeCode } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { InstallDialog, LinkForm } from '@/pages/engine/install';
import { filterSources, NO_FILTER, qualityLabel, SORTS, sortSources, type SourceSort } from './support';

interface SourceListProps {
  result: DiscoveryResult | undefined;
  sources: Source[];
  error: unknown;
  /** Some add-ons have not answered yet. */
  searching: boolean;
  selected: string | null;
  opening: string | null;
  /** Sources that were tried and did not work. */
  problems: ReadonlyMap<string, { message: string }>;
  onSelect: (source: Source) => void;
  onRefresh: () => void;
  showingAll: boolean;
  onShowAll: (all: boolean) => void;
}

const FIRST_ROWS = 40;
const AMBER = 'text-warn';
const LANGUAGE_NAMES = new Intl.DisplayNames(undefined, { type: 'language' });
const languageLabel = (code: string) => (code === 'multi' ? 'Several languages' : LANGUAGE_NAMES.of(code) ?? code);
const list = (names: string[]) => names.join(', ');

async function copyLink(source: Source) {
  try {
    const session = await api<PlaybackSession>('/resolution', { method: 'POST', body: { ref: source.ref } });
    await navigator.clipboard.writeText(session.url);
    toast('Link copied', { detail: 'Open it in VLC or another player with “Open network stream”. Treat it as private.' });
  } catch (error) {
    toast.error(messageOf(error));
  }
}

interface Job { source: Source; prepared: PreparedSource | null }

/** Asks a service to fetch something, then follows it until it can be played. */
function usePrepare(onReady: () => void, onPlay: (source: Source) => void) {
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const running = Object.values(jobs).flatMap(({ source, prepared }) => (prepared?.transferId ? [{ source, service: prepared.service, id: prepared.transferId }] : []));
  const states = useQueries({
    queries: running.map(({ service, id }) => ({
      queryKey: ['transfer', service.id, id], queryFn: () => api<TransferState>(`/resolution/prepare/${service.id}/${encodeURIComponent(id)}`), staleTime: 0, gcTime: 0, retry: 5,
      refetchInterval: (query: { state: { data?: TransferState | undefined } }) => (query.state.data && query.state.data.status !== 'running' ? false as const : 5000),
    })),
  });
  const forget = (ref: string) => setJobs(({ [ref]: _gone, ...others }) => others);
  const progress = (ref: string): string | null => {
    const job = jobs[ref];
    if (!job) return null;
    if (!job.prepared) return 'Asking';
    const share = states[running.findIndex((other) => other.source.ref === ref)]?.data?.progress;
    return `${job.prepared.service.name} is fetching it${share ? `, ${Math.round(share * 100)}%` : ''}`;
  };
  const start = async (source: Source) => {
    setJobs((old) => ({ ...old, [source.ref]: { source, prepared: null } }));
    try {
      const prepared = await api<PreparedSource>('/resolution/prepare', { method: 'POST', body: { ref: source.ref } });
      if (prepared.transferId) setJobs((old) => ({ ...old, [source.ref]: { source, prepared } }));
      else forget(source.ref);
      toast(`${prepared.service.name} is fetching it`, { detail: 'You can leave this page. It goes on without you.' });
    } catch (error) {
      forget(source.ref);
      toast.error(messageOf(error));
    }
  };
  const settled = running.flatMap(({ source, service }, index) => { const state = states[index]?.data; return state && state.status !== 'running' ? [{ source, service, state }] : []; });
  useEffect(() => {
    for (const { source, service, state } of settled) {
      forget(source.ref);
      if (state.status === 'finished') toast.success('Ready to play', { detail: source.fileName ?? source.title, duration: 15_000, action: { label: 'Play', onClick: () => onPlay(source) } });
      else toast.error(state.message ?? `${service.name} could not fetch it.`);
    }
    if (settled.some(({ state }) => state.status === 'finished')) onReady();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled.length]);
  return { progress, start };
}

function statusOf(source: Source, fetching: string | null): { text: string; dot: string } {
  if (fetching) return { text: fetching, dot: 'bg-warn animate-pulse' };
  if (source.action === 'none') return { text: 'Cannot be opened', dot: 'bg-danger' };
  if (source.playability === 'unsupported') return { text: 'Will not play here', dot: 'bg-danger' };
  if (source.action === 'prepare') return { text: `Fetch with ${source.service?.name}`, dot: 'bg-warn' };
  if (source.availability === 'unknown') return { text: source.service ? `Try with ${source.service.name}` : 'Not checked', dot: 'bg-white/30' };
  return { text: source.service ? `Ready in ${source.service.name}` : 'Ready', dot: 'bg-good' };
}

function SourceRow({ source, active, opening, fetching, problem, onChoose }: { source: Source; active: boolean; opening: boolean; fetching: string | null; problem: string | null; onChoose: () => void }) {
  const blocked = source.action === 'none' || source.playability === 'unsupported';
  const name = source.fileName ?? source.title;
  const failed = !!problem && !fetching && source.action === 'play';
  const status = failed ? { text: 'Did not work', dot: 'bg-danger' } : statusOf(source, fetching);
  const Icon = opening || fetching ? LoaderCircle : source.action === 'prepare' ? CloudDownload : Play;
  return (
    <li className={cn('relative flex items-stretch border-t border-line transition-colors', active ? 'bg-raised before:absolute before:inset-y-0 before:left-0 before:w-0.5 before:bg-action' : 'hover:bg-white/5')}>
      <button type="button" onClick={onChoose} disabled={blocked || opening || !!fetching} aria-current={active} className="flex min-w-0 grow items-center gap-3 px-3.5 py-4 text-left disabled:cursor-default sm:gap-4">
        <FormattedText formatted={source.formatted} dim={blocked}>
          <span className="mt-2.5 flex flex-wrap items-center gap-x-2 text-[13px] leading-snug text-faint">
            <span className="flex items-center gap-1.5 text-soft"><span aria-hidden className={cn('size-1.5 shrink-0 rounded-full', status.dot)} />{status.text}</span>
            <span aria-hidden>·</span><span>{list([source.addonName, ...source.alsoFrom])}</span>
            {source.score !== 0 && <><span aria-hidden>·</span><span>{source.score} points</span></>}
          </span>
          {(problem ?? source.note) && <span className={cn('mt-1 block text-[13px] leading-snug', failed ? 'text-danger' : problem || source.playability !== 'playable' ? AMBER : 'text-faint')}>{problem ?? source.note}</span>}
        </FormattedText>
        {!blocked && <Icon aria-hidden className={cn('size-5 shrink-0', Icon === LoaderCircle && 'animate-spin', Icon === Play && 'fill-current', active ? 'text-ink' : 'text-soft')} />}
      </button>
      {source.action === 'play' && (
        <Tooltip label="Copy link for VLC"><button type="button" onClick={() => void copyLink(source)} aria-label={`Copy link to ${name}`} className="grid w-11 shrink-0 place-items-center text-faint transition hover:text-ink"><Copy className="size-4.5" /></button></Tooltip>
      )}
    </li>
  );
}

/** Shows how each add-on is doing, and filters by it when chosen. */
function AddonChips({ reports, total, value, onChange }: { reports: AddonReport[]; total: number; value: string; onChange: (id: string) => void }) {
  const chip = 'inline-flex h-9 items-center gap-2 border px-3.5 text-sm font-medium transition disabled:cursor-default';
  const look = (on: boolean) => (on ? 'border-ink bg-ink text-ground' : 'border-field text-soft enabled:hover:border-ink enabled:hover:text-ink');
  return (
    <div role="radiogroup" aria-label="Add-on" className="flex flex-wrap gap-2">
      <button type="button" role="radio" aria-checked={value === 'all'} onClick={() => onChange('all')} className={cn(chip, look(value === 'all'))}>All <span className="opacity-60">{total}</span></button>
      {reports.map((report) => {
        const failed = report.status === 'error' || report.status === 'timeout';
        return (
          <button key={report.addonId} type="button" role="radio" aria-checked={value === report.addonId} disabled={!report.count} onClick={() => onChange(report.addonId)} className={cn(chip, look(value === report.addonId), report.status === 'skipped' && 'opacity-50')}>
            {report.name}
            {report.status === 'pending' || report.status === 'waiting' ? <LoaderCircle role="status" aria-label={report.status === 'pending' ? 'Searching' : 'Waiting its turn'} className={cn('size-3.5 animate-spin', report.status === 'waiting' && 'opacity-40')} />
              : failed ? <CircleAlert role="img" aria-label="Failed" className="size-4 text-danger" />
              : <span className="opacity-60">{report.status === 'skipped' ? '–' : report.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** Nobody was asked, so say what is missing and take a link right here. */
function NoAddons() {
  const [link, setLink] = useState<string | null>(null);
  const { me, main } = useProfile();
  if (!me?.main) return <div className="max-w-lg py-2"><h3 className="display text-xl">No add-ons switched on</h3><p className="mt-2 leading-relaxed text-soft">Sofiflix has no films of its own. {main?.name ?? 'The main profile'} can add the ones that tell it where to find them.</p></div>;
  return (
    <div className="max-w-lg py-2">
      <h3 className="display text-xl">No add-ons switched on</h3>
      <p className="mt-2 leading-relaxed text-soft">Sofiflix has no films of its own. Add-ons tell it where to find them, and you have none switched on. Paste the link of an add-on you use:</p>
      <div className="mt-4"><LinkForm busy={false} action="Add" onSubmit={setLink} /></div>
      <p className="mt-4 text-[15px] text-soft">Or <Link to="/engine/addons" className="link">look through the marketplace</Link>.</p>
      {link && <InstallDialog link={link} name="Add-on" onClose={() => setLink(null)} onAdded={() => setLink(null)} />}
    </div>
  );
}

function Nothing({ result, removed, onShowAll }: { result: DiscoveryResult; removed: number; onShowAll: () => void }) {
  const service = useEngineState().data?.services.some((entry) => entry.connected);
  const main = useProfile().me?.main;
  const { reports } = result;
  const answered = reports.filter((report) => report.status === 'ok' || report.status === 'empty');
  const settings = main && <Button variant="primary" asChild><Link to="/engine/addons">Manage add-ons</Link></Button>;
  if (!removed && !reports.length) return <NoAddons />;
  const [title, text, action] = removed
    ? ['Your filters leave everything out', `${removed} ${removed === 1 ? 'source was' : 'sources were'} found: ${reasons(result)}.`, <div key="all" className="flex flex-wrap gap-2"><Button variant="primary" onClick={onShowAll}>Show them anyway</Button>{main && <Button variant="ghost" asChild><Link to="/engine/filters">Change filters</Link></Button>}</div>] as const
    : !answered.length
      ? ['Nobody could answer', 'Your add-ons failed or do not cover this title. The reasons are below.', settings] as const
      : ['No sources found', `${list(answered.map((report) => report.name))} ${answered.length === 1 ? 'has' : 'have'} nothing for this title.${reports.length < 3 ? ' More add-ons would mean a better chance.' : ''}${service ? '' : ' Without a service, torrents that add-ons find cannot be opened.'}`, settings] as const;
  return <div className="py-2"><h3 className="display text-xl">{title}</h3><p className="mt-2 max-w-md leading-relaxed text-soft">{text}</p><div className="mt-5">{action}</div></div>;
}

const reasons = (result: DiscoveryResult) => result.removed.map(({ reason, count }) => `${reason} ${count}`).join(', ');

export function SourceList({ result, sources, error, searching, selected, opening, problems, onSelect, onRefresh, showingAll, onShowAll }: SourceListProps) {
  const main = useProfile().me?.main;
  const [filter, setFilter] = useState(NO_FILTER);
  const [sort, setSort] = useState<SourceSort>('best');
  const [rows, setRows] = useState(FIRST_ROWS);
  const prepare = usePrepare(onRefresh, onSelect);
  const change = (next: Partial<typeof filter>) => { setFilter((old) => ({ ...old, ...next })); setRows(FIRST_ROWS); };

  const files = useMemo(() => sources.filter((source) => source.action !== 'external'), [sources]);
  const sites = useMemo(() => sources.filter((source) => source.externalUrl !== null), [sources]);
  const resolutions = useMemo(() => [...new Set([...files].sort((a, b) => (b.resolution ?? 0) - (a.resolution ?? 0)).map((source) => qualityLabel(source.resolution)))], [files]);
  const languages = useMemo(() => [...new Set(files.flatMap((source) => source.languages))].filter((code) => code !== 'multi').sort((a, b) => languageLabel(a).localeCompare(languageLabel(b))), [files]);
  const reports = result?.reports ?? [];
  // A filter for something no longer listed counts as off.
  const active = {
    resolution: resolutions.includes(filter.resolution) ? filter.resolution : 'all', language: languages.includes(filter.language) ? filter.language : 'all',
    addon: reports.some((report) => report.addonId === filter.addon && report.count) ? filter.addon : 'all',
  };
  const addonName = reports.find((report) => report.addonId === active.addon)?.name;
  const shown = sortSources(filterSources(files, active, addonName), sort);
  const shownSites = filterSources(sites, { ...NO_FILTER, addon: active.addon }, addonName);
  const troubles = reports.filter((report) => report.message);
  const removed = result?.removed.reduce((sum, entry) => sum + entry.count, 0) ?? 0;

  if (error && !result) return <ErrorState error={error} onRetry={onRefresh} className="py-2" />;
  if (!result) return <div aria-busy role="status" aria-label="Looking for sources" className="space-y-2.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>;

  return (
    <div className="@container" aria-busy={searching}>
      {reports.length > 0 && <AddonChips reports={reports} total={sources.length} value={active.addon} onChange={(addon) => change({ addon })} />}
      {files.length > 1 && (
        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          {resolutions.length > 1 && <div className="no-scrollbar max-w-full overflow-x-auto"><Segmented label="Resolution" value={active.resolution} onChange={(resolution) => change({ resolution })} options={[{ value: 'all', label: 'All' }, ...resolutions.map((label) => ({ value: label, label }))]} /></div>}
          {languages.length > 0 && <Select label="Language" value={active.language} onChange={(language) => change({ language })} options={[{ value: 'all', label: 'Any language' }, ...languages.map((code) => ({ value: code, label: languageLabel(code) }))]} />}
          <Select label="Sort by" value={sort} onChange={setSort} options={Object.entries(SORTS).map(([value, label]) => ({ value: value as SourceSort, label }))} />
        </div>
      )}
      {result.renumbered && <p className="mt-4 text-[13px] text-faint">Add-ons count this episode as {episodeCode(result.renumbered.season, result.renumbered.episode)}, so that is what they were asked for.</p>}

      <div className="mt-4">
        {shown.length > 0 && (
          <ul className="border-b border-line">
            {shown.slice(0, rows).map((source) => (
              <SourceRow key={source.ref} source={source} active={source.ref === selected} opening={source.ref === opening} fetching={prepare.progress(source.ref)} problem={problems.get(source.ref)?.message ?? null} onChoose={() => (source.action === 'prepare' ? void prepare.start(source) : onSelect(source))} />
            ))}
          </ul>
        )}
        {shown.length > rows && <Button className="mt-3 w-full" onClick={() => setRows((old) => old + FIRST_ROWS)}>Show more, {shown.length - rows} left</Button>}
        {!shown.length && files.length > 0 && !(active.addon !== 'all' && shownSites.length) && <div className="py-2"><p className="text-soft">Nothing matches these filters.</p><Button className="mt-4" size="sm" onClick={() => setFilter(NO_FILTER)}>Clear filters</Button></div>}
        {searching && !files.length && <div role="status" aria-label="Looking for sources" className="space-y-2.5">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>}
        {!searching && !files.length && !sites.length && <Nothing result={result} removed={removed} onShowAll={() => onShowAll(true)} />}
        {!searching && !files.length && sites.length > 0 && <p className="max-w-md leading-relaxed text-soft">None of your add-ons has a file for this title. These sites offer it:</p>}
      </div>

      {shownSites.length > 0 && (
        <section className={cn(files.length > 0 && 'mt-8')}>
          {files.length > 0 && <h3 className="display text-xl">On other sites</h3>}
          <ul className="mt-4 flex flex-wrap gap-2">
            {shownSites.map((source) => (
              <li key={source.ref}>
                <a href={source.externalUrl!} target="_blank" rel="noreferrer" className="flex items-center gap-2.5 border border-line px-3.5 py-2.5 transition hover:border-ink">
                  <span><span className="block text-[15px] leading-snug font-medium">{source.title}</span>{source.note && <span className="block text-[13px] text-faint">{source.note}</span>}</span><ExternalLink aria-hidden className="size-4 text-faint" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(result.duplicates > 0 || removed > 0 || showingAll) && (files.length > 0 || sites.length > 0) && (
        <p className="mt-5 text-[13px] leading-relaxed text-faint">
          {showingAll ? 'Showing everything that was found. ' : removed > 0 && `Left out ${removed}: ${reasons(result)}. `}
          {(removed > 0 || showingAll) && <button type="button" onClick={() => onShowAll(!showingAll)} className="link mr-1.5">{showingAll ? 'Use my filters' : 'Show them'}</button>}
          {result.duplicates > 0 && `Merged ${result.duplicates} ${result.duplicates === 1 ? 'duplicate' : 'duplicates'}.`}
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!searching && <Button size="sm" variant="ghost" className="-ml-4" onClick={onRefresh}><RefreshCw />Look again</Button>}
        {main && <Button size="sm" variant="ghost" asChild><Link to="/engine/about">Engine: {result.config}</Link></Button>}
      </div>
      {(troubles.length > 0 || result.warnings.length > 0 || !!error) && (
        <ul className="mt-3 space-y-1.5 text-[13px] leading-snug text-faint">
          {!!error && <li className={AMBER}>The search was cut short. {messageOf(error)}</li>}
          {result.warnings.map((warning) => <li key={warning} className={AMBER}>{warning}</li>)}
          {troubles.map((report) => <li key={report.addonId}><span className="font-medium text-soft">{report.name}</span> <span className={cn(report.status !== 'skipped' && 'text-danger')}>{report.message}</span></li>)}
        </ul>
      )}
    </div>
  );
}
