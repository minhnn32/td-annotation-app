import { _electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Graph, Site, Transition } from '../../src/core/types';
import { startSite, type TestSite } from '../site/server';
import { test as base, watch } from './fixtures';

export const FIXTURES = resolve(__dirname, '../fixtures/graphs');

export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'tda-e2e-'));

export interface Launched { app: ElectronApplication; page: Page; dataDir: string }

/** `folder` or `files` is what the next "Import folder" / "Import files" dialog returns; `confirm` answers the guard. */
export async function launchApp({ dataDir = tempDir(), folder, files, confirm }:
  { dataDir?: string; folder?: string; files?: string[]; confirm?: 'yes' | 'no' } = {}): Promise<Launched> {
  const env = { ...process.env, TDA_DATA_DIR: dataDir } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.TDA_TEST_DIALOG_PATHS;
  delete env.TDA_TEST_CONFIRM;
  if (confirm) env.TDA_TEST_CONFIRM = confirm;
  const chosen = folder ? [folder] : files;
  if (chosen) env.TDA_TEST_DIALOG_PATHS = JSON.stringify(chosen);
  const app = await _electron.launch({ args: ['--no-sandbox', resolve(__dirname, '../..')], env });
  await watch(app);
  const page = await app.firstWindow();
  return { app, page, dataDir };
}

export async function start(page: Page, name = 'Aki'): Promise<void> {
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
}

/** The row of the import preview for one file. */
export const previewRow = (page: Page, file: string): Locator =>
  page.getByRole('row').filter({ has: page.getByRole('cell', { name: file, exact: true }) });

/** The row of the graph list for one graph. */
export const graphRow = (page: Page, name: string): Locator =>
  page.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) });

/** Imports the fixture folder with one address for each website. */
export async function importFixtures(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Import folder' }).click();
  await previewRow(page, 'shop.json').getByLabel('Address').fill('http://shop.test');
  await previewRow(page, 'linkding.json').getByLabel('Address').fill('http://links.test');
  await page.getByRole('button', { name: /^Import \d+ graphs?$/ }).click();
  await page.getByRole('button', { name: 'Go to My graphs' }).click();
}

const json = (...path: string[]) => JSON.parse(readFileSync(join(...path), 'utf8'));

/** For each stored graph the website it was saved under, as "name address". */
export function storedWebsites(dataDir: string): Record<string, string> {
  const sites = new Map<string, string>(
    json(dataDir, 'sites.json').map((s: { id: string; name: string; baseUrl: string }) => [s.id, `${s.name} ${s.baseUrl}`]));
  return Object.fromEntries(readdirSync(join(dataDir, 'graphs')).filter((f) => f.endsWith('.json'))
    .map((f) => json(dataDir, 'graphs', f)).map((g) => [g.name, sites.get(g.siteId)]));
}

/** Makes the main process hold back one method of window.api until release() is called. */
export async function hold(app: ElectronApplication, channel: string): Promise<() => Promise<void>> {
  await app.evaluate(({ ipcMain }, name) => {
    ipcMain.removeHandler(name);
    ipcMain.handle(name, () => new Promise((resolve) => {
      (globalThis as { release?: () => void }).release = () => resolve(null);
    }));
  }, channel);
  return async () => {
    await app.evaluate(() => (globalThis as { release?: () => void }).release!());
  };
}

export const move = (origin: string, destination: string, ...paths: string[][]): Transition => ({ role: 'user', origin,
  destination, relation: 'ボタンクリック', label: paths[0]?.at(-1) ?? '', provenance: 'confirmed', paths, evidence: [], cause: '' });

/** A data folder in which graphs of one website are already imported; the first graph has the fingerprint "g0". */
export function seed(baseUrl: string, graphs: (Partial<Graph> & Pick<Graph, 'name' | 'transitions'>)[],
  site: Partial<Site> = {}): string {
  const dataDir = tempDir();
  mkdirSync(join(dataDir, 'graphs'));
  const write = (name: string, data: unknown) => writeFileSync(join(dataDir, name), JSON.stringify(data));
  write('settings.json', { annotator: 'Aki' });
  write('sites.json', [{ id: 's1', name: 'shop', baseUrl, examples: {}, startStates: [], ...site }]);
  graphs.forEach((g, i) => write(`graphs/${g.fingerprint ?? `g${i}`}.json`, { fingerprint: `g${i}`, siteId: 's1',
    importedAt: `2026-01-01T00:00:0${i}Z`, status: 'todo', skipReason: '', hidden: false, screens: {}, answers: {}, ...g }));
  return dataDir;
}

export const storedGraph = (dataDir: string, fingerprint = 'g0'): Graph => json(dataDir, 'graphs', `${fingerprint}.json`);

export const storedSite = (dataDir: string): Site => json(dataDir, 'sites.json')[0];

/** The page shown in the browser column. */
export async function sitePage(app: ElectronApplication, page: Page): Promise<Page> {
  await expect.poll(() => app.context().pages().filter((p) => p !== page).length).toBe(1);
  return app.context().pages().find((p) => p !== page)!;
}

/** Presses a key while the website has the keyboard, the way the system does it. */
export async function pressInSite(app: ElectronApplication, keyCode: string, modifiers: ('control' | 'shift')[]): Promise<void> {
  await app.evaluate(({ webContents }, input) => {
    const site = webContents.getAllWebContents().find((wc) => wc.getURL().startsWith('http'))!;
    site.focus();
    site.sendInputEvent({ type: 'keyDown', ...input });
    site.sendInputEvent({ type: 'keyUp', ...input });
  }, { keyCode, modifiers });
}

/** With the shop website running. */
export const test = base.extend<{ site: TestSite }>({
  site: async ({}, use) => {
    const site = await startSite();
    await use(site);
    await site.close();
  },
});

export type Seeded = Partial<Graph> & Pick<Graph, 'name' | 'transitions'>;
export async function openShop(site: TestSite, graphs: Seeded[], extra = {}, confirm?: 'yes' | 'no') {
  const dataDir = seed(site.url, graphs, extra);
  const { app, page } = await launchApp({ dataDir, confirm });
  await graphRow(page, graphs[0].name).getByRole('button', { name: 'Open' }).click();
  return { app, page, dataDir, web: await sitePage(app, page) };
}

export const answer = (page: Page, question: string, choice: string) =>
  page.getByRole('group', { name: question }).getByRole('button', { name: choice, exact: true });
export const row = (page: Page, text: string) => page.getByRole('navigation', { name: 'Transitions' }).getByRole('button', { name: text });
export const address = (page: Page) => page.getByLabel('Address');

/** Whether the website is drawn, which the app's page cannot tell. */
export const siteVisible = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) =>
  BrowserWindow.getAllWindows()[0].contentView.children.at(-1)!.getVisible());
