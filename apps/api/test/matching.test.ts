import { describe, expect, it } from 'vitest';
import { toImdbNumbering } from '../src/engine/numbering';
import { chooseFile } from '../src/services/debrid/files';

describe('episode numbers', () => {
  const list = [
    { season: 1, episode: 1, title: 'Pilot', airDate: '2020-01-01', tvdbId: 11 }, { season: 1, episode: 2, title: 'Second', airDate: '2020-01-08', tvdbId: 12 },
    { season: 2, episode: 1, title: 'Return', airDate: '2020-01-15', tvdbId: 13 }, { season: 2, episode: 2, title: 'Episode 2', airDate: '2020-01-22', tvdbId: null },
  ];
  const map = (season: number, episode: number, title: string, airDate: string | null, tvdbId: number | null = null) => toImdbNumbering({ season, episode }, { title, airDate, tvdbId }, list);
  it('stay the same when both databases agree', () => {
    expect(map(1, 2, 'Second', '2020-01-09')).toEqual({ season: 1, episode: 2 });
  });
  it('move when the seasons are split differently', () => {
    expect(map(1, 3, 'Anything', null, 13)).toEqual({ season: 2, episode: 1 });
    expect(map(1, 3, 'Return', null)).toEqual({ season: 2, episode: 1 });
    expect(map(1, 4, 'Episode 4', '2020-01-22')).toEqual({ season: 2, episode: 2 });
  });
  it('are left alone when nothing is certain', () => {
    expect(map(3, 1, 'Episode 1', '2024-05-05')).toEqual({ season: 3, episode: 1 });
  });
});

describe('choosing a file inside a torrent', () => {
  const files = (...paths: [string, number][]) => paths.map(([path, size]) => ({ path, size }));
  const show = { type: 'tv' as const, titles: ['Show'], year: 2020, episodes: [{ season: 2, episode: 3 }, { season: 1, episode: 13 }] };
  const movie = { type: 'movie' as const, titles: ['Film Two'], year: 2010, episodes: [] };

  it('finds the episode in a season, by either numbering', () => {
    expect(chooseFile(files(['Show S02/Show.S02E02.mkv', 9], ['Show S02/Show.S02E03.mkv', 5]), null, show)?.path).toContain('S02E03');
    expect(chooseFile(files(['Show S01/S01E12.mkv', 9], ['Show S01/S01E13.mkv', 5]), null, show)?.path).toContain('S01E13');
  });
  it('refuses to guess an episode', () => {
    expect(chooseFile(files(['Show/part one.mkv', 9], ['Show/part two.mkv', 9]), null, show)).toBeNull();
  });
  it('takes the film rather than extras, and the right film from a collection', () => {
    expect(chooseFile(files(['F/extras.mkv', 1], ['F/film.mkv', 90], ['F/sample.mkv', 99]), null, movie)?.path).toBe('F/film.mkv');
    expect(chooseFile(files(['Film.One.2005.1080p.mkv', 95], ['Film.Two.2010.1080p.mkv', 90]), null, movie)?.path).toContain('Two');
  });
  it('trusts an exact file name', () => {
    expect(chooseFile(files(['a/One.mkv', 9], ['a/Two.mkv', 9]), 'Two.mkv', show)?.path).toBe('a/Two.mkv');
  });
});
