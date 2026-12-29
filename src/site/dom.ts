// Reading the page without being misled by it: a field named "children" or "id" hides that property of its form, and
// an image named "querySelectorAll" that method of the document. So everything is taken from the prototypes.

type Get<T, V> = (of: T) => V;
const getter = <T extends object, K extends keyof T>(type: { prototype: T }, name: K): Get<T, T[K]> => {
  const { get } = Object.getOwnPropertyDescriptor(type.prototype, name)!;
  return (of) => get!.call(of) as T[K];
};

export const parentOf = getter<Node, 'parentElement'>(Node, 'parentElement');
export const parentNodeOf = getter<Node, 'parentNode'>(Node, 'parentNode');
export const isConnected = getter<Node, 'isConnected'>(Node, 'isConnected');
export const tagOf = getter<Element, 'localName'>(Element, 'localName');
export const shadowOf = getter<Element, 'shadowRoot'>(Element, 'shadowRoot');
export const isEditable = getter<HTMLElement, 'isContentEditable'>(HTMLElement, 'isContentEditable');
export const textOf = getter<Node, 'textContent'>(Node, 'textContent');
const ready = getter<Document, 'readyState'>(Document, 'readyState');
const root = getter<Document, 'documentElement'>(Document, 'documentElement');
const focus = getter<Document, 'activeElement'>(Document, 'activeElement');

export const pageRoot = (): Element => root(document);
export const isLoading = (): boolean => ready(document) === 'loading';
export const focused = (): Element | null => focus(document);
export const rootOf = (e: Node): Document | ShadowRoot => Node.prototype.getRootNode.call(e) as Document | ShadowRoot;
export const attribute = (e: Element, name: string): string | null => Element.prototype.getAttribute.call(e, name);
export const matches = (e: Element, selector: string): boolean => Element.prototype.matches.call(e, selector);
export const closest = (e: Element, selector: string): Element | null => Element.prototype.closest.call(e, selector);
export const boxOf = (e: Element): DOMRect => Element.prototype.getBoundingClientRect.call(e);

// a shadow root has these from DocumentFragment
const typeOf = (node: Node) => (node instanceof Document ? Document : node instanceof DocumentFragment ? DocumentFragment : Element);
export const all = (inside: Node, selector: string): Element[] =>
  [...(typeOf(inside).prototype.querySelectorAll as ParentNode['querySelectorAll']).call(inside as Element, selector)];
export const childrenOf = (node: Node): Element[] =>
  [...Object.getOwnPropertyDescriptor(typeOf(node).prototype, 'children')!.get!.call(node) as HTMLCollection];
export const byId = (inside: Document | ShadowRoot, id: string): Element | null =>
  (inside instanceof Document ? Document : DocumentFragment).prototype.getElementById.call(inside, id);

export function* textNodes(e: Element): Generator<Text> {
  const walker = Document.prototype.createTreeWalker.call(document, e, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) yield node as Text;
}
export const newRange = (): Range => Document.prototype.createRange.call(document);

/** The element and all that contain it, also those outside its shadow root. */
export function pathOf(e: Element | null): Element[] {
  const path: Element[] = [];
  for (let n = e; n;) {
    path.push(n);
    const parent: Node | null = parentNodeOf(n);
    n = parent instanceof ShadowRoot ? parent.host : parent instanceof Element ? parent : null;
  }
  return path;
}

/** The innermost element under the pointer. */
export function underPointer(): Element | null {
  let found: Element | null = null;
  for (let inside: Node | null = document; inside;) {
    const last: Element | undefined = all(inside, ':hover').at(-1);
    if (!last) break;
    found = last;
    inside = shadowOf(last);
  }
  return found;
}

/** Every element of the page, also inside open shadow roots; what contains another one comes first. */
export function* everything(inside: Node = document): Generator<Element> {
  for (const e of all(inside, '*')) {
    yield e;
    const shadow = shadowOf(e);
    if (shadow) yield* everything(shadow);
  }
}

/** The innermost element that a click at this place of the view would hit. */
export function elementAt(x: number, y: number): Element | null {
  let found: Element | null = null;
  for (let inside: Document | ShadowRoot | null = document; inside;) {
    const { elementFromPoint } = (inside instanceof Document ? Document : ShadowRoot).prototype;
    const hit: Element | null = elementFromPoint.call(inside, x, y);
    if (!hit || hit === found) break;
    found = hit;
    inside = shadowOf(hit);
  }
  return found;
}
