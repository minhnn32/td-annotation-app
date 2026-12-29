import { attempt, h, show } from '../dom';

export function welcomePage(done: () => Promise<void>): void {
  const input = h('input', { id: 'name', required: true, maxLength: 100, autofocus: true, autocomplete: 'off' });
  const form = h('form', {
    className: 'welcome',
    onsubmit: (event: Event) => {
      event.preventDefault();
      if (!input.value.trim()) return input.focus();
      void attempt(async () => {
        await window.api.setAnnotator(input.value);
        await done();
      });
    },
  },
    h('h1', {}, 'Welcome'),
    h('p', {}, 'Your name is saved with your answers, so that results from several people can be told apart.'),
    h('label', { htmlFor: 'name' }, 'Your name'),
    input,
    h('button', { type: 'submit', className: 'primary' }, 'Start'));
  show(form);
}
