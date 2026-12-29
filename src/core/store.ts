import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync,
  writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Graph, Site } from './types';

type Check = (data: unknown) => boolean;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSettings: Check = (v) => isObject(v) && typeof v.annotator === 'string'
  && (v.installationId === undefined || typeof v.installationId === 'string');
const isSites: Check = (v) => Array.isArray(v) && v.every((s) => isObject(s) && typeof s.id === 'string'
  && typeof s.name === 'string' && typeof s.baseUrl === 'string' && isObject(s.examples) && Array.isArray(s.startStates));
const isGraph: Check = (v) => isObject(v) && typeof v.fingerprint === 'string' && typeof v.name === 'string'
  && typeof v.siteId === 'string' && typeof v.importedAt === 'string' && typeof v.status === 'string'
  && Array.isArray(v.transitions) && v.transitions.every(isObject) && isObject(v.screens) && isObject(v.answers);

/** undefined when the file is missing, unreadable or not what it should be. */
function parse(path: string, check: Check): unknown {
  try {
    const data: unknown = JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
    return check(data) ? data : undefined;
  } catch {
    return undefined;
  }
}

type Rename = (from: string, to: string) => void;

/** Replaces a file in one step, so that a crash leaves the old or the new content, never half of one. */
function replace(path: string, rename: Rename, fill: (tmp: string) => void): void {
  const tmp = `${path}.tmp`;
  fill(tmp);
  const fd = openSync(tmp, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  rename(tmp, path);
}

const HELD = ['EPERM', 'EACCES', 'EBUSY'];
const WAITS = [20, 40, 80, 160];

/** On Windows a virus scanner or a sync tool can hold a file for a moment: waits for it, a third of a second at most. */
function patient(rename: Rename): Rename {
  return (from, to) => {
    for (const wait of WAITS) {
      try {
        return rename(from, to);
      } catch (e) {
        if (!HELD.includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
      }
    }
    rename(from, to);
  };
}

export class Store {
  private readonly rename: Rename;

  constructor(private readonly dir: string, rename: Rename = renameSync) {
    this.rename = patient(rename);
  }

  load(): { annotator: string; installationId: string; sites: Site[]; graphs: Graph[]; damaged: string[] } {
    const damaged: string[] = [];
    const read = <T>(name: string, check: Check): T | undefined => {
      const path = join(this.dir, name);
      const main = parse(path, check);
      if (main !== undefined) return main as T;
      if (existsSync(path)) damaged.push(name);
      const backup = parse(`${path}.bak`, check);
      if (backup === undefined && !existsSync(path) && existsSync(`${path}.bak`)) damaged.push(`${name}.bak`);
      return backup as T | undefined;
    };

    const graphDir = join(this.dir, 'graphs');
    const files = existsSync(graphDir) ? readdirSync(graphDir) : [];
    // a .bak counts too, in case its main file is gone
    const names = new Set(files.map((f) => f.replace(/\.bak$/, '')).filter((f) => f.endsWith('.json')));
    const graphs = [...names].sort()
      // a copy under another name would show the same graph twice, and saving would not update it
      .map((f) => read<Graph>(`graphs/${f}`, (v) => isGraph(v) && `${(v as Graph).fingerprint}.json` === f))
      .filter((g) => g !== undefined)
      .sort((a, b) => a.importedAt.localeCompare(b.importedAt));

    const settings = read<{ annotator: string; installationId?: string }>('settings.json', isSettings);
    return {
      annotator: settings?.annotator ?? '',
      installationId: settings?.installationId ?? '',
      sites: read<Site[]>('sites.json', isSites) ?? [],
      graphs,
      damaged,
    };
  }

  setAnnotator(name: string, installationId: string): void {
    this.write('settings.json', { annotator: name, installationId }, isSettings);
  }

  saveSite(s: Site): void {
    const path = join(this.dir, 'sites.json');
    const sites = (parse(path, isSites) ?? parse(`${path}.bak`, isSites) ?? []) as Site[];
    const at = sites.findIndex((x) => x.id === s.id);
    if (at < 0) sites.push(s);
    else sites[at] = s;
    this.write('sites.json', sites, isSites);
  }

  saveGraph(g: Graph): void {
    if (!/^[\w-]+$/.test(g.fingerprint)) throw new Error(`bad fingerprint: ${g.fingerprint}`);
    this.write(`graphs/${g.fingerprint}.json`, g, isGraph);
  }

  private write(name: string, data: unknown, check: Check): void {
    const path = join(this.dir, name);
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path)) {
      // Only a good file becomes the backup; a damaged one is set aside, not overwritten.
      if (parse(path, check) !== undefined) replace(`${path}.bak`, this.rename, (tmp) => copyFileSync(path, tmp));
      else this.rename(path, `${path}.damaged-${Date.now()}`);
    }
    replace(path, this.rename, (tmp) => writeFileSync(tmp, JSON.stringify(data, null, 2)));
  }
}
