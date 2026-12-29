import { useState, type ReactNode } from 'react';
import { imageSources, type ImageKind } from '@/lib/images';
import { cn } from '@/lib/utils';

interface ArtworkProps {
  path: string | null | undefined;
  kind: ImageKind;
  alt: string;
  sizes: string;
  className?: string;
  eager?: boolean;
  /** Shown when there is no image, or it fails to load. */
  fallback?: ReactNode;
}

export function Artwork({ path, kind, alt, sizes, className, eager, fallback = null }: ArtworkProps) {
  const [state, setState] = useState<{ path: string | null | undefined; status: 'loading' | 'ready' | 'failed' }>({ path, status: 'loading' });
  const status = state.path === path ? state.status : 'loading';
  if (!path || status === 'failed') return <>{fallback}</>;
  return (
    <img
      key={path} {...imageSources(path, kind)} sizes={sizes} alt={alt} decoding="async" loading={eager ? 'eager' : 'lazy'} fetchPriority={eager ? 'high' : 'auto'}
      onLoad={() => setState({ path, status: 'ready' })} onError={() => setState({ path, status: 'failed' })}
      className={cn('object-cover transition-opacity duration-500', status === 'ready' ? 'opacity-100' : 'opacity-0', className)}
    />
  );
}
