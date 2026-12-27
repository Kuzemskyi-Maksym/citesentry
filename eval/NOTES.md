## Notes on method

- The references were written and labelled by Claude Code (an AI coding assistant) while the project was being built. **The author has not reviewed the labels by hand yet.** Each row in [`dataset.json`](./dataset.json) and [`holdout.json`](./holdout.json) names the planted mistake or the special feature.
- **Main dataset, 60 references.** The very first run (2026-12-27, deterministic mode, before any fix) had 91.7% accuracy: 55 of 60. The five errors led to general fixes in the parser and the verifier: a quoted publisher name taken for a title, an institution listed as the first author, Cyrillic journal names compared as strings, and a badly reworded title with a matching DOI. So the numbers for this set are **development results** and are too optimistic.
- **Held-out set, 24 references.** Written after those fixes. The code was not changed because of its results.
- `error-11` cites 1971 instead of 1970. The verifier accepts a difference of one year on purpose, because "online first" and print dates often differ. The error is expected and stays in the set.
- [`fabricated-check.json`](./fabricated-check.json) holds a separate check that the 22 invented references do not exist: no DOI among them is registered, and OpenAlex has no title match. It was made by [`check-fabricated.ts`](./check-fabricated.ts), which does not use the verifier.
- Both sets are small and lean towards well-known articles. Results for books, theses and web pages will be worse, see "Limitations" in the README.
