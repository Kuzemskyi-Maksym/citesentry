'use client';
import { useState } from 'react';
import { reasonText, type Dict } from '@/lib/i18n';
import type { RefReport, RefStatus } from '@/lib/types';

const ORDER: RefStatus[] = ['verified', 'mismatch', 'not_found', 'retracted', 'unchecked'];
export const MARKS: Record<RefStatus, string> = { verified: '✓', mismatch: '≠', not_found: '×', retracted: '⊘', unchecked: '?' };
const VERDICT_CLASS = { supports: 'st-verified', partially: 'st-mismatch', unrelated: 'st-not_found', insufficient: 'st-unchecked' } as const;

const Ext = ({ href, children }: { href: string; children: React.ReactNode }) =>
  /^https?:\/\//.test(href) ? <a href={href} target="_blank" rel="noreferrer" className="break-words text-blue underline underline-offset-4">{children}</a> : <>{children}</>;

export function ReferenceList({ t, refs, done }: { t: Dict; refs: RefReport[]; done: boolean }) {
  const [filter, setFilter] = useState<RefStatus | 'all'>('all');
  const count = (s: RefStatus) => refs.filter((r) => r.status === s).length;
  const shown = refs.filter((r) => filter === 'all' || r.status === filter).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));

  return (
    <section className="wrap py-10" data-testid="results">
      <h2 className="text-2xl font-bold">{t.results}</h2>
      <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label={t.results}>
        <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')} className={`btn btn-line gap-2 ${filter === 'all' ? 'border-ink! bg-sheet' : ''}`}>
          {t.all} <span className="tabular-nums">{refs.length}</span>
        </button>
        {ORDER.filter((s) => count(s) > 0).map((s) => (
          <button key={s} type="button" data-testid={`filter-${s}`} aria-pressed={filter === s} onClick={() => setFilter(filter === s ? 'all' : s)} className={`btn btn-line gap-2 st-${s} ${filter === s ? 'border-current! bg-sheet' : ''}`}>
            <span aria-hidden="true">{MARKS[s]}</span> {t.status[s]} <span className="tabular-nums">{count(s)}</span>
          </button>
        ))}
      </div>
      <ul className="mt-6 border-t border-rule">
        {shown.map((r) => <Item key={r.id} t={t} r={r} />)}
      </ul>
      {done && !shown.length && <p className="py-6 text-soft">{t.noResults}</p>}
    </section>
  );
}

function Item({ t, r }: { t: Dict; r: RefReport }) {
  const errors = r.diffs.filter((d) => d.severity === 'error');
  return (
    <li className="border-b border-rule" data-testid="ref" data-status={r.status} data-label={r.label}>
      <details className="group">
        <summary className="grid list-none grid-cols-[2.2rem_1fr] gap-x-3 gap-y-1 py-4 sm:grid-cols-[2.2rem_1fr_11rem] [&::-webkit-details-marker]:hidden">
          <span aria-hidden="true" className={`st-${r.status} text-2xl font-bold leading-6`}>{MARKS[r.status]}</span>
          <span className="break-words">
            <span className="font-mono text-sm text-soft">[{r.label}]</span> <span className={`cite-${r.status}`}>{r.raw}</span>
            {errors.length > 0 && r.status !== 'retracted' && (
              <span className="mt-1 block text-[15px]">
                {errors.map((d) => (
                  <span key={d.field} className="mr-4 inline-block max-w-full break-words">
                    {t.field[d.field]}: <s className="text-soft">{d.cited}</s> <b className="st-mismatch">{d.found}</b>
                  </span>
                ))}
              </span>
            )}
            {r.claims.length > 0 && (
              <span className="mt-1 block text-[15px]">
                {t.claims}: {r.claims.map((c, i) => <b key={i} className={`mr-3 ${VERDICT_CLASS[c.verdict]}`}>{t.verdict[c.verdict]}</b>)}
              </span>
            )}
          </span>
          <span className={`col-start-2 font-semibold sm:col-start-3 sm:text-right st-${r.status}`}>
            {t.status[r.status]} <span aria-hidden="true" className="inline-block text-soft transition-transform group-open:rotate-90">›</span>
          </span>
        </summary>
        <Details t={t} r={r} />
      </details>
    </li>
  );
}

function Details({ t, r }: { t: Dict; r: RefReport }) {
  return (
    <div className="grid gap-6 pb-8 sm:pl-[2.95rem]">
      <p className="max-w-[70ch]">{reasonText(t, r.reason)}{r.rechecked && <span className="text-soft"> {t.recheck}: {r.rechecked}.</span>}</p>
      {r.doiConflict && <p className="max-w-[70ch]">{t.doiBelongs}: <Ext href={r.doiConflict.url}>{r.doiConflict.title}</Ext></p>}
      {r.record && (
        <div>
          <h3 className="font-bold">{t.record} <span className="font-normal text-soft">({t.matchScore} {Math.round(r.score * 100)}%)</span></h3>
          <p className="max-w-[80ch]">
            {r.record.authors.slice(0, 6).map((a) => [a.family, a.given].filter(Boolean).join(' ')).join(', ')}{r.record.authors.length > 6 && ' …'}{r.record.authors.length > 0 && '. '}
            {r.record.title}. {[r.record.venue, r.record.year].filter(Boolean).join(', ')}
          </p>
          <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1"><Ext href={r.record.url}>{t.openRecord}</Ext><Ext href={r.record.apiUrl}>{t.apiEvidence} ({r.record.source})</Ext></p>
          {r.suggestedDoi && <p className="mt-1">{t.suggestedDoi}: <Ext href={`https://doi.org/${r.suggestedDoi}`}><span className="font-mono text-sm">{r.suggestedDoi}</span></Ext></p>}
        </div>
      )}
      {r.diffs.length > 0 && (
        <div className="overflow-x-auto" data-testid="diff">
          <table className="w-full max-w-4xl text-left text-[15px]">
            <thead><tr className="border-b border-rule text-soft"><th className="w-28 py-2 pr-3 font-medium" /><th className="w-1/3 py-2 pr-4 font-medium">{t.cited}</th><th className="py-2 font-medium">{t.found}</th></tr></thead>
            <tbody>
              {r.diffs.map((d) => (
                <tr key={d.field} className="border-b border-rule align-top">
                  <th scope="row" className="py-2 pr-3 font-semibold">{t.field[d.field]}{d.severity === 'note' && <span className="block text-[13px] font-normal text-soft">{t.noteOnly}</span>}</th>
                  <td className={`break-words py-2 pr-4 ${d.severity === 'error' ? 'line-through decoration-warn' : ''}`}>{d.cited}</td>
                  <td className={`break-words py-2 ${d.severity === 'error' ? 'font-semibold st-mismatch' : ''}`}>{d.found}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {r.integrity && (
        <div data-testid="integrity">
          <h3 className="font-bold">{t.integrity}</h3>
          {r.integrity.updates.length ? (
            <ul>
              {r.integrity.updates.map((u, i) => (
                <li key={i} className={/retract|withdraw|removal/i.test(u.type) ? 'st-retracted font-semibold' : ''}>
                  {u.doi ? <Ext href={`https://doi.org/${u.doi}`}>{u.label}</Ext> : u.label}{u.date && `, ${u.date}`} <span className="font-normal text-soft">({u.source})</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-soft">{t.noUpdates}</p>}
          <p className="mt-1 flex flex-wrap gap-x-5">{r.integrity.evidence.map((e) => <Ext key={e.url} href={e.url}>{t.apiEvidence} ({e.source})</Ext>)}</p>
        </div>
      )}
      {r.claims.length > 0 && (
        <div data-testid="claims" className="grid max-w-[80ch] gap-4">
          <h3 className="font-bold">{t.claims}</h3>
          {r.claims.map((c, i) => (
            <div key={i}>
              <p>{c.sentence}</p>
              <p className="mt-1"><b className={VERDICT_CLASS[c.verdict]}>{t.verdict[c.verdict]}.</b> {c.rationale}</p>
              {c.quote && <blockquote className="mt-2 rounded-md bg-sheet px-4 py-3"><span className="text-sm text-soft">{t.quote}: </span>“{c.quote}”</blockquote>}
            </div>
          ))}
        </div>
      )}
      <div>
        <h3 className="font-bold">{t.searches}</h3>
        <ol className="grid gap-2">
          {r.attempts.map((a, i) => (
            <li key={i} className="max-w-[90ch]">
              <span className="font-mono text-sm">{a.tool}</span> {t.outcome[a.outcome]}
              {a.chosenBy === 'llm' && <span className="text-soft"> ({t.chosenByLlm}: {a.reason})</span>}
              {a.apiUrl && <> <Ext href={a.apiUrl}>{t.apiEvidence}</Ext></>}
              {a.outcome === 'no_match' && a.bestTitle && <span className="block text-[15px] text-soft">{t.closest}: {a.bestTitle}</span>}
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
