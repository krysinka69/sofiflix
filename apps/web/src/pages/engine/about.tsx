import type { ConfigSummary, ConfigVersion, EnginePayload, ImportResult } from '@sofiflix/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, CopyPlus, Download, Trash2, Upload } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { FormError, Group, HealthLine, Notice, Setting } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/ui/form';
import { Confirm, Tooltip } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { useEngineAction, useEngineState, useSettings } from '@/lib/queries';
import { cn, formatDate } from '@/lib/utils';

const count = (number: number, one: string, many: string) => `${number || 'no'} ${number === 1 ? one : many}`;

/** The three things a search needs, in the order they are needed. */
function QuickSetup({ engine }: { engine: EnginePayload }) {
  const settings = useSettings();
  const { config } = engine.active;
  const addons = config.addons.filter((entry) => entry.enabled && engine.addons.find((addon) => addon.id === entry.id)?.resources.some((resource) => resource.name === 'stream'));
  const services = config.services.filter((entry) => entry.enabled && engine.services.find((service) => service.id === entry.id)?.connected);
  const steps: { done: boolean; title: string; text: string; to: string; action: string }[] = [
    { done: !!settings.data?.tmdb.configured, title: 'Catalogue', text: 'Add-ons are asked by a title’s IMDb number, which comes from TMDB.', to: '/settings/catalogue', action: 'Add a TMDB key' },
    { done: services.length > 0, title: 'Service', text: 'Opens the torrents that add-ons find. Without one, only direct links play.', to: '/engine/services', action: 'Connect a service' },
    { done: addons.length > 0, title: 'Add-ons', text: 'They tell Sofiflix where films and shows are. Without one, it finds nothing to play.', to: '/engine/addons', action: 'Add an add-on' },
  ];
  const ready = steps.every((step) => step.done);
  return (
    <ol className="space-y-1">
      {steps.map((step) => (
        <li key={step.title} className="flex items-center gap-4 border-t border-line py-3.5 first:border-0">
          <span aria-hidden className={cn('grid size-7 shrink-0 place-items-center border', step.done ? 'border-ink bg-ink text-ground' : 'border-field')}>{step.done && <Check className="size-4" strokeWidth={3} />}</span>
          <div className="min-w-0 grow"><p className="font-medium">{step.title}<span className="sr-only">{step.done ? ', done' : ', still to do'}</span></p><p className="text-sm leading-relaxed text-faint">{step.text}</p></div>
          {!step.done && <Button size="sm" asChild><Link to={step.to}>{step.action}</Link></Button>}
        </li>
      ))}
      {ready && <li className="border-t border-line pt-4 text-[15px] text-soft">Everything is in place. <Link to="/movies" className="link">Pick a film</Link> and press Play to see your sources.</li>}
    </ol>
  );
}

function Status({ engine }: { engine: EnginePayload }) {
  const { config } = engine.active;
  const addons = config.addons.filter((entry) => entry.enabled);
  const services = engine.services.filter((service) => service.connected && config.services.some((entry) => entry.id === service.id && entry.enabled));
  const rules = [...Object.values(config.filters.attributes), config.filters.keywords, config.filters.patterns].filter((rule) => rule.require.length || rule.exclude.length || rule.keep.length).length;
  const troubles = [...services, ...addons.flatMap((entry) => engine.addons.filter((addon) => addon.id === entry.id))].filter(({ health }) => health.state === 'down' || health.state === 'degraded');
  return (
    <>
      <p className="max-w-xl text-lg leading-relaxed text-soft">
        <span className="text-ink">{engine.active.name}</span> asks <Link to="/engine/addons" className="link">{count(addons.length, 'add-on', 'add-ons')}</Link> and opens files with <Link to="/engine/services" className="link">{services.length ? services.map((service) => service.name).join(', ') : 'no service'}</Link>.
        {' '}It uses <Link to="/engine/filters" className="link">{count(rules, 'filter', 'filters')}</Link> and sorts by <Link to="/engine/sorting" className="link">{count(config.sorting.rules.length, 'rule', 'rules')}</Link>.
      </p>
      {troubles.length > 0 && <ul className="mt-5 space-y-2">{troubles.map(({ id, name, health }) => <li key={id} className="flex flex-wrap items-center gap-x-3"><span className="font-medium">{name}</span><HealthLine health={health} /></li>)}</ul>}
    </>
  );
}

function Configuration({ config, only }: { config: ConfigSummary; only: boolean }) {
  const send = (path: string, method: 'POST' | 'PATCH' | 'DELETE', body?: unknown) => api<EnginePayload>(`/engine/configs${path}`, { method, body });
  const rename = useEngineAction((name: string) => send(`/${config.id}`, 'PATCH', { name }));
  const activate = useEngineAction(() => send(`/${config.id}/activate`, 'POST'), { success: `Now using ${config.name}`, everything: true });
  const copy = useEngineAction(() => send('', 'POST', { name: `${config.name.slice(0, 50)} copy`, from: config.id }), { success: 'Copied. You are now editing the copy.', everything: true });
  const remove = useEngineAction(() => send(`/${config.id}`, 'DELETE'), { success: `${config.name} deleted` });
  return (
    <li className={cn('flex flex-wrap items-center gap-x-2 gap-y-2 relative border border-line p-3 pl-4', config.active && 'before:absolute before:-inset-y-px before:-left-px before:w-0.5 before:bg-action')}>
      <div className="min-w-44 grow">
        <TextField aria-label="Name of this configuration" value={config.name} maxLength={60} onCommit={(name) => name && rename.mutate(name)} className="h-9 border-transparent bg-transparent px-2 -ml-2 font-medium" />
        <p className="text-sm text-faint">{config.active ? 'In use' : 'Not in use'}, changed {formatDate(config.updatedAt, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}</p>
      </div>
      {!config.active && <Button size="sm" onClick={() => activate.mutate()}>Use this</Button>}
      <Tooltip label="Duplicate"><Button variant="ghost" size="icon-sm" aria-label={`Duplicate ${config.name}`} onClick={() => copy.mutate()}><CopyPlus /></Button></Tooltip>
      <Tooltip label="Export"><Button variant="ghost" size="icon-sm" asChild><a href={`/api/engine/configs/${config.id}/export`} download aria-label={`Export ${config.name}`}><Download /></a></Button></Tooltip>
      {!only && !config.active && <Confirm title={`Delete ${config.name}?`} description="Its settings and earlier versions are gone for good. Your services stay connected." action="Delete" onConfirm={() => remove.mutate()}>{(ask) => <Tooltip label="Delete"><Button variant="ghost" size="icon-sm" aria-label={`Delete ${config.name}`} onClick={ask}><Trash2 /></Button></Tooltip>}</Confirm>}
    </li>
  );
}

const REASONS: Record<string, string> = { edit: 'Before changes', restore: 'Before going back' };

function Versions({ id }: { id: string }) {
  const client = useQueryClient();
  const versions = useQuery({ queryKey: ['versions', id], queryFn: () => api<ConfigVersion[]>(`/engine/configs/${id}/versions`), staleTime: 0 });
  const restore = useEngineAction((version: number) => api<EnginePayload>(`/engine/configs/${id}/versions/${version}/restore`, { method: 'POST' }), { success: 'Went back to the earlier version', everything: true });
  const forget = useMutation({ mutationFn: () => api(`/engine/configs/${id}/versions`, { method: 'DELETE' }), onSuccess: () => client.invalidateQueries({ queryKey: ['versions'] }) });
  if (!versions.data?.length) return <p className="text-soft">There are none yet. One is kept each time you start changing something.</p>;
  return (
    <>
      <ul className="max-h-96 overflow-y-auto">
        {versions.data.map((version) => (
          <li key={version.id} className="flex items-center gap-4 border-t border-line py-2.5">
            <p className="min-w-0 grow text-[15px]">{REASONS[version.reason] ?? version.reason}<span className="ml-2 text-faint">{formatDate(version.createdAt, { weekday: 'short', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' })}, {count(version.addons, 'add-on', 'add-ons')}</span></p>
            <Button size="sm" variant="ghost" disabled={restore.isPending} onClick={() => restore.mutate(version.id)}>Go back to this</Button>
          </li>
        ))}
      </ul>
      <Confirm title="Clear earlier versions?" description="You can no longer go back. The stored links of add-ons you have removed are deleted too." action="Clear" onConfirm={() => forget.mutate()}>{(ask) => <Button size="sm" variant="ghost" className="mt-3 -ml-4" onClick={ask}><Trash2 />Clear earlier versions</Button>}</Confirm>
    </>
  );
}

function Import() {
  const [missing, setMissing] = useState<ImportResult['missing']>([]);
  const load = useEngineAction(async (file: File) => {
    let content: unknown;
    try { content = JSON.parse(await file.text()); } catch { throw new Error('This file is not a configuration.'); }
    const result = await api<ImportResult>('/engine/import', { method: 'POST', body: content });
    setMissing(result.missing);
    return result.payload;
  }, { success: 'Imported as a new configuration', inlineError: true, everything: true });
  return (
    <>
      <Setting label="Import a configuration" help="It is added next to yours and used from then on. Nothing is overwritten.">
        <Button asChild><label className="cursor-pointer focus-within:outline-2 focus-within:outline-focus"><Upload />{load.isPending ? 'Importing' : 'Choose a file'}<input type="file" accept="application/json,.json" className="sr-only" disabled={load.isPending} onChange={(event) => { const file = event.target.files?.[0]; if (file) load.mutate(file); event.target.value = ''; }} /></label></Button>
      </Setting>
      <FormError error={load.error} />
      {missing.length > 0 && <div className="mt-2 space-y-1.5"><p className="text-[15px]">These add-ons could not be connected. Add them again by their link:</p>{missing.map((addon) => <Notice key={`${addon.name} ${addon.host}`}>{addon.name} ({addon.host}): {addon.reason}</Notice>)}</div>}
    </>
  );
}

const STEPS: [title: string, text: ReactNode][] = [
  ['Ask', <>Your add-ons get the title’s IMDb or TMDB number, and for shows the season and episode. All are asked at once, each with its own time limit. One that fails or is slow holds nobody up.</>],
  ['Read', <>File names and descriptions are read for resolution, codecs, languages, size and release group.</>],
  ['Check', <>Services that can say so are asked which torrents they already hold.</>],
  ['Merge', <>Copies of the same file become one, opened by your highest service.</>],
  ['Filter', <>Your filters leave out what you do not want.</>],
  ['Sort and write', <>Your sorting puts the rest in order, limits cut the list, and your format decides how each source reads.</>],
  ['Open', <>Only when you choose a source is it opened, through its service or directly from the add-on.</>],
];

export function About() {
  const { data } = useEngineState();
  const engine = data!;
  return (
    <>
      <div className="mb-16"><Status engine={engine} /></div>
      <Group title="Setup"><QuickSetup engine={engine} /></Group>
      <Group title="Configurations" description="A configuration holds your add-ons and all settings here. Keep several, for example one for home and one for travelling. Changes are saved by themselves.">
        <ul className="-space-y-px">{engine.configs.map((config) => <Configuration key={config.id} config={config} only={engine.configs.length === 1} />)}</ul>
        <div className="mt-6"><Import /></div>
        <p className="mt-3 max-w-xl text-sm leading-relaxed text-faint">An exported file has no keys, and leaves out the links of add-ons that hold personal settings. It is safe to share.</p>
      </Group>
      <Group title="Earlier versions"><Versions id={engine.active.id} /></Group>
      <Group title="How it works" description="This is what happens between pressing Play and seeing the list.">
        <ol className="space-y-4">{STEPS.map(([title, text], index) => <li key={title} className="flex gap-4"><span className="w-5 shrink-0 pt-0.5 text-right text-sm text-faint">{index + 1}</span><p className="max-w-xl leading-relaxed text-soft"><span className="font-medium text-ink">{title}.</span> {text}</p></li>)}</ol>
        <p className="mt-6 max-w-xl text-sm leading-relaxed text-faint">Add-ons follow Stremio’s open protocol. Its <a href="https://stremio.github.io/stremio-addon-sdk/protocol.html" target="_blank" rel="noreferrer" className="link">documentation</a> explains how to write one.</p>
      </Group>
    </>
  );
}
