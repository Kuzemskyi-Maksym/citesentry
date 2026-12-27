/** Record and replay of public API answers. Used by tests and by local development, never in production. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { publicUrl, type FetchLike } from './http';

interface Stored {
  status: number;
  body: string;
}

const NOISE = ['reference', 'link', 'license', 'funder', 'assertion', 'indexed', 'deposited', 'resource', 'content-domain', 'affiliation', 'institutions', 'raw_affiliation_strings', 'affiliations', 'countries', 'xml'];

/** Drops bulky fields that the application never reads. Everything else stays as the API sent it. */
function slim(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body, (key, value: unknown) => (NOISE.includes(key) ? undefined : value)));
  } catch {
    return body;
  }
}

export function fixtureFetch(file: string, mode: 'record' | 'replay'): FetchLike & { save: () => void } {
  const store: Record<string, Stored> = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, Stored>) : {};
  const impl = async (url: string, init?: RequestInit) => {
    const key = publicUrl(url);
    const known = store[key];
    if (known) return new Response(known.body, { status: known.status });
    if (mode === 'replay') throw new Error(`No fixture for ${key}`);
    const res = await fetch(url, init);
    if (!res.ok && res.status !== 404) return res;
    const body = slim(await res.text());
    store[key] = { status: res.status, body: res.status === 404 ? '' : body };
    return new Response(store[key]!.body, { status: res.status });
  };
  return Object.assign(impl, { save: () => writeFileSync(file, `${JSON.stringify(store, null, 1)}\n`) });
}
