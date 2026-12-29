import type { AppState, Preview } from '../shared/api';
import { attempt, button, h } from './dom';
import { fileProblems } from './fileProblems';
import { nextGraph } from './graphOrder';
import { annotatePage } from './pages/annotate';
import { combinePage } from './pages/combine';
import { graphsPage } from './pages/graphs';
import { importPreviewPage } from './pages/importPreview';
import { welcomePage } from './pages/welcome';

let filesBannerClosed = false;
/** Says which saved files could not be used, until it is closed. */
function filesBanner({ damaged, unusable }: AppState): void {
  if (filesBannerClosed || document.getElementById('files')) return;
  const texts = fileProblems(damaged, unusable);
  if (!texts.length) return;
  const banner = h('div', { id: 'files', role: 'alert' }, h('div', {}, ...texts.map((text) => h('p', {}, text))),
    button('✕', () => { filesBannerClosed = true; banner.remove(); }, { 'aria-label': 'Close message', title: 'Close' }));
  document.getElementById('banner')!.append(banner);
}

/** Ends the annotation page, when it is the one shown. */
let leave = (): void => {};

async function home(): Promise<void> {
  const state = await window.api.getState();
  leave();
  leave = () => {};
  // the website must not go on running, or playing sound, behind the list
  await window.api.browser.useSite(null);
  filesBanner(state);
  if (!state.annotator) return welcomePage(home);
  graphsPage(state, {
    importFolder: () => void importFrom(() => window.api.chooseFolder()),
    importFiles: () => void importFrom(() => window.api.chooseFiles()),
    open: (fingerprint) => void attempt(() => openGraph(fingerprint)),
    combine: () => void attempt(async () => combinePage(await window.api.results.get(), goHome)),
  });
}

const goHome = () => void attempt(home);

let choosing = false;
function importFrom(choose: () => Promise<Preview | null>): Promise<void> {
  return attempt(async () => {
    // reading a large folder takes a while: one at a time, and say so
    if (choosing) return;
    choosing = true;
    const busy = h('p', { id: 'busy', role: 'status' }, 'Reading files…');
    document.getElementById('banner')!.append(busy);
    // nothing else may be opened, or the preview would replace it
    const page = document.getElementById('app')!;
    const focused = document.activeElement as HTMLElement | null;
    page.inert = true;
    try {
      const preview = await choose();
      if (!preview) return;
      const state = await window.api.getState();
      page.inert = false;
      importPreviewPage(preview, state, goHome);
    } finally {
      page.inert = false;
      if (focused?.isConnected) focused.focus();
      busy.remove();
      choosing = false;
    }
  });
}

let opening = false;
async function openGraph(fingerprint: string): Promise<void> {
  if (opening) return;
  opening = true;
  try {
    const view = await window.api.openGraph(fingerprint);
    leave();
    leave = annotatePage(view, { home: goHome, nextGraph: () => void attempt(() => openNext(fingerprint)) });
  } finally {
    opening = false;
  }
}

/** Goes to the next graph to do; back to the list when there is none. */
async function openNext(fingerprint: string): Promise<void> {
  const next = nextGraph(await window.api.getState(), fingerprint);
  await (next ? openGraph(next.fingerprint) : home());
}

goHome();
