import { z } from 'zod';
import type { ParsedRef, RawRef } from '../types';
import type { LlmClient } from '../llm/client';
import type { Trace } from '../orchestrator/trace';
import { parseReference } from '../ingest/regex-extract';
import { normalize } from '../text/normalize';
import { LLM_EXTRACT_BELOW } from './planner';

const schema = z.object({
  authors: z.array(z.string().max(120)).max(60).describe('Each author as "Family, Given or initials", in the given order'),
  title: z.string().max(500).nullable(),
  year: z.number().int().min(1500).max(2100).nullable(),
  venue: z.string().max(300).nullable().describe('Journal, conference or publisher'),
  kind: z.enum(['article', 'book', 'web', 'unknown']),
});

const SYSTEM =
  'You split one bibliographic reference into fields. Copy the text exactly as written: do not correct, complete or translate anything. ' +
  'Use null when a field is missing.';

/** Share of words in `value` that really occur in the raw reference. */
const grounded = (value: string, raw: string) => {
  const hay = new Set(normalize(raw).split(' '));
  const words = normalize(value).split(' ').filter(Boolean);
  return words.length ? words.filter((w) => hay.has(w)).length / words.length : 0;
};

/** Rules first. The LLM is asked only about references that the rules could not split with confidence. */
export async function extract(ref: RawRef, llm: LlmClient, trace: Trace, signal?: AbortSignal): Promise<ParsedRef> {
  const byRules = ref.parsed ?? parseReference(ref.raw);
  if (byRules.confidence >= LLM_EXTRACT_BELOW || !llm.enabled) return byRules;
  const ctx = { agent: 'extractor', taskId: `extract:${ref.id}`, refId: ref.id };
  try {
    const { data } = await llm.structured({ ...ctx, system: SYSTEM, data: { reference: ref.raw }, schema, signal });
    // Fields that are not in the source text were invented, so they are dropped.
    const authors = data.authors.filter((a) => grounded(a.split(',')[0] ?? a, ref.raw) === 1);
    const title = data.title && grounded(data.title, ref.raw) >= 0.9 ? data.title : byRules.title;
    const year = data.year && ref.raw.includes(String(data.year)) ? data.year : byRules.year;
    const venue = data.venue && grounded(data.venue, ref.raw) >= 0.9 ? data.venue : byRules.venue;
    return { ...byRules, authors: authors.length ? authors : byRules.authors, title, year, venue, kind: data.kind === 'unknown' ? byRules.kind : data.kind, confidence: 0.8, parsedBy: 'llm' };
  } catch {
    trace.emit({ ...ctx, type: 'decision', message: 'LLM extraction failed, rule-based fields are used' });
    return byRules;
  }
}
