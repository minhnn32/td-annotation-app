// The words shown for stored answers and relations.
import type { Verdict } from '../../core/answers';
import type { Granularity, Reason, ScreenAnswer, ScreenExists, Transition, Ync } from '../../core/types';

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

export const pathText = (path: string[]): string => path.join(' › ');

export function screenAnswerText(a: ScreenAnswer): string {
  const answer = a.exists === 'error_page' || a.exists === 'redirect' ? `No (${EXISTS[a.exists].toLowerCase()})`
    : a.exists ? EXISTS[a.exists] : '';
  return [answer, a.granularity && `right unit: ${UNIT[a.granularity].toLowerCase()}`, a.note && `note: ${a.note}`]
    .filter(Boolean).join(', ');
}
