import { describe, expect, it } from 'vitest';
import { normaliseAddress, rowProblem } from '../../src/core/importRules';

describe('normaliseAddress', () => {
  it.each([
    ['http://localhost:3000', 'http://localhost:3000'],
    ['  HTTP://Shop.Test/ ', 'http://shop.test'],
    ['https://shop.test:443/app/', 'https://shop.test/app'],
    ['https://shop.test/?a=1#x', 'https://shop.test'],
  ])('%s -> %s', (typed, out) => expect(normaliseAddress(typed)).toBe(out));

  it.each(['', 'shop.test', 'localhost:3000', 'file:///etc/passwd', 'javascript:alert(1)', 'ftp://x', 'http://',
    'http://a b', 'http://user:secret@shop.test'])('refuses %j', (typed) => expect(normaliseAddress(typed)).toBeNull());
});

describe('rowProblem', () => {
  const row = { name: 'shop', siteName: 'shop', baseUrl: 'http://shop.test' };
  const taken = new Set(['other']);

  it('accepts a complete row', () => expect(rowProblem(row, taken)).toBeNull());
  it.each([
    [{ name: ' ' }, 'type a name'],
    [{ name: 'other ' }, 'already called "other"'],
    [{ siteName: '' }, "type the website's name"],
    [{ baseUrl: '' }, 'address needed'],
    [{ baseUrl: 'shop.test' }, 'must start with http://'],
  ])('%j: %s', (over, says) => expect(rowProblem({ ...row, ...over }, taken)).toContain(says));
});
