import { LRUCache } from 'lru-cache';
import { LIMITS } from '../config';

/** Sliding window per IP, kept in memory of one server instance. Enough against accidental loops, not against a botnet. */
const hits = new LRUCache<string, number[]>({ max: 5_000, ttl: LIMITS.requestWindowMs });

export function checkRate(ip: string, now = Date.now(), max: number = LIMITS.requestsPerWindow): { ok: boolean; retryAfterS: number } {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < LIMITS.requestWindowMs);
  if (recent.length >= max) return { ok: false, retryAfterS: Math.ceil((recent[0]! + LIMITS.requestWindowMs - now) / 1000) };
  hits.set(ip, [...recent, now]);
  return { ok: true, retryAfterS: 0 };
}

export const clientIp = (h: Headers) => h.get('x-real-ip') ?? h.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
