import { closeSync, copyFileSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync,
  writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Graph, Site } from './types';

type Check = (data: unknown) => boolean;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isSettings: Check = (v) => isObject(v) && typeof v.annotator === 'string'
  && (v.installationId === undefined || typeof v.installationId === 'string');
const isSiteList: Check = (v) => Array.isArray(v) && v.every((s) => isObject(s) && typeof s.id === 'string'
  && typeof s.name === 'string' && typeof s.baseUrl === 'string' && isObject(s.examples) && Array.isArray(s.startStates)
  && (s.former === undefined || (Array.isArray(s.former) && s.former.every((x) => typeof x === 'string'))));
/** Before there was a version the file was only the list. */
const isSites: Check = (v) => isSiteList(v) || (isObject(v) && isSiteList(v.sites));
const siteList = (data: unknown): Site[] => (Array.isArray(data) ? data : (data as { sites: Site[] }).sites);
const isGraph: Check = (v) => isObject(v) && typeof v.fingerprint === 'string' && typeof v.name === 'string'
  && typeof v.siteId === 'string' && typeof v.importedAt === 'string' && typeof v.status === 'string'
  && Array.isArray(v.transitions) && v.transitions.every(isObject) && isObject(v.screens) && isObject(v.answers);

/** The format of the files written here. A file without a version is from before there was one, and is read as 1. */
const VERSION = 1;

/** What became of reading a file. `locked`: it is there, but its content could not be read, so nothing is known about it. */
type Read = { is: 'good' | 'newer'; data: unknown } | { is: 'missing' | 'damaged' | 'locked' };

/** A file that is neither loaded nor written while the app runs, and the name of its graph when that is known. */
export interface Unusable { file: string; why: 'locked' | 'newer'; graph?: string }

const nameIn = (data: unknown): string | undefined => (isObject(data) && typeof data.name === 'string' ? data.name : undefined);

type Rename = (from: string, to: string) => void;

type ReadFile = (path: string) => string;

const codeOf = (e: unknown): string => (e as NodeJS.ErrnoException).code ?? '';
/** On Windows a virus scanner or a sync tool can hold a file for a moment. */
const HELD = ['EPERM', 'EACCES', 'EBUSY', 'EIO', 'UNKNOWN'];
const WAITS = [20, 40, 80, 160];
/** The longest wait of all files together at the start, when the window is not there yet. */
const START_PATIENCE = 2000;

const REFUSED: Record<Unusable['why'], string> = {
  locked: 'could not be read when the app started, so the app does not change it: restart the app',
  newer: 'was made by a newer version of the app, so this version does not change it: use the newer version',
};

export class Store {
  /** Why files must be left alone, by name. */
  private readonly refused = new Map<string, Unusable['why']>();
  /** How long to wait for held files in all, in milliseconds. */
  private patience = Infinity;

  constructor(private readonly dir: string, private readonly rename: Rename = renameSync,
    private readonly readFile: ReadFile = (path) => readFileSync(path, 'utf8')) {}

  load(): { annotator: string; installationId: string; sites: Site[]; graphs: Graph[]; damaged: string[]; unusable: Unusable[] } {
    const damaged: string[] = [];
    const unusable: Unusable[] = [];
    this.patience = START_PATIENCE;
    const leave = (file: string, why: Unusable['why'], graph?: string): undefined => {
      this.refused.set(file, why);
      unusable.push({ file, why, ...(graph !== undefined && { graph }) });
    };
    const load = (name: string, check: Check): unknown => {
      const main = this.read(name, check);
      if (main.is === 'good') return main.data;
      if (main.is === 'newer') return leave(name, 'newer', nameIn(main.data));
      const backup = this.read(`${name}.bak`, check);
      // the backup is older than what cannot be read now: it only tells the name
      if (main.is === 'locked') return leave(name, 'locked', 'data' in backup ? nameIn(backup.data) : undefined);
      if (backup.is === 'locked' || backup.is === 'newer') return leave(name, backup.is, 'data' in backup ? nameIn(backup.data) : undefined);
      if (main.is === 'damaged') damaged.push(name);
      else if (backup.is === 'damaged') damaged.push(`${name}.bak`);
      return backup.is === 'good' ? backup.data : undefined;
    };

    const graphDir = join(this.dir, 'graphs');
    const files = existsSync(graphDir) ? readdirSync(graphDir) : [];
    // a .bak counts too, in case its main file is gone
    const names = new Set(files.map((f) => f.replace(/\.bak$/, '')).filter((f) => f.endsWith('.json')));
    const graphs = [...names].sort()
      // a copy under another name would show the same graph twice, and saving would not update it
      .map((f) => load(`graphs/${f}`, (v) => isGraph(v) && `${(v as Graph).fingerprint}.json` === f))
      .filter((g) => g !== undefined)
      .map((g): Graph => {
        const { version: _, ...graph } = g as Graph & { version?: number };
        return graph;
      })
      .sort((a, b) => a.importedAt.localeCompare(b.importedAt));

    const settings = load('settings.json', isSettings) as { annotator: string; installationId?: string } | undefined;
    const sites = load('sites.json', isSites);
    this.patience = Infinity;
    return {
      annotator: settings?.annotator ?? '',
      installationId: settings?.installationId ?? '',
      sites: sites === undefined ? [] : siteList(sites),
      graphs,
      damaged,
      unusable,
    };
  }

  setAnnotator(name: string, installationId: string): void {
    this.write('settings.json', { annotator: name, installationId }, isSettings);
  }

  saveSite(s: Site): void {
    let saved = this.readToWrite('sites.json', isSites);
    if (saved.is !== 'good') saved = this.readToWrite('sites.json.bak', isSites);
    const sites = saved.is === 'good' ? siteList(saved.data) : [];
    const at = sites.findIndex((x) => x.id === s.id);
    if (at < 0) sites.push(s);
    else sites[at] = s;
    this.write('sites.json', { sites }, isSites);
  }

  saveGraph(g: Graph): void {
    if (!/^[\w-]+$/.test(g.fingerprint)) throw new Error(`bad fingerprint: ${g.fingerprint}`);
    this.write(`graphs/${g.fingerprint}.json`, g, isGraph);
  }

  private read(name: string, check: Check): Read {
    let text: string;
    try {
      text = this.patiently(() => this.readFile(join(this.dir, name)));
    } catch (e) {
      if (codeOf(e) === 'ENOENT') return { is: 'missing' };
      // a folder with the name of a file
      return { is: codeOf(e) === 'EISDIR' ? 'damaged' : 'locked' };
    }
    let data: unknown;
    try {
      data = JSON.parse(text.replace(/^\uFEFF/, ''));
    } catch {
      return { is: 'damaged' };
    }
    const version = isObject(data) ? data.version ?? VERSION : VERSION;
    if (typeof version === 'number' && version > VERSION) return { is: 'newer', data };
    return version === VERSION && check(data) ? { is: 'good', data } : { is: 'damaged' };
  }

  /** Throws when the file must not be written, now or at all. */
  private readToWrite(name: string, check: Check): Read {
    const main = name.replace(/\.bak$/, '');
    const refused = this.refused.get(main);
    if (refused) throw new Error(`the file ${main} ${REFUSED[refused]}`);
    const read = this.read(name, check);
    if (read.is === 'newer') throw new Error(`the file ${main} ${REFUSED.newer}`);
    if (read.is === 'locked') throw new Error(`another program is using the file ${name}`);
    return read;
  }

  private write(name: string, data: object, check: Check): void {
    const path = join(this.dir, name);
    const before = this.readToWrite(name, check);
    mkdirSync(dirname(path), { recursive: true });
    // Only a good file becomes the backup; a damaged one is set aside, not overwritten.
    if (before.is === 'good') this.replace(`${path}.bak`, (tmp) => copyFileSync(path, tmp));
    else if (before.is === 'damaged') this.patiently(() => this.rename(path, `${path}.damaged-${Date.now()}`));
    this.replace(path, (tmp) => writeFileSync(tmp, JSON.stringify({ version: VERSION, ...data }, null, 2)));
  }

  /** Replaces a file in one step, so that a crash leaves the old or the new content, never half of one. */
  private replace(path: string, fill: (tmp: string) => void): void {
    const tmp = `${path}.tmp`;
    this.patiently(() => fill(tmp));
    const fd = this.patiently(() => openSync(tmp, 'r+'));
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    this.patiently(() => this.rename(tmp, path));
  }

  /** Tries again while the file is held, for a third of a second at most. */
  private patiently<T>(work: () => T): T {
    for (const wait of WAITS) {
      try {
        return work();
      } catch (e) {
        if (!HELD.includes(codeOf(e)) || this.patience <= 0) throw e;
        this.patience -= wait;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, wait);
      }
    }
    return work();
  }
}
