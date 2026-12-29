// The bridge between the window and the main process: window.api, built by src/preload/app.ts.
import type { ImportRow } from '../core/importPlan';
import type { Graph, GraphStatus, Site } from '../core/types';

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

export interface Api {
  getState(): Promise<AppState>;
  setAnnotator(name: string): Promise<void>;
  /** null when the dialog was closed without choosing. */
  chooseFolder(): Promise<Preview | null>;
  chooseFiles(): Promise<Preview | null>;
  importRows(rows: ImportRequest[]): Promise<ImportOutcome[]>;
  updateGraph(fingerprint: string, patch: GraphPatch): Promise<void>;
  updateSite(site: Site): Promise<void>;
  openGraph(fingerprint: string): Promise<{ fingerprint: string; name: string }>;
}

/** Method name -> IPC channel; the preload and the main process both go by this list. */
export const CHANNELS: Record<keyof Api, string> = {
  getState: 'app:getState', setAnnotator: 'app:setAnnotator', chooseFolder: 'app:chooseFolder',
  chooseFiles: 'app:chooseFiles', importRows: 'app:importRows', updateGraph: 'app:updateGraph',
  updateSite: 'app:updateSite', openGraph: 'app:openGraph',
};
