/** Integrity agent: collects retraction and correction notices. Deterministic, API data only. */
import type { Integrity, SourceRecord } from '../types';
import { isRetractionType } from '../tools/sources';

export function assessIntegrity(record: SourceRecord | undefined, related: SourceRecord[], evidence: { source: string; url: string }[]): Integrity | undefined {
  if (!record) return undefined;
  const all = [record, ...related];
  const seen = new Set<string>();
  const updates = all.flatMap((r) => r.updates).filter((u) => {
    const key = `${u.type}|${u.doi?.toLowerCase()}`;
    return seen.has(key) ? false : Boolean(seen.add(key));
  });
  const flagged = all.filter((r) => r.isRetracted);
  for (const r of flagged) {
    if (!updates.some((u) => isRetractionType(u.type))) updates.push({ type: 'retraction', label: 'Retraction', source: r.source });
  }
  return { retracted: flagged.length > 0, updates, evidence: evidence.length ? evidence : [{ source: record.source, url: record.apiUrl }] };
}
