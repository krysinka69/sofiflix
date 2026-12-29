import { describe, expect, it } from 'vitest';
import { toLogo } from '../src/services/tmdb/mappers';

const logo = (file_path: string, iso_639_1: string | null) => ({ file_path, iso_639_1, vote_average: 5 });
const pick = (language: string, ...logos: ReturnType<typeof logo>[]) => toLogo({ images: { backdrops: [], logos } }, language);

describe('the title as a logo', () => {
  it('comes in the language of the catalogue, then in English, then without one', () => {
    const [english, second, czech, plain] = [logo('/en.svg', 'en'), logo('/en2.png', 'en'), logo('/cs.png', 'cs'), logo('/plain.png', null)];
    expect(pick('cs-CZ', plain, english, second, czech)).toBe('/cs.png');
    expect(pick('de-DE', plain, english, second, czech)).toBe('/en.svg');
    expect(pick('en-US', plain, czech)).toBe('/plain.png');
  });
  it('is left out when there is none that fits', () => {
    expect(pick('en-US', logo('/cs.png', 'cs'))).toBeNull();
    expect(toLogo({ images: undefined }, 'en-US')).toBeNull();
  });
});
