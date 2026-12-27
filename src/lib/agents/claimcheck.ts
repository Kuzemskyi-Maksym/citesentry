import { z } from 'zod';
import type { CitingSentence, ClaimCheck, SourceRecord } from '../types';
import type { LlmClient } from '../llm/client';
import { errorMessage } from '../orchestrator/resilience';

const schema = z.object({
  verdict: z.enum(['supports', 'partially', 'unrelated', 'insufficient']),
  quote: z.string().nullable().describe('One passage copied word for word from the abstract, or null'),
  rationale: z.string().describe('One or two short sentences'),
});

const SYSTEM =
  'You check whether a cited source supports a sentence from a paper. You see the sentence, the title and the abstract of the source, nothing else. ' +
  'supports: the abstract states what the sentence claims about this source. partially: it covers only a part of the claim, or a weaker or different version of it. ' +
  'unrelated: the abstract is about another topic or contradicts the claim. insufficient: the abstract is on topic but does not let you decide. ' +
  'If the sentence cites several sources, judge only the part that this source could support. ' +
  'For supports and partially you must copy one continuous passage from the abstract word for word as the quote, without "..." and without skipping words. Never use knowledge from outside the abstract.';

const canon = (s: string) => s.replace(/[“”„«»]/g, '"').replace(/[‘’ʼ]/g, "'").replace(/[‐-―−]/g, '-').replace(/\u00a0/g, ' ').toLowerCase();

/**
 * Finds the quote in the abstract, ignoring case, typographic quotes and spacing.
 * Returns the abstract's own characters, so a stored quote is always an exact substring.
 */
export function locateQuote(quote: string, abstract: string): string | undefined {
  const words = canon(quote).trim().replace(/^["'.…\s]+|["'…\s]+$/g, '').split(/\s+/).filter(Boolean);
  if (words.length < 3) return undefined;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const hay = canon(abstract);
  // canon() maps characters one to one except for rare case mappings; bail out when lengths differ.
  if (hay.length !== abstract.length) return abstract.includes(quote) ? quote : undefined;
  const m = new RegExp(pattern).exec(hay);
  return m ? abstract.slice(m.index, m.index + m[0].length) : undefined;
}

export async function checkClaim(sentence: CitingSentence, record: SourceRecord | undefined, llm: LlmClient, ctx: { refId: string; signal?: AbortSignal; avoid?: string }): Promise<ClaimCheck> {
  const base = { sentence: sentence.text, evidenceUrl: record?.apiUrl };
  if (!record) return { ...base, verdict: 'insufficient', rationale: 'The source was not found, so there is nothing to compare with.' };
  const { abstract } = record;
  if (!abstract || abstract.length < 80) return { ...base, verdict: 'insufficient', rationale: 'No open abstract is available for this source.' };
  try {
    const { data, model } = await llm.structured({
      agent: 'claim-check', taskId: `claim:${ctx.refId}`, refId: ctx.refId, signal: ctx.signal, avoid: ctx.avoid,
      system: SYSTEM, schema, data: { sentence: sentence.text, source_title: record.title, abstract: abstract.slice(0, 5_000) },
    });
    // The whole quote must be real. Only then a long one is cut, so it stays an exact substring.
    const quote = data.quote ? locateQuote(data.quote, abstract)?.slice(0, 700) : undefined;
    if ((data.verdict === 'supports' || data.verdict === 'partially') && !quote) {
      return { ...base, model, verdict: 'insufficient', rationale: 'The model gave no passage that exists in the abstract, so its verdict was discarded.' };
    }
    return { ...base, model, verdict: data.verdict, quote, rationale: data.rationale.slice(0, 400) };
  } catch (error) {
    return { ...base, verdict: 'insufficient', rationale: `The check could not be completed (${errorMessage(error)}).` };
  }
}
