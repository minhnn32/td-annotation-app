import { describe, expect, it } from 'vitest';
import { actionsAsked, firstUnanswered, progress, screenToYnc, suggestScreens, verdict } from '../../src/core/answers';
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

describe('progress and firstUnanswered', () => {
  const g = graph({
    transitions: [transition('/a', '/b'), transition('/b', '/c'), transition('/a', '/x')],
    screens: screens({ '/a': 'yes', '/b': 'yes', '/x': 'error_page' }),
    answers: { 0: actions('yes') },
  });

  it('counts the rows with a verdict', () => {
    expect(progress(g)).toEqual({ done: 2, total: 3 });
    expect(firstUnanswered(g)).toBe(1);
  });

  it('is null when all rows have one', () => {
    expect(firstUnanswered(row('yes', 'yes', 'yes'))).toBeNull();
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
