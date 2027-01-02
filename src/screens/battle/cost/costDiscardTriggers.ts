import type { PlayerState, StackEntry } from '../../../types';
import { collectHandDiscardTriggers, type TrigCtx } from '../../../engine/triggerCollect';

/**
 * 🆕2026-12-23＝**コストとして手札を捨てた**ときの誘発を、手札を捨てて払う**全部の入口**で集める。
 *   ①捨てたカード自身（「コストとして捨てられたとき」・「手札からトラッシュに置かれたとき」）②場の「手札を捨てたとき」。
 *
 * 🔴旧＝シグニの【起】【出】・手札／トラッシュの【起】だけが集めていた＝**アーツ・スペル・ルリグの【起】・キーの【起】・グロウ・
 *   スペルカットイン**のコストで捨てた手札は何も誘発しなかった。また「手札からトラッシュに置かれたとき」（`WX17-031` ほか）は
 *   どの入口のコストでも誘発しなかった（公式FAQ `WX17-031`＝コストで捨てても発動する）。
 * @param paid 支払ったあとの捨てた側（《ターン１回》の記録を足して返す）
 */
export function withCostDiscardTriggers(
  trigCtx: TrigCtx, p: { discarded: readonly string[]; paid: PlayerState; actorId: string; opponent: PlayerState; opponentId: string; sourceCardNum?: string },
): { paid: PlayerState; entries: StackEntry[] } {
  if (p.discarded.length === 0) return { paid: p.paid, entries: [] };
  const r = collectHandDiscardTriggers(trigCtx, [...p.discarded], p.paid, p.actorId, true, p.opponent, p.opponentId, p.sourceCardNum);
  return {
    paid: r.usedLimitIds.length > 0 ? { ...p.paid, actions_done: [...(p.paid.actions_done ?? []), ...r.usedLimitIds] } : p.paid,
    entries: r.entries,
  };
}
