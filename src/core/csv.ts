// The two CSV files of Combine results, written so that Excel opens them as they are meant.
import type { AnswerRow, GraphScore } from './results';
import type { Agreement, Ratio } from './scores';

const ANSWER_COLUMNS = ['graph', 'fingerprint', 'annotator', 'kind', 'item', 'origin', 'destination', 'exists', 'granularity',
  'origin_exists', 'destination_exists', 'actions_correct', 'verdict', 'reasons', 'note', 'corrected_path', 'updated_at'] as const;
export type AnswerColumn = typeof ANSWER_COLUMNS[number];
export const answerColumns: readonly AnswerColumn[] = ANSWER_COLUMNS;

const SCORE_COLUMNS = ['graph', 'fingerprint', 'row', 'annotator', 'annotator_2', 'status', 'measure', 'value', 'numerator',
  'denominator', 'warning'] as const;
/** Written by the app itself, so never a formula, also when negative. */
const NUMBERS: string[] = ['value', 'numerator', 'denominator'];

/** A spreadsheet runs a cell starting with one of these as a formula. */
const guarded = (value: string): string => (/^[=+\-@\t\r\n＝＋－＠]/.test(value) ? `'${value}` : value);
const quoted = (value: string): string => (/[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);

/** With a byte order mark, without which Excel does not read Japanese. */
function toText<C extends string>(columns: readonly C[], rows: Record<C, string>[]): string {
  const lines = [columns.join(','), ...rows.map((row) =>
    columns.map((c) => quoted(NUMBERS.includes(c) ? row[c] : guarded(row[c]))).join(','))];
  return `\uFEFF${lines.map((line) => `${line}\r\n`).join('')}`;
}

export const toCsv = (rows: AnswerRow[]): string => toText(ANSWER_COLUMNS, rows);

/** Four decimals, or empty for n/a. Adding 0 turns -0 into 0. */
const decimal = (value: number | null): string => (value === null ? '' : (Math.round(value * 1e4) / 1e4 + 0).toFixed(4));
type Measured = [measure: string, value: string, numerator: string, denominator: string];
const ratio = (measure: string, { yes, total }: Ratio): Measured =>
  [measure, decimal(total ? yes / total : null), String(yes), String(total)];
const counted = (measure: string, n: number): Measured => [measure, String(n), '', ''];
const agreed = (name: string, { items, agreed: same, kappa }: Agreement): Measured[] =>
  [ratio(`${name}_agreement`, { yes: same, total: items }), [`${name}_kappa`, decimal(kappa), '', '']];

/** Every number of the Combine page: one line for each, of a person or of a pair. */
export function toScoresCsv(scores: GraphScore[]): string {
  const rows = scores.flatMap((g) => {
    const row = (kind: 'score' | 'agreement', annotator: string, second: string, status: string, warnings: string[]) => {
      const warning = [...new Set(warnings)].join(' ');
      return ([measure, value, numerator, denominator]: Measured) => ({ graph: g.name, fingerprint: g.fingerprint, row: kind,
        annotator, annotator_2: second, status, measure, value, numerator, denominator, warning });
    };
    const warned = (name: string): string[] => g.annotators.find((a) => a.annotator === name)!.warnings;
    return [
      ...g.annotators.flatMap(({ annotator, status, files, differed, warnings, screens: s, transitions: t }) => [
        ratio('transition_precision', t.precision), ratio('origin_exists', t.origin),
        ratio('destination_exists', t.destination), ratio('actions_correct', t.actions), ratio('screen_precision', s.precision),
        counted('cannot_verify_transitions', t.cannotVerify), counted('cannot_access_screens', s.cannotAccess),
        counted('unanswered_transitions', t.unanswered), counted('unanswered_screens', s.unanswered),
        counted('screens_without_right_unit', s.noUnit), counted('transitions', g.transitions), counted('screens', g.screens),
        counted('files', files), counted('answers_different', differed),
      ].map(row('score', annotator, '', status, warnings))),
      ...g.pairs.flatMap((p) => [...agreed('transition', p.verdict), ...agreed('exists', p.exists)]
        .map(row('agreement', p.a, p.b, '', [...warned(p.a), ...warned(p.b)]))),
    ];
  });
  return toText(SCORE_COLUMNS, rows);
}
