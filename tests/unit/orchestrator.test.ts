import { describe, expect, it, vi } from 'vitest';
import { runDag, validateDag, type Task } from '@/lib/orchestrator/dag';
import { Budget, CircuitBreaker, RateLimiter, ToolError, withRetry, withTimeout } from '@/lib/orchestrator/resilience';
import { Trace } from '@/lib/orchestrator/trace';

const flaky = () => new ToolError('HTTP 503', 'http', true);
const task = (id: string, deps: string[], run: Task['run'], over: Partial<Task> = {}): Task => ({ id, agent: 'test', deps, run, ...over });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('DAG', () => {
  it('rejects cycles, unknown dependencies and duplicates', () => {
    expect(() => validateDag([{ id: 'a', deps: ['b'] }, { id: 'b', deps: ['a'] }])).toThrow(/cycle/);
    expect(() => validateDag([{ id: 'a', deps: ['x'] }])).toThrow(/unknown/);
    expect(() => validateDag([{ id: 'a', deps: [] }, { id: 'a', deps: [] }])).toThrow(/Duplicate/);
  });
  it('respects dependencies and the concurrency limit', async () => {
    const log: string[] = [];
    let active = 0;
    let peak = 0;
    const work = (id: string) => async () => {
      peak = Math.max(peak, ++active);
      await wait(5);
      active--;
      log.push(id);
    };
    const tasks = ['1', '2', '3', '4'].flatMap((n) => [task(`b${n}`, [`a${n}`], work(`b${n}`)), task(`a${n}`, [], work(`a${n}`))]);
    await runDag(tasks, { concurrency: 2, trace: new Trace() });
    expect(peak).toBe(2);
    for (const n of ['1', '2', '3', '4']) expect(log.indexOf(`a${n}`)).toBeLessThan(log.indexOf(`b${n}`));
  });
  it('retries, then uses the fallback; skips dependants of a failed task; keeps other branches alive', async () => {
    const trace = new Trace();
    const run = vi.fn(async () => {
      throw flaky();
    });
    const { states, results } = await runDag(
      [
        task('fallback', [], run, { maxAttempts: 2, fallback: () => 'plan B' }),
        task('after-fallback', ['fallback'], async () => 1),
        task('broken', [], async () => { throw new Error('bug'); }),
        task('after-broken', ['broken'], async () => 1),
      ],
      { concurrency: 4, trace },
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(results.get('fallback')).toBe('plan B');
    expect(Object.fromEntries(states)).toEqual({ fallback: 'done', 'after-fallback': 'done', broken: 'failed', 'after-broken': 'skipped' });
    expect(trace.events.map((e) => e.type)).toContain('task_retry');
  });
  it('stops a task that takes too long', async () => {
    const { states } = await runDag([task('slow', [], () => wait(5_000), { timeoutMs: 20 })], { concurrency: 1, trace: new Trace() });
    expect(states.get('slow')).toBe('failed');
  });
});

describe('retry and timeout', () => {
  it('backs off exponentially with jitter', async () => {
    const delays: number[] = [];
    await expect(withRetry(async () => { throw flaky(); }, { maxAttempts: 4, baseMs: 4, random: () => 1, onRetry: (_, d) => delays.push(d) })).rejects.toThrow('503');
    expect(delays).toEqual([6, 10, 18]);
  });
  it('does not retry permanent errors', async () => {
    const fn = vi.fn(async () => { throw new ToolError('HTTP 400', 'http', false); });
    await expect(withRetry(fn, { maxAttempts: 5 })).rejects.toThrow('400');
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('gives up when the server asks for a longer pause than we can afford', async () => {
    const fn = vi.fn(async () => { throw new ToolError('429', 'rate_limit', true, 60_000); });
    await expect(withRetry(fn, { maxAttempts: 5, maxMs: 1_000 })).rejects.toThrow('429');
    expect(fn).toHaveBeenCalledTimes(1);
  });
  it('aborts the signal on timeout', async () => {
    let aborted = false;
    await expect(withTimeout((s) => new Promise((_, reject) => s.addEventListener('abort', () => { aborted = true; reject(new Error('x')); })), 10)).rejects.toMatchObject({ kind: 'timeout', retryable: true });
    expect(aborted).toBe(true);
  });
});

describe('circuit breaker', () => {
  it('opens, blocks, probes and closes', async () => {
    let now = 0;
    const states: string[] = [];
    const b = new CircuitBreaker('api', 2, 100, (s) => states.push(s), () => now);
    const fail = () => b.run(async () => { throw flaky(); });
    await expect(fail()).rejects.toThrow('503');
    await expect(fail()).rejects.toThrow('503');
    const fn = vi.fn(async () => 'ok');
    await expect(b.run(fn)).rejects.toMatchObject({ kind: 'circuit_open' });
    expect(fn).not.toHaveBeenCalled();
    now = 150;
    await expect(b.run(fn)).resolves.toBe('ok');
    expect(states).toEqual(['open', 'half_open', 'closed']);
  });
  it('is not affected by client errors', async () => {
    const b = new CircuitBreaker('api', 1);
    await expect(b.run(async () => { throw new ToolError('HTTP 400', 'http', false); })).rejects.toThrow();
    expect(b.state).toBe('closed');
  });
});

describe('budget and rate limiter', () => {
  it('refuses calls over the limit and reports once', () => {
    const report = vi.fn();
    const b = new Budget(2, 1_000, report);
    b.take();
    b.take();
    expect(() => b.take()).toThrow(/budget/);
    expect(() => b.take()).toThrow(/budget/);
    expect(report).toHaveBeenCalledTimes(1);
  });
  it('counts tokens', () => {
    const b = new Budget(100, 50);
    b.take();
    b.addTokens(60);
    expect(() => b.take()).toThrow(/budget/);
  });
  it('spaces out requests', async () => {
    const limiter = new RateLimiter(20, 1);
    const at: number[] = [];
    await Promise.all([1, 2, 3].map(() => limiter.run(async () => at.push(performance.now()))));
    expect(at[2]! - at[0]!).toBeGreaterThan(30);
  });
});
