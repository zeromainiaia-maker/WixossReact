import type { CardData, PlayerState } from '../../types';
import { fieldSigniStacks } from '../../engine/cheerZoneView';
import type { CardEffect } from '../../types/effects';
import { checkActiveCondition, collectLrigColorAndLimitMods, keySlotCardNums } from '../../engine/effectEngine';
import { acAll } from '../../engine/effectConditions';
import { BASE_LIMIT_KEY, enteredAt } from '../../engine/abilityStamps';

const baseCardNum = (id: string): string => id.split('#')[0];

// センタールリグの実効リミット。BattleScreen の表示・配置判定と効果条件で同じ式を使う。
export function computeEffectiveLrigLimit(
  state: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]>,
  isOwnerTurn: boolean,
): number {
  const parseLimit = (value?: string) => value === '∞' ? Infinity : (parseInt(value ?? '0', 10) || 0);
  const centerInstance = state.field.lrig.at(-1) ?? '';
  const otherCenterInstance = otherState.field.lrig.at(-1) ?? '';
  // 🆕§5.3 `O-375`＝差し替えが無ければ **instance で先に引く**（期間つきのレベル上書きは instance キー＝`battleCardMap` に載る）。
  //   ⚠差し替え（裏返り等）がある場合は従来どおり差し替え先を引く（素の `InstanceMap` だと instance は元カードへ落ちるため）。
  const lrigCardOf = (st: PlayerState, inst: string) => {
    const swapped = st.card_identity_overrides?.[inst];
    return swapped ? cardMap.get(swapped) : (cardMap.get(inst) ?? cardMap.get(baseCardNum(inst)));
  };
  const center = lrigCardOf(state, centerInstance);
  const otherCenter = lrigCardOf(otherState, otherCenterInstance);
  const limitSetters = fieldSigniStacks(otherState).flatMap(stack => {
    const top = stack?.at(-1);
    return top && (effectsMap.get(top) ?? effectsMap.get(baseCardNum(top)) ?? []).some(effect =>
      effect.effectType === 'CONTINUOUS'
      && effect.action.type === 'STUB'
      && effect.action.id === 'OPP_CENTER_LRIG_LIMIT_SET_5') ? [top] : [];
  });
  const basicOverride = limitSetters.length > 0 ? 5 : undefined;
  // 「次のあなたのメインフェイズまで、このルリグの基本リミットは N になる」（`WXK01-002-E2`・§6.4 O-3 続き492）。
  // ⚠**加算（`lrig_limit_mod`）ではなく置換**なので `basicOverride` と同じ層に置く。
  // 🔴2026-12-26（公式FAQ `WXEX1-26`）＝どちらも「基本リミットは～になる」＝**有効になった順**に適用する（旧＝常に自分の宣言が勝っていた）。
  const baseLimitAt = state.ability_stamps?.[BASE_LIMIT_KEY] ?? Infinity;
  const selfBaseOverride = limitSetters.some(n => enteredAt(otherState, n) > baseLimitAt) ? undefined : state.lrig_base_limit_override;
  // 🆕**名指しがあるならセンターがそのカードのときだけコピーする**（§5.3 `O-226`・2026-09-06）。
  // 🔴原文は「あなたの場にある《夢限　-Ｐ-》の基本レベルと基本リミットは〜」＝そのカード限定。
  //   旧実装はフラグだけを見ていたので、5回目の【起】で《夢限　-Ｅ-》へ裏返った後も
  //   コピーが効き続け、**印字リミット12ではなく相手のリミット**を使っていた。
  //   ⚠名指しが無い（`cardName` を刻めなかった）ときは従来どおり無条件（退化させない）。
  const copyName = state.lrig_copy_opp_level_limit_card_name;
  const copyApplies = state.lrig_copy_opp_level_limit
    && (!copyName || center?.CardName === copyName);
  const copiedLimit = copyApplies ? parseLimit(otherCenter?.Limit) : undefined;
  const centerLevel = parseInt(center?.Level ?? '0', 10) || 0;
  const limitUpperBonus = state.limit_upper_token
    && (state.field.assist_lrig_l ?? []).length === 0
    && (state.field.assist_lrig_r ?? []).length === 0
    && centerLevel >= 3 ? 2 : 0;
  const continuousDelta = collectLrigColorAndLimitMods(
    state, cardMap, effectsMap, otherState, isOwnerTurn,
  ).limitDelta;
  const fieldTopNums = new Set(fieldSigniStacks(state).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []));
  const sourceBoundDelta = Object.entries(
    state.lrig_limit_mod_until_own_energy_phase_end_by_source ?? {},
  ).reduce((sum, [sourceNum, delta]) => sum + (fieldTopNums.has(sourceNum) ? delta : 0), 0);

  // アシストルリグに書かれているリミット（レベル2＝＋1・レベル1＝0）を足す。🔴2026-12-27（報告 `32cf7b2f`）＝旧は**いるだけで**1体につき＋1していた。
  //   アシストの枠にいる普通のルリグ（最初のレベル0・《アンリミテッドグロウ！》のレベル3）の数値は足さない（公式FAQ `WX26-P1-049`「記載されている元々のリミットの数値は無視され」）。
  const assistLimit = (stack: string[] | undefined): number => {
    const top = stack?.at(-1), card = top ? lrigCardOf(state, top) : undefined;
    return card?.Type === 'アシストルリグ' ? parseLimit(card.Limit) : 0;
  };

  return (selfBaseOverride ?? basicOverride ?? copiedLimit ?? parseLimit(center?.Limit))
    + assistLimit(state.field.assist_lrig_l) + assistLimit(state.field.assist_lrig_r)
    + (state.lrig_limit_mod ?? 0)
    // 「次の〈このプレイヤーの〉メインフェイズの間」（`O-588`）＝メインフェイズに入ってから終わるまで。
    + (state.lrig_limit_mod_main_phase ?? 0)
    // 「次の〈このプレイヤーの〉エナフェイズ終了時まで」「〜メインフェイズ終了時まで」＝発動時のセンタールリグにだけ効く（グロウしたら外れる・公式FAQ WX24-P3-001／WXDi-P16-047）。
    + [...(state.lrig_limit_mod_until_own_energy_phase_end ?? []), ...(state.lrig_limit_mod_until_own_main_phase_end ?? [])]
      .reduce((sum, m) => sum + (m.lrig === state.field.lrig.at(-1) ? m.delta : 0), 0)
    + sourceBoundDelta
    + (state.game_lrig_limit_bonus ?? 0)
    + limitUpperBonus
    + continuousDelta;
}

/**
 * 相手（declarerState）の場が CONTINUOUS `LRIG_LIMIT_MODIFY{owner:'opponent'}` で宣言する、
 * **こちら（victimState）のリミット増減**を単独で集める互換ヘルパ。
 * 実効リミット本体は、全発生源を一括収集する `collectLrigColorAndLimitMods` を使う。
 * `activeCondition`（例: `TURN_OWNER opponent`＝「対戦相手のターンの間」）は宣言側視点で評価する。
 */
export function collectOppDeclaredLrigLimitDelta(
  declarerState: PlayerState,
  victimState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, CardEffect[]>,
  isDeclarerTurn: boolean,
): number {
  let delta = 0;
  const sources = [
    ...fieldSigniStacks(declarerState).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []),
    ...(declarerState.field.lrig.at(-1) ? [declarerState.field.lrig.at(-1)!] : []),
    ...(declarerState.field.assist_lrig_l?.at(-1) ? [declarerState.field.assist_lrig_l.at(-1)!] : []),
    ...(declarerState.field.assist_lrig_r?.at(-1) ? [declarerState.field.assist_lrig_r.at(-1)!] : []),
    ...keySlotCardNums(declarerState),   // 🔴2026-12-12＝増設枠のキーも
  ];
  for (const num of sources) {
    for (const eff of (effectsMap.get(num) ?? effectsMap.get(baseCardNum(num)) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'LRIG_LIMIT_MODIFY') continue;
      const act = eff.action as import('../../types/effects').LrigLimitModifyAction;
      // 🆕`'any'`＝「（お互いのセンタールリグに影響する）」＝宣言側の場から相手側にも掛かる。
      if (act.owner !== 'opponent' && act.owner !== 'any') continue;
      if (!checkActiveCondition(acAll(eff)!, declarerState, victimState, isDeclarerTurn, cardMap, num)) continue;
      delta += act.delta;
    }
  }
  return delta;
}
