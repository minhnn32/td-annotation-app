import type { Preview } from '../shared/api';
import { attempt, h } from './dom';
import { nextGraph } from './graphOrder';
import { annotatePage } from './pages/annotate';
import { combinePage } from './pages/combine';
import { graphsPage } from './pages/graphs';
import { importPreviewPage } from './pages/importPreview';
import { welcomePage } from './pages/welcome';

function damagedBanner(damaged: string[]): void {
  if (!damaged.length || document.getElementById('damaged')) return;
  document.getElementById('banner')!.append(h('p', { id: 'damaged', role: 'alert' },
    `Some saved files are damaged: ${damaged.join(', ')}. Where there was a backup copy it is used, so check your `
    + 'latest answers. Otherwise import the diagram again. The damaged files are not deleted.'));
}

/** Ends the annotation page, when it is the one shown. */
let leave = (): void => {};

async function home(): Promise<void> {
  const state = await window.api.getState();
  leave();
  leave = () => {};
  // the website must not go on running, or playing sound, behind the list
  await window.api.browser.useSite(null);
  damagedBanner(state.damaged);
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
