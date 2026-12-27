import type { FetchLike } from '@/lib/tools/http';
import type { ChatMessage, Transport } from '@/lib/llm/client';
import type { SourceRecord } from '@/lib/types';

export const record = (over: Partial<SourceRecord> = {}): SourceRecord => ({
  source: 'crossref', id: '10.1000/x', apiUrl: 'https://api.crossref.org/works/10.1000/x', url: 'https://doi.org/10.1000/x', doi: '10.1000/x',
  title: 'Deep residual learning for image recognition', altTitles: [], authors: [{ family: 'He', given: 'Kaiming' }, { family: 'Zhang', given: 'Xiangyu' }],
  year: 2016, years: [2016], venue: 'Computer Vision Letters', venueAlt: [], type: 'journal-article', updates: [], ...over,
});

interface FakeWork {
  DOI: string;
  title: string[];
  author?: { family: string; given?: string }[];
  issued?: { 'date-parts': number[][] };
  'container-title'?: string[];
  type?: string;
  abstract?: string;
  'updated-by'?: { DOI: string; type: string; label: string; source: string }[];
}

/** In-memory Crossref. Other hosts answer "nothing found" unless they are listed in `down`. */
export function fakeApis(works: FakeWork[], down: string[] = []): FetchLike & { calls: string[] } {
  const calls: string[] = [];
  const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
  const impl = async (url: string) => {
    calls.push(url);
    const u = new URL(url);
    if (down.some((d) => u.hostname.includes(d))) return new Response('down', { status: 500 });
    if (u.hostname === 'api.crossref.org') {
      if (u.pathname !== '/works') {
        const doi = decodeURIComponent(u.pathname.replace('/works/', '')).toLowerCase();
        const hit = works.find((w) => w.DOI.toLowerCase() === doi);
        return hit ? json({ message: hit }) : new Response('', { status: 404 });
      }
      return json({ message: { items: works } });
    }
    if (u.hostname === 'api.openalex.org') return u.pathname === '/works' ? json({ results: [] }) : new Response('', { status: 404 });
    if (u.hostname === 'export.arxiv.org') return new Response('<feed><title>empty</title></feed>');
    return new Response('{"responseCode":100}', { status: 404 });
  };
  return Object.assign(impl, { calls });
}

/** A model that answers with whatever the test wants. */
export function fakeLlm(reply: (messages: ChatMessage[], call: number) => string | Error, name = 'fake'): Transport & { seen: ChatMessage[][] } {
  const seen: ChatMessage[][] = [];
  return {
    name,
    seen,
    async complete(messages) {
      seen.push(messages.map((m) => ({ ...m })));
      const out = reply(messages, seen.length);
      if (out instanceof Error) throw out;
      return { text: out, tokens: 100, model: `${name}-model` };
    },
  };
}
