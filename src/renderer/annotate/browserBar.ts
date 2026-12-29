import { movedText } from '../../core/patterns';
import type { Site } from '../../core/types';
import type { BrowserState } from '../../shared/api';
import { button, h } from '../dom';

export interface BrowserBarActions { open(url: string): void; logIn(): void; reset(): void;
  back(): void; forward(): void; reload(): void;
  /** Makes this the address of the website. */
  useAddress(address: string): void }

/** What was typed as an address: a path belongs to the website, and http:// may be left out. */
export function typedAddress(site: Site, text: string): string {
  const typed = text.trim();
  if (typed.startsWith('/')) return site.baseUrl + typed;
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : `http://${typed}`;
}

/** `site` gives the website as it is now; `more` comes after "Log in". */
export function browserBar(site: () => Site, actions: BrowserBarActions, more: HTMLElement) {
  const address = h('input', { 'aria-label': 'Address', autocomplete: 'off', spellcheck: false });
  const back = button('←', actions.back, { 'aria-label': 'Back', title: 'Back', disabled: true });
  const forward = button('→', actions.forward, { 'aria-label': 'Forward', title: 'Forward', disabled: true });
  const reload = button('↻', actions.reload, { 'aria-label': 'Reload', title: 'Reload', disabled: true });
  const loading = h('span', { className: 'loading', role: 'status' });
  const status = h('span', { className: 'http-status', hidden: true, title: 'The answer of the website' });
  const login = h('p', { className: 'login-banner', role: 'alert', hidden: true });
  const unchecked = h('p', { className: 'login-banner', role: 'alert', hidden: true });
  const moved = h('p', { className: 'login-banner moved', role: 'alert', hidden: true });
  let url = '';
  let movedTo: string | undefined;

  const element = h('div', { className: 'browser-bar' },
    back, forward, reload,
    h('form', { onsubmit: (event: Event) => {
      event.preventDefault();
      if (!address.value.trim()) return;
      actions.open(typedAddress(site(), address.value));
      address.blur();
    } }, address, loading),
    status,
    button('Log in', actions.logIn, { title: "Open the website's home page to log in. The login is kept on this computer." }),
    more,
    button('Reset', actions.reset, { title: 'Log out of the website and empty its cart, by deleting its cookies' }));
  address.onblur = () => { address.value = url; };

  return {
    element,
    login,
    unchecked,
    moved,
    show(state: BrowserState): void {
      url = state.url;
      if (document.activeElement !== address) address.value = url;
      address.title = state.title;
      back.disabled = !state.canGoBack;
      forward.disabled = !state.canGoForward;
      reload.disabled = !state.url;
      loading.textContent = state.loading ? 'Loading…' : '';
      status.textContent = state.status ?? '';
      status.hidden = !state.status;
      const warn = state.loginRedirect ? 'The website sent you to a login page: your session may have expired. '
        + 'Log in below, then open the page again before you answer.' : '';
      if (login.textContent !== warn) login.textContent = warn;
      login.hidden = !warn;
      const cancelled = state.unchecked ? 'Your click was cancelled: the app could not check whether it deletes, buys or sends '
        + 'something, or logs you out.' : '';
      if (unchecked.textContent !== cancelled) unchecked.textContent = cancelled;
      unchecked.hidden = !cancelled;
      if (state.movedTo === movedTo) return;
      movedTo = state.movedTo;
      moved.hidden = !movedTo;
      moved.replaceChildren(...(movedTo ? [h('span', {}, movedText(site(), movedTo)),
        button(`Use ${movedTo}`, () => actions.useAddress(movedTo!), { title: 'Your answers, paths and login stay' })] : []));
    },
  };
}
