import type { ScreenAnswer, TransitionAnswer } from '../../core/types';
import type { Api, GraphView, SaveCall } from '../../shared/api';
import { reasonOf } from '../dom';

export type Saver = Pick<Api, 'answerScreen' | 'answerTransition'>;
type Suggested = [screen: string, suggestion: GraphView['suggestions'][string]];

export interface SessionEvents {
  /** An answer changed, other than by typing a note. */
  changed(): void;
  /** Saving moved the graph to another status. */
  statusChanged(): void;
  /** Saving failed, or (null) everything is saved again. */
  failed(reason: string | null): void;
}

const NOTE_DELAY = 500;

/** A changed answer that is not known to be saved yet. */
interface Waiting { call: () => SaveCall; sending?: Promise<void>; changedSince: boolean }

/**
 * The answers of the open graph. An answer counts at once and is saved right after; one that could not be
 * saved stays here and is sent again with the next one.
 */
export class Session {
  readonly graph: GraphView['graph'];
  site: GraphView['site'];
  private readonly suggested: GraphView['suggestions'];
  private readonly waiting = new Map<string, Waiting>();
  /** "Right unit?" of screens that stopped existing, in case that was a mistake. */
  private readonly units = new Map<string, ScreenAnswer['granularity']>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(view: GraphView, private readonly saver: Saver,
    private readonly on: SessionEvents) {
    ({ graph: this.graph, site: this.site, suggestions: this.suggested } = view);
  }

  screen(screen: string): ScreenAnswer {
    return this.graph.screens[screen] ?? { note: '' };
  }

  transition(i: number): TransitionAnswer {
    return this.graph.answers[i] ?? { reasons: [], note: '', correctedPath: [], updatedAt: '' };
  }

  setScreen(screen: string, change: Partial<ScreenAnswer>): Promise<boolean> {
    this.changeScreen(screen, change);
    return this.saveNow();
  }

  setTransition(i: number, change: Partial<TransitionAnswer>): Promise<boolean> {
    this.changeTransition(i, change);
    return this.saveNow();
  }

  typeScreenNote(screen: string, note: string): void {
    this.changeScreen(screen, { note });
    this.saveSoon();
  }

  typeTransitionNote(i: number, note: string): void {
    this.changeTransition(i, { note });
    this.saveSoon();
  }

  /** Suggested answers for screens that have none yet. */
  suggestions(): Suggested[] {
    return Object.entries(this.suggested).filter(([screen]) => !this.screen(screen).exists);
  }

  confirm(screens: string[]): Promise<boolean> {
    for (const [screen, { answer }] of this.suggestions()) {
      if (screens.includes(screen)) this.changeScreen(screen, { ...answer, note: this.screen(screen).note || answer.note });
    }
    return this.saveNow();
  }

  /** What would be lost if the app closed now. */
  unsaved(): SaveCall[] {
    return [...this.waiting.values()].map(({ call }) => call());
  }

  /** Saves everything that waits; false when something could not be saved. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    await Promise.all([...this.waiting].map(([key, waiting]) => {
      if (!waiting.sending || waiting.changedSince) waiting.sending = this.send(key, waiting);
      return waiting.sending;
    }));
    return this.waiting.size === 0;
  }

  private changeScreen(screen: string, change: Partial<ScreenAnswer>): void {
    const before = this.screen(screen);
    if (before.granularity) this.units.set(screen, before.granularity);
    const answer = { granularity: this.units.get(screen), ...before, ...change };
    if (!answer.exists) delete answer.exists;
    if (answer.exists !== 'yes' || !answer.granularity) delete answer.granularity;
    this.graph.screens[screen] = answer;
    this.wait(`screen ${screen}`, () => ['answerScreen', this.graph.fingerprint, screen, this.screen(screen)]);
  }

  private changeTransition(i: number, change: Partial<TransitionAnswer>): void {
    const answer = { ...this.transition(i), ...change };
    if (answer.actions !== 'no') answer.reasons = [];
    this.graph.answers[i] = answer;
    this.wait(`transition ${i}`, () => ['answerTransition', this.graph.fingerprint, i, this.transition(i)]);
  }

  private wait(key: string, call: () => SaveCall): void {
    this.waiting.set(key, { call, sending: this.waiting.get(key)?.sending, changedSince: true });
  }

  private saveNow(): Promise<boolean> {
    const saved = this.flush();
    this.on.changed();
    return saved;
  }

  private saveSoon(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), NOTE_DELAY);
  }

  private async send(key: string, waiting: Waiting): Promise<void> {
    waiting.changedSince = false;
    const [method, fingerprint, item, answer] = waiting.call();
    try {
      const status = method === 'answerScreen'
        ? await this.saver.answerScreen(fingerprint, item, answer)
        : await this.saver.answerTransition(fingerprint, item, answer);
      // a later change made a new entry, which is saved on its own
      if (this.waiting.get(key) === waiting) this.waiting.delete(key);
      if (status.status !== this.graph.status) {
        Object.assign(this.graph, status);
        this.on.statusChanged();
      }
      if (!this.waiting.size) this.on.failed(null);
    } catch (e) {
      waiting.sending = undefined;
      // replaced by a later change: that one reports for itself
      if (this.waiting.get(key) === waiting) this.on.failed(reasonOf(e));
    }
  }
}
