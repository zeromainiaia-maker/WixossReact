// 🆕2026-12-27（CPU観戦の報告 7b493cf7・公式FAQ `WXK07-034`／`WXK07-056`）＝**「デッキにあるシグニのレベルは４になる」を1か所で反映する。**
//
// 🔴旧＝読む場所ごとに `deckSigniOverrideLevel` を呼ぶ形で、探す・めくるだけが対応していた
//   ＝《羅星　モンキーネ》の「公開したシグニのレベルの合計が６以上」ほか、公開した札のレベルを見る条件が印刷のレベルのままだった。
// ⇒ 処理の1段ごと（`executeAction` の入口）に、デッキにあるシグニのレベルをカード表へ写し、デッキを離れた札は元に戻す。
//   「めくれるまで公開」は公開した札をその場で動かすので、公開したときのレベルを `moved_card_refs` に残す（「この方法で公開したシグニ」が読む）。
// ⚠`levelAliases`（《羅星　≡コウドウ≡》）はそのまま＝レベル4になったうえで１～４として参照できる（公式FAQ）。
import type { CardData, PlayerState } from '../types';
import { deckSigniOverrideLevel } from './effectEngine';

type Overridden = CardData & { levelOutsideDeck?: string };
type LevelCtx = { ownerState: PlayerState; otherState: PlayerState; cardMap: Map<string, CardData> };

/** いまデッキにあるシグニだけを上書きしたカード表にする（上書きが無い盤面では何もしない）。 */
export function refreshDeckLevels<T extends LevelCtx>(ctx: T): T {
  if (!ctx.ownerState?.deck_signi_level_override && !ctx.otherState?.deck_signi_level_override) return ctx;
  const want = new Map<string, string>();
  for (const st of [ctx.ownerState, ctx.otherState]) {
    if (!st.deck_signi_level_override) continue;
    for (const id of st.deck) {
      const lv = deckSigniOverrideLevel(st, ctx.cardMap.get(id));
      if (lv !== undefined) want.set(id, String(lv));
    }
  }
  const changes = new Map<string, CardData>();
  for (const [id, c] of ctx.cardMap as Map<string, Overridden>) {
    if (c.levelOutsideDeck === undefined || want.has(id)) continue;
    const { levelOutsideDeck, ...rest } = c;
    changes.set(id, { ...rest, Level: levelOutsideDeck });
  }
  for (const [id, level] of want) {
    const c = ctx.cardMap.get(id) as Overridden | undefined;
    if (c && c.levelOutsideDeck === undefined) changes.set(id, { ...c, Level: level, levelOutsideDeck: c.Level } as Overridden);
  }
  if (changes.size === 0) return ctx;
  const next = new (ctx.cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>)(ctx.cardMap);
  for (const [id, c] of changes) next.set(id, c);
  return { ...ctx, cardMap: next };
}

/** デッキから公開した札の、公開したときのレベルを残す（`before`＝まだデッキにあったときの持ち主・`after`＝動かしたあと）。 */
export function recordRevealedLevels(before: PlayerState, after: PlayerState, revealed: readonly string[], cardMap: Map<string, CardData>): PlayerState {
  if (!before.deck_signi_level_override) return after;
  const refs = { ...(after.moved_card_refs ?? {}) };
  let changed = false;
  for (const id of revealed) {
    const c = cardMap.get(id), lv = deckSigniOverrideLevel(before, c);
    if (!c || lv === undefined) continue;
    refs[id] = { Color: c.Color, CardClass: c.CardClass, Level: String(lv) };
    changed = true;
  }
  return changed ? { ...after, moved_card_refs: refs } : after;
}

/** 前の効果で公開した札のレベルを持ち込まない（色とクラスの記録はコストで払った札が使うので残す）。 */
export function clearRevealedLevels(st: PlayerState): PlayerState {
  const refs = st?.moved_card_refs;
  if (!refs || !Object.values(refs).some(r => r.Level !== undefined)) return st;
  return { ...st, moved_card_refs: Object.fromEntries(Object.entries(refs).map(([k, r]) => [k, { Color: r.Color, CardClass: r.CardClass }])) };
}
