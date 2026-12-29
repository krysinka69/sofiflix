import { describe, expect, it } from 'vitest';
import { seal, secretsMatch, unseal } from '../src/lib/crypto';
import { redact } from '../src/lib/log';
import { languageOf, releaseName, toWebVtt } from '../src/lib/subtitles';
import { publicHttpsUrl } from '../src/lib/url-guard';

const KEY = Buffer.alloc(32, 7).toString('base64');

describe('url guard', () => {
  it.each([
    'http://example.com/a', 'https://localhost/a', 'https://127.0.0.1/a', 'https://2130706433/a', 'https://0x7f.1/a', 'https://[::1]/a',
    'https://169.254.169.254/latest/meta-data', 'https://user:pass@example.com/', 'https://example.com:8443/', 'https://router.local/',
    'https://intranet/', 'https://foo.internal/', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', 'https://localhost./a',
  ])('refuses %s', (url) => expect(() => publicHttpsUrl(url)).toThrow());

  it('accepts public https hosts', () => expect(publicHttpsUrl('https://cdn.example.com/film.mp4').hostname).toBe('cdn.example.com'));
});

describe('encryption', () => {
  it('round-trips, and never repeats itself', async () => {
    const [a, b] = await Promise.all([seal(KEY, 'ctx', 'secret'), seal(KEY, 'ctx', 'secret')]);
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret');
    expect(await unseal(KEY, 'ctx', a)).toBe('secret');
  });
  it('fails for another context, key or altered value', async () => {
    const sealed = await seal(KEY, 'play:owner', 'x');
    expect(await unseal(KEY, 'play:someone-else', sealed)).toBeNull();
    expect(await unseal(Buffer.alloc(32, 8).toString('base64'), 'play:owner', sealed)).toBeNull();
    expect(await unseal(KEY, 'play:owner', (sealed[0] === 'A' ? 'B' : 'A') + sealed.slice(1))).toBeNull();
  });
  it('refuses a missing or short key', async () => {
    await expect(seal(undefined, 'c', 'x')).rejects.toThrow('ENCRYPTION_KEY');
    await expect(seal(btoa('short'), 'c', 'x')).rejects.toThrow('32 bytes');
  });
  it('compares secrets', async () => {
    expect(await secretsMatch('correct horse', 'correct horse')).toBe(true);
    expect(await secretsMatch('correct horse', 'correct hors')).toBe(false);
  });
});

it('removes keys and links from log text', () => {
  const text = redact('GET https://www.premiumize.me/api?apikey=abc123 failed, Bearer eyJhbGci.x.y, ?api_key=zzz9');
  for (const secret of ['abc123', 'premiumize.me/api', 'eyJhbGci', 'zzz9']) expect(text).not.toContain(secret);
});

describe('subtitles', () => {
  it('turns SRT into WebVTT', () => {
    const vtt = toWebVtt('\uFEFF1\r\n0:00:01,5 --> 00:00:03,250\r\n<font color="red">Ahoj</font>\r\n');
    expect(vtt).toContain('WEBVTT');
    expect(vtt).toContain('00:00:01.500 --> 00:00:03.250');
    expect(vtt).toContain('\nAhoj\n');
  });
  it.each([
    ['v3+|12987684|Film - 1x04 - Red_WEBRip_43m22s', 'https://h.example/1', 'Film - 1x04 - Red_WEBRip_43m22s'], ['12987684', 'https://h.example/dl/Film.2010.720p.srt?x=1', 'Film.2010.720p'],
    ['12987684', 'https://h.example/dl/12987684', null], ['b1946ac9-2492-d234-7c6235b4d2611184', 'https://h.example/dl/1.srt', null],
  ])('finds the release in %j', (id, url, name) => expect(releaseName({ id, url })).toBe(name));
  it('reads the release from the fields of the OpenSubtitles add-on', () => {
    expect(releaseName({ id: '4414598', url: 'https://h.example/en/4414598', subtitleFileName: 'Show.S01E01.720p.HDTV.x264-BiA.srt', movieReleaseName: 'Show.S01' })).toBe('Show.S01E01.720p.HDTV.x264-BiA');
    expect(releaseName({ id: '4414598', url: 'https://h.example/en/4414598', subtitleFileName: null, movieReleaseName: 'Show.S01.DVDRip' })).toBe('Show.S01.DVDRip');
  });
  it('refuses anything else', () => expect(() => toWebVtt('<html></html>')).toThrow());

  it.each([
    ['ind', 'id', 'Indonesian'], ['cze', 'cs', 'Czech'], ['pob', 'pt', 'Brazilian Portuguese'], ['pt-BR', 'pt', 'Brazilian Portuguese'],
    ['English', 'en', 'English'], ['Signs & Songs', null, 'Signs & Songs'], ['und', null, 'und'], ['', null, 'Unknown'],
  ])('names the language %j', (tag, language, label) => expect(languageOf(tag)).toEqual({ language, label }));
});
