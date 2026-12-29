import { expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import type { Graph } from '../../src/core/types';
import { startSite, type TestSite } from '../site/server';
import { graphRow, launchApp, move, pressInSite, seed, sitePage, storedGraph } from './helpers';

const test = base.extend<{ site: TestSite }>({
  site: async ({}, use) => {
    const site = await startSite();
    await use(site);
    await site.close();
  },
});

const SHOP = [
  move('/inventory.html', '/cart.html', ['Cart']),
  move('/inventory.html', '/gone.html', ['Gone']),
  move('/cart.html', '/checkout.html', ['Checkout'], ['Open Menu', 'Checkout']),
  move('/checkout.html', '/cart.html'),
];

type Seeded = Partial<Graph> & Pick<Graph, 'name' | 'transitions'>;
async function openShop(site: TestSite, graphs: Seeded[] = [{ name: 'shop', transitions: SHOP }], extra = {}) {
  const dataDir = seed(site.url, graphs, extra);
  const { app, page } = await launchApp({ dataDir });
  await graphRow(page, graphs[0].name).getByRole('button', { name: 'Open' }).click();
  return { app, page, dataDir, web: await sitePage(app, page) };
}

const answer = (page: Page, question: string, choice: string) =>
  page.getByRole('group', { name: question }).getByRole('button', { name: choice, exact: true });
const row = (page: Page, text: string) => page.getByRole('navigation', { name: 'Transitions' }).getByRole('button', { name: text });
const address = (page: Page) => page.getByLabel('Address');
/** Whether the website is drawn, which the app's page cannot tell. */
const siteVisible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].contentView.children.at(-1)!.getVisible());

test('selecting opens the source, and an answer about a screen counts everywhere', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site);
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await expect(address(page)).toHaveValue(`${site.url}/inventory.html`);
  await expect(answer(page, 'Action(s) correct?', 'Yes')).toBeDisabled();

  await answer(page, 'Destination exists?', 'Yes').click();
  await answer(page, 'Right unit?', 'Too broad').click();
  expect(storedGraph(dataDir)).toMatchObject({ status: 'in_progress',
    screens: { '/cart.html': { exists: 'yes', granularity: 'too_broad' } } });

  // the same screen is the source here
  await row(page, '→ /checkout.html').click();
  await expect(web).toHaveURL(`${site.url}/cart.html`);
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'true');
  await expect(answer(page, 'Right unit?', 'Too broad')).toHaveAttribute('aria-pressed', 'true');
  await answer(page, 'Source exists?', "Can't check").click();
  await row(page, 'not answered → /cart.html Cart').click();
  await expect(answer(page, 'Destination exists?', "Can't check")).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('group', { name: 'Right unit?' })).toHaveCount(0);
  await app.close();
});

test('a small graph from start to done, still there after a restart', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  const next = page.getByRole('button', { name: 'Next unanswered' });

  await answer(page, 'Source exists?', 'Yes').click();
  await answer(page, 'Destination exists?', 'Yes').click();
  await answer(page, 'Action(s) correct?', 'Yes').click();
  await expect(row(page, 'correct → /cart.html Cart')).toBeVisible();

  await next.click();
  await answer(page, 'Destination exists?', 'No').click();
  await expect(answer(page, 'Which?', 'Error page')).toBeFocused();
  await expect(row(page, '→ /gone.html')).toContainText('not answered');
  await answer(page, 'Which?', 'Error page').click();
  await expect(row(page, '→ /gone.html')).toContainText('wrong');
  await expect(answer(page, 'Action(s) correct?', 'Yes')).toBeDisabled();

  await next.click();
  const paths = page.getByRole('list', { name: 'Paths' });
  await expect(paths.getByRole('listitem')).toHaveText([/Path 1.*Click.*Checkout/, /Path 2.*Click.*Open Menu › Checkout/]);
  await answer(page, 'Destination exists?', 'Yes').click();
  await answer(page, 'Action(s) correct?', 'No').click();
  await answer(page, 'Why?', 'Wrong step').click();
  await answer(page, 'Why?', 'Bad label').click();
  await answer(page, 'Why?', 'Wrong step').click();
  await page.getByLabel('Note', { exact: true }).fill('path 2 fails');

  // leaving the row saves the note at once
  await next.click();
  await expect.poll(() => storedGraph(dataDir).answers[2]?.note).toBe('path 2 fails');
  await expect(paths).toContainText('No path recorded.');
  await expect(paths).toContainText('Click');
  await expect(page.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
  await answer(page, 'Action(s) correct?', "Can't check").click();

  await expect(page.getByText('"Right unit?" is still open for 3 screens')).toBeVisible();
  expect(storedGraph(dataDir).status).toBe('in_progress');
  await page.getByRole('button', { name: 'Mark done' }).click();
  await expect(page.getByText('This graph is done.')).toBeVisible();
  await app.close();

  expect(storedGraph(dataDir)).toMatchObject({ status: 'done', transitions: SHOP,
    screens: { '/inventory.html': { exists: 'yes' }, '/cart.html': { exists: 'yes' }, '/gone.html': { exists: 'error_page' } },
    answers: { 0: { actions: 'yes' }, 2: { actions: 'no', reasons: ['bad_label'] }, 3: { actions: 'cannot_verify' } } });
  const again = await launchApp({ dataDir });
  await expect(graphRow(again.page, 'shop')).toContainText('4/4');
  await graphRow(again.page, 'shop').getByRole('button', { name: 'Open' }).click();
  for (const text of ['correct → /cart.html Cart', 'wrong → /gone.html', 'wrong → /checkout.html', "can't check → /cart.html"]) {
    await expect(row(again.page, text)).toBeVisible();
  }
  await again.app.close();
});

test('a note typed just before closing the app is saved', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  await page.getByLabel('Note', { exact: true }).fill('last words');
  await page.getByRole('button', { name: 'Add note about the source' }).click();
  await page.getByLabel('Source note').fill('looks old');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
  await expect.poll(() => storedGraph(dataDir).answers[0]?.note).toBe('last words');
  expect(storedGraph(dataDir).screens['/inventory.html']).toEqual({ note: 'looks old' });
  await app.close().catch(() => {});
});

test('an answer that cannot be saved is kept, reported and saved again', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  const { chmodSync } = await import('node:fs');
  chmodSync(`${dataDir}/graphs`, 0o500);
  await answer(page, 'Source exists?', 'Yes').click();
  await expect(page.getByText('Your last answers are not saved yet')).toBeVisible();
  // the page is not left while something is unsaved
  await page.getByRole('button', { name: 'My graphs' }).click();
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'true');
  chmodSync(`${dataDir}/graphs`, 0o700);
  await page.getByRole('button', { name: 'Save again' }).click();
  await expect(page.getByText('Your last answers are not saved yet')).toHaveCount(0);
  expect(storedGraph(dataDir).screens['/inventory.html'].exists).toBe('yes');
  await app.close();
});

test('suggested answers count only after confirming', async ({ site }) => {
  const other: Seeded = { name: 'shop-old', transitions: [SHOP[0], SHOP[2]], status: 'done', screens: {
    '/inventory.html': { exists: 'yes', granularity: 'correct', note: '' }, '/cart.html': { exists: 'yes', note: '' },
    '/checkout.html': { exists: 'redirect', note: '' } } };
  const { app, page, dataDir } = await openShop(site, [{ name: 'shop', transitions: SHOP }, other]);
  const source = page.getByRole('region', { name: 'Source', exact: true });
  await expect(source).toContainText('Suggested: Yes, right unit: correct from shop-old');
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'false');
  expect(storedGraph(dataDir).screens).toEqual({});

  await source.getByRole('button', { name: 'Confirm' }).click();
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => storedGraph(dataDir).screens).toEqual({ '/inventory.html': { exists: 'yes', granularity: 'correct', note: '' } });

  await page.getByRole('button', { name: 'Confirm all' }).click();
  await expect(page.getByText('suggested screen answer')).toHaveCount(0);
  await expect(row(page, '→ /checkout.html')).toContainText('wrong');
  await expect.poll(() => storedGraph(dataDir).screens['/checkout.html']?.exists).toBe('redirect');
  await app.close();
});

test('a redirect to login is reported and answers nothing', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [
    move('/account.html', '/cart.html'), move('/app-account.html', '/cart.html'), move('/', '/inventory.html')] }]);
  const banner = page.getByText('your session may have expired');
  await expect(banner).toBeVisible();
  await expect(web).toHaveURL(`${site.url}/`);
  expect(storedGraph(dataDir).screens).toEqual({});

  // the login page itself is what was asked for here
  await row(page, '→ /inventory.html').click();
  await expect(banner).toBeHidden();
  await expect(web.getByLabel('Password')).toBeVisible();
  // a web app that shows its login by script
  await page.getByRole('navigation', { name: 'Transitions' }).getByRole('button').nth(1).click();
  await expect(banner).toBeVisible();

  await page.getByRole('button', { name: 'Log in' }).click();
  await expect(web).toHaveURL(`${site.url}/`);
  await expect(banner).toBeHidden();
  await web.getByLabel('User name').fill('user');
  await web.getByLabel('Password').fill('secret');
  await web.getByRole('button', { name: 'Login' }).click();
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await expect(banner).toBeHidden();
  await page.getByRole('navigation', { name: 'Transitions' }).getByRole('button').first().click();
  await expect(web.getByRole('heading', { name: 'Account' })).toBeVisible();
  await app.close();
});

test('Reset asks first, then ends the login', async ({ site }) => {
  const { app, page, web } = await openShop(site);
  await web.getByRole('link', { name: 'Red lamp' }).click();
  await web.getByRole('button', { name: 'Add to cart' }).click();
  await expect(web.locator('.badge')).toHaveText('1');
  await web.evaluate(() => sessionStorage.setItem('token', 'x'));

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  // the website is drawn above the page, so it has to make room for the question
  await expect.poll(() => siteVisible(app)).toBe(false);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect.poll(() => siteVisible(app)).toBe(true);
  await expect(web.locator('.badge')).toHaveText('1');

  await page.getByRole('button', { name: 'Reset' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click();
  await expect(address(page)).toHaveValue(`${site.url}/`);
  await page.getByRole('button', { name: 'Open source' }).click();
  const fresh = await sitePage(app, page);
  await expect(fresh.getByRole('heading', { name: 'Products' })).toBeVisible();
  await expect(fresh.locator('.badge')).toHaveCount(0);
  expect(await fresh.evaluate(() => sessionStorage.getItem('token'))).toBeNull();
  await app.close();
});

test('a site that is down shows why, and Retry opens the page', async ({ site }) => {
  const port = Number(new URL(site.url).port);
  await site.close();
  const { app, page, web } = await openShop(site);
  const alert = page.getByRole('alert').filter({ hasText: 'ERR_CONNECTION_REFUSED' });
  await expect(alert).toContainText('The website is not answering');
  await expect.poll(() => siteVisible(app)).toBe(false);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(alert).toBeVisible();

  const back = await startSite(port);
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  await expect(alert).toHaveCount(0);
  await expect.poll(() => siteVisible(app)).toBe(true);
  await app.close();
  await back.close();
});

test('a slow page never replaces the one selected after it', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/checkout.html', '/cart.html'), move('/slow.html', '/cart.html'), move('/cart.html', '/slow.html'),
    move('/account.html', '/cart.html')] }]);
  await row(page, '→ /cart.html').nth(1).click();
  await expect.poll(() => site.requests.includes('/slow.html')).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'Loading…' })).toBeVisible();
  await row(page, '→ /slow.html').click();
  site.releaseSlow();
  await expect(web.getByRole('heading', { name: 'Cart' })).toBeVisible();
  await expect(page.getByText('Loading…')).toHaveCount(0);

  // through many rows at once: only the last one counts, and an earlier login page leaves no banner
  const rows = page.getByRole('navigation', { name: 'Transitions' }).getByRole('button');
  await rows.evaluateAll((all) => { for (const i of [3, 1, 3, 1, 2]) (all[i] as HTMLElement).click(); });
  site.releaseSlow();
  await expect(address(page)).toHaveValue(`${site.url}/cart.html`);
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await expect(web).toHaveURL(`${site.url}/cart.html`);
  await expect(page.getByText('your session may have expired')).toBeHidden();
  await app.close();
});

test('a link for a new tab opens in the browser column', async ({ site }) => {
  const { app, page, web } = await openShop(site);
  await web.getByRole('link', { name: 'Blue chair in a new tab' }).click();
  await expect(web.getByRole('heading', { name: 'Blue chair' })).toBeVisible();
  await expect(address(page)).toHaveValue(`${site.url}/item?id=2`);
  expect(app.context().pages()).toHaveLength(2);
  await page.getByRole('button', { name: 'Back' }).click();
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  await app.close();
});

test('a pattern gets its example from the page that is open', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [
    move('/item?id={id}', '/cart.html'), move('/inventory.html', '/item?id={id}')] }]);
  // nothing to open yet: the home page is a start
  await expect(web).toHaveURL(`${site.url}/`);
  await expect(page.getByText('No example page yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use this page' })).toHaveCount(0);

  await address(page).fill('/inventory.html');
  await address(page).press('Enter');
  await web.getByRole('link', { name: 'Red lamp' }).click();
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect(page.getByText('Example: /item?id=1')).toBeVisible();

  await row(page, '→ /item?id={id}').click();
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await page.getByRole('button', { name: 'Open destination' }).click();
  await expect(web).toHaveURL(`${site.url}/item?id=1`);
  const { readFileSync } = await import('node:fs');
  expect(JSON.parse(readFileSync(`${dataDir}/sites.json`, 'utf8'))[0].examples).toEqual({ '/item?id={id}': '/item?id=1' });
  await app.close();
});

test('shortcuts work while the website has the keyboard', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site,
    [{ name: 'shop', transitions: SHOP }, { name: 'shop-2', transitions: [SHOP[2]] }]);
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  await pressInSite(app, '1', ['control']);
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'true');
  await pressInSite(app, '4', ['control']);
  await pressInSite(app, '7', ['control']);
  await expect(row(page, 'correct → /cart.html Cart')).toBeVisible();
  await pressInSite(app, 'Enter', ['control']);
  await expect(row(page, '→ /gone.html')).toHaveAttribute('aria-current', 'true');

  // "No" goes on in the app: the first choice has the keyboard
  await pressInSite(app, '5', ['control']);
  await expect(answer(page, 'Which?', 'Error page')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(() => storedGraph(dataDir).screens['/gone.html']?.exists).toBe('error_page');
  await page.keyboard.press('Control+6');
  await expect(answer(page, 'Destination exists?', "Can't check")).toHaveAttribute('aria-pressed', 'true');

  await pressInSite(app, 'Enter', ['control', 'shift']);
  await expect(page.getByRole('heading', { name: 'shop-2' })).toBeVisible();
  await expect(web).toHaveURL(`${site.url}/cart.html`);
  await app.close();
});

test('a page that never arrives is reported instead of showing the page before it', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/inventory.html', '/orders.csv'), move('/orders.csv', '/empty'), move('/empty', '/to-app'), move('/to-app', '/cart.html')] }]);
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  const area = page.locator('.site-area');
  for (const [text, says] of [['→ /empty', 'This address is a file download, so there is no page to show.'],
    ['→ /to-app', 'The website answered without a page.'], ['→ /cart.html', '"shopapp://open", which is not a web page.']]) {
    await row(page, text).click();
    await expect(area.getByRole('alert')).toContainText(says);
    await expect.poll(() => siteVisible(app)).toBe(false);
    await expect(page.getByText('Loading…')).toHaveCount(0);
  }
  await expect(address(page)).toHaveValue(`${site.url}/to-app`);
  // the page before it is still there, but only when asked for
  await page.getByRole('button', { name: 'Show the page before' }).click();
  await expect.poll(() => siteVisible(app)).toBe(true);
  await expect(address(page)).toHaveValue(`${site.url}/inventory.html`);
  await app.close();
});

test('a page that asks to stay is left all the same', async ({ site }) => {
  const { app, page, web } = await openShop(site);
  await web.evaluate(() => { window.onbeforeunload = (event) => event.preventDefault(); });
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await row(page, '→ /checkout.html').click();
  await expect(web).toHaveURL(`${site.url}/cart.html`);
  await app.close();
});

test('a page that closes itself or crashes can be opened again', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/links.html', '/cart.html'), move('/cart.html', '/links.html')] }]);
  await web.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByText('The website closed its page.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry' }).click();
  await expect((await sitePage(app, page)).getByRole('heading', { name: 'Links' })).toBeVisible();
  await expect.poll(() => siteVisible(app)).toBe(true);

  await app.evaluate(({ webContents }) => {
    webContents.getAllWebContents().find((wc) => wc.getURL().startsWith('http'))!.forcefullyCrashRenderer();
  });
  await expect(page.getByText('The page stopped working.')).toBeVisible();
  await row(page, '→ /links.html').click();
  await expect(address(page)).toHaveValue(`${site.url}/cart.html`);
  await expect(page.getByText('The page stopped working.')).toHaveCount(0);
  await expect.poll(() => siteVisible(app)).toBe(true);
  await app.close();
});

test('login: sent there after a click is reported, going there on purpose is not', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/links.html', '/cart.html')] }]);
  const banner = page.getByText('your session may have expired');
  // by a script, a moment after the click; keys pressed before it change nothing
  await web.getByRole('heading', { name: 'Links' }).click();
  await web.keyboard.press('Shift');
  await web.getByRole('button', { name: 'Save' }).click();
  await expect(web).toHaveURL(`${site.url}/`);
  await expect(banner).toBeVisible();

  await page.getByRole('button', { name: 'Open source' }).click();
  await expect(banner).toBeHidden();
  await web.getByRole('link', { name: 'Login' }).click();
  await expect(web.getByLabel('Password')).toBeVisible();
  // a wrong password leads back to the same form
  await web.getByLabel('User name').fill('nobody');
  await web.getByRole('button', { name: 'Login' }).click();
  await expect.poll(() => site.requests.filter((r) => r === '/').length).toBe(3);
  await expect(web.getByLabel('User name')).toHaveValue('');
  await expect(page.getByText('Loading…')).toHaveCount(0);
  await expect(banner).toBeHidden();
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(() => site.requests.filter((r) => r === '/').length).toBe(4);
  await expect(banner).toBeHidden();

  // once logged in, the same address is no longer expected
  await web.getByLabel('User name').fill('user');
  await web.getByLabel('Password').fill('secret');
  await web.getByRole('button', { name: 'Login' }).click();
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await web.evaluate(() => { setTimeout(() => { location.href = '/'; }, 0); });
  await expect(banner).toBeVisible();
  await app.close();
});

test('closing stops when an answer cannot be saved', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  const { chmodSync } = await import('node:fs');
  const close = () => app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  await answer(page, 'Source exists?', 'Yes').click();
  await expect.poll(() => storedGraph(dataDir).status).toBe('in_progress');
  chmodSync(`${dataDir}/graphs`, 0o500);
  await answer(page, 'Destination exists?', 'Yes').click();
  await close();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('/cart.html');
  await expect.poll(() => siteVisible(app)).toBe(false);
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await expect(dialog).toContainText('/cart.html');
  chmodSync(`${dataDir}/graphs`, 0o700);
  const closed = page.waitForEvent('close');
  await dialog.getByRole('button', { name: 'Try again' }).click();
  await closed;
  expect(storedGraph(dataDir).screens['/cart.html'].exists).toBe('yes');
  await app.close().catch(() => {});
});

test('Close anyway closes without the answer', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  const { chmodSync } = await import('node:fs');
  chmodSync(`${dataDir}/graphs`, 0o500);
  await answer(page, 'Source exists?', 'Yes').click();
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });
  const closed = page.waitForEvent('close');
  await page.getByRole('dialog').getByRole('button', { name: 'Close anyway' }).click();
  await closed;
  chmodSync(`${dataDir}/graphs`, 0o700);
  expect(storedGraph(dataDir).screens).toEqual({});
  await app.close().catch(() => {});
});

test('a slow page is covered, an error status is shown, and leaving unloads the website', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/inventory.html', '/slow.html'), move('/slow.html', '/gone.html'), move('/gone.html', '/inventory.html')] }]);
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  await row(page, '→ /gone.html').click();
  await expect(page.getByText('Waiting for the website')).toBeVisible();
  await expect.poll(() => siteVisible(app)).toBe(false);
  site.releaseSlow();
  await expect.poll(() => siteVisible(app)).toBe(true);
  await expect(page.getByText('Waiting for the website')).toHaveCount(0);
  await row(page, '→ /inventory.html').click();
  await expect(page.getByText('404 Not found')).toBeVisible();
  await row(page, '→ /slow.html').click();
  await expect(page.getByText('404 Not found')).toHaveCount(0);

  await page.getByRole('button', { name: 'My graphs' }).click();
  await expect.poll(() => app.context().pages().length).toBe(1);
  await graphRow(page, 'shop').getByRole('button', { name: 'Open' }).click();
  await expect((await sitePage(app, page)).getByRole('heading', { name: 'Products' })).toBeVisible();
  await app.close();
});

test('a page on another address is not offered as an example, and the reason is given', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/item?id={id}', '/cart.html')] }]);
  await expect(web.getByLabel('Password')).toBeVisible();
  const elsewhere = site.url.replace('127.0.0.1', 'localhost');
  await address(page).fill(`${elsewhere}/item?id=1`);
  await address(page).press('Enter');
  await expect(page.getByText(`The open page is on ${elsewhere}, but`)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use this page' })).toHaveCount(0);
  await app.close();
});

test('the app itself refuses other schemes and calls from other pages', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [move('/links.html', '/cart.html')] }]);
  await expect(web.getByRole('heading', { name: 'Links' })).toBeVisible();
  // added after the app's listeners, so it sees whether those refused
  await app.evaluate(({ webContents }) => {
    const seen: [string, string, boolean][] = [];
    Object.assign(globalThis, { seen });
    const wc = webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!;
    for (const name of ['will-redirect', 'will-frame-navigate']) {
      wc.on(name as 'will-navigate', (event) => {
        if (event.url.startsWith('shopapp:')) seen.push([name, event.url, event.defaultPrevented]);
      });
    }
  });
  const seen = () => app.evaluate(() => (globalThis as unknown as { seen: unknown[] }).seen);
  await web.getByRole('button', { name: 'Frame' }).click();
  await expect.poll(seen).toContainEqual(['will-frame-navigate', 'shopapp://frame', true]);
  // Playwright's own click would wait for the refused page
  const follow = (name: string) => web.getByRole('link', { name }).evaluate((link) => { (link as HTMLElement).click(); });
  await follow('Open in our app');
  await expect.poll(seen).toContainEqual(['will-frame-navigate', 'shopapp://open', true]);
  await page.getByRole('button', { name: 'Open source' }).click();
  await follow('Open by redirect');
  await expect.poll(seen).toContainEqual(['will-redirect', 'shopapp://open', true]);

  // another window with the app's own bridge
  const answers = await app.evaluate(async ({ app: electron, BrowserWindow }) => {
    const other = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true,
      preload: `${electron.getAppPath()}/out/preload/app.js` } });
    await other.loadURL('about:blank');
    const result = await other.webContents.executeJavaScript(`Promise.all([
      window.api.getState().then(() => 'answered', (e) => e.message),
      window.api.browser.setBounds(null).then(() => 'answered', (e) => e.message),
      window.api.saveNow([['answerScreen', 'g0', '/cart.html', { exists: 'yes', note: '' }]]),
    ])`);
    other.destroy();
    return result;
  });
  expect(answers[0]).toContain('not allowed');
  expect(answers[1]).toContain('not allowed');
  expect(storedGraph(dataDir).screens).toEqual({});
  await app.close();
});

test('the website cannot reach the app, files or other windows', async ({ site }) => {
  const { app, page, web } = await openShop(site);
  await expect(web.getByRole('heading', { name: 'Products' })).toBeVisible();
  const seen = await web.evaluate(async () => {
    const w = window as unknown as Record<string, unknown>;
    const permission = await navigator.permissions.query({ name: 'geolocation' as PermissionName });
    return { types: ['require', 'process', 'api', 'module', 'Buffer'].map((name) => typeof w[name]),
      geolocation: permission.state, popup: window.open('file:///etc/passwd') };
  });
  expect(seen).toEqual({ types: Array(5).fill('undefined'), geolocation: 'denied', popup: null });

  await expect(page.evaluate(() => window.api.browser.open('file:///etc/passwd'))).rejects.toThrow('only http and https');
  await expect(page.evaluate(() => window.api.browser.open('javascript:alert(1)'))).rejects.toThrow('only http and https');
  await web.evaluate(() => { location.href = 'file:///etc/passwd'; });
  await address(page).fill('file:///etc/passwd');
  await address(page).press('Enter');
  await expect(page.locator('#error')).toContainText('only http and https');
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  expect(app.context().pages()).toHaveLength(2);
  await app.close();
});

test('the graph: arrows select, the switch shows every screen, colours follow the answers', async ({ site }) => {
  const { app, page, web } = await openShop(site);
  type Cy = { nodes(): { length: number }; getElementById(id: string): {
    renderedMidpoint(): { x: number; y: number }; hasClass(name: string): boolean } };
  const canvas = page.locator('.graph-canvas');
  const ask = <T>(what: (cy: Cy, id: string) => T, id = ''): Promise<T> => canvas.evaluate(
    (el, [body, arg]) => (0, eval)(`(${body})`)((el as unknown as { _cyreg: { cy: Cy } })._cyreg.cy, arg), [String(what), id]);
  // /inventory.html leads to two screens; /checkout.html is not next to it
  expect(await ask((cy) => cy.nodes().length)).toBe(3);
  await page.getByRole('button', { name: 'Full graph' }).click();
  expect(await ask((cy) => cy.nodes().length)).toBe(4);

  await expect(async () => {
    const at = await ask((cy, id) => cy.getElementById(id).renderedMidpoint(), 'transition 1');
    await canvas.click({ position: at });
    await expect(row(page, '→ /gone.html')).toHaveAttribute('aria-current', 'true', { timeout: 500 });
  }).toPass();
  await answer(page, 'Source exists?', 'Yes').click();
  await answer(page, 'Destination exists?', "Can't check").click();
  expect(await ask((cy, id) => cy.getElementById(id).hasClass('cannot_verify'), 'transition 1')).toBe(true);
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await app.close();
});

test('the website keeps to its column when the window or the divider moves; Help leaves it visible', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site);
  const matches = async () => {
    const box = (await page.locator('.site-area').boundingBox())!;
    const drawn = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0].contentView.children.at(-1)!.getBounds());
    return Math.abs(drawn.x - box.x) <= 1 && Math.abs(drawn.y - box.y) <= 1 && Math.abs(drawn.width - box.width) <= 1
      && Math.abs(drawn.height - box.height) <= 1;
  };
  await expect.poll(matches).toBe(true);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1100, 700));
  await expect.poll(() => page.evaluate(() => innerWidth)).toBe(1100);
  await expect.poll(matches).toBe(true);

  const divider = page.getByRole('separator');
  const from = (await divider.boundingBox())!;
  await page.mouse.move(from.x + 3, 300);
  await page.mouse.down();
  await page.mouse.move(from.x + 63, 300);
  await expect.poll(() => siteVisible(app)).toBe(false);
  await page.mouse.up();
  await expect.poll(() => siteVisible(app)).toBe(true);
  await expect.poll(matches).toBe(true);
  expect((await divider.boundingBox())!.x).toBeCloseTo(from.x + 60, 0);

  await page.getByRole('button', { name: 'Help' }).click();
  await expect(page.getByText('Ctrl+Shift+Enter')).toBeVisible();
  await expect(page.getByText('in this app screens are checked together', { exact: false })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Transition diagram evaluation rubric (v3.1)' })).toBeVisible();
  expect(await siteVisible(app)).toBe(true);
  await page.keyboard.press('Control+1');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Help' })).toBeFocused();
  // a shortcut does nothing to questions that Help hides
  expect(storedGraph(dataDir).screens).toEqual({});

  await page.getByRole('button', { name: 'My graphs' }).click();
  await app.close();
  const again = await launchApp({ dataDir });
  await graphRow(again.page, 'shop').getByRole('button', { name: 'Open' }).click();
  expect((await again.page.getByRole('separator').boundingBox())!.x).toBeCloseTo(from.x + 60, 0);
  await again.app.close();
});
