import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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
    expect(new Store(join(dir, 'new')).load()).toEqual({ annotator: '', installationId: '', sites: [], graphs: [], damaged: [], unusable: [] });
  });

  it('keeps the annotator, sites and one file per graph', () => {
    const store = new Store(join(dir, 'new'));
    store.setAnnotator('Ann', 'id');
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
    store.setAnnotator('Ann', 'id');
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
    expect(JSON.parse(read('sites.json.bak')).sites.map((s: { id: string }) => s.id)).toEqual(['s1']);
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

  // Windows: a virus scanner or a sync tool can hold a file for a moment
  const held = (times: number, code: string) => {
    let calls = 0;
    const rename = (from: string, to: string): void => {
      if (++calls <= times) throw Object.assign(new Error(`${code}: held`), { code });
      renameSync(from, to);
    };
    return { rename, calls: () => calls };
  };

  it('tries again when a file is held for a moment', () => {
    for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
      new Store(dir, held(2, code).rename).setAnnotator(code, 'id');
      expect(load().annotator).toBe(code);
    }
  });

  it('gives up when the file stays held, and at once on another error', () => {
    const always = held(Infinity, 'EPERM');
    expect(() => new Store(dir, always.rename).setAnnotator('Ann', 'id')).toThrow('EPERM');
    expect(always.calls()).toBeGreaterThan(2);
    const full = held(Infinity, 'ENOSPC');
    expect(() => new Store(dir, full.rename).setAnnotator('Ann', 'id')).toThrow('ENOSPC');
    expect(full.calls()).toBe(1);
  });

  // ---- versions ----
  it('writes the version of the format and reads files from before there was one', () => {
    write('settings.json', '{"annotator":"Ann"}');
    write('sites.json', JSON.stringify([site()]));
    mkdirSync(join(dir, 'graphs'));
    write('graphs/aa.json', JSON.stringify(g()));
    const state = load();
    expect(state).toMatchObject({ annotator: 'Ann', sites: [site()], graphs: [g()], damaged: [], unusable: [] });
    const store = new Store(dir);
    store.setAnnotator('Ann', 'id');
    store.saveSite(site({ id: 's2' }));
    store.saveGraph(g());
    for (const name of ['settings.json', 'sites.json', 'graphs/aa.json']) expect(JSON.parse(read(name)).version, name).toBe(1);
    expect(load().sites.map((s) => s.id)).toEqual(['s1', 's2']);
    expect(load().graphs).toEqual([g()]);
  });

  it('neither loads nor writes files of a newer version, nor their backups', () => {
    const store = new Store(dir);
    store.setAnnotator('Ann', 'id');
    store.setAnnotator('Ann', 'id');
    for (let i = 0; i < 2; i++) { store.saveSite(site()); store.saveGraph(g()); }
    const names = ['settings.json', 'sites.json', 'graphs/aa.json'];
    write('settings.json', '{"version":2,"people":["Ann"]}');
    write('sites.json', '{"version":2}');
    write('graphs/aa.json', '{"version":3,"name":"shop","fingerprint":"aa"}');
    const all = () => [...names, ...names.map((n) => `${n}.bak`)].map(read);
    const before = all();

    const later = new Store(dir);
    expect(later.load()).toEqual({ annotator: '', installationId: '', sites: [], graphs: [], damaged: [], unusable: [
      { file: 'graphs/aa.json', why: 'newer', graph: 'shop' }, { file: 'settings.json', why: 'newer' },
      { file: 'sites.json', why: 'newer' }] });
    // also without loading first
    for (const s of [later, new Store(dir)]) {
      expect(() => s.setAnnotator('Bo', 'id')).toThrow('newer version of the app');
      expect(() => s.saveSite(site())).toThrow('newer version of the app');
      expect(() => s.saveGraph(g())).toThrow('newer version of the app');
    }
    expect(all()).toEqual(before);
    expect(readdirSync(dir).filter((f) => /damaged|tmp/.test(f))).toEqual([]);
  });

  it('leaves a newer backup alone when its main file is gone or damaged', () => {
    mkdirSync(join(dir, 'graphs'));
    write('graphs/aa.json.bak', '{"version":2}');
    write('sites.json', 'broken');
    write('sites.json.bak', '{"version":2}');
    const store = new Store(dir);
    expect(store.load()).toMatchObject({ graphs: [], sites: [], unusable: [{ file: 'graphs/aa.json', why: 'newer' },
      { file: 'sites.json', why: 'newer' }] });
    expect(() => store.saveSite(site())).toThrow('newer version');
    expect(read('sites.json')).toBe('broken');
  });

  it('a version that is no number is damage', () => {
    write('settings.json', '{"version":"x","annotator":"Ann"}');
    expect(load()).toMatchObject({ annotator: '', damaged: ['settings.json'], unusable: [] });
  });

  // ---- files that cannot be read just now ----
  const readHeld = (name: string, times: number, code = 'EBUSY') => {
    let calls = 0;
    const readFile = (path: string): string => {
      if (path === join(dir, name) && ++calls <= times) throw Object.assign(new Error(`${code}: held`), { code });
      return readFileSync(path, 'utf8');
    };
    return { readFile, calls: () => calls };
  };

  it.each(['EBUSY', 'EPERM', 'EACCES'])('reads again when a file is held for a moment (%s)', (code) => {
    new Store(dir).saveGraph(g({ name: 'one' }));
    new Store(dir).saveGraph(g({ name: 'two' }));
    const store = new Store(dir, renameSync, readHeld('graphs/aa.json', 2, code).readFile);
    expect(store.load()).toMatchObject({ graphs: [{ name: 'two' }], damaged: [], unusable: [] });
  });

  it.each(['EBUSY', 'EIO'])('a file that stays held is not replaced by its backup and never written in this run (%s)', (code) => {
    new Store(dir).saveGraph(g({ name: 'one' }));
    new Store(dir).saveGraph(g({ name: 'two' }));
    const before = [read('graphs/aa.json'), read('graphs/aa.json.bak')];
    let free = false;
    const { readFile } = readHeld('graphs/aa.json', Infinity, code);
    const store = new Store(dir, renameSync, (path) => (free ? readFileSync(path, 'utf8') : readFile(path)));
    expect(store.load()).toMatchObject({ graphs: [], damaged: [],
      unusable: [{ file: 'graphs/aa.json', why: 'locked', graph: 'one' }] });
    free = true;
    expect(() => store.saveGraph(g({ name: 'three' }))).toThrow('restart the app');
    expect([read('graphs/aa.json'), read('graphs/aa.json.bak')]).toEqual(before);
    expect(readdirSync(join(dir, 'graphs'))).toHaveLength(2);
    // after a restart everything is there
    expect(load()).toMatchObject({ graphs: [{ name: 'two' }], unusable: [] });
  });

  it('does not take a file held while saving for a damaged one, and can save it later', () => {
    new Store(dir).saveSite(site());
    new Store(dir).saveGraph(g({ name: 'one' }));
    for (const [name, save] of [['sites.json', (s: Store) => s.saveSite(site({ id: 's2' }))],
      ['graphs/aa.json', (s: Store) => s.saveGraph(g({ name: 'two' }))]] as const) {
      const before = read(name);
      let free = false;
      const { readFile } = readHeld(name, Infinity);
      const store = new Store(dir, renameSync, (path) => (free ? readFileSync(path, 'utf8') : readFile(path)));
      expect(() => save(store)).toThrow('another program');
      expect(read(name)).toBe(before);
      free = true;
      save(store);
    }
    expect(load()).toMatchObject({ sites: [{ id: 's1' }, { id: 's2' }], graphs: [{ name: 'two' }], damaged: [] });
    expect(readdirSync(dir).filter((f) => f.includes('damaged'))).toEqual([]);
  });

  it('does not wait long at the start when many files are held', () => {
    for (let i = 0; i < 40; i++) new Store(dir).saveGraph(g({ fingerprint: `f${i}` }));
    const store = new Store(dir, renameSync, () => { throw Object.assign(new Error('held'), { code: 'EACCES' }); });
    const start = Date.now();
    expect(store.load().unusable).toHaveLength(42);
    expect(Date.now() - start).toBeLessThan(3000);
  });
});
