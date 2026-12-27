import type { CitingSentence, IngestedDoc, Notice, RawRef } from '../types';
import { LIMITS } from '../config';
import { detectInjection, findInjections } from '../security/injection';
import { foldName, normalize, tokenSimilarity } from '../text/normalize';
import { familyOf, parseReference, readAuthors } from './regex-extract';

const HEADING =
  /^[ \t]*(?:\d{1,2}\.?[ \t]+)?(?:#+[ \t]*)?(?:references(?: and notes)?|bibliography|works cited|literature(?: cited)?|reference list|(?:список|перелік)[ \t]+(?:використан(?:их|ої)[ \t]+)?(?:літератури|джерел|посилань)(?:[ \t]+(?:та|і)[ \t]+літератури)?|література|посилання)[ \t]*:?[ \t]*$/gimu;
const NUMBERED = /^[ \t]*(?:\[(\d{1,3})\]|(\d{1,3})[.)])[ \t]+(?=\S)/;
const looksLikeRef = (s: string) =>
  s.length > 25 && (/\b(1[89]|20)\d{2}\b/.test(s) || /10\.\d{4,9}\//.test(s) || /arxiv/i.test(s));

export function cleanText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/[\u00ad\u200b-\u200d\ufeff]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
    .replace(/(\b10\.\d{4,9}\/)\s+(?=\S)/g, '$1');
}

export function splitDocument(text: string): { body: string; list: string } {
  const headings = [...text.matchAll(HEADING)];
  const last = headings.at(-1);
  if (last) {
    const after = text.slice(last.index + last[0].length);
    const end = /^[ \t]*(?:appendix|appendices|додат(?:ок|ки)|acknowledg\w+)\b.*$/imu.exec(after);
    return { body: text.slice(0, last.index), list: end ? after.slice(0, end.index) : after };
  }
  // No heading: the whole paste is a list, or a numbered list closes the text.
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length && lines.filter(looksLikeRef).length >= lines.length * 0.6) return { body: '', list: text };
  const start = /^[ \t]*(?:\[1\]|1[.)])[ \t]+\S/m.exec(text);
  if (start && looksLikeRef(text.slice(start.index, start.index + 600))) {
    return { body: text.slice(0, start.index), list: text.slice(start.index) };
  }
  return { body: text, list: '' };
}

export function splitReferences(list: string): { label: string; raw: string }[] {
  const lines = list.split('\n');
  const numbered = lines.filter((l) => NUMBERED.test(l)).length;
  const chunks: { label?: string; raw: string }[] = [];
  if (numbered >= 2 || (numbered === 1 && NUMBERED.test(lines.find((l) => l.trim()) ?? ''))) {
    let expected: number | undefined;
    for (const line of lines) {
      const m = NUMBERED.exec(line);
      const n = m ? Number(m[1] ?? m[2]) : NaN;
      // A wrapped line may start with "12. " by accident, so numbers must grow by one (small gaps allowed).
      const startsNew = m && (expected === undefined || (n >= expected && n <= expected + 3));
      if (startsNew) {
        chunks.push({ label: String(n), raw: line.slice(m[0].length) });
        expected = n + 1;
      } else if (chunks.length && line.trim()) {
        chunks.at(-1)!.raw += ` ${line.trim()}`;
      }
    }
  } else {
    const paragraphs = list.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
    if (paragraphs.length > 1) paragraphs.forEach((p) => chunks.push({ raw: p }));
    else {
      for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
        const prev = chunks.at(-1);
        // A new entry starts with authors, and the previous one already has a year or DOI.
        if (!prev || (looksLikeRef(prev.raw) && (readAuthors(line).authors.length > 0 || looksLikeRef(line)))) chunks.push({ raw: line });
        else prev.raw += ` ${line}`;
      }
    }
  }
  return chunks
    .map((c, i) => ({ label: c.label ?? String(i + 1), raw: c.raw.replace(/\s+/g, ' ').trim().slice(0, LIMITS.maxRefChars) }))
    .filter((c) => c.raw.length >= 12 && (/\d{4}/.test(c.raw) || c.raw.length > 30));
}

export function splitSentences(text: string): string[] {
  const flat = text.replace(/\s*\n\s*(?=\n|#)/g, '\n\n').split(/\n{2,}/).map((p) => p.replace(/\s+/g, ' ').trim());
  return flat.flatMap((p) => {
    const parts = p.split(/(?<=[.!?…]["”»)]?)\s+(?=["“«(]?[\p{Lu}\d])/u);
    const out: string[] = [];
    for (const part of parts) {
      const prev = out.at(-1);
      if (prev && /(?:\b(?:et al|Fig|Eq|Ref|Refs|Dr|Prof|vs|e\.g|i\.e|cf|No|Sec)|(?<!\p{L})(?:рис|табл|див|ін|напр|ст|проф|\p{Lu}))\.$/u.test(prev)) out[out.length - 1] = `${prev} ${part}`;
      else out.push(part);
    }
    return out;
  });
}

function numbersIn(group: string): number[] {
  return group.split(/[,;]/).flatMap((part) => {
    const range = /^\s*(\d{1,3})\s*[–—-]\s*(\d{1,3})\s*$/.exec(part);
    if (range) {
      const [a, b] = [Number(range[1]), Number(range[2])];
      return b >= a && b - a <= 50 ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [];
    }
    // "[7, с. 12]" and "[7, p. 12]": keep the number, ignore the page.
    const one = /^\s*(\d{1,3})\s*$/.exec(part);
    return one ? [Number(one[1])] : [];
  });
}

const BRACKETS = /\[(\d{1,3}(?:\s*[,;–—-]\s*(?:\d{1,3}|[pсcP]{1,2}\.\s*\d+(?:[–-]\d+)?))*)\]/gu;

function citedLabels(sentence: string, refs: RawRef[]): { ids: string[]; dangling: string[] } {
  const ids = new Set<string>();
  const dangling: string[] = [];
  const byLabel = new Map(refs.map((r) => [r.label, r.id]));
  for (const m of sentence.matchAll(BRACKETS)) {
    for (const n of numbersIn(m[1]!)) {
      const id = byLabel.get(String(n));
      if (id) ids.add(id);
      else dangling.push(String(n));
    }
  }
  for (const m of sentence.matchAll(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{([^}]+)\}/gi)) {
    for (const key of m[1]!.split(',').map((k) => k.trim())) {
      const id = byLabel.get(key);
      if (id) ids.add(id);
      else dangling.push(key);
    }
  }
  // Author–year style: "(LeCun et al., 2015)" and "LeCun et al. (2015)".
  if (/\b(1[89]|20)\d{2}/.test(sentence)) {
    for (const m of sentence.matchAll(/(\p{Lu}[\p{L}'’-]+)(?:[^()\d]{0,60}?)[,\s(]+((?:1[89]|20)\d{2})[a-z]?\s*[);,]/gu)) {
      const name = foldName(m[1]!);
      const hit = refs.find((r) => {
        const p = r.parsed;
        return p?.year === Number(m[2]) && p.authors[0] && foldName(familyOf(p.authors[0])) === name;
      });
      if (hit) ids.add(hit.id);
    }
  }
  return { ids: [...ids], dangling };
}

/** Two entries for one work. An equal DOI with a different title is a wrong DOI, not a duplicate. */
function sameCitation(a: RawRef, b: RawRef): boolean {
  const [p, q] = [a.parsed, b.parsed];
  if (!p || !q) return false;
  const titles = p.title && q.title ? tokenSimilarity(normalize(p.title), normalize(q.title)) : undefined;
  if (p.doi && q.doi) return p.doi === q.doi && (titles ?? 1) >= 0.6;
  return (titles ?? 0) >= 0.95 && (p.title?.length ?? 0) > 20 && p.year === q.year;
}

/** Builds the document model shared by all input formats. */
export function assemble(body: string, entries: Omit<RawRef, 'id'>[], fullText: string): IngestedDoc {
  const warnings: Notice[] = [];
  const truncated = entries.length > LIMITS.maxRefs;
  if (truncated) warnings.push({ code: 'truncated', detail: `${entries.length} → ${LIMITS.maxRefs}` });
  const refs: RawRef[] = entries.slice(0, LIMITS.maxRefs).map((e, i) => ({
    ...e,
    id: `r${i + 1}`,
    parsed: e.parsed ?? parseReference(e.raw),
  }));

  for (const snippet of findInjections(fullText)) warnings.push({ code: 'prompt_injection', detail: snippet });

  const sentences: CitingSentence[] = [];
  const cited = new Set<string>();
  const dangling = new Set<string>();
  for (const sentence of splitSentences(body)) {
    const found = citedLabels(sentence, refs);
    found.dangling.forEach((d) => dangling.add(d));
    if (!found.ids.length) continue;
    found.ids.forEach((id) => cited.add(id));
    sentences.push({ text: sentence.slice(0, 800), refIds: found.ids, suspicious: Boolean(detectInjection(sentence)) });
  }
  if (!truncated) for (const d of dangling) warnings.push({ code: 'dangling_citation', detail: d });
  if (sentences.length) {
    for (const r of refs) if (!cited.has(r.id)) warnings.push({ code: 'uncited_reference', detail: r.label, refId: r.id });
  }
  refs.forEach((r, i) => {
    const first = refs.slice(0, i).find((q) => sameCitation(q, r));
    if (first) warnings.push({ code: 'duplicate_reference', detail: `${first.label} = ${r.label}`, refId: r.id });
  });
  return { refs, sentences, warnings, truncated };
}

export function ingestText(input: string): IngestedDoc {
  const text = cleanText(input);
  const { body, list } = splitDocument(text);
  return assemble(body, splitReferences(list), text);
}
