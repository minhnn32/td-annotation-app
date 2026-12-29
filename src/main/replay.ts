// Does the steps of a path on the website, one after the other. No Electron here: replayPage.ts connects it to the website.
import { FOUND_STATES, type BrowserState, type Found, type ReplayOutcome, type ReplayProgress, type SiteRequest } from '../shared/api';
import type { ReplayJob, ReplayStep } from './replayJobs';

/** How long an element, or the destination, may take to appear. Loading a page does not count. */
const PATIENCE = 5000;
const LOOK_AGAIN = 100;
/** A page that says nothing for so long is busy, or shows a message of its own. */
const SILENCE = 4000;
/** How long the destination must stay before it counts: some send the visitor away by a script. */
const STAYS = 500;
/** What a label can owe to the state of the website. */
const STATE = /\d|\bempty\b/i;

const delay = (ms: number): Promise<undefined> => new Promise((resolve) => { setTimeout(() => resolve(undefined), ms); });

export interface ReplayPage {
  /** What the website shows now. */
  state(): BrowserState;
  /** Loads the page anew, also when only its hash differs from the page shown. Resolves when that has begun; not begun any more
   * when the page is no longer wanted. */
  open(url: string, wanted: () => boolean): Promise<void>;
  /** Asks the website's preload; null when the page is left before it answers. */
  ask(request: SiteRequest): Promise<unknown>;
  click(x: number, y: number): void;
  hover(x: number, y: number): void;
  pressEnter(): void;
  /** While the guard asks about a click, the page waits. */
  question(): Promise<unknown> | null;
  /** Keeps the page awake while it is not in view, and watches whether the annotator uses it. */
  watch(on: boolean): void;
}

const OVER = Symbol('over');
const isNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Checks what came from the website; null when it is not an answer. */
export function toFound(data: unknown): Found | null {
  if (typeof data !== 'object' || data === null) return null;
  const { state, count, x, y, by, field, form, idle } = data as Found;
  if (!FOUND_STATES.includes(state) || !isNumber(count) || !isNumber(x) || !isNumber(y) || typeof by !== 'string') return null;
  return { state, count, x, y, by: by.slice(0, 80), field: field === true, form: form === true,
    idle: idle === true };
}

class Run {
  private over = false;
  private step = 0;
  private message = '';
  private paused = false;
  private readonly notes: string[] = [];
  private several = false;
  /** Time spent on waiting for pages, which must not count. */
  private lost = 0;
  /** The step before which the destination was seen first: 0 is the source itself. */
  private seenAt: number | null = null;
  /** The address at that time. */
  private seen = '';
  /** The page before the last step. */
  private before = '';
  /** The address the first page was loaded from. */
  private firstLoaded = '';
  private stopped!: () => void;
  private readonly end = new Promise<void>((resolve) => { this.stopped = resolve; });
  private goOn: () => void = () => {};

  constructor(private readonly job: ReplayJob, private readonly page: ReplayPage,
    private readonly report: (progress: ReplayProgress) => void) {}

  get isPaused(): boolean {
    return this.paused;
  }

  /** The first ending counts. */
  finish(outcome: ReplayOutcome, message: string, is: 'reached' | 'unsure' | '' = ''): void {
    if (this.over) return;
    this.over = true;
    this.paused = false;
    this.message = message;
    this.tell('ended', outcome === 'done' && this.several ? 'several' : outcome, is);
    void this.page.ask({ do: 'clear' });
    this.page.watch(false);
    this.stopped();
  }

  resume(): void {
    this.goOn();
  }

  async go(): Promise<void> {
    try {
      await this.doAll();
    } catch (e) {
      if (e === OVER) return;
      this.finish('stopped', 'Stopped, because something went wrong in the app.');
      throw e;
    }
  }

  private async doAll(): Promise<void> {
    const { url, steps, lastByHand } = this.job;
    this.page.watch(true);
    this.say('Opening the first page…');
    await this.live(this.page.open(url, () => !this.over));
    await this.arrival();
    if (!steps.length && lastByHand) return this.fail('needs_input', lastByHand);
    for (let i = 0; i < steps.length; i++) {
      this.step = i + 1;
      if (steps[i].kind === 'fill') {
        await this.look();
        const fields = steps.slice(i).slice(0, steps.slice(i).findIndex((s) => s.kind !== 'fill') >>> 0);
        await this.handOver(fields.map(({ label }) => `"${label}"`).join(' and '));
        i += fields.length - 1;
        continue;
      }
      await this.doStep(steps[i], i === steps.length - 1);
    }
    await this.destination();
  }

  private async doStep(step: ReplayStep, isLast: boolean): Promise<void> {
    const { page } = this;
    const what = `"${step.label}"`;
    this.say(step.kind === 'hover' ? `pointing at ${what}` : step.kind === 'submit' ? `pressing Enter in ${what}` : what);
    let found = await this.find(step);
    // what was found on another website in passing is gone
    while (!await this.look()) found = await this.find(step);
    if (found.idle) this.notes.push(`Step ${this.step - 1}: the app saw no change after the click.`);
    if (found.field && step.kind === 'click' && !step.recorded) return this.fail('needs_input', `fill in ${what} yourself`);
    if (isLast && this.job.sendsForm && found.form) {
      return this.fail('needs_input', `fill in the form yourself, then click ${what}`);
    }
    if (found.count > 1) {
      this.several = true;
      this.notes.push(`Step ${this.step}: ${found.count} elements match ${what}; the first was used.`);
    }
    if (this.notes.length) this.tell('running');
    if (step.kind === 'hover') page.hover(found.x, found.y);
    else if (step.kind === 'submit') page.pressEnter();
    else page.click(found.x, found.y);
    await this.reaction(step.kind !== 'hover');
    if (!isLast) await this.staysOnSite(this.step);
  }

  /** Called when the next step is found or not: what the steps before have led to. False when the page
   * has changed meanwhile, because it was on another website and came back. */
  private async look(): Promise<boolean> {
    const stayed = this.step === 1 || await this.staysOnSite(this.step - 1);
    const { url, loginRedirect, loaded } = this.page.state();
    const { from, to } = this.job;
    if (this.step === 1) this.firstLoaded = loaded;
    if (this.step === 1 && from && !from.is(url)) {
      this.notes.push(`The source ${from.screen} led to ${to!.shown(url)} instead.${loginRedirect ? ' You may have to log in first.' : ''}`);
    }
    this.before = url;
    if (this.seenAt === null && to && to.reaches(url) !== 'no') [this.seenAt, this.seen] = [this.step - 1, to.shown(url)];
    return stayed;
  }

  /** Whether the website was left for another one since the last step. A source that is elsewhere itself is no news. */
  private ledTo(step: number): string | null {
    const { url } = this.page.state();
    if (!URL.canParse(url) || !URL.canParse(this.before)) return null;
    const { origin, host } = new URL(url);
    return this.job.isSite(origin) || origin === new URL(this.before).origin ? null : `Step ${step} led to another website (${host})`;
  }

  /** Another website is fine when the next step was recorded there, or when it sends the visitor back by itself: then false. */
  private async staysOnSite(step: number): Promise<boolean> {
    const isAway = (): boolean => this.ledTo(step) !== null && new URL(this.page.state().url).origin !== this.job.steps[step]?.on;
    if (!isAway()) return true;
    const until = this.now() + PATIENCE;
    let url: string;
    do {
      ({ url } = this.page.state());
      await this.settled();
      // a sign-in can go through several websites
    } while (isAway() && this.page.state().url !== url && this.now() < until);
    if (!isAway()) return false;
    this.finish('stopped', this.ledTo(step)!);
    throw OVER;
  }

  private async find(step: ReplayStep): Promise<Found> {
    const until = this.now() + PATIENCE;
    let last: Found | null = null;
    do {
      await this.arrival();
      const wanted = { label: step.label, focus: step.kind === 'submit', ...(step.recorded && { recorded: step.recorded }) };
      last = toFound(await this.ask({ do: 'find', wanted })) ?? last;
      if (last?.state === 'ready' && (!last.idle || this.now() >= until)) return last;
      await this.pause(LOOK_AGAIN);
    } while (this.now() < until);
    if (last?.state === 'ready') return last;

    await this.look();
    if (this.seenAt) this.notes.push(`The destination was already reached at step ${this.seenAt}.`);
    const what = `"${step.label}"`;
    const texts = [step.label, step.recorded?.visibleText ?? '', step.recorded?.name ?? ''];
    switch (last?.state) {
      case 'missing': return this.fail('not_found', what + (texts.some((text) => STATE.test(text))
        ? " not found. This label may depend on the site's state, for example what is in the cart." : ' not found'));
      case 'covered': return this.fail('stopped', `${what} is covered by ${last.by ? `"${last.by}"` : 'something else on the page'}`);
      case 'moving': return this.fail('stopped', `${what} does not stop moving`);
      case 'changing': return this.fail('stopped', `the page keeps replacing ${what}`);
      case 'disabled': return this.fail('stopped', `${what} cannot be clicked yet: the page has switched it off`);
      default: return this.fail('stopped', 'the app could not look at the page');
    }
  }

  /** Waits for what a click leads to: a question of the guard, changes in the page, another page. */
  private async reaction(clicked: boolean): Promise<void> {
    await this.ask({ do: 'settle', clicked });
    if (this.page.state().unchecked) this.fail('stopped', 'the click was cancelled, because the app could not check whether it is safe');
    await this.arrival();
  }

  /** The page answers nothing while the guard, or the website itself, asks the annotator something. */
  private async ask(request: SiteRequest): Promise<unknown> {
    for (;;) {
      const answer = this.page.ask(request).then((value) => ({ value }));
      const start = Date.now();
      let got = await this.live(Promise.race([answer, delay(SILENCE)]));
      const question = this.page.question();
      if (question) await this.live(question);
      if (!got) {
        const { message } = this;
        if (!question) {
          this.message = `${this.step ? `Step ${this.step}` : 'Start'}: waiting for the page. If it shows a message, answer it.`;
          this.tell('running');
        }
        // the request itself can have been lost
        await this.live(Promise.race([answer, this.page.ask({ do: 'ping' })]));
        got = await this.live(Promise.race([answer, delay(SILENCE)]));
        this.lost += Date.now() - start;
        this.message = message;
        this.tell('running');
      }
      if (got) return got.value;
    }
  }

  private async handOver(fields: string): Promise<void> {
    if (!this.job.pauses) return this.fail('needs_input', `fill in ${fields} yourself, then do the other steps`);
    this.paused = true;
    const filled = new Promise<void>((resolve) => { this.goOn = resolve; });
    this.message = `Fill in ${fields} without sending it, then press Continue.`;
    this.tell('paused', 'needs_input');
    await this.live(filled);
    this.paused = false;
  }

  private async destination(): Promise<void> {
    const { to, name } = this.job;
    if (!to) return this.finish('done', `${name} is ready`, 'reached');
    this.message = `Waiting for ${to.screen}`;
    this.tell('running');
    const until = this.now() + PATIENCE;
    do {
      await this.arrival();
      if (to.reaches(this.page.state().url) !== 'no' && await this.hasSettled()) return this.arrived(to);
      await this.pause(50);
    } while (this.now() < until);
    const { url } = this.page.state();
    this.finish('done', this.ledTo(this.step) ?? `All steps were done, but the page is ${to.shown(url)}, not ${to.screen}`);
  }

  /** Whether the destination is still shown when it has settled. */
  private async hasSettled(): Promise<boolean> {
    await this.settled();
    return this.job.to!.reaches(this.page.state().url) !== 'no';
  }

  /** Waits until the page has loaded and nothing changes any more. */
  private async settled(): Promise<void> {
    const start = this.now();
    while (this.page.state().loading && this.now() - start < PATIENCE) await this.pause(50);
    await this.ask({ do: 'settle', clicked: false });
    while (this.now() - start < STAYS) await this.pause(50);
    await this.arrival();
  }

  private arrived(to: NonNullable<ReplayJob['to']>): void {
    const { url, status, loaded } = this.page.state();
    if (to.reaches(url) === 'unsure') {
      if (status) this.notes.push(`The website answered ${status}.`);
      if (this.seenAt === 0) this.notes.push('The page was already there before step 1: check yourself what the steps did.');
      else if (this.seenAt) this.notes.push(`The destination was already reached at step ${this.seenAt}.`);
      return this.finish('done', `The page is ${to.shown(url)}, but at another address. ${to.why()}`, 'unsure');
    }
    // an app in a single page can be served with an error, which says nothing about the screens it shows later
    const isLoaded = to.reaches(loaded) !== 'no' && loaded !== this.firstLoaded;
    if (status && isLoaded) return this.finish('done', `The page is ${to.shown(url)}, but the website answered ${status}`);
    if (this.seenAt === 0) {
      return this.finish('done', `The page was already on ${this.seen} before step 1: check yourself what the steps did`, 'unsure');
    }
    if (this.seenAt) {
      return this.finish('done', `Already reached at step ${this.seenAt} of ${this.job.steps.length}: the later steps may be unneeded`,
        'unsure');
    }
    this.finish('done', 'Reached the destination', 'reached');
  }

  // ---- helpers ----

  private now(): number {
    return Date.now() - this.lost;
  }

  /** Waits while a page is on its way. */
  private async arrival(): Promise<void> {
    const start = Date.now();
    while (this.page.state().waiting) await this.pause(30);
    this.lost += Date.now() - start;
    const { error } = this.page.state();
    if (error !== undefined) this.fail('stopped', `the page did not open. ${error}`);
  }

  private fail(outcome: ReplayOutcome, why: string): never {
    this.finish(outcome, this.step ? `Step ${this.step}: ${why}` : why[0].toUpperCase() + why.slice(1));
    throw OVER;
  }

  private say(what: string): void {
    this.message = this.step ? `Step ${this.step} of ${this.job.steps.length}: ${what}` : what;
    this.tell('running');
  }

  private tell(state: ReplayProgress['state'], outcome: ReplayOutcome = this.several ? 'several' : 'done',
    is: 'reached' | 'unsure' | '' = ''): void {
    this.report({ title: this.job.title, step: this.step, total: this.job.steps.length, outcome, message: this.message, state,
      notes: [...this.notes], reached: is === 'reached', unsure: is === 'unsure' });
  }

  private pause(ms: number): Promise<void> {
    return this.live(delay(ms));
  }

  /** Nothing goes on after the replay has ended. */
  private async live<T>(work: Promise<T>): Promise<T> {
    const result = await Promise.race([work, this.end]);
    if (this.over) throw OVER;
    return result as T;
  }
}

/** At most one replay at a time. */
export class Replay {
  private run: Run | null = null;

  constructor(private readonly report: (progress: ReplayProgress) => void) {}

  /** Resolves when the replay has ended, whatever the outcome. */
  async start(job: ReplayJob, page: ReplayPage): Promise<void> {
    this.stop('Stopped, because another replay was started.');
    const run = new Run(job, page, this.report);
    this.run = run;
    await run.go();
    if (this.run === run) this.run = null;
  }

  stop(why = 'Stopped.'): void {
    this.run?.finish('stopped', why);
    this.run = null;
  }

  /** The annotator clicked or typed on the website: meant to be, while the replay waits for that. */
  used(): void {
    if (!this.run?.isPaused) this.stop('Stopped, because you used the website.');
  }

  refused(name: string): void {
    if (!this.run?.isPaused) this.stop(`Stopped, because you chose not to click "${name}".`);
  }

  resume(): void {
    this.run?.resume();
  }
}
