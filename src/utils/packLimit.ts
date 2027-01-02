import type { CardData, Deck } from '../types';
import packLimits from '../data/packLimits.json';

// 🆕2026-12-31（ユーザー要望）＝**パック上限**＝デッキに使えるカードを、登場順で「WX05まで」のように区切る。
// - デッキごとに持つ（`Deck.packLimit`・DB は `decks.pack_limit`）。未設定＝制限なし。フォーマットとは別＝両方を満たすカードだけ使える。
// - 🔑区切りとカードの順番の正本は `docs/lists/pack_limit_order.txt`（ユーザーが手で書く）→ `node scripts/cards/genPackLimits.mjs` で JSON にする。
//   行の位置＝そのカードが最初に登場した時期なので、**再録・絵柄違いは見ない**（本体の番号だけで判定する）。
// - 🆕2027-01-02（ユーザー要望）＝**レベル0のルリグには適用しない**（どの制限でも使える）。
// - ⚠最後の区切りより後ろのカードと表に無い番号は、どの制限でも使えない。

/** 選べる制限（古い順・`WX05まで` の形＝画面にそのまま出す）。 */
export const PACK_LIMITS: readonly string[] = packLimits.limits.map(l => l.label);

const RANK_OF_LIMIT = new Map(PACK_LIMITS.map((l, i) => [l, i]));
const RANK_OF_CARD = new Map(packLimits.limits.flatMap((l, i) => l.cards.map(n => [n, i] as const)));

/** DB の文字列 → 制限。知らない値・null は未設定（勝手に制限を掛けない）。 */
export const normalizePackLimit = (v: unknown): string | undefined => PACK_LIMITS.find(l => l === v);

/** このカードをこの制限のデッキに入れられるか（制限なし・レベル0のルリグは常に入れられる）。 */
export function cardWithinPackLimit(card: Pick<CardData, 'CardNum' | 'Type' | 'Level'>, packLimit: string | undefined): boolean {
  if (!packLimit) return true;
  // `isStartingLrig`（deckLrigSetup.ts）と同じ条件＝import すると循環するのでここに書く（一致は golden が検査）
  if (card.Type === 'ルリグ' && card.Level === '0') return true;
  const limit = RANK_OF_LIMIT.get(packLimit);
  if (limit === undefined) return true;
  const rank = RANK_OF_CARD.get(card.CardNum);
  return rank !== undefined && rank <= limit;
}

/**
 * 対戦の部屋が指定したパック上限で使えるデッキか（指定なしなら全部）。
 * 🔑デッキの設定ではなく**中身**で決める＝設定していないデッキも、全部のカードが範囲内なら使える。
 */
export const deckFitsPackLimit = (deck: Pick<Deck, 'mainDeck' | 'lrigDeck'>, packLimit: string | undefined, cardMap: Map<string, CardData>): boolean =>
  outOfPackLimitCardNums({ mainDeck: deck.mainDeck, lrigDeck: deck.lrigDeck, packLimit }, cardMap).length === 0;

/** デッキに入っている、制限より後に登場したカード番号（重複はそのまま）。 */
export function outOfPackLimitCardNums(deck: Pick<Deck, 'packLimit' | 'mainDeck' | 'lrigDeck'>, cardMap: Map<string, CardData>): string[] {
  if (!deck.packLimit) return [];
  return [...deck.lrigDeck, ...deck.mainDeck].filter(num => {
    const card = cardMap.get(num);
    return !!card && !cardWithinPackLimit(card, deck.packLimit);
  });
}
