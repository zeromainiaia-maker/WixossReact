import { unionRemoved } from '../../../engine/abilityStamps';
import { deployCountCap } from '../../../engine/deployLimit';
import { computeEffectiveLrigLimit } from '../rules/lrigLimit';
import type { ExecCtx } from '../../../engine/effectExecutor';
import { collectLifeCrashPreventions } from '../../../engine/lifeCrashGate';
import { collectGrantedFromUnderSigni, collectContinuousAbilitiesRemovedSigni } from '../../../engine/effectEngine';
import { getCardNum } from '../../../engine/effectExecutor';
import { collectAutoBlockedSigniNums, collectSuppressedSigniTriggerNums, collectAbilityRemovedNums, collectGainBlockedSigniNums, collectUnderLrigAutoGrants, type TrigCtx } from '../../../engine/triggerCollect';
import type { BattleStateRow, CardData, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { generateUUID, InstanceMap } from '../battleUtils';

/**
 * 🆕**効果解決の「材料」を画面なしで作る2本**（§5.7 `S-5c` の下ごしらえ・2026-09-18）。
 *
 * ■ なぜ要るか＝`stackResolve.ts`／`boardDiffTriggers.ts` は純関数化したが、その `deps` に
 *   **画面のクロージャ**（`mkTrigCtx`／`fillDeployCaps`）が残っていた＝ヘッドレス（`S-5`）から呼ぶには
 *   `BattleScreen` を描かないと材料が作れない、という逆転が残っていた。
 * ⚠**中身は `BattleScreen` から逐語で移設**（引数も順序も変えていない）＝人間の対戦経路も同じ関数を通る。
 */

/** `triggerCollect` へ渡す文脈（旧 `BattleScreen.mkTrigCtx`）。 */
export function makeTrigCtx(p: {
  bs: BattleStateRow;
  effectsMap: Map<string, CardEffect[]>;
  cardMap: Map<string, CardData>;
  effectivePowers: Map<string, number>;
  /** この client のプレイヤーID。 */
  userId: string;
}): TrigCtx {
  const { bs } = p;
  return {
    hostId: bs.host_id, guestId: bs.guest_id, meId: p.userId, activeUserId: bs.active_user_id ?? null,
    turnPhase: bs.turn_phase, effectsMap: p.effectsMap, cardMap: p.cardMap,
    effectivePowers: p.effectivePowers, genId: generateUUID,
    suppressedSigniTriggerNums: collectSuppressedSigniTriggerNums(bs.host_state, bs.guest_state),
    autoBlockedSigniNums: collectAutoBlockedSigniNums(bs.host_state, bs.guest_state, bs.active_user_id === bs.host_id, p.cardMap),
    // 🆕2026-12-06（§5.8 `WX05-019`）＝**【常】で【自】能力を失っているシグニも**（正面・凍結・チャーム・ゾーンの付与）。
    //   🔴旧＝`abilities_removed`（一過性）だけ＝`effsOf` を通る68関数のうち48関数が【常】の喪失を見ず、
    //   《ルーブル》の正面のシグニのアタック時の【自】ほかが誘発していた（自前で見ていたのは20関数だけ）。
    abilityRemovedNums: unionRemoved(
      collectAbilityRemovedNums(bs.host_state, bs.guest_state),
      collectContinuousAbilitiesRemovedSigni(bs.host_state, bs.guest_state, bs.active_user_id === bs.host_id, p.effectsMap, p.cardMap, '自', bs.turn_phase),
      collectContinuousAbilitiesRemovedSigni(bs.guest_state, bs.host_state, bs.active_user_id === bs.guest_id, p.effectsMap, p.cardMap, '自', bs.turn_phase),
    ),
    // 🆕2026-12-06（§5.8 `WD04-009-E2`）＝新たに能力を得られない場のシグニ（自分の【常】で得ている【自】を落とす）。
    gainBlockedSigniNums: collectGainBlockedSigniNums(bs.host_state, bs.guest_state, bs.active_user_id === bs.host_id, p.cardMap, p.effectsMap),
    // 🆕§5.3 `O-555`(h)＝「この能力以外の能力を失う」の「この能力」。
    // 🆕2026-12-05＝下のルリグから得た【自】（`WX21-003`）。
    underLrigAutoGrants: collectUnderLrigAutoGrants(p.effectsMap, bs.host_state, bs.guest_state),
    abilityRemovedExceptIds: new Set([...(bs.host_state?.lrig_abilities_disabled_except ?? []), ...(bs.guest_state?.lrig_abilities_disabled_except ?? [])]),
  };
}

/**
 * `ExecCtx` へ**配置数制限**と**ライフクラッシュ防止**の宣言を埋める関数を作る（旧 `BattleScreen.fillDeployCaps`）。
 * 🔴どちらも**盤面の走査が要る宣言**なので engine 側に置けない＝埋め忘れると当該カードが丸ごと無効になる
 *   （§5.3 `O-66`＝`WX19-046-E2` / `WD13-010-E1`①）。⚠`isOwnerTurn` を決めてから呼ぶこと。
 */
export function makeFillDeployCaps(p: {
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
}): (c: ExecCtx) => ExecCtx {
  const { cardMap: battleCardMap, effectsMap } = p;
  return (c: ExecCtx): ExecCtx => {
    // 🆕§5.3 `O-582`（2026-12-04）＝実戦の経路（ここを通る8か所）だけ、効果で使うスペルをカットイン窓へ回す（`queueEffectSpellUse`）。
    //   ⚠golden・トレース計器・CPU の先読みはここを通らない＝従来どおりその場で解決する。
    c.deferEffectSpellUse = true;
    // 🆕2026-12-21＝**効果の表も ctx に載せる**（対話のあとの続き6経路は ctx に `effectsMap` を入れていなかった）。
    //   🔴`ctx.effectsMap` が無いと engine は空の表へ落ちる＝《ギロッポン》の正面の絞り込み（`needsInteraction`）が
    //   実機でだけ効かなかった（golden は effectsMap を渡すので緑）。スタック解決は `stackResolve.ts` が自前で入れていた。
    c.effectsMap ??= effectsMap;
    c.deployCountCapSelf = deployCountCap({
      placingState: c.ownerState, opponentState: c.otherState,
      cardMap: battleCardMap, effectsMap, isPlacingOwnerTurn: c.isOwnerTurn,
    });
    c.deployCountCapOpponent = deployCountCap({
      placingState: c.otherState, opponentState: c.ownerState,
      cardMap: battleCardMap, effectsMap,
      isPlacingOwnerTurn: c.isOwnerTurn === undefined ? undefined : !c.isOwnerTurn,
    });
    // 🆕2026-10-01 報告 131184e7＝**リミット**（効果で場に出すときの `LIMIT_OVER`。`effectsMap` が ctx に無い経路の受け皿）。
    c.lrigLimitSelf = computeEffectiveLrigLimit(c.ownerState, c.otherState, battleCardMap, effectsMap, c.isOwnerTurn ?? false);
    c.lrigLimitOpponent = computeEffectiveLrigLimit(c.otherState, c.ownerState, battleCardMap, effectsMap,
      c.isOwnerTurn === undefined ? false : !c.isOwnerTurn);
    c.lifeCrashPreventionsSelf = collectLifeCrashPreventions(
      c.ownerState, c.otherState, c.isOwnerTurn ?? false, battleCardMap, effectsMap);
    c.lifeCrashPreventionsOpponent = collectLifeCrashPreventions(
      c.otherState, c.ownerState, c.isOwnerTurn === undefined ? false : !c.isOwnerTurn, battleCardMap, effectsMap);
    return c;
  };
}

/**
 * **遷移先フェイズを基準にした `TrigCtx`**（旧 `BattleScreen.mkTrigCtxForPhase`・§5.3 `O-72`・2026-09-18 に逐語で移設）。
 * 🔴`effectsMap` は遷移「前」のフェイズで組まれている＝`DURING_*` 限定の下カード付与だけ遷移先で組み直す。
 */
export function makeTrigCtxForPhase(p: {
  bs: BattleStateRow;
  effectsMap: Map<string, CardEffect[]>;
  cardMap: Map<string, CardData>;
  trigCtx: () => TrigCtx;
}) {
  const { bs, effectsMap, cardMap: battleCardMap } = p;
  const mkTrigCtx = p.trigCtx;
  return (phase: TurnPhase, myS: PlayerState, opS: PlayerState, myIsActive: boolean): TrigCtx => {
    const base = mkTrigCtx();
    if (phase === bs.turn_phase) return base;
    const augMap = new InstanceMap<CardEffect[]>(effectsMap);
    const merged = [
      ...collectGrantedFromUnderSigni(myS, opS, myIsActive, augMap, battleCardMap, phase),
      ...collectGrantedFromUnderSigni(opS, myS, !myIsActive, augMap, battleCardMap, phase),
    ];
    for (const [num, extra] of merged) {
      const cur = augMap.get(num) ?? augMap.get(getCardNum(num)) ?? [];
      const seen = new Set(cur.map(e => e.effectId));
      const add = extra.filter(e => !seen.has(e.effectId));
      if (add.length > 0) augMap.set(num, [...cur, ...add]);
    }
    return { ...base, turnPhase: phase, effectsMap: augMap };
  };
}
