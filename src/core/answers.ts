import type { Graph, ScreenAnswer, Step, Ync } from './types';

export type Verdict = 'correct' | 'wrong' | 'cannot_verify';
/** A graph's transitions and what one person answered about them. */
export type Marked = Pick<Graph, 'transitions' | 'screens' | 'answers'>;
/** Screen -> the answer given to it in the graph called `from`. */
export type Suggestions = Record<string, { answer: ScreenAnswer; from: string }>;

/** A label without a single letter ("", "2", "×") does not tell a user which element is meant. */
export const needsName = (step: Pick<Step, 'label'>): boolean => !/\p{L}/u.test(step.label);

/** What the app itself calls a step of a starting state, which nobody has to name. */
export const autoLabel = (step: Pick<Step, 'visibleText' | 'name' | 'role'>): string =>
  [step.visibleText, step.name, step.role].find((label) => !needsName({ label })) ?? 'element';

const STATE = /\p{Nd}|\b(empty|none|unread|selected|checked|expanded|collapsed)\b|(?<!\p{Script=Han})空(?!\p{Script=Han})|なし|未読|選択中/iu;
const BRACKETS = /\s*(?:\([^()]*\)|（[^（）]*）|\[[^[\]]*\])/g;
/** Not the comma in 1,000. */
const COMMA = /(\s*(?:(?<!\d),|,(?!\d{3}(?!\d))|[、，])\s*)/;

/** The name of an element without what it says of the present state, as in "Cart, 2 items"; empty when that is all. */
export function suggestedName(name: string): string {
  const [first, ...rest] = name.replace(BRACKETS, (part) => (STATE.test(part) ? '' : part)).split(COMMA);
  // each comma is followed by its part
  const kept = rest.map((text, i) => (STATE.test(rest[i | 1]) ? '' : text)).join('');
  const label = (first + kept).trim();
  return needsName({ label }) ? '' : label;
}

export function screenToYnc(a?: ScreenAnswer): Ync | undefined {
  switch (a?.exists) {
    case 'yes': return 'yes';
    case 'error_page':
    case 'redirect': return 'no';
    case 'cannot_access': return 'cannot_verify';
    default: return undefined;
  }
}

function ends(g: Marked, i: number): [Ync | undefined, Ync | undefined] {
  const t = g.transitions[i];
  return [screenToYnc(g.screens[t.origin]), screenToYnc(g.screens[t.destination])];
}

export function actionsAsked(g: Marked, i: number): boolean {
  return ends(g, i).every((a) => a === 'yes');
}

/** Same rule as the web tool's scoring: incomplete until both screens, and actions when asked, are answered. */
export function verdict(g: Marked, i: number): Verdict | undefined {
  const given = ends(g, i);
  // an actions answer kept from before a screen answer changed does not count
  if (actionsAsked(g, i)) given.push(g.answers[i]?.actions);
  if (given.includes(undefined)) return undefined;
  if (given.includes('no')) return 'wrong';
  return given.includes('cannot_verify') ? 'cannot_verify' : 'correct';
}

export function progress(g: Graph): { done: number; total: number } {
  return { done: g.transitions.filter((_, i) => verdict(g, i)).length, total: g.transitions.length };
}

/** Transition indexes as the list shows them: grouped by source, sources in the order they first appear. */
export function displayOrder(g: Graph): number[] {
  const groups = new Map<string, number[]>();
  g.transitions.forEach((t, i) => groups.set(t.origin, [...groups.get(t.origin) ?? [], i]));
  return [...groups.values()].flat();
}

/** The next transition without a verdict, in the order shown and going round; null when there is no other one. */
export function nextUnanswered(g: Graph, after: number | null = null): number | null {
  const order = displayOrder(g);
  const at = after === null ? -1 : order.indexOf(after);
  return [...order.slice(at + 1), ...order.slice(0, Math.max(at, 0))].find((i) => !verdict(g, i)) ?? null;
}

/** Answers the annotator gave to the same screens in other graphs of the site. */
export function suggestScreens(g: Graph, others: Graph[]): Suggestions {
  const open = new Set(g.transitions.flatMap((t) => [t.origin, t.destination]).filter((s) => !g.screens[s]?.exists));
  const found: Suggestions = {};
  for (const other of others) {
    if (other.siteId !== g.siteId || other.fingerprint === g.fingerprint) continue;
    for (const screen of open) {
      const answer = other.screens[screen];
      if (answer?.exists && !found[screen]) found[screen] = { answer: { ...answer }, from: other.name };
    }
  }
  return found;
}
