import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { progress } from '../../src/core/answers';
import { Store } from '../../src/core/store';
import { actions, graph, screens, site } from './make';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'tda-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const load = () => new Store(dir).load();
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const write = (name: string, text: string) => writeFileSync(join(dir, name), text);
const g = (over = {}) => graph({ fingerprint: 'aa', ...over });

describe('Store', () => {
  it('starts empty, also when the folder does not exist yet', () => {
    expect(new Store(join(dir, 'new')).load()).toEqual({ annotator: '', sites: [], graphs: [], damaged: [] });
  });

  it('keeps the annotator, sites and one file per graph', () => {
    const store = new Store(join(dir, 'new'));
    store.setAnnotator('Ann');
    store.saveSite(site());
    store.saveSite(site({ id: 's2', name: 'other' }));
    store.saveSite(site({ baseUrl: 'http://moved' }));
    store.saveGraph(g());
    store.saveGraph(g({ fingerprint: 'bb', importedAt: '2025-01-01T00:00:00Z' }));
    const state = new Store(join(dir, 'new')).load();
    expect(state.annotator).toBe('Ann');
    expect(state.sites.map((s) => [s.id, s.baseUrl])).toEqual([['s1', 'http://moved'], ['s2', 'http://shop.test']]);
    expect(state.graphs.map((x) => x.fingerprint)).toEqual(['bb', 'aa']);
    expect(readdirSync(join(dir, 'new', 'graphs')).sort()).toEqual(['aa.json', 'bb.json']);
    expect(existsSync(join(dir, 'new', 'sites.json'))).toBe(true);
    expect(existsSync(join(dir, 'new', 'settings.json'))).toBe(true);
  });

  it('can save without loading first and leaves no temporary file', () => {
    new Store(dir).saveGraph(g());
    new Store(dir).saveGraph(g({ name: 'again' }));
    expect(readdirSync(join(dir, 'graphs')).sort()).toEqual(['aa.json', 'aa.json.bak']);
  });

  it('finds screens and answers again after loading', () => {
    new Store(dir).saveGraph(g({ screens: screens({ '/a': 'yes', '/b': 'yes' }), answers: { 0: actions('yes') } }));
    const [loaded] = load().graphs;
    expect(loaded.answers[0].actions).toBe('yes');
    expect(progress(loaded)).toEqual({ done: 1, total: 1 });
  });

  it('keeps one previous version', () => {
    for (const name of ['one', 'two', 'three']) new Store(dir).saveGraph(g({ name }));
    expect(JSON.parse(read('graphs/aa.json.bak')).name).toBe('two');
    expect(load().graphs[0].name).toBe('three');
  });

  it('survives a crash in the middle of a save', () => {
    new Store(dir).saveGraph(g({ name: 'one' }));
    write('graphs/aa.json.tmp', '{"finger');
    expect(load()).toMatchObject({ graphs: [{ name: 'one' }], damaged: [] });
    new Store(dir).saveGraph(g({ name: 'two' }));
    expect(load()).toMatchObject({ graphs: [{ name: 'two' }], damaged: [] });
  });

  it('reports and skips a graph file not named after its fingerprint', () => {
    new Store(dir).saveGraph(g({ name: 'one' }));
    write('graphs/aa - Copy.json', read('graphs/aa.json'));
    const state = load();
    expect(state.graphs.map((x) => x.fingerprint)).toEqual(['aa']);
    expect(state.damaged).toEqual(['graphs/aa - Copy.json']);
  });

  it('loads the previous version of a damaged file, and reports it', () => {
    const store = new Store(dir);
    store.saveGraph(g({ name: 'one' }));
    store.saveGraph(g({ name: 'two' }));
    write('graphs/aa.json', '{"finger');
    const state = load();
    expect(state.graphs.map((x) => x.name)).toEqual(['one']);
    expect(state.damaged).toEqual(['graphs/aa.json']);
    expect(read('graphs/aa.json')).toBe('{"finger');
  });

  it('loads the previous version when the main file is gone', () => {
    const store = new Store(dir);
    store.saveGraph(g({ name: 'one' }));
    store.saveGraph(g({ name: 'two' }));
    rmSync(join(dir, 'graphs/aa.json'));
    expect(load().graphs.map((x) => x.name)).toEqual(['one']);
  });

  it('reports a damaged backup whose main file is gone', () => {
    new Store(dir).saveGraph(g());
    rmSync(join(dir, 'graphs/aa.json'));
    write('graphs/aa.json.bak', 'broken');
    expect(load()).toMatchObject({ graphs: [], damaged: ['graphs/aa.json.bak'] });
  });

  it('loads the rest when files are damaged', () => {
    const store = new Store(dir);
    store.setAnnotator('Ann');
    store.saveGraph(g());
    write('graphs/bad.json', 'nonsense');
    write('graphs/shape.json', '{"fingerprint":"shape"}');
    write('graphs/null.json', 'null');
    mkdirSync(join(dir, 'graphs/folder.json'));
    write('sites.json', '{}');
    const state = load();
    expect(state.annotator).toBe('Ann');
    expect(state.graphs.map((x) => x.fingerprint)).toEqual(['aa']);
    expect(state.sites).toEqual([]);
    expect(state.damaged.sort()).toEqual(
      ['graphs/bad.json', 'graphs/folder.json', 'graphs/null.json', 'graphs/shape.json', 'sites.json']);
    expect(read('graphs/bad.json')).toBe('nonsense');
  });

  it('never overwrites a damaged file or its good backup when saving', () => {
    const store = new Store(dir);
    store.saveSite(site());
    store.saveSite(site({ id: 's2' }));
    write('sites.json', 'broken');
    store.saveSite(site({ id: 's3' }));
    // s1 came from the backup, which is still the good one
    expect(load().sites.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(JSON.parse(read('sites.json.bak')).map((s: { id: string }) => s.id)).toEqual(['s1']);
    const kept = readdirSync(dir).filter((f) => f.startsWith('sites.json.damaged-'));
    expect(kept.map(read)).toEqual(['broken']);
  });

  it('reads files saved with a BOM', () => {
    write('settings.json', '\uFEFF{"annotator":"Ann"}');
    expect(load()).toMatchObject({ annotator: 'Ann', damaged: [] });
  });

  it('refuses a fingerprint that is not a file name', () => {
    expect(() => new Store(dir).saveGraph(g({ fingerprint: '../x' }))).toThrow(/fingerprint/);
  });
});
