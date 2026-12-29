// Finds the element that a step of a path is about, and shows it to the annotator. The click itself is made by the main process.
import type { Found, SiteRequest, Wanted } from '../shared/api';
import { hasVisibleArea, isField, nameWithLetter, namesOf, readsTheSame, tidy, visibleText } from './describe';
import { all, attribute, boxOf, closest, elementAt, everything, isConnected, isLoading, matches, pageRoot, pathOf, shadowOf,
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
const isStill = (e: Element, { visibleText: text, name }: NonNullable<Wanted['recorded']>, read: Read): boolean =>
  [visibleText(e), visibleText(e, SCROLLING)].some((now) => read(now) === read(text))
    && (read(text) !== '' || name === '' || namesOf(e).some((now) => read(now) === read(name)));
/** Numbers count what is there now, such as the things in a cart. */
const anyNumber: Read = (text) => tidy(text).replace(/\d+/g, '0');
/** Such a selector can mean the next one of a list by now. */
const isPosition = (selector: string): boolean => /:nth-of-type| > /.test(selector);

function locate({ label, recorded }: Wanted): Element[] {
  const selected = recorded ? bySelector(recorded.selector) : null;
  const selectedIf = (read: Read): Element[] =>
    (selected && isStill(selected, recorded!, read) && isVisible(selected) ? [selected] : []);
  const { name, visibleText: text } = recorded ?? { name: label, visibleText: label };
  let page: Element[] | null = null;
  const everyone = (): Element[] => (page ??= [...everything()]);
  const ways = [() => selectedIf(tidy), () => byName(name, exactly, everyone()), () => byText(text, exactly, everyone()),
    () => byName(name, loosely, everyone()), () => byText(text, loosely, everyone())];
  // where a number stood, another one is as good; in a list the same number elsewhere is better
  if (recorded) ways.splice(isPosition(recorded.selector) ? 3 : 1, 0, () => selectedIf(anyNumber));
  for (const way of ways) {
    const found = way();
    if (found.length) return found;
  }
  return [];
}

// ---------- where to click ----------

type Point = [x: number, y: number];
type Aim = { x: number; y: number } | { blocker: Element | null };

/** The middle first, then other places in the box, because a card can have a button of its own in its middle. */
const PLACES: Point[] = [0.5, 0.25, 0.75, 0.1, 0.9].flatMap((y) => [0.5, 0.25, 0.75, 0.1, 0.9].map((x): Point => [x, y]));

function* pointsOf(e: Element): Generator<Point> {
  const part = drawnPart(e) ?? e;
  // the middle of a link that goes over two lines can be outside both
  const boxes = [boxOf(part), ...Element.prototype.getClientRects.call(part)].filter(inView)
    .map(({ left, top, right, bottom }) => [Math.max(left, 0), Math.max(top, 0), Math.min(right, innerWidth), Math.min(bottom, innerHeight)]);
  for (const [px, py] of PLACES) {
    for (const [left, top, right, bottom] of boxes) yield [left + (right - left) * px, top + (bottom - top) * py];
  }
}

/** At least half of it. */
function covers(inner: DOMRect, outer: DOMRect): boolean {
  const width = Math.min(inner.right, outer.right) - Math.max(inner.left, outer.left);
  const height = Math.min(inner.bottom, outer.bottom) - Math.max(inner.top, outer.top);
  return Math.max(width, 0) * Math.max(height, 0) >= outer.width * outer.height / 2;
}

/** Whether a click there is one on the wanted element, and not on another control inside it. */
function reaches(hit: Element, e: Element, control: Element): boolean {
  const path = pathOf(hit);
  const at = path.findIndex((n) => n === e || n === control || (n instanceof HTMLLabelElement && n.control === control));
  if (at < 0) return getComputedStyle(e).pointerEvents === 'none' && pathOf(e).includes(hit);
  const inside = path.slice(0, at).filter((n) => isField(n) || matches(n, CONTROL));
  // a button can be all there is in something that only has a title
  const isAll = (n: Element): boolean => {
    const [name = ''] = namesOf(n);
    return readsTheSame(n, path[at]) && (!nameWithLetter(name) || name === namesOf(path[at])[0]);
  };
  // a button without a name can be all there is in a link that has one; a smaller one leaves room for a click beside it
  const fills = (n: Element): boolean => !namesOf(n).length && readsTheSame(n, path[at]) && covers(boxOf(n), boxOf(path[at]));
  return inside.every(matches(path[at], CONTROL) ? fills : isAll);
}

/** A place where a click reaches the element, or what is in its way. */
function aimAt(e: Element, first?: Point): Aim {
  const control = controlOf(e);
  let blocker: Element | null = null;
  for (const [x, y] of [...(first ? [first] : []), ...pointsOf(e)]) {
    const hit = elementAt(x, y);
    if (hit && reaches(hit, e, control)) return { x, y };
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

/** Requests given up, or replaced by a later one, do nothing more. */
let turn = 0;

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

type Box = [left: number, top: number, right: number, bottom: number];
const placeOf = (e: Element): Box => {
  const { left, top, right, bottom } = boxOf(drawnPart(e) ?? e);
  return [left, top, right, bottom];
};
const isSame = (a: Box, b: Box): boolean => a.every((n, i) => Math.abs(n - b[i]) < 1);

interface Watched { element: Element; state: 'still' | 'moving' | 'changing' | 'missing';
  /** In the middle of what it never left, for something that goes on moving a little. */
  point?: Point }

/** Watches the element until it can be clicked. Pages draw things anew: the same match at the same place is as good. */
async function watch(first: Element, wanted: Wanted, isOver: () => boolean): Promise<Watched> {
  let element = first;
  let before = placeOf(element);
  let common = before;
  for (let time = 0, still = 0; time < LONGEST_MOVE; time += 50) {
    if (still >= 3 && time >= SHOWN) return { element, state: 'still' };
    await wait(50);
    if (isOver()) return { element, state: 'missing' };
    if (!isConnected(element)) {
      const [next] = locate(wanted);
      if (!next) return { element, state: 'missing' };
      if (!isSame(placeOf(next), before)) return { element: next, state: 'changing' };
      element = next;
      highlight(element);
    }
    const now = placeOf(element);
    still = isSame(now, before) ? still + 1 : 0;
    before = now;
    common = [Math.max(common[0], now[0]), Math.max(common[1], now[1]), Math.min(common[2], now[2]), Math.min(common[3], now[3])];
  }
  const [left, top, right, bottom] = common;
  return right - left > 2 && bottom - top > 2 ? { element, state: 'still', point: [(left + right) / 2, (top + bottom) / 2] }
    : { element, state: 'moving' };
}

// ---------- whether a click had an effect ----------

interface Clicked { control: Element; url: string; changed: boolean; observer: MutationObserver }
/** What was found last, and what of it was clicked. */
let aimed: Clicked | null = null;
let clicked: Clicked | null = null;

/** Sees all changes, also inside shadow roots. */
function observe(observer: MutationObserver): void {
  const what = { subtree: true, childList: true, attributes: true, characterData: true };
  observer.observe(document, what);
  for (const e of everything()) {
    const shadow = shadowOf(e);
    if (shadow) observer.observe(shadow, what);
  }
}

/** From before the click, because its effect can be there at once. */
function expectChange(control: Element): Clicked {
  const all: Clicked = { control, url: location.href, changed: false, observer: new MutationObserver((records) => {
    // a button that only looks pressed has not done anything yet
    all.changed ||= records.some(({ type, attributeName, target }) => type !== 'attributes'
      || !['class', 'style'].includes(attributeName!) || !(pathOf(target as Element).includes(control)));
  }) };
  observe(all.observer);
  return all;
}

async function find(wanted: Wanted): Promise<Found> {
  const mine = ++turn;
  const isOver = (): boolean => mine !== turn;
  const result: Found = { state: 'missing', count: 0, x: 0, y: 0, by: '', field: false, form: false, idle: false };
  // half a page can lack the element, or a second one like it
  if (isLoading() && performance.now() < 3000) return result;
  const [found] = locate(wanted);
  if (!found) {
    clear();
    return result;
  }
  if ('blocker' in aimAt(found)) {
    Element.prototype.scrollIntoView.call(drawnPart(found) ?? found, { block: 'center', inline: 'center', behavior: 'instant' });
  }
  highlight(found);
  const { element, state, point } = await watch(found, wanted, isOver);
  if (isOver() || state === 'missing') return result;
  // while a menu slides in, its wide lines are in view before the links in them; and lists can still be filling
  const now = locate(wanted);
  const [e] = now;
  if (!e) return result;
  if (state === 'changing' || (e !== element && !isSame(placeOf(e), placeOf(element)))) return { ...result, state: 'changing' };
  highlight(e);
  const control = controlOf(e);
  Object.assign(result, { count: now.length, field: isField(control),
    form: all(closest(control, 'form') ?? pageRoot(), 'input, textarea, select').some((f) => isField(f) && isVisible(f)),
    idle: clicked !== null && !clicked.changed && clicked.url === location.href && clicked.control === control });
  if (state === 'moving') return { ...result, state };
  if (matches(control, ':disabled') || attribute(control, 'aria-disabled') === 'true') return { ...result, state: 'disabled' };
  const aim = aimAt(e, point);
  if ('blocker' in aim) return { ...result, state: 'covered', by: nameOfBlocker(aim.blocker) };
  if (wanted.focus) HTMLElement.prototype.focus.call(control);
  aimed?.observer.disconnect();
  aimed = expectChange(control);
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
    observe(observer);
  });
}

export async function answerRequest(request: SiteRequest): Promise<Found | null> {
  switch (request.do) {
    case 'find': return find(request.wanted);
    case 'ping': return null;
    case 'settle':
      clicked?.observer.disconnect();
      clicked = request.clicked ? aimed : null;
      if (request.clicked) aimed = null;
      await quiet();
      clear();
      return null;
    case 'clear':
      turn++;
      for (const { observer } of [aimed, clicked].filter((c) => c !== null)) observer.disconnect();
      aimed = clicked = null;
      clear();
      return null;
  }
}
