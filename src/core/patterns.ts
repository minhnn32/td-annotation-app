import type { Reached, Site } from './types';

const PLACEHOLDER = /\{[^{}]+\}/;

export const isPattern = (p: string): boolean => PLACEHOLDER.test(p);

export function isWebAddress(url: unknown): url is string {
  return typeof url === 'string' && URL.canParse(url) && ['http:', 'https:'].includes(new URL(url).protocol);
}

function decode(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/** Path, query and hash of an absolute or relative URL: the host is dropped. */
function location(url: string): string {
  const u = new URL(url, 'http://localhost');
  return u.pathname + u.search + u.hash;
}

const split = (s: string, mark: string): [string, string | undefined] => {
  const at = s.indexOf(mark);
  return at < 0 ? [s, undefined] : [s.slice(0, at), s.slice(at + 1)];
};

function partMatches(pattern: string, value: string): boolean {
  const source = pattern
    .split(/(\{[^{}]+\})/)
    .map((piece, i) => (i % 2 ? '[^/?&#]+' : piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${source}$`).test(value);
}

/** Matches "path?query"; a pattern without a query accepts any query. */
function pathMatches(pattern: string, value: string): boolean {
  const [path, query] = split(pattern, '?');
  const [valuePath, valueQuery] = split(value, '?');
  if (!partMatches(path, valuePath)) return false;
  return query === undefined || (valueQuery !== undefined && partMatches(query, valueQuery));
}

/** A "#/..." or "#!..." hash names a screen of its own, except the bare root route. */
const isRoute = (hash: string): boolean => /^[/!]/.test(hash) && !/^!?\/?$/.test(hash);

export function matches(pattern: string, url: string): boolean {
  const [before, hash] = split(decode(pattern), '#');
  const [valueBefore, valueHash] = split(decode(location(url)), '#');
  if (!pathMatches(before, valueBefore)) return false;
  if (hash === undefined) return !isRoute(valueHash ?? '');
  return valueHash !== undefined && pathMatches(hash, valueHash);
}

/** The address to open for a screen; null for a pattern without a remembered example. */
export function resolveUrl(site: Site, screen: string): string | null {
  let path = screen;
  if (isPattern(screen)) {
    const example = site.examples[screen];
    if (!example) return null;
    // An absolute example moves with the site's address.
    if (!example.startsWith('/')) return new URL(location(example), site.baseUrl).href;
    path = example;
  }
  return site.baseUrl.replace(/\/+$/, '') + path;
}

/** The path of a page below the website's address, in the form screens are written; null for a page elsewhere. */
export function pathOnSite(site: Pick<Site, 'baseUrl'>, url: string): string | null {
  if (!URL.canParse(url)) return null;
  const base = new URL(site.baseUrl);
  const page = new URL(url);
  const prefix = base.pathname.replace(/\/+$/, '');
  if (page.origin !== base.origin) return null;
  if (page.pathname !== prefix && !page.pathname.startsWith(`${prefix}/`)) return null;
  return (page.pathname.slice(prefix.length) || '/') + page.search + page.hash;
}

/** Path without a last "/", and query. */
const pageIn = (url: string): string => {
  const { pathname, search } = new URL(url);
  return pathname.replace(/\/+$/, '') + search;
};

/**
 * The address at which the website really answers: `asked`, a page of the website, was opened and the same page arrived from
 * another one, as from https://www.… A sign-in service answers with a page or parameters of its own: then null.
 */
export function movedAddress(site: Pick<Site, 'baseUrl'>, asked: string, arrived: string): string | null {
  if (pathOnSite(site, asked) === null || !isWebAddress(arrived)) return null;
  const { origin } = new URL(arrived);
  const base = new URL(site.baseUrl);
  if (origin === base.origin || pageIn(asked) !== pageIn(arrived)) return null;
  return origin + base.pathname.replace(/\/+$/, '');
}

/** Whether a page is this screen: unsure about the right path at `moved`, the other address at which the website answers. */
export function onScreen(site: Pick<Site, 'baseUrl'>, screen: string, url: string, moved: string | null): Reached {
  const isAt = (baseUrl: string): boolean => {
    const path = pathOnSite({ baseUrl }, url);
    return path !== null && matches(screen, path);
  };
  return isAt(site.baseUrl) ? 'yes' : moved !== null && isAt(moved) ? 'unsure' : 'no';
}

export const movedText = (site: Pick<Site, 'baseUrl'>, moved: string): string =>
  `This website answers at ${moved}, but its address here is ${site.baseUrl}.`;
