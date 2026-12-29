import type { ImportOutcome, Preview, PreviewRow } from '../../shared/api';
import { rowProblem } from '../../core/importRules';
import { attempt, button, h, plural, show } from '../dom';

/** What the annotator can change in one row, and the elements that show it. */
interface Line {
  row: PreviewRow;
  wanted: boolean;
  problem: string | null;
  box: HTMLInputElement;
  inputs?: { name: HTMLInputElement; siteName: HTMLInputElement; baseUrl: HTMLInputElement };
  result: HTMLElement;
}

const isNew = (row: PreviewRow) => row.result === 'new' || row.result === 'name_clash';

export function importPreviewPage(preview: Preview, takenNames: string[], back: () => void): void {
  const submit = h('button', { type: 'submit', className: 'primary' });
  const lines: Line[] = preview.rows.map((row): Line => {
    const usable = isNew(row) || row.result === 'restore_hidden';
    const box = h('input', { type: 'checkbox', disabled: !usable, 'aria-label': `Import ${row.relPath}` });
    const line: Line = { row, wanted: usable && row.selected, problem: null, box, result: h('td', { className: 'result' }) };
    box.onchange = () => { line.wanted = box.checked; check(); };
    return line;
  });

  /** Updates tick boxes and messages; the inputs stay, so that typing is not interrupted. */
  const check = (): void => {
    const taken = new Set(takenNames);
    let count = 0;
    for (const line of lines) {
      const { inputs, row, box, result } = line;
      line.problem = inputs
        ? rowProblem({ name: inputs.name.value, siteName: inputs.siteName.value, baseUrl: inputs.baseUrl.value }, taken)
        : null;
      const usable = row.result === 'restore_hidden' || (isNew(row) && !line.problem);
      box.disabled = !usable;
      box.checked = usable && line.wanted;
      if (box.checked) {
        count++;
        if (inputs) taken.add(inputs.name.value.trim());
      }
      const hint = row.result === 'name_clash' && !line.problem && !box.checked ? ' Tick the box to import it.' : '';
      const clash = row.result === 'name_clash' ? `${row.message}.` : '';
      result.textContent = line.problem ? `${clash} ${line.problem}`.trim() : (clash || row.message) + hint;
      if (inputs) for (const input of Object.values(inputs)) input.title = input.value;
      result.classList.toggle('problem', Boolean(line.problem) || row.result === 'invalid');
    }
    submit.textContent = `Import ${plural(count, 'graph')}`;
    submit.disabled = count === 0;
  };

  /** A website's address is typed once: it goes to the other rows of the same website. */
  const share = (from: Line, field: 'siteName' | 'baseUrl'): void => {
    const mine = from.inputs!;
    for (const { inputs } of lines) {
      if (!inputs || inputs === mine) continue;
      if (field === 'baseUrl' && inputs.siteName.value === mine.siteName.value) inputs.baseUrl.value = mine.baseUrl.value;
      // a row moved to a website that already has an address takes it
      if (field === 'siteName' && !mine.baseUrl.value && inputs.siteName.value === mine.siteName.value) {
        mine.baseUrl.value = inputs.baseUrl.value;
      }
    }
  };

  const tableRows = lines.map((line) => {
    const { row } = line;
    const cell = (field: 'name' | 'siteName' | 'baseUrl', label: string, placeholder = '') => {
      if (!isNew(row)) return h('td', { title: row[field] }, row[field] || '-');
      const input = h('input', { value: row[field], placeholder, 'aria-label': label, autocomplete: 'off',
        spellcheck: false });
      input.oninput = () => {
        if (field !== 'name') share(line, field);
        check();
      };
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

  const importTicked = () => attempt(async () => {
    const ticked = lines.filter((l) => l.box.checked);
    submit.disabled = true;
    try {
      const outcomes = await window.api.importRows(ticked.map(({ row, inputs }) => ({
        fingerprint: row.fingerprint,
        name: inputs?.name.value ?? row.name,
        siteName: inputs?.siteName.value ?? row.siteName,
        baseUrl: inputs?.baseUrl.value ?? row.baseUrl,
      })));
      summaryPage(lines, new Map(ticked.map((line, i) => [line, outcomes[i]])), back);
    } finally {
      submit.disabled = false;
    }
  });

  const notes = [
    preview.ignored > 0 && `${plural(preview.ignored, 'other file')} ignored`,
    preview.unreadableFolders.length > 0 && `Folders that could not be read: ${preview.unreadableFolders.join(', ')}`,
  ].filter((n) => typeof n === 'string');

  show(
    h('header', {}, h('div', {},
      h('h1', { tabIndex: -1 }, 'Import'),
      h('p', { className: 'muted' }, preview.rows.length
        ? 'Nothing is saved yet. Check each row, type the address of each website, then import the ticked rows.'
        : 'No diagram files (.json) were found. Go back and choose another folder or other files.'))),
    h('form', {
      className: 'preview',
      onsubmit: (event: Event) => { event.preventDefault(); void importTicked(); },
    },
      h('div', { className: 'table-box' }, h('table', {},
        h('thead', {}, h('tr', {}, ...['', 'File', 'Name', 'Website', 'Address', 'Items', 'Result']
          .map((title) => h('th', {}, title || h('span', { className: 'hidden-text' }, 'Import'))))),
        h('tbody', {}, ...tableRows))),
      ...notes.map((note) => h('p', { className: 'muted' }, note)),
      h('div', { className: 'buttons' }, button('Cancel', back), submit)));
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
