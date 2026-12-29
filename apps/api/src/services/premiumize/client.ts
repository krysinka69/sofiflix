import { z } from 'zod';
import { AppError } from '../../lib/errors';
import { fetchWithTimeout, readJson } from '../../lib/http';
import { logShape } from '../../lib/log';

/*
 * Written against Premiumize's published API description, version 1.7.2:
 * https://app.swaggerhub.com/apis-docs/premiumize.me/api
 * Every request carries `apikey`; both GET and POST are accepted.
 */
/** Filled in at build time by `npm run dev:fixtures` only, so no deployed setting can redirect a real key. */
declare const PREMIUMIZE_STAND_IN: string | undefined;
const BASE = typeof PREMIUMIZE_STAND_IN === 'string' ? PREMIUMIZE_STAND_IN : 'https://www.premiumize.me/api';

const optionalText = z.string().nullish().transform((v) => v || null);
/** Numbers sometimes arrive as strings. */
const optionalNumber = z.union([z.number(), z.string()]).nullish().transform((v) => {
  const number = v === null || v === undefined || v === '' ? NaN : Number(v);
  return Number.isFinite(number) ? number : null;
});
const id = z.union([z.string(), z.number()]).transform(String);
const optionalId = z.union([z.string(), z.number()]).nullish().transform((v) => (v ? String(v) : null));

const transfer = z.object({
  id, name: z.string().nullish().transform((v) => v ?? 'Unnamed transfer'), message: optionalText, status: z.string(),
  progress: optionalNumber, folder_id: optionalId, file_id: optionalId,
});

const account = z.object({
  customer_id: optionalId, premium_until: optionalNumber, limit_used: optionalNumber, space_used: optionalNumber,
});
type PremiumizeAccountInfo = z.output<typeof account>;

const cacheReply = z.object({
  // Things Premiumize does not hold come back as null in some of these lists.
  response: z.array(z.boolean().nullable()),
  transcoded: z.array(z.boolean().nullable()).nullish(),
  filename: z.array(z.string().nullable()).nullish(),
  filesize: z.array(optionalNumber).nullish(),
});

const directFile = z.object({ path: z.string(), size: optionalNumber, link: optionalText, stream_link: optionalText, transcode_status: optionalText });

const failure = z.object({ status: z.literal('error'), message: optionalText, code: optionalText });

/**
 * How the key is sent. The request body keeps it out of URLs, and so out of any
 * request log. The query string is the documented fallback.
 */
export type Transport = 'body' | 'query';

export interface PremiumizeCredential {
  apiKey: string;
  transport: Transport;
}

type Params = Record<string, string | string[] | undefined>;

function append(target: URLSearchParams, params: Params): void {
  for (const [key, value] of Object.entries(params)) {
    if (Array.isArray(value)) value.forEach((entry) => target.append(key, entry));
    else if (value !== undefined) target.set(key, value);
  }
}

export class PremiumizeClient {
  constructor(private readonly credential: PremiumizeCredential, private readonly signal?: AbortSignal) {}

  /** Finds out which way of sending the key this account accepts. */
  static async connect(apiKey: string): Promise<{ credential: PremiumizeCredential; account: PremiumizeAccountInfo }> {
    for (const transport of ['body', 'query'] as const) {
      const credential = { apiKey, transport };
      try {
        return { credential, account: await new PremiumizeClient(credential).account() };
      } catch (error) {
        if (!(error instanceof AppError && error.code === 'provider_auth') || transport === 'query') throw error;
      }
    }
    throw new AppError('provider_auth', 'Premiumize did not accept that API key.');
  }

  account = () => this.read('/account/info', {}, account);
  transfers = async () => (await this.read('/transfer/list', {}, z.object({ transfers: z.array(transfer).nullish().transform((v) => v ?? []) }))).transfers;

  /** Whether Premiumize already holds these torrents. Creates nothing in the account. */
  checkCache = (items: string[]) => this.read('/cache/check', { 'items[]': items }, cacheReply);
  /** Fresh links to the files of something Premiumize holds. Adds nothing to the account. */
  directDownload = async (src: string) => (await this.post('/transfer/directdl', { src }, z.object({ content: z.array(directFile).nullish().transform((v) => v ?? []) }))).content;

  createTransfer = (src: string) => this.post('/transfer/create', { src }, z.object({ id: optionalId }));

  private read<S extends z.ZodType>(path: string, params: Params, schema: S): Promise<z.output<S>> {
    const url = new URL(BASE + path);
    append(url.searchParams, params);
    if (this.credential.transport === 'query') {
      url.searchParams.set('apikey', this.credential.apiKey);
      return this.send(url, { method: 'GET' }, schema);
    }
    return this.send(url, { method: 'POST', body: new URLSearchParams({ apikey: this.credential.apiKey }) }, schema);
  }

  private post<S extends z.ZodType>(path: string, params: Params, schema: S): Promise<z.output<S>> {
    const url = new URL(BASE + path);
    const form = new URLSearchParams();
    append(form, params);
    if (this.credential.transport === 'query') url.searchParams.set('apikey', this.credential.apiKey);
    else form.set('apikey', this.credential.apiKey);
    return this.send(url, { method: 'POST', body: form }, schema);
  }

  private async send<S extends z.ZodType>(url: URL, init: RequestInit, schema: S): Promise<z.output<S>> {
    const response = await fetchWithTimeout(url, 'Premiumize', {
      ...init, headers: { accept: 'application/json' }, timeoutMs: 12_000, ...(this.signal ? { signal: this.signal } : {}),
    });
    if (response.status === 401 || response.status === 403) {
      await response.body?.cancel();
      throw new AppError('provider_auth', 'Premiumize did not accept the API key.');
    }
    if (response.status === 429) {
      await response.body?.cancel();
      throw new AppError('rate_limited', 'Premiumize is limiting requests. Try again in a moment.');
    }
    if (response.status >= 500) {
      await response.body?.cancel();
      throw new AppError('provider_error', `Premiumize is having problems (${response.status}).`);
    }
    // Premiumize reports most failures as HTTP 200 with status "error".
    const raw = await readJson(response, 'Premiumize', z.unknown(), 8_000_000);
    const failed = failure.safeParse(raw);
    if (failed.success) {
      const { code, message } = failed.data;
      if (code === 'authentication_failed' || /not logged in|customer_id|api ?key/i.test(message ?? '')) {
        throw new AppError('provider_auth', 'Premiumize did not accept the API key.');
      }
      throw new AppError('provider_error', message ? `Premiumize: ${message.slice(0, 200)}` : 'Premiumize could not do that.');
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      logShape('premiumize_reply', url.pathname, parsed.error);
      throw new AppError('provider_error', 'Premiumize sent a reply in an unexpected format.');
    }
    return parsed.data;
  }
}
