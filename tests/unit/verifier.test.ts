import { describe, expect, it } from 'vitest';
import { parseReference } from '@/lib/ingest/regex-extract';
import { sameSurname, tokenSimilarity, transliterate, findDoi, jaroWinkler } from '@/lib/text/normalize';
import { compare, titleSimilarity, venueSimilarity } from '@/lib/verify/verifier';
import { record } from '../helpers';

const cite = (over: { authors?: string; year?: number; title?: string; venue?: string } = {}) =>
  `${over.authors ?? 'He, K., & Zhang, X.'} (${over.year ?? 2016}). ${over.title ?? 'Deep residual learning for image recognition'}. ${over.venue ?? 'Computer Vision Letters'}, 12(3), 1–9.`;
const run = (raw: string, r = record()) => compare(parseReference(raw), raw, r);
const errors = (raw: string, r = record()) => run(raw, r).diffs.filter((d) => d.severity === 'error').map((d) => d.field);

describe('fuzzy matching', () => {
  it('computes the textbook Jaro–Winkler values', () => {
    expect(jaroWinkler('martha', 'marhta')).toBeCloseTo(0.961, 3);
    expect(jaroWinkler('dixon', 'dicksonx')).toBeCloseTo(0.813, 3);
    expect(jaroWinkler('abc', 'xyz')).toBe(0);
  });
  it('ignores case, markup, diacritics and punctuation in titles', () => {
    expect(titleSimilarity('Deep <i>Résidual</i> Learning, for image–recognition', 'deep residual learning for image recognition')).toBe(1);
  });
  it('accepts a dropped subtitle but not another work on the topic', () => {
    expect(titleSimilarity('Deep learning in medicine', 'Deep learning in medicine: a survey')).toBeGreaterThan(0.9);
    expect(titleSimilarity('Deep residual learning for image recognition', 'Deep metric learning for speaker verification')).toBeLessThan(0.6);
  });
  it('is symmetric', () => {
    expect(tokenSimilarity('alpha beta gamma', 'beta gamma')).toBeCloseTo(tokenSimilarity('beta gamma', 'alpha beta gamma'), 10);
  });
  it('keeps brackets that belong to a DOI', () => {
    expect(findDoi('(doi:10.1016/S0140-6736(97)11096-0).')).toBe('10.1016/s0140-6736(97)11096-0');
    expect(findDoi('(see https://doi.org/10.1000/abc)')).toBe('10.1000/abc');
  });
});

describe('surnames', () => {
  it('transliterates Ukrainian', () => expect(transliterate('Щербак Ґалаґан')).toBe('Shcherbak Galagan'));
  it.each([
    ['Кузємський', 'Kuzemskyi'], ['Шевченко', 'Shevchenko'], ['Трушляков', 'Trushliakov'], ['Горбатий', 'Horbatyi'], ['Зеленський', 'Zelensky'],
    ['Müller', 'Muller'], ['van der Maaten', 'Maaten'], ['Войтер', 'Voiter'],
  ])('%s = %s', (a, b) => expect(sameSurname(a, b)).toBe(true));
  it.each([['Іванов', 'Ivanenko'], ['Li', 'Lu'], ['Wang', 'Zhang'], ['Smith', 'Smirnov']])('%s ≠ %s', (a, b) => expect(sameSurname(a, b)).toBe(false));
});

describe('compare', () => {
  it('accepts a correct citation', () => {
    const m = run(cite());
    expect(m.sameWork).toBe(true);
    expect(m.score).toBe(1);
    expect(errors(cite())).toEqual([]);
  });
  it('tolerates one year of difference (online first) and reports it as a note', () => {
    expect(errors(cite({ year: 2015 }))).toEqual([]);
    expect(run(cite({ year: 2015 })).diffs).toContainEqual(expect.objectContaining({ field: 'year', severity: 'note' }));
  });
  it('reports a wrong year', () => expect(errors(cite({ year: 2012 }), record({ doi: undefined, id: 'x' }))).toEqual(['year']));
  it('reports replaced authors', () => expect(errors(cite({ authors: 'Smith, J., & Brown, T.' }))).toEqual(['authors']));
  it('reports one replaced co-author', () => expect(errors(cite({ authors: 'He, K., & Brown, T.' }))).toEqual(['authors']));
  it('reports a wrong journal and accepts an abbreviated one', () => {
    expect(errors(cite({ venue: 'Nature Medicine' }))).toEqual(['venue']);
    expect(errors(cite({ venue: 'Comput. Vis. Lett' }))).toEqual([]);
  });
  it('does not accept another article of the same authors', () => {
    expect(run(cite({ title: 'Identity mappings in very wide networks' })).sameWork).toBe(false);
  });
  it('does not accept a generic title without support from authors or year', () => {
    const r = record({ title: 'Deep learning', authors: [{ family: 'Goodfellow' }], year: 2016 });
    expect(run('Harrington, P. (2009). Deep learning. Journal of Things, 1(1), 1–2.', r).sameWork).toBe(false);
  });
  it('does not call a Ukrainian and an English journal name a conflict', () => {
    const r = record({ venue: 'Nuclear Physics and Atomic Energy' });
    expect(errors(cite({ venue: 'Ядерна фізика та енергетика' }), r)).toEqual([]);
  });
});

describe('venueSimilarity', () => {
  it.each([
    ['J. Mach. Learn. Res.', 'Journal of Machine Learning Research'], ['PNAS', 'Proceedings of the National Academy of Sciences'],
    ['Phys. Rev. Lett', 'Physical Review Letters'], ['N Engl J Med', 'New England Journal of Medicine'],
  ])('%s ≈ %s', (a, b) => expect(venueSimilarity(a, b)).toBeGreaterThanOrEqual(0.8));
  it('separates different journals', () => expect(venueSimilarity('Nature', 'Science')).toBeLessThan(0.5));
});
