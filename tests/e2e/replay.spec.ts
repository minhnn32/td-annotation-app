import { expect, type ElectronApplication, type Page } from '@playwright/test';
import type { Step, Transition } from '../../src/core/types';
import { startSite, type TestSite } from '../site/server';
import { address, answer, graphRow, launchApp, move, openShop, pressInSite, row, storedGraph, storedSite, test } from './helpers';

const panel = (page: Page) => page.getByRole('region', { name: 'Replay' });
const bar = (page: Page) => page.getByRole('region', { name: 'Record a path' });
const replay = (page: Page, what = 'path 1') => page.getByRole('button', { name: `Replay ${what}`, exact: true });
const inPanel = (page: Page, name: string) => panel(page).getByRole('button', { name });
const states = (page: Page) => page.getByRole('region', { name: 'Starting states' });
const openStates = (page: Page) => page.getByRole('button', { name: /^Starting states/ }).click();

const step = (site: TestSite, selector: string, text: string, over: Partial<Step> = {}): Step =>
  ({ label: text || 'Icon', kind: 'click', role: 'button', selector, name: text, visibleText: text, url: site.url, ...over });
const answers = (...paths: Step[][]) => Object.fromEntries(paths.map((correctedPath, i) =>
  [i, { reasons: [], note: '', correctedPath, updatedAt: '' }]));

/** Opens a page with this body as the source of a transition to the cart. */
async function openOn(site: TestSite, body: string, paths: string[][], { corrected = [] as Step[], confirm = undefined as 'yes' | 'no' | undefined,
  to = '/cart.html', over = {} as Partial<Transition> } = {}) {
  site.pages['/page.html'] = body;
  const opened = await openShop(site, [{ name: 'shop', transitions: [{ ...move('/page.html', to, ...paths), ...over },
    move('/inventory.html', '/cart.html', ['Cart'], ['2'])], ...(corrected.length && { answers: answers(corrected) }) }], {}, confirm);
  await expect(opened.web).toHaveURL(`${site.url}/page.html`);
  return opened;
}
/** Runs a script where the app's own scripts for the website run. */
const siteContents = (app: ElectronApplication, code: string) => app.evaluate(({ webContents }, script) =>
  webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!.executeJavaScript(script), code);

test('a path through the menu, by button and by Ctrl+P, changes no answer and no page', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [
    move('/cart.html', '/inventory.html', ['Open Menu', 'All Items'], ['open  menu', 'ACCOUNT'])] }]);
  await replay(page).click();
  await expect(panel(page)).toContainText('Replaying: path 1');
  await expect(bar(page)).toBeHidden();
  await expect(panel(page)).toContainText('Step 2 of 2: "All Items"');
  await expect(panel(page)).toContainText('✓ Reached the destination');
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  await expect(bar(page)).toBeVisible();
  await inPanel(page, 'Close').click();
  await expect(panel(page)).toBeHidden();

  // while the website has the keyboard
  await pressInSite(app, 'P', ['control']);
  await expect(panel(page)).toContainText('Replaying');
  await expect(panel(page)).toContainText('✓ Reached the destination');
  // case and spacing; the account needs a login
  await replay(page, 'path 2').click();
  await expect(panel(page)).toContainText('All steps were done, but the page is /, not /inventory.html', { timeout: 10_000 });
  await expect(panel(page).locator('.failed')).toBeVisible();
  expect(storedGraph(dataDir)).toMatchObject({ answers: {}, screens: {}, status: 'todo' });
  await expect(answer(page, 'Source exists?', 'Yes')).toHaveAttribute('aria-pressed', 'false');
  await app.close();
});

test('a step that is not there is named with its number; the same name twice is counted', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/inventory.html', '/cart.html', ['Open Menu', 'Lazy Load']), move('/cart.html', '/checkout.html', ['Remove', 'Checkout'])] }]);
  await replay(page).click();
  await expect(panel(page)).toContainText('Step 2: "Lazy Load" not found', { timeout: 10_000 });
  await web.evaluate(() => { document.cookie = 'cart=1.2; path=/'; });
  await row(page, '→ /checkout.html').click();
  await expect(panel(page)).toBeHidden();
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination');
  await expect(panel(page)).toContainText('Step 1: 2 elements match "Remove"; the first was used.');
  expect(await web.evaluate(() => document.cookie)).toBe('cart=2');
  await app.close();
});

test('a recorded path with an icon replays after a restart', async ({ site }) => {
  const first = await openShop(site, [{ name: 'shop', transitions: [move('/app.html', '/app/cart', ['Wrong'])] }]);
  await bar(first.page).getByRole('button', { name: '● Record path' }).click();
  await expect(bar(first.page)).toContainText('Go to /app/cart');
  await first.web.getByRole('button', { name: 'Cart, empty' }).click();
  await first.page.getByLabel('Name of step 1').fill('Cart');
  await bar(first.page).getByRole('button', { name: 'Save path' }).click();
  await expect.poll(() => storedGraph(first.dataDir).answers[0]?.correctedPath).toHaveLength(1);
  await first.app.close();

  const { app, page } = await launchApp({ dataDir: first.dataDir });
  await graphRow(page, 'shop').getByRole('button', { name: 'Open' }).click();
  const before = storedGraph(first.dataDir);
  await replay(page, 'your path').click();
  await expect(panel(page)).toContainText('Replaying: your path');
  await expect(panel(page)).toContainText('✓ Reached the destination');
  expect(storedGraph(first.dataDir)).toEqual(before);
  await app.close();
});

for (const confirm of ['no', 'yes'] as const) {
  test(`the guard asks during a replay: ${confirm}`, async ({ site }) => {
    const { app, page } = await openShop(site, [{ name: 'shop', transitions: [
      move('/guard.html', '/deleted.html', ['Delete account'])] }], {}, confirm);
    await replay(page).click();
    await expect(panel(page)).toContainText(confirm === 'yes' ? '✓ Reached the destination'
      : 'Stopped, because you chose not to click "Delete account".');
    expect(site.requests.includes('/delete')).toBe(confirm === 'yes');
    expect(site.requests.includes('/deleted.html')).toBe(confirm === 'yes');
    await app.close();
  });
}

const DRAWER = `<style>#drawer { position: fixed; left: 0; top: 0; width: 200px; height: 100%; background: #eee; transform: translateX(-100%);
    transition: transform .5s; z-index: 5 } #drawer.open { transform: none } #burger { opacity: 0; width: 100%; height: 100% }
    html { scroll-behavior: smooth }</style>
  <div style="width: 40px; height: 40px; background: #333"><button id="burger">Open the drawer</button></div>
  <nav id="drawer"><p><a href="#" id="more">More</a></p><p hidden><a href="/checkout.html">Deep</a></p></nav>
  <div style="height: 1500px"></div><p>Deeper</p><a id="low" href="/checkout.html">Low</a>
  <script>document.getElementById('burger').onclick = () => { document.getElementById('drawer').className = 'open'; };
    document.getElementById('more').onclick = (e) => { e.preventDefault(); document.querySelector('p[hidden]').hidden = false; };</script>`;

test('sliding menus, a zoomed website, a badge, and another part of the app with the keyboard', async ({ site }) => {
  const { app, page, web } = await openOn(site, DRAWER, [['Open the drawer', 'More', 'Deep'], ['Low'], ['More']], { to: '/checkout.html' });
  await replay(page, 'path 3').click();
  // closed, it waits outside the page
  await expect(panel(page)).toContainText('Step 1: "More" not found', { timeout: 10_000 });
  await app.evaluate(({ webContents }) => { webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!.setZoomFactor(1.5); });
  await page.getByLabel('Note', { exact: true }).focus();
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await replay(page, 'path 2').click();
  await expect(panel(page)).toContainText('Replaying');
  await expect(panel(page)).toContainText('✓ Reached the destination');

  await app.evaluate(({ webContents }) => { webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!.setZoomFactor(0.8); });
  await web.evaluate(() => { document.cookie = 'cart=1.2; path=/'; });
  await row(page, '→ /cart.html').click();
  await replay(page, 'path 2').click();
  await expect(panel(page)).toContainText('✓ Reached the destination');
  await expect(panel(page)).not.toContainText('elements match');
  await app.close();
});

test('labels of a diagram: a badge, a hidden name, innermost, in a list that scrolls, in a shadow root', async ({ site }) => {
  const body = `<script>const log = (e) => { document.title += ' ' + (e.target.id || e.target.tagName); };</script>
    <a href="#" style="position: fixed; top: 3000px">Offers</a>
    <section aria-label="Lonely"><p>x</p></section><p id="lonely">Lonely</p>
    <h2>Offers</h2><nav aria-label="Offers"><a href="#" id="offers" onclick="log(event)">Offers</a></nav>
    <a href="#" id="bag" aria-label="Bag" onclick="log(event)"><span id="badge">7</span></a>
    <button id="star" aria-label="Star" onclick="log(event)"><img alt="Star" id="img" src="data:," width="20" height="20"><span>Star</span></button>
    <div style="height: 60px; overflow: auto" id="list"><p style="height: 300px">x</p><div onclick="log(event)" id="deep">In the list</div></div>
    <x-shadow></x-shadow><button disabled id="later">Later</button>
    <div style="position: relative"><button id="under">Under</button><div style="position: absolute; inset: 0; background: #ffe">We use cookies</div></div>
    <button id="last" onclick="location.href = '/cart.html'">Last</button>
    <script>document.querySelector('x-shadow').attachShadow({ mode: 'open' }).innerHTML = '<button id="inner">Shadow</button>';
      document.querySelector('x-shadow').onclick = () => { document.title += ' shadow'; };
      setTimeout(() => { document.getElementById('later').disabled = false; }, 2000);
      document.getElementById('lonely').onclick = log;
      document.getElementById('later').onclick = log;
      document.getElementById('last').addEventListener('click', () => { sessionStorage.title = document.title; });</script>`;
  const { app, page, web } = await openOn(site, body, [['Lonely', 'Offers', '7', 'Star', 'In the list', 'Shadow', 'Later', 'Last'], ['Under']]);
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 20_000 });
  await expect(panel(page)).not.toContainText('elements match');
  expect(await web.evaluate(() => sessionStorage.title)).toMatch(/^Test page lonely offers badge (img|SPAN|star) deep shadow later$/);
  await replay(page, 'path 2').click();
  await expect(panel(page)).toContainText('Step 1: "Under" is covered by "We use cookies"', { timeout: 10_000 });
  await app.close();
});

test('recorded steps: a changed selector, a hidden name, Enter and hover', async ({ site }) => {
  const corrected = [step(site, '#moved', 'First'), step(site, '#gone', '', { name: 'Wrench' }), step(site, '#h', 'Hover me', { kind: 'hover' }),
    step(site, '#q', 'Search for', { kind: 'submit' })];
  const { app, page, web } = await openOn(site, `<button id="moved">Other</button><button onclick="document.title += ' first'">First</button>
    <button aria-label="Wrench" onclick="document.title += ' wrench'"><svg width="10" height="10"></svg></button>
    <p id="h" onmouseover="document.title += ' hover'">Hover me</p>
    <form action="/cart.html" onsubmit="sessionStorage.title = document.title"><label>Search for <input id="q" name="q"></label></form>`, [], { corrected });
  await replay(page, 'your path').click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  expect(await web.evaluate(() => sessionStorage.title)).toBe('Test page first wrench hover');
  await app.close();
});

test('forms and hovers of a diagram', async ({ site }) => {
  const body = `<p id="h" onmouseover="history.pushState(null, '', '/hovered')" onclick="document.title = 'clicked'">Offers</p>
    <form action="/cart.html"><label>City <input name="c"></label><button>Go</button></form>`;
  const { app, page } = await openOn(site, body, [], { over: { relation: '正常系入力' } });
  await replay(page).click();
  await expect(panel(page)).toContainText('The diagram gives no steps for this form.');
  await app.close();
  const form = await openOn(site, body, [['Go'], ['City']], { over: { relation: '正常系入力' } });
  await replay(form.page).click();
  await expect(panel(form.page)).toContainText('Step 1: fill in the form yourself, then click "Go"');
  await expect(form.web).toHaveURL(`${site.url}/page.html`);
  await replay(form.page, 'path 2').click();
  await expect(panel(form.page)).toContainText('Step 1: fill in "City" yourself');
  await form.app.close();
  const hover = await openOn(site, body, [['Offers']], { to: '/hovered', over: { relation: 'ホバー' } });
  await replay(hover.page).click();
  await expect(panel(hover.page)).toContainText('✓ Reached the destination');
  await expect(hover.web).toHaveTitle('Test page');
  await hover.app.close();
});

test('the highlight is seen, changes nothing in the page and goes away, also after a failure', async ({ site }) => {
  const { app, page, web } = await openOn(site, `<button id="b" style="margin: 30px">Press</button>
    <div style="position: relative; width: 100px"><button id="u">Under</button><div style="position: absolute; inset: 0">Cover</div></div>
    <script>window.changes = 0; addEventListener('load', () => {
      const box = () => JSON.stringify([...document.querySelectorAll('button')].map((e) => e.getBoundingClientRect()));
      const before = box(); window.seen = new Set();
      new MutationObserver(() => { window.changes++; }).observe(document, { subtree: true, childList: true, attributes: true });
      setInterval(() => { window.moved ||= box() !== before;
        for (const e of document.querySelectorAll('button')) if (getComputedStyle(e).outlineStyle === 'solid') window.seen.add(e.id); }, 20);
    });</script>`, [['Press', 'Under']]);
  await replay(page).click();
  await expect(panel(page)).toContainText('is covered by "Cover"', { timeout: 10_000 });
  await expect.poll(() => web.evaluate(() => document.getAnimations().length)).toBe(0);
  expect(await web.evaluate(() => {
    const { changes, moved, seen } = window as unknown as { changes: number; moved: boolean; seen: Set<string> };
    return { changes, moved, seen: [...seen] };
  })).toEqual({ changes: 0, moved: false, seen: ['b', 'u'] });
  await app.close();
});

test('it ends when the annotator stops it or steps in', async ({ site }) => {
  const { app, page, web } = await openOn(site, '<p id="text">Some text</p>', [['Never']]);
  const begin = async (): Promise<void> => {
    await replay(page).click();
    await expect(panel(page)).toContainText('Step 1 of 1: "Never"');
  };
  await begin();
  await inPanel(page, 'Stop').click();
  await expect(panel(page)).toContainText('Stopped.');
  await begin();
  await web.locator('#text').click();
  await expect(panel(page)).toContainText('Stopped, because you used the website.');
  await begin();
  await pressInSite(app, 'X', []);
  await expect(panel(page)).toContainText('Stopped, because you used the website.');
  await begin();
  await address(page).fill('/cart.html');
  await address(page).press('Enter');
  await expect(panel(page)).toContainText('Stopped, because you went to another page.');
  await begin();
  await row(page, '→ /cart.html').last().click();
  await expect(panel(page)).toContainText('Stopped, because you chose another transition.');
  await expect(web).toHaveURL(`${site.url}/inventory.html`);
  // it still works after all that, and leaving the page while it runs is fine
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination');
  await row(page, '→ /cart.html').first().click();
  await begin();
  await page.getByRole('button', { name: 'My graphs' }).click();
  await expect(page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await app.close();
});

test('an unsaved recording is asked about first, and only one of the two runs', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/inventory.html', '/cart.html', ['Cart'])] }]);
  const record = bar(page).getByRole('button', { name: '● Record path' });
  await record.click();
  await expect(bar(page)).toContainText('Go to /cart.html');
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await expect(bar(page).getByRole('listitem')).toHaveCount(1);
  await replay(page).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Keep recording' }).click();
  await expect(panel(page)).toBeHidden();
  await expect(bar(page)).toContainText('Go to /cart.html');
  await replay(page).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Discard' }).click();
  await expect(panel(page)).toContainText('✓ Reached the destination');
  // the replayed clicks were not recorded
  await expect(bar(page).getByRole('listitem')).toHaveCount(0);
  // a recording takes the place of what was replayed
  await record.click();
  await expect(panel(page)).toBeHidden();
  await app.close();
});

test('a source with a hash is loaded anew, so that its menu is closed again', async ({ site }) => {
  site.pages['/page.html'] = `<button onclick="this.nextElementSibling.hidden = !this.nextElementSibling.hidden">Menu</button>
    <a href="#/orders" hidden>Orders</a>`;
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [
    move('/page.html#/home', '/page.html#/orders', ['Menu', 'Orders'])] }]);
  for (let i = 0; i < 2; i++) {
    await replay(page).click();
    await expect(panel(page)).toContainText('Replaying');
    await expect(panel(page)).toContainText('✓ Reached the destination');
    await expect(web).toHaveURL(/#\/orders$/);
  }
  await app.close();
});

test('a starting state fills the cart, waits for the login, and a path then starts from there', async ({ site }) => {
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [move('/cart.html', '/checkout.html', ['2'],
    ['Checkout'])] }]);
  await openStates(page);
  await expect(states(page)).toContainText('None yet');
  await states(page).getByRole('button', { name: '● Record new' }).click();
  await expect(bar(page)).toContainText('Recording a starting state');
  await expect(web).toHaveURL(`${site.url}/`);
  const logIn = async (): Promise<void> => {
    await web.getByLabel('User name').pressSequentially('user');
    await web.getByLabel('Password').pressSequentially('secret');
  };
  await logIn();
  await web.getByRole('button', { name: 'Login' }).click();
  await web.getByRole('link', { name: 'Red lamp' }).click();
  await web.getByRole('button', { name: 'Add to cart' }).click();
  await web.getByRole('button', { name: 'Open Menu' }).click();
  await web.getByRole('link', { name: 'All Items' }).click();
  await web.getByRole('link', { name: 'Blue chair', exact: true }).click();
  await web.getByRole('button', { name: 'Add to cart' }).click();
  await expect(bar(page).getByRole('listitem')).toHaveCount(9);
  const save = bar(page).getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await bar(page).getByLabel('Name of the starting state').fill('2 items in cart');
  await save.click();
  await expect(bar(page)).toContainText('Optional');
  const [state] = storedSite(dataDir).startStates;
  expect(state).toMatchObject({ name: '2 items in cart', startUrl: '/' });
  expect(state.steps.map((s) => s.label)).toEqual(['User name', 'Password', 'Login', 'Red lamp', 'Add to cart', 'Open Menu', 'All Items',
    'Blue chair', 'Add to cart']);
  expect(JSON.stringify(state)).not.toMatch(/secret|"user"/);

  await page.getByRole('button', { name: 'Reset' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Reset' }).click();
  await openStates(page);
  await states(page).getByRole('button', { name: 'Run 2 items in cart' }).click();
  await expect(panel(page)).toContainText('Fill in "User name" and "Password" without sending it, then press Continue.');
  const again = app.context().pages().find((p) => p !== page)!;
  await again.getByLabel('User name').pressSequentially('user');
  await again.getByLabel('Password').pressSequentially('secret');
  await inPanel(page, 'Continue').click();
  await expect(panel(page)).toContainText('✓ "2 items in cart" is ready', { timeout: 20_000 });
  await expect(again.locator('.badge')).toHaveText('2');

  await replay(page, 'path 2').click();
  await expect(panel(page)).toContainText('✓ Reached the destination');
  await expect(again.locator('.badge')).toHaveText('2');
  expect(await siteContents(app, 'document.cookie')).toContain('cart=1.2');

  await openStates(page);
  await states(page).getByRole('button', { name: 'Delete 2 items in cart' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(states(page)).toContainText('None yet');
  expect(storedSite(dataDir).startStates).toEqual([]);
  await app.close();
});

test('a starting state follows the address of the website, and a taken name keeps the recording open', async ({ site }) => {
  const steps = [{ label: 'Red lamp', kind: 'click' as const, role: 'link', selector: 'a[href="/item?id=1"]', name: 'Red lamp',
    visibleText: 'Red lamp', url: 'http://old.test/inventory.html' }];
  const { app, page, web, dataDir } = await openShop(site, [{ name: 'shop', transitions: [move('/inventory.html', '/item?id={id}')] }],
    { startStates: [{ name: 'Lamp', startUrl: '/inventory.html', steps }] });
  await openStates(page);
  await states(page).getByRole('button', { name: 'Run Lamp' }).click();
  await expect(panel(page)).toContainText('✓ "Lamp" is ready');
  await expect(web).toHaveURL(`${site.url}/item?id=1`);

  // an example page saved afterwards must not bring back an older list
  await openStates(page);
  await states(page).getByRole('button', { name: '● Record new' }).click();
  await web.getByRole('button', { name: 'Login' }).click();
  await expect(bar(page).getByRole('listitem')).toHaveCount(1);
  await bar(page).getByLabel('Name of the starting state').fill('Lamp');
  await bar(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('#error')).toContainText('already a starting state called "Lamp"');
  await bar(page).getByLabel('Name of the starting state').fill('Other');
  await bar(page).getByRole('button', { name: 'Save', exact: true }).click();
  await expect(bar(page)).toContainText('Optional');
  await address(page).fill('/item?id=2');
  await address(page).press('Enter');
  await page.getByRole('button', { name: 'Use this page' }).click();
  await expect.poll(() => storedSite(dataDir)).toMatchObject({ examples: { '/item?id={id}': '/item?id=2' },
    startStates: [{ name: 'Lamp' }, { name: 'Other' }] });
  await app.close();
});

test('not reached: a source that redirects, a destination that sends away or answers with an error, another website', async ({ site }) => {
  const other = await startSite();
  site.pages['/page.html'] = `<a href="/later.html">Later</a> <a href="/gone.html">Gone</a> <a href="${other.url}/cart.html">Away</a>`;
  site.pages['/later.html'] = "<script>setTimeout(() => { location.href = '/'; }, 100);</script>";
  site.pages['/jump.html'] = "<button>Press</button><script>location.replace('/cart.html');</script>";
  const { app, page } = await openShop(site, [{ name: 'shop', transitions: [move('/page.html', '/later.html', ['Later']),
    move('/page.html', '/gone.html', ['Gone']), move('/page.html', '/cart.html', ['Away', 'Checkout']),
    move('/jump.html', '/cart.html', ['Open Menu'])] }]);
  const ends = async (text: string): Promise<void> => {
    await replay(page).click();
    await expect(panel(page)).toContainText(text, { timeout: 10_000 });
    await expect(panel(page)).not.toContainText('✓');
  };
  await ends('All steps were done, but the page is /, not /later.html');
  await row(page, '→ /gone.html').click();
  await ends('The page is /gone.html, but the website answered 404 Not found');
  await row(page, '→ /cart.html').first().click();
  await ends(`Step 1 led to another website (${new URL(other.url).host})`);
  await row(page, '→ /cart.html').last().click();
  await ends('The page was already on /cart.html before step 1');
  await expect(panel(page)).toContainText('The source /jump.html led to /cart.html instead.');
  // the app only does not know
  await expect(panel(page).locator('.unsure')).toBeVisible();
  await expect(panel(page).locator('.failed')).toHaveCount(0);
  await app.close();
  await other.close();
});

test('a stopped replay does not reload a page opened after it', async ({ site }) => {
  const { app, page, web } = await openShop(site, [{ name: 'shop', transitions: [move('/inventory.html', '/checkout.html'),
    move('/slow.html#/a', '/cart.html', ['Cart'])] }]);
  await row(page, '→ /cart.html').click();
  await expect.poll(() => site.requests).toContain('/slow.html');
  await replay(page).click();
  await expect(panel(page)).toContainText('Replaying');
  await address(page).fill('/cart.html');
  await address(page).press('Enter');
  await expect(panel(page)).toContainText('because you went to another page');
  await expect.poll(() => site.requests).toContain('/cart.html');
  await expect(web).toHaveURL(`${site.url}/cart.html`);
  await app.close();
});

test('redrawn and pulsing elements are clicked, and only the control that is meant', async ({ site }) => {
  const { app, page, web } = await openOn(site, `<style>@keyframes pulse { to { transform: scale(1.4) } } #pulse { animation: pulse .17s linear infinite alternate }
      .card { position: relative; width: 300px; height: 90px; border: 1px solid } .card button { position: absolute; inset: 25px 90px }</style>
    <p id="again"></p><button id="pulse">Pulse</button><div role="link" aria-label="Red lamp" class="card"><button id="favourite">Favourite</button></div>
    <a href="#" aria-label="Blue lamp" class="card" id="blue" style="display: block"><button id="heart"></button></a>
    <a href="/cart.html" id="end">End</a><script>
      const draw = () => { document.getElementById('again').innerHTML = '<a href="#" id="redrawn">Redrawn</a>'; };
      draw(); setInterval(draw, 400); sessionStorage.log = '';
      document.addEventListener('click', (e) => { sessionStorage.log += ' ' + (e.target.id || e.target.className); });</script>`,
  [['Redrawn', 'Pulse', 'Red lamp', 'Blue lamp', 'End']]);
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 15_000 });
  expect(await web.evaluate(() => sessionStorage.log)).toBe(' redrawn pulse card blue end');
  await app.close();
});

test('a screen that changes long after the click, a number that is another one now, and a click without effect', async ({ site }) => {
  const corrected = [step(site, '#count', 'Remove (2)'), step(site, '#list > a:nth-of-type(1)', 'Item 1'),
    step(site, '#nothing', 'Nothing'), step(site, '#nothing', 'Nothing'), step(site, '#end', 'End')];
  const { app, page, web } = await openOn(site, `<p id="list"><a href="#">Item 0</a> <a href="#" onclick="sessionStorage.item = 1">Item 1</a></p>
    <button id="next">Next</button><button id="count">Remove (3)</button> <button id="nothing">Nothing</button>
    <a href="/cart.html" id="end">End</a><script>let screen = 1; document.getElementById('next').onclick = () => {
      const now = screen;
      setTimeout(() => { if (now === screen) { screen++; if (screen === 3) location.href = '/cart.html';
        document.title = 'Screen ' + screen; document.getElementById('next').replaceWith(document.getElementById('next')); } }, 1500); };</script>`,
  [['Next', 'Next']], { corrected });
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 15_000 });
  await expect(panel(page)).not.toContainText('saw no change');
  await replay(page, 'your path').click();
  await expect(panel(page)).toContainText('Step 3: the app saw no change after the click.', { timeout: 15_000 });
  await expect(panel(page)).toContainText('✓ Reached the destination');
  // in a list the same number is meant, wherever it is now
  expect(await web.evaluate(() => sessionStorage.item)).toBe('1');
  await app.close();
});

test('after Stop nothing more happens in the page, and a recording keeps the replay line away', async ({ site }) => {
  const { app, page, web } = await openOn(site, '<label>City <input id="city"></label>', [['Never']],
    { corrected: [step(site, '#city', 'City', { kind: 'submit' })] });
  await replay(page, 'your path').click();
  await web.waitForFunction(() => document.getAnimations().length > 0);
  await inPanel(page, 'Stop').click();
  await expect(panel(page)).toContainText('Stopped.');
  // longer than the search that was going on
  await web.evaluate(() => new Promise((done) => { setTimeout(done, 700); }));
  expect(await web.evaluate(() => [document.activeElement!.id, document.getAnimations().length])).toEqual(['', 0]);

  await replay(page).click();
  await expect(panel(page)).toContainText('Step 1 of 1: "Never"');
  await openStates(page);
  await states(page).getByRole('button', { name: '● Record new' }).click();
  await expect(bar(page)).toContainText('Prepare the website');
  await expect(panel(page)).toBeHidden();
  await app.close();
});

test("the website's own question is waited for", async ({ site }) => {
  const { app, page, web } = await openOn(site, `<button onclick="if (confirm('Sure?')) document.getElementById('end').hidden = false">Ask</button>
    <a href="/cart.html" id="end" hidden>End</a>`, [['Ask', 'End']]);
  const asked = web.waitForEvent('dialog');
  await replay(page).click();
  const question = await asked;
  await expect(panel(page)).toContainText('If it shows a message, answer it', { timeout: 10_000 });
  await question.accept();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await app.close();
});

test('a sign-in on another website is passed through', async ({ site }) => {
  const other = await startSite();
  site.pages['/page.html'] = `<a href="${other.url}/pass.html">By script</a> <a href="${other.url}/allow.html">Sign in</a>`;
  other.pages['/pass.html'] = `<script>setTimeout(() => { location.href = '${site.url}/inventory.html'; }, 300);</script>`;
  other.pages['/allow.html'] = `<a href="${site.url}/cart.html">Allow</a>`;
  const signIn = [step(site, 'a:nth-of-type(9)', 'Sign in'), step(site, 'a:nth-of-type(9)', 'Allow', { url: `${other.url}/allow.html` })];
  const { app, page } = await openShop(site, [{ name: 'shop', transitions: [move('/page.html', '/cart.html', ['By script', 'Cart'])],
    answers: answers(signIn) }], { startStates: [{ name: 'Signed in', startUrl: '/page.html', steps: signIn }] });
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await replay(page, 'your path').click();
  await expect(panel(page)).toContainText('Replaying');
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await openStates(page);
  await states(page).getByRole('button', { name: 'Run Signed in' }).click();
  await expect(panel(page)).toContainText('✓ "Signed in" is ready', { timeout: 10_000 });
  await app.close();
  await other.close();
});

test('an app served as 404 reaches its screens, and a named link around an icon button is clicked', async ({ site }) => {
  const { app, page } = await openShop(site, [{ name: 'shop', transitions: [move('/missing-app.html', '/screen', ['Basket'])] }]);
  await expect(page.getByText('404 Not found')).toBeVisible();
  // what such an app would draw on its 404 page
  await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!;
    wc.on('dom-ready', () => void wc.executeJavaScript(`document.body.innerHTML = '<a aria-label="Basket" href="#">'
      + '<button><svg width="30" height="30"></svg></button></a>'; document.querySelector('a').onclick = (e) => {
      e.preventDefault(); history.pushState(null, '', '/screen'); }; 0`));
  });
  await replay(page).click();
  await expect(panel(page)).toContainText('✓ Reached the destination', { timeout: 10_000 });
  await app.close();
});
