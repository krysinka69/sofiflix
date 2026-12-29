import { ATTRIBUTE_VALUES, type Source } from '@sofiflix/shared';
import { parseLines, type Line } from './lines';

export const qualityLabel = (resolution: number | null): string => {
  if (!resolution) return 'Unknown';
  if (resolution >= 2160) return '4K';
  return `${resolution}p`;
};

export const SORTS = { best: 'Your order', resolution: 'Resolution', quality: 'Quality', size: 'File size' } as const;
export type SourceSort = keyof typeof SORTS;

export interface SourceFilter { resolution: string; language: string; addon: string }
export const NO_FILTER: SourceFilter = { resolution: 'all', language: 'all', addon: 'all' };

/** A source that several add-ons found belongs to each of them. */
const isFrom = (source: Source, addonId: string, addonName: string | undefined) => source.addonId === addonId || (!!addonName && source.alsoFrom.includes(addonName));

export function filterSources(sources: Source[], { resolution, language, addon }: SourceFilter, addonName?: string): Source[] {
  return sources.filter((source) =>
    (resolution === 'all' || qualityLabel(source.resolution) === resolution)
    // "Several languages" may well include the wanted one.
    && (language === 'all' || source.languages.includes(language) || source.languages.includes('multi'))
    && (addon === 'all' || isFrom(source, addon, addonName)));
}

const qualityRank = (source: Source) => {
  const order: readonly string[] = ATTRIBUTE_VALUES.quality;
  const index = order.indexOf(source.quality ?? '');
  return index === -1 ? order.length : index;
};

/** The server already put them in the owner's order, so equal entries keep that order. */
export function sortSources(sources: Source[], sort: SourceSort): Source[] {
  if (sort === 'best') return sources;
  const compare: Record<Exclude<SourceSort, 'best'>, (a: Source, b: Source) => number> = {
    resolution: (a, b) => (b.resolution ?? 0) - (a.resolution ?? 0),
    quality: (a, b) => qualityRank(a) - qualityRank(b),
    size: (a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0),
  };
  return [...sources].sort(compare[sort]);
}

/** What could start by itself, best first. Moving between episodes, whatever resembles the last one leads, as long as its language is fine. */
export function candidates(sources: Source[], previous?: Pick<Source, 'addonId' | 'resolution' | 'variant'> | null): Source[] {
  const playable = sources.filter((source) => source.action === 'play' && source.playability === 'playable' && source.availability !== 'uncached');
  if (!previous) return playable;
  const rate = (source: Source) =>
    Number(source.addonId === previous.addonId) * 4 + Number(source.resolution === previous.resolution) * 2 + Number(source.variant === previous.variant);
  const foreign = ({ otherLanguage, mixedSound }: Source) => (otherLanguage ? 2 : mixedSound ? 1 : 0);
  return [...playable].sort((a, b) => foreign(a) - foreign(b) || rate(b) - rate(a));
}

/** Reads a subtitle file from the viewer's own disk. */
export async function readSubtitleFile(file: File): Promise<Line[]> {
  if (file.size > 3_000_000) throw new Error('That file is too large to be a subtitle file.');
  const bytes = await file.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1250').decode(bytes);
  }
  const lines = parseLines(text);
  if (!lines.length) throw new Error('That file has no subtitles in SRT or VTT format.');
  return lines;
}
