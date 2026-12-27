import type { Report } from './types';
import { reasonText, type Dict } from './i18n';

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
/** Document text is untrusted, so Markdown and HTML syntax in it is escaped. */
const plain = (s: string) => s.replace(/[\\`*_[\]<>#]/g, '\\$&');

export function reportToMarkdown(r: Report, t: Dict): string {
  const out = [`# CiteSentry: ${t.results.toLowerCase()}`, '', `${r.createdAt.slice(0, 16).replace('T', ' ')} UTC. ${t.stats({ total: r.stats.total, seconds: (r.stats.durationMs / 1000).toFixed(1), api: r.stats.apiCalls, llm: r.stats.llmCalls })}.`, ''];
  out.push('| | |', '| --- | --- |', ...Object.entries(r.stats.byStatus).map(([k, n]) => `| ${t.status[k as keyof Dict['status']]} | ${n} |`), '');
  for (const n of r.notices) out.push(`> ${t.notice[n.code]} ${plain(n.detail)}`, '');
  for (const x of r.refs) {
    out.push(`## [${x.label}] ${t.status[x.status]}`, '', plain(x.raw), '', reasonText(t, x.reason), '');
    if (x.record) out.push(`${t.record}: [${plain(x.record.title)}](${x.record.url}), [${t.apiEvidence}](${x.record.apiUrl})`, '');
    if (x.diffs.length) out.push(`| | ${t.cited} | ${t.found} |`, '| --- | --- | --- |', ...x.diffs.map((d) => `| ${t.field[d.field]}${d.severity === 'note' ? ` (${t.noteOnly})` : ''} | ${cell(plain(d.cited))} | ${cell(plain(d.found))} |`), '');
    if (x.doiConflict) out.push(`${t.doiBelongs}: [${plain(x.doiConflict.title)}](${x.doiConflict.url})`, '');
    if (x.suggestedDoi) out.push(`${t.suggestedDoi}: https://doi.org/${x.suggestedDoi}`, '');
    for (const u of x.integrity?.updates ?? []) out.push(`- ${u.label}${u.date ? `, ${u.date}` : ''}${u.doi ? `: https://doi.org/${u.doi}` : ''} (${u.source})`);
    if (x.integrity?.updates.length) out.push('');
    for (const c of x.claims) {
      out.push(`- **${t.verdict[c.verdict]}**: ${plain(c.sentence)}`);
      if (c.quote) out.push(`  - ${t.quote}: “${plain(c.quote)}”`);
      out.push(`  - ${plain(c.rationale)}`);
    }
    if (x.claims.length) out.push('');
    out.push(`${t.searches}:`, ...x.attempts.map((a) => `- ${a.tool}: ${t.outcome[a.outcome]}${a.apiUrl ? `, [${t.apiEvidence}](${a.apiUrl})` : ''}`), '');
  }
  return out.join('\n');
}
