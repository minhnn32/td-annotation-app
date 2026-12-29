// Finds the element that a step of a path is about, and shows it to the annotator. The click itself is made by the main process.
import type { Found, SiteRequest, Wanted } from '../shared/api';
import { hasVisibleArea, isField, namesOf, tidy, visibleText } from './describe';
import { all, attribute, boxOf, closest, elementAt, everything, isLoading, matches, pageRoot, pathOf, shadowOf,
  textOf } from './dom';
import { CONTROL, targetOf } from './target';

const NAMED = `${CONTROL}, [aria-label], [title], [alt]`;
const SCROLLING = { scrolling: true };

// ---------- what can be used ----------

const hasArea = ({ width, height }: DOMRect): boolean => width > 1 && height > 1;
/** A link can have no size of its own, only what is in it. */
const drawnPart = (e: Element): Element | undefined => (hasArea(boxOf(e)) ? e : all(e, '*').find((inner) => hasArea(boxOf(inner))));

const inView = ({ left, top, right, bottom }: DOMRect): boolean => right > 0 && bottom > 0 && left < innerWidth && top < innerHeight;

/** Whether scrolling could bring it into view: closed menus often wait outside the page. */
function canBeReached(box: DOMRect, e: Element): boolean {
  if (pathOf(e).some((n) => getComputedStyle(n).position === 'fixed')) return inView(box);
  const root = pageRoot();
  const cut = [root, ...all(root, 'body')].some((n) => ['hidden', 'clip'].includes(getComputedStyle(n).overflowX));
  return box.right + scrollX > 0 && box.bottom + scrollY > 0
    && box.left + scrollX < (cut ? root.clientWidth : Math.max(root.scrollWidth, root.clientWidth));
}

function isVisible(e: Element): boolean {
  const part = drawnPart(e);
  if (!part || getComputedStyle(part).visibility !== 'visible') return false;
  // the element itself can be transparent and lie over a picture of a button
  if (pathOf(part).slice(1).some((n) => parseFloat(getComputedStyle(n).opacity) === 0)) return false;
  const box = boxOf(part);
  return hasVisibleArea(box, part, SCROLLING) && canBeReached(box, part);
}

const controlOf = (e: Element): Element => {
  const found = targetOf(pathOf(e));
  const element = found && found.kind !== 'plain' ? found.element : e;
  return element instanceof HTMLLabelElement ? element.control ?? element : element;
};

// ---------- finding ----------

type Read = (text: string) => string;
const exactly: Read = tidy;
const loosely: Read = (text) => text.normalize('NFKC').toLowerCase().replace(/\s+/g, '');

/** The innermost ones, each control once, and what is made to be clicked before other text. */
function distinct(found: Element[]): Element[] {
  const around = new Set(found.flatMap((e) => pathOf(e).slice(1)));
  const inner = found.filter((e) => !around.has(e));
  const usable = inner.filter((e) => (targetOf(pathOf(e))?.kind ?? 'plain') !== 'plain');
  const controls = new Set<Element>();
  return (usable.length ? usable : inner).filter((e) => {
    const control = controlOf(e);
    if (controls.has(control)) return false;
    controls.add(control);
    return true;
  });
}

function byName(name: string, read: Read, page: Element[]): Element[] {
  const wanted = read(name);
  if (!wanted) return [];
  return distinct(page.filter((e) => (isField(e) || matches(e, NAMED)) && namesOf(e).some((n) => read(n) === wanted)
    // the name of a region of the page is not something to click
    && (targetOf(pathOf(e))?.kind ?? 'plain') !== 'plain' && isVisible(e)));
}

function byText(text: string, read: Read, page: Element[]): Element[] {
  const wanted = read(text);
  if (!wanted) return [];
  const letters = loosely(text);
  const look = { ...SCROLLING, longest: text.length };
  const found: Element[] = [];
  const around = new Set<Element>();
  // from the inside out, so that the text of whole sections is hardly ever read
  for (const e of page.toReversed()) {
    if (around.has(e) || matches(e, 'html, head, head *, script, style, noscript, template')) continue;
    const isInput = e instanceof HTMLInputElement || isField(e);
    if (!isInput && !loosely(textOf(e) ?? '').includes(letters)) continue;
    if (read(visibleText(e, look)) !== wanted || !isVisible(e)) continue;
    found.push(e);
    for (const n of pathOf(e)) around.add(n);
  }
  return distinct(found.reverse());
}

function bySelector(selector: string): Element | null {
  let found: Element | null = null;
  let inside: Node | null = document;
  for (const part of selector.split(' >>> ')) {
    const matching: Element[] = inside ? all(inside, part) : [];
    if (matching.length !== 1) return null;
    [found] = matching;
    inside = shadowOf(found);
  }
  return found;
}

/** Whether it still says what it said when it was recorded. */
const isStill = (e: Element, { visibleText: text, name }: NonNullable<Wanted['recorded']>): boolean =>
  [visibleText(e), visibleText(e, SCROLLING)].includes(text) && (text !== '' || name === '' || namesOf(e).includes(name));

function locate({ label, recorded }: Wanted): Element[] {
  if (recorded) {
    const e = bySelector(recorded.selector);
    if (e && isStill(e, recorded) && isVisible(e)) return [e];
  }
  const { name, visibleText: text } = recorded ?? { name: label, visibleText: label };
  const page = [...everything()];
  for (const read of [exactly, loosely]) {
    for (const found of [byName(name, read, page), byText(text, read, page)]) if (found.length) return found;
  }
  return [];
}

// ---------- where to click ----------

type Aim = { x: number; y: number } | { blocker: Element | null };

/** A place where a click reaches the element, or what is in its way. */
function aimAt(e: Element): Aim {
  const control = controlOf(e);
  const letsThrough = getComputedStyle(e).pointerEvents === 'none';
  const reaches = (hit: Element): boolean => {
    const path = pathOf(hit);
    return path.includes(e) || path.includes(control) || path.some((n) => n instanceof HTMLLabelElement && n.control === control)
      || (letsThrough && pathOf(e).includes(hit));
  };
  const part = drawnPart(e) ?? e;
  let blocker: Element | null = null;
  // the middle of a link that goes over two lines can be outside both
  for (const { left, top, right, bottom } of [boxOf(part), ...Element.prototype.getClientRects.call(part)]) {
    const [x, y] = [(Math.max(left, 0) + Math.min(right, innerWidth)) / 2, (Math.max(top, 0) + Math.min(bottom, innerHeight)) / 2];
    if (right <= 0 || bottom <= 0 || left >= innerWidth || top >= innerHeight) continue;
    const hit = elementAt(x, y);
    if (hit && reaches(hit)) return { x, y };
    blocker ??= hit;
  }
  return { blocker };
}

function nameOfBlocker(e: Element | null): string {
  for (const n of e ? pathOf(e) : []) {
    if (matches(n, 'html, body')) break;
    const name = visibleText(n) || namesOf(n)[0];
    if (name) return name.length > 60 ? `${name.slice(0, 60).trim()}…` : name;
  }
  return '';
}

// ---------- highlight ----------

let highlighted: { element: Element; drawing: Animation } | null = null;

function clear(): void {
  highlighted?.drawing.cancel();
  highlighted = null;
}

/** An outline takes no room, and drawn as an animation it changes nothing in the page's elements or styles. */
function highlight(e: Element): void {
  if (highlighted?.element === e) return;
  clear();
  const frame = pathOf(drawnPart(e) ?? e).find((n) => n instanceof HTMLElement && hasArea(boxOf(n)) && getComputedStyle(n).opacity !== '0');
  if (!frame) return;
  const look = { outline: '4px solid #e8590c', outlineOffset: '-1px', boxShadow: '0 0 0 9px rgb(255 212 59 / .75)' };
  const drawing = Element.prototype.animate.call(frame, [look, look], { duration: 1e8 });
  highlighted = { element: e, drawing };
}

// ---------- requests ----------

const wait = (ms: number): Promise<void> => new Promise((done) => { setTimeout(done, ms); });
/** Long enough to see what will be clicked. */
const SHOWN = 500;
const LONGEST_MOVE = 1800;

/** Resolves when the element has not moved for a moment; false when it goes on moving. */
async function stands(e: Element): Promise<boolean> {
  const place = (): string => { const { x, y, width, height } = boxOf(drawnPart(e) ?? e); return [x, y, width, height].join(); };
  let before = place();
  for (let time = 0, still = 0; time < LONGEST_MOVE; time += 50) {
    if (still >= 3 && time >= SHOWN) return true;
    await wait(50);
    const now = place();
    still = now === before ? still + 1 : 0;
    before = now;
  }
  return false;
}

async function find(wanted: Wanted): Promise<Found> {
  const result: Found = { state: 'missing', count: 0, x: 0, y: 0, by: '', field: false, form: false };
  // half a page can lack the element, or a second one like it
  if (isLoading() && performance.now() < 3000) return result;
  const [e] = locate(wanted);
  if (!e) {
    clear();
    return result;
  }
  const control = controlOf(e);
  if ('blocker' in aimAt(e) || !inView(boxOf(drawnPart(e) ?? e))) {
    Element.prototype.scrollIntoView.call(drawnPart(e) ?? e, { block: 'center', inline: 'center', behavior: 'instant' });
  }
  highlight(e);
  const stood = await stands(e);
  // while a menu slides in, its wide lines are in view before the links in them; and lists can still be filling
  const now = locate(wanted);
  if (now[0] !== e) return now.length ? { ...result, state: 'moving' } : result;
  Object.assign(result, { count: now.length, field: isField(control),
    form: all(closest(control, 'form') ?? pageRoot(), 'input, textarea, select').some((f) => isField(f) && isVisible(f)) });
  if (!stood) return { ...result, state: 'moving' };
  if (matches(control, ':disabled') || attribute(control, 'aria-disabled') === 'true') return { ...result, state: 'disabled' };
  const aim = aimAt(e);
  if ('blocker' in aim) return { ...result, state: 'covered', by: nameOfBlocker(aim.blocker) };
  if (wanted.focus) HTMLElement.prototype.focus.call(control);
  // the page can be zoomed with two fingers
  const { offsetLeft, offsetTop, scale } = visualViewport!;
  return { ...result, state: 'ready', x: (aim.x - offsetLeft) * scale, y: (aim.y - offsetTop) * scale };
}

/** Resolves when nothing changes in the page for a moment, or soon if it never stops. */
function quiet(): Promise<void> {
  return new Promise((resolve) => {
    const end = (): void => { observer.disconnect(); clearTimeout(timer); clearTimeout(last); resolve(); };
    let timer = setTimeout(end, 150);
    const last = setTimeout(end, 1000);
    const observer = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(end, 150); });
    observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  });
}

export async function answerRequest(request: SiteRequest): Promise<Found | null> {
  if (request.do === 'find') return find(request.wanted);
  if (request.do === 'settle') await quiet();
  clear();
  return null;
}
