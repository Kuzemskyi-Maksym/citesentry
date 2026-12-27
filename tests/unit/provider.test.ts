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

it('maps a rate limit to a retryable error with the pause from the server', async () => {
  vi.stubGlobal('fetch', async (url: string) => (url.endsWith('/models') ? Response.json({ data: [{ id: 'openai/gpt-oss-120b' }] }) : new Response('', { status: 429, headers: { 'retry-after': '3' } })));
  await expect(httpTransport(groq!).complete([], signal)).rejects.toMatchObject({ kind: 'rate_limit', retryable: true, retryAfterMs: 3000 });
});
