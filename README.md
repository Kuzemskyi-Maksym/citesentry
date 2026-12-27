# CiteSentry

**A multi-agent system that checks a bibliography: does each source exist, are its metadata right, has it been retracted, and does it support the sentence that cites it.**

[Live demo](https://citesentry.vercel.app) · [Architecture & Setup Summary](docs/ARCHITECTURE.md) · [Evaluation](eval/RESULTS.md) · [Video](docs/video/citesentry-demo.mp4)

![Results of the demo document](docs/screenshots/03-results.png)

Built for the Zyrelyx Global AI Hackathon, December 2026.

## Problem

Language models invent references: DOIs that do not exist, mixed-up authors, wrong years. Such references end up in papers and theses. Reviewers and editors check them by hand, one DOI at a time.

CiteSentry reads a paper (text, PDF, DOCX, BibTeX or LaTeX) and gives every reference a status with evidence:

| Status | Meaning |
| --- | --- |
| Verified | The record was found and the metadata agree |
| Mismatch | The work exists, but the year, authors, title, journal or DOI differ. The correct value is shown |
| Not found | At least two independent indexes answered and none has the work |
| Retracted | A retraction notice is registered. Corrections and expressions of concern are listed too |
| Not checked | Web pages, unindexed books, or too few indexes answered |

With an LLM key it also compares each citing sentence with the abstract: supports, partly supports, unrelated, or not enough evidence. The corrected bibliography can be exported in APA 7, IEEE and ДСТУ 8302:2015, the report as Markdown or JSON. The interface is in English and Ukrainian.

## How it works

```mermaid
flowchart TD
  I[Ingest: text, PDF, DOCX, .bib, .tex] --> P[Planner: builds the task graph]
  P --> O{{Orchestrator: DAG, concurrency, retry, breakers, budget, trace}}
  O --> E[Extractor: rules + LLM]
  E --> R[Resolver: ReAct loop over Crossref, OpenAlex, arXiv, DataCite]
  R --> V[Verifier: deterministic]
  R --> G[Integrity: retractions, corrections]
  R --> C[Claim check: LLM + exact quote]
  V --> K[Critic: contradictions, one re-check]
  G --> K
  C --> K
  K -. re-run .-> O
  K --> T[Reporter: statuses, statistics, bibliography]
```

The Extractor, the Resolver and the Claim check can use an LLM. The Planner, the Verifier, Integrity, the Critic and the Reporter are deterministic code. A plan or a verdict has to be repeatable, so there is no model in those places.

## Engineering decisions

1. **An LLM never decides whether a source exists.** [`verifier.ts`](src/lib/verify/verifier.ts) compares API records with the citation: fuzzy titles (token similarity with Jaro–Winkler), surnames with Ukrainian–Latin transliteration, year ±1, journal abbreviations. The LLM may split a messy string, choose the next search and judge a claim.
2. **Every verdict has evidence.** Each search keeps its API request. A positive claim verdict needs a quote that is an exact substring of the abstract. Code checks this and drops the verdict otherwise.
3. **Graceful degradation.** Without an LLM the parser uses rules, the Resolver follows a fixed order, the claim check is off, and the page says so. If an index is down, the others are used. "Not found" needs answers from two indexes, so an outage never looks like a fabrication.
4. **Cache and idempotency.** Equal requests are joined while in flight and cached in an LRU with a TTL. One DOI is fetched once per run. Model answers are cached only for the built-in demo document, and the trace marks them as `cache`.
5. **Observability.** Every task, tool call, model answer and decision is a trace event, streamed over SSE. The Trace viewer shows input, output, duration and attempts, and exports JSON.
6. **Prompt injection.** Document text goes to a model only as escaped JSON data. Sentences that give orders to an AI are never sent, and the report shows a warning. The structure is the main defence: no model output can set a status.
7. **Limits.** 10 MB per file, 150 references per run, a rate limit per IP, an LLM budget per run, a run deadline. PDF and DOCX files are parsed in the browser and never uploaded. Nothing is stored on the server after the answer, except the cache of public API responses and of model answers about the demo document.

Details, including error handling, are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Evaluation

Live run on 2026-12-27 in **deterministic mode (no LLM)**. Full tables, errors and method: [eval/RESULTS.md](eval/RESULTS.md).

| Metric | Main set (60) | Held-out set (24) |
| --- | --- | --- |
| "Not found" precision / recall | 100.0% / 100.0% | 100.0% / 100.0% |
| "Mismatch" precision / recall | 100.0% / 93.3% | 100.0% / 100.0% |
| Correct references accepted | 100.0% | 100.0% |
| Average time per reference | 2.36 s | 2.93 s |
| LLM calls | 0 | 0 |

Read these numbers with care:

- The first run on the main set, before any fix, had 91.7% accuracy. Its errors were used to improve the code, so the main set is a development set.
- The held-out set was written after those fixes, but it is small: 24 references.
- Both sets were written and labelled with an AI assistant and contain mostly well-known articles.
- The quality of the claim check has **not** been measured.

## Run locally

Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # optional, all keys are optional
npm run dev                  # http://localhost:3000
```

`npm run models` shows which configured LLM models your keys can use. `npm run check -- paper.txt` checks a file from the command line.

### Public API

```bash
curl -X POST https://citesentry.vercel.app/api/v1/check \
  -H 'Content-Type: application/json' \
  -d '{"text": "References\n[1] LeCun Y., Bengio Y., Hinton G. Deep learning. Nature. 2015. DOI: 10.1038/nature14539"}'
```

The answer is `{"report": {...}}`. `format` may be `text`, `bib` or `tex` and is detected if missing. Add `?trace=1` for the event log. Limit: 12 runs per 10 minutes from one IP.

## Tests

```bash
npm test                              # unit and integration tests, no network
npm run lint
npx playwright install chromium       # once
npm run build && npm run test:e2e     # demo document against recorded API answers, desktop and phone
npm run eval                          # live evaluation; add -- --holdout for the second set
```

## Limitations

- "Not found" means that the indexes have no such work. Books, theses, reports and local journals without DOIs are often missing there.
- A wrong year is not reported if it differs by one, because online and print dates often do.
- Wrong volume or page numbers are shown as minor notes and do not change the status.
- Journal names in Cyrillic are not compared: the same journal is registered under Ukrainian, Russian, English or romanised names.
- The claim check sees only the abstract. Many records have no open abstract.
- Titles deposited in capitals are turned into sentence case, so proper names in them lose the capital letter.
- Scanned PDFs without a text layer and complex two-column layouts may not be parsed well.
- The rate limit and the cache live in the memory of one server instance.
- The live site uses free model quotas. When several runs start within a minute, a run may take up to two minutes, and some claim checks may end as "not enough evidence". Statuses do not depend on this.
- OpenAlex has a small free daily search quota per IP without a key. When it is used up, Crossref and arXiv remain.

## Third-party components

| Component | Use | License |
| --- | --- | --- |
| Next.js, React, Tailwind CSS | Web application | MIT |
| zod, p-limit | Validation, concurrency | MIT |
| lru-cache | Cache | BlueOak-1.0.0 |
| pdfjs-dist | PDF text | Apache-2.0 |
| mammoth | DOCX text | BSD-2-Clause |
| @retorquere/bibtex-parser | BibTeX | ISC |
| @citation-js/core, plugin-csl | APA and IEEE output | MIT |
| [ieee.csl](https://github.com/citation-style-language/styles) | IEEE style | CC BY-SA 3.0 |
| fast-xml-parser | arXiv feed | MIT |
| Onest, JetBrains Mono | Fonts | OFL 1.1 |
| Vitest, Playwright, ESLint, TypeScript, tsx, docx | Development | see packages |

Data: [Crossref](https://www.crossref.org) (including Retraction Watch data), [OpenAlex](https://openalex.org), [arXiv](https://arxiv.org), [DataCite](https://datacite.org), the [DOI registry](https://www.doi.org), optionally [Semantic Scholar](https://www.semanticscholar.org). Thank you to arXiv for use of its open access interoperability.

Models, if keys are set: Groq and Google Gemini through their APIs.

## AI disclosure

The code, tests, documentation and evaluation sets were written with Claude Code. See [docs/ai-disclosure.md](docs/ai-disclosure.md).

## License

[MIT](LICENSE) © 2026 Maksym Kuzemskyi. `src/lib/format/ieee-csl.ts` contains the IEEE citation style under CC BY-SA 3.0.
