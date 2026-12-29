import { _electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const FIXTURES = resolve(__dirname, '../fixtures/graphs');

export const tempDir = (): string => mkdtempSync(join(tmpdir(), 'tda-e2e-'));

export interface Launched { app: ElectronApplication; page: Page; dataDir: string }

/** `folder` or `files` is what the next "Import folder" / "Import files" dialog returns. */
export async function launchApp({ dataDir = tempDir(), folder, files }:
  { dataDir?: string; folder?: string; files?: string[] } = {}): Promise<Launched> {
  const env = { ...process.env, TDA_DATA_DIR: dataDir } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.TDA_TEST_DIALOG_PATHS;
  const chosen = folder ? [folder] : files;
  if (chosen) env.TDA_TEST_DIALOG_PATHS = JSON.stringify(chosen);
  const app = await _electron.launch({ args: ['--no-sandbox', resolve(__dirname, '../..')], env });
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
