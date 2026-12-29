// The website as a replay uses it: real input events, questions to its preload, and whether the annotator steps in.
import { SITE_ANSWER, SITE_REQUEST, type BrowserState, type SiteRequest } from '../shared/api';
import type { ReplayPage } from './replay';
import type { SiteView } from './siteView';
import { shortcutFrom } from './siteView';

const MODIFIERS = ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta'];

export class SiteReplayPage implements ReplayPage {
  private asked = 0;
  private readonly answers = new Map<number, (answer: unknown) => void>();
  /** Input events are sent and seen in the same call, so what comes at another time is the annotator's. */
  private sending = false;
  private watching = false;

  constructor(private readonly site: SiteView, private readonly on: { used(): void; question(): Promise<unknown> | null }) {
    const wc = site.webContents;
    wc.ipc.on(SITE_ANSWER, (_event, id: unknown, answer: unknown) => this.answers.get(id as number)?.(answer));
    // the page that was asked is gone
    const noAnswer = (): void => { for (const answer of [...this.answers.values()]) answer(null); };
    wc.on('did-navigate', noAnswer);
    wc.on('render-process-gone', noAnswer);
    wc.on('destroyed', noAnswer);
    wc.on('before-mouse-event', (_event, { type }) => { if (type === 'mouseDown') this.used(); });
    wc.on('before-input-event', (_event, input) => {
      if (input.type === 'keyDown' && !MODIFIERS.includes(input.key) && !shortcutFrom(input)) this.used();
    });
  }

  state(): BrowserState {
    return this.site.state;
  }

  async open(url: string, wanted: () => boolean): Promise<void> {
    const isShown = (): boolean => this.site.shownUrl.split('#')[0] === url.split('#')[0];
    // the browser would only go to another place in the page, with its menus still open
    const samePage = url.includes('#') && isShown();
    const opened = this.site.open(url);
    if (!samePage) return;
    await opened;
    // the annotator, or the page, can have gone elsewhere in the meantime
    if (wanted() && isShown() && !this.site.state.waiting && !this.site.webContents.isDestroyed()) this.site.restart(url);
  }

  ask(request: SiteRequest): Promise<unknown> {
    const wc = this.site.webContents;
    if (wc.isDestroyed()) return Promise.resolve(null);
    const id = ++this.asked;
    return new Promise((resolve) => {
      this.answers.set(id, (answer) => {
        this.answers.delete(id);
        resolve(answer);
      });
      wc.send(SITE_REQUEST, id, request);
    });
  }

  click(x: number, y: number): void {
    this.hover(x, y);
    const at = { ...this.inView(x, y), button: 'left' as const, clickCount: 1 };
    this.send({ type: 'mouseDown', ...at });
    this.send({ type: 'mouseUp', ...at });
  }

  hover(x: number, y: number): void {
    const at = this.inView(x, y);
    // a pointer that was there already must move, or the page would not notice it
    this.send({ type: 'mouseMove', x: at.x - 1, y: at.y });
    this.send({ type: 'mouseMove', ...at });
  }

  pressEnter(): void {
    for (const type of ['keyDown', 'char', 'keyUp'] as const) this.send({ type, keyCode: 'Enter' });
  }

  question(): Promise<unknown> | null {
    return this.on.question();
  }

  watch(on: boolean): void {
    this.watching = on;
    const wc = this.site.webContents;
    if (!wc.isDestroyed()) wc.setBackgroundThrottling(!on);
  }

  /** The website's own zoom is not part of these coordinates; the scaling of the display is taken care of by Electron. */
  private inView(x: number, y: number): { x: number; y: number } {
    const zoom = this.site.webContents.getZoomFactor();
    return { x: Math.round(x * zoom), y: Math.round(y * zoom) };
  }

  private send(event: Parameters<SiteView['webContents']['sendInputEvent']>[0]): void {
    const wc = this.site.webContents;
    if (wc.isDestroyed()) return;
    this.sending = true;
    try {
      wc.sendInputEvent(event);
    } finally {
      this.sending = false;
    }
  }

  private used(): void {
    if (this.watching && !this.sending) this.on.used();
  }
}
