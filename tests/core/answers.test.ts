import { describe, expect, it } from 'vitest';
import { actionsAsked, displayOrder, needsName, nextUnanswered, progress, screenToYnc, suggestedName, suggestScreens,
  verdict } from '../../src/core/answers';
import type { ScreenExists, Ync } from '../../src/core/types';
import { actions, graph, screens, transition } from './make';

const row = (a?: ScreenExists, b?: ScreenExists, act?: Ync) => {
  const map: Record<string, ScreenExists> = {};
  if (a) map['/a'] = a;
  if (b) map['/b'] = b;
  return graph({ screens: screens(map), answers: act ? { 0: actions(act) } : {} });
};

describe('screenToYnc', () => {
  it('maps the screen answers', () => {
    const of = (exists: ScreenExists) => screenToYnc({ exists, note: '' });
    expect([of('yes'), of('error_page'), of('redirect'), of('cannot_access')]).toEqual(['yes', 'no', 'no', 'cannot_verify']);
    expect(screenToYnc(undefined)).toBeUndefined();
    expect(screenToYnc({ note: 'x' })).toBeUndefined();
  });
});

describe('needsName', () => {
  it.each(['', '  ', '2', '12 / 30', '$29.99', '×', '☰', '🛒 2', '２'])('%j is not a name', (label) => {
    expect(needsName({ label })).toBe(true);
  });
  it.each(['Cart', 'カート', 'Cart 2', 'A', '4K'])('%j is a name', (label) => {
    expect(needsName({ label })).toBe(false);
  });
});

describe('actionsAsked', () => {
  it('needs both screens to exist', () => {
    expect(actionsAsked(row('yes', 'yes'), 0)).toBe(true);
    expect(actionsAsked(row('yes', 'redirect'), 0)).toBe(false);
    expect(actionsAsked(row('cannot_access', 'yes'), 0)).toBe(false);
    expect(actionsAsked(row('yes'), 0)).toBe(false);
  });
});

describe('verdict', () => {
  it.each([
    ['yes', 'yes', 'yes', 'correct'],
    ['yes', 'yes', 'no', 'wrong'],
    ['yes', 'yes', 'cannot_verify', 'cannot_verify'],
    ['yes', 'yes', undefined, undefined],
    ['error_page', 'yes', undefined, 'wrong'],
    ['yes', 'redirect', undefined, 'wrong'],
    ['cannot_access', 'error_page', undefined, 'wrong'],
    ['cannot_access', 'yes', undefined, 'cannot_verify'],
    ['yes', 'cannot_access', undefined, 'cannot_verify'],
    ['error_page', undefined, undefined, undefined],
    [undefined, 'yes', 'yes', undefined],
    // an actions answer left over from before a screen answer changed does not count
    ['cannot_access', 'yes', 'no', 'cannot_verify'],
  ] as const)('%s, %s, %s: %s', (a, b, act, expected) => {
    expect(verdict(row(a, b, act), 0)).toBe(expected);
  });
});

describe('progress, displayOrder and nextUnanswered', () => {
  // shown grouped by source: 0 and 2 (/a), then 1 and 3 (/b)
  const g = graph({
    transitions: [transition('/a', '/b'), transition('/b', '/c'), transition('/a', '/x'), transition('/b', '/a')],
    screens: screens({ '/a': 'yes', '/b': 'yes', '/x': 'error_page' }),
  });

  it('counts the rows with a verdict', () => {
    expect(progress(g)).toEqual({ done: 1, total: 4 });
  });

  it('keeps the transitions of one source together, in the order they first appear', () => {
    expect(displayOrder(g)).toEqual([0, 2, 1, 3]);
  });

  it('goes on in the order shown and starts again at the top', () => {
    expect(nextUnanswered(g)).toBe(0);
    expect(nextUnanswered(g, 0)).toBe(1);
    expect(nextUnanswered(g, 1)).toBe(3);
    expect(nextUnanswered(g, 3)).toBe(0);
  });

  it('is null when no other row is left', () => {
    expect(nextUnanswered(row('yes', 'yes', 'yes'))).toBeNull();
    expect(nextUnanswered(row(), 0)).toBeNull();
  });
});

describe('suggestScreens', () => {
  const g = graph({
    transitions: [transition('/a', '/b'), transition('/b', '/c')],
    screens: { '/b': { exists: 'yes', note: '' }, '/c': { note: 'look again' } },
  });
  const other = graph({
    fingerprint: 'f2', name: 'swaglabs',
    screens: { ...screens({ '/a': 'redirect', '/b': 'error_page', '/c': 'yes', '/z': 'yes' }) },
  });

  it('suggests answers for screens of this graph that are unanswered here', () => {
    expect(suggestScreens(g, [other])).toEqual({
      '/a': { answer: { exists: 'redirect', note: '' }, from: 'swaglabs' },
      '/c': { answer: { exists: 'yes', note: '' }, from: 'swaglabs' },
    });
  });

  it('ignores other sites, the graph itself and answers without exists', () => {
    expect(suggestScreens(g, [{ ...other, siteId: 's2' }, g])).toEqual({});
    expect(suggestScreens(g, [{ ...other, screens: { '/a': { note: 'n' } } }])).toEqual({});
  });

  it('returns a copy', () => {
    suggestScreens(g, [other])['/a'].answer.note = 'changed';
    expect(other.screens['/a'].note).toBe('');
  });
});

describe('suggestedName', () => {
  it.each([
    ['Cart, 2 items', 'Cart'], ['Cart, empty', 'Cart'], ['Cart (2)', 'Cart'], ['Messages (3 new), 3 unread', 'Messages'], ['Cart,2', 'Cart'],
    ['カート、2点', 'カート'], ['カート（空）', 'カート'], ['カート、空', 'カート'], ['東京、空港', '東京、空港'], ['Name, address and phone', 'Name, address and phone'], ['Help (opens a window)', 'Help (opens a window)'],
    ['Close', 'Close'], ['Over 1,000 lamps', 'Over 1,000 lamps'], ['2 (empty)', ''], ['2', ''], ['', ''],
  ])('%s gives "%s"', (name, suggested) => {
    expect(suggestedName(name)).toBe(suggested);
  });
});
