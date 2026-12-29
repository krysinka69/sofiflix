import type { MarketplaceEntry, MarketplacePayload } from '@sofiflix/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Group, Notice, Tag } from '@/components/settings';
import { ErrorState, Skeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, Select, Switch } from '@/components/ui/form';
import { Tooltip } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { useEngineState, useMarketplace, useSection } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { InstallDialog, LinkForm } from './install';
import { newId, RESOURCE_LABELS, TYPE_LABELS } from './labels';

const PAGE = 20;
const usable = (entry: MarketplaceEntry) => entry.resources.includes('stream') || entry.resources.includes('subtitles');

function EntryCard({ entry, installed, onLook }: { entry: MarketplaceEntry; installed: boolean; onLook: () => void }) {
  const kinds = entry.resources.filter((resource) => resource === 'stream' || resource === 'subtitles').map((resource) => RESOURCE_LABELS[resource]!);
  const types = entry.types.flatMap((type) => (type === 'movie' || type === 'series' ? [TYPE_LABELS[type]!] : []));
  return (
    <li className="-mt-px -ml-px flex flex-col border border-line p-5">
      <h4 className="text-lg leading-tight font-medium wrap-anywhere">{entry.name}</h4>
      <p className="mt-1 text-[13px] text-faint wrap-anywhere">{entry.host} · {entry.directory}</p>
      <p className="mt-2.5 line-clamp-3 text-sm leading-relaxed text-soft">{entry.description ?? 'It does not describe itself.'}</p>
      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <span className="flex flex-wrap gap-1.5">
          {[...(kinds.length ? kinds : ['Catalogue only']), ...types].map((tag) => <Tag key={tag}>{tag}</Tag>)}
          {entry.p2p && <Tag>Torrents</Tag>}{entry.configurationRequired && <Tag>Needs setup</Tag>}{entry.adult && <Tag>Adult</Tag>}
        </span>
        {installed ? <span className="flex h-9 shrink-0 items-center gap-1.5 text-sm text-faint"><Check aria-hidden className="size-4" />Added</span> : <Button size="sm" aria-label={`Look at ${entry.name}`} onClick={onLook}><Plus />Add</Button>}
      </div>
    </li>
  );
}

function Directories({ payload }: { payload: MarketplacePayload | undefined }) {
  const [directories, save] = useSection('directories');
  const [url, setUrl] = useState('');
  const change = (id: string, enabled: boolean) => save((now) => now.map((entry) => (entry.id === id ? { ...entry, enabled } : entry)));
  const add = () => {
    const address = url.trim();
    save((now) => [...now, { id: newId(), name: new URL(address).host, url: address, enabled: true }]);
    setUrl('');
  };
  const valid = URL.canParse(url.trim()) && url.trim().startsWith('https://') && !directories.some((entry) => entry.url === url.trim());
  return (
    <Group title="Where the marketplace comes from" description="Directories are public lists of add-ons. Sofiflix reads them live, so its own code contains none of the add-ons above. You can add any list in Stremio’s format.">
      <ul>
        {directories.map((directory) => {
          const state = payload?.directories.find((entry) => entry.id === directory.id);
          return (
            <li key={directory.id} className="flex items-center gap-4 border-t border-line py-3.5">
              <div className="min-w-0 grow">
                <p className="font-medium">{directory.name}{directory.enabled && state && !state.error && <span className="ml-2 text-sm font-normal text-faint tabular">{state.count} add-ons</span>}</p>
                <p className="mt-0.5 truncate text-sm text-faint">{directory.url}</p>
                {directory.enabled && state?.error && <Notice>{state.error}</Notice>}
              </div>
              <Tooltip label="Remove"><Button variant="ghost" size="icon-sm" aria-label={`Remove ${directory.name}`} onClick={() => save((now) => now.filter((entry) => entry.id !== directory.id))}><Trash2 /></Button></Tooltip>
              <Switch label={`Use ${directory.name}`} checked={directory.enabled} onChange={(enabled) => change(directory.id, enabled)} />
            </li>
          );
        })}
      </ul>
      <form className="mt-4 flex flex-wrap gap-2.5" onSubmit={(event) => { event.preventDefault(); if (valid) add(); }}>
        <Input type="url" value={url} onChange={(event) => setUrl(event.target.value)} aria-label="Directory address" placeholder="https://…/addons.json" className="min-w-56 flex-1" />
        <Button type="submit" disabled={!valid}>Add directory</Button>
      </form>
    </Group>
  );
}

export function Marketplace() {
  const market = useMarketplace();
  const client = useQueryClient();
  const engine = useEngineState();
  const refresh = useMutation({ mutationFn: () => api<MarketplacePayload>('/engine/marketplace?refresh=1'), onSuccess: (payload) => client.setQueryData(['marketplace'], payload) });
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('stream');
  const [type, setType] = useState('any');
  const [directory, setDirectory] = useState('any');
  const [rows, setRows] = useState(PAGE);
  const [open, setOpen] = useState<{ link: string; name: string } | null>(null);
  const [added, setAdded] = useState(0);
  const installed = useMemo(() => new Set(engine.data?.addons.map((addon) => `${addon.manifestId} ${addon.host}`)), [engine.data]);
  const entries = market.data?.entries;
  const directories = [...new Set(entries?.map((entry) => entry.directory))];
  const place = directories.includes(directory) ? directory : 'any';
  const shown = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return (entries ?? []).filter((entry) => {
      const text = `${entry.name} ${entry.description ?? ''} ${entry.host}`.toLowerCase();
      return words.every((word) => text.includes(word)) && (kind === 'any' || (kind === 'usable' ? usable(entry) : entry.resources.includes(kind))) && (type === 'any' || entry.types.includes(type)) && (place === 'any' || entry.directory === place);
    });
  }, [entries, search, kind, type, place]);
  const narrow = (set: (value: string) => void) => (value: string) => { set(value); setRows(PAGE); };

  return (
    <>
      <Group title="Marketplace" description="Add-ons that others have published. Look at one to see what its manifest says before you add it.">
        <div className="flex flex-wrap gap-2.5">
          <Input type="search" value={search} onChange={(event) => narrow(setSearch)(event.target.value)} aria-label="Search add-ons" placeholder="Search add-ons" className="min-w-52 flex-1" />
          <Select label="What they offer" value={kind} onChange={narrow(setKind)} options={[{ value: 'stream', label: 'Streams' }, { value: 'subtitles', label: 'Subtitles' }, { value: 'catalog', label: 'Catalogues' }, { value: 'any', label: 'Everything' }]} />
          <Select label="What they cover" value={type} onChange={narrow(setType)} options={[{ value: 'any', label: 'Films and shows' }, { value: 'movie', label: 'Films' }, { value: 'series', label: 'Shows' }]} />
          {directories.length > 1 && <Select label="Directory" value={place} onChange={narrow(setDirectory)} options={[{ value: 'any', label: 'All directories' }, ...directories.map((name) => ({ value: name, label: name }))]} />}
          <Tooltip label="Read the directories again"><Button size="icon" aria-label="Read the directories again" disabled={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw className={cn(refresh.isPending && 'animate-spin')} /></Button></Tooltip>
        </div>
        <div className="mt-4">
          {market.error && !market.data ? <ErrorState error={market.error} onRetry={() => void market.refetch()} />
            : !market.data ? <div className="grid gap-3 sm:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-44" />)}</div>
            : (
              <>
                <p role="status" className="mb-3 text-sm text-faint">{shown.length} {shown.length === 1 ? 'add-on' : 'add-ons'}{kind === 'catalog' && '. Sofiflix takes its catalogue from TMDB, so those that only offer lists cannot be added.'}</p>
                <ul className="grid pt-px pl-px sm:grid-cols-2">
                  {shown.slice(0, rows).map((entry) => <EntryCard key={`${entry.directory} ${entry.link}`} entry={entry} installed={installed.has(`${entry.manifestId} ${entry.host}`)} onLook={() => setOpen({ link: entry.link, name: entry.name })} />)}
                </ul>
                {!shown.length && <p className="max-w-lg leading-relaxed text-soft">Nothing here fits. Look at everything instead of only {RESOURCE_LABELS[kind]?.toLowerCase() ?? 'these'}, or add it by its link below.</p>}
                {shown.length > rows && <Button className="mt-3 w-full" onClick={() => setRows(rows + PAGE)}>Show more, {shown.length - rows} left</Button>}
              </>
            )}
        </div>
      </Group>
      <Group title="Add by link" description="Any add-on that follows Stremio’s protocol works, listed or not. Paste the address of its manifest, or the install link from its settings page.">
        {/* The key empties the field once its add-on is in. */}
        <LinkForm key={added} busy={false} action="Read manifest" onSubmit={(link) => setOpen({ link, name: 'Add-on' })} />
      </Group>
      <Directories payload={market.data} />
      {open && <InstallDialog key={open.link} link={open.link} name={open.name} onClose={() => setOpen(null)} onAdded={() => { setOpen(null); setAdded(added + 1); }} />}
    </>
  );
}
