// The steps of a path while it is recorded. No Electron here: siteIpc.ts connects it to the website and the window.
import { STEP_KINDS } from '../core/library';
import { isWebAddress } from '../core/patterns';
import type { Step, StepKind } from '../core/types';
import type { ByHand, RecordedStep, RecordingState, RecordingWarning, SiteStep } from '../shared/api';

const MAX_STEPS = 200;
const LONGEST = { role: 50, name: 200, visibleText: 200, selector: 1000, url: 4000 };

/** Checks what came from the website; null when it is not a step. */
export function toSiteStep(data: unknown): SiteStep | null {
  if (typeof data !== 'object' || data === null) return null;
  const { kind, role, name, visibleText, selector, url, field } = data as Record<string, unknown>;
  const texts = { role, name, visibleText, selector, url };
  for (const [key, max] of Object.entries(LONGEST)) {
    const text = texts[key as keyof typeof LONGEST];
    if (typeof text !== 'string' || text.length > max) return null;
  }
  if (!STEP_KINDS.includes(kind as StepKind) || !selector || !isWebAddress(url) || typeof field !== 'boolean') return null;
  return { kind, ...texts, field } as SiteStep;
}

/** Each part of an address after "?", "&" or "#". */
const PART = /([?&#])([^?&#]*)/g;
/** The address without its parameters, which change while somebody types. */
const place = (url: string): string => url.replace(/\?[^#]*/g, '');

export class Recording {
  private active = false;
  private steps: RecordedStep[] = [];
  private warnings: RecordingWarning[] = [];
  private reached = false;
  /** Waiting for the source page. */
  waiting = false;
  private reaches: (url: string) => boolean = () => false;
  private page = '';
  /** The next page comes from the app's own bar, not from an action on the page. */
  private byHand = false;
  private nextId = 1;
  /** Fields filled in since the last click, submit or change of page: step id by selector. */
  private filled = new Map<string, number>();
  /** The parameters of the address from before anything was typed; later ones can contain what was typed. */
  private harmless: Set<string> | null = null;

  constructor(private readonly changed: (state: RecordingState) => void) {}

  /** Forgets the recording before; the new one starts when the next page arrives. */
  prepare(reaches: (url: string) => boolean): void {
    Object.assign(this, { active: false, steps: [], warnings: [], reached: false, byHand: false, waiting: true, harmless: null });
    this.filled.clear();
    this.reaches = reaches;
    this.report();
  }

  stop(): void {
    this.active = false;
    this.waiting = false;
    this.report();
  }

  recorded(): Step[] {
    return this.steps.map(({ id: _id, ...step }) => step);
  }

  arrived(url: string, inPage: boolean): void {
    const same = inPage && place(url) === place(this.page);
    this.page = url;
    if (this.waiting) {
      this.waiting = false;
      this.active = true;
      return this.report();
    }
    if (!this.active) return;
    if (!same) this.filled.clear();
    this.reached = this.reaches(url) && this.steps.length > 0 && (this.reached || !this.byHand);
    this.byHand = false;
    this.report();
  }

  add(step: SiteStep): void {
    if (!this.active) return;
    if (this.steps.length >= MAX_STEPS) return this.warn('full');
    const { field, ...rest } = step;
    const done = this.filled.get(step.selector);
    const filled = field && ['fill', 'click'].includes(step.kind) && this.steps.some(({ id }) => id === done);
    if (step.kind === 'fill') {
      // the clicks into the field belong to filling it in
      for (let last = this.steps.at(-1); last?.kind === 'click' && last.selector === step.selector; last = this.steps.at(-1)) this.steps.pop();
      this.harmless ??= new Set([...step.url.matchAll(PART)].map(([, , part]) => part));
    }
    // after another action the same selector can mean the field of the next form
    if (step.kind === 'submit' || (step.kind === 'click' && !field)) this.filled.clear();
    if (!filled) {
      const id = this.nextId++;
      if (step.kind === 'fill') this.filled.set(step.selector, id);
      this.steps.push({ ...rest, url: this.clean(step.url), id, label: step.visibleText });
    }
    // the news of the page can come before the step that led to it
    if (!this.byHand && this.page !== step.url && this.reaches(this.page)) this.reached = true;
    this.byHand = false;
    this.report();
  }

  removeStep(id: unknown): void {
    this.steps = this.steps.filter((step) => step.id !== id);
    if (!this.steps.length) this.reached = false;
    this.report();
  }

  warn(warning: RecordingWarning): void {
    if (!this.active) return;
    if (!this.warnings.includes(warning)) this.warnings.push(warning);
    this.report();
  }

  /** The annotator goes to another page in a way that is not an action on the page. */
  byHandTo(way: ByHand): void {
    if (!this.active) return;
    this.byHand = true;
    this.warn(way);
  }

  /** Without what may have been typed: every value that was not there before. */
  private clean(url: string): string {
    const { harmless } = this;
    if (!harmless) return url;
    return url.replace(PART, (all, mark: string, part: string) => {
      if (harmless.has(part)) return all;
      const key = /^[^/=][^=]*=/.exec(part)?.[0];
      // "#top" and "#/orders" are places
      return key ? mark + key : mark === '#' ? all : mark;
    });
  }

  private report(): void {
    this.changed({ active: this.active, steps: [...this.steps], warnings: [...this.warnings], reached: this.reached });
  }
}
