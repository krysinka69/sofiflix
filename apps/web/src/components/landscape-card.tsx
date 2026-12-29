import { Play } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { Artwork } from './artwork';
import { HoverLine } from './poster-card';

/** How far something has been watched. It stays clear of the rounded corners, or a short start would be cut off. */
export const WatchedLine = ({ share, className }: { share: number; className?: string }) => (
  <>
    <span aria-hidden className="absolute inset-x-0 bottom-0 h-12 bg-linear-to-t from-black/60 to-transparent" />
    <span className={cn('absolute inset-x-3.5 bottom-3 h-1 overflow-hidden rounded-full bg-white/40', className)}><span className="block h-full min-w-1 bg-action" style={{ width: `${Math.min(share, 1) * 100}%` }} /></span>
  </>
);

interface LandscapeCardProps {
  to: string;
  title: string;
  subtitle: string | null;
  imagePath: string | null;
  /** 0 to 1. Leave out to hide the bar. */
  progress?: number | null;
  action?: ReactNode;
}

export function LandscapeCard({ to, title, subtitle, imagePath, progress, action }: LandscapeCardProps) {
  return (
    <article className="group @container relative">
      <Link to={to} className="block">
        <div className="relative isolate aspect-video overflow-hidden rounded-cover bg-surface">
          <Artwork path={imagePath} kind="backdrop" alt="" sizes="22rem" className="size-full transition duration-700 ease-drive group-hover:scale-[1.04]" fallback={<div className="flex h-full items-end bg-raised p-3.5"><span className="display text-lg text-soft">{title}</span></div>} />
          <span aria-hidden className="absolute inset-0 grid place-items-center bg-black/35 opacity-0 transition group-hover:opacity-100"><Play className="size-9 fill-current" /></span>
          {progress ? <WatchedLine share={progress} /> : <HoverLine />}
        </div>
        <h3 className="cover-title mt-3.5 line-clamp-2">{title}</h3>
        {subtitle && <p className="cover-note mt-1 truncate">{subtitle}</p>}
      </Link>
      {action && <div className="absolute top-2.5 right-2.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100">{action}</div>}
    </article>
  );
}
