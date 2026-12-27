import type { IngestedDoc } from '../types';
import { assemble, cleanText } from './text';

const ACCENTS: Record<string, string> = { "'": '\u0301', '`': '\u0300', '"': '\u0308', '^': '\u0302', '~': '\u0303', c: '\u0327', v: '\u030c', '=': '\u0304', '.': '\u0307', u: '\u0306', H: '\u030b' };

export function detex(s: string): string {
  return s
    .replace(/(?<!\\)%.*$/gm, '')
    .replace(/\\(['`"^~=.])\s*\{?\\?([a-zA-Zıi])\}?/g, (_, a: string, ch: string) => (ch + ACCENTS[a]).normalize('NFC'))
    .replace(/\\([cvuH])\s*\{([a-zA-Z])\}/g, (_, a: string, ch: string) => (ch + ACCENTS[a]).normalize('NFC'))
    .replace(/\\(?:url|href)\{([^}]*)\}/g, '$1')
    .replace(/\\newblock\b/g, ' ')
    .replace(/\\(?:emph|textit|textbf|textsc|texttt|text)\{([^{}]*)\}/g, '$1')
    .replace(/\\&/g, '&').replace(/~/g, ' ').replace(/---?/g, '–').replace(/``|''/g, '"')
    .replace(/\\[a-zA-Z]+\*?/g, ' ')
    .replace(/[{}]/g, '');
}

/** Reads \bibitem entries and \cite commands. A .tex file that uses an external .bib has no entries. */
export function ingestLatex(input: string): IngestedDoc {
  const text = input.replace(/\r\n?/g, '\n');
  const start = text.search(/\\begin\{thebibliography\}/);
  const list = start >= 0 ? text.slice(start) : '';
  const body = start >= 0 ? text.slice(0, start) : text;
  const entries = [...list.matchAll(/\\bibitem(?:\[[^\]]*\])?\{([^}]+)\}([\s\S]*?)(?=\\bibitem|\\end\{thebibliography\})/g)].map((m) => ({
    label: m[1]!.trim(),
    raw: detex(m[2]!).replace(/\s+/g, ' ').trim(),
  }));
  // Protect \cite commands, strip the rest of the markup.
  const cites: string[] = [];
  const guarded = body
    .replace(/^[\s\S]*?\\begin\{document\}/, '')
    .replace(/\\cite[a-z]*\*?(?:\[[^\]]*\])*\{[^}]+\}/gi, (m) => `@@${cites.push(m) - 1}@@`);
  const plain = detex(guarded).replace(/@@(\d+)@@/g, (_, i: string) => cites[Number(i)] ?? '');
  return assemble(cleanText(plain), entries, text);
}
