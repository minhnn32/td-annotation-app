// Which element a click is about.
import { isField, namesOf } from './describe';
import { attribute, boxOf, matches, parentOf } from './dom';

export interface Target {
  element: Element;
  /** Made to be used; or only looks or is built like that; or ordinary page content. */
  kind: 'control' | 'clickable' | 'plain';
}

const ROLES = ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'checkbox', 'radio', 'switch',
  'treeitem', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton'];
const CONTROL = ['a', 'button', 'input', 'summary', 'label', '[onclick]', ...ROLES.map((role) => `[role~="${role}"]`)].join(', ');
/** The browser itself turns Enter or Space on these into a click. */
export const CLICKED_BY_KEY = 'button, a[href], area[href], summary, input, label';

const LONGEST_TEXT = 200;
/** Not -1: that is given to whole dialogs. */
const takesFocus = (e: Element): boolean => Number(attribute(e, 'tabindex') ?? -1) >= 0;
const hasPointer = (e: Element): boolean => getComputedStyle(e).cursor === 'pointer';

/** A whole section of the page is not what somebody clicked on. */
function isSmall(e: Element): boolean {
  const { width, height } = boxOf(e);
  return width * height <= innerWidth * innerHeight / 2 && namesOf(e).every((name) => name.length < LONGEST_TEXT);
}

/** For an element that says nothing of a purpose: something around it can. */
function around(elements: Element[]): Target {
  const [innermost] = elements;
  const near = elements.slice(0, elements.findIndex((e) => !isSmall(e)) >>> 0);
  let clickable = near.find((e) => takesFocus(e) || hasPointer(e));
  if (clickable) {
    // the pointer is inherited, so the element that has it for itself is further out
    for (let n = parentOf(clickable); n && near.includes(n) && hasPointer(clickable) && hasPointer(n); n = parentOf(n)) clickable = n;
    return { element: clickable, kind: 'clickable' };
  }
  // an icon belongs to the text next to it
  const named = namesOf(innermost).length ? undefined : near.find((e) => namesOf(e).length);
  return named ? { element: named, kind: 'clickable' } : { element: innermost, kind: 'plain' };
}

/** The nearest element made to be used, else what is around the innermost one; null for the empty page. */
export function targetOf(path: EventTarget[]): Target | null {
  const elements = path.filter((e) => e instanceof Element).filter((e) => !matches(e, 'html, body'));
  const found = elements.find((e) => isField(e) || matches(e, CONTROL));
  if (!found) {
    const drawn = elements.filter((e) => !(e instanceof SVGElement));
    return drawn.length ? around(drawn) : null;
  }
  let element: Element = found;
  // an editor consists of many elements that can be edited
  for (let n = parentOf(element); isField(element) && n && isField(n); n = parentOf(n)) element = n;
  // the label of a field stands for the field
  if (element instanceof HTMLLabelElement && element.control && isField(element.control)) element = element.control;
  return { element, kind: 'control' };
}

/** What Enter or Space on the focused element does if only the page knows about it. */
export function keyTargetOf(e: Element): Target | null {
  if (isField(e) || matches(e, CLICKED_BY_KEY)) return null;
  if (matches(e, CONTROL)) return { element: e, kind: 'control' };
  return takesFocus(e) && hasPointer(e) ? { element: e, kind: 'clickable' } : null;
}
