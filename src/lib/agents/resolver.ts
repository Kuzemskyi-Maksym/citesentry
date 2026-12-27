/**
 * Resolver: a ReAct loop over bibliographic tools, at most four search steps.
 * The LLM may choose the next tool and query. Code decides whether a hit is the cited work,
 * and code decides when "not found" may be said at all.
 */
import { z } from 'zod';
import { LIMITS } from '../config';
import type { ParsedRef, RawRef, Resolution, SearchAttempt, SourceRecord } from '../types';
import type { LlmClient } from '../llm/client';
import type { Trace } from '../orchestrator/trace';
import { ToolError, errorMessage } from '../orchestrator/resilience';
import { stripMarkup, transliterate, hasCyrillic } from '../text/normalize';
import type { Sources, ToolResult } from '../tools/sources';
import { publicUrl } from '../tools/http';
import { compare, pickBest } from '../verify/verifier';
import { familyOf } from '../ingest/regex-extract';

const SEARCH_TOOLS = ['crossref_search', 'openalex_search', 'arxiv_search', 'semanticscholar_search'] as const;
type SearchTool = (typeof SEARCH_TOOLS)[number];
type ToolName = SearchTool | 'doi_lookup' | 'arxiv_id';

interface Step {
  tool: ToolName;
  query: string;
  reason: string;
  chosenBy: 'rule' | 'llm';
}

export interface ResolverDeps {
  sources: Sources;
  llm: LlmClient;
  trace: Trace;
  semanticScholar?: boolean;
}

export const bibliographicQuery = (p: ParsedRef, raw: string) =>
  p.title ? [p.authors.slice(0, 2).map(familyOf).join(' '), p.title, p.venue, p.year].filter(Boolean).join(' ') : raw.replace(/https?:\S+|10\.\d{4,9}\/\S+/g, ' ');

/** Fixed chain. Used without an LLM and whenever the LLM's choice is unusable. */
export function nextByRule(p: ParsedRef, raw: string, attempts: SearchAttempt[], semanticScholar = false): Step | undefined {
  const tried = new Set(attempts.map((a) => a.tool));
  const title = p.title ?? raw.slice(0, 200);
  const steps: Step[] = [];
  if (p.doi && !p.doi.startsWith('10.48550/')) steps.push({ tool: 'doi_lookup', query: p.doi, reason: 'The citation has a DOI', chosenBy: 'rule' });
  if (p.arxivId) steps.push({ tool: 'arxiv_id', query: p.arxivId, reason: 'The citation has an arXiv id', chosenBy: 'rule' });
  steps.push({ tool: 'crossref_search', query: bibliographicQuery(p, raw), reason: 'Largest DOI registry, searched by the whole citation', chosenBy: 'rule' });
  steps.push({ tool: 'openalex_search', query: title, reason: 'Second, independent index', chosenBy: 'rule' });
  steps.push({ tool: 'arxiv_search', query: title, reason: 'The work may be a preprint', chosenBy: 'rule' });
  if (semanticScholar) steps.push({ tool: 'semanticscholar_search', query: title, reason: 'Extra index', chosenBy: 'rule' });
  return steps.find((s) => !tried.has(s.tool));
}

/** Only tools that are switched on are offered. The reason is cut in code: its length is no ground for a repair call. */
const choiceSchema = (tools: readonly SearchTool[]) =>
  z.object({ tool: z.enum(tools), query: z.string().min(3).max(300), reason: z.string().describe('One short sentence') });

const systemPrompt = (semanticScholar: boolean) =>
  'You look for one cited work in bibliographic indexes. Previous searches did not find it. Choose the next tool and a query. ' +
  'crossref_search: full bibliographic string, best for journals and conferences. openalex_search: words of the title only, best for wide coverage. ' +
  'arxiv_search: title only, for preprints in physics, mathematics and computer science. ' +
  (semanticScholar ? 'semanticscholar_search: title only. ' : '') +
  'Do not repeat a search that was already made. Fix obvious typos or drop doubtful words in the query. ' +
  'You do not decide whether the work exists.';

/** "Not found" needs answers from two independent indexes. An outage must never look like a fabrication. */
export function hasSearchFloor(attempts: SearchAttempt[]): boolean {
  const answered = new Set(attempts.filter((a) => a.outcome !== 'error' && a.tool.endsWith('_search')).map((a) => a.tool));
  return answered.size >= 2;
}

export async function resolve(ref: RawRef, parsed: ParsedRef, deps: ResolverDeps, opts: { signal?: AbortSignal; relaxed?: boolean } = {}): Promise<Resolution> {
  const { sources, llm, trace, semanticScholar = false } = deps;
  const choice = choiceSchema(SEARCH_TOOLS.filter((t) => semanticScholar || t !== 'semanticscholar_search'));
  const ctx = { agent: 'resolver', taskId: `resolve:${ref.id}`, refId: ref.id };
  const attempts: SearchAttempt[] = [];
  const out: Resolution = { attempts };
  const seen: SourceRecord[] = [];

  const act = async (step: Step): Promise<ToolResult> => {
    switch (step.tool) {
      case 'doi_lookup': {
        const found = await sources.crossrefDoi(step.query, ctx);
        if (found.records.length) return found;
        // Not a Crossref DOI. It may belong to DataCite or another agency, or may not exist.
        const other = await sources.dataciteDoi(step.query, ctx);
        if (other.records.length) return other;
        const registry = await sources.doiRegistered(step.query, ctx);
        out.doiUnregistered = !registry.registered;
        return { apiUrl: registry.apiUrl, records: [] };
      }
      case 'arxiv_id': {
        const found = await sources.arxiv({ id: step.query }, ctx);
        if (found.records.length) return found;
        return sources.dataciteDoi(`10.48550/arXiv.${step.query}`, ctx);
      }
      case 'crossref_search':
        return sources.crossrefSearch(step.query, ctx);
      case 'openalex_search':
        return sources.openalexSearch(step.query, ctx);
      case 'arxiv_search':
        return sources.arxiv({ title: step.query }, ctx);
      case 'semanticscholar_search':
        return sources.semanticScholar(step.query, ctx);
    }
  };

  const decide = async (): Promise<Step | undefined> => {
    const rule = nextByRule(parsed, ref.raw, attempts, semanticScholar);
    if (!rule) return undefined;
    const searches = attempts.filter((a) => a.tool.endsWith('_search'));
    // Identifier lookups and the first search are obvious. Reasoning starts when they did not help.
    if (!llm.enabled || !searches.length || rule.tool === 'doi_lookup' || rule.tool === 'arxiv_id' || opts.relaxed) return rule;
    try {
      const { data } = await llm.structured({
        ...ctx, system: systemPrompt(semanticScholar), schema: choice, signal: opts.signal,
        data: {
          citation: ref.raw,
          fields: { authors: parsed.authors.slice(0, 5), title: parsed.title, year: parsed.year, venue: parsed.venue },
          previous: attempts.map(({ tool, query, outcome, hits, bestTitle, bestScore }) => ({ tool, query, outcome, hits, bestTitle, bestScore })),
        },
      });
      const repeated = attempts.some((a) => a.tool === data.tool && a.query.toLowerCase() === data.query.toLowerCase());
      if (repeated) return rule;
      // The search floor has priority over the model's preference when steps are running out.
      const left = LIMITS.maxResolverSteps - searches.length;
      const same = searches.some((a) => a.tool === data.tool);
      if (same && !hasSearchFloor(attempts) && left <= 1) return rule;
      return { ...data, reason: data.reason.slice(0, 200), chosenBy: 'llm' };
    } catch {
      return rule;
    }
  };

  for (let searchSteps = 0; searchSteps < LIMITS.maxResolverSteps; ) {
    let step = await decide();
    if (!step) break;
    if (step.tool.endsWith('_search')) searchSteps++;
    if (opts.relaxed && step.tool === 'crossref_search' && parsed.title) step = { ...step, query: hasCyrillic(parsed.title) ? transliterate(parsed.title) : parsed.title, reason: 'Second pass with the title only' };
    trace.emit({ ...ctx, type: 'decision', tool: step.tool, message: `${step.chosenBy === 'llm' ? 'LLM' : 'Rule'}: ${step.reason}`, input: step.query });
    const attempt: SearchAttempt = { tool: step.tool, query: step.query, apiUrl: '', outcome: 'empty', hits: 0, chosenBy: step.chosenBy, reason: step.reason };
    attempts.push(attempt);
    let result: ToolResult;
    try {
      result = await act(step);
    } catch (error) {
      if (error instanceof ToolError && error.kind === 'aborted') throw error;
      attempt.outcome = 'error';
      attempt.error = errorMessage(error);
      continue;
    }
    attempt.apiUrl = publicUrl(result.apiUrl);
    attempt.hits = result.records.length;
    seen.push(...result.records);
    const best = pickBest(parsed, ref.raw, result.records);
    if (!best) continue;
    attempt.bestTitle = stripMarkup(best.record.title);
    attempt.bestScore = best.match.score;
    attempt.outcome = best.match.sameWork ? 'match' : 'no_match';
    if (!best.match.sameWork) {
      if (step.tool === 'doi_lookup' || step.tool === 'arxiv_id') out.doiConflict = { doi: step.query, title: best.record.title, url: best.record.url };
      continue;
    }
    // Look once more among everything seen: a journal version beats a preprint or a book chapter reprint.
    const final = pickBest(parsed, ref.raw, seen)!;
    out.record = final.record;
    out.match = final.match;
    return out;
  }
  return out;
}

/** Fills gaps (abstract, volume, retraction flags) from the record with the same DOI in another index. */
export async function enrich(res: Resolution, parsed: ParsedRef, raw: string, deps: ResolverDeps, refId: string): Promise<{ full: Resolution; evidence: { source: string; url: string }[]; related: SourceRecord[] }> {
  const { record } = res;
  const evidence: { source: string; url: string }[] = [];
  const related: SourceRecord[] = [];
  if (!record) return { full: res, evidence, related };
  const ctx = { agent: 'integrity', taskId: `integrity:${refId}`, refId };
  const doi = record.doi;
  const jobs = doi
    ? [doi.startsWith('10.48550/') ? undefined : deps.sources.crossrefDoi(doi, ctx), deps.sources.openalexDoi(doi, ctx)]
    : [];
  for (const r of await Promise.allSettled(jobs)) {
    const hit = r.status === 'fulfilled' ? r.value?.records[0] : undefined;
    if (!hit) continue;
    // Guard against an index that maps the DOI to something else.
    if (!compare(parsed, raw, hit).sameWork && !compare({ ...parsed, title: record.title, authors: record.authors.map((a) => `${a.family}, ${a.given ?? ''}`), etAl: true, year: record.year }, record.title, hit).sameWork) continue;
    related.push(hit);
    evidence.push({ source: hit.source, url: hit.apiUrl });
  }
  // Crossref holds the publisher's own metadata, so it wins over secondary indexes.
  const base = related.find((r) => r.source === 'crossref') ?? record;
  const others = [record, ...related].filter((r) => r !== base);
  const pick = <K extends keyof SourceRecord>(k: K) => base[k] ?? others.find((o) => o[k] !== undefined)?.[k];
  // An index may attach the volume and pages of the journal version to a preprint. Those must not be mixed.
  const preprint = base.type === 'preprint' || base.type === 'posted-content';
  const numbering = preprint ? {} : { volume: pick('volume'), issue: pick('issue'), pages: pick('pages') };
  const merged = {
    ...base,
    ...numbering,
    venue: pick('venue'), abstract: pick('abstract'), year: pick('year'),
    authors: base.authors.length ? base.authors : (others.find((o) => o.authors.length)?.authors ?? []),
    years: [...new Set([base, ...others].flatMap((r) => r.years))],
    altTitles: [...new Set([base, ...others].flatMap((r) => [r.title, ...r.altTitles]))].filter((t) => t && t !== base.title),
    venueAlt: [...new Set([base, ...others].flatMap((r) => [r.venue, ...r.venueAlt]))].filter((v): v is string => Boolean(v) && v !== base.venue),
  } as SourceRecord;
  return { full: { ...res, record: merged, match: compare(parsed, raw, merged) }, evidence, related };
}
