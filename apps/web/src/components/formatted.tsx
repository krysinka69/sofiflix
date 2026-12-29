import type { Formatted } from '@sofiflix/shared';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** A source the way the owner's format writes it: the title at the side, the text next to it. */
export function FormattedText({ formatted, dim, children }: { formatted: Formatted; dim?: boolean; /** Stands below the text. */ children?: ReactNode }) {
  const [first = '', ...rest] = formatted.body.split('\n');
  return (
    <>
      <span className={cn('display w-14 shrink-0 self-start pt-0.5 text-[15px] leading-tight whitespace-pre-line wrap-anywhere @lg:w-24 @lg:text-lg', dim && 'text-faint')}>{formatted.title}</span>
      <span className="min-w-0 grow">
        <span className={cn('line-clamp-2 text-[15px] leading-snug font-medium wrap-anywhere', dim && 'text-soft')} title={first}>{first}</span>
        {rest.length > 0 && <span className="mt-1.5 line-clamp-6 text-sm leading-relaxed wrap-anywhere whitespace-pre-line text-soft">{rest.join('\n')}</span>}
        {children}
      </span>
    </>
  );
}
