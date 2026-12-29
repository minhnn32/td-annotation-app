// The addresses in a recorded path leave the computer. They can carry the session with the website, so only where they
// lead is kept: the path, the names of the parameters and a route hash. Works on relative addresses too.

/** Without ";name=value" parts, and with no value left after any "=". */
function cleanPart(part: string): string {
  const at = part.indexOf('?');
  const path = (at < 0 ? part : part.slice(0, at)).split('/')
    .map((segment) => segment.replace(/;.*/s, '').replace(/=[^&]*/g, '=')).join('/');
  // a parameter with nothing but "=" after its name, or without "=", can be a token by itself ("abc123==")
  const query = at < 0 ? '' : part.slice(at + 1).split('&').filter((p) => /=.*[^=]/s.test(p))
    .map((p) => p.slice(0, p.indexOf('=') + 1)).join('&');
  return query ? `${path}?${query}` : path;
}

export function cleanAddress(address: string): string {
  const at = address.indexOf('#');
  const before = (at < 0 ? address : address.slice(0, at)).replace(/^([a-z][a-z0-9+.-]*:)?\/\/[^/?#]*@/i, '$1//');
  // what follows a second "#" is no part of the route
  const hash = at < 0 ? '' : address.slice(at + 1).split('#')[0];
  // "#/..." and "#!..." name a screen; any other hash can be anything, such as a token
  return cleanPart(before) + (/^[/!]/.test(hash) ? `#${cleanPart(hash)}` : '');
}

/** A recorded selector can name a link by its address. */
export const cleanSelector = (selector: string): string => selector.replace(/\[href="((?:\\.|[^"\\])*)"\]/g, (_, quoted) => {
  const address = (quoted as string).replace(/\\a /g, '\n').replace(/\\(.)/g, '$1');
  return `[href="${cleanAddress(address).replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"]`;
});
