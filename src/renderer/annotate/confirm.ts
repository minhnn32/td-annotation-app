import { button, h } from '../dom';

type Choice<T> = [value: T, text: string, props?: Record<string, unknown>];

/** Shows a question; null when it was closed without a choice. */
function ask<T>(title: string, content: Node[], choices: Choice<T>[]): Promise<T | null> {
  return new Promise((resolve) => {
    let chosen: T | null = null;
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(chosen); } },
      h('h2', {}, title), ...content,
      h('div', { className: 'buttons' }, ...choices.map(([value, text, props]) =>
        button(text, () => { chosen = value; dialog.close(); }, props))));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Asks before something that cannot be undone. */
export async function confirmDialog(title: string, text: string, action: string): Promise<boolean> {
  return await ask(title, [h('p', {}, text)],
    [[false, 'Cancel', { autofocus: true }], [true, action, { className: 'primary' }]]) === true;
}

/** Says what would be lost by closing the app. Closed with Escape, the app stays open. */
export function notSavedDialog(lost: { what: string; reason: string }[]): Promise<'again' | 'close' | null> {
  return ask('These answers could not be saved', [
    h('ul', { className: 'lost' }, ...lost.map(({ what, reason }) =>
      h('li', {}, h('strong', {}, what), h('br'), h('span', { className: 'muted' }, reason)))),
    h('p', {}, 'If you close the app now, they are lost.'),
  ], [['close', 'Close anyway'], ['again', 'Try again', { className: 'primary', autofocus: true }]]);
}

/** Asks what to do with a path that is not saved; `problem` is why it cannot be saved yet. */
export function unsavedPathDialog(text: string, stay: string, problem: string): Promise<'save' | 'discard' | null> {
  return ask<'save' | 'discard' | null>('Your path is not saved', [h('p', {}, text),
    ...(problem ? [h('p', { id: 'cannot-save', className: 'problem' }, `It cannot be saved yet: ${problem}.`)] : [])], [
    ['discard', 'Discard'],
    [null, stay, { autofocus: problem !== '' }],
    ['save', 'Save', { className: 'primary', autofocus: problem === '', disabled: problem !== '', 'aria-describedby': 'cannot-save' }],
  ]);
}
