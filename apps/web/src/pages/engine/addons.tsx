import type { AddonEntry, AddonInfo, EnginePayload, MediaType } from '@sofiflix/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FormError, Group, HealthLine, Setting, Tag } from '@/components/settings';
import { ErrorState, Skeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Segmented, Select, Switch, TextField } from '@/components/ui/form';
import { Confirm, Tooltip } from '@/components/ui/overlay';
import { SortableList } from '@/components/ui/sortable';
import { api } from '@/lib/api';
import { useEngineAction, useEngineState, useSection } from '@/lib/queries';
import { arrange, cn } from '@/lib/utils';
import { LinkForm } from './install';
import { ManifestFacts, OptionFields } from './manifest';
import { Marketplace } from './marketplace';

const SECONDS = [3, 5, 8, 10, 15, 20, 30, 45, 60];
const secondsLabel = (seconds: number) => `${seconds} seconds`;

/** Its answers to its own questions, or its link when it is set up elsewhere. */
function OwnSettings({ addon }: { addon: AddonInfo }) {
  const setup = useQuery({ queryKey: ['addon-setup', addon.id], queryFn: () => api<{ values: Record<string, string>; setupUrl: string | null }>(`/engine/addons/${addon.id}/setup`), staleTime: 0, gcTime: 0 });
  const [draft, setDraft] = useState<Record<string, string> | null>(null);
  const change = useEngineAction((body: { link: string } | { values: Record<string, string> }) => api<EnginePayload>(`/engine/addons/${addon.id}`, { method: 'PUT', body }), { success: `${addon.name} updated`, inlineError: true });
  if (setup.error) return <ErrorState error={setup.error} onRetry={() => void setup.refetch()} className="py-0" />;
  if (!setup.data) return <Skeleton className="h-24" />;
  const { setupUrl } = setup.data;
  return (
    <>
      {addon.options.length > 0 ? (
        <form className="max-w-md" onSubmit={(event) => { event.preventDefault(); change.mutate({ values: draft ?? setup.data.values }, { onSuccess: () => { setDraft(null); void setup.refetch(); } }); }}>
          <OptionFields options={addon.options} values={draft ?? setup.data.values} saved onChange={setDraft} />
          <Button type="submit" className="mt-4" variant="primary" disabled={!draft || change.isPending}>{change.isPending ? 'Checking' : 'Save settings'}</Button>
        </form>
      ) : (
        <>
          <p className="mb-3 max-w-lg text-sm leading-relaxed text-faint">{setupUrl ? 'This add-on is set up on its own page. Change it there, then paste the new link here.' : 'If the add-on has moved, paste its new link. Its place in the list and its settings stay.'} The link you gave before is stored encrypted and not shown.</p>
          {setupUrl && <Button size="sm" className="mb-3" asChild><a href={setupUrl} target="_blank" rel="noreferrer">Open its settings<ExternalLink /></a></Button>}
          <LinkForm busy={change.isPending} action="Replace link" onSubmit={(link) => change.mutate({ link })} />
        </>
      )}
      <FormError error={change.error} />
    </>
  );
}

/** Which of the two kinds to use, when the add-on has both. Null stands for both. */
function Both<T extends string>({ label, options, value, onChange }: { label: string; options: [T, string][]; value: T[] | null; onChange: (value: T[] | null) => void }) {
  const current = value === null || value.length !== 1 ? 'both' : value[0]!;
  return <Segmented label={label} value={current} onChange={(next) => onChange(next === 'both' ? null : [next as T])} options={[{ value: 'both', label: 'Both' }, ...options.map(([key, name]) => ({ value: key as string, label: name }))]} />;
}

function AddonSettings({ entry, addon, usual, onChange }: { entry: AddonEntry; addon: AddonInfo; usual: number; onChange: (changes: Partial<AddonEntry>) => void }) {
  const has = (name: string) => addon.resources.find((resource) => resource.name === name);
  const covers = (type: string) => ['stream', 'subtitles'].some((name) => { const resource = has(name); return !!resource && (resource.types ?? addon.types).includes(type); });
  return (
    <div className="mt-5 space-y-8">
      <div>
        <Setting label="Name" help="What you want to call it in the list of sources."><TextField aria-label="Name" value={entry.name ?? addon.name} maxLength={60} onCommit={(name) => onChange({ name: name && name !== addon.name ? name : null })} className="w-56" /></Setting>
        {has('stream') && has('subtitles') && <Setting label="Use it for"><Both label="Use it for" options={[['stream', 'Streams'], ['subtitles', 'Subtitles']]} value={entry.resources} onChange={(resources) => onChange({ resources })} /></Setting>}
        {covers('movie') && covers('series') && <Setting label="Ask it about"><Both<MediaType> label="Ask it about" options={[['movie', 'Films'], ['tv', 'Shows']]} value={entry.types} onChange={(types) => onChange({ types })} /></Setting>}
        <Setting label="Time limit" help="Slower than this and it is left out. The others are shown meanwhile.">
          <Select label="Time limit" value={entry.timeoutMs === null ? 'usual' : String(entry.timeoutMs)} onChange={(value) => onChange({ timeoutMs: value === 'usual' ? null : Number(value) })} options={[{ value: 'usual', label: `Same as others (${usual / 1000} s)` }, ...SECONDS.map((seconds) => ({ value: String(seconds * 1000), label: secondsLabel(seconds) }))]} />
        </Setting>
        {has('stream') && (
          <>
            <Setting label="Place in the list" help="Puts its sources above or below all others, whatever the sorting says."><Segmented label="Place in the list" value={entry.pin ?? 'none'} onChange={(pin) => onChange({ pin: pin === 'none' ? null : pin as 'top' | 'bottom' })} options={[{ value: 'none', label: 'Sorted' }, { value: 'top', label: 'Top' }, { value: 'bottom', label: 'Bottom' }]} /></Setting>
            <Setting label="Skip filters" help="Shows everything it returns, even what your filters and limits would leave out."><Switch label="Skip filters" checked={entry.passthrough} onChange={(passthrough) => onChange({ passthrough })} /></Setting>
            <Setting label="Keep its own text" help="Shows its sources the way it writes them, instead of using your format."><Switch label="Keep its own text" checked={entry.ownText} onChange={(ownText) => onChange({ ownText })} /></Setting>
          </>
        )}
      </div>
      <div><h4 className="mb-3 text-lg font-medium">{addon.options.length ? 'Its own settings' : 'Its link'}</h4><OwnSettings addon={addon} /></div>
      <div><h4 className="mb-3 text-lg font-medium">From its manifest</h4><ManifestFacts manifest={addon} /></div>
    </div>
  );
}

function AddonCard({ entry, addon, usual, handle, onChange, onRemove }: { entry: AddonEntry; addon: AddonInfo; usual: number; handle: ReactNode; onChange: (changes: Partial<AddonEntry>) => void; onRemove: () => void }) {
  const [open, setOpen] = useState(false);
  const check = useEngineAction(() => api<EnginePayload>(`/engine/addons/${addon.id}/check`, { method: 'POST' }));
  const name = entry.name ?? addon.name;
  const offers = (resource: 'stream' | 'subtitles') => addon.resources.some((other) => other.name === resource) && (entry.resources === null || entry.resources.includes(resource));
  const types = entry.types ?? (['movie', 'tv'] as const).filter((type) => addon.types.length === 0 || addon.types.includes(type === 'tv' ? 'series' : 'movie'));
  return (
    <div className="flex gap-2 border border-line bg-ground py-4 pr-4.5 pl-2">
      {handle}
      <div className="min-w-0 grow pt-1.5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className={cn('text-lg leading-tight font-medium', !entry.enabled && 'text-faint')}>{name}{entry.name && entry.name !== addon.name && <span className="ml-2 text-sm font-normal text-faint">{addon.name}</span>}</h3>
            {addon.description && <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-faint">{addon.description}</p>}
          </div>
          <Switch label={`Use ${name}`} checked={entry.enabled} onChange={(enabled) => onChange({ enabled })} />
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-1 gap-y-2">
          <div className="mr-auto flex flex-wrap items-center gap-x-4 gap-y-2">
            <HealthLine health={addon.health} off={!entry.enabled && 'Switched off'} />
            <span className="flex flex-wrap gap-1.5">{offers('stream') && <Tag>Streams</Tag>}{offers('subtitles') && <Tag>Subtitles</Tag>}{types.length === 1 && <Tag>{types[0] === 'movie' ? 'Films only' : 'Shows only'}</Tag>}</span>
          </div>
          <div className="ml-auto flex items-center gap-1 max-sm:-mr-3">
            <Tooltip label="Check now"><Button variant="ghost" size="icon-sm" aria-label={`Check ${name}`} disabled={check.isPending} onClick={() => check.mutate()}><RefreshCw className={cn(check.isPending && 'animate-spin')} /></Button></Tooltip>
            <Confirm title={`Remove ${name}?`} description="Sofiflix stops asking it. Its link stays encrypted with your earlier versions, so you can go back, until you clear those under About." action="Remove" onConfirm={onRemove}>
              {(ask) => <Tooltip label="Remove"><Button variant="ghost" size="icon-sm" aria-label={`Remove ${name}`} onClick={ask}><Trash2 /></Button></Tooltip>}
            </Confirm>
            <Button variant="ghost" size="sm" aria-expanded={open} aria-label={`Settings for ${name}`} onClick={() => setOpen(!open)}>Settings<ChevronDown className={cn('transition', open && 'rotate-180')} /></Button>
          </div>
        </div>
        {open && <AddonSettings entry={entry} addon={addon} usual={usual} onChange={onChange} />}
      </div>
    </div>
  );
}

export function Addons() {
  const { data } = useEngineState();
  const [entries, save] = useSection('addons');
  const [timeoutMs, setTimeoutMs] = useSection('timeoutMs');
  const info = (id: string) => data!.addons.find((addon) => addon.id === id);
  return (
    <>
      <Group title="Your add-ons" description="When you press Play, all of these are asked at the same time. Drag them into the order you trust them: it decides which copy is kept when two add-ons find the same file.">
        {entries.length ? (
          <SortableList items={entries} idOf={(entry) => entry.id} nameOf={(entry) => entry.name ?? info(entry.id)?.name ?? 'add-on'} onMove={(order) => save((now) => arrange(now, order))}>
            {(entry, handle) => {
              const addon = info(entry.id);
              return addon ? <AddonCard entry={entry} addon={addon} usual={timeoutMs} handle={handle} onChange={(changes) => save((now) => now.map((other) => (other.id === entry.id ? { ...other, ...changes } : other)))} onRemove={() => save((now) => now.filter((other) => other.id !== entry.id))} /> : null;
            }}
          </SortableList>
        ) : <p className="border border-dashed border-field p-6 leading-relaxed text-soft">No add-ons yet, so there is nobody to ask for sources. Add one from the marketplace below, or by its link.</p>}
        <div className="mt-6"><Setting label="Time limit for all" help="Add-ons with a limit of their own ignore this one."><Select label="Time limit for all" value={String(timeoutMs)} onChange={(value) => setTimeoutMs(() => Number(value))} options={[...new Set([...SECONDS, timeoutMs / 1000])].sort((a, b) => a - b).map((seconds) => ({ value: String(seconds * 1000), label: secondsLabel(seconds) }))} /></Setting></div>
      </Group>
      <Marketplace />
    </>
  );
}
