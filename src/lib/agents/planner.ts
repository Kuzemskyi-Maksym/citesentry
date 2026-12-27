/**
 * Planner. Decides which steps each reference needs and returns a task graph as plain data.
 * The rules are deterministic on purpose: a plan has to be repeatable and free of charge.
 */
import type { CitingSentence, PlannedTask, RawRef } from '../types';
import { LIMITS } from '../config';

export interface Plan {
  tasks: PlannedTask[];
  claims: Map<string, CitingSentence[]>;
  notes: string[];
}

export const taskId = (step: string, refId: string) => `${step}:${refId}`;
export const LLM_EXTRACT_BELOW = 0.6;

export function buildPlan(refs: RawRef[], sentences: CitingSentence[], llmEnabled: boolean): Plan {
  const tasks: PlannedTask[] = [];
  const claims = new Map<string, CitingSentence[]>();
  let llmExtract = 0;
  for (const ref of refs) {
    const add = (step: string, agent: string, deps: string[]) => {
      tasks.push({ id: taskId(step, ref.id), agent, refId: ref.id, deps: deps.map((d) => taskId(d, ref.id)) });
    };
    if (llmEnabled && (ref.parsed?.confidence ?? 0) < LLM_EXTRACT_BELOW) llmExtract++;
    add('extract', 'extractor', []);
    add('resolve', 'resolver', ['extract']);
    add('verify', 'verifier', ['resolve']);
    add('integrity', 'integrity', ['resolve']);
    // A sentence that tries to give orders to the model is never sent to it.
    const mine = sentences.filter((s) => s.refIds.includes(ref.id) && !s.suspicious).slice(0, LIMITS.maxClaimsPerRef);
    if (llmEnabled && mine.length) {
      claims.set(ref.id, mine);
      add('claim', 'claim-check', ['resolve']);
    }
  }
  return {
    tasks,
    claims,
    notes: [
      `${refs.length} references, ${tasks.length} tasks`,
      `${llmExtract} references need LLM extraction, ${refs.length - llmExtract} were parsed by rules`,
      llmEnabled ? `${claims.size} references have sentences to check` : 'claim check is off: no LLM provider',
    ],
  };
}
