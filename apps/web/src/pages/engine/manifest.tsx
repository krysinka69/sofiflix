import type { AddonManifest, AddonOption } from '@sofiflix/shared';
import type { ReactNode } from 'react';
import { Checkbox, Input, Select } from '@/components/ui/form';
import { named, RESOURCE_LABELS, TYPE_LABELS } from './labels';

/** What the add-on says about itself, read from its manifest. */
export function ManifestFacts({ manifest }: { manifest: AddonManifest }) {
  const types = (list: string[] | null) => named(TYPE_LABELS, list ?? manifest.types).join(', ');
  const facts: [string, ReactNode][] = [
    ['Offers', manifest.resources.map((resource) => <span key={resource.name} className="block">{RESOURCE_LABELS[resource.name] ?? resource.name}{types(resource.types) && <span className="text-faint"> for {types(resource.types).toLowerCase()}</span>}</span>)],
    ['Recognises titles by', (() => {
      const prefixes = [...new Set(manifest.resources.flatMap((resource) => resource.idPrefixes ?? []))];
      return prefixes.length ? prefixes.map((prefix) => (prefix === 'tt' ? 'IMDb' : prefix.replace(/:$/, ''))).join(', ') : 'Any id';
    })()],
    ...(manifest.catalogs.length ? [['Catalogues', `${manifest.catalogs.slice(0, 6).map((catalog) => catalog.name).join(', ')}${manifest.catalogs.length > 6 ? ` and ${manifest.catalogs.length - 6} more` : ''}. Sofiflix does not use these.`] as [string, ReactNode]] : []),
    ['Address', <span key="host" className="wrap-anywhere">{manifest.host}</span>],
    ...(manifest.version ? [['Version', manifest.version] as [string, ReactNode]] : []),
  ];
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm leading-relaxed">
      {facts.map(([name, value]) => <div key={name} className="contents"><dt className="text-faint">{name}</dt><dd className="min-w-0 text-soft">{value}</dd></div>)}
    </dl>
  );
}

/** The settings an add-on lists in its manifest. The answers become part of its address, which stays on the server. */
export function OptionFields({ options, values, saved, onChange }: { options: AddonOption[]; values: Record<string, string>; saved: boolean; onChange: (values: Record<string, string>) => void }) {
  const set = (key: string, value: string) => onChange({ ...values, [key]: value });
  return (
    <div className="space-y-4">
      {options.map(({ key, label, type, options: choices, required }) => {
        const value = values[key] ?? '';
        if (type === 'checkbox') return <Checkbox key={key} label={label} checked={value === 'on' || value === 'true' || value === 'checked'} onChange={(on) => set(key, on ? 'on' : '')} />;
        return (
          <label key={key} className="block text-sm font-medium text-soft">
            {label}{!required && <span className="font-normal text-faint"> (optional)</span>}
            {type === 'select'
              ? <span className="mt-2 block"><Select label={label} placeholder="Choose" value={value || null} onChange={(next) => set(key, next)} options={choices.map((choice) => ({ value: choice, label: choice }))} className="w-full" /></span>
              : <Input type={type === 'password' ? 'password' : 'text'} inputMode={type === 'number' ? 'decimal' : undefined} autoComplete="off" value={value} placeholder={type === 'password' && saved ? 'Saved. Leave empty to keep it.' : undefined} onChange={(event) => set(key, event.target.value)} className="mt-2" />}
          </label>
        );
      })}
    </div>
  );
}
