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
  await expect(bar(page)).not.toContainText('Destination reached');
  await expect(bar(page).getByRole('status')).toHaveText('Not sure whether the steps that are left lead to the destination.');
  await expect(bar(page).getByRole('alert')).toContainText('You deleted a step. Save the path, then replay it');
  await nameOf(page, 2).fill('The red lamp');
  await inBar(page, 'Save path').click();
  await expect(yourPath(page)).toContainText('Open Menu › The red lamp');
  await expect(inBar(page, '● Record path')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Paths' })).toContainText('Wrong');
  await expect.poll(() => stored(dataDir)).toEqual([
    { label: 'Open Menu', kind: 'click', role: 'button', selector: '#menu-button', name: 'Open Menu', visibleText: 'Open Menu', url: `${site.url}/inventory.html` },
    { label: 'The red lamp', kind: 'click', role: 'link', selector: 'a[href="/item?id=1"]', name: 'Red lamp', visibleText: 'Red lamp',
      url: `${site.url}/inventory.html` }]);
  await quit(app);

  const saved = storedGraph(dataDir);
  expect(saved.answers[0]).toMatchObject({ pathReached: 'unsure', pathByHand: false });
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
  await expect.poll(() => storedGraph(dataDir).answers[0]).toMatchObject({ correctedPath: [{}, { label: 'Red lamp' }], pathReached: 'unsure' });

  await again.page.getByRole('button', { name: 'Delete your path' }).click();
  await again.page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(yourPath(again.page)).toBeVisible();
  await again.page.getByRole('button', { name: 'Delete your path' }).click();
  await again.page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(yourPath(again.page)).toHaveCount(0);
  await expect.poll(() => stored(dataDir)).toEqual([]);
  expect(storedGraph(dataDir).answers[0]).not.toHaveProperty('pathReached');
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
  await inBar(page, 'Use "Cart"').click();
  await expect(inBar(page, 'Save path')).toBeEnabled();
  await nameOf(page, 1).fill('42');
  await expect(inBar(page, 'Save path')).toBeDisabled();
  await nameOf(page, 1).fill('Cart');
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toMatchObject([{ label: 'Cart', name: 'Cart, empty', visibleText: '', role: 'button' }]);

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
  const { app, page, web, dataDir } = await openAndRecord(site, '/app.html', '/app/orders');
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
  await inBar(page, 'Save path').click();
  await expect.poll(() => storedGraph(dataDir).answers[0]).toMatchObject({ pathReached: 'no', pathByHand: true });
  // recorded anew, nothing of the one before is left
  await page.getByRole('button', { name: 'Record again' }).click();
  await expect(bar(page)).toContainText('Go to /app/orders');
  await web.getByRole('button', { name: 'Cart, empty' }).click();
  await nameOf(page, 1).fill('Cart');
  await inBar(page, 'Save path').click();
  await expect.poll(() => storedGraph(dataDir).answers[0]).toMatchObject({ pathReached: 'no', pathByHand: false });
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

/** Records on a page with this body; `opened` is what openAndRecord returns. */
async function recordOn(site: TestSite, body: string, confirm?: 'yes' | 'no') {
  site.pages['/page.html'] = body;
  return openAndRecord(site, '/page.html', '/cart.html', confirm);
}
const center = async (web: Page, selector: string) => {
  const box = (await web.locator(selector).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};

test('fields named like properties of the page hide nothing from the guard', async ({ site }) => {
  const names = ['children', 'id', 'parentElement', 'parentNode', 'getAttribute', 'matches', 'closest', 'getRootNode', 'localName',
    'getBoundingClientRect', 'querySelectorAll', 'isContentEditable', 'isConnected'];
  const { app, page, web } = await recordOn(site, `<img name="querySelectorAll" alt=""><img name="createTreeWalker" alt="">
    <form method="post" action="/delete" onsubmit="document.title = 'sent'; return false">${names.map((n) => `<input name="${n}" size="3">`).join('')}
    <button type="button">Plain</button><button>Delete account</button></form>`, 'no');
  // Playwright's own click is misled by such fields
  const click = async (tag: string, n: number) => web.mouse.click(...await web.evaluate(([name, i]) => {
    const { x, y, width, height } = document.getElementsByTagName(name as string)[i as number].getBoundingClientRect();
    return [x + width / 2, y + height / 2] as const;
  }, [tag, n]));
  await click('button', 1);
  await click('input', 1);
  await web.keyboard.type('x');
  await click('button', 2);
  await click('button', 0);
  await expect(steps(page)).toHaveCount(3);
  expect(await shown(page)).toEqual(['Click: Plain', 'Fill in: ', 'Click: Open Menu']);
  await expect(web).toHaveTitle('Test page');
  await quit(app);
});

test('a click the guard cannot check is cancelled, and the annotator is told', async ({ site }) => {
  const { app, page, web } = await recordOn(site, '<button onclick="document.title = \'clicked\'">Go</button>', 'yes');
  // the world of the preload
  const inPreload = (code: string) => app.evaluate(({ webContents }, script) => webContents.getAllWebContents()
    .find((c) => c.getURL().startsWith('http'))!.executeJavaScriptInIsolatedWorld(999, [{ code: script }]), code);
  await inPreload('window.kept = getComputedStyle; window.getComputedStyle = () => { throw new Error("broken"); }; 0');
  await web.getByRole('button', { name: 'Go' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Your click was cancelled' })).toBeVisible();
  await expect(web).toHaveTitle('Test page');
  await expect(steps(page)).toHaveCount(0);
  await inPreload('window.getComputedStyle = window.kept; 0');
  await web.getByRole('button', { name: 'Go' }).click();
  await expect(web).toHaveTitle('clicked');
  await expect(page.getByText('Your click was cancelled')).toBeHidden();
  await expect(steps(page)).toHaveCount(1);
  await quit(app);
});

test('Enter and Space that the page handles by itself', async ({ site }) => {
  const body = `<form><label>City <input id="city"></label></form>
    <div role="button" tabindex="0" id="more" onkeydown="document.title += '+'" onclick="document.title += '!'">More</div>
    <div role="button" tabindex="0" onkeydown="document.title = 'deleted'">Delete account</div>
    <script>document.getElementById('city').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); history.pushState(null, '', '/found'); }
    };</script>`;
  const { app, page, web } = await recordOn(site, body, 'no');
  await web.getByLabel('City').pressSequentially('Nomi');
  await web.getByLabel('City').press('Enter');
  await expect(web).toHaveURL(`${site.url}/found`);
  await web.locator('#more').press('Enter');
  await web.locator('#more').press(' ');
  await web.getByRole('button', { name: 'Delete account' }).press('Enter');
  await web.getByRole('button', { name: 'Delete account' }).press(' ');
  // the browser's own click for a key is counted once
  await web.getByRole('button', { name: 'Open Menu' }).press('Enter');
  await expect(steps(page)).toHaveCount(5);
  expect(await shown(page)).toEqual(['Fill in: City', 'Press Enter in: City', 'Click: More', 'Click: More', 'Click: Open Menu']);
  await expect(web).toHaveTitle('Test page++');
  await quit(app);
});

test('the same field on the next screen of the page is filled in again', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<div id="form"><label>First <input id="f"></label></div><button id="next">Next</button> <a href="#two">Two</a>
    <script>document.getElementById('next').onclick = () => { document.querySelector('#form label').firstChild.data = 'Second ';
      document.getElementById('f').value = ''; };</script>`);
  await web.getByLabel('First').dblclick();
  await web.getByLabel('First').pressSequentially('a');
  await web.getByRole('button', { name: 'Next' }).click();
  await web.getByLabel('Second').pressSequentially('b');
  // both clicks count, also on a link that stays on the page
  await web.getByRole('button', { name: 'Next' }).dblclick();
  await web.getByRole('link', { name: 'Two' }).click();
  await expect(web).toHaveURL(/#two$/);
  await web.getByRole('link', { name: 'Two' }).dblclick();
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page).last()).toContainText('Click');
  await expect.poll(() => shown(page)).toEqual(['Fill in: First', 'Click: Next', 'Fill in: Second', 'Click: Next', 'Click: Next',
    'Click: Two', 'Click: Two', 'Click: Two', 'Click: Open Menu']);
  await quit(app);
});

test('no click is lost silently: long addresses, something opening under the pointer, frames', async ({ site }) => {
  const { app, page, web, dataDir } = await recordOn(site, `<a id="_r_1_" href="#${'x'.repeat(1500)}">Long</a>
    <div id="box" style="position: relative; width: 200px; height: 60px"><button id="open">Options</button></div>
    <iframe srcdoc="<button>Inside</button>" width="200" height="80"></iframe>
    <script>document.getElementById('open').onpointerdown = () => {
      const over = document.createElement('div'); over.style = 'position: absolute; inset: 0; background: #eee';
      document.getElementById('box').append(over);
    };</script>`);
  await web.getByRole('link', { name: 'Long' }).click();
  await expect(steps(page)).toHaveCount(1);
  await web.mouse.click(...await center(web, '#open'));
  await expect(steps(page)).toHaveCount(2);
  expect(await shown(page)).toEqual(['Click: Long', 'Click: Options']);
  await expect(bar(page).getByRole('alert')).toBeHidden();
  await web.mouse.click(...await center(web, 'iframe'));
  await expect(bar(page).getByRole('alert')).toContainText('a page of its own');
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toHaveLength(2);
  expect(stored(dataDir)[0].selector).not.toMatch(/xxx|_r_/);
  await quit(app);
});

test('the guard looks around icons and at every name, and leaves plain text alone', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<div id="d"><i id="icon" style="display: inline-block; width: 20px; height: 20px"></i> Delete</div>
    <button id="x" title="Log out">✕</button> <button id="jp" title="ログアウト">✕</button>
    <div id="card" style="cursor: pointer"><span><b id="in">Buy</b></span> now</div>
    <p id="text">Delete</p>
    <script>for (const id of ['d', 'x', 'jp', 'card', 'text']) document.getElementById(id).addEventListener('click', () => { document.title += ' ' + id; });</script>`, 'no');
  for (const selector of ['#icon', '#x', '#jp', '#in', '#text']) await web.locator(selector).click();
  await expect(web).toHaveTitle('Test page text');
  await expect(steps(page)).toHaveCount(1);
  expect(await shown(page)).toEqual(['Click: Delete']);
  await quit(app);
});

test('names, texts below the first screen and elements inside shadow roots', async ({ site }) => {
  const { app, page, web, dataDir } = await recordOn(site, `<style>html, body { height: 100% } body { overflow-x: hidden }</style>
    <button title="Settings">✕</button><x-list></x-list><div style="height: 2000px"></div><button>Far below</button>
    <script>document.querySelector('x-list').attachShadow({ mode: 'open' }).innerHTML = '<div><div><span><button>B</button></span></div></div>'
      + '<span><button>A</button></span>';</script>`);
  await web.getByTitle('Settings').click();
  await expect(inBar(page, 'Use "Settings"')).toBeVisible();
  await inBar(page, 'Use "Settings"').click();
  await web.getByRole('button', { name: 'A', exact: true }).click();
  await web.getByRole('button', { name: 'B', exact: true }).hover();
  await pressInSite(app, 'H', ['control']);
  await expect(steps(page)).toHaveCount(3);
  await web.getByRole('button', { name: 'Far below' }).click();
  await expect(steps(page)).toHaveCount(4);
  expect(await shown(page)).toEqual(['Click: Settings', 'Click: A', 'Hover: B', 'Click: Far below']);
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toHaveLength(4);
  expect(stored(dataDir)[0]).toMatchObject({ label: 'Settings', name: 'Settings', visibleText: '✕' });
  expect(await web.evaluate((selectors) => selectors.map((selector) => {
    const [host, inner] = selector.split(' >>> ');
    return [...document.querySelector(host)!.shadowRoot!.querySelectorAll(inner)].map((e) => e.textContent);
  }), stored(dataDir).slice(1, 3).map((s) => s.selector))).toEqual([['A'], ['B']]);
  await quit(app);
});

test('inside something with a pointer cursor the element clicked is meant, and all around it is checked', async ({ site }) => {
  const { app, page, web, dataDir } = await recordOn(site, `<style>.p { cursor: pointer }</style>
    <div class="p" id="row">Order 12 <span id="del">Delete</span></div>
    <ul class="p"><li id="orders">Orders</li><li id="help">Help</li></ul>
    <div class="p" title="Log out"><b id="cross">✕</b></div>
    <div class="p" id="outer"><div tabindex="0" id="tab"><i id="in">Tab</i></div></div>
    <script>document.getElementById('del').addEventListener('click', () => { document.title = 'deleted'; });</script>`, 'no');
  for (const id of ['del', 'orders', 'help', 'cross', 'in']) await web.locator(`#${id}`).click();
  await expect(steps(page)).toHaveCount(3);
  expect(await shown(page)).toEqual(['Click: Orders', 'Click: Help', 'Click: Tab']);
  await expect(web).toHaveTitle('Test page');
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir).map((s) => s.selector)).toEqual(['#orders', '#help', '#tab']);
  await quit(app);
});

test('accepted, a risky word inside a row is stored itself, not the row', async ({ site }) => {
  const { app, page, web, dataDir } = await recordOn(site,
    '<div style="cursor: pointer" id="row">Order 12 <span id="del">Delete</span></div>', 'yes');
  await web.locator('#del').click();
  await expect(steps(page)).toHaveCount(1);
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toMatchObject([{ label: 'Delete', selector: '#del' }]);
  await quit(app);
});

test('a search that writes the address while typing is one step, a new screen with the same field another', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<label>Search <input id="path"></label> <label>Filter <input id="hash"></label>
    <label><span id="name">First code</span> <input id="code"></label>
    <script>
      const on = (id, then) => { document.getElementById(id).oninput = (e) => then(e.target); };
      on('path', (e) => history.replaceState(null, '', '/find/' + e.value));
      on('hash', (e) => history.replaceState(null, '', '#q=' + e.value));
      // goes on to the next screen by itself
      on('code', (e) => { if (e.value.length === 3) { e.value = ''; history.pushState(null, '', '/second');
        document.getElementById('name').textContent = 'Second code'; } });
    </script>`);
  await web.getByLabel('Search').pressSequentially('lamp');
  await web.getByLabel('Filter').pressSequentially('lamp');
  await web.getByLabel('First code').pressSequentially('123');
  await web.getByLabel('Second code').pressSequentially('45');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page).last()).toContainText('Click');
  expect(await shown(page)).toEqual(['Fill in: Search', 'Fill in: Filter', 'Fill in: First code', 'Fill in: Second code',
    'Click: Open Menu']);
  await quit(app);
});

test('a key that the page cancels on a real button is reported as a missing step', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<button id="own">Own</button> <button>Plain</button>
    <script>document.getElementById('own').onkeydown = (e) => { e.preventDefault(); document.title = 'done'; };</script>`);
  await web.getByRole('button', { name: 'Plain' }).press('Enter');
  await web.getByRole('button', { name: 'Plain' }).press(' ');
  await expect(steps(page)).toHaveCount(2);
  await expect(bar(page).getByRole('alert')).toBeHidden();
  await web.getByRole('button', { name: 'Own' }).press('Enter');
  await expect(web).toHaveTitle('done');
  await expect(bar(page).getByRole('alert')).toContainText('a step is missing');
  await expect(steps(page)).toHaveCount(2);
  await quit(app);
});

test('closing right after an answer to the question asks again', async ({ site }) => {
  const { app, page, web } = await openAndRecord(site, '/inventory.html', '/cart.html');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(steps(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'My graphs' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  // the button and the wish to close in one task
  const cancelled = await page.evaluate(() => {
    [...document.querySelectorAll<HTMLElement>('dialog button')].find((b) => b.textContent === 'Keep recording')!.click();
    return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  });
  expect(cancelled).toBe(true);
  await expect(dialog).toHaveCount(1);
  await expect(dialog).toContainText('Your path is not saved');
  const closed = page.waitForEvent('close');
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await closed;
  await app.close().catch(() => {});
});

test('a double click counts once on a link to another address, twice on one to "#" or the same page', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<a href="#" id="plus">Plus</a> <a href="/page.html" onclick="event.preventDefault()">Here</a>
    <a href="#/orders">Orders</a> <a href="/slow.html">Slow</a>`);
  await web.getByRole('link', { name: 'Plus' }).dblclick();
  await web.getByRole('link', { name: 'Here' }).dblclick();
  await web.getByRole('link', { name: 'Orders' }).dblclick();
  await expect(web).toHaveURL(/#\/orders$/);
  const { x, y } = (await web.getByRole('link', { name: 'Slow' }).boundingBox())!;
  await web.mouse.dblclick(x + 5, y + 5);
  await expect(steps(page).last().getByRole('textbox')).toHaveValue('Slow');
  site.releaseSlow();
  await expect(web.getByRole('heading', { name: 'Slow page' })).toBeVisible();
  expect(await shown(page)).toEqual(['Click: Plus', 'Click: Plus', 'Click: Here', 'Click: Here', 'Click: Orders', 'Click: Slow']);
  await quit(app);
});

test('a wrapper with a pointer cursor gives its name to what is inside, and is asked about by its title', async ({ site }) => {
  const { app, page, web, dataDir } = await recordOn(site, `<style>.p { cursor: pointer }</style>
    <div class="p" title="Settings"><b id="gear">✕</b></div>
    <div class="p" title="Delete order"><b id="risky">Order</b> <i>12</i></div>
    <div class="p" aria-label="Log out"><b id="exit">Leave</b> <i>now</i></div>
    <div title="Delete order"><b id="calm">Text</b> <i>12</i></div>
    <script>for (const e of document.querySelectorAll('b')) e.addEventListener('click', () => { document.title += ' ' + e.id; });</script>`, 'no');
  for (const id of ['gear', 'risky', 'exit', 'calm']) await web.locator(`#${id}`).click();
  await expect(web).toHaveTitle('Test page gear calm');
  await expect(steps(page)).toHaveCount(2);
  await inBar(page, 'Use "Settings"').click();
  await inBar(page, 'Save path').click();
  await expect.poll(() => stored(dataDir)).toMatchObject([{ label: 'Settings', name: 'Settings', selector: '#gear' }, { selector: '#calm' }]);
  await quit(app);
});

test('an icon button inside a named link is asked about by the name of the link', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<a href="#gone" aria-label="Delete all" id="d"><button><svg width="30" height="30"></svg></button></a>
    <button onclick="document.title = 'clicked'">Go</button>`, 'no');
  await web.locator('#d svg').click();
  await web.getByRole('button', { name: 'Go' }).click();
  await expect(web).toHaveTitle('clicked');
  expect(await shown(page)).toEqual(['Click: Go']);
  await expect(web).toHaveURL(`${site.url}/page.html`);
  await quit(app);
});

test('a control without a name is not asked about because of the text of the page around it', async ({ site }) => {
  const { app, page, web } = await recordOn(site, `<div onclick=""><header><a href="#">Log out</a> Everything for your home and your garden</header>
    <div onclick="" style="cursor: pointer">Red lamp. Free delivery when you pay by card this week <button id="heart"><svg width="30" height="30"></svg></button></div>
    <table><tr onclick=""><td><input type="checkbox" id="row"></td><td>Mail from Ann: she will send the rest later this week</td></tr></table>
    <button id="icon"><svg width="30" height="30"></svg></button>
    <div onclick="" aria-label="Delete the red lamp and all that belongs to it"><p>A long text about the lamp that is certainly not a name</p><button id="risky"><svg width="30" height="30"></svg></button></div>
    </div><script>window.log = ''; document.addEventListener('click', (e) => { log += ' ' + e.target.closest('[id]')?.id; });</script>`, 'no');
  for (const id of ['heart', 'row', 'icon', 'risky']) await web.locator(`#${id}`).click();
  // what the nearest one is called counts, however long that and its text are
  expect(await web.evaluate('log')).toBe(' heart row icon');
  await expect(bar(page).getByRole('listitem')).toHaveCount(3);
  await quit(app);
});

test('a risky title longer than a name may be is asked about, not cancelled unasked', async ({ site }) => {
  const { app, web } = await recordOn(site, `<div onclick="" aria-label="Delete the order ${'and all that belongs to it '.repeat(10)}">
    <button id="risky"><svg width="30" height="30"></svg></button></div>
    <script>document.getElementById('risky').addEventListener('click', () => { document.title += ' clicked'; });</script>`, 'yes');
  await web.locator('#risky').click();
  await expect(web).toHaveTitle('Test page clicked');
  await quit(app);
});
