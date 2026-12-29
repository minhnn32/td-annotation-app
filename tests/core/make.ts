import type { Graph, ScreenExists, Site, Transition, Ync } from '../../src/core/types';

export const transition = (origin = '/a', destination = '/b', extra: Record<string, unknown> = {}): Transition => ({
  role: 'user', origin, destination, relation: 'ボタンクリック', label: 'Go', provenance: 'confirmed',
  paths: [['Go']], evidence: ['a.js:1'], cause: '', ...extra,
});

export const graph = (over: Partial<Graph> = {}): Graph => ({
  fingerprint: 'f1', name: 'shop', siteId: 's1', importedAt: '2026-01-01T00:00:00Z',
  transitions: [transition()], status: 'todo', skipReason: '', hidden: false, screens: {}, answers: {}, ...over,
});

export const site = (over: Partial<Site> = {}): Site => ({
  id: 's1', name: 'shop', baseUrl: 'http://shop.test', examples: {}, startStates: [], ...over,
});

export const screens = (map: Record<string, ScreenExists>): Graph['screens'] =>
  Object.fromEntries(Object.entries(map).map(([path, exists]) => [path, { exists, note: '' }]));

export const actions = (a: Ync) => ({ actions: a, reasons: [], note: '', correctedPath: [], updatedAt: 'now' });
