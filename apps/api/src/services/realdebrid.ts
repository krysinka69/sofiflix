import { z } from 'zod';
import type { TorrentLocation } from '../addons/types';
import { AppError } from '../lib/errors';
import { fetchWithTimeout } from '../lib/http';
import { keyShape, magnetOf, nameOf, notReady, pause, refusedKey, requireFile, serviceJson, targetFor, timeOf } from './debrid/shared';
import type { DebridService, ServiceDefinition, WantedFile } from './debrid/types';

/*
 * Written against https://api.real-debrid.com/ (REST API 1.0).
 * Real-Debrid switched off its way of asking what it holds, so the only way to
 * find out is to add a torrent. Sofiflix does that when you choose one, and takes
 * it out again if it was not ready.
 */
const NAME = 'Real-Debrid';
const BASE = 'https://api.real-debrid.com/rest/1.0';

const failure = z.object({ error: z.string(), error_code: z.number().nullish() });
const user = z.object({ username: z.string(), type: z.string(), expiration: z.string().nullish() });
const torrent = z.object({
  id: z.string(), hash: z.string(), status: z.string(), progress: z.number().nullish(), links: z.array(z.string()).nullish().transform((v) => v ?? []),
  files: z.array(z.object({ id: z.number(), path: z.string(), bytes: z.number(), selected: z.number() })).nullish().transform((v) => v ?? []),
});
type Torrent = z.output<typeof torrent>;
const MESSAGES: Record<number, string> = {
  20: 'needs a premium account for this', 21: 'has too many active downloads. Wait for one to finish', 23: 'has used up its traffic for today', 34: 'is limiting requests. Try again in a moment',
  35: 'refuses this file', 36: 'has reached its fair-use limit',
};

const BUSY = ['magnet_conversion', 'waiting_files_selection', 'queued', 'downloading', 'compressing', 'uploading'];

function createService(key: string): DebridService {
  const headers = { authorization: `Bearer ${key}` };
  async function call<S extends z.ZodType>(path: string, schema: S, signal: AbortSignal, form?: Record<string, string>): Promise<z.output<S>> {
    const { status, data } = await serviceJson(NAME, BASE + path, z.unknown(), { headers, signal, ...(form ? { method: 'POST', body: new URLSearchParams(form) } : {}) });
    const failed = failure.safeParse(data);
    if (failed.success || status >= 400) {
      const code = failed.data?.error_code ?? 0;
      if (status === 401 || code === 8 || code === 9) throw refusedKey(NAME);
      throw new AppError(code === 34 ? 'rate_limited' : 'provider_error', MESSAGES[code] ? `${NAME} ${MESSAGES[code]}.` : `${NAME} could not do that${failed.data ? ` (${failed.data.error.slice(0, 80)})` : ''}.`);
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new AppError('provider_error', `${NAME} sent a reply in an unexpected format.`);
    return parsed.data;
  }
  /** These two answer without a body. */
  async function send(method: string, path: string, signal: AbortSignal, form?: Record<string, string>) {
    const response = await fetchWithTimeout(BASE + path, NAME, { method, headers, signal, ...(form ? { body: new URLSearchParams(form) } : {}) });
    await response.body?.cancel();
    if (!response.ok) throw new AppError('provider_error', `${NAME} could not do that (${response.status}).`);
  }
  const info = (id: string, signal: AbortSignal) => call(`/torrents/info/${encodeURIComponent(id)}`, torrent, signal);
  const add = (source: TorrentLocation, signal: AbortSignal, title?: string) => call('/torrents/addMagnet', z.object({ id: z.string() }), signal, { magnet: magnetOf(source, title) });
  const files = (entry: Torrent) => entry.files.map((file) => ({ ...file, size: file.bytes }));

  /** Reading the list of files takes a moment when the torrent is new to the service. */
  async function withFiles(id: string, tries: number, signal: AbortSignal): Promise<Torrent> {
    let entry = await info(id, signal);
    for (let i = 0; i < tries && entry.status === 'magnet_conversion'; i++) {
      await pause(1000, signal);
      entry = await info(id, signal);
    }
    return entry;
  }

  async function linkOf(entry: Torrent, source: TorrentLocation, wanted: WantedFile, signal: AbortSignal) {
    const selected = files(entry).filter((file) => file.selected === 1);
    const file = requireFile(selected, source, wanted);
    // There is one link per selected file, in the same order. A single link for several files is an archive.
    const link = entry.links.length === selected.length ? entry.links[selected.indexOf(file)] : undefined;
    if (!link) throw new AppError('provider_error', `${NAME} packed this torrent into an archive, which cannot be played. Pick another source.`);
    const opened = await call('/unrestrict/link', z.object({ download: z.string(), filename: z.string() }), signal, { link });
    return targetFor(opened.download, nameOf(file.path));
  }

  return {
    check: null,
    async account(signal) {
      const { username, type, expiration } = await call('/user', user, signal);
      const premium = type === 'premium';
      return { username, plan: premium ? 'Premium' : 'Free', premiumUntil: premium ? timeOf(expiration) : null, used: null, state: premium ? 'ok' : 'degraded', message: premium ? null : 'Connected, but this account is not premium, so it cannot open torrents.' };
    },

    async open(source, wanted, signal) {
      const known = ((await call('/torrents?limit=100', z.array(torrent.omit({ files: true })).nullable(), signal)) ?? []).filter((entry) => entry.hash.toLowerCase() === source.infoHash);
      const done = known.find((entry) => entry.status === 'downloaded');
      if (done) {
        const entry = await info(done.id, signal);
        try {
          return await linkOf(entry, source, wanted, signal);
        } catch (error) {
          // The episode may not have been among the files chosen that time.
          if (!files(entry).some((file) => file.selected === 0)) throw error;
        }
      } else if (known.some((entry) => BUSY.includes(entry.status))) throw new AppError('not_ready', `${NAME} is still fetching this.`);

      const { id } = await add(source, signal);
      let keep = false;
      try {
        const entry = await withFiles(id, 2, signal);
        if (entry.status !== 'waiting_files_selection' && entry.status !== 'downloaded') throw notReady(NAME);
        if (entry.status === 'waiting_files_selection') {
          const file = requireFile(files(entry), source, wanted);
          await send('POST', `/torrents/selectFiles/${encodeURIComponent(id)}`, signal, { files: String(file.id) });
        }
        const ready = await info(id, signal);
        if (ready.status !== 'downloaded') throw notReady(NAME);
        const target = await linkOf(ready, source, wanted, signal);
        keep = true;
        return target;
      } finally {
        // Its own time limit, because the outer one may be what ended this.
        if (!keep) await send('DELETE', `/torrents/delete/${encodeURIComponent(id)}`, AbortSignal.timeout(5000)).catch(() => {});
      }
    },

    async prepare(source, title, wanted, signal) {
      const { id } = await add(source, signal, title);
      const entry = await withFiles(id, 3, signal);
      if (entry.status === 'waiting_files_selection') {
        const file = requireFile(files(entry), source, wanted);
        await send('POST', `/torrents/selectFiles/${encodeURIComponent(id)}`, signal, { files: String(file.id) });
      }
      return { transferId: id };
    },

    async transfer(id, signal) {
      const entry = await info(id, signal);
      // It took long to read the file list, so nothing was chosen when it was added.
      if (entry.status === 'waiting_files_selection') await send('POST', `/torrents/selectFiles/${encodeURIComponent(id)}`, signal, { files: 'all' });
      const failed = ['magnet_error', 'error', 'virus', 'dead'].includes(entry.status);
      return {
        status: entry.status === 'downloaded' ? 'finished' : failed ? 'failed' : 'running', progress: (entry.progress ?? 0) / 100,
        message: entry.status === 'virus' ? 'It was flagged as a virus.' : entry.status === 'dead' ? 'Nobody is sharing it any more.' : failed ? `${NAME} could not fetch it.` : null,
      };
    },
  };
}

export const realDebrid: ServiceDefinition = {
  id: 'realdebrid', name: NAME, shortName: 'RD', description: 'Opens torrents your add-ons find. It cannot say in advance what it has ready.',
  keyLabel: 'API token', keyUrl: 'https://real-debrid.com/apitoken', checksCache: false,
  async connect(key) {
    await createService(keyShape(NAME, key)).account(AbortSignal.timeout(15_000));
    return key;
  },
  create: createService,
};
