import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fingerprint, parseDiagram } from '../../src/core/validate';
import { transition } from './make';

const parse = (items: unknown) => parseDiagram(JSON.stringify(items));
const error = (items: unknown) => {
  const r = parse(items);
  return r.ok ? '' : r.error;
};

describe('parseDiagram', () => {
  it('accepts the real v1 and v2 samples', () => {
    for (const [file, count] of [['swaglabs.json', 13], ['swaglabs_v2.json', 25]] as const) {
      const r = parseDiagram(readFileSync(`tests/fixtures/${file}`, 'utf8'));
      expect(r.ok && r.transitions.length).toBe(count);
    }
  });

  it('accepts a BOM', () => {
    expect(parseDiagram('\uFEFF' + JSON.stringify([transition()])).ok).toBe(true);
  });

  it('gives a v1 item empty paths', () => {
    const { paths, ...v1 } = transition();
    const r = parse([v1]);
    expect(r.ok && r.transitions[0].paths).toEqual([]);
  });

  it('keeps extra fields', () => {
    const r = parse([transition('/a', '/b', { confidence: 0.5 })]);
    expect(r.ok && r.transitions[0].confidence).toBe(0.5);
  });

  it('allows empty label, cause, role and provenance', () => {
    expect(parse([transition('/a', '/b', { label: '', cause: '', role: '', provenance: '' })]).ok).toBe(true);
  });

  it('rejects text that is not JSON, and empty text', () => {
    expect(parseDiagram('[{')).toEqual({ ok: false, error: 'not valid JSON' });
    expect(parseDiagram('  ')).toEqual({ ok: false, error: 'the file is empty' });
  });

  it('needs an array of at least one object', () => {
    expect(error({ a: 1 })).toBe('top level is not an array');
    expect(error([])).toBe('the array is empty');
    expect(error([transition(), 3])).toBe('item 1: is not an object');
    expect(error([null])).toBe('item 0: is not an object');
    expect(error([[]])).toBe('item 0: is not an object');
  });

  it.each(['role', 'origin', 'destination', 'relation', 'label', 'provenance', 'evidence', 'cause'])(
    'names the item when %s is missing or of the wrong type', (field) => {
      const missing: Record<string, unknown> = { ...transition() };
      delete missing[field];
      expect(error([transition(), missing])).toBe(`item 1: ${field} is missing`);
      expect(error([{ ...transition(), [field]: 7 }])).toMatch(new RegExp(`^item 0: ${field} must be`));
    });

  it('needs screens that start with / and differ', () => {
    expect(error([transition('a', '/b')])).toBe('item 0: origin does not start with /');
    expect(error([transition('/a', '')])).toBe('item 0: destination does not start with /');
    expect(error([transition('/a', '/a')])).toBe('item 0: origin and destination are the same');
  });

  it('knows three relations', () => {
    for (const relation of ['ボタンクリック', '正常系入力', 'ホバー']) {
      expect(parse([transition('/a', '/b', { relation })]).ok).toBe(true);
    }
    expect(error([transition('/a', '/b', { relation: 'click' })])).toMatch(/^item 0: relation must be one of/);
  });

  it('checks evidence and paths', () => {
    expect(error([transition('/a', '/b', { evidence: [1] })])).toBe('item 0: evidence must be an array of strings');
    for (const paths of ['Go', ['Go'], [[]], [['']], [[1]], null]) {
      expect(error([transition('/a', '/b', { paths })]))
        .toBe('item 0: paths must be an array of non-empty arrays of non-empty strings');
    }
  });
});

describe('fingerprint', () => {
  it('is a sha256 hex that ignores key order', () => {
    const t = transition('/a', '/b', { nested: { x: 1, y: 2 } });
    const reversed = Object.fromEntries(Object.entries({ ...t, nested: { y: 2, x: 1 } }).reverse()) as typeof t;
    expect(fingerprint([t])).toMatch(/^[0-9a-f]{64}$/);
    expect(fingerprint([reversed])).toBe(fingerprint([t]));
  });

  it('is the hash of the sorted-key JSON', () => {
    // printf '[{"a":[2,1],"b":"ホ"}]' | sha256sum
    expect(fingerprint([{ b: 'ホ', a: [2, 1] } as never]))
      .toBe('aa470c2c8b15ccbcfc1ffd2e19cb26c5cbb8df0f6fe81b4acd7df71cb49a89aa');
  });

  it('differs with content and with item order', () => {
    const [a, b] = [transition('/a', '/b'), transition('/b', '/c')];
    expect(fingerprint([a, b])).not.toBe(fingerprint([b, a]));
    expect(fingerprint([a])).not.toBe(fingerprint([{ ...a, label: 'Other' }]));
  });
});
