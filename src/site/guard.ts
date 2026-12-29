// Asks before a click that could delete, buy or send something, or end the login.
import { isField, type Description } from './describe';

const RISKY = /\b(delete|remove account|buy|purchase|pay|place order|send|log[ -]?out|sign[ -]?out)\b|削除|購入|注文|送信|ログアウト/i;
/** Longer text on something that is not a button or link is a part of the page, not a name. */
const LONGEST_NAME = 40;

/** The name to ask about; null when the click needs no question. */
export function riskyName(e: Element, { name, visibleText }: Description, interactive: boolean): string | null {
  if (isField(e)) return null;
  return [visibleText, name].find((text) => RISKY.test(text) && (interactive || text.length <= LONGEST_NAME)) ?? null;
}
