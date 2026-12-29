import type { Graph, ScreenAnswer, Ync } from './types';

export type Verdict = 'correct' | 'wrong' | 'cannot_verify';

export function screenToYnc(a?: ScreenAnswer): Ync | undefined {
  switch (a?.exists) {
    case 'yes': return 'yes';
    case 'error_page':
    case 'redirect': return 'no';
    case 'cannot_access': return 'cannot_verify';
    default: return undefined;
  }
}

function ends(g: Graph, i: number): [Ync | undefined, Ync | undefined] {
  const t = g.transitions[i];
  return [screenToYnc(g.screens[t.origin]), screenToYnc(g.screens[t.destination])];
}

export function actionsAsked(g: Graph, i: number): boolean {
  return ends(g, i).every((a) => a === 'yes');
}

/** Same rule as the web tool's scoring: incomplete until both screens, and actions when asked, are answered. */
export function verdict(g: Graph, i: number): Verdict | undefined {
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

export function firstUnanswered(g: Graph): number | null {
  const i = g.transitions.findIndex((_, i) => !verdict(g, i));
  return i < 0 ? null : i;
}

/** Answers the annotator gave to the same screens in other graphs of the site. */
export function suggestScreens(g: Graph, others: Graph[]): Record<string, { answer: ScreenAnswer; from: string }> {
  const open = new Set(g.transitions.flatMap((t) => [t.origin, t.destination]).filter((s) => !g.screens[s]?.exists));
  const found: Record<string, { answer: ScreenAnswer; from: string }> = {};
  for (const other of others) {
    if (other.siteId !== g.siteId || other.fingerprint === g.fingerprint) continue;
    for (const screen of open) {
      const answer = other.screens[screen];
      if (answer?.exists && !found[screen]) found[screen] = { answer: { ...answer }, from: other.name };
    }
  }
  return found;
}
