import { z } from 'zod';
import type { TorrentLocation } from '../addons/types';
import { AppError } from '../lib/errors';
import { keyShape, magnetOf, nameOf, notReady, pause, refusedKey, requireFile, serviceJson, targetFor } from './debrid/shared';
import type { DebridService, ServiceDefinition } from './debrid/types';

/*
 * Written against https://docs.alldebrid.com/ (v4 and v4.1).
 * Like Real-Debrid it cannot say what it holds without adding the torrent.
 */
const NAME = 'AllDebrid';
const BASE = 'https://api.alldebrid.com';

const problem = z.object({ code: z.string(), message: z.string().nullish() });
const reply = z.union([z.object({ status: z.literal('success'), data: z.unknown() }), z.object({ status: z.literal('error'), error: problem })]);
const magnetId = z.union([z.number(), z.string()]).transform(String);

/** Folders have entries (e), files a size (s) and a link (l). */
interface Node { n: string; s?: number | undefined; l?: string | undefined; e?: Node[] | undefined }
const node: z.ZodType<Node> = z.lazy(() => z.object({ n: z.string(), s: z.number().optional(), l: z.string().optional(), e: z.array(node).optional() }));
const flatten = (nodes: Node[], folder = '', depth = 0): { path: string; size: number | null; link: string | null }[] =>
  nodes.flatMap((entry) => (entry.e ? (depth < 12 ? flatten(entry.e, `${folder}${entry.n}/`, depth + 1) : []) : [{ path: folder + entry.n, size: entry.s ?? null, link: entry.l ?? null }]));

const MESSAGES: Record<string, string> = {
  MAGNET_MUST_BE_PREMIUM: 'needs a premium account for this', MUST_BE_PREMIUM: 'needs a premium account for this', MAGNET_TOO_MANY_ACTIVE: 'has too many active torrents. Wait for one to finish',
  MAGNET_NO_SERVER: 'does not accept requests from this server', NO_SERVER: 'does not accept requests from this server', AUTH_BLOCKED: 'blocked this key for requests from here. Check your email from them, or your account page',
  LINK_DOWN: 'no longer has this file', LINK_HOST_UNAVAILABLE: 'cannot reach this file right now', FREE_TRIAL_LIMIT_REACHED: 'has reached the limit of the free trial',
};
function explain({ code }: z.output<typeof problem>): AppError {
  if (code === 'AUTH_BAD_APIKEY' || code === 'AUTH_MISSING_APIKEY') return refusedKey(NAME);
  if (code.startsWith('AUTH_')) return new AppError('provider_auth', MESSAGES[code] ? `${NAME} ${MESSAGES[code]}.` : `${NAME} refused this account.`);
  return new AppError('provider_error', MESSAGES[code] ? `${NAME} ${MESSAGES[code]}.` : `${NAME} could not do that (${code.slice(0, 60)}).`);
}

function createService(key: string): DebridService {
  async function call<S extends z.ZodType>(path: string, schema: S, signal: AbortSignal, form?: Record<string, string>): Promise<z.output<S>> {
    const { data } = await serviceJson(NAME, BASE + path, reply, { headers: { authorization: `Bearer ${key}` }, signal, ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}) });
    if (data.status === 'error') throw explain(data.error);
    const parsed = schema.safeParse(data.data);
    if (!parsed.success) throw new AppError('provider_error', `${NAME} sent a reply in an unexpected format.`);
    return parsed.data;
  }
  async function add(source: TorrentLocation, signal: AbortSignal, title?: string) {
    const { magnets: [magnet] } = await call('/v4/magnet/upload', z.object({ magnets: z.array(z.object({ id: magnetId.optional(), ready: z.boolean().optional(), error: problem.optional() })) }), signal, { 'magnets[]': magnetOf(source, title) });
    if (magnet?.error) throw explain(magnet.error);
    if (!magnet?.id) throw new AppError('provider_error', `${NAME} did not accept this torrent.`);
    return { id: magnet.id, ready: magnet.ready === true };
  }

  return {
    check: null,
    async account(signal) {
      const { user } = await call('/v4/user', z.object({ user: z.object({ username: z.string(), isPremium: z.boolean(), isTrial: z.boolean().optional(), premiumUntil: z.number().nullish() }) }), signal);
      const active = user.isPremium || user.isTrial === true;
      return {
        username: user.username, plan: user.isPremium ? 'Premium' : user.isTrial ? 'Trial' : 'Free', premiumUntil: user.premiumUntil ? user.premiumUntil * 1000 : null, used: null,
        state: active ? 'ok' : 'degraded', message: active ? null : 'Connected, but this account is not premium, so it cannot open torrents.',
      };
    },

    async open(source, wanted, signal) {
      // Remembered, so that a torrent the owner is already fetching is never removed.
      const before = new Set((await call('/v4.1/magnet/status', z.object({ magnets: z.array(z.object({ id: magnetId })) }), signal, {})).magnets.map((magnet) => magnet.id));
      const { id, ready } = await add(source, signal);
      if (!ready) {
        if (before.has(id)) throw new AppError('not_ready', `${NAME} is still fetching this.`);
        await call('/v4/magnet/delete', z.unknown(), AbortSignal.timeout(5000), { id }).catch(() => {});
        throw notReady(NAME);
      }
      const { magnets: [magnet] } = await call('/v4/magnet/files', z.object({ magnets: z.array(z.object({ files: z.array(node).optional(), error: problem.optional() })) }), signal, { 'id[]': id });
      if (magnet?.error) throw explain(magnet.error);
      const files = flatten(magnet?.files ?? []);
      const file = requireFile(files, source, wanted);
      if (!file.link) throw new AppError('link_expired', `${NAME} gave no link for this file. Pick another source.`);

      const opened = await call('/v4/link/unlock', z.object({ link: z.string().nullish(), delayed: z.number().nullish() }), signal, { link: file.link });
      let link = opened.link;
      // Rarely, a link has to be prepared. The documentation asks for five seconds between questions.
      for (let i = 0; !link && opened.delayed && i < 3; i++) {
        await pause(5000, signal);
        const state = await call('/v4/link/delayed', z.object({ status: z.number(), link: z.string().nullish() }), signal, { id: String(opened.delayed) });
        if (state.status === 3) break;
        link = state.link;
      }
      if (!link) throw new AppError('provider_error', `${NAME} could not prepare a link for this file. Try again in a moment.`);
      // Subtitles would each need unlocking first, so they are left to subtitle add-ons.
      return targetFor(link, nameOf(file.path));
    },

    prepare: async (source, title, _wanted, signal) => ({ transferId: (await add(source, signal, title)).id }),

    async transfer(id, signal) {
      const shape = z.object({ statusCode: z.number(), size: z.number().nullish(), downloaded: z.number().nullish() });
      const { magnets } = await call('/v4.1/magnet/status', z.object({ magnets: z.union([shape, z.array(shape)]) }), signal, { id });
      const magnet = Array.isArray(magnets) ? magnets[0] : magnets;
      if (!magnet) throw new AppError('not_found', `${NAME} no longer has this download.`);
      const { statusCode, size, downloaded } = magnet;
      return {
        status: statusCode === 4 ? 'finished' : statusCode > 4 ? 'failed' : 'running', progress: size && downloaded ? Math.min(downloaded / size, 1) : null,
        message: statusCode === 15 ? 'Nobody is sharing it any more.' : statusCode === 8 ? 'It is too big.' : statusCode > 4 ? `${NAME} could not fetch it.` : null,
      };
    },
  };
}

export const allDebrid: ServiceDefinition = {
  id: 'alldebrid', name: NAME, shortName: 'AD', description: 'Opens torrents your add-ons find. It cannot say in advance what it has ready.',
  keyLabel: 'API key', keyUrl: 'https://alldebrid.com/apikeys/', checksCache: false,
  async connect(key) {
    await createService(keyShape(NAME, key)).account(AbortSignal.timeout(15_000));
    return key;
  },
  create: createService,
};
