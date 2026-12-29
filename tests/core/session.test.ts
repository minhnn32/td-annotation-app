import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ScreenAnswer } from '../../src/core/types';
import { Session, type Saver } from '../../src/renderer/annotate/session';
import { graph, site, transition } from './make';

const setup = (over: Parameters<typeof graph>[0] = {}) => {
  const saver = {
    answerScreen: vi.fn<Saver['answerScreen']>(async () => ({ status: 'in_progress', skipReason: '' })),
    answerTransition: vi.fn<Saver['answerTransition']>(async () => ({ status: 'in_progress', skipReason: '' })),
  };
  const changed = vi.fn();
  const failed = vi.fn();
  const session = new Session({ site: site(), graph: graph({ transitions: [transition('/a', '/b')], ...over }),
    suggestions: { '/a': { answer: { exists: 'yes', granularity: 'correct', note: 'seen' }, from: 'other' } } },
  saver, { changed, statusChanged: vi.fn(), failed });
  return { session, saver, changed, failed };
};

describe('Session', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('saves an answer at once and takes over the new status', async () => {
    const { session, saver, changed } = setup({ status: 'skipped', skipReason: 'long' });
    await session.setScreen('/a', { exists: 'yes' });
    expect(saver.answerScreen).toHaveBeenCalledWith('f1', '/a', { exists: 'yes', note: '' });
    expect(session.graph).toMatchObject({ status: 'in_progress', skipReason: '' });
    expect(changed).toHaveBeenCalled();
  });

  it('two quick answers build on each other', async () => {
    const { session, saver } = setup();
    void session.setScreen('/a', { exists: 'yes' });
    await session.setScreen('/a', { granularity: 'too_broad' });
    expect(saver.answerScreen).toHaveBeenLastCalledWith('f1', '/a', { exists: 'yes', granularity: 'too_broad', note: '' });
  });

  it('drops answers to questions that are no longer asked', async () => {
    const { session } = setup();
    await session.setScreen('/a', { exists: 'yes', granularity: 'correct' });
    await session.setScreen('/a', { exists: 'redirect' });
    expect(session.screen('/a')).toEqual({ exists: 'redirect', note: '' });
    await session.setTransition(0, { actions: 'no', reasons: ['bad_label'] });
    await session.setTransition(0, { actions: 'yes' });
    expect(session.transition(0).reasons).toEqual([]);
  });

  it('gives the "right unit" answer back when a screen exists after all', async () => {
    const { session } = setup();
    await session.setScreen('/a', { exists: 'yes', granularity: 'too_broad' });
    await session.setScreen('/a', { exists: undefined });
    await session.setScreen('/a', { exists: 'redirect' });
    expect(session.screen('/a').granularity).toBeUndefined();
    await session.setScreen('/a', { exists: 'yes' });
    expect(session.screen('/a').granularity).toBe('too_broad');
  });

  it('saves a note once, shortly after typing stops', async () => {
    const { session, saver } = setup();
    session.typeTransitionNote(0, 'a');
    await vi.advanceTimersByTimeAsync(300);
    session.typeTransitionNote(0, 'ab');
    await vi.advanceTimersByTimeAsync(300);
    expect(saver.answerTransition).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(300);
    expect(saver.answerTransition).toHaveBeenCalledTimes(1);
    expect(saver.answerTransition.mock.calls[0][2].note).toBe('ab');
  });

  it('flush saves a waiting note now, and unsaved hands it over when the app closes', async () => {
    const { session, saver } = setup();
    session.typeScreenNote('/a', 'x');
    expect(session.unsaved()).toEqual([['answerScreen', 'f1', '/a', { note: 'x' }]]);
    await session.flush();
    expect(saver.answerScreen).toHaveBeenCalledTimes(1);
    expect(session.unsaved()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(saver.answerScreen).toHaveBeenCalledTimes(1);
  });

  it('keeps an answer that could not be saved, says so, and sends it again', async () => {
    const { session, saver, failed } = setup();
    saver.answerScreen.mockRejectedValueOnce(new Error('disk full'));
    await session.setScreen('/a', { exists: 'yes' });
    expect(failed).toHaveBeenLastCalledWith('disk full');
    expect(session.screen('/a').exists).toBe('yes');
    expect(session.unsaved()).toHaveLength(1);
    expect(await session.flush()).toBe(true);
    expect(failed).toHaveBeenLastCalledWith(null);
    expect(session.unsaved()).toEqual([]);
  });

  it('an answer still being saved counts as unsaved', async () => {
    const { session, saver } = setup();
    let finish = (): void => {};
    saver.answerScreen.mockImplementationOnce(() => new Promise((resolve) => {
      finish = () => resolve({ status: 'in_progress', skipReason: '' });
    }));
    const saved = session.setScreen('/a', { exists: 'yes' });
    expect(session.unsaved()).toHaveLength(1);
    finish();
    await saved;
    expect(session.unsaved()).toEqual([]);
  });

  it('a suggestion is only an answer after confirming, and keeps a note typed here', async () => {
    const { session } = setup();
    expect(session.suggestions().map(([screen]) => screen)).toEqual(['/a']);
    expect(session.screen('/a').exists).toBeUndefined();
    session.typeScreenNote('/a', 'mine');
    await session.confirm(['/a']);
    expect(session.screen('/a')).toEqual<ScreenAnswer>({ exists: 'yes', granularity: 'correct', note: 'mine' });
    expect(session.suggestions()).toEqual([]);
  });
});
