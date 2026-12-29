import { RefreshCw } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, messageOf } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Button } from './ui/button';

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('animate-pulse bg-white/7', className)} />;

export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="max-w-md animate-arrive py-10">
      <h2 className="display text-xl">{title}</h2>
      <p className="mt-3 leading-relaxed text-soft">{children}</p>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}

export function ErrorState({ error, onRetry, className }: { error: unknown; onRetry?: () => void; className?: string }) {
  const needsSetup = error instanceof ApiError && error.code === 'not_configured';
  return (
    <div role="alert" className={cn('max-w-md py-10', className)}>
      <h2 className="display text-xl">{needsSetup ? 'One thing to set up' : 'This did not load'}</h2>
      <p className="mt-3 leading-relaxed text-soft">{messageOf(error)}</p>
      <div className="mt-6 flex gap-2">
        {needsSetup && <Button variant="primary" asChild><Link to="/settings/catalogue">Open settings</Link></Button>}
        {onRetry && !needsSetup && <Button onClick={onRetry}><RefreshCw />Try again</Button>}
      </div>
    </div>
  );
}

export const Spinner = ({ className, label = 'Loading' }: { className?: string; label?: string }) => (
  <span role="status" aria-label={label} className={cn('inline-block size-6 animate-spin rounded-full border-2 border-white/15 border-t-ink', className)} />
);
