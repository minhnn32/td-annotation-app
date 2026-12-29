// Runs in every page of the website, apart from the page's own scripts, which cannot see or call it.
import { ipcRenderer } from 'electron';
import { SITE_LINK } from '../shared/api';

// tells a page the annotator went to from one the website sent them to
window.addEventListener('click', (event) => {
  const link = event.composedPath().find((e) => e instanceof HTMLAnchorElement);
  if (event.isTrusted && link?.href) ipcRenderer.send(SITE_LINK, link.href);
}, true);
