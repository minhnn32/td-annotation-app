// Used by the window (while the annotator types) and by the main process (before it saves):
// it must not import anything from Node.

/** The website address in the form it is stored and compared in; null when it is not a web address. */
export function normaliseAddress(text: string): string | null {
  const typed = text.trim();
  if (!/^https?:\/\/[^/]/i.test(typed)) return null;
  try {
    const url = new URL(typed);
    if (url.username || url.password) return null;
    return url.origin + url.pathname.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** Not a mistake, only something still to type: the preview shows it quietly. */
export const ADDRESS_NEEDED = 'address needed';

/** Why a row of the import preview cannot be imported, with what to do about it; null when it can. */
export function rowProblem(row: { name: string; siteName: string; baseUrl: string }, taken: Set<string>): string | null {
  const name = row.name.trim();
  if (!name) return 'type a name for this graph';
  if (taken.has(name)) return `another graph is already called "${name}": type a different name`;
  if (!row.siteName.trim()) return "type the website's name";
  if (!row.baseUrl.trim()) return ADDRESS_NEEDED;
  if (!normaliseAddress(row.baseUrl)) return 'the address must start with http:// or https://, without a user name';
  return null;
}
