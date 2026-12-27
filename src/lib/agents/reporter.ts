/** Reporter: turns collected facts into statuses and texts. Deterministic. */
import type { ClaimVerdict, FieldDiff, Integrity, ParsedRef, RawRef, RefReport, RefStatus, Resolution, RunStats } from '../types';
import { hasSearchFloor } from './resolver';

export function decideStatus(parsed: ParsedRef, res: Resolution, integrity?: Integrity): { status: RefStatus; reason: string; diffs: FieldDiff[] } {
  if (res.record && res.match) {
    const diffs = [...res.match.diffs];
    // The work was found another way, so a DOI that is wrong or not registered is one more field to fix.
    const badDoi = res.doiConflict?.doi ?? (res.doiUnregistered ? parsed.doi : undefined);
    if (badDoi && !diffs.some((d) => d.field === 'doi' && d.severity === 'error')) {
      diffs.push({ field: 'doi', cited: badDoi, found: res.record.doi ?? '—', severity: 'error' });
    }
    if (integrity?.retracted) return { status: 'retracted', reason: 'retracted', diffs };
    const errors = diffs.filter((d) => d.severity === 'error');
    return errors.length ? { status: 'mismatch', reason: `fields:${errors.map((d) => d.field).join(',')}`, diffs } : { status: 'verified', reason: 'match', diffs };
  }
  const without = (status: RefStatus, reason: string) => ({ status, reason, diffs: [] });
  if (parsed.kind === 'web' && !parsed.doi) return without('unchecked', 'web_source');
  if (parsed.kind === 'book' && !parsed.doi) return without('unchecked', 'book_not_indexed');
  if (!hasSearchFloor(res.attempts)) return without('unchecked', 'sources_unavailable');
  if (res.doiUnregistered) return without('not_found', 'doi_unregistered');
  if (res.doiConflict) return without('not_found', 'doi_other_work');
  return without('not_found', 'no_index_has_it');
}

export function buildRefReport(ref: RawRef, parsed: ParsedRef, res: Resolution, integrity: Integrity | undefined, claims: RefReport['claims']): RefReport {
  const { status, reason, diffs } = decideStatus(parsed, res, integrity);
  return {
    id: ref.id, label: ref.label, raw: ref.raw, parsed, status, reason,
    score: res.match?.score ?? 0,
    record: res.record,
    diffs,
    attempts: res.attempts,
    integrity,
    claims,
    doiConflict: res.doiConflict,
    suggestedDoi: res.record?.doi && !parsed.doi ? res.record.doi : undefined,
  };
}

export function computeStats(refs: RefReport[], extra: Omit<RunStats, 'total' | 'byStatus' | 'claims'>): RunStats {
  const byStatus: Record<RefStatus, number> = { verified: 0, mismatch: 0, not_found: 0, retracted: 0, unchecked: 0 };
  const claims: Record<ClaimVerdict, number> = { supports: 0, partially: 0, unrelated: 0, insufficient: 0 };
  for (const r of refs) {
    byStatus[r.status]++;
    for (const c of r.claims) claims[c.verdict]++;
  }
  return { total: refs.length, byStatus, claims, ...extra };
}
