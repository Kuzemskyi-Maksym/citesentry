/**
 * Deterministic verifier. This file alone decides whether a found record is the cited work and
 * which fields differ. It never calls an LLM.
 */
import type { FieldDiff, MatchResult, ParsedRef, SourceRecord } from '../types';
import { familyOf } from '../ingest/regex-extract';
import { hasCyrillic, jaroWinkler, normalize, normalizeDoi, normalizeTitle, sameSurname, stripMarkup, tokenSimilarity } from '../text/normalize';

export const THRESHOLDS = { title: 0.82, titleLoose: 0.6, titleReported: 0.93, author: 0.5, venue: 0.5 } as const;

const wordCount = (s: string) => s.split(' ').filter(Boolean).length;

export function titleSimilarity(cited: string, found: string): number {
  const a = normalizeTitle(cited);
  const b = normalizeTitle(found);
  if (!a || !b) return 0;
  if (a === b) return 1;
  let score = tokenSimilarity(a, b);
  // A dropped subtitle is common: "Deep learning in X: a survey" cited as "Deep learning in X".
  const main = (s: string) => normalizeTitle(stripMarkup(s).split(/[:–—?]\s|\.\s/)[0] ?? '');
  for (const [short, long] of [[a, found], [b, cited]] as const) {
    if (wordCount(short) >= 3 && main(long) === short) score = Math.max(score, 0.95);
  }
  return score;
}

export function bestTitleScore(ref: ParsedRef, raw: string, record: SourceRecord): number {
  const titles = [record.title, ...record.altTitles].filter(Boolean);
  let best = ref.title ? Math.max(0, ...titles.map((t) => titleSimilarity(ref.title!, t))) : 0;
  // If the split into fields is unreliable, look for the full found title inside the raw line.
  if (best < THRESHOLDS.title && ref.confidence < 0.6) {
    const hay = ` ${normalize(raw)} `;
    for (const t of titles) {
      const needle = normalizeTitle(t);
      if (wordCount(needle) >= 4 && hay.includes(` ${needle} `)) best = Math.max(best, 0.95);
    }
  }
  return best;
}

interface AuthorMatch {
  score: number | null;
  firstOk: boolean;
  unmatched: string[];
}

export function matchAuthors(ref: ParsedRef, record: SourceRecord): AuthorMatch {
  const cited = ref.authors.map(familyOf).filter(Boolean);
  // Some indexes store "Given Family" in one field or swap the two parts.
  const found = record.authors.map((a) => [a.family, a.given ?? ''].filter((s) => s.replace(/\W/g, '').length !== 1));
  if (!cited.length || !found.length) return { score: null, firstOk: true, unmatched: [] };
  const hit = (name: string, author: string[]) =>
    author.some((part, i) => (i === 0 ? sameSurname(name, part) : normalize(part).split(' ')[0]!.length > 2 && sameSurname(name, part)));
  const unmatched = cited.filter((c) => !found.some((f) => hit(c, f)));
  return {
    score: (cited.length - unmatched.length) / cited.length,
    firstOk: hit(cited[0]!, found[0]!) || (cited.length > 1 && found.length > 1 && hit(cited[0]!, found[1]!) && hit(cited[1]!, found[0]!)),
    unmatched,
  };
}

const STOP = new Set(['the', 'of', 'and', 'in', 'on', 'for', 'a', 'an', 'та', 'і', 'и', 'в', 'у', 'з', 'proceedings', 'proc', 'conference', 'ieee', 'acm', 'international', 'annual']);

/** 0–1. Understands ISO 4 style abbreviations ("J. Mach. Learn. Res.") and acronyms ("PNAS", "NeurIPS"). */
export function venueSimilarity(cited: string, found: string): number {
  const a = normalize(cited);
  const b = normalize(found);
  if (!a || !b) return 0;
  if (a === b || (wordCount(a) >= 2 && b.includes(a)) || (wordCount(b) >= 2 && a.includes(b))) return 1;
  const ta = a.split(' ').filter((t) => !STOP.has(t));
  const tb = b.split(' ').filter((t) => !STOP.has(t));
  if (!ta.length || !tb.length) return 0.5;
  const abbreviates = (short: string[], long: string[]) => {
    let at = 0;
    let hits = 0;
    for (const s of short) {
      const i = long.findIndex((l, k) => k >= at && s.length >= 1 && l[0] === s[0] && (l.startsWith(s) || s.startsWith(l) || jaroWinkler(l, s) > 0.88));
      if (i >= 0) {
        hits++;
        at = i + 1;
      }
    }
    return hits / short.length;
  };
  const acronym = (short: string, long: string[]) => short.length >= 3 && (long.map((w) => w[0]).join('').includes(short) || long.includes(short));
  if ((ta.length <= 2 && ta.some((t) => acronym(t, b.split(' ').filter((w) => !/^(the|of|and|in|on|for|a|an)$/.test(w))) || acronym(t, tb))) || (tb.length === 1 && acronym(tb[0]!, ta))) return 0.9;
  return Math.max(tokenSimilarity(ta.join(' '), tb.join(' ')), abbreviates(ta, tb) * 0.95, tb.length > 1 ? abbreviates(tb, ta) * 0.9 : 0);
}

const isPreprint = (r: SourceRecord) => r.source === 'arxiv' || r.type === 'posted-content' || r.type === 'preprint' || /^10\.48550\//.test(r.doi ?? '');

const authorLine = (r: SourceRecord) => {
  const names = r.authors.slice(0, 6).map((a) => (a.given ? `${a.family}, ${a.given}` : a.family));
  return names.join('; ') + (r.authors.length > 6 ? ` … (+${r.authors.length - 6})` : '');
};

/** Compares the citation with one candidate record. */
export function compare(ref: ParsedRef, raw: string, record: SourceRecord): MatchResult {
  const titleScore = bestTitleScore(ref, raw, record);
  const authors = matchAuthors(ref, record);
  const years = record.years.length ? record.years : record.year ? [record.year] : [];
  const gap = ref.year && years.length ? Math.min(...years.map((y) => Math.abs(y - ref.year!))) : null;
  const yearOk = gap === null ? null : gap <= 1;
  const doiEqual = Boolean(ref.doi && record.doi && normalizeDoi(ref.doi) === normalizeDoi(record.doi)) || Boolean(ref.arxivId && record.id.includes(ref.arxivId));
  const aScore = authors.score;
  const longTitle = wordCount(normalizeTitle(record.title)) >= 4;

  let sameWork: boolean;
  if (titleScore >= THRESHOLDS.title) {
    // An equal title is enough only together with one more signal, or if the title is long and specific.
    sameWork = doiEqual || (aScore ?? 0) >= THRESHOLDS.author || (aScore === null && yearOk !== false) || (longTitle && titleScore >= 0.92 && yearOk !== false);
  } else {
    // A reworded title still counts when the authors and the year agree.
    sameWork = titleScore >= THRESHOLDS.titleLoose && (aScore ?? 0) >= THRESHOLDS.author && yearOk !== false && (doiEqual || (longTitle && authors.firstOk));
    // The DOI, the authors and the year all agree: the work is right, its title is badly reworded.
    if (doiEqual && titleScore >= 0.3 && (aScore ?? 0) >= 0.99 && authors.firstOk && yearOk) sameWork = true;
    // DOI given, no usable title in the citation: authors and year must agree.
    if (!ref.title && doiEqual) sameWork = (aScore ?? 0) >= THRESHOLDS.author && yearOk !== false;
  }

  const venues = [record.venue, ...record.venueAlt].filter((v): v is string => Boolean(v));
  const comparable = Boolean(ref.venue && venues.length) && !isPreprint(record) && !/arxiv|preprint/i.test(ref.venue ?? '');
  const venueScore = comparable ? Math.max(...venues.map((v) => venueSimilarity(ref.venue!, v))) : null;

  const diffs: FieldDiff[] = [];
  if (ref.title && titleScore < THRESHOLDS.titleReported) diffs.push({ field: 'title', cited: ref.title, found: stripMarkup(record.title), severity: 'error' });
  if (aScore !== null && (authors.unmatched.length || !authors.firstOk)) {
    diffs.push({ field: 'authors', cited: ref.authors.join('; ') + (ref.etAl ? ' et al.' : ''), found: authorLine(record), severity: 'error' });
  } else if (aScore !== null && !ref.etAl && ref.authors.length < record.authors.length) {
    diffs.push({ field: 'authors', cited: `${ref.authors.length}`, found: `${record.authors.length}: ${authorLine(record)}`, severity: 'note' });
  }
  if (gap) diffs.push({ field: 'year', cited: String(ref.year), found: String(record.year ?? years[0]), severity: gap > 1 ? 'error' : 'note' });
  if (venueScore !== null && venueScore < 0.8) {
    // Journal names have many spellings. Only a clear conflict in a journal article is an error.
    // Ukrainian journals are registered under a Ukrainian, Russian, English or romanised name at random,
    // so a different string proves nothing when either side is Cyrillic.
    const comparableNames = !hasCyrillic(ref.venue!) && venues.some((v) => !hasCyrillic(v));
    const certain = comparableNames && venueScore < THRESHOLDS.venue && record.type === 'journal-article' && ref.confidence >= 0.75;
    diffs.push({ field: 'venue', cited: ref.venue!, found: record.venue ?? venues[0]!, severity: certain ? 'error' : 'note' });
  }
  if (ref.volume && record.volume && normalize(ref.volume) !== normalize(record.volume)) diffs.push({ field: 'volume', cited: ref.volume, found: record.volume, severity: 'note' });
  const firstPage = (p: string) => p.split(/[–—-]/)[0]!.trim();
  if (ref.pages && record.pages && firstPage(ref.pages) !== firstPage(record.pages)) diffs.push({ field: 'pages', cited: ref.pages, found: record.pages, severity: 'note' });
  if (ref.doi && record.doi && !doiEqual) diffs.push({ field: 'doi', cited: ref.doi, found: record.doi, severity: isPreprint(record) || /^10\.48550\//.test(ref.doi) ? 'note' : 'error' });

  const parts: [number, number][] = [[titleScore, 0.6]];
  if (aScore !== null) parts.push([aScore, 0.25]);
  if (gap !== null) parts.push([gap === 0 ? 1 : gap === 1 ? 0.9 : 0, 0.15]);
  const weight = parts.reduce((s, [, w]) => s + w, 0);
  const score = Math.round((parts.reduce((s, [v, w]) => s + v * w, 0) / weight) * 100) / 100;
  return { sameWork, score, titleScore: Math.round(titleScore * 100) / 100, authorScore: aScore, yearOk, venueScore, diffs };
}

/** Best candidate first: same work, then DOI-registered journal version, then score. */
export function pickBest(ref: ParsedRef, raw: string, records: SourceRecord[]): { record: SourceRecord; match: MatchResult } | undefined {
  const rank = (m: MatchResult) => (m.sameWork ? 10 : 0) + m.score - m.diffs.filter((d) => d.severity === 'error').length * 0.2;
  return records.map((record) => ({ record, match: compare(ref, raw, record) })).sort((a, b) => rank(b.match) - rank(a.match))[0];
}
