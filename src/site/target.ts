// Which element a click is about.
import { hasText, isField, namesOf, readsTheSame } from './describe';
import { attribute, boxOf, matches, parentOf } from './dom';

export interface Target {
  element: Element;
  /** Made to be used; or only looks or is built like that; or ordinary page content. */
  kind: 'control' | 'clickable' | 'plain';
  /** Other elements that this click can be about: only for the guard. */
  passed: Element[];
  /** Those of them around the element: they can have a better name for it. */
  wrappers: Element[];
  /** What is around and can have more to read: only its title or label is surely about this click. */
  outside: Element[];
}
const NOTHING_AROUND = { passed: [], wrappers: [], outside: [] };

const ROLES = ['button', 'link', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'tab', 'option', 'checkbox', 'radio', 'switch',
  'treeitem', 'combobox', 'textbox', 'searchbox', 'slider', 'spinbutton'];
export const CONTROL = ['a', 'button', 'input', 'summary', 'label', '[onclick]', ...ROLES.map((role) => `[role~="${role}"]`)].join(', ');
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

/**
 * For an element that says nothing of a purpose. The pointer cursor is inherited, so it cannot tell which element listens
 * for the click: the innermost one with a name is meant, because its clicks reach the ones around it too. Only something
 * around it that takes the keyboard is surely made to be used itself, as long as it adds nothing to read.
 */
function around(elements: Element[]): Target {
  const [innermost] = elements;
  const near = elements.slice(0, elements.findIndex((e) => !isSmall(e)) >>> 0);
  const start = near.findIndex((e) => takesFocus(e) || namesOf(e).length > 0);
  // an icon without any name: only the cursor tells that it is more than a picture
  if (start < 0) return { ...NOTHING_AROUND, element: innermost, kind: near.some(hasPointer) ? 'clickable' : 'plain' };
  let meant = start;
  let end = start;
  let clickable = start > 0 || takesFocus(near[start]) || hasPointer(near[start]);
  for (let i = start + 1; i < near.length && !takesFocus(near[meant]) && readsTheSame(near[i - 1], near[i]); i++) {
    if (takesFocus(near[i])) meant = i;
    else if (!hasPointer(near[i])) continue;
    end = i;
    clickable = true;
  }
  const passed = near.slice(0, end + 1).filter((_, i) => i !== meant);
  const wrappers = near.slice(meant + 1, end + 1);
  // a picture with a name of its own can still belong to the text next to it
  if (!hasText(near[end]) && near[end + 1]) passed.push(near[end + 1]);
  return { element: near[meant], kind: clickable ? 'clickable' : 'plain', passed, wrappers,
    outside: near.slice(end + 1).filter(hasPointer) };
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
  if (namesOf(element).length) return { element, kind: 'control', ...NOTHING_AROUND };
  // a button without a name inside a link that has one: the click is about the link too
  const named = elements.slice(elements.indexOf(found) + 1).find((e) => e !== element && matches(e, CONTROL) && namesOf(e).length);
  const about = named ? [named] : [];
  return { element, kind: 'control', passed: about, wrappers: [], outside: about };
}

/** What Enter or Space on the focused element does if only the page knows about it. */
export function keyTargetOf(e: Element): Target | null {
  if (isField(e) || matches(e, CLICKED_BY_KEY)) return null;
  if (matches(e, CONTROL)) return { element: e, kind: 'control', ...NOTHING_AROUND };
  return takesFocus(e) && hasPointer(e) ? { element: e, kind: 'clickable', ...NOTHING_AROUND } : null;
}
