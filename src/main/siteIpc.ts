// The IPC handlers behind window.api.browser, recording, replay and startStates, and where the website view sits in the window.
import { app, dialog, type BrowserWindow } from 'electron';
import type { Transition } from '../core/types';
import type { Library } from '../core/library';
import { isWebAddress, matches, pathOnSite, resolveUrl } from '../core/patterns';
import { BROWSER_CHANNELS, BROWSER_SHORTCUT, BROWSER_STATE, RECORDING_CHANGE, RECORDING_CHANNELS, REPLAY_CHANNELS, REPLAY_PROGRESS,
  START_STATE_CHANNELS, type Rect } from '../shared/api';
import { handle } from './ipc';
import { Recording, toSiteStep } from './recording';
import { Replay } from './replay';
import { correctedJob, pathJob, startStateJob, type ReplayJob } from './replayJobs';
import { SiteReplayPage } from './replayPage';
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
  let current: { siteId: string; site: SiteView; page: SiteReplayPage } | null = null;
  let bounds: Rect | null = null;
  let resetting: Promise<unknown> = Promise.resolve();

  /** The guard's open question. */
  let question: Promise<boolean> | null = null;
  /** What is recorded prepares the website, or else is the path of a transition. */
  let recordsState = false;

  const recording = new Recording((state) => { if (!win.isDestroyed()) win.webContents.send(RECORDING_CHANGE, state); });
  const replay = new Replay((progress) => { if (!win.isDestroyed()) win.webContents.send(REPLAY_PROGRESS, progress); });
  const goingElsewhere = (): void => replay.stop('Stopped, because you went to another page.');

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
      missed: (why) => recording.warn(why),
      arrived: (url, inPage) => recording.arrived(url, inPage),
      allow: async (name) => {
        question = mayClick(win, name);
        try {
          const yes = await question;
          if (!yes) replay.refused(name);
          return yes;
        } finally {
          question = null;
        }
      },
      gone: (url) => {
        // not inside the event of the page that is just going away
        setImmediate(() => {
          if (win.isDestroyed() || current?.site !== site) return;
          replay.stop('Stopped, because the website closed its page.');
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
    current = { siteId, site, page: new SiteReplayPage(site, { used: () => replay.used(), question: () => question }) };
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
      if (current?.siteId !== id) {
        recording.stop();
        goingElsewhere();
      }
      if (id === null) drop();
      else use(id);
    },
    open: async (url) => {
      goingElsewhere();
      if (isWebAddress(url)) recording.byHandTo('address');
      await resetting;
      await view().open(url as string);
    },
    back: () => { goingElsewhere(); recording.byHandTo('back'); view().back(); },
    forward: () => { goingElsewhere(); recording.byHandTo('forward'); view().forward(); },
    reload: () => { goingElsewhere(); recording.byHandTo('reload'); view().reload(); },
    showPageBefore: () => { goingElsewhere(); view().showPageBefore(); },
    resetSite: async (siteId) => {
      const { id } = library.site(siteId);
      const open = current?.siteId === id;
      if (open) goingElsewhere();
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

  const transitionOf = (fingerprint: unknown, index: unknown) => {
    const graph = library.graph(fingerprint);
    const transition: Transition | undefined = graph.transitions[index as number];
    if (!Number.isInteger(index) || !transition) throw new Error('that transition is not in this graph');
    return { graph, transition, site: library.site(graph.siteId) };
  };
  const mustBeOpen = (siteId: string): void => {
    if (current?.siteId !== siteId) throw new Error('the website of this graph is not open');
  };

  /** Opens a page and records what is done from there. */
  const record = async (what: string, url: string, reaches: (url: string) => boolean): Promise<void> => {
    replay.stop('Stopped, because a recording was started.');
    await resetting;
    recording.prepare(reaches);
    await view().open(url);
    if (recording.waiting) {
      recording.stop();
      throw new Error(`the ${what} page did not open`);
    }
  };

  handle(win, RECORDING_CHANNELS, {
    start: async (fingerprint, index) => {
      const { transition, site } = transitionOf(fingerprint, index);
      mustBeOpen(site.id);
      const source = resolveUrl(site, transition.origin);
      if (!source) throw new Error(`no example page is known for ${transition.origin}`);
      recordsState = false;
      await record('source', source, (url) => {
        const path = pathOnSite(site, url);
        return path !== null && matches(transition.destination, path);
      });
    },
    stop: () => recording.stop(),
    addHover: () => view().hover(),
    removeStep: (id) => recording.removeStep(id),
  });

  const run = async (siteId: string, job: ReplayJob): Promise<void> => {
    mustBeOpen(siteId);
    recording.stop();
    await resetting;
    mustBeOpen(siteId);
    await replay.start(job, current!.page);
  };

  handle(win, REPLAY_CHANNELS, {
    runPath: (fingerprint, index, pathIndex) => {
      const { transition, site } = transitionOf(fingerprint, index);
      return run(site.id, pathJob(site, transition, pathIndex as number));
    },
    runCorrected: (fingerprint, index) => {
      const { graph, transition, site } = transitionOf(fingerprint, index);
      return run(site.id, correctedJob(site, transition, graph.answers[index as number]?.correctedPath ?? []));
    },
    runStartState: (siteId, name) => {
      const site = library.site(siteId);
      return run(site.id, startStateJob(site, name));
    },
    resume: () => replay.resume(),
    stop: () => replay.stop(),
  });

  handle(win, START_STATE_CHANNELS, {
    record: async (siteId) => {
      const site = library.site(siteId);
      mustBeOpen(site.id);
      recordsState = true;
      await record('home', `${site.baseUrl.replace(/\/+$/, '')}/`, () => false);
    },
    save: (name) => {
      if (!current || !recordsState) throw new Error('no starting state was recorded');
      const site = library.saveStartState(current.siteId, name, recording.recorded());
      recordsState = false;
      recording.stop();
      return site;
    },
    remove: (siteId, name) => library.removeStartState(siteId, name),
  });
}
