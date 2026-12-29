// What every e2e test runs in: a display of its own for each worker, and a log of what happened when a test fails.
import { test as base, type ElectronApplication } from '@playwright/test';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setEnv } from '../env';

const XVFB = join(homedir(), '.local/opt/xvfb/usr');

/** Windows on one display take the keyboard from each other. Without Xvfb (Windows, or a real screen) nothing changes. */
async function ownDisplay(): Promise<() => Promise<void>> {
  if (process.platform !== 'linux' || !existsSync(`${XVFB}/bin/Xvfb`)) return async () => {};
  // Xvfb chooses a free number and writes it to file 3
  const server = spawn(`${XVFB}/bin/Xvfb`, ['-displayfd', '3', '-screen', '0', '1500x950x24', '-xkbdir', `${XVFB}/share/X11/xkb`,
    '-nolisten', 'tcp'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    env: { ...process.env, LD_LIBRARY_PATH: `${XVFB}/lib/x86_64-linux-gnu` } });
  const kill = (): void => { server.kill(); };
  process.once('exit', kill);
  const number = await new Promise<string>((done, fail) => {
    let text = '';
    server.stdio[3]!.on('data', (data: Buffer) => {
      text += data;
      if (text.endsWith('\n')) done(text.trim());
    });
    server.once('error', fail);
    server.once('exit', (code) => fail(new Error(`Xvfb ended with ${code}`)));
  });
  const restore = setEnv('DISPLAY', `:${number}`);
  return async () => {
    restore();
    const ended = new Promise((done) => { server.once('exit', done); });
    kill();
    await ended;
    process.off('exit', kill);
  };
}

/** The folders the test that runs now has made. */
const folders: string[] = [];

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tda-e2e-'));
  folders.push(dir);
  return dir;
}

const running = new Set<ElectronApplication>();

/** Called for every app a test starts. */
export async function watch(app: ElectronApplication): Promise<void> {
  running.add(app);
  app.once('close', () => running.delete(app));
  await app.context().tracing.start({ screenshots: true, snapshots: true });
}

const atMost = <T>(ms: number, work: Promise<T>): Promise<T | void> =>
  Promise.race([work.catch(() => {}), new Promise<void>((done) => { setTimeout(done, ms); })]);

export const test = base.extend<{ log: void }, { display: void }>({
  display: [async ({}, use) => {
    const stop = await ownDisplay();
    await use();
    await stop();
  }, { scope: 'worker', auto: true }],
  log: [async ({ display: _ }, use, info) => {
    await use();
    // only a failed test leaves its app running; open the file with "npx playwright show-trace"
    let n = 0;
    for (const app of running) {
      const path = info.outputPath(`trace-${++n}.zip`);
      if (info.status !== info.expectedStatus) await atMost(5000, app.context().tracing.stop({ path }));
      // a question about unsaved work would stop a normal end
      const ended = new Promise<void>((done) => { app.process().once('exit', () => done()); });
      app.process().kill('SIGKILL');
      await atMost(5000, ended);
    }
    running.clear();
    // a failed test keeps its data, to look at; the browser's own processes can still write for a moment
    for (const dir of folders.splice(0)) {
      if (info.status === info.expectedStatus) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  }, { auto: true }],
});
