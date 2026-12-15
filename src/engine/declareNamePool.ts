import type { CardData } from '../types';
import { cardOf } from './execUtils';

/**
 * カード名の宣言の候補（名前と、画像に使うカード番号）を、カードの並びから名前ごとに1件ずつ作る（2026-12-15）。
 * 同名のカードは最初に見つかった1枚の番号を使う。番号は `#` の付かない素のカード番号。
 */
export function declareNamePoolOf(
  cardMap: Map<string, CardData>,
  cardIds: readonly string[],
  keep: (card: CardData | undefined) => boolean,
): { name: string; cardNum: string }[] {
  const byName = new Map<string, string>();
  for (const id of cardIds) {
    const card = cardOf(cardMap, id);
    if (!card?.CardName || byName.has(card.CardName) || !keep(card)) continue;
    byName.set(card.CardName, card.CardNum);
  }
  return [...byName].map(([name, cardNum]) => ({ name, cardNum }));
}
