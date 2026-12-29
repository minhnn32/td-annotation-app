// The IPC handlers behind window.api.
import { app, dialog, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { isIgnored, type ImportFile } from '../core/importPlan';
import type { Library } from '../core/library';
import { CHANNELS, SAVE_NOW, type Preview, type SaveFailure } from '../shared/api';
import { readChosenFiles, readFolder } from './files';
import { answerSync, handle } from './ipc';

async function choose(win: BrowserWindow, options: OpenDialogOptions): Promise<string[]> {
  // tests cannot click the system's file dialog
  const forTest = process.env.TDA_TEST_DIALOG_PATHS;
  if (forTest && !app.isPackaged) return JSON.parse(forTest) as string[];
  const { canceled, filePaths } = await dialog.showOpenDialog(win, options);
  return canceled ? [] : filePaths;
}

export function registerAppIpc(win: BrowserWindow, library: Library): void {
  const preview = (files: ImportFile[], unreadableFolders: string[] = []): Preview => ({
    rows: library.plan(files).map(({ transitions: _, ...row }) => row),
    ignored: files.filter((f) => isIgnored(f.relPath)).length,
    unreadableFolders,
  });

  // arguments are unknown: the library checks them
  const handlers: Record<keyof typeof CHANNELS, (...args: unknown[]) => unknown> = {
    getState: () => library.state(),
    setAnnotator: (name) => library.setAnnotator(name),
    chooseFolder: async () => {
      const [folder] = await choose(win, { title: 'Import folder', properties: ['openDirectory'] });
      if (!folder) return null;
      const { files, unreadableFolders } = await readFolder(folder);
      return preview(files, unreadableFolders);
    },
    chooseFiles: async () => {
      const paths = await choose(win, { title: 'Import files', properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Diagrams (.json)', extensions: ['json'] }] });
      return paths.length ? preview(await readChosenFiles(paths)) : null;
    },
    importRows: (rows) => library.importRows(rows),
    updateGraph: (fingerprint, patch) => library.updateGraph(fingerprint, patch),
    updateSite: (site) => library.updateSite(site),
    openGraph: (fingerprint) => library.view(fingerprint),
    answerScreen: (fingerprint, screen, answer) => library.answerScreen(fingerprint, screen, answer),
    answerTransition: (fingerprint, index, answer) => library.answerTransition(fingerprint, index, answer),
  };
  handle(win, CHANNELS, handlers);

  const savers: Record<string, ((...args: unknown[]) => unknown) | undefined> = {
    answerScreen: handlers.answerScreen, answerTransition: handlers.answerTransition };
  answerSync(win, SAVE_NOW, (calls) => {
    const failures: SaveFailure[] = [];
    for (const [call, [method, ...args]] of (Array.isArray(calls) ? calls : []).entries()) {
      try {
        savers[method]?.(...args);
      } catch (e) {
        // the other answers must still be saved
        failures.push({ call, reason: e instanceof Error ? e.message : String(e) });
      }
    }
    return failures;
  });
}
