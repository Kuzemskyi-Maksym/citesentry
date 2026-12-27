import type { Bibliography, RefReport, SourceRecord } from '../types';
import { formatDstu } from './dstu';
import { IEEE_CSL } from './ieee-csl';

const CSL_TYPES: Record<string, string> = {
  'journal-article': 'article-journal', 'proceedings-article': 'paper-conference', 'book-chapter': 'chapter', book: 'book', monograph: 'book',
  preprint: 'article', 'posted-content': 'article', dissertation: 'thesis', dataset: 'dataset', report: 'report',
};

export function toCsl(id: string, r: SourceRecord) {
  return {
    id,
    type: CSL_TYPES[r.type ?? ''] ?? 'article-journal',
    title: r.title,
    author: r.authors.map((a) => ({ family: a.family, ...(a.given ? { given: a.given } : {}) })),
    ...(r.year ? { issued: { 'date-parts': [[r.year]] } } : {}),
    'container-title': r.venue,
    ...(r.type === 'preprint' ? { publisher: r.venue } : {}),
    volume: r.volume, issue: r.issue, page: r.pages, DOI: r.doi, URL: r.doi ? undefined : r.url,
  };
}

/** Some journals deposit titles in capitals. Proper names lose their capital letter, see Limitations. */
export function calmCase(title: string): string {
  const letters = title.replace(/[^\p{L}]/gu, '');
  const upper = letters.replace(/[^\p{Lu}]/gu, '').length;
  if (letters.length < 12 || upper / letters.length < 0.8) return title;
  const low = title.toLowerCase();
  return low.charAt(0).toUpperCase() + low.slice(1);
}

/** References without a confirmed record keep the author's wording and are marked, never "repaired". */
const MARK: Partial<Record<RefReport['status'], string>> = { not_found: '[NOT FOUND]', unchecked: '[NOT CHECKED]', retracted: '[RETRACTED]' };

export async function buildBibliography(refs: RefReport[]): Promise<Bibliography> {
  const { Cite, plugins } = await import('@citation-js/core');
  await import('@citation-js/plugin-csl');
  plugins.config.get('@csl').styles.add('ieee', IEEE_CSL);

  const render = (r: RefReport, style: 'apa' | 'ieee' | 'dstu'): string => {
    const mark = MARK[r.status];
    if (!r.record) return `${mark} ${r.raw}`;
    const clean = { ...r.record, title: calmCase(r.record.title.replace(/^\s*(retracted( article)?|withdrawn)\s*:\s*/i, '')) };
    let text: string;
    if (style === 'dstu') text = formatDstu(clean);
    else {
      const out = new Cite([toCsl(r.id, clean)]).format('bibliography', { format: 'text', template: style, lang: 'en-US', asEntryArray: true });
      text = (out[0]?.[1] ?? r.raw).replace(/^\s*\[1\]\s*/, '').replace(/\s+/g, ' ').trim();
    }
    return mark ? `${mark} ${text}` : text;
  };
  const all = (style: 'apa' | 'ieee' | 'dstu') => refs.map((r) => render(r, style));
  return { apa: all('apa'), ieee: all('ieee'), dstu: all('dstu') };
}
