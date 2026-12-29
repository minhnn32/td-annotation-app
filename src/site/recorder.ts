// Turns what the annotator does on the page into steps. Listens on the window before the page does, because the
// page may stop events, or replace the element as soon as it is clicked.
import type { StepKind } from '../core/types';
import type { SiteProblem, SiteStep } from '../shared/api';
import { describe, isField, nameWithLetter, type Description } from './describe';
import { boxOf, focused, isConnected, matches, pathOf, underPointer } from './dom';
import { riskyName } from './guard';
import { CLICKED_BY_KEY, keyTargetOf, targetOf, type Target } from './target';

export interface Reports {
  step(step: SiteStep): void;
  link(url: string): void;
  /** Waits for the annotator's answer. */
  allow(name: string): boolean;
  problem(problem: SiteProblem): void;
}

/** The address without a place in the page; "#/orders" is a screen of its own. */
const screenOf = (url: string): string => url.replace(/#(?!!?\/).*$/, '');
const linkIn = (path: EventTarget[]) => path.find((e) => e instanceof HTMLAnchorElement);
/** The page without its parameters, which change while somebody types. */
const place = (): string => location.href.replace(/\?[^#]*/g, '');

/** The main process refuses a step without a selector, and tells the annotator that it is missing. */
const UNKNOWN: Description = { role: '', name: '', visibleText: '', selector: '' };
function describeSafely(e: Element, wrappers: Element[] = []): Description {
  try {
    const what = describe(e);
    return { ...what, name: nameWithLetter(what.name) ?? wrappers.map((w) => describe(w).name).find(nameWithLetter) ?? what.name };
  } catch {
    return UNKNOWN;
  }
}

/** Starts listening; returns what reports a hover over the element under the pointer. */
export function startRecorder(report: Reports): () => void {
  /** What the pointer went down on, as it was then. */
  let pressed: Target & { what: Description; path: EventTarget[]; box: DOMRect } | null = null;
  /** The field in which Enter was pressed, until the key is released. */
  let enterIn: { what: Description; url: string; sent: boolean } | null = null;
  /** The control that the browser clicks too after a click on its label. */
  let byLabel: Element | null = null;
  /** The element already used with the key that is down. */
  let byKey: Element | null = null;
  /** The field being typed in, already reported. */
  let typing: { element: Element; place: string; name: string } | null = null;
  let lastClick: { selector: string; url: string; to: string | null } | null = null;

  const send = (kind: StepKind, what: Description, field = false, url = location.href): void =>
    report.step({ kind, ...what, field, url });
  const on = <K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void): void =>
    window.addEventListener(type, (event) => { if (event.isTrusted) listener(event); }, true);

  /** Asks about a risky element; false when the event was cancelled. */
  const mayUse = (event: Event, target: Target): boolean => {
    let yes = false;
    try {
      const name = riskyName(target);
      yes = name === null || report.allow(name);
    } catch {
      report.problem('unchecked');
    }
    if (yes) return true;
    event.preventDefault();
    event.stopImmediatePropagation();
    return false;
  };
  const findTarget = (event: Event, find: () => Target | null): Target | null | 'cancelled' => {
    try {
      return find();
    } catch {
      report.problem('unchecked');
      event.preventDefault();
      event.stopImmediatePropagation();
      return 'cancelled';
    }
  };

  on('pointerdown', (event) => {
    [enterIn, byLabel, byKey, pressed] = [null, null, null, null];
    if (event.button !== 0) return;
    const path = event.composedPath();
    try {
      const target = targetOf(path);
      if (target) pressed = { ...target, what: describeSafely(target.element, target.wrappers), path, box: boxOf(target.element) };
    } catch {
      // the click itself will be cancelled
    }
  });
  const releasedOn = (down: typeof pressed, { clientX: x, clientY: y }: MouseEvent): boolean =>
    down !== null && x >= down.box.left && x <= down.box.right && y >= down.box.top && y <= down.box.bottom;
  on('pointerup', (event) => {
    // a list can close on this event, so that its option is never clicked
    setTimeout(() => {
      if (pressed && !isConnected(pressed.element) && releasedOn(pressed, event)) send('click', pressed.what, isField(pressed.element));
      pressed = null;
    });
  });

  let clicks = 0;
  const clicked = (event: MouseEvent): void => {
    clicks++;
    const path = event.composedPath();
    const down = pressed;
    pressed = null;
    const repeated = event.detail === 0 && byKey !== null && path.includes(byKey);
    if (repeated || (byLabel && path[0] === byLabel)) {
      byLabel = null;
      return;
    }
    // for Enter in a field the browser clicks the button of the form
    const sending = enterIn !== null && event.detail === 0;
    const found = findTarget(event, () => targetOf(path));
    if (found === 'cancelled') {
      enterIn = null;
      return;
    }
    let target = found;
    let what: Description | null = null;
    if (down && !sending) {
      const selecting = getSelection()?.isCollapsed === false;
      // something that opened when the pointer went down can be in the way, or have replaced the element
      if (releasedOn(down, event) && (!target || !isConnected(down.element)
        || (down.kind !== 'plain' && !selecting && target.element !== down.element && down.path.includes(target.element)))) target = down;
      if (!target) return;
      if (target.element === down.element) what = down.what;
      // text was selected with the mouse
      else if (target.kind === 'plain') return;
      if (target.kind === 'plain' && selecting) return;
    }
    if (!target) return;

    if (!mayUse(event, target)) {
      enterIn = null;
      return;
    }
    const link = linkIn(path);
    if (link?.href) report.link(link.href);
    if (sending) return;
    const label = path.find((e) => e instanceof HTMLLabelElement);
    if (label?.control && label.control !== path[0]) byLabel = label.control;
    typing = null;
    what ??= describeSafely(target.element, target.wrappers);
    // twice on a link leads to the same page, but twice on "+" adds two, also when that is a link to "#"
    const again = event.detail === 2 && lastClick !== null && lastClick.to !== null && lastClick.selector === what.selector
      && [lastClick.url, lastClick.to].includes(location.href);
    const leads = link?.href && screenOf(link.href) !== screenOf(location.href);
    lastClick = { selector: what.selector, url: location.href, to: leads ? link.href : null };
    if (!again) send('click', what, isField(target.element));
  };
  on('click', clicked);
  // the middle button opens links too
  on('auxclick', (event) => { if (event.button === 1 && linkIn(event.composedPath())) clicked(event); });

  on('focusin', () => { typing = null; });
  on('input', (event) => {
    const field = pathOf(event.composedPath()[0] as Element).filter(isField).at(-1);
    if (!field || (typing?.element === field && typing.place === place())) return;
    const what = describeSafely(field);
    // a search can write what is typed into the address; the next screen gives the same field another name
    const same = typing?.element === field && typing.name === what.name;
    typing = { element: field, place: place(), name: what.name };
    if (!same) send('fill', what, true);
  });

  /** For a real button or link the browser makes the click, unless the page cancels the key and acts by itself. */
  const missedIfCancelled = (event: KeyboardEvent): void => {
    const before = clicks;
    setTimeout(() => { if (event.defaultPrevented && clicks === before) report.problem('lost'); });
  };
  on('keydown', (event) => {
    [enterIn, byLabel, byKey, pressed] = [null, null, null, null];
    const e = event.composedPath()[0];
    if (!['Enter', ' '].includes(event.key) || event.isComposing || event.repeat || !(e instanceof Element)) return;

    if (matches(e, CLICKED_BY_KEY) && !isField(e)) return missedIfCancelled(event);
    const target = findTarget(event, () => keyTargetOf(e));
    if (target === 'cancelled') return;
    if (target) {
      if (!mayUse(event, target)) return;
      byKey = target.element;
      typing = null;
      send('click', describeSafely(target.element));
      return;
    }

    const oneLine = e instanceof HTMLInputElement && isField(e);
    if (event.key !== 'Enter' || (!oneLine && !(e instanceof HTMLTextAreaElement))) return;
    const enter = { what: describeSafely(e), url: location.href, sent: false };
    // in an open list it chooses an option
    const choosing = e.getAttribute('aria-expanded') === 'true';
    // without a form only the page knows what Enter does
    if (oneLine && !e.form) {
      if (!choosing) submitted(enter);
      return;
    }
    if (oneLine) enterIn = enter;
    // the page may send the form, or something else, by itself
    setTimeout(() => { if (event.defaultPrevented && !choosing) submitted(enter); });
  });
  const submitted = (enter: NonNullable<typeof enterIn>): void => {
    if (enter.sent) return;
    enter.sent = true;
    typing = null;
    send('submit', enter.what, true, enter.url);
  };
  on('keyup', (event) => {
    enterIn = null;
    const e = event.composedPath()[0];
    if (event.key === ' ' && e instanceof Element && matches(e, CLICKED_BY_KEY) && !isField(e)) missedIfCancelled(event);
  });
  on('submit', () => { if (enterIn) submitted(enterIn); });

  // a click into a frame is only noticed because the frame gets the keyboard
  on('blur', () => {
    setTimeout(() => {
      const e = underPointer();
      if (e && matches(e, 'iframe, frame, object, embed') && pathOf(e).includes(focused()!)) report.problem('frame');
    });
  });

  return () => {
    const target = targetOf(pathOf(underPointer()));
    if (target) send('hover', describeSafely(target.element, target.wrappers));
  };
}
