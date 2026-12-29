import { describe, expect, it } from 'vitest';
import { createMatcher } from '../src/lib/matching';
import { normalizeTitle, parseRelease, resolutionLabel } from '../src/lib/release';
import type { TitleIdentity } from '../src/services/tmdb/service';

const movie = (title: string, year: number, ...others: string[]): TitleIdentity => ({ type: 'movie', tmdbId: 1, imdbId: null, tvdbId: null, title, titles: [title, ...others], originalLanguage: 'en', year, runtimeMinutes: null });
const show = (title: string, year: number, ...others: string[]): TitleIdentity => ({ ...movie(title, year, ...others), type: 'tv' });

describe('parseRelease', () => {
  it('reads a typical film name', () => {
    expect(parseRelease('Blade.Runner.2049.2017.1080p.BluRay.x264.DTS.mkv')).toMatchObject({
      title: 'Blade Runner 2049', year: 2017, resolution: 1080, quality: 'Blu-ray', videoCodec: 'H.264', audio: ['DTS'], container: 'mkv',
    });
  });
  it('keeps a year that opens the title', () => {
    expect(parseRelease('2001.A.Space.Odyssey.1968.2160p.UHD.mkv')).toMatchObject({ title: '2001 A Space Odyssey', year: 1968, resolution: 2160 });
    expect(parseRelease('1917 (2019).mp4')).toMatchObject({ title: '1917', year: 2019 });
  });
  it('does not mistake a future year in the title for the release year', () => {
    expect(parseRelease('Blade Runner 2049 1080p.mkv')).toMatchObject({ title: 'Blade Runner 2049', year: null });
  });
  it('reads episodes in several styles', () => {
    expect(parseRelease('Severance.S02E05.720p.WEB-DL.mkv')).toMatchObject({ title: 'Severance', season: 2, episodes: [5], quality: 'WEB-DL' });
    expect(parseRelease('The Wire 3x07.avi')).toMatchObject({ title: 'The Wire', season: 3, episodes: [7] });
    expect(parseRelease('Show.S01E01-E03.mp4').episodes).toEqual([1, 2, 3]);
  });
  it('reads codecs written with a dot, and small pictures', () => {
    expect(parseRelease('Sintel.2010.360p.WEB-DL.AAC.H.264.mp4')).toMatchObject({ title: 'Sintel', resolution: 360, videoCodec: 'H.264' });
    expect(parseRelease('Sintel.2010.2160p.H.265.mkv').videoCodec).toBe('HEVC');
  });
  it('copes with a bare name', () => {
    expect(parseRelease('Charade.mp4')).toMatchObject({ title: 'Charade', titleIsExact: false, year: null });
  });
});

describe('normalizeTitle', () => {
  it('ignores accents, articles, punctuation and case', () => {
    expect(normalizeTitle('Shōgun')).toBe('shogun');
    expect(normalizeTitle('The Fast & the Furious')).toBe(normalizeTitle('fast and the furious'));
    expect(normalizeTitle("Ocean's Eleven")).toBe('oceans eleven');
  });
});

describe('createMatcher', () => {
  const score = (identity: TitleIdentity, path: string, season: number | null = null, episode: number | null = null) =>
    createMatcher({ identity, season, episode }).score(path).score;

  it('separates a film from its sequel', () => {
    const dune = movie('Dune', 2021);
    expect(score(dune, 'Dune.2021.1080p.mkv')).toBeGreaterThan(1);
    expect(score(dune, 'Dune.Part.Two.2024.1080p.mkv')).toBe(0);
    expect(score(movie('Dune: Part Two', 2024), 'Dune.Part.Two.2024.1080p.mkv')).toBeGreaterThan(1);
  });
  it('separates remakes by year', () => {
    expect(score(movie('Dune', 2021), 'Dune.1984.720p.mp4')).toBe(0);
    expect(score(movie('Suspiria', 1977), 'Suspiria (2018).mkv')).toBe(0);
  });
  it('accepts alternative titles', () => {
    expect(score(movie('Spirited Away', 2001, '千と千尋の神隠し', 'Cesta do fantazie'), 'Cesta do fantazie (2001) CZ dabing.mp4')).toBeGreaterThan(1);
  });
  it('finds the exact episode and no other', () => {
    const severance = show('Severance', 2022);
    expect(score(severance, 'Severance.S02E05.1080p.mkv', 2, 5)).toBeGreaterThan(1);
    expect(score(severance, 'Severance.S02E06.1080p.mkv', 2, 5)).toBe(0);
    expect(score(severance, 'Severance.S01E05.1080p.mkv', 2, 5)).toBe(0);
  });
  it('uses folder names when the file name lacks the show', () => {
    expect(score(show('Shōgun', 2024), 'Shogun 2024/Season 1/S01E03.mp4', 1, 3)).toBeGreaterThan(1);
    expect(score(show('Shōgun', 2024), 'Vikings/Season 1/S01E03.mp4', 1, 3)).toBe(0);
  });
  it('does not take an episode for a film', () => {
    expect(score(movie('Fargo', 1996), 'Fargo.S01E01.mkv')).toBe(0);
  });
});

describe('details for filters', () => {
  it('lists every format, best first', () => {
    expect(parseRelease('Film.2024.2160p.UHD.BluRay.REMUX.DV.HDR10+.TrueHD.7.1.Atmos.HEVC-GROUP.mkv')).toMatchObject({
      quality: 'Remux', hdr: ['Dolby Vision', 'HDR10+'], audio: ['Dolby Atmos', 'Dolby TrueHD'], channels: ['7.1'], videoCodec: 'HEVC', releaseGroup: 'GROUP',
    });
    expect(parseRelease('Film.2024.1080p.BluRay.DTS-HD.MA.5.1.x264-GRP.mkv')).toMatchObject({ audio: ['DTS-HD MA'], channels: ['5.1'], releaseGroup: 'GRP' });
    expect(parseRelease('Film.2024.1080p.WEB-DL.DDP5.1.HDR10.H.265-NAME.mkv')).toMatchObject({ audio: ['Dolby Digital Plus'], channels: ['5.1'], hdr: ['HDR10'] });
  });
  it('does not invent a release group', () => {
    for (const name of ['Spider-Man.mkv', 'Film.2024.1080p.WEB-DL.mkv', 'Film.2024.1080p.WEB-DL.x264.mkv', 'Spider-Man.2002.1080p.BluRay.mkv']) expect(parseRelease(name).releaseGroup).toBeNull();
  });
  it('reads languages and editions behind the title only', () => {
    expect(parseRelease('The.Italian.Job.1969.1080p.BluRay.Extended.CZ.EN.mkv')).toMatchObject({ languages: ['en', 'cs'], editions: ['Extended'] });
    expect(parseRelease('Film.2024.MULTi.1080p.WEB.mkv').languages).toEqual(['multi']);
    expect(parseRelease('Show.S01E01.1080p.BluRay.x264.DUAL-GRP.mkv').languages).toEqual(['multi']);
    expect(parseRelease('Show.S01E01.MULTi.VFF.1080p.WEB.mkv').languages).toEqual(['multi', 'fr']);
    for (const mark of ['VF', 'VFQ', 'VFI', 'VF2', 'VOF', 'VOSTFR', 'SUBFRENCH', 'TRUEFRENCH', 'FR']) expect(parseRelease(`Show.S01E01.${mark}.1080p.WEB.mkv`).languages).toEqual(['fr']);
    // The name of an episode is no language.
    expect(parseRelease('Show.S01E01.En.Passant.Fr.1080p.WEB.mkv').languages).toEqual([]);
  });
  it('names a resolution by the usual steps', () => {
    expect([2160, 1600, 1080, 800, 720, 576, 480, 360, 200, null].map(resolutionLabel)).toEqual(['2160p', '1440p', '1080p', '1080p', '720p', '576p', '480p', '360p', '240p', null]);
  });
});
