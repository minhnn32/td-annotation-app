import { ipcMain, type BrowserWindow, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';

/** Only the app's own page may call: never the website view or a frame. */
const allowed = (win: BrowserWindow, event: IpcMainInvokeEvent | IpcMainEvent): boolean =>
  event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame;

/** Registers one handler for each method; the arguments are unknown and the handlers check them. */
export function handle<M extends string>(win: BrowserWindow, channels: Record<M, string>,
  handlers: Record<M, (...args: unknown[]) => unknown>): void {
  for (const method of Object.keys(channels) as M[]) {
    ipcMain.handle(channels[method], (event, ...args) => {
      if (!allowed(win, event)) throw new Error('not allowed');
      return handlers[method](...args);
    });
  }
}

/** The page waits for the result: for what must be finished before the window closes. */
export function answerSync(win: BrowserWindow, channel: string, handler: (arg: unknown) => unknown): void {
  ipcMain.on(channel, (event, arg) => {
    // without a return value the page would wait for ever
    event.returnValue = allowed(win, event) ? handler(arg) : null;
  });
}
