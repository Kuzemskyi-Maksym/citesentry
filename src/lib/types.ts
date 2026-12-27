export type DocFormat = 'text' | 'bib' | 'tex';

/** Fields as cited by the author of the document. Everything is optional: citations are messy. */
export interface ParsedRef {
  authors: string[];
  etAl: boolean;
  title?: string;
  year?: number;
  venue?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  doi?: string;
  arxivId?: string;
  url?: string;
  kind: 'article' | 'book' | 'web' | 'unknown';
  /** 0–1: how sure the parser is about the split into fields. */
  confidence: number;
  parsedBy: 'regex' | 'llm' | 'bibtex';
}

export interface RawRef {
  id: string;
  /** Number or key used inside the text, e.g. "7" or "lecun2015". */
  label: string;
  raw: string;
  parsed?: ParsedRef;
}

export interface CitingSentence {
  text: string;
  refIds: string[];
  suspicious: boolean;
}

export interface IngestedDoc {
  refs: RawRef[];
  sentences: CitingSentence[];
  warnings: Notice[];
  truncated: boolean;
}

export type NoticeCode =
  | 'llm_disabled'
  | 'llm_failed'
  | 'budget_exhausted'
  | 'prompt_injection'
  | 'source_down'
  | 'deadline'
  | 'truncated'
  | 'dangling_citation'
  | 'uncited_reference'
  | 'duplicate_reference';

export interface Notice {
  code: NoticeCode;
  detail: string;
  refId?: string;
}

export interface RecordAuthor {
  family: string;
  given?: string;
}

export type SourceName = 'crossref' | 'openalex' | 'arxiv' | 'datacite' | 'semanticscholar';

/** Normalised bibliographic record returned by any of the indexes. */
export interface SourceRecord {
  source: SourceName;
  id: string;
  /** Exact API request that returned the record. */
  apiUrl: string;
  /** Human readable landing page. */
  url: string;
  doi?: string;
  title: string;
  altTitles: string[];
  authors: RecordAuthor[];
  year?: number;
  years: number[];
  venue?: string;
  venueAlt: string[];
  volume?: string;
  issue?: string;
  pages?: string;
  publisher?: string;
  type?: string;
  abstract?: string;
  updates: IntegrityUpdate[];
  isRetracted?: boolean;
}

export interface IntegrityUpdate {
  type: string;
  label: string;
  doi?: string;
  date?: string;
  source: string;
}

export type FieldName = 'title' | 'authors' | 'year' | 'venue' | 'volume' | 'pages' | 'doi';

export interface FieldDiff {
  field: FieldName;
  cited: string;
  found: string;
  /** "error" changes the verdict, "note" is shown but does not. */
  severity: 'error' | 'note';
}

export interface MatchResult {
  sameWork: boolean;
  score: number;
  titleScore: number;
  authorScore: number | null;
  yearOk: boolean | null;
  venueScore: number | null;
  diffs: FieldDiff[];
}

export type RefStatus = 'verified' | 'mismatch' | 'not_found' | 'retracted' | 'unchecked';

export interface SearchAttempt {
  tool: string;
  query: string;
  apiUrl: string;
  outcome: 'match' | 'no_match' | 'empty' | 'error';
  hits: number;
  bestTitle?: string;
  bestScore?: number;
  error?: string;
  chosenBy: 'rule' | 'llm';
  reason: string;
}

export interface Resolution {
  record?: SourceRecord;
  match?: MatchResult;
  attempts: SearchAttempt[];
  /** The cited DOI exists but belongs to another work. */
  doiConflict?: { doi: string; title: string; url: string };
  /** DOI registry says the cited DOI was never registered. */
  doiUnregistered?: boolean;
}

export type ClaimVerdict = 'supports' | 'partially' | 'unrelated' | 'insufficient';

export interface ClaimCheck {
  sentence: string;
  verdict: ClaimVerdict;
  /** Always an exact substring of the abstract, checked in code. */
  quote?: string;
  rationale: string;
  model?: string;
  evidenceUrl?: string;
}

export interface Integrity {
  retracted: boolean;
  updates: IntegrityUpdate[];
  evidence: { source: string; url: string }[];
}

export interface RefReport {
  id: string;
  label: string;
  raw: string;
  parsed: ParsedRef;
  status: RefStatus;
  reason: string;
  score: number;
  record?: SourceRecord;
  diffs: FieldDiff[];
  attempts: SearchAttempt[];
  integrity?: Integrity;
  claims: ClaimCheck[];
  doiConflict?: Resolution['doiConflict'];
  suggestedDoi?: string;
  rechecked?: string;
}

export interface Bibliography {
  apa: string[];
  ieee: string[];
  dstu: string[];
}

export interface RunStats {
  total: number;
  byStatus: Record<RefStatus, number>;
  claims: Record<ClaimVerdict, number>;
  durationMs: number;
  llmCalls: number;
  llmTokens: number;
  apiCalls: number;
  cacheHits: number;
}

export interface Report {
  runId: string;
  createdAt: string;
  mode: 'full' | 'deterministic';
  models: string[];
  refs: RefReport[];
  notices: Notice[];
  bibliography: Bibliography;
  stats: RunStats;
}

export interface TraceEvent {
  seq: number;
  /** Milliseconds since the start of the run. */
  t: number;
  type:
    | 'run_start'
    | 'plan'
    | 'task_start'
    | 'task_end'
    | 'task_retry'
    | 'task_skip'
    | 'tool_call'
    | 'llm_call'
    | 'decision'
    | 'breaker'
    | 'notice'
    | 'ref_result'
    | 'report';
  agent: string;
  taskId?: string;
  refId?: string;
  tool?: string;
  status?: 'ok' | 'error' | 'fallback' | 'skipped';
  message?: string;
  input?: unknown;
  output?: unknown;
  durationMs?: number;
  attempt?: number;
}

export interface PlannedTask {
  id: string;
  agent: string;
  refId?: string;
  deps: string[];
}
