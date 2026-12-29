// A recorded path as one line of text, on the annotation page and in the CSV.
import type { Step, StepKind } from './types';

export const KIND: Record<StepKind, string> = { click: 'Click', hover: 'Hover', fill: 'Fill in', submit: 'Press Enter in' };

export const pathText = (path: string[]): string => path.join(' › ');
/** Most steps are clicks, so only the others say what they are. */
export const stepsText = (steps: Step[]): string =>
  pathText(steps.map(({ kind, label }) => (kind === 'click' ? label : `${KIND[kind]} ${label}`)));
