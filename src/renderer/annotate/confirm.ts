import { button, h } from '../dom';

type Choice<T> = [value: T, text: string, props?: Record<string, unknown>];

/**
 * Shows a question; the answer is null when it was closed without a choice. `answered` is called in the event of the
 * choice itself: the "close" event of a dialog comes later, and the app may be closed in between.
 */
function ask<T>(title: string, content: Node[], choices: Choice<T>[], answered: (choice: T | null) => void): void {
  let settled = false;
  const settle = (choice: T | null): void => {
    if (settled) return;
    settled = true;
    dialog.close();
    dialog.remove();
    answered(choice);
  };
  const dialog = h('dialog', { oncancel: () => settle(null), onclose: () => settle(null) },
    h('h2', {}, title), ...content,
    h('div', { className: 'buttons' }, ...choices.map(([value, text, props]) => button(text, () => settle(value), props))));
  document.body.append(dialog);
  dialog.showModal();
}

/** Asks before something that cannot be undone. */
export function confirmDialog(title: string, text: string, action: string): Promise<boolean> {
  return new Promise((resolve) => ask(title, [h('p', {}, text)],
    [[false, 'Cancel', { autofocus: true }], [true, action, { className: 'primary' }]], (agreed) => resolve(agreed === true)));
}

/** Says what would be lost by closing the app. Closed with Escape, the app stays open. */
export function notSavedDialog(lost: { what: string; reason: string }[]): Promise<'again' | 'close' | null> {
  return new Promise((resolve) => ask<'again' | 'close'>('These answers could not be saved', [
    h('ul', { className: 'lost' }, ...lost.map(({ what, reason }) =>
      h('li', {}, h('strong', {}, what), h('br'), h('span', { className: 'muted' }, reason)))),
    h('p', {}, 'If you close the app now, they are lost.'),
  ], [['close', 'Close anyway'], ['again', 'Try again', { className: 'primary', autofocus: true }]], resolve));
}

/** Asks what to do with a path or a starting state that is not saved; `problem` is why it cannot be saved yet. */
export function unsavedPathDialog(title: string, text: string, stay: string, problem: string,
  answered: (choice: 'save' | 'discard' | null) => void): void {
  ask<'save' | 'discard' | null>(title, [h('p', {}, text),
    ...(problem ? [h('p', { id: 'cannot-save', className: 'problem' }, `It cannot be saved yet: ${problem}.`)] : [])], [
    ['discard', 'Discard'],
    [null, stay, { autofocus: problem !== '' }],
    ['save', 'Save', { className: 'primary', autofocus: problem === '', disabled: problem !== '', 'aria-describedby': 'cannot-save' }],
  ], answered);
}
