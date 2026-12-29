import type { Segment, SegmentKind } from '@sofiflix/shared';
import { describe, expect, it } from 'vitest';
import { outline, skipAt, skipLabel } from '../src/player/skips';

const part = (kind: SegmentKind, start: number, end: number): Segment => ({ kind, start, end });

describe('intros and credits', () => {
  it('offers the next episode when nothing but credits is left', () => {
    expect(outline([part('intro', 10, 90), part('credits', 2629, 2998)], 2998)).toEqual({ tail: 2629, over: 2629 });
    // Black at the end, or a slightly longer file.
    expect(outline([part('credits', 2843, 2901)], 2912)).toMatchObject({ tail: 2843 });
  });
  it('counts scenes from the next episode as part of the end', () => expect(outline([part('credits', 1290, 1380), part('preview', 1380, 1421)], 1421)).toEqual({ tail: 1290, over: 1290 }));
  it('waits for a scene after the credits', () => {
    expect(outline([part('credits', 1297, 1328)], 1366)).toEqual({ tail: null, over: 1297 });
    expect(outline([part('credits', 7039, 7512), part('credits', 7546, 7561)], 7561)).toEqual({ tail: 7546, over: 7039 });
  });
  it('knows nothing without times', () => expect(outline([], 3000)).toEqual({ tail: null, over: null }));

  it('offers to skip while a part is on, and not in its last moment', () => {
    const parts = [part('recap', 0, 52), part('intro', 52, 144)];
    expect(skipAt(parts, 0, 1400)?.kind).toBe('recap');
    expect(skipAt(parts, 51.2, 1400)).toBeNull();
    expect(skipAt(parts, 52, 1400)?.kind).toBe('intro');
    expect(skipAt(parts, 144, 1400)).toBeNull();
  });
  it('skips credits only when something follows', () => {
    expect(skipAt([part('credits', 1297, 1328)], 1300, 1366)?.end).toBe(1328);
    expect(skipAt([part('credits', 2629, 2998)], 2700, 2998)).toBeNull();
    expect(skipAt([part('preview', 1380, 1421)], 1390, 1500)).toBeNull();
  });
  it('names each part', () => {
    expect([part('intro', 0, 9), part('recap', 0, 9), part('credits', 0, 9)].map((one) => skipLabel(one, 'tv'))).toEqual(['Skip intro', 'Skip recap', 'Skip outro']);
    expect(skipLabel(part('credits', 0, 9), 'movie')).toBe('Skip credits');
  });
});
