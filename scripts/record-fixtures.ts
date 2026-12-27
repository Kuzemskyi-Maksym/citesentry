/** Records public API answers for the demo document into tests/fixtures/demo.json. */
import { DEMO_TEXT } from '../src/lib/demo';
import { runCheck } from '../src/lib/pipeline';
import { fixtureFetch } from '../src/lib/tools/fixtures';

async function main() {
  const fetch = fixtureFetch('tests/fixtures/demo.json', 'record');
  const { report } = await runCheck({ text: DEMO_TEXT, fetch, transports: [] });
  fetch.save();
  console.log(report.stats.byStatus);
}
void main();
