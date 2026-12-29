import type { Context } from 'hono';
import type { AppBindings } from '../env';
import { logError } from './log';

/** Answers with one JSON document per line, while the work goes on. Leaving the page ends it. */
export function jsonLines<T>(c: Context<AppBindings>, name: string, run: (send: (item: T) => void, signal: AbortSignal) => Promise<void>): Response {
  const stop = new AbortController();
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        await run((item) => { if (!stop.signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(item)}\n`)); }, stop.signal);
        if (!stop.signal.aborted) controller.close();
      } catch (error) {
        if (stop.signal.aborted) return;
        logError(`${name}_stream_failed`, error);
        controller.error(error);
      }
    },
    cancel() { stop.abort(); },
  });
  return c.body(stream, 200, { 'content-type': 'application/x-ndjson; charset=utf-8' });
}
