import { describe, expect, it } from 'vitest';
import { combine, exportResults, MAX_RESULTS_BYTES, resultsFileName, toCsv, type ResultsFile } from '../../src/core/results';
import { fingerprint } from '../../src/core/validate';
import type { Graph, Step } from '../../src/core/types';
import { AKI, AKI_SCORES, BEN, BEN_SCORES, FINGERPRINT, PAIR, TRANSITIONS } from './example';
import { graph, site, transition } from './make';

const T1 = '2026-12-02T10:00:00.000Z';
const T2 = '2026-12-03T10:00:00.000Z';
const file = (annotator: string, graphs: Graph[], now = T1): ResultsFile => exportResults(annotator, graphs, [site()], now);
const input = (fileName: string, data: unknown) => ({ fileName, text: JSON.stringify(data) });
const two = () => [input('aki.json', file('Aki', [AKI])), input('ben.json', file('Ben', [BEN], T2))];
const step = (url: string): Step =>
  ({ label: 'Go', kind: 'click', role: 'button', selector: '#go', name: 'Go', visibleText: 'Go', url });
const corrected = (url: string): Graph => ({ ...AKI, answers: { ...AKI.answers,
  1: { ...AKI.answers[1], note: 'ボタンが違う, see\n"Open"', correctedPath: [step(url), { ...step(url), kind: 'hover', label: 'Menu' }] } } });

describe('export', () => {
  it('holds what was answered and nothing of the website session', () => {
    const private_ = site({ examples: { '/item/{id}': '/item/7' },
      startStates: [{ name: 'logged in', startUrl: '/', steps: [step('http://shop.test/login')] }] });
    const out = exportResults('Aki', [{ ...AKI, hidden: true, importedAt: 'then' }], [private_], T1);
    expect(out).toEqual({ format: 'td-results', version: 1, annotator: 'Aki', exportedAt: T1, graphs: [{
      fingerprint: FINGERPRINT, name: 'shop', site: { name: 'shop', baseUrl: 'http://shop.test' }, transitions: TRANSITIONS,
      status: 'done', skipReason: '', screens: AKI.screens, answers: AKI.answers }] });
  });

  it('keeps the page of a step only when it is a page of the website', () => {
    const url = (from: string) => file('Aki', [corrected(from)]).graphs[0].answers[1].correctedPath[0].url;
    expect(url('http://shop.test/cart?x=1#/a')).toBe('http://shop.test/cart?x=1#/a');
    expect(url('http://me:secret@shop.test/cart')).toBe('http://shop.test/cart');
    expect(url('https://login.other.test/?token=abc')).toBe('');
  });

  it('suggests a file name Windows accepts', () => {
    const day = new Date(2026, 11, 29, 0, 30);
    expect(resultsFileName('Aki', day)).toBe('Aki-2026-12-29.tdresults.json');
    expect(resultsFileName('a/b: c?. ', day)).toBe('a_b_ c_-2026-12-29.tdresults.json');
    expect(resultsFileName('山田', day)).toBe('山田-2026-12-29.tdresults.json');
  });
});

describe('combine', () => {
  it('gives the numbers worked out by hand', () => {
    const { files, scores, problems, rows } = combine(two());
    expect(problems).toEqual([]);
    expect(files).toEqual([
      { fileName: 'aki.json', annotator: 'Aki', exportedAt: T1, graphs: 1, total: 1 },
      { fileName: 'ben.json', annotator: 'Ben', exportedAt: T2, graphs: 1, total: 1 }]);
    expect(scores).toEqual([{ fingerprint: FINGERPRINT, name: 'shop', transitions: 9, screens: 5,
      annotators: [{ annotator: 'Aki', status: 'done', skipReason: '', ...AKI_SCORES },
        { annotator: 'Ben', status: 'in_progress', skipReason: '', ...BEN_SCORES }],
      pairs: [PAIR] }]);
    // 5 screens and 9 transitions for each
    expect(rows).toHaveLength(28);
  });

  it('writes one row per screen and per transition', () => {
    const { rows } = combine(two());
    const base = { graph: 'shop', fingerprint: FINGERPRINT, annotator: 'Aki', origin: '', destination: '', exists: '',
      granularity: '', origin_exists: '', destination_exists: '', actions_correct: '', verdict: '', reasons: '', note: '',
      corrected_path: '', updated_at: '' };
    expect(rows[2]).toEqual({ ...base, kind: 'screen', item: '/c', exists: 'yes', granularity: 'too_narrow' });
    expect(rows[5 + 1]).toEqual({ ...base, kind: 'transition', item: '1', origin: '/a', destination: '/c',
      origin_exists: 'yes', destination_exists: 'yes', actions_correct: 'no', verdict: 'wrong', reasons: 'wrong_step',
      updated_at: '2026-12-01T10:00:00.000Z' });
    // an answer about actions that are no longer asked about is left out
    expect(rows[5 + 3]).toMatchObject({ item: '3', destination_exists: 'no', actions_correct: '', verdict: 'wrong' });
    // Ben has not answered this one
    expect(rows.at(-4)).toMatchObject({ annotator: 'Ben', item: '5', origin_exists: 'yes', destination_exists: '',
      verdict: '' });
  });

  it('writes a corrected path as the app shows it', () => {
    const { rows } = combine([input('a.json', file('Aki', [corrected('http://shop.test/')]))]);
    expect(rows[6].corrected_path).toBe('Go › Hover Menu');
  });

  it('matches graphs by content, and says when names differ', () => {
    const renamed = combine([input('a', file('Aki', [AKI])), input('b', file('Ben', [{ ...BEN, name: 'store' }], T2))]);
    expect(renamed.scores).toHaveLength(1);
    expect(renamed.scores[0].pairs).toEqual([PAIR]);
    expect(renamed.problems).toEqual(['The same graph has different names: "shop" (Aki), "store" (Ben). '
      + 'It is scored as one graph, called "store".']);

    const other = [transition('/a', '/z')];
    const clash = combine([input('a', file('Aki', [AKI])),
      input('b', file('Ben', [graph({ fingerprint: fingerprint(other), transitions: other })]))]);
    expect(clash.scores.map((s) => [s.name, s.annotators.length, s.pairs.length])).toEqual([['shop', 1, 0], ['shop', 1, 0]]);
    expect(clash.problems).toEqual(['2 graphs with different transitions are all called "shop". Each is scored separately.']);
  });

  it('says when a graph was checked against different addresses', () => {
    const elsewhere = exportResults('Ben', [BEN], [site({ baseUrl: 'http://10.0.0.1' })], T2);
    expect(combine([input('a', file('Aki', [AKI])), input('b', elsewhere)]).problems)
      .toEqual(['"shop" was checked against different website addresses: http://shop.test (Aki), http://10.0.0.1 (Ben).']);
  });

  it('takes the newer answer of each item from two files of one person', () => {
    const later: Graph = { ...AKI, status: 'in_progress', screens: { '/d': { exists: 'yes', note: '' } }, answers: {
      0: { ...AKI.answers[0], actions: 'no', updatedAt: '2026-12-02T00:00:00.000Z' },
      1: { ...AKI.answers[1], actions: 'yes', updatedAt: '2026-11-01T00:00:00.000Z' } } };
    const files = [input('new.json', file('Aki', [later], T2)), input('old.json', file('Aki', [AKI], T1))];
    for (const order of [files, [...files].reverse()]) {
      const { rows, scores, problems } = combine(order);
      const item = (name: string) => rows.find((r) => r.item === name)!;
      expect(item('0').actions_correct).toBe('no');           // newer, in the later export
      expect(item('1').actions_correct).toBe('no');           // newer, in the earlier export
      expect(item('8').actions_correct).toBe('yes');          // only in the earlier export
      expect(item('/d').exists).toBe('yes');                  // screens go by the export time
      expect(item('/a').exists).toBe('yes');                  // only in the earlier export
      expect(scores[0].annotators).toHaveLength(1);
      expect(scores[0].annotators[0].status).toBe('in_progress');
      expect(problems).toEqual(['Aki has "shop" in 2 files (old.json, new.json): for each screen and transition the newer '
        + 'answer is used. 3 answers were different.']);
    }
  });

  it('counts the same file once', () => {
    const [aki] = two();
    const { files, rows, problems } = combine([aki, { fileName: 'copy.json', text: `\uFEFF${aki.text}` }]);
    expect(files).toHaveLength(1);
    expect(rows).toHaveLength(14);
    expect(problems).toEqual(['copy.json has the same content as aki.json: counted once.']);
  });

  it('reports a broken or foreign file and goes on with the others', () => {
    const good = file('Aki', [AKI]);
    const { scores, problems } = combine([
      { fileName: 'broken', text: '{' }, { fileName: 'empty', text: '' }, input('diagram', TRANSITIONS),
      input('newer', { ...good, version: 2 }), input('nameless', { ...good, annotator: ' ' }),
      input('undated', { ...good, exportedAt: 'yesterday' }), input('hollow', { ...good, graphs: {} }),
      { fileName: 'huge', text: ' '.repeat(MAX_RESULTS_BYTES + 1) }, input('good', good)]);
    expect(scores).toHaveLength(1);
    expect(problems).toEqual([
      'broken: not valid JSON.', 'empty: not valid JSON.', 'diagram: this is not a results file of this app.',
      'newer: it was made by another version of the app.', 'nameless: it does not say who the annotator is.',
      'undated: it does not say when it was exported.', 'hollow: it has no list of graphs.',
      'huge: the file is larger than 50 MB.']);
  });

  it('leaves out a graph whose content is not what its fingerprint says', () => {
    const data = file('Aki', [AKI]);
    data.graphs[0].transitions = [...TRANSITIONS.slice(0, -1), transition('/b', '/z')];
    const { scores, problems, files } = combine([input('a.json', data)]);
    expect(scores).toEqual([]);
    expect(files[0]).toMatchObject({ graphs: 0, total: 1 });
    expect(problems).toEqual(['a.json, "shop": left out, because the transitions do not match the fingerprint (was the file edited?).']);
  });

  it.each([
    ['an unknown answer', (g: any) => { g.screens['/a'].exists = 'maybe'; }],
    ['an unknown screen', (g: any) => { g.screens['/zzz'] = { note: '' }; }],
    ['a note that is not text', (g: any) => { g.screens['/a'].note = 5; }],
    ['an answer for a transition that is not there', (g: any) => { g.answers[9] = g.answers[0]; }],
    ['a transition number written oddly', (g: any) => { g.answers['01'] = g.answers[0]; }],
    ['an unknown actions answer', (g: any) => { g.answers[0].actions = true; }],
    ['an unknown reason', (g: any) => { g.answers[1].reasons = ['because']; }],
    ['a broken corrected path', (g: any) => { g.answers[1].correctedPath = [{ label: 1 }]; }],
    ['no time', (g: any) => { delete g.answers[1].updatedAt; }],
    ['an unknown status', (g: any) => { g.status = 'finished'; }],
    ['no website', (g: any) => { delete g.site; }],
    ['broken transitions', (g: any) => { g.transitions = [{}]; }],
  ])('leaves out a graph with %s', (_what, damage) => {
    const data = structuredClone(file('Aki', [AKI]));
    damage(data.graphs[0]);
    const { scores, problems } = combine([input('a.json', data)]);
    expect(scores).toEqual([]);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^a\.json, .+: left out, because /);
  });
});

describe('CSV', () => {
  it('has the agreed columns, opens in Excel and cannot start a formula', () => {
    const risky = { ...corrected('http://shop.test/'), name: '=1+1' };
    risky.answers = { ...risky.answers, 0: { ...risky.answers[0], note: '- gone' }, 8: { ...risky.answers[8], note: '@x' } };
    risky.screens = { ...risky.screens, '/a': { ...risky.screens['/a'], note: '+1' } };
    const csv = toCsv(combine([input('a.json', file('Aki', [risky]))]).rows);
    expect(csv.startsWith('\uFEFFgraph,fingerprint,annotator,kind,item,origin,destination,exists,granularity,origin_exists,'
      + 'destination_exists,actions_correct,verdict,reasons,note,corrected_path,updated_at\r\n')).toBe(true);
    expect(csv).toContain(`'=1+1,${FINGERPRINT},Aki,screen,/a,,,yes,correct,,,,,,'+1,,\r\n`);
    expect(csv).toContain(",'- gone,");
    expect(csv).toContain(",'@x,");
    expect(csv).toContain(',"ボタンが違う, see\n""Open""",Go › Hover Menu,');
    expect(csv.endsWith('\r\n')).toBe(true);
  });
});

describe('files that could not be read', () => {
  it('are problem lines', () => {
    expect(combine([{ fileName: 'a', text: null, error: 'the file is larger than 50 MB' }]).problems)
      .toEqual(['a: the file is larger than 50 MB.']);
  });
});
