import { z } from 'zod';
import { AppError } from '../lib/errors';
import { mapLimit } from '../lib/http';
import { isVideoFile } from '../lib/release';
import { keyShape, magnetOf, nameOf, notReady, refusedKey, requireFile, serviceJson, targetFor, timeOf } from './debrid/shared';
import type { DebridService, ServiceDefinition } from './debrid/types';

/* Written against https://api.torbox.app/docs (API v1). */
const NAME = 'TorBox';
const BASE = 'https://api.torbox.app/v1/api';
const PLANS = ['Free', 'Essential', 'Pro', 'Standard'];
const AT_ONCE = 80;

const reply = z.object({ success: z.boolean(), error: z.string().nullish(), detail: z.string().nullish(), data: z.unknown().optional() });
const file = z.object({ id: z.number(), name: z.string(), size: z.number().nullish(), infected: z.boolean().nullish() });
const item = z.object({ id: z.number(), files: z.array(file).nullish(), download_finished: z.boolean().nullish(), download_present: z.boolean().nullish(), download_state: z.string().nullish(), progress: z.number().nullish() });
const MESSAGES: Record<string, string> = {
  PLAN_RESTRICTED_FEATURE: 'does not include this in your plan', MONTHLY_LIMIT: 'has reached its limit for this month', COOLDOWN_LIMIT: 'asks you to wait before adding more', ACTIVE_LIMIT: 'has too many active downloads. Wait for one to finish',
  DOWNLOAD_TOO_LARGE: 'says this is too big for your plan',
};

function createService(key: string): DebridService {
  async function call<S extends z.ZodType>(path: string, schema: S, signal: AbortSignal, init: RequestInit = {}): Promise<z.output<S>> {
    const { status, data } = await serviceJson(NAME, BASE + path, reply, { ...init, headers: { authorization: `Bearer ${key}`, ...(init.headers as Record<string, string> | undefined) }, signal });
    if (!data.success || status >= 400) {
      const code = data.error ?? '';
      if (status === 401 || status === 403 || code === 'BAD_TOKEN' || code === 'NO_AUTH') throw refusedKey(NAME);
      if (code === 'DOWNLOAD_NOT_CACHED') throw notReady(NAME);
      // Their explanations are written for people. Links are taken out, in case one repeats a request.
      throw new AppError('provider_error', MESSAGES[code] ? `${NAME} ${MESSAGES[code]}.` : `${NAME}: ${(data.detail ?? 'that did not work.').replace(/https?:\/\/\S+/g, '').slice(0, 160)}`);
    }
    const parsed = schema.safeParse(data.data);
    if (!parsed.success) throw new AppError('provider_error', `${NAME} sent a reply in an unexpected format.`);
    return parsed.data;
  }
  const add = (fields: Record<string, string>, signal: AbortSignal) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return call('/torrents/createtorrent', z.object({ torrent_id: z.number(), details: item.nullish() }), signal, { method: 'POST', body: form });
  };
  const byId = (id: string | number, signal: AbortSignal) => call(`/torrents/myitem?id=${encodeURIComponent(id)}&bypass_cache=true`, item, signal);

  return {
    async account(signal) {
      const user = await call('/user/me', z.object({ plan: z.number(), premium_expires_at: z.string().nullish() }), signal);
      const free = user.plan === 0;
      return { username: null, plan: PLANS[user.plan] ?? `Plan ${user.plan}`, premiumUntil: free ? null : timeOf(user.premium_expires_at), used: null, state: 'ok', message: free ? 'You are on the free plan, which has tight limits.' : null };
    },

    async check(hashes, signal) {
      const batches = Array.from({ length: Math.ceil(hashes.length / AT_ONCE) }, (_, i) => hashes.slice(i * AT_ONCE, (i + 1) * AT_ONCE));
      const held = await mapLimit(batches, 2, (batch) => call(`/torrents/checkcached?format=list&list_files=true&hash=${batch.join(',')}`, z.array(z.object({ hash: z.string(), size: z.number().nullish(), files: z.array(file.pick({ name: true, size: true })).nullish() })).nullish(), signal));
      const byHash = new Map(held.flatMap((list) => list ?? []).map((entry) => [entry.hash.toLowerCase(), entry]));
      return hashes.map((hash) => {
        const entry = byHash.get(hash);
        const videos = (entry?.files ?? []).filter((candidate) => isVideoFile(candidate.name));
        return { cached: !!entry, converted: false, fileName: videos.length === 1 ? nameOf(videos[0]!.name) : null, sizeBytes: videos.length === 1 ? videos[0]!.size ?? null : null };
      });
    },

    async open(source, wanted, signal) {
      const added = await add({ magnet: magnetOf(source), add_only_if_cached: 'true', details: 'true', seed: '3' }, signal);
      const entry = added.details?.files?.length ? added.details : await byId(added.torrent_id, signal);
      if (!entry.files?.length) throw notReady(NAME);
      const chosen = requireFile(entry.files.filter((candidate) => !candidate.infected).map((candidate) => ({ id: candidate.id, path: candidate.name, size: candidate.size ?? null })), source, wanted);
      // The documentation asks for the key in the address here. Only the server sees it.
      const query = new URLSearchParams({ token: key, torrent_id: String(added.torrent_id), file_id: String(chosen.id) });
      return targetFor(await call(`/torrents/requestdl?${query}`, z.string(), signal), nameOf(chosen.path));
    },

    prepare: async (source, title, _wanted, signal) => ({ transferId: String((await add({ magnet: magnetOf(source, title), seed: '3' }, signal)).torrent_id) }),

    async transfer(id, signal) {
      const entry = await byId(id, signal);
      const done = entry.download_finished === true && entry.download_present === true;
      const failed = /error|missingFiles|failed/i.test(entry.download_state ?? '');
      return { status: done ? 'finished' : failed ? 'failed' : 'running', progress: entry.progress ?? null, message: failed ? `${NAME} could not fetch it.` : /stalled/i.test(entry.download_state ?? '') ? 'Waiting for someone who shares it.' : null };
    },
  };
}

export const torBox: ServiceDefinition = {
  id: 'torbox', name: NAME, shortName: 'TB', description: 'Says what it has ready and opens torrents your add-ons find.',
  keyLabel: 'API key', keyUrl: 'https://torbox.app/settings', checksCache: true,
  async connect(key) {
    await createService(keyShape(NAME, key)).account(AbortSignal.timeout(15_000));
    return key;
  },
  create: createService,
};
