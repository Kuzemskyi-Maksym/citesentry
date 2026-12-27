# Video script

Target length 2:30–3:00. `scripts/video.mjs` records it from the live site and burns in the captions from its own scene list. This file describes the plan; the exact captions with times are in `citesentry-demo.srt`.

| Part | Time | On screen | Message |
| --- | --- | --- | --- |
| Problem | 0:00–0:15 | Home page | AI assistants invent references. Reviewers check them by hand, one DOI at a time. |
| Demo | 0:15–2:15 | "Try demo document", live task graph, statuses, Mismatch diff, Not found with searches, Retracted, claim check, export in ДСТУ 8302:2015 | Every verdict has a link to an API record. |
| Engineering | 2:15–2:46 | Trace viewer, architecture diagram, unit test run | Task graph with retry, circuit breaker and budget. Code, not the LLM, decides whether a source exists. |
| Numbers and limits | 2:46–2:54 | Table from `eval/` | Real numbers with their date, and the limits of the test sets. |
| Links | 2:54–2:59 | Live address and repository | |

The claim check scene appears only when the live site has an LLM key. Without a key the video shows the deterministic mode and says so.
