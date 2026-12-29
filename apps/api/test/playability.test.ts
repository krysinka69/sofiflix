import { describe, expect, it } from 'vitest';
import { assessOriginal, type Plays } from '../src/lib/playability';

const CHROME: Plays = ['mkv', 'hevc'];
const SAFARI: Plays = ['hevc', 'dolby'];
const verdict = (...args: Parameters<typeof assessOriginal>) => assessOriginal(...args).playability;

describe('what plays in a browser', () => {
  it('plays MKV where the browser does, HEVC included', () => {
    expect(verdict('mkv', 'H.264', ['AAC'], CHROME)).toBe('playable');
    expect(verdict('mkv', 'HEVC', ['Opus'], CHROME)).toBe('playable');
    expect(assessOriginal('mkv', 'H.264', ['AAC'], SAFARI)).toMatchObject({ playability: 'unsupported', note: expect.stringContaining('does not play MKV') });
    expect(verdict('mkv', 'HEVC', ['AAC'], ['mkv'])).toBe('unsupported');
  });
  it('warns about missing sound instead of refusing the file', () => {
    expect(assessOriginal('mkv', 'HEVC', ['Dolby Digital Plus'], CHROME)).toMatchObject({ playability: 'uncertain', note: expect.stringContaining('without sound') });
    expect(assessOriginal('mp4', 'H.264', ['DTS'], SAFARI)).toMatchObject({ playability: 'uncertain', note: expect.stringContaining('DTS') });
    expect(verdict('mp4', 'HEVC', ['Dolby Digital Plus'], SAFARI)).toBe('playable');
    expect(verdict('mkv', 'H.264', ['Dolby Digital', 'AAC'], CHROME)).toBe('playable');
  });
  it('takes the second track of a disc, and only where Dolby plays', () => {
    expect(verdict('mkv', 'H.264', ['Dolby TrueHD', 'Dolby Digital'], ['mkv', 'dolby'])).toBe('playable');
    expect(verdict('mkv', 'H.264', ['Dolby Atmos', 'Dolby TrueHD'], ['mkv', 'dolby'])).toBe('uncertain');
    expect(verdict('mkv', 'H.264', ['Dolby TrueHD', 'Dolby Digital'], CHROME)).toBe('uncertain');
  });
  it('warns about Dolby Vision that has no normal HDR inside', () => {
    expect(assessOriginal('mkv', 'HEVC', ['AAC'], CHROME, ['Dolby Vision'])).toMatchObject({ playability: 'uncertain', note: expect.stringContaining('colours') });
    expect(verdict('mkv', 'HEVC', ['AAC'], CHROME, ['Dolby Vision', 'HDR10'])).toBe('playable');
    expect(verdict('mp4', 'HEVC', ['AAC'], ['hevc', 'vision'], ['Dolby Vision'])).toBe('playable');
  });
  it('promises nothing about an MKV that says too little', () => {
    expect(verdict('mkv', 'H.264', [], CHROME)).toBe('uncertain');
    expect(verdict('mkv', null, ['AAC'], CHROME)).toBe('uncertain');
  });
  it('stays careful when the browser did not say', () => {
    expect(verdict('mkv', 'H.264', ['AAC'])).toBe('uncertain');
    expect(verdict('mp4', 'HEVC', ['AAC'])).toBe('uncertain');
    expect(verdict('mp4', 'H.264', ['AAC'])).toBe('playable');
    expect(verdict('avi', 'H.264', ['AAC'], CHROME)).toBe('unsupported');
  });
});
