import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { initSync, parse } from '@retorquere/bibtex-parser';
import type { IngestedDoc, ParsedRef } from '../types';
import { findArxivId, findDoi, normalizeDoi, stripMarkup } from '../text/normalize';
import { assemble } from './text';

type Creator = { lastName?: string; firstName?: string; name?: string; prefix?: string };

const str = (v: unknown): string | undefined => {
  const s = Array.isArray(v) ? v.join(', ') : v === undefined || v === null ? '' : String(v);
  return stripMarkup(s).normalize('NFC') || undefined;
};

let ready = false;

/** The parser is a WebAssembly module. next.config.ts makes sure that the file is deployed. */
function loadParser() {
  if (ready) return;
  initSync({ module: readFileSync(join(process.cwd(), 'node_modules/@retorquere/bibtex-parser/dist/bibtex_parser_bg.wasm')) });
  ready = true;
}

export function ingestBibtex(input: string): IngestedDoc {
  loadParser();
  const lib = parse(input, { english: [] });
  const entries = lib.entries.map((entry) => {
    const f = entry.fields as Record<string, unknown>;
    const creators = (Array.isArray(f.author) ? f.author : []) as Creator[];
    const names = creators.map((c) => (c.lastName ? `${c.prefix ? `${c.prefix} ` : ''}${c.lastName}${c.firstName ? `, ${c.firstName}` : ''}` : (c.name ?? '')).normalize('NFC'));
    const authors = names.filter((n) => n && !/^others$/i.test(n));
    const eprint = str(f.eprint);
    const type = entry.type.toLowerCase();
    const doi = str(f.doi);
    const url = str(f.url);
    const parsed: ParsedRef = {
      authors,
      etAl: authors.length < names.length,
      title: str(f.title),
      year: Number(/\d{4}/.exec(str(f.year) ?? str(f.date) ?? '')?.[0]) || undefined,
      venue: str(f.journal) ?? str(f.journaltitle) ?? str(f.booktitle),
      volume: str(f.volume),
      issue: str(f.number) ?? str(f.issue),
      pages: str(f.pages)?.replace(/\s*[-–—]+\s*/g, '-'),
      doi: doi ? normalizeDoi(doi) : findDoi(url ?? ''),
      arxivId: findArxivId(`${str(f.journal) ?? ''} ${url ?? ''}`) ?? (eprint && /^\d{4}\.\d{4,5}/.test(eprint) ? eprint.replace(/v\d+$/, '') : undefined),
      url,
      kind: /book|thesis|manual|report/.test(type) && !/inbook|incollection|proceedings/.test(type) ? 'book' : /online|www|electronic/.test(type) || (type === 'misc' && url) ? 'web' : 'article',
      confidence: 1,
      parsedBy: 'bibtex',
    };
    const raw = [authors.join('; '), parsed.year && `(${parsed.year})`, parsed.title, parsed.venue, parsed.volume, parsed.pages, parsed.doi && `doi:${parsed.doi}`]
      .filter(Boolean).join('. ');
    return { label: entry.key, raw, parsed };
  });
  return assemble('', entries, input);
}
