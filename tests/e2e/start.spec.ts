// How the app starts and ends: the window, a start that fails, and what no website may get.
import { expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launchApp, move, openShop, start, tempDir, test } from './helpers';

const ROOT = resolve(__dirname, '../..');
const ELECTRON = require('electron') as unknown as string;

/** Starts the app without Playwright, with a script that runs before it. */
function startWith(script: string, dataDir: string) {
  const stub = join(tempDir(), 'stub.cjs');
  writeFileSync(stub, script);
  const env = { ...process.env, TDA_DATA_DIR: dataDir } as Record<string, string>;
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(ELECTRON, ['-r', stub, '--no-sandbox', ROOT], { env, stdio: 'ignore' });
  const ended = new Promise<number | null>((done) => { child.once('exit', done); });
  return { ended, end: async () => { child.kill('SIGKILL'); await ended; } };
}

test('a start that fails says why and leaves no process behind', async () => {
  const dataDir = tempDir();
  // where a folder should be
  writeFileSync(join(dataDir, 'graphs'), '');
  const shown = join(tempDir(), 'shown.txt');
  const script = `const { dialog } = require('electron');
    dialog.showErrorBox = (title, text) => require('node:fs').appendFileSync(${JSON.stringify(shown)}, title + '\\n' + text + '\\n');`;
  for (const [folder, why] of [[dataDir, 'ENOTDIR'], ['relative', 'absolute']]) {
    writeFileSync(shown, '');
    const app = startWith(script, folder);
    const code = await Promise.race([app.ended, new Promise((done) => { setTimeout(() => done('still running'), 10_000); })]);
    await app.end();
    expect(code).toBe(1);
    expect(readFileSync(shown, 'utf8')).toContain('TD Annotation could not start');
    expect(readFileSync(shown, 'utf8')).toContain(why);
  }
});

test('the first start is maximised; later the window is where it was, if that can still be seen', async () => {
  // without a window manager nothing is maximised here, so the call is noted
  const dataDir = tempDir();
  const noted = join(tempDir(), 'noted.txt');
  const script = `const { BrowserWindow } = require('electron');
    BrowserWindow.prototype.maximize = function () { this.show(); require('node:fs').writeFileSync(${JSON.stringify(noted)}, 'maximised'); };`;
  const fresh = startWith(script, dataDir);
  await expect.poll(() => existsSync(noted), { timeout: 10_000 }).toBe(true);
  await fresh.end();

  const bounds = { x: 60, y: 50, width: 1000, height: 700 };
  const now = (app: Awaited<ReturnType<typeof launchApp>>['app']) =>
    app.evaluate(({ BrowserWindow }) => { const [win] = BrowserWindow.getAllWindows(); return { ...win.getBounds(), shown: win.isVisible() }; });
  const first = await launchApp({ dataDir });
  await start(first.page);
  await first.app.evaluate(({ BrowserWindow }, to) => { BrowserWindow.getAllWindows()[0].setBounds(to); }, bounds);
  await expect.poll(() => now(first.app)).toMatchObject(bounds);
  await first.app.close();

  const second = await launchApp({ dataDir });
  await expect.poll(() => now(second.app)).toEqual({ ...bounds, shown: true });
  await second.app.close();

  // the second screen is gone
  writeFileSync(join(dataDir, 'window.json'), JSON.stringify({ ...bounds, x: 5000, maximised: false }));
  const third = await launchApp({ dataDir });
  await expect.poll(async () => { const { x, shown } = await now(third.app); return x < 1500 && shown; }).toBe(true);
  await third.app.close();
});

test('no website gets a certificate, and endless messages of a page can be stopped', async ({ site }) => {
  const { app } = await openShop(site, [{ name: 'shop', transitions: [move('/inventory.html', '/cart.html')] }]);
  const given = await app.evaluate(({ app: electron }) => {
    let prevented = false;
    const args: unknown[][] = [];
    electron.emit('select-client-certificate', { preventDefault: () => { prevented = true; } }, null, 'https://shop.test',
      [{ subjectName: 'Aki' }], (...given_: unknown[]) => { args.push(given_); });
    return { prevented, args };
  });
  expect(given).toEqual({ prevented: true, args: [[]] });
  expect(await app.evaluate(({ webContents }) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL().startsWith('http'))!;
    return (wc as unknown as { getLastWebPreferences(): { safeDialogs?: boolean } }).getLastWebPreferences().safeDialogs;
  })).toBe(true);
  await app.close();
});
