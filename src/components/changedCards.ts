// 🆕2026-12-23（ユーザー要望）＝**別のカードに変化したカードの見せ方**（《サーバント　ＺＥＲＯ》になる・ほかのカードと同じカードになる／裏返し）。
//  - 盤面・手札・領域一覧・選択画面・拡大表示のどれでも、変わった後のカードの画像を出す。
//  - 「変化」の印は効果で別のカードになったものだけ（裏返しは画像だけ）。
//  - 拡大表示では、変わる前のカードも1枚のページとして見られる。
// 材料は `buildBattleCardMap` が個体に載せる `CardData.changedFrom`。盤面の部品は番号でカードを引くので、個体の表をここで渡す。
import { createContext, useContext } from 'react';
import type { CardData } from '../types';
import { getCardNum } from '../engine/effectExecutor';
import type { AbilityMark } from '../screens/battle/ui/fieldMarks';

/** 場以外のカードに掛かっている効果の印（個体番号 → 印）＝選択画面・支払い画面のカード画像（`CardThumb`）が読む。 */
export const OffFieldMarksContext = createContext<Record<string, AbilityMark> | null>(null);

type CardLookup = Pick<Map<string, CardData>, 'get'>;
export const BoardCardMapContext = createContext<CardLookup | null>(null);

/** 盤面に描くカード＝変わった個体は変わった後のカード、それ以外は番号のカード（絵柄違いを保つ）。 */
export function boardCardOf(map: CardLookup | null, cards: CardData[], num: string | null | undefined): CardData | undefined {
  if (!num) return undefined;
  const now = map?.get(num);
  return now?.changedFrom ? now : cards.find(c => c.CardNum === getCardNum(num));
}

export function useBoardCard(cards: CardData[]): (num: string | null | undefined) => CardData | undefined {
  const map = useContext(BoardCardMapContext);
  return num => boardCardOf(map, cards, num);
}

/** 印字のレベル・リミットを読むカード（期間つきの上書きが載っていない行）。変わった個体は変わった後のカードの印字。 */
export function printedCardOf(map: CardLookup, cards: CardData[], num: string): CardData | undefined {
  const now = map.get(num);
  return cards.find(c => c.CardNum === (now?.changedFrom ? now.CardNum : getCardNum(num)));
}

/** 「変化」の印を出すか。 */
export const isChangedCard = (card: CardData | null | undefined): boolean => card?.changedFrom?.kind === 'change';

export interface CardPage { card: CardData | undefined; id: string; label?: string }

/** 1枚のカードのページ（先頭が下）＝変わったカードは、すぐ下に変わる前のカードを足す。 */
export function pagesOfCard(card: CardData | undefined, id: string, label?: string): CardPage[] {
  if (!card?.changedFrom) return [{ card, id, label }];
  const { card: from, kind } = card.changedFrom;
  const fromLabel = kind === 'change' ? '元のカード' : '裏返す前の面';
  return [
    { card: from, id, label: label ? `${label}（${fromLabel}）` : fromLabel },
    { card, id, label: label ?? (kind === 'change' ? '変化後のカード' : undefined) },
  ];
}

/**
 * 拡大表示の払う向き。一番上からは**左右どちらへ払っても**次（下）のカードへ進み、そのあとは
 * 同じ向き＝さらに下・逆向き＝上へ戻る。上下は下へ払う＝下・上へ払う＝上。
 */
export function swipePage(p: { idx: number; count: number; dx: number; dy: number; forward: 1 | -1 }): { idx: number; forward: 1 | -1 } {
  const { idx, count, dx, dy, forward } = p;
  const deeper = Math.max(0, idx - 1), shallower = Math.min(count - 1, idx + 1);
  if (Math.abs(dx) >= Math.abs(dy)) {
    if (Math.abs(dx) <= 40) return { idx, forward };
    const dir = dx > 0 ? 1 : -1;
    if (idx === count - 1) return { idx: deeper, forward: dir };
    return { idx: dir === forward ? deeper : shallower, forward };
  }
  return { idx: dy > 40 ? deeper : dy < -40 ? shallower : idx, forward };
}
