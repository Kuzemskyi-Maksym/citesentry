/**
 * Critic: looks for contradictions in finished reports and asks for at most one re-run per reference.
 * The triggers are rules. The re-run itself may use the LLM, preferably from another provider.
 */
import type { RefReport } from '../types';

export interface Recheck {
  refId: string;
  step: 'resolve' | 'claim';
  reason: string;
}

export function review(reports: RefReport[], ctx: { llmEnabled: boolean }): Recheck[] {
  return reports.flatMap((r): Recheck[] => {
    if (r.status === 'unchecked' && r.attempts.some((a) => a.outcome === 'error')) {
      return [{ refId: r.id, step: 'resolve', reason: 'Some indexes did not answer in the first pass' }];
    }
    const nearMiss = r.attempts.find((a) => a.outcome === 'no_match' && (a.bestScore ?? 0) >= 0.6);
    if (r.status === 'not_found' && nearMiss) {
      return [{ refId: r.id, step: 'resolve', reason: `"Not found", but a similar record exists: ${nearMiss.bestTitle}` }];
    }
    if (ctx.llmEnabled && r.status === 'verified' && r.claims.some((c) => c.verdict === 'unrelated')) {
      return [{ refId: r.id, step: 'claim', reason: 'The source is real, but the claim looks unrelated. A second opinion is needed' }];
    }
    return [];
  });
}
