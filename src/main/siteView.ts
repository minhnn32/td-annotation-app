import { session, WebContentsView, type LoadURLOptions, type Session, type WebContents } from 'electron';
import type { BrowserState } from '../shared/api';
import { shortcutOf, type ShortcutId } from '../shared/shortcuts';

const ABORTED = -3;
/** The app's own scripts run apart from the website's. */
const WORLD = 1001;
const USER_INPUT = new Set(['mouseDown', 'touchStart', 'gestureTap', 'rawKeyDown', 'keyDown']);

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

export function isWebAddress(url: unknown): url is string {
  return typeof url === 'string' && URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol);
}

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

/** Origin, path and hash route: what tells one page from another. */
function pageOf(url: string): string {
  const { origin, pathname, hash } = new URL(url);
  const route = /^#!?\//.test(hash) ? hash.split('?')[0] : '';
  return (origin + pathname + route).replace(/[/#!]+$/, '');
}

/** The browser column: one website, drawn above the app's page, without any access to the app. */
export class SiteView {
  readonly view: WebContentsView;
  private opening: string | null = null;
  private shown = '';
  private error: string | undefined;
  private loginRedirect = false;
  /** The page asked for, by the app or by the annotator's last action; redirects do not change it. */
  private requested = '';
  private userActed = false;
  private check = 0;
  private closed = false;

  constructor(siteId: string, private readonly on: { state(state: BrowserState): void; shortcut(id: ShortcutId): void }) {
    this.view = new WebContentsView({ webPreferences: { session: siteSession(siteId), contextIsolation: true,
      sandbox: true, nodeIntegration: false, spellcheck: false, focusOnNavigation: false } });
    this.view.setBackgroundColor('#ffffff');
    this.guard();
    this.watch();
  }

  get webContents(): WebContents {
    return this.view.webContents;
  }

  /** Resolves when the page has loaded, failed or was replaced by a later one. */
  async open(url: string, options?: LoadURLOptions): Promise<void> {
    if (!isWebAddress(url)) throw new Error('only http and https addresses can be opened');
    // an earlier page that is still loading must not arrive after this one
    this.webContents.stop();
    this.userActed = false;
    this.requested = url;
    this.started(url);
    // a failure is reported through did-fail-load
    await this.webContents.loadURL(url, options).catch(() => {});
  }

  back(): void {
    this.userActed = true;
    this.webContents.navigationHistory.goBack();
  }

  forward(): void {
    this.userActed = true;
    this.webContents.navigationHistory.goForward();
  }

  reload(): void {
    this.userActed = true;
    this.webContents.reload();
  }

  close(): void {
    this.closed = true;
    this.webContents.close();
  }

  private guard(): void {
    const wc = this.webContents;
    for (const name of ['will-navigate', 'will-redirect'] as const) {
      wc.on(name as 'will-navigate', (event) => { if (!isWebAddress(event.url)) event.preventDefault(); });
    }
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
    wc.on('input-event', (_event, input) => { if (USER_INPUT.has(input.type)) this.userActed = true; });
    wc.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return;
      const id = shortcutOf({ code: input.code, ctrl: input.control || input.meta, shift: input.shift, alt: input.alt,
        composing: input.isComposing, repeat: input.isAutoRepeat });
      if (!id) return;
      event.preventDefault();
      this.on.shortcut(id);
    });

    wc.on('did-start-navigation', ({ url, isMainFrame, isSameDocument }) => {
      if (!isMainFrame) return;
      if (this.userActed) this.requested = url;
      this.userActed = false;
      if (!isSameDocument) this.started(url);
    });
    wc.on('did-navigate', (_event, url) => this.arrived(url));
    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) return;
      this.arrived(url);
      this.checkLogin();
    });
    wc.on('dom-ready', () => this.checkLogin());
    wc.on('did-finish-load', () => { this.checkLogin(); this.report(); });
    wc.on('did-stop-loading', () => {
      // a download or an empty answer leaves the page as it was
      if (!wc.isLoading()) this.opening = null;
      this.report();
    });
    wc.on('page-title-updated', () => this.report());
    wc.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) this.failed(url, description, REASONS[description]);
    });
    wc.on('render-process-gone', (_event, { reason }) => {
      if (reason !== 'clean-exit') this.failed(this.shown, reason, 'The page stopped working.');
    });
  }

  private started(url: string): void {
    this.check++;
    this.opening = url;
    this.error = undefined;
    this.loginRedirect = false;
    this.report();
  }

  private arrived(url: string): void {
    this.check++;
    this.shown = url;
    this.opening = null;
    this.loginRedirect = false;
    this.report();
  }

  private failed(url: string, code: string, reason = 'The page could not be opened.'): void {
    this.check++;
    this.shown = url;
    this.opening = null;
    this.error = `${reason} (${code})`;
    this.report();
  }

  /** Looks for a login form when the website shows another page than the one asked for. */
  private checkLogin(): void {
    const check = ++this.check;
    if (this.error || !isWebAddress(this.shown) || !isWebAddress(this.requested)
      || pageOf(this.shown) === pageOf(this.requested)) return;
    this.webContents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: HAS_PASSWORD_FIELD }]).then((found) => {
      // another page may have come in the meantime
      if (!found || check !== this.check) return;
      this.loginRedirect = true;
      this.report();
    }, () => {}); // the page went away while looking
  }

  private report(): void {
    if (this.closed) return;
    const wc = this.webContents;
    this.on.state({ url: this.opening ?? this.shown, title: wc.getTitle(),
      loading: this.opening !== null || wc.isLoadingMainFrame(), ...(this.error && { error: this.error }),
      loginRedirect: this.loginRedirect, canGoBack: wc.navigationHistory.canGoBack(),
      canGoForward: wc.navigationHistory.canGoForward() });
  }
}
