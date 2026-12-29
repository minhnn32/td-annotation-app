// One graph answered by two people. Every number expected of it was worked out by hand, see the tables.
import { fingerprint } from '../../src/core/validate';
import type { Graph, ScreenAnswer, Transition, TransitionAnswer, Ync } from '../../src/core/types';
import { graph, transition } from './make';

/*            screens  Aki                  Ben
 *            /a       yes, correct         yes, correct
 *            /b       yes, correct         yes, correct
 *            /c       yes, too narrow      yes, "Right unit?" open
 *            /d       error page           yes, correct
 *            /e       can't check          not answered
 *
 *    transition       Aki actions -> verdict        Ben actions -> verdict
 * 0  /a -> /b         yes       correct             yes           correct
 * 1  /a -> /c         no        wrong               yes           correct
 * 2  /b -> /c         -         unanswered          yes           correct
 * 3  /a -> /d         (yes, not asked) wrong        no            wrong
 * 4  /c -> /d         not asked wrong               cannot_verify cannot_verify
 * 5  /b -> /e         not asked cannot_verify       not asked     unanswered
 * 6  /d -> /e         not asked wrong               not asked     unanswered
 * 7  /e -> /a         not asked cannot_verify       not asked     unanswered
 * 8  /b -> /a         yes       correct             yes           correct
 */
export const TRANSITIONS: Transition[] = ['/a /b', '/a /c', '/b /c', '/a /d', '/c /d', '/b /e', '/d /e', '/e /a', '/b /a']
  .map((ends) => transition(...(ends.split(' ') as [string, string])));
export const FINGERPRINT = fingerprint(TRANSITIONS);

const answer = (actions: Ync, updatedAt: string): TransitionAnswer =>
  ({ actions, reasons: actions === 'no' ? ['wrong_step'] : [], note: '', correctedPath: [], updatedAt });
const answers = (map: Record<number, Ync>): Record<number, TransitionAnswer> =>
  Object.fromEntries(Object.entries(map).map(([i, a]) => [i, answer(a, '2026-12-01T10:00:00.000Z')]));
const yes: ScreenAnswer = { exists: 'yes', granularity: 'correct', note: '' };

export const AKI: Graph = graph({ fingerprint: FINGERPRINT, transitions: TRANSITIONS, status: 'done',
  screens: { '/a': yes, '/b': yes, '/c': { ...yes, granularity: 'too_narrow' }, '/d': { exists: 'error_page', note: '' },
    '/e': { exists: 'cannot_access', note: '' } },
  answers: answers({ 0: 'yes', 1: 'no', 3: 'yes', 8: 'yes' }) });
export const BEN: Graph = graph({ fingerprint: FINGERPRINT, transitions: TRANSITIONS, status: 'in_progress',
  screens: { '/a': yes, '/b': yes, '/c': { exists: 'yes', note: '' }, '/d': yes },
  answers: answers({ 0: 'yes', 1: 'yes', 2: 'yes', 3: 'no', 4: 'cannot_verify', 8: 'yes' }) });

const r = (yesCount: number, total: number) => ({ yes: yesCount, total });
export const AKI_SCORES = {
  screens: { precision: r(2, 4), cannotAccess: 1, unanswered: 0, noUnit: 0 },
  transitions: { precision: r(2, 6), correct: 2, wrong: 4, cannotVerify: 2, unanswered: 1,
    origin: r(7, 8), destination: r(5, 7), actions: r(2, 3) },
};
export const BEN_SCORES = {
  // /c has no answer to "Right unit?", so it is unanswered like /e, not incorrect
  screens: { precision: r(3, 3), cannotAccess: 0, unanswered: 2, noUnit: 1 },
  transitions: { precision: r(4, 5), correct: 4, wrong: 1, cannotVerify: 1, unanswered: 3,
    origin: r(8, 8), destination: r(7, 7), actions: r(4, 5) },
};
/* Verdicts both gave: transitions 0, 1, 3, 4, 8. Aki: c w w w c. Ben: c c w cv c. Same on 0, 3, 8.
 * Chance: Aki correct 2, wrong 3; Ben correct 3, wrong 1, cannot_verify 1: (2*3 + 3*1) / 25 = 9/25.
 * Kappa = (15/25 - 9/25) / (16/25) = 6/16.
 * Screens both answered: a, b, c, d. Same on 3. Chance: (3*4) / 16. Kappa = (12 - 12) / (16 - 12) = 0. */
export const PAIR = { a: 'Aki', b: 'Ben', verdict: { items: 5, agreed: 3, kappa: 0.375 },
  exists: { items: 4, agreed: 3, kappa: 0 } };
