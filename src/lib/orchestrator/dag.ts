import pLimit from 'p-limit';
import { errorMessage, withRetry, withTimeout } from './resilience';
import type { Trace } from './trace';

export interface Task {
  id: string;
  agent: string;
  refId?: string;
  deps: string[];
  run: (signal: AbortSignal, attempt: number) => Promise<unknown>;
  timeoutMs?: number;
  maxAttempts?: number;
  /** Result used when every attempt failed. Without it the task fails and its dependants are skipped. */
  fallback?: (error: unknown) => unknown;
  /** Short output for the trace. */
  summarize?: (result: unknown) => unknown;
}

export type TaskState = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

export interface DagResult {
  states: Map<string, TaskState>;
  results: Map<string, unknown>;
}

/** Kahn's algorithm. Throws on unknown dependencies, duplicates and cycles. */
export function validateDag(tasks: Pick<Task, 'id' | 'deps'>[]): string[] {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  if (byId.size !== tasks.length) throw new Error('Duplicate task id');
  const indegree = new Map(tasks.map((t) => [t.id, t.deps.length]));
  const children = new Map<string, string[]>();
  for (const t of tasks) {
    for (const d of t.deps) {
      if (!byId.has(d)) throw new Error(`Task ${t.id} depends on unknown task ${d}`);
      children.set(d, [...(children.get(d) ?? []), t.id]);
    }
  }
  const order = tasks.filter((t) => !t.deps.length).map((t) => t.id);
  for (let i = 0; i < order.length; i++) {
    for (const c of children.get(order[i]!) ?? []) {
      const left = indegree.get(c)! - 1;
      indegree.set(c, left);
      if (left === 0) order.push(c);
    }
  }
  if (order.length !== tasks.length) throw new Error('Task graph has a cycle');
  return order;
}

/** Executes a task graph with bounded concurrency, per-task retry, timeout and fallback. */
export async function runDag(tasks: Task[], opts: { concurrency: number; trace: Trace; signal?: AbortSignal }): Promise<DagResult> {
  validateDag(tasks);
  const { trace, signal } = opts;
  const limit = pLimit(opts.concurrency);
  const states = new Map<string, TaskState>(tasks.map((t) => [t.id, 'pending']));
  const results = new Map<string, unknown>();
  const started = new Map<string, Promise<void>>();
  const byId = new Map(tasks.map((t) => [t.id, t]));

  const execute = async (task: Task) => {
    const base = { agent: task.agent, taskId: task.id, refId: task.refId };
    const blocked = task.deps.find((d) => states.get(d) !== 'done');
    if (blocked) {
      states.set(task.id, 'skipped');
      trace.emit({ ...base, type: 'task_skip', status: 'skipped', message: `dependency ${blocked} did not finish` });
      return;
    }
    states.set(task.id, 'running');
    const t0 = Date.now();
    let attempts = 1;
    trace.emit({ ...base, type: 'task_start' });
    try {
      const value = await withRetry(
        (attempt) => {
          attempts = attempt;
          return withTimeout((s) => task.run(s, attempt), task.timeoutMs ?? 60_000, signal);
        },
        {
          maxAttempts: task.maxAttempts ?? 1,
          signal,
          onRetry: (attempt, delay, error) =>
            trace.emit({ ...base, type: 'task_retry', attempt, message: `${errorMessage(error)}; next attempt in ${delay} ms` }),
        },
      );
      results.set(task.id, value);
      states.set(task.id, 'done');
      trace.emit({ ...base, type: 'task_end', status: 'ok', durationMs: Date.now() - t0, attempt: attempts, output: task.summarize?.(value) });
    } catch (error) {
      const message = errorMessage(error);
      if (!task.fallback) {
        states.set(task.id, 'failed');
        trace.emit({ ...base, type: 'task_end', status: 'error', durationMs: Date.now() - t0, attempt: attempts, message });
        return;
      }
      const value = task.fallback(error);
      results.set(task.id, value);
      states.set(task.id, 'done');
      trace.emit({ ...base, type: 'task_end', status: 'fallback', durationMs: Date.now() - t0, attempt: attempts, message, output: task.summarize?.(value) });
    }
  };

  const schedule = (task: Task): Promise<void> => {
    let p = started.get(task.id);
    if (!p) {
      p = Promise.all(task.deps.map((d) => schedule(byId.get(d)!))).then(() => limit(() => execute(task)));
      started.set(task.id, p);
    }
    return p;
  };
  await Promise.all(tasks.map(schedule));
  return { states, results };
}
