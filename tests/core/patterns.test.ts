import { describe, expect, it } from 'vitest';
import { isPattern, matches, movedAddress, onScreen, pathOnSite, resolveUrl } from '../../src/core/patterns';
import { site } from './make';

describe('isPattern', () => {
  it('is true only with a placeholder', () => {
    expect(isPattern('/item?id={id}')).toBe(true);
    expect(isPattern('/{page}')).toBe(true);
    expect(isPattern('/a.html')).toBe(false);
    expect(isPattern('/a{}')).toBe(false);
  });
});

describe('matches', () => {
  it.each([
    ['/a.html?id={id}', '/a.html?id=4', true],
    ['/a.html?id={id}', 'http://any.host:3000/a.html?id=4', true],
    ['/a.html?id={id}', '/a.html', false],
    ['/a.html?id={id}', '/a.html?id=', false],
    ['/a.html?id={id}', '/a.html?id=4&x=1', false],
    ['/a.html', '/a.html', true],
    ['/a.html', '/a.html?x=1', true],
    ['/a.html', 'https://h/a.html?x=1', true],
    ['/a.html', '/a.html#top', true],
    ['/a.html', '/b.html', false],
    ['/a.html', '/aXhtml', false],
    ['/a', '/a/b', false],
    ['/', 'http://h', true],
    ['/', '/?q=1', true],
    ['/p/{id}', '/p/12', true],
    ['/p/{id}', '/p/12?ref=x', true],
    ['/p/{id}', '/p/', false],
    ['/p/{id}', '/p/1/edit', false],
    ['/p/{id}/edit', '/p/1/edit', true],
    ['/{a}-{b}', '/x-y', true],
    // a hash route is another screen; a plain anchor or the root route is not
    ['/', 'http://h/#/cart', false],
    ['/index.html', 'http://h/index.html#/cart', false],
    ['/', 'http://h/#!/cart', false],
    ['/', 'http://h/#!cart', false],
    ['/a.html', '/a.html#section/2', true],
    ['/', 'http://h/#/', true],
    ['/', 'http://h/#!/', true],
    ['/#/cart', 'http://h/#/cart', true],
    ['/#/cart', 'http://h/#/inventory', false],
    ['/#/item/{id}', 'http://h/#/item/3?x=1', true],
    ['/商品/{id}', 'http://h/%E5%95%86%E5%93%81/3', true],
  ])('%s against %s: %s', (pattern, url, expected) => {
    expect(matches(pattern, url)).toBe(expected);
  });
});

describe('resolveUrl', () => {
  it('joins a plain screen to the base address', () => {
    expect(resolveUrl(site(), '/a.html')).toBe('http://shop.test/a.html');
    expect(resolveUrl(site({ baseUrl: 'http://shop.test/app/' }), '/a?x=1')).toBe('http://shop.test/app/a?x=1');
  });

  it('is null for a pattern without a remembered example', () => {
    expect(resolveUrl(site(), '/item?id={id}')).toBeNull();
  });

  it('uses the example, on the current base address', () => {
    const examples = { '/item?id={id}': 'http://old.host/item?id=4', '/p/{id}': '/p/9' };
    expect(resolveUrl(site({ examples }), '/item?id={id}')).toBe('http://shop.test/item?id=4');
    expect(resolveUrl(site({ examples }), '/p/{id}')).toBe('http://shop.test/p/9');
  });
});

describe('pathOnSite', () => {
  it('is the part of the address after the website address', () => {
    expect(pathOnSite(site(), 'http://shop.test/item?id=4#top')).toBe('/item?id=4#top');
    expect(pathOnSite(site(), 'http://shop.test')).toBe('/');
    expect(pathOnSite(site({ baseUrl: 'http://shop.test/app' }), 'http://shop.test/app/item?id=4')).toBe('/item?id=4');
    expect(pathOnSite(site({ baseUrl: 'http://shop.test/app' }), 'http://shop.test/app?x=1')).toBe('/?x=1');
  });

  it('is null for a page of another website', () => {
    expect(pathOnSite(site(), 'http://other.test/item')).toBeNull();
    expect(pathOnSite(site({ baseUrl: 'http://shop.test/app' }), 'http://shop.test/apple')).toBeNull();
    expect(pathOnSite(site(), '')).toBeNull();
  });
});

describe('movedAddress', () => {
  it.each([
    ['http://shop.test', '/a', 'https://www.shop.test/a', 'https://www.shop.test'],
    ['http://shop.test', '/a?x=1', 'https://shop.test/a?x=1#top', 'https://shop.test'],
    ['http://shop.test', '/', 'https://www.shop.test/', 'https://www.shop.test'],
    ['http://shop.test', '/a', 'https://shop.test/a/', 'https://shop.test'],
    ['http://shop.test/app', '/a', 'https://shop.test/app/a', 'https://shop.test/app'],
    ['http://shop.test', '/a', 'http://shop.test:8080/a', 'http://shop.test:8080'],
    // the same address, or another page of it
    ['http://shop.test', '/a', 'http://shop.test/a', null],
    ['http://shop.test', '/a', 'http://shop.test/b', null],
    // a sign-in host, also one that has a page of the same name
    ['http://shop.test', '/a', 'https://login.test/', null],
    ['http://shop.test', '/', 'https://login.test/?next=%2F', null],
    ['http://shop.test', '/login', 'https://login.test/login?service=shop', null],
    ['http://shop.test', '/a', 'about:blank', null],
  ])('%s, %s opened, %s arrived: %s', (baseUrl, path, arrived, expected) => {
    expect(movedAddress({ baseUrl }, baseUrl + path, arrived)).toBe(expected);
  });

  it('says nothing about a page that is not of the website', () => {
    expect(movedAddress(site(), 'http://other.test/a', 'https://other.test/a')).toBeNull();
    expect(movedAddress(site(), '', 'https://www.shop.test/a')).toBeNull();
  });
});

describe('onScreen', () => {
  it('is unsure about the same path at the address where the website answers', () => {
    const at = (url: string, moved: string | null = 'https://www.shop.test') => onScreen(site(), '/item?id={id}', url, moved);
    expect(at('http://shop.test/item?id=4')).toBe('yes');
    expect(at('https://www.shop.test/item?id=4')).toBe('unsure');
    expect(at('https://www.shop.test/item')).toBe('no');
    expect(at('https://login.test/item?id=4')).toBe('no');
    expect(at('https://www.shop.test/item?id=4', null)).toBe('no');
  });
});
