import type { Env } from '../env';
import { AppError } from '../lib/errors';
import { readLimited } from '../lib/http';
import { fetchOutside, outsideUrl } from '../lib/public-fetch';

const LARGEST = 10_000_000;
const ascii = (bytes: Uint8Array, from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));

/** What a file is, going by its first bytes. Never by what the host says, and never SVG, which can carry scripts. */
export function pictureType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (ascii(bytes, 0, 8) === '\x89PNG\r\n\x1a\n') return 'image/png';
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return 'image/gif';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (/^ftypavi[fs]$/.test(ascii(bytes, 4, 12))) return 'image/avif';
  return null;
}

/** Fetches a picture somebody gave the link of, so that their browser can cut it to size. Browsers may not read files of other sites themselves. */
export async function fetchPicture(env: Env, link: string): Promise<{ bytes: Uint8Array; type: string }> {
  const result = await fetchOutside(outsideUrl(link, env), 'That site', env, { headers: { accept: 'image/avif,image/webp,image/*;q=0.8', 'user-agent': 'stream-client' }, timeoutMs: 12_000 });
  if ('leavesTo' in result) throw new AppError('provider_error', 'That link leads somewhere else.');
  const { response } = result;
  const refuse = async (message: string) => { await response.body?.cancel(); return new AppError('provider_error', message); };
  if (response.status === 404 || response.status === 410) throw await refuse('There is no picture at that link any more.');
  if (!response.ok) throw await refuse('That site does not hand out its picture. Save it and choose the file instead.');
  if (/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) throw await refuse('That link opens a web page, not a picture. Copy the address of the picture itself.');
  if (Number(response.headers.get('content-length') ?? 0) > LARGEST) throw await refuse('That picture is larger than 10 MB.');
  const bytes = await readLimited(response, 'That site', LARGEST);
  const type = pictureType(bytes);
  if (!type) throw new AppError('unsupported_media', 'That is not a picture this can show. Use a JPG, PNG, WebP, AVIF or GIF.');
  return { bytes, type };
}
