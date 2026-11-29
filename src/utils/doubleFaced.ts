import type { CardData } from '../types';

/**
 * 🆕2026-11-30（ユーザー要望）＝**両面カード**の表と裏をつなぐ純関数（golden から直接呼ぶ）。
 *
 * 番号の規約＝末尾 `A` が表・`B` が裏。実データの両面カードは2種類ある：
 *   ①**裏が `_TK.csv`**（6枚）＝`WXDi-P16-001A` NEXT　GATE → `WXDi-P16-001B` 扉の俯瞰者　ウトゥルス ほか。
 *     裏は**効果で裏返して初めて使う面**＝カード一覧には出すがデッキには入れない（`BACK_FACE`）。
 *   ②**表も裏もパック**（レゾナ4組＝`WX13-005`／`WX13-006`／`WX14-006`／`PR-470`）＝前から一覧に出ていて、
 *     裏もデッキに入れられる（`deckBuildLimits.ts` の `SPECIAL_EXTRA_CARD_NUMS`）。⚠ここを追加不可にしない。
 * 🔴**番号の末尾だけで組にしない**＝`SPK16-13A`（ゼノ・マルチプル・`_Variants.csv`）と `SPK16-13B`（決勝馬焼）は
 *   別のカード。⇒ **表がパック、裏がパックか `_TK.csv`** の組だけを両面とする。
 * 🔴**クラフト・トークンの A/B は両面カードとして扱わない**（`WX25-CP1-TK1A`／`TK1B` は別々のトークン）。
 */

/** 番号の末尾 A ⇔ B を入れ替える。両面の規約に合わない番号なら null。 */
export function flipSideNum(cardNum: string): string | null {
  const m = cardNum.match(/^(.*\d)([AB])$/);
  if (!m) return null;
  return m[1] + (m[2] === 'A' ? 'B' : 'A');
}

const isCraftOrToken = (c: CardData) =>
  /-TK/.test(c.CardNum) || (c.Type ?? '').includes('クラフト') || (c.Type ?? '').includes('トークン');

export interface DoubleFacedIndex {
  /** 面の番号 → もう片方の面の番号（表→裏・裏→表の両向き）。 */
  otherFace: Map<string, string>;
  /** 裏が `_TK.csv` にある裏面の番号（＝デッキに入れられない面）。 */
  tokenBackNums: Set<string>;
}

/** パックとトークンの CSV から両面カードの組を作る（`_Variants.csv` は見ない）。 */
export function buildDoubleFacedIndex(packCards: readonly CardData[], tokenCards: readonly CardData[]): DoubleFacedIndex {
  const packByNum = new Map(packCards.map(c => [c.CardNum, c]));
  const otherFace = new Map<string, string>();
  const tokenBackNums = new Set<string>();
  const link = (front: CardData, back: CardData) => {
    if (isCraftOrToken(front) || isCraftOrToken(back)) return false;
    otherFace.set(front.CardNum, back.CardNum);
    otherFace.set(back.CardNum, front.CardNum);
    return true;
  };
  for (const c of packCards) {
    if (!/\dB$/.test(c.CardNum)) continue;
    const front = packByNum.get(flipSideNum(c.CardNum)!);
    if (front) link(front, c);
  }
  for (const t of tokenCards) {
    if (!/\dB$/.test(t.CardNum) || packByNum.has(t.CardNum)) continue;
    const front = packByNum.get(flipSideNum(t.CardNum)!);
    if (front && link(front, t)) tokenBackNums.add(t.CardNum);
  }
  return { otherFace, tokenBackNums };
}

/**
 * カード一覧（パックのカード）に、`_TK.csv` にある裏面を**表のすぐ後ろ**へ差し込んだ並びを返す。
 * パックの並び順は変えない（CSV の順番を維持する規約）。
 */
export function withTokenBackFaces(
  packCards: readonly CardData[], tokenCards: readonly CardData[], index: DoubleFacedIndex,
): CardData[] {
  if (index.tokenBackNums.size === 0) return [...packCards];
  const backByFront = new Map<string, CardData>();
  for (const t of tokenCards) {
    if (index.tokenBackNums.has(t.CardNum)) backByFront.set(index.otherFace.get(t.CardNum)!, t);
  }
  const out: CardData[] = [];
  for (const c of packCards) {
    out.push(c);
    const back = backByFront.get(c.CardNum);
    if (back) out.push(back);
  }
  return out;
}
