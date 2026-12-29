import { describe, expect, it, vi } from 'vitest';
import { Recording, toSiteStep } from '../../src/main/recording';
import type { Reached } from '../../src/core/types';
import type { RecordingState, SiteStep } from '../../src/shared/api';

const HOME = 'http://shop.test/home';
const CART = 'http://shop.test/cart';
const MOVED = 'https://www.shop.test/cart';
const step = (over: Partial<SiteStep> = {}): SiteStep =>
  ({ kind: 'click', role: 'link', name: 'Cart', visibleText: 'Cart', selector: '#cart', url: HOME, field: false, ...over });
const fill = (selector: string, url = HOME) => step({ kind: 'fill', role: 'textbox', selector, url, field: true });
const into = (selector: string) => step({ selector, field: true });

const recording = (moved: () => Reached = () => 'unsure'): { rec: Recording; now: () => RecordingState } => {
  const changed = vi.fn<(state: RecordingState) => void>();
  const rec = new Recording(changed);
  rec.prepare((url) => (url.startsWith(CART) ? 'yes' : url.startsWith(MOVED) ? moved() : 'no'));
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
    rec.prepare(() => 'no');
    rec.add(step());
    rec.arrived(HOME, false);
    expect(changed).toHaveBeenLastCalledWith({ active: true, steps: [], warnings: [], reached: 'no' });
    rec.add(step());
    rec.stop();
    rec.add(step());
    expect(changed.mock.lastCall![0]).toMatchObject({ active: false, steps: [{ label: 'Cart', name: 'Cart' }] });
  });

  it('is reached by a full load or inside the page, and only after a step', () => {
    for (const inPage of [true, false]) {
      const { rec, now } = recording();
      rec.arrived(CART, inPage);
      expect(now().reached).toBe('no');
      rec.arrived(HOME, inPage);
      rec.add(step());
      expect(now().reached).toBe('no');
      rec.arrived(CART, inPage);
      expect(now().reached).toBe('yes');
      rec.arrived(HOME, inPage);
      expect(now().reached).toBe('no');
    }
  });

  it('is reached when the page changed before its step came in', () => {
    const { rec, now } = recording();
    rec.arrived(CART, true);
    rec.add(step());
    expect(now().reached).toBe('yes');
  });

  it('is not reached by typing the address, but stays reached after Reload', () => {
    const { rec, now } = recording();
    rec.add(step());
    rec.byHandTo('address');
    rec.arrived(CART, false);
    expect(now()).toMatchObject({ warnings: ['address'], reached: 'no' });
    rec.arrived(HOME, false);
    rec.add(step());
    rec.arrived(CART, false);
    rec.byHandTo('reload');
    rec.byHandTo('reload');
    rec.arrived(CART, false);
    expect(now()).toMatchObject({ warnings: ['address', 'reload'], reached: 'yes' });
  });

  it('after deleting a step it is not known whether the rest leads there, until another step does', () => {
    const { rec, now } = recording();
    rec.add(step({ selector: '#menu' }));
    rec.add(step());
    rec.arrived(CART, false);
    expect(now().reached).toBe('yes');
    rec.removeStep(now().steps[0].id);
    expect(now()).toMatchObject({ reached: 'unsure', unsure: 'deleted', warnings: ['deleted'] });
    // the page itself, or Reload, proves nothing
    rec.arrived(`${CART}#top`, true);
    rec.byHandTo('reload');
    rec.arrived(CART, false);
    expect(now().reached).toBe('unsure');
    rec.byHandTo('back');
    rec.arrived(HOME, false);
    rec.add(step());
    expect(now().reached).toBe('no');
    rec.arrived(CART, false);
    expect(now()).toMatchObject({ reached: 'yes', warnings: ['deleted', 'reload', 'back'] });
  });

  it('nor is it known after deleting a step on the way, or one that went too far', () => {
    const { rec, now } = recording();
    rec.add(step());
    rec.add(step());
    rec.removeStep(now().steps[0].id);
    expect(now()).toMatchObject({ reached: 'unsure', warnings: ['deleted'] });
    rec.removeStep(12345);
    expect(now().steps).toHaveLength(1);
    rec.removeStep(now().steps[0].id);
    expect(now().reached).toBe('no');
  });

  it('is unsure at the same path of another address, until that address is the one of the website', () => {
    let known: Reached = 'unsure';
    const { rec, now } = recording(() => known);
    rec.add(step());
    rec.arrived(MOVED, false);
    expect(now()).toMatchObject({ reached: 'unsure', unsure: 'address', warnings: [] });
    rec.siteChanged();
    expect(now().reached).toBe('unsure');
    known = 'yes';
    rec.siteChanged();
    expect(now().reached).toBe('yes');
    // but the new address says nothing about steps that were deleted
    rec.add(step());
    rec.removeStep(now().steps[0].id);
    rec.siteChanged();
    expect(now().reached).toBe('unsure');
  });

  it('removes a step, and without steps nothing is reached', () => {
    const { rec, now } = recording();
    rec.add(step());
    rec.arrived(CART, false);
    rec.removeStep(now().steps[0].id);
    expect(now()).toMatchObject({ steps: [], reached: 'no' });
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
