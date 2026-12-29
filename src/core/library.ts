import { randomUUID } from 'node:crypto';
import type { AppState, GraphSummary, ImportOutcome } from '../shared/api';
import { progress } from './answers';
import { planImport, type ImportFile, type ImportRow } from './importPlan';
import { normaliseAddress, rowProblem } from './importRules';
import type { Store } from './store';
import type { Graph, GraphStatus, Site } from './types';

const STATUSES: GraphStatus[] = ['todo', 'in_progress', 'done', 'skipped'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isName = (v: unknown): v is string => isText(v) && v.trim() !== '';

const PATCH: Record<string, (v: unknown) => boolean> = {
  status: (v) => STATUSES.includes(v as GraphStatus),
  skipReason: isText,
  hidden: (v) => typeof v === 'boolean',
  name: isName,
};

const isStep = (v: unknown): boolean =>
  isObject(v) && ['label', 'kind', 'role', 'selector', 'visibleText', 'url'].every((k) => isText(v[k]));
const isStartState = (v: unknown): boolean =>
  isObject(v) && isText(v.name) && isText(v.startUrl) && Array.isArray(v.steps) && v.steps.every(isStep);

/**
 * The annotator's graphs and websites, kept in memory and saved on every change. Everything that comes
 * from the window is checked here. Memory changes only after the file is written.
 */
export class Library {
  private annotator: string;
  private readonly sites: Site[];
  private readonly graphs: Graph[];
  private readonly damaged: string[];
  private planned: ImportRow[] = [];

  constructor(private readonly store: Store) {
    ({ annotator: this.annotator, sites: this.sites, graphs: this.graphs, damaged: this.damaged } = store.load());
  }

  state(): AppState {
    const graphs = this.graphs.map((g): GraphSummary => ({ fingerprint: g.fingerprint, name: g.name, siteId: g.siteId,
      status: g.status, skipReason: g.skipReason, hidden: g.hidden, ...progress(g),
      started: Object.keys(g.screens).length > 0 || Object.keys(g.answers).length > 0 }));
    return { annotator: this.annotator, sites: this.sites, graphs, damaged: this.damaged };
  }

  setAnnotator(name: unknown): void {
    if (!isName(name)) throw new Error('type your name');
    const trimmed = name.trim();
    this.store.setAnnotator(trimmed);
    this.annotator = trimmed;
  }

  graph(fingerprint: unknown): Graph {
    const found = this.graphs.find((g) => g.fingerprint === fingerprint);
    if (!found) throw new Error('that graph is not in your list');
    return found;
  }

  /** Plans an import and remembers what was read, so that importRows only has to be told which rows. */
  plan(files: ImportFile[]): ImportRow[] {
    this.planned = planImport(files, this.sites, this.graphs);
    return this.planned;
  }

  importRows(requests: unknown): ImportOutcome[] {
    if (!Array.isArray(requests)) throw new Error('nothing to import');
    return requests.map((request): ImportOutcome => {
      const fingerprint = isObject(request) && isText(request.fingerprint) ? request.fingerprint : '';
      try {
        return { fingerprint, ok: true, message: this.importRow(request) };
      } catch (e) {
        return { fingerprint, ok: false, message: e instanceof Error ? e.message : String(e) };
      }
    });
  }

  private importRow(request: unknown): string {
    const again = 'choose the folder or files again';
    if (!isObject(request)) throw new Error(again);
    const { fingerprint, name, siteName, baseUrl } = request;
    if (!isText(fingerprint) || !isText(name) || !isText(siteName) || !isText(baseUrl)) throw new Error(again);
    // the first row with this content is the one that can be imported
    const row = this.planned.find((r) => r.fingerprint === fingerprint && r.result !== 'invalid');
    if (!row) throw new Error(again);

    const stored = this.graphs.find((g) => g.fingerprint === fingerprint);
    if (stored) {
      if (!stored.hidden) throw new Error(`already in my list as "${stored.name}"`);
      this.save(stored, { hidden: false });
      return 'restored to my list';
    }

    const problem = rowProblem({ name, siteName, baseUrl }, new Set(this.graphs.map((g) => g.name)));
    if (problem) throw new Error(problem);
    const graph: Graph = { fingerprint, name: name.trim(), siteId: this.siteAt(siteName.trim(), baseUrl).id,
      importedAt: new Date().toISOString(), transitions: row.transitions, status: 'todo', skipReason: '',
      hidden: false, screens: {}, answers: {} };
    this.store.saveGraph(graph);
    this.graphs.push(graph);
    return 'imported';
  }

  /** The website with this address, created when there is none yet. */
  private siteAt(name: string, address: string): Site {
    const baseUrl = normaliseAddress(address)!;
    const known = this.sites.find((s) => s.baseUrl === baseUrl);
    if (known) return known;
    const site: Site = { id: randomUUID(), name, baseUrl, examples: {}, startStates: [] };
    this.store.saveSite(site);
    this.sites.push(site);
    return site;
  }

  updateGraph(fingerprint: unknown, patch: unknown): void {
    const graph = this.graph(fingerprint);
    if (!isObject(patch) || !Object.entries(patch).every(([key, value]) => Object.hasOwn(PATCH, key) && PATCH[key](value))) {
      throw new Error('that change is not allowed');
    }
    const change = { ...patch } as Partial<Graph>;
    if (change.name !== undefined) {
      change.name = change.name.trim();
      if (this.graphs.some((g) => g !== graph && g.name === change.name)) {
        throw new Error(`another graph is already called "${change.name}"`);
      }
    }
    this.save(graph, change);
  }

  private save(graph: Graph, change: Partial<Graph>): void {
    this.store.saveGraph({ ...graph, ...change });
    Object.assign(graph, change);
  }

  updateSite(site: unknown): void {
    const refuse = (why: string) => new Error(`the website was not saved: ${why}`);
    if (!isObject(site)) throw refuse('no data');
    const at = this.sites.findIndex((s) => s.id === site.id);
    if (at < 0) throw refuse('it is not known');
    const { name, baseUrl, examples, startStates } = site;
    const address = isText(baseUrl) ? normaliseAddress(baseUrl) : null;
    if (!isName(name)) throw refuse('it needs a name');
    if (!address) throw refuse('the address must start with http:// or https://');
    const other = this.sites.find((s, i) => i !== at && s.baseUrl === address);
    if (other) throw refuse(`this address belongs to "${other.name}"`);
    if (!isObject(examples) || !Object.values(examples).every(isText)) throw refuse('bad example pages');
    if (!Array.isArray(startStates) || !startStates.every(isStartState)) throw refuse('bad starting states');
    const saved: Site = { id: this.sites[at].id, name: name.trim(), baseUrl: address,
      examples: examples as Site['examples'], startStates: startStates as Site['startStates'] };
    this.store.saveSite(saved);
    this.sites[at] = saved;
  }
}
