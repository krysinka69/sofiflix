import type { HealthState } from '@sofiflix/shared';
import type { ReactNode } from 'react';
import { messageOf } from '@/lib/api';
import { cn } from '@/lib/utils';

export const FormError = ({ error }: { error: unknown }) => (error ? <p role="alert" className="mt-3 text-[15px] text-danger">{messageOf(error)}</p> : null);

export function Group({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="mb-16 last:mb-0">
      <h2 className="display text-xl">{title}</h2>
      {description && <p className="mt-3 max-w-xl leading-relaxed text-soft">{description}</p>}
      <div className="mt-5">{children}</div>
    </div>
  );
}

export function Setting({ label, help, children }: { label: string; help?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3 border-t border-line py-4.5">
      <div className="min-w-52 flex-1"><p className="font-medium">{label}</p>{help && <p className="mt-0.5 text-sm leading-relaxed text-faint">{help}</p>}</div>
      {children}
    </div>
  );
}

export type Health = { state: HealthState; message: string | null; latencyMs: number | null };
const STATES: Record<HealthState, [label: string, dot: string]> = { ok: ['Works', 'bg-good'], degraded: ['Has problems', 'bg-warn'], down: ['Does not work', 'bg-danger'], unknown: ['Not checked yet', 'bg-white/30'] };

/** The last known state of a service or add-on. */
export function HealthLine({ health, off, className }: { health: Health; off?: string | false; className?: string }) {
  const [label, dot] = STATES[health.state];
  return (
    <p className={cn('flex items-center gap-2 text-sm text-soft', className)}>
      <span aria-hidden className={cn('size-2 shrink-0 rounded-full', off ? 'bg-white/30' : dot)} />
      {off || <span className="wrap-anywhere">{health.message ?? label}{health.state === 'ok' && health.latencyMs !== null && <span className="ml-2 text-faint">{health.latencyMs} ms</span>}</span>}
    </p>
  );
}

export const Tag = ({ children }: { children: ReactNode }) => <span className="border border-line px-1.5 py-0.5 text-[12px] leading-tight text-soft">{children}</span>;
export const Notice = ({ children, tone = 'warning' }: { children: ReactNode; tone?: 'warning' | 'plain' }) => <p className={cn('text-sm leading-relaxed', tone === 'warning' ? 'text-warn' : 'text-faint')}>{children}</p>;
