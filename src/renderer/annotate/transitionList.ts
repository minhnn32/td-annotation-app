import { displayOrder, verdict } from '../../core/answers';
import type { Graph } from '../../core/types';
import { h } from '../dom';
import { pathText, relationOf, VERDICT } from './words';

export interface TransitionList { element: HTMLElement; select(i: number): void; update(): void }

/** All transitions grouped by source, each with a mark for its result. */
export function transitionList(graph: Graph, onSelect: (i: number) => void): TransitionList {
  const order = displayOrder(graph);
  const rows = new Map<number, { button: HTMLButtonElement; mark: HTMLElement }>();
  const groups = new Map<string, HTMLElement>();

  for (const i of order) {
    const t = graph.transitions[i];
    const how = t.paths.length ? t.paths.map(pathText).join('  or  ') : t.label || relationOf(t);
    const mark = h('span', {});
    const button = h('button', { type: 'button', title: `${t.origin} → ${t.destination}\n${how}`,
      onclick: () => onSelect(i) },
      mark, h('span', { className: 'to' }, `→ ${t.destination}`), h('span', { className: 'how' }, how));
    rows.set(i, { button, mark });
    if (!groups.has(t.origin)) groups.set(t.origin, h('ul', {}));
    groups.get(t.origin)!.append(h('li', {}, button));
  }

  const element = h('nav', { className: 'transitions', 'aria-label': 'Transitions',
    onkeydown: (event: KeyboardEvent) => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
      if (!step || event.ctrlKey || event.altKey || event.metaKey) return;
      event.preventDefault();
      const next = order[order.findIndex((i) => rows.get(i)!.button === document.activeElement) + step];
      if (next === undefined) return;
      rows.get(next)!.button.focus();
      onSelect(next);
    } },
    ...[...groups].map(([origin, list]) => h('section', {}, h('h3', { title: origin }, origin), list)));

  const update = (): void => {
    for (const [i, { mark }] of rows) {
      const result = verdict(graph, i) ?? 'open';
      mark.className = `mark ${result}`;
      mark.replaceChildren(h('span', { 'aria-hidden': 'true' }, VERDICT[result].mark),
        h('span', { className: 'hidden-text' }, VERDICT[result].text));
    }
  };
  update();

  return {
    element,
    update,
    select(selected) {
      for (const [i, { button }] of rows) {
        if (i === selected) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
      }
      rows.get(selected)?.button.scrollIntoView({ block: 'nearest' });
    },
  };
}
