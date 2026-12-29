import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Library } from '../../src/core/library';
import { Store } from '../../src/core/store';
import { transition } from './make';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tda-lib-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = () => new Library(new Store(dir));
const file = (relPath: string, origin = '/a') => ({ relPath, text: JSON.stringify([transition(origin)]) });
const ask = (row: { fingerprint: string; name: string; siteName: string }, baseUrl = 'http://shop.test') =>
  ({ fingerprint: row.fingerprint, name: row.name, siteName: row.siteName, baseUrl });

/** A library with one imported graph called "shop". */
function withShop() {
  const lib = open();
  const [row] = lib.plan([file('shop.json')]);
  lib.importRows([ask(row)]);
  return { lib, fp: row.fingerprint };
}

describe('importRows', () => {
  it('stores the graph with the transitions main read itself', () => {
    const lib = open();
    const [row] = lib.plan([file('shop.json')]);
    const forged = { ...ask(row), transitions: [transition('/evil')] };
    expect(lib.importRows([forged])).toEqual([{ fingerprint: row.fingerprint, ok: true, message: 'imported' }]);
    const stored = new Store(dir).load();
    expect(stored.graphs[0].transitions[0].origin).toBe('/a');
    expect(stored.graphs[0]).toMatchObject({ name: 'shop', status: 'todo', hidden: false, skipReason: '' });
    expect(stored.sites).toMatchObject([{ name: 'shop', baseUrl: 'http://shop.test' }]);
    expect(stored.graphs[0].siteId).toBe(stored.sites[0].id);
  });

  it('makes one site out of rows with the same address', () => {
    const lib = open();
    const rows = lib.plan([file('one.json', '/1'), file('two.json', '/2')]);
    lib.importRows([ask(rows[0]), ask(rows[1], 'HTTP://shop.test/')]);
    const { sites, graphs } = lib.state();
    expect(sites).toHaveLength(1);
    expect(new Set(graphs.map((g) => g.siteId))).toEqual(new Set([sites[0].id]));
  });

  it.each([
    ['an unknown fingerprint', { fingerprint: 'nope' }, 'choose the folder or files again'],
    ['a bad address', { baseUrl: 'file:///x' }, 'must start with http://'],
    ['an empty name', { name: '' }, 'type a name'],
    ['a name that is not text', { name: 5 }, 'choose the folder or files again'],
  ])('refuses %s', (_what, over, says) => {
    const lib = open();
    const [row] = lib.plan([file('shop.json')]);
    const [result] = lib.importRows([{ ...ask(row), ...over } as never]);
    expect(result.ok).toBe(false);
    expect(result.message).toContain(says);
    expect(lib.state().graphs).toEqual([]);
  });

  it('refuses a taken name and a graph that is already in the list, and goes on', () => {
    const { lib, fp } = withShop();
    const rows = lib.plan([file('shop.json'), file('x.json', '/x'), file('y.json', '/y')]);
    const results = lib.importRows([ask(rows[0]), ask({ ...rows[1], name: 'shop' }), ask(rows[2])]);
    expect(results.map((r) => r.ok)).toEqual([false, false, true]);
    expect(results[0].message).toContain('already in my list');
    expect(results[1].message).toContain('already called "shop"');
    expect(lib.state().graphs.map((g) => g.fingerprint)).toContain(fp);
  });

  it('restores a removed graph and keeps its answers', () => {
    const { lib, fp } = withShop();
    lib.updateGraph(fp, { hidden: true });
    const stored = new Store(dir).load().graphs[0];
    new Store(dir).saveGraph({ ...stored, screens: { '/a': { exists: 'yes', note: '' } } });
    const again = open();
    const [row] = again.plan([file('renamed.json')]);
    expect(row.result).toBe('restore_hidden');
    expect(again.importRows([ask(row, '')])[0]).toMatchObject({ ok: true, message: 'restored to my list' });
    expect(new Store(dir).load().graphs[0]).toMatchObject({ name: 'shop', hidden: false, screens: { '/a': { exists: 'yes' } } });
  });
});

describe('updateGraph', () => {
  it('saves allowed fields', () => {
    const { lib, fp } = withShop();
    lib.updateGraph(fp, { status: 'skipped', skipReason: 'too long' });
    expect(new Store(dir).load().graphs[0]).toMatchObject({ status: 'skipped', skipReason: 'too long' });
  });

  it.each([
    [{ transitions: [] }], [{ answers: {} }], [{ status: 'finished' }], [{ hidden: 'yes' }], [{ name: '  ' }],
    [{ skipReason: 3 }], [null], [[]],
  ])('refuses %j', (patch) => {
    const { lib, fp } = withShop();
    expect(() => lib.updateGraph(fp, patch as never)).toThrow();
    expect(new Store(dir).load().graphs[0]).toMatchObject({ name: 'shop', status: 'todo', hidden: false });
  });

  it('refuses an unknown fingerprint', () => {
    expect(() => withShop().lib.updateGraph('../sites', { hidden: true })).toThrow(/not in your list/);
  });
});

describe('updateSite', () => {
  it('saves a new address in its normal form', () => {
    const { lib } = withShop();
    lib.updateSite({ ...lib.state().sites[0], baseUrl: 'http://Other.test/' });
    expect(new Store(dir).load().sites[0].baseUrl).toBe('http://other.test');
  });

  it('names the website that already has the address', () => {
    const { lib } = withShop();
    const [row] = lib.plan([file('wiki.json', '/w')]);
    lib.importRows([ask(row, 'http://wiki.test')]);
    expect(() => lib.updateSite({ ...lib.state().sites[0], baseUrl: 'http://wiki.test' })).toThrow('belongs to "wiki"');
  });

  it.each([
    [{ id: 'unknown' }], [{ baseUrl: 'file:///x' }], [{ name: '' }], [{ examples: { a: 1 } }], [{ startStates: [{}] }],
  ])('refuses %j', (over) => {
    const { lib } = withShop();
    expect(() => lib.updateSite({ ...lib.state().sites[0], ...over } as never)).toThrow();
    expect(new Store(dir).load().sites[0].baseUrl).toBe('http://shop.test');
  });
});

describe('starting states', () => {
  const step = (over = {}) => ({ label: '', kind: 'click' as const, role: 'button', selector: '#a', name: 'Cart, empty', visibleText: '2',
    url: 'http://shop.test/', ...over });

  it('names the steps itself and keeps the start relative to the address', () => {
    const { lib } = withShop();
    const { id } = lib.state().sites[0];
    const steps = [step(), step({ visibleText: 'Add', extra: 1 }), step({ name: '' }), step({ name: '', role: '' })];
    expect(lib.saveStartState(id, ' Two items ', steps).startStates).toHaveLength(1);
    lib.updateSite({ ...lib.state().sites[0], baseUrl: 'http://other.test' });
    const [saved] = new Store(dir).load().sites[0].startStates;
    expect(saved).toMatchObject({ name: 'Two items', startUrl: '/' });
    expect(saved.steps.map((s) => s.label)).toEqual(['Cart, empty', 'Add', 'button', 'element']);
    expect(saved.steps[1]).not.toHaveProperty('extra');
    expect(lib.removeStartState(id, 'Two items').startStates).toEqual([]);
    expect(new Store(dir).load().sites[0].startStates).toEqual([]);
  });

  it('refuses a name that is taken or empty, no steps, and a start elsewhere', () => {
    const { lib } = withShop();
    const [site] = lib.state().sites;
    lib.saveStartState(site.id, 'a', [step()]);
    expect(() => lib.saveStartState(site.id, 'a', [step()])).toThrow('already a starting state called "a"');
    expect(() => lib.saveStartState(site.id, ' ', [step()])).toThrow('needs a name');
    expect(() => lib.saveStartState(site.id, 'b', [])).toThrow('no steps');
    expect(() => lib.updateSite({ ...site, startStates: [{ name: 'c', startUrl: 'http://evil.test/', steps: [] }] })).toThrow();
  });
});

describe('answers', () => {
  const answer = { actions: 'no', reasons: ['bad_label', 'bad_label'], note: 'n', correctedPath: [], updatedAt: '' };

  it('saves a screen answer and starts the graph', () => {
    const { lib, fp } = withShop();
    lib.updateGraph(fp, { status: 'skipped', skipReason: 'long' });
    expect(lib.answerScreen(fp, '/a', { exists: 'yes', granularity: 'too_broad', note: '' }))
      .toEqual({ status: 'in_progress', skipReason: '' });
    expect(new Store(dir).load().graphs[0]).toMatchObject({ status: 'in_progress', skipReason: '',
      screens: { '/a': { exists: 'yes', granularity: 'too_broad', note: '' } } });
  });

  it('keeps a finished graph finished', () => {
    const { lib, fp } = withShop();
    lib.updateGraph(fp, { status: 'done' });
    expect(lib.answerScreen(fp, '/a', { exists: 'yes', note: '' }).status).toBe('done');
  });

  it('keeps the unit only for a screen that exists, and reasons only for a no', () => {
    const { lib, fp } = withShop();
    lib.answerScreen(fp, '/a', { exists: 'redirect', granularity: 'correct', note: '' });
    expect(lib.graph(fp).screens['/a']).toEqual({ exists: 'redirect', note: '' });
    lib.answerTransition(fp, 0, answer);
    expect(lib.graph(fp).answers[0]).toMatchObject({ actions: 'no', reasons: ['bad_label'], note: 'n' });
    expect(Date.parse(lib.graph(fp).answers[0].updatedAt)).not.toBeNaN();
    lib.answerTransition(fp, 0, { ...answer, actions: 'yes' });
    expect(lib.graph(fp).answers[0].reasons).toEqual([]);
  });

  const step = { label: 'Cart', kind: 'click', role: 'link', selector: '#cart', name: 'Cart, empty', visibleText: '2', url: 'http://shop.test/a' };

  it('saves a corrected path next to the graph, and only the known parts of a step', () => {
    const { lib, fp } = withShop();
    const before = structuredClone(lib.graph(fp).transitions);
    lib.answerTransition(fp, 0, { ...answer, actions: undefined, correctedPath: [{ ...step, value: 'typed' }] });
    const saved = new Store(dir).load().graphs[0];
    expect(saved.answers[0].correctedPath).toEqual([step]);
    expect(saved.answers[0].actions).toBeUndefined();
    expect(saved.transitions).toEqual(before);
  });

  it('keeps what is known about how a path was recorded, as long as there is a path', () => {
    const { lib, fp } = withShop();
    const known = { pathReached: 'unsure', pathByHand: true };
    lib.answerTransition(fp, 0, { ...answer, correctedPath: [step], ...known });
    expect(new Store(dir).load().graphs[0].answers[0]).toMatchObject(known);
    lib.answerTransition(fp, 0, { ...answer, correctedPath: [step], pathReached: undefined, pathByHand: false });
    expect(lib.graph(fp).answers[0]).not.toHaveProperty('pathReached');
    expect(lib.graph(fp).answers[0].pathByHand).toBe(false);
    lib.answerTransition(fp, 0, { ...answer, ...known });
    expect(lib.graph(fp).answers[0]).not.toHaveProperty('pathReached');
    expect(lib.graph(fp).answers[0]).not.toHaveProperty('pathByHand');
    for (const bad of [{ pathReached: 'maybe' }, { pathReached: true }, { pathByHand: 'yes' }]) {
      expect(() => lib.answerTransition(fp, 0, { ...answer, correctedPath: [step], ...bad })).toThrow('not a valid answer');
    }
  });

  it.each([{ label: '2' }, { label: '' }, { kind: 'eval' }, { url: 'file:///x' }, { selector: '' }, { name: undefined }])('refuses a step with %j', (over) => {
    const { lib, fp } = withShop();
    expect(() => lib.answerTransition(fp, 0, { ...answer, correctedPath: [{ ...step, ...over }] })).toThrow();
  });

  it('refuses what is not an answer, or not in the graph', () => {
    const { lib, fp } = withShop();
    const refused = [
      () => lib.answerScreen(fp, '/zzz', { exists: 'yes', note: '' }),
      () => lib.answerScreen(fp, '/a', { exists: 'maybe', note: '' }),
      () => lib.answerScreen(fp, '/a', { exists: 'yes' }),
      () => lib.answerScreen(fp, '/a', { exists: 'yes', granularity: 'x', note: '' }),
      () => lib.answerScreen('nope', '/a', { note: '' }),
      () => lib.answerTransition(fp, 1, answer),
      () => lib.answerTransition(fp, 'length', answer),
      () => lib.answerTransition(fp, 0, { ...answer, actions: 'maybe' }),
      () => lib.answerTransition(fp, 0, { ...answer, reasons: ['x'] }),
      () => lib.answerTransition(fp, 0, { ...answer, correctedPath: [{}] }),
    ];
    for (const call of refused) expect(call).toThrow();
    expect(new Store(dir).load().graphs[0]).toMatchObject({ status: 'todo', screens: {}, answers: {} });
  });

  it('a view suggests answers from the other graphs in the list, not from removed ones', () => {
    const { lib, fp } = withShop();
    const [row] = lib.plan([{ relPath: 'two.json', text: JSON.stringify([transition('/a', '/new')]) }]);
    lib.importRows([ask({ ...row, siteName: 'shop' })]);
    lib.answerScreen(fp, '/a', { exists: 'yes', note: '' });
    expect(lib.view(row.fingerprint)).toMatchObject({ graph: { name: 'two' }, site: { name: 'shop' },
      suggestions: { '/a': { answer: { exists: 'yes', note: '' }, from: 'shop' } } });
    lib.updateGraph(fp, { hidden: true });
    expect(lib.view(row.fingerprint).suggestions).toEqual({});
  });
});

describe('annotator and state', () => {
  it('trims and keeps the name, and refuses an empty one', () => {
    open().setAnnotator('  Aki ');
    expect(open().state().annotator).toBe('Aki');
    expect(() => open().setAnnotator(' ')).toThrow();
  });

  it('says whether a graph has any answer', () => {
    const { lib } = withShop();
    expect(lib.state().graphs[0].started).toBe(false);
    const stored = new Store(dir).load().graphs[0];
    new Store(dir).saveGraph({ ...stored, screens: { '/a': { note: 'x' } } });
    expect(open().state().graphs[0].started).toBe(true);
  });

  it('sends progress, not transitions, to the window', () => {
    const [g] = withShop().lib.state().graphs;
    expect(g).toMatchObject({ done: 0, total: 1 });
    expect(g).not.toHaveProperty('transitions');
  });
});

describe('toExport', () => {
  it('gives the named graphs, or all that are neither removed nor skipped', () => {
    const lib = open();
    lib.setAnnotator('Aki');
    lib.importRows(lib.plan([file('a.json'), file('b.json', '/c'), file('c.json', '/d')]).map((row) => ask(row)));
    const [a, b, c] = lib.state().graphs.map((g) => g.fingerprint);
    lib.updateGraph(b, { status: 'skipped' });
    lib.updateGraph(c, { hidden: true });
    expect(lib.toExport(null).graphs.map((g) => g.fingerprint)).toEqual([a]);
    expect(lib.toExport([b, c, c]).graphs.map((g) => g.fingerprint)).toEqual([b, c]);
    expect(lib.toExport(null)).toMatchObject({ annotator: 'Aki', sites: [{ name: 'a' }] });
    expect(() => lib.toExport(['nope'])).toThrow('not in your list');
    expect(() => lib.toExport('all')).toThrow();
    lib.updateGraph(a, { status: 'skipped' });
    expect(() => lib.toExport(null)).toThrow('no graphs to export');
  });
});

describe('installation id', () => {
  const stored = () => JSON.parse(readFileSync(join(dir, 'settings.json'), 'utf8'));

  it('is made once and kept when the name changes', () => {
    open().setAnnotator('Aki');
    const { installationId } = stored();
    expect(installationId).toMatch(/^[0-9a-f-]{36}$/);
    open().setAnnotator('Sato');
    expect(stored()).toEqual({ version: 1, annotator: 'Sato', installationId });
  });

  it('is made at the first export for a name saved before there was one', () => {
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ annotator: 'Aki' }));
    const lib = open();
    lib.importRows(lib.plan([file('a.json')]).map((row) => ask(row)));
    const { installation } = lib.toExport(null);
    expect(installation).toMatch(/^[0-9a-f-]{36}$/);
    expect(stored()).toEqual({ version: 1, annotator: 'Aki', installationId: installation });
    expect(open().toExport(null).installation).toBe(installation);
  });
});

describe('a website that is missing from the saved data', () => {
  const withoutSites = (text: string | null = null) => {
    for (const name of ['sites.json', 'sites.json.bak']) rmSync(join(dir, name), { force: true });
    if (text !== null) writeFileSync(join(dir, 'sites.json'), text);
  };

  it('is made again at the start from what its graphs keep', () => {
    const { lib, fp } = withShop();
    const [{ id }] = lib.state().sites;
    withoutSites('broken');
    const again = open();
    expect(again.state()).toMatchObject({ damaged: ['sites.json'],
      sites: [{ id, name: 'shop', baseUrl: 'http://shop.test', examples: {}, startStates: [] }] });
    expect(again.view(fp).site.id).toBe(id);
    expect(again.toExport(null).graphs).toHaveLength(1);
    // and is saved, with the damaged file set aside
    expect(new Store(dir).load()).toMatchObject({ sites: [{ id }], damaged: [] });
  });

  it('has the address and name of its last change, in every graph', () => {
    const lib = open();
    lib.importRows(lib.plan([file('one.json', '/1'), file('two.json', '/2')]).map((row) => ask(row)));
    lib.updateSite({ ...lib.state().sites[0], name: 'store', baseUrl: 'http://www.shop.test' });
    withoutSites();
    for (const g of new Store(dir).load().graphs) expect(g.site).toMatchObject({ name: 'store', baseUrl: 'http://www.shop.test' });
    // a graph that was not reached by the change does not win
    const [first] = new Store(dir).load().graphs;
    for (const [i, g] of new Store(dir).load().graphs.entries()) {
      if (i === 1) new Store(dir).saveGraph({ ...g, site: { id: g.siteId, name: 'shop', baseUrl: 'http://shop.test' } });
    }
    expect(open().site(first.siteId)).toMatchObject({ baseUrl: 'http://www.shop.test', former: ['http://shop.test'] });
  });

  it('is kept in graphs from before that on their next save', () => {
    const { lib, fp } = withShop();
    const { site: _, ...old } = lib.graph(fp);
    new Store(dir).saveGraph(old);
    open().answerScreen(fp, '/a', { exists: 'yes', note: '' });
    withoutSites();
    expect(open().view(fp).site.baseUrl).toBe('http://shop.test');
  });

  it('is not made from nonsense, which does not stop the app either', () => {
    const { lib, fp } = withShop();
    withoutSites();
    for (const site of [5, { id: 'other', name: 'x', baseUrl: 'http://x.test' }, { id: lib.graph(fp).siteId, name: 'x', baseUrl: 'file:///x' }]) {
      new Store(dir).saveGraph({ ...lib.graph(fp), site: site as never });
      expect(open().state()).toMatchObject({ sites: [], graphs: [{ name: 'shop' }] });
    }
  });
});

describe('a changed address', () => {
  it('is remembered, so that older paths still belong to the website', () => {
    const { lib } = withShop();
    const change = (baseUrl: string) => { lib.updateSite({ ...lib.state().sites[0], former: ['http://forged.test'], baseUrl }); };
    change('http://shop.test');
    expect(lib.state().sites[0].former).toBeUndefined();
    change('https://www.shop.test');
    change('https://www.shop.test');
    expect(new Store(dir).load().sites[0].former).toEqual(['http://shop.test']);
    change('http://shop.test');
    expect(new Store(dir).load().sites[0]).toMatchObject({ baseUrl: 'http://shop.test', former: ['https://www.shop.test'] });
  });

  it('is told to whoever shows the website', () => {
    const { lib } = withShop();
    const told: string[] = [];
    lib.onSiteChange = (site, moved) => { told.push(`${site.baseUrl} ${moved}`); };
    lib.updateSite({ ...lib.state().sites[0], name: 'store' });
    lib.updateSite({ ...lib.state().sites[0], baseUrl: 'http://other.test' });
    expect(told).toEqual(['http://shop.test false', 'http://other.test true']);
  });
});
