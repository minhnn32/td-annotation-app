// Asks before a click that could delete, buy or send something, or end the login.
import { isField, namesOf, visibleText } from './describe';
import { attribute } from './dom';
import type { Target } from './target';

const RISKY = /\b(delete|remove account|buy|purchase|pay|place order|send|log[ -]?out|sign[ -]?out)\b|削除|購入|注文|送信|ログアウト/i;
/** Longer text on something that is not a button or link is a part of the page, not a name. */
const LONGEST_NAME = 40;
/** The main process cancels a click whose question is about something longer. */
const LONGEST_ASKED = 200;

/** The name to ask about; null when the click needs no question. */
export function riskyName({ element, kind, passed, outside }: Target): string | null {
  if (kind === 'plain' || isField(element)) return null;
  const namesIn = (e: Element): string[] => [visibleText(e), ...namesOf(e)];
  const isShort = (name: string): boolean => name.length <= LONGEST_NAME;
  // the text of a whole row is not about the word clicked in it, but what the row is called can be
  const called = outside.flatMap((e) => [attribute(e, 'title'), attribute(e, 'aria-label')]).filter((name) => name !== null);
  const own = [...namesIn(element), ...called].filter((name) => kind === 'control' || isShort(name));
  return [...own, ...passed.flatMap(namesIn).filter(isShort)].find((name) => RISKY.test(name))?.slice(0, LONGEST_ASKED) ?? null;
}
