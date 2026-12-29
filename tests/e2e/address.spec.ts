import { expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Step } from '../../src/core/types';
import { startSite, type TestSite } from '../site/server';
import { graphRow, launchApp, move, openShop, row, storedGraph, storedSite, tempDir, test } from './helpers';

const panel = (page: Page) => page.getByRole('region', { name: 'Replay' });
const bar = (page: Page) => page.getByRole('region', { name: 'Record a path' });
const banner = (page: Page) => page.getByRole('alert').filter({ hasText: 'This website answers at' });

/** The website answers only at another address, as one that sends http://example.com to https://www.example.com. */
function answerAt(site: TestSite): string {
  const real = site.url.replace('127.0.0.1', 'localhost');
  site.redirect = (host, path) => (real.endsWith(`//${host}`) ? null : real + path);
  return real;
}

test('a website that answers at another address: unsure until its address is corrected, and nothing is lost by that', async ({ site }) => {
  const real = answerAt(site);
  const cart: Step = { label: 'Basket', kind: 'click', role: 'link', selector: '#cart', name: 'Cart', visibleText: '', url: `${site.url}/inventory.html` };
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [
    move('/inventory.html', '/cart.html', ['Cart']), move('/inventory.html', '/account.html', ['Open Menu', 'Account'])],
    screens: { '/cart.html': { exists: 'yes', note: 'kept' } },
    answers: { 1: { reasons: [], note: '', correctedPath: [cart], updatedAt: '2026-01-01T00:00:00Z' } } }],
  { startStates: [{ name: 'In cart', startUrl: '/inventory.html', steps: [cart] }] });
  await expect(web).toHaveURL(`${real}/inventory.html`);
  await expect(banner(page)).toContainText(`This website answers at ${real}, but its address here is ${site.url}.`);
  await web.evaluate(() => { document.cookie = 'session=1; path=/; max-age=3600'; });

  await page.getByRole('button', { name: 'Replay path 1' }).click();
  await expect(panel(page)).toContainText('The page is /cart.html, but at another address. This website answers at', { timeout: 10_000 });
  await expect(panel(page).locator('.unsure')).toBeVisible();
  await expect(panel(page).locator('.failed')).toHaveCount(0);
  await expect(panel(page)).not.toContainText('✓');

  await bar(page).getByRole('button', { name: '● Record path' }).click();
  await expect(bar(page)).toContainText('Go to /cart.html');
  await web.getByRole('link', { name: 'Cart' }).click();
  await expect(bar(page).getByRole('status')).toHaveText('Not sure: the page is the right one, but at another address. See the message above the website.');
  await page.getByLabel('Name of step 1').fill('Cart');
  // the recording goes on
  await page.getByRole('button', { name: `Use ${real}` }).click();
  await expect(bar(page)).toContainText('✓ Destination reached');
  await expect(banner(page)).toBeHidden();
  await bar(page).getByRole('button', { name: 'Save path' }).click();
  await expect.poll(() => storedGraph(dataDir).answers[0]).toMatchObject({ pathReached: 'yes', correctedPath: [{ url: `${real}/inventory.html` }] });
  expect(storedSite(dataDir)).toMatchObject({ baseUrl: real, former: [site.url], startStates: [{ name: 'In cart' }] });

  for (const what of ['Replay path 1', 'Replay your path']) {
    await page.getByRole('button', { name: what }).click();
    await expect(panel(page)).toContainText('Replaying');
    await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  }
  await page.getByRole('button', { name: /^Starting states/ }).click();
  await page.getByRole('button', { name: 'Run In cart' }).click();
  await expect(panel(page)).toContainText('✓ "In cart" is ready', { timeout: 10_000 });
  await app.close();

  // the answers, the login and paths recorded at either address
  const out = join(tempDir(), 'out.json');
  const again = await launchApp({ dataDir, files: [out] });
  await again.page.getByRole('button', { name: 'Export results' }).first().click();
  await expect(again.page.getByText('Saved 1 graph')).toBeVisible();
  const [graph] = JSON.parse(readFileSync(out, 'utf8')).graphs;
  expect(graph).toMatchObject({ site: { baseUrl: real }, screens: { '/cart.html': { exists: 'yes', note: 'kept' } },
    answers: { 0: { correctedPath: [{ url: `${real}/inventory.html` }] }, 1: { correctedPath: [{ url: `${real}/inventory.html` }] } } });
  expect(JSON.stringify(graph)).not.toContain('former');
  await graphRow(again.page, 'shop').getByRole('button', { name: 'Open' }).click();
  await row(again.page, '→ /account.html').click();
  await again.page.getByRole('button', { name: 'Replay path 1' }).click();
  await expect(panel(again.page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await expect(banner(again.page)).toBeHidden();
  await again.app.close();
});

test('another address is not offered for a sign-in page, and one that is taken is refused with the reason', async ({ site }) => {
  const other = await startSite();
  const real = site.url.replace('127.0.0.1', 'localhost');
  site.redirect = (_host, path) => (path === '/account.html' ? `${other.url}/login?next=%2Faccount.html` : null);
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/account.html', '/cart.html', ['Cart'])] }]);
  await expect(web).toHaveURL(`${other.url}/login?next=%2Faccount.html`);
  await expect(page.getByLabel('Address')).toHaveValue(`${other.url}/login?next=%2Faccount.html`);
  await expect(banner(page)).toBeHidden();

  // the same page at once, but by a script of the page
  site.redirect = () => null;
  site.pages['/account.html'] = `<script>if (location.hostname !== 'localhost') location.replace('${real}/account.html')</script>`;
  await row(page, '→ /cart.html').click();
  await expect(web).toHaveURL(`${real}/account.html`);
  await expect(banner(page)).toBeVisible();
  await page.evaluate(async (baseUrl) => {
    const { sites: [first] } = await window.api.getState();
    await window.api.updateSite({ ...first, baseUrl });
  }, 'http://moved.test');
  // corrected by hand meanwhile: what was found out before says nothing about it
  await expect(banner(page)).toBeHidden();
  await app.close();
  await other.close();
});
