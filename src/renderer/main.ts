import type { Preview } from '../shared/api';
import { attempt, button, h, show } from './dom';
import { graphsPage } from './pages/graphs';
import { importPreviewPage } from './pages/importPreview';
import { welcomePage } from './pages/welcome';

function damagedBanner(damaged: string[]): void {
  if (!damaged.length || document.getElementById('damaged')) return;
  document.getElementById('banner')!.append(h('p', { id: 'damaged', role: 'alert' },
    `Some saved files are damaged: ${damaged.join(', ')}. Where there was a backup copy it is used, so check your `
    + 'latest answers. Otherwise import the diagram again. The damaged files are not deleted.'));
}

async function home(): Promise<void> {
  const state = await window.api.getState();
  damagedBanner(state.damaged);
  if (!state.annotator) return welcomePage(home);
  graphsPage(state, {
    importFolder: () => void importFrom(() => window.api.chooseFolder()),
    importFiles: () => void importFrom(() => window.api.chooseFiles()),
    open: (fingerprint) => void attempt(() => openGraph(fingerprint)),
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

/** Placeholder until the annotation page exists. */
async function openGraph(fingerprint: string): Promise<void> {
  const graph = await window.api.openGraph(fingerprint);
  show(
    h('header', {}, h('div', {}, h('h1', { tabIndex: -1 }, graph.name))),
    h('p', {}, 'The annotation page is not built yet.'),
    h('div', { className: 'buttons' }, button('Back', goHome)));
}

goHome();
