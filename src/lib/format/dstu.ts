/**
 * ДСТУ 8302:2015 bibliographic reference, short form without area separators (". – ").
 * One to three authors go first; four or more go after the title and a slash, first author + "та ін.".
 */
import type { RecordAuthor, SourceRecord } from '../types';
import { hasCyrillic } from '../text/normalize';

export function initials(given: string | undefined): string {
  if (!given) return '';
  return given
    .replace(/\./g, '. ')
    .split(/\s+/)
    .filter((p) => /\p{L}/u.test(p))
    .map((p) =>
      p
        .split('-')
        .filter((x) => /\p{L}/u.test(x))
        .map((x) => {
          // "AJ" is two initials, "Yu" is one romanised initial.
          const bare = x.replace(/\./g, '');
          if (/^\p{Lu}{2,3}$/u.test(bare)) return [...bare].map((c) => `${c}.`).join(' ');
          return /^\p{Lu}\p{Ll}$/u.test(bare) && x.endsWith('.') ? `${bare}.` : `${[...bare][0]!.toUpperCase()}.`;
        })
        .join('-'),
    )
    .join(' ');
}

const familyFirst = (a: RecordAuthor) => [a.family, initials(a.given)].filter(Boolean).join(' ');
const initialsFirst = (a: RecordAuthor) => [initials(a.given), a.family].filter(Boolean).join(' ');
const dot = (s: string) => (/[.?!…]$/.test(s) ? s : `${s}.`);

export function formatDstu(r: SourceRecord): string {
  const uk = hasCyrillic(`${r.title} ${r.venue ?? ''}`) && hasCyrillic(r.title);
  const t = uk ? { vol: 'Т.', no: '№', p: 'С.', etal: 'та ін.' } : { vol: 'Vol.', no: 'No.', p: 'P.', etal: 'et al.' };
  const parts: string[] = [];
  if (r.authors.length && r.authors.length <= 3) parts.push(`${dot(r.authors.map(familyFirst).join(', '))} ${dot(r.title)}`);
  else if (r.authors.length) parts.push(dot(`${r.title} / ${initialsFirst(r.authors[0]!)} ${t.etal}`));
  else parts.push(dot(r.title));
  if (r.venue) parts.push(dot(r.venue));
  if (r.year) parts.push(`${r.year}.`);
  const numbering = [r.volume && `${t.vol} ${r.volume}`, r.issue && `${t.no} ${r.issue}`].filter(Boolean).join(', ');
  if (numbering) parts.push(dot(numbering));
  if (r.pages) parts.push(/^\d+(\s*[-–—]\s*\d+)?$/.test(r.pages) ? `${t.p} ${r.pages.replace(/\s*[-–—]\s*/, '–')}.` : `${r.pages}.`);
  if (r.doi) parts.push(`URL: https://doi.org/${r.doi}`);
  else if (r.url) parts.push(`URL: ${r.url}`);
  const text = parts.join(' ');
  return r.doi || r.url ? `${text}.` : text;
}
