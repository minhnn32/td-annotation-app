import type { AppState, ImportOutcome, Preview, PreviewRow } from '../../shared/api';
import { ADDRESS_NEEDED, normaliseAddress, rowProblem } from '../../core/importRules';
import { attempt, button, h, plural, show } from '../dom';

/** What the annotator can change in one row, and the elements that show it. */
interface Line {
  row: PreviewRow;
  wanted: boolean;
  problem: string | null;
  /** The address was typed into this row, so it stays when the row's website changes. */
  typed: boolean;
  box: HTMLInputElement;
  inputs?: { name: HTMLInputElement; siteName: HTMLInputElement; baseUrl: HTMLInputElement };
  result: HTMLElement;
}

const isNew = (row: PreviewRow) => row.result === 'new' || row.result === 'name_clash';

export function importPreviewPage(preview: Preview, state: AppState, back: () => void): void {
  const submit = h('button', { type: 'submit', className: 'primary' });
  const lines: Line[] = preview.rows.map((row): Line => {
    const usable = isNew(row) || row.result === 'restore_hidden';
    const box = h('input', { type: 'checkbox', disabled: !usable, 'aria-label': `Import ${row.relPath}` });
    const line: Line = { row, wanted: usable && row.selected, problem: null, typed: false, box, result: h('td', { className: 'result' }) };
    box.onchange = () => { line.wanted = box.checked; check(); };
    return line;
  });

  let importing = false;

  /** Updates tick boxes and messages; the inputs stay, so that typing is not interrupted. */
  const check = (): void => {
    const taken = new Set(state.graphs.map((g) => g.name));
    // address -> name of the website it is, or will become on import
    const websites = new Map(state.sites.map((s) => [s.baseUrl, s.name]));
    let count = 0;
    for (const line of lines) {
      const { inputs, row, box, result } = line;
      line.problem = inputs
        ? rowProblem({ name: inputs.name.value, siteName: inputs.siteName.value, baseUrl: inputs.baseUrl.value }, taken)
        : null;
      const usable = row.result === 'restore_hidden' || (isNew(row) && !line.problem);
      box.disabled = !usable;
      box.checked = usable && line.wanted;
      const address = inputs && !line.problem ? normaliseAddress(inputs.baseUrl.value)! : null;
      const owner = address ? websites.get(address) : undefined;
      const elsewhere = owner !== undefined && owner !== inputs!.siteName.value.trim();
      if (box.checked) {
        count++;
        if (inputs) taken.add(inputs.name.value.trim());
        if (address && owner === undefined) websites.set(address, inputs!.siteName.value.trim());
      }
      const hint = row.result === 'name_clash' && !line.problem && !box.checked ? ' Tick the box to import it.' : '';
      const clash = row.result === 'name_clash' ? `${row.message}.` : '';
      const message = line.problem ? `${clash} ${line.problem}`.trim() : (clash || row.message) + hint;
      result.textContent = elsewhere
        ? `${message.replace(/\.?$/, '.')} This address belongs to "${owner}"; the graph will be added there.`
        : message;
      if (inputs) for (const input of Object.values(inputs)) input.title = input.value;
      const error = line.problem ? line.problem !== ADDRESS_NEEDED : row.result === 'invalid';
      result.classList.toggle('problem', error);
      result.classList.toggle('warning', elsewhere);
    }
    submit.textContent = importing ? 'Importing…' : `Import ${plural(count, 'graph')}`;
    submit.disabled = importing || count === 0;
  };

  /** A website's address is typed once: it goes to the other rows of the same website. */
  const shareAddress = (from: Line): void => {
    const mine = from.inputs!;
    from.typed = mine.baseUrl.value !== '';
    for (const line of lines) {
      if (line === from || line.inputs?.siteName.value !== mine.siteName.value) continue;
      line.inputs.baseUrl.value = mine.baseUrl.value;
      line.typed = false;
    }
  };

  /** A row moved to another website takes that website's address, unless the address was typed into it. */
  const moveToWebsite = (moved: Line): void => {
    if (moved.typed) return;
    const name = moved.inputs!.siteName.value.trim();
    const other = lines.find((l) => l !== moved && l.inputs?.siteName.value.trim() === name && l.inputs.baseUrl.value);
    moved.inputs!.baseUrl.value = state.sites.find((s) => s.name === name)?.baseUrl ?? other?.inputs!.baseUrl.value ?? '';
  };

  const tableRows = lines.map((line) => {
    const { row } = line;
    const cell = (field: 'name' | 'siteName' | 'baseUrl', label: string, placeholder = '') => {
      if (!isNew(row)) return h('td', { title: row[field] }, row[field] || '-');
      const input = h('input', { value: row[field], placeholder, 'aria-label': label, autocomplete: 'off',
        spellcheck: false });
      if (field === 'siteName') {
        // applied when the field is left: a half-typed name may be another website's
        input.onchange = () => { moveToWebsite(line); check(); };
      } else {
        input.oninput = () => {
          if (field === 'baseUrl') shareAddress(line);
          check();
        };
      }
      return h('td', {}, input);
    };
    const name = cell('name', 'Name');
    const siteName = cell('siteName', 'Website');
    const baseUrl = cell('baseUrl', 'Address', 'http://…');
    if (isNew(row)) {
      const input = (td: HTMLElement) => td.firstChild as HTMLInputElement;
      line.inputs = { name: input(name), siteName: input(siteName), baseUrl: input(baseUrl) };
    }
    return h('tr', {},
      h('td', {}, line.box),
      h('td', { className: 'file' }, row.relPath),
      name, siteName, baseUrl,
      h('td', { className: 'count' }, row.result === 'invalid' ? '-' : String(row.count)),
      line.result);
  });

  const cancel = button('Cancel', back);
  const tableBox = h('div', { className: 'table-box' });

  const busy = (on: boolean): void => {
    importing = on;
    cancel.disabled = on;
    tableBox.inert = on;
    check();
  };

  const importTicked = () => attempt(async () => {
    if (importing) return;
    const ticked = lines.filter((l) => l.box.checked);
    busy(true);
    try {
      const outcomes = await window.api.importRows(ticked.map(({ row, inputs }) => ({
        fingerprint: row.fingerprint,
        name: inputs?.name.value ?? row.name,
        siteName: inputs?.siteName.value ?? row.siteName,
        baseUrl: inputs?.baseUrl.value ?? row.baseUrl,
      })));
      summaryPage(lines, new Map(ticked.map((line, i) => [line, outcomes[i]])), back);
    } finally {
      busy(false);
    }
  });

  const notes = [
    preview.ignored > 0 && `${plural(preview.ignored, 'other file')} ignored`,
    preview.unreadableFolders.length > 0 && `Folders that could not be read: ${preview.unreadableFolders.join(', ')}`,
  ].filter((n) => typeof n === 'string');

  tableBox.append(h('table', {},
    h('thead', {}, h('tr', {}, ...['', 'File', 'Name', 'Website', 'Address', 'Transitions', 'Result']
      .map((title) => h('th', {}, title || h('span', { className: 'hidden-text' }, 'Import'))))),
    h('tbody', {}, ...tableRows)));

  /** Enter would press Import; in a field it goes to the next field instead. */
  const nextOnEnter = (event: KeyboardEvent): void => {
    // this Enter only confirms Japanese input
    if (event.isComposing) return;
    if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    const fields = [...tableBox.querySelectorAll<HTMLInputElement>('input:not([type=checkbox])')];
    const at = fields.indexOf(event.target);
    if (at >= 0) fields[at + 1]?.focus();
  };

  show(
    h('header', {}, h('div', {},
      h('h1', { tabIndex: -1 }, 'Import'),
      h('p', { className: 'muted' }, preview.rows.length
        ? 'Nothing is saved yet. Check each row, type the address of each website, then import the ticked rows.'
        : 'No diagram files (.json) were found. Go back and choose another folder or other files.'))),
    h('form', {
      className: 'preview',
      onkeydown: nextOnEnter,
      onsubmit: (event: Event) => { event.preventDefault(); void importTicked(); },
    },
      lines.some((l) => l.inputs) && h('p', { className: 'muted' },
        `"${ADDRESS_NEEDED}": type the website's address, for example http://localhost:3000`),
      tableBox,
      ...notes.map((note) => h('p', { className: 'muted' }, note)),
      h('div', { className: 'buttons' }, cancel, submit)));
  check();
}

function summaryPage(lines: Line[], outcomes: Map<Line, ImportOutcome>, back: () => void): void {
  const imported = [...outcomes.values()].filter((o) => o.ok).length;
  show(
    h('header', {}, h('div', {},
      h('h1', { tabIndex: -1 }, 'Import finished'),
      h('p', {}, `${plural(imported, 'graph')} added to your list, ${plural(lines.length - imported, 'file')} left out.`))),
    h('ul', { className: 'outcomes' }, ...lines.map((line) => {
      const outcome = outcomes.get(line);
      const why = line.box.disabled ? line.result.textContent : 'you did not tick it';
      const message = outcome?.message ?? `not imported: ${why}`;
      return h('li', { className: outcome?.ok ? '' : 'muted' }, h('strong', {}, line.row.relPath), ` ${message}`);
    })),
    h('div', { className: 'buttons' }, button('Go to My graphs', back, { className: 'primary', autofocus: true })));
}
