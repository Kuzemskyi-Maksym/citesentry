import { Document, Packer, Paragraph } from 'docx';
import { describe, expect, it } from 'vitest';
import { DEMO_TEXT } from '@/lib/demo';
import { ingest } from '@/lib/ingest';
import { docxToText, pdfToText } from '@/lib/ingest/files';
import { parseReference } from '@/lib/ingest/regex-extract';
import { splitReferences } from '@/lib/ingest/text';
import { minimalPdf } from '../pdf';

describe('reference layouts', () => {
  const expected = { title: 'Deep learning', year: 2015, venue: 'Nature', volume: '521' };
  it.each([
    ['APA', 'LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539'],
    ['IEEE', 'Y. LeCun, Y. Bengio, and G. Hinton, "Deep learning," Nature, vol. 521, no. 7553, pp. 436–444, 2015, doi: 10.1038/nature14539.'],
    ['Vancouver', 'LeCun Y, Bengio Y, Hinton G. Deep learning. Nature. 2015;521(7553):436-444. doi:10.1038/nature14539'],
    ['ДСТУ', 'LeCun Y., Bengio Y., Hinton G. Deep learning. Nature. 2015. Vol. 521, No. 7553. P. 436–444. DOI: 10.1038/nature14539'],
    ['ГОСТ', 'LeCun Y., Bengio Y., Hinton G. Deep learning // Nature. – 2015. – Vol. 521, № 7553. – P. 436–444. DOI: 10.1038/nature14539'],
  ])('%s', (_, raw) => {
    const p = parseReference(raw);
    expect(p).toMatchObject({ ...expected, doi: '10.1038/nature14539', issue: '7553' });
    expect(p.authors).toHaveLength(3);
    expect(p.pages?.replace('–', '-')).toBe('436-444');
  });
  it('reads authors after a slash (ДСТУ, four or more authors)', () => {
    const p = parseReference('Підвищення ефективності кондиціювання / Є. І. Трушляков, А. М. Радченко та ін. Авіаційна техніка. 2019. № 4. С. 9–14.');
    expect(p).toMatchObject({ title: 'Підвищення ефективності кондиціювання', year: 2019, issue: '4', pages: '9–14', etAl: true });
    expect(p.authors).toEqual(['Трушляков, Є. І.', 'Радченко, А. М.']);
  });
  it('recognises web pages and books', () => {
    expect(parseReference('MDN Web Docs. Fetch API. URL: https://developer.mozilla.org/fetch (accessed 01.02.2026)').kind).toBe('web');
    expect(parseReference('Tanenbaum A. Modern operating systems. 4th ed. Pearson, 2014.').kind).toBe('book');
  });
  it('gives low confidence to text it cannot split', () => expect(parseReference('some strange entry 2020 without any structure').confidence).toBeLessThan(0.6));
});

describe('text documents', () => {
  it('reads the demo document', () => {
    const doc = ingest(DEMO_TEXT);
    expect(doc.refs).toHaveLength(14);
    expect(doc.refs.every((r) => r.parsed!.confidence >= 0.6)).toBe(true);
    expect(doc.sentences.find((s) => s.text.includes('federated'))?.refIds).toEqual(['r6', 'r7', 'r8']);
    expect(doc.warnings).toEqual([]);
  });
  it('joins wrapped lines and keeps numbers inside a reference', () => {
    const list = splitReferences('1. Smith J. A long title that is\nwrapped. Journal. 2010. Vol.\n12. P. 1–2.\n2. Brown T. Second title. Journal. 2011.');
    expect(list.map((r) => r.label)).toEqual(['1', '2']);
    expect(list[0]!.raw).toContain('Vol. 12. P. 1–2.');
  });
  it('splits an unnumbered list and finds author–year citations', () => {
    const doc = ingest('Vision changed (He & Zhang, 2016). Smith et al. (2010) disagree.\n\nReferences\n\nHe, K., & Zhang, X. (2016). Deep residual learning. Vision, 1(1), 1–9.\n\nSmith, J., et al. (2010). Another long title. Journal, 2(1), 3–4.');
    expect(doc.refs).toHaveLength(2);
    expect(doc.sentences.map((s) => s.refIds)).toEqual([['r1'], ['r2']]);
  });
  it('expands ranges, finds dangling, unused and duplicate references', () => {
    const refs = [1, 2, 3].map((n) => `[${n}] Smith J. ${n === 3 ? 'Interesting title number one' : `Interesting title number ${n === 1 ? 'one' : 'two'}`}. Journal. 2010. P. 1–2.`).join('\n');
    const doc = ingest(`First claim [1-2]. Second claim [9].\n\nСписок використаних джерел\n${refs}`);
    expect(doc.sentences[0]!.refIds).toEqual(['r1', 'r2']);
    expect(doc.warnings.map((w) => `${w.code}:${w.detail}`)).toEqual(['dangling_citation:9', 'uncited_reference:3', 'duplicate_reference:1 = 3']);
  });
  it('limits the number of references', () => {
    const doc = ingest(`References\n${Array.from({ length: 160 }, (_, i) => `[${i + 1}] Smith J. Title of work ${i}. Journal. 2010.`).join('\n')}`);
    expect(doc.refs).toHaveLength(150);
    expect(doc.warnings[0]?.code).toBe('truncated');
  });
});

describe('structured formats', () => {
  it('reads BibTeX with accents, "others" and an arXiv id', () => {
    const doc = ingest(`@article{schr26, author={Schr{\\"o}dinger, Erwin and others}, title={{Quantisierung} als Eigenwertproblem}, journal={Annalen der Physik}, year=1926, volume={384}, pages={361--376}, doi={https://doi.org/10.1002/andp.19263840404}}
      @misc{adam, author={Diederik P. Kingma and Jimmy Ba}, title={Adam}, year={2014}, eprint={1412.6980}, archivePrefix={arXiv}}`);
    expect(doc.refs[0]).toMatchObject({ label: 'schr26', parsed: { authors: ['Schrödinger, Erwin'], etAl: true, year: 1926, volume: '384', pages: '361-376', doi: '10.1002/andp.19263840404', venue: 'Annalen der Physik' } });
    expect(doc.refs[1]!.parsed).toMatchObject({ arxivId: '1412.6980', authors: ['Kingma, Diederik P.', 'Ba, Jimmy'] });
  });
  it('reads LaTeX \\bibitem and \\cite', () => {
    const doc = ingest(`\\documentclass{article}\\begin{document}Networks got deeper \\cite{he,missing}. End.
      \\begin{thebibliography}{9}\\bibitem{he} K.~He and X.~Zhang, \`\`Deep residual learning,'' \\emph{Vision}, vol. 1, 2016.
      \\bibitem{mu} J. M\\"uller, \`\`Second title here,'' \\emph{Journal}, 2011.\\end{thebibliography}\\end{document}`);
    expect(doc.refs.map((r) => r.label)).toEqual(['he', 'mu']);
    expect(doc.refs[0]!.parsed).toMatchObject({ title: 'Deep residual learning', venue: 'Vision', year: 2016 });
    expect(doc.refs[1]!.parsed!.authors).toEqual(['Müller, J.']);
    expect(doc.sentences[0]!.refIds).toEqual(['r1']);
    expect(doc.warnings).toContainEqual({ code: 'dangling_citation', detail: 'missing' });
  });
});

describe('files', () => {
  const lines = ['A claim about networks [1].', 'References', '[1] Smith J. First long title. Journal. 2010. P. 1-2.', '[2] Brown T. Second long title. Journal. 2011. P. 3-4.'];
  it('reads DOCX', async () => {
    const doc = new Document({ sections: [{ children: lines.map((t) => new Paragraph(t)) }] });
    const buf = await Packer.toBuffer(doc);
    const text = await docxToText(new Uint8Array(buf).buffer as ArrayBuffer);
    expect(ingest(text).refs).toHaveLength(2);
  });
  it('reads PDF', async () => {
    const doc = ingest(await pdfToText(minimalPdf(lines)));
    expect(doc.refs.map((r) => r.parsed!.year)).toEqual([2010, 2011]);
    expect(doc.sentences).toHaveLength(1);
  });
});
