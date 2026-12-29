import { Check, Plus, X } from 'lucide-react';
import { Dialog as RadixDialog, Popover as RadixPopover, Tooltip as RadixTooltip } from 'radix-ui';
import { useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string | undefined;
  hideHeader?: boolean;
  className?: string;
  children: ReactNode;
}

export function Dialog({ open, onOpenChange, title, description, hideHeader, className, children }: DialogProps) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 animate-fade bg-black/72" />
        <RadixDialog.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          className={cn('fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 animate-arrive overflow-y-auto border-t-2 border-action bg-surface p-7 shadow-2xl', className)}
        >
          <div className={cn('mb-5 pr-10', hideHeader && 'sr-only')}>
            <RadixDialog.Title className="display text-xl">{title}</RadixDialog.Title>
            {description && <RadixDialog.Description className="mt-3 text-[15px] leading-relaxed text-soft">{description}</RadixDialog.Description>}
          </div>
          {children}
          <RadixDialog.Close asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Close" className="absolute top-5 right-5"><X /></Button>
          </RadixDialog.Close>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

interface ConfirmProps {
  title: string;
  description: string;
  action: string;
  onConfirm: () => void;
  children: (open: () => void) => ReactNode;
}

/** For anything that cannot be undone. The button repeats what will happen. */
export function Confirm({ title, description, action, onConfirm, children }: ConfirmProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(() => setOpen(true))}
      <Dialog open={open} onOpenChange={setOpen} title={title} description={description}>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="danger" onClick={() => { setOpen(false); onConfirm(); }}>{action}</Button>
        </div>
      </Dialog>
    </>
  );
}

export function Tooltip({ label, side = 'top', children }: { label: string; side?: 'top' | 'right' | 'bottom'; children: ReactNode }) {
  return (
    <RadixTooltip.Root>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content side={side} sideOffset={8} className="z-50 animate-fade bg-raised px-2.5 py-1.5 text-[13px] font-medium text-ink shadow-lg">{label}</RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
export const TooltipProvider = RadixTooltip.Provider;

/** Picks any number of values from a list. With many, a search field comes first. */
export function Picker({ label, options, chosen, onToggle }: { label: string; options: readonly { value: string; label: string }[]; chosen: readonly string[]; onToggle: (value: string) => void }) {
  const [search, setSearch] = useState('');
  const wanted = search.trim().toLowerCase();
  const shown = options.filter((option) => option.label.toLowerCase().includes(wanted));
  return (
    <RadixPopover.Root onOpenChange={() => setSearch('')}>
      <RadixPopover.Trigger asChild><Button variant="ghost" size="sm" aria-label={label} className="-ml-2 px-2"><Plus />Add</Button></RadixPopover.Trigger>
      <RadixPopover.Portal>
        <RadixPopover.Content align="start" sideOffset={6} aria-label={label} className="z-50 w-64 animate-fade border border-line border-t-2 border-t-action bg-surface p-1.5 shadow-2xl">
          {options.length > 12 && <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search" placeholder="Search" className="control mb-1" />}
          <div className="max-h-72 overflow-y-auto">
            {shown.map((option) => {
              const on = chosen.includes(option.value);
              return (
                <button key={option.value} type="button" role="checkbox" aria-checked={on} onClick={() => onToggle(option.value)} className={cn('flex w-full items-center justify-between gap-4 px-3 py-2 text-left text-[15px] transition hover:bg-raised', on ? 'text-ink' : 'text-soft')}>
                  {option.label}{on && <Check aria-hidden className="size-4 shrink-0" />}
                </button>
              );
            })}
            {!shown.length && <p className="px-3 py-2 text-sm text-faint">Nothing found.</p>}
          </div>
        </RadixPopover.Content>
      </RadixPopover.Portal>
    </RadixPopover.Root>
  );
}
