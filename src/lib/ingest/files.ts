/**
 * Turns uploaded files into text inside the browser. The file itself never leaves the device,
 * and the 4.5 MB request limit of Vercel functions does not apply to it.
 */
import { LIMITS } from '../config';
import type { DocFormat } from '../types';

export class FileError extends Error {
  constructor(readonly code: 'too_large' | 'unsupported' | 'empty' | 'unreadable') {
    super(code);
  }
}

interface TextItem {
  str: string;
  hasEOL: boolean;
  transform: number[];
  height: number;
}

/** Rebuilds lines and paragraph gaps from positioned text runs. */
export function itemsToText(items: TextItem[]): string {
  let out = '';
  let lastY: number | undefined;
  for (const item of items) {
    const y = item.transform[5] ?? 0;
    const h = item.height || 10;
    if (lastY !== undefined && item.str.trim() && Math.abs(lastY - y) > h * 0.6) {
      if (!out.endsWith('\n')) out += '\n';
      if (Math.abs(lastY - y) > h * 2.2) out += '\n';
    }
    out += item.str;
    if (item.hasEOL && !out.endsWith('\n')) out += '\n';
    if (item.str.trim()) lastY = y;
  }
  return out;
}

export async function pdfToText(data: Uint8Array): Promise<string> {
  const isNode = typeof window === 'undefined';
  const pdfjs = isNode ? await import('pdfjs-dist/legacy/build/pdf.mjs') : await import('pdfjs-dist');
  if (!isNode) pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  try {
    const pages: string[] = [];
    for (let i = 1; i <= Math.min(doc.numPages, 400); i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(itemsToText(content.items.filter((x) => 'str' in x) as TextItem[]));
    }
    // Page numbers on their own line would be glued to references.
    return pages.map((p) => p.replace(/^\s*\d{1,4}\s*$/gm, '')).join('\n');
  } finally {
    await task.destroy();
  }
}

export async function docxToText(data: ArrayBuffer): Promise<string> {
  const mammoth = await import('mammoth');
  const input = typeof window === 'undefined' ? { buffer: Buffer.from(data) } : { arrayBuffer: data };
  // HTML keeps the difference between numbered lists and plain paragraphs, raw text does not.
  const { value } = await mammoth.convertToHtml(input as { arrayBuffer: ArrayBuffer });
  return htmlToText(value);
}

export function htmlToText(html: string): string {
  return html
    .replace(/<ol[^>]*>([\s\S]*?)<\/ol>/gi, (_, inner: string) => {
      let n = 0;
      return inner.replace(/<li[^>]*>/gi, () => `\n${++n}. `).replace(/<\/li>/gi, '\n');
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h\d|li|tr|ul)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function fileToText(file: File): Promise<{ text: string; format: DocFormat }> {
  if (file.size > LIMITS.maxFileBytes) throw new FileError('too_large');
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  let text: string;
  let format: DocFormat = 'text';
  try {
    if (ext === 'pdf') text = await pdfToText(new Uint8Array(await file.arrayBuffer()));
    else if (ext === 'docx') text = await docxToText(await file.arrayBuffer());
    else if (['bib', 'tex', 'txt', 'md'].includes(ext)) {
      text = await file.text();
      if (ext === 'bib' || ext === 'tex') format = ext;
    } else throw new FileError('unsupported');
  } catch (error) {
    if (error instanceof FileError) throw error;
    console.error('File could not be read', error);
    throw new FileError('unreadable');
  }
  if (text.trim().length < 20) throw new FileError('empty');
  return { text, format };
}
