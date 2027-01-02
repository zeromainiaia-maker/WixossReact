import type { CardData } from '../types';
import artRepresentatives from '../data/artRepresentatives.json';
import { cardImageFileName } from './cardImageUrl';
import erratumArtCards from '../data/erratumArtCards.json';

/** 🆕2026-12-16（ユーザー決定）＝使えない絵柄（エラッタ前の印刷）。保存済みのデッキが選んでいても本体の絵柄で出す。 */
const UNUSABLE_ART_NUMS = new Set(erratumArtCards.map(c => c.num));

/**
 * 🆕2026-12-02（ユーザー要望）＝**拡大表示で絵柄を切り替える**ための絵柄の一覧。
 *
 * 絵柄違いは `_Variants.csv` に本体と同じ名前で入っている＝名前で引く。
 * ⚠**ほかの本体は混ぜない**＝パックとトークンには同じ名前の別カードがある（取り込みでも名前を突き合わせない）。
 *   本体1枚＋その名前の絵柄違いだけを返す。
 *
 * 🆕2026-12-02（ユーザー指定）＝**代表絵柄**（`src/data/artRepresentatives.json`＝本体の番号 → 絵柄違いの番号）。
 *   ユーザーが `docs/lists/variant_representatives.csv` で選んだ「そのカードを代表する絵柄」。
 *   ⚠**本体の番号（効果・デッキに保存する番号）は変えない**＝変えるのは**何も選んでいないときに出る絵柄**だけ
 *   （App.tsx が本体の `ImgURL` を代表絵柄の画像にする）。
 *   ⇒ 本体の**元の絵柄**を選ぶと `art_overrides[本体] = 本体` が保存される（＝代表絵柄ではないほう）。
 */
const REPRESENTATIVES: Record<string, string> = artRepresentatives;

/** 何も選んでいないときに出る絵柄の番号（代表絵柄が決まっていなければ本体そのもの）。 */
export function defaultArtNum(mainNum: string): string {
  return REPRESENTATIVES[mainNum] ?? mainNum;
}

/**
 * 🆕2026-12-03（ユーザー指示＝代表絵柄を**本体として見せる**）＝画面に出すカード番号。
 * 代表絵柄があるカードは**代表の番号を本体として出す**（カード一覧・拡大表示・公式ページ・デッキの行）。
 * ⚠中の番号（効果 ID・デッキに保存する番号・`cardMap` のキー）は元の本体のまま＝番号ごとの付け替えは
 *   効果データ・parser・golden の約2,000か所に及ぶため見送った（ユーザー選択）。元の本体は絵柄違いの1つとして選べる。
 */
export function shownCardNum(mainNum: string): string {
  return defaultArtNum(mainNum);
}

/** 番号 → その絵柄の画像。画像の置き場は番号で決まる＝同じ置き場の別の画像の URL からファイル名だけ差し替える。 */
export function artImageUrl(anyImgUrl: string, artNum: string): string {
  return anyImgUrl.replace(/[^/]+\.webp$/, cardImageFileName(artNum));
}

/** デッキで選んだ絵柄（`art_overrides`）を反映したカード。選んでいなければそのまま（＝代表絵柄）。 */
export function withArt(card: CardData, artNum: string | undefined): CardData {
  if (!artNum || artNum === defaultArtNum(card.CardNum) || UNUSABLE_ART_NUMS.has(artNum)) return card;
  return { ...card, ImgURL: artImageUrl(card.ImgURL, artNum) };
}

/**
 * 🆕2026-12-27（ユーザー指示）＝**通常のカードと同じ名前のトークン**＝生徒トークン
 * （`WX25-CP1-TKR*`・`WXDi-CP02-TKR*`・`WX25-CD1-TKR*`）と、クラフトの《落華流粋》（`WXK03-TK-01B`＝通常は `WX17-004`）。
 * 名前が同じだけの別のカード＝**互いの絵柄は選べない**（通常のカードにトークンの絵・トークンに通常のカードの絵のどちらも）。
 */
export function isSameNameToken(cardNum: string): boolean {
  return cardNum === 'WXK03-TK-01B' || /^(?:WX25-CP1|WXDi-CP02|WX25-CD\d*)-TKR\d/.test(cardNum);
}

/** 保存済みの絵柄の指定から、同じ名前のトークンと通常のカードをまたいで選んでいるものを外す（＝元の絵柄に戻る）。 */
export function dropSameNameTokenArts(overrides: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(overrides).filter(([num, art]) => !isSameNameToken(num) && !isSameNameToken(art)));
}

export function buildArtVariantIndex(variantCards: CardData[]): Map<string, CardData[]> {
  const index = new Map<string, CardData[]>();
  for (const v of variantCards) {
    const list = index.get(v.CardName);
    if (list) list.push(v);
    else index.set(v.CardName, [v]);
  }
  return index;
}

/**
 * 選べる絵柄＝先頭が**何も選んでいないときの絵柄**（代表絵柄か本体）、続いて残り（本体の元の絵柄・絵柄違い＝CSV の並び・番号の重複なし）。
 * 絵柄違いが無ければ本体1枚だけ。本体の項目は**本体の元の絵柄**の画像にする（本体の `ImgURL` は代表絵柄の画像のため）。
 */
export function artChoicesOf(card: CardData, index: Map<string, CardData[]>): CardData[] {
  const main = { ...card, ImgURL: artImageUrl(card.ImgURL, card.CardNum) };
  // 同じ名前のトークンには、通常のカードの絵柄違いを混ぜない
  const all = [main, ...(isSameNameToken(card.CardNum) ? [] : index.get(card.CardName) ?? [])];
  const seen = new Set<string>();
  const out: CardData[] = [];
  for (const c of all) {
    if (seen.has(c.CardNum)) continue;
    seen.add(c.CardNum);
    out.push(c);
  }
  const def = defaultArtNum(card.CardNum);
  const i = out.findIndex(c => c.CardNum === def);
  if (i > 0) out.unshift(...out.splice(i, 1));
  return out;
}
