// The IPC handlers behind window.api.
import { app, dialog, ipcMain, type BrowserWindow, type OpenDialogOptions } from 'electron';
import { isIgnored, type ImportFile } from '../core/importPlan';
import type { Library } from '../core/library';
import { CHANNELS, type Api, type Preview } from '../shared/api';
import { readChosenFiles, readFolder } from './files';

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
  const handlers: Record<keyof Api, (...args: unknown[]) => unknown> = {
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
    openGraph: (fingerprint) => {
      const { fingerprint: found, name } = library.graph(fingerprint);
      return { fingerprint: found, name };
    },
  };

  for (const [method, handler] of Object.entries(handlers)) {
    ipcMain.handle(CHANNELS[method as keyof Api], (event, ...args) => {
      // only the app's own page: never the website view or a frame
      if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) {
        throw new Error('not allowed');
      }
      return handler(...args);
    });
  }
}
