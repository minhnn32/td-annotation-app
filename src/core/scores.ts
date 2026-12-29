// The rubric's scores, computed the way the team's web tool computes them (td_annotation/scoring.py).
import { actionsAsked, screenToYnc, verdict, type Marked, type Verdict } from './answers';
import type { ScreenExists, Ync } from './types';

/** A score is `yes` out of `total`; with nothing to divide by there is no score. */
export interface Ratio { yes: number; total: number }
export interface Scores {
  screens: {
    /** Exists and is the right unit, out of the answered screens that could be checked. */
    precision: Ratio; cannotAccess: number; unanswered: number;
    /** Screens that exist but have no answer to "Right unit?": not in the precision, and among the unanswered. */
    noUnit: number };
  transitions: {
    /** Correct out of correct and wrong. */
    precision: Ratio; correct: number; wrong: number; cannotVerify: number; unanswered: number;
    /** Yes out of yes and no, for each question. */
    origin: Ratio; destination: Ratio; actions: Ratio };
}
/** `kappa` is null without items, and when both used one and the same answer for all of them. */
export interface Agreement { items: number; agreed: number; kappa: number | null }
export interface PairScores { a: string; b: string; verdict: Agreement; exists: Agreement }

const count = <T>(list: T[], value: T): number => list.filter((x) => x === value).length;
const yesNo = (given: (Ync | undefined)[]): Ratio =>
  ({ yes: count(given, 'yes'), total: count(given, 'yes') + count(given, 'no') });

const screensOf = (g: Marked): string[] => [...new Set(g.transitions.flatMap((t) => [t.origin, t.destination]))];

export function scoreAnnotator(g: Marked): Scores {
  const screens = screensOf(g).map((s) => g.screens[s]);
  // the unit is asked about a screen that exists, so without it the screen is not fully answered
  const noUnit = screens.filter((a) => a?.exists === 'yes' && !a.granularity).length;
  const judged = screens.filter((a) => a?.exists && a.exists !== 'cannot_access' && !(a.exists === 'yes' && !a.granularity));
  const rows = g.transitions.map((_, i) => i);
  const verdicts = rows.map((i) => verdict(g, i));
  const correct = count<Verdict | undefined>(verdicts, 'correct');
  const wrong = count<Verdict | undefined>(verdicts, 'wrong');
  const end = (side: 'origin' | 'destination') => yesNo(g.transitions.map((t) => screenToYnc(g.screens[t[side]])));
  return {
    screens: {
      precision: { yes: judged.filter((a) => a.exists === 'yes' && a.granularity === 'correct').length, total: judged.length },
      cannotAccess: screens.filter((a) => a?.exists === 'cannot_access').length,
      unanswered: screens.filter((a) => !a?.exists).length + noUnit,
      noUnit,
    },
    transitions: {
      precision: { yes: correct, total: correct + wrong }, correct, wrong,
      cannotVerify: count<Verdict | undefined>(verdicts, 'cannot_verify'),
      unanswered: count(verdicts, undefined),
      origin: end('origin'),
      destination: end('destination'),
      actions: yesNo(rows.map((i) => (actionsAsked(g, i) ? g.answers[i]?.actions : undefined))),
    },
  };
}

/** Raw agreement and Cohen's kappa of paired answers. In whole numbers, so that nothing is lost to rounding. */
export function agreement(pairs: [string, string][]): Agreement {
  const items = pairs.length;
  const agreed = pairs.filter(([x, y]) => x === y).length;
  const first = pairs.map(([x]) => x);
  const second = pairs.map(([, y]) => y);
  // items² times the agreement expected by chance
  const chance = [...new Set(first)].reduce((sum, label) => sum + count(first, label) * count(second, label), 0);
  const rest = items * items - chance;
  return { items, agreed, kappa: rest ? (agreed * items - chance) / rest : null };
}

/** Of two people with the same transitions, over what both answered. */
export function scorePair(a: string, x: Marked, b: string, y: Marked): PairScores {
  const both = <T extends string>(given: [T | undefined, T | undefined][]) =>
    agreement(given.filter((pair): pair is [T, T] => pair[0] !== undefined && pair[1] !== undefined));
  return {
    a, b,
    verdict: both(x.transitions.map((_, i) => [verdict(x, i), verdict(y, i)])),
    exists: both(screensOf(x).map((s): [ScreenExists | undefined, ScreenExists | undefined] => [x.screens[s]?.exists, y.screens[s]?.exists])),
  };
}
