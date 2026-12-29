// The results file one annotator exports, and what comes out of several of them.
import { actionsAsked, screenToYnc, verdict } from './answers';
import { answerColumns, type AnswerColumn } from './csv';
import { pathOnSite } from './patterns';
import { MAX_RESULTS_BYTES, readResults } from './resultsRead';
import { scoreAnnotator, scorePair, type PairScores, type Scores } from './scores';
import { stepsText } from './stepText';
import type { Graph, GraphStatus, ScreenAnswer, Site, Step, TransitionAnswer } from './types';
import { cleanAddress, cleanSelector } from './withoutSecrets';

export { MAX_RESULTS_BYTES };
export { toCsv, toScoresCsv } from './csv';

/** A file chosen for combining; `error` says why its text could not be read. */
export interface InputFile { fileName: string; text: string | null; error?: string }

export interface ResultsGraph extends Pick<Graph, 'fingerprint' | 'name' | 'transitions' | 'status' | 'skipReason'
  | 'screens' | 'answers'> { site: Pick<Site, 'name' | 'baseUrl'> }
export interface ResultsFile { format: 'td-results'; version: 1; annotator: string;
  /** A random number of the app that exported, which tells two people of one name apart. */
  installation: string; exportedAt: string; graphs: ResultsGraph[] }

/** Only what is named here leaves the computer: no example pages, starting states or anything of the website session. */
function exportGraph(g: Graph, site: Site): ResultsGraph {
  // the address of a page elsewhere, such as a login service, can carry what belongs to the session
  const onSite = (step: Step): Step => {
    // recorded before the address of the website changed, it is still a page of the website
    const path = [site.baseUrl, ...site.former ?? []].map((baseUrl) => pathOnSite({ baseUrl }, step.url)).find((p) => p !== null);
    return { ...step, selector: cleanSelector(step.selector),
      url: path === undefined ? '' : site.baseUrl.replace(/\/+$/, '') + cleanAddress(path) };
  };
  return { fingerprint: g.fingerprint, name: g.name, site: { name: site.name, baseUrl: site.baseUrl },
    transitions: g.transitions, status: g.status, skipReason: g.skipReason, screens: g.screens,
    answers: Object.fromEntries(Object.entries(g.answers).map(
      ([i, a]) => [i, { ...a, correctedPath: a.correctedPath.map(onSite) }])) };
}

/** A graph that is not in the file, and why. */
export interface SkippedGraph { name: string; reason: string }

/** One graph that cannot be exported does not keep the others back. */
export function exportResults(annotator: string, graphs: Graph[], sites: Site[], now: string,
  installation: string): { file: ResultsFile; skipped: SkippedGraph[] } {
  const skipped: SkippedGraph[] = [];
  const exported = graphs.flatMap((g): ResultsGraph[] => {
    const site = sites.find((s) => s.id === g.siteId);
    if (!site) {
      skipped.push({ name: g.name, reason: 'the address of its website is missing from the saved data' });
      return [];
    }
    try {
      return [exportGraph(g, site)];
    } catch {
      skipped.push({ name: g.name, reason: 'its saved answers cannot be read' });
      return [];
    }
  });
  return { skipped, file: { format: 'td-results', version: 1, annotator, installation, exportedAt: now, graphs: exported } };
}

export function resultsFileName(annotator: string, day: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const who = annotator.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').slice(0, 60) || 'results';
  return `${who}-${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}.tdresults.json`;
}

export type AnswerRow = Record<AnswerColumn, string>;

export interface FileInfo { fileName: string; annotator: string; exportedAt: string;
  /** Graphs used, and graphs in the file. */
  graphs: number; total: number }
export interface AnnotatorScores extends Scores { annotator: string; status: GraphStatus; skipReason: string;
  /** Files these answers come from, and the answers that were not the same in them. */
  files: number; differed: number;
  /** The warnings that name this person, so that the scores file carries them. */
  warnings: string[] }
export interface GraphScore { fingerprint: string; name: string; transitions: number; screens: number;
  annotators: AnnotatorScores[]; pairs: PairScores[] }
export interface Combined { files: FileInfo[]; rows: AnswerRow[]; scores: GraphScore[];
  /** What can make the scores wrong; also among the problems. */
  warnings: string[]; problems: string[] }

type Loaded = ResultsFile & { fileName: string };
type Copy = { from: Loaded; graph: ResultsGraph };

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
/** Oldest export first; the order in which the files were chosen must not change the numbers. */
const byAge = (a: Loaded, b: Loaded): number =>
  Date.parse(a.exportedAt) - Date.parse(b.exportedAt) || compare(a.fileName, b.fileName);

/** Whether both say something and it is not the same: answering more later is not a difference. */
const clash = (a: unknown, b: unknown): boolean => {
  const said = (v: unknown) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
  return said(a) && said(b) && JSON.stringify(a) !== JSON.stringify(b);
};
const differentScreens = (a: ScreenAnswer, b: ScreenAnswer): boolean =>
  clash(a.exists, b.exists) || clash(a.granularity, b.granularity) || clash(a.note, b.note);
const differentAnswers = (a: TransitionAnswer, b: TransitionAnswer): boolean =>
  clash(a.actions, b.actions) || clash(a.reasons, b.reasons) || clash(a.note, b.note)
  || clash(a.correctedPath, b.correctedPath);

/** The newer answer about a screen, which does not erase with what it leaves out. */
function newerScreen(before: ScreenAnswer, after: ScreenAnswer): ScreenAnswer {
  if (!after.exists) return { ...before, note: after.note || before.note };
  if (after.exists === 'yes' && !after.granularity && before.granularity) return { ...after, granularity: before.granularity };
  return after;
}

/** One person's copies of a graph as one, oldest first: for each screen and transition the newer answer. */
function merge(copies: Copy[]): { graph: ResultsGraph; differed: number } {
  const screens = new Map<string, ScreenAnswer>();
  const answers = new Map<string, TransitionAnswer>();
  const differed = new Set<string>();
  for (const { graph } of copies) {
    // a screen answer has no time of its own, so the export's time stands for it
    for (const [screen, answer] of Object.entries(graph.screens)) {
      const before = screens.get(screen);
      if (before && differentScreens(before, answer)) differed.add(screen);
      screens.set(screen, before ? newerScreen(before, answer) : answer);
    }
    for (const [index, answer] of Object.entries(graph.answers)) {
      const before = answers.get(index);
      if (before && differentAnswers(before, answer)) differed.add(index);
      if (!before || Date.parse(answer.updatedAt) >= Date.parse(before.updatedAt)) answers.set(index, answer);
    }
  }
  return { differed: differed.size, graph: { ...copies.at(-1)!.graph,
    screens: Object.fromEntries(screens), answers: Object.fromEntries(answers) } };
}

function answerRows(name: string, annotator: string, g: ResultsGraph): AnswerRow[] {
  const row = (given: Partial<AnswerRow>): AnswerRow => ({
    ...Object.fromEntries(answerColumns.map((c) => [c, ''])) as AnswerRow,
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

/** "a", "b" and "c". */
const named = (names: string[]): string => {
  const quoted = names.map((n) => `"${n}"`);
  return quoted.length > 1 ? `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)}` : quoted[0];
};

const MIXED = 'If these are two people, their answers are now mixed and the scores are wrong: one of them must export '
  + 'under another name.';

interface Warning { text: string; about: string[] }

/** Names that are probably one person, and one name that is probably two. */
function warningsOf(loaded: Loaded[], scores: GraphScore[]): Warning[] {
  const warnings: Warning[] = [];
  const warn = (text: string, ...about: string[]) => warnings.push({ text, about });
  const annotators = [...new Set(loaded.map((f) => f.annotator))].sort(compare);
  for (const annotator of annotators) {
    const computers = new Set(loaded.filter((f) => f.annotator === annotator).map((f) => f.installation)).size;
    if (computers > 1) {
      warn(`"${annotator}" appears in files from ${computers === 2 ? 'two' : computers} computers. ${MIXED}`, annotator);
    } else if (scores.some((g) => g.annotators.some((a) => a.annotator === annotator && a.differed > 0))) {
      warn(`"${annotator}" appears in files with different answers. ${MIXED}`, annotator);
    }
  }
  const alike = new Map<string, string[]>();
  for (const annotator of annotators) {
    const key = annotator.normalize('NFKC').toLowerCase().replace(/\s/g, '');
    alike.set(key, [...alike.get(key) ?? [], annotator]);
  }
  for (const names of alike.values()) {
    if (names.length > 1) {
      warn(`${named(names)} look like the same person; they are scored as ${names.length === 2 ? 'two' : names.length}.`,
        ...names);
    }
  }
  // two people can share a computer, so they are only pointed out
  const computers = new Map<string, Set<string>>();
  for (const { installation, annotator } of loaded) {
    computers.set(installation, (computers.get(installation) ?? new Set()).add(annotator));
  }
  for (const shared of computers.values()) {
    const names = [...shared].sort(compare);
    if (names.length > 1) {
      warn(`${named(names)} come from the same computer. If this is one person who changed name, they are compared with `
        + 'themselves: remove the older file.', ...names);
    }
  }
  return warnings;
}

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
  const inOrder = [...byGraph.values()].map((copies) => ({ copies, name: copies.at(-1)!.graph.name }))
    .sort((a, b) => compare(a.name, b.name) || compare(a.copies[0].graph.fingerprint, b.copies[0].graph.fingerprint));
  for (const { copies, name } of inOrder) {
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
      return { annotator, graph, files: mine.length, differed };
    });
    const { transitions, fingerprint } = copies[0].graph;
    scores.push({
      fingerprint, name, transitions: transitions.length,
      screens: new Set(transitions.flatMap((t) => [t.origin, t.destination])).size,
      annotators: merged.map(({ annotator, graph, files: from, differed }) => ({ annotator, status: graph.status,
        skipReason: graph.skipReason, files: from, differed, warnings: [], ...scoreAnnotator(graph) })),
      pairs: merged.flatMap((x, i) => merged.slice(i + 1).map((y) => scorePair(x.annotator, x.graph, y.annotator, y.graph))),
    });
  }

  const shared = new Map<string, number>();
  for (const { name } of scores) shared.set(name, (shared.get(name) ?? 0) + 1);
  for (const [name, n] of shared) {
    if (n > 1) problems.push(`${n} graphs with different transitions are all called "${name}". Each is scored separately.`);
  }
  const found = warningsOf(loaded, scores);
  for (const person of scores.flatMap((g) => g.annotators)) {
    person.warnings = found.filter((w) => w.about.includes(person.annotator)).map((w) => w.text);
  }
  const warnings = found.map((w) => w.text);
  return { files: info, rows, scores, warnings, problems: [...warnings, ...problems] };
}
