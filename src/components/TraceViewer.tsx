'use client';
import { useMemo, useState } from 'react';
import type { Dict } from '@/lib/i18n';
import type { RefReport, TraceEvent } from '@/lib/types';

const PAGE = 60;
const BAR: Partial<Record<TraceEvent['type'], string>> = { tool_call: 'var(--blue)', llm_call: 'var(--void)', task_end: 'var(--soft)' };

export function TraceViewer({ t, trace, refs }: { t: Dict; trace: TraceEvent[]; refs: Map<string, RefReport> }) {
  const [agent, setAgent] = useState('');
  const [refId, setRefId] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const total = Math.max(1, trace.at(-1)?.t ?? 1);
  const agents = useMemo(() => [...new Set(trace.map((e) => e.agent))].sort(), [trace]);
  // task_start adds nothing to a finished timeline: task_end carries the duration.
  const rows = trace.filter((e) => e.type !== 'task_start' && (!agent || e.agent === agent) && (!refId || e.refId === refId));

  return (
    <section className="wrap py-10" data-testid="trace">
      <h2 className="text-2xl font-bold">{t.trace}</h2>
      <p className="mt-1 max-w-[70ch] text-soft">{t.traceHint}</p>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <select id="trace-agent" aria-label={t.allAgents} value={agent} onChange={(e) => setAgent(e.target.value)} className="btn btn-line max-w-full font-normal">
          <option value="">{t.allAgents}</option>
          {agents.map((a) => <option key={a}>{a}</option>)}
        </select>
        <select id="trace-ref" aria-label={t.results} value={refId} onChange={(e) => setRefId(e.target.value)} className="btn btn-line max-w-full font-normal">
          <option value="">{t.results}: {t.all.toLowerCase()}</option>
          {[...refs.values()].map((r) => <option key={r.id} value={r.id}>[{r.label}] {(r.parsed.title ?? r.raw).slice(0, 50)}</option>)}
        </select>
        <span className="text-soft">{rows.length} {t.events}</span>
      </div>
      <ol className="mt-5 border-t border-rule text-sm">
        {rows.slice(0, limit).map((e) => {
          const length = ((e.durationMs ?? 0) / total) * 100;
          const start = Math.max(0, ((e.t - (e.durationMs ?? 0)) / total) * 100);
          return (
            <li key={e.seq} className="border-b border-rule">
              <details>
                <summary className="grid list-none grid-cols-[3.8rem_1fr] items-center gap-x-3 gap-y-1 py-2 md:grid-cols-[3.8rem_minmax(0,1fr)_16rem_4.5rem] [&::-webkit-details-marker]:hidden">
                  <span className="text-right font-mono text-soft">{(e.t / 1000).toFixed(2)}</span>
                  <span className={`truncate ${e.status === 'error' ? 'text-bad' : ''}`}>
                    <b>{e.agent}</b> <span className="font-mono text-[13px]">{e.tool ?? e.type}</span> {e.refId && <span className="text-soft">[{refs.get(e.refId)?.label ?? e.refId}]</span>} {e.message}
                  </span>
                  <span className="relative hidden h-3 md:block" aria-hidden="true">
                    <span className="absolute inset-y-0 rounded-sm" style={{ left: `${Math.min(99, start)}%`, width: `max(3px, ${Math.min(100 - start, length)}%)`, background: e.status === 'error' ? 'var(--bad)' : (BAR[e.type] ?? 'var(--rule)') }} />
                  </span>
                  <span className="hidden text-right font-mono text-soft md:block">{e.durationMs === undefined ? '' : `${e.durationMs} ms`}</span>
                </summary>
                <div className="grid gap-3 pb-4 md:pl-[4.6rem]">
                  <p className="font-mono text-[13px] text-soft">#{e.seq} {e.type} {e.taskId} {e.status} {e.durationMs !== undefined && `${e.durationMs} ms`} {e.attempt && `${t.attempts}: ${e.attempt}`}</p>
                  {(['input', 'output'] as const).map((k) => e[k] !== undefined && (
                    <div key={k}>
                      <b>{t[k]}</b>
                      <pre className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-md bg-sheet p-3 font-mono text-[13px]">{typeof e[k] === 'string' ? e[k] : JSON.stringify(e[k], null, 2)}</pre>
                    </div>
                  ))}
                </div>
              </details>
            </li>
          );
        })}
      </ol>
      {rows.length > limit && <button type="button" className="btn btn-line mt-4" onClick={() => setLimit(limit + PAGE * 2)}>+{Math.min(PAGE * 2, rows.length - limit)}</button>}
    </section>
  );
}
