import type { DocFormat, IngestedDoc } from '../types';
import { ingestBibtex } from './bibtex';
import { ingestLatex } from './latex';
import { ingestText } from './text';

export function guessFormat(text: string): DocFormat {
  if (/^\s*@(article|book|inproceedings|misc|incollection|phdthesis|techreport|online|conference)\s*\{/im.test(text)) return 'bib';
  if (/\\begin\{(document|thebibliography)\}/.test(text)) return 'tex';
  return 'text';
}

export function ingest(text: string, format?: DocFormat): IngestedDoc {
  switch (format && format !== 'text' ? format : guessFormat(text)) {
    case 'bib':
      return ingestBibtex(text);
    case 'tex':
      return ingestLatex(text);
    default:
      return ingestText(text);
  }
}
