import { STATUS_CODES } from 'node:http';
import { join } from 'node:path';
import { session, WebContentsView, type DownloadItem, type Event, type Input, type LoadURLOptions, type Session, type WebContents } from 'electron';
import { isWebAddress, movedAddress } from '../core/patterns';
import { SITE_GUARD, SITE_HOVER, SITE_LINK, SITE_PROBLEM, SITE_STEP, type BrowserState } from '../shared/api';
import { shortcutOf, type ShortcutId } from '../shared/shortcuts';

const ABORTED = -3;
/** The app's own scripts run apart from the website's. */
const WORLD = 1001;

/** Waits a moment, because many login pages are drawn by a script after loading. */
const HAS_PASSWORD_FIELD = `new Promise((resolve) => {
  const found = () => [...document.querySelectorAll('input[type=password]')].some((e) => e.checkVisibility());
  if (found()) return resolve(true);
  const end = (value) => { observer.disconnect(); clearTimeout(timer); resolve(value); };
  const observer = new MutationObserver(() => { if (found()) end(true); });
  observer.observe(document, { subtree: true, childList: true, attributes: true });
  const timer = setTimeout(() => end(false), 5000);
})`;

const REASONS: Record<string, string> = {
  ERR_CONNECTION_REFUSED: 'The website is not answering. It may not be running.',
  ERR_NAME_NOT_RESOLVED: 'No website was found at this address.',
  ERR_INTERNET_DISCONNECTED: 'This computer is not connected to the internet.',
  ERR_CONNECTION_TIMED_OUT: 'The website took too long to answer.',
  ERR_TIMED_OUT: 'The website took too long to answer.',
  ERR_ADDRESS_UNREACHABLE: 'This computer cannot reach the website.',
  ERR_EMPTY_RESPONSE: 'The website closed the connection without an answer.',
  ERR_CONNECTION_RESET: 'The website closed the connection without an answer.',
};

export const shortcutFrom = (input: Input): ShortcutId | null => shortcutOf({ code: input.code, ctrl: input.control || input.meta,
  shift: input.shift, alt: input.alt, composing: input.isComposing, repeat: input.isAutoRepeat });

const prepared = new WeakSet<Session>();

/** The saved session of one website, with everything refused that a website could ask for. */
export function siteSession(siteId: string): Session {
  const ses = session.fromPartition(`persist:site-${siteId}`);
  if (!prepared.has(ses)) {
    prepared.add(ses);
    ses.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    ses.setPermissionCheckHandler(() => false);
    ses.setDevicePermissionHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
  }
  return ses;
}

const sentence = (text: string): string => text[0] + text.slice(1).toLowerCase();

/** Host, path and hash route: what tells one page from another. */
function pageOf(url: string): string {
  if (!isWebAddress(url)) return '';
  const { hostname, pathname, hash } = new URL(url);
  const route = /^#!?\//.test(hash) ? hash.split('?')[0] : '';
  return (hostname + pathname + route).replace(/[/#!]+$/, '');
}

/** A login page the annotator went to, one the website sent them to, or no login page. */
type Login = 'expected' | 'sent' | null;

export interface SiteViewEvents {
  /** The address the website has in the app now. */
  address(): string;
  state(state: BrowserState): void;
  shortcut(id: ShortcutId): void;
  /** What the website's preload says was done on the page: not checked yet. */
  step(data: unknown): void;
  /** Something was done on the page that gives no step. */
  missed(why: 'frame' | 'lost'): void;
  /** Another page is shown, by loading it or inside the page before it. */
  arrived(url: string, inPage: boolean): void;
  /** Asks the annotator before something with this name is clicked. */
  allow(name: string): Promise<boolean>;
  /** The page closed itself: this view is of no more use. */
  gone(url: string): void;
}

/** The browser column: one website, drawn above the app's page, without any access to the app. */
export class SiteView {
  readonly view: WebContentsView;
  readonly webContents: WebContents;
  /** What was last reported. */
  state: BrowserState = { url: '', title: '', loading: false, waiting: false, pageBefore: false, loginRedirect: false,
    unchecked: false, canGoBack: false, canGoForward: false, loaded: '' };
  private readonly ses: Session;
  /** The page asked for, until it arrives. */
  private opening: string | null = null;
  /** Whether the page shown is being left for another one, so that it can no longer be the page asked for. */
  private leaving = false;
  private unchecked = false;
  private shown = '';
  private status: string | undefined;
  private loaded = '';
  private error: { url: string; text: string; pageBefore: boolean } | undefined;
  /** Why the page being opened was refused. */
  private refused: string | undefined;
  /** The page the annotator chose to go to: opened by the app or typed, or the address of a clicked link. */
  private aim = '';
  /** The page the app opened last, until the website or the annotator goes on to another one. */
  private asked = '';
  /** Another address at which the website was found to answer. */
  private moved: string | null = null;
  /** Whether the page shown was chosen, and what is known about a login form in it and in the page before it. */
  private chosen = false;
  private login: Login = null;
  private loginBefore: Login = null;
  private check = 0;
  private closed = false;
  private readonly onDownload = (_event: Event, item: DownloadItem, contents: WebContents): void => {
    if (contents === this.webContents) {
      this.notArrived(item.getURL(), 'This address is a file download, so there is no page to show.');
    }
  };

  constructor(siteId: string, private readonly on: SiteViewEvents) {
    this.ses = siteSession(siteId);
    this.view = new WebContentsView({ webPreferences: { session: this.ses, contextIsolation: true,
      preload: join(__dirname, '../site/preload.js'), sandbox: true, nodeIntegration: false, spellcheck: false,
      focusOnNavigation: false,
      // after a few messages in a row the page can be kept from showing more
      safeDialogs: true } });
    // the view forgets it when the page closes itself
    this.webContents = this.view.webContents;
    this.view.setBackgroundColor('#ffffff');
    this.guard();
    this.watch();
  }

  /** Resolves when the page has loaded, failed or was replaced by a later one. */
  async open(url: string, options?: LoadURLOptions): Promise<void> {
    if (!isWebAddress(url)) throw new Error('only http and https addresses can be opened');
    // an earlier page that is still loading must not arrive after this one
    this.opening = null;
    this.leaving = false;
    this.webContents.stop();
    this.aimAt(url);
    this.asked = url;
    this.started(url);
    // a failure is reported through did-fail-load
    await this.webContents.loadURL(url, options).catch(() => {});
  }

  /** Loads the page shown anew, as if it was opened. */
  restart(url: string): void {
    this.aimAt(url);
    this.asked = url;
    this.started(url);
    this.webContents.reload();
  }

  /** The address of the page shown, also while another one is on its way. */
  get shownUrl(): string {
    return this.shown;
  }

  /** The other address at which the website answers, if it was found to have one. */
  get movedTo(): string | null {
    return this.moved;
  }

  /** The website has another address in the app now. */
  addressChanged(): void {
    this.moved = null;
    this.report();
  }

  back(): void {
    this.go(-1);
  }

  forward(): void {
    this.go(1);
  }

  reload(): void {
    this.webContents.reload();
  }

  /** Makes the page report the element under the pointer as a step. */
  hover(): void {
    this.webContents.send(SITE_HOVER);
  }

  showPageBefore(): void {
    if (this.error?.pageBefore) this.error = undefined;
    this.report();
  }

  fail(url: string, text: string): void {
    this.check++;
    this.shown = '';
    this.opening = null;
    this.leaving = false;
    this.status = undefined;
    this.login = null;
    this.error = { url, text, pageBefore: false };
    this.report();
  }

  close(): void {
    this.closed = true;
    this.ses.off('will-download', this.onDownload);
    if (!this.webContents.isDestroyed()) this.webContents.close();
  }

  private go(offset: 1 | -1): void {
    const history = this.webContents.navigationHistory;
    if (!history.canGoToOffset(offset)) return;
    this.aimAt(history.getEntryAtIndex(history.getActiveIndex() + offset).url);
    history.goToOffset(offset);
  }

  private guard(): void {
    const wc = this.webContents;
    const refuse = (event: { url: string; isMainFrame: boolean; preventDefault(): void }): void => {
      // a frame may be empty or written by the page itself
      if (isWebAddress(event.url) || (!event.isMainFrame && /^(about|blob|data):/.test(event.url))) return;
      event.preventDefault();
      if (event.isMainFrame) this.refused = `The website tried to open "${event.url}", which is not a web page.`;
    };
    // the main frame and all others
    wc.on('will-frame-navigate', refuse);
    wc.on('will-redirect', refuse);
    wc.setWindowOpenHandler(({ url, referrer, postBody }) => {
      if (isWebAddress(url)) {
        // not while the page is still inside its window.open()
        setImmediate(() => {
          if (this.closed) return;
          void this.open(url, { httpReferrer: referrer, ...(postBody && { postData: postBody.data,
            extraHeaders: `content-type: ${postBody.contentType}` }) });
        });
      }
      return { action: 'deny' };
    });
    // otherwise a page with unsaved input would silently refuse to be left
    wc.on('will-prevent-unload', (event) => event.preventDefault());
  }

  private watch(): void {
    const wc = this.webContents;
    wc.ipc.on(SITE_LINK, (_event, url: unknown) => { if (isWebAddress(url)) this.aimAt(url); });
    wc.ipc.on(SITE_STEP, (_event, data: unknown) => {
      this.unchecked = false;
      this.report();
      this.on.step(data);
    });
    wc.ipc.on(SITE_PROBLEM, (_event, problem: unknown) => {
      if (problem === 'frame' || problem === 'lost') this.on.missed(problem);
      if (problem !== 'unchecked') return;
      this.unchecked = true;
      this.report();
    });
    wc.ipc.on(SITE_GUARD, (event, name: unknown) => {
      // the page waits until the answer is set
      if (typeof name !== 'string' || name.length > 200) event.returnValue = false;
      else this.on.allow(name).then((yes) => { event.returnValue = yes; }, () => { event.returnValue = false; });
    });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const id = shortcutFrom(input);
      if (!id) return;
      event.preventDefault();
      this.on.shortcut(id);
    });

    wc.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (!isMainFrame || isSameDocument) return;
      this.started(url);
      this.leaving = true;
    });
    wc.on('did-navigate', (_event, url, code) => {
      this.status = code >= 400 ? `${code} ${sentence(STATUS_CODES[code] ?? 'Error')}` : undefined;
      this.loaded = url;
      this.arrived(url, false);
    });
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      if (this.leaving) {
        // the old page changes its own address; the page asked for is still on its way
        this.shown = url;
        return;
      }
      this.arrived(url, true);
      this.checkLogin();
    });
    wc.on('dom-ready', () => this.checkLogin());
    wc.on('did-finish-load', () => { this.checkLogin(); this.report(); });
    wc.on('did-stop-loading', () => {
      if (this.opening !== null && !wc.isLoading()) {
        this.notArrived(this.opening, this.refused ?? 'The website answered without a page.');
      }
      this.report();
    });
    wc.on('page-title-updated', () => this.report());
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) {
        this.fail(url, `${REASONS[description] ?? 'The page could not be opened.'} (${description})`);
      }
    });
    wc.on('render-process-gone', (_event, { reason }) => {
      if (reason !== 'clean-exit') this.fail(this.opening ?? this.shown, `The page stopped working. (${reason})`);
    });
    wc.on('destroyed', () => {
      if (this.closed) return;
      const url = this.shown;
      this.close();
      this.on.gone(url);
    });
    this.ses.on('will-download', this.onDownload);
  }

  private aimAt(url: string): void {
    this.aim = pageOf(url);
    this.asked = '';
    this.login = null;
  }

  private started(url: string): void {
    this.check++;
    this.opening = url;
    this.refused = undefined;
    this.unchecked = false;
    this.error = undefined;
    this.report();
  }

  private arrived(url: string, inPage: boolean): void {
    this.check++;
    const moved = inPage || !this.asked ? null : movedAddress({ baseUrl: this.on.address() }, this.asked, url);
    if (moved) this.moved = moved;
    // a page can also send the visitor on by a script
    else if (pageOf(url) !== pageOf(this.asked)) this.asked = '';
    // away from the page chosen: coming back there later is no longer the annotator's choice
    this.chosen = moved !== null || pageOf(url) === this.aim;
    if (!this.chosen) this.aim = '';
    this.loginBefore = this.login;
    this.login = null;
    this.shown = url;
    this.opening = null;
    this.leaving = false;
    this.report();
    this.on.arrived(url, inPage);
  }

  /** The page before it is still there: showing it as if it were the answer would mislead. */
  private notArrived(url: string, text: string): void {
    this.opening = null;
    this.leaving = false;
    this.error = { url, text, pageBefore: this.shown !== '' };
    this.report();
  }

  /** Looks for a login form, and whether the annotator chose to go there or the website sent them. */
  private checkLogin(): void {
    const check = ++this.check;
    if (this.error || !isWebAddress(this.shown)) return;
    this.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: HAS_PASSWORD_FIELD }]).then((found) => {
      // another page may have come in the meantime
      if (check !== this.check) return;
      // a wrong password leads from one login page to the next
      this.login = !found ? null : this.chosen ? 'expected' : this.loginBefore ?? 'sent';
      this.report();
    }, () => {}); // the page went away while looking
  }

  private report(): void {
    if (this.closed) return;
    const wc = this.webContents;
    const history = wc.navigationHistory;
    const isMoved = this.moved !== null && URL.canParse(this.shown) && new URL(this.shown).origin === new URL(this.moved).origin;
    this.state = { url: this.error?.url ?? this.opening ?? this.shown, title: wc.getTitle(),
      loading: this.opening !== null || wc.isLoadingMainFrame(), waiting: this.opening !== null,
      ...(this.status && !this.error && this.opening === null && { status: this.status }), loaded: this.loaded,
      ...(this.error && { error: this.error.text }), pageBefore: this.error?.pageBefore ?? false,
      unchecked: this.unchecked,
      loginRedirect: this.login === 'sent' && this.opening === null && !this.error,
      canGoBack: history.canGoBack(), canGoForward: history.canGoForward(),
      ...(isMoved && !this.error && { movedTo: this.moved! }) };
    this.on.state(this.state);
  }
}
