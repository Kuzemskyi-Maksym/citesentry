# AI disclosure

## Tools used in development

- **Claude Code** (Anthropic) wrote the code, tests, prompts, documentation, demo document and evaluation sets from the author's specification.
- The demo video was recorded by a script written with Claude Code. It has captions and no voice-over.

## Models inside the product

| Provider | Default model | Used for |
| --- | --- | --- |
| Groq | `openai/gpt-oss-120b` | Splitting unclear references, choosing the next search, claim check |
| Google Gemini | `gemini-3.8-flash`, then `gemini-3.6-flash`, `gemini-3.5-flash-lite` | The same tasks if Groq fails, and second opinions |

Models are used only if keys are set. They never decide whether a source exists. The published evaluation numbers come from runs without an LLM.

During development the LLM steps were also run on the demo document with a local open model (`qwen3:4b-instruct` in Ollama). That was a check that the steps work, not a measurement of quality. The local model is not part of the product. The same check was made on the live site with `openai/gpt-oss-120b` and `gemini-3.5-flash-lite` (2026-12-27).

## Checked by me

To be filled in by the author. Only things that were really checked are ticked.

- [ ] I ran the project locally
- [ ] I ran the unit tests and the end-to-end tests
- [ ] I ran the demo document on the live site and opened the evidence links
- [ ] I read the Verifier and the Orchestrator code
- [ ] I reviewed the labels in `eval/dataset.json` and `eval/holdout.json`
- [ ] I compared the numbers in the README with `eval/RESULTS.md`
- [ ] I checked several ДСТУ 8302:2015 entries by hand
- [ ] I watched the whole video
- [ ] I read the Devpost text
