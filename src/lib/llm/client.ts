import { LRUCache } from 'lru-cache';
import { z } from 'zod';
import type { ProviderConfig } from '../config';
import { Budget, CircuitBreaker, RateLimiter, ToolError, errorMessage, withRetry, withTimeout } from '../orchestrator/resilience';
import type { Trace } from '../orchestrator/trace';
import { DATA_RULE, asData } from '../security/injection';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface Completion {
  text: string;
  tokens: number;
  model: string;
}

/** The only thing that talks to a model. Tests replace it with a fake. */
export interface Transport {
  name: string;
  complete(messages: ChatMessage[], signal: AbortSignal): Promise<Completion>;
}

export interface StructuredRequest<T> {
  agent: string;
  taskId?: string;
  refId?: string;
  /** Task description. The data rule is appended automatically. */
  system: string;
  /** Untrusted input. Always passed as JSON data. */
  data: unknown;
  schema: z.ZodType<T>;
  /** Skip this provider if another one is available (used for second opinions). */
  avoid?: string;
  signal?: AbortSignal;
}

export interface StructuredResult<T> {
  data: T;
  model: string;
  provider: string;
}

export function extractJson(text: string): unknown {
  const body = text.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^\s*```(?:json)?|```\s*$/g, '');
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('no JSON object in the answer');
  return JSON.parse(body.slice(start, end + 1));
}

/** Answers for the public demo document only. Text of users is never kept. */
export type AnswerCache = LRUCache<string, StructuredResult<object>>;
export const demoAnswers: AnswerCache = new LRUCache({ max: 200, ttl: 24 * 3_600_000 });

const limiters = new Map<string, RateLimiter>();

export class LlmClient {
  readonly usedModels = new Set<string>();
  private readonly breakers = new Map<string, CircuitBreaker>();

  constructor(
    private readonly transports: Transport[],
    private readonly budget: Budget,
    private readonly trace: Trace,
    private readonly o: { timeoutMs?: number; retryBaseMs?: number; gapMs?: number; answers?: AnswerCache } = {},
  ) {
    for (const t of transports) {
      this.breakers.set(t.name, new CircuitBreaker(t.name, 3, 30_000, (state, name) => {
        trace.emit({ type: 'breaker', agent: 'orchestrator', tool: name, message: state });
      }));
    }
  }

  get enabled() {
    return this.transports.length > 0;
  }

  get calls() {
    return this.budget.calls;
  }

  get tokens() {
    return this.budget.tokens;
  }

  /**
   * One schema-checked answer. Order of defence: retry with backoff → one repair prompt →
   * next provider → throw, so that the calling agent uses its deterministic fallback.
   */
  async structured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    if (!this.enabled) throw new ToolError('No LLM provider configured', 'invalid', false);
    const shape = JSON.stringify(z.toJSONSchema(req.schema));
    const messages: ChatMessage[] = [
      { role: 'system', content: `${req.system}\n\n${DATA_RULE}\n\nAnswer with one JSON object that matches this JSON Schema, without any other text:\n${shape}` },
      { role: 'user', content: asData(req.data) },
    ];
    const key = JSON.stringify([req.avoid, messages]);
    const known = this.o.answers?.get(key);
    if (known) {
      this.usedModels.add(known.model);
      this.trace.emit({ type: 'llm_call', agent: req.agent, taskId: req.taskId, refId: req.refId, tool: known.provider, status: 'ok', durationMs: 0, message: `${known.model} (cache)`, input: req.data, output: known.data });
      return known as StructuredResult<T>;
    }
    const order = [...this.transports].sort((a, b) => Number(a.name === req.avoid) - Number(b.name === req.avoid));
    let last: unknown;
    for (const transport of order) {
      try {
        const result = await this.ask(transport, messages, req);
        this.o.answers?.set(key, result as StructuredResult<object>);
        return result;
      } catch (error) {
        last = error;
        if (error instanceof ToolError && (error.kind === 'budget' || error.kind === 'aborted')) break;
      }
    }
    if (!(last instanceof ToolError && last.kind === 'budget')) this.trace.notice({ code: 'llm_failed', detail: req.agent });
    throw last;
  }

  private async ask<T>(transport: Transport, messages: ChatMessage[], req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const history = [...messages];
    for (let round = 1; ; round++) {
      const answer = await this.call(transport, history, req, round);
      let problem: string;
      try {
        const parsed = req.schema.safeParse(extractJson(answer.text));
        if (parsed.success) return { data: parsed.data, model: answer.model, provider: transport.name };
        problem = z.prettifyError(parsed.error);
      } catch (error) {
        problem = errorMessage(error);
      }
      if (round === 2) throw new ToolError(`Invalid model output: ${problem}`, 'invalid', false);
      history.push(
        { role: 'assistant', content: answer.text.slice(0, 4_000) },
        { role: 'user', content: `The answer is not valid: ${problem}\nReturn the corrected JSON object only.` },
      );
    }
  }

  private async call<T>(transport: Transport, messages: ChatMessage[], req: StructuredRequest<T>, round: number): Promise<Completion> {
    const t0 = Date.now();
    let attempts = 1;
    const event = { type: 'llm_call' as const, agent: req.agent, taskId: req.taskId, refId: req.refId, tool: transport.name, input: round === 1 ? req.data : 'repair prompt' };
    let limiter = limiters.get(transport.name);
    if (!limiter) limiters.set(transport.name, (limiter = new RateLimiter(this.o.gapMs ?? 250, 3)));
    const maxMs = 15_000;
    try {
      const answer = await this.breakers.get(transport.name)!.run(() =>
        withRetry(
          (attempt) => {
            attempts = attempt;
            this.budget.take();
            return limiter.run(() => withTimeout((signal) => transport.complete(messages, signal), this.o.timeoutMs ?? 25_000, req.signal), req.signal).catch((error: unknown) => {
              // A longer pause means a daily quota: this call moves on to the next provider instead of waiting.
              if (error instanceof ToolError && error.retryAfterMs && error.retryAfterMs <= maxMs) limiter.pause(error.retryAfterMs);
              throw error;
            });
          },
          { maxAttempts: 2, rateLimitAttempts: 5, baseMs: this.o.retryBaseMs ?? 800, maxMs, signal: req.signal },
        ),
      );
      this.budget.addTokens(answer.tokens);
      this.usedModels.add(answer.model);
      this.trace.emit({ ...event, status: 'ok', durationMs: Date.now() - t0, attempt: attempts, message: answer.model, output: answer.text });
      return answer;
    } catch (error) {
      this.trace.emit({ ...event, status: 'error', durationMs: Date.now() - t0, attempt: attempts, message: errorMessage(error) });
      throw error;
    }
  }
}

const modelCache = new Map<string, { models: string[]; at: number }>();
/** Models that were overloaded or rate limited a moment ago, with the time when they may be used again. */
const restingUntil = new Map<string, number>();
const rest = (p: ProviderConfig, model: string, ms = 300_000) => restingUntil.set(`${p.name}/${model}`, Date.now() + ms);
const restLeft = (p: ProviderConfig, model: string) => Math.max(0, (restingUntil.get(`${p.name}/${model}`) ?? 0) - Date.now());
/** The first model that is free now, otherwise the one that is free soonest. */
const soonest = (p: ProviderConfig, models: string[]) => models.reduce((best, m) => (restLeft(p, m) < restLeft(p, best) ? m : best));

export async function listModels(p: ProviderConfig, signal?: AbortSignal): Promise<string[]> {
  const res = await fetch(`${p.baseUrl}/models`, { headers: { Authorization: `Bearer ${p.apiKey}` }, signal });
  if (!res.ok) throw new ToolError(`${p.name}: GET /models → HTTP ${res.status}`, 'http', res.status >= 500);
  const body = z.object({ data: z.array(z.object({ id: z.string() })) }).parse(await res.json());
  return body.data.map((m) => m.id.replace(/^models\//, ''));
}

/** Picks the first preferred model that the provider really offers and that did not just time out or answer 5xx. */
async function chooseModel(p: ProviderConfig, signal: AbortSignal): Promise<string> {
  let cached = modelCache.get(p.name);
  if (!cached || Date.now() - cached.at >= 3_600_000) {
    const available = await listModels(p, signal);
    const models = p.models.filter((m) => available.includes(m));
    if (!models.length) throw new ToolError(`${p.name}: none of the configured models is available`, 'invalid', false);
    modelCache.set(p.name, (cached = { models, at: Date.now() }));
  }
  return soonest(p, cached.models);
}

/** Groq and Gemini through their OpenAI-compatible endpoints. */
export function httpTransport(p: ProviderConfig): Transport {
  return {
    name: p.name,
    async complete(messages, signal) {
      let res: Response;
      let model: string | undefined;
      try {
        model = await chooseModel(p, signal);
        const reasoning = /gpt-oss|gemini/.test(model) ? { reasoning_effort: 'low' } : {};
        res = await fetch(`${p.baseUrl}/chat/completions`, {
          method: 'POST',
          signal,
          headers: { Authorization: `Bearer ${p.apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages, temperature: 0, response_format: { type: 'json_object' }, ...reasoning }),
        });
      } catch (error) {
        if (error instanceof ToolError) throw error;
        if (model && signal.reason === 'timeout') rest(p, model);
        throw new ToolError(`${p.name}: ${signal.aborted ? 'timeout' : 'network error'}${model ? ` (${model})` : ''}`, signal.aborted ? 'timeout' : 'network', true);
      }
      if (!res.ok) {
        if (res.status >= 500) rest(p, model);
        const after = Number(res.headers.get('retry-after'));
        if (res.status === 429) {
          // Limits are counted per model, so another model of the provider can usually answer at once.
          rest(p, model, after > 0 ? after * 1_000 : 5_000);
          const models = modelCache.get(p.name)?.models ?? [model];
          const wait = Math.ceil(restLeft(p, soonest(p, models)) / 1_000) * 1_000;
          throw new ToolError(`${p.name}: rate limit (${model})`, 'rate_limit', true, wait || 1);
        }
        // The body may echo the request, so only the status goes to the trace.
        throw new ToolError(`${p.name}: HTTP ${res.status} (${model})`, 'http', res.status >= 500);
      }
      const body = z
        .object({ choices: z.array(z.object({ message: z.object({ content: z.string().nullish() }) })).min(1), usage: z.object({ total_tokens: z.number().nullish() }).nullish() })
        .safeParse(await res.json());
      if (!body.success) throw new ToolError(`${p.name}: unexpected response shape`, 'invalid', false);
      return { text: body.data.choices[0]!.message.content ?? '', tokens: body.data.usage?.total_tokens ?? 0, model };
    },
  };
}
