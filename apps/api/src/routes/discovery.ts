import { BROWSER_FORMATS, type DiscoveryResult } from '@sofiflix/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { listConnections } from '../db/connections';
import { activeConfig } from '../db/engine';
import { loadAddons, loadServices } from '../engine/connect';
import { titleSchema, toRequest } from '../engine/request';
import { search } from '../engine/run';
import type { AppBindings } from '../env';
import { jsonLines } from '../lib/json-lines';
import { body } from '../lib/validate';
import { limitLookups } from '../middleware/security';
import { createRef } from '../resolution/refs';

/** Answers with one JSON document per line, each a complete picture of the search so far. */
export const discovery = new Hono<AppBindings>().post('/', limitLookups, async (c) => {
  const { userId, preferences } = c.get('user');
  const { showAll, plays, ...title } = await body(c, titleSchema.extend({ showAll: z.boolean().default(false), plays: z.array(z.enum(BROWSER_FORMATS)).max(BROWSER_FORMATS.length).nullable().default(null) }));
  const [request, rows, { config, name }] = await Promise.all([toRequest(c, title, plays), listConnections(c.env.DB, userId), activeConfig(c.env.DB, userId)]);
  const { services, warnings } = await loadServices(c.env, rows, config);

  return jsonLines<DiscoveryResult>(c, 'discovery', async (send, signal) => {
    const results = search({
      config, configName: name, addons: loadAddons(c.env, rows, config), services, request, audioLanguage: preferences.audioLanguage, showAll, warnings, signal,
      seal: (ref) => createRef(c.env, userId, 'play', ref),
    });
    for await (const result of results) {
      if (signal.aborted) return;
      send(result);
    }
  });
});
