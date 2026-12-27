/** Request handling shared by the streaming endpoint and the public JSON endpoint. */
import { z } from 'zod';
import { LIMITS } from './config';
import type { RunOptions } from './pipeline';
import { checkRate, clientIp } from './security/ratelimit';
import { fixtureFetch } from './tools/fixtures';

const schema = z.object({
  text: z.string().min(20, 'text is too short').max(LIMITS.maxTextChars, 'text is too long'),
  format: z.enum(['text', 'bib', 'tex']).optional(),
});

export type ApiError = 'rate_limited' | 'too_large' | 'bad_request' | 'no_references' | 'internal';

export const apiError = (code: ApiError, status: number, detail?: string, headers?: HeadersInit) => Response.json({ error: { code, detail } }, { status, headers });

export async function readRequest(req: Request): Promise<{ body: z.infer<typeof schema> } | { error: Response }> {
  const rate = checkRate(clientIp(req.headers));
  if (!rate.ok) return { error: apiError('rate_limited', 429, `Try again in ${rate.retryAfterS} s`, { 'Retry-After': String(rate.retryAfterS) }) };
  // Characters take up to four bytes, and JSON escapes add more.
  if (Number(req.headers.get('content-length') ?? 0) > LIMITS.maxTextChars * 4) return { error: apiError('too_large', 413) };
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return { error: apiError('bad_request', 400, 'The body is not valid JSON') };
  }
  const parsed = schema.safeParse(json);
  return parsed.success ? { body: parsed.data } : { error: apiError('bad_request', 400, z.prettifyError(parsed.error)) };
}

/** End-to-end tests replay recorded API answers. Ignored on Vercel. */
export function testOverrides(): Partial<RunOptions> {
  const file = process.env.CITESENTRY_FIXTURES;
  if (!file || process.env.VERCEL) return {};
  return { fetch: fixtureFetch(file, 'replay'), shared: false, transports: [], retryBaseMs: 1 };
}
