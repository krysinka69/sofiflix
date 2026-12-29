import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

/** A heading whose words rise into place one after another, from behind the line they stand on. */
export function Lift({ text, as: Tag = 'h1', className }: { text: string; as?: 'h1' | 'h2'; className?: string }) {
  return (
    <Tag className={cn('lift display', className)}>
      {text.split(/( )/).map((word, index) => (word === ' ' ? ' ' : <span key={index}><span style={{ '--i': index / 2 } as CSSProperties}>{word}</span></span>))}
    </Tag>
  );
}
