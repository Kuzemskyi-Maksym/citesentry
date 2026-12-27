import { apiError, readRequest, testOverrides } from '@/lib/api';
import { NoReferencesError, runCheck } from '@/lib/pipeline';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** Runs a check and streams it as Server-Sent Events: trace, ref, report, failure. */
export async function POST(req: Request) {
  const input = await readRequest(req);
  if ('error' in input) return input.error;

  const encoder = new TextEncoder();
  const abort = new AbortController();
  req.signal.addEventListener('abort', () => abort.abort(), { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const write = (chunk: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          open = false;
          abort.abort();
        }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      const heartbeat = setInterval(() => write(': keep-alive\n\n'), 10_000);
      try {
        const { report } = await runCheck({ ...input.body, signal: abort.signal, onEvent: (e) => send('trace', e), onRef: (r) => send('ref', r), ...testOverrides() });
        send('report', report);
      } catch (error) {
        if (error instanceof NoReferencesError) send('failure', { code: 'no_references' });
        else {
          console.error('Run failed', error);
          send('failure', { code: 'internal' });
        }
      } finally {
        clearInterval(heartbeat);
        if (open) controller.close();
        open = false;
      }
    },
    cancel() {
      abort.abort();
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}

export const GET = () => apiError('bad_request', 405, 'Use POST with {"text": "..."}');
