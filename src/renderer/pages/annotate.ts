import { nextUnanswered, progress } from '../../core/answers';
import { isPattern, resolveUrl } from '../../core/patterns';
import type { BrowserState, GraphView } from '../../shared/api';
import { shortcutOf, type ShortcutId } from '../../shared/shortcuts';
import { answerCard } from '../annotate/answerCard';
import { browserBar } from '../annotate/browserBar';
import { confirmDialog, notSavedDialog } from '../annotate/confirm';
import { divider } from '../annotate/divider';
import { graphView } from '../annotate/graphView';
import { helpPanel } from '../annotate/help';
import { recordBar } from '../annotate/recordBar';
import { Session } from '../annotate/session';
import { replayPanel } from '../annotate/replayPanel';
import { siteArea } from '../annotate/siteArea';
import { startStates } from '../annotate/startStates';
import { transitionList } from '../annotate/transitionList';
import { screenAnswerText } from '../annotate/words';
import { attempt, button, h, plural, show } from '../dom';

export interface AnnotateActions { home(): void; nextGraph(): void }

/** Shows the annotation page; the returned function must be called when another page takes its place. */
export function annotatePage(view: GraphView, go: AnnotateActions): () => void {
  const { browser } = window.api;
  const { graph } = view;
  let selected: number | null = null;
  let opened = false;

  const session = new Session(view, window.api, {
    changed: () => { list.update(); drawing.update(); card.render(); renderHead(); },
    statusChanged: () => renderHead(),
    failed: (reason) => {
      unsaved.replaceChildren(...(reason ? [h('span', {}, `Your last answers are not saved yet: ${reason}.`),
        button('Save again', () => void session.flush())] : []));
    },
  });

  // ---- opening pages ----
  const openUrl = (url: string): void => {
    opened = true;
    void attempt(() => browser.open(url));
  };
  const openHome = (): void => openUrl(`${session.site.baseUrl}/`);
  const openScreen = (screen: string): void => {
    const url = resolveUrl(session.site, screen);
    if (url) return openUrl(url);
    card.needsExample(screen);
    // somewhere to start looking for an example
    if (!opened) openHome();
  };

  const select = (i: number): void => {
    // at once whenever possible, so that of several quick clicks the last one counts
    if (i === selected || !recorder.unsaved()) return showTransition(i);
    void recorder.leave().then((go) => { if (go) showTransition(i); });
  };
  const showTransition = (i: number): void => {
    void session.flush();
    selected = i;
    list.select(i);
    drawing.select(i);
    card.select(i);
    recorder.select(i);
    replays.select();
    renderHead();
    openScreen(graph.transitions[i].origin);
  };
  const replayPath = (k: number): void => {
    const i = selected!;
    const { origin } = graph.transitions[i];
    if (!resolveUrl(session.site, origin)) return card.needsExample(origin);
    void replays.run(() => window.api.replay.runPath(graph.fingerprint, i, k));
  };
  const next = (): void => {
    const i = nextUnanswered(graph, selected);
    if (i !== null) select(i);
  };

  /** Leaves only when everything is saved; otherwise the message about it stays. */
  const leaveTo = (where: () => void) => async (): Promise<void> => {
    if (await recorder.leave() && await session.flush()) where();
  };
  const goHome = leaveTo(go.home);
  const goNext = leaveTo(go.nextGraph);

  // ---- left column ----
  const list = transitionList(graph, select);
  const drawing = graphView(graph, select);
  const card = answerCard(session, {
    open: openScreen,
    useAsExample: (screen, path) => void attempt(async () => {
      const site = { ...session.site, examples: { ...session.site.examples, [screen]: path } };
      await window.api.updateSite(site);
      session.site = site;
      card.render();
      recorder.render();
    }),
    replay: replayPath,
    replayYours: () => {
      const i = selected!;
      // it can have been recorded just now
      void replays.run(async () => {
        if (await session.flush()) await window.api.replay.runCorrected(graph.fingerprint, i);
      });
    },
    editNames: () => void recorder.editNames(),
    recordAgain: () => recorder.record(),
    deletePath: () => void deletePath(selected!),
  });

  const deletePath = async (i: number): Promise<void> => {
    const uncover = area.cover();
    const agreed = await confirmDialog('Delete your path?', 'The path you recorded for this transition is deleted. '
      + 'The path of the diagram and your answers stay.', 'Delete');
    uncover();
    // it may be open under Edit names
    if (agreed && await recorder.leave()) {
      void session.setTransition(i, { correctedPath: [], pathReached: undefined, pathByHand: undefined });
    }
  };

  const count = h('span', { className: 'count' });
  const bar = h('progress', { 'aria-label': 'Answered transitions' });
  const notices = h('div', { className: 'notices' });
  const unsaved = h('p', { className: 'unsaved', role: 'alert' });
  let suggestionsShown = false;

  const markDone = () => attempt(async () => {
    if (!await session.flush()) return;
    await window.api.updateGraph(graph.fingerprint, { status: 'done' });
    graph.status = 'done';
    renderHead();
  });

  const suggestionNotice = (): HTMLElement | false => {
    const open = session.suggestions();
    if (!open.length) return false;
    const names = [...new Set(open.map(([, { from }]) => from))];
    return h('details', { className: 'suggestions', open: suggestionsShown,
      ontoggle: (event: Event) => { suggestionsShown = (event.target as HTMLDetailsElement).open; } },
      h('summary', {}, h('span', {}, `${plural(open.length, 'suggested screen answer')} from ${names.join(', ')}`),
        button('Confirm all', () => void session.confirm(open.map(([screen]) => screen)))),
      h('ul', {}, ...open.map(([screen, { answer, from }]) =>
        h('li', {}, h('strong', {}, screen), ` ${screenAnswerText(answer)}`, names.length > 1 && h('em', {}, ` from ${from}`)))));
  };

  const doneNotice = (): HTMLElement | false => {
    const { done, total } = progress(graph);
    if (graph.status === 'done') {
      return h('p', {}, h('span', {}, done < total ? `This graph is marked done, but ${plural(total - done, 'transition')} `
        + `${total - done === 1 ? 'has' : 'have'} no full answer.` : 'This graph is done.'),
      button('Next graph', () => void goNext()));
    }
    if (done < total) return false;
    const noUnit = Object.entries(graph.screens).filter(([, a]) => a.exists === 'yes' && !a.granularity).map(([s]) => s);
    return h('p', {},
      h('span', {}, 'All transitions are answered.',
        noUnit.length > 0 && ` "Right unit?" is still open for ${plural(noUnit.length, 'screen')}.`),
      noUnit.length > 0 && button('Show', () => select(
        graph.transitions.findIndex((t) => t.origin === noUnit[0] || t.destination === noUnit[0]))),
      button('Mark done', () => void markDone(), { className: 'primary' }));
  };

  const renderHead = (): void => {
    const { done, total } = progress(graph);
    count.textContent = `${done}/${total}`;
    bar.max = total;
    bar.value = done;
    nextButton.disabled = nextUnanswered(graph, selected) === null;
    notices.replaceChildren(...[doneNotice(), suggestionNotice()].filter((n) => n !== false));
  };

  const nextButton = button('Next unanswered', next, { title: 'Ctrl+Enter', className: 'primary' });

  let help: HTMLElement | null = null;
  const closeHelp = (): void => {
    help?.remove();
    help = null;
    work.hidden = false;
    helpButton.focus();
  };
  const helpButton = button('Help', () => {
    help = helpPanel(closeHelp);
    work.hidden = true;
    left.append(help);
    help.querySelector('h2')!.focus();
  });

  const work = h('div', { className: 'work' },
    h('header', {},
      button('←', () => void goHome(), { 'aria-label': 'My graphs', title: 'Back to My graphs' }),
      h('h1', { tabIndex: -1, title: graph.name }, graph.name),
      bar, count,
      button('Next graph', () => void goNext(), { title: 'Ctrl+Shift+Enter' }),
      helpButton),
    notices, unsaved,
    drawing.element, list.element, card.element,
    h('div', { className: 'next' }, nextButton));
  const left = h('div', { className: 'left' }, work);

  // ---- right column ----
  const area = siteArea((rect) => void browser.setBounds(rect),
    { retry: openUrl, showPageBefore: () => void attempt(() => browser.showPageBefore()) });
  const recorder = recordBar(session, area.cover, { starting: () => replays.close(), stateSaved: () => states.render() });
  const replays = replayPanel(recorder.leave, (on) => { recorder.element.hidden = on; });
  const states = startStates(session, {
    run: (name) => void replays.run(() => window.api.replay.runStartState(session.site.id, name)),
    record: () => recorder.recordState(),
    remove: (name) => void removeState(name),
  });
  const removeState = async (name: string): Promise<void> => {
    const uncover = area.cover();
    const agreed = await confirmDialog(`Delete "${name}"?`, 'Your paths and answers stay.', 'Delete');
    uncover();
    if (!agreed) return;
    await attempt(async () => {
      session.site = await window.api.startStates.remove(session.site.id, name);
      states.render();
    });
  };
  const reset = async (): Promise<void> => {
    const uncover = area.cover();
    const agreed = await confirmDialog(`Reset ${session.site.name}?`, 'This logs you out of the website and deletes its '
      + 'cookies and stored data, such as a cart. Your answers stay.', 'Reset');
    uncover();
    if (!agreed) return;
    await attempt(async () => {
      await browser.resetSite(session.site.id);
      openHome();
    });
  };
  const step = (run: () => Promise<void>) => () => void attempt(run);
  const useAddress = (baseUrl: string): void => void attempt(async () => {
    const site = { ...session.site, baseUrl };
    await window.api.updateSite(site);
    session.site = site;
    card.render();
    recorder.render();
  });
  const siteBar = browserBar(() => session.site, { open: openUrl, logIn: openHome, reset: () => void reset(),
    back: step(browser.back), forward: step(browser.forward), reload: step(browser.reload), useAddress }, states.toggle);
  const onState = (state: BrowserState): void => {
    siteBar.show(state);
    area.show(state);
    card.pageChanged(state);
  };

  // ---- keyboard ----
  const run = (id: ShortcutId): void => {
    if (help || document.querySelector('dialog[open]')) return;
    if (id === 'next') return next();
    if (id === 'next-graph') return void goNext();
    if (id === 'add-hover') return recorder.addHover();
    if (selected === null) return;
    if (id === 'replay') return replayPath(0);
    const [question, answer] = id.split('-') as ['source' | 'destination' | 'actions', 'yes' | 'no' | 'unsure'];
    const value = answer === 'unsure' ? 'cannot_verify' : answer;
    if (question === 'actions') card.answerActions(value);
    else card.answerExists(question, value);
  };
  const onKey = (event: KeyboardEvent): void => {
    const id = shortcutOf({ code: event.code, ctrl: event.ctrlKey || event.metaKey, shift: event.shiftKey,
      alt: event.altKey, composing: event.isComposing, repeat: event.repeat });
    if (!id) return;
    event.preventDefault();
    run(id);
  };
  let closeAnyway = false;
  const saveBeforeClosing = (event: BeforeUnloadEvent): void => {
    const calls = session.unsaved();
    const failures = window.api.saveNow(calls);
    if (closeAnyway || (!failures.length && !recorder.unsaved())) return;
    event.preventDefault();
    if (document.querySelector('dialog[open]')) return;
    if (recorder.unsaved()) {
      // closing comes back here for the answers
      void recorder.leave().then((go) => { if (go) window.close(); });
      return;
    }
    const uncover = area.cover();
    void notSavedDialog(failures.map(({ call, reason }) => {
      const [method, , item] = calls[call];
      const t = method === 'answerTransition' ? graph.transitions[item] : null;
      return { what: t ? `${t.origin} → ${t.destination}` : `Screen ${item}`, reason };
    })).then((choice) => {
      uncover();
      closeAnyway = choice === 'close';
      // closing saves once more
      if (choice) window.close();
    });
  };

  show(h('div', { className: 'annotate' }, left, divider(left, area.cover),
    h('div', { className: 'site' }, siteBar.element, states.panel, siteBar.moved, siteBar.login, siteBar.unchecked, area.element, replays.element,
      recorder.element)));
  window.addEventListener('keydown', onKey);
  window.addEventListener('beforeunload', saveBeforeClosing);
  const ended = [browser.onState(onState), browser.onShortcut(run)];
  renderHead();
  void attempt(() => browser.useSite(session.site.id));
  const first = nextUnanswered(graph) ?? (graph.transitions.length ? 0 : null);
  if (first !== null) select(first);

  return () => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('beforeunload', saveBeforeClosing);
    for (const end of ended) end();
    replays.destroy();
    recorder.destroy();
    drawing.destroy();
    area.destroy();
  };
}
