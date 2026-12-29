import { app, BrowserWindow, Menu, session } from 'electron';
import { join } from 'node:path';
import { Library } from '../core/library';
import { Store } from '../core/store';
import { registerAppIpc } from './appIpc';
import { registerResultsIpc } from './resultsIpc';
import { registerSiteIpc } from './siteIpc';

// userData also holds the browser profile and the website sessions
if (process.env.TDA_DATA_DIR) app.setPath('userData', process.env.TDA_DATA_DIR);

function createWindow(library: Library): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280, height: 800, useContentSize: true, minWidth: 900, minHeight: 600,
    title: 'Diagram annotation', backgroundColor: '#f7f7f5',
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
  return win;
}

// two running apps would overwrite each other's answers
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void app.whenReady().then(() => {
    if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    const win = createWindow(new Library(new Store(app.getPath('userData'))));
    app.on('second-instance', () => {
      if (win.isMinimized()) win.restore();
      win.focus();
    });
  });
  app.on('window-all-closed', () => app.quit());
}
