'use client';
import { useMemo } from 'react';
import type { Dict } from '@/lib/i18n';
import type { RefReport, TraceEvent } from '@/lib/types';
import type { RunState } from './useCheck';

const STEPS = ['extract', 'resolve', 'verify', 'integrity', 'claim'] as const;
type CellState = keyof Dict['stepState'];

/** The live task graph: one row per reference, one cell per planned step. */
export function TaskGraph({ t, trace, refs, phase, onStop }: { t: Dict; trace: TraceEvent[]; refs: Map<string, RefReport>; phase: RunState['phase']; onStop: () => void }) {
  const { rows, cells, last, hasClaims } = useMemo(() => {
    const cells = new Map<string, CellState>();
    const ids = new Set<string>();
    for (const e of trace) {
      if (!e.taskId || !e.refId || e.taskId.startsWith('recheck')) continue;
      ids.add(e.refId);
      if (e.type === 'task_start') cells.set(e.taskId, 'run');
      else if (e.type === 'task_end') cells.set(e.taskId, e.status === 'fallback' ? 'fallback' : e.status === 'error' ? 'error' : 'ok');
      else if (e.type === 'task_skip') cells.set(e.taskId, 'skipped');
    }
    const last = [...trace].reverse().filter((e) => ['tool_call', 'llm_call', 'decision', 'ref_result', 'plan'].includes(e.type)).slice(0, 7);
    return { rows: [...ids].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), cells, last, hasClaims: [...cells.keys()].some((k) => k.startsWith('claim:')) };
  }, [trace]);
  const steps = STEPS.filter((s) => s !== 'claim' || hasClaims);
  const running = phase === 'running';

  return (
    <section className="border-b border-rule bg-sheet" data-testid="graph">
      <div className="wrap grid gap-8 py-8 lg:grid-cols-[1fr_1fr]">
        <div>
          <div className="mb-4 flex min-h-11 flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold" aria-live="polite">{running ? t.running : phase === 'stopped' ? t.stopped : t.finished}</h2>
            {running && <button type="button" className="btn btn-line" onClick={onStop}>{t.stop}</button>}
          </div>
          <div className="grid items-center gap-x-2 gap-y-1.5 text-[13px]" style={{ gridTemplateColumns: `3.2em repeat(${steps.length}, minmax(0, 1fr)) 6.6em` }}>
            <span />
            {steps.map((s) => <span key={s} className="truncate text-soft" title={t.steps[s]}>{t.steps[s]}</span>)}
            <span />
            {rows.map((id) => {
              const r = refs.get(id);
              return (
                <div key={id} className="contents">
                  <span className="truncate font-mono text-soft">[{r?.label ?? id.slice(1)}]</span>
                  {steps.map((s) => {
                    const state: CellState = cells.get(`${s}:${id}`) ?? (running && s !== 'claim' ? 'wait' : 'none');
                    return <span key={s} className={`cell cell-${state}`} role="img" aria-label={`${t.steps[s]}: ${t.stepState[state]}`} title={`${t.steps[s]}: ${t.stepState[state]}`} />;
                  })}
                  <span className={`truncate font-semibold ${r ? `st-${r.status}` : ''}`}>{r ? t.status[r.status] : ''}</span>
                </div>
              );
            })}
          </div>
          <p className="mt-3 text-sm text-soft">{t.graphHint}</p>
        </div>
        <ol className="flex flex-col gap-3 text-sm lg:pt-[3.75rem]">
          {last.map((e) => (
            <li key={e.seq} className="grid grid-cols-[4.2em_1fr] gap-3">
              <span className="text-right font-mono text-soft">{(e.t / 1000).toFixed(1)} s</span>
              <span className="line-clamp-2 break-words">
                <b>{e.agent}</b> {e.tool && <span className="font-mono text-[13px]">{e.tool}</span>} {e.message}
                {typeof e.input === 'string' && <span className="text-soft"> {e.input}</span>}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
