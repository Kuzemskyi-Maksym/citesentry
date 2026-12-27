import { afterEach, expect, it, vi } from 'vitest';
import { llmProviders } from '@/lib/config';
import { httpTransport } from '@/lib/llm/client';

afterEach(() => vi.unstubAllGlobals());
const [groq] = llmProviders({ GROQ_API_KEY: 'k', GROQ_MODELS: 'gone-model, openai/gpt-oss-120b' });
const signal = new AbortController().signal;

it('needs a key', () => expect(llmProviders({ GROQ_API_KEY: ' ' })).toEqual([]));

it('takes the first configured model that the provider offers', async () => {
  const bodies: { model: string }[] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'openai/gpt-oss-120b' }] });
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ choices: [{ message: { content: '{}' } }], usage: { total_tokens: 7 } });
  });
  const out = await httpTransport(groq!).complete([{ role: 'user', content: 'hi' }], signal);
  expect(out).toEqual({ text: '{}', tokens: 7, model: 'openai/gpt-oss-120b' });
  expect(bodies[0]!.model).toBe('openai/gpt-oss-120b');
});

it('goes to the next model at once when one model is rate limited, and waits when all are', async () => {
  const [p] = llmProviders({ GROQ_API_KEY: 'k', GROQ_MODELS: 'openai/gpt-oss-120b, spare' });
  vi.resetModules();
  const fresh = await import('@/lib/llm/client');
  const limited = new Set(['openai/gpt-oss-120b']);
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'openai/gpt-oss-120b' }, { id: 'spare' }] });
    return limited.has(JSON.parse(String(init?.body)).model) ? new Response('', { status: 429, headers: { 'retry-after': '7' } }) : Response.json({ choices: [{ message: { content: '{}' } }] });
  });
  const t = fresh.httpTransport(p!);
  await expect(t.complete([], signal)).rejects.toMatchObject({ kind: 'rate_limit', retryAfterMs: 1 });
  expect((await t.complete([], signal)).model).toBe('spare');
  limited.add('spare');
  await expect(t.complete([], signal)).rejects.toMatchObject({ kind: 'rate_limit', retryAfterMs: 7000 });
});

it('goes to the next model after an overload', async () => {
  const [gemini] = llmProviders({ GEMINI_API_KEY: 'k', GEMINI_MODELS: 'busy, calm' });
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'models/busy' }, { id: 'models/calm' }] });
    return JSON.parse(String(init?.body)).model === 'busy' ? new Response('', { status: 503 }) : Response.json({ choices: [{ message: { content: '{}' } }] });
  });
  const t = httpTransport(gemini!);
  await expect(t.complete([], signal)).rejects.toMatchObject({ kind: 'http', retryable: true });
  expect((await t.complete([], signal)).model).toBe('calm');
});

it('maps a rate limit to a retryable error with the pause from the server', async () => {
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('/models') ? Response.json({ data: [{ id: 'openai/gpt-oss-120b' }] }) : new Response('', { status: 429, headers: { 'retry-after': '3' } })));
  await expect(httpTransport(groq!).complete([], signal)).rejects.toMatchObject({ kind: 'rate_limit', retryable: true, retryAfterMs: 3000 });
});
