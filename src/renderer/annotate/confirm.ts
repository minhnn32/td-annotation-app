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
