// The bridge between the window and the main process: window.api, built by src/preload/app.ts.
import type { Suggestions } from '../core/answers';
import type { ImportRow } from '../core/importPlan';
import type { Combined } from '../core/results';
import type { SkippedGraph } from '../core/results';
import type { Unusable } from '../core/store';
import type { Graph, GraphStatus, Reached, ScreenAnswer, Site, Step, TransitionAnswer } from '../core/types';
import type { ShortcutId } from './shortcuts';

/** What the graph list needs to know about a graph; the transitions stay in the main process. */
export interface GraphSummary { fingerprint: string; name: string; siteId: string; status: GraphStatus;
  skipReason: string; hidden: boolean; done: number; total: number;
  /** Whether any question of the graph has been answered. */
  started: boolean }
export interface AppState { annotator: string; sites: Site[]; graphs: GraphSummary[]; 
  /** Files that were damaged: their backup was loaded, if there was one. */
  damaged: string[]; unusable: Unusable[] }

export type PreviewRow = Omit<ImportRow, 'transitions'>;
export interface Preview { rows: PreviewRow[]; ignored: number; unreadableFolders: string[] }
export interface ImportRequest { fingerprint: string; name: string; siteName: string; baseUrl: string }
export interface ImportOutcome { fingerprint: string; ok: boolean; message: string }

export type GraphPatch = Partial<Pick<Graph, 'status' | 'skipReason' | 'hidden' | 'name'>>;

export interface GraphView { graph: Graph; site: Site; suggestions: Suggestions }
/** An answer can change the graph's status, for example from "to do" to "in progress". */
export type SavedStatus = Pick<Graph, 'status' | 'skipReason'>;
/** A call to save one answer, as data: method and arguments. */
export type SaveCall =
  | [method: 'answerScreen', fingerprint: string, screen: string, answer: ScreenAnswer]
  | [method: 'answerTransition', fingerprint: string, index: number, answer: TransitionAnswer];

/** An answer that could not be saved: its place in the calls, and why. */
export interface SaveFailure { call: number; reason: string }

export interface Rect { x: number; y: number; width: number; height: number }
export interface BrowserState {
  /** The page being opened, or the page shown; empty before the first one. */
  url: string;
  title: string;
  loading: boolean;
  /** The page asked for has not arrived, so an earlier one is still shown. */
  waiting: boolean;
  /** Set when the website answers with an error, for example "404 Not found". */
  status?: string;
  /** The address the page was loaded from, to which the status belongs: a page can change its address without loading. */
  loaded: string;
  /** Why the page could not be opened. */
  error?: string;
  /** With an error: the page before it is still there and can be shown with showPageBefore. */
  pageBefore: boolean;
  /** The website answered with a login page instead of the page that was asked for. */
  loginRedirect: boolean;
  /** A click was cancelled because it could not be checked. */
  unchecked: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** The page is at another address than the website has here; this is the address the website should have. */
  movedTo?: string;
}

/** An action on the website, as its preload reports it: untrusted, and never with the text typed into a field. */
export interface SiteStep extends Omit<Step, 'label'> {
  /** Whether it is about a field, so that a click only goes before typing. */
  field: boolean }
/** A click could not be checked by the guard and was cancelled; went into a frame, which is not recorded; or was made by the
 * page itself for a key, so that no step came of it. */
export type SiteProblem = 'unchecked' | 'frame' | 'lost';
/** The label is the visible text, so it can be missing or useless until the annotator gives a name. */
export interface RecordedStep extends Step { id: number }
/** Ways to another page that are not actions on the page. */
export type ByHand = 'address' | 'back' | 'forward' | 'reload';
/** Also: an action that could not be recorded, or that came after the last step there is room for; a deleted step. */
export type RecordingWarning = ByHand | 'lost' | 'full' | 'frame' | 'deleted';
export interface RecordingState { active: boolean; steps: RecordedStep[]; warnings: RecordingWarning[];
  /** The steps led to the destination, and it is the page shown. */
  reached: Reached;
  /** Why it is unsure: the page is at another address of the website, or a step was deleted. */
  unsure?: 'address' | 'deleted' }

/** One step of a replay to find on the page: by what was recorded, or by the label a diagram gives. */
export interface Wanted { label: string; recorded?: Pick<Step, 'selector' | 'name' | 'visibleText'>;
  /** Put the keyboard there. */
  focus: boolean }
/** Sent to the website's preload: find, scroll to and highlight an element; wait until the page is quiet, after a click or not;
 * remove the highlight and give up looking; or only answer. */
export type SiteRequest = { do: 'find'; wanted: Wanted } | { do: 'settle'; clicked: boolean } | { do: 'clear' } | { do: 'ping' };
export const FOUND_STATES = ['ready', 'missing', 'covered', 'moving', 'changing', 'disabled'] as const;
/** What the website's preload answers to "find": untrusted. */
export interface Found { state: typeof FOUND_STATES[number];
  /** How many elements fit; the first is used. */
  count: number;
  /** Where to click, in CSS pixels of the page's view. */
  x: number; y: number;
  /** What covers it. */
  by: string;
  /** Something to type in or choose from. */
  field: boolean;
  /** There are fields that belong to it, so that it probably sends them. */
  form: boolean;
  /** It is what was clicked last, and nothing has changed on the page since. */
  idle: boolean }

/** How a replay ended, or how it is going: `several` when more than one element fitted a step. */
export type ReplayOutcome = 'done' | 'not_found' | 'several' | 'stopped' | 'needs_input';
export interface ReplayProgress { title: string; step: number; total: number; outcome: ReplayOutcome; message: string;
  /** Paused: the annotator does something and then continues it. */
  state: 'running' | 'paused' | 'ended';
  /** What to know besides, such as steps for which several elements fitted. */
  notes: string[];
  /** At the destination, or the starting state is ready. */
  reached: boolean;
  /** The destination is shown, but the app cannot tell whether the steps are right. */
  unsure: boolean }

interface AppMethods {
  getState(): Promise<AppState>;
  setAnnotator(name: string): Promise<void>;
  /** null when the dialog was closed without choosing. */
  chooseFolder(): Promise<Preview | null>;
  chooseFiles(): Promise<Preview | null>;
  importRows(rows: ImportRequest[]): Promise<ImportOutcome[]>;
  updateGraph(fingerprint: string, patch: GraphPatch): Promise<void>;
  updateSite(site: Site): Promise<void>;
  openGraph(fingerprint: string): Promise<GraphView>;
  answerScreen(fingerprint: string, screen: string, answer: ScreenAnswer): Promise<SavedStatus>;
  answerTransition(fingerprint: string, index: number, answer: TransitionAnswer): Promise<SavedStatus>;
}

interface BrowserMethods {
  /** Chooses the website whose saved session the browser column uses; null unloads the page. */
  useSite(siteId: string | null): Promise<void>;
  /** Resolves when the page has loaded, failed, or was replaced by a later one; the outcome is in onState. */
  open(url: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  /** After a page that never arrived: shows the page that was open before. */
  showPageBefore(): Promise<void>;
  /** Signs out of the website by deleting its cookies and stored data. */
  resetSite(siteId: string): Promise<void>;
  /** Where the website is drawn, in CSS pixels of the window; null hides it. */
  setBounds(rect: Rect | null): Promise<void>;
}

interface RecordingMethods {
  /** Opens the source of a transition; recording is on from the moment that page arrives. */
  start(fingerprint: string, index: number): Promise<void>;
  stop(): Promise<void>;
  /** Adds a hover over the element under the pointer. */
  addHover(): Promise<void>;
  removeStep(id: number): Promise<void>;
}

interface ReplayMethods {
  /** Each opens a page and does the steps; resolves when the replay has ended, whatever the outcome. */
  runPath(fingerprint: string, index: number, pathIndex: number): Promise<void>;
  runCorrected(fingerprint: string, index: number): Promise<void>;
  runStartState(siteId: string, name: string): Promise<void>;
  /** Goes on after the annotator has filled in the fields. */
  resume(): Promise<void>;
  stop(): Promise<void>;
}

interface StartStateMethods {
  /** Opens the home page and records from there; the steps come through recording.onChange. */
  record(siteId: string): Promise<void>;
  /** Saves what was recorded. Both return the website as it is now. */
  save(name: string): Promise<Site>;
  remove(siteId: string, name: string): Promise<Site>;
}

/** What the Combine page shows; the rows of the CSV stay in the main process. */
export type CombineView = Omit<Combined, 'rows'>;

interface ResultsMethods {
  /** Saves these graphs, or with null all that are neither removed nor skipped. Null when the dialog was closed. */
  export(fingerprints: string[] | null): Promise<{ graphs: number; path: string; skipped: SkippedGraph[] } | null>;
  /** The files chosen so far, combined. */
  get(): Promise<CombineView>;
  /** Asks for more files. */
  add(): Promise<CombineView>;
  clear(): Promise<CombineView>;
  /** Both give where the CSV was saved; null when the dialog was closed. */
  saveAnswers(): Promise<string | null>;
  saveScores(): Promise<string | null>;
}

export interface Api extends AppMethods {
  results: ResultsMethods;
  /** Saves before the window closes: returns only when everything is written, with what could not be. */
  saveNow(calls: SaveCall[]): SaveFailure[];
  browser: BrowserMethods & {
    /** Both return a function that ends the subscription. */
    onState(listener: (state: BrowserState) => void): () => void;
    /** A shortcut pressed while the website has the keyboard. */
    onShortcut(listener: (id: ShortcutId) => void): () => void;
  };
  recording: RecordingMethods & { onChange(listener: (state: RecordingState) => void): () => void };
  replay: ReplayMethods & { onProgress(listener: (progress: ReplayProgress) => void): () => void };
  startStates: StartStateMethods;
}

/** Method name -> IPC channel; the preload and the main process both go by these lists. */
export const CHANNELS: Record<keyof AppMethods, string> = {
  getState: 'app:getState', setAnnotator: 'app:setAnnotator', chooseFolder: 'app:chooseFolder',
  chooseFiles: 'app:chooseFiles', importRows: 'app:importRows', updateGraph: 'app:updateGraph',
  updateSite: 'app:updateSite', openGraph: 'app:openGraph', answerScreen: 'app:answerScreen',
  answerTransition: 'app:answerTransition',
};
export const BROWSER_CHANNELS: Record<keyof BrowserMethods, string> = {
  useSite: 'browser:useSite', open: 'browser:open', back: 'browser:back', forward: 'browser:forward',
  reload: 'browser:reload', showPageBefore: 'browser:showPageBefore', resetSite: 'browser:resetSite', setBounds: 'browser:setBounds',
};
export const RECORDING_CHANNELS: Record<keyof RecordingMethods, string> = {
  start: 'recording:start', stop: 'recording:stop', addHover: 'recording:addHover', removeStep: 'recording:removeStep',
};
export const REPLAY_CHANNELS: Record<keyof ReplayMethods, string> = {
  runPath: 'replay:runPath', runCorrected: 'replay:runCorrected', runStartState: 'replay:runStartState',
  resume: 'replay:resume', stop: 'replay:stop',
};
export const START_STATE_CHANNELS: Record<keyof StartStateMethods, string> = {
  record: 'startStates:record', save: 'startStates:save', remove: 'startStates:remove',
};
export const RESULTS_CHANNELS: Record<keyof ResultsMethods, string> = {
  export: 'results:export', get: 'results:get', add: 'results:add', clear: 'results:clear', saveAnswers: 'results:saveAnswers',
  saveScores: 'results:saveScores',
};
export const SAVE_NOW = 'app:saveNow';
/** Sent by the website's preload: the address of a link that was clicked. */
export const SITE_LINK = 'site:link';
/** Sent by the website's preload: a SiteStep. */
export const SITE_STEP = 'site:step';
/** Asked by the website's preload, which waits for the answer: may the element with this name be clicked? */
export const SITE_GUARD = 'site:guard';
/** Sent by the website's preload: a SiteProblem. */
export const SITE_PROBLEM = 'site:problem';
/** Sent to the website's preload: report the element under the pointer. */
export const SITE_HOVER = 'site:hover';
/** Sent to the website's preload with a number and a SiteRequest, and its answer with the same number. */
export const SITE_REQUEST = 'site:request';
export const SITE_ANSWER = 'site:answer';
/** Sent by the main process. */
export const BROWSER_STATE = 'browser:state';
export const BROWSER_SHORTCUT = 'browser:shortcut';
export const RECORDING_CHANGE = 'recording:change';
export const REPLAY_PROGRESS = 'replay:progress';
