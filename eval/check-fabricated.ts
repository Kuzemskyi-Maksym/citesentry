/**
 * Checks independently of the application that the invented references do not exist:
 * the DOI is unknown to the registry, and the closest titles in Crossref and OpenAlex are other works.
 * The raw answers go to eval/fabricated-check.json for a manual look.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseReference } from '../src/lib/ingest/regex-extract';

const get = async (url: string) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000), headers: { 'User-Agent': 'CiteSentry-eval/1.0' } });
  return { status: res.status, body: res.ok ? ((await res.json()) as Record<string, unknown>) : null };
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const rows = ['dataset', 'holdout'].flatMap((f) => JSON.parse(readFileSync(new URL(`./${f}.json`, import.meta.url), 'utf8')) as { id: string; expected: string; raw: string }[]);
  const out = [];
  for (const row of rows.filter((r) => r.expected === 'not_found')) {
    const p = parseReference(row.raw);
    const title = p.title ?? '';
    const [reg, cr, oa] = await Promise.all([
      p.doi ? get(`https://doi.org/api/handles/${encodeURIComponent(p.doi)}`) : null,
      get(`https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(title)}&rows=3&select=DOI,title`),
      get(`https://api.openalex.org/works?filter=title.search:${encodeURIComponent(title.replace(/[^\p{L}\p{N}\s-]+/gu, ' '))}&per-page=3&select=doi,display_name`),
    ]);
    const items = ((cr.body?.message as { items?: { DOI: string; title?: string[] }[] })?.items ?? []).map((i) => `${i.title?.[0]} (${i.DOI})`);
    const hits = ((oa.body?.results as { doi?: string; display_name: string }[]) ?? []).map((i) => `${i.display_name} (${i.doi})`);
    out.push({ id: row.id, title, doi: p.doi ?? null, doiRegistryStatus: reg?.status ?? null, crossrefStatus: cr.status, crossrefClosest: items, openalexStatus: oa.status, openalexHits: hits });
    console.log(row.id, reg?.status ?? '-', cr.status, oa.status, '|', title.slice(0, 60), '→', items[0]?.slice(0, 90), '| OA', hits.length);
    await pause(1_100);
  }
  writeFileSync(new URL('./fabricated-check.json', import.meta.url), `${JSON.stringify({ checkedAt: new Date().toISOString(), rows: out }, null, 2)}\n`);
}
void main();
