import { LRUCache } from 'lru-cache';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { locateQuote, checkClaim } from '@/lib/agents/claimcheck';
import { LlmClient, type AnswerCache } from '@/lib/llm/client';
import { Budget, ToolError } from '@/lib/orchestrator/resilience';
import { Trace } from '@/lib/orchestrator/trace';
import { fakeLlm, record } from '../helpers';

const schema = z.object({ answer: z.number() });
const client = (transports: ReturnType<typeof fakeLlm>[], budget = new Budget(10, 10_000)) => new LlmClient(transports, budget, new Trace(), { retryBaseMs: 1, gapMs: 0 });
const ask = (llm: LlmClient) => llm.structured({ agent: 'test', system: 'Count.', data: { x: 1 }, schema });

describe('structured output', () => {
  it('accepts fenced JSON', async () => {
    expect((await ask(client([fakeLlm(() => '```json\n{"answer": 4}\n```')]))).data).toEqual({ answer: 4 });
  });
  it('sends one repair prompt with the schema problem', async () => {
    const model = fakeLlm((_, n) => (n === 1 ? '{"answer": "four"}' : '{"answer": 4}'));
    expect((await ask(client([model]))).data).toEqual({ answer: 4 });
    expect(model.seen[1]!.at(-1)!.content).toMatch(/not valid[\s\S]*number/);
  });
  it('falls over to the second provider', async () => {
    const a = fakeLlm(() => new ToolError('HTTP 500', 'http', false), 'a');
    const res = await ask(client([a, fakeLlm(() => '{"answer": 1}', 'b')]));
    expect(res.provider).toBe('b');
  });
  it('throws after a failed repair, so that the agent can fall back', async () => {
    await expect(ask(client([fakeLlm(() => 'no idea')]))).rejects.toThrow(/Invalid model output/);
  });
  it('waits out a rate limit instead of failing after the usual two attempts', async () => {
    const model = fakeLlm((_, n) => (n <= 3 ? new ToolError('429', 'rate_limit', true, 5) : '{"answer": 4}'));
    expect((await ask(client([model]))).data).toEqual({ answer: 4 });
    expect(model.seen).toHaveLength(4);
    const broken = fakeLlm(() => new ToolError('HTTP 503', 'http', true));
    await expect(ask(client([broken]))).rejects.toThrow('503');
    expect(broken.seen).toHaveLength(2);
  });
  it('repeats an answer from the cache only when a cache is given, and marks it in the trace', async () => {
    const model = fakeLlm(() => '{"answer": 4}');
    const answers: AnswerCache = new LRUCache({ max: 5 });
    const trace = new Trace();
    const cached = () => new LlmClient([model], new Budget(10, 10_000), trace, { gapMs: 0, answers });
    await ask(cached());
    expect((await ask(cached())).data).toEqual({ answer: 4 });
    expect(model.seen).toHaveLength(1);
    expect(trace.events.at(-1)!.message).toContain('(cache)');
    await ask(client([model]));
    expect(model.seen).toHaveLength(2);
  });
  it('stops at the budget', async () => {
    const llm = client([fakeLlm(() => '{"answer": 1}')], new Budget(1, 10_000));
    await ask(llm);
    await expect(ask(llm)).rejects.toMatchObject({ kind: 'budget' });
  });
});

const abstract = 'Deeper neural networks are more difficult to train. We present a “residual learning” framework to ease the training of networks that are substantially deeper than those used previously.';

describe('evidence quote', () => {
  it('returns the exact characters of the abstract', () => {
    const q = locateQuote('we present a "residual   learning" framework', abstract)!;
    expect(q).toBe('We present a “residual learning” framework');
    expect(abstract.includes(q)).toBe(true);
  });
  it.each(['Networks are easy to train', 'We present', ''])('rejects "%s"', (q) => expect(locateQuote(q, abstract)).toBeUndefined());

  const sentence = { text: 'Residual networks are easier to train [1].', refIds: ['r1'], suspicious: false };
  const verdict = (v: object) => checkClaim(sentence, record({ abstract }), client([fakeLlm(() => JSON.stringify(v))]), { refId: 'r1' });

  it('keeps a supported verdict only with a real quote', async () => {
    const good = await verdict({ verdict: 'supports', quote: 'residual learning” framework to ease the training of networks', rationale: 'ok' });
    expect(good.verdict).toBe('supports');
    expect(abstract).toContain(good.quote);
    const invented = await verdict({ verdict: 'supports', quote: 'Residual networks are always the best choice', rationale: 'ok' });
    expect(invented).toMatchObject({ verdict: 'insufficient' });
    expect(invented.quote).toBeUndefined();
  });
  it('cuts a long quote but keeps it exact', async () => {
    const long = `${abstract} ${'Every further word is part of the same abstract. '.repeat(20)}`.trim();
    const res = await checkClaim(sentence, record({ abstract: long }), client([fakeLlm(() => JSON.stringify({ verdict: 'supports', quote: long, rationale: 'ok' }))]), { refId: 'r1' });
    expect(res.verdict).toBe('supports');
    expect(res.quote).toHaveLength(700);
    expect(long).toContain(res.quote);
  });
  it('does not call the model without an abstract', async () => {
    const model = fakeLlm(() => '{}');
    const res = await checkClaim(sentence, record(), client([model]), { refId: 'r1' });
    expect(res.verdict).toBe('insufficient');
    expect(model.seen).toHaveLength(0);
  });
});
