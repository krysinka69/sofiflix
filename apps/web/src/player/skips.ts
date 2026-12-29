import type { MediaType, Segment } from '@sofiflix/shared';

/** Credits that stop this close to the end have nothing after them. */
const REST = 15;
/** Parts this close together belong together. */
const GAP = 3;

/** What the known parts of a file mean for the player. */
export interface Outline {
  /** From here on nothing is left but credits and scenes from the next episode. */
  tail: number | null;
  /** From here on it counts as watched, even when a scene follows the credits. */
  over: number | null;
}

export function outline(segments: Segment[], duration: number): Outline {
  const closing = segments.filter(({ kind }) => kind === 'credits' || kind === 'preview').sort((a, b) => b.start - a.start);
  let tail: number | null = null;
  // From the back, for as long as one part leads into the next.
  for (const { start, end } of closing) if (end >= (tail === null ? duration - REST : tail - GAP)) tail = start;
  return { tail, over: closing.findLast(({ kind }) => kind === 'credits')?.start ?? null };
}

/** What can be skipped at this moment. Credits only when something comes after them. */
export function skipAt(segments: Segment[], time: number, duration: number): Segment | null {
  return segments.findLast(({ kind, start, end }) => kind !== 'preview' && time >= start && time < end - 1 && (kind !== 'credits' || end < duration - REST)) ?? null;
}

export function skipLabel({ kind }: Segment, type: MediaType): string {
  if (kind === 'credits') return type === 'tv' ? 'Skip outro' : 'Skip credits';
  return kind === 'recap' ? 'Skip recap' : 'Skip intro';
}
