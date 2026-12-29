import type { AppState, GraphPatch, GraphSummary } from '../../shared/api';
import type { GraphStatus, Site } from '../../core/types';
import { attempt, button, h, plural, show } from '../dom';
import { inListOrder } from '../graphOrder';
import { editSiteDialog } from './editSite';

type Filter = 'all' | GraphStatus | 'removed';
const STATUS: Record<GraphStatus, string> = { todo: 'to do', in_progress: 'in progress', done: 'done', skipped: 'skipped' };
const FILTERS: [Filter, string][] = [['all', 'all'], ...Object.entries(STATUS) as [Filter, string][], ['removed', 'removed']];

// kept while the app runs, so that coming back from a graph does not reset the list
const view = { filter: 'all' as Filter, search: '', collapsed: new Set<string>() };

export interface GraphsActions {
  importFolder(): void;
  importFiles(): void;
  open(fingerprint: string): void;
  combine(): void;
}

export function graphsPage(initial: AppState, actions: GraphsActions): void {
  let state = initial;
  const selected = new Set<string>();
  const list = h('div', { className: 'graph-list' });
  const nameText = h('span');
  const counts = h('span');
  const summary = h('p', { className: 'muted summary' }, nameText, button('Change name', () => nameDialog()), counts);
  const selectionBar = h('div', { className: 'selection-bar' });

  const saved = h('p', { className: 'saved', role: 'status' });
  const exportAll = button('Export results', () => exportGraphs(null));
  const exportGraphs = (fingerprints: string[] | null) => void attempt(async () => {
    saved.replaceChildren();
    const done = await window.api.results.export(fingerprints);
    if (!done) return;
    saved.replaceChildren(h('span', {}, `Saved ${plural(done.graphs, 'graph')} to ${done.path}`));
    if (done.skipped.length) {
      saved.append(h('span', { className: 'problem' },
        `Not in the file: ${done.skipped.map(({ name, reason }) => `"${name}" (${reason})`).join(', ')}.`));
    }
  });

  const siteOf = (g: GraphSummary): Site | undefined => state.sites.find((s) => s.id === g.siteId);

  const shown = (): GraphSummary[] => {
    const needle = view.search.trim().toLowerCase();
    return state.graphs.filter((g) => {
      if (view.filter === 'removed' ? !g.hidden : g.hidden) return false;
      if (view.filter !== 'all' && view.filter !== 'removed' && g.status !== view.filter) return false;
      const site = siteOf(g);
      return [g.name, site?.name, site?.baseUrl].some((text) => text?.toLowerCase().includes(needle));
    });
  };

  let changing = false;
  const reload = async () => {
    state = await window.api.getState();
    render();
  };

  const change = (patch: (g: GraphSummary) => GraphPatch) => attempt(async () => {
    const chosen = state.graphs.filter((g) => selected.has(g.fingerprint));
    changing = true;
    renderSelection();
    const status = h('p', { id: 'busy', role: 'status' });
    document.getElementById('banner')!.append(status);
    try {
      for (const [i, g] of chosen.entries()) {
        status.textContent = `Changing graph ${i + 1} of ${chosen.length}…`;
        await window.api.updateGraph(g.fingerprint, patch(g));
      }
      selected.clear();
    } finally {
      status.remove();
      changing = false;
      await reload();
    }
  });

  const nameDialog = (): void => {
    const input = h('input', { id: 'name', required: true, maxLength: 100, autocomplete: 'off', value: state.annotator });
    const dialog = h('dialog', { onclose: () => dialog.remove() },
      h('form', {
        onsubmit: (event: Event) => {
          event.preventDefault();
          if (!input.value.trim()) return input.focus();
          dialog.close();
          void attempt(async () => {
            await window.api.setAnnotator(input.value);
            await reload();
          });
        },
      },
        h('h2', {}, 'Change name'),
        h('label', { htmlFor: 'name' }, 'Your name'),
        input,
        h('p', { className: 'muted' }, 'Results files you export from now on carry this name.'),
        h('div', { className: 'buttons' },
          button('Cancel', () => dialog.close()),
          h('button', { type: 'submit', className: 'primary' }, 'Save'))));
    document.body.append(dialog);
    dialog.showModal();
  };

  const skipDialog = (): void => {
    const reason = h('input', { id: 'reason', maxLength: 200, autocomplete: 'off' });
    const dialog = h('dialog', { onclose: () => dialog.remove() },
      h('form', {
        onsubmit: (event: Event) => {
          event.preventDefault();
          dialog.close();
          void change(() => ({ status: 'skipped', skipReason: reason.value.trim() }));
        },
      },
        h('h2', {}, `Skip ${plural(selected.size, 'graph')} for now`),
        h('label', { htmlFor: 'reason' }, 'Reason (optional)'),
        reason,
        h('p', { className: 'muted' }, 'For example: too long, or the website is down.'),
        h('div', { className: 'buttons' },
          button('Cancel', () => dialog.close()),
          h('button', { type: 'submit', className: 'primary' }, 'Skip'))));
    document.body.append(dialog);
    dialog.showModal();
  };

  const row = (g: GraphSummary): HTMLLIElement => h('li', {},
    h('input', {
      type: 'checkbox', checked: selected.has(g.fingerprint), 'aria-label': `Select ${g.name}`, 'data-key': g.fingerprint,
      onchange: (event: Event) => {
        if ((event.target as HTMLInputElement).checked) selected.add(g.fingerprint);
        else selected.delete(g.fingerprint);
        renderSelection();
      },
    }),
    h('span', { className: 'graph-name', title: g.name }, g.name),
    h('span', { className: 'count' }, plural(g.total, 'transition')),
    h('progress', { max: g.total, value: g.done, 'aria-label': `${g.name}: ${g.done} of ${g.total} answered` }),
    h('span', { className: 'count' }, `${g.done}/${g.total}`),
    h('span', { className: `status ${g.status}` },
      g.hidden ? 'removed' : STATUS[g.status] + (g.status === 'skipped' && g.skipReason ? `: ${g.skipReason}` : '')),
    g.hidden ? h('span') : button('Open', () => actions.open(g.fingerprint), { 'aria-label': `Open ${g.name}` }));

  const group = (siteId: string, graphs: GraphSummary[]): HTMLDetailsElement => {
    const site = state.sites.find((s) => s.id === siteId);
    const details: HTMLDetailsElement = h('details', {
      open: !view.collapsed.has(siteId),
      ontoggle: () => { if (details.open) view.collapsed.delete(siteId); else view.collapsed.add(siteId); },
    },
      h('summary', {},
        h('strong', {}, site?.name ?? 'Unknown website'),
        h('span', { className: 'muted' }, site?.baseUrl ?? 'its address is missing from the saved data'),
        site && button('Edit', () => editSiteDialog(site, () => attempt(reload)),
          { 'aria-label': `Edit website ${site.name}`, 'data-key': `site-${site.id}` })),
      h('ul', {}, ...graphs.map(row)));
    return details;
  };

  const renderSelection = (): void => {
    const visible = shown();
    const all = h('input', {
      type: 'checkbox', id: 'select-all', disabled: !visible.length, 'data-key': 'all',
      checked: visible.length > 0 && selected.size === visible.length,
      indeterminate: selected.size > 0 && selected.size < visible.length,
      onchange: () => {
        const every = selected.size < visible.length;
        selected.clear();
        if (every) for (const g of visible) selected.add(g.fingerprint);
        renderList();
      },
    });
    const act = (text: string, run: () => void) => button(text, run, { disabled: changing || !selected.size });
    selectionBar.replaceChildren(
      all,
      h('label', { htmlFor: 'select-all' }, selected.size ? `${selected.size} selected:` : 'select several:'),
      act('Export results', () => exportGraphs([...selected])),
      ...(view.filter === 'removed'
        ? [act('Restore', () => void change(() => ({ hidden: false })))]
        : [act('Mark done', () => void change(() => ({ status: 'done' }))),
          act('Set to do', () => void change((g) => ({ status: g.started ? 'in_progress' : 'todo', skipReason: '' }))),
          act('Skip for now', skipDialog),
          act('Remove from my list', () => void change(() => ({ hidden: true })))]));
  };

  const renderList = (): void => {
    const visible = shown();
    // never act on a graph that cannot be seen
    for (const fingerprint of selected) if (!visible.some((g) => g.fingerprint === fingerprint)) selected.delete(fingerprint);
    const focused = (document.activeElement as HTMLElement | null)?.dataset.key;
    const groups = new Map<string, GraphSummary[]>();
    for (const g of inListOrder(visible, state.sites)) groups.set(g.siteId, [...groups.get(g.siteId) ?? [], g]);
    const empty = !state.graphs.length
      ? 'You have no graphs yet. Use "Import folder" or "Import files" to add the diagrams you were given.'
      : 'No graphs to show here. Change "Show" or clear the search box.';
    list.replaceChildren(...(visible.length
      ? [...groups].map(([siteId, graphs]) => group(siteId, graphs))
      : [h('p', { className: 'empty' }, empty)]));
    renderSelection();
    if (focused) document.querySelector<HTMLElement>(`[data-key="${focused}"]`)?.focus();
  };

  const render = (): void => {
    const mine = state.graphs.filter((g) => !g.hidden);
    const todo = mine.filter((g) => g.status === 'todo' || g.status === 'in_progress').length;
    nameText.textContent = state.annotator;
    counts.textContent = `· ${plural(mine.length, 'graph')} · ${todo} to do`;
    const all = mine.filter((g) => g.status !== 'skipped').length;
    exportAll.disabled = !all;
    exportAll.title = `Save one file with your answers for ${plural(all, 'graph')}: all except removed and skipped ones`;
    renderList();
  };

  const filter = h('select', {
    id: 'filter',
    onchange: () => { view.filter = filter.value as Filter; selected.clear(); renderList(); },
  }, ...FILTERS.map(([value, text]) => h('option', { value }, text)));
  filter.value = view.filter;

  show(
    h('header', {},
      h('div', {}, h('h1', { tabIndex: -1 }, 'My graphs'), summary),
      h('div', { className: 'toolbar' },
        button('Import folder', actions.importFolder, { className: 'primary' }),
        button('Import files', actions.importFiles),
        exportAll,
        button('Combine results', actions.combine, { title: 'Scores and agreement from several people\'s results files' }),
        h('label', { htmlFor: 'filter' }, 'Show'),
        filter,
        h('input', {
          type: 'search', value: view.search, placeholder: 'Search graphs or websites', 'aria-label': 'Search',
          oninput: (event: Event) => { view.search = (event.target as HTMLInputElement).value; renderList(); },
        }))),
    list,
    selectionBar,
    saved);
  render();
}
