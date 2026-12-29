import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Replay, toFound, type ReplayPage } from '../../src/main/replay';
import { correctedJob, pathJob, startStateJob, type ReplayJob } from '../../src/main/replayJobs';
import type { BrowserState, Found, ReplayProgress, SiteRequest } from '../../src/shared/api';
import type { Step } from '../../src/core/types';
import { site, transition } from './make';

const step = (label: string, over: Partial<Step> = {}): Step =>
  ({ label, kind: 'click', role: 'button', selector: `#${label}`, name: label, visibleText: label, url: 'http://shop.test/', ...over });
const found = (over: Partial<Found> = {}): Found =>
  ({ state: 'ready', count: 1, x: 5, y: 6, by: '', field: false, form: false, idle: false, ...over });

/** A website on which clicking a label leads to the page given for it. */
class FakePage implements ReplayPage {
  readonly done: string[] = [];
  readonly shown: BrowserState = { url: '', title: '', loading: false, waiting: false, pageBefore: false, loginRedirect: false,
    unchecked: false, canGoBack: false, canGoForward: false, loaded: '' };
  asked: Promise<unknown> | null = null;
  watched = false;
  private label = '';

  constructor(private readonly links: Record<string, string>, private readonly answers: Record<string, Partial<Found>> = {}) {}
  state = (): BrowserState => this.shown;
  open = async (url: string): Promise<void> => { this.shown.url = url; this.done.push(`open ${url}`); };
  async ask(request: SiteRequest): Promise<unknown> {
    if (request.do !== 'find') return null;
    this.label = request.wanted.label;
    return found(this.answers[this.label]);
  }
  private act(what: string): void {
    this.done.push(`${what} ${this.label}`);
    if (this.links[this.label]) this.shown.url = new URL(this.links[this.label], 'http://shop.test').href;
  }
  click = (): void => this.act('click');
  hover = (): void => this.act('hover');
  pressEnter = (): void => this.act('enter');
  question = (): Promise<unknown> | null => this.asked;
  watch = (on: boolean): void => { this.watched = on; };
}

let progress: ReplayProgress[] = [];
const replay = new Replay((p) => progress.push(p));
const last = (): ReplayProgress => progress.at(-1)!;
async function run(job: ReplayJob, page: FakePage): Promise<ReplayProgress> {
  const ended = replay.start(job, page);
  await vi.advanceTimersByTimeAsync(20_000);
  await ended;
  return last();
}
const path = (labels: string[], over = {}) => pathJob(site(), transition('/a', '/b', { paths: [labels], ...over }), 0);

beforeEach(() => { progress = []; vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('Replay', () => {
  it('does the steps and says when the destination is reached', async () => {
    const page = new FakePage({ Go: '/b' });
    expect(await run(path(['Menu', 'Go']), page)).toMatchObject({ outcome: 'done', message: 'Reached the destination', reached: true,
      step: 2, total: 2, state: 'ended' });
    expect(page.done).toEqual(['open http://shop.test/a', 'click Menu', 'click Go']);
    expect(progress.map((p) => p.message)).toContain('Step 1 of 2: "Menu"');
    expect(page.watched).toBe(false);
  });

  it('says where the steps ended instead', async () => {
    expect(await run(path(['Go']), new FakePage({ Go: '/x' }))).toMatchObject({ outcome: 'done', reached: false,
      message: 'All steps were done, but the page is /x, not /b', unsure: false });
  });

  it.each<[Partial<Found>, string, string]>([
    [{ state: 'missing' }, 'not_found', 'Step 2: "Go" not found'],
    [{ state: 'covered', by: 'Cookies?' }, 'stopped', 'Step 2: "Go" is covered by "Cookies?"'],
    [{ state: 'moving' }, 'stopped', 'Step 2: "Go" does not stop moving'],
    [{ state: 'disabled' }, 'stopped', 'Step 2: "Go" cannot be clicked yet'],
    [{ field: true }, 'needs_input', 'Step 2: fill in "Go" yourself'],
  ])('stops at %o', async (answer, outcome, message) => {
    const page = new FakePage({}, { Go: answer });
    const end = await run(path(['Menu', 'Go', 'Never']), page);
    expect(end).toMatchObject({ outcome, reached: false, step: 2 });
    expect(end.message).toContain(message);
    expect(page.done).toEqual(['open http://shop.test/a', 'click Menu']);
  });

  it('uses the first of several and says how many', async () => {
    expect(await run(path(['Go']), new FakePage({ Go: '/b' }, { Go: { count: 3 } }))).toMatchObject({ outcome: 'several', reached: true,
      notes: ['Step 1: 3 elements match "Go"; the first was used.'] });
  });

  it('hovers last for a hover, and leaves forms to the annotator', async () => {
    const page = new FakePage({ Go: '/b' });
    await run(path(['Menu', 'Go'], { relation: 'ホバー' }), page);
    expect(page.done.slice(1)).toEqual(['click Menu', 'hover Go']);
    const form = { relation: '正常系入力' };
    expect(await run(pathJob(site(), transition('/a', '/b', { ...form, paths: [] }), 0), page)).toMatchObject({ outcome: 'needs_input',
      message: 'The diagram gives no steps for this form. Fill it in and send it yourself.' });
    expect((await run(path(['Login'], form), new FakePage({}, { Login: { form: true } }))).message)
      .toBe('Step 1: fill in the form yourself, then click "Login"');
  });

  it('a recorded path ends at a field, a starting state waits there', async () => {
    const steps = [step('User', { kind: 'fill' }), step('Password', { kind: 'fill' }), step('Login'), step('Add', { kind: 'submit' })];
    const page = new FakePage({});
    expect(await run(correctedJob(site(), transition(), steps), page)).toMatchObject({ outcome: 'needs_input', state: 'ended', step: 1 });
    expect(page.done).toHaveLength(1);

    const job = startStateJob(site({ baseUrl: 'http://shop.test/sub', startStates: [{ name: 'Cart', startUrl: '/', steps }] }), 'Cart');
    const other = new FakePage({});
    const ended = replay.start(job, other);
    await vi.advanceTimersByTimeAsync(1000);
    expect(last()).toMatchObject({ state: 'paused', outcome: 'needs_input', message: expect.stringContaining('Fill in "User" and "Password"') });
    // typing is what it waits for
    replay.used();
    replay.resume();
    await vi.advanceTimersByTimeAsync(1000);
    await ended;
    expect(other.done).toEqual(['open http://shop.test/sub/', 'click Login', 'enter Add']);
    expect(last()).toMatchObject({ state: 'ended', outcome: 'done', message: '"Cart" is ready' });
  });

  it('stops at once when the annotator steps in, and does nothing after that', async () => {
    const page = new FakePage({}, { Go: { state: 'missing' } });
    const ended = replay.start(path(['Go']), page);
    await vi.advanceTimersByTimeAsync(300);
    replay.used();
    expect(last()).toMatchObject({ state: 'ended', outcome: 'stopped', message: 'Stopped, because you used the website.' });
    const before = progress.length;
    await vi.advanceTimersByTimeAsync(20_000);
    await ended;
    replay.stop();
    expect(progress).toHaveLength(before);
  });

  it('waits for the answer to the guard, however long, and ends when it is no', async () => {
    const page = new FakePage({ Go: '/b' });
    let answer!: () => void;
    const click = page.click;
    page.click = () => {
      click();
      page.asked = new Promise<void>((resolve) => { answer = () => { page.asked = null; resolve(); }; });
    };
    const ended = replay.start(path(['Go', 'Next']), page);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(last().state).toBe('running');
    expect(page.done).toHaveLength(2);
    replay.refused('Delete');
    answer();
    await ended;
    expect(last().message).toBe('Stopped, because you chose not to click "Delete".');
  });

  it('a slow page does not count as an element that is missing', async () => {
    const page = new FakePage({ Go: '/b' });
    page.shown.waiting = true;
    const ended = replay.start(path(['Go']), page);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(last().state).toBe('running');
    page.shown.waiting = false;
    await vi.advanceTimersByTimeAsync(1000);
    await ended;
    expect(last().reached).toBe(true);
  });

  it('is not reached when the page was there before the first step', async () => {
    const page = new FakePage({ Go: '/b' });
    page.open = async () => { page.shown.url = 'http://shop.test/b'; };
    const end = await run(path(['Menu', 'Go']), page);
    expect(end).toMatchObject({ outcome: 'done', reached: false,
      message: 'The page was already on /b before step 1: check yourself what the steps did' });
    expect(end.notes).toContain('The source /a led to /b instead.');

    expect(end.unsure).toBe(true);
    // the source is an example of the destination too
    const job = pathJob(site(), transition('/item?id=1', '/item?id={id}', { paths: [['Go']] }), 0);
    expect(await run(job, new FakePage({ Go: '/item?id=2' }))).toMatchObject({ reached: false, notes: [],
      message: 'The page was already on /item?id=1 before step 1: check yourself what the steps did' });
  });

  it('says at which step the destination was reached already', async () => {
    expect(await run(path(['Go', 'Menu', 'More']), new FakePage({ Go: '/b' }))).toMatchObject({ outcome: 'done', reached: false, unsure: true,
      message: 'Already reached at step 1 of 3: the later steps may be unneeded' });
    const end = await run(path(['Go', 'Menu']), new FakePage({ Go: '/b' }, { Menu: { state: 'missing' } }));
    expect(end).toMatchObject({ outcome: 'not_found', notes: ['The destination was already reached at step 1.'] });
  });

  it('says that the source led to a login page', async () => {
    const page = new FakePage({}, { Go: { state: 'missing' } });
    page.open = async () => { Object.assign(page.shown, { url: 'http://shop.test/login', loginRedirect: true }); };
    expect((await run(path(['Go']), page)).notes).toEqual(['The source /a led to /login instead. You may have to log in first.']);
  });

  it('waits until the destination has settled', async () => {
    const page = new FakePage({ Go: '/b' });
    const click = page.click;
    page.click = () => { click(); setTimeout(() => { page.shown.url = 'http://shop.test/login'; }, 400); };
    expect(await run(path(['Go']), page)).toMatchObject({ reached: false, message: 'All steps were done, but the page is /login, not /b' });
    const broken = new FakePage({ Go: '/b' });
    broken.click = () => { click.call(broken); Object.assign(broken.shown, { url: 'http://shop.test/b', loaded: 'http://shop.test/b', status: '404 Not found' }); };
    expect(await run(path(['Go']), broken)).toMatchObject({ outcome: 'done', reached: false,
      message: 'The page is /b, but the website answered 404 Not found' });
  });

  it('stops on another website while steps remain', async () => {
    const away = (page: FakePage) => { page.click = () => { page.done.push('click'); page.shown.url = 'https://x.com/shop'; }; return page; };
    const page = away(new FakePage({}));
    expect(await run(path(['Go', 'Menu']), page)).toMatchObject({ outcome: 'stopped', reached: false,
      message: 'Step 1 led to another website (x.com)' });
    expect(page.done.filter((d) => d === 'click')).toHaveLength(1);
    expect(await run(path(['Go']), away(new FakePage({})))).toMatchObject({ outcome: 'done', message: 'Step 1 led to another website (x.com)' });
  });

  describe('a website that answers at another address', () => {
    const WWW = 'https://www.shop.test';
    /** Everything opened or clicked on ends up there. */
    const movedPage = (links: Record<string, string>): FakePage => {
      const page = new FakePage(links);
      const { click } = page;
      const go = (): void => { page.shown.url = page.shown.url.replace('http://shop.test', WWW); };
      page.open = async (url) => { page.shown.url = url; go(); };
      page.click = () => { click(); go(); };
      return page;
    };
    const job = (labels: string[]) => pathJob(site(), transition('/a', '/b', { paths: [labels] }), 0, () => WWW);
    const why = 'This website answers at https://www.shop.test, but its address here is http://shop.test. '
      + 'Press "Use https://www.shop.test" above the website, then replay again.';

    it('is unsure at the right path, never reached or failed', async () => {
      expect(await run(job(['Menu', 'Go']), movedPage({ Go: '/b' }))).toMatchObject({ outcome: 'done', reached: false, unsure: true,
        message: `The page is /b, but at another address. ${why}`, notes: [] });
      const broken = movedPage({ Go: '/b' });
      Object.assign(broken.shown, { status: '404 Not found', loaded: `${WWW}/b` });
      expect(await run(job(['Go']), broken)).toMatchObject({ reached: false, unsure: true, notes: ['The website answered 404 Not found.'] });
    });

    it('still says when the path is another one, or was reached before the last step', async () => {
      expect(await run(job(['Go']), movedPage({ Go: '/x' }))).toMatchObject({ reached: false, unsure: false,
        message: `All steps were done, but the page is ${WWW}/x, not /b` });
      expect(await run(job(['Go', 'Menu']), movedPage({ Go: '/b' }))).toMatchObject({ unsure: true,
        notes: ['The destination was already reached at step 1.'] });
    });

    it('goes on when a step leads from one address to the other, also in a starting state', async () => {
      const page = new FakePage({ Go: '/b' });
      const { click } = page;
      page.click = () => { click(); page.shown.url = page.shown.url.replace('http://shop.test', WWW); };
      expect(await run(job(['Menu', 'Go']), page)).toMatchObject({ unsure: true, step: 2 });
      const states = site({ startStates: [{ name: 'Cart', startUrl: '/', steps: [step('Add'), step('More')] }] });
      const other = new FakePage({});
      other.click = () => { other.shown.url = `${WWW}/in`; };
      expect(await run(startStateJob(states, 'Cart', () => WWW), other)).toMatchObject({ reached: true, message: '"Cart" is ready' });
    });

    it('is reached once the address is changed, also by a path recorded at the old one', async () => {
      const moved = site({ baseUrl: WWW, former: ['http://shop.test'] });
      const steps = [step('Menu', { url: 'http://shop.test/a' }), step('Go', { url: 'http://shop.test/a' })];
      const page = new FakePage({});
      page.click = () => { page.shown.url = `${WWW}/b`; };
      expect(await run(correctedJob(moved, transition(), [steps[1]]), page)).toMatchObject({ reached: true });
    });
  });

  it('goes through another website when a script sends the visitor back', async () => {
    const page = new FakePage({ Go: '/b' });
    const click = page.click;
    page.click = () => {
      click();
      if (page.done.at(-1) !== 'click Sign in') return;
      page.shown.url = 'https://login.test/pass';
      setTimeout(() => { page.shown.url = 'http://shop.test/in'; }, 300);
    };
    expect(await run(path(['Sign in', 'Go']), page)).toMatchObject({ reached: true, message: 'Reached the destination' });
  });

  it('goes on with steps that were recorded on another website, in a path and in a starting state', async () => {
    const there = 'https://login.test/form';
    const links = { 'Sign in': there, Allow: '/b' };
    const steps = [step('Sign in'), step('Allow', { url: there })];
    expect(await run(correctedJob(site(), transition(), steps), new FakePage(links))).toMatchObject({ reached: true });

    const state = [step('Sign in'), step('User', { kind: 'fill', url: there }), step('Allow', { url: there }), step('Add')];
    const page = new FakePage(links);
    const ended = replay.start(startStateJob(site({ startStates: [{ name: 'In', startUrl: '/', steps: state }] }), 'In'), page);
    await vi.advanceTimersByTimeAsync(5000);
    expect(last()).toMatchObject({ state: 'paused' });
    replay.resume();
    await vi.advanceTimersByTimeAsync(20_000);
    await ended;
    expect(last()).toMatchObject({ reached: true, message: '"In" is ready' });

    // but not when it was recorded elsewhere
    const lost = [step('Sign in'), step('Allow', { url: 'https://other.test/' })];
    expect(await run(correctedJob(site(), transition(), lost), new FakePage(links)))
      .toMatchObject({ outcome: 'stopped', message: 'Step 1 led to another website (login.test)' });
  });

  it('an error status counts only for a destination that was loaded itself', async () => {
    const page = new FakePage({ Go: '/b' });
    page.open = async (url) => { Object.assign(page.shown, { url, loaded: url, status: '404 Not found' }); };
    expect(await run(path(['Go']), page)).toMatchObject({ reached: true, message: 'Reached the destination' });
    // the first page is an example of the destination too
    const job = pathJob(site(), transition('/item?id=1', '/item?id={id}', { paths: [['Go']] }), 0);
    const items = new FakePage({ Go: '/item?id=2' });
    items.open = page.open.bind(page);
    items.state = () => ({ ...page.shown, url: items.shown.url || page.shown.url });
    expect(await run(job, items)).toMatchObject({ unsure: true, message: expect.stringContaining('was already on /item?id=1') });
  });

  it('gives a page time to react to a click, and says when it did not', async () => {
    const page = new FakePage({ Go: '/b' }, { Go: { idle: true } });
    const ended = replay.start(path(['Next', 'Go']), page);
    await vi.advanceTimersByTimeAsync(4000);
    expect(page.done).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(10_000);
    await ended;
    expect(last()).toMatchObject({ outcome: 'done', reached: true, notes: ['Step 1: the app saw no change after the click.'] });
  });

  it.each(['2', 'Remove (2)', 'Cart, empty'])('says that %s may depend on the state of the website', async (label) => {
    const end = await run(path([label]), new FakePage({}, { [label]: { state: 'missing' } }));
    expect(end.message).toBe(`Step 1: "${label}" not found. This label may depend on the site's state, for example what is in the cart.`);
  });

  it('waits as long as the website itself shows a message', async () => {
    const page = new FakePage({ Go: '/b' });
    let answer!: () => void;
    const closed = new Promise<void>((resolve) => { answer = resolve; });
    const ask = page.ask.bind(page);
    page.ask = async (request) => { if (page.done.length > 1) await closed; return ask(request); };
    const ended = replay.start(path(['Menu', 'Go']), page);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(last()).toMatchObject({ state: 'running', message: expect.stringContaining('If it shows a message, answer it') });
    answer();
    await vi.advanceTimersByTimeAsync(5000);
    await ended;
    expect(last().reached).toBe(true);
  });

  it('says why a page did not open', async () => {
    const page = new FakePage({});
    page.shown.error = 'The website is not answering.';
    expect(await run(path(['Go']), page)).toMatchObject({ outcome: 'stopped', message: 'The page did not open. The website is not answering.' });
  });
});

it('refuses jobs that make no sense', () => {
  expect(() => pathJob(site(), transition(), 1)).toThrow('not in this transition');
  expect(() => pathJob(site(), transition('/{id}'), 0)).toThrow('no example page');
  expect(() => correctedJob(site(), transition(), [])).toThrow('no recorded path');
  expect(() => startStateJob(site(), 'x')).toThrow('not known');
});

it('does not trust what the website answers', () => {
  expect(toFound(found())).toEqual(found());
  for (const bad of [null, 1, {}, found({ x: NaN }), { ...found(), state: 'x' }, { ...found(), by: 1 }]) expect(toFound(bad)).toBeNull();
});
