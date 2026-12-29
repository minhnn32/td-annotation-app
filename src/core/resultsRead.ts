// Reads one results file. It comes from another computer, so nothing in it is taken on trust.
import { EXISTS, GRANULARITY, REACHED, REASONS, STATUSES, STEP_KINDS, YNC } from './library';
import type { ResultsFile, ResultsGraph } from './results';
import type { ScreenAnswer, Step, TransitionAnswer } from './types';
import { fingerprint, parseDiagram } from './validate';

export const MAX_RESULTS_BYTES = 50 * 1024 * 1024;

export interface ReadResults {
  /** Null when nothing of the file can be used. `graphs` holds only the good ones. */
  file: ResultsFile | null;
  /** How many graphs the file has, good or not. */
  total: number;
  problems: string[];
}

class Bad extends Error {}
function need(ok: unknown, why: string): asserts ok {
  if (!ok) throw new Bad(why);
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isName = (v: unknown): v is string => isText(v) && v.trim() !== '';
const isTime = (v: unknown): v is string => isText(v) && !Number.isNaN(Date.parse(v));
const oneOf = <T>(list: T[], v: unknown): v is T => list.includes(v as T);
const optional = <T>(list: T[], v: unknown): v is T | undefined => v === undefined || oneOf(list, v);

function readScreen(v: unknown): ScreenAnswer {
  need(isObject(v) && optional(EXISTS, v.exists) && optional(GRANULARITY, v.granularity) && isText(v.note),
    'an answer about a screen is not valid');
  const answer: ScreenAnswer = { note: v.note };
  if (v.exists) answer.exists = v.exists;
  if (v.exists === 'yes' && v.granularity) answer.granularity = v.granularity;
  return answer;
}

function readStep(v: unknown): Step {
  need(isObject(v) && oneOf(STEP_KINDS, v.kind)
    && ['label', 'role', 'selector', 'name', 'visibleText', 'url'].every((k) => isText(v[k])), 'a corrected path is not valid');
  const { label, kind, role, selector, name, visibleText, url } = v as unknown as Step;
  return { label, kind, role, selector, name, visibleText, url };
}

function readAnswer(v: unknown): TransitionAnswer {
  need(isObject(v) && optional(YNC, v.actions) && Array.isArray(v.reasons) && v.reasons.every((r) => oneOf(REASONS, r))
    && isText(v.note) && Array.isArray(v.correctedPath) && isTime(v.updatedAt)
    && optional(REACHED, v.pathReached) && optional([true, false], v.pathByHand), 'an answer about a transition is not valid');
  const answer: TransitionAnswer = { reasons: v.reasons, note: v.note, correctedPath: v.correctedPath.map(readStep),
    updatedAt: v.updatedAt };
  if (v.actions) answer.actions = v.actions;
  if (v.pathReached) answer.pathReached = v.pathReached;
  if (v.pathByHand !== undefined) answer.pathByHand = v.pathByHand;
  return answer;
}

function readGraph(v: unknown): ResultsGraph {
  need(isObject(v) && isName(v.name) && isText(v.fingerprint) && oneOf(STATUSES, v.status) && isText(v.skipReason)
    && isObject(v.screens) && isObject(v.answers), 'it is not complete');
  need(isObject(v.site) && isText(v.site.name) && isText(v.site.baseUrl), 'its website is not described');
  const diagram = parseDiagram(JSON.stringify(v.transitions) ?? '');
  need(diagram.ok, 'its transitions are not valid');
  const { transitions } = diagram;
  need(fingerprint(transitions) === v.fingerprint,
    'the transitions do not match the fingerprint (was the file edited?)');
  const screens = new Set(transitions.flatMap((t) => [t.origin, t.destination]));
  return {
    fingerprint: v.fingerprint, name: v.name, site: { name: v.site.name, baseUrl: v.site.baseUrl }, transitions,
    status: v.status, skipReason: v.skipReason,
    screens: Object.fromEntries(Object.entries(v.screens).map(([screen, answer]) => {
      need(screens.has(screen), 'it has an answer about a screen that is not in it');
      return [screen, readScreen(answer)];
    })),
    answers: Object.fromEntries(Object.entries(v.answers).map(([index, answer]) => {
      need(/^(0|[1-9]\d*)$/.test(index) && Number(index) < transitions.length,
        'it has an answer about a transition that is not in it');
      return [Number(index), readAnswer(answer)];
    })),
  };
}

export function readResults(fileName: string, text: string): ReadResults {
  const refuse = (why: string): ReadResults => ({ file: null, total: 0, problems: [`${fileName}: ${why}.`] });
  if (Buffer.byteLength(text) > MAX_RESULTS_BYTES) return refuse('the file is larger than 50 MB');
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return refuse('not valid JSON');
  }
  if (!isObject(data) || data.format !== 'td-results') return refuse('this is not a results file of this app');
  if (data.version !== 1) return refuse('it was made by another version of the app');
  if (!isName(data.annotator)) return refuse('it does not say who the annotator is');
  if (!isName(data.installation) || data.installation.length > 100) return refuse('it does not say which installation made it');
  if (!isTime(data.exportedAt)) return refuse('it does not say when it was exported');
  if (!Array.isArray(data.graphs)) return refuse('it has no list of graphs');

  const graphs: ResultsGraph[] = [];
  const problems: string[] = [];
  for (const [i, entry] of data.graphs.entries()) {
    const called = isObject(entry) && isName(entry.name) ? `"${entry.name}"` : `graph ${i + 1}`;
    try {
      const graph = readGraph(entry);
      need(!graphs.some((g) => g.fingerprint === graph.fingerprint), 'the file has this graph twice');
      graphs.push(graph);
    } catch (e) {
      // anything else, such as data nested too deeply to read, is the file's fault too
      problems.push(`${fileName}, ${called}: left out, because ${e instanceof Bad ? e.message : 'it cannot be read'}.`);
    }
  }
  return { total: data.graphs.length, problems, file: { format: 'td-results', version: 1,
    // the same name typed on two systems can be written in two ways
    annotator: data.annotator.trim().normalize('NFC'), installation: data.installation,
    exportedAt: data.exportedAt, graphs } };
}
