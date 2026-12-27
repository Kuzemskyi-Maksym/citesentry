/**
 * Records the demo video and the screenshots from the live site.
 *   node scripts/video.mjs [url]
 * Deploy right before recording: a warm server cache would finish the run at once.
 * Needs ffmpeg. Numbers and test output on the slides are read or produced at record time.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';

const URL_LIVE = process.argv[2] ?? 'https://citesentry.vercel.app';
const REPO = 'github.com/Kuzemskyi-Maksym/citesentry';
const SHOTS = 'docs/screenshots';
const OUT = 'docs/video';
mkdirSync(SHOTS, { recursive: true });
const tmp = mkdtempSync(join(tmpdir(), 'citesentry-video-'));

const tests = spawnSync('npx vitest run --reporter=verbose', { shell: true, encoding: 'utf8' });
if (tests.status !== 0) throw new Error('Unit tests fail, the video would show a broken build');
const testLines = tests.stdout.replace(/\u001b\[[0-9;]*m/g, '').split('\n').filter((l) => /✓.*(retries, then|opens, blocks|backs off|budget is used|outage|exact characters|does not send the sentence|inside the reference|second opinion|same DOI once|one year of diff)|Tests |Test Files/.test(l)).map((l) => l.trim().slice(0, 118));

const latest = (suffix) => readdirSync('eval').filter((f) => new RegExp(`^results-\\d{4}-\\d\\d-\\d\\d${suffix}\\.json$`).test(f)).sort().at(-1);
const load = (suffix) => { const f = latest(suffix); return f ? JSON.parse(readFileSync(`eval/${f}`, 'utf8')) : null; };
const evals = [['Main set', load('-full') ?? load('-deterministic')], ['Held-out set', load('-holdout-full') ?? load('-holdout-deterministic')]].filter(([, r]) => r);
const pct = (v) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const slide = (title, body) => `<!doctype html><meta charset="utf-8"><style>
body{margin:0;background:#1d3fd1;color:#fff;font:30px/1.4 "Segoe UI",system-ui,sans-serif;padding:70px 110px}h1{font-size:60px;margin:0 0 36px;line-height:1.05}
table{border-collapse:collapse;width:100%}td,th{text-align:left;padding:13px 24px 13px 0;border-bottom:1px solid #fff6}pre{font:25px/1.5 Consolas,monospace;margin:0;white-space:pre-wrap}
.f{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}.f div{background:#fff;color:#15171e;border-radius:8px;padding:16px 20px;font-size:23px;line-height:1.3}.f b{display:block;font-size:28px}.w{grid-column:1/-1}.l{background:#ffe9a8!important}
</style><h1>${title}</h1>${body}`;
const ARCH = slide('How a run works', `<div class="f">
<div class="w"><b>Ingest → Planner</b>Text, PDF, DOCX, BibTeX or LaTeX becomes a task graph: one chain per reference</div>
<div class="w"><b>Orchestrator</b>Dependencies, bounded concurrency, retry with backoff and jitter, timeouts, circuit breakers, LLM budget</div>
<div class="l"><b>Extractor</b>Rules first, LLM for unclear entries</div><div class="l"><b>Resolver</b>Crossref, OpenAlex, arXiv, DataCite. LLM picks the next search</div><div><b>Verifier</b>Plain code. The only judge of existence</div><div><b>Integrity</b>Retractions and corrections</div>
<div class="l" style="grid-column:span 2"><b>Claim check</b>LLM verdict, valid only with an exact quote from the abstract</div><div><b>Critic</b>Finds contradictions, one re-check</div><div><b>Reporter</b>APA, IEEE, ДСТУ</div></div>
<p>Yellow: may use an LLM. White: deterministic code.</p>`);
const TESTS = slide('Unit and integration tests, no network', `<pre>${esc(testLines.join('\n'))}</pre>`);
const EVAL = slide('Evaluation', `<table><tr><th></th>${evals.map(([n, r]) => `<th>${n}, ${r.metrics.references} references</th>`).join('')}</tr>${[
  ['“Not found” precision / recall', (m) => `${pct(m.notFoundPrecision)} / ${pct(m.notFoundRecall)}`], ['“Mismatch” precision / recall', (m) => `${pct(m.mismatchPrecision)} / ${pct(m.mismatchRecall)}`],
  ['Average time per reference', (m) => `${m.secondsPerReference} s`], ['LLM calls', (m) => m.llmCalls], ['Run date, mode', (m, r) => `${r.startedAt.slice(0, 10)}, ${r.mode}`],
].map(([k, f]) => `<tr><td>${k}</td>${evals.map(([, r]) => `<td>${f(r.metrics, r)}</td>`).join('')}</tr>`).join('')}</table><p>Small sets, written and labelled with an AI assistant. The main set was used to fix bugs, so its numbers are optimistic. Books and web pages are out of scope.</p>`);
const LINKS = slide('CiteSentry', `<p style="font-size:44px">${URL_LIVE.replace('https://', '')}<br>${REPO}</p><p>Maksym Kuzemskyi, Igor Sikorsky Kyiv Polytechnic Institute</p>`);

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: tmp, size: { width: 1920, height: 1080 } }, colorScheme: 'light', locale: 'en-US' });
const page = await context.newPage();
const t0 = Date.now();
const cues = [];

const zoom = () => page.addStyleTag({ content: 'html{zoom:1.35} header h1{max-width:12ch}' });
async function shot(name) {
  await page.evaluate(() => document.getElementById('cap')?.style.setProperty('display', 'none'));
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await page.evaluate(() => document.getElementById('cap')?.style.removeProperty('display'));
}
/** Shows a caption, runs the action, and keeps the scene on screen for the given time. */
async function scene(seconds, text, action) {
  const start = Date.now();
  if (cues.length) cues.at(-1).end = start - t0;
  cues.push({ start: start - t0, text });
  if (!action?.slide) await caption(text);
  if (action) await action();
  await caption(text);
  await page.waitForTimeout(Math.max(0, seconds * 1000 - (Date.now() - start)));
}
/** Slides are local files: loading one takes milliseconds. */
function show(html) {
  const file = join(tmp, `slide-${cues.length}.html`);
  writeFileSync(file, html);
  return Object.assign(() => page.goto(pathToFileURL(file).href), { slide: true });
}
async function caption(text) {
  await page.evaluate((value) => {
    let el = document.getElementById('cap');
    if (!el) {
      el = Object.assign(document.createElement('div'), { id: 'cap' });
      el.style.cssText = 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);max-width:72%;width:max-content;background:#000d;color:#fff;font:600 24px/1.4 "Segoe UI",sans-serif;padding:12px 22px;border-radius:8px;z-index:99999;text-align:center;pointer-events:none';
      document.documentElement.append(el);
    }
    el.textContent = value;
  }, text);
}
const top = (sel) => page.locator(sel).first().evaluate((e) => window.scrollTo({ top: e.getBoundingClientRect().top + window.scrollY - 40, behavior: 'smooth' }));
const openRef = async (label) => {
  await page.locator(`[data-label="${label}"] summary`).click();
  await top(`[data-label="${label}"]`);
  await page.waitForTimeout(900);
};

await page.goto(URL_LIVE);
await zoom();
await page.waitForTimeout(600);
await shot('01-home');
await scene(8, 'AI assistants often invent references: DOIs that do not exist, mixed-up authors, wrong years.');
await scene(7, 'Reviewers and students check them by hand, one by one. CiteSentry does it with a team of agents.');
await scene(6, 'The demo document has 14 references. Some are correct, some have planted mistakes, three are invented.', async () => {
  await page.getByRole('button', { name: 'Try demo document' }).click();
});
await page.waitForTimeout(1500);
await shot('02-live-trace');
await scene(8, 'This is the live task graph. Each row is a reference, each cell is a task run by one agent.');
await scene(8, 'On the right are the tool calls to Crossref, OpenAlex, arXiv and DataCite, streamed as they happen.');
const usesLlm = (await (await fetch(`${URL_LIVE}/api/status`)).json()).llm.length > 0;
if (usesLlm) await scene(8, 'When a source is hard to find, an LLM picks the next search. It also compares claims with abstracts.');
await scene(3, 'If a provider asks to slow down, the orchestrator waits and tries again. The run does not fail.', async () => {
  await page.getByTestId('stats').waitFor({ timeout: 150_000 });
});
const hasClaims = (await page.getByTestId('claims').count()) > 0;
await scene(8, 'All real API answers. Each reference now has a status: Verified, Mismatch, Not found or Retracted.', () => top('[data-testid="results"]'));
await page.waitForTimeout(300);
await shot('03-results');
await scene(8, 'Mismatch: the AlphaFold paper is real, but the year is wrong. The report shows the cited and the correct value.', () => openRef('4'));
await shot('04-mismatch');
await scene(8, 'Not found: this DOI was never registered, and three indexes have no such title. Every search is listed with a link.', () => openRef('6'));
await scene(8, 'This one is trickier. The DOI is real, but it belongs to the 1953 article on the structure of DNA.', () => openRef('8'));
await scene(8, 'Retracted: the notice comes from Crossref and Retraction Watch, with its date and a link.', () => openRef('9'));
await shot('05-retracted');
if (hasClaims) {
  await scene(10, 'Claim check: does the source say what the sentence claims? A positive verdict needs an exact quote from the abstract.', async () => {
    await openRef('2');
    await top('[data-label="2"] [data-testid="claims"]');
    await page.waitForTimeout(800);
  });
  await shot('06-claim-check');
  await scene(8, 'CRISPR and phone batteries: the source is real, but it has nothing to do with the claim.', async () => {
    await openRef('12');
    await top('[data-label="12"] [data-testid="claims"]');
  });
} else {
  await scene(9, 'This run used no LLM. The site says so, skips the claim check, and still checks sources, metadata and retractions.', () => top('[data-testid="notices"]'));
}
await scene(9, 'The corrected bibliography is ready in APA 7, IEEE and the Ukrainian standard ДСТУ 8302:2015.', async () => {
  await top('[data-testid="export"]');
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /ДСТУ/ }).click();
});
await shot('07-export');
await scene(9, 'The trace viewer keeps every step: agent, tool, input, output, duration and number of attempts.', async () => {
  await page.locator('#trace-agent').selectOption('resolver');
  await top('[data-testid="trace"]');
  await page.waitForTimeout(1200);
  await page.getByTestId('trace').locator('summary').nth(1).click();
});
await shot('08-trace');
await scene(7.5, 'The main rule: an LLM never decides whether a source exists. Deterministic code compares API records and sets the status.', show(ARCH));
await scene(7, 'If an index is down, the breaker opens and other indexes take over. An outage gives “Not checked”, never “Not found”.');
await scene(7, 'Tests cover retry, timeouts, budget, circuit breaker, prompt injection and the exact-quote rule.', show(TESTS));
await scene(7.5, 'These numbers come from real runs. Raw results and the scripts are in the repository.', show(EVAL));
await scene(5, 'CiteSentry is open source under the MIT license. Thank you for watching.', show(LINKS));
cues.at(-1).end = Date.now() - t0;
const video = page.video();
await context.close();
await browser.close();

// The recorder starts a little earlier than our clock. Cut the blank start and move the captions with it.
const raw = await video.path();
const rawMs = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', raw], { encoding: 'utf8' })) * 1000;
const lead = Math.max(0, rawMs - cues.at(-1).end);
const zero = cues[0].start;
const stamp = (ms) => new Date(Math.max(0, ms - zero)).toISOString().slice(11, 23).replace('.', ',');
writeFileSync(`${OUT}/citesentry-demo.srt`, cues.map((c, i) => `${i + 1}\n${stamp(c.start)} --> ${stamp(c.end)}\n${c.text}\n`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-ss', String((lead + zero) / 1000), '-i', raw, '-c:v', 'libx264', '-crf', '22', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', '-movflags', '+faststart', `${OUT}/citesentry-demo.mp4`]);
console.log(`Done: ${Math.round((cues.at(-1).end - zero) / 1000)} s, cut ${Math.round(lead)} ms, claim scenes: ${hasClaims}`);
