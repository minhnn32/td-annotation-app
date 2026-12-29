import { app, BrowserWindow, dialog, Menu, screen, session } from 'electron';
import { join } from 'node:path';
import { Library } from '../core/library';
import { Store } from '../core/store';
import { registerAppIpc } from './appIpc';
import { registerResultsIpc } from './resultsIpc';
import { registerSiteIpc } from './siteIpc';
import { keepPlace } from './windowPlace';

function createWindow(library: Library): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, minWidth: 900, minHeight: 600, show: false,
    title: 'TD Annotation', backgroundColor: '#f7f7f5',
    webPreferences: { preload: join(__dirname, '../preload/app.js'), contextIsolation: true, sandbox: true,
      nodeIntegration: false,
      // Electron would download dictionaries for it
      spellcheck: false },
  });
  // the window shows the app's own page and nothing else
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  registerAppIpc(win, library);
  registerSiteIpc(win, library);
  registerResultsIpc(win, library);
  void win.loadFile(join(__dirname, '../renderer/index.html'));
  keepPlace(win, join(app.getPath('userData'), 'window.json'), screen.getAllDisplays().map((d) => d.workArea));
  return win;
}

/** Without a window nobody could end the app, and the next start would find it running. */
function failed(e: unknown): void {
  dialog.showErrorBox('TD Annotation could not start', `${e instanceof Error ? e.message : String(e)}\n\n`
    + 'Your saved answers were not deleted. Restart the computer and try again. If this message comes back, send it to '
    + 'the person who gave you the app.');
  app.exit(1);
}

function start(): void {
  // userData also holds the browser profile and the website sessions
  if (process.env.TDA_DATA_DIR) app.setPath('userData', process.env.TDA_DATA_DIR);
  // two running apps would overwrite each other's answers
  if (!app.requestSingleInstanceLock()) return app.quit();
  app.on('window-all-closed', () => app.quit());
  // no website may learn who the annotator is from a certificate of this computer
  app.on('select-client-certificate', (event, _contents, _url, _certificates, choose) => {
    event.preventDefault();
    choose();
  });
  app.whenReady().then(() => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    const win = createWindow(new Library(new Store(app.getPath('userData'))));
    app.on('second-instance', () => {
      if (win.isMinimized()) win.restore();
      win.focus();
    });
  }).catch(failed);
}

try {
  start();
} catch (e) {
  failed(e);
}
