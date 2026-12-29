// How a score is written. With nothing to compute it from, it is "n/a", never 0.
import type { Agreement, Ratio } from '../core/scores';

/** "82% (41 of 50)". Only all of them is 100% and only none of them 0%. */
export function percent({ yes, total }: Ratio): string {
  if (!total) return 'n/a';
  const rounded = Math.round((100 * yes) / total);
  const shown = yes < total && rounded === 100 ? 99 : yes > 0 && rounded === 0 ? 1 : rounded;
  return `${shown}% (${yes} of ${total})`;
}

export const agreed = ({ items, agreed: same }: Agreement): string => percent({ yes: same, total: items });

export function kappaText({ kappa }: Agreement): string {
  if (kappa === null) return 'n/a';
  // adding 0 turns -0 into 0
  const rounded = Math.round(kappa * 100) / 100 + 0;
  return (kappa < 1 && rounded === 1 ? 0.99 : rounded).toFixed(2);
}
