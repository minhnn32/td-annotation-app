import { button, h } from '../dom';

/** Asks before something that cannot be undone. */
export function confirmDialog(title: string, text: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    let agreed = false;
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(agreed); } },
      h('h2', {}, title),
      h('p', {}, text),
      h('div', { className: 'buttons' },
        button('Cancel', () => dialog.close(), { autofocus: true }),
        button(action, () => { agreed = true; dialog.close(); }, { className: 'primary' })));
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Says what would be lost by closing the app. Closed with Escape, the app stays open. */
export function notSavedDialog(lost: { what: string; reason: string }[]): Promise<'again' | 'close' | null> {
  return new Promise((resolve) => {
    let choice: 'again' | 'close' | null = null;
    const choose = (value: 'again' | 'close') => () => { choice = value; dialog.close(); };
    const dialog = h('dialog', { onclose: () => { dialog.remove(); resolve(choice); } },
      h('h2', {}, 'These answers could not be saved'),
      h('ul', { className: 'lost' }, ...lost.map(({ what, reason }) =>
        h('li', {}, h('strong', {}, what), h('br'), h('span', { className: 'muted' }, reason)))),
      h('p', {}, 'If you close the app now, they are lost.'),
      h('div', { className: 'buttons' }, button('Close anyway', choose('close')),
        button('Try again', choose('again'), { className: 'primary', autofocus: true })));
    document.body.append(dialog);
    dialog.showModal();
  });
}
