import type { Notice, TraceEvent } from '../types';

const MAX_STRING = 600;

/** Keeps trace events small enough to stream and to store. */
export function compact(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}… (${value.length} chars)` : value;
  if (value === null || typeof value !== 'object') return value;
  if (depth >= 4) return '…';
  if (Array.isArray(value)) {
    const head = value.slice(0, 8).map((v) => compact(v, depth + 1));
    return value.length > 8 ? [...head, `… +${value.length - 8}`] : head;
  }
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, compact(v, depth + 1)]));
}

export class Trace {
  readonly events: TraceEvent[] = [];
  readonly notices: Notice[] = [];
  private readonly start = Date.now();

  constructor(private readonly sink?: (event: TraceEvent) => void) {}

  get elapsed() {
    return Date.now() - this.start;
  }

  emit(event: Omit<TraceEvent, 'seq' | 't'>) {
    const full: TraceEvent = { seq: this.events.length + 1, t: this.elapsed, ...event };
    if (full.input !== undefined) full.input = compact(full.input);
    if (full.output !== undefined) full.output = compact(full.output);
    this.events.push(full);
    this.sink?.(full);
  }

  /** Adds a user-visible notice once. */
  notice(notice: Notice, agent = 'orchestrator') {
    if (this.notices.some((n) => n.code === notice.code && n.detail === notice.detail)) return;
    this.notices.push(notice);
    this.emit({ type: 'notice', agent, refId: notice.refId, message: notice.code, output: notice.detail });
  }
}
