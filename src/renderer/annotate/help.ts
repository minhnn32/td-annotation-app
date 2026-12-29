import { SHORTCUTS } from '../../shared/shortcuts';
import { button, h } from '../dom';
import rubric from '../rubric.md';
import { markdown } from './markdown';

/** Takes the place of the left column, so that the website stays visible. */
export function helpPanel(close: () => void): HTMLElement {
  return h('section', { className: 'help', 'aria-label': 'Help',
    onkeydown: (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.isComposing) close(); } },
    h('header', {}, h('h2', { tabIndex: -1 }, 'Help'), button('Close help', close)),
    h('div', { className: 'help-text', tabIndex: 0 },
      h('h3', {}, 'Shortcuts'),
      h('p', { className: 'muted' }, 'They also work while you are using the website.'),
      h('table', { className: 'shortcuts' }, h('tbody', {}, ...SHORTCUTS.map(({ keys, text }) =>
        h('tr', {}, h('td', {}, h('kbd', {}, keys)), h('td', {}, text))))),
      h('p', { className: 'in-this-app' }, 'In this app screens are checked together with transitions: there is no '
        + 'separate Screens tab, and an answer about a screen counts for every transition that uses it.'),
      ...markdown(rubric)));
}
