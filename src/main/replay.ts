// Does the steps of a path on the website, one after the other. No Electron here: replayPage.ts connects it to the website.
import { FOUND_STATES, type BrowserState, type Found, type ReplayOutcome, type ReplayProgress, type SiteRequest } from '../shared/api';
import type { ReplayJob, ReplayStep } from './replayJobs';

/** How long an element, or the destination, may take to appear. Loading a page does not count. */
const PATIENCE = 5000;
const LOOK_AGAIN = 100;

export interface ReplayPage {
  /** What the website shows now. */
  state(): BrowserState;
  /** Loads the page anew, also when only its hash differs from the page shown. Resolves when that has begun. */
  open(url: string): Promise<void>;
  /** Asks the website's preload; null when no answer comes, for example because the page is being left. */
  ask(request: SiteRequest, ms: number): Promise<unknown>;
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
  const { state, count, x, y, by, field, form } = data as Found;
  if (!FOUND_STATES.includes(state) || !isNumber(count) || !isNumber(x) || !isNumber(y) || typeof by !== 'string') return null;
  return { state, count, x, y, by: by.slice(0, 80), field: field === true, form: form === true };
}

class Run {
  private over = false;
  private step = 0;
  private message = '';
  private paused = false;
  private readonly notes: string[] = [];
  private stopped!: () => void;
  private readonly end = new Promise<void>((resolve) => { this.stopped = resolve; });
  private goOn: () => void = () => {};

  constructor(private readonly job: ReplayJob, private readonly page: ReplayPage,
    private readonly report: (progress: ReplayProgress) => void) {}

  get isPaused(): boolean {
    return this.paused;
  }

  /** The first ending counts. */
  finish(outcome: ReplayOutcome, message: string, reached = false): void {
    if (this.over) return;
    this.over = true;
    this.paused = false;
    this.message = message;
    this.tell('ended', outcome === 'done' && this.notes.length ? 'several' : outcome, reached);
    void this.page.ask({ do: 'clear' }, LOOK_AGAIN);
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
    await this.live(this.page.open(url));
    await this.arrival();
    if (!steps.length && lastByHand) return this.fail('needs_input', lastByHand);
    for (let i = 0; i < steps.length; i++) {
      this.step = i + 1;
      if (steps[i].kind === 'fill') {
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
    const found = await this.find(step);
    if (found.field && step.kind === 'click' && !step.recorded) return this.fail('needs_input', `fill in ${what} yourself`);
    if (isLast && this.job.sendsForm && found.form) {
      return this.fail('needs_input', `fill in the form yourself, then click ${what}`);
    }
    if (found.count > 1) {
      this.notes.push(`Step ${this.step}: ${found.count} elements match ${what}; the first was used.`);
      this.tell('running', 'several');
    }
    if (step.kind === 'hover') page.hover(found.x, found.y);
    else if (step.kind === 'submit') page.pressEnter();
    else page.click(found.x, found.y);
    await this.reaction();
  }

  private async find(step: ReplayStep): Promise<Found> {
    let until = Date.now() + PATIENCE;
    let last: Found | null = null;
    while (Date.now() < until) {
      until += await this.arrival();
      const { label, recorded } = step;
      const found = toFound(await this.live(this.page.ask({ do: 'find',
        wanted: { label, focus: step.kind === 'submit', ...(recorded && { recorded }) } }, 3000)));
      if (found?.state === 'ready') return found;
      last = found ?? last;
      await this.pause(LOOK_AGAIN);
    }
    const what = `"${step.label}"`;
    switch (last?.state) {
      case 'missing': return this.fail('not_found', `${what} not found`);
      case 'covered': return this.fail('stopped', `${what} is covered by ${last.by ? `"${last.by}"` : 'something else on the page'}`);
      case 'moving': return this.fail('stopped', `${what} does not stop moving`);
      case 'disabled': return this.fail('stopped', `${what} cannot be clicked yet: the page has switched it off`);
      default: return this.fail('stopped', 'the page does not answer');
    }
  }

  /** Waits for what a click leads to: a question of the guard, changes in the page, another page. */
  private async reaction(): Promise<void> {
    for (;;) {
      await this.live(this.page.ask({ do: 'settle' }, 3000));
      const question = this.page.question();
      if (!question) break;
      await this.live(question);
    }
    if (this.page.state().unchecked) this.fail('stopped', 'the click was cancelled, because the app could not check whether it is safe');
    await this.arrival();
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
    if (!to) return this.finish('done', `${name} is ready`, true);
    this.message = `Waiting for ${to.screen}`;
    this.tell('running');
    let until = Date.now() + PATIENCE;
    while (Date.now() < until) {
      until += await this.arrival();
      if (to.reaches(this.page.state().url)) return this.finish('done', 'Reached the destination', true);
      await this.pause(50);
    }
    this.finish('done', `The steps worked but ended on ${to.shown(this.page.state().url)}, not ${to.screen}`);
  }

  // ---- helpers ----

  /** Waits while a page is on its way; returns how long that took. */
  private async arrival(): Promise<number> {
    const start = Date.now();
    while (this.page.state().waiting) await this.pause(30);
    const { error } = this.page.state();
    if (error !== undefined) this.fail('stopped', `the page did not open. ${error}`);
    return Date.now() - start;
  }

  private fail(outcome: ReplayOutcome, why: string): never {
    this.finish(outcome, this.step ? `Step ${this.step}: ${why}` : why[0].toUpperCase() + why.slice(1));
    throw OVER;
  }

  private say(what: string): void {
    this.message = this.step ? `Step ${this.step} of ${this.job.steps.length}: ${what}` : what;
    this.tell('running');
  }

  private tell(state: ReplayProgress['state'], outcome: ReplayOutcome = this.notes.length ? 'several' : 'done', reached = false): void {
    this.report({ title: this.job.title, step: this.step, total: this.job.steps.length, outcome, message: this.message, state,
      notes: [...this.notes], reached });
  }

  private pause(ms: number): Promise<void> {
    return this.live(new Promise((resolve) => { setTimeout(resolve, ms); }));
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
