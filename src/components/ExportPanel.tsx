'use client';
import { useState } from 'react';
import type { Dict } from '@/lib/i18n';
import { reportToMarkdown } from '@/lib/report-md';
import type { Bibliography, Report, TraceEvent } from '@/lib/types';

const STYLES: [keyof Bibliography, string][] = [['apa', 'APA 7'], ['ieee', 'IEEE'], ['dstu', 'ДСТУ 8302:2015']];

export function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
}

export function ExportPanel({ t, report, trace }: { t: Dict; report: Report; trace: TraceEvent[] }) {
  const [style, setStyle] = useState<keyof Bibliography>('apa');
  const [copied, setCopied] = useState(false);
  const lines = report.bibliography[style].map((line, i) => `${report.refs[i]?.label ?? i + 1}. ${line}`);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 1_500);
    } catch {
      download(`bibliography-${style}.txt`, lines.join('\n'), 'text/plain');
    }
  };
  return (
    <section className="bg-sheet" data-testid="export">
      <div className="wrap py-10">
        <h2 className="text-2xl font-bold">{t.export}</h2>
        <p className="mt-1 max-w-[70ch] text-soft">{t.exportHint}</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {STYLES.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={style === key} onClick={() => setStyle(key)} className={`btn btn-line ${style === key ? 'border-blue! text-blue' : ''}`}>{label}</button>
          ))}
        </div>
        <ol className="mt-4 max-h-96 space-y-2 overflow-y-auto rounded-lg bg-paper p-5 text-[15px]" data-testid="bibliography" tabIndex={0}>
          {lines.map((l, i) => <li key={i} className="break-words">{l}</li>)}
        </ol>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="btn bg-blue text-paper" onClick={copy}>{copied ? t.copied : t.copy}</button>
          <button type="button" className="btn btn-line" onClick={() => download(`bibliography-${style}.txt`, lines.join('\n'), 'text/plain')}>{t.download} .txt</button>
          <button type="button" className="btn btn-line" onClick={() => download('citesentry-report.md', reportToMarkdown(report, t), 'text/markdown')}>{t.reportMd}</button>
          <button type="button" className="btn btn-line" onClick={() => download('citesentry-report.json', JSON.stringify(report, null, 2), 'application/json')}>{t.reportJson}</button>
          {trace.length > 0 && <button type="button" className="btn btn-line" onClick={() => download('citesentry-trace.json', JSON.stringify(trace, null, 2), 'application/json')}>{t.traceJson}</button>}
        </div>
      </div>
    </section>
  );
}
