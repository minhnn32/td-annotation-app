// The keyboard shortcuts, used by the page and, while the website has the keyboard, by the main process.
export type ShortcutId = 'source-yes' | 'source-no' | 'source-unsure' | 'destination-yes' | 'destination-no'
  | 'destination-unsure' | 'actions-yes' | 'actions-no' | 'actions-unsure' | 'next' | 'next-graph' | 'add-hover' | 'replay';

/** A key press, however the browser or Electron reports it. */
export interface Key { code: string; ctrl: boolean; shift: boolean; alt: boolean; composing: boolean; repeat: boolean }

export const SHORTCUTS: { id: ShortcutId; keys: string; text: string }[] = [
  { id: 'source-yes', keys: 'Ctrl+1', text: 'Source exists? Yes' },
  { id: 'source-no', keys: 'Ctrl+2', text: 'Source exists? No' },
  { id: 'source-unsure', keys: 'Ctrl+3', text: "Source exists? Can't check" },
  { id: 'destination-yes', keys: 'Ctrl+4', text: 'Destination exists? Yes' },
  { id: 'destination-no', keys: 'Ctrl+5', text: 'Destination exists? No' },
  { id: 'destination-unsure', keys: 'Ctrl+6', text: "Destination exists? Can't check" },
  { id: 'actions-yes', keys: 'Ctrl+7', text: 'Action(s) correct? Yes' },
  { id: 'actions-no', keys: 'Ctrl+8', text: 'Action(s) correct? No' },
  { id: 'actions-unsure', keys: 'Ctrl+9', text: "Action(s) correct? Can't check" },
  { id: 'next', keys: 'Ctrl+Enter', text: 'Next unanswered transition' },
  { id: 'next-graph', keys: 'Ctrl+Shift+Enter', text: 'Next graph' },
  { id: 'replay', keys: 'Ctrl+P', text: 'Replay path 1' },
  { id: 'add-hover', keys: 'Ctrl+H', text: 'While recording: add a hover over the element under the pointer' },
];

export function shortcutOf(key: Key): ShortcutId | null {
  // AltGr arrives as Ctrl+Alt on Windows; Enter while composing confirms Japanese input
  if (!key.ctrl || key.alt || key.composing || key.repeat) return null;
  const name = key.code.replace(/^(Digit|Numpad|Key)/, '');
  const keys = `Ctrl+${key.shift ? 'Shift+' : ''}${name}`;
  return SHORTCUTS.find((s) => s.keys === keys)?.id ?? null;
}
