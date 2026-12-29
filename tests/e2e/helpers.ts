import { _electron, expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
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
