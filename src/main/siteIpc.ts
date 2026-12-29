// The IPC handlers behind window.api.browser and window.api.recording, and where the website view sits in the window.
import { app, dialog, type BrowserWindow } from 'electron';
import type { Library } from '../core/library';
import { isWebAddress, matches, pathOnSite, resolveUrl } from '../core/patterns';
import { BROWSER_CHANNELS, BROWSER_SHORTCUT, BROWSER_STATE, RECORDING_CHANGE, RECORDING_CHANNELS, type Rect } from '../shared/api';
import { handle } from './ipc';
import { Recording, toSiteStep } from './recording';
import { siteSession, SiteView } from './siteView';

function toRect(value: unknown): Rect | null {
  if (value === null) return null;
  const { x, y, width, height } = value as Rect;
  if (![x, y, width, height].every(Number.isFinite)) throw new Error('that is not a rectangle');
  return { x, y, width, height };
}

/** The website waits meanwhile; it stays visible, so that the annotator sees what it is about. */
async function mayClick(win: BrowserWindow, name: string): Promise<boolean> {
  const forTest = process.env.TDA_TEST_CONFIRM;
  if (forTest && !app.isPackaged) return forTest === 'yes';
  const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'Before you click', noLink: true,
    message: `Click "${name}" on the website?`,
    detail: 'This may delete, buy or send something, or log you out.',
    buttons: ['Cancel', 'Click it'], defaultId: 0, cancelId: 0 });
  return response === 1;
}

export function registerSiteIpc(win: BrowserWindow, library: Library): void {
  let current: { siteId: string; site: SiteView } | null = null;
  let bounds: Rect | null = null;
  let resetting: Promise<unknown> = Promise.resolve();

  const recording = new Recording((state) => { if (!win.isDestroyed()) win.webContents.send(RECORDING_CHANGE, state); });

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
      step: (data) => {
        const step = toSiteStep(data);
        if (step) recording.add(step);
        else recording.warn('lost');
      },
      intoFrame: () => recording.warn('frame'),
      arrived: (url, inPage) => recording.arrived(url, inPage),
      allow: (name) => mayClick(win, name),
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
    useSite: (siteId) => {
      const id = siteId === null ? null : library.site(siteId).id;
      if (current?.siteId !== id) recording.stop();
      if (id === null) drop();
      else use(id);
    },
    open: async (url) => {
      if (isWebAddress(url)) recording.byHandTo('address');
      await resetting;
      await view().open(url as string);
    },
    back: () => { recording.byHandTo('back'); view().back(); },
    forward: () => { recording.byHandTo('forward'); view().forward(); },
    reload: () => { recording.byHandTo('reload'); view().reload(); },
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

  handle(win, RECORDING_CHANNELS, {
    start: async (fingerprint, index) => {
      const graph = library.graph(fingerprint);
      const transition = graph.transitions[index as number];
      if (!Number.isInteger(index) || !transition) throw new Error('that transition is not in this graph');
      const site = library.site(graph.siteId);
      if (current?.siteId !== site.id) throw new Error('the website of this graph is not open');
      const source = resolveUrl(site, transition.origin);
      if (!source) throw new Error(`no example page is known for ${transition.origin}`);
      await resetting;
      recording.prepare((url) => {
        const path = pathOnSite(site, url);
        return path !== null && matches(transition.destination, path);
      });
      await view().open(source);
      if (recording.waiting) {
        recording.stop();
        throw new Error('the source page did not open');
      }
    },
    stop: () => recording.stop(),
    addHover: () => view().hover(),
    removeStep: (id) => recording.removeStep(id),
  });
}
