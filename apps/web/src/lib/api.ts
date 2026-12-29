import type { ApiErrorBody, ErrorCode } from '@sofiflix/shared';

export class ApiError extends Error {
  constructor(readonly code: ErrorCode | 'offline', message: string, readonly status: number) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
  /** Lets a final progress save outlive the page. */
  keepalive?: boolean;
}

let watching: string | null = null;
/** Says for whom this page was opened. The server refuses to save anything once somebody else was chosen, for example in another tab. */
export const identifyAs = (profile: string | null): void => { watching = profile; };

async function request(path: string, { method = 'GET', body, signal, keepalive }: ApiOptions): Promise<Response> {
  try {
    return await fetch(`/api${path}`, {
      method, credentials: 'same-origin',
      ...(signal ? { signal } : {}), ...(keepalive ? { keepalive } : {}),
      headers: { ...(watching && { 'x-profile': watching }), ...(body !== undefined && { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw offline();
  }
}

const offline = () => new ApiError('offline', 'Sofiflix could not be reached. Check your connection.', 0);

function failure(status: number, text: string): ApiError {
  let details: ApiErrorBody['error'] | undefined;
  try {
    details = (JSON.parse(text) as ApiErrorBody).error;
  } catch { /* not from the API, for example a proxy error page */ }
  if (details?.code === 'profile_changed') window.location.assign('/');
  return new ApiError(details?.code ?? 'internal', details?.message ?? 'Something went wrong. Try again.', status);
}

export async function api<T = void>(path: string, options: ApiOptions = {}): Promise<T> {
  const response = await request(path, options);
  if (response.status === 204 || response.status === 201 && response.headers.get('content-length') === '0') return undefined as T;
  const text = await response.text();
  if (response.ok) return (text ? JSON.parse(text) : undefined) as T;
  throw failure(response.status, text);
}

/** For answers that are plain text. */
export async function apiText(path: string, signal: AbortSignal): Promise<string> {
  const response = await request(path, { signal });
  const text = await response.text();
  if (response.ok) return text;
  throw failure(response.status, text);
}

/** For answers that are a file. */
export async function apiBlob(path: string, options: ApiOptions): Promise<Blob> {
  const response = await request(path, options);
  if (response.ok) return response.blob();
  throw failure(response.status, await response.text());
}

/** For answers that arrive in pieces, one JSON value per line. Returns the last one. */
export async function apiStream<T>(path: string, options: ApiOptions, onItem: (item: T) => void): Promise<T> {
  const response = await request(path, options);
  if (!response.ok || !response.body) throw failure(response.status, await response.text());
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = '';
  let last: T | undefined;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      const lines = (rest + (value ?? '')).split('\n');
      rest = done ? '' : lines.pop()!;
      for (const line of lines) {
        if (!line) continue;
        last = JSON.parse(line) as T;
        onItem(last);
      }
      if (done) break;
    }
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw offline();
  }
  if (last === undefined) throw offline();
  return last;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

export function queryString(params: Record<string, string | number | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  const text = search.toString();
  return text ? `?${text}` : '';
}
