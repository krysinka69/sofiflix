/*
 * Regular expressions the owner writes. JavaScript has no time limit for them, so
 * the shapes that can take forever are refused and the text they see is short.
 */
export const MAX_PATTERN = 600;
const MAX_TEXT = 400;

/**
 * Finds a repeat without an upper limit around something that itself repeats or
 * offers alternatives, such as (a+)+ or (a|aa)*. Those can take exponential time.
 */
function runsAway(source: string): boolean {
  const groups: { risky: boolean }[] = [{ risky: false }];
  const unbounded = /^(?:[*+]|\{\d+,\})/;
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    const current = groups.at(-1)!;
    if (char === '\\') { i++; if (unbounded.test(source.slice(i + 1, i + 8))) current.risky = true; continue; }
    if (char === '[') {
      for (i++; i < source.length && source[i] !== ']'; i++) if (source[i] === '\\') i++;
      if (unbounded.test(source.slice(i + 1, i + 8))) current.risky = true;
      continue;
    }
    if (char === '(') { groups.push({ risky: false }); continue; }
    if (char === '|') { current.risky = true; continue; }
    if (char === ')') {
      const inner = groups.length > 1 ? groups.pop()! : { risky: false };
      const repeats = unbounded.test(source.slice(i + 1, i + 8));
      if (repeats && inner.risky) return true;
      const outer = groups.at(-1)!;
      // Alternatives alone are harmless until something repeats them.
      if (repeats || inner.risky) outer.risky = true;
      continue;
    }
    if (unbounded.test(source.slice(i + 1, i + 8))) current.risky = true;
  }
  return false;
}

/** Accepts `text` and `/text/flags`. Upper and lower case are the same unless flags are given. */
export function compilePattern(raw: string): { regex: RegExp } | { problem: string } {
  if (!raw.trim()) return { problem: 'Enter a pattern.' };
  if (raw.length > MAX_PATTERN) return { problem: `Keep it under ${MAX_PATTERN} characters.` };
  const wrapped = /^\/(.+)\/([a-z]*)$/s.exec(raw);
  const source = wrapped?.[1] ?? raw;
  // "g" and "y" remember where they stopped, which breaks testing one text after another.
  const flags = [...new Set(wrapped ? wrapped[2]!.replace(/[gy]/g, '') : 'i')].join('');
  if (runsAway(source)) return { problem: 'This repeats a group that itself repeats or has alternatives, which can take forever. Remove one of the two repeats.' };
  try {
    return { regex: new RegExp(source, flags) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message.replace(/^Invalid regular expression: /, '') : 'This is not a valid pattern.' };
  }
}

export const testPattern = (regex: RegExp, text: string) => regex.test(text.slice(0, MAX_TEXT));
