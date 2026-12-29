import type { TitleState } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import * as db from '../db/library';
import type { AppBindings } from '../env';
import { AppError } from '../lib/errors';
import { body, episodeNumber, mediaType, params, query, seasonNumber, tmdbId } from '../lib/validate';
import { tmdb } from '../services/tmdb';

const listName = z.enum(['watchlist', 'favorites']);
const title = z.object({ type: mediaType, id: tmdbId });

const progressSchema = title.extend({
  season: seasonNumber.nullish(), episode: episodeNumber.nullish(),
  position: z.number().min(0).max(200_000), duration: z.number().positive().max(200_000),
  /** The credits are rolling. Long ones start well before the last stretch. */
  finished: z.boolean().default(false),
});
const HISTORY_PAGE = 50;

/** The last stretch of a film is credits. */
const isFinished = (position: number, duration: number) => position / duration >= 0.93 || (duration > 1200 && duration - position < 90);

function assertEpisode(type: 'movie' | 'tv', season: number | null, episode: number | null): void {
  if (type === 'tv' && (season === null || episode === null)) throw new AppError('invalid_input', 'Episodes need a season and episode number.');
}

export const library = new Hono<AppBindings>()
  .get('/continue', async (c) => c.json(await db.listContinue(c.env.DB, c.get('user').profileId)))
  .delete('/continue/:type/:id', async (c) => {
    const { type, id } = params(c, title);
    await db.removeContinue(c.env.DB, c.get('user').profileId, type, id);
    return c.body(null, 204);
  })
  .get('/history', async (c) => {
    const { before } = query(c, z.object({ before: z.coerce.number().positive().default(Number.MAX_SAFE_INTEGER) }));
    const items = await db.listHistory(c.env.DB, c.get('user').profileId, before, HISTORY_PAGE);
    return c.json({ items, next: items.length === HISTORY_PAGE ? items.at(-1)!.watchedAt : null });
  })
  .delete('/history', async (c) => {
    await db.clearHistory(c.env.DB, c.get('user').profileId);
    return c.body(null, 204);
  })
  .delete('/history/:entry', async (c) => {
    const { entry } = params(c, z.object({ entry: z.coerce.number().int().positive() }));
    await db.removeHistoryEntry(c.env.DB, c.get('user').profileId, entry);
    return c.body(null, 204);
  })
  .get('/state/:type/:id', async (c) => {
    const { type, id } = params(c, title);
    return c.json(await db.titleState(c.env.DB, c.get('user').profileId, type, id) satisfies TitleState);
  })
  .put('/progress', async (c) => {
    const update = await body(c, progressSchema);
    const { type, id, position, duration } = update;
    const season = type === 'tv' ? update.season ?? null : null;
    const episode = type === 'tv' ? update.episode ?? null : null;
    assertEpisode(type, season, episode);
    const service = await tmdb(c);
    const card = await service.details(type, id);
    const completed = update.finished || isFinished(position, duration);
    let episodeTitle: string | null = null;
    let upNext: db.UpNext | null = null;
    if (season !== null && episode !== null) {
      const details = await service.season(id, season).catch(() => null);
      episodeTitle = details?.episodes.find((e) => e.episode === episode)?.title ?? null;
      if (completed) upNext = await service.nextEpisode(id, { season, episode });
    }
    await db.saveProgress(c.env.DB, c.get('user').profileId, { card, season, episode, episodeTitle, position, duration, completed }, upNext);
    return c.json({ completed, upNext });
  })
  .put('/watched', async (c) => {
    const input = await body(c, title.extend({ season: seasonNumber.nullish(), episode: episodeNumber.nullish(), watched: z.boolean() }));
    const season = input.season ?? null;
    const episode = input.episode ?? null;
    assertEpisode(input.type, season, episode);
    await db.setWatched(c.env.DB, c.get('user').profileId, input.type, input.id, season, episode, input.watched);
    return c.body(null, 204);
  })
  .get('/lists/:list', async (c) => {
    const { list } = params(c, z.object({ list: listName }));
    return c.json(await db.listItems(c.env.DB, c.get('user').profileId, list));
  })
  .put('/lists/:list/:type/:id', async (c) => {
    const { list, type, id } = params(c, title.extend({ list: listName }));
    // The title is looked up here rather than taken from the browser.
    await db.addItem(c.env.DB, c.get('user').profileId, list, await (await tmdb(c)).details(type, id));
    return c.body(null, 204);
  })
  .delete('/lists/:list/:type/:id', async (c) => {
    const { list, type, id } = params(c, title.extend({ list: listName }));
    await db.removeItem(c.env.DB, c.get('user').profileId, list, type, id);
    return c.body(null, 204);
  });
