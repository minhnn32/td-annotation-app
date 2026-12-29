// The IPC handlers behind window.api.browser, and where the website view sits in the window.
import type { BrowserWindow } from 'electron';
import type { Library } from '../core/library';
import { BROWSER_CHANNELS, BROWSER_SHORTCUT, BROWSER_STATE, type Rect } from '../shared/api';
import { handle } from './ipc';
import { siteSession, SiteView } from './siteView';

function toRect(value: unknown): Rect | null {
  if (value === null) return null;
  const { x, y, width, height } = value as Rect;
  if (![x, y, width, height].every(Number.isFinite)) throw new Error('that is not a rectangle');
  return { x, y, width, height };
}

export function registerSiteIpc(win: BrowserWindow, library: Library): void {
  let current: { siteId: string; site: SiteView } | null = null;
  let bounds: Rect | null = null;
  let resetting: Promise<unknown> = Promise.resolve();

  const place = (): void => {
    if (!current) return;
    const { view, webContents } = current.site;
    if (webContents.isDestroyed()) return;
    if (!bounds) {
      if (webContents.isFocused()) win.webContents.focus();
      view.setVisible(false);
      return;
    }
    const zoom = win.webContents.getZoomFactor();
    const [left, top] = [Math.round(bounds.x * zoom), Math.round(bounds.y * zoom)];
    view.setBounds({ x: left, y: top, width: Math.round((bounds.x + bounds.width) * zoom) - left,
      height: Math.round((bounds.y + bounds.height) * zoom) - top });
    view.setVisible(true);
  };

  const drop = (): void => {
    if (!current) return;
    win.contentView.removeChildView(current.site.view);
    current.site.close();
    current = null;
  };

  const use = (siteId: string): void => {
    if (current?.siteId === siteId) return;
    drop();
    const site = new SiteView(siteId, {
      state: (state) => { if (!win.isDestroyed()) win.webContents.send(BROWSER_STATE, state); },
      gone: (url) => {
        // not inside the event of the page that is just going away
        setImmediate(() => {
          if (win.isDestroyed() || current?.site !== site) return;
          drop();
          use(siteId);
          current!.site.fail(url, 'The website closed its page.');
        });
      },
      shortcut: (id) => {
        // "No" goes on with a choice in the app, so the keyboard goes there too
        if (id === 'source-no' || id === 'destination-no') win.webContents.focus();
        win.webContents.send(BROWSER_SHORTCUT, id);
      },
    });
    current = { siteId, site };
    win.contentView.addChildView(site.view);
    place();
  };

  const view = (): SiteView => {
    if (!current) throw new Error('no website is open');
    return current.site;
  };

  handle(win, BROWSER_CHANNELS, {
    useSite: (siteId) => (siteId === null ? drop() : use(library.site(siteId).id)),
    open: async (url) => {
      await resetting;
      await view().open(url as string);
    },
    back: () => view().back(),
    forward: () => view().forward(),
    reload: () => view().reload(),
    showPageBefore: () => view().showPageBefore(),
    resetSite: async (siteId) => {
      const { id } = library.site(siteId);
      const open = current?.siteId === id;
      // the page itself goes too: it holds data of its own (sessionStorage) and could write its cookies back
      if (open) drop();
      const ses = siteSession(id);
      const cleared = Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()]);
      resetting = cleared.catch(() => {});
      if (open) use(id);
      await cleared;
    },
    setBounds: (rect) => {
      bounds = toRect(rect);
      place();
    },
  });
}
