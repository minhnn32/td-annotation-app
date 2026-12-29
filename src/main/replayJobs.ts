// What a replay has to do, made from a diagram's path, a recorded path or a starting state.
import { matches, pathOnSite, resolveUrl } from '../core/patterns';
import type { Site, Step, StepKind, Transition } from '../core/types';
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
  /** The website itself, unlike others that a link can lead to. */
  origin: string;
  to?: { screen: string; reaches(url: string): boolean;
    /** The address as screens are written. */
    shown(url: string): string };
}

const HOVER = 'ホバー';
const FORM = '正常系入力';

const recordedStep = ({ kind, label, selector, name, visibleText, url }: Step): ReplayStep =>
  ({ kind, label, recorded: { selector, name, visibleText }, ...(URL.canParse(url) && { on: new URL(url).origin }) });

function between(site: Site, t: Transition): Pick<ReplayJob, 'url' | 'origin' | 'from' | 'to' | 'name'> {
  const url = resolveUrl(site, t.origin);
  if (!url) throw new Error(`no example page is known for ${t.origin}`);
  const isOn = (screen: string) => (at: string): boolean => {
    const path = pathOnSite(site, at);
    return path !== null && matches(screen, path);
  };
  return { url, name: '', origin: new URL(site.baseUrl).origin, from: { screen: t.origin, is: isOn(t.origin) },
    to: { screen: t.destination, shown: (at) => pathOnSite(site, at) ?? at, reaches: isOn(t.destination) } };
}

export function pathJob(site: Site, t: Transition, pathIndex: number): ReplayJob {
  // a transition without paths is shown with one empty line
  const path = t.paths[pathIndex] ?? (pathIndex === 0 ? [] : null);
  if (!path) throw new Error('that path is not in this transition');
  const sendsForm = t.relation === FORM;
  return { ...between(site, t), title: t.paths.length > 1 ? `Path ${pathIndex + 1}` : 'Path', pauses: false, sendsForm,
    lastByHand: sendsForm ? 'the diagram gives no steps for this form. Fill it in and send it yourself.'
      : 'the diagram gives no steps. Do it yourself.',
    steps: path.map((label, i): ReplayStep =>
      ({ kind: t.relation === HOVER && i === path.length - 1 ? 'hover' : 'click', label })) };
}

export function correctedJob(site: Site, t: Transition, steps: Step[]): ReplayJob {
  if (!steps.length) throw new Error('there is no recorded path');
  return { ...between(site, t), title: 'Your path', pauses: false, sendsForm: false, steps: steps.map(recordedStep) };
}

export function startStateJob(site: Site, name: unknown): ReplayJob {
  const state = site.startStates.find((s) => s.name === name);
  if (!state) throw new Error('that starting state is not known');
  return { title: 'Starting state', name: `"${state.name}"`, origin: new URL(site.baseUrl).origin,
    url: site.baseUrl.replace(/\/+$/, '') + state.startUrl,
    pauses: true, sendsForm: false, steps: state.steps.map(recordedStep) };
}
