# Devpost texts

**Title:** CiteSentry

**Tagline:** A team of agents that checks whether the sources in your bibliography are real, correct and not retracted.

## Inspiration

Language models invent references. The DOI looks right, the journal sounds right, and the article does not exist. I publish in academic journals, and I have seen how much time it takes to check a reference list by hand.

## What it does

You paste a paper or drop a PDF, DOCX, BibTeX or LaTeX file. CiteSentry checks each reference and gives it a status: Verified, Mismatch, Not found, Retracted or Not checked. For a mismatch it shows the wrong field and the correct value. For "Not found" it shows every search it made, with links to the API answers. With an LLM key it also compares the citing sentence with the abstract of the source. You can export a corrected bibliography in APA 7, IEEE or the Ukrainian standard ДСТУ 8302:2015.

## How we built it

It is a TypeScript application on Next.js. A Planner turns the document into a task graph, and our own Orchestrator runs it with bounded concurrency, retries, timeouts, circuit breakers and an LLM budget. Agents work with Crossref, OpenAlex, arXiv, DataCite and the DOI registry. All steps are streamed to the page, and a trace viewer shows the input and output of each one.

The main decision was to keep the LLM away from the verdict. Deterministic code compares API records with the citation and sets the status. The LLM splits unclear references, chooses the next search and checks claims, and a positive claim verdict needs an exact quote from the abstract.

## Challenges we ran into

- An API outage must not look like a fabricated source. "Not found" needs answers from two independent indexes, otherwise the status is "Not checked".
- Ukrainian journals are registered under Ukrainian, Russian, English or romanised names. Surnames needed their own transliteration rules, and Cyrillic journal names cannot be compared as text.
- The public APIs have strict limits. Crossref allows one list query per second without a contact address, so requests are queued, cached and joined.
- Vercel limits the request size to 4.5 MB, so files are parsed in the browser. This is also better for privacy.

## Accomplishments that we're proud of

- Evaluation on live APIs, with raw results in the repository. In deterministic mode, on a held-out set of 24 references, all statuses were correct. On the main set of 60, "Not found" had 100% precision and recall, and "Mismatch" had 100% precision and 93.3% recall (run of 2026-12-27, `eval/RESULTS.md`). The sets are small, and the main set was used to fix bugs: the first run had 91.7% accuracy.
- The application works without any LLM key and says clearly what is missing.

## What we learned

Most of the work is not in the prompts. It is in deciding what the system may say when a source is silent, and in making every answer traceable.

## What's next for CiteSentry

- Measure the quality of the claim check on a labelled set.
- Shared cache and rate limits for many users.
- More sources for books and theses.
- A larger evaluation set, labelled by several people.

## Built with

`typescript` `next.js` `react` `tailwindcss` `vercel` `groq` `gemini` `crossref` `openalex` `arxiv` `datacite` `zod` `server-sent-events` `vitest` `playwright`

## Links

- Live: https://citesentry.vercel.app
- Code: https://github.com/Kuzemskyi-Maksym/citesentry
- Video: (add the YouTube link)
