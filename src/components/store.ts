/** localStorage can be blocked or full. The application must work without it. */
import type { Report } from '@/lib/types';
import type { Lang } from '@/lib/i18n';

const HISTORY = 'citesentry.history.v1';
const LANG = 'citesentry.lang';
const KEEP = 8;

const attempt = <T,>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

export const readLang = () => attempt((): Lang | null => {
  const v = localStorage.getItem(LANG);
  return v === 'en' || v === 'uk' ? v : null;
}, null);
export const writeLang = (lang: Lang) => attempt(() => localStorage.setItem(LANG, lang), undefined);

export const readHistory = () => attempt((): Report[] => {
  const v: unknown = JSON.parse(localStorage.getItem(HISTORY) ?? '[]');
  return Array.isArray(v) ? (v as Report[]).filter((r) => r?.runId && r.stats?.byStatus && Array.isArray(r.refs)) : [];
}, []);

export function addReport(report: Report): Report[] {
  const list = [report, ...readHistory().filter((r) => r.runId !== report.runId)].slice(0, KEEP);
  // Long reports may exceed the quota, so older ones are dropped until the rest fits.
  for (let n = list.length; n > 0; n--) {
    const ok = attempt(() => {
      localStorage.setItem(HISTORY, JSON.stringify(list.slice(0, n)));
      return true;
    }, false);
    if (ok) return list.slice(0, n);
  }
  return list.slice(0, 1);
}

export const clearHistory = (): Report[] => {
  attempt(() => localStorage.removeItem(HISTORY), undefined);
  return [];
};
