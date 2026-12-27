/** Retry, timeout, circuit breaker, rate limiter and budget. No knowledge of agents or APIs. */

export class ToolError extends Error {
  constructor(
    message: string,
    readonly kind: 'timeout' | 'network' | 'http' | 'rate_limit' | 'circuit_open' | 'invalid' | 'aborted' | 'budget',
    readonly retryable: boolean,
    readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

export const isRetryable = (e: unknown) => e instanceof ToolError && e.retryable;
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new ToolError('Run aborted', 'aborted', false));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
  });
}

/** Runs `fn` with a signal that fires on timeout or when the parent signal fires. */
export async function withTimeout<T>(fn: (signal: AbortSignal) => Promise<T>, ms: number, parent?: AbortSignal): Promise<T> {
  if (parent?.aborted) throw new ToolError('Run aborted', 'aborted', false);
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new ToolError(`Timed out after ${ms} ms`, 'timeout', true));
      controller.abort('timeout');
    }, ms);
    onAbort = () => {
      reject(new ToolError('Run aborted', 'aborted', false));
      controller.abort();
    };
    parent?.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([fn(controller.signal), guard]);
  } finally {
    clearTimeout(timer);
    if (onAbort) parent?.removeEventListener('abort', onAbort);
  }
}

export interface RetryOptions {
  maxAttempts: number;
  /** Attempts for a rate limit. The provider is healthy then and says how long to wait. Default: maxAttempts. */
  rateLimitAttempts?: number;
  baseMs?: number;
  maxMs?: number;
  signal?: AbortSignal;
  random?: () => number;
  onRetry?: (attempt: number, delayMs: number, error: unknown) => void;
}

/** Exponential backoff with full jitter. A server-sent Retry-After wins over the computed delay. */
export async function withRetry<T>(fn: (attempt: number) => Promise<T>, o: RetryOptions): Promise<T> {
  const { baseMs = 400, maxMs = 8_000, random = Math.random } = o;
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn(attempt);
    } catch (error) {
      const limited = error instanceof ToolError && error.kind === 'rate_limit';
      if (attempt >= (limited ? (o.rateLimitAttempts ?? o.maxAttempts) : o.maxAttempts) || !isRetryable(error)) throw error;
      const hinted = (error as ToolError).retryAfterMs;
      // Waiting longer than maxMs would block the run, so let the caller fall back instead.
      if (hinted !== undefined && hinted > maxMs) throw error;
      const delay = hinted ?? Math.round(baseMs / 2 + random() * Math.min(maxMs, baseMs * 2 ** (attempt - 1)));
      o.onRetry?.(attempt, delay, error);
      await sleep(delay, o.signal);
    }
  }
}

export type BreakerState = 'closed' | 'open' | 'half_open';

/** Opens after `threshold` failures in a row, lets one probe through after `cooldownMs`. */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;
  private current: BreakerState = 'closed';

  constructor(
    readonly name: string,
    private readonly threshold = 4,
    private readonly cooldownMs = 20_000,
    private readonly onChange?: (state: BreakerState, name: string) => void,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): BreakerState {
    return this.current;
  }

  private is(state: BreakerState) {
    return this.current === state;
  }

  private set(state: BreakerState) {
    if (state === this.current) return;
    this.current = state;
    this.onChange?.(state, this.name);
  }

  /** Opens at once, e.g. when a daily quota is used up. */
  trip() {
    this.openedAt = this.now();
    this.set('open');
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.is('open')) {
      if (this.now() - this.openedAt < this.cooldownMs) throw new ToolError(`${this.name}: circuit open`, 'circuit_open', false);
      this.set('half_open');
    } else if (this.is('half_open')) {
      throw new ToolError(`${this.name}: circuit half-open, probe running`, 'circuit_open', false);
    }
    try {
      const value = await fn();
      this.failures = 0;
      this.set('closed');
      return value;
    } catch (error) {
      // "Not found" or a bad request says nothing bad about the provider's health.
      const unhealthy = !(error instanceof ToolError) || ['timeout', 'network', 'rate_limit'].includes(error.kind) || (error.kind === 'http' && error.retryable);
      if (unhealthy) {
        this.failures++;
        if (this.is('half_open') || this.failures >= this.threshold) this.trip();
      } else if (this.is('half_open')) this.set('closed');
      throw error;
    }
  }
}

/** One request at a time per slot, with a minimum gap between starts. */
export class RateLimiter {
  private active = 0;
  private nextStart = 0;
  private queue: (() => void)[] = [];

  constructor(
    private minGapMs: number,
    private concurrency = 1,
  ) {}

  /** Follows limits announced by the server in response headers. */
  adapt(minGapMs: number, concurrency: number) {
    this.minGapMs = minGapMs;
    this.concurrency = Math.max(1, concurrency);
  }

  /** Holds back all later starts, so that one 429 does not cost every waiting call an attempt. */
  pause(ms: number) {
    this.nextStart = Math.max(this.nextStart, Date.now() + ms);
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal, gapMs = this.minGapMs): Promise<T> {
    while (this.active >= this.concurrency) await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
    try {
      const wait = this.nextStart - Date.now();
      this.nextStart = Math.max(Date.now(), this.nextStart) + gapMs;
      if (wait > 0) await sleep(wait, signal);
      if (signal?.aborted) throw new ToolError('Run aborted', 'aborted', false);
      return await fn();
    } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

/** Caps LLM spending of one run. Agents ask before each call and fall back when refused. */
export class Budget {
  calls = 0;
  tokens = 0;
  private reported = false;

  constructor(
    readonly maxCalls: number,
    readonly maxTokens: number,
    private readonly onExhausted?: () => void,
  ) {}

  get exhausted() {
    return this.calls >= this.maxCalls || this.tokens >= this.maxTokens;
  }

  take() {
    if (this.exhausted) {
      if (!this.reported) {
        this.reported = true;
        this.onExhausted?.();
      }
      throw new ToolError('LLM budget exhausted', 'budget', false);
    }
    this.calls++;
  }

  addTokens(n: number) {
    this.tokens += n;
  }
}
