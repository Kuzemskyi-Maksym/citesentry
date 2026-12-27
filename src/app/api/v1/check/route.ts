import { apiError, readRequest, testOverrides } from '@/lib/api';
import { NoReferencesError, runCheck } from '@/lib/pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Public API: the same check as in the UI, one JSON answer. Add ?trace=1 for the event log. */
export async function POST(req: Request) {
  const input = await readRequest(req);
  if ('error' in input) return input.error;
  try {
    const { report, trace } = await runCheck({ ...input.body, signal: req.signal, ...testOverrides() });
    return Response.json(new URL(req.url).searchParams.get('trace') === '1' ? { report, trace } : { report });
  } catch (error) {
    if (error instanceof NoReferencesError) return apiError('no_references', 422);
    console.error('Run failed', error);
    return apiError('internal', 500);
  }
}
