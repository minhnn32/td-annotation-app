// The results file one annotator exports, and what comes out of several of them.
import { actionsAsked, screenToYnc, verdict } from './answers';
import { pathOnSite } from './patterns';
import { MAX_RESULTS_BYTES, readResults } from './resultsRead';
import { scoreAnnotator, scorePair, type PairScores, type Scores } from './scores';
import { stepsText } from './stepText';
import type { Graph, GraphStatus, ScreenAnswer, Site, Step, TransitionAnswer } from './types';

export { MAX_RESULTS_BYTES };

/** A file chosen for combining; `error` says why its text could not be read. */
export interface InputFile { fileName: string; text: string | null; error?: string }

export interface ResultsGraph extends Pick<Graph, 'fingerprint' | 'name' | 'transitions' | 'status' | 'skipReason'
  | 'screens' | 'answers'> { site: Pick<Site, 'name' | 'baseUrl'> }
export interface ResultsFile { format: 'td-results'; version: 1; annotator: string; exportedAt: string;
  graphs: ResultsGraph[] }

/** Only what is named here leaves the computer: no example pages, starting states or anything of the website session. */
export function exportResults(annotator: string, graphs: Graph[], sites: Site[], now: string): ResultsFile {
  return { format: 'td-results', version: 1, annotator, exportedAt: now, graphs: graphs.map((g) => {
    const site = sites.find((s) => s.id === g.siteId);
    if (!site) throw new Error(`the address of the website of "${g.name}" is missing from the saved data`);
    // the address of a page elsewhere, such as a login service, can carry what belongs to the session
    const onSite = (step: Step): Step => {
      const path = pathOnSite(site, step.url);
      return { ...step, url: path === null ? '' : site.baseUrl.replace(/\/+$/, '') + path };
    };
    return { fingerprint: g.fingerprint, name: g.name, site: { name: site.name, baseUrl: site.baseUrl },
      transitions: g.transitions, status: g.status, skipReason: g.skipReason, screens: g.screens,
      answers: Object.fromEntries(Object.entries(g.answers).map(
        ([i, a]) => [i, { ...a, correctedPath: a.correctedPath.map(onSite) }])) };
  }) };
}

export function resultsFileName(annotator: string, day: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const who = annotator.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 60) || 'results';
  return `${who}-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.tdresults.json`;
}

const COLUMNS = ['graph', 'fingerprint', 'annotator', 'kind', 'item', 'origin', 'destination', 'exists', 'granularity',
  'origin_exists', 'destination_exists', 'actions_correct', 'verdict', 'reasons', 'note', 'corrected_path', 'updated_at'] as const;
export type AnswerRow = Record<typeof COLUMNS[number], string>;

export interface FileInfo { fileName: string; annotator: string; exportedAt: string;
  /** Graphs used, and graphs in the file. */
  graphs: number; total: number }
export interface AnnotatorScores extends Scores { annotator: string; status: GraphStatus; skipReason: string }
export interface GraphScore { fingerprint: string; name: string; transitions: number; screens: number;
  annotators: AnnotatorScores[]; pairs: PairScores[] }
export interface Combined { files: FileInfo[]; rows: AnswerRow[]; scores: GraphScore[]; problems: string[] }

type Loaded = ResultsFile & { fileName: string };
type Copy = { from: Loaded; graph: ResultsGraph };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Oldest export first; the order in which the files were chosen must not change the numbers. */
const byAge = (a: Loaded, b: Loaded): number =>
  Date.parse(a.exportedAt) - Date.parse(b.exportedAt) || compare(a.fileName, b.fileName);

const sameScreen = (a: ScreenAnswer, b: ScreenAnswer): boolean =>
  a.exists === b.exists && a.granularity === b.granularity && a.note === b.note;
const sameAnswer = (a: TransitionAnswer, b: TransitionAnswer): boolean =>
  JSON.stringify([a.actions, a.reasons, a.note, a.correctedPath]) === JSON.stringify([b.actions, b.reasons, b.note, b.correctedPath]);

/** One person's copies of a graph as one, oldest first: for each screen and transition the newer answer. */
function merge(copies: Copy[]): { graph: ResultsGraph; differed: number } {
  const screens = new Map<string, ScreenAnswer>();
  const answers = new Map<string, TransitionAnswer>();
  const differed = new Set<string>();
  for (const { graph } of copies) {
    // a screen answer has no time of its own, so the export's time stands for it
    for (const [screen, answer] of Object.entries(graph.screens)) {
      const before = screens.get(screen);
      if (before && !sameScreen(before, answer)) differed.add(screen);
      screens.set(screen, answer);
    }
    for (const [index, answer] of Object.entries(graph.answers)) {
      const before = answers.get(index);
      if (before && !sameAnswer(before, answer)) differed.add(index);
      if (!before || Date.parse(answer.updatedAt) >= Date.parse(before.updatedAt)) answers.set(index, answer);
    }
  }
  return { differed: differed.size, graph: { ...copies.at(-1)!.graph,
    screens: Object.fromEntries(screens), answers: Object.fromEntries(answers) } };
}

function answerRows(name: string, annotator: string, g: ResultsGraph): AnswerRow[] {
  const row = (given: Partial<AnswerRow>): AnswerRow => ({
    ...Object.fromEntries(COLUMNS.map((c) => [c, ''])) as AnswerRow,
    graph: name, fingerprint: g.fingerprint, annotator, ...given });
  const screens = [...new Set(g.transitions.flatMap((t) => [t.origin, t.destination]))].map((screen) => {
    const a = g.screens[screen];
    return row({ kind: 'screen', item: screen, exists: a?.exists ?? '', granularity: a?.granularity ?? '', note: a?.note ?? '' });
  });
  const transitions = g.transitions.map((t, i) => {
    const a = g.answers[i];
    // an answer about actions that are no longer asked about does not count
    const asked = actionsAsked(g, i) ? a : undefined;
    return row({ kind: 'transition', item: String(i), origin: t.origin, destination: t.destination,
      origin_exists: screenToYnc(g.screens[t.origin]) ?? '', destination_exists: screenToYnc(g.screens[t.destination]) ?? '',
      actions_correct: asked?.actions ?? '', verdict: verdict(g, i) ?? '', reasons: asked?.reasons.join(';') ?? '',
      note: a?.note ?? '', corrected_path: stepsText(a?.correctedPath ?? []),
      updated_at: a?.updatedAt ?? '' });
  });
  return [...screens, ...transitions];
}

const quoted = (list: string[]): string => list.map((x) => `"${x}"`).join(', ');

export function combine(files: InputFile[]): Combined {
  const problems: string[] = [];
  const loaded: Loaded[] = [];
  const info: FileInfo[] = [];
  const seen = new Map<string, string>();
  for (const { fileName, text, error } of files) {
    if (text === null) {
      problems.push(`${fileName}: ${error}.`);
      continue;
    }
    const content = text.replace(/^\uFEFF/, '');
    const first = seen.get(content);
    if (first !== undefined) {
      problems.push(`${fileName} has the same content as ${first}: counted once.`);
      continue;
    }
    seen.set(content, fileName);
    const read = readResults(fileName, text);
    problems.push(...read.problems);
    if (!read.file) continue;
    const { annotator, exportedAt, graphs } = read.file;
    loaded.push({ ...read.file, fileName });
    info.push({ fileName, annotator, exportedAt, graphs: graphs.length, total: read.total });
  }

  const byGraph = new Map<string, Copy[]>();
  for (const from of loaded.sort(byAge)) {
    for (const graph of from.graphs) byGraph.set(graph.fingerprint, [...byGraph.get(graph.fingerprint) ?? [], { from, graph }]);
  }

  const rows: AnswerRow[] = [];
  const scores: GraphScore[] = [];
  // the newest export names the graph
  const named = [...byGraph.values()].map((copies) => ({ copies, name: copies.at(-1)!.graph.name }))
    .sort((a, b) => compare(a.name, b.name) || compare(a.copies[0].graph.fingerprint, b.copies[0].graph.fingerprint));
  for (const { copies, name } of named) {
    const people = [...new Set(copies.map((c) => c.from.annotator))].sort(compare);
    const differences = (what: (c: Copy) => string): string[] =>
      [...new Set(copies.map(what))].map((value) =>
        `${value} (${[...new Set(copies.filter((c) => what(c) === value).map((c) => c.from.annotator))].sort(compare).join(', ')})`);
    if (new Set(copies.map((c) => c.graph.name)).size > 1) {
      problems.push(`The same graph has different names: ${differences((c) => `"${c.graph.name}"`).sort(compare).join(', ')}. `
        + `It is scored as one graph, called "${name}".`);
    }
    if (new Set(copies.map((c) => c.graph.site.baseUrl)).size > 1) {
      problems.push(`"${name}" was checked against different website addresses: `
        + `${differences((c) => c.graph.site.baseUrl).join(', ')}.`);
    }

    const merged = people.map((annotator) => {
      const mine = copies.filter((c) => c.from.annotator === annotator);
      const { graph, differed } = merge(mine);
      if (mine.length > 1) {
        problems.push(`${annotator} has "${name}" in ${mine.length} files (${mine.map((c) => c.from.fileName).join(', ')}): `
          + `for each screen and transition the newer answer is used. ${differed} ${differed === 1 ? 'answer was' : 'answers were'} different.`);
      }
      rows.push(...answerRows(name, annotator, graph));
      return { annotator, graph };
    });
    const { transitions, fingerprint } = copies[0].graph;
    scores.push({
      fingerprint, name, transitions: transitions.length,
      screens: new Set(transitions.flatMap((t) => [t.origin, t.destination])).size,
      annotators: merged.map(({ annotator, graph }) =>
        ({ annotator, status: graph.status, skipReason: graph.skipReason, ...scoreAnnotator(graph) })),
      pairs: merged.flatMap((x, i) => merged.slice(i + 1).map((y) => scorePair(x.annotator, x.graph, y.annotator, y.graph))),
    });
  }

  const shared = new Map<string, number>();
  for (const { name } of scores) shared.set(name, (shared.get(name) ?? 0) + 1);
  for (const [name, n] of shared) {
    if (n > 1) problems.push(`${n} graphs with different transitions are all called ${quoted([name])}. Each is scored separately.`);
  }
  return { files: info, rows, scores, problems };
}

/** A spreadsheet runs a cell starting with one of these as a formula. */
const cell = (value: string): string => {
  const text = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};

/** With a byte order mark, without which Excel does not read Japanese. */
export const toCsv = (rows: AnswerRow[]): string =>
  '\uFEFF' + [[...COLUMNS], ...rows.map((r) => COLUMNS.map((c) => r[c]))]
    .map((line) => `${line.map(cell).join(',')}\r\n`).join('');
