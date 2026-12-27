import { LIMITS, llmProviders } from './config';
import type { CitingSentence, DocFormat, Integrity, ParsedRef, RawRef, RefReport, Report, Resolution, TraceEvent } from './types';
import { ingest } from './ingest';
import { DEMO_TEXT } from './demo';
import { LlmClient, demoAnswers, httpTransport, type Transport } from './llm/client';
import { Budget, errorMessage } from './orchestrator/resilience';
import { runDag, type Task } from './orchestrator/dag';
import { Trace } from './orchestrator/trace';
import { HttpClient, type FetchLike } from './tools/http';
import { Sources } from './tools/sources';
import { buildPlan, taskId } from './agents/planner';
import { extract } from './agents/extractor';
import { enrich, resolve, type ResolverDeps } from './agents/resolver';
import { assessIntegrity } from './agents/integrity';
import { checkClaim } from './agents/claimcheck';
import { review } from './agents/critic';
import { buildRefReport, computeStats } from './agents/reporter';
import { buildBibliography } from './format/bibliography';

export interface RunOptions {
  text: string;
  format?: DocFormat;
  onEvent?: (event: TraceEvent) => void;
  onRef?: (report: RefReport) => void;
  signal?: AbortSignal;
  /** Test seams. */
  fetch?: FetchLike;
  transports?: Transport[];
  shared?: boolean;
  retryBaseMs?: number;
  deadlineMs?: number;
  budget?: { calls: number; tokens: number };
  env?: Record<string, string | undefined>;
}

export class NoReferencesError extends Error {
  constructor() {
    super('No references were found in the text');
  }
}

export async function runCheck(o: RunOptions): Promise<{ report: Report; trace: TraceEvent[] }> {
  const env = o.env ?? process.env;
  const trace = new Trace(o.onEvent);
  const runId = crypto.randomUUID();
  trace.emit({ type: 'run_start', agent: 'ingest', message: runId, input: { chars: o.text.length, format: o.format ?? 'auto' } });

  const doc = ingest(o.text, o.format);
  if (!doc.refs.length) throw new NoReferencesError();
  doc.warnings.forEach((w) => trace.notice(w, 'ingest'));

  const deadline = AbortSignal.timeout(o.deadlineMs ?? LIMITS.runDeadlineMs);
  const signal = o.signal ? AbortSignal.any([deadline, o.signal]) : deadline;
  const http = new HttpClient({ fetch: o.fetch, trace, signal, mailto: env.CROSSREF_MAILTO, shared: o.shared, retryBaseMs: o.retryBaseMs });
  const budget = new Budget(o.budget?.calls ?? LIMITS.maxLlmCalls, o.budget?.tokens ?? LIMITS.maxLlmTokens, () => trace.notice({ code: 'budget_exhausted', detail: 'LLM' }));
  const llm = new LlmClient(o.transports ?? llmProviders(env).map(httpTransport), budget, trace, {
    retryBaseMs: o.retryBaseMs,
    answers: o.shared !== false && o.text.trim() === DEMO_TEXT.trim() ? demoAnswers : undefined,
  });
  if (!llm.enabled) trace.notice({ code: 'llm_disabled', detail: '' });

  const deps: ResolverDeps = { sources: new Sources(http, { openalexKey: env.OPENALEX_API_KEY }), llm, trace, semanticScholar: env.SEMANTIC_SCHOLAR === '1' };
  const plan = buildPlan(doc.refs, doc.sentences, llm.enabled);
  trace.emit({ type: 'plan', agent: 'planner', message: plan.notes.join('; '), output: { tasks: plan.tasks.length } });

  const state = new RunState(doc.refs);
  const byId = new Map(doc.refs.map((r) => [r.id, r]));

  const resolveRef = async (ref: RawRef, s: AbortSignal, relaxed = false) => {
    const parsed = state.parsed.get(ref.id)!;
    const found = await resolve(ref, parsed, deps, { signal: s, relaxed });
    const { full, evidence, related } = await enrich(found, parsed, ref.raw, deps, ref.id);
    state.resolution.set(ref.id, full);
    state.related.set(ref.id, { evidence, related });
    return full;
  };
  const claimsFor = (ref: RawRef, sentences: CitingSentence[], s: AbortSignal, avoid?: string) =>
    Promise.all(sentences.map((c) => checkClaim(c, state.resolution.get(ref.id)?.record, llm, { refId: ref.id, signal: s, avoid })));
  const publish = (ref: RawRef) => {
    const report = state.report(ref);
    trace.emit({ type: 'ref_result', agent: 'reporter', refId: ref.id, message: report.status, output: { score: report.score, reason: report.reason } });
    o.onRef?.(report);
  };

  // The plan is data. Here each planned step gets its implementation, timeout and fallback.
  const bind: Record<string, (ref: RawRef) => Omit<Task, 'id' | 'deps' | 'agent' | 'refId'>> = {
    extract: (ref) => ({
      run: async (s) => {
        const parsed = await extract(ref, llm, trace, s);
        state.parsed.set(ref.id, parsed);
        return parsed;
      },
      timeoutMs: 60_000,
      fallback: () => state.parsed.get(ref.id),
      summarize: (p) => p,
    }),
    resolve: (ref) => ({
      run: (s) => resolveRef(ref, s),
      timeoutMs: 240_000,
      fallback: () => state.resolution.get(ref.id),
      summarize: (r) => {
        const { record, match } = r as Resolution;
        return record ? { found: record.title, source: record.source, doi: record.doi, score: match?.score } : { found: null };
      },
    }),
    verify: (ref) => ({
      run: async () => {
        publish(ref);
        return state.resolution.get(ref.id)?.match;
      },
      summarize: (m) => m ?? 'no candidate record',
    }),
    integrity: (ref) => ({
      run: async () => {
        const { evidence, related } = state.related.get(ref.id) ?? { evidence: [], related: [] };
        const result = assessIntegrity(state.resolution.get(ref.id)?.record, related, evidence);
        if (result) state.integrity.set(ref.id, result);
        if (result?.updates.length) publish(ref);
        return result;
      },
      summarize: (i) => (i ? { retracted: (i as Integrity).retracted, updates: (i as Integrity).updates } : 'no record'),
    }),
    claim: (ref) => ({
      run: async (s) => {
        const claims = await claimsFor(ref, plan.claims.get(ref.id) ?? [], s);
        state.claims.set(ref.id, claims);
        publish(ref);
        return claims;
      },
      timeoutMs: 120_000,
      fallback: () => [],
      summarize: (c) => c,
    }),
  };
  const tasks: Task[] = plan.tasks.map((t) => ({ ...t, ...bind[t.id.split(':')[0]!]!(byId.get(t.refId!)!) }));
  await runDag(tasks, { concurrency: LIMITS.concurrency, trace, signal });

  // Critic pass: a second, smaller graph with at most one extra step per reference.
  const first = doc.refs.map((r) => state.report(r));
  const rechecks = signal.aborted ? [] : review(first, { llmEnabled: llm.enabled });
  trace.emit({ type: 'decision', agent: 'critic', message: rechecks.length ? `${rechecks.length} re-checks requested` : 'No contradictions found', output: rechecks });
  if (rechecks.length) {
    await runDag(
      rechecks.map((c): Task => {
        const ref = byId.get(c.refId)!;
        return {
          id: `recheck-${taskId(c.step, ref.id)}`, agent: c.step === 'claim' ? 'claim-check' : 'resolver', refId: ref.id, deps: [], timeoutMs: 90_000,
          fallback: () => undefined,
          run: async (s) => {
            state.rechecked.set(ref.id, c.reason);
            if (c.step === 'claim') await secondOpinion(ref, s);
            else await secondSearch(ref, s);
            publish(ref);
          },
        };
      }),
      { concurrency: LIMITS.concurrency, trace, signal },
    );
  }

  async function secondSearch(ref: RawRef, s: AbortSignal) {
    const before = state.resolution.get(ref.id)!;
    const again = await resolveRef(ref, s, true);
    // Keep the full history of searches as evidence.
    const attempts = [...before.attempts, ...again.attempts];
    state.resolution.set(ref.id, again.record ? { ...again, attempts } : { ...before, ...again, attempts });
    const { evidence, related } = state.related.get(ref.id)!;
    const integrity = assessIntegrity(again.record, related, evidence);
    if (integrity) state.integrity.set(ref.id, integrity);
  }

  async function secondOpinion(ref: RawRef, s: AbortSignal) {
    const claims = state.claims.get(ref.id) ?? [];
    const provider = llm.usedModels.size ? providerOf(claims.find((c) => c.model)?.model) : undefined;
    const next = await Promise.all(
      claims.map(async (c) => {
        if (c.verdict !== 'unrelated') return c;
        const [second] = await claimsFor(ref, [{ text: c.sentence, refIds: [ref.id], suspicious: false }], s, provider);
        if (!second || second.verdict === 'unrelated' || !second.model) return c;
        return { ...second, verdict: 'insufficient' as const, rationale: `Two passes disagreed (unrelated / ${second.verdict}). Please check it by hand. ${second.rationale}` };
      }),
    );
    state.claims.set(ref.id, next);
  }

  if (deadline.aborted) trace.notice({ code: 'deadline', detail: `${Math.round(trace.elapsed / 1000)} s` });
  const refs = doc.refs.map((r) => state.report(r));
  let bibliography = { apa: [] as string[], ieee: [] as string[], dstu: [] as string[] };
  try {
    bibliography = await buildBibliography(refs);
  } catch (error) {
    trace.emit({ type: 'decision', agent: 'reporter', status: 'error', message: `Bibliography formatting failed: ${errorMessage(error)}` });
  }
  const report: Report = {
    runId,
    createdAt: new Date().toISOString(),
    mode: llm.enabled ? 'full' : 'deterministic',
    models: [...llm.usedModels],
    refs,
    notices: trace.notices,
    bibliography,
    stats: computeStats(refs, { durationMs: trace.elapsed, llmCalls: llm.calls, llmTokens: llm.tokens, apiCalls: http.apiCalls, cacheHits: http.cacheHits }),
  };
  trace.emit({ type: 'report', agent: 'reporter', message: 'done', output: report.stats });
  return { report, trace: trace.events };
}

const providerOf = (model?: string) => (model ? (model.startsWith('gemini') ? 'gemini' : 'groq') : undefined);

/** Everything agents have learned so far. A report can be built at any moment, also after an abort. */
class RunState {
  readonly parsed = new Map<string, ParsedRef>();
  readonly resolution = new Map<string, Resolution>();
  readonly related = new Map<string, { evidence: Integrity['evidence']; related: NonNullable<Resolution['record']>[] }>();
  readonly integrity = new Map<string, Integrity>();
  readonly claims = new Map<string, RefReport['claims']>();
  readonly rechecked = new Map<string, string>();

  constructor(refs: RawRef[]) {
    for (const r of refs) {
      this.parsed.set(r.id, r.parsed!);
      this.resolution.set(r.id, { attempts: [] });
    }
  }

  report(ref: RawRef): RefReport {
    const res = this.resolution.get(ref.id)!;
    const report = buildRefReport(ref, this.parsed.get(ref.id)!, res, this.integrity.get(ref.id), this.claims.get(ref.id) ?? []);
    return { ...report, rechecked: this.rechecked.get(ref.id) };
  }
}
