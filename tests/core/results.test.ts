import { describe, expect, it } from 'vitest';
import { combine, exportResults, MAX_RESULTS_BYTES, resultsFileName, toCsv, toScoresCsv, type ResultsFile }
  from '../../src/core/results';
import { fingerprint } from '../../src/core/validate';
import type { Graph, Step } from '../../src/core/types';
import { readResults } from '../../src/core/resultsRead';
import { AKI, AKI_SCORES, BEN, BEN_SCORES, FINGERPRINT, PAIR, TRANSITIONS } from './example';
import { actions, graph, screens, site, transition } from './make';

const T1 = '2026-12-02T10:00:00.000Z';
const T2 = '2026-12-03T10:00:00.000Z';
const file = (annotator: string, graphs: Graph[], now = T1, installation = `id-of-${annotator}`): ResultsFile =>
  exportResults(annotator, graphs, [site()], now, installation).file;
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
    const { file: out } = exportResults('Aki', [{ ...AKI, hidden: true, importedAt: 'then' }], [private_], T1, 'id-1');
    expect(out).toEqual({ format: 'td-results', version: 1, annotator: 'Aki', installation: 'id-1', exportedAt: T1, graphs: [{
      fingerprint: FINGERPRINT, name: 'shop', site: { name: 'shop', baseUrl: 'http://shop.test' }, transitions: TRANSITIONS,
      status: 'done', skipReason: '', screens: AKI.screens, answers: AKI.answers }] });
  });

  it('keeps the page of a step only when it is a page of the website', () => {
    const url = (from: string) => file('Aki', [corrected(from)]).graphs[0].answers[1].correctedPath[0].url;
    expect(url('http://shop.test/cart?x=1#/a')).toBe('http://shop.test/cart?x=#/a');
    expect(url('http://me:secret@shop.test/cart')).toBe('http://shop.test/cart');
    expect(url('https://login.other.test/?token=abc')).toBe('');
  });

  it('keeps the pages of paths recorded before the address of the website changed', () => {
    const moved = site({ baseUrl: 'https://www.shop.test', former: ['http://shop.test', 'http://shop.test:8080/shop'] });
    const url = (from: string) => exportResults('Aki', [corrected(from)], [moved], T1, 'id').file.graphs[0].answers[1].correctedPath[0].url;
    expect(url('http://shop.test/cart?x=1')).toBe('https://www.shop.test/cart?x=');
    expect(url('http://shop.test:8080/shop/cart')).toBe('https://www.shop.test/cart');
    expect(url('https://www.shop.test/cart')).toBe('https://www.shop.test/cart');
    expect(url('https://login.other.test/cart')).toBe('');
  });

  it('carries how a path was recorded, and reading checks it', () => {
    const recorded = corrected('http://shop.test/');
    const read = (known: object) => {
      recorded.answers[1] = { ...recorded.answers[1], ...known };
      return readResults('a.json', JSON.stringify(file('Aki', [recorded])));
    };
    // from before it was kept
    expect(read({}).file!.graphs[0].answers[1]).not.toHaveProperty('pathReached');
    expect(read({ pathReached: 'no', pathByHand: true }).file!.graphs[0].answers[1]).toMatchObject({ pathReached: 'no', pathByHand: true });
    for (const bad of [{ pathReached: 'x' }, { pathReached: 'no', pathByHand: 1 }]) {
      expect(read(bad).problems).toEqual(['a.json, "shop": left out, because an answer about a transition is not valid.']);
    }
  });

  it('leaves out a graph that cannot be exported, and names it', () => {
    const lost = graph({ name: 'lost', siteId: 'gone' });
    const odd = graph({ name: 'odd', answers: { 0: {} as never } });
    const { file: out, skipped } = exportResults('Aki', [lost, AKI, odd], [site()], T1, 'id');
    expect(out.graphs.map((g) => g.name)).toEqual(['shop']);
    expect(skipped).toEqual([{ name: 'lost', reason: 'the address of its website is missing from the saved data' },
      { name: 'odd', reason: 'its saved answers cannot be read' }]);
  });

  it.each([
    ['/p?PHPSESSID=abc123&sort=up', '/p?PHPSESSID=&sort='],
    ['/p;jsessionid=abc123/q;v=2?abc123', '/p/q'],
    ['/#access_token=abc123&type=bearer', '/'],
    ['/#section-abc123', '/'],
    ['/#/cart?token=abc123', '/#/cart?token='],
    ['/#!/cart;sid=abc123?a=abc123', '/#!/cart?a='],
    ['/#/access_token=abc123&state=abc123', '/#/access_token=&state='],
    ['/a?next=%2Fb%3Fsid%3Dabc123#/x', '/a?next=#/x'],
    ['/p?abc123==', '/p'],
    ['/p?abc123=&a=1&abc123==', '/p?a='],
    ['/#/cart?abc123==', '/#/cart'],
    ['/#/cb#access_token=abc123', '/#/cb'],
    ['/#!/cb?x=1#abc123', '/#!/cb?x='],
  ])('keeps nothing of a session in the address %s', (given, kept) => {
    const step_ = file('Aki', [corrected(`http://shop.test${given}`)]).graphs[0].answers[1].correctedPath[0];
    expect(step_.url).toBe(`http://shop.test${kept}`);
  });

  it('keeps nothing of a session in the addresses inside selectors', () => {
    const from = corrected('http://shop.test/');
    const selector = (given: string) => {
      from.answers[1].correctedPath = [{ ...step('http://shop.test/'), selector: given }];
      return file('Aki', [from]).graphs[0].answers[1].correctedPath[0].selector;
    };
    expect(selector('nav > a[href="/p;jsessionid=abc?sid=abc&q=\\"x"] > b')).toBe('nav > a[href="/p?sid=&q="] > b');
    expect(selector('a[href="https://me:abc@other.test/cb#access_token=abc"]')).toBe('a[href="https://other.test/cb"]');
    expect(selector('#go >>> a[href="item?id=7"]')).toBe('#go >>> a[href="item?id="]');
    expect(selector('a[name="q=1;2"]')).toBe('a[name="q=1;2"]');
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
      annotators: [{ annotator: 'Aki', status: 'done', skipReason: '', files: 1, differed: 0, warnings: [], ...AKI_SCORES },
        { annotator: 'Ben', status: 'in_progress', skipReason: '', files: 1, differed: 0, warnings: [], ...BEN_SCORES }],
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
    const elsewhere = exportResults('Ben', [BEN], [site({ baseUrl: 'http://10.0.0.1' })], T2, 'id-of-Ben').file;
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
      expect(problems).toEqual(['"Aki" appears in files with different answers. If these are two people, their answers are '
        + 'now mixed and the scores are wrong: one of them must export under another name.', 'Aki has "shop" in 2 files (old.json, new.json): for each screen and transition the newer '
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

describe('warnings', () => {
  const answered = (actions: 'yes' | 'no'): Graph => ({ ...AKI, answers: { 0: { ...AKI.answers[0], actions } } });
  const mixed = 'If these are two people, their answers are now mixed and the scores are wrong: one of them must export '
    + 'under another name.';

  it('are given when one name comes from two computers, and nothing is split', () => {
    const { warnings, problems, scores } = combine([input('a', file('Sato', [AKI], T1, 'pc-1')),
      input('b', file('Sato', [answered('no')], T2, 'pc-2'))]);
    expect(warnings).toEqual([`"Sato" appears in files from two computers. ${mixed}`]);
    expect(problems).toContain(warnings[0]);
    expect(scores[0].annotators).toEqual([expect.objectContaining({ annotator: 'Sato', files: 2, differed: 1 })]);
  });

  it('are given for two computers also when the answers agree', () => {
    const { warnings } = combine([input('a', file('Sato', [AKI], T1, 'pc-1')), input('b', file('Sato', [BEN], T2, 'pc-2'))]);
    expect(warnings).toEqual([`"Sato" appears in files from two computers. ${mixed}`]);
  });

  it('are given when answers differ between files of one computer', () => {
    const { warnings } = combine([input('a', file('Sato', [AKI])), input('b', file('Sato', [answered('no')], T2))]);
    expect(warnings).toEqual([`"Sato" appears in files with different answers. ${mixed}`]);
  });

  it('are not given when a later export of one computer only adds answers', () => {
    const early = { ...AKI, screens: {}, answers: {} };
    const { warnings, scores } = combine([input('a', file('Sato', [early])), input('b', file('Sato', [AKI], T2))]);
    expect(warnings).toEqual([]);
    expect(scores[0].annotators[0]).toMatchObject({ files: 2, differed: 0 });
  });

  it('are given for names that look like the same person, who are scored apart', () => {
    for (const [a, b] of [['Aki', 'aki'], ['山田 太郎', '山田\u3000太郎'], ['Aki', 'Ａｋｉ']]) {
      const { warnings, scores } = combine([input('a', file(a, [AKI])), input('b', file(b, [BEN], T2))]);
      const shown = [a, b].sort().map((n) => `"${n}"`).join(' and ');
      expect(warnings).toEqual([`${shown} look like the same person; they are scored as two.`]);
      expect(scores[0].annotators).toHaveLength(2);
    }
  });

  const renamed = (name: string) => `${name} come from the same computer. If this is one person who changed name, `
    + 'they are compared with themselves: remove the older file.';

  it('are given when one computer exported under two names, who are still scored apart', () => {
    const { warnings, problems, scores } = combine([input('a', file('Aki', [AKI], T1, 'pc')),
      input('b', file('Tanaka', [AKI], T2, 'pc'))]);
    expect(warnings).toEqual([renamed('"Aki" and "Tanaka"')]);
    expect(problems).toContain(warnings[0]);
    expect(scores[0].pairs).toEqual([expect.objectContaining({ a: 'Aki', b: 'Tanaka' })]);
  });

  it('name all who share a computer', () => {
    const { warnings } = combine(['Aki', 'Ben', 'Chie'].map((n) => input(n, file(n, [AKI], T1, 'pc'))));
    expect(warnings).toEqual([renamed('"Aki", "Ben" and "Chie"')]);
  });

  it('a file must say which installation made it', () => {
    const { problems } = combine([input('a', { ...file('Aki', [AKI]), installation: undefined })]);
    expect(problems).toEqual(['a: it does not say which installation made it.']);
  });
});

describe('a later entry that says less', () => {
  const later = (screens: Graph['screens']) => combine([input('a', file('Aki', [AKI])),
    input('b', file('Aki', [{ ...AKI, screens, answers: {} }], T2))]).rows;
  const screen = (rows: ReturnType<typeof later>, item: string) => rows.find((r) => r.item === item)!;

  it('does not erase an earlier answer about a screen', () => {
    const rows = later({ '/a': { note: 'slow today' }, '/c': { exists: 'yes', note: '' }, '/d': { note: '' } });
    expect(screen(rows, '/a')).toMatchObject({ exists: 'yes', granularity: 'correct', note: 'slow today' });
    expect(screen(rows, '/c')).toMatchObject({ exists: 'yes', granularity: 'too_narrow' });
    expect(screen(rows, '/d')).toMatchObject({ exists: 'error_page' });
  });
});

describe('scores CSV', () => {
  const lines = () => toScoresCsv(combine(two()).scores).replace('\uFEFF', '').trimEnd().split('\r\n');

  it('has one row for every number of each person and pair', () => {
    const [header, ...rows] = lines();
    expect(header).toBe('graph,fingerprint,row,annotator,annotator_2,status,measure,value,numerator,denominator,warning');
    const line = (kind: string, who: string, second: string, status: string, rest: string) =>
      `shop,${FINGERPRINT},${kind},${who},${second},${status},${rest},`;
    const aki = (rest: string) => line('score', 'Aki', '', 'done', rest);
    expect(rows.filter((r) => r.includes(',score,Aki,'))).toEqual([
      aki('transition_precision,0.3333,2,6'), aki('origin_exists,0.8750,7,8'), aki('destination_exists,0.7143,5,7'),
      aki('actions_correct,0.6667,2,3'), aki('screen_precision,0.5000,2,4'), aki('cannot_verify_transitions,2,,'),
      aki('cannot_access_screens,1,,'), aki('unanswered_transitions,1,,'), aki('unanswered_screens,0,,'),
      aki('screens_without_right_unit,0,,'), aki('transitions,9,,'), aki('screens,5,,'),
      aki('files,1,,'), aki('answers_different,0,,')]);
    const pair = (rest: string) => line('agreement', 'Aki', 'Ben', '', rest);
    expect(rows.filter((r) => r.includes(',agreement,'))).toEqual([pair('transition_agreement,0.6000,3,5'),
      pair('transition_kappa,0.3750,,'), pair('exists_agreement,0.7500,3,4'), pair('exists_kappa,0.0000,,')]);
    expect(rows).toHaveLength(2 * 14 + 4);
  });

  it('carries on each line the warnings about its annotator or pair', () => {
    const csv = toScoresCsv(combine([input('a', file('Aki', [AKI], T1, 'pc')), input('b', file('Tanaka', [AKI], T2, 'pc')),
      input('c', file('Ben', [BEN], T1, 'pc-2')), input('d', file('ben', [BEN], T1, 'pc-3'))]).scores);
    const column = (start: string) => new Set(csv.trimEnd().split('\r\n').filter((l) => l.includes(start))
      .map((l) => l.slice(l.indexOf(',"') + 1)));
    const same = '"""Aki"" and ""Tanaka"" come from the same computer. If this is one person who changed name, they are '
      + 'compared with themselves: remove the older file."';
    const alike = '"""Ben"" and ""ben"" look like the same person; they are scored as two."';
    expect(column(',score,Aki,')).toEqual(new Set([same]));
    expect(column(',score,Ben,')).toEqual(new Set([alike]));
    expect(column(',agreement,Aki,Tanaka,')).toEqual(new Set([same]));
    // both, in one cell
    expect(column(',agreement,Aki,Ben,')).toEqual(new Set([`${same.slice(0, -1)} ${alike.slice(1)}`]));
  });

  it('leaves n/a empty, keeps a negative number a number and cannot start a formula', () => {
    const t = [transition('/a', '/b'), transition('/b', '/a')];
    const g = (name: string, a: 'yes' | 'no', b: 'yes' | 'no') => graph({ name, fingerprint: fingerprint(t), transitions: t,
      screens: screens({ '/a': 'yes', '/b': 'yes' }), answers: { 0: actions(a), 1: actions(b) } });
    const at = (x: Graph) => ({ ...x, answers: Object.fromEntries(Object.entries(x.answers).map(
      ([i, v]) => [i, { ...v, updatedAt: T1 }])) });
    const csv = toScoresCsv(combine([input('a', file('=Aki', [at(g('@shop', 'yes', 'no'))])),
      input('b', file('Ben', [at(g('@shop', 'no', 'yes'))]))]).scores);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(`'@shop,${fingerprint(t)},agreement,'=Aki,Ben,,transition_kappa,-1.0000,,,\r\n`);
    expect(csv).toContain(',screen_precision,,0,0,\r\n');
    expect(csv).toContain(',exists_kappa,,,,\r\n');
  });
});

describe('CSV', () => {
  it('has the agreed columns, opens in Excel and cannot start a formula', () => {
    for (const start of ['\n=1', '＝1', '＋1', '－1', '＠x']) {
      const row = { ...combine(two()).rows[0], note: start };
      expect(toCsv([row])).toContain(`'${start}`);
    }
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
