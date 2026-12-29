import type { Api } from '../shared/api';

declare global {
  interface Window { api: Api }
}

type Props = Record<string, unknown>;

/** An element with properties (className, value, onclick, ...) and children. Text goes in as text, never HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, props: Props = {}, ...children: (Node | string | false | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.includes('-')) element.setAttribute(key, String(value));
    else (element as unknown as Props)[key] = value;
  }
  element.append(...children.filter((c) => c !== false && c !== null && c !== undefined));
  return element;
}

export const button = (text: string, onclick: () => void, props: Props = {}): HTMLButtonElement =>
  h('button', { type: 'button', onclick, ...props }, text);

export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Shows a new page and puts the keyboard at its start. */
export function show(...nodes: Node[]): void {
  const app = document.getElementById('app')!;
  app.replaceChildren(...nodes);
  (app.querySelector<HTMLElement>('[autofocus]') ?? app.querySelector<HTMLElement>('h1'))?.focus();
}

/** The message of an error, without what Electron puts in front of it. */
export const reasonOf = (e: unknown): string =>
  String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

/** Runs an action; when it fails, says so at the top of the window instead of failing silently. */
export async function attempt(action: () => Promise<void>): Promise<void> {
  document.getElementById('error')?.remove();
  try {
    await action();
  } catch (e) {
    document.getElementById('banner')!.append(
      h('p', { id: 'error', role: 'alert' }, `That did not work: ${reasonOf(e)}. Please try again.`));
  }
}
