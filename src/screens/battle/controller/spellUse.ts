import type { PendingSpell, PlayerState, StackEntry } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { liveAutoEffectsOf, spellUseTriggerMatches, triggerGateOk, collectEffectSpellUseTriggers } from '../../../engine/triggerCollect';
import { calcFieldPowers, collectAllColorSigniForField, collectFieldSigniExtraColors, collectDeckTrashLevel1Nums, applyDeclaredZoneClassOverride, applyContinuousBaseLevelOverride } from '../../../engine/effectEngine';
import { evalUseCondition, type ExecCtx } from '../../../engine/effectExecutor';
import { condAll } from '../../../engine/effectConditions';
import { grantedStoreWatchers } from '../../../engine/grantedStore';
import { generateUUID } from '../battleUtils';
import { makeFillDeployCaps } from './execCtxDeps';
import { effectProtectionCtxFields, effectProtectionMaterials } from './effectProtectionCtx';
import type { PerformCtx } from './performCtx';

/**
 * 🆕2026-12-21 §5.3 `O-602`＝スペルの使用の共通部品（公式FAQ 06_02「スペルの使用手順」・05_09）。
 *   ①宣言・モード → ②コスト（ここで「使用したとき」が誘発・まだ解決しない）→ ③対象の選択 → ④スペルカットイン → ⑤スペルの解決 → ⑥誘発した能力の解決。
 */

/** スペルの効果を解決する ctx（使用時の対象の宣言と、解決の両方で使う）。 */
export function buildSpellExecCtx(c: PerformCtx, ps: PendingSpell, spellEff: CardEffect, resolved: PlayerState, nonCasterState: PlayerState): ExecCtx {
  const { bs, cardMap: battleCardMap, effectsMap } = c;
  const { caster_id, card_num, effect_use } = ps;
  const spellIsOwnerTurn = bs.active_user_id === caster_id;
  const fillDeployCaps = makeFillDeployCaps({ cardMap: battleCardMap, effectsMap });
  const spellPowers = calcFieldPowers(resolved, nonCasterState, bs.active_user_id === caster_id, effectsMap, battleCardMap, bs.turn_phase);
  const spellAllColorSigniNums = new Set([...collectAllColorSigniForField(resolved, battleCardMap, effectsMap, nonCasterState, spellIsOwnerTurn), ...collectAllColorSigniForField(nonCasterState, battleCardMap, effectsMap, resolved, !spellIsOwnerTurn)]);
  const spellExtraColors = new Map([...collectFieldSigniExtraColors(resolved, battleCardMap, effectsMap, nonCasterState, spellIsOwnerTurn), ...collectFieldSigniExtraColors(nonCasterState, battleCardMap, effectsMap, resolved, !spellIsOwnerTurn)]);
  const spellDeckTrashLevel1Nums = collectDeckTrashLevel1Nums(resolved, nonCasterState, effectsMap, battleCardMap);
  const spellDeclaredCardMap = applyContinuousBaseLevelOverride(applyDeclaredZoneClassOverride(battleCardMap, resolved, nonCasterState), resolved, nonCasterState, effectsMap, spellIsOwnerTurn);
  const ctx: ExecCtx = { ownerState: resolved, otherState: nonCasterState, cardMap: spellDeclaredCardMap, logs: [], currentPhase: bs.turn_phase ?? undefined, effectivePowers: spellPowers, sourceCardNum: card_num, sourcePlacementPending: !effect_use, allColorSigniNums: spellAllColorSigniNums, fieldSigniExtraColors: spellExtraColors, deckTrashLevel1Nums: spellDeckTrashLevel1Nums, paidEnergyColorSets: ps.paid_energy_colors, preUseVirusRemoved: ps.pre_use_virus_removed };
  // 🆕2026-12-05（レガシーのスペル確認）＝**スタック解決・カットインと同じ保護・常時効果の材料と効果表を入れる**。
  //   🔴旧＝スペルの解決だけ入れておらず、「対戦相手の効果を受けない」「バニッシュされない」「手札に戻らない」などの
  //   耐性が**スペルにだけ一切効かなかった**（engine は材料が無いと保護を見ない）。効果表（`effectsMap`）も無かった。
  Object.assign(ctx, effectProtectionCtxFields(effectProtectionMaterials({
    ownerState: resolved, otherState: nonCasterState, isOwnerTurn: spellIsOwnerTurn, cardMap: battleCardMap,
    effectsMap, turnPhase: bs.turn_phase, sourceCardNum: card_num, effectType: spellEff.effectType,
  })), { effectsMap },
    // この経路が自前で計算した盤面の値（パワー・カード表・色）はそのまま使う＝足すのは保護の材料と効果表だけ。
    { ownerState: resolved, cardMap: spellDeclaredCardMap, effectivePowers: spellPowers, allColorSigniNums: spellAllColorSigniNums, fieldSigniExtraColors: spellExtraColors, deckTrashLevel1Nums: spellDeckTrashLevel1Nums });
  fillDeployCaps(ctx); // 配置数制限（CONT版）をctxへ
  ctx.isOwnerTurn = spellIsOwnerTurn;
  return ctx;
}

/** 手札（ルリグデッキ）から使ったスペルの「スペルを使用したとき」を集める。使用時（コストを支払った直後の盤面）に1回だけ呼ぶ。 */
export function collectSpellUseTriggers(
  c: PerformCtx, caster_id: string, card_num: string, casterState: PlayerState, otherState: PlayerState,
): { entries: StackEntry[]; casterState: PlayerState; otherState: PlayerState } {
  const { bs, cardMap: battleCardMap, effectsMap } = c;
  const spellIsOwnerTurn = bs.active_user_id === caster_id;
  const spellPowers = calcFieldPowers(casterState, otherState, spellIsOwnerTurn, effectsMap, battleCardMap, bs.turn_phase);
  let casterAfter = casterState;
  let otherAfter = otherState;
  const spellUseEntries: StackEntry[] = [];
  if (spellIsOwnerTurn) {
    const usedSpell = battleCardMap.get(card_num);
    // 収集元: センタールリグ + 場のシグニ各ゾーンのトップ
    const spellUseSources = [
      casterAfter.field.lrig.at(-1),
      ...casterAfter.field.signi.map(stack => stack?.at(-1)),
    ].filter((n): n is string => !!n);
    const usedIdsSU: string[] = [];
    const spellUseLrigTop = casterAfter.field.lrig.at(-1);
    for (const srcNum of spellUseSources) {
      // センタールリグには付与ストア（effectsMap 非搭載）を合流させる（WXDi-P13-008-E3＝エクシード4で
      // 「【自】あなたが《ディソナアイコン》のスペルを使用したとき…」を得る）。scope は self（主語＝プレイヤー）。
      const srcEffsSU = srcNum === spellUseLrigTop
        ? [...liveAutoEffectsOf({ effectsMap, cardMap: battleCardMap }, srcNum, casterAfter, otherAfter, caster_id === bs.active_user_id), ...grantedStoreWatchers(casterAfter, 'ON_SPELL_USE', ['self']).map(w => w.effect)]
        : liveAutoEffectsOf({ effectsMap, cardMap: battleCardMap }, srcNum, casterAfter, otherAfter, caster_id === bs.active_user_id);
      for (const eff of srcEffsSU) {
        if (eff.effectType !== 'AUTO' || !eff.timing?.includes('ON_SPELL_USE')) continue;
        if (!spellUseTriggerMatches(eff, usedSpell)) continue;
        if (!triggerGateOk(c.trigCtx(), eff, casterAfter, otherAfter, caster_id, srcNum)) continue;
        if (eff.usageLimit === 'once_per_turn' &&
            ((casterAfter.actions_done?.includes(eff.effectId)) || usedIdsSU.includes(eff.effectId))) continue;
        if (condAll(eff) && !evalUseCondition(condAll(eff)!, casterAfter, otherAfter, battleCardMap, srcNum, bs.turn_phase, spellPowers)) continue;
        if (eff.usageLimit === 'once_per_turn') usedIdsSU.push(eff.effectId);
        spellUseEntries.push({
          id: generateUUID(),
          playerId: caster_id,
          cardNum: srcNum,
          effectId: eff.effectId,
          triggeringCardNum: card_num,
          label: `${battleCardMap.get(srcNum)?.CardName ?? srcNum}【自】スペル使用時`,
          effect: eff,
        });
      }
    }
    if (usedIdsSU.length > 0) casterAfter = { ...casterAfter, actions_done: [...(casterAfter.actions_done ?? []), ...usedIdsSU] };
  }
  // ON_SPELL_USE（相手側 watcher）＝「対戦相手がスペルを使用したとき」（triggerScope:any_opp）／
  // 「いずれかのプレイヤーがスペルを使用したとき」（any）。従来は使用者(caster)の場しか走査しておらず、
  // **使用者の対戦相手の場にある watcher が一度も発火しなかった**（続き75で parser が語彙を出すのに合わせて配線）。
  {
    const oppOfCasterId = caster_id === bs.host_id ? bs.guest_id : bs.host_id;
    const usedSpellOpp = battleCardMap.get(card_num);
    const oppWatchSources = [
      otherAfter.field.lrig.at(-1),
      ...otherAfter.field.signi.map(stack => stack?.at(-1)),
    ].filter((n): n is string => !!n);
    const usedIdsSUOpp: string[] = [];
    const oppWatchLrigTop = otherAfter.field.lrig.at(-1);
    for (const srcNum of oppWatchSources) {
      const srcEffsSUOpp = srcNum === oppWatchLrigTop
        ? [...liveAutoEffectsOf({ effectsMap, cardMap: battleCardMap }, srcNum, otherAfter, casterAfter, caster_id !== bs.active_user_id),
           ...grantedStoreWatchers(otherAfter, 'ON_SPELL_USE', ['any_opp', 'any']).map(w => w.effect)]
        : liveAutoEffectsOf({ effectsMap, cardMap: battleCardMap }, srcNum, otherAfter, casterAfter, caster_id !== bs.active_user_id);
      for (const eff of srcEffsSUOpp) {
        if (eff.effectType !== 'AUTO' || !eff.timing?.includes('ON_SPELL_USE')) continue;
        const scopeSU = eff.triggerScope ?? 'self';
        if (scopeSU !== 'any_opp' && scopeSU !== 'any') continue; // self は使用者側でのみ発火（上のブロック）
        if (!spellUseTriggerMatches(eff, usedSpellOpp)) continue;
        if (!triggerGateOk(c.trigCtx(), eff, otherAfter, casterAfter, oppOfCasterId, srcNum)) continue;
        if (eff.usageLimit === 'once_per_turn' &&
            ((otherAfter.actions_done?.includes(eff.effectId)) || usedIdsSUOpp.includes(eff.effectId))) continue;
        if (condAll(eff) && !evalUseCondition(condAll(eff)!, otherAfter, casterAfter, battleCardMap, srcNum, bs.turn_phase, spellPowers)) continue;
        if (eff.usageLimit === 'once_per_turn') usedIdsSUOpp.push(eff.effectId);
        spellUseEntries.push({
          id: generateUUID(),
          playerId: oppOfCasterId,
          cardNum: srcNum,
          effectId: eff.effectId,
          triggeringCardNum: card_num,
          label: `${battleCardMap.get(srcNum)?.CardName ?? srcNum}【自】スペル使用時（対戦相手の使用）`,
          effect: eff,
        });
      }
    }
    if (usedIdsSUOpp.length > 0) {
      otherAfter = { ...otherAfter, actions_done: [...(otherAfter.actions_done ?? []), ...usedIdsSUOpp] };
    }
  }
  return { entries: spellUseEntries.map(e => ({ ...e, requiresSourceOnField: true })), casterState: casterAfter, otherState: otherAfter };
}

/**
 * **効果で使ったスペル**（`effect_use`）の「使用したとき」を、まだ集めていなければ集めた `PerformCtx` を返す。
 *   窓は `reduceBattle` が開く（収集の材料を持たない）ので、窓が開いた後の最初の処理（見送り／カットイン）が呼ぶ。
 */
export function ensureSpellUseTriggers(c: PerformCtx): PerformCtx {
  const ps = c.bs.pending_spell;
  if (!ps?.effect_use || ps.use_triggers) return c;
  const casterIsHost = ps.caster_id === c.bs.host_id;
  const [casterKey, otherKey] = casterIsHost ? ['host_state', 'guest_state'] as const : ['guest_state', 'host_state'] as const;
  const mark = (st: PlayerState, ids: string[]): PlayerState => ids.length ? { ...st, actions_done: [...(st.actions_done ?? []), ...ids] } : st;
  const r = collectEffectSpellUseTriggers(c.trigCtx(), ps.card_num, ps.effect_use.owner === 'other',
    c.bs[casterKey], c.bs[otherKey], ps.caster_id, casterIsHost ? c.bs.guest_id : c.bs.host_id);
  return { ...c, bs: { ...c.bs,
    [casterKey]: mark(c.bs[casterKey], r.usedIds), [otherKey]: mark(c.bs[otherKey], r.otherUsedIds),
    pending_spell: { ...ps, use_triggers: r.entries.map(e => ({ ...e, requiresSourceOnField: true })) } } };
}
