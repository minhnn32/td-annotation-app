// Checks what is shipped: the contents of the Windows zip, and the Linux unpacked build of the same configuration,
// started as a user would. Run with "npm run check:package" (after "npm run dist:win", with a display).
// Playwright cannot start a packaged app (its --inspect is switched off by a fuse), so it connects over Chromium's
// remote debugging port instead.
import { listPackage } from '@electron/asar';
import fuses from '@electron/fuses';
import { chromium, expect } from '@playwright/test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startSite } from './site/server.ts';

const { FuseV1Options, getCurrentFuseWire } = fuses;
/** How a switched-off fuse is written in the program. */
const OFF = '0'.charCodeAt(0);

const root = resolve(import.meta.dirname, '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const unpacked = join(root, 'dist/linux-unpacked');
const zip = join(root, `dist/td-annotation-app-${version}-win-x64.zip`);
const work = mkdtempSync(join(tmpdir(), 'tda-package-'));
const running = new Set();

/** An environment without anything of this app, plus `extra`. */
const environment = (extra) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('TDA_') && k !== 'ELECTRON_RUN_AS_NODE')),
  XDG_CONFIG_HOME: join(work, 'config'),
  ...extra,
});

async function launch(folder, env = {}, args = []) {
  const child = spawn(join(folder, 'td-annotation'), ['--no-sandbox', '--remote-debugging-port=0', ...args],
    { env: environment(env), stdio: ['ignore', 'ignore', 'pipe'] });
  running.add(child);
  const app = { child, stderr: '' };
  const endpoint = await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error(`the app did not start:\n${app.stderr}`)), 20_000);
    child.stderr.on('data', (data) => {
      app.stderr += data;
      const found = /DevTools listening on (ws:\S+)/.exec(app.stderr);
      if (found) { clearTimeout(timer); done(found[1]); }
    });
    child.once('exit', (code) => fail(new Error(`the app ended with ${code}:\n${app.stderr}`)));
  });
  app.browser = await chromium.connectOverCDP(endpoint);
  const pages = () => app.browser.contexts().flatMap((c) => c.pages());
  app.pageWith = async (start) => {
    await expect.poll(() => pages().some((p) => p.url().startsWith(start))).toBe(true);
    return pages().find((p) => p.url().startsWith(start));
  };
  app.page = await app.pageWith('file:');
  app.close = async () => {
    const ended = new Promise((done) => child.once('exit', done));
    child.kill('SIGKILL');
    await ended;
    running.delete(child);
  };
  return app;
}

/** Waits a while for something that must not happen. */
async function staysFalse(what, happened, ms = 3000) {
  for (const end = Date.now() + ms; Date.now() < end;) {
    assert.equal(await happened(), false, what);
    await new Promise((done) => setTimeout(done, 100));
  }
}

const checks = [];
const check = (name, run) => checks.push({ name, run });

check('the Windows zip holds the program and nothing of the sources', () => {
  assert.ok(existsSync(zip), `${zip} is missing: run "npm run dist:win" first`);
  const files = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).split('\n').filter((f) => f && !f.endsWith('/'));
  assert.ok(files.includes('TD Annotation.exe'));
  assert.deepEqual(files.filter((f) => f.startsWith('locales/')).sort(), ['locales/en-US.pak', 'locales/ja.pak']);
  assert.deepEqual(files.filter((f) => /(^|\/)(src|tests?|docs|node_modules|fixtures)\/|\.(ts|map|md)$/.test(f)), []);
  assert.deepEqual(files.filter((f) => f.startsWith('resources/')), ['resources/app.asar']);
  execFileSync('unzip', ['-q', zip, 'resources/app.asar', 'TD Annotation.exe', '-d', join(work, 'zip')]);
  const inside = listPackage(join(work, 'zip/resources/app.asar'), { isPack: false }).map((f) => f.replaceAll('\\', '/'));
  assert.deepEqual(inside.filter((f) => !/^\/(package\.json$|out(\/|$))/.test(f) || /\.(map|ts)$/.test(f)), []);
});

check('the features the app does not need are switched off', async () => {
  for (const exe of [join(work, 'zip/TD Annotation.exe'), join(unpacked, 'td-annotation')]) {
    const wire = await getCurrentFuseWire(exe);
    for (const fuse of ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments']) {
      assert.equal(wire[FuseV1Options[fuse]], OFF, `${fuse} in ${exe}`);
    }
  }
  // and in the running program
  const marker = join(work, 'node-options-ran');
  writeFileSync(join(work, 'preload.cjs'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`);
  const app = await launch(unpacked, { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: `--require=${join(work, 'preload.cjs')}` },
    ['--inspect=0']);
  await expect(app.page.locator('h1')).toBeVisible();
  assert.equal(existsSync(marker), false, 'NODE_OPTIONS was obeyed');
  assert.doesNotMatch(app.stderr, /Debugger listening/);
  await app.close();
});

check('My graphs opens, and a copy in another folder finds the same data', async () => {
  const [first, second] = ['first', 'second'].map((name) => join(work, name));
  for (const folder of [first, second]) cpSync(unpacked, folder, { recursive: true, verbatimSymlinks: true });
  let app = await launch(first);
  await app.page.getByLabel('Your name').fill('Package check');
  await app.page.getByRole('button', { name: 'Start' }).click();
  await expect(app.page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await app.close();
  assert.ok(existsSync(join(work, 'config/TD Annotation/settings.json')), 'the data folder is not "TD Annotation"');
  app = await launch(second);
  await expect(app.page.getByRole('heading', { name: 'My graphs' })).toBeVisible();
  await expect(app.page.getByText('Package check')).toBeVisible();
  await app.close();
});

check('TDA_TEST_DIALOG_PATHS is ignored', async () => {
  // the folder an app that obeyed the variable would import
  const env = { TDA_DATA_DIR: join(work, 'dialogs'), TDA_TEST_DIALOG_PATHS: JSON.stringify([join(root, 'tests/fixtures/graphs')]) };
  const app = await launch(unpacked, env);
  await app.page.getByLabel('Your name').fill('Package check');
  await app.page.getByRole('button', { name: 'Start' }).click();
  await app.page.getByRole('button', { name: 'Import folder' }).click();
  await staysFalse('the import preview opened without the system dialog',
    () => app.page.getByRole('heading', { name: 'Import', exact: true }).isVisible());
  assert.ok(existsSync(join(work, 'dialogs/settings.json')), 'TDA_DATA_DIR should still work');
  await app.close();
});

check('TDA_TEST_CONFIRM is ignored', async () => {
  const site = await startSite();
  const data = join(work, 'confirm');
  mkdirSync(join(data, 'graphs'), { recursive: true });
  const write = (name, value) => writeFileSync(join(data, name), JSON.stringify(value));
  write('settings.json', { annotator: 'Package check' });
  write('sites.json', [{ id: 's1', name: 'shop', baseUrl: site.url, examples: {}, startStates: [] }]);
  write('graphs/g0.json', { fingerprint: 'g0', name: 'shop', siteId: 's1', importedAt: '2026-01-01T00:00:00Z',
    status: 'todo', skipReason: '', hidden: false, screens: {}, answers: {}, transitions: [{ role: 'user',
      origin: '/guard.html', destination: '/deleted.html', relation: 'ボタンクリック', label: 'Remove', provenance: 'confirmed',
      paths: [['Remove']], evidence: [], cause: '' }] });
  const app = await launch(unpacked, { TDA_DATA_DIR: data, TDA_TEST_CONFIRM: 'yes' });
  await app.page.getByRole('button', { name: 'Open shop' }).click();
  const web = await app.pageWith(site.url);
  // the app asks before this button; the website goes to /deleted.html only if the click gets through
  // not awaited: the click does not return while the question is open
  web.getByRole('button', { name: 'Delete account' }).click().catch(() => {});
  await staysFalse('the click went through without the question', () => site.requests.includes('/delete'));
  await app.close();
  await site.close();
});

let failed = 0;
try {
  assert.ok(existsSync(join(unpacked, 'td-annotation')), 'run "npm run check:package", which builds it first');
  for (const { name, run } of checks) {
    try {
      await run();
      console.log(`ok   ${name}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${name}\n${e.stack ?? e}`);
    }
  }
} finally {
  for (const child of running) child.kill('SIGKILL');
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
