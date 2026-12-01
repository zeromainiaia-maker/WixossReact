import type { CardData } from '../types';

/**
 * 🆕2026-12-02（ユーザー要望）＝**拡大表示で絵柄を切り替える**ための絵柄の一覧。
 *
 * 絵柄違いは `_Variants.csv` に本体と同じ名前で入っている＝名前で引く。
 * ⚠**ほかの本体は混ぜない**＝パックとトークンには同じ名前の別カードがある（取り込みでも名前を突き合わせない）。
 *   本体1枚＋その名前の絵柄違いだけを返す。
 */
export function buildArtVariantIndex(variantCards: CardData[]): Map<string, CardData[]> {
  const index = new Map<string, CardData[]>();
  for (const v of variantCards) {
    const list = index.get(v.CardName);
    if (list) list.push(v);
    else index.set(v.CardName, [v]);
  }
  return index;
}

/** 選べる絵柄＝先頭が本体、続いて絵柄違い（CSV の並び・番号の重複なし）。絵柄違いが無ければ本体1枚だけ。 */
export function artChoicesOf(card: CardData, index: Map<string, CardData[]>): CardData[] {
  const seen = new Set([card.CardNum]);
  const out = [card];
  for (const v of index.get(card.CardName) ?? []) {
    if (seen.has(v.CardNum)) continue;
    seen.add(v.CardNum);
    out.push(v);
  }
  return out;
}
