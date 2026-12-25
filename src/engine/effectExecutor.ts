import { usageIdOf, usedCount } from './usageKey';
import { canUseByEffect } from './effectUseGate';
import { movedRefCardMap, recordMovedCardRefs, refreshZoneColors, zoneColorsActive } from './zoneColors';
import { cardTypeMatches, isResonaType, isSigniCard, isSigniType } from '../utils/cardType';
import { declareNamePoolOf } from './declareNamePool';
import { hasSourceTurnSpan, runWithSourceTurnSpan } from './sourceTurnSpan';
import { centerLrigAbilitiesLost, markNonAbilityGrants, stampAbilityRecords, withNonAbilityKeywords } from './abilityStamps';
import { isDefeatPrevented } from './defeatPrevention';
import { signiPlaceableByLimit } from './placeLimitGate';
import { autoRiseMaterialPick, autoRisePlan, isSimpleRise, placeRiseComplex, riseDestZonesForEffect, riseFieldSetsWith, riseMaterialCandidates, riseMaterialPickValid, riseRequirementOfCard } from './riseEffectPlace';
import type { PlayerState, PendingInteractionDef, TargetScope, FieldGrant } from '../types';
import { cardClassMatches, signiClassesOf } from './cardClasses';
import { moveSigniZones } from './signiZoneMove';
import { fieldSigniStacks, signiDownOf, withSigniDown, isZoneFrozen, placeUnderFieldSigni } from './cheerZoneView';
import { moveToCheerZone, CHEER_GIRL } from './cheerZone';
import { applyRefreshState } from './refresh';
import { currentRng, mulberry32, setRng } from './rng';
import type {
  CardEffect, EffectAction, EffectTarget, Owner, DrawAction, BanishAction, BanishRedirectAction, BounceAction, SendToEnergyAction, PowerModifyAction, PowerSetAction, TrashAction, EnergyChargeAction, EnergyChargeFromDeckAction, LifeCrashAction, ShuffleDeckAction, TransferToHandAction, AddToFieldAction, AddToLifeAction, FreezeAction, DownAction, UpAction, BlockActionAction, StoryChangeAction, GrantKeywordAction, SearchAction, SequenceAction, RepeatAction, PreventRefreshAction, SelectColorAction, ChooseAction, ConditionalAction, LookAndReorderAction, TransferToDeckAction, GrantProtectionAction, AttachCharmAction, AttachFacedownFromHandAction, RevealAndPickAction, PlayFreeAction, PlayFreeFromTrashAction, CostIncreaseAction, PowerModifyPerFieldAction, PowerModifyPerLrigLevelAction, CharmProtectionAction, MutualDiscardAndDrawAction, VariableDiscardAndDrawAction, RemoveAbilitiesAction, ReturnAssistLrigToDeckAction, GainCoinAction, DiscardBothAction, RemoveCharmAction, ForceSigniAttackAction, PowerModifyPerTrashCountAction, PowerModifyPerLifeCountAction, PowerModifyByTargetLevelAction, PlaceVirusAction, AttachAcceAction, BloodCrystalArmorAction, GrantLrigAbilityAction, GrantEffectAction, StubAction, MILLAction, } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';
import { attachedToSigniCards, detachToHand, askLrigDown, liveEffectsOf, reservationSource, restoreAbilitySource } from './execUtils';
import {
  done, doneFailed, fieldLevelOf, handDiscardedMark, addLog, addPrivateLog, logCardLabel, needsInteraction, ownerState, setOwnerState, shuffle, resolveNum, resolveCountRef,
  matchesFilter, getCardNum, cardOf, splitCardColors, removeFromField, clearOnFieldAcquiredState, fieldCandidates, kwCtxFor, placeRiseOnto, riseFieldTotal, type RiseRequirement, handCandidates,
  trashCandidates, evalCondition, selectOrInteract, dropShadowedTargets, isEffectImmuneTarget, canPayOptionalCost, isTrashImmuneByOpponent,
  costSlotIsAny, assignEnergyToSlots, enaCostColor, splitColors,
  evalUseCondition, banishDestination, banishDestinationOptions, banishRedirectOpts, sweepPuppets, payBeatSigniCost, payBeatSigniFromTrashCost, addToBeatZone, analyzeBeatSigniCost, beatSigniCostCount,
  canAddToSelection, findValidConstrainedSelection, satisfiesSelectionConstraint, fieldCandidatesByOwner, sideOfFieldCard,
  resolveOptionalCostSpec, canAffordOptionalCostSpec, optionalCostPaySteps, optionalCostExtraLabels, selectOptionalCostEnergy, energyCandidatesForOwner,
  movableTrashCandidates, oppZoneMoveBlocked, bumpLifeMovedByOppEffect, isOwnTrashMoveLocked, isImmovableArtsFromLrigDeck, fieldSigniHasNoAbility, leaveWindowEnv, lrigZoneTops, designatedZones, lrigLikeFilterOk, assistInclusiveLrigCandidates, storedAssistLrigOf,
  deckSigniOverrideLevel, countFromZone, checkZoneCards,
  resolveHandCardPick, handCardPickLabel,
  trapIconEffectOf, resolveFrontOfSelfCardNum, createTokenInstanceId, freshTokenInstanceId, finitePowerDelta,
 addVirusJust} from './execUtils';
export type { ExecCtx, ExecResult };
export { matchesFilter, getCardNum, cardOf, removeFromField, evalUseCondition, payBeatSigniCost, payBeatSigniFromTrashCost, addToBeatZone, analyzeBeatSigniCost, beatSigniCostCount };
import { moveFieldSigniFacedown } from './facedownSigni';
import { applyCoinGain, COIN_CAP_LOG } from './coinGain';
import { banishSubstitutePaidNames, gainedStub, isCrossZone, isDamageUnreplaceable, isAllSigniAbilityGainBlocked, aliveKeywordGrants, calcFieldPowers, collectBanishPreventShield, consumeBanishPreventShield, activeKeyAbilitySources, oppMoveImmunityBlocksCrash, isEffectDamagePreventedByOpp, collectFrozenBanishOverrides, collectOppSigniLeaveToTrash, leaveToTrashWindowApplies, checkActiveCondition, collectBanishSubstitutes, collectMultiAcceLimits, collectForcePlaceFrontZones, applyRearrangeFrontRequirement, extractBlockActions, getCrossConditionText, keySlotCardNums, matchesStateFilter } from './effectEngine';
import type { BanishSubstituteOption } from './effectEngine';
import { deployLimitBlockReason, deployLimitLogMessage, effectPlacementSource, type DeployBlockReason } from './deployLimit';
import { allowedLifeCrashCount } from './lifeCrashGate';
import { grantedEffectsOf, isAbilityGrant, withGrantedEffect } from './grantedStore';
import { isHandSigniPlayBlockedByPower } from './blockAction';
import { parseEnergyCosts } from '../data/parserUtils';
// ⚠`gain_trap_ability` の候補判定（`hasTrapAbilityCard`）用＝`execStubPart2` と同じ経路。
import { execStub } from './execStub';
import { hasBanishResist, decodeShadowKeyword, encodeShadowKeyword, isKeywordAbilityRemoved, keywordDisplayLabel } from '../utils/keywords';
import { payLrigDownCost } from '../screens/battle/lrigDownCost';
import { resolveLrigDamageShield } from '../screens/battle/lrigDamageShield';
import { damageDefenseAskOptions, effectDamageReplaceContext, effectDamageSourceOf, oppEffectDamagePrevented, resolveDamageDefense } from '../screens/battle/effectDamage';
import { expireMissedNextReplacements, lifeCrashPayPicker } from '../screens/battle/lifeCrashReplace';
import { effectiveLrigClass, meetsRestriction } from '../screens/battle/growLogic';
import { collectReturnableAssistLrigTops } from './assistLrig';
import { acceCardsAt, allAcceCards, cloneAcceSlots, normalizeAcceSlot } from '../utils/acce';
import { withMovedCardNames } from './movedNamesLog';
import { diffEnergyPlacements, recordEnergyPlacements } from './energyPlacement';
import { acAll } from './effectConditions';
import { enaMultiGrantBlocked } from './enaMulti';

// いま**アタックを宣言していてバトル未解決**のシグニ（`pending_signi_battle` のゾーン頂点）。無ければ undefined。
// 「対戦相手のアタックしているシグニ」の解決と、進行中アタックの無効化先の判定に使う（Opusタスク12(cx)）。
export const attackingSigniOf = (state: PlayerState): string | undefined =>
  state.pending_signi_battle
    ? state.field.signi[state.pending_signi_battle.zoneIndex]?.at(-1)
    : undefined;

/**
 * 🆕**いまアタックを宣言していてガード応答前のルリグ**（2026-09-07・意味照合 段2・`WXDi-P09-036-E1`）。
 * `pending_lrig_attack` は「`ON_ATTACK_LRIG` を解決している最中」の印＝`attackingSigniOf` のルリグ版。
 * ⚠アシストルリグのアタックもあるので**センター固定にしない**（`pending_lrig_attack_num` が正）。
 */
export const attackingLrigOf = (state: PlayerState): string | undefined =>
  state.pending_lrig_attack
    ? (state.pending_lrig_attack_num ?? state.field.lrig.at(-1))
    : undefined;

function resolvedNextTurnOwner(
  nextTurnOwner: 'self' | 'opponent' | 'next' | undefined,
  ctx: ExecCtx,
): 'self' | 'opponent' {
  if (nextTurnOwner === 'next') {
    // undefined は旧呼び出し互換で self。実対戦の ExecCtx は isOwnerTurn を持つ。
    return ctx.isOwnerTurn === true ? 'opponent' : 'self';
  }
  return nextTurnOwner ?? 'self';
}

/** target 側の次の自ターン／次の相手ターンへ、場レベル grant を同じ契約で予約する。 */
function reserveFieldGrant(
  target: EffectTarget,
  grant: FieldGrant,
  nextTurnOwner: 'self' | 'opponent' | 'next' | undefined,
  ctx: ExecCtx,
): { ctx: ExecCtx; reserved: boolean; activeOwner: 'self' | 'opponent' } {
  const activeOwner = resolvedNextTurnOwner(nextTurnOwner, ctx);
  if (target.type !== 'SIGNI' || target.count !== 'ALL' || target.owner === 'any') {
    return { ctx, reserved: false, activeOwner };
  }
  const targetOwner = target.owner as Owner;
  const state = ownerState(targetOwner, ctx);
  // 指定ゾーンは**複数ありうる**（「シグニゾーンを２つまで指定し」）＝ゾーンごとに1件ずつ grant を積む。
  const stored = fieldGrantsForTargetZones(target, grant, state);
  if (stored === null) return { ctx, reserved: false, activeOwner };
  // 🔑`field_grants_next_opp_turn` は**直後のターン境界**で active になる＝効く手番が「直後のターン」のときだけ使える。
  // 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑬）＝効く手番の持ち主が**いまターン中**（自分のターンに「次のあなたのターン、
  //   対戦相手の場にある〜」）なら2つ先のターン＝`field_grants_after_next_turn`（境界ごとに1段進む）。
  //   旧＝直後のターン（＝相手のターン）に効き、自分の次のターンには効かなかった。
  const currentPlayer: Owner | null = ctx.isOwnerTurn === undefined ? null : ctx.isOwnerTurn ? 'self' : 'opponent';
  const reservationKey = targetOwner === activeOwner
    ? 'field_grants_next_turn'
    // ⚠`nextTurnOwner` 省略の呼び出し（旧互換＝「直後のターン」の意味で使っている＝`WXEX2-04-E3` 指定ゾーン）は従来どおり。
    : nextTurnOwner !== undefined && currentPlayer === activeOwner ? 'field_grants_after_next_turn' : 'field_grants_next_opp_turn';
  const nextState: PlayerState = {
    ...state,
    [reservationKey]: [...(state[reservationKey] ?? []), ...stored],
  };
  return { ctx: setOwnerState(targetOwner, nextState, ctx), reserved: true, activeOwner };
}

/**
 * target のゾーン限定を解決して、実際に積む FieldGrant の配列を返す（§6.4 O-16）。
 * ゾーン限定なし＝grant 1件そのまま／指定ゾーン＝**ゾーンごとに1件**。
 * 指定が空（DESIGNATE が空振り）なら `null`＝**何も積まない**（盤面全体へ広げない）。
 */
function fieldGrantsForTargetZones(
  target: EffectTarget, grant: FieldGrant, state: PlayerState,
): FieldGrant[] | null {
  if (target.zoneSource !== 'designated') return [grant];
  const zones = designatedZones(state);
  if (zones.length === 0) return null;
  return zones.map(zone => ({ ...grant, zone }));
}

/**
 * **このターンの間**の場レベル grant を `field_grants_active` へ直接書く（§6.4 O-16）。
 *
 * ⚠従来 `field_grants_active` は**予約からの昇格でしか埋まらず**、「このターン、指定したシグニゾーンに
 *   あるシグニのパワーを－N（このアーツの使用後にそこに置かれたシグニにも影響を与える）」という
 *   **現ターンのゾーン継続**を書く先が無かった。そのため該当効果は per-card の `temp_power_mods` へ
 *   落ちるしかなく、**後からそのゾーンへ出たシグニに効かない**（原文の括弧書きが丸ごと死ぬ）。
 * ⚠`field_grants_active` は `turnScopedState` に turn-end 登録済み＝失効は既存の funnel が担う。
 */
function applyActiveFieldGrant(
  target: EffectTarget,
  grant: FieldGrant,
  ctx: ExecCtx,
): { ctx: ExecCtx; applied: boolean } {
  if (target.type !== 'SIGNI' || target.count !== 'ALL' || target.owner === 'any') {
    return { ctx, applied: false };
  }
  const targetOwner = target.owner as Owner;
  const state = ownerState(targetOwner, ctx);
  const stored = fieldGrantsForTargetZones(target, grant, state);
  if (stored === null) return { ctx, applied: false };
  const next: PlayerState = { ...state, field_grants_active: [...(state.field_grants_active ?? []), ...stored] };
  return { ctx: setOwnerState(targetOwner, next, ctx), applied: true };
}

function filterCandidatesToTargetZone(cands: string[], target: EffectTarget, state: PlayerState): string[] {
  if (target.zoneSource !== 'designated') return cands;
  const zones = designatedZones(state);
  if (zones.length === 0) return [];
  const tops = zones.map(z => state.field.signi[z]?.at(-1)).filter((n): n is string => !!n);
  return cands.filter(n => tops.includes(n));
}

const exceedPoolCountOf = (state: PlayerState): number =>
  state.field.lrig.slice(0, -1).length
  + (state.field.assist_lrig_l?.slice(0, -1).length ?? 0)
  + (state.field.assist_lrig_r?.slice(0, -1).length ?? 0);

/**
 * 🆕**§5.3 `O-220` 第6バッチ（2026-09-02）＝`fixedCardNums` を実際に消費する STUB の id。**
 * ⚠**ハンドラ側で読む実装を書いてからここへ足す**（載せるだけだと `targetsStored` が消えて
 *   「対象を宣言したのに全候補へ当たる」過剰実行になる）。
 * - `COPY_CARD`＝`execStubPart3` の `card_identity_overrides`（`WX21-034-E1`）
 * - `TRAP_OPERATION`＝`execStubPart2` の `gain_trap_ability`（`WX17-029-TRAP`）
 */
// 🆕**§5.3 `O-463`（2026-09-16）で `SELECT_TARGET_ONLY` を追加**＝「この方法でトラッシュに置かれたカードの
//   中から〜を対象とし」の**対象宣言そのものを候補集合で縛る**形（`WX24-P2-058-E1`）。
//   🔴宣言が `CHOOSE` の枝の中にあると、枝を選ぶ対話の resume で `storedTargetCards` が消える＝
//     縛りが外れて**トラッシュ全体から選べる**（原文より広い過剰実行）。⇒ 焼き込みで個体IDへ固定する。
//   ⚠消費は `execStubPart1` の `SELECT_TARGET_ONLY`（`TRASH_CARD` 分岐）に同じ巡で足してある。
// 🆕2026-12-13＝`CLASS_CHANGE`（宣言した対象のクラスを変える＝`WX25-P1-058-E1`・`fixedCardNums` を読む）。
const O220_FREEZABLE_STUB_IDS = ['COPY_CARD', 'TRAP_OPERATION', 'SET_OPP_SIGNI_AS_TRAP', 'SELECT_TARGET_ONLY', 'CLASS_CHANGE'];

// 任意コストの pay/skip 分岐に埋め込む本体アクションの対象を、いま固定されている storedTargetCards へ
// 焼き込む。storedTargetCards はインタラクションの resume を跨いで生存しないため、targetsStored のまま
// 分岐に渡すと支払い後に候補が空になり空振りする（WXDi-D08-012 の未払いBANISH）。
// SEND_TO_ENERGY / TRANSFER_TO_DECK はタスク12(liii) の族（エナ送り・デッキの一番下）で必要になり追加。
function freezeStoredTargets(action: EffectAction, ctx: ExecCtx): EffectAction {
  // 🔴**ここへ足してよいのは `fixedCardNums` を実際に消費する型だけ**＝焼き込み先が無い型を入れると
  //   `targetsStored:false` にされたうえで限定が消え、**全候補へ当たる**（過剰実行）。
  // 🆕**2026-09-02（§5.3 `O-96` 第6バッチ）で `FREEZE`/`DOWN`/`UP`/`GRANT_KEYWORD` を追加**＝
  //   4型とも `targetsStored` は既に消費していたのに `FREEZABLE` に無く、**支払いプロンプトの後で
  //   候補が空になって黙って空振り**していた（だから `O96_STORABLE_OUTCOMES` にも入れられなかった）。
  //   同じ巡で `fixedCardNums` の消費を4箇所へ足してある。
  // 🆕**第8バッチ（2026-09-02）で `ADD_TO_FIELD` を追加**＝トラッシュ／エナから「それを場に出す」形。
  //   ⚠**場のカードを固定する他の型と意味が違う**（固定するのはトラッシュ／エナの札）ので、
  //   `execAddToField` 側では `TRASH_CARD` / `ENERGY_CARD` の候補集めの後でだけ絞る。
  // 🆕**§5.3 `O-220` 第2バッチ（2026-09-02）で `REARRANGE_SIGNI` を追加**＝「それとこのシグニの
  //   場所を入れ替える」（`SPDi43-20-E1`）。`execRearrangeSigni` の `swap` 分岐に絞り込みと
  //   即適用を同じ巡で足してある。
  // 🔴🆕**§5.3 `O-221` 第3バッチ（2026-09-02）＝store が空なら1バイトも焼かない。**
  //   `fixedCardNums: []` は「候補を空集合へ絞る」＝**確実な no-op** なので、
  //   **まだ `STORE_LAST_PROCESSED_TARGETS` を通っていない木を焼くと、生きた照応を殺す。**
  //   ⚠実例＝`WXK11-010-E1` は `[TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST, STORE, OPTIONAL_COST, ゲート]`
  //   で、**先頭の任意コスト**が Pattern⑤ に入った時点では store がまだ空。ここで下の CONDITIONAL 降下が
  //   焼くと、後段の正しい Pattern④ の焼き込みが届く前に `DOWN` が空集合へ固定される。
  //   ⇒ **空なら据置**＝`targetsStored` のまま後段（正しい地点）の焼き込みに委ねる。
  if ((ctx.storedTargetCards ?? []).length === 0) return action;
  const FREEZABLE = ['BANISH', 'BOUNCE', 'TRASH', 'EXILE', 'SEND_TO_ENERGY', 'TRANSFER_TO_DECK', 'TRANSFER_TO_HAND', 'POWER_MODIFY',
    'POWER_MODIFY_PER_LRIG_LEVEL', 'POWER_MODIFY_PER_TRASH_COUNT',
    'FREEZE', 'DOWN', 'UP', 'GRANT_KEYWORD', 'ADD_TO_FIELD', 'GRANT_EFFECT', 'REARRANGE_SIGNI', 'REMOVE_ABILITIES',
    // 🆕**§5.3 `O-222`（2026-09-02）で `SIGNI_ATTACK_BAN` を追加**＝「〈対象〉を対象とし、
    //   〈任意コスト〉してもよい。そうした場合、それは『【常】：…かぎりアタックできない』を得る」。
    //   🔴`storedTargetCards` は支払いプロンプトの resume を跨がないので、焼き込まないと
    //   **支払いのあとで対象が空になり ban が張られない**（無言の過少実行）。
    //   同じ巡で `execSigniAttackBan` 側に `fixedCardNums` の消費を足してある。
    'SIGNI_ATTACK_BAN',
    // 🆕**§5.3 `O-220` 第8バッチ（2026-09-02）**＝`execPowerModifyBySource` が2キーを
    //   `POWER_MODIFY` へ引き継ぐので、`POWER_MODIFY` と同じ契約が成り立つ。
    'POWER_MODIFY_BY_SOURCE',
    // 🆕2026-12-24＝「ルリグとシグニを合計２体まで対象とし、〈任意コスト〉…それらがそれぞれ次にアタックしたとき無効」（`WX25-CP1-030`②）。
    'NEGATE_ATTACK',
    // 🆕2026-12-24＝「トラッシュから〜を対象とし、〈任意の動作〉…それをエナゾーンに置く」（`WX24-P2-093-E1`）。
    'ENERGY_CHARGE'];
  if (FREEZABLE.includes(action.type) && (action as { targetsStored?: boolean }).targetsStored) {
    return { ...action, targetsStored: false, fixedCardNums: [...(ctx.storedTargetCards ?? [])] } as EffectAction;
  }
  // 🆕2026-12-24＝場外の交換元（「エナゾーンから〜を対象とし、〈任意コスト〉…それとこのシグニの場所を入れ替える」＝`WX25-P2-058-E1`）。
  if (action.type === 'REARRANGE_SIGNI' && action.swapSourceStored) {
    return { ...action, swapSourceStored: false, swapSourceFixedNums: [...(ctx.storedTargetCards ?? [])] };
  }
  // 🆕**§5.3 `O-220` 第6バッチ（2026-09-02）＝帰結が STUB の形。**
  // 🔴**id の許可リストで絞る**＝`StubAction` は何でも入る袋なので、型で判定すると
  //   `fixedCardNums` を読まない STUB まで `targetsStored:false` に落とされて限定が消える。
  if (action.type === 'STUB' && O220_FREEZABLE_STUB_IDS.includes(action.id)
      && (action as { targetsStored?: boolean }).targetsStored) {
    return { ...action, targetsStored: false, fixedCardNums: [...(ctx.storedTargetCards ?? [])] } as EffectAction;
  }
  // 🆕**§5.3 `O-463`（2026-09-16）＝対象レベル比例の任意コストは「倍率の元」を焼き込む。**
  //   🔴`resolveOptionalCostSpec` は `ctx.storedTargetCards` からレベルを取るので、対話を跨ぐと
  //     倍率が 0＝`levelUnavailable` になり**支払いを提示できない**（`WX24-P2-058-E1` の②）。
  //   ⚠**倍率キーを持つ任意コストだけ**を焼く（`fixedCardNums` を別の意味で読むコストを巻き込まない）。
  if (action.type === 'STUB' && action.id === 'OPTIONAL_COST'
      && !(action as { fixedCardNums?: string[] }).fixedCardNums
      && (action.costColorsPerTargetLevel || action.costColorsPerTargetLevelSum
        || action.handDiscardCountFromTargetLevel || action.energyTrashCountFromTargetLevel
        || action.energyTrashCountFromTargetCount)) {
    return { ...action, fixedCardNums: [...(ctx.storedTargetCards ?? [])] } as EffectAction;
  }
  if (action.type === 'SEQUENCE') {
    // 🆕2026-12-04＝**後で store し直す手順より後ろは焼かない**＝そこから先は新しい store を読む
    //   （`storeAppend`＝2つ目の対象を足す `WX15-021`。焼くと2つ目の対象を選んでも1つ目しか撃たない）。
    const storeAt = action.steps.findIndex(st => st.type === 'STUB' && (st as StubAction).id === 'STORE_LAST_PROCESSED_TARGETS');
    return { ...action, steps: action.steps.map((st, i) => storeAt >= 0 && i > storeAt ? st : freezeStoredTargets(st, ctx)) };
  }
  // 🆕**§5.3 `O-220` 第3バッチ（2026-09-02）＝`CHOOSE` の枝の中へも降りる。**
  //   「あなたのシグニ１体を**対象とし**、〈任意コスト〉して**もよい**。**そうした場合、それは**
  //   【アサシン】か【ダブルクラッシュ】を得る」（`WXDi-P12-007-E1`）＝**帰結が二択**の形。
  // 🔴**降りないと `targetsStored` が枝の中に残ったまま支払いプロンプトを跨ぐ**＝
  //   `storedTargetCards` は resume を跨いで生存しないので候補が空になり**黙って空振り**する。
  if (action.type === 'CHOOSE') {
    return { ...action, choices: action.choices.map(c => ({ ...c, action: freezeStoredTargets(c.action, ctx) })) };
  }
  // 🆕**§5.3 `O-221` 第3バッチ（2026-09-02）＝`CONDITIONAL` の内側へも降りる。**
  //   did-it ゲートが**内側の `SEQUENCE`** にある形（`WXDi-P14-085-E1`＝後段の
  //   「この効果であなたが＜電音部＞のシグニを３枚捨てた場合、〜」が入れ子を作る）は
  //   executor の Pattern④（コストの直後が `CONDITIONAL`）ではなく **Pattern⑤**（残りステップを継続）に
  //   入るため、`freezeStoredTargets` の木の走査だけが焼き込みの経路になる。
  // ⚠**上の「store が空なら据置」ガードとセットで初めて安全**（単独で足すと早すぎる地点で焼く）。
  // 🆕2026-12-24＝遅れて起きる効果の「それ」も焼く（「〈対象〉を対象とし、〈任意コスト〉…このターン、〜とき、それの…」＝`WX25-CP1-065-E1`）。
  if (action.type === 'INSTALL_DELAYED_TRIGGER') return { ...action, effect: freezeStoredTargets(action.effect, ctx) };
  if (action.type === 'CONDITIONAL') {
    const c = action as import('../types/effects').ConditionalAction;
    // 🆕§5.3 `O-555`(f)（2026-12-01）＝「それが能力を持たない場合」のような**場の状態**を問う
    //   `LAST_PROCESSED_MATCHES` は、宣言した対象（store）を条件にも焼く。支払いを挟むと `lastProcessedCards` が
    //   支払ったエナで上書きされ、場のカードを問う条件が**常に不成立**になっていた（`WX26-P1-054-E1`②）。
    //   ⚠場の状態キーがあるときだけ＝支払ったエナを問う条件（「この方法で支払われた〜」）は触らない。
    const condLPM = c.condition as { type?: string; filter?: Record<string, unknown>; fixedCardNums?: string[] };
    const ZONE_KEYS_LPM = ['hasCharm', 'hasAcce', 'hasSoul', 'hasUnderCards', 'infected', 'isDown', 'isFrozen', 'isUp', 'noAbilities'];
    const fixCond = condLPM?.type === 'LAST_PROCESSED_MATCHES' && !condLPM.fixedCardNums
      && (ZONE_KEYS_LPM.some(k => condLPM.filter?.[k] !== undefined)
        // 🆕2026-12-04＝宣言した対象を見る条件（`targetsStored`）も、対話を跨ぐ前に焼く。
        || !!(condLPM as { targetsStored?: boolean }).targetsStored);
    return { ...c,
      ...(fixCond ? { condition: { ...condLPM, fixedCardNums: [...ctx.storedTargetCards!] } } : {}),
      then: freezeStoredTargets(c.then, ctx),
      ...(c.else ? { else: freezeStoredTargets(c.else, ctx) } : {}) } as EffectAction;
  }
  return action;
}

/**
 * 🆕2026-12-24＝**宣言した対象が無くても行える中間の動作か**（`abortIfNoCandidate` の打ち切りをしない条件）。
 *   公式FAQ `WX24-P2-060`＝対象にできなくても「このシグニを場からトラッシュに置いてもよい」は行える。
 *   `WXDi-D06-007`／`WXDi-P00-016`＝対象にできなくても後半の効果は処理する。
 * ⚠《色》・《コイン》を支払うだけの任意コストは聞かない（エナを捨てるだけの問いかけを毎回出さないための割り切り＝RULES `R-148`）。
 * ⚠対戦相手に支払いを聞く形・数字の宣言は、「それ」が無ければ何も残らないので従来どおり打ち切る。
 */
const TARGETLESS_OWN_STUB_IDS = new Set(['OPTIONAL_TRASH_SELF', 'OPTIONAL_TRASH_ENERGY_CLASS', 'OPTIONAL_DISCARD_HAND_CLASS', 'OPTIONAL_LRIG_UNDER_COST']);
const ENERGY_ONLY_COST_KEYS = new Set(['type', 'id', 'value', 'costText', 'costColors', 'coinCost', 'costColorsPerTargetLevel', 'costColorsPerTargetLevelSum', 'fixedCardNums']);
export function actsWithoutDeclaredTarget(action: EffectAction | undefined): boolean {
  if (!action) return false;
  const bound = action as { targetsStored?: boolean; targetsLastProcessed?: boolean; fixedCardNums?: string[]; target?: { owner?: string } };
  if (action.type === 'SEQUENCE') return action.steps.some(actsWithoutDeclaredTarget);
  if (action.type === 'CHOOSE') return action.choices.some(c => actsWithoutDeclaredTarget(c.action));
  if (action.type === 'CONDITIONAL') {
    return (action.condition.type !== 'PAID_ADDITIONAL_COST' && actsWithoutDeclaredTarget(action.then)) || actsWithoutDeclaredTarget(action.else);
  }
  if (action.type === 'STUB') {
    if (action.id === 'OPTIONAL_COST') return Object.keys(action).some(k => !ENERGY_ONLY_COST_KEYS.has(k));
    return TARGETLESS_OWN_STUB_IDS.has(action.id);
  }
  if (bound.targetsStored || bound.targetsLastProcessed || bound.fixedCardNums) return false;
  switch (action.type) {
    case 'TRASH': case 'LIFE_CRASH': case 'TRANSFER_TO_DECK': case 'TAKE_FROM_UNDER_SIGNI':
    case 'REVEAL_UNTIL': case 'REVEAL_AND_PICK': case 'ADD_TO_FIELD': case 'ENERGY_CHARGE_FROM_DECK': return true;
    case 'BANISH': case 'DOWN': return bound.target?.owner === 'self';
    default: return false;
  }
}

/**
 * 🆕2026-12-24＝**対象を宣言できなかったとき、残りの手順が「《色》・《コイン》の支払い → 宣言した対象への処理」だけか**
 *   （RULES `R-148`＝支払っても何も起きないので聞かない）。`abortIfNoCandidate` が無い宣言（「２体まで対象とし」・
 *   「この方法でトラッシュに置いたカードの中から」）にも同じ規則を当てる。`rest` は宣言の次の手順から。
 */
function onlyPaysForDeclaredTarget(rest: EffectAction[]): boolean {
  if (rest.length !== 3) return false;
  const [store, pay, gate] = rest;
  if (store.type !== 'STUB' || store.id !== 'STORE_LAST_PROCESSED_TARGETS') return false;
  if (pay.type !== 'STUB' || pay.id !== 'OPTIONAL_COST' || !Object.keys(pay).every(k => ENERGY_ONLY_COST_KEYS.has(k))) return false;
  return gate.type === 'CONDITIONAL' && !gate.else
    && (gate.condition.type === 'PAID_ADDITIONAL_COST' || gate.condition.type === 'IS_MY_TURN')
    && !!(gate.then as { targetsStored?: boolean }).targetsStored;
}

// exact 合計の任意コストは、外部応答を resume 側で再検証して不正集合を0枚へ倒す。
// pay を選んだ事実だけで後段を走らせず、実際に有効な支払い札が処理された場合だけ帰結へ進む。
function guardExactOptionalSelectionPayment(
  spec: import('./execUtils').OptionalCostSpec,
  paidAction: EffectAction,
): EffectAction {
  const exact = spec.handDiscard?.selectionConstraint?.totalLevelExact
    ?? spec.energyTrash?.selectionConstraint?.totalLevelExact;
  if (exact === undefined || exact <= 0) return paidAction;
  return {
    type: 'CONDITIONAL',
    condition: { type: 'LAST_PROCESSED_COUNT_GTE', value: 1 },
    then: paidAction,
  } as ConditionalAction;
}

// ===== 個別アクション実行 =====

// LOOK_AT_DECK_AND_LIFE: 対象プレイヤーのデッキトップ／ライフトップを「見る」（純粋な情報＝盤面変化なし）。
//   mode 'both'=両方 / 'either'=どちらか。engine は情報開示のみでログに記録する（状態は不変）。
function execLookAtDeckAndLife(a: import('../types/effects').LookAtDeckAndLifeAction, ctx: ExecCtx): ExecResult {
  const s = ownerState(a.targetOwner, ctx);
  const who = a.targetOwner === 'self' ? '自分' : '相手';
  const nm = (n: string | undefined) => (n ? ctx.cardMap.get(n)?.CardName ?? n : '（なし）');
  const deckTop = nm(s.deck[0]);
  const lifeTop = nm(s.life_cloth[s.life_cloth.length - 1]);
  const scope = a.mode === 'either' ? 'デッキの一番上かライフの一番上' : 'デッキの一番上とライフの一番上';
  // 🆕🔴**§5.1 `V-286`＝「見る」は見た本人だけの情報**＝共有ログに中身を書かない。
  //   🔴旧実装は**相手のデッキの一番上とライフの一番上を共有ログに書いていた**＝
  //     相手は自分のデッキトップ／ライフトップを知りようがないのに知ってしまう（`WX10-070-E1` ほか3効果）。
  //   ⇒ 事実だけ共有し、中身は `addPrivateLog`（DB へ行かない行）で見た本人にだけ配る。
  return done(addPrivateLog(addLog(ctx, `${who}の${scope}を見る`),
    `${who}の${scope}＝デッキ:${deckTop} / ライフ:${lifeTop}`));
}

/**
 * `blockerState`（＝制限を課す側）の場に、**対戦相手へ `actionId` を課す CONTINUOUS `BLOCK_ACTION`** が
 * いま有効にあるか。
 *
 * 🔑**`ctx.effectsMap` に依存しない**（代入されるのは BattleScreen の8つの ExecCtx 構築地点のうち1つだけ＝
 * `:4938` の解決スタック経路のみ）。実アプリでは `CardData.effects` に live JSON が載っている（App.tsx）ので
 * そちらをフォールバックにし、`GRANT_EFFECT` の付与ストアも合流させる。
 * ＝`collectBanishSubstitutesForVictim`（同ファイル）と同じ形。
 *
 * ⚠**`calcContinuousBlockedActions` の代わりではない**＝あちらは盤面全体の集合を作る（レベル/パワーの
 * 事前計算を伴う重い処理）。ここは「この1宣言が出ているか」だけを引くための軽い照会。
 */
function hasContinuousBlockOnOpponent(
  blockerState: PlayerState,
  blockedState: PlayerState,
  isBlockerTurn: boolean | undefined,
  ctx: ExecCtx,
  actionId: string,
): boolean {
  const effectsOf = (num: string): CardEffect[] => {
    const base = getCardNum(num);
    return [
      ...(ctx.effectsMap?.get(num) ?? ctx.effectsMap?.get(base) ?? ctx.cardMap.get(base)?.effects ?? []),
      ...grantedEffectsOf(blockerState, base),
    ];
  };
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(blockerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (!centerLrigAbilitiesLost(blockerState)) {
    const lrigTop = blockerState.field.lrig.at(-1);
    if (lrigTop) candidates.push(lrigTop);
  }
  candidates.push(...activeKeyAbilitySources(blockerState));
  const removed = new Set(blockerState.abilities_removed ?? []);
  for (const num of candidates) {
    // 🔴2026-12-06（§5.8 `WX05-022`）＝`abilities_removed` は個体番号（`WX05-022#3`）を持つ＝素の番号だけで引くと実アプリで当たらず、
    //   能力を失った宣言者の封じが効き続けた（他の読み手はすべて個体番号で引いている）。
    if (removed.has(num) || removed.has(getCardNum(num))) continue;
    for (const eff of effectsOf(num)) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      // isBlockerTurn 未設定は「宣言者のターンではない」に倒す（`collectBanishSubstitutesForVictim` と同じ既定）。
      if (!checkActiveCondition(acAll(eff)!, blockerState, blockedState, isBlockerTurn ?? false, ctx.cardMap, getCardNum(num))) continue;
      for (const b of extractBlockActions(eff.action)) {
        if (b.actionId === actionId && b.target.owner === 'opponent') return true;
      }
    }
  }
  return false;
}

/**
 * `BLOCK_ACTION{DRAW_OR_ADD_OUTSIDE_GROW_DRAW_PHASE_OWN_TURN}`（§5.3 `O-125`）＝
 * 「対戦相手は**自分のターンの間**、グロウフェイズとドローフェイズ以外でカードを引いたり
 * カードを手札に加えることができない」（`WX05-022-E1`【常】・live 母集団1枚）。
 *
 * 🔴**2026-08-28 まで消費地点がゼロの死にフラグだった**＝parser は `DRAW_OUTSIDE_DRAW_PHASE` を
 * 生成していたが engine の誰も読んでおらず、**何も禁止していなかった**（兄弟枝の
 * `DRAW_OR_ADD_TO_HAND_BY_EFFECT` は `execDraw`／`execTransferToHand` で消費済み）。
 *
 * 原文の3条件をすべて見る：
 *  ①宣言者（`WX05-022` の持ち主）の**対戦相手**が引く／手札に加える側であること
 *  ②**引く側自身のターン**であること（相手ターン中の効果ドローは止まらない）
 *  ③フェイズが**グロウ／ドロー以外**であること
 *
 * ⚠**フェイズ／ターンが不明な経路では止めない**（`currentPhase`・`isOwnerTurn` は ExecCtx で任意）。
 *   engine の他のフェイズ機構と同じく「不明なら成立させない側へ倒す」＝渡し忘れが**過剰な禁止**に化けない。
 */
function isHandGainBlockedOutsideGrowDrawPhase(owner: Owner, ctx: ExecCtx): boolean {
  if (ctx.isOwnerTurn === undefined || ctx.currentPhase === undefined) return false;
  // 引く側から見たターン／宣言者は「引く側の対戦相手」。
  const drawerIsOwner = owner === 'self';
  const isDrawerTurn = drawerIsOwner ? ctx.isOwnerTurn : !ctx.isOwnerTurn;
  if (!isDrawerTurn) return false;
  if (ctx.currentPhase === 'GROW' || ctx.currentPhase === 'DRAW') return false;
  const drawerState = ownerState(owner, ctx);
  const blockerState = ownerState(drawerIsOwner ? 'opponent' : 'self', ctx);
  return hasContinuousBlockOnOpponent(
    blockerState, drawerState, !isDrawerTurn, ctx, 'DRAW_OR_ADD_OUTSIDE_GROW_DRAW_PHASE_OWN_TURN',
  );
}

/**
 * 🆕2026-12-06（§5.8 `WX05-022-E1` の照合）＝**そのプレイヤーがいま手札を増やせない理由**（増やせるなら `null`）。
 *  - `DRAW_OR_ADD_TO_HAND_BY_EFFECT`（`WXK10-010`①「このターン、対戦相手は**自分の効果によって**、カードを引いたり
 *    カードを手札に加えることができない」）＝**効果の持ち主自身（`self`）の手札だけ**。こちらの効果で相手に引かせるのは止めない。
 *    🔴旧 `execDraw`／`execTransferToHand` は引く側の封じだけを見ており、自分の効果で相手に引かせても止めていた。
 *  - `WX05-022-E1`【常】＝誰の効果でも止める（公式 FAQ＝サルベージは何もせず、デッキから探したカードはデッキに戻る）。
 */
function handGainBlockReason(side: Owner, ctx: ExecCtx): string | null {
  if (side === 'self' && ownerState('self', ctx).blocked_actions?.includes('DRAW_OR_ADD_TO_HAND_BY_EFFECT')) {
    return '効果で手札に加えることは封じられている';
  }
  if (isHandGainBlockedOutsideGrowDrawPhase(side, ctx)) return 'グロウフェイズとドローフェイズ以外ではカードを手札に加えられない';
  return null;
}

/**
 * 🆕2026-12-06（§5.8 `WX05-022-E1`）＝**画面のコスト判定から引く版**＝`my` がいま手札に加えられないか。
 *   「ライフクロスを手札に加える」「【トラップ】を手札に加える」「このシグニを手札に戻す」**コスト**は払えない＝その能力は使えない
 *   （払えないコストは払えない＝支払いの途中で止める形にしない）。`isMyTurn` が不明なら止めない（engine と同じ既定）。
 */
export function isHandGainBlockedForCost(p: {
  my: PlayerState; op: PlayerState; isMyTurn: boolean | undefined; phase: string | undefined;
  cardMap: ExecCtx["cardMap"]; effectsMap: Map<string, CardEffect[]>;
}): boolean {
  const ctx = { ownerState: p.my, otherState: p.op, isOwnerTurn: p.isMyTurn, currentPhase: p.phase,
    cardMap: p.cardMap, effectsMap: p.effectsMap, logs: [] } as unknown as ExecCtx;
  return handGainBlockReason('self', ctx) !== null;
}

/** カードが before でどこにあったかを探して、after でそこへ戻す（見つからなければ `null`）。 */
function restoreCardFromHand(x: string, before: PlayerState, after: PlayerState): PlayerState | null {
  const hand = after.hand.filter(n => n !== x);
  const listKeys = ['deck', 'trash', 'energy', 'life_cloth', 'lrig_trash', 'excluded'] as const;
  for (const k of listKeys) {
    const src = (before as unknown as Record<string, string[] | undefined>)[k];
    const i = src?.indexOf(x) ?? -1;
    if (i < 0) continue;
    const cur = [...((after as unknown as Record<string, string[] | undefined>)[k] ?? [])];
    cur.splice(Math.min(i, cur.length), 0, x);
    return { ...after, hand, [k]: cur };
  }
  // 場のシグニ（重なりごと）＝ゾーンが空いていればゾーンの状態ごと元へ戻し、一緒に動いた下のカードも引き戻す。
  const zi = before.field.signi.findIndex(z => !!z?.includes(x));
  if (zi >= 0) {
    const stack = before.field.signi[zi] ?? [];
    const curZone = after.field.signi[zi];
    if (curZone && curZone.length > 0) {
      const signi = after.field.signi.map((z, i) => (i === zi ? [...(z ?? []), x] : z));
      return { ...after, hand, field: { ...after.field, signi } };
    }
    const others = new Set(stack.filter(n => n !== x));
    const field: Record<string, unknown> = { ...after.field };
    for (const [k, v] of Object.entries(before.field)) {
      if (!k.startsWith('signi') || !Array.isArray(v)) continue;
      const arr = [...((after.field as unknown as Record<string, unknown[]>)[k] ?? v.map(() => null))];
      arr[zi] = v[zi];
      field[k] = arr;
    }
    const strip = (arr: string[]) => arr.filter(n => !others.has(n));
    return { ...after, hand: strip(hand), trash: strip(after.trash), energy: strip(after.energy), field: field as unknown as PlayerState['field'] };
  }
  if (before.field.cheer === x && !after.field.cheer) {
    return { ...after, hand, field: { ...after.field, cheer: x } };
  }
  return null;
}

/**
 * 🆕2026-12-06（§5.8 `WX05-022-E1`）＝**手札に加えることができない間に手札へ入ったカードを元の場所へ戻す**（1か所の関門）。
 *  🔴旧＝封じを見るのが `execDraw`／`execTransferToHand` の2か所だけ＝**探して手札に加える・公開して手札に加える・
 *  バウンス・見て手札に加える**ほか 463効果（`behaviorAudit --variants cmr` 実測）が素通りしていた。
 *  ⚠封じは**処理の前後どちらでも掛かっているときだけ**＝「《Ｃ・Ｍ・Ｒ》を手札に戻す。カードを２枚引く」（公式 FAQ）は、
 *    手札に戻した段で封じが消えているので引ける（`SEQUENCE` の外側の関門は後の盤面で外れる）。
 */
/** `side` の場の付与キーワードのうち、いま有効なもの（能力を失った札の分を除く＝`aliveKeywordGrants`）。 */
function aliveGrantsIn(side: 'self' | 'opponent', ctx: ExecCtx): ReturnType<typeof aliveKeywordGrants> {
  const ownerTurn = ctx.isOwnerTurn ?? true;
  return side === 'self'
    ? aliveKeywordGrants(ctx.ownerState, ctx.otherState, ownerTurn, ctx.effectsMap ?? new Map(), ctx.cardMap)
    : aliveKeywordGrants(ctx.otherState, ctx.ownerState, !ownerTurn, ctx.effectsMap ?? new Map(), ctx.cardMap);
}

function enforceHandGainBlock(ctx: ExecCtx, result: ExecResult): ExecResult {
  let out = result;
  for (const side of ['self', 'opponent'] as const) {
    const before = side === 'self' ? ctx.ownerState : ctx.otherState;
    const after = side === 'self' ? out.ownerState : out.otherState;
    if (after.hand.length === 0) continue;
    const had = new Set(before.hand);
    const gained = after.hand.filter(n => !had.has(n));
    if (gained.length === 0) continue;
    const reason = handGainBlockReason(side, ctx);
    if (!reason) continue;
    if (!handGainBlockReason(side, { ...ctx, ownerState: out.ownerState, otherState: out.otherState })) continue;
    let st = after;
    for (const x of gained) st = restoreCardFromHand(x, before, st) ?? st;
    const removed = new Set(gained.filter(x => !st.hand.includes(x)));
    if (removed.size === 0) continue;
    out = {
      ...out,
      ...(side === 'self' ? { ownerState: st } : { otherState: st }),
      logs: [...out.logs, reason],
      ...(out.lastProcessedCards ? { lastProcessedCards: out.lastProcessedCards.filter(n => !removed.has(n)) } : {}),
    } as ExecResult;
  }
  return out;
}

/** カード x を state のどの置き場からも取り除く（場のゾーンは x が来たことでできた変化ごと元へ戻す）。 */
function stripCardEverywhere(x: string, st: PlayerState, before: PlayerState): PlayerState {
  let out: PlayerState = st;
  const rec = out as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(rec)) {
    if (Array.isArray(v) && v.includes(x) && v.every(e => typeof e === 'string')) out = { ...out, [k]: (v as string[]).filter(e => e !== x) };
  }
  const zi = out.field.signi.findIndex(z => !!z?.includes(x));
  if (zi >= 0) {
    const field: Record<string, unknown> = { ...out.field };
    const rest = (out.field.signi[zi] ?? []).filter(e => e !== x);
    if (rest.length === 0) {
      // x だけで占めたゾーン＝ゾーンの状態ごと処理前へ戻す
      for (const [k, v] of Object.entries(before.field)) {
        if (!k.startsWith('signi') || !Array.isArray(v)) continue;
        const arr = [...((out.field as unknown as Record<string, unknown[]>)[k] ?? v.map(() => null))];
        arr[zi] = v[zi];
        field[k] = arr;
      }
    } else {
      field.signi = out.field.signi.map((z, i) => (i === zi ? rest : z));
    }
    out = { ...out, field: field as unknown as PlayerState['field'] };
  }
  // 場のそれ以外の置き場（ルリグ・アシスト・ビートゾーン・下に付いたカード・チャーム・単独の置き場）
  const f2: Record<string, unknown> = { ...out.field };
  let touched = false;
  for (const [k, v] of Object.entries(f2)) {
    if (k === 'signi') continue;
    if (v === x) { f2[k] = null; touched = true; continue; }
    if (!Array.isArray(v)) continue;
    if (v.includes(x)) {
      // 文字列だけの配列は取り除く／ゾーン位置つき（null を含む）は位置を保って null にする
      f2[k] = v.every(z => typeof z === 'string') ? v.filter(z => z !== x) : v.map(z => (z === x ? null : z));
      touched = true; continue;
    }
    if (v.some(e => Array.isArray(e) && e.includes(x))) {
      f2[k] = v.map(e => (Array.isArray(e) ? e.filter(z => z !== x) : e)); touched = true;
    }
  }
  if (touched) out = { ...out, field: f2 as unknown as PlayerState['field'] };
  return out;
}

/**
 * 🆕2026-12-06（§5.8 `WX12-023`）＝「対戦相手のトラッシュとルリグトラッシュにあるカードは…**効果を受けない**」の関門。
 *   保護されたトラッシュ／ルリグトラッシュから効果で出ていったカードを元の位置へ戻す（`executeAction` の出口・`enforceHandGainBlock` と同じ形）。
 *   🔴旧＝この【常】はトラッシュから動かす候補の1本（`movableTrashCandidates`）でしか止まらず、`trashCandidates` を直接呼ぶ処理
 *   （場に出す等）と、**ルリグトラッシュを読む数十のハンドラすべて**が素通りだった。
 *   ⚠コスト（`OPTIONAL_COST` の葉）は効果ではない＝呼び出し側が外す。⚠リフレッシュは `executeAction` の外（`applyRefreshOnDone`）。
 */
function enforceTrashImmunity(ctx: ExecCtx, result: ExecResult): ExecResult {
  let out = result;
  for (const side of ['self', 'opponent'] as const) {
    const before = side === 'self' ? ctx.ownerState : ctx.otherState;
    const declBefore = side === 'self' ? ctx.otherState : ctx.ownerState;
    const declAfter = side === 'self' ? out.otherState : out.ownerState;
    const left: { x: string; zone: 'trash' | 'lrig_trash'; i: number }[] = [];
    const afterHolder = side === 'self' ? out.ownerState : out.otherState;
    for (const zone of ['trash', 'lrig_trash'] as const) {
      const now = new Set(afterHolder[zone] ?? []);
      (before[zone] ?? []).forEach((x, i) => { if (!now.has(x)) left.push({ x, zone, i }); });
    }
    if (left.length === 0) continue;
    if (!isTrashImmuneByOpponent(declBefore, ctx.cardMap, ctx.effectsMap)) continue;
    if (!isTrashImmuneByOpponent(declAfter, ctx.cardMap, ctx.effectsMap)) continue;
    let own = out.ownerState, oth = out.otherState;
    for (const { x, zone, i } of left) {
      own = stripCardEverywhere(x, own, ctx.ownerState);
      oth = stripCardEverywhere(x, oth, ctx.otherState);
      const holder = side === 'self' ? own : oth;
      const arr = [...(holder[zone] ?? [])];
      arr.splice(Math.min(i, arr.length), 0, x);
      if (side === 'self') own = { ...own, [zone]: arr }; else oth = { ...oth, [zone]: arr };
    }
    const back = new Set(left.map(l => l.x));
    out = {
      ...out, ownerState: own, otherState: oth,
      logs: [...out.logs, 'トラッシュとルリグトラッシュにあるカードは効果を受けない'],
      ...(out.lastProcessedCards ? { lastProcessedCards: out.lastProcessedCards.filter(n => !back.has(n)) } : {}),
    } as ExecResult;
  }
  return out;
}

/**
 * 🆕2026-12-06（§5.8 `WX13-029-E1`②④）＝「このターン、あなたのシグニは〜」の関門（効果の出口）。
 *   ②`signi_bounce_blocked_this_turn`＝**誰の効果でも**場から手札へ戻らない（レゾナは「代わりにルリグデッキ」へも行かない＝FAQ）。
 *     場から手札（レゾナはルリグデッキ）へ動いたシグニを、そのゾーンの重なりごと元へ戻す。
 *   ④`signi_down_by_opp_blocked_this_turn`＝**対戦相手の効果で**新たにダウンしたシグニを起こす（自分の効果ではダウンする）。
 *   フラグは解決の前後とも立っているときだけ効く（その効果自身が立てた回は効かない）。
 */
function enforceTurnSigniLocks(ctx: ExecCtx, result: ExecResult): ExecResult {
  let out = result;
  for (const side of ['self', 'opponent'] as const) {
    const before = side === 'self' ? ctx.ownerState : ctx.otherState;
    const after = () => (side === 'self' ? out.ownerState : out.otherState);
    const put = (st: PlayerState) => { out = side === 'self' ? { ...out, ownerState: st } : { ...out, otherState: st }; };
    // ② 場から手札へ戻らない
    if (before.signi_bounce_blocked_this_turn && after().signi_bounce_blocked_this_turn) {
      const back: string[] = [];
      before.field.signi.forEach((stack, zi) => {
        const x = stack?.at(-1);
        if (!x) return;
        const a = after();
        if (a.field.signi.some(z => z?.includes(x))) return;
        const isResona = isResonaType(cardOf(ctx.cardMap, x)?.Type);
        const wentHand = a.hand.includes(x) && !before.hand.includes(x);
        const wentLrigDeck = isResona && (a.lrig_deck ?? []).includes(x) && !(before.lrig_deck ?? []).includes(x);
        if (!wentHand && !wentLrigDeck) return;
        if (a.field.signi[zi]?.length) return; // ゾーンに別のカードが入った＝戻せない
        let own = out.ownerState, oth = out.otherState;
        for (const c of stack ?? []) {
          own = stripCardEverywhere(c, own, ctx.ownerState);
          oth = stripCardEverywhere(c, oth, ctx.otherState);
        }
        out = { ...out, ownerState: own, otherState: oth };
        const st = after();
        const field: Record<string, unknown> = { ...st.field };
        for (const [k, v] of Object.entries(before.field)) {
          if (!k.startsWith('signi') || !Array.isArray(v)) continue;
          const arr = [...((st.field as unknown as Record<string, unknown[]>)[k] ?? v.map(() => null))];
          arr[zi] = v[zi];
          field[k] = arr;
        }
        put({ ...st, field: field as unknown as PlayerState['field'] });
        back.push(x);
      });
      if (back.length) {
        const set = new Set(back);
        out = {
          ...out, logs: [...out.logs, 'このターン、シグニは場から手札に戻らない'],
          ...(out.lastProcessedCards ? { lastProcessedCards: out.lastProcessedCards.filter(n => !set.has(n)) } : {}),
        } as ExecResult;
      }
    }
    // ④ 対戦相手の効果によってダウンしない（効果の持ち主＝ctx.ownerState の対面だけ）
    if (side === 'opponent' && before.signi_down_by_opp_blocked_this_turn && after().signi_down_by_opp_blocked_this_turn) {
      const a = after();
      const downs = [...(a.field.signi_down ?? [false, false, false])];
      let changed = false;
      before.field.signi.forEach((stack, zi) => {
        const x = stack?.at(-1);
        if (!x || a.field.signi[zi]?.at(-1) !== x) return;
        if ((before.field.signi_down?.[zi] ?? false) || !downs[zi]) return;
        downs[zi] = false; changed = true;
      });
      let st: PlayerState = changed ? { ...a, field: { ...a.field, signi_down: downs } } : a;
      if (!before.field.cheer_down && st.field.cheer_down) { st = { ...st, field: { ...st.field, cheer_down: false } }; changed = true; }
      if (changed) {
        put({ ...st, signi_downed_this_turn: before.signi_downed_this_turn });
        out = { ...out, logs: [...out.logs, 'このターン、シグニは対戦相手の効果によってダウンしない'] };
      }
    }
    // ⑤ このターン、センタールリグとシグニはアップしない（`WXK10-012-E1`①・誰の効果でも）
    if (before.lrig_signi_up_blocked_this_turn && after().lrig_signi_up_blocked_this_turn) {
      const a = after();
      const downs = [...(a.field.signi_down ?? [false, false, false])];
      let changed = false;
      before.field.signi.forEach((stack, zi) => {
        const x = stack?.at(-1);
        if (!x || a.field.signi[zi]?.at(-1) !== x) return;
        if (!(before.field.signi_down?.[zi] ?? false) || downs[zi]) return;
        downs[zi] = true; changed = true;
      });
      let st: PlayerState = changed ? { ...a, field: { ...a.field, signi_down: downs } } : a;
      if (before.field.cheer_down && !st.field.cheer_down && before.field.cheer === st.field.cheer) {
        st = { ...st, field: { ...st.field, cheer_down: true } }; changed = true;
      }
      if (before.field.lrig_down && !st.field.lrig_down && before.field.lrig.at(-1) === st.field.lrig.at(-1)) {
        st = { ...st, field: { ...st.field, lrig_down: true } }; changed = true;
      }
      if (changed) {
        put(st);
        out = { ...out, logs: [...out.logs, 'このターン、センタールリグとシグニはアップしない'] };
      }
    }
  }
  return out;
}

/**
 * 🆕2026-12-06（§5.8 `WX14-023-E2`・`WX13-029-E1`③）＝「新たに能力を得られない」の関門（効果の出口・対話の答えの出口）。
 *   ③（`ability_gain_blocked_this_turn`）＝発生源を問わない／ヴェルサ＝そのシグニの持ち主自身の効果のとき（公式FAQ③）。
 *   🔴旧＝`GRANT_KEYWORD` の相手側の候補でしか見ておらず、`GRANT_EFFECT`・自分のシグニへの付与・場全体の付与は素通り、
 *     しかもヴェルサは向きが逆（ヴェルサを持つ側の効果を止めていた）。
 *   🔴2026-12-22（ユーザー裁定・公式FAQ WX11-038・`O-604`）＝「【常】：アタックできない。」「【常】：バニッシュされない。」・耐性を**得る**のも止める。
 *     旧＝その2語と `GRANT_PROTECTION`・STUB での付与（`WD21-007` ほか）・対象を選んだ後の付与は素通り。
 *     能力ではない制限（`NON_ABILITY_STAMP`／`notAbility`）と内部印は止めない。**増えた分だけ**を戻す＝消えた付与は戻さない。
 */
function enforceAbilityGainBlock(ctx: ExecCtx, result: ExecResult): ExecResult {
  const em = ctx.effectsMap ?? new Map<string, CardEffect[]>();
  const ownerTurn = ctx.isOwnerTurn ?? true;
  let out = result;
  const isSigniKey = (k: string) => {
    const t = cardOf(ctx.cardMap, k)?.Type;
    return isSigniType(t);
  };
  for (const side of ['self', 'opponent'] as const) {
    const holderB = side === 'self' ? ctx.ownerState : ctx.otherState;
    const otherB = side === 'self' ? ctx.otherState : ctx.ownerState;
    const holderA = side === 'self' ? out.ownerState : out.otherState;
    const otherA = side === 'self' ? out.otherState : out.ownerState;
    const holderTurn = side === 'self' ? ownerTurn : !ownerTurn;
    const allBlocked = isAllSigniAbilityGainBlocked(holderB, otherB, side === 'self', holderTurn, ctx.cardMap, em)
      && isAllSigniAbilityGainBlocked(holderA, otherA, side === 'self', holderTurn, ctx.cardMap, em);
    // 🆕2026-12-22（§5.3 `O-605`）＝「対戦相手の効果によって能力を得られない」シグニ（`WXEX2-49` ほか）も同じ出口で見る
    //   （旧＝キーワードの付与だけが見ていて、効果文の付与 `GRANT_EFFECT` は素通りだった）。
    const protectedNums = new Set(side === 'opponent' ? ctx.otherAbilityGainProtectedNums ?? [] : []);
    if (!allBlocked && protectedNums.size === 0) continue;
    let st: PlayerState = holderA;
    let changed = false;
    for (const key of ['keyword_grants', 'keyword_grants_until_opp_turn', 'granted_effects', 'granted_effects_until_opp_turn'] as const) {
      const b = (holderB[key] ?? {}) as Record<string, unknown[]>;
      const a = (holderA[key] ?? {}) as Record<string, unknown[]>;
      const next: Record<string, unknown[]> = { ...a };
      let keyChanged = false;
      for (const k of Object.keys(a)) {
        if (a[k] === b[k] || !(allBlocked ? isSigniKey(k) : protectedNums.has(k))) continue;
        const had = new Set((b[k] ?? []).map(x => JSON.stringify(x)));
        const keep = a[k].filter(x => had.has(JSON.stringify(x)) || (typeof x === 'string'
          && !isAbilityGrant(holderA, key as 'keyword_grants' | 'keyword_grants_until_opp_turn', k, x)));
        if (keep.length === a[k].length) continue;
        if (keep.length === 0) delete next[k]; else next[k] = keep;
        keyChanged = true;
      }
      if (keyChanged) { st = { ...st, [key]: next } as PlayerState; changed = true; }
    }
    if (allBlocked) for (const key of ['field_grants_active', 'field_grants_next_turn', 'field_grants_next_opp_turn', 'field_grants_after_next_turn'] as const) {
      const hadF = new Set((holderB[key] ?? []).map(g => JSON.stringify(g)));
      const keepF = holderA[key]?.filter(g => g.kind !== 'keyword' || g.notAbility || hadF.has(JSON.stringify(g)));
      if (keepF && keepF.length !== holderA[key]!.length) { st = { ...st, [key]: keepF.length ? keepF : undefined } as PlayerState; changed = true; }
    }
    if (!changed) continue;
    out = (side === 'self' ? { ...out, ownerState: st } : { ...out, otherState: st }) as ExecResult;
    out = { ...out, logs: [...out.logs, 'シグニは新たに能力を得られない'] };
  }
  return out;
}

function execDraw(a: DrawAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  // BLOCK_ACTION 'DRAW_OR_ADD_TO_HAND_BY_EFFECT'（WXK10-010①「このターン、対戦相手は自分の効果によって
  //   カードを引いたりカードを手札に加えることができない」）＝**効果によるドロー**を封じる。
  //   ドローフェイズの通常ドローは drawCards 経由でここを通らないので影響しない。
  // §5.3 O-125／`WXK10-010`①：引けない間は何もしない（理由は `handGainBlockReason`＝`enforceHandGainBlock` と同じ1本）。
  {
    const blockedWhy = handGainBlockReason(a.owner, ctx);
    if (blockedWhy) return done(addLog(ctx, blockedWhy));
  }
  // untilHandCount: 手札が N 枚になるまで（差の分だけ）引く。N 枚以上なら引かない（WX05-003）
  // addLastProcessedCount: 直前の選択枚数（捨てた枚数等）を count に加算（VARIABLE_DISCARD_AND_DRAW 用）
  // perLastProcessedLevel: 直前に公開/処理したカードのレベル合計 × count 分を引く
  //   （「公開したシグニのレベル１につきカードを１枚引く」WD21-001-E2＝REVEAL_AND_PICK の then）
  //   🆕2026-12-23（公式FAQ `WD21-001`）＝レベルの読み替えができる札（《チドウ》）は、どのレベルとして数えるかを選ぶ。
  if (a.perLastProcessedLevel && ctx.lastProcessedCards?.length === 1) {
    const refPL = cardOf(ctx.cardMap, ctx.lastProcessedCards[0]);
    if (refPL?.levelAliases?.length) {
      const lvs = [...new Set([parseInt(refPL.Level ?? '', 10), ...refPL.levelAliases])].filter(Number.isFinite).sort((x, y) => y - x);
      return needsInteraction(addLog(ctx, `${refPL.CardName}をどのレベルとして扱うか選ぶ`), {
        type: 'CHOOSE', count: 1,
        options: lvs.map(lv => ({ id: `level_as_${lv}`, label: `レベル${lv}として扱う`, available: true,
          action: { ...a, perLastProcessedLevel: undefined, count: resolveCountRef(a.count, ctx, a.countFromZone) * lv } as EffectAction })),
      });
    }
  }
  const perLevelSum = a.perLastProcessedLevel
    ? (ctx.lastProcessedCards ?? []).reduce((sum, n) => sum + (fieldLevelOf(n, ctx.ownerState, ctx.otherState, ctx.cardMap) || 0), 0)
    : 0;
  const count = a.untilHandCount !== undefined
    ? Math.max(0, a.untilHandCount - state.hand.length)
    : a.perLastProcessedLevel
    ? resolveCountRef(a.count, ctx, a.countFromZone) * perLevelSum
    : resolveCountRef(a.count, ctx, a.countFromZone) + (a.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
  // 🆕`maxCount`＝原文が書いているドロー上限（§5.3 `O-162`・「各プレイヤーは最大５枚までしかカードを引くことができない」）。
  // ⚠デッキ残量による切り詰め（下の `canDraw`）とは別軸なので、先にここで上限を掛ける。
  const cappedCount = a.maxCount !== undefined ? Math.min(count, a.maxCount) : count;
  const canDraw = Math.min(cappedCount, state.deck.length);
  const s: PlayerState = {
    ...state,
    hand: [...state.hand, ...state.deck.slice(0, canDraw)],
    deck: state.deck.slice(canDraw),
    // このターンに効果で引いた累計枚数（CARDS_DRAWN_BY_EFFECT 条件用）。ドローフェイズのドローは drawCards 経由でここを通らない。
    cards_drawn_by_effect_this_turn: (state.cards_drawn_by_effect_this_turn ?? 0) + canDraw,
    cards_drawn_this_attack_phase: (state.cards_drawn_this_attack_phase ?? 0) + canDraw,
    // このドローの原因カード（drawBySourceStory 判定用）。実際に引いた場合のみ更新。collectDrawTriggers が
    // cards_drawn_by_effect_this_turn の増加を検出した直後に読むため、ここで上書きすれば常に最新の原因が反映される。
    last_effect_draw_source: canDraw > 0 ? ctx.sourceCardNum : state.last_effect_draw_source,
    // このドローがドロー側自身の効果か（a.owner==='self'＝効果元＝ドロー側）。相手にドローさせた（a.owner==='opponent'）
    // 場合は false。ON_DRAW any_opp「対戦相手が自分の効果で引いたとき」（PR-423）の発生源プレイヤー限定に使う。
    last_draw_by_own_effect: canDraw > 0 ? (a.owner === 'self') : state.last_draw_by_own_effect,
  };
  // リフレッシュはここでは行わず、効果解決後（result.done）の applyRefreshOnDone に集約する
  // （ルール：効果解決中はデッキ0のまま可能な限り解決し、その後リフレッシュ）。
  // R6-1 I4（2026-09-16）＝ログは**実際に引いた枚数**（デッキが足りないと要求枚数と食い違っていた・約280効果）。
  return done(addLog(setOwnerState(a.owner, s, ctx), `${canDraw}枚ドロー`));
}

/**
 * 場のカードが**いま宣言している**能力（印字＋付与2ストアの3軸）。
 *
 * ⚠離場置換の宣言走査は 2026-08-11（続き432）まで**印字（`CardData.effects`）だけ**を見ていた＝
 *   同じ【常】を `GRANT_EFFECT` で付与するカードが出た瞬間に**無言で落ちる**状態だった
 *   （`signiDamageGate.ts` のコメントに書いてある罠と同じ）。現状 live に付与するカードは 0 件なので
 *   挙動は変わらないが、走査軸を先に揃えておく。
 */
function declaredContinuousEffects(
  cardNum: string,
  state: PlayerState,
  cardMap: Map<string, import('../types').CardData>,
): CardEffect[] {
  const base = getCardNum(cardNum);
  const card = cardOf(cardMap, cardNum);   // 別のカードになった個体は、変わった後のカードの能力
  // ⚠付与ストアのキーは**書き手が instance 付きの CardNum を使う**ことがある（`GRANT_EFFECT` の
  //   `geGranted[cardNum]`）。base だけで引くと、instance を持つ個体への付与が黙って読めない。
  const grantKeys = base === cardNum ? [base] : [cardNum, base];
  return [
    ...(card?.effects ?? []),
    ...grantedEffectsOf(state, grantKeys[0]),   // 🆕2026-10-24＝付与ぶんは `grantedEffectsOf` で読む（「能力を失う」「効果で得た能力を失う」を反映する唯一の入口）（instance と base の両方を引く）
  ];
}

// 効果離場の powerReduction 身代わり（WX06-019 シロナクジ型）:
// victim owner の場に「あなたの他の＜X＞が対戦相手の効果で場を離れる場合、代わりにこのシグニのパワーを-N」を
// CONTINUOUS BANISH_SUBSTITUTE{substituteCost.powerReduction} で宣言するカード(protector)があり、
// victim がその trigger フィルタに合致すれば、victim を残し protector のパワーを -N する身代わりを返す。
// 「してもよい」は自動適用（pause/resume を伴わない決定論的な近似。バトル経路の対話本実装とは別経路）。
function findEffectLeavePowerReductionSubstitute(
  victimNum: string,
  victimState: PlayerState,
  cardMap: Map<string, import('../types').CardData>,
): { protectorNum: string; reduction: number } | null {
  // 🔴**§5.3 `O-276`（2026-09-08）＝`getCardNum` を通す。** 旧実装は `cardMap.get(victimNum)` で
  //   **instance id（`WX01-043#2`）を base 化していなかった**＝同名2体目以降が victim のとき
  //   `victimCard` が `undefined` になり、`matchesFilter` が false へ倒れて**無言で身代わりが出ない**。
  //   場に同名シグニが並ぶのは普通の盤面なので、実戦では守れない機会が恒常的にあった。
  //   ⚠この取り違えは同族の他の victim 参照（`applyEffectLeaveLrigAbilitySubstitute` の `baseNum`／
  //     `collectBanishSubstitutes` の `baseNum`）では既に base 化されている＝**ここだけ漏れていた**。
  const victimCard = cardOf(cardMap, victimNum);
  for (const stack of fieldSigniStacks(victimState)) {
    const top = stack?.at(-1);
    if (!top || top === victimNum) continue; // 「他の」＝victim自身は除外
    for (const eff of declaredContinuousEffects(top, victimState, cardMap)) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'BANISH_SUBSTITUTE') continue;
      const ba = eff.action as import('../types/effects').BanishSubstituteAction;
      if (!ba.substituteCost.powerReduction) continue;
      if (ba.trigger.owner !== 'self') continue;
      if (!matchesFilter(victimCard, ba.trigger.filter)) continue;
      return { protectorNum: top, reduction: ba.substituteCost.powerReduction };
    }
  }
  return null;
}

/**
 * 相手効果による場離れを、場のシグニが宣言する powerReduction で置換する。
 * owner 省略時の挙動を変えないため、ctx から見た opponent の場離れだけを対象にする。
 */
export function applyEffectLeavePowerReductionSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  if (!fieldSigniStacks(state).some(stack => stack?.at(-1) === victimNum)) return { ctx, replaced: false };
  const sub = findEffectLeavePowerReductionSubstitute(victimNum, state, ctx.cardMap);
  if (!sub) return { ctx, replaced: false };
  const mods = [...(state.temp_power_mods ?? []), { cardNum: sub.protectorNum, delta: -sub.reduction }];
  return {
    ctx: addLog(setOwnerState(victimOwner, { ...state, temp_power_mods: mods }, ctx),
      `${cardOf(ctx.cardMap, sub.protectorNum)?.CardName ?? sub.protectorNum}のパワー-${sub.reduction}で${cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum}の場離れを身代わり`),
    replaced: true,
  };
}

/**
 * 相手効果による場離れを、被害側ルリグに付与された「代わりにこの能力を失う」で1回だけ置換する。
 * 該当する付与 CardEffect そのものだけを長期ストアから除き、他の付与能力と同時付与の POWER_SET は残す。
 */
export function applyEffectLeaveLrigAbilitySubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const victim = cardOf(ctx.cardMap, victimNum);
  const victimZone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  const stores = [
    'lrig_granted_auto_effects_until_opp_turn',
    'lrig_granted_auto_effects',
  ] as const;
  for (const key of stores) {
    const effects = state[key] ?? [];
    const index = effects.findIndex(effect => {
      const action = effect.action as import('../types/effects').StubAction;
      const filter = action.leaveVictimFilter;
      const { crossState: _cross, ...cardFilter } = filter ?? {};
      return effect.effectType === 'CONTINUOUS'
        && action.type === 'STUB'
        && action.id === 'EFFECT_LEAVE_PREVENT_LOSE_LRIG_ABILITY'
        // 🆕2026-12-14＝クロス状態は盤面から（`field.cross_state` は対戦の流れで書かれない）。
        && (filter?.crossState === undefined || isCrossZone(state, victimZone, ctx.cardMap) === filter.crossState)
        && matchesFilter(victim, cardFilter);
    });
    if (index < 0) continue;
    const kept = effects.filter((_, i) => i !== index);
    const nextState = { ...state, [key]: kept.length > 0 ? kept : undefined };
    return {
      ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
        `${victim?.CardName ?? victimNum}の場離れをルリグ付与能力の喪失で置換`),
      replaced: true,
    };
  }
  return { ctx, replaced: false };
}

/**
 * 相手効果による場離れを、**そのシグニ自身**が宣言する
 * 「代わりに（ターン終了時まで、）この能力を失う」で置換する（§6.4 O-10・続き507）。
 *
 * `applyEffectLeaveLrigAbilitySubstitute`（ルリグ付与ストア版）の**シグニ自身版**。
 * 対象は `WX25-P3-055-E2`（印刷【常】《相手ターン》）と `WX25-P2-071-E1` が付与する
 * 【常】（`thenDown`＝「そうした場合、このシグニをダウンする」）。
 *
 * 🔑**失うのは「この効果1つ」だけ**＝`lost_ability_effect_ids_this_turn`（効果単位）に刻む。
 *   `abilities_removed`（カード単位・全能力）で表すと `WX25-P3-055` の E1（パワー＋3000）と
 *   E3（ターン終了時の手札戻し）まで巻き添えで消える＝原文にない過剰。
 * ⚠**同じ効果で2回目は置換しない**＝刻んだ effectId を毎回先に見る（見ないと
 *   「ターン中は何度でも場を離れない」＝無敵になる）。
 * ⚠`victimOwner === 'opponent'` ガードは他3本と同じ＝原文の「**対戦相手の**効果によって」。
 */
export function applyEffectLeaveSelfAbilitySubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  // `checkActiveCondition` の isOwnerTurn は**victim オーナー視点**。ctx.isOwnerTurn は効果主視点なので反転する
  // （`collectEffectBanishSubstituteChoices` と同じ規約）。
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  const lost = state.lost_ability_effect_ids_this_turn ?? [];
  for (const eff of declaredContinuousEffects(victimNum, state, ctx.cardMap)) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.id !== 'EFFECT_LEAVE_PREVENT_LOSE_SELF_ABILITY') continue;
    if (lost.includes(eff.effectId)) continue;
    if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, victimNum)) continue;
    const down = [...(state.field.signi_down ?? [false, false, false])] as boolean[];
    if (act.leaveLoseSelfAbility?.thenDown) down[zone] = true;
    const nextState: PlayerState = {
      ...state,
      lost_ability_effect_ids_this_turn: [...lost, eff.effectId],
      ...(act.leaveLoseSelfAbility?.thenDown ? { field: { ...state.field, signi_down: down as [boolean, boolean, boolean] } } : {}),
    };
    const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
    return {
      ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
        `${name}の場離れをこの能力の喪失で置換${act.leaveLoseSelfAbility?.thenDown ? '（そうした場合ダウン）' : ''}`),
      replaced: true,
    };
  }
  return { ctx, replaced: false };
}

/**
 * 相手効果による場離れを、**任意コストを払って**「この能力を失う」で置換する（§6.4 O-10・続き511）。
 *
 * 上の `applyEffectLeaveSelfAbilitySubstitute` の**コスト付き**版
 * （`WX25-P2-059-E1`／`WX26-CP1-047-E1`／`WXDi-CP02-056-E1`＝原文 regex でちょうど3効果）。
 *
 * 🔑**victim（守られる側）と宣言元（能力を失う側）は別**＝原文は「あなたの〈filter〉のシグニ１体が…
 *   **この**シグニはこの能力を失う」。victim は `victimFilter` で絞り、失効させるのは**宣言元の effectId**。
 * ⚠**払うのは victim のオーナー**＝ctx から見た `otherState`（`victimOwner==='opponent'` ガードは他軸と同じ）。
 *   `optionalCostPaySteps`／`canAffordOptionalCostSpec` は `ownerState` 固定で視点が合わないので使わず、
 *   `selectOptionalCostEnergy`（state 非依存）で**同期的に**払う。
 * ⚠原文は「支払っ**てもよい**」＝`kind:'optional'`。engine の現行 policy はこれを自動適用する
 *   （`discardSpell`／`trashStackSpell` と同じ決定論的近似）。対話 policy が入れば選択肢として出る。
 */
export function applyEffectLeavePayLoseSelfAbilitySubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const victimZone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (victimZone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  const lost = state.lost_ability_effect_ids_this_turn ?? [];
  const victimCard = cardOf(ctx.cardMap, victimNum);
  for (let zi = 0; zi < state.field.signi.length; zi++) {
    const declarer = state.field.signi[zi]?.at(-1);
    if (!declarer) continue;
    for (const eff of declaredContinuousEffects(declarer, state, ctx.cardMap)) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.id !== 'EFFECT_LEAVE_PAY_TO_LOSE_SELF_ABILITY') continue;
      const spec = act.leavePayLoseSelfAbility;
      if (!spec) continue;
      if (spec.loseAbility !== false && lost.includes(eff.effectId)) continue;
      if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, declarer)) continue;
      // ⚠victim 条件は**盤面状態込み**で見る（`matchesStateFilter`＝凍結/ダウン等）＝他軸と同じ規約。
      if (spec.victimFilter
        && (!matchesFilter(victimCard, spec.victimFilter) || !matchesStateFilter(state, victimZone, spec.victimFilter, ctx.cardMap))) continue;
      // ── 支払い（払えないなら成立しない＝タダで置換しない）──
      let paidState = state;
      const paidLabels: string[] = [];
      if (spec.costColors?.length) {
        const picked = selectOptionalCostEnergy(spec.costColors, paidState, ctx.cardMap);
        if (!picked) continue;
        const rest = [...paidState.energy];
        for (const n of picked) { const i = rest.indexOf(n); if (i >= 0) rest.splice(i, 1); }
        paidState = { ...paidState, energy: rest, trash: [...paidState.trash, ...picked] };
        paidLabels.push(spec.costColors.map(c => `《${c}》`).join(''));
      }
      if (spec.handDiscard) {
        if (paidState.hand.length < spec.handDiscard) continue;
        const discarded = paidState.hand.slice(0, spec.handDiscard);
        paidState = { ...paidState, hand: paidState.hand.slice(spec.handDiscard), trash: [...paidState.trash, ...discarded] };
        paidLabels.push(`手札${spec.handDiscard}枚`);
      }
      if (paidLabels.length === 0) continue;   // コストの無い宣言は成立させない（タダ置換の防止）
      const nextDown = [...(paidState.field.signi_down ?? [false, false, false])];
      if (spec.thenDownVictim) nextDown[victimZone] = true;
      const nextState: PlayerState = {
        ...paidState,
        ...(spec.loseAbility === false ? {} : { lost_ability_effect_ids_this_turn: [...lost, eff.effectId] }),
        ...(spec.thenDownVictim ? { field: { ...paidState.field, signi_down: nextDown } } : {}),
      };
      const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
      return {
        ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
          `${paidLabels.join('・')}を支払い、${name}の場離れを置換${spec.thenDownVictim ? 'してダウン' : '（この能力を失う）'}`),
        replaced: true,
      };
    }
  }
  return { ctx, replaced: false };
}

/**
 * 相手効果による**非バニッシュ**の場離れ（手札戻し／トラッシュ／エナ送り／デッキ戻し／除外）を、
 * 被害側の場が宣言する CONTINUOUS STUB `EFFECT_LEAVE_REPLACE_BANISH` でバニッシュへ置換する
 * （WX25-P1-056-E1「あなたの＜原子＞のシグニが対戦相手の効果によって場を離れる場合、その移動が
 *   バニッシュによるものでないなら、代わりにそのシグニをバニッシュしてもよい」＝タスク12(lx)①）。
 *
 * - `victimOwner === 'opponent'` ＝ ctx の効果主から見た相手側＝**「対戦相手の効果によって」** を満たす側だけを置換する
 *   （自分の効果で自分のシグニを動かす場合は対象外）。`applyEffectLeaveLrigAbilitySubstitute` と同じガード。
 * - **バニッシュ経路からは呼ばない**（「その移動がバニッシュによるものでないなら」）。
 * - 「してもよい」は**自動適用**＝`findEffectLeavePowerReductionSubstitute` /
 *   `applyEffectLeaveLrigAbilitySubstitute` と同じ決定論的近似。場離れ各経路は同期的な ctx 変換で
 *   対話 pause を張れない（バトルバニッシュの BANISH_SUBSTITUTE だけが BattleScreen 側で対話実装）。
 * - バニッシュ先は execBanish と同じ `banishDestination`（エナ／トラッシュ／手札／デッキ下への置換走査つき）を通す。
 * - バニッシュ耐性（【常】バニッシュされない／PROTECTION 付与）を持つ victim は置換しない＝元の移動をそのまま通す。
 */
export function applyEffectLeaveReplaceBanishSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  if (!fieldSigniStacks(state).some(stack => stack?.at(-1) === victimNum)) return { ctx, replaced: false };
  const victim = cardOf(ctx.cardMap, victimNum);
  if (!victim) return { ctx, replaced: false };
  // バニッシュできない相手は置換しない（置換で耐性を踏み越えない）
  if (ctx.otherBanishProtectedNums?.has(victimNum)) return { ctx, replaced: false };
  const aliveV = aliveGrantsIn(victimOwner, ctx);
  if (hasBanishResist(victimNum, ctx.cardMap, aliveV.grants, undefined, aliveV.lost(victimNum))) return { ctx, replaced: false };
  const declarer = fieldSigniStacks(state).some(stack => {
    const top = stack?.at(-1);
    if (!top) return false;
    return declaredContinuousEffects(top, state, ctx.cardMap).some(eff => {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') return false;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.id !== 'EFFECT_LEAVE_REPLACE_BANISH' || !act.leaveReplaceBanish) return false;
      const story = act.leaveReplaceBanish.story;
      return matchesFilter(victim, { cardType: 'シグニ', ...(story ? { story } : {}) });
    });
  });
  if (!declarer) return { ctx, replaced: false };
  const removed = removeFromField(victimNum, state);
  const opp = ownerState('self', ctx); // victim から見た対戦相手＝効果主側（バニッシュ先置換の持ち主候補）
  const { state: dest, log } = banishDestination(removed, opp, victimNum, banishRedirectOpts(ctx, state, victimNum));
  return {
    ctx: addLog(setOwnerState(victimOwner, dest, ctx),
      `${victim.CardName ?? victimNum}の場離れを代わりにバニッシュへ置換${log}`),
    replaced: true,
  };
}

/**
 * 場離れを、**相手側の場が宣言する**「アタックフェイズの間、能力を持たない対戦相手のシグニが場を離れる場合、
 * 代わりにデッキの一番下に置かれる」で置換する（`WXEX2-30` の CONTINUOUS STUB
 * `NO_ABILITY_SIGNI_TO_DECK_BOTTOM`＝タスク12(xcv)）。
 *
 * 既存3本（`…LrigAbility` / `…PowerReduction` / `…ReplaceBanish`）が**被害側の場**が自衛のために宣言する
 * 置換なのに対し、これは**被害側の対面**が宣言する妨害＝宣言者は victim の反対側の場を見る。
 * - `victimOwner` の**反対側**を宣言者として引くので、victim が ctx のどちら側でも成立する（ゲート不要）。
 * - **チェーンの最後に置く**＝被害側の自衛置換（3本）が先に成立したらそちらを優先する。
 * - アタックフェイズ限定（`currentPhase` が `ATTACK_*`）。フェイズ不明なら成立させない。
 * ⚠**バトルによるバニッシュは BattleScreen 側の経路**なのでここには乗らない（効果による場離れのみ）。
 *
 * ⚠**離場経路すべてから呼ぶこと**＝原文が「場を離れる場合」なので、1経路でも呼び忘れるとそこだけ素通りする。
 *   **2026-08-06（タスク12(xcvii)）以降、直接呼ばずに `applyEffectLeaveSubstitutes` 経由で呼ぶ**＝
 *   置換4本の適用順と呼び忘れを1箇所に閉じ込めた（この関数を直接呼ぶ新規経路を足さないこと）。
 */
export function applyEffectLeaveNoAbilityDeckBottomSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (!(ctx.currentPhase ?? '').startsWith('ATTACK')) return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  if (!fieldSigniStacks(state).some(stack => stack?.at(-1) === victimNum)) return { ctx, replaced: false };
  if (!fieldSigniHasNoAbility(victimNum, state, ctx)) return { ctx, replaced: false };
  const declarerState = ownerState(victimOwner === 'self' ? 'opponent' : 'self', ctx);
  const declared = fieldSigniStacks(declarerState).some(stack => {
    const top = stack?.at(-1);
    if (!top) return false;
    return declaredContinuousEffects(top, declarerState, ctx.cardMap).some(eff =>
      eff.effectType === 'CONTINUOUS' && eff.action.type === 'STUB'
      && (eff.action as import('../types/effects').StubAction).id === 'NO_ABILITY_SIGNI_TO_DECK_BOTTOM');
  });
  if (!declared) return { ctx, replaced: false };
  const removed = removeFromField(victimNum, state);
  return {
    ctx: addLog(setOwnerState(victimOwner, { ...removed, deck: [...removed.deck, victimNum] }, ctx),
      `${cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum}は能力を持たないため代わりにデッキの一番下へ`),
    replaced: true,
  };
}

/**
 * **効果による**バニッシュを、被害側の場が宣言する `BANISH_SUBSTITUTE`（F-3）で置換する（続き406）。
 *
 * 対象は `collectBanishSubstitutes` が列挙する2形＝
 * **犠牲型**（`self_sacrifice_other`＝`WX12-024`/`WXEX2-60`／`protect_other_sacrifice_self`＝
 * `WX20-055`/`WXDi-CP01-032`/`WXDi-P10-052`）と**コスト払い型**（`discardSpell`＝`WX10-033`／
 * `trashStackSpell`＝`WX11-029`）。
 *
 * ⚠**これらの原文は「このシグニがバニッシュされる場合」＝バトル限定ではない**のに、
 * 従来 `collectBanishSubstitutes` の消費地点は **BattleScreen のバトルバニッシュ経路1箇所だけ**で、
 * `execBanish`（効果によるバニッシュ）からは一切参照されていなかった＝効果バニッシュに対しては丸ごと無効だった。
 *
 * - `victimOwner === 'opponent'` ＝ ctx の効果主から見た相手側だけを置換する（自分の効果で自分のシグニを
 *   バニッシュする「コスト/利得」型を、勝手に他シグニの犠牲へすり替えないため）。他3本と同じガード。
 * - 「してもよい」は現状**自動適用**（決定論的近似）＝`autoChooseLeaveSubstitute` の policy。
 *   **選ぶ順は安い順に固定**＝①スタック下のスペル→②手札のスペル→③他シグニの犠牲。
 * - ⚠**`lifeCrash`（`WX14-026`）は列挙はするが自動選択しない**（`autoEligible:false`）＝ライフクラッシュは
 *   【ライフバースト】確認フロー（`field.check`）を伴うため効果解決の途中で同期的に差し込めない。
 *   **対話 policy が入れば選択肢として出せる**ところまで配線済み（従来は列挙からも落としていた）。
 */

/**
 * F-3 身代わりの候補を**適用せずに**列挙する（決定層の enumerate 側）。
 * 並びは「安い順」＝①スタック下のスペル→②手札のスペル→③他シグニの犠牲で固定
 * （`autoChooseLeaveSubstitute` はこの先頭から採るので、並びを変えると自動選択が変わる）。
 */
export function collectEffectBanishSubstituteChoices(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): BanishSubstituteOption[] {
  if (victimOwner !== 'opponent') return [];
  const state = ownerState(victimOwner, ctx);
  if (!fieldSigniStacks(state).some(stack => stack?.at(-1) === victimNum)) return [];
  const attackerState = ownerState('self', ctx);
  // `collectBanishSubstitutes` の isOwnerTurn は**victim オーナー視点**。ctx.isOwnerTurn は効果主視点なので反転する。
  // 未設定なら false＝「victim オーナーのターンではない」に倒す（バトル経路の呼び出しも常に false。
  // 効果主が動いている＝多くは効果主のターン、という最頻ケースに合わせる）。
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  // 付与ストアと同じ理由で `ctx.effectsMap` には依存できない（代入されるのは BattleScreen の1経路だけ）。
  // 実アプリでは CardData.effects に live JSON が載っている（App.tsx）ので、そちらを優先フォールバックにする。
  const localEffects = new Map<string, CardEffect[]>();
  const putLocal = (num: string) => {
    localEffects.set(num, [
      ...(ctx.effectsMap?.get(num)
        ?? ctx.effectsMap?.get(getCardNum(num))
        ?? cardOf(ctx.cardMap, num)?.effects
        ?? []),
      ...grantedEffectsOf(state, num),   // 🆕2026-10-24＝付与ぶんは `grantedEffectsOf` で読む（「能力を失う」「効果で得た能力を失う」を反映する唯一の入口）
    ]);
  };
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    // ⚠付与ストアも足す（続き432）＝`GRANT_EFFECT` で F-3 身代わりを付与された瞬間に落ちないため。
    putLocal(top);
  }
  // 🆕🔴**【アクセ】自身の宣言も載せる**（§5.3 `O-299` 第261バッチ・2026-09-11）。
  //   `collectBanishSubstitutes` は `exile_acce` を出すのに `effectsMap.get(acceNum)` を引くが、
  //   ここで組む `localEffects` は**シグニの最上面しか入れていなかった**＝engine 経路（効果による
  //   バニッシュ／離場）では `ACCE_BANISH_SUBSTITUTE` が**1度も引けず恒久 no-op** だった。
  //   ⚠BattleScreen は本物の `effectsMap` を渡すのでバトル経路だけは動いていた＝
  //   **「バトルでは効くのに効果では効かない」型**（`O-299` の共通の壊れ方そのもの）。
  for (const slot of state.field.signi_acce ?? []) {
    for (const acceNum of slot ?? []) putLocal(acceNum);
  }
  // 🔴2026-12-24＝**ルリグの宣言**（`WX16-002-E1`「下からカード２枚を」）も載せる＝旧は効果によるバニッシュで一度も成立しなかった。
  for (const st of [state.field.lrig, state.field.assist_lrig_l, state.field.assist_lrig_r]) {
    const top = st?.at(-1);
    if (top) putLocal(top);
  }
  const rank = (o: BanishSubstituteOption): number =>
    o.kind === 'pay_cost' ? (o.costType === 'trashStackSpell' ? 0 : 1) : 2;
  return [...collectBanishSubstitutes(
    state, attackerState, victimOwnerTurn, ctx.cardMap, localEffects, victimNum,
  )].sort((a, b) => rank(a) - rank(b));
}

/**
 * その身代わり候補のコストを **engine が実際に徴収できる**か（§3 (cxxix) の再発防止）。
 *
 * 🔴**ここに無い costType は列挙段階で落とす**＝`applyEffectBanishSubstituteChoice` の末尾は
 * `trashStackSpell` 専用で、**在庫が0でも「0枚トラッシュ」で成立する**ため、未実装のものが
 * そこへ落ちると**コスト0でバニッシュを回避できる**（(cxxix) の実体がこれだった）。
 * **新しい costType を足すときは apply 側の分岐とこの集合を必ず対で更新する。**
 */
function isImplementedSubstituteCost(o: BanishSubstituteOption): boolean {
  // 🆕§5.3 `O-531`＝「場を離れる場合」の `trash_under` は**効果経路では別軸で既に出している**
  //   （`underCardsTrash`＝`applyEffectLeaveUnderCardsTrashSubstitute`・`O-299`）＝ここへ通すと同じ置換が2つ並ぶ。
  //   🔴2026-12-24＝「バニッシュされる場合」の宣言（`WX16-002-E1`・`WX22-034-E2`）は別軸に無い＝旧は一緒に落として効いていなかった。
  if (o.kind === 'trash_under') return !o.anyLeave;
  // 「代わりにこのシグニをダウン」は `selfDown` 軸が出す（対戦相手の効果のときだけ）。
  if (o.kind === 'self_down') return false;
  return o.kind !== 'pay_cost'
    || o.costType === 'discardSpell' || o.costType === 'trashStackSpell' || o.costType === 'lifeCrash';
}

/**
 * F-3 身代わり候補が engine の**自動 policy** で選べるか。`lifeCrash` だけ対話専用。
 *
 * ⚠**「実装が無い」からではない**（続き475b で apply 側を実装済み）＝**原文が「してもよい」**なので、
 * **プレイヤーの同意なしにライフクロスを割ってはいけない**という理由で自動選択から外している。
 * 対話（`leaveSubstituteAskOptions`）には従来どおり出る。
 */
export function banishSubstituteAutoEligible(o: BanishSubstituteOption): boolean {
  // 🆕2026-12-24＝下のカード・アクセを失う任意の置換も、同意なしには払わない（問いを出せないルール処理では使わない）。
  if (o.kind === 'trash_acce' || (o.kind === 'trash_under' && !o.mandatory)) return false;
  return !(o.kind === 'pay_cost' && o.costType === 'lifeCrash');
}

/** 選んだ F-3 身代わりを適用する（決定層の apply 側）。 */
export function applyEffectBanishSubstituteChoice(
  victimNum: string,
  victimOwner: Owner,
  chosen: BanishSubstituteOption,
  ctx: ExecCtx,
): ExecCtx {
  const state = ownerState(victimOwner, ctx);
  const attackerState = ownerState(victimOwner === 'self' ? 'opponent' : 'self', ctx);
  const isSpell = (n: string) => cardOf(ctx.cardMap, n)?.Type === 'スペル';
  const nameOf = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;

  if (chosen.kind === 'sacrifice') {
    // victim は場に残り、代わりに sacrificeNum をバニッシュする（バニッシュ先は通常経路と同じ）。
    const removed = removeFromField(chosen.sacrificeNum, state);
    const { state: dest, log } = banishDestination(
      removed, attackerState, chosen.sacrificeNum, banishRedirectOpts(ctx, state, chosen.sacrificeNum),
    );
    return addLog(setOwnerState(victimOwner, dest, ctx),
      `身代わり：${nameOf(victimNum)}の代わりに${nameOf(chosen.sacrificeNum)}${log}`);
  }

  // 🆕§5.3 `O-58` 段2（2026-09-02）＝victim に付いている札を対価にする2枝。
  // 🔴**`isImplementedSubstituteCost` は `kind !== 'pay_cost'` を無条件で通す**ので、ここに分岐が無いと
  //   末尾の `trashStackSpell` 枝へ落ちて「**0枚トラッシュで成立**」＝コスト0の身代わりになる（§3 (cxxix) の再来）。
  if (chosen.kind === 'trash_charm') {
    const charms = [...(state.field.signi_charms ?? [null, null, null])] as (string | null)[];
    if (charms[chosen.zoneIndex] !== chosen.charmNum) {
      return addLog(ctx, `身代わり：【チャーム】が既に無いため${nameOf(victimNum)}のバニッシュを回避できない`);
    }
    charms[chosen.zoneIndex] = null;
    return addLog(setOwnerState(victimOwner, {
      ...state, trash: [...state.trash, chosen.charmNum],
      field: { ...state.field, signi_charms: charms },
    }, ctx), `身代わり：【チャーム】をトラッシュして${nameOf(victimNum)}のバニッシュを回避`);
  }
  if (chosen.kind === 'exile_acce') {
    // 🔴行き先は**ゲーム外**（`WXDi-P09-TK03A`「代わりにこれをゲームから除外してもよい」＝障害③）。
    const slots = (state.field.signi_acce ?? []).map(x => (x ? [...x] : null)) as (string[] | null)[];
    const slot = slots[chosen.zoneIndex] ?? [];
    if (!slot.includes(chosen.acceNum)) {
      return addLog(ctx, `身代わり：【アクセ】が既に無いため${nameOf(victimNum)}のバニッシュを回避できない`);
    }
    const rest = slot.filter(n => n !== chosen.acceNum);
    slots[chosen.zoneIndex] = rest.length > 0 ? rest : null;
    // 「そうした場合、そのシグニをダウンする」＝回避の代償。落とすと純粋な得になる。
    const down = [...(state.field.signi_down ?? [false, false, false])];
    down[chosen.zoneIndex] = true;
    return addLog(setOwnerState(victimOwner, {
      ...state, excluded: [...(state.excluded ?? []), chosen.acceNum],
      field: { ...state.field, signi_acce: slots, signi_down: down },
    }, ctx), `身代わり：${nameOf(chosen.acceNum)}をゲームから除外して${nameOf(victimNum)}のバニッシュを回避（ダウン）`);
  }

  if (chosen.kind === 'down_under_energy') {
    const stackDUE = state.field.signi[chosen.zoneIndex] ?? [];
    if (stackDUE.at(-1) !== victimNum || state.field.signi_down?.[chosen.zoneIndex]
      || !stackDUE.slice(0, -1).includes(chosen.underNum) || !state.energy.includes(chosen.energyNum)) {
      return addLog(ctx, `身代わり：${nameOf(victimNum)}のバニッシュを回避できない`);
    }
    const signiDUE = [...state.field.signi] as (string[] | null)[];
    signiDUE[chosen.zoneIndex] = stackDUE.filter(n => n !== chosen.underNum);
    const downDUE = [...(state.field.signi_down ?? [false, false, false])];
    downDUE[chosen.zoneIndex] = true;
    return addLog(setOwnerState(victimOwner, {
      ...state, energy: state.energy.filter(n => n !== chosen.energyNum),
      trash: [...state.trash, chosen.underNum, chosen.energyNum],
      field: { ...state.field, signi: signiDUE, signi_down: downDUE },
    }, ctx), `身代わり：${nameOf(victimNum)}をダウンし、${nameOf(chosen.underNum)}と${nameOf(chosen.energyNum)}をトラッシュに置いてバニッシュを回避`);
  }

  if (chosen.kind === 'trash_acce') {
    const slotsTA = (state.field.signi_acce ?? []).map(x => (x ? [...x] : null)) as (string[] | null)[];
    if (!slotsTA[chosen.zoneIndex]?.includes(chosen.acceNum)) return addLog(ctx, `身代わり：${nameOf(victimNum)}のバニッシュを回避できない`);
    const restTA = slotsTA[chosen.zoneIndex]!.filter(n => n !== chosen.acceNum);
    slotsTA[chosen.zoneIndex] = restTA.length > 0 ? restTA : null;
    return addLog(setOwnerState(victimOwner, {
      ...state, trash: [...state.trash, chosen.acceNum], field: { ...state.field, signi_acce: slotsTA },
    }, ctx), `身代わり：${nameOf(chosen.acceNum)}をトラッシュに置いて${nameOf(victimNum)}のバニッシュを回避`);
  }

  if (chosen.kind === 'trash_under') {
    const uz = chosen.underZoneIndex ?? chosen.zoneIndex;
    const stackTU = state.field.signi[uz] ?? [];
    const pickedTU = chosen.cardNums ?? stackTU.slice(0, -1).slice(0, chosen.count);
    if (pickedTU.length < chosen.count || !pickedTU.every(n => stackTU.slice(0, -1).includes(n))) {
      return addLog(ctx, `身代わり：${nameOf(victimNum)}のバニッシュを回避できない`);
    }
    const signiTU = [...state.field.signi] as (string[] | null)[];
    signiTU[uz] = stackTU.filter(n => !pickedTU.includes(n));
    return addLog(setOwnerState(victimOwner, { ...state, trash: [...state.trash, ...pickedTU], field: { ...state.field, signi: signiTU } }, ctx),
      `身代わり：下の${pickedTU.map(nameOf).join('と')}をトラッシュに置いて${nameOf(victimNum)}のバニッシュを回避`);
  }

  if (chosen.kind !== 'pay_cost') {
    // `self_down` は `selfDown` 軸が担当する（`isImplementedSubstituteCost` が手前で落とす＝ここへは来ない）。
    return addLog(ctx, `身代わり：${nameOf(victimNum)}のこの置換は効果経路では扱わない`);
  }

  if (chosen.costType === 'discardSpell') {
    const picked: string[] = [];
    const restHand: string[] = [];
    for (const h of state.hand) {
      if (picked.length < chosen.amount && isSpell(h) && (!chosen.cardNums || chosen.cardNums.includes(h))) picked.push(h); else restHand.push(h);
    }
    return addLog(setOwnerState(victimOwner,
      { ...state, hand: restHand, trash: [...state.trash, ...picked] }, ctx),
      `身代わり：手札からスペル${picked.length}枚を捨てて${nameOf(victimNum)}のバニッシュを回避`);
  }

  if (chosen.costType === 'lifeCrash') {
    // 🔴§3 (cxxix)＝**ここに分岐が無く末尾の trashStackSpell へ落ちていた**＝スペルが無いので
    //   「0枚トラッシュ」で成立し、**ライフを払わずにバニッシュを回避**していた（実機で検出）。
    //   engine 側でも `execLifeCrash` と同じ形で刻む＝**ライフクロスは裏向きで選べない**ので
    //   一番上（配列末尾）から amount 枚、先頭1枚は `field.check` へ＝**【ライフバースト】確認フローへ
    //   通常どおり乗る**（バトル経路の `crashOneLife` と同じ扱い）。
    //   ⚠**ダメージではなく置換コスト**なので、ダメージ無効・ライフクラッシュ置換は通さない
    //   （バトル経路が `crashOneLife` を通しているのとは別の判断＝ここは engine の同期経路）。
    const life = [...state.life_cloth];
    const crashed: string[] = [];
    for (let i = 0; i < chosen.amount && life.length > 0; i++) crashed.push(life.pop()!);
    // 🔴2026-10-20＝チェックゾーンが埋まっていたら上書きしない（`execLifeCrash` と同じ）。
    const checkBusy = !!state.field.check;
    const checkCard = checkBusy ? null : (crashed[0] ?? null);
    const pending = checkBusy ? crashed : crashed.slice(1);
    return addLog(setOwnerState(victimOwner, {
      ...state,
      life_cloth: life,
      life_crashed_this_turn: (state.life_crashed_this_turn ?? 0) + crashed.length,
      // 🆕**§5.3 `O-239`**＝チェックゾーンへ置かれた順を記録する（枚数だけでは1枚目/2枚目を区別できない）。
      checked_life_order_this_turn: [...(state.checked_life_order_this_turn ?? []), ...crashed],
      field: { ...state.field, check: checkBusy ? state.field.check : checkCard },
      pending_crashed_cards: pending.length > 0
        ? [...(state.pending_crashed_cards ?? []), ...pending] : state.pending_crashed_cards,
      crash_source_card_num: checkCard ? victimNum : state.crash_source_card_num,
      pending_crash_source_card_nums: pending.length > 0
        ? [...(state.pending_crash_source_card_nums ?? []), ...pending.map(() => victimNum)]
        : state.pending_crash_source_card_nums,
      // §5.3 O-120: 効果によるクラッシュに原因キーワードは無い。**発生源と同じ地点で必ず消す**
      //   （消さないと前のランサークラッシュの原因が残り、別のクラッシュで誤発火する）。
      crash_cause: checkCard ? undefined : state.crash_cause,
      pending_crash_causes: pending.length > 0
        ? [...(state.pending_crash_causes ?? []), ...pending.map(() => null)]
        : state.pending_crash_causes,
    }, ctx),
      `身代わり：ライフクロス${crashed.length}枚をクラッシュして${nameOf(victimNum)}のバニッシュを回避`);
  }

  // ⚠**ここから下は `trashStackSpell` 専用**＝在庫0でも「0枚トラッシュ」で**成立してしまう**ので、
  //   未実装 costType を落とし込むと**コスト0の身代わり**になる（§3 (cxxix) がまさにこれだった）。
  //   ⇒ **新しい costType を足したら、まず `isImplementedSubstituteCost` に登録すること**
  //      （登録しないものは列挙側で落ちるので、そもそもここへ来ない）。
  // trashStackSpell: 宣言者（sourceNum）の下からスペルを amount 枚トラッシュへ。トップと残りは維持。
  const srcZone = state.field.signi.findIndex(stack => stack?.at(-1) === chosen.sourceNum);
  const stack = srcZone >= 0 ? (state.field.signi[srcZone] ?? []) : [];
  const top = stack.at(-1);
  const trashed: string[] = [];
  const keptUnder: string[] = [];
  for (const u of stack.slice(0, -1)) {
    if (trashed.length < chosen.amount && isSpell(u) && (!chosen.cardNums || chosen.cardNums.includes(u))) trashed.push(u); else keptUnder.push(u);
  }
  const nextSigni = [...state.field.signi] as (string[] | null)[];
  if (srcZone >= 0 && top) nextSigni[srcZone] = [...keptUnder, top];
  return addLog(setOwnerState(victimOwner,
    { ...state, trash: [...state.trash, ...trashed], field: { ...state.field, signi: nextSigni } }, ctx),
    `身代わり：${nameOf(chosen.sourceNum)}の下からスペル${trashed.length}枚をトラッシュして${nameOf(victimNum)}のバニッシュを回避`);
}

/** 従来の入口（自動 policy で1本選んで適用する）。決定層の collect→choose→apply を束ねたもの。 */
export function applyEffectBanishSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  const chosen = collectEffectBanishSubstituteChoices(victimNum, victimOwner, ctx)
    .find(banishSubstituteAutoEligible);
  if (!chosen) return { ctx, replaced: false };
  return { ctx: applyEffectBanishSubstituteChoice(victimNum, victimOwner, chosen, ctx), replaced: true };
}

/**
 * 相手効果による場離れの**置換チェーンの唯一の入口**（タスク12(xcvii)）。
 *
 * 適用順は固定＝①ルリグ付与能力の喪失（`…LrigAbility`）→②パワー減の身代わり（`…PowerReduction`）→
 * ③**バニッシュ経路なら** F-3 身代わり（`…BanishSubstitute`）／**非バニッシュ経路なら**バニッシュへの
 * 差し替え（`…ReplaceBanish`）→④能力なし→デッキ下（`…NoAbilityDeckBottom`）。
 * 先に成立したものを1つだけ適用して打ち切る（従来の手書きチェーンと同じ早期 return）。
 *
 * - **バニッシュ経路からは `isBanish: true`** で呼ぶ。③の2本は排他＝`ReplaceBanish` の原文は
 *   「その移動が**バニッシュによるものでないなら**」、F-3 身代わりは逆に**バニッシュのときだけ**成立する。
 *   ⚠**フラグを1つにまとめてあるのは、バニッシュ経路を新設した人が片方だけ書いて取りこぼすのを防ぐため**。
 * - 呼び出し側は `if (sub.replaced) { …置換済みなので本来の移動はしない… }` だけ書けばよい。
 *
 * 【背景】従来は離場11経路が3〜4本の置換を**手書きで並べて**いて、`execSendToEnergy` の複数選択経路だけ
 * ①の呼び出しが抜けていた＝「代わりにこの能力を失う」（`SPDi44-08`／`WX25-P1-018` の【常】）が
 * **エナ送りに対してだけ効かない**（原文は「場を離れる場合」＝エナ送りも当然含む）。
 * 置換手段が増えるたびに11箇所へ追記する形だと同じ漏れが再発するので、入口を1本に畳んで構造的に潰す。
 */

/**
 * 離場置換の「軸」。⚠**`kind` は原文の語尾で決まる**（実装の都合ではない）＝
 * `mandatory` は原文に「してもよい」が**無い**＝プレイヤーに選択の余地が無く、**自動適用が正しい**
 * （近似ではない）。`optional` は「〜してもよい」＝本来は被害側プレイヤーが選ぶ。
 *
 * 2026-08-11（続き429）の原文全数照合の結果：
 * - `lrigAbility`（`EFFECT_LEAVE_PREVENT_LOSE_LRIG_ABILITY`＝`SPDi44-08`/`WX25-P1-018`）
 *   「代わりにこのルリグはこの能力を失う」＝**強制**
 * - `noAbilityDeckBottom`（`NO_ABILITY_SIGNI_TO_DECK_BOTTOM`＝`WXEX2-30`）
 *   「代わりにデッキの一番下に置かれる」＝**強制**
 * - `powerReduction`（`WX06-019`）／`banishSubstitute`（F-3 8枚）／`replaceBanish`（`WX25-P1-056`）＝**任意**
 */
/**
 * §5.3 `O-299`（2026-09-10）＝「代わりに**このシグニの下のカード**をトラッシュに置く」離場置換。
 *
 * 🔴**直す前は真 no-op だった**＝宣言は `CONTINUOUS` の STUB として live に在るのに、
 *   **どの collector もその id を読んでいなかった**（`census:stubs` A群は緑＝ハンドラ自体は在るため）。
 *   - `REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER`（`WXDi-P05-038-E1`）はハンドラが
 *     「（BattleScreen側処理）」とログするだけで、**BattleScreen に消費が無かった**（grep で0件）。
 *   - `RISE_LEAVE_DISCARD_STACK`（`WXEX2-09-E1`＝ルリグ側の宣言）は「ライズ/スタック系」の
 *     まとめログへ落ちていた。
 * 🔑**engine の funnel（`applyEffectLeaveSubstitutes`）に軸として足すのが正しい置き場**＝
 *   「対戦相手の効果によって」「場を離れる」の限定は funnel の呼び出し元と `victimOwner` が構造で担保する。
 *
 * 対応する2つの宣言：
 * - **自己宣言**＝`REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER`（原文「下にカードが１枚以上あるこのシグニが…
 *   代わりにこのシグニの下からすべてのカードをトラッシュに置いてもよい」）。
 * - **場全体への宣言**＝`RISE_LEAVE_DISCARD_STACK`（原文「アタックフェイズの間、自身の下にカードが
 *   ３枚以上ある《ライズアイコン》を持つあなたのシグニが…代わりにその下からすべてのカードを…」）。
 *   ⚠**宣言者はルリグ**なので、シグニだけでなく `field.lrig` も走査する。
 *
 * ⚠**下のカードが0枚なら成立しない**（原文が「下にカードが〜ある」と要求している＝
 *   0枚で成立させると**コスト0で離場を無効化**できてしまう＝`isImplementedSubstituteCost` と同じ戒め）。
 */
export function applyEffectLeaveUnderCardsTrashSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
  /** 🆕§5.3 `O-558`＝離場の原因が「対戦相手の効果」ではない（自分の効果・パワー0のルール処理）。原因を限定しない宣言（`includeBattle`）だけが効く。 */
  anyCause?: boolean,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zi = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zi < 0) return { ctx, replaced: false };
  const stack = state.field.signi[zi] ?? [];
  const under = stack.slice(0, -1);
  const victimCard = cardOf(ctx.cardMap, victimNum);
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  const holders = [
    ...fieldSigniStacks(state).flatMap(s => (s?.at(-1) ? [s.at(-1)!] : [])),
    ...(state.field.lrig.at(-1) ? [state.field.lrig.at(-1)!] : []),
  ];
  let spec: NonNullable<import('../types/effects').StubAction['leaveUnderCardsTrash']> | undefined;
  for (const holder of holders) {
    for (const eff of declaredContinuousEffects(holder, state, ctx.cardMap)) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (!['REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER', 'RISE_LEAVE_DISCARD_STACK'].includes(act.id)) continue;
      const candidate = act.leaveUnderCardsTrash;
      if (!candidate) continue; // payload 欠落は fail-closed（無料置換を作らない）
      // 🆕§5.3 `O-558`＝「対戦相手の効果によって」と限定する宣言（`includeBattle` 無し）は、それ以外の原因では効かない。
      if (anyCause && !candidate.includeBattle) continue;
      if (candidate.victimScope === 'self' && holder !== victimNum) continue;
      if (candidate.victimFilter && !matchesFilter(victimCard, candidate.victimFilter)) continue;
      // 🆕2026-11-27（`O-548`・`WX26-P2-057-E1`）＝**宣言者の下**を捨てる形は下の専用分岐で処理する。
      if (candidate.underOf === 'declarer') {
        if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, holder,
          undefined, undefined, ctx.currentPhase as import('../types').TurnPhase | undefined,
        )) continue;
        const hz = state.field.signi.findIndex(s => s?.at(-1) === holder);
        const hStack = hz >= 0 ? (state.field.signi[hz] ?? []) : [];
        const hUnder = hStack.slice(0, -1);
        const hMin = candidate.minUnderCards ?? (candidate.count === 'ALL' ? 1 : candidate.count);
        if (hz < 0 || hUnder.length < hMin) continue;
        const hCount = candidate.count === 'ALL' ? hUnder.length : candidate.count;
        const hTrashed = hUnder.slice(0, hCount);
        const hSigni = [...state.field.signi];
        hSigni[hz] = [...hUnder.slice(hCount), holder];
        const vName = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
        const hName = cardOf(ctx.cardMap, holder)?.CardName ?? holder;
        return {
          ctx: addLog(setOwnerState(victimOwner, { ...state, field: { ...state.field, signi: hSigni }, trash: [...state.trash, ...hTrashed] }, ctx),
            `${vName}は場を離れる代わりに、${hName}の下のカード${hTrashed.length}枚をトラッシュに置いた`),
          replaced: true,
        };
      }
      if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, holder,
        undefined, undefined, ctx.currentPhase as import('../types').TurnPhase | undefined,
      )) continue;
      const minimum = candidate.minUnderCards ?? (candidate.count === 'ALL' ? 1 : candidate.count);
      if (under.length < minimum || (typeof candidate.count === 'number' && under.length < candidate.count)) continue;
      spec = candidate;
      break;
    }
    if (spec) break;
  }
  if (!spec) return { ctx, replaced: false };

  const nextSigni = [...state.field.signi];
  const trashCount = spec.count === 'ALL' ? under.length : spec.count;
  const trashed = under.slice(0, trashCount);
  nextSigni[zi] = [...under.slice(trashCount), victimNum];
  const nextDown = [...(state.field.signi_down ?? [false, false, false])];
  if (spec.thenDownVictim) nextDown[zi] = true;
  const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
  return {
    ctx: addLog(setOwnerState(victimOwner,
      {
        ...state,
        field: { ...state.field, signi: nextSigni, ...(spec.thenDownVictim ? { signi_down: nextDown } : {}) },
        trash: [...state.trash, ...trashed],
      }, ctx),
      `${name}は場を離れる代わりに下のカード${trashed.length}枚をトラッシュに置いた${spec.thenDownVictim ? '（ダウン）' : ''}`),
    replaced: true,
  };
}

/**
 * §5.3 `O-299`（2026-09-10）＝「代わりに**これをデッキの一番下**に置く」離場置換（`WXDi-P08-046-E1`）。
 *
 * 🔴**直す前は真 no-op**＝`LEAVE_FIELD_TO_DECK_BOTTOM` のハンドラは**アクションとして呼ばれれば**
 *   デッキ下へ移すが、この効果は `CONTINUOUS` の宣言なので**誰も呼ばない**。
 * ⚠**行き先が変わるだけで場は離れる**＝他の軸（場に残れるもの）より**後ろ**に置く。
 * 🔑既存の `noAbilityDeckBottom`（`WXEX2-30`＝相手側が宣言する妨害）と**向きが逆**＝こちらは自衛。
 */
export function applyEffectLeaveSelfDeckBottomSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  if (!fieldSigniStacks(state).some(stack => stack?.at(-1) === victimNum)) return { ctx, replaced: false };
  const declared = declaredContinuousEffects(victimNum, state, ctx.cardMap).some(eff =>
    eff.effectType === 'CONTINUOUS' && eff.action.type === 'STUB'
    && (eff.action as import('../types/effects').StubAction).id === 'LEAVE_FIELD_TO_DECK_BOTTOM');
  if (!declared) return { ctx, replaced: false };
  const removed = removeFromField(victimNum, state);
  const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
  return {
    ctx: addLog(setOwnerState(victimOwner, { ...removed, deck: [...removed.deck, victimNum] }, ctx),
      `${name}は場を離れる代わりにデッキの一番下へ`),
    replaced: true,
  };
}

/**
 * 🆕`selfDown`（§5.3 `O-299` 第260バッチ・2026-09-11・`WXDi-CP02-TK01A-E2`）＝
 * 「【常】：**アップ状態の**このシグニが**バトルか対戦相手の効果によって**場を離れる場合、
 *  代わりにこのシグニをダウンしてもよい。」
 *
 * 🔴**旧実装はバトル経路にしか無かった**（`BattleScreen.tsx` の `leaveReplaceDown`）＝
 *   原文が並記している「対戦相手の**効果によって**」の側が**恒久 no-op** だった（守りが働かない過小実行）。
 * ⚠**アップ状態でなければ成立しない**（原文「アップ状態のこのシグニが」）＝既にダウンしていたら置換できない。
 */
export function applyEffectLeaveSelfDownSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  if (state.field.signi_down?.[zone] === true) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  for (const eff of declaredContinuousEffects(victimNum, state, ctx.cardMap)) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
    if ((eff.action as import('../types/effects').StubAction).id !== 'BATTLE_LEAVE_REPLACE_WITH_DOWN') continue;
    if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, victimNum)) continue;
    const down = [...(state.field.signi_down ?? [false, false, false])] as boolean[];
    down[zone] = true;
    const nextState: PlayerState = { ...state, field: { ...state.field, signi_down: down as [boolean, boolean, boolean] } };
    const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
    return {
      ctx: addLog(setOwnerState(victimOwner, nextState, ctx), `${name}は場を離れる代わりにダウンする`),
      replaced: true,
    };
  }
  return { ctx, replaced: false };
}

/**
 * 🆕`selfExile`（§5.3 `O-299` 第260バッチ・`WXK05-024-E2`）＝
 * 「【常】：このシグニが場を離れる場合、代わりにこのシグニを**ゲームから除外する**。」
 *
 * 🔴**旧実装は二重に外していた**＝①バトル経路にしか無い ②**除外をトラッシュで近似**していた
 *   （`BATTLE_LEAVE_REPLACE_WITH_EXILE` のハンドラ注記が「≈トラッシュ近似」と明記）。
 *   トラッシュとの差は実害がある（トラッシュからの回収・蘇生が効くかどうか）。
 * ⚠原文に「してもよい」が無いので **`mandatory`**。
 * ⚠**場は離れる**（除外される）ので、場に残れる軸より後ろへ並べる。
 */
/**
 * 🆕2026-12-13（§5.8 キーフォーマットのレベル4・`WXK04-031-E2`）＝「【常】：これにアクセされているシグニが
 * バニッシュされる場合、代わりにこのカードをトラッシュに置く。」＝**アクセ自身**が持つ強制の置換（原因を限定しない）。
 * 🔴旧＝バトルでバニッシュされる場合（`resolveSigniBattle`・`attackerBanishSubstitute`）にしか無く、
 *   **効果によるバニッシュではそのままバニッシュされていた**。
 */
export function applyEffectLeaveAcceSelfTrashSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  const otherSt = ownerState(victimOwner === 'self' ? 'opponent' : 'self', ctx);
  const victimOwnerTurn = victimOwner === 'self' ? (ctx.isOwnerTurn ?? true) : !(ctx.isOwnerTurn ?? true);
  const slot = acceCardsAt(state.field, zone);
  const acceNum = slot.find(n => (ctx.effectsMap?.get(n) ?? ctx.effectsMap?.get(getCardNum(n)) ?? []).some(eff =>
    eff.effectType === 'CONTINUOUS' && eff.action.type === 'STUB'
    && (eff.action as import('../types/effects').StubAction).id === 'ACCE_BANISH_SELF_TRASH'
    && checkActiveCondition(acAll(eff)!, state, otherSt, victimOwnerTurn, ctx.cardMap, n)));
  if (!acceNum) return { ctx, replaced: false };
  const slots = cloneAcceSlots(state.field);
  const rest = slot.filter(n => n !== acceNum);
  slots[zone] = rest.length > 0 ? rest : null;
  const nextState: PlayerState = { ...state, trash: [...state.trash, acceNum], field: { ...state.field, signi_acce: slots } };
  return {
    ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
      `${cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum}はバニッシュされる代わりに${cardOf(ctx.cardMap, acceNum)?.CardName ?? acceNum}をトラッシュに置く`),
    replaced: true,
  };
}

export function applyEffectLeaveSelfExileSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  for (const eff of declaredContinuousEffects(victimNum, state, ctx.cardMap)) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
    if ((eff.action as import('../types/effects').StubAction).id !== 'BATTLE_LEAVE_REPLACE_WITH_EXILE') continue;
    if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, victimNum)) continue;
    // ⚠**行き先だけを差し替える**＝下敷き／チャーム／アクセの後始末は `removeFromField` の共通規約に従う。
    const removed = removeFromField(victimNum, state);
    const nextState: PlayerState = { ...removed, excluded: [...(removed.excluded ?? []), victimNum] };
    const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
    return {
      ctx: addLog(setOwnerState(victimOwner, nextState, ctx), `${name}は場を離れる代わりにゲームから除外される`),
      replaced: true,
    };
  }
  return { ctx, replaced: false };
}

/**
 * 🆕`resonaSelfTrash`（§5.3 `O-299` 第260バッチ・`WXEX2-32-E1`）＝
 * 「【常】：**あなたのターンの間**、あなたの＜宇宙＞のレゾナ１体が**対戦相手の効果によって**場を離れる場合、
 *  代わりに**このシグニ**を場からトラッシュに置いてもよい。」
 *
 * 🔑**`downProtector` と同族**＝宣言者が自分を対価にして別のカードを守る形。違いは対価が
 *   「ダウン」ではなく「宣言者自身をトラッシュ」で、victim 側に**レゾナ限定**が付くこと。
 * ⚠**宣言者と victim は別のシグニ**（宣言者自身が victim のときは守らない＝原文の「あなたの…レゾナ1体が」）。
 * ⚠期間条件（「あなたのターンの間」）は `activeCondition` が持つ＝ここでは判定だけ通す。
 */
export function applyEffectLeaveResonaSelfTrashSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const victimZone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (victimZone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  const victimCard = cardOf(ctx.cardMap, victimNum);
  for (let zi = 0; zi < state.field.signi.length; zi++) {
    const declarer = state.field.signi[zi]?.at(-1);
    if (!declarer || declarer === victimNum) continue;
    for (const eff of declaredContinuousEffects(declarer, state, ctx.cardMap)) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.id !== 'RESONANCE_LEAVE_SELF_TRASH_SUBSTITUTE') continue;
      if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, declarer)) continue;
      // 🔴**victim はレゾナ限定**＝落とすと「＜宇宙＞でない普通のシグニ」まで守る過剰実行になる。
      if (!isResonaType(victimCard?.Type)) continue;
      if (!(victimCard?.CardClass ?? '').includes('宇宙')) continue;
      const removed = removeFromField(declarer, state);
      const nextState: PlayerState = { ...removed, trash: [...removed.trash, declarer] };
      const vName = victimCard?.CardName ?? victimNum;
      const dName = cardOf(ctx.cardMap, declarer)?.CardName ?? declarer;
      return {
        ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
          `${dName}を場からトラッシュに置き、${vName}の場離れを置換`),
        replaced: true,
      };
    }
  }
  return { ctx, replaced: false };
}

/**
 * 🆕**「離場させた側」が宣言する行き先の差し替え**（§5.3 `O-299` 第261バッチ・2026-09-11）。
 *
 * 🔑**既存軸と走査する側が逆**＝`downProtector` などは victim の盤面にいる守り手を探すが、
 *   こちらは原文が「**対戦相手の**シグニが場を離れる場合」＝宣言者から見た相手が victim なので、
 *   宣言は `ctx.ownerState`（効果のコントローラー）側にある。
 * ⚠**場には残らない**＝行き先を変えるだけなので、場に残れる軸より必ず後ろへ並べる。
 * ⚠**既定の行き先が何であれトラッシュへ倒す**（原文「代わりにトラッシュに置かれる」）＝
 *   バニッシュ（→エナ）でも手札戻し（→手札）でも一律トラッシュ。
 */
function applyEffectLeaveToTrashRedirect(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
  eligible: boolean,
  reason: string,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent' || !eligible) return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  const removed = removeFromField(victimNum, state);
  const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
  return {
    ctx: addLog(setOwnerState(victimOwner, { ...removed, trash: [...removed.trash, victimNum] }, ctx),
      `${name}は場を離れる代わりにトラッシュへ（${reason}）`),
    replaced: true,
  };
}

/**
 * 🆕`frozenLeaveToTrash`（§5.3 `O-299` 第261バッチ・`WXEX1-30-E1`）＝
 * 「【常】：対戦相手の**凍結状態の**シグニが場を離れる場合、代わりにトラッシュに置かれる。」
 *
 * 🔴**旧実装はバトル経路にしか無かった**（`collectFrozenBanishOverrides` の呼び出しは
 *   `BattleScreen.tsx` のバトル解決2箇所だけ）＝原文「**場を離れる場合**」の効果側が恒久 no-op。
 * 🔑**collector は既存のものを再利用する**（並行する劣化軸を作らない＝第255/256 の教訓）。
 * ⚠**victim が凍結していること**が条件＝落とすと相手シグニの行き先を無条件でトラッシュへ倒す過剰実行。
 */
export function applyEffectLeaveFrozenToTrashSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  if (isZoneFrozen(state, zone) !== true) return { ctx, replaced: false };
  const declarer = ownerState('self', ctx);
  const { frozenLeaveToTrash } = collectFrozenBanishOverrides(
    declarer, state, ctx.isOwnerTurn ?? true, ctx.cardMap, ctx.effectsMap ?? new Map(), '', ctx.effectivePowers);
  return applyEffectLeaveToTrashRedirect(victimNum, victimOwner, ctx, frozenLeaveToTrash, '凍結シグニの行き先変更');
}

/**
 * 🆕`oppLeaveToTrash`（§5.3 `O-299` 第261バッチ・`WXDi-P04-037-E1`）＝
 * 「【常】：**対戦相手のターンの間**、対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる。」
 *
 * 🔴**旧実装は宣言を1度も読んでいなかった**（`CONTINUOUS` なので同名 STUB のハンドラ2本はどちらも
 *   呼ばれない＝真 no-op）。期間（「対戦相手のターンの間」）は `activeCondition` が持つ。
 */
export function applyEffectLeaveOppToTrashSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const declarer = ownerState('self', ctx);
  const victimState = ownerState(victimOwner, ctx);
  // ①【常】宣言（`WXDi-P04-037-E1`）と ②期間つき window（`WX24-P4-002-E1`③）の**どちらでも成立する**。
  //   ⚠②は `leaveToTrashWindowApplies`＝**バトル経路と共有する唯一の述語**（片側だけ読むと軸がずれる）。
  const eligible = collectOppSigniLeaveToTrash(
    declarer, victimState, ctx.isOwnerTurn ?? true, ctx.cardMap,
    ctx.effectsMap ?? new Map(), ctx.effectivePowers)
    || leaveToTrashWindowApplies(declarer, victimState, victimNum, ctx.cardMap, leaveWindowEnv(victimState, ctx));
  return applyEffectLeaveToTrashRedirect(victimNum, victimOwner, ctx, eligible, '相手ターン中の行き先変更');
}

/**
 * 🆕`selfFacedown`（§5.3 `O-299` 第262バッチ・2026-09-11・`WXDi-P00-038-E1`）＝
 * 「【常】：**対戦相手のターンの間**、このシグニが場を離れる場合、代わりにこれを**裏向きにしてもよい**。
 *  そうした場合、**次の次のあなたのメインフェイズ開始時**、これと同じシグニゾーンにシグニがない場合、
 *  これを表向きにし、対戦相手は手札を２枚捨てる。」
 *
 * 🔴**旧 live は別物だった**（置換も裏向きも無い `SEQUENCE`＝`CONTINUOUS` なので全部 no-op）。
 * 🔑**受け皿の半分は既存**＝`moveFieldSigniFacedown`（`facedownSigni.ts`）が「同じゾーンの裏向き枠へ移す」。
 *   足したのは**「次の次」を数える予約**（`pending_second_main_facedown_returns`）だけ。
 * ⚠**裏向き枠が埋まっていたら成立しない**（`moveFieldSigniFacedown` が空振りを返す）＝置換もしない。
 */
export function applyEffectLeaveSelfFacedownSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const zone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (zone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  for (const eff of declaredContinuousEffects(victimNum, state, ctx.cardMap)) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.id !== 'SELF_LEAVE_FACEDOWN_SECOND_MAIN') continue;
    if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, victimNum)) continue;
    const moved = moveFieldSigniFacedown(state, victimNum);
    if (!moved.target) return { ctx, replaced: false };   // 裏向き枠が埋まっている＝置換できない
    const nextState: PlayerState = {
      ...moved.state,
      pending_second_main_facedown_returns: [
        ...(moved.state.pending_second_main_facedown_returns ?? []),
        { cardNum: victimNum, zoneIndex: moved.target.zoneIndex, mainPhasesRemaining: 2, oppDiscard: 2 },
      ],
    };
    const name = cardOf(ctx.cardMap, victimNum)?.CardName ?? victimNum;
    return {
      ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
        `${name}は場を離れる代わりに裏向きになる（次の次の自分のメインフェイズ開始時に表向き）`),
      replaced: true,
    };
  }
  return { ctx, replaced: false };
}


export type LeaveSubstituteAxisId =
  | 'lrigAbility' | 'selfAbility' | 'powerReduction' | 'selfAbilityPay' | 'downProtector'
  | 'banishSubstitute' | 'replaceBanish' | 'noAbilityDeckBottom'
  // 🆕§5.3 `O-299`（2026-09-10）＝宣言は live に在るのに**どの collector も読んでいなかった**2形。
  | 'underCardsTrash' | 'selfDeckBottom'
  // 🆕§5.3 `O-299`（2026-09-11 第260バッチ）＝**バトル経路にしか無かった置換を効果離場へ持ち上げた**3軸。
  //   原文はどれも「（対戦相手の効果によって）**場を離れる場合**」＝バトルに限らない。
  | 'selfDown' | 'selfExile' | 'resonaSelfTrash'
  // 🆕§5.3 `O-299`（2026-09-11 第261バッチ）＝**離場させた側**が宣言する「行き先の差し替え」2軸と、
  //   バニッシュ限定だったアクセ対価を全離場へ広げた1軸。
  | 'acceExile' | 'frozenLeaveToTrash' | 'oppLeaveToTrash'
  // 🆕§5.3 `O-299`（2026-09-11 第262バッチ）＝離場を「裏向き」で置換し、次の次の自メイン開始時に戻す。
  | 'selfFacedown'
  // 🆕2026-12-13＝アクセ自身の「代わりにこのカードをトラッシュに置く」（`WXK04-031-E2`・強制・原因を限定しない）。
  | 'acceSelfTrash';

export interface LeaveSubstituteOption {
  axis: LeaveSubstituteAxisId;
  /**
   * 決定を state に刻むための安定キー（`PlayerState.leave_substitute_choices` の値）。
   * ⚠**盤面から再導出できる情報だけで組む**＝pause を跨いだあとに `collectLeaveSubstituteOptions` を
   *   引き直して同じキーが出せなければ、その決定は「もう成立しない」として通常の移動に倒す。
   */
  key: string;
  /** 原文の語尾由来。`mandatory` は選択肢に出さず必ず適用する。 */
  kind: 'mandatory' | 'optional';
  /** 🆕2026-12-24＝強制だが**どう行うか**（どのカードを置くか）を選ぶ。候補が2つ以上なら「置換しない」の無い問いを出す。 */
  pickOne?: boolean;
  /** 対話UI／ログ用の短い説明（この置換を選ぶと何が起きるか）。 */
  label: string;
  /**
   * engine の自動 policy で選んでよいか。`false` は**対話が来るまで適用しない**もの
   * （現状 `WX14-026` の `lifeCrash` だけ＝【ライフバースト】確認フローを同期的に差し込めない）。
   */
  autoEligible: boolean;
  /**
   * この置換を適用した後の ctx（**投機実行済み**）。`ExecCtx` は `setOwnerState`／`addLog` とも
   * 不変なので、採用しなかった候補の ctx は捨てるだけで副作用は残らない（ログも漏れない）。
   */
  resultCtx: ExecCtx;
}

/**
 * 🆕`downProtector`（§5.3 `O-202`・2026-09-02・`WXEX2-28-E1`）＝
 * 「あなたの＜X＞のシグニ1体が**対戦相手の効果によって**場を離れる場合、
 *  代わりに**アップ状態のこのシグニをダウンして**もよい」＝**宣言者が自分をダウンして身代わりになる**置換。
 *
 * 🔴旧 live は素の `CONTINUOUS DOWN{thisCardOnly, optional}`＝**CONTINUOUS は `executeAction` を通らない**ので
 *   恒久 no-op（`LIFE_CRASH_REPLACE` 系と同じ壊れ方）。守りが1回も働いていなかった＝過小の側。
 * ⚠**宣言者がアップでないと成立しない**（原文「アップ状態のこのシグニを」）＝ダウン済みでは払えない。
 * ⚠**無料の軸より後ろ**に置く（`selfAbilityPay` と同じ規約）＝タダで済む置換があるのに資源を払わない。
 */
export function applyEffectLeaveDownProtectorSubstitute(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
): { ctx: ExecCtx; replaced: boolean } {
  if (victimOwner !== 'opponent') return { ctx, replaced: false };
  const state = ownerState(victimOwner, ctx);
  const victimZone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (victimZone < 0) return { ctx, replaced: false };
  const attackerState = ownerState('self', ctx);
  const victimOwnerTurn = ctx.isOwnerTurn === undefined ? false : !ctx.isOwnerTurn;
  const victimCard = cardOf(ctx.cardMap, victimNum);
  for (let zi = 0; zi < state.field.signi.length; zi++) {
    const declarer = state.field.signi[zi]?.at(-1);
    if (!declarer) continue;
    // 🔴**宣言者自身がアップ**でなければ払えない（原文「アップ状態のこのシグニを」）。
    if (state.field.signi_down?.[zi] === true) continue;
    for (const eff of declaredContinuousEffects(declarer, state, ctx.cardMap)) {
      if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.id !== 'EFFECT_LEAVE_REPLACE_WITH_DOWN_SELF') continue;
      const spec = act.leaveDownProtector;
      if (!spec) continue;
      if (!checkActiveCondition(acAll(eff)!, state, attackerState, victimOwnerTurn, ctx.cardMap, declarer)) continue;
      // ⚠victim 条件は**盤面状態込み**で見る（他軸と同じ規約）。
      if (spec.victimFilter
        && (!matchesFilter(victimCard, spec.victimFilter) || !matchesStateFilter(state, victimZone, spec.victimFilter, ctx.cardMap))) continue;
      const newDown = [...(state.field.signi_down ?? [false, false, false])];
      newDown[zi] = true;
      const nextState: PlayerState = { ...state, field: { ...state.field, signi_down: newDown } };
      const vName = victimCard?.CardName ?? victimNum;
      const dName = cardOf(ctx.cardMap, declarer)?.CardName ?? declarer;
      return {
        ctx: addLog(setOwnerState(victimOwner, nextState, ctx),
          `${dName}をダウンし、${vName}の場離れを置換`),
        replaced: true,
      };
    }
  }
  return { ctx, replaced: false };
}

/**
 * 離場置換の候補を**適用せずに**列挙する（決定層の enumerate 側・続き429）。
 *
 * 並びは従来の適用順そのまま＝①`lrigAbility`（強制）→②`powerReduction`→
 * ③`isBanish` なら F-3 身代わり／そうでなければ `replaceBanish`→④`noAbilityDeckBottom`（強制）。
 * ⚠**この並びを変えると `autoChooseLeaveSubstitute` の選択が変わる**＝挙動が変わる。
 *
 * ⚠③の2本が排他なのは原文の条件が排他だから（`replaceBanish`＝「その移動がバニッシュによるもので
 * ないなら」／F-3＝「バニッシュされる場合」）。`isBanish` を1つのフラグにまとめてあるのは、
 * 離場経路を新設した人が片方だけ書いて取りこぼすのを防ぐため。
 */
/** 🆕§5.3 `O-558`＝離場置換の軸を「被害側＝opponent」の向きで呼ぶために盤面の向きを入れ替える（2回で元に戻る）。 */
function flipLeaveCtx(c: ExecCtx): ExecCtx {
  return {
    ...c,
    ownerState: c.otherState, otherState: c.ownerState,
    isOwnerTurn: c.isOwnerTurn === undefined ? undefined : !c.isOwnerTurn,
    ownEffectImmuneNums: c.otherEffectImmuneNums, otherEffectImmuneNums: c.ownEffectImmuneNums,
  };
}

export function collectLeaveSubstituteOptions(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
  opts?: { isBanish?: boolean; anyCause?: boolean },
): LeaveSubstituteOption[] {
  // 🆕§5.3 `O-558`（2026-12-02）＝**自分の効果で自分のシグニ**が場を離れる＝原因は「対戦相手の効果」ではない。
  //   各軸は「効果の使用者＝self／被害側＝opponent」の向きで書かれているので、盤面の向きを入れ替えて同じ軸を通し、
  //   原因を限定しない軸だけを効かせる（`anyCause`）。結果は元の向きへ戻す。
  if (victimOwner === 'self') {
    return collectLeaveSubstituteOptions(victimNum, 'opponent', flipLeaveCtx(ctx), { ...opts, anyCause: true })
      .map(o => ({ ...o, resultCtx: flipLeaveCtx(o.resultCtx) }));
  }
  const out: LeaveSubstituteOption[] = [];
  // 🆕§5.3 `O-558`＝原因を限定しない置換（原文「〜が場を離れる場合」）の軸だけ。
  //   ほかの軸（ルリグ／能力を失う・身代わり・ダウン・レゾナの守り）は原文が「対戦相手の効果によって」と限定している。
  const ANY_CAUSE_AXES = new Set<string>(['acceSelfTrash', 'underCardsTrash', 'selfFacedown', 'acceExile', 'selfDeckBottom', 'selfExile',
    'frozenLeaveToTrash', 'oppLeaveToTrash', 'noAbilityDeckBottom']);
  const push = (
    axis: LeaveSubstituteAxisId, kind: 'mandatory' | 'optional', label: string,
    r: { ctx: ExecCtx; replaced: boolean },
  ) => { if (r.replaced && (!opts?.anyCause || ANY_CAUSE_AXES.has(axis))) out.push({ axis, key: axis, kind, label, autoEligible: true, resultCtx: r.ctx }); };

  // 🆕2026-12-13＝アクセ自身の強制の置換（`WXK04-031-E2`）。バニッシュのときだけ。
  if (opts?.isBanish) push('acceSelfTrash', 'mandatory', '代わりに付いている【アクセ】をトラッシュに置く',
    applyEffectLeaveAcceSelfTrashSubstitute(victimNum, victimOwner, ctx));
  push('lrigAbility', 'mandatory', '代わりにルリグがこの能力を失う',
    applyEffectLeaveLrigAbilitySubstitute(victimNum, victimOwner, ctx));
  // §6.4 O-10（続き507）＝シグニ自身の「代わりにこの能力を失う」。原文に「してもよい」が無いので
  // **強制**（`lrigAbility` と同じ扱い）。⚠`lrigAbility` の直後に置く＝どちらも強制なので、
  // 順序を任意軸より後ろにすると「任意置換を辞退したのに強制が効かない」形の取りこぼしになる。
  push('selfAbility', 'mandatory', '代わりにこのシグニがこの能力を失う',
    applyEffectLeaveSelfAbilitySubstitute(victimNum, victimOwner, ctx));
  push('powerReduction', 'optional', '代わりに身代わりシグニのパワーを下げる',
    applyEffectLeavePowerReductionSubstitute(victimNum, victimOwner, ctx));
  // §6.4 O-10（続き511）＝コスト付きの「代わりにこの能力を失う」。⚠**無料の軸より後ろ**に置く
  //   （自動 policy は先頭から採るので、先に置くとタダで済む置換があるのに資源を払ってしまう）。
  push('selfAbilityPay', 'optional', '〈コスト〉を払って場離れを置換する',
    applyEffectLeavePayLoseSelfAbilitySubstitute(victimNum, victimOwner, ctx));
  // §5.3 `O-202`（2026-09-02）＝宣言者が自分をダウンして身代わりになる。⚠無料の軸より後ろに置く。
  push('downProtector', 'optional', '代わりに宣言者のシグニをダウンする',
    applyEffectLeaveDownProtectorSubstitute(victimNum, victimOwner, ctx));
  // 🆕§5.3 `O-299`（2026-09-10）＝下のカードを対価にする軸。⚠**無料の軸より後ろ**
  //   （自動 policy は先頭から採るので、先に置くとタダで済む置換があるのに札を捨ててしまう）。
  push('underCardsTrash', 'optional', '代わりにこのシグニの下のカードをトラッシュに置く',
    applyEffectLeaveUnderCardsTrashSubstitute(victimNum, victimOwner, ctx, opts?.anyCause));
  // 🆕§5.3 `O-299`（2026-09-11 第260バッチ）＝**場に残れる**置換なので `selfDeckBottom` 等より前。
  //   ⚠`selfDown` は資源を払わないが、盤面をまったく変えない軸（`selfAbility`／`powerReduction`）
  //   よりは損（ダウンする）なので、有料軸と同じ位置に置く。
    push('selfDown', 'optional', '代わりにこのシグニをダウンする',
    applyEffectLeaveSelfDownSubstitute(victimNum, victimOwner, ctx));
  push('resonaSelfTrash', 'optional', '代わりに宣言者のシグニを場からトラッシュに置く',
    applyEffectLeaveResonaSelfTrashSubstitute(victimNum, victimOwner, ctx));
  // 🆕§5.3 `O-299`（2026-09-11 第262バッチ）＝**場（のゾーン）には残る**（裏向きになるだけ）ので、
  //   行き先を変える軸より前に置く。
  push('selfFacedown', 'optional', '代わりにこれを裏向きにする',
    applyEffectLeaveSelfFacedownSubstitute(victimNum, victimOwner, ctx));
  // 🆕2026-12-04＝**F-3 の身代わりは原因を限定しない**（原文は全件「〜がバニッシュされる場合」＝限定はあっても
  //   「対戦相手のターンの間」だけ＝`collectBanishSubstitutes` が見る）。🔴旧＝自分の効果によるバニッシュ（`anyCause`）では
  //   出さなかった＝《デモン・トゥーム》で自分の＜悪魔＞をバニッシュするとき、パイモンの【チャーム】置換が選べなかった（公式FAQ `WD14-007`）。
  if (opts?.isBanish) {
    // ⚠**engine が徴収できないコストは列挙しない**（§3 (cxxix)＝落とすと apply 側の末尾へ流れて
    //   「0枚トラッシュ」で成立し、コスト0でバニッシュを回避できてしまう）。
    for (const choice of collectEffectBanishSubstituteChoices(victimNum, victimOwner, ctx)
      .filter(isImplementedSubstituteCost)) {
      out.push({
        axis: 'banishSubstitute',
        key: `banishSubstitute:${choice.sourceNum}:${
          choice.kind === 'sacrifice' ? choice.sacrificeNum
          : choice.kind === 'trash_charm' ? `charm${choice.zoneIndex}`
          : choice.kind === 'exile_acce' ? `acce${choice.acceNum}`
          : choice.kind === 'trash_under' ? `under${choice.count}:${(choice.cardNums ?? []).join('/')}`
          : choice.kind === 'trash_acce' ? `trashAcce${choice.acceNum}`
          : choice.kind === 'self_down' ? 'selfDown'
          : choice.kind === 'down_under_energy' ? `downUnder${choice.underNum}/${choice.energyNum}`
          : `${choice.costType}${choice.amount}${choice.cardNums ? `:${choice.cardNums.join('/')}` : ''}`}`,
        ...(choice.kind === 'trash_under' && choice.mandatory ? { kind: 'mandatory' as const, pickOne: true } : { kind: 'optional' as const }),
        label: choice.kind === 'sacrifice'
          ? `代わりに${cardOf(ctx.cardMap, choice.sacrificeNum)?.CardName ?? choice.sacrificeNum}をバニッシュする`
          // 🆕§5.3 `O-58` 段2＝付いている札を対価にする2枝。⚠アクセ除外はダウンが付くので明示する。
          : choice.kind === 'trash_charm' ? '代わりに付いている【チャーム】をトラッシュに置く'
          : choice.kind === 'exile_acce'
            ? `代わりに${cardOf(ctx.cardMap, choice.acceNum)?.CardName ?? choice.acceNum}をゲームから除外する（このシグニはダウンする）`
          : choice.kind === 'trash_under' ? `代わりに下の${banishSubstitutePaidNames(choice, ctx.cardMap)}をトラッシュに置く`
          : choice.kind === 'trash_acce' ? `代わりに付いている【アクセ】《${cardOf(ctx.cardMap, choice.acceNum)?.CardName ?? choice.acceNum}》をトラッシュに置く`
          : choice.kind === 'self_down' ? '代わりにこのシグニをダウンする'
          : choice.kind === 'down_under_energy' ? `代わりにこのシグニをダウンし、${banishSubstitutePaidNames(choice, ctx.cardMap)}をトラッシュに置く`
          : choice.costType === 'discardSpell' ? `代わりに手札からスペル${choice.amount}枚${choice.cardNums ? `（${banishSubstitutePaidNames(choice, ctx.cardMap)}）` : ''}を捨てる`
          : choice.costType === 'trashStackSpell' ? `代わりにこのシグニの下からスペル${choice.amount}枚${choice.cardNums ? `（${banishSubstitutePaidNames(choice, ctx.cardMap)}）` : ''}をトラッシュに置く`
          : `代わりにライフクロス${choice.amount}枚をクラッシュする`,
        autoEligible: banishSubstituteAutoEligible(choice),
        resultCtx: applyEffectBanishSubstituteChoice(victimNum, victimOwner, choice, ctx),
      });
    }
  } else {
    if (!opts?.anyCause) push('replaceBanish', 'optional', '代わりにそのシグニをバニッシュする',
      applyEffectLeaveReplaceBanishSubstitute(victimNum, victimOwner, ctx));
    // 🆕§5.3 `O-299`（2026-09-11 第261バッチ）＝**アクセ対価はバニッシュ限定ではない**
    //   （`WXDi-P09-TK03A-E1`「これにアクセされているシグニが**場を離れる場合**、代わりにこれを
    //   ゲームから除外してもよい。そうした場合、そのシグニをダウンする」）。
    // 🔑**既存の choice 列挙と apply をそのまま使う**＝`exile_acce` だけを取り出して非バニッシュ枝へ回す。
    //   ⚠他の kind（`sacrifice`／`trash_charm`／`pay_cost`）は原文が「バニッシュされる場合」なので出さない。
    for (const choice of collectEffectBanishSubstituteChoices(victimNum, victimOwner, ctx)
      .filter(c => c.kind === 'exile_acce')) {
      out.push({
        axis: 'acceExile',
        key: `acceExile:${choice.sourceNum}:${choice.acceNum}`,
        kind: 'optional',
        label: `代わりに${cardOf(ctx.cardMap, choice.acceNum)?.CardName ?? choice.acceNum}をゲームから除外する（このシグニはダウンする）`,
        autoEligible: true,
        resultCtx: applyEffectBanishSubstituteChoice(victimNum, victimOwner, choice, ctx),
      });
    }
  }
  // 🆕§5.3 `O-299`（2026-09-10）＝自衛の「代わりにデッキの一番下へ」。
  //   ⚠**場は離れる**ので、場に残れる軸（上の6本）より後ろに置く。
  push('selfDeckBottom', 'optional', '代わりにこれをデッキの一番下に置く',
    applyEffectLeaveSelfDeckBottomSubstitute(victimNum, victimOwner, ctx));
  // 🆕§5.3 `O-299`（2026-09-11 第260バッチ）＝**場は離れる**行き先変更なので最後尾の group へ。
  push('selfExile', 'mandatory', '代わりにこれをゲームから除外する',
    applyEffectLeaveSelfExileSubstitute(victimNum, victimOwner, ctx));
  // 🆕§5.3 `O-299`（2026-09-11 第261バッチ）＝**離場させた側**が宣言する行き先の差し替え。
  //   ⚠**場には残らない**ので、場に残れる軸をすべて試したあとに置く（守りが優先される）。
  push('frozenLeaveToTrash', 'mandatory', '代わりにトラッシュに置かれる（凍結）',
    applyEffectLeaveFrozenToTrashSubstitute(victimNum, victimOwner, ctx));
  push('oppLeaveToTrash', 'mandatory', '代わりにトラッシュに置かれる（相手ターン中）',
    applyEffectLeaveOppToTrashSubstitute(victimNum, victimOwner, ctx));
  push('noAbilityDeckBottom', 'mandatory', '代わりにデッキの一番下に置く',
    applyEffectLeaveNoAbilityDeckBottomSubstitute(victimNum, victimOwner, ctx));
  return out;
}

/**
 * engine の現行 policy＝**成立した最初の1本を適用する**（決定論的近似）。
 *
 * ⚠`optional`（原文「してもよい」）を勝手に適用しているのはこの policy であって、列挙側ではない。
 * **対話化はこの関数を差し替えるだけ**＝`collectLeaveSubstituteOptions` の結果を被害側プレイヤーへ
 * `CHOOSE{opponentResponds:true}` で出し、選ばれた option の `resultCtx` を採る（§6.4 の残作業）。
 * `mandatory` は選択肢に出さず必ず適用すること（原文に「してもよい」が無い）。
 */
export function autoChooseLeaveSubstitute(
  options: readonly LeaveSubstituteOption[],
): LeaveSubstituteOption | null {
  return options.find(o => o.autoEligible) ?? null;
}

/** 被害側が下した決定を1件消費する（`ctx` から取り除いた新しい ctx を返す）。 */
function consumeLeaveSubstituteDecision(
  victimNum: string, victimOwner: Owner, ctx: ExecCtx,
): { decision: string | undefined; ctx: ExecCtx } {
  const state = ownerState(victimOwner, ctx);
  const decision = state.leave_substitute_choices?.[victimNum];
  if (decision === undefined) return { decision, ctx };
  const rest = { ...state.leave_substitute_choices };
  delete rest[victimNum];
  return {
    decision,
    ctx: setOwnerState(victimOwner,
      { ...state, leave_substitute_choices: Object.keys(rest).length > 0 ? rest : undefined }, ctx),
  };
}

/**
 * 被害側の決定（`leave_substitute_choices`）があればそれを、無ければ現行 policy を採る。
 *
 * ⚠**「置換しない」を選んでも `mandatory` 軸は適用する**＝原文に「してもよい」が無い置換
 * （`WXEX2-30`／`SPDi44-08`）はプレイヤーが断れない。任意軸を辞退した結果として強制軸が
 * 残るなら、そちらは必ず効く。
 * ⚠**決定は再検証する**＝pause 中に盤面が変わって同じ key の候補が出せないなら、
 * 黙って「置換しない」に倒す（存在しない身代わりを適用して盤面を壊さない）。
 */
export function applyEffectLeaveSubstitutes(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
  /** `anyCause`＝原因が「対戦相手の効果」ではない（パワー0のルール処理＝§5.3 `O-558`）。自分の効果で自分のシグニのときは自動で立つ。 */
  opts?: { isBanish?: boolean; anyCause?: boolean },
): { ctx: ExecCtx; replaced: boolean } {
  const consumed = consumeLeaveSubstituteDecision(victimNum, victimOwner, ctx);
  const base = consumed.ctx;
  const options = collectLeaveSubstituteOptions(victimNum, victimOwner, base, opts);
  const chosen = consumed.decision === undefined
    ? autoChooseLeaveSubstitute(options)
    : (options.find(o => o.key === consumed.decision && (o.kind === 'optional' || o.pickOne))
       ?? options.find(o => o.kind === 'mandatory')
       ?? null);
  return chosen ? { ctx: chosen.resultCtx, replaced: true } : { ctx: base, replaced: false };
}

/**
 * 🆕§5.3 `O-558`（2026-12-02）＝**パワー0以下のルール処理**によるバニッシュに、原因を限定しない離場置換を当てる。
 * 原文「このシグニが場を離れる場合、代わりに〜」「対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」は
 * 原因を問わない＝ルール処理でも効く。旧＝ルール処理（`ruleChecks.checkAndBanishPowerZero`）は置換を1つも見ていなかった。
 * 🔑盤面は「被害側の対戦相手＝self／被害側＝opponent」の向きで組んで、効果経路と同じ受け皿（`applyEffectLeaveSubstitutes`）を通す。
 * ⚠ルール処理には問いを挟めない＝任意の置換は既定の方針（成立した最初の1本）で適用する（効果経路で決定が無いときと同じ近似）。
 */
export function applyRuleBanishLeaveSubstitute(
  victimNum: string,
  victimState: PlayerState,
  victimOppState: PlayerState,
  isVictimOppTurn: boolean,
  cardMap: Map<string, import('../types').CardData>,
  effectsMap: Map<string, CardEffect[]> | undefined,
  phase?: string,
): { replaced: boolean; victimState: PlayerState; victimOppState: PlayerState; logs: string[] } {
  const ctx = {
    ownerState: victimOppState, otherState: victimState, cardMap, effectsMap, logs: [],
    isOwnerTurn: isVictimOppTurn, currentPhase: phase,
  } as unknown as ExecCtx;
  const r = applyEffectLeaveSubstitutes(victimNum, 'opponent', ctx, { isBanish: true, anyCause: true });
  return { replaced: r.replaced, victimState: r.ctx.otherState, victimOppState: r.ctx.ownerState, logs: r.ctx.logs };
}

/**
 * 🆕2026-12-06（§5.8 `WX04-052`）＝**同時に場を離れる複数枚の置換は、移動の前の盤面で全部決める**。
 * 🔴旧は1枚ずつ「置換を見る → 移動」を繰り返していた＝置換の**元**（`WX04-052-E1`《パイモン》の【常】など）が
 *   先に場を離れると、あとの1枚の置換が成立しなくなった（「すべてのシグニをバニッシュ」でチャームを使うと選んでもバニッシュされた）。
 *   同時に移動するカードには、移動の前に存在した置換が全部効く。
 * 返り値の `replaced` に入った札は移動しない（置換済み）。`preShield` は「次にバニッシュされない」盾などを先に見る口。
 */
function decideLeaveSubstitutesFirst(
  selected: readonly string[],
  ownerOf: (num: string, c: ExecCtx) => Owner,
  ctx: ExecCtx,
  opts?: { isBanish?: boolean; preShield?: (num: string, own: Owner, c: ExecCtx) => ExecCtx | null },
): { ctx: ExecCtx; replaced: Set<string> } {
  let cur = ctx;
  const replaced = new Set<string>();
  const owners = new Map(selected.map(n => [n, ownerOf(n, ctx)]));
  for (const num of selected) {
    const own = owners.get(num)!;
    if (!isOnFieldTop(num, own, cur)) continue;   // 別の置換（身代わり）で先に場を離れた／場の一番上ではない
    const shielded = opts?.preShield?.(num, own, cur);
    if (shielded) { cur = shielded; replaced.add(num); continue; }
    const sub = applyEffectLeaveSubstitutes(num, own, cur, opts?.isBanish ? { isBanish: true } : undefined);
    cur = sub.ctx;              // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
    if (sub.replaced) replaced.add(num);
  }
  return { ctx: cur, replaced };
}

/**
 * その instance がまだ**シグニゾーンの一番上**に居るか（§3 (cxxvi) の再処理ガード）。
 *
 * 🔑**離場の per-card ループは「選んだ時点の盤面」で回る**ので、ループ中に別の victim の身代わりが
 * 成立して**先にこの instance が場を離れている**ことがある（相互身代わり＝A が B を、B が A を指定）。
 * そのまま `removeFromField`（空振り）→移動先へ push すると、**同じ instance がエナ/トラッシュに2枚**現れる。
 * ⚠**`at(-1)` で見る**＝下のカードは「場のシグニ」ではない（EXILE の下カード経路だけは別判定なので、
 * このヘルパを使わないこと）。
 */
function isOnFieldTop(num: string, owner: Owner, ctx: ExecCtx): boolean {
  return fieldSigniStacks(ownerState(owner, ctx)).some(st => st?.at(-1) === num);   // 🆕§5.3 `O-538` 段階5＝チアゾーンも「場」
}

/**
 * その victim について**被害側に問うべき任意置換**があるか（`hoistLeaveSubstituteAsks` の判定）。
 *
 * - 既に決定済みなら問わない（同じ問いを2回出さない）。
 * - `mandatory` が先に成立するなら問わない＝強制置換が勝つので選択の余地が無い。
 * - `optional` が1つでもあれば問う。⚠`autoEligible:false`（`WX14-026` の lifeCrash）も**問う**＝
 *   対話でなら選べる（engine の自動適用ができないだけ）。ここが M1 で列挙側に載せておいた効き目。
 */
export function leaveSubstituteAskOptions(
  victimNum: string,
  victimOwner: Owner,
  ctx: ExecCtx,
  opts?: { isBanish?: boolean },
): LeaveSubstituteOption[] {
  if (ownerState(victimOwner, ctx).leave_substitute_choices?.[victimNum] !== undefined) return [];
  const options = collectLeaveSubstituteOptions(victimNum, victimOwner, ctx, opts);
  const picks = options.filter(o => o.pickOne);
  if (options.length === 0 || (options[0].kind === 'mandatory' && !(options[0].pickOne && picks.length > 1))) return [];
  return options.filter(o => o.kind === 'optional' || (o.pickOne && picks.length > 1));
}

/**
 * 離場置換の「先に全部聞く」チェーンを組む（§6.4 M2・続き430）。
 *
 * 🔑**設計の要点＝離場ループの途中では pause しない**。engine には「per-card ループの途中で中断して
 * 残りを再開する」機構が無い（`resumeSelectTarget` の per-card ループは pause すると残りを落とすため、
 * ADD_TO_FIELD 等は個別に特例回避してある）。そこで**移動を1つも適用する前に**、対象すべてについて
 * 被害側へ問い、決定を `PlayerState.leave_substitute_choices` に刻んでから、**従来どおり同期的に**
 * 適用する。決定は PlayerState なので pause を跨いで自動的に保持される（`banish_substitute_choice` と同型）。
 *
 * - 問う相手は**被害側**＝`CHOOSE{opponentResponds:true}`（`victimOwner==='opponent'` のときだけ
 *   任意置換が成立するので、応答者は常に効果主の対戦相手）。
 * - 問う必要が1体も無ければ `null` を返す＝**呼び出し側は従来の同期パスをそのまま走らせる**
 *   （＝大多数の盤面でコードパスが変わらない＝退化リスクを新経路だけに閉じ込める）。
 * - `then` は「問い終わったあとに実行する本来の処理」。
 */
/**
 * `applyDirectAction` が離場置換を通すアクション型（＝原文「場を離れる場合」の対象）。
 * ⚠**ここに足し忘れると、その移動だけ置換の対話を素通りする**（`applyEffectLeaveSubstitutes` の
 *   呼び出し箇所と1対1で対応させること）。
 */
const LEAVE_MOVE_ACTION_TYPES = new Set(['BANISH', 'BOUNCE', 'SEND_TO_ENERGY', 'TRASH', 'EXILE', 'TRANSFER_TO_DECK']);

/** その離場アクションで被害側へ問うべき任意置換があるか（`hoistLeaveSubstituteAsks` の呼び出し前判定）。 */
export function leaveSubstituteAskQueue(
  actionType: string,
  cardNums: readonly string[],
  ctx: ExecCtx,
): { queue: string[]; isBanish: boolean; victimOwner: Owner } {
  if (!LEAVE_MOVE_ACTION_TYPES.has(actionType)) return { queue: [], isBanish: false, victimOwner: 'opponent' };
  const isBanish = actionType === 'BANISH';
  const queue = cardNums.filter(n =>
    fieldSigniStacks(ctx.otherState).some(st => st?.at(-1) === n)
    && (leaveSubstituteAskOptions(n, 'opponent', ctx, { isBanish }).length > 0 || (isBanish && banishDestAskOptions(n, 'opponent', ctx).length > 0)));
  if (queue.length > 0) return { queue, isBanish, victimOwner: 'opponent' };
  // 🆕§5.3 `O-558`＝自分の効果で自分のシグニが場を離れる＝原因を限定しない任意置換は**自分に**問う。
  //   ⚠相手側を先に問い切ってから（決定済みは問わない）同じ action へ再入したときにここへ来る。
  const selfQueue = cardNums.filter(n =>
    fieldSigniStacks(ctx.ownerState).some(st => st?.at(-1) === n)
    && (leaveSubstituteAskOptions(n, 'self', ctx, { isBanish }).length > 0 || (isBanish && banishDestAskOptions(n, 'self', ctx).length > 0)));
  return { queue: selfQueue, isBanish, victimOwner: 'self' };
}

/**
 * 🆕2026-12-22（§5.3 `O-607`・公式FAQ `WX25-CP1-003`）＝効果でバニッシュされるシグニの行き先の置換が2つ以上重なっていて、まだ決めていないなら、その選択肢。
 *   場を離れる置換（身代わり）を選んでいれば問わない（バニッシュされない）。
 */
export function banishDestAskOptions(victimNum: string, victimOwner: Owner, ctx: ExecCtx): import('../types').BanishDestination[] {
  const st = ownerState(victimOwner, ctx);
  if (st.banish_destination_choices?.[victimNum] !== undefined) return [];
  const leaveSub = st.leave_substitute_choices?.[victimNum];
  if (leaveSub !== undefined && leaveSub !== 'none') return [];
  if (!fieldSigniStacks(st).some(s => s?.at(-1) === victimNum)) return [];
  const opts = banishDestinationOptions(st, ownerState(victimOwner === 'self' ? 'opponent' : 'self', ctx), victimNum, banishRedirectOpts(ctx, st, victimNum));
  return opts.length > 1 ? opts : [];
}

export function hoistLeaveSubstituteAsks(
  victims: readonly string[],
  victimOwner: Owner,
  ctx: ExecCtx,
  then: EffectAction,
  opts?: { isBanish?: boolean },
): ExecResult | null {
  const queue = victims.filter(v => leaveSubstituteAskOptions(v, victimOwner, ctx, opts).length > 0);
  if (queue.length === 0) return null;
  return executeAction(makeLeaveSubAsk(queue, victimOwner, then, opts), ctx);
}

/** 🆕`O-607`＝バニッシュの行き先の表示（画面の `BANISH_DESTINATION_LABEL` と同じ文言）。 */
const BANISH_DESTINATION_LABEL_ENGINE: Record<import('../types').BanishDestination, string> = {
  trash: 'トラッシュに置く', deck_bottom: 'デッキの一番下に置く', hand: '手札に加える', exile: 'ゲームから除外する',
};

/** 何もしない action（ask チェーンの末端が空のとき用）。 */
const noOpAction = (): EffectAction =>
  ({ type: 'STUB', id: 'INTERNAL_LEAVE_SUB_NOOP' } as unknown as EffectAction);

function makeLeaveSubAsk(
  queue: string[], victimOwner: Owner, then: EffectAction, opts?: { isBanish?: boolean },
): EffectAction {
  return {
    type: 'STUB', id: 'INTERNAL_LEAVE_SUB_ASK',
    leaveSub: { queue, victimOwner, ...(opts?.isBanish ? { isBanish: true } : {}) },
    thenAction: then,
  } as unknown as EffectAction;
}

/**
 * `INTERNAL_LEAVE_SUB_ASK` の本体＝待ち行列の先頭1体について被害側へ CHOOSE を出す。
 * 候補が無くなっていたら（盤面が変わった／既に決定済み）その1体は飛ばして次へ進む。
 */
export function execLeaveSubAsk(stub: StubAction, ctx: ExecCtx): ExecResult {
  const spec = stub.leaveSub ?? {};
  const victimOwner: Owner = spec.victimOwner ?? 'opponent';
  const isBanish = spec.isBanish;
  const then = (stub as unknown as { thenAction?: EffectAction }).thenAction;
  const queue = [...(spec.queue ?? [])];
  while (queue.length > 0) {
    const victim = queue.shift()!;
    const options = leaveSubstituteAskOptions(victim, victimOwner, ctx, { isBanish });
    // 🆕`O-607`＝身代わりを問い終えた（または無い）バニッシュの victim は、行き先の置換が重なっていれば行き先を問う。
    const destOpts = isBanish && options.length === 0 ? banishDestAskOptions(victim, victimOwner, ctx) : [];
    if (destOpts.length > 0) {
      const restD: EffectAction | undefined = queue.length > 0 ? makeLeaveSubAsk(queue, victimOwner, then ?? noOpAction(), { isBanish }) : then;
      const victimNameD = cardOf(ctx.cardMap, victim)?.CardName ?? victim;
      return needsInteraction(addLog(ctx, `${victimNameD}のバニッシュの行き先を選びます${victimOwner === 'opponent' ? '（対戦相手が選択）' : ''}`), {
        type: 'CHOOSE',
        count: 1,
        opponentResponds: victimOwner === 'opponent',
        leaveSubstituteAsk: true,
        banishDestinationAsk: true,
        options: destOpts.map(d => ({ id: d, label: BANISH_DESTINATION_LABEL_ENGINE[d], available: true,
          action: { type: 'STUB', id: 'INTERNAL_LEAVE_SUB_DECIDE', leaveSub: { victim, choice: d, victimOwner, dest: true } } as unknown as EffectAction })),
        ...(restD ? { continuation: restD } : {}),
      });
    }
    if (options.length === 0) continue;
    // 🆕`O-607`＝身代わりを「置換しない」にしたら行き先も問うので、同じ victim をもう一度並べる（問うものが無ければ飛ばされる）。
    const restQueue = isBanish ? [victim, ...queue] : queue;
    const rest: EffectAction | undefined = restQueue.length > 0
      ? makeLeaveSubAsk(restQueue, victimOwner, then ?? noOpAction(), { isBanish })
      : then;
    const decide = (choice: string): EffectAction => ({
      type: 'STUB', id: 'INTERNAL_LEAVE_SUB_DECIDE',
      leaveSub: { victim, choice, victimOwner },
    } as unknown as EffectAction);
    const victimName = cardOf(ctx.cardMap, victim)?.CardName ?? victim;
    // 🆕§5.3 `O-558`＝被害側が自分（自分の効果で自分のシグニ）なら自分が選ぶ。
    return needsInteraction(addLog(ctx, `${victimName}の場離れを置換しますか？${victimOwner === 'opponent' ? '（対戦相手が選択）' : ''}`), {
      type: 'CHOOSE',
      count: 1,
      opponentResponds: victimOwner === 'opponent',
      leaveSubstituteAsk: true,
      options: [
        ...options.map(o => ({ id: o.key, label: o.label, available: true, action: decide(o.key) })),
        ...(options.some(o => o.pickOne) ? [] : [{ id: 'none', label: '置換しない', available: true, action: decide('none') }]),
      ],
      ...(rest ? { continuation: rest } : {}),
    });
  }
  return then ? executeAction(then, ctx) : done(ctx);
}

/** `INTERNAL_LEAVE_SUB_DECIDE` の本体＝被害側の決定を state に刻むだけ（適用は移動の直前）。 */
export function execLeaveSubDecide(stub: StubAction, ctx: ExecCtx): ExecResult {
  const spec = stub.leaveSub ?? {};
  const victim = spec.victim;
  if (!victim) return done(ctx);
  const victimOwner: Owner = spec.victimOwner ?? 'opponent';
  const state = ownerState(victimOwner, ctx);
  if (spec.dest) {
    const dests = { ...(state.banish_destination_choices ?? {}), [victim]: spec.choice as import('../types').BanishDestination };
    return done(setOwnerState(victimOwner, { ...state, banish_destination_choices: dests }, ctx));
  }
  const next = { ...(state.leave_substitute_choices ?? {}), [victim]: spec.choice ?? 'none' };
  return done(setOwnerState(victimOwner, { ...state, leave_substitute_choices: next }, ctx));
}

// 🔑`resolveFrontOfSelfCardNum` は `execUtils.ts` へ移した（`execStubPart1` の対象宣言からも呼ぶため）。
//   ここでは互換のため再エクスポートする（既存の import 元を変えない）。
export { resolveFrontOfSelfCardNum };

/**
 * filter.aboveSelf:「このカードの上にあるシグニ」＝効果元カード（sourceCardNum）が**下に置かれている**
 * スタックの最前面シグニ。効果元が最前面（＝自分自身がホスト）の場合は該当なし＝null を返す
 * （自己バフに化けさせない）。WXDi-P11-063-E2（ON_PLACED_UNDER_SIGNI）で使用。
 */
export function resolveAboveSelfCardNum(ctx: Pick<ExecCtx, 'ownerState' | 'sourceCardNum'>): string | null {
  const self = ctx.sourceCardNum;
  if (!self) return null;
  for (const stack of fieldSigniStacks(ctx.ownerState)) {
    if (!stack || stack.length < 2) continue;
    if (stack.at(-1) === self) continue; // 自分が最前面＝「上にあるシグニ」は存在しない
    if (!stack.includes(self)) continue;
    return stack[stack.length - 1];
  }
  return null;
}

/**
 * 🆕**`UNTIL_NEXT_OWN_TURN_END`（次のあなたのターン終了時まで）が跨ぐグローバルターン終了の回数**
 * （2026-09-02・§5.3 `O-186`）。
 *
 * 自分のターン中に置いたら **3**（自ターン終了 → 相手ターン終了 → **次の自ターン終了で消える**）、
 * 相手のターン中（【ライフバースト】等）に置いたら **2**（相手ターン終了 → **次の自ターン終了で消える**）。
 * ⚠**「あなた」は効果の持ち主**＝`ctx.isOwnerTurn` で判定する（対象の持ち主ではない）。
 * ⚠**`_next_turn` の2スロット式では表せない**（あれは常に1回ぶんしか跨げない）＝
 *   `UNTIL_OPP_TURN_END` の実装を写経すると1ターン短くなる。
 */
function nextOwnTurnEndSpan(ctx: ExecCtx): number {
  return (ctx.isOwnerTurn ?? true) ? 3 : 2;
}

/**
 * 🆕**「次に1回だけ」のバニッシュ先変更を消費する**（§5.3 `O-210`）。
 * `banishDestination` が返す `consumedOnceSource` を、**置換元の持ち主**（＝被バニッシュ側の対戦相手）の
 * 2つの配列から外す。⚠**呼び出し側がこれを忘れると一回性が消えて「このターン何体でも」に化ける。**
 */
function consumeBanishRedirectOnce(redirectOwner: PlayerState, sourceNum: string | undefined): PlayerState {
  if (!sourceNum) return redirectOwner;
  return {
    ...redirectOwner,
    banish_redirect_by_source_effect_nums:
      (redirectOwner.banish_redirect_by_source_effect_nums ?? []).filter(n => n !== sourceNum),
    banish_redirect_once_source_nums:
      (redirectOwner.banish_redirect_once_source_nums ?? []).filter(n => n !== sourceNum),
  };
}

/**
 * 🆕**「このシグニが次にバニッシュされる場合、バニッシュされない」＝1回だけ吸収して消える盾**
 * （§5.3 `O-164`・`WX15-010-E1`）を**効果によるバニッシュ**へ適用する。
 *
 * 🔴**バトルバニッシュ経路（`BattleScreen` / `attackerBanishSubstitute`）とは別に、
 *   効果経路にも同じ collector を通す必要がある**＝原文「バニッシュされる場合」は発生源を限定していない。
 * 🔴**効果経路の入口は2つある**＝`execBanish` の `applyBanish`（選択して撃つ本線）と
 *   `applyDirectAction` の `BANISH`（`targetsLastProcessed` 等で1枚ずつ撃つ側）。
 *   ⚠**片方だけに書くと「対象を選んで撃つと防げないのに、それ経由なら防げる」無言のズレになる**
 *   （2026-09-02 に実測＝まさに `applyBanish` 側だけ抜けていた）。⇒ **判定はこの関数1本に集約する。**
 *
 * 防いだ回は肩代わりした側の `effectId` を `abilities_removed` へ積む＝**同ターン中は再発動しない**
 * （＝原文の「次に」の一回性。`collectBanishPreventLoseAbility` 自身が `abilities_removed` を見る）。
 * ⚠**候補から外すのではなく適用地点で止める**＝対象には取れる（原文どおり）。
 *
 * @returns 防いだら更新後 ctx、防がなければ null
 */
/**
 * 🆕2026-12-04＝「この方法で場に出したシグニのパワー以下」の参照先の**実効パワー**（公式FAQ `WX15-005`＝【常】の修正を含む）。
 * 🔴`ctx.effectivePowers` は効果の解決を始めた時点の値＝効果の途中で場に出たシグニは載っていない＝印刷パワーへ落ちていた。
 * 参照先（`lastProcessedCards`）が場にいて表に無いときだけ計算し直す。
 */
function powersWithLastProcessed(ctx: ExecCtx): Map<string, number> | undefined {
  // 🆕2026-12-05（レガシー Lv1〜3 確認・`WX17-046-E2`「バニッシュしたシグニと同じパワー」）＝
  //   場を離れたトリガー元は盤面のパワー表に無い＝印刷値へ落ちていた。収集時に記録した**バニッシュ直前の実効パワー**
  //   （`banishedSigniPower`）を足す（`powerEqTrigger`／`powerLtTrigger`／`powerLteTrigger` が読む）。
  const trig = ctx.triggeringCardNum;
  if (trig && ctx.banishedSigniPower !== undefined && !ctx.effectivePowers?.has(trig)) {
    const onFieldT = (st: PlayerState) => fieldSigniStacks(st).some(z => z?.at(-1) === trig);
    if (!onFieldT(ctx.ownerState) && !onFieldT(ctx.otherState)) {
      const withTrig = new Map(powersWithLastProcessedBase(ctx) ?? []);
      withTrig.set(trig, ctx.banishedSigniPower);
      return withTrig;
    }
  }
  return powersWithLastProcessedBase(ctx);
}
function powersWithLastProcessedBase(ctx: ExecCtx): Map<string, number> | undefined {
  const refs = ctx.lastProcessedCards ?? [];
  if (!ctx.effectsMap || refs.length === 0) return ctx.effectivePowers;
  const onField = (st: PlayerState, n: string) => fieldSigniStacks(st).some(z => z?.at(-1) === n);
  const missing = refs.some(n => !ctx.effectivePowers?.has(n) && (onField(ctx.ownerState, n) || onField(ctx.otherState, n)));
  if (!missing) return ctx.effectivePowers;
  return calcFieldPowers(ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true, ctx.effectsMap, ctx.cardMap, ctx.currentPhase as import("../types").TurnPhase | undefined);
}

function applyBanishPreventShield(cardNum: string, own: Owner, ctx: ExecCtx): ExecCtx | null {
  if (!ctx.effectsMap) return null;
  const victimSt = ownerState(own, ctx);
  const otherSt = ownerState(own === 'self' ? 'opponent' : 'self', ctx);
  const isVictimTurn = own === 'self' ? (ctx.isOwnerTurn ?? true) : !(ctx.isOwnerTurn ?? true);
  const shield = collectBanishPreventShield(
    victimSt, otherSt, isVictimTurn, ctx.cardMap, ctx.effectsMap, cardNum);
  if (!shield) return null;
  const shieldSrc = shield.src;
  // 🆕2026-12-04＝失うのは**その能力1つ**（旧＝`abilities_removed`＝全能力）。
  const withLoss: PlayerState = consumeBanishPreventShield(victimSt, shield);
  return addLog(setOwnerState(own, withLoss, ctx),
    `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}はバニッシュされず、${cardOf(ctx.cardMap, shieldSrc)?.CardName ?? shieldSrc}がこの能力を失った`);
}

function execBanish(a: BanishAction, ctx: ExecCtx): ExecResult {
  // conditional: true = 前ステップ（STUB等）がlastProcessedCardsを設定した場合のみ実行
  if (a.conditional && (!ctx.lastProcessedCards || ctx.lastProcessedCards.length === 0)) {
    return done(addLog(ctx, '条件未達成 → BANISH スキップ'));
  }
  const tgt = a.target;
  // levelEqDiscardLevelSum / levelEqualsVar: コスト支払い時の動的値でフィルターを解決
  const preResolvedFilter: import('../types/effects').TargetFilter | undefined = tgt.filter?.levelEqDiscardLevelSum
    ? { ...tgt.filter, levelEqDiscardLevelSum: undefined, level: ctx.ownerState.last_activated_discard_level_sum ?? -1 }
    : tgt.filter?.levelEqualsVar === 'charm_trash_count'
    ? { ...tgt.filter, levelEqualsVar: undefined, level: ctx.ownerState.last_charm_trash_count ?? 0 }
    : tgt.filter?.levelEqualsVar === 'field_trash_level'
    ? { ...tgt.filter, levelEqualsVar: undefined, level: ctx.ownerState.last_field_trash_level ?? -1 }
    : tgt.filter?.levelEqualsVar === 'cost_hand_to_energy_level'
    ? { ...tgt.filter, levelEqualsVar: undefined, level: typeof ctx.ownerState.last_cost_hand_to_energy_level === 'number' ? ctx.ownerState.last_cost_hand_to_energy_level : -1 }
    : tgt.filter?.levelEqualsVar === 'cost_energy_trash_level_sum'
    ? { ...tgt.filter, levelEqualsVar: undefined, level: typeof ctx.ownerState.last_cost_energy_trash_level_sum === 'number' ? ctx.ownerState.last_cost_energy_trash_level_sum : -1 }
    : tgt.filter;
  // 🆕§5.3 `O-312`（2026-09-12）＝`levelEqualsVarOffset`。**この前解決は `resolveDynamicFilter` の重複経路**
  //   （`execBanish` だけにある）なので、オフセットを同じ向きで掛けないとここだけ素通りする。
  //   ⚠1〜5 の外は空ヒット（`level:-1`）へ倒す＝共通解決器の `noMatch` と同じ向き。
  const preResolvedShifted: import('../types/effects').TargetFilter | undefined =
    preResolvedFilter !== tgt.filter && tgt.filter?.levelEqualsVarOffset !== undefined
      && typeof preResolvedFilter?.level === 'number'
      ? (() => {
          const shifted = preResolvedFilter.level as number + tgt.filter!.levelEqualsVarOffset!;
          return { ...preResolvedFilter, levelEqualsVarOffset: undefined, level: shifted < 1 || shifted > 5 ? -1 : shifted };
        })()
      : preResolvedFilter;
  // colorMatchesLrig / levelLteFieldVirusCount / powerLtSelf等の動的フィルタを解決（activatorはctx.ownerState固定）
  const colorUsesTargetLrig = !!(preResolvedShifted?.colorMatchesLrig || preResolvedShifted?.colorNotMatchesLrig);
  const filterOwnerSt = colorUsesTargetLrig && tgt.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
  const filterOtherSt = colorUsesTargetLrig && tgt.owner === 'opponent' ? ctx.ownerState : ctx.otherState;
  let resolvedFilter = resolveDynamicFilter(preResolvedShifted, filterOwnerSt, ctx.cardMap, filterOtherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, ctx.fieldSigniExtraColors, ctx.allColorSigniNums);
  // WX09-027(羅石オリハルティア): 自場にオリハルティアがあるとき、《オリハルティア》以外のシグニの
  // 「対戦相手のパワー7000以下を1体バニッシュ」→「15000以下」に書き換える
  if (tgt.owner === 'opponent' && resolvedFilter?.powerRange?.max === 7000) {
    const srcName = ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum)?.CardName : undefined;
    if (srcName !== '羅石　オリハルティア') {
      const hasOrihaltia = fieldSigniStacks(ctx.ownerState).some(stack => {
        const top = stack?.at(-1);
        return !!top && ctx.cardMap.get(top)?.CardName === '羅石　オリハルティア';
      });
      if (hasOrihaltia) {
        resolvedFilter = { ...resolvedFilter, powerRange: { ...resolvedFilter.powerRange, max: 15000 } };
      }
    }
  }
  // owner:any は両側が候補になる。相手側は opponent/any、自分側は any の保護集合を使う。（`openTargeting`＝候補では見ない）
  const banishProtected = new Set<string>([
    ...(tgt.owner !== 'self' ? ctx.otherBanishProtectedNums ?? [] : []),
    ...(tgt.owner !== 'opponent' ? ctx.ownBanishProtectedNums ?? [] : []),
  ]);
  if (tgt.owner !== 'self') {
    const { grants } = aliveGrantsIn('opponent', ctx);
    for (const [cardNum, kws] of Object.entries(grants)) {
      if (kws.some(kw => kw.startsWith('PROTECTION:') && (kw.includes('BANISH') || kw.includes('any'))
        && (kw.endsWith(':opponent') || kw.endsWith(':any')))) {
        banishProtected.add(cardNum);
      }
    }
  }
  if (tgt.owner !== 'opponent') {
    const { grants } = aliveGrantsIn('self', ctx);
    for (const [cardNum, kws] of Object.entries(grants)) {
      if (kws.some(kw => kw.startsWith('PROTECTION:') && (kw.includes('BANISH') || kw.includes('any')) && kw.endsWith(':any'))) {
        banishProtected.add(cardNum);
      }
    }
  }
  if (ctx.openTargeting) banishProtected.clear();
  // thisCardOnly: 効果元シグニ自身のみを対象（「このシグニをバニッシュする」）
  let thisCardRestrict: string[] | null = null;
  if (resolvedFilter?.thisCardOnly) {
    const { thisCardOnly: _t, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    thisCardRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : [];
  }
  // isTriggerSource: トリガー元カード（ctx.triggeringCardNum）のみを対象
  let triggerRestrict: string[] | null = null;
  if (resolvedFilter?.isTriggerSource) {
    const { isTriggerSource: _ts, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    triggerRestrict = ctx.triggeringCardNum ? [ctx.triggeringCardNum] : [];
  }
  // frontOfSelf: 効果元シグニの正面（相手ゾーン 2-zi）のシグニに限定
  let frontRestrict: string[] | null = null;
  if (resolvedFilter?.frontOfSelf) {
    const { frontOfSelf: _f, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    const frontNum = tgt.owner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : null;
    frontRestrict = frontNum ? [frontNum] : [];
  }
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドから候補を集める（タスク12(lii)）。
  // 適用は applyDirectAction の BANISH が選択カードの所属側を探索して解決する（既存実装）。
  const { cands: allBanishCands, scope: banishScope } = fieldCandidatesByOwner(tgt.owner, resolvedFilter, ctx);
  // 🆕2026-12-06（§5.8 `WX02-025`・公式FAQ③）＝対戦相手が自分のシグニを選ぶ形は、効果を受けないシグニも選べる（選んでも何も起きない＝`applyDirectAction`）。
  let cands = banishProtected.size > 0 ? allBanishCands.filter(n => !banishProtected.has(n) || (!!a.opponentSelects && tgt.owner === 'opponent' && !!ctx.otherEffectImmuneNums?.has(n))) : allBanishCands;
  if (a.targetsLastProcessed) {
    const fixed = new Set(ctx.lastProcessedCards ?? []);
    cands = cands.filter(n => fixed.has(n));
  }
  if (a.targetsStored) {
    const fixed = new Set(ctx.storedTargetCards ?? []);
    cands = cands.filter(n => fixed.has(n));
  }
  if (a.fixedCardNums) {
    const fixed = new Set(a.fixedCardNums);
    cands = cands.filter(n => fixed.has(n));
  }
  if (thisCardRestrict !== null) cands = cands.filter(n => thisCardRestrict!.includes(n));
  if (triggerRestrict !== null) cands = cands.filter(n => triggerRestrict!.includes(n));
  if (frontRestrict !== null) cands = cands.filter(n => frontRestrict!.includes(n));
  // excludeSelf（「（あなたの）他のシグニ」）＝効果元シグニ自身を対象から除外。⚠**execBanish だけ未配線だった**
  //   （続き377）＝`matchesFilter` は excludeSelf を見ないので、`WX22-024-E2`「あなたの他のすべてのシグニを
  //   バニッシュしてもよい」のように JSON には載っているのに**効果元自身まで巻き込んで消えて**いた。
  //   POWER_MODIFY（:809）・GRANT_KEYWORD（:2667）等は既に同じ形で実装済み。
  if (resolvedFilter?.excludeSelf && ctx.sourceCardNum) cands = cands.filter(n => n !== ctx.sourceCardNum);
  if (tgt.owner !== 'self' && !ctx.openTargeting) {
    const { grants, lost } = aliveGrantsIn('opponent', ctx);
    // 'any' の場合は相手側の候補にだけバニッシュ耐性を効かせる（自分の場のシグニには相手の耐性は無関係）
    const oppSide = new Set(fieldSigniStacks(ctx.otherState).flatMap(st => st?.at(-1) ? [st.at(-1)!] : []));
    cands = cands.filter(n => (tgt.owner === 'any' && !oppSide.has(n)) || !hasBanishResist(n, ctx.cardMap, grants, undefined, lost(n)));
  }
  const scope: TargetScope = banishScope;

  function applyBanish(selected: string[], c: ExecCtx): ExecCtx {
    const ownerOfB = (n: string, cc: ExecCtx): Owner => (tgt.owner === 'any' ? sideOfFieldCard(n, cc) : tgt.owner);
    // 🆕2026-12-06＝置換（盾・身代わり・チャーム）は移動の前に全部決める（`decideLeaveSubstitutesFirst`）。
    const pre = decideLeaveSubstitutesFirst(selected, ownerOfB, c, { isBanish: true, preShield: applyBanishPreventShield });
    let cur = pre.ctx;
    for (const num of selected) {
      if (pre.replaced.has(num)) continue;
      // owner:'any' は選んだ1枚がどちらの場にあるかで所属を決める（タスク12(lii)）
      const own: Owner = tgt.owner === 'any' ? sideOfFieldCard(num, cur) : tgt.owner;
      // 🔴2026-12-06（§5.8 `WX04-052`）＝旧はここで CHARM_PROTECTION（チャームをトラッシュして回避）を**被害側に聞かずに自動適用**していた＝
      //   原文は「置いてもよい」・被害側の「置換しない」も無視された（count:'ALL' で実測）。いまは下の `applyEffectLeaveSubstitutes`（`trash_charm`＝決定を読む）だけが扱う。
      // 🆕**「次にバニッシュされる場合、バニッシュされない」の1回消費盾**（§5.3 `O-164`）＝
      //   身代わり（`BANISH_SUBSTITUTE`）より**先**に見る（原文は「バニッシュされない」＝離場自体が起きない）。
      //   バニッシュ経路＝`ReplaceBanish` は対象外／代わりに F-3 身代わり（BANISH_SUBSTITUTE）が乗る＝どちらも上の `pre` で決め済み。
      if (!isOnFieldTop(num, own, cur)) continue;  // (cxxvi)＝もう場に居ないものは二度と動かさない
      const s2 = ownerState(own, cur);             // ⚠`cur` を更新したので取り直す
      const removed = removeFromField(num, s2);
      // バニッシュ先リダイレクト（トラッシュ/手札/デッキ下＋効果経路の【常】置換走査）を適用
      const opp = ownerState(own === 'self' ? 'opponent' : 'self', cur);
      const { state: dest, log, consumedOnceSource } = banishDestination(removed, opp, num, banishRedirectOpts(cur, s2, num));
      cur = addLog(setOwnerState(own, dest, cur),
        `${cur.cardMap.get(num)?.CardName ?? num}${log}`);
      // ⚠**「次に1回だけ」の消費はここでしか起きない**（§5.3 `O-210`）。落とすと回数無制限に化ける。
      if (consumedOnceSource) {
        const redirOwn: Owner = own === 'self' ? 'opponent' : 'self';
        cur = setOwnerState(redirOwn, consumeBanishRedirectOnce(ownerState(redirOwn, cur), consumedOnceSource), cur);
      }
    }
    return cur;
  }

  // totalPowerMax: 「パワーの合計がN以下になるように好きな数」→ 合計パワー制限つき複数選択
  if (tgt.totalPowerMax !== undefined) {
    if (cands.length === 0) return done(ctx);
    const candidatePowers: Record<string, number> = {};
    for (const n of cands) {
      candidatePowers[n] = ctx.effectivePowers?.get(n) ?? parseInt(ctx.cardMap.get(n)?.Power ?? '0', 10);
    }
    const maxPick = typeof tgt.count === 'number' ? Math.min(tgt.count, cands.length) : cands.length;
    return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
      totalPowerMax: tgt.totalPowerMax,
      candidatePowers,
    });
  }
  // totalLevelMax: 「レベルの合計がN以下になるようにM体まで」→ レベル合計制限つき複数選択（最大 tgt.count 体）
  if (tgt.totalLevelMax !== undefined) {
    if (cands.length === 0) return done(ctx);
    const candidateLevels: Record<string, number> = {};
    for (const n of cands) candidateLevels[n] = parseInt(ctx.cardMap.get(n)?.Level ?? '0', 10) || 0;
    const maxPick = typeof tgt.count === 'number' ? tgt.count : cands.length;
    return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
      totalLevelMax: tgt.totalLevelMax,
      candidateLevels,
    });
  }
  if (tgt.count === 'ALL') {
    // 「他のすべてを〜してもよい」は全件実行／全件スキップの二択。部分選択にはしない。
    if (a.optional) {
      const banishAll = { ...a, optional: false } as BanishAction;
      const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
      return needsInteraction(addLog(ctx, '対象のシグニをすべてバニッシュしますか？'), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'banish', label: 'すべてバニッシュする', action: banishAll, available: true },
          { id: 'skip', label: 'バニッシュしない', action: skip, available: true },
        ],
      });
    }
    // 「好きな数」（count:'ALL' + upToCount）: プレイヤーが0〜全部を選択（自動全バニッシュにしない）。execTrash と同じ慣例。
    if (tgt.upToCount) {
      if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
      return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
        { selectionConstraint: tgt.selectionConstraint });
    }
    // §6.4 離場置換の対話化（続き430）＝適用前に被害側へまとめて問い、決定を刻んでから**同じ action を再入**する
    //   （count:'ALL' 経路は候補が盤面から再導出されるので、適用前に戻っても選び直しにはならない）。
    { const ask = leaveSubstituteAskQueue('BANISH', cands, ctx);
      if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
    return done({ ...applyBanish(cands, ctx), lastProcessedCards: cands });
  }
  // last_processed_count: 「トラッシュに置いたシグニ1体につき対戦相手のシグニ1体」→ 直前にトラッシュした枚数
  const count = resolveCountRef(tgt.count, ctx, tgt.countFromZone)
    + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
  if (count <= 0) return done(addLog(ctx, 'バニッシュ数0 → スキップ'));
  // opponentSelects: 「対戦相手は自分のシグニ1体を対象とし、それをバニッシュする」→ 対戦相手が選ぶ
  const oppResponds = !!a.opponentSelects && tgt.owner === 'opponent';
  return selectOrInteract(cands, count, (a.optional ?? false) || (tgt.upToCount ?? false), scope, a, undefined, ctx, oppResponds, { selectionConstraint: tgt.selectionConstraint, notTargeted: triggerRestrict !== null });
}

function execBounce(a: BounceAction, ctx: ExecCtx): ExecResult {
  const tgt = a.target;
  const bounceProtected = tgt.owner !== 'self' ? new Set(ctx.otherBounceProtectedNums ?? []) : new Set<string>();
  if (tgt.owner !== 'self') {
    const { grants } = aliveGrantsIn('opponent', ctx);
    for (const [cardNum, kws] of Object.entries(grants)) {
      if (kws.some(kw => kw.startsWith('PROTECTION:') && (kw.includes('BOUNCE') || kw.includes('any')) && kw.endsWith(':opponent'))) {
        bounceProtected.add(cardNum);
      }
    }
  }
  if (ctx.openTargeting) bounceProtected.clear();
  // 動的フィルタ（powerLteLastProcessed / levelLteLastProcessed＝「この方法で処理したシグニのパワー/レベル以下」等）を解決
  const resolvedFilter = resolveDynamicFilter(tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドから候補を集める（タスク12(lii)）
  const { cands: allCands, scope: bounceScope } = fieldCandidatesByOwner(tgt.owner, resolvedFilter, ctx);
  // 🆕2026-12-06（§5.8 `WX02-025`・公式FAQ③）＝対戦相手が自分のシグニを選ぶ形は、効果を受けないシグニも選べる（選んでも何も起きない＝`applyDirectAction`）。
  let cands = bounceProtected.size > 0 ? allCands.filter(n => !bounceProtected.has(n) || (!!a.opponentSelects && tgt.owner === 'opponent' && !!ctx.otherEffectImmuneNums?.has(n))) : allCands;
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  // 「それを手札に戻す」＝直前ステップで処理した同一シグニだけに絞る（2026-08-31 続き752・`WX25-P1-002-E1`）。
  // ⚠**fail-closed**＝`lastProcessedCards` が空なら候補も空＝何も戻さない。原文は「（対象とした）それ」なので
  //   前段が空振りした回に別のシグニを戻すほうが誤り。
  if (a.targetsLastProcessed) cands = cands.filter(n => (ctx.lastProcessedCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  // 🆕2026-12-06（§5.8 レベル2）＝「**このシグニ**を場から手札に戻し」（`thisCardOnly`）。🔴旧＝`matchesFilter` が黙って無視＝
  //   自分の**どのシグニでも**戻せた（`WXK03-030-E1`）。BANISH/TRASH/DOWN と同じく効果元だけに絞る（場に居なければ何もしない）。
  if (tgt.filter?.thisCardOnly) cands = cands.filter(n => n === ctx.sourceCardNum);
  //   同じく「（あなたの）他の」（`excludeSelf`）・「正面の」（`frontOfSelf`）も BOUNCE だけ読み手が無かった
  //   （`WX16-028-E1`「正面のシグニ１体を対象とし…それを手札に戻す」で相手のどのシグニでも戻せた）。
  if (tgt.filter?.excludeSelf && ctx.sourceCardNum) cands = cands.filter(n => n !== ctx.sourceCardNum);
  if (tgt.filter?.frontOfSelf) {
    const frontNum = tgt.owner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : undefined;
    cands = frontNum ? cands.filter(n => n === frontNum) : [];
  }
  const scope: TargetScope = bounceScope;

  function applyBounce(selected: string[], c: ExecCtx): ExecCtx {
    const pre = decideLeaveSubstitutesFirst(selected, (n, cc) => (tgt.owner === 'any' ? sideOfFieldCard(n, cc) : tgt.owner), c);
    let cur = pre.ctx;
    for (const num of selected) {
      if (pre.replaced.has(num)) continue;
      const own: Owner = tgt.owner === 'any' ? sideOfFieldCard(num, cur) : tgt.owner;
      if (!isOnFieldTop(num, own, cur)) continue;  // (cxxvi)
      const s = ownerState(own, cur);
      const removed = removeFromField(num, s);
      // turn_signi_returned_to_hand: このターンにシグニが場から手札に戻ったフラグ（G087）
      const withHand: PlayerState = { ...removed, hand: [...removed.hand, num], turn_signi_returned_to_hand: true, signi_returned_to_hand_count_this_turn: (removed.signi_returned_to_hand_count_this_turn ?? 0) + 1 };
      cur = addLog(setOwnerState(own, withHand, cur),
        `${cur.cardMap.get(num)?.CardName ?? num}を手札に戻す`);
    }
    return cur;
  }

  if (tgt.count === 'ALL') {
    const moved = cands.filter(num =>
      fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === num)
      || fieldSigniStacks(ctx.otherState).some(stack => stack?.at(-1) === num));
    // §6.4 離場置換の対話化（続き430）＝適用前に被害側へまとめて問い、決定を刻んでから**同じ action を再入**する
    //   （count:'ALL' 経路は候補が盤面から再導出されるので、適用前に戻っても選び直しにはならない）。
    { const ask = leaveSubstituteAskQueue('BOUNCE', moved, ctx);
      if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
    return done({ ...applyBounce(moved, ctx), lastProcessedCards: moved });
  }
  const count = resolveCountRef(tgt.count, ctx, tgt.countFromZone);
  // opponentSelects: 「対戦相手は対象の自分のシグニ1体を手札に戻す」→ 対戦相手が選ぶ
  const oppResponds = !!a.opponentSelects && tgt.owner === 'opponent';
  return selectOrInteract(cands, count, (a.optional ?? false) || (tgt.upToCount ?? false), scope, a, undefined, ctx, oppResponds, { selectionConstraint: tgt.selectionConstraint });
}

// REVEAL: カードを公開する。source が HAND_CARD のときは手札からフィルタ一致のカードを選んで公開し、
// 公開したカードを lastProcessedCards に記録する（「公開されたシグニのパワー以下」等の参照用。WDK08-Y07）。
// 公開しても手札からは移動しない（選択＝公開のみ。thenAction はノーオップ REVEAL）。
function execReveal(a: import('../types/effects').RevealAction, ctx: ExecCtx): ExecResult {
  const src = a.source;
  if (src && src.type === 'HAND_CARD') {
    const state = ownerState(src.owner, ctx);
    const cands = handCandidates(state, src.filter, ctx.cardMap, ctx.treatAsClassAllZones);
    if (cands.length === 0) return done({ ...addLog(ctx, '公開できるカードがない'), lastProcessedCards: [] });
    const scope: TargetScope = src.owner === 'self' ? 'self_hand' : 'opp_hand';
    // 選択＝公開（手札に残す）。resumeSelectTarget が lastProcessedCards=選択カード をセットし continuation を実行する
    const revealCount = src.count === 'ALL' ? cands.length : resolveNum(src.count);
    // 「手札を公開してもよい」は一部公開ではなく、全公開／非公開の二択。
    if (src.count === 'ALL' && a.optional) {
      const revealAll = { ...a, optional: false } as import('../types/effects').RevealAction;
      const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
      return needsInteraction(addLog(ctx, '手札をすべて公開しますか？'), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'reveal', label: '公開する', action: revealAll, available: true },
          { id: 'skip', label: '公開しない', action: skip, available: true },
        ],
      });
    }
    // 🆕2026-10-25＝自分の手札から公開したら公開の記録（`hand_revealed_just`）を立てる。
    // 🔴旧＝続きが素の `{ type: 'REVEAL' }` で記録を立てず、「手札から公開したとき」の【自】（`ON_REVEALED_FROM_HAND`／
    //   `ON_SELF_REVEAL_FROM_HAND`）がこの経路（汎用の REVEAL と、効果文中の任意コストの公開）では一度も誘発しなかった。
    const thenReveal: EffectAction = src.owner === 'self'
      ? { type: 'SEQUENCE', steps: [{ type: 'REVEAL' }, { type: 'STUB', id: 'INTERNAL_MARK_REVEALED_FROM_HAND' }] } as EffectAction
      : { type: 'REVEAL' } as EffectAction;
    return selectOrInteract(cands, revealCount, (a.optional ?? false) || (src.upToCount ?? false), scope, thenReveal, undefined, ctx,
      false, { selectionConstraint: src.selectionConstraint });
  }
  return done(addLog(ctx, 'カードを公開'));
}

// 公開したカードの名前をログ用に並べる（公開情報なので伏せない）。
// 🔴2026-09-25（バグ報告 6bdc40b1）＝旧ログは「公開シグニのレベル合計N」だけで**何を公開したかが分からなかった**。
//   レベル合計は `powerLteRevealedSigniLevelSum` の内部記録（state には残す）であって、原文の大半には無い語。
function revealedNamesLog(revealed: string[], ctx: ExecCtx): string {
  return revealed.length ? revealed.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('、') : 'なし';
}

// REVEAL_DECK_TOP（B2）: デッキの上から count 枚を公開（ピックしない）。公開シグニのレベル合計と公開カード番号を記録。
// デッキからは取り除かない（公開のみ）。後続の動的閾値フィルタ・TRASH_REVEALED が記録を参照する。WX17-028。
function execRevealDeckTop(a: import('../types/effects').RevealDeckTopAction, ctx: ExecCtx): ExecResult {
  if (a.owner === 'self'
      && ctx.ownerState.holograph_reveal_replace_this_turn
      && ctx.ownerState.is_holograph_this_effect) {
    return execLookAndReorder({
      type: 'LOOK_AND_REORDER',
      source: { location: 'deck', owner: 'self' },
      count: 3,
      private: true,
      reorder: true,
      destination: { location: 'deck', owner: 'self', position: 'top' },
      revealTopAfterReorder: true,
    }, ctx);
  }
  // 🔴2026-12-23（公式FAQ `WX06-033`）＝「デッキの一番上を公開する」も「特定の値の枚数」＝1枚多く公開できる（旧＝この型だけ問わなかった）。
  const askRDT = maybeAskRevealPlusOne(ctx, a.owner === 'self' ? 'self' : 'opponent', (a as { _revealPlus?: boolean })._revealPlus,
    plus => ({ ...a, _revealPlus: plus } as unknown as EffectAction));
  if (askRDT) return askRDT;
  const state = ownerState(a.owner, ctx);
  const plusRDT = !!(a as { _revealPlus?: boolean })._revealPlus;
  const n = resolveNum(a.count) + (plusRDT ? 1 : 0);
  const revealed = state.deck.slice(0, Math.min(n, state.deck.length));
  const levelSum = revealed.reduce((s, num) => {
    const card = cardOf(ctx.cardMap, num);
    if (!isSigniCard(card)) return s;
    const lv = parseInt(card?.Level ?? '', 10);
    return s + (isNaN(lv) ? 0 : lv);
  }, 0);
  const newS: PlayerState = { ...state, last_revealed_signi_level_sum: levelSum, last_revealed_deck_cards: revealed,
    reveal_plus_pair_this_turn: plusRDT && revealed.length === 2 ? revealed : undefined };
  return done({ ...addLog(setOwnerState(a.owner, newS, ctx), `デッキの上から${revealed.length}枚を公開：${revealedNamesLog(revealed, ctx)}`), lastProcessedCards: revealed });
}

/**
 * SWAP_DECK_TOP_AND_LIFE: 「〈owner〉のデッキの一番上と〈owner〉のライフクロス1枚を入れ替える」
 * （2026-09-01 続き760・`WX19-061-E1`）。
 *
 * 🔑ライフクロスは裏向きなので「1枚」は選ばせず**末尾（一番上）**を使う＝`TRANSFER_TO_HAND` の
 *   `LIFE_CLOTH_CARD` 分岐と同じ規約。⚠ライフ用の `TargetScope` が無いので選択させると UI 層に踏み込む。
 * ⚠**片方でも空なら何もしない**＝ライフ枚数／デッキ枚数が狂わない側へ倒す。
 */
function execSwapDeckTopAndLife(
  a: import('../types/effects').SwapDeckTopAndLifeAction, ctx: ExecCtx,
): ExecResult {
  if (a.optional) {
    const doIt = { ...a, optional: false } as import('../types/effects').SwapDeckTopAndLifeAction;
    const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as StubAction;
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1, options: [
        { id: 'swap', label: 'デッキの一番上とライフクロス1枚を入れ替える', action: doIt as EffectAction,
          available: ownerState(a.owner, ctx).deck.length > 0 && ownerState(a.owner, ctx).life_cloth.length > 0 },
        { id: 'skip', label: '入れ替えない', action: skip as EffectAction, available: true },
      ],
    });
  }
  const st = ownerState(a.owner, ctx);
  if (oppZoneMoveBlocked('life', a.owner, ctx, 'deck')) return done({ ...addLog(ctx, 'ライフクロス保護により効果なし'), lastProcessedCards: [] });
  if (st.deck.length === 0 || st.life_cloth.length === 0) {
    return done(addLog(ctx, '入れ替えるカードがない（デッキかライフクロスが空）'));
  }
  const deckTop = st.deck[0];
  const lifeTop = st.life_cloth[st.life_cloth.length - 1];
  const newS: PlayerState = {
    ...st,
    deck: [lifeTop, ...st.deck.slice(1)],
    life_cloth: [...st.life_cloth.slice(0, -1), deckTop],
  };
  return done(addLog(setOwnerState(a.owner, newS, ctx),
    `${a.owner === 'opponent' ? '対戦相手の' : ''}デッキの一番上とライフクロス1枚を入れ替えた`));
}

// TRASH_REVEALED（B2）: 直前に REVEAL_DECK_TOP で公開したカード（last_revealed_deck_cards）をデッキからトラッシュへ移す。WX17-028。
function execTrashRevealed(a: import('../types/effects').TrashRevealedAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  const revealed = state.last_revealed_deck_cards ?? [];
  if (revealed.length === 0) return done(addLog(ctx, '公開したカードがない'));
  const newDeck = state.deck.filter(n => !revealed.includes(n));
  const newS: PlayerState = {
    ...state,
    deck: newDeck,
    trash: [...state.trash, ...revealed.filter(n => state.deck.includes(n))],
    last_revealed_deck_cards: undefined,
  };
  return done(addLog(setOwnerState(a.owner, newS, ctx), `公開した${revealed.length}枚をトラッシュに置く`));
}

// EXILE: カードをゲームから除外し、専用 excluded ゾーンへ記録する。
// 選択カードを lastProcessedCards に記録（後続の LAST_PROCESSED_SHARE_COLOR 等の参照用。WDK10-008）。
function execExile(a: import('../types/effects').ExileAction, ctx: ExecCtx): ExecResult {
  a = withResolvedTargetFilter(a, ctx);
  const tgt = a.target;
  if (tgt.type === 'LRIG_DECK_CARD') {
    const state = ownerState(tgt.owner, ctx);
    // 🆕§5.3 `O-485`（2026-09-16）＝ルリグデッキも「場以外のあなたの領域」＝相手効果の除外から守る。
    if (oppZoneMoveBlocked('lrig_deck', tgt.owner, ctx, 'exile')) {
      return done({ ...addLog(ctx, 'ルリグデッキ保護により効果なし'), lastProcessedCards: [] });
    }
    const cands = state.lrig_deck.filter(n => {
      const card = cardOf(ctx.cardMap, n);
      if (!card) return false;
      // 🆕§5.3 `O-423`（2026-09-16）＝「このアーツは**あなたの**、コストや効果でルリグデッキから
      //   他の領域に移動しない」＝自分の効果による除外だけを止める（相手の効果は原文が禁じていない）。
      if (tgt.owner === 'self' && isImmovableArtsFromLrigDeck(n, ctx.cardMap)) return false;
      if (tgt.filter?.cardType) {
        const wanted = Array.isArray(tgt.filter.cardType) ? tgt.filter.cardType : [tgt.filter.cardType];
        if (!wanted.some(t => card.Type.includes(t))) return false;
      }
      return true;
    });
    if (cands.length === 0) return done({ ...addLog(ctx, '除外できるルリグデッキのカードがない'), lastProcessedCards: [] });
    const count = tgt.count === 'ALL' ? cands.length : Math.min(resolveNum(tgt.count), cands.length);
    const scope: TargetScope = tgt.owner === 'opponent' ? 'opp_lrig_deck' : 'self_lrig_deck';
    return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: tgt.selectionConstraint });
  }
  // 場のシグニをゲームから除外（「このシグニとそれをゲームから除外する」等。トラッシュ経由せず消去）
  if (tgt.type === 'SIGNI') {
    let exFilter = tgt.filter;
    let thisRestrict: string[] | null = null;
    let triggerRestrict: string[] | null = null;
    if (exFilter?.thisCardOnly) { const { thisCardOnly: _t, ...rest } = exFilter; exFilter = rest; thisRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : []; }
    if (exFilter?.isTriggerSource) { const { isTriggerSource: _s, ...rest } = exFilter; exFilter = rest; triggerRestrict = ctx.triggeringCardNum ? [ctx.triggeringCardNum] : []; }
    const state = ownerState(tgt.owner, ctx);
    let cands = fieldCandidates(state, exFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    if (thisRestrict) cands = cands.filter(n => thisRestrict!.includes(n));
    if (triggerRestrict) cands = cands.filter(n => triggerRestrict!.includes(n));
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    if (cands.length === 0) return done({ ...addLog(ctx, '除外できるシグニがない'), lastProcessedCards: [] });
    const scope: TargetScope = tgt.owner === 'self' ? 'self_field' : 'opp_field';
    const count = tgt.count === 'ALL' ? cands.length : Math.min(resolveNum(tgt.count), cands.length);
    return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: tgt.selectionConstraint, notTargeted: triggerRestrict !== null });
  }
  // 手札をゲームから除外（「対戦相手はあなたの手札をN枚見ないで選び、あなたはそれらをゲームから除外する」WX14-011①）。
  // ⚠従来 HAND_CARD 分岐が無く **no-op** に落ちていた。`blind`（＝相手が伏せたまま選ぶ）は無作為（下）。
  if (tgt.type === 'HAND_CARD') {
    // 🆕除外も「他の領域への移動」＝保護の対象（意味照合 段2）。🔴従来この分岐には保護判定が無く、
    //   「手札は移動しない」宣言中でも**除外だけは通っていた**。
    if (oppZoneMoveBlocked('hand', tgt.owner, ctx, 'exile')) return done(addLog(ctx, '手札保護により効果なし'));
    const hstate = ownerState(tgt.owner, ctx);
    const hcands = hstate.hand;
    if (hcands.length === 0) return done({ ...addLog(ctx, '除外できる手札がない'), lastProcessedCards: [] });
    const hcount = tgt.count === 'ALL' ? hcands.length : Math.min(resolveNum(tgt.count), hcands.length);
    const hscope: TargetScope = tgt.owner === 'self' ? 'self_hand' : 'opp_hand';
    // 🆕2026-12-04＝「見ないで選び」は engine の規約どおり**無作為**（`TRASH{HAND_CARD, blind}`・`O-311` と同じ）。
    //   🔴旧＝相手に応答させていた（`opponentResponds`）が、画面は手札を表のまま並べる＝**見て選べていた**。
    if (a.blind) {
      const picked = shuffle([...hcands]).slice(0, hcount);
      const r = selectOrInteract(picked, picked.length, false, hscope, a, undefined, ctx);
      if (r.done || r.pending.type !== 'SELECT_TARGET') return r;
      return resumeSelectTarget(picked, r.pending, { ...ctx, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs });
    }
    return selectOrInteract(hcands, hcount, tgt.upToCount ?? false, hscope, a, undefined, ctx);
  }
  // エナゾーンからゲームから除外（`WX11-052-E3`「対戦相手の手札とエナゾーンにあるすべてのカードを
  // ゲームから除外する」・2026-08-27 Sheet1 B10）。⚠**HAND_CARD 分岐だけがあって ENERGY_CARD が無く**、
  // 下の `tgt.type !== 'TRASH_CARD'` で**無言 no-op** に落ちていた（parser 側はそれを避けて
  // `TRASH`＝エナからトラッシュへ、で近似していた＝除外ではないので相手はトラッシュから回収できる）。
  if (tgt.type === 'ENERGY_CARD') {
    // 🆕同上＝エナからの除外も保護の対象（意味照合 段2）。
    // 🆕§5.3 `O-310`（2026-09-12・`WXEX2-08-E4`）＝`owner:'any'`（「エナゾーンにあるカード１枚を対象とし」＝持ち主の指定なし）は
    //   **両者のエナ**から選ぶ。🔴旧＝`ownerState('any')` が相手側へ潰れるので、live は `owner:'self'` に倒していた。
    //   ⚠除外の直接適用（`applyDirectAction` の EXILE）は `'any'` のとき両者のエナを探す＝列挙と適用が揃っている。
    const eownersEX: Owner[] = tgt.owner === 'any' ? ['self', 'opponent'] : [tgt.owner];
    if (eownersEX.every(o => oppZoneMoveBlocked('energy', o, ctx, 'exile'))) return done(addLog(ctx, 'エナ保護により効果なし'));
    const ecands = eownersEX.flatMap(o => oppZoneMoveBlocked('energy', o, ctx, 'exile') ? []
      : energyCandidatesForOwner(o, ownerState(o, ctx), tgt.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones));
    if (ecands.length === 0) return done({ ...addLog(ctx, '除外できるエナゾーンのカードがない'), lastProcessedCards: [] });
    // 🔴`resolveNum` は `{$ref:…}` を **0 に潰す**（＝無言 no-op）ので `resolveCountRef` を使う（続き742-2）。
    //   `WXK11-004-E1`「あなたのセンタールリグのレベル**１につき**対戦相手のエナゾーンにあるカードを
    //   １枚まで対象とし…ゲームから除外する」は `{$ref:'center_lrig_level'}` が要る。
    const ecount = tgt.count === 'ALL' ? ecands.length : Math.min(resolveCountRef(tgt.count, ctx), ecands.length);
    const escope: TargetScope = tgt.owner === 'any' ? 'both_energy' : tgt.owner === 'self' ? 'self_energy' : 'opp_energy';
    return selectOrInteract(ecands, ecount, tgt.upToCount ?? false, escope, a, undefined, ctx, false, { selectionConstraint: tgt.selectionConstraint });
  }
  if (tgt.type !== 'TRASH_CARD') return done(ctx);
  const trashOwners: Owner[] = tgt.owner === 'any' ? ['self', 'opponent'] : [tgt.owner];
  // 🆕**`thisCardOnly`＝「トラッシュにある**このカード**を除外する」**（2026-09-07・`WX12-035-E1` の任意コスト）。
  // 🔴`matchesFilter` は `thisCardOnly` を**黙って無視する**（同ファイル :1878 と同じ罠）ので、
  //   剥がして候補を絞らないと**トラッシュの何でも1枚**が除外されてしまう（別のカードが消える）。
  //   ⚠`canAffordOptionalCostSpec`（`execUtils.ts`）の同じ分岐と**必ず対で直す**。
  const cands = tgt.filter?.thisCardOnly
    ? trashOwners.filter(owner => !!ctx.sourceCardNum && ownerState(owner, ctx).trash.includes(ctx.sourceCardNum))
      .map(() => ctx.sourceCardNum!)
    : trashOwners.flatMap(owner => movableTrashCandidates(
      owner, ownerState(owner, ctx), tgt.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'exile',
    ));
  // 🆕2026-12-02（`PR-K085-E2` ②）＝「トラッシュ**かルリグトラッシュ**から」＝ルリグトラッシュのカードも候補。
  if (tgt.alsoLrigTrash) {
    for (const owner of trashOwners) {
      if (oppZoneMoveBlocked('lrig_trash', owner, ctx, 'exile')) continue;
      cands.push(...(ownerState(owner, ctx).lrig_trash ?? []).filter(n => matchesFilter(cardOf(ctx.cardMap, n), tgt.filter)));
    }
  }
  if (cands.length === 0) return done({ ...addLog(ctx, '除外できるカードがない'), lastProcessedCards: [] });
  const scope: TargetScope = tgt.owner === 'any' ? 'both_trash'
    : tgt.owner === 'opponent' ? 'opp_trash' : 'self_trash';
  const count = tgt.count === 'ALL' ? cands.length : Math.min(resolveNum(tgt.count), cands.length);
  return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: tgt.selectionConstraint });
}

// SEND_TO_ENERGY: フィールドのシグニをエナゾーンに置く（エナ送り）。
// execBounce と同型だが送り先が「対象オーナーのエナゾーン」。バニッシュではないので
// 「バニッシュされたとき」を誘発しない（banishDestination/トラッシュ経路を通さない）。
function execSendToEnergy(a: SendToEnergyAction, ctx: ExecCtx): ExecResult {
  const tgt = a.target;
  const state = ownerState(tgt.owner, ctx);
  // 動的フィルタ（powerLteLastProcessed=「公開したシグニのパワー以下」等）を解決（WDK08-Y07）
  let resolvedFilter = resolveDynamicFilter(tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  // thisCardOnly: 効果元シグニ自身のみ（「このシグニをエナゾーンに置く」＝§6.4 O-7 の `selfToEnergy` 任意コスト等）。
  // ⚠`matchesFilter` は `thisCardOnly` を**黙って無視する**ので、ここで剥がして候補を絞らないと
  //   「自分のシグニを1体選んでエナへ置く」選択UIに化ける（＝原文より広い別動作）。
  let sendThisCardRestrict: string[] | null = null;
  if (resolvedFilter?.thisCardOnly) {
    const { thisCardOnly: _t, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    sendThisCardRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : [];
  }
  let cands = fieldCandidates(state, resolvedFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  if (!(a.opponentSelects && tgt.owner === 'opponent')) cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
  if (sendThisCardRestrict) cands = cands.filter(n => sendThisCardRestrict!.includes(n));
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  const scope: TargetScope = tgt.owner === 'self' ? 'self_field' : 'opp_field';

  function applySend(selected: string[], c: ExecCtx): ExecCtx {
    // ⚠2026-08-06（タスク12(xcvii)）まで、ここだけ `…LrigAbility` を呼び落としていた＝
    //   「代わりにこの能力を失う」がエナ送りにだけ効かなかった。共通入口へ寄せて解消。
    const pre = decideLeaveSubstitutesFirst(selected, () => tgt.owner, c);
    let cur = pre.ctx;
    for (const num of selected) {
      if (pre.replaced.has(num)) continue;
      if (!isOnFieldTop(num, tgt.owner, cur)) continue;  // (cxxvi)
      const s = ownerState(tgt.owner, cur);
      const removed = removeFromField(num, s);
      const withEnergy: PlayerState = { ...removed, energy: [...removed.energy, num] };
      cur = addLog(setOwnerState(tgt.owner, withEnergy, cur),
        `${cur.cardMap.get(num)?.CardName ?? num}をエナゾーンに置く`);
    }
    return cur;
  }

  // thisCardOnly＝「このシグニを」＝選ぶ余地が無いので**UI を出さず即適用**する
  // （`execUp` / `execPowerModify` の thisCardOnly 分岐と同規約）。
  // ⚠ここでプロンプトを出すと、`OPTIONAL_COST{selfToEnergy}` の pay 枝が**支払いの途中で中断**し、
  //   本体（＝「そうした場合」）へ進む前に選択待ちが1つ挟まる＝候補1件のダイアログが無意味に出る。
  if (sendThisCardRestrict) {
    if (cands.length === 0) return done(addLog(ctx, 'このシグニが場にないためエナ送りをスキップ'));
    return done({ ...applySend(cands, ctx), lastProcessedCards: cands });
  }
  // 「レベルの合計がN以下になるようにM体まで」: 候補の提示時と resume 時の双方で
  // 合計上限を強制する。BANISH と同じ pending 語彙を使い、0候補は空処理で閉じる。
  if (tgt.totalLevelMax !== undefined) {
    if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
    const candidateLevels: Record<string, number> = {};
    for (const n of cands) candidateLevels[n] = parseInt(ctx.cardMap.get(n)?.Level ?? '0', 10) || 0;
    const maxPick = typeof tgt.count === 'number' ? Math.min(tgt.count, cands.length) : cands.length;
    return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
      totalLevelMax: tgt.totalLevelMax,
      candidateLevels,
    });
  }
  // 🔴2026-12-24＝「レベルの合計がN以下になるように好きな数」（`WXK11-040-E1`）は選ばせる。
  //   旧＝選ばせず、合計の上限も見ずに相手のシグニを全部エナへ送っていた。
  if (tgt.count === 'ALL' && tgt.upToCount) {
    if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
    return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false, { selectionConstraint: tgt.selectionConstraint });
  }
  if (tgt.count === 'ALL') {
    // §6.4 離場置換の対話化（続き430）＝適用前に被害側へまとめて問い、決定を刻んでから**同じ action を再入**する
    //   （count:'ALL' 経路は候補が盤面から再導出されるので、適用前に戻っても選び直しにはならない）。
    { const ask = leaveSubstituteAskQueue('SEND_TO_ENERGY', cands, ctx);
      if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
    return done({ ...applySend(cands, ctx), lastProcessedCards: cands });
  }
  const count = resolveCountRef(tgt.count, ctx, tgt.countFromZone)
    + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
  if (count <= 0) return done(addLog(ctx, 'エナ送り数0 → スキップ'));
  const oppResponds = !!a.opponentSelects && tgt.owner === 'opponent';
  return selectOrInteract(cands, count, (a.optional ?? false) || (tgt.upToCount ?? false), scope, a, undefined, ctx, oppResponds, { selectionConstraint: tgt.selectionConstraint });
}

/**
 * 🆕2026-12-23（公式FAQ `WX05-024`・`WX04-049`＝「○倍」もパワーの値を修正する効果）＝**発生源の刻まれていない一時修正に、いま解決中の効果元を刻む**。
 * 🔴旧＝`STUB` のハンドラ（`POWER_DOUBLE_ALL` ほか約30か所）は `srcCardNum` を書かず、「対戦相手の効果によって、シグニのパワーは増減しない」
 *   （`tempModBlocked`）も「２倍－される」の発生源判定も素通りしていた。書き手を1か所ずつ直さず `executeAction`／`gateResume` の出口で刻む。
 */
const SOURCED_POWER_STORES = ['temp_power_mods', 'power_mods_until_opp_turn', 'power_mods_until_next_own_turn'] as const;
function stampPowerModSources<T extends { ownerState: PlayerState; otherState: PlayerState }>(ctx: ExecCtx, res: T): T {
  const src = ctx.sourceCardNum;
  if (!src) return res;
  const side = (before: PlayerState, after: PlayerState): PlayerState => {
    let out = after;
    for (const k of SOURCED_POWER_STORES) {
      const now = after[k];
      if (!now || now === before[k]) continue;
      const old = new Set<unknown>(before[k] ?? []);
      if (!now.some(m => !old.has(m) && m.srcCardNum === undefined)) continue;
      const srcType = srcTypeOf(ctx);
      out = { ...out, [k]: now.map(m => (old.has(m) || m.srcCardNum !== undefined ? m
        : { ...m, srcCardNum: src, ...(m.srcType === undefined && srcType ? { srcType } : {}) })) };
    }
    return out;
  };
  const ownerState = side(ctx.ownerState, res.ownerState), otherState = side(ctx.otherState, res.otherState);
  return ownerState === res.ownerState && otherState === res.otherState ? res : { ...res, ownerState, otherState };
}

// 発生元カード（ctx.sourceCardNum）の Type を返す（'シグニ'/'スペル'/'アーツ'/'ルリグ' 等）。
// パワー修正の発生元種別を temp_power_mods に保持し、「あなたのシグニ/アーツ/ルリグの効果で」等の参照に使う。
function srcTypeOf(ctx: ExecCtx): string | undefined {
  const src = ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum) : undefined;
  return src?.Type;
}

// LEVEL_MODIFY: 対象シグニのレベルを±する（UNTIL_END_OF_TURN）。temp_level_mods へ積み、
//   fieldCandidates が実効レベルとしてレベルフィルタ判定に反映する（matchesFilter の effectiveLevel）。
function execLevelModify(a: import('../types/effects').LevelModifyAction, ctx: ExecCtx): ExecResult {
  const tgtO: Owner = a.target.owner === 'opponent' ? 'opponent' : 'self';
  const state = ownerState(tgtO, ctx);
  // 🆕「この方法で公開されたシグニの**レベルと同じだけ**－」（§5.3 `O-142`）＝`POWER_MODIFY` と同じ口。
  //   `a.delta` は符号だけ（±1）を持ち、倍率は直前ステップの処理カードから決まる。
  //   ⚠**倍率が0（直前ステップが空振り）なら delta も0**＝何もしないへ fail-closed。
  const lvDelta = a.deltaPerLastProcessedCount
    ? a.delta * lastProcessedUnits(a.perLastProcessed, ctx)
    : a.delta;
  a = lvDelta === a.delta ? a : { ...a, delta: lvDelta };
  // thisCardOnly:「このシグニのレベルを＋X」＝効果元シグニ自身へ選択UIなしで適用（WX16-070・execPowerModify と同型・続き137）
  if (a.target.filter?.thisCardOnly) {
    const selfNum = ctx.sourceCardNum;
    if (!selfNum || !fieldSigniStacks(state).some(s => s?.at(-1) === selfNum)) {
      return done({ ...addLog(ctx, 'レベル修正の対象がない'), lastProcessedCards: [] });
    }
    const mods = [...(state.temp_level_mods ?? []), { cardNum: selfNum, delta: a.delta }];
    return done({ ...addLog(setOwnerState(tgtO, { ...state, temp_level_mods: mods }, ctx),
      `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}のレベル${a.delta > 0 ? '+' : ''}${a.delta}`), lastProcessedCards: [selfNum] });
  }
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドが候補（タスク12(lii)）。
  // 単体適用は applyDirectAction の LEVEL_MODIFY が選択カードの所属側で解決する（既存実装）。
  const { cands: lmCands0, scope: lmScope } = fieldCandidatesByOwner(a.target.owner, a.target.filter, ctx);
  const cands = lmCands0.filter(n => !isEffectImmuneTarget(a, n, ctx));
  if (cands.length === 0) return done({ ...addLog(ctx, 'レベル修正の対象がない'), lastProcessedCards: [] });
  if (a.target.count === 'ALL') {
    let cur = ctx;
    for (const cardNum of cands) {
      const own: Owner = a.target.owner === 'any' ? sideOfFieldCard(cardNum, cur) : tgtO;
      const s = ownerState(own, cur);
      cur = setOwnerState(own, { ...s, temp_level_mods: [...(s.temp_level_mods ?? []), { cardNum, delta: a.delta }] }, cur);
    }
    return done(addLog(cur, `レベル${a.delta > 0 ? '+' : ''}${a.delta}`));
  }
  const cnt = resolveNum(a.target.count);
  // 🔴`execPowerModify` と同じ理由で**選択の向こう側では解けない**（§5.3 `O-80` 第1バッチ）＝
  //   `applyDirectAction` の時点で `lastProcessedCards` は**いま選んだ対象**に置き換わっている。
  //   ⇒ 選択UIへ渡す action には解決済みの delta を焼き込み、フラグを外す。
  const lmActionForSelect = a.deltaPerLastProcessedCount
    ? { ...a, deltaPerLastProcessedCount: false, perLastProcessed: undefined }
    : a;
  return selectOrInteract(cands, cnt, a.target.upToCount ?? false, lmScope, lmActionForSelect, undefined, ctx, false, { selectionConstraint: a.target.selectionConstraint });
}

/**
 * `deltaPerLastProcessedCount` の倍率＝**直前ステップで処理したカードのうち原文が数えている分**
 * （§5.3 `O-80` 第1バッチ・2026-08-26）。
 * 🔴**旧 `STUB{POWER_MOD_PER_COUNT}` はここを `lastProcessedCards.length` の素の枚数でしか数えられず**、
 *   「**黒の**シグニ1枚につき」「**＜悪魔＞の**シグニ1枚につき」「**レベルの合計**1につき」を
 *   全部「処理した枚数」に潰していた（＝絞り込みぶん過剰）。
 * ⚠`spec` 省略＝従来どおり素の枚数（既存の `deltaPerLastProcessedCount` 利用箇所の挙動を変えない）。
 */
function lastProcessedUnits(spec: PowerModifyAction['perLastProcessed'], ctx: ExecCtx): number {
  if (!spec?.filter && !spec?.unit && ctx.lastProcessedCount !== undefined) {
    return Math.floor(ctx.lastProcessedCount / Math.max(1, spec?.divisor ?? 1));
  }
  const cards = ctx.lastProcessedCards ?? [];
  const matched = spec?.filter
    ? cards.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), spec.filter))
    : cards;
  const raw = spec?.unit === 'level_sum'
    ? matched.reduce((sum, cn) => {
        // レベルの読み替えができる札（《チドウ》）は大きい方で数える＝修正の量だけに使う欄なので大きい方が必ず有利。
        const cLS = cardOf(ctx.cardMap, cn);
        const lv = Math.max(Number.parseInt(cLS?.Level ?? '', 10), ...(cLS?.levelAliases ?? []));
        return sum + (Number.isFinite(lv) ? lv : 0);
      }, 0)
    // 🆕`power_sum`＝「この方法で〜したシグニの**パワーと同じだけ**」（§5.3 `O-142`・2026-08-29）。
    //   ⚠場に出た直後のカードは実効パワー（`effectivePowers`）を持つことがあるので、旧 STUB の
    //     パターン5 と同じ順（実効→印刷値）で読む＝この文型で唯一動いていた経路を退化させない。
    : spec?.unit === 'power_sum'
      ? matched.reduce((sum, cn) =>
          // 🆕2026-12-12＝場を離れたシグニは「離れる直前の」パワー（`left_field_attrs`・`WXK03-018`）。
          sum + (leftFieldAttr(cn, ctx.ownerState, ctx.otherState)?.power
            ?? ctx.effectivePowers?.get(cn)
            ?? (Number.parseInt(cardOf(ctx.cardMap, cn)?.Power ?? '', 10) || 0)), 0)
    : matched.length;
  return Math.floor(raw / Math.max(1, spec?.divisor ?? 1));
}

/**
 * 🆕**`splitTotal`（「それらのパワーを合わせて－N する」）の割り振りを、対象が確定済みの集合へ適用する**
 * （§5.3 `O-151`・2026-09-02）。
 *
 * 🔴**選択経路（`resumeSelectTarget` の splitTotal 分岐）と必ず同じ関数を通すこと。**
 *   写経すると「1体のときは対話を挟まない」という §`O-51` の規約を片方だけ失い、
 *   1体しか対象がいないのに配分モーダルが出る／出ないの不整合になる。
 *
 * @param selected 割り振り先（**もう対象化は済んでいる**＝ここで ON_TARGETED は立てない）
 */
function applySplitTotalToTargets(
  pm: PowerModifyAction, total: number, selected: string[],
  continuation: EffectAction | undefined, cur: ExecCtx,
): ExecResult {
  if (selected.length === 0) {
    // 「N体**まで**」は0体を許す＝割り振り先が無ければ何もしない（原文どおり）。
    if (continuation) return executeAction(continuation, cur);
    return done(addLog(cur, '割り振り先を選ばなかった'));
  }
  const unit = pm.splitTotal?.unit ?? 1000;
  const owner: Owner | 'any' = pm.target.owner === 'any' ? 'any' : (pm.target.owner === 'opponent' ? 'opponent' : 'self');
  // 1体だけなら配分の余地が無いので対話を挟まず全部そこへ（§`O-51` と同じ「2つ以上のときだけ問う」規約）。
  if (selected.length === 1) {
    const applied = applyAllocatedPower({ [selected[0]]: total }, owner,
      pm.duration === 'UNTIL_OPP_TURN_END', cur);
    const withTgt = { ...applied, lastProcessedCards: selected };
    if (continuation) return executeAction(continuation, withTgt);
    return done(withTgt);
  }
  return needsInteraction({ ...cur, lastProcessedCards: selected }, {
    type: 'ALLOCATE_POWER',
    targets: selected,
    total,
    unit,
    owner,
    ...(pm.duration === 'UNTIL_OPP_TURN_END' ? { untilOppTurnEnd: true } : {}),
    ...(continuation ? { continuation } : {}),
  });
}

function execPowerModify(a: PowerModifyAction, ctx: ExecCtx): ExecResult {
  // deltaPerLastProcessedCount: 「この方法で捨てた手札1枚につき－N」＝直前ステップで実際に処理した枚数が倍率
  // （WX12-020-E3・タスク12(lx)②）。現在の手札枚数を数える POWER_MODIFY_PER_HAND_COUNT とは別物。
  // deltaFromZone:「〈ゾーン〉にある〈filter〉のカード1枚につき±N」＝枚数×per（§6.4 O-3）。
  // ⚠`resolveNum` は `{$ref}` を 0 に潰すので、動的値は必ず `resolveCountRef` 側で解決する。
  // 🆕`deltaFromSourcePower`＝「このシグニのパワーの半分だけ」（§5.3 `O-197`・2026-09-04）＝
  //   倍率元は**効果元シグニ自身の実効パワー**（`delta` は ±1 で符号だけを担う）。端数切り捨て。
  const srcPowerBase = a.deltaFromSourcePower && ctx.sourceCardNum
    ? (ctx.effectivePowers?.get(ctx.sourceCardNum)
      ?? (Number.parseInt(cardOf(ctx.cardMap, ctx.sourceCardNum)?.Power ?? '', 10) || 0))
    : 0;
  const delta = finitePowerDelta(a.deltaFromSourcePower
    ? resolveNum(a.delta) * Math.floor(srcPowerBase / Math.max(1, a.deltaFromSourcePower.divisor))
    : a.deltaFromZone
    ? resolveCountRef(a.delta, ctx, a.deltaFromZone)
    : a.deltaPerLastProcessedCount
      ? resolveNum(a.delta) * lastProcessedUnits(a.perLastProcessed, ctx)
      : typeof a.delta === 'object' && a.delta.$ref === 'declared_number'
      // 🆕2026-11-27（WX26-P2 の英知）＝「それのパワーを＋『この方法で宣言した数字×1000』する」。
      //   ⚠未宣言は 0＝何もしない（宣言を経ない経路で勝手に強化しない）。
      ? (ctx.ownerState.declared_number ?? 0) * (a.delta.times ?? 1)
      : resolveNum(a.delta));
  // 直前処理倍率が0なら対象選択自体を出さない。0枚捨てた「1枚につき±N」は no-op。
  if (a.deltaPerLastProcessedCount && delta === 0) return done(ctx);
  if (typeof a.delta === 'object' && a.delta.$ref === 'declared_number' && delta === 0) {
    return done(addLog(ctx, 'パワー修正：宣言した数字が0（または未宣言）のため変化なし'));
  }
  const srcType = srcTypeOf(ctx);
  // 「そのシグニのレベル１につき±N」（§6.4 O-16(a)）＝delta はレベル1あたりの単価。**ここで数値へ
  // 焼き込まない**＝倍率は grant の適用時に対象シグニ自身のレベルから毎回決まる。
  const perLevel = a.deltaPerTargetLevel === true;
  const deltaJa = perLevel
    ? `そのシグニのレベル1につき${delta > 0 ? '+' : ''}${delta}`
    : `${delta > 0 ? '+' : ''}${delta}`;
  if (a.duration === 'NEXT_TURN') {
    const reservation = reserveFieldGrant(a.target, {
      kind: 'power', delta, filter: a.target.filter, condition: a.fieldCondition,
      ...(perLevel ? { perTargetLevel: true } : {}),
      srcType, srcCardNum: ctx.sourceCardNum, ...(a.target.owner === 'opponent' ? { byOpponent: true } : {}),
    }, a.nextTurnOwner, ctx);
    if (reservation.reserved) {
      ctx = addLog(reservation.ctx,
        `次の${reservation.activeOwner === 'opponent' ? '対戦相手の' : '自分の'}ターンの間、場のシグニのパワー${deltaJa}`);
      if (!a.appliesThisTurn) return done(ctx);
    }
  }
  // §6.4 O-16:「このターン、（指定された）シグニゾーンにあるシグニのパワーを±N」＝**現ターンのゾーン継続**。
  // per-card の temp_power_mods へ落とすと**後からそのゾーンへ出たシグニに効かない**（原文の
  // 「このアーツの使用後にそこに置かれたシグニにも影響を与える」が死ぬ）ので、場レベル grant で表す。
  // ⚠適用条件を `zoneSource:'designated'` に限定する＝ゾーン限定でない count:'ALL' のパワー修正は
  //   従来どおり per-card（挙動不変）。ゾーンが未指定なら applied:false で下の通常経路へ落ちる。
  if (a.target.zoneSource === 'designated' && a.target.count === 'ALL') {
    const active = applyActiveFieldGrant(a.target, {
      kind: 'power', delta, filter: a.target.filter, condition: a.fieldCondition,
      ...(perLevel ? { perTargetLevel: true } : {}),
      srcType, srcCardNum: ctx.sourceCardNum, ...(a.target.owner === 'opponent' ? { byOpponent: true } : {}),
    }, ctx);
    if (active.applied) {
      return done(addLog(active.ctx, `${a.duration === 'UNTIL_OPP_TURN_END' ? '次のあなたのターンまで' : 'このターン'}、指定シグニゾーンのシグニのパワー${deltaJa}`));
    }
    return done(addLog(ctx, '指定されたシグニゾーンがない'));
  }
  // owner:'any'（「対象のシグニ」）= 自分・対戦相手どちらのシグニも選べる
  const isAny = a.target.owner === 'any';
  const tgtOwner = isAny ? 'self' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  const colorUsesTargetLrig = !!(a.target.filter?.colorMatchesLrig || a.target.filter?.colorNotMatchesLrig);
  // 🆕2026-08-30＝**「直前に処理したカード」基準の動的語彙も解決する**。
  //   🔴従来は `colorMatchesLrig` 系のときだけ `resolveDynamicFilter` を通していたので、
  //   `nameEqLastProcessed` / `levelEqLastProcessed` / `colorMatchesLastProcessed` を持つ
  //   `POWER_MODIFY` は **filter が未解決のまま `fieldCandidates` へ渡り、絞り込みが丸ごと効かなかった**
  //   （`matchesFilter` はこれらのキーを知らないので素通り＝**盤面の全シグニが候補**）。
  //   ⚠`owner:'any'` 枝は自陣・敵陣で基準が変わる語彙（`colorMatchesLrig`）を巻き込むので**従来どおり生の filter**。
  const filterUsesLastProcessed = !!(a.target.filter?.nameEqLastProcessed
    || a.target.filter?.levelEqLastProcessed || a.target.filter?.colorMatchesLastProcessed);
  const targetOwnerSt = tgtOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const targetOtherSt = tgtOwner === 'self' ? ctx.otherState : ctx.ownerState;
  const resolvedTargetFilter = (colorUsesTargetLrig || filterUsesLastProcessed)
    ? resolveDynamicFilter(a.target.filter, targetOwnerSt, ctx.cardMap, targetOtherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums)
    : a.target.filter;
  let cands: string[];
  if (isAny) {
    let selfCands = fieldCandidates(ctx.ownerState, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.ownerState, ctx));
    let oppCands = fieldCandidates(ctx.otherState, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.otherState, ctx));
    // 完全効果耐性: 相手のパワーをマイナスする効果は耐性シグニに無効
    if (ctx.otherEffectImmuneNums?.size) {
      oppCands = oppCands.filter(n => !ctx.otherEffectImmuneNums!.has(n));
    }
    // 🆕§5.3 `O-284`（2026-09-08）＝`sourceOwner:'any'` の耐性は**自分の効果が自分側を侵す**経路にも効く。
    if (ctx.ownEffectImmuneNums?.size) {
      selfCands = selfCands.filter(n => !ctx.ownEffectImmuneNums!.has(n));
    }
    cands = [...selfCands, ...oppCands];
  } else {
    cands = fieldCandidates(state, resolvedTargetFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    // 完全効果耐性: 効果を受けないシグニにはパワーの増減とも効かない（🆕2026-12-06・公式FAQ④＝数値の変化を受けない／旧＝マイナスだけ）
    if (tgtOwner === 'opponent' && ctx.otherEffectImmuneNums?.size) {
      cands = cands.filter(n => !ctx.otherEffectImmuneNums!.has(n));
    }
    // 🆕§5.3 `O-284`＝自分側の完全効果耐性（`sourceOwner:'any'`）。
    if (tgtOwner === 'self' && ctx.ownEffectImmuneNums?.size) {
      cands = cands.filter(n => !ctx.ownEffectImmuneNums!.has(n));
    }
  }
  cands = filterCandidatesToTargetZone(cands, a.target, state);
  // excludeSelf: 効果元シグニ自身を対象から除外（「あなたの他の＜地獣＞のシグニ」。WXDi-P15-093 / WX24-P1-076）
  if ((a.excludeSelf || a.target.filter?.excludeSelf) && ctx.sourceCardNum) {
    cands = cands.filter(n => n !== ctx.sourceCardNum);
  }
  // thisCardOnly: 効果元シグニ自身のみ（「このシグニのパワーを±X」。WX25-CP1-075 等の付与能力で使用）
  if (a.target.filter?.thisCardOnly) {
    cands = (ctx.sourceCardNum && fieldSigniStacks(state).some(s => s?.at(-1) === ctx.sourceCardNum))
      ? [ctx.sourceCardNum] : [];
  }
  // frontOfSelf: effect source SIGNI's opposing zone (2 - source zone).
  // Omitted filters retain the existing candidate behavior.
  if (a.target.filter?.frontOfSelf) {
    const frontNum = tgtOwner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : undefined;
    cands = frontNum ? cands.filter(n => n === frontNum) : [];
  }
  // aboveSelf:「このカードの上にあるシグニ」＝効果元カードが下に置かれているスタックの最前面シグニ。
  // 選択UIを出さず1体に固定する（＜クラス＞/《名前》/色 の限定は fieldCandidates が既に適用済み）。
  if (a.target.filter?.aboveSelf) {
    const hostNum = resolveAboveSelfCardNum(ctx);
    cands = hostNum ? cands.filter(n => n === hostNum) : [];
  }
  if (a.targetsStored) {
    cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  }
  if (cands.length === 0) return done(ctx);

  // UNTIL_OPP_TURN_END は長期ストア power_mods_until_opp_turn へ（次の相手ターン終了時までクリアされない）
  // 🆕UNTIL_NEXT_OWN_TURN_END は**さらに1ターン長い**専用ストアへ（§5.3 `O-186`）＝
  //   `power_mods_until_opp_turn` へ寄せると相手ターン終了で切れて**1ターン短くなる**（過小）。
  const nextOwnSpan = nextOwnTurnEndSpan(ctx);
  const powerModKey = a.duration === 'UNTIL_NEXT_OWN_TURN_END' ? 'power_mods_until_next_own_turn'
    : a.duration === 'UNTIL_OPP_TURN_END' ? 'power_mods_until_opp_turn' : 'temp_power_mods';
  const powerModExtra = a.duration === 'UNTIL_NEXT_OWN_TURN_END' ? { turnEnds: nextOwnSpan } : {};

  // targetsTriggerSource: 「それ」= triggeringCardNum（なければ sourceCardNum）を自動対象
  if (a.targetsTriggerSource) {
    const autoNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    if (autoNum && cands.includes(autoNum)) {
      const s = ownerState(tgtOwner, ctx);
      const mods = [...(s[powerModKey] ?? []), { cardNum: autoNum, delta, srcType, srcCardNum: ctx.sourceCardNum, ...powerModExtra }];
      const newS: PlayerState = { ...s, [powerModKey]: mods };
      // 選択UIを経ないため handleEffectInteraction の ON_TARGETED 収集を通らない。
      // 自動対象化したシグニを surface し、BattleScreen の done 分岐で ON_TARGETED を収集させる（続き137・タスク12(xx)）。
      // 自動対象でも「直前に処理したそのシグニ」は後続の置換条件から参照できるようにする。
      // 選択経路の POWER_MODIFY と同じく、実際に修正した1体を lastProcessedCards に残す。
      const withTgt = {
        ...setOwnerState(tgtOwner, newS, ctx),
        lastProcessedCards: [autoNum],
        autoTargetedCards: [...(ctx.autoTargetedCards ?? []), autoNum],
      };
      return done(addLog(withTgt,
        `${ctx.cardMap.get(autoNum)?.CardName ?? autoNum}のパワー${delta > 0 ? '+' : ''}${delta}`));
    }
    return done(ctx);
  }

  function applyPowerMod(selected: string[], c: ExecCtx): ExecCtx {
    // owner:'any' は対象ごとに所属フィールドを判定して該当プレイヤーの mods に加える
    let cur = c;
    for (const cardNum of selected) {
      const own: Owner = isAny
        ? (fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === cardNum) ? 'self' : 'opponent')
        : tgtOwner;
      const s = ownerState(own, cur);
      const mods = [...(s[powerModKey] ?? []), { cardNum, delta, srcType, srcCardNum: cur.sourceCardNum, ...powerModExtra }];
      cur = addLog(setOwnerState(own, { ...s, [powerModKey]: mods }, cur),
        `${cur.cardMap.get(cardNum)?.CardName ?? cardNum}のパワー${delta > 0 ? '+' : ''}${delta}`);
    }
    return cur;
  }

  // aboveSelf:「このカードの上にあるシグニ」は原文に「を対象とし」が無い＝選択もなければ対象化もしない。
  // 候補は上で1体（ホスト）に確定済みなので、選択UIを出さず直接適用する（autoTargetedCards には積まない）。
  if (a.target.filter?.aboveSelf) return done(applyPowerMod(cands, ctx));

  // targetsLastProcessed: 「それ」= 直前ステップで選択/処理したシグニ(lastProcessedCards)へ選択UIなしで適用
  // （WXDi-P07-079「それが＜毒牙＞のシグニの場合、代わりに＋10000」＝直前 POWER_MODIFY の選択対象と同一）
  if (a.targetsLastProcessed) {
    const autoNums = (ctx.lastProcessedCards ?? []).filter(n => cands.includes(n));
    if (autoNums.length === 0) return done(ctx);
    const applied = applyPowerMod(autoNums, ctx);
    // targetsTriggerSource と同型＝選択UIを経ない自動対象化を ON_TARGETED 収集用に surface（続き137・タスク12(xx)）。
    return done({ ...applied, autoTargetedCards: [...(ctx.autoTargetedCards ?? []), ...autoNums] });
  }

  // 🆕**割り振り（§5.3 `O-140`・2026-08-29）**＝「それらのパワーを**合わせて**－N する」。
  //   `delta` は1体あたりではなく**総量**なので、まず「好きな数」を対象宣言させ、
  //   そのあと `ALLOCATE_POWER` で 1000 単位の配分を決めさせる（`resumeSelectTarget` が繋ぐ）。
  // ⚠**総量0なら何もしない**（`deltaFromZone` が0枚を数えた場合＝原文どおり）。
  if (a.splitTotal) {
    if (delta === 0) return done(addLog(ctx, '割り振る総量が0'));
    // 🆕**対象宣言が前の文にある形**（§5.3 `O-151`・`PR-K026-E1-G2`）＝
    //   「シグニを２体**まで**対象とし、…（別の文で）**それら**のパワーを合わせて－18000する」。
    //   `cands` は上の `targetsStored` 分岐で宣言済みの集合まで絞られているので、
    //   🔴**ここで再び選択UIを出してはいけない**（同じ対象へ ON_TARGETED が二度立つ＝対象宣言は1回）。
    if (a.targetsStored) return applySplitTotalToTargets(a, delta, cands, undefined, ctx);
    const scopeSp: TargetScope = isAny ? 'both_field' : (tgtOwner === 'self' ? 'self_field' : 'opp_field');
    // 「好きな数」＝候補全部が上限・0体も選べる。原文が「N体まで」と書く場合は target.count が入る。
    const maxSp = a.target.count === 'ALL' ? cands.length : Math.min(resolveNum(a.target.count), cands.length);
    return selectOrInteract(cands, maxSp, true, scopeSp, { ...a, delta }, undefined, ctx, false);
  }

  // 🆕遅延トリガー設置時／任意コスト分岐で焼き込まれた対象（`freezeStoredTargets`）。
  if (a.fixedCardNums) {
    const fixedPM = new Set(a.fixedCardNums);
    return done(applyPowerMod(cands.filter(n => fixedPM.has(n)), ctx));
  }

  // targetsStored:「それのパワーを…」＝対象は先行の SELECT_TARGET_ONLY / 対象宣言ステップで**すでに確定**している。
  // 再び選択UIを出すのは冗長で、しかも同じ対象へ ON_TARGETED が二度立つ（対象宣言は1回）。ここで自動適用する
  // （autoTargetedCards には積まない＝対象化はその宣言ステップで済んでいる。タスク12(lx)②）。
  if (a.targetsStored) return done(applyPowerMod(cands, ctx));

  if (a.target.count === 'ALL') return done(applyPowerMod(cands, ctx));
  // target.count も NumberOrRef。捨てた枚数と同じ体数を対象にする形では直前処理数を解く。
  // 0体指定は選択UIを出さず fail-closed（旧カード全文ハンドラの左端自動適用へ戻さない）。
  const count = resolveCountRef(a.target.count, ctx, a.target.countFromZone);
  if (count <= 0) return done(ctx);
  const scope: TargetScope = isAny ? 'both_field' : (tgtOwner === 'self' ? 'self_field' : 'opp_field');
  // 🔴**`deltaPerLastProcessedCount` は選択の向こう側では解けない**（§5.3 `O-80` 第1バッチ）＝
  //   選択後に走る `applyDirectAction` の時点では `lastProcessedCards` が**いま選んだ対象**に
  //   置き換わっており、倍率が必ず1（＝1枚あたりの単価そのもの）に潰れる。
  //   ⇒ 選択UIへ渡す action には**ここで解決済みの delta を焼き込む**。
  //   ⚠`deltaFromZone` は盤面のゾーンを数え直すだけなので焼き込み不要（あちらは選択後も同じ値）。
  const actionForSelect: PowerModifyAction = a.deltaPerLastProcessedCount
    ? { ...a, delta, deltaPerLastProcessedCount: false, perLastProcessed: undefined }
    : a;
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, actionForSelect, undefined, ctx, false, { selectionConstraint: a.target.selectionConstraint });
}

/**
 * 🆕§5.3 `O-296`＝一時的な基本レベル変更を**期間ごとのストア**へ書く（`SET_BASE_LEVEL` 本体と SELECT_TARGET の再入が共有）。
 * - `'UNTIL_OPP_TURN_END'` → `base_level_overrides_until_opp_turn`（効果の持ち主の次ターン開始時に消える）
 * - 🆕`'UNTIL_NEXT_OWN_TURN_END'` → `base_level_overrides_until_next_own_turn`（§5.3 `O-331`＝
 *   `nextOwnTurnEndSpan` 回のグローバルターン終了を跨ぐ。`UNTIL_OPP_TURN_END` へ寄せると1ターン短い）
 * - それ以外（`'END_OF_TURN'`）→ `attack_phase_level_overrides`（turn-end で両者から消える）
 * ⚠置き場は**効果の持ち主の state**（対象が相手シグニでも）＝`applyContinuousBaseLevelOverride` は両者を読む。
 */
function applyTimedBaseLevel(cardNum: string, a: import('../types/effects').SetBaseLevelAction, ctx: ExecCtx): ExecCtx {
  const untilNextOwnSBL = a.until === 'UNTIL_NEXT_OWN_TURN_END';
  const key = a.until === 'UNTIL_OPP_TURN_END' ? 'base_level_overrides_until_opp_turn' : 'attack_phase_level_overrides';
  // 🆕§5.3 `O-312`（2026-09-12）＝`valueRef:'declared_number'`（「基本レベルを**宣言した数字**にする」
  //   `WXK07-033-E1`）。⚠未宣言／1〜5 の外は**何もしない**（fail-closed）。
  const lv = a.valueRef === 'declared_number' ? ctx.ownerState.declared_number : a.value;
  const name = cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum;
  if (typeof lv !== 'number' || !Number.isFinite(lv) || lv < 1 || lv > 5) {
    return addLog(ctx, `${name}の基本レベル変更：参照する数字が未宣言のため何もしない`);
  }
  if (untilNextOwnSBL) {
    // 🆕§5.3 `O-331`＝寿命はグローバルターン終了の回数で数える（`O-186` の `power_mods_until_next_own_turn` と同じ規約）。
    const spanSBL = nextOwnTurnEndSpan(ctx);
    const storeNO = { ...(ctx.ownerState.base_level_overrides_until_next_own_turn ?? {}),
      [cardNum]: { level: lv, turnEnds: spanSBL } };
    return addLog({ ...ctx, ownerState: { ...ctx.ownerState, base_level_overrides_until_next_own_turn: storeNO } },
      `${name}の基本レベルを${lv}に変更（次のあなたのターンのターン終了時まで）`);
  }
  const store = { ...(ctx.ownerState[key] ?? {}), [cardNum]: lv };
  return addLog({ ...ctx, ownerState: { ...ctx.ownerState, [key]: store } },
    `${name}の基本レベルを${lv}に変更（${key === 'attack_phase_level_overrides' ? 'ターン終了時まで' : '次の対戦相手のターン終了時まで'}）`);
}

function powerSetValue(a: PowerSetAction, ctx: ExecCtx): number | null {
  const raw = a.valueRef === 'declared_number' ? ctx.ownerState.declared_number : a.value;
  if (raw === undefined) return null;
  const value = resolveNum(raw);
  const multiplier = a.multiplier ?? 1;
  if (!Number.isFinite(value) || !Number.isFinite(multiplier)) return null;
  return value * multiplier;
}

function execPowerSet(a: PowerSetAction, ctx: ExecCtx): ExecResult {
  const value = powerSetValue(a, ctx);
  if (value === null) return done(addLog(ctx, '基本パワー変更：参照する数字が未宣言のため何もしない'));
  const resolvedValue = value;
  const tgtOwner = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドが候補（タスク12(lii)）。
  // 単体適用は applyDirectAction の POWER_SET が選択カードの所属側で解決する（既存実装）。
  // excludeSelf（「**他の**シグニ1体を対象とし」＝`WX20-074-E1`）は
  // `fieldCandidatesByOwner`（`execUtils.ts`）の合流点で落ちる（§5.2 Sheet3 バッチ6 で集約）。
  const { cands: rawCands0, scope: psScope } = fieldCandidatesByOwner(a.target.owner, a.target.filter, ctx);
  const rawCands = rawCands0.filter(n => !isEffectImmuneTarget(a, n, ctx));
  const cands = a.targetsStored
    ? rawCands.filter(n => (ctx.storedTargetCards ?? []).includes(n))
    : rawCands;
  if (cands.length === 0) return done(ctx);

  function applyPowerSet(targets: string[], c: ExecCtx): ExecCtx {
    let cur = c;
    // 🔴§5.3 `O-296`（2026-09-12）＝**`duration` を読んでいなかった**＝「次の対戦相手のターン終了時まで、
    //   基本パワーは N になる」（`WXDi-D09-H15-E1`／`WXDi-CP01-031-E1`／`SPDi44-08-E2`／`WX25-P1-018-E2`）が
    //   **宣言したターンの終わりに消え**、守りたい相手ターンに効いていなかった。長期ストアは POWER_MODIFY と同じ。
    const psKey = a.duration === 'UNTIL_OPP_TURN_END' ? 'power_mods_until_opp_turn' : 'temp_power_mods';
    for (const cardNum of targets) {
      const own: Owner = a.target.owner === 'any' ? sideOfFieldCard(cardNum, cur) : tgtOwner;
      const s = ownerState(own, cur);
      const base = parseInt(cur.cardMap.get(cardNum)?.Power ?? '0') || 0;
      // 🆕§5.3 `O-576`（2026-12-03・ユーザー判断）＝「基本パワーを N にする」は**基本パワーだけ**を置き換える＝
      //   既に掛かっている＋／－の修正は残す（旧＝そのカードの修正を全部外していた＝＋3000 が掛かったシグニが 0 でバニッシュされた）。
      //   外すのは前の基本パワー変更（`baseSet`）だけ＝後から来た基本パワー変更が勝つ。
      const mods = [...(s[psKey] ?? []).filter(m => !(m.cardNum === cardNum && m.baseSet)), { cardNum, delta: resolvedValue - base, baseSet: true }];
      cur = addLog(setOwnerState(own, { ...s, [psKey]: mods }, cur),
        `${cur.cardMap.get(cardNum)?.CardName ?? cardNum}のパワーを${resolvedValue}に${psKey === 'power_mods_until_opp_turn' ? '（次の対戦相手のターン終了時まで）' : ''}`);
    }
    return cur;
  }

  if (a.targetsStored || a.target.count === 'ALL') return done(applyPowerSet(cands, ctx));

  const count = resolveNum(a.target.count);
  // 「このシグニ」: sourceCardNum が候補に含まれていれば自動適用。
  // ⚠`explicitTarget`（原文が「〜を対象とし」）のときは**プレイヤーが選ぶ**ので横取りしない（§6.4 O-61）。
  if (!a.target.explicitTarget && ctx.sourceCardNum && cands.includes(ctx.sourceCardNum)) {
    return done(applyPowerSet([ctx.sourceCardNum], ctx));
  }
  return selectOrInteract(cands, count, a.target.upToCount ?? false, psScope, a, undefined, ctx);
}

// POWER_MULTIPLY: シグニのパワーをN倍にする（delta = currentPower × (multiplier-1)）
function execPowerMultiply(a: import('../types/effects').PowerMultiplyAction, ctx: ExecCtx): ExecResult {
  const tgtOwner: Owner = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  const cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  if (cands.length === 0) return done(addLog(ctx, 'パワー倍増：対象シグニなし'));

  const applyMultiply = (selected: string[], c: ExecCtx): ExecCtx => {
    const s = ownerState(tgtOwner, c);
    const mods = [...(s.temp_power_mods ?? [])];
    for (const cn of selected) {
      const curPw = c.effectivePowers?.get(cn) ?? (parseInt(c.cardMap.get(cn)?.Power ?? '0') || 0);
      mods.push({ cardNum: cn, delta: curPw * (a.multiplier - 1) });
    }
    const newS: PlayerState = { ...s, temp_power_mods: mods };
    return addLog(setOwnerState(tgtOwner, newS, c),
      `${selected.map(cn => c.cardMap.get(cn)?.CardName ?? cn).join('、')}のパワー×${a.multiplier}`);
  };

  if (a.target.count === 'ALL') return done(applyMultiply(cands, ctx));
  const count = resolveNum(a.target.count as number);
  // 「このシグニ」自動適用。`explicitTarget` は選択UIへ回す（§6.4 O-61）。
  if (!a.target.explicitTarget && ctx.sourceCardNum && cands.includes(ctx.sourceCardNum)) return done(applyMultiply([ctx.sourceCardNum], ctx));
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx);
}

function execTrash(a: TrashAction, ctx: ExecCtx): ExecResult {
  const tgt = a.target;
  // 🆕2026-12-23＝「無色ではない**すべてのシグニ**をトラッシュに置く」（`WX10-052-E3`）は両方の場。旧＝相手の場だけ。
  if (tgt.type === 'SIGNI' && tgt.owner === 'any' && tgt.count === 'ALL') {
    return executeAction({ type: 'SEQUENCE', steps: (['opponent', 'self'] as Owner[]).map(owner =>
      ({ ...a, target: { ...tgt, owner } } as TrashAction as EffectAction)) } as SequenceAction, ctx);
  }
  const state = ownerState(tgt.owner, ctx);

  if (tgt.type === 'LIFE_CLOTH_CARD') {
    // 🆕🔴**§5.3 `O-408`（2026-09-16）＝`'life'` の移動保護は宣言だけで消費地点が1つも無かった。**
    //   `zoneMoveImmunity.zones` に `'life'` を含むカードは既に複数あるのに、
    //   `oppZoneMoveBlocked('life', …)` の呼び出しが**全ファイルで 0 件**＝真 no-op だった。
    //   ⚠ライフがトラッシュ／デッキへ動くのはここと `execTransferToDeck` の2地点だけ。
    if (oppZoneMoveBlocked('life', tgt.owner, ctx, 'trash')) {
      return done(addLog(ctx, 'ライフクロス保護により効果なし'));
    }
    const count = tgt.count === 'ALL' ? state.life_cloth.length : resolveNum(tgt.count);
    const moved = state.life_cloth.slice(Math.max(0, state.life_cloth.length - count));
    const newS: PlayerState = {
      ...state,
      life_cloth: state.life_cloth.slice(0, Math.max(0, state.life_cloth.length - moved.length)),
      trash: [...state.trash, ...moved],
      ...(a.asCost && moved.length > 0
        ? { last_cost_trashed_cards: [...(state.last_cost_trashed_cards ?? []), ...moved] }
        : {}),
    };
    return done({
      ...addLog(setOwnerState(tgt.owner, bumpLifeMovedByOppEffect(tgt.owner, newS, moved.length), ctx), `ライフクロス${moved.length}枚をトラッシュへ`),
      lastProcessedCards: moved,
    });
  }

  if (tgt.type === 'SIGNI') {
    // thisCardOnly: 効果元シグニ自身のみを対象（「このシグニを場からトラッシュに置く」。WXDi-P04-040 等の自己犠牲）
    // excludeSelf: 効果元シグニ自身を対象から除外（「あなたの他の＜原子＞のシグニ」。WXK10-039 等）
    let trashFilter = resolveDynamicFilter(
      tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards,
      ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
    );
    let trashThisCardRestrict: string[] | null = null;
    let trashExcludeSelf = false;
    if (trashFilter?.thisCardOnly) {
      const { thisCardOnly: _t, ...rest } = trashFilter;
      trashFilter = rest;
      trashThisCardRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : [];
    }
    if (trashFilter?.excludeSelf) {
      const { excludeSelf: _e, ...rest } = trashFilter;
      trashFilter = rest;
      trashExcludeSelf = true;
    }
    // 🆕§5.3 `O-309`②（2026-09-12・`WXK06-025-E2`「正面のシグニ１体を対象とし、それをトラッシュに置いてもよい」）＝
    //   `frontOfSelf` を効果元の正面（相手ゾーン 2-zi）の1体へ絞る。🔴**BANISH/BOUNCE/DOWN/TRANSFER_TO_DECK/REMOVE_ABILITIES は
    //   各ハンドラで解決していたのに TRASH だけ読み手が無く**、`matchesFilter` が黙って無視＝相手の全シグニが候補だった
    //   （golden の反転確認「正面が空なら何も起きない」が捕まえた）。⚠正面が空なら候補0（fail-closed）。
    let trashFrontRestrict: string[] | null = null;
    if (trashFilter?.frontOfSelf) {
      const { frontOfSelf: _f, ...rest } = trashFilter;
      trashFilter = rest;
      const frontNumT = tgt.owner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : null;
      trashFrontRestrict = frontNumT ? [frontNumT] : [];
    }
    const allSigCands0 = fieldCandidates(state, trashFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    let allSigCands = trashThisCardRestrict ? allSigCands0.filter(n => trashThisCardRestrict!.includes(n)) : allSigCands0;
    if (trashFrontRestrict) allSigCands = allSigCands.filter(n => trashFrontRestrict!.includes(n));
    if (trashExcludeSelf && ctx.sourceCardNum) allSigCands = allSigCands.filter(n => n !== ctx.sourceCardNum);
    const trashFieldProtected = tgt.owner === 'opponent' ? new Set(ctx.otherTrashFieldProtectedNums ?? []) : new Set<string>();
    let cands = trashFieldProtected.size > 0 ? allSigCands.filter(n => !trashFieldProtected.has(n) || (!!a.opponentSelects && tgt.owner === 'opponent' && !!ctx.otherEffectImmuneNums?.has(n))) : allSigCands;
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    // targetsTriggerSource:「そのシグニ」＝トリガー元シグニを無選択で対象（targetsStored と同じく候補を絞る形）。
    // タスク12(lxi) 第3波＝`WXEX2-25-E1`「対戦相手のシグニ１体が場に出たとき…そのシグニを場からトラッシュに置く」は
    // 従来どのシグニでも選べる過剰対象化だった。
    if (a.targetsTriggerSource) {
      const trigTS = ctx.triggeringCardNum ?? ctx.sourceCardNum;
      cands = trigTS ? cands.filter(n => n === trigTS) : [];
    }
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    // 🆕**§5.3 `O-280`①（2026-09-08）＝「場かエナゾーンから」の統一プール**
    //   （`WXEX1-09-E2`「対戦相手の、**場かエナゾーンから**レベル１のシグニ１枚を対象とし」）。
    // 🔴原文は**1回の選択で両ゾーンを跨ぐ**（片方ずつ2回選ぶのとは別物＝合計2枚落ちてしまう）。
    // 🔑候補式はエナ側の唯一の評価器 `energyCandidates` に合わせる（TRASH の ENERGY_CARD 分岐と同じ）。
    // ⚠**適用側（`applyDirectAction` の TRASH/SIGNI 分岐）にも同じ `extraZones` の分岐が要る**＝
    //   片方だけだと「選ばせるのに何も起きない」無言 no-op になる。
    if (tgt.extraZones?.includes('energy')) {
      cands = [...cands, ...energyCandidatesForOwner(tgt.owner, state, trashFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones)];
    }
    // 🆕**§5.3 `O-466`（2026-09-16）＝「シグニゾーンにある表向きのカード」＝シグニ本体＋【アクセ】。**
    //   ⚠**適用側（`applyDirectAction` の TRASH/SIGNI 分岐）にも同じ分岐が要る**（`extraZones` と同じ規律）。
    if (tgt.includeAcce) {
      const acceOwners: Owner[] = tgt.owner === 'any' ? ['self', 'opponent'] : [tgt.owner as Owner];
      for (const o of acceOwners) {
        cands = [...cands, ...allAcceCards(ownerState(o, ctx).field)];
      }
    }
    // SELF_TRASH_PREVENT（WX07-033・§6.1）: 自分（owner:self）の効果で自シグニをトラッシュに置く場合、
    // 「自分でトラッシュに置けない」シグニを候補から除外する（相手効果によるトラッシュは対象外）。
    if (tgt.owner === 'self' && ctx.ownSelfTrashPreventNums && ctx.ownSelfTrashPreventNums.size > 0) {
      cands = cands.filter(n => !ctx.ownSelfTrashPreventNums!.has(n));
    }
    const scope: TargetScope = tgt.owner === 'self' ? 'self_field' : 'opp_field';
    function applyTrashField(selected: string[], c: ExecCtx): ExecCtx {
      const before = ownerState(tgt.owner, c);
      const costCards = [...selected];   // 個体で残す＝番号にすると、色や中身が変わっていたカードを印刷の色で数える
      const costLevels = selected
        .map(n => parseInt(cardOf(c.cardMap, n)?.Level ?? '', 10))
        .filter(n => !Number.isNaN(n));
      const trashedPuppet = selected.some(n => (before.field.puppet_signi ?? []).includes(n));
      const preTR = decideLeaveSubstitutesFirst(selected, () => tgt.owner, c);   // 🆕2026-12-06＝置換は移動の前に全部決める
      let cur = preTR.ctx;
      for (const num of selected) {
        // 🆕**§5.3 `O-466`（2026-09-16）＝選ばれた札が【アクセ】だった場合**（一括適用パス）。
        //   ⚠**離場置換は通さない**（場を離れるのではなく装着が外れる）＝エナ側の `extraZones` と同じ扱い。
        if (tgt.includeAcce) {
          const sAcc = ownerState(tgt.owner, cur);
          const ziAcc = (sAcc.field.signi_acce ?? []).findIndex(slot => (normalizeAcceSlot(slot) ?? []).includes(num));
          if (ziAcc >= 0) {
            const slotsAcc = cloneAcceSlots(sAcc.field);
            const restAcc = (normalizeAcceSlot(slotsAcc[ziAcc]) ?? []).filter(n => n !== num);
            slotsAcc[ziAcc] = restAcc.length > 0 ? restAcc : null;
            cur = addLog(setOwnerState(tgt.owner, {
              ...sAcc, trash: [...sAcc.trash, num], field: { ...sAcc.field, signi_acce: slotsAcc },
            }, cur), `${cardOf(cur.cardMap, num)?.CardName ?? num}を【アクセ】からトラッシュへ`);
            continue;
          }
        }
        if (preTR.replaced.has(num)) continue;
        if (!isOnFieldTop(num, tgt.owner, cur)) continue;  // (cxxvi)
        const s = ownerState(tgt.owner, cur);
        const removed = removeFromField(num, s);
        const destination = a.destination ?? 'trash';
        cur = addLog(setOwnerState(tgt.owner,
          destination === 'lrig_trash'
            ? { ...removed, lrig_trash: [...removed.lrig_trash, num] }
            : { ...removed, trash: [...removed.trash, num] }, cur),
          `${cur.cardMap.get(num)?.CardName ?? num}を${destination === 'lrig_trash' ? 'ルリグトラッシュ' : 'トラッシュ'}へ`);
      }
      if (a.asCost && selected.length > 0) {
        cur = {
          ...cur,
          fieldTrashCostCards: [...(cur.fieldTrashCostCards ?? []), ...selected],
          ownerState: {
            ...cur.ownerState,
            last_field_trash_level: costLevels.at(-1),
            last_cost_field_trash_signi: [...selected],
            last_cost_trashed_puppet: trashedPuppet,
            last_cost_trashed_cards: [...(cur.ownerState.last_cost_trashed_cards ?? []), ...costCards],
          },
        };
      }
      return cur;
    }
    if (tgt.count === 'ALL') {
      // 「好きな数」（count:'ALL' + upToCount）: プレイヤーが0〜全部を選択（自動全トラッシュにしない）
      if (tgt.upToCount) {
        if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
        return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
          { selectionConstraint: tgt.selectionConstraint });
      }
      // 🆕**`optional` を count:'ALL' 経路でも honor する**（2026-08-27・Sheet1 B10・`WX03-015-E1`／
      //   `WX03-021-E1`／`WD20-018`）＝「あなたのすべてのシグニを場からトラッシュに置いて**もよい**。
      //   この方法で〜が置かれた場合、〜」。旧実装はこの分岐で `a.optional` を**まったく見ておらず**、
      //   コストを払った瞬間に**自分の場が強制で全滅**していた（原文は撃つかどうかを選べる）。
      //   ⚠`upToCount`（＝「好きな数」）とは別＝こちらは**全部か0か**の二択（手札側 `execTrash` の
      //   同形＝`applyTrashHand` 直前の分岐に合わせる）。スキップ時は後続の「そうした場合」も走らない。
      if (a.optional) {
        if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
        const trashAllField = { ...a, optional: false } as TrashAction;
        const skipField = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
        return needsInteraction(addLog(ctx, 'シグニをすべてトラッシュに置きますか？'), {
          type: 'CHOOSE', count: 1,
          options: [
            { id: 'trash', label: 'すべてトラッシュに置く', action: trashAllField, available: true },
            { id: 'skip', label: 'スキップ', action: skipField, available: true },
          ],
        });
      }
      // §6.4 離場置換の対話化（続き430）＝適用前に被害側へまとめて問い、決定を刻んでから**同じ action を再入**する
      //   （count:'ALL' 経路は候補が盤面から再導出されるので、適用前に戻っても選び直しにはならない）。
      { const ask = leaveSubstituteAskQueue('TRASH', cands, ctx);
        if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
      return done({ ...applyTrashField(cands, ctx), lastProcessedCards: cands });
    }
    const count = resolveCountRef(tgt.count, ctx, tgt.countFromZone)
      + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
    // 「各プレイヤーは自分のシグニ1体を対象とし、それをトラッシュ」：相手のシグニは相手自身が選ぶ（WX04-025）
    const oppRespondsField = !!a.opponentSelects && tgt.owner === 'opponent';
    // optional:「場からトラッシュに置いてもよい」＝スキップ可。スキップ時は後続の CONDITIONAL(IS_MY_TURN)=「そうした場合」を実行しない（WXK10-055-E1）
  return selectOrInteract(cands, count, a.optional ?? false, scope, a, undefined, ctx, oppRespondsField,
    { selectionConstraint: tgt.selectionConstraint });
  }

  if (tgt.type === 'HAND_CARD') {
    if (tgt.blind) {
      // 🔴2026-12-23（`WX19-047`《大盾　ランタン》）＝「見ないで選び、捨てさせる」も手札を守る効果に従う（旧＝この経路だけ素通り・約60効果）。
      if (oppZoneMoveBlocked('hand', tgt.owner, ctx, 'trash')) return done({ ...addLog(ctx, '手札保護により効果なし'), lastProcessedCards: [] });
      const count = tgt.count === 'ALL' ? state.hand.length : resolveCountRef(tgt.count, ctx, tgt.countFromZone);
      const picked = shuffle([...state.hand]).slice(0, count);
      const newS: PlayerState = {
        ...state,
        hand: state.hand.filter(n => !picked.includes(n)),
        trash: [...state.trash, ...picked],
        // ON_HAND_DISCARDEDトリガー検出用（BattleScreenが消化してクリア）
        ...handDiscardedMark(state, ownerState(tgt.owner === 'self' ? 'opponent' : 'self', ctx), picked),
        // 相手側に捨てさせた＝その相手から見れば「対戦相手の効果によって」（byOwnEffect の否定材料）
        hand_discarded_just_by_opp: tgt.owner === 'opponent' && picked.length > 0 ? true : state.hand_discarded_just_by_opp,
        turn_hand_discarded_count: tgt.owner === 'self' && picked.length > 0
          ? (state.turn_hand_discarded_count ?? 0) + picked.length : state.turn_hand_discarded_count,
        turn_hand_discarded_cards: tgt.owner === 'self' && picked.length > 0
          ? [...(state.turn_hand_discarded_cards ?? []), ...picked] : state.turn_hand_discarded_cards,
        // 「見ないで選ぶ」経路でも相手効果による手札喪失としてカウントする（HAND_TRASHED_BY_OPP）。
        hand_trashed_by_opp_this_turn: tgt.owner === 'opponent' && picked.length > 0
          ? (state.hand_trashed_by_opp_this_turn ?? 0) + picked.length : state.hand_trashed_by_opp_this_turn,
      };
      return done({ ...addLog(setOwnerState(tgt.owner, newS, ctx), `手札からランダム${picked.length}枚をトラッシュへ`), lastProcessedCards: picked });
    }
    // HAND_CARD も SIGNI / ENERGY_CARD と同じ動的フィルタを通す。
    // 宣言者は常に効果の owner なので、相手手札を絞る場合も declaredRefSt は ctx.ownerState。
    const handFilter = resolveDynamicFilter(
      tgt.filter, state, ctx.cardMap,
      tgt.owner === 'self' ? ctx.otherState : ctx.ownerState,
      ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum,
      ctx.ownerState, ctx.fieldSigniExtraColors, ctx.allColorSigniNums,
    );
    let cands = handCandidates(state, handFilter, ctx.cardMap, ctx.treatAsClassAllZones);
    // 🆕2026-09-09（S-3・意味照合triage `PR-459A-E1`）＝SIGNI/ENERGY_CARD 分岐（execTrash:2412,2629）と
    //   揃え、HAND_CARD でも `targetsStored`（「そのカード」＝ STORE_LAST_PROCESSED_TARGETS で固定した
    //   直前の公開/選択カード）を候補に効かせる。従来はここだけ無視しており、
    //   相手の手札を1枚公開してから「それを捨てる」効果が**無関係な任意の1枚**を捨てさせていた。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    // 🆕**§5.3 `O-454`（2026-09-16）＝「『エナゾーンからカード１枚をトラッシュに置く。』か
    //   『手札を１枚捨てる。』を**合計３回**行う」（`WXDi-P05-003-E1`）＝手札とエナを跨いだ**単一プール**。**
    // 🔑`SIGNI` 分岐の `extraZones`（§5.3 `O-280`）と同じ規約＝**1回の選択で両ゾーンを跨ぐ**
    //   （片方ずつ数えると「エナ3＋手札3」のように合計が壊れる）。
    // ⚠**適用側（`applyDirectAction` の TRASH/HAND_CARD 分岐）にも同じ分岐が要る**＝
    //   片方だけだと「選ばせるのに何も起きない」無言 no-op になる。
    const handAlsoEnergy = tgt.extraZones?.includes('energy') === true;
    if (handAlsoEnergy) {
      cands = [...cands, ...energyCandidatesForOwner(tgt.owner, state, handFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones)];
    }
    // 🆕2026-12-04＝`allOrNone`＝N枚そろわなければ1枚も捨てない（公式FAQ `WX14-012`／`WD02-007`）。
    if (a.allOrNone && tgt.count !== 'ALL' && cands.length < resolveCountRef(tgt.count, ctx, tgt.countFromZone)) {
      // 🔴条件つきの捨て札は「何枚あったか」を共有ログに書かない（手札は非公開）。
      return done({ ...addLog(ctx, handFilter ? '手札を捨てない' : `手札が足りず捨てられない（${cands.length}枚）`), lastProcessedCards: [] });
    }
    const scope: TargetScope = handAlsoEnergy
      ? (tgt.owner === 'self' ? 'self_hand_energy' : 'opp_hand_energy')
      : (tgt.owner === 'self' ? 'self_hand' : 'opp_hand');
    function applyTrashHand(selected: string[], c: ExecCtx): ExecCtx {
      const s = ownerState(tgt.owner, c);
      // PREVENT_ZONE_MOVE_BY_OPP: 相手効果で手札をトラッシュに移動させない（動的計算版 + AUTO設置フラグ）
      if (oppZoneMoveBlocked('hand', tgt.owner, c, 'trash')) {
        return addLog(c, '手札保護により効果なし');
      }
      const remaining = [...s.hand];
      const remainingEnergy = [...s.energy];
      const fromHand: string[] = [];
      const fromEnergy: string[] = [];
      for (const n of selected) {
        const idx = remaining.indexOf(n);
        if (idx >= 0) { remaining.splice(idx, 1); fromHand.push(n); continue; }
        // 🆕§5.3 `O-454`＝`extraZones:['energy']` の単一プールで選ばれたエナ札（一括適用パス）。
        // ⚠**手札由来の札とは別に数える**＝`hand_discarded_just` 等の「手札を捨てた」系の state に
        //   エナ札を混ぜると `ON_HAND_DISCARDED` が誤発火する。
        if (!handAlsoEnergy) continue;
        const ei = remainingEnergy.indexOf(n);
        if (ei >= 0) { remainingEnergy.splice(ei, 1); fromEnergy.push(n); }
      }
      const toTrash = fromHand;
      const newS: PlayerState = {
        ...s, hand: remaining, energy: remainingEnergy, trash: [...s.trash, ...fromHand, ...fromEnergy],
        // ON_HAND_DISCARDEDトリガー検出用（BattleScreenが消化してクリア）
        ...handDiscardedMark(s, ownerState(tgt.owner === 'self' ? 'opponent' : 'self', c), toTrash),
        // 相手側に捨てさせた＝その相手から見れば「対戦相手の効果によって」（byOwnEffect の否定材料）
        hand_discarded_just_by_opp: tgt.owner === 'opponent' && toTrash.length > 0 ? true : s.hand_discarded_just_by_opp,
        turn_hand_discarded_count: tgt.owner === 'self' && toTrash.length > 0
          ? (s.turn_hand_discarded_count ?? 0) + toTrash.length : s.turn_hand_discarded_count,
        turn_hand_discarded_cards: tgt.owner === 'self' && toTrash.length > 0
          ? [...(s.turn_hand_discarded_cards ?? []), ...toTrash] : s.turn_hand_discarded_cards,
        // 「このターンに**対戦相手の効果によって**あなたの手札からカードがトラッシュに移動していた場合」条件用
        // （HAND_TRASHED_BY_OPP・WXDi-P02-005）。tgt.owner==='opponent' ＝ **実行者から見た相手**の手札を捨てさせた
        // ＝その相手から見れば「対戦相手の効果で捨てられた」。ターン境界で 0 にリセットされる。
        hand_trashed_by_opp_this_turn: tgt.owner === 'opponent' && toTrash.length > 0
          ? (s.hand_trashed_by_opp_this_turn ?? 0) + toTrash.length : s.hand_trashed_by_opp_this_turn,
        // 🆕2026-12-14（バグ報告 574def52）＝任意コストで手札を捨てた札も「コストでトラッシュに置いた札」に載せる。
        //   旧＝場・エナ・ライフからの `asCost` だけが書いていて、手札は書かなかった＝`WX12-030`
        //   「捨てたスペルと共通する色を持つスペルを探す」が CPU・効果で出たときに必ず空振りした
        //   （人間の通常召喚は `onPlayCostPayment.ts` が書くので出なかった）。直接適用側（`applyDirectAction`）と対。
        ...(a.asCost && toTrash.length > 0
          ? { last_cost_trashed_cards: [...(s.last_cost_trashed_cards ?? []), ...toTrash] } : {}),
      };
      return addLog(setOwnerState(tgt.owner, newS, c),
        `${handAlsoEnergy ? '手札／エナゾーン' : '手札'}から${[...fromHand, ...fromEnergy].map(n => c.cardMap.get(n)?.CardName ?? n).join('・')}をトラッシュへ`);
    }
    if (tgt.count === 'ALL') {
      // 「好きな枚数」（count:'ALL' + upToCount）: プレイヤーが0〜全部を選択（自動全捨てにしない）。
      // SIGNI 分岐の同形（execTrash:671）を手札に移植＝「手札を好きな枚数捨てる」（SPDi47-03 等）。
      // resumeSelectTarget が lastProcessedCards を記録するため「この方法で手札をN枚以上捨てた場合」条件と連鎖できる。
      if (tgt.upToCount) {
        if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
        return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
          { selectionConstraint: tgt.selectionConstraint });
      }
      if (a.optional) {
        const trashAll = { ...a, optional: false } as TrashAction;
        const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
        return needsInteraction(addLog(ctx, '手札をすべて捨てますか？'), {
          type: 'CHOOSE', count: 1,
          options: [
            { id: 'trash', label: 'すべて捨てる', action: trashAll, available: true },
            { id: 'skip', label: 'スキップ', action: skip, available: true },
          ],
        });
      }
      return done({ ...applyTrashHand(cands, ctx), lastProcessedCards: cands });
    }
    // untilHandCount:「手札がN枚になるようにカードを捨てる」＝**実行時の**手札枚数との差だけ捨てる
    // （DRAW の untilHandCount と対。タスク12(lxiv)②＝従来は「閾値−N」を固定枚数で焼き込んでおり、
    //  手札が閾値ちょうどのときしか正しくなかった）。
    const count = a.untilHandCount !== undefined
      ? Math.max(0, state.hand.length - a.untilHandCount)
      : resolveCountRef(tgt.count, ctx, tgt.countFromZone)
      + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
    if (count <= 0) return done({ ...addLog(ctx, '手札を捨てる枚数0（処理なし）'), lastProcessedCards: [] });
    // 🆕**候補数で頭打ちにする**（2026-08-31 続き759・`WDK05-T10-E1`「手札を２枚捨てる。
    //   **（手札が１枚以下で使用した場合すべて捨てる）**」）＝ルールの「できるかぎり行う」そのもの。
    // 🔴従来は `count` をそのまま渡しており、`EffectInteractionModal.canConfirm` が「選択数 ≧ count」を
    //   要求するので**候補不足でソフトロック**した（PLAN §5.2 の `WXEX1-14-E2` 据置理由と同じクラス）。
    //   ⚠上限を下げるだけ＝候補が足りている盤面の挙動は1バイトも変わらない。
    const payableCount = Math.min(count, cands.length);
    // actingPlayerSelects=true: 「手札を見てN枚選び捨てさせる」＝自分が選ぶ
    // それ以外の opponent 手札: 「対戦相手は手札をN枚捨てる」＝相手自身が選ぶ
    const opponentResponds = tgt.owner === 'opponent' && !tgt.blind && !tgt.actingPlayerSelects;
    return selectOrInteract(cands, payableCount, (a.optional || a.target.upToCount) ?? false, scope, a, undefined, ctx, opponentResponds,
      { selectionConstraint: tgt.selectionConstraint });
  }

  if (tgt.type === 'ENERGY_CARD') {
    // colorNotMatchesLrig 等の動的フィルタを対象オーナーのルリグ基準で解決（WX21-035①）
    const ownerSt = tgt.owner === 'self' ? ctx.ownerState : ctx.otherState;
    const otherSt = tgt.owner === 'self' ? ctx.otherState : ctx.ownerState;
    let resolvedFilter = resolveDynamicFilter(tgt.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    // isTriggerSource: ON_OPP_ENERGY_ADDED の「そのカード」＝この解決で置かれたカード自身。
    // 既存 TargetFilter 語彙を ENERGY_CARD にも適用し、任意の相手エナを選ぶ効果と取り違えない。
    let triggerRestrict: string[] | null = null;
    if (resolvedFilter?.isTriggerSource) {
      const { isTriggerSource: _ts, ...rest } = resolvedFilter;
      resolvedFilter = rest;
      triggerRestrict = ctx.triggeringCardNum ? [ctx.triggeringCardNum] : [];
    }
    // 🆕§5.3 `O-310`（2026-09-12・`WD20-006-E1`「エナゾーンにあるカード２枚を対象とし」）＝`owner:'any'` は**両者のエナ**。
    //   ⚠直接適用（`applyDirectAction` の TRASH/ENERGY_CARD）は両者を探す＝列挙だけ足せば揃う。相手エナの保護もそこで見る。
    let cands = tgt.owner === 'any'
      ? (['self', 'opponent'] as Owner[]).flatMap(o => oppZoneMoveBlocked('energy', o, ctx, 'trash') ? []
        : energyCandidatesForOwner(o, ownerState(o, ctx), resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones))
      : energyCandidatesForOwner(tgt.owner, state, resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones);
    if (triggerRestrict !== null) cands = cands.filter(n => triggerRestrict!.includes(n));
    // 🆕**任意コストの前に宣言した対象だけをトラッシュへ**（§5.3 `O-96` 第9バッチ・2026-09-02）＝
    //   「対戦相手のエナゾーンから〈名詞句〉１枚を**対象とし**、〈任意コスト〉して**もよい**。
    //    **そうした場合、それを**トラッシュに置く」。
    // ⚠候補式は `zoneTargetCandidates` の `ENERGY_CARD` 分岐と同一（宣言側と揃える）。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    const scope: TargetScope = tgt.owner === 'any' ? 'both_energy' : tgt.owner === 'self' ? 'self_energy' : 'opp_energy';
    function applyTrashEnergy(selected: string[], c: ExecCtx): ExecCtx {
      const s = ownerState(tgt.owner, c);
      // PREVENT_ZONE_MOVE_BY_OPP: 相手効果でエナをトラッシュに移動させない（動的計算版 + AUTO設置フラグ）
      if (oppZoneMoveBlocked('energy', tgt.owner, c, 'trash')) {
        return addLog(c, 'エナ保護により効果なし');
      }
      const newS: PlayerState = {
        ...s,
        energy: s.energy.filter(n => !selected.includes(n)),
        trash: [...s.trash, ...selected],
        ...(a.asCost && selected.length > 0 ? {
          last_cost_trashed_cards: [...(s.last_cost_trashed_cards || []), ...selected],
          last_cost_energy_trash_count: (s.last_cost_energy_trash_count || 0) + selected.length,
          // 🆕§5.3 `O-286`（2026-09-08）＝**払った色**を記録する（`COST_ENERGY_TRASHED_COLOR` が読む）。
          //   ⚠**適用の2経路（ここと `applyDirectAction`）の両方に要る**＝片方だけだと
          //     「選ばせたのに色が記録されない」＝条件が常に不成立へ倒れる。
          last_cost_energy_trash_colors: [
            ...(s.last_cost_energy_trash_colors ?? []),
            ...selected.flatMap(n => splitColors(cardOf(c.cardMap, n)?.Color)),
          ],
          last_cost_energy_trash_level_sum:
            (s.last_cost_energy_trash_level_sum || 0) + selected.reduce((sum, n) => {
              const level = parseInt(cardOf(c.cardMap, n)?.Level || '', 10);
              return sum + (Number.isFinite(level) ? level : 0);
            }, 0),
        } : {}),
        // 「このターンに対戦相手の効果によってあなたのエナゾーンからカードがトラッシュに移動していた場合」条件用
        // （ENERGY_TRASHED_BY_OPP・WXDi-P02-005②）。上の手札版と同じ考え方。
        energy_trashed_by_opp_this_turn: tgt.owner === 'opponent' && selected.length > 0
          ? (s.energy_trashed_by_opp_this_turn ?? 0) + selected.length : s.energy_trashed_by_opp_this_turn,
      };
      return addLog(setOwnerState(tgt.owner, newS, c),
        `エナから${selected.map(n => c.cardMap.get(n)?.CardName ?? n).join('・')}をトラッシュへ`);
    }
    // 「そのカード」は既にトリガーで一意に決まっており、対象を取らないため選択UIを出さず直接処理する。
    // 🆕🔴2026-09-19＝保護で移動しなかったら「処理した札なし」（「そうした場合」を成立させない）。
    const processedEnergy = (cs: string[]): string[] =>
      (tgt.owner !== 'any' && oppZoneMoveBlocked('energy', tgt.owner, ctx, 'trash')) ? [] : cs;
    if (triggerRestrict !== null) return done({ ...applyTrashEnergy(cands, ctx), lastProcessedCards: processedEnergy(cands) });
    // 🆕**焼き込み済みの対象も同じ**（§5.3 `O-96` 第9バッチ・実機 `V-130` と同型）＝
    //   支払いより前に確定した1枚なので、支払い後に選び直させない。
    if (a.fixedCardNums?.length) {
      return cands.length > 0
        ? done({ ...applyTrashEnergy(cands, ctx), lastProcessedCards: processedEnergy(cands) })
        : done({ ...ctx, lastProcessedCards: [] });
    }
    if (tgt.count === 'ALL') {
      if (tgt.upToCount) {
        if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
        return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
          { selectionConstraint: tgt.selectionConstraint });
      }
      if (a.optional) {
        const trashAll = { ...a, optional: false } as TrashAction;
        const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
        return needsInteraction(addLog(ctx, 'エナゾーンのカードをすべてトラッシュに置きますか？'), {
          type: 'CHOOSE', count: 1,
          options: [
            { id: 'trash', label: 'すべてトラッシュに置く', action: trashAll, available: true },
            { id: 'skip', label: 'スキップ', action: skip, available: true },
          ],
        });
      }
      return done({ ...applyTrashEnergy(cands, ctx), lastProcessedCards: processedEnergy(cands) });
    }
    const count = resolveCountRef(tgt.count, ctx, tgt.countFromZone);
    // opponentSelects: 「対戦相手は自分のエナから1枚を対象とし、それをトラッシュに置く」→ 対戦相手が選ぶ（WX04-009）
    const oppResponds = !!a.opponentSelects && tgt.owner === 'opponent';
    return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, oppResponds,
      { selectionConstraint: tgt.selectionConstraint });
  }

  if (tgt.type === 'DECK_CARD') {
    // 🆕「対戦相手の効果によって〈デッキ〉のカードは他の領域に移動しない」（意味照合 段2・`WXK10-004-E1`）。
    if (oppZoneMoveBlocked('deck', tgt.owner, ctx, 'trash')) return done(addLog(ctx, 'デッキ保護により効果なし'));
    const count = tgt.count === 'ALL' ? state.deck.length : resolveCountRef(tgt.count, ctx, tgt.countFromZone)
      + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
    const took = state.deck.slice(0, count);
    const newS: PlayerState = {
      ...state,
      deck: state.deck.slice(count),
      trash: [...state.trash, ...took],
      // 🔴**V-83（2026-08-24）＝ここに発生源を書いていなかったのが恒久 no-op の真因**。
      //   `ON_CARD_MILLED_FROM_DECK` の誘発判定そのものは BattleScreen の**盤面差分**（デッキ減＋トラッシュ増）で
      //   行うので `MILL` でも `TRASH{DECK_CARD}` でも発火するが、発生源限定
      //   （`triggerCondition.milledSourceStory`＝「あなたの＜悪魔＞のシグニの効果１つによって」）は
      //   `last_effect_mill_source` を見て **fail-closed**（原因不明なら非発火）で判定する。
      //   ⚠**書き手は `execMill` の1箇所だけ**だったので、＜悪魔＞シグニの自デッキミルの**ほぼ全部**
      //   （`TRASH{DECK_CARD}` 経路・実測35枚以上／`MILL` 経路はわずか2枚）が誘発しなかった。
      //   ⚠**書き込み先はミルされたデッキの持ち主**（`tgt.owner` 側の state）＝読み手が
      //   `milledDeckOwner` で選ぶ state と一致させる（`triggerCollect.ts` の `collectMillTriggers`）。
      last_effect_mill_source: ctx.sourceCardNum,
    };
    return done({ ...addLog(setOwnerState(tgt.owner, newS, ctx), `${tgt.owner === 'opponent' ? '相手の' : '自分の'}デッキトップ${took.length}枚をトラッシュへ`), lastProcessedCards: took });
  }

  return done(ctx);
}

// EQUALIZE_ENERGY:「各プレイヤーは自分のエナが N枚になるようにエナからトラッシュに置く」（4枚以下のプレイヤーは影響なし）。
// 各プレイヤーの超過分をトラッシュへ（どのカードを残すかのプレイヤー選択は近似＝末尾の超過分を落とす）。
function execEqualizeEnergy(a: import('../types/effects').EqualizeEnergyAction, ctx: ExecCtx): ExecResult {
  // 🔴2026-12-23（公式FAQ `WX19-047`＝《烈情の割裂》「自分のエナゾーンを選んで」）＝**残す札は持ち主が選ぶ**・エナを守る効果にも従う。
  //   旧＝先頭から残して後ろを自動でトラッシュへ送り、《ランタン》も無視していた ⇒ 標準の `TRASH{ENERGY_CARD}` に渡す。
  const target = a.targetCount ?? 0;
  const owners: Owner[] = a.owner ? [a.owner] : ['self', 'opponent'];
  return trashExcessEnergy(owners, target, ctx);
}

/** 「エナゾーンのカードがN枚になるように、エナゾーンからカードをトラッシュに置く」＝多い分だけ持ち主が選んで置く。 */
function trashExcessEnergy(owners: Owner[], target: number, ctx: ExecCtx): ExecResult {
  const steps = owners.flatMap(owner => {
    if (oppZoneMoveBlocked('energy', owner, ctx, 'trash')) return [];
    const excess = ownerState(owner, ctx).energy.length - target;
    return excess <= 0 ? [] : [{ type: 'TRASH', target: { type: 'ENERGY_CARD', owner, count: excess }, ...(owner === 'opponent' ? { opponentSelects: true } : {}) } as EffectAction];
  });
  if (steps.length === 0) return done(addLog(ctx, 'トラッシュに置くエナがない'));
  return executeAction({ type: 'SEQUENCE', steps } as SequenceAction, ctx);
}

function execEnergyCharge(a: EnergyChargeAction, ctx: ExecCtx): ExecResult {
  const tgt = a.target;
  const state = ownerState(tgt.owner, ctx);
  let cands: string[];
  let scope: TargetScope;

  // 🆕2026-12-01（WX26 監査・`WX26-P1-062`）＝手札／トラッシュから置く経路も動的フィルタ（`colorMatchesLrig` ほか）を
  //   解決してから候補を取る。生の filter を渡すと `matchesFilter` がキーを黙って無視し、色に関係なく置けていた。
  const ownerStEC = tgt.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherStEC = tgt.owner === 'self' ? ctx.otherState : ctx.ownerState;
  const zoneFilterEC = (tgt.type === 'HAND_CARD' || tgt.type === 'TRASH_CARD') && tgt.filter
    ? resolveDynamicFilter(tgt.filter, ownerStEC, ctx.cardMap, otherStEC, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums)
    : tgt.filter;
  if (tgt.type === 'HAND_CARD') {
    cands = handCandidates(state, zoneFilterEC, ctx.cardMap, ctx.treatAsClassAllZones);
    scope = tgt.owner === 'opponent' ? 'opp_hand' : 'self_hand';
  } else if (tgt.type === 'TRASH_CARD') {
    cands = movableTrashCandidates(tgt.owner, state, zoneFilterEC, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'energy');
    scope = tgt.owner === 'opponent' ? 'opp_trash' : 'self_trash';
  } else {
    cands = fieldCandidates(state, tgt.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    scope = tgt.owner === 'opponent' ? 'opp_field' : 'self_field';
  }

  function applyCharge(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgt.owner, c);
    let newS = { ...s };
    for (const n of selected) {
      if (tgt.type === 'HAND_CARD') {
        newS = { ...newS, hand: newS.hand.filter(x => x !== n), energy: [...newS.energy, n] };
      } else if (tgt.type === 'TRASH_CARD') {
        newS = { ...newS, trash: newS.trash.filter(x => x !== n), energy: [...newS.energy, n] };
      } else {
        const removed = removeFromField(n, newS);
        newS = { ...removed, energy: [...removed.energy, n] };
      }
    }
    const names = selected.map(n => c.cardMap.get(n)?.CardName ?? n).join('・');
    const from = tgt.type === 'HAND_CARD' ? '手札' : tgt.type === 'TRASH_CARD' ? 'トラッシュ' : 'フィールド';
    if (a.asCost && tgt.type === 'HAND_CARD' && selected.length > 0) {
      const level = parseInt(cardOf(c.cardMap, selected.at(-1)!)?.Level || '', 10);
      newS = {
        ...newS,
        last_cost_hand_to_energy_level: Number.isFinite(level) ? level : undefined,
      };
    }
    return addLog({ ...setOwnerState(tgt.owner, newS, c), lastProcessedCards: selected }, `${from}から${names}をエナゾーンへ`);
  }

  // 🆕2026-12-24（`WX24-P2-093-E1`）＝先に宣言した対象は選び直さない。
  if (a.targetsStored || a.fixedCardNums) {
    const fixedEC = a.fixedCardNums ?? ctx.storedTargetCards ?? [];
    cands = cands.filter(n => fixedEC.includes(n));
    return done(cands.length > 0 ? applyCharge(cands, ctx) : { ...ctx, lastProcessedCards: [] });
  }
  const count = tgt.count === 'ALL' ? cands.length : resolveCountRef(tgt.count, ctx, tgt.countFromZone)
    + (tgt.addLastProcessedCount ? (ctx.lastProcessedCards?.length ?? 0) : 0);
  if (tgt.count === 'ALL' && !tgt.upToCount) return done(applyCharge(cands, ctx));
  // selectionConstraint（「それぞれ名前の異なる」等）を pending へ伝搬（5c検証是正・WX20-002）
  // §5.3 `O-365`＝「対戦相手は自分のトラッシュから〜をエナゾーンに置く」は**相手が選ぶ**。
  // ⚠既定は false のまま＝`opponentSelects` を立てた効果だけが相手側の UI へ回る（既存効果は不変）。
  const oppRespondsEC = !!a.opponentSelects && tgt.owner === 'opponent';
  return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, oppRespondsEC, { selectionConstraint: tgt.selectionConstraint });
}

/** 🆕2026-12-01＝デッキからエナへ置いたカードの名前（ログ用・置いていなければ空）。例＝`：《A》・《B》`。 */
function chargedNamesSuffix(took: readonly string[], ctx: ExecCtx): string {
  if (took.length === 0) return '';
  return '：' + took.map(id => `《${(ctx.cardMap.get(id) ?? cardOf(ctx.cardMap, id))?.CardName ?? getCardNum(id)}》`).join('・');
}

function execEnergyChargeFromDeck(a: EnergyChargeFromDeckAction, ctx: ExecCtx): ExecResult {
  // BLOCK_OPP_DECK_TO_ENERGY: 相手CONTがアクティブなら自分のデッキ→エナをブロック
  if (a.owner === 'self' && ctx.deckToEnergyBlocked) {
    return done(addLog(ctx, 'デッキ→エナ移動がブロックされた（CONT効果）'));
  }
  const count = resolveCountRef(a.count, ctx, a.countFromZone);
  const state = ownerState(a.owner, ctx);
  const took = state.deck.slice(0, count);
  const newS: PlayerState = {
    ...state,
    deck: state.deck.slice(count),
    energy: [...state.energy, ...took],
    self_deck_to_energy_this_turn: (state.self_deck_to_energy_this_turn ?? 0) + took.length,
    // 「あなたが【エナチャージ】をしたとき」の数え（1枚以上置いたときだけ＝デッキ0枚なら【エナチャージ】をしていない）
    ...(took.length > 0 ? { ena_charge_actions: (state.ena_charge_actions ?? 0) + 1 } : {}),
  };
  // エナに置いたカードを lastProcessedCards に記録（「この方法で＜X＞のシグニがエナゾーンに置かれた場合」
  // ＝後続 LAST_PROCESSED_MATCHES の参照用。WXEX1-43-BURST）
  // R6-1 I4＝ログは**実際に置いた枚数**（デッキが足りないと要求枚数と食い違っていた）。
  // 🆕2026-12-01（ユーザー要望）＝置いたカードの名前もログに出す（エナゾーンは公開領域）。
  return done({ ...addLog(setOwnerState(a.owner, newS, ctx), `エナチャージ${took.length}${chargedNamesSuffix(took, ctx)}`), lastProcessedCards: took });
}

/**
 * 🆕2026-12-21（RULES `R-93`）＝効果のダメージ／クラッシュを、受ける側の防御・置換に通す。`undefined`＝素通り（そのまま割る）。
 *
 * 🔑「代わりに〜してもよい」と払うカードは**受ける側が選ぶ**＝`CHOOSE`／`SELECT_TARGET` を出して、答えを
 *   `effectDamageDecision` に刻んで同じアクションへ再入する（アタックの `pending_life_crash_replace` と同じ選択肢）。
 */
function defendEffectCrash(a: LifeCrashAction, ctx: ExecCtx): { result: ExecResult } | { through: ExecCtx } {
  const crashes = a.triggerBurst || a.crashNoBurst;
  if (!a.asDamage && !crashes) return { through: ctx };   // 「ライフクロスをトラッシュに置く」はダメージでもクラッシュでもない
  const victimIsOpp = a.owner === 'opponent';
  const victim = ownerState(a.owner, ctx);
  const srcCard = ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum) : undefined;
  const sourceType = effectDamageSourceOf(srcCard);
  if (!a.asDamage && (!victimIsOpp || victim.life_cloth.length === 0)) return { through: ctx };   // 「対戦相手のシグニによって」クラッシュされる場合だけ
  const effectsMap = ctx.effectsMap ?? new Map<string, CardEffect[]>();
  const replaceCtx = { ...effectDamageReplaceContext({ sourceType, cardMap: ctx.cardMap, effectsMap }), ...(a.asDamage ? {} : { notDamage: true }),
    opponentLife: (victimIsOpp ? ctx.ownerState : ctx.otherState).life_cloth.length, crashCount: typeof a.count === 'number' ? a.count : 1 };
  const decision = a.effectDamageDecision;
  const { effectDamageDecision: _done, ...undecided } = a;
  const source = sourceType && {
    type: sourceType,
    ...(sourceType === 'signi' && ctx.sourceCardNum ? {
      power: ctx.effectivePowers?.get(ctx.sourceCardNum) ?? (parseInt(srcCard?.Power ?? '', 10) || undefined),
      level: fieldLevelOf(ctx.sourceCardNum, ctx.ownerState, ctx.otherState, ctx.cardMap) || undefined,
    } : {}),
  };
  // 🆕2026-12-24（RULES `R-143`）＝置き換えられずに通ったときは「次に〜代わりに」もこの1回で終わる。
  const passed = { through: setOwnerState(a.owner, expireMissedNextReplacements(victim, replaceCtx), ctx) };
  if (a.asDamage && victim.life_cloth.length === 0
    && isDamageUnreplaceable(ctx.sourceCardNum, victimIsOpp ? ctx.ownerState : ctx.otherState, victim, effectsMap, ctx.cardMap)) return passed;
  if (!decision) {
    const options = damageDefenseAskOptions(victim, source, replaceCtx);
    if (options.length > 0) {
      const mandatory = options.every(o => o.mandatory);
      return { result: needsInteraction(addLog(ctx, `ダメージ置換の選択${victimIsOpp ? '（対戦相手が選択）' : ''}`), {
        type: 'CHOOSE', count: 1, opponentResponds: victimIsOpp,
        options: [
          ...options.map((o, i) => ({ id: `lcr${i}`, label: o.label, available: true,
            action: { ...undecided, effectDamageDecision: { option: o } } as EffectAction })),
          ...(mandatory ? [] : [{ id: 'none', label: '置換しない', available: true,
            action: { ...undecided, effectDamageDecision: { option: null } } as EffectAction }]),
        ],
      }) };
    }
  }
  // 払うカードを選ぶ余地がある支払い方＝受ける側に選ばせる。
  const picker = decision?.option && decision.option.index >= 0 && !decision.option.paidCards ? lifeCrashPayPicker(victim, decision.option, effectsMap) : null;
  if (picker && !a.effectDamagePayAsked) {
    const scope: TargetScope = picker.zone === 'hand' ? (victimIsOpp ? 'opp_hand' : 'self_hand') : (victimIsOpp ? 'opp_energy' : 'self_energy');
    return { result: selectOrInteract(picker.candidates, picker.count, false, scope,
      { type: 'STUB', id: 'INTERNAL_EFFECT_DAMAGE_PAY', effectDamagePay: { ...a, effectDamagePayAsked: true } } as unknown as EffectAction,
      undefined, ctx, victimIsOpp, { notTargeted: true }) };
  }
  const hit = resolveDamageDefense({ victim, source, ctx: { ...replaceCtx, ...(decision ? { decision } : {}) } });
  if (!hit) return passed;
  let next = addLog(setOwnerState(a.owner, hit.state, ctx), hit.log);
  next = { ...next, lastProcessedCards: [] };
  // 「代わりに対戦相手のライフクロスをクラッシュする」＝置換した側から見た対戦相手。
  const rest = hit.replacedCards && typeof a.count === 'number' ? a.count - hit.replacedCards : 0;
  const steps: EffectAction[] = [
    ...(hit.crashOpponent ? [{ type: 'LIFE_CRASH', owner: victimIsOpp ? 'self' : 'opponent', count: hit.crashOpponent, triggerBurst: true } as EffectAction] : []),
    // 「ライフクロス**１枚**がクラッシュされる場合」＝1枚ぶんだけ置き換わる（残りは割れる）。
    ...(!a.asDamage && rest > 0 ? [{ ...undecided, count: rest, effectDamageDecision: { option: null } } as EffectAction] : []),
  ];
  if (steps.length === 0) return { result: done(next) };
  return { result: executeAction(steps.length === 1 ? steps[0] : { type: 'SEQUENCE', steps }, next) };
}

function execLifeCrash(a: LifeCrashAction, ctx: ExecCtx): ExecResult {
  // 🆕「対戦相手の効果によって〈ライフクロス〉は他の領域に移動しない」（意味照合 段2・`WXK10-004-E1`）。
  // ⚠**ダメージによるクラッシュはここを通らない**（`execLifeCrash` は効果経路だけ・ルール処理は BattleScreen）
  //   ＝原文「対戦相手の**効果によって**」と一致する。
  // ⚠「**クラッシュ以外の**」と書く札（`WXEX2-22-E1`）は【常】版 STUB 経路なので `opp_move_immunity` に
  //   載らない＝ここは素通りする（＝原文どおり）。
  if (a.owner === 'opponent' && !(a.asDamage && ctx.otherState.life_cloth.length === 0) && oppMoveImmunityBlocksCrash(ctx.otherState)) {
    return done({ ...addLog(ctx, 'ライフクロス保護により効果なし'), lastProcessedCards: [] });
  }
  // 🆕**「あなたは対戦相手の効果によってダメージを受けない」**（§5.3 `O-295` 第259バッチ・2026-09-11）。
  // 🔑**ダメージ＝ライフクロスのクラッシュ**なので、**効果によるクラッシュ**を通すこの funnel が判定点。
  //   ルール処理（ルリグ／シグニのアタックによるダメージ）は BattleScreen 側を通るのでここには来ない
  //   ＝原文「対戦相手の**効果によって**」と軸が一致する。
  // 🔴旧実装は `prevent_lrig_damage` を立てて**ルリグアタックのダメージ**を1回だけ止めていた
  //   （軸違いの過剰実行 ＋ 【常】なのに1回で切れる過小実行）。
  // 期間つきの同軸（`PREVENT_DAMAGE{scope:'OPP_EFFECT'}`＝「**このターン**、あなたは対戦相手の
  //   効果によってダメージを受けない」）も同じ funnel で止める。
  // 🔴2026-12-21（RULES `R-71`・公式FAQ `WXK03-011`／`SPK01-13`／`WX25-P1-026`）＝**止めるのは「ダメージを与える」だけ**。
  //   「ライフクロスをクラッシュする」効果はダメージではない＝通る。旧＝クラッシュする効果まで全部止めていた。
  //   `WX19-046-E3`（「ライフクロスは他の領域に移動しない」も書く）だけはクラッシュも止める（`crashOnly`）。
  if (a.owner === 'opponent' && (a.asDamage
    ? oppEffectDamagePrevented({ victim: ctx.otherState, attacker: ctx.ownerState, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap ?? new Map(),
      isVictimTurn: ctx.isOwnerTurn === undefined ? undefined : !ctx.isOwnerTurn })
    : isEffectDamagePreventedByOpp({
      defender: ctx.otherState, attacker: ctx.ownerState, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap ?? new Map(),
      isDefenderTurn: ctx.isOwnerTurn === undefined ? undefined : !ctx.isOwnerTurn, crashOnly: true,
    }))) {
    return done({ ...addLog(ctx, a.asDamage ? '対戦相手の効果によるダメージを受けないため効果なし' : 'ライフクロスは移動しないため効果なし'), lastProcessedCards: [] });
  }
  if (a.optional) {
    // 🆕🔴**§5.3 `O-529`（2026-09-16）＝辞退したら「そうした場合」ごと落とす（`declines`）。**
    //   🔴`INTERNAL_SKIP_OPTIONAL_ACTION` が `lastProcessedCards` を空にしても、この経路は**対話を跨ぐ**ので
    //     `execSequence` の did-it ゲートを通らない（残りのステップは `pending.continuation` へ移っている）。
    //     ⇒ 辞退枝の印は `resumeChoose` が読む `declines` だけ（`O-391`(b) と同じ契約）。
    //   🔴実害＝`WX24-P4-005-E1`「あなたのライフクロス１枚をクラッシュしてもよい。そうした場合、対戦相手の
    //     ライフクロス１枚をクラッシュする」が、**断っても相手のライフを割っていた**（`census:traceinv` I3）。
    return needsInteraction(addLog(ctx, 'ライフクロスをクラッシュしますか？'), {
      type: 'CHOOSE',
      count: 1,
      options: [
        { id: 'crash', label: 'クラッシュする', action: { ...a, optional: false }, available: true },
        { id: 'skip', label: 'クラッシュしない', action: { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' }, available: true, declines: true },
      ],
    });
  }
  // conditional: 前ステップが lastProcessedCards を残した場合のみ実行（「そうした場合」）
  if (a.conditional && (!ctx.lastProcessedCards || ctx.lastProcessedCards.length === 0)) {
    return done(ctx);
  }
  // 🆕**§5.2 round4（2026-09-06・O-A triage）＝「ライフクロスをN枚**まで**クラッシュする」**（`WX07-026-E1`）。
  //   0〜N から枚数を選ぶ。⚠`optional`（0/N の二択）では表せない＝**中間の枚数**が要る。
  //   ⚠再入するアクションでは `upToCount`／`conditional` を落とす（ゲートは通過済み・無限再入を防ぐ）。
  if (a.upToCount) {
    const max = Math.max(0, resolveNum(a.count));
    if (max <= 1) return execLifeCrash({ ...a, upToCount: false, conditional: false }, ctx);
    return needsInteraction(addLog(ctx, `ライフクロスを何枚クラッシュしますか？（0〜${max}枚）`), {
      type: 'CHOOSE',
      count: 1,
      options: [
        ...Array.from({ length: max }, (_, i) => ({
          id: `crash${i + 1}`,
          label: `${i + 1}枚クラッシュする`,
          action: { ...a, count: i + 1, upToCount: false, conditional: false } as EffectAction,
          available: true,
        })),
        // 🆕**§5.3 `O-529`**＝「0枚」＝辞退と同じ（上の `a.optional` 枝と同じ契約）。
        { id: 'skip', label: 'クラッシュしない', action: { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as EffectAction, available: true, declines: true },
      ],
    });
  }
  // 🆕2026-12-14（§5.8 キーフォーマットの残り・`WXK03-001` の公式 FAQ）＝「ルリグによってダメージを受けない」は
  //   **ルリグの能力によるダメージ**も防ぐ（旧＝ルリグのアタックのダメージ＝ガードの応答でしか見ていなかった）。
  //   ダメージを与えたのが受ける側自身のルリグなら、「対戦相手の」と書かない盾だけが防ぐ（`fromOwnLrig`）。
  if (a.asDamage && ctx.sourceCardNum && /ルリグ/.test(cardOf(ctx.cardMap, ctx.sourceCardNum)?.Type ?? '')) {
    const victimIsOpp = a.owner === 'opponent';
    const shieldLD = resolveLrigDamageShield({
      defender: victimIsOpp ? ctx.otherState : ctx.ownerState,
      attacker: victimIsOpp ? ctx.ownerState : ctx.otherState,
      cardMap: ctx.cardMap, effectsMap: ctx.effectsMap ?? new Map(),
      attackingLrigNum: ctx.sourceCardNum, fromOwnLrig: !victimIsOpp,
    });
    if (shieldLD.prevented) {
      const victimLD = ownerState(a.owner, ctx);
      const lostLD = shieldLD.loseEffectId
        ? { ...victimLD, lost_ability_effect_ids_this_turn: [...(victimLD.lost_ability_effect_ids_this_turn ?? []), shieldLD.loseEffectId] }
        : victimLD;
      return done(addLog(setOwnerState(a.owner, lostLD, ctx), 'ルリグによってダメージを受けないため効果なし'));
    }
  }
  // 🆕2026-12-21（RULES `R-93`）＝**バリア・「次にダメージを受ける場合、代わりに〜」・「ダメージを受けない」は効果のダメージにも効く**。
  //   クラッシュする効果（ダメージではない）には「クラッシュされる場合、代わりに」（`onCrash`）だけが乗る。
  const defended = defendEffectCrash(a, ctx);
  if ('result' in defended) return defended.result;
  ctx = defended.through;
  const state = ownerState(a.owner, ctx);
  // 🆕§5.3 `O-552`（2026-12-01）＝「〈プレイヤー〉にダメージを与える」でライフクロスが0枚なら**敗北**（RULES.md `R-05`）。
  //   旧＝クラッシュするものが無いので何も起きず、**効果のダメージでは勝てなかった**。
  //   ⚠ダメージ無効は上のゲートで既に止まっている（ここへ来た＝ダメージは通った）。「敗北しない」は1回で消費。
  if (a.asDamage && state.life_cloth.length === 0) {
    const who = a.owner === 'opponent' ? '対戦相手' : 'あなた';
    const srcType = ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum)?.Type ?? '' : '';
    const srcSigniLevel = srcType === 'シグニ' || srcType === 'レゾナ' ? fieldLevelOf(ctx.sourceCardNum!, ctx.ownerState, ctx.otherState, ctx.cardMap) || undefined : undefined;
    if (isDefeatPrevented(state, /ルリグ/.test(srcType) ? 'lrig' : 'effect', a.owner === 'opponent' ? srcSigniLevel : undefined)) {
      return done(addLog(ctx, `${who}にダメージ：ライフなし → 敗北無効`));
    }
    return done(addLog(setOwnerState(a.owner, { ...state, defeated: true }, ctx), `${who}にダメージ：ライフなし → ${who}の敗北`));
  }
  // §5.3 O-66: クラッシュ防止／回数制限のゲート（**効果によるクラッシュ**＝cause:'effect'）。
  // 🔴「ダメージ以外によってはクラッシュされない」（`WX19-046-E2`／`WD13-010-E1`①）が効くのは**この経路だけ**
  //   ＝アタックのダメージは通す。3つある実行地点のうちここを通し忘れると守り札が丸ごと効かない。
  // ⚠**全か無かにしない**＝上限型は枚数を切り詰める（`WX20-032` の原文注記）。
  const victimIsSelf = a.owner !== 'opponent';
  const wanted = resolveNum(a.count);
  const count = allowedLifeCrashCount(
    state,
    victimIsSelf ? ctx.otherState : ctx.ownerState,
    (victimIsSelf ? ctx.lifeCrashPreventionsSelf : ctx.lifeCrashPreventionsOpponent) ?? [],
    // 🔴2026-12-21＝「ダメージを与える」は**ダメージ**＝「ダメージ以外によってはクラッシュされない」では止まらない。
    a.asDamage ? 'damage' : 'effect',
    wanted,
    ctx.currentPhase,
  );
  if (count <= 0) {
    // 🆕2026-12-21（PLAN `O-598`）＝**ダメージは受けている**（ダメージ → クラッシュの順）＝「ダメージを受けたとき」は誘発する。
    //   読み手は効果解決の中央 diff（`collectBoardDiffTriggers`）。クラッシュする効果（ダメージではない）では立てない。
    if (a.asDamage) {
      return done(addLog(setOwnerState(a.owner, { ...state, damaged_no_crash: ctx.sourceCardNum ?? '' }, ctx), `ライフクロスはクラッシュされない（クラッシュ防止）`));
    }
    // 🔴2026-12-23＝「そうした場合」は成立しない（旧＝前の記録が残り、`WX12-004` などがクラッシュしなくても続きを処理した）。
    return done({ ...addLog(ctx, `ライフクロスはクラッシュされない（クラッシュ防止）`), lastProcessedCards: [] });
  }
  const crashed: string[] = [];
  const life = [...state.life_cloth];
  for (let i = 0; i < count && life.length > 0; i++) {
    crashed.push(life.pop()!);
  }
  let newS: PlayerState;
  // LIFE_CRASHED_THIS_TURN 用カウンタ（実際にクラッシュした枚数を加算）
  const crashedCountAcc = (state.life_crashed_this_turn ?? 0) + crashed.length;
  // 🆕**§5.3 `O-275`（2026-09-08）＝「対戦相手の効果によって」クラッシュされた枚数**を別に数える。
  //   🔑`a.owner === 'opponent'`＝**効果元の対戦相手のライフを削る**＝被害側から見れば「相手の効果」。
  //   ⚠`a.owner === 'self'`（自分の効果で自分のライフを削る）はここに入れない＝
  //     入れると原文「対戦相手の効果によって」が**自分の効果でも成立**する（この軸を足した理由そのもの）。
  const oppEffectCrashAcc = a.owner === 'opponent'
    ? (state.life_crashed_by_opp_effect_this_turn ?? 0) + crashed.length
    : state.life_crashed_by_opp_effect_this_turn;
  if (a.triggerBurst) {
    // バースト発動あり: 先頭1枚をチェックゾーンへ、残りはpending
    // 🔴2026-10-20＝**チェックゾーンが埋まっていたら上書きしない**（全部を pending へ回す＝前のカードの処理が終わってから順に置く）。
    //   旧＝バースト確認待ちのカードを上書きし、**そのカードがゲームから消えた**（自己対戦で発見・`WX25-CP1-012-E1` のクラッシュ）。
    const checkBusy = !!state.field.check;
    const checkCard = checkBusy ? null : (crashed[0] ?? null);
    const pending = checkBusy ? crashed : crashed.slice(1);
    newS = {
      ...state,
      life_cloth: life,
      life_crashed_this_turn: crashedCountAcc,
      life_crashed_by_opp_effect_this_turn: oppEffectCrashAcc,
      // 🆕2026-12-05＝`selfRefillInstead`＝この方法でクラッシュした枚数だけ置き換えを積む（型のコメント）。
      ...(a.selfRefillInstead && crashed.length > 0
        ? { self_crash_to_trash_and_refill: (state.self_crash_to_trash_and_refill ?? 0) + crashed.length } : {}),
      // 🆕**§5.3 `O-239`**＝チェックゾーンへ置かれた順を記録する（枚数だけでは1枚目/2枚目を区別できない）。
      checked_life_order_this_turn: [...(state.checked_life_order_this_turn ?? []), ...crashed],
      field: { ...state.field, check: checkBusy ? state.field.check : checkCard },
      pending_crashed_cards: pending.length > 0 ? [...(state.pending_crashed_cards ?? []), ...pending] : state.pending_crashed_cards,
      crash_source_card_num: checkCard ? ctx.sourceCardNum : state.crash_source_card_num,
      ...(a.burstStopCost?.length && crashed.length > 0 ? { burst_stop_offers: [...(state.burst_stop_offers ?? []),
        ...crashed.map(cardNum => ({ cardNum, costColors: a.burstStopCost!, ...(ctx.sourceCardNum ? { sourceCardNum: ctx.sourceCardNum } : {}) }))] } : {}),
      pending_crash_source_card_nums: pending.length > 0
        ? [...(state.pending_crash_source_card_nums ?? []), ...pending.map(() => ctx.sourceCardNum ?? null)]
        : state.pending_crash_source_card_nums,
      // §5.3 O-120: 効果によるクラッシュに原因キーワードは無い。**発生源と同じ地点で必ず消す**
      //   （消さないと前のランサークラッシュの原因が残り、別のクラッシュで誤発火する）。
      crash_cause: checkCard ? undefined : state.crash_cause,
      // 🆕2026-12-21＝効果のダメージも「ダメージを受けた」（`WX18-002`・`WX26-P2-031`）。クラッシュする効果では立てない。
      ...(a.asDamage && checkCard ? { damaged_just: true } : {}),
      pending_crash_causes: pending.length > 0
        ? [...(state.pending_crash_causes ?? []), ...pending.map(() => null)]
        : state.pending_crash_causes,
    };
  } else {
    // バースト発動なし: 「ライフクロスをトラッシュに置く」はトラッシュへ。
    //   🆕`crashNoBurst`＝「クラッシュする（ライフバーストは発動しない）」はクラッシュなので**エナゾーンへ**（RULES `R-09`）。
    newS = a.crashNoBurst ? {
      ...state,
      life_cloth: life,
      life_crashed_this_turn: crashedCountAcc,
      life_crashed_by_opp_effect_this_turn: oppEffectCrashAcc,
      energy: [...state.energy, ...crashed],
    } : {
      // 🆕2026-12-05（レガシーのスペル確認・`WX01-030` のバースト）＝**トラッシュに置くのはクラッシュではない**＝
      //   「クラッシュされた枚数」（`life_crashed_this_turn`／`〜_by_opp_effect_〜`）を数えない。
      //   🔴旧＝原文「ライフクロス１枚をトラッシュに置く」の12ノード（実測・原文が「クラッシュ」のものは0）が
      //   クラッシュとして数えられ、「このターンにライフクロスがクラッシュされていた場合」などが誤って成立した。
      ...state,
      life_cloth: life,
      trash: [...state.trash, ...crashed],
    };
  }
  newS = bumpLifeMovedByOppEffect(a.owner, newS, crashed.length);
  let afterCtx = setOwnerState(a.owner, newS, ctx);
  // ON_SIGNI_CRASHED_LIFE_TOTAL 用の主体別カウンタ＝「このシグニが1ターンに合計N枚クラッシュしたか」。
  // 対戦相手のライフを削った場合だけ、効果元シグニ（場のスタック頂点にいるときのみ）に加算する
  // （自分のライフを自分で削る効果は「クラッシュした」主体としては数えない）。
  // ⚠アタックによるクラッシュは BattleScreen の攻撃解決側で同じキーへ加算する（経路が別なので両方に要る）。
  const trashedNotCrashed = !a.triggerBurst && !a.crashNoBurst;
  if (a.owner === 'opponent' && crashed.length > 0 && ctx.sourceCardNum && !trashedNotCrashed
      && fieldSigniStacks(afterCtx.ownerState).some(st => st?.at(-1) === ctx.sourceCardNum)) {
    const prevMap = afterCtx.ownerState.life_crashed_by_signi_this_turn ?? {};
    afterCtx = {
      ...afterCtx,
      ownerState: {
        ...afterCtx.ownerState,
        life_crashed_by_signi_this_turn: {
          ...prevMap,
          [ctx.sourceCardNum]: (prevMap[ctx.sourceCardNum] ?? 0) + crashed.length,
        },
      },
    };
  }
  // crashed を lastProcessedCards に残す（後続の conditional LIFE_CRASH「そうした場合」用）
  return done({ ...addLog(afterCtx, trashedNotCrashed ? `ライフクロス${crashed.length}枚をトラッシュへ` : `ライフクロスを${crashed.length}枚クラッシュ`), lastProcessedCards: crashed });
}

// INSTALL_DELAYED_TRIGGER（B3）: 「このターン、…したとき、…」の遅延トリガーを効果オーナーに設置する。
// conditional:true のときは直前ステップ（任意コスト等）が成功＝lastProcessedCards が残る場合のみ設置（「そうした場合」）。
function execInstallDelayedTrigger(
  a: import('../types/effects').InstallDelayedTriggerAction,
  ctx: ExecCtx,
): ExecResult {
  if (a.conditional && (!ctx.lastProcessedCards || ctx.lastProcessedCards.length === 0)) {
    return done(addLog(ctx, '条件未達成 → 遅延トリガー設置スキップ'));
  }
  const state = ctx.ownerState;
  // 🔴**「それ」＝設置時に選んだ対象は、設置時に焼き込む**（2026-08-31）。
  //   `storedTargetCards` は**設置と発火で ExecCtx が別物**なので、`targetsStored` のまま設置すると
  //   発火時に候補が空になって**黙って空振り**する（「このターン終了時、それをバニッシュする」＝
  //   `WXDi-CP02-043-E2`／`WXDi-P12-006-E1`②／`WXDi-P16-069-E2`）。
  //   任意コストの pay/skip 分岐で使っている `freezeStoredTargets` と同じ焼き込みをここでも通す。
  // 🆕§5.3 `O-211`（2026-09-02）＝**トリガー側**の「それ」も設置時に焼き込む。
  //   `freezeStoredTargets` は effect（本文）だけを固定するので、
  //   「次に**それが**アタックしたとき」の発火源は別途ここで確定させる必要がある。
  //   ⚠焼き込めなかった（対象が空）ときは `attackerFixedCardNums: []` になり**誰でも発火しない**＝
  //   fail-closed（過剰実行を作らない側へ倒す）。
  const fixedAttackers = a.trigger?.attackerFixedFromStored
    ? (ctx.storedTargetCards ?? ctx.lastProcessedCards ?? [])
    : undefined;
  // 宣言値などの動的フィルタは設置時の state にしか残らないことがある。
  // 遅延発火側は `matchesFilter` だけを使うため、ここで具体値へ焼き込む。
  const frozenAttackerFilter = a.trigger?.attackerFilter
    ? resolveDynamicFilter(a.trigger.attackerFilter, ctx.ownerState, ctx.cardMap, ctx.otherState,
        ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum,
        ctx.ownerState, ctx.fieldSigniExtraColors, ctx.allColorSigniNums)
    : undefined;
  const installed = {
    ...a,
    trigger: {
      ...a.trigger,
      ...(frozenAttackerFilter ? { attackerFilter: frozenAttackerFilter } : {}),
      ...(fixedAttackers
        ? { attackerFixedFromStored: undefined, attackerFixedCardNums: fixedAttackers }
        : {}),
    },
    effect: freezeStoredTargets(a.effect, ctx),
    sourceCardNum: ctx.sourceCardNum,
    ...(ctx.sourceEffectId ? { sourceEffectId: ctx.sourceEffectId } : {}),
  };
  const newS: PlayerState = { ...state, delayed_triggers: [...(state.delayed_triggers ?? []), installed] };
  const label = a.duration === 'THIS_ATTACK_PHASE' ? 'このアタックフェイズ' : 'このターン';
  return done(addLog(setOwnerState('self', newS, ctx), `${label}の遅延トリガーを設置`));
}

function execShuffleDeck(a: ShuffleDeckAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  // deck_shuffled_count をインクリメント（ON_DECK_SHUFFLED 検出用・PR-470A）。
  const newS: PlayerState = { ...state, deck: shuffle([...state.deck]), deck_shuffled_count: (state.deck_shuffled_count ?? 0) + 1 };
  return done(addLog(setOwnerState(a.owner, newS, ctx), 'デッキをシャッフル'));
}

/** 動的 filter の参照先が読めないときに「どのカードにも当たらない」へ倒すための sentinel。 */
const DYNAMIC_FILTER_REFERENCE_UNAVAILABLE = '__dynamic_filter_reference_unavailable__';

// levelLteDiscardSigni:「この方法で捨てたシグニのレベル以下」を caster（効果実行者）の
// last_discarded_signi_level で level.max に解決。対象オーナーに依らず常にキャスター側の値を読むため、
// resolveDynamicFilter とは別に ctx.ownerState を明示で渡すこの関数で前処理する。
function resolveDiscardLevelFilter(
  filter: import('../types/effects').TargetFilter | undefined,
  casterState: import('../types').PlayerState,
): import('../types/effects').TargetFilter | undefined {
  if (!filter) return filter;
  if (!filter.levelLteDiscardSigni && !filter.levelLtDiscardSigni
      && filter.levelEqDiscardSigniOffset === undefined && !filter.classMatchesDiscardSigni) return filter;
  const { levelLteDiscardSigni: _x, levelLtDiscardSigni: _y, levelEqDiscardSigniOffset: offset,
    classMatchesDiscardSigni: _z, ...rest } = filter;
  let out: import('../types/effects').TargetFilter = { ...rest };
  const lvl = casterState.last_discarded_signi_level;
  const lvlOk = lvl != null && !isNaN(lvl);
  // レベル関係: ≤（Lte）/ <（Lt）/ ＝捨てレベル+offset（Eq）
  if (filter.levelLteDiscardSigni && lvlOk) out = { ...out, level: { ...(typeof out.level === 'object' ? out.level : {}), max: lvl } };
  if (filter.levelLtDiscardSigni && lvlOk) out = { ...out, level: { ...(typeof out.level === 'object' ? out.level : {}), max: lvl - 1 } };
  if (offset !== undefined && lvlOk) out = { ...out, level: lvl + offset };
  // クラス関係: 捨てたシグニと共通するクラス（`signiClassesOf` を OR 展開して story へ）
  let classOk = true;
  if (filter.classMatchesDiscardSigni) {
    const cc = casterState.last_discarded_signi_class ?? '';
    const tokens = signiClassesOf(cc);
    if (tokens.length > 0) out = { ...out, story: tokens.length === 1 ? tokens[0] : tokens };
    else classOk = false;
  }
  // 🆕🔴**§5.3 `O-328`（2026-09-11）＝参照不能を fail-open から fail-closed へ反転した。**
  //   旧実装は「捨て札の記録が読めないなら絞り込まない」＝**クラス／レベル制限が黙って消える**
  //   （原文より広い＝過剰実行。JSON も逆翻訳も正しく見えるので計器に一切映らない）。
  //   🔑**倒せるようになった理由＝記録側の穴を先に塞いだから。**
  //   `handDiscardSigni` を支払う経路は engine には無く `src/screens/` の3地点だけで、
  //   そのうち【出】（`BattleScreen.executeSigniOnPlayCost`）だけが `last_discarded_signi_class` を
  //   書いていなかった＝この9効果のうち class 参照5件は**全部【出】**なので丸ごと素通りしていた。
  //   ⇒ 記録を足した上でここを倒す。**順序を逆にすると5効果が no-op へ裏返る**（§5-2″）。
  if (!classOk
      || ((filter.levelLteDiscardSigni || filter.levelLtDiscardSigni || offset !== undefined) && !lvlOk)) {
    return { ...out, cardNum: DYNAMIC_FILTER_REFERENCE_UNAVAILABLE };
  }
  return out;
}

/**
 * CardClass（「精生：龍獣/精武：アーム」形）から**クラス名トークン**を取り出す。
 * `classMatchesDiscardSigni` が `resolveDiscardLevelFilter` の中で書いていた式を、
 * 兄弟2つ（`classMatchesCostTrashed` / `classMatchesLastProcessed`）と共有するために切り出した（§5.3 `O-325`）。
 * ⚠共有を見る式は `signiClassesOf` の1本（「上位：下位」で1つ・公式FAQ `WXDi-D01-004`）。
 */
function cardClassTokens(cc: string | undefined): string[] {
  return signiClassesOf(cc);
}

/**
 * 「〈参照カード〉と**共通するクラスを持つ**」を `story`（配列＝OR）へ潰す共有述語（§5.3 `O-325`・2026-09-11）。
 * 🔴**参照が1枚も無い／クラスが読めないときは空ヒットへ倒す（fail-closed）**＝潰さずに残すと
 *   `matchesFilter` が未知キーとして黙って素通りし**絞り込みが消える**（原文より広い＝過剰実行）。
 */
function resolveClassMatchesRefs(
  filter: import('../types/effects').TargetFilter,
  refNums: readonly string[] | undefined,
  cardMap: Map<string, import('../types').CardData>,
): import('../types/effects').TargetFilter {
  const tokens = new Set<string>();
  for (const cn of refNums ?? []) {
    for (const t of cardClassTokens(cardOf(cardMap, cn)?.CardClass)) tokens.add(t);
  }
  return tokens.size > 0
    ? { ...filter, story: tokens.size === 1 ? [...tokens][0] : [...tokens] }
    : { ...filter, cardNum: DYNAMIC_FILTER_REFERENCE_UNAVAILABLE };
}

/**
 * 「あなたの場にあるいずれかのシグニと**共通するクラスを持つ**」（`TargetFilter.classMatchesAnyFieldSigni`）を
 * `cardClass`（配列＝OR）へ潰す共有述語。§5.3 `O-325`（2026-09-11）で `resolveDynamicFilter` から切り出した。
 * 🔴**`allyState` は「クラスの出どころ＝効果の持ち主」**であって「対象の持ち主」ではない。
 *   `resolveDynamicFilter` の `ownerSt` は**呼び出し元によって対象側が入る**ことがあるので、
 *   そういう呼び出し元（`TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST`）は**この関数を先に自分で呼んで**潰す。
 * 🔴**場に自シグニが1体も居ない／クラスが読めないときは空ヒットへ倒す**（fail-closed）＝
 *   潰さずに残すと `matchesFilter` が未知キーとして黙って素通りし**無条件成立**になる。
 */
function resolveClassMatchesAnyFieldSigni(
  filter: import('../types/effects').TargetFilter,
  allyState: import('../types').PlayerState | undefined,
  cardMap: Map<string, import('../types').CardData>,
): import('../types/effects').TargetFilter {
  if (!filter.classMatchesAnyFieldSigni) return filter;
  const { classMatchesAnyFieldSigni: _cmafs, ...rest } = filter;
  const allyClasses = new Set<string>();
  for (const stack of (allyState?.field.signi ?? [])) {
    const top = stack?.at(-1);
    if (!top) continue;
    // 🔴2026-12-21＝旧は「：」でも分けており、上位の分類（＜奏械＞）だけが同じ相手まで対象にできた。
    for (const c of signiClassesOf(cardOf(cardMap, top)?.CardClass)) allyClasses.add(c);
  }
  return allyClasses.size > 0
    ? { ...rest, cardClass: [...allyClasses] }
    : { ...rest, cardNum: DYNAMIC_FILTER_REFERENCE_UNAVAILABLE };
}

function resolveDynamicFilter(
  filter: import('../types/effects').TargetFilter | undefined,
  ownerSt: import('../types').PlayerState,
  cardMap: Map<string, import('../types').CardData>,
  otherSt?: import('../types').PlayerState,
  lastProcessedCards?: string[],
  effectivePowers?: Map<string, number>,
  sourceCardNum?: string,
  triggeringCardNum?: string,
  declaredRefSt?: import('../types').PlayerState,
  fieldSigniExtraColors?: Map<string, string[]>,
  // 🆕§5.3 `O-183`（2026-09-01）＝「すべての色を得る」（`STUB{ALL_COLOR}`）を受けたカードの集合。
  //   `fieldCandidates` には以前から渡っていたが**候補側だけ**で、`colorMatchesSourceCard` /
  //   `colorNotMatchesSource` の**基準側（効果元）**は印字色しか見ていなかった。
  allColorSigniNums?: Set<string>,
): import('../types/effects').TargetFilter | undefined {
  if (!filter) return filter;
  let result = filter;
  // anyOf の下位フィルタも個別に解決する（下位が動的語彙を持つ場合に取り残さない）
  if (result.anyOf) {
    result = {
      ...result,
      anyOf: result.anyOf.map(sub =>
        resolveDynamicFilter(sub, ownerSt, cardMap, otherSt, lastProcessedCards, effectivePowers, sourceCardNum, triggeringCardNum, declaredRefSt, fieldSigniExtraColors, allColorSigniNums) ?? sub),
    };
  }
  // 公開・探索対象の owner と宣言者は一致しないことがある（O-57 B群＝相手デッキを、効果所有者が宣言した
  // カード名で照合）。省略時は従来どおり候補 owner の state を参照する。
  const declarationState = declaredRefSt ?? ownerSt;
  const noMatch = (rest: import('../types/effects').TargetFilter): import('../types/effects').TargetFilter =>
    ({ ...rest, cardNum: DYNAMIC_FILTER_REFERENCE_UNAVAILABLE });
  if (result.levelEqDeclaredNumber) {
    const { levelEqDeclaredNumber: _dn, ...rest } = result;
    // declared_number（ガード制限を伴わない汎用宣言）を優先し、旧来の DECLARE_NUMBER 保存先へフォールバック。
    const value = declarationState.declared_number ?? declarationState.declared_guard_restrict_level;
    result = value == null || !Number.isFinite(value) ? noMatch(rest) : { ...rest, level: value };
  }
  if (result.levelMatchesUnderSourceSigni) {
    const { levelMatchesUnderSourceSigni: _under, ...rest } = result;
    const host = sourceCardNum
      ? fieldSigniStacks(ownerSt).find(stack => stack?.includes(sourceCardNum))
      : undefined;
    const levels = [...new Set((host?.slice(0, -1) ?? [])
      .map(cn => cardOf(cardMap, cn))
      .filter(card => isSigniCard(card))
      .map(card => parseInt(card?.Level ?? '', 10))
      .filter(Number.isFinite))];
    result = levels.length > 0
      ? { ...rest, anyOf: levels.map(level => ({ level })) }
      : noMatch(rest);
  }
  // 宣言参照 filter（タスク12(xlvi)(c)）。⚠未宣言なら noMatch＝「宣言していないのにどのカードでも拾える」
  // 過剰実行を避ける（従来この2語彙が無く、宣言参照の pick は filter ごと落ちて全公開札が候補になっていた）。
  if (result.nameEqDeclaredName) {
    const { nameEqDeclaredName: _nd, ...rest } = result;
    const name = declarationState.declared_card_name;
    // cardName は部分一致なのでカード名の完全一致には cardNames（配列＝完全一致）を使う。
    result = name ? { ...rest, cardNames: [name] } : noMatch(rest);
  }
  if (result.nameMatchesAnyFieldSigni) {
    const { nameMatchesAnyFieldSigni: _nf, ...rest } = result;
    const names = [...new Set(ownerSt.field.signi
      .map(stack => stack?.at(-1))
      .filter((n): n is string => !!n)
      .map(n => cardOf(cardMap, n)?.CardName)
      .filter((name): name is string => !!name))];
    result = names.length > 0 ? { ...rest, cardNames: names } : noMatch(rest);
  }
  if (result.classEqDeclaredClass) {
    const { classEqDeclaredClass: _cd, ...rest } = result;
    const cls = declarationState.declared_class;
    result = cls ? { ...rest, story: cls } : noMatch(rest);
  }
  // 🆕「それの**クロス条件に含まれる**シグニ」（`WX13-012-E1` / `PR-387-E1`）。
  //   クロス条件文（`《クロスアイコン》《名前》の右　かつ　《名前》の左`）に出るカード名を全部集める。
  //   ⚠基準カードが取れない／クロスシグニでないときは**空ヒット**（デッキの任意のシグニを持ってこられないように）。
  if (result.nameInCrossConditionOfLastProcessed) {
    const { nameInCrossConditionOfLastProcessed: _cx, ...rest } = result;
    const baseNumCX = lastProcessedCards?.[lastProcessedCards.length - 1];
    const crossTxt = baseNumCX ? getCrossConditionText(cardOf(cardMap, baseNumCX)) : null;
    const namesCX = crossTxt
      ? [...new Set([...crossTxt.matchAll(/《([^》]+)》/g)].map(m => m[1].trim()).filter(Boolean))]
      : [];
    result = namesCX.length > 0 ? { ...rest, cardNames: namesCX } : noMatch(rest);
  }
  // 🆕「限定条件にあなたのセンタールリグの**ルリグタイプ**を持つカード」（`SP15-001-E1`）。
  //   ルリグタイプは CSV の `CardClass` 列（ルリグ側＝「ユヅキ」）で、限定条件は `Restriction` 列（「ユヅキ限定」）。
  //   ⚠センタールリグが居ない／ルリグタイプが読めないときは**空ヒット**（fail-closed）＝
  //     落とすと「限定条件を持つ任意のカード」が拾える過剰実行になる。
  if (result.restrictionMatchesCenterLrig) {
    const { restrictionMatchesCenterLrig: _rc, ...rest } = result;
    const centerNum = ownerSt.field.lrig.at(-1);
    const lrigType = centerNum ? (cardOf(cardMap, centerNum)?.CardClass ?? '') : '';
    const cleaned = lrigType.replace(/[＜＞]/g, '').trim();
    result = cleaned && cleaned !== '-' ? { ...rest, restrictionContains: cleaned } : noMatch(rest);
  }
  if (result.colorEqDeclaredColorIndex != null) {
    const { colorEqDeclaredColorIndex: index, ...rest } = result;
    const color = declarationState.declared_colors?.[index];
    result = color ? { ...rest, color } : noMatch(rest);
  }
  // 🆕§5.3 `O-261`（2026-09-06）＝**宣言された色を持たない**（`declared_color` の否定）。
  // 🔴**未宣言なら空ヒットへ倒す**＝`colorExclude` を付けずに素通りさせると `count:'ALL'` と組んだとき
  //   **相手のエナを全部飛ばす過剰実行**になる（この2効果が `count:1` で据え置かれていた理由そのもの）。
  if (result.colorNotDeclaredColor) {
    const { colorNotDeclaredColor: _cnd, ...rest } = result;
    // 🔴2026-12-14＝「対戦相手は色１つを宣言する」の宣言は効果元ごと（`opp_declared_color_by_source`・宣言させた側の state）。
    const bySrc = sourceCardNum
      ? (ownerSt.opp_declared_color_by_source?.[sourceCardNum] ?? otherSt?.opp_declared_color_by_source?.[sourceCardNum])
      : undefined;
    const declared = bySrc ?? declarationState.declared_color;
    result = declared ? { ...rest, colorExclude: declared } : noMatch(rest);
  }
  if (result.colorMatchesLrigIndex != null) {
    const { colorMatchesLrigIndex: index, ...rest } = result;
    const lrigNums = [
      ownerSt.field.lrig.at(-1),
      ownerSt.field.assist_lrig_l?.at(-1),
      ownerSt.field.assist_lrig_r?.at(-1),
    ];
    const lrig = lrigNums[index];
    const colors = lrig
      ? (cardOf(cardMap, lrig)?.Color ?? '').split(/[/／、]/).map(s => s.trim()).filter(Boolean)
      : [];
    result = colors.length > 0 ? { ...rest, color: colors.length === 1 ? colors[0] : colors } : noMatch(rest);
  }
  // コスト記録参照。従来 execBanish だけにあった前処理を共通解決器へ集約し、
  // BOUNCE/SEARCH/TRASH 等でも同じ語彙を使えるようにする。
  if (result.levelEqDiscardLevelSum || result.levelEqualsVar) {
    const { levelEqDiscardLevelSum: _ds, levelEqualsVar: variable, levelEqualsVarOffset: varOffset, ...rest } = result;
    const value = _ds
      ? ownerSt.last_activated_discard_level_sum
      : variable === 'charm_trash_count'
        ? ownerSt.last_charm_trash_count
        : variable === 'field_trash_level'
          ? ownerSt.last_field_trash_level
          : variable === 'cost_hand_to_energy_level'
            ? ownerSt.last_cost_hand_to_energy_level
            : ownerSt.last_cost_energy_trash_level_sum;
    // 🆕§5.3 `O-312`（2026-09-12）＝`levelEqualsVarOffset`（「そのシグニより**レベルが１つ低い**」
    //   `WXEX2-54-E2`）。⚠足した結果が 1〜5 の外なら空ヒット（レベル0・6のシグニは存在しない）。
    const shifted = value == null || !Number.isFinite(value) ? null : value + (varOffset ?? 0);
    result = shifted == null || shifted < 1 || shifted > 5
      ? noMatch(rest)
      : { ...rest, level: shifted };
  }
  // 🆕§5.3 `O-372`＝「この方法で公開されたシグニ2枚のレベルの差以下」（`WXEX2-80-E1`）。
  //   ⚠原文は「シグニ2枚」＝公開されたのが2枚ともシグニでなければ差が定義されない＝空ヒット（fail-closed）。
  if (result.levelLteLastProcessedSigniLevelDiff) {
    const { levelLteLastProcessedSigniLevelDiff: _diff, ...rest } = result;
    const signiLevels = (lastProcessedCards ?? [])
      .map(n => cardOf(cardMap, n))
      .filter(c => matchesFilter(c, { cardType: 'シグニ' }))
      .map(c => parseInt(c?.Level ?? '', 10));
    result = signiLevels.length === 2 && signiLevels.every(Number.isFinite)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: Math.abs(signiLevels[0] - signiLevels[1]) } }
      : noMatch(rest);
  }
  if (result.levelEqLastProcessed || result.nameEqLastProcessed
      || result.levelEqLastProcessedCount || result.levelLteLastProcessedCount || result.levelEqLastProcessedLevelSum) {
    const {
      levelEqLastProcessed: levelEq, nameEqLastProcessed: nameEq,
      levelEqLastProcessedCount: countFilter,
      levelLteLastProcessedCount: lteCountFilter,
      levelEqLastProcessedLevelSum: levelSum, ...rest
    } = result;
    const processed = lastProcessedCards ?? [];
    if (levelEq || nameEq) {
      const ref = processed[0] ? cardOf(cardMap, processed[0]) : undefined;
      // 🆕2026-12-12＝場を離れたシグニは「離れる直前の」レベル（`left_field_attrs`・`WXK03-006`）。場にいれば実効レベル。
      const level = !processed[0] ? NaN
        : (leftFieldAttr(processed[0], ownerSt, otherSt)?.level ?? fieldLevelOf(processed[0], ownerSt, otherSt, cardMap));
      // `cardName` は既存語彙上「名前を含む」（matchesFilter が includes）なので、
      // 「同じカード名」をそこへ落とすと短い名前を含む別カードまで通る。完全一致の cardNames を使う。
      result = nameEq
        ? (ref?.CardName ? { ...rest, cardNames: [ref.CardName] } : noMatch(rest))
        : (!isNaN(level) ? { ...rest, level } : noMatch(rest));
    } else if (countFilter || lteCountFilter) {
      const selectedFilter = countFilter || lteCountFilter;
      const count = selectedFilter === true
        ? processed.length
        : processed.filter(n => matchesFilter(cardOf(cardMap, n), selectedFilter)).length;
      result = lteCountFilter
        ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: count } }
        : processed.length > 0 ? { ...rest, level: count } : noMatch(rest);
    } else if (levelSum) {
      const levels = processed.map(n => leftFieldAttr(n, ownerSt, otherSt)?.level ?? fieldLevelOf(n, ownerSt, otherSt, cardMap));
      result = levels.length > 0 && levels.every(Number.isFinite)
        ? { ...rest, level: levels.reduce((a, b) => a + b, 0) }
        : noMatch(rest);
    }
  }
  if (result.levelEqLrig || result.levelLteLrig) {
    const { levelEqLrig, levelLteLrig, levelEqLrigOffset: lrigOffset, ...rest } = result;
    const side = levelEqLrig ?? levelLteLrig!;
    const state = side === 'self' ? ownerSt : otherSt;
    const lrig = state?.field.lrig.at(-1);
    const level = lrig ? parseInt(cardOf(cardMap, lrig)?.Level ?? '', 10) : NaN;
    // 🆕§5.3 `O-312`（2026-09-12）＝`levelEqLrigOffset`（「センタールリグより**レベルが１つ高い／低い**」
    //   `WXK02-027-E1`）。⚠オフセットは一致側（`levelEqLrig`）だけに掛ける＝`levelLteLrig` は上限のまま。
    //   ⚠足した結果が 1〜5 の外なら空ヒット（センタールリグがレベル5なら「1つ高い」は該当0体）。
    const eqLevel = level + (levelEqLrig ? (lrigOffset ?? 0) : 0);
    result = !isNaN(level)
      ? (levelEqLrig
          ? (eqLevel < 1 || eqLevel > 5 ? noMatch(rest) : { ...rest, level: eqLevel })
          : { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: level } })
      : noMatch(rest);
  }
  if (result.levelEqSelf) {
    const { levelEqSelf: _self, ...rest } = result;
    const level = sourceCardNum
      ? fieldLevelOf(sourceCardNum, ownerSt, otherSt, cardMap)
      : NaN;
    result = !isNaN(level) ? { ...rest, level } : noMatch(rest);
  }
  // powerEqSelf: 効果元シグニの実効パワーと同値。参照不能時は空ヒットへ倒す。
  // 既存 powerLteSelf 系は歴史的に fail-open だが、新設の同値条件は無制限化すると過剰実行になる。
  if (result.powerEqSelf) {
    const { powerEqSelf: _eq, ...rest } = result;
    const selfPower = sourceCardNum
      ? (effectivePowers?.get(sourceCardNum)
        ?? parseInt(cardOf(cardMap, sourceCardNum)?.Power ?? '', 10))
      : NaN;
    result = Number.isFinite(selfPower)
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), min: selfPower, max: selfPower } }
      : noMatch(rest);
  }
  // 🆕2026-11-27（`O-548`・WX26-P2-055）＝「パワーが『あなたのエナゾーンのレベル１のシグニの枚数×2000』以下（6枚まで）」。
  //   基準は**効果の持ち主のエナ**（`ownerSt` は候補側の state なので、相手シグニが候補なら `otherSt` が持ち主）。
  if (result.powerLteSelfEnergyCount) {
    const { powerLteSelfEnergyCount: spec, ...rest } = result;
    const holder = (otherSt && sourceCardNum && fieldSigniStacks(otherSt).some(s => s?.includes(sourceCardNum))) ? otherSt : ownerSt;
    const raw = holder.energy.filter(n => matchesFilter(cardOf(cardMap, n), spec.filter)).length;
    const units = spec.max !== undefined ? Math.min(raw, spec.max) : raw;
    result = { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: units * spec.per } };
  }
  // 🆕2026-11-27（WX26-P2-095）＝「パワーが**このシグニのパワーの半分**の」＝同値（端数は一致しない＝空ヒット）。
  //   ⚠`powerEqSelf` と同じく参照不能なら空ヒット（fail-closed）。
  if (result.powerEqSelfHalf) {
    const { powerEqSelfHalf: _eqh, ...rest } = result;
    const selfPower = sourceCardNum
      ? (effectivePowers?.get(sourceCardNum)
        ?? parseInt(cardOf(cardMap, sourceCardNum)?.Power ?? '', 10))
      : NaN;
    result = Number.isFinite(selfPower)
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), min: selfPower / 2, max: selfPower / 2 } }
      : noMatch(rest);
  }
  // powerLteSelf / powerLteSelfHalf / powerLtSelf / powerGtSelf: 効果元シグニの実効パワーを基準に powerRange へ解決
  // （「このシグニ/自身よりパワーの低い・高い」。参照不能ならフラグを外すだけ＝制限なしにフォールバック）
  if ((result.powerLteSelf || result.powerLteSelfHalf || result.powerLtSelf || result.powerGtSelf) && sourceCardNum) {
    const selfPower = effectivePowers?.get(sourceCardNum)
      ?? parseInt(cardOf(cardMap, sourceCardNum)?.Power ?? '0', 10);
    const { powerLteSelf: _pa, powerLteSelfHalf: _ph, powerLtSelf: _pb, powerGtSelf: _pc, ...rest } = result;
    result = result.powerGtSelf
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), min: selfPower + 1 } }
      : { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: result.powerLtSelf ? selfPower - 1 : result.powerLteSelfHalf ? selfPower / 2 : selfPower } };
  }
  // levelLtSelf / levelGtSelf / levelLteSelf: 効果元シグニのレベルを基準に level へ解決
  // （「このシグニより低い/高いレベルを持つ」「このシグニのレベル以下の」）
  // 🆕`levelLteSelf`（2026-09-12 第286・`WXDi-D09-H15-E2`）＝**境界が `levelLtSelf` と1つ違う**（同レベルを含む）。
  // ⚠基準は `cardMap` の `Level`＝**基本レベル上書き（`applyContinuousBaseLevelOverride`）適用後**の写しなので、
  //   同カード `WXDi-D09-H15-E1` の `SET_BASE_LEVEL{UNTIL_OPP_TURN_END}` がそのまま効く。
  if ((result.levelLtSelf || result.levelGtSelf || result.levelLteSelf) && sourceCardNum) {
    const selfLevel = fieldLevelOf(sourceCardNum, ownerSt, otherSt, cardMap);
    const { levelLtSelf: _la, levelGtSelf: _lb, levelLteSelf: _lc, ...rest } = result;
    result = !isNaN(selfLevel)
      ? (result.levelGtSelf
          ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), min: selfLevel + 1 } }
          : { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}),
              max: result.levelLteSelf ? selfLevel : selfLevel - 1 } })
      : rest;
  }
  // powerLtTrigger / powerLteTrigger: トリガー元シグニ（被バニッシュ/場に出た/アタッカー/ダウンした）のパワーを基準に
  // powerRange.max へ解決（「そのシグニよりパワーの低い」＝N-1／「そのシグニのパワー以下の」＝N。
  // 被バニッシュ等 場外のシグニは cardMap の表記パワーで参照）。
  // Lte 形のみ trigger 不在時は lastProcessedCards[0] へフォールバック（「ダウンする。そうした場合、そのシグニの
  // パワー以下」＝ACTIVATED 内の直前アクション参照。WD04-018 の powerLteLastProcessed と同じ解決になる）。
  {
    const trigRef = (result.powerLtTrigger || result.powerLteTrigger)
      ? (triggeringCardNum ?? (result.powerLteTrigger ? lastProcessedCards?.[0] : undefined))
      : undefined;
    if (trigRef) {
      const trigPower = effectivePowers?.get(trigRef)
        ?? parseInt(cardOf(cardMap, trigRef)?.Power ?? '0', 10);
      const { powerLtTrigger: _pt, powerLteTrigger: _pe, ...rest } = result;
      result = { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: result.powerLtTrigger ? trigPower - 1 : trigPower } };
    }
  }
  // 🆕classMatchesAnyFieldSigni（2026-08-31）＝**自分の場のいずれかのシグニと共通するクラスを持つ**。
  // 🔴🆕**2026-09-11（§5.3 `O-325`）＝解決は `resolveClassMatchesAnyFieldSigni` 1本に集約した。**
  //   理由＝**この関数は呼び出し元によって `ownerSt` に「対象の持ち主」が入る**
  //   （`TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST` は候補が相手フィールドなので `otherState` を渡す）。
  //   そのままだと「**あなたの**場のいずれかのシグニ」が**相手の場**を数える意味反転になるので、
  //   呼び出し側が「誰の場か」を決めて**先に潰してから**この関数へ渡す形にする。
  if (result.classMatchesAnyFieldSigni) result = resolveClassMatchesAnyFieldSigni(result, ownerSt, cardMap);
  // 🆕`classMatchesCostTrashed`（§5.3 `O-325`・`PR-K070-E1`）＝**このコストでトラッシュに置いたカード**基準。
  //   ⚠参照は `ownerSt` ではなく**支払者＝効果のオーナー**だが、この関数の `ownerSt` は呼び出し元によって
  //     対象側が入ることがある（`resolveClassMatchesAnyFieldSigni` の注記と同じ罠）。
  //     `last_cost_trashed_cards` は**両側の state から読めない**ので、対象側が入る呼び出し元では
  //     参照0＝空ヒットに倒れる（過剰実行にはならない）。live は `PR-K070-E1` の SEARCH 1件で `ownerSt` は支払者。
  if (result.classMatchesCostTrashed) {
    const { classMatchesCostTrashed: _cmct, ...restCMCT } = result;
    result = resolveClassMatchesRefs(restCMCT, ownerSt?.last_cost_trashed_cards, movedRefCardMap(cardMap, ownerSt?.last_cost_trashed_cards, ownerSt, otherSt));
  }
  // 🆕`classMatchesLastProcessed`（§5.3 `O-325`・`WX25-P1-093-E1`）＝**直前に対象へ取ったカード**基準。
  if (result.classMatchesLastProcessed) {
    const { classMatchesLastProcessed: _cmlp, ...restCMLP } = result;
    result = resolveClassMatchesRefs(restCMLP, lastProcessedCards, movedRefCardMap(cardMap, lastProcessedCards, ownerSt, otherSt));
  }
  // 🆕powerEqTrigger: トリガー元（無ければ直前に処理したカード）と**同じ**実効パワーへ解決する。
  //   ⚠参照不能なら `powerRange:{min:1,max:0}` の空ヒットへ倒す（fail-closed）＝限定が消えない。
  if (result.powerEqTrigger) {
    const { powerEqTrigger: _pq, ...rest } = result;
    const ref = triggeringCardNum ?? lastProcessedCards?.[0];
    const refPower = ref
      ? (effectivePowers?.get(ref) ?? parseInt(cardOf(cardMap, ref)?.Power ?? '', 10))
      : NaN;
    result = Number.isFinite(refPower)
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), min: refPower, max: refPower } }
      : noMatch(rest);
  }
  // levelLtTrigger / levelEqTrigger / levelGtTrigger
  if ((result.levelLtTrigger || result.levelEqTrigger || result.levelGtTrigger) && triggeringCardNum) {
    const trigLevel = fieldLevelOf(triggeringCardNum, ownerSt, otherSt, cardMap);
    const { levelLtTrigger: _lt, levelEqTrigger: _eq, levelGtTrigger: _gt, ...rest } = result;
    result = !isNaN(trigLevel)
      ? (result.levelEqTrigger
          ? { ...rest, level: trigLevel }
          : result.levelGtTrigger
          ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), min: trigLevel + 1 } }
          : { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: trigLevel - 1 } })
      : rest;
  }
  // levelLtOppLrig: 対戦相手のセンタールリグのレベルより低いレベルを持つ（「対戦相手のセンタールリグより低いレベルを持つ、
  // あなたの＜X＞のシグニ」＝WX19-042）→ level.max:oppLrigLevel-1 へ解決。opp 中央ルリグ（otherSt.field.lrig 頂点）が
  // 参照不能/レベル非数値なら制限なしへフォールバック（フラグを外すだけ）。
  if (result.levelLtOppLrig) {
    const { levelLtOppLrig: _lo, ...rest } = result;
    const opLrig = otherSt?.field.lrig.at(-1);
    const opLv = opLrig ? parseInt(cardOf(cardMap, opLrig)?.Level ?? '', 10) : NaN;
    result = !isNaN(opLv)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: opLv - 1 } }
      : rest;
  }
  // 🆕**levelLtOwnLrig**（2026-09-07・`WX09-037-E1`）＝上の**鏡**＝「**あなたの**センタールリグより低いレベルを持つ」。
  // 🔴**`levelLtOppLrig` を流用してはいけない**＝参照するルリグが逆なので、原文が自分のルリグを基準にしている
  //   カードで**別のシグニが対象になる**（`CODEX_GUIDE §5-5e`＝名前が近いだけの語彙を借りない）。
  // ⚠フォールバックは `levelLtOppLrig` と同じ**制限なし（fail-open）**へ揃える＝ここだけ fail-closed にすると
  //   同じ原文の兄弟で挙動が割れる（`LESSONS.md §4.2` の「規約が2種類混在」）。
  if (result.levelLtOwnLrig) {
    const { levelLtOwnLrig: _lw, ...rest } = result;
    const myLrig = ownerSt?.field.lrig.at(-1);
    const myLv = myLrig ? parseInt(cardOf(cardMap, myLrig)?.Level ?? '', 10) : NaN;
    result = !isNaN(myLv)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: myLv - 1 } }
      : rest;
  }
  // powerLtAnyAlly: 自分の場のシグニのいずれか（＝最大実効パワー）よりパワーが低い（「あなたのいずれかのシグニよりパワーの低い」。
  // 「いずれか…より低い」＝いずれか1体より低ければ可＝最大値未満）→ powerRange.max:maxAlly-1 へ解決。参照不能（場に自シグニ無し）なら制限なしへフォールバック
  if (result.powerLtAnyAlly) {
    const { powerLtAnyAlly: _pa, ...rest } = result;
    const allyPowers = ownerSt.field.signi
      .map(stack => stack?.at(-1))
      .filter((n): n is string => !!n)
      .map(n => effectivePowers?.get(n) ?? parseInt(cardOf(cardMap, n)?.Power ?? '0', 10));
    const maxAlly = allyPowers.length ? Math.max(...allyPowers) : undefined;
    result = (maxAlly !== undefined && maxAlly > 0)
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: maxAlly - 1 } }
      : rest;
  }
  // 🆕§5.3 `O-311`＝`powerEqLastProcessed`（「この方法でデッキに移動したシグニと**同じパワー**の」）。
  //   ⚠本来は `STUB{BAKE_LAST_PROCESSED_REFS}` が対話の前に具体値へ焼く。ここへ焼かれずに来たら
  //     直前の札のパワーちょうどへ解き、**参照不能なら空ヒット**（fail-closed＝「何でも当たる」に化けさせない）。
  if (result.powerEqLastProcessed) {
    const { powerEqLastProcessed: _pe, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const pw = ref ? parseInt(cardOf(cardMap, ref)?.Power ?? '', 10) : NaN;
    result = !Number.isNaN(pw)
      ? { ...rest, powerRange: { min: pw, max: pw } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  if (result.powerLteLastProcessed) {
    const { powerLteLastProcessed: _p, ...rest } = result;
    // 🆕2026-12-23（公式FAQ `WX06-033`）＝1枚多く公開した2枚は「どちらかが当てはまる」＝パワーの高いほうで比べる。
    const plusPair = ownerSt.reveal_plus_pair_this_turn ?? otherSt?.reveal_plus_pair_this_turn;
    const refs = plusPair?.length === 2 && plusPair.every((n, i) => lastProcessedCards?.[i] === n) ? plusPair : (lastProcessedCards ?? []).slice(0, 1);
    const pws = refs.map(r => effectivePowers?.get(r) ?? parseInt(cardOf(cardMap, r)?.Power ?? '0', 10)).filter(v => !isNaN(v));
    const pw = pws.length > 0 ? Math.max(...pws) : undefined;
    // 🆕§5.3 `O-543`（`WX26-P1-007`）＝**参照した札にパワーが無い**（公開したのがスペル等＝Power '-'）なら空ヒット。
    //   旧は NaN を「絞り込み無し」に倒しており、スペルを公開すると**どのパワーの相手シグニでも**バニッシュできた。
    // 🆕2026-12-04＝**参照そのものが無い（この方法で場に出した／ダウンした／公開したシグニが無い）ときも空ヒット**。
    //   🔴旧＝絞り込み無し（fail-open）＝`WX15-005`／`WXK02-051` は**場に出せなかったのに、どのパワーのシグニでもバニッシュできた**。
    //   原文はどれも「この方法で〜したシグニのパワー以下」＝そのシグニが無ければ比べられない（10効果を確認）。
    result = (pw !== undefined && !isNaN(pw))
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: pw } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  // 🆕`powerLteLastProcessedHalf`（2026-09-11・§5.3 `O-320`・`WDK10-015-E1`）＝
  //   「パワーが**この方法で捨てたシグニのパワーの半分以下**の対戦相手のシグニ」。
  //   🔴従来この語彙が無く live は**フィルタなしの `BANISH`**＝手札を捨てなくても／どれだけパワーが高くても
  //     相手シグニ1体をバニッシュできる過剰効果だった。
  //   ⚠**参照不能なら空ヒット（fail-closed）**＝`powerLteLastProcessed` の fail-open を真似ると
  //     「捨てなかった＝制限なし」に化ける（この札が壊れていた形そのもの）。
  //   ⚠`Math.floor` は掛けない＝`powerLteSelfHalf` と同じく `max: pw / 2` の閉区間で比較する
  //     （パワーは1000刻みなので端数は出ないが、判定式を2つにしない）。
  if (result.powerLteLastProcessedHalf) {
    const { powerLteLastProcessedHalf: _plph, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const pw = ref ? (effectivePowers?.get(ref) ?? parseInt(cardOf(cardMap, ref)?.Power ?? '0', 10)) : undefined;
    result = (pw !== undefined && !isNaN(pw))
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: pw / 2 } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  // powerLtLastProcessed: 直前に処理したシグニ（場に出た/公開した＝lastProcessedCards[0]）の実効パワー"未満"（「その後、そのシグニよりパワーの低い」）。
  // Lte と異なり、参照不能（配置0体・非シグニ等）なら到達不能 powerRange で空ヒット＝対象なし（「そのシグニ」が存在しないため）。
  // 🆕2026-12-25＝コストで置いたカード基準（`nameEqLastProcessed`／`powerLtLastProcessed` のコスト版）。
  //   🔴旧＝コストで置いたカードを `lastProcessedCards` から読もうとして必ず空＝《翠魔　スカンダ》《コードアート　トレットＲ・Ｏ・Ｂ》が何もしなかった。
  if (result.nameEqCostTrashed) {
    const { nameEqCostTrashed: _nc, ...rest } = result;
    const refNC = ownerSt?.last_cost_trashed_cards?.at(-1);
    const nameNC = refNC ? cardOf(cardMap, refNC)?.CardName : undefined;
    result = nameNC ? { ...rest, cardNames: [nameNC] } : noMatch(rest);
  }
  if (result.powerLtCostTrashed) {
    const { powerLtCostTrashed: _pc, ...rest } = result;
    const refPC = ownerSt?.last_cost_field_trash_signi?.at(-1);
    const pwPC = refPC ? (leftFieldAttr(refPC, ownerSt, otherSt)?.power ?? parseInt(cardOf(cardMap, refPC)?.Power ?? '', 10)) : NaN;
    result = Number.isFinite(pwPC)
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: pwPC - 1 } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  if (result.powerLtLastProcessed) {
    const { powerLtLastProcessed: _plt, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const pw = ref ? (effectivePowers?.get(ref) ?? parseInt(cardOf(cardMap, ref)?.Power ?? '0', 10)) : undefined;
    result = (pw !== undefined && !isNaN(pw))
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: pw - 1 } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  if (result.levelLteLastProcessed) {
    const { levelLteLastProcessed: _l, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const lvl = ref ? fieldLevelOf(ref, ownerSt, otherSt, cardMap) : NaN;
    // 🆕2026-12-05（レガシー Lv4/5 確認・`WXEX2-50-E3`）＝**参照が無ければ空ヒット**（`powerLteLastProcessed` と同じ）。
    //   🔴旧＝絞り込み無し（fail-open）＝相手の場が満杯で「この方法で場に出たシグニ」が無いのに、どのレベルの＜凶蟲＞でも出せた。
    //   live 8効果の原文はどれも「この方法で〜したシグニのレベル以下」＝そのシグニが無ければ比べられない（全件確認）。
    result = !isNaN(lvl)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: lvl } }
      : { ...rest, level: { min: 99, max: -1 } };
  }
  // levelLtLastProcessed: 直前に処理したシグニのレベル"未満"（「その後、そのシグニより低いレベルを持つ」）。
  // 参照不能なら到達不能 level で空ヒット＝対象なし。
  if (result.levelLtLastProcessed) {
    const { levelLtLastProcessed: _llt, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const lvl = ref ? fieldLevelOf(ref, ownerSt, otherSt, cardMap) : NaN;
    result = !isNaN(lvl)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: lvl - 1 } }
      : { ...rest, level: { min: 99, max: -1 } };
  }
  // levelGtLastProcessed: 直前に処理したシグニのレベル"より高い"（「その後、…それよりレベルの高い」＝直前配置シグニ基準。WXEX2-28）。
  // 参照不能なら到達不能 level で空ヒット＝対象なし。
  if (result.levelGtLastProcessed) {
    const { levelGtLastProcessed: _lgt, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const lvl = ref ? fieldLevelOf(ref, ownerSt, otherSt, cardMap) : NaN;
    result = !isNaN(lvl)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), min: lvl + 1 } }
      : { ...rest, level: { min: 99, max: -1 } };
  }
  if (result.levelEqLastProcessed) {
    const { levelEqLastProcessed: _le, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    // 🆕2026-12-12＝場を離れたシグニは「離れる直前の」レベル（`left_field_attrs`・`WXK03-006`）。場にいれば実効レベル。
    const leftLv = ref ? leftFieldAttr(ref, ownerSt, otherSt)?.level : undefined;
    const lvl = leftLv ?? (ref ? fieldLevelOf(ref, ownerSt, otherSt, cardMap) : NaN);
    // 同じレベル＝min/max を同値に。参照不能（NaN・非シグニ等）なら到達不能 level にして空ヒット
    // 🆕2026-12-23＝レベルの読み替え（《チドウ》）＝扱ってよいレベルのどれかと同じなら選べる（許される範囲は連続＝1〜4／4）。
    const aliasLv = leftLv === undefined && ref ? cardOf(cardMap, ref)?.levelAliases ?? [] : [];
    result = !isNaN(lvl)
      ? (aliasLv.length > 0 && aliasLv.every(v => Math.abs(v - lvl) <= 3) && aliasLv.length === Math.max(lvl, ...aliasLv) - Math.min(lvl, ...aliasLv)
        ? { ...rest, level: { min: Math.min(lvl, ...aliasLv), max: Math.max(lvl, ...aliasLv) } }
        : { ...rest, level: { min: lvl, max: lvl } })
      : { ...rest, level: { min: 99, max: -1 } };
  }
  // 🆕`levelEqLastProcessedPlus`（2026-08-31 続き748）＝「よりレベルが N つ大きい」＝ちょうど lvl+N。
  if (result.levelEqLastProcessedPlus !== undefined) {
    const { levelEqLastProcessedPlus: plusN, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const lvl = ref ? fieldLevelOf(ref, ownerSt, otherSt, cardMap) : NaN;
    result = !isNaN(lvl)
      ? { ...rest, level: { min: lvl + (plusN ?? 1), max: lvl + (plusN ?? 1) } }
      : { ...rest, level: { min: 99, max: -1 } };
  }
  // 🆕`powerLtAcceHost`（2026-08-31 続き748）＝**効果元がアクセとして付いているホストシグニ**より低いパワー。
  //   ⚠ホストが見つからなければ空ヒット（アクセされていない状態で撃っても全体に当たらないようにする）。
  if (result.powerLtAcceHost) {
    const { powerLtAcceHost: _pah, ...rest } = result;
    let hostNum: string | undefined;
    if (sourceCardNum) {
      for (let zi = 0; zi < 3; zi++) {
        if (acceCardsAt(ownerSt.field, zi).includes(sourceCardNum)) { hostNum = ownerSt.field.signi[zi]?.at(-1); break; }
      }
    }
    const hp = hostNum ? (effectivePowers?.get(hostNum) ?? parseInt(cardOf(cardMap, hostNum)?.Power ?? '0', 10)) : undefined;
    result = (hp !== undefined && !isNaN(hp))
      ? { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: hp - 1 } }
      : { ...rest, powerRange: { min: 1, max: 0 } };
  }
  // 🆕`levelLtTriggerSource`（2026-08-31 続き748）＝トリガー元カードのレベル未満。参照不能なら空ヒット。
  if (result.levelLtTriggerSource) {
    const { levelLtTriggerSource: _lts, ...rest } = result;
    const lvl = triggeringCardNum ? fieldLevelOf(triggeringCardNum, ownerSt, otherSt, cardMap) : NaN;
    result = !isNaN(lvl)
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: lvl - 1 } }
      : { ...rest, level: { min: 99, max: -1 } };
  }
  // 🆕`nameEqTriggerSource`（2026-08-31 続き748）＝トリガー元カードと**同じカード名**。参照不能なら空ヒット。
  if (result.nameEqTriggerSource) {
    const { nameEqTriggerSource: _nts, ...rest } = result;
    const nm = triggeringCardNum ? cardOf(cardMap, triggeringCardNum)?.CardName : undefined;
    result = nm ? { ...rest, cardNames: [nm] } : { ...rest, cardNames: ['__NO_SUCH_CARD__'] };
  }
  // 🆕§5.3 `O-555`(g)（2026-12-01）＝効果元の色（基準側）を1本で出す。印字色は1文字ずつ（「白黒」を1色扱いしない）・
  //   「無」は色ではない・**効果で得た色**（「宣言した色を得る」＝`signi_extra_colors_*`）も含む。'ALL'＝全色を得ている。
  //   旧＝`colorMatchesSourceCard` は印字色の文字列を区切り記号で割るだけ＝無色のシグニは「無」を色として比べ、
  //   多色は1色扱い・効果で得た色は見なかった（`WX26-P2-113-E1`）。
  const sourceColorsForFilter = (): string[] | 'ALL' => {
    if (!sourceCardNum) return [];
    if (allColorSigniNums?.has(getCardNum(sourceCardNum))) return 'ALL';
    const printed = [...(cardOf(cardMap, sourceCardNum)?.Color ?? '')];
    const extra = [
      ...(fieldSigniExtraColors?.get(sourceCardNum) ?? []),
      // 対象が相手のシグニのとき、呼び出し元は `ownerSt` に相手側を渡す＝効果元は両側から探す（インスタンス番号は両者で重ならない）。
      ...[ownerSt, otherSt].flatMap(s => [
        ...(s?.signi_extra_colors_this_turn?.[sourceCardNum] ?? []),
        ...(s?.signi_extra_colors_until_opp_turn?.[sourceCardNum] ?? [])]),
    ].flatMap(c => [...c]);
    return [...new Set([...printed, ...extra].filter(c => '白赤青緑黒'.includes(c)))];
  };
  // 🆕`colorNotMatchesSource`（2026-08-31 続き748）＝**効果元シグニと共通する色を持たない**。
  //   ⚠効果元が特定できないときは空ヒットへ倒す（「共通色なし」を無条件成立にすると過剰実行）。
  if (result.colorNotMatchesSource) {
    const { colorNotMatchesSource: _cns, ...rest } = result;
    // 🆕§5.3 `O-183`＝効果元が全色なら **どの有色カードとも共通色を持つ**＝この条件は誰も満たさない。
    //   （`colorMatchesSourceCard` の反対側。片方だけ直すと同じ盤面で両方成立する矛盾が出る。）
    const srcColsNM = sourceColorsForFilter();
    const srcColorStr = (srcColsNM === 'ALL' ? [...'白赤青緑黒'] : srcColsNM).join('');
    const srcColors = sourceCardNum
      ? [...srcColorStr].filter(c => '白赤青緑黒'.includes(c))
      : [];
    result = srcColors.length
      // 🔴配列で渡す（文字列だと1要素扱いで1色も除外されない＝§5.3 `O-183` で発見）。
      ? { ...rest, colorExclude: [...srcColorStr].filter(c => '白赤青緑黒'.includes(c)) }
      : { ...rest, cardNames: ['__NO_SUCH_CARD__'] };
  }
  if (result.colorMatchesLrig || result.colorNotMatchesLrig) {
    const lrigTop = ownerSt.field.lrig.at(-1);
    // 🆕2026-12-01（WX26 監査）＝多色ルリグの `Color` は「赤緑」のように連結されている＝1色ずつに割って渡す
    //   （文字列のままだと `includes('赤緑')` になり、単色の共通色カードが一致も除外もされなかった）。
    const lrigColor = lrigTop ? splitCardColors(cardOf(cardMap, lrigTop)?.Color) : undefined;
    if (result.colorMatchesLrig) {
      const { colorMatchesLrig: _, ...rest } = result;
      // 🔴2026-12-04（`R-66`）＝ルリグが無色なら共通する色は無い＝誰も当たらない（旧＝「無」を色に数えて無色のカードが当たった）。⚠ルリグ不在は従来どおり制限なし（実戦では起きない）。
      result = lrigColor ? { ...rest, color: lrigColor } : lrigTop ? { ...rest, color: '__none__' } : rest;
    } else {
      // colorNotMatchesLrig
      const { colorNotMatchesLrig: _, ...rest } = result;
      result = lrigColor ? { ...rest, colorExclude: lrigColor } : rest;
    }
  }
  // 場のルリグ（センター＋アシスト）の色の和／アシストのみの色の和（タスク12(xlvi)(a)）。
  // color 配列は matchesFilter で OR＝「いずれかのルリグと共通する色」を素直に表す。
  if (result.colorMatchesAnyLrig || result.colorMatchesNonCenterLrig) {
    const center = ownerSt.field.lrig.at(-1);
    const assists = [...(ownerSt.field.assist_lrig_l ?? []), ...(ownerSt.field.assist_lrig_r ?? [])];
    const srcLrigs = result.colorMatchesAnyLrig ? [...(center ? [center] : []), ...assists] : assists;
    // 🔴2026-12-04＝1色ずつに割り、無色を除く（旧＝「赤緑」の連結を1要素のまま渡し、「無」も色に数えていた）。
    const colors = [...new Set(srcLrigs.flatMap(n => splitCardColors(cardOf(cardMap, n)?.Color) ?? []))];
    const { colorMatchesAnyLrig: _a, colorMatchesNonCenterLrig: _n, ...rest } = result;
    // アシスト限定で参照先が無いときは候補ゼロ（到達不能色）＝原文どおりに絞れないなら過剰実行しない側へ。
    // 場のルリグ全体なら（センター不在は起きない前提で）制限なしへフォールバック。
    result = colors.length > 0 ? { ...rest, color: colors } : { ...rest, color: '__none__' };
  }
  if (result.colorNotMatchesOppLrig) {
    const { colorNotMatchesOppLrig: _, ...rest } = result;
    const lrigTop = otherSt?.field.lrig.at(-1);
    const lrigColor = lrigTop ? splitCardColors(cardOf(cardMap, lrigTop)?.Color) : undefined;
    result = lrigColor ? { ...rest, colorExclude: lrigColor } : rest;
  }
  // colorMatchesLastProcessed: 直前に処理したカード（lastProcessedCards[0]＝「この方法でダウンしたルリグ」等）と
  // 共通する色（1色でも一致）。owner 非依存＝相手エナを自ルリグ色で絞る（WX25-P2-112）。参照不能（スキップ／
  // 該当なし）なら到達不能な色にして空ヒット＝「この方法でダウンした場合」の did-it ゲートを兼ねる。
  if (result.colorMatchesLastProcessed) {
    const { colorMatchesLastProcessed: _cm, ...rest } = result;
    const ref = lastProcessedCards?.[0];
    const cols = ref ? (cardOf(movedRefCardMap(cardMap, [ref], ownerSt, otherSt), ref)?.Color?.match(/[白赤青緑黒]/g) ?? []) : [];
    result = cols.length ? { ...rest, color: cols } : { ...rest, color: ['__NONE__'] };
  }
  // 🆕colorMatchesTriggerSource:「**その**シグニと共通する色を持つ」＝**トリガー元**との色比較（2026-08-30）。
  // ⚠上の `colorMatchesLastProcessed` と**参照先が違う**（あちらは lastProcessedCards[0]）＝混同すると常に空ヒット。
  // ⚠**参照不能なら空ヒット（fail-closed）**＝`color: '__none__'` を置いて候補ゼロに倒す（上と同じ倒し方）。
  if (result.colorMatchesTriggerSource) {
    const { colorMatchesTriggerSource: _ct, ...restCT } = result;
    const trigColor = triggeringCardNum ? (cardOf(cardMap, triggeringCardNum)?.Color ?? '') : '';
    result = trigColor
      ? { ...restCT, color: splitCardColors(trigColor) ?? '__none__' }
      : { ...restCT, color: '__none__' };
  }

  // 🆕colorMatchesSourceCard:「**この**シグニ／ルリグと共通する色を持つ」＝**効果元カード自身**との色比較
  // （2026-08-30 §5.2 カード単位バッチ第3回）。⚠`colorMatchesLrig` は「センタールリグ」かつ
  //   `target.owner==='opponent'` で**相手のセンタールリグへ基準が swap される**ので、
  //   「このルリグと共通する色を持つ**対戦相手の**シグニ」（`WXDi-P15-004`）には使えない（主語が真逆になる）。
  //   このキーは swap の対象外＝常に `sourceCardNum` の色。
  // ⚠**参照不能なら空ヒット（fail-closed）**＝`colorMatchesTriggerSource` と同じ倒し方。
  if (result.colorMatchesSourceCard) {
    const { colorMatchesSourceCard: _cs, ...restCS } = result;
    // 🆕§5.3 `O-183`＝効果元が「すべての色を得る」を受けていたら、**どの有色カードとも共通色を持つ**
    //   ので色による絞りを外す（旧＝印字色だけを見ていたので `WXK05-029` は E1 で全色を得ても
    //   E2 の対象が広がらなかった＝過小実行）。⚠色フィルタを外すだけ＝他の軸は残す。
    const srcColsCS = sourceColorsForFilter();
    if (srcColsCS === 'ALL') {
      result = { ...restCS, color: undefined };
    } else {
      result = srcColsCS.length ? { ...restCS, color: srcColsCS } : { ...restCS, color: '__none__' };
    }
  }
  // 🆕nameMatchesAnyTrashCard:「〈owner〉のトラッシュにあるいずれかのカードと同じ名前の」（2026-08-30）。
  // `nameMatchesAnyFieldSigni`（場のシグニ名）のトラッシュ版。⚠**照合先の owner は候補の owner とは独立**
  //   ＝キーの値（効果オーナー基準）で state を選ぶ。⚠**該当名ゼロなら空ヒット（fail-closed）**。
  if (result.nameMatchesAnyTrashCard) {
    const { nameMatchesAnyTrashCard: trashOwner, ...restNT } = result;
    const trashSt = trashOwner === 'opponent' ? otherSt : ownerSt;
    const names = [...new Set((trashSt?.trash ?? [])
      .map(n => cardOf(cardMap, n)?.CardName)
      .filter((name): name is string => !!name))];
    result = names.length > 0 ? { ...restNT, cardNames: names } : noMatch(restNT);
  }

  // 「この方法でダウンしたルリグと同じレベル／共通する色」（タスク12(cix)）。
  // 参照先は ①lastProcessedCards[0] がルリグならそれ（同一 SEQUENCE 内の DOWN。任意ダウンのスキップで空＝did-it
  // ゲート）②なければ ownerSt.last_lrig_down_cards（コスト経路。実UIは支払いと解決が別 ExecCtx なので
  // PlayerState 経由でしか届かない）。参照不能なら空ヒット＝原文どおりに絞れないなら過剰実行しない側へ倒す。
  if (result.levelEqLastDownedLrig || result.colorMatchesLastDownedLrig) {
    const { levelEqLastDownedLrig: _ld, colorMatchesLastDownedLrig: _lc, ...rest } = result;
    const processedTop = lastProcessedCards?.[0];
    const fromProcessed = processedTop && cardOf(cardMap, processedTop)?.Type === 'ルリグ'
      ? processedTop : undefined;
    const ref = fromProcessed ?? ownerSt.last_lrig_down_cards?.[0];
    const card = ref ? cardOf(cardMap, ref) : undefined;
    if (result.levelEqLastDownedLrig) {
      const level = card ? parseInt(card.Level ?? '', 10) : NaN;
      result = !isNaN(level) ? { ...rest, level } : noMatch(rest);
    } else {
      const cols = card?.Color?.match(/[白赤青緑黒]/g) ?? [];
      result = cols.length ? { ...rest, color: cols } : noMatch(rest);
    }
  }
  if (result.colorMatchesUnderCards) {
    const { colorMatchesUnderCards: _cu, ...rest } = result;
    const stack = fieldSigniStacks(ownerSt).find(s => s?.includes(sourceCardNum ?? ''));
    const sourceIndex = stack?.indexOf(sourceCardNum ?? '') ?? -1;
    const refs = sourceIndex > 0 ? stack!.slice(0, sourceIndex) : [];
    const cols = [...new Set(refs.flatMap(n => cardOf(cardMap, n)?.Color?.match(/[白赤青緑黒]/g) ?? []))];
    result = cols.length ? { ...rest, color: cols } : { ...rest, color: ['__NONE__'] };
  }
  if (result.colorMatchesCostTrashed) {
    const { colorMatchesCostTrashed: _cc, ...rest } = result;
    const costRefMap = movedRefCardMap(cardMap, ownerSt.last_cost_trashed_cards, ownerSt, otherSt);
    const cols = [...new Set((ownerSt.last_cost_trashed_cards ?? [])
      .flatMap(n => cardOf(costRefMap, n)?.Color?.match(/[白赤青緑黒]/g) ?? []))];
    result = cols.length ? { ...rest, color: cols } : { ...rest, color: ['__NONE__'] };
  }
  if (result.powerLteRevealedSigniLevelSum != null) {
    const { powerLteRevealedSigniLevelSum: mult, ...rest } = result;
    const sum = ownerSt.last_revealed_signi_level_sum ?? 0;
    result = { ...rest, powerRange: { ...(rest.powerRange ?? {}), max: sum * mult } };
  }
  if (result.powerLteZoneCount) {
    const { powerLteZoneCount: spec, ...rest } = result;
    const max = countFromZone(spec, ownerSt, otherSt ?? ownerSt, cardMap);
    result = { ...rest, powerRange: { ...(rest.powerRange ?? {}), max } };
  }
  if (result.levelLteZoneCount) {
    const { levelLteZoneCount: spec, ...rest } = result;
    const max = countFromZone(spec, ownerSt, otherSt ?? ownerSt, cardMap);
    result = { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max } };
  }
  if (result.powerLteLastProcessedCount != null) {
    const { powerLteLastProcessedCount: mult, ...rest } = result;
    const max = (lastProcessedCards?.length ?? 0) * mult;
    result = { ...rest, powerRange: { ...(rest.powerRange ?? {}), max } };
  }
  if (result.levelLteFieldVirusCount) {
    const { levelLteFieldVirusCount: _, ...rest } = result;
    // 動的な数え元を解決できない経路では未知キーを matcher へ流さない。
    // `matchesFilter` は未知キーを無視するため、そのままだと「参照不能＝無制限」の過剰実行になる。
    if (!otherSt) result = noMatch(rest);
    else {
      const ownVirus = (ownerSt.field.signi_virus ?? []).reduce((s, v) => s + (v ?? 0), 0);
      const oppVirus = (otherSt.field.signi_virus ?? []).reduce((s, v) => s + (v ?? 0), 0);
      result = { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: ownVirus + oppVirus } };
    }
  }
  // levelLteHandDiff: レベルが自分と対戦相手の手札枚数の差（self−opp）以下（「その枚数の差以下のレベルを持つ」WXK10-045）。
  // ownerSt は常に効果キャスター＝self。HAND_DIFF{gt,0} ゲート下でのみ実行されるが、防御的に max(0, diff) でクランプ。
  if (result.levelLteHandDiff && otherSt) {
    const diff = ownerSt.hand.length - otherSt.hand.length;
    const { levelLteHandDiff: _, ...rest } = result;
    result = { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: Math.max(0, diff) } };
  }
  if (result.levelLteHandCount) {
    const { levelLteHandCount: _hand, ...rest } = result;
    result = { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: ownerSt.hand.length } };
  }
  if (result.levelLteUnderSelfCount) {
    const { levelLteUnderSelfCount: _under, ...rest } = result;
    const stack = sourceCardNum
      ? fieldSigniStacks(ownerSt).find(s => {
          const top = s?.at(-1);
          return top === sourceCardNum || (!!top && getCardNum(top) === getCardNum(sourceCardNum));
        })
      : undefined;
    result = stack
      ? { ...rest, level: { ...(typeof rest.level === 'object' ? rest.level : {}), max: Math.max(0, stack.length - 1) } }
      : noMatch(rest);
  }
  return result;
}

function transferToHandTrashCandidates(src: EffectTarget, ctx: ExecCtx): string[] {
  if (src.type !== 'TRASH_CARD') return [];
  const state = ownerState(src.owner, ctx);
  const ownerSt = src.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = src.owner === 'self' ? ctx.otherState : ctx.ownerState;
  let cands: string[];
  if (src.filter?.thisCardOnly) {
    cands = (ctx.sourceCardNum && state.trash.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
  } else {
    const resolvedFilter = resolveDynamicFilter(resolveDiscardLevelFilter(src.filter, ctx.ownerState), ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    cands = movableTrashCandidates(src.owner, state, resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'hand');
  }
  if (src.fromLeftFieldUnder) {
    const allowed = new Set(ctx.leftFieldUnderCards ?? []);
    cands = cands.filter(n => allowed.has(n));
  }
  // 🆕**§5.3 `O-220` 第6バッチ（2026-09-02）＝【トラップ】能力を持つカードだけ。**
  //   `matchesFilter` は `parseCardEffects` を呼べない（ホットパス）ので候補集めの層で絞る。
  if (src.filter?.hasTrapAbility) cands = cands.filter(n => hasTrapAbilityCard(n, ctx));
  return cands;
}

/** カードが【トラップ】能力（`TRAP_ICON` 効果）を持つか。`execStubPart2` の `gain_trap_ability` と同じ判定。 */
export function hasTrapAbilityCard(cardNum: string, ctx: ExecCtx): boolean {
  return trapIconEffectOf(cardNum, ctx) !== null;
}

function execTransferToHand(a: TransferToHandAction, ctx: ExecCtx): ExecResult {
  if (a.transferGroups?.length) {
    // 🔴`transferGroups` は「同じ移動元から別条件の組をそれぞれ選ぶ」形＝固定対象との1対1対応が付かない。
    //   黙って束縛を捨てると**無言 no-op** になるので、非対応の組み合わせだと**ログに残して**降りる。
    if (a.targetsStored || a.fixedCardNums) {
      return done(addLog(ctx, 'TRANSFER_TO_HAND: transferGroups と対象固定の併用は未対応'));
    }
    return executeAction({
      type: 'SEQUENCE',
      steps: a.transferGroups.map(group => ({
        type: 'TRANSFER_TO_HAND',
        source: { ...a.source, count: group.count, filter: group.filter, upToCount: true },
      })),
    }, ctx);
  }
  const src = a.source;
  const tgtOwner = src.owner;
  const state = ownerState(tgtOwner, ctx);
  // 上記 execDraw と同じ（「カードを**手札に加える**ことができない」側）。
  {
    const blockedWhy = handGainBlockReason(tgtOwner, ctx);
    if (blockedWhy) return done(addLog(ctx, blockedWhy));
  }
  const ownerSt = tgtOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = tgtOwner === 'self' ? ctx.otherState : ctx.ownerState;

  let cands: string[];
  let scope: TargetScope;

  if (src.type === 'LIFE_CLOTH_CARD') {
    if (oppZoneMoveBlocked('life', tgtOwner, ctx, 'hand')) return done({ ...addLog(ctx, 'ライフクロス保護により効果なし'), lastProcessedCards: [] });
    const count = src.count === 'ALL' ? state.life_cloth.length : resolveNum(src.count);
    const moved = state.life_cloth.slice(Math.max(0, state.life_cloth.length - count));
    const newS: PlayerState = {
      ...state,
      life_cloth: state.life_cloth.slice(0, Math.max(0, state.life_cloth.length - moved.length)),
      hand: [...state.hand, ...moved],
    };
    return done({
      ...addLog(setOwnerState(tgtOwner, bumpLifeMovedByOppEffect(tgtOwner, newS, moved.length), ctx), `ライフクロス${moved.length}枚を手札へ`),
      lastProcessedCards: moved,
    });
  } else if (src.type === 'DECK_CARD' && src.fromTop === true) {
    // §5.3 `O-60` 第12バッチ＝ `REVEAL_DECK_TOP` で公開したデッキトップを「手札に加える」。
    // `DECK_CARD` だけでは従来どおり no-op。`fromTop:true` が payload に明記されたときだけ
    // 先頭から移す（デッキ内検索や未公開札の選択へ広げない fail-closed 分岐）。
    const count = src.count === 'ALL' ? state.deck.length : Math.max(0, resolveNum(src.count));
    const moved = state.deck.slice(0, count);
    const newS: PlayerState = {
      ...state,
      deck: state.deck.slice(moved.length),
      hand: [...state.hand, ...moved],
    };
    return done({
      ...addLog(setOwnerState(tgtOwner, newS, ctx), `デッキの一番上から${moved.length}枚を手札へ`),
      lastProcessedCards: moved,
    });
  } else if (src.type === 'TRASH_CARD') {
    // thisCardOnly: 効果元カード自身のみ（「このシグニを手札に加える」。トラッシュに置かれた自身を回収。WX04-035-E2）
    cands = transferToHandTrashCandidates(src, ctx);
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    scope = tgtOwner === 'self' ? 'self_trash' : 'opp_trash';
  } else if (src.type === 'CHECK_CARD') {
    // 🆕**チェックゾーンから手札へ**（§5.3 `O-143`・`WXDi-P11-006-E2`）。
    //   候補は `checkZoneCards()`＝`field.check`（バースト確認中の1枚）＋`field.check_rest`（留まっている分）。
    const resolvedCheckFilter = resolveDynamicFilter(src.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    cands = checkZoneCards(state).filter(n => matchesFilter(cardOf(ctx.cardMap, n), resolvedCheckFilter));
    // 🆕§5.3 `O-71`（2026-09-02）＝「このターン終了時、対戦相手は**それ**を手札に戻す」＝
    //   設置時に確定した1枚だけを戻す。TRASH_CARD 分岐にしか無かった2本の絞り込みをここにも入れる。
    //   🔴無いと**チェックゾーンの任意の1枚**を戻せる（相手が自分で置いた別のカードを回収できる）。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    scope = tgtOwner === 'self' ? 'self_trash' : 'opp_trash';
  } else if (src.type === 'ENERGY_CARD') {
    // thisCardOnly: 効果元カード自身のみ（「このシグニをエナゾーンから手札に加える」＝バニッシュで
    // エナへ行った自分自身を拾う。`WX17-052-LAYER`・§6.4 O-4）。⚠TRASH_CARD 側と同じ規約。
    if (src.filter?.thisCardOnly) {
      cands = (ctx.sourceCardNum && state.energy.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
    } else {
      const resolvedFilter = resolveDynamicFilter(src.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
      cands = energyCandidatesForOwner(src.owner, state, resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones);
    }
    // 🆕**任意コストの前に宣言した対象だけを手札へ**（§5.3 `O-96` 第12バッチ・2026-09-02）＝
    //   「あなたのエナゾーンから〈名詞句〉１枚を**対象とし**、〈任意コスト〉して**もよい**。
    //    **そうした場合、それを**手札に加える」（`WXDi-P01-070-E1`）。
    //   ⚠`TRASH_CARD` / `CHECK_CARD` 分岐にしか無かった2本の絞り込みをここにも入れる。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    scope = tgtOwner === 'self' ? 'self_energy' : 'opp_energy';
  } else {
    return done(ctx);
  }

  function applyTransfer(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgtOwner, c);
    let newS = { ...s };
    for (const n of selected) {
      if (src.type === 'TRASH_CARD') {
        newS = { ...newS, trash: newS.trash.filter(x => x !== n), hand: [...newS.hand, n] };
      } else if (src.type === 'ENERGY_CARD') {
        newS = { ...newS, energy: newS.energy.filter(x => x !== n), hand: [...newS.hand, n] };
      } else if (src.type === 'CHECK_CARD') {
        // 🆕どちらのスロットに居たかで抜き方が違う（§5.3 `O-143`）。
        //   ⚠`check` を抜くのは**バースト確認が終わった後**に限られる想定だが、原文はゾーンを区別しないので
        //     両方から抜けるようにしておく（片方しか抜けないと「1枚まで対象」が空振りする）。
        newS = newS.field.check === n
          ? { ...newS, field: { ...newS.field, check: null }, hand: [...newS.hand, n] }
          : { ...newS, field: { ...newS.field, check_rest: (newS.field.check_rest ?? []).filter(x => x !== n) }, hand: [...newS.hand, n] };
      }
    }
    const names = selected.map(n => c.cardMap.get(n)?.CardName ?? n).join('・');
    const from = src.type === 'TRASH_CARD' ? 'トラッシュ' : src.type === 'CHECK_CARD' ? 'チェックゾーン' : 'エナ';
    return {
      ...addLog(setOwnerState(tgtOwner, newS, c), `${from}から${names}を手札へ`),
      lastProcessedCards: selected,
    };
  }

  const count = src.count === 'ALL' ? cands.length : resolveCountRef(src.count, ctx, src.countFromZone);
  // 🔴2026-12-24＝`upToCount`（好きな枚数）は選ばせる（`WX25-P1-026-E2`・`SPDi44-04-E2`）。
  if (src.count === 'ALL' && !src.upToCount) return done(applyTransfer(cands, ctx));
  // thisCardOnly: 「このカードを手札に加える」は選択不要 → 即適用（候補なしはスキップ）
  if (src.type === 'TRASH_CARD' && src.filter?.thisCardOnly) {
    return cands.length > 0 ? done(applyTransfer(cands, ctx)) : done(ctx);
  }
  // 🆕**対象が既に確定している形も選択不要**（§5.3 `O-71`・2026-09-02 実機で発見）＝
  //   `fixedCardNums`（設置時に焼き込んだ「それ」）で候補が枚数以下まで絞れているなら、
  //   選ぶものが1通りしか無いのに選択UIを出していた。
  // 🔴**ターン終了時の遅延トリガーで実機が止まった**＝「このターン終了時、対戦相手はそれを手札に戻す」
  //   （`WXK10-045-E2`）の解決で `SELECT_TARGET` が開き、そのままターンが進まなくなる。
  // ⚠`cands.length <= count` のときだけ＝焼き込みが緩くて候補が余る形は従来どおり選ばせる。
  if (a.fixedCardNums && cands.length > 0 && cands.length <= count) {
    return done(applyTransfer(cands, ctx));
  }
  // §5.3 `O-346`＝「対戦相手は自分のトラッシュから〜を手札に加える」は**相手が選ぶ**。
  // ⚠既定は false のまま＝`opponentSelects` を立てた効果だけが相手側の UI へ回る（既存効果は不変）。
  const oppRespondsTTH = !!a.opponentSelects && src.owner === 'opponent';
  return selectOrInteract(cands, count, src.upToCount ?? false, scope, a, undefined, ctx, oppRespondsTTH, { selectionConstraint: src.selectionConstraint });
}

// PLACE_SIGNI_ON_FIELD: cardNums を1枚ずつ場に出す。各カードでゾーン選択が必要なら、残りカードの配置を
// continuation にチェーンして順次解決する（複数枚の場出しでカードが消失しないようにする）。
function execPlaceSigniOnField(a: import('../types/effects').PlaceSigniOnFieldAction, ctx: ExecCtx): ExecResult {
  if (a.cardNums.length === 0) {
    const completed = a.lastProcessedCardsAfter ? { ...ctx, lastProcessedCards: a.lastProcessedCardsAfter } : ctx;
    // 🆕R6-1 I3（2026-09-16）＝**1枚も置けなかった**（満杯・配置制限で全部弾かれた）なら、直後の「そうした場合」を消費する。
    //   🔴選択（対話）をまたいだ配置は `execSequence` の did-it ゲートを通らないので、
    //   「手札から場に出してもよい。そうした場合、カードを１枚引く」が**出せなくても引けていた**（`WX20-034-CB-E1`／`WX20-039-CB-E1`）。
    //   ⚠`applyDirectAction` は置けなかったカードを `lastProcessedCards` から外す＝空なら「1枚も置けなかった」。
    const afterAction = a.afterAction && !a.lastProcessedCardsAfter && (completed.lastProcessedCards ?? []).length === 0
      ? stripLeadingDidItConditional(a.afterAction)
      : a.afterAction;
    return afterAction ? executeAction(afterAction, completed) : done(completed);
  }
  const [head, ...rest] = a.cardNums;
  const placeAction: AddToFieldAction = { type: 'ADD_TO_FIELD', owner: a.owner, ...(a.asDown ? { asDown: a.asDown } : {}),
    ...(a.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
    ...(a.ignoreRise ? { ignoreRise: true } : {}),
    ...(a.gateZoneOnly ? { gateZoneOnly: true } : {}),
    ...(a.opponentSelectsZone ? { opponentSelectsZone: true } : {}) };
  const cont: import('../types/effects').PlaceSigniOnFieldAction = {
    type: 'PLACE_SIGNI_ON_FIELD', owner: a.owner, cardNums: rest,
    ...(a.asDown ? { asDown: a.asDown } : {}),
    ...(a.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
    ...(a.ignoreRise ? { ignoreRise: true } : {}),
    ...(a.gateZoneOnly ? { gateZoneOnly: true } : {}),
    ...(a.afterAction ? { afterAction: a.afterAction } : {}),
    ...(a.lastProcessedCardsAfter ? { lastProcessedCardsAfter: a.lastProcessedCardsAfter } : {}),
    ...(a.opponentSelectsZone ? { opponentSelectsZone: true } : {}),
  };
  const result = applyDirectAction(placeAction, head, ctx);
  if (!result.done) {
    // ゾーン選択待ち: 残りカードの配置を continuation に合成
    const existing = result.pending.continuation;
    result.pending = {
      ...result.pending,
      // ゾーン選択を跨いで lastProcessedCards（この効果で場に出したシグニ）を維持する。
      // applyDirectAction の SELECT_SIGNI_ZONE は placedSoFar を積まないため、ここで補わないと
      // resume 後の afterAction（levelGtLastProcessed 等の動的比較 SEARCH）が直前配置シグニを
      // 参照できず空振りする（WXEX2-28-E3）。head は配置中＝resume 側が末尾に足すので除外。
      ...(result.pending.type === 'SELECT_SIGNI_ZONE'
          && (result.pending as { placedSoFar?: string[] }).placedSoFar === undefined
        ? { placedSoFar: (ctx.lastProcessedCards ?? []).filter(n => n !== head) }
        : {}),
      continuation: existing
        ? ({ type: 'SEQUENCE', steps: [existing, cont] } as SequenceAction)
        : cont,
    };
    return result;
  }
  // 即時配置完了（空きゾーン1つ/空きなし）→ 残りを継続
  // 🆕§5.3 `O-524`＝`lastProcessedCards` も引き継ぐ（空きなしで置けなかったカードは
  //   `applyDirectAction` が外している＝落とすと後続の「場に出さない場合」が偽になる・`WXK02-035-E2`）。
  return executeAction(cont, { ...ctx, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, lastProcessedCards: result.lastProcessedCards ?? ctx.lastProcessedCards, fieldTrashCostCards: result.fieldTrashCostCards ?? ctx.fieldTrashCostCards, trapActivated: result.trapActivated ?? ctx.trapActivated, trapSetOwners: result.trapSetOwners ?? ctx.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? ctx.lastAbilitySource });
}

// 効果によって場に出したシグニの発生源（sourceCardNum）を記録する（出自条件 THIS_CARD_PLACED_BY_CLASS 用・WX26-CP1-048）。
// 通常召喚（sourceCardNum なし）は記録しない。自身の効果による再配置も効果起因として記録する。
function recordPlacedBySource(state: PlayerState, placedInstanceId: string, sourceCardNum?: string): PlayerState {
  if (!sourceCardNum) return state;
  return { ...state, signi_placed_by_source: { ...(state.signi_placed_by_source ?? {}), [placedInstanceId]: sourceCardNum } };
}

function recordNonHandPlacement(state: PlayerState, placedInstanceId: string): PlayerState {
  return {
    ...state,
    signi_played_from_non_hand_this_turn: [
      ...(state.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== placedInstanceId),
      placedInstanceId,
    ],
  };
}

function clearNonHandPlacement(state: PlayerState, placedInstanceId: string): PlayerState {
  return {
    ...state,
    signi_played_from_non_hand_this_turn: (state.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== placedInstanceId),
  };
}

/** 「能力を持たないシグニとして場に出す」配置だけを既存の全能力喪失ストアへ記録する。 */
function markPlacedAbilitiesRemoved(state: PlayerState, cardNum: string, enabled?: boolean): PlayerState {
  if (!enabled || state.abilities_removed?.includes(cardNum)) return state;
  return { ...state, abilities_removed: [...(state.abilities_removed ?? []), cardNum] };
}

/**
 * 配置制限（`deployLimit.ts`）を ExecCtx から評価する。**engine の「シグニを新たに場に出す」全経路で呼ぶこと**。
 * 通常召喚UI／CPU召喚と同じ関数を共有する（旧実装は engine 側だけ判定が無く素通りしていた）。
 */
function deployLimitBlockedFor(
  tgtOwner: Owner, cardNum: string, ctx: ExecCtx, fieldCountAdjust = 0,
  /** 置くゾーン index（分かっている経路だけ渡す）。`OPP_ZONE_PLACEMENT_RESTRICT` の判定に使う（§5.3 `O-94`②）。 */
  zoneIndex?: number,
  /** 「【ライズ】を無視して場に出す」（`WXK08-003-E1` ①）。 */
  ignoreRise?: boolean,
): DeployBlockReason | null {
  const placingIsSelf = tgtOwner === 'self';
  return deployLimitBlockReason({
    placingState: ownerState(tgtOwner, ctx),
    opponentState: placingIsSelf ? ctx.otherState : ctx.ownerState,
    cardNum,
    cardMap: ctx.cardMap,
    effectsMap: ctx.effectsMap,
    contCountCap: placingIsSelf ? ctx.deployCountCapSelf : ctx.deployCountCapOpponent,
    lrigLimit: placingIsSelf ? ctx.lrigLimitSelf : ctx.lrigLimitOpponent,
    isPlacingOwnerTurn: ctx.isOwnerTurn === undefined
      ? undefined
      : (placingIsSelf ? ctx.isOwnerTurn : !ctx.isOwnerTurn),
    fieldCountAdjust,
    zoneIndex,
    ignoreRise,
    // engine 経路＝**効果による配置**。出自は効果元カードの Type で決める（§6.4 O-3 続き487）。
    placementSource: effectPlacementSource(ctx.sourceCardNum, ctx.cardMap),
      placementSourceCardNum: ctx.sourceCardNum,
    placedByOwnEffect: placingIsSelf,
    currentPhase: ctx.currentPhase,
  });
}

/** 🆕2026-12-20＝効果で【ライズ】する置き先のうち、下敷きと入れ替えてリミットに収まるゾーンだけ（`null`＝ライズでない）。 */
function riseZonesWithinLimit(tgtOwner: Owner, cardNum: string, zones: number[] | null, ctx: ExecCtx): number[] | null {
  if (!zones) return zones;
  const self = tgtOwner === 'self';
  return zones.filter(riseZone => signiPlaceableByLimit({
    cardId: cardNum, placing: ownerState(tgtOwner, ctx), opponent: self ? ctx.otherState : ctx.ownerState, cardMap: ctx.cardMap,
    effectsMap: ctx.effectsMap, isPlacingOwnerTurn: ctx.isOwnerTurn === undefined ? undefined : (self ? ctx.isOwnerTurn : !ctx.isOwnerTurn),
    limit: self ? ctx.lrigLimitSelf : ctx.lrigLimitOpponent, riseZone,
  }));
}

/**
 * **ゾーン（トラッシュ／エナ）から取る対象宣言**の候補集め。
 *
 * 🆕**§5.3 `O-96` 第8バッチ（2026-09-02）で切り出した**＝
 * `SELECT_TARGET_ONLY`（対象宣言）と `execAddToField`（実行）が**同一関数を共有**するため。
 * 🔴**宣言時と実行時で候補がズレると「選んだのに出せない」になる**（`O-188` 第1バッチの教訓）＝
 * 片方だけを書き換えない。
 * ⚠**`execTrash` の `ENERGY_CARD` 分岐とは式が同一だが関数は分かれている**（あちらは `isTriggerSource` の
 *   剥がしと「選択UIを出さず直接処理」の分岐を持つ）＝**片方だけフィルタ語彙を足さないこと**。
 */
function zoneTargetCandidates(src: EffectTarget, tgtOwner: Owner, ctx: ExecCtx): string[] {
  const state = ownerState(tgtOwner, ctx);
  const ownerSt = tgtOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = tgtOwner === 'self' ? ctx.otherState : ctx.ownerState;
  const resolvedFilter = resolveDynamicFilter(src.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  if (src.type === 'TRASH_CARD') {
    let cands = movableTrashCandidates(tgtOwner, state, resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'field');
    // thisCardOnly: 「このシグニをトラッシュから場に出す」＝効果元カード自身のみ（トラッシュ自己起動）
    if (src.filter?.thisCardOnly) {
      cands = (ctx.sourceCardNum && state.trash.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
    }
    if (src.fromLeftFieldUnder) {
      const allowed = new Set(ctx.leftFieldUnderCards ?? []);
      cands = cands.filter(n => allowed.has(n));
    }
    return cands;
  }
  if (src.type === 'ENERGY_CARD') {
    // thisCardOnly: 効果元カード自身のみ（「このシグニをエナゾーンから場に出す」＝バニッシュでエナへ
    // 行った自分自身を戻す自己蘇生）。⚠`matchesFilter` は `thisCardOnly` を**黙って無視する**ので
    // `energyCandidates` の結果には効かない＝ここで絞らないと**エナのどのシグニでも出せる過剰実行**になる。
    // TRASH_CARD 分岐・`execTransferToHand` の ENERGY_CARD 分岐と同じ規約。
    if (src.filter?.thisCardOnly) {
      return (ctx.sourceCardNum && state.energy.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
    }
    return energyCandidatesForOwner(src.owner, state, resolvedFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones);
  }
  // 🆕**§5.3 `O-220` 第5バッチ（2026-09-02）＝ルリグトラッシュ**
  //   （「あなたのルリグトラッシュから〈修飾〉１枚を**対象とし**、〈任意コスト〉して**もよい**。
  //     **そうした場合、それを**ルリグデッキに加える」＝`WX11-037-E2` / `WXK01-043-E2`）。
  // ⚠**`execTransferToDeck` の `LRIG_TRASH_CARD` 分岐と同一の候補式**（宣言時と実行時で
  //   候補がズレると「選んだのに動かない」になる＝`TRASH_CARD`／`ENERGY_CARD` と同じ規約）。
  if (src.type === 'LRIG_TRASH_CARD') {
    // 🆕§5.3 `O-485`（2026-09-16）＝「場以外のあなたの領域にあるカードは対戦相手の効果によって移動しない」。
    //   ⚠**候補0で表す**（`movableTrashCandidates` と同じ規約＝盤面を巻き戻さない）。
    if (oppZoneMoveBlocked('lrig_trash', tgtOwner, ctx)) return [];
    // 🔴2026-12-04（`O-578`・ユーザー裁定＝読みA）＝**使用中のアーツは解決が終わるまでルリグトラッシュに無い**。
    //   実機の `performArts` は効果を積む前にアーツをルリグトラッシュへ置くので、外さないと《ステアード・サルベージ》（`PR-380`）が
    //   「ルリグトラッシュから…アーツ…をルリグデッキに加える」で**自分自身を戻せた**（リコレクトの数え方＝`RECOLLECT_GATE` と同じ扱い）。
    const inUseArts = tgtOwner === 'self' && ctx.sourceCardNum && !resolvedFilter?.thisCardOnly
      && cardOf(ctx.cardMap, ctx.sourceCardNum)?.Type === 'アーツ' ? ctx.sourceCardNum : undefined;
    return (state.lrig_trash ?? []).filter(n => n !== inUseArts && matchesFilter(ctx.cardMap.get(n), resolvedFilter));
  }
  return [];
}

function execAddToField(a: AddToFieldAction, ctx: ExecCtx): ExecResult {
  const tgtOwner = a.owner;
  const src = a.source;

  // BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT: シグニ効果による自フィールドへのシグニ配置をブロック
  if (tgtOwner === 'self' && ctx.signiFieldPlaceByEffectBlocked) {
    const srcCard = ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum) : undefined;
    if (isSigniCard(srcCard)) {
      return done(addLog(ctx, 'シグニ効果によるシグニ配置がブロックされた（CONT効果）'));
    }
  }

  // ゲーム外からトークン生成（cardName指定時）
  if (!src && a.cardName) {
    const state = ownerState(tgtOwner, ctx);
    if (!state.field.signi.some(z => !z || z.length === 0)) {
      return done(addLog(ctx, `空きシグニゾーンなし（${a.cardName}配置不可）`));
    }
    // 配置制限（「シグニをN体までしか場に出せない」）。⚠ゾーン選択UIを出す**前**に弾く。
    {
      const blocked = deployLimitBlockedFor(tgtOwner, a.cardName, ctx);
      if (blocked) return done(addLog(ctx, deployLimitLogMessage(blocked, a.cardName)));
    }
    // a.cardName は原文の《CardName》。InstanceMap は CardNum でカードデータを引くため、
    // クラフト/トークンの CardName を CardNum に解決してインスタンスの基底にする
    // （未解決だと能力・パワーが付かない空トークンになる）。
    let tokenBase = a.cardName;
    if (!ctx.cardMap.has(a.cardName)) {
      // 全角英数・表意空白を半角化して照合（原文《ＺＥＲＯ》とトークン名 "ZERO" の幅差を吸収）
      const norm = (s: string) => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
      const want = norm(a.cardName);
      for (const [num, cd] of ctx.cardMap) {
        if (norm(cd.CardName ?? '') === want && (cd.Type ?? '').includes('クラフト')) { tokenBase = getCardNum(num); break; }
      }
      // クラフト型が見つからなければ CardName 一致のみで解決
      if (tokenBase === a.cardName) {
        for (const [num, cd] of ctx.cardMap) {
          if (norm(cd.CardName ?? '') === want) { tokenBase = getCardNum(num); break; }
        }
      }
    }
    // 個体番号は両者の盤面のどこにも無い番号（除外ゾーンを含む＝`freshTokenInstanceId` の1本）。
    const instanceId = freshTokenInstanceId(tokenBase, ctx.ownerState, ctx.otherState);
    const signi = [...state.field.signi] as (string[] | null)[];
    const emptyZones = signi.map((z, i) => ({ i, empty: !z || z.length === 0 })).filter(x => x.empty);
    if (emptyZones.length >= 2) {
      return needsInteraction(ctx, {
        type: 'SELECT_SIGNI_ZONE',
        cardNum: instanceId,
        owner: tgtOwner === 'opponent' ? 'opponent' : 'self',
        fromNonHand: true,
        ...(a.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
      });
    }
    signi[emptyZones[0].i] = [instanceId];
    const newS: PlayerState = markPlacedAbilitiesRemoved(
      recordNonHandPlacement({ ...state, field: { ...state.field, signi } }, instanceId),
      instanceId,
      a.abilitiesRemoved,
    );
    const cardLabel = ctx.cardMap.get(instanceId)?.CardName ?? a.cardName;
    return done(addLog(setOwnerState(tgtOwner, newS, ctx),
      `${cardLabel}をゾーン${emptyZones[0].i + 1}に場に出す（ゲーム外から）`));
  }

  // source
  if (!src) {
    const state = ownerState(tgtOwner, ctx);
    if (state.deck.length === 0) return done(ctx);
    // 空きゾーンがなければスキップ
    if (!state.field.signi.some(z => !z || z.length === 0)) {
      return done(addLog(ctx, `空きシグニゾーンがないため${logCardLabel(ctx, state.deck[0], 'デッキの一番上のカード')}を場に出せない`));
    }
    const cardNum = state.deck[0];
    // 配置制限（「シグニをN体までしか場に出せない」）。⚠ゾーン選択UI／任意選択を出す**前**に弾く。
    {
      const blocked = deployLimitBlockedFor(tgtOwner, cardNum, ctx);
      if (blocked) {
        return done(addLog(ctx, deployLimitLogMessage(
          blocked, cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum)));
      }
    }
    // optional:「場に出してもよい」＝出す/出さないを選択（デッキトップ公開後の任意配置。WDK16-13/WXK08-033）。
    // 出す側は optional を落として同アクションへ再入し、下の SELECT_ZONE 分岐で配置する。
    if (a.optional) {
      const placeAct = { ...a, optional: false } as AddToFieldAction;
      const cardLbl = cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum;
      return needsInteraction(ctx, {
        type: 'CHOOSE', count: 1, options: [
          { id: 'place', label: `${cardLbl}を場に出す`, action: placeAct as EffectAction, available: true },
          { id: 'skip', label: '場に出さない', action: { type: 'SEQUENCE', steps: [] } as EffectAction, available: true },
        ],
      });
    }
    const newS: PlayerState = { ...state, deck: state.deck.slice(1) };
    const newCtx = setOwnerState(tgtOwner, newS, ctx);
    return needsInteraction(newCtx, {
      type: 'SELECT_ZONE',
      cardNum,
      owner: tgtOwner === 'opponent' ? 'opponent' : 'self',
      ...(a.abilitiesRemoved ? { abilitiesRemoved: true } : {}),
    });
  }

  const state = ownerState(tgtOwner, ctx);
  let cands: string[];
  let scope: TargetScope;

  const addToFieldOwnerSt = tgtOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const addToFieldOtherSt = tgtOwner === 'self' ? ctx.otherState : ctx.ownerState;
  if (src.type === 'TRASH_CARD') {
    cands = zoneTargetCandidates(src, tgtOwner, ctx);
    if (a.targetsTriggerSource) {
      const triggering = ctx.triggeringCardNum;
      cands = triggering && state.trash.includes(triggering) ? cands.filter(n => n === triggering) : [];
    }
    scope = tgtOwner === 'self' ? 'self_trash' : 'opp_trash';
  } else if (src.type === 'ENERGY_CARD') {
    cands = zoneTargetCandidates(src, tgtOwner, ctx);
    if (a.targetsTriggerSource) {
      cands = ctx.triggeringCardNum && state.energy.includes(ctx.triggeringCardNum) ? [ctx.triggeringCardNum] : [];
    }
    scope = tgtOwner === 'self' ? 'self_energy' : 'opp_energy';
  } else if (src.type === 'HAND_CARD') {
    // 「直前に戻したシグニ以下のレベル」等の動的フィルタは、場・デッキだけでなく
    // 相手手札から場に出す候補にも同じ resolver を通す。
    const resolvedHandFilter = resolveDynamicFilter(src.filter, addToFieldOwnerSt, ctx.cardMap, addToFieldOtherSt,
      ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    cands = handCandidates(state, resolvedHandFilter, ctx.cardMap, ctx.treatAsClassAllZones);
    scope = tgtOwner === 'self' ? 'self_hand' : 'opp_hand';
  } else if (src.type === 'DECK_CARD') {
    // 「デッキの一番上を見る。それが〈filter〉の場合、場に出してもよい」（G141）。
    // デッキ上から count 枚を対象に filter で絞る。一致しなければ候補なし＝何も起きない。
    const resolvedFilter = resolveDynamicFilter(src.filter, addToFieldOwnerSt, ctx.cardMap, addToFieldOtherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    const topCount = src.count === 'ALL' ? state.deck.length : resolveCountRef(src.count, ctx, src.countFromZone);
    const pool = state.deck.slice(0, topCount);
    cands = pool.filter(n => matchesFilter(ctx.cardMap.get(n), resolvedFilter, undefined, undefined, ctx.treatAsClassAllZones));
    // 配置は applyDirectAction(ADD_TO_FIELD) が所在（デッキ）を問わず除去・配置する。scope はUI表示用の近似。
    scope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  } else if (src.type === 'CHECK_CARD') {
    // 🆕**チェックゾーンから場へ**（§5.3 `O-60` 第43バッチ・`WXK02-035-E2`
    //   「デッキの一番下のカードをチェックゾーンに置く。**それがシグニの場合、それを場に出してもよい**」）。
    // ⚠候補は `checkZoneCards()`＝`field.check`（バースト確認中の1枚）＋`field.check_rest`。
    // 🔴**抜き先を `applyToField` にも足すこと**＝足さないと**チェックゾーンに残ったまま場にも出る**
    //   （＝ターン終了時のチェックゾーン一掃で、場に出したはずのカードがトラッシュへ行く複製バグ）。
    const resolvedCheckFilter = resolveDynamicFilter(src.filter, addToFieldOwnerSt, ctx.cardMap, addToFieldOtherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    cands = checkZoneCards(state).filter(n => matchesFilter(cardOf(ctx.cardMap, n), resolvedCheckFilter, undefined, undefined, ctx.treatAsClassAllZones));
    scope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  } else {
    return done(ctx);
  }

  // 🆕**任意コストの前に宣言した対象だけを場に出す**（§5.3 `O-96` 第8バッチ）。
  // ⚠**`TRASH_CARD` / `ENERGY_CARD` の候補を作った後**でしか効かない（`DECK_CARD` は「デッキの上から
  //   N枚を見て」の別文型で、対象宣言を跨がない）。
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  // §5.3 `O-357`＝直前にチェックゾーンへ置いた「それ」だけを任意配置の候補にする。
  // check_rest に以前から別札があっても、同じ効果の先頭ステップが記録した個体ID以外は選べない。
  if (a.targetsLastProcessed) cands = cands.filter(n => (ctx.lastProcessedCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));

  // 場に出す：空きゾーンに配置（呼び出し元が担当できないため自動的に最初の空きへ）
  const srcDefined = src!;
  function applyToField(selected: string[], c: ExecCtx): ExecCtx {
    let cur = c;
    const placed: string[] = [];
    for (const n of selected) {
      const s = ownerState(tgtOwner, cur);
      // 空きゾーンがない場合は移動させずスキップ（カード消失防止）
      // 🆕§5.3 `O-94`②＝**そのゾーンに置けない**制限（「中央にレベルN以上は置けない」）を避けて空きを選ぶ。
      //   🔴旧は無条件に「最初の空き」へ置いていたので、効果配置だけがゾーン制限を素通りしていた。
      // 🆕2026-12-04＝【ライズ】は条件を満たすシグニの上（公式FAQ `WX15-005`）。
      const riseZonesA = a.ignoreRise ? null : riseZonesWithinLimit(tgtOwner, n, riseDestZonesForEffect(n, s, cur.cardMap), cur);
      const emptyZones = riseZonesA ?? s.field.signi
        .map((z, zi) => ((!z || z.length === 0) ? zi : -1)).filter(zi => zi >= 0);
      const placeZone = emptyZones.find(zi => !deployLimitBlockedFor(tgtOwner, n, cur, 0, zi, a.ignoreRise));
      if (riseZonesA && riseZonesA.length === 0) {
        cur = addLog(cur, `ライズの条件を満たすシグニがないため${logCardLabel(cur, n)}を場に出せない`);
        continue;
      }
      if (emptyZones.length === 0) {
        cur = addLog(cur, '空きシグニゾーンがないため場に出せない');
        continue;
      }
      // 配置制限は**1枚ごとに**評価する（複数枚配置は場のシグニ数が増えながら進むため、
      // まとめて1回だけ見ると上限を跨いで置けてしまう）。
      const blockedDL = deployLimitBlockedFor(tgtOwner, n, cur, 0, placeZone, a.ignoreRise);
      if (blockedDL) {
        cur = addLog(cur, deployLimitLogMessage(blockedDL, logCardLabel(ctx, n)));
        continue;
      }
      let newS = { ...s };
      if (srcDefined.type === 'TRASH_CARD') {
        // THIS_CARD_FROM_TRASH 用に「トラッシュから出た」インスタンスを記録（直後の【出】効果が参照）
        newS = { ...newS, trash: newS.trash.filter(x => x !== n),
          signi_played_from_trash: [...(newS.signi_played_from_trash ?? []), n] };
        newS = recordNonHandPlacement(newS, n);
      } else if (srcDefined.type === 'DECK_CARD') {
        newS = { ...newS, deck: newS.deck.filter(x => x !== n),
          signi_played_from_deck: [...(newS.signi_played_from_deck ?? []), n],
          signi_played_from_trash: (newS.signi_played_from_trash ?? []).filter(x => x !== n) };
        newS = recordNonHandPlacement(newS, n);
      } else if (srcDefined.type === 'ENERGY_CARD') {
        newS = { ...newS, energy: newS.energy.filter(x => x !== n),
          signi_played_from_trash: (newS.signi_played_from_trash ?? []).filter(x => x !== n) };
        newS = recordNonHandPlacement(newS, n);
      } else if (srcDefined.type === 'HAND_CARD') {
        newS = { ...newS, hand: newS.hand.filter(x => x !== n),
          signi_played_from_trash: (newS.signi_played_from_trash ?? []).filter(x => x !== n) };
        newS = clearNonHandPlacement(newS, n);
      } else if (srcDefined.type === 'CHECK_CARD') {
        // 🆕§5.3 `O-60` 第43バッチ＝**チェックゾーンから抜く**（どちらのスロットに居たかで抜き方が違う）。
        //   ⚠抜き忘れると `clearTurnEndScopedState` が**場に出したカードをターン終了時にトラッシュへ送る**。
        newS = newS.field.check === n
          ? { ...newS, field: { ...newS.field, check: null } }
          : { ...newS, field: { ...newS.field, check_rest: (newS.field.check_rest ?? []).filter(x => x !== n) } };
        newS = recordNonHandPlacement(newS, n);
      }
      // 空きゾーンに配置（ゾーン制限に掛からない空きを上で選んである）
      const signi = [...newS.field.signi] as (string[] | null)[];
      const emptyIdx = placeZone ?? (riseZonesA ? riseZonesA[0] : signi.findIndex(z => !z || z.length === 0));
      // 🆕§5.3 `O-584`＝複合条件のライズ＝この自動配置では下に置くシグニ・材料も決定論で選ぶ（`autoRisePlan`）。
      const risePlanA = riseZonesA ? autoRisePlan(newS, n, emptyIdx, cur.cardMap) : null;
      const riseReqA = riseZonesA ? riseRequirementOfCard(n, cur.cardMap) : 'none';
      if (riseZonesA && riseReqA && riseReqA !== 'none' && !isSimpleRise(riseReqA)) {
        if (!risePlanA) { cur = addLog(cur, `ライズの条件を満たせないため${logCardLabel(cur, n)}を場に出せない`); continue; }
        newS = placeRiseComplex(newS, emptyIdx, n, risePlanA.fieldZones, risePlanA.materials);
      } else if (riseZonesA) newS = placeRiseOnto(newS, emptyIdx, n);
      else {
        if (emptyIdx >= 0) signi[emptyIdx] = [n];
        newS = { ...newS, field: { ...newS.field, signi } };
      }
      newS = markPlacedAbilitiesRemoved(newS, n, a.abilitiesRemoved);
      // 出自記録: この配置が効果起因（sourceCardNum あり・自身の再配置でない）なら発生源を記録（WX26-CP1-048）。
      newS = recordPlacedBySource(newS, n, ctx.sourceCardNum);
      // ダウン状態で場に出す（ミズフウセン等「ダウン状態で場に出してもよい」）
      if (a.asDown && emptyIdx >= 0) {
        const newDown = [...(newS.field.signi_down ?? [false, false, false])] as boolean[];
        newDown[emptyIdx] = true;
        newS = { ...newS, field: { ...newS.field, signi_down: newDown } };
      }
      cur = addLog(setOwnerState(tgtOwner, newS, cur),
        `${cur.cardMap.get(n)?.CardName ?? n}をフィールドに出す`);
      placed.push(n);
    }
    return { ...cur, lastProcessedCards: placed };
  }

  // 🆕**焼き込み済みの対象は選択UIを開かずに即適用する**（§5.3 `O-96` 第8バッチ・実機 `V-130`）。
  // 🔴これが無いと**払ったのに対象をもう一度選ばされる**＝原文では支払いより前に対象が確定しているのに
  //   支払い後にもう一度同じ札を選ばせる画面が出る（`execGrantKeyword` が第6バッチで踏んだのと同じ形）。
  //   ⚠**golden は全緑のまま通る**（構造だけ見ていて UI の再プロンプトを観測できない）＝実機だけが捕まえる。
  if (a.fixedCardNums?.length) {
    return cands.length > 0 ? done(applyToField(cands, ctx)) : done({ ...ctx, lastProcessedCards: [] });
  }
  // 「捨てたそのカードを場に出す」等は対象選択を挟まない。triggeringCardNum で1枚に絞った
  // 既存の targetsTriggerSource を、そのまま即時配置の合図としても消費する。
  if (a.targetsTriggerSource && src.type === 'TRASH_CARD') {
    return cands.length > 0 ? done(applyToField(cands, ctx)) : done({ ...ctx, lastProcessedCards: [] });
  }
  // 選べる上限は空きゾーンの数（ライズはシグニの上にも出せるので3）。
  const placeableMax = cands.some(n => (riseRequirementOfCard(n, ctx.cardMap) ?? 'none') !== 'none') ? 3
    : state.field.signi.filter(z => !z || z.length === 0).length;
  if (src.count === 'ALL' && src.upToCount && cands.length > 0 && placeableMax === 0) {
    return done({ ...addLog(ctx, '空きシグニゾーンがないため場に出せない'), lastProcessedCards: [] });
  }
  const count = src.count === 'ALL' ? (src.upToCount ? Math.min(cands.length, placeableMax) : cands.length)
    : resolveCountRef(src.count, ctx, src.countFromZone);
  // 🔴2026-12-24＝「好きな枚数場に出す」（`upToCount`）は選ばせる（`WX20-Re20`②・`WXDi-P10-004`①）。旧＝選ばせずに全部出していた。
  if (src.count === 'ALL' && !src.upToCount) return done(applyToField(cands, ctx));
  // a.optional:「場に出してもよい」→ 出す/出さないを選択可能にする（src.upToCount と同様に任意化）
  // 🆕§5.3 `O-309`②＝「対戦相手は手札からシグニ１枚を場に出してもよい」は**相手が自分の手札から選ぶ**（`opponentSelects`）。
  // 🆕§5.3 `O-365`（2026-09-14）＝**トラッシュ発も同じ**＝「各プレイヤーは自分のトラッシュからシグニを３枚まで
  //   対象とし、それらを場に出す」の相手側（`WX07-017-E1`）。`HAND_CARD` 限定だったのは
  //   `O-309` 当時それしか居なかったからで、**限定に意味は無かった**。
  // 🔴**旗のゲートは外さない**＝これが対照を守っている。`WXEX2-50-E3`
  //   「**対戦相手のトラッシュから**シグニ１枚を対象とし、それを対戦相手の場に出す」は
  //   主語が「対戦相手は」ではない＝**使用者が選ぶのが正しい**ので、旗を持たず従来どおり据え置かれる。
  //   ⇒ `srcDefined.owner === 'opponent'` だけで判定するように「広げて」はいけない。
  // 🆕§5.3 `O-386`（2026-09-15）＝**`ENERGY_CARD` は持ち主を問わない**＝
  //   `PR-242-E1`②「**あなたの**エナゾーンから**対戦相手の選んだ**シグニ１枚を場に出す」は
  //   選ぶ主体（相手）と札の持ち主（自分）が別。🔑**旗そのものが対照を守っている**
  //   （`opponentSelects` は原文が「対戦相手が選ぶ」と書いた効果にしか立たない）ので、
  //   持ち主ではなく**旗＋型**で判定する。⚠`HAND_CARD` / `TRASH_CARD` 側の持ち主条件は据置
  //   （`WXEX2-50-E3`「対戦相手のトラッシュから〜それを対戦相手の場に出す」＝使用者が選ぶ、を守る）。
  const oppPicksAF = !!a.opponentSelects
    && ((srcDefined.owner === 'opponent' && (srcDefined.type === 'HAND_CARD' || srcDefined.type === 'TRASH_CARD'))
      || srcDefined.type === 'ENERGY_CARD');
  // 🔴2026-12-24（公式FAQ `WXDi-P09-030`）＝手札は非公開なので、条件に合うシグニを持っていても**出さないことを選べる**。
  //   旧＝「手札からシグニ１枚を場に出す」で必ず1枚出させられていた（同じ文型の全カードに効く）。
  const hiddenPickAF = srcDefined.type === 'HAND_CARD' && !a.targetsStored;
  return selectOrInteract(cands, count, (a.optional ?? false) || (src.upToCount ?? false) || hiddenPickAF, scope, a, undefined, ctx, oppPicksAF, { selectionConstraint: src.selectionConstraint });
}

function execAddToLife(a: AddToLifeAction, ctx: ExecCtx): ExecResult {
  // last_processed_count: 「トラッシュに置いたシグニ1体につき…ライフクロスに加える」→ 直前にトラッシュした枚数
  const count = resolveCountRef(a.count, ctx);
  if (count <= 0) return done(ctx);
  const state = ownerState(a.owner, ctx);
  if (a.fromField) {
    const target = a.target ?? { type: 'SIGNI', owner: a.owner, count: 1 };
    const targetState = ownerState(target.owner, ctx);
    let cands = fieldCandidates(targetState, target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(targetState, ctx));
    cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    // ⚠場の持ち主（target.owner）とライフクロスの持ち主（a.owner）は別人でありうる。
    // 「対戦相手のシグニ１体を対象とし…それをライフクロスに加える」（WX24-P4-045）＝原文が
    // 加える先を修飾しない場合は**効果の使用者**のライフクロス（CSV 全文調査で、相手のライフに
    // 加える文型は必ず「対戦相手は/対戦相手の…」と明示される）。両者を同一視すると相手に
    // ライフを与えてしまう＝真逆の効果になる。
    const moveToLife = (selected: string[], c: ExecCtx): ExecCtx => {
      let cur = c;
      const moved: string[] = [];
      for (const n of selected) {
        const fromState = ownerState(target.owner, cur);
        if (!fieldSigniStacks(fromState).some(stack => stack?.at(-1) === n)) continue;
        cur = setOwnerState(target.owner, removeFromField(n, fromState), cur);
        const lifeState = ownerState(a.owner, cur);
        cur = setOwnerState(a.owner, { ...lifeState, life_cloth: [...lifeState.life_cloth, n] }, cur);
        moved.push(n);
      }
      return addLog(
        { ...cur, lastProcessedCards: moved },
        `${moved.length}枚を場から${a.owner === 'opponent' ? '対戦相手の' : ''}ライフクロスへ`,
      );
    };
    if (a.targetsStored || target.count === 'ALL') {
      const take = target.count === 'ALL' ? cands : cands.slice(0, count);
      return done(moveToLife(take, ctx));
    }
    return selectOrInteract(cands, count, target.upToCount ?? false,
      target.owner === 'opponent' ? 'opp_field' : 'self_field', a, undefined, ctx, !!a.opponentSelects);
  }
  if (a.fromTrash) {
    // ⚠`a.filter` を渡さないと**トラッシュのどのカードでもライフに置ける過剰実行**になる
    //   （原文は必ず「【ライフバースト】を持たないカード」「＜龍獣＞のシグニ」等で絞る）。
    const cands = movableTrashCandidates(a.owner ?? 'self', state, a.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones);
    if (cands.length === 0) return done(addLog(ctx, 'トラッシュがないためライフクロスに加えられない'));
    const scope: TargetScope = a.owner === 'self' ? 'self_trash' : 'opp_trash';
    return selectOrInteract(cands, count, false, scope, a, undefined, ctx, !!a.opponentSelects);
  }
  if (a.fromEnergy) {
    // 「このシグニを**エナゾーンから**ライフクロスに加える」（`WXDi-P08-038`＝バニッシュでエナへ行った
    // 自分自身を戻す）。⚠`fromTop` に落とすと**デッキの一番上**が乗って自分自身はエナに残る＝別物。
    // thisCardOnly は `matchesFilter` が黙って無視するので、ここで剥がして候補を自分自身に絞る
    // （`execAddToField`／`execTransferToHand` の ENERGY_CARD 分岐と同じ規約）。
    let energyFilter = a.filter;
    let selfOnly = false;
    if (energyFilter?.thisCardOnly) {
      const { thisCardOnly: _t, ...rest } = energyFilter;
      energyFilter = Object.keys(rest).length > 0 ? rest : undefined;
      selfOnly = true;
    }
    let cands = energyCandidatesForOwner(a.owner, state, energyFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones);
    if (selfOnly) cands = (ctx.sourceCardNum && state.energy.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
    if (cands.length === 0) return done({ ...addLog(ctx, 'エナゾーンに該当カードがないためライフクロスに加えられない'), lastProcessedCards: [] });
    // thisCardOnly＝選ぶ余地が無いので選択UIを出さず即適用（`execTransferToHand` の TRASH_CARD 側と同規約）
    if (selfOnly) {
      const num = cands[0];
      const newE: PlayerState = {
        ...state,
        energy: state.energy.filter(x => x !== num),
        life_cloth: [...state.life_cloth, num],
      };
      return done(addLog({ ...setOwnerState(a.owner, newE, ctx), lastProcessedCards: [num] },
        `${cardOf(ctx.cardMap, num)?.CardName ?? num}をエナゾーンからライフクロスに追加`));
    }
    const scope: TargetScope = a.owner === 'self' ? 'self_energy' : 'opp_energy';
    return selectOrInteract(cands, count, false, scope, a, undefined, ctx, !!a.opponentSelects);
  }
  if (a.fromHand) {
    // 手札から1枚選んでライフクロスに追加
    const cands = handCandidates(state, undefined, ctx.cardMap, ctx.treatAsClassAllZones);
    if (cands.length === 0) return done(addLog(ctx, '手札がないためライフクロスに加えられない'));
    const scope: TargetScope = a.owner === 'self' ? 'self_hand' : 'opp_hand';
    return selectOrInteract(cands, count, a.upToCount ?? false, scope, a, undefined, ctx);
  }
  if (a.fromBottom) {
    // 「デッキの**一番下**のカードをライフクロスに加える」（`WXK03-066`）。
    // ⚠一番上と同一視すると**別のカードがライフに乗る**（デッキ構築上は別札＝盤面が変わる）。
    if (state.deck.length === 0) return done(ctx);
    const tookB = state.deck.slice(Math.max(0, state.deck.length - count));
    const newB: PlayerState = {
      ...state,
      deck: state.deck.slice(0, Math.max(0, state.deck.length - count)),
      life_cloth: [...state.life_cloth, ...tookB],
    };
    return done(addLog(setOwnerState(a.owner, newB, ctx), `デッキの一番下${tookB.length}枚をライフクロスに追加`));
  }
  if (!a.fromTop) return done(ctx);
  const took = state.deck.slice(0, count);
  const newS: PlayerState = {
    ...state,
    deck: state.deck.slice(count),
    life_cloth: [...state.life_cloth, ...took],
  };
  return done(addLog(setOwnerState(a.owner, newS, ctx), `デッキトップ${took.length}枚をライフクロスに追加`));
}

function applyFreezeToFieldCard(a: FreezeAction, cardNum: string, own: Owner, ctx: ExecCtx): ExecCtx {
  const state = ownerState(own, ctx);
  const name = cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum;
  const fieldPatch: Partial<PlayerState['field']> = {};

  if (state.field.lrig.at(-1) === cardNum) {
    fieldPatch.lrig_frozen = true;
    if (a.down) fieldPatch.lrig_down = true;
  } else if (state.field.assist_lrig_l?.at(-1) === cardNum) {
    fieldPatch.assist_lrig_l_frozen = true;
    if (a.down) fieldPatch.assist_lrig_l_down = true;
  } else if (state.field.assist_lrig_r?.at(-1) === cardNum) {
    fieldPatch.assist_lrig_r_frozen = true;
    if (a.down) fieldPatch.assist_lrig_r_down = true;
  } else if (state.field.cheer === cardNum) {
    // 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニも凍結できる（凍結はシグニの状態＝`cheer_frozen`）。
    fieldPatch.cheer_frozen = true;
    if (a.down) fieldPatch.cheer_down = true;
  } else {
    const zoneIdx = state.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
    if (zoneIdx < 0) return ctx;
    const frozen = [...(state.field.signi_frozen ?? [false, false, false])] as boolean[];
    frozen[zoneIdx] = true;
    fieldPatch.signi_frozen = frozen;
    if (a.down) {
      const down = [...(state.field.signi_down ?? [false, false, false])] as boolean[];
      down[zoneIdx] = true;
      fieldPatch.signi_down = down;
    }
  }

  const next = { ...state, field: { ...state.field, ...fieldPatch } };
  return addLog(setOwnerState(own, next, ctx), `${name}を${a.down ? 'ダウンしてフリーズ' : 'フリーズ'}`);
}

function execFreeze(a: FreezeAction, ctx: ExecCtx): ExecResult {
  a = withResolvedTargetFilter(a, ctx);
  if (a.assistLrigOnly) {
    const tgtOwner = a.target.owner === 'any' ? 'opponent' : a.target.owner as Owner;
    const state = ownerState(tgtOwner, ctx);
    let cands = [state.field.assist_lrig_l?.at(-1), state.field.assist_lrig_r?.at(-1)]
      .filter((num): num is string => !!num);
    if (tgtOwner === 'opponent' && ctx.otherEffectImmuneNums?.size) {
      cands = cands.filter(num => !ctx.otherEffectImmuneNums!.has(num));
    }
    if (tgtOwner === 'self' && ctx.ownEffectImmuneNums?.size) {
      cands = cands.filter(num => !ctx.ownEffectImmuneNums!.has(num));
    }
    if (cands.length === 0) return done(ctx);
    if (a.target.count === 'ALL') {
      let cur = ctx;
      for (const num of cands) cur = applyFreezeToFieldCard(a, num, tgtOwner, cur);
      return done({ ...cur, lastProcessedCards: cands });
    }
    return selectOrInteract(cands, resolveNum(a.target.count), a.target.upToCount ?? false,
      tgtOwner === 'self' ? 'self_field' : 'opp_field', a, undefined, ctx);
  }
  // CENTER_LRIG_OR_SIGNI + ALL: センター／左右アシストの各トップと全シグニを同じ候補集合で解決する。
  // 「すべてのルリグとシグニ」（WXDi-P16-005）は LRIG(センター固定)+SIGNI の2段では
  // アシストが永久に対象外になるため、既存の複合対象型をこの action でも実装する。
  if (a.target.type === 'CENTER_LRIG_OR_SIGNI') {
    const tgtOwner = a.target.owner === 'any' ? 'opponent' : a.target.owner as Owner;
    const state = ownerState(tgtOwner, ctx);
    const lrigs = lrigZoneTops(state.field).filter((num): num is string => !!num);
    const signis = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    let cands = [...lrigs, ...signis];
    if (tgtOwner === 'opponent' && ctx.otherEffectImmuneNums?.size) {
      cands = cands.filter(num => !ctx.otherEffectImmuneNums!.has(num));
    }
    // 🆕§5.3 `O-284`＝自分側の完全効果耐性。
    if (tgtOwner === 'self' && ctx.ownEffectImmuneNums?.size) {
      cands = cands.filter(num => !ctx.ownEffectImmuneNums!.has(num));
    }
    if (cands.length === 0) return done(ctx);
    if (a.target.count === 'ALL') {
      let cur = ctx;
      for (const num of cands) cur = applyFreezeToFieldCard(a, num, tgtOwner, cur);
      return done({ ...cur, lastProcessedCards: cands });
    }
    const count = resolveNum(a.target.count);
    const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
    return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: a.target.selectionConstraint });
  }
  // LRIG 対象（「対戦相手のセンタールリグ1体を対象とし、それを凍結する」WX17-020③）。
  // `lrig_frozen` は PlayerState/UI/BattleScreen 側に既にあり（アップフェイズでアップしない）、
  // STUB からは設定されていたが FREEZE アクションが LRIG 対象を扱っていなかった＝execDown の LRIG 分岐と同型で対応する。
  if (a.target.type === 'LRIG') {
    const lstate = ownerState(a.target.owner, ctx);
    const lrigTopId = lstate.field.lrig?.at(-1);
    if (a.target.owner === 'opponent' && lrigTopId && ctx.otherEffectImmuneNums?.has(lrigTopId)) {
      return done(addLog(ctx, 'センタールリグは効果を受けない（凍結無効）'));
    }
    // 🆕§5.3 `O-284`＝自分側のセンタールリグも `sourceOwner:'any'` の耐性で守る。
    if (a.target.owner === 'self' && lrigTopId && ctx.ownEffectImmuneNums?.has(lrigTopId)) {
      return done(addLog(ctx, 'センタールリグは効果を受けない（凍結無効）'));
    }
    if (!lrigTopId) return done(ctx);
    return done(applyFreezeToFieldCard(a, lrigTopId, a.target.owner as Owner, ctx));
  }
  // owner:'any'＋isTriggerSource（「シグニ1体がダウン状態になったとき、そのシグニを凍結する」WXK11-015-E3＝
  // triggerScope:any でトリガー元がどちらの場かは実行時に決まる）: トリガー元の所在側を特定してから通常経路へ。
  // 所在不明（既に場を離れた等）なら no-op。
  if (a.target.owner === 'any' && a.target.filter?.isTriggerSource) {
    const trigNum = ctx.triggeringCardNum;
    const side: Owner | null = !trigNum ? null
      : fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === trigNum) ? 'self'
      : fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === trigNum) ? 'opponent' : null;
    if (!side) return done(ctx);
    return execFreeze({ ...a, target: { ...a.target, owner: side } }, ctx);
  }
  // isTriggerSource: トリガー元カード（ctx.triggeringCardNum＝アタッカー等）のみを対象（「アタックしたそのシグニ」WX04-082-E1）
  let freezeFilter = a.target.filter;
  let triggerRestrictFZ: string[] | null = null;
  if (freezeFilter?.isTriggerSource) {
    const { isTriggerSource: _ts, ...rest } = freezeFilter;
    freezeFilter = rest;
    triggerRestrictFZ = ctx.triggeringCardNum ? [ctx.triggeringCardNum] : [];
  }
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドから候補を集める（タスク12(lii)）
  const { cands: rawCands, scope } = fieldCandidatesByOwner(a.target.owner, freezeFilter, ctx);
  let cands = rawCands;
  if (triggerRestrictFZ !== null) cands = cands.filter(n => triggerRestrictFZ!.includes(n));
  // targetsStored: 先行の SELECT_TARGET_ONLY で固定した対象だけに絞る（「それを凍結する」。タスク12(lxiv)）
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  // 🆕`fixedCardNums`＝支払いインタラクションを跨いで焼き込まれた同一対象（§5.3 `O-96` 第6バッチ）。
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  // 完全効果耐性: 相手の凍結効果は耐性シグニに無効
  if (a.target.owner === 'opponent' && ctx.otherEffectImmuneNums?.size) {
    cands = cands.filter(n => !ctx.otherEffectImmuneNums!.has(n));
  }
  // 🆕§5.3 `O-284`＝自分側の完全効果耐性。
  if (a.target.owner === 'self' && ctx.ownEffectImmuneNums?.size) {
    cands = cands.filter(n => !ctx.ownEffectImmuneNums!.has(n));
  }
  function applyFreeze(selected: string[], c: ExecCtx): ExecCtx {
    let cur = c;
    for (const num of selected) {
      const own: Owner = a.target.owner === 'any' ? sideOfFieldCard(num, cur) : a.target.owner;
      cur = applyFreezeToFieldCard(a, num, own, cur);
    }
    return cur;
  }

  if (a.target.count === 'ALL') return done(applyFreeze(cands, ctx));
  const count = resolveNum(a.target.count);
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: a.target.selectionConstraint, notTargeted: triggerRestrictFZ !== null });
}

/**
 * 🆕2026-12-13（§5.8 キーフォーマットのレベル4・`WXK11-018-E2`）＝対象フィルタの**動的なキーを解く**（`execBanish`／`execTrash` と同じ）。
 * 🔴`execDown`／`execFreeze`／`execUp`／`execExile` はこれを通しておらず、`levelLtSelf`（このシグニより低いレベル）や
 *   `levelEqLastProcessed` などが `matchesFilter` に素通り（未知キー＝成立）していた＝**絞り込みが効かず、どのシグニでも選べた**。
 */
function withResolvedTargetFilter<T extends { target: import('../types/effects').EffectTarget }>(a: T, ctx: ExecCtx): T {
  if (!a.target?.filter) return a;
  const f = resolveDynamicFilter(a.target.filter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards,
    ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  return f === a.target.filter ? a : { ...a, target: { ...a.target, filter: f } };
}

function execDown(a: DownAction, ctx: ExecCtx): ExecResult {
  a = withResolvedTargetFilter(a, ctx);
  // 「対戦相手のルリグとシグニを合計N体まで」。GRANT_KEYWORD と同じ複合対象型を
  // DOWN でも消費する。従来は SIGNI 候補だけへ落ち、ルリグを選べない silent no-op だった。
  if (a.target.type === 'CENTER_LRIG_OR_SIGNI') {
    // 🆕2026-12-23＝どちらの場とも書いていなければ**両方の場**が候補（`WX20-026` のバースト。旧＝相手の場だけ）。
    const sidesDN: Owner[] = a.target.owner === 'any' ? ['self', 'opponent'] : [a.target.owner as Owner];
    const cands = sidesDN.flatMap(tgtOwner => {
    const state = ownerState(tgtOwner, ctx);
    // 🆕2026-12-24＝原文「対戦相手の**ルリグ**かシグニ」（`includeAssistLrig`）はアシストルリグも候補。
    let lrigTops = (a.target.includeAssistLrig ? lrigZoneTops(state.field) : [state.field.lrig.at(-1)])
      .filter((n): n is string => !!n);
    let signis = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers,
      ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));

    const immune = tgtOwner === 'opponent' ? ctx.otherEffectImmuneNums : ctx.ownEffectImmuneNums;
    if (immune?.size) {
      lrigTops = lrigTops.filter(n => !immune.has(n));
      signis = signis.filter(n => !immune.has(n));
    }
    if (tgtOwner === 'opponent' && !ctx.openTargeting) {
      if (ctx.otherState.prevent_signi_down_by_opp) signis = [];
      const protectedNums = new Set(ctx.otherDownProtectedNums ?? []);
      for (const [cardNum, kws] of Object.entries(aliveGrantsIn('opponent', ctx).grants)) {
        if (kws.some(kw => kw.startsWith('PROTECTION:')
          && (kw.includes('DOWN') || kw.includes('any')) && kw.endsWith(':opponent'))) {
          protectedNums.add(cardNum);
        }
      }
      signis = signis.filter(n => !protectedNums.has(n));
    }
    return [...lrigTops, ...signis];
    }).filter(n => (!a.targetsStored || (ctx.storedTargetCards ?? []).includes(n)) && (!a.fixedCardNums || a.fixedCardNums.includes(n)));
    if (cands.length === 0) return done(ctx);
    // ⚠**枚数は `resolveCountRef`**（同関数の主経路と揃える）＝`resolveNum` は `{$ref}` を問答無用で 0 にするので
    //   動的枚数が**黙って0体ダウン**に化ける。golden の「C2 $refトリップワイヤ」がこの差分を検出した。
    const count = a.target.count === 'ALL' ? cands.length : resolveCountRef(a.target.count, ctx, a.target.countFromZone);
    const scope: TargetScope = a.target.owner === 'any' ? 'both_field' : a.target.owner === 'self' ? 'self_field' : 'opp_field';
    // 🆕2026-12-24＝支払いの前に宣言した対象（`WX25-CP1-028`②）は選び直さずそのままダウンする。
    if (a.target.count === 'ALL' || a.targetsStored || a.fixedCardNums) {
      let cur = ctx;
      for (const num of cands) {
        const applied = applyDirectAction(a, num, cur);
        cur = { ...cur, ownerState: applied.ownerState, otherState: applied.otherState, logs: applied.logs };
      }
      return done({ ...cur, lastProcessedCards: cands });
    }
    return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx,
      false, { selectionConstraint: a.target.selectionConstraint });
  }
  if (a.target.type === 'LRIG') {
    const state = ownerState(a.target.owner, ctx);
    const lrigTopId = state.field.lrig?.at(-1);
    // 効果耐性（「あなたのセンタールリグはアーツの効果を受けない」WX04-064 等）: 相手効果ならダウン無効
    if (a.target.owner === 'opponent' && lrigTopId && ctx.otherEffectImmuneNums?.has(lrigTopId)) {
      return done(addLog(ctx, 'センタールリグは効果を受けない（ダウン無効）'));
    }
    // 🆕§5.3 `O-284`（2026-09-08）＝`sourceOwner:'any'` の耐性は自分側のセンタールリグにも効く。
    //   ⚠**コスト経路（`payLrigDownCost`）は別**＝コストはそもそも「効果」ではないので遮断しない。
    if (a.target.owner === 'self' && lrigTopId && ctx.ownEffectImmuneNums?.has(lrigTopId)) {
      return done(addLog(ctx, 'センタールリグは効果を受けない（ダウン無効）'));
    }
    // 「あなたのアップ状態の（レベルNの）ルリグN体をダウン（してもよい）」＝**センター固定ではない**（アシスト
    // ルリグも「ルリグ」）。コスト経路と同じ `payLrigDownCost` を単一入口に使い、センター→アシストL→R の
    // 正規順で count 体を払う。ここを通ると「この方法でダウンしたルリグ」の記録（lastProcessedCards／
    // PlayerState.last_lrig_down_cards／seqVars）も同時に入る（タスク12(cix)）。
    // ⚠ 判別子は **filter.isUp**＝原文が「アップ状態の…ルリグ」と言っている形だけ。素の
    //   `{type:'LRIG',count:1}`（「対戦相手のセンタールリグ1体をダウン」等）は従来どおりセンター限定で扱う。
    if (a.target.owner === 'self' && a.target.filter?.isUp) {
      const lvlAll = typeof a.target.filter.level === 'number' ? a.target.filter.level : undefined;
      // 「アップ状態のルリグを**好きな数**ダウンする」（count:'ALL'）＝0..N の枚数選択。可変コスト
      // （INTERNAL_PAY_LRIG_DOWN_VARIABLE）と同じ形の CHOOSE を出し、選んだ枚数の固定ダウンへ落とす。
      if (a.target.count === 'ALL') {
        const maxAll = [
          state.field.lrig.length > 0 && !state.field.lrig_down,
          (state.field.assist_lrig_l?.length ?? 0) > 0 && !state.field.assist_lrig_l_down,
          (state.field.assist_lrig_r?.length ?? 0) > 0 && !state.field.assist_lrig_r_down,
        ].filter(Boolean).length;
        if (maxAll === 0) return done({ ...addLog(ctx, 'ダウンできるアップ状態のルリグがない'), lastProcessedCards: [] });
        return needsInteraction(addLog(ctx, 'ダウンするルリグの数を選択'), {
          type: 'CHOOSE', count: 1,
          options: Array.from({ length: maxAll + 1 }, (_, n) => ({
            id: `lrig_down_${n}`,
            label: `ルリグ${n}体をダウン`,
            // 0体＝ダウンしない。記録も落として後続の「この方法でダウンしたルリグ」を空にする。
            action: (n === 0
              ? { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION', value: 'lrig_down' }
              : { ...a, target: { ...a.target, count: n }, optional: false }) as EffectAction,
            available: true,
          })),
        });
      }
      const wantCount = typeof a.target.count === 'number' ? a.target.count : 1;
      const lvl = lvlAll;
      // 🆕2026-12-01（WX26 監査）＝「**センター**ルリグ」（`centerOnly`）と「《名前》1体」（`filter.cardName`）を
      //   支払いへ渡す。渡していなかったため、センターがダウン済みでもアシストルリグのダウンで帰結が成立し、
      //   名前指定のルリグ以外をダウンしても成立していた。
      const nameLD = typeof a.target.filter?.cardName === 'string' ? a.target.filter.cardName : undefined;
      const costLD = {
        count: wantCount,
        ...(lvl !== undefined ? { level: lvl } : {}),
        ...(a.centerOnly ? { centerOnly: true } : {}),
        ...(nameLD !== undefined ? { cardName: nameLD } : {}),
      };
      const paidLD = payLrigDownCost(state, costLD, ctx.cardMap, a.lrigDownPicks);
      // 払えない＝ダウンするものがない no-op。lastProcessedCards を空にして後続の「この方法で〜」を不成立にする。
      if (!paidLD) return done({ ...addLog(ctx, 'ダウンできるアップ状態のルリグがない'), lastProcessedCards: [] });
      if (a.optional) {
        const downNowLD = { ...a, optional: false } as DownAction;
        // value:'lrig_down'＝スキップ時に「この方法でダウンしたルリグ」の記録も落とす目印（execStubPart1）。
        const skipLD = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION', value: 'lrig_down' } as import('../types/effects').StubAction;
        return needsInteraction(addLog(ctx, 'ルリグをダウンしますか？'), {
          type: 'CHOOSE', count: 1,
          options: [
            { id: 'down', label: `ルリグ${wantCount}体をダウンする`, action: downNowLD, available: true },
            // 辞退したら「そうした場合」ごと落とす（`resumeChoose` の `declines`＝`O-391`(b) と同じ契約）。
            { id: 'skip', label: 'スキップ', action: skipLD, available: true, declines: true },
          ],
        });
      }
      const askLD = askLrigDown(ctx, a, costLD);
      if (askLD) return askLD;
      const namesLD = paidLD.paidCards.map(id => cardOf(ctx.cardMap, id)?.CardName ?? id).join('・');
      const ctxLD = { ...addLog(setOwnerState(a.target.owner, paidLD.state, ctx), `${namesLD}をダウン`),
        lastProcessedCards: paidLD.paidCards };
      const singleLevelLD = paidLD.paidCards.length === 1
        ? parseInt(cardOf(ctx.cardMap, paidLD.paidCards[0])?.Level ?? '', 10) : NaN;
      return done({ ...ctxLD, seqVars: {
        ...ctxLD.seqVars,
        ...(isNaN(singleLevelLD) ? {} : { lastDownedLrigLevel: singleLevelLD }),
        lastDownedLrigLevelSum: paidLD.levelSum,
      } });
    }
    // 「アップ状態のルリグをダウン」＝既にダウン済み（アップでない）ならダウンするものがない＝no-op。
    // lastProcessedCards を空にして後続の「この方法でダウンしたルリグと共通する色」等の did-it を不成立にする。
    if (state.field.lrig_down) {
      return done({ ...addLog(ctx, 'ルリグは既にダウン状態'), lastProcessedCards: [] });
    }
    // 「ダウンしてもよい」＝ダウン/スキップの二択（スキップ時は INTERNAL_SKIP が lastProcessedCards を空にする）。
    if (a.optional) {
      const downNow = { ...a, optional: false } as DownAction;
      const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
      return needsInteraction(addLog(ctx, 'ルリグをダウンしますか？'), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'down', label: 'ダウンする', action: downNow, available: true },
          { id: 'skip', label: 'スキップ', action: skip, available: true, declines: true },
        ],
      });
    }
    const lrigCardNum = lrigTopId ? getCardNum(lrigTopId) : undefined;
    const lrigCard = lrigCardNum ? ctx.cardMap.get(lrigCardNum) : undefined;
    const lrigLevel = lrigCard ? parseInt(lrigCard.Level ?? '', 10) : NaN;
    const newS: PlayerState = { ...state, field: { ...state.field, lrig_down: true } };
    const lrigName = lrigCard?.CardName ?? 'ルリグ';
    // ダウンしたルリグ自身を lastProcessedCards に記録（「この方法でダウンしたルリグと共通する色を持つカード」
    // 等の後続動的フィルタ／条件が参照する。従来は seqVars.lastDownedLrigLevel のみで色参照ができなかった）。
    const newCtx = { ...addLog(setOwnerState(a.target.owner, newS, ctx), `${lrigName}をダウン`),
      lastProcessedCards: lrigTopId ? [lrigTopId] : [] };
    return done(!isNaN(lrigLevel)
      ? { ...newCtx, seqVars: { ...newCtx.seqVars, lastDownedLrigLevel: lrigLevel } }
      : newCtx);
  }
  // PREVENT_SIGNI_DOWN_BY_OPP (state flag) または CONT保護効果によりダウン無効
  if (a.target.owner === 'opponent' && ctx.otherState.prevent_signi_down_by_opp && !ctx.openTargeting) {
    return done(addLog(ctx, 'シグニダウン防止（常時効果）'));
  }
  // 'any' は両側が候補になりうるため、相手側だけに効く保護は候補フィルタ側で効かせる
  const downProtected = a.target.owner !== 'self' ? new Set(ctx.otherDownProtectedNums ?? []) : new Set<string>();
  // keyword_grants  PROTECTION:DOWN:opponent
  if (a.target.owner !== 'self') {
    const { grants } = aliveGrantsIn('opponent', ctx);
    for (const [cardNum, kws] of Object.entries(grants)) {
      if (kws.some(kw => kw.startsWith('PROTECTION:') && (kw.includes('DOWN') || kw.includes('any')) && kw.endsWith(':opponent'))) {
        downProtected.add(cardNum);
      }
    }
  }
  if (ctx.openTargeting) downProtected.clear();
  // frontOfSelf: 効果元シグニの正面（相手ゾーン 2-zi）のシグニに限定（WDA-F02-17-E2「このシグニの正面のシグニ」）。
  //   execBanish（208-225）と同型＝filter から剥がして frontRestrict で絞る。
  let downFilter = a.target.filter;
  let frontRestrict: string[] | null = null;
  let downThisCardRestrict: string[] | null = null;
  if (downFilter?.thisCardOnly) {
    const { thisCardOnly: _t, ...rest } = downFilter;
    downFilter = rest;
    downThisCardRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : [];
  }
  if (downFilter?.frontOfSelf) {
    const { frontOfSelf: _f, ...rest } = downFilter;
    downFilter = rest;
    if (a.target.owner === 'opponent' && ctx.sourceCardNum) {
      const zi = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum);
      const frontNum = zi >= 0 ? ctx.otherState.field.signi[2 - zi]?.at(-1) : undefined;
      frontRestrict = frontNum ? [frontNum] : [];
    } else {
      frontRestrict = [];
    }
  }
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドから候補を集める（タスク12(lii)）
  const { cands: rawCands, scope } = fieldCandidatesByOwner(a.target.owner, downFilter, ctx);
  let cands = rawCands;
  if (downProtected.size > 0) cands = cands.filter(n => !downProtected.has(n));
  // targetsStored: 先行の SELECT_TARGET_ONLY で固定した対象だけに絞る（「それをダウンする」。タスク12(lxiv)）
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  // 🆕`fixedCardNums`＝支払いインタラクションを跨いで焼き込まれた同一対象（§5.3 `O-96` 第6バッチ）。
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (frontRestrict !== null) cands = cands.filter(n => frontRestrict!.includes(n));
  if (downThisCardRestrict !== null) cands = cands.filter(n => downThisCardRestrict!.includes(n));

  function applyDown(selected: string[], c: ExecCtx): ExecCtx {
    let cur = c;
    for (const num of selected) {
      const own: Owner = a.target.owner === 'any' ? sideOfFieldCard(num, cur) : a.target.owner;
      const s = ownerState(own, cur);
      // 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニもダウンできる（`withSigniDown`）。
      const downed = withSigniDown(s, num, true);
      if (!downed) continue;
      cur = addLog(setOwnerState(own, downed, cur),
        `${cur.cardMap.get(num)?.CardName ?? num}をダウン`);
    }
    return cur;
  }

  // 「レベルの合計がN以下になるようにM体まで」: BANISH/SEND_TO_ENERGY と同じ
  // SELECT_TARGET metadata を渡し、resumeSelectTarget の再検証も必ず通す。
  if (a.target.totalLevelMax !== undefined) {
    if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
    const candidateLevels: Record<string, number> = {};
    for (const n of cands) candidateLevels[n] = parseInt(ctx.cardMap.get(n)?.Level ?? '0', 10) || 0;
    const maxPick = typeof a.target.count === 'number' ? Math.min(a.target.count, cands.length) : cands.length;
    return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
      totalLevelMax: a.target.totalLevelMax,
      candidateLevels,
    });
  }
  // 「レベル合計が直前に処理した枚数と同じになるように好きな数」。ref は pending を作る前に
  // 固定値へ解決し、UI/CPU/resume の既存 SelectionConstraint 検証へそのまま渡す。
  const exactRef = a.target.selectionConstraint?.totalLevelExactRef;
  if (exactRef !== undefined) {
    const exact = resolveCountRef(exactRef, ctx);
    if (exact <= 0) return done({ ...addLog(ctx, '動的レベル合計0（処理なし）'), lastProcessedCards: [] });
    if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
    const { totalLevelExactRef: _ref, ...restConstraint } = a.target.selectionConstraint!;
    return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false, {
      selectionConstraint: { ...restConstraint, totalLevelExact: exact },
    });
  }
  // 🆕🔴**§5.3 `O-391`（2026-09-15）＝「このシグニをダウンして**もよい**」の任意性がここで落ちていた。**
  //   下の主経路は `a.optional` を見る（`downOptional`）が、**`thisCardOnly` の早期 return がその手前にある**ため、
  //   `filter.thisCardOnly` を持つ形は**対象選択が起きない＝強制ダウン**になっていた（実測 27ノード）。
  //   ⇒ 原文の「してもよい」が消えるだけでなく、**後続の「そうした場合」が常に成立**していた
  //   （`lastProcessedCards` が必ず埋まるので `DID_IT_GATED_TYPES` の did-it ゲートが素通りする）。
  // 🔑**正準形は `O-77`（`execTransferToDeck` の `deckThisCardOnly && a.optional`）と同じ＝`selectOrInteract` を通す。**
  //   🔴**`INTERNAL_SKIP_OPTIONAL_ACTION` の CHOOSE 形にしてはいけない**＝あれは `lastProcessedCards` を空にする
  //   だけで**後続の `CONDITIONAL{IS_MY_TURN}` を落とさない**（`O-77` のコメントに実測済み）。
  //   `selectOrInteract` 経由なら `resumeSelectTarget` が `stripDidItConditional` を呼ぶので、0体選択で帰結ごと止まる。
  // ⚠`count:'ALL'` はこの分岐に入れない（live 0件＝入れると「全部か0か」が部分選択に化けるだけ）。
  if (downThisCardRestrict !== null && a.optional) {
    return selectOrInteract(cands, 1, true, scope, a, undefined, ctx, false,
      { selectionConstraint: a.target.selectionConstraint });
  }
  if (a.target.count === 'ALL') {
    // 🔴2026-12-24＝「好きな数ダウンする」（`upToCount`・`WX24-P3-048-E1`）は選ばせる。旧＝選ばせずに全部ダウンしていた。
    if (a.target.upToCount && cands.length > 0) {
      return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
        { selectionConstraint: a.target.selectionConstraint });
    }
    return done({ ...applyDown(cands, ctx), lastProcessedCards: cands });
  }
  if (downThisCardRestrict !== null) {
    return done({ ...applyDown(cands, ctx), lastProcessedCards: cands });
  }
  const count = resolveCountRef(a.target.count, ctx, a.target.countFromZone);
  if (count <= 0) return done({ ...addLog(ctx, 'ダウン数0（処理なし）'), lastProcessedCards: [] });
  // optional:「ダウンしてもよい」（スキップ可。スキップ時は resumeSelectTarget が後続の「そうした場合」を除去）
  const downOptional = a.optional || (a.target.upToCount ?? false);
  // 🆕`selectionConstraint` を渡す（2026-08-31 続き749）＝`levelMultiset`（捨てたシグニとのペア付け）が
  //   DOWN の対象選択でも効くようにする。⚠渡さないと UI・CPU・resume が制約を知らず素通りする。
  return selectOrInteract(cands, count, downOptional, scope, a, undefined, ctx, false,
    { selectionConstraint: a.target.selectionConstraint });
}

function execUp(a: UpAction, ctx: ExecCtx): ExecResult {
  a = withResolvedTargetFilter(a, ctx);
  if (a.target.type === 'LRIG') {
    if (a.targetsTriggerSource) {
      const autoNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
      // 🆕**§5.3 `O-458`（2026-09-16）＝`owner:'any'`（「センタールリグ１体が」）は両側を見る**。
      //   🔴`owner` を `'self'` に固定すると、相手のルリグがアタックした回に
      //     **自分のルリグをアップしてしまう**（「そのルリグ」の宛先違い）。
      const sides: Owner[] = a.target.owner === 'any' ? ['self', 'opponent'] : [a.target.owner as Owner];
      for (const side of sides) {
        const s = ownerState(side, ctx);
        const [center, left, right] = lrigZoneTops(s.field);
        if (!autoNum || ![center, left, right].includes(autoNum)) continue;
        const newS: PlayerState = {
          ...s,
          field: {
            ...s.field,
            ...(autoNum === center ? { lrig_down: false } : {}),
            ...(autoNum === left ? { assist_lrig_l_down: false } : {}),
            ...(autoNum === right ? { assist_lrig_r_down: false } : {}),
          },
        };
        const name = cardOf(ctx.cardMap, autoNum)?.CardName ?? autoNum;
        return done(addLog(setOwnerState(side, newS, ctx), `${name}をアップ`));
      }
      return done(ctx);
    }
    const s = ownerState(a.target.owner, ctx);
    const lrigName = s.field.lrig?.length
      ? (cardOf(ctx.cardMap, s.field.lrig.at(-1) ?? '')?.CardName ?? 'ルリグ')
      : '';
    // 「あなたの**すべての**ルリグをアップする」（続き634・`WX25-P2-048-E1`）＝センターだけでなく
    // **アシストルリグ2枠**も起こす。⚠`count:'ALL'` はここでしか消費されない＝parser 側だけ直しても
    // 挙動は変わらない（§5-14 の死フラグ）。既定（`count:1` ほか）は**従来どおりセンターだけ**。
    const upAllLrig = a.target.count === 'ALL';
    const newS: PlayerState = {
      ...s,
      field: {
        ...s.field,
        lrig_down: false,
        ...(upAllLrig ? { assist_lrig_l_down: false, assist_lrig_r_down: false } : {}),
      },
    };
    return done(addLog(setOwnerState(a.target.owner, newS, ctx),
      upAllLrig ? 'すべてのルリグをアップ' : `${lrigName}をアップ`));
  }
  // owner:'any'（修飾語なし「シグニ1体を対象とし」）は両フィールドから候補を集める（タスク12(lii)）
  const { cands: rawCandsUp, scope } = fieldCandidatesByOwner(a.target.owner, a.target.filter, ctx);
  // targetsStored: 先行の SELECT_TARGET_ONLY で固定した対象だけに絞る（「それをアップする」。タスク12(lxiv)）
  // 🆕`fixedCardNums`＝支払いインタラクションを跨いで焼き込まれた同一対象（§5.3 `O-96` 第6バッチ）。
  const candsStoredUp = a.targetsStored ? rawCandsUp.filter(n => (ctx.storedTargetCards ?? []).includes(n)) : rawCandsUp;
  const cands = a.fixedCardNums ? candsStoredUp.filter(n => a.fixedCardNums!.includes(n)) : candsStoredUp;
  const state = ownerState(a.target.owner === 'any' ? 'self' : a.target.owner, ctx);
  // thisCardOnly: 効果元シグニ自身のみ（「このシグニをアップする」。WX16-Re07/G145等）→ 選択不要で即アップ
  if (a.target.filter?.thisCardOnly) {
    const selfNum = (ctx.sourceCardNum && fieldSigniStacks(state).some(s => s?.at(-1) === ctx.sourceCardNum))
      ? [ctx.sourceCardNum] : [];
    return done(applyUp(selfNum, ctx));
  }
  // targetsTriggerSource: 「それ」= トリガー元シグニ（ダウン状態で場に出たそのシグニ）を無選択でアップ（G144）
  if (a.targetsTriggerSource) {
    const autoNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    if (autoNum && fieldSigniStacks(state).some(s => s?.at(-1) === autoNum)) {
      return done(applyUp([autoNum], ctx));
    }
    return done(ctx);
  }
  // targetsBattleAttacker: 「そのアタックしているシグニ」= バトルを行ったアタッカー自身を無選択でアップ（ON_SIGNI_BANISH_OPPONENT
  // any_ally 等・能力ホスト＝topNumBB とアタッカーが別カードになりうるため sourceCardNum は使えない。WX17-032）
  if (a.targetsBattleAttacker) {
    const autoNum = ctx.battleAttackerCardNum;
    if (autoNum && fieldSigniStacks(state).some(s => s?.at(-1) === autoNum)) {
      return done(applyUp([autoNum], ctx));
    }
    return done(ctx);
  }
  function applyUp(selected: string[], c: ExecCtx): ExecCtx {
    let cur = c;
    for (const num of selected) {
      const own: Owner = a.target.owner === 'any' ? sideOfFieldCard(num, cur) : a.target.owner;
      const s = ownerState(own, cur);
      // 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニもアップできる（`withSigniDown`）。
      const wasDown = signiDownOf(s, num) === true; // 効果でダウン→アップした記録（THIS_CARD_UPPED_FROM_DOWN_THIS_TURN。WX14-070）
      const upped = withSigniDown(s, num, false);
      if (!upped) continue;
      cur = addLog(setOwnerState(own,
        { ...upped, ...(wasDown ? { upped_from_down_this_turn: [...(s.upped_from_down_this_turn ?? []), num] } : {}) }, cur),
        `${cur.cardMap.get(num)?.CardName ?? num}をアップ`);
    }
    return cur;
  }

  if (a.target.count === 'ALL') {
    // `count:'ALL'` + `upToCount` ＝「（該当するシグニを）好きな数アップして**もよい**」＝0体も選べる
    // （§6.4 O-8(b)・`SELECT_TARGET_ONLY` / `execTrash` の手札版と同規約）。
    // ⚠これが無いと `applyUp(cands)` が**全部を無選択でアップ**する＝任意性が消える。
    if (a.target.upToCount) {
      if (cands.length === 0) return done(addLog(ctx, 'アップできる対象がない'));
      return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx);
    }
    return done(applyUp(cands, ctx));
  }
  const count = resolveCountRef(a.target.count, ctx, a.target.countFromZone);
  if (count <= 0) return done({ ...addLog(ctx, 'アップ数0（処理なし）'), lastProcessedCards: [] });
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx);
}

const BLOCK_ACTION_LABELS: Record<string, string> = {
  ARTS: 'アーツ使用封じ',
  USE_ARTS: 'アーツ使用封じ',
  ARTS_AND_SPELL: 'アーツ・スペル使用封じ',
  // 🆕§5.3 `O-349`（2026-09-13）＝色限定つきの使用封じ（ログ表示だけ。判定は `isColorQualifiedUseBlocked`）。
  USE_ARTS_UNLESS_COLORLESS: '無色以外のアーツ使用封じ',
  USE_SPELL_UNLESS_COLORLESS: '無色以外のスペル使用封じ',
  USE_ARTS_UNLESS_COLOR_DECLARED: '宣言色・無色以外のアーツ使用封じ',
  USE_SPELL_UNLESS_COLOR_DECLARED: '宣言色・無色以外のスペル使用封じ',
  ARTS_LIMIT_1: 'アーツ使用1回制限',
  ARTS_LIMIT_1_FROM_NOW: 'このアタックフェイズの間アーツ使用1回制限',
  GROW: 'グロウ封じ',
  SELF_SIGNI_TRASH: '自シグニトラッシュ封じ',
  ATTACK_SIGNI_SELF: 'シグニアタック封じ（自）',
  SIGNI_ATTACK_PHASE: 'シグニアタックフェイズスキップ',
  SIGNI_ATTACK_STEP: 'シグニアタックステップ封じ',
  SIGNI_ACTIVATED_ABILITY: 'シグニ起動能力封じ',
  USE_LRIG_ACT: 'ルリグ起動能力封じ',
  PAY_ENERGY_COST: 'エナコスト支払い封じ',
  PAY_ENERGY_COST_SIGNI_ATTACK_STEP: 'シグニアタックステップ中のエナコスト支払い封じ',
  PLAY_SIGNI_NOT_FROM_HAND: '手札以外からのシグニ出し封じ',
  NEGATE_NEXT_SIGNI_ATTACK: '次のシグニアタック無効',
  ENCORE: 'アンコール封じ',
  BET: 'ベット封じ',
};

function execBlockAction(a: BlockActionAction, ctx: ExecCtx): ExecResult {
  if (a.actionId === 'GUARD' && a.until === 'END_OF_ATTACK') {
    if (a.whileOpponentLifeZero) {
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, prevent_opp_guard: ctx.ownerState.prevent_opp_guard === true ? true : 'WHILE_LIFE_ZERO' } },
        '相手はこのアタックの間、ライフクロスが０枚であるかぎり【ガード】できない'));
    }
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, prevent_opp_guard: true } },
      '相手はこのアタックの間【ガード】できない'));
  }
  // §6.4 O-41: レベルが**実行時にしか決まらない**ガード制限。
  //   `GUARD_LV_DECLARED`    ＝「対戦相手は宣言された数字と同じレベルのシグニで【ガード】ができない」
  //   `GUARD_LV_LAST_DOWNED` ＝「対戦相手はこの方法でダウンしたシグニと同じレベルのシグニで【ガード】ができない」
  // ⚠**書き込み先は効果元（`ctx.ownerState`）**＝`GuardResponseDialog` は防御側から見た
  //   `op.declared_guard_restrict_levels` を読む。`a.target.owner`（＝相手）側に書くと誰も読まない。
  // ⚠**レベルが確定しないときは制限を課さない**（fail-open ではなく「制限なし」）＝
  //   ここで素の `GUARD` に倒すと「ガードそのものができない」に化ける（この機構が直した過剰実行そのもの）。
  if (a.actionId === 'GUARD_LV_DECLARED' || a.actionId === 'GUARD_LV_LAST_DOWNED') {
    const levelOf = (cn: string): number => parseInt(ctx.cardMap.get(cn)?.Level ?? '', 10);
    const found = a.actionId === 'GUARD_LV_DECLARED'
      ? [ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level]
      : (ctx.lastProcessedCards ?? []).map(levelOf);
    const levels = found.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    if (levels.length === 0) return done(addLog(ctx, 'ガード制限のレベルが未確定＝制限は課されない'));
    const merged = [...new Set([...(ctx.ownerState.declared_guard_restrict_levels ?? []), ...levels])];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, declared_guard_restrict_levels: merged } },
      `対戦相手はレベル${levels.join('・')}のシグニで【ガード】ができない`));
  }
  // シグニへのアタックブロック（ATTACK）は keyword_grants 経由で処理する。
  // blocked_actions に 'ATTACK'（カードIDなし）で追加しても CPU の
  // 'ATTACK:${topId}' チェックと一致しないため。また、CPU ターン開始の
  // UPフェイズで otherState.blocked_actions がリセットされる問題も回避する。
  if (a.target.type === 'SIGNI' && a.actionId === 'ATTACK') {
    const tgtOwner: Owner = a.target.owner === 'self' ? 'self' : 'opponent';
    const tgtState = ownerState(tgtOwner, ctx);
    // §6.4 O-16:「（指定した）そのシグニゾーンにあるシグニでアタックできない」＝**ゾーン継続**。
    // per-signi 付与では**そのゾーンに後から出たシグニ**に効かない（ゾーンを封じる原文の意図が死ぬ）。
    // POWER_MODIFY / REMOVE_ABILITIES と同じ形で場レベル grant に載せる。
    if (a.target.zoneSource === 'designated' && a.target.count === 'ALL') {
      const grantBA: FieldGrant = { kind: 'blockAction', actionId: 'ATTACK', filter: a.target.filter };
      // 「次の対戦相手のターンの間」＝**対象（相手）自身の次のターン**に有効化する予約。
      // それ以外（「このターン」）は現ターンの active grant。
      const { ctx: curBA, touched: touchedBA } = a.until === 'NEXT_TURN'
        ? (() => { const r = reserveFieldGrant(a.target, grantBA, tgtOwner, ctx); return { ctx: r.ctx, touched: r.reserved }; })()
        : (() => { const r = applyActiveFieldGrant(a.target, grantBA, ctx); return { ctx: r.ctx, touched: r.applied }; })();
      return done(addLog(curBA, touchedBA
        ? `指定シグニゾーンのシグニはアタックできない${a.until === 'NEXT_TURN' ? '（次のターンの間）' : '（このターン）'}`
        : '指定されたシグニゾーンがない'));
    }
    const untilLbl = a.until === 'END_OF_TURN' ? '（ターン終了時まで）' : a.until === 'NEXT_TURN' ? '（次の自分ターンまで）' : '';
    // 解除コストつき制限＝そのシグニが得る能力（§5.3 `O-605`・判定は `signiAttackBan.ts`）。
    const applyAttackCost = (targets: string[], c: ExecCtx): ExecResult => {
      const count = a.attackCost?.fieldTrash.count ?? 0;
      if (targets.length === 0 || count <= 0) return done(c);
      const eff = gainedStub(`${c.sourceEffectId ?? ''}-GAINED`, { type: 'STUB', id: 'GAINED_ATTACK_BAN',
        gainedBan: { unlessPayFieldTrash: count, label: `他のシグニ${count}体トラッシュ` } });
      return done(addLog(setOwnerState(tgtOwner, withGrantedEffect(ownerState(tgtOwner, c), targets, eff), c),
        `${targets.map(cn => c.cardMap.get(cn)?.CardName ?? cn).join('・')}は他のシグニ${count}体を場からトラッシュに置かなければアタックできない${untilLbl}`));
    };
    // 無条件のアタック不可付与は効果元（ctx.ownerState）の keyword_grants にカード番号キーで格納する
    // （effectEngine.ts の判定が host/guest 両者の keyword_grants を攻撃シグニの cardNum で参照するため、
    //  相手シグニへの付与も効果元側に置いてよい）。
    const applyAttackBlock = (targets: string[], c: ExecCtx): ExecResult => {
      if (targets.length === 0) return done(c);
      if (a.attackCost?.fieldTrash) return applyAttackCost(targets, c);
      // 「〜はアタックできない」という制限＝能力の付与ではない（`withNonAbilityKeywords`）。
      return done(addLog({ ...c, ownerState: targets.reduce((s, cn) => withNonAbilityKeywords(s, cn, ['アタックできない']), c.ownerState) },
        `${targets.map(cn => c.cardMap.get(cn)?.CardName ?? cn).join('・')}はアタックできない${untilLbl}`));
    };
    // 前段ステップで対象確定済み（lastProcessedCards）＝選択解決後の再入含む。そのまま付与する。
    if (ctx.lastProcessedCards && ctx.lastProcessedCards.length > 0) {
      return applyAttackBlock(ctx.lastProcessedCards.filter(cn => fieldSigniStacks(tgtState).some(s => s?.at(-1) === cn)), ctx);
    }
    // filter（thisCardOnly=効果元自身のみ / excludeSelf）を適用して候補を絞る（続き103＝従来は count/filter を無視し全ブロック）。
    let blkFilter = a.target.filter;
    let blkThisCardRestrict: string[] | null = null;
    let blkExcludeSelf = false;
    if (blkFilter?.thisCardOnly) { const { thisCardOnly: _t, ...rest } = blkFilter; blkFilter = rest; blkThisCardRestrict = ctx.sourceCardNum ? [ctx.sourceCardNum] : []; }
    if (blkFilter?.excludeSelf) { const { excludeSelf: _e, ...rest } = blkFilter; blkFilter = rest; blkExcludeSelf = true; }
    // 動的フィルタ（levelLtOppLrig 等）を具体値へ解決してから候補を絞る（WXK11-003②）。
    // 解決しないと未知フラグが matchesFilter で無視され、全シグニへの過剰アタックブロックに化ける。
    if (blkFilter) {
      blkFilter = resolveDynamicFilter(blkFilter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    }
    let cands = fieldCandidates(tgtState, blkFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(tgtState, ctx));
    if (blkThisCardRestrict) cands = cands.filter(n => blkThisCardRestrict!.includes(n));
    if (blkExcludeSelf && ctx.sourceCardNum) cands = cands.filter(n => n !== ctx.sourceCardNum);
    if (cands.length === 0) return done(ctx);
    // count 数値なら N 体選択（選択後は lastProcessedCards 経路で個別付与）。ALL/未指定は全候補へ。
    if (a.target.count !== undefined && a.target.count !== 'ALL') {
      const count = resolveNum(a.target.count);
      const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
      return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx);
    }
    return applyAttackBlock(cands, ctx);
  }

  const state = ownerState(a.target.owner, ctx);
  if (a.actionId === 'ON_PLAY_ABILITY' && a.suppressSigniOnPlayThisTurn) {
    const newS: PlayerState = { ...state, suppress_signi_on_play_this_turn: true };
    const who = a.target.owner === 'self' ? '自分' : '相手';
    return done(addLog(setOwnerState(a.target.owner, newS, ctx), `${who}のシグニの【出】能力はこのターン発動しない`));
  }
  // NEXT_TURN  ':NEXT_TURN'（封じられる側の次のターン開始時に有効）／FOLLOWING_TURN ':FOLLOWING_TURN'（次のターン境界で有効＝直後のターン）
  // 🆕2026-12-13（`WXK07-001`）＝「このアタックフェイズの間、一度しかアーツを使用できない」は
  //   **この時点の使用数**を id に刻む（`artsUseGate.ts` がそれより後の使用だけを数える）。
  if (a.actionId === 'ARTS_LIMIT_1_FROM_NOW') {
    const used = (state.actions_done ?? []).filter(x => x === 'USE_ARTS').length;
    const who = a.target.owner === 'self' ? '自分' : '相手';
    return done(addLog(setOwnerState(a.target.owner,
      { ...state, blocked_actions: [...(state.blocked_actions ?? []), `ARTS_LIMIT_1_SINCE:${used}`] }, ctx),
      `${who}はこのアタックフェイズの間、一度しかアーツを使用できない`));
  }
  const id = a.until === 'NEXT_TURN' ? `${a.actionId}:NEXT_TURN` : a.until === 'FOLLOWING_TURN' ? `${a.actionId}:FOLLOWING_TURN` : a.actionId;
  const blocked = [...(state.blocked_actions ?? []), id];
  const newS: PlayerState = { ...state, blocked_actions: blocked };
  // 🆕`bothPlayers`＝「このターン、〈ステップ〉をスキップする」（`WXDi-P09-031-E1`）＝**両者**に積む。
  //   効果の使用者だけに積むと、相手のターンに解決したとき相手のステップが飛ばない（原文は持ち主を問わない）。
  if (a.bothPlayers) {
    const otherOwner: Owner = a.target.owner === 'self' ? 'opponent' : 'self';
    const otherSt = ownerState(otherOwner, ctx);
    const ctxBoth = setOwnerState(otherOwner,
      { ...otherSt, blocked_actions: [...(otherSt.blocked_actions ?? []), id] }, ctx);
    return done(addLog(setOwnerState(a.target.owner, newS, ctxBoth),
      `両プレイヤー：${BLOCK_ACTION_LABELS[a.actionId] ?? a.actionId}（このターン）`));
  }
  const baseId = a.actionId
    .replace(/^PLAY_SIGNI_POWER_(\d+)_OR_MORE$/, 'パワー$1以上のシグニ出し封じ')
    // §6.4 O-41: レベル限定つきガード禁止（`GUARD_MAX_LV<n>` ＝n以下／`GUARD_LV<n>[_<m>…]` ＝ちょうど・列挙）。
    .replace(/^GUARD_MAX_LV(\d+)$/, 'レベル$1以下のシグニでガード封じ')
    .replace(/^GUARD_LV(\d+(?:_\d+)*)$/, (_m, lv: string) => `レベル${lv.split('_').join('・')}のシグニでガード封じ`);
  const label = BLOCK_ACTION_LABELS[baseId] ?? baseId;
  const who = a.target.owner === 'self' ? '自分' : '相手';
  const until = a.until === 'END_OF_TURN' ? '（ターン終了時まで）' : a.until === 'NEXT_TURN' ? '（次の自分ターンまで）' : a.until === 'FOLLOWING_TURN' ? '（次のターンの間）' : '';
  return done(addLog(setOwnerState(a.target.owner, newS, ctx), `${who}：${label}${until}`));
}

function execStoryChange(a: StoryChangeAction, ctx: ExecCtx): ExecResult {
  const tgt = a.target;
  const state = ownerState(tgt.owner, ctx);
  const cands = fieldCandidates(state, tgt.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));

  function applyStory(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgt.owner, c);
    const overrides = { ...(s.story_overrides ?? {}) };
    for (const n of selected) overrides[n] = a.newStory;
    return addLog(setOwnerState(tgt.owner, { ...s, story_overrides: overrides }, c),
      `${selected.map(n => c.cardMap.get(n)?.CardName ?? n).join('・')}のストーリーを${a.newStory}に変更`);
  }

  if (tgt.count === 'ALL') return done(applyStory(cands, ctx));
  const count = resolveNum(tgt.count);
  const scope: TargetScope = tgt.owner === 'self' ? 'self_field' : 'opp_field';
  return selectOrInteract(cands, count, false, scope, a, undefined, ctx);
}

/**
 * 動的スコープの【シャドウ】を実値へ解決する。
 *
 * 🔴🆕**§5.3 `O-391`(b)（2026-09-15）＝参照できないときは `''`（＝付与しない）へ倒す。**
 *   旧実装は素の `'シャドウ'` を返しており、**スコープが決まらないほど強い（＝全シグニから守られる）**
 *   無条件シャドウになっていた（実測＝`WX24-P1-040-E2` は「ルリグをダウンしてもよい」を**辞退すると**
 *   無条件シャドウ／**ダウンすると**「レベル3」だけ＝**辞退した方が得**という逆転が起きていた）。
 *   ⇒ 原文は「この方法でダウンしたルリグと同じレベルのシグニ」＝**そのルリグが居ないなら範囲は空**。
 * 🔑既定値のある解決は「外れたことが可視化されない」（`O-60` 第58バッチの教訓と同型）＝
 *   **fail-open な既定値を置かない**のがこの関数の契約。
 */
function resolveDynamicShadowKeyword(kw: string, ctx: ExecCtx): string {
  if (!kw.startsWith('シャドウ:')) return kw;
  const scope = decodeShadowKeyword(kw);
  if (!scope) return kw;
  if (scope.downerLrigLevel) {
    // ⚠ `seqVars` は**インタラクションを跨げない**（実UIの resume は ExecCtx を作り直し seqVars を渡さない）。
    //   「ダウンしてもよい」→ CHOOSE を挟む札（WX24-P1-040-E2）は seqVars が必ず消えるため、
    //   lastProcessedCards（同一 SEQUENCE 内の DOWN）→ PlayerState.last_lrig_down_cards（＝支払い/ダウンの
    //   単一入口が記録）の順にフォールバックする（タスク12(cix)）。
    //   🔴取れなければ `''`＝**付与しない**（旧実装の素の「シャドウ」＝全シグニ対象は fail-open だった）。
    const fromCards = (): number | undefined => {
      const top = ctx.lastProcessedCards?.[0];
      const ref = (top && cardOf(ctx.cardMap, top)?.Type === 'ルリグ' ? top : undefined)
        ?? ctx.ownerState.last_lrig_down_cards?.[0];
      const lv = ref ? parseInt(cardOf(ctx.cardMap, ref)?.Level ?? '', 10) : NaN;
      return isNaN(lv) ? undefined : lv;
    };
    const level = ctx.seqVars?.lastDownedLrigLevel ?? fromCards();
    return level !== undefined && !isNaN(level) ? encodeShadowKeyword({ levelEq: level }) : '';
  }
  if (scope.declaredNumberPowerEq) {
    // 🆕2026-12-16＝数字の入力は `SET_DECLARED_NUMBER`（`declared_number`）に入る（`SPDi43-27-E2`）。
    const pw = ctx.seqVars?.declaredNumber ?? ctx.ownerState.declared_number;
    return pw !== undefined && !isNaN(pw) ? encodeShadowKeyword({ powerEq: pw }) : '';
  }
  // 🆕2026-12-22＝【シャドウ（宣言した色）】も付与するときの色へ固定する（後で別の色を宣言しても動かない）。未宣言なら付与しない。
  if (scope.declaredColor) {
    const { declaredColor: _dc, ...rest } = scope;
    return ctx.ownerState.declared_color ? encodeShadowKeyword({ ...rest, color: ctx.ownerState.declared_color }) : '';
  }
  // 🆕2026-11-27（WX26-P2-067/070/074）＝【シャドウ（この方法で宣言したカード名のシグニ）】。
  //   宣言は `DECLARE_CARD_NAME` が `declared_card_name` に刻む＝付与時に名前へ固定する（後で宣言し直しても動かない）。
  //   🔴未宣言なら付与しない（素の「シャドウ」＝全対象からの保護は fail-open）。
  if (scope.declaredCardName) {
    const name = ctx.ownerState.declared_card_name;
    const { declaredCardName: _dcn, ...rest } = scope;
    return name ? encodeShadowKeyword({ ...rest, cardNames: [name] }) : '';
  }
  return kw;
}

// `lrigLikeFilterOk` は `execUtils.ts` へ移した（§5.3 `O-557`＝対象宣言からも使う）。

/**
 * 🆕§5.3 `O-553`（2026-12-01）＝「〈プレイヤー〉の**ルリグ**１体を対象とし」（センターと書かない）は**アシストルリグも**候補。
 * 旧＝`target:{type:'LRIG'}` の各処理がセンタールリグ（`field.lrig` の一番上）しか見ず、アシストルリグを選べなかった。
 * 🔑印は `target.includeAssistLrig`（parser が原文から刻む＝`O-455` と同じ語）。入口（`executeActionInner`）で候補を集め、
 *   2体以上なら選ばせる。選んだのが**センターなら印を外して従来の経路へ戻す**（センター側の挙動は1バイトも変えない）、
 *   アシストなら `applyChosenAssistLrig` で当てる。
 * ⚠扱うのは期間を持たないか「ターン終了時まで／次の相手ターン終了時まで」の形だけ（parser も他の期間には刻まない）。
 */
const ASSIST_INCLUSIVE_LRIG_TYPES = new Set(['DOWN', 'UP', 'FREEZE', 'GRANT_KEYWORD', 'GRANT_EFFECT', 'REMOVE_ABILITIES']);
function assistInclusiveLrigTarget(action: EffectAction): EffectTarget | undefined {
  if (!ASSIST_INCLUSIVE_LRIG_TYPES.has(action.type)) return undefined;
  const a = action as unknown as Record<string, unknown> & { target?: EffectTarget };
  const t = a.target;
  if (!t || t.type !== 'LRIG' || !t.includeAssistLrig || t.count !== 1) return undefined;
  if (a.targetsStored || a.targetsLastProcessed || a.targetsTriggerSource || a.fixedCardNums || a.assistLrigOnly) return undefined;
  return t;
}
function withoutAssistInclusion(action: EffectAction): EffectAction {
  const a = action as unknown as { target: EffectTarget };
  return { ...action, target: { ...a.target, includeAssistLrig: false } } as EffectAction;
}
function execAssistInclusiveLrig(action: EffectAction, t: EffectTarget, ctx: ExecCtx): ExecResult {
  const owner: Owner = t.owner === 'any' ? 'opponent' : t.owner as Owner;
  const filter = resolveDynamicFilter(t.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
    ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  const cands = assistInclusiveLrigCandidates(owner, filter, ctx);
  if (cands.length === 0) return done(addLog(ctx, '対象にできるルリグがいない'));
  if (cands.length === 1) return applyChosenAssistLrig(action, cands[0], ctx);
  return selectOrInteract(cands, 1, false, owner === 'self' ? 'self_field' : 'opp_field', action, undefined, ctx);
}
/** 選ばれたルリグ（センターか左右アシスト）へ当てる。センターなら印を外して従来の経路へ。 */
function applyChosenAssistLrig(action: EffectAction, cardNum: string, ctx: ExecCtx): ExecResult {
  const t = (action as unknown as { target: EffectTarget }).target;
  const owner: Owner = t.owner === 'any' ? 'opponent' : t.owner as Owner;
  const st = ownerState(owner, ctx);
  if (st.field.lrig.at(-1) === cardNum) return executeActionInner(withoutAssistInclusion(action), ctx);
  const side = st.field.assist_lrig_l?.at(-1) === cardNum ? 'l' : st.field.assist_lrig_r?.at(-1) === cardNum ? 'r' : null;
  if (!side) return done(ctx);
  const name = cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum;
  const downKey = side === 'l' ? 'assist_lrig_l_down' : 'assist_lrig_r_down';
  const fin = (c: ExecCtx, log: string): ExecResult => done({ ...addLog(c, log), lastProcessedCards: [cardNum] });
  switch (action.type) {
    case 'DOWN':
      if (st.field[downKey]) return done(ctx);
      return fin(setOwnerState(owner, { ...st, field: { ...st.field, [downKey]: true } }, ctx), `${name}をダウン`);
    case 'UP':
      if (!st.field[downKey]) return done(ctx);
      return fin(setOwnerState(owner, { ...st, field: { ...st.field, [downKey]: false } }, ctx), `${name}をアップ`);
    case 'FREEZE':
      return done({ ...applyFreezeToFieldCard(action as FreezeAction, cardNum, owner, ctx), lastProcessedCards: [cardNum] });
    case 'GRANT_KEYWORD': {
      const gk = action as GrantKeywordAction;
      if (isKeywordAbilityRemoved(cardNum, gk.keyword, st.keyword_abilities_removed)) {
        return done(addLog(ctx, `【${keywordDisplayLabel(gk.keyword)}】は新たに得られない`));
      }
      const key = gk.duration === 'UNTIL_OPP_TURN_END' ? 'keyword_grants_until_opp_turn' : 'keyword_grants';
      const grants = { ...(st[key] ?? {}) };
      grants[cardNum] = [...new Set([...(grants[cardNum] ?? []), gk.keyword])];
      return fin(setOwnerState(owner, { ...st, [key]: grants }, ctx), `${keywordDisplayLabel(gk.keyword)}：${name}`);
    }
    case 'GRANT_EFFECT': {
      const ge = action as GrantEffectAction;
      if (!ge.effect) return done(ctx);
      const key = ge.duration === 'UNTIL_OPP_TURN_END' ? 'granted_effects_until_opp_turn' : 'granted_effects';
      const granted = { ...(st[key] ?? {}) };
      granted[cardNum] = [...(granted[cardNum] ?? []), ge.effect];
      return fin(setOwnerState(owner, { ...st, [key]: granted }, ctx), `${name}は能力を得る`);
    }
    case 'REMOVE_ABILITIES':
      return fin(setOwnerState(owner, applyAbilitiesRemoval(action as RemoveAbilitiesAction, st, [cardNum], nextOwnTurnEndSpan(ctx)), ctx),
        `${name}は能力を失う`);
    default:
      return done(ctx);
  }
}


/**
 * 🆕**「そのアタックの間」だけのキーワード付与の台帳を積む**（§5.3 `O-367`・2026-09-14）。
 *
 * 🔑**実体は `keyword_grants` に置いたまま**＝キーワードの読み手（engine／UI に多数）を1つも増やさない。
 * ここに控えた分を `clearEndOfAttackEffects`（`src/screens/battle/attackDuration.ts`）が
 * **アタック終了時に引く**（＝`performGuardResponse` がダメージ／クラッシュ解決の**後**に呼ぶ地点）。
 *
 * ⚠**`duration` が `'END_OF_ATTACK'` 以外なら何もしない**＝既存の付与は1バイトも変わらない。
 * ⚠**`GRANT_KEYWORD` の書き込み口は3つある**（`targetsLastProcessed` / `targetsTriggerSource` / `applyGrant`）＝
 *   **3つとも通す**。1つ忘れると「そのアタックの間」がその経路だけターン継続に化ける。
 */
function noteEndOfAttackKeywordGrants(
  s: PlayerState, duration: GrantKeywordAction['duration'], granted: string[], keyword: string,
): PlayerState {
  if (duration !== 'END_OF_ATTACK' || granted.length === 0) return s;
  const ledger = { ...(s.keyword_grants_this_attack ?? {}) };
  for (const n of granted) ledger[n] = [...(ledger[n] ?? []), keyword];
  return { ...s, keyword_grants_this_attack: ledger };
}

function execGrantKeyword(a: GrantKeywordAction, ctx: ExecCtx): ExecResult {
  const resolvedKeyword = resolveDynamicShadowKeyword(a.keyword, ctx);
  // 🔴§5.3 `O-391`(b)＝動的スコープが参照できない【シャドウ】は**付与しない**（fail-closed）。
  //   ⚠`''` はこの関数だけの内部シグナル（live JSON には出ない）＝`resolveDynamicShadowKeyword` と対で読む。
  if (resolvedKeyword === '') {
    return done(addLog(ctx, `${keywordDisplayLabel(a.keyword)}：参照するカードがないため付与しない`));
  }
  const a2 = resolvedKeyword !== a.keyword ? { ...a, keyword: resolvedKeyword } : a;
  a = a2;
  // targetsLastProcessed:「それ」= 直前に選択/処理したシグニ(lastProcessedCards)へ付与（WX03-046「打突」。選択UIを出さず同一対象に付与）
  if (a.targetsLastProcessed) {
    const gkey = a.duration === 'UNTIL_OPP_TURN_END' ? 'keyword_grants_until_opp_turn' : 'keyword_grants';
    let cur = ctx;
    for (const cn of ctx.lastProcessedCards ?? []) {
      let owner: Owner | null = null;
      if (fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === cn)) owner = 'self';
      else if (fieldSigniStacks(cur.otherState).some(s => s?.at(-1) === cn)) owner = 'opponent';
      if (!owner) continue;
      const s = ownerState(owner, cur);
      if (isKeywordAbilityRemoved(cn, a.keyword, s.keyword_abilities_removed)) continue;
      const grants = { ...(s[gkey] ?? {}) };
      grants[cn] = [...new Set([...(grants[cn] ?? []), a.keyword])];
      // 🆕§5.3 `O-367`＝この経路にも台帳を積む（片方だけに足すと「それ」経由の付与だけ消えない）。
      cur = addLog(setOwnerState(owner,
        noteEndOfAttackKeywordGrants({ ...s, [gkey]: grants }, a.duration, [cn], a.keyword), cur),
        `${keywordDisplayLabel(a.keyword)}：${cur.cardMap.get(cn)?.CardName ?? cn}`);
    }
    return done(cur);
  }
  // targetsTriggerSource:「このシグニ/それ」= トリガー元シグニ（triggeringCardNum→sourceCardNum）へ無選択付与（ON_ZONE_MOVED self 等）
  if (a.targetsTriggerSource) {
    const autoNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    if (!autoNum) return done(ctx);
    let owner: Owner | null = null;
    if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === autoNum)) owner = 'self';
    else if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === autoNum)) owner = 'opponent';
    if (!owner) return done(ctx);
    const gkey = a.duration === 'UNTIL_OPP_TURN_END' ? 'keyword_grants_until_opp_turn' : 'keyword_grants';
    const s = ownerState(owner, ctx);
    if (isKeywordAbilityRemoved(autoNum, a.keyword, s.keyword_abilities_removed)) return done(ctx);
    const grants = { ...(s[gkey] ?? {}) };
    grants[autoNum] = [...new Set([...(grants[autoNum] ?? []), a.keyword])];
    // 🆕§5.3 `O-367`＝この経路にも台帳を積む（3経路セット）。
    return done(addLog(setOwnerState(owner,
      noteEndOfAttackKeywordGrants({ ...s, [gkey]: grants }, a.duration, [autoNum], a.keyword), ctx),
      `${ctx.cardMap.get(autoNum)?.CardName ?? autoNum}に「${keywordDisplayLabel(a.keyword)}」を付与`));
  }
  const tgt = a.target;
  if (a.duration === 'NEXT_TURN') {
    const reservation = reserveFieldGrant(tgt, {
      kind: 'keyword', keyword: a.keyword, filter: tgt.filter, condition: a.fieldCondition,
      ...(a.phaseWindow === 'main_attack' ? { fromMainPhase: true } : {}),
      ...(a.phaseWindow ? { untilAttackPhaseEnd: true } : {}),
    }, a.nextTurnOwner, ctx);
    if (reservation.reserved) {
      ctx = addLog(reservation.ctx,
        `次の${reservation.activeOwner === 'opponent' ? '対戦相手の' : '自分の'}ターンの間、場のシグニが【${keywordDisplayLabel(a.keyword)}】を得る`);
      if (!a.appliesThisTurn) return done(ctx);
    }
  }
  // 🆕「このターン、あなたのシグニは、**〈per-signi 条件〉であるかぎり**【K】を得る」（2026-08-31 続き749・
  //   `WD15-007-E1`）＝**場レベル grant**で持つ。per-signi 付与に落とすと ①条件が解決時点で焼き込まれ
  //   ②原文の括弧書き「このアーツの後に場に出たシグニもこの効果の影響を受ける」が死ぬ。
  // ⚠**`fieldCondition` があるときだけ**この経路に入れる＝条件なしの `count:'ALL'` 付与は挙動不変。
  if (a.fieldCondition && a.duration === 'UNTIL_END_OF_TURN' && tgt.count === 'ALL') {
    const activeGK = applyActiveFieldGrant(tgt, {
      kind: 'keyword', keyword: a.keyword, filter: tgt.filter, condition: a.fieldCondition,
    }, ctx);
    if (activeGK.applied) {
      return done(addLog(activeGK.ctx, `このターン、条件を満たす場のシグニが【${keywordDisplayLabel(a.keyword)}】を得る`));
    }
  }
  // 🆕§5.3 `O-554`（2026-12-01 ユーザー裁定）＝「〜の間、あなたのシグニは【X】を得る」は**後から場に出たシグニにも**及ぶ。
  //   per-signi 付与（`keyword_grants`）は解決時点のシグニにしか付かないので場レベル grant へ載せる。
  //   `UNTIL_OPP_TURN_END`（このターンと次のターンの間）は今ターンの active ＋次の相手ターンの予約。
  if (a.fieldWide && tgt.type === 'SIGNI' && tgt.count === 'ALL'
    && (a.duration === 'UNTIL_END_OF_TURN' || a.duration === 'UNTIL_OPP_TURN_END')) {
    const fwFilter = resolveDynamicFilter(
      tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
      ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
    );
    const fwTarget: EffectTarget = { ...tgt, filter: fwFilter };
    const fwGrant: FieldGrant = { kind: 'keyword', keyword: a.keyword, filter: fwFilter, ...(a.phaseWindow ? { untilAttackPhaseEnd: true } : {}) };
    let fwCtx = ctx;
    let fwApplied = false;
    if (a.duration === 'UNTIL_OPP_TURN_END') {
      const r = reserveFieldGrant(fwTarget, fwGrant, 'opponent', fwCtx);
      fwCtx = r.ctx; fwApplied ||= r.reserved;
    }
    const act = applyActiveFieldGrant(fwTarget, fwGrant, fwCtx);
    fwCtx = act.ctx; fwApplied ||= act.applied;
    if (fwApplied) {
      return done(addLog(fwCtx, `${tgt.owner === 'self' ? 'あなた' : '対戦相手'}のシグニは【${keywordDisplayLabel(a.keyword)}】を得る（後から場に出たシグニにも）`));
    }
  }
  // 🆕2026-12-23＝「シグニ１体を対象とし」（どちらの場とも書いていない）は**両方の場**が候補。
  //   🔴旧＝相手の場だけを候補にしていた（`WX21-015`・`WXDi-P11-032`・`WXK07-028` などで自分のシグニを選べなかった）。
  if (a.keyword !== CHEER_GIRL && tgt.owner === 'any' && tgt.type === 'SIGNI') {
    const both = fieldCandidatesByOwner('any', resolveDynamicFilter(
      tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
      ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
    ), ctx);
    const blocked = new Set(ctx.otherAbilityGainProtectedNums ?? []);
    let anyCands = both.cands.filter(n => !(blocked.has(n) && sideOfFieldCard(n, ctx) === 'opponent'));
    if (a.targetsStored) anyCands = anyCands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) anyCands = anyCands.filter(n => a.fixedCardNums!.includes(n));
    if (anyCands.length === 0) return done(ctx);
    if (a.targetsStored || a.fixedCardNums || tgt.count === 'ALL') {
      let cur = ctx;
      for (const n of anyCands) {
        const r = applyDirectAction(a, n, cur);
        cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
      }
      return done({ ...cur, lastProcessedCards: anyCands });
    }
    return selectOrInteract(anyCands, resolveNum(tgt.count), tgt.upToCount ?? false, both.scope, a, undefined, ctx, false,
      { selectionConstraint: tgt.selectionConstraint });
  }
  const tgtOwner: Owner = tgt.owner === 'any' ? 'opponent' : tgt.owner as Owner;
  const state = ownerState(tgtOwner, ctx);

  // 🆕§5.3 `O-555`(e)（2026-12-01）＝「このゲームの間、あなたのエナゾーンにあるカードは【マルチエナ】を得る」。
  //   旧＝下の候補はシグニしか取らない＝エナのカードには何も付かなかった。後から置かれたカードも含むのでプレイヤーの印で持つ。
  if (tgt.type === 'ENERGY_CARD' && a.keyword === 'マルチエナ' && enaMultiGrantBlocked(state, tgtOwner === 'self' ? ctx.otherState : ctx.ownerState,
    (tgtOwner === 'self') === !!ctx.isOwnerTurn, ctx.effectsMap ?? new Map(), ctx.cardMap)) {
    return done(addLog(ctx, '【マルチエナ】は新たに得られない'));
  }
  // 🆕2026-12-23＝「**このターン**、あなたのエナゾーンにあるカードは〜」（公式FAQ＝後から置かれたカードも得る）。旧＝場のシグニに付いていた。
  if (tgt.type === 'ENERGY_CARD' && tgt.count === 'ALL' && a.keyword === 'マルチエナ' && a.duration === 'UNTIL_END_OF_TURN') {
    return done(addLog(setOwnerState(tgtOwner, { ...state, turn_energy_all_multi_ena: (state.turn_energy_all_multi_ena ?? 0) + 1 }, ctx),
      `このターン、${tgtOwner === 'self' ? 'あなた' : '対戦相手'}のエナゾーンにあるカードは【マルチエナ】を得る`));
  }
  if (tgt.type === 'ENERGY_CARD' && tgt.count !== 'ALL') {
    // エナのカード1枚を対象とする付与（`WXDi-P08-009-E2`）。旧＝場のシグニを選ばせていた。
    const enCands = energyCandidatesForOwner(tgtOwner, state, tgt.filter, ctx.cardMap, ctx);
    if (enCands.length === 0) return done(addLog(ctx, '対象のエナのカードがない'));
    return selectOrInteract(enCands, resolveNum(tgt.count), tgt.upToCount ?? false, tgtOwner === 'self' ? 'self_energy' : 'opp_energy', a, undefined, ctx, false,
      { selectionConstraint: tgt.selectionConstraint });
  }
  if (tgt.type === 'ENERGY_CARD' && tgt.count === 'ALL' && a.keyword === 'マルチエナ' && a.duration === 'PERMANENT') {
    return done(addLog(setOwnerState(tgtOwner, { ...state, game_energy_all_multi_ena: true }, ctx),
      `このゲームの間、${tgtOwner === 'self' ? 'あなた' : '対戦相手'}のエナゾーンにあるカードは【マルチエナ】を得る`));
  }

  const abilityGainBlocked = tgtOwner === 'opponent' ? new Set(ctx.otherAbilityGainProtectedNums ?? []) : new Set<string>();

  let cands: string[];
  // union 対象も SIGNI 単独と同じ動的 filter 解決を通す。参照不能は noMatch filter になり空ヒット。
  const gkResolvedFilter = resolveDynamicFilter(
    tgt.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
    ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
  );
  if (tgt.type === 'LRIG') {
    // 🆕**ルリグ側のカード属性フィルタを消費する**（続き742・§4.2「書き込み先を誰が読むか」）＝
    //   parser が `{type:'LRIG', filter:{story:'さんばか'}}` を出せるようになったのに、ここは
    //   `filter` を**一切見ずセンタールリグへ無条件付与**していた＝JSON だけ直って挙動は変わらない
    //   「見せかけの実装」になる（`WXDi-P00-026-E1`＝＜さんばか＞以外のルリグにも能力が付いていた）。
    //   ⚠盤面ステート（isUp 等）はここでは見ない＝`matchesFilter` はカード属性だけを判定する
    //   （live で LRIG+filter を持つ効果は7件で、isUp 系は別 executor の管轄）。
    const lrigTop = state.field.lrig.at(-1);
    cands = lrigTop && lrigLikeFilterOk(lrigTop, gkResolvedFilter, ctx) ? [lrigTop] : [];
  } else if (tgt.type === 'CENTER_LRIG_OR_SIGNI') {
    // センタールリグとシグニ両方を候補に追加
    // 🆕§5.3 `O-455`（2026-09-16）＝原文が「対戦相手の**ルリグ**」（センターと書かない）なら**アシストルリグも**候補
    //   （`includeAssistLrig`＝parser が原文から刻む）。「センタールリグ」の効果は従来どおりセンターだけ。
    const signiCands = fieldCandidates(state, gkResolvedFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx))
      .filter(n => !abilityGainBlocked.has(n));
    const lrigTops = (tgt.includeAssistLrig ? lrigZoneTops(state.field) : [state.field.lrig.at(-1)])
      .filter((n): n is string => !!n && lrigLikeFilterOk(n, gkResolvedFilter, ctx));
    cands = [...lrigTops, ...signiCands];
    // 🆕2026-12-24＝支払いの前に宣言した対象だけへ（`WX25-CP1-026`②。旧＝この型は宣言を読まず、選び直しになる）。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  } else {
    // 動的フィルタ（levelLtOppLrig/levelLtSelf 等）を具体値へ解決してから候補を絞る（付与も除去系と同じ resolve 経路に乗せる）
    cands = fieldCandidates(state, gkResolvedFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx))
      .filter(n => !abilityGainBlocked.has(n));
    cands = filterCandidatesToTargetZone(cands, tgt, state);
    // thisCardOnly: 効果元シグニ自身のみへ付与（「このシグニは【X】を得る」）
    if (tgt.filter?.thisCardOnly) {
      cands = (ctx.sourceCardNum && cands.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
    }
    // excludeSelf: 効果元シグニ自身を対象から除外（「あなたの他のシグニ1体を対象とし…【シャドウ】を得る」WXDi-P11-040）。
    // 未実装だと他に味方シグニが居ないとき自分自身に付いてしまう（続き72の実機観測・続き75で修正）。
    if (tgt.filter?.excludeSelf && ctx.sourceCardNum) {
      cands = cands.filter(n => n !== ctx.sourceCardNum);
    }
    // 対象宣言の後に任意コストを挟む形は lastProcessedCards が支払いカードで上書きされるため、
    // STORE_LAST_PROCESSED_TARGETS が保持した同一対象だけへ付与する。
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    // 🆕`fixedCardNums`＝支払いインタラクションを跨いで焼き込まれた同一対象（§5.3 `O-96` 第6バッチ）。
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  }

  function applyGrant(selected: string[], c: ExecCtx): ExecCtx {
    // 🆕§5.3 `O-538`＝「このシグニをチアガールにする」はキーワードの付与ではなく**チアゾーンへの移動**（`engine/cheerZone.ts`）。
    //   旧＝`free_zone` へ移して印を付けるだけ＝【起】【自】【常】が全部動かず、手動で手札／トラッシュへ戻せた（報告 f51afd57）。
    if (a.keyword === CHEER_GIRL) {
      let st = ownerState(tgtOwner, c);
      const moved: string[] = [];
      for (const n of selected) {
        const next = moveToCheerZone(st, n);
        if (next) { st = next; moved.push(n); }
      }
      const names = (ns: string[]) => ns.map(n => cardOf(c.cardMap, n)?.CardName ?? n).join('・');
      return addLog({ ...setOwnerState(tgtOwner, st, c), lastProcessedCards: moved },
        moved.length > 0 ? `${names(moved)}をチアガールにした（チアゾーンへ）` : 'チアゾーンに既にシグニがいる（チアガールにできない）');
    }
    if (selected.length === 0) return c;   // 対象が無い（「新たに得られない」とは別）
    const s = ownerState(tgtOwner, c);
    // UNTIL_OPP_TURN_END は長期ストア keyword_grants_until_opp_turn へ（次の相手ターン終了時＝付与者の次ターン開始時までクリアされない）。
    // 通常の keyword_grants は付与者のターン終了時にクリアされるため、ターン終了時付与は必ずこちらを使う。
    const gkey = a.duration === 'UNTIL_OPP_TURN_END' ? 'keyword_grants_until_opp_turn' : 'keyword_grants';
    const grants = { ...(s[gkey] ?? {}) };
    const grantable = selected.filter(n => !isKeywordAbilityRemoved(n, a.keyword, s.keyword_abilities_removed));
    for (const n of grantable) {
      grants[n] = [...(grants[n] ?? []), a.keyword];
    }
    let newS: PlayerState = { ...s, [gkey]: grants };
    // 🆕**「そのアタックの間」だけの付与**（§5.3 `O-367`・2026-09-14）＝実体は `keyword_grants` に置いたまま、
    //   **このアタックで足した分の台帳**だけを別に持つ。`clearEndOfAttackEffects` がその分を引く。
    //   ⚠**読み手を増やさない**のが肝（キーワードの読み手は engine／UI に多数ある）。
    newS = noteEndOfAttackKeywordGrants(newS, a.duration, grantable, a.keyword);

    return addLog(setOwnerState(tgtOwner, newS, c),
      grantable.length > 0
        ? `${grantable.map(n => c.cardMap.get(n)?.CardName ?? n).join('・')}に「${keywordDisplayLabel(a.keyword)}」を付与`
        : `【${keywordDisplayLabel(a.keyword)}】は新たに得られない`);
  }

  // 「レベルの合計がN以下になるように好きな数」: count:'ALL' の自動全付与より先に
  // 選択へ落とす。上限を無視した外部応答も resumeSelectTarget が再検証する。
  if (tgt.totalLevelMax !== undefined) {
    if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
    const candidateLevels: Record<string, number> = {};
    for (const n of cands) candidateLevels[n] = parseInt(ctx.cardMap.get(n)?.Level ?? '0', 10) || 0;
    const maxPick = typeof tgt.count === 'number' ? Math.min(tgt.count, cands.length) : cands.length;
    const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
    return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
      totalLevelMax: tgt.totalLevelMax,
      candidateLevels,
    });
  }
  // LRIGは選択UIを出さず自動付与
  if (tgt.type === 'LRIG') return cands.length > 0 ? done(applyGrant(cands, ctx)) : done(ctx);
  // 🆕`fixedCardNums`＝`freezeStoredTargets` が支払いプロンプトの直前に `targetsStored` を焼き込んだ形
  //   （§5.3 `O-96` 第6バッチ）。**ここを足さないと、絞り込みは効くのに選択UIが再び開く**＝
  //   実機で「払ったのに対象をもう一度選ばされ、確定できずに止まる」になる（実測）。
  if (a.targetsStored || a.fixedCardNums || tgt.count === 'ALL') return done(applyGrant(cands, ctx));
  const count = resolveNum(tgt.count);
  // 「このシグニ」: フィルターなし or thisCardOnly・sourceCardNum が候補に含まれていれば自動適用（選択UIを出さない）
  // ⚠「フィルタ無し」を「このシグニ」と読む既定は、原文「あなたのシグニ１体を**対象とし**」が生む
  //   `{owner:'self',count:1}` と**見分けがつかない**＝プレイヤーが選べるはずの対象を選べなくなる。
  //   parser が刻む `explicitTarget` を opt-out にする（§6.4 O-61・`WX25-P3-059-E1` の実機観測）。
  if ((!tgt.filter || tgt.filter.thisCardOnly) && !tgt.explicitTarget
      && ctx.sourceCardNum && cands.includes(ctx.sourceCardNum)) {
    return done(applyGrant([ctx.sourceCardNum], ctx));
  }
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  // 「N体**まで**を対象とし」＝上限（0体でもよい）。第3引数を `false` に固定していたため、
  // parser が `upToCount` を載せても**死にフラグ**で N体の強制選択のままだった（続き377m の実測）。
  // BANISH（`:516`）と同じく `upToCount` を optional として渡す（GRANT_KEYWORD に `optional` フィールドは無い）。
  return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx, false,
    { selectionConstraint: tgt.selectionConstraint });
}

function execGrantEffect(a: GrantEffectAction, ctx: ExecCtx): ExecResult {
  // rawText 未展開（パース失敗の PARTIAL 温存）＝付与内容が無いので no-op
  if (!a.effect) return done(ctx);
  // 🆕2026-12-22＝得る能力の中の【シャドウ（宣言された色…）】も、付与するときの宣言へ固定する（`WXDi-P07-059-E1`）。
  if (a.effect.action.type === 'GRANT_KEYWORD' && a.effect.action.keyword.startsWith('シャドウ:')) {
    const keyword = resolveDynamicShadowKeyword(a.effect.action.keyword, ctx);
    if (!keyword) return done(ctx);
    if (keyword !== a.effect.action.keyword) a = { ...a, effect: { ...a.effect, action: { ...a.effect.action, keyword } } };
  }
  const grantEff: CardEffect = a.effect!;
  // 🆕targetsTriggerSource:「そのシグニ」= トリガー元シグニへ無選択付与（§5.3 `O-60` 第39バッチ）。
  //   ⚠**候補が場にいなければ何もしない**（fail-closed）＝選択UIへ落とすと原文に無い自由選択になる。
  if (a.targetsTriggerSource) {
    const src = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    const key = a.duration === 'UNTIL_OPP_TURN_END' ? 'granted_effects_until_opp_turn' : 'granted_effects';
    if (!src) return done(addLog(ctx, '付与対象（トリガー元シグニ）が特定できないため何もしない'));
    const owner: Owner | null = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === src) ? 'self'
      : fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === src) ? 'opponent' : null;
    if (!owner) return done(addLog(ctx, '付与対象（トリガー元シグニ）が場にいないため何もしない'));
    const s = ownerState(owner, ctx);
    const granted = { ...(s[key] ?? {}) };
    granted[src] = [...(granted[src] ?? []), grantEff];
    return done(addLog(setOwnerState(owner, { ...s, [key]: granted }, ctx),
      `${ctx.cardMap.get(src)?.CardName ?? src}に${(grantEff as { effectType?: string })?.effectType ?? '効果'}を付与`));
  }
  // targetsLastProcessed:「それ」= 直前に選択/処理したシグニ(lastProcessedCards)へ付与（WX04-094。選択UIを出さず同一対象に付与）
  if (a.targetsLastProcessed) {
    const key = a.duration === 'UNTIL_OPP_TURN_END' ? 'granted_effects_until_opp_turn' : 'granted_effects';
    let cur = ctx;
    for (const cn of ctx.lastProcessedCards ?? []) {
      let owner: Owner | null = null;
      if (fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === cn)) owner = 'self';
      else if (fieldSigniStacks(cur.otherState).some(s => s?.at(-1) === cn)) owner = 'opponent';
      if (!owner) continue;
      const s = ownerState(owner, cur);
      const granted = { ...(s[key] ?? {}) };
      granted[cn] = [...(granted[cn] ?? []), grantEff];
      const effectLabel = (grantEff as { effectType?: string })?.effectType ?? '効果';
      cur = addLog(setOwnerState(owner, { ...s, [key]: granted }, cur),
        `${cur.cardMap.get(cn)?.CardName ?? cn}に${effectLabel}を付与`);
    }
    return done(cur);
  }
  const tgt = a.target;
  const state = ownerState(tgt.owner, ctx);
  // LRIG / CENTER_LRIG_OR_SIGNI 対象（execGrantKeyword と同ロジック。fieldCandidates はシグニ限定のため）
  let cands: string[];
  if (tgt.type === 'LRIG') {
    // 🆕**ルリグ側のカード属性フィルタを消費する**（続き742・§4.2「書き込み先を誰が読むか」）＝
    //   parser が `{type:'LRIG', filter:{story:'さんばか'}}` を出せるようになったのに、ここは
    //   `filter` を**一切見ずセンタールリグへ無条件付与**していた＝JSON だけ直って挙動は変わらない
    //   「見せかけの実装」になる（`WXDi-P00-026-E1`＝＜さんばか＞以外のルリグにも能力が付いていた）。
    //   ⚠盤面ステート（isUp 等）はここでは見ない＝`matchesFilter` はカード属性だけを判定する
    //   （live で LRIG+filter を持つ効果は7件で、isUp 系は別 executor の管轄）。
    const lrigTop = state.field.lrig.at(-1);
    cands = lrigTop && lrigLikeFilterOk(lrigTop, tgt.filter, ctx) ? [lrigTop] : [];
  } else if (tgt.type === 'CENTER_LRIG_OR_SIGNI') {
    const lrigTop = state.field.lrig.at(-1);
    const signiCands = fieldCandidates(state, tgt.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    cands = lrigTop ? [lrigTop, ...signiCands] : signiCands;
  } else {
    cands = fieldCandidates(state, tgt.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  }
  // thisCardOnly: 効果元自身のみへ付与（「このシグニ/このルリグは『…』を得る」。WXDi-CP02-084・WXDi-P16-039等）
  // シグニだけでなくセンタールリグ・アシストルリグも対象にする（アシストルリグの【出】が自身に能力を付与するケース）。
  if (tgt.filter?.thisCardOnly) {
    const src = ctx.sourceCardNum;
    const inSelfZone = !!src && (
      fieldSigniStacks(state).some(s => s?.at(-1) === src) ||
      state.field.lrig.at(-1) === src ||
      state.field.assist_lrig_l?.at(-1) === src ||
      state.field.assist_lrig_r?.at(-1) === src
    );
    cands = inSelfZone ? [src!] : [];
  }
  // 🔴2026-12-22＝「あなたの**他の**シグニ」（`excludeSelf`）を付与だけ読んでおらず、効果元自身も選べた（live 9効果＝`WX25-P2-053-E2` ほか）。
  if (tgt.filter?.excludeSelf && ctx.sourceCardNum) cands = cands.filter(n => n !== ctx.sourceCardNum);
  // 🆕**任意コストの前に宣言した対象だけへ付与**（§5.3 `O-96` 第12バッチ・2026-09-02）＝
  //   「あなたの他のシグニ１体を**対象とし**、《白》を支払って**もよい**。**そうした場合、それは**〜を得る」。
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));

  const untilOppTurn = a.duration === 'UNTIL_OPP_TURN_END';
  function applyGrant(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgt.owner, c);
    // UNTIL_OPP_TURN_END は長期ストア granted_effects_until_opp_turn へ（次の相手ターン終了時までクリアされない）
    const key = untilOppTurn ? 'granted_effects_until_opp_turn' : 'granted_effects';
    const granted = { ...(s[key] ?? {}) };
    for (const n of selected) {
      granted[n] = [...(granted[n] ?? []), grantEff];
    }
    const effectLabel = (grantEff as { effectType?: string })?.effectType ?? '効果';
    return addLog(setOwnerState(tgt.owner, { ...s, [key]: granted }, c),
      `${selected.map(n => c.cardMap.get(n)?.CardName ?? n).join('・')}に${effectLabel}を付与`);
  }

  // 🆕**焼き込み済みの対象は選択UIを開かずに即付与する**（§5.3 `O-96` 第12バッチ・実機 `V-130` と同型）。
  // 🆕§5.3 `O-403`（2026-09-16）＝`targetsStored`（宣言済みの「それ」）も**問い直さずに**付与する（`POWER_MODIFY` と同じ契約）。
  //   🔴旧は `fixedCardNums`（支払いプロンプトを跨ぐ焼き込み後）だけが即適用で、**支払いの前に置いた付与は対象を選び直させていた**。
  if (a.fixedCardNums?.length || a.targetsStored) return cands.length > 0 ? done(applyGrant(cands, ctx)) : done(ctx);
  // LRIG は選択UIを出さず自動付与（execGrantKeyword と同様）
  if (tgt.type === 'LRIG') return cands.length > 0 ? done(applyGrant(cands, ctx)) : done(ctx);
  if (tgt.count === 'ALL') return done(applyGrant(cands, ctx));
  // 「このシグニは「Q」を得る」＝thisCardOnly は**選択UIを出さず自動付与**（execGrantKeyword:3448 と同ロジック）。
  // ⚠ここが無いと `selectOrInteract` が候補1件でも必ず問いを出す＝「自分自身を選べ」という無意味な
  //   モーダルが挟まる（§6.4 O-25 で parser が GRANT_EFFECT{thisCardOnly} を作り始めたので必要になった）。
  if (tgt.filter?.thisCardOnly && ctx.sourceCardNum && cands.includes(ctx.sourceCardNum)) {
    return done(applyGrant([ctx.sourceCardNum], ctx));
  }
  const count = resolveNum(tgt.count);
  const scope: TargetScope = tgt.owner === 'self' ? 'self_field' : 'opp_field';
  // 🆕§5.3 `O-374`＝「N体**まで**対象とし…を得る」は `upToCount` を選択の任意性へ渡す
  //   （旧は `false` 固定＝「２体まで」でも必ず2体選ばされた・`WXK02-057-E1`）。
  return selectOrInteract(cands, count, tgt.upToCount ?? false, scope, a, undefined, ctx);
}

function execSearch(a: SearchAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.from.owner as Owner, ctx);
  const fromDeck = a.from.location === 'deck';
  const pool = fromDeck ? state.deck : state.trash;

  // '__lastRevealed__' / colorMatchesLrig / colorNotMatchesLrig の動的解決
  let resolvedFilter = { ...a.filter };
  if (resolvedFilter.cardName === '__lastRevealed__') {
    const revealedNum = ctx.lastProcessedCards?.[0];
    const revealedName = revealedNum ? ctx.cardMap.get(revealedNum)?.CardName : undefined;
    if (revealedName) resolvedFilter.cardName = revealedName;
    else delete resolvedFilter.cardName;
  }
  {
    // 動的フィルタ（colorMatchesLrig / powerLteLastProcessed / levelLteLastProcessed 等）を解決。
    // 該当フラグが無ければ no-op。lastProcessedCards を渡して「この方法で処理したシグニのレベル/パワー以下」を解決可能にする。
    const searchOwnerSt = a.from.owner === 'self' ? ctx.ownerState : ctx.otherState;
    const searchOtherSt = a.from.owner === 'self' ? ctx.otherState : ctx.ownerState;
    // 「この方法で捨てたシグニ」基準のレベル/クラス相対（levelLt/LteDiscardSigni・levelEqDiscardSigniOffset・
    // classMatchesDiscardSigni）は常にキャスター（ctx.ownerState＝コスト支払者）の記録値で解決する。WDK13-013/WXK10-033/WXEX2-37。
    resolvedFilter = { ...resolveDiscardLevelFilter(resolvedFilter, ctx.ownerState) };
    resolvedFilter = { ...resolveDynamicFilter(resolvedFilter, searchOwnerSt, ctx.cardMap, searchOtherSt, ctx.lastProcessedCards, powersWithLastProcessed(ctx), ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums) };
  }
  // 「A1枚とB1枚」は1回の探索で候補をまとめて提示し、SelectionConstraint.groups が
  // 選択集合の割当を検証する。SEQUENCE の SEARCH 2本へ割ると公開・シャッフル・afterSearch が
  // 二重になるため、群 filter もこの1回の探索コンテキストで動的解決する。
  const resolvedSelectionConstraint = a.selectionConstraint?.groups
    ? {
        ...a.selectionConstraint,
        groups: a.selectionConstraint.groups.map(group => {
          if (!group.filter) return group;
          const searchOwnerSt = a.from.owner === 'self' ? ctx.ownerState : ctx.otherState;
          const searchOtherSt = a.from.owner === 'self' ? ctx.otherState : ctx.ownerState;
          const discarded = resolveDiscardLevelFilter(group.filter, ctx.ownerState);
          return {
            ...group,
            filter: resolveDynamicFilter(discarded, searchOwnerSt, ctx.cardMap, searchOtherSt,
              ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums),
          };
        }),
      }
    : a.selectionConstraint;

  // TREAT_AS_LEVEL1_IN_DECK_TRASH: デッキ/トラッシュ内でレベル1シグニとして扱うカードのオーバーライド
  let searchCardMap = ctx.cardMap;
  if (ctx.deckTrashLevel1Nums && ctx.deckTrashLevel1Nums.size > 0) {
    const overrides = new (ctx.cardMap.constructor as MapConstructor)<string, import('../types').CardData>(ctx.cardMap);
    for (const cn of ctx.deckTrashLevel1Nums) {
      if (!pool.includes(cn)) continue;
      // 🔑キーは**個体**（読み手の `matchesIn` も `cardOf`＝個体で先に引く）。番号で書くと、個体ごとに色や中身が
      //   変わっているカード（`WX05-005`・《サーバント　ＺＥＲＯ》）で読まれない。
      const card = cardOf(ctx.cardMap, cn);
      if (card) overrides.set(cn, { ...card, Type: 'シグニ', Level: '1' });
    }
    searchCardMap = overrides;
  }
  // deck_signi_level_override:「このターン、あなたのデッキにある〈クラス〉のシグニのレベルは N になる」（§6.4 O-34(c)）。
  // ⚠**デッキ探索は `searchCardMap` 差し替えで読む**＝上の `deckTrashLevel1Nums` と同じ規約に揃える
  //   （`matchesFilter` の `effectiveLevel` 引数はここでは1枚ずつ渡せないため）。
  // ⚠トラッシュ探索には効かない（原文が「デッキにある」と限定している）。
  const applyDeckLevelOverride = (base: Map<string, import('../types').CardData>): Map<string, import('../types').CardData> => {
    if (!(fromDeck && state.deck_signi_level_override)) return base;
    const lvOverrides = new (base.constructor as MapConstructor)<string, import('../types').CardData>(base);
    for (const n of pool) {
      const card = cardOf(base, n);
      const lv = deckSigniOverrideLevel(state, card);
      if (card && lv !== undefined) lvOverrides.set(n, { ...card, Level: String(lv) });
    }
    return lvOverrides;
  };
  // 🆕`O-555`(s)＝「レベル１のシグニとして扱って**もよい**」＝元の姿でも当たる（`WX26-P2-084-E2` のスペルをスペルとして探せる）。
  //   旧＝上書きした姿だけで照合していた＝強制で、スペルを探す効果から消えていた。
  const unforcedSearchMap = searchCardMap !== ctx.cardMap ? applyDeckLevelOverride(ctx.cardMap) : null;
  searchCardMap = applyDeckLevelOverride(searchCardMap);

  // maxCount の解決（{$ref:'last_processed_count'} = 直前にバニッシュ/トラッシュした枚数。「同じ枚数」）
  const maxPick = resolveCountRef(a.maxCount, ctx);
  // 探索枚数0（同数が0等）: 探索せず afterSearch のみ実行
  if (maxPick <= 0) {
    if (a.afterSearch) return executeAction(a.afterSearch, ctx);
    return done(ctx);
  }

  // 🆕§5.3 `O-546`（2026-10-24）＝**「あなたがデッキからカードを探している間」に割り込む【常】**
  //   （`WXK06-029-E1`「このカードをデッキから公開し《青》《無》を支払ってもよい。そうした場合、これを手札に加える」）。
  //   宣言は CONTINUOUS の `STUB{DECK_SEARCH_REVEAL_TO_HAND, costColors}`＝**場ではなくデッキにあるときだけ働く**ので
  //   `effectEngine` の【常】の収集には乗らない＝ここ（デッキを探す唯一の入口）で探す本人のデッキを見る。
  //   🔑順番＝候補を見せる前に1枚ずつ「払う／スキップ」を問い（`OPTIONAL_COST` と同じ支払い）、払ったら手札へ →
  //   探索をやり直す（手札へ移ったカードは候補から外れる・同じカードを2度問わない＝`deckInterruptAsked`）。
  //   ⚠候補が0枚でも「探している」ので問う（`hasVisible` の判定より前）。
  //   ⚠**相手が自分のデッキを探す形（`opponentResponds`・live 2ノード）は対象外**＝支払うのは相手だが、任意コストの対話は
  //   効果の主（こちら）の state で払う＝払う側が逆になる。
  if (fromDeck && a.from.owner === 'self' && !a.opponentResponds) {
    const asked = a.deckInterruptAsked ?? [];
    const effectsOfDeckCard = (n: string): CardEffect[] =>
      ctx.effectsMap?.get(getCardNum(n)) ?? cardOf(ctx.cardMap, n)?.effects ?? [];
    for (const n of state.deck) {
      if (asked.includes(n)) continue;
      const decl = effectsOfDeckCard(n).flatMap(eff => eff.effectType === 'CONTINUOUS' ? [eff.action] : [])
        .find((act): act is StubAction => act.type === 'STUB' && act.id === 'DECK_SEARCH_REVEAL_TO_HAND');
      if (!decl) continue;
      const nextSearch: SearchAction = { ...a, deckInterruptAsked: [...asked, n] };
      // ⚠`SEQUENCE[OPTIONAL_COST, …]` に包まない＝SEQUENCE の任意コストは後続を全部「払った枝」へ吸い込む（スキップすると探索ごと消える）。
      const specDS = resolveOptionalCostSpec({ type: 'STUB', id: 'OPTIONAL_COST', costColors: decl.costColors ?? [] }, ctx);
      const nameDS = cardOf(ctx.cardMap, n)?.CardName ?? n;
      return needsInteraction(addLog(ctx, `デッキを探している間：${nameDS}を公開して手札に加えられる`), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'pay', label: `${nameDS}を公開して手札に加える（${specDS.costColors.map(c => `《${c}》`).join('')}）`,
            action: { type: 'SEQUENCE', steps: [
              ...optionalCostPaySteps(specDS),
              { type: 'STUB', id: 'INTERNAL_DECK_SEARCH_REVEAL_TO_HAND', value: n } as StubAction as EffectAction,
              nextSearch,
            ] },
            available: canAffordOptionalCostSpec(specDS, ctx),
            ...(specDS.costColors.length ? { costColors: specDS.costColors } : {}) },
          { id: 'skip', label: 'スキップ', action: nextSearch, available: true },
        ],
      });
    }
  }

  // 1
  const groupFilters = resolvedSelectionConstraint?.groups?.map(group => group.filter);
  // 🔴2026-12-23＝**個体で引く**。旧＝番号で引いていた＝印刷の色で照合し、`WX05-005`（デッキもトラッシュも黒）がいても
  //   白のシグニを探せて、黒のシグニを探しても見つからなかった（クラス・レベル・名前が変わったカードも同じ）。
  const matchesIn = (m: Map<string, import('../types').CardData>, n: string): boolean => groupFilters?.length
    ? groupFilters.some(filter => matchesFilter(cardOf(m, n), filter))
    : matchesFilter(cardOf(m, n), resolvedFilter);
  const matchesSearchPool = (n: string): boolean =>
    matchesIn(searchCardMap, n) || (unforcedSearchMap !== null && matchesIn(unforcedSearchMap, n));
  const hasVisible = pool.some(matchesSearchPool);
  // 🆕2026-12-22（報告 ba65b667）＝**デッキ（非公開）を探して候補が無くても、探す画面は出す**。
  //   🔴旧＝画面を出さずに次へ進み、ログにも「該当するカードが無かった」と書いた＝相手に「デッキに無い」ことが伝わった
  //   （候補があっても選ばないことはできるので、本来は区別が付かない）。無かったことは探した本人の画面だけに出す。
  const askEmptyDeckSearch = (): ExecResult => needsInteraction(ctx, {
    type: 'SEARCH', visibleCards: [], maxPick, optional: true,
    revealPicked: a.revealPicked, thenAction: a.then, afterAction: a.afterSearch,
    ...(a.opponentResponds ? { opponentResponds: true } : {}),
    ...(a.opponentResponds && a.from.owner === 'opponent' ? { deckOwner: 'opponent' as const } : {}),
  });
  if (!hasVisible && fromDeck && pool.length > 0) return askEmptyDeckSearch();
  if (!hasVisible) {
    // 🆕2026-12-05（バグ報告 dfeea6d5）＝**探したが該当するカードが無かったことをログに出す**（旧＝何も出ずに「デッキをシャッフル」だけが出た）。
    const noneCtx = addLog(ctx, `${a.from.owner === 'self' ? '' : '相手の'}${fromDeck ? 'デッキ' : 'トラッシュ'}に該当するカードが無かった`);
    if (a.afterSearch) return executeAction(a.afterSearch, noneCtx);
    return done(noneCtx);
  }

  // フィルタがある場合は一致カードのみ表示、ない場合は全体を公開
  const visibleCards = pool.filter(matchesSearchPool);

  // exact 合計を作れないときは選択不能UIを出さず、0枚探索としてシャッフルまで進める。
  if (resolvedSelectionConstraint?.totalLevelExact !== undefined
      && findValidConstrainedSelection(visibleCards, a.upToTarget === false ? maxPick : 0, maxPick,
        resolvedSelectionConstraint, searchCardMap) === null) {
    if (fromDeck) return askEmptyDeckSearch();
    const emptyCtx = { ...ctx, lastProcessedCards: [] };
    if (a.afterSearch) return executeAction(a.afterSearch, emptyCtx);
    return done(emptyCtx);
  }

  return needsInteraction(ctx, {
    type: 'SEARCH',
    visibleCards,
    maxPick,
    optional: a.upToTarget !== false,
    revealPicked: a.revealPicked,
    thenAction: a.then,
    ...(a.handOrField ? { handOrField: true } : {}),
    ...(a.handOrFieldAsDown ? { handOrFieldAsDown: true } : {}),
    afterAction: a.afterSearch,
    selectionConstraint: resolvedSelectionConstraint,
    // 🆕§5.3 `O-309`①／`O-311`＝相手が**自分の**デッキを探す（応答者＝相手／デッキの持ち主＝相手）。
    //   ⚠`opponentResponds` を立てた SEARCH だけに限る＝既存の「相手のデッキを自分が探す」形の応答者を変えない。
    ...(a.opponentResponds ? { opponentResponds: true } : {}),
    ...(a.opponentResponds && a.from.owner === 'opponent' ? { deckOwner: 'opponent' as const } : {}),
  });
}

// 「そうした場合」ゲートの対象アクション型（execSequence の did-it ゲート・タスク12(xxix)③）。
// 条件＝**対象を処理したら lastProcessedCards に記録する型**＝空振りを機械判定できるもの。
// DRAW/SHUFFLE_DECK/GRANT_KEYWORD 等の「常に成功する・記録しない」型は入れてはならない
// （入れると空振りでないのに then を殺す＝過小実行に化ける）。追加時は tmp_gate_matrix 相当の
// 「空振り盤面＝skip／成功盤面＝fire」の両側で必ず検証すること（片側だけ見ると全抑制が満点に見える）。
const DID_IT_GATED_TYPES = new Set<string>([
  'BANISH', 'BOUNCE', 'DOWN', 'FREEZE', 'TRANSFER_TO_DECK', 'TRANSFER_TO_HAND',
  'SEND_TO_ENERGY', 'LIFE_CRASH', 'EXILE',
  'REVEAL', 'TAKE_FROM_UNDER_SIGNI', 'REMOVE_CHARM', 'ADD_TO_FIELD', 'FIELD_SIGNI_TO_ACCE',
]);

// §5.3 `O-323`：成功時消費の usageLimit が観測できるアクション型。
// 既存の「そうした場合」ゲートと同じ lastProcessedCards 契約を使い、TRASH だけはこの用途に限って加える
// （TRASH を DID_IT_GATED_TYPES 自体へ足すと、既存の「そうした場合」全体の挙動が変わるため分離する）。
const SUCCESS_USAGE_ACTION_TYPES = new Set<string>([...DID_IT_GATED_TYPES, 'TRASH']);

// §5.3 `O-398`：`TRASH` を `DID_IT_GATED_TYPES` 自体へ足すことはできない（上のコメントのとおり
// 既存の「そうした場合」全体＝**粗ゲート（`execSequence` の `return done()`）が覆う52箇所**と二重になる）。
// 代わりに**粗ゲートが構造的に見ていない形だけ**を下の細ゲート（プレースホルダ1ステップだけを消費）へ回す。
// 🔴粗ゲートの条件は `target.owner === 'self'` かつ `HAND_CARD|SIGNI|ENERGY_CARD` なので、
//   **相手のゾーンを捨てさせる形**と **`LIFE_CLOTH_CARD`** が丸ごと素通りしていた（実測8ノード）＝
//   空振りでも直後の `CONDITIONAL{IS_MY_TURN}`（＝「そうした場合」）が発火する過剰実行。
//   実害は**相手に利する帰結**に出る（`WXDi-D07-013-E1`＝エナが無くても相手が【エナチャージ１】／
//   `WXDi-P14-060-E1`＝手札が無くても相手が1枚引く／`WD06-018-E1`＝ライフが無くても相手のライフが増える）。
// ⚠対象は **`execTrash` が成功・空振りのどちらの経路でも `lastProcessedCards` を必ず書き直す** 4つの
//   `target.type` に限る（`LIFE_CLOTH_CARD`:2879 / `SIGNI` / `ENERGY_CARD` / `HAND_CARD`:3038）。
//   書き直さない型（`DECK_CARD` 等）を入れると前段の記録を「前段が処理した」と誤読する。
// ⚠`bestEffort`（「できるかぎり」）は空振りが正常系なので除く（粗ゲートと同じ規約）。
// 🔑対話経路（選ばせる TRASH）はここへ来ない＝`resumeSelectTarget` が 0体選択で
//   `stripDidItConditional` を呼ぶ（`:11957`）ので既にゲート済み。ここが埋めるのは**候補0で対話に入らない**経路。
const DID_IT_GATED_TRASH_TARGETS = new Set<string>(['HAND_CARD', 'SIGNI', 'ENERGY_CARD', 'LIFE_CLOTH_CARD']);
function isDidItGatableTrash(action: EffectAction): boolean {
  if (action.type !== 'TRASH') return false;
  const t = action as TrashAction;
  return !t.bestEffort && DID_IT_GATED_TRASH_TARGETS.has(t.target.type);
}
type SuccessUsageMarkedAction = EffectAction & { _successUsageEffectId?: string };
type SuccessUsageMarkerStub = StubAction & { successUsageEffectId: string };

/** SEQUENCE/CONDITIONAL の形を保ったまま、成功を記録できる leaf だけを内部マークする。 */
function markSuccessUsageActions(action: EffectAction, effectId: string): EffectAction {
  if (SUCCESS_USAGE_ACTION_TYPES.has(action.type)) {
    return { ...action, _successUsageEffectId: effectId } as SuccessUsageMarkedAction;
  }
  if (action.type === 'SEQUENCE') {
    return { ...action, steps: action.steps.map(step => markSuccessUsageActions(step, effectId)) };
  }
  if (action.type === 'CONDITIONAL') {
    return {
      ...action,
      then: markSuccessUsageActions(action.then, effectId),
      ...(action.else ? { else: markSuccessUsageActions(action.else, effectId) } : {}),
    };
  }
  return action;
}

function commitSuccessfulUsage<T extends ExecResult>(result: T, effectId: string): T {
  if (!(result.lastProcessedCards?.length)) return result;
  if ((result.ownerState.actions_done ?? []).includes(effectId)) return result;
  return {
    ...result,
    ownerState: {
      ...result.ownerState,
      actions_done: [...(result.ownerState.actions_done ?? []), effectId],
    },
  } as T;
}

/** 対話を跨ぐ leaf は、その leaf 自身の continuation の末尾で成功を確定する。 */
function executeSuccessUsageMarkedAction(
  action: SuccessUsageMarkedAction,
  effectId: string,
  ctx: ExecCtx,
): ExecResult {
  const { _successUsageEffectId: _drop, ...plainAction } = action;
  const result = executeAction(plainAction as EffectAction, { ...ctx, lastProcessedCards: [] });
  if (result.done) return commitSuccessfulUsage(result, effectId);
  const marker: SuccessUsageMarkerStub = {
    type: 'STUB', id: 'INTERNAL_COMMIT_SUCCESS_USAGE', successUsageEffectId: effectId,
  };
  const inner = result.pending.continuation;
  const continuation: EffectAction = inner
    ? { type: 'SEQUENCE', steps: [inner, marker] }
    : marker;
  return { ...result, pending: { ...result.pending, continuation } };
}

const OPTIONAL_COST_STUB_IDS = new Set([
  'OPTIONAL_COST', 'TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST', 'OPTIONAL_TRASH_ENERGY_CLASS',
]);

function isOptionalCostStub(action: EffectAction): action is StubAction {
  return action.type === 'STUB' && OPTIONAL_COST_STUB_IDS.has(action.id);
}

/**
 * 🆕🔴**§5.3 `O-391`(b)（2026-09-15）＝「コストではなく、それ自体が原文の行動」である任意 STUB。**
 *
 * `execSequence` の「任意コストパターン」catch-all は **`STUB` の直後が did-it ゲートなら何でも**
 * 「任意コスト：発動しますか？」の CHOOSE に化けさせ、**pay 枝では `conditional.then` しか実行しない**。
 * コストの実体は `costColors` / `handDiscardGroups` / `exceed` から組むので、
 * **払うものが payload に無い STUB は「支払いが丸ごと消えて帰結だけ走る」**＝原文の行動が起きない。
 * 🔴実測（live 11効果）＝キーはルリグトラッシュへ置かれず／【トラップ】は発動せず／ライフは手札に来ず／
 *   シグニは別ゾーンへ移らないのに、「そうした場合」の帰結だけが走っていた
 *   （`WXDi-P00-068-E1` は帰結が `targetsLastProcessed` なので**両枝とも完全 no-op**だった）。
 * ⚠**専用分岐を持つ id はここへ足さない**＝`NEGATE_ATTACK_ON_TRIGGER` は catch-all の手前に専用分岐があり、
 *   そもそも catch-all に届いていない（足すと二重に do/skip を出す）。
 * ⇒ これらは catch-all から外し、**自前のハンドラ（`execStubPart*`）に do/skip を出させる**。
 *   辞退側は option に `declines` を立てて `resumeChoose` が「そうした場合」を落とす。
 * ⚠**コストの意味を持つ STUB をここへ足さない**（足すと踏み倒しになる＝`NON_COST_MARKER_STUB_IDS` と同じ規約）。
 */
const SELF_ACTING_OPTIONAL_STUB_IDS = new Set<string>([
  'TRASH_OWN_KEY_OPTIONAL',            // キー1枚を場からルリグトラッシュへ（WXK08-010/015/016/017/022）
  'TRAP_OP', 'TRAP_OPERATION',         // 【トラップ】をトラッシュへ／表向きにして発動（WX16-061・WXEX2-15）
  'TRAP_TO_HAND',                      // 【トラップ】1つを手札へ（WX16-028）
  'MOVE_TARGET_SIGNI_TO_OTHER_ZONE',   // シグニを他のシグニゾーンへ配置（WXDi-P00-068）
  'LIFE_TO_HAND_OPTIONAL',             // ライフクロス1枚を手札へ（WXDi-P11-040）
  'CONDITIONAL_TRASH_UNDER_SIGNI',     // シグニの下のカードをトラッシュへ（WXDi-P16-064）
]);

/**
 * 🔴**上の集合のうち、「対話に入らずに `done` した回＝空振り」と機械判定してよい STUB だけ**（`O-391`(b)）。
 *
 * `execSequence` はこの3つの**直前に `lastProcessedCards` を空へ倒し**、
 * 空のまま `done` が返った回だけ直後の `CONDITIONAL{IS_MY_TURN}` を消費する
 * （＝「キーが無い」「ライフクロスが無い」「相手エナが2枚未満」で帰結だけ走るのを止める）。
 * ⚠**条件は2つとも要る**＝①ハンドラが `lastProcessedCards` を**読まない** ②成功時は**必ず対話へ入る**
 *   （対話へ入ればこのゲートは通らず、辞退は `resumeChoose` の `declines` が担当する）。
 * 🔴実測で外した2件がこの条件の反例＝`MOVE_TARGET_SIGNI_TO_OTHER_ZONE` は**選択結果を
 *   `lastProcessedCards` から読み直して自分へ再入する**ので、空へ倒すと**同じ選択を無限に問い続ける**。
 *   `TRAP_OP` は**成功しても `lastProcessedCards` を書かない**ので、空振りと誤判定して帰結を殺す（実測）。
 */
const DID_IT_GATED_STUB_IDS = new Set<string>([
  'TRASH_OWN_KEY_OPTIONAL', 'LIFE_TO_HAND_OPTIONAL', 'CONDITIONAL_TRASH_UNDER_SIGNI',
]);

/**
 * 🆕2026-12-04（`WX08-017`《日進月歩》）＝SEQUENCE の前のステップが変えたパワーを、後のステップの
 * 「パワーN以上の」対象選び（`fieldCandidates` は `ctx.effectivePowers` を読む）へ反映する。
 * 🔴旧＝`effectivePowers` は効果の解決を始めた時点の写しのまま＝「パワーを＋5000する。その後、パワー30000以上の
 *   シグニは〜を得る」で、＋5000 で 30000 に届いたシグニが対象にならなかった。
 * 🔑**ステップの前後で `calcFieldPowers` を計算し、その差を写しへ足す**＝一時修整・ターンを越える修整・
 *   基本パワーの置き換え（`baseSet`）・2倍化・保護・上限・場への付与がすべて同じ計算を通る。
 *   差だけを足すので、写しに入っている画面側の補正（アタックフェイズの減算など）はそのまま残る。
 * ⚠パワーの置き場が1つも変わっていないステップは計算しない（参照の比較）。
 */
const POWER_STORE_KEYS = ['temp_power_mods', 'power_mods_until_opp_turn', 'power_mods_until_next_own_turn', 'field_power_mods',
  'double_power_minus_targets_this_turn', 'power_minus_multipliers_this_turn', 'field_grants_active', 'field_grants_next_opp_turn'] as const;
function withNewTempPowerMods(before: ExecCtx, after: ExecCtx): ExecCtx {
  const same = (b: PlayerState, a: PlayerState) => b === a || POWER_STORE_KEYS.every(k => b[k] === a[k]);
  if (same(before.ownerState, after.ownerState) && same(before.otherState, after.otherState)) return after;
  const em = after.effectsMap ?? new Map<string, CardEffect[]>();
  const turn = after.isOwnerTurn ?? true;
  const phase = after.currentPhase as import('../types').TurnPhase | undefined;
  const pb = calcFieldPowers(before.ownerState, before.otherState, turn, em, after.cardMap, phase);
  const pa = calcFieldPowers(after.ownerState, after.otherState, turn, em, after.cardMap, phase);
  let powers: Map<string, number> | undefined;
  for (const [n, v] of pa) {
    const prev = pb.get(n);
    if (prev === undefined || prev === v || !Number.isFinite(v - prev)) continue;
    powers ??= new Map(after.effectivePowers ?? []);
    const cur = powers.get(n) ?? prev;
    powers.set(n, cur + (v - prev));
  }
  return powers ? { ...after, effectivePowers: powers } : after;
}

/** 外側の残りの手順（無ければ空）を、発動元が変わっていれば戻してからつなぐ（`restoreAbilitySource`）。 */
function restoreRest(result: ExecResult, ctx: ExecCtx, rest: EffectAction[]): EffectAction[] {
  if (rest.length === 0) return rest;
  const all = restoreAbilitySource(result, ctx, rest.length === 1 ? rest[0] : { type: 'SEQUENCE', steps: rest } as SequenceAction);
  return (all as StubAction).id === 'INTERNAL_RESTORE_ABILITY_SOURCE' ? [all] : rest;
}

/** その条件が「公開した札／一番上の札」のレベルを見ているなら、見ている札を返す。 */
function levelSubjectOf(cond: import('../types/effects').Condition, ctx: ExecCtx): string | undefined {
  if (cond.type !== 'LAST_PROCESSED_MATCHES' && cond.type !== 'DECK_TOP_MATCHES') return undefined;
  if (cond.levelAs !== undefined || (cond.filter?.level === undefined && !cond.filter?.levelParity)) return undefined;
  if (cond.type === 'DECK_TOP_MATCHES') return cond.owner === 'self' ? ctx.ownerState.deck[0] : undefined;
  return ctx.lastProcessedCards?.length === 1 ? ctx.lastProcessedCards[0] : undefined;
}

/**
 * 🆕2026-12-23（公式FAQ `WD21-001`・`WD21-012`）＝「レベル１の場合〜。レベル２の場合〜」のように**1つの効果がレベルで枝分かれする**とき、
 *   レベルの読み替えができる札（《羅星　≡チドウ≡》）は**どのレベル1つとして扱うか**を選ぶ（「全てのレベルを一度に参照することはできません」）。
 *   🔴旧＝読み替えられる全部のレベルの枝が成立していた（並列の枝）／必ず最初の枝になっていた（else の連鎖）。
 */
function askLevelReference(steps: EffectAction[], ctx: ExecCtx, rebuild: (steps: EffectAction[]) => EffectAction): ExecResult | null {
  if (steps[0]?.type !== 'CONDITIONAL') return null;
  const conds: import('../types/effects').Condition[] = [];
  let subject: string | undefined;
  const mapCond = (a: EffectAction, f: (c: import('../types/effects').Condition) => import('../types/effects').Condition): EffectAction => {
    if (a.type !== 'CONDITIONAL') return a;
    return { ...a, condition: f(a.condition), ...(a.else ? { else: mapCond(a.else, f) } : {}) } as EffectAction;
  };
  for (const s of steps) mapCond(s, c => {
    const n = levelSubjectOf(c, ctx);
    if (n && (subject === undefined || subject === n)) { subject = n; conds.push(c); }
    return c;
  });
  const card = subject ? cardOf(ctx.cardMap, subject) : undefined;
  if (conds.length < 2 || !card?.levelAliases?.length) return null;
  const levels = [...new Set([parseInt(card.Level ?? '', 10), ...card.levelAliases])].filter(Number.isFinite).sort((x, y) => x - y);
  const subj = subject;
  return needsInteraction(addLog(ctx, `${card.CardName}をどのレベルとして扱うか選ぶ`), {
    type: 'CHOOSE', count: 1,
    options: levels.map(lv => ({
      id: `level_as_${lv}`, label: `レベル${lv}として扱う`, available: true,
      action: rebuild([{ type: 'STUB', id: 'INTERNAL_FOCUS_REVEALED', value: 'keep', revealed: ctx.lastProcessedCards ?? [] } as unknown as EffectAction,
        ...steps.map(s => mapCond(s, c => (levelSubjectOf(c, ctx) === subj ? { ...c, levelAs: lv } as import('../types/effects').Condition : c)))]),
    })),
  });
}

/** 「対象になったとき」に誘発する能力を持つカードが場にいるか。 */
function anyTargetedWatcher(ctx: ExecCtx): boolean {
  return [ctx.ownerState, ctx.otherState].some(st => [
    ...fieldSigniStacks(st).flatMap(z => (z?.at(-1) ? [z.at(-1)!] : [])), ...lrigZoneTops(st.field).filter((n): n is string => !!n),
  ].some(n => [...liveEffectsOf(ctx, n), ...grantedEffectsOf(st, n)].some(e => e.timing?.includes('ON_TARGETED'))));
}
/**
 * 「〜を対象とし、〈条件〉の場合、それを〜」で、条件が成り立たない＝対象を選んでも何も起きないか。
 *   🔴2026-12-24（報告 `b27f27df`・`0397ffdf`＝`WX21-006`）＝旧は条件を見る前に対象を選ばせ、選んでも何も起きなかった
 *   （相手のシグニがいなければ「対象を取れない」と、違う理由をログに出した）。
 * - 残りの手順が**すべて**成り立たない条件つき（または、その条件に続く「そうした場合」）のときだけ。
 * - 条件が選んだ対象そのものを見る形・「代わりに」がある形は対象を選んでから決まる＝当てはまらない。
 * - 対象になること自体で誘発する能力が場にあるなら、ルールどおり対象を選ばせる。
 */
function unmetTargetSequence(steps: EffectAction[], i: number, ctx: ExecCtx): boolean {
  const head = steps[i] as StubAction;
  if (ctx.keepUnmetTarget || head?.type !== 'STUB' || head.id !== 'SELECT_TARGET_ONLY') return false;
  const rest = steps.slice(i + 1).filter(s => !(s.type === 'STUB' && (s as StubAction).id === 'STORE_LAST_PROCESSED_TARGETS'));
  if (rest.length === 0) return false;
  for (const [k, s] of rest.entries()) {
    if (s.type !== 'CONDITIONAL' || (s as ConditionalAction).else) return false;
    const cond = (s as ConditionalAction).condition;
    if (cond.type === 'IS_MY_TURN' || cond.type === 'PAID_ADDITIONAL_COST') { if (k === 0) return false; continue; }
    if (/last|stored|target/i.test(JSON.stringify(cond)) || evalCondition(cond, ctx)) return false;
  }
  return !anyTargetedWatcher(ctx);
}

/** 場のシグニを別の領域へ動かす処理（除外・バニッシュは含めない＝「バニッシュしたシグニ」はレゾナも数える）。 */
function movesFieldSigni(step: EffectAction | undefined): boolean {
  if (step?.type === 'TRANSFER_TO_DECK') return (step as TransferToDeckAction).source?.type === 'SIGNI';
  return (step?.type === 'TRASH' || step?.type === 'BOUNCE') && (step as TrashAction | BounceAction).target?.type === 'SIGNI';
}

/**
 * 🆕2026-12-24（公式FAQ `WX26-P1-005`）＝「この方法でデッキの一番下に置いたカード1枚につき」は**実際に置かれた枚数**＝
 *   除外されたクラフト・ルリグデッキに戻ったレゾナは数えない。場のシグニを動かした**直後**の手順の参照に `arrivedOnly` を刻む
 *   （対話をまたぐと残りの手順だけが渡るので、分かれる前のここで刻む）。
 */
function markArrivedCounts(steps: EffectAction[]): EffectAction[] {
  const mark = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(mark);
    if (!v || typeof v !== 'object') return v;
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mark(x)]));
    return o.$ref === 'last_processed_count' ? { ...o, arrivedOnly: true } : o;
  };
  if (!steps.some(movesFieldSigni)) return steps;
  return steps.map((s, i) => (movesFieldSigni(steps[i - 1]) && JSON.stringify(s).includes('"last_processed_count"') ? mark(s) as EffectAction : s));
}

function execSequence(seq: SequenceAction, ctx: ExecCtx): ExecResult {
  const a: SequenceAction = { ...seq, steps: markArrivedCounts(seq.steps) };
  if (a.snapshotLastProcessedForConditionals) {
    const askLv = askLevelReference(a.steps, ctx, steps => ({ type: 'SEQUENCE', steps: [steps[0], { ...a, steps: steps.slice(1) }] } as SequenceAction));
    if (askLv) return askLv;
    const snapshotCtx = { ...ctx, lastProcessedCards: [...(ctx.lastProcessedCards ?? [])] };
    const resolvedSteps = a.steps.flatMap(step => {
      if (step.type !== 'CONDITIONAL') return [step];
      const conditional = step as ConditionalAction;
      if (evalCondition(conditional.condition, snapshotCtx)) return [conditional.then];
      return conditional.else ? [conditional.else] : [];
    });
    return execSequence({ type: 'SEQUENCE', steps: resolvedSteps }, ctx);
  }
  let cur = ctx;
  for (let i = 0; i < a.steps.length; i++) {
    const step = a.steps[i];
    if (unmetTargetSequence(a.steps, i, cur)) {
      return done(addLog({ ...cur, lastProcessedCards: [] }, '条件を満たしていない：この効果は何もしない'));
    }
    if (step.type === 'CONDITIONAL') {
      const askLv = askLevelReference(a.steps.slice(i), cur, steps => ({ type: 'SEQUENCE', steps } as SequenceAction));
      if (askLv) return askLv;
    }
    // リコレクトゲート：条件未達なら残りステップをすべてスキップ
    if (step.type === 'RECOLLECT_GATE') {
      const gate = step as import('../types/effects').RecollectGateAction;
      // 使用中のアーツ自身（sourceCardNum）はまだルリグトラッシュに置かれていない扱いのため数えない。
      // エンジンでは使用時に先行してlrig_trashへ移すため、source分を除外して正しい枚数にする。
      const artsInLrigTrash = (cur.ownerState.lrig_trash ?? []).filter(
        n => n !== cur.sourceCardNum && cur.cardMap.get(n)?.Type === 'アーツ'
      ).length;
      if (artsInLrigTrash < gate.minArts) {
        return done(addLog(cur, `リコレクト条件未達（アーツ${artsInLrigTrash}枚 / 必要${gate.minArts}枚以上）`));
      }
      cur = addLog(cur, `リコレクト条件達成（アーツ${artsInLrigTrash}枚）`);
      continue;
    }
    // 条件付き任意コストの「包み形」＝CONDITIONAL{ <ゲート条件>, then: STUB OPTIONAL_COST系 }（46効果・タスク12(xi)）。
    // 原文「<ゲート>の場合、<コスト>を支払ってもよい。そうした場合、<本体>」を parser がこの形で表現する
    // （ゲートは「支払ってもよい」に掛かるので、この入れ子は表現として正しい）。
    // ⚠従来は Pattern ④/⑤ が「STUB が SEQUENCE の直下ステップ」だけを見ていたため包み形にマッチせず、
    //   execStubPart1 のエッジケース（pay/skip とも no-op）に落ちていた。その結果:
    //     (a) コストを払わなくても直後の CONDITIONAL{IS_MY_TURN, then:<本体>} が実行される＝**コスト踏み倒し**
    //     (b) ゲート条件がプロンプトにしか掛からず、条件を満たさなくても本体が実行される＝**過剰効果**
    //   ここでゲートを評価して包みを解き、既存の Pattern ④/⑤ に委譲することで両方を解消する。
    if (step.type === 'CONDITIONAL') {
      const wrapCond = step as ConditionalAction;
      const wrapStub = wrapCond.then as import('../types/effects').StubAction;
      // 🆕`DECLARE_COLOR_COND_ENERGY_TRASH` を追加（2026-09-11・§5.3 `O-320`・`SPDi43-22-E1`）＝
      //   parser がこの STUB の catch-all から「場に《X》がいる場合」を外して `CONDITIONAL` へ出したので、
      //   **ゲート不成立のときに対の「そうした場合」本体（＝【シャドウ】付与）もスキップする**必要がある。
      //   🔴足さないと「条件を満たさなくても本体が実行される」＝この分岐のコメント (b) そのものに戻る。
      const OPT_IDS_WRAP = ['OPTIONAL_COST', 'TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST', 'OPTIONAL_TRASH_ENERGY_CLASS',
        'DECLARE_COLOR_COND_ENERGY_TRASH'];
      if (wrapStub?.type === 'STUB' && OPT_IDS_WRAP.includes(wrapStub.id) && !wrapCond.else) {
        if (evalCondition(wrapCond.condition, cur)) {
          // ゲート成立＝包みを解いて「STUB が直下ステップ」の正準形に直し、Pattern ④/⑤ へ委譲する
          const unwrapped: SequenceAction = { type: 'SEQUENCE', steps: [wrapStub, ...a.steps.slice(i + 1)] };
          return executeAction(unwrapped, cur);
        }
        // ゲート不成立＝任意コストを提示しないだけでなく、対になる「そうした場合」の本体もスキップする。
        // （本体は直後の CONDITIONAL{IS_MY_TURN|PAID_ADDITIONAL_COST}＝parser が「そうした場合」に使う形）
        const bodyIdx = a.steps.findIndex((s, idx) => {
          if (idx <= i) return false;
          if (s?.type !== 'CONDITIONAL') return false;
          const c = (s as ConditionalAction).condition.type;
          return c === 'IS_MY_TURN' || c === 'PAID_ADDITIONAL_COST';
        });
        cur = addLog(cur, '任意コストの条件を満たさない（スキップ）');
        if (bodyIdx > i) { i = bodyIdx; continue; }   // 本体ごと読み飛ばす
        continue;
      }
    }
    // LRIG_UNDER_TO_TRASH ゲート：センタールリグの下からN枚をルリグトラッシュへ（エクシード相当）。
    // 「そうした場合」効果のため、下のカードがN枚未満なら置けず残りステップをスキップ（WX05-007）。
    if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'LRIG_UNDER_TO_TRASH') {
      const gateLUT = step as import('../types/effects').StubAction;
      const needLUT = typeof gateLUT.value === 'number' ? gateLUT.value : parseInt(String(gateLUT.value ?? '0'), 10) || 0;
      const lrigLUT = [...cur.ownerState.field.lrig];
      const underCountLUT = lrigLUT.length - 1; // 現センタールリグ（末尾）を除いた下のカード枚数
      if (underCountLUT < needLUT) {
        return done(addLog(cur, `センタールリグの下が${underCountLUT}枚（必要${needLUT}枚）→ 置けないため以降スキップ`));
      }
      const movedLUT = lrigLUT.splice(0, needLUT); // 下（スタック先頭）からN枚
      cur = {
        ...cur,
        ownerState: { ...cur.ownerState, field: { ...cur.ownerState.field, lrig: lrigLUT }, lrig_trash: [...cur.ownerState.lrig_trash, ...movedLUT] },
        logs: [...cur.logs, `センタールリグの下から${needLUT}枚をルリグトラッシュに置いた`],
      };
      continue;
    }
    // TARGET_AND_DISCARD_HAND: 対戦相手シグニを対象とし手札を捨ててバニッシュ/バウンス/パワー変更など
    // 直後の CONDITIONAL(IS_MY_TURN) は「捨てた場合の効果」のプレースホルダーなので消費し、
    // その then を対象シグニへの適用アクションに使う（素通しすると二重実行になる）
    if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'TARGET_AND_DISCARD_HAND') {
      // パーサーが then の target.owner を 'self'/'any' と誤生成するため 'opponent' に修正（SEQUENCE内も再帰）
      const fixOwnerTADH = (act: EffectAction): EffectAction => {
        if (!act || typeof act !== 'object') return act;
        if (act.type === 'SEQUENCE') {
          return { ...act, steps: (act as SequenceAction).steps.map(fixOwnerTADH) } as SequenceAction;
        }
        if (['BANISH', 'BOUNCE', 'DOWN', 'FREEZE', 'GRANT_KEYWORD', 'POWER_MODIFY', 'TRANSFER_TO_DECK'].includes(act.type)) {
          const withTgt = act as unknown as { target?: { owner?: string; [k: string]: unknown }; [k: string]: unknown };
          if (withTgt.target && (withTgt.target.owner === 'self' || withTgt.target.owner === 'any')) {
            return { ...withTgt, target: { ...withTgt.target, owner: 'opponent' } } as unknown as EffectAction;
          }
        }
        return act;
      };
      const nextTADH = i + 1 < a.steps.length ? a.steps[i + 1] : undefined;
      let thenTADH: EffectAction = {
        type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1 },
      } as import('../types/effects').BanishAction;
      let restIdxTADH = i + 1;
      if (nextTADH?.type === 'CONDITIONAL' && (nextTADH as ConditionalAction).condition.type === 'IS_MY_TURN') {
        thenTADH = fixOwnerTADH((nextTADH as ConditionalAction).then);
        restIdxTADH = i + 2;
      }
      const remaining = a.steps.slice(restIdxTADH);
      const cont: EffectAction | undefined = remaining.length > 0
        ? (remaining.length === 1 ? remaining[0] : { type: 'SEQUENCE', steps: remaining } as SequenceAction)
        : undefined;
      const cands = fieldCandidates(cur.otherState, { cardType: 'シグニ' }, cur.cardMap, cur.effectivePowers, cur.allColorSigniNums, cur.fieldSigniExtraColors);
      // 対象シグニに then を適用（applyDirectActionが正しいカードを特定）、その後手札1枚捨て
      const discardCont: EffectAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: 1 } } as import('../types/effects').TrashAction;
      const fullCont: EffectAction = cont
        ? { type: 'SEQUENCE', steps: [discardCont, cont] } as SequenceAction
        : discardCont;
      return selectOrInteract(cands, 1, false, 'opp_field', thenTADH, fullCont, cur);
    }
    // NEGATE_ATTACK_ON_TRIGGER: 「そのアタックを無効にしてもよい」（WXDi-P11-055）
    // 直後の CONDITIONAL(IS_MY_TURN) は「そうした場合」のプレースホルダーとして消費する
    if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'NEGATE_ATTACK_ON_TRIGGER') {
      const nextNAT = i + 1 < a.steps.length ? a.steps[i + 1] : undefined;
      const thenNAT: EffectAction[] = [];
      let restIdxNAT = i + 1;
      if (nextNAT?.type === 'CONDITIONAL' && (nextNAT as ConditionalAction).condition.type === 'IS_MY_TURN') {
        thenNAT.push((nextNAT as ConditionalAction).then);
        restIdxNAT = i + 2;
      }
      const remainingNAT = a.steps.slice(restIdxNAT);
      const cancelFlagStub: import('../types/effects').StubAction = { type: 'STUB', id: 'SET_CANCEL_ATTACK_FLAG' };
      const yesSteps: EffectAction[] = [cancelFlagStub as EffectAction, ...thenNAT, ...remainingNAT];
      const yesAction: EffectAction = yesSteps.length === 1
        ? yesSteps[0]
        : { type: 'SEQUENCE', steps: yesSteps } as SequenceAction;
      const noopNAT: SequenceAction = { type: 'SEQUENCE', steps: [] };
      return needsInteraction(cur, {
        type: 'CHOOSE',
        options: [
          { id: 'yes', label: 'アタックを無効にする', action: yesAction, available: true },
          { id: 'no',  label: '無効にしない',           action: noopNAT as EffectAction, available: true },
        ],
        count: 1,
      });
    }
    // COST_COLOR_SELECT: コスト色に基づき次のSEARCHに色フィルタを適用
    if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'COST_COLOR_SELECT') {
      const ccStub = step as import('../types/effects').StubAction;
      const colors = ccStub.costColors ?? [];
      const nextSearchStep = i + 1 < a.steps.length ? a.steps[i + 1] : undefined;
      if (nextSearchStep?.type === 'SEARCH' && colors.length > 0) {
        const searchStep = nextSearchStep as SearchAction;
        const afterRemaining = a.steps.slice(i + 2);
        const uniqueColors = [...new Set(colors)];
        if (uniqueColors.length === 1) {
          // 色が1種類: 色フィルタ付きSEARCHを直接実行
      const coloredSearch: SearchAction = { ...searchStep, filter: { ...searchStep.filter, color: uniqueColors[0] } };
          const newSteps = [coloredSearch as EffectAction, ...afterRemaining];
          return execSequence({ type: 'SEQUENCE', steps: newSteps } as SequenceAction, addLog(cur, `コスト色選択：${uniqueColors[0]}`));
        } else {
          // 色が複数: CHOOSEで色を選択させ、各色のSEARCHを実行
      const afterCont: EffectAction | undefined = afterRemaining.length > 0
            ? (afterRemaining.length === 1 ? afterRemaining[0] : { type: 'SEQUENCE', steps: afterRemaining } as SequenceAction)
            : undefined;
          const opts = uniqueColors.map(c => ({
            id: c, label: `《${c}》のシグニをサーチ`, available: true,
            action: (() => {
              const cs: SearchAction = { ...searchStep, filter: { ...searchStep.filter, color: c } };
              return afterCont ? { type: 'SEQUENCE', steps: [cs as EffectAction, afterCont] } as SequenceAction : cs as EffectAction;
            })(),
          }));
          return needsInteraction(addLog(cur, 'コスト色選択：サーチする色を選んでください'), {
            type: 'CHOOSE', options: opts, count: 1,
          });
        }
      }
      cur = addLog(cur, 'コスト色選択（スキップ）');
      continue;
    }
    // DECLARE_NUMBER: 数字を宣言し、次のGRANT_KEYWORD(シャドウ:{declaredNumberPowerEq:true})に反映
    // ⚠**この横取りは「次が GRANT_KEYWORD」＝シャドウのパワー宣言のときだけ**。
    // 🔴**2026-08-22（§6.4 O-41）まで、それ以外は `continue` で宣言そのものを黙って飛ばしていた**＝
    //   `SEQUENCE` の中の `DECLARE_NUMBER` は**一度も数字を宣言しないまま**後段へ進み、宣言値を読む
    //   `levelEqDeclaredNumber` / `DECK_TOP_CHECK_LEVEL_*` / `useDeclaredCount` が軒並み空振りしていた
    //   （live で `DECLARE_NUMBER` を持つ30カードのほとんどがこの形）。裸の `DECLARE_NUMBER` だけが
    //   `execStub` 側の CHOOSE に届いていたので、golden も片側しか踏んでいなかった。
    //   フォールバックは**素通りではなく通常の STUB 実行**＝下の汎用ステップ実行に落として CHOOSE を出す。
    if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'DECLARE_NUMBER'
        && i + 1 < a.steps.length && a.steps[i + 1]?.type === 'GRANT_KEYWORD') {
      const grantDN = a.steps[i + 1] as GrantKeywordAction;
      const remaining = a.steps.slice(i + 2);
      // 🆕2026-12-16（ユーザー指示）＝**数字の入力**（0〜99999）。選択肢は CPU と自動回答の代表値（画面には出さない）。
      //   宣言した数は `SET_DECLARED_NUMBER` で `declared_number` へ＝続き（`continuation`）の付与（`declaredNumberPowerEq`）がそれを読む。
      const powerValues = [0, 1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000, 9000, 10000, 12000, 15000, 20000];
      const setPower = (pw: number) => ({ type: 'STUB', id: 'SET_DECLARED_NUMBER', value: pw } as import('../types/effects').StubAction) as EffectAction;
      const optsDN = powerValues.map(pw => ({ id: String(pw), label: String(pw), available: true, action: setPower(pw) }));
      return needsInteraction(addLog(cur, '数字を入力してください（0〜99999・シャドウが適用されるパワー）'), {
        type: 'CHOOSE', options: optsDN, count: 1,
        numberInput: { min: 0, max: 99999, action: setPower(0) },
        continuation: { type: 'SEQUENCE', steps: [grantDN, ...remaining] } as SequenceAction,
      });
    }
    // 任意コストパターン: STUB(各種任意コスト) → CONDITIONAL(IS_MY_TURN|PAID_ADDITIONAL_COST)
    // IS_MY_TURN は旧パーサーのプレースホルダー、PAID_ADDITIONAL_COST は明示的な支払い結果条件。
    // 🔴🆕**§5.3 `O-413`（2026-09-15）＝この catch-all は「STUB の直後が did-it ゲート」だけを見ている**＝
    //   **コストでも何でもない内部マーカー STUB** がその位置に来ると「任意コスト：発動しますか？」を出し、
    //   **skip を選ぶと後続が全部落ちる**（実測＝`WX12-032-E1` は対象宣言を引き上げた結果
    //   `STORE_LAST_PROCESSED_TARGETS` がゲートの直前に来て、バニッシュが丸ごと不発になった）。
    //   ⇒ **自前のハンドラを持つ宣言系マーカーは除外する**（`execStubPart1` が `done` を返すだけの型）。
    //   ⚠**除外リストに足してよいのは「支払いの意味を持たない」STUB だけ**（コスト系を足すと踏み倒しになる）。
    const NON_COST_MARKER_STUB_IDS = ['SELECT_TARGET_ONLY', 'STORE_LAST_PROCESSED_TARGETS'];
    if (step.type === 'STUB'
        && !NON_COST_MARKER_STUB_IDS.includes((step as import('../types/effects').StubAction).id)
        && !SELF_ACTING_OPTIONAL_STUB_IDS.has((step as import('../types/effects').StubAction).id)) {
      const nextStep = i + 1 < a.steps.length ? a.steps[i + 1] : undefined;
      if (nextStep?.type === 'CONDITIONAL' &&
          ['IS_MY_TURN', 'PAID_ADDITIONAL_COST'].includes((nextStep as ConditionalAction).condition.type)) {
        let conditional = nextStep as ConditionalAction;
        const remaining = a.steps.slice(i + 2);
        let cont: EffectAction | undefined = remaining.length > 0
          ? (remaining.length === 1 ? remaining[0] : { type: 'SEQUENCE', steps: remaining } as SequenceAction)
          : undefined;
        // 二段以上の任意コストだけは、後続を外側 CHOOSE の無条件 continuation にしない。
        // pay 枝へ畳むことで内側の任意コストが同じ dispatcher に再入し、各 skip が後段を止める。
        // 帰結が通常 action の25箇所は従来どおり cont に残し、独立した後続を過小実行にしない。
        if (remaining.length > 0 && isOptionalCostStub(conditional.then)) {
          conditional = {
            ...conditional,
            then: { type: 'SEQUENCE', steps: [conditional.then, ...remaining] } as SequenceAction,
          };
          cont = undefined;
        }
        const noopAction: SequenceAction = { type: 'SEQUENCE', steps: [] };
        const stub = step as import('../types/effects').StubAction;
        const costColors = stub.costColors ?? [];

        // ルリグ下の任意コスト。対象カードを先に保持する専用機構を持たない
        // WXDi-P05-009 は、解決中に割り込みがないため「支払い→トラッシュ選択」で
        // 最終盤面が一致する。消費自体は既存 INTERNAL_CONSUME_LRIG_UNDER を再利用する。
        if (stub.id === 'OPTIONAL_LRIG_UNDER_COST') {
          // 🆕**§5.3 `O-60` 第57バッチ（2026-09-03）＝枚数と範囲は payload で受け取る。**
          //   省略時は従来どおり「センタールリグの下から1枚」。
          //   `fromAllLrigs`＝原文「**あなたの**ルリグの下からカードを**合計**N枚」＝
          //   センターとアシスト両方の下を合わせて数える（`WXDi-CP02-002/003/004`）。
          const lucSpec = stub.lrigUnderCost;
          const lucCount = lucSpec?.count ?? 1;
          const lucAll = lucSpec?.fromAllLrigs ?? false;
          const underCountOf = (stack: string[] | undefined | null) => (stack && stack.length > 1 ? stack.length - 1 : 0);
          const lrigStack = cur.ownerState.field.lrig;
          const availUnder = underCountOf(lrigStack)
            + (lucAll ? underCountOf(cur.ownerState.field.assist_lrig_l) + underCountOf(cur.ownerState.field.assist_lrig_r) : 0);
          const hasUnder = availUnder >= lucCount;
          const underCard = lrigStack.length >= 2 ? lrigStack.at(-2) : undefined;
          const underName = underCard ? (cur.cardMap.get(underCard)?.CardName ?? underCard) : null;
          const payAction: EffectAction = {
            type: 'SEQUENCE',
            steps: [
              {
                type: 'STUB', id: 'INTERNAL_CONSUME_LRIG_UNDER', value: lucCount,
                ...(lucSpec ? { lrigUnderCost: lucSpec } : {}),
              } as import('../types/effects').StubAction,
              conditional.then,
            ],
          };
          return needsInteraction(addLog(cur, `ルリグ下のカード${lucCount}枚を使用して発動しますか？`), {
            type: 'CHOOSE',
            count: 1,
            options: [
              {
                id: 'pay',
                available: hasUnder,
                label: underName && lucCount === 1
                  ? `ルリグ下（${underName}）を使用して発動`
                  : `ルリグ下のカード${lucCount}枚を使用して発動`,
                action: payAction,
              },
              {
                id: 'skip',
                available: true,
                label: 'スキップ',
                action: (conditional.else ?? noopAction) as EffectAction,
              },
            ],
            ...(cont ? { continuation: cont } : {}),
          });
        }

        // 🔴🆕**SOUL_OP のコスト先取りは撤去した**（§5.3 `O-60` 第57バッチ＝`O-228`・2026-09-03）。
        //   ここは `SEQUENCE[STUB{SOUL_OP}, CONDITIONAL{IS_MY_TURN}]` を見つけると
        //   「ソウルを使用して発動しますか？」を出し、**効果元シグニの下のカード**を探していた。
        //   ⇒ **live で当たっていた6効果すべてで原文がそんなコストを要求していなかった**＝
        //     原文は「〈センター／この／あなたの〉**ルリグ**の下からカードN枚をルリグトラッシュに
        //     置いてもよい」（`WXDi-P04-009` / `WXDi-P06-009` / `WXDi-CP02-002〜004`）。
        //   さらに `available: hasSoul` は**効果元がシグニゾーンに居ること**を要求するので、
        //     効果元がルリグ／アーツ／ピースの6効果は**支払い肢が常に選べず恒久 no-op** だった。
        //   ⇒ 正しい受け皿は既存の `OPTIONAL_LRIG_UNDER_COST`（すぐ上）＝parser の
        //     `makeSoulOpStub` が「置いて**もよい**」形をそちらへ振り分ける。
        //   ⚠**復活させないこと**＝`SOUL_OP` は「ルリグの下／ルリグトラッシュ／ルリグデッキを跨ぐ
        //     操作」10種の受け皿であって、ソウル（シグニの下のカード）のコストではない。

        // 🔴**LRIG_UNDER_CARD_OP のコスト先取りは撤去した**（§5.3 `O-77`・2026-08-29）。
        //   ここは `SEQUENCE[STUB{LRIG_UNDER_CARD_OP}, CONDITIONAL]` を見つけると
        //   「シグニ下のカードを使用して発動しますか？」を出し、払うと `INTERNAL_CONSUME_SOUL` が
        //   **効果元シグニの下のカードをルリグトラッシュへ捨てて**いた。
        //   ⇒ **live 8効果すべてで原文がそんなコストを要求していなかった**（「このシグニを場から
        //     デッキの一番下に置いてもよい」「トラッシュから2枚までデッキに加えてもよい」等）。
        //   さらに `available: hasUnder` なので、**下にカードが無いシグニでは「スキップ」しか選べず
        //     能力が一度も発動できなかった**（大多数がこれ）。`SPDi43-26-E1` に至っては効果元が
        //     **ルリグ**でシグニゾーンに居ないため、payload を正しく持っているのに恒久 no-op だった。
        //   ⇒ 正しい文型は parser が `TRANSFER_TO_DECK{optional:true}` を吐き、スキップ時は
        //     `stripDidItConditional` が「そうした場合」を無効化する（先例 `WX24-P2-075-E1`）。
        //   ⚠**復活させないこと**＝この id は「ルリグデッキ下操作」ではなく22文型の catch-all で、
        //     ここに戻すと**無関係な効果が盤面のカードを失う**（`O-60` 第2バッチと同じ壊れ方）。

        // OPTIONAL_HAND_REVEAL_NAMED: 名前指定カードを手札から任意公開 → そうした場合 conditional.then
        if (stub.id === 'OPTIONAL_HAND_REVEAL_NAMED') {
          // 🆕**§5.3 `O-60` 第36バッチ（2026-09-03）＝カード名は payload で受け取る。**
          // 🔴旧実装は `EffectText + BurstText` に `/《([^《》]+)》を公開/` を当てていたが、原文は
          //   「《X》**１枚を**公開してもよい」＝間に枚数が入るので**当たらず空文字**になり、
          //   公開の選択肢が常に `available:false`（＝「そうした場合」が永久に成立しない）だった。
          const targetName = stub.optionalHandRevealNamed?.cardName ?? '';
          const hasCard = targetName
            ? cur.ownerState.hand.some(cn => cur.cardMap.get(cn)?.CardName === targetName)
            : false;
          const optionsOHRN = [
            { id: 'reveal', available: hasCard,
              label: targetName ? `《${targetName}》を公開する` : '公開する',
              // 公開記録（ON_REVEALED_FROM_HANDトリガー検出用）を挟んでから then を実行
              action: { type: 'SEQUENCE', steps: [
                // 🆕**§5.3 `O-60` 第72バッチ（2026-09-05）＝公開したカード名は payload で渡す。**
                // 🔴渡さなかったので、受け側が `EffectText + BurstText` に `/《([^《》]+)》を公開/` を
                //   当て直していた＝原文は「《X》**１枚を**公開してもよい」で**1本も当たらず**、
                //   公開の記録（`hand_revealed_just`）が1度も立たなかった（`ON_REVEALED_FROM_HAND` が不発）。
                //   ここでは payload の `targetName` が既に手元にある＝**原文を読み直す理由がそもそも無かった**。
                { type: 'STUB', id: 'INTERNAL_MARK_REVEALED_NAMED',
                  optionalHandRevealNamed: { cardName: targetName } } as StubAction,
                conditional.then,
              ] } as EffectAction },
            { id: 'skip', label: '公開しない', action: (conditional.else ?? noopAction) as EffectAction, available: true },
          ];
          const pendingOHRN: PendingInteractionDef = {
            type: 'CHOOSE', options: optionsOHRN, count: 1,
            ...(cont ? { continuation: cont } : {}),
          };
          return needsInteraction(addLog(cur, `《${targetName}》を公開しますか？`), pendingOHRN);
        }

        // TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST: 相手シグニを対象にして任意色コスト支払い
        // パーサーが conditional.then の target.owner を 'self' と誤生成するため修正する
        if (stub.id === 'TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST') {
          const toHWTOSOC = (s: string) => s.replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
          const declaredTargetTOSOC = stub.optionalCostTarget;
          // 🔴§5.3 `O-325`＝**「あなたの場のいずれかのシグニと共通するクラス」は効果の持ち主の場で潰す。**
          //   この呼び出しは候補が相手フィールドなので `resolveDynamicFilter` へ `otherState` を
          //   `ownerSt` として渡している（`placedThisTurn` 等の**対象側**キーがそれを要求する）＝
          //   caster 側のキーだけ**先に**潰してから渡さないと意味が反転する。
          const declaredRawFilterTOSOC = declaredTargetTOSOC?.filter
            ? resolveClassMatchesAnyFieldSigni(declaredTargetTOSOC.filter, cur.ownerState, cur.cardMap)
            : undefined;
          const declaredFilterTOSOC = declaredRawFilterTOSOC
            ? resolveDynamicFilter(declaredRawFilterTOSOC, cur.otherState, cur.cardMap, cur.ownerState,
                cur.lastProcessedCards, cur.effectivePowers, cur.sourceCardNum, cur.triggeringCardNum, undefined, cur.fieldSigniExtraColors, cur.allColorSigniNums)
            : undefined;
          // 🆕§5.3 `O-515`＝宣言済み（store が埋まり、本体が `targetsStored`）なら、可否は「宣言した札がまだ相手の場に居るか」で見る。
          //   🔴フィルタで測り直すと、宣言で `lastProcessedCards` が宣言した札に置き換わっているので
          //   `levelEqLastDownedLrig` 等の照応フィルタが解けず、**支払いを提示せずに降りる**（`WX24-P1-040-E1` で実測）。
          const declaredStoreTOSOC = (cur.storedTargetCards ?? []).length > 0 && JSON.stringify(conditional).includes('"targetsStored":true')
            ? (cur.storedTargetCards ?? []) : null;
          const targetAvailableTOSOC = declaredStoreTOSOC
            ? declaredStoreTOSOC.some(n => fieldSigniStacks(cur.otherState).some(st => st?.at(-1) === n))
            : declaredTargetTOSOC?.type === 'LRIG'
            ? cur.otherState.field.lrig.length > 0
            : declaredTargetTOSOC?.type === 'TRASH_CARD'
              ? cur.ownerState.trash.some(cn => matchesFilter(cardOf(cur.cardMap, cn), declaredTargetTOSOC.filter ?? {}))
              : fieldCandidates(cur.otherState, declaredFilterTOSOC ?? { cardType: 'シグニ' }, cur.cardMap, cur.effectivePowers, cur.allColorSigniNums, cur.fieldSigniExtraColors, kwCtxFor(cur.otherState, cur)).length > 0;
          if (!targetAvailableTOSOC) {
            if (cont) return executeAction(cont, cur);
            return done(addLog(cur, '任意コストの対象なし（TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST）'));
          }
          const canAffordTOSOC = costColors.length === 0 || canPayOptionalCost(costColors, cur.ownerState, cur.cardMap);
          // パーサーバグ修正: conditional.then の target.owner='self'/'any' → 'opponent'
          const fixOwnerTOSOC = (a: EffectAction): EffectAction => {
            if (!a || typeof a !== 'object') return a;
            if (['BANISH', 'BOUNCE', 'DOWN', 'FREEZE', 'GRANT_KEYWORD', 'POWER_MODIFY'].includes(a.type)) {
              const withTgt = a as unknown as { target?: { owner?: string; [k: string]: unknown }; [k: string]: unknown };
              if (withTgt.target && (withTgt.target.owner === 'self' || withTgt.target.owner === 'any')) {
                return { ...withTgt, target: { ...withTgt.target, owner: 'opponent' } } as unknown as EffectAction;
              }
            }
            return a;
          };
          void toHWTOSOC; // 対象の枚数・種別は optionalCostTarget と各 executor が解決する
          // 🆕🔴**§5.3 `O-515`（2026-09-15）＝原文「〈相手シグニ〉を対象とし、〈コスト〉を支払ってもよい。
          //   そうした場合、…」は**宣言が先**。旧はこの族が対象確定を支払いの**中**（`pay` 枝の本体）でやるので、
          //   **辞退すると対象化そのものが起きず `ON_TARGETED` が発火しなかった**。
          // 🔑parser で宣言を足す方向は二重選択になる（`O-298` の据置契約）ので、**engine がここで**
          //   `SELECT_TARGET_ONLY → STORE_LAST_PROCESSED_TARGETS` を合成して同じ分岐へ再入する
          //   （再入時は store が埋まっているので合成しない＝二重選択にならない）。
          // ⚠**合成するのは「本体が単一の相手シグニ対象」だけ**（`ON_TARGETED` は相手シグニにしか無い）。
          //   既に宣言済み（`targetsStored` を持つ／store が埋まっている）形は据置。
          const bodyTOSOC = fixOwnerTOSOC(conditional.then) as EffectAction & { target?: import('../types/effects').EffectTarget; targetsStored?: boolean; fixedCardNums?: string[] };
          const DECLARABLE_TOSOC = ['BANISH', 'BOUNCE', 'POWER_MODIFY', 'SEND_TO_ENERGY', 'TRASH', 'DOWN', 'FREEZE'];
          if (DECLARABLE_TOSOC.includes(bodyTOSOC.type)
              && bodyTOSOC.target?.type === 'SIGNI' && bodyTOSOC.target.owner === 'opponent'
              && !bodyTOSOC.fixedCardNums
              && !JSON.stringify(conditional).includes('"targetsStored"')
              && (cur.storedTargetCards ?? []).length === 0) {
            const bodyFilterTOSOC = declaredFilterTOSOC ?? (bodyTOSOC.target.filter
              ? resolveDynamicFilter(resolveClassMatchesAnyFieldSigni(bodyTOSOC.target.filter, cur.ownerState, cur.cardMap), cur.otherState, cur.cardMap, cur.ownerState,
                  cur.lastProcessedCards, cur.effectivePowers, cur.sourceCardNum, cur.triggeringCardNum, undefined, cur.fieldSigniExtraColors, cur.allColorSigniNums)
              : undefined);
            const declStepsTOSOC: EffectAction[] = [
              { type: 'STUB', id: 'SELECT_TARGET_ONLY',
                selectTarget: { ...bodyTOSOC.target, ...(bodyFilterTOSOC ? { filter: bodyFilterTOSOC } : {}) } } as StubAction,
              { type: 'STUB', id: 'STORE_LAST_PROCESSED_TARGETS' } as StubAction,
              stub,
              // ⚠本体の絞りは**宣言時点で解決済みの値**へ置き換える（宣言後は `lastProcessedCards` が宣言した札になり、照応フィルタが解けない）。
              { ...conditional, then: { ...bodyTOSOC, target: { ...bodyTOSOC.target, ...(bodyFilterTOSOC ? { filter: bodyFilterTOSOC } : {}) }, targetsStored: true } as EffectAction },
              ...(cont ? [cont] : []),
            ];
            return executeAction({ type: 'SEQUENCE', steps: declStepsTOSOC } as SequenceAction, cur);
          }
          // 再入時（宣言済み）は、store を支払いプロンプトを跨ぐ前に個体IDへ焼き込む（OTEC 分岐と同じ契約）。
          const fixedThenTOSOC = freezeStoredTargets(fixOwnerTOSOC(conditional.then), cur);
          const payLabelTOSOC = costColors.length > 0
            ? `対象選択して発動（${costColors.map(c => c.split('|').map(x => `《${x}》`).join('か')).join('')}）`
            : '対象選択して発動';
          // BANISH/BOUNCE等は opponent 修正により execBanish で相手フィールドから selectOrInteract が走る
      const optsTOSOC = [
            { id: 'pay', label: payLabelTOSOC, action: fixedThenTOSOC, available: canAffordTOSOC, ...(costColors.length ? { costColors } : {}) },
            { id: 'skip', label: 'スキップ', action: (conditional.else ?? noopAction) as EffectAction, available: true },
          ];
          return needsInteraction(addLog(cur, '任意コスト：対象シグニを選んで発動しますか？'), {
            type: 'CHOOSE', options: optsTOSOC, count: 1, ...(cont ? { continuation: cont } : {}),
          });
        }

        // OPTIONAL_TRASH_ENERGY_CLASS: エナゾーンから特定クラスのカードを任意でトラッシュ/手札へ
        if (stub.id === 'OPTIONAL_TRASH_ENERGY_CLASS') {
          // 🆕§5.3 `O-356`（2026-09-13）＝クラス・枚数・行き先は payload（`optionalEnergyTrash`）から読む。
          //   旧はここでアビリティ原文を regex で読んでいた（`census:enginetext` A群の最後の1行）。
          //   値は `scripts/fillSourceTextPayloads.ts` が**同じ原文へ同じ regex**を当てて刻む＝挙動は変えない。
          // ⚠**payload が無ければ実行しない**（fail-closed）＝原文 regex へ戻さない。
          const oteSpec = stub.optionalEnergyTrash;
          if (!oteSpec) {
            if (cont) return executeAction(cont, cur);
            return done(addLog(cur, '任意コスト：payload（optionalEnergyTrash）が無いため実行しない'));
          }
          const reqClassOTEC = oteSpec.story ?? '';
          const energyCandsOTEC = cur.ownerState.energy.filter(cn => {
            if (!reqClassOTEC) return true;
            return (cur.cardMap.get(cn)?.CardClass ?? '').includes(reqClassOTEC);
          });
          // 🔴2026-12-24＝**N枚そろわなければ払えない**（旧＝1枚しか無くても「２枚をトラッシュに置いてもよい」を払えた）。
          if (energyCandsOTEC.length < oteSpec.count) {
            if (conditional.else) return executeAction(cont ? { type: 'SEQUENCE', steps: [conditional.else, cont] } as SequenceAction : conditional.else, cur);
            if (cont) return executeAction(cont, cur);
            return done(addLog(cur, `エナに${reqClassOTEC || 'カード'}なし（OPTIONAL_TRASH_ENERGY_CLASS）`));
          }
          // conditional.then の BOUNCE/BANISH/DOWN の target.owner='self' → 'opponent' 修正
          let thenOTEC = conditional.then;
          if (['BOUNCE', 'BANISH', 'DOWN', 'POWER_MODIFY'].includes(thenOTEC.type)) {
            const wt = thenOTEC as unknown as { target?: { owner?: string; [k: string]: unknown }; [k: string]: unknown };
              if (wt.target?.owner === 'self') thenOTEC = { ...wt, target: { ...wt.target, owner: 'opponent' } } as unknown as EffectAction;
          }
          // 対象をコスト前に固定した形は、支払いプロンプトを跨ぐ前に個体IDへ焼き込む。
          thenOTEC = freezeStoredTargets(thenOTEC, cur);
          const pickCountOTEC = oteSpec.count;
          const selectStubOTEC: import('../types/effects').StubAction = {
            type: 'STUB', id: 'INTERNAL_OTEC_SELECT',
            value: `trash:${reqClassOTEC}:${pickCountOTEC}`,
          };
          // 🔴2026-12-24＝エナのカードは必ずトラッシュへ（対価）。旧＝帰結が「それを手札に加える」だと**対価のカードを手札に加えて**
          //   帰結を捨てていた（`WX24-P3-093-E2`・`WX25-CP1-058-E1`・`WXDi-CP02-065-E1`）。
          const payStepsOTEC: EffectAction[] = [selectStubOTEC as EffectAction, thenOTEC];
          const payActionOTEC: EffectAction = { type: 'SEQUENCE', steps: payStepsOTEC } as import('../types/effects').SequenceAction;
          const payLabelOTEC = reqClassOTEC ? `エナ＜${reqClassOTEC}＞を選択して発動` : 'エナから選択して発動';
          const optsOTEC = [
            { id: 'pay', label: payLabelOTEC, action: payActionOTEC, available: true },
            // 🏁**§5.3 `O-60` 第61バッチ（2026-09-03）**＝`ARTS_EXTRA_COST_CONDITION` を撤去したので
            //   「スキップしても後続の多択は出す」ための特例分岐も落とした（live 0）。
            { id: 'skip', label: 'スキップ', action: (conditional.else ?? noopAction) as EffectAction, available: true },
          ];
          return needsInteraction(addLog(cur, `エナゾーンのカードを選択しますか？`), {
            type: 'CHOOSE', options: optsOTEC, count: 1, ...(cont ? { continuation: cont } : {}),
          });
        }

        // OPTIONAL_TRASH_SELF: 「このシグニを場からトラッシュに置いてもよい。そうした場合、X」＝
        //   効果元シグニ自身を任意でトラッシュ（コスト）→ 支払ったら conditional.then（X）。
        //   pay=SEQUENCE[自トラッシュ, then] / skip=conditional.else。自シグニが場にないと支払い不可。
        //   （旧: line 1738 が self-trash を誤って OPTIONAL_TRASH_ENERGY_CLASS へ流し、エナを探す no-op になっていた）
        if (stub.id === 'OPTIONAL_TRASH_SELF') {
          const selfNumOTS = cur.sourceCardNum;
          const onFieldOTS = !!selfNumOTS && fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === selfNumOTS);
          if (!onFieldOTS) {
            if (cont) return executeAction(cont, cur);
            return done(addLog(cur, 'このシグニが場にない（OPTIONAL_TRASH_SELF）'));
          }
          const trashSelfActionOTS: EffectAction = {
            type: 'TRASH',
            target: { type: 'SIGNI', owner: 'self', count: 1, upToCount: false, filter: { cardType: 'シグニ', thisCardOnly: true } },
            asCost: true,
          } as EffectAction;
          const payActionOTS: EffectAction = { type: 'SEQUENCE', steps: [trashSelfActionOTS, conditional.then] } as SequenceAction;
          const optsOTS = [
            { id: 'pay', label: 'このシグニをトラッシュして発動', action: payActionOTS, available: true },
            { id: 'skip', label: 'スキップ', action: (conditional.else ?? noopAction) as EffectAction, available: true },
          ];
          return needsInteraction(addLog(cur, 'このシグニを場からトラッシュに置きますか？'), {
            type: 'CHOOSE', options: optsOTS, count: 1, ...(cont ? { continuation: cont } : {}),
          });
        }

        // OPTIONAL_DISCARD_HAND_CLASS: 手札から＜X＞のシグニN枚を任意で捨てる → そうした場合 conditional.then（G253）
        // 🆕**絞り込みと枚数は payload（`handCardPick`）**（§5.3 `O-60` 第51バッチ・2026-09-03）。
        // 🔴旧実装は `EffectText + BurstText`（**カード全文**）へ
        //   `/手札から(?:あなたの)?(?:＜([^＞]+)＞の)?(?:シグニ|カード)/` を当てていた＝**最初に見つかった
        //   「手札から」句**のクラスを使うので、同じカードに手札を触る能力が2つあると取り違える形だった。
        // ⚠**payload が無ければ発動させない**（fail-closed）＝旧既定（クラス無しの手札シグニ1枚）へ倒すと
        //   原文にないカードをコストにできる過剰実行に戻る。
        if (stub.id === 'OPTIONAL_DISCARD_HAND_CLASS') {
          const pickODHC = resolveHandCardPick(stub.handCardPick, cur);
          const elseActODHC = (conditional.else ?? noopAction) as EffectAction;
          if (!pickODHC || pickODHC.cands.length < pickODHC.count) {
            // 捨てられる候補なし（または payload 未指定）: 効果不発（else があれば実行）。続行ステップは継続。
            if (cont) return executeAction(cont, cur);
            return executeAction(elseActODHC, cur);
          }
          const discardODHC: EffectAction = {
            type: 'TRASH',
            target: { type: 'HAND_CARD', owner: 'self', count: pickODHC.count, ...(stub.handCardPick?.filter ? { filter: stub.handCardPick.filter } : {}) },
          } as EffectAction;
          const payActODHC: EffectAction = {
            type: 'SEQUENCE', steps: [discardODHC, freezeStoredTargets(conditional.then, cur)],
          } as SequenceAction;
          const optsODHC = [
            { id: 'pay', label: `手札から${handCardPickLabel(stub.handCardPick)}を捨てて発動`, action: payActODHC, available: true },
            { id: 'skip', label: 'スキップ', action: elseActODHC, available: true },
          ];
          return needsInteraction(addLog(cur, '手札を捨てて発動しますか？'), {
            type: 'CHOOSE', options: optsODHC, count: 1, ...(cont ? { continuation: cont } : {}),
          });
        }

        // REMOVE_VIRUS: ウイルスをN個取り除いてからconditional.thenを実行
      if (stub.id === 'REMOVE_VIRUS') {
          if (stub.virusCount === 'any') {
            // Keep the interactive one-token-at-a-time loop in execStubPart1, then
            // continue with the action that consumes lastProcessedCount.
            const anySteps: EffectAction[] = [stub as EffectAction, conditional.then];
            if (cont) anySteps.push(cont);
            return executeAction({ type: 'SEQUENCE', steps: anySteps } as SequenceAction, cur);
          }
          const virusArrRV = cur.otherState.field.signi_virus ?? [0, 0, 0];
          const totalVirusRV = virusArrRV.reduce((s, v) => s + v, 0);
          // 🆕**個数と任意性は payload**（§5.3 `O-60` 第11バッチ・2026-08-29）。
          // 🔴旧実装はここでも `execStubPart1` でも**カード全文**を3本の regex で読み直しており、
          //   しかも**既定値が2地点で食い違っていた**（ここは1・向こうは全部）。
          // `'any'` は上の分岐で対話ループへ渡す。ここは固定数／全部だけを処理する。
          const removeCountRV = stub.virusCount === 'all'
            ? totalVirusRV
            : (typeof stub.virusCount === 'number' ? stub.virusCount : 1);
          const isOptionalRV = !!stub.virusOptional;
          // ウイルス除去スタブ + conditional.then を連結したアクション
          const removeStubRV: import('../types/effects').StubAction = {
            type: 'STUB', id: 'INTERNAL_REMOVE_VIRUS_N', value: removeCountRV,
          };
          const payActionRV: EffectAction = {
            type: 'SEQUENCE', steps: [removeStubRV as EffectAction, conditional.then],
          } as import('../types/effects').SequenceAction;
          if (totalVirusRV < removeCountRV) {
            // ウイルスが足りない場合はスキップ
            if (cont) return executeAction(cont, cur);
            return done(addLog(cur, `ウイルス不足（必要${removeCountRV}、実在${totalVirusRV}）`));
          }
          if (isOptionalRV) {
            const optsRV = [
              { id: 'pay', label: `【ウィルス】${removeCountRV}つを取り除く`, action: payActionRV, available: true },
              { id: 'skip', label: 'スキップ', action: (conditional.else ?? noopAction) as EffectAction, available: true },
            ];
            return needsInteraction(addLog(cur, '【ウィルス】を取り除きますか？'), {
              type: 'CHOOSE', options: optsRV, count: 1, ...(cont ? { continuation: cont } : {}),
            });
          }
          // 強制除去: ウイルス除去 → conditional.then
          const mandRV = executeAction(payActionRV, cur);
          if (!mandRV.done && cont) {
            const ex = mandRV.pending.continuation;
            mandRV.pending = { ...mandRV.pending, continuation: ex
              ? { type: 'SEQUENCE', steps: [ex, cont] } as import('../types/effects').SequenceAction
              : cont };
          }
          if (mandRV.done && cont) return executeAction(cont, { ...cur, ownerState: mandRV.ownerState, otherState: mandRV.otherState, logs: mandRV.logs });
          return mandRV;
        }

        // OPPONENT_PAY_OPTIONAL: 対戦相手がコストを支払う/支払わない
        // pay → 何も起きない（対戦相手のエナ消費）、skip → 効果発動（conditional.then）
      if (stub.id === 'OPPONENT_PAY_OPTIONAL') {
          // 可変《無》コスト（タスク12(lxi) 第8波・`WXK05-009-E2`）＝「このターンにシグニがアタックした
          // 回数１回につき《無》」。枚数は**支払う側**（otherState）の attacked_signi_ids から実行時に決まる。
          // ⚠回数0は「アタックが発火させたトリガー」からは到達しない（発火元のアタックは既に数えられている）が、
          //   0 のまま素通りさせると《無》×0＝**タダで回避できる穴**になるため支払い枝を出さない。
          const perAttackOPO = stub.opponentPayColorlessPerSigniAttack === true;
          const attackCountOPO = cur.otherState.attacked_signi_ids?.length ?? 0;
          const costColorsOPO = perAttackOPO ? Array<string>(attackCountOPO).fill('無') : costColors;
          const canOppAfford = perAttackOPO
            ? attackCountOPO > 0 && canPayOptionalCost(costColorsOPO, cur.otherState, cur.cardMap)
            : costColorsOPO.length === 0 || canPayOptionalCost(costColorsOPO, cur.otherState, cur.cardMap);
          const payLabel = costColorsOPO.length > 0
            ? `支払う（コスト: ${costColorsOPO.map(c => `《${c}》`).join('')}）`
            : '支払う';
          // 回避手段は「エナ支払い」以外に**手札捨て**と**自分のエナをトラッシュ**を取りうる（タスク12(lxi) 第2波）。
          // いずれも相手が自分の資源を払って効果を回避する枝＝選んだ時点で conditional.then は実行しない。
          // 'ALL' は「手札をすべて捨てる」「エナゾーンにあるすべてのカードをトラッシュに置く」（WX24-P4-023）。
          //
          // ⚠**極性は2種類ある**（§6.4・続き425）。既定は上記の回避ゲート（＝払わなかったら then）だが、
          //   原文「対戦相手は〈コスト〉**してもよい。そうした場合**、X」は**払ったら then** の逆向き。
          //   `thenOnPay` が立っているときだけ then を支払い枝へ移す（既定の65効果には影響しない）。
          const thenOnPay = stub.thenOnPay === true;
          /** 支払い枝のアクション。`thenOnPay` のときだけ帰結（then）を後ろに繋ぐ。 */
          const payBranch = (payment: EffectAction): EffectAction => thenOnPay
            ? { type: 'SEQUENCE', steps: [payment, freezeStoredTargets(conditional.then, cur)] } as SequenceAction
            : payment;
          const handSpec = stub.opponentHandDiscard;
          const handFilter = stub.opponentHandDiscardFilter;
          const eligibleHand = handFilter
            ? cur.otherState.hand.filter(cn => matchesFilter(cardOf(cur.cardMap, cn), handFilter))
            : cur.otherState.hand;
          const handCount = handSpec === 'ALL' ? eligibleHand.length : (handSpec ?? 0);
          // 🆕**選択肢ラベルにも絞り込みを出す**（2026-09-06・§5.2 残OPEN掃引）＝`color` しか見ておらず、
          //   `hasGuard`（「《ガードアイコン》を持つカードを1枚捨てないかぎり」）が**ラベルから消えて**
          //   ただの「手札を1枚捨てる」に見えていた。絞り込み自体は上の `eligibleHand` が正しく効いている
          //   （＝実害は「何を捨てれば回避できるか実機で読めない」表示の穴）。⚠`decompileEffects.ts` の
          //   `nounOfOPO` と**対で直す**（片方だけだと逆翻訳と実機のラベルが食い違う）。
          const handLabelNoun = handFilter?.hasGuard ? '《ガードアイコン》を持つカード'
            : handFilter?.color ? `${handFilter.color}のカード` : '手札';
          const enSpec = stub.opponentEnergyTrash;
          const enCount = enSpec === 'ALL' ? cur.otherState.energy.length : (enSpec ?? 0);
          const options = [
            // ⚠**エナコストを持つときだけ「支払う」枝を出す**（タスク12(ci)）。costColors 非搭載の
            //   STUB（＝原文の回避手段が手札捨て/エナトラッシュ等**のみ**の札。live 68効果中 33効果）で
            //   無条件に積んでいた結果、`canOppAfford` が `length===0` で常に true になり
            //   **コスト0でタダで回避できる枝**が生まれていた。CPU 自動応答は available な先頭を採るので
            //   意図した discard/energyTrash 枝にも skip（本体発動）にも到達しなくなる。
            //   ⚠`perAttackOPO` で回数0のときも costColorsOPO は空＝ここで枝ごと消えるのが正しい
            //   （既存コメントの「タダで回避できる穴を作らない」意図と一致）。
            ...(costColorsOPO.length > 0 ? [{
              id: 'pay', label: payLabel, action: payBranch(noopAction as EffectAction), available: canOppAfford, costColors: costColorsOPO,
            }] : []),
            ...(handSpec !== undefined && handCount > 0 ? [{
              id: 'discard',
              label: handSpec === 'ALL' ? '手札をすべて捨てる' : `${handLabelNoun}を${handCount}枚捨てる`,
              action: payBranch({
                type: 'TRASH',
                target: { type: 'HAND_CARD', owner: 'opponent', count: handSpec === 'ALL' ? 'ALL' : handCount, ...(handFilter ? { filter: handFilter } : {}) },
              } as EffectAction),
              available: eligibleHand.length >= handCount,
            }] : []),
            // 🆕§6.4 O-9(a)「対戦相手は手札を**N枚まで**捨ててもよい」＝**枚数が可変**。
            // ⚠all-or-nothing の `opponentHandDiscard` で近似すると **0枚かN枚**に丸まり、
            //   「この方法で捨てたカード1枚につきカードを1枚引く」の**中間値が選べない**
            //   （`WXDi-P09-064-E1` は「2枚捨てて2枚引く」か「何もしない」の二択になっていた）。
            //   0枚は既存の skip 枝が担当するので、ここは 1..N を並べる。
            //   帰結（`conditional.then`）は `DRAW{addLastProcessedCount}` 等で**実枚数に追従**させる規約
            //   ＝枚数をここで焼き込まない（`resumeSelectTarget` が `lastProcessedCards` を残す）。
            ...(stub.opponentHandDiscardUpTo !== undefined
              ? Array.from({ length: stub.opponentHandDiscardUpTo }, (_unused, i) => i + 1).map(k => ({
                  id: `discard${k}`,
                  label: `${handLabelNoun}を${k}枚捨てる`,
                  action: payBranch({
                    type: 'TRASH',
                    target: { type: 'HAND_CARD', owner: 'opponent', count: k, ...(handFilter ? { filter: handFilter } : {}) },
                  } as EffectAction),
                  available: eligibleHand.length >= k,
                }))
              : []),
            ...(enSpec !== undefined && enCount > 0 ? [{
              id: 'energyTrash',
              label: enSpec === 'ALL' ? 'エナゾーンのすべてのカードをトラッシュに置く' : `エナゾーンからカードを${enCount}枚トラッシュに置く`,
              action: payBranch({
                type: 'TRASH',
                target: { type: 'ENERGY_CARD', owner: 'opponent', count: enSpec === 'ALL' ? 'ALL' : enCount },
                opponentSelects: true,   // 🔴2026-12-24（報告 `c3a6a1da`）＝払うのは対戦相手＝選ぶのも対戦相手（旧＝効果の持ち主が選んでいた）
              } as EffectAction),
              available: cur.otherState.energy.length >= enCount,
            }] : []),
            // 🆕2026-11-27（`O-548`・`WX26-P2-009`）＝「自分のライフクロス１枚をトラッシュに置かないかぎり」。
            ...(stub.opponentLifeTrash !== undefined && stub.opponentLifeTrash > 0 ? [{
              id: 'lifeTrash',
              label: `ライフクロスを${stub.opponentLifeTrash}枚トラッシュに置く`,
              action: payBranch({
                type: 'TRASH',
                target: { type: 'LIFE_CLOTH_CARD', owner: 'opponent', count: stub.opponentLifeTrash },
              } as EffectAction),
              available: cur.otherState.life_cloth.length >= stub.opponentLifeTrash && !oppZoneMoveBlocked('life', 'opponent', cur, 'trash'),
            }] : []),
            // 「自分のシグニ１体を場からトラッシュに置く」枝（タスク12(lxi) 第3波）。相手が自分の場から選ぶので
            // opponentSelects＝相手側の選択UIに載せる。場のシグニが足りなければ選べない。
            ...(stub.opponentSigniTrash !== undefined && stub.opponentSigniTrash > 0 ? [{
              id: 'signiTrash',
              label: `自分のシグニを${stub.opponentSigniTrash}体トラッシュに置く`,
              action: payBranch({
                type: 'TRASH',
                target: { type: 'SIGNI', owner: 'opponent', count: stub.opponentSigniTrash, filter: { cardType: 'シグニ' } },
                opponentSelects: true,
              } as EffectAction),
              available: fieldSigniStacks(cur.otherState).filter(s => s && s.length > 0).length >= stub.opponentSigniTrash,
            }] : []),
            ...(stub.opponentSigniToDeckTop !== undefined && stub.opponentSigniToDeckTop > 0 ? [{
              id: 'signiToDeckTop',
              label: `自分のシグニを${stub.opponentSigniToDeckTop}体デッキの一番上に置く`,
              action: payBranch({
                type: 'TRANSFER_TO_DECK',
                source: { type: 'SIGNI', owner: 'opponent', count: stub.opponentSigniToDeckTop, filter: { cardType: 'シグニ' } },
                shuffle: false,
                position: 'top',
                opponentSelects: true,
              } as EffectAction),
              available: fieldSigniStacks(cur.otherState).filter(s => s && s.length > 0).length >= stub.opponentSigniToDeckTop,
            }] : []),
            // 「エナゾーンのカードと手札を合計N枚デッキの一番上に置く」枝（タスク12(lxi) 第11波・`WXK06-067-E1`）。
            // ⚠**ゾーンを跨ぐ単一プール**＝「手札からN枚」「エナからN枚」の2枝に割ると内訳の自由度を失う
            //   （原文は合計N枚で、手札2／手札1+エナ1／エナ2 のどれでもよい）。
            ...(stub.opponentHandOrEnergyToDeckTop !== undefined && stub.opponentHandOrEnergyToDeckTop > 0 ? [{
              id: 'handOrEnergyToDeckTop',
              label: `手札とエナゾーンから合計${stub.opponentHandOrEnergyToDeckTop}枚をデッキの一番上に置く`,
              action: payBranch({
                type: 'TRANSFER_TO_DECK',
                source: { type: 'HAND_OR_ENERGY_CARD', owner: 'opponent', count: stub.opponentHandOrEnergyToDeckTop },
                shuffle: false,
                position: 'top',
                opponentSelects: true,
              } as EffectAction),
              available: cur.otherState.hand.length + cur.otherState.energy.length >= stub.opponentHandOrEnergyToDeckTop,
            }] : []),
            // ⚠可変枚数（§6.4 O-9(a)）では skip が **「0枚捨てる」**＝原文の合法な選択肢なので、
            //   「支払わない」ではなく枚数の言葉で出す（0枚も選べることが実機で判別できるようにする）。
            {
              id: 'skip',
              label: stub.opponentHandDiscardUpTo !== undefined ? `${handLabelNoun}を捨てない（0枚）` : '支払わない',
              action: thenOnPay
                ? freezeStoredTargets((conditional.else ?? noopAction) as EffectAction, cur)
                : freezeStoredTargets(conditional.then, cur),
              available: true,
            },
          ];
          const pending: PendingInteractionDef = {
            type: 'CHOOSE', options, count: 1, opponentResponds: true,
            ...(cont ? { continuation: cont } : {}),
          };
          return needsInteraction(addLog(cur, '対戦相手：コストを支払いますか？'), pending);
        }

        const needsMaregabi = stub.costText?.includes('幻水　マレガビ') === true;
        const hasMaregabi = !needsMaregabi || cur.ownerState.hand.some(cn =>
          matchesFilter(cur.cardMap.get(cn), { cardName: '幻水　マレガビ' }));
        const spec = resolveOptionalCostSpec(stub, cur);
        const payColors = spec.costColors;
        const handDiscardGroups = stub.handDiscardGroups ?? [];
        const exceed = stub.exceed ?? 0;
        const exceedPoolCount = exceedPoolCountOf(cur.ownerState);
        const groupsAffordable = handDiscardGroups.every(g =>
          cur.ownerState.hand.filter(n => !g.filter || matchesFilter(cardOf(cur.cardMap, n), g.filter)).length >= g.count);
        const canAfford = canAffordOptionalCostSpec(spec, cur)
          && hasMaregabi && groupsAffordable && exceedPoolCount >= exceed;
        const paidAction = guardExactOptionalSelectionPayment(spec, freezeStoredTargets(conditional.then, cur));
        const costActions: EffectAction[] = [
          ...(exceed > 0 ? [{ type: 'STUB', id: 'INTERNAL_PAY_EXCEED', value: exceed } as EffectAction] : []),
          ...optionalCostPaySteps(spec),
          ...handDiscardGroups.map(g => ({ type: 'TRASH', asCost: true,
            target: { type: 'HAND_CARD', owner: 'self', count: g.count, filter: g.filter } } as EffectAction)),
        ];
        const payAction: EffectAction = costActions.length > 0
          ? { type: 'SEQUENCE', steps: [...costActions, paidAction] }
          : paidAction;
        // ⚠**「支払わないかぎり」形は文言だけ反転する**（§6.4 O-30）＝機構は同じ（pay→then／skip→else）だが、
        //   「発動する／スキップ」のままだと**払わない方が得に見える**表示になり実機で判断できない。
        const unlessPay = stub.unlessPay === true;
        const payParts = [...payColors.map(c => `《${c}》`), ...optionalCostExtraLabels(spec)];
        const payLabel = payParts.length > 0
          ? `${unlessPay ? '支払う' : '発動する'}（コスト: ${payParts.join('＋')}）`
          : (unlessPay ? '支払う' : '発動する');
        const options = [
          { id: 'pay', label: payLabel, action: payAction, available: canAfford, ...(payColors.length ? { costColors: payColors } : {}) },
          // skip 側（else）も凍結する＝storedTargetCards は resume を跨いで生存しないため、
          // else に targetsStored があると未払い経路で候補が空になり空振りする（WXDi-D08-012 の未払いBANISH）
          { id: 'skip', label: unlessPay ? '支払わない' : 'スキップ', action: freezeStoredTargets((conditional.else ?? noopAction) as EffectAction, cur), available: true },
        ];
        const pending: PendingInteractionDef = {
          type: 'CHOOSE',
          options,
          count: 1,
          ...(cont ? { continuation: cont } : {}),
        };
        return needsInteraction(addLog(cur, '任意コスト：発動しますか？'), pending);
      }

      // Pattern ④ 追加コスト強化: STUB ... BASE_STEPS ... CONDITIONAL(IS_MY_TURN|PAID_ADDITIONAL_COST)
      // (直後でなく離れた位置にある CONDITIONAL を先読みしてインタラクションを生成)
      {
        const stub4 = step as import('../types/effects').StubAction;
        const optIds = ['OPTIONAL_COST', 'TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST', 'OPTIONAL_TRASH_ENERGY_CLASS'];
        if (stub4.id === 'OPTIONAL_COST' && stub4.additionalCostChoices?.length) {
          const remaining = a.steps.slice(i + 1);
          const continuation: EffectAction | undefined = remaining.length === 0 ? undefined
            : remaining.length === 1 ? remaining[0]
            : { type: 'SEQUENCE', steps: remaining } as SequenceAction;
          const options = [
            ...stub4.additionalCostChoices.map(choice => ({
              id: choice.id,
              label: choice.label,
              action: choice.action,
              // 🆕§5.3 `O-59`＝エナ以外の対価（手札を捨てる枝）も可否を見る。
              //   🔴無いと `costColors` が空の枝は常に available ＝**捨てられない盤面でも押せて**
              //   支払いが空振りしたまま帰結だけ通る（過剰実行）。
              available: canPayOptionalCost(choice.costColors, cur.ownerState, cur.cardMap)
                && (!choice.handDiscard
                  || cur.ownerState.hand.filter(cn =>
                    !choice.handDiscard!.filter
                    || matchesFilter(cardOf(cur.cardMap, cn), choice.handDiscard!.filter),
                  ).length >= choice.handDiscard.count),
              costColors: choice.costColors,
            })),
            {
              id: 'skip',
              label: '追加コストを支払わない',
              action: stub4.unpaidAction ?? (({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction),
              available: true,
            },
          ];
          return needsInteraction(addLog(cur, '追加コストを選んでください'), {
            type: 'CHOOSE',
            options,
            count: 1,
            ...(continuation ? { continuation } : {}),
          });
        }
        if (optIds.includes(stub4.id)) {
          const condIdx = a.steps.findIndex((s, idx) => {
            if (idx <= i + 1) return false;
            if (s?.type !== 'CONDITIONAL') return false;
            const c = (s as ConditionalAction).condition.type;
            return c === 'IS_MY_TURN' || c === 'PAID_ADDITIONAL_COST';
          });
          if (condIdx > i + 1) {
            const conditional4 = a.steps[condIdx] as ConditionalAction;
            const baseSteps = a.steps.slice(i + 1, condIdx);
            const remaining4 = a.steps.slice(condIdx + 1);
            const noopAction4: SequenceAction = { type: 'SEQUENCE', steps: [] };
            const baseAction4: EffectAction = baseSteps.length === 0 ? noopAction4
              : baseSteps.length === 1 ? baseSteps[0]
              : { type: 'SEQUENCE', steps: baseSteps } as SequenceAction;
            const cont4: EffectAction | undefined = remaining4.length > 0
              ? (remaining4.length === 1 ? remaining4[0] : { type: 'SEQUENCE', steps: remaining4 } as SequenceAction)
              : undefined;
            const isAdditional = conditional4.condition.type === 'PAID_ADDITIONAL_COST';
            const freezeStoredTargets4 = (action: EffectAction): EffectAction => freezeStoredTargets(action, cur);
            const paidBody4Raw: EffectAction = isAdditional
              ? (baseSteps.length === 0
                  ? conditional4.then
                  : { type: 'SEQUENCE', steps: [...baseSteps, conditional4.then] } as SequenceAction)
              : conditional4.then; // replace mode: 強化効果のみ
            const paidBody4 = freezeStoredTargets4(paidBody4Raw);
            const spec4 = resolveOptionalCostSpec(stub4, cur);
            const costColors4 = spec4.costColors;
            const handDiscardGroups4 = stub4.handDiscardGroups ?? [];
            const exceed4 = stub4.exceed ?? 0;
            const exceedPoolCount4 = exceedPoolCountOf(cur.ownerState);
            const groupsAffordable4 = handDiscardGroups4.every(g =>
              cur.ownerState.hand.filter(n => !g.filter || matchesFilter(cardOf(cur.cardMap, n), g.filter)).length >= g.count);
            const canAfford4 = canAffordOptionalCostSpec(spec4, cur)
              && groupsAffordable4 && exceedPoolCount4 >= exceed4;
            const costActions4: EffectAction[] = [
              ...(exceed4 > 0 ? [{ type: 'STUB', id: 'INTERNAL_PAY_EXCEED', value: exceed4 } as EffectAction] : []),
              ...optionalCostPaySteps(spec4),
              ...handDiscardGroups4.map(g => ({ type: 'TRASH', asCost: true,
                target: { type: 'HAND_CARD', owner: 'self', count: g.count, filter: g.filter } } as EffectAction)),
            ];
            const payAction4: EffectAction = costActions4.length
              ? { type: 'SEQUENCE', steps: [...costActions4, paidBody4] }
              : paidBody4;
            // ⚠**このシグニ自身を失う対価はラベルに出す**（§6.4 O-26・続き535）。色だけ並べると
            //   「《無》を1つ払うだけ」に見えるのに実際は場のシグニが1体消える＝選択を誤らせる。
            const payParts4 = [...costColors4.map(c => `《${c}》`), ...optionalCostExtraLabels(spec4)];
            const payLabel4 = payParts4.length > 0
              ? `追加コスト支払う（${payParts4.join('＋')}）`
              : '追加コストを支払う';
            const opts4 = [
              { id: 'pay', label: payLabel4, action: payAction4, available: canAfford4, ...(costColors4.length ? { costColors: costColors4 } : {}) },
              // skip 側も凍結（site A と同じ理由＝storedTargetCards は resume を跨がない）
              { id: 'skip', label: 'スキップ（基本効果のみ）', action: freezeStoredTargets4(baseAction4), available: true },
            ];
            const pending4: PendingInteractionDef = {
              type: 'CHOOSE', options: opts4, count: 1,
              ...(cont4 ? { continuation: cont4 } : {}),
            };
            return needsInteraction(addLog(cur, '追加コスト：支払いますか？'), pending4);
          }
        }
      }
      // Pattern ⑤: OPTIONAL_COST (後続のCONDITIONALなし)
      // pay → 残りステップ実行; skip → 残りステップをスキップ
      {
        const stub5 = step as import('../types/effects').StubAction;
        // OPTIONAL_ACTIVATE＝**コストの無い**任意効果（「〜してもよい」／【出】英知＝N）の発動可否だけを問う形
        // （タスク12(xxix)(2)）。支払い機構は同じで良いが、コスト0で「支払う」と表示すると意味が通らないので
        // 文言だけ分ける。resolveOptionalCostSpec は空 spec を返し canAfford は常に true。
        const optIds5 = ['OPTIONAL_COST', 'TARGET_OPP_SIGNI_OPTIONAL_COLOR_COST', 'OPTIONAL_TRASH_ENERGY_CLASS', 'OPTIONAL_ACTIVATE'];
        if (optIds5.includes(stub5.id)) {
          // 「この方法で払ったカード」参照は任意コスト1解決ごとの値。前の効果の記録を
          // pay/skip のどちらでも持ち越さない（参照不能時は resolveDynamicFilter が空ヒットへ倒す）。
          cur = {
            ...cur,
            ownerState: {
              ...cur.ownerState,
              last_cost_hand_to_energy_level: undefined,
              last_cost_energy_trash_level_sum: undefined,
              // 枚数側も同じ寿命（execTrash{asCost} が累算するため、クリアしないと前の効果の
              // 支払い枚数が costThresholdFromPaidCount の閾値に足し込まれて上限が膨らむ）。
              last_cost_energy_trash_count: undefined,
              // 🆕§5.3 `O-286`＝色も同じ寿命（残すと**前の効果で払った色**で分岐が成立する）。
              last_cost_energy_trash_colors: undefined,
            },
          };
          const activateOnly5 = stub5.id === 'OPTIONAL_ACTIVATE';
          const remaining5 = a.steps.slice(i + 1);
          const noopAction5: SequenceAction = { type: 'SEQUENCE', steps: [] };
          const cont5: EffectAction = remaining5.length > 0
            ? (remaining5.length === 1 ? remaining5[0] : { type: 'SEQUENCE', steps: remaining5 } as SequenceAction)
            : noopAction5;
          const additionalCostChoose5 = cont5.type === 'CHOOSE'
            && !!(cont5 as ChooseAction).additionalCostChoose;
          // 🏁**§5.3 `O-60` 第61バッチ（2026-09-03）＝`OPTIONAL_TRASH_ENERGY_CLASS` +
          //   `ARTS_EXTRA_COST_CONDITION` 専用の先取りを撤去した。**
          //   🔴ここは**カード全文**に `/エナゾーンから(?:あなたの)?(?:＜([^＞]+)＞の)?(?:シグニ|カード)N枚を?トラッシュ/`
          //     を当てて＜クラス＞と枚数を読み直しており、`census:enginetext` の A群1行だった。
          //   いまは parser が `STUB{OPTIONAL_COST, energyTrash}` ＋ `CHOOSE{additionalCostChoose}` を出すので、
          //   この下の**汎用の任意コスト経路**（`resolveOptionalCostSpec` が `energyTrash` を読む）がそのまま扱える。
          // 可変枚数コストは Pattern ⑦ と同じく 0..N の CHOOSE で解決する。
          if (stub5.charmTrashVariable || stub5.lrigDownVariable) {
            const max5 = stub5.charmTrashVariable
              ? (cur.ownerState.field.signi_charms ?? []).filter(Boolean).length
              : [
                  cur.ownerState.field.lrig.length > 0 && !cur.ownerState.field.lrig_down,
                  (cur.ownerState.field.assist_lrig_l?.length ?? 0) > 0 && !cur.ownerState.field.assist_lrig_l_down,
                  (cur.ownerState.field.assist_lrig_r?.length ?? 0) > 0 && !cur.ownerState.field.assist_lrig_r_down,
                ].filter(Boolean).length;
            const min5 = stub5.charmTrashVariable?.min ?? stub5.lrigDownVariable?.min ?? 0;
            const options5 = Array.from({ length: max5 - min5 + 1 }, (_, offset) => {
              const n = min5 + offset;
              const payStub = stub5.charmTrashVariable
                ? ({ type: 'STUB', id: 'INTERNAL_PAY_CHARM_TRASH_VARIABLE', charmTrash: n } as import('../types/effects').StubAction)
                : ({ type: 'STUB', id: 'INTERNAL_PAY_LRIG_DOWN_VARIABLE', lrigDownVariableCount: n } as import('../types/effects').StubAction);
              return {
                id: `variable_cost_${n}`,
                label: stub5.charmTrashVariable ? `【チャーム】${n}枚をトラッシュ` : `ルリグ${n}体をダウン`,
                action: ({ type: 'SEQUENCE', steps: [payStub, freezeStoredTargets(cont5, cur)] } as SequenceAction) as EffectAction,
                available: true,
              };
            });
            return needsInteraction(addLog(cur, '支払う枚数を選択'), {
              type: 'CHOOSE', options: options5, count: 1,
            });
          }
          const spec5 = resolveOptionalCostSpec(stub5, cur);
          const costColors5 = spec5.costColors;
          const coinCost5 = stub5.coinCost ?? 0;
          const handDiscardGroups5 = stub5.handDiscardGroups ?? [];
          const exceed5 = stub5.exceed ?? 0;
          const groupsAffordable5 = handDiscardGroups5.every(g =>
            cur.ownerState.hand.filter(n => !g.filter || matchesFilter(cardOf(cur.cardMap, n), g.filter)).length >= g.count);
          const canAfford5 = canAffordOptionalCostSpec(spec5, cur)
            && (cur.ownerState.coins ?? 0) >= coinCost5
            && groupsAffordable5
            && exceedPoolCountOf(cur.ownerState) >= exceed5;
          const costParts5 = [
            ...costColors5.map(c => `《${c}》`),
            ...(coinCost5 > 0 ? [`《コイン》×${coinCost5}`] : []),
            ...(exceed5 > 0 ? [`エクシード${exceed5}`] : []),
          ];
          // ⚠**このシグニ自身を失う対価はラベルに出す**（§6.4 O-26・続き535＝site4 と同じ理由）。
          const payParts5 = [...costParts5, ...optionalCostExtraLabels(spec5)];
          const payLabel5 = activateOnly5 ? '発動する'
            : payParts5.length > 0 ? `支払う（${payParts5.join('')}）` : '支払う';
          const paySteps5: EffectAction[] = [
            ...(exceed5 > 0 ? [{ type: 'STUB', id: 'INTERNAL_PAY_EXCEED', value: exceed5 } as EffectAction] : []),
            ...optionalCostPaySteps(spec5),
            ...handDiscardGroups5.map(g => ({ type: 'TRASH', asCost: true,
              target: { type: 'HAND_CARD', owner: 'self', count: g.count, filter: g.filter } } as EffectAction)),
            ...(additionalCostChoose5 ? [{ type: 'STUB', id: 'INTERNAL_SET_OPTIONAL_EFFECT_TAKEN' } as EffectAction] : []),
          ];
          const payAction5: EffectAction = paySteps5.length > 0
            ? { type: 'SEQUENCE', steps: [...paySteps5, freezeStoredTargets(cont5, cur)] }
            : cont5;
          const options5 = [
            { id: 'pay', label: payLabel5, action: payAction5, available: canAfford5, ...(costColors5.length ? { costColors: costColors5 } : {}), ...(coinCost5 > 0 ? { coinCost: coinCost5 } : {}) },
            { id: 'skip', label: activateOnly5 ? '発動しない' : 'スキップ', action: additionalCostChoose5
              ? ({ type: 'SEQUENCE', steps: [{ type: 'STUB', id: 'INTERNAL_CLEAR_OPTIONAL_EFFECT_TAKEN' }, freezeStoredTargets(cont5, cur)] } as SequenceAction)
              : noopAction5 as EffectAction, available: true },
          ];
          const pending5: PendingInteractionDef = { type: 'CHOOSE', options: options5, count: 1 };
          // 🔴2026-12-24（`WXDi-P12-031-E2`）＝「この方法でN枚以上トラッシュに置かれた場合」はこの支払いだけを数える＝
          //   前の能力のコストの記録を残さない（通常召喚・【起】の支払い地点は上書きしていたが、この経路だけ足し込んでいた）。
          const ask5 = activateOnly5 || !cur.ownerState.last_cost_trashed_cards?.length ? cur
            : { ...cur, ownerState: { ...cur.ownerState, last_cost_trashed_cards: [] } };
          return needsInteraction(addLog(ask5, activateOnly5 ? '任意効果：発動しますか？' : '任意コスト：支払いますか？'), pending5);
        }
      }
      // Pattern ⑥: TARGET_AND_DISCARD_HAND
      // 手札1枚を自動捨て → 残りステップへ続行（ターゲットは後続ステップが独立して選択）
      if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'TARGET_AND_DISCARD_HAND') {
        if (cur.ownerState.hand.length > 0) {
          const discardIdx = cur.ownerState.hand.length - 1;
          const discarded = cur.ownerState.hand[discardIdx];
          const newOwnerHand = [...cur.ownerState.hand.slice(0, discardIdx)];
          const newOwnerTrash = [...cur.ownerState.trash, discarded];
          const discardName = cur.cardMap.get(discarded)?.CardName ?? discarded;
          cur = {
            ...cur,
            ownerState: { ...cur.ownerState, hand: newOwnerHand, trash: newOwnerTrash },
            logs: [...cur.logs, `手札を捨て対戦相手シグニを対象に（${discardName}を捨て）`],
          };
        } else {
          cur = { ...cur, logs: [...cur.logs, '手札なし（TARGET_AND_DISCARD_HAND）'] };
        }
        continue;
      }
      // Pattern ⑦: REMOVE_VIRUS + TRANSFER_TO_HAND (好きな数取り除く → N枚手札へ)
      if (step.type === 'STUB' && (step as import('../types/effects').StubAction).id === 'REMOVE_VIRUS') {
        const nextRV7 = i + 1 < a.steps.length ? a.steps[i + 1] : undefined;
        if (nextRV7?.type === 'TRANSFER_TO_HAND') {
          const virusArrRV7 = cur.otherState.field.signi_virus ?? [0, 0, 0];
          const totalRV7 = virusArrRV7.reduce((s, v) => s + v, 0);
          const remainingRV7 = a.steps.slice(i + 2);
          const contRV7: EffectAction | undefined = remainingRV7.length > 0
            ? (remainingRV7.length === 1 ? remainingRV7[0] : { type: 'SEQUENCE', steps: remainingRV7 } as import('../types/effects').SequenceAction)
            : undefined;
          if (totalRV7 === 0) {
            i++; // TRANSFER_TO_HAND もスキップ
            cur = addLog(cur, 'ウイルスなし（REMOVE_VIRUS+TRANSFER スキップ）');
            continue;
          }
          const optsRV7 = Array.from({ length: totalRV7 + 1 }, (_, n) => ({
            id: `rv7_${n}`,
            label: n === 0 ? '取り除かない' : `【ウィルス】${n}つ取り除く（シグニ${n}枚手札へ）`,
            action: ({ type: 'STUB', id: 'INTERNAL_RV_BATCH_TRANSFER', value: n } as import('../types/effects').StubAction) as EffectAction,
            available: true,
          }));
          return needsInteraction(addLog(cur, '取り除く【ウィルス】数を選択'), {
            type: 'CHOOSE', options: optsRV7, count: 1, ...(contRV7 ? { continuation: contRV7 } : {}),
          });
        }
      }
    }
    // 自分のHAND_CARD/SIGNI/ENERGY_CARDのTRASH実行前にlastProcessedCardsをリセット（対象なし判定のため）
    if (step.type === 'TRASH') {
      const tA = step as import('../types/effects').TrashAction;
      // 🆕2026-12-12（`WDK07-E09-E2`「この方法で引いた枚数と同じ枚数のカードを捨てる」）＝枚数を直前の記録から読む段
      //   （`count:{$ref:'last_processed_count'}`）は空にしない＝空にすると枚数が必ず0になる。
      const countFromLast = typeof tA.target.count === 'object' && (tA.target.count as { $ref?: string }).$ref === 'last_processed_count';
      if (tA.target.owner === 'self' && !countFromLast &&
          (tA.target.type === 'HAND_CARD' || tA.target.type === 'SIGNI' || tA.target.type === 'ENERGY_CARD')) {
        cur = { ...cur, lastProcessedCards: [] };
      }
    }
    // 自分の DOWN（このシグニをダウン）実行前にもリセット（ダウン不可＝対象なしなら「そうした場合」をスキップ。WD12-013/015）
    if (step.type === 'DOWN') {
      const dA = step as DownAction;
      if (dA.target.owner === 'self') cur = { ...cur, lastProcessedCards: [] };
    }
    // did-it ゲート追加型は、候補0件や配置不能の done(ctx) が直前ステップの記録を持ち越さないよう
    // 実行直前に空へ倒す。成功時は各 direct/選択再開経路が選択カードを必ず書き直す。
    if (step.type === 'REVEAL' || step.type === 'TAKE_FROM_UNDER_SIGNI'
        || step.type === 'REMOVE_CHARM'
        || step.type === 'FIELD_SIGNI_TO_ACCE') {
      cur = { ...cur, lastProcessedCards: [] };
    }
    // 🆕§5.3 `O-391`(b)＝自前ハンドラを持つ任意アクション STUB も同じ規約に乗せる。
    //   ⚠ここで空へ倒すのは**対話に入らなかった回**（キーが無い／ライフが無い／条件不成立で `done` する回）を
    //   「空振り」と判定するため。対話へ入った回は下のゲートを通らず、`resumeChoose` の `declines` が担当する。
    if (step.type === 'STUB' && DID_IT_GATED_STUB_IDS.has((step as StubAction).id)) {
      cur = { ...cur, lastProcessedCards: [] };
    }
    const ctxBeforeStep = cur;
    const result = executeAction(step, cur);
    if (!result.done) {
      // インタラクション必要：残りのステップをcontinuationに入れる。
      // 🔴**入れ子 SEQUENCE では合成する**＝内側が既に continuation（内側の残りステップ）を積んでいるのに
      //   外側が上書きすると、内側の残りが**無言で消える**（§6.4 O-28 で発見＝`WX24-P4-001-E1` は
      //   SEQUENCE[SEQUENCE[対象宣言,STORE,ban], GRANT_EFFECT] で、対象宣言の対話に入った瞬間
      //   STORE と ban が落ちて**丸ごと no-op**になっていた。STUB ですらないので計器にも映らない）。
      const innerCont = result.pending.continuation;
      // STORE_LAST_PROCESSED_TARGETS の後に別の対話（配置先など）を挟む場合も、
      // 後続の「それ」を resume 前に個体IDへ焼き込む。
      // 🆕2026-12-04＝**内側の残りが store し直す**（`storeAppend` で2つ目の対象を足す＝`WX15-021`）なら焼かない＝
      //   後続は新しい store を読む。焼くと2つ目の対象を選んでも1つ目しか撃たない。
      const innerRestores = !!innerCont && JSON.stringify(innerCont).includes('"STORE_LAST_PROCESSED_TARGETS"');
      const chain: EffectAction[] = [
        ...(innerCont ? [innerCont] : []),
        // 🔴2026-12-24（`WX26-P2-052-E1`）＝**残りの手順どうしでも同じ**＝残りの中の store より後ろは新しい store を読むので焼かない
        //   （`freezeStoredTargets` の SEQUENCE の規則と同じ。旧＝2つ目の対象を選んでも1つ目にしか効かなかった）。
        ...restoreRest(result, cur, a.steps.slice(i + 1).map((next, k, rest) => innerRestores
          || rest.slice(0, k).some(st => st.type === 'STUB' && (st as StubAction).id === 'STORE_LAST_PROCESSED_TARGETS')
          ? next : freezeStoredTargets(next, cur))),
      ];
      const cont: EffectAction | undefined = chain.length === 0 ? undefined
        : chain.length === 1 ? chain[0]
        : { type: 'SEQUENCE', steps: chain };
      const pending: PendingInteractionDef = cont
        ? { ...result.pending, continuation: cont }
        : result.pending;
      return { ...result, pending };
    }
      const lastProcessedCount = result.lastProcessedCards !== cur.lastProcessedCards
        ? undefined
        : result.lastProcessedCount;
      cur = { ...cur, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, lastProcessedCards: result.lastProcessedCards, lastProcessedCount, lastLookTrashedCards: result.lastLookTrashedCards ?? cur.lastLookTrashedCards, storedTargetCards: result.storedTargetCards ?? cur.storedTargetCards, fieldTrashCostCards: result.fieldTrashCostCards ?? cur.fieldTrashCostCards, trapActivated: result.trapActivated ?? cur.trapActivated, trapSetOwners: result.trapSetOwners ?? cur.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? cur.lastAbilitySource };
    cur = withNewTempPowerMods(ctxBeforeStep, cur);
    // did-it ゲートは「条件で包まれた前段」も対象にする（タスク12(lxiii)＝`WXK11-031-E1`
    // 「〈ライフ比較〉の場合、手札を1枚捨ててもよい。そうした場合、それをバニッシュする」）。
    // 包む前は TRASH が直下ステップだったので下のゲートが効いていたが、条件を付与した途端に外れて
    // **条件不成立でも本体が撃てる過剰実行**になる。else 付き（分岐が別にある）は対象外。
    const gateStep: EffectAction = (step.type === 'CONDITIONAL' && !(step as ConditionalAction).else)
      ? (step as ConditionalAction).then : step;
    // 包み条件が不成立なら中身は動いていない＝空振り扱いにする。lastProcessedCards の中身だけを見ると、
    // 先行の SELECT_TARGET_ONLY（対象宣言）が残した値を「前段が処理した」と誤読して本体が撃ててしまう
    // （タスク12(lxiv) で対象宣言ステップを前置したため顕在化）。
    const wrapCondFalse = gateStep !== step
      && !evalCondition((step as ConditionalAction).condition, ctxBeforeStep);
    const effLastProcessed = wrapCondFalse ? [] : (cur.lastProcessedCards ?? []);
    // §5.3 `O-129`: 対象宣言（`SELECT_TARGET_ONLY{abortIfNoCandidate}`）が**1体も選べなかった**。
    //   原文「〈対象〉を対象とし、〈中間動作〉。そうした場合、…」は対象を取れなければ何も起きないので、
    //   **中間動作（＝自分のシグニを失う等の支払い）を先に払わせない**（実機 `b25targetfirst` で観測した穴）。
    //   ⚠フラグ付きだけを見る＝既存の `SELECT_TARGET_ONLY`（任意コストの倍率決定用・93効果）は挙動据置。
    if (gateStep.type === 'STUB' && (gateStep as import('../types/effects').StubAction).id === 'SELECT_TARGET_ONLY'
        && (gateStep as import('../types/effects').StubAction).abortIfNoCandidate
        && effLastProcessed.length === 0) {
      // 🆕2026-12-24（公式FAQ `WX24-P2-060`「対象にできなかった場合でも、このシグニを場からトラッシュに置けますか？→はい」）＝
      //   対象が無くても、対象に頼らない中間の動作（手札を捨てる・自分をトラッシュに置く など）は行える。
      if (!a.steps.slice(i + 1).some(actsWithoutDeclaredTarget)) {
        return done(addLog(cur, '対象を取れない：この効果は何もしない'));
      }
      cur = { ...addLog(cur, '対象を取れない（それに対する効果は起きない）'), lastProcessedCards: [], storedTargetCards: [] };
    } else if (gateStep.type === 'STUB' && effLastProcessed.length === 0
        && (gateStep.id === 'SELECT_TARGET_ONLY' || (gateStep.id === 'PICK_FROM_TRASHED_CARDS' && gateStep.trashedPick?.dest === 'declare'))
        && onlyPaysForDeclaredTarget(a.steps.slice(i + 1))) {
      return done(addLog(cur, '対象を取れない：この効果は何もしない'));
    }
    // 自分のTRASH（HAND_CARD/SIGNI/ENERGY_CARD）が対象なし（done だが lastProcessedCards 空）→ 残りSEQUENCEをスキップ
    // 🆕2026-12-05（レガシー Lv4/5 確認）＝**次が「〜しなかった場合」（否定の件数条件）なら打ち切らない**＝
    //   `WD14-012-E2`「手札を1枚捨てる。この方法で捨てなかった場合、このシグニを場からトラッシュに置く」は
    //   手札0枚のときこそ後段が要るのに、ここで打ち切って場に残っていた。
    const nextIsNegatedCount = (() => {
      const nx = a.steps[i + 1];
      return nx?.type === 'CONDITIONAL' && !!(nx as ConditionalAction).condition
        && ((nx as ConditionalAction).condition as { negate?: boolean }).negate === true
        && (nx as ConditionalAction).condition.type === 'LAST_PROCESSED_COUNT_GTE';
    })();
    if (gateStep.type === 'TRASH' && i + 1 < a.steps.length && !nextIsNegatedCount) {
      const tA = gateStep as import('../types/effects').TrashAction;
      if (tA.target.owner === 'self' && !tA.bestEffort &&
          (tA.target.type === 'HAND_CARD' || tA.target.type === 'SIGNI' || tA.target.type === 'ENERGY_CARD') &&
          effLastProcessed.length === 0) {
        return done(addLog(cur, 'TRASH対象なし：残りのSEQUENCEをスキップ'));
      }
    }
    // 自分の DOWN がダウン不可（アップ状態でない等で対象なし＝done だが lastProcessedCards 空）→ 残り（「そうした場合」）をスキップ
    if (gateStep.type === 'DOWN' && i + 1 < a.steps.length) {
      const dA = gateStep as DownAction;
      if (dA.target.owner === 'self' && effLastProcessed.length === 0) {
        return done(addLog(cur, 'ダウン不可：残りのSEQUENCEをスキップ'));
      }
    }
    // 「そうした場合」＝CONDITIONAL{IS_MY_TURN} プレースホルダの did-it ゲート（タスク12(xxix)③）。
    // parser は「そうした場合、」を常時 true の IS_MY_TURN で表す慣例エンコード（§9-9）のため、
    // 前段が空振り（対象なし＝lastProcessedCards 空）でも本体が実行される＝**過剰発火**だった。
    // 上の TRASH/DOWN 専用ゲートは「残りのSEQUENCEを丸ごと捨てる」粗い形なので既存挙動のまま温存し、
    // ここでは**プレースホルダ1ステップだけを消費**して以降の独立ステップは残す（過剰も過小も作らない）。
    // 対象は「処理したカードを lastProcessedCards に記録する＝空振りを判定できる」型に限定する
    // （DRAW/SHUFFLE_DECK 等の常に成功する型を入れると逆に正しい発火を殺すため入れない）。
    const isSelfActingOptionalStub = gateStep.type === 'STUB'
      && DID_IT_GATED_STUB_IDS.has((gateStep as StubAction).id);
    // 🆕§5.3 `O-527`＝ハンドラが明示的に「何も起きなかった」と返した（`doneFailed`）。型を問わず「そうした場合」を消費する。
    const stepReportedFailure = !wrapCondFalse && result.done && result.didItFailed === true;
    if (((DID_IT_GATED_TYPES.has(gateStep.type) || isDidItGatableTrash(gateStep) || isSelfActingOptionalStub)
        && effLastProcessed.length === 0 || stepReportedFailure)
        && i + 1 < a.steps.length) {
      const nextDI = a.steps[i + 1];
      if (nextDI?.type === 'CONDITIONAL' && (nextDI as ConditionalAction).condition.type === 'IS_MY_TURN') {
        cur = addLog(cur, '前段が空振り：「そうした場合」の効果は発生しない');
        i++;  // プレースホルダを消費
        const elseDI = (nextDI as ConditionalAction).else;
        if (elseDI) {
          const resElse = executeAction(elseDI, cur);
          if (!resElse.done) {
            // ⚠上と同じ規約＝内側が既に持っている continuation は**合成する**（上書きすると無言で消える）。
            const innerElse = resElse.pending.continuation;
            const chainElse: EffectAction[] = [...(innerElse ? [innerElse] : []), ...a.steps.slice(i + 1)];
            const contElse: EffectAction | undefined = chainElse.length === 0 ? undefined
              : chainElse.length === 1 ? chainElse[0]
              : { type: 'SEQUENCE', steps: chainElse };
            return { ...resElse, pending: contElse ? { ...resElse.pending, continuation: contElse } : resElse.pending };
          }
          cur = { ...cur, ownerState: resElse.ownerState, otherState: resElse.otherState, logs: resElse.logs, lastProcessedCards: resElse.lastProcessedCards };
        }
        continue;
      }
    }
  }
  return done(cur);
}

/**
 * 🆕2026-09-28（ユーザー判断＝**実行できない選択肢は選べない**）＝その肢を選んで何か起きるか。
 * 🔑**候補を数えて写すのではなく、盤面のコピーで試しに実行して見る**＝対象の候補を集める処理はアクションごとに別々
 *   （保護・動的な絞り込みを含む）で、写すとずれて「選べるはずの肢を塞ぐ」ほうへ壊れるため。
 * - 対話（対象を選ぶ等）が出る＝候補がある＝選べる。盤面が1つも変わらずに終わる＝何も起きない＝選べない。
 * - 自分の手札を決まった枚数だけ捨てる／公開する肢は、**枚数がそろわなければ選べない**（一部だけでは実行したことにならない）。
 * - ⚠**`STUB` を含む肢は判定しない**（未実装の処理は盤面を変えないことがある＝塞ぐと本来選べる肢を塞ぐ）。
 * - ⚠**「何もしない」肢（空の `SEQUENCE`・`NOOP`）は常に選べる**＝何も起きないこと自体が選択の中身（断る側）。
 * - 🆕2026-09-28（ユーザー判断・原文10効果を1件ずつ）＝**「N体（枚）を対象とし」は N に届かなければ選べない**
 *   （「N体**まで**」は1体でも選べる）＝試しの実行で出た対象選択が「まで」でなく、候補が必要数に届かなければ選べない。
 *   例：WX17-Re14 ①「対戦相手のシグニ２体を対象とし」・WX25-P1-097 ②・WX22-Re03 ②・WD22-011-G ②「あなたのシグニ２体をバニッシュする」。
 * - 🆕同日＝**エナゾーンからカードをトラッシュに置く肢は枚数が足りなくても選べる**（あるだけ全部＝0枚なら何も起きない）。
 *   例：WX24-P2-018 ①・WXDi-P14-002 ②（原文「２枚以下の場合、それらをすべて選ぶ」）・WXDi-P11-002 ②（強制効果）・
 *   WXDi-P03-004 ②（《無》×5 の支払い＝ライフクロスが0枚でも選べて何も起きない）。選択肢の中のこの形は4効果とも同じ判断。
 * - ⚠本番の乱数列は消費しない（固定の列に差し替えて戻す）。例外は「選べる」側に倒す。
 */
function choiceExecutable(action: EffectAction, ctx: ExecCtx): boolean {
  if (JSON.stringify(action).includes('"STUB"')) return true;
  const firstStep = (action.type === 'SEQUENCE' ? (action as SequenceAction).steps[0] : action) as { type?: string; target?: EffectTarget } | undefined;
  if (firstStep?.type === 'TRASH' && firstStep.target?.type === 'ENERGY_CARD') return true;
  if ((action.type as string) === 'NOOP' || (action.type === 'SEQUENCE' && ((action as SequenceAction).steps ?? []).length === 0)) return true;
  const top = (action.type === 'SEQUENCE' ? (action as SequenceAction).steps[0] : action) as { type?: string; source?: EffectTarget; target?: EffectTarget } | undefined;
  const ref = top?.source ?? top?.target;
  if ((top?.type === 'TRASH' || top?.type === 'REVEAL') && ref?.type === 'HAND_CARD' && ref.owner === 'self'
    && typeof ref.count === 'number' && !ref.upToCount
    && handCandidates(ctx.ownerState, ref.filter, ctx.cardMap, ctx.treatAsClassAllZones).length < ref.count) return false;
  // 🆕2026-10-01 ユーザー判断＝**デッキを「公開する」肢は、公開するカードがあれば選べる**（公開だけで実行したとみなす）。
  //   🔴下の「盤面が変わらなければ選べない」で判定すると、`WX25-P3-092` ①「デッキの一番上を公開する。＜龍獣＞なら
  //     【エナチャージ１】」は**一番上が＜龍獣＞でないと選べなかった**（公開しただけでは state が変わらない）。
  //   ⚠デッキが空なら公開できない＝選べない。手札を公開する肢は上の「枚数がそろわなければ選べない」のまま。
  if (top?.type === 'REVEAL_AND_PICK' || top?.type === 'REVEAL_UNTIL' || top?.type === 'REVEAL_UNTIL_TO_HAND') {
    const revealOwner = (top as { owner?: Owner }).owner === 'opponent' ? ctx.otherState : ctx.ownerState;
    return revealOwner.deck.length > 0;
  }
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const before = JSON.stringify([ctx.ownerState, ctx.otherState]);
    const res = executeAction(action, {
      ...ctx, logs: [], ownerState: structuredClone(ctx.ownerState), otherState: structuredClone(ctx.otherState),
    });
    if (!res.done) {
      // 「N体を対象とし」（「まで」でない）で候補が N に届かない＝選べない。
      const p = res.pending;
      return !(p.type === 'SELECT_TARGET' && !p.optional && typeof p.count === 'number' && p.candidates.length < p.count);
    }
    return JSON.stringify([res.ownerState, res.otherState]) !== before;
  } catch {
    return true;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-09-28 バグ報告 7e71c7d1（`WX20-078` エンザ）＝**2つ以上選ぶときは、前の肢が盤面を変えてから後の肢が解決する。**
 *   `choiceExecutable` は各肢を「いまの盤面で単独に」試すので、①「【ウィルス】を取り除く」→②「【ウィルス】を置く」の
 *   ②が（相手の全ゾーンに【ウィルス】がある盤面で）選べなくなっていた＝①と組めば置ける。
 *   ⇒ 複数選ぶときは、**他の選べる肢を解決した後の盤面**でもう一度試す（🆕2026-10-01＝処理順はプレイヤーが選ぶ＝記載順ではない）。
 *   ⚠前の肢が対話で止まる／STUB を含む（盤面を先読みできない）ときは開ける＝選べないと言い切れない。
 *   ⚠前の肢が盤面を変えないなら閉じたまま（`WD22-011-G`＝①遅延トリガー設置のあとも②「自分のシグニ２体」は1体では選べない）。
 *   ⚠緩めるのは「実行できない」だけ＝肢の条件（`ch.condition`）や「選び済み」で閉じた肢は開けない。
 */
function chooseOptionsForCount<T extends { available: boolean; gateOk: boolean; action: EffectAction }>(
  options: T[], count: number, ctx: ExecCtx,
): Omit<T, 'gateOk'>[] {
  const boardAfter = (action: EffectAction): ExecCtx | 'unknown' => {
    if (JSON.stringify(action).includes('"STUB"')) return 'unknown';
    const prevRng = currentRng();
    setRng(mulberry32(0x5eed));
    try {
      const res = executeAction(action, {
        ...ctx, logs: [], ownerState: structuredClone(ctx.ownerState), otherState: structuredClone(ctx.otherState),
      });
      return res.done ? { ...ctx, ownerState: res.ownerState, otherState: res.otherState } : 'unknown';
    } catch {
      return 'unknown';
    } finally {
      setRng(prevRng);
    }
  };
  return options.map(({ gateOk, ...o }, i) => {
    if (count <= 1 || o.available || !gateOk) return o;
    // 🆕2026-10-01＝**処理順はプレイヤーが選ぶ**（UI は押した順に ID を渡し `resumeChoose` はその順に解決する）＝
    //   記載順で前の肢だけでなく、**他の選べる肢のどれか**を先に解決すれば実行できるなら選べる。
    const opened = options.filter((_, j) => j !== i).some(p => {
      if (!p.available) return false;
      const after = boardAfter(p.action);
      return after === 'unknown' || choiceExecutable(o.action, after);
    });
    return opened ? { ...o, available: true } : o;
  });
}

/**
 * 🆕2026-12-21 §5.3 `O-601`（RULES `R-104`・総合ルール「対象」＝1つの能力で複数の対象を選ぶときは、処理を始める直前に全部同時に選ぶ。
 *   ただし「その後」があればそこまで処理してから選ぶ／公式FAQ `WX05-081`）。
 * - `INTERNAL_DECLARE_MODE_TARGET`＝いまの盤面でそのモードを試しに解決し、**最初の対象選択**をそのまま聞く（選んだら記録するだけ）。
 *   候補が無い＝対象にできるものが無い＝何も宣言しない（[]）。最初の対話が対象選択でない＝宣言の形でない＝宣言しない（本体で普通に聞く）。
 * - `INTERNAL_PREANSWERED_MODE_TARGET`＝本体を行い、最初の対象選択を宣言した対象で答える（いまも候補にあるものだけ＝場を離れた等は何も起きない）。
 */
function execModeTargetStub(stub: StubAction & { modeSlot: string; modeInner: EffectAction }, ctx: ExecCtx): ExecResult {
  const slot = stub.modeSlot;
  const declared = { ...(ctx.ownerState.declared_mode_targets ?? {}) };
  // 🔴**試すのは最初の手順だけ**＝対象にできるものが無いとき、モード全体を試すと次の「手札を１枚捨てる」等の選択を宣言と取り違える（`WX17-003`①）。
  let lead: EffectAction = stub.modeInner;
  while (lead.type === 'SEQUENCE' && (lead as SequenceAction).steps.length > 0) lead = (lead as SequenceAction).steps[0];
  if (stub.id === 'INTERNAL_DECLARE_MODE_TARGET') {
    if (declared[slot]) return done(ctx);   // 🆕`O-602`＝スペルの使用時に宣言済み。
    const base: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_mode_targets: { ...declared, [slot]: [] } } };
    const trial = executeAction(lead, { ...base, logs: [], sourceCardNum: (stub as { spellNum?: string }).spellNum ?? ctx.sourceCardNum,
      ownerState: { ...base.ownerState, declared_modes: undefined, queued_effect_spell: undefined } });
    if (trial.done) return done(base);
    // 手札・デッキのカードを選ぶ対話は対象の選択ではない（公開領域ではない）。
    if (!isPublicPick(trial)) {
      const { [slot]: _drop, ...rest } = declared;
      return done({ ...ctx, ownerState: { ...ctx.ownerState, declared_mode_targets: Object.keys(rest).length ? rest : undefined } });
    }
    return needsInteraction(base, { ...trial.pending, continuation: undefined, declareModeSlot: slot, declarePreview: stub.modeInner });
  }
  const ans = declared[slot];
  if (!ans) return executeAction(stub.modeInner, ctx);
  const { [slot]: _used, ...rest } = declared;
  const cur: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_mode_targets: Object.keys(rest).length ? rest : undefined } };
  // いま最初の手順に対象が無い＝宣言で答える対話は出ない（この後の対話は本体の普通の選択）。
  if (executeAction(lead, { ...cur, logs: [] }).done) return executeAction(stub.modeInner, cur);
  const r = executeAction(stub.modeInner, cur);
  if (r.done || r.pending.type !== 'SELECT_TARGET' || r.pending.opponentResponds || r.pending.declareModeSlot) return r;
  const pend = r.pending;
  const pick = ans.filter(n => pend.candidates.includes(n));
  const lost = ans.filter(n => !pend.candidates.includes(n));
  const after: ExecCtx = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs,
    lastProcessedCards: r.lastProcessedCards, storedTargetCards: r.storedTargetCards ?? cur.storedTargetCards };
  return resumeSelectTarget(pick, pend, lost.length ? addLog(after, `宣言した対象のうち${lost.length}枚はもう対象にできない（その分は何も起きない）`) : after);
}

/** 解決の結果を次の手順の ctx へ移す（宣言の試し解決・宣言どおりの解決で使う）。 */
const ctxFromResult = (r: ExecResult, base: ExecCtx): ExecCtx => ({ ...base, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs,
  lastProcessedCards: r.lastProcessedCards, storedTargetCards: r.storedTargetCards ?? base.storedTargetCards, abilitySource: r.abilitySource ?? base.abilitySource });
type SelectTargetPending = PendingInteractionDef & { type: 'SELECT_TARGET' };
/** 使用者が公開領域のカードを選ぶ対話か（手札・デッキ・裏向きのカードは対象ではない）。 */
const isPublicPick = (r: ExecResult): r is ExecResult & { done: false; pending: SelectTargetPending } =>
  !r.done && r.pending.type === 'SELECT_TARGET' && !r.pending.opponentResponds && r.pending.declareModeSlot === undefined
  && r.pending.declareSpellSig === undefined && !/hand|lrig_deck|trap|seed/.test(r.pending.targetScope);
const pickSig = (p: SelectTargetPending): string => `${p.targetScope}|${p.thenAction?.type ?? ''}`;
/** 効果の最初の手順（`SEQUENCE` の先頭・条件つきならいま成り立つ側）。 */
function leadAction(action: EffectAction, ctx: ExecCtx): EffectAction | null {
  let a: EffectAction | undefined = action;
  while (a) {
    if (a.type === 'SEQUENCE' && (a as SequenceAction).steps.length > 0) a = (a as SequenceAction).steps[0];
    else if (a.type === 'CONDITIONAL') a = evalCondition((a as ConditionalAction).condition, ctx) ? (a as ConditionalAction).then : (a as ConditionalAction).else;
    else return a;
  }
  return null;
}
/** カードがいま居る公開領域（試し解決で動いたカードを、宣言の候補から外すため）。 */
function publicZoneOf(card: string, ctx: ExecCtx): string {
  for (const [k, st] of [['self', ctx.ownerState], ['opp', ctx.otherState]] as const) {
    if (fieldSigniStacks(st).some(z => z?.includes(card))) return `${k}:field`;
    if (st.field.lrig.includes(card) || st.field.assist_lrig_l?.includes(card) || st.field.assist_lrig_r?.includes(card)) return `${k}:lrig`;
    if (st.trash.includes(card)) return `${k}:trash`;
    if (st.energy.includes(card)) return `${k}:energy`;
    if (st.lrig_trash.includes(card)) return `${k}:lrig_trash`;
  }
  return 'other';
}
type SpellAnswer = NonNullable<PlayerState['declared_spell_targets']>[number];
/** コスト・注記だけを表す先頭の手順（モードの選択より前にあっても、使用時のモード宣言を妨げない）。 */
const COST_NOTE_STUBS: ReadonlySet<string> = new Set(['CONDITIONAL_COST_REDUCTION_BY_FIELD', 'RULE_REMINDER_TEXT', 'ARTS_COST_REDUCTION_BY_EFFECT']);
/** 効果の先頭のモード選択（コスト・注記の手順は読み飛ばす）。無ければ null。 */
export function leadChooseOf(action: EffectAction | undefined): ChooseAction | null {
  if (!action) return null;
  if (action.type === 'CHOOSE') return action as ChooseAction;
  if (action.type !== 'SEQUENCE') return null;
  const first = (action as SequenceAction).steps.find(x => !(x.type === 'STUB' && COST_NOTE_STUBS.has((x as StubAction).id)));
  return first?.type === 'CHOOSE' ? first as ChooseAction : null;
}

/**
 * 🆕2026-12-21 §5.3 `O-602`（RULES `R-104`・公式FAQ 06_02「スペルの使用手順」）＝**スペルの対象は使用時、スペルカットインの確認の前に選ぶ**。
 *   ①宣言・モード → ②コスト → ③公開領域のカードの選択 → ④スペルカットイン → ⑤解決。
 * - `INTERNAL_DECLARE_SPELL`＝③の入口（`performSpell` と効果で使うスペルの両方）。モードを選ぶスペルは各モードの対象、そうでなければ `declareTargets` 個。
 * - `INTERNAL_DECLARE_SPELL_TARGETS`＝効果を試しに解決し、公開領域のカードを選ぶ対話が出るたびに聞く（盤面は動かさない＝記録だけ）。
 *   「対象としたカード」は処理の前に全部選ぶので、前の対象の処理で動いたカードは候補にしない。手札を選ぶ対話は仮に答えて先へ進む。
 * - `INTERNAL_RESOLVE_SPELL_TARGETS`＝⑤本体。宣言した対象で答える（いま対象にできなければ、その分は何も起きない）。
 */
function execSpellTargetStub(stub: StubAction & { spellNum?: string; modes?: string[]; inner: EffectAction; count: number; answers: SpellAnswer[] }, ctx: ExecCtx): ExecResult {
  if (stub.id === 'INTERNAL_DECLARE_SPELL') {
    const spellNum = stub.spellNum ?? ctx.sourceCardNum ?? '';
    const eff = liveEffectsOf(ctx, spellNum).find(e => e.effectType === 'ACTIVATED');
    if (!eff) return done(ctx);
    const sctx: ExecCtx = { ...ctx, sourceCardNum: spellNum };
    const ch = leadChooseOf(eff.action);
    const extraChoose = eff.action.type === 'STUB' ? (eff.action as StubAction & { extraCostChoose?: ChooseAction }).extraCostChoose : undefined;
    const modes = stub.modes ?? ctx.ownerState.queued_effect_spell?.declared_modes ?? ctx.ownerState.declared_modes;
    // 使用コストで取り除いた数だけモードを選ぶスペル（`WX16-048`）＝選ぶ数が支払いの後に決まるので、ここで選ばせる。
    // ⚠使用時の支払いの記録があるときだけ（無ければ最初の選択は「いくつ取り除くか」＝モードではない）。
    if (extraChoose && !modes && ctx.ownerState.spell_pre_use_cost?.cardNum === spellNum) {
      const probe = executeAction(eff.action, { ...sctx, logs: [], ownerState: { ...ctx.ownerState, declared_modes: undefined } });
      if (probe.done || probe.pending.type !== 'CHOOSE' || probe.pending.opponentResponds) return done(ctx);
      return needsInteraction(ctx, { ...probe.pending, continuation: stub,
        options: probe.pending.options.map(o => ({ ...o, action: { type: 'STUB', id: 'INTERNAL_DECLARE_SPELL_MODE', value: o.id } as EffectAction })) });
    }
    const choose = ch ?? extraChoose;
    if (choose) {
      const steps = (modes ?? []).filter(id => choose.choices.some(c => c.choiceId === id)).flatMap((id, i) => {
        const opt = choose.choices.find(c => c.choiceId === id)!;
        return opt.declareTarget ? [{ type: 'STUB', id: 'INTERNAL_DECLARE_MODE_TARGET', modeSlot: String(i), modeInner: opt.action, spellNum } as unknown as EffectAction] : [];
      });
      return steps.length > 0 ? executeAction({ type: 'SEQUENCE', steps } as SequenceAction, sctx) : done(ctx);
    }
    if (!eff.declareTargets) return done(ctx);
    return executeAction({ type: 'STUB', id: 'INTERNAL_DECLARE_SPELL_TARGETS', inner: eff.action, count: eff.declareTargets, spellNum } as unknown as EffectAction, sctx);
  }
  if (stub.id === 'INTERNAL_DECLARE_SPELL_TARGETS') {
    const answers = ctx.ownerState.declared_spell_targets ?? [];
    if (answers.length >= stub.count) return done(ctx);
    const record = (a: SpellAnswer): ExecCtx => ({ ...ctx, ownerState: { ...ctx.ownerState, declared_spell_targets: [...answers, a] } });
    const base: ExecCtx = { ...ctx, logs: [], keepUnmetTarget: true, sourceCardNum: stub.spellNum ?? ctx.sourceCardNum,
      ownerState: { ...ctx.ownerState, declared_spell_targets: undefined, declared_modes: undefined, queued_effect_spell: undefined } };
    // 最初の手順に対象が無い＝1つ目は宣言できない（あとで候補が出てきても選ばせない）。
    if (answers.length === 0) {
      const lead = leadAction(stub.inner, base);
      if (lead && 'target' in lead && executeAction(lead, base).done) return executeAction(stub, record({ sig: '', picks: [], none: true }));
    }
    const left = answers.filter(a => !a.none);
    let r = executeAction(stub.inner, base);
    for (let guard = 0; guard < 12; guard++) {
      if (r.done) return done(ctx);
      if (r.pending.type === 'SELECT_TARGET' && r.pending.targetScope === 'self_hand' && !r.pending.opponentResponds) {
        r = resumeSelectTarget(r.pending.candidates.slice(0, r.pending.count), r.pending, ctxFromResult(r, base));
        continue;
      }
      if (!isPublicPick(r)) return done(ctx);
      if (left.length === 0) break;
      const a = left.shift()!;
      if (a.sig !== pickSig(r.pending)) return done(ctx);
      r = resumeSelectTarget(a.picks, r.pending, ctxFromResult(r, base));
    }
    if (!isPublicPick(r)) return done(ctx);
    const after = ctxFromResult(r, base);
    // 🔴`O-603`＝候補は試し解決**後**の盤面で出ている＝1つ目が離れて【シャドウ】が外れたシグニを、処理前の盤面でもう一度外す。
    const stay = r.pending.candidates.filter(c => publicZoneOf(c, base) === publicZoneOf(c, after));
    const cands = dropShadowedTargets(stay, r.pending.targetScope, base);
    if (cands.length === 0) return done(ctx);
    return needsInteraction(ctx, { ...r.pending, candidates: cands, continuation: stub, declareSpellSig: pickSig(r.pending), declarePreview: stub.inner });
  }
  if (stub.id === 'INTERNAL_DECLARE_THEN_RESOLVE') {
    // 先頭の条件はここで確かめる（直前に落としたカードを見る条件は、対象を選ぶ対話をはさむと読めなくなる）。
    let inner: EffectAction | undefined = stub.inner;
    while (inner?.type === 'CONDITIONAL') inner = evalCondition((inner as ConditionalAction).condition, ctx) ? (inner as ConditionalAction).then : (inner as ConditionalAction).else;
    if (!inner) return done(ctx);
    // 使用中の自分のスペルの宣言が残っていれば退避する（本体を始めるときに戻す）。
    const start: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_spell_targets: undefined, declared_spell_targets_outer: ctx.ownerState.declared_spell_targets } };
    return executeAction({ type: 'SEQUENCE', steps: [
      { type: 'STUB', id: 'INTERNAL_DECLARE_SPELL_TARGETS', inner, count: stub.count },
      { type: 'STUB', id: 'INTERNAL_RESOLVE_SPELL_TARGETS', inner },
    ] } as unknown as EffectAction, start);
  }
  // INTERNAL_RESOLVE_SPELL_TARGETS（`answers` が無い＝直前の宣言を state から取り出す）
  let answers = [...(stub.answers ?? ctx.ownerState.declared_spell_targets ?? [])];
  if (!stub.answers) {
    ctx = { ...ctx, ownerState: { ...ctx.ownerState, declared_spell_targets: ctx.ownerState.declared_spell_targets_outer, declared_spell_targets_outer: undefined } };
  }
  // 宣言した対象がある＝条件を満たさない効果でも、その宣言を次の対象の選択と取り違えない。
  if (answers.length > 0) ctx = { ...ctx, keepUnmetTarget: true };
  let r: ExecResult;
  if (answers[0]?.none) {
    answers = answers.slice(1);
    const lead = leadAction(stub.inner, ctx);
    const blocked = !!lead && 'target' in lead && !executeAction(lead, { ...ctx, logs: [] }).done;
    r = executeAction(stub.inner, ctx);
    if (blocked && isPublicPick(r)) r = resumeSelectTarget([], r.pending, addLog(ctxFromResult(r, ctx), '使用時に対象にできるものが無かった（その部分は何も起きない）'));
  } else r = executeAction(stub.inner, ctx);
  while (answers.length > 0 && isPublicPick(r)) {
    const pend: SelectTargetPending = r.pending;
    const i = answers.findIndex(a => a.sig === pickSig(pend));
    if (i < 0) break;
    const ans = answers[i];
    answers = answers.slice(i + 1);
    const pick = ans.picks.filter(n => pend.candidates.includes(n));
    const lost = ans.picks.length - pick.length;
    const after = ctxFromResult(r, ctx);
    r = resumeSelectTarget(pick, pend, lost > 0 ? addLog(after, `宣言した対象のうち${lost}枚はもう対象にできない（その分は何も起きない）`) : after);
  }
  if (r.done || answers.length === 0 || !r.pending.continuation) return r;
  // 途中で別の対話（手札を捨てる等）が挟まった＝残りの宣言はその続きで使う。
  return { ...r, pending: { ...r.pending, continuation: { type: 'STUB', id: 'INTERNAL_RESOLVE_SPELL_TARGETS', inner: r.pending.continuation, answers } as unknown as EffectAction } } as ExecResult;
}

/**
 * 🆕2026-12-21 §5.3 `O-603`（RULES `R-104`）＝**スペル以外**の効果で、対象を処理の前に全部選んでから本体を処理する（印＝`CardEffect.declareTargets`）。
 *   1つ目の対象への処理で2つ目の候補が変わる（守っていたシグニが離れて【シャドウ】・効果耐性が外れる）のを防ぐ。
 *   ⚠効果の先頭のデッキ落とし（コストとして置く・その枚数やレベルを本体が見る）は先に済ませる。
 */
function declareTargetsFirst(action: EffectAction, count: number): EffectAction {
  const run = (inner: EffectAction): EffectAction => ({ type: 'STUB', id: 'INTERNAL_DECLARE_THEN_RESOLVE', inner, count } as unknown as EffectAction);
  if (action.type === 'SEQUENCE' && action.steps[0]?.type === 'MILL' && action.steps.length > 1) {
    const rest = action.steps.slice(1);
    return { ...action, steps: [action.steps[0], run(rest.length === 1 ? rest[0] : { ...action, steps: rest })] };
  }
  return run(action);
}

/** スペルの解決に、使用時に宣言した対象を渡す（`cutinPass`）。宣言が無ければ効果をそのまま返す。 */
export function withDeclaredSpellTargets(effect: CardEffect, answers: PlayerState['declared_spell_targets']): CardEffect {
  return answers?.length ? { ...effect, action: { type: 'STUB', id: 'INTERNAL_RESOLVE_SPELL_TARGETS', inner: effect.action, answers } as unknown as EffectAction } : effect;
}
/** 対象の宣言の対話に `selected` と答えたときの**効果の解決後**（CPU の先読み用）。宣言でなければ普通に答える。 */
export function resumeSelectTargetPreview(selected: string[], pending: SelectTargetPending, ctx: ExecCtx): ExecResult {
  if (!pending.declarePreview) return resumeSelectTarget(selected, pending, ctx);
  const prior = pending.declareSpellSig !== undefined ? ctx.ownerState.declared_spell_targets ?? [] : [];
  const base: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_spell_targets: undefined, declared_modes: undefined, declared_mode_targets: undefined } };
  return executeAction({ type: 'STUB', id: 'INTERNAL_RESOLVE_SPELL_TARGETS', inner: pending.declarePreview, answers: [...prior, { sig: pickSig(pending), picks: selected }] } as unknown as EffectAction, base);
}

function execChoose(a: ChooseAction, ctx: ExecCtx): ExecResult {
  // 🆕`noRepeat`＝「まだ選んでいないもの１つを選ぶ」（`WXDi-P11-003-E1-GRANT`）。
  //   🔑記録キーは **実行時に組み立てる**（live JSON には `noRepeat` しか入れない）＝
  //     マーカー STUB が JSON へ漏れず、`census:stubs` の C群（生の英語 id が逆翻訳に出る）も汚さない。
  //   ⚠キーの土台は `sourceEffectId`（付与された能力なら付与側の effectId）＝無ければカード番号。
  const noRepeatKeyBase = a.noRepeat ? (ctx.sourceEffectId ?? ctx.sourceCardNum ?? 'anon') : '';
  const takenChoiceKeys = a.noRepeat ? (ctx.ownerState.taken_choice_keys ?? []) : [];
  // 🆕**§5.3 `O-463`（2026-09-16）＝枝の `targetsStored` を選択前に個体IDへ焼き込む。**
  //   🔴`storedTargetCards` は対話の resume を跨いで生存しない（`freezeStoredTargets` 冒頭の注記）＝
  //     「〈対象を宣言〉→ 以下の2つから1つを選ぶ」の形は、**枝を選んだ時点で対象の限定が消える**。
  //   🔑ガードは `freezeStoredTargets` 側が持つ（store が空なら1バイトも焼かない）ので、
  //     宣言を通っていない従来の `CHOOSE` は挙動不変。
  const options = a.choices.map(ch => ({
    id: ch.choiceId,
    label: ch.label,
    action: a.noRepeat
      ? ({ type: 'SEQUENCE', steps: [
          freezeStoredTargets(ch.action, ctx),
          { type: 'STUB', id: 'INTERNAL_MARK_CHOICE_TAKEN', value: `${noRepeatKeyBase}:${ch.choiceId}` } as StubAction,
        ] } as SequenceAction as EffectAction)
      : ch.declareTarget
        // 🆕2026-12-21 §5.3 `O-601`＝複数のモードを選んだら、このモードの対象を処理の前に宣言する（`resumeChoose`）。
        ? ({ type: 'SEQUENCE', steps: [freezeStoredTargets(ch.action, ctx)], declareFirstTarget: true } as SequenceAction as EffectAction)
        : freezeStoredTargets(ch.action, ctx),
    available: (ch.condition ? evalCondition(ch.condition, ctx) : true)
      && !(a.noRepeat && takenChoiceKeys.includes(`${noRepeatKeyBase}:${ch.choiceId}`))
      // 🆕2026-09-28＝実行できない肢は選べない（`choiceExecutable`）。
      //   ⚠**「まだ選んでいないもの１つを選ぶ」（`noRepeat`）は対象外**（ユーザー判断＝WXDi-P11-002 は強制効果＝
      //   ①「手札を２枚捨てる」は２枚以下ならすべて捨てる／②エナは足りなければすべて／③「自分のシグニ１体を選びトラッシュ」は
      //   いなくても選べて何も起きない）＝選択肢を1つずつ消化していく強制の手順で、実行できない肢を塞ぐと手順が崩れる。
      //   同じ形は WXDi-P11-003・PR-469 の計3枚。
      && (a.noRepeat === true || choiceExecutable(ch.action, ctx)),
    gateOk: (ch.condition ? evalCondition(ch.condition, ctx) : true)
      && !(a.noRepeat && takenChoiceKeys.includes(`${noRepeatKeyBase}:${ch.choiceId}`)),
  }));
  // 🆕2026-12-05 §5.3 `O-581`（RULES `R-67`）＝**使用宣言時に選んだモード**＝ここでは選び直させない。
  //   選んだモードが実行できなくても別のモードへ逃げない（実行できない肢は何も起きない）。宣言はこの選択で使い切る。
  const declaredModes = ctx.ownerState.declared_modes;
  if (declaredModes) {
    const ctxD = { ...ctx, ownerState: { ...ctx.ownerState, declared_modes: undefined } };
    const ids = declaredModes.filter(id => options.some(o => o.id === id));
    if (ids.length > 0) {
      const labels = ids.map(id => options.find(o => o.id === id)!.label).join('／');
      return resumeChoose(ids, { type: 'CHOOSE', options, count: ids.length } as PendingInteractionDef & { type: 'CHOOSE' },
        addLog(ctxD, `宣言したモード：${labels}`));
    }
    ctx = ctxD;
  }
  // 🆕2026-09-28＝どの肢も実行できない＝何も起きない（`noRepeat` の「選び終えた」と同じ帰結）。
  if (!a.noRepeat && options.every(o => !o.available)) {
    return done(addLog(ctx, '実行できる選択肢がない（何も起きない）'));
  }
  // 全部選び終えた（＝候補0）なら何も起こらない。原文「まだ選んでいないもの」の自然な帰結。
  if (a.noRepeat && options.every(o => !o.available)) {
    return done(addLog(ctx, 'まだ選んでいない選択肢がない（何も起きない）'));
  }
  let effectiveCount = a.choose_count;
  let effectiveUpTo = a.upTo ?? false;
  // リコレクト条件: トラッシュの<プリオケ>カード数が閾値以上なら choose_count/upTo を上書き
  if (a.recollect) {
    const priokeCount = ctx.ownerState.trash.filter(n =>
      (ctx.cardMap.get(n)?.CardClass ?? '').includes('プリオケ'),
    ).length;
    if (priokeCount >= a.recollect.minCount) {
      effectiveCount = a.recollect.thenChooseCount;
      effectiveUpTo = a.recollect.thenUpTo ?? false;
    }
  }
  // 《リコレクトアイコン》条件: ルリグトラッシュのアーツ枚数が閾値以上なら choose_count/upTo を上書き。
  // 使用中のアーツ自身(sourceCardNum)はまだルリグトラッシュに置かれていない扱いのため数えない。
  if (a.recollectArts) {
    const artsCount = ctx.ownerState.lrig_trash.filter(n =>
      n !== ctx.sourceCardNum && ctx.cardMap.get(n)?.Type === 'アーツ',
    ).length;
    if (artsCount >= a.recollectArts.minArts) {
      effectiveCount = a.recollectArts.thenChooseCount;
      effectiveUpTo = a.recollectArts.thenUpTo ?? false;
    }
  }
  // ベット条件: このアーツ/スペルでベットを宣言していたら choose_count/upTo を上書き（recollectArts と同型）。
  if (a.betChoose && ctx.ownerState.is_betting_this_effect) {
    effectiveCount = a.betChoose.thenChooseCount;
    effectiveUpTo = a.betChoose.thenUpTo ?? false;
  }
  if (a.preUseVirusChoose && (ctx.preUseVirusRemoved ?? 0) >= a.preUseVirusChoose.minRemoved) {
    effectiveCount = a.preUseVirusChoose.thenChooseCount;
    effectiveUpTo = a.preUseVirusChoose.thenUpTo ?? false;
  }
  if (a.additionalCostChoose && ctx.ownerState.self_optional_effect_taken) {
    effectiveCount = a.additionalCostChoose.thenChooseCount;
    effectiveUpTo = a.additionalCostChoose.thenUpTo ?? false;
  }
  // 汎用の盤面条件による上書き（§6.4 O-11）＝上の5本と違いトリガーを型名に焼き込まない。
  if (a.conditionChoose && evalCondition(a.conditionChoose.condition, ctx)) {
    effectiveCount = a.conditionChoose.thenChooseCount;
    effectiveUpTo = a.conditionChoose.thenUpTo ?? false;
  }
  // 選択数そのものが実行時に決まる形（§6.4 O-11）。
  // ⚠**0 のときは選ばせない**＝「捨てた枚数と同じ数だけ選ぶ」で0枚捨てたのに1つ選べると過剰実行になる。
  if (a.countChoose) {
    effectiveCount = Math.max(0, resolveCountRef(a.countChoose.count, ctx, a.countChoose.countFromZone));
    effectiveUpTo = a.countChoose.upTo ?? false;
    if (effectiveCount === 0) return done(addLog(ctx, '選択数0（選ばない）'));
    // 同じ選択肢を繰り返せない通常形では、存在する選択肢数を越える要求を作らない。
    if (!a.allowRepeat) effectiveCount = Math.min(effectiveCount, options.filter(o => o.available).length);
    if (effectiveCount === 0) return done(addLog(ctx, '選択可能な選択肢0（選ばない）'));
  }
  // 🆕§5.3 `O-251`（2026-09-05）＝**使用宣言時に「いくつ選ぶ」と宣言している**形。
  // 🔴コストが選択数に比例して増えるので、**宣言した数ちょうど**に固定しないと払った分より多く選べる
  //   （＝アーツが原文より安く撃てる過剰実行）。宣言が無い経路（CPU）は従来どおり `upTo` のまま。
  let consumedDeclaredCount = false;
  if (a.declaredCountChoose && typeof ctx.ownerState.declared_choose_count === 'number') {
    consumedDeclaredCount = true;
    effectiveCount = Math.max(0, Math.min(
      ctx.ownerState.declared_choose_count, options.filter(o => o.available).length));
    effectiveUpTo = false;
    if (effectiveCount === 0) {
      return done(addLog(
        { ...ctx, ownerState: { ...ctx.ownerState, declared_choose_count: undefined } }, '選択数0（宣言時に0つを選んだ）'));
    }
  }
  const chooseCtx0 = a.additionalCostChoose
    ? { ...ctx, ownerState: { ...ctx.ownerState, self_optional_effect_taken: false } }
    : ctx;
  // 宣言は**この選択で使い切る**（残すと同じターンの別の効果が古い宣言を読む）。
  const chooseCtx = consumedDeclaredCount
    ? { ...chooseCtx0, ownerState: { ...chooseCtx0.ownerState, declared_choose_count: undefined } }
    : chooseCtx0;
  return needsInteraction(chooseCtx, {
    type: 'CHOOSE', options: chooseOptionsForCount(options, effectiveCount, ctx), count: effectiveCount,
    ...(effectiveUpTo || effectiveCount > 1 ? { multiSelect: true } : {}),
    ...(effectiveUpTo ? { upTo: true } as Record<string, unknown> : {}),
    // 「同じ選択肢を２回以上選んでもよい」（§6.4 O-29）＝UI を回数マップへ切り替える。
    // ⚠**選択数が1のときは意味が無い**ので立てない（`multiSelect` が付かず単発UIになるため）。
    ...(a.allowRepeat && effectiveCount > 1 ? { allowRepeat: true, multiSelect: true } : {}),
    ...(a.opponentResponds ? { opponentResponds: true } : {}),
    ...(a.costlessOpponentChoice ? { costlessOpponentChoice: true } : {}),
  } as PendingInteractionDef & { type: 'CHOOSE' });
}

/** 「公開したそのカード」を手札／場へ動かすアクションか（1枚多く公開したときに枚数ぶん繰り返す）。 */
function movesRevealedTop(a: EffectAction): boolean {
  if (a.type === 'TRANSFER_TO_HAND') return a.source.type === 'DECK_CARD' && a.source.fromTop === true && a.source.count === 1;
  if (a.type === 'ADD_TO_FIELD') return a.owner === 'self' && (!a.source || (a.source.type === 'DECK_CARD' && a.source.count === 1));
  return false;
}

function execConditional(a: ConditionalAction, ctx: ExecCtx): ExecResult {
  const askLv = askLevelReference([a], ctx, steps => ({ type: 'SEQUENCE', steps } as SequenceAction));
  if (askLv) return askLv;
  const cond = evalCondition(a.condition, ctx);
  // 🆕2026-12-23（公式FAQ `WX06-033`）＝「一番上を公開する」を1枚多くしたとき、「それが〜の場合、それを〈手札／場〉へ」は
  //   **条件に合う札すべて**を動かす（「2枚公開された場合、両方を手札に加える事が出来ます」）。動かさない効果は1回だけ。
  const pair = ctx.ownerState.reveal_plus_pair_this_turn;
  if (cond && pair && JSON.stringify(a.condition).includes('"LAST_PROCESSED_MATCHES"') && pair.every(n => (ctx.lastProcessedCards ?? []).includes(n))
      && movesRevealedTop(a.then)) {
    const hits = pair.filter(n => ctx.ownerState.deck.includes(n) && evalCondition(a.condition, { ...ctx, lastProcessedCards: [n] }));
    const focus = (cards: string[]) => ({ type: 'STUB', id: 'INTERNAL_FOCUS_REVEALED', revealed: cards } as unknown as EffectAction);
    return executeAction({ type: 'SEQUENCE', steps: [...hits.flatMap(n => [focus([n]), a.then]), focus(pair)] } as SequenceAction, ctx);
  }
  if (cond) return executeAction(a.then, ctx);
  if (a.else) return executeAction(a.else, ctx);
  return done(ctx);
}

/**
 * `SELECT_COLOR`（§5.3 `O-87`）＝色を選択する。選んだ色は `story_overrides['__selected_colors__']` に
 * 溜まり、`SELECTED_COLOR` 条件が読む（`WX10-025` が使っていた既存の store をそのまま使う）。
 *
 * ⚠**初回に必ずクリアする**＝同じターンに2度撃つと前回の色が残って条件が誤成立する。
 * ⚠`from:'last_processed'` は**カード1枚につき1色**（原文「カード１枚につきそのカードに含まれる色１つ」）＝
 *   1色しか持たないカードは選ぶ余地が無いので自動確定し、対話は**多色カードのぶんだけ**出す。
 * 🔴旧 `STUB{CHOOSE_COLOR_FROM_LIST}` は**カード全文を `最大N色` で読んでいた**（§5.3 `O-60` A群）＝
 *   payload 化してその regex を撤去した。
 */
function execSelectColor(a: SelectColorAction, ctx: ExecCtx): ExecResult {
  const COLORS = ['白', '赤', '青', '緑', '黒'];
  const colorsOf = (cardNum: string): string[] =>
    [...(cardOf(ctx.cardMap, cardNum)?.Color ?? '')].filter(c => COLORS.includes(c));
  // 2周目以降（`_cards` 付き）はクリアしない＝1枚目で選んだ色を消してしまう。
  let base = ctx;
  if (!a._cards) {
    const cleared = { ...(ctx.ownerState.story_overrides ?? {}) };
    delete cleared['__selected_colors__'];
    base = { ...ctx, ownerState: { ...ctx.ownerState, story_overrides: cleared } };
  }

  if (a.from === 'last_processed') {
    const queue = (a._cards ?? ctx.lastProcessedCards ?? []).filter(cn => colorsOf(cn).length > 0);
    if (queue.length === 0) return done(addLog(base, '色選択：対象カードに色がない'));
    const [head, ...tail] = queue;
    const cols = colorsOf(head);
    const name = cardOf(ctx.cardMap, head)?.CardName ?? head;
    const restAct: EffectAction | undefined = tail.length > 0
      ? ({ ...a, _cards: tail } as SelectColorAction) as EffectAction
      : undefined;
    // 単色＝選ぶ余地が無いので自動確定（対話を出さない）
    if (cols.length === 1) {
      const applied = pushSelectedColor(cols[0], base);
      return restAct ? executeAction(restAct, applied) : done(applied);
    }
    return needsInteraction(addLog(base, `${name}に含まれる色を1つ選択`), {
      type: 'CHOOSE',
      count: 1,
      options: cols.map(col => ({
        id: `color_${col}`,
        label: `《${col}》を選ぶ（${name}）`,
        action: ({ type: 'STUB', id: 'INTERNAL_SELECT_COLOR', value: col } as StubAction) as EffectAction,
        available: true,
      })),
      ...(restAct ? { continuation: restAct } : {}),
    } as PendingInteractionDef);
  }

  // from:'energy'＝エナゾーンにあるカードが持つ色から最大 count 色（`WX10-025`）。
  const enaColors = [...new Set(ctx.ownerState.energy.flatMap(colorsOf))];
  if (enaColors.length === 0) return done(addLog(base, '色選択：エナに色なし'));
  const max = Math.max(1, a.count ?? 1);
  return needsInteraction(addLog(base, `色を選択（最大${max}色）`), {
    type: 'CHOOSE',
    // 🔴2026-12-23＝「最大N色」＝複数選べる（0色でもよい）。旧＝複数選択の印が無く、画面でもCPUでも1色しか選べなかった。
    multiSelect: true, upTo: true,
    count: Math.min(max, enaColors.length),
    options: enaColors.map(col => ({
      id: `color_${col}`,
      label: `《${col}》を選ぶ`,
      action: ({ type: 'STUB', id: 'INTERNAL_SELECT_COLOR', value: col } as StubAction) as EffectAction,
      available: true,
    })),
  } as PendingInteractionDef);
}

/**
 * 選んだ色を `__selected_colors__` へ積む。⚠**`INTERNAL_SELECT_COLOR`（execStubPart3）と同じ動作**＝
 * 対話を経る枝はそちら、単色で自動確定する枝はこちらを通る。**片方だけ直さないこと。**
 */
function pushSelectedColor(color: string, ctx: ExecCtx): ExecCtx {
  const prev = ctx.ownerState.story_overrides?.['__selected_colors__']?.split(',').filter(Boolean) ?? [];
  const ov = { ...(ctx.ownerState.story_overrides ?? {}), '__selected_colors__': [...prev, color].join(',') };
  return addLog({ ...ctx, ownerState: { ...ctx.ownerState, story_overrides: ov } }, `《${color}》を選択`);
}

function execRepeat(a: RepeatAction, ctx: ExecCtx): ExecResult {
  // §5.3 `O-87`＝回数を実行時に解決する（「この方法で手札に加えた【トラップ】1つにつき」）。
  // ⚠**解決した回数を `count` へ焼き込んでから回す**＝周回の途中で `lastProcessedCards` が
  //   書き換わる（設置は選択 UI を通る）ので、毎周 `$ref` を引き直すと回数が変わる。
  if (a.countRef !== undefined) {
    const resolved = Math.max(0, resolveCountRef(a.countRef, ctx));
    const { countRef: _cr, ...rest } = a;
    if (resolved <= 0) return done(addLog(ctx, '繰り返し回数0（対象なし）'));
    return execRepeat({ ...rest, count: resolved } as RepeatAction, ctx);
  }
  if (a.count <= 0) return done(ctx);
  // 「あとN回まで繰り返して**もよい**」（§6.4 O-32・`WX16-042-E1`）＝1周ごとに可否を問う。
  // ⚠**問うのは実行の前**＝「繰り返さない」を選んだ時点で残り周回ごと打ち切る（`count` は減らさない）。
  //   後ろで問う形にすると最後の1周が必ず走って原文より1回多くなる。
  if (a.optional) {
    const perform = { ...a, optional: false, count: 1 } as RepeatAction;
    const rest: EffectAction | undefined = a.count > 1
      ? ({ type: 'REPEAT', count: a.count - 1, action: a.action, optional: true } as RepeatAction)
      : undefined;
    const yes: EffectAction = rest
      ? ({ type: 'SEQUENCE', steps: [perform, rest] } as SequenceAction)
      : (perform as EffectAction);
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1, options: [
        { id: 'repeat', label: `繰り返す（残り${a.count}回まで）`, action: yes, available: true },
        { id: 'stop', label: '繰り返さない', action: { type: 'SEQUENCE', steps: [] } as EffectAction, available: true },
      ],
    });
  }
  const continuation: EffectAction | undefined = a.count > 1
    ? { type: 'REPEAT', count: a.count - 1, action: a.action }
    : undefined;
  const result = executeAction(a.action, ctx);
  if (!result.done) {
    if (continuation) {
      const existing = result.pending.continuation;
      result.pending = {
        ...result.pending,
        continuation: existing
          ? { type: 'SEQUENCE', steps: [existing, continuation] }
          : continuation,
      };
    }
    return result;
  }
  return continuation
    ? executeAction(continuation, {
        ...ctx,
        ownerState: result.ownerState,
        otherState: result.otherState,
        logs: result.logs,
        lastProcessedCards: result.lastProcessedCards,
      })
    : result;
}

function execPreventRefresh(_a: PreventRefreshAction, ctx: ExecCtx): ExecResult {
  return done(addLog({
    ...ctx,
    ownerState: {
      ...ctx.ownerState,
      prevent_refresh_until_opp_turn: true,
    },
  }, 'このターンと次のターンの間、リフレッシュできない'));
}

function execLookAndReorder(a: LookAndReorderAction, ctx: ExecCtx): ExecResult {
  // 🆕§5.3 `O-246`＝「デッキの上から**特定の値の枚数**を公開する」枝だけ +1 を問う。
  //   ⚠`private:true`（＝自分だけ見る「見る」）と `ALL` は原文の「公開する」ではないので対象外。
  if (a.source.location === 'deck' && a.source.owner === 'self' && a.count !== 'ALL' && a.private === false && !a.onlyRevealed) {
    const askLAR = maybeAskRevealPlusOne(ctx, 'self', (a as { _revealPlus?: boolean })._revealPlus,
      plus => ({ ...a, _revealPlus: plus } as unknown as EffectAction));
    if (askLAR) return askLAR;
    // 1枚→2枚に増やしたときの2枚（`DECK_TOP_MATCHES` と `execConditional` が「どちらかが当てはまる」を見る）。
    const pairLAR = a.count === 1 && (a as { _revealPlus?: boolean })._revealPlus ? ctx.ownerState.deck.slice(0, 2) : [];
    if (pairLAR.length === 2 || ctx.ownerState.reveal_plus_pair_this_turn) {
      ctx = { ...ctx, ownerState: { ...ctx.ownerState, reveal_plus_pair_this_turn: pairLAR.length === 2 ? pairLAR : undefined } };
    }
  }
  if (a.source.location === 'deck'
      && a.source.owner === 'self'
      && a.count === 1
      && a.private === false
      && ctx.ownerState.holograph_reveal_replace_this_turn
      && ctx.ownerState.is_holograph_this_effect) {
    return execLookAndReorder({
      ...a,
      count: 3,
      private: true,
      reorder: true,
      revealTopAfterReorder: true,
    }, ctx);
  }
  const state = ownerState(a.source.owner as Owner, ctx);
  // 手札を見る効果は閲覧専用。LOOK_AND_REORDER のデッキ並べ替えUIへ渡すと、手札ではなく
  // デッキを取り除いて戻す別効果になるため、既存の REVEAL_CARDS で盤面を変えずに見せる。
  if (a.source.location === 'hand') {
    if (a.destination.location !== 'hand' || a.destination.owner !== a.source.owner) {
      return done(addLog(ctx,
        `LOOK_AND_REORDER未対応: handから${a.destination.location}への移動はTRANSFER_TO_DECK等を使用する`));
    }
    const count = a.count === 'ALL' ? state.hand.length : resolveNum(a.count);
    const cards = state.hand.slice(0, count);
    const viewed = { ...ctx, lastProcessedCards: cards };
    if (cards.length === 0) return done(addLog(viewed, '見る手札がない'));
    return needsInteraction(addLog(viewed,
      `${a.source.owner === 'opponent' ? '対戦相手の' : ''}手札${cards.length}枚を見る`), {
      type: 'REVEAL_CARDS',
      cards,
      title: a.source.owner === 'opponent' ? '対戦相手の手札' : '手札',
    });
  }

  let sourceCards: string[];
  if (a.source.location === 'deck') sourceCards = state.deck;
  else if (a.source.location === 'life_cloth') sourceCards = state.life_cloth;
  else return done(addLog(ctx, `LOOK_AND_REORDER未対応source: ${String(a.source.location)}`));
  // `'ALL'`＝そのゾーンの全部（「あなたのすべてのライフクロスを見て」＝§6.4 O-4）。
  // 🆕§5.3 `O-246`＝上で「1枚多く公開する」を選んでいれば +1（`_revealPlus`）。
  let count = a.count === 'ALL' ? sourceCards.length
    : resolveNum(a.count) + ((a as { _revealPlus?: boolean })._revealPlus ? 1 : 0);
  // 🆕2026-12-04＝「公開したカードを〜」＝直前に公開した札のうち、いまデッキの上に残っているものだけ（`WX05-012-E1`）。
  if (a.onlyRevealed && a.source.location === 'deck') {
    const revealedSet = new Set(state.last_revealed_deck_cards ?? []);
    let k = 0;
    while (k < sourceCards.length && k < count && revealedSet.has(sourceCards[k])) k++;
    count = k;
    if (count === 0) return done(addLog(ctx, 'デッキに残っている公開したカードがない'));
  }
  // 「N枚まで見る」は情報を得る前に見る枚数を0..Nから決める。既定（フィールド省略）は
  // 従来どおりN枚固定のままにし、upToCount:trueだけを選択経路へ送る。
  if (a.upToCount && a.count !== 'ALL') {
    const max = Math.min(count, sourceCards.length);
    if (max === 0) return done(ctx);
    return needsInteraction(addLog(ctx, `見る枚数を0～${max}枚から選ぶ`), {
      type: 'CHOOSE', count: 1,
      options: Array.from({ length: max + 1 }, (_, n) => ({
        id: `look_${n}`,
        label: `${n}枚見る`,
        action: n === 0
          ? ({ type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction)
          : ({ ...a, count: n, upToCount: false } as LookAndReorderAction),
        available: true,
      })),
    });
  }
  const cards = a.source.location === 'life_cloth'
    ? sourceCards.slice(Math.max(0, sourceCards.length - count))
    : sourceCards.slice(0, count);
  // 🔴2026-12-24（公式FAQ `WXDi-D04-010`②）＝「ライフクロスの一番上をデッキに加えてシャッフルする。**そうした場合**」＝
  //   ライフクロスが無ければ「そうした場合」以降は起きない（旧＝0枚でもライフクロスを2枚加えられた）。
  if (cards.length === 0) return a.source.location === 'life_cloth' && a.destination.location === 'deck'
    ? doneFailed(addLog(ctx, 'ライフクロスがない')) : done(ctx);
  const destLocation = a.destination.location === 'life_cloth'
    ? 'life'
    : a.destination.location === 'deck'
      ? 'deck'
      : undefined;
  if (!destLocation) {
    return done(addLog(ctx, `LOOK_AND_REORDER未対応destination: ${String(a.destination.location)}`));
  }
  // 一時的に元ゾーンからカードを取り除く
  const newS: PlayerState = a.source.location === 'life_cloth'
    ? { ...state, life_cloth: state.life_cloth.slice(0, Math.max(0, state.life_cloth.length - cards.length)) }
    : { ...state, deck: state.deck.slice(cards.length) };
  const newCtx = setOwnerState(a.source.owner as Owner, newS, ctx);
  return needsInteraction(newCtx, {
    type: 'LOOK_AND_REORDER',
    cards,
    canTrash: a.canTrash ?? false,
    // 🆕§5.3 `O-484`（2026-09-16）＝トラッシュ枚数の指定を pending へ運ぶ（落とすと UI に届かない）。
    ...(a.trashCount !== undefined ? { trashCount: a.trashCount } : {}),
    ...(a.trashUpTo ? { trashUpTo: true } : {}),
    destLocation,
    destOwner: (a.destination.owner === 'any' ? 'self' : a.destination.owner) as 'self' | 'opponent',
    destPosition: a.destination.position,
    private: a.private,
    // 🆕§5.3 `O-150`＝並べ替え可否を pending へ運ぶ（旧はここで落ちて UI が常に ↑↓ を出していた）。
    ...(a.reorder === false ? { reorder: false } : {}),
    ...(a.revealTopAfterReorder ? { revealTopAfterReorder: true } : {}),
    ...(a.shuffle ? { shuffle: true } : {}),
  });
}

/**
 * キーの印刷コスト（`Cost` 列）を「コイン枚数」と「エナのコストスロット列」に割る。
 * ⚠**読むのは `Cost` 列であって `EffectText` ではない**（`census:enginetext` A群＝効果元の全文 regex とは別軸）。
 * 例＝`《コイン》×２《赤》×１《緑》×１《無》×１` → `{ coins: 2, colors: ['赤','緑','無'] }`。
 */
function printedKeyCost(cost: string | undefined): { coins: number; colors: string[] } {
  const toHalf = (t: string) => t.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 0x30));
  let coins = 0;
  const colors: string[] = [];
  for (const m of (cost ?? '').matchAll(/《([^》]+)》×([０-９\d]+)/g)) {
    const n = parseInt(toHalf(m[2]), 10) || 0;
    if (m[1] === 'コイン' || m[1] === 'コインアイコン') { coins += n; continue; }
    for (let i = 0; i < n; i++) colors.push(m[1]);
  }
  return { coins, colors };
}

/**
 * PLACE_KEY_FROM_LRIG_DECK: 「あなたのルリグデッキから（《カード名》／キー）1枚を場に出す」。
 *
 * 🔑行き先は**キー枠**（`field.key_piece`）。枠が埋まっていて `key_place_limit` に余りがあれば
 *   `key_piece_extra` へ積み、余りが無ければ既存キーをルリグトラッシュへ送って差し替える。
 * 🆕**カード名を書かない形**（§5.3 `O-200`・`WXK02-004-E3` / `WXK03-014-E3`）＝ルリグデッキのキーから選ばせる。
 * 🆕**`payPrintedCost`**（`WXK03-014-E3`「**コストを支払って**キー1枚を場に出す」）＝
 *   選んだキーの印刷コスト（コイン＋エナ）を徴収し、**払えないキーは候補に出さない**（踏み倒しを作らない）。
 * 🔑**キー自身の【出】は盤面差分が積む**（`boardDiffTriggers` の `collectKeyPlacedSelfOnPlayTriggers`・2026-12-08 バグ報告 `dee89fb4`）。
 */
function execPlaceKeyFromLrigDeck(
  a: import('../types/effects').PlaceKeyFromLrigDeckAction, ctx: ExecCtx,
): ExecResult {
  const state = ownerState(a.owner, ctx);
  const want = a.cardName;
  const inDeck = (state.lrig_deck ?? []).filter(n => {
    const c = cardOf(ctx.cardMap, n);
    return !!c && c.Type === 'キー' && (want === undefined || c.CardName === want);
  });
  // 支払える札だけを候補にする（`payPrintedCost` のとき）。
  const affordable = (inst: string): boolean => {
    if (!a.payPrintedCost) return true;
    const c = cardOf(ctx.cardMap, inst);
    const { coins, colors } = printedKeyCost(c?.Cost);
    const need = Math.max(0, coins - (a.coinReduction ?? 0));
    if ((state.coins ?? 0) < need) return false;
    return colors.length === 0 || selectOptionalCostEnergy(colors, state, ctx.cardMap) !== null;
  };
  const cands = (a._instanceId ? inDeck.filter(n => n === a._instanceId) : inDeck).filter(affordable);
  if (cands.length === 0) {
    return done(addLog(ctx, want !== undefined
      ? `ルリグデッキに《${want}》がない`
      : a.payPrintedCost ? 'コストを支払えるキーがルリグデッキにない' : 'ルリグデッキにキーがない'));
  }
  // 名前指定が無く候補が複数あるなら選ばせる（原文「キー１枚を場に出す」＝どれを出すかは出す側が決める）。
  if (cands.length > 1 && !a._instanceId) {
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1,
      options: cands.map(n => ({
        id: n,
        label: cardOf(ctx.cardMap, n)?.CardName ?? n,
        action: { ...a, _instanceId: n } as unknown as EffectAction,
        available: true,
      })),
    } as PendingInteractionDef & { type: 'CHOOSE' });
  }
  const found = cands[0];
  const foundCard = cardOf(ctx.cardMap, found);
  // 印刷コストの徴収（コイン＋エナ）。候補は上の `affordable` で絞ってあるので払えるはず。
  let paidState = state;
  if (a.payPrintedCost) {
    const { coins, colors } = printedKeyCost(foundCard?.Cost);
    const needCoins = Math.max(0, coins - (a.coinReduction ?? 0));
    const payEnergy = colors.length > 0 ? (selectOptionalCostEnergy(colors, state, ctx.cardMap) ?? []) : [];
    paidState = {
      ...state,
      coins: Math.max(0, (state.coins ?? 0) - needCoins),
      coins_paid_this_turn: (state.coins_paid_this_turn ?? 0) + needCoins,
      energy: state.energy.filter(n => !payEnergy.includes(n)),
      trash: [...state.trash, ...payEnergy],
    };
  }
  // 枠の空き＝`key_place_limit`（既定1）。空きがあれば `key_piece_extra` へ積む。
  const limit = Math.max(1, paidState.key_place_limit ?? 1);
  const onField = (paidState.field.key_piece ? 1 : 0) + (paidState.field.key_piece_extra?.length ?? 0);
  const stack = paidState.field.key_piece !== null && paidState.field.key_piece !== undefined && onField < limit;
  const replaced = stack ? null : (paidState.field.key_piece ?? null);
  const newS: PlayerState = {
    ...paidState,
    lrig_deck: (paidState.lrig_deck ?? []).filter(n => n !== found),
    lrig_trash: replaced ? [...paidState.lrig_trash, replaced] : paidState.lrig_trash,
    field: stack
      ? { ...paidState.field, key_piece_extra: [...(paidState.field.key_piece_extra ?? []), found] }
      : { ...paidState.field, key_piece: found },
  };
  const label = foundCard?.CardName ?? found;
  return done(addLog(setOwnerState(a.owner, newS, ctx),
    `《${label}》を場に出す${replaced ? `（${cardOf(ctx.cardMap, replaced)?.CardName ?? replaced}をルリグトラッシュへ）` : ''}`));
}

// PLACE_LRIGS_UNDER_CENTER: ルリグトラッシュのすべてのルリグを、自分のセンタールリグの下（スタック最下部）に置く（WX05-001）。
function execPlaceLrigsUnderCenter(a: import('../types/effects').PlaceLrigsUnderCenterAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  const lrigs = (state.lrig_trash ?? []).filter(n => ctx.cardMap.get(n)?.Type === 'ルリグ');
  if (lrigs.length === 0) return done(addLog(ctx, 'ルリグトラッシュにルリグがない'));
  const newLrigTrash = state.lrig_trash.filter(n => !lrigs.includes(n));
  // 「下に置く」= センタールリグスタックの最下部（applyGrowEffect と同じ並び）
  const newLrig = [...lrigs, ...state.field.lrig];
  const newS: PlayerState = { ...state, lrig_trash: newLrigTrash, field: { ...state.field, lrig: newLrig } };
  return done(addLog(setOwnerState(a.owner, newS, ctx),
    `ルリグトラッシュのルリグ${lrigs.length}枚をセンタールリグの下に置く`));
}

/**
 * `TRANSFER_TO_DECK.position` → デッキ配列への挿入 index（先頭＝一番上）。
 *
 * 🔴**`toBottom` の2値に潰さない**（2026-08-31 続き755・`V-100`③ の実機で検出）＝
 *   `'second'` / `'third'` を実装していたのは `transferSpecificDeckCard`（`DECK_CARD` 由来）**だけ**で、
 *   場・手札・エナ・トラッシュ・ライフクロス由来を通す `insertToDeck` は「上か下か」しか見ていなかった。
 *   そのため `WDK09-011-E2`「デッキの**上から三番目**に置く」は**黙って一番上へ**置かれていた
 *   （枚数はどちらでも同じなので、順序を見る計器が無いと気づけない）。
 * ⚠**2箇所に同じ式を書かない**＝ここを唯一の実装にする。
 */
function deckInsertIndex(position: TransferToDeckAction['position'], deckLen: number): number {
  return position === 'bottom' ? deckLen
    : position === 'second' ? Math.min(1, deckLen)
    : position === 'third' ? Math.min(2, deckLen)
    : 0;
}

/** 同上の日本語ラベル（ログの表記ゆれを防ぐ）。 */
function deckInsertPosJa(position: TransferToDeckAction['position']): string {
  return position === 'bottom' ? '一番下'
    : position === 'second' ? '上から二番目'
    : position === 'third' ? '上から三番目'
    : '一番上';
}

function transferSpecificDeckCard(a: TransferToDeckAction, cardNum: string, ctx: ExecCtx): ExecResult {
  const owner = a.source.owner as Owner;
  const state = ownerState(owner, ctx);
  const index = state.deck.indexOf(cardNum);
  if (index < 0) return done(ctx);
  const deck = [...state.deck];
  deck.splice(index, 1);
  if (a.shuffle) {
    deck.push(cardNum);
    const newS = { ...state, deck: shuffle(deck) };
    // 🔴デッキ内での移動＝相手は見ていない（原文に「公開」は無い）＝名前を書かない（`V-286`）。
    return done({ ...addLog(setOwnerState(owner, newS, ctx), `${logCardLabel(ctx, cardNum)}をデッキに加えてシャッフル`), lastProcessedCards: [cardNum] });
  }
  // 位置解決は `deckInsertIndex` 1本（`insertToDeck` と共有）。
  deck.splice(deckInsertIndex(a.position, deck.length), 0, cardNum);
  const posJa = deckInsertPosJa(a.position);
  const newS = { ...state, deck };
  return done({ ...addLog(setOwnerState(owner, newS, ctx), `${logCardLabel(ctx, cardNum)}をデッキの${posJa}に置く`), lastProcessedCards: [cardNum] });
}

/**
 * 🆕2026-12-05（レガシースペル監査・WX11-039／WX19-040）＝「デッキに加えて**シャッフルする**」の記録を出口で1回だけ行う。
 *   🔴旧＝手札・エナ・トラッシュ・場・ライフの各経路が `insertToDeck` で**黙って混ぜるだけ**で、
 *   ログ（デッキをシャッフル）も `deck_shuffled_count`（ON_DECK_SHUFFLED の検出）も残らなかった
 *   （記録していたのは対象を選ぶ経路＝`resumeSelectTarget` の `batchShuffleTransfer` だけ）。
 *   ⚠経路ごとに足すと漏れるので、**完了した結果でデッキが増え、まだ記録していない側**にだけ `execShuffleDeck` を1回かける
 *   （二重に記録しない＝既に回数が増えた側は触らない）。「シャッフルしてデッキの一番下に置く」は全体を混ぜないので対象外。
 */
function execTransferToDeckRecordingShuffle(a: TransferToDeckAction, ctx: ExecCtx): ExecResult {
  const r = execTransferToDeck(a, ctx);
  if (!r.done || !a.shuffle || a.position === 'bottom' || a.destination === 'lrig_deck') return r;
  let cur: ExecCtx = { ...ctx, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
  for (const side of ['self', 'opponent'] as const) {
    const before = ownerState(side, ctx);
    const after = ownerState(side, cur);
    if (after.deck.length <= before.deck.length) continue;
    if ((after.deck_shuffled_count ?? 0) > (before.deck_shuffled_count ?? 0)) continue;
    const sh = execShuffleDeck({ type: 'SHUFFLE_DECK', owner: side }, cur);
    cur = { ...cur, ownerState: sh.ownerState, otherState: sh.otherState, logs: sh.logs };
  }
  return { ...r, ownerState: cur.ownerState, otherState: cur.otherState, logs: cur.logs };
}

function execTransferToDeck(a: TransferToDeckAction, ctx: ExecCtx): ExecResult {
  // 🆕§5.3 `O-60` 第45バッチ＝「デッキの一番上**か**一番下に置く」＝実行時に2択で潰す。
  // ⚠**先頭で潰す**（`deckInsertIndex` は解決済みの位置しか受けない＝未解決のまま流すと既定の「一番上」に化ける）。
  if (a.position === 'top_or_bottom') {
    const mk = (position: 'top' | 'bottom'): EffectAction => ({ ...a, position } as EffectAction);
    return needsInteraction(addLog(ctx, 'デッキの一番上か一番下かを選ぶ'), {
      type: 'CHOOSE', count: 1, options: [
        { id: 'deck_top', label: 'デッキの一番上に置く', action: mk('top'), available: true },
        { id: 'deck_bottom', label: 'デッキの一番下に置く', action: mk('bottom'), available: true },
      ],
    });
  }
  const src = a.source;
  const state = ownerState(src.owner, ctx);
  const toBottom = a.position === 'bottom';

  // SEARCH で選択済みの DECK_CARD を位置確定する経路。選択前の DECK_CARD を count だけ
  // 自動取得すると「探したカード」と無関係な札を動かすため、fixedCardNums がある場合だけ実行する。
  // 通常の SEARCH then は applyDirectAction、CHOOSE を挟む top/second 選択はこの経路を通る。
  if (src.type === 'DECK_CARD') {
    let cur = ctx;
    for (const cardNum of a.fixedCardNums ?? []) {
      const moved = transferSpecificDeckCard(a, cardNum, cur);
      cur = { ...cur, ownerState: moved.ownerState, otherState: moved.otherState, logs: moved.logs, lastProcessedCards: moved.lastProcessedCards };
    }
    return done(cur);
  }

  // LRIG_TRASH_CARD: ルリグトラッシュから（アーツ等を）ルリグデッキ/デッキへ戻す（WX05-001「白と黒のアーツをルリグデッキに戻す」）
  if (src.type === 'LRIG_TRASH_CARD') {
    // 🆕§5.3 `O-485`（2026-09-16）＝相手効果によるルリグトラッシュからの移動を止める（候補0）。
    if (oppZoneMoveBlocked('lrig_trash', src.owner, ctx, 'deck')) return done({ ...ctx, lastProcessedCards: [] });
    // ⚠候補式は `zoneTargetCandidates` の `LRIG_TRASH_CARD` 分岐と共有する（宣言側と揃える）。
    let cands = zoneTargetCandidates(src, src.owner === 'opponent' ? 'opponent' : 'self', ctx);
    // 🆕**§5.3 `O-220` 第5バッチ（2026-09-02）＝任意コストの前に宣言した対象だけへ絞る。**
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    if (src.upToCount && src.count !== 'ALL') {
      const count = resolveNum(src.count);
      const scope: TargetScope = src.owner === 'opponent' ? 'opp_lrig_trash' : 'self_lrig_trash';
      // 🔴**焼き込み済みなら選択UIを開かずに即適用する**（3点契約の③後半・実機 `V-130` と同型）。
      if (!a.fixedCardNums) {
        return selectOrInteract(cands, count, true, scope, a, undefined, ctx, false, { selectionConstraint: src.selectionConstraint });
      }
    }
    const cards = src.count === 'ALL' ? cands : cands.slice(0, resolveNum(src.count));
    if (cards.length === 0) return done(addLog(ctx, '対象のカードがルリグトラッシュにない'));
    const newLrigTrash = state.lrig_trash.filter(n => !cards.includes(n));
    const dest = a.destination ?? 'deck';
    const newS: PlayerState = dest === 'lrig_deck'
      ? { ...state, lrig_trash: newLrigTrash, lrig_deck: [...(state.lrig_deck ?? []), ...cards] }
      : { ...state, lrig_trash: newLrigTrash, deck: a.shuffle ? shuffle([...state.deck, ...cards]) : (toBottom ? [...state.deck, ...cards] : [...cards, ...state.deck]) };
    return done({ ...addLog(setOwnerState(src.owner, newS, ctx), `${cards.length}枚を${dest === 'lrig_deck' ? 'ルリグデッキ' : 'デッキ'}に戻す`), lastProcessedCards: cards });
  }

  function insertToDeck(s: PlayerState, cards: string[]): PlayerState {
    // 🆕§5.3 `O-405`（2026-09-16）＝「それらを**シャッフルして**デッキの一番下に置く」＝**置く札だけ**を無作為化して下へ積む
    //   （デッキ全体はシャッフルしない）。⚠live で `shuffle:true` ＋ `position:'bottom'` は導入時 0件＝既存の意味は変えない。
    if (a.shuffle && a.position === 'bottom') return { ...s, deck: [...s.deck, ...shuffle([...cards])] };
    if (a.shuffle) return { ...s, deck: shuffle([...s.deck, ...cards]) };
    // 🔴**`toBottom` で分岐しない**（`V-100`③）＝`'second'`/`'third'` がここだけ実装されておらず、
    //   「デッキの上から三番目に置く」が黙って一番上へ落ちていた。index 0＝一番上／deck.length＝一番下
    //   なので、この式は従来の top/bottom と完全に同値のまま second/third を足せる。
    const deck = [...s.deck];
    deck.splice(deckInsertIndex(a.position, deck.length), 0, ...cards);
    return { ...s, deck };
  }

  // LIFE_CLOTH_CARD: ライフクロスをデッキへ（「対戦相手のライフクロス１枚をデッキの一番下に置く」SPDi47-03）。
  // ライフクロスは裏向き＝選択の余地がないため一番上（配列末尾＝crashOneLife と同じ向き）から N 枚を移す。
  // ⚠lastProcessedCards は上書きしない（「この方法で手札をN枚捨てた場合」等の直前記録を後続 CONDITIONAL が
  //   参照する連鎖の途中に置かれるため＝SPDi47-03 の2段閾値）。
  if (src.type === 'LIFE_CLOTH_CARD') {
    // 🆕§5.3 `O-408`（2026-09-16）＝トラッシュ側と同じ規約（宣言だけだった `'life'` の消費地点）。
    if (oppZoneMoveBlocked('life', src.owner, ctx, 'deck')) {
      return done(addLog(ctx, 'ライフクロス保護により効果なし'));
    }
    const n = src.count === 'ALL' ? state.life_cloth.length : resolveNum(src.count);
    const life = [...state.life_cloth];
    const moved: string[] = [];
    for (let i = 0; i < n && life.length > 0; i++) moved.push(life.pop()!);
    if (moved.length === 0) return done(addLog(ctx, 'ライフクロスがない'));
    // 🆕§5.3 `O-145`＝「デッキに加えてシャッフルして**もよい**」（`WXDi-P12-034-E2`）。
    // 🔴旧実装は `a.optional` を一切見ず**強制**だった。
    // ⚠**ライフクロスは裏向きで選択の余地が無い**（原文も「一番上」と位置で指す）＝対象選択ではなく
    //   **実行/しないの二択**にする。しない側は `INTERNAL_SKIP_OPTIONAL_ACTION` で
    //   `lastProcessedCards` を空にし、後続の「そうした場合」を止める。
    if (a.optional) {
      const doMove = { ...a, optional: false, _optionalTaken: true } as TransferToDeckAction;
      const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as StubAction;
      return needsInteraction(addLog(ctx, `ライフクロス${moved.length}枚をデッキに加えますか？`), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'move', label: `デッキに加える${a.shuffle ? '（シャッフル）' : ''}`, action: doMove as EffectAction, available: true },
          { id: 'skip', label: '加えない', action: skip as EffectAction, available: true },
        ],
      });
    }
    const newS = bumpLifeMovedByOppEffect(src.owner, insertToDeck({ ...state, life_cloth: life }, moved), moved.length);
    const movedLog = addLog(setOwnerState(src.owner, newS, ctx),
      `${src.owner === 'opponent' ? '対戦相手の' : ''}ライフクロス${moved.length}枚をデッキ${toBottom ? '下' : '上'}に置く`);
    // ⚠**既定では `lastProcessedCards` を上書きしない**＝この分岐は「この方法で手札をN枚捨てた場合」等の
    //   直前記録を後続 CONDITIONAL が参照する連鎖の途中に置かれる（`SPDi47-03` の2段閾値）。
    //   任意版（`_optionalTaken`）だけは「実行した」を後続の did-it ゲートへ伝えるために記録する。
    return done(a._optionalTaken ? { ...movedLog, lastProcessedCards: moved } : movedLog);
  }

  if (src.type === 'TRASH_CARD') {
    const rawCandsTTD = movableTrashCandidates(src.owner, state, src.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'deck');
    // 🆕**§5.3 `O-409`（2026-09-16）＝宣言済みの対象だけに絞る**（`SELECT_TARGET_ONLY` →
    //   `STORE_LAST_PROCESSED_TARGETS` で固定した集合。`fixedCardNums` はそれを対話前に焼き込んだ形）。
    //   🔴この分岐には `targetsStored` の絞り込みが**1つも無かった**＝宣言しても全トラッシュから選び直せた。
    const storedLimitTTD = a.fixedCardNums ?? (a.targetsStored ? (ctx.storedTargetCards ?? []) : undefined);
    const cands = storedLimitTTD ? rawCandsTTD.filter(n => storedLimitTTD.includes(n)) : rawCandsTTD;
    // 🆕**`orderChosenBy:'opponent'`＝「置く順番は対戦相手が選ぶ」**（`WDK09-013-E2`）＝
    //   宣言済みの集合を**1枚ずつ相手に選ばせて**順に置く（`SIGNI` の `count:'ALL'` 分岐と同じ契約）。
    //   デッキの一番下へ順に積むので**選ばれた順＝最終的な並び**になる。
    //   ⚠残り1枚なら順番の余地が無いので従来どおり自動で置く（無意味なモーダルを出さない）。
    if (a.orderChosenBy === 'opponent' && storedLimitTTD && cands.length >= 2) {
      const scopeOrderTTD: TargetScope = src.owner === 'opponent' ? 'opp_trash' : 'self_trash';
      const oneAtATimeTTD = { ...a, targetsStored: false, fixedCardNums: [...cands] } as TransferToDeckAction;
      return selectOrInteract(cands, 1, false, scopeOrderTTD, oneAtATimeTTD, oneAtATimeTTD as EffectAction, ctx, true);
    }
    // 「好きな枚数」は0〜全件の選択。optional×ALL の全件実行／全件スキップとは別形。
    if (src.count === 'ALL' && src.upToCount) {
      if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
      const scope: TargetScope = src.owner === 'opponent' ? 'opp_trash' : 'self_trash';
      return selectOrInteract(cands, cands.length, true, scope, a, undefined, ctx, false,
        { selectionConstraint: src.selectionConstraint });
    }
    // 「トラッシュからすべてのカードをデッキに加えてもよい」は、枚数選択ではなく
    // 全件実行／全件スキップの二択。execReveal の optional×ALL と同じ形に揃える。
    if (src.count === 'ALL' && a.optional) {
      const transferAll = { ...a, optional: false } as TransferToDeckAction;
      const skip = { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as import('../types/effects').StubAction;
      return needsInteraction(addLog(ctx, 'トラッシュのすべてのカードをデッキに戻しますか？'), {
        type: 'CHOOSE', count: 1,
        options: [
          { id: 'transfer', label: 'デッキに戻す', action: transferAll, available: true },
          { id: 'skip', label: '戻さない', action: skip, available: true },
        ],
      });
    }
    // optional:「トラッシュから…をデッキに戻してもよい」（WX17-028-E1）。選択 or スキップにし、
    // スキップ（0体選択）時は resumeSelectTarget が続く「そうした場合」(CONDITIONAL IS_MY_TURN) を stripDidItConditional で無効化する。
    // ⚠従来は無条件で slice(0,N) を強制していた（続き137・タスク12(viii)）。
    // `src.upToCount`（「N枚**まで**」）も同じ扱い＝上限 N の任意枚数選択（続き377b）。従来は `a.optional` しか
    //   見ておらず、`upToCount` は**素通りして slice(0,N) の強制 N 枚**になっていた（`WXK09-067-E1`「４枚まで」等）。
    if ((a.optional || src.upToCount) && src.count !== 'ALL') {
      const count = resolveNum(src.count);
      const scope: TargetScope = src.owner === 'opponent' ? 'opp_trash' : 'self_trash';
      return selectOrInteract(cands, count, true, scope, a, undefined, ctx, false, { selectionConstraint: src.selectionConstraint });
    }
    // selectionConstraint（「それぞれレベル/名前の異なる」等）は自動 slice で不正 set を作れないため必ず選択させる
    // （5c検証是正・Claude 2026-07-23＝この必須経路が constraint 素通りだった）。
    if (src.selectionConstraint && src.count !== 'ALL') {
      const count = resolveNum(src.count);
      const scope: TargetScope = src.owner === 'opponent' ? 'opp_trash' : 'self_trash';
      return selectOrInteract(cands, count, false, scope, a, undefined, ctx, false, { selectionConstraint: src.selectionConstraint });
    }
    // 🆕**§5.3 `O-274`（2026-09-08）＝候補が枚数より多いときは必ず選ばせる。**
    // 🔴旧実装はここで `cands.slice(0, N)` ＝**トラッシュの並び順で先頭 N 枚を無言で確定**していた。
    //   原文が「トラッシュから…N枚を**対象とし**」「…N枚を**好きな順番で**デッキの一番下に置く」と
    //   書いていても選択UIが出ず、①**どの N 枚を戻すか** ②**積む順番** の両方が奪われていた
    //   （実測 live 28効果がこの経路。`WXK09-091-E1` のように「どの2枚を戻したか」を後続が読む効果もある）。
    // 🔑`resumeSelectTarget` は `selected` の順に per-card 適用する＝**選んだ順＝積まれる順**なので、
    //   「好きな順番で」は選択UIだけで表現できる（`orderChosenBy` を増やす必要は無かった）。
    // ⚠**候補が N 枚以下なら選ぶ余地が無い**ので従来どおり自動で確定する（無意味なモーダルを出さない）。
    if (src.count !== 'ALL') {
      const fixedCount = resolveNum(src.count);
      if (cands.length > fixedCount) {
        const scope: TargetScope = src.owner === 'opponent' ? 'opp_trash' : 'self_trash';
        return selectOrInteract(cands, fixedCount, false, scope, a, undefined, ctx, false);
      }
    }
    const cards = src.count === 'ALL' ? cands : cands.slice(0, resolveNum(src.count));
    const newS = insertToDeck({ ...state, trash: state.trash.filter(n => !cards.includes(n)) }, cards);
    return done({ ...addLog(setOwnerState(src.owner, newS, ctx), `${cards.length}枚をデッキに戻す`), lastProcessedCards: cards });
  }

  if (src.type === 'HAND_CARD') {
    const cands = oppZoneMoveBlocked('hand', src.owner, ctx, 'deck')
      ? [] : handCandidates(state, src.filter, ctx.cardMap, ctx.treatAsClassAllZones);
    const count = src.count === 'ALL' ? cands.length : resolveNum(src.count);
    const scope: TargetScope = src.owner === 'self' ? 'self_hand' : 'opp_hand';

    function applyHandToDeck(selected: string[], c: ExecCtx): ExecCtx {
      const cur = c;
      const s = ownerState(src.owner, cur);
      const remaining = [...s.hand];
      const toMove: string[] = [];
      for (const n of selected) {
        const i = remaining.indexOf(n);
        if (i >= 0) { remaining.splice(i, 1); toMove.push(n); }
      }
      const newS = insertToDeck({ ...s, hand: remaining }, toMove);
      return addLog(setOwnerState(src.owner, newS, cur),
        `手札${toMove.length}枚をデッキ${toBottom ? '下' : '上'}に置く`);
    }

    if (src.count === 'ALL') return done({ ...applyHandToDeck(cands, ctx), lastProcessedCards: cands });
    const oppResponds = !!a.opponentSelects && src.owner === 'opponent';
    return selectOrInteract(cands, count, a.source.upToCount ?? false, scope, a, undefined, ctx, oppResponds);
  }

  // ENERGY_CARD: エナゾーンからデッキへ戻す（§6.4 O-35・続き529）。
  // 🔴従来この分岐だけが無く、`HAND_CARD`／`SIGNI`／`TRASH_CARD` は在るのにエナだけ**無言 no-op**だった
  //   （`WXK05-005-E1`「あなたの手札とエナゾーンとシグニゾーンにあるすべてのカードをデッキに加える」）。
  // ⚠`HAND_OR_ENERGY_CARD`（＝手札とエナを跨いだ単一プールから合計N枚）とは別物＝**エナ単独**のゾーン指定。
  if (src.type === 'ENERGY_CARD') {
    // thisCardOnly: 効果元カード自身のみ（「このシグニをエナゾーンからデッキの一番下に置く」＝§5.3 `O-55`）。
    // ⚠`matchesFilter` は `thisCardOnly` を**黙って無視する**ので、剥がさないと**エナ全部が候補**になる
    //   （`execAddToField`／`execAddToLife`／`execTransferToHand` の ENERGY_CARD 分岐と同規約）。
    let candsEN = oppZoneMoveBlocked('energy', src.owner, ctx, 'deck')
      ? [] : state.energy.filter(n => matchesFilter(cardOf(ctx.cardMap, n), src.filter));
    if (src.filter?.thisCardOnly) {
      candsEN = (ctx.sourceCardNum && state.energy.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
      if (candsEN.length === 0) return done({ ...ctx, lastProcessedCards: [] });
      // 選ぶ余地が無いので選択UIを出さず即適用する。
      const newSelfEN = insertToDeck({ ...state, energy: state.energy.filter(n => n !== candsEN[0]) }, candsEN);
      return done({
        ...addLog(setOwnerState(src.owner, newSelfEN, ctx),
          `${cardOf(ctx.cardMap, candsEN[0])?.CardName ?? candsEN[0]}をエナゾーンからデッキ${toBottom ? 'の一番下' : 'の一番上'}に置く`),
        lastProcessedCards: candsEN,
      });
    }
    const scopeEN: TargetScope = src.owner === 'self' ? 'self_energy' : 'opp_energy';
    if (src.count === 'ALL') {
      const newS = insertToDeck({ ...state, energy: state.energy.filter(n => !candsEN.includes(n)) }, candsEN);
      return done({
        ...addLog(setOwnerState(src.owner, newS, ctx), `エナゾーン${candsEN.length}枚をデッキ${toBottom ? '下' : '上'}に置く`),
        lastProcessedCards: candsEN,
      });
    }
    return selectOrInteract(candsEN, resolveNum(src.count), src.upToCount ?? false, scopeEN, a, undefined, ctx);
  }

  // HAND_OR_ENERGY_CARD: 手札とエナゾーンを跨いだ**単一プール**から合計N枚をデッキへ（タスク12(lxi) 第11波）。
  // 原文「対象としたエナゾーンのカードと手札を合計２枚デッキの一番上に置く」（`WXK06-067-E1`）＝
  // 内訳（手札2／手札1+エナ1／エナ2）は選ぶ側が自由に決める＝2つの単一ゾーン枝には割れない。
  // ⚠1枚ずつの適用は resumeSelectTarget の TRANSFER_TO_DECK が hand/energy 双方を見て弁別するので追加不要。
  //   instanceId はデッキ配布時に1プレイヤー内で一意（assignInstanceIds）なので取り違えない。
  if (src.type === 'HAND_OR_ENERGY_CARD') {
    const handCandsHE = handCandidates(state, src.filter, ctx.cardMap, ctx.treatAsClassAllZones);
    const enCandsHE = state.energy.filter(n => matchesFilter(cardOf(ctx.cardMap, n), src.filter));
    const candsHE = [...handCandsHE, ...enCandsHE];
    const scopeHE: TargetScope = src.owner === 'self' ? 'self_hand_energy' : 'opp_hand_energy';
    const applyHandOrEnergyToDeck = (selected: string[], c: ExecCtx): ExecCtx => {
      const s = ownerState(src.owner, c);
      const moved = selected.filter(n => s.hand.includes(n) || s.energy.includes(n));
      if (moved.length === 0) return c;
      const newS = insertToDeck({
        ...s,
        hand: s.hand.filter(n => !moved.includes(n)),
        energy: s.energy.filter(n => !moved.includes(n)),
      }, moved);
      return addLog(setOwnerState(src.owner, newS, c),
        `手札／エナゾーンから合計${moved.length}枚をデッキ${toBottom ? '下' : '上'}に置く`);
    };
    if (src.count === 'ALL') return done({ ...applyHandOrEnergyToDeck(candsHE, ctx), lastProcessedCards: candsHE });
    const countHE = resolveNum(src.count);
    // 候補が必要枚数に満たないときは「置けない」＝回避が成立しない。呼び出し側（OPPONENT_PAY_OPTIONAL）が
    // available:false で枝を出さないので通常ここへは来ないが、直接実行された場合の安全弁として no-op で返す。
    if (candsHE.length < countHE) return done(addLog(ctx, '手札とエナゾーンの合計が足りない'));
    const oppRespondsHE = !!a.opponentSelects && src.owner === 'opponent';
    return selectOrInteract(candsHE, countHE, src.upToCount ?? false, scopeHE, a, undefined, ctx, oppRespondsHE);
  }

  if (src.type === 'SIGNI') {
    // frontOfGateZone: THE DOOR【ゲート】がある自分のシグニゾーンの正面にある対戦相手のシグニに限定
    let gateFrontRestrict: string[] | null = null;
    let selfFrontRestrict: string[] | null = null;
    // levelLteDiscardSigni:「この方法で捨てたシグニのレベル以下」をキャスター側の値で解決（WXK10-044）
    let srcFilter = resolveDiscardLevelFilter(src.filter, ctx.ownerState);
    // 任意コスト「他のシグニをデッキの一番下に置く」。fieldCandidates 自体は効果元を知らないため、
    // フィルターから制御フラグを外し、通常の場候補を作った後で sourceCardNum を除く。
    const deckExcludeSelf = srcFilter?.excludeSelf === true;
    const deckThisCardOnly = srcFilter?.thisCardOnly === true;
    if (deckExcludeSelf && srcFilter) {
      const { excludeSelf: _e, ...rest } = srcFilter;
      srcFilter = rest;
    }
    if (deckThisCardOnly && srcFilter) {
      const { thisCardOnly: _t, ...rest } = srcFilter;
      srcFilter = rest;
    }
    // frontOfSelf: 効果元シグニの正面（相手ゾーン 2-zi）だけをデッキへ移す。
    // filter を宣言しただけでは fieldCandidates が盤面幾何を評価しないため、ここで候補を固定する（WXEX1-65）。
    // ⚠正面の解決は execBanish/execDown と同じ共通ヘルパーに揃える（発生源がスタックのトップでない＝
    //   下敷きのときは正面を解決しない＝場に出ているシグニだけが発生源になりうる、という既存規約）。
    if (srcFilter?.frontOfSelf) {
      const { frontOfSelf: _f, ...rest } = srcFilter;
      srcFilter = rest;
      const front = src.owner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : null;
      selfFrontRestrict = front ? [front] : [];
    }
    if (srcFilter?.frontOfGateZone) {
      const { frontOfGateZone: _g, ...rest } = srcFilter;
      srcFilter = rest;
      if (src.owner === 'opponent') {
        const gateZones = ctx.ownerState.own_gate_zones ?? [];
        gateFrontRestrict = gateZones
          .map(zi => ctx.otherState.field.signi[2 - zi]?.at(-1))
          .filter((n): n is string => !!n);
      } else {
        gateFrontRestrict = [];
      }
    }
    // 🆕**`owner:'any'`（修飾語なし「シグニ１体を対象とし」）は両フィールドから候補を集める**
    //   （2026-09-09・第238バッチ・`WXDi-P03-009-E1`）。
    // 🔴`ownerState('any')` は**相手側へ潰れる**ので、素の `fieldCandidates(state, …)` のままだと
    //   **自分のシグニを対象に宣言しても候補に無く、支払いのあとで黙って空振り**する（無言の過少実行）。
    //   同じ非対称は `SELECT_TARGET_ONLY`（`execStubPart1.ts:275`＝§6.4 `O-34(a)`）・`BANISH`・`BOUNCE` で
    //   既に埋めてあり、`TRANSFER_TO_DECK` だけが取り残されていた。
    // 🆕2026-12-13（§5.8 キーフォーマットのレベル4・`WXK11-038-E1`）＝**動的なフィルタを解く**（`execTrash`／`execBanish` と同じ）。
    //   🔴旧＝この経路だけ `resolveDynamicFilter` を通さず、`colorMatchesUnderCards`（このシグニの下のカードと共通する色）などの
    //   動的なキーが `matchesFilter` に素通り（未知キー＝成立）して、**条件を問わずどの相手シグニでもデッキへ戻せた**。
    srcFilter = resolveDynamicFilter(srcFilter, ctx.ownerState, ctx.cardMap, ctx.otherState, ctx.lastProcessedCards,
      ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
    const anyTTD = src.owner === 'any' ? fieldCandidatesByOwner('any', srcFilter, ctx) : null;
    let cands = anyTTD ? anyTTD.cands : fieldCandidates(state, srcFilter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(state, ctx));
    cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
    if (deckExcludeSelf && ctx.sourceCardNum) cands = cands.filter(n => n !== ctx.sourceCardNum);
    if (deckThisCardOnly) cands = ctx.sourceCardNum ? cands.filter(n => n === ctx.sourceCardNum) : [];
    if (gateFrontRestrict !== null) cands = cands.filter(n => gateFrontRestrict!.includes(n));
    if (selfFrontRestrict !== null) cands = cands.filter(n => selfFrontRestrict!.includes(n));
    // 任意コスト前に固定した対象だけをデッキへ（タスク12(liii)＝「それのレベル１につき…そうした場合、
    // それをデッキの一番下に置く」。コストのレベル倍率と本体が同じ1体を指す必要がある）
    if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    // 🆕**§5.3 索引G `O-318`（2026-09-11）＝「そのシグニ」＝トリガー元だけを対象にする**（`PR-305-E1`）。
    //   🔑`ON_SIGNI_BATTLE` の `triggeringCardNum` には**バトル相手**が入る（`BattleScreen.tsx:11088`）。
    //   🔴**fail-closed**＝読めなければ候補0。ここを「絞らない」に倒すと**バトルしていない相手シグニまで
    //   デッキへ送れる**＝旧 live（`owner:'self'` の自傷）を直すつもりで**もっと強い過剰実行**を作ってしまう。
    if (a.targetsTriggerSource) {
      const autoTTD = ctx.triggeringCardNum ?? ctx.sourceCardNum;
      cands = autoTTD ? cands.filter(n => n === autoTTD) : [];
    }
    if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
    const count = src.count === 'ALL' ? cands.length : resolveNum(src.count);
    const scope: TargetScope = anyTTD ? anyTTD.scope : src.owner === 'self' ? 'self_field' : 'opp_field';

    function applyToBottom(selected: string[], c: ExecCtx): ExecCtx {
      const preTTD = decideLeaveSubstitutesFirst(selected, (n, cc) => (src.owner === 'any' ? sideOfFieldCard(n, cc) : src.owner), c);
      let cur = preTTD.ctx;
      for (const num of selected) {
        // ⚠`owner:'any'` は**選んだ1枚がどちらの場にあるか**で所属を決める（`execBanish` と同規約）＝
        //   潰した側（相手）で固定すると、自分のシグニを選んだときに**除去も戻し先も相手側**になる。
        const side: Owner = src.owner === 'any' ? sideOfFieldCard(num, cur) : src.owner;
        if (preTTD.replaced.has(num)) continue;
        if (!isOnFieldTop(num, side, cur)) continue;  // (cxxvi)
        const s = ownerState(side, cur);
        const removed = removeFromField(num, s);
        const newS = insertToDeck(removed, [num]);
        // シャッフルの記録は `execTransferToDeckRecordingShuffle`（出口）で1回だけ行う（2026-12-05）＝ここではログの「上へ」を出さないだけ。
        const shuffles = !!a.shuffle && a.position !== 'bottom';
        cur = addLog(setOwnerState(side, newS, cur),
          `${cur.cardMap.get(num)?.CardName ?? num}をデッキ${shuffles ? '' : toBottom ? '下' : '上'}へ`);
      }
      return cur;
    }

    // 🔴**`optional`（「〜してもよい」）のときは thisCardOnly でも即実行しない**（§5.3 `O-77`・2026-08-29）。
    //   旧実装はここで無条件に `return done(...)` しており、「**このシグニを**場からデッキの一番下に
    //   置いて**もよい**」が**強制**になっていた（先例 `WX24-P2-075-E1` も同じ壊れ方をしていた）。
    //   ⚠**`INTERNAL_SKIP_OPTIONAL_ACTION` を使う CHOOSE 形にはしない**＝あちらは `lastProcessedCards` を
    //     空にするだけで、後続の「そうした場合」（`CONDITIONAL{IS_MY_TURN}`）を落とさない＝
    //     スキップしたのに帰結だけ走る。`selectOrInteract` 経由なら `resumeSelectTarget` が
    //     `stripDidItConditional` を呼ぶ（`:9231`）ので、0体選択で帰結ごと止まる。
    if (deckThisCardOnly && !a.optional) return done({ ...applyToBottom(cands, ctx), lastProcessedCards: cands });
    if (deckThisCardOnly) return selectOrInteract(cands, 1, true, scope, a, undefined, ctx);
    // 🆕**焼き込み済みの対象は選択UIを開かずに即適用する**（§5.3 `O-96` 第7バッチ・実機 `V-130` と同型）＝
    //   支払いより前に確定した対象なので、支払い後に選び直させない
    //   （`execTransferToHand` の同型分岐＝`O-71` と同じ規約）。
    if (a.fixedCardNums?.length) {
      if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
      // 🔴**離場置換の問いかけは飛ばさない**（`count:'ALL'` 経路と同じ規約・§6.4 続き430）＝
      //   選択UIを省いても「エナゾーンに置かれる代わりに〜」の可否は被害側に問う必要がある。
      { const ask = leaveSubstituteAskQueue('TRANSFER_TO_DECK', cands, ctx);
        if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
      // 🆕`O-555`(u)＝「置く順番は対戦相手が決める」＝固定した集合を**1体ずつ相手に選ばせて**順に置く
      //   （`continuation` に同じ action＝残りが1体になるまで繰り返す）。
      if (a.orderChosenBy === 'opponent' && cands.length >= 2) {
        return selectOrInteract(cands, 1, false, scope, a, a as EffectAction, ctx, true);
      }
      // 「この方法でデッキに置いたカード１枚につき」＝順番を問うた回も**集合全体**のうち場を離れた分を後続へ渡す。
      const afterTTD = applyToBottom(cands, ctx);
      const movedTTD = a.orderChosenBy === 'opponent'
        ? a.fixedCardNums.filter(n => !isOnFieldTop(n, src.owner === 'any' ? sideOfFieldCard(n, ctx) : src.owner, afterTTD))
        : cands;
      return done({ ...afterTTD, lastProcessedCards: movedTTD });
    }

    // 🆕§5.3 `O-543`（`WX26-P1-005-E1`）＝「**レベルの合計が６以下になるように**対戦相手のシグニを好きな数対象とし、
    //   それらをデッキの一番下に置く」＝レベル合計制限つきの複数選択（`execBanish` の同名分岐と同じ形）。
    //   🔴無いと `count:'ALL'` の分岐が**相手の全シグニ**を置いていた（parser は1体だけにしていた＝過少）。
    //   🆕`O-555`(u)＝「置く順番は対戦相手が決める」は**選ぶ（使用者）→ 順番（相手）**の2段に割る＝
    //   選んだ集合を `STORE_LAST_PROCESSED_TARGETS` で固定し、`targetsStored` で再入して上の分岐が1体ずつ問う。
    if (src.totalLevelMax !== undefined) {
      if (cands.length === 0) return done({ ...ctx, lastProcessedCards: [] });
      const candidateLevels: Record<string, number> = {};
      for (const n of cands) candidateLevels[n] = parseInt(cardOf(ctx.cardMap, n)?.Level ?? '0', 10) || 0;
      const maxPick = typeof src.count === 'number' ? src.count : cands.length;
      if (a.orderChosenBy === 'opponent') {
        const ordered = { ...a, source: { ...src, totalLevelMax: undefined }, targetsStored: true } as TransferToDeckAction;
        return selectOrInteract(cands, maxPick, true, scope, { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction,
          { type: 'SEQUENCE', steps: [{ type: 'STUB', id: 'STORE_LAST_PROCESSED_TARGETS' } as StubAction, ordered] } as SequenceAction,
          ctx, false, { totalLevelMax: src.totalLevelMax, candidateLevels });
      }
      return selectOrInteract(cands, maxPick, true, scope, a, undefined, ctx, false, {
        totalLevelMax: src.totalLevelMax,
        candidateLevels,
      });
    }

    if (src.count === 'ALL') {
      // §6.4 離場置換の対話化（続き430）＝適用前に被害側へまとめて問い、決定を刻んでから**同じ action を再入**する
      //   （count:'ALL' 経路は候補が盤面から再導出されるので、適用前に戻っても選び直しにはならない）。
      { const ask = leaveSubstituteAskQueue('TRANSFER_TO_DECK', cands, ctx);
        if (ask.queue.length > 0) return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, a as EffectAction, { isBanish: ask.isBanish }), ctx); }
      // 🆕`orderChosenBy:'opponent'`＝「置く順番は対戦相手が決める」（`WXDi-P09-002-E1`）＝
      //   **1体ずつ相手に選ばせて**順に置く。`continuation` に同じ action を積むので、
      //   候補が尽きる（または1体になる）まで自動で繰り返す。
      //   ⚠一括処理のままだと engine の内部順（ゾーン順）で積まれる＝「順番を決める」が消える。
      if (a.orderChosenBy === 'opponent' && cands.length >= 2) {
        // 🆕`O-555`(u)＝宣言済みの集合（`targetsStored`）は焼き込んでから回す＝対話を跨いでも集合が変わらない。
        const oneAtATime = a.targetsStored ? { ...a, targetsStored: false, fixedCardNums: [...cands] } as TransferToDeckAction : a;
        return selectOrInteract(cands, 1, false, scope, oneAtATime, oneAtATime as EffectAction, ctx, true);
      }
      return done({ ...applyToBottom(cands, ctx), lastProcessedCards: cands });
    }
    const oppResponds = !!a.opponentSelects && src.owner === 'opponent';
    // 🔴2026-12-24（`WX24-P2-022-E1`「場からデッキの一番下に置いて**もよい**」）＝断れる・「N体まで」なら少なく選べる（旧＝必ず置かせていた）。
    return selectOrInteract(cands, count, a.optional === true || src.upToCount === true, scope, a, undefined, ctx, oppResponds);
  }

  return done(ctx);
}

function protectionKeyword(a: GrantProtectionAction): string {
  if (a.bySourceType || a.bySourceLevel !== undefined) {
    return `PROTECTION_BY_SOURCE:${JSON.stringify({
      from: a.from ?? [],
      sourceOwner: a.sourceOwner,
      bySourceType: a.bySourceType,
      bySourceLevel: a.bySourceLevel,
    })}`;
  }
  // AUTO/ACTIVATED の期間付与でも、解決中ソースカードの属性制約を失わない。
  // CONTINUOUS は collectEffectImmuneSigni が action を直接読むが、こちらは keyword store が消費地点。
  // 🆕`duringOppTurn` もここへ載せる（素の `PROTECTION:` 形は条件を持てない）。
  if (a.sourceFilter || a.sourceCostMin !== undefined || a.sourceEffectType || a.sourceEffectTypeNot || a.duringOppTurn) {
    return `PROTECTION_FILTERED:${JSON.stringify({
      from: a.from ?? [],
      sourceOwner: a.sourceOwner,
      sourceFilter: a.sourceFilter,
      sourceCostMin: a.sourceCostMin,
      sourceEffectType: a.sourceEffectType,
      ...(a.sourceEffectTypeNot ? { sourceEffectTypeNot: a.sourceEffectTypeNot } : {}),
      ...(a.duringOppTurn ? { duringOppTurn: true } : {}),
    })}`;
  }
  return `PROTECTION:${(a.from ?? []).join(',')}:${a.sourceOwner ?? ''}`;
}

/**
 * 場のシグニ／センタールリグ `nums` へ効果耐性を積む（`execGrantProtection` と選択後の適用で共用）。
 * 🔴2026-12-24（§5.8 `WXDi-CP01-038-E1`）＝「対戦相手のターンの間」だけのバニッシュ耐性は、その【常】を**得る**形で積む。
 *   旧＝`PROTECTION_FILTERED:` のキーワードに積んでいたが、バニッシュの保護を集める側（効果・バトルとも）はそれを読まない＝
 *   `WXDi-P03-018-E1`・`WDK12-007-E1`① は**一度も効いていなかった**。発生源の種類・レベルの限定（`bySourceType`／`bySourceLevel`）も一緒に運ぶ。
 */
function withProtectionGrant(state: PlayerState, nums: string[], a: GrantProtectionAction, ctx: ExecCtx): PlayerState {
  const untilOppTurn = a.duration === 'UNTIL_OPP_TURN_END';
  if (a.duringOppTurn && a.from?.includes('BANISH')) {
    return withGrantedEffect(state, nums, {
      effectId: `${ctx.sourceEffectId ?? ctx.sourceCardNum ?? ''}-GAINED-PROTECTION`, effectType: 'CONTINUOUS',
      activeCondition: { type: 'TURN_OWNER', owner: 'opponent' },
      action: {
        type: 'GRANT_PROTECTION', target: { type: 'SIGNI', owner: 'self', count: 1, filter: { thisCardOnly: true } },
        from: a.from, sourceOwner: a.sourceOwner, bySourceType: a.bySourceType, bySourceLevel: a.bySourceLevel, duration: 'PERMANENT',
      },
      duration: 'PERMANENT', mandatory: true, parseStatus: 'MANUAL',
    }, untilOppTurn ? 'granted_effects_until_opp_turn' : 'granted_effects');
  }
  const key = untilOppTurn ? 'keyword_grants_until_opp_turn' : 'keyword_grants';
  const keyword = protectionKeyword(a);
  const grants = { ...(state[key] ?? {}) };
  for (const n of nums) grants[n] = [...new Set([...(grants[n] ?? []), keyword])];
  return { ...state, [key]: grants };
}

function execGrantProtection(a: GrantProtectionAction, ctx: ExecCtx): ExecResult {
  // 効果耐性はキーワード付与として扱う
  const keyword = protectionKeyword(a);
  // AUTO/ACTIVATED の subjectFilter は、そのターン中に場へ出た後続シグニにも効く場レベル付与へ載せる。
  // CONTINUOUS 宣言は executeAction を通らず effectEngine が直接読むため、ここへ来るのは期間付与だけ。
  // excludeSelf は FieldGrant が発生源identityを保持しないため、能力を得た発生源シグニ自身の
  // granted_effects へ CONTINUOUS 宣言を積む。これなら後から場に出た一致シグニも毎回評価しつつ、
  // collector が sourceNum を使って「他の」を厳密に除外できる。
  if (!a.target && a.subjectFilter?.excludeSelf && (a.subjectOwner ?? 'self') === 'self'
      && ctx.sourceCardNum && fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === ctx.sourceCardNum)) {
    const grantedEffect: CardEffect = {
      effectId: `${ctx.sourceCardNum}-GRANTED-PROTECTION`,
      effectType: 'CONTINUOUS', action: a, duration: 'PERMANENT', mandatory: true, parseStatus: 'AUTO',
    };
    return execGrantEffect({
      type: 'GRANT_EFFECT',
      target: { type: 'SIGNI', owner: 'self', count: 1, filter: { thisCardOnly: true } },
      effect: grantedEffect,
      duration: a.duration,
    } as GrantEffectAction, ctx);
  }
  if (!a.target && a.subjectFilter && !a.subjectFilter.excludeSelf) {
    const target: EffectTarget = {
      type: 'SIGNI', owner: a.subjectOwner ?? 'self', count: 'ALL', filter: a.subjectFilter,
    };
    const applied = applyActiveFieldGrant(target, { kind: 'keyword', keyword, filter: a.subjectFilter }, ctx);
    if (applied.applied) {
      return done(addLog(applied.ctx, `対象集合に効果耐性（${a.from?.join('/')}）を付与`));
    }
  }
  // 発生源が場にいない等、動的宣言を保持できない異常系だけは解決時点の集合へ fail-safe 付与する。
  const tgt: EffectTarget | undefined = a.target ?? (a.subjectFilter ? {
    type: 'SIGNI', owner: a.subjectOwner ?? 'self', count: 'ALL', filter: a.subjectFilter,
  } : undefined);
  // 🔴**`targetsTriggerSource` は単独で対象を決められる**＝`target` も `subjectFilter` も要らない
  //   （「そのシグニは〜を得る」＝トリガー元1体に確定する）。**旧実装はここで `!tgt` を先に見て
  //   無言 return していた**ため、`target` を書き忘れた宣言が**恒久 no-op** になっていた
  //   （2026-09-04・§5.1 `V-133`②の実機で発覚＝`WX20-056-E2` の「手札に戻らずダウンせず」が
  //   1度も付いていなかった。同居する `GRANT_EFFECT` 側だけが効いていたのでログも盤面も
  //   「半分だけ動いている」形になり、golden・census・逆翻訳のどれにも映らなかった）。
  //   ⚠**所属の既定は `self`**＝既存3件（`WX14-049`/`WX16-037`/`WXEX1-58`）はいずれも
  //   `target.owner==='self'` なので、この既定で挙動は1バイトも変わらない。
  const tsOwner: Owner = tgt?.owner ?? 'self';
  if (!tgt && !a.targetsTriggerSource) return done(ctx);
  // owner:'any' は選ばれた1枚がどちらの場にあるかで所属を決める（タスク12(lii)）
  const applyProtection = (selected: string[], c: ExecCtx): ExecCtx => {
    let cur = c;
    for (const n of selected) {
      const own: Owner = tsOwner === 'any' ? sideOfFieldCard(n, cur) : tsOwner;
      cur = setOwnerState(own, withProtectionGrant(ownerState(own, cur), [n], a, ctx), cur);
    }
    return addLog(cur,
      `${selected.map(n => cardOf(cur.cardMap, n)?.CardName ?? n).join('・')}に効果耐性（${(a.from ?? []).join('/')}）を付与`);
  };

  // 「そのレゾナ」＝出現条件支払いトリガーが保持した、今出たレゾナへ直接付与。
  // 🆕「そのシグニ」（`ON_RISE` の上に置かれた【ライズ】シグニ等）も同じ経路で解決する。
  if (a.targetsTriggerSource) {
    const trigger = ctx.triggeringCardNum;
    const onField = trigger && fieldSigniStacks(ownerState(tsOwner, ctx)).some(stack => stack?.at(-1) === trigger);
    return done(trigger && onField ? applyProtection([trigger], ctx) : ctx);
  }
  if (!tgt) return done(ctx);

  // センタールリグへの付与（「あなたのセンタールリグ…は効果を受けない」WX04-064 等）
  if (tgt.type === 'LRIG') {
    const lrigTop = ownerState(tgt.owner, ctx).field.lrig?.at(-1);
    return done(lrigTop ? applyProtection([lrigTop], ctx) : ctx);
  }

  const protectionCandidates = fieldCandidatesByOwner(tgt.owner, tgt.filter, ctx);
  let cands = protectionCandidates.cands;
  const gpScope = protectionCandidates.scope;
  // thisCardOnly は matchesFilter のカード属性ではないため、効果元 identity で明示的に絞る。
  // 「このシグニは耐性を得る」を別の自シグニへ付け替えられないよう、選択UIも出さず即適用する。
  if (tgt.filter?.thisCardOnly) {
    cands = ctx.sourceCardNum ? cands.filter(n => n === ctx.sourceCardNum) : [];
  }
  // excludeSelf:「あなたの他のシグニ」への一時耐性付与では、効果元自身を候補から除く。
  // フィールド省略時の従来候補集合は変えず、明示された場合だけ additive に絞る。
  if (tgt.filter?.excludeSelf && ctx.sourceCardNum) {
    cands = cands.filter(n => n !== ctx.sourceCardNum);
  }
  if (a.targetsLastProcessed) {
    const previous = new Set(ctx.lastProcessedCards ?? []);
    return done(applyProtection(cands.filter(n => previous.has(n)), ctx));
  }
  if (tgt.filter?.thisCardOnly) return done(applyProtection(cands, ctx));
  if (tgt.count === 'ALL') return done(applyProtection(cands, ctx));
  const count = resolveNum(tgt.count);
  return selectOrInteract(cands, count, false, gpScope, a, undefined, ctx);
}

function execAttachCharm(a: AttachCharmAction, ctx: ExecCtx): ExecResult {
  // optional:「チャームにしてもよい」→ 付ける/付けないを選択
  if (a.optional) {
    const noop: SequenceAction = { type: 'SEQUENCE', steps: [] };
    const attachAct: AttachCharmAction = { ...a, optional: false };
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1, options: [
        { id: 'attach', label: 'チャームにする', action: attachAct as EffectAction, available: true },
        { id: 'skip',   label: 'しない',        action: noop as EffectAction, available: true },
      ],
    } as PendingInteractionDef);
  }
  const charmOwner = a.charm.owner ?? 'self';
  const toOwner    = a.to.owner ?? 'self';
  const charmSrc   = ownerState(charmOwner, ctx);
  const toState    = ownerState(toOwner, ctx);

  if (a.perAllSigni && a.charm.type === 'DECK_CARD') {
    // §5.3 `O-528`＝【チャーム】が既に付いているシグニには付けない（下の通常経路と同じ規則）。
    // 🆕§5.3 `O-540`＝チアゾーンのシグニにも付く（添字3＝`fieldSigniStacks`。置き場は `signi_charms[3]`）。
    const targetZones = fieldSigniStacks(toState)
      .map((stack, index) => ({ stack, index }))
      .filter(({ stack, index }) => stack && stack.length > 0 && !toState.field.signi_charms?.[index]);
    const attachCount = Math.min(targetZones.length, charmSrc.deck.length);
    if (attachCount === 0) return done(addLog(ctx, '一斉チャーム付与対象なし'));
    const cards = charmSrc.deck.slice(0, attachCount);
    let ctx2 = setOwnerState(charmOwner, { ...charmSrc, deck: charmSrc.deck.slice(attachCount) }, ctx);
    const currentTo = ownerState(toOwner, ctx2);
    const charms = [...(currentTo.field.signi_charms ?? [null, null, null])];
    targetZones.slice(0, attachCount).forEach(({ index }, i) => { charms[index] = cards[i]; });
    ctx2 = setOwnerState(toOwner, { ...currentTo, field: { ...currentTo.field, signi_charms: charms } }, ctx2);
    return done({ ...addLog(ctx2, `${attachCount}体へチャームを一斉付与`), lastProcessedCards: cards });
  }

  // 「カードをN枚まで × シグニN体まで」＝**複数ペア**（続き377n）。従来は charm/to とも先頭1件しか見ず、
  // `WX07-045-E2`（トラッシュから3枚まで）・`WXEX1-22-E2`（3枚→3体）・`WXK07-070-E1`／`WX17-Re05-E1`（2枚→2体）が
  // **常に1組だけ**になる過小実行だった。ペア数＝min(チャーム候補, 付与先候補, charm.count, to.count)。
  const pairLimit = (tgt: import('../types/effects').EffectTarget): number =>
    tgt.count === 'ALL' ? Number.MAX_SAFE_INTEGER : Math.max(1, resolveNum(tgt.count));
  const charmLimit = pairLimit(a.charm);
  const toLimit = pairLimit(a.to);

  // //
  let charmCands: string[];
  let charmFromLocation: 'hand' | 'energy' | 'trash' | 'deck' | 'field';
  // 🆕**場のシグニ自身をチャームに変える**（`WXEX1-28-E1`）。分岐が無いと既定枝（手札／エナ）へ落ちて
  //   まったく別のカードをチャームにする（`charm.type:'SIGNI'` は live に前から在ったのに死んでいた）。
  if (a.charm.type === 'SIGNI') {
    // 「このシグニを〜の【チャーム】にする」（`WX05-080`）＝効果元シグニ自身。
    charmCands = a.charm.filter?.thisCardOnly
      ? (ctx.sourceCardNum && fieldSigniStacks(charmSrc).some(s => s?.at(-1) === ctx.sourceCardNum) ? [ctx.sourceCardNum] : [])
      : fieldCandidates(charmSrc, a.charm.filter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(charmSrc, ctx));
    charmFromLocation = 'field';
  } else if (a.charm.type === 'DECK_CARD') {
    charmCands = charmSrc.deck.slice(0, Math.min(charmLimit, charmSrc.deck.length));
    charmFromLocation = 'deck';
  } else if (a.charm.type === 'TRASH_CARD') {
    // thisCardOnly:「このカードを【チャーム】にする」= 効果元カード自身（トラッシュにある）（WX04-102）
    if (a.charm.filter?.thisCardOnly) {
      // A resolving spell is not in a zone yet. Treat self-charming as a
      // replacement for its pending post-resolution trash placement.
      charmCands = ctx.sourceCardNum && (
        charmSrc.trash.includes(ctx.sourceCardNum)
        || (ctx.sourcePlacementPending && charmOwner === 'self')
      ) ? [ctx.sourceCardNum] : [];
    } else {
      // LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）: 【チャーム】化もトラッシュからの領域移動。
      charmCands = movableTrashCandidates(
        charmOwner, charmSrc, a.charm.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'field');
    }
    charmFromLocation = 'trash';
  } else {
    // デフォルトは手札 or エナ（filter指定があればエナから）
    const fromEnergy = charmSrc.energy.filter(n => matchesFilter(ctx.cardMap.get(n), a.charm.filter));
    const fromHand = charmSrc.hand.filter(n => matchesFilter(ctx.cardMap.get(n), a.charm.filter));
    if (fromEnergy.length > 0) { charmCands = fromEnergy; charmFromLocation = 'energy'; }
    else { charmCands = fromHand; charmFromLocation = 'hand'; }
  }
  if (charmCands.length === 0) return done(addLog(ctx, 'チャームなし'));

  // 対象シグニのゾーンを探す。thisCardOnly=効果元シグニ自身（「このシグニの【チャーム】にする」）
  let toCands: string[];
  if (a.to.filter?.thisCardOnly) {
    toCands = (ctx.sourceCardNum && fieldSigniStacks(toState).some(s => s?.at(-1) === ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [];
  } else if (a.to.filter?.isTriggerSource) {
    // 「そのシグニの【チャーム】にする」＝場に出たトリガー元シグニ（WXEX2-76/WX08-006/WXK10-048）
    toCands = (ctx.triggeringCardNum && fieldSigniStacks(toState).some(s => s?.at(-1) === ctx.triggeringCardNum)) ? [ctx.triggeringCardNum] : [];
  } else {
    toCands = fieldCandidates(toState, a.to.filter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(toState, ctx));
  }
  // 🆕§5.3 `O-528`（2026-09-16 ユーザー判断＝読みA）＝**【チャーム】が既に付いているシグニは対象にできない**。
  //   🔴旧実装は既存の `signi_charms[z]` を見ずに上書きしており、古い【チャーム】がどこにも無くなっていた
  //   （`WX11-034-BURST`・round6 R6-0 の全数トレースで唯一残った「消滅」）。
  toCands = toCands.filter(n => {
    const z = fieldSigniStacks(toState).findIndex(s => s?.at(-1) === n);
    return z < 0 || !toState.field.signi_charms?.[z];
  });
  // 🔴**場のシグニをチャームにするとき、そのシグニ自身は付け先になれない**（`toOther` の有無に関係なく）＝
  //   自分を自分の【チャーム】にすると、シグニのいないゾーンに【チャーム】だけが残る
  //   （2026-10-21 `selfplay:inv` の SHAPE＝`WX05-080` が自分自身を付け先に選んでいた）。
  //   チャーム側の候補も「他に付け先があるもの」に絞る。
  const excludeCharmFromHosts = charmFromLocation === 'field' || !!a.toOther;
  if (excludeCharmFromHosts) charmCands = charmCands.filter(c => toCands.some(t => t !== c));
  if (charmCands.length === 0 || toCands.length === 0) return done(addLog(ctx, 'チャーム付与対象なし'));

  // ペアを i 番目どうしで対応させる（原文は「カードN枚を、シグニN体の【チャーム】にする」＝1体1枚）。
  const charmPairMax = Math.min(charmCands.length, toCands.length, charmLimit, toLimit);
  // 🆕2026-10-21＝**「対象の」カード／シグニは持ち主が選ぶ**（旧＝どちらも候補の先頭を黙って取っていた＝
  //   トラッシュのどの札をチャームにするか・どのシグニに付けるかを一度も選ばせていなかった）。
  //   段1＝チャームにするカード（デッキの上・「このカード」は選ぶ余地が無い）→ 段2＝付け先のシグニ。
  //   段間は `_charmPick`／`_charmPicked`／`_hostPick` で繋ぐ（`ATTACH_FACEDOWN_FROM_HAND` の `_hostPending` と同じ規約）。
  const charmScopeOf = (): TargetScope | null => {
    const side = charmOwner === 'self' ? 'self' : 'opp';
    if (charmFromLocation === 'field') return `${side}_field` as TargetScope;
    if (charmFromLocation === 'trash') return `${side}_trash` as TargetScope;
    if (charmFromLocation === 'energy') return `${side}_energy` as TargetScope;
    if (charmFromLocation === 'hand') return `${side}_hand` as TargetScope;
    return null;
  };
  let charmNums: string[];
  if (a._charmPicked) {
    charmNums = a._charmPicked.filter(c => charmCands.includes(c)).slice(0, charmPairMax);
  } else if (a._charmPick) {
    charmNums = (ctx.lastProcessedCards ?? []).filter(c => charmCands.includes(c)).slice(0, charmPairMax);
  } else {
    const charmScope = charmScopeOf();
    const choosable = charmScope !== null && !a.charm.filter?.thisCardOnly;
    if (choosable && charmCands.length > charmPairMax) {
      const pickAct: AttachCharmAction = { ...a, _charmPick: true };
      return selectOrInteract(charmCands, charmPairMax, false, charmScope!, pickAct as EffectAction, undefined, ctx);
    }
    charmNums = charmCands.slice(0, charmPairMax);
  }
  if (charmNums.length === 0) return done(addLog(ctx, 'チャームなし'));
  const hostCands = excludeCharmFromHosts ? toCands.filter(n => !charmNums.includes(n)) : toCands;
  const pairCount = Math.min(charmNums.length, hostCands.length, toLimit);
  if (pairCount <= 0) return done(addLog(ctx, 'チャーム付与対象なし'));
  let targetNums: string[];
  if (a._hostPick) {
    targetNums = (ctx.lastProcessedCards ?? []).filter(n => hostCands.includes(n)).slice(0, pairCount);
    if (targetNums.length === 0) return done(addLog(ctx, 'チャーム付与対象なし'));
  } else if (hostCands.length > pairCount) {
    const { _charmPick: _cp, ...rest } = a;
    const hostAct: AttachCharmAction = { ...rest, _charmPicked: charmNums.slice(0, pairCount), _hostPick: true };
    return selectOrInteract(hostCands, pairCount, false, toOwner === 'self' ? 'self_field' : 'opp_field',
      hostAct as EffectAction, undefined, ctx);
  } else {
    targetNums = hostCands.slice(0, pairCount);
  }
  charmNums = charmNums.slice(0, targetNums.length);
  // 🆕§5.3 `O-540`＝チアゾーンのシグニは添字3（`signi_charms[3]`）。
  const zoneIdxs = targetNums.map(n => fieldSigniStacks(toState).findIndex(s => s?.at(-1) === n));
  if (zoneIdxs.some(i => i < 0)) return done(addLog(ctx, 'チャーム付与: ゾーン不明'));

  // チャームカードをソースから除去
  let newCharmSrc: PlayerState = { ...charmSrc };
  if (charmFromLocation === 'deck') {
    newCharmSrc = { ...newCharmSrc, deck: newCharmSrc.deck.slice(charmNums.length) };
  } else if (charmFromLocation === 'energy') {
    newCharmSrc = { ...newCharmSrc, energy: newCharmSrc.energy.filter(n => !charmNums.includes(n)) };
  } else if (charmFromLocation === 'trash') {
    newCharmSrc = { ...newCharmSrc, trash: newCharmSrc.trash.filter(n => !charmNums.includes(n)) };
  } else if (charmFromLocation === 'field') {
    // 場から抜くのは `removeFromField`（チャーム／アクセ／下カードの後始末まで面倒を見る唯一の funnel）。
    for (const n of charmNums) newCharmSrc = removeFromField(n, newCharmSrc);
  } else {
    newCharmSrc = { ...newCharmSrc, hand: newCharmSrc.hand.filter(n => !charmNums.includes(n)) };
  }
  let ctx2 = setOwnerState(charmOwner, newCharmSrc, ctx);

  // 対象シグニのゾーンにチャームをセット
  let newToState = ownerState(toOwner, ctx2);
  const charms = [...(newToState.field.signi_charms ?? [null, null, null])];
  zoneIdxs.forEach((zoneIdx, i) => { charms[zoneIdx] = charmNums[i]; });
  newToState = { ...newToState, field: { ...newToState.field, signi_charms: charms } };
  ctx2 = setOwnerState(toOwner, newToState, ctx2);

  const nameOf = (n: string) => ctx.cardMap.get(n)?.CardName ?? n;
  // 🆕🔴**§5.1 `V-286`＝【チャーム】は裏向きでシグニに付く**（原文の注記「（【チャーム】は裏向きでシグニに付き…）」）＝
  //   出所が**デッキ／手札**なら相手はその札を見ていないので、**共有ログに名前を書かない**
  //   （`game_logs` は部屋で1本＝そのまま相手の画面に出る。先行例＝`V-285`【トラップ】）。
  //   ⚠**エナ／トラッシュ／場から付ける肢は名前を残す**＝その札は公開領域に居て相手が既に見ている。
  //   🔑付け先のシグニ（`targetNums`）は場のカード＝常に公開。
  const charmNameVisible = charmFromLocation !== 'deck' && charmFromLocation !== 'hand';
  return done({
    ...addLog(ctx2, charmNums.map((c, i) =>
      `${charmNameVisible ? nameOf(c) : 'カード１枚'}を${nameOf(targetNums[i])}にチャームとして付与`).join('／')),
    storedTargetCards: [...targetNums],
  });
}

/**
 * `ATTACH_FACEDOWN_FROM_HAND`（§5.3 `O-81`・`WX16-003-E2`）＝
 * 「あなたのシグニ１体を対象とし、それにあなたの手札からカード１枚を裏向きで付ける。」
 *
 * 3段の対話（段1=ホストシグニ／段2=手札のカード／段3=適用）。段間は `_hostPending`／`_host` で繋ぐ
 * （新しい `INTERNAL_*` STUB を作らないため＝`LOOK_PICK_CHAIN` の `_revealed` と同じ規約）。
 *
 * ⚠**受け皿は `signi_charms` ではない**＝原文が【チャーム】と書いていないので
 *   `field.signi_facedown_attached` へ入れる。混ぜると `hasCharm`／`CHARM_COUNT`／
 *   `ON_CHARM_TO_TRASH`／`IS_SELF_CHARMED` が過剰発火し、【チャーム】との併存もできなくなる。
 * 🔑離脱時の「公開し手札に戻す」は `removeFromField` の1点が担当（全離脱経路が通る funnel）。
 */
function execAttachFacedownFromHand(a: AttachFacedownFromHandAction, ctx: ExecCtx): ExecResult {
  const toOwner = a.to.owner ?? 'self';
  const toState = ownerState(toOwner, ctx);
  const count = a.count ?? 1;

  // 段3: ホスト確定済み＝直前に選ばれた手札のカードを付ける
  if (a._host) {
    const picked = (ctx.lastProcessedCards ?? []).slice(0, count);
    if (picked.length === 0) return done(addLog(ctx, '裏向きで付けるカードがない'));
    const hostState = ownerState(toOwner, ctx);
    const zoneIdx = hostState.field.signi.findIndex(st => st?.at(-1) === a._host);
    if (zoneIdx < 0) return done(addLog(ctx, '付ける先のシグニが場にいない'));
    const slots = [...(hostState.field.signi_facedown_attached ?? [null, null, null])] as (string[] | null)[];
    slots[zoneIdx] = [...(slots[zoneIdx] ?? []), ...picked];
    let ctx2 = setOwnerState(toOwner, {
      ...hostState,
      field: { ...hostState.field, signi_facedown_attached: slots },
    }, ctx);
    // 付けたカードは手札から抜く（`selectOrInteract` は選ばせるだけで領域を動かさない）。
    const handOwnerState = ownerState('self', ctx2);
    const newHand = [...handOwnerState.hand];
    for (const cn of picked) {
      const i = newHand.indexOf(cn);
      if (i >= 0) newHand.splice(i, 1);
    }
    ctx2 = setOwnerState('self', { ...ownerState('self', ctx2), hand: newHand }, ctx2);
    const hostName = cardOf(ctx.cardMap, a._host)?.CardName ?? a._host;
    return done({
      ...addLog(ctx2, `手札から${picked.length}枚を${hostName}に裏向きで付けた`),
      lastProcessedCards: [a._host],
    });
  }

  // 段2: ホストが選ばれた直後＝手札から付けるカードを選ぶ
  if (a._hostPending) {
    const host = ctx.lastProcessedCards?.[0];
    if (!host) return done(addLog(ctx, '付ける先のシグニが選ばれていない'));
    const handCands = handCandidates(ctx.ownerState, a.handFilter, ctx.cardMap);
    if (handCands.length === 0) return done(addLog(ctx, '裏向きで付けられる手札がない'));
    const { _hostPending: _hp, ...rest } = a;
    const applyAct: AttachFacedownFromHandAction = { ...rest, _host: host };
    return selectOrInteract(handCands, Math.min(count, handCands.length), false, 'self_hand',
      applyAct as EffectAction, undefined, ctx);
  }

  // 段1: 付ける先シグニを選ぶ。⚠手札が空なら**何もしない**（対象だけ取って空振りにしない）。
  if (handCandidates(ctx.ownerState, a.handFilter, ctx.cardMap).length === 0) {
    return done(addLog(ctx, '裏向きで付けられる手札がない'));
  }
  const hostCands = a.to.filter?.thisCardOnly
    ? (ctx.sourceCardNum && fieldSigniStacks(toState).some(st => st?.at(-1) === ctx.sourceCardNum) ? [ctx.sourceCardNum] : [])
    : fieldCandidates(toState, a.to.filter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(toState, ctx));
  if (hostCands.length === 0) return done(addLog(ctx, '裏向きで付ける対象のシグニがいない'));
  const pickHostAct: AttachFacedownFromHandAction = { ...a, _hostPending: true };
  return selectOrInteract(hostCands, 1, false, toOwner === 'self' ? 'self_field' : 'opp_field',
    pickHostAct as EffectAction, undefined, ctx);
}

/** LEVEL_REFERENCE_OVERRIDE: カードテキストから許容レベル範囲を解析して返す。
 * 「レベルを参照する場合、レベル４として扱ってもよい」→ { min:4, max:4 }
 * 「レベルを参照する場合、１～４いずれかのレベル１つとして扱ってもよい」→ { min:1, max:4 }
 */
function getLevelReferenceOverride(
  cardNum: string | undefined,
  effectsMap: Map<string, import('../types/effects').CardEffect[]> | undefined,
): { min: number; max: number } | null {
  // 🆕🏁**§5.3 `O-344`（2026-09-14・第317バッチ）＝宣言も範囲も live JSON から読む。**
  // 🔴**旧実装は `card.EffectText` の regex だけで判定していた**＝
  //   ①宣言（`STUB{LEVEL_REFERENCE_OVERRIDE}`）を1バイトも見ていない
  //   ②範囲が原文にしか無いので**逆翻訳にレベルが出ない**（原文照合が効かない）
  //   ③regex が外れると `null`＝**上書きが丸ごと消える**（過少実行）。
  // ⚠**payload が無ければ上書きしない（fail-closed）**＝原文へのフォールバックは置かない。
  if (!cardNum || !effectsMap) return null;
  for (const eff of effectsMap.get(cardNum) ?? []) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB' || act.id !== 'LEVEL_REFERENCE_OVERRIDE') continue;
    const spec = act.levelReferenceOverride;
    if (spec) return { min: spec.min, max: spec.max };
  }
  return null;
}

/**
 * 🆕**§5.3 `O-246`（2026-09-04）＝「デッキの上から公開する枚数を1枚増やしてもよい」の任意置換。**
 *
 * 🔑**「してもよい」なので公開のたびに問う**（フラグは「問う権利」であって自動加算ではない）。
 * ⚠**再入で無限に問わない**＝答えは `_revealPlus`（`true`/`false`）としてアクションへ焼き込み、
 *   2度目以降はそのまま返す（`_revealed` と同じ private フィールドの規約）。
 * ⚠**適用先は「デッキの上からN枚公開する」地点だけ**＝手札を見る枝や `ALL` 指定には効かせない
 *   （原文は「デッキの上から**特定の値の枚数**」）。
 *
 * @param rerun 答えを焼き込んだアクションを作って返す関数（呼び出し側の型に合わせる）
 * @returns 問う必要があれば `ExecResult`（CHOOSE）、無ければ `null`
 */
function maybeAskRevealPlusOne(
  ctx: ExecCtx,
  owner: 'self' | 'opponent',
  already: boolean | undefined,
  rerun: (plus: boolean) => EffectAction,
): ExecResult | null {
  if (already !== undefined) return null;
  // ⚠**「あなたの効果によって**あなたの**デッキの上から」**＝自分のデッキを公開するときだけ。
  if (owner !== 'self') return null;
  if (!ctx.ownerState.reveal_count_plus_one_this_turn) return null;
  return needsInteraction(addLog(ctx, 'デッキの上から1枚多く公開しますか？'), {
    type: 'CHOOSE', count: 1, options: [
      { id: 'plus', label: '1枚多く公開する', action: rerun(true), available: true },
      { id: 'keep', label: 'そのまま公開する', action: rerun(false), available: true },
    ],
  });
}

function execRevealAndPick(a: RevealAndPickAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  // 🆕§5.3 `O-246`＝公開枚数の任意 +1（問うのは1回だけ）。
  const askRAP = maybeAskRevealPlusOne(ctx, a.owner === 'opponent' ? 'opponent' : 'self',
    (a as { _revealPlus?: boolean })._revealPlus,
    plus => ({ ...a, _revealPlus: plus } as unknown as EffectAction));
  if (askRAP) return askRAP;
  const count = resolveCountRef(a.revealCount, ctx) + ((a as { _revealPlus?: boolean })._revealPlus ? 1 : 0);
  const fromBottom = a.from === 'deck_bottom';
  const visible = fromBottom ? state.deck.slice(-count) : state.deck.slice(0, count);
  // colorMatchesLrig 等の動的フィルタを具体値へ解決（「センタールリグと共通する色を持つカード」G236）
  const ownerSt = a.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = a.owner === 'self' ? ctx.otherState : ctx.ownerState;
  // 捨札参照（`classMatchesDiscardSigni` 等）は**キャスター（コスト支払者）の記録値**で解決する＝
  // `resolveDynamicFilter` は知らないので、SEARCH（`:2812`）／ADD_TO_FIELD（`:4171`）と同じく先に前処理する。
  // 落ちていると `WXK10-029-E2`「コストで捨てたシグニと共通するクラスを持つシグニを２枚まで」が
  // **公開3枚から何でも2枚拾える**過剰効果になる（続き377n）。
  const rapFilter = resolveDynamicFilter(
    resolveDiscardLevelFilter(a.filter, ctx.ownerState), ownerSt, ctx.cardMap, otherSt,
    ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum,
    // 宣言は効果所有者が行う。公開元が opponent でも宣言値は ctx.ownerState に保存される。
    ctx.ownerState, undefined, ctx.allColorSigniNums,
  );
  let pickable = rapFilter ? visible.filter(n => matchesFilter(ctx.cardMap.get(n), rapFilter)) : visible;
  // LEVEL_REFERENCE_OVERRIDE: レベルフィルターがある場合、デッキ/手札/トラッシュ中の
  // 「レベル参照上書き」カードも対象に含める
  if (a.filter?.level !== undefined) {
    const targetLevel = typeof a.filter.level === 'number' ? a.filter.level : null;
    if (targetLevel !== null) {
      const overridable = visible.filter(n => {
        if (pickable.includes(n)) return false;
        const override = getLevelReferenceOverride(n, ctx.effectsMap);
        return override !== null && targetLevel >= override.min && targetLevel <= override.max;
      });
      if (overridable.length > 0) pickable = [...pickable, ...overridable];
    }
  }
  let maxPick = a.pickCount === 'ALL' ? pickable.length : a.pickCount;
  // 🔴2026-12-23（公式FAQ `WX06-033`）＝「デッキの一番上を公開する。**それが**〜の場合、それを…」を1枚多く公開したとき
  //   ＝札を動かす効果は条件に合う札すべて（《ミカガミ》＝両方手札）・動かさない効果は1回（《火紅柳緑》＝片方だけで引ける）・
  //   「〜でない場合」はどちらか片方でも当てはまれば行う（《ルリル》）。旧＝2枚のうち1枚しか選べず、「〜でない場合」は両方外れたときだけだった。
  const singlePlus = a.revealCount === 1 && a.pickCount === 1 && !!(a as { _revealPlus?: boolean })._revealPlus;
  if (singlePlus && /"type":"(TRANSFER_TO_HAND|ADD_TO_[A-Z_]+|ENERGY_CHARGE)"/.test(JSON.stringify(a.then))) maxPick = pickable.length;
  const alsoElse = singlePlus && !!a.elseAction && pickable.length > 0 && pickable.length < visible.length;
  // 公開札を場に出す場合、選択上限を空きシグニゾーン数までに絞る。
  // 配置段階だけで切り捨てると、選択済みだが置けなかった札が remainder からも除外され消失する。
  if (a.then.type === 'ADD_TO_FIELD') {
    const emptyZones = state.field.signi.filter(zone => !zone || zone.length === 0).length;
    maxPick = Math.min(maxPick, emptyZones);
  }

  // 🆕2026-12-22（報告 ba65b667 の同じ形）＝「見る」（非公開）で候補が無いときも画面を出す＝見た札は本人に見せ、
  //   共有ログに「該当なし」を書かない（相手に中身が漏れる）。「公開する」は従来どおり（公開情報なのでそのまま進める）。
  const askEmptyLook = pickable.length === 0 && !!a.lookOnly && visible.length > 0 && !a.elseAction;
  if (pickable.length === 0 && !askEmptyLook) {
    // ピック対象なし：残りを指定場所へ
    if (a.remainder) {
      const restOrdered = a.remainder.shuffle ? shuffle([...visible]) : visible;
      const deckRest = fromBottom
        ? state.deck.slice(0, Math.max(0, state.deck.length - visible.length))
        : state.deck.slice(visible.length);
      // §5.3 `O-51`＝ピック対象が1枚も無くても、原文が「残りを**好きな順番で**」と書いているなら
      //   並び順はプレイヤーが決める（公開札は全部が「残り」になる）。2枚以上のときだけ問う。
      if (a.remainder.reorder && a.remainder.location === 'deck'
        && a.remainder.position !== 'split_top_bottom' && visible.length >= 2) {
        const pulled = setOwnerState(a.owner, { ...state, deck: deckRest }, ctx);
        const askCtx = { ...addLog(pulled, `デッキ${fromBottom ? '下' : '上'}${count}枚を確認`),
          lastProcessedCards: a.recordRevealed ? visible : [] };
        const reorderStub: EffectAction = { type: 'STUB', id: 'INTERNAL_REORDER_REMAINDER',
          revealed: [...visible], owner: a.owner,
          value: a.remainder.position === 'top' ? 'top' : 'bottom' } as StubAction as EffectAction;
        return executeAction(a.elseAction
          ? ({ type: 'SEQUENCE', steps: [reorderStub, a.elseAction] } as SequenceAction)
          : reorderStub, askCtx);
      }
      // 行き先を実装していない location（hand/field/lrig_* 等）ではデッキから抜かない＝公開札の消失を防ぐ。
      const movesOutOfDeck = a.remainder.location === 'trash' || a.remainder.location === 'energy';
      const newS: PlayerState = {
        ...state,
        deck: a.remainder.location === 'deck'
          ? (a.remainder.position === 'bottom' ? [...deckRest, ...restOrdered] : [...restOrdered, ...deckRest])
          : movesOutOfDeck ? deckRest : state.deck,
        ...(a.remainder.location === 'trash' ? { trash: [...state.trash, ...restOrdered] } : {}),
        ...(a.remainder.location === 'energy' ? { energy: [...state.energy, ...restOrdered] } : {}),
      };
      const unmatched = revealPickLog(a, setOwnerState(a.owner, newS, ctx), visible, fromBottom, '（該当なし）');
      const recorded = { ...unmatched, lastProcessedCards: a.recordRevealed ? visible : [] };
      return a.elseAction ? executeAction(a.elseAction, recorded) : done(recorded);
    }
    const recorded = { ...ctx, lastProcessedCards: a.recordRevealed ? visible : [] };
    return a.elseAction ? executeAction(a.elseAction, recorded) : done(recorded);
  }

  // デッキはスライスせず公開カードを残す（resumeSearch が picked を各領域へ、未pick公開カードを
  // revealRemainder で指定場所へ移す＝公開カードの消失を防ぐ）。旧実装は deck.slice で公開分を除去し
  // 未pick/非対象カードを復元できず消失させていた（実バグ）。
  // 🆕2026-09-28 バグ報告 4ed74737＝「公開する」のに公開した札がログに出ていなかった。
  return needsInteraction(revealPickLog(a, setOwnerState(a.owner, state, ctx), visible, fromBottom), {
    type: 'SEARCH',
    visibleCards: pickable,
    maxPick,
    ...(a.pickUpTo || askEmptyLook ? { optional: true } : {}),
    ...(a.lookOnly ? { lookedCards: visible } : {}),
    // 選んだ複数枚どうしの相互差異（「それぞれレベルの異なるシグニを４枚まで」）。§6.2 段2 第42バッチ。
    // resumeSearch（:8757）が `satisfiesSelectionConstraint` で検査し、選択UIも候補を絞る。
    ...(a.selectionConstraint && !askEmptyLook ? { selectionConstraint: a.selectionConstraint } : {}),
    thenAction: a.then,
    ...(alsoElse ? { continuation: a.elseAction } : {}),
    ...(a.handOrField ? { handOrField: true } : {}),
    ...(a.handOrFieldAsDown ? { handOrFieldAsDown: true } : {}),
    ...(a.handOrEnergy ? { handOrEnergy: true } : {}),
    ...(a.opponentChoosesPileToTrash ? { opponentChoosesPileToTrash: true } : {}),
    ...(a.remainder ? { revealRemainder: { cards: visible, location: a.remainder.location as 'deck' | 'trash' | 'energy', position: a.remainder.position, ...(a.remainder.shuffle ? { shuffle: true } : {}), ...(a.remainder.reorder ? { reorder: true } : {}) } } : {}),
    ...(a.recordRevealed ? { lastProcessedCardsAfter: visible } : {}),
    ...(a.lookOnly ? { revealLookOnly: true } : {}),
    ...(a.revealPicked ? { revealPicked: true } : {}),
    // 🆕`O-555`(w)＝公開した札から「まで」無しで選ぶ＝強制（`WX26-P1-094-E1` ほか live 319効果）。
    ...(!a.pickUpTo && maxPick > 0 && !askEmptyLook ? { revealedMustPick: true } : {}),
    // §6.4 O-2: 公開元／残り札の行き先の持ち主と、選ぶ人を pending へ引き継ぐ。
    // deckOwner を落とすと resumeSearch が**効果オーナーのデッキ**を掘る（相手の公開札が自分のデッキから消える）。
    ...(a.owner === 'opponent' ? { deckOwner: 'opponent' as const } : {}),
    ...(a.opponentResponds ? { opponentResponds: true } : {}),
  });
}

/**
 * REVEAL_AND_PICK の「N枚をめくった」ログ。
 * 🆕2026-12-05（SP38-007）＝原文が「**見る**」（`lookOnly`）なら見た本人だけの情報（§5.1 `V-286`）＝
 *   共有ログには「N枚を見る」だけを書き、札名は `addPrivateLog`（見た本人だけ）へ。「公開する」は従来どおり共有ログに札名を出す。
 */
function revealPickLog(a: RevealAndPickAction, c: ExecCtx, visible: string[], fromBottom: boolean, suffix = ''): ExecCtx {
  const where = `デッキの${fromBottom ? '一番下' : '上'}から${visible.length}枚`;
  const names = visible.map(n => cardOf(c.cardMap, n)?.CardName ?? n).join('・');
  if (a.lookOnly) return addPrivateLog(addLog(c, `${where}を見る${suffix}`), `${where}を見た：${names}${suffix}`);
  return addLog(c, `${where}を公開：${names}${suffix}`);
}

function lookPickThenAction(then: 'hand' | 'energy' | 'trash' | 'field' | 'beat' | 'deck_top' | 'trap' | 'seed' | 'magic_box' | 'under' | 'acce', owner: Owner, gateZoneOnly?: boolean, acceHostFilter?: import('../types/effects').TargetFilter, acceHostTargetsStored?: boolean): EffectAction {
  if (then === 'hand') return { type: 'ADD_TO_HAND', owner } as EffectAction;
  // 🆕§5.3 `O-311`（`WXK04-003-E2`）＝公開札を1枚ずつ「どのシグニの【アクセ】にするか」へ回す。
  //   ⚠`resumeSearch` の `INTERNAL_ASK_ACCE_HOST` 分岐がピック枚数ぶん展開し、デッキから抜いて付ける（対話を跨いでも continuation を落とさない）。
  if (then === 'acce') return {
    type: 'STUB', id: 'INTERNAL_ASK_ACCE_HOST',
    ...(acceHostFilter ? { acceHostFilter } : {}),
    ...(acceHostTargetsStored ? { targetsStored: true } : {}),
  } as EffectAction;
  // 'trap': ゾーン選択の CHOOSE を挟むため applyDirectAction のループには載せられない
  // （そこで !done を返すと外側 continuation が落ちる）。resumeSearch が専用分岐で受ける。
  if (then === 'trap') return { type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE' } as EffectAction;
  // 'seed': 既存の複数シード設置ループへ公開札の選択結果を渡す。resumeSearch が外側 continuation と
  // SEQUENCE 化するため、全シードのゾーン選択後にだけ remainder 処理へ戻る。
  if (then === 'seed') return { type: 'STUB', id: 'INTERNAL_SEEDS_PLACE_LOOP' } as EffectAction;
  if (then === 'magic_box') return { type: 'STUB', id: 'PLACE_MAGIC_BOX' } as EffectAction;
  // 'deck_top': 盤面は動かさない（デッキ内に残したまま）。execLookPickChain が remainder 処理時に
  // lastProcessedCards 経由で受け取った予約カードを一番上へ置く。
  if (then === 'deck_top') return { type: 'STUB', id: 'INTERNAL_KEEP_ON_DECK_TOP' } as EffectAction;
  // 'under': 公開札を**効果元シグニの下**へ置く（2026-08-31）。resume の `PLACE_UNDER_SOURCE_SIGNI` が
  //   `fromLocation:'deck'` でデッキから抜いてゾーンの先頭へ差す。⚠公開札はまだデッキに居るので
  //   移動元は 'deck' で固定（trash/hand/energy 経路と同じ関数を共有する）。
  if (then === 'under') return { type: 'PLACE_UNDER_SOURCE_SIGNI', fromLocation: 'deck' } as EffectAction;
  if (then === 'energy') return { type: 'ADD_TO_ENERGY', owner } as EffectAction;
  // 'field': resumeSearch の ADD_TO_FIELD 分岐がゾーン選択チェーン＋外側 continuation を処理する
  if (then === 'field') return { type: 'ADD_TO_FIELD', owner, ...(gateZoneOnly ? { gateZoneOnly: true } : {}) } as EffectAction;
  // 'beat': 公開中のデッキカードを【ビート】にする（applyDirectAction の ADD_TO_BEAT 分岐・ゾーン選択不要）
  if (then === 'beat') return { type: 'ADD_TO_BEAT', owner } as EffectAction;
  return { type: 'TRASH', target: { type: 'DECK_CARD', owner } } as EffectAction;
}

// LOOK_PICK_CHAIN: デッキ上N枚を1度公開し、stages を順にピック（手札/エナ/トラッシュ）、残りを remainder へ。
// 段間は SEARCH の continuation に自身（remaining stages + _revealed）を渡して再入し、resumeSearch が
// セットする lastProcessedCards（直前ステージのピック）を sharesClassWithPrev の参照に使う。
function execLookPickChain(a: import('../types/effects').LookPickChainAction, ctx: ExecCtx): ExecResult {
  const owner = a.owner;
  const isCont = !!a._revealed;
  const deck0 = ownerState(owner, ctx).deck;
  // 🆕§5.3 `O-246`＝公開枚数の任意 +1（**継続再入では問わない**＝`_revealed` があれば確定済み）。
  const askLPC = isCont ? null : maybeAskRevealPlusOne(ctx, owner === 'opponent' ? 'opponent' : 'self',
    (a as { _revealPlus?: boolean })._revealPlus,
    plus => ({ ...a, _revealPlus: plus } as unknown as EffectAction));
  if (askLPC) return askLPC;
  const baseLPC = resolveCountRef(a.revealCount, ctx) + ((a as { _revealPlus?: boolean })._revealPlus ? 1 : 0);
  const revealed: string[] = a._revealed ?? deck0.slice(0, Math.min(baseLPC, deck0.length));
  if (revealed.length === 0) return done(ctx);
  let cur = isCont ? ctx : addLog(ctx, `デッキ上${revealed.length}枚を見る`);
  let prevPicks: string[] = isCont ? (cur.lastProcessedCards ?? []) : [];
  const completedPicks: string[] = [...(a._picked ?? []), ...prevPicks];
  // then:'deck_top' のピックは盤面を動かさずここで予約し、remainder 処理でまとめて一番上へ置く。
  // 直前ステージが deck_top だった再入（_pendingTop）でだけ lastProcessedCards を予約へ移す。
  const topReserved: string[] = [...(a._topReserved ?? []), ...(a._pendingTop ? prevPicks : [])];
  let stages = a.stages;
  while (stages.length > 0) {
    const stage = stages[0];
    const state = ownerState(owner, cur);
    let cands = revealed.filter(n => state.deck.includes(n));
    // ⚠ stage.filter は **resolveDynamicFilter を通してから** matchesFilter に渡す。
    //   matchesFilter は colorMatchesLrig 等の動的語彙を理解せず**黙って無視する**ため、素通しすると
    //   「センタールリグと共通する色を持つシグニ」が単なる「シグニ」に化ける（タスク12(xlvi)(a) で実測）。
    if (stage.filter) {
      const stageOwnerSt = owner === 'self' ? cur.ownerState : cur.otherState;
      const stageOtherSt = owner === 'self' ? cur.otherState : cur.ownerState;
      const resolved = resolveDynamicFilter(stage.filter, stageOwnerSt, cur.cardMap, stageOtherSt, cur.lastProcessedCards, cur.effectivePowers, cur.sourceCardNum, cur.triggeringCardNum, undefined, undefined, cur.allColorSigniNums);
      cands = cands.filter(n => matchesFilter(cardOf(cur.cardMap, n), resolved));
    }
    if (stage.sharesClassWithPrev) {
      // 🆕2026-10-23＝クラスの照合は `signiClassesOf` の集合どうし（旧＝原文の部分文字列＝`精武：アーム` が `精武` だけで当たりえた）。
      const prevClasses = prevPicks.flatMap(p => signiClassesOf(cardOf(cur.cardMap, p)?.CardClass));
      cands = prevClasses.length === 0 ? [] : cands.filter(n => {
        const cls = signiClassesOf(cardOf(cur.cardMap, n)?.CardClass);
        return prevClasses.some(pc => cls.includes(pc));
      });
    }
    // 直前ステージのピックと**共通クラスを持たない**もののみ（「そのシグニと共通するクラスを持たないシグニ」）。
    // 直前が空振り（prevPicks 無し）なら参照先が無い＝制限なしのまま通す。
    if (stage.notSharesClassWithPrev && prevPicks.length > 0) {
      const prevClasses = prevPicks.flatMap(p => signiClassesOf(cardOf(cur.cardMap, p)?.CardClass));
      cands = cands.filter(n => {
        const cls = signiClassesOf(cardOf(cur.cardMap, n)?.CardClass);
        return !prevClasses.some(pc => cls.includes(pc));
      });
    }
    // 🆕2026-11-27（WX26-P2-114）＝直前ステージのピックと**共通する色を持たない**もののみ（「そのカードと共通する色を持たない」）。
    //   直前が空振りなら制限なし（`notSharesClassWithPrev` と同じ規約）。⚠無色は色を持たない＝どれとも共通しない。
    if (stage.notSharesColorWithPrev && prevPicks.length > 0) {
      const prevColors = prevPicks.flatMap(p => splitColors(cardOf(cur.cardMap, p)?.Color));
      cands = cands.filter(n => !splitColors(cardOf(cur.cardMap, n)?.Color).some(c => prevColors.includes(c)));
    }
    // deck_top 段は「デッキに残す」ため、既に予約済みのカードを再度選ばせない
    if (stage.then === 'deck_top') cands = cands.filter(n => !topReserved.includes(n));
    const lookedCards = revealed.filter(n => state.deck.includes(n));
    if (cands.length === 0) {
      // 🆕2026-12-22（報告 ba65b667 の同じ形）＝**どの段にも候補が無いまま終わるときも、見た札は本人に見せる**
      //   （旧＝「デッキ上N枚を見る」のに画面が出ず、見た本人にも中身が分からなかった）。
      if (!isCont && stages.length === 1 && stage.pickUpTo) {
        return needsInteraction(cur, {
          type: 'SEARCH', visibleCards: [], maxPick: 1, optional: true, lookedCards,
          thenAction: lookPickThenAction(stage.then, owner, stage.gateZoneOnly, stage.acceHostFilter, stage.acceHostTargetsStored),
          continuation: { ...a, stages: [], _revealed: revealed } as EffectAction,
          ...(owner === 'opponent' ? { deckOwner: 'opponent' as const } : {}),
          ...(a.opponentResponds ? { opponentResponds: true } : {}),
        });
      }
      stages = stages.slice(1); prevPicks = []; continue;
    }
    // 場出し段は選択上限を空きシグニゾーン数まで絞る（execRevealAndPick と同じ手当て）。
    // ⚠絞らないと、超過分は applyDirectAction の「空きシグニゾーンなし」分岐へ落ちるが、
    //   **その時点でカードは既にデッキから抜かれている**＝盤面にもデッキにも残らず消失する。
    let stageMax = stage.pickCount === 'ALL' ? cands.length : stage.pickCount;
    if (stage.then === 'field') {
      stageMax = Math.min(stageMax, state.field.signi.filter(z => !z || z.length === 0).length);
      if (stageMax === 0) { stages = stages.slice(1); prevPicks = []; continue; }
    }
    const cont = { type: 'LOOK_PICK_CHAIN', owner, revealCount: a.revealCount, stages: stages.slice(1), remainder: a.remainder, _revealed: revealed,
      ...(completedPicks.length > 0 ? { _picked: completedPicks } : {}),
      ...(topReserved.length > 0 ? { _topReserved: topReserved } : {}),
      ...(a.opponentResponds ? { opponentResponds: true } : {}),
      // §5.3 `O-153`: 行き先の絞り込みは**継続へ持ち回す**（落とすと最終段だけ旗が消えて元の合計に戻る）。
      ...(a.lastProcessedFrom ? { lastProcessedFrom: a.lastProcessedFrom } : {}),
      ...(stage.then === 'deck_top' ? { _pendingTop: true } : {}) } as import('../types/effects').LookPickChainAction;
    return needsInteraction(cur, {
      type: 'SEARCH',
      visibleCards: cands,
      lookedCards,
      maxPick: stageMax,
      ...(stage.pickUpTo ? { optional: true } : {}),
      thenAction: lookPickThenAction(stage.then, owner, stage.gateZoneOnly, stage.acceHostFilter, stage.acceHostTargetsStored),
      continuation: cont as EffectAction,
      ...(stage.handOrEnergy ? { handOrEnergy: true } : {}),
      // §6.4 O-2: 「対戦相手は自分のデッキの上から〜見て」＝相手のデッキを相手自身が掘る。
      ...(owner === 'opponent' ? { deckOwner: 'opponent' as const } : {}),
      ...(a.opponentResponds ? { opponentResponds: true } : {}),
    });
  }
  // 残り（公開してまだデッキにあるカード）を remainder へ。
  // then:'deck_top' の予約分は「残り」から外し、remainder を動かしたあとのデッキの一番上に置く。
  const state = ownerState(owner, cur);
  // 後続の「この方法で1枚も〜していない／N枚〜した場合」は最後の stage だけでなく、
  // 1度の公開から選んだ全 stage の合計を見る。
  // §5.3 `O-153`: ただし原文が「この方法／この効果で**場に出た**シグニ」と行き先を名指しする形は
  //   `lastProcessedFrom:'field'` で**場に出た分だけ**へ絞る。⚠行き先は継続へ持ち回さず
  //   「公開札のうち、いま自分の場に居るもの」で判定する（手札行きは場に居ないので自然に落ちる）。
  const fieldNow = new Set(fieldSigniStacks(state).flatMap(z => z ?? []));
  cur = { ...cur, lastProcessedCards: a.lastProcessedFrom === 'field' ? completedPicks.filter(n => fieldNow.has(n)) : completedPicks };
  const stillInDeck = revealed.filter(n => state.deck.includes(n));
  const reservedTop = topReserved.filter(n => stillInDeck.includes(n));
  const rest = stillInDeck.filter(n => !reservedTop.includes(n));
  if (rest.length === 0 && reservedTop.length === 0) return done(cur);
  const deckRest = state.deck.filter(n => !stillInDeck.includes(n));
  const withTop = (deck: string[]) => (reservedTop.length > 0 ? [...reservedTop, ...deck] : deck);
  const topLog = (c: ExecCtx) => (reservedTop.length > 0 ? addLog(c, `${reservedTop.length}枚をデッキの一番上へ戻す`) : c);
  if (a.remainder.location === 'deck') {
    // §5.3 `O-51`＝「残りを**好きな順番で**デッキの一番下／上に置く」（live 71効果がこの型）。
    //   ⚠**予約分（then:'deck_top'）を先にデッキへ戻してから**並び順を問う＝予約は原文で位置が
    //     確定しており、並べ替えの対象ではない。⚠2枚以上のときだけ対話を挟む。
    if (a.remainder.reorder && rest.length >= 2) {
      const pulledDeck = withTop(deckRest);
      const pulled = setOwnerState(owner, { ...state, deck: pulledDeck }, cur);
      const reorderStub: EffectAction = { type: 'STUB', id: 'INTERNAL_REORDER_REMAINDER',
        revealed: [...rest], owner,
        value: a.remainder.position === 'top' ? 'top' : 'bottom' } as StubAction as EffectAction;
      return executeAction(reorderStub, topLog(pulled));
    }
    const orderedRest = a.remainder.shuffle ? shuffle([...rest]) : rest;
    const newDeck = withTop(a.remainder.position === 'bottom' ? [...deckRest, ...orderedRest] : [...orderedRest, ...deckRest]);
    const moved = setOwnerState(owner, { ...state, deck: newDeck }, cur);
    return done(topLog(rest.length > 0
      ? addLog(moved, `残り${rest.length}枚をデッキの${a.remainder.position === 'bottom' ? '一番下' : '上'}へ`)
      : moved));
  }
  if (reservedTop.length > 0) {
    // 残りの行き先がデッキ以外（トラッシュ/エナ）でも、予約分はデッキの一番上へ戻す
    if (a.remainder.location === 'trash') {
      return done(topLog(addLog(setOwnerState(owner, { ...state, deck: withTop(deckRest), trash: [...state.trash, ...rest] }, cur), `残り${rest.length}枚をトラッシュへ`)));
    }
    if (a.remainder.location === 'energy') {
      return done(topLog(addLog(setOwnerState(owner, { ...state, deck: withTop(deckRest), energy: [...state.energy, ...rest] }, cur), `残り${rest.length}枚をエナゾーンへ`)));
    }
    if (a.remainder.location === 'hand') {
      return done(topLog(addLog(setOwnerState(owner, { ...state, deck: withTop(deckRest), hand: [...state.hand, ...rest] }, cur), `残り${rest.length}枚を手札へ`)));
    }
    return done(topLog(setOwnerState(owner, { ...state, deck: withTop(deckRest) }, cur)));
  }
  if (a.remainder.location === 'trash') {
    return done(addLog(setOwnerState(owner, { ...state, deck: deckRest, trash: [...state.trash, ...rest] }, cur), `残り${rest.length}枚をトラッシュへ`));
  }
  // 「残りをエナゾーンに置く」（WX24-P4-022-E2 等）。未対応だと残りが黙ってデッキに残る＝原文と違う盤面になる。
  if (a.remainder.location === 'energy') {
    return done(addLog(setOwnerState(owner, { ...state, deck: deckRest, energy: [...state.energy, ...rest] }, cur), `残り${rest.length}枚をエナゾーンへ`));
  }
  // 「残りを手札に加える」（WX15-083-TRAP＝トラップ設置1枚＋残り手札・タスク12(xlvi)(g)）
  if (a.remainder.location === 'hand') {
    return done(addLog(setOwnerState(owner, { ...state, deck: deckRest, hand: [...state.hand, ...rest] }, cur), `残り${rest.length}枚を手札へ`));
  }
  return done(cur);
}

function execRevealUntilBanishSameLevel(
  a: import('../types/effects').RevealUntilBanishSameLevelAction,
  ctx: ExecCtx,
): ExecResult {
  const state = ctx.ownerState; // 公開はあなたのデッキ
  // デッキ上から revealClass のシグニがめくれるまで公開
  let foundIdx = -1;
  for (let i = 0; i < state.deck.length; i++) {
    const card = ctx.cardMap.get(state.deck[i]);
    if (isSigniCard(card) && (card.CardClass ?? '').includes(a.revealClass)) { foundIdx = i; break; }
  }
  if (foundIdx < 0) {
    // 見つからない：デッキ全体を見たがいない（実質シャッフルのみ）
    const newS: PlayerState = { ...state, deck: shuffle([...state.deck]) };
    return done(addLog(setOwnerState('self', newS, ctx), `デッキに＜${a.revealClass}＞のシグニがなかった`));
  }
  const revealed = state.deck.slice(0, foundIdx + 1);
  const foundCard = ctx.cardMap.get(state.deck[foundIdx]);
  const level = parseInt(foundCard?.Level ?? '0', 10) || 0;
  // 公開したカードをシャッフルしてデッキの一番下へ
  const remaining = state.deck.slice(foundIdx + 1);
  const newDeck = [...remaining, ...shuffle(revealed)];
  const newCtx = setOwnerState('self', { ...state, deck: newDeck }, ctx);
  const logged = addLog(newCtx, `＜${a.revealClass}＞のシグニ（レベル${level}）が公開された`);
  // そのレベルの相手シグニ1体をバニッシュ
  const banishState = ownerState(a.banishOwner, logged);
  const cands = fieldCandidates(banishState, { cardType: 'シグニ', level }, logged.cardMap, logged.effectivePowers, logged.allColorSigniNums, logged.fieldSigniExtraColors);
  if (cands.length === 0) return done(addLog(logged, `レベル${level}の対戦相手のシグニはいなかった`));
  const banishAction: BanishAction = { type: 'BANISH', target: { type: 'SIGNI', owner: a.banishOwner, count: 1, filter: { cardType: 'シグニ', level }, upToCount: false } };
  const scope: TargetScope = a.banishOwner === 'self' ? 'self_field' : 'opp_field';
  return selectOrInteract(cands, 1, false, scope, banishAction, undefined, logged);
}

function revealUntilStopIndex(
  stop: import('../types/effects').RevealUntilStopCondition,
  owner: Owner,
  ctx: ExecCtx,
): { endIndex: number; matched: boolean } {
  const state = ownerState(owner, ctx);
  const ownerSt = owner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = owner === 'self' ? ctx.otherState : ctx.ownerState;
  const resolvedFilter = resolveDynamicFilter(
    stop.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards,
    ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
  );
  let matchingCount = 0;
  let levelSum = 0;
  for (let i = 0; i < state.deck.length; i++) {
    const card = cardOf(ctx.cardMap, state.deck[i]);
    // 🔑デッキ内シグニのレベル上書き（§6.4 O-34(c)）＝`WXK07-034-E1`① で全シグニを Lv4 にしてから
    //   ② の「レベル4のシグニが2枚めくれるまで」を判定する。**停止条件と当たり札判定の両方**に通す
    //   （片方だけだと「止まるのに当たらない／当たるのに止まらない」でズレる）。
    const filterOk = !resolvedFilter
      || matchesFilter(card, resolvedFilter, undefined, undefined, undefined, deckSigniOverrideLevel(state, card));
    if (stop.kind === 'declaredName') {
      if (ownerSt.declared_card_name && card?.CardName === ownerSt.declared_card_name && filterOk) {
        return { endIndex: i, matched: true };
      }
      continue;
    }
    if (!isSigniCard(card) || !filterOk) continue;
    if (stop.kind === 'signiCount') {
      matchingCount++;
      if (matchingCount >= stop.count) return { endIndex: i, matched: true };
    } else {
      levelSum += Number.parseInt(card.Level ?? '0', 10) || 0;
      if (levelSum >= stop.threshold) return { endIndex: i, matched: true };
    }
  }
  return { endIndex: state.deck.length - 1, matched: false };
}

function moveRevealedDirect(
  owner: Owner,
  cards: string[],
  destination: import('../types/effects').RevealUntilDestination,
  ctx: ExecCtx,
): ExecCtx {
  if (cards.length === 0) return ctx;
  const state = ownerState(owner, ctx);
  // CardNum が同じテスト札も「公開した枚数分だけ」抜く。Set/filter だと未公開の同名札まで消える。
  const deck = [...state.deck];
  for (const cardNum of cards) {
    const index = deck.indexOf(cardNum);
    if (index >= 0) deck.splice(index, 1);
  }
  const ordered = destination === 'deck_bottom_shuffled' ? shuffle([...cards]) : cards;
  if (destination === 'hand') return setOwnerState(owner, { ...state, deck, hand: [...state.hand, ...cards] }, ctx);
  if (destination === 'trash') return setOwnerState(owner, { ...state, deck, trash: [...state.trash, ...cards] }, ctx);
  if (destination === 'deck_bottom' || destination === 'deck_bottom_shuffled') {
    return setOwnerState(owner, { ...state, deck: [...deck, ...ordered] }, ctx);
  }
  return ctx;
}

function revealUntilThenAction(
  hit: import('../types/effects').RevealUntilHitSpec,
  owner: Owner,
): EffectAction | null {
  if (hit.destination === 'hand') return { type: 'ADD_TO_HAND', owner } as EffectAction;
  if (hit.destination === 'field') {
    return { type: 'ADD_TO_FIELD', owner, ...(hit.suppressOnPlay ? { suppressOnPlay: true } : {}) } as EffectAction;
  }
  if (hit.destination === 'trash') {
    return { type: 'TRASH', target: { type: 'DECK_CARD', owner, count: 1 } } as EffectAction;
  }
  return null;
}

/**
 * REVEAL_UNTIL: 停止条件・ヒット札・残りの行き先をJSONだけから解決する。
 * EffectText/BurstText は参照しない。公開集合全体を lastProcessedCards に残す。
 */
function execRevealUntil(a: import('../types/effects').RevealUntilAction, ctx: ExecCtx): ExecResult {
  if (a._skip) return done({ ...ctx, lastProcessedCards: [] });
  if (a.optional) {
    const perform = { ...a, optional: false } as import('../types/effects').RevealUntilAction;
    return needsInteraction(addLog(ctx, 'デッキを公開するか選択'), {
      type: 'CHOOSE', count: 1, options: [
        { id: 'reveal', label: '公開する', action: perform, available: true },
        { id: 'skip', label: '公開しない', action: { ...perform, _skip: true }, available: true },
      ],
    });
  }
  const state = ownerState(a.owner, ctx);
  // 🔴2026-12-24（`WXDi-CP01-015-E1`）＝「それよりレベルの低いシグニがめくれるまで」＝基準の「それ」が無ければ公開しない
  //   （旧＝対象のシグニがいなくてもデッキを全部公開してシャッフルしていた）。
  if ((a.stopCondition as { filter?: { levelLtLastProcessed?: boolean } }).filter?.levelLtLastProcessed && !ctx.lastProcessedCards?.length) {
    return done(addLog(ctx, '基準のシグニがいないため公開しない'));
  }
  if (state.deck.length === 0) return done({ ...addLog(ctx, 'デッキが空のため公開しない'), lastProcessedCards: [] });
  const stopResult = revealUntilStopIndex(a.stopCondition, a.owner, ctx);
  const revealed = state.deck.slice(0, Math.max(0, stopResult.endIndex + 1));
  const logged = addLog(ctx, `デッキ上${revealed.length}枚を公開`);
  if (!a.hit) {
    const moved = moveRevealedDirect(a.owner, revealed, a.restDestination, logged);
    return done({ ...moved, lastProcessedCards: revealed });
  }
  const ownerSt = a.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const otherSt = a.owner === 'self' ? ctx.otherState : ctx.ownerState;
  const resolvedHitFilter = resolveDynamicFilter(
    a.hit.filter, ownerSt, ctx.cardMap, otherSt, ctx.lastProcessedCards,
    ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
  );
  const candidates = resolvedHitFilter
    ? revealed.filter(n => {
        const c = cardOf(ctx.cardMap, n);
        // ⚠公開した束はまだデッキ由来なので、停止条件と同じレベル上書きを適用する（§6.4 O-34(c)）。
        return matchesFilter(c, resolvedHitFilter, undefined, undefined, undefined, deckSigniOverrideLevel(state, c));
      })
    : [...revealed];
  const maxPick = a.hit.count === 'ALL' ? candidates.length : Math.min(a.hit.count, candidates.length);
  if (candidates.length === 0 || maxPick === 0) {
    const moved = moveRevealedDirect(a.owner, revealed, a.restDestination, logged);
    return done({ ...moved, lastProcessedCards: revealed });
  }
  const thenAction = revealUntilThenAction(a.hit, a.owner);
  // デッキ下系は現在の採用効果では全件必須ALL。選択UIを挟まず、2束を構造どおり直接移動する。
  if (!thenAction) {
    if (a.hit.upToCount || a.hit.count !== 'ALL') {
      return done(addLog(ctx, 'REVEAL_UNTIL: 選択式のデッキ下移動は未対応'));
    }
    const hitSet = new Set(candidates);
    const rest = revealed.filter(n => !hitSet.has(n));
    let moved = moveRevealedDirect(a.owner, rest, a.restDestination, logged);
    moved = moveRevealedDirect(a.owner, candidates, a.hit.destination, moved);
    return done({ ...moved, lastProcessedCards: revealed });
  }
  const remainder = a.restDestination === 'trash'
    ? { location: 'trash' as const, position: 'bottom' as const }
    : a.restDestination === 'deck_bottom' || a.restDestination === 'deck_bottom_shuffled'
      ? { location: 'deck' as const, position: 'bottom' as const,
          ...(a.restDestination === 'deck_bottom_shuffled' ? { shuffle: true } : {}) }
      : null;
  if (!remainder) return done(addLog(ctx, `REVEAL_UNTIL: 残りの行き先 ${a.restDestination} は選択式処理で未対応`));
  let cappedPick = maxPick;
  if (a.hit.destination === 'field') {
    const emptyZones = state.field.signi.filter(zone => !zone || zone.length === 0).length;
    cappedPick = Math.min(cappedPick, emptyZones);
  }
  if (cappedPick === 0) {
    const moved = moveRevealedDirect(a.owner, revealed, a.restDestination, logged);
    return done({ ...moved, lastProcessedCards: revealed });
  }
  return needsInteraction(logged, {
    type: 'SEARCH', visibleCards: candidates, maxPick: cappedPick,
    optional: a.hit.upToCount ?? false,
    thenAction,
    ...(a.hit.handOrField ? { handOrField: true } : {}),
    // `resumeSearch` の既定は self。相手デッキを公開する形で省くと、未pick札だけが
    // 自分側デッキを探しに行き、相手デッキの公開札が残留する（O-52 WXK01-045 系）。
    deckOwner: a.owner === 'opponent' ? 'opponent' : 'self',
    ...(a.owner === 'opponent' ? { opponentResponds: true } : {}),
    revealRemainder: { cards: revealed, ...remainder },
    lastProcessedCardsAfter: revealed,
  });
}

// REVEAL_UNTIL_TO_HAND: デッキ上から revealClass のシグニ（省略=任意シグニ）がめくれるまで公開し、
// そのシグニを手札に加え、公開した他のカードを restDest（シャッフルしてデッキ下/デッキ下/トラッシュ）へ。
function execRevealUntilToHand(a: import('../types/effects').RevealUntilToHandAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  const legacyStop: import('../types/effects').RevealUntilStopCondition = {
    kind: 'signiCount', count: 1,
    ...(a.revealClass ? { filter: { cardType: 'シグニ', story: a.revealClass } } : {}),
  };
  const stop = a.stopCondition ?? legacyStop;
  const stopResult = state.deck.length === 0
    ? { endIndex: -1, matched: false }
    : revealUntilStopIndex(stop, a.owner, ctx);
  if (!stopResult.matched) {
    // 該当シグニなし：公開した全カード（=デッキ全体）を restDest へ（シャッフル）
    const newS: PlayerState = { ...state, deck: a.restDest === 'trash' ? [] : shuffle([...state.deck]),
      ...(a.restDest === 'trash' ? { trash: [...state.trash, ...state.deck] } : {}) };
    return done(addLog(setOwnerState(a.owner, newS, ctx), `デッキに${a.revealClass ? `＜${a.revealClass}＞の` : ''}シグニがなかった`));
  }
  const foundIdx = stopResult.endIndex;
  const hit = state.deck[foundIdx];
  const revealedRest = state.deck.slice(0, foundIdx); // ヒット手前の公開カード
  const remaining = state.deck.slice(foundIdx + 1);   // 未公開の残りデッキ
  let newDeck: string[];
  let newTrash = state.trash;
  if (a.restDest === 'trash') { newDeck = remaining; newTrash = [...state.trash, ...revealedRest]; }
  else if (a.restDest === 'deck_bottom_shuffled') newDeck = [...remaining, ...shuffle(revealedRest)];
  else newDeck = [...remaining, ...revealedRest];
  const newS: PlayerState = { ...state, deck: newDeck, trash: newTrash, hand: [...state.hand, hit] };
  return done(addLog(setOwnerState(a.owner, newS, ctx),
    `${ctx.cardMap.get(hit)?.CardName ?? hit}を手札に加える（公開${revealedRest.length + 1}枚）`));
}

// REVEAL_UNTIL_TO_FIELD: デッキ上からシグニがめくれるまで公開→そのシグニを場に出し、公開した他のカードをトラッシュへ。
// これを repeat 回繰り返す（WX04-093「惰眠」）。空きゾーンがなく場に出せないシグニはトラッシュへ。
function execRevealUntilToField(a: import('../types/effects').RevealUntilToFieldAction, ctx: ExecCtx): ExecResult {
  if (a.repeat <= 0) return done(ctx);
  const state = ownerState(a.owner, ctx);
  let foundIdx = -1;
  for (let i = 0; i < state.deck.length; i++) {
    const card = ctx.cardMap.get(state.deck[i]);
    if (isSigniCard(card) && (!a.revealClass || (card.CardClass ?? '').includes(a.revealClass))) { foundIdx = i; break; }
  }
  // 該当シグニなし：公開した全カード（=デッキ全体）をトラッシュ。残りデッキが尽きるので繰り返し終了。
  if (foundIdx < 0) {
    if (state.deck.length === 0) return done(addLog(ctx, 'デッキが空のため何もしない'));
    const newS: PlayerState = { ...state, deck: [], trash: [...state.trash, ...state.deck] };
    return done(addLog(setOwnerState(a.owner, newS, ctx),
      `デッキに${a.revealClass ? `＜${a.revealClass}＞の` : ''}シグニがなかった（${state.deck.length}枚をトラッシュ）`));
  }
  const hit = state.deck[foundIdx];
  const revealedRest = state.deck.slice(0, foundIdx); // ヒット手前の公開カード → トラッシュ
  const remaining = state.deck.slice(foundIdx + 1);   // 未公開の残りデッキ
  // ヒットをデッキから除去し、手前の公開カードをトラッシュへ
  let cur = addLog(setOwnerState(a.owner, { ...state, deck: remaining, trash: [...state.trash, ...revealedRest] }, ctx),
    `${ctx.cardMap.get(hit)?.CardName ?? hit}を公開（手前${revealedRest.length}枚をトラッシュ）`);
  const next: import('../types/effects').RevealUntilToFieldAction = {
    type: 'REVEAL_UNTIL_TO_FIELD', owner: a.owner, repeat: a.repeat - 1,
    ...(a.revealClass ? { revealClass: a.revealClass } : {}),
  };
  // 公開したシグニを場に出す
  const fieldState = ownerState(a.owner, cur);
  const signi = [...fieldState.field.signi] as (string[] | null)[];
  const emptyZones = signi.map((z, i) => ({ i, empty: !z || z.length === 0 })).filter(x => x.empty);
  // 配置制限で出せない場合も「場に出すことのできないシグニ」＝原文どおりトラッシュへ送る。
  const blockedRU = emptyZones.length > 0 ? deployLimitBlockedFor(a.owner, hit, cur) : null;
  if (emptyZones.length === 0 || blockedRU) {
    // 場に出せない → トラッシュ（原文「場に出すことのできないシグニはトラッシュに置かれる」）
    cur = addLog(setOwnerState(a.owner, { ...fieldState, trash: [...fieldState.trash, hit] }, cur),
      blockedRU
        ? `${deployLimitLogMessage(blockedRU, ctx.cardMap.get(hit)?.CardName ?? hit)} → トラッシュ`
        : `空きゾーンなし → ${ctx.cardMap.get(hit)?.CardName ?? hit}をトラッシュ`);
    return executeAction(next, cur);
  }
  // 場に出したシグニは lastProcessedCards に蓄積する。呼び出し側（BattleScreen）が
  // このスペル/能力の処理後に【出】(ON_PLAY) を発火するためのキーにする。
  if (emptyZones.length === 1 || (a.owner !== 'self' && a.owner !== 'opponent')) {
    // 空きゾーンが1つ（または非プレイヤー owner）なら選択不要 → 自動配置して継続
    signi[emptyZones[0].i] = [hit];
    cur = addLog(setOwnerState(a.owner, recordNonHandPlacement({ ...fieldState, field: { ...fieldState.field, signi } }, hit), cur),
      `${ctx.cardMap.get(hit)?.CardName ?? hit}を場に出す`);
    cur = { ...cur, lastProcessedCards: [...(cur.lastProcessedCards ?? []), hit] };
    return executeAction(next, cur);
  }
  // 複数空きゾーン：プレイヤーに配置先を選ばせる。残りの繰り返しを continuation に、
  // これまで場に出したシグニを placedSoFar に積んで中断を跨いで追跡する。
  return needsInteraction(cur, {
    type: 'SELECT_SIGNI_ZONE',
    cardNum: hit,
    owner: a.owner,
    continuation: next,
    placedSoFar: cur.lastProcessedCards ?? [],
    fromNonHand: true,
  });
}

function execPlayFree(a: PlayFreeAction, ctxIn: ExecCtx): ExecResult {
  let cands: string[];
  // 🆕2026-12-05（レガシーのルリグ確認・`WX04-003-E1`）＝「対戦相手の手札を**見て**、その中からスペル１枚を…」＝
  //   スペルが無くても手札は全部見る。🔴旧＝見られるのは候補（スペル）だけで、スペルが無ければ何も見られなかった。
  //   ⚠見た中身は本人だけのログ（`LOOK_OPP_LIFE_TOP` の opp_hand と同じ規約＝共有ログには枚数だけ）。
  const ctx = a.source === 'opp_hand' && ctxIn.otherState.hand.length > 0
    ? addPrivateLog(addLog(ctxIn, `対戦相手の手札${ctxIn.otherState.hand.length}枚を確認`),
        `対戦相手の手札＝${ctxIn.otherState.hand.map(n => cardOf(ctxIn.cardMap, n)?.CardName ?? n).join('、')}`)
    : ctxIn;

  if (a.source === 'hand') {
    cands = handCandidates(ctx.ownerState, a.filter, ctx.cardMap, ctx.treatAsClassAllZones);
  } else if (a.source === 'opp_hand') {
    cands = handCandidates(ctx.otherState, a.filter, ctx.cardMap, ctx.treatAsClassAllZones);
  } else if (a.source === 'opp_trash') {
    cands = trashCandidates(ctx.otherState, a.filter, ctx.cardMap, ctx.treatAsClassAllZones);
  } else if (a.source === 'trash') {
    // 🆕**あなたのトラッシュ**（`WX25-P1-022-E2`）。⚠`PLAY_FREE_FROM_TRASH` は「必ずコスト無し」型なので、
    //   「コストは支払う」（`ignoreCost:false`）を書けるこちらへ載せる。
    cands = trashCandidates(ctx.ownerState, a.filter, ctx.cardMap, ctx.treatAsClassAllZones);
  } else {
    // lrig_deck: ルリグデッキの先頭から対象を探す
    cands = (ctx.ownerState.lrig_deck ?? []).filter(n => matchesFilter(ctx.cardMap.get(n), a.filter));
  }

  // costThreshold: 使用コストの合計が閾値以下のカードに限定（WX04-011「コストの合計が３以下の青のアーツ」）
  const dynamicThreshold = a.costThresholdFromPaidCount
    ? (a.costThresholdFromPaidCount.source === 'discard'
        ? (ctx.ownerState.last_activated_discard_count ?? 0)
        : (ctx.ownerState.last_cost_energy_trash_count ?? 0))
      + (a.costThresholdFromPaidCount.plus ?? 0)
    : undefined;
  const costThreshold = dynamicThreshold ?? a.costThreshold;
  if (costThreshold != null) {
    cands = cands.filter(n => {
      const c = ctx.cardMap.get(n);
      const total = parseEnergyCosts(c?.Cost ?? '').reduce((s, e) => s + e.count, 0);
      return total <= costThreshold;
    });
  }
  // useTimingIncludes: 使用タイミングに指定アイコンを含むカードに限定（WX04-011「使用タイミングに《メインフェイズアイコン》を含む」）
  if (a.useTimingIncludes) {
    cands = cands.filter(n => (ctx.cardMap.get(n)?.Timing ?? '').includes(a.useTimingIncludes!));
  }

  // 🆕`targetsLastProcessed`＝「**その**スペル」＝直前に処理したカード自身に限る（`WX24-P4-040-E2`）。
  if (a.targetsLastProcessed) {
    const lastPF = new Set(ctx.lastProcessedCards ?? []);
    cands = cands.filter(n => lastPF.has(n));
  }
  // 🔴🆕**§5.3 `O-264`＝`ignoreRestrictions` をここで初めて「読む」。**
  //   原文「**限定条件を無視して**使用する」の有無で挙動が分かれるはずが、旧実装は engine のどこでも
  //   `Restriction` を見ておらず、**フラグが有っても無くても常に無視**していた（＝過剰実行かつ死にキー）。
  //   ⚠`census:deadstate` では見つからない（あれは `PlayerState` のキーしか走査しない）。
  //   🔑判定は `meetsRestriction` の**1本だけ**を使う（アーツUI・スペルUI・グロウと同じ関数＝
  //   写経すると「UI では使えないのに効果からは使える」型の無言のズレになる）。
  if (!a.ignoreRestrictions) {
    const lrigNum = ctx.ownerState.field.lrig.at(-1);
    const lrigClassPF = effectiveLrigClass(ctx.ownerState, cardOf(ctx.cardMap, lrigNum ?? '')?.CardClass);
    cands = cands.filter(n => meetsRestriction(cardOf(ctx.cardMap, n)?.Restriction ?? '', lrigClassPF));
  }
  if (!a.grantUseThisTurn) cands = cands.filter(n => canUseByEffect(ctx, n));
  if (cands.length === 0) return done(addLog(ctx, 'PlayFree: 対象なし'));

  // opp_hand: 相手の手札から選んだスペルを「あなたの手札にあるかのように」コストなしで使用する（WX04-003）。
  // STUB 'PLAY_FREE' が選択カードの主効果を実際に実行し、使用後は持ち主（相手）のトラッシュへ送る。
  // その他のソース（self hand / opp_trash / lrig_deck）は従来どおりのプレースホルダー（暫定）。
  // 🆕**§5.3 `O-185`（2026-09-04）＝「このターン、あなたはそれらを使用してもよい」は許可を積むだけ。**
  //   🔴旧はここが `ADD_TO_HAND` に落ちていたので、**選んだスペルが手札に来ていた**
  //   （`source:'opp_trash'` では**相手のトラッシュから奪う**）＝原文と別物だった。
  //   ⚠**カードは動かさない**（トラッシュに置いたまま使用可能にする）。使用時のコストは
  //   `USE_SPELL_FROM_TRASH_PAYING_COST` 側が印刷コストから請求する。
  // 🔴🆕**§5.3 `O-264`（2026-09-06）＝`opp_hand` 以外はプレースホルダーだった。**
  //   旧実装は `ADD_TO_HAND{owner:'self'}` へ落としており、原文「**使用する**」に対して
  //   ①`source:'hand'`＝**手札のカードを手札に入れる＝完全な無言 no-op**（live 6効果）
  //   ②`source:'opp_trash'`／`'lrig_deck'`＝**相手/自分のカードを手札へ移す別効果**に化けていた。
  //   ⇒ **使用の実体は `STUB{PLAY_FREE}` の1本**（`execStubPart2`）＝全ソースをそこへ向ける。
  //   ⚠`grantUseThisTurn` だけは別物（`O-185`＝カードを動かさず「このターン使用してよい」許可を積む）。
  const thenAction: EffectAction = a.grantUseThisTurn
    ? ({ type: 'STUB', id: 'INTERNAL_GRANT_TRASH_SPELL_USE',
         value: a.source === 'opp_trash' ? 'opponent' : 'self' } as StubAction)
    : ({ type: 'STUB', id: 'PLAY_FREE' } as StubAction);

  // 「使用してもよい」（`optional`）だけ0枚で確定（辞退）できる。
  // 🔴2026-12-04＝旧は `optional` を渡さず SEARCH の既定（辞退可）に任せていた＝原文「使用する」の live 7効果
  //   （`PR-466-E3`・`WX21-038-E1` ほか）でも使わずに終われた。⚠候補は上で1枚以上を確かめ済み＝必須でも詰まらない。
  return needsInteraction(ctx, {
    type: 'SEARCH',
    visibleCards: cands,
    maxPick: 1,
    optional: a.optional || !!a.grantUseThisTurn,
    thenAction,
  });
}

// §6.1 タスク7: トラッシュ（スペル）/ルリグトラッシュ（アーツ）からコストの合計が閾値以下のカードを選び、
// コストを支払わずに使用する（WX09-012-E2／WX19-002-E4）。使用の実体は STUB 'USE_SPELL_FROM_TRASH'
// （フリープレイ系＝主効果を実行。スペルはトラッシュに残置・アーツはルリグトラッシュに残置）。
function execPlayFreeFromTrash(a: PlayFreeFromTrashAction, ctx: ExecCtx): ExecResult {
  const isArts = a.filter?.cardType === 'アーツ';
  const zone = isArts ? (ctx.ownerState.lrig_trash ?? []) : ctx.ownerState.trash;
  const cands = zone.filter(n => {
    const c = ctx.cardMap.get(n);
    if (!matchesFilter(c, a.filter)) return false;
    const total = parseEnergyCosts(c?.Cost ?? '').reduce((s, e) => s + e.count, 0);
    return total <= a.costThreshold && canUseByEffect(ctx, n);
  });
  if (cands.length === 0) return done(addLog(ctx, 'PlayFreeFromTrash: 対象なし'));
  // SEARCH は0枚選択で確定でき、「使用してもよい」（辞退）に対応する
  return needsInteraction(ctx, {
    type: 'SEARCH',
    visibleCards: cands,
    maxPick: a.maxCount,
    thenAction: ({ type: 'STUB', id: 'USE_SPELL_FROM_TRASH' } as StubAction) as EffectAction,
  });
}

function execCostIncrease(a: CostIncreaseAction, ctx: ExecCtx): ExecResult {
  // NEXT_OPP_TURN: 「次の対戦相手のターン、相手のコストが増える」＝キャスター(self)側へ保持し、
  // 相手ターンのコスト計算で参照する（power_mods_until_opp_turn と同型のライフサイクル）。
  if (a.duration === 'NEXT_OPP_TURN') {
    const selfS = ownerState('self', ctx);
    // 🆕2026-11-27（`O-548`）＝カード名で縛る（宣言名／直接指定）。宣言名が無ければ何もしない（fail-closed）。
    const nameCI = a.cardName ?? (a.cardNameFromDeclared ? selfS.declared_card_name : undefined);
    if (a.cardNameFromDeclared && !nameCI) return done(addLog(ctx, 'コスト増加：宣言したカード名が無いため何もしない'));
    const entry = { targetCardType: a.targetCardType, amount: a.amount, ...(nameCI ? { cardName: nameCI } : {}) };
    const newSelf: PlayerState = {
      ...selfS,
      opp_cost_up_until_opp_turn: [...(selfS.opp_cost_up_until_opp_turn ?? []), entry],
    };
    return done(addLog(setOwnerState('self', newSelf, ctx), `次の相手ターン、相手の${nameCI ? `《${nameCI}》` : a.targetCardType}コスト+${a.amount.map(e => e.count + e.color).join('')}`));
  }
  const tgtOwner = a.targetOwner === 'self' ? 'self' : 'opponent';
  const state = ownerState(tgtOwner, ctx);
  const mod = {
    direction: 'increase' as const,
    targetCardType: a.targetCardType,
    amount: a.amount,
    // UNTIL_END_OF_TURN（action 側の語彙）は cost_modifiers のターン境界クリア条件 'END_OF_TURN' へ正規化する
    // （そのまま通すと until 不一致で永続化する。WXK11-003①「このターン」）
    until: (a.duration === 'UNTIL_END_OF_TURN' ? 'END_OF_TURN' : (a.duration ?? 'PERMANENT')) as 'END_OF_TURN' | 'NEXT_TURN' | 'PERMANENT',
  };
  const newS: PlayerState = {
    ...state,
    cost_modifiers: [...(state.cost_modifiers ?? []), mod],
  };
  return done(addLog(setOwnerState(tgtOwner, newS, ctx), `${a.targetCardType}コスト+${a.amount.map(e => e.count + e.color).join('')}`));
}

function execPowerModifyPerField(a: PowerModifyPerFieldAction, ctx: ExecCtx): ExecResult {
  // excludeSelf は「カウント対象から効果元自身を除く」。対象候補の先頭ではなく sourceCardNum が基準。
  // cardType がルリグならセンター＋左右アシストも数える（CONTINUOUS collector と同じ盤面定義）。
  const countTypes = a.countFilter.cardType === undefined ? []
    : Array.isArray(a.countFilter.cardType) ? a.countFilter.cardType
    : [a.countFilter.cardType];
  const countsLrig = countTypes.includes('ルリグ') || countTypes.includes('アシストルリグ');
  const countCardsInState = (s: PlayerState) => {
    // 🆕**ゾーン状態フィルタ（`hasUnderCards` 等）は `matchesFilter` を素通りする**ので zoneIdx で別評価する
    //   （2026-08-31 §5.2・`WXDi-P15-051-E1`「**下にカードがある**あなたのシグニ1体につき」）。
    //   ⚠ルリグ側には zoneIdx が無い＝ゾーン状態キーは当たらない（シグニ専用の語彙）。
    const signi = fieldSigniStacks(s).flatMap((stack, zi) => stack?.at(-1)
      ? [{ cn: stack.at(-1)!, zi }] : []);
    const lrigs = countsLrig
      ? lrigZoneTops(s.field).flatMap(n => n ? [{ cn: n, zi: -1 }] : []) : [];
    return [...signi, ...lrigs].filter(({ cn, zi }) => {
      if (a.excludeSelf && cn === ctx.sourceCardNum) return false;
      if (!matchesFilter(cardOf(ctx.cardMap, cn), a.countFilter)) return false;
      return zi < 0 || matchesStateFilter(s, zi, a.countFilter, ctx.cardMap);
    }).length;
  };

  const fieldCount = a.countOwner === 'any'
    ? countCardsInState(ctx.ownerState) + countCardsInState(ctx.otherState)
    : countCardsInState(ownerState(a.countOwner, ctx));

  if (fieldCount === 0) return done(ctx);

  const delta = a.deltaPerUnit * fieldCount;
  // thisCardOnly は候補が効果元1体に確定しているため、既存の PER_FIELD と同じく対話を挟まず適用する。
  const target = a.target.filter?.thisCardOnly
    ? { ...a.target, count: 'ALL' as const }
    : a.target;
  const pmAction: PowerModifyAction = { type: 'POWER_MODIFY', target, delta, duration: a.duration };
  return execPowerModify(pmAction, ctx);
}

function execPlaceUnderSigni(a: import('../types/effects').PlaceUnderSigniAction, ctx: ExecCtx): ExecResult {
  const sourceCardNum = ctx.sourceCardNum;
  if (!sourceCardNum) return done(ctx);

  // ソースシグニが場（シグニゾーン／チアゾーン＝§5.3 `O-542`(b)）にいなければ何もしない
  if (!fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(sourceCardNum))) return done(ctx);

  if (a.source === 'deck_top') {
    const count = Math.min(a.count, ctx.ownerState.deck.length);
    if (count === 0) return done(ctx);
    const cards = ctx.ownerState.deck.slice(0, count);
    const newOwner = placeUnderFieldSigni({ ...ctx.ownerState, deck: ctx.ownerState.deck.slice(count) }, sourceCardNum, cards);
    if (!newOwner) return done(ctx);
    return done(addLog({ ...ctx, ownerState: newOwner }, `デッキの上から${count}枚を${cardOf(ctx.cardMap, sourceCardNum)?.CardName ?? sourceCardNum}の下に置く`));
  }

  // trash/hand/energy/field: SELECT_TARGET インタラクション
  const state = ctx.ownerState;
  // LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）: 自分のトラッシュがロック中は「下に置く」も領域移動なので不可。
  if (a.source === 'trash' && isOwnTrashMoveLocked('self', ctx)) {
    return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
  }
  // 🆕`'field'`（2026-09-02 §5.3 `O-60` 第16バッチ）＝自分の場のシグニを効果元の下へ置く。
  // ⚠**効果元自身は候補から外す**（自分の下に自分は置けない）／**各ゾーンの頂点だけ**を候補にする
  //   （下に埋まっているカードは「場のシグニ」ではない）。旧 `STUB{PLACE_SIGNI_UNDER_SELF_OPT}` と同じ式。
  const srcList = a.source === 'trash' ? state.trash :
                  a.source === 'hand'  ? state.hand  :
                  a.source === 'field' ? state.field.signi.flatMap(stack => {
                    const top = stack?.at(-1);
                    return top && top !== sourceCardNum ? [top] : [];
                  }) :
                                          state.energy;
  const cands = srcList.filter(cn => !isEffectImmuneTarget({ type: 'POWER_MODIFY' }, cn, ctx)).filter(cn => {
    const card = ctx.cardMap.get(cn);
    return !a.filter || matchesFilter(card, a.filter);
  });
  if (cands.length === 0) return done(ctx);
  const thenAction: import('../types/effects').PlaceUnderSourceSigniAction =
    { type: 'PLACE_UNDER_SOURCE_SIGNI', fromLocation: a.source as 'trash' | 'hand' | 'energy' | 'field' };
  const scope: TargetScope = a.source === 'hand' ? 'self_hand' :
                              a.source === 'energy' ? 'self_energy' :
                              a.source === 'field' ? 'self_field' : 'self_trash';
  return selectOrInteract(cands, a.count, a.upToCount ?? false, scope, thenAction, undefined, ctx, false, { selectionConstraint: a.selectionConstraint });
}

function execTakeFromUnderSigni(a: import('../types/effects').TakeFromUnderSigniAction, ctx: ExecCtx): ExecResult {
  let cands: string[] = [];
  let scope: TargetScope = 'self_field';
  // 🆕§5.3 `O-542`(b)＝チアゾーンのシグニの下（`cheer_under`）も「シグニの下」＝`fieldSigniStacks` の4番目の重なりで読む。
  const stacksTFU = fieldSigniStacks(ctx.ownerState);
  if (a.fromThis && ctx.sourceCardNum) {
    const zoneIdx = stacksTFU.findIndex(s => s?.includes(ctx.sourceCardNum!));
    if (zoneIdx !== -1) {
      const stack = stacksTFU[zoneIdx]!;
      // under-cards = all except the last (top) card
      cands = stack.slice(0, -1).filter(cn => !a.filter || matchesFilter(cardOf(ctx.cardMap, cn), a.filter));
    } else {
      // ON_LEAVE_FIELD では発火元は既に場を離れ、直前の下カードはルール処理でトラッシュにある。
      // StackEntry→ExecCtx で運ばれた既存スナップショットとの積集合だけを候補にする。
      const allowed = new Set(ctx.leftFieldUnderCards ?? []);
      cands = movableTrashCandidates('self', ctx.ownerState, a.filter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'field')
        .filter(cn => allowed.has(cn));
      scope = 'self_trash';
    }
  } else {
    stacksTFU.forEach(stack => {
      if (!stack || stack.length <= 1) return;
      if (a.hostFilter && !matchesFilter(cardOf(ctx.cardMap, stack.at(-1)!), a.hostFilter)) return;
      stack.slice(0, -1).forEach(cn => {
        if (!a.filter || matchesFilter(cardOf(ctx.cardMap, cn), a.filter)) cands.push(cn);
      });
    });
  }
  if (cands.length === 0) return done(ctx);
  // 🆕`count:'ALL'`＝「下からカードを**好きな枚数**」（`WXDi-P11-077-E1`）＝候補全部を上限にする。
  const takeCount = a.count === 'ALL' ? cands.length : a.count;
  // 🆕§5.3 `O-543`＝行き先が場（`WX26-P1-102-E2`）＝選んだ札を `ADD_TO_FIELD` へ渡す
  //   （`ADD_TO_FIELD` は下のカードからも取り除く・`unplaceableCards` の印もそちらで付く）。
  if (a.destination === 'field') {
    return selectOrInteract(cands, takeCount, a.upToCount ?? false, scope,
      { type: 'ADD_TO_FIELD', owner: 'self' } as EffectAction, undefined, ctx);
  }
  // 🆕`selectionConstraint`（2026-09-14・§5.3 `O-372` 第4バッチ）＝「それぞれレベルの異なる」等。
  //   ⚠渡さないと同じレベルの札でも払えてしまう（原文より緩い）。
  return selectOrInteract(cands, takeCount, a.upToCount ?? false, scope, a, undefined, ctx, false,
    a.selectionConstraint ? { selectionConstraint: a.selectionConstraint } : undefined);
}

/**
 * 🆕2026-12-21＝対象のアタック無効を登録する。3つの形を別々の置き場に入れる：
 * 「次にそれがアタックしたとき」＝`negated_attacks`（1回で消費）／「それがアタックしたとき」＝`negated_attacks_every`（毎回）／
 * 「それがアタックしたとき、手札をN枚捨てないかぎり」＝`negated_attacks_escape`（毎回・公式FAQ `SPDi43-24`。重ねて受けたら必要枚数を足す）。
 */
function registerAttackNegation(s: PlayerState, cardNum: string, a: import('../types/effects').NegateAttackAction): PlayerState {
  if (a.escapeDiscard) {
    const prev = s.negated_attacks_escape ?? {};
    return { ...s, negated_attacks_escape: { ...prev, [cardNum]: (prev[cardNum] ?? 0) + a.escapeDiscard } };
  }
  if (a.everyAttack) return { ...s, negated_attacks_every: [...new Set([...(s.negated_attacks_every ?? []), cardNum])] };
  return { ...s, negated_attacks: [...(s.negated_attacks ?? []), cardNum] };
}

function execNegateAttack(a: import('../types/effects').NegateAttackAction, ctx: ExecCtx): ExecResult {
  // 🔴2026-12-24（`WXDi-CP02-033`）＝「そのカードと同じレベルの」等の動的な絞り込みを解決してから候補を集める（旧＝素通り＝必ず無効にできた）。
  a = withResolvedTargetFilter(a, ctx);
  // 🆕2026-12-24（§5.3 `O-610`）＝「アタックしているシグニ１体」（どちらの場とも書いていない）＝いまアタックしている側。
  if (a.target.owner === 'any' && a.attackingOnly) {
    const side: Owner = !attackingSigniOf(ctx.otherState) && attackingSigniOf(ctx.ownerState) ? 'self' : 'opponent';
    return execNegateAttack({ ...a, target: { ...a.target, owner: side } }, ctx);
  }
  const tgtOwner = a.target.owner === 'any' ? 'opponent' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  // CENTER_LRIG_OR_SIGNI:「ルリグかシグニ」を候補に（G154 BURST）。それ以外はシグニ候補。
  let cands: string[];
  if (a.target.type === 'CENTER_LRIG_OR_SIGNI') {
    // 🆕§5.3 `O-557`＝原文「対戦相手の**ルリグ**かシグニ」（`includeAssistLrig`）はアシストルリグも候補（`WX26-P1-008-E1`）。
    const lrigTops = (a.target.includeAssistLrig ? lrigZoneTops(state.field) : [state.field.lrig.at(-1)])
      .filter((n): n is string => !!n);
    const signiCands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
    cands = [...lrigTops, ...signiCands];
    // ⚠**アシストルリグのアタック**は `lrigTop`（センター）ではないので、候補に入れないと
    //   `attackingOnly` の絞り込みで消えて無言 no-op になる（意味照合 段2・`WXDi-P09-036-E1`）。
    const atkLrigC = attackingLrigOf(state);
    if (atkLrigC && !cands.includes(atkLrigC)) cands = [atkLrigC, ...cands];
  } else if (a.target.type === 'LRIG') {
    // 「対戦相手のセンタールリグがアタックしたとき、そのアタックを無効にする」（WXK10-012②）＝ルリグ単独対象。
    // 🆕2026-12-24＝「対戦相手の**ルリグ**１体を対象とし」（`includeAssistLrig`・`WXDi-P05-003`①）はアシストルリグも候補。
    cands = (a.target.includeAssistLrig ? lrigZoneTops(state.field) : [state.field.lrig.at(-1)]).filter((n): n is string => !!n);
  } else {
    cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  }
  // attackingOnly（「対戦相手の**アタックしている**シグニ1体」）＝候補はいま宣言中のアタッカーだけ。
  // 宣言中のアタッカーが居なければ空振り（この効果は ON_OPP_SIGNI_ATTACK 窓でしか撃てないので通常は必ず1体）。
  if (a.attackingOnly) {
    // 🆕**ルリグのアタックも「いまアタックしている」に含める**（意味照合 段2・`WXDi-P09-036-E1`）＝
    //   原文「対戦相手のシグニかルリグ１体がアタックしたとき…そのアタックを無効にする」。
    //   ⚠`target.type:'SIGNI'` の既存効果は候補にルリグが入らないので挙動は変わらない。
    const atkLrig = attackingLrigOf(state);
    cands = cands.filter(n => n === attackingSigniOf(state) || (!!atkLrig && n === atkLrig));
  }
  // ⚠`damageOnly`（§5.3 `O-575`）はアタックを無効にしない＝「アタックは無効にならない」耐性では外さない。
  if (tgtOwner === 'opponent' && !a.damageOnly && ctx.otherAttackNegationProtectedNums?.size) {
    cands = cands.filter(n => !ctx.otherAttackNegationProtectedNums!.has(n));
  }
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (cands.length === 0) return done(ctx);
  // 🆕**§5.3 `O-220` 第1バッチ（2026-09-02）＝`attackingOnly` は選択UIを開かずに即適用する。**
  // 🔴**3点契約の③後半（即適用分岐）と同じ形**＝候補は「いま宣言中のアタッカー」1体で一意なのに
  //   `selectOrInteract` は候補1件でも必ず問いを出す＝**支払いのあとに「1枚しかない札を選べ」という
  //   無意味なモーダルが挟まる**（【トラップ】窓＝相手のアタック中に開くので実機で特に目立つ）。
  // ⚠`count:'ALL'` は下の一括登録へ落とす（複数体を一度に無効化する形は別軸）。
  if ((a.attackingOnly || a.targetsStored || a.fixedCardNums) && a.target.count !== 'ALL') {
    let curNA = ctx;
    for (const n of cands) {
      const r = applyDirectAction(a, n, curNA);
      if (!r.done) return r;
      curNA = { ...curNA, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
    }
    return done(curNA);
  }

  if (a.target.count === 'ALL') {
    const s = ownerState(tgtOwner, ctx);
    const newS = cands.reduce((st, n) => registerAttackNegation(st, n, a), s);
    return done(addLog(setOwnerState(tgtOwner, newS, ctx), `${cands.length}体のシグニのアタックを無効化`));
  }
  const cnt = resolveNum(a.target.count);
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  return selectOrInteract(cands, cnt, a.target.upToCount ?? false, scope, a, undefined, ctx, false, { selectionConstraint: a.target.selectionConstraint });
}

function execAwakenSigni(a: import('../types/effects').AwakenSigniAction, ctx: ExecCtx): ExecResult {
  const targets = a.targetsStored ? (ctx.storedTargetCards ?? [])
    : a.targetsLastProcessed ? (ctx.lastProcessedCards ?? []) : (ctx.sourceCardNum ? [ctx.sourceCardNum] : []);
  const fieldTargets = targets.filter(n => fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === n));
  if (fieldTargets.length === 0) return done(ctx);
  const awakened = [...(ctx.ownerState.awakened_signi ?? [])];
  // 「ターン終了時まで」は**この効果で新しく覚醒した札だけ**を外す（もとから覚醒していた札は場を離れるまで覚醒のまま）。
  const temporary = [...(ctx.ownerState.awakened_until_turn_end ?? [])];
  for (const n of fieldTargets) {
    if (awakened.includes(n)) continue;
    awakened.push(n);
    if (a.untilEndOfTurn) temporary.push(n);
  }
  const newOwner = { ...ctx.ownerState, awakened_signi: awakened,
    ...(a.untilEndOfTurn ? { awakened_until_turn_end: temporary } : {}) };
  return done(addLog({ ...ctx, ownerState: newOwner }, `${fieldTargets.join('・')}が覚醒状態になった`));
}

function execDrawPerFieldCount(a: import('../types/effects').DrawPerFieldCountAction, ctx: ExecCtx): ExecResult {
  const countState = ownerState(a.countOwner, ctx);
  let fieldCount = 0;
  for (let zi = 0; zi < fieldSigniStacks(countState).length; zi++) {
    const stack = fieldSigniStacks(countState)[zi];
    if (!stack || stack.length === 0) continue;
    const card = ctx.cardMap.get(stack[stack.length - 1]);
    // カード属性フィルタ（クラス/色/レベル等）に加えて、盤面ステート（凍結/ダウン等）も評価する
    if (!matchesFilter(card, a.countFilter)) continue;
    if (!matchesStateFilter(countState, zi, a.countFilter, ctx.cardMap)) continue;
    fieldCount++;
  }
  if (fieldCount === 0) return a.recordDrawn ? done({ ...ctx, lastProcessedCards: [] }) : done(ctx);
  const drawCount = a.drawPerUnit * fieldCount;
  const drawn = executeAction({ type: 'DRAW', owner: 'self', count: drawCount }, ctx);
  // 🆕`recordDrawn`（2026-09-14・§5.3 `O-372` 第2バッチ）＝**実際に引いた札**を後続へ渡す。
  // ⚠`execDraw` は手札の**末尾に足す**ので、増えたぶんがそのまま引いた札（デッキ切れで少なく引いた回も合う）。
  // 🔴**opt-in**＝既定で上書きすると、直前ステップの選択を読む効果が壊れる（`WDK15-001-E3` ほか）。
  if (!a.recordDrawn || !drawn.done) return drawn;
  const drawnCards = drawn.ownerState.hand.slice(ctx.ownerState.hand.length);
  return { ...drawn, lastProcessedCards: drawnCards };
}

function execDrawPerLrigLevel(a: import('../types/effects').DrawPerLrigLevelAction, ctx: ExecCtx): ExecResult {
  const lrigState = ownerState(a.lrigOwner, ctx);
  const lrigNum = lrigState.field.lrig.at(-1);
  const lv = parseInt(ctx.cardMap.get(lrigNum ?? '')?.Level ?? '0', 10);
  if (isNaN(lv) || lv <= 0) return a.recordDrawn ? done({ ...ctx, lastProcessedCards: [] }) : done(ctx);
  const drawCount = a.drawPerLevel * lv;
  if (drawCount <= 0) return a.recordDrawn ? done({ ...ctx, lastProcessedCards: [] }) : done(ctx);
  const drawn = executeAction({ type: 'DRAW', owner: a.owner, count: drawCount }, ctx);
  // 🆕`recordDrawn`（2026-12-12・`WDK07-E09-E2`）＝実際に引いた札を後続へ（`execDrawPerFieldCount` と同じ・opt-in）。
  if (!a.recordDrawn || !drawn.done) return drawn;
  const before = ownerState(a.owner, ctx).hand.length;
  const drawnCards = ownerState(a.owner, { ...ctx, ownerState: drawn.ownerState, otherState: drawn.otherState }).hand.slice(before);
  // ⚠`lastProcessedCount` も揃える＝`{$ref:'last_processed_count'}` はこちらを優先して読む（前の段の値が残ると枚数がずれる）。
  return { ...drawn, lastProcessedCards: drawnCards, lastProcessedCount: drawnCards.length };
}

function execEnergyChargePerLrigLevel(a: import('../types/effects').EnergyChargePerLrigLevelAction, ctx: ExecCtx): ExecResult {
  const lrigState = ownerState(a.lrigOwner, ctx);
  const lrigNum = lrigState.field.lrig.at(-1);
  const lv = parseInt(ctx.cardMap.get(lrigNum ?? '')?.Level ?? '0', 10);
  if (isNaN(lv) || lv <= 0) return done(ctx);
  const chargeCount = a.chargePerLevel * lv;
  if (chargeCount <= 0) return done(ctx);
  return executeAction({ type: 'ENERGY_CHARGE_FROM_DECK', owner: a.owner, count: chargeCount }, ctx);
}

function execEnergyChargeFromDeckPerFieldCount(a: import('../types/effects').EnergyChargeFromDeckPerFieldCountAction, ctx: ExecCtx): ExecResult {
  const countState = ownerState(a.countOwner, ctx);
  let fieldCount = 0;
  for (let zi = 0; zi < fieldSigniStacks(countState).length; zi++) {
    const stack = fieldSigniStacks(countState)[zi];
    if (!stack || stack.length === 0) continue;
    const top = stack[stack.length - 1];
    // excludeSelf（「他の」）: 効果元シグニ自身はカウントから除外
    if (a.countFilter.excludeSelf && top === ctx.sourceCardNum) continue;
    const card = ctx.cardMap.get(top);
    if (!matchesFilter(card, a.countFilter)) continue;
    if (!matchesStateFilter(countState, zi, a.countFilter, ctx.cardMap)) continue;
    fieldCount++;
  }
  if (fieldCount === 0) return done(ctx);
  const chargeCount = a.chargePerUnit * fieldCount;
  return executeAction({ type: 'ENERGY_CHARGE_FROM_DECK', owner: a.owner, count: chargeCount }, ctx);
}

function execPowerModifyPerLrigLevel(a: PowerModifyPerLrigLevelAction, ctx: ExecCtx): ExecResult {
  const lrigState = a.lrigOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const lv = a.useLastDownedLrigLevelSum
    ? (ctx.seqVars?.lastDownedLrigLevelSum ?? ctx.ownerState.last_lrig_down_level_sum ?? 0)
    : a.sumFieldLrigLevels
      ? lrigZoneTops(lrigState.field).reduce((sum, n) => {
          const level = parseInt(cardOf(ctx.cardMap, n ?? '')?.Level ?? '0', 10);
          return sum + (Number.isFinite(level) ? level : 0);
        }, 0)
      : parseInt(cardOf(ctx.cardMap, lrigState.field.lrig.at(-1) ?? '')?.Level ?? '0', 10);
  if (isNaN(lv) || lv === 0) return done(ctx);

  const delta = a.deltaPerLevel * lv;
  const tgtOwner = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  let cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (cands.length === 0) return done(ctx);

  function applyMod(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgtOwner, c);
    const mods = [...(s.temp_power_mods ?? []), ...selected.map(cardNum => ({ cardNum, delta }))];
    return addLog(setOwnerState(tgtOwner, { ...s, temp_power_mods: mods }, c),
      `パワー${delta > 0 ? '+' : ''}${delta}（ルリグlv${lv}×${a.deltaPerLevel}）`);
  }

  // 対象宣言済み／任意コスト前に焼き込み済みなら、再選択せず同じ対象へ適用する。
  if (a.targetsStored || a.fixedCardNums) return done(applyMod(cands, ctx));
  if (a.target.count === 'ALL') return done(applyMod(cands, ctx));
  const count = resolveNum(a.target.count);
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  // 選択後は解決済み delta の POWER_MODIFY を適用（applyDirectAction が直接処理。
  // PER_LRIG_LEVEL case 欠落による default 再入＝同一SELECT_TARGET無限再発行を回避。続き93）。
  const pmAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, pmAction, undefined, ctx);
}

// POWER_MODIFY_PER_LEVEL_SUM（ACTIVATED/INSTANT 一回限り）: 指定オーナー場のフィルタ一致シグニのレベル合計 × deltaPerLevel を、
// 選択した対象シグニへ temp_power_mods で付与する（CONTINUOUS 版は calcFieldPowers 側で処理）。WX04-103。
function execPowerModifyPerLevelSum(a: import('../types/effects').PowerModifyPerLevelSumAction, ctx: ExecCtx): ExecResult {
  const countState = a.countOwner === 'self' ? ctx.ownerState : ctx.otherState;
  let levelSum = 0;
  for (const s of fieldSigniStacks(countState)) {
    if (!s || s.length === 0) continue;
    const sNum = s[s.length - 1];
    if (a.excludeSelf && sNum === ctx.sourceCardNum) continue;
    const sCard = ctx.cardMap.get(sNum);
    if (!matchesFilter(sCard, a.countFilter)) continue;
    const lv = parseInt(sCard?.Level ?? '', 10);
    if (!isNaN(lv)) levelSum += lv;
  }
  if (levelSum === 0) return done(addLog(ctx, 'レベル合計0のためパワー修正なし'));
  const delta = a.deltaPerLevel * levelSum;
  const tgtOwner: Owner = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  let cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
  // 🆕**§5.3 `O-451`（2026-09-15）＝`targetsStored` の消費地点**（`O-413` の正準形から来る `WXK10-089-E1`）。
  //   絞らないと**宣言した対象と別のシグニへ当たる**。
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (cands.length === 0) return done(ctx);
  // 解決済み delta の POWER_MODIFY を thenAction にして適用（applyDirectAction が直接処理。再帰ループを避ける）
  const pmAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  // 🆕**§5.3 `O-535`（2026-09-19）＝宣言済み／焼き込み済みなら再選択せずに同じ対象へ適用する。**
  //   🔑兄弟の `POWER_MODIFY_PER_LRIG_LEVEL` / `POWER_MODIFY_PER_TRASH_COUNT` は同じ行を既に持っていた
  //   （この型だけ抜けていた）。⚠**`executeAction` の funnel では救えない**＝`thenAction` を
  //   素の `POWER_MODIFY` へ作り直して渡すので、宣言済みの印（`targetsStored`/`fixedCardNums`）が
  //   pending に残らない＝funnel から「選ぶ余地がある対話」に見える。
  if (a.targetsStored || a.fixedCardNums) {
    let cur = ctx;
    for (const n of cands) {
      const r = applyDirectAction(pmAction, n, cur);
      cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
    }
    return done({ ...addLog(cur, `パワー${delta > 0 ? '+' : ''}${delta}（レベル合計${levelSum}×${a.deltaPerLevel}）`), lastProcessedCards: cands });
  }
  if (a.target.count === 'ALL') {
    let cur = ctx;
    for (const n of cands) {
      const r = applyDirectAction(pmAction, n, cur);
      cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
    }
    return done(addLog(cur, `パワー${delta > 0 ? '+' : ''}${delta}（レベル合計${levelSum}×${a.deltaPerLevel}）`));
  }
  const count = resolveNum(a.target.count);
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, pmAction, undefined, ctx);
}

function execCharmProtection(a: CharmProtectionAction, ctx: ExecCtx): ExecResult {
  // チャーム保護は BattleScreen のバニッシュ処理側で判定するため、
  // ここではプレイヤー状態にキーワードとして記録する
  const keyword = `CHARM_PROTECTION:${JSON.stringify(a.signiFilter)}`;
  const grants = { ...(ctx.ownerState.keyword_grants ?? {}) };
  // フィールドの対象シグニ全体に付与
  const cands = fieldCandidates(ctx.ownerState, a.signiFilter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.ownerState, ctx));
  for (const n of cands) grants[n] = [...(grants[n] ?? []), keyword];
  const newOwner: PlayerState = { ...ctx.ownerState, keyword_grants: grants };
  return done(addLog({ ...ctx, ownerState: newOwner },
    cands.length > 0 ? `${cands.map(n => ctx.cardMap.get(n)?.CardName ?? n).join('・')}にチャーム保護を付与` : 'チャーム保護対象なし'));
}

function execMutualDiscardAndDraw(a: MutualDiscardAndDrawAction, ctx: ExecCtx): ExecResult {
  // 🔴2026-12-23＝標準の「手札をすべて捨てる」「引く」に渡す（旧＝手札を守る効果・引けない効果を無視し、「捨てたとき」も誘発しなかった）。
  //   引く枚数＝「これにより捨てられたカードの枚数のうち最も大きい数」＝守られて捨てなかった側は0枚と数える。
  let cur = ctx;
  let most = 0;
  for (const owner of ['self', 'opponent'] as const) {
    const before = ownerState(owner, cur).hand.length;
    if (before === 0) continue;
    const r = executeAction({ type: 'TRASH', target: { type: 'HAND_CARD', owner, count: 'ALL' } } as EffectAction, cur);
    if (!r.done) return r;
    cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
    most = Math.max(most, before - ownerState(owner, cur).hand.length);
  }
  if (!a.drawMax || most === 0) return done(cur);
  return executeAction({ type: 'SEQUENCE', steps: [
    { type: 'DRAW', owner: 'self', count: most }, { type: 'DRAW', owner: 'opponent', count: most },
  ] } as SequenceAction, cur);
}

// VARIABLE_DISCARD_AND_DRAW: 手札を好きな枚数捨て、捨てた枚数 + drawBonus 枚引く（WX09-Re15）
function execVariableDiscardAndDraw(a: VariableDiscardAndDrawAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  // 手札が無ければ捨てる選択は不要、bonus 枚だけ引く
  if (state.hand.length === 0) {
    return executeAction({ type: 'DRAW', owner: a.owner, count: a.drawBonus }, ctx);
  }
  // 手札から好きな枚数（0〜全部）を選んで捨て、その後 lastProcessedCards.length + drawBonus 枚引く
  return needsInteraction(addLog(ctx, '捨てる手札を選ぶ（0枚可）'), {
    type: 'SELECT_TARGET',
    candidates: [...state.hand],
    count: state.hand.length,
    optional: true,
    targetScope: a.owner === 'self' ? 'self_hand' : 'opp_hand',
    thenAction: { type: 'TRASH', target: { type: 'HAND_CARD', owner: a.owner } } as import('../types/effects').EffectAction,
    continuation: { type: 'DRAW', owner: a.owner, count: a.drawBonus, addLastProcessedCount: true } as import('../types/effects').EffectAction,
  });
}

/**
 * 「能力を失う」の書き込み。§6.4 O-3 で **`action.until` を読むようにした**。
 *
 * ⚠従来この関数は `until` を**一切見ておらず**、`PERMANENT` / `UNTIL_OPP_TURN_END` / `NEXT_TURN` が
 *   すべて `abilities_removed`（＝このターン終了時まで）へ丸められていた＝型に値はあるのに engine に
 *   消費地点が無い死フィールド。`UNTIL_OPP_TURN_END` の5効果は**次の相手ターンに効かない過少実行**、
 *   「次のあなたのターンの間」の効果は**そもそも表せない**状態だった。
 * ⚠`PERMANENT` は **CONTINUOUS 宣言（「【常】：〜は能力を失う」）でしか使われない**＝そちらは
 *   `collectContinuousAbilitiesRemovedSigni` が毎回再評価するのでこの関数を通らない。ここに来る
 *   `PERMANENT` は「このターン」の書き間違いなので、従来どおり現ターン扱いに寄せる（挙動不変）。
 */
function applyAbilitiesRemoval(
  action: RemoveAbilitiesAction,
  state: PlayerState,
  cardNums: string[],
  /** 🆕`UNTIL_NEXT_OWN_TURN_END` が跨ぐグローバルターン終了の回数（§5.3 `O-186`）。 */
  nextOwnSpan = 3,
): PlayerState {
  // 🆕「〜は**効果によって得ている能力**を失う」（§5.3 `O-130`）＝**印刷能力は残す**。
  // 🔴`abilities_removed` へ載せると原文が触れていない印刷【常】【自】【起】まで消える過剰実行になる。
  // 読みは `grantedStore.grantedEffectsOf`（＋ BattleScreen の augmented effectsMap 合成）1本。
  // ⚠期間語彙は live 2効果とも「ターン終了時まで」だけ＝2スロット式は持たせない（出たら足す）。
  if (action.grantedOnly) {
    // 🔴2026-12-22＝得た**キーワード**（`keyword_grants`）も失う（旧＝付与された効果だけを止め、【ランサー】などが残っていた）。
    //   「このターン」の付与は消すだけでよい。「次の相手ターン終了時まで」の付与はこのターンだけ止める＝控えてターン終了時に戻す。
    const own = { ...(state.keyword_grants ?? {}) };
    const long = { ...(state.keyword_grants_until_opp_turn ?? {}) };
    const suspended = { ...(state.keyword_grants_suspended_this_turn ?? {}) };
    for (const num of cardNums) {
      if (own[num]) own[num] = own[num].filter(kw => !isAbilityGrant(state, 'keyword_grants', num, kw));
      const lostLong = (long[num] ?? []).filter(kw => isAbilityGrant(state, 'keyword_grants_until_opp_turn', num, kw));
      if (lostLong.length === 0) continue;
      suspended[num] = [...new Set([...(suspended[num] ?? []), ...lostLong])];
      long[num] = long[num].filter(kw => !isAbilityGrant(state, 'keyword_grants_until_opp_turn', num, kw));
    }
    return {
      ...state,
      ...(state.keyword_grants ? { keyword_grants: own } : {}),
      ...(state.keyword_grants_until_opp_turn ? { keyword_grants_until_opp_turn: long } : {}),
      ...(Object.keys(suspended).length > 0 ? { keyword_grants_suspended_this_turn: suspended } : {}),
      granted_abilities_removed: [...new Set([...(state.granted_abilities_removed ?? []), ...cardNums])],
    };
  }
  if (action.keywords?.length) {
    // キーワード限定の喪失は現状「このターン」語彙しか live に無い＝期間分岐は持たせない。
    const removedKeywords = { ...(state.keyword_abilities_removed ?? {}) };
    for (const cardNum of cardNums) {
      removedKeywords[cardNum] = [...new Set([...(removedKeywords[cardNum] ?? []), ...action.keywords])];
    }
    return { ...state, keyword_abilities_removed: removedKeywords };
  }
  // 🆕§5.3 `O-510`（2026-09-16）＝「次のターンの**メインフェイズの間**」は別スロットへ予約する。
  // 🔴`abilities_removed_next_turn` へ入れると turn-start で昇格して**アタックフェイズまで**効く。
  if (action.until === 'NEXT_TURN_MAIN_PHASE') {
    return {
      ...state,
      abilities_removed_next_main_phase: [
        ...new Set([...(state.abilities_removed_next_main_phase ?? []), ...cardNums]),
      ],
    };
  }
  // NEXT_TURN＝「次のターンの間」だけ＝現ターンには効かせない（予約のみ）。
  const reservesNextTurn = action.until === 'NEXT_TURN' || action.until === 'UNTIL_OPP_TURN_END';
  const appliesThisTurn = action.until !== 'NEXT_TURN';
  // 🆕**「次のあなたのターン終了時まで」**（§5.3 `O-186`）＝跨ぐターン終了の回数を別表に積む。
  // 🔴**`abilities_removed_next_turn`（2スロット式）で代用すると1ターン短くなる**（過小）＝
  //   あれは常に1回ぶんしか跨げない。読み手は従来どおり `abilities_removed` 1本のまま。
  const untilNextOwn = action.until === 'UNTIL_NEXT_OWN_TURN_END';
  const spanMap = untilNextOwn
    ? { ...(state.abilities_removed_until_next_own_turn ?? {}),
        ...Object.fromEntries(cardNums.map(n => [n, nextOwnSpan])) }
    : null;
  // 🔴2026-12-24（`WX26-CP1-028-E2`）＝**センタールリグが能力を失った**なら、ルリグ用の印も立てる（「このルリグは〜を得る」の能力も失う）。
  //   対象を選ぶ形ではここで初めてどのルリグかが決まる＝アシストルリグを選んだときは立てない。
  const hitsCenter = !!state.field.lrig.at(-1) && cardNums.includes(state.field.lrig.at(-1)!);
  return {
    ...state,
    ...(hitsCenter && appliesThisTurn ? { lrig_abilities_disabled: true } : {}),
    ...(hitsCenter && reservesNextTurn ? { lrig_abilities_disabled_next_turn: true } : {}),
    ...(appliesThisTurn
      ? { abilities_removed: [...new Set([...(state.abilities_removed ?? []), ...cardNums])] }
      : {}),
    ...(reservesNextTurn
      ? { abilities_removed_next_turn: [...new Set([...(state.abilities_removed_next_turn ?? []), ...cardNums])] }
      : {}),
    ...(spanMap ? { abilities_removed_until_next_own_turn: spanMap } : {}),
    // 🆕2026-12-06（§5.8 `WX05-019`）＝「新たに得られない」の印（時点は `stampAbilityRecords` が刻む・予約は昇格のときに刻む）。
    ...(action.noNewGain
      ? { abilities_removed_info: { ...(state.abilities_removed_info ?? {}),
          ...Object.fromEntries(cardNums.map(n => [n, { ...(state.abilities_removed_info?.[n] ?? {}), ng: true }])) } }
      : {}),
  };
}

function execReturnAssistLrigToDeck(a: ReturnAssistLrigToDeckAction, ctx: ExecCtx): ExecResult {
  const candidates = collectReturnableAssistLrigTops(ctx.ownerState, a, ctx.cardMap);
  return selectOrInteract(candidates, 1, false, 'self_assist_lrig', a, undefined, ctx);
}

// 🆕2026-09-29＝ログが「対象の数」だけ（`1`）だった＝誰が能力を失ったか読めない（3か所）。
function removeAbilitiesLog(nums: string[], a: RemoveAbilitiesAction, ctx: ExecCtx): string {
  if (nums.length === 0) return '能力を失うシグニがいない';
  const names = nums.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・');
  return `${names}は${a.grantedOnly ? '効果によって得ている能力' : '能力'}を失う`;
}

function execRemoveAbilities(a: RemoveAbilitiesAction, ctx: ExecCtx): ExecResult {
  const tgtOwner = a.target.owner === 'any' ? 'opponent' : a.target.owner as Owner;
  // §6.4 O-16(b):「対戦相手の場にある**キーと**シグニは能力を失い、新たに得られない」＝キーは
  // `field.signi` に居ないので per-card の `abilities_removed` では表せない。専用フラグへ倒し、
  // 読みは `activeKeyAbilitySources` funnel（CONT／AUTO／【起】の全収集経路が通る）に任せる。
  // ⚠シグニ側の候補が0でもキーは失わせる＝下の `cands.length === 0` の早期 return より前に置く。
  if (a.alsoKeys) {
    const keyState = ownerState(tgtOwner, ctx);
    ctx = addLog(setOwnerState(tgtOwner, { ...keyState, keys_abilities_disabled: true }, ctx),
      `${tgtOwner === 'self' ? 'あなた' : '対戦相手'}のすべてのキーは能力を失う`);
  }
  // 段2 第45バッチ:「対戦相手の**センタールリグと**すべてのシグニは能力を失う」＝ルリグ側は
  // `abilities_removed`（cardNum リスト）に載せても**どこも読まない**ので専用フラグへ倒す（`alsoKeys` と同形）。
  // ⚠シグニ候補が0でもルリグは失わせる＝下の `cands.length === 0` の早期 return より前に置く。
  // 🔴2026-12-24（`WX26-CP1-028-E2`）＝「対戦相手の**ルリグ１体を対象とし**」（アシストも選べる）は選んだ1体だけ＝ここでは立てない
  //   （`applyAbilitiesRemoval` がセンターを選んだときに立てる）。旧＝アシストを選んでもセンターの能力まで失わせていた。
  const picksOneLrig = a.target.type === 'LRIG' && !!a.target.includeAssistLrig && a.target.count !== 'ALL';
  if (a.alsoCenterLrig && !picksOneLrig) {
    const lrigState = ownerState(tgtOwner, ctx);
    const reservesNext = a.until === 'NEXT_TURN' || a.until === 'UNTIL_OPP_TURN_END';
    // ⚠§5.3 `O-510`：`NEXT_TURN_MAIN_PHASE` も**現ターンには効かせない**（予約だけ）。
    //   🔴ここを `!== 'NEXT_TURN'` のままにすると、ルリグ側だけ**宣言したそのターンに**能力を失う。
    //   ⚠ルリグ側にはまだ「メインフェイズの間だけ」のスロットが無いので、
    //     その組み合わせ（`alsoCenterLrig` × この期間）は live に1件も無い＝出たらそのとき足す。
    const appliesNow = a.until !== 'NEXT_TURN' && a.until !== 'NEXT_TURN_MAIN_PHASE';
    // 🆕§5.3 `O-555`(h)＝「この能力以外の」＝解決中の能力の id を例外として残す（《ターン２回》の2回目が誘発できる）。
    const exceptRA = a.exceptThisAbility && ctx.sourceEffectId
      ? { lrig_abilities_disabled_except: [...new Set([...(lrigState.lrig_abilities_disabled_except ?? []), ctx.sourceEffectId])] } : {};
    ctx = addLog(setOwnerState(tgtOwner, {
      ...lrigState,
      ...exceptRA,
      ...(appliesNow ? { lrig_abilities_disabled: true } : {}),
      ...(reservesNext ? { lrig_abilities_disabled_next_turn: true } : {}),
    }, ctx), `${tgtOwner === 'self' ? 'あなた' : '対戦相手'}のセンタールリグは能力を失う`);
  }
  let state = ownerState(tgtOwner, ctx);
  // §6.4 O-16:「（指定した）シグニゾーンにあるシグニは能力を失い、新たに得られない」＝**ゾーン継続**。
  // per-card の abilities_removed は適用時点の instanceId を記録するので**後からそのゾーンへ出たシグニに
  // 効かない**。POWER_MODIFY と同じ形で場レベル grant に載せる。
  // ⚠`until` が次ターンまで及ぶ形（NEXT_TURN / UNTIL_OPP_TURN_END）は予約も併せて積む＝
  //   現ターンだけ active、次ターンぶんは reserveFieldGrant（続き450 の2スロット式）。
  // 🆕§5.3 `O-554`（2026-12-01 ユーザー裁定）＝「このターンと次のターンの間、対戦相手の場にある〜のシグニは能力を失う」
  //   （`fieldWide`）も同じ場レベル grant に載せる＝後から場に出たシグニも能力を失う。
  //   ⚠動的フィルタ（宣言したカード名＝`nameEqDeclaredName`）は**解決時点で具体値へ焼く**＝`matchesFilter` は
  //     知らないキーを無視するので、焼かずに積むと**相手の全シグニ**が能力を失う。
  // 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑬）＝`NEXT_TURN`＋`fieldWide`＝「**次のあなたのターン**（の間）、対戦相手の場にあるシグニは能力を失う」
  //   ＝効果の持ち主の次のターンだけ・その間に場に出たシグニにも。旧＝per-card の「次のターン」（直後のターン）＝
  //   自分のターンに LB を使うと**相手のターン**に効き、自分の次のターンには効かなかった。
  const fieldWideRA = !!a.fieldWide && a.target.type === 'SIGNI'
    && (a.until === 'UNTIL_END_OF_TURN' || a.until === 'UNTIL_OPP_TURN_END' || a.until === 'NEXT_TURN');
  if ((a.target.zoneSource === 'designated' || fieldWideRA) && a.target.count === 'ALL' && !a.keywords?.length) {
    const raFilter = fieldWideRA
      ? resolveDynamicFilter(a.target.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
        ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums)
      : a.target.filter;
    const raTarget: EffectTarget = { ...a.target, filter: raFilter };
    const grant: FieldGrant = { kind: 'abilityLoss', filter: raFilter, ...(a.noNewGain ? { noNewGain: true } : {}),
      ...(tgtOwner === 'opponent' && ctx.sourceCardNum ? { byOpponent: true, srcCardNum: ctx.sourceCardNum, srcType: cardOf(ctx.cardMap, ctx.sourceCardNum)?.Type ?? '' } : {}) };
    let cur = ctx;
    let touched = false;
    if (a.until === 'NEXT_TURN' || a.until === 'UNTIL_OPP_TURN_END') {
      const reservation = reserveFieldGrant(raTarget, grant, fieldWideRA ? (a.until === 'NEXT_TURN' ? 'self' : 'opponent') : undefined, cur);
      cur = reservation.ctx;
      touched ||= reservation.reserved;
    }
    // ⚠§5.3 `O-510`：`NEXT_TURN_MAIN_PHASE` も現ターンには効かせない（ゾーン継続側には
    //   まだ「メインフェイズの間だけ」のスロットが無いので、組み合わせが出たらそのとき足す）。
    if (a.until !== 'NEXT_TURN' && a.until !== 'NEXT_TURN_MAIN_PHASE') {
      const active = applyActiveFieldGrant(raTarget, grant, cur);
      cur = active.ctx;
      touched ||= active.applied;
    }
    // 🆕§5.3 `O-556`＝「手札と場とエナゾーンとトラッシュにある」（`allZones`／`extraZones`）は場の外のカードにも印を付ける＝
    //   場レベル grant を積んだうえで下の通常経路へ続ける（早く return すると場の外のカードが能力を失わない）。
    if (fieldWideRA && (a.target.allZones || a.target.extraZones?.length)) {
      ctx = addLog(cur, `${tgtOwner === 'self' ? 'あなた' : '対戦相手'}の条件に合うシグニは能力を失う（後から場に出たシグニにも）`);
      state = ownerState(tgtOwner, ctx);
    } else if (fieldWideRA) {
      return done(addLog(cur, `${tgtOwner === 'self' ? 'あなた' : '対戦相手'}の条件に合うシグニは能力を失う（後から場に出たシグニにも）`));
    } else {
      return done(addLog(cur, touched ? '指定シグニゾーンのシグニは能力を失う' : '指定されたシグニゾーンがない'));
    }
  }
  // targetsTriggerSource: 「そのシグニ／ルリグ」= トリガー元へ無選択で適用。
  if (a.targetsTriggerSource) {
    const autoNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    const onRequestedField = autoNum && (a.target.type === 'LRIG'
      ? lrigZoneTops(state.field).includes(autoNum)
      : fieldSigniStacks(state).some(s => s?.at(-1) === autoNum));
    if (autoNum && onRequestedField) {
      const newS = applyAbilitiesRemoval(a, state, [autoNum], nextOwnTurnEndSpan(ctx));
      const nameRA = cardOf(ctx.cardMap, autoNum)?.CardName ?? autoNum;
      return done(addLog(setOwnerState(tgtOwner, newS, ctx),
        `${nameRA} は${a.grantedOnly ? '効果によって得ている能力' : '能力'}を失う`));
    }
    return done(ctx);
  }
  // ⚠ 動的フィルタ（「この方法でダウンしたルリグと同じレベル」等）を先に解決する。ここだけ
  //   `resolveDynamicFilter` を通していなかったため、動的キーは matchesFilter が黙って無視し**制限なし**に
  //   倒れていた（WX25-P1-112＝相手シグニ全体から能力を奪う過剰効果。タスク12(cix)）。
  //   参照元は**発動側**の状態（ctx.ownerState）＝コスト支払いの記録はそこにある。
  // frontOfSelf: 効果元シグニの正面（相手ゾーン 2-zi）のシグニに限定（WX17-035「このシグニの正面のシグニ」）
  let resolvedFilter = resolveDynamicFilter(
    a.target.filter, ctx.ownerState, ctx.cardMap, ctx.otherState,
    ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums);
  let frontRestrict: string[] | null = null;
  if (resolvedFilter?.frontOfSelf) {
    const { frontOfSelf: _f, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    const frontNum = tgtOwner === 'opponent' ? resolveFrontOfSelfCardNum(ctx) : null;
    frontRestrict = frontNum ? [frontNum] : [];
  }
  // thisCardOnly: 効果元シグニ自身のみ（「このシグニは能力を失う」）
  let thisCardRestrict: string[] | null = null;
  if (resolvedFilter?.thisCardOnly) {
    const { thisCardOnly: _t, ...rest } = resolvedFilter;
    resolvedFilter = rest;
    thisCardRestrict = (ctx.sourceCardNum && fieldSigniStacks(state).some(s => s?.at(-1) === ctx.sourceCardNum))
      ? [ctx.sourceCardNum] : [];
  }
  const signiCands = fieldCandidates(state, resolvedFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  // 🆕§5.3 `O-557`＝原文「対戦相手の**ルリグ**とシグニ」「すべてのルリグ」（`includeAssistLrig`）はアシストルリグも候補
  //   （`WX26-P1-002-E1`／`WX26-P2-002-E1`）。印が無いときは従来どおりセンターだけ（フィルタも見ない＝挙動を変えない）。
  const lrigPool = a.target.includeAssistLrig
    ? lrigZoneTops(state.field).filter((n): n is string => !!n && lrigLikeFilterOk(n, resolvedFilter, ctx))
    : [state.field.lrig.at(-1)].filter((n): n is string => !!n);
  // §6.4 O-17:「対戦相手の**キー**１枚を対象とし、ターン終了時まで、それは能力を失う」（`WXK05-010-E2`）。
  // ⚠候補は `keySlotCardNums`（喪失を考慮しない母集団）＝既に能力を失っているキーを候補から隠すと
  //   「対象がない」と「もう効いている」を UI が区別できない。適用側は cardNum なので既存の
  //   `abilities_removed` にそのまま載り、読みは `activeKeyAbilitySources` funnel が受ける。
  let cands = a.target.type === 'CENTER_LRIG_OR_SIGNI'
    ? [...lrigPool, ...signiCands]
    : a.target.type === 'LRIG'
      ? lrigPool
      : a.target.type === 'KEY'
        ? keySlotCardNums(state)
        : signiCands;
  // 🆕2026-12-06（§5.8 `WX02-021`）＝効果を受けないシグニは失わない（全体を取る形も）。
  cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
  // §6.4 O-17:「対戦相手の**すべての領域にある**シグニは能力を失う」（`WX24-P4-013-E3`）／
  // 「対戦相手の**手札と場とエナゾーンとトラッシュにある**シグニは能力を失う」（`SPDi47-01-E2`）。
  // `abilities_removed` は cardNum のリストでゾーンに依存しないので、候補プールを広げるだけで載る。
  // 🆕2026-12-21＝`allZones`（「**すべての領域**にある」）はデッキ・ライフクロス・チェックゾーン・シグニの下・裏向きのカードも含む
  //   （公式FAQ `WX24-P4-013`＝ライフバーストの効果も何も起こらない）。領域を並べた原文は `extraZones`（`SPDi47-01`＝ライフは失わない）。
  // 🆕`extraZones`＝**足すゾーンを明示**（`allZones` は手札・エナ・トラッシュをまとめて足すので
  //   「場とトラッシュ」しか言っていない原文には広すぎる＝`WXEX2-03-E1`）。
  const extraZoneList: ('hand' | 'energy' | 'trash')[] = a.target.allZones
    ? ['hand', 'energy', 'trash']
    : (a.target.extraZones ?? []);
  if (extraZoneList.length > 0) {
    const zoneCards = extraZoneList.flatMap(z => state[z])
      .concat(a.target.allZones ? [
        ...state.deck, ...state.life_cloth, ...(state.field.check ? [state.field.check] : []),
        ...fieldSigniStacks(state).flatMap(z => (z ?? []).slice(0, -1)),
        ...(state.field.facedown_signi ?? []).filter((n): n is string => !!n),
      ] : [])
      .filter(n => matchesFilter(cardOf(ctx.cardMap, n), resolvedFilter));
    cands = [...new Set([...cands, ...zoneCards])];
  }
  if (frontRestrict !== null) cands = cands.filter(n => frontRestrict!.includes(n));
  if (thisCardRestrict !== null) cands = cands.filter(n => thisCardRestrict!.includes(n));
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (a.targetsLastProcessed) {
    const previous = new Set(ctx.lastProcessedCards ?? []);
    const selected = cands.filter(n => previous.has(n));
    if (selected.length === 0) return done(ctx);
    const newS = applyAbilitiesRemoval(a, state, selected, nextOwnTurnEndSpan(ctx));
    return done(addLog({ ...setOwnerState(tgtOwner, newS, ctx), lastProcessedCards: selected }, removeAbilitiesLog(selected, a, ctx)));
  }
  if (cands.length === 0) return done(ctx);
  if (a.targetsStored || a.fixedCardNums) {
    const newS = applyAbilitiesRemoval(a, state, cands, nextOwnTurnEndSpan(ctx));
    return done(addLog({ ...setOwnerState(tgtOwner, newS, ctx), lastProcessedCards: cands }, removeAbilitiesLog(cands, a, ctx)));
  }
  // count:'ALL'（または thisCardOnly/frontOfSelf で対象が確定済み）は全候補に適用。
  // count が数値（「対戦相手のシグニ1体を対象とし」等。G085）は選択して該当数だけに適用する。
  if (a.target.count !== 'ALL' && thisCardRestrict === null && frontRestrict === null) {
    const count = resolveNum(a.target.count);
    const scope: TargetScope = a.target.type === 'KEY'
      ? (tgtOwner === 'self' ? 'self_key' : 'opp_key')
      : tgtOwner === 'self' ? 'self_field' : 'opp_field';
    return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx);
  }
  const newS = applyAbilitiesRemoval(a, state, cands, nextOwnTurnEndSpan(ctx));
  // 非対話経路（ALL / thisCardOnly / frontOfSelf で対象確定）も lastProcessedCards を残す（§3タスク6 E）。
  return done(addLog({ ...setOwnerState(tgtOwner, newS, ctx), lastProcessedCards: cands }, removeAbilitiesLog(cands, a, ctx)));
}

function execGainCoin(a: GainCoinAction, ctx: ExecCtx): ExecResult {
  // 🆕§5.3 `O-318`（2026-09-12）＝獲得は `applyCoinGain` の1本に寄せた（禁止判定と「得た」記録を同時に持つ）。
  const s = ownerState(a.owner, ctx);
  const gain = applyCoinGain(s, a.count);
  const { state: newS, gained } = gain;
  if (gained === 0) {
    return done(addLog(ctx, s.game_no_coin_gain ? 'コイン獲得禁止（このゲーム）' : COIN_CAP_LOG));
  }
  const gainedCtx = addLog(setOwnerState(a.owner, newS, ctx), `コイン${gained}枚獲得（計${newS.coins}枚）`);
  return done(gain.capped > 0 ? addLog(gainedCtx, COIN_CAP_LOG) : gainedCtx);
}

function execEnergyChargeByFieldCount(a: import('../types/effects').EnergyChargeByFieldCountAction, ctx: ExecCtx): ExecResult {
  const state = ownerState(a.owner, ctx);
  const fieldCount = fieldSigniStacks(state).filter(s => s && s.length > 0).length;
  const chargeCount = fieldCount + (a.bonus ?? 0);
  if (chargeCount <= 0) return done(ctx);
  const took = state.deck.slice(0, chargeCount);
  // デッキ→エナの累計（SELF_DECK_TO_ENERGY_THIS_TURN）は execEnergyChargeFromDeck と同じくここでも加算する。
  // ⚠ この経路を落とすと WXDi-P03-044-E2 のターン累計3枚ゲートが過小になる。
  const newS: PlayerState = {
    ...state, deck: state.deck.slice(chargeCount), energy: [...state.energy, ...took],
    self_deck_to_energy_this_turn: (state.self_deck_to_energy_this_turn ?? 0) + took.length,
  };
  return done(addLog(setOwnerState(a.owner, newS, ctx), `エナチャージ${took.length}（フィールド${fieldCount}体+${a.bonus}）${chargedNamesSuffix(took, ctx)}`));
}

function execPowerModifyByTargetLevel(a: PowerModifyByTargetLevelAction, ctx: ExecCtx): ExecResult {
  const tgtOwner = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
  const state = ownerState(tgtOwner, ctx);
  const cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx)).filter(n => !isEffectImmuneTarget(a, n, ctx));
  if (cands.length === 0) return done(ctx);
  const scope: TargetScope = tgtOwner === 'self' ? 'self_field' : 'opp_field';
  if (a.target.count === 'ALL') {
    const mods = [...(state.temp_power_mods ?? []), ...cands.map(cardNum => {
      const lv = fieldLevelOf(cardNum, ctx.ownerState, ctx.otherState, ctx.cardMap);
      return { cardNum, delta: a.deltaPerLevel * (isNaN(lv) ? 0 : lv) };
    })];
    return done(addLog(setOwnerState(tgtOwner, { ...state, temp_power_mods: mods }, ctx), `対象レベル比例パワー修正`));
  }
  const count = resolveNum(a.target.count);
  return selectOrInteract(cands, count, a.target.upToCount ?? false, scope, a, undefined, ctx);
}

function execPowerModifyBySource(a: import('../types/effects').PowerModifyBySourceAction, ctx: ExecCtx): ExecResult {
  // 効果元シグニ（このシグニ）のレベル/実効パワーを基準に delta を算出して POWER_MODIFY へ委譲する。
  const src = ctx.sourceCardNum;
  if (!src) return done(ctx);
  let base: number;
  if (a.basis === 'level') {
    base = parseInt(cardOf(ctx.cardMap, src)?.Level ?? '0', 10);
    const srcState = fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === src)
      ? ctx.ownerState
      : fieldSigniStacks(ctx.otherState).some(stack => stack?.at(-1) === src) ? ctx.otherState : undefined;
    if (srcState) base = Math.max(0, base + (srcState.temp_level_mods ?? [])
      .filter(mod => mod.cardNum === src).reduce((sum, mod) => sum + mod.delta, 0));
  } else {
    base = ctx.effectivePowers?.get(src)
      ?? parseInt(cardOf(ctx.cardMap, src)?.Power ?? '0', 10);
  }
  if (isNaN(base)) base = 0;
  const delta = base * a.multiplier;
  if (delta === 0) return done(ctx);
  // 🆕**§5.3 `O-220` 第8バッチ（2026-09-02）＝対象固定をそのまま `POWER_MODIFY` へ引き継ぐ。**
  //   `execPowerModify` 側が `targetsStored`／`fixedCardNums` を消費する（絞り込み＋即適用）。
  const mod: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta,
    ...(a.until ? { duration: a.until } : {}),
    ...(a.targetsStored ? { targetsStored: true } : {}),
    ...(a.fixedCardNums ? { fixedCardNums: a.fixedCardNums } : {}) };
  return execPowerModify(mod, ctx);
}

function execPowerModifyPerTrashedLevel(a: import('../types/effects').PowerModifyPerTrashedLevelAction, ctx: ExecCtx): ExecResult {
  // 🆕2026-12-13（§5.8 `WXK10-056-E1`）＝誘発した【自】の「トラッシュに置かれたそのシグニ」は誘発したシグニ（直前に処理したカードは空）。
  const processed = a.fromTriggerSource ? (ctx.triggeringCardNum ? [ctx.triggeringCardNum] : [])
    // 🔴2026-12-25＝コストで置いたシグニは `lastProcessedCards` に入らない（支払いと解決で ExecCtx が別）＝《フィア＝ヴィックス》の【起】がいつも無言だった。
    : a.fromCostTrashed ? (ctx.ownerState.last_cost_field_trash_signi ?? []) : (ctx.lastProcessedCards ?? []);
  const totalLevel = processed.reduce((acc, cn) => {
    const lv = (a.fromCostTrashed ? leftFieldAttr(cn, ctx.ownerState, ctx.otherState)?.level : undefined)
      ?? fieldLevelOf(cn, ctx.ownerState, ctx.otherState, ctx.cardMap);
    return acc + (isNaN(lv) ? 0 : lv);
  }, 0);
  if (totalLevel === 0) return done(ctx);
  const delta = a.deltaPerLevel * totalLevel;
  const modAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  return executeAction(modAction, ctx);
}

function execPowerModifyPerCharm(a: import('../types/effects').PowerModifyPerCharmAction, ctx: ExecCtx): ExecResult {
  if (a.sourceLocation === 'trashed_this_effect') {
    // last_charm_trash_count設定済み = charmTrashVariableコストとして既にトラッシュ済み（WX07-045等）
    if (ctx.ownerState.last_charm_trash_count !== undefined) {
      const charmCount = ctx.ownerState.last_charm_trash_count;
      if (charmCount === 0) return done(ctx);
      const delta = a.deltaPerCharm * charmCount;
      const modAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
      return executeAction(modAction, ctx);
    }
    // コスト：自分の場のチャームを全てトラッシュに置く（固定）
    // sourceOwner は本来 'self' だが parser バグで 'opponent' になる場合があるため、常に自分のチャームを使用
    const ownCharms = (ctx.ownerState.field.signi_charms ?? []).filter(c => c !== null) as string[];
    if (ownCharms.length === 0) return done(ctx);
    const newCharmSlots = (ctx.ownerState.field.signi_charms ?? [null, null, null]).map(() => null);
    const newOwner: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, ...ownCharms],
      field: { ...ctx.ownerState.field, signi_charms: newCharmSlots },
    };
    const charmCount = ownCharms.length;
    const delta = a.deltaPerCharm * charmCount;
    const newCtx = addLog({ ...ctx, ownerState: newOwner }, `チャーム${charmCount}枚をトラッシュ`);
    const modAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
    return executeAction(modAction, newCtx);
  }
  const countCharms = (state: PlayerState) => (state.field.signi_charms ?? []).filter(c => c !== null).length;
  const charmCount = a.sourceOwner === 'self' ? countCharms(ctx.ownerState)
    : a.sourceOwner === 'opponent' ? countCharms(ctx.otherState)
    : countCharms(ctx.ownerState) + countCharms(ctx.otherState);
  if (charmCount === 0) return done(ctx);
  const delta = a.deltaPerCharm * charmCount;
  const modAction: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  return executeAction(modAction, ctx);
}

function execGainBond(a: import('../types/effects').GainBondAction, ctx: ExecCtx): ExecResult {
  if (a.source === 'last_found') {
    const lastCard = ctx.lastProcessedCards?.[ctx.lastProcessedCards.length - 1];
    const cardName = lastCard ? ctx.cardMap.get(lastCard)?.CardName : undefined;
    if (!cardName) return done(addLog(ctx, '絆獲得: 対象カードが見つかりません'));
    const current = ctx.ownerState.bonds ?? [];
    if (current.includes(cardName)) return done(addLog(ctx, `${cardName}との絆は既に獲得済み`));
    const newOwner: PlayerState = { ...ctx.ownerState, bonds: [...current, cardName] };
    return done(addLog({ ...ctx, ownerState: newOwner }, `${cardName}との絆を獲得`));
  }
  if (a.source === 'name') {
    if (!a.cardName) return done(addLog(ctx, '絆獲得: 名前が無い'));
    const cur = ctx.ownerState.bonds ?? [];
    if (cur.includes(a.cardName)) return done(addLog(ctx, `${a.cardName}との絆は既に獲得済み`));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, bonds: [...cur, a.cardName] } }, `${a.cardName}との絆を獲得`));
  }
  // 'declared'＝「好きな生徒１人との絆を獲得する」（場や手札にいない生徒も可）。
  // 🔴2026-10-20 まで `DECLARE_BOND` 対話を出していたが、**対話の振り分け（`effectInteraction.ts`）にも画面にも
  //   その型の受け口が無く**、人間でも CPU でも解決できずに対戦が止まった（自己対戦の不変条件走査で発見・8効果）。
  //   ⇒ 画面・CPU が扱える `CHOOSE` にする。候補＝**自分のカードのうち【絆】能力を持つものの名前**
  //   （絆は名前の完全一致で読まれる＝`HAS_BOND`／`isKizunaActive`。【絆】を持たない名前と絆を結んでも何も起きない）。
  //   ⚠注釈文（（）内）の「【絆】能力が有効になります」は数えない＝ピース自身が候補に出る。
  const own = ctx.ownerState;
  const pool = [...own.deck, ...own.hand, ...own.trash, ...own.energy, ...own.life_cloth, ...(own.lrig_deck ?? []), ...own.lrig_trash,
    ...own.field.lrig, ...(own.field.assist_lrig_l ?? []), ...(own.field.assist_lrig_r ?? []), ...fieldSigniStacks(own).flatMap(st => st ?? [])];
  const have = own.bonds ?? [];
  const names = declareNamePoolOf(ctx.cardMap, pool, c => !!c && /【絆/.test((c.EffectText ?? '').replace(/（[^）]*）/g, '')))
    .filter(({ name }) => !have.includes(name));
  if (names.length === 0) return done(addLog(ctx, '絆獲得: 絆を獲得できる生徒がいない'));
  return needsInteraction(addLog(ctx, '絆を獲得する生徒を選ぶ'), {
    type: 'CHOOSE', count: 1, nameDeclare: true,
    options: names.map(({ name, cardNum }) => ({
      id: 'bond_' + name, label: name, available: true, cardNum,
      action: { type: 'GAIN_BOND', source: 'name', cardName: name } as import('../types/effects').GainBondAction,
    })),
  });
}

function execMill(a: MILLAction, ctx: ExecCtx): ExecResult {
  if (a.alsoOpponent) {
    const first = execMill({ ...a, alsoOpponent: false }, ctx);
    if (!first.done) return first;
    return execMill(
      { ...a, owner: 'opponent', alsoOpponent: false, appendLastProcessed: true },
      {
        ...ctx,
        ownerState: first.ownerState,
        otherState: first.otherState,
        logs: first.logs,
        lastProcessedCards: first.lastProcessedCards,
      },
    );
  }
  if (a.optional) {
    // 「…置いてもよい。**そうした場合**」＝足りない枚数では選べない（公式FAQ `WX25-CP1-087`・`WX25-CP1-024`）。
    const need = a.optionalNeedsFull
      ? (a.countPerStoredTargets !== undefined ? (ctx.storedTargetCards ?? []).length * a.countPerStoredTargets : a.count) : 0;
    if (a.optionalNeedsFull && need === 0) return doneFailed({ ...ctx, lastProcessedCards: [] });
    if (ownerState(a.owner, ctx).deck.length < need) {
      return doneFailed(addLog({ ...ctx, lastProcessedCards: [] }, `デッキが${need}枚無いためトラッシュに置けない`));
    }
    return needsInteraction({ ...ctx, lastProcessedCards: [] }, {
      type: 'CHOOSE',
      count: 1,
      options: [
        { id: 'mill', label: need > 0 ? `デッキの上から${need}枚をトラッシュに置く` : 'トラッシュに置く', action: { ...a, optional: false }, available: true },
        { id: 'skip', label: '置かない', action: { type: 'SEQUENCE', steps: [] }, available: true },
      ],
    });
  }
  // countIsLastProcessedLevelSum: 「この方法で場に出たシグニのレベル１につき…1枚トラッシュ」＝直前ステップ
  // （LOOK_PICK_CHAIN の field 配置等）が lastProcessedCards に残したシグニのレベル合計を枚数にする（WX24-P3-039）。
  const count = a.countFromZone
    ? resolveCountRef(a.count, ctx, a.countFromZone)
    : a.countIsLastProcessedLevelSum
    ? (ctx.lastProcessedCards ?? []).reduce((sum, cn) => sum + (fieldLevelOf(cn, ctx.ownerState, ctx.otherState, ctx.cardMap) || 0), 0)
    : a.countPerSourceLevel !== undefined
    ? (fieldLevelOf(ctx.sourceCardNum ?? '', ctx.ownerState, ctx.otherState, ctx.cardMap) || 0) * a.countPerSourceLevel
    : a.countPerLastProcessed !== undefined
    ? (ctx.lastProcessedCards ?? []).length * a.countPerLastProcessed
    : a.countPerStoredTargets !== undefined
    ? (ctx.storedTargetCards ?? []).length * a.countPerStoredTargets
    : a.useDeclaredCount
    // 宣言値は `declared_number` が正（`declared_guard_restrict_level` は**ガード制限専用**へ分離した＝§6.4 O-41）。
    ? (ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level ?? 0)
    : a.countPlusLastDownedLrigLevelSum
    // 「この方法でダウンしたルリグのレベルの合計に１を加えた枚数」＝記録が無ければ 0体ダウン＝count のみ。
    ? a.count + (ctx.seqVars?.lastDownedLrigLevelSum ?? ctx.ownerState.last_lrig_down_level_sum ?? 0)
    : a.count;
  const state = ownerState(a.owner, ctx);
  // `all`＝デッキ全体（`PR-469`②「対戦相手のデッキからすべてのカードをトラッシュに置く」）
  let actual = a.all ? state.deck.length : Math.min(count, state.deck.length);
  if (a.untilFilter) {
    const need = a.untilCount ?? 1;
    let matched = 0;
    actual = 0;
    for (const cn of (a.fromBottom ? [...state.deck].reverse() : state.deck)) {
      actual++;
      if (matchesFilter(cardOf(ctx.cardMap, cn), a.untilFilter)) matched++;
      if (matched >= need) break;
    }
  }
  if (actual === 0) return done(addLog({
    ...ctx,
    lastProcessedCards: a.appendLastProcessed ? (ctx.lastProcessedCards ?? []) : [],
  }, 'デッキが空のためミルをスキップ'));
  const milled = a.fromBottom ? state.deck.slice(state.deck.length - actual) : state.deck.slice(0, actual);
  const newState: PlayerState = {
    ...state,
    deck: a.fromBottom ? state.deck.slice(0, state.deck.length - actual) : state.deck.slice(actual),
    trash: [...state.trash, ...milled],
    // このミルの原因カード（milledSourceStory 判定用・last_effect_draw_source と同型）。
    // trash は string[] でエントリに発生源を持てないため、直近のミル発生源を state 側に記録する。
    last_effect_mill_source: ctx.sourceCardNum,
  };
  const updatedCtx = setOwnerState(a.owner, newState, ctx);
  return done(addLog(
    { ...updatedCtx, lastProcessedCards: a.appendLastProcessed ? [...(ctx.lastProcessedCards ?? []), ...milled] : milled },
    // §5.3 `O-526`＝一番下を削る形（`WXK03-040-E1`）はログも分ける。
    `${a.fromBottom ? 'デッキの一番下から' : 'デッキ上から'}${actual}枚をトラッシュに置いた`
  ));
}

function execRemoveCharm(a: RemoveCharmAction, ctx: ExecCtx): ExecResult {
  const s = ownerState(a.targetOwner, ctx);
  const charms = [...(s.field.signi_charms ?? [null, null, null])];
  const count = a.count === 'ALL'
    ? charms.filter(c => c !== null).length
    : a.count;
  let removed = 0;
  let newTrash = [...s.trash];
  const removedCards: string[] = [];
  const newCharms = charms.map(c => {
    if (c !== null && removed < count) {
      // フィルターがあればチェック
      if (!a.targetFilter || matchesFilter(ctx.cardMap.get(c), a.targetFilter)) {
        newTrash = [...newTrash, c];
        removedCards.push(c);
        removed++;
        return null;
      }
    }
    return c;
  });
  const newS: PlayerState = { ...s, field: { ...s.field, signi_charms: newCharms }, trash: newTrash };
  const ctx2 = setOwnerState(a.targetOwner, newS, ctx);
  return done({ ...addLog(ctx2, `チャーム${removed}枚をトラッシュに置いた`), lastProcessedCards: removedCards });
}

function execForceSigniAttack(a: ForceSigniAttackAction, ctx: ExecCtx): ExecResult {
  // 🆕§5.3 `O-545`（2026-10-21）＝**選んだシグニだけ**を強制する形（旧＝相手の全シグニに掛かっていた）。
  //   `WXDi-P13-035-E2`「対戦相手のシグニ１体を対象とし、このターン、それは可能ならばアタックしなければならない」
  if (a.select) {
    const st = ownerState(a.targetOwner, ctx);
    const cands = fieldCandidates(st, undefined, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(st, ctx));
    if (!a._picked) {
      if (cands.length === 0) return done(addLog(ctx, '強制アタックの対象がいない'));
      const count = a.select.count === 'ALL' ? cands.length : Math.min(a.select.count, cands.length);
      const scope: TargetScope = a.targetOwner === 'opponent' ? 'opp_field' : 'self_field';
      return selectOrInteract(cands, count, !!a.select.upTo, scope, { ...a, _picked: true } as EffectAction, undefined, ctx,
        a.select.chooser === 'opponent' && a.targetOwner === 'opponent');
    }
    const picked = (ctx.lastProcessedCards ?? []).filter(n => cands.includes(n));
    const newS: PlayerState = { ...st, must_attack_signi_ids: [...(st.must_attack_signi_ids ?? []), ...picked] };
    const names = picked.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・') || 'なし';
    return done(addLog(setOwnerState(a.targetOwner, newS, ctx), `このターン、${names}は可能ならばアタックしなければならない`));
  }
  const s = ownerState(a.targetOwner, ctx);
  const newS: PlayerState = a.duration === 'NEXT_TURN'
    ? {
        ...s,
        must_attack_signi_next_turn: true,
        must_attack_infected_only_next_turn: a.infectedOnly ?? false,
      }
    : { ...s, must_attack_signi: true, must_attack_infected_only: a.infectedOnly ?? false };
  const ctx2 = setOwnerState(a.targetOwner, newS, ctx);
  const who = a.targetOwner === 'opponent' ? '対戦相手' : '自分';
  const scopeLabel = a.infectedOnly ? '感染状態の' : '';
  return done(addLog(ctx2, `${a.duration === 'NEXT_TURN' ? '次のターンの間、' : ''}${who}の${scopeLabel}シグニは可能ならばアタックしなければならない`));
}

function execPowerModifyPerTrashCount(a: PowerModifyPerTrashCountAction, ctx: ExecCtx): ExecResult {
  const countTrash = (st: PlayerState) => {
    const cards = st.trash;
    if (a.countByVariety) {
      const names = new Set(cards
        .filter(n => !a.countFilter || matchesFilter(ctx.cardMap.get(n), a.countFilter))
        .map(n => ctx.cardMap.get(n)?.CardClass ?? n));
      return names.size;
    }
    return cards.filter(n => !a.countFilter || matchesFilter(ctx.cardMap.get(n), a.countFilter)).length;
  };
  let count = 0;
  if (a.trashOwner === 'both') {
    count = countTrash(ctx.ownerState) + countTrash(ctx.otherState);
  } else {
    count = countTrash(a.trashOwner === 'self' ? ctx.ownerState : ctx.otherState);
  }
  // 🆕**「この効果はN枚までしか適用されない」**（§5.3 `O-60` 第52バッチ・2026-09-03）＝
  //   数えた枚数を上限で頭打ちにする。⚠**同じ上限を `effectEngine` の CONTINUOUS 計算にも配線してある**
  //   （`until` の有無で読み手が変わるため。片方だけだと挙動が割れる）。
  const cappedCount = a.maxUnits !== undefined ? Math.min(count, a.maxUnits * a.unitSize) : count;
  const delta = Math.floor(cappedCount / a.unitSize) * a.deltaPerUnit;
  if (delta === 0) return done(ctx);

  const tgtO = a.target.owner === 'opponent' ? 'opponent' : 'self' as 'self' | 'opponent';
  const state = ownerState(tgtO, ctx);
  let cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
  if (a.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
  if (a.fixedCardNums) cands = cands.filter(n => a.fixedCardNums!.includes(n));
  if (cands.length === 0) return done(ctx);

  function applyMod(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgtO, c);
    const mods = [...(s.temp_power_mods ?? []), ...selected.map(cardNum => ({ cardNum, delta }))];
    return addLog(setOwnerState(tgtO, { ...s, temp_power_mods: mods }, c),
      `パワー${delta > 0 ? '+' : ''}${delta}（トラッシュ${count}枚${a.maxUnits !== undefined ? `→上限${a.maxUnits}枚` : ''}×${a.deltaPerUnit}/${a.unitSize}）`);
  }

  // 対象宣言済み／任意コスト前に焼き込み済みなら、再選択せず同じ対象へ適用する。
  if (a.targetsStored || a.fixedCardNums) return done(applyMod(cands, ctx));
  if (a.target.count === 'ALL') return done(applyMod(cands, ctx));
  const cnt = resolveNum(a.target.count);
  const scope: TargetScope = tgtO === 'self' ? 'self_field' : 'opp_field';
  // delta は算出済みなので thenAction は POWER_MODIFY に変換して渡す
  // （applyDirectAction に PER_* 系の case が無く、自身を渡すと default→再実行→再選択の無限ループ＝選択後 no-op になる）
  const pmTC: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  return selectOrInteract(cands, cnt, a.target.upToCount ?? false, scope, pmTC, undefined, ctx);
}

function execPowerModifyPerLifeCount(a: PowerModifyPerLifeCountAction, ctx: ExecCtx): ExecResult {
  const lifeState = a.lifeOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const count = lifeState.life_cloth.length;
  const delta = a.deltaPerLife * count;
  if (delta === 0) return done(ctx);

  const tgtO = a.target.owner === 'opponent' ? 'opponent' : 'self' as 'self' | 'opponent';
  const state = ownerState(tgtO, ctx);
  const cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));

  function applyMod(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgtO, c);
    const mods = [...(s.temp_power_mods ?? []), ...selected.map(cardNum => ({ cardNum, delta }))];
    return addLog(setOwnerState(tgtO, { ...s, temp_power_mods: mods }, c),
      `パワー${delta > 0 ? '+' : ''}${delta}（ライフ${count}枚×${a.deltaPerLife}）`);
  }

  if (a.target.count === 'ALL') return done(applyMod(cands, ctx));
  const cnt = resolveNum(a.target.count);
  const scope: TargetScope = tgtO === 'self' ? 'self_field' : 'opp_field';
  // delta 算出済み＝POWER_MODIFY に変換（PER_TRASH_COUNT と同じ理由）
  const pmLC: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta };
  return selectOrInteract(cands, cnt, a.target.upToCount ?? false, scope, pmLC, undefined, ctx);
}

function execPowerModifyPerHandCount(a: import('../types/effects').PowerModifyPerHandCountAction, ctx: ExecCtx): ExecResult {
  const handState = a.handOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const subtractState = a.subtractHandOwner === undefined ? undefined
    : a.subtractHandOwner === 'self' ? ctx.ownerState : ctx.otherState;
  const rawCount = Math.max(0, handState.hand.length - (subtractState?.hand.length ?? 0));
  const unitSize = Math.max(1, a.unitSize ?? 1);
  const count = Math.floor(rawCount / unitSize);
  const delta = a.deltaPerCard * count;
  if (delta === 0) return done(ctx);

  const tgtO = a.target.owner === 'opponent' ? 'opponent' : 'self' as 'self' | 'opponent';
  const state = ownerState(tgtO, ctx);
  let cands = fieldCandidates(state, a.target.filter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(state, ctx));
  cands = cands.filter(n => !isEffectImmuneTarget(a, n, ctx));
  if (a.excludeSelf && ctx.sourceCardNum) cands = cands.filter(cn => cn !== ctx.sourceCardNum);
  // UNTIL_OPP_TURN_END は長期ストアへ（次の相手ターン終了時までクリアされない）
  const powerModKey = a.until === 'UNTIL_OPP_TURN_END' ? 'power_mods_until_opp_turn' : 'temp_power_mods';

  function applyMod(selected: string[], c: ExecCtx): ExecCtx {
    const s = ownerState(tgtO, c);
    const mods = [...(s[powerModKey] ?? []), ...selected.map(cardNum => ({ cardNum, delta }))];
    return addLog(setOwnerState(tgtO, { ...s, [powerModKey]: mods }, c),
      `パワー${delta > 0 ? '+' : ''}${delta}（手札${count}枚×${a.deltaPerCard}）`);
  }

  if (a.target.count === 'ALL') return done(applyMod(cands, ctx));
  const cnt = resolveNum(a.target.count);
  const scope: TargetScope = tgtO === 'self' ? 'self_field' : 'opp_field';
  // delta 算出済み＝POWER_MODIFY に変換（PER_TRASH_COUNT と同じ理由。UNTIL_OPP_TURN_END は duration で伝播）
  const pmHC: PowerModifyAction = { type: 'POWER_MODIFY', target: a.target, delta,
    ...(a.excludeSelf ? { excludeSelf: true } : {}),
    ...(a.until === 'UNTIL_OPP_TURN_END' ? { duration: 'UNTIL_OPP_TURN_END' as const } : {}) };
  return selectOrInteract(cands, cnt, a.target.upToCount ?? false, scope, pmHC, undefined, ctx);
}

function execDiscardBoth(a: DiscardBothAction, ctx: ExecCtx): ExecResult {
  // 🔴2026-12-23＝**捨てる札はそれぞれの持ち主が選ぶ**（旧＝両者とも手札の先頭を自動で捨て、手札を守る効果も無視していた）。
  return executeAction({ type: 'SEQUENCE', steps: (['self', 'opponent'] as const)
    .filter(owner => ownerState(owner, ctx).hand.length > 0)
    .map(owner => ({ type: 'TRASH', target: { type: 'HAND_CARD', owner, count: a.count } })) } as SequenceAction, ctx);
}

function execPlaceVirus(a: PlaceVirusAction, ctx: ExecCtx): ExecResult {
  const tgtOwner: Owner = a.targetOwner === 'opponent' ? 'opponent' : 'self';
  const tgtState = ownerState(tgtOwner, ctx);
  const virus = [...(tgtState.field.signi_virus ?? [0, 0, 0])];

  // powerDeltaOnZone: ウィルス済みゾーンも選択可（ウィルスは置けないがパワー修正は適用される）ため常に選択式
  if (a.powerDeltaOnZone !== undefined) {
    return needsInteraction(ctx, {
      type: 'SELECT_VIRUS_ZONE',
      owner: tgtOwner,
      virusCount: a.virusCount,
      remainingZones: typeof a.zoneCount === 'number' ? a.zoneCount : 1,
      upTo: a.upToZoneCount ?? false,
      powerDeltaOnZone: a.powerDeltaOnZone,
    });
  }

  // どのゾーンに置けるか（まだウィルスが置かれていないゾーン）
  const available = [0, 1, 2].filter(i => virus[i] === 0);
  if (available.length === 0) return done(addLog(ctx, '【ウィルス】を置けるゾーンなし'));

  // fillToTotal: 合計がこの値になるように不足分だけ置く（WX19-045）。既に達していれば何もしない。
  if (a.fillToTotal !== undefined) {
    const curTotal = virus.reduce((s, v) => s + (v ?? 0), 0);
    const needed = Math.max(0, a.fillToTotal - curTotal);
    if (needed === 0) return done(addLog(ctx, `相手の【ウィルス】は既に合計${a.fillToTotal}個以上`));
    return needsInteraction(ctx, {
      type: 'SELECT_VIRUS_ZONE',
      owner: tgtOwner,
      virusCount: a.virusCount,
      remainingZones: Math.min(needed, available.length),
      upTo: false,
    });
  }

  const zoneCount = a.zoneCount === 'ALL'
    ? available.length
    : Math.min(a.zoneCount, available.length);

  // 全空きゾーンに置く場合は選択の余地がない（「まで」の場合は減らせるので選択させる）
  if (zoneCount >= available.length && !a.upToZoneCount) {
    for (const i of available) virus[i] = a.virusCount;
    const newState: PlayerState = { ...tgtState, field: { ...tgtState.field, signi_virus: virus } };
    // ON_OPP_VIRUS_CHANGED検出用: 置かれた場の相手側にフラグ（watcher = 置かれた場から見た対戦相手）
    let cur = setOwnerState(tgtOwner, newState, ctx);
    const watcherOwner: Owner = tgtOwner === 'opponent' ? 'self' : 'opponent';
    cur = setOwnerState(watcherOwner, { ...ownerState(watcherOwner, cur), opp_virus_placed_just: addVirusJust(ownerState(watcherOwner, cur).opp_virus_placed_just, available.length) }, cur);
    return done(addLog(cur, `【ウィルス】を${available.length}ゾーンに配置`));
  }

  // 配置先ゾーンをプレイヤーが選択する
  return needsInteraction(ctx, {
    type: 'SELECT_VIRUS_ZONE',
    owner: tgtOwner,
    virusCount: a.virusCount,
    remainingZones: zoneCount,
    upTo: a.upToZoneCount ?? false,
  });
}

// SELECT_VIRUS_ZONE: プレイヤーが選んだシグニゾーンに【ウィルス】を置く（zoneIndex=nullで配置打ち切り）
function resumeSelectVirusZoneImpl(
  zoneIndex: number | null,
  pending: PendingInteractionDef & { type: 'SELECT_VIRUS_ZONE' },
  ctx: ExecCtx,
): ExecResult {
  if (zoneIndex === null) {
    const cur = addLog(ctx, '【ウィルス】配置を終了');
    if (pending.continuation) return executeAction(pending.continuation, cur);
    return done(cur);
  }
  const state = ownerState(pending.owner, ctx);
  const virus = [...(state.field.signi_virus ?? [0, 0, 0])];
  // 既にウィルスがあるゾーンが選ばれた場合は再選択（powerDeltaOnZone時はウィルス済みゾーンも選択可）
  const alreadyHasVirus = (virus[zoneIndex] ?? 0) > 0;
  if (alreadyHasVirus && pending.powerDeltaOnZone === undefined) return needsInteraction(ctx, pending);
  if (!alreadyHasVirus) virus[zoneIndex] = pending.virusCount;
  let newS: PlayerState = { ...state, field: { ...state.field, signi_virus: virus } };
  let logMsg = alreadyHasVirus
    ? `ゾーン${zoneIndex + 1}は【ウィルス】配置済み`
    : `ゾーン${zoneIndex + 1}に【ウィルス】を配置`;
  // 選択ゾーンのシグニへのパワー修正（WD19-009: そのシグニゾーンにあるシグニのパワーを－8000）
  if (pending.powerDeltaOnZone !== undefined) {
    const zoneTop = newS.field.signi[zoneIndex]?.at(-1);
    // 🆕2026-12-05＝**効果元を記録し、「効果を受けない」シグニには入れない**（通常の `POWER_MODIFY` と同じ扱い）。
    //   旧は `srcCardNum` を付けず＝「対戦相手の効果によってパワーが減らない」（`tempModBlocked`）も効果耐性も素通りだった。
    const immuneVZ = !!zoneTop && pending.owner === 'opponent' && !!ctx.otherEffectImmuneNums?.has(zoneTop);
    if (zoneTop && !immuneVZ) {
      newS = { ...newS, temp_power_mods: [...(newS.temp_power_mods ?? []), {
        cardNum: zoneTop, delta: pending.powerDeltaOnZone,
        ...(srcTypeOf(ctx) ? { srcType: srcTypeOf(ctx) } : {}),
        ...(ctx.sourceCardNum ? { srcCardNum: ctx.sourceCardNum } : {}),
      }] };
      logMsg += `、${ctx.cardMap.get(zoneTop)?.CardName ?? zoneTop}のパワー${pending.powerDeltaOnZone > 0 ? '+' : ''}${pending.powerDeltaOnZone}`;
    }
  }
  let cur = addLog(setOwnerState(pending.owner, newS, ctx), logMsg);
  // ON_OPP_VIRUS_CHANGED検出用: 実際に置かれた場合のみ、置かれた場の相手側にフラグ
  if (!alreadyHasVirus) {
    const watcherOwnerRSV: Owner = pending.owner === 'opponent' ? 'self' : 'opponent';
    cur = setOwnerState(watcherOwnerRSV, { ...ownerState(watcherOwnerRSV, cur), opp_virus_placed_just: addVirusJust(ownerState(watcherOwnerRSV, cur).opp_virus_placed_just, 1) }, cur);
  }
  const remaining = pending.remainingZones - 1;
  if (remaining > 0 && [0, 1, 2].some(i => virus[i] === 0)) {
    return needsInteraction(cur, { ...pending, remainingZones: remaining });
  }
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

export function canAttachAcceToHost(
  state: PlayerState,
  otherState: PlayerState,
  hostNum: string,
  zoneIdx: number,
  ctx: ExecCtx,
  isStateOwnerTurn: boolean,
): boolean {
  const limit = ctx.effectsMap
    ? (collectMultiAcceLimits(state, ctx.effectsMap, ctx.cardMap, otherState, isStateOwnerTurn).get(hostNum) ?? 1)
    : 1;
  return acceCardsAt(state.field, zoneIdx).length < limit;
}

function execAttachAcce(a: AttachAcceAction, ctx: ExecCtx): ExecResult {
  const srcState = a.sourceOwner === 'opponent' ? ctx.otherState : ctx.ownerState;
  const tgtState = a.targetSigniOwner === 'opponent' ? ctx.otherState : ctx.ownerState;
  const tgtOther = a.targetSigniOwner === 'opponent' ? ctx.ownerState : ctx.otherState;
  const isTgtTurn = a.targetSigniOwner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);

  // 🆕§5.3 `O-543`＝ゲーム外のクラフトから選んでアクセにする（`WX26-P1-030-E1`）。
  //   段1＝クラフト名の CHOOSE（候補が1つなら省く）→ 個体番号を振る → 段2＝ホスト選択（`_selectingAcceFromHand` の分岐を再利用）。
  if (a.craftNames?.length) {
    const resolveCraft = (name: string): string | null => {
      const norm = (s: string) => s.replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
      for (const [num, cd] of ctx.cardMap) {
        if (norm(cd.CardName ?? '') === norm(name) && (cd.Type ?? '').includes('クラフト')) return getCardNum(num);
      }
      return null;
    };
    if (a.craftNames.length > 1) {
      return needsInteraction(addLog(ctx, 'アクセにするクラフトを選択'), {
        type: 'CHOOSE', count: 1,
        options: a.craftNames.map((name, i) => ({
          id: `craft_${i}`, label: `《${name}》`, available: !!resolveCraft(name),
          action: { ...a, craftNames: [name] } as import('../types/effects').EffectAction,
        })),
      });
    }
    const base = resolveCraft(a.craftNames[0]);
    if (!base) return done(addLog(ctx, `クラフト《${a.craftNames[0]}》が見つからない`));
    const minted = freshTokenInstanceId(base, ctx.ownerState, ctx.otherState);
    const pickHost: AttachAcceAction = { ...a, craftNames: undefined, _mintedCraft: true, _selectingAcceFromHand: true };
    return applyDirectAction(pickHost as import('../types/effects').EffectAction, minted, ctx);
  }
  // romHand
   if (a.fromHand) {
    const handCands = srcState.hand.filter(cn => {
      const card = ctx.cardMap.get(cn);
      return card && isSigniCard(card) && (!a.signiFilter || matchesFilter(card, a.signiFilter));
    });
    if (handCands.length === 0) return done(addLog(ctx, '手札からアクセするシグニを選択'));   // 🔴「無い」と書かない（手札は非公開）
    // ステップ1: 手札からアクセカードを選択（cardNum=選ばれたアクセカード） → ステップ2: ホストシグニ選択へ
    // thenAction には _selectingAcceFromHand マーカーを付け、applyDirectAction の ATTACH_ACCE ケースで
    // 「選ばれた cardNum＝アクセカード」として扱い、続けてホスト選択の SELECT_TARGET を再発行する。
    const pickAcceAction: AttachAcceAction = { ...a, fromHand: false, _selectingAcceFromHand: true };
    return needsInteraction(addLog(ctx, '手札からアクセするシグニを選択'), {
      type: 'SELECT_TARGET',
      candidates: handCands,
      count: 1,
      optional: false,
      targetScope: 'self_hand',
      thenAction: pickAcceAction as import('../types/effects').EffectAction,
    });
  }

  // 🆕エナゾーンから**選んで**アクセにする（2026-08-31 続き748）。既定のエナ経路はアクセ札を
  //   `ctx.sourceCardNum` に固定するので「エナから1枚を対象とし」が書けなかった。`fromHand` と同じ2段選択
  //   （段1＝アクセ札を選ぶ／段2＝ホストを選ぶ）に載せる＝resume 側の `_selectingAcceFromHand` 分岐と
  //   除去処理（energy/hand の両方を見る）はそのまま使える。
  if (a.fromEnergy) {
    const enaCands = srcState.energy.filter(cn => {
      const card = ctx.cardMap.get(cn);
      return card && isSigniCard(card) && (!a.signiFilter || matchesFilter(card, a.signiFilter));
    });
    if (enaCands.length === 0) return done(addLog(ctx, 'アクセ可能なエナのシグニなし'));
    const pickFromEna: AttachAcceAction = { ...a, fromEnergy: false, _selectingAcceFromHand: true };
    return needsInteraction(addLog(ctx, 'エナゾーンからアクセするシグニを選択'), {
      type: 'SELECT_TARGET',
      candidates: enaCands,
      count: 1,
      // 🆕`optional`＝「〜にしてもよい」／`repeatWhilePossible` のループを**やめられる**ようにする
      //   （やめる択が無いと候補が尽きるまで強制になる＝原文の「好きな枚数」と真逆）。
      optional: a.optional === true,
      targetScope: 'self_energy',
      thenAction: pickFromEna as import('../types/effects').EffectAction,
    });
  }

  // 🆕**§5.3 `O-285`（2026-09-08）＝ルリグデッキから選んでアクセにする**（`WXDi-P09-007-E2`）。
  //   `fromHand`／`fromEnergy` と同じ2段選択（段1＝アクセ札／段2＝ホスト）に載せる。
  //   ⚠**除去側（`applyDirectAction` の `ATTACH_ACCE`）にも `lrig_deck` の分岐が要る**＝
  //     片方だけだと「選ばせるのにカードが2枚に増える」（元の場所から抜けない）。
  if (a.fromLrigDeck) {
    const lrigDeckCands = (srcState.lrig_deck ?? []).filter(cn => {
      const card = cardOf(ctx.cardMap, cn);
      return card && isSigniCard(card) && (!a.signiFilter || matchesFilter(card, a.signiFilter));
    });
    if (lrigDeckCands.length === 0) return done(addLog(ctx, 'ルリグデッキからアクセするシグニを選択'));   // 🔴「無い」と書かない（非公開）
    const pickFromLrigDeck: AttachAcceAction = { ...a, fromLrigDeck: false, _selectingAcceFromHand: true };
    return needsInteraction(addLog(ctx, 'ルリグデッキからアクセするシグニを選択'), {
      type: 'SELECT_TARGET',
      candidates: lrigDeckCands,
      count: 1,
      optional: a.optional === true,
      targetScope: 'self_lrig_deck',
      thenAction: pickFromLrigDeck as import('../types/effects').EffectAction,
    });
  }

  // エナゾーン/手札からのアクセ: ホストシグニ選択
  // targetFilter でホスト側フィルター、signiFilter でアクセカード側フィルター
  // 🆕§5.3 `O-540`＝チアゾーンのシグニにも【アクセ】できる（添字3＝`signi_acce[3]`）。
  const hostCands = fieldSigniStacks(tgtState).flatMap((stack, i) => {
    if (!stack || stack.length === 0) return [];
    const top = stack[stack.length - 1];
    if (!canAttachAcceToHost(tgtState, tgtOther, top, i, ctx, isTgtTurn)) return [];
    if (a.targetFilter && !matchesFilter(ctx.cardMap.get(top), a.targetFilter)) return [];
    // 🆕`targetsLastProcessed`＝「それを**この方法で場に出したシグニ**の【アクセ】にする」
    //   （2026-08-31・`SP24-010-E1`）。🔴無いと場の任意のシグニを選べて原文の照応が消える。
    //   ⚠**直前に処理したカードが場に居ない**（既に離れた等）ときは候補0＝空振り（fail-closed）。
    if (a.targetsLastProcessed && !(ctx.lastProcessedCards ?? []).includes(top)) return [];
    return [top];
  });
  if (hostCands.length === 0) return done(addLog(ctx, 'アクセ対象なし'));

  const scope: TargetScope = a.targetSigniOwner === 'opponent' ? 'opp_field' : 'self_field';
  return needsInteraction(addLog(ctx, 'どのシグニにアクセしますか？'), {
    type: 'SELECT_TARGET',
    candidates: hostCands,
    count: 1,
    // 🆕`optional`＝「〜の【アクセ】にして**もよい**」＝選ばない枝を出す。
    optional: a.optional === true,
    targetScope: scope,
    thenAction: a as import('../types/effects').EffectAction,
  });
}

function execFieldSigniToAcce(a: import('../types/effects').FieldSigniToAcceAction, ctx: ExecCtx): ExecResult {
  const srcState = ownerState(a.sourceOwner, ctx);
  const tgtState = ownerState(a.targetSigniOwner, ctx);
  const tgtOther = a.targetSigniOwner === 'opponent' ? ctx.ownerState : ctx.otherState;
  const isTgtTurn = a.targetSigniOwner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);
  const picked = a.sourceThisCard ? ctx.sourceCardNum : a._pickedFieldSigni;

  if (a._reattachSelectingHost && a._reattachAcceCard) {
    const hostCands = fieldCandidates(tgtState, a.targetFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(tgtState, ctx))
      .filter(n => {
        const zi = tgtState.field.signi.findIndex(s => s?.at(-1) === n);
        return zi >= 0 && canAttachAcceToHost(tgtState, tgtOther, n, zi, ctx, isTgtTurn);
      });
    if (hostCands.length === 0) return done(ctx);
    const scope: TargetScope = a.targetSigniOwner === 'opponent' ? 'opp_field' : 'self_field';
    return needsInteraction(addLog(ctx, '移設するアクセの付け先を選択（任意）'), {
      type: 'SELECT_TARGET', candidates: hostCands, count: 1, optional: true, targetScope: scope,
      thenAction: a as import('../types/effects').EffectAction,
    });
  }

  if (!picked) {
    const sourceCands = fieldCandidates(srcState, a.sourceFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(srcState, ctx));
    if (sourceCands.length === 0) return done(addLog(ctx, 'アクセ元になる場のシグニなし'));
    const scope: TargetScope = a.sourceOwner === 'opponent' ? 'opp_field' : 'self_field';
    return needsInteraction(addLog(ctx, 'アクセにする場のシグニを選択'), {
      type: 'SELECT_TARGET', candidates: sourceCands, count: 1, optional: false, targetScope: scope,
      thenAction: { ...a, _pickedFieldSigni: '__SELECTED__' } as import('../types/effects').EffectAction,
    });
  }

  const hostCands = fieldCandidates(tgtState, a.targetFilter, ctx.cardMap, ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(tgtState, ctx)).filter(cn => {
    if (cn === picked) return false;
    const zi = tgtState.field.signi.findIndex(s => s?.at(-1) === cn);
    return zi >= 0 && canAttachAcceToHost(tgtState, tgtOther, cn, zi, ctx, isTgtTurn);
  });
  if (hostCands.length === 0) return done(addLog(ctx, 'アクセ対象なし'));
  const scope: TargetScope = a.targetSigniOwner === 'opponent' ? 'opp_field' : 'self_field';
  return needsInteraction(addLog(ctx, 'どのシグニにアクセしますか？'), {
    type: 'SELECT_TARGET', candidates: hostCands, count: 1, optional: false, targetScope: scope,
    thenAction: a as import('../types/effects').EffectAction,
  });
}

function execBloodCrystalArmor(a: BloodCrystalArmorAction, ctx: ExecCtx): ExecResult {
  // 自分のフィールドにいる対象シグニのうち、同名カードが指定領域にあるものを選択候補とする
  const candidates = (ctx.ownerState.field.signi ?? []).flatMap((stack, zoneIdx) => {
    if (!stack || stack.length === 0) return [];
    const top = stack[stack.length - 1];
    const card = ctx.cardMap.get(top);
    if (a.targetFilter && !matchesFilter(card, a.targetFilter)) return [];
    const sameName = card?.CardName;
    if (!sameName) return [];
    // 既に血晶武装状態でも選択可能（さらに重ねることができる）
    const inHand  = a.source.includes('hand')  && ctx.ownerState.hand.some(n => ctx.cardMap.get(n)?.CardName === sameName);
    const inTrash = a.source.includes('trash') && ctx.ownerState.trash.some(n => ctx.cardMap.get(n)?.CardName === sameName);
    const inDeck  = a.source.includes('deck')  && ctx.ownerState.deck.some(n => ctx.cardMap.get(n)?.CardName === sameName);
    // 自身と同名のカードをカウントする際、フィールドにある自身は除く
    const fieldSelf = stack[stack.length - 1];
    const inHandExcSelf  = a.source.includes('hand')  && ctx.ownerState.hand.some(n => { const cn = ctx.cardMap.get(n)?.CardName; return cn === sameName && n !== fieldSelf; });
    const inTrashExcSelf = a.source.includes('trash') && ctx.ownerState.trash.some(n => ctx.cardMap.get(n)?.CardName === sameName);
    const inDeckExcSelf  = a.source.includes('deck')  && ctx.ownerState.deck.some(n => ctx.cardMap.get(n)?.CardName === sameName);
    void zoneIdx; void inHand; void inTrash; void inDeck;
    if (!inHandExcSelf && !inTrashExcSelf && !inDeckExcSelf) return [];
    return [top];
  });
  if (candidates.length === 0) return done(addLog(ctx, '血晶武装対象なし'));

  return {
    done: false,
    ownerState: ctx.ownerState,
    otherState: ctx.otherState,
    logs: ctx.logs,
    pending: {
      type: 'SELECT_TARGET',
      candidates,
      count: Math.min(a.count, candidates.length),
      optional: false,
      targetScope: 'self_field',
      thenAction: a, // applyDirectAction の BLOOD_CRYSTAL_ARMOR ケースで処理
    } as PendingInteractionDef,
  };
}

function execAddCraftToLrigDeck(a: import('../types/effects').AddCraftToLrigDeckAction, ctx: ExecCtx): ExecResult {
  // CardData_TK から cardName が一致するクラフトカードを検索
  const craftName = a.cardName;
  const craftCard = [...ctx.cardMap.values()].find(
    c => c.CardName === craftName && c.Type?.includes('クラフト'),
  );
  if (!craftCard) {
    return done(addLog(ctx, `クラフトカード「${a.cardName}」が見つかりません`));
  }
  const s = ownerState(a.owner, ctx);
  // 🔴2026-10-20＝**1枚ずつ個体番号を振る**（`createTokenInstanceId`＝同じファイルの他のクラフト生成と同じ）。
  //   旧＝カード番号そのまま（`Array(count).fill(CardNum)`）＝《改造素材》が何枚あっても同じ文字列になり、
  //   使ったものと未使用のものがルリグトラッシュとルリグデッキに「同じカード」として並んだ（自己対戦の二重存在）。
  let cur = s;
  const additions: string[] = [];
  for (let i = 0; i < a.count; i++) {
    const inst = createTokenInstanceId(ctx.cardMap, craftCard.CardName, cur, a.owner === 'self' ? ctx.otherState : ctx.ownerState) ?? craftCard.CardNum;
    additions.push(inst);
    cur = { ...cur, lrig_deck: [inst, ...cur.lrig_deck] };
  }
  const newState: PlayerState = {
    ...s,
    lrig_deck: [...additions, ...s.lrig_deck],
  };
  return done(addLog(
    setOwnerState(a.owner, newState, ctx),
    `${craftName}×${a.count}`,
  ));
}

// SET_CARD_COST_REPLACEMENT: カード名指定の使用コスト置換をゲーム間の PlayerState へ書く（WXK03-002-E3）。
// 実際の適用は支払い時＝`src/screens/battle/costs.ts` の `computeCostReplacement` が
// `card_cost_replacements` を最優先で参照する（軽減系より前）。同名カードの再設定は後勝ちで上書き。
function execSetCardCostReplacement(a: import('../types/effects').SetCardCostReplacementAction, ctx: ExecCtx): ExecResult {
  const s = ownerState(a.owner, ctx);
  const rest = (s.card_cost_replacements ?? []).filter(r => r.cardName !== a.cardName);
  const newState: PlayerState = {
    ...s,
    card_cost_replacements: [...rest, { cardName: a.cardName, cost: a.cost }],
  };
  const costStr = a.cost.map(c => `《${c.color}×${c.count}》`).join('');
  return done(addLog(
    setOwnerState(a.owner, newState, ctx),
    `このゲームの間、《${a.cardName}》の使用コストは${costStr}になる`,
  ));
}

// ===== メイン実行関数 =====

/**
 * 🆕🔴**§5.3 `O-535`（2026-09-19）＝宣言済みの対象を、もう一度尋ねない。**
 *
 * 🔴**症状**＝「〈対象〉を**対象とし**、〈任意コスト〉して**もよい**。**そうした場合**、それを〜する」
 *   （live 実測 **631効果 / 608カード**）で、**同じ対象を2回選ばされる**＝
 *   ①`SELECT_TARGET_ONLY` で対象を宣言 ②任意コストを払う ③帰結（`BANISH` ほか）が**もう一度**尋ねる。
 *   ③の候補は `freezeStoredTargets` の `fixedCardNums`（または `targetsStored`）で**宣言した札まで絞られている**
 *   のに、`selectOrInteract` に「候補が確定しているなら自動解決」の枝が無いので必ず対話になっていた。
 * 🔴**UX の粗ではない**＝`BattleScreen` は **`SELECT_TARGET` の resume ごとに `collectTargetedTriggers` を呼ぶ**
 *   ので、**「対象にされたとき」の【自】が2回収集される**。`usageLimit` を持つ 17効果は2回目が落ちるが、
 *   **持たない 1効果（`WX25-CP1-060`）は素で二重発火する**（実測＝`ON_TARGETED` は全18効果）。
 *
 * 🔑**先例は `POWER_MODIFY`**（`execPowerModify` の `targetsStored` 分岐）＝
 *   「再び選択UIを出すのは冗長で、しかも同じ対象へ `ON_TARGETED` が二度立つ（対象宣言は1回）」。
 *   この契約を **`executeAction` の出口1箇所**へ広げる（帰結の型は 30種以上あり、
 *   ハンドラごとに書くと必ず付け忘れが出る＝この repo が何度も踏んだ「同じ式を2箇所以上に書く」型）。
 *
 * ⚠**条件は「選ぶ余地が1つも無い」まで絞る**（631効果に効くので、広げると
 *   「選ばせるべき場面で勝手に決まる」へ裏返る）＝
 *   ①`thenAction` が**宣言済み**の印（`targetsStored` / `fixedCardNums`）を持つ
 *   ②`pending.optional` でない（0体を選ぶ自由が無い＝`a.optional` も `target.upToCount` も無い）
 *   ③候補数 ≦ `count`（＝全部取るしかない）
 *   ④`unplaceableCards` が無い（`O-534`＝選べても出せない札は UI/CPU の判断に委ねる）
 *   ⑤合計制約（`selectionConstraint` / `totalPowerMax` / `totalLevelMax`）が無い。
 * ⚠**`autoTargetedCards` には積まない**＝対象化は**宣言ステップ（そこで `ON_TARGETED` が立つ）**で済んでいる。
 *   ここで積むと二重発火を別経路で復活させる。
 * ⚠**宣言そのものは自動解決しない**＝`SELECT_TARGET_ONLY` の `thenAction` は印を持たないので条件①で落ちる
 *   （候補1件でも尋ねる＝そこが `ON_TARGETED` の唯一の収集地点）。
 */
function o535ForcedDeclaredSelection(
  result: ExecResult,
): (PendingInteractionDef & { type: 'SELECT_TARGET' }) | null {
  if (result.done) return null;
  const p = result.pending;
  if (p.type !== 'SELECT_TARGET') return null;
  if (p.unplaceableCards?.length) return null;
  if (p.selectionConstraint || p.totalPowerMax !== undefined || p.totalLevelMax !== undefined) return null;
  const then = p.thenAction as { targetsStored?: boolean; fixedCardNums?: string[]; target?: { filter?: { thisCardOnly?: boolean } } };
  // 🆕2026-12-06（§5.8 レベル2・実機 `V-336` で見つけた）＝「**このシグニ**を／の〜」（`target.filter.thisCardOnly`）も選ぶ余地が無い
  //   ＝原文に「対象とし」が無い＝選ばせない・対象にもしない（`autoTargetedCards` に積まない＝ON_TARGETED は立たない）。
  //   🔴旧＝POWER_MODIFY／BANISH／TRASH／EXILE が候補1体（自分）のまま選択UIを出していた（`WX03-032` の+3000 で1誘発ごとに「決定」）。
  //   ⚠対戦相手が選ぶ形（`opponentResponds`）は除く。
  const thisCardOnly = then.target?.filter?.thisCardOnly === true && !p.opponentResponds;
  const declared = then.targetsStored === true || (then.fixedCardNums?.length ?? 0) > 0 || thisCardOnly;
  if (!declared) return null;
  // 🔴🔑**`pending.optional` で切る**（`a.optional` だけを見て `upToCount` を通す形は**試して戻した**）＝
  //   `upToCount` は「宣言で使い切った『まで』」ではなく、**帰結側の「〜して**もよい**」にも使われている**。
  //   反例＝`WX12-010-E3`「この方法で他のシグニゾーンに移動したシグニを**アップしてもよい**」は
  //   `UP{target:{count:'ALL',upToCount:true}, targetsStored:true}`＝**照応先は engine が算出した集合**
  //   （動いたシグニ）で、任意性はこの UP の側にある。⇒ 自動解決すると**0体を選ぶ自由が消える**
  //   （golden `§6.4 O-8(b)` ほか4本が落ちて分かった）。
  // ⚠**残る二重質問＝13効果 / 13カード**（帰結が `upToCount` の形。`WXDi-P02-043-E1` ほか）＝
  //   `pending` からは「宣言の『まで』」と「帰結の『してもよい』」を区別できないので、ここでは触らない
  //   （直すなら parser 側で帰結の `upToCount` を落とす＝PLAN §5.3 `O-536`）。
  if (p.optional) return null;
  if (!Number.isFinite(p.count) || p.count <= 0) return null;
  if (p.candidates.length === 0 || p.candidates.length > p.count) return null;
  return p;
}

/**
 * `o535ForcedDeclaredSelection` が成立した対話を、その場で `resumeSelectTarget` へ流す。
 * ⚠**深さを制限する**＝`resumeSelectTarget` は内部で `executeAction` を呼ぶので、万一
 *   同じ形の対話を作り直す帰結があっても無限再入しないようにする（保険。実測では1段で閉じる）。
 */
let o535AutoResolveDepth = 0;
function o535AutoResolveDeclared(result: ExecResult, ctx: ExecCtx): ExecResult {
  const pending = o535ForcedDeclaredSelection(result);
  if (!pending) return result;
  if (o535AutoResolveDepth >= 4) return result;
  // ⚠**対話を作った地点の ctx を復元する**＝`needsInteraction` が result へ写した値がそれ
  //   （`storedTargetCards` を落とすと `targetsStored` の絞り込みが resume 側で空振りする）。
  const at: ExecCtx = {
    ...ctx,
    ownerState: result.ownerState,
    otherState: result.otherState,
    logs: result.logs,
    lastProcessedCards: result.lastProcessedCards,
    lastProcessedCount: result.lastProcessedCount,
    lastLookTrashedCards: result.lastLookTrashedCards,
    storedTargetCards: result.storedTargetCards,
    fieldTrashCostCards: result.fieldTrashCostCards,
    trapActivated: result.trapActivated,
    trapSetOwners: result.trapSetOwners,
    abilitySource: result.abilitySource,
    lastAbilitySource: result.lastAbilitySource,
    ...(result.abilitySource?.asSource ? { sourceCardNum: result.abilitySource.cardNum, sourceEffectId: result.abilitySource.effectId ?? ctx.sourceEffectId } : {}),
  };
  o535AutoResolveDepth++;
  try {
    return resumeSelectTarget([...pending.candidates], pending, at);
  } finally {
    o535AutoResolveDepth--;
  }
}

/**
 * 🆕🔴**§5.3 `O-321`/`O-315`/`O-308`③（2026-09-11 第275バッチ）＝エナゾーンへの配置を1箇所で台帳へ記録する。**
 *
 * 🔴**なぜ funnel を作ったか**＝`energy: [...state.energy, …]` は engine だけで **69箇所**ある。
 *   そこへ1行ずつ記録を足す形は、この repo が何度も踏んだ「**同じ式を2箇所以上に書く**」型
 *   （[DRIVE_TRAPS.md](../../docs/DRIVE_TRAPS.md) の冒頭＝台帳の書き漏れが3種類に割れていた実例）そのもの。
 *   ⇒ **全アクションが必ず通る `executeAction` の入口で before/after を差分する**（記録の式は1つだけ）。
 * ⚠**`executeAction` は入れ子で呼ばれる**（`SEQUENCE` の各ステップ）＝外側も内側の追加を「新規」と見るので、
 *   `recordEnergyPlacements` 側で**エントリ単位の重複除去**をしている（`energyPlacement.ts` の近似の項）。
 * ⚠**ここで拾えるのは `cause:'effect'` だけ**＝コスト支払い・エナフェイズのチャージ・「エナに送る」・
 *   バトルバニッシュは `src/screens/` の各地点が `cost` / `rule` で記録する（原文の「コストか効果によって」を
 *   由来で切り分けられるようにするため）。
 */
/**
 * 🆕2026-12-04＝**「シグニN体（N≥2）を対象とし」（「まで」なし）はちょうど N 体を対象にしなければならず、
 * 対象にできるものが N 体に満たなければ1体も対象にできない**（ユーザー裁定＝`O-583`・RULES `R-70`。
 * 公式FAQ `WX21-010`「2体を対象とする効果は、2体を対象にできない場合は1体も対象にできない」・`WX18-004`・`WX16-Re20`）。
 * 🔑**効果を受けないシグニも対象にはできる**（公式FAQ `WX18-004`）＝数えるときは耐性の材料を空にして
 *   試しに1回実行し、出てきた候補の数を見る（各処理の候補の絞り込み＝動的フィルタ・シャドウ等はそのまま使う）。
 * ⚠対象にできる数が足りていれば従来どおり（耐性のあるシグニは処理側が外すので、効くのは残りだけ）。
 */
const O583_DRY = Symbol('o583dry');
function exactTargetCountShortfall(action: EffectAction, ctx: ExecCtx): ExecResult | null {
  if ((ctx as unknown as Record<symbol, boolean>)[O583_DRY]) return null;
  const rec = action as unknown as Record<string, unknown>;
  if (rec.targetsStored || rec.fixedCardNums) return null;
  const isSelectOnly = action.type === 'STUB' && (action as StubAction).id === 'SELECT_TARGET_ONLY';
  const t = (isSelectOnly ? (action as StubAction).selectTarget : (rec.target ?? rec.source)) as
    { type?: string; count?: unknown; upToCount?: boolean; countFromZone?: import('../types/effects').CountFromZone } | undefined;
  // 🆕2026-12-04＝エナの「N枚を対象とし」（`exactCount`＝parser が原文から付ける印）も同じ一般則（公式FAQ `WD20-006`）。
  if (!t || t.upToCount) return null;
  if (t.type !== 'SIGNI' && t.type !== 'TRASH_CARD' && !(t.type === 'ENERGY_CARD' && (t as { exactCount?: boolean }).exactCount)) return null;
  // 🆕2026-12-04＝**参照の枚数（「この方法で捨てた枚数と同じ数だけ対象とし」＝`WD10-007`）も解決した数で同じ判定**。
  //   🔴旧＝数字で書かれた枚数だけ＝2枚捨てて相手のシグニが1体なら、その1体をバニッシュしていた（R-70 の一般則に反する）。
  const need = typeof t.count === 'number' ? t.count
    : (t.count && typeof t.count === 'object') ? resolveCountRef(t.count as import('../types/effects').NumberOrRef, ctx, t.countFromZone) : NaN;
  if (!Number.isFinite(need) || need < 2) return null;
  const dry = {
    ...ctx,
    otherProtectedZones: undefined, otherProtectedZoneRules: undefined, otherAttackNegationProtectedNums: undefined,
    otherDownProtectedNums: undefined, otherBounceProtectedNums: undefined, otherBanishProtectedNums: undefined,
    ownBanishProtectedNums: undefined, otherEffectImmuneNums: undefined, ownEffectImmuneNums: undefined,
    otherTrashFieldProtectedNums: undefined, otherAbilityGainProtectedNums: undefined, otherProtectedSigniNums: undefined,
    [O583_DRY]: true,
  } as unknown as ExecCtx;
  let r: ExecResult;
  try { r = executeActionInner(action, dry); } catch { return null; }
  const available = r.done
    ? (r.lastProcessedCards?.length ?? 0)
    : (r.pending.type === 'SELECT_TARGET' ? (r.pending.candidates?.length ?? 0) : null);
  // 🆕2026-12-05（レガシー Lv4/5 確認・公式FAQ `WX17-028`／`WX14-030`／`WX06-001`）＝**選び方の制約（「それぞれレベルの異なる」等）も数える**。
  //   🔴旧＝候補の枚数だけを数えた＝トラッシュに＜宇宙＞が4枚あってもレベルが2種なら、2枚だけ戻して「そうした場合」まで起きていた。
  //   FAQ＝「条件に合うカードが4枚に満たない場合、1枚もデッキに戻すことはできず、【ダブルクラッシュ】も得られません」。
  const pendSC = !r.done && r.pending.type === 'SELECT_TARGET' ? r.pending : undefined;
  const constrainedShort = available !== null && available >= need && !!pendSC?.selectionConstraint
    && findValidConstrainedSelection(pendSC.candidates ?? [], need, need, pendSC.selectionConstraint, ctx.cardMap) === null;
  if (!constrainedShort && (available === null || available >= need)) return null;
  // 🔴2026-12-23（公式FAQ `WDK15-001`・`WX12-Re07`）＝「〈A〉１枚と〈B〉１枚を対象とし」は**組ごとに別の対象**＝片方の対象が無くても、
  //   対象にできる方だけを対象にして処理する（旧＝合計2枚に満たないとして何も起きなかった）。同じ組から2枚は選べない。
  const groupSC = (t as { selectionConstraint?: import('../types/effects').SelectionConstraint }).selectionConstraint;
  // ⚠**`TRANSFER_TO_DECK` は除く**＝この形の原文は「〈A〉１枚と〈B〉１枚を**デッキに加える**」（対象を取らない・`WXEX1-53`／`PR-322`）＝2枚そろわなければできない。
  if (groupSC?.groups?.length && action.type !== 'TRANSFER_TO_DECK') {
    const pool = (r.done ? r.lastProcessedCards : r.pending.type === 'SELECT_TARGET' ? r.pending.candidates : undefined) ?? [];
    for (let k = Math.min(need - 1, pool.length); k >= 1; k--) {
      if (findValidConstrainedSelection(pool, k, k, groupSC, ctx.cardMap) === null) continue;
      const key = isSelectOnly ? 'selectTarget' : rec.target ? 'target' : 'source';
      return executeActionInner({ ...rec, [key]: { ...t, count: k } } as unknown as EffectAction, ctx);
    }
  }
  return done(addLog({ ...ctx, lastProcessedCards: [] },
    `対象にできるカードが${need}枚に満たないため対象にできない`));
}

/**
 * 🆕2026-12-12（`WXK03-018`・`WXK03-006`）＝効果で場を離れたシグニの「離れる直前の」パワー・レベルを盤面に残す。
 *   前（`ctx`）に場の一番上にいて、後（`r`）に場にいないシグニが対象。パワーは実効パワー（`effectivePowers`）→
 *   無ければ印刷値＋一時修正、レベルは印刷値＋`temp_level_mods`（候補の絞り込み `fieldCandidates` と同じ式）。
 */
type LeftFieldAttrs = NonNullable<PlayerState['left_field_attrs']>;
function leftFieldAttrsOf(before: PlayerState, after: PlayerState, ctx: ExecCtx): LeftFieldAttrs | null {
  const onAfter = new Set(fieldSigniStacks(after).flatMap(st => st ?? []));
  const out: LeftFieldAttrs = {};
  for (const st of fieldSigniStacks(before)) {
    const top = st?.at(-1);
    if (!top || onAfter.has(top)) continue;
    const c = cardOf(ctx.cardMap, top);
    const printedP = parseInt(c?.Power ?? '', 10);
    const power = ctx.effectivePowers?.get(top)
      ?? (Number.isFinite(printedP) ? printedP + (before.temp_power_mods ?? []).filter(m => m.cardNum === top && !m.baseSet).reduce((s, m) => s + m.delta, 0) : undefined);
    const printedL = parseInt(c?.Level ?? '', 10);
    const level = Number.isFinite(printedL)
      ? Math.max(0, printedL + (before.temp_level_mods ?? []).filter(m => m.cardNum === top).reduce((s, m) => s + m.delta, 0))
      : undefined;
    // 🆕2026-12-24＝場所とアップ状態も残す（「このシグニがアップ状態の場合」を解決時に確かめるため・RULES `R-80`）。
    const zone = before.field.signi.findIndex(z => z?.at(-1) === top);
    out[top] = { power, level, ...(zone >= 0 ? { zone, up: !(before.field.signi_down?.[zone] ?? false) } : {}) };
  }
  return Object.keys(out).length ? out : null;
}
function recordLeftFieldAttrs<T extends { ownerState: PlayerState; otherState: PlayerState }>(ctx: ExecCtx, r: T): T {
  const put = (st: PlayerState, add: LeftFieldAttrs | null): PlayerState => {
    if (!add) return st;
    const prev = Object.entries(st.left_field_attrs ?? {}).filter(([k]) => !(k in add)).slice(-12);
    return { ...st, left_field_attrs: { ...Object.fromEntries(prev), ...add } };
  };
  const o = leftFieldAttrsOf(ctx.ownerState, r.ownerState, ctx);
  const t = leftFieldAttrsOf(ctx.otherState, r.otherState, ctx);
  if (!o && !t) return r;
  return { ...r, ownerState: put(r.ownerState, o), otherState: put(r.otherState, t) };
}
/** 場を離れたシグニの「最後に知られた」値（無ければ undefined＝呼び手が印刷値へ落とす）。 */
export function leftFieldAttr(cardNum: string, a: PlayerState | undefined, b: PlayerState | undefined): { power?: number; level?: number } | undefined {
  return a?.left_field_attrs?.[cardNum] ?? b?.left_field_attrs?.[cardNum];
}

export function executeAction(action: EffectAction, ctxIn: ExecCtx): ExecResult {
  const ctx = refreshZoneColors(ctxIn);
  const res = executeActionStamped(action, ctx);
  if (!zoneColorsActive(ctx.cardMap, ctx.ownerState, ctx.otherState)) return res;
  return { ...res, ownerState: recordMovedCardRefs(ctx.ownerState, res.ownerState, ctx.cardMap), otherState: recordMovedCardRefs(ctx.otherState, res.otherState, ctx.cardMap) };
}
function executeActionStamped(action: EffectAction, ctx: ExecCtx): ExecResult {
  // 🆕2026-12-06（§5.8 `WX05-019`）＝この呼び出しで増えた能力の喪失・付与に時点を刻む（`abilityStamps.ts`）。
  return stampPowerModSources(ctx, withMovedCardNames(ctx, stampAbilityRecords(ctx, recordLeftFieldAttrs(ctx, executeActionUnstamped(action, ctx)))));
}

function executeActionUnstamped(action: EffectAction, ctx: ExecCtx): ExecResult {
  // 🆕§5.3 `O-611`＝「次のあなたのターンまで」（期限の印を付ける唯一の入口。選択後は `applyDirectActionImpl`）。
  if (hasSourceTurnSpan(action)) return runWithSourceTurnSpan(action, ctx, a => executeActionUnstamped(a, ctx));
  const raw = o535AutoResolveDeclared(withProtectedTargets(action, ctx, c => executeActionInner(action, c)), ctx);
  const inner = (action as { notAbility?: boolean }).notAbility
    ? { ...raw, ownerState: markNonAbilityGrants(ctx.ownerState, raw.ownerState), otherState: markNonAbilityGrants(ctx.otherState, raw.otherState) } as ExecResult
    : raw;
  // コストの支払い（`OPTIONAL_COST`）は効果ではない＝トラッシュの免疫を掛けない（続きは別の executeAction で掛かる）。
  const isCostLeaf = action.type === 'STUB' && (action as { id?: string }).id === 'OPTIONAL_COST';
  const result = enforceHandGainBlock(ctx, enforceAbilityGainBlock(ctx, enforceTurnSigniLocks(ctx, isCostLeaf ? inner : enforceTrashImmunity(ctx, inner))));
  const ownerPlaced = diffEnergyPlacements(ctx.ownerState, result.ownerState);
  const otherPlaced = diffEnergyPlacements(ctx.otherState, result.otherState);
  if (ownerPlaced.length === 0 && otherPlaced.length === 0) return result;
  return {
    ...result,
    ownerState: recordEnergyPlacements(result.ownerState, ownerPlaced, 'effect'),
    otherState: recordEnergyPlacements(result.otherState, otherPlaced, 'effect'),
  };
}

/**
 * 🆕2026-12-24（報告 8f044d11・RULES `R-134`）＝**いまの効果の、この処理を受けないシグニか**（「〜の効果を受けない」「バニッシュされない」「ダウンしない」等）。
 * 各 `exec*` が候補を絞る条件と同じもの。選んだあとに何も起こさない判定（`resumeSelectTarget`・`applyDirectAction`）が読む。
 */
function isProtectedFromAction(action: EffectAction, cardNum: string, ctx: ExecCtx): boolean {
  if (isEffectImmuneTarget(action, cardNum, ctx)) return true;
  const side = fieldSigniStacks(ctx.otherState).some(z => z?.at(-1) === cardNum) ? 'opponent'
    : fieldSigniStacks(ctx.ownerState).some(z => z?.at(-1) === cardNum) ? 'self' : null;
  if (!side) return false;
  const granted = (axis: string, sources: string[]): boolean => (aliveGrantsIn(side, ctx).grants[cardNum] ?? [])
    .some(kw => kw.startsWith('PROTECTION:') && (kw.includes(axis) || kw.includes('any')) && sources.some(s => kw.endsWith(`:${s}`)));
  switch (action.type) {
    case 'BANISH': {
      if (side === 'self') return !!ctx.ownBanishProtectedNums?.has(cardNum) || granted('BANISH', ['any']);
      const alive = aliveGrantsIn('opponent', ctx);
      return !!ctx.otherBanishProtectedNums?.has(cardNum) || granted('BANISH', ['opponent', 'any'])
        || hasBanishResist(cardNum, ctx.cardMap, alive.grants, undefined, alive.lost(cardNum));
    }
    case 'BOUNCE': return side === 'opponent' && (!!ctx.otherBounceProtectedNums?.includes(cardNum) || granted('BOUNCE', ['opponent']));
    case 'DOWN': return side === 'opponent' && (!!ctx.otherState.prevent_signi_down_by_opp || !!ctx.otherDownProtectedNums?.includes(cardNum) || granted('DOWN', ['opponent']));
    case 'TRASH': return side === 'opponent' && (action as TrashAction).target?.type === 'SIGNI' && !!ctx.otherTrashFieldProtectedNums?.includes(cardNum);
    case 'NEGATE_ATTACK': return side === 'opponent' && !(action as import('../types/effects').NegateAttackAction).damageOnly && !!ctx.otherAttackNegationProtectedNums?.has(cardNum);
    case 'GRANT_KEYWORD': return side === 'opponent' && !!ctx.otherAbilityGainProtectedNums?.includes(cardNum);
    default: return false;
  }
}

/**
 * 🆕2026-12-24（報告 8f044d11）＝「〜１体を対象とし」の選択では、効果を受けないシグニも候補に残す（対象にできないのは【シャドウ】だけ）。
 * 🔴旧＝`exec*` がどれも候補の段階で保護を外していた＝《中盾　ティンベー》の「シグニの効果を受けない」が対象にできない効果になっていた。
 * 保護されたシグニが場にいるときだけ、保護で絞らない候補（`openTargeting`）で選択を作り直す。選択にならない形（すべて〜・対象が前に決まっている・
 * 「このシグニ」・誘発元）は通常の実行のまま＝保護されたシグニは除く。
 */
function withProtectedTargets(action: EffectAction, ctx: ExecCtx, run: (c: ExecCtx) => ExecResult): ExecResult {
  const base = run(ctx);
  const t = (action as { target?: EffectTarget }).target;
  if (ctx.openTargeting || !t || typeof t !== 'object') return base;
  if (t.filter?.thisCardOnly || t.filter?.isTriggerSource) return base;
  const a = action as { targetsStored?: boolean; targetsLastProcessed?: boolean; targetsTriggerSource?: boolean; fixedCardNums?: string[] };
  if (a.targetsStored || a.targetsLastProcessed || a.targetsTriggerSource || a.fixedCardNums) return base;
  const guarded = [...fieldSigniStacks(ctx.otherState), ...fieldSigniStacks(ctx.ownerState)]
    .flatMap(z => z?.at(-1) ?? []).filter(n => isProtectedFromAction(action, n, ctx));
  if (guarded.length === 0) return base;
  const open = run({
    ...ctx, openTargeting: true, otherDownProtectedNums: undefined, otherBounceProtectedNums: undefined, otherBanishProtectedNums: undefined,
    ownBanishProtectedNums: undefined, otherTrashFieldProtectedNums: undefined, otherAbilityGainProtectedNums: undefined,
    otherEffectImmuneNums: undefined, ownEffectImmuneNums: undefined, otherAttackNegationProtectedNums: undefined,
  });
  if (open.done || open.pending.type !== 'SELECT_TARGET' || open.pending.thenAction.type !== action.type) return base;
  const protectedCards = open.pending.candidates.filter(n => guarded.includes(n));
  if (protectedCards.length === 0) return base;
  return { ...open, pending: { ...open.pending, protectedCards } };
}

function executeActionInner(action: EffectAction, ctx: ExecCtx): ExecResult {
  const successUsageEffectId = (action as SuccessUsageMarkedAction)._successUsageEffectId;
  if (successUsageEffectId) {
    return executeSuccessUsageMarkedAction(action as SuccessUsageMarkedAction, successUsageEffectId, ctx);
  }
  // 🆕§5.3 `O-553`＝「ルリグ１体を対象とし」はアシストルリグも候補（`execAssistInclusiveLrig`）。
  const assistLrigT = assistInclusiveLrigTarget(action);
  if (assistLrigT) return execAssistInclusiveLrig(action, assistLrigT, ctx);
  // 🆕§5.3 `O-557`＝対象を先に選んだ形（`SELECT_TARGET_ONLY{LRIG,includeAssistLrig}` → `targetsStored`）で
  //   選ばれたのがアシストルリグなら、そのルリグへ当てる（従来の各処理はセンターしか見ない）。
  const storedAssistLrig = ASSIST_INCLUSIVE_LRIG_TYPES.has(action.type)
    ? storedAssistLrigOf(action as unknown as Parameters<typeof storedAssistLrigOf>[0], ctx) : undefined;
  if (storedAssistLrig) return applyChosenAssistLrig(action, storedAssistLrig, ctx);
  const shortTargets = exactTargetCountShortfall(action, ctx);
  if (shortTargets) return shortTargets;
  switch (action.type) {
    case 'DRAW':                    return execDraw(action as DrawAction, ctx);
    case 'LOOK_AT_DECK_AND_LIFE':   return execLookAtDeckAndLife(action as import('../types/effects').LookAtDeckAndLifeAction, ctx);
    case 'BANISH':                  return execBanish(action as BanishAction, ctx);
    case 'BOUNCE':                  return execBounce(action as BounceAction, ctx);
    case 'SEND_TO_ENERGY':          return execSendToEnergy(action as SendToEnergyAction, ctx);
    case 'POWER_MODIFY':            return execPowerModify(action as PowerModifyAction, ctx);
    case 'LEVEL_MODIFY':            return execLevelModify(action as import('../types/effects').LevelModifyAction, ctx);
    case 'POWER_MULTIPLY':          return execPowerMultiply(action as import('../types/effects').PowerMultiplyAction, ctx);
    case 'POWER_SET':               return execPowerSet(action as PowerSetAction, ctx);
    case 'TRASH':                   return execTrash(action as TrashAction, ctx);
    case 'EXILE':                   return execExile(action as import('../types/effects').ExileAction, ctx);
    case 'ENERGY_CHARGE':           return execEnergyCharge(action as EnergyChargeAction, ctx);
    case 'EQUALIZE_ENERGY':         return execEqualizeEnergy(action as import('../types/effects').EqualizeEnergyAction, ctx);
    case 'ENERGY_CHARGE_FROM_DECK': return execEnergyChargeFromDeck(action as EnergyChargeFromDeckAction, ctx);
    case 'LIFE_CRASH':              return execLifeCrash(action as LifeCrashAction, ctx);
    case 'INSTALL_DELAYED_TRIGGER': return execInstallDelayedTrigger(action as import('../types/effects').InstallDelayedTriggerAction, ctx);
    case 'REVEAL_DECK_TOP':         return execRevealDeckTop(action as import('../types/effects').RevealDeckTopAction, ctx);
    case 'SWAP_DECK_TOP_AND_LIFE': return execSwapDeckTopAndLife(action as import('../types/effects').SwapDeckTopAndLifeAction, ctx);
    case 'TRASH_REVEALED':          return execTrashRevealed(action as import('../types/effects').TrashRevealedAction, ctx);
    case 'SHUFFLE_DECK':            return execShuffleDeck(action as ShuffleDeckAction, ctx);
    case 'REVEAL':                  return execReveal(action as import('../types/effects').RevealAction, ctx);
    case 'ADD_TO_HAND':             return done(addLog(ctx, 'カードを手札に加える')); // SEARCH内で処理
    case 'TRANSFER_TO_HAND':        return execTransferToHand(action as TransferToHandAction, ctx);
    case 'ADD_TO_FIELD':            return execAddToField(action as AddToFieldAction, ctx);
    case 'PLACE_SIGNI_ON_FIELD':    return execPlaceSigniOnField(action as import('../types/effects').PlaceSigniOnFieldAction, ctx);
    case 'ADD_TO_LIFE':             return execAddToLife(action as AddToLifeAction, ctx);
    case 'FREEZE':                  return execFreeze(action as FreezeAction, ctx);
    case 'DOWN':                    return execDown(action as DownAction, ctx);
    case 'UP':                      return execUp(action as UpAction, ctx);
    case 'BLOCK_ACTION':            return execBlockAction(action as BlockActionAction, ctx);
    case 'STORY_CHANGE':            return execStoryChange(action as StoryChangeAction, ctx);
    case 'GRANT_KEYWORD':           return execGrantKeyword(action as GrantKeywordAction, ctx);
    case 'GRANT_EFFECT':            return execGrantEffect(action as GrantEffectAction, ctx);
    case 'SEARCH':                  return execSearch(action as SearchAction, ctx);
    case 'SEQUENCE':                return execSequence(action as SequenceAction, ctx);
    case 'REPEAT':                  return execRepeat(action as RepeatAction, ctx);
    case 'SELECT_COLOR':            return execSelectColor(action as SelectColorAction, ctx);
    case 'PREVENT_REFRESH':         return execPreventRefresh(action as PreventRefreshAction, ctx);
    case 'RECOLLECT_GATE':         return done(addLog(ctx, 'レコレクトゲート'));
    case 'CHOOSE':                  return execChoose(action as ChooseAction, ctx);
    case 'CONDITIONAL':             return execConditional(action as ConditionalAction, ctx);
    case 'LOOK_AND_REORDER':        return execLookAndReorder(action as LookAndReorderAction, ctx);
    case 'TRANSFER_TO_DECK':        return execTransferToDeckRecordingShuffle(action as TransferToDeckAction, ctx);
    case 'PLACE_KEY_FROM_LRIG_DECK': return execPlaceKeyFromLrigDeck(action as import('../types/effects').PlaceKeyFromLrigDeckAction, ctx);
    case 'PLACE_LRIGS_UNDER_CENTER': return execPlaceLrigsUnderCenter(action as import('../types/effects').PlaceLrigsUnderCenterAction, ctx);
    case 'COUNTER_SPELL': {
      // 打ち消し自体と打ち消しログは画面側（`performCutinUse`＝打ち消したスペルを `lastProcessedCards` に入れて渡す）。
      // 🆕2026-12-04＝**打ち消すスペルが無ければ「何も起きなかった」**（`WX22-005`③をメインフェイズに選ぶと、
      //   「そうした場合」の後半＝相手のエナをトラッシュ・ライフクロス追加が起きていた）。処理したカードはスペルだけ残す。
      const counteredSpells = (ctx.lastProcessedCards ?? [])
        .filter(n => cardTypeMatches(cardOf(ctx.cardMap, n)?.Type, 'スペル'));
      if (counteredSpells.length > 0) return done({ ...ctx, lastProcessedCards: counteredSpells });
      // 🆕2026-12-04＝**選んだ肢の打ち消し**（`counterable_spell_this_turn`＝カットインで使ったときだけ相手側に置かれる）。
      //   旧＝カットインで使うと**どの肢を選んでも使った時点で打ち消していた**（`WD23-012-A` で①凍結を選んでもスペルが消えた）。
      //   ⚠コストの合計が上限を超えるスペルは打ち消せない（その肢は選べない）。
      const csMark = ctx.otherState.counterable_spell_this_turn;
      const csMax = (action as import('../types/effects').CounterSpellAction).maxCost;
      if (csMark && !csMark.countered && (csMax === undefined || csMark.costTotal <= csMax)) {
        const casterAfter: PlayerState = { ...ctx.otherState, counterable_spell_this_turn: { ...csMark, countered: true },
          ...(csMark.place === 'trash' ? { trash: [...ctx.otherState.trash, csMark.cardNum] }
            : csMark.place === 'lrig_trash' ? { lrig_trash: [...ctx.otherState.lrig_trash, csMark.cardNum] }
            : csMark.place === 'excluded' ? { excluded: [...(ctx.otherState.excluded ?? []), csMark.cardNum] } : {}) };
        const ownerAfter: PlayerState = csMark.place === 'responder_trash'
          ? { ...ctx.ownerState, trash: [...ctx.ownerState.trash, csMark.cardNum] } : ctx.ownerState;
        return done(addLog({ ...ctx, ownerState: ownerAfter, otherState: casterAfter, lastProcessedCards: [csMark.cardNum] },
          `「${cardOf(ctx.cardMap, csMark.cardNum)?.CardName ?? csMark.cardNum}」を打ち消した`));
      }
      return doneFailed(addLog({ ...ctx, lastProcessedCards: [] }, '打ち消すスペルがない'));
    }
    case 'SELF_PLAY_RESTRICT':      return done(ctx); // CONTINUOUS 出撃制限。実 enforcement は召喚の canSelfPlay と配置ゲート `deployLimit.ts`（executor では no-op）
    // 🆕§5.3 `O-290`（2026-09-11）＝自分自身の配置コインコストの置き換え【常】。
    //   実 enforcement は UI のキー配置2地点（`keyPlaceCoinCostOf`）＝executor では no-op。
    case 'SELF_PLACE_COIN_COST':    return done(ctx);
    case 'COST_REDUCTION': {
      // 次に使用するスペルのコスト軽減（WX04-008）: フラグに積み、BattleScreenのスペル使用コスト計算で消費。
      const cr = action as import('../types/effects').CostReductionAction;
      if (cr.targetCardType === 'スペル' && !cr.isGrowCost && cr.reduction?.length) {
        const existing = ctx.ownerState.next_spell_cost_reduction ?? [];
        return done(addLog(
          { ...ctx, ownerState: { ...ctx.ownerState, next_spell_cost_reduction: [...existing, ...cr.reduction] } },
          `次に使用するスペルのコストを${cr.reduction.map(r => `《${r.color}×${r.count}》`).join('')}軽減`));
      }
      // 🆕**「このターン、次にあなたが使用するルリグの【起】能力の使用コストは《無》減る」**
      //   （§5.3 `O-259` 第7バッチ・`WX25-CD1-17-E1`）＝アーツ／スペルと同型の予約に積む。
      if (cr.forNextLrigActivated && cr.reduction?.length) {
        const existingLA = ctx.ownerState.next_lrig_act_cost_reduction ?? [];
        return done(addLog(
          { ...ctx, ownerState: { ...ctx.ownerState, next_lrig_act_cost_reduction: [...existingLA, ...cr.reduction] } },
          `次に使用するルリグの【起】能力のコストを${cr.reduction.map(r => `《${r.color}×${r.count}》`).join('')}軽減`));
      }
      // 【チェイン】＝「このターン、あなたが次にアーツを使用する場合、それの使用コストは《色×1》…減る」
      // （タスク12(xciii)）。スペル版と同型の状態に積み、ArtsModal のコスト計算で消費する。
      if (cr.targetCardType === 'アーツ' && !cr.isGrowCost && cr.reduction?.length) {
        const existingArts = ctx.ownerState.next_arts_cost_reduction ?? [];
        // 🆕**色限定を予約へ持ち越す**（§5.3 `O-259`・`WXK01-060-E1`「次に**緑の**アーツ」）。
        //   🔴落とすと**どの色のアーツでも安くなる**（過剰実行）。⚠未指定は従来どおり全色。
        const addArts = cr.color
          ? cr.reduction.map(r => ({ ...r, targetColor: cr.color as string }))
          : cr.reduction;
        return done(addLog(
          { ...ctx, ownerState: { ...ctx.ownerState, next_arts_cost_reduction: [...existingArts, ...addArts] } },
          `次に使用する${cr.color ? `${cr.color}の` : ''}アーツのコストを${cr.reduction.map(r => `《${r.color}×${r.count}》`).join('')}軽減`));
      }
      return done(addLog(ctx, 'コスト軽減'));
    }
    case 'GRANT_PROTECTION':        return execGrantProtection(action as GrantProtectionAction, ctx);
    case 'ATTACH_CHARM':            return execAttachCharm(action as AttachCharmAction, ctx);
    case 'ATTACH_FACEDOWN_FROM_HAND': return execAttachFacedownFromHand(action as AttachFacedownFromHandAction, ctx);
    case 'REVEAL_AND_PICK':         return execRevealAndPick(action as RevealAndPickAction, ctx);
    case 'LOOK_PICK_CHAIN':         return execLookPickChain(action as import('../types/effects').LookPickChainAction, ctx);
    case 'PLAY_FREE':               return execPlayFree(action as PlayFreeAction, ctx);
    case 'PLAY_FREE_FROM_TRASH':    return execPlayFreeFromTrash(action as import('../types/effects').PlayFreeFromTrashAction, ctx);
    case 'COST_INCREASE':           return execCostIncrease(action as CostIncreaseAction, ctx);
    case 'POWER_MODIFY_PER_FIELD':     return execPowerModifyPerField(action as PowerModifyPerFieldAction, ctx);
    case 'DRAW_PER_FIELD_COUNT':       return execDrawPerFieldCount(action as import('../types/effects').DrawPerFieldCountAction, ctx);
    case 'DRAW_PER_LRIG_LEVEL':        return execDrawPerLrigLevel(action as import('../types/effects').DrawPerLrigLevelAction, ctx);
    case 'ENERGY_CHARGE_PER_LRIG_LEVEL': return execEnergyChargePerLrigLevel(action as import('../types/effects').EnergyChargePerLrigLevelAction, ctx);
    case 'ENERGY_CHARGE_FROM_DECK_PER_FIELD_COUNT': return execEnergyChargeFromDeckPerFieldCount(action as import('../types/effects').EnergyChargeFromDeckPerFieldCountAction, ctx);
    case 'AWAKEN_SIGNI':               return execAwakenSigni(action as import('../types/effects').AwakenSigniAction, ctx);
    case 'NEGATE_ATTACK':              return execNegateAttack(action as import('../types/effects').NegateAttackAction, ctx);
    case 'PLACE_UNDER_SIGNI':          return execPlaceUnderSigni(action as import('../types/effects').PlaceUnderSigniAction, ctx);
    case 'STACK_SPELL': {  // §6.1 タスク7: トラッシュ等からスペルをmaxCount枚まで選び、このカードの下に置く（WX11-029）
      const ss = action as import('../types/effects').StackSpellAction;
      return execPlaceUnderSigni({ type: 'PLACE_UNDER_SIGNI', source: ss.from, count: ss.maxCount, upToCount: true, filter: ss.filter }, ctx);
    }
    case 'PLACE_UNDER_SOURCE_SIGNI':   return done(addLog(ctx, 'シグニの下に置く（直接呼出）')); // applyDirectAction内で処理
    case 'TAKE_FROM_UNDER_SIGNI':      return execTakeFromUnderSigni(action as import('../types/effects').TakeFromUnderSigniAction, ctx);
    case 'POWER_MODIFY_PER_LRIG_LEVEL': return execPowerModifyPerLrigLevel(action as PowerModifyPerLrigLevelAction, ctx);
    case 'POWER_MODIFY_PER_LEVEL_SUM':  return execPowerModifyPerLevelSum(action as import('../types/effects').PowerModifyPerLevelSumAction, ctx);
    case 'FORCE_END_TURN':             return done(addLog({ ...ctx, forceEndTurn: true }, 'ターンを強制終了'));
    case 'CHARM_PROTECTION':           return execCharmProtection(action as CharmProtectionAction, ctx);
    case 'MUTUAL_DISCARD_AND_DRAW': return execMutualDiscardAndDraw(action as MutualDiscardAndDrawAction, ctx);
    case 'VARIABLE_DISCARD_AND_DRAW': return execVariableDiscardAndDraw(action as VariableDiscardAndDrawAction, ctx);
    case 'RETURN_ASSIST_LRIG_TO_DECK': return execReturnAssistLrigToDeck(action as ReturnAssistLrigToDeckAction, ctx);
    case 'REMOVE_ABILITIES':        return execRemoveAbilities(action as RemoveAbilitiesAction, ctx);
    case 'GAIN_COIN':               return execGainCoin(action as GainCoinAction, ctx);
    case 'DISCARD_BOTH':            return execDiscardBoth(action as DiscardBothAction, ctx);
    case 'REMOVE_CHARM':            return execRemoveCharm(action as RemoveCharmAction, ctx);
    case 'FORCE_SIGNI_ATTACK':      return execForceSigniAttack(action as ForceSigniAttackAction, ctx);
    case 'POWER_MODIFY_PER_TRASH_COUNT': return execPowerModifyPerTrashCount(action as PowerModifyPerTrashCountAction, ctx);
    case 'POWER_MODIFY_PER_LIFE_COUNT':  return execPowerModifyPerLifeCount(action as PowerModifyPerLifeCountAction, ctx);
    case 'POWER_MODIFY_PER_HAND_COUNT':  return execPowerModifyPerHandCount(action as import('../types/effects').PowerModifyPerHandCountAction, ctx);
    case 'GRANT_LRIG_ABILITY': {
      const ga = action as GrantLrigAbilityAction;
      if (ga.abilities && ga.abilities.length > 0) {
        const untilOppTurn = ga.duration === 'UNTIL_OPP_TURN_END';
        // 🆕2026-12-24＝「すべてのルリグは〜を得る」＝センターと左右のアシストへ1体ずつ（カード単位の `granted_effects`）。
        //   ⚠効果の番号をルリグごとに分ける＝同じ番号のままだと《ターン１回》をルリグどうしで共有してしまう。
        if (ga.allLrigs && ga.targetOwner !== 'opponent') {
          const keyAL = untilOppTurn ? 'granted_effects_until_opp_turn' : 'granted_effects';
          const grantedAL = { ...(ctx.ownerState[keyAL] ?? {}) };
          const topsAL = lrigZoneTops(ctx.ownerState.field);
          topsAL.forEach((n, i) => {
            if (!n) return;
            const abilitiesAL = ga.abilities.map(ab => ({ ...ab, effectId: `${ab.effectId}-${'CLR'[i]}` }));
            grantedAL[n] = [...(grantedAL[n] ?? []), ...abilitiesAL];
          });
          return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, [keyAL]: grantedAL } },
            `あなたのすべてのルリグの付与能力: ${ga.rawText ?? `能力を${ga.abilities.length}つ得る`}`));
        }
        const storeKey = untilOppTurn ? 'lrig_granted_auto_effects_until_opp_turn' : 'lrig_granted_auto_effects';
        const targetsOpponent = ga.targetOwner === 'opponent';
        const targetState = targetsOpponent ? ctx.otherState : ctx.ownerState;
        const existing = targetState[storeKey] ?? [];
        // 🆕2026-12-14（`WXK03-001-E3` の公式 FAQ）＝対象のセンタールリグが**対戦相手の効果を受けない**なら能力を得ない
        //   （能力を得るのはカードの情報の変化）。得た能力はそのルリグに紐づける（グロウしたら失う＝`dropUnboundLrigGrants`）。
        const targetLrigGLA = targetState.field.lrig.at(-1);
        if (targetsOpponent && targetLrigGLA && ctx.otherEffectImmuneNums?.has(targetLrigGLA)) {
          return done(addLog(ctx, '対象のルリグは対戦相手の効果を受けない（能力を得ない）'));
        }
        const bindGLA = (ab: CardEffect): CardEffect => (ga.targetedCenter && targetLrigGLA ? { ...ab, boundLrig: targetLrigGLA } : ab);
        // permanent（「このゲームの間」）は各能力に permanentGrant を刻み、ターン境界リセットで残す
        const granted = (ga.permanent
          ? ga.abilities.map(ab => ({ ...ab, permanentGrant: true }))
          : ga.duration === 'UNTIL_OWN_ENERGY_PHASE_END'
            ? ga.abilities.map(ab => ({ ...ab, untilOwnEnergyPhaseEndGrant: true }))
            : ga.abilities).map(bindGLA);
        const guardAlt = ga.abilities
          .map(ab => ab.action)
          .find((act): act is import('../types/effects').StubAction =>
            act.type === 'STUB' && act.id === 'GUARD_ALT_HAND_REPLACE');
        const holographReplace = ga.abilities.some(ab =>
          ab.action.type === 'STUB' && ab.action.id === 'HOLOGRAPH_REVEAL_REPLACE');
        // §6.4 ライフクラッシュ置換の【常】付与（`WXDi-CP01-023`）＝**付与時に宣言を積む**。
        // ⚠CONTINUOUS は `executeAction` を通らないので、能力として持たせるだけでは恒久 no-op になる
        //   （続き424 の `FORCE_SIGNI_ATTACK` と同型）。`GUARD_ALT_HAND_REPLACE` と同じ扱い。
        const lifeCrashRepl = ga.abilities
          .map(ab => ab.action)
          .filter((act): act is import('../types/effects').LifeCrashReplaceAction =>
            act.type === 'LIFE_CRASH_REPLACE')
          .map((act): import('../types').LifeCrashReplacement => ({
            kind: act.replaceKind, count: act.count,
            ...(ctx.sourceCardNum ? { sourceCardNum: ctx.sourceCardNum } : {}),
            ...(act.damageSource ? { damageSource: act.damageSource } : {}),
            ...(act.byAttack ? { byAttack: true } : {}),
            ...(act.onCrash ? { onCrash: true } : {}),
            ...(act.perCard ? { perCard: true } : {}),
            ...(act.once ? { once: true } : {}),
            ...(act.optional ? { optional: true } : {}),
          }));
        const newTarget: PlayerState = {
          ...targetState,
          [storeKey]: [...existing, ...granted],
          ...(guardAlt
            ? (untilOppTurn
              ? { guard_alt_hand_until_opp_turn: guardAlt.count ?? 1 }
              : { game_guard_alt_hand: guardAlt.count ?? 1 })
            : {}),
          ...(holographReplace ? { holograph_reveal_replace_this_turn: true } : {}),
          ...(lifeCrashRepl.length > 0
            ? { life_crash_replacements: [...(targetState.life_crash_replacements ?? []), ...lifeCrashRepl] }
            : {}),
        };
        const nextCtx = targetsOpponent ? { ...ctx, otherState: newTarget } : { ...ctx, ownerState: newTarget };
        return done(addLog(nextCtx, `${targetsOpponent ? '対戦相手の' : ''}ルリグ付与能力${ga.permanent ? '（このゲームの間）' : ''}: ${ga.rawText ?? `能力を${ga.abilities.length}つ得る`}`));
      }
      return done(ctx);
    }
    case 'GRANT_PLAYER_ABILITY': {
      const gp = action as import('../types/effects').GrantPlayerAbilityAction;
      if (!gp.abilities?.length) return done(ctx);
      // ⚠**得る側は効果のオーナーとは限らない**（「対戦相手は以下の能力を得る」＝§6.4 O-4）。
      //   落とすと相手に課すはずの不利益を自分が背負う裏返しになる。
      const gpOwner: Owner = gp.targetOwner === 'opponent' ? 'opponent' : 'self';
      const gpState = ownerState(gpOwner, ctx);
      const existing = gpState.game_granted_effects ?? [];
      const existingIds = new Set(existing.map(e => e.effectId));
      const additions = gp.abilities.filter(e => !existingIds.has(e.effectId));
      return done(addLog(setOwnerState(gpOwner, { ...gpState, game_granted_effects: [...existing, ...additions] }, ctx),
        `${gpOwner === 'self' ? 'あなた' : '対戦相手'}のプレイヤー付与能力（このゲームの間）: ${gp.rawText ?? additions.map(e => e.effectId).join(',')}`));
    }
    case 'DRAW_PHASE_REPLACEMENT':
      return done(addLog(ctx, 'ドローフェイズの通常ドロー置換（フェイズ進行時に適用）'));
    case 'PLACE_VIRUS':                  return execPlaceVirus(action as PlaceVirusAction, ctx);
    case 'ATTACH_ACCE':                  return execAttachAcce(action as AttachAcceAction, ctx);
    case 'FIELD_SIGNI_TO_ACCE':          return execFieldSigniToAcce(action as import('../types/effects').FieldSigniToAcceAction, ctx);
    case 'BLOOD_CRYSTAL_ARMOR':          return execBloodCrystalArmor(action as BloodCrystalArmorAction, ctx);
    case 'POWER_MODIFY_PER_VIRUS_COUNT': return done(addLog(ctx, 'ウィルス数比例パワー（effectEngine処理）'));
    case 'LRIG_LIMIT_MODIFY': {
      // ⚠**`until:'PERMANENT'` だけが「常在」＝`collectLrigColorAndLimitMods` が毎フレーム集計する**ので
      //   ここでは何もしない（実行するとフラグ側と二重計上になる）。
      //   `END_OF_TURN`/`NEXT_TURN` は**実行時に1回だけ state へ書く**種類で、従来ここはログだけの no-op だった
      //   ＝`WX16-Re19-E2`（【出】「次の対戦相手のメインフェイズの間、対戦相手のリミットは1減る」）が丸ごと死んでいた（続き407）。
      const lm = action as import('../types/effects').LrigLimitModifyAction;
      if (lm.until === 'PERMANENT') return done(addLog(ctx, `リミット${lm.delta > 0 ? '+' : ''}${lm.delta}（常在＝effectEngine が集計）`));
      const lmOwner: Owner = lm.owner === 'opponent' ? 'opponent' : 'self';
      const lmState = ownerState(lmOwner, ctx);
      // 🆕2026-12-05「次の〈そのプレイヤーの〉メインフェイズ終了時まで」（`WXDi-P16-047-E2`）＝**いまから**効き、
      //   **いまのセンタールリグにだけ**効く（公式FAQ＝グロウして別のカードになると効かない）。
      //   🔴旧＝`NEXT_TURN`（メインフェイズから）として予約していた＝発動したターンには効かず、グロウ後のルリグにだけ効く正反対の挙動。
      if (lm.until === 'UNTIL_OWN_NEXT_MAIN_PHASE_END') {
        const centerLm = lmState.field.lrig.at(-1);
        if (!centerLm) return done(addLog(ctx, 'センタールリグがいない：リミットは変わらない'));
        const lmBound: PlayerState = {
          ...lmState,
          lrig_limit_mod_until_own_main_phase_end: [
            ...(lmState.lrig_limit_mod_until_own_main_phase_end ?? []), { lrig: centerLm, delta: lm.delta },
          ],
        };
        return done(addLog(setOwnerState(lmOwner, lmBound, ctx),
          `${lmOwner === 'opponent' ? '対戦相手の' : ''}センタールリグのリミット${lm.delta > 0 ? '+' : ''}${lm.delta}（次の${lmOwner === 'opponent' ? '対戦相手の' : 'あなたの'}メインフェイズ終了時まで）`));
      }
      // NEXT_TURN は「次のそのプレイヤーのメインフェイズから」＝pending へ積み、BattleScreen の
      // GROW→MAIN 遷移が `lrig_limit_mod_main_phase`（メインフェイズの間だけ・`O-588`）へ移す（STUB `OPP_MAIN_PHASE_LIMIT_DOWN` と同じ経路）。
      const lmNext: PlayerState = lm.until === 'NEXT_TURN'
        ? { ...lmState, pending_lrig_limit_mod: (lmState.pending_lrig_limit_mod ?? 0) + lm.delta }
        : { ...lmState, lrig_limit_mod: (lmState.lrig_limit_mod ?? 0) + lm.delta };
      return done(addLog(setOwnerState(lmOwner, lmNext, ctx),
        `${lmOwner === 'opponent' ? '対戦相手の' : ''}ルリグリミット${lm.delta > 0 ? '+' : ''}${lm.delta}${lm.until === 'NEXT_TURN' ? '（次のメインフェイズの間）' : '（ターン終了時まで）'}`));
    }
    case 'ADD_CRAFT_TO_LRIG_DECK':       return execAddCraftToLrigDeck(action as import('../types/effects').AddCraftToLrigDeckAction, ctx);
    case 'SET_CARD_COST_REPLACEMENT':    return execSetCardCostReplacement(action as import('../types/effects').SetCardCostReplacementAction, ctx);
    //  以下はCONTINUOUS効果専用（effectEngine側で処理）
    // 🆕**`GROW_COST_REDUCTION` の実行形**（2026-09-02・§5.3 `O-180`・`WX24-P2-043`）。
    // 🔴**この型には実行ハンドラが1つも無かった**＝`collectGrowCostReductions` は**場の CONTINUOUS**しか
    //   走査しないので、ピース／アーツが解決時に宣言する形は**丸ごと無言 no-op**（カードが何もしない）だった。
    // ⚠**ここで扱うのは `nextAssistGrowOnly`（一過性）だけ**＝場に居続ける【常】版は従来どおり
    //   `collectGrowCostReductions` が毎回計算する（state に焼くと二重に効く）。
    case 'GROW_COST_REDUCTION': {
      const gcrAct = action as import('../types/effects').GrowCostReductionAction;
      if (gcrAct.nextGrowOnly) {
        const reductionNG = (gcrAct.reduction ?? []).map(r => ({ color: r.color, count: r.count }));
        return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
          next_grow_cost_reduction: [...(ctx.ownerState.next_grow_cost_reduction ?? []), ...reductionNG] } },
        `このターン、次のグロウのコスト${reductionNG.map(r => `《${r.color}×${r.count}》`).join('')}減`));
      }
      if (!gcrAct.nextAssistGrowOnly) {
        return done(addLog(ctx, 'グロウコスト軽減（【常】宣言・判定は collectGrowCostReductions）'));
      }
      const modsGcr = {
        ...(gcrAct.ignoreLrigType ? { ignoreLrigType: true } : {}),
        ...(gcrAct.reduction?.length ? { reduction: gcrAct.reduction.map(r => ({ color: r.color, count: r.count })) } : {}),
      };
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, next_assist_grow_mods: modsGcr } },
        `このターン、次のアシストグロウ${gcrAct.ignoreLrigType ? 'はルリグタイプを無視' : ''}${gcrAct.reduction?.length ? `／コスト${gcrAct.reduction.map(r => `《${r.color}×${r.count}》`).join('')}減` : ''}`));
    }
    case 'BANISH_REDIRECT': {
      const brAction = action as BanishRedirectAction;
      // 「正面に配置されたそのシグニ」等：トリガー元へ対象選択なしで固定。
      // payload だけ書いても applyDirectAction へ渡さなければ silent no-op なので、ここが消費地点。
      if (brAction.targetsTriggerSource) {
        const cardNum = ctx.triggeringCardNum ?? ctx.sourceCardNum;
        if (!cardNum) return done(addLog(ctx, 'バニッシュ先変更対象（トリガー元）を特定できない'));
        const targetState = brAction.target.owner === 'self' ? ctx.ownerState : ctx.otherState;
        const cands = fieldCandidates(targetState, brAction.target.filter, ctx.cardMap, ctx.effectivePowers,
          ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(targetState, ctx));
        if (!cands.includes(cardNum)) return done(addLog(ctx, 'バニッシュ先変更対象が場にいない'));
        return applyDirectAction(brAction, cardNum, ctx);
      }
      // targetsLastProcessed: 「それ」= 直前ステップで選択/処理したシグニへ選択UIなしで適用。
      // 直前ステップが空振りなら did-it ゲートとして no-op（全体フラグや全候補へのフォールバックはしない）。
      if (brAction.targetsLastProcessed) {
        let cur = ctx;
        for (const cardNum of ctx.lastProcessedCards ?? []) {
          const applied = applyDirectAction(brAction, cardNum, cur);
          cur = { ...cur, ownerState: applied.ownerState, otherState: applied.otherState, logs: applied.logs };
        }
        return done(cur);
      }
      // 「相手のシグニ1体を対象とし、このターン、それが…」は選択対象だけを保持する。
      if (!brAction.bySource && brAction.redirectTo === 'trash' && brAction.target.owner === 'opponent' && brAction.target.count === 1) {
        let cands = fieldCandidates(ctx.otherState, brAction.target.filter, ctx.cardMap, ctx.effectivePowers,
          ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.otherState, ctx));
        // 🆕**§5.3 `O-451`（2026-09-15）＝`targetsStored` の消費地点。**
        //   原文が「〈対象〉を**対象とし**、〜の**場合**、…」の順の効果は `O-413` の正準形
        //   （`SELECT_TARGET_ONLY` → `STORE` → `CONDITIONAL{…, then: ここ}`）で来るので、
        //   **宣言した1体へ絞らないと別のシグニを選び直せる**（`WXDi-P12-054-E2` / `WX25-P3-104-E1`）。
        if (brAction.targetsStored) cands = cands.filter(n => (ctx.storedTargetCards ?? []).includes(n));
        if (brAction.fixedCardNums) cands = cands.filter(n => brAction.fixedCardNums!.includes(n));
        return selectOrInteract(cands, 1, brAction.target.upToCount ?? false, 'opp_field', brAction, undefined, ctx);
      }
      // 付与形「シグニ1体を対象とし、それは能力を得る」：対象シグニ自身を redirect 発生源として登録する。
      if (brAction.bySource && brAction.target.owner === 'self' && brAction.target.count === 1) {
        const cands = fieldCandidates(ctx.ownerState, brAction.target.filter, ctx.cardMap, ctx.effectivePowers,
          ctx.allColorSigniNums, ctx.fieldSigniExtraColors, kwCtxFor(ctx.ownerState, ctx));
        return selectOrInteract(cands, 1, brAction.target.upToCount ?? false, 'self_field', brAction, undefined, ctx);
      }
      // redirectTo:'exile'＝「エナゾーンに置かれる代わりにゲームから除外」（SPDi47-05）。既定（trash）と同じ
      // ターン内フラグ方式＝banishDestination／BattleScreen のバトル・パワー0経路が参照し、ターン境界でリセット。
      if ((action as BanishRedirectAction).redirectTo === 'exile') {
        const newOwnerEx: PlayerState = { ...ctx.ownerState, banish_redirect_to_exile: true };
        return done(addLog({ ...ctx, ownerState: newOwnerEx }, '対戦相手のシグニのバニッシュ先をゲーム除外へ変更'));
      }
      // whenPowerZero（「パワーが０以下の対戦相手のシグニがバニッシュされる場合」）＝パワー0消滅経路だけに効く
      // 限定（続き218）。無条件フラグを立てると相手の全バニッシュがトラッシュ送りになる過剰発火。
      // 所有者問わずの `power0_banish_to_trash`（STUB BANISH_REDIRECT_POWER0_TRASH・WX04-038-E1）とは別フラグ
      // ＝こちらは「設定した側の対戦相手のシグニ」限定。
      if ((action as BanishRedirectAction).whenPowerZero === true) {
        const newOwnerP0: PlayerState = { ...ctx.ownerState, power0_banish_to_trash_opp_only: true };
        return done(addLog({ ...ctx, ownerState: newOwnerP0 },
          'このターン、対戦相手のパワー0以下のシグニのバニッシュ先→トラッシュ'));
      }
      // bySource（「このシグニとのバトルによって」等）付きは無条件フラグを立てない＝関与したシグニに限定する
      // （続き217。無条件にすると場に1体いるだけで相手の全バニッシュがトラッシュ送りになる過剰発火）。
      const brSrc = (action as BanishRedirectAction).bySource;
      if (brSrc !== undefined) {
        if (!ctx.sourceCardNum) return done(addLog(ctx, 'バニッシュ先変更（限定付き・発生源不明のため適用なし）'));
        // 🆕**「効果によって」と「バトルによって」は別の配列**（§5.3 `O-210`）＝
        //   🔴旧はどちらも `banish_redirect_by_source_nums`（**バトル経路だけが読む**）へ載せていたので、
        //   原文が「このシグニの**効果**によって」と書く札は**効果バニッシュで一度も置換されなかった**。
        const brOnce = (action as BanishRedirectAction).consumeOnce === true;
        const brEffectOnly = (action as BanishRedirectAction).byEffectOnly === true;
        const listKey = brEffectOnly ? 'banish_redirect_by_source_effect_nums' : 'banish_redirect_by_source_nums';
        const prevNums = ctx.ownerState[listKey] ?? [];
        const newOwnerBs: PlayerState = {
          ...ctx.ownerState,
          [listKey]: prevNums.includes(ctx.sourceCardNum) ? prevNums : [...prevNums, ctx.sourceCardNum],
          // 🆕「**次に**1回だけ」＝置換した時点で外す（消費地点は `banishDestination` の戻り値を読む呼び出し側）。
          ...(brOnce
            ? { banish_redirect_once_source_nums: [...new Set([...(ctx.ownerState.banish_redirect_once_source_nums ?? []), ctx.sourceCardNum])] }
            : {}),
        };
        const srcNameBs = cardOf(ctx.cardMap, ctx.sourceCardNum)?.CardName ?? ctx.sourceCardNum;
        return done(addLog({ ...ctx, ownerState: newOwnerBs },
          brEffectOnly
            ? `${srcNameBs}の効果によるバニッシュ先を${brOnce ? '次の1回だけ' : ''}トラッシュへ変更`
            : `${srcNameBs}とのバトルでのバニッシュ先をトラッシュへ変更`));
      }
      const newOwner: PlayerState = { ...ctx.ownerState, banish_redirect: true };
      return done(addLog({ ...ctx, ownerState: newOwner }, '対戦相手のシグニのバニッシュ先をトラッシュへ変更'));
    }
    case 'REARRANGE_SIGNI':                return execRearrangeSigni(action as import('../types/effects').RearrangeSigniAction, ctx);
    case 'SET_BASE_LEVEL': {
      // `until` あり＝一時変更。`until` 無しは CONTINUOUS＝`applyContinuousBaseLevelOverride`（cardMap 上書き）で反映する。
      // 🔴§5.3 `O-296`（2026-09-12）＝旧は **`END_OF_TURN` ∧ 効果元自身** しか扱えず、
      //   ①「次の対戦相手のターン終了時まで」（`WXDi-D09-H15-E1`）②「シグニ１体を対象とし…基本レベルを１にする」
      //   （`WX19-067-E1`／`WXK07-081-E1`／`WX11-051-E1`）③「次のターンの間、対戦相手の場にあるシグニの基本レベルは１」
      //   （`WX11-051-BURST`）の3形が**どれも何もしなかった**（②③は読み手の無い `BLOCK_ACTION{SET_LEVEL_1}` だった）。
      const sbl = action as import('../types/effects').SetBaseLevelAction;
      // 🆕§5.3 `O-312`＝`valueRef` 指定時は `value` の代わりに実行時の宣言値を読む（`applyTimedBaseLevel`）。
      if (!sbl.until || (sbl.valueRef === undefined && typeof sbl.value !== 'number')) return done(ctx);
      const tgtSBL = sbl.target;
      if (sbl.until === 'NEXT_TURN') {
        // ⚠場全体のみ（「場に出たあとでレベルが１になる」＝後から出たシグニにも効く＝場レベル grant）。
        // ⚠`valueRef`（実行時解決）はここでは使えない＝場レベル grant は静的な値を予約する。
        if (typeof sbl.value !== 'number') return done(addLog(ctx, '基本レベル変更（次のターンの間）：値が静的でないので何もしない'));
        if (!tgtSBL || tgtSBL.type !== 'SIGNI' || tgtSBL.count !== 'ALL' || tgtSBL.owner === 'any') {
          return done(addLog(ctx, '基本レベル変更（次のターンの間）：場全体の指定が無いので何もしない'));
        }
        const rSBL = reserveFieldGrant(tgtSBL, { kind: 'baseLevel', level: sbl.value, filter: tgtSBL.filter }, 'next', ctx);
        return done(addLog(rSBL.ctx, rSBL.reserved
          ? `次のターンの間、${tgtSBL.owner === 'opponent' ? '対戦相手' : 'あなた'}の場にあるシグニの基本レベルは${sbl.value}になる`
          : '基本レベル変更：対象の場が無い'));
      }
      if (!tgtSBL || tgtSBL.filter?.thisCardOnly) {
        if (!ctx.sourceCardNum) return done(ctx);
        return done(applyTimedBaseLevel(ctx.sourceCardNum, sbl, ctx));
      }
      const { cands: candsSBL, scope: scopeSBL } = fieldCandidatesByOwner(tgtSBL.owner, tgtSBL.filter, ctx);
      if (candsSBL.length === 0) return done(addLog(ctx, '基本レベル変更：対象シグニなし'));
      if (tgtSBL.count === 'ALL') {
        let curSBL = ctx;
        for (const cn of candsSBL) curSBL = applyTimedBaseLevel(cn, sbl, curSBL);
        return done(curSBL);
      }
      // ⚠`resolveNum` は `{$ref:…}` を 0 に潰す（C2 トリップワイヤ）＝枚数は `resolveCountRef` で解く。
      return selectOrInteract(candsSBL, resolveCountRef(tgtSBL.count, ctx), tgtSBL.upToCount ?? false, scopeSBL, sbl as EffectAction, undefined, ctx);
    }
    // 🔴2026-12-23＝**使った側に予約を積む**（実グロウは正規経路＝画面／CPU のどちらも `pending_effect_grow` を消費する）。
    //   旧＝何も積まず `cutinPass` が画面のグロウ選択を直接開いていた＝対人戦では**カットインを断った相手の画面**で開き
    //   （使った側には何も出ない）、CPU が使うと何も起きなかった。
    case 'GROW_FREE': {
      if (ctx.isOwnerTurn === false) return done(addLog(ctx, '自分のターンではないためグロウできない'));
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
        pending_effect_grow: { free: true, ...(action.levelFilter === 'same' ? { sameLevel: true } : {}) } } },
        'センタールリグをグロウコストを支払わずにグロウする'));
    }
    case 'POWER_MODIFY_PER_STACK':         return done(addLog(ctx, 'スタック参照パワー（effectEngine処理）'));
    // CONTINUOUS 専用（calcFieldPowers 内の extractPowerModifiesPerDeckCount で計算＝続き135で実装）。
    // ここへ来るのは AUTO/ACTIVATED 経路だけで、その用法の実カードは存在しない（PR-442 は CONTINUOUS）。
    case 'POWER_MODIFY_PER_DECK_COUNT':    return done(addLog(ctx, 'デッキ枚数比例パワー（effectEngine処理）'));
    case 'POWER_MODIFY_PER_ENERGY_COLOR':  return done(addLog(ctx, 'エナ色種類比例パワー（effectEngine処理）'));
    case 'POWER_MODIFY_PER_ENERGY':        return done(addLog(ctx, 'エナ枚数比例パワー（effectEngine処理）'));
    case 'ALT_COST_OPP_TURN':
      return done(addLog(ctx, '対戦相手ターン間コスト変動（展開フェイズで適用済み）'));
    case 'BLOCK_CARD_USE': {
      const bcu = action as import('../types/effects').BlockCardUseAction;
      const newOwner = { ...ctx.ownerState, blocked_card_names: [...(ctx.ownerState.blocked_card_names ?? []), bcu.cardName] };
      return done(addLog({ ...ctx, ownerState: newOwner }, `《${bcu.cardName}》を使用できない`));
    }
    case 'NAME_BAN': {
      // 直前に処理（除外等）したカードと同名のカードを、このゲームの間使用禁止にする（WX10-023/WXDi-P13-040）。
      // 禁止対象プレイヤー＝targetSelf ? 効果オーナー : 対戦相手。
      const nb = action as import('../types/effects').NameBanAction;
      const names = [...new Set((ctx.lastProcessedCards ?? [])
        .map(n => cardOf(ctx.cardMap, n)?.CardName)
        .filter((s): s is string => !!s))];
      if (names.length === 0) return done(addLog(ctx, '同名禁止: 対象カードなし'));
      const tgtOwner: Owner = nb.targetSelf ? 'self' : 'opponent';
      const s = ownerState(tgtOwner, ctx);
      // 期間は原文どおり（§6.4 O-11）＝`TURN` は turn-end で消える `blocked_card_names` へ載せる。
      // どちらの軸も読み手は `cardNameUseBlocked` の1関数に集約済み。
      const perTurn = nb.duration === 'TURN';
      const newS: PlayerState = perTurn
        ? { ...s, blocked_card_names: [...(s.blocked_card_names ?? []), ...names] }
        : { ...s, blocked_card_names_game: [...(s.blocked_card_names_game ?? []), ...names] };
      return done(addLog(setOwnerState(tgtOwner, newS, ctx),
        `${perTurn ? 'このターン' : 'このゲームの間'}、${nb.targetSelf ? 'あなた' : '対戦相手'}は${names.join('・')}を使用できない`));
    }
    case 'SIGNI_ATTACK_BAN': {
      // 「このターン、対戦相手は〈条件〉のシグニでアタックできない」（§6.4 O-3）。
      // ⚠**禁止を受ける側の state に積む**（判定は signiAttackGate が attacker 側だけを見る）。
      // ⚠宣言値・「それ」の解決は**ここで焼き込む**＝判定地点からは宣言者側の state も対象宣言も見えない。
      const sab = action as import('../types/effects').SigniAttackBanAction;
      const ban: import('../types').SigniAttackBan = {};
      if (sab.levelFromDeclaredNumber) {
        const declared = ctx.ownerState.declared_number;
        if (declared === undefined) return done(addLog(ctx, 'アタック制限: 数字が宣言されていない'));
        ban.level = declared;
      }
      // 「そのカードと同じレベルのシグニ」＝直前に処理したカード（＝公開した裏向きカード）のレベル。
      // ⚠取れないときは ban を張らない（全シグニ禁止へ広げない＝過少側に倒す）。
      if (sab.levelFromLastProcessed) {
        const refLv = (ctx.lastProcessedCards ?? [])
          .map(n => parseInt(cardOf(ctx.cardMap, n)?.Level ?? '', 10))
          .find(lv => Number.isFinite(lv));
        if (refLv === undefined) return done(addLog(ctx, 'アタック制限: 参照するカードのレベルが取れない'));
        ban.level = refLv;
      }
      if (sab.powerDiffersFromPrinted) ban.powerDiffersFromPrinted = true;
      // 対象がルリグだった分は**別の ban**として積む（判定軸が違う＝§6.4 O-28）。
      // 「対戦相手のルリグかシグニ1体」（`CENTER_LRIG_OR_SIGNI`）は選ばれた側で決まるので、
      // 静的な type ではなく**実際に確定した対象の Type**で仕分ける。
      let lrigBan: import('../types').SigniAttackBan | undefined;
      if (sab.targetsStored || sab.fixedCardNums?.length) {
        // 🆕**§5.3 `O-222`（2026-09-02）＝`fixedCardNums` を先に読む**。
        //   `freezeStoredTargets` が焼き込んだ結果で、任意コストの支払いプロンプトを跨いでも生き残る
        //   （`storedTargetCards` は resume を跨がない＝焼き込み前の木でだけ有効）。
        const stored = sab.fixedCardNums?.length ? sab.fixedCardNums : (ctx.storedTargetCards ?? []);
        if (stored.length === 0) return done(addLog(ctx, 'アタック制限: 対象が確定していない'));
        const isLrigNum = (n: string) => (cardOf(ctx.cardMap, n)?.Type ?? '').includes('ルリグ');
        const lrigNums = stored.filter(isLrigNum);
        const signiNums = stored.filter(n => !isLrigNum(n));
        if (lrigNums.length > 0) lrigBan = { ...ban, appliesTo: 'LRIG', cardNums: lrigNums };
        if (signiNums.length > 0) ban.cardNums = signiNums;
        else if (lrigNums.length > 0) ban.cardNums = [];   // シグニ側は空＝下で積まない
        else return done(addLog(ctx, 'アタック制限: 対象が確定していない'));
      }
      // 🆕2026-12-04＝**「対戦相手のすべてのシグニは『【常】：…アタックできない。』を得る」**（`grantToFieldSigni`）＝
      //   **使った時点で場にいるシグニだけ**が得る（公式FAQ `WX22-Re20`＝後から出たシグニは払わずにアタックできる・
      //   効果を受けないシグニ《先駆の大天使　アークゲイン》は得ない）。🔴旧＝相手プレイヤーに張っていた＝後から出たシグニも、耐性のあるシグニも縛った。
      if (sab.grantToFieldSigni) {
        const banOwnerSt = sab.owner === 'self' ? ctx.ownerState : ctx.otherState;
        const immune = new Set<string>(sab.owner === 'self' ? [] : [
          ...(ctx.otherEffectImmuneNums ?? []), ...(ctx.otherAbilityGainProtectedNums ?? [])]);
        const nums = fieldSigniStacks(banOwnerSt).map(st => st?.at(-1)).filter((n): n is string => !!n && !immune.has(n));
        if (nums.length === 0) return done(addLog(ctx, 'アタック制限: 得るシグニがいない'));
        ban.cardNums = nums;
      }
      // 「選んだシグニ**以外**のシグニでアタックできない」（`WXDi-P08-030-E1`・§6.4 O-3）。
      // ⚠**0体選択でも ban を張る**＝「1体も選ばなかった＝どのシグニでもアタックできない」が原文の意味。
      //   `targetsStored`（選んだものを禁止）とは逆向きなので、空集合の扱いも逆になる。
      if (sab.exceptTargetsStored) ban.exceptCardNums = [...(ctx.storedTargetCards ?? [])];
      // ゾーン限定（「中央のシグニゾーンにあるシグニでアタックできない」＝§6.4 O-33）。
      // ⚠**ルリグ側 ban には載せない**＝ルリグにシグニゾーンは無く、載せると判定地点でゾーンが取れず
      //   「掛からない」に倒れる（`zones` 付き ban は `appliesTo:'LRIG'` と両立しない）。
      if (sab.zones?.length) ban.zones = [...sab.zones];
      // 動的ゾーン（「【ゲート】があるシグニゾーン」＝§6.4 O-33 据置分・続き508）。
      // ⚠**静的な `zones` へ解決して焼き込まない**＝ban を張ったあとに【ゲート】が増減する。
      if (sab.zoneSource) ban.zoneSource = sab.zoneSource;
      for (const b of [ban, lrigBan]) {
        if (!b) continue;
        if (sab.unlessPayColorless) b.unlessPayColorless = sab.unlessPayColorless;
        if (sab.unlessPayHandDiscard) b.unlessPayHandDiscard = sab.unlessPayHandDiscard;
        // 🆕**§5.3 `O-222`（2026-09-02）＝場のシグニN体トラッシュの解除コスト**（`WX24-P3-049-E1`）。
        if (sab.unlessPayFieldTrash) b.unlessPayFieldTrash = sab.unlessPayFieldTrash;
        // 「次の対戦相手のターン（終了時まで）」＝ターン数カウントダウン（§6.4 O-4）。
        if (sab.turns && sab.turns > 1) b.turnsRemaining = sab.turns;
        b.label = b.unlessPayColorless ? `《無》×${b.unlessPayColorless}`
          : b.unlessPayHandDiscard ? `手札${b.unlessPayHandDiscard}枚`
          : b.unlessPayFieldTrash ? `シグニ${b.unlessPayFieldTrash}体トラッシュ`
          : 'アタック不可';
      }
      const zoneLabelJa = (zi: number) => (zi === 0 ? '左' : zi === 1 ? '中央' : '右');
      const scopeLabel = [
        ban.zoneSource === 'gate' ? '【ゲート】があるシグニゾーンにある'
          : ban.zones?.length ? `${ban.zones.map(zoneLabelJa).join('か')}のシグニゾーンにある` : '',
        ban.level !== undefined ? `レベル${ban.level}の` : '',
        ban.powerDiffersFromPrinted ? '表記と異なるパワーの' : '',
        sab.targetsStored
          ? [...(ban.cardNums ?? []), ...(lrigBan?.cardNums ?? [])]
              .map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・') + 'は'
          : sab.exceptTargetsStored
            ? (ban.exceptCardNums?.length
                ? ban.exceptCardNums.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・') + '以外のシグニでは'
                : 'シグニでは')
            : 'シグニでは',
      ].join('');
      const banOwner: Owner = sab.owner === 'opponent' ? 'opponent' : 'self';
      const banState = ownerState(banOwner, ctx);
      const addedBans = [ban, lrigBan]
        .filter((b): b is import('../types').SigniAttackBan => !!b && (b.cardNums?.length !== 0));
      // 🆕2026-12-22（§5.3 `O-605`）＝「〜を**得る**」＝制限ではなく能力（付与の表へ）。
      const gainedOf = (b: import('../types').SigniAttackBan, id: string, drop: ('cardNums' | 'appliesTo')[]) => {
        const gainedBan = { ...b }; delete gainedBan.turnsRemaining; for (const k of drop) delete gainedBan[k];
        return gainedStub(`${ctx.sourceEffectId ?? ''}-GAINED`, { type: 'STUB', id, gainedBan }, sab.turns);
      };
      if (sab.gained === 'lrig') {
        const src = ctx.sourceCardNum;
        if (!src || !lrigZoneTops(ctx.ownerState.field).includes(src)) return done(addLog(ctx, 'アタック制限: 能力を得るルリグが場にいない'));
        const got = addedBans.reduce((st, b) => withGrantedEffect(st, [src], gainedOf(b, 'GAINED_OPP_ATTACK_BAN', [])), ctx.ownerState);
        return done(addLog({ ...ctx, ownerState: got }, `${ctx.cardMap.get(src)?.CardName ?? src}は「対戦相手は${
          scopeLabel}${addedBans.map(b => (b.label === 'アタック不可' ? '' : `${b.label}を支払わないかぎり`)).join('')}アタックできない」を得る`));
      }
      const asCards = sab.gained === 'card' || !!sab.grantToFieldSigni;
      const newBanState: PlayerState = asCards
        ? addedBans.reduce((st, b) => withGrantedEffect(st, b.cardNums ?? [], gainedOf(b, 'GAINED_ATTACK_BAN', ['cardNums', 'appliesTo'])), banState)
        : { ...banState, signi_attack_bans_this_turn: [...(banState.signi_attack_bans_this_turn ?? []), ...addedBans] };
      const costLabel = ban.unlessPayColorless ? `《無》×${ban.unlessPayColorless}を支払わないかぎりアタックできない`
        : ban.unlessPayHandDiscard ? `手札を${ban.unlessPayHandDiscard}枚捨てないかぎりアタックできない（アタックするごとに捨てる）`
        : ban.unlessPayFieldTrash ? `シグニを${ban.unlessPayFieldTrash}体場からトラッシュに置かないかぎりアタックできない（アタックするごとに置く）`
        : 'アタックできない';
      return done(addLog(setOwnerState(banOwner, newBanState, ctx),
        `このターン、${banOwner === 'self' ? 'あなた' : '対戦相手'}は${scopeLabel}${costLabel}`));
    }
    case 'SIGNI_DEPLOY_BAN': {
      // 「このターンと次のターンの間、対戦相手は〈条件〉のシグニを新たに場に出せない」（§6.4 O-3）。
      // ⚠**禁止を受ける側（場に出す側）の state に積む**＝判定は `deployLimitBlockReason` の1本。
      // ⚠「それと同じ名前」はここでカード名を焼き込む（判定地点には対象宣言が残っていない）。
      const sdb = action as import('../types/effects').SigniDeployBanAction;
      const ban: import('../types').SigniDeployBan = { turnsRemaining: Math.max(1, sdb.turns) };
      if (sdb.namesFromTargets) {
        const refs = (ctx.storedTargetCards ?? []).length > 0
          ? (ctx.storedTargetCards ?? [])
          : (ctx.lastProcessedCards ?? []);
        const names = [...new Set(refs
          .map(n => cardOf(ctx.cardMap, n)?.CardName)
          .filter((s): s is string => !!s))];
        if (names.length === 0) return done(addLog(ctx, '配置制限: 対象が確定していない'));
        ban.cardNames = names;
        ban.label = names.join('・');
      }
      if (sdb.bySource) ban.bySource = sdb.bySource;
      // 🆕§5.3 `O-314`＝「次のターンから効く」予約（`WXK05-001-E2` の追加ターン限定）。
      if (sdb.fromNextTurn) ban.fromNextTurn = true;
      const sdbOwner: Owner = sdb.owner === 'opponent' ? 'opponent' : 'self';
      const sdbState = ownerState(sdbOwner, ctx);
      const newSdbState: PlayerState = {
        ...sdbState,
        signi_deploy_bans: [...(sdbState.signi_deploy_bans ?? []), ban],
      };
      const scopeSdb = ban.cardNames ? `《${ban.cardNames.join('》《')}》と同じ名前の`
        : ban.bySource === 'normal_summon' ? '手札から'
        : ban.bySource ? 'シグニとスペルの効果では' : '';
      const periodSdb = ban.fromNextTurn ? '次のターンの間'
        : sdb.turns >= 2 ? 'このターンと次のターンの間' : 'このターン';
      return done(addLog(setOwnerState(sdbOwner, newSdbState, ctx),
        `${periodSdb}、${sdbOwner === 'self' ? 'あなた' : '対戦相手'}は${scopeSdb}シグニを新たに場に出せない`));
    }
    case 'ADD_EXTRA_ATTACK_PHASE': {
      // 「（このターンの最初の／次の）アタックフェイズの後に、追加のアタックフェイズを加える」（§6.4 O-3）。
      // ⚠キューに積むだけ＝`onStart` は**追加したフェイズの開始時**に走る（ここでは実行しない）。
      const eap = action as import('../types/effects').AddExtraAttackPhaseAction;
      const nEap = Math.max(1, eap.count ?? 1);
      const queuedEap = Array.from({ length: nEap }, () => ({
        ...reservationSource(ctx),
        ...(eap.onStart ? { onStart: eap.onStart } : {}),
      }));
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          extra_attack_phases_this_turn: [...(ctx.ownerState.extra_attack_phases_this_turn ?? []), ...queuedEap],
        },
      }, `このアタックフェイズの後に追加のアタックフェイズを${nEap}回加える`));
    }
    case 'DELAY_TO_NEXT_OPP_ATTACK_PHASE': {
      // 「次の対戦相手のアタックフェイズ開始時、〈本文〉」（§6.4 O-3）＝予約するだけ。
      // ⚠本文はここで実行しない（従来は後続文が即時実行されていた＝過剰実行）。
      const dna = action as import('../types/effects').DelayToNextOppAttackPhaseAction;
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          pending_next_opp_attack_phase_effects: [
            ...(ctx.ownerState.pending_next_opp_attack_phase_effects ?? []),
            { ...reservationSource(ctx), action: dna.action },
          ],
        },
      }, '次の対戦相手のアタックフェイズ開始時の効果を予約'));
    }
    case 'DELAY_TO_NEXT_OPP_TURN_END': {
      // 「次の対戦相手のターン終了時、〈本文〉」（§6.4 O-3）＝予約するだけ。
      // ⚠本文はここで実行しない（続き493 で明示 defer に落として止めた即時実行が、機構が入って予約になった）。
      const dnt = action as import('../types/effects').DelayToNextOppTurnEndAction;
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          pending_next_opp_turn_end_effects: [
            ...(ctx.ownerState.pending_next_opp_turn_end_effects ?? []),
            { ...reservationSource(ctx), action: dnt.action },
          ],
        },
      }, '次の対戦相手のターン終了時の効果を予約'));
    }
    case 'DELAY_TO_NEXT_OWN_TURN_END': {
      // 「次の**あなたの**ターン終了時、〈本文〉」（§6.4 O-4）＝予約するだけ。
      // ⚠**予約スロットへ積む**（active スロットへ直接積むと `ON_TURN_END` が
      //   予約したそのターンの終了時に拾ってしまい「次の」が消える）。
      const dnown = action as import('../types/effects').DelayToNextOwnTurnEndAction;
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          pending_next_own_turn_end_effects: [
            ...(ctx.ownerState.pending_next_own_turn_end_effects ?? []),
            { ...reservationSource(ctx), action: dnown.action },
          ],
        },
      }, '次のあなたのターン終了時の効果を予約'));
    }
    case 'DELAY_TO_THIS_TURN_END': {
      // 「**この**ターン終了時、〈本文〉」（§5.3 `O-351`・2026-09-13）＝予約するだけ。
      // ⚠**active スロットへ積む**＝上の `DELAY_TO_NEXT_OWN_TURN_END` と積み先が逆
      //   （あちらは next スロット＝次の自分のターン開始時に昇格してから発火する）。
      const dtte = action as import('../types/effects').DelayToThisTurnEndAction;
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          pending_own_turn_end_effects: [
            ...(ctx.ownerState.pending_own_turn_end_effects ?? []),
            { ...reservationSource(ctx), action: dtte.action },
          ],
        },
      }, 'このターン終了時の効果を予約'));
    }
    case 'PLACE_FACEDOWN_LRIG_ZONE': {
      // 「デッキの一番上／手札のカードN枚まで を裏向きでルリグゾーンに置く」（§6.4 O-3）。
      const pfl = action as import('../types/effects').PlaceFacedownLrigZoneAction;
      if (pfl.source === 'deck_top') {
        const n = Math.max(1, pfl.count);
        const took = ctx.ownerState.deck.slice(0, n);
        if (took.length === 0) return done(addLog(ctx, 'デッキが空で裏向きに置けない'));
        return done(addLog({
          ...ctx,
          ownerState: {
            ...ctx.ownerState,
            deck: ctx.ownerState.deck.slice(took.length),
            facedown_lrig_zone_cards: [...(ctx.ownerState.facedown_lrig_zone_cards ?? []), ...took],
          },
          lastProcessedCards: took,
        }, `デッキの一番上${took.length}枚を裏向きでルリグゾーンへ`));
      }
      // 「対戦相手は手札を**すべて**〜置く」＝選択の余地が無いので一括で動かす（`SPDi43-02-E2`）。
      // ⚠置く側は効果のオーナーとは限らない＝`owner` を見る（旧実装は自分の手札を1枚捨てていた）。
      const pflOwner: Owner = pfl.owner ?? 'self';
      const pflState = ownerState(pflOwner, ctx);
      if (pfl.all || pflOwner === 'opponent') {
        // 🆕`O-555`(r)＝「対戦相手の手札を２枚**見ないで選び**」（`WX26-P2-061-E1`）＝無作為。
        //   旧＝配列の先頭2枚（＝手札に入った順の古い2枚）を固定で取っていた＝相手から見れば選ばれる札が読める。
        const movedPFL = pfl.all ? [...pflState.hand] : shuffle([...pflState.hand]).slice(0, Math.max(1, pfl.count));
        if (movedPFL.length === 0) return done(addLog(ctx, '手札が無く裏向きに置けない'));
        return done({
          ...addLog(setOwnerState(pflOwner, {
            ...pflState,
            hand: pflState.hand.filter(cn => !movedPFL.includes(cn)),
            facedown_lrig_zone_cards: [...(pflState.facedown_lrig_zone_cards ?? []), ...movedPFL],
          }, ctx), `${pflOwner === 'self' ? 'あなた' : '対戦相手'}の手札${movedPFL.length}枚を裏向きでルリグゾーンへ`),
          lastProcessedCards: movedPFL,
        });
      }
      // 手札からは選択させる（「N枚まで」＝0枚可）。選択後は下の applyDirectAction 側で確定する。
      if (ctx.ownerState.hand.length === 0) return done(addLog(ctx, '手札が無く裏向きに置けない'));
      return selectOrInteract(
        ctx.ownerState.hand, Math.max(1, pfl.count), pfl.upToCount ?? false, 'self_hand', action, undefined, ctx);
    }
    case 'REVEAL_BOTH_DECK_TOPS': {
      // 「あなたと対戦相手は自分のデッキの一番上を公開し、そのカードをデッキの一番下に置く。
      //   どちらも【ライフバースト】を持っている／どちらも持っていない場合、〈帰結〉」（§6.4 O-4）。
      // 🔑公開・比較・帰結は1つの判定なので畳んである（分けると帰結だけが無条件に走る）。
      const rbd = action as import('../types/effects').RevealBothDeckTopsAction;
      const myTopRB = ctx.ownerState.deck[0];
      const opTopRB = ctx.otherState.deck[0];
      if (!myTopRB || !opTopRB) return done(addLog(ctx, '両者公開：どちらかのデッキが空'));
      const askRB = maybeAskRevealPlusOne(ctx, 'self', (action as { _revealPlus?: boolean })._revealPlus,
        plus => ({ ...action, _revealPlus: plus } as unknown as EffectAction));
      if (askRB) return askRB;
      const mineRB = ctx.ownerState.deck.slice(0, (action as { _revealPlus?: boolean })._revealPlus ? 2 : 1);
      const hasBurstRB = (n: string) => {
        const c = cardOf(ctx.cardMap, n);
        return !!c?.BurstText && c.BurstText !== '-';
      };
      const nameRB = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;
      const rotated: ExecCtx = {
        ...ctx,
        ownerState: { ...ctx.ownerState, deck: [...ctx.ownerState.deck.slice(mineRB.length), ...mineRB] },
        otherState: { ...ctx.otherState, deck: [...ctx.otherState.deck.slice(1), opTopRB] },
      };
      const matchRB = mineRB.every(n => hasBurstRB(n) === hasBurstRB(opTopRB));
      const loggedRB = addLog(rotated,
        `両者がデッキの一番上を公開（あなた: ${mineRB.map(n => `${nameRB(n)}${hasBurstRB(n) ? '/LBあり' : '/LBなし'}`).join('、')}・`
        + `対戦相手: ${nameRB(opTopRB)}${hasBurstRB(opTopRB) ? '/LBあり' : '/LBなし'}）→ ${matchRB ? '一致' : '不一致'}`);
      return matchRB ? executeAction(rbd.matchAction, loggedRB) : done(loggedRB);
    }
    case 'DECLARE_DECK_TOP_ICON': {
      // 「対戦相手はあなたのデッキの一番上のカードが《X アイコン》を持つか持たないかを宣言する。
      //   公開する。宣言が外れた場合、〈帰結〉」（§6.4 O-4）。
      // ⚠宣言するのは**相手**＝コスト無しの相手応答 CHOOSE（`costlessOpponentChoice` が無いと
      //   支払いフローへ流れて「エナ不足」で無言に潰れる）。
      const ddt = action as import('../types/effects').DeclareDeckTopIconAction;
      const deckStateDDT = ownerState(ddt.deckOwner, ctx);
      if (deckStateDDT.deck.length === 0) return done(addLog(ctx, 'デッキが空で宣言できない'));
      const mkOptDDT = (declaredHas: boolean) => ({
        id: `ddt_${declaredHas ? 'has' : 'not'}`,
        label: `《${ddt.icon}アイコン》を${declaredHas ? '持つ' : '持たない'}と宣言`,
        action: { type: 'STUB', id: 'INTERNAL_DECLARE_DECK_TOP_ICON',
          value: declaredHas ? 1 : 0, deckTopIcon: { icon: ddt.icon, deckOwner: ddt.deckOwner, onWrongAction: ddt.onWrongAction },
        } as unknown as EffectAction,
        available: true,
      });
      return needsInteraction(addLog(ctx, `対戦相手がデッキの一番上の《${ddt.icon}アイコン》の有無を宣言`), {
        type: 'CHOOSE', options: [mkOptDDT(true), mkOptDDT(false)], count: 1,
        opponentResponds: true, costlessOpponentChoice: true,
      });
    }
    case 'DECLARE_CARD_NAME_LOCK': {
      // 「カード名1つを宣言する。〈期間〉、その名前（以外）の〈種別〉を使用できない」（§6.4 O-3）。
      const dcl = action as import('../types/effects').DeclareCardNameLockAction;
      const declarerSt = ownerState(dcl.declarer, ctx);
      const targetSt = ownerState(dcl.lockedPlayer, ctx);
      // ⚠候補は**宣言者が実際に知りうる領域**からしか作らない（隠された手札／デッキは覗かない）。
      //   blacklist＝封じる相手の公開領域／whitelist＝宣言者自身のルリグデッキ。
      const poolDCL = dcl.mode === 'whitelist'
        ? declarerSt.lrig_deck
        : [...targetSt.trash, ...targetSt.energy, ...targetSt.lrig_deck];
      const namesDCL = declareNamePoolOf(ctx.cardMap, poolDCL, c => (c?.Type ?? '').startsWith(dcl.cardType));
      if (namesDCL.length === 0) {
        return done(addLog(ctx, `宣言できる${dcl.cardType}のカード名が無い`));
      }
      const applyDCL: EffectAction = { type: 'STUB', id: 'INTERNAL_APPLY_CARD_NAME_LOCK',
        cardNameLock: { lockedPlayer: dcl.lockedPlayer, mode: dcl.mode, until: dcl.until } } as unknown as EffectAction;
      // 🆕2026-12-15＝旧は**先頭8つ**で打ち切っていた（9種目以降の名前が宣言できない）＝全部出す。
      const optsDCL = namesDCL.map(({ name, cardNum }) => ({
        id: `dcl_${name}`,
        label: name,
        cardNum,
        action: { ...(applyDCL as StubAction), value: name } as unknown as EffectAction,
        available: true,
      }));
      // ⚠相手が宣言する形は**コストの無い相手応答**＝`costlessOpponentChoice` を立てないと
      //   支払いフロー（`resumeOpponentPayOptional`）へ流れて「エナ不足」で無言に潰れる。
      const oppDeclares = dcl.declarer === 'opponent';
      return needsInteraction(
        addLog(ctx, `${oppDeclares ? '対戦相手が' : ''}${dcl.cardType}のカード名を宣言`),
        { type: 'CHOOSE', options: optsDCL, count: 1, nameDeclare: true,
          ...(oppDeclares ? { opponentResponds: true, costlessOpponentChoice: true } : {}) });
    }
    case 'GAIN_LRIG_TYPE': {
      // 「〈期間〉、あなたのセンタールリグは対戦相手のセンタールリグのルリグタイプを追加で得る」（§6.4 O-3）。
      // ⚠**タイプ名はここで焼き込む**（判定地点＝グロウ候補／使用制限からは相手の state が見えない）。
      const glt = action as import('../types/effects').GainLrigTypeAction;
      const gltOwner: Owner = glt.owner === 'opponent' ? 'opponent' : 'self';
      const srcLrigGLT = (gltOwner === 'self' ? ctx.otherState : ctx.ownerState).field.lrig.at(-1);
      const gainedGLT = srcLrigGLT ? (cardOf(ctx.cardMap, srcLrigGLT)?.CardClass ?? '') : '';
      const typesGLT = gainedGLT.split(/[/／]/).map(s => s.trim()).filter(Boolean);
      if (typesGLT.length === 0) return done(addLog(ctx, 'ルリグタイプ追加：対戦相手のセンタールリグが無い'));
      const stGLT = ownerState(gltOwner, ctx);
      // 「このゲームの間」＝恒久側へ積む（`ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE` と同じ器）。
      // ⚠🔴`WDK17-001-E2` は【起】なのに CONTINUOUS 専用の `STUB{INHERIT_OPP_LRIG_TYPE}` へ落ちており、
      //   `collectLrigNameAliases` が CONTINUOUS しか走査しないため**恒久 no-op** だった（続き498）。
      if (glt.turns === 'GAME') {
        const permGLT = stGLT.lrig_gained_types ?? [];
        const addPerm = typesGLT.filter(t => !permGLT.includes(t));
        if (addPerm.length === 0) return done(addLog(ctx, `ルリグタイプ追加：既に＜${typesGLT.join('/')}＞を得ている`));
        return done(addLog(setOwnerState(gltOwner, {
          ...stGLT, lrig_gained_types: [...permGLT, ...addPerm],
        }, ctx), `このゲームの間、センタールリグが＜${addPerm.join('/')}＞を追加で得た`));
      }
      const prevGLT = stGLT.lrig_gained_types_timed ?? [];
      const addGLT = typesGLT
        .filter(t => !prevGLT.some(p => p.lrigType === t))
        .map(t => ({ lrigType: t, turnsRemaining: Math.max(1, typeof glt.turns === 'number' ? glt.turns : 1) }));
      if (addGLT.length === 0) return done(addLog(ctx, `ルリグタイプ追加：既に＜${typesGLT.join('/')}＞を得ている`));
      return done(addLog(setOwnerState(gltOwner, {
        ...stGLT, lrig_gained_types_timed: [...prevGLT, ...addGLT],
      }, ctx), `センタールリグが＜${addGLT.map(a => a.lrigType).join('/')}＞を追加で得た`));
    }
    case 'FIELD_SIGNI_TO_CHECK_ZONE': {
      // 「あなたのすべての〈条件〉のシグニをチェックゾーンに置く。その後、それらを場に出す」（§6.4 O-3）。
      // 🔑チェックゾーンは**経由地**なので往復を1アクションに畳む（型コメント参照）。意味は
      //   「場を離れて出直す」＝アップした新しいシグニとして場に出る＝アタック済みの記録も落ちる。
      // ⚠`lastProcessedCards` に載せる＝呼び出し側（BattleScreen）がここから【出】を発火する
      //   （`ADD_TO_FIELD` と同じ受け渡し）。
      // 🆕§5.3 `O-310`（2026-09-12・`WXK07-018-E1`）＝**数を指定した形**（「あなたのシグニ１体と対戦相手のシグニ１体を対象とし、
      //   それらをそれぞれのチェックゾーンに置き、それらをダウン状態で場に出す」）は**選ばせ**、`asDown` ならダウン状態で出す。
      //   🔴旧 live＝`ADD_TO_FIELD{owner:'self'}`（source 無し）＝**自分のデッキの一番上を場に出す**過剰実行だった。
      //   ⚠候補は `fieldCandidatesByOwner`（シャドウ・効果耐性・`excludeSelf` の合流点）。選択後は `applyDirectAction` が
      //     `fixedCardNums:[選んだ1体]` でここへ再入して即適用する。
      const fsc = action as import('../types/effects').FieldSigniToCheckZoneAction;
      const fscOwner: Owner = (fsc.target?.owner === 'opponent') ? 'opponent' : 'self';
      const fscState = ownerState(fscOwner, ctx);
      const pickFSC = typeof fsc.target?.count === 'number' && !fsc.fixedCardNums
        ? new Set(fieldCandidatesByOwner(fscOwner, fsc.target.filter, ctx).cands) : null;
      const zonesFSC = [0, 1, 2].filter(zi => {
        const top = fscState.field.signi[zi]?.at(-1);
        if (!top || isEffectImmuneTarget(fsc, top, ctx)) return false;
        if (fsc.fixedCardNums) return fsc.fixedCardNums.includes(top);
        if (pickFSC) return pickFSC.has(top);
        return !fsc.target?.filter || matchesFilter(cardOf(ctx.cardMap, top), fsc.target.filter);
      });
      if (zonesFSC.length === 0) return done(addLog(ctx, 'チェックゾーンに置くシグニなし'));
      if (pickFSC && typeof fsc.target?.count === 'number') {
        const candsFSC = zonesFSC.map(zi => fscState.field.signi[zi]!.at(-1)!);
        return selectOrInteract(candsFSC, Math.min(fsc.target.count, candsFSC.length), fsc.target.upToCount ?? false,
          fscOwner === 'self' ? 'self_field' : 'opp_field', fsc as EffectAction, undefined, ctx);
      }
      // 🆕🔴**§5.3 `O-330`（2026-09-12）＝ここは「離場＋再配置」でなければならない。**
      //   旧実装は**ダウン／凍結／アタック済みの記録しか落としておらず**、
      //   ①付属札（チャーム・アクセ・下のカード・ソウル・裏向き付け）が**そのまま残り**
      //   ②パワー修整・付与キーワード・能力喪失も**instanceId で引くので復活し**
      //   ③【出】が**一度も発火しなかった**（`detectPlacedSigni` は盤面差分＝同じ id が同じゾーンに戻る）。
      //   ⇒ ①は `removeFromField`（全離脱経路の funnel）／②は `clearOnFieldAcquiredState`／
      //     ③は `signi_replayed_this_turn` への追記で閉じる。
      // ⚠**チェックゾーンの滞在は畳んだまま**（即座に戻るので `check_rest` へは積まない）＝
      //   「チェックゾーンに置かれたとき」を見る効果は live に無い。出たら別途足す。
      const topsFSC = zonesFSC.map(zi => fscState.field.signi[zi]!.at(-1)!);
      let newFSC: PlayerState = fscState;
      for (const zi of zonesFSC) {
        const topFSC = fscState.field.signi[zi]!.at(-1)!;
        // ① 離場（付属札・下のカード・ソウル・裏向き付けの行き先はこの funnel が持つ）。
        newFSC = removeFromField(topFSC, newFSC);
        // ② 場に居たあいだに得た per-card の状態を落とす。
        newFSC = clearOnFieldAcquiredState(newFSC, topFSC);
        // 再配置＝**同じゾーンへ**（原文は置き直す場所を選ばせない）。`asDown` ならダウン状態で出す。
        const signiFSC = [...newFSC.field.signi];
        signiFSC[zi] = [topFSC];
        const downFSC = [...(newFSC.field.signi_down ?? [false, false, false])];
        const frozenFSC = [...(newFSC.field.signi_frozen ?? [false, false, false])];
        downFSC[zi] = !!fsc.asDown;
        frozenFSC[zi] = false;
        newFSC = {
          ...newFSC,
          field: { ...newFSC.field, signi: signiFSC, signi_down: downFSC, signi_frozen: frozenFSC },
          // ③ 【出】の収集は `detectPlacedSigni` が**この追記ログの差分**で読む。
          signi_replayed_this_turn: [...(newFSC.signi_replayed_this_turn ?? []), topFSC],
        };
      }
      const namesFSC = topsFSC.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・');
      return done({
        ...addLog(setOwnerState(fscOwner, newFSC, ctx),
          `${namesFSC}をチェックゾーンに置き、場に出し直す`),
        lastProcessedCards: [...(ctx.lastProcessedCards ?? []), ...topsFSC],
      });
    }
    case 'DECLARE_ICON_REVEAL_CHECK': {
      // 「あなたの手札を１枚選ぶ。対戦相手は〜から１つを宣言する。そのカードを公開し、…」（§5.3 `O-163`）。
      // ⚠段を跨ぐ状態は `stub.declareIconReveal` へ焼き込む（型コメント参照）＝ここは手札選択だけ。
      const dirc = action as import('../types/effects').DeclareIconRevealCheckAction;
      if (ctx.ownerState.hand.length === 0) return done(addLog(ctx, '公開できる手札が無い'));
      return needsInteraction(addLog(ctx, '公開する手札を1枚選ぶ'), {
        type: 'SELECT_TARGET', candidates: [...ctx.ownerState.hand], count: 1, optional: false,
        targetScope: 'self_hand',
        thenAction: { type: 'STUB', id: 'INTERNAL_DIRC_DECLARE_ICON',
          declareIconReveal: { declare: dirc.declare, outcomes: dirc.outcomes } } as import('../types/effects').StubAction as EffectAction,
      });
    }
    case 'HAND_TO_CHECK_ZONE': {
      // 「〈owner〉は手札を N枚チェックゾーンに置く」（§5.3 `O-71`・`WXK10-045-E2`）。
      // 🔴置き先は `field.check_rest`＝`check` は【ライフバースト】確認中の1枚のスロットで、
      //   そこへ置くと確認モーダルが開いて盤面が固まる（§5.3 `O-143` で踏んだ罠）。
      // ⚠**戻す側はここに畳まない**＝原文が別の文で「このターン終了時」に遅延させているので、
      //   直後の `STUB{STORE_LAST_PROCESSED_TARGETS}` ＋
      //   `INSTALL_DELAYED_TRIGGER{ON_TURN_END, TRANSFER_TO_HAND{CHECK_CARD, targetsStored}}` と組で使う。
      //   ⇒ ここは `lastProcessedCards` に置いたカードを載せる責務まで持つ。
      const htc = action as import('../types/effects').HandToCheckZoneAction;
      const htcOwner: Owner = htc.owner === 'opponent' ? 'opponent' : 'self';
      const htcState = ownerState(htcOwner, ctx);
      if (htcState.hand.length === 0) return done({ ...addLog(ctx, 'チェックゾーンに置く手札がない'), lastProcessedCards: [] });
      // ⚠**どれを置くかは手札の持ち主が選ぶ**（原文の主語＝「対戦相手は」）。
      //   相手の手札は非公開なので `opp_hand` スコープ＋相手応答で出す（`execTrash` の HAND_CARD と同じ規約）。
      // ⚠適用は `applyDirectAction` の同名 case（1枚ずつ）＝`resumeSelectTarget` の汎用ループに乗る。
      const htcCount = Math.min(htc.count, htcState.hand.length);
      const htcScope: TargetScope = htcOwner === 'self' ? 'self_hand' : 'opp_hand';
      return selectOrInteract(htcState.hand, htcCount, false, htcScope, action, undefined, ctx, htcOwner === 'opponent');
    }
    case 'RETURN_FACEDOWN_LRIG_ZONE_TO_HAND': {
      // 「そのカードを手札に加える」＝裏向きでルリグゾーンに置いたカードを手札へ（§6.4 O-3）。
      // ⚠遅延（`DELAY_TO_NEXT_OPP_TURN_END` / `INSTALL_DELAYED_TRIGGER`）を跨いで発火するので、
      //   参照先は `lastProcessedCards` ではなく **state に残っている `facedown_lrig_zone_cards`** を読む。
      const rfl = action as import('../types/effects').ReturnFacedownLrigZoneToHandAction;
      const rflOwner: Owner = rfl.owner ?? 'self';
      const rflState = ownerState(rflOwner, ctx);
      const backRFL = rflState.facedown_lrig_zone_cards ?? [];
      if (backRFL.length === 0) return done(addLog(ctx, 'ルリグゾーンに裏向きのカードが無い'));
      return done({
        ...addLog(setOwnerState(rflOwner, {
          ...rflState,
          facedown_lrig_zone_cards: undefined,
          hand: [...rflState.hand, ...backRFL],
        }, ctx), `裏向きのカード${backRFL.length}枚を${rflOwner === 'self' ? 'あなた' : '対戦相手'}の手札へ`),
        lastProcessedCards: backRFL,
      });
    }
    case 'REVEAL_FACEDOWN_LRIG_ZONE': {
      // 「そのカードを表向きにしてトラッシュに置き、」＝裏向きカードを公開してトラッシュへ。
      // ⚠**`lastProcessedCards` に載せる**＝後続の「そのカードと同じレベルの〜」が
      //   既存の `levelEqLastProcessed` / `levelFromLastProcessed` でそのまま解ける。
      const facedown = ctx.ownerState.facedown_lrig_zone_cards ?? [];
      if (facedown.length === 0) return done(addLog(ctx, '裏向きのカードが無い'));
      return done({
        ...addLog({
          ...ctx,
          ownerState: {
            ...ctx.ownerState,
            facedown_lrig_zone_cards: undefined,
            trash: [...ctx.ownerState.trash, ...facedown],
          },
        }, `${facedown.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}を表向きにしてトラッシュへ`),
        lastProcessedCards: facedown,
      });
    }
    case 'PREVENT_NEXT_DAMAGE': {
      const pnd = action as import('../types/effects').PreventNextDamageAction;
      const restricted = !!(pnd.damageSource || pnd.sourceLevelLtLastProcessed || pnd.millAtTurnEndPerPrevented);
      const refNum = ctx.lastProcessedCards?.[0];
      const refLevel = refNum ? fieldLevelOf(refNum, ctx.ownerState, ctx.otherState, ctx.cardMap) : NaN;
      const reservation = restricted ? {
        count: pnd.count ?? 1,
        ...(pnd.damageSource ? { damageSource: pnd.damageSource } : {}),
        ...(pnd.sourceLevelLtLastProcessed && !isNaN(refLevel) ? { sourceLevelLt: refLevel } : {}),
        ...(pnd.millAtTurnEndPerPrevented ? { millAtTurnEndPerPrevented: pnd.millAtTurnEndPerPrevented, sourceCardNum: ctx.sourceCardNum } : {}),
      } : undefined;
      const newOwner = restricted
        ? { ...ctx.ownerState, prevent_next_damage_reservations: [...(ctx.ownerState.prevent_next_damage_reservations ?? []), reservation!] }
        : { ...ctx.ownerState, prevent_next_damage: (ctx.ownerState.prevent_next_damage ?? 0) + (pnd.count ?? 1) };
      return done(addLog({ ...ctx, ownerState: newOwner }, `このターン、次の${pnd.count ?? 1}回のダメージを無効`));
    }
    case 'PREVENT_DAMAGE': {
      // 期間中のダメージ無効ウィンドウを張る（回数無制限）。消費は BattleScreen の crashOneLife／ルリグアタック応答。
      const pd = action as import('../types/effects').PreventDamageAction;
      const scopePD = pd.scope ?? (pd.until === 'NEXT_TURN' ? 'LRIG' : 'ALL');
      // §6.4 O-3 続き492: 「次のあなたのメインフェイズまで」はターン境界を跨ぐ（相手のターンを丸ごと含む）。
      const expiresPD = pd.untilNextMainPhase ? 'MY_NEXT_MAIN_PHASE'
        : pd.until === 'NEXT_TURN' ? 'NEXT_TURN_START'
          : pd.until === 'END_OF_ATTACK' ? 'END_OF_ATTACK' : 'MY_TURN_END';
      const tgtOwnerPD: Owner = pd.owner === 'opponent' ? 'opponent' : 'self';
      const sPD = ownerState(tgtOwnerPD, ctx);
      const newSPD: PlayerState = {
        ...sPD,
        prevent_damage_windows: [...(sPD.prevent_damage_windows ?? []), {
          scope: scopePD, expires: expiresPD,
          // 🆕§5.3 `O-317`＝「パワーN以上のシグニによって」の限定を window に載せる（落とすと無条件の無敵）。
          ...(pd.sourcePowerGte !== undefined ? { sourcePowerGte: pd.sourcePowerGte } : {}),
          // 🆕§5.3 `O-383`（2026-09-15）＝上限側の同軸（「パワーN以下の／レベルN以下のシグニによって」）。
          ...(pd.sourcePowerLte !== undefined ? { sourcePowerLte: pd.sourcePowerLte } : {}),
          ...(pd.sourceLevelLte !== undefined ? { sourceLevelLte: pd.sourceLevelLte } : {}),
        }],
      };
      const periodJaPD = pd.untilNextMainPhase ? '次のあなたのメインフェイズまで'
        : pd.until === 'NEXT_TURN' ? '次のターンの間'
          : pd.until === 'END_OF_ATTACK' ? 'そのアタックで' : 'このターン';
      const srcJaPD = pd.sourcePowerGte !== undefined ? `パワー${pd.sourcePowerGte}以上のシグニによる`
        : pd.sourcePowerLte !== undefined ? `パワー${pd.sourcePowerLte}以下のシグニによる`
          : pd.sourceLevelLte !== undefined ? `レベル${pd.sourceLevelLte}以下のシグニによる` : '';
      return done(addLog(setOwnerState(tgtOwnerPD, newSPD, ctx),
        `${periodJaPD}、${tgtOwnerPD === 'self' ? 'あなた' : '対戦相手'}は${srcJaPD}${scopePD === 'LRIG' ? 'ルリグアタックによるダメージ' : 'ダメージ'}を受けない`));
    }
    case 'ZONE_MOVE_IMMUNITY': {
      // 「（このターンと次のターンの間、）対戦相手の効果によって〈ゾーン〉のカードは移動しない」
      // （§6.4 O-3 続き493）。⚠**ターン数カウントダウン式**（`signi_deploy_bans` と同じ）＝
      //   減算は `clearTurnEndScopedState` の1点だけ。旧実装は失効地点が無く永続していた。
      const zmi = action as import('../types/effects').ZoneMoveImmunityAction;
      const tgtOwnerZMI: Owner = zmi.owner === 'opponent' ? 'opponent' : 'self';
      const sZMI = ownerState(tgtOwnerZMI, ctx);
      const entryZMI = {
        zones: zmi.zones,
        turnsRemaining: zmi.turns,
        ...(zmi.destinations ? { destinations: zmi.destinations } : {}),
        ...(zmi.exceptPhases ? { exceptPhases: zmi.exceptPhases } : {}),
        ...(zmi.excludeCrash ? { excludeCrash: true as const } : {}),
      };
      // 🆕§5.3 `O-555`(m)＝「次の対戦相手のターンの間」は予約へ（このターンは効かない）。
      const newZMI: PlayerState = zmi.startsNextTurn
        ? { ...sZMI, opp_move_immunity_next_turn: [...(sZMI.opp_move_immunity_next_turn ?? []), entryZMI] }
        : { ...sZMI, opp_move_immunity: [...(sZMI.opp_move_immunity ?? []), entryZMI] };
      const ZONE_JA_ZMI: Record<string, string> = { hand: '手札', energy: 'エナゾーン', deck: 'デッキ', trash: 'トラッシュ', life: 'ライフクロス' };
      const zonesJaZMI = zmi.zones.map(z => ZONE_JA_ZMI[z] ?? z).join('と');
      return done(addLog(setOwnerState(tgtOwnerZMI, newZMI, ctx),
        `${zmi.startsNextTurn ? '次の対戦相手のターンの間' : zmi.turns >= 2 ? 'このターンと次のターンの間' : 'このターン'}、対戦相手の効果によって${zonesJaZMI}のカードは移動しない`));
    }
    case 'SET_LRIG_BASE_LIMIT': {
      // 「（次のあなたのメインフェイズまで、）このルリグの基本リミットは N になる」（§6.4 O-3 続き492）。
      // ⚠**置換**なので `lrig_limit_mod`（加算）へ書かない＝`computeEffectiveLrigLimit` の basicOverride 層。
      const sbl = action as import('../types/effects').SetLrigBaseLimitAction;
      const tgtOwnerSBL: Owner = sbl.owner === 'opponent' ? 'opponent' : 'self';
      const sSBL = ownerState(tgtOwnerSBL, ctx);
      return done(addLog(
        setOwnerState(tgtOwnerSBL, { ...sSBL, lrig_base_limit_override: sbl.value }, ctx),
        `${sbl.untilNextMainPhase ? '次のあなたのメインフェイズまで、' : ''}${tgtOwnerSBL === 'self' ? 'あなた' : '対戦相手'}のルリグの基本リミットは${sbl.value}になる`));
    }
    case 'RESERVE_DRAW_PHASE_REPLACEMENT': {
      // 「あなたが次のあなたのドローフェイズにカードを N 枚引く場合、代わりに M 枚引く」（§6.4 O-3 続き492）。
      // 読みは `applyLrigDrawPhaseReplacement` 1本／失効は `clearMainPhaseScopedState` 1点。
      const rdp = action as import('../types/effects').ReserveDrawPhaseReplacementAction;
      const tgtOwnerRDP: Owner = rdp.owner === 'opponent' ? 'opponent' : 'self';
      const sRDP = ownerState(tgtOwnerRDP, ctx);
      return done(addLog(
        setOwnerState(tgtOwnerRDP, { ...sRDP, draw_phase_replacement: { fromCount: rdp.fromCount, toCount: rdp.toCount } }, ctx),
        `次のドローフェイズに${rdp.fromCount}枚引く場合、代わりに${rdp.toCount}枚引く`));
    }
    case 'REPLACE_NEXT_DAMAGE_WITH_MILL': {
      // 「次にダメージを受ける場合、代わりにデッキ上N枚をトラッシュ」の予約
      // （消費は `screens/battle/lifeCrashReplace.ts` の funnel＝crashOneLife／ルリグアタック応答の2地点）。
      // ⚠**`damageSource` を落とさない**＝従来は宣言していたのに捨てており、「シグニによって」限定の札
      //   （`WX25-P1-010`）が**ルリグアタックのダメージまで置換**していた。
      const rdm = action as import('../types/effects').ReplaceNextDamageWithMillAction;
      const decl: import('../types').LifeCrashReplacement = {
        kind: 'mill', count: rdm.millCount, once: true,
        ...(ctx.sourceCardNum ? { sourceCardNum: ctx.sourceCardNum } : {}),
        ...(rdm.damageSource ? { damageSource: rdm.damageSource } : {}),
        ...(rdm.nextPair ? { nextPair: true } : {}),
      };
      const newOwner = {
        ...ctx.ownerState,
        life_crash_replacements: [...(ctx.ownerState.life_crash_replacements ?? []), decl],
      };
      return done(addLog({ ...ctx, ownerState: newOwner }, `このターン、次のダメージを代わりにデッキ上${rdm.millCount}枚トラッシュで置き換え（予約）`));
    }
    case 'LIFE_CRASH_REPLACE': {
      // 「あなたのライフクロスがクラッシュされる場合、代わりに〜する」の宣言（§6.4）。
      // ⚠**その場で実行してはいけない**＝従来 `WX24-P4-009` は自分のデッキを即10枚削り、
      //   `WX25-P3-004` はタダで相手のライフを割っていた。
      const lcr = action as import('../types/effects').LifeCrashReplaceAction;
      const declared: import('../types').LifeCrashReplacement = {
        kind: lcr.replaceKind, count: lcr.count,
        ...(ctx.sourceCardNum ? { sourceCardNum: ctx.sourceCardNum } : {}),
        // 🆕`pay_cost`（§5.3 `O-202`）＝支払い方を宣言と一緒に運ぶ。
        // ⚠**空配列では積まない**＝`payOptions` の無い `pay_cost` は funnel が「タダで置換」してしまう。
        ...(lcr.replaceKind === 'pay_cost' ? { payOptions: lcr.payOptions ?? [] } : {}),
        ...(lcr.damageSource ? { damageSource: lcr.damageSource } : {}),
        ...(lcr.byAttack ? { byAttack: true } : {}),
        ...(lcr.onCrash ? { onCrash: true } : {}),
        ...(lcr.perCard ? { perCard: true } : {}),
        ...(lcr.once ? { once: true } : {}),
        ...(lcr.nextPair ? { nextPair: true } : {}),
        ...(lcr.optional ? { optional: true } : {}),
      };
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          life_crash_replacements: [...(ctx.ownerState.life_crash_replacements ?? []), declared],
        },
      }, `このターン、あなたのライフクロスのクラッシュを置換（${
        declared.kind === 'mill' ? `デッキ上${declared.count}枚トラッシュ`
        : declared.kind === 'pay_cost' ? 'コストを支払う'
        : `対戦相手のライフクロス${declared.count}枚クラッシュ`}）`));
    }
    case 'ENERGY_CHARGE_BY_FIELD_COUNT':   return execEnergyChargeByFieldCount(action as import('../types/effects').EnergyChargeByFieldCountAction, ctx);
    case 'POWER_MODIFY_BY_TARGET_LEVEL':   return execPowerModifyByTargetLevel(action as PowerModifyByTargetLevelAction, ctx);
    case 'POWER_MODIFY_BY_SOURCE':         return execPowerModifyBySource(action as import('../types/effects').PowerModifyBySourceAction, ctx);
    case 'POWER_MODIFY_PER_TRASHED_LEVEL': return execPowerModifyPerTrashedLevel(action as import('../types/effects').PowerModifyPerTrashedLevelAction, ctx);
    case 'POWER_MODIFY_PER_CHARM':         return execPowerModifyPerCharm(action as import('../types/effects').PowerModifyPerCharmAction, ctx);
    case 'REVEAL_UNTIL_BANISH_SAME_LEVEL': return execRevealUntilBanishSameLevel(action as import('../types/effects').RevealUntilBanishSameLevelAction, ctx);
    case 'REVEAL_UNTIL':                   return execRevealUntil(action as import('../types/effects').RevealUntilAction, ctx);
    case 'REVEAL_UNTIL_TO_HAND':           return execRevealUntilToHand(action as import('../types/effects').RevealUntilToHandAction, ctx);
    case 'REVEAL_UNTIL_TO_FIELD':          return execRevealUntilToField(action as import('../types/effects').RevealUntilToFieldAction, ctx);
    case 'GAIN_BOND':               return execGainBond(action as import('../types/effects').GainBondAction, ctx);
    case 'MILL':                    return execMill(action as MILLAction, ctx);
    case 'STUB': {
      // §6.4 離場置換の対話化（続き430）の内部 STUB は**このファイル内**で処理する
      //   （置換の列挙・適用と同じ場所に閉じておく／`execStubPart*` は effectExecutor を
      //     import できない＝循環参照になるため）。
      const stub = action as StubAction;
      // 🆕2026-12-21 §5.3 `O-601`（RULES `R-104`）＝複数のモードを選んだときの「対象の宣言」と、宣言した対象での本体。
      if (stub.id === 'INTERNAL_DECLARE_SPELL' || stub.id === 'INTERNAL_DECLARE_SPELL_TARGETS' || stub.id === 'INTERNAL_RESOLVE_SPELL_TARGETS'
        || stub.id === 'INTERNAL_DECLARE_THEN_RESOLVE') {
        return execSpellTargetStub(stub as never, ctx);
      }
      if (stub.id === 'INTERNAL_DECLARE_MODE_TARGET' || stub.id === 'INTERNAL_PREANSWERED_MODE_TARGET') {
        return execModeTargetStub(stub as StubAction & { modeSlot: string; modeInner: EffectAction }, ctx);
      }
      if (stub.id === 'INTERNAL_COMMIT_SUCCESS_USAGE') {
        const effectId = (stub as SuccessUsageMarkerStub).successUsageEffectId;
        return commitSuccessfulUsage(done(ctx), effectId);
      }
      if (stub.id === 'INTERNAL_LEAVE_SUB_ASK') return execLeaveSubAsk(stub, ctx);
      // INTERNAL_EFFECT_DAMAGE_PAY: 効果のダメージを置き換えるために払うカードを選び終えた（2026-12-21・`defendEffectCrash`）。
      if (stub.id === 'INTERNAL_EFFECT_DAMAGE_PAY') {
        const pay = stub.effectDamagePay;
        if (!pay?.effectDamageDecision?.option) return done(ctx);
        return execLifeCrash({ ...pay, effectDamageDecision: { option: { ...pay.effectDamageDecision.option, paidCards: [...(ctx.lastProcessedCards ?? [])] } } }, ctx);
      }
      // 🆕2026-12-05 §5.3 `O-581`＝効果で使うスペルのモード宣言（`declareQueuedSpellModes` の肢）。
      if (stub.id === 'INTERNAL_DECLARE_SPELL_MODE') {
        const q = ctx.ownerState.queued_effect_spell;
        // 🆕`O-602`＝手札から使ったスペルで、支払いの後にモードを選ぶ形（`WX16-048`）＝使用者に置く（解決の `CHOOSE` が使い切る）。
        if (!q) return done({ ...ctx, ownerState: { ...ctx.ownerState, declared_modes: [...(ctx.ownerState.declared_modes ?? []), String(stub.value)] } });
        return done({ ...ctx, ownerState: { ...ctx.ownerState,
          queued_effect_spell: { ...q, declared_modes: [...(q.declared_modes ?? []), String(stub.value)] } } });
      }
      if (stub.id === 'INTERNAL_LEAVE_SUB_DECIDE') return execLeaveSubDecide(stub, ctx);
      if (stub.id === 'INTERNAL_LEAVE_SUB_NOOP') return done(ctx);
      // 「〜1枚**まで**」の CHOOSE に出す「何もしない」枝の受け皿（engine 内部専用・parser は生成しない）。
      if (stub.id === 'INTERNAL_NOOP') return done(ctx);
      // §5.3 `O-310`＝`OPP_FIELD_OR_ENERGY_PER_COLOR_TO_HAND` で選んだ1枚を、置き場に応じて手札へ戻す
      //   （場＝`BOUNCE` の直接適用＝離場置換を通す／エナ＝`TRANSFER_TO_HAND{ENERGY_CARD}` の直接適用）。
      if (stub.id === 'INTERNAL_OPP_FIELD_OR_ENERGY_TO_HAND') {
        // 🆕2026-12-24（公式FAQ `WX24-P4-022`）＝全色の対象を選び終えてから**同時に**戻す（`fixedCardNums`）。
        //   付いているカード → エナ → 場のシグニの順に動かす（先にシグニを戻すと、付いているカードがトラッシュへ行ってしまう）。
        const picksOFE = stub.fixedCardNums ?? (ctx.lastProcessedCards ?? []).slice(0, 1);
        const isTopOFE = (n: string) => fieldSigniStacks(ctx.otherState).some(st => st?.at(-1) === n);
        let curOFE = ctx;
        const attachedOFE = picksOFE.filter(n => !isTopOFE(n) && attachedToSigniCards(ctx.otherState).includes(n));
        if (attachedOFE.length > 0) {
          curOFE = addLog({ ...curOFE, otherState: detachToHand(curOFE.otherState, attachedOFE, ctx.cardMap) },
            `${attachedOFE.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}を手札に戻した`);
        }
        const restOFE = [...picksOFE.filter(n => ctx.otherState.energy.includes(n)), ...picksOFE.filter(isTopOFE)];
        for (const n of restOFE) {
          const rOFE = applyDirectAction((isTopOFE(n)
            ? { type: 'BOUNCE', target: { type: 'SIGNI', owner: 'opponent', count: 1 } }
            : { type: 'TRANSFER_TO_HAND', source: { type: 'ENERGY_CARD', owner: 'opponent', count: 1 } }) as EffectAction, n, curOFE);
          if (!rOFE.done) return rOFE;
          curOFE = { ...curOFE, ownerState: rOFE.ownerState, otherState: rOFE.otherState, logs: rOFE.logs };
        }
        return done({ ...curOFE, lastProcessedCards: picksOFE });
      }
      if (stub.id === 'INTERNAL_LEAVE_SUB_RESUME_SELECT') {
        const r = (stub as unknown as { leaveSubResume?: { selected: string[]; pending: PendingInteractionDef & { type: 'SELECT_TARGET' } } }).leaveSubResume;
        return r ? resumeSelectTarget(r.selected, r.pending, ctx) : done(ctx);
      }
      return execStub(stub, ctx, executeAction, transferToHandTrashCandidates, zoneTargetCandidates);
    }
    case 'UNKNOWN':                 return done(addLog(ctx, `[UNKNOWN: ${(action as {raw:string}).raw?.slice(0, 40) ?? ''}]`));
    default:                        return done(ctx);
  }
}

/**
 * 🆕2026-11-28（§5.3 `O-548`・`WX26-P2-019-E1`）＝`CLASS_EFFECT_LEVEL_AS` の適用。
 * 効果元が〈story〉のシグニで、効果の持ち主のセンタールリグがこの【常】を（条件込みで）持つなら、
 * 効果の中の絞り込み `level: N` を「レベル N か〈story〉のシグニ」へ広げる（＝〈story〉のシグニをレベル N として扱う）。
 * ⚠「てもよい」＝レベルN を**求める**参照にだけ効かせる（扱えば得になる側だけ・他のレベルの参照は書き換えない）。
 * ⚠近似＝相手の〈story〉のシグニにも広がる（原文は「あなたのいずれかの領域」）。
 */
function applyClassEffectLevelAs(effect: CardEffect, ctx: ExecCtx): CardEffect {
  const src = ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum) : undefined;
  if (!src || !(src.Type ?? '').startsWith('シグニ')) return effect;
  const lrigTop = ctx.ownerState.field.lrig.at(-1);
  if (!lrigTop) return effect;
  const spec = (cardOf(ctx.cardMap, lrigTop)?.effects ?? []).map(e => {
    if (e.effectType !== 'CONTINUOUS' || e.action.type !== 'STUB') return null;
    const st = e.action as import('../types/effects').StubAction;
    if (st.id !== 'CLASS_EFFECT_LEVEL_AS' || !st.classEffectLevelAs) return null;
    if (e.activeCondition?.type === 'TURN_OWNER' && e.activeCondition.owner === 'self' && ctx.isOwnerTurn === false) return null;
    return st.classEffectLevelAs;
  }).find(Boolean);
  if (!spec || !cardClassMatches(src.CardClass, spec.story)) return effect;
  const widen = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(widen);
    if (!node || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      const f = v as Record<string, unknown> | undefined;
      if (k === 'filter' && f && typeof f === 'object' && !Array.isArray(f) && f.level === spec.level && !f.anyOf) {
        const { level: _lv, ...rest } = f;
        out[k] = { ...(widen(rest) as Record<string, unknown>), anyOf: [{ level: spec.level }, { story: spec.story }] };
      } else out[k] = widen(v);
    }
    return out;
  };
  return { ...effect, action: widen(effect.action) as EffectAction, ...(effect.cost ? { cost: widen(effect.cost) as CardEffect['cost'] } : {}),
    ...(effect.condition ? { condition: widen(effect.condition) as CardEffect['condition'] } : {}),
    ...(effect.resolveCondition ? { resolveCondition: widen(effect.resolveCondition) as CardEffect['condition'] } : {}) };
}

export function executeEffect(effectIn: CardEffect, ctx: ExecCtx): ExecResult {
  const effect = applyClassEffectLevelAs(effectIn, ctx);
  // Cards in an energy zone with this turn-wide marker have no abilities.
  // The source is still in energy for 【出】/energy-zone triggered effects.
  if (ctx.ownerState.energy_colorless_ability_loss_this_turn
      && ctx.sourceCardNum
      && ctx.ownerState.energy.includes(ctx.sourceCardNum)) {
    return done(addLog(ctx, 'エナゾーンのカードは能力を失っているため効果は発動しない'));
  }
  // 🆕§5.3 `O-543`＝「ターン終了時まで、この能力を失う」（`LOSE_THIS_ABILITY_THIS_TURN`）で失った能力は解決しない。
  if (ctx.ownerState.effects_lost_this_turn?.includes(effect.effectId)) {
    return done(addLog(ctx, 'この能力は失われているため何もしない'));
  }
  // 🆕2026-12-23（公式FAQ `WX24-P2-050`＝同時に2枚なら2回誘発し、「先に発動した方でトラッシュに置いた場合、後から発動する方の効果は何もしません」）。
  if (effect.usageLimit === 'once_per_turn_on_success' && usedCount(ctx.ownerState.actions_done, effect) > 0) {
    return done(addLog(ctx, 'このターンにこの能力で処理済みのため何もしない'));
  }
  // 🆕2026-12-07（§5.8 レベル1・公式FAQ `WX17-067`「その処理時に手札の枚数と凶蟲のシグニの有無を確認」／
  //   `WX13-096`「実際に効果を処理する際に参照します」）＝【自】【出】の「〜場合、」は**解決時に**確かめる。
  if (effect.resolveCondition && !evalCondition(effect.resolveCondition, ctx)) {
    return done(addLog(ctx, '条件を満たしていないため何も起きない'));
  }
  if (effect.resolveActiveCondition && !checkActiveCondition(
    effect.resolveActiveCondition, ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true, ctx.cardMap,
    ctx.sourceCardNum, ctx.effectivePowers, undefined, ctx.currentPhase as import('../types').TurnPhase | undefined,
  )) {
    return done(addLog(ctx, '条件を満たしていないため何も起きない'));
  }
  // 「ホログラフの効果によって〜する場合、代わりに」（WX16-004-E1）の発動元判定。
  // 判定は **データ側の CardEffect.holograph**（parser がコスト表記「ホログラフ」から立て、
  // ホログラフ効果が付与した能力へも伝播させる）で行う。effectId のハードコード表は使わない
  // ＝共有関数にカード固有テーブルを埋めると parser の採番変更で静かに死ぬ（CODEX_GUIDE §5-18）。
  const holographEffect = !!effect.holograph;
  // §6.4 O-20 の source 配線＝「いま解決中の効果がカードのどの能力ブロックから来たか」を
  // ハンドラが引けるようにする（`sourceAbilityText(ctx)`）。呼び出し側が既に入れていれば尊重する。
  const idCtx = ctx.sourceEffectId ? ctx : { ...ctx, sourceEffectId: effect.effectId };
  const markedCtx = holographEffect
    ? { ...idCtx, ownerState: { ...idCtx.ownerState, is_holograph_this_effect: true } }
    : idCtx.ownerState.is_holograph_this_effect
      ? { ...idCtx, ownerState: { ...idCtx.ownerState, is_holograph_this_effect: undefined } }   // 前の効果の消し忘れを持ち込まない
      : idCtx;
  const action = effect.usageLimit === 'once_per_turn_on_success'
    ? markSuccessUsageActions(effect.action, usageIdOf(effect))
    : effect.action;
  // 🆕§5.3 `O-603`＝スペル以外で対象を2つ以上取る効果＝処理の前に全部選ぶ（スペルは使用時に宣言済み＝`performSpell`／`cutinPass`）。
  const declares = !!effect.declareTargets && !cardTypeMatches(cardOf(ctx.cardMap, ctx.sourceCardNum ?? '')?.Type, 'スペル');
  const result = executeAction(declares ? declareTargetsFirst(action, effect.declareTargets!) : action, markedCtx);
  if (!result.done || !holographEffect) return result;
  return { ...result, ownerState: { ...result.ownerState, is_holograph_this_effect: undefined } };
}

// デッキが0枚（かつトラッシュにカードあり）のプレイヤーをリフレッシュする。
// ルール：メインデッキが0枚になったらトラッシュをシャッフルして新デッキとし、
// ライフクロスがあれば一番上を1枚トラッシュへ（バーストなし）。トラッシュが空ならリフレッシュしない（保留）。
// 場に PREVENT_LIFE_REFRESH_TRASH があればライフをトラッシュに置かない。
function refreshPlayerIfDeckEmpty(
  st: PlayerState,
  cardMap: Map<string, import('../types').CardData>,
): { state: PlayerState; refreshed: boolean } {
  if (st.deck.length > 0 || st.trash.length === 0) return { state: st, refreshed: false };
  const preventLifeToTrash = fieldSigniStacks(st).some(stack => {
    const top = stack?.at(-1);
    return !!top && (cardMap.get(top)?.effects ?? []).some(e =>
      e.effectType === 'CONTINUOUS'
      && e.action?.type === 'STUB'
      && (e.action as import('../types/effects').StubAction).id === 'PREVENT_LIFE_REFRESH_TRASH');
  });
  return {
    state: applyRefreshState(st, preventLifeToTrash),
    refreshed: true,
  };
}

/** 効果解決完了時（result.done）の後始末のうち、傀儡の離場回収だけ（WDK17-007）。 */
export function sweepOnDone(result: ExecResult): ExecResult {
  if (!result.done) return result;
  const swept = sweepPuppets(result.ownerState, result.otherState);
  if (swept.a === result.ownerState && swept.b === result.otherState) return result;
  return { ...result, ownerState: swept.a, otherState: swept.b };
}

/**
 * デッキが0枚（かつトラッシュにカードあり）の両プレイヤーをリフレッシュする＝ルール処理の本体。
 * ⚠`refreshed` は**盤面が実際に変わったか**で返す（`prevent_refresh_until_opp_turn` で据え置きのとき false＝funnel が空回りしない）。
 */
export function refreshPlayersIfDeckEmpty(
  a: PlayerState, b: PlayerState, cardMap: Map<string, import('../types').CardData>,
): { a: PlayerState; b: PlayerState; aRefreshed: boolean; bRefreshed: boolean } {
  const ra = refreshPlayerIfDeckEmpty(a, cardMap);
  const rb = refreshPlayerIfDeckEmpty(b, cardMap);
  return { a: ra.state, b: rb.state, aRefreshed: ra.refreshed && ra.state !== a, bRefreshed: rb.refreshed && rb.state !== b };
}

/**
 * 効果1つの解決完了時（result.done）に、傀儡の回収とデッキ0枚の両プレイヤーのリフレッシュを行う。
 * 🔑公式ルール＝効果の解決中はリフレッシュしない（デッキ0枚のまま可能な限り解決）→ **その効果が終わった直後、
 *   他に発動する効果より優先して**リフレッシュ。戻り値の owner/other Refreshed は2回目→ターン終了の判定用。
 */
export function applyRefreshOnDone(
  result: ExecResult,
  cardMap: Map<string, import('../types').CardData>,
): ExecResult & { ownerRefreshed?: boolean; otherRefreshed?: boolean } {
  if (!result.done) return result;
  result = sweepOnDone(result);
  const r = refreshPlayersIfDeckEmpty(result.ownerState, result.otherState, cardMap);
  if (!r.aRefreshed && !r.bRefreshed) return result;
  const logs = [...result.logs];
  if (r.aRefreshed) logs.push('リフレッシュ（デッキを再構築）');
  if (r.bRefreshed) logs.push('相手リフレッシュ（デッキを再構築）');
  return { ...result, ownerState: r.a, otherState: r.b, logs, ownerRefreshed: r.aRefreshed, otherRefreshed: r.bRefreshed };
}

// ===== インタラクション解決（UIから呼ばれる） =====

/**
 * 🆕2026-12-23（報告 cfa662f8）＝**場に出す選択で1枚も出さなかったときのログ**＝出せなかったならその理由を書く。
 *   🔴旧＝無言＝《コードアンチ　デリー》のトラッシュの【起】を場が埋まった状態で使うと、何も起きずログも残らなかった。
 *   ⚠非公開の札（手札・デッキ）は理由を書かない＝「出せる札が無かった」ことは相手が知らない情報。
 */
function notPlacedReason(place: AddToFieldAction, cands: string[], unplaceable: string[] | undefined, ctx: ExecCtx): string {
  const owner: Owner = place.owner === 'opponent' ? 'opponent' : 'self';
  const isPublic = cands.length > 0 && cands.every(n => logCardLabel(ctx, n, '') !== '');
  if (!isPublic || !cands.every(n => unplaceable?.includes(n))) return '場に出さなかった';
  const names = (ns: string[]) => [...new Set(ns.map(n => logCardLabel(ctx, n)))].join('・');
  if ((ownerState(owner, ctx).blocked_actions ?? []).includes('PLACE_SIGNI')) return `自分の効果によってシグニを場に出せないため${names(cands)}を場に出せない`;
  if (!ownerState(owner, ctx).field.signi.some(z => !z || z.length === 0)) return `空きシグニゾーンがないため${names(cands)}を場に出せない`;
  const byReason = new Map<DeployBlockReason, string[]>();
  for (const n of cands) {
    const r = deployLimitBlockedFor(owner, n, ctx, 0, undefined, place.ignoreRise) ?? 'LIMIT_OVER';
    byReason.set(r, [...(byReason.get(r) ?? []), n]);
  }
  return [...byReason].map(([r, ns]) => deployLimitLogMessage(r, names(ns))).join('／');
}

// SELECT_TARGET: selected[] export
function resumeSelectTargetImpl(
  selected: string[],
  pending: PendingInteractionDef & { type: 'SELECT_TARGET' },
  ctx: ExecCtx,
): ExecResult {
  // UI外から過剰な件数が渡っても、宣言された最大選択数を超えて処理しない。
  selected = selected.slice(0, pending.count);
  // 🆕2026-12-21 §5.3 `O-601`＝モードの対象の宣言＝記録して続きへ（本来の処理は本体で行う）。
  if (pending.declareModeSlot !== undefined) {
    const picked = selected.filter(n => pending.candidates.includes(n));
    const rec: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_mode_targets: { ...(ctx.ownerState.declared_mode_targets ?? {}), [pending.declareModeSlot]: picked } } };
    return pending.continuation ? executeAction(pending.continuation, rec) : done(rec);
  }
  if (pending.declareSpellSig !== undefined) {
    const picks = selected.filter(n => pending.candidates.includes(n));
    const rec: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, declared_spell_targets: [...(ctx.ownerState.declared_spell_targets ?? []), { sig: pending.declareSpellSig, picks }] } };
    return pending.continuation ? executeAction(pending.continuation, rec) : done(rec);
  }
  // totalPowerMax: 選択カードの実効パワー合計が上限を超えないよう保証（超過分は順に切り捨て）
  if (pending.totalPowerMax !== undefined) {
    const powers = pending.candidatePowers ?? {};
    let sum = 0;
    selected = selected.filter(n => {
      const p = powers[n] ?? 0;
      if (sum + p > pending.totalPowerMax!) return false;
      sum += p;
      return true;
    });
  }
  // totalLevelMax: 選択カードのレベル合計が上限を超えないよう保証（超過分は順に切り捨て）
  if (pending.totalLevelMax !== undefined) {
    const levels = pending.candidateLevels ?? {};
    let lsum = 0;
    selected = selected.filter(n => {
      const l = levels[n] ?? 0;
      if (lsum + l > pending.totalLevelMax!) return false;
      lsum += l;
      return true;
    });
  }
  if (pending.selectionConstraint) {
    const accepted: string[] = [];
    for (const n of selected) {
      if (canAddToSelection(accepted, n, pending.selectionConstraint, ctx.cardMap)) accepted.push(n);
    }
    selected = accepted;
    // exact は prefix 判定（候補追加）と最終判定を分ける。N-1/N+1 は1枚も処理しない。
    if (!satisfiesSelectionConstraint(selected, pending.selectionConstraint, ctx.cardMap)) selected = [];
  }
  // 選択されたカードに thenAction を個別適用
  let cur = ctx;
  // 🆕2026-12-24（報告 8f044d11）＝対象にはできるが効果を受けないシグニ＝何も起きない・処理した札に数えない（「そうした場合」も成立しない）。
  const chosenCount = selected.length;
  const unaffected = selected.filter(n => isProtectedFromAction(pending.thenAction, n, ctx));
  if (unaffected.length > 0) {
    for (const n of unaffected) cur = addLog(cur, `${cardOf(ctx.cardMap, n)?.CardName ?? n}は効果を受けない`);
    selected = selected.filter(n => !unaffected.includes(n));
  }
  const allUnaffected = unaffected.length > 0 && selected.length === 0;
  // ADD_TO_FIELD（場に出す）: 配置先が空きゾーン2つ以上だと applyDirectAction が SELECT_SIGNI_ZONE で
  // 中断する。個別 applyDirectAction ループで受けると `if (!result.done) return result;` が外側の
  // pending.continuation（後続の GRANT_KEYWORD / CONDITIONAL 等）を握り潰し無言 no-op 化していたため
  // （Opusタスク12(xiv)）、resumeSearch と同型に execPlaceSigniOnField 経由でチェーン配置し、外側
  // continuation を afterAction として全配置後に実行する（複数枚配置でも消失しない）。
  if (pending.thenAction.type === 'ADD_TO_FIELD' && selected.length > 0) {
    cur = { ...cur, lastProcessedCards: selected };
    const placeAll: import('../types/effects').PlaceSigniOnFieldAction = {
      type: 'PLACE_SIGNI_ON_FIELD',
      owner: (pending.thenAction as AddToFieldAction).owner,
      cardNums: selected,
      ...((pending.thenAction as AddToFieldAction).asDown ? { asDown: true } : {}),
      ...((pending.thenAction as AddToFieldAction).abilitiesRemoved ? { abilitiesRemoved: true } : {}),
      ...((pending.thenAction as AddToFieldAction).ignoreRise ? { ignoreRise: true } : {}),
      ...((pending.thenAction as AddToFieldAction).gateZoneOnly ? { gateZoneOnly: true } : {}),
      ...((pending.thenAction as AddToFieldAction).opponentSelectsZone ? { opponentSelectsZone: true } : {}),
      ...(pending.continuation ? { afterAction: pending.continuation } : {}),
    };
    return execPlaceSigniOnField(placeAll, cur);
  }
  if (pending.thenAction.type === 'ADD_TO_FIELD') cur = addLog(cur, notPlacedReason(pending.thenAction as AddToFieldAction, pending.candidates, pending.unplaceableCards, ctx));
  // 🆕2026-12-05 §5.3 `O-584`＝効果で複合条件のライズを出す途中の選択（下に置くシグニ・下に重ねる材料）。
  if (pending.thenAction.type === 'STUB' && (pending.thenAction as StubAction).id === 'INTERNAL_RISE_EFFECT_PLACE') {
    return resumeRiseEffectSelection(String((pending.thenAction as StubAction).value ?? '{}'), selected, cur);
  }
  if (pending.thenAction.type === 'STUB' && (pending.thenAction as StubAction).id === 'INTERNAL_TRASH_UNDER_SIGNI') {
    const signi = cur.ownerState.field.signi.map(stack => stack ? stack.filter(n => !selected.includes(n)) : stack) as (string[] | null)[];
    cur = addLog({
      ...cur,
      ownerState: { ...cur.ownerState, trash: [...cur.ownerState.trash, ...selected], field: { ...cur.ownerState.field, signi } },
      lastProcessedCards: selected,
    }, `シグニの下から${selected.length}枚をトラッシュへ`);
    if (pending.continuation) return executeAction(pending.continuation, cur);
    return done(cur);
  }
  // 🆕**割り振り（§5.3 `O-140`）＝選んだ全対象をまとめて `ALLOCATE_POWER` へ渡す。**
  //   ⚠下の per-card ループへ落とすと**1体ごとに満額**が乗る（＝旧 `POWER_MOD_PER_COUNT` と同じ過剰実行）。
  if (pending.thenAction.type === 'POWER_MODIFY' && (pending.thenAction as PowerModifyAction).splitTotal) {
    const pmSp = pending.thenAction as PowerModifyAction;
    // ⚠**割り振りの本体は `applySplitTotalToTargets` 1本**（§5.3 `O-151` で共有化）＝
    //   対象宣言が前の文にある形（`targetsStored`）は選択UIを経ずに同じ関数へ入る。
    return applySplitTotalToTargets(pmSp, resolveNum(pmSp.delta), selected, pending.continuation, cur);
  }

  // §6.4 O-5: レゾナの複数枚配置＝**選んだ全枚数をまとめて渡す**。
  // ⚠下の per-card ループは**最初の pause で残りを落とす**（ADD_TO_FIELD が特例回避しているのと同じ理由）＝
  //   ゾーン選択を挟む配置を個別適用すると2枚目以降が無言で消える（実測で1枚しか出なかった）。
  //   STUB 側が `value` のキューで自己チェーンするので、ここでは1回だけ実行する。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'INTERNAL_PLACE_SUMMONED_RESONAS') {
    if (selected.length === 0) {
      if (pending.continuation) return executeAction(pending.continuation, cur);
      return done(cur);
    }
    const queued = { ...(pending.thenAction as StubAction), value: JSON.stringify(selected) } as EffectAction;
    const chained = pending.continuation
      ? ({ type: 'SEQUENCE', steps: [queued, pending.continuation] } as SequenceAction)
      : queued;
    return executeAction(chained, { ...cur, lastProcessedCards: selected });
  }
  // 🆕§5.3 `O-372`（`WXEX2-80-E1`）＝各プレイヤーの手札公開は **apply 側がもう1段の選択を開く**（自分→対戦相手）。
  //   🔴汎用 per-card ループに流すと、2段目の pending が**外側の continuation（後段の ADD_TO_FIELD）を落とす**
  //     （実測＝公開だけ済んで場に何も出なかった）。⇒ レゾナ配置と同じく SEQUENCE 化して1回だけ実行する。
  if (pending.thenAction.type === 'STUB'
      && ['INTERNAL_EACH_REVEAL_HAND_OPP', 'INTERNAL_EACH_REVEAL_HAND_APPLY'].includes((pending.thenAction as StubAction).id)) {
    const chainedRH = pending.continuation
      ? ({ type: 'SEQUENCE', steps: [pending.thenAction, pending.continuation] } as SequenceAction)
      : pending.thenAction;
    return executeAction(chainedRH, { ...cur, lastProcessedCards: selected });
  }
  // O-56: 手札などの SELECT_TARGET から選んだ複数枚を、既存の出所非依存トラップ設置へ1枚ずつ渡す。
  // 汎用 per-card ループは最初のゾーン選択で pause すると2枚目以降を落とすため、SEARCH の then:'trap'
  // と同じく SEQUENCE 化して外側 continuation を保つ。
  // 🆕§5.3 `O-87`＝`TRAP_TO_HAND` の適用は**選択全体を1回で**処理する専用枝。
  // ⚠汎用枝（下の `applyDirectAction` ループ）に流すと **最後に `lastProcessedCards = selected` で
  //   上書きされる**ので、「この方法で手札に加えた**【トラップ】**1つにつき」の枚数が
  //   同時に戻した＜トリック＞のシグニで水増しされる（＝設置回数が増える過剰実行）。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'INTERNAL_TTH_APPLY') {
    const applied = executeAction(pending.thenAction, { ...cur, lastProcessedCards: selected });
    if (!applied.done) return applied;
    const next: ExecCtx = {
      ...cur, ownerState: applied.ownerState, otherState: applied.otherState, logs: applied.logs,
      lastProcessedCards: applied.lastProcessedCards,
    };
    if (pending.continuation) return executeAction(pending.continuation, next);
    return done(next);
  }
  if (pending.thenAction.type === 'STUB'
      && ['INTERNAL_ASK_TRAP_ZONE', 'INTERNAL_PLACE_PUPPET'].includes((pending.thenAction as StubAction).id)) {
    // `INTERNAL_PLACE_PUPPET`（傀儡）も同じ＝1枚ごとにゾーンを聞くので、選んだ札を順に積む。
    const trapSteps: EffectAction[] = selected.map(cardNum => ({
      type: 'STUB', id: (pending.thenAction as StubAction).id, value: cardNum,
    } as StubAction));
    if (pending.continuation) trapSteps.push(pending.continuation);
    if (trapSteps.length === 0) return done(cur);
    return executeAction(
      trapSteps.length === 1 ? trapSteps[0] : { type: 'SEQUENCE', steps: trapSteps } as SequenceAction,
      { ...cur, lastProcessedCards: selected },
    );
  }
  if (pending.thenAction.type === 'STUB' && (pending.thenAction as StubAction).id === 'INTERNAL_MILL_BOTTOM_DISTINCT4_BANISH') {
    const retainedTarget = selected[0];
    if (!retainedTarget) return done(cur);
    const milled = execMill({ type: 'MILL', owner: 'self', count: 4, fromBottom: true }, cur);
    if (!milled.done) return milled;
    cur = { ...cur, ownerState: milled.ownerState, otherState: milled.otherState, logs: milled.logs, lastProcessedCards: milled.lastProcessedCards };
    if (evalCondition({ type: 'TRASHED_DISTINCT_LEVELS_GTE', count: 4 }, cur)) {
      const banished = applyDirectAction({ type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1 } }, retainedTarget, cur);
      if (!banished.done) return banished;
      cur = { ...cur, ownerState: banished.ownerState, otherState: banished.otherState, logs: banished.logs, lastProcessedCards: milled.lastProcessedCards };
    }
    if (pending.continuation) return executeAction(pending.continuation, cur);
    return done(cur);
  }
  // selfTrashCost は「このシグニを場からトラッシュに置いた場合」の支払いが前提。
  // 解決前に効果元が場を離れていれば、対象だけを無償でバニッシュしてはならない。
  if (chosenCount > 0
      && pending.thenAction.type === 'BANISH'
      && (pending.thenAction as BanishAction).selfTrashCost
      && (!cur.sourceCardNum
        || !fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === cur.sourceCardNum))) {
    const skipped = { ...cur, lastProcessedCards: [] };
    const cont = pending.continuation ? stripDidItConditional(pending.continuation) : undefined;
    return cont ? executeAction(cont, skipped) : done(skipped);
  }
  // §6.4 離場置換の対話化（続き430）＝**移動を1つも適用する前に**被害側へまとめて問う。
  // ⚠この per-card ループは pause すると残りの選択を落とす（ADD_TO_FIELD 等が個別に特例回避して
  //   いるのがその証拠）。だから「ループの途中で聞く」のではなく、**ここで全部聞いてから**
  //   同じ引数で再入する（決定は PlayerState に載るので pause を跨いで残り、再入時は問いが出ない）。
  {
    const ask = leaveSubstituteAskQueue(pending.thenAction.type, selected, cur);
    if (ask.queue.length > 0) {
      return executeAction(makeLeaveSubAsk(ask.queue, ask.victimOwner, {
        type: 'STUB', id: 'INTERNAL_LEAVE_SUB_RESUME_SELECT',
        leaveSubResume: { selected, pending },
      } as unknown as EffectAction, { isBanish: ask.isBanish }), cur);
    }
  }
  // 複数枚を「デッキに加えてシャッフル」は全カードを加えた後に1回だけシャッフルする。
  // per-card applyDirectAction に shuffle:true を渡すと、同じ1回の選択に対してシャッフルが枚数分発生する。
  const batchShuffleTransfer = pending.thenAction.type === 'TRANSFER_TO_DECK'
    && (pending.thenAction as TransferToDeckAction).shuffle
    && (pending.thenAction as TransferToDeckAction).destination !== 'lrig_deck';
  const perCardAction: EffectAction = batchShuffleTransfer
    ? { ...(pending.thenAction as TransferToDeckAction), shuffle: false }
    : pending.thenAction;
  // 🆕2026-12-13（§5.8 `WXK09-067-E1`・`WX20-079-E1`）＝「それらをシャッフルして**デッキの一番下に**置く」は
  //   置いたカードだけを混ぜて一番下（旧＝一番下に置いたあとデッキ全体をシャッフルしていた）。
  const batchShuffleBottom = batchShuffleTransfer && (pending.thenAction as TransferToDeckAction).position === 'bottom';
  const shuffleBottomOwner = batchShuffleBottom ? ((pending.thenAction as TransferToDeckAction).source.owner === 'opponent' ? 'opponent' : 'self') as Owner : null;
  const deckLenBeforeShuffleBottom = shuffleBottomOwner ? ownerState(shuffleBottomOwner, cur).deck.length : 0;
  // 🆕🔴2026-09-19＝保護で動かなかった札は「処理した札」に数えない（「そうした場合」を成立させない・実機 `v34`）。
  const moveBlockedCards: string[] = [];
  for (const cardNum of selected) {
    // thenActionを単一カードに適用するため、フィルタなしで直接適用
    const result = applyDirectAction(perCardAction, cardNum, cur);
    if (result.done && result.zoneMoveBlocked) moveBlockedCards.push(cardNum);
    if (!result.done) {
      // FIELD_SIGNI_TO_ACCE は「アクセ元→host」の2段選択。外側SEQUENCEの後続
      // （そうした場合のDRAW等）を2段目へ運ぶ。既存actionのresume挙動は変更しない。
      // 🔴2026-12-24＝続きを捨てない（旧＝アクセ以外は、適用がもう1つ選択を挟むと「その後〜」が消えていた）。
      if (pending.continuation) {
        const existing = result.pending.continuation;
        return {
          ...result,
          pending: {
            ...result.pending,
            continuation: existing
              ? ({ type: 'SEQUENCE', steps: [existing, pending.continuation] } as SequenceAction)
              : pending.continuation,
          },
        };
      }
      return result;
    }
    // 🆕2026-12-07（§5.8 レベル1・`WX10-024-E2`）＝適用した処理が確定させた「それ」（`storedTargetCards`）を続きへ持ち越す。
    //   🔴旧＝落としていた＝「対戦相手のシグニ１体を対象とし…【チャーム】にする。このターン…それはアタックできない」で、
    //   付け先を選んだ回（相手のシグニが2体以上）は後段が「対象が確定していない」で空振りしていた。
    cur = { ...cur, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, fieldTrashCostCards: result.fieldTrashCostCards ?? cur.fieldTrashCostCards, trapActivated: result.trapActivated ?? cur.trapActivated, trapSetOwners: result.trapSetOwners ?? cur.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? cur.lastAbilitySource, storedTargetCards: result.storedTargetCards ?? cur.storedTargetCards };
  }
  if (shuffleBottomOwner && selected.length > 0) {
    const stSB = ownerState(shuffleBottomOwner, cur);
    const deckSB = [...stSB.deck.slice(0, deckLenBeforeShuffleBottom), ...shuffle(stSB.deck.slice(deckLenBeforeShuffleBottom))];
    cur = setOwnerState(shuffleBottomOwner, { ...stSB, deck: deckSB }, cur);
  } else if (batchShuffleTransfer && selected.length > 0) {
    const shuffled = execShuffleDeck({ type: 'SHUFFLE_DECK', owner: (pending.thenAction as TransferToDeckAction).source.owner as Owner }, cur);
    cur = { ...cur, ownerState: shuffled.ownerState, otherState: shuffled.otherState, logs: shuffled.logs };
  }
  cur = { ...cur, lastProcessedCards: moveBlockedCards.length ? selected.filter(n => !moveBlockedCards.includes(n)) : selected };
  // selfTrashCost: 「このシグニを場からトラッシュに置いてもよい。そうした場合、それらをバニッシュする」
  // 対象を1体以上選んだ場合のみ、効果元シグニ自身をコストとしてトラッシュする（WX21-052）
  if (chosenCount > 0
      && pending.thenAction.type === 'BANISH'
      && (pending.thenAction as BanishAction).selfTrashCost
      && cur.sourceCardNum
      && fieldSigniStacks(cur.ownerState).some(s => s?.at(-1) === cur.sourceCardNum)) {
    const selfNum = cur.sourceCardNum;
    const removed = removeFromField(selfNum, cur.ownerState);
    cur = addLog({
      ...cur,
      ownerState: { ...removed, trash: [...removed.trash, selfNum] },
      fieldTrashCostCards: [...(cur.fieldTrashCostCards ?? []), selfNum],
    },
      `${cur.cardMap.get(selfNum)?.CardName ?? selfNum}を場からトラッシュに置く`);
  }
  if (pending.continuation) {
    // 🆕🔴**§5.3 `O-530`（2026-09-16）＝集合制約つきの強制選択が `count` 枚に届かなかった回。**
    //   🔴`canAddToSelection` は制約に反する札を**黙って間引く**（`distinct:'level'` で同レベルの2枚目など）ので、
    //     「それぞれレベルの異なるシグニ４枚をデッキの一番下に置く。**そうした場合**、…」が
    //     **3枚しか動いていないのに成功扱い**になり後続が走っていた（`census:traceinv` I3・`WX15-Re15-E1` ほか10効果）。
    //   🔑**部分実行は原文どおり残す**（「可能な限り実行する」）＝落とすのは「そうした場合」だけ。
    //   ⚠**軸は `selectionConstraint` の有無**＝制約が無い強制選択（候補が `count` 体に足りないだけ）は挙動据置
    //     ＝既存の粗ゲート（`execSequence`）と二重にしない。
    //   ⚠`upToCount`／`optional` は `selectOrInteract` が `optional:true` で立てるのでここへ来ない。
    const constrainedShort = !pending.optional
      && pending.selectionConstraint !== undefined
      && chosenCount < pending.count;
    const cont = (pending.optional && selected.length === 0) || constrainedShort || allUnaffected
      ? stripDidItConditional(pending.continuation)
      : pending.continuation;
    //   ⚠**文言は `execSequence` の did-it ゲートと同じ規約に揃える**＝`census:traceinv` の I3 は
    //     ログの失敗語（`なし|できない|不可|スキップ|足りない|未達`）で「失敗後に盤面が動いた」を拾うが、
    //     **ここは「ゲートが正しく働いた」ログ**（動いた差分は原文どおりの部分実行）＝失敗語を入れると
    //     自分の修正で計器が20件太る（実測）。既存の「前段が空振り：…」も同じ理由で失敗語を持たない。
    if (constrainedShort) cur = addLog(cur, '前段が「そうした場合」の枚数に届かない：後続の効果は発生しない');
    if (cont) return executeAction(cont, cur);
  }
  return done(cur);
}

// 「そうした場合」を表す先頭の CONDITIONAL(IS_MY_TURN) を else 側に置き換える
/**
 * `stripDidItConditional` の配置版＝先頭の `SHUFFLE_DECK`（「探して場に出し、デッキをシャッフルする」の後半）は残し、
 * その直後の「そうした場合」（`CONDITIONAL{IS_MY_TURN}`）だけを消費する。それ以外の形は触らない。
 */
function stripLeadingDidItConditional(action: EffectAction): EffectAction | undefined {
  if (action.type !== 'SEQUENCE') return stripDidItConditional(action);
  const steps = action.steps;
  let i = 0;
  while (i < steps.length && steps[i].type === 'SHUFFLE_DECK') i++;
  const c = steps[i];
  if (!(c?.type === 'CONDITIONAL' && (c as ConditionalAction).condition.type === 'IS_MY_TURN')) return action;
  const rest = [...steps.slice(0, i), ...((c as ConditionalAction).else ? [(c as ConditionalAction).else!] : []), ...steps.slice(i + 1)];
  if (rest.length === 0) return undefined;
  return rest.length === 1 ? rest[0] : { type: 'SEQUENCE', steps: rest };
}

function stripDidItConditional(action: EffectAction): EffectAction | undefined {
  if (action.type === 'CONDITIONAL' && action.condition.type === 'IS_MY_TURN') {
    return action.else;
  }
  if (action.type === 'STUB' && action.id === 'INTERNAL_RESOLVE_SPELL_TARGETS') {
    const st = action as unknown as { inner: EffectAction };
    const inner = stripDidItConditional(st.inner);
    return inner ? { ...action, inner } as unknown as EffectAction : undefined;
  }
  if (action.type === 'SEQUENCE' && action.steps.length > 0) {
    const first = action.steps[0];
    if (first?.type === 'CONDITIONAL' && (first as ConditionalAction).condition.type === 'IS_MY_TURN') {
      const firstElse = (first as ConditionalAction).else;
      const rest = [...(firstElse ? [firstElse] : []), ...action.steps.slice(1)];
      if (rest.length === 0) return undefined;
      return rest.length === 1 ? rest[0] : { type: 'SEQUENCE', steps: rest };
    }
  }
  return action;
}

function isDeckPlacementFromSearch(action: EffectAction): boolean {
  if (action.type === 'TRANSFER_TO_DECK') {
    return (action as TransferToDeckAction).source.type === 'DECK_CARD';
  }
  if (action.type !== 'CHOOSE') return false;
  const choices = (action as ChooseAction).choices ?? [];
  return choices.length > 0 && choices.every(choice => isDeckPlacementFromSearch(choice.action));
}

function bindSearchedDeckCards(action: EffectAction, picked: string[]): EffectAction {
  if (action.type === 'TRANSFER_TO_DECK') {
    const transfer = action as TransferToDeckAction;
    return transfer.source.type === 'DECK_CARD' ? { ...transfer, fixedCardNums: [...picked] } : action;
  }
  if (action.type === 'CHOOSE') {
    const choose = action as ChooseAction;
    return { ...choose, choices: choose.choices.map(choice => ({
      ...choice,
      action: bindSearchedDeckCards(choice.action, picked),
    })) };
  }
  return action;
}

// SEARCH: picked[]
function resumeSearchImpl(
  picked: string[],
  pending: PendingInteractionDef & { type: 'SEARCH' },
  ctx: ExecCtx,
): ExecResult {
  picked = picked.slice(0, pending.maxPick);
  if (pending.selectionConstraint) {
    const accepted: string[] = [];
    for (const n of picked) {
      if (canAddToSelection(accepted, n, pending.selectionConstraint, ctx.cardMap)) accepted.push(n);
    }
    picked = accepted;
    // 外部応答でも exact/max を再検証し、不正集合は部分採用せず0枚へ倒す。
    if (!satisfiesSelectionConstraint(picked, pending.selectionConstraint, ctx.cardMap)) picked = [];
  }
  // 🔑`revealRemainder` を持つ SEARCH は「公開した札から選ぶ」形＝公開札はログで名前を出してよい（`logCardLabel`）。
  // 🆕2026-12-05＝原文が「見る」（`revealLookOnly`）の札は見た本人だけの情報＝公開扱いにしない（札名を共有ログに出さない）。
  let cur: ExecCtx = pending.revealRemainder && !pending.revealLookOnly
    ? { ...ctx, publiclyRevealedCards: [...(ctx.publiclyRevealedCards ?? []), ...pending.revealRemainder.cards] }
    : ctx;
  if (picked.length === 0 && pending.thenAction?.type === 'ADD_TO_FIELD' && !pending.handOrField && !pending.handOrEnergy) {
    cur = addLog(cur, notPlacedReason(pending.thenAction as AddToFieldAction, pending.visibleCards, pending.unplaceableCards, cur));
  }
  // §6.4 O-2: 公開元デッキ／残り札の行き先の持ち主。既定 'self'＝従来挙動（live の公開系は全件 self）。
  const dOwner: 'self' | 'opponent' = pending.deckOwner ?? 'self';
  const deckState = (c: ExecCtx) => ownerState(dOwner, c);
  // thenAction 欠落データへの防御: ピックの既定義（手札に加える）にフォールバック
  // （REVEAL_AND_PICK の旧不正キー pickTo:'hand' 形＝then 無しで .type 参照クラッシュしていた）
  if (!pending.thenAction) {
    pending = { ...pending, thenAction: { type: 'ADD_TO_HAND', owner: 'self' } as EffectAction };
  }
  if (pending.opponentChoosesPileToTrash) {
    const revealed = pending.revealRemainder?.cards ?? pending.visibleCards;
    const pickedSet = new Set(picked);
    const remainder = revealed.filter(n => !pickedSet.has(n));
    const resolvePile = (trashCards: string[], handCards: string[]): EffectAction => ({
      type: 'STUB',
      id: 'INTERNAL_RESOLVE_PILES',
      pileTrashCards: trashCards,
      pileHandCards: handCards,
    } as StubAction);
    return needsInteraction({ ...cur, lastProcessedCards: picked }, {
      type: 'CHOOSE',
      count: 1,
      opponentResponds: true,
      options: [
        {
          id: 'face_up',
          label: '表向きの束をトラッシュに置く',
          available: true,
          action: resolvePile(picked, remainder),
        },
        {
          id: 'face_down',
          label: '裏向きの束をトラッシュに置く',
          available: true,
          action: resolvePile(remainder, picked),
        },
      ],
      ...(pending.continuation ? { continuation: pending.continuation } : {}),
    });
  }
  // remainder が 'split_top_bottom'（「好きな枚数をデッキの一番下に置き、残りを一番上に戻す」）のときは
  //   **行き先が対話**になる。ここで即座に動かさず、デッキから抜いたうえで分割UI（G168）を
  //   **continuation の先頭に差し込む**＝ピック処理（thenAction／handOrEnergy／ADD_TO_FIELD の各分岐）が
  //   終わったあとに問う形になる。⚠この書き換えは下の早期 return 分岐より**前**に置く必要がある
  //   （それらは pending.continuation を読んで自分のチェーンを組み立てるため）。タスク12(lix)。
  if (pending.revealRemainder?.position === 'split_top_bottom') {
    const rrSplit = pending.revealRemainder;
    const restSplit = rrSplit.cards.filter(n => !picked.includes(n));
    let sSplit = { ...deckState(cur) };
    const deckSplit = [...sSplit.deck];
    const movedSplit: string[] = [];
    for (const cn of restSplit) { const di = deckSplit.indexOf(cn); if (di >= 0) { deckSplit.splice(di, 1); movedSplit.push(cn); } }
    sSplit = { ...sSplit, deck: deckSplit };
    cur = setOwnerState(dOwner, sSplit, cur);
    // ⚠owner を渡さないと分割UI が **効果オーナーのデッキ**へ戻す（deckOwner:'opponent' で複製バグ）。
    const splitStub: EffectAction = { type: 'STUB', id: 'INTERNAL_SPLIT_REVEALED', revealed: movedSplit, owner: dOwner } as StubAction as EffectAction;
    const contSplit: EffectAction = pending.continuation
      ? { type: 'SEQUENCE', steps: [splitStub, pending.continuation] } as SequenceAction
      : splitStub;
    pending = { ...pending, revealRemainder: undefined, continuation: contSplit };
  }
  // §5.3 `O-51`（2026-08-29）＝`reorder:true`（「残りを**好きな順番で**デッキの一番下／上に置く」）も
  //   行き先が対話になる。位置は確定しているので `split_top_bottom` と同じ手口で並び順だけを問う。
  //   ⚠**2枚以上のときだけ**対話を挟む（1枚以下は選択肢が無い＝下の通常経路がそのまま置く）。
  //   ⚠この書き換えも下の早期 return 分岐より**前**に置く（continuation を読む分岐があるため）。
  if (pending.revealRemainder?.reorder
    && pending.revealRemainder.location === 'deck'
    && pending.revealRemainder.position !== 'split_top_bottom') {
    const rrRe = pending.revealRemainder;
    const restRe = rrRe.cards.filter(n => !picked.includes(n));
    if (restRe.length >= 2) {
      let sRe = { ...deckState(cur) };
      const deckRe = [...sRe.deck];
      const movedRe: string[] = [];
      for (const cn of restRe) { const di = deckRe.indexOf(cn); if (di >= 0) { deckRe.splice(di, 1); movedRe.push(cn); } }
      sRe = { ...sRe, deck: deckRe };
      cur = setOwnerState(dOwner, sRe, cur);
      const reorderStub: EffectAction = { type: 'STUB', id: 'INTERNAL_REORDER_REMAINDER',
        revealed: movedRe, owner: dOwner, value: rrRe.position === 'top' ? 'top' : 'bottom' } as StubAction as EffectAction;
      const contRe: EffectAction = pending.continuation
        ? { type: 'SEQUENCE', steps: [reorderStub, pending.continuation] } as SequenceAction
        : reorderStub;
      pending = { ...pending, revealRemainder: undefined, continuation: contRe };
    }
  }
  // revealRemainder: 公開したがピックしなかった全カード（非対象カード含む）を指定場所へ移す（REVEAL_AND_PICK）。
  //   デッキ非スライス設計＝picked も未pick も公開時点でデッキに残っており、ここで未pick分を先に退避する。
  // 🆕2026-12-04＝**場に出せない札（レベル・リミット超過＝`unplaceableCards`）は出さずに残りと同じ行き先へ**
  //   （公式FAQ `WX18-028`＝宣言したシグニがめくれてもレベルを超えるなら場に出せず、公開した札と一緒にトラッシュ）。
  //   🔴旧＝選んでも出せないまま**デッキに残っていた**（公開した札は他が全部トラッシュへ行くのにその1枚だけ戻る）。
  if (pending.revealRemainder && pending.unplaceableCards?.length && pending.thenAction?.type === 'ADD_TO_FIELD') {
    const unplaceableRR = new Set(pending.unplaceableCards);
    const dropped = picked.filter(n => unplaceableRR.has(n));
    if (dropped.length > 0) {
      picked = picked.filter(n => !unplaceableRR.has(n));
      cur = addLog(cur, `${dropped.map(n => cardOf(cur.cardMap, n)?.CardName ?? n).join('・')}は場に出せない`);
    }
  }
  if (pending.revealRemainder) {
    const rr = pending.revealRemainder;
    const rest = rr.cards.filter(n => !picked.includes(n));
    let s = { ...deckState(cur) };
    let deck = [...s.deck];
    const moved: string[] = [];
    for (const cn of rest) { const di = deck.indexOf(cn); if (di >= 0) { deck.splice(di, 1); moved.push(cn); } }
    // shuffle: 「残りをシャッフルしてデッキの一番下に置く」（PR-370-E2 等）＝置く前に順序をランダム化
    const movedOrdered = rr.shuffle ? shuffle([...moved]) : moved;
    if (rr.location === 'deck') deck = rr.position === 'bottom' ? [...deck, ...movedOrdered] : [...movedOrdered, ...deck];
    s = { ...s, deck,
      ...(rr.location === 'trash' ? { trash: [...s.trash, ...moved] } : {}),
      ...(rr.location === 'energy' ? { energy: [...s.energy, ...moved] } : {}) };
    const destJa = rr.location === 'deck' ? (rr.position === 'bottom' ? 'デッキの一番下' : 'デッキの上') : rr.location === 'trash' ? 'トラッシュ' : 'エナゾーン';
    const movedCtx = setOwnerState(dOwner, s, cur);
    cur = moved.length > 0 ? addLog(movedCtx, `残り${moved.length}枚を${destJa}へ`) : movedCtx;
  }
  // 「探す → シャッフル → 探したカードをデッキ上へ」の順序予約。
  // SEARCH の通常契約は thenAction → afterAction だが、この木の形だけは選択札をデッキに残したまま
  // SHUFFLE_DECK を先に実行し、最後に instanceId で top/second を確定する。先に top へ置いてから
  // シャッフルすると選択札が流れるため（LOOK_PICK_CHAIN の _topReserved と同じ「最後に当てる」設計）。
  if (picked.length > 0
      && pending.afterAction?.type === 'SHUFFLE_DECK'
      && isDeckPlacementFromSearch(pending.thenAction)) {
    const shuffled = executeAction(pending.afterAction, { ...cur, lastProcessedCards: picked });
    if (!shuffled.done) return shuffled;
    cur = {
      ...cur,
      ownerState: shuffled.ownerState,
      otherState: shuffled.otherState,
      logs: shuffled.logs,
      lastProcessedCards: picked,
    };
    if (pending.revealPicked) {
      const names = picked.map(n => cardOf(cur.cardMap, n)?.CardName ?? n).join('・');
      // 🆕`O-537`＝公開した札は以降のログで名前を出してよい（`logCardLabel` が読む）。
      cur = { ...addLog(cur, `${names}を公開`), publiclyRevealedCards: [...(cur.publiclyRevealedCards ?? []), ...picked] };
    }
    if (pending.thenAction.type === 'TRANSFER_TO_DECK') {
      for (const cardNum of picked) {
        const placed = applyDirectAction(pending.thenAction, cardNum, cur);
        if (!placed.done) return placed;
        cur = { ...cur, ownerState: placed.ownerState, otherState: placed.otherState, logs: placed.logs,
          lastProcessedCards: placed.lastProcessedCards ?? picked };
      }
      if (pending.continuation) return executeAction(pending.continuation, cur);
      return done(cur);
    }
    const boundChoice = bindSearchedDeckCards(pending.thenAction, picked);
    const next = pending.continuation
      ? { type: 'SEQUENCE', steps: [boundChoice, pending.continuation] } as SequenceAction
      : boundChoice;
    return executeAction(next, cur);
  }
  if (pending.revealPicked && picked.length > 0) {
    const names = picked.map(n => cardOf(cur.cardMap, n)?.CardName ?? n).join('・');
    cur = { ...addLog(cur, `${names}を公開`), publiclyRevealedCards: [...(cur.publiclyRevealedCards ?? []), ...picked] };
  }
  // handOrField: ピックしたシグニを「手札に加える or 場に出す」の対話選択で処理（「公開し手札に加えるか場に出し」）。
  //   対象カードは pickCount 1（シグニ1枚）＝1回の CHOOSE。余剰（防御）は手札へ。
  if (pending.handOrField && picked.length > 0) {
    const ownerHF = (pending.thenAction as { owner?: Owner }).owner ?? 'self';
    const card = picked[0];
    const hasEmptyHF = ownerState(ownerHF, cur).field.signi.some(z => !z || z.length === 0);
    const contPartsHF: EffectAction[] = [];
    for (const extra of picked.slice(1)) contPartsHF.push({ type: 'STUB', id: 'INTERNAL_PICK_TO_HAND', value: extra } as EffectAction);
    if (pending.afterAction) contPartsHF.push(pending.afterAction);
    if (pending.continuation) contPartsHF.push(pending.continuation);
    const contHF: EffectAction | undefined = contPartsHF.length === 0 ? undefined
      : contPartsHF.length === 1 ? contPartsHF[0] : { type: 'SEQUENCE', steps: contPartsHF } as SequenceAction;
    const optsHF = [
      { id: 'hand', label: '手札に加える', available: true, action: { type: 'STUB', id: 'INTERNAL_PICK_TO_HAND', value: card } as EffectAction },
      { id: 'field', label: pending.handOrFieldAsDown ? 'ダウン状態で場に出す' : '場に出す', available: hasEmptyHF,
        action: { type: 'PLACE_SIGNI_ON_FIELD', owner: ownerHF, cardNums: [card],
          ...(pending.handOrFieldAsDown ? { asDown: true } : {}) } as EffectAction },
    ];
    return needsInteraction(addLog(cur, `${cardOf(cur.cardMap, card)?.CardName ?? card}を手札に加えるか場に出すか選択`), {
      type: 'CHOOSE', options: optsHF, count: 1, ...(contHF ? { continuation: contHF } : {}),
    });
  }
  // handOrEnergy: ピックしたカードを1枚ずつ「手札に加える or エナゾーンに置く」の対話選択で処理
  //   （「白のカードを３枚まで選び、それぞれ手札に加えるかエナゾーンに置き」WXK06-011 等・タスク12(xlvi)(h)）。
  //   handOrField と違い**枚数が複数ありうる**ため、2枚目以降は INTERNAL_HAND_OR_ENERGY で1枚ずつ問い直す。
  if (pending.handOrEnergy && picked.length > 0) {
    const card = picked[0];
    const contPartsHE: EffectAction[] = [];
    if (picked.length > 1) contPartsHE.push({ type: 'STUB', id: 'INTERNAL_HAND_OR_ENERGY', pickQueue: picked.slice(1) } as EffectAction);
    if (pending.afterAction) contPartsHE.push(pending.afterAction);
    if (pending.continuation) contPartsHE.push(pending.continuation);
    const contHE: EffectAction | undefined = contPartsHE.length === 0 ? undefined
      : contPartsHE.length === 1 ? contPartsHE[0] : { type: 'SEQUENCE', steps: contPartsHE } as SequenceAction;
    return needsInteraction(addLog(cur, `${cardOf(cur.cardMap, card)?.CardName ?? card}を手札に加えるかエナゾーンに置くか選択`), {
      type: 'CHOOSE',
      count: 1,
      options: [
        { id: 'hand', label: '手札に加える', available: true, action: { type: 'STUB', id: 'INTERNAL_PICK_TO_HAND', value: card } as EffectAction },
        { id: 'energy', label: 'エナゾーンに置く', available: true, action: { type: 'STUB', id: 'INTERNAL_PICK_TO_ENERGY', value: card } as EffectAction },
      ],
      ...(contHE ? { continuation: contHE } : {}),
    });
  }
  // 【トラップ】設置（LOOK_PICK_CHAIN の then:'trap'・タスク12(xlvi)(g)）: ピックしたカードを1枚ずつ
  //   ゾーン選択の CHOOSE で `field.signi_traps` へ置く。⚠下の applyDirectAction ループは **!done で即 return**
  //   するため、対話を伴うこの処理をそこに載せると外側 continuation（後続ステージ・remainder）が落ちる。
  //   SEQUENCE に積めば execSequence が残りステップを continuation へ繋いでくれる。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'INTERNAL_ASK_TRAP_ZONE' && picked.length > 0) {
    const trapSteps: EffectAction[] = picked.map(
      cn => ({ type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE', value: cn } as StubAction) as EffectAction);
    if (pending.afterAction) trapSteps.push(pending.afterAction);
    if (pending.continuation) trapSteps.push(pending.continuation);
    return executeAction(
      trapSteps.length === 1 ? trapSteps[0] : { type: 'SEQUENCE', steps: trapSteps } as SequenceAction,
      { ...cur, lastProcessedCards: picked },
    );
  }
  // 【シード】設置（LOOK_PICK_CHAIN の then:'seed'）: 選んだ束を既存の複数シード設置ループへ
  // 一度だけ渡す。picked ごとに直接実行すると同じ束をN回設置するため、trap の per-card 展開とは分ける。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'INTERNAL_SEEDS_PLACE_LOOP' && picked.length > 0) {
    const seedSteps: EffectAction[] = [
      { ...(pending.thenAction as StubAction), seedCards: picked } as StubAction,
    ];
    if (pending.afterAction) seedSteps.push(pending.afterAction);
    if (pending.continuation) seedSteps.push(pending.continuation);
    return executeAction(
      seedSteps.length === 1 ? seedSteps[0] : { type: 'SEQUENCE', steps: seedSteps } as SequenceAction,
      { ...cur, lastProcessedCards: picked },
    );
  }
  // 【アクセ】付け（§6.4 O-11）: 探した札を1枚ずつ「どのシグニに付けるか」の選択へ回す。
  // ⚠【トラップ】設置と**同じ理由**でここに置く＝対話を伴うので下の applyDirectAction ループ
  //   （!done で即 return する）に載せると afterAction / continuation が落ちる。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'INTERNAL_ASK_ACCE_HOST' && picked.length > 0) {
    const acceSteps: EffectAction[] = picked.map(
      cn => ({ ...(pending.thenAction as StubAction), value: cn } as StubAction) as EffectAction);
    if (pending.afterAction) acceSteps.push(pending.afterAction);
    if (pending.continuation) acceSteps.push(pending.continuation);
    return executeAction(
      acceSteps.length === 1 ? acceSteps[0] : { type: 'SEQUENCE', steps: acceSteps } as SequenceAction,
      { ...cur, lastProcessedCards: picked },
    );
  }
  // 【マジックボックス】設置: PLACE_MAGIC_BOX は lastProcessedCards[0] を設置札として読む。
  // 下の applyDirectAction ループは picked を引数で渡すだけで lastProcessedCards を設定せず、
  // 対話 pause で早期 return すると afterAction / continuation も落ちるため、SEQUENCE に積んで渡す。
  if (pending.thenAction.type === 'STUB'
      && (pending.thenAction as StubAction).id === 'PLACE_MAGIC_BOX' && picked.length > 0) {
    const magicBoxSteps: EffectAction[] = [pending.thenAction];
    if (pending.afterAction) magicBoxSteps.push(pending.afterAction);
    if (pending.continuation) magicBoxSteps.push(pending.continuation);
    return executeAction(
      magicBoxSteps.length === 1
        ? magicBoxSteps[0]
        : { type: 'SEQUENCE', steps: magicBoxSteps } as SequenceAction,
      { ...cur, lastProcessedCards: picked },
    );
  }
  // 🔴2026-12-24（`WXDi-P10-007-E3`「スペルを**２枚まで**チェックゾーンに置き」）＝選んだ束を**1回で**渡す。下のループは1枚ずつ呼ぶので、
  //   旧は1枚目だけを置いて使い、2枚目はデッキへ戻っていた。0枚でも「残りをデッキに加えてシャッフル」は行う。
  //   `PLACE_FACEDOWN_SIGNI`＝ゾーンの選択と残りの並べ替えを自分で問うので同じ道を通す。
  if (pending.thenAction.type === 'STUB' && ['CHECK_ZONE_FREE_CAST', 'PLACE_FACEDOWN_SIGNI'].includes((pending.thenAction as StubAction).id)) {
    const czfcSteps = [pending.thenAction, pending.afterAction, pending.continuation].filter((x): x is EffectAction => !!x);
    return executeAction(czfcSteps.length === 1 ? czfcSteps[0] : { type: 'SEQUENCE', steps: czfcSteps } as SequenceAction,
      { ...cur, lastProcessedCards: picked });
  }
  // ADD_TO_FIELD（場に出す）: 複数枚を1枚ずつゾーン選択でチェーン配置（途中で消失しないように）。
  // afterAction（シャッフル等）と外側 continuation は全配置後に実行する。
  if (pending.thenAction.type === 'ADD_TO_FIELD' && picked.length > 0) {
    cur = { ...cur, lastProcessedCards: picked };
    const afterParts: EffectAction[] = [];
    if (pending.afterAction) afterParts.push(pending.afterAction);
    if (pending.continuation) afterParts.push(pending.continuation);
    const after: EffectAction | undefined = afterParts.length === 0 ? undefined
      : afterParts.length === 1 ? afterParts[0]
      : ({ type: 'SEQUENCE', steps: afterParts } as SequenceAction);
    const placeAll: import('../types/effects').PlaceSigniOnFieldAction = {
      type: 'PLACE_SIGNI_ON_FIELD',
      owner: (pending.thenAction as AddToFieldAction).owner,
      cardNums: picked,
      ...((pending.thenAction as AddToFieldAction).asDown ? { asDown: true } : {}),
      ...((pending.thenAction as AddToFieldAction).abilitiesRemoved ? { abilitiesRemoved: true } : {}),
      ...((pending.thenAction as AddToFieldAction).ignoreRise ? { ignoreRise: true } : {}),
      ...((pending.thenAction as AddToFieldAction).gateZoneOnly ? { gateZoneOnly: true } : {}),
      ...(after ? { afterAction: after } : {}),
      ...(pending.lastProcessedCardsAfter ? { lastProcessedCardsAfter: pending.lastProcessedCardsAfter } : {}),
      // §6.4 O-2: 「対戦相手は…場に出し」＝公開札を選んだ相手が**ゾーンも選ぶ**。
      ...(pending.opponentResponds ? { opponentSelectsZone: true } : {}),
    };
    return execPlaceSigniOnField(placeAll, cur);
  }
  for (const id of picked) {
    const result = applyDirectAction(pending.thenAction, id, cur);
    if (!result.done) return result;
    cur = { ...cur, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, fieldTrashCostCards: result.fieldTrashCostCards ?? cur.fieldTrashCostCards, trapActivated: result.trapActivated ?? cur.trapActivated, trapSetOwners: result.trapSetOwners ?? cur.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? cur.lastAbilitySource };
  }
  // EVEAL_PICK_HAND_SHUFFLE_BOTTOM
   if (pending.restDest) {
    const remaining = pending.visibleCards.filter(n => !picked.includes(n));
    let logMsg = '';
    // 'deck_top'＝残りはデッキ上に留めるだけ（公開はデッキ上から行うので移動不要）。
    if (pending.restDest === 'deck_top') {
      if (remaining.length > 0) cur = addLog(cur, '残りをデッキ上へ戻す');
    } else
    for (const cardNum of remaining) {
      const st = deckState(cur);
      const di = st.deck.indexOf(cardNum);
      if (di < 0) continue;
      const newDeck = [...st.deck];
      newDeck.splice(di, 1);
      if (pending.restDest === 'deck_bottom') {
        newDeck.push(cardNum);
        cur = setOwnerState(dOwner, { ...st, deck: newDeck }, cur);
        logMsg = '残りをデッキ下へ';
      } else if (pending.restDest === 'trash') {
        cur = setOwnerState(dOwner, { ...st, deck: newDeck, trash: [...st.trash, cardNum] }, cur);
        logMsg = '残りをトラッシュへ';
      } else if (pending.restDest === 'energy') {
        cur = setOwnerState(dOwner, { ...st, deck: newDeck, energy: [...st.energy, cardNum] }, cur);
        logMsg = '残りをエナゾーンへ';
      }
    }
    if (logMsg && remaining.length > 0) cur = addLog(cur, logMsg);
  }
  cur = { ...cur, lastProcessedCards: pending.lastProcessedCardsAfter ?? picked };
  if (pending.afterAction) {
    const r = executeAction(pending.afterAction, cur);
    if (!r.done) return r;
    cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs, lastProcessedCards: r.lastProcessedCards };
  }
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

// CHOOSE: choiceId export
function resumeChooseImpl(
  choiceId: string | string[], // 単一IDまたは複数ID（multiSelect/upTo対応）
  pending: PendingInteractionDef & { type: 'CHOOSE' },
  ctx: ExecCtx,
): ExecResult {
  const ids = Array.isArray(choiceId) ? choiceId : [choiceId];
  // 🆕§5.3 `O-353` Part B＝namePool の CHOOSE は option ID ではなく宣言したカード名そのものを返す。
  // 🔴空文字・未知名は continuation も動かさず fail-closed。pending に全カード名を永続化しないための専用経路。
  if (pending.namePool && !pending.options.some(o => o.id === ids[0])) {
    const declaredName = ids.length === 1 ? ids[0] : '';
    const knownName = declaredName.length > 0
      && [...ctx.cardMap.values()].some(card => card.CardName === declaredName);
    if (!knownName) return done(ctx);
    // 既存枝へ合流させ、ネスト対話と外側 continuation の合成規約を一箇所に保つ。
    return resumeChoose(declaredName, {
      ...pending,
      namePool: undefined,
      options: [{
        id: declaredName, label: declaredName, available: true,
        action: { type: 'STUB', id: 'INTERNAL_DECLARE_CARD_NAME', value: declaredName } as import('../types/effects').StubAction,
      }],
    }, ctx);
  }
  // 🆕2026-12-16＝数字の入力（`numberInput`）＝画面は `numin_<数>` を送る。`action`（`value` を持つ STUB）の `value` を入力した数にする。
  //   🔴範囲外・数字でないものは範囲へ丸める（入力欄の外から来た値で宣言を壊さない）。
  if (pending.numberInput && ids.length === 1 && /^numin_-?\d+$/.test(ids[0])) {
    const ni = pending.numberInput;
    const n = Math.max(ni.min, Math.min(ni.max, parseInt(ids[0].slice('numin_'.length), 10)));
    return resumeChoose(ids[0], {
      ...pending, numberInput: undefined,
      options: [{ id: ids[0], label: `${n}を宣言`, available: true, action: { ...(ni.action as import('../types/effects').StubAction), value: n } as EffectAction }],
    }, ctx);
  }
  const opts = ids.map(id => pending.options.find(o => o.id === id)).filter((o): o is NonNullable<typeof o> => !!o);
  if (opts.length === 0) {
    // upTo=true で0個選択した場合（スキップ相当）
    if (pending.continuation) {
      return executeAction(pending.continuation, ctx);
    }
    return done(ctx);
  }
  // 複数選択時はSEQUENCEとして実行
  const declareSplit = (act: EffectAction, idx: number): [EffectAction[], EffectAction[]] => {
    const sq = act as import('../types/effects').SequenceAction;
    // 🆕2026-12-21 §5.3 `O-601`（RULES `R-104`）＝「対象とし」で始まるモードは、全モードの処理の前に対象を宣言する（1つだけ選んだら同じ結果＝そのまま）。
    if (sq.type === 'SEQUENCE' && sq.declareFirstTarget) {
      const inner: EffectAction = sq.steps.length === 1 ? sq.steps[0] : { type: 'SEQUENCE', steps: sq.steps } as import('../types/effects').SequenceAction;
      // 1つだけ選んだら同じ結果＝そのまま。ただしスペルの使用時に宣言していれば（`O-602`）その対象で行う。
      if (opts.length === 1 && !ctx.ownerState.declared_mode_targets?.[String(idx)]) return [[], [inner]];
      return [[{ type: 'STUB', id: 'INTERNAL_DECLARE_MODE_TARGET', modeSlot: String(idx), modeInner: inner } as unknown as EffectAction],
        [{ type: 'STUB', id: 'INTERNAL_PREANSWERED_MODE_TARGET', modeSlot: String(idx), modeInner: inner } as unknown as EffectAction]];
    }
    return [[], [act]];
  };
  const combinedAction: import('../types/effects').EffectAction = opts.length === 1
    ? declareSplit(opts[0].action, 0)[1][0]
    : ({ type: 'SEQUENCE', steps: [...opts.flatMap((o, i) => declareSplit(o.action, i)[0]), ...opts.flatMap((o, i) => declareSplit(o.action, i)[1])] } as import('../types/effects').SequenceAction);
  const result = executeAction(combinedAction, ctx);
  if (!result.done) {
    // ネストしたインタラクション（SELECT_TARGET 等）の continuation に外側の continuation を合成
    if (pending.continuation) {
      const existing = result.pending.continuation;
      result.pending = {
        ...result.pending,
        continuation: existing
          ? ({ type: 'SEQUENCE', steps: [existing, restoreAbilitySource(result, ctx, pending.continuation)] } as import('../types/effects').SequenceAction)
          : restoreAbilitySource(result, ctx, pending.continuation),
      };
    }
    return result;
  }
  if (pending.continuation) {
    // 🆕🔴**§5.3 `O-391`(b)（2026-09-15）＝「そうしない」を選んだら「そうした場合」ごと落とす。**
    //   `SELECT_TARGET{optional}` は `resumeSelectTarget` が 0体選択で `stripDidItConditional` を呼ぶが、
    //   **CHOOSE で do/skip を問う任意アクション**（キーをルリグトラッシュへ／ライフを手札へ／
    //   【トラップ】を発動／シグニを別ゾーンへ…）には同じ道が無く、**辞退しても帰結が走っていた**。
    //   ⇒ 辞退枝に `declines` を立てておけば、ここで同じ契約が通る。
    const declined = opts.length > 0 && opts.every(o => o.declines === true);
    const cont = declined ? stripDidItConditional(pending.continuation) : pending.continuation;
    if (!cont) return result;
    // 選択したアクションが処理したシグニ（公開/場出し等）を continuation の「その後、そのシグニより…」が参照できるよう lastProcessedCards を継承
    const lastProcessedCount = result.lastProcessedCards !== ctx.lastProcessedCards
      ? undefined
      : result.lastProcessedCount;
    return executeAction(cont, { ...ctx, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, lastProcessedCards: result.lastProcessedCards, lastProcessedCount, storedTargetCards: result.storedTargetCards ?? ctx.storedTargetCards, fieldTrashCostCards: result.fieldTrashCostCards ?? ctx.fieldTrashCostCards, trapActivated: result.trapActivated ?? ctx.trapActivated, trapSetOwners: result.trapSetOwners ?? ctx.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? ctx.lastAbilitySource });
  }
  return result;
}

// OPTIONAL_COST: 任意コスト付き効果の発動/スキップ選択後の処理
// choiceId='pay': energyNums 分のエナを支払い効果発動、'skip': スキップ
function resumeOptionalCostImpl(
  choiceId: string,
  energyNums: string[],
  pending: PendingInteractionDef & { type: 'CHOOSE' },
  ctx: ExecCtx,
): ExecResult {
  const noopAction: SequenceAction = { type: 'SEQUENCE', steps: [] };
  const skipOpt = pending.options.find(o => o.id === 'skip');
  const payOpt  = pending.options.find(o => o.id === choiceId);

  if (choiceId === 'skip' || !payOpt) {
    // スキップ: スキップアクション → continuation
    const result = executeAction(skipOpt?.action ?? noopAction, ctx);
    if (!result.done) return result;
    if (pending.continuation) {
      return executeAction(pending.continuation, { ...ctx, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, fieldTrashCostCards: result.fieldTrashCostCards ?? ctx.fieldTrashCostCards, trapActivated: result.trapActivated ?? ctx.trapActivated, trapSetOwners: result.trapSetOwners ?? ctx.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? ctx.lastAbilitySource });
    }
    return result;
  }

  // :
     const costColors = [...(payOpt?.costColors ?? [])];
  const slotAt = assignEnergyToSlots(energyNums.map(n => enaCostColor(cardOf(ctx.cardMap, n))), costColors);
  if (!slotAt) return done(addLog(ctx, energyNums.length < costColors.length ? 'コスト支払いエラー: エナ不足' : 'コスト支払いエラー: 色が合わない'));

  const newEnergy = ctx.ownerState.energy.filter(n => !energyNums.includes(n));
  const newTrash  = [...ctx.ownerState.trash, ...energyNums];
  const coinCost = payOpt?.coinCost ?? 0;
  if (coinCost > 0 && (ctx.ownerState.coins ?? 0) < coinCost) {
    return done(addLog(ctx, `コスト支払いエラー: コイン不足`));
  }
  const newCoins = Math.max(0, (ctx.ownerState.coins ?? 0) - coinCost);
  // 🆕§5.3 `O-555`(i)（2026-12-01）＝任意コストで払ったエナの色も記録する（`COST_ENERGY_TRASHED_COLOR(_COUNT)` が読む）。
  //   旧＝`execTrash{asCost}` の2経路だけが書いていて、選択肢に付いたエナ支払い（ここ）は色を残さなかった。
  //   【マルチエナ】は支払った枠の色、《無》なら好きな1色（'*'）。
  const paidColorsOC = energyNums.flatMap((n, i) => {
    const card = cardOf(ctx.cardMap, n);
    if (enaCostColor(card) !== '白赤青緑黒' || card?.Color === '白赤青緑黒') return splitColors(card?.Color);
    const slot = costColors[slotAt[i]];
    return costSlotIsAny(slot) ? ['*'] : [slot.split('|')[0]];
  });
  const cur = addLog(
    { ...ctx, ownerState: { ...ctx.ownerState, energy: newEnergy, trash: newTrash, coins: newCoins,
      ...(paidColorsOC.length ? { last_cost_energy_trash_colors: [...(ctx.ownerState.last_cost_energy_trash_colors ?? []), ...paidColorsOC] } : {}) } },
    `コスト支払い: ${[...(payOpt?.costColors ?? []).map(c => `《${c}》`), ...(coinCost > 0 ? [`《コイン》×${coinCost}`] : [])].join('')}`,
  );

  const result = executeAction(payOpt?.action ?? noopAction, cur);
  if (!result.done) {
    // continuationをresult.pendingに付け足す
    if (pending.continuation) {
      const rest = restoreAbilitySource(result, ctx, pending.continuation);
      const merged: EffectAction = result.pending.continuation
        ? { type: 'SEQUENCE', steps: [result.pending.continuation, rest] } as SequenceAction
        : rest;
      return { ...result, pending: { ...result.pending, continuation: merged } };
    }
    return result;
  }
  if (pending.continuation) {
    // lastProcessedCards を継承（支払い後の効果が公開/場出し等したシグニを「その後、そのシグニより…」で参照する。WXK10-031）
    return executeAction(pending.continuation, { ...cur, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, lastProcessedCards: result.lastProcessedCards, storedTargetCards: result.storedTargetCards ?? cur.storedTargetCards, fieldTrashCostCards: result.fieldTrashCostCards ?? cur.fieldTrashCostCards, trapActivated: result.trapActivated ?? cur.trapActivated, trapSetOwners: result.trapSetOwners ?? cur.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? cur.lastAbilitySource });
  }
  return result;
}

// OPPONENT_PAY_OPTIONAL: // pay therState skip export
function resumeOpponentPayOptionalImpl(
  choiceId: string,
  energyNums: string[], // 対戦相手が選択したエナカードのCardNum
  pending: PendingInteractionDef & { type: 'CHOOSE' },
  ctx: ExecCtx,
): ExecResult {
  const noopAction: SequenceAction = { type: 'SEQUENCE', steps: [] };
  const payOpt  = pending.options.find(o => o.id === 'pay');
  const skipOpt = pending.options.find(o => o.id === 'skip');

  if (choiceId !== 'pay') {
    // 対戦相手が支払わない → 効果発動
    const selectedOpt = pending.options.find(o => o.id === choiceId);
    const result = executeAction(selectedOpt?.action ?? skipOpt?.action ?? noopAction, ctx);
    if (!result.done) {
      if (pending.continuation) {
        const merged: EffectAction = result.pending.continuation
          ? { type: 'SEQUENCE', steps: [result.pending.continuation, restoreAbilitySource(result, ctx, pending.continuation)] } as SequenceAction
          : restoreAbilitySource(result, ctx, pending.continuation);
        return { ...result, pending: { ...result.pending, continuation: merged } };
      }
      return result;
    }
    if (pending.continuation) {
      return executeAction(pending.continuation, { ...ctx, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs, fieldTrashCostCards: result.fieldTrashCostCards ?? ctx.fieldTrashCostCards, trapActivated: result.trapActivated ?? ctx.trapActivated, trapSetOwners: result.trapSetOwners ?? ctx.trapSetOwners, lastAbilitySource: result.lastAbilitySource ?? ctx.lastAbilitySource });
    }
    return result;
  }

  //  otherState
   const costColors = [...(payOpt?.costColors ?? [])];
  if (!assignEnergyToSlots(energyNums.map(n => enaCostColor(cardOf(ctx.cardMap, n))), costColors)) {
    return done(addLog(ctx, energyNums.length < costColors.length ? 'コスト支払いエラー: エナ不足' : 'コスト支払いエラー: 色が合わない'));
  }

  const newOppEnergy = ctx.otherState.energy.filter(n => !energyNums.includes(n));
  const newOppTrash  = [...ctx.otherState.trash, ...energyNums];
  const cur = addLog(
    { ...ctx, otherState: { ...ctx.otherState, energy: newOppEnergy, trash: newOppTrash } },
    `コスト支払い: ${(payOpt?.costColors ?? []).map(c => `《${c}》`).join('')}`,
  );
  // 🔴**支払い枝のアクションを実行する**（§3 (cxxvii)・続き475d）。
  //   `thenOnPay`（原文「〈コスト〉を支払ってもよい。**そうした場合**、X」）のとき、帰結 X は
  //   `payOpt.action` に入っている（`effectExecutor.ts:4157` の `payBranch`）。
  //   従来ここはエナを引くだけで `payOpt.action` を**一度も実行していなかった**ため、
  //   **エナ払いの `thenOnPay` 効果は帰結が丸ごと落ちて**いた（実測＝`SPDi43-06-E1` は
  //   CPU がコストを払ったのにアタックが無効にならずライフが減った）。
  //   ⚠既定極性（回避ゲート）の pay 枝は `noopAction` なので実行しても無害＝両極性で同じ形になる。
  //   ⚠`choiceId !== 'pay'`（discard/energyTrash 等）は上の分岐が既に `selectedOpt.action` を
  //     実行しており、**エナ払い枝だけが取り残されていた**。
  const paid = payOpt?.action ? executeAction(payOpt.action, cur) : done(cur);
  if (!paid.done) {
    if (pending.continuation) {
      const merged: EffectAction = paid.pending.continuation
        ? { type: 'SEQUENCE', steps: [paid.pending.continuation, restoreAbilitySource(paid, ctx, pending.continuation)] } as SequenceAction
        : restoreAbilitySource(paid, ctx, pending.continuation);
      return { ...paid, pending: { ...paid.pending, continuation: merged } };
    }
    return paid;
  }
  if (pending.continuation) {
    return executeAction(pending.continuation, {
      ...cur, ownerState: paid.ownerState, otherState: paid.otherState, logs: paid.logs,
      fieldTrashCostCards: paid.fieldTrashCostCards ?? cur.fieldTrashCostCards,
      trapActivated: paid.trapActivated ?? cur.trapActivated,
      trapSetOwners: paid.trapSetOwners ?? cur.trapSetOwners, lastAbilitySource: paid.lastAbilitySource ?? cur.lastAbilitySource,
    });
  }
  return paid;
}

// LOOK_AND_REORDER: reordered[] =export
function resumeLookAndReorderImpl(
  reordered: string[],
  trashed: string[],
  pending: PendingInteractionDef & { type: 'LOOK_AND_REORDER' },
  ctx: ExecCtx,
  bottomCards: string[] = [],
): ExecResult {
  // 🆕§5.3 `O-150`＝`reorder:false` の効果ではクライアントが返した並びを**採らない**（fail-closed）。
  // 🔴UI を直すだけでは足りない＝ここが無条件に `reordered` を信じていたので、
  //   細工されたリクエストや別クライアントの実装差でそのまま並べ替えが通っていた。
  //   ⚠**トラッシュ／上下の振り分けはプレイヤーの選択として残す**（reorder とは別の可否）。
  const orderSource = pending.reorder === false ? pending.cards : reordered;
  // 🆕**§5.3 `O-484`（2026-09-16）＝トラッシュ枚数の上限・下限を engine でも強制する。**
  // 🔴UI を直すだけでは足りない（`reorder` と同じ理由）＝**CPU の自動応答は常に「トラッシュ0枚」**を
  //   返すので、強制（「その中から１枚をトラッシュに置き」）が CPU 側だけ無視される。
  // ⚠下限に足りないときは**末尾（戻すときに一番後ろ）から**補う（人間の UI は確定を押せないのでここには来ない）。
  const trashCap = pending.trashCount !== undefined
    ? Math.min(pending.trashCount, orderSource.length) : undefined;
  let trashedFixed = trashed;
  if (trashCap !== undefined) {
    trashedFixed = trashed.slice(0, trashCap);
    if (!pending.trashUpTo && trashedFixed.length < trashCap) {
      const fill = orderSource.filter(n => !trashedFixed.includes(n)).slice(-(trashCap - trashedFixed.length));
      trashedFixed = [...trashedFixed, ...fill];
    }
  }
  trashed = trashedFixed;
  const keepRaw = orderSource.filter(n => !trashed.includes(n));
  const keep = pending.shuffle ? shuffle(keepRaw) : keepRaw;
  const destOwner = pending.destOwner;
  const state = ownerState(destOwner, ctx);
  let newS: PlayerState;
  if (pending.destLocation === 'life') {
    newS = { ...state, life_cloth: [...state.life_cloth, ...keep], trash: [...state.trash, ...trashed] };
  } else if (pending.destPosition === 'top') {
    newS = { ...state, deck: [...keep, ...state.deck], trash: [...state.trash, ...trashed] };
  } else if (pending.destPosition === 'bottom') {
    newS = { ...state, deck: [...state.deck, ...keep], trash: [...state.trash, ...trashed] };
  } else if (pending.destPosition === 'first_top_rest_bottom') {
    // 1枚目→デッキトップ、残り→デッキ下
    const [firstCard, ...restCards] = keep;
    newS = { ...state, deck: [...(firstCard ? [firstCard] : []), ...state.deck, ...restCards], trash: [...state.trash, ...trashed] };
  } else if (pending.destPosition === 'split_top_bottom') {
    // 好きな枚数を一番上へ、残りを一番下へ（各群は reordered の並び順を維持）。G168
    const topGroup = keep.filter(n => !bottomCards.includes(n));
    const bottomGroup = keep.filter(n => bottomCards.includes(n));
    newS = { ...state, deck: [...topGroup, ...state.deck, ...bottomGroup], trash: [...state.trash, ...trashed] };
  } else {
    newS = { ...state, deck: [...keep, ...state.deck], trash: [...state.trash, ...trashed] };
  }
  // 見た/公開したカード（reordered＝全閲覧カード）を lastProcessedCards に記録する。後続の
  //   「この方法で公開されたN枚/すべて〜の場合」（LAST_PROCESSED_COUNT_GTE/ALL_MATCH/MATCHES）が参照する。
  //   ⚠現状 parser は公開(private:false)の LOOK_AND_REORDER 前段のみ条件を emit する（呼び出し側 prevRecords）。
  // §5.3 `O-51`＝`keepLastProcessed` のときは直前のピック結果を持ち越す（上のコメント参照）。
  const cur = {
    // 🆕2026-12-05（`WX05-010-E1`）＝ライフクロスを見る効果でも「デッキを並べ替え」と出ていた。
    // 🆕2026-12-06（`WX13-032-E2`）＝並べ替えない公開（`reorder:false`・公開）は「〜を公開」と出す（🔴旧＝「デッキを並べ替え」）。
    ...addLog(setOwnerState(destOwner, newS, ctx), pending.reorder === false && !pending.private && trashed.length === 0 && pending.destPosition === 'top'
      ? `${pending.destLocation === 'life' ? 'ライフクロス' : 'デッキ'}の一番上を公開：${reordered.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}`
      : `${pending.destLocation === 'life' ? 'ライフクロス' : 'デッキ'}を並べ替え${trashed.length > 0 ? `（${trashed.length}枚をトラッシュへ）` : ''}`),
    lastProcessedCards: pending.keepLastProcessed
      ? ctx.lastProcessedCards
      : (pending.destLocation === 'life' ? trashed : reordered),
    lastLookTrashedCards: trashed,
  };
  if (pending.revealTopAfterReorder) {
    const revealState = ownerState(destOwner, cur);
    const revealed = revealState.deck.slice(0, 1);
    const levelSum = revealed.reduce((sum, num) => {
      const card = cardOf(ctx.cardMap, num);
      if (!isSigniCard(card)) return sum;
      const level = parseInt(card.Level ?? '', 10);
      return sum + (Number.isNaN(level) ? 0 : level);
    }, 0);
    const withReveal = setOwnerState(destOwner, {
      ...revealState,
      last_revealed_signi_level_sum: levelSum,
      last_revealed_deck_cards: revealed,
    }, cur);
    const revealedCtx = {
      ...addLog(withReveal, `デッキの一番上を公開：${revealedNamesLog(revealed, ctx)}`),
      lastProcessedCards: revealed,
    };
    if (pending.continuation) return executeAction(pending.continuation, revealedCtx);
    return done(revealedCtx);
  }
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

// SELECT_ZONE: プレイヤーが選んだゾーン番号にカードを配置する
// REVEAL_CARDS: 閲覧専用モーダル（公開を確認したら continuation を実行するだけ。状態変更なし）
function resumeRevealCardsImpl(
  pending: PendingInteractionDef & { type: 'REVEAL_CARDS' },
  ctx: ExecCtx,
): ExecResult {
  if (pending.continuation) return executeAction(pending.continuation, ctx);
  return done(ctx);
}

function resumeSelectZoneImpl(
  zoneIndex: number,
  pending: PendingInteractionDef & { type: 'SELECT_ZONE' },
  ctx: ExecCtx,
): ExecResult {
  const state = ownerState(pending.owner, ctx);
  const signi = [...state.field.signi] as (string[] | null)[];
  // 🆕2026-12-21＝選べないゾーン（《ギロッポン》の正面以外）は選び直し。
  if (pending.allowedZones && !pending.allowedZones.includes(zoneIndex) && !(signi[zoneIndex]?.length)) return needsInteraction(ctx, pending);
  if (signi[zoneIndex] && (signi[zoneIndex]?.length ?? 0) > 0) {
    // 選択ゾーンが埋まっている: cardNumはexecAddToFieldで既にデッキから除去済みのため、
    // そのまま終了するとカードが消失する → デッキトップに戻す
    const restored: PlayerState = { ...state, deck: [pending.cardNum, ...state.deck] };
    return done(addLog(setOwnerState(pending.owner, restored, ctx),
      `ゾーンが埋まっているため${ctx.cardMap.get(pending.cardNum)?.CardName ?? pending.cardNum}をデッキに戻す`));
  }
  signi[zoneIndex] = [pending.cardNum];
  const newS: PlayerState = markPlacedAbilitiesRemoved(
    recordPlacedBySource(recordNonHandPlacement({ ...state, field: { ...state.field, signi },
      signi_played_from_deck: [...(state.signi_played_from_deck ?? []), pending.cardNum] }, pending.cardNum), pending.cardNum, ctx.sourceCardNum),
    pending.cardNum,
    pending.abilitiesRemoved,
  );
  const cur = addLog(setOwnerState(pending.owner, newS, ctx),
    `${ctx.cardMap.get(pending.cardNum)?.CardName ?? pending.cardNum}を場に出す`);
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

// SELECT_SIGNI_ZONE: トラッシュ/エナ/手札などから場に出す際のゾーン選択（デッキ戻し不要）
function resumeSelectSigniZoneImpl(
  zoneIndex: number,
  pending: PendingInteractionDef & { type: 'SELECT_SIGNI_ZONE' },
  ctx: ExecCtx,
): ExecResult {
  const state = ownerState(pending.owner, ctx);
  const signi = [...state.field.signi] as (string[] | null)[];
  // 🆕2026-12-04＝【ライズ】は条件を満たすシグニの上（`riseOnto`）にだけ置ける。
  // 🆕2026-12-05 §5.3 `O-584`＝複合条件のライズ（2〜3体の上・材料を重ねる・空きゾーン＋材料）は続きの選択へ。
  const riseReqZ = pending.riseOnto ? riseRequirementOfCard(pending.cardNum, ctx.cardMap) : 'none';
  const riseComplexZ = !!riseReqZ && riseReqZ !== 'none' && !isSimpleRise(riseReqZ);
  if (pending.riseOnto) {
    const wantEmpty = riseComplexZ && (riseReqZ as RiseRequirement).base.kind === 'empty';
    if (!pending.riseOnto.includes(zoneIndex) || (wantEmpty ? !!signi[zoneIndex]?.length : !signi[zoneIndex]?.length)) return needsInteraction(ctx, pending);
    if (riseComplexZ) return continueRiseEffectPlacement({ p: pending, zone: zoneIndex, materials: [], group: 0 }, ctx);
  } else if ((signi[zoneIndex] && (signi[zoneIndex]?.length ?? 0) > 0) || (pending.allowedZones && !pending.allowedZones.includes(zoneIndex))) {
    // 選択ゾーンが埋まっている／選べないゾーン（《ギロッポン》の正面以外）: 再選択を促す
    return needsInteraction(ctx, pending);
  }
  if (!pending.riseOnto) signi[zoneIndex] = [pending.cardNum];
  return finishSigniZonePlacement(pending.riseOnto ? placeRiseOnto(state, zoneIndex, pending.cardNum)
    : { ...state, field: { ...state.field, signi } }, zoneIndex, pending, ctx);
}

/** ゾーン選択で場に出した後の記録とログ・続き（`resumeSelectSigniZone` と複合ライズの配置が共有）。 */
function finishSigniZonePlacement(
  placedState: PlayerState, zoneIndex: number, pending: PendingInteractionDef & { type: 'SELECT_SIGNI_ZONE' }, ctx: ExecCtx,
): ExecResult {
  let newS: PlayerState = recordPlacedBySource(placedState, pending.cardNum, ctx.sourceCardNum);
  if (pending.fromNonHand) newS = recordNonHandPlacement(newS, pending.cardNum);
  newS = markPlacedAbilitiesRemoved(newS, pending.cardNum, pending.abilitiesRemoved);
  // 一時レゾナ（`WX07-050`／`WX16-Re18`）＝ゾーン選択の pause を跨いで「置いたレゾナ」を残す。
  if (pending.recordSummonedResona) {
    newS = { ...newS, last_summoned_resonas: [...(newS.last_summoned_resonas ?? []), pending.cardNum] };
  }
  if (pending.asDown) {
    const newDown = [...(newS.field.signi_down ?? [false, false, false])] as boolean[];
    newDown[zoneIndex] = true;
    newS = { ...newS, field: { ...newS.field, signi_down: newDown } };
  }
  let cur = addLog(setOwnerState(pending.owner, newS, ctx),
    `${ctx.cardMap.get(pending.cardNum)?.CardName ?? pending.cardNum}をゾーン${zoneIndex + 1}に${pending.riseOnto ? 'ライズして' : ''}場に出す`);
  // REVEAL_UNTIL_TO_FIELD 等：ゾーン選択を跨いで「場に出したシグニ」を維持（【出】発火の追跡用）。
  if (pending.placedSoFar !== undefined) {
    cur = { ...cur, lastProcessedCards: [...pending.placedSoFar, pending.cardNum] };
  }
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

/** 複合ライズの配置の途中経過（選択の pause を跨いで `INTERNAL_RISE_EFFECT_PLACE` の value に載せる）。 */
interface RiseEffectProgress {
  p: PendingInteractionDef & { type: 'SELECT_SIGNI_ZONE' };
  zone: number;
  /** 下に置く場のシグニのゾーン（配置先を含む）。未定＝まだ選んでいない。 */
  fieldZones?: number[];
  /** 下に重ねる材料（選んだ順）。 */
  materials: string[];
  /** 次に選ぶ材料の枠。 */
  group: number;
}

/**
 * 🆕2026-12-05 §5.3 `O-584`＝**効果で複合条件のライズを場に出す続き**＝配置先は選んである。
 *   ①場のシグニ2体の上（組が複数あれば、もう1体を選ぶ）②材料の枠ごとにトラッシュ／エナのカードを選ぶ ③積む。
 *   候補がちょうど決まるときは聞かない（手札からのライズの画面と同じ判定＝`riseSummon.ts`）。
 */
function continueRiseEffectPlacement(prog: RiseEffectProgress, ctx: ExecCtx): ExecResult {
  const { p, zone } = prog;
  const req = riseRequirementOfCard(p.cardNum, ctx.cardMap);
  const state = ownerState(p.owner, ctx);
  const name = cardOf(ctx.cardMap, p.cardNum)?.CardName ?? p.cardNum;
  // 置けなくなった（選択の間に盤面は変わらないので通常は起きない）＝出すカードはトラッシュへ（消失させない）。
  const giveUp = (): ExecResult => {
    const cur = addLog(setOwnerState(p.owner, { ...state, trash: [...state.trash, p.cardNum] }, ctx), `ライズの条件を満たせないため${name}を場に出せない`);
    return p.continuation ? executeAction(p.continuation, cur) : done(cur);
  };
  if (!req || req === 'none') return giveUp();
  const stub = (next: RiseEffectProgress): EffectAction => ({ type: 'STUB', id: 'INTERNAL_RISE_EFFECT_PLACE', value: JSON.stringify(next) } as StubAction as EffectAction);
  const responds = p.opponentResponds ? { opponentResponds: true } : {};
  if (!prog.fieldZones) {
    if (req.base.kind === 'field' && riseFieldTotal(req.base) >= 2) {
      const sets = riseFieldSetsWith(state, req, zone, ctx.cardMap);
      if (sets.length === 0) return giveUp();
      if (sets.length === 1) return continueRiseEffectPlacement({ ...prog, fieldZones: sets[0] }, ctx);
      const others = [...new Set(sets.flatMap(zs => zs.filter(z => z !== zone)))];
      return needsInteraction(addLog(ctx, `${name}の下に置くシグニを選ぶ`), {
        type: 'SELECT_TARGET', candidates: others.map(z => state.field.signi[z]!.at(-1)!), count: 1, optional: false,
        targetScope: p.owner === 'opponent' ? 'opp_field' : 'self_field', thenAction: stub(prog), ...responds,
      });
    }
    return continueRiseEffectPlacement({ ...prog, fieldZones: [zone] }, ctx);
  }
  if (prog.group < req.materials.length) {
    const g = prog.group;
    const spec = req.materials[g];
    const cands = riseMaterialCandidates(state, req, g, prog.materials, ctx.cardMap);
    if (!autoRiseMaterialPick(cands, req, g, ctx.cardMap)) return giveUp();
    if (cands.length === spec.count) {
      return continueRiseEffectPlacement({ ...prog, materials: [...prog.materials, ...cands], group: g + 1 }, ctx);
    }
    const scope: TargetScope = spec.from === 'trash' ? (p.owner === 'opponent' ? 'opp_trash' : 'self_trash') : (p.owner === 'opponent' ? 'opp_energy' : 'self_energy');
    return needsInteraction(addLog(ctx, `${name}の下に重ねるカードを${spec.count}枚選ぶ`), {
      type: 'SELECT_TARGET', candidates: cands, count: spec.count, optional: false, targetScope: scope, thenAction: stub(prog), ...responds,
      ...(spec.distinctLevel ? { selectionConstraint: { distinct: 'level' } } : {}),
    });
  }
  return finishSigniZonePlacement(placeRiseComplex(state, zone, p.cardNum, prog.fieldZones, prog.materials), zone, p, ctx);
}

/** `INTERNAL_RISE_EFFECT_PLACE` の選択を受けて続ける（不正な選択は同じ選択をやり直す）。 */
function resumeRiseEffectSelection(value: string, selected: string[], ctx: ExecCtx): ExecResult {
  const prog = JSON.parse(value) as RiseEffectProgress;
  const req = riseRequirementOfCard(prog.p.cardNum, ctx.cardMap);
  const state = ownerState(prog.p.owner, ctx);
  if (!req || req === 'none') return continueRiseEffectPlacement(prog, ctx);
  if (!prog.fieldZones) {
    const z = state.field.signi.slice(0, 3).findIndex(st => !!selected[0] && st?.at(-1) === selected[0]);
    const set = riseFieldSetsWith(state, req, prog.zone, ctx.cardMap).find(zs => zs.includes(z) && z !== prog.zone);
    return continueRiseEffectPlacement(set ? { ...prog, fieldZones: set } : prog, ctx);
  }
  const cands = riseMaterialCandidates(state, req, prog.group, prog.materials, ctx.cardMap);
  return continueRiseEffectPlacement(riseMaterialPickValid(selected, cands, req, prog.group, ctx.cardMap)
    ? { ...prog, materials: [...prog.materials, ...selected], group: prog.group + 1 } : prog, ctx);
}

// REARRANGE_SIGNI: フィールドのシグニを好きなように配置し直す（count:'ALL'）。プレイヤーに配置選択を促す。
function execRearrangeSigni(a: import('../types/effects').RearrangeSigniAction, ctx: ExecCtx): ExecResult {
  if (a.swap) {
    // エナ／トラッシュとの二ゾーン交換は、まず場外側の1枚を通常の SELECT_TARGET で選ぶ。
    // 選択値は lastProcessedCards に載せ、既存 swapWithLastProcessed の受け渡しをそのまま再利用する。
    if (a.swapSourceLocation && a.swapSourceTarget && !a.swapWithLastProcessed) {
      const srcTarget = a.swapSourceTarget;
      const srcOwner: Owner = srcTarget.owner === 'opponent' ? 'opponent' : 'self';
      const srcState = ownerState(srcOwner, ctx);
      const resolvedSourceFilter = resolveDynamicFilter(
        srcTarget.filter, srcState, ctx.cardMap, srcOwner === 'self' ? ctx.otherState : ctx.ownerState,
        ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
      );
      const swapSourceDeclared = a.swapSourceFixedNums ?? (a.swapSourceStored ? (ctx.storedTargetCards ?? []) : undefined);
      const candidates = (a.swapSourceLocation === 'energy'
        ? energyCandidatesForOwner(srcOwner, srcState, resolvedSourceFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones)
        : movableTrashCandidates(srcOwner, srcState, resolvedSourceFilter, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'field'))
        .filter(n => !swapSourceDeclared || swapSourceDeclared.includes(n));
      const scope: TargetScope = a.swapSourceLocation === 'energy'
        ? (srcOwner === 'self' ? 'self_energy' : 'opp_energy')
        : (srcOwner === 'self' ? 'self_trash' : 'opp_trash');
      const continueSwap: import('../types/effects').RearrangeSigniAction = { ...a, swapWithLastProcessed: true };
      // 🆕2026-12-24＝支払いより前に宣言した1枚は選び直さない。
      if (swapSourceDeclared) {
        if (candidates.length === 0) return done(addLog(ctx, '宣言した交換元のカードが移動しているため入れ替えを行わなかった'));
        if (candidates.length === 1) return execRearrangeSigni(continueSwap, { ...ctx, lastProcessedCards: candidates });
      }
      return selectOrInteract(
        candidates, 1, srcTarget.upToCount ?? false, scope,
        { type: 'SEQUENCE', steps: [] }, continueSwap, ctx,
      );
    }
    const tgtOwner: Owner = a.target.owner === 'opponent' ? 'opponent' : 'self';
    const state = ownerState(tgtOwner, ctx);
    if (a.swapBetweenTargets) {
      const pairCandidates = state.field.signi
        .map(s => s?.at(-1))
        .filter((n): n is string => !!n && matchesFilter(cardOf(ctx.cardMap, n), a.target.filter));
      if (pairCandidates.length < 2) return done(addLog(ctx, '入れ替え対象が2体未満のためスキップ'));
      return needsInteraction(ctx, {
        type: 'REARRANGE_SIGNI', owner: tgtOwner, signiNums: pairCandidates,
        optional: a.optional ?? false, mode: 'swap_pair',
      } as PendingInteractionDef);
    }
    const external = a.swapWithLastProcessed ? ctx.lastProcessedCards?.[0] : undefined;
    if (a.swapSourceLocation && !external) return done(addLog(ctx, '場外の交換元を選ばなかった'));
    const source = external ?? ctx.sourceCardNum;
    const resolvedTargetFilter = resolveDynamicFilter(
      a.target.filter, state, ctx.cardMap, tgtOwner === 'self' ? ctx.otherState : ctx.ownerState,
      ctx.lastProcessedCards, ctx.effectivePowers, ctx.sourceCardNum, ctx.triggeringCardNum, undefined, undefined, ctx.allColorSigniNums,
    );
    const fixedFieldNum = a.targetsBattleAttacker
      ? ctx.battleAttackerCardNum
      : resolvedTargetFilter?.thisCardOnly ? ctx.sourceCardNum : undefined;
    let candidates = state.field.signi
      .map((s, zi) => ({ n: s?.at(-1), zi }))
      .filter(({ n, zi }) => !!n && n !== source
        && (!fixedFieldNum || n === fixedFieldNum)
        && (!resolvedTargetFilter?.isUp || !state.field.signi_down?.[zi])
        && matchesFilter(cardOf(ctx.cardMap, n!), resolvedTargetFilter))
      .map(({ n }) => n!);
    // 🆕**§5.3 `O-220` 第2バッチ（2026-09-02）＝任意コストの前に宣言した対象だけへ絞る。**
    if (a.targetsStored) candidates = candidates.filter(n => (ctx.storedTargetCards ?? []).includes(n));
    if (a.fixedCardNums) candidates = candidates.filter(n => a.fixedCardNums!.includes(n));
    if (!source || candidates.length === 0) return done(addLog(ctx, '入れ替え対象がないためスキップ'));
    const swapPending = {
      type: 'REARRANGE_SIGNI',
      owner: tgtOwner,
      signiNums: candidates,
      optional: a.optional ?? false,
      mode: 'swap',
      swapSourceNum: source,
      swapSourceLocation: a.swapSourceLocation ?? (external ? 'deck' : 'field'),
      swapIfSameLevel: a.swapIfSameLevel,
      suppressOnPlay: a.suppressOnPlay,
    } as PendingInteractionDef & { type: 'REARRANGE_SIGNI' };
    // 🔴**3点契約の③後半＝選択UIを開かずに即入れ替える**（§5.3 `O-220`／実機 `V-130` と同型の罠）。
    //   焼き込み済みの対象が1体しか残っていないのに問いを出すと、実機は
    //   「払ったのに対象をもう一度選ばされる」で止まる。golden は全緑のままなので気付けない。
    if (a.fixedCardNums && candidates.length === 1) {
      return resumeRearrangeSigni([candidates[0]], swapPending, ctx);
    }
    return needsInteraction(ctx, swapPending as PendingInteractionDef);
  }
  if (a.target.count !== 'ALL') {
    return done(addLog(ctx, 'シグニ並び替え（未対応の形式）'));
  }
  const tgtOwner: Owner = a.target.owner === 'opponent' ? 'opponent' : 'self';
  const state = ownerState(tgtOwner, ctx);
  const signiNums = state.field.signi.map(s => s?.at(-1)).filter((x): x is string => !!x);
  // 1体以下なら並び替えても変化なし → スキップ
  // 🆕2026-12-21（PLAN `O-600`・ユーザー決定）＝自分のシグニを配置し直すなら、相手の《ギロッポン》の正面に1体は置く。
  //   相手のシグニを配置し直す（配置するのは自分＝「対戦相手が配置する」ではない）ときは掛けない。
  const requireFrontZones = tgtOwner === 'self' && ctx.effectsMap
    ? [...collectForcePlaceFrontZones(ctx.otherState, ctx.ownerState, ctx.cardMap, ctx.effectsMap, !(ctx.isOwnerTurn ?? true), true)].sort()
    : [];
  // 1体以下でも、正面に置かなければならないなら動かす意味がある。
  if (signiNums.length === 0 || (signiNums.length === 1 && requireFrontZones.length === 0)) return done(addLog(ctx, '並び替え対象が1体以下のためスキップ'));
  return needsInteraction(ctx, {
    type: 'REARRANGE_SIGNI',
    owner: tgtOwner,
    signiNums,
    optional: a.optional ?? false,
    ...(requireFrontZones.length > 0 ? { requireFrontZones } : {}),
  } as PendingInteractionDef);
}

// REARRANGE_SIGNI 解決: newArrangement[newZone] = 配置するシグニのトップ instance id（''=空き）。
// 元ゾーンのゾーン状態（スタック・ダウン・凍結・チャーム・アクセ・ソウル・武装・ウィルス）ごと新ゾーンへ移す。

/**
 * `ALLOCATE_POWER` の適用（§5.3 `O-140`・2026-08-29）。
 * ⚠**`unit` の検算とクランプは呼び出し側（`resumeAllocatePower`）でやる**＝ここは書き込みだけ。
 */
function applyAllocatedPower(
  alloc: Record<string, number>,
  owner: Owner | 'any',
  untilOppTurnEnd: boolean,
  ctx: ExecCtx,
): ExecCtx {
  const key = untilOppTurnEnd ? 'power_mods_until_opp_turn' : 'temp_power_mods';
  let cur = ctx;
  for (const [cardNum, delta] of Object.entries(alloc)) {
    if (!delta) continue;
    // ⚠`owner:'any'`（原文に修飾語が無い「シグニを対象とし」）は**カードごとに所属を判定する**。
    const side: Owner = owner === 'any' ? sideOfFieldCard(cardNum, cur) : owner;
    const s = ownerState(side, cur);
    const mods = [...(s[key] ?? []), { cardNum, delta, srcType: srcTypeOf(cur), srcCardNum: cur.sourceCardNum }];
    cur = addLog(setOwnerState(side, { ...s, [key]: mods }, cur),
      `${cur.cardMap.get(cardNum)?.CardName ?? cardNum}のパワー${delta > 0 ? '+' : ''}${delta}`);
  }
  return cur;
}

/**
 * `ALLOCATE_POWER` の resume（§5.3 `O-140`）。
 *
 * 🔴**ここが最後の砦**＝UI が壊れても、外から渡された配分が原文の規約を破らないようにする：
 *   ①`unit` の倍数へ丸める ②符号を `total` に揃える ③**合計が `total` を超えないよう順にクランプ**
 *   ④余りが出たら**最初の対象へ寄せる**（原文は総量を配り切る）。
 * ⚠**「多すぎる側」を黙って通さない**のが要点＝旧実装の過剰実行（相手3体に満額）を二度と作らない。
 */
function resumeAllocatePowerImpl(
  alloc: Record<string, number>,
  pending: PendingInteractionDef & { type: 'ALLOCATE_POWER' },
  ctx: ExecCtx,
): ExecResult {
  const sign = pending.total < 0 ? -1 : 1;
  const unit = Math.max(1, Math.abs(pending.unit || 1000));
  const budget = Math.abs(pending.total);
  let used = 0;
  const fixed: Record<string, number> = {};
  for (const cardNum of pending.targets) {
    const raw = Math.abs(Math.trunc(alloc?.[cardNum] ?? 0));
    const rounded = Math.floor(raw / unit) * unit;
    const give = Math.max(0, Math.min(rounded, budget - used));
    used += give;
    fixed[cardNum] = sign * give;
  }
  // 配り残しは先頭の対象へ寄せる（原文は総量を配り切る＝余らせる選択肢が無い）。
  if (used < budget && pending.targets.length > 0) {
    fixed[pending.targets[0]] += sign * (budget - used);
  }
  const applied = applyAllocatedPower(fixed, pending.owner, !!pending.untilOppTurnEnd, ctx);
  const withTgt = { ...applied, lastProcessedCards: [...pending.targets] };
  if (pending.continuation) return executeAction(pending.continuation, withTgt);
  return done(withTgt);
}

function resumeRearrangeSigniImpl(
  newArrangement: string[],
  pending: PendingInteractionDef & { type: 'REARRANGE_SIGNI' },
  ctx: ExecCtx,
): ExecResult {
  const state = ownerState(pending.owner, ctx);
  const f = state.field;
  const continueAfterSwap = (cur: ExecCtx): ExecResult => pending.continuation
    ? executeAction(pending.continuation, cur)
    : done(cur);
  // 🆕§5.3 `O-59`（2026-09-02）＝【トラップ】の並べ替え（`WX17-062-E1`）。
  // 🔑**シグニは1体も動かない**＝置き換えるのは `field.signi_traps` だけ。
  // ⚠`newArrangement[zone]` は「そのゾーンに置くトラップのカード番号」（`''`＝空）。
  //   元の集合に無いカードは無視し、**枚数が合わなくても盤面のトラップ総数は増やさない**。
  if (pending.mode === 'traps') {
    const owned = new Set(pending.signiNums);
    const seenT = new Set<string>();
    const nextTraps = [0, 1, 2].map(zi => {
      const cn = newArrangement[zi];
      if (!cn || !owned.has(cn) || seenT.has(cn)) return null;
      seenT.add(cn);
      return cn;
    }) as (string | null)[];
    // 置き場を貰えなかったトラップは元の位置へ戻す（＝カードを消さない）。
    const leftover = pending.signiNums.filter(n => !seenT.has(n));
    for (const cn of leftover) {
      const empty = nextTraps.findIndex(x => x === null);
      if (empty >= 0) nextTraps[empty] = cn;
    }
    const newStateT: PlayerState = { ...state, field: { ...f, signi_traps: nextTraps } };
    return continueAfterSwap(addLog(setOwnerState(pending.owner, newStateT, ctx), '【トラップ】を配置し直した'));
  }
  if (pending.mode === 'swap_pair') {
    const selected = [...new Set(newArrangement.filter(n => pending.signiNums.includes(n)))].slice(0, 2);
    if (selected.length < 2) return continueAfterSwap(addLog(ctx, 'シグニ2体の入れ替えを行わなかった'));
    const firstZone = f.signi.findIndex(s => s?.at(-1) === selected[0]);
    const secondZone = f.signi.findIndex(s => s?.at(-1) === selected[1]);
    if (firstZone < 0 || secondZone < 0 || firstZone === secondZone) {
      return continueAfterSwap(addLog(ctx, '入れ替え対象が見つからないためスキップ'));
    }
    const arrangement = f.signi.map(s => s?.at(-1) ?? '');
    [arrangement[firstZone], arrangement[secondZone]] = [arrangement[secondZone], arrangement[firstZone]];
    return resumeRearrangeSigni(arrangement, { ...pending, mode: 'rearrange' }, ctx);
  }
  if (pending.mode === 'swap') {
    const selected = newArrangement.find(n => pending.signiNums.includes(n));
    if (!selected) {
      if (pending.continuation) return executeAction(pending.continuation, ctx);
      return done(addLog(ctx, 'シグニの入れ替えを行わなかった'));
    }
    const targetZone = f.signi.findIndex(s => s?.at(-1) === selected);
    if (targetZone < 0 || !pending.swapSourceNum) return done(addLog(ctx, '入れ替え対象が見つからないためスキップ'));
    if (pending.swapSourceLocation === 'deck' || pending.swapSourceLocation === 'energy' || pending.swapSourceLocation === 'trash') {
      const sourceZone = pending.swapSourceLocation;
      const sourceCards = state[sourceZone];
      const sourceIndex = sourceCards.indexOf(pending.swapSourceNum);
      if (sourceIndex < 0) return continueAfterSwap(addLog(ctx, '場外の交換元シグニが見つからないためスキップ'));
      if (pending.swapIfSameLevel) {
        const sourceLevel = parseInt(cardOf(ctx.cardMap, pending.swapSourceNum)?.Level ?? '', 10);
        const targetLevel = parseInt(cardOf(ctx.cardMap, selected)?.Level ?? '', 10);
        if (!Number.isFinite(sourceLevel) || sourceLevel !== targetLevel) {
          return continueAfterSwap(addLog(ctx, '対象2枚のレベルが同じでないため入れ替えを行わなかった'));
        }
      }
      const deployBlocked = deployLimitBlockedFor(pending.owner, pending.swapSourceNum, ctx, 1);
      if (deployBlocked) {
        const label = logCardLabel(ctx, pending.swapSourceNum);
        return continueAfterSwap(addLog(ctx, deployLimitLogMessage(deployBlocked, label)));
      }
      // 場を離れる側は通常の removeFromField 規約に従う（下敷き/チャーム/アクセはトラッシュ、
      // ソウルはルリグトラッシュ、武装等は解除。ウィルスはシグニゾーンに残る）。
      const removed = removeFromField(selected, state);
      // 🆕2026-12-24（公式FAQ `WXDi-P14-058`）＝入れ替え先は空のゾーン＝【ライズ】の下敷きが無いので、入れ替えは起きない。
      const riseDest = riseDestZonesForEffect(pending.swapSourceNum, removed, ctx.cardMap);
      if (riseDest && !riseDest.includes(targetZone)) {
        return continueAfterSwap(addLog(ctx, `【ライズ】の条件を満たせないため${logCardLabel(ctx, pending.swapSourceNum)}を場に出せない`));
      }
      const destination = [...removed[sourceZone]];
      const removedSourceIndex = destination.indexOf(pending.swapSourceNum);
      if (removedSourceIndex < 0) return continueAfterSwap(addLog(ctx, '場外の交換元シグニが移動済みのためスキップ'));
      destination.splice(removedSourceIndex, 1);
      if (sourceZone === 'deck') destination.unshift(selected); else destination.push(selected);
      const signi = [...removed.field.signi];
      signi[targetZone] = [pending.swapSourceNum];
      const newField: typeof f = {
        ...removed.field, signi,
      };
      // 🔴**`zone_moved_just` をここで積まない**（§5.3 `O-303` 第259バッチ・2026-09-11）。
      //   この枝は**場外（デッキ／エナ／トラッシュ）と場の入れ替え**＝
      //   `pending.swapSourceNum` は**場外 → 場**、`selected` は**場 → 場外**で、
      //   **どちらも「場にあるシグニが他のシグニゾーンへ移動した」ではない**。
      //   旧実装は両方を積んでいたので、`ON_ZONE_MOVED`（原文「**場にある**このシグニが
      //   **他のシグニゾーンに**移動したとき」＝`WXK03-026-E4` / `WXK06-029-E2`）が
      //   **入れ替えのたびに2回、場外から来た札の分まで**誤発火していた（過剰実行）。
      // 🔑**場→場の3経路（`resumeRearrangeSigni` の `rearrMoved` ／
      //   `INTERNAL_MOVE_SIGNI_ZONE` ／ `INTERNAL_REPOSITION_TO_ZONE`）は正しいので触らない。**
      // ⚠`zone_moved_just` の読み手は `BattleScreen` の `ON_ZONE_MOVED` 収集だけ
      //   （`src/screens/BattleScreen.tsx:1748`）＝ここを外しても他の機構は影響を受けない。
      const newState: PlayerState = { ...removed, [sourceZone]: destination, field: newField,
        signi_played_from_non_hand_this_turn: [
          ...(removed.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== pending.swapSourceNum), pending.swapSourceNum,
        ] };
      const zoneLabel = sourceZone === 'deck' ? 'デッキ' : sourceZone === 'energy' ? 'エナゾーン' : 'トラッシュ';
      return continueAfterSwap({ ...addLog(setOwnerState(pending.owner, newState, ctx), `${zoneLabel}のシグニと場のシグニを入れ替えた`),
        lastProcessedCards: [pending.swapSourceNum] });
    }
    const sourceZone = f.signi.findIndex(s => s?.at(-1) === pending.swapSourceNum);
    if (sourceZone < 0) return done(addLog(ctx, '交換元シグニが場にないためスキップ'));
    const arrangement = f.signi.map(s => s?.at(-1) ?? '');
    [arrangement[sourceZone], arrangement[targetZone]] = [arrangement[targetZone], arrangement[sourceZone]];
    return resumeRearrangeSigni(arrangement, { ...pending, mode: 'rearrange' }, ctx);
  }
  // 🆕2026-12-21（PLAN `O-600`）＝相手の《ギロッポン》の正面に1体も置かない配置は直す（画面は確定できない・CPU とヘッドレスの安全網）。
  newArrangement = applyRearrangeFrontRequirement(newArrangement, pending.requireFrontZones, pending.signiNums,
    f.signi.map(st => st?.at(-1) ?? ''), pending.optional);
  // 各シグニ instance の現在ゾーンを引く
  const oldZoneOf = (num: string): number => f.signi.findIndex(s => s?.at(-1) === num);
  // newArrangement[ni] のシグニが元々あったゾーン index（''は-1）
  const srcZone = (ni: number): number => {
    const num = newArrangement[ni];
    return num ? oldZoneOf(num) : -1;
  };
  const newField = moveSigniZones(f, [0, 1, 2].map(srcZone));
  // ON_ZONE_MOVED 用：ゾーンが実際に変わったシグニを記録（旧ゾーン != 新ゾーン）
  const rearrMoved = [0, 1, 2]
    .filter(ni => { const num = newArrangement[ni]; return !!num && oldZoneOf(num) !== ni; })
    .map(ni => newArrangement[ni]);
  const newState: PlayerState = { ...state, field: newField,
    ...(rearrMoved.length > 0 ? { zone_moved_just: [...(state.zone_moved_just ?? []), ...rearrMoved] } : {}) };
  // §6.4 O-8(b)：後続文「この方法で**他のシグニゾーンに移動した**シグニを〜」の照応先は
  // `rearrMoved`（旧ゾーン≠新ゾーン）。`lastProcessedCards` に載せて `STORE_LAST_PROCESSED_TARGETS`
  // → `targetsStored` の正準形で受ける。
  // ⚠`zone_moved_just` は ON_ZONE_MOVED 用に**累積**するので照応先には使えない（前の移動が混ざる）。
  const cur = addLog({ ...setOwnerState(pending.owner, newState, ctx), lastProcessedCards: rearrMoved },
    'シグニを配置し直した');
  if (pending.continuation) return executeAction(pending.continuation, cur);
  return done(cur);
}

// ===== 直接アクション適用（特定のcardNumに対して） =====

/** 選んだカードを元の領域（先に見つかった方）から取り除く。どこにも無ければ `null`（＝動かさない）。 */
function removeFromPickSource(s: PlayerState, cardNum: string, zones: ('deck' | 'trash' | 'energy' | 'hand')[]): PlayerState | null {
  for (const z of zones) {
    const i = s[z].indexOf(cardNum);
    if (i >= 0) { const arr = [...s[z]]; arr.splice(i, 1); return { ...s, [z]: arr }; }
  }
  return null;
}

/**
 * 🆕2026-09-29（バグ報告 393a4ab0 の同型調査）＝**選んだカードが、この行動の対象ではない**形。
 *   「デッキの一番上を公開する。それが〜の場合、**このシグニ**のパワーを＋する／**対戦相手のシグニ**をバニッシュする」は
 *   `REVEAL_AND_PICK{then}` で表され、`resumeSearch` は公開した札（デッキにある）を `cardNum` に入れてここへ来る。
 *   旧実装は `UP` だけがこれを見分けており、他の型は**公開した札そのものに当てていた**＝
 *   パワー修正が公開札に付く（`WX24-P4-060`／`WXDi-P12-057`）・バニッシュ／能力を失う／キーワード付与が無言で空振り
 *   （`WX22-027`／`WX24-P3-063`／`WXDi-P00-034` ほか・live 9効果）。
 *   ⇒ 対象が場のシグニ／ルリグなのに `cardNum` が場に居ない、または対象が「このシグニ」なのに `cardNum` が効果元でないなら、
 *     通常の実行（対象の選択・「このシグニ」の解決を含む）へ回す。
 */
function directActionTargetsOther(action: EffectAction, cardNum: string, ctx: ExecCtx): boolean {
  const tgt = (action as { target?: EffectTarget }).target;
  if (!tgt || typeof tgt !== 'object') return false;
  // 🔴**公開・探した札（まだデッキにある）に限る**＝対象選択（`resumeSelectTarget`）から来る札は場・エナ・アシストなどにあり、
  //   それを通常の実行へ回すと同じ対象選択へ戻って無限に回る（golden の autopilot hang で検出）。
  const inDeck = ctx.ownerState.deck.includes(cardNum) || ctx.otherState.deck.includes(cardNum);
  if (!inDeck) return false;
  //   ⚠同じ番号が対象になりうる領域にも居るなら手当てしない（素のカード番号で組む盤面＝golden で番号が衝突する）。
  const elsewhere = (st: PlayerState) => st.energy.includes(cardNum) || st.hand.includes(cardNum) || st.trash.includes(cardNum)
    || fieldSigniStacks(st).some(z => z?.includes(cardNum)) || st.field.lrig.includes(cardNum)
    || (st.field.assist_lrig_l ?? []).includes(cardNum) || (st.field.assist_lrig_r ?? []).includes(cardNum);
  if (elsewhere(ctx.ownerState) || elsewhere(ctx.otherState)) return false;
  if (tgt.filter?.thisCardOnly) return true;
  return tgt.type === 'SIGNI' || tgt.type === 'LRIG';
}

// 🆕2026-12-12＝選んだ1体へ直接当てた結果にも「場を離れる直前の値」を残す（続きの「そのシグニと同じレベル」が読む）。
function applyDirectAction(action: EffectAction, cardNum: string, ctx: ExecCtx): ExecResult {
  return withMovedCardNames(ctx, recordLeftFieldAttrs(ctx, applyDirectActionImpl(action, cardNum, ctx)));
}
function applyDirectActionImpl(action: EffectAction, cardNum: string, ctx: ExecCtx): ExecResult {
  if (hasSourceTurnSpan(action)) return runWithSourceTurnSpan(action, ctx, a => applyDirectActionImpl(a, cardNum, ctx));
  // 🆕2026-12-06（§5.8 `WX02-021`・公式FAQ②③）＝効果を受けないシグニは、選ばれても（対戦相手が自分で選んだときも）何も起きない。
  if (isProtectedFromAction(action, cardNum, ctx)) {
    return done({ ...addLog(ctx, `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}は効果を受けない`), lastProcessedCards: [], zoneMoveBlocked: true });
  }
  // 🆕§5.3 `O-553`＝ルリグ（センター／アシスト）を選んだあと。センターなら従来の経路、アシストならそのアシストへ。
  if (assistInclusiveLrigTarget(action)) return applyChosenAssistLrig(action, cardNum, ctx);
  if (action.type !== 'SEQUENCE' && directActionTargetsOther(action, cardNum, ctx)) {
    return executeAction(action, { ...ctx, lastProcessedCards: [cardNum] });
  }
  switch (action.type) {
    case 'HAND_TO_CHECK_ZONE': {
      // 選ばれた手札1枚をチェックゾーン（`check_rest`）へ（§5.3 `O-71`・型コメント参照）。
      const htcA = action as import('../types/effects').HandToCheckZoneAction;
      const htcO: Owner = htcA.owner === 'opponent' ? 'opponent' : 'self';
      const sHTC = ownerState(htcO, ctx);
      if (!sHTC.hand.includes(cardNum)) return done(ctx);
      const idxHTC = sHTC.hand.indexOf(cardNum);
      const handHTC = [...sHTC.hand];
      handHTC.splice(idxHTC, 1);
      const newHTC: PlayerState = {
        ...sHTC,
        hand: handHTC,
        field: { ...sHTC.field, check_rest: [...(sHTC.field.check_rest ?? []), cardNum] },
      };
      return done({
        ...addLog(setOwnerState(htcO, newHTC, ctx),
          `${htcO === 'self' ? 'あなた' : '対戦相手'}は手札から${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をチェックゾーンへ`),
        lastProcessedCards: [cardNum],
      });
    }
    case 'BANISH_REDIRECT': {
      const br = action as BanishRedirectAction;
      if (!br.bySource && br.redirectTo === 'trash' && br.target.owner === 'opponent' && br.target.count === 1) {
        const power0Only = br.whenPowerZero === true;
        const battleOnly = br.battleOnly === true;
        const prev = power0Only
          ? (ctx.ownerState.banish_redirect_power0_target_nums ?? [])
          : battleOnly
            ? (ctx.ownerState.banish_redirect_battle_target_nums ?? [])
            : (ctx.ownerState.banish_redirect_target_nums ?? []);
        const next = prev.includes(cardNum) ? prev : [...prev, cardNum];
        const newOwner = power0Only
          ? { ...ctx.ownerState, banish_redirect_power0_target_nums: next }
          : battleOnly
            ? { ...ctx.ownerState, banish_redirect_battle_target_nums: next }
            : { ...ctx.ownerState, banish_redirect_target_nums: next };
        return done({ ...addLog({ ...ctx, ownerState: newOwner },
          `${cardNum}の${power0Only ? 'パワー0以下による' : battleOnly ? 'バトルによる' : ''}バニッシュ先をこのターン、トラッシュへ変更`),
          lastProcessedCards: [cardNum] });
      }
      if (!br.bySource || !fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) return done(ctx);
      const prev = ctx.ownerState.banish_redirect_by_source_nums ?? [];
      const newOwner = { ...ctx.ownerState,
        banish_redirect_by_source_nums: prev.includes(cardNum) ? prev : [...prev, cardNum] };
      return done({ ...addLog({ ...ctx, ownerState: newOwner }, `${cardNum}にバニッシュ先変更能力を付与`),
        lastProcessedCards: [cardNum] });
    }
    case 'BANISH': {
      // cardNumが opponent.field にあるか自分のフィールドにあるかを検索
      let found: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) found = 'self';
      if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum)) found = 'opponent';
      if (!found) return done(ctx);
      // 🆕**「このシグニが次にバニッシュされる場合、バニッシュされない」**（2026-09-01 続き760・`WX15-010-E1`）＝
      //   `BATTLE_BANISH_PREVENT_LOSE_ABILITY` は名前どおり**バトルバニッシュ経路だけ**が読んでおり、
      //   🔴**効果によるバニッシュには一切効かなかった**（原文は発生源を限定していない）。
      //   ここで同じ collector を呼び、防いだ回は肩代わりした側の能力を `abilities_removed` へ積む
      //   （＝同ターン中は再発動不可＝原文の「次に」の一回性）。
      //   ⚠**候補から外すのではなく適用地点で止める**＝対象には取れる（原文どおり）。
      // ⚠**判定は `applyBanishPreventShield` 1本**（`execBanish` の選択経路と共有）。
      const shieldedDirect = applyBanishPreventShield(cardNum, found, ctx);
      if (shieldedDirect) return done(shieldedDirect);
      // バニッシュ経路＝`ReplaceBanish` は対象外／代わりに F-3 身代わり（BANISH_SUBSTITUTE）が乗る
      const sub = applyEffectLeaveSubstitutes(cardNum, found, ctx, { isBanish: true });
      if (sub.replaced) return done(sub.ctx);
      const c = sub.ctx;          // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
      const s = ownerState(found, c);
      const removed = removeFromField(cardNum, s);
      // バニッシュ先リダイレクト（トラッシュ/手札/デッキ下＋効果経路の【常】置換走査）を適用
      const opp = ownerState(found === 'self' ? 'opponent' : 'self', c);
      const { state: withEnergy, log, consumedOnceSource } = banishDestination(removed, opp, cardNum, banishRedirectOpts(c, s, cardNum));
      let afterBanish = addLog(setOwnerState(found, withEnergy, c),
        `${c.cardMap.get(cardNum)?.CardName ?? cardNum}${log}`);
      // ⚠消費は `applyBanish` と**同じ規約**（§5.3 `O-210`）＝片方に書かないと経路差ができる。
      if (consumedOnceSource) {
        const redirOwn: Owner = found === 'self' ? 'opponent' : 'self';
        afterBanish = setOwnerState(redirOwn,
          consumeBanishRedirectOnce(ownerState(redirOwn, afterBanish), consumedOnceSource), afterBanish);
      }
      return done(afterBanish);
    }
    case 'BOUNCE': {
      let found: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) found = 'self';
      if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum)) found = 'opponent';
      if (!found) return done(ctx);
      const sub = applyEffectLeaveSubstitutes(cardNum, found, ctx);
      if (sub.replaced) return done(sub.ctx);
      const c = sub.ctx;          // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
      const s = ownerState(found, c);
      const removed = removeFromField(cardNum, s);
      // turn_signi_returned_to_hand: このターンにシグニが場から手札に戻ったフラグ（G087）
      const withHand: PlayerState = { ...removed, hand: [...removed.hand, cardNum], turn_signi_returned_to_hand: true, signi_returned_to_hand_count_this_turn: (removed.signi_returned_to_hand_count_this_turn ?? 0) + 1 };
      return done(addLog(setOwnerState(found, withHand, c),
        `${c.cardMap.get(cardNum)?.CardName ?? cardNum}`));
    }
    case 'SEND_TO_ENERGY': {
      // エナ送り（バニッシュではない）: 場から除去して対象オーナーのエナゾーンへ
      let found: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) found = 'self';
      if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum)) found = 'opponent';
      if (!found) return done(ctx);
      const sub = applyEffectLeaveSubstitutes(cardNum, found, ctx);
      if (sub.replaced) return done(sub.ctx);
      const c = sub.ctx;          // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
      const s = ownerState(found, c);
      const removed = removeFromField(cardNum, s);
      const withEnergy: PlayerState = { ...removed, energy: [...removed.energy, cardNum] };
      return done(addLog(setOwnerState(found, withEnergy, c),
        `${c.cardMap.get(cardNum)?.CardName ?? cardNum}をエナゾーンに置く`));
    }
    case 'TRASH': {
      const trashAction = action as TrashAction;
      const tgt = trashAction.target;
      if (tgt.type === 'SIGNI') {
        // フィールドのシグニをトラッシュ
        const owner = tgt.owner as Owner;
        const s = ownerState(owner, ctx);
        if (fieldSigniStacks(s).some(stack => stack?.at(-1) === cardNum)) {
          const sub = applyEffectLeaveSubstitutes(cardNum, owner, ctx);
          if (sub.replaced) return done(sub.ctx);
          const c = sub.ctx;      // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
          const s2 = ownerState(owner, c);
          const wasPuppet = (s2.field.puppet_signi ?? []).includes(cardNum);
          const trashedLevel = parseInt(cardOf(c.cardMap, cardNum)?.Level ?? '', 10);
          const removed = removeFromField(cardNum, s2);
          const destination = trashAction.destination ?? 'trash';
          const newS: PlayerState = destination === 'lrig_trash'
            ? { ...removed, lrig_trash: [...removed.lrig_trash, cardNum] }
            : { ...removed, trash: [...removed.trash, cardNum] };
          const movedCtx = setOwnerState(owner, newS, c);
          const causeCtx = trashAction.asCost
            ? {
                ...movedCtx,
                fieldTrashCostCards: [...(movedCtx.fieldTrashCostCards ?? []), cardNum],
                ownerState: {
                  ...movedCtx.ownerState,
                  last_field_trash_level: Number.isNaN(trashedLevel) ? undefined : trashedLevel,
                  last_cost_field_trash_signi: [cardNum],
                  last_cost_trashed_puppet: wasPuppet,
                  last_cost_trashed_cards: [...(movedCtx.ownerState.last_cost_trashed_cards ?? []), cardNum],
                },
              }
            : movedCtx;
          return done(addLog(causeCtx,
            `${c.cardMap.get(cardNum)?.CardName ?? cardNum}を${destination === 'lrig_trash' ? 'ルリグトラッシュ' : 'トラッシュ'}へ`));
        }
        // 🆕**§5.3 `O-280`①（2026-09-08）＝「場かエナゾーンから」の統一プールで選ばれた札がエナ側だった場合。**
        //   ⚠列挙側（`execTrash` の SIGNI 分岐）と対で入れること＝片方だけだと無言 no-op。
        //   ⚠エナからの移動は**離場置換を通さない**（場を離れるのではない）＝場側の分岐と扱いを分ける。
        if (tgt.extraZones?.includes('energy')) {
          const ei = s.energy.indexOf(cardNum);
          if (ei >= 0) {
            if (owner === 'opponent'
                && oppZoneMoveBlocked('energy', owner, ctx, 'trash')) {
              // 🆕🔴2026-09-19＝**保護で移動しなかったら「処理した札なし」**（`lastProcessedCards: []`）。選択の仕組みが先に「選んだ札」を記録しているので、
              //   ここで消さないと「そうした場合」が成立する（実機 `v34`＝エナ保護で1枚も落ちないのに、相手の【エナチャージ】まで起きた）。
              return done({ ...addLog(ctx, 'エナ保護により効果なし'), lastProcessedCards: [], zoneMoveBlocked: true });
            }
            const newEnergyXZ = [...s.energy]; newEnergyXZ.splice(ei, 1);
            const newSXZ: PlayerState = { ...s, energy: newEnergyXZ, trash: [...s.trash, cardNum] };
            return done(addLog(setOwnerState(owner, newSXZ, ctx),
              `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をエナゾーンからトラッシュへ`));
          }
        }
        // 🆕**§5.3 `O-466`（2026-09-16）＝選ばれた札がシグニ本体ではなく【アクセ】だった場合。**
        //   ⚠列挙側（`execTrash` の SIGNI 分岐の `includeAcce`）と**対で**入れること＝無言 no-op になる。
        if (tgt.includeAcce) {
          for (const o of ['self', 'opponent'] as Owner[]) {
            const sa = ownerState(o, ctx);
            const zi = (sa.field.signi_acce ?? []).findIndex(slot => (normalizeAcceSlot(slot) ?? []).includes(cardNum));
            if (zi >= 0) {
              const slots = cloneAcceSlots(sa.field);
              const rest = (normalizeAcceSlot(slots[zi]) ?? []).filter(n => n !== cardNum);
              slots[zi] = rest.length > 0 ? rest : null;
              const newSA: PlayerState = {
                ...sa, trash: [...sa.trash, cardNum], field: { ...sa.field, signi_acce: slots },
              };
              return done(addLog(setOwnerState(o, newSA, ctx),
                `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}を【アクセ】からトラッシュへ`));
            }
          }
        }
        return done(ctx);
      }
      // DECK_CARD: デッキ（公開中の1枚）からトラッシュへ（LOOK_PICK_CHAIN の trash ステージ等）
      if (tgt.type === 'DECK_CARD') {
        const owner = (tgt.owner as Owner) ?? 'self';
        const s = ownerState(owner, ctx);
        const di = s.deck.indexOf(cardNum);
        if (di >= 0) {
          if (oppZoneMoveBlocked('deck', owner, ctx, 'trash')) return done(addLog(ctx, 'デッキ保護により効果なし'));
          const newDeck = [...s.deck]; newDeck.splice(di, 1);
          // V-83（2026-08-24）＝選択解決後の1枚ずつ経路（`SEARCH`→`then:TRASH{DECK_CARD}`／`LOOK_PICK_CHAIN` の
          // trash ステージ）も**同じ理由で発生源を記録する**（上の inline 経路と揃える）。
          const newS: PlayerState = { ...s, deck: newDeck, trash: [...s.trash, cardNum], last_effect_mill_source: ctx.sourceCardNum };
          return done(addLog(setOwnerState(owner, newS, ctx), `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をトラッシュへ`));
        }
        return done(ctx);
      }
      // ENERGY_CARD: エナからトラッシュ（選択制の「エナをN枚トラッシュ」。count:'ALL' は execTrash 内で inline 処理、
      //   数値countは selectOrInteract 経由でここに来る。この分岐が無いと選択後に何も起きず no-op になっていた）
      if (tgt.type === 'ENERGY_CARD') {
        for (const owner of ['self', 'opponent'] as Owner[]) {
          const s = ownerState(owner, ctx);
          const ei = s.energy.indexOf(cardNum);
          if (ei >= 0) {
            // PREVENT_ZONE_MOVE_BY_OPP: 相手効果でエナをトラッシュに移動させない（inline版と同じ保護）
            if (oppZoneMoveBlocked('energy', owner, ctx, 'trash')) {
              // 🆕🔴2026-09-19＝**保護で移動しなかったら「処理した札なし」**（`lastProcessedCards: []`）。選択の仕組みが先に「選んだ札」を記録しているので、
              //   ここで消さないと「そうした場合」が成立する（実機 `v34`＝エナ保護で1枚も落ちないのに、相手の【エナチャージ】まで起きた）。
              return done({ ...addLog(ctx, 'エナ保護により効果なし'), lastProcessedCards: [], zoneMoveBlocked: true });
            }
            const newEnergy = [...s.energy]; newEnergy.splice(ei, 1);
            const trashedLevel = parseInt(cardOf(ctx.cardMap, cardNum)?.Level || '', 10);
            const newS: PlayerState = {
              ...s,
              energy: newEnergy,
              trash: [...s.trash, cardNum],
              ...(trashAction.asCost ? {
                last_cost_trashed_cards: [...(s.last_cost_trashed_cards || []), cardNum],
                last_cost_energy_trash_count: (s.last_cost_energy_trash_count || 0) + 1,
                // 🆕§5.3 `O-286`（2026-09-08）＝上の一括経路と対で色を記録する。
                last_cost_energy_trash_colors: [
                  ...(s.last_cost_energy_trash_colors ?? []),
                  ...splitColors(cardOf(ctx.cardMap, cardNum)?.Color),
                ],
                last_cost_energy_trash_level_sum:
                  (s.last_cost_energy_trash_level_sum || 0) + (Number.isFinite(trashedLevel) ? trashedLevel : 0),
              } : {}),
            };
            return done(addLog(setOwnerState(owner, newS, ctx), `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をエナからトラッシュへ`));
          }
        }
        return done(ctx);
      }
      // HAND_CARD: hand からトラッシュ（同名カードが複数ある場合は先頭の1枚のみ）。
      // ⚠ここは SELECT_TARGET を挟む経路（count:1 等）の再開点。即時適用パス（execTrash の applyTrashHand）が更新する
      // hand_discarded_just / turn_hand_discarded_count / hand_trashed_by_opp_this_turn の3フィールドと手札保護が
      // 丸ごと抜けており、ON_HAND_DISCARDED 不発火・「この方法で手札を捨てた場合」条件の不成立・HAND_TRASHED_BY_OPP
      // （「代わりに」置換の起点）の不成立を併発していた（続き81・タスク12(iv)・§7 trashCounterOpp で発見）。
      for (const owner of ['self', 'opponent'] as Owner[]) {
        const s = ownerState(owner, ctx);
        const hi = s.hand.indexOf(cardNum);
        if (hi >= 0) {
          // PREVENT_ZONE_MOVE_BY_OPP: 相手効果で手札をトラッシュに移動させない（即時適用パスと同じ保護）
          if (oppZoneMoveBlocked('hand', owner, ctx, 'trash')) {
            return done(addLog(ctx, '手札保護により効果なし'));
          }
          const newHand = [...s.hand];
          newHand.splice(hi, 1);
          const newS: PlayerState = {
            ...s, hand: newHand, trash: [...s.trash, cardNum],
            ...handDiscardedMark(s, ownerState(owner === 'self' ? 'opponent' : 'self', ctx), [cardNum]), // ON_HAND_DISCARDED 検出用
            // 相手側に捨てさせた＝その相手から見れば「対戦相手の効果によって」（byOwnEffect の否定材料）
            hand_discarded_just_by_opp: owner === 'opponent' ? true : s.hand_discarded_just_by_opp,
            turn_hand_discarded_count: owner === 'self'
              ? (s.turn_hand_discarded_count ?? 0) + 1 : s.turn_hand_discarded_count,
            turn_hand_discarded_cards: owner === 'self'
              ? [...(s.turn_hand_discarded_cards ?? []), cardNum] : s.turn_hand_discarded_cards,
            // owner==='opponent' ＝ 実行者から見た相手の手札を捨てさせた＝その相手から見れば「対戦相手の効果で捨てられた」
            hand_trashed_by_opp_this_turn: owner === 'opponent'
              ? (s.hand_trashed_by_opp_this_turn ?? 0) + 1 : s.hand_trashed_by_opp_this_turn,
            // 🆕2026-12-14（バグ報告 574def52）＝即時適用パス（`applyTrashHand`）と対＝コストで捨てた札を記録する。
            ...(trashAction.asCost
              ? { last_cost_trashed_cards: [...(s.last_cost_trashed_cards ?? []), cardNum] } : {}),
          };
          return done(addLog(setOwnerState(owner, newS, ctx), `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をトラッシュへ`));
        }
      }
      // 🆕**§5.3 `O-454`（2026-09-16）＝`extraZones:['energy']` で手札とエナを跨いだ単一プールから選んだ札**
      //   （`WXDi-P05-003-E1`）。⚠列挙側（`execTrash` の HAND_CARD 分岐）と**対で**入れること＝
      //   片方だけだと「エナ札を選ばせるのに何も起きない」無言 no-op になる。
      if (tgt.extraZones?.includes('energy')) {
        for (const owner of ['self', 'opponent'] as Owner[]) {
          const s = ownerState(owner, ctx);
          const ei = s.energy.indexOf(cardNum);
          if (ei >= 0) {
            if (oppZoneMoveBlocked('energy', owner, ctx, 'trash')) {
              // 🆕🔴2026-09-19＝**保護で移動しなかったら「処理した札なし」**（`lastProcessedCards: []`）。選択の仕組みが先に「選んだ札」を記録しているので、
              //   ここで消さないと「そうした場合」が成立する（実機 `v34`＝エナ保護で1枚も落ちないのに、相手の【エナチャージ】まで起きた）。
              return done({ ...addLog(ctx, 'エナ保護により効果なし'), lastProcessedCards: [], zoneMoveBlocked: true });
            }
            const newEnergyHE = [...s.energy]; newEnergyHE.splice(ei, 1);
            const newSHE: PlayerState = { ...s, energy: newEnergyHE, trash: [...s.trash, cardNum] };
            return done(addLog(setOwnerState(owner, newSHE, ctx),
              `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をエナゾーンからトラッシュへ`));
          }
        }
      }
      return done(ctx);
    }
    case 'EXILE': {
      // 選択カードをゲームから除外。①場のシグニなら場から取り除く（トラッシュ経由しない）②トラッシュなら取り除く
      const exTgt = (action as import('../types/effects').ExileAction).target;
      // 場のシグニ除外: どちらかの場にあれば removeFromField で消去
      for (const o of ['self', 'opponent'] as Owner[]) {
        const s = ownerState(o, ctx);
        if (fieldSigniStacks(s).some(st => st?.includes(cardNum))) {
          const sub = applyEffectLeaveSubstitutes(cardNum, o, ctx);
          if (sub.replaced) return done(sub.ctx);
          const c = sub.ctx;      // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
          // ⚠ここは `includes`（下のカードも除外対象）なので `isOnFieldTop` は使わない。
          const removed = removeFromField(cardNum, ownerState(o, c));
          return done(addLog(setOwnerState(o, { ...removed, excluded: [...(removed.excluded ?? []), cardNum] }, c),
            `${c.cardMap.get(cardNum)?.CardName ?? cardNum}をゲームから除外`));
        }
      }
      // トラッシュからの除外（owner優先、なければ両者を探索）
      const owners: Owner[] = exTgt.owner === 'opponent' ? ['opponent'] : exTgt.owner === 'self' ? ['self'] : ['self', 'opponent'];
      // 手札からの除外（WX14-011①）＝**トラッシュを経由せず**手札から消す。
      if (exTgt.type === 'HAND_CARD') {
        for (const o of owners) {
          const s = ownerState(o, ctx);
          const hi = s.hand.indexOf(cardNum);
          if (hi >= 0) {
            if (oppZoneMoveBlocked('hand', o, ctx, 'exile')) return done(addLog(ctx, '手札保護により効果なし'));
            const newHand = [...s.hand]; newHand.splice(hi, 1);
            return done(addLog(setOwnerState(o, { ...s, hand: newHand, excluded: [...(s.excluded ?? []), cardNum] }, ctx),
              `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}を手札からゲームから除外`));
          }
        }
      }
      // エナゾーンからの除外（`WX11-052-E3`）＝**トラッシュを経由せず**エナから消す。
      // ⚠エナ保護（`PREVENT_ZONE_MOVE_BY_OPP`）は `execTrash` のエナ分岐と同じ扱いにする＝
      //   保護が立っている相手のエナは動かせない。
      if (exTgt.type === 'ENERGY_CARD') {
        for (const o of owners) {
          const s = ownerState(o, ctx);
          const ei = s.energy.indexOf(cardNum);
          if (ei >= 0) {
            if (oppZoneMoveBlocked('energy', o, ctx, 'exile')) {
              // 🆕🔴2026-09-19＝**保護で移動しなかったら「処理した札なし」**（`lastProcessedCards: []`）。選択の仕組みが先に「選んだ札」を記録しているので、
              //   ここで消さないと「そうした場合」が成立する（実機 `v34`＝エナ保護で1枚も落ちないのに、相手の【エナチャージ】まで起きた）。
              return done({ ...addLog(ctx, 'エナ保護により効果なし'), lastProcessedCards: [], zoneMoveBlocked: true });
            }
            const newEnergy = [...s.energy]; newEnergy.splice(ei, 1);
            return done(addLog(setOwnerState(o, { ...s, energy: newEnergy, excluded: [...(s.excluded ?? []), cardNum] }, ctx),
              `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をエナゾーンからゲームから除外`));
          }
        }
      }
      if (exTgt.type === 'LRIG_DECK_CARD') {
        for (const o of owners) {
          const s = ownerState(o, ctx);
          const i = s.lrig_deck.indexOf(cardNum);
          if (i >= 0) {
            // 🆕§5.3 `O-485`（2026-09-16）＝個体ID経路の除外も同じ保護を通す（選択UIを経た確定側）。
            if (oppZoneMoveBlocked('lrig_deck', o, ctx, 'exile')) {
              return done(addLog(ctx, 'ルリグデッキ保護により効果なし'));
            }
            const lrigDeck = [...s.lrig_deck]; lrigDeck.splice(i, 1);
            return done(addLog(setOwnerState(o, { ...s, lrig_deck: lrigDeck, excluded: [...(s.excluded ?? []), cardNum] }, ctx),
              `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をルリグデッキからゲームから除外`));
          }
        }
      }
      for (const o of owners) {
        const s = ownerState(o, ctx);
        const ti = s.trash.indexOf(cardNum);
        if (ti >= 0) {
          if (oppZoneMoveBlocked('trash', o, ctx, 'exile')) return done(addLog(ctx, 'トラッシュ保護により効果なし'));
          const newTrash = [...s.trash]; newTrash.splice(ti, 1);
          return done(addLog(setOwnerState(o, { ...s, trash: newTrash, excluded: [...(s.excluded ?? []), cardNum] }, ctx),
            `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をゲームから除外`));
        }
      }
      // 🆕2026-12-02（`PR-K085-E2` ②）＝「トラッシュかルリグトラッシュから」＝ルリグトラッシュから除外。
      if (exTgt.alsoLrigTrash) {
        for (const o of owners) {
          const s = ownerState(o, ctx);
          const li = (s.lrig_trash ?? []).indexOf(cardNum);
          if (li >= 0) {
            if (oppZoneMoveBlocked('lrig_trash', o, ctx, 'exile')) return done(addLog(ctx, 'ルリグトラッシュ保護により効果なし'));
            const lt = [...s.lrig_trash]; lt.splice(li, 1);
            return done(addLog(setOwnerState(o, { ...s, lrig_trash: lt, excluded: [...(s.excluded ?? []), cardNum] }, ctx),
              `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をルリグトラッシュからゲームから除外`));
          }
        }
      }
      return done(ctx);
    }
    case 'PLACE_FACEDOWN_LRIG_ZONE': {
      // 手札から選んだ1枚を裏向きでルリグゾーンへ（§6.4 O-3）。デッキトップ版は選択を挟まない。
      const sPFL = ctx.ownerState;
      const hi = sPFL.hand.indexOf(cardNum);
      if (hi < 0) return done(ctx);
      return done({
        ...addLog({
          ...ctx,
          ownerState: {
            ...sPFL,
            hand: sPFL.hand.filter((_, i) => i !== hi),
            facedown_lrig_zone_cards: [...(sPFL.facedown_lrig_zone_cards ?? []), cardNum],
          },
        // 🔴**裏向きで置く札の名前を書かない**（`V-286`）＝原文「あなたの手札を1枚ルリグゾーンに裏向きで置く」。
        }, '手札から１枚を裏向きでルリグゾーンへ'),
        lastProcessedCards: [cardNum],
      });
    }
    case 'LEVEL_MODIFY': {
      const lmAction = action as import('../types/effects').LevelModifyAction;
      const tgtOwner: Owner = lmAction.target.owner === 'any'
        ? (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum) ? 'self' : 'opponent')
        : lmAction.target.owner as Owner;
      const s = ownerState(tgtOwner, ctx);
      const mods = [...(s.temp_level_mods ?? []), { cardNum, delta: lmAction.delta }];
      return done(addLog(setOwnerState(tgtOwner, { ...s, temp_level_mods: mods }, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum} レベル${lmAction.delta > 0 ? '+' : ''}${lmAction.delta}`));
    }
    case 'POWER_MODIFY': {
      const pmAction = action as PowerModifyAction;
      // ⚠**対象選択を挟む経路（`applyDirectAction`）でも `deltaFromZone` を解く**（§6.4 O-3）。
      //   `execPowerModify` 側だけ直すと、選択UIを通る対象（thisCardOnly を含む）では delta が
      //   `resolveNum(0)` に潰れて**無言でパワー±0**になる（初回実装でこれを踏んだ）。
      const delta = pmAction.deltaFromZone
        ? resolveCountRef(pmAction.delta, ctx, pmAction.deltaFromZone)
        : resolveNum(pmAction.delta);
      // owner:'any' は選ばれたカードの所属フィールドを判定して該当プレイヤーへ適用
      const tgtOwner: Owner = pmAction.target.owner === 'any'
        ? (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum) ? 'self' : 'opponent')
        : pmAction.target.owner as Owner;
      const powerModKey = pmAction.duration === 'UNTIL_OPP_TURN_END' ? 'power_mods_until_opp_turn' : 'temp_power_mods';
      const s = ownerState(tgtOwner, ctx);
      const mods = [...(s[powerModKey] ?? []), { cardNum, delta, srcType: srcTypeOf(ctx), srcCardNum: ctx.sourceCardNum }];
      const newS: PlayerState = { ...s, [powerModKey]: mods };
      // 🆕2026-12-05（レガシースペル監査・WX16-033）＝「パワー±0」は手書き効果が**対象を取るだけ**に使う書き方
      //   （`POWER_MODIFY{delta:0}` ＋ `STORE_LAST_PROCESSED_TARGETS`・live 多数）＝ログに「パワー0」と出ると
      //   パワーが変わったように読める。盤面は従来どおり（修正 0 の記録は残す）で、ログだけ「対象に選んだ」にする。
      if (delta === 0) return done(addLog(setOwnerState(tgtOwner, newS, ctx), `${logCardLabel(ctx, cardNum)}を対象に選んだ`));
      return done(addLog(setOwnerState(tgtOwner, newS, ctx), `パワー${delta > 0 ? '+' : ''}${delta}`));
    }
    case 'POWER_MODIFY_BY_TARGET_LEVEL': {
      const a = action as PowerModifyByTargetLevelAction;
      const lv = fieldLevelOf(cardNum, ctx.ownerState, ctx.otherState, ctx.cardMap);
      const delta = a.deltaPerLevel * (isNaN(lv) ? 0 : lv);
      const tgtOwnerBTL = a.target.owner === 'any' ? 'self' : a.target.owner as Owner;
      const sBTL = ownerState(tgtOwnerBTL, ctx);
      const modsBTL = [...(sBTL.temp_power_mods ?? []), { cardNum, delta }];
      return done(addLog(setOwnerState(tgtOwnerBTL, { ...sBTL, temp_power_mods: modsBTL }, ctx),
        `${delta > 0 ? '+' : ''}${delta}（Lv${lv}）`));
    }
    case 'POWER_MULTIPLY': {
      const pmxAction = action as import('../types/effects').PowerMultiplyAction;
      const tgtOwnerPMX = pmxAction.target.owner === 'any' ? 'self' : pmxAction.target.owner as Owner;
      const sPMX = ownerState(tgtOwnerPMX, ctx);
      const curPwPMX = ctx.effectivePowers?.get(cardNum) ?? (parseInt(ctx.cardMap.get(cardNum)?.Power ?? '0') || 0);
      const deltaPMX = curPwPMX * (pmxAction.multiplier - 1);
      const modsPMX = [...(sPMX.temp_power_mods ?? []), { cardNum, delta: deltaPMX }];
      const newSPMX: PlayerState = { ...sPMX, temp_power_mods: modsPMX };
      return done(addLog(setOwnerState(tgtOwnerPMX, newSPMX, ctx), `×${pmxAction.multiplier}（+${deltaPMX}）`));
    }
    // ⚠この3つ（ADD_TO_HAND / ADD_TO_ENERGY / ADD_TO_BEAT）は **`owner` を持つのに読んでいなかった**＝
    //   `lookPickThenAction(then, owner)` は owner つきで組み立てるので、`owner:'opponent'` の公開ピックは
    //   **相手のデッキから抜いて自分の手札へ入れる**（＝カードが盤面を跨いで移る）。§6.4 O-2 で
    //   「対戦相手が自分のデッキを掘る」経路を開くまでは live 実例0件だったため無害だった。
    //   `owner:'self'` の既存全効果は `ownerState('self', ctx) === ctx.ownerState` で挙動不変。
    case 'ADD_TO_HAND': {
      // インスタンスIDで正確な1枚を特定しデッキ/トラッシュから除去して手札へ
      const ownerH = (action as { owner?: Owner }).owner ?? 'self';
      // 🆕2026-09-29＝**元の場所から取り除けないときは加えない**（旧実装はデッキにもトラッシュにも無いと
      //   取り除かずに手札へ足していた＝カードの複製。live の流入元は現状デッキ／トラッシュだけだが、
      //   エナから選ばせる経路が増えた瞬間に踏むので、エナも元の場所として扱う）。
      const s0 = ownerState(ownerH, ctx);
      const s = removeFromPickSource(s0, cardNum, ['deck', 'trash', 'energy']);
      if (!s) return done(ctx);
      const newS: PlayerState = { ...s, hand: [...s.hand, cardNum] };
      // 🆕🔴**§5.3 `O-537`＝公開していないサーチの札名を共有ログに書かない**（§5.1 `V-286` の残り）。
      //   🔑`logCardLabel` は「公開領域に居る」か「この解決で `REVEAL` を通った」札だけ名前を出す＝
      //     「探して**公開し**手札に加える」（272効果）は今までどおり名前が出る。
      return done(addLog(setOwnerState(ownerH, newS, ctx), `${logCardLabel(ctx, cardNum)}を手札に加える`));
    }
    case 'ADD_TO_ENERGY': {
      // デッキ/トラッシュから除去してエナゾーンへ
      const cnE = getCardNum(cardNum);
      const ownerE = (action as { owner?: Owner }).owner ?? 'self';
      // 🆕2026-09-29＝ADD_TO_HAND と同じ（取り除けないときは置かない＝複製しない）。
      const sE = removeFromPickSource(ownerState(ownerE, ctx), cardNum, ['deck', 'trash', 'hand']);
      if (!sE) return done(ctx);
      const newSE: PlayerState = { ...sE, energy: [...sE.energy, cardNum] };
      return done(addLog(setOwnerState(ownerE, newSE, ctx), `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cnE}をエナゾーンへ`));
    }
    case 'ADD_TO_BEAT': {
      // 公開中のデッキ（またはトラッシュ/手札）のカードを【ビート】にする（beat_zone へ＋ON_BECOME_BEAT 用フラグ）。WDK14-008
      const cnB = getCardNum(cardNum);
      const ownerB = (action as { owner?: Owner }).owner ?? 'self';
      let sB = { ...ownerState(ownerB, ctx) };
      const diB = sB.deck.indexOf(cardNum);
      if (diB >= 0) { const d = [...sB.deck]; d.splice(diB, 1); sB = { ...sB, deck: d }; }
      else {
        const tiB = sB.trash.indexOf(cardNum);
        if (tiB >= 0) { const t = [...sB.trash]; t.splice(tiB, 1); sB = { ...sB, trash: t }; }
        else { const hiB = sB.hand.indexOf(cardNum); if (hiB >= 0) { const h = [...sB.hand]; h.splice(hiB, 1); sB = { ...sB, hand: h }; } }
      }
      const newSB = addToBeatZone(sB, [cardNum]);
      return done(addLog(setOwnerState(ownerB, newSB, ctx), `${ctx.cardMap.get(cnB)?.CardName ?? cnB}を【ビート】にする`));
    }
    case 'TRANSFER_TO_HAND': {
      const src = (action as TransferToHandAction).source;
      const state = ownerState(src.owner, ctx);
      let newS = { ...state };
      if (src.type === 'TRASH_CARD') {
        const ti = newS.trash.indexOf(cardNum);
        if (ti >= 0) { const t = [...newS.trash]; t.splice(ti, 1); newS = { ...newS, trash: t }; }
        newS = { ...newS, hand: [...newS.hand, cardNum] };
      } else if (src.type === 'ENERGY_CARD') {
        const ei = newS.energy.indexOf(cardNum);
        if (ei >= 0) { const e = [...newS.energy]; e.splice(ei, 1); newS = { ...newS, energy: e }; }
        newS = { ...newS, hand: [...newS.hand, cardNum] };
      } else if (src.type === 'CHECK_CARD') {
        // 🆕チェックゾーン（§5.3 `O-143`）。⚠**`execTransferToHand` 側だけ書くと選択UIを通る経路で
        //   カードが動かない**（`deltaFromZone` を片方だけ直したときと同じ罠＝§6.4 O-3 のコメント）。
        newS = newS.field.check === cardNum
          ? { ...newS, field: { ...newS.field, check: null }, hand: [...newS.hand, cardNum] }
          : { ...newS, field: { ...newS.field, check_rest: (newS.field.check_rest ?? []).filter(x => x !== cardNum) }, hand: [...newS.hand, cardNum] };
      } else if (src.type === 'DECK_CARD') {
        // 🆕2026-09-28 バグ報告 393a4ab0（`WX18-058` クスリセラー）＝**この枝が無く、ログだけ出てカードがデッキに残っていた**。
        //   `REVEAL_AND_PICK{then:TRANSFER_TO_HAND{source:DECK_CARD}}` の **live 59効果**がすべてこの経路（公開した札を手札へ）。
        const di = newS.deck.indexOf(cardNum);
        if (di < 0) return done(ctx);
        const d = [...newS.deck]; d.splice(di, 1);
        newS = { ...newS, deck: d, hand: [...newS.hand, cardNum] };
      } else {
        return done(ctx);
      }
      return done(addLog(setOwnerState(src.owner, newS, ctx), `${logCardLabel(ctx, cardNum)}を手札に加える`));
    }
    case 'ADD_TO_FIELD': {
      const owner = (action as AddToFieldAction).owner;
      const asDown = (action as AddToFieldAction).asDown;
      const state = ownerState(owner, ctx);
      // 🆕§5.3 `O-524`／R6-1 I3（2026-09-16）＝**置けなかったカードは `lastProcessedCards` から外す**（下の置けない経路すべて）。
      //   ①後続の「場に出さない場合」（`LAST_PROCESSED_COUNT_GTE` の else）が偽にならないように（`WXK02-035-E2`）
      //   ②1枚も置けなければ `execPlaceSigniOnField` が直後の「そうした場合」を消費できるように（`WX20-034-CB-E1`）。
      const notPlacedCtx: ExecCtx = ctx.lastProcessedCards?.includes(cardNum)
        ? { ...ctx, lastProcessedCards: ctx.lastProcessedCards.filter(n => n !== cardNum) }
        : ctx;
      const placedFromHand = state.hand.includes(cardNum);
      if (placedFromHand) {
        const printedPower = cardOf(ctx.cardMap, cardNum)?.Power ?? '';
        const power = printedPower === '∞' ? Infinity : parseInt(printedPower, 10);
        if (isHandSigniPlayBlockedByPower(state, power)) {
          return done(addLog(notPlacedCtx, `${logCardLabel(ctx, cardNum)}は手札から場に出せない`));
        }
      }
      // 配置制限（「シグニをN体までしか場に出せない」）。⚠**元の領域から取り除く前**に弾く
      //   （取り除いてから弾くとカードが消失する）。
      {
        const ignoreRiseD = (action as AddToFieldAction).ignoreRise;
        const blockedDF = deployLimitBlockedFor(owner, cardNum, ctx, 0, undefined, ignoreRiseD);
        if (blockedDF) {
          return done(addLog(notPlacedCtx, deployLimitLogMessage(blockedDF, logCardLabel(ctx, cardNum))));
        }
      }
      // 空きゾーン判定。🔴§5.3 `O-524`（2026-09-16）＝**元の領域から取り除く前**に判定し、
      //   置けないときは `ctx` を変えずにログだけ残す（取り除いた後の盤面を確定させると
      //   カードがどこにも無くなる＝場が満杯だと「場に出す」カードが消えていた・132効果）。
      let emptyZones = state.field.signi.map((z, i) => ({ i, empty: !z || z.length === 0 })).filter(x => x.empty);
      // 🆕`gateZoneOnly`＝「【ゲート】があるあなたのシグニゾーンに出す」（`WXDi-P15-079-E1`）。
      //   複数あれば選ばせる（`allowedZones`＝《ギロッポン》の正面と同じ口）。
      //   🔴2026-12-24＝選択・サーチを経た配置（`PLACE_SIGNI_ON_FIELD`）が印を落としており、どのゾーンにも出せていた。
      const gateZs = (action as AddToFieldAction).gateZoneOnly ? (state.own_gate_zones ?? []) : null;
      if (gateZs) {
        emptyZones = emptyZones.filter(z => gateZs.includes(z.i));
        if (emptyZones.length === 0) {
          return done(addLog(notPlacedCtx,
            `【ゲート】のある空きシグニゾーンがない（${logCardLabel(ctx, cardNum)}配置不可）`));
        }
      }
      // 🆕2026-12-04＝【ライズ】を持つシグニは**条件を満たすシグニの上**にしか出せない（公式FAQ `WX15-005`）。
      const riseZonesD = (action as AddToFieldAction).ignoreRise ? null : riseZonesWithinLimit(owner, cardNum, riseDestZonesForEffect(cardNum, state, ctx.cardMap), ctx);
      const riseReqD = riseZonesD ? riseRequirementOfCard(cardNum, ctx.cardMap) : 'none';
      const riseComplexD = !!riseReqD && riseReqD !== 'none' && !isSimpleRise(riseReqD);
      if (riseZonesD !== null) {
        if (riseZonesD.length === 0) {
          return done(addLog(notPlacedCtx, `ライズの条件を満たすシグニがない（${logCardLabel(ctx, cardNum)}配置不可）`));
        }
        emptyZones = riseZonesD.filter(i => !gateZs || gateZs.includes(i)).map(i => ({ i, empty: false }));
      }
      if (emptyZones.length === 0) {
        // 🆕🔴**§5.1 `V-286`＝出せなかった札はデッキ／手札に残る＝相手は見ていない**ので名前を書かない
        //   （実測 109効果。`logCardLabel` が公開領域に居るときだけ名前を出す）。
        //   ⚠原文が「公開する」と書いている経路でも伏せる側に倒れるが、**漏らすより軽い**（情報の取り逃し）。
        return done(addLog(notPlacedCtx, `空きシグニゾーンなし（${logCardLabel(ctx, cardNum)}配置不可）`));
      }
      let newS = { ...state };
      const placedFromNonHand = state.deck.includes(cardNum) || state.trash.includes(cardNum) || state.energy.includes(cardNum);
      // 🆕§5.3 `O-60` 第43バッチ＝**出所が明示されているならそれを優先して抜く**（`WXK02-035-E2`）。
      // 🔴下の「どの領域に居るか探す」チェーンは**デッキを最初に見る**ので、チェックゾーンへ置いた札が
      //   デッキにも同じ番号で残っている盤面（instanceId を使わない経路）だと**チェックゾーンから抜けず**、
      //   ターン終了時の一掃で**場に出したカードがトラッシュへ消える**。
      // 場に出すカードを現在の領域（デッキ/手札/トラッシュ/エナ/チェックゾーン）から除去する。
      // src 指定の有無に依らず、cardNum が存在する領域から取り除く（デッキ探索→場出しでデッキに残る不具合の修正）。
      // ⚠**ここは `source` を見ない**（`execPlaceSigniOnField` が `source` を落とした
      //   `ADD_TO_FIELD` を組み直して呼ぶため）＝所在で決める。
      const di = newS.deck.indexOf(cardNum);
      if (di >= 0) { const dk = [...newS.deck]; dk.splice(di, 1); newS = { ...newS, deck: dk }; }
      else {
        const hi = newS.hand.indexOf(cardNum);
        if (hi >= 0) { const h = [...newS.hand]; h.splice(hi, 1); newS = { ...newS, hand: h }; }
        else {
          const ti = newS.trash.indexOf(cardNum);
          if (ti >= 0) { const t = [...newS.trash]; t.splice(ti, 1); newS = { ...newS, trash: t }; }
          else {
            const ei = newS.energy.indexOf(cardNum);
            if (ei >= 0) { const e = [...newS.energy]; e.splice(ei, 1); newS = { ...newS, energy: e }; }
            // 🆕§5.3 `O-60` 第43バッチ＝**チェックゾーン**（`WXK02-035-E2`）。ここを足さないと
            //   カードがチェックゾーンに残ったまま場にも出る＝ターン終了時の一掃で場のカードが消える。
            else if (newS.field.check === cardNum) {
              newS = { ...newS, field: { ...newS.field, check: null } };
            } else if ((newS.field.check_rest ?? []).includes(cardNum)) {
              newS = { ...newS, field: { ...newS.field, check_rest: (newS.field.check_rest ?? []).filter(x => x !== cardNum) } };
            } else {
              // 🆕§5.3 `O-543`＝**シグニの下**（`TAKE_FROM_UNDER_SIGNI{destination:'field'}`・`WX26-P1-102-E2`）。
              //   ⚠一番上（＝場のシグニ自身）は対象にしない。チアゾーンの下（`cheer_under`）も同じ扱い。
              const ziU = newS.field.signi.findIndex(st => !!st && st.slice(0, -1).includes(cardNum));
              if (ziU >= 0) {
                const sigU = [...newS.field.signi];
                const stU = [...sigU[ziU]!]; stU.splice(stU.indexOf(cardNum), 1); sigU[ziU] = stU;
                newS = { ...newS, field: { ...newS.field, signi: sigU } };
              } else if ((newS.field.cheer_under ?? []).includes(cardNum)) {
                newS = { ...newS, field: { ...newS.field, cheer_under: (newS.field.cheer_under ?? []).filter(x => x !== cardNum) } };
              }
            }
          }
        }
      }
      if (placedFromHand) newS = clearNonHandPlacement(newS, cardNum);
      else if (placedFromNonHand) newS = recordNonHandPlacement(newS, cardNum);
      // 🆕B8: 由来ゾーンをここで確定して記録する（`triggerCondition.fromZones` の解決に使う）。
      // ⚠**取り除いた後の盤面差分からは復元できない**＝下の SELECT_SIGNI_ZONE でインタラクションを挟むと、
      //   resume 後の before スナップショットにはもう元の領域に居ない。記録が唯一の手掛かりになる。
      {
        const originZone = placedFromHand ? 'hand'
          : state.deck.includes(cardNum) ? 'deck'
          : state.trash.includes(cardNum) ? 'trash'
          : state.energy.includes(cardNum) ? 'energy'
          // 🆕§5.3 `O-477`（2026-09-16）＝**チェックゾーン**。上の取り除きで
          //   `field.check` を `null` にしているので、**取り除く前の `state`** を見ること。
          : (state.field.check === cardNum || (state.field.check_rest ?? []).includes(cardNum)) ? 'check'
          : null;
        if (originZone) {
          newS = {
            ...newS,
            signi_placed_origin_this_turn: [
              ...(newS.signi_placed_origin_this_turn ?? []).filter(e => !e.startsWith(`${cardNum}:`)),
              `${cardNum}:${originZone}`,
            ],
            // 🔴2026-12-19（報告 `93e06820`）＝候補から選んで場に出す経路だけ出自の印を付けていなかった
            //   ＝「このシグニがトラッシュ（デッキ）から場に出た場合」が成立しなかった（`WX22-048` ほか）。
            signi_played_from_trash: [...(newS.signi_played_from_trash ?? []).filter(x => x !== cardNum),
              ...(originZone === 'trash' ? [cardNum] : [])],
            signi_played_from_deck: [...(newS.signi_played_from_deck ?? []).filter(x => x !== cardNum),
              ...(originZone === 'deck' ? [cardNum] : [])],
          };
        }
      }
      const signi = [...newS.field.signi] as (string[] | null)[];
      if (emptyZones.length >= 2 && (owner === 'self' || owner === 'opponent')) {
        const ctxAfterRemove = setOwnerState(owner, newS, ctx);
        return needsInteraction(ctxAfterRemove, { type: 'SELECT_SIGNI_ZONE', cardNum, owner, ...(asDown ? { asDown } : {}),
          ...(riseZonesD ? { riseOnto: gateZs ? riseZonesD.filter(z => gateZs.includes(z)) : riseZonesD } : {}),
          ...(gateZs && !riseZonesD ? { allowedZones: emptyZones.map(z => z.i) } : {}),
          ...((action as AddToFieldAction).abilitiesRemoved ? { abilitiesRemoved: true } : {}),
          // §6.4 O-2: 明示指定のときだけ相手応答（既定＝従来どおり効果オーナーがゾーンを選ぶ）
          ...((action as AddToFieldAction).opponentSelectsZone ? { opponentResponds: true } : {}) });
      }
      // 空きゾーン1つのみ: 自動配置（ライズは条件を満たすシグニ1体の上）
      if (riseZonesD && riseComplexD) {
        // 🆕§5.3 `O-584`＝置き先が1つでも、下に置くシグニ・材料の選択は続く。
        return continueRiseEffectPlacement({ p: { type: 'SELECT_SIGNI_ZONE', cardNum, owner: owner as 'self' | 'opponent', riseOnto: [emptyZones[0].i],
          ...(asDown ? { asDown } : {}), ...((action as AddToFieldAction).abilitiesRemoved ? { abilitiesRemoved: true } : {}) },
          zone: emptyZones[0].i, materials: [], group: 0 }, setOwnerState(owner, newS, ctx));
      }
      if (riseZonesD) {
        newS = placeRiseOnto(newS, emptyZones[0].i, cardNum);
        newS = markPlacedAbilitiesRemoved(newS, cardNum, (action as AddToFieldAction).abilitiesRemoved);
        return done(addLog(setOwnerState(owner, newS, ctx), `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をライズして場に出す`));
      }
      signi[emptyZones[0].i] = [cardNum];
      newS = { ...newS, field: { ...newS.field, signi } };
      newS = markPlacedAbilitiesRemoved(newS, cardNum, (action as AddToFieldAction).abilitiesRemoved);
      if (asDown) {
        const newDown = [...(newS.field.signi_down ?? [false, false, false])] as boolean[];
        newDown[emptyZones[0].i] = true;
        newS = { ...newS, field: { ...newS.field, signi_down: newDown } };
      }
      return done(addLog(setOwnerState(owner, newS, ctx), `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}を場に出す`));
    }
    case 'ATTACH_ACCE': {
      const acceAction = action as import('../types/effects').AttachAcceAction;
      const tgtState = ownerState(acceAction.targetSigniOwner, ctx);
      const srcState = ownerState(acceAction.sourceOwner, ctx);
      const tgtOther = acceAction.targetSigniOwner === 'opponent' ? ctx.ownerState : ctx.otherState;
      const isTgtTurn = acceAction.targetSigniOwner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);
      // fromHand step1完了: cardNum = 手札から選んだアクセカード。続けてホストシグニ選択(step2)を発行する。
      if (acceAction._selectingAcceFromHand) {
        const hostCands = fieldSigniStacks(tgtState).flatMap((stack, i) => {   // 🆕`O-540`＝チアゾーンも
          if (!stack || stack.length === 0) return [];
          const top = stack[stack.length - 1];
          if (!canAttachAcceToHost(tgtState, tgtOther, top, i, ctx, isTgtTurn)) return [];
          if (acceAction.targetFilter && !matchesFilter(cardOf(ctx.cardMap, top), acceAction.targetFilter)) return [];
          return [top];
        });
        if (hostCands.length === 0) return done(addLog(ctx, 'アクセ対象なし'));
        const scope: TargetScope = acceAction.targetSigniOwner === 'opponent' ? 'opp_field' : 'self_field';
        // 選んだアクセカード(cardNum)を _pickedAcceCard に載せ、step2 の thenAction へ確実に引き渡す
        return needsInteraction(addLog(ctx, 'どのシグニにアクセしますか？'), {
          type: 'SELECT_TARGET',
          candidates: hostCands,
          count: 1,
          optional: false,
          targetScope: scope,
          thenAction: { ...acceAction, _selectingAcceFromHand: false, _pickedAcceCard: cardNum } as import('../types/effects').EffectAction,
        });
      }
      // step2 / エナ経路: cardNum = SELECT_TARGETで選ばれたホストシグニ
      const zoneIdx  = fieldSigniStacks(tgtState).findIndex(s => s?.at(-1) === cardNum);   // 🆕`O-540`＝チアゾーンは添字3
      if (zoneIdx < 0) return done(ctx);
      if (!canAttachAcceToHost(tgtState, tgtOther, cardNum, zoneIdx, ctx, isTgtTurn)) return done(ctx);
      // acceカード = _pickedAcceCard（手札選択後）／sourceCardNum（エナゾーンからの場合）／lastProcessedCards[0]
      const acceCardNum = acceAction._pickedAcceCard ?? ctx.sourceCardNum ?? ctx.lastProcessedCards?.[0];
      if (!acceCardNum) return done(ctx);
      // エナゾーンまたは手札からアクセカードを除去
      let newSrc = { ...srcState };
      if (newSrc.energy.includes(acceCardNum)) {
        newSrc = { ...newSrc, energy: newSrc.energy.filter(n => n !== acceCardNum) };
      } else if (newSrc.hand.includes(acceCardNum)) {
        newSrc = { ...newSrc, hand: newSrc.hand.filter(n => n !== acceCardNum) };
      // 🆕§5.3 `O-285`（2026-09-08）＝ルリグデッキ発（`WXDi-P09-007-E2` のクラフト）。
      //   ⚠列挙側（`execAttachAcce` の `fromLrigDeck`）と対で足す＝落とすとカードが複製される。
      } else if ((newSrc.lrig_deck ?? []).includes(acceCardNum)) {
        newSrc = { ...newSrc, lrig_deck: newSrc.lrig_deck.filter(n => n !== acceCardNum) };
      } else if (acceAction._mintedCraft) {
        // 🆕§5.3 `O-543`＝ゲーム外から生成したクラフト（`craftNames`）＝取り除く元が無い。
      } else {
        return done(addLog(ctx, `ATTACH_ACCE: ${ctx.cardMap.get(acceCardNum)?.CardName ?? acceCardNum}がエナ/手札/ルリグデッキにない`));
      }
      let ctx2 = setOwnerState(acceAction.sourceOwner, newSrc, ctx);
      // signi_acce[zoneIdx] の末尾へ追加
      const tgt2 = ownerState(acceAction.targetSigniOwner, ctx2);
      const newAcce = cloneAcceSlots(tgt2.field);
      newAcce[zoneIdx] = [...acceCardsAt(tgt2.field, zoneIdx), acceCardNum];
      const newTgt: import('../types').PlayerState = { ...tgt2, field: { ...tgt2.field, signi_acce: newAcce } };
      ctx2 = setOwnerState(acceAction.targetSigniOwner, newTgt, ctx2);
      const acceCardName  = ctx.cardMap.get(acceCardNum)?.CardName ?? acceCardNum;
      const signiCardName = ctx.cardMap.get(cardNum)?.CardName ?? cardNum;
      // ON_ACCE トリガー: アクセしたことでフィールドシグニの ON_ACCE AUTO 効果を発火
      // （BattleScreen側の queueCardEffects で ON_ACCE を処理）
      const ctx3 = addLog(ctx2, `${acceCardName}を${signiCardName}にアクセ`);
      // acce_just_done フラグ: BattleScreenで ON_ACCE トリガーを検出するために使用
      const tgt3 = ownerState(acceAction.targetSigniOwner, ctx3);
      const withFlag: import('../types').PlayerState = {
        ...tgt3,
        acce_just_done: cardNum, // ホストシグニのcardNum
      };
      const ctx4 = setOwnerState(acceAction.targetSigniOwner, withFlag, ctx3);
      // 🆕`repeatWhilePossible`＝「**好きな枚数**を**好きな数の**シグニの【アクセ】にする」（`WX16-022-E1`）＝
      //   1ペア付けるたびに同じ問いへ戻る。⚠`optional` を必ず立てて**やめる択**を残す
      //   （立てないと候補が尽きるまで強制＝原文と真逆）。候補0でも `execAttachAcce` が no-op で止まる。
      if (acceAction.repeatWhilePossible) {
        const nextAcce: import('../types/effects').AttachAcceAction = {
          ...acceAction, fromEnergy: true, optional: true,
          _selectingAcceFromHand: false, _pickedAcceCard: undefined,
        };
        return execAttachAcce(nextAcce, ctx4);
      }
      return done(ctx4);
    }
    case 'FIELD_SIGNI_TO_ACCE': {
      const fieldAcce = action as import('../types/effects').FieldSigniToAcceAction;
      if (fieldAcce._reattachSelectingHost && fieldAcce._reattachAcceCard) {
        const state = ownerState(fieldAcce.targetSigniOwner, ctx);
        const other = fieldAcce.targetSigniOwner === 'opponent' ? ctx.ownerState : ctx.otherState;
        const isStateTurn = fieldAcce.targetSigniOwner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);
        const hostZone = state.field.signi.findIndex(s => s?.at(-1) === cardNum);
        const trashIdx = state.trash.indexOf(fieldAcce._reattachAcceCard);
        if (hostZone < 0 || trashIdx < 0 || !canAttachAcceToHost(state, other, cardNum, hostZone, ctx, isStateTurn)) return done(ctx);
        const trash = [...state.trash]; trash.splice(trashIdx, 1);
        const acce = cloneAcceSlots(state.field); acce[hostZone] = [...acceCardsAt(state.field, hostZone), fieldAcce._reattachAcceCard];
        return done(addLog(setOwnerState(fieldAcce.targetSigniOwner, {
          ...state, trash, field: { ...state.field, signi_acce: acce }, acce_just_done: cardNum,
        }, ctx), `${ctx.cardMap.get(fieldAcce._reattachAcceCard)?.CardName ?? fieldAcce._reattachAcceCard}を移設`));
      }
      // step1: 選ばれた場のシグニを内部フィールドに保持し、host選択へ進む。
      if (fieldAcce._pickedFieldSigni === '__SELECTED__') {
        return executeAction({ ...fieldAcce, _pickedFieldSigni: cardNum }, ctx);
      }
      const acceCardNum = fieldAcce.sourceThisCard ? ctx.sourceCardNum : fieldAcce._pickedFieldSigni;
      if (!acceCardNum) return done(ctx);
      const tgtBefore = ownerState(fieldAcce.targetSigniOwner, ctx);
      const tgtOther = fieldAcce.targetSigniOwner === 'opponent' ? ctx.ownerState : ctx.otherState;
      const isTgtTurn = fieldAcce.targetSigniOwner === 'opponent' ? !(ctx.isOwnerTurn ?? true) : (ctx.isOwnerTurn ?? true);
      const hostZone = tgtBefore.field.signi.findIndex(s => s?.at(-1) === cardNum);
      if (hostZone < 0 || !canAttachAcceToHost(tgtBefore, tgtOther, cardNum, hostZone, ctx, isTgtTurn)) return done(ctx);
      const srcBefore = ownerState(fieldAcce.sourceOwner, ctx);
      const srcZone = srcBefore.field.signi.findIndex(s => s?.at(-1) === acceCardNum);
      const previousAcce = srcZone >= 0 ? (srcBefore.field.signi_acce?.[srcZone]?.[0] ?? null) : null;
      if (!fieldSigniStacks(srcBefore).some(s => s?.at(-1) === acceCardNum)) {
        return done(addLog(ctx, 'FIELD_SIGNI_TO_ACCE: アクセ元が場にない'));
      }
      // 場離れの共通経路を通す。下敷き・チャーム・既存アクセ・ソウルのルール処理、
      // identity/status cleanup、中央board diffによる離場trigger収集を全て既存通り効かせる。
      let ctx2 = setOwnerState(fieldAcce.sourceOwner, removeFromField(acceCardNum, srcBefore), ctx);
      const tgtAfter = ownerState(fieldAcce.targetSigniOwner, ctx2);
      const hostZoneAfter = tgtAfter.field.signi.findIndex(s => s?.at(-1) === cardNum);
      if (hostZoneAfter < 0) return done(ctx2);
      const newAcce = cloneAcceSlots(tgtAfter.field);
      newAcce[hostZoneAfter] = [...acceCardsAt(tgtAfter.field, hostZoneAfter), acceCardNum];
      const withAcce: import('../types').PlayerState = {
        ...tgtAfter,
        field: { ...tgtAfter.field, signi_acce: newAcce },
        acce_just_done: cardNum,
      };
      ctx2 = setOwnerState(fieldAcce.targetSigniOwner, withAcce, ctx2);
      ctx2 = addLog(ctx2, `${ctx.cardMap.get(acceCardNum)?.CardName ?? acceCardNum}を${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}にアクセ`);
      if (fieldAcce.reattachPreviousAcceOptional && previousAcce) {
        return executeAction({ ...fieldAcce, _reattachAcceCard: previousAcce, _reattachSelectingHost: true }, ctx2);
      }
      return done(ctx2);
    }
    case 'SEQUENCE': {
      // SEARCH の thenAction が SEQUENCE[REVEAL, ADD_TO_HAND] 等の場合、
      // cardNum を各ステップに引き継いで実行する
      const steps = (action as import('../types/effects').SequenceAction).steps;
      let cur = ctx;
      for (const step of steps) {
        const r = applyDirectAction(step, cardNum, cur);
        if (!r.done) return r;
        cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
        // 🆕🔴**§5.3 `O-537`＝`REVEAL` を通った札は「公開済み」**＝後続のステップでは名前をログに出してよい。
        //   🔑印はここで付ける＝この for は `r` から `ownerState/otherState/logs` しか引き継がないので、
        //     `execReveal` の戻り値に載せても**黙って落ちる**（新しい軸を足すときに必ず踏む形）。
        if (step.type === 'REVEAL') {
          cur = { ...cur, publiclyRevealedCards: [...(cur.publiclyRevealedCards ?? []), cardNum] };
        }
      }
      return done(cur);
    }
    case 'NEGATE_ATTACK': {
      // cardNum を対象シグニ/ルリグの negated_attacks に追加
      const na = action as import('../types/effects').NegateAttackAction;
      // 🆕§5.3 `O-575`（2026-12-03・公式 FAQ）＝「このアタックであなたにダメージを与えない」＝アタックは無効にしない。
      //   進行中のアタッカーに印を立て、バトル解決がライフへのダメージだけを止める（バトル・【ランサー】は通常どおり）。
      if (na.damageOnly) {
        const ownerDO = na.target.owner === 'any' ? 'opponent' : na.target.owner as Owner;
        const sDO = ownerState(ownerDO, ctx);
        if (cardNum !== attackingSigniOf(sDO)) return done(addLog(ctx, 'ダメージを与えない：アタック中のシグニではない'));
        // 「**あなたに**ダメージを与えない」（`WX16-029`・`O-610`）＝自分のシグニが与えるのは対戦相手へのダメージ＝止まらない。
        if (na.damageToSelfOnly && ownerDO === 'self') {
          return done(addLog(ctx, `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}はこのアタックであなたにダメージを与えない（対戦相手へのダメージは止まらない）`));
        }
        return done(addLog(setOwnerState(ownerDO, { ...sDO, no_damage_current_signi_attack: true }, ctx),
          `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}はこのアタックでダメージを与えない`));
      }
      // §6.4 O-10（続き510）＝「このターン、あなたの効果によってシグニのアタックは無効にならない」
      // （`WX24-P4-016-E3`）。⚠**シグニ対象だけ**（原文は「シグニのアタック」）＝ルリグのアタック無効化は通す。
      // ⚠見るのは**効果を使う側**（`ctx.ownerState`）＝対戦相手の効果による無効化は止まらない。
      if (ctx.ownerState.own_effects_cannot_negate_signi_attack_this_turn && na.target.type === 'SIGNI') {
        return done(addLog(ctx, 'このターン、あなたの効果によってシグニのアタックは無効にならない'));
      }
      const tgtOwner = na.target.owner === 'any' ? 'opponent' : na.target.owner as Owner;
      const s = ownerState(tgtOwner, ctx);
      if (tgtOwner === 'opponent' && ctx.otherAttackNegationProtectedNums?.has(cardNum)) {
        return done(addLog(ctx, 'このシグニのアタックは対戦相手の効果によって無効にならない'));
      }
      // 🆕§5.3 `O-543`（`WX26-P1-022-E2`）＝センタールリグのアタックは対戦相手の効果によって無効にならない。
      if (tgtOwner === 'opponent' && (s.lrig_attack_negate_immune_this_turn || s.lrig_attack_negate_immune_attack) && s.field.lrig.at(-1) === cardNum) {
        return done(addLog(ctx, 'このルリグのアタックは対戦相手の効果によって無効にならない'));
      }
      // 対象が**いま宣言中のアタッカー**なら、事前登録（negated_attacks＝アタック宣言時に見る）では止まらない。
      // 進行中のアタックは Phase2（resolvePendingSigniBattleFor）が見る cancel_current_signi_attack で落とす（Opusタスク12(cx)）。
      if (cardNum === attackingSigniOf(s)) {
        const cancelled: PlayerState = { ...s, cancel_current_signi_attack: true,
          ...(tgtOwner === 'self' && !s.cancel_current_signi_attack ? { signi_attack_cancelled_by_own: true } : {}) };
        return done(addLog(setOwnerState(tgtOwner, cancelled, ctx),
          `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}のアタックを無効にした`));
      }
      // 🆕**進行中のルリグアタック**（意味照合 段2・`WXDi-P09-036-E1`）＝同じ理由で事前登録では止まらない。
      //   🔴旧実装はここで `negated_attacks` に積むだけだったので、`ON_ATTACK_LRIG` から無効化する
      //     効果（`WDK04-006-E1-G` ほか）は**そのアタックを1回も止められなかった**。
      if (cardNum === attackingLrigOf(s)) {
        const cancelledLrig: PlayerState = { ...s, cancel_current_lrig_attack: true };
        return done(addLog(setOwnerState(tgtOwner, cancelledLrig, ctx),
          `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}のアタックを無効にした`));
      }
      const newS = registerAttackNegation(s, cardNum, na);
      return done(addLog(setOwnerState(tgtOwner, newS, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}`));
    }
    case 'BLOOD_CRYSTAL_ARMOR': {
      // cardNum = 血晶武装する対象シグニ（SELECT_TARGETで選ばれたフィールドシグニ）
      const bcaA = action as import('../types/effects').BloodCrystalArmorAction;
      const zoneIdx = ctx.ownerState.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
      if (zoneIdx < 0) return done(ctx);
      const targetCard = ctx.cardMap.get(cardNum);
      const sameName = targetCard?.CardName;
      if (!sameName) return done(ctx);

      let newState = { ...ctx.ownerState };
      let foundCard: string | null = null;
      let shuffleNeeded = false;

      // hand / trash から同名カードを探す（deck は最後に）
      for (const src of bcaA.source) {
        if (src === 'hand') {
          const idx = newState.hand.findIndex(n => ctx.cardMap.get(n)?.CardName === sameName);
          if (idx >= 0) { foundCard = newState.hand[idx]; newState = { ...newState, hand: newState.hand.filter((_, i) => i !== idx) }; break; }
        } else if (src === 'trash') {
          const idx = newState.trash.findIndex(n => ctx.cardMap.get(n)?.CardName === sameName);
          if (idx >= 0) { foundCard = newState.trash[idx]; newState = { ...newState, trash: newState.trash.filter((_, i) => i !== idx) }; break; }
        } else if (src === 'deck') {
          const idx = newState.deck.findIndex(n => ctx.cardMap.get(n)?.CardName === sameName);
          if (idx >= 0) { foundCard = newState.deck[idx]; newState = { ...newState, deck: newState.deck.filter((_, i) => i !== idx) }; shuffleNeeded = true; break; }
        }
      }
      if (!foundCard) return done(addLog({ ...ctx, ownerState: newState }, `血晶武装対象なし（${sameName}）`));

      // シグニスタックの先頭に追加（下に置く）
      const newSigni = newState.field.signi.map((stack, i) => {
        if (i !== zoneIdx) return stack;
        return [foundCard!, ...(stack ?? [])];
      }) as (string[] | null)[];

      // 血晶武装フラグを立てる（既にtrueでもtrueのまま）
      const wasAlreadyArmored = newState.field.signi_armor?.[zoneIdx] ?? false;
      const newArmor = [...(newState.field.signi_armor ?? [false, false, false])];
      newArmor[zoneIdx] = true;

      newState = { ...newState, field: { ...newState.field, signi: newSigni, signi_armor: newArmor as boolean[] } };

      // デッキから武装した場合はシャッフル
      if (shuffleNeeded) {
        // 🆕§5.6 `C-1`＝偏る `sort(() => Math.random() - 0.5)` を一様な Fisher-Yates へ。
        newState = { ...newState, deck: shuffle(newState.deck) };
      }

      const newCtx = { ...ctx, ownerState: newState };
      const logMsg = `${sameName}を血晶武装${wasAlreadyArmored ? '（追加）' : ''}`;
      // wasAlreadyArmored を外部トリガー検出のために lastProcessedCards として渡す
      // ON_BLOOD_CRYSTAL_ARMOR トリガーはBattleScreen側で検出・発火する
      return done(addLog(newCtx, logMsg));
    }
    case 'PLACE_UNDER_SOURCE_SIGNI': {
      // ctx.sourceCardNum にあるシグニのゾーンに cardNum を下から追加
      const pussA = action as import('../types/effects').PlaceUnderSourceSigniAction;
      const fromLoc = pussA.fromLocation;
      // 🆕**置き先は `hostCardNum` があればそちら**（§5.3 `O-60` 第51バッチ・2026-09-03）＝
      //   効果元がスペルの「〈手札のシグニ〉を**あなたの〈条件〉のシグニ１体の下に**置く」用。
      const sourceCard = pussA.hostCardNum ?? ctx.sourceCardNum;
      if (!sourceCard) return done(ctx);
      // 🆕§5.3 `O-542`(b)＝置き先はチアゾーンのシグニでもよい（ユーザー裁定）。
      if (!fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(sourceCard))) return done(ctx);
      // 移動元のリストから除去
      let newState = { ...ctx.ownerState };
      if (fromLoc === 'trash') {
        newState = { ...newState, trash: newState.trash.filter(c => c !== cardNum) };
      } else if (fromLoc === 'hand') {
        newState = { ...newState, hand: newState.hand.filter(c => c !== cardNum) };
      } else if (fromLoc === 'energy') {
        newState = { ...newState, energy: newState.energy.filter(c => c !== cardNum) };
      } else if (fromLoc === 'deck') {
        // 🆕`LOOK_PICK_CHAIN{then:'under'}` の公開札（2026-08-31）＝まだデッキに残っているので抜く。
        newState = { ...newState, deck: newState.deck.filter(c => c !== cardNum) };
      } else if (fromLoc === 'field') {
        // 🔴2026-10-24＝場のシグニ（一番上）を別のシグニの下へ置く＝**場を離れる**＝`removeFromField` で付いていたカード・印も片づける。
        //   旧＝ゾーンを手で組み直していた＝【チャーム】【アクセ】【ソウル】が空のゾーンに残った。⚠下のカードなら従来どおり抜くだけ。
        if (fieldSigniStacks(newState).some(stack => stack?.at(-1) === cardNum)) {
          newState = removeFromField(cardNum, newState);
        } else {
          const newSigniWithRemoval = newState.field.signi.map(stack => {
            if (!stack?.includes(cardNum)) return stack;
            const filtered = stack.filter(c => c !== cardNum);
            return filtered.length > 0 ? filtered : null;
          }) as (string[] | null)[];
          newState = { ...newState, field: { ...newState.field, signi: newSigniWithRemoval } };
        }
      }
      // ゾーンの先頭に追加（下に置く）
      const placedPUSS = placeUnderFieldSigni(newState, sourceCard, [cardNum]);
      if (!placedPUSS) return done(ctx);
      newState = placedPUSS;
      return done(addLog({ ...ctx, ownerState: newState },
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をシグニの下に置いた`));
    }
    case 'DOWN': {
      const downA = action as import('../types/effects').DownAction;
      const downOwner: Owner = downA.target.owner === 'any' ? sideOfFieldCard(cardNum, ctx) : downA.target.owner as Owner;
      const downS = ownerState(downOwner, ctx);
      if (downS.field.lrig.at(-1) === cardNum) {
        if (downS.field.lrig_down) return done(ctx);
        return done(addLog(setOwnerState(downOwner,
          { ...downS, field: { ...downS.field, lrig_down: true } }, ctx),
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をダウン`));
      }
      // 🆕2026-12-24＝アシストルリグ（「対戦相手のルリグかシグニ」）。
      const assistKeyDA = downS.field.assist_lrig_l?.at(-1) === cardNum ? 'assist_lrig_l_down'
        : downS.field.assist_lrig_r?.at(-1) === cardNum ? 'assist_lrig_r_down' : null;
      if (assistKeyDA) {
        if (downS.field[assistKeyDA]) return done(ctx);
        return done(addLog(setOwnerState(downOwner,
          { ...downS, field: { ...downS.field, [assistKeyDA]: true } }, ctx),
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をダウン`));
      }
      // 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニもダウンできる（`withSigniDown`）。
      const downedDA = withSigniDown(downS, cardNum, true);
      if (!downedDA) return done(ctx);
      return done(addLog(setOwnerState(downOwner, downedDA, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をダウン`));
    }
    case 'UP': {
      // 選択式UP（「シグニ1体を対象とし、アップする」）の選択後適用。
      // UP case が無いと default→execUp 再実行で再選択ループ＝無限ループになるため明示処理（goldenTest 検出）。
      const upA = action as import('../types/effects').UpAction;
      // REVEAL_AND_PICK 等の then で SEQUENCE を直接適用する際も、thisCardOnly は
      // 選ばれたカード(cardNum)ではなく効果元を指す。通常経路と同じ execUp に委ねる。
      if (upA.target.filter?.thisCardOnly) return execUp(upA, ctx);
      const upOwner: Owner = upA.target.owner === 'any' ? sideOfFieldCard(cardNum, ctx) : upA.target.owner as Owner;
      const upS = ownerState(upOwner, ctx);
      // 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニもアップできる（`withSigniDown`）。
      const uppedDA = withSigniDown(upS, cardNum, false);
      if (!uppedDA) return done(ctx);
      return done(addLog(setOwnerState(upOwner, uppedDA, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をアップ`));
    }
    case 'FREEZE': {
      const frzA = action as import('../types/effects').FreezeAction;
      const frzOwner: Owner = frzA.target.owner === 'any' ? sideOfFieldCard(cardNum, ctx) : frzA.target.owner as Owner;
      return done(applyFreezeToFieldCard(frzA, cardNum, frzOwner, ctx));
    }
    case 'GRANT_KEYWORD': {
      const gkA = action as GrantKeywordAction;
      let gkOwner: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) gkOwner = 'self';
      else if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum)) gkOwner = 'opponent';
      else if (ctx.ownerState.field.lrig.at(-1) === cardNum) gkOwner = 'self';
      else if (ctx.otherState.field.lrig.at(-1) === cardNum) gkOwner = 'opponent';
      else if (gkA.target?.type === 'ENERGY_CARD') gkOwner = ctx.ownerState.energy.includes(cardNum) ? 'self' : ctx.otherState.energy.includes(cardNum) ? 'opponent' : null;
      if (!gkOwner) return done(ctx);
      const gkS = ownerState(gkOwner, ctx);
      if (isKeywordAbilityRemoved(cardNum, gkA.keyword, gkS.keyword_abilities_removed)) {
        return done(addLog(ctx, `【${keywordDisplayLabel(gkA.keyword)}】は新たに得られない`));
      }
      if (gkA.duration === 'UNTIL_OPP_TURN_END') {
        const gkGrantsOpp = { ...(gkS.keyword_grants_until_opp_turn ?? {}) };
        gkGrantsOpp[cardNum] = [...new Set([...(gkGrantsOpp[cardNum] ?? []), gkA.keyword])];
        return done(addLog(setOwnerState(gkOwner, { ...gkS, keyword_grants_until_opp_turn: gkGrantsOpp }, ctx),
          `${keywordDisplayLabel(gkA.keyword)}（次の相手ターン終了まで）：${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}`));
      }
      const gkGrants = { ...(gkS.keyword_grants ?? {}) };
      gkGrants[cardNum] = [...new Set([...(gkGrants[cardNum] ?? []), gkA.keyword])];
      return done(addLog(setOwnerState(gkOwner, { ...gkS, keyword_grants: gkGrants }, ctx),
        `${keywordDisplayLabel(gkA.keyword)}：${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}`));
    }
    case 'GRANT_EFFECT': {
      const geA = action as GrantEffectAction;
      const geEff = geA.effect;
      if (!geEff) return done(ctx); // rawText 未展開（PARTIAL 温存）＝no-op
      let geOwner: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum)) geOwner = 'self';
      else if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum)) geOwner = 'opponent';
      if (!geOwner) return done(ctx);
      const geS = ownerState(geOwner, ctx);
      const geKey = geA.duration === 'UNTIL_OPP_TURN_END' ? 'granted_effects_until_opp_turn' : 'granted_effects';
      const geGranted = { ...(geS[geKey] ?? {}) };
      geGranted[cardNum] = [...(geGranted[cardNum] ?? []), geEff];
      return done(addLog(setOwnerState(geOwner, { ...geS, [geKey]: geGranted }, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}`));
    }
    case 'RETURN_ASSIST_LRIG_TO_DECK': {
      const left = ctx.ownerState.field.assist_lrig_l ?? [];
      const right = ctx.ownerState.field.assist_lrig_r ?? [];
      const fromLeft = left.at(-1) === cardNum;
      const fromRight = right.at(-1) === cardNum;
      if (!fromLeft && !fromRight) return done(ctx);
      const field = {
        ...ctx.ownerState.field,
        ...(fromLeft ? { assist_lrig_l: left.slice(0, -1) } : {}),
        ...(fromRight ? { assist_lrig_r: right.slice(0, -1) } : {}),
      };
      const newOwner = {
        ...ctx.ownerState,
        field,
        lrig_deck: [...ctx.ownerState.lrig_deck, cardNum],
      };
      return done(addLog({ ...ctx, ownerState: newOwner, lastProcessedCards: [cardNum] },
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をルリグデッキへ戻す（下のカードは場に残す）`));
    }
    case 'TAKE_FROM_UNDER_SIGNI': {
      const ta = action as import('../types/effects').TakeFromUnderSigniAction;
      // cardNum をシグニゾーンの下カードから除去
      const newSigni = ctx.ownerState.field.signi.map(stack => {
        if (!stack) return stack;
        const idx = stack.indexOf(cardNum);
        if (idx === -1 || idx === stack.length - 1) return stack; // 上にある or 最上位(シグニ自体)
        return [...stack.slice(0, idx), ...stack.slice(idx + 1)];
      }) as (string[] | null)[];
      // ON_LEAVE_FIELD の fallback 候補は既にトラッシュにある。移動元を両方から除去してから
      // destination へ1回だけ追加し、energy/hand/trash のどれでも複製を起こさない。
      let newOwner = {
        ...ctx.ownerState,
        trash: ctx.ownerState.trash.filter(n => n !== cardNum),
        field: { ...ctx.ownerState.field, signi: newSigni,
          // 🆕§5.3 `O-542`(b)＝チアゾーンのシグニの下から取る。
          ...((ctx.ownerState.field.cheer_under ?? []).includes(cardNum)
            ? { cheer_under: ctx.ownerState.field.cheer_under!.filter(n => n !== cardNum) } : {}) },
      };
      const destLabel = ta.destination === 'hand' ? '手札' : ta.destination === 'energy' ? 'エナゾーン' : 'トラッシュ';
      if (ta.destination === 'hand') {
        newOwner = { ...newOwner, hand: [...newOwner.hand, cardNum] };
      } else if (ta.destination === 'energy') {
        newOwner = { ...newOwner, energy: [...newOwner.energy, cardNum] };
      } else {
        newOwner = { ...newOwner, trash: [...newOwner.trash, cardNum] };
      }
      // OPTIONAL_COST が生成した TAKE_FROM_UNDER_SIGNI だけをコスト台帳へ載せる。
      // 通常効果の同アクションまで無条件に記録すると、後続/別効果の COST_TRASHED_MATCHES が誤成立する。
      if (ta.asCost && ta.destination === 'trash') {
        newOwner = {
          ...newOwner,
          last_cost_trashed_cards: [...(newOwner.last_cost_trashed_cards ?? []), cardNum],
        };
      }
      // 「そうした場合」ゲート（`DID_IT_GATED_TYPES`）は**処理したカードを記録した型だけ**が空振りを判定できる。
      // `resumeSelectTarget` は picked をまとめて書き直すが、`applyDirectAction` を直接呼ぶ経路
      //（REPEAT／perCard 等）では記録が残らず、成功しても後段の「そうした場合」が空振り扱いへ倒れる
      //（Opusタスク12 (cli)＝`WX21-042-E2`「下からカード1枚をトラッシュに置く。そうした場合、…エナゾーンに置く」）。
      return done(addLog({ ...ctx, ownerState: newOwner, lastProcessedCards: [cardNum] },
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}${destLabel}`));
    }
    case 'REMOVE_ABILITIES': {
      // SELECT_TARGET 解決後: 選ばれた1枚の能力を失わせる（abilities_removed に追加）。
      // ⚠キー（§6.4 O-17）もここを通る＝**キー枠を見ないと持ち主が決まらず `done(ctx)` で無言の空振り**になる。
      let raOwner: Owner | null = null;
      if (fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cardNum) || lrigZoneTops(ctx.ownerState.field).includes(cardNum)
        || keySlotCardNums(ctx.ownerState).includes(cardNum)) raOwner = 'self';
      else if (fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cardNum) || lrigZoneTops(ctx.otherState.field).includes(cardNum)
        || keySlotCardNums(ctx.otherState).includes(cardNum)) raOwner = 'opponent';
      if (!raOwner) return done(ctx);
      const raS = ownerState(raOwner, ctx);
      const raNew = applyAbilitiesRemoval(action as RemoveAbilitiesAction, raS, [cardNum], nextOwnTurnEndSpan(ctx));
      // §3タスク6 E: 選んだ対象を lastProcessedCards に記録＝後続の「それのパワーを－Nする」
      //（POWER_MODIFY targetsLastProcessed）が**同じ対象**に載る（WX26-CP1-009-E1）。
      const label = (action as RemoveAbilitiesAction).keywords?.length
        ? `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}は${(action as RemoveAbilitiesAction).keywords!.map(k => `【${k}】`).join('')}を失い、新たに得られない`
        : `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}は能力を失う`;
      return done(addLog({ ...setOwnerState(raOwner, raNew, ctx), lastProcessedCards: [cardNum] }, label));
    }
    case 'ADD_TO_LIFE': {
      // fromHand 選択後: 手札からライフクロスに移動
      const atlA = action as import('../types/effects').AddToLifeAction;
      const atlOwner = atlA.owner;
      const atlS = ownerState(atlOwner, ctx);
      const hi = atlS.hand.indexOf(cardNum);
      const di = atlS.deck.indexOf(cardNum);
      const ti = atlS.trash.indexOf(cardNum);
      if (atlA.fromField) {
        // execAddToLife と同規約＝場の持ち主（target.owner）とライフの持ち主（atlA.owner）は別人でありうる。
        const fieldOwner = atlA.target?.owner === 'opponent' || atlA.target?.owner === 'self'
          ? atlA.target.owner : atlOwner;
        const fieldS = ownerState(fieldOwner, ctx);
        if (!fieldSigniStacks(fieldS).some(stack => stack?.at(-1) === cardNum)) return done(ctx);
        let cur = setOwnerState(fieldOwner, removeFromField(cardNum, fieldS), ctx);
        const lifeS = ownerState(atlOwner, cur);
        cur = setOwnerState(atlOwner, { ...lifeS, life_cloth: [...lifeS.life_cloth, cardNum] }, cur);
        return done(addLog({ ...cur, lastProcessedCards: [cardNum] },
          `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}を場から${atlOwner === 'opponent' ? '対戦相手の' : ''}ライフクロスに追加`));
      }
      if (atlA.fromEnergy) {
        // エナゾーン選択後: エナ→ライフクロス（`fromEnergy`。thisCardOnly 経路は execAddToLife が
        // 選択UIを出さず即適用するので、ここへ来るのは filter 付きの複数候補ケースだけ）。
        const ei = atlS.energy.indexOf(cardNum);
        if (ei < 0) return done(ctx);
        const newEnergy = [...atlS.energy];
        newEnergy.splice(ei, 1);
        const newAtlS: PlayerState = { ...atlS, energy: newEnergy, life_cloth: [...atlS.life_cloth, cardNum] };
        return done(addLog({ ...setOwnerState(atlOwner, newAtlS, ctx), lastProcessedCards: [cardNum] },
          `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をエナゾーンからライフクロスに追加`));
      }
      if (atlA.fromTrash && ti >= 0) {
        const newTrash = [...atlS.trash];
        newTrash.splice(ti, 1);
        const newAtlS: PlayerState = { ...atlS, trash: newTrash, life_cloth: [...atlS.life_cloth, cardNum] };
        return done(addLog(setOwnerState(atlOwner, newAtlS, ctx),
          `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}をトラッシュからライフクロスに追加`));
      }
      if (atlA.fromSearch && di >= 0) {
        const newDeck = [...atlS.deck];
        newDeck.splice(di, 1);
        const newAtlS: PlayerState = { ...atlS, deck: newDeck, life_cloth: [...atlS.life_cloth, cardNum] };
        // 🆕🔴**§5.1 `V-286`＝デッキ→ライフクロスは「非公開→非公開」**＝共有ログに名前を書かない
        //   （原文に「公開」が無い経路＝`WD23-023-E-BURST`「デッキからカード1枚を探してライフクロスに加え」）。
        return done(addLog(setOwnerState(atlOwner, newAtlS, ctx), 'デッキから１枚をライフクロスに追加'));
      }
      if (hi < 0) return done(ctx);
      const newHand = [...atlS.hand];
      newHand.splice(hi, 1);
      const newAtlS: PlayerState = { ...atlS, hand: newHand, life_cloth: [...atlS.life_cloth, cardNum] };
      // 🔴手札→ライフクロスも「非公開→非公開」＝名前を書かない（`V-286`。上の `fromSearch` と同じ理由）。
      //   ⚠場／エナ／トラッシュからの3経路は上で名前を残している＝相手が既に見ている札。
      return done(addLog({ ...setOwnerState(atlOwner, newAtlS, ctx), lastProcessedCards: [cardNum] },
        '手札から１枚をライフクロスに追加'));
    }
    case 'ENERGY_CHARGE': {
      // 外部SELECT_TARGET/SEARCH経由で選ばれた単一カードをエナゾーンへ。
      // このcaseが無いと default→execEnergyCharge 再実行で target（DECK_CARD等）を素通しで再評価し、
      // 選んだデッキ/トラッシュ札を無視して場のシグニ選択SELECT_TARGETへすり替わる/無限ループする（続き93）。
      const ecOwner = (action as EnergyChargeAction).target.owner;
      const ecS = ownerState(ecOwner, ctx);
      let ecNew = { ...ecS };
      if (ecS.hand.includes(cardNum)) ecNew = { ...ecNew, hand: ecNew.hand.filter(x => x !== cardNum) };
      else if (ecS.trash.includes(cardNum)) ecNew = { ...ecNew, trash: ecNew.trash.filter(x => x !== cardNum) };
      else if (ecS.deck.includes(cardNum)) ecNew = { ...ecNew, deck: ecNew.deck.filter(x => x !== cardNum) };
      else if (fieldSigniStacks(ecS).some(st => st?.at(-1) === cardNum)) ecNew = removeFromField(cardNum, ecNew);
      else return done(ctx);
      const ecAction = action as EnergyChargeAction;
      const chargedLevel = parseInt(cardOf(ctx.cardMap, cardNum)?.Level || '', 10);
      ecNew = {
        ...ecNew,
        energy: [...ecNew.energy, cardNum],
        ...(ecAction.asCost && ecAction.target.type === 'HAND_CARD' ? {
          last_cost_hand_to_energy_level: Number.isFinite(chargedLevel) ? chargedLevel : undefined,
        } : {}),
      };
      return done(addLog(setOwnerState(ecOwner, ecNew, ctx),
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}をエナゾーンへ`));
    }
    case 'TRANSFER_TO_DECK': {
      // 外部SELECT_TARGET経由で選ばれた単一カードをデッキへ戻す。
      // 🔴**配置ロジックは `deckInsertIndex` 1本に寄せる**（2026-08-31 続き755・`V-100`③）＝
      //   ここは「execTransferToDeck の insertToDeck と同じ」と書きながら **top/bottom しか見ておらず**、
      //   `'second'`/`'third'` が黙って一番上へ落ちていた。**SELECT_TARGET を挟む効果は必ずこの経路を通る**
      //   ので、`WDK09-011-E2`「デッキの上から三番目に置く」は実質どこにも実装されていなかった。
      //   ⚠同じ式を3箇所に書いたのが事故の形（transferSpecificDeckCard／insertToDeck／ここ）。
      const tdA = action as TransferToDeckAction;
      if (tdA.source.type === 'DECK_CARD') return transferSpecificDeckCard(tdA, cardNum, ctx);
      // 🆕**`owner:'any'`（修飾語なし「シグニ１体を対象とし」）は選んだ1枚の側で解決する**
      //   （2026-09-09・第238バッチ・`GRANT_PROTECTION` / `POWER_SET` の同型分岐と同規約）。
      // 🔴`ownerState('any')` は**相手側へ潰れる**ので、自分のシグニを選ぶと下の所在探索が
      //   すべて外れて `return done(ctx)`＝**無言 no-op** になっていた（対象は選ばせるのに何も起きない）。
      const tdOwner: Owner = tdA.source.owner === 'any' ? sideOfFieldCard(cardNum, ctx) : tdA.source.owner;
      let tdCtx = ctx;
      const tdS = ownerState(tdOwner, ctx);
      if (tdS.hand.includes(cardNum) && oppZoneMoveBlocked('hand', tdOwner, ctx, 'deck')) return done(addLog(ctx, '手札保護により効果なし'));
      if (tdS.energy.includes(cardNum) && oppZoneMoveBlocked('energy', tdOwner, ctx, 'deck')) return done(addLog(ctx, 'エナ保護により効果なし'));
      if (tdS.trash.includes(cardNum) && oppZoneMoveBlocked('trash', tdOwner, ctx, 'deck')) return done(addLog(ctx, 'トラッシュ保護により効果なし'));
      let tdNew = { ...tdS };
      if (fieldSigniStacks(tdS).some(st => st?.at(-1) === cardNum)) {
        const sub = applyEffectLeaveSubstitutes(cardNum, tdOwner, ctx);
        if (sub.replaced) return done(sub.ctx);
        tdCtx = sub.ctx;          // ⚠(cxxx)＝置換不成立でも「決定の消費」は必ず反映する
        tdNew = removeFromField(cardNum, ownerState(tdOwner, tdCtx));
      }
      else if (tdS.hand.includes(cardNum)) tdNew = { ...tdNew, hand: tdNew.hand.filter(x => x !== cardNum) };
      else if (tdS.trash.includes(cardNum)) tdNew = { ...tdNew, trash: tdNew.trash.filter(x => x !== cardNum) };
      else if (tdS.energy.includes(cardNum)) tdNew = { ...tdNew, energy: tdNew.energy.filter(x => x !== cardNum) };
      else if ((tdS.lrig_trash ?? []).includes(cardNum)) tdNew = { ...tdNew, lrig_trash: tdNew.lrig_trash.filter(x => x !== cardNum) };
      else return done(ctx);
      if (tdA.destination === 'lrig_deck') tdNew = { ...tdNew, lrig_deck: [...(tdNew.lrig_deck ?? []), cardNum] };
      else if (tdA.shuffle) tdNew = { ...tdNew, deck: shuffle([...tdNew.deck, cardNum]) };
      else {
        const tdDeck = [...tdNew.deck];
        tdDeck.splice(deckInsertIndex(tdA.position, tdDeck.length), 0, cardNum);
        tdNew = { ...tdNew, deck: tdDeck };
      }
      // 🔴手札／デッキからの移動は名前を書かない（`V-286`）。エナ・トラッシュ発は `logCardLabel` が名前を残す。
      return done(addLog(setOwnerState(tdOwner, tdNew, tdCtx),
        `${logCardLabel(tdCtx, cardNum)}を${tdA.destination === 'lrig_deck' ? 'ルリグデッキ' : `デッキの${deckInsertPosJa(tdA.position)}`}へ`));
    }
    case 'GRANT_PROTECTION': {
      // 外部SELECT_TARGET経由で選ばれた単一シグニへ効果耐性を付与（execGrantProtection の applyProtection と同じ）。
      const gpA = action as GrantProtectionAction;
      if (!gpA.target) return done(ctx);
      const gpOwner: Owner = gpA.target.owner === 'any' ? sideOfFieldCard(cardNum, ctx) : gpA.target.owner;
      return done(addLog(setOwnerState(gpOwner, withProtectionGrant(ownerState(gpOwner, ctx), [cardNum], gpA, ctx), ctx),
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}に効果耐性（${(gpA.from ?? []).join('/')}）を付与`));
    }
    case 'POWER_SET': {
      // 外部SELECT_TARGET経由で選ばれた単一シグニのパワーを固定値に（delta = value - 表記パワー）。execPowerSet と同じ。
      const psA = action as PowerSetAction;
      const psValue = powerSetValue(psA, ctx);
      if (psValue === null) return done(addLog(ctx, '基本パワー変更：参照する数字が未宣言のため何もしない'));
      const psOwner: Owner = psA.target.owner === 'any'
        ? (fieldSigniStacks(ctx.ownerState).some(st => st?.at(-1) === cardNum) ? 'self' : 'opponent')
        : psA.target.owner as Owner;
      const psS = ownerState(psOwner, ctx);
      const psBase = parseInt(cardOf(ctx.cardMap, cardNum)?.Power ?? '0') || 0;
      // §5.3 `O-296`＝`duration` を読む（execPowerSet と同じ規約。落とすと相手ターンに効かない）。
      const psKeyD = psA.duration === 'UNTIL_OPP_TURN_END' ? 'power_mods_until_opp_turn' : 'temp_power_mods';
      // 🆕§5.3 `O-576`（2026-12-03・ユーザー判断）＝「基本パワーを N にする」は**基本パワーだけ**を置き換える＝
      //   既に掛かっている＋／－の修正は残す（旧＝そのカードの修正を全部外していた＝＋3000 が掛かったシグニが 0 でバニッシュされた）。
      //   外すのは前の基本パワー変更（`baseSet`）だけ＝後から来た基本パワー変更が勝つ。
      const psMods = [...(psS[psKeyD] ?? []).filter(m => !(m.cardNum === cardNum && m.baseSet)), { cardNum, delta: psValue - psBase, baseSet: true }];
      return done(addLog(setOwnerState(psOwner, { ...psS, [psKeyD]: psMods }, ctx),
        `${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}のパワーを${psValue}に`));
    }
    case 'SET_BASE_LEVEL': {
      // 🆕§5.3 `O-296`＝外部 SELECT_TARGET 経由で選ばれたシグニの基本レベルを一時変更する（`SET_BASE_LEVEL` 本体と同じ）。
      //   ⚠case が無いと default→本体を再実行して同じ SELECT_TARGET を再発行する（STORY_CHANGE の注記と同じ）。
      return done(applyTimedBaseLevel(cardNum, action as import('../types/effects').SetBaseLevelAction, ctx));
    }
    case 'STORY_CHANGE': {
      // 外部SELECT_TARGET経由で選ばれた単一シグニのストーリーを書き換える。execStoryChange と同じ。
      // case が無いと default→execStoryChange 再実行で同一 SELECT_TARGET 再発行＝無限ループになる。
      const scA = action as StoryChangeAction;
      const scOwner: Owner = scA.target.owner === 'any'
        ? (fieldSigniStacks(ctx.ownerState).some(st => st?.at(-1) === cardNum) ? 'self' : 'opponent')
        : scA.target.owner as Owner;
      const scS = ownerState(scOwner, ctx);
      const scOverrides = { ...(scS.story_overrides ?? {}), [cardNum]: scA.newStory };
      return done(addLog(setOwnerState(scOwner, { ...scS, story_overrides: scOverrides }, ctx),
        `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum}のストーリーを${scA.newStory}に変更`));
    }
    case 'FIELD_SIGNI_TO_CHECK_ZONE': {
      // 🆕§5.3 `O-310`＝選んだ1体だけを往復させる（本体へ `fixedCardNums` で再入＝選択UIを二度出さない）。
      return executeAction({ ...(action as import('../types/effects').FieldSigniToCheckZoneAction), fixedCardNums: [cardNum] } as EffectAction, ctx);
    }
    default:
      // STUB 等の場合、選択中の cardNum を lastProcessedCards で引き渡す
      return executeAction(action, { ...ctx, lastProcessedCards: [cardNum] });
  }
}

// 🆕2026-12-06（§5.8 `WX05-022-E1`）＝再開（対話の答え）でも手札の封じを掛ける＝探して手札に加える等は答えた段で手札へ入る。
//   ctx は引数の中の「盤面とカード表を持つもの」（`resumeLookAndReorder` は ctx の後に任意の引数がある）。
//   中で `executeAction` を通る続きは二重に掛かるが、2回目は前後で手札が増えていないので何もしない。
//   ⚠支払いの答え（任意コスト・相手の任意支払い）はトラッシュの免疫を掛けない＝コストは効果ではない（続きは `executeAction` 側で掛かる）。
const gateResume = <A extends unknown[]>(f: (...a: A) => ExecResult, opts: { isPayment?: boolean } = {}) => (...a: A): ExecResult => {
  const ctx = a.find(x => !!x && typeof x === 'object' && 'ownerState' in x && 'cardMap' in x) as ExecCtx | undefined;
  const r = f(...a);
  if (!ctx) return r;
  return stampPowerModSources(ctx, withMovedCardNames(ctx, stampAbilityRecords(ctx, recordLeftFieldAttrs(ctx, enforceHandGainBlock(ctx, enforceAbilityGainBlock(ctx, enforceTurnSigniLocks(ctx, opts.isPayment ? r : enforceTrashImmunity(ctx, r))))))));
};
export const resumeSelectVirusZone = gateResume(resumeSelectVirusZoneImpl);
export const resumeSelectTarget = gateResume(resumeSelectTargetImpl);
export const resumeSearch = gateResume(resumeSearchImpl);
export const resumeOptionalCost = gateResume(resumeOptionalCostImpl, { isPayment: true });
export const resumeLookAndReorder = gateResume(resumeLookAndReorderImpl);
export const resumeRevealCards = gateResume(resumeRevealCardsImpl);
export const resumeSelectZone = gateResume(resumeSelectZoneImpl);
export const resumeSelectSigniZone = gateResume(resumeSelectSigniZoneImpl);
export const resumeAllocatePower = gateResume(resumeAllocatePowerImpl);
export const resumeRearrangeSigni = gateResume(resumeRearrangeSigniImpl);
export const resumeChoose = gateResume(resumeChooseImpl);
export const resumeOpponentPayOptional = gateResume(resumeOpponentPayOptionalImpl, { isPayment: true });
