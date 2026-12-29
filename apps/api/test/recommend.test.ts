import type { MediaCard } from '@sofiflix/shared';
import { describe, expect, it } from 'vitest';
import type { Taste } from '../src/db/library';
import { pickSeeds, recommend } from '../src/services/recommend';

const film = (id: number, over: Partial<Taste['watched'][number]> = {}) => ({ type: 'movie' as const, id, title: `Film ${id}`, finished: 1, share: 1, ...over });
const card = (id: number, rating = 7) => ({ type: 'movie', id, title: `Film ${id}`, rating }) as MediaCard;
const taste = (over: Partial<Taste>): Taste => ({ watched: [], favorites: [], watchlist: [], ...over });
const cards = (from: number, count: number) => Array.from({ length: count }, (_, i) => card(from + i));

describe('what says something about taste', () => {
  it('is mostly what was watched lately, and not what was switched off', () => {
    const seeds = pickSeeds(taste({ watched: [film(1), film(2, { finished: 0, share: 0.02 }), film(3, { finished: 0, share: 0.6 })], watchlist: [{ type: 'movie', id: 4 }] }));
    expect(seeds.map(({ id }) => id)).toEqual([1, 3, 4]);
  });
  it('is a film that was only started, when there is nothing else', () => {
    expect(pickSeeds(taste({ watched: [film(2, { finished: 0, share: 0.02 })] }))).toMatchObject([{ id: 2, title: null }]);
    expect(pickSeeds(taste({}))).toEqual([]);
  });
  it('counts a favourite that was watched once, but more', () => {
    const seeds = pickSeeds(taste({ watched: [film(1), film(2)], favorites: [{ type: 'movie', id: 2 }] }));
    expect(seeds.map(({ id }) => id)).toEqual([2, 1]);
  });
  it('asks about a bounded number of titles', () => {
    const many = Array.from({ length: 100 }, (_, i) => film(i + 1));
    expect(pickSeeds(taste({ watched: many, favorites: many.slice(50), watchlist: many.slice(90) })).length).toBeLessThanOrEqual(15);
  });
});

describe('recommendations', () => {
  it('start with what several titles lead to, and leave out what is known', () => {
    const mine = taste({ watched: [film(1), film(2)], watchlist: [{ type: 'movie', id: 30 }] });
    const seeds = pickSeeds(mine);
    const { forYou } = recommend(seeds, [[card(10), card(20), card(30)], [card(40), card(20), card(1)], []], mine);
    expect(forYou.map(({ id }) => id)).toEqual([20, 10, 40]);
  });
  it('prefer the better rated of two that are otherwise equal', () => {
    const mine = taste({ watched: [film(1), film(2)] });
    const [first, second] = pickSeeds(mine);
    expect(recommend([{ ...first!, weight: 1 }, { ...second!, weight: 1 }], [[card(10, 5)], [card(11, 8.5)]], mine).forYou.map(({ id }) => id)).toEqual([11, 10]);
  });
  it('get rows of their own from the two latest titles, which repeat nothing', () => {
    const mine = taste({ watched: [film(1), film(2), film(3)] });
    const { forYou, because } = recommend(pickSeeds(mine), [cards(100, 20), cards(110, 20), cards(200, 20)], mine);
    expect(because.map(({ title }) => title)).toEqual(['Film 1', 'Film 2']);
    const visible = [...forYou.slice(0, 6), ...because.flatMap((row) => row.cards)].map(({ id }) => id);
    expect(new Set(visible).size).toBe(visible.length);
  });
  it('do not show the same row twice when only one title is known', () => {
    const mine = taste({ watched: [film(1)] });
    expect(recommend(pickSeeds(mine), [cards(100, 20)], mine)).toMatchObject({ forYou: { length: 20 }, because: [] });
  });
});
