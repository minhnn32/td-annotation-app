import { expect } from '@playwright/test';
import { test } from './fixtures';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, graphRow, hold, importFixtures, launchApp, start, storedWebsites } from './helpers';

test('Set to do undoes Mark done and Skip, and keeps a started graph in progress', async () => {
  const first = await launchApp({ folder: FIXTURES });
  await start(first.page);
  await importFixtures(first.page);
  await first.app.close();
  // one answer, as the annotation page will save it
  const dir = join(first.dataDir, 'graphs');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const graph = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (graph.name === 'linkding') graph.screens = { '/bookmarks': { exists: 'yes', note: '' } };
    writeFileSync(join(dir, file), JSON.stringify(graph));
  }

  const { app, page } = await launchApp({ dataDir: first.dataDir });
  await page.getByRole('checkbox', { name: 'Select shop', exact: true }).check();
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByLabel('Reason (optional)').fill('site down');
  await page.getByRole('button', { name: 'Skip', exact: true }).click();
  await expect(graphRow(page, 'shop')).toContainText('skipped');
  await page.getByRole('checkbox', { name: 'Select linkding' }).check();
  await page.getByRole('button', { name: 'Mark done' }).click();
  await expect(graphRow(page, 'linkding')).toContainText('done');

  await page.getByRole('checkbox', { name: 'Select shop', exact: true }).check();
  await page.getByRole('checkbox', { name: 'Select linkding' }).check();
  await page.getByRole('button', { name: 'Set to do' }).click();
  await expect(graphRow(page, 'shop')).toContainText('to do');
  await expect(graphRow(page, 'shop')).not.toContainText('site down');
  await expect(graphRow(page, 'linkding')).toContainText('in progress');
  await app.close();
});

test('the selection buttons are off until the change is finished', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await importFixtures(page);
  await page.getByRole('checkbox', { name: 'Select linkding' }).check();
  const release = await hold(app, 'app:updateGraph');
  await page.getByRole('button', { name: 'Mark done' }).click();
  await expect(page.getByRole('status')).toHaveText('Changing graph 1 of 1…');
  for (const name of ['Mark done', 'Set to do', 'Skip for now', 'Remove from my list']) {
    await expect(page.getByRole('button', { name })).toBeDisabled();
  }
  await release();
  await page.getByRole('checkbox', { name: 'Select linkding' }).check();
  await expect(page.getByRole('button', { name: 'Mark done' })).toBeEnabled();
  await expect(page.getByRole('status')).toHaveCount(0);
  await app.close();
});

test('a website can be renamed and moved, but not onto another website', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await importFixtures(page);
  await page.getByRole('button', { name: 'Edit website shop' }).click();
  // the group stays open
  await expect(graphRow(page, 'shop')).toBeVisible();
  await expect(page.getByLabel('Website name')).toHaveValue('shop');
  await page.getByLabel('Address').fill('http://links.test/');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('belongs to "linkding"');
  await page.getByLabel('Address').fill('shop.example');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('must start with http://');
  await page.getByLabel('Website name').fill('store');
  await page.getByLabel('Address').fill('http://store.test');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('group').filter({ hasText: 'http://store.test' })).toContainText('store');
  expect(storedWebsites(dataDir).shop).toBe('store http://store.test');
  await app.close();
});
