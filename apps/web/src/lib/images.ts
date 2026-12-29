const BASE = 'https://image.tmdb.org/t/p';

/** The widths TMDB serves for each kind of artwork. */
const WIDTHS = {
  poster: [185, 342, 500, 780],
  backdrop: [300, 780, 1280],
  still: [185, 300],
  profile: [185],
} as const;
export type ImageKind = keyof typeof WIDTHS;

export const imageUrl = (path: string, width: number | 'original') => `${BASE}/${width === 'original' ? 'original' : `w${width}`}${path}`;

export function imageSources(path: string, kind: ImageKind): { src: string; srcSet: string } {
  const widths = WIDTHS[kind];
  const set = widths.map((width) => `${imageUrl(path, width)} ${width}w`);
  if (kind === 'backdrop' || kind === 'still') set.push(`${imageUrl(path, 'original')} 1920w`);
  return { src: imageUrl(path, widths[Math.min(1, widths.length - 1)]!), srcSet: set.join(', ') };
}
