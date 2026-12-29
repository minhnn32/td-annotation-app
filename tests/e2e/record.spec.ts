import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Step } from '../../src/core/types';
import type { TestSite } from '../site/server';
import { address, answer, graphRow, launchApp, move, openShop, pressInSite, row, siteVisible, storedGraph,
  test } from './helpers';

const bar = (page: Page) => page.getByRole('region', { name: 'Record a path' });
const inBar = (page: Page, name: string) => bar(page).getByRole('button', { name, exact: true });
const steps = (page: Page) => page.getByRole('list', { name: 'Recorded steps' }).getByRole('listitem');
const nameOf = (page: Page, n: number) => page.getByLabel(`Name of step ${n}`);
const yourPath = (page: Page) => page.getByRole('list', { name: 'Paths' }).getByRole('listitem').filter({ hasText: 'Your path' });
const stored = (dataDir: string, i = 0): Step[] => storedGraph(dataDir).answers[i]?.correctedPath ?? [];
const closeWindow = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0].close(); });

/** Without the question about an unsaved recording. */
const quit = async (app: ElectronApplication): Promise<void> => {
  const closed = app.waitForEvent('close');
  await app.evaluate(({ app: electron }) => { setTimeout(() => electron.exit()); });
  await closed;
};

/** The kind and name of every step shown. */
async function shown(page: Page): Promise<string[]> {
  return steps(page).evaluateAll((rows) => rows.map((r) =>
    `${r.querySelector('.kind')!.textContent}: ${r.querySelector('input')!.value}`));
}

async function openAndRecord(site: TestSite, from: string, to: string, confirm?: 'yes' | 'no') {
  const opened = await openShop(site, [{ name: 'shop', transitions: [move(from, to, ['Wrong']), move('/cart.html', '/checkout.html')] }],
    {}, confirm);
  await expect(opened.web).toHaveURL(site.url + from);
  await inBar(opened.page, '● Record path').click();
  await expect(bar(opened.page)).toContainText(`Go to ${to}`);
  return opened;
}

test('a path through the menu: reached, saved, still there after a restart, the answers unchanged', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/inventory.html', '/item?id={id}');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await web.getByRole('link', { name: 'All Items' }).click();
  await expect(bar(page)).not.toContainText('reached');
  await web.getByRole('link', { name: 'Red lamp' }).click();
  await expect(bar(page)).toContainText('✓ Destination reached');
  expect(await shown(page)).toEqual(['Click: Open Menu', 'Click: All Items', 'Click: Red lamp']);

  // one step too many, and a better name
  await page.getByRole('button', { name: 'Delete step 2' }).click();
  await expect(steps(page)).toHaveCount(2);
  await nameOf(page, 2).fill('The red lamp');
  await inBar(page, 'Save path').click();
  await expect(yourPath(page)).toContainText('Open Menu › The red lamp');
  await expect(inBar(page, '● Record path')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Paths' })).toContainText('Wrong');
  await expect.poll(() => stored(dataDir)).toEqual([
    { label: 'Open Menu', kind: 'click', role: 'button', selector: '#menu-button', visibleText: 'Open Menu', url: `${site.url}/inventory.html` },
    { label: 'The red lamp', kind: 'click', role: 'link', selector: 'a[href="/item?id=1"]', visibleText: 'Red lamp',
      url: `${site.url}/inventory.html` }]);
  await quit(app);

  const saved = storedGraph(dataDir);
  expect(saved.answers[0].actions).toBeUndefined();
  expect(saved.screens).toEqual({});
  expect(saved.transitions[0].paths).toEqual([['Wrong']]);
  const again = await launchApp({ dataDir });
  await graphRow(again.page, 'shop').getByRole('button', { name: 'Open' }).click();
  await expect(yourPath(again.page)).toContainText('Open Menu › The red lamp');

  await again.page.getByRole('button', { name: 'Edit names' }).click();
  await nameOf(again.page, 2).fill('');
  await expect(inBar(again.page, 'Save path')).toBeDisabled();
  await expect(bar(again.page)).toContainText('Step 2 needs a name');
  await nameOf(again.page, 2).fill('Red lamp');
  await inBar(again.page, 'Save path').click();
  await expect(yourPath(again.page)).toContainText('Open Menu › Red lamp');

  await again.page.getByRole('button', { name: 'Delete your path' }).click();
  await again.page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(yourPath(again.page)).toBeVisible();
  await again.page.getByRole('button', { name: 'Delete your path' }).click();
  await again.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(yourPath(again.page)).toHaveCount(0);
  await expect.poll(() => stored(dataDir)).toEqual([]);
  await quit(again.app);
});

test('a login gives fill, fill, click, and what was typed is nowhere', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/', '/inventory.html');
  // listens beside the app to everything the website's preload says
  await app.evaluate(({ webContents }) => {
    const heard: unknown[] = [];
    Object.assign(globalThis, { heard });
    const wc = webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!;
    for (const channel of ['site:step', 'site:link', 'site:guard']) wc.ipc.on(channel, (_e, data) => heard.push(data));
  });
  await web.getByLabel('User name').click();
  // "user" is in too many files to look for
  await web.getByLabel('User name').pressSequentially('quokka');
  await web.getByLabel('User name').fill('user');
  await web.getByLabel('Password').click();
  await web.getByLabel('Password').pressSequentially('secret');
  await web.getByRole('button', { name: 'Login' }).click();
  await expect(bar(page)).toContainText('Destination reached');
  expect(await shown(page)).toEqual(['Fill in: User name', 'Fill in: Password', 'Click: Login']);
  const heard = JSON.stringify(await app.evaluate(() => (globalThis as unknown as { heard: unknown[] }).heard));
  expect(heard).toContain('Password');
  expect(heard).not.toMatch(/secret|quokka|"user"/);
  expect(await page.content()).not.toMatch(/secret|quokka/);
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir).map((s) => s.kind)).toEqual(['fill', 'fill', 'click']);
  await quit(app);

  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const path = join(dir, f);
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ? files(path) : statSync(path, { throwIfNoEntry: false })?.isFile() ? [path] : [];
  });
  const all = files(dataDir);
  expect(all.length).toBeGreaterThan(5);
  for (const file of all) expect(readFileSync(file, 'latin1'), file).not.toMatch(/secret|quokka/);
  expect(JSON.stringify(stored(dataDir))).not.toContain('"user"');
});

test('names: hidden ones are only suggested, and a number needs a name', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/app.html', '/app/cart');
  // drawn again on every click; the click goes no further than the app's root
  await web.getByRole('button', { name: 'Cart, empty' }).click();
  // the page did not load anew
  await expect(bar(page)).toContainText('Destination reached');
  await expect(nameOf(page, 1)).toHaveValue('');
  await expect(inBar(page, 'Save path')).toBeDisabled();
  await expect(bar(page)).toContainText('Step 1 needs a name');
  await inBar(page, 'Use "Cart, empty"').click();
  await expect(inBar(page, 'Save path')).toBeEnabled();
  await nameOf(page, 1).fill('42');
  await expect(inBar(page, 'Save path')).toBeDisabled();
  await nameOf(page, 1).fill('Cart');
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toMatchObject([{ label: 'Cart', visibleText: '', role: 'button' }]);

  // the badge
  await web.evaluate(() => { document.cookie = 'cart=1.2; path=/'; });
  await row(page, '→ /checkout.html').click();
  await inBar(page, '● Record path').click();
  await expect(bar(page)).toContainText('Go to /checkout.html');
  await web.locator('.badge').click();
  await expect(steps(page)).toContainText('The page shows "🛒 2"');
  await expect(bar(page)).toContainText('Step 1 needs a name');
  await expect(inBar(page, 'Use "Cart"')).toBeVisible();
  await quit(app);
});

test('a menu that opens on pressing, hidden text, and Back, Reload and the address bar', async ({ site }) => {
  const { app, page, web } = await openAndRecord(site, '/app.html', '/app/orders');
  // Playwright's own click would wait for the element that is replaced
  const menu = (await web.getByRole('button', { name: 'More' }).boundingBox())!;
  await web.mouse.click(menu.x + 5, menu.y + 5);
  await web.getByText('Orders').click();
  await expect(bar(page)).toContainText('Destination reached');
  expect(await shown(page)).toEqual(['Click: More', 'Click: Orders']);
  await expect(bar(page).getByRole('alert')).toBeHidden();

  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(bar(page)).not.toContainText('Destination reached');
  await expect(bar(page).getByRole('alert')).toContainText('You used Back.');
  await address(page).fill('/app/orders');
  await address(page).press('Enter');
  await expect(bar(page).getByRole('alert')).toContainText('You used Back, an address');
  await expect(page.getByText('404 Not found')).toBeVisible();
  await expect(bar(page)).not.toContainText('Destination reached');
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(bar(page).getByRole('alert')).toContainText('Reload');
  await quit(app);
});

test('only what a person does counts; Enter, hover, other fields, and typed text in the address', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/form.html', '/search.html');
  await web.evaluate(() => {
    document.querySelector('button')!.click();
    document.querySelector('textarea')!.dispatchEvent(new InputEvent('input', { bubbles: true }));
  });
  await web.getByText('I agree').click();
  await web.getByLabel('Comment').pressSequentially('private words');
  await web.getByLabel('Story').click();
  await web.getByLabel('Story').pressSequentially('hush');
  await web.getByRole('button', { name: 'Find' }).hover();
  await pressInSite(app, 'H', ['control']);
  await expect(steps(page)).toHaveCount(4);
  await web.getByLabel('Search for').pressSequentially('lamps');
  await web.getByLabel('Search for').press('Enter');
  await expect(bar(page)).toContainText('Destination reached');
  expect(await shown(page)).toEqual(['Click: I agree', 'Fill in: ', 'Fill in: ', 'Hover: Find', 'Fill in: Search for',
    'Press Enter in: Search for']);
  await expect(web).toHaveURL(/q=lamps/);
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await inBar(page, 'Use "Comment"').click();
  await inBar(page, 'Use "Story"').click();
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toHaveLength(7);
  expect(stored(dataDir)[6].url).toBe(`${site.url}/search.html?q=`);
  expect(JSON.stringify(storedGraph(dataDir))).not.toMatch(/private|hush|lamps/);
  await quit(app);
});

test('every selector leads back to the element, and none depends on this visit', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/selectors.html?q=lamps', '/cart.html');
  await web.getByRole('button', { name: 'Generated' }).click();
  await web.getByRole('link', { name: 'Top again' }).click();
  await web.getByRole('button', { name: 'Tested' }).click();
  await web.getByLabel('Medium').click();
  await web.getByRole('button', { name: 'Chat' }).click();
  await web.getByRole('link', { name: 'Next' }).click();
  await expect(steps(page)).toHaveCount(6);
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toHaveLength(6);
  const selectors = stored(dataDir).map((s) => s.selector);
  expect(selectors[2]).toBe('[data-test="buy-1"]');
  expect(selectors[3]).toBe('input[name="size"][value="m"]');
  expect(selectors[4]).toMatch(/^.*shop-chat >>> .*button$/);
  expect(selectors.join()).not.toMatch(/radix|lamps/);
  expect(await web.evaluate((all) => all.map((selector) => {
    let root: ParentNode = document;
    const found = selector.split(' >>> ').map((part) => {
      const matching = root.querySelectorAll(part);
      root = matching[0].shadowRoot ?? root;
      return matching;
    }).at(-1)!;
    return found.length === 1 && (found[0].textContent || (found[0] as HTMLInputElement).value);
  }), selectors)).toEqual(['Generated', 'Top again', 'Tested', 'm', 'Chat', 'Next']);
  await quit(app);
});

test('the guard: refused, the click does not happen and is no step', async ({ site }) => {
  const { app, page, web } = await openAndRecord(site, '/guard.html', '/deleted.html', 'no');
  await web.getByRole('button', { name: 'Delete account' }).click();
  await web.getByRole('link', { name: 'ログアウト' }).click();
  await web.getByLabel('Why').press('Enter');
  await web.getByRole('button', { name: 'Remove' }).click();
  await expect(web).toHaveTitle('clicked');
  await expect.poll(() => shown(page)).toEqual(['Click: Remove']);
  await expect(web).toHaveURL(`${site.url}/guard.html`);
  expect(site.requests).not.toContain('/delete');
  // without recording too
  await inBar(page, 'Discard').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await web.getByRole('button', { name: 'Delete account' }).click();
  await web.getByRole('link', { name: 'Payment' }).click();
  await expect(web).toHaveURL(`${site.url}/sent.html`);
  expect(site.requests).not.toContain('/delete');
  await quit(app);
});

test('the guard: accepted, the click goes on and is a step', async ({ site }) => {
  const { app, page, web } = await openAndRecord(site, '/guard.html', '/deleted.html', 'yes');
  await web.getByRole('button', { name: 'Delete account' }).click();
  await expect(bar(page)).toContainText('Destination reached');
  expect(await shown(page)).toEqual(['Click: Delete account']);
  await quit(app);
});

test('an unsaved recording is asked about before leaving it', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/inventory.html', '/cart.html');
  const dialog = page.getByRole('dialog');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page)).toHaveCount(1);

  await row(page, '→ /checkout.html').click();
  await expect.poll(() => siteVisible(app)).toBe(false);
  await dialog.getByRole('button', { name: 'Keep recording' }).click();
  await expect(row(page, '→ /cart.html')).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => siteVisible(app)).toBe(true);
  // still on
  await web.getByRole('link', { name: 'Cart', exact: true }).click();
  await expect(steps(page)).toHaveCount(2);

  await page.getByRole('button', { name: 'My graphs' }).click();
  await expect(dialog).toContainText('step 2 needs a name');
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Keep recording' }).click();
  await nameOf(page, 2).fill('Cart');

  await closeWindow(app);
  await dialog.getByRole('button', { name: 'Keep recording' }).click();
  await inBar(page, '■ Stop').click();
  await page.getByRole('button', { name: 'Next unanswered' }).click();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(row(page, '→ /checkout.html')).toHaveAttribute('aria-current', 'true');
  await expect.poll(() => stored(dataDir).map((s) => s.label)).toEqual(['Open Menu', 'Cart']);

  // discard, and nothing to ask without steps
  await inBar(page, '● Record path').click();
  await expect(bar(page)).toContainText('Go to /checkout.html');
  await row(page, '→ /cart.html').click();
  await expect(dialog).toHaveCount(0);
  await expect(yourPath(page)).toBeVisible();
  await page.getByRole('button', { name: 'Record again' }).click();
  await expect(bar(page)).toContainText('Go to /cart.html');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page)).toHaveCount(1);
  await closeWindow(app);
  const closed = page.waitForEvent('close');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await closed;
  expect(stored(dataDir).map((s) => s.label)).toEqual(['Open Menu', 'Cart']);
  await app.close().catch(() => {});
});

test('closing the app can save the recording', async ({ site }) => {
  const { app, page, web, dataDir } = await openAndRecord(site, '/inventory.html', '/cart.html');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page)).toHaveCount(1);
  await closeWindow(app);
  const closed = page.waitForEvent('close');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await closed;
  expect(stored(dataDir).map((s) => s.label)).toEqual(['Open Menu']);
  await app.close().catch(() => {});
});

test('recording is optional, needs a source that opens, and stops nothing', async ({ site }) => {
  const { app, page, dataDir } = await openShop(site, [{ name: 'shop', transitions: [
    move('/item?id={id}', '/cart.html'), move('/empty', '/cart.html')] }]);
  await expect(inBar(page, '● Record path')).toBeDisabled();
  await expect(bar(page)).toContainText('first set an example page');
  await answer(page, 'Source exists?', "Can't check").click();
  await answer(page, 'Destination exists?', 'Yes').click();
  await page.getByRole('button', { name: 'Next unanswered' }).click();
  await inBar(page, '● Record path').click();
  await expect(page.locator('#error')).toContainText('the source page did not open');
  await expect(inBar(page, '● Record path')).toBeVisible();
  expect(stored(dataDir)).toEqual([]);
  await quit(app);
});

test('a page that changes its address while the next one loads', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/leaving.html', '/slow.html')] }]);
  await expect(web.getByRole('heading', { name: 'Leaving' })).toBeVisible();
  // Playwright's own click would wait for the page
  const follow = (name: string) => web.getByRole('link', { name }).evaluate((link) => { (link as HTMLElement).click(); });
  // toHaveURL would wait for it too
  const left = () => expect.poll(() => web.url()).toMatch(/\?left$/);
  await follow('Slow');
  await left();
  await expect(page.getByText('Waiting for the website')).toBeVisible();
  await expect.poll(() => siteVisible(app)).toBe(false);
  site.releaseSlow();
  await expect(web.getByRole('heading', { name: 'Slow page' })).toBeVisible();
  await expect.poll(() => siteVisible(app)).toBe(true);

  await page.getByRole('button', { name: 'Open source' }).click();
  await expect(web.getByRole('heading', { name: 'Leaving' })).toBeVisible();
  await follow('Nothing');
  await left();
  site.releaseSlow();
  await expect(page.getByRole('alert').filter({ hasText: 'answered without a page' })).toBeVisible();
  await quit(app);
});
