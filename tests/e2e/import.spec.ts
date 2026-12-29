import { expect, type Page } from '@playwright/test';
import { test } from './fixtures';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { FIXTURES, hold, launchApp, previewRow, start, storedWebsites } from './helpers';

const importButton = (page: Page) => page.getByRole('button', { name: /^Import \d+ graphs?$/ });

async function openPreview(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Import folder' }).click();
  await expect(page.getByRole('heading', { name: 'Import', exact: true })).toBeVisible();
}

test('renaming the website of a filled row does not keep the other address', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  await previewRow(page, 'shop.json').getByLabel('Address').fill('http://shop.test');
  const haiku = previewRow(page, 'shop-haiku-5.5.json');
  await expect(haiku.getByLabel('Address')).toHaveValue('http://shop.test');

  await haiku.getByLabel('Website').fill('other');
  await haiku.getByLabel('Website').press('Tab');
  await expect(haiku.getByLabel('Address')).toHaveValue('');
  await expect(haiku).toContainText('address needed');
  // back to a website of this import that has an address
  await haiku.getByLabel('Website').fill('shop');
  await haiku.getByLabel('Website').press('Tab');
  await expect(haiku.getByLabel('Address')).toHaveValue('http://shop.test');
  await haiku.getByLabel('Website').fill('other');
  await haiku.getByLabel('Website').press('Tab');
  await haiku.getByLabel('Address').fill('http://other.test');

  await importButton(page).click();
  await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible();
  expect(storedWebsites(dataDir)).toEqual({ shop: 'shop http://shop.test', 'shop-haiku-5.5': 'other http://other.test' });
  await app.close();
});

test('typing a name that starts with a known website does not take its address', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  await previewRow(page, 'shop.json').getByLabel('Address').fill('http://shop.test');
  await previewRow(page, 'shop-haiku-5.5.json').getByRole('checkbox').uncheck();
  await importButton(page).click();
  await page.getByRole('button', { name: 'Go to My graphs' }).click();
  await openPreview(page);

  const haiku = previewRow(page, 'shop-haiku-5.5.json');
  await expect(haiku.getByLabel('Address')).toHaveValue('http://shop.test');
  await haiku.getByLabel('Website').fill('');
  await haiku.getByLabel('Website').pressSequentially('shop-new');
  await haiku.getByLabel('Website').press('Tab');
  await expect(haiku.getByLabel('Address')).toHaveValue('');

  // an address typed into the row stays; one of a known website is pointed out
  const links = previewRow(page, 'linkding.json');
  await links.getByLabel('Address').fill('http://SHOP.test/');
  await expect(links).toContainText('This address belongs to "shop"; the graph will be added there.');
  await links.getByLabel('Website').fill('bookmarks');
  await links.getByLabel('Website').press('Tab');
  await expect(links.getByLabel('Address')).toHaveValue('http://SHOP.test/');
  // a website's own name moves to it, without the warning
  await links.getByLabel('Website').fill('shop');
  await links.getByLabel('Website').press('Tab');
  await expect(links).not.toContainText('belongs to');
  await links.getByLabel('Website').fill('bookmarks');
  await links.getByLabel('Website').press('Tab');

  await haiku.getByLabel('Address').fill('http://new.test');
  await importButton(page).click();
  await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible();
  expect(storedWebsites(dataDir)).toEqual({
    shop: 'shop http://shop.test', linkding: 'shop http://shop.test', 'shop-haiku-5.5': 'shop-new http://new.test',
  });
  await app.close();
});

test('two new websites with one address: the second row says where it will go', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  await previewRow(page, 'linkding.json').getByLabel('Address').fill('http://one.test');
  await previewRow(page, 'shop.json').getByLabel('Address').fill('http://one.test');
  await expect(previewRow(page, 'shop.json')).toContainText('This address belongs to "linkding"');
  await expect(previewRow(page, 'linkding.json')).not.toContainText('belongs to');
  await app.close();
});

test('Enter in a preview field moves on and does not import', async () => {
  const { app, page, dataDir } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  const address = previewRow(page, 'linkding.json').getByLabel('Address');
  await address.fill('http://links.test');
  await address.press('Enter');
  await expect(address).not.toBeFocused();
  await previewRow(page, 'linkding.json').getByRole('checkbox').press('Enter');
  await expect(page.getByRole('heading', { name: 'Import', exact: true })).toBeVisible();
  await expect(importButton(page)).toBeEnabled();
  expect(existsSync(join(dataDir, 'graphs'))).toBe(false);
  await app.close();
});

test('asks for the address quietly and keeps red for errors', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  await expect(page.getByRole('columnheader', { name: 'Transitions' })).toBeVisible();
  await expect(page.getByText('for example http://localhost:3000')).toHaveCount(1);
  const result = previewRow(page, 'shop.json').getByRole('cell').last();
  await expect(result).toHaveText('address needed');
  await expect(result).not.toHaveClass(/problem/);
  await previewRow(page, 'shop.json').getByLabel('Address').fill('nonsense');
  await expect(result).toHaveClass(/problem/);
  await app.close();
});

test('says that files are being read and blocks the list meanwhile', async () => {
  const { app, page } = await launchApp();
  await start(page);
  const release = await hold(app, 'app:chooseFolder');
  await page.getByRole('button', { name: 'Import folder' }).click();
  await expect(page.getByRole('status')).toHaveText('Reading files…');
  await expect(page.locator('#app')).toHaveAttribute('inert', '');
  await release();
  await expect(page.locator('#app')).not.toHaveAttribute('inert');
  await expect(page.getByRole('status')).toHaveCount(0);
  await app.close();
});

test('while importing, Import and Cancel are off', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await openPreview(page);
  await previewRow(page, 'linkding.json').getByLabel('Address').fill('http://links.test');
  await hold(app, 'app:importRows');
  await importButton(page).click();
  await expect(page.getByRole('button', { name: 'Importing…' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await app.close();
});

test('the Enter that confirms Japanese input stays in the field', async () => {
  const { app, page } = await launchApp({ folder: FIXTURES });
  await start(page);
  await page.getByRole('button', { name: 'Import folder' }).click();
  const name = previewRow(page, 'shop.json').getByLabel('Name', { exact: true });
  await name.focus();
  const enter = (isComposing: boolean) => name.evaluate((input, composing) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: composing }));
  }, isComposing);
  await enter(true);
  await expect(name).toBeFocused();
  await enter(false);
  await expect(name).not.toBeFocused();
  await app.close();
});
