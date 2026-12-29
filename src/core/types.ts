export type ScreenExists = 'yes' | 'error_page' | 'redirect' | 'cannot_access';
export type Granularity = 'correct' | 'too_broad' | 'too_narrow';
export type Ync = 'yes' | 'no' | 'cannot_verify';
export type Reason = 'wrong_step' | 'missing_step' | 'unneeded_step' | 'bad_label' | 'no_path';
export type GraphStatus = 'todo' | 'in_progress' | 'done' | 'skipped';
export interface Transition { role: string; origin: string; destination: string; relation: string; label: string;
  provenance: string; paths: string[][]; evidence: string[]; cause: string; [extra: string]: unknown }
export type StepKind = 'click' | 'hover' | 'fill' | 'submit';
export interface Step { label: string; kind: StepKind; role: string; selector: string;
  name: string; visibleText: string; url: string }          // url = page the step was done on; fill never carries the typed text
export interface ScreenAnswer { exists?: ScreenExists; granularity?: Granularity; note: string }
export type Reached = 'yes' | 'no' | 'unsure';
export interface TransitionAnswer { actions?: Ync; reasons: Reason[]; note: string; correctedPath: Step[]; updatedAt: string;
  /** Whether the recording of the corrected path ended at the destination. Missing: not known. */
  pathReached?: Reached;
  /** Whether Back, Forward, Reload or a typed address was used while it was recorded. Missing: not known. */
  pathByHand?: boolean }
export interface Site { id: string; name: string; baseUrl: string; examples: Record<string, string>;
  startStates: { name: string; startUrl: string; steps: Step[] }[];
  /** Addresses it had before: steps recorded there are still steps on this website. */
  former?: string[] }
/** What a graph keeps of its website, so that the website can be made again when sites.json is lost. */
export type SiteCopy = Pick<Site, 'id' | 'name' | 'baseUrl' | 'former'>;
export interface Graph { fingerprint: string; name: string; siteId: string; importedAt: string; transitions: Transition[];
  /** Missing in files from before it was kept. */
  site?: SiteCopy;
  status: GraphStatus; skipReason: string; hidden: boolean;
  screens: Record<string, ScreenAnswer>; answers: Record<number, TransitionAnswer> }   // answers keyed by transition index
