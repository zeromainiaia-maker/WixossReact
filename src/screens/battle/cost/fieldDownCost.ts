import type { CardData, PlayerState } from '../../../types';
import type { EffectCost } from '../../../types/effects';
import { cardOf, matchesFilter } from '../../../engine/effectExecutor';

/**
 * **`cost.fieldDown`（アップ状態の該当シグニN体をダウンする）の支払い funnel。**
 *
 * 🆕2026-09-22・§5.7 `S-31` ② 第5段で `performSigniActivated` のインライン実装から切り出した。
 * 🔴**なぜ切り出すか**＝**ルリグ【起】には支払いが1行も無く、踏み倒して撃てた**（live 2効果＝
 *   `WXDi-P15-010-E2`「アップ状態の＜防衛派＞のシグニ１体をダウンする：」ほか）。
 *   写経で2本目を書くと、どちらかだけが `excludeSelf`／`isUp` の扱いを落とす（§5.6.3）。
 *
 * ⚠**候補の軸は提示ゲート（`signiActivateGate` / `lrigActivateGate`）と同じ**＝
 *   アップ状態・フィルタ一致・`excludeSelf`。`isUp`/`isDown` は**盤面側の状態**なので
 *   カードのフィルタからは外して見る（`matchesFilter` に渡すと必ず外れる）。
 * ⚠**払えなければ `null`**（呼び出し側は発動そのものを中止する＝踏み倒しを作らない）。
 *
 * @param picks 🆕2026-12-25＝ダウンするシグニ（人間の選択）。枚数か候補が合わない・省略なら左から順（CPU）。
 * @param sourceCardNum 効果元シグニの instance id（ルリグ【起】は `undefined`＝`excludeSelf` は効かない）。
 */
export function payFieldDownCost(
  state: PlayerState,
  cost: EffectCost['fieldDown'] | undefined,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
  picks?: readonly string[],
): PlayerState | null {
  if (!cost) return state;
  const cands = fieldDownCandidates(state, cost, cardMap, sourceCardNum);
  if (cands.length < cost.count) return null;
  const chosen = picks && picks.length === cost.count && new Set(picks).size === picks.length && picks.every(n => cands.includes(n))
    ? [...picks] : cands.slice(0, cost.count);
  const down = [...(state.field.signi_down ?? [false, false, false])];
  state.field.signi.forEach((stack, zi) => { const top = stack?.at(-1); if (top && chosen.includes(top)) down[zi] = true; });
  return { ...state, field: { ...state.field, signi_down: down }, last_cost_downed_signi: chosen };
}

/** 🆕2026-12-25＝`cost.fieldDown` でダウンできるシグニ（選択画面と支払いで共通）。 */
export function fieldDownCandidates(
  state: PlayerState,
  cost: NonNullable<EffectCost['fieldDown']>,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
): string[] {
  const { isUp: _isUp, isDown: _isDown, ...cardFilter } = cost.filter ?? {};
  return state.field.signi.flatMap((stack, zi) => {
    const top = stack?.at(-1);
    if (!top || (state.field.signi_down?.[zi] ?? false)) return [];
    if (cost.excludeSelf && sourceCardNum && top === sourceCardNum) return [];
    return matchesFilter(cardOf(cardMap, top), cardFilter) ? [top] : [];
  });
}

/** `payFieldDownCost` と**同じ軸**で「いま払えるか」だけを返す（提示ゲート用）。 */
export function canPayFieldDownCost(
  state: PlayerState,
  cost: EffectCost['fieldDown'] | undefined,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
): boolean {
  return payFieldDownCost(state, cost, cardMap, sourceCardNum) !== null;
}
