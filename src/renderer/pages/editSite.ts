import type { Site } from '../../core/types';
import { button, h, reasonOf } from '../dom';

/** Changes a website's name and address. The main process checks both; a refusal is shown in the dialog. */
export function editSiteDialog(site: Site, saved: () => Promise<void>): void {
  const name = h('input', { id: 'site-name', value: site.name, maxLength: 100, autocomplete: 'off' });
  const address = h('input', { id: 'site-address', value: site.baseUrl, autocomplete: 'off', spellcheck: false });
  const problem = h('p', { className: 'problem', role: 'alert' });
  const save = h('button', { type: 'submit', className: 'primary' }, 'Save');

  const submit = async (): Promise<void> => {
    save.disabled = true;
    problem.textContent = '';
    try {
      await window.api.updateSite({ ...site, name: name.value, baseUrl: address.value });
    } catch (e) {
      problem.textContent = reasonOf(e);
      save.disabled = false;
      return;
    }
    dialog.close();
    await saved();
  };

  const dialog = h('dialog', { onclose: () => dialog.remove() },
    h('form', { onsubmit: (event: Event) => { event.preventDefault(); void submit(); } },
      h('h2', {}, `Edit website ${site.name}`),
      h('label', { htmlFor: 'site-name' }, 'Website name'),
      name,
      h('label', { htmlFor: 'site-address' }, 'Address'),
      address,
      problem,
      h('div', { className: 'buttons' }, button('Cancel', () => dialog.close()), save)));
  document.body.append(dialog);
  dialog.showModal();
}
