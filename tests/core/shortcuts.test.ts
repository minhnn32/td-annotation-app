import { describe, expect, it } from 'vitest';
import { SHORTCUTS, shortcutOf, type Key } from '../../src/shared/shortcuts';

const key = (code: string, over: Partial<Key> = {}): Key =>
  ({ code, ctrl: true, shift: false, alt: false, composing: false, repeat: false, ...over });

describe('shortcutOf', () => {
  it('knows the digits, also on the number pad, and Enter', () => {
    expect(['Digit1', 'Digit2', 'Numpad3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Enter', 'NumpadEnter']
      .map((code) => shortcutOf(key(code)))).toEqual(['source-yes', 'source-no', 'source-unsure', 'destination-yes',
      'destination-no', 'destination-unsure', 'actions-yes', 'actions-no', 'actions-unsure', 'next', 'next']);
    expect(shortcutOf(key('Enter', { shift: true }))).toBe('next-graph');
    expect(shortcutOf(key('KeyH'))).toBe('add-hover');
    expect(shortcutOf(key('KeyP'))).toBe('replay');
  });

  it('leaves other keys alone', () => {
    expect(shortcutOf(key('Digit1', { ctrl: false }))).toBeNull();
    // AltGr is Ctrl+Alt on Windows
    expect(shortcutOf(key('Digit2', { alt: true }))).toBeNull();
    expect(shortcutOf(key('Digit2', { shift: true }))).toBeNull();
    expect(shortcutOf(key('Digit0'))).toBeNull();
  });

  it('ignores a held key and the Enter that confirms Japanese input', () => {
    expect(shortcutOf(key('Enter', { repeat: true }))).toBeNull();
    expect(shortcutOf(key('Enter', { composing: true }))).toBeNull();
  });

  it('every shortcut has a text for Help', () => {
    expect(SHORTCUTS.every((s) => s.keys && s.text)).toBe(true);
  });
});
