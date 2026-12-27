import { LRUCache } from 'lru-cache';
import { CircuitBreaker, RateLimiter, ToolError, errorMessage, withRetry, withTimeout } from '../orchestrator/resilience';
import type { Trace } from '../orchestrator/trace';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

/** Shared between runs on one server instance. Holds public API answers only, never user text. */
const sharedCache = new LRUCache<string, { status: number; body: string }>({
  max: 2_000,
  maxSize: 60_000_000,
  sizeCalculation: (v) => v.body.length + 1,
  ttl: 6 * 3_600_000,
});

/** Limits are per IP on the API side, so limiters are shared between runs as well. */
const sharedLimiters: Record<string, RateLimiter> = {};
const POLICY: Record<string, { gapMs: number; concurrency: number }> = {
  crossref: { gapMs: 220, concurrency: 1 },
  openalex: { gapMs: 110, concurrency: 4 },
  arxiv: { gapMs: 3_000, concurrency: 1 },
  datacite: { gapMs: 200, concurrency: 2 },
  semanticscholar: { gapMs: 1_100, concurrency: 1 },
};

export interface HttpOptions {
  fetch?: FetchLike;
  trace: Trace;
  signal?: AbortSignal;
  mailto?: string;
  /** Tests pass false to stay isolated and fast. */
  shared?: boolean;
  timeoutMs?: number;
  retryBaseMs?: number;
}

export interface CallMeta {
  agent: string;
  taskId?: string;
  refId?: string;
  tool: string;
  /** Minimum gap for this call if it differs from the provider default. */
  gapMs?: number;
}

export class HttpClient {
  apiCalls = 0;
  cacheHits = 0;
  private readonly inflight = new Map<string, Promise<{ status: number; body: string }>>();
  private readonly breakers = new Map<string, CircuitBreaker>();
  private readonly limiters: Record<string, RateLimiter>;
  private readonly cache: LRUCache<string, { status: number; body: string }>;
  private readonly fetchImpl: FetchLike;

  constructor(private readonly o: HttpOptions) {
    const shared = o.shared ?? true;
    this.limiters = shared ? sharedLimiters : {};
    this.cache = shared ? sharedCache : new LRUCache({ max: 500 });
    this.fetchImpl = o.fetch ?? ((url, init) => fetch(url, init));
  }

  breaker(provider: string): CircuitBreaker {
    let b = this.breakers.get(provider);
    if (!b) {
      b = new CircuitBreaker(provider, 4, 20_000, (state, name) => {
        this.o.trace.emit({ type: 'breaker', agent: 'orchestrator', tool: name, message: state });
        if (state === 'open') this.o.trace.notice({ code: 'source_down', detail: name });
      });
      this.breakers.set(provider, b);
    }
    return b;
  }

  private limiter(provider: string): RateLimiter {
    const p = POLICY[provider] ?? { gapMs: 0, concurrency: 4 };
    return (this.limiters[provider] ??= new RateLimiter(this.o.shared === false ? 0 : p.gapMs, p.concurrency));
  }

  /** GET with cache, in-flight de-duplication, rate limit, timeout, retry and circuit breaker. 404 → null. */
  async get(provider: string, url: string, meta: CallMeta): Promise<string | null> {
    const t0 = Date.now();
    const base = { type: 'tool_call' as const, agent: meta.agent, taskId: meta.taskId, refId: meta.refId, tool: meta.tool, input: publicUrl(url) };
    const known = this.cache.get(url);
    const pending = known ? undefined : this.inflight.get(url);
    if (known || pending) {
      this.cacheHits++;
      const hit = known ?? (await pending!);
      this.o.trace.emit({ ...base, status: 'ok', durationMs: Date.now() - t0, message: 'cache' });
      return hit.status === 404 ? null : hit.body;
    }

    let attempts = 1;
    const job = this.breaker(provider).run(() =>
      withRetry(
        (attempt) => {
          attempts = attempt;
          return this.limiter(provider).run(() => withTimeout((signal) => this.once(provider, url, signal), this.o.timeoutMs ?? 12_000, this.o.signal), this.o.signal, this.o.shared === false ? 0 : meta.gapMs);
        },
        { maxAttempts: 3, baseMs: this.o.retryBaseMs ?? 500, signal: this.o.signal },
      ),
    );
    this.inflight.set(url, job);
    try {
      const res = await job;
      this.cache.set(url, res);
      this.o.trace.emit({ ...base, status: 'ok', durationMs: Date.now() - t0, attempt: attempts, message: `HTTP ${res.status}` });
      return res.status === 404 ? null : res.body;
    } catch (error) {
      this.o.trace.emit({ ...base, status: 'error', durationMs: Date.now() - t0, attempt: attempts, message: errorMessage(error) });
      throw error;
    } finally {
      this.inflight.delete(url);
    }
  }

  private async once(provider: string, url: string, signal: AbortSignal) {
    this.apiCalls++;
    const contact = provider === 'crossref' && this.o.mailto ? `; mailto:${this.o.mailto}` : '';
    let res: Response;
    try {
      res = await this.fetchImpl(url, { signal, headers: { 'User-Agent': `CiteSentry/1.0 (reference checker${contact})`, Accept: provider === 'arxiv' ? 'application/atom+xml' : 'application/json' } });
    } catch (error) {
      if (signal.aborted) throw new ToolError('Request aborted', 'timeout', true);
      throw new ToolError(`Network error: ${errorMessage(error)}`, 'network', true);
    }
    if (res.ok || res.status === 404) return { status: res.status, body: await res.text() };
    if (res.status === 429 || res.status === 503) {
      const after = Number(res.headers.get('retry-after'));
      const quotaGone = provider === 'openalex' && res.headers.get('x-ratelimit-remaining') === '0';
      if (quotaGone) this.breaker(provider).trip();
      throw new ToolError(`HTTP ${res.status}${quotaGone ? ' (daily quota used up)' : ''}`, 'rate_limit', !quotaGone, after > 0 ? after * 1_000 : undefined);
    }
    throw new ToolError(`HTTP ${res.status}`, 'http', res.status >= 500);
  }
}

/** Links in the report must work for everyone and must not leak keys or contact data. */
export function publicUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.delete('mailto');
  u.searchParams.delete('api_key');
  return u.toString();
}
