/** Text normalisation and fuzzy matching. Pure functions, no I/O. */

const CYR: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y', і: 'i', ї: 'i', й: 'i',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch',
  ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia', ы: 'y', э: 'e', ё: 'e', ъ: '',
};

export const hasCyrillic = (s: string) => /[\u0400-\u04FF]/.test(s);

/** Ukrainian national transliteration (2010), simplified: word-initial є/ю/я/ї/й are folded later. */
export function transliterate(s: string): string {
  return [...s]
    .map((ch) => {
      const low = ch.toLowerCase();
      const out = CYR[low];
      if (out === undefined) return ch;
      return ch === low ? out : out.charAt(0).toUpperCase() + out.slice(1);
    })
    .join('');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function stripMarkup(s: string): string {
  const decode = (x: string) =>
    x
      .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => safeCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (_, d: string) => safeCodePoint(parseInt(d, 10)))
      .replace(/&([a-z]+);/gi, (m, n: string) => ENTITIES[n.toLowerCase()] ?? m);
  return decode(decode(s.replace(/<\/?[a-z][^>]*>/gi, ' '))).replace(/\s+/g, ' ').trim();
}

const safeCodePoint = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');

/** Lower case, no markup, no diacritics, no punctuation. Cyrillic letters are kept. */
export function normalize(s: string): string {
  return stripMarkup(s)
    .toLowerCase()
    .replace(/[\u02bc'’`ʼ]/g, '')
    .normalize('NFKD')
    // Keep the breve/diaeresis on Cyrillic й and ї, which are letters and not accents.
    .replace(/и\u0306/g, 'й')
    .replace(/і\u0308/g, 'ї')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss').replace(/ø/g, 'o').replace(/ł/g, 'l').replace(/đ/g, 'd').replace(/æ/g, 'ae')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function normalizeTitle(s: string): string {
  return normalize(
    stripMarkup(s)
      .replace(/^\s*(retracted( article)?|withdrawn|removed)\s*:\s*/i, '')
      .replace(/^\s*(retraction|retracted)[-–—]\s*/i, ''),
  );
}

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const usedB = new Array<boolean>(b.length).fill(false);
  const matchedA: string[] = [];
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (!usedB[j] && a[i] === b[j]) {
        usedB[j] = true;
        matchedA.push(a[i]!);
        break;
      }
    }
  }
  const m = matchedA.length;
  if (!m) return 0;
  const matchedB = [...b].filter((_, j) => usedB[j]);
  const transpositions = matchedA.filter((ch, i) => ch !== matchedB[i]).length / 2;
  const jaro = (m / a.length + m / b.length + (m - transpositions) / m) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/**
 * Token-set similarity, 0–1. Tokens are weighted by length, so "of" matters less than "convolutional".
 * Longer tokens may differ slightly (typos, word endings), which is where Jaro–Winkler is used.
 */
export function tokenSimilarity(a: string, b: string): number {
  const ta = a.split(' ').filter(Boolean);
  const tb = b.split(' ').filter(Boolean);
  if (!ta.length || !tb.length) return 0;
  const free = [...tb];
  let shared = 0;
  for (const t of ta) {
    let at = free.indexOf(t);
    let sim = 1;
    if (at < 0 && t.length >= 5) {
      free.forEach((u, i) => {
        const s = u.length >= 5 ? jaroWinkler(t, u) : 0;
        if (s >= 0.93 && (at < 0 || s > sim)) {
          at = i;
          sim = s;
        }
      });
    }
    if (at >= 0) {
      shared += (t.length + free[at]!.length) * sim;
      free.splice(at, 1);
    }
  }
  const total = ta.join('').length + tb.join('').length;
  return shared / total;
}

/** Collapses competing Cyrillic romanisations (Kuzemskyi / Kuzemsky / Кузємський) to one skeleton. */
export function foldName(s: string): string {
  return transliterate(normalize(s))
    .replace(/shch|sch/g, 's').replace(/zh/g, 'z').replace(/ch|tch/g, 'c').replace(/sh/g, 's').replace(/kh/g, 'h')
    .replace(/ts|tz/g, 'c').replace(/w/g, 'v').replace(/g/g, 'h').replace(/[yj]/g, 'i').replace(/i+/g, 'i')
    .replace(/i(?=[aeou])/g, '').replace(/(.)\1/g, '$1');
}

export function sameSurname(a: string, b: string): boolean {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  if (na === nb || jaroWinkler(na, nb) >= 0.94) return true;
  // Double surnames and particles: "van der Maaten" vs "Maaten", "Smith-Jones" vs "Smith".
  const pa = na.split(' ').filter((t) => t.length > 3);
  const pb = nb.split(' ').filter((t) => t.length > 3);
  if ((na.includes(' ') || nb.includes(' ')) && pa.some((t) => pb.includes(t))) return true;
  const slavic = /(sk[yi]+|sk[iy]?y|enko|uk|iuk|yuk|chuk|ov|ova|ev|eva|iv|yi|yy|ii|ko|ak|yk|in|yn)$/;
  const mayBeRomanised = hasCyrillic(a) || hasCyrillic(b) || (slavic.test(na) && slavic.test(nb));
  return mayBeRomanised && jaroWinkler(foldName(a), foldName(b)) >= 0.92;
}

export const normalizeDoi = (doi: string) =>
  doi
    .trim()
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;:\s]+$/, '')
    .toLowerCase();

const DOI_RE = /\b10\.\d{4,9}\/[^\s"<>]+/i;

export function findDoi(text: string): string | undefined {
  let doi = DOI_RE.exec(text)?.[0];
  if (!doi) return undefined;
  doi = doi.replace(/[.,;:]+$/, '');
  // Drop closing brackets that were opened outside of the DOI, but keep "(97)11096-0".
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
    while (doi.endsWith(close) && doi.split(close).length > doi.split(open).length) doi = doi.slice(0, -1);
  }
  return normalizeDoi(doi);
}

export function findArxivId(text: string): string | undefined {
  return (
    /arxiv(?:\.org\/(?:abs|pdf)\/|[:\s.]\s*)(\d{4}\.\d{4,5})(?:v\d+)?/i.exec(text)?.[1] ??
    /arxiv(?:\.org\/(?:abs|pdf)\/|[:\s]\s*)([a-z-]+(?:\.[A-Z]{2})?\/\d{7})/i.exec(text)?.[1]
  );
}
