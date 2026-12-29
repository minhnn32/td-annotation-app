import { actionsAsked, displayOrder } from '../../core/answers';
import { isPattern, matches, pathOnSite, resolveUrl } from '../../core/patterns';
import type { Granularity, Reason, ScreenExists, Ync } from '../../core/types';
import type { BrowserState } from '../../shared/api';
import { button, h, plural } from '../dom';
import type { Session } from './session';
import { EXISTS, pathText, REASON, relationOf, screenAnswerText, stepsText, UNIT, YNC } from './words';

export type End = 'source' | 'destination';
const TITLE: Record<End, string> = { source: 'Source', destination: 'Destination' };
const KEYS = { source: ['Ctrl+1', 'Ctrl+2', 'Ctrl+3'], destination: ['Ctrl+4', 'Ctrl+5', 'Ctrl+6'],
  actions: ['Ctrl+7', 'Ctrl+8', 'Ctrl+9'] };

export interface AnswerCardActions { open(screen: string): void; useAsExample(screen: string, path: string): void;
  replay(pathIndex: number): void; replayYours(): void; editNames(): void; recordAgain(): void; deletePath(): void }

/** The questions about one transition. An answer about a screen is the same in every transition that uses it. */
export function answerCard(session: Session, actions: AnswerCardActions) {
  const { graph } = session;
  const order = displayOrder(graph);
  const element = h('section', { className: 'card', 'aria-label': 'Answers' });
  /** Screens answered with "No" while it is not yet said which kind. */
  const askWhich = new Set<string>();
  const notesOpen = new Set<string>();
  let selected = -1;
  let page: BrowserState | null = null;
  let exampleParts: { screen: string; part: HTMLElement }[] = [];

  const screenOf = (end: End): string =>
    graph.transitions[selected][end === 'source' ? 'origin' : 'destination'];
  const usedBy = (screen: string): number =>
    graph.transitions.filter((t) => t.origin === screen || t.destination === screen).length;

  const choices = <T extends string>(label: string, key: string, options: [T, string, string?][],
    pressed: (value: T) => boolean, choose: (value: T) => void, { disabled = false, after = null as HTMLElement | null } = {}): HTMLElement =>
    h('div', { className: 'question' },
      h('span', { className: 'label', 'aria-hidden': 'true' }, label),
      h('div', { className: 'choices', role: 'group', 'aria-label': label }, ...options.map(([value, text, keys]) =>
        button(text, () => choose(value), { disabled, title: keys ?? '', 'data-key': `${key} ${value}`,
          'data-answer': value, 'aria-pressed': String(pressed(value)) }))),
      after);

  const answerExists = (end: End, answer: Ync): void => {
    const screen = screenOf(end);
    if (answer === 'no') {
      const now = session.screen(screen).exists;
      if (now === 'error_page' || now === 'redirect') return;
      askWhich.add(screen);
      // an earlier "Yes" no longer stands, whichever kind of "No" it will be
      if (now) void session.setScreen(screen, { exists: undefined });
      else render();
      element.querySelector<HTMLElement>(`[data-key="${end} which error_page"]`)?.focus();
      return;
    }
    askWhich.delete(screen);
    void session.setScreen(screen, { exists: answer === 'yes' ? 'yes' : 'cannot_access' });
  };

  const answerActions = (answer: Ync): void => {
    if (actionsAsked(graph, selected)) void session.setTransition(selected, { actions: answer });
  };

  const example = (screen: string, part: HTMLElement): void => {
    const known = session.site.examples[screen];
    const here = page && !page.loading && !page.error ? pathOnSite(session.site, page.url) : null;
    const fits = here !== null && here !== known && matches(screen, here);
    // the right page, but the example would be opened at the website's own address
    const elsewhere = page && !page.waiting && !page.error && here === null && matches(screen, page.url);
    part.replaceChildren(
      h('span', {}, elsewhere ? `The open page is on ${new URL(page!.url).origin}, but this website's address is `
        + `${session.site.baseUrl}, so it cannot be the example.` : known ? `Example: ${known}` : fits ? 'The open page is an example of this screen.'
        : 'No example page yet: go to such a page in the browser.'),
      ...(fits ? [button(known ? 'Use this page instead' : 'Use this page', () => actions.useAsExample(screen, here),
        { title: here })] : []));
  };

  const screenPart = (end: End): HTMLElement => {
    const screen = screenOf(end);
    const answer = session.screen(screen);
    const no = askWhich.has(screen) || answer.exists === 'error_page' || answer.exists === 'redirect';
    const suggestion = askWhich.has(screen) ? undefined : session.suggestions().find(([s]) => s === screen)?.[1];
    const noteId = `${end}-note`;
    const noteShown = notesOpen.has(screen) || answer.note !== '';
    const addNote = noteShown ? null : button('Add note', () => {
      notesOpen.add(screen);
      render();
      document.getElementById(noteId)?.focus();
    }, { className: 'link', 'aria-label': `Add note about the ${end}` });
    const part = h('p', { className: 'example' });
    if (isPattern(screen)) {
      example(screen, part);
      exampleParts.push({ screen, part });
    }
    const keys = KEYS[end];
    return h('section', { className: 'screen', 'aria-label': TITLE[end] },
      h('div', { className: 'screen-name' },
        h('span', { className: 'label' }, TITLE[end]),
        h('strong', { title: screen }, screen),
        h('span', { className: 'muted', title: 'One answer counts for all of them' },
          `in ${plural(usedBy(screen), 'transition')}`),
        button('Open', () => actions.open(screen), { 'aria-label': `Open ${end}`, 'data-key': `${end} open` })),
      isPattern(screen) && part,
      choices<Ync>(`${TITLE[end]} exists?`, `${end} exists`,
        [['yes', YNC.yes, keys[0]], ['no', YNC.no, keys[1]], ['cannot_verify', YNC.cannot_verify, keys[2]]],
        (v) => (v === 'no' ? no : !no && answer.exists === (v === 'yes' ? 'yes' : 'cannot_access')),
        (v) => answerExists(end, v), { after: addNote }),
      no && choices<ScreenExists>('Which?', `${end} which`,
        [['error_page', EXISTS.error_page], ['redirect', EXISTS.redirect]],
        (v) => answer.exists === v,
        (exists) => { askWhich.delete(screen); void session.setScreen(screen, { exists }); }),
      answer.exists === 'yes' && choices<Granularity>('Right unit?', `${end} unit`,
        Object.entries(UNIT) as [Granularity, string][], (v) => answer.granularity === v,
        (granularity) => void session.setScreen(screen, { granularity })),
      suggestion && h('p', { className: 'suggestion' },
        h('span', {}, `Suggested: ${screenAnswerText(suggestion.answer)}`, h('em', {}, ` from ${suggestion.from}`)),
        button('Confirm', () => void session.confirm([screen]), { 'data-key': `${end} confirm` })),
      noteShown && h('div', { className: 'question' },
        h('label', { className: 'label', htmlFor: noteId }, `${TITLE[end]} note`),
        h('input', { id: noteId, value: answer.note, autocomplete: 'off', 'data-key': `${end} note`,
          oninput: (event: Event) => session.typeScreenNote(screen, (event.target as HTMLInputElement).value) })));
  };

  const pathsPart = (): HTMLElement => {
    const t = graph.transitions[selected];
    const relation = h('span', { className: 'relation' }, relationOf(t));
    const canOpen = resolveUrl(session.site, t.origin) !== null;
    const replay = (what: string, run: () => void, keys = '') => button('Replay', run, { disabled: !canOpen, 'aria-label': `Replay ${what}`,
      'data-key': `replay ${what}`, title: canOpen ? `Watch the app do these steps${keys}` : 'First set an example page for the source' });
    const line = (k: number, ...content: (Node | string)[]) => h('li', {},
      h('span', { className: 'label' }, t.paths.length > 1 ? `Path ${k + 1}` : 'Path'), h('span', { className: 'path' }, ...content),
      replay(`path ${k + 1}`, () => actions.replay(k), k ? '' : ' (Ctrl+P)'));
    const yours = session.transition(selected).correctedPath;
    return h('ul', { className: 'paths', 'aria-label': 'Paths' }, ...(t.paths.length
      ? t.paths.map((path, k) => line(k, relation.cloneNode(true),
        ` ${pathText(path)}`))
      : [line(0, h('span', { className: 'muted' }, 'No path recorded. '), relation,
        t.label ? ` "${t.label}"` : h('span', { className: 'muted' }, ' without a label'))]),
    yours.length > 0 && h('li', { className: 'your-path' },
      h('span', { className: 'label' }, 'Your path'), h('span', { className: 'path' }, stepsText(yours)),
      replay('your path', actions.replayYours),
      h('span', { className: 'choices' },
        button('Edit names', actions.editNames, { 'data-key': 'path names' }),
        button('Record again', actions.recordAgain, { 'data-key': 'path again' }),
        button('Delete', actions.deletePath, { 'data-key': 'path delete', 'aria-label': 'Delete your path' }))));
  };

  const actionsPart = (): HTMLElement => {
    const asked = actionsAsked(graph, selected);
    const answer = session.transition(selected);
    const keys = KEYS.actions;
    return h('section', { className: 'actions', 'aria-label': 'Actions' },
      pathsPart(),
      choices<Ync>('Action(s) correct?', 'actions',
        [['yes', YNC.yes, keys[0]], ['no', YNC.no, keys[1]], ['cannot_verify', YNC.cannot_verify, keys[2]]],
        (v) => asked && answer.actions === v, answerActions, { disabled: !asked }),
      !asked && h('p', { className: 'muted hint' }, 'Asked only when both screens exist.'),
      asked && answer.actions === 'no' && choices<Reason>('Why?', 'reason', Object.entries(REASON) as [Reason, string][],
        (v) => answer.reasons.includes(v),
        (v) => void session.setTransition(selected, { reasons: answer.reasons.includes(v)
          ? answer.reasons.filter((r) => r !== v) : [...answer.reasons, v] })),
      h('div', { className: 'question' },
        h('label', { className: 'label', htmlFor: 'note' }, 'Note'),
        h('input', { id: 'note', value: answer.note, autocomplete: 'off', 'data-key': 'note',
          placeholder: asked && answer.actions === 'no' ? 'What is wrong, or a better label' : '',
          oninput: (event: Event) => session.typeTransitionNote(selected, (event.target as HTMLInputElement).value) })));
  };

  const render = (): void => {
    if (selected < 0) return;
    const focused = element.contains(document.activeElement) ? document.activeElement as HTMLElement : null;
    const caret = focused instanceof HTMLInputElement ? focused.selectionStart : null;
    const key = focused?.dataset.key;
    exampleParts = [];
    element.replaceChildren(
      h('h2', { className: 'hidden-text' }, `Transition ${order.indexOf(selected) + 1} of ${order.length}`),
      screenPart('source'), screenPart('destination'), actionsPart());
    const again = key ? element.querySelector<HTMLElement>(`[data-key="${key}"]`) : null;
    again?.focus();
    if (again instanceof HTMLInputElement) again.setSelectionRange(caret, caret);
  };

  return {
    element,
    render,
    select(i: number): void {
      selected = i;
      render();
      element.scrollTop = 0;
    },
    answerExists,
    answerActions,
    /** Only the example lines depend on the page; the rest stays, so that typing is not interrupted. */
    pageChanged(state: BrowserState): void {
      page = state;
      for (const { screen, part } of exampleParts) example(screen, part);
    },
    /** Draws attention to why a screen cannot be opened. */
    needsExample(screen: string): void {
      for (const e of exampleParts) if (e.screen === screen) e.part.classList.add('needed');
    },
  };
}
