import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { exportResults } from '../../src/core/results';
import { AKI, BEN, FINGERPRINT, TRANSITIONS } from '../core/example';
import { site } from '../core/make';
import { test } from './fixtures';
import { graphRow, launchApp, seed, tempDir } from './helpers';

/** What the next open or save dialog returns. */
const dialogReturns = (app: ElectronApplication, ...paths: string[]) => app.evaluate((_electron, json) => {
  process.env.TDA_TEST_DIALOG_PATHS = json;
}, JSON.stringify(paths));

const marked = ({ screens, answers, status }: typeof AKI, name = 'shop') =>
  ({ name, fingerprint: FINGERPRINT, transitions: TRANSITIONS, screens, answers, status });

/** Exports from a data folder of its own, the way one annotator does. */
async function exportFrom(annotator: string, graphs: Parameters<typeof seed>[1], out: string): Promise<void> {
  const dataDir = seed('http://shop.test', graphs, { examples: { '/item/{id}': '/item/7' } });
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ annotator }));
  const { app, page } = await launchApp({ dataDir, files: [out] });
  await page.getByRole('button', { name: 'Export results' }).first().click();
  await expect(page.getByRole('status')).toContainText(`to ${out}`);
  await app.close();
}

const cells = (page: Page, table: string, first: string) =>
  page.getByRole('table', { name: table }).getByRole('row').filter({ hasText: first }).getByRole('cell');

test('two people export, and combining shows the numbers worked out by hand and saves the CSV', async () => {
  const dir = tempDir();
  const [aki, ben, csv, bad] = ['aki.tdresults.json', 'ben.tdresults.json', 'all.csv', 'bad.json'].map((f) => join(dir, f));
  await exportFrom('Aki', [marked(AKI)], aki);
  await exportFrom('Ben', [marked(BEN)], ben);
  expect(readFileSync(aki, 'utf8')).not.toContain('/item/7');
  writeFileSync(bad, '{');

  const { app, page } = await launchApp({ dataDir: seed('http://shop.test', [marked(AKI)]) });
  await page.getByRole('button', { name: 'Combine results' }).click();
  await expect(page.getByRole('button', { name: 'Save answers' })).toBeDisabled();
  await dialogReturns(app, aki);
  await page.getByRole('button', { name: 'Add results files' }).click();
  await expect(page.getByRole('region', { name: 'shop' })).toContainText('Only one person has this graph');
  // more files, one of them chosen before
  await dialogReturns(app, ben, aki, bad);
  await page.getByRole('button', { name: 'Add results files' }).click();

  await expect(page.getByRole('table', { name: 'Files' }).getByRole('row')).toHaveCount(3);
  await expect(cells(page, 'Scores for shop', 'Aki')).toHaveText(['Akidone', '33% (2 of 6)', '88% (7 of 8)', '71% (5 of 7)',
    '67% (2 of 3)', '50% (2 of 4)', '2 transitions1 screen', '1 transition0 screens']);
  await expect(cells(page, 'Scores for shop', 'Ben')).toHaveText(['Benin progress', '80% (4 of 5)', '100% (8 of 8)',
    '100% (7 of 7)', '80% (4 of 5)', '100% (3 of 3)1 screen has no answer to Right unit?',
    '1 transition0 screens', '3 transitions2 screens']);
  await expect(cells(page, 'Agreement on shop', 'Aki and Ben'))
    .toHaveText(['Aki and Ben', '60% (3 of 5)', '0.38', '75% (3 of 4)', '0.00']);
  await expect(page.getByRole('region', { name: 'Problems' }).getByRole('listitem')).toHaveText(['bad.json: not valid JSON.']);

  // kept while the app runs
  await page.getByRole('button', { name: '← My graphs' }).click();
  await expect(graphRow(page, 'shop')).toBeVisible();
  await page.getByRole('button', { name: 'Combine results' }).click();
  await expect(cells(page, 'Agreement on shop', 'Aki and Ben')).toHaveCount(5);

  await dialogReturns(app, csv);
  await page.getByRole('button', { name: 'Save answers' }).click();
  await expect(page.getByRole('status')).toHaveText(`Saved to ${csv}`);
  const text = readFileSync(csv, 'utf8');
  expect(text.startsWith('\uFEFFgraph,fingerprint,annotator,kind,')).toBe(true);
  expect(text.trimEnd().split('\r\n')).toHaveLength(1 + 2 * (5 + 9));
  expect(text).toContain(',Ben,transition,3,/a,/d,,,yes,yes,no,wrong,wrong_step,,,2026-12-01T10:00:00.000Z\r\n');

  const scoresCsv = join(dir, 'scores.csv');
  await dialogReturns(app, scoresCsv);
  await page.getByRole('button', { name: 'Save scores' }).click();
  await expect(page.getByRole('status')).toHaveText(`Saved to ${scoresCsv}`);
  expect(readFileSync(scoresCsv, 'utf8')).toContain(',agreement,Aki,Ben,,transition_kappa,0.3750,,,\r\n');

  await page.getByRole('button', { name: 'Start over' }).click();
  await expect(page.getByRole('table')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save answers' })).toBeDisabled();
  await app.close();
});

test('ticked graphs are exported even when skipped or removed, all graphs without those', async () => {
  const out = join(tempDir(), 'out.json');
  const one = (name: string, extra = {}) => ({ name, transitions: TRANSITIONS, ...extra });
  const dataDir = seed('http://shop.test', [one('plain'), one('later', { status: 'skipped' }), one('gone', { hidden: true })]);
  const { app, page } = await launchApp({ dataDir, files: [out] });
  const exported = () => (JSON.parse(readFileSync(out, 'utf8')).graphs as { name: string }[]).map((g) => g.name);
  const status = page.getByRole('status');

  await page.getByRole('button', { name: 'Export results' }).first().click();
  await expect(status).toHaveText(`Saved 1 graph to ${out}`);
  expect(exported()).toEqual(['plain']);

  await page.getByRole('checkbox', { name: 'Select later' }).check();
  await page.getByRole('button', { name: 'Export results' }).last().click();
  await expect.poll(exported).toEqual(['later']);

  await page.getByLabel('Show').selectOption('removed');
  await page.getByRole('checkbox', { name: 'Select gone' }).check();
  await page.getByRole('button', { name: 'Export results' }).last().click();
  await expect.poll(exported).toEqual(['gone']);
  await app.close();
});

test('a file chosen again is read anew, and another of the same name is told apart', async () => {
  const dir = tempDir();
  const first = join(dir, 'r.json');
  mkdirSync(join(dir, 'other'));
  const second = join(dir, 'other', 'r.json');
  const write = (path: string, annotator: string) => writeFileSync(path, JSON.stringify(
    exportResults(annotator, [AKI], [site()], '2026-12-02T10:00:00.000Z', 'pc').file));
  write(first, 'Aki');
  write(second, 'Ben');
  const { app, page } = await launchApp({ dataDir: seed('http://shop.test', []), files: [first] });
  await page.getByRole('button', { name: 'Combine results' }).click();
  const add = page.getByRole('button', { name: 'Add results files' });
  const rows = page.getByRole('table', { name: 'Files' }).locator('tbody tr');
  await add.click();
  await expect(rows).toContainText(['Aki']);
  write(first, 'Aoi');
  await add.click();
  await expect(rows).toContainText(['Aoi']);
  await expect(rows).toHaveCount(1);
  await dialogReturns(app, second);
  await add.click();
  await expect(rows.locator('td:first-child')).toHaveText(['r.json', 'r.json (2)']);
  await app.close();
});

test('one name from two computers is warned about above the scores, and the name can be changed', async () => {
  const dir = tempDir();
  const out = join(dir, 'mine.json');
  const theirs = join(dir, 'theirs.json');
  writeFileSync(theirs, JSON.stringify(exportResults('Aki', [BEN], [site()], '2026-12-02T10:00:00.000Z', 'another-pc').file));
  const dataDir = seed('http://shop.test', [marked(AKI)]);
  const { app, page } = await launchApp({ dataDir, files: [out] });
  const exportAll = page.getByRole('button', { name: 'Export results' }).first();

  await exportAll.click();
  await expect(page.getByRole('status')).toContainText('Saved 1 graph');
  await page.getByRole('button', { name: 'Combine results' }).click();
  await dialogReturns(app, out, theirs);
  await page.getByRole('button', { name: 'Add results files' }).click();
  const warnings = page.getByRole('region', { name: 'Warnings' });
  await expect(warnings).toContainText('"Aki" appears in files from two computers.');
  expect((await warnings.boundingBox())!.y).toBeLessThan((await page.getByRole('region', { name: 'shop' }).boundingBox())!.y);
  await expect(cells(page, 'Scores for shop', 'Aki').first()).toContainText(/from 2 files, \d+ answers different/);

  await page.getByRole('button', { name: '← My graphs' }).click();
  await page.getByRole('button', { name: 'Change name' }).click();
  await page.getByLabel('Your name').fill('  Aki Sato ');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.summary')).toContainText('Aki SatoChange name· 1 graph');
  await dialogReturns(app, out);
  await exportAll.click();
  await expect.poll(() => JSON.parse(readFileSync(out, 'utf8')).annotator).toBe('Aki Sato');
  const { installationId } = JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8'));
  expect(JSON.parse(readFileSync(out, 'utf8')).installation).toBe(installationId);

  // the file from before the change is still on the page
  const older = join(dir, 'older.json');
  writeFileSync(older, JSON.stringify(exportResults('Aki', [AKI], [site()], '2026-12-01T10:00:00.000Z', installationId).file));
  await page.getByRole('button', { name: 'Combine results' }).click();
  await page.getByRole('button', { name: 'Start over' }).click();
  await dialogReturns(app, older, out);
  await page.getByRole('button', { name: 'Add results files' }).click();
  await expect(warnings).toContainText('"Aki" and "Aki Sato" come from the same computer.');
  await app.close();
});
