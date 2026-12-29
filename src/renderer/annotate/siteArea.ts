import type { BrowserState, Rect } from '../../shared/api';
import { button, h } from '../dom';

/**
 * The place of the website in the page. The website is a separate layer drawn above the page, so it has to be
 * told where to be, and hidden while anything of the app must be seen in its place.
 */
export function siteArea(setBounds: (rect: Rect | null) => void, retry: (url: string) => void) {
  const message = h('div', { className: 'site-message' });
  const element = h('div', { className: 'site-area' }, message);
  let failed = false;
  let covers = 0;
  let sent = '';

  const place = (): void => {
    const { x, y, width, height } = element.getBoundingClientRect();
    const rect = failed || covers || !width || !height ? null : { x, y, width, height };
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
      const wasFailed = failed;
      failed = state.error !== undefined;
      if (failed) {
        message.replaceChildren(h('h2', {}, 'The page did not open'), h('p', { role: 'alert' }, state.error),
          h('p', { className: 'muted' }, state.url), button('Retry', () => retry(state.url), { className: 'primary' }));
      } else if (wasFailed) {
        message.replaceChildren();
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
      resized.disconnect();
      window.removeEventListener('resize', place);
      setBounds(null);
    },
  };
}
