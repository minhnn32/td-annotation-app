import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, graphRow, importFixtures, launchApp, move, previewRow, seed, start, tempDir } from './helpers';

test('the name is asked once and remembered after a restart', async () => {
  const first = await launchApp();
  await start(first.page, 'Aki');
  await first.app.close();
  const second = await launchApp({ dataDir: first.dataDir });
  await expect(second.page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await expect(second.page.getByText('Aki')).toBeVisible();
  await expect(second.page.getByLabel('Your name')).toHaveCount(0);
  await second.app.close();
});

test('the preview says for each file what can be done with it', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await page.getByRole('button', { name: 'Import folder' }).click();

  await expect(page.getByText('3 other files ignored')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(1 + 7);
  await expect(previewRow(page, 'empty.json')).toContainText('the file is empty');
  await expect(previewRow(page, 'notes.json')).toContainText('not a diagram: item 0: origin is missing');
  await expect(previewRow(page, 'notes.json').getByRole('checkbox')).toBeDisabled();
  await expect(previewRow(page, 'v2/linkding-copy.json')).toContainText('same content as linkding.json');
  await expect(previewRow(page, 'v2/linkding-copy.json').getByRole('checkbox')).toBeDisabled();

  const shop = previewRow(page, 'shop.json');
  const haiku = previewRow(page, 'shop-haiku-5.5.json');
  const clash = previewRow(page, 'v2/shop.json');
  await expect(shop).toContainText('address needed');
  await expect(shop.getByRole('checkbox')).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Import 0 graphs' })).toBeDisabled();

  // one address for every row of the website
  await shop.getByLabel('Address').fill('shop.test');
  await expect(haiku).toContainText('must start with http://');
  await shop.getByLabel('Address').fill('http://shop.test');
  await expect(haiku.getByLabel('Address')).toHaveValue('http://shop.test');
  await expect(clash.getByLabel('Address')).toHaveValue('http://shop.test');
  await expect(previewRow(page, 'linkding.json').getByLabel('Address')).toHaveValue('');
  await expect(shop.getByRole('checkbox')).toBeChecked();
  await expect(haiku).toContainText('new');

  // a clashing name: suggested, not ticked, and blocked when typed back
  await expect(clash).toContainText('same name as "shop", different content');
  await expect(clash.getByLabel('Name', { exact: true })).toHaveValue('shop-2');
  await expect(clash.getByRole('checkbox')).not.toBeChecked();
  await clash.getByLabel('Name', { exact: true }).fill('shop');
  await expect(clash).toContainText('another graph is already called "shop"');
  await expect(clash.getByRole('checkbox')).toBeDisabled();
  await clash.getByLabel('Name', { exact: true }).fill('shop old');
  await clash.getByRole('checkbox').check();
  await expect(page.getByRole('button', { name: 'Import 3 graphs' })).toBeEnabled();
  await app.close();
});

test('imported graphs are grouped by website, and importing again adds nothing', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await importFixtures(page);

  const shop = page.getByRole('group').filter({ hasText: 'http://shop.test' });
  await expect(shop.getByRole('listitem')).toHaveCount(2);
  await expect(shop).toContainText('shop-haiku-5.5');
  await expect(graphRow(page, 'shop-haiku-5.5')).toContainText('0/3');
  await expect(graphRow(page, 'shop')).toContainText('to do');
  await expect(page.getByRole('group').filter({ hasText: 'http://links.test' }).getByRole('listitem')).toHaveCount(1);

  await page.getByRole('button', { name: 'Import folder' }).click();
  for (const file of ['shop.json', 'shop-haiku-5.5.json', 'linkding.json']) {
    await expect(previewRow(page, file)).toContainText('already in my list');
    await expect(previewRow(page, file).getByRole('checkbox')).toBeDisabled();
  }
  // the known website's address is filled in for the file that is still new
  await expect(previewRow(page, 'v2/shop.json').getByLabel('Address')).toHaveValue('http://shop.test');
  expect(readdirSync(join(dataDir, 'graphs')).filter((f) => f.endsWith('.json'))).toHaveLength(3);
  await app.close();
});

test('skip with a reason, mark done, remove, restore, filter and search', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await importFixtures(page);
  const filter = page.getByLabel('Show');

  await page.getByRole('checkbox', { name: 'Select shop', exact: true }).check();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByLabel('Reason (optional)').fill('site down');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(graphRow(page, 'shop')).toContainText('skipped: site down');

  await page.getByRole('checkbox', { name: 'Select linkding' }).check();
  await page.getByRole('button', { name: 'Mark done' }).click();
  await expect(graphRow(page, 'linkding')).toContainText('done');
  await expect(page.getByText('1 to do')).toBeVisible();

  await filter.selectOption('skipped');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await filter.selectOption('all');
  await page.getByRole('searchbox').fill('haiku');
  await expect(page.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('searchbox').fill('links.test');
  await expect(graphRow(page, 'linkding')).toBeVisible();
  await page.getByRole('searchbox').fill('');

  await page.getByRole('checkbox', { name: 'Select shop', exact: true }).check();
  await page.getByRole('button', { name: 'Remove from my list' }).click();
  await expect(graphRow(page, 'shop')).toHaveCount(0);
  await filter.selectOption('removed');
  await page.getByRole('checkbox', { name: 'Select shop', exact: true }).check();
  await page.getByRole('button', { name: 'Restore' }).click();
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await filter.selectOption('all');
  await expect(graphRow(page, 'shop')).toContainText('skipped: site down');

  await app.close();
  const again = await launchApp({ dataDir });
  await expect(graphRow(again.page, 'shop')).toContainText('skipped: site down');
  await again.app.close();
});

test('a damaged data file does not stop the app and is named in a banner', async () => {
  const dataDir = tempDir();
  mkdirSync(join(dataDir, 'graphs'));
  writeFileSync(join(dataDir, 'settings.json'), JSON.stringify({ annotator: 'Aki' }));
  writeFileSync(join(dataDir, 'graphs', 'abc.json'), '{ broken');
  const { app, page } = await launchApp({ dataDir });
  await expect(page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('graphs/abc.json');
  await expect(page.getByRole('alert')).toContainText('If a graph is missing from the list, import its diagram again.');
  // closed for as long as the app runs
  await page.getByRole('button', { name: 'Close message' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Combine results' }).click();
  await page.getByRole('button', { name: '← My graphs' }).click();
  await expect(page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await app.close();
});

test('a graph file that is in use or from a newer version is named, left alone, and back after a restart', async () => {
  const t = [move('/a', '/b')];
  const dataDir = seed('http://shop.test', [{ name: 'shop', transitions: t }, { name: 'other', transitions: t }, { name: 'later', transitions: t }]);
  const file = (n: number) => join(dataDir, 'graphs', `g${n}.json`);
  copyFileSync(file(0), `${file(0)}.bak`);
  writeFileSync(file(0), JSON.stringify({ ...JSON.parse(readFileSync(file(0), 'utf8')), name: 'shop', status: 'done' }));
  writeFileSync(file(2), JSON.stringify({ version: 2, name: 'later' }));
  // on Windows another program would hold it
  chmodSync(file(0), 0);
  const { app, page } = await launchApp({ dataDir });
  const banner = page.getByRole('alert');
  await expect(banner).toContainText('The saved file of "shop" (graphs/g0.json) could not be read');
  await expect(banner).toContainText('restart the app');
  await expect(banner).toContainText('"later" (graphs/g2.json) was made by a newer version of the app');
  await expect(banner).not.toContainText('damaged');
  await expect(graphRow(page, 'other')).toBeVisible();
  await expect(graphRow(page, 'shop')).toHaveCount(0);
  await app.close();
  chmodSync(file(0), 0o600);
  const again = await launchApp({ dataDir });
  await expect(graphRow(again.page, 'shop')).toContainText('done');
  await expect(graphRow(again.page, 'later')).toHaveCount(0);
  await again.app.close();
  expect(readFileSync(file(2), 'utf8')).toBe('{"version":2,"name":"later"}');
});

test('a damaged list of websites is made again from the graphs, and a graph without one does not stop the export', async () => {
  const t = [move('/a', '/b')];
  const site = { id: 's1', name: 'shop', baseUrl: 'http://shop.test' };
  const dataDir = seed('http://shop.test', [{ name: 'shop', transitions: t, site }, { name: 'lost', siteId: 's2', transitions: t }]);
  writeFileSync(join(dataDir, 'sites.json'), 'broken');
  const out = join(dataDir, 'out.json');
  const { app, page } = await launchApp({ dataDir, files: [out] });
  await expect(page.getByRole('alert')).toContainText('sites.json');
  await expect(page.getByRole('alert')).toContainText('names and addresses of your websites were taken from');
  await expect(page.getByRole('alert')).not.toContainText('import its diagram again');
  await expect(page.getByRole('group').filter({ hasText: 'http://shop.test' })).toContainText('shop');
  await page.getByRole('button', { name: 'Export results' }).first().click();
  await expect(page.getByText(`Saved 1 graph to ${out}`)).toBeVisible();
  await expect(page.getByText('Not in the file: "lost" (the address of its website is missing from the saved data).')).toBeVisible();
  const text = readFileSync(out, 'utf8');
  expect(JSON.parse(text).graphs).toHaveLength(1);
  // one value on each line, to look through before sharing it
  expect(text).toContain('\n  "annotator": "Aki",\n');
  // nothing to save
  await page.getByRole('checkbox', { name: 'Select lost' }).check();
  await page.getByRole('button', { name: 'Export results' }).last().click();
  await expect(page.getByRole('alert').filter({ hasText: 'That did not work' })).toContainText('"lost" (the address of its website is missing');
  await graphRow(page, 'shop').getByRole('button', { name: 'Open' }).click();
  await expect(page.getByRole('navigation', { name: 'Transitions' })).toBeVisible();
  await app.close();
});

test('chosen files: one over 20 MB or missing is listed with the reason', async () => {
  const dir = tempDir();
  writeFileSync(join(dir, 'huge.json'), Buffer.alloc(20 * 1024 * 1024 + 1, ' '));
  const files = [join(dir, 'huge.json'), join(dir, 'gone.json'), join(FIXTURES, 'shop.json')];
  const { app, page } = await launchApp({ files });
  await start(page);
  await page.getByRole('button', { name: 'Import files' }).click();
  await expect(previewRow(page, 'huge.json')).toContainText('larger than 20 MB');
  await expect(previewRow(page, 'gone.json')).toContainText('could not be read');
  await expect(previewRow(page, 'shop.json')).toContainText('address needed');
  await app.close();
});

test('the app window stays on its own page and hides Node', async () => {
  const { app, page } = await launchApp();
  await start(page);
  const url = page.url();
  // added after the app's own listener, so it sees whether that one refused
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.on('will-navigate', (event) => {
      (globalThis as { refused?: boolean }).refused = event.defaultPrevented;
    });
  });
  const probe = await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>;
    const script = document.createElement('script');
    script.textContent = 'window.injected = true';
    document.head.append(script);
    const opened = window.open('https://example.invalid/');
    location.href = 'styles.css';
    return { node: typeof w.require + typeof w.process, opened: opened !== null, injected: w.injected === true };
  });
  expect(probe).toEqual({ node: 'undefinedundefined', opened: false, injected: false });
  await expect.poll(() => app.evaluate(() => (globalThis as { refused?: boolean }).refused)).toBe(true);
  expect(app.windows()).toHaveLength(1);
  expect(page.url()).toBe(url);
  await app.close();
});
