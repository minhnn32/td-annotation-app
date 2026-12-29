import type { BrowserState, Rect } from '../../shared/api';
import { button, h } from '../dom';

/** After this long, the page before the one asked for would be taken for it. */
const SLOW = 1000;

/**
 * The place of the website in the page. The website is a separate layer drawn above the page, so it has to be
 * told where to be, and hidden while anything of the app must be seen in its place.
 */
export function siteArea(setBounds: (rect: Rect | null) => void,
  on: { retry(url: string): void; showPageBefore(): void }) {
  const message = h('div', { className: 'site-message' });
  const element = h('div', { className: 'site-area' }, message);
  let shown: BrowserState | null = null;
  let slow = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let covers = 0;
  let sent = '';

  const place = (): void => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const rect = shown?.error !== undefined || slow || covers || !width || !height ? null : { x, y, width, height };
    const key = JSON.stringify(rect);
    if (key === sent) return;
    sent = key;
    setBounds(rect);
  };
  const resized = new ResizeObserver(place);
  resized.observe(element);
  window.addEventListener('resize', place);

  return {
    element,
    show(state: BrowserState): void {
      const same = shown?.waiting && state.waiting && shown.url === state.url;
      shown = state;
      if (!same) {
        clearTimeout(timer);
        slow = false;
        message.replaceChildren();
        if (state.waiting) {
          timer = setTimeout(() => {
            slow = true;
            message.replaceChildren(h('h2', {}, 'Waiting for the website…'), h('p', { className: 'muted' }, state.url));
            place();
          }, SLOW);
        }
      }
      if (state.error !== undefined) {
        message.replaceChildren(h('h2', {}, 'The page did not open'), h('p', { role: 'alert' }, state.error),
          h('p', { className: 'muted' }, state.url), h('div', { className: 'choices' },
            button('Retry', () => on.retry(state.url), { className: 'primary' }),
            state.pageBefore && button('Show the page before', on.showPageBefore)));
      }
      place();
    },
    /** Hides the website until the returned function is called. */
    cover(): () => void {
      covers++;
      place();
      let done = false;
      return () => { if (!done) { done = true; covers--; place(); } };
    },
    destroy(): void {
      clearTimeout(timer);
      resized.disconnect();
      window.removeEventListener('resize', place);
      setBounds(null);
    },
  };
}
