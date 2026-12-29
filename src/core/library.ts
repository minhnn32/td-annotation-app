import { randomUUID } from 'node:crypto';
import type { AppState, GraphSummary, GraphView, ImportOutcome, SavedStatus } from '../shared/api';
import { autoLabel, needsName, progress, suggestScreens } from './answers';
import { planImport, type ImportFile, type ImportRow } from './importPlan';
import { normaliseAddress, rowProblem } from './importRules';
import { isWebAddress } from './patterns';
import type { Store, Unusable } from './store';
import type { Granularity, Graph, GraphStatus, Reached, Reason, ScreenAnswer, ScreenExists, Site, SiteCopy, Step,
  StepKind, TransitionAnswer, Ync } from './types';

export const STATUSES: GraphStatus[] = ['todo', 'in_progress', 'done', 'skipped'];

export const EXISTS: ScreenExists[] = ['yes', 'error_page', 'redirect', 'cannot_access'];
export const GRANULARITY: Granularity[] = ['correct', 'too_broad', 'too_narrow'];
export const YNC: Ync[] = ['yes', 'no', 'cannot_verify'];
export const REACHED: Reached[] = ['yes', 'no', 'unsure'];
export const REASONS: Reason[] = ['wrong_step', 'missing_step', 'unneeded_step', 'bad_label', 'no_path'];

export const STEP_KINDS: StepKind[] = ['click', 'hover', 'fill', 'submit'];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string';
const isName = (v: unknown): v is string => isText(v) && v.trim() !== '';

const PATCH: Record<string, (v: unknown) => boolean> = {
  status: (v) => STATUSES.includes(v as GraphStatus),
  skipReason: isText,
  hidden: (v) => typeof v === 'boolean',
  name: isName,
};

const isStep = (v: unknown): v is Step =>
  isObject(v) && ['label', 'role', 'name', 'visibleText'].every((k) => isText(v[k])) && isName(v.selector) && isWebAddress(v.url)
  && STEP_KINDS.includes(v.kind as StepKind) && !needsName(v as unknown as Step);
const isOneOf = (list: string[], v: unknown): boolean => v === undefined || (isText(v) && list.includes(v));
const isStartState = (v: unknown): boolean =>
  isObject(v) && isName(v.name) && isText(v.startUrl) && v.startUrl.startsWith('/') && Array.isArray(v.steps) && v.steps.every(isStep);

const savedStep = ({ label, kind, role, selector, name, visibleText, url }: Step): Step =>
  ({ label, kind, role, selector, name, visibleText, url });

const copyOf = ({ id, name, baseUrl, former }: Site): SiteCopy => ({ id, name, baseUrl, ...(former && { former }) });

/** The website a graph file remembers; null when what it says cannot be used. */
function siteIn({ site, siteId }: Graph): Site | null {
  const copy: unknown = site;
  if (!isObject(copy) || copy.id !== siteId || !isName(copy.name) || !isText(copy.baseUrl)) return null;
  const baseUrl = normaliseAddress(copy.baseUrl);
  if (!baseUrl) return null;
  const former = Array.isArray(copy.former) ? copy.former.filter(isText) : [];
  return { id: siteId, name: copy.name, baseUrl, examples: {}, startStates: [], ...(former.length && { former }) };
}

/**
 * The annotator's graphs and websites, kept in memory and saved on every change. Everything that comes
 * from the window is checked here. Memory changes only after the file is written.
 */
export class Library {
  private annotator: string;
  /** A random number made once for this data folder; it says nothing about the person or the computer. */
  private installationId: string;
  private readonly sites: Site[];
  private readonly graphs: Graph[];
  private readonly damaged: string[];
  private readonly unusable: Unusable[];
  private planned: ImportRow[] = [];
  /** Called after a website was changed; `moved` when its address is another one. */
  onSiteChange: (site: Site, moved: boolean) => void = () => {};

  constructor(private readonly store: Store) {
    ({ annotator: this.annotator, installationId: this.installationId, sites: this.sites, graphs: this.graphs,
      damaged: this.damaged, unusable: this.unusable } = store.load());
    this.restoreSites();
  }

  /** Makes websites that are missing from the saved data again from what their graphs remember. */
  private restoreSites(): void {
    const found = new Map<string, Site>();
    for (const graph of this.graphs) {
      if (this.sites.some((s) => s.id === graph.siteId)) continue;
      const site = siteIn(graph);
      const other = found.get(graph.siteId);
      // the copy that has seen the most addresses is the latest
      if (site && (!other || (site.former?.length ?? 0) >= (other.former?.length ?? 0))) found.set(site.id, site);
    }
    for (const site of found.values()) {
      this.sites.push(site);
      try {
        this.store.saveSite(site);
      } catch {
        // the file cannot be written now: the next start does this again
      }
    }
  }

  state(): AppState {
    const graphs = this.graphs.map((g): GraphSummary => ({ fingerprint: g.fingerprint, name: g.name, siteId: g.siteId,
      status: g.status, skipReason: g.skipReason, hidden: g.hidden, ...progress(g),
      started: Object.keys(g.screens).length > 0 || Object.keys(g.answers).length > 0 }));
    return { annotator: this.annotator, sites: this.sites, graphs, damaged: this.damaged, unusable: this.unusable };
  }

  /** The graphs to export: those named, or all that are neither removed nor skipped. */
  toExport(fingerprints: unknown): { annotator: string; installation: string; graphs: Graph[]; sites: Site[] } {
    if (fingerprints !== null && !Array.isArray(fingerprints)) throw new Error('nothing to export');
    const graphs = fingerprints === null ? this.graphs.filter((g) => !g.hidden && g.status !== 'skipped')
      : [...new Set(fingerprints)].map((f) => this.graph(f));
    if (!graphs.length) throw new Error('there are no graphs to export');
    // a name saved by an earlier version has no number yet
    if (!this.installationId) this.saveAnnotator(this.annotator);
    return { annotator: this.annotator, installation: this.installationId, graphs, sites: this.sites };
  }

  setAnnotator(name: unknown): void {
    if (!isName(name)) throw new Error('type your name');
    this.saveAnnotator(name.trim());
  }

  private saveAnnotator(name: string): void {
    const id = this.installationId || randomUUID();
    this.store.setAnnotator(name, id);
    [this.annotator, this.installationId] = [name, id];
  }

  graph(fingerprint: unknown): Graph {
    const found = this.graphs.find((g) => g.fingerprint === fingerprint);
    if (!found) throw new Error('that graph is not in your list');
    return found;
  }

  site(id: unknown): Site {
    const found = this.sites.find((s) => s.id === id);
    if (!found) throw new Error("the address of this graph's website is missing from the saved data");
    return found;
  }

  /** All the annotation page needs; suggestions come from the annotator's other graphs of the website. */
  view(fingerprint: unknown): GraphView {
    const graph = this.graph(fingerprint);
    return { graph, site: this.site(graph.siteId),
      suggestions: suggestScreens(graph, this.graphs.filter((g) => !g.hidden)) };
  }

  answerScreen(fingerprint: unknown, screen: unknown, answer: unknown): SavedStatus {
    const graph = this.graph(fingerprint);
    if (!isText(screen) || !graph.transitions.some((t) => t.origin === screen || t.destination === screen)) {
      throw new Error('that screen is not in this graph');
    }
    if (!isObject(answer) || !isOneOf(EXISTS, answer.exists) || !isOneOf(GRANULARITY, answer.granularity)
      || !isText(answer.note)) throw new Error('that is not a valid answer');
    const { exists, granularity, note } = answer as unknown as ScreenAnswer;
    const saved: ScreenAnswer = { note };
    if (exists) saved.exists = exists;
    // only asked about a screen that exists
    if (exists === 'yes' && granularity) saved.granularity = granularity;
    return this.saveAnswer(graph, { screens: { ...graph.screens, [screen]: saved } });
  }

  answerTransition(fingerprint: unknown, index: unknown, answer: unknown): SavedStatus {
    const graph = this.graph(fingerprint);
    if (!Number.isInteger(index) || !graph.transitions[index as number]) {
      throw new Error('that transition is not in this graph');
    }
    if (!isObject(answer) || !isOneOf(YNC, answer.actions) || !isText(answer.note)
      || !Array.isArray(answer.reasons) || !answer.reasons.every((r) => REASONS.includes(r))
      || !Array.isArray(answer.correctedPath) || !answer.correctedPath.every(isStep)
      || !isOneOf(REACHED, answer.pathReached) || !['undefined', 'boolean'].includes(typeof answer.pathByHand)) {
      throw new Error('that is not a valid answer');
    }
    const { actions, reasons, note, correctedPath, pathReached, pathByHand } = answer as unknown as TransitionAnswer;
    const saved: TransitionAnswer = { reasons: actions === 'no' ? [...new Set(reasons)] : [], note,
      correctedPath: correctedPath.map(savedStep), updatedAt: new Date().toISOString() };
    if (actions) saved.actions = actions;
    if (saved.correctedPath.length && pathReached) saved.pathReached = pathReached;
    if (saved.correctedPath.length && pathByHand !== undefined) saved.pathByHand = pathByHand;
    return this.saveAnswer(graph, { answers: { ...graph.answers, [index as number]: saved } });
  }

  /** Answering starts a graph that was waiting or skipped; a finished one stays finished. */
  private saveAnswer(graph: Graph, change: Partial<Graph>): SavedStatus {
    if (graph.status === 'todo' || graph.status === 'skipped') change = { ...change, status: 'in_progress', skipReason: '' };
    this.save(graph, change);
    return { status: graph.status, skipReason: graph.skipReason };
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
    const site = this.siteAt(siteName.trim(), baseUrl);
    const graph: Graph = { fingerprint, name: name.trim(), siteId: site.id, site: copyOf(site), importedAt: new Date().toISOString(),
      transitions: row.transitions, status: 'todo', skipReason: '', hidden: false, screens: {}, answers: {} };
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
    const site = this.sites.find((s) => s.id === graph.siteId);
    const all: Partial<Graph> = { ...change, ...(site && { site: copyOf(site) }) };
    this.store.saveGraph({ ...graph, ...all });
    Object.assign(graph, all);
  }

  /** Its steps only prepare the website, so they are named by the app. */
  saveStartState(siteId: unknown, name: unknown, steps: Step[]): Site {
    const site = this.site(siteId);
    if (!isName(name)) throw new Error('the starting state needs a name');
    const trimmed = name.trim();
    if (site.startStates.some((s) => s.name === trimmed)) throw new Error(`there is already a starting state called "${trimmed}"`);
    if (!steps.length) throw new Error('there are no steps yet');
    const named = steps.map((step) => savedStep({ ...step, label: autoLabel(step) }));
    this.updateSite({ ...site, startStates: [...site.startStates, { name: trimmed, startUrl: '/', steps: named }] });
    return this.site(siteId);
  }

  removeStartState(siteId: unknown, name: unknown): Site {
    const site = this.site(siteId);
    this.updateSite({ ...site, startStates: site.startStates.filter((s) => s.name !== name) });
    return this.site(siteId);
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
    const before = this.sites[at];
    const moved = before.baseUrl !== address;
    const former = [...new Set([...before.former ?? [], before.baseUrl])].filter((a) => a !== address);
    const saved: Site = { id: before.id, name: name.trim(), baseUrl: address,
      examples: examples as Site['examples'], startStates: startStates as Site['startStates'], ...(former.length && { former }) };
    this.store.saveSite(saved);
    this.sites[at] = saved;
    if (moved || saved.name !== before.name) this.refreshCopies(saved.id);
    this.onSiteChange(saved, moved);
  }

  /** Writes a changed name or address into the graphs of the website too. */
  private refreshCopies(siteId: string): void {
    for (const graph of this.graphs.filter((g) => g.siteId === siteId)) {
      try {
        this.save(graph, {});
      } catch {
        // the website itself is saved; the graph gets it on its next save
      }
    }
  }
}
