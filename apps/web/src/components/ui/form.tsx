import { Check, ChevronDown } from 'lucide-react';
import { Checkbox as RadixCheckbox, Select as RadixSelect, Switch as RadixSwitch } from 'radix-ui';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function Input({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cn('control transition-colors', className)}
      {...props}
    />
  );
}

export function Textarea({ className, ...props }: ComponentProps<'textarea'>) {
  return (
    <textarea
      spellCheck={false}
      className={cn('w-full resize-y border border-field bg-transparent px-3 py-2.5 font-mono text-[13.5px] leading-relaxed text-ink transition-colors placeholder:text-faint hover:border-ink focus-visible:-outline-offset-1', className)}
      {...props}
    />
  );
}

type FieldProps<T> = Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'defaultValue'> & { value: T; onCommit: (value: T) => void };

/** A text field that reports once typing is finished: on Enter, or when leaving it. */
export function TextField({ value, onCommit, onKeyDown, ...props }: FieldProps<string>) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onCommit(draft.trim());
    setDraft(null);
  };
  return (
    <Input
      {...props} value={draft ?? value} onChange={(event) => setDraft(event.target.value)} onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
        if (event.key === 'Escape') setDraft(null);
        onKeyDown?.(event);
      }}
    />
  );
}

/** Accepts a comma as well as a point. Empty means no value, and anything that is not a number is put back. */
export function NumberField({ value, onCommit, min = 0, max = Infinity, whole = false, unit, className, ...props }: FieldProps<number | null> & { min?: number; max?: number; whole?: boolean; unit?: string }) {
  const commit = (text: string) => {
    if (!text) return onCommit(null);
    const number = Number(text.replace(',', '.').replace(/\s/g, ''));
    if (Number.isFinite(number)) onCommit(Math.min(max, Math.max(min, whole ? Math.round(number) : number)));
  };
  return (
    <span className={cn('relative inline-block w-32', className)}>
      <TextField {...props} inputMode="decimal" value={value === null ? '' : String(value)} onCommit={commit} className={cn(unit && 'pr-10')} />
      {unit && <span aria-hidden className="pointer-events-none absolute inset-y-0 right-3.5 grid place-items-center text-sm text-faint">{unit}</span>}
    </span>
  );
}

export function Checkbox({ checked, onChange, label, help, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; help?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 py-2', disabled && 'cursor-default opacity-50')}>
      <RadixCheckbox.Root checked={checked} onCheckedChange={(next) => onChange(next === true)} disabled={disabled} className="mt-0.5 grid size-5.5 shrink-0 place-items-center border border-field transition hover:border-ink data-[state=checked]:border-action data-[state=checked]:bg-action data-[state=checked]:text-white">
        <RadixCheckbox.Indicator><Check className="size-4" strokeWidth={3} /></RadixCheckbox.Indicator>
      </RadixCheckbox.Root>
      <span><span className="text-[15px] font-medium">{label}</span>{help && <span className="mt-0.5 block text-sm leading-relaxed text-faint">{help}</span>}</span>
    </label>
  );
}

export interface Option<T extends string> { value: T; label: string }

interface SelectProps<T extends string> {
  /** Null shows the placeholder, for a list that adds something. */
  value: T | null;
  placeholder?: string;
  onChange: (value: T) => void;
  options: readonly Option<T>[];
  label: string;
  className?: string;
}

export function Select<T extends string>({ value, onChange, options, label, placeholder, className }: SelectProps<T>) {
  return (
    <RadixSelect.Root value={value ?? ''} onValueChange={(next) => onChange(next as T)}>
      <RadixSelect.Trigger aria-label={label} className={cn('inline-flex h-11 min-w-36 items-center justify-between gap-2 border border-field px-3 text-[15px] transition-colors hover:border-ink data-[state=open]:border-ink max-sm:h-12', className)}>
        <span className="truncate"><RadixSelect.Value placeholder={placeholder} /></span>
        <RadixSelect.Icon><ChevronDown className="size-4 text-faint" /></RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" sideOffset={6} className="z-50 max-h-80 min-w-(--radix-select-trigger-width) animate-fade overflow-hidden border border-line border-t-2 border-t-action bg-surface shadow-2xl">
          <RadixSelect.Viewport className="p-1.5">
            {options.map((option) => (
              <RadixSelect.Item key={option.value} value={option.value} className="flex cursor-pointer items-center justify-between gap-4 px-3 py-2 text-[15px] text-soft outline-none data-highlighted:bg-raised data-highlighted:text-ink data-[state=checked]:text-ink">
                <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                <RadixSelect.ItemIndicator><Check className="size-4" /></RadixSelect.ItemIndicator>
              </RadixSelect.Item>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}

export function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <RadixSwitch.Root
      checked={checked} onCheckedChange={onChange} aria-label={label} disabled={disabled}
      className="relative h-7 w-12 shrink-0 border border-field transition hover:border-ink data-[state=checked]:border-action data-[state=checked]:bg-action disabled:opacity-45"
    >
      <RadixSwitch.Thumb className="block size-4.5 translate-x-1 bg-faint transition duration-300 ease-drive data-[state=checked]:translate-x-6 data-[state=checked]:bg-white" />
    </RadixSwitch.Root>
  );
}

/** A small set of choices shown side by side. */
export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: T) => void; options: readonly (Option<T> & { icon?: ReactNode })[]; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="no-scrollbar inline-flex max-w-full gap-5 overflow-x-auto">
      {options.map((option) => (
        <button
          key={option.value} type="button" role="radio" aria-checked={option.value === value} onClick={() => onChange(option.value)}
          className={cn('h-11 shrink-0 border-b-2 text-[15px] font-medium transition-colors', option.value === value ? 'border-action text-ink' : 'border-transparent text-faint hover:text-ink')}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
