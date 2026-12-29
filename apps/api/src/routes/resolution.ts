import { SERVICE_IDS, type SubtitleSearch } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { titleSchema, toRequest } from '../engine/request';
import type { AppBindings } from '../env';
import { jsonLines } from '../lib/json-lines';
import { body, params, query } from '../lib/validate';
import { sourceRef } from '../resolution/refs';
import { findSubtitles, openSource, prepareSource, readSubtitle, transferState } from '../resolution/resolve';

const ref = z.object({ ref: sourceRef });

export const resolution = new Hono<AppBindings>()
  .post('/', async (c) => c.json(await openSource(c.env, c.get('user').userId, (await body(c, ref)).ref)))
  .post('/prepare', async (c) => c.json(await prepareSource(c.env, c.get('user').userId, (await body(c, ref)).ref), 202))
  .get('/prepare/:service/:id', async (c) => {
    const { service, id } = params(c, z.object({ service: z.enum(SERVICE_IDS), id: z.string().regex(/^[\w-]{1,120}$/) }));
    return c.json(await transferState(c.env, c.get('user').userId, service, id));
  })
  .post('/subtitles', async (c) => {
    const { fileName, sizeBytes, ...title } = await body(c, titleSchema.extend({ fileName: z.string().max(500).nullish(), sizeBytes: z.number().positive().nullish() }));
    const request = await toRequest(c, title);
    return jsonLines<SubtitleSearch>(c, 'subtitles', (send, signal) => findSubtitles(c.env, c.get('user').userId, request, { name: fileName ?? null, size: sizeBytes ?? null }, send, signal));
  })
  .get('/subtitle', async (c) => {
    const text = await readSubtitle(c.env, c.get('user').userId, query(c, ref).ref);
    return c.body(text, 200, { 'content-type': 'text/vtt; charset=utf-8', 'cache-control': 'private, max-age=3600' });
  });
