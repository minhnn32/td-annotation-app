// The words shown for stored answers and relations.
import type { Verdict } from '../../core/answers';
import type { Granularity, Reason, ScreenAnswer, ScreenExists, Step, StepKind, Transition, Ync } from '../../core/types';
import type { ByHand } from '../../shared/api';

export const YNC: Record<Ync, string> = { yes: 'Yes', no: 'No', cannot_verify: "Can't check" };
export const EXISTS: Record<ScreenExists, string> =
  { yes: 'Yes', error_page: 'Error page', redirect: 'Goes to another page', cannot_access: "Can't check" };
export const UNIT: Record<Granularity, string> = { correct: 'Correct', too_broad: 'Too broad', too_narrow: 'Too narrow' };
export const REASON: Record<Reason, string> = { wrong_step: 'Wrong step', missing_step: 'Missing step',
  unneeded_step: 'Unneeded step', bad_label: 'Bad label', no_path: 'No path' };
export const VERDICT: Record<Verdict | 'open', { mark: string; text: string }> = {
  correct: { mark: '✓', text: 'correct' },
  wrong: { mark: '✗', text: 'wrong' },
  cannot_verify: { mark: '?', text: "can't check" },
  open: { mark: '○', text: 'not answered' },
};

const RELATION: Record<string, string> = { ボタンクリック: 'Click', 正常系入力: 'Form submit', ホバー: 'Hover' };
export const relationOf = (t: Transition): string => RELATION[t.relation] ?? t.relation;

export const KIND: Record<StepKind, string> = { click: 'Click', hover: 'Hover', fill: 'Fill in', submit: 'Press Enter in' };
export const BY_HAND: Record<ByHand, string> = { address: 'an address or a button of this app', back: 'Back',
  forward: 'Forward', reload: 'Reload' };
export const NOT_RECORDED = { lost: 'An action could not be recorded: a step is missing here.',
  full: 'The path has reached the largest number of steps, so later actions are not recorded.',
  frame: 'You clicked in a part of the page that is a page of its own (a frame). What you do there is not recorded.' };

export const pathText = (path: string[]): string => path.join(' › ');
/** Most steps are clicks, so only the others say what they are. */
export const stepsText = (steps: Step[]): string =>
  pathText(steps.map(({ kind, label }) => (kind === 'click' ? label : `${KIND[kind]} ${label}`)));

export function screenAnswerText(a: ScreenAnswer): string {
  const answer = a.exists === 'error_page' || a.exists === 'redirect' ? `No (${EXISTS[a.exists].toLowerCase()})`
    : a.exists ? EXISTS[a.exists] : '';
  return [answer, a.granularity && `right unit: ${UNIT[a.granularity].toLowerCase()}`, a.note && `note: ${a.note}`]
    .filter(Boolean).join(', ');
}
