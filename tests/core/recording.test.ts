import { describe, expect, it, vi } from 'vitest';
import { Recording, toSiteStep } from '../../src/main/recording';
import type { RecordingState, SiteStep } from '../../src/shared/api';

const HOME = 'http://shop.test/home';
const CART = 'http://shop.test/cart';
const step = (over: Partial<SiteStep> = {}): SiteStep =>
  ({ kind: 'click', role: 'link', name: 'Cart', visibleText: 'Cart', selector: '#cart', url: HOME, field: false, ...over });
const fill = (selector: string, url = HOME) => step({ kind: 'fill', role: 'textbox', selector, url, field: true });
const into = (selector: string) => step({ selector, field: true });

const recording = (): { rec: Recording; now: () => RecordingState } => {
  const changed = vi.fn<(state: RecordingState) => void>();
  const rec = new Recording(changed);
  rec.prepare((url) => url.startsWith(CART));
  rec.arrived(HOME, false);
  return { rec, now: () => changed.mock.lastCall![0] };
};
const selectors = (state: RecordingState) => state.steps.map((s) => `${s.kind} ${s.selector}`);

describe('toSiteStep', () => {
  it('takes only what it knows', () => {
    expect(toSiteStep({ ...step(), value: 'secret' })).toEqual(step());
  });

  it.each([
    [null], ['x'], [[]], [{}], [step({ kind: 'eval' as never })], [step({ url: 'file:///etc/passwd' })],
    [step({ url: 'javascript:alert(1)' })], [{ ...step(), name: 5 }], [{ ...step(), role: undefined }],
    [step({ visibleText: 'x'.repeat(201) })], [step({ selector: '' })], [{ ...step(), field: 'yes' }], [step({ selector: 'x'.repeat(1001) })],
    [step({ url: `http://a/${'x'.repeat(4001)}` })],
  ])('refuses %j', (data) => {
    expect(toSiteStep(data)).toBeNull();
  });
});

describe('Recording', () => {
  it('starts when the source page arrives and takes no steps before or after', () => {
    const changed = vi.fn();
    const rec = new Recording(changed);
    rec.add(step());
    rec.prepare(() => false);
    rec.add(step());
    rec.arrived(HOME, false);
    expect(changed).toHaveBeenLastCalledWith({ active: true, steps: [], warnings: [], reached: false });
    rec.add(step());
    rec.stop();
    rec.add(step());
    expect(changed.mock.lastCall![0]).toMatchObject({ active: false, steps: [{ label: 'Cart', name: 'Cart' }] });
  });

  it('is reached by a full load or inside the page, and only after a step', () => {
    for (const inPage of [true, false]) {
      const { rec, now } = recording();
      rec.arrived(CART, inPage);
      expect(now().reached).toBe(false);
      rec.arrived(HOME, inPage);
      rec.add(step());
      expect(now().reached).toBe(false);
      rec.arrived(CART, inPage);
      expect(now().reached).toBe(true);
      rec.arrived(HOME, inPage);
      expect(now().reached).toBe(false);
    }
  });

  it('is reached when the page changed before its step came in', () => {
    const { rec, now } = recording();
    rec.arrived(CART, true);
    rec.add(step());
    expect(now().reached).toBe(true);
  });

  it('is not reached by typing the address, but stays reached after Reload', () => {
    const { rec, now } = recording();
    rec.add(step());
    rec.byHandTo('address');
    rec.arrived(CART, false);
    expect(now()).toMatchObject({ warnings: ['address'], reached: false });
    rec.arrived(HOME, false);
    rec.add(step());
    rec.arrived(CART, false);
    rec.byHandTo('reload');
    rec.byHandTo('reload');
    rec.arrived(CART, false);
    expect(now()).toMatchObject({ warnings: ['address', 'reload'], reached: true });
  });

  it('removes a step, and without steps nothing is reached', () => {
    const { rec, now } = recording();
    rec.add(step());
    rec.arrived(CART, false);
    rec.removeStep(now().steps[0].id);
    expect(now()).toMatchObject({ steps: [], reached: false });
  });

  it('keeps one fill for each field, in place of the click into it', () => {
    const { rec, now } = recording();
    rec.add(into('#user'));
    rec.add(into('#user'));
    rec.add(fill('#user'));
    rec.add(fill('#password'));
    rec.add(into('#user'));
    rec.add(fill('#user'));
    rec.add(step({ selector: '#login' }));
    expect(selectors(now())).toEqual(['fill #user', 'fill #password', 'click #login']);
    // the same form again after a wrong password
    rec.arrived(HOME, false);
    rec.add(fill('#user'));
    expect(now().steps).toHaveLength(4);
  });

  it('the same selector is another field after a click, a submit or a change of page, but not while searching', () => {
    const { rec, now } = recording();
    rec.add(fill('#f'));
    rec.arrived(`${HOME}?q=a`, true);
    rec.add(fill('#f', `${HOME}?q=a`));
    expect(selectors(now())).toEqual(['fill #f']);
    rec.add(step({ selector: '#next' }));
    rec.add(fill('#f'));
    rec.add(step({ kind: 'submit', selector: '#f', field: true }));
    rec.add(fill('#f'));
    rec.arrived('http://shop.test/home/2', true);
    rec.add(fill('#f'));
    rec.arrived('http://shop.test/home/2#/three', true);
    rec.add(fill('#f'));
    expect(selectors(now())).toEqual(['fill #f', 'click #next', 'fill #f', 'submit #f', 'fill #f', 'fill #f', 'fill #f']);
  });

  it('says when a step is lost or there is no more room', () => {
    const { rec, now } = recording();
    rec.warn('lost');
    for (let i = 0; i < 201; i++) rec.add(step());
    expect(now().steps).toHaveLength(200);
    expect(now().warnings).toEqual(['lost', 'full']);
  });

  it('a field whose step was removed can be filled in again', () => {
    const { rec, now } = recording();
    rec.add(fill('#user'));
    rec.removeStep(now().steps[0].id);
    rec.add(fill('#user'));
    expect(selectors(now())).toEqual(['fill #user']);
  });

  it('leaves typed text out of the addresses of later steps', () => {
    const { rec, now } = recording();
    const base = 'http://shop.test/search?lang=en';
    rec.add(step({ url: 'http://shop.test/item?id=2' }));
    rec.add(fill('#q', base));
    rec.add(step({ url: `${base}&q=my+words&page=1` }));
    rec.add(step({ url: 'http://shop.test/app#/find?q=my%20words' }));
    rec.add(step({ url: 'http://shop.test/find?words' }));
    rec.add(step({ url: 'http://shop.test/find#q=words' }));
    rec.add(step({ url: 'http://shop.test/find#top' }));
    expect(now().steps.map((s) => s.url)).toEqual(['http://shop.test/item?id=2', base, `${base}&q=&page=`,
      'http://shop.test/app#/find?q=', 'http://shop.test/find?', 'http://shop.test/find#q=', 'http://shop.test/find#top']);
  });
});
