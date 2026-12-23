import type { CardData } from '../../types';

/**
 * **デッキ編集画面のデッキの並び**（2026-12-06 に `DeckEditorScreen.tsx` から純関数へ出した）。
 * 🔑**サムネイルの選択（`deckThumbnailChoices`）も同じ並びを使う**（ユーザー要望＝バグ報告 `f214401b`
 *   「サムネイル設定のカードの並びが追加した順になっている。デッキ内容の並び順に合わせて」）。
 * 並び＝メイン：スペル以外が先・レベルの高い順（同じなら追加した順）／ルリグデッキ：種類順（ルリグ → アシスト → アーツ …）・レベルの高い順。
 * メインはさらに LB有 → LB無 の2つに分けて出す（画面の見出しと同じ）。
 */
const LRIG_TYPE_ORDER = ['ルリグ', 'アシストルリグ', 'アーツ', 'レゾナ', 'キー', 'ピース', 'チームピース', 'リレーピース'];

/** カード番号 → 枚数（最初に出た順）。 */
export function deckSummary(cardNums: readonly string[]): [string, number][] {
  const counts = new Map<string, number>();
  cardNums.forEach(n => counts.set(n, (counts.get(n) ?? 0) + 1));
  return [...counts.entries()];
}

export function sortMainEntries(entries: [string, number][], cardMap: Map<string, CardData>): [string, number][] {
  return [...entries].sort(([aNum], [bNum]) => {
    const a = cardMap.get(aNum);
    const b = cardMap.get(bNum);
    const aIsSpell = a?.Type === 'スペル';
    const bIsSpell = b?.Type === 'スペル';
    if (aIsSpell !== bIsSpell) return aIsSpell ? 1 : -1;
    return Number(b?.Level ?? 0) - Number(a?.Level ?? 0);
  });
}

export function sortLrigEntries(entries: [string, number][], cardMap: Map<string, CardData>): [string, number][] {
  return [...entries].sort(([aNum], [bNum]) => {
    const a = cardMap.get(aNum);
    const b = cardMap.get(bNum);
    const ai = LRIG_TYPE_ORDER.indexOf(a?.Type ?? '');
    const bi = LRIG_TYPE_ORDER.indexOf(b?.Type ?? '');
    const aOrd = ai === -1 ? 999 : ai;
    const bOrd = bi === -1 ? 999 : bi;
    if (aOrd !== bOrd) return aOrd - bOrd;
    return Number(b?.Level ?? 0) - Number(a?.Level ?? 0);
  });
}

/** メインデッキを LB有／LB無 に分けて並べる（画面の2つの見出し）。 */
export function mainDeckSections(mainDeck: readonly string[], cardMap: Map<string, CardData>) {
  const entries = deckSummary(mainDeck);
  return {
    lbYes: sortMainEntries(entries.filter(([num]) => cardMap.get(num)?.LifeBurst === '1'), cardMap),
    lbNo: sortMainEntries(entries.filter(([num]) => cardMap.get(num)?.LifeBurst !== '1'), cardMap),
  };
}

/** 画面に出る順のカード番号（ルリグデッキ → メインの LB有 → LB無・同じ番号は1回）。 */
export function deckDisplayCardNums(deck: { lrigDeck: readonly string[]; mainDeck: readonly string[] }, cardMap: Map<string, CardData>): string[] {
  const { lbYes, lbNo } = mainDeckSections(deck.mainDeck, cardMap);
  return [...sortLrigEntries(deckSummary(deck.lrigDeck), cardMap), ...lbYes, ...lbNo].map(([n]) => n);
}
