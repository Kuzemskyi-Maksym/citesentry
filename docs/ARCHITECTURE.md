# Architecture & Setup Summary

## Design

A run is a graph of small tasks. The Planner writes it as plain data, and the Orchestrator executes it. For each reference:

```
extract ─► resolve ─┬─► verify
                    ├─► integrity
                    └─► claim        (only with an LLM and a citing sentence)
then, for the whole run:  critic ─► up to one re-check per reference ─► report
```

| Part | File |
| --- | --- |
| Ingest | `src/lib/ingest/` |
| Orchestrator: graph, resilience, trace | `src/lib/orchestrator/` |
| Agents | `src/lib/agents/` |
| Verifier | `src/lib/verify/verifier.ts` |
| API tools, cache, rate limits | `src/lib/tools/` |
| LLM client | `src/lib/llm/client.ts` |
| Output styles | `src/lib/format/` |
| Wiring of one run | `src/lib/pipeline.ts` |
| HTTP: `POST /api/check` (SSE), `POST /api/v1/check` (JSON), `GET /api/status` | `src/app/api/` |

The core does not import Next.js. The web routes, the command line tool, the tests and the evaluation call the same `runCheck()`.

## Agents and tools

| Agent | LLM | What it does |
| --- | --- | --- |
| Planner | no | Chooses the steps for each reference. Leaves out the claim check if there is no LLM or no citing sentence |
| Extractor | sometimes | Rules for APA, IEEE, Vancouver, ДСТУ and ГОСТ layouts. The LLM is asked only if the rules are not confident. Fields that are not in the source string are dropped |
| Resolver | sometimes | Identifier lookup, then at most four searches per pass. After the first failed search the LLM may choose the next tool and query |
| Verifier | no | Decides whether a record is the cited work, and lists the differences |
| Integrity | no | Merges notices from Crossref (publisher and Retraction Watch) and the OpenAlex retraction flag |
| Claim check | yes | Verdict and quote from the abstract |
| Critic | no (rules) | Asks for one re-check: a near miss, an index that did not answer, or a real source with an "unrelated" claim. The second opinion goes to the other provider if there is one |
| Reporter | no | Statuses, statistics, bibliography |

Resolver tools: `crossref_doi`, `crossref_search`, `openalex_doi`, `openalex_search`, `arxiv`, `datacite_doi`, `doi_registry`, and `semanticscholar` if `SEMANTIC_SCHOLAR=1`.

### How the Verifier decides

- Titles are normalised (case, markup, diacritics, "RETRACTED:" prefixes) and compared as weighted token sets. Jaro–Winkler allows small spelling differences inside a word.
- An equal title is enough only together with authors, year or DOI, or if the title is long and specific.
- A reworded title is accepted if the DOI, or the authors and the year, agree. It is then reported as a mismatch.
- Surnames are compared after transliteration to one skeleton, so Кузємський, Kuzemskyi and Kuzemsky are equal.
- A DOI that points to another work is not trusted. The search goes on by title.

## Integrations

| Service | Key | Notes |
| --- | --- | --- |
| Crossref | no | One request at a time; list queries at most one per second. `CROSSREF_MAILTO` adds a contact to the User-Agent |
| OpenAlex | optional | DOI lookups are free, searches use a daily quota. That is why Crossref is asked first |
| arXiv | no | One request per three seconds, as arXiv asks |
| DataCite, doi.org | no | DOIs outside Crossref; whether a DOI was ever registered |
| Groq | `GROQ_API_KEY` | First provider. Default model `openai/gpt-oss-120b` |
| Gemini | `GEMINI_API_KEY` | Second provider. Default model `gemini-3.8-flash` |

The LLM client calls `GET /models` of a provider and takes the first model from the configured list that is really available. A model that times out or answers 5xx is put aside for five minutes, so the retry goes to the next model. Answers about the built-in demo document are cached per instance for a day, because free model quotas are small. Answers about user documents are never cached.

## Error handling

| Problem | Reaction |
| --- | --- |
| Timeout, network error, 5xx, 429 | Up to 3 attempts, exponential backoff with jitter. `Retry-After` is respected; if it is too long, the step falls back at once |
| 429 from a model provider | The next configured model of that provider is used, because limits are counted per model. If all are limited, the waiting calls pause for the announced time. Up to 5 attempts, then the other provider |
| Four failures in a row | The circuit breaker of that index opens for 20 s, then lets one probe through |
| OpenAlex quota used up | The breaker opens at once |
| Wrong JSON from a model | One repair prompt with the schema error, then the other provider, then the deterministic fallback |
| LLM budget used up (80 calls or 120,000 tokens) | Rules take over, the report says so |
| Fewer than two indexes answered | "Not checked" instead of "Not found" |
| A task fails completely | Its dependants are skipped, other references go on |
| 270 s deadline | The report is built from what is known, the rest is "Not checked" |
| Client disconnects | The run is aborted |

Rate limits, timeouts and retries belong to single requests, so waiting in a queue does not count as a timeout.

## Security

- Document text is untrusted. It reaches a model only as JSON inside a marked block, with `<` escaped.
- Suspicious sentences (English and Ukrainian patterns) are not sent to the claim check, and the user sees a warning. Patterns can be avoided by a clever attacker, so they are only the second line.
- The first line is the structure: a model answer cannot set a status, and positive claim verdicts need a real quote. A model could still be misled about "unrelated" or about which passage matters.
- Files are parsed in the browser. Requests are validated with zod and limited in size and rate. Keys stay on the server and are removed from evidence links and traces.
- The page renders all document and API text as text, never as HTML.

## How to run

```bash
npm install
cp .env.example .env.local   # optional
npm run dev
```

Without keys the application starts in deterministic mode.

## How to test

```bash
npm test
npm run lint
npx playwright install chromium
npm run build && npm run test:e2e
npm run eval
```

Unit and integration tests use fake APIs and fake models. The end-to-end test replays `tests/fixtures/demo.json`, recorded from the real APIs with `npm run fixtures:record`.

### Demo document

`src/lib/demo.ts` contains 14 references:

| References | Planted feature | Expected |
| --- | --- | --- |
| 1, 2, 3, 10, 11, 13, 14 | none | Verified |
| 4 | year 2018 instead of 2021 | Mismatch |
| 5 | wrong authors | Mismatch |
| 12 | wrong journal; the sentence in the text has nothing to do with the article | Mismatch, claim "unrelated" |
| 6 | invented, DOI not registered | Not found |
| 7 | invented, no DOI | Not found |
| 8 | invented, uses the DOI of reference 13 | Not found |
| 9 | real retracted article | Retracted |

## How to deploy

```bash
npx vercel deploy --prod
npx vercel env add GROQ_API_KEY production      # optional
npx vercel env add GEMINI_API_KEY production    # optional
```

`POST /api/check` streams its answer and sets `maxDuration = 300`. Deploy again after changing variables.

## Scaling

The functions keep no state between requests, so instances can be added freely. The cache, the outgoing rate limits and the limit per IP are per instance. With many users these should move to a shared store such as Redis, because the public APIs count requests per IP. This is not implemented.
