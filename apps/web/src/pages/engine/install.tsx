import type { AddonPreview, EnginePayload } from '@sofiflix/shared';
import { useMutation } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ErrorState, Spinner } from '@/components/states';
import { FormError, Notice } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/form';
import { Dialog } from '@/components/ui/overlay';
import { api } from '@/lib/api';
import { useEngineAction } from '@/lib/queries';
import { ManifestFacts, OptionFields } from './manifest';

export function LinkForm({ busy, action, onSubmit }: { busy: boolean; action: string; onSubmit: (link: string) => void }) {
  const [link, setLink] = useState('');
  return (
    <form className="flex flex-wrap gap-2.5" onSubmit={(event) => { event.preventDefault(); onSubmit(link.trim()); }}>
      {/* The link can hold keys, so it is treated like a password. */}
      <Input type="password" autoComplete="off" value={link} onChange={(event) => setLink(event.target.value)} aria-label="Add-on link" placeholder="https://…/manifest.json" className="min-w-56 flex-1" />
      <Button type="submit" variant="primary" disabled={!link.trim() || busy}>{busy ? 'Reading' : action}</Button>
    </form>
  );
}

function Preview({ link, preview, onLink, onClose, onAdded }: { link: string; preview: AddonPreview; onLink: (link: string) => void; onClose: () => void; onAdded: () => void }) {
  const { manifest, problem, setupUrl, warnings, installed } = preview;
  const [values, setValues] = useState(preview.values);
  const add = useEngineAction(() => api<EnginePayload>('/engine/addons', { method: 'POST', body: { link, ...(manifest.options.length ? { values } : {}) } }), { success: `${manifest.name} added`, inlineError: true });
  return (
    <>
      {manifest.description && <p className="mb-5 leading-relaxed text-soft">{manifest.description}</p>}
      <ManifestFacts manifest={manifest} />
      {(warnings.length > 0 || problem) && <div className="mt-5 space-y-2">{warnings.map((warning) => <Notice key={warning}>{warning}</Notice>)}{problem && <Notice>{problem}</Notice>}</div>}
      {setupUrl && (
        <div className="mt-6 border border-line p-4.5">
          <p className="text-[15px] leading-relaxed text-soft">{problem ? 'Set it up on its own page, then paste the link it gives you.' : 'It also has a page with settings. Set it up there first if you need to, and paste the link it gives you.'}</p>
          <Button size="sm" className="my-3" asChild><a href={setupUrl} target="_blank" rel="noreferrer">Open its settings<ExternalLink /></a></Button>
          <LinkForm busy={false} action="Use link" onSubmit={onLink} />
        </div>
      )}
      <form onSubmit={(event) => { event.preventDefault(); add.mutate(undefined, { onSuccess: onAdded }); }}>
        {manifest.options.length > 0 && !problem && <div className="mt-6"><h3 className="mb-3 text-lg font-medium">Its settings</h3><OptionFields options={manifest.options} values={values} saved={false} onChange={setValues} /></div>}
        <p className="mt-6 text-sm leading-relaxed text-faint">When you press Play, this add-on is told which title you chose. Only add ones you trust and may use.</p>
        <FormError error={add.error} />
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!!problem || installed || add.isPending}>{installed ? 'Already added' : add.isPending ? 'Adding' : 'Add'}</Button>
        </div>
      </form>
    </>
  );
}

/** Reads the manifest behind a link and shows what adding it would mean. */
export function InstallDialog({ link: initial, name, onClose, onAdded }: { link: string; name: string; onClose: () => void; onAdded: () => void }) {
  const [link, setLink] = useState(initial);
  const { mutate, data, error, isPending } = useMutation({ mutationFn: (url: string) => api<AddonPreview>('/engine/addons/inspect', { method: 'POST', body: { link: url } }), onError: () => {} });
  useEffect(() => mutate(link), [link, mutate]);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} title={data?.manifest.name ?? name} className="max-w-xl">
      {data && !isPending ? <Preview key={link} link={link} preview={data} onLink={setLink} onClose={onClose} onAdded={onAdded} />
        : error ? <ErrorState error={error} onRetry={() => mutate(link)} className="py-0" />
        : <div className="grid h-40 place-items-center"><Spinner label="Reading its manifest" /></div>}
    </Dialog>
  );
}
