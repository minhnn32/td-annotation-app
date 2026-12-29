// What a replay has to do, made from a diagram's path, a recorded path or a starting state.
import { movedText, onScreen, pathOnSite, resolveUrl } from '../core/patterns';
import type { Reached, Site, Step, StepKind, Transition } from '../core/types';
import type { Wanted } from '../shared/api';

export interface ReplayStep { kind: StepKind; label: string; recorded?: Wanted['recorded'];
  /** The website it was recorded on, which can be another one, such as a sign-in page. */
  on?: string }

export interface ReplayJob {
  title: string;
  /** For the message at the end of a job without a destination. */
  name: string;
  /** Opened first. */
  url: string;
  steps: ReplayStep[];
  /** For fields the annotator is waited for; otherwise the replay ends there. */
  pauses: boolean;
  /** The last step sends a form, which must be filled in first. */
  sendsForm: boolean;
  /** Without any steps: what the annotator has to do. */
  lastByHand?: string;
  /** Where it starts, when that is a screen of the diagram. */
  from?: { screen: string; is(url: string): boolean };
  /** Whether an origin is the website itself, unlike others that a link can lead to. */
  isSite(origin: string): boolean;
  to?: { screen: string; reaches(url: string): Reached;
    /** Why a page is not surely the destination, although its path is right. */
    why(): string;
    /** The address as screens are written. */
    shown(url: string): string };
}

const HOVER = 'ホバー';
const FORM = '正常系入力';

const recordedStep = ({ kind, label, selector, name, visibleText, url }: Step): ReplayStep =>
  ({ kind, label, recorded: { selector, name, visibleText }, ...(URL.canParse(url) && { on: new URL(url).origin }) });

/** The other address at which the website was found to answer, if any: that can turn out while the job is done. */
export type Moved = () => string | null;
const notMoved: Moved = () => null;

const isSite = (site: Site, moved: Moved) => (origin: string): boolean =>
  [site.baseUrl, moved()].some((address) => address !== null && new URL(address).origin === origin);

function between(site: Site, t: Transition, moved: Moved): Pick<ReplayJob, 'url' | 'isSite' | 'from' | 'to' | 'name'> {
  const url = resolveUrl(site, t.origin);
  if (!url) throw new Error(`no example page is known for ${t.origin}`);
  const isOn = (screen: string) => (at: string): Reached => onScreen(site, screen, at, moved());
  return { url, name: '', isSite: isSite(site, moved), from: { screen: t.origin, is: (at) => isOn(t.origin)(at) !== 'no' },
    to: { screen: t.destination, reaches: isOn(t.destination),
      shown: (at) => pathOnSite(site, at) ?? (isOn(t.destination)(at) === 'unsure' ? pathOnSite({ baseUrl: moved()! }, at)! : at),
      why: () => `${movedText(site, moved()!)} Press "Use ${moved()}" above the website, then replay again.` } };
}

export function pathJob(site: Site, t: Transition, pathIndex: number, moved = notMoved): ReplayJob {
  // a transition without paths is shown with one empty line
  const path = t.paths[pathIndex] ?? (pathIndex === 0 ? [] : null);
  if (!path) throw new Error('that path is not in this transition');
  const sendsForm = t.relation === FORM;
  return { ...between(site, t, moved), title: t.paths.length > 1 ? `Path ${pathIndex + 1}` : 'Path', pauses: false, sendsForm,
    lastByHand: sendsForm ? 'the diagram gives no steps for this form. Fill it in and send it yourself.'
      : 'the diagram gives no steps. Do it yourself.',
    steps: path.map((label, i): ReplayStep =>
      ({ kind: t.relation === HOVER && i === path.length - 1 ? 'hover' : 'click', label })) };
}

export function correctedJob(site: Site, t: Transition, steps: Step[], moved = notMoved): ReplayJob {
  if (!steps.length) throw new Error('there is no recorded path');
  return { ...between(site, t, moved), title: 'Your path', pauses: false, sendsForm: false, steps: steps.map(recordedStep) };
}

export function startStateJob(site: Site, name: unknown, moved = notMoved): ReplayJob {
  const state = site.startStates.find((s) => s.name === name);
  if (!state) throw new Error('that starting state is not known');
  return { title: 'Starting state', name: `"${state.name}"`, isSite: isSite(site, moved),
    url: site.baseUrl.replace(/\/+$/, '') + state.startUrl,
    pauses: true, sendsForm: false, steps: state.steps.map(recordedStep) };
}
