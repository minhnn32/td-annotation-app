import { h } from '../dom';

const KEY = 'annotate.leftWidth';
const DEFAULT = 500;
const MIN = 400;
const MIN_SITE = 360;

/** Lets the annotator share the width between the two columns; the position is remembered. */
export function divider(left: HTMLElement, cover: () => () => void): HTMLElement {
  const setWidth = (wanted: number): void => {
    const width = Math.round(Math.max(MIN, Math.min(wanted, window.innerWidth - MIN_SITE)));
    left.style.width = `${width}px`;
    element.setAttribute('aria-valuenow', String(width));
  };
  const remember = (): void => localStorage.setItem(KEY, String(left.offsetWidth));

  const element = h('div', { className: 'divider', role: 'separator', tabIndex: 0, title: 'Drag to change the width',
    'aria-orientation': 'vertical', 'aria-label': 'Width of the left column', 'aria-valuemin': MIN,
    onpointerdown: (event: PointerEvent) => {
      event.preventDefault();
      element.setPointerCapture(event.pointerId);
      // over the website the pointer would belong to the website
      const uncover = cover();
      const offset = left.getBoundingClientRect().right - event.clientX;
      const drag = new AbortController();
      const end = (): void => {
        drag.abort();
        remember();
        uncover();
      };
      window.addEventListener('pointermove', (move) => setWidth(move.clientX + offset), drag);
      for (const over of ['pointerup', 'pointercancel']) window.addEventListener(over, end, drag);
    },
    onkeydown: (event: KeyboardEvent) => {
      const step = { ArrowLeft: -20, ArrowRight: 20 }[event.key];
      if (!step) return;
      event.preventDefault();
      setWidth(left.offsetWidth + step);
      remember();
    } });
  setWidth(Number(localStorage.getItem(KEY)) || DEFAULT);
  return element;
}
