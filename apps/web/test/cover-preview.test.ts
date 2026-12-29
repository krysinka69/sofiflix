import { describe, expect, it } from 'vitest';
import { place } from '../src/components/cover-preview';

const view = { width: 1440, height: 900 };
const card = { width: 520, height: 560 };
const cover = (left: number, top: number) => ({ left, top, width: 200, height: 300 });

describe('the card over a cover', () => {
  it('reaches a little above it, mostly below, and grows out of its middle', () => {
    expect(place(cover(600, 200), card, view)).toEqual({ left: 440, top: 166.2, origin: '260px 183.8px' });
  });
  it('stays on the screen and below the top bar', () => {
    expect(place(cover(58, 20), card, view)).toMatchObject({ left: 12, top: 76 });
    expect(place(cover(1220, 760), card, view)).toMatchObject({ left: 908, top: 328 });
  });
  it('shows its top when the window is too low for it', () => {
    expect(place(cover(600, 100), card, { width: 1440, height: 400 }).top).toBe(76);
  });
});
