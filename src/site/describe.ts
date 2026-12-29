// Says which element of the website is meant, in words and with a selector, without ever reading what is typed into it.

export interface Description {
  role: string;
  /** The accessible name: can be hidden from view, such as "Cart, empty" on an icon. */
  name: string;
  /** What a user reads on the element; for a field its visible label or placeholder. */
  visibleText: string;
  selector: string;
}

const LONGEST_TEXT = 200;
const NOT_TYPED_IN = ['button', 'submit', 'reset', 'image', 'checkbox', 'radio', 'hidden'];
const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();
const cut = (text: string): string => tidy(text).slice(0, LONGEST_TEXT).trim();

/** Something to type in or choose from: its content belongs to the user. */
export function isField(e: Element): boolean {
  if (e instanceof HTMLInputElement) return !NOT_TYPED_IN.includes(e.type);
  return e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement || (e instanceof HTMLElement && e.isContentEditable);
}

// ---------- what can be seen (the same rules as annotate/replay.py of the agent annotator) ----------

function shown(e: Element): boolean {
  for (let n: Element | null = e; n; n = n.parentElement) {
    const style = getComputedStyle(n);
    if (style.display === 'none' || ['hidden', 'collapse'].includes(style.visibility) || parseFloat(style.opacity) === 0) return false;
  }
  return !/rgba\(.*,\s*0\)$|transparent/.test(getComputedStyle(e).color);
}

/** Whether something is left of a text box after every ancestor that clips its content. */
function hasVisibleArea(box: DOMRect, e: Element): boolean {
  let { left, top, right, bottom } = box;
  for (let n: Element | null = e; n; n = n.parentElement) {
    const style = getComputedStyle(n);
    if ((style.clip && style.clip !== 'auto') || (style.clipPath && style.clipPath !== 'none')) return false;
    if (style.overflow === 'visible') continue;
    const clip = n.getBoundingClientRect();
    [left, top, right, bottom] = [Math.max(left, clip.left), Math.max(top, clip.top), Math.min(right, clip.right),
      Math.min(bottom, clip.bottom)];
  }
  return right - left > 1 && bottom - top > 1;
}

/** The texts inside and what they are in, except what was typed into a field. */
function* textsIn(e: Element): Generator<[Node, Element]> {
  const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && !parent.closest('textarea, select, script, style') && !isField(parent)) yield [node, parent];
  }
}

function textSeen(e: Element): string {
  let text = '';
  let before: Element | null = null;
  const range = document.createRange();
  for (const [node, parent] of textsIn(e)) {
    const part = node.textContent ?? '';
    if (part.trim()) {
      if (!shown(parent)) continue;
      range.selectNodeContents(node);
      if (![...range.getClientRects()].some((box) => hasVisibleArea(box, parent))) continue;
    }
    // React writes "Remove (2)" as several texts next to each other
    text += parent === before ? part : ` ${part}`;
    before = parent;
  }
  return text;
}

// ---------- names ----------

const labelledBy = (e: Element): Element[] => (e.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean)
  .map((id) => (e.getRootNode() as Document | ShadowRoot).getElementById(id)).filter((found) => found !== null);

const labelsOf = (e: Element): Element[] => {
  const by = labelledBy(e);
  return by.length ? by : [...(e as HTMLInputElement).labels ?? []];
};

export function visibleText(e: Element): string {
  if (e instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(e.type)) {
    return cut(e.value || { submit: 'Submit', reset: 'Reset', button: '' }[e.type]!);
  }
  if (isField(e) || e instanceof HTMLInputElement) {
    return cut(labelsOf(e).map(textSeen).join(' ')) || cut(e.getAttribute('placeholder') ?? '');
  }
  return cut(textSeen(e));
}

const contentName = (e: Element): string => tidy([
  ...[...textsIn(e)].map(([node]) => node.textContent),
  ...[...e.querySelectorAll('img[alt], [aria-label]')].map((inner) => inner.getAttribute('aria-label') ?? inner.getAttribute('alt')),
].join(' '));

function accessibleName(e: Element): string {
  const field = isField(e) || e instanceof HTMLInputElement;
  const attribute = (name: string) => () => e.getAttribute(name) ?? '';
  const sources = [
    () => labelledBy(e).map(contentName).join(' '),
    attribute('aria-label'),
    () => (field ? labelsOf(e).map(contentName).join(' ') : contentName(e)),
    attribute('alt'), attribute('placeholder'), attribute('title'),
    // the name of a field in the form's data, for want of a better one
    ...(field ? [attribute('name')] : []),
  ];
  for (const source of sources) {
    const name = cut(source());
    if (name) return name;
  }
  return '';
}

const INPUT_ROLES: Record<string, string> = { button: 'button', submit: 'button', reset: 'button', image: 'button',
  checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox' };
const ROLES: Record<string, string> = { button: 'button', summary: 'button', select: 'combobox', textarea: 'textbox', img: 'img' };

function roleOf(e: Element): string {
  const explicit = e.getAttribute('role')?.trim().split(/\s+/)[0];
  if (explicit) return explicit.slice(0, 50);
  if (e instanceof HTMLInputElement) return INPUT_ROLES[e.type] ?? 'textbox';
  if (e instanceof HTMLAnchorElement) return e.href ? 'link' : '';
  return ROLES[e.localName] ?? (isField(e) ? 'textbox' : '');
}

// ---------- selectors ----------

/** "host >>> inner": first find the host, then look inside its shadow root. */
const SHADOW = ' >>> ';
/** Ids made up by a framework, different in every visit. */
const MADE_UP = /\d{4,}|[0-9a-f]{8}|^:|:$|«|^(radix|headlessui|react-aria|mui)-/i;

const matching = (root: ParentNode, selector: string): number => root.querySelectorAll(selector).length;

/** Whether an address carries on a part of the present one, such as the text searched for. */
function carriesOn(href: string): boolean {
  const decode = (text: string): string => { try { return decodeURIComponent(text); } catch { return text; } };
  return [...location.href.matchAll(/[?&]([^=&#]+=[^&#]+)/g)].some(([, pair]) => decode(href).includes(decode(pair)));
}

/** A selector that is likely to hold in the next visit too; null when the element has nothing of the kind. */
function stable(e: Element, root: ParentNode): string | null {
  const tag = CSS.escape(e.localName);
  const by = (attribute: string): string | null => {
    const value = e.getAttribute(attribute);
    return value ? `[${attribute}="${value.replace(/["\\]/g, "\\$&").replace(/\n/g, "\\a ")}"]` : null;
  };
  const candidates: (string | null)[] = [
    e.id && !MADE_UP.test(e.id) ? `#${CSS.escape(e.id)}` : null,
    by('data-test'), by('data-testid'), by('name') && tag + by('name'),
    // the options of one question share their name
    e instanceof HTMLInputElement && ['radio', 'checkbox', 'submit'].includes(e.type) && by('name') && by('value')
      ? tag + by('name') + by('value') : null,
    e.hasAttribute('href') && !carriesOn(e.getAttribute('href')!) ? tag + by('href') : null,
  ];
  return candidates.find((c) => c !== null && matching(root, c) === 1) ?? null;
}

const position = (e: Element): string => {
  const same = [...(e.parentNode?.children ?? [])].filter((s) => s.localName === e.localName);
  return CSS.escape(e.localName) + (same.length > 1 ? `:nth-of-type(${same.indexOf(e) + 1})` : '');
};

function selectorOf(e: Element): string {
  const root = e.getRootNode() as Document | ShadowRoot;
  const path: string[] = [];
  let own: string | null = null;
  for (let n: Element | null = e; n && !own; n = n.parentElement) {
    const anchor = stable(n, root);
    path.unshift(anchor ?? position(n));
    const selector = path.join(' > ');
    // one step alone, such as "a:nth-of-type(3)", would soon mean another element
    if (anchor || (path.length > 2 && matching(root, selector) === 1)) own = selector;
  }
  own ??= path.join(' > ');
  return root instanceof ShadowRoot ? selectorOf(root.host) + SHADOW + own : own;
}

export const describe = (e: Element): Description =>
  ({ role: roleOf(e), name: accessibleName(e), visibleText: visibleText(e), selector: selectorOf(e) });
