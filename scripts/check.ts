/** Command line run: `npx tsx scripts/check.ts file.txt [--json]` */
import { readFileSync } from 'node:fs';
import { runCheck } from '../src/lib/pipeline';

async function main() {
  const [file, flag] = process.argv.slice(2);
  if (!file) throw new Error('Usage: npx tsx scripts/check.ts <file.txt|.bib|.tex> [--json]');
  const { report } = await runCheck({ text: readFileSync(file, 'utf8') });
  if (flag === '--json') return console.log(JSON.stringify(report, null, 2));
  for (const r of report.refs) {
    console.log(`[${r.label}] ${r.status.padEnd(10)} ${r.score.toFixed(2)} ${r.reason} | ${r.record?.title ?? r.raw.slice(0, 90)}`);
    for (const d of r.diffs) console.log(`     ${d.severity} ${d.field}: ${d.cited} → ${d.found}`);
    for (const c of r.claims) console.log(`     claim ${c.verdict}: ${c.quote ?? c.rationale}`);
  }
  console.log(report.stats, report.notices);
}
void main();
