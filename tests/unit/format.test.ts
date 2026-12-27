import { describe, expect, it } from 'vitest';
import { buildBibliography, calmCase } from '@/lib/format/bibliography';
import { formatDstu, initials } from '@/lib/format/dstu';
import { invertAbstract, parseArxiv } from '@/lib/tools/sources';
import { publicUrl } from '@/lib/tools/http';
import type { RefReport } from '@/lib/types';
import { record } from '../helpers';

const uk = record({
  title: 'Метод перерозподілу ресурсів', venue: 'Радіоелектронні системи', year: 2019, volume: '7', issue: '1', pages: '91-98', doi: '10.32620/reks.2019.1.10',
  authors: [{ family: 'Кучук', given: 'Ніна Георгіївна' }, { family: 'Мерлак', given: 'Вікторія Юріївна' }],
});

describe('ДСТУ 8302:2015', () => {
  it('formats a Ukrainian article', () =>
    expect(formatDstu(uk)).toBe('Кучук Н. Г., Мерлак В. Ю. Метод перерозподілу ресурсів. Радіоелектронні системи. 2019. Т. 7, № 1. С. 91–98. URL: https://doi.org/10.32620/reks.2019.1.10.'));
  it('moves four or more authors behind the title', () => {
    const authors = ['Трушляков', 'Радченко', 'Кантор', 'Ткаченко'].map((family) => ({ family, given: 'Андрій М.' }));
    expect(formatDstu({ ...uk, authors })).toMatch(/^Метод перерозподілу ресурсів \/ А\. М\. Трушляков та ін\. Радіоелектронні системи\. 2019\./);
  });
  it('uses English labels for English sources', () =>
    expect(formatDstu(record({ volume: '5', issue: '2', pages: 'e124' }))).toBe('He K., Zhang X. Deep residual learning for image recognition. Computer Vision Letters. 2016. Vol. 5, No. 2. e124. URL: https://doi.org/10.1000/x.'));
  it('does not double the punctuation and works with missing fields', () =>
    expect(formatDstu(record({ title: 'Is it real?', authors: [], venue: undefined, year: undefined, doi: undefined, url: '' }))).toBe('Is it real?'));
  it.each([['Yann', 'Y.'], ['A. J.', 'A. J.'], ['AJ', 'A. J.'], ['Jean-Pierre', 'J.-P.'], ['Mandeep R.', 'M. R.'], ['Yu.', 'Yu.'], ['Є.І.', 'Є. І.'], [undefined, '']])('initials of %s', (given, out) => expect(initials(given)).toBe(out));
});

describe('APA and IEEE', () => {
  it('renders both styles and marks unconfirmed entries', async () => {
    const ref = { id: 'r1', status: 'verified', raw: 'raw', record: record({ volume: '5', issue: '2', pages: '1-9' }) } as RefReport;
    const b = await buildBibliography([ref, { ...ref, id: 'r2', status: 'not_found', record: undefined, raw: 'Fake A. Title.' }]);
    expect(b.apa[0]).toBe('He, K., & Zhang, X. (2016). Deep residual learning for image recognition. Computer Vision Letters, 5(2), 1–9. https://doi.org/10.1000/x');
    expect(b.ieee[0]).toMatch(/^K\. He and X\. Zhang, “Deep residual learning for image recognition,” Computer Vision Letters, vol\. 5, no\. 2, pp\. 1–9, 2016/);
    expect(b.apa[1]).toBe('[NOT FOUND] Fake A. Title.');
  });
  it('calms down titles in capitals only', () => {
    expect(calmCase('ПІДВИЩЕННЯ ЕФЕКТИВНОСТІ СИСТЕМИ')).toBe('Підвищення ефективності системи');
    expect(calmCase('The PRISMA 2020 statement')).toBe('The PRISMA 2020 statement');
  });
});

describe('source adapters', () => {
  it('restores an abstract from the OpenAlex index', () => expect(invertAbstract({ world: [1], Hello: [0], again: [2] })).toBe('Hello world again'));
  it('reads an arXiv feed', () => {
    const [r] = parseArxiv('<feed><entry><id>http://arxiv.org/abs/1706.03762v7</id><published>2017-06-12T17:57:34Z</published><title>Attention Is All\n You Need</title><summary>We propose.</summary><author><name>Ashish Vaswani</name></author></entry></feed>', 'u');
    expect(r).toMatchObject({ id: '1706.03762', title: 'Attention Is All You Need', year: 2017, authors: [{ family: 'Vaswani', given: 'Ashish' }], doi: '10.48550/arxiv.1706.03762' });
  });
  it('removes keys and contacts from evidence links', () => expect(publicUrl('https://api.openalex.org/works?filter=a&api_key=secret&mailto=a%40b.c')).toBe('https://api.openalex.org/works?filter=a'));
});
