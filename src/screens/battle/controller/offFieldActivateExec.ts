import { usageIdOf } from '../../../engine/usageKey';
import { withCostBoardTriggers } from '../cost/costBoardTriggers';
import { costLogLines } from '../../../engine/movedNamesLog';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { collectCoinPaidTriggers as pureCollectCoinPaidTriggers, collectHandDiscardTriggers as pureCollectHandDiscardTriggers } from '../../../engine/triggerCollect';
import { type PlayerState, type StackEntry } from '../../../types';
import { generateUUID } from '../battleUtils';
import { reduceBattle } from './battleController';
import { type EnergyPayEntry } from '../cost/energyPaySource';
import { type HandActivateSelections, handActivateVerbLabel, payHandActivateCost } from '../cost/handActivateCost';
import { payTrashActivateCost, trashActivateVerbLabel } from '../cost/trashActivateCost';
import { applyExceedCostUsed, collectExceedCostTriggers, exceedPaidCardsOf } from '../cost/exceedCostTriggers';
import { applyActivateCostZero } from '../cost/activateCostZero';
import { consumeActivateCostZero } from '../phase/turnScopedState';
import type { PerformCtx } from './performCtx';

/** ON_COIN_PAID の usedIds（《ターン1回/2回》消化）を payer 状態の actions_done へ書き戻す（旧 `BattleScreen` の1行ヘルパ）。 */
const applyCoinPaidUsed = (st: PlayerState, coin: { usedIds: string[] }): PlayerState =>
  coin.usedIds.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...coin.usedIds] } : st;

/**
 * 🆕**場以外（トラッシュ／手札）の【起】の実行**（§5.7 `S-5c` 第3段・2026-09-18）＝`BattleScreen` から逐語で移設。
 * 人間も CPU も同じ関数を通る（§5.6.3）。⚠**提示の判定は `offFieldActivateGate.ts`／支払いは `*Cost.ts`**＝ここには書かない。
 */
/**
 * 場以外（トラッシュ／手札／エナ）の【起】を撃つ行為者。
 * 🆕§5.7 `S-5c` 第3段（2026-09-18）＝`BattleScreen` から移設。⚠**行為者は必須**（旧実装の「省略＝人間」は
 *   画面側のラッパが `humanOffFieldActor()` を渡す形にした＝ヘッドレスから呼ぶときに人間の state を拾わない）。
 */
export interface OffFieldActor {
  actor: PlayerState; opponent: PlayerState;
  actorId: string; opponentId: string;
  actorKey: 'host_state' | 'guest_state';
  energyPayPool: EnergyPayEntry[];
}

 export const executeHandActivated = async (
  cardNum: string, handIndex: number, effect: import('../../../types/effects').CardEffect, selections: HandActivateSelections,
  actorCtx: OffFieldActor,
  ctx: PerformCtx,
  ui?: { close?: () => void },
) => {
  const { actor: my, opponent: op, actorId, opponentId, actorKey, energyPayPool } = actorCtx;
  ctx.io.setLoading(true);
  ui?.close?.();
  try {
    // 支払いは `payHandActivateCost` 1本（§5.3 `O-533`）＝CPU の先読みと提示判定も同じ関数群を使う。
    //   🔴旧実装はコストに `discardSelfFromHand` が無くても常にこのカードを捨て、`fieldTrash` を払わなかった。
    const payment = payHandActivateCost({
      effect, my, op, cardNum, handIndex, selections, cardMap: ctx.cardMap, energyPool: energyPayPool,
    });
    if (!payment) return; // 支払い不能（UI側でも無効化済み）＝finally で loading を戻す
    const isGameOnce = effect.usageLimit === 'once_per_game';
    // 🆕§5.6 `C-0`＝《黒×0》は手札【起】でも一発で消費する（乗っていなければ何も変わらない）。
    let paid: PlayerState = {
      ...consumeActivateCostZero(payment.my, cardNum),
      actions_done: [...(my.actions_done ?? []), usageIdOf(effect)],
      game_actions_done: isGameOnce ? [...(my.game_actions_done ?? []), usageIdOf(effect)] : my.game_actions_done,
    };
    const newOpVirusState = payment.op;
    const namedHandCost = costLogLines(my, payment.my, payment.logs, ctx.cardMap);
    if (namedHandCost.length > 0) ctx.io.appendLogs(namedHandCost);
    const cardName = ctx.cardMap.get(cardNum)?.CardName ?? cardNum;
    const entry: StackEntry = {
      id: generateUUID(),
      playerId: actorId,
      cardNum,
      effectId: effect.effectId,
      label: `${cardName}【起】（${handActivateVerbLabel(effect)}）`,
      effect,
    };
    const stackEntries: StackEntry[] = [entry];
    // ON_DISCARDED_AS_COST / ON_HAND_DISCARDED: 自身をコストとして捨てた場合のトリガー
    if (payment.discardedCards.length > 0) {
      const { entries: hdEntries, usedLimitIds } = pureCollectHandDiscardTriggers(ctx.trigCtx(), 
        payment.discardedCards, paid, actorId, true,
        op, opponentId, cardNum, undefined, undefined);
      stackEntries.push(...hdEntries);
      if (usedLimitIds.length > 0) {
        paid = { ...paid, actions_done: [...(paid.actions_done ?? []), ...usedLimitIds] };
      }
    }
    // コストで場を離れた・ダウンした等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。
    const handBoard = withCostBoardTriggers(ctx.trigCtx(), { before: my, paid, opponent: newOpVirusState ?? op, actorId, activatedAbility: true });
    paid = handBoard.paid;
    stackEntries.push(...handBoard.entries);
    const oppAfterCost = newOpVirusState || handBoard.opponent !== op ? handBoard.opponent : undefined;
    const turnPlayerId = ctx.bs.active_user_id ?? actorId;
    const existingStack = ctx.bs?.effect_stack ?? null;
    const newStack = existingStack
      ? pushToStack(existingStack, stackEntries)
      : initStack(turnPlayerId, stackEntries);
    const stateKey = actorKey;
    const opKey = actorKey === 'host_state' ? 'guest_state' : 'host_state';
    await ctx.io.commit(reduceBattle(ctx.bs, {
      type: 'WRITE_STATE', myKey: stateKey, myState: paid, effectStack: newStack, clearPending: true,
      opp: oppAfterCost ? { key: opKey, state: oppAfterCost } : undefined,
    }));
  } finally {
    ctx.io.setLoading(false);
  }
};

 export const executeTrashActivated = async (
  cardNum: string,
  effect: import('../../../types/effects').CardEffect,
  costIndices: Set<number>,
  discardIndices: Set<number> = new Set(),
  exceedIndices: Set<number> = new Set(),
  trashExileIndices: Set<number> = new Set(),
  /** 🆕§5.7 `S-7`＝行為者（CPU）。省略時は人間（自分）＝従来と同一。 */
  actorCtx: OffFieldActor,
  ctx: PerformCtx,
  /** `virusZones`＝人間が選んだ【ウィルス】のゾーン（CPU は省略＝左から）。 */
  ui?: { close?: () => void; virusZones?: number[]; lrigDownPicks?: string[] },
) => {
  const { actor: my, opponent: op, actorId, opponentId, actorKey, energyPayPool } = actorCtx;
  ctx.io.setLoading(true);
  ui?.close?.();
  try {
    // 🆕§5.6 `C-0`＝《黒×0》（`ACTIVATE_COST_ZERO_BLACK`）を**支払いにも効かせる**。
    //   ⚠提示ゲート（`offFieldActivateGate`）・支払いUI（`TrashActivatedModal`）・CPU（`cpuOffFieldActivate`）と
    //     **同じ関数**を通す＝写経すると「提示は0・請求は満額」の片肺になる。
    const costEffect = applyActivateCostZero(effect, my, cardNum);
    const payment = payTrashActivateCost(
      costEffect, my, op,
      // 🆕§5.3 `O-373`＝`trashExile{count}`（トラッシュの《X》N枚を除外）の選択。
      { energy: costIndices, handDiscard: discardIndices, exceed: exceedIndices, trashExile: trashExileIndices, virusZones: ui?.virusZones, lrigDownPicks: ui?.lrigDownPicks },
      // 🆕**§5.3 `O-262`**＝`cost.trashExile.self`（このカード自身の除外）を払うために効果元を渡す。
      ctx.cardMap, energyPayPool, cardNum,
    );
    if (!payment) return; // 支払い不能（UI側でも無効化済み）
    const namedCost = costLogLines(my, payment.my, [], ctx.cardMap);
    if (namedCost.length > 0) ctx.io.appendLogs(namedCost);
    const isGameOnce = effect.usageLimit === 'once_per_game';
    // 🆕§5.6 `C-0`＝「**次に**それの【起】能力を使用する場合」＝一発なので使ったら落とす
    //   （場のシグニ【起】側の `performSigniActivated` と同じ funnel）。
    let paid: PlayerState = {
      ...consumeActivateCostZero(payment.my, cardNum),
      actions_done: [...(my.actions_done ?? []), usageIdOf(effect)],
      game_actions_done: isGameOnce ? [...(my.game_actions_done ?? []), usageIdOf(effect)] : my.game_actions_done,
    };
    const cardName = ctx.cardMap.get(cardNum)?.CardName ?? cardNum;
    const entry: StackEntry = {
      id: generateUUID(),
      playerId: actorId,
      cardNum,
      effectId: effect.effectId,
      label: `${cardName}【起】（${trashActivateVerbLabel(effect)}）`,
      effect,
    };
    const stackEntries: StackEntry[] = [entry];
    // ON_DISCARDED_AS_COST / ON_HAND_DISCARDED: 【起】コストで手札を捨てた場合のトリガー
    if (payment.discardedCards.length > 0) {
      const { entries: hdEntries, usedLimitIds } = pureCollectHandDiscardTriggers(ctx.trigCtx(), 
        payment.discardedCards, paid, actorId, true,
        op, opponentId, cardNum, undefined, undefined);
      stackEntries.push(...hdEntries);
      if (usedLimitIds.length > 0) paid = { ...paid, actions_done: [...(paid.actions_done ?? []), ...usedLimitIds] };
    }
    // ON_COIN_PAID: 《コイン》を支払った場合に反応する【自】を積む（シグニ【起】経路と同型）
    if (payment.coinPaid > 0) {
      const coinTrig = pureCollectCoinPaidTriggers(ctx.trigCtx(), actorId, paid, op);
      stackEntries.push(...coinTrig.entries);
      paid = applyCoinPaidUsed(paid, coinTrig);
    }
    // ON_EXCEED_COST＝エクシードのコストで誘発する【自】（`exceedCostTriggers.ts`＝全入口で同じ関数）。
    const exceedTrig = collectExceedCostTriggers({ effectsMap: ctx.effectsMap, cardMap: ctx.cardMap },
      actorId, ctx.bs.active_user_id === actorId, exceedPaidCardsOf(my, paid), paid, op);
    stackEntries.push(...exceedTrig.entries);
    paid = applyExceedCostUsed(paid, exceedTrig);
    // コストで場を離れた・ダウンした等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。
    const trashBoard = withCostBoardTriggers(ctx.trigCtx(), { before: my, paid, opponent: payment.op ?? op, actorId, activatedAbility: true });
    paid = trashBoard.paid;
    stackEntries.push(...trashBoard.entries);
    const oppAfterCost = payment.op || trashBoard.opponent !== op ? trashBoard.opponent : undefined;
    const turnPlayerId = ctx.bs.active_user_id ?? actorId;
    const existingStack = ctx.bs?.effect_stack ?? null;
    const newStack = existingStack
      ? pushToStack(existingStack, stackEntries)
      : initStack(turnPlayerId, stackEntries);
    const stateKey = actorKey;
    const oppStateKey = actorKey === 'host_state' ? 'guest_state' : 'host_state';
    await ctx.io.commit(reduceBattle(ctx.bs, {
      type: 'WRITE_STATE', myKey: stateKey, myState: paid, effectStack: newStack, clearPending: true,
      opp: oppAfterCost ? { key: oppStateKey, state: oppAfterCost } : undefined,
    }));
  } finally {
    ctx.io.setLoading(false);
  }
};
