import type { z } from 'zod';
import { AppError, isAppError } from './errors';
import { logShape } from './log';

export interface RequestOptions extends RequestInit {
  timeoutMs?: number;
  maxBytes?: number;
}

/** fetch with a deadline. An outer signal, if given, can end it sooner. */
export async function fetchWithTimeout(url: string | URL, label: string, options: RequestOptions = {}): Promise<Response> {
  const { timeoutMs = 8000, maxBytes: _maxBytes, signal, ...init } = options;
  const deadline = AbortSignal.timeout(timeoutMs);
  try {
    return await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, deadline]) : deadline });
  } catch (error) {
    if (deadline.aborted || signal?.aborted) throw new AppError('upstream_timeout', `${label} took too long to answer.`);
    if (isAppError(error)) throw error;
    throw new AppError('upstream_error', `${label} could not be reached.`);
  }
}

/** Reads a body but refuses to buffer more than `maxBytes`. */
export async function readLimited(response: Response, label: string, maxBytes: number): Promise<Uint8Array> {
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new AppError('upstream_error', `${label} sent more data than expected.`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function readJson<S extends z.ZodType>(response: Response, label: string, schema: S, maxBytes = 8_000_000): Promise<z.output<S>> {
  const bytes = await readLimited(response, label, maxBytes);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new AppError('upstream_error', `${label} sent a reply that could not be read.`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    logShape('upstream_reply', label, parsed.error);
    throw new AppError('upstream_error', `${label} sent a reply in an unexpected format.`);
  }
  return parsed.data;
}

/** Runs tasks a few at a time, keeping results in order. */
export async function mapLimit<T, R>(items: T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await task(items[index]!);
    }
  }));
  return results;
}
