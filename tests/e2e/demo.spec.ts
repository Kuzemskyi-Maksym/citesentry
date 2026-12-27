import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { minimalPdf } from '../pdf';

test('demo document goes through the whole pipeline', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('mode')).toContainText('without LLM');
  await page.getByRole('button', { name: 'Try demo document' }).click();
  await expect(page.getByTestId('stats')).toContainText('14 references', { timeout: 45_000 });

  const statuses = await page.getByTestId('ref').evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.status));
  expect(statuses).toEqual(['verified', 'verified', 'verified', 'mismatch', 'mismatch', 'not_found', 'not_found', 'not_found', 'retracted', 'verified', 'verified', 'mismatch', 'verified', 'verified']);
  await expect(page.getByTestId('notices')).toContainText('No LLM is available');

  await page.getByTestId('filter-mismatch').click();
  await expect(page.getByTestId('ref')).toHaveCount(3);
  await page.locator('[data-label="4"] summary').click();
  await expect(page.locator('[data-label="4"]').getByTestId('diff')).toContainText('2021');
  await page.getByTestId('filter-retracted').click();
  await page.locator('[data-label="9"] summary').click();
  await expect(page.locator('[data-label="9"]').getByTestId('integrity')).toContainText('Retraction');

  await page.getByRole('button', { name: /ДСТУ/ }).click();
  await expect(page.getByTestId('bibliography')).toContainText('та ін. Aerospace');
  for (const [button, check] of [['Report .json', (s: string) => JSON.parse(s).refs.length === 14], ['Report .md', (s: string) => s.includes('## [6] Not found')]] as const) {
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: button }).click()]);
    expect(check(readFileSync(await file.path(), 'utf8'))).toBe(true);
  }

  await page.locator('#trace-agent').selectOption('resolver');
  await page.getByTestId('trace').locator('summary').first().click();
  await expect(page.getByTestId('trace')).toContainText('api.crossref.org');

  await page.getByRole('button', { name: 'УК' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('список літератури');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('список літератури');
  await expect(page.getByText('Попередні перевірки')).toBeVisible();

  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('files and bad input', async ({ page }) => {
  await page.goto('/');
  const file = page.locator('#file');
  await file.setInputFiles({ name: 'paper.pdf', mimeType: 'application/pdf', buffer: Buffer.from(minimalPdf(['References', '[1] Smith J. First long title. Journal. 2010. P. 1-2.'])) });
  await expect(page.locator('#doc')).toHaveValue(/First long title/);
  await file.setInputFiles({ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from('x') });
  await expect(page.locator('form').getByRole('alert')).toContainText('not supported');
  await page.locator('#doc').fill('This text has no reference list at all.');
  await page.getByRole('button', { name: 'Check references' }).click();
  await expect(page.getByRole('main').getByRole('alert')).toContainText('No references were found');
});

test('public API', async ({ request }) => {
  const bib = '@article{lecun, author={LeCun, Yann and Bengio, Yoshua and Hinton, Geoffrey}, title={Deep learning}, journal={Nature}, year={2015}, doi={10.1038/nature14539}}';
  const ok = await request.post('/api/v1/check', { data: { text: bib, format: 'bib' } });
  expect((await ok.json()).report.refs[0]).toMatchObject({ label: 'lecun', status: 'verified' });
  expect((await request.post('/api/v1/check', { data: { text: 1 } })).status()).toBe(400);
  expect((await request.post('/api/v1/check', { data: { text: 'Nothing here to check, sorry.' } })).status()).toBe(422);
});
