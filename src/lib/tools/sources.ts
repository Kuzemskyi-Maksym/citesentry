/** Bibliographic tools. Each one returns normalised records plus the exact API request it made. */
import { XMLParser } from 'fast-xml-parser';
import { z } from 'zod';
import type { IntegrityUpdate, RecordAuthor, SourceRecord } from '../types';
import { ToolError } from '../orchestrator/resilience';
import { normalizeDoi, stripMarkup } from '../text/normalize';
import { publicUrl, type CallMeta, type HttpClient } from './http';

export interface ToolResult {
  apiUrl: string;
  records: SourceRecord[];
}

type Meta = Omit<CallMeta, 'tool'>;

const parseJson = <T>(schema: z.ZodType<T>, body: string, tool: string): T => {
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    throw new ToolError(`${tool}: response is not JSON`, 'invalid', false);
  }
  const res = schema.safeParse(data);
  if (!res.success) throw new ToolError(`${tool}: unexpected response shape`, 'invalid', false);
  return res.data;
};

const real = (s?: string | null) => (s && !/^(undefined|null|n\/a|-)$/i.test(s.trim()) ? stripMarkup(s) : undefined);

const strings = z.array(z.string()).nullish();
const dateParts = z.object({ 'date-parts': z.array(z.array(z.number().nullable())).nullish() }).nullish();
const crossrefWork = z.object({
  DOI: z.string(),
  URL: z.string().nullish(),
  type: z.string().nullish(),
  title: strings,
  subtitle: strings,
  'original-title': strings,
  'short-title': strings,
  author: z.array(z.object({ family: z.string().nullish(), given: z.string().nullish(), name: z.string().nullish() })).nullish(),
  issued: dateParts,
  'published-print': dateParts,
  'published-online': dateParts,
  'container-title': strings,
  'short-container-title': strings,
  volume: z.string().nullish(),
  issue: z.string().nullish(),
  page: z.string().nullish(),
  'article-number': z.string().nullish(),
  publisher: z.string().nullish(),
  abstract: z.string().nullish(),
  'updated-by': z
    .array(z.object({ DOI: z.string().nullish(), type: z.string().nullish(), label: z.string().nullish(), source: z.string().nullish(), updated: dateParts }))
    .nullish(),
});

const yearOf = (d: z.infer<typeof dateParts>) => d?.['date-parts']?.[0]?.[0] ?? undefined;

export function fromCrossref(w: z.infer<typeof crossrefWork>, apiUrl: string): SourceRecord {
  const title = stripMarkup(w.title?.[0] ?? '');
  const subtitle = stripMarkup(w.subtitle?.[0] ?? '');
  const years = [...new Set([yearOf(w['published-print']), yearOf(w['published-online']), yearOf(w.issued)].filter((y): y is number => Boolean(y)))];
  const updates: IntegrityUpdate[] = (w['updated-by'] ?? []).map((u) => ({
    type: u.type ?? 'update',
    label: u.label ?? u.type ?? 'Update',
    doi: u.DOI ?? undefined,
    date: u.updated?.['date-parts']?.[0]?.filter((n) => n !== null).map((n) => String(n).padStart(2, '0')).join('-'),
    source: u.source ?? 'publisher',
  }));
  // Some publishers list the institution as the first "author". It counts only when no person is named.
  const people = (w.author ?? []).filter((a) => real(a.family));
  return {
    source: 'crossref',
    id: w.DOI,
    apiUrl: publicUrl(apiUrl),
    url: `https://doi.org/${w.DOI}`,
    doi: normalizeDoi(w.DOI),
    title,
    altTitles: [...(w['original-title'] ?? []), ...(w.title?.slice(1) ?? []), ...(subtitle && !title.includes(subtitle) ? [`${title}: ${subtitle}`] : [])].map(stripMarkup).filter(Boolean),
    authors: (people.length ? people : (w.author ?? [])).flatMap((a): RecordAuthor[] => {
      const family = real(a.family) ?? real(a.name);
      return family ? [{ family, given: real(a.given) }] : [];
    }),
    // Print date first: it is the one that belongs to the volume and issue.
    year: years[0],
    years,
    venue: real(w['container-title']?.[0]),
    venueAlt: [...(w['container-title']?.slice(1) ?? []), ...(w['short-container-title'] ?? [])].map(stripMarkup),
    volume: real(w.volume),
    issue: real(w.issue),
    pages: real(w.page) ?? real(w['article-number']),
    publisher: real(w.publisher),
    type: w.type ?? undefined,
    abstract: w.abstract ? stripMarkup(w.abstract).replace(/^(abstract|анотація|summary)[\s.:]+/i, '') : undefined,
    updates,
    isRetracted: updates.some((u) => isRetractionType(u.type)) || /^\s*(retracted|withdrawn)\b/i.test(title),
  };
}

export const isRetractionType = (type: string) => /retract|withdraw|removal/i.test(type) && !/partial/i.test(type);

const openalexWork = z.object({
  id: z.string(),
  doi: z.string().nullish(),
  display_name: z.string().nullish(),
  publication_year: z.number().nullish(),
  type: z.string().nullish(),
  is_retracted: z.boolean().nullish(),
  authorships: z.array(z.object({ author: z.object({ display_name: z.string().nullish() }), raw_author_name: z.string().nullish() })).nullish(),
  primary_location: z.object({ source: z.object({ display_name: z.string().nullish(), abbreviated_title: z.string().nullish() }).nullish() }).nullish(),
  biblio: z.object({ volume: z.string().nullish(), issue: z.string().nullish(), first_page: z.string().nullish(), last_page: z.string().nullish() }).nullish(),
  abstract_inverted_index: z.record(z.string(), z.array(z.number())).nullish(),
});

export function invertAbstract(index: Record<string, number[]> | null | undefined): string | undefined {
  if (!index) return undefined;
  const words: string[] = [];
  for (const [word, at] of Object.entries(index)) for (const i of at) words[i] = word;
  return stripMarkup(words.filter((w) => w !== undefined).join(' ')) || undefined;
}

const splitName = (name: string): RecordAuthor => {
  if (name.includes(',')) {
    const [family = '', given] = name.split(',').map((s) => s.trim());
    return { family, given };
  }
  const parts = name.trim().split(/\s+/);
  return { family: parts.at(-1) ?? name, given: parts.slice(0, -1).join(' ') || undefined };
};

function fromOpenAlex(w: z.infer<typeof openalexWork>, apiUrl: string): SourceRecord {
  const b = w.biblio;
  return {
    source: 'openalex',
    id: w.id,
    apiUrl: publicUrl(apiUrl),
    url: w.doi ?? w.id,
    doi: w.doi ? normalizeDoi(w.doi) : undefined,
    title: stripMarkup(w.display_name ?? ''),
    altTitles: [],
    authors: (w.authorships ?? []).flatMap((a) => (a.author.display_name ? [splitName(a.author.display_name)] : [])),
    year: w.publication_year ?? undefined,
    years: w.publication_year ? [w.publication_year] : [],
    venue: real(w.primary_location?.source?.display_name),
    venueAlt: [real(w.primary_location?.source?.abbreviated_title)].filter((s): s is string => Boolean(s)),
    volume: real(b?.volume),
    issue: real(b?.issue),
    pages: b?.first_page ? (b.last_page && b.last_page !== b.first_page ? `${b.first_page}-${b.last_page}` : b.first_page) : undefined,
    type: w.type === 'article' ? 'journal-article' : (w.type ?? undefined),
    abstract: invertAbstract(w.abstract_inverted_index),
    updates: [],
    isRetracted: w.is_retracted ?? undefined,
  };
}

const CROSSREF = 'https://api.crossref.org/works';
const SELECT = 'DOI,URL,type,title,subtitle,original-title,short-title,author,issued,published-print,published-online,container-title,short-container-title,volume,issue,page,article-number,publisher,abstract';
const OPENALEX = 'https://api.openalex.org/works';
const OA_SELECT = 'id,doi,display_name,publication_year,type,is_retracted,authorships,primary_location,biblio,abstract_inverted_index';

const encodeDoi = (doi: string) => encodeURIComponent(doi).replace(/%2F/gi, '/');

export class Sources {
  constructor(
    private readonly http: HttpClient,
    private readonly env: { openalexKey?: string } = {},
  ) {}

  private oa(url: string) {
    return this.env.openalexKey ? `${url}&api_key=${encodeURIComponent(this.env.openalexKey)}` : url;
  }

  async crossrefDoi(doi: string, meta: Meta): Promise<ToolResult> {
    const url = `${CROSSREF}/${encodeDoi(doi)}`;
    const body = await this.http.get('crossref', url, { ...meta, tool: 'crossref_doi' });
    if (!body) return { apiUrl: url, records: [] };
    const { message } = parseJson(z.object({ message: crossrefWork }), body, 'crossref_doi');
    return { apiUrl: url, records: [fromCrossref(message, url)] };
  }

  async crossrefSearch(query: string, meta: Meta): Promise<ToolResult> {
    const url = `${CROSSREF}?query.bibliographic=${encodeURIComponent(query.slice(0, 400))}&rows=6&select=${SELECT}`;
    // List queries are limited to one per second for anonymous clients.
    const body = await this.http.get('crossref', url, { ...meta, tool: 'crossref_search', gapMs: 1_050 });
    if (!body) return { apiUrl: url, records: [] };
    const { message } = parseJson(z.object({ message: z.object({ items: z.array(crossrefWork) }) }), body, 'crossref_search');
    return { apiUrl: url, records: message.items.map((w) => fromCrossref(w, url)) };
  }

  async openalexDoi(doi: string, meta: Meta): Promise<ToolResult> {
    const url = `${OPENALEX}/doi:${encodeDoi(doi)}?select=${OA_SELECT}`;
    const body = await this.http.get('openalex', this.oa(url), { ...meta, tool: 'openalex_doi' });
    return { apiUrl: url, records: body ? [fromOpenAlex(parseJson(openalexWork, body, 'openalex_doi'), url)] : [] };
  }

  async openalexSearch(query: string, meta: Meta): Promise<ToolResult> {
    // Commas and pipes are operators in OpenAlex filters.
    const clean = query.replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 300);
    const url = `${OPENALEX}?filter=title.search:${encodeURIComponent(clean)}&per-page=5&select=${OA_SELECT}`;
    const body = await this.http.get('openalex', this.oa(url), { ...meta, tool: 'openalex_search' });
    if (!body) return { apiUrl: url, records: [] };
    const { results } = parseJson(z.object({ results: z.array(openalexWork) }), body, 'openalex_search');
    return { apiUrl: url, records: results.map((w) => fromOpenAlex(w, url)) };
  }

  async arxiv(q: { id?: string; title?: string }, meta: Meta): Promise<ToolResult> {
    const words = (q.title ?? '').replace(/[^\p{L}\p{N}\s-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    const url = q.id
      ? `https://export.arxiv.org/api/query?id_list=${encodeURIComponent(q.id)}`
      : `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`ti:"${words}"`)}&max_results=5`;
    const body = await this.http.get('arxiv', url, { ...meta, tool: 'arxiv' });
    return { apiUrl: url, records: body ? parseArxiv(body, url) : [] };
  }

  /** DOIs of Zenodo, arXiv, figshare and others are registered with DataCite and not with Crossref. */
  async dataciteDoi(doi: string, meta: Meta): Promise<ToolResult> {
    const url = `https://api.datacite.org/dois/${encodeDoi(doi)}`;
    const body = await this.http.get('datacite', url, { ...meta, tool: 'datacite_doi' });
    if (!body) return { apiUrl: url, records: [] };
    const schema = z.object({
      data: z.object({
        attributes: z.object({
          doi: z.string(),
          titles: z.array(z.object({ title: z.string() })),
          creators: z.array(z.object({ name: z.string().nullish(), familyName: z.string().nullish(), givenName: z.string().nullish() })),
          publicationYear: z.number().nullish(),
          publisher: z.unknown(),
          types: z.object({ resourceTypeGeneral: z.string().nullish() }).nullish(),
          descriptions: z.array(z.object({ description: z.string().nullish(), descriptionType: z.string().nullish() })).nullish(),
        }),
      }),
    });
    const a = parseJson(schema, body, 'datacite_doi').data.attributes;
    const arxiv = /^10\.48550\//i.test(a.doi);
    return {
      apiUrl: url,
      records: [{
        source: 'datacite', id: a.doi, apiUrl: url, url: `https://doi.org/${a.doi}`, doi: normalizeDoi(a.doi),
        title: stripMarkup(a.titles[0]?.title ?? ''), altTitles: a.titles.slice(1).map((t) => stripMarkup(t.title)),
        authors: a.creators.map((c) => (c.familyName ? { family: c.familyName, given: c.givenName ?? undefined } : splitName(c.name ?? ''))).filter((x) => x.family),
        year: a.publicationYear ?? undefined, years: a.publicationYear ? [a.publicationYear] : [],
        venue: arxiv ? 'arXiv' : typeof a.publisher === 'string' ? a.publisher : undefined, venueAlt: [],
        type: arxiv ? 'preprint' : (a.types?.resourceTypeGeneral ?? undefined),
        abstract: real(a.descriptions?.find((d) => d.descriptionType === 'Abstract')?.description), updates: [],
      }],
    };
  }

  /** Asks the DOI registry itself whether a DOI was ever registered, with any agency. */
  async doiRegistered(doi: string, meta: Meta): Promise<{ apiUrl: string; registered: boolean }> {
    const url = `https://doi.org/api/handles/${encodeDoi(doi)}`;
    const body = await this.http.get('doi.org', url, { ...meta, tool: 'doi_registry' });
    return { apiUrl: url, registered: body !== null && /"responseCode"\s*:\s*1\b/.test(body) };
  }

  async semanticScholar(query: string, meta: Meta): Promise<ToolResult> {
    const url = `https://api.semanticscholar.org/graph/v1/paper/search?query=${encodeURIComponent(query.slice(0, 300))}&limit=5&fields=title,year,authors,venue,externalIds,abstract,url`;
    const body = await this.http.get('semanticscholar', url, { ...meta, tool: 'semanticscholar' });
    if (!body) return { apiUrl: url, records: [] };
    const schema = z.object({
      data: z.array(z.object({
        paperId: z.string(), title: z.string().nullish(), year: z.number().nullish(), venue: z.string().nullish(), abstract: z.string().nullish(), url: z.string().nullish(),
        authors: z.array(z.object({ name: z.string().nullish() })).nullish(), externalIds: z.record(z.string(), z.unknown()).nullish(),
      })).nullish(),
    });
    const { data } = parseJson(schema, body, 'semanticscholar');
    return {
      apiUrl: url,
      records: (data ?? []).map((p) => {
        const doi = typeof p.externalIds?.DOI === 'string' ? normalizeDoi(p.externalIds.DOI) : undefined;
        return {
          source: 'semanticscholar' as const, id: p.paperId, apiUrl: url, url: doi ? `https://doi.org/${doi}` : (p.url ?? url), doi, title: stripMarkup(p.title ?? ''), altTitles: [],
          authors: (p.authors ?? []).flatMap((a) => (a.name ? [splitName(a.name)] : [])), year: p.year ?? undefined, years: p.year ? [p.year] : [],
          venue: real(p.venue), venueAlt: [], abstract: real(p.abstract), updates: [],
        };
      }),
    };
  }
}

export function parseArxiv(xml: string, apiUrl: string): SourceRecord[] {
  const parser = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true, isArray: (name) => name === 'entry' || name === 'author', parseTagValue: false });
  const text = z.preprocess((v) => (v && typeof v === 'object' ? (v as Record<string, unknown>)['#text'] : v), z.coerce.string());
  const entry = z.object({
    id: text, title: text, published: text, summary: text.optional(), doi: text.optional(), journal_ref: text.optional(),
    author: z.array(z.object({ name: text })).default([]),
  });
  const feed = (parser.parse(xml) as { feed?: { entry?: unknown[] } }).feed;
  if (!feed) throw new ToolError('arxiv: unexpected response', 'invalid', false);
  return (feed.entry ?? []).flatMap((raw) => {
    const e = entry.safeParse(raw);
    if (!e.success || /\/api\/errors/.test(e.data.id)) return [];
    const d = e.data;
    const id = d.id.replace(/^https?:\/\/arxiv\.org\/abs\//, '').replace(/v\d+$/, '');
    const year = Number(d.published.slice(0, 4)) || undefined;
    return [{
      source: 'arxiv' as const, id, apiUrl, url: `https://arxiv.org/abs/${id}`,
      doi: d.doi && d.doi !== 'undefined' ? normalizeDoi(d.doi) : `10.48550/arxiv.${id}`.toLowerCase(),
      title: stripMarkup(d.title), altTitles: [], authors: d.author.map((a) => splitName(a.name)), year, years: year ? [year] : [],
      venue: 'arXiv', venueAlt: d.journal_ref && d.journal_ref !== 'undefined' ? [d.journal_ref] : [], type: 'preprint',
      abstract: d.summary && d.summary !== 'undefined' ? stripMarkup(d.summary) : undefined, updates: [],
    }];
  });
}
