// The bridge between the window and the main process: window.api, built by src/preload/app.ts.
import type { Suggestions } from '../core/answers';
import type { ImportRow } from '../core/importPlan';
import type { Graph, GraphStatus, ScreenAnswer, Site, TransitionAnswer } from '../core/types';
import type { ShortcutId } from './shortcuts';

/** What the graph list needs to know about a graph; the transitions stay in the main process. */
export interface GraphSummary { fingerprint: string; name: string; siteId: string; status: GraphStatus;
  skipReason: string; hidden: boolean; done: number; total: number;
  /** Whether any question of the graph has been answered. */
  started: boolean }
export interface AppState { annotator: string; sites: Site[]; graphs: GraphSummary[]; damaged: string[] }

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

export interface Rect { x: number; y: number; width: number; height: number }
export interface BrowserState {
  /** The page being opened, or the page shown; empty before the first one. */
  url: string;
  title: string;
  loading: boolean;
  /** Why the page could not be opened. */
  error?: string;
  /** The website answered with a login page instead of the page that was asked for. */
  loginRedirect: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
}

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
  /** Chooses the website whose saved session the browser column uses. */
  useSite(siteId: string): Promise<void>;
  /** Resolves when the page has loaded, failed, or was replaced by a later one; the outcome is in onState. */
  open(url: string): Promise<void>;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  /** Signs out of the website by deleting its cookies and stored data. */
  resetSite(siteId: string): Promise<void>;
  /** Where the website is drawn, in CSS pixels of the window; null hides it. */
  setBounds(rect: Rect | null): Promise<void>;
}

export interface Api extends AppMethods {
  /** Saves before the window closes: returns only when everything is written. */
  saveNow(calls: SaveCall[]): void;
  browser: BrowserMethods & {
    /** Both return a function that ends the subscription. */
    onState(listener: (state: BrowserState) => void): () => void;
    /** A shortcut pressed while the website has the keyboard. */
    onShortcut(listener: (id: ShortcutId) => void): () => void;
  };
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
  reload: 'browser:reload', resetSite: 'browser:resetSite', setBounds: 'browser:setBounds',
};
export const SAVE_NOW = 'app:saveNow';
/** Sent by the main process. */
export const BROWSER_STATE = 'browser:state';
export const BROWSER_SHORTCUT = 'browser:shortcut';
