import type { EnginePayload, ServiceInfo } from '@sofiflix/shared';
import { ExternalLink, RefreshCw } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { FormError, Group, HealthLine } from '@/components/settings';
import { Skeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { Input, Switch } from '@/components/ui/form';
import { Confirm } from '@/components/ui/overlay';
import { SortableList } from '@/components/ui/sortable';
import { api } from '@/lib/api';
import { useEngineAction, useEngineState, useSection, useServiceAccount } from '@/lib/queries';
import { arrange, cn, formatDate } from '@/lib/utils';

function KeyForm({ service, onDone }: { service: ServiceInfo; onDone?: () => void }) {
  const [key, setKey] = useState('');
  const save = useEngineAction(() => api<EnginePayload>(`/engine/services/${service.id}`, { method: 'PUT', body: { key: key.trim() } }), { success: `${service.name} connected`, inlineError: true });
  return (
    <>
      <form className="flex flex-wrap gap-2.5" onSubmit={(event) => { event.preventDefault(); save.mutate(undefined, { onSuccess: () => { setKey(''); onDone?.(); } }); }}>
        <Input type="password" autoComplete="off" value={key} onChange={(event) => setKey(event.target.value)} aria-label={`${service.name} ${service.keyLabel}`} placeholder={`Paste your ${service.keyLabel}`} className="min-w-56 flex-1" />
        <Button type="submit" variant="primary" disabled={!key.trim() || save.isPending}>{save.isPending ? 'Checking' : service.connected ? 'Replace key' : 'Connect'}</Button>
      </form>
      <FormError error={save.error} />
      <p className="mt-3 text-sm leading-relaxed text-faint">
        <a href={service.keyUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 link">Where to find it<ExternalLink aria-hidden className="size-3.5" /></a>
        <span className="ml-2">The key is checked with {service.name}, stored encrypted, and never sent back to the browser.</span>
      </p>
    </>
  );
}

function Account({ service }: { service: ServiceInfo }) {
  const { data, isPending } = useServiceAccount(service.id, true);
  if (isPending) return <Skeleton className="mt-4 h-10 max-w-sm" />;
  if (!data || (!data.plan && !data.username)) return null;
  const facts: [string, ReactNode][] = [
    ...(data.plan ? [['Plan', data.plan] as [string, ReactNode]] : []),
    ...(data.premiumUntil ? [['Paid until', formatDate(data.premiumUntil)] as [string, ReactNode]] : []),
    ...(data.used !== null ? [['Fair use', `${Math.round(data.used * 100)}% used`] as [string, ReactNode]] : []),
    ...(data.username ? [['Account', data.username] as [string, ReactNode]] : []),
  ];
  return <dl className="mt-4 flex flex-wrap gap-x-8 gap-y-3 text-[15px]">{facts.map(([name, value]) => <div key={name}><dt className="text-[13px] text-faint">{name}</dt><dd className="mt-0.5">{value}</dd></div>)}</dl>;
}

function ServiceCard({ service, enabled, handle, onToggle }: { service: ServiceInfo; enabled: boolean; handle: ReactNode; onToggle: (enabled: boolean) => void }) {
  const [form, setForm] = useState(false);
  const account = useServiceAccount(service.id, service.connected);
  const remove = useEngineAction(() => api<EnginePayload>(`/engine/services/${service.id}`, { method: 'DELETE' }), { success: `${service.name} disconnected` });
  return (
    <div className="flex gap-2 border border-line bg-ground py-4 pr-4.5 pl-2">
      {handle}
      <div className="min-w-0 grow pt-1.5">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className={cn('text-lg leading-tight font-medium', service.connected && !enabled && 'text-faint')}>{service.name}</h3>
            <p className="mt-1.5 max-w-lg text-[15px] leading-relaxed text-soft">{service.description}</p>
          </div>
          {service.connected ? <Switch label={`Use ${service.name}`} checked={enabled} onChange={onToggle} /> : !form && <Button size="sm" onClick={() => setForm(true)}>Connect</Button>}
        </div>
        {service.connected && (
          <>
            <Account service={service} />
            <div className="mt-4 flex flex-wrap items-center gap-x-1 gap-y-2">
              <HealthLine health={service.health} off={!enabled && 'Switched off'} className="mr-auto" />
              <Button variant="ghost" size="sm" disabled={account.isFetching} onClick={() => void account.refetch()}><RefreshCw className={cn(account.isFetching && 'animate-spin')} />Test</Button>
              <Button variant="ghost" size="sm" aria-expanded={form} onClick={() => setForm(!form)}>Replace key</Button>
              <Confirm title={`Disconnect ${service.name}?`} description="Sofiflix deletes the key. Sources that need this service can no longer be opened until you connect it again." action="Disconnect" onConfirm={() => remove.mutate()}>{(ask) => <Button variant="ghost" size="sm" onClick={ask}>Disconnect</Button>}</Confirm>
            </div>
          </>
        )}
        {service.connected && !service.checksCache && <p className="mt-3 text-sm leading-relaxed text-faint">Sofiflix finds out whether it has a file when you choose the source, and offers to fetch it if not.</p>}
        {form && <div className="mt-4"><KeyForm service={service} onDone={() => setForm(false)} /></div>}
      </div>
    </div>
  );
}

export function Services() {
  const { data } = useEngineState();
  const [entries, save] = useSection('services');
  const info = (id: string) => data!.services.find((service) => service.id === id)!;
  return (
    <>
      <Group title="Services" description="A service turns a torrent that an add-on found into a file you can watch. When several have the same file, the highest one here opens it. Add-ons and services are separate: you can use either without the other.">
        <SortableList items={entries} idOf={(entry) => entry.id} nameOf={(entry) => info(entry.id).name} onMove={(order) => save((now) => arrange(now, order))}>
          {(entry, handle) => <ServiceCard service={info(entry.id)} enabled={entry.enabled} handle={handle} onToggle={(enabled) => save((now) => now.map((other) => (other.id === entry.id ? { ...other, enabled } : other)))} />}
        </SortableList>
      </Group>
    </>
  );
}
