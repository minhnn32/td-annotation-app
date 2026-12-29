import type { ReplayProgress } from '../../shared/api';
import { attempt, button, h } from '../dom';

/**
 * The line under the website while the app does the steps of a path, and what came of it. `leave` asks about an
 * unsaved recording first; `running` tells when the recording line has to make room.
 */
export function replayPanel(leave: () => Promise<boolean>, running: (on: boolean) => void) {
  const { replay } = window.api;
  let progress: ReplayProgress | null = null;
  /** Set aside for a recording: what still comes from the replay before is not shown. */
  let shown = false;
  /** Why the app itself stopped the replay. */
  let because = '';

  const title = h('strong', { className: 'record-title' });
  const status = h('span', { className: 'record-status', role: 'status' });
  const buttons = h('span', { className: 'buttons' });
  const notes = h('p', { className: 'record-warning' });
  const element = h('section', { className: 'record-bar replay', 'aria-label': 'Replay', hidden: true },
    h('div', { className: 'record-head' }, title, status, buttons), notes);

  const isLive = (): boolean => progress !== null && progress.state !== 'ended';
  const stop = (): void => void attempt(() => replay.stop());
  const close = (): void => { shown = false; progress = null; render(); };
  const stopButton = button('■ Stop', stop);
  const continueButton = button('Continue', () => void attempt(() => replay.resume()), { className: 'primary' });
  const closeButton = button('✕', close, { 'aria-label': 'Close', title: 'Close' });

  function render(): void {
    element.hidden = !progress;
    running(isLive());
    if (!progress) return;
    const { state, reached, unsure, outcome } = progress;
    element.dataset.state = state;
    title.textContent = `${state === 'ended' ? 'Replayed' : 'Replaying'}: ${progress.title.toLowerCase()}`;
    const text = `${reached ? '✓ ' : ''}${progress.message}`;
    if (status.textContent !== text) status.textContent = text;
    status.classList.toggle('reached', reached);
    status.classList.toggle('failed', state === 'ended' && !reached && !unsure && outcome !== 'needs_input');
    status.classList.toggle('unsure', unsure);
    status.classList.toggle('asks', outcome === 'needs_input');
    const wanted = state === 'running' ? [stopButton] : state === 'paused' ? [stopButton, continueButton] : [closeButton];
    if (wanted.some((b, i) => buttons.children[i] !== b) || buttons.children.length !== wanted.length) {
      const hadFocus = buttons.contains(document.activeElement);
      buttons.replaceChildren(...wanted);
      if (hadFocus) wanted.at(-1)!.focus();
    }
    notes.hidden = !progress.notes.length;
    notes.textContent = progress.notes.join(' ');
  }

  const ended = replay.onProgress((next) => {
    if (!shown) return;
    progress = next.state === 'ended' && because ? { ...next, message: because } : next;
    if (next.state === 'ended') because = '';
    render();
  });

  return {
    element,
    async run(start: () => Promise<void>): Promise<void> {
      if (!await leave()) return;
      shown = true;
      await attempt(start);
    },
    /** Another transition is shown: what was said about the one before no longer belongs here. */
    select(): void {
      if (!isLive()) return close();
      because = 'Stopped, because you chose another transition.';
      stop();
    },
    close,
    destroy(): void {
      ended();
      if (isLive()) void replay.stop();
    },
  };
}
