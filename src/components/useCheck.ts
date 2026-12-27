'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DocFormat, RefReport, Report, TraceEvent } from '@/lib/types';

export interface RunState {
  phase: 'idle' | 'running' | 'done' | 'stopped' | 'error';
  error?: string;
  trace: TraceEvent[];
  refs: Map<string, RefReport>;
  report?: Report;
}

const EMPTY: RunState = { phase: 'idle', trace: [], refs: new Map() };

/** Splits a byte stream into Server-Sent Events. */
export async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: string }> {
  const reader = body.pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += value;
    let end: number;
    while ((end = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) yield { event, data };
    }
  }
}

export function useCheck(onDone: (report: Report) => void) {
  const [state, setState] = useState<RunState>(EMPTY);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const start = useCallback(
    async (text: string, format: DocFormat) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      setState({ ...EMPTY, phase: 'running', refs: new Map() });

      // Events come in bursts, so they are applied once per frame.
      let queue: ((s: RunState) => RunState)[] = [];
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        timer = undefined;
        const batch = queue;
        queue = [];
        if (abort.current === controller) setState((s) => batch.reduce((acc, f) => f(acc), s));
      };
      const push = (f: (s: RunState) => RunState) => {
        queue.push(f);
        timer ??= setTimeout(flush, 60);
      };
      const fail = (code: string) => push((s) => ({ ...s, phase: 'error', error: code }));

      try {
        const res = await fetch('/api/check', { method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, format }) });
        if (!res.ok || !res.body) {
          const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
          return fail(body?.error?.code ?? (res.status === 413 ? 'too_large' : 'internal'));
        }
        let finished = false;
        for await (const { event, data } of readSse(res.body)) {
          const value: unknown = JSON.parse(data);
          if (event === 'trace') push((s) => ({ ...s, trace: [...s.trace, value as TraceEvent] }));
          else if (event === 'ref') push((s) => ({ ...s, refs: new Map(s.refs).set((value as RefReport).id, value as RefReport) }));
          else if (event === 'report') {
            finished = true;
            const report = value as Report;
            push((s) => ({ ...s, phase: 'done', report, refs: new Map(report.refs.map((r) => [r.id, r])) }));
            onDone(report);
          } else if (event === 'failure') {
            finished = true;
            fail((value as { code: string }).code);
          }
        }
        if (!finished) fail('network');
      } catch {
        if (controller.signal.aborted) {
          clearTimeout(timer);
          if (abort.current === controller) setState((s) => ({ ...queue.reduce((acc, f) => f(acc), s), phase: 'stopped' }));
        } else fail('network');
      }
    },
    [onDone],
  );

  return {
    state,
    start,
    stop: useCallback(() => abort.current?.abort(), []),
    reset: useCallback(() => {
      const c = abort.current;
      abort.current = null;
      c?.abort();
      setState(EMPTY);
    }, []),
    show: useCallback((report: Report) => setState({ phase: 'done', trace: [], refs: new Map(report.refs.map((r) => [r.id, r])), report }), []),
  };
}
