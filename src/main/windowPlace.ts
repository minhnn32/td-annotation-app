// Where the window opens: maximised the first time, later where it was when it was closed.
import type { BrowserWindow, Rectangle } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';

/** `bounds` is null for a window without a place of its own yet. */
export interface Place { bounds: Rectangle | null; maximised: boolean }

/** So much of the title bar must be on a screen, for the window to be seen and moved. */
const TITLE = { width: 100, height: 30 };
/** Windows puts the invisible frame of a window at the edge a few pixels outside the screen. */
const FRAME = 10;

/** `text` is what was saved, if anything; `screens` are the parts of all screens that windows can use. */
export function placeOf(text: string | null, screens: Rectangle[]): Place {
  const first: Place = { bounds: null, maximised: true };
  let saved: unknown;
  try {
    saved = JSON.parse(text ?? '');
  } catch {
    return first;
  }
  if (typeof saved !== 'object' || saved === null) return first;
  const { x, y, width, height, maximised } = saved as Rectangle & { maximised: unknown };
  if (![x, y, width, height].every(Number.isInteger) || width < TITLE.width || height < TITLE.height) return first;
  const screen = screens.find((s) => y >= s.y - FRAME && y + TITLE.height <= s.y + s.height
    && Math.min(x + width, s.x + s.width) - Math.max(x, s.x) >= TITLE.width);
  if (!screen) return first;
  return { bounds: { x, y, width: Math.min(width, screen.width), height: Math.min(height, screen.height) },
    maximised: maximised === true };
}

/** Shows the window at its place, and saves the place when it closes. */
export function keepPlace(win: BrowserWindow, path: string, screens: Rectangle[]): void {
  let text: string | null = null;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    // the first start, or the file cannot be read: it only holds the place
  }
  const { bounds, maximised } = placeOf(text, screens);
  if (bounds) win.setBounds(bounds);
  // this shows the window too
  if (maximised) win.maximize();
  win.show();
  win.on('close', () => {
    // on Linux the "normal" bounds of a window that is neither can be out of date
    const now = win.isMaximized() || win.isMinimized() ? win.getNormalBounds() : win.getBounds();
    try {
      writeFileSync(path, JSON.stringify({ ...now, maximised: win.isMaximized() }));
    } catch {
      // not worth stopping anyone from closing the app
    }
  });
}
