import type { PlayerState } from '../../../types';

/**
 * **`cost.deckTrash`（自分のデッキの一番上からN枚をトラッシュに置く）の支払い funnel。**
 *
 * 🆕2026-09-21・§5.7 `S-31` ② 第3段で新設。🔴**この支払いはどこにも無かった**＝
 * `performSigniActivated` / `performLrigActivated` のどちらも `cost.deckTrash` を1行も読まず、
 * **人間も CPU もこのコストを踏み倒して撃てていた**（live 9効果＝`SPK01-06-E1`「黒×1とデッキの上から4枚を
 * トラッシュに置く」ほか）。提示ゲートは `costUnparsed` ではないので通っており、
 * **逆翻訳・census・golden・smoke のどれにも映らない**形の欠落だった。
 *
 * 🔴2026-12-26（公式FAQ `WDK06-C01`・`SPK01-06`）＝「デッキから３枚トラッシュに置くのは**コスト**なので、デッキが２枚以下の場合に
 *   この能力を使用することはできません」。旧＝在るだけ置いて撃てた（engine の `MILL` は**効果**なので在るだけ置くのが正しい＝混ぜない）。
 *   デッキがちょうどN枚なら払える。リフレッシュは効果の解決の直後（`applyRefreshOnDone`）＝ここでは触らない。
 * ⚠**`last_cost_trashed_cards` には載せない**＝あれは「**場から**コストで離れた札」の観測点。デッキから置いた札は
 *   `last_cost_deck_trashed`（「この方法でトラッシュに置かれたシグニのレベルの合計」＝`WXK05-025-E2` が読む）。
 */
export function payDeckTrashCost(state: PlayerState, count: number | undefined, fromBottom?: boolean): { state: PlayerState; log: string | null } | null {
  if (!count || count <= 0) return { state, log: null };
  if (state.deck.length < count) return null;
  const milled = fromBottom ? state.deck.slice(-count) : state.deck.slice(0, count);
  return {
    state: { ...state, deck: fromBottom ? state.deck.slice(0, -count) : state.deck.slice(count), trash: [...state.trash, ...milled], last_cost_deck_trashed: milled },
    log: `デッキの${fromBottom ? '下' : '上'}から${count}枚をトラッシュに置いた（コスト）`,
  };
}

type DeckCost = { deckTrash?: number; deckTrashFromBottom?: boolean } | undefined;
/** 払えるか（提示・支払い画面の「発動」）。 */
export const deckTrashAffordable = (state: PlayerState, cost: DeckCost) => state.deck.length >= (cost?.deckTrash ?? 0);
/** 画面のコスト欄（無ければ null）。🔴旧＝どの画面にも出ず「コスト: なし」と見えた。 */
export const deckTrashLabel = (cost: DeckCost) => (cost?.deckTrash ? `デッキの${cost.deckTrashFromBottom ? '下' : '上'}から${cost.deckTrash}枚トラッシュ` : null);
