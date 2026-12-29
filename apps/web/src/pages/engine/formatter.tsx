import { BUILT_IN_TEMPLATES, compileTemplate, createFormatter, findTemplate, FORMAT_FIELDS, MAX_TEMPLATE, MODIFIER_NAMES, SAMPLE_CONTEXTS, type FormatTemplate } from '@sofiflix/shared';
import { ChevronDown, Copy, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { FormattedText } from '@/components/formatted';
import { Group, Notice } from '@/components/settings';
import { Button } from '@/components/ui/button';
import { Input, Textarea, TextField } from '@/components/ui/form';
import { Confirm } from '@/components/ui/overlay';
import { useSection } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { newId } from './labels';

function Preview({ template, replacements }: { template: FormatTemplate; replacements: { find: string; replace: string }[] }) {
  const write = useMemo(() => createFormatter({ template: template.id, custom: [template], replacements }), [template, replacements]);
  return (
    <ul className="@container space-y-3">
      {SAMPLE_CONTEXTS.map(({ label, context }) => (
        <li key={label}>
          <p className="mb-1.5 text-[13px] text-faint">{label}</p>
          <div className="flex gap-3 border border-line p-3.5 sm:gap-4"><FormattedText formatted={write(context)} /></div>
        </li>
      ))}
    </ul>
  );
}

function Reference({ onInsert }: { onInsert: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const code = (text: string) => <code className="bg-raised px-1.5 py-0.5 text-[13px] text-ink">{text}</code>;
  return (
    <div className="mt-6 border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between py-4 text-left font-medium">What you can write<ChevronDown aria-hidden className={cn('size-5 text-faint transition', open && 'rotate-180')} /></button>
      {open && (
        <div className="space-y-6 pb-4 text-sm leading-relaxed text-soft">
          <ul className="space-y-2.5">
            <li>{code('{stream.quality}')} writes a value, or nothing when it is not known. A line without any values disappears.</li>
            <li>{code('{stream.size::bytes}')} changes it with a modifier. Several can follow each other.</li>
            <li>{code('{service.cached::istrue["ready"||"wait"]}')} writes one text or the other.</li>
            <li>{code('{stream.seeders::>50::and::service.cached::isfalse["busy"||""]}')} joins conditions with and, or, xor.</li>
            <li>{code('{? from {stream.releaseGroup} ?}')} disappears as a whole when a value inside is missing.</li>
          </ul>
          <p className="text-faint">The syntax is the one AIOStreams uses, so most templates written for it work here too. Anything Sofiflix does not know is listed below the text.</p>
          <div>
            <h4 className="mb-2 text-lg font-medium text-ink">Values</h4>
            <ul className="grid gap-x-8 sm:grid-cols-2">
              {FORMAT_FIELDS.map(({ name, about }) => <li key={name}><button type="button" onClick={() => onInsert(`{${name}}`)} className="flex w-full items-baseline justify-between gap-4 py-1.5 text-left hover:text-ink"><code className="text-[13px]">{name}</code><span className="text-right text-[13px] text-faint">{about}</span></button></li>)}
            </ul>
          </div>
          <div><h4 className="mb-2 text-lg font-medium text-ink">Modifiers</h4><p className="font-mono text-[13px] leading-loose text-faint">{MODIFIER_NAMES.join('  ')}  =  ~  ^  $  &gt;  &gt;=  &lt;  &lt;=</p></div>
        </div>
      )}
    </div>
  );
}

/** Typing changes the preview at once. It is saved when the field is left. */
function Editor({ template, replacements, onChange, onRemove }: { template: FormatTemplate; replacements: { find: string; replace: string }[]; onChange: (template: FormatTemplate) => void; onRemove: () => void }) {
  const [draft, setDraft] = useState(template);
  const fields = { title: useRef<HTMLTextAreaElement>(null), body: useRef<HTMLTextAreaElement>(null) };
  const last = useRef<'title' | 'body'>('body');
  const problems = useMemo(() => [...new Set([...compileTemplate(draft.title).problems, ...compileTemplate(draft.body).problems])], [draft]);
  const commit = (next = draft) => { if (next.title !== template.title || next.body !== template.body || next.name !== template.name) onChange(next); };
  const insert = (text: string) => {
    const field = fields[last.current].current;
    const at = field?.selectionStart ?? draft[last.current].length;
    const next = { ...draft, [last.current]: draft[last.current].slice(0, at) + text + draft[last.current].slice(field?.selectionEnd ?? at) };
    setDraft(next);
    commit(next);
    requestAnimationFrame(() => { field?.focus(); field?.setSelectionRange(at + text.length, at + text.length); });
  };
  const area = (key: 'title' | 'body', label: string, rows: number) => (
    <label className="block text-sm font-medium text-soft">{label}<Textarea ref={fields[key]} rows={rows} maxLength={MAX_TEMPLATE} value={draft[key]} onFocus={() => { last.current = key; }} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} onBlur={() => commit()} className="mt-2" /></label>
  );
  return (
    <>
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-2">
        <div className="space-y-4">
          <label className="block text-sm font-medium text-soft">Name<TextField value={draft.name} maxLength={60} onCommit={(name) => { if (!name) return; const next = { ...draft, name }; setDraft(next); commit(next); }} className="mt-2" /></label>
          {area('title', 'Title, at the side', 2)}{area('body', 'Text', 8)}
          {problems.length > 0 && <div className="space-y-1">{problems.map((problem) => <Notice key={problem}>{problem}</Notice>)}</div>}
          <Confirm title={`Delete ${template.name}?`} description="Sources go back to the usual format. You can bring it back from the earlier versions under About." action="Delete" onConfirm={onRemove}>{(ask) => <Button size="sm" variant="ghost" className="-ml-4" onClick={ask}><Trash2 />Delete this format</Button>}</Confirm>
        </div>
        <Preview template={draft} replacements={replacements} />
      </div>
      <Reference onInsert={insert} />
    </>
  );
}

export function Formatter() {
  const [format, save] = useSection('format');
  const current = findTemplate(format);
  const own = format.custom.some((template) => template.id === current.id);
  const [find, setFind] = useState('');
  const [replace, setReplace] = useState('');
  const copy = () => {
    const template = { ...current, id: newId(), name: `${current.name.slice(0, 50)} copy` };
    save((now) => ({ ...now, template: template.id, custom: [...now.custom, template] }));
  };
  return (
    <>
      <Group title="How sources are written" description="Choose a format, or copy one and change it. It only affects what you read, not which sources are found.">
        <div role="radiogroup" aria-label="Format" className="flex flex-wrap gap-2">
          {[...BUILT_IN_TEMPLATES, ...format.custom].map((template) => (
            <button key={template.id} type="button" role="radio" aria-checked={template.id === current.id} onClick={() => save((now) => ({ ...now, template: template.id }))} className={cn('h-10 border px-4 text-[15px] font-medium transition', template.id === current.id ? 'border-ink bg-ink text-ground' : 'border-field text-soft hover:border-ink hover:text-ink')}>{template.name}</button>
          ))}
          <Button variant="ghost" className="h-10" disabled={format.custom.length >= 20} onClick={copy}><Copy />Copy and edit</Button>
        </div>
        <div className="mt-7">
          {own
            ? <Editor key={current.id} template={current} replacements={format.replacements} onChange={(next) => save((now) => ({ ...now, custom: now.custom.map((template) => (template.id === next.id ? next : template)) }))} onRemove={() => save((now) => ({ ...now, template: BUILT_IN_TEMPLATES[0]!.id, custom: now.custom.filter((template) => template.id !== current.id) }))} />
            : <div className="max-w-xl"><Preview template={current} replacements={format.replacements} /></div>}
        </div>
      </Group>
      <Group title="Replacements" description="Swaps words in the finished text, for example Remux for Best. They apply to every format.">
        <ul>
          {format.replacements.map((entry, index) => (
            <li key={`${index} ${entry.find}`} className="flex items-center gap-4 border-t border-line py-2">
              <p className="min-w-0 grow wrap-anywhere">{entry.find}<span className="mx-3 text-faint">becomes</span>{entry.replace || <span className="text-faint">nothing</span>}</p>
              <Button variant="ghost" size="icon-sm" aria-label={`Remove the replacement for ${entry.find}`} onClick={() => save((now) => ({ ...now, replacements: now.replacements.filter((_, other) => other !== index) }))}><X /></Button>
            </li>
          ))}
        </ul>
        <form className="mt-3 flex flex-wrap gap-2.5" onSubmit={(event) => { event.preventDefault(); if (!find) return; save((now) => ({ ...now, replacements: [...now.replacements, { find, replace }] })); setFind(''); setReplace(''); }}>
          <Input value={find} maxLength={100} onChange={(event) => setFind(event.target.value)} aria-label="Text to replace" placeholder="Text to replace" className="min-w-40 flex-1" />
          <Input value={replace} maxLength={100} onChange={(event) => setReplace(event.target.value)} aria-label="New text" placeholder="New text, or nothing" className="min-w-40 flex-1" />
          <Button type="submit" disabled={!find || format.replacements.length >= 40}><Plus />Add</Button>
        </form>
      </Group>
    </>
  );
}
