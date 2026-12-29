import { apiBlob } from './api';

/** Sharp on the largest tile, also on dense screens, and still only some tens of kilobytes. */
const SIDE = 384;

/** What somebody pasted, as an address. Null while it does not look like one. */
export function pictureLink(text: string): string | null {
  const link = text.trim();
  if (/^data:image\/[\w.+-]+[;,]/i.test(link)) return link;
  const url = /^https?:\/\//i.test(link) ? link.replace(/^http:/i, 'https:') : `https://${link}`;
  return URL.canParse(url) && /^[^\s/]+\.[a-z]{2,}(\/|\?)./i.test(url.slice(8)) ? url : null;
}

/** The part of a picture that fills a square. Tall ones keep more of the top, where faces are. */
export function square(width: number, height: number): { x: number; y: number; side: number } {
  const side = Math.min(width, height);
  return { x: (width - side) / 2, y: (height - side) / 3, side };
}

/** Cuts a picture to a small square JPEG, as a data address. `behind` shows through where it is transparent. */
async function cut(source: string, behind: string): Promise<string> {
  const image = new Image();
  image.src = source;
  try {
    await image.decode();
  } catch {
    throw new Error('That picture could not be opened. Try another one.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const context = canvas.getContext('2d')!;
  context.fillStyle = behind;
  context.fillRect(0, 0, SIDE, SIDE);
  context.imageSmoothingQuality = 'high';
  // Drawings may come without a size of their own.
  const { x, y, side } = square(image.naturalWidth || SIDE, image.naturalHeight || SIDE);
  context.drawImage(image, x, y, side, side, 0, 0, SIDE, SIDE);
  return canvas.toDataURL('image/jpeg', 0.86);
}

export async function pictureFromFile(file: Blob, behind: string): Promise<string> {
  const address = URL.createObjectURL(file);
  try {
    return await cut(address, behind);
  } finally {
    URL.revokeObjectURL(address);
  }
}

/** Other sites rarely let a page read their pictures, so the server fetches them. */
export const pictureFromLink = async (link: string, behind: string, signal: AbortSignal): Promise<string> =>
  link.startsWith('data:') ? cut(link, behind) : pictureFromFile(await apiBlob('/profiles/picture', { method: 'POST', body: { link }, signal }), behind);
