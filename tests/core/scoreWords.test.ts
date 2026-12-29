import { describe, expect, it } from 'vitest';
import { agreed, kappaText, percent } from '../../src/renderer/scoreWords';

const kappa = (value: number | null) => kappaText({ items: 1, agreed: 1, kappa: value });

describe('scores in words', () => {
  it('always say how many items they rest on', () => {
    expect(percent({ yes: 41, total: 50 })).toBe('82% (41 of 50)');
    expect(agreed({ items: 3, agreed: 2, kappa: 0 })).toBe('67% (2 of 3)');
  });

  it('are n/a, not 0, when there is nothing to compute from', () => {
    expect(percent({ yes: 0, total: 0 })).toBe('n/a');
    expect(kappa(null)).toBe('n/a');
  });

  it('do not round to all or none', () => {
    expect(percent({ yes: 999, total: 1000 })).toBe('99% (999 of 1000)');
    expect(percent({ yes: 1, total: 1000 })).toBe('1% (1 of 1000)');
    expect(percent({ yes: 0, total: 5 })).toBe('0% (0 of 5)');
    expect(percent({ yes: 5, total: 5 })).toBe('100% (5 of 5)');
    expect(kappa(0.999)).toBe('0.99');
  });

  it('write kappa with two decimals', () => {
    expect([kappa(0.375), kappa(1), kappa(0), kappa(-0.001), kappa(-1)]).toEqual(['0.38', '1.00', '0.00', '0.00', '-1.00']);
  });
});
