import { expect, it } from 'vitest';
import { fileProblems } from '../../src/renderer/fileProblems';

it('says nothing when every file was used', () => {
  expect(fileProblems([], [])).toEqual([]);
});

it('gives for each kind of file the advice that helps', () => {
  const [graphs] = fileProblems(['graphs/a.json'], []);
  expect(graphs).toContain('import its diagram again');
  const [sites] = fileProblems(['sites.json'], []);
  expect(sites).toContain('taken from the backup or from your graphs');
  expect(sites).not.toContain('import');
});

it('names many graphs in one text', () => {
  const texts = fileProblems([], [{ file: 'graphs/a.json', why: 'locked', graph: 'shop' }, { file: 'graphs/b.json', why: 'locked' },
    { file: 'sites.json', why: 'locked' }, { file: 'graphs/c.json', why: 'newer', graph: 'wiki' }]);
  expect(texts).toHaveLength(3);
  expect(texts[0]).toMatch(/^The saved files of "shop" \(graphs\/a\.json\), graphs\/b\.json could not be read, .*restart the app\.$/);
  expect(texts[1]).toMatch(/^The saved file of "wiki" \(graphs\/c\.json\) was made by a newer version/);
  expect(texts[2]).toMatch(/^The list of your websites \(sites\.json\) could not be read, .*restart the app\.$/);
});
