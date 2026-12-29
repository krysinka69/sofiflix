import { describe, expect, it } from 'vitest';
import { BUILT_IN_TEMPLATES, compilePattern, compileTemplate, createFormatter, renderTemplate, SAMPLE_CONTEXTS, testPattern, type FormatContext } from '../src/index';

const context: FormatContext = {
  stream: { resolution: '2160p', quality: 'Remux', size: 21_400_000_000, audioTags: ['Dolby Atmos', 'DTS'], languages: ['en', 'cs'], releaseGroup: null, seeders: 0, filename: 'a.b.mkv' },
  service: { cached: null, name: 'Premiumize' }, addon: { name: 'First' },
};
const render = (template: string, over: FormatContext = {}) => renderTemplate(compileTemplate(template), { ...context, ...over });

describe('templates', () => {
  it.each([
    ['{stream.resolution} {stream.quality}', '2160p Remux'],
    ['{stream.size::bytes} {stream.size::sbytes} {stream.size::bytes2}', '21.4 GB 21.4 GB 19.93 GB'],
    ['{stream.audioTags::join(" + ")::upper}', 'DOLBY ATMOS + DTS'],
    ['{stream.audioTags::first::replace("Dolby ","")}', 'Atmos'],
    ['{stream.languages::languageEmoji::join("")}', '🇬🇧🇨🇿'],
    ['{stream.filename::truncate(3)}', 'a.…'],
    ['{stream.audioTags::length} {stream.audioTags::slice(1)} {stream.audioTags::sort::last}', '2 DTS DTS'],
  ])('%s', (template, expected) => expect(render(template)).toBe(expected));

  it('choose between texts, with a third for unknown', () => {
    const cached = '{service.cached::istrue["yes"||"no"||"unsure"]}';
    expect(render(cached)).toBe('unsure');
    expect(render(cached, { service: { cached: true } })).toBe('yes');
    expect(render(cached, { service: { cached: false } })).toBe('no');
    expect(render('{service.cached::istrue["yes"||"no"]}')).toBe('no');
  });
  it('compare, combine and nest conditions', () => {
    expect(render('{stream.resolution::=2160P["4K"||"{stream.resolution}"]}')).toBe('4K');
    expect(render('{stream.size::>1000::and::stream.quality::=Remux["big"||"small"]}')).toBe('big');
    expect(render('{stream.quality::=CAM::or::stream.audioTags::~atmos["a"||"b"]}')).toBe('a');
    expect(render('{stream.releaseGroup::exists["x"||"{stream.quality::in(Remux, WEB)["{addon.name}"||"-"]}"]}')).toBe('First');
  });
  it('leave out groups, dots and lines that have nothing to show', () => {
    expect(render('A{? by {stream.releaseGroup} ?}')).toBe('A');
    expect(render('A{? by {addon.name} ?}')).toBe('A by First');
    expect(render('{stream.releaseGroup} · {stream.quality} · {stream.releaseGroup} · {addon.name}')).toBe('Remux · First');
    expect(render('one\n{stream.releaseGroup}\ntwo{tools.newLine}three')).toBe('one\ntwo\nthree');
    // Zero is a value.
    expect(render('{stream.seeders}')).toBe('0');
  });
  it('explain mistakes and show them as written', () => {
    expect(compileTemplate('{stream.resolution').problems[0]).toContain('no }');
    expect(render('x {oops')).toBe('x {oops');
    expect(compileTemplate('{stream.nothing} {stream.size::wat}').problems).toHaveLength(2);
    expect(compileTemplate(`${'{stream.size::exists["'.repeat(30)}${'"]}'.repeat(30)}`).problems.length).toBeGreaterThan(0);
  });
  it('that come with Sofiflix have no mistakes', () => {
    for (const template of BUILT_IN_TEMPLATES) {
      expect(compileTemplate(template.title).problems).toEqual([]);
      expect(compileTemplate(template.body).problems).toEqual([]);
      for (const sample of SAMPLE_CONTEXTS) expect(createFormatter({ template: template.id, custom: [], replacements: [] })(sample.context).body).not.toMatch(/[{}]|undefined|null/);
    }
  });
  it('replace words in the finished text', () => {
    const format = createFormatter({ template: 'mine', custom: [{ id: 'mine', name: 'Mine', title: '{stream.quality}', body: '{addon.name}' }], replacements: [{ find: 'Remux', replace: 'Full disc' }] });
    expect(format(context)).toEqual({ title: 'Full disc', body: 'First' });
  });
});

describe('patterns', () => {
  it.each(['(a+)+', '(a|aa)*$', '((ab)*c)+', '(\\w+\\s?)*x', '(?:x{2,})+'])('refuses %s, which can hang', (pattern) => expect(compilePattern(pattern)).toHaveProperty('problem'));
  it.each(['\\b(x265|hevc)\\b', '^(?!.*(cam|ts)).*1080p', '(foo)?bar+', '/REMUX/', '[a+]*x', '(ab){2}', 'S\\d+E\\d+'])('accepts %s', (pattern) => expect(compilePattern(pattern)).toHaveProperty('regex'));
  it('ignores case unless told otherwise', () => {
    const test = (pattern: string, text: string) => { const result = compilePattern(pattern); return 'regex' in result && testPattern(result.regex, text); };
    expect(test('remux', 'A.REMUX.mkv')).toBe(true);
    expect(test('/remux/', 'A.REMUX.mkv')).toBe(false);
    expect(compilePattern('(')).toHaveProperty('problem');
  });
});
