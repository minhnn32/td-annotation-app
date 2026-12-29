// Says which element of the website is meant, in words and with a selector, without ever reading what is typed into it.
import { all, attribute, boxOf, byId, childrenOf, closest, isEditable, pageRoot, parentNodeOf, parentOf, rootOf, tagOf,
  textNodes, newRange } from './dom';

export interface Description {
  role: string;
  /** The accessible name, with a letter in it if possible: can be hidden from view, such as "Cart, empty" on an icon. */
  name: string;
  /** What a user reads on the element; for a field its visible label or placeholder. */
  visibleText: string;
  selector: string;
}

const LONGEST_TEXT = 200;
const NOT_TYPED_IN = ['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'hidden'];
export const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
const cut = (text: string): string => tidy(text).slice(0, LONGEST_TEXT).trim();

/** Something to type in or choose from: its content belongs to the user. */
export function isField(e: Element): boolean {
  if (e instanceof HTMLInputElement) return !NOT_TYPED_IN.includes(e.type);
  return e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement || (e instanceof HTMLElement && isEditable(e));
}

// ---------- what can be seen (the same rules as annotate/replay.py of the agent annotator) ----------

function shown(e: Element): boolean {
  for (let n: Element | null = e; n; n = parentOf(n)) {
    const style = getComputedStyle(n);
    if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || parseFloat(style.opacity) === 0) return false;
  }
  return !/rgba\(.*,\s*0\)$|transparent/.test(getComputedStyle(e).color);
}

/** The overflow of <html>, or else of <body>, belongs to the window: what is outside only has to be scrolled to. */
const scrollsWindow = (e: Element): boolean => e === pageRoot()
  || (e instanceof HTMLBodyElement && getComputedStyle(pageRoot()).overflow === 'visible');

/** How to look at the page. `scrolling`: what only has to be scrolled to counts as visible, and so does what has a shape. */
export interface Look { scrolling?: boolean;
  /** Stop reading after so many letters. */
  longest?: number }
/** What hides an element from view but not from a screen reader. */
const HIDING = /inset\((50|100)%|circle\(0/;

/** Whether something is left of a box after every ancestor that clips its content. */
export function hasVisibleArea(box: DOMRect, e: Element, { scrolling = false }: Look = {}): boolean {
  let { left, top, right, bottom } = box;
  for (let n: Element | null = e; n; n = parentOf(n)) {
    const style = getComputedStyle(n);
    if ((style.clip && style.clip !== 'auto') || (style.clipPath && (scrolling ? HIDING.test(style.clipPath) : style.clipPath !== 'none'))) return false;
    if (style.overflow === 'visible' || scrollsWindow(n) || (scrolling && /auto|scroll/.test(style.overflow))) continue;
    const clip = boxOf(n);
    [left, top, right, bottom] = [Math.max(left, clip.left), Math.max(top, clip.top), Math.min(right, clip.right),
      Math.min(bottom, clip.bottom)];
  }
  return right - left > 1 && bottom - top > 1;
}

/** The texts inside and what they are in, except what was typed into a field. */
function* textsIn(e: Element): Generator<[Node, Element]> {
  for (const node of textNodes(e)) {
    const parent = parentOf(node);
    if (parent && !closest(parent, 'textarea, select, script, style') && !isField(parent)) yield [node, parent];
  }
}

function textSeen(e: Element, look: Look = {}): string {
  let text = '';
  let before: Element | null = null;
  const range = newRange();
  let letters = 0;
  for (const [node, parent] of textsIn(e)) {
    if (letters > (look.longest ?? Infinity)) break;
    const part = node.textContent ?? '';
    if (part.trim()) {
      if (!shown(parent)) continue;
      range.selectNodeContents(node);
      if (![...range.getClientRects()].some((box) => hasVisibleArea(box, parent, look))) continue;
      letters += part.replace(/\s/g, '').length;
    }
    // React writes "Remove (2)" as several texts next to each other
    text += parent === before ? part : ` ${part}`;
    before = parent;
  }
  return text;
}

// ---------- names ----------

const labelledBy = (e: Element): Element[] => (attribute(e, 'aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
  .map((id) => byId(rootOf(e), id)).filter((found) => found !== null);

const isControl = (e: Element): boolean => isField(e) || e instanceof HTMLInputElement;

const labelsOf = (e: Element): Element[] => {
  const by = labelledBy(e);
  return by.length ? by : [...(e as HTMLInputElement).labels ?? []];
};

export function visibleText(e: Element, look?: Look): string {
  if (e instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(e.type)) {
    return cut(e.value || { submit: 'Submit', reset: 'Reset', button: '' }[e.type]!);
  }
  if (isControl(e)) return cut(labelsOf(e).map((label) => textSeen(label, look)).join(' ')) || cut(attribute(e, 'placeholder') ?? '');
  return cut(textSeen(e, look));
}

const contentName = (e: Element): string => tidy([
  ...[...textsIn(e)].map(([node]) => node.textContent),
  ...all(e, 'img[alt], [aria-label], [title]').map((inner) =>
    attribute(inner, 'aria-label') ?? attribute(inner, 'alt') ?? attribute(inner, 'title')),
].join(' '));

export const hasText = (e: Element): boolean => [...textsIn(e)].some(([node]) => node.textContent?.trim());

/** Whether an element around another one adds nothing to read to it, neither text nor the names of other icons. */
export function readsTheSame(inner: Element, outer: Element): boolean {
  const own = attribute(inner, 'aria-label') ?? (inner instanceof HTMLImageElement ? attribute(inner, 'alt') : null)
    ?? attribute(inner, 'title') ?? '';
  const length = (text: string): number => text.replace(/\s/g, '').length;
  return length(contentName(outer)) <= length(contentName(inner) + own);
}

/** Everything the page calls the element, the best name first. */
export function namesOf(e: Element): string[] {
  const control = isControl(e);
  return [
    labelledBy(e).map(contentName).join(' '),
    attribute(e, 'aria-label'),
    control ? labelsOf(e).map(contentName).join(' ') : contentName(e),
    attribute(e, 'alt'), attribute(e, 'placeholder'), attribute(e, 'title'),
    // the name of a field in the form's data, for want of a better one
    control && attribute(e, 'name'),
  ].map((name) => cut(name || '')).filter(Boolean);
}

/** The name if it has a letter in it. */
export const nameWithLetter = (name: string): string | undefined => (/\p{L}/u.test(name) ? name : undefined);

function accessibleName(e: Element): string {
  const names = namesOf(e);
  return names.find(nameWithLetter) ?? names[0] ?? '';
}

const INPUT_ROLES: Record<string, string> = { button: 'button', submit: 'button', reset: 'button', image: 'button',
  checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox' };
const ROLES: Record<string, string> = { button: 'button', summary: 'button', select: 'combobox', textarea: 'textbox', img: 'img' };

function roleOf(e: Element): string {
  const explicit = attribute(e, 'role')?.trim().split(/\s+/)[0];
  if (explicit) return explicit.slice(0, 50);
  if (e instanceof HTMLInputElement) return INPUT_ROLES[e.type] ?? 'textbox';
  if (e instanceof HTMLAnchorElement) return e.href ? 'link' : '';
  return ROLES[tagOf(e)] ?? (isField(e) ? 'textbox' : '');
}

// ---------- selectors ----------

/** "host >>> inner": first find the host, then look inside its shadow root. */
const SHADOW = ' >>> ';
/** Ids made up by a framework, different in every visit. */
const MADE_UP = /\d{4,}|[0-9a-f]{8}|^:|:$|«|_r_[0-9a-z]+_|^(radix|headlessui|react-aria|mui)-/i;
/** Longer values, such as an address with a whole state in it, are no better than a position. */
const LONGEST_VALUE = 300;

const isUnique = (root: Node, selector: string): boolean => all(root, selector).length === 1;

/** Whether an address carries on a part of the present one, such as the text searched for. */
function carriesOn(href: string): boolean {
  const decode = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };
  return [...location.href.matchAll(/([?&#])([^?&#]+)/g)]
    .some(([, mark, part]) => (part.includes('=') || mark !== '#') && decode(href).includes(decode(part)));
}

/** A selector that is likely to hold in the next visit too; null when the element has nothing of the kind. */
function stable(e: Element, root: Node): string | null {
  const tag = CSS.escape(tagOf(e));
  const by = (name: string): string | null => {
    const value = attribute(e, name);
    return value && value.length <= LONGEST_VALUE
      ? `[${name}="${value.replace(/["\\]/g, '\\$&').replace(/\n/g, '\\a ')}"]` : null;
  };
  const [id, name, value, href] = [attribute(e, 'id'), by('name'), by('value'), by('href')];
  const candidates: (string | null | false)[] = [
    id && id.length <= LONGEST_VALUE && !MADE_UP.test(id) ? `#${CSS.escape(id)}` : null,
    by('data-test'), by('data-testid'), name && tag + name,
    // the options of one question share their name
    e instanceof HTMLInputElement && ['radio', 'checkbox', 'submit'].includes(e.type) && name && value && tag + name + value,
    href && !carriesOn(attribute(e, 'href')!) && tag + href,
  ];
  return candidates.find((c): c is string => !!c && isUnique(root, c)) ?? null;
}

const position = (e: Element): string => {
  const parent = parentNodeOf(e);
  const same = parent ? childrenOf(parent).filter((s) => tagOf(s) === tagOf(e)) : [];
  return CSS.escape(tagOf(e)) + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : '');
};

function selectorOf(e: Element): string {
  const root = rootOf(e);
  const path: string[] = [];
  let own: string | null = null;
  for (let n: Element | null = e; n && !own; n = parentOf(n)) {
    const anchor = stable(n, root);
    path.unshift(anchor ?? position(n));
    const selector = path.join(' > ');
    // one step alone, such as "a:nth-of-type(3)", would soon mean another element
    if (anchor || (path.length > 2 && isUnique(root, selector))) own = selector;
  }
  // a path from the very top: "html > ..." in the page, and counted from the host in a shadow root
  own ??= (root instanceof ShadowRoot ? ':host > ' : '') + path.join(' > ');
  return root instanceof ShadowRoot ? selectorOf(root.host) + SHADOW + own : own;
}

export const describe = (e: Element): Description =>
  ({ role: roleOf(e), name: accessibleName(e), visibleText: visibleText(e), selector: selectorOf(e) });
