import type { Recommendations, Segment, SortKey } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { tasteOf } from '../db/library';
import { titleSchema, toRequest } from '../engine/request';
import type { AppBindings } from '../env';
import { episodeNumber, mediaType, page, params, query, seasonNumber, tmdbId } from '../lib/validate';
import { pickSeeds, recommend } from '../services/recommend';
import { findSegments } from '../services/skips';
import { tmdb } from '../services/tmdb';

const sort = z.enum(['popularity', 'rating', 'newest', 'oldest', 'title'] satisfies SortKey[]);
const genre = z.coerce.number().int().positive().max(1_000_000).optional();
const year = z.coerce.number().int().min(1870).max(2100).optional();

export const catalog = new Hono<AppBindings>()
  .get('/genres', async (c) => c.json(await (await tmdb(c)).genres()))
  .get('/list/:type/:list', async (c) => {
    const { type, list } = params(c, z.object({ type: mediaType, list: z.enum(['trending', 'popular', 'top_rated', 'upcoming', 'airing']) }));
    return c.json(await (await tmdb(c)).list(type, list, query(c, z.object({ page })).page));
  })
  .get('/discover', async (c) => {
    const filters = query(c, z.object({ type: mediaType, genre, year, sort: sort.default('popularity'), minRating: z.coerce.number().min(0).max(10).optional(), page }));
    return c.json(await (await tmdb(c)).discover(filters));
  })
  .get('/search', async (c) => {
    const filters = query(c, z.object({ q: z.string().trim().min(1).max(120), type: mediaType.optional(), genre, year, sort: sort.optional(), page }));
    return c.json(await (await tmdb(c)).search(filters));
  })
  .get('/recommended', async (c) => {
    const taste = await tasteOf(c.env.DB, c.get('user').profileId);
    const seeds = pickSeeds(taste);
    if (!seeds.length) return c.json({ forYou: [], because: [] } satisfies Recommendations);
    const service = await tmdb(c);
    const lists = await Promise.all(seeds.map(({ type, id }) => service.recommendations(type, id).catch(() => [])));
    return c.json(recommend(seeds, lists, taste) satisfies Recommendations);
  })
  .get('/movie/:id', async (c) => c.json(await (await tmdb(c)).movie(params(c, z.object({ id: tmdbId })).id)))
  .get('/tv/:id', async (c) => c.json(await (await tmdb(c)).tv(params(c, z.object({ id: tmdbId })).id)))
  .get('/tv/:id/season/:season', async (c) => {
    const { id, season } = params(c, z.object({ id: tmdbId, season: seasonNumber }));
    return c.json(await (await tmdb(c)).season(id, season));
  })
  // Where the intro and the credits are. The length tells apart different versions of the same title.
  .get('/segments/:type/:id', async (c) => {
    const title = params(c, titleSchema.pick({ type: true, id: true }));
    const { length, ...place } = query(c, z.object({ season: seasonNumber.optional(), episode: episodeNumber.optional(), length: z.coerce.number().int().min(60).max(86_400) }));
    return c.json(await findSegments(await toRequest(c, { ...title, ...place }), length, c.env.CACHE, (work) => c.executionCtx.waitUntil(work)) satisfies Segment[]);
  });
