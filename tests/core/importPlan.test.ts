import { describe, expect, it } from 'vitest';
import { isIgnored, planImport, type ImportFile } from '../../src/core/importPlan';
import { fingerprint } from '../../src/core/validate';
import { graph, site, transition } from './make';

const one = [transition('/a', '/b')];
const two = [transition('/a', '/c')];
const file = (relPath: string, items: unknown = one): ImportFile => ({ relPath, text: JSON.stringify(items) });
const plan = (files: ImportFile[], graphs = [] as ReturnType<typeof graph>[], sites = [] as ReturnType<typeof site>[]) =>
  planImport(files, sites, graphs);

describe('isIgnored', () => {
  it('ignores gold exports and files that are not .json', () => {
    for (const p of ['a.gold.json', 'x/a.gold.rejected.json', 'x\\a.gold.meta.json', 'a.GOLD.JSON', 'notes.txt', 'json']) {
      expect(isIgnored(p), p).toBe(true);
    }
    for (const p of ['a.json', 'gold.json', 'x/goldfish.json', 'a.JSON']) expect(isIgnored(p), p).toBe(false);
  });
});

describe('planImport', () => {
  it('makes a new, selected row', () => {
    expect(plan([file('dir/swaglabs.json')])).toEqual([{
      relPath: 'dir/swaglabs.json', name: 'swaglabs', siteName: 'swaglabs', baseUrl: '', count: 1,
      result: 'new', message: 'new', selected: true, fingerprint: fingerprint(one), transitions: one,
    }]);
  });

  it('takes the name from a Windows path', () => {
    expect(plan([file('a\\b\\shop.json')])[0].name).toBe('shop');
  });

  it('leaves ignored files out', () => {
    expect(plan([file('a.gold.json'), file('readme.md')])).toEqual([]);
  });

  it('gives every bad file a row with a reason', () => {
    const rows = plan([
      { relPath: 'broken.json', text: '[{' },
      { relPath: 'empty.json', text: '' },
      { relPath: 'huge.json', text: null, readError: 'the file is larger than 20 MB' },
      { relPath: 'nothing.json', text: null },
      file('notes.json', [{ a: 1 }]),
      file('good.json'),
    ]);
    expect(rows.map((r) => [r.result, r.selected, r.message])).toEqual([
      ['invalid', false, 'not a diagram: not valid JSON'],
      ['invalid', false, 'not a diagram: the file is empty'],
      ['invalid', false, 'the file is larger than 20 MB'],
      ['invalid', false, 'the file could not be read'],
      ['invalid', false, 'not a diagram: item 0: role is missing'],
      ['new', true, 'new'],
    ]);
    expect(rows[0]).toMatchObject({ name: 'broken', count: 0, fingerprint: '', transitions: [], siteName: '', baseUrl: '' });
  });

  it('finds the same content already in the list', () => {
    const rows = plan([file('other-name.json')], [graph({ name: 'shop', fingerprint: fingerprint(one) })]);
    expect(rows[0]).toMatchObject({ result: 'already_in_list', selected: false, name: 'shop' });
    expect(rows[0].message).toBe('already in my list as "shop"');
  });

  it('offers to restore a hidden graph', () => {
    const rows = plan([file('shop.json')], [graph({ fingerprint: fingerprint(one), hidden: true })]);
    expect(rows[0]).toMatchObject({ result: 'restore_hidden', selected: true });
  });

  it.each([
    [false, 'already_in_list'], [true, 'restore_hidden'],
  ])('shows the stored graph, not the new file name (hidden: %s)', (hidden, result) => {
    const sites = [site({ name: 'wagtail', baseUrl: 'http://w' }), site({ id: 's2', name: 'other', baseUrl: 'http://o' })];
    const graphs = [graph({ fingerprint: fingerprint(one), name: 'mine', siteId: 's1', hidden })];
    expect(plan([file('other-run.json')], graphs, sites)[0])
      .toMatchObject({ result, name: 'mine', siteName: 'wagtail', baseUrl: 'http://w' });
  });

  it('shows the earlier file of the import for a copy of it', () => {
    const sites = [site({ name: 'wagtail', baseUrl: 'http://w' })];
    const rows = plan([file('wagtail-a.json'), file('copy.json')], [], sites);
    expect(rows[1]).toMatchObject({ name: 'wagtail-a', siteName: 'wagtail', baseUrl: 'http://w' });
  });

  it('turns a file that cannot be processed into an invalid row and goes on', () => {
    const deep = '['.repeat(100_000) + ']'.repeat(100_000);
    const text = JSON.stringify([transition('/a', '/b', { deep: 0 })]).replace('"deep":0', `"deep":${deep}`);
    const rows = plan([{ relPath: 'deep.json', text }, file('good.json')]);
    expect(rows.map((r) => [r.name, r.result, r.selected])).toEqual([['deep', 'invalid', false], ['good', 'new', true]]);
    expect(rows[0].message).toMatch(/^not a diagram: it could not be processed/);
  });

  it('restores a hidden graph only once', () => {
    const rows = plan([file('shop.json'), file('copy.json')], [graph({ fingerprint: fingerprint(one), hidden: true })]);
    expect(rows.map((r) => r.result)).toEqual(['restore_hidden', 'already_in_list']);
  });

  it('suggests a free name when the name is taken by other content', () => {
    const graphs = [graph({ name: 'swaglabs', fingerprint: 'x' }), graph({ name: 'swaglabs-2', fingerprint: 'y' })];
    const rows = plan([file('swaglabs.json')], graphs);
    expect(rows[0]).toMatchObject({ result: 'name_clash', name: 'swaglabs-3', selected: false });
    expect(rows[0].message).toBe('same name as "swaglabs", different content: suggested name "swaglabs-3"');
  });

  it('applies the same rules between files of one import', () => {
    const rows = plan([
      file('shop.json'), file('copy/shop.json'), file('v2/shop.json', two), file('shop-2.json', [transition('/x', '/y')]),
    ]);
    expect(rows.map((r) => [r.result, r.name])).toEqual([
      ['new', 'shop'], ['already_in_list', 'shop'], ['name_clash', 'shop-3'], ['new', 'shop-2'],
    ]);
    expect(rows[1].message).toBe('same content as shop.json');
  });

  describe('site', () => {
    const sites = [site({ name: 'wagtail', baseUrl: 'http://w' }), site({ id: 's2', name: 'wagtail-admin', baseUrl: 'http://wa' })];
    const of = (name: string) => {
      const [r] = plan([file(`${name}.json`)], [], sites);
      return [r.siteName, r.baseUrl];
    };

    it.each(['wagtail', 'wagtail-haiku-5.5', 'wagtail_v2', 'wagtail.v2'])('is known for %s', (name) => {
      expect(of(name)).toEqual(['wagtail', 'http://w']);
    });

    it('is the longest known name', () => {
      expect(of('wagtail-admin-v2')).toEqual(['wagtail-admin', 'http://wa']);
    });

    it('is the file name with no address when unknown', () => {
      expect(of('wagtails')).toEqual(['wagtails', '']);
      expect(of('my-wagtail')).toEqual(['my-wagtail', '']);
    });
  });
});

describe('site names for a website the app does not know yet', () => {
  const file = (relPath: string, origin: string) => ({ relPath, text: JSON.stringify([transition(origin)]) });

  it('groups files whose names start with the name of another file of the import', () => {
    const rows = planImport(
      [file('shop-haiku-5.5.json', '/1'), file('shop.json', '/2'), file('shopping.json', '/3'), file('wiki-a.json', '/4')],
      [], []);
    expect(rows.map((r) => r.siteName)).toEqual(['shop', 'shop', 'shopping', 'wiki-a']);
  });
});
