import { llmProviders } from '@/lib/config';

export const dynamic = 'force-dynamic';

/** Tells the UI which mode the next run will use. Names of providers only, never keys. */
export function GET() {
  return Response.json({ llm: process.env.CITESENTRY_FIXTURES && !process.env.VERCEL ? [] : llmProviders().map((p) => p.name) });
}
