// Turns what the annotator does on the page into steps. Listens on the window before the page does, because the
// page may stop events, or replace the element as soon as it is clicked.
import type { StepKind } from '../core/types';
import type { SiteStep } from '../shared/api';
import { describe, isField, type Description } from './describe';
import { riskyName } from './guard';

export interface Reports {
  step(step: SiteStep): void;
  link(url: string): void;
  /** Waits for the annotator's answer. */
  allow(name: string): boolean;
}

const ROLES = ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'checkbox', 'radio', 'switch',
  'treeitem', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton'];
const INTERACTIVE = ['a', 'button', 'input', 'summary', 'label', '[onclick]', ...ROLES.map((role) => `[role~="${role}"]`)].join(', ');

interface Target { element: Element; interactive: boolean }

/** The nearest element made to be used, else the innermost one; null for the empty page. */
function targetOf(path: EventTarget[]): Target | null {
  const elements = path.filter((e) => e instanceof Element).filter((e) => !e.matches('html, body'));
  const found = elements.find((e) => isField(e) || e.matches(INTERACTIVE));
  if (found) {
    let element: Element = found;
    // an editor consists of many elements that can be edited
    while (isField(element) && element.parentElement && isField(element.parentElement)) element = element.parentElement;
    // the label of a field stands for the field
    if (element instanceof HTMLLabelElement && element.control && isField(element.control)) element = element.control;
    return { element, interactive: true };
  }
  const element = elements.find((e) => !(e instanceof SVGElement));
  return element ? { element, interactive: false } : null;
}

const linkIn = (path: EventTarget[]) => path.find((e) => e instanceof HTMLAnchorElement);

/** Starts listening; returns what reports a hover over the element under the pointer. */
export function startRecorder(report: Reports): () => void {
  /** What the pointer went down on, as it was then. */
  let pressed: Target & { what: Description } | null = null;
  /** The field in which Enter was pressed, until the form is sent. */
  let enterIn: Description | null = null;
  /** The control that the browser clicks too after a click on its label. */
  let byLabel: Element | null = null;
  /** The field being typed in, already reported. */
  let typing: Element | null = null;

  const send = (kind: StepKind, what: Description): void => report.step({ kind, ...what, url: location.href });
  const on = <K extends keyof WindowEventMap>(type: K, listener: (event: WindowEventMap[K]) => void): void =>
    window.addEventListener(type, (event) => { if (event.isTrusted) listener(event); }, true);

  on('pointerdown', (event) => {
    [enterIn, byLabel, pressed] = [null, null, null];
    const target = event.button === 0 ? targetOf(event.composedPath()) : null;
    if (target) pressed = { ...target, what: describe(target.element) };
  });
  on('pointerup', () => {
    // a list can close on this event, so that its option is never clicked
    setTimeout(() => {
      if (pressed && !pressed.element.isConnected) send('click', pressed.what);
      pressed = null;
    });
  });

  const clicked = (event: MouseEvent): void => {
    const path = event.composedPath();
    const down = pressed;
    pressed = null;
    if (byLabel && path[0] === byLabel) {
      byLabel = null;
      return;
    }
    // for Enter in a field the browser clicks the button of the form
    const sending = enterIn !== null && event.detail === 0;
    let target = targetOf(path);
    let what: Description | null = null;
    if (down && !sending) {
      // a menu that opened when the pointer went down can be in the way, or have replaced the element
      if (!target || !down.element.isConnected) target = down;
      if (target.element === down.element) what = down.what;
      // text was selected with the mouse
      else if (!target.interactive) return;
      if (!target.interactive && getSelection()?.isCollapsed === false) return;
    }
    if (!target) return;
    what ??= describe(target.element);

    const name = riskyName(target.element, what, target.interactive);
    if (name !== null && !report.allow(name)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      enterIn = null;
      return;
    }
    const link = linkIn(path);
    if (link?.href) report.link(link.href);
    if (sending) return;
    const label = path.find((e) => e instanceof HTMLLabelElement);
    if (label?.control && label.control !== path[0]) byLabel = label.control;
    typing = null;
    send('click', what);
  };
  on('click', clicked);
  // the middle button opens links too
  on('auxclick', (event) => { if (event.button === 1 && linkIn(event.composedPath())) clicked(event); });

  on('focusin', () => { typing = null; });
  on('input', (event) => {
    const target = targetOf(event.composedPath());
    if (!target || !isField(target.element) || target.element === typing) return;
    typing = target.element;
    send('fill', describe(target.element));
  });

  on('keydown', (event) => {
    [enterIn, byLabel, pressed] = [null, null, null];
    const field = event.composedPath()[0];
    if (event.key !== 'Enter' || event.isComposing || event.repeat || !(field instanceof HTMLInputElement) || !isField(field)) return;
    if (field.form) enterIn = describe(field);
    // without a form only the page knows what Enter does; in an open list it chooses an option
    else if (field.getAttribute('aria-expanded') !== 'true') send('submit', describe(field));
  });
  on('keyup', () => { enterIn = null; });
  on('submit', () => {
    if (enterIn) send('submit', enterIn);
    enterIn = null;
  });

  return () => {
    const target = targetOf([...document.querySelectorAll(':hover')].reverse());
    if (target) send('hover', describe(target.element));
  };
}
