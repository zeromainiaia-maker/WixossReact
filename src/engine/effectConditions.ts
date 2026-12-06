import type { ActiveCondition, Condition } from '../types/effects';

/**
 * 🆕2026-12-07（§5.8 レベル1・RULES `R-80`）＝【自】【出】の「〜場合、」は**解決時に**確かめる
 *   （公式FAQ WX17-067・WX13-096・WX25-P2-034）。live では `resolveCondition`／`resolveActiveCondition` に載る。
 *   スタックを通る経路は `executeEffect` が解決時に確かめるが、**誘発と解決が同じ一点で起きる特別な経路**
 *   （対象になったとき・ガード・カットイン・バトルの置換など）は誘発時の条件だけを読んでいた＝
 *   移した条件が**黙って外れる**。その一点ではどちらも確かめる＝この2つを通して読む。
 *   ⚠スタックへ積む収集器（`triggerCollect.ts`／`effectEngine.ts`）では使わない（誘発時に解決時の条件を見ると FAQ に反する）。
 */
type HasConds = { condition?: Condition; resolveCondition?: Condition; activeCondition?: ActiveCondition; resolveActiveCondition?: ActiveCondition };

export function condAll(e: HasConds): Condition | undefined {
  const a = e.condition, b = e.resolveCondition;
  if (a && b) return { type: 'AND', conditions: [a, b] };
  return a ?? b;
}

export function acAll(e: HasConds): ActiveCondition | undefined {
  const a = e.activeCondition, b = e.resolveActiveCondition;
  if (a && b) return { type: 'AND', conditions: [a, b] };
  return a ?? b;
}
