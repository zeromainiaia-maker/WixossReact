import { usageIdOf, usedCount } from '../../../engine/usageKey';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { getCardNum } from '../../../engine/effectExecutor';
import { liveAutoEffectsOf } from '../../../engine/triggerCollect';
import type { CardData, PlayerState, StackEntry } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { generateUUID } from '../battleUtils';
import { exceedPoolOf } from './costs';

/**
 * 🆕2026-12-12＝**エクシードのコストで誘発する【自】**（`ON_EXCEED_COST`）を、エクシードを払う**全部の入口**で集める。
 *
 * - 「このカードがエクシードのコストとしてルリグトラッシュに置かれたとき」（`WX11-007` ほか・`WXK03-005-E2`）
 *   ＝置かれたカード自身の【自】。
 * - 「あなたがエクシードのコストを支払ったとき」（`triggerCondition.exceedCostPaidByPlayer`・`WXDi-P06-078`）
 *   ＝場のシグニ・センタールリグの【自】。
 *
 * 🔴旧＝ルリグの【起】（`performLrigActivated`）だけが集めていた＝カットインで使ったルリグの【起】
 *   （アタックフェイズ・対戦相手のターン）・シグニの【起】・【出】のコスト・トラッシュの【起】で払った
 *   エクシードは、どれも何も誘発しなかった。
 *
 * ⚠置かれたカードは**支払いの前後の盤面**から出す（`exceedPaidCardsOf`）＝入口ごとに払い方が違っても同じ答えになる。
 */
export function exceedPaidCardsOf(before: PlayerState, after: PlayerState): string[] {
  const stillUnder = new Set(exceedPoolOf(after));
  const inTrash = new Set(after.lrig_trash);
  return exceedPoolOf(before).filter(cn => !stillUnder.has(cn) && inTrash.has(cn));
}

export function collectExceedCostTriggers(
  env: { effectsMap: Map<string, CardEffect[]>; cardMap: Map<string, CardData> },
  actorId: string, isActorTurn: boolean, paidCards: readonly string[],
  paid: PlayerState, op: PlayerState,
): { entries: StackEntry[]; usedIds: string[] } {
  const entries: StackEntry[] = [];
  const usedIds: string[] = [];
  if (paidCards.length === 0) return { entries, usedIds };
  const nameOf = (cn: string) => env.cardMap.get(cn)?.CardName ?? env.cardMap.get(getCardNum(cn))?.CardName ?? cn;
  for (const cn of paidCards) {
    for (const eff of (env.effectsMap.get(cn) ?? env.effectsMap.get(getCardNum(cn)) ?? [])) {
      if (eff.effectType !== 'AUTO' || !eff.timing?.includes('ON_EXCEED_COST')) continue;
      if (eff.triggerCondition?.exceedCostPaidByPlayer) continue; // 「あなたが支払ったとき」は下の場の走査
      entries.push({ id: generateUUID(), playerId: actorId, cardNum: cn, effectId: eff.effectId,
        label: `${nameOf(cn)}【自】エクシードコスト時`, effect: eff });
    }
  }
  const sources: string[] = [
    ...fieldSigniStacks(paid).flatMap(s => (s?.at(-1) ? [s.at(-1)!] : [])),
    ...(paid.field.lrig.at(-1) ? [paid.field.lrig.at(-1)!] : []),
  ];
  for (const top of sources) {
    for (const eff of liveAutoEffectsOf(env, top, paid, op, isActorTurn)) {
      if (eff.effectType !== 'AUTO' || !eff.timing?.includes('ON_EXCEED_COST')) continue;
      if (!eff.triggerCondition?.exceedCostPaidByPlayer) continue;
      const turnOwner = eff.triggerCondition?.turnOwner;
      if (turnOwner === 'self' && !isActorTurn) continue;
      if (turnOwner === 'opponent' && isActorTurn) continue;
      if (eff.usageLimit === 'once_per_turn' && (usedCount(paid.actions_done, eff) > 0 || usedCount(usedIds, eff) > 0)) continue;
      if (eff.usageLimit === 'once_per_turn') usedIds.push(usageIdOf(eff));
      entries.push({ id: generateUUID(), playerId: actorId, cardNum: top, effectId: eff.effectId,
        label: `${nameOf(top)}【自】エクシードコスト支払い時`, effect: eff });
    }
  }
  return { entries, usedIds };
}

/** `collectExceedCostTriggers` の《ターン１回》の消化を盤面に書く。 */
export function applyExceedCostUsed(state: PlayerState, r: { usedIds: string[] }): PlayerState {
  return r.usedIds.length > 0 ? { ...state, actions_done: [...(state.actions_done ?? []), ...r.usedIds] } : state;
}
