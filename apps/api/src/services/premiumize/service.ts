import { z } from 'zod';
import type { SubtitleFile } from '../../addons/types';
import { AppError } from '../../lib/errors';
import { mapLimit } from '../../lib/http';
import { keyShape, linkedSubtitles, magnetOf, nameOf, notReady, requireFile, targetFor } from '../debrid/shared';
import type { DebridService, ServiceDefinition } from '../debrid/types';
import { PremiumizeClient } from './client';

/* Premiumize as a debrid service. It only opens and fetches what add-ons find: the owner's own files there are never listed, played or changed. */
const CHECK_AT_ONCE = 100;
const credentialSchema = z.object({ apiKey: z.string(), transport: z.enum(['body', 'query']) });

function createService(json: string): DebridService {
  const credential = credentialSchema.parse(JSON.parse(json));
  const client = (signal: AbortSignal) => new PremiumizeClient(credential, signal);
  return {
    async account(signal) {
      const { customer_id, premium_until, limit_used } = await client(signal).account();
      const until = premium_until ? premium_until * 1000 : null;
      const active = until !== null && until > Date.now();
      const spent = (limit_used ?? 0) >= 1;
      return {
        username: customer_id, plan: active ? 'Premium' : 'Free', premiumUntil: until, used: limit_used, state: active && !spent ? 'ok' : 'degraded',
        message: !active ? 'Connected, but premium time has run out.' : spent ? 'The fair-use limit is used up.' : null,
      };
    },

    async check(hashes, signal) {
      const batches = Array.from({ length: Math.ceil(hashes.length / CHECK_AT_ONCE) }, (_, i) => hashes.slice(i * CHECK_AT_ONCE, (i + 1) * CHECK_AT_ONCE));
      const replies = await mapLimit(batches, 3, async (batch) => {
        const reply = await client(signal).checkCache(batch);
        return batch.map((_, i) => ({ cached: reply.response[i] ?? false, converted: reply.transcoded?.[i] ?? false, fileName: reply.filename?.[i] || null, sizeBytes: reply.filesize?.[i] ?? null }));
      });
      return replies.flat();
    },

    async open(torrent, wanted, signal) {
      const files = await client(signal).directDownload(magnetOf(torrent)).catch((error: unknown) => {
        // Account and connection problems already have a clear message. Anything else means it is not held.
        if (error instanceof AppError && error.code === 'provider_error') throw notReady('Premiumize');
        throw error;
      });
      const file = requireFile(files, torrent, wanted);
      const converted = !!file.stream_link && (file.transcode_status === 'finished' || file.transcode_status === 'good_as_is');
      const url = converted ? file.stream_link : file.link;
      if (!url) throw new AppError('link_expired', 'Premiumize gave no link for this file. Pick another source.');
      const subtitles: SubtitleFile[] = linkedSubtitles(file.path, files);
      return targetFor(url, nameOf(file.path), { converted, subtitles });
    },

    prepare: async (torrent, title, _wanted, signal) => ({ transferId: (await client(signal).createTransfer(magnetOf(torrent, title))).id }),

    async transfer(id, signal) {
      const transfer = (await client(signal).transfers()).find((entry) => entry.id === id);
      if (!transfer) throw new AppError('not_found', 'Premiumize no longer has this download.');
      const status = transfer.status === 'finished' || transfer.status === 'seeding' ? 'finished' : ['error', 'banned', 'timeout', 'deleted'].includes(transfer.status) ? 'failed' : 'running';
      return { status, progress: transfer.progress === null ? null : Math.min(Math.max(transfer.progress, 0), 1), message: transfer.message };
    },
  };
}

export const premiumize: ServiceDefinition = {
  id: 'premiumize', name: 'Premiumize', shortName: 'PM', description: 'Says what it has ready and opens torrents your add-ons find. Often has a version made for browsers.',
  keyLabel: 'API key', keyUrl: 'https://www.premiumize.me/account', checksCache: true,
  connect: async (key) => JSON.stringify((await PremiumizeClient.connect(keyShape('Premiumize', key))).credential),
  create: createService,
};
