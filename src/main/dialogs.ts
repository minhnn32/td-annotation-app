// The system's open and save dialogs. Tests cannot click them: they name the paths instead.
import { app, dialog, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron';

const forTest = (): string[] | null => {
  const paths = process.env.TDA_TEST_DIALOG_PATHS;
  return paths && !app.isPackaged ? JSON.parse(paths) as string[] : null;
};

/** Empty when the dialog was closed without choosing. */
export async function chooseOpen(win: BrowserWindow, options: OpenDialogOptions): Promise<string[]> {
  const test = forTest();
  if (test) return test;
  const { canceled, filePaths } = await dialog.showOpenDialog(win, options);
  return canceled ? [] : filePaths;
}

export async function chooseSave(win: BrowserWindow, options: SaveDialogOptions): Promise<string | null> {
  const test = forTest();
  if (test) return test[0] ?? null;
  const { canceled, filePath } = await dialog.showSaveDialog(win, options);
  return canceled || !filePath ? null : filePath;
}
