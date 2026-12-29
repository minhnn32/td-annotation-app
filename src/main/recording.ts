// The steps of a path while it is recorded. No Electron here: siteIpc.ts connects it to the website and the window.
import { STEP_KINDS } from '../core/library';
import { isWebAddress } from '../core/patterns';
import type { StepKind } from '../core/types';
import type { RecordedStep, RecordingState, RecordingWarning, SiteStep } from '../shared/api';

const MAX_STEPS = 200;
const LONGEST = { role: 50, name: 200, visibleText: 200, selector: 1000, url: 4000 };

/** Checks what came from the website; null when it is not a step. */
export function toSiteStep(data: unknown): SiteStep | null {
  if (typeof data !== 'object' || data === null) return null;
  const { kind, role, name, visibleText, selector, url } = data as Record<string, unknown>;
  const texts = { role, name, visibleText, selector, url };
  for (const [key, max] of Object.entries(LONGEST)) {
    const text = texts[key as keyof typeof LONGEST];
    if (typeof text !== 'string' || text.length > max) return null;
  }
  if (!STEP_KINDS.includes(kind as StepKind) || !selector || !isWebAddress(url)) return null;
  return { kind, ...texts } as SiteStep;
}

const PARAMETER = /([?&][^=&#]*=)([^&#]*)/g;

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
  /** Fields filled in on the page shown: step id by selector. */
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

  arrived(url: string, inPage: boolean): void {
    this.page = url;
    if (this.waiting) {
      this.waiting = false;
      this.active = true;
      return this.report();
    }
    if (!this.active) return;
    if (!inPage) this.filled.clear();
    this.reached = this.reaches(url) && this.steps.length > 0 && (this.reached || !this.byHand);
    this.byHand = false;
    this.report();
  }

  add(step: SiteStep): void {
    if (!this.active || this.steps.length >= MAX_STEPS) return;
    const { name, ...rest } = step;
    const done = this.filled.get(step.selector);
    const filled = this.steps.some(({ id }) => id === done);
    if (step.kind === 'fill') {
      // the click into the field belongs to filling it in
      const last = this.steps.at(-1);
      if (last?.kind === 'click' && last.selector === step.selector && last.url === this.clean(step.url)) this.steps.pop();
      this.harmless ??= new Set([...step.url.matchAll(PARAMETER)].map(([all]) => all.slice(1)));
    }
    if (!filled || (step.kind !== 'fill' && step.kind !== 'click')) {
      const id = this.nextId++;
      if (step.kind === 'fill') this.filled.set(step.selector, id);
      this.steps.push({ ...rest, url: this.clean(step.url), id, label: step.visibleText, suggestion: name });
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
    this.byHand = true;
    this.report();
  }

  private clean(url: string): string {
    const { harmless } = this;
    return harmless ? url.replace(PARAMETER, (all, key: string) => (harmless.has(all.slice(1)) ? all : key)) : url;
  }

  private report(): void {
    this.changed({ active: this.active, steps: [...this.steps], warnings: [...this.warnings], reached: this.reached });
  }
}
