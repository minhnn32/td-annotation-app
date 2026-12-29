import type { AnnotatorScores, GraphScore } from '../../core/results';
import type { PairScores } from '../../core/scores';
import type { CombineView } from '../../shared/api';
import { attempt, button, h, plural, show } from '../dom';
import { agreed, kappaText, percent } from '../scoreWords';

const STATUS: Record<AnnotatorScores['status'], string> =
  { todo: 'to do', in_progress: 'in progress', done: 'done', skipped: 'skipped' };

/** A heading, with a few words under it on what the number is. */
const th = (title: string, means = ''): HTMLTableCellElement =>
  h('th', { scope: 'col' }, title, means && h('small', {}, means));
const td = (text: string, note = ''): HTMLTableCellElement => h('td', {}, text, note && h('small', {}, note));
const table = (label: string, head: HTMLTableCellElement[], rows: HTMLTableCellElement[][], className = '') =>
  h('table', { 'aria-label': label, className },
    h('thead', {}, h('tr', {}, ...head)),
    h('tbody', {}, ...rows.map((cells) => h('tr', {}, ...cells))));

const person = (a: AnnotatorScores): HTMLTableCellElement[] => {
  const { screens: s, transitions: t } = a;
  return [
    td(a.annotator, STATUS[a.status] + (a.skipReason ? `: ${a.skipReason}` : '')),
    td(percent(t.precision)),
    td(percent(t.origin)),
    td(percent(t.destination)),
    td(percent(t.actions)),
    td(percent(s.precision), s.noUnit ? `${s.noUnit} without “Right unit?”, counted as not correct` : ''),
    td(plural(t.cannotVerify, 'transition'), plural(s.cannotAccess, 'screen')),
    td(plural(t.unanswered, 'transition'), plural(s.unanswered, 'screen')),
  ];
};

const pair = (p: PairScores): HTMLTableCellElement[] =>
  [td(`${p.a} and ${p.b}`), td(agreed(p.verdict)), td(kappaText(p.verdict)), td(agreed(p.exists)), td(kappaText(p.exists))];

const graphSection = (g: GraphScore): HTMLElement => h('section', { 'aria-label': g.name },
  h('h2', {}, g.name,
    h('span', { className: 'muted' }, `${plural(g.transitions, 'transition')}, ${plural(g.screens, 'screen')}`)),
  table(`Scores for ${g.name}`, [
    th('Annotator'),
    th('Transitions correct', 'correct ÷ (correct + wrong)'),
    th('Source exists', 'Yes ÷ (Yes + No)'),
    th('Destination exists', 'Yes ÷ (Yes + No)'),
    th('Action(s) correct', 'Yes ÷ (Yes + No)'),
    th('Screens correct', 'exists and right unit, of those checked'),
    th('Can’t check', 'not in the percentages'),
    th('Unanswered', 'not finished'),
  ], g.annotators.map(person)),
  g.pairs.length
    ? table(`Agreement on ${g.name}`, [
      th('Pair'),
      th('Same transition result', 'correct, wrong or can’t check, where both finished'),
      th('Kappa', 'the same, without luck'),
      th('Same “exists?” answer', 'screens both answered'),
      th('Kappa', 'the same, without luck'),
    ], g.pairs.map(pair))
    : h('p', { className: 'muted' }, 'Only one person has this graph, so there is nothing to compare.'));

export function combinePage(initial: CombineView, home: () => void): void {
  const body = h('div', { className: 'combine', tabIndex: 0, 'aria-label': 'Combined results' });
  const problemCount = h('p', { className: 'problem' });
  const saved = h('p', { className: 'saved', role: 'status' });
  const save = button('Save CSV', () => void attempt(async () => {
    saved.textContent = '';
    const path = await window.api.results.saveCsv();
    if (path) saved.textContent = `Saved to ${path}`;
  }), { className: 'primary', title: 'Every answer of every person, one line each' });

  const render = ({ files, scores, problems }: CombineView): void => {
    saved.textContent = '';
    save.disabled = !scores.length;
    problemCount.textContent = problems.length ? `${plural(problems.length, 'problem')}: see the end of the page` : '';
    body.replaceChildren(...[
      !files.length && !problems.length && h('p', { className: 'empty' },
        'Add the results files that you and the others saved with “Export results” on My graphs. '
        + 'The files are only read: your own graphs are not changed.'),
      files.length > 0 && h('section', {}, table('Files', [th('File'), th('Annotator'), th('Exported'), th('Graphs')],
        files.map((f) => [td(f.fileName), td(f.annotator), td(new Date(f.exportedAt).toLocaleString()),
          td(f.graphs === f.total ? String(f.total) : `${f.graphs} of ${f.total} used`)]), 'files')),
      scores.length > 0 && h('p', { className: 'muted' },
        'Each percentage shows how many items it is based on; “n/a” means there is nothing to compute it from. '
        + 'Kappa is agreement with luck taken out: 1 is full agreement, 0 is what guessing would give, below 0 is worse. '
        + 'It is also “n/a” when both gave one and the same answer everywhere.'),
      ...scores.map(graphSection),
      problems.length > 0 && h('section', { className: 'problems', 'aria-label': 'Problems' },
        h('h2', {}, 'Problems'), h('ul', {}, ...problems.map((p) => h('li', {}, p)))),
    ].filter((n) => n !== false));
  };

  let busy = false;
  const update = (get: () => Promise<CombineView>) => void attempt(async () => {
    if (busy) return;
    busy = true;
    try {
      render(await get());
    } finally {
      busy = false;
    }
  });

  show(
    h('header', {},
      h('div', { className: 'toolbar' }, button('← My graphs', home), h('h1', { tabIndex: -1 }, 'Combine results')),
      h('div', { className: 'toolbar' },
        button('Add results files', () => update(() => window.api.results.add()), { className: 'primary' }),
        button('Start over', () => update(() => window.api.results.clear()), { title: 'Take all files off this page' }))),
    body,
    h('div', { className: 'combine-foot' }, saved, problemCount, save));
  render(initial);
}
