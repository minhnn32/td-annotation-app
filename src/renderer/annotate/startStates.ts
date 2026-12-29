import { button, h } from '../dom';
import { stepsText } from './words';
import type { Session } from './session';

export interface StartStateActions { run(name: string): void; record(): void; remove(name: string): void }

/**
 * The button next to "Log in" and its list. The list is a line of its own above the website, because nothing of the app
 * can be drawn over the website.
 */
export function startStates(session: Session, actions: StartStateActions) {
  const list = h('ul', { 'aria-label': 'Saved starting states' });
  const hint = h('p', { className: 'muted' });
  const toggle = button('Starting states ▾', () => show(panel.hidden === true),
    { 'aria-expanded': 'false', title: 'Prepare the website with one click, for example with two items in the cart' });
  const then = (action: () => void) => () => { show(false); action(); };
  const panel = h('section', { className: 'start-states', 'aria-label': 'Starting states', hidden: true,
    onkeydown: (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      show(false);
      toggle.focus();
    } }, list, hint, button('● Record new', then(actions.record), { className: 'record' }));

  function render(): void {
    const states = session.site.startStates;
    hint.textContent = states.length ? 'Each one adds to what is there: to start from nothing, press Reset first.'
      : 'None yet. Record once how to prepare the website, for example two items in the cart, and run it with one click.';
    list.hidden = !states.length;
    list.replaceChildren(...states.map(({ name, steps }) => h('li', {},
      button(`▶ ${name}`, then(() => actions.run(name)), { 'aria-label': `Run ${name}`, title: stepsText(steps) }),
      button('✕', () => actions.remove(name), { 'aria-label': `Delete ${name}`, title: 'Delete', className: 'remove' }))));
  }
  function show(on: boolean): void {
    panel.hidden = !on;
    toggle.setAttribute('aria-expanded', String(on));
    if (!on) return;
    render();
    panel.querySelector('button')?.focus();
  }

  return { toggle, panel, render };
}
