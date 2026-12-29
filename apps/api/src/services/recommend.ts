import type { MediaCard, MediaType, Recommendations } from '@sofiflix/shared';
import type { Taste } from '../db/library';

/** One title somebody watched or saved, and how much it says about their taste. */
export interface Seed { type: MediaType; id: number; weight: number; /** Set for titles that may introduce a row of their own. */ title: string | null }

const WATCHED = 8;
const FAVORITES = 4;
const SAVED = 3;
/** Enough of a film, or a whole episode, to tell that it was not switched off. */
const LIKED = 0.25;
const SHOWN = 24;
/** About what fits on the screen before scrolling. */
const VISIBLE = 6;

const keyOf = ({ type, id }: { type: MediaType; id: number }) => `${type}:${id}`;

/** What to ask about, most telling first: the latest films and shows count most, and ones that were switched off hardly. */
export function pickSeeds({ watched, favorites, watchlist }: Taste): Seed[] {
  const seeds = new Map<string, Seed>();
  const add = (seed: Seed) => {
    const known = seeds.get(keyOf(seed));
    if (known) known.weight += seed.weight / 2;
    else seeds.set(keyOf(seed), seed);
  };
  const liked = ({ finished, share }: Taste['watched'][number]) => finished > 0 || share >= LIKED;
  const kept = watched.filter(liked);
  for (const [index, { type, id, title }] of kept.slice(0, WATCHED).entries()) add({ type, id, title, weight: 0.88 ** index });
  // Until there is more to go by, even a film that was only started says something.
  if (!kept.length) for (const { type, id } of watched.slice(0, 2)) add({ type, id, title: null, weight: 0.25 });
  for (const [index, item] of favorites.slice(0, FAVORITES).entries()) add({ ...item, title: null, weight: 0.92 ** index });
  for (const item of watchlist.slice(0, SAVED)) add({ ...item, title: null, weight: 0.4 });
  return [...seeds.values()].sort((a, b) => b.weight - a.weight);
}

/** Titles that several seeds lead to come first. `lists` belong to the seeds, in the same order. */
export function recommend(seeds: Seed[], lists: MediaCard[][], { watched, favorites, watchlist }: Taste): Recommendations {
  const known = new Set([...watched, ...favorites, ...watchlist].map(keyOf));
  const fresh = lists.map((list) => list.filter((card) => !known.has(keyOf(card))));
  const scored = new Map<string, { card: MediaCard; score: number }>();
  fresh.forEach((list, at) => list.forEach((card, index) => {
    const entry = scored.get(keyOf(card)) ?? { card, score: 0 };
    entry.score += seeds[at]!.weight * (1 - index / list.length / 2) * (0.7 + (card.rating ?? 6) / 20);
    scored.set(keyOf(card), entry);
  }));
  const forYou = [...scored.values()].sort((a, b) => b.score - a.score).slice(0, SHOWN).map(({ card }) => card);

  // With a single title to go by, its own row would only repeat the first one.
  const because: Recommendations['because'] = [];
  const shown = new Set(forYou.slice(0, VISIBLE).map(keyOf));
  if (seeds.length > 1) {
    for (const [at, { type, id, title }] of seeds.entries()) {
      const cards = fresh[at]!.filter((card) => !shown.has(keyOf(card)));
      if (!title || cards.length < VISIBLE || because.length === 2) continue;
      because.push({ type, id, title, cards });
      cards.forEach((card) => shown.add(keyOf(card)));
    }
  }
  return { forYou, because };
}
