import type { Graph, Site, Transition } from './types';
import { fingerprint, parseDiagram } from './validate';

export interface ImportFile { relPath: string; text: string | null; readError?: string }
export type ImportResult = 'new' | 'already_in_list' | 'restore_hidden' | 'name_clash' | 'invalid';
export interface ImportRow { relPath: string; name: string; siteName: string; baseUrl: string; count: number;
  result: ImportResult; message: string; selected: boolean; fingerprint: string; transitions: Transition[] }

export function isIgnored(relPath: string): boolean {
  const path = relPath.toLowerCase();
  return !path.endsWith('.json') || /\.gold(\.rejected|\.meta)?\.json$/.test(path);
}

const fileName = (relPath: string): string => relPath.split(/[\\/]/).pop()!.replace(/\.json$/i, '');

/** Whether the file name starts with the website name, up to a separator. */
const startsWithSite = (name: string, site: string): boolean =>
  name.startsWith(site) && /^([-_.]|$)/.test(name.slice(site.length));

/** The known site with the longest name that starts the file name. */
function siteOf(name: string, sites: Site[]): Site | undefined {
  return sites.filter((s) => startsWithSite(name, s.name)).sort((a, b) => b.name.length - a.name.length)[0];
}

function freeName(name: string, taken: Set<string>): string {
  let n = 2;
  while (taken.has(`${name}-${n}`)) n++;
  return `${name}-${n}`;
}

export function planImport(files: ImportFile[], sites: Site[], graphs: Graph[]): ImportRow[] {
  const wanted = files.filter((f) => !isIgnored(f.relPath));
  const inList = new Map(graphs.map((g) => [g.fingerprint, g]));
  const names = new Set(graphs.map((g) => g.name));
  // a suggested name must not be the name of another file of this import either
  const fileNames = wanted.map((f) => fileName(f.relPath));
  const reserved = new Set([...names, ...fileNames]);
  // for a website not known yet: the shortest file name of this import that starts this one
  const newSiteName = (name: string): string =>
    fileNames.filter((stem) => startsWithSite(name, stem)).sort((a, b) => a.length - b.length)[0] ?? name;
  const seen = new Map<string, ImportRow>();   // fingerprint -> row of the first file with that content

  return wanted.map((file): ImportRow => {
    const name = fileName(file.relPath);
    const invalid = (message: string): ImportRow => ({ relPath: file.relPath, name, siteName: '', baseUrl: '',
      count: 0, result: 'invalid', message, selected: false, fingerprint: '', transitions: [] });
    if (file.text === null) return invalid(file.readError ?? 'the file could not be read');
    let transitions: Transition[];
    let print: string;
    try {
      const parsed = parseDiagram(file.text);
      if (!parsed.ok) return invalid(`not a diagram: ${parsed.error}`);
      transitions = parsed.transitions;
      print = fingerprint(transitions);
    } catch (e) {
      // e.g. a value nested too deeply to hash: that file fails, not the import
      return invalid(`not a diagram: it could not be processed (${e instanceof Error ? e.message : e})`);
    }

    const site = siteOf(name, sites);
    const row: ImportRow = { relPath: file.relPath, name, siteName: site?.name ?? newSiteName(name), baseUrl: site?.baseUrl ?? '',
      count: transitions.length, result: 'new', message: 'new', selected: true, fingerprint: print, transitions };

    const same = inList.get(print);
    const earlier = seen.get(print);
    if (same) {
      // the same content as a stored graph: show that graph, whatever this file is called
      const stored = sites.find((x) => x.id === same.siteId);
      Object.assign(row, { name: same.name }, stored && { siteName: stored.name, baseUrl: stored.baseUrl });
    } else if (earlier) {
      Object.assign(row, { name: earlier.name, siteName: earlier.siteName, baseUrl: earlier.baseUrl });
    }
    if (!earlier) seen.set(print, row);

    if (same && !same.hidden) {
      return { ...row, result: 'already_in_list', selected: false, message: `already in my list as "${same.name}"` };
    }
    if (earlier) {
      return { ...row, result: 'already_in_list', selected: false, message: `same content as ${earlier.relPath}` };
    }
    if (same) {
      return Object.assign(row, { result: 'restore_hidden', message: 'removed from my list before: import to restore it' });
    }
    if (names.has(name)) {
      const free = freeName(name, reserved);
      names.add(free);
      reserved.add(free);
      return Object.assign(row, { name: free, result: 'name_clash', selected: false,
        message: `same name as "${name}", different content: suggested name "${free}"` });
    }
    names.add(name);
    return row;
  });
}
