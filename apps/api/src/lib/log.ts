import type { z } from 'zod';

const SECRETS: [RegExp, string][] = [
  [/([?&](?:apikey|api_key|access_token|token|key)=)[^&\s"']+/gi, '$1[redacted]'],
  [/(bearer\s+)[\w.~+/=-]+/gi, '$1[redacted]'],
  [/https?:\/\/[^\s"']+/gi, '[url]'],
];

export function redact(text: string): string {
  return SECRETS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text);
}

/** Structured, and scrubbed of keys and URLs. Media links count as sensitive. */
export function logError(event: string, error: unknown, fields: Record<string, string | number> = {}): void {
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error(JSON.stringify({ event, detail: redact(detail), ...fields }));
}

/**
 * Records which fields of an outside reply did not fit. Only names, expected and
 * received types are kept, because the values can be private.
 */
export function logShape(event: string, path: string, error: z.ZodError): void {
  const fields = error.issues.slice(0, 5).map((issue) => {
    const received = /received (\w+)/.exec(issue.message)?.[1] ?? 'other';
    return `${issue.path.map((key) => (typeof key === 'number' ? '#' : String(key))).join('.') || '(root)'}: ${'expected' in issue ? issue.expected : issue.code}, got ${received}`;
  });
  console.error(JSON.stringify({ event, path, fields: [...new Set(fields)] }));
}
