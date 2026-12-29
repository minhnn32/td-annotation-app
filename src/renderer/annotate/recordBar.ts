import { autoLabel, needsName, suggestedName } from '../../core/answers';
import { resolveUrl } from '../../core/patterns';
import type { Step, Transition } from '../../core/types';
import type { ByHand, RecordedStep, RecordingState, RecordingWarning } from '../../shared/api';
import { attempt, button, h, plural } from '../dom';
import { confirmDialog, unsavedPathDialog } from './confirm';
import type { Session } from './session';
import { BY_HAND, KIND, NOT_RECORDED, UNSURE } from './words';

/** The path being made: recorded just now, or a saved one whose names are edited. */
interface Draft {
  mode: 'opening' | 'recording' | 'stopped' | 'names';
  /** It prepares the website and belongs to no transition; its steps need no names. */
  forState: boolean;
  steps: RecordedStep[];
  /** The names typed here, by step id. */
  names: Map<number, string>;
  warnings: RecordingState['warnings'];
  reached: RecordingState['reached'];
  unsure: RecordingState['unsure'];
}

function warningText(all: RecordingState['warnings'], forState: boolean): string {
  const ways = all.filter((w) => w in BY_HAND).map((w) => BY_HAND[w as ByHand]);
  return [
    ways.length > 0 && `You used ${ways.join(', ')}. ${forState ? 'That is not repeated: check that the steps alone are enough.'
      : 'A path must consist of actions on the page: check that the steps alone lead to the destination.'}`,
    ...Object.entries(NOT_RECORDED).filter(([w]) => all.includes(w as RecordingWarning)).map(([, text]) => text),
    all.includes('deleted') && (forState ? 'You deleted a step, but what it did on the website stays. Save the starting state, press Reset '
      + 'and run it to check it.' : 'You deleted a step. Save the path, then replay it to check that the steps that are left lead to the destination.'),
  ].filter(Boolean).join(' ');
}

/**
 * The line under the website: records the correct path of the selected transition, which is optional, or a starting state.
 * `starting` is called before a recording, `stateSaved` when the website has a new starting state.
 */
export function recordBar(session: Session, cover: () => () => void,
  on: { starting(): void; stateSaved(): void }) {
  const { recording, startStates } = window.api;
  const { graph } = session;
  let selected = -1;
  let draft: Draft | null = null;
  let asking = false;

  const title = h('strong', { className: 'record-title' });
  const status = h('span', { className: 'record-status', role: 'status' });
  const buttons = h('span', { className: 'buttons' });
  const stateName = h('input', { className: 'state-name', 'aria-label': 'Name of the starting state', placeholder: 'Name, e.g. 2 items in cart',
    maxLength: 100, autocomplete: 'off', oninput: () => render() });
  const problem = h('span', { id: 'record-problem', className: 'problem' });
  const list = h('ol', { className: 'steps', 'aria-label': 'Recorded steps' });
  const warnings = h('p', { className: 'record-warning', role: 'alert' });
  const element = h('section', { className: 'record-bar', 'aria-label': 'Record a path' },
    h('div', { className: 'record-head' }, title, status, problem, stateName, buttons), list, warnings);

  const nameOf = (step: RecordedStep): string =>
    (draft?.names.get(step.id) ?? (needsName(step) ? '' : step.label)).trim();

  /** Why the path cannot be saved; empty when it can. */
  const whyNot = (): string => {
    if (!draft?.steps.length) return 'there are no steps yet';
    if (draft.forState) return stateName.value.trim() ? '' : 'it needs a name';
    const nameless = draft.steps.flatMap((step, i) => (needsName({ label: nameOf(step) }) ? [i + 1] : []));
    if (!nameless.length) return '';
    return nameless.length === 1 ? `step ${nameless[0]} needs a name` : `steps ${nameless.join(', ')} need names`;
  };
  const unsaved = (): boolean => draft !== null
    && (draft.mode === 'names' ? draft.steps.some((s) => nameOf(s) !== s.label) : draft.steps.length > 0);

  // ---- what the annotator does ----
  const end = (): void => {
    const live = draft?.mode === 'recording' || draft?.mode === 'opening';
    draft = null;
    render();
    if (live) void attempt(() => recording.stop());
  };
  /** Stays open when it could not be saved, for example because the name is taken. */
  const saveState = async (): Promise<boolean> => {
    const mine = draft;
    await attempt(async () => {
      session.site = await startStates.save(stateName.value);
      if (draft === mine) end();
      on.stateSaved();
    });
    return draft !== mine;
  };
  const save = (): Promise<boolean> => {
    if (draft!.forState) return saveState();
    const correctedPath = draft!.steps.map((step): Step => {
      const { id: _id, ...rest } = step;
      return { ...rest, label: nameOf(step) };
    });
    // other names do not change what is known about the path
    const known = draft!.mode === 'names' ? {} : { pathReached: draft!.reached, pathByHand: draft!.warnings.some((w) => w in BY_HAND) };
    end();
    return session.setTransition(selected, { correctedPath, ...known });
  };
  const discard = async (): Promise<void> => {
    if (unsaved()) {
      const uncover = cover();
      const agreed = await (draft!.mode === 'names'
        ? confirmDialog('Discard the new names?', 'Your path stays as it was.', 'Discard')
        : confirmDialog(draft!.forState ? 'Discard this starting state?' : 'Discard this path?',
          `The ${plural(draft!.steps.length, 'recorded step')} will be lost.`, 'Discard'));
      uncover();
      if (!agreed) return;
    }
    end();
  };
  const stop = (): void => {
    // nothing to save or name
    if (!draft?.steps.length) return end();
    draft.mode = 'stopped';
    render();
    void attempt(() => recording.stop());
  };
  const record = async (forState: boolean): Promise<void> => {
    if (!await leave()) return;
    on.starting();
    stateName.value = '';
    const mine: Draft = { mode: 'opening', forState, steps: [], names: new Map(), warnings: [], reached: 'no', unsure: undefined };
    draft = mine;
    render();
    await attempt(async () => {
      try {
        await (forState ? startStates.record(session.site.id) : recording.start(graph.fingerprint, selected));
      } catch (e) {
        if (draft === mine) end();
        throw e;
      }
    });
  };

  /** Asks about a path that is not saved; false when the annotator stays with it. */
  const leave = (): Promise<boolean> => new Promise((resolve) => {
    if (asking) return resolve(false);
    if (!unsaved()) {
      if (draft) end();
      return resolve(true);
    }
    asking = true;
    const uncover = cover();
    const { mode, steps, forState } = draft!;
    unsavedPathDialog(forState ? 'Your starting state is not saved' : 'Your path is not saved',
      mode === 'names' ? 'You changed names in your path.' : `You recorded ${plural(steps.length, 'step')}.`,
      mode === 'recording' ? 'Keep recording' : 'Go back', whyNot(), (choice) => {
        asking = false;
        uncover();
        // it can have been discarded in the meantime
        if (choice === 'save' && draft?.forState) return void save().then(resolve);
        if (choice === 'save' && draft) void save();
        else if (choice === 'discard') end();
        resolve(choice !== null);
      });
  });

  // ---- steps ----
  interface Row { element: HTMLElement; update(number: number): void }
  const rows = new Map<number, Row>();

  /** Rows stay while the list grows, so that typing a name is not interrupted. */
  const rowOf = (step: RecordedStep): Row => {
    const number = h('span', { className: 'number' });
    const name = h('input', { value: nameOf(step), autocomplete: 'off', maxLength: 200, placeholder: 'Name it',
      oninput: () => { draft?.names.set(step.id, name.value); render(); } });
    const suggested = suggestedName(step.name);
    const use = button(`Use "${suggested}"`, () => {
      draft?.names.set(step.id, suggested);
      name.value = suggested;
      render();
      name.focus();
    }, { title: 'The name in the code of the page. Use it only if a user would recognise the element by it.' });
    const remove = button('✕', () => {
      const next = rowElement.nextElementSibling ?? rowElement.previousElementSibling;
      (next?.querySelector('input') ?? buttons.querySelector('button'))?.focus();
      void attempt(() => recording.removeStep(step.id));
    }, { title: 'Delete this step' });
    const hint = h('span', { className: 'muted' }, step.visibleText ? `The page shows "${step.visibleText}".` : 'No text on the page.');
    // a starting state is not judged, so its steps are only shown
    const shown = draft?.forState ? h('span', {}, autoLabel(step)) : name;
    const rowElement = h('li', {}, number, h('span', { className: 'kind' }, KIND[step.kind]), shown, hint, use, remove);
    return { element: rowElement, update(n) {
      const missing = !draft?.forState && needsName({ label: nameOf(step) });
      number.textContent = `${n}`;
      name.setAttribute('aria-label', `Name of step ${n}`);
      remove.setAttribute('aria-label', `Delete step ${n}`);
      rowElement.classList.toggle('nameless', missing);
      hint.hidden = !missing;
      use.hidden = !missing || !suggested;
      // Edit names is about names only
      remove.hidden = draft?.mode === 'names';
    } };
  };

  const renderSteps = (): void => {
    const steps = draft?.steps ?? [];
    for (const [id, row] of rows) {
      if (steps.some((s) => s.id === id)) continue;
      row.element.remove();
      rows.delete(id);
    }
    steps.forEach((step, i) => {
      let row = rows.get(step.id);
      if (!row) {
        row = rowOf(step);
        rows.set(step.id, row);
        list.append(row.element);
        list.scrollTop = list.scrollHeight;
      }
      row.update(i + 1);
    });
    list.hidden = !steps.length;
  };

  const TITLES = { opening: 'Opening the source…', recording: 'Recording', stopped: 'Recorded path', names: 'Edit names' };
  const STATE_TITLES = { ...TITLES, opening: 'Opening the home page…', recording: 'Recording a starting state', stopped: 'Starting state' };
  const recordButton = button('● Record path', () => void record(false), { className: 'record' });
  const stopButton = button('■ Stop', stop);
  const discardButton = button('Discard', () => void discard());
  const saveButton = button('Save path', () => void save(), { className: 'primary', 'aria-describedby': 'record-problem' });

  const statusText = (t: Transition | undefined, noSource: boolean): string => {
    if (!draft) {
      return !t ? '' : noSource ? 'To record, first set an example page for the source.'
        : 'Optional: if the path shown is wrong, record the correct one.';
    }
    const { mode, forState, reached, unsure, steps } = draft;
    if (mode === 'names' || mode === 'opening') return '';
    if (forState) return steps.length ? '' : 'Prepare the website, for example put two items in the cart.';
    if (unsure) return UNSURE[unsure];
    return reached === 'yes' ? '✓ Destination reached' : mode === 'stopped' ? 'Destination not reached'
      : `Go to ${t?.destination}. Ctrl+H adds a hover.`;
  };

  function render(): void {
    const t = graph.transitions[selected];
    const mode = draft?.mode ?? 'idle';
    element.dataset.mode = mode;
    const noSource = t && !draft && !resolveUrl(session.site, t.origin);
    title.textContent = !draft ? '' : draft.forState ? STATE_TITLES[draft.mode] : TITLES[draft.mode];
    saveButton.textContent = draft?.forState ? 'Save' : 'Save path';
    title.hidden = !draft;
    status.classList.toggle('reached', draft?.reached === 'yes');
    status.classList.toggle('unsure', draft?.unsure !== undefined);
    status.textContent = statusText(t, noSource === true);
    stateName.hidden = !draft?.forState || mode === 'opening';
    recordButton.disabled = !t || noSource === true;
    const why = draft && mode !== 'opening' ? whyNot() : '';
    problem.textContent = why && why[0].toUpperCase() + why.slice(1);
    // the empty field shows it well enough
    problem.classList.toggle('hidden-text', draft?.forState === true && draft.steps.length > 0);
    saveButton.disabled = why !== '';
    const wanted = mode === 'idle' ? [recordButton] : mode === 'opening' ? [discardButton]
      : mode === 'recording' ? [stopButton, discardButton, saveButton] : [discardButton, saveButton];
    // buttons that stay keep the keyboard
    if (wanted.some((b, i) => buttons.children[i] !== b) || buttons.children.length !== wanted.length) buttons.replaceChildren(...wanted);
    renderSteps();
    warnings.hidden = !draft?.warnings.length;
    const text = warningText(draft?.warnings ?? [], draft?.forState ?? false);
    if (warnings.textContent !== text) warnings.textContent = text;
  }

  const ended = recording.onChange((state) => {
    // a report about a recording that was saved or discarded meanwhile
    if (!draft || draft.mode === 'names') return;
    if (state.active && draft.mode === 'opening') draft.mode = 'recording';
    Object.assign(draft, { steps: state.steps, warnings: state.warnings, reached: state.reached, unsure: state.unsure });
    render();
  });

  return {
    element,
    render,
    /** Another transition: leave() must come first when something is unsaved. */
    select(i: number): void {
      if (i !== selected && draft) end();
      selected = i;
      render();
    },
    record: () => void record(false),
    recordState: () => void record(true),
    async editNames(): Promise<void> {
      if (!await leave()) return;
      draft = { mode: 'names', forState: false, names: new Map(), warnings: [], reached: 'no', unsure: undefined,
        steps: session.transition(selected).correctedPath.map((step, i) => ({ ...step, id: i })) };
      render();
      list.querySelector('input')?.focus();
    },
    addHover(): void {
      if (draft?.mode === 'recording') void attempt(() => recording.addHover());
    },
    unsaved,
    leave,
    destroy(): void {
      ended();
      end();
    },
  };
}
