import type { ParsedRef } from '../types';
import { findArxivId, findDoi, stripMarkup } from '../text/normalize';

const U = 'A-ZÀ-ÖØ-ÞĀ-ŽА-ЯЄІЇҐЁ';
const L = "a-zß-öø-ÿā-žа-яєіїґё";
const NAME = `(?:(?:van|von|de|der|den|di|da|du|la|le|del|dos|el|al|ten|ter)[ -]){0,3}[${U}][${U}${L}'’ʼ‐-]*[${L}'’ʼ](?:[ -][${U}][${U}${L}'’ʼ-]*[${L}])?`;
const INI = `(?:[${U}][${L}]?\\.(?:[ \\u00a0]?-?[${U}][${L}]?\\.){0,3})`;
const FAMILY_FIRST = new RegExp(`^(${NAME}),?[ \\u00a0]+(${INI}|[${U}]{1,3}(?=[,.;]|$|\\s*&))`, 'u');
const INITIALS_FIRST = new RegExp(`^(${INI})[ \\u00a0]*(${NAME})`, 'u');
const SEP = /^(?:\s*[,;]?\s*(?:&|and|та|і|и|und|y)\s+|\s*[,;]\s*)/u;
const ET_AL = /^[\s,;]*(?:\(?et\.? al\.?\)?|та ін\.?|и др\.?|\[et al\.?\]|\[та ін\.?\]|та інші|\.\.\.|…)/iu;

interface AuthorRun {
  authors: string[];
  etAl: boolean;
  rest: string;
}

export function readAuthors(text: string): AuthorRun {
  const authors: string[] = [];
  let rest = text.trimStart();
  let etAl = false;
  while (authors.length < 60) {
    const m = FAMILY_FIRST.exec(rest);
    const n = m ? null : INITIALS_FIRST.exec(rest);
    if (m) authors.push(`${m[1]}, ${m[2]}`);
    else if (n) authors.push(`${n[2]}, ${n[1]}`);
    else break;
    rest = rest.slice((m ?? n)![0].length);
    const more = ET_AL.exec(rest);
    if (more) {
      etAl = true;
      rest = rest.slice(more[0].length);
      // "LeCun, Y., ... Hinton, G." – the last author follows the ellipsis.
      if (!/\.\.\.|…/.test(more[0])) break;
      rest = rest.replace(/^[\s,&]+/, '');
      continue;
    }
    const sep = SEP.exec(rest);
    if (!sep) break;
    const after = rest.slice(sep[0].length);
    if (!FAMILY_FIRST.test(after) && !INITIALS_FIRST.test(after) && !ET_AL.test(after)) break;
    rest = after;
  }
  return { authors, etAl, rest };
}

/** "Family, G." → "Family" */
export const familyOf = (author: string) => {
  const [family = '', given] = author.split(',');
  if (given !== undefined) return family.trim();
  const parts = family.trim().split(/\s+/);
  const isInitials = (p: string) => /^(\p{Lu}\.?){1,3}$/u.test(p);
  if (parts.length > 1 && isInitials(parts.at(-1)!)) return parts.filter((p) => !isInitials(p)).join(' ');
  return parts.at(-1) ?? '';
};

const cleanEnd = (s: string) => s.replace(/^[\s.,;:/–—-]+|[\s.,;:/–—-]+$/g, '').trim();

const VENUE_STOP =
  /[,.;]?\s*(?:\(?\b(?:1[89]|20)\d{2}\b|\b[Vv]ol(?:ume|\.)?\s*\d|\b[Nn]o\.\s*\d|\bpp?\.\s*\d|№|\bТ\.\s*\d|\bВип\.|\bС\.\s*\d|\bP\.\s*\d|\bIss|\d+\s*\(|\d+\s*[,:;]|https?:|\bdoi\b|DOI|\barXiv:|$)/u;

function readVenue(text: string): string | undefined {
  const t = text.replace(/^[\s.,;:/–—-]+/, '').replace(/^(?:in|в|у|in proc\. of)[:\s]\s*(?=\p{Lu})/iu, '');
  const stop = VENUE_STOP.exec(t);
  const venue = cleanEnd(stop ? t.slice(0, stop.index) : t);
  return venue.length >= 2 && venue.length <= 200 && /\p{L}{2}/u.test(venue) ? venue : undefined;
}

/** Splits "Title. Venue, ..." at the first full stop that is not part of an abbreviation. */
function splitTitle(text: string): [string, string] {
  const re = /[.?!](?=\s+\S)|\s+\/{1,2}\s+/gu;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const before = text.slice(0, m.index);
    if (before.trim().length < 6) continue;
    if (m[0] === '.' && /(?:^|[\s(])(?:\p{L}|vs|cf|e\.g|i\.e|approx|St|Dr|No|Vol|ім|див|та ін|напр)$/u.test(before)) continue;
    const keep = m[0] === '?' || m[0] === '!' ? 1 : 0;
    return [text.slice(0, m.index + keep), text.slice(m.index + m[0].length)];
  }
  return [text, ''];
}

function findYear(text: string): number | undefined {
  const clean = text.replace(/https?:\S+|\b10\.\d{4,9}\/\S+|arxiv(?:\.org\S*|[:\s]\s*\S+)/gi, ' ');
  const paren = /\(((?:1[89]|20)\d{2})[a-zа-я]?(?:,[^)]*)?\)/iu.exec(clean)?.[1];
  // Skip page ranges such as 1735–1780.
  const all = [...clean.matchAll(/(?<![\d–—-])((?:1[89]|20)\d{2})[a-z]?(?!\d|\s*[–—-]\s*\d)/g)].map((m) => Number(m[1]));
  const max = new Date().getFullYear() + 1;
  const plausible = all.filter((y) => y >= 1800 && y <= max);
  return paren ? Number(paren) : plausible.at(-1);
}

/** Rule-based reference parser: APA, IEEE, Vancouver and ДСТУ 8302:2015 / ГОСТ layouts. */
export function parseReference(input: string): ParsedRef {
  const raw = stripMarkup(input).replace(/^\s*(?:\[\d+\]|\d{1,3}[.)])\s*/, '');
  const doi = findDoi(raw);
  const arxivId = findArxivId(raw) ?? /^10\.48550\/arxiv\.(.+)$/i.exec(doi ?? '')?.[1];
  const url = /https?:\/\/[^\s<>"]+/i.exec(raw)?.[0]?.replace(/[.,;)]+$/, '');
  const year = findYear(raw);

  const run = readAuthors(raw);
  let { authors, etAl } = run;
  let rest = run.rest.replace(/^[\s,.:;]+/, '');
  let title: string | undefined;
  let venue: string | undefined;
  let confidence = 0.2;

  // IEEE style: the quoted title comes right after the authors. Quotes elsewhere belong to a journal or publisher name.
  const quotedAt = /^(?:\(?(?:1[89]|20)\d{2}\)?[.,:]?\s*)?["“«„]/u.test(rest) ? raw.length - rest.length : -1;
  const quoted = quotedAt >= 0 ? /["“«„]([^"”»“]{8,400})[,.]?["”»“]/u.exec(raw.slice(quotedAt)) : null;
  const apaYear = /^\(?((?:1[89]|20)\d{2})[a-zа-я]?(?:,[^)]*)?\)?[.,:]?\s+/iu.exec(rest);

  if (quoted) {
    title = quoted[1];
    venue = readVenue(raw.slice(quotedAt + quoted.index + quoted[0].length));
    confidence = 0.9;
  } else {
    if (apaYear) rest = rest.slice(apaYear[0].length);
    const [first, after] = splitTitle(rest);
    title = first;
    let tail = after;
    // ДСТУ with four or more authors: "Title / I. Family, I. Family та ін. Journal. 2019."
    if (/^\p{L}/u.test(tail) || INITIALS_FIRST.test(tail)) {
      const slash = /\s\/\s/.exec(rest);
      if (slash && slash.index <= first.length + 1) {
        title = rest.slice(0, slash.index);
        const inner = readAuthors(rest.slice(slash.index + slash[0].length));
        if (inner.authors.length) {
          if (!authors.length) ({ authors, etAl } = inner);
          tail = inner.rest;
        }
      }
    }
    venue = readVenue(tail.replace(/^[\s.]*\/\/\s*/, ''));
    confidence = authors.length && title.length > 10 ? (apaYear || year ? 0.8 : 0.55) : 0.35;
  }

  title = title ? cleanEnd(title.replace(/\s*\[(?:Electronic resource|Електронний ресурс|Online)\]\s*/iu, ' ')) : undefined;
  if (title && (/https?:|10\.\d{4}/.test(title) || title.length < 4)) {
    title = undefined;
    confidence = 0.25;
  }
  if (title && title.length > 350) confidence = Math.min(confidence, 0.35);
  if (!authors.length) confidence = Math.min(confidence, 0.5);

  const volIssue = /\b(\d{1,4})\s*\((\d{1,4}(?:[–-]\d{1,4})?)\)/.exec(raw.replace(/\((?:1[89]|20)\d{2}[a-z]?\)/g, ''));
  const volume = /(?:\b[Vv]ol(?:ume|\.)?|(?<!\p{L})Т\.)\s*(\d{1,4})/u.exec(raw)?.[1] ?? volIssue?.[1] ?? /;\s*(\d{1,4})\s*[:(]/.exec(raw)?.[1];
  const issue = /(?:\b[Nn]o\.|№|\bIss(?:ue|\.)?|(?<!\p{L})Вип\.)\s*(\d{1,4})/u.exec(raw)?.[1] ?? volIssue?.[2];
  const pages =
    /(?:\bpp?\.|(?<!\p{L})[СCP]\.)\s*(\d{1,6}(?:\s*[–—-]\s*\d{1,6})?)/u.exec(raw)?.[1] ??
    /[,:]\s*(\d{1,6}\s*[–—-]\s*\d{1,6})(?=[.,\s]|$)/.exec(raw.replace(/10\.\d{4,9}\/\S+/g, ''))?.[1];

  const articleLike = Boolean(doi || arxivId || volume || issue || (pages && /[–—-]/.test(pages)));
  const bookish = /\b(ISBN|Press|Publish(?:er|ing)|Springer|Wiley|Elsevier|Pearson|O['’]Reilly|[Ee]d(?:ition|\.)|MIT Press)\b|Вид-во|Видавництво|підручник|посібник|\d+\s*с\.(?:\s|$)/u.test(raw);
  const web = Boolean(url && !/doi\.org|arxiv\.org/i.test(url)) || /дата звернення|accessed|retrieved from/i.test(raw);
  const kind = articleLike ? 'article' : bookish ? 'book' : web ? 'web' : 'unknown';

  return { authors, etAl, title, year, venue, volume, issue, pages: pages?.replace(/\s/g, ''), doi, arxivId, url, kind, confidence, parsedBy: 'regex' };
}
