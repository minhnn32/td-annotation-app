import { describe, expect, it } from 'vitest';
import { agreement, scoreAnnotator, scorePair } from '../../src/core/scores';
import { AKI, AKI_SCORES, BEN, BEN_SCORES, PAIR, TRANSITIONS } from './example';
import { actions, graph, screens, transition } from './make';

describe('scores', () => {
  it('match the example worked out by hand', () => {
    expect(scoreAnnotator(AKI)).toEqual(AKI_SCORES);
    expect(scoreAnnotator(BEN)).toEqual(BEN_SCORES);
  });

  it('count every transition exactly once', () => {
    for (const marked of [AKI, BEN]) {
      const t = scoreAnnotator(marked).transitions;
      expect(t.correct + t.wrong + t.cannotVerify + t.unanswered).toBe(TRANSITIONS.length);
    }
  });

  it('have nothing to divide by when nothing is answered', () => {
    const s = scoreAnnotator(graph());
    expect(s.transitions).toMatchObject({ precision: { yes: 0, total: 0 }, unanswered: 1, actions: { yes: 0, total: 0 } });
    expect(s.screens).toMatchObject({ precision: { yes: 0, total: 0 }, unanswered: 2 });
  });

  it('count a screen without an answer to "Right unit?" as unanswered, not as wrong', () => {
    const s = scoreAnnotator(graph({ screens: screens({ '/a': 'yes', '/b': 'yes' }) }));
    expect(s.screens).toEqual({ precision: { yes: 0, total: 0 }, cannotAccess: 0, unanswered: 2, noUnit: 2 });
    // the transition does not ask about the unit
    expect(s.transitions.origin).toEqual({ yes: 1, total: 1 });
  });

  it('leave can\'t check out of precision and count it', () => {
    const s = scoreAnnotator(graph({ screens: screens({ '/a': 'cannot_access', '/b': 'yes' }) }));
    expect(s.transitions).toMatchObject({ precision: { yes: 0, total: 0 }, cannotVerify: 1,
      origin: { yes: 0, total: 0 }, destination: { yes: 1, total: 1 } });
    expect(s.screens).toMatchObject({ cannotAccess: 1, precision: { yes: 0, total: 0 } });
  });

  it('count a redirect as not existing', () => {
    const s = scoreAnnotator(graph({ screens: screens({ '/a': 'yes', '/b': 'redirect' }), answers: { 0: actions('yes') } }));
    expect(s.transitions).toMatchObject({ precision: { yes: 0, total: 1 }, wrong: 1, actions: { yes: 0, total: 0 } });
  });
});

describe('agreement between two people', () => {
  it('matches the example worked out by hand', () => {
    expect(scorePair('Aki', AKI, 'Ben', BEN)).toEqual(PAIR);
  });

  it("is the textbook kappa", () => {
    // observed 4/6, chance (4/6)(2/6) + (2/6)(4/6) = 16/36, kappa 0.4
    const pairs = [['y', 'y'], ['y', 'n'], ['n', 'n'], ['y', 'y'], ['n', 'n'], ['y', 'n']] as [string, string][];
    expect(agreement(pairs)).toEqual({ items: 6, agreed: 4, kappa: 0.4 });
    expect(agreement([['y', 'n'], ['n', 'y']]).kappa).toBe(-1);
  });

  it('has no kappa without items, or when both used one same answer throughout', () => {
    expect(agreement([])).toEqual({ items: 0, agreed: 0, kappa: null });
    expect(agreement([['y', 'y'], ['y', 'y']])).toEqual({ items: 2, agreed: 2, kappa: null });
    // different answers throughout is not undefined: chance agreement is 0
    expect(agreement([['y', 'n'], ['y', 'n']]).kappa).toBe(0);
  });

  it('only counts what both answered', () => {
    const t = [transition(), transition('/a', '/c')];
    const x = graph({ transitions: t, screens: screens({ '/a': 'yes', '/b': 'error_page' }) });
    const y = graph({ transitions: t, screens: screens({ '/a': 'yes', '/c': 'error_page' }) });
    expect(scorePair('x', x, 'y', y)).toEqual({ a: 'x', b: 'y', exists: { items: 1, agreed: 1, kappa: null },
      verdict: { items: 0, agreed: 0, kappa: null } });
  });
});
