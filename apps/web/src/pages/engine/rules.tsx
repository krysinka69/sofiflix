import { compilePattern, type ListRule } from '@sofiflix/shared';
import { ChevronDown, X } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Input, type Option } from '@/components/ui/form';
import { Picker } from '@/components/ui/overlay';
import { SortableList } from '@/components/ui/sortable';
import { cn } from '@/lib/utils';

type Line = keyof ListRule;
const LINES: { key: Line; label: string; help: string }[] = [
  { key: 'require', label: 'Required', help: 'Only sources with one of these stay.' },
  { key: 'exclude', label: 'Excluded', help: 'Sources with one of these are left out.' },
  { key: 'prefer', label: 'Preferred', help: 'These come first, in this order. Nothing is left out.' },
  { key: 'keep', label: 'Always kept', help: 'Sources with one of these stay, whatever other filters say.' },
];

function Chip({ children, handle, name, onRemove }: { children: ReactNode; handle?: ReactNode; name: string; onRemove: () => void }) {
  return (
    <span className="inline-flex min-h-8 max-w-full items-center bg-raised text-sm">
      {handle ?? <span className="w-2.5" />}<span className="min-w-0 py-1 wrap-anywhere">{children}</span>
      <button type="button" onClick={onRemove} aria-label={`Remove ${name}`} className="grid h-8 w-7 shrink-0 place-items-center text-faint transition hover:text-ink"><X aria-hidden className="size-3.5" /></button>
    </span>
  );
}

/** Adds typed values. Words may come separated by commas; a pattern can contain commas itself. */
function AddText({ label, placeholder, patterns, onAdd }: { label: string; placeholder: string; patterns: boolean; onAdd: (values: string[]) => void }) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const values = (patterns ? [text] : text.split(',')).map((value) => value.trim()).filter(Boolean);
    if (!values.length) return;
    const checked = patterns ? compilePattern(values[0]!) : null;
    if (checked && 'problem' in checked) return setProblem(checked.problem);
    onAdd(values);
    setText('');
  };
  return (
    <form onSubmit={submit} className="mt-2 max-w-md">
      <div className="flex gap-2">
        <Input value={text} maxLength={patterns ? 600 : 400} onChange={(event) => { setText(event.target.value); setProblem(null); }} aria-label={label} placeholder={placeholder} spellCheck={false} className={cn('h-10', patterns && 'font-mono text-[13.5px]')} />
        <Button type="submit" size="sm" className="h-10" disabled={!text.trim()}>Add</Button>
      </div>
      {problem && <p role="alert" className="mt-2 text-sm text-danger">{problem}</p>}
    </form>
  );
}

interface RuleEditorProps {
  label: string;
  rule: ListRule;
  onChange: (rule: ListRule) => void;
  /** Leave out when the owner types the values. */
  options?: Option<string>[] | null;
  placeholder?: string;
  patterns?: boolean;
  /** Shown when something is preferred, but the sorting never looks at it. */
  sortingHint?: ReactNode;
  help?: string;
}

/** The four lists of one filter. Closed, it says in a sentence what they do. */
export function RuleEditor({ label, rule, onChange, options = null, placeholder = '', patterns = false, sortingHint, help }: RuleEditorProps) {
  const [open, setOpen] = useState(false);
  const nameOf = (value: string) => options?.find((option) => option.value === value)?.label ?? value;
  const set = (line: Line, values: string[]) => onChange({ ...rule, [line]: values });
  const names = (values: string[]) => (values.length > 4 ? `${values.slice(0, 3).map(nameOf).join(', ')} and ${values.length - 3} more` : values.map(nameOf).join(', '));
  const summary = [
    rule.require.length ? `Only ${names(rule.require)}` : null, rule.exclude.length ? `No ${names(rule.exclude)}` : null,
    rule.prefer.length ? `First ${names(rule.prefer)}` : null, rule.keep.length ? `Always ${names(rule.keep)}` : null,
  ].filter(Boolean).join('. ');
  return (
    <div className="border-t border-line">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full items-center justify-between gap-6 py-4 text-left">
        <span className="shrink-0 font-medium">{label}</span>
        <span className="flex min-w-0 items-center gap-3"><span className={cn('line-clamp-2 text-right text-[15px]', summary ? 'text-soft' : 'text-faint')}>{summary || 'Anything'}</span><ChevronDown aria-hidden className={cn('size-5 shrink-0 text-faint transition', open && 'rotate-180')} /></span>
      </button>
      {open && (
        <div className="space-y-5 pb-6">
          {help && <p className="max-w-xl text-sm leading-relaxed text-faint">{help}</p>}
          {LINES.map(({ key, label: line, help: what }) => {
            const values = rule[key];
            const remove = (value: string) => set(key, values.filter((other) => other !== value));
            return (
              <div key={key} className="grid gap-x-6 gap-y-2 sm:grid-cols-[13rem_minmax(0,1fr)]">
                <div><p className="text-[15px] font-medium">{line}</p><p className="mt-0.5 text-[13px] leading-snug text-faint">{what}</p></div>
                <div>
                  {/* The button stands first, so its open list stays put while values are added. */}
                  <div className={cn(options && 'flex items-start gap-2')}>
                    {options && <Picker label={`${line}: ${label.toLowerCase()}`} options={options} chosen={values} onToggle={(value) => (values.includes(value) ? remove(value) : set(key, [...values, value]))} />}
                    {values.length > 0 && (key === 'prefer' ? (
                      <SortableList layout="chips" items={values} idOf={(value) => value} nameOf={nameOf} onMove={(next) => set(key, next)}>
                        {(value, handle) => <Chip name={nameOf(value)} handle={handle} onRemove={() => remove(value)}>{nameOf(value)}</Chip>}
                      </SortableList>
                    ) : <ul className="flex min-w-0 flex-wrap gap-1.5">{values.map((value) => <li key={value} className="max-w-full"><Chip name={nameOf(value)} onRemove={() => remove(value)}>{patterns ? <code className="text-[13px]">{value}</code> : nameOf(value)}</Chip></li>)}</ul>)}
                  </div>
                  {!options && <AddText label={`${line}: ${label.toLowerCase()}`} placeholder={placeholder} patterns={patterns} onAdd={(added) => set(key, [...new Set([...values, ...added])])} />}
                  {key === 'prefer' && values.length > 0 && sortingHint}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
