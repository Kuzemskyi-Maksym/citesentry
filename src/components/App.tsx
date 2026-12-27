'use client';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEMO_TEXT } from '@/lib/demo';
import { dictionaries, type Lang } from '@/lib/i18n';
import type { DocFormat, Report } from '@/lib/types';
import { ExportPanel } from './ExportPanel';
import { TaskGraph } from './TaskGraph';
import { ReferenceList } from './ReferenceList';
import { TraceViewer } from './TraceViewer';
import { useCheck } from './useCheck';
import * as store from './store';

export function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [text, setText] = useState('');
  const [format, setFormat] = useState<DocFormat>('text');
  const [fileState, setFileState] = useState<{ busy?: boolean; name?: string; error?: string }>({});
  const [dragging, setDragging] = useState(false);
  const [llm, setLlm] = useState<string[] | null>(null);
  const [history, setHistory] = useState<Report[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const work = useRef<HTMLElement>(null);
  const t = dictionaries[lang];

  const remember = useCallback((report: Report) => setHistory(store.addReport(report)), []);
  const { state, start, stop, reset, show } = useCheck(remember);

  useEffect(() => {
    const saved = store.readLang() ?? (navigator.language.startsWith('uk') ? 'uk' : 'en');
    setLang(saved);
    document.documentElement.lang = saved;
    setHistory(store.readHistory());
    fetch('/api/status')
      .then((r) => r.json())
      .then((s: { llm: string[] }) => setLlm(s.llm))
      .catch(() => setLlm(null));
  }, []);

  const chooseLang = (next: Lang) => {
    setLang(next);
    store.writeLang(next);
    document.documentElement.lang = next;
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    setFileState({ busy: true, name: file.name });
    const { fileToText, FileError } = await import('@/lib/ingest/files');
    try {
      const res = await fileToText(file);
      setText(res.text);
      setFormat(res.format);
      setFileState({ name: file.name });
    } catch (error) {
      setFileState({ error: error instanceof FileError ? error.code : 'unreadable' });
    }
  };

  const begin = (value: string, f: DocFormat) => {
    void start(value, f);
    // Wait for the progress section, otherwise the page is too short to scroll.
    setTimeout(() => work.current?.scrollIntoView({ block: 'start' }), 80);
  };
  const runDemo = () => {
    setText(DEMO_TEXT);
    setFormat('text');
    setFileState({});
    begin(DEMO_TEXT, 'text');
  };
  const busy = state.phase === 'running';
  const { report } = state;
  const notices = report?.notices ?? [];

  return (
    <>
      <header className="on-field text-white" style={{ background: 'var(--field)' }}>
        <div className="wrap flex flex-wrap items-center justify-between gap-3 py-4">
          <Link href="/" className="text-xl font-bold tracking-tight">[CiteSentry]</Link>
          <div className="flex items-center gap-4 text-sm">
            <a href="https://github.com/Kuzemskyi-Maksym/citesentry" className="py-3 underline underline-offset-4">GitHub</a>
            <div role="group" aria-label="Language" className="flex rounded-md border border-white/50">
              {(['en', 'uk'] as const).map((l) => (
                <button key={l} type="button" aria-pressed={lang === l} onClick={() => chooseLang(l)} className={`min-h-11 px-4 font-semibold ${lang === l ? 'bg-white text-[#1d3fd1]' : ''}`}>
                  {l === 'en' ? 'EN' : 'УК'}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="wrap grid gap-8 pb-10 pt-4 lg:grid-cols-[5fr_7fr] lg:pb-14">
          <div>
            <h1 className="max-w-[12ch] text-4xl font-bold leading-[1.05] tracking-tight sm:text-5xl">{t.heading}</h1>
            <p className="mt-4 max-w-[46ch] text-lg text-white/90">{t.tagline}</p>
            <ProofSample t={t} />
          </div>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              begin(text, format);
            }}
          >
            <label htmlFor="doc" className="font-semibold">{t.inputLabel}</label>
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                void readFile(e.dataTransfer.files[0]);
              }}
              className={`overflow-hidden rounded-lg bg-paper text-ink ${dragging ? 'outline-4 outline-offset-2 outline-white outline-dashed' : ''}`}
            >
              <textarea
                id="doc" value={text} placeholder={t.placeholder} spellCheck={false}
                onChange={(e) => {
                  setText(e.target.value);
                  setFormat('text');
                  setFileState({});
                }}
                className="block h-64 w-full resize-y bg-transparent p-4 text-base outline-none"
              />
              <div className="flex flex-wrap items-center gap-3 border-t border-rule p-3 text-sm text-soft">
                <button type="button" className="btn btn-line text-ink" onClick={() => fileInput.current?.click()}>{t.browse}</button>
                <span role="status">{fileState.busy ? t.reading : (fileState.name ?? t.drop)}</span>
                <input
                  ref={fileInput} id="file" type="file" hidden accept=".pdf,.docx,.bib,.tex,.txt,.md"
                  onChange={(e) => {
                    void readFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </div>
            </div>
            {fileState.error && <p role="alert" className="rounded-md bg-white p-3 font-medium text-[#c01f2e]">{t.error[fileState.error]}</p>}
            <div className="flex flex-wrap gap-3">
              <button type="submit" disabled={busy || fileState.busy || text.trim().length < 20} className="btn bg-white text-[#1d3fd1] disabled:opacity-60">{t.run}</button>
              <button type="button" disabled={busy} onClick={runDemo} className="btn border border-white disabled:opacity-60">{t.demo}</button>
            </div>
            <p className="text-sm text-white/85">
              {t.privacy} {llm && <span data-testid="mode">{llm.length ? `${t.modeFull}: ${llm.join(', ')}.` : `${t.modeBasic}.`}</span>}
            </p>
          </form>
        </div>
      </header>

      <main ref={work} className={busy ? 'min-h-screen' : undefined}>
        {state.phase === 'error' && (
          <div className="wrap py-10"><p role="alert" className="max-w-[70ch] text-lg font-medium text-bad">{t.error[state.error ?? 'internal'] ?? t.error.internal}</p></div>
        )}
        {(busy || state.trace.length > 0) && state.phase !== 'error' && (
          <TaskGraph t={t} trace={state.trace} refs={state.refs} phase={state.phase} onStop={stop} />
        )}
        {report && (
          <section className="wrap pt-10">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <p className="text-soft" data-testid="stats">
                {t.stats({ total: report.stats.total, seconds: (report.stats.durationMs / 1000).toFixed(1), api: report.stats.apiCalls, llm: report.stats.llmCalls })}
                {report.models.length > 0 && ` (${report.models.join(', ')})`}
              </p>
              <button type="button" className="btn btn-line" onClick={reset}>{t.newCheck}</button>
            </div>
            {notices.length > 0 && (
              <ul className="mt-5 grid gap-2" data-testid="notices">
                {notices.map((n, i) => (
                  <li key={i} className={`rounded-md bg-sheet px-4 py-3 ${n.code === 'prompt_injection' ? 'font-medium text-bad' : ''}`}>
                    {t.notice[n.code]} {n.detail && <span className="break-words font-mono text-sm">{n.detail}</span>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {state.refs.size > 0 && state.phase !== 'error' && <ReferenceList t={t} refs={[...state.refs.values()]} done={!busy} />}
        {report && <ExportPanel t={t} report={report} trace={state.trace} />}
        {state.trace.length > 0 && state.phase !== 'error' && !busy && <TraceViewer t={t} trace={state.trace} refs={state.refs} />}
        {history.length > 0 && !busy && (
          <section className="wrap py-10">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="text-2xl font-bold">{t.history}</h2>
              <button type="button" className="min-h-11 text-soft underline underline-offset-4" onClick={() => setHistory(store.clearHistory())}>{t.clear}</button>
            </div>
            <p className="text-soft">{t.historyHint}</p>
            <ul className="mt-4 divide-y divide-rule border-y border-rule">
              {history.map((h) => (
                <li key={h.runId}>
                  <button type="button" onClick={() => show(h)} className="flex min-h-12 w-full flex-wrap items-center gap-x-5 gap-y-1 py-2 text-left hover:text-blue">
                    <span>{new Date(h.createdAt).toLocaleString(lang === 'uk' ? 'uk-UA' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    {(Object.keys(h.stats.byStatus) as (keyof typeof h.stats.byStatus)[]).filter((k) => h.stats.byStatus[k]).map((k) => (
                      <span key={k} className={`st-${k} text-sm`}>{t.status[k]}: {h.stats.byStatus[k]}</span>
                    ))}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
      <footer className="mt-10 border-t border-rule"><p className="wrap max-w-[90ch] py-8 text-sm text-soft">{t.footer}</p></footer>
    </>
  );
}

/** What the result looks like, drawn with the same proofreader's marks as the real list. */
function ProofSample({ t }: { t: (typeof dictionaries)['en'] }) {
  return (
    <ul className="mt-8 hidden gap-4 text-[15px] sm:grid" aria-hidden="true">
      <li>LeCun Y. Deep learning. <i>Nature.</i> 2015. <b className="whitespace-nowrap">✓ {t.status.verified}</b></li>
      <li>Jumper J. Protein structure prediction. <s className="decoration-2">2018</s> <b>2021</b>. <b className="whitespace-nowrap">≠ {t.status.mismatch}</b></li>
      <li><s className="decoration-2">Harrington P. Early sepsis forecasting. 2022.</s> <b className="whitespace-nowrap">× {t.status.not_found}</b></li>
    </ul>
  );
}
