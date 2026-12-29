import { payableEnergy } from './energyPayLimit';
import { holdUsingCard, idleCheckRest, releaseUsingCard } from './usingCards';
import { isExiledAfterUse } from './resonaZone';
import { usageIdOf, usedCount } from './usageKey';
import { resetUsageForNewLrig } from './grantedStore';
import { askEffectUsePayment, canUseByEffect, cannotUseByEffect } from './effectUseGate';
import { logLooked, oppZoneMoveBlocked } from './execUtils';
import { askRevealPlusOneStub, revealTwoByDeclaredLevel } from './revealPlusOne';
import { isResonaType, isSigniCard, isSigniType } from '../utils/cardType';
import type { PlayerState, TargetScope, SigniZoneBlock, CardData } from '../types';
import { fieldSigniStacks, isZoneFrozen, placeUnderFieldSigni } from './cheerZoneView';
import { cardLimitCost, zoneLimitCost } from './signiLimitCost';
import { deployLimitBlockReason, deployLimitLogMessage, effectPlacementSource } from './deployLimit';
import { addSigniZoneBlock, canPlaceInSigniZone, isSigniZoneErased, openSigniZones } from '../screens/battle/signiZoneBlock';
import { parseCardEffects } from '../data/effectParser';
import type {
  EffectAction, StubAction, TrashAction, AddToFieldAction, SequenceAction, PlaceUnderSourceSigniAction, TransferToHandAction, EnergyChargeAction, Owner, } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';
import { randomInt, shuffle as rngShuffle } from './rng';
import { textHasKeyword } from '../utils/keywords';
import { effectiveCardOf, nameRuleScopeCards } from './nameIdentityRules';
import {
  done, doneFailed, addLog, addPrivateLog, finitePowerDelta, logCardLabel, needsInteraction, ownerState, setOwnerState,
  removeFromField, stripSigniZoneNonSigniCards, moveFieldSigniUnder, fieldCandidates, kwCtxFor, selectOrInteract, splitColors, banishDestination, banishRedirectOpts,
  getCardNum, cardOf,
  createTokenInstanceId,
  resolveTokenBase,
  isOwnTrashMoveLocked,
  matchesFilter,
  hasNoAbility,
  designatedZones,
  resolveHandCardPick,
  trapIconEffectOf,
  lrigZoneTops,
  liveEffectsOf, recordEffectSpellUse, queueEffectSpellUse, declareQueuedSpellModes, dropShadowedTargets, fieldLevelOf,
 askLevelAs, isSigniOfLevel, levelChoicesOf, addVirusJust, isEffectImmuneTarget, isImmovableByEffect, showOppHand, withAbilitySource, zoneAt, clearForIdentityChange } from './execUtils';
import { allAcceCards, charmsOnField } from '../utils/acce';
import { lrigDeckCardsOf } from './resonaZone';
import { applyCoinGain, COIN_CAP_LOG } from './coinGain';
import { consumeDeclaredGuardRestrictLevel } from '../screens/battle/turnScopedState';
import { effectiveLrigClass, growForbidden, meetsRestriction } from '../screens/battle/growLogic';
import { energyCostToString, parseGrowCost, remainingNextArtsReductions } from '../screens/battle/costs';
// 🆕§5.3 `O-350`＝`USE_OWN_LRIG_ABILITY_FREE` の候補に**付与されたエクシード能力**を含めるための funnel。
import { collectGrantedLrigEffects, isPlayerGrantedEffect } from '../screens/battle/lrigActivateGate';
import { withNonAbilityKeywords } from './abilityStamps';
import { withGrantedEffect } from './grantedStore';
import { calcActiveCostMods, collectIncreaseActCost, gainedStub, lrigActCostIncreaseOf } from './effectEngine';
import {
  markTurnEndFacedownTrashIfOccupied,
  moveFieldSigniFacedown,
  resolveOpponentAttackFacedownReturns,
  flipFacedownSigniFaceUp,
  scheduleTurnEndFacedownReturns,
  settleFlippedSigni,
} from './facedownSigni';

/** 「基本パワーは N になる」＝前の基本パワー変更だけを置き換え、＋／－の修正は残す（`POWER_SET` と同じ）。 */
function withBasePowerSet<T extends { cardNum: string; delta: number; srcCardNum?: string; baseSet?: boolean }>(
  mods: T[] | undefined, cardNum: string, value: number, ctx: ExecCtx,
): T[] {
  const base = parseInt(cardOf(ctx.cardMap, cardNum)?.Power ?? '0', 10) || 0;
  return [...(mods ?? []).filter(m => !(m.cardNum === cardNum && m.baseSet)),
    { cardNum, delta: finitePowerDelta(value - base), srcCardNum: ctx.sourceCardNum, baseSet: true } as T];
}

/** 裏向きのカードを置けるシグニゾーン（すでに裏向きカード／【シード】があるゾーンを除く・空いているゾーンが先）。 */
function facedownPlaceZones(state: PlayerState): number[] {
  return [0, 1, 2].filter(zi => !state.field.facedown_signi?.[zi] && !state.field.signi_seeds?.[zi] && !isSigniZoneErased(state, zi))
    .sort((x, y) => Number(!!state.field.signi[x]?.length) - Number(!!state.field.signi[y]?.length));
}

/**
 * `TRAP_TO_HAND` の適用（§5.3 `O-87` で選択枝と自動枝を1点に集約）。
 * 選ばれたカードを**【トラップ】ならトラップ枠から／シグニなら場から**抜いて手札へ移す。
 *
 * 🔑**戻り値の `lastProcessedCards` は【トラップ】だけ**＝後続が数えるのは
 *   「この方法で手札に加えた**【トラップ】**１つにつき」（`WX16-017-E1`）であって、
 *   同時に戻した＜トリック＞のシグニは数に入らない。**ここを全部にすると設置回数が増える過剰実行になる。**
 */
function applyTrapToHand(selected: string[], ctx: ExecCtx): ExecCtx & { lastProcessedCards: string[] } {
  const traps = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])] as (string | null)[];
  const takenTraps: string[] = [];
  const takenSigni: string[] = [];
  // 🆕§5.3 `O-59`（2026-09-02）＝**抜いたトラップが居たゾーン**を覚える。
  //   「それがあった**シグニゾーンに**手札からカード1枚を【トラップ】として設置する」（`WX16-028-E2`）は
  //   この記憶が無いと行き先が決まらず、旧実装は `[トラップ設置保留: previous]` の no-op に倒していた。
  const takenZones: number[] = [];
  for (const cn of selected) {
    const zi = traps.indexOf(cn);
    if (zi >= 0) { traps[zi] = null; takenTraps.push(cn); takenZones.push(zi); continue; }
    if (fieldSigniStacks(ctx.ownerState).some(stack => stack?.at(-1) === cn)) takenSigni.push(cn);
  }
  let state: PlayerState = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi_traps: traps },
    // ⚠**同じ解決の中でしか使わない**（`trap_removed_zones` は turn-end で失効する）。
    ...(takenZones.length > 0 ? { trap_removed_zones: takenZones } : {}) };
  for (const cn of takenSigni) state = removeFromField(cn, state);
  const moved = [...takenTraps, ...takenSigni];
  state = { ...state, hand: [...state.hand, ...moved] };
  const parts = [
    takenTraps.length ? `【トラップ】${takenTraps.length}枚` : '',
    takenSigni.length ? `シグニ${takenSigni.length}体` : '',
  ].filter(Boolean).join('と');
  return { ...addLog({ ...ctx, ownerState: state }, `${parts || '0枚'}を手札へ`), lastProcessedCards: takenTraps };
}

/**
 * §5.3 `O-337`：《トラップアイコン》は**トリガー能力**（`SP26-002` の注記がそう定義している）＝
 * 「このターン、すべての領域にある【ライフバースト】以外の対戦相手のシグニのトリガー能力は発動しない」の
 * 抑止下では**発動しない**。
 * 🔴**`triggerCollect.ts` の `effsOf` では止まらない**＝`TRAP_ICON` 効果は
 * `effectType:'AUTO'` ではなく `'TRAP_ICON'` で、しかも収集ではなく `trapIconEffectOf` から直接 exec される。
 * ⚠**止めるのは「発動」だけ**＝`trapIconEffectOf`（持っているかの判定）は変えない
 * （候補列挙や「トラップ能力を持つカード」の判定まで裏返すと別の意味になる）。
 */
function trapIconSuppressed(ctx: ExecCtx): boolean {
  return ctx.ownerState.signi_trigger_abilities_suppressed_this_turn === true;
}

export function execStubPart2(
  stub: StubAction,
  ctx: ExecCtx,
  exec: (action: EffectAction, ctx: ExecCtx) => ExecResult,
): ExecResult | null {
  // 手札のシグニを〈条件〉のシグニの下に置く
  // 🆕**手札側の絞り込み・枚数（`handCardPick`）と置き先（`handToUnderSigni.hostFilter`）は payload**
  //   （§5.3 `O-60` 第51バッチ・2026-09-03）。
  // 🔴旧実装は**2つとも壊れていた**＝①絞り込みと枚数をカード全文 regex で読み直していた
  //   ②置き先が `PLACE_UNDER_SOURCE_SIGNI`＝**効果元シグニの下**に固定だったので、live の唯一のカード
  //   `WXDi-P15-067`（**スペル**）では効果元が場に無く `zoneIdx === -1` で**恒久 無言 no-op** だった
  //   （原文「あなたの＜解放派＞のシグニ１体の下に置いてもよい」が丸ごと死んでいた）。
  // 🔑置き先の選択を先に済ませ、選んだシグニを `hostCardNum` へ焼き込んでから手札を選ばせる（2段）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'HAND_SIGNI_UNDER_SIGNI') {
    const pickHSU = resolveHandCardPick(stub.handCardPick, ctx);
    const specHSU = stub.handToUnderSigni;
    if (!pickHSU || !specHSU) return done(addLog(ctx, '置く対象／置き先なし（未指定）'));
    if (pickHSU.cands.length === 0) return done(ctx);   // 🔴共有ログに「無い」と書かない（手札は非公開）
    const hostsHSU = fieldSigniStacks(ctx.ownerState).flatMap(stack => {   // 🆕§5.3 `O-542`(b)＝チアゾーンのシグニも置き先
      const top = stack?.at(-1);
      if (!top || top === ctx.sourceCardNum) return [];
      return (!specHSU.hostFilter || matchesFilter(cardOf(ctx.cardMap, top), specHSU.hostFilter)) ? [top] : [];
    });
    if (hostsHSU.length === 0) return done(addLog(ctx, '置き先のシグニなし（シグニ下配置スキップ）'));
    const optsHSU = hostsHSU.map((host, i) => ({
      id: `host${i}`,
      label: `${cardOf(ctx.cardMap, host)?.CardName ?? host}の下に置く`,
      action: { type: 'STUB', id: 'INTERNAL_HSUS_PICK_HAND', value: host, handCardPick: stub.handCardPick } as EffectAction,
      available: true,
    }));
    if (pickHSU.optional) {
      optsHSU.push({ id: 'skip', label: '置かない', action: { type: 'STUB', id: 'INTERNAL_NOOP' } as EffectAction, available: true });
    }
    return needsInteraction(addLog(ctx, 'どのシグニの下に置きますか？'), { type: 'CHOOSE', options: optsHSU, count: 1 });
  }
  // INTERNAL_HSUS_PICK_HAND: `HAND_SIGNI_UNDER_SIGNI` の2段目＝置き先（`stub.value`）を焼き込んで手札を選ばせる。
  if (stub.id === 'INTERNAL_HSUS_PICK_HAND') {
    const pickHSU2 = resolveHandCardPick(stub.handCardPick, ctx);
    const hostHSU2 = typeof stub.value === 'string' ? stub.value : undefined;
    if (!pickHSU2 || !hostHSU2) return done(ctx);
    if (pickHSU2.cands.length === 0) return done(ctx);
    const placeAction: PlaceUnderSourceSigniAction = { type: 'PLACE_UNDER_SOURCE_SIGNI', fromLocation: 'hand', hostCardNum: hostHSU2 };
    return selectOrInteract(pickHSU2.cands, pickHSU2.count, pickHSU2.optional, 'self_hand', placeAction as EffectAction, undefined, ctx);
  }
  // 🏁**`HAND_CARDS_UNDER_SIGNI` / `PLACE_SIGNI_UNDER_SELF_OPT` は撤去した**（2026-09-02 §5.3 `O-60` 第16バッチ）。
  //   旧実装は `card.EffectText` から**枚数・任意・レベル・置き元の4軸**を実行時 regex で読んでいた＝
  //   効果元が `cardMap` から引けない経路では4軸とも既定値へ崩れる形だった。
  //   いまは parser が `PLACE_UNDER_SIGNI{source:'hand'|'field', count, upToCount, filter}` を出し、
  //   `execPlaceUnderSigni`（`effectExecutor.ts`）が payload だけで解く。
  // UNDER_SIGNI_TO_ENERGY: シグニの下のカードをエナゾーンに置く
  // ⚠（id ラベルを付けているのは、直前に第16バッチの撤去メモが並んでいるため＝
  //   `genStubsMd.mjs` は直前の連続コメントを全部つなぐので、ラベルが無いと**撤去メモが説明欄に出る**）。
  if (stub.id === 'UNDER_SIGNI_TO_ENERGY') {
    // SELECT_TARGET後の処理：lastProcessedCardsにカードがある場合
    if (ctx.lastProcessedCards?.length) {
      const movedUTE = ctx.lastProcessedCards[0];
      const newSigniUTE2 = ctx.ownerState.field.signi.map(stack => {
        if (!stack?.includes(movedUTE)) return stack;
        const filtered = stack.filter(c => c !== movedUTE);
        return filtered.length > 0 ? filtered : null;
      }) as (string[] | null)[];
      const newOwnerUTE2 = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi: newSigniUTE2 }, energy: [...ctx.ownerState.energy, movedUTE] };
      return done(addLog({ ...ctx, ownerState: newOwnerUTE2 },
        `${ctx.cardMap.get(movedUTE)?.CardName ?? movedUTE}をエナゾーンへ（シグニ下から）`));
    }
    // ソースゾーンのシグニ下カードを収集
    const srcZoneUTE = ctx.sourceCardNum
      ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum)
      : ctx.ownerState.field.signi.findIndex(s => s && s.length > 1);
    if (srcZoneUTE < 0) return done(addLog(ctx, 'シグニの下にカードなし'));
    const stackUTE = ctx.ownerState.field.signi[srcZoneUTE] ?? [];
    const underCardsUTE = stackUTE.slice(0, -1); // 最前面以外（下のカード群）
    if (underCardsUTE.length === 0) return done(addLog(ctx, 'シグニの下にカードなし'));
    if (underCardsUTE.length === 1) {
      // 1枚のみ→直接エナへ
      const movedUTE = underCardsUTE[0];
      const newStackUTE = stackUTE.filter(c => c !== movedUTE);
      const newSigniUTE = [...ctx.ownerState.field.signi] as (string[] | null)[];
      newSigniUTE[srcZoneUTE] = newStackUTE.length > 0 ? newStackUTE : null;
      const newOwnerUTE = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi: newSigniUTE }, energy: [...ctx.ownerState.energy, movedUTE] };
      return done(addLog({ ...ctx, ownerState: newOwnerUTE },
        `${ctx.cardMap.get(movedUTE)?.CardName ?? movedUTE}をエナゾーンへ（シグニ下から）`));
    }
    // 複数枚→SELECT_TARGET
    const contUTE: StubAction = { type: 'STUB', id: 'UNDER_SIGNI_TO_ENERGY' };
    return needsInteraction(addLog(ctx, 'シグニ下のカードを選択（エナゾーンへ）'), {
      type: 'SELECT_TARGET', candidates: underCardsUTE, count: 1, optional: false,
      targetScope: 'self_field', thenAction: contUTE as EffectAction,
    });
  }
  // デッキトップを公開してレベル一致なら手札に加える
  if (stub.id === 'DECK_TOP_CHECK_LEVEL_HAND') {
    const declaredLv = ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level;
    if (ctx.ownerState.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    if (ctx.ownerState.reveal_count_plus_one_this_turn && stub.value === undefined) return askRevealPlusOneStub(stub, ctx);
    if (stub.value === 'plus') {
      const r = revealTwoByDeclaredLevel(declaredLv, 'hand', ctx);
      return done({ ...r, ownerState: consumeDeclaredGuardRestrictLevel(r.ownerState) });
    }
    const topCard = ctx.ownerState.deck[0];
    const topData = ctx.cardMap.get(topCard);
    if (isSigniOfLevel(topData, declaredLv)) {
      const newDeck = ctx.ownerState.deck.slice(1);
      // 宣言数字はこのデッキトップ判定で消費する。⚠**§6.4 O-41 で宣言値の保存先は `declared_number` へ分離済み**
      //   ＝この consume は旧保存先（`declared_guard_restrict_level`）に残った値を掃除する後方互換の1本。
      const newOwner = consumeDeclaredGuardRestrictLevel({ ...ctx.ownerState, deck: newDeck, hand: [...ctx.ownerState.hand, topCard] });
      return done(addLog({ ...ctx, ownerState: newOwner },
        `デッキトップ公開：${topData?.CardName ?? topCard}（Lv${declaredLv}）→手札`));
    }
    const name = topData?.CardName ?? topCard;
    const lv = topData?.Level ?? '?';
    // 一致しない場合もデッキトップに戻す（移動なし）。宣言数字は消費済みのためクリア。
    const newOwnerNM = consumeDeclaredGuardRestrictLevel(ctx.ownerState);
    return done(addLog({ ...ctx, ownerState: newOwnerNM }, `デッキトップ公開：${name}（Lv${lv}）→不一致、デッキトップに戻す`));
  }
  // 表示: 対戦相手の手札を見て無色ではないシグニを1枚選び、捨てさせる
  // 🔴旧＝このターンに別の効果で数字を宣言していると、無色を除かずそのレベルで絞っていた（`WX16-066`）。
  if (stub.id === 'LOOK_OPP_HAND_DISCARD_SIGNI') {
    const oppHandLOD = ctx.otherState.hand;
    const candsLOD = oppHandLOD.filter(cn => {
      const c = ctx.cardMap.get(cn);
      if (!isSigniCard(c)) return false;
      const color = c?.Color ?? '';
      return color.length > 0 && color !== '無';
    });
    if (candsLOD.length === 0) return showOppHand(addLog(ctx, '対戦相手の手札に捨てさせるシグニなし'));
    const discardLOD: TrashAction = {
      type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: 1 },
    };
    return selectOrInteract(candsLOD, 1, false, 'opp_hand', discardLOD as EffectAction, undefined, ctx);
  }
  // デッキ上を公開し、宣言したレベルのシグニならエナゾーンへ
  if (stub.id === 'DECK_TOP_CHECK_LEVEL_ENERGY') {
    if (ctx.ownerState.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const declaredLvDTE = ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level;
    if (ctx.ownerState.reveal_count_plus_one_this_turn && stub.value === undefined) return askRevealPlusOneStub(stub, ctx);
    if (stub.value === 'plus') return done(revealTwoByDeclaredLevel(declaredLvDTE, 'energy', ctx));
    const topCardDTE = ctx.ownerState.deck[0];
    const topDataDTE = ctx.cardMap.get(topCardDTE);
    const topNameDTE = topDataDTE?.CardName ?? topCardDTE;
    if (isSigniOfLevel(topDataDTE, declaredLvDTE)) {
      const newDeckDTE = ctx.ownerState.deck.slice(1);
      const newOwnerDTE = { ...ctx.ownerState, deck: newDeckDTE, energy: [...ctx.ownerState.energy, topCardDTE] };
      return done(addLog({ ...ctx, ownerState: newOwnerDTE },
        `デッキトップ公開：${topNameDTE}（Lv${declaredLvDTE}）→エナゾーンへ`));
    }
    return done(addLog(ctx, `デッキトップ公開：${topNameDTE}（Lv${topDataDTE?.Level ?? '?'}）→条件不一致`));
  }
  // ルリグレベル合計に基づくパワー修正（自分のルリグ全体のレベル合計を参照）
  // 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝単価は payload（`powerPerUnit`）で受け取る。**
  //   ⚠**payload が無い宣言は何もしない**（fail-closed）。
  if (stub.id === 'POWER_MOD_BY_LRIG_LEVEL_SUM') {
    const specPMLS = stub.powerPerUnit;
    const lrigLvSum = (ctx.ownerState.field.lrig ?? []).reduce((acc, cn) => {
      const lv = parseInt(ctx.cardMap.get(cn)?.Level ?? '0');
      return acc + (isNaN(lv) ? 0 : lv);
    }, 0);
    if (specPMLS) {
      const divisorPMLS = specPMLS.per || 1;
      const deltaPMLS = specPMLS.delta;
      const totalDeltaPMLS = Math.floor(lrigLvSum / divisorPMLS) * deltaPMLS;
      if (totalDeltaPMLS !== 0) {
        // 自シグニ（sourceCardNum）に適用、なければ全自シグニ
        const selfTargetPMLS = ctx.sourceCardNum;
        const modsPMLS = [...(ctx.ownerState.temp_power_mods ?? [])];
        if (selfTargetPMLS && fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === selfTargetPMLS)) {
          modsPMLS.push({ cardNum: selfTargetPMLS, delta: totalDeltaPMLS });
        } else {
          for (let zi = 0; zi < 3; zi++) {
            const top = ctx.ownerState.field.signi[zi]?.at(-1);
            if (top) modsPMLS.push({ cardNum: top, delta: totalDeltaPMLS });
          }
        }
        return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: modsPMLS } },
          `パワー${totalDeltaPMLS > 0 ? '+' : ''}${totalDeltaPMLS}（ルリグレベル合計${lrigLvSum}）`));
      }
    }
    return done(addLog(ctx, specPMLS ? `パワー修正なし（ルリグレベル合計${lrigLvSum}）` : '[未実装] ルリグレベル合計比例パワー修正（payload なし）'));
  }
  // 自場シグニの色の種類数×delta → 1体相手シグニパワー修正（SELECT_TARGET→自己再帰）
  if (stub.id === 'POWER_MOD_BY_COLOR_VARIETY') {
    const colorSetPMCV = new Set<string>();
    for (let zi = 0; zi < 3; zi++) {
      const top = ctx.ownerState.field.signi[zi]?.at(-1);
      if (top) {
        const colors = splitColors(ctx.cardMap.get(top)?.Color);
        for (const c of colors) colorSetPMCV.add(c);
      }
    }
    const varietyPMCV = colorSetPMCV.size;
    // 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝単価は payload（`powerPerUnit`）で受け取る。**
    //   🔴旧実装は原文 regex が外れると**既定 `-3000`**＝原文に無い数値を焼き込んでいた。
    const specPMCV = stub.powerPerUnit;
    if (!specPMCV) return done(addLog(ctx, '[未実装] 色の種類比例パワー修正（payload なし）'));
    const divisorPMCV = specPMCV.per || 1;
    const deltaPMCV = specPMCV.delta;
    const totalDeltaPMCV = Math.floor(varietyPMCV / divisorPMCV) * deltaPMCV;
    // 既にターゲット選択済みなら適用
    const existPMCV = (ctx.lastProcessedCards ?? []).find(cn => fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn));
    if (existPMCV) {
      const modsPMCV = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: existPMCV, delta: totalDeltaPMCV }];
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsPMCV } },
        `${ctx.cardMap.get(existPMCV)?.CardName ?? existPMCV}のパワー${totalDeltaPMCV}（色${varietyPMCV}種）`));
    }
    const oppCandsPMCV = fieldCandidates(ctx.otherState, { cardType: 'シグニ' }, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.otherState, ctx));
    if (oppCandsPMCV.length === 0) return done(addLog(ctx, '相手シグニなし'));
    // 🔴**継続ステップにも payload を積む**（自己再帰する受け皿。第59バッチの教訓）。
    const contPMCV: StubAction = { type: 'STUB', id: 'POWER_MOD_BY_COLOR_VARIETY', powerPerUnit: specPMCV };
    const noopPMCV: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return selectOrInteract(oppCandsPMCV, 1, false, 'opp_field', noopPMCV as EffectAction, contPMCV as EffectAction, ctx);
  }
  // アタックしたシグニのレベルに基づくパワー修正
  // 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝単価と対象の奇偶は payload（`powerPerUnit`）で受け取る。**
  //   🔴`WXK10-084` は奇偶2能力が同居する＝**効果単位で刻まないと必ず片方へ倒れる**
  //     （旧はブロック読みで回避していたが、それでも原文依存だった）。
  //   ⚠**payload が無い宣言は何もしない**（fail-closed）。
  if (stub.id === 'POWER_MOD_BY_ATTACKER_LEVEL') {
    const specPMAL = stub.powerPerUnit;
    if (!specPMAL) return done(addLog(ctx, '[未実装] アタッカーレベル比例パワー修正（payload なし）'));
    // §6.4 O-23: 原文は「**アタックしたその**シグニのレベル１につき」＝倍率はアタッカーのレベル。
    // `WXK10-084-E1/E2` は `triggerScope:'any_ally'` なので**能力の持ち主（sourceCardNum）と
    // アタッカーは別物になりうる**（別の＜トリック＞シグニがアタックしても発火する）。
    // ⚠自身がアタックした場合は両コレクタとも `triggeringCardNum === attacker === source` を積むので挙動不変
    //   （`collectAttackerSelfTriggers`＝`triggerCollect.ts:3534`／`collectFieldTriggers` の any_ally＝`:3649`）。
    const attackerNumPMAL = ctx.triggeringCardNum ?? ctx.sourceCardNum;
    const attackerLvPMAL = fieldLevelOf(attackerNumPMAL ?? '', ctx.ownerState, ctx.otherState, ctx.cardMap) || 0;
    if (attackerLvPMAL === 0) return done(addLog(ctx, `パワー修正なし（アタッカーLv${attackerLvPMAL}）`));
    const divisorPMAL = specPMAL.per || 1;
    const deltaPMAL = specPMAL.delta;
    const totalDeltaPMAL = Math.floor(attackerLvPMAL / divisorPMAL) * deltaPMAL;
    // 対象シグニが未選択なら SELECT_TARGET で相手シグニを選ぶ（レベル奇数/偶数でフィルタ）
    if (!ctx.lastProcessedCards?.length) {
      const parityPMAL = specPMAL.targetParity;
      const oppCandsPMAL = dropShadowedTargets(fieldSigniStacks(ctx.otherState).flatMap(s => {
        const top = s?.at(-1);
        if (!top) return [];
        if (parityPMAL) {
          const lv = fieldLevelOf(top, ctx.otherState, undefined, ctx.cardMap) || 0;
          if (parityPMAL === 'odd' && lv % 2 === 0) return [];
          if (parityPMAL === 'even' && lv % 2 === 1) return [];
        }
        return [top];
      }), 'opp_field', ctx);
      if (oppCandsPMAL.length === 0) return done(addLog(ctx, '対象相手シグニなし'));
      // 🔴**継続ステップにも payload を積む**＝この受け皿は SELECT_TARGET のあと**自分自身へ再入**する。
      //   積み忘れると2周目が payload 無し＝fail-closed で**何も起きない**（第59バッチで golden が捕捉）。
      const contPMAL: StubAction = { type: 'STUB', id: 'POWER_MOD_BY_ATTACKER_LEVEL', powerPerUnit: specPMAL };
      return needsInteraction(addLog(ctx, '対象シグニを選択（アタッカーレベルによるパワー修正）'), {
        type: 'SELECT_TARGET', candidates: oppCandsPMAL, count: 1, optional: false,
        targetScope: 'opp_field', thenAction: contPMAL as EffectAction,
      });
    }
    const modsPMAL = [...(ctx.otherState.temp_power_mods ?? [])];
    for (const cn of ctx.lastProcessedCards) modsPMAL.push({ cardNum: cn, delta: totalDeltaPMAL });
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsPMAL } },
      `パワー${totalDeltaPMAL > 0 ? '+' : ''}${totalDeltaPMAL}（アタッカーLv${attackerLvPMAL}）`));
  }
  // トラッシュしたシグニのレベル×-2000 → 1体相手シグニパワー修正（SELECT→INTERNAL）
  if (stub.id === 'POWER_MOD_BY_TRASHED_SIGNI_LEVEL') {
    const lastTrashedPMTSL = ctx.ownerState.trash.at(-1) ?? '';
    const cardPMTSL = ctx.cardMap.get(lastTrashedPMTSL);
    if (stub.value === undefined && levelChoicesOf(cardPMTSL).length > 1) return askLevelAs(lastTrashedPMTSL, ctx, lv => ({ ...stub, value: lv } as EffectAction));
    const lvPMTSL = typeof stub.value === 'number' ? stub.value : levelChoicesOf(cardPMTSL)[0] ?? 0;
    if (lvPMTSL === 0) return done(addLog(ctx, 'パワー修正（トラッシュシグニLv0）'));
    const oppCandsPMTSL = fieldCandidates(ctx.otherState, { cardType: 'シグニ' }, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.otherState, ctx));
    if (oppCandsPMTSL.length === 0) return done(addLog(ctx, '相手シグニなし'));
    const noopPMTSL: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    const contPMTSL: StubAction = { type: 'STUB', id: 'INTERNAL_PMBTSL_APPLY', value: lvPMTSL };
    return selectOrInteract(oppCandsPMTSL, 1, false, 'opp_field', noopPMTSL as EffectAction, contPMTSL as EffectAction, ctx);
  }
  if (stub.id === 'INTERNAL_PMBTSL_APPLY') {
    const selected = ctx.lastProcessedCards ?? [];
    if (selected.length === 0) return done(addLog(ctx, '対象なし'));
    const lastTrIPMTSL = ctx.ownerState.trash.at(-1) ?? '';
    const lvIPMTSL = typeof stub.value === 'number' ? stub.value : 0;
    const deltaIPMTSL = -(lvIPMTSL * 2000);
    const modsIPMTSL = [...(ctx.otherState.temp_power_mods ?? [])];
    for (const cn of selected) modsIPMTSL.push({ cardNum: cn, delta: deltaIPMTSL });
    const nameIPMTSL = ctx.cardMap.get(lastTrIPMTSL)?.CardName ?? lastTrIPMTSL;
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsIPMTSL } },
      `${selected.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・')}のパワー${deltaIPMTSL}（${nameIPMTSL} Lv${lvIPMTSL}）`));
  }
  // 自シグニのパワーの半分だけ全相手シグニをパワーマイナス
  if (stub.id === 'ALL_OPP_SIGNI_POWER_DOWN_HALF') {
    const selfPowerAOSPDH = ctx.effectivePowers?.get(ctx.sourceCardNum ?? '')
      ?? parseInt(ctx.cardMap.get(ctx.sourceCardNum ?? '')?.Power ?? '0', 10);
    const halfPowerAOSPDH = Math.floor(selfPowerAOSPDH / 2);
    if (halfPowerAOSPDH > 0) {
      const modsAOSPDH = [...(ctx.otherState.temp_power_mods ?? [])];
      for (let zi = 0; zi < 3; zi++) {
        const top = ctx.otherState.field.signi[zi]?.at(-1);
        if (top) modsAOSPDH.push({ cardNum: top, delta: -halfPowerAOSPDH });
      }
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsAOSPDH } },
        `全相手シグニパワー-${halfPowerAOSPDH}（自パワー${selfPowerAOSPDH}の半分）`));
    }
    return done(addLog(ctx, '全相手シグニパワー半減（自パワー0）'));
  }
  // エナゾーンからカード1枚選んでトラッシュ（SELECT→INTERNAL）
  if (stub.id === 'ENERGY_TO_TRASH') {
    const selfEnergyETT = ctx.ownerState.energy;
    if (selfEnergyETT.length === 0) return done(addLog(ctx, 'エナゾーンにカードなし'));
    const noopETT: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT', pickVerb: 'トラッシュに置く' };
    const contETT: StubAction = { type: 'STUB', id: 'INTERNAL_ENERGY_TO_TRASH' };
    return needsInteraction(addLog(ctx, 'エナゾーンからカードを選択（トラッシュへ）'), {
      type: 'SELECT_TARGET', candidates: selfEnergyETT, count: 1, optional: false,
      targetScope: 'self_energy', thenAction: noopETT as EffectAction, continuation: contETT as EffectAction,
    });
  }
  // ENERGY_TO_TRASH の後処理：選択したエナカードをトラッシュへ
  if (stub.id === 'INTERNAL_ENERGY_TO_TRASH') {
    const selectedETT = ctx.lastProcessedCards ?? [];
    if (selectedETT.length === 0) return done(addLog(ctx, 'なし'));
    const newEnergyETT = ctx.ownerState.energy.filter(cn => !selectedETT.includes(cn));
    const newTrashETT = [...ctx.ownerState.trash, ...selectedETT];
    const newOwnerETT = { ...ctx.ownerState, energy: newEnergyETT, trash: newTrashETT };
    const nameETT = selectedETT.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・');
    return done(addLog({ ...ctx, ownerState: newOwnerETT }, `エナゾーン：${nameETT}→トラッシュ`));
  }
  // 🏁**`POWER_BY_CHARM_COUNT` は撤去した**（2026-09-03 §5.3 `O-60` 第29バッチ）。
  //   旧実装は `EffectText + BurstText` に `/チャーム(\d*)(?:個|枚)?につき([－＋]\d+)/` を当てて単価を読み、
  //   🔴**自分の場のチャームしか数えず**（原文「**場にある**」＝両者）、しかも修正先を
  //   **対戦相手のシグニ**へ積んでいた（原文は「**この**シグニのパワーは」＝真逆）。
  //   いまは parser が typed `POWER_MODIFY_PER_CHARM{sourceOwner:'any', sourceLocation:'field'}` を出し、
  //   `calcFieldPowers` の CONTINUOUS 経路が解く（受け皿は live 3効果で先に稼働していた）。

  // 🏁**`POWER_BY_ENERGY_COLOR_VARIETY` は撤去した**（2026-09-03 §5.3 `O-60` 第30バッチ）。
  //   旧実装は `EffectText + BurstText` の regex で単価を読み、**色の限定は一切見ずに5色すべて**を数えていた
  //   （`WXK11-063` の原文は「**白、赤、緑、黒**の色１種類につき」＝**青を数えない**＝1色ぶん過剰）。
  //   いまは parser が typed `POWER_MODIFY_PER_ENERGY_COLOR{colors:[…]}` を出し、
  //   `calcFieldPowers` の CONTINUOUS 経路が解く（受け皿は同型5効果で先に稼働していた）。

  // 🏁**`POWER_BY_RISE_SIGNI_COUNT` は撤去した**（2026-09-03 §5.3 `O-60` 第31バッチ）。
  //   旧実装は ①`EffectText` に「ライズシグニ…体につき」（**実在しない綴り**）を当てて単価を読み
  //   ②数える対象を「**スタックが2枚以上のゾーン**」で近似（《ライズアイコン》の有無を見ていない）
  //   ③修正先を**対戦相手のシグニ**に積んでいた（原文は「**この**シグニのパワーは」＝真逆）。
  //   いまは parser が typed `POWER_MODIFY_PER_FIELD{countFilter:{hasRiseIcon:true}}` を出す。

  // 🏁**`POWER_MOD_BY_FRONT_LEVEL` は撤去した**（2026-09-03 §5.3 `O-60` 第32バッチ）。
  //   旧実装は `EffectText` の regex で単価を読むだけでなく、**2つとも裏返して**いた＝
  //   ①正面ゾーンを `otherState.field.signi[zi]`（**同じ添字**）で引いていた（正面は `2 - zi`）
  //   ②修正先を**効果元自身**に積んでいた（原文は「この**シグニの正面のシグニ**のパワーを」）。
  //   いまは parser が `POWER_MODIFY{filter:{frontOfSelf:true}, deltaPerTargetLevel:true}` を出し、
  //   `calcFieldPowers` の `frontOfSelf` 分岐が**正面シグニ自身のレベル**を掛ける。

  // 🏁**`INFECTED_SIGNI_POWER_DOWN_BY_LEVEL` は撤去した**（2026-09-03 §5.3 `O-60` 第25バッチ）。
  //   旧実装は `EffectText + BurstText` に `/ウイルス.*?シグニのレベル(\d*)につき([－＋]\d+)/` を当てていたが、
  //   原文は「**感染状態**のシグニ」なので**1本も当たらず**、当たった場合でも
  //   **感染シグニのレベルの合計**を**相手の全シグニ**（非感染も含む）へ掛ける別物だった。
  //   いまは parser が `POWER_MODIFY{filter:{infected:true}, deltaPerTargetLevel:true}` を出し、
  //   `calcFieldPowers` の CONTINUOUS 経路が**各シグニ自身のレベル**を掛ける。

  // 自シグニパワーの2倍を全相手シグニにマイナス
  // DOUBLE_OWN_POWER_MINUS: 対象シグニへの自分効果パワー-を2倍にする（SELECT_TARGET + フラグ設置）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに生ID `SELECT_TARGET` が漏れていた。
  // 表示: 対象のシグニが受ける、あなたの効果によるパワーのマイナスを2倍にする
  if (stub.id === 'DOUBLE_OWN_POWER_MINUS') {
    // ⚠**対象は `storedTargetCards` も見る**（§6.4 O-28）＝`SELECT_TARGET_ONLY → STORE` の正準形から来る
    //   経路では `lastProcessedCards` が後続で上書きされうる。
    const targetDOPM = [...(ctx.storedTargetCards ?? []), ...(ctx.lastProcessedCards ?? [])].find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn)
    );
    if (!targetDOPM) {
      const oppSigniDOPM = dropShadowedTargets(fieldSigniStacks(ctx.otherState)
        .map(stack => stack?.at(-1))
        .filter((cn): cn is string => !!cn), 'opp_field', ctx);
      if (oppSigniDOPM.length === 0) return done(addLog(ctx, '2倍パワー-：相手シグニなし'));
      const noopDOPM: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      const contDOPM: StubAction = { type: 'STUB', id: 'DOUBLE_OWN_POWER_MINUS', ...(stub.gained ? { gained: true } : {}) };
      return needsInteraction(addLog(ctx, 'このターン自分効果でパワー-を2倍にするシグニを選択'), {
        type: 'SELECT_TARGET', candidates: oppSigniDOPM, count: 1, optional: false,
        targetScope: 'opp_field', thenAction: noopDOPM as EffectAction,
        continuation: contDOPM as EffectAction,
      });
    }
    // 🔴**フラグは「そのシグニを持つ側」の state に積む**（§6.4 O-28）＝`calcFieldPowers` の
    //   `applyTempMods(state, …)` は **`state.double_power_minus_targets_this_turn`** を読み、`state.temp_power_mods`
    //   （＝そのプレイヤーのシグニに掛かる修正）にだけ適用する。従来は相手シグニを選んでおきながら
    //   **自分の state** へ積んでいたので、倍化が一度も効かなかった。
    // 🆕2026-12-22（§5.3 `O-605`・`WXK08-049-E2`）＝「それは「【常】：このシグニのパワーが－される場合、代わりに２倍－される。」を**得る**」＝
    //   シグニの能力（誰の効果のマイナスでも倍・能力を失えば消える）。読み手は `collectOuterMinusMultipliers`。
    if (stub.gained) {
      return done(addLog({ ...ctx, otherState: withGrantedEffect(ctx.otherState, [targetDOPM],
        gainedStub(`${ctx.sourceEffectId ?? ''}-GAINED`, { type: 'STUB', id: 'SELF_POWER_MINUS_DOUBLED' })) },
        `${cardOf(ctx.cardMap, targetDOPM)?.CardName ?? targetDOPM}は「このシグニのパワーが－される場合、代わりに２倍－される」を得る`));
    }
    const existingDOPM = ctx.otherState.double_power_minus_targets_this_turn ?? [];
    const newOtherDOPM = { ...ctx.otherState, double_power_minus_targets_this_turn: [...existingDOPM, targetDOPM] };
    return done(addLog({ ...ctx, otherState: newOtherDOPM },
      `${ctx.cardMap.get(targetDOPM)?.CardName ?? targetDOPM}へのパワー-を2倍に設定`));
  }
  // CHARM_POWER_MINUS_MULTIPLIER（§6.4 O-10・続き507）＝`WX25-P2-103-E1` の選択肢②
  // 「それに【チャーム】が付いている場合、このターン、あなたの効果によってそれのパワーが－される場合、
  //  代わりに３倍－される」。上の 2倍版（`DOUBLE_OWN_POWER_MINUS`）の**倍率つき＋チャーム条件**版。
  // 🔑倍率は `power_minus_multipliers_this_turn`（相手 state ＝**修正を受ける側**に積む）。
  //   ⚠2倍版と同じで、自分の state に積むと `calcFieldPowers` が一度も読まない（続き503 で踏んだ罠）。
  if (stub.id === 'CHARM_POWER_MINUS_MULTIPLIER') {
    const targetCPM = [...(ctx.storedTargetCards ?? []), ...(ctx.lastProcessedCards ?? [])].find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn)
    );
    if (!targetCPM) {
      const oppSigniCPM = dropShadowedTargets(fieldSigniStacks(ctx.otherState)
        .map(stack => stack?.at(-1))
        .filter((cn): cn is string => !!cn), 'opp_field', ctx);
      if (oppSigniCPM.length === 0) return done(addLog(ctx, '3倍パワー-：相手シグニなし'));
      return needsInteraction(addLog(ctx, 'このターン自分効果でパワー-を3倍にするシグニを選択'), {
        type: 'SELECT_TARGET', candidates: oppSigniCPM, count: 1, optional: false,
        targetScope: 'opp_field',
        thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as unknown as EffectAction,
        continuation: { type: 'STUB', id: 'CHARM_POWER_MINUS_MULTIPLIER' } as unknown as EffectAction,
      });
    }
    // ⚠**「【チャーム】が付いている場合」は条件**＝付いていなければ何も起きない（倍率も積まない）。
    const zoneCPM = ctx.otherState.field.signi.findIndex(s => s?.at(-1) === targetCPM);
    const hasCharmCPM = (ctx.otherState.field.signi_charms?.[zoneCPM] ?? null) !== null;
    const nameCPM = cardOf(ctx.cardMap, targetCPM)?.CardName ?? targetCPM;
    if (!hasCharmCPM) return done(addLog(ctx, `${nameCPM}に【チャーム】が付いていないため何も起きない`));
    const multiplier = typeof stub.value === 'number' ? stub.value : 3;
    const existingCPM = ctx.otherState.power_minus_multipliers_this_turn ?? {};
    return done(addLog({
      ...ctx,
      otherState: {
        ...ctx.otherState,
        power_minus_multipliers_this_turn: {
          ...existingCPM,
          [targetCPM]: (existingCPM[targetCPM] ?? 1) * multiplier,
        },
      },
    }, `${nameCPM}へのパワー-を${multiplier}倍に設定`));
  }
  // 全自シグニのパワーを2倍にする（現在値と同量をデルタ追加）
  if (stub.id === 'POWER_DOUBLE_ALL') {
    const modsPDA = [...(ctx.ownerState.temp_power_mods ?? [])];
    let boostedPDA = 0;
    // 🆕2026-12-06（§5.8 `WX07-029`）＝チアゾーンのシグニも「あなたのシグニ」（`fieldSigniStacks`）・同名2体目（instance id）の印刷パワーも読む。
    for (const stackPDA of fieldSigniStacks(ctx.ownerState)) {
      const top = stackPDA?.at(-1);
      if (!top) continue;
      const curPw = ctx.effectivePowers?.get(top) ?? parseInt(cardOf(ctx.cardMap, top)?.Power ?? '0', 10);
      modsPDA.push({ cardNum: top, delta: curPw });
      boostedPDA++;
    }
    if (boostedPDA > 0)
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: modsPDA } },
        `全自シグニのパワー×2（${boostedPDA}体）`));
    return done(addLog(ctx, '自場にシグニなし'));
  }
  // COPY_TARGET_POWER: 対象シグニのパワーを自シグニの基本パワーにする
  if (stub.id === 'COPY_TARGET_POWER') {
    const selfCnCTP = ctx.sourceCardNum;
    const targetCnCTP = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn) ||
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn)
    );
    if (!selfCnCTP) return done(addLog(ctx, 'パワーコピー不可（自シグニなし）'));
    if (!targetCnCTP) {
      // ターゲット未選択 → SELECT_TARGET してからCOPY_TARGET_POWERを再実行
      const allFieldCTP = dropShadowedTargets([
        ...fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1)).filter((c): c is string => !!c),
        ...fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string => !!c),
      ], 'both_field', ctx);   // 公式FAQ `WXDi-P09-051`＝このシグニ自身も対象にできる
      if (allFieldCTP.length === 0) return done(addLog(ctx, 'コピー対象シグニなし'));
      // 対象選択の pause を跨いでも期限 payload を落とさない。
      const contCTP: StubAction = { ...stub, type: 'STUB', id: 'COPY_TARGET_POWER' };
      const noopCTP: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      return needsInteraction(addLog(ctx, 'パワーをコピーするシグニを選択'), {
        type: 'SELECT_TARGET', candidates: allFieldCTP, count: 1, optional: false,
        targetScope: 'both_field', thenAction: noopCTP as EffectAction,
        continuation: contCTP as EffectAction,
      });
    }
    const targetPwCTP = ctx.effectivePowers?.get(targetCnCTP) ?? parseInt(ctx.cardMap.get(targetCnCTP)?.Power ?? '0', 10);
    // 🔴2026-12-26（公式FAQ `WXDi-P09-051`・`PR-K021`）＝変わるのは**基本パワーだけ**＝既に掛かっている＋／－はそのまま残る。
    //   旧＝いまの実効パワーとの差を足していた＝＋3000 が掛かったシグニが「対象と同じ値」で止まっていた。
    const keyCTP = stub.copyTargetPowerUntilOppTurnEnd ? 'power_mods_until_opp_turn' as const : 'temp_power_mods' as const;
    const modsCTP = withBasePowerSet(ctx.ownerState[keyCTP], selfCnCTP, targetPwCTP, ctx);
    const newOwnerCTP = { ...ctx.ownerState, [keyCTP]: modsCTP };
    return done(addLog({ ...ctx, ownerState: newOwnerCTP },
      `${ctx.cardMap.get(selfCnCTP)?.CardName ?? selfCnCTP}のパワーを${targetPwCTP}にコピー（${ctx.cardMap.get(targetCnCTP)?.CardName ?? targetCnCTP}から）`));
  }
  // 自パワーに合わせて相手シグニのパワーを設定
  if (stub.id === 'SET_OPP_SIGNI_POWER_BY_SELF_POWER') {
    // 対戦相手のシグニ1体のパワーを自シグニのパワーと同じだけ－する
    const selfPwSOSP = ctx.effectivePowers?.get(ctx.sourceCardNum ?? '')
      ?? parseInt(ctx.cardMap.get(ctx.sourceCardNum ?? '')?.Power ?? '0', 10);
    const targetSOSP = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn),
    );
    if (targetSOSP) {
      const modsSOSP = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: targetSOSP, delta: -selfPwSOSP }];
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsSOSP } },
        `${ctx.cardMap.get(targetSOSP)?.CardName ?? targetSOSP}のパワーを${selfPwSOSP}だけ減少`));
    }
    const oppCandsSOSP = dropShadowedTargets(fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn), 'opp_field', ctx);
    if (oppCandsSOSP.length === 0) return done(addLog(ctx, '相手シグニなし'));
    const applySOSP: StubAction = { type: 'STUB', id: 'SET_OPP_SIGNI_POWER_BY_SELF_POWER' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: oppCandsSOSP, count: 1, optional: false,
      targetScope: 'opp_field', thenAction: applySOSP as EffectAction,
    });
  }
  // 宣言した数だけデッキ上からトラッシュへ
  if (stub.id === 'DECK_TOP_DECLARED_NUM_TRASH') {
    const declaredNumDTDT = ctx.ownerState.declared_number ?? ctx.ownerState.declared_guard_restrict_level ?? 1;
    const topCardsDTDT = ctx.ownerState.deck.slice(0, declaredNumDTDT);
    // 🆕2026-12-16＝0 を宣言できるようになった（数字の入力）＝0枚は「デッキなし」ではない。
    if (declaredNumDTDT <= 0) return done(addLog(ctx, 'デッキの上から0枚トラッシュに置く（宣言数0）'));
    if (topCardsDTDT.length === 0) return done(addLog(ctx, 'デッキなし'));
    const newOwnerDTDT = {
      ...ctx.ownerState,
      deck: ctx.ownerState.deck.slice(declaredNumDTDT),
      trash: [...ctx.ownerState.trash, ...topCardsDTDT],
    };
    return done(addLog({ ...ctx, ownerState: newOwnerDTDT },
      `デッキ上${topCardsDTDT.length}枚→トラッシュ（宣言数${declaredNumDTDT}）`));
  }

  // 🆕§5.3 `O-566`（2026-12-03）＝`WXK02-004-E2`「それをバニッシュする。あなたのデッキの上から**そのシグニのレベル**と
  //   同じ枚数のカードをトラッシュに置く」。🔴旧実装は**自分の場のシグニのレベル合計**を数えていた（実測10枚）。
  //   ⇒ 直前の BANISH が `lastProcessedCards` に残した**バニッシュしたシグニ**のレベルを読む（live はこの1効果だけ）。
  // 表示: デッキの上から、バニッシュしたシグニのレベルと同じ枚数をトラッシュに置く
  if (stub.id === 'TRASH_FROM_DECK_PER_SIGNI_LEVEL') {
    const banishedTFDPSL = ctx.lastProcessedCards?.[0];
    const lvSumTFDPSL = banishedTFDPSL ? (parseInt(cardOf(ctx.cardMap, banishedTFDPSL)?.Level ?? '0') || 0) : 0;
    if (lvSumTFDPSL === 0 || ctx.ownerState.deck.length === 0)
      return done(addLog(ctx, `デッキトップトラッシュ不可（Lv合計${lvSumTFDPSL}）`));
    const trashCountTFDPSL = Math.min(lvSumTFDPSL, ctx.ownerState.deck.length);
    const newOwnerTFDPSL = {
      ...ctx.ownerState,
      deck: ctx.ownerState.deck.slice(trashCountTFDPSL),
      trash: [...ctx.ownerState.trash, ...ctx.ownerState.deck.slice(0, trashCountTFDPSL)],
    };
    return done(addLog({ ...ctx, ownerState: newOwnerTFDPSL },
      `デッキ上${trashCountTFDPSL}枚→トラッシュ（バニッシュしたシグニのレベル${lvSumTFDPSL}）`));
  }
  // 🆕§5.0 実装キュー 第221バッチ＝`WX18-038-BURST`（原文「対戦相手の場にある【チャーム】の数に
  //   １を加えた枚数のカードを引く」）。旧実装は①**自分の**場のチャームを数え②**+1もしない**③チャーム0で
  //   「引かない」（原文はチャーム0でも1枚は引く）＝所有者・枚数の二重の誤り。live 母集団はこの1効果のみ
  //   （`census:population -- "場にある【チャーム】の数" --json DRAW_BY_CHARM_COUNT` で確認済み）。
  if (stub.id === 'DRAW_BY_CHARM_COUNT') {
    // 🔴2026-12-06（§5.8 `WX18-038-BURST`）＝旧＝山札から手札へ直接移していた＝ドローの記録・「引いたとき」の誘発・
    //   山札が尽きたときのリフレッシュ・引けない封じを通らなかった。⇒ 数だけ数えて DRAW に任せる。
    const charmCountDBCC = charmsOnField(ctx.otherState).length;
    return exec({ type: 'DRAW', owner: 'self', count: charmCountDBCC + 1 } as EffectAction,
      addLog(ctx, `対戦相手の【チャーム】${charmCountDBCC}個＋1枚引く`));
  }
  // 🗑§5.3 `O-188` 第6バッチ（2026-09-01）＝`BANISH_MULTI_COLOR_SIGNI` のハンドラを削除した。
  //   唯一の利用元 `WXK05-030-E1` の原文は「対戦相手の白、赤、青、緑、黒のシグニを**それぞれ１体**対象とし、
  //   それらを**トラッシュに置く**」で、ここの実装（**2色以上を持つ相手シグニを選択させずに全部バニッシュ**）は
  //   選択・配分・destination のどれも原文と違っていた。⇒ parser と `manualEffects.ts` の両方を
  //   `TRASH{SIGNI, selectionConstraint.groups}`（色ごと1体）へ typed 化した。
  // §6.4 O-24：`OPP_TRASH_FIELD_SIGNI_AND_ENERGY` は**削除した**（相手の場のシグニ全部＋エナ全部を流す
  // 過剰実行だった）。原文どおり「シグニ1体＋エナ1枚を**対戦相手が**選ぶ」は parser が
  // `SEQUENCE[TRASH{SIGNI opponent,opponentSelects}, TRASH{ENERGY_CARD opponent,opponentSelects}]` を組む
  // （`parseSentencePart2.ts` の「対戦相手がシグニとエナゾーンのカードをトラッシュ」規則）。

  // LEAVE_FIELD_TO_DECK_BOTTOM: このシグニが場を離れる場合、代わりにこれをデッキの一番下に置く
  // ⚠**直前に空行を置くこと**＝`genStubsMd.mjs` は `if` の直上の連続コメント行を説明として拾うので、
  //   上の「削除した id の記録」まで巻き込むと、**逆翻訳の `[STUB:…]` に他 id の削除メモが出る**
  //   （2026-09-01 に実際そうなっていた＝`WXDi-P08-046-E1` の逆翻訳）。
  if (stub.id === 'LEAVE_FIELD_TO_DECK_BOTTOM') {
    const srcCnLFDB = ctx.sourceCardNum;
    if (!srcCnLFDB || !fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === srcCnLFDB))
      return done(addLog(ctx, '対象がフィールドにいない'));
    const removedLFDB = removeFromField(srcCnLFDB, ctx.ownerState);
    return done(addLog({ ...ctx, ownerState: { ...removedLFDB, deck: [...removedLFDB.deck, srcCnLFDB] } },
      `${ctx.cardMap.get(srcCnLFDB)?.CardName ?? srcCnLFDB}をデッキ下へ`));
  }
  // 「あなたはルリグによってダメージを受けない」の**宣言型**（§6.4 O-3 続き492）。
  // ⚠🔴これは【常】＝場にあるかぎり有効なので、**state に1回きりのフラグを書いてはいけない**
  //   （書くと1回防いだ時点で消え、以後は素通りする）。判定は `isLrigDamagePrevented` が
  //   effectsMap から宣言を読む（シグニ／ルリグ／アシスト／キーを走査する）。
  if (stub.id === 'PREVENT_LRIG_DAMAGE') {
    return done(addLog(ctx, 'ルリグダメージ無効'));
  }
  // 期間つき版は `PREVENT_DAMAGE{scope:'LRIG'}` へ移行済み（続き492）。旧 id は手パッチ JSON 互換で残す。
  if (stub.id === 'PREVENT_DAMAGE_UNTIL_OPP_TURN_END' || stub.id === 'PREVENT_LRIG_DAMAGE_UNTIL_NEXT_TURN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, prevent_lrig_damage: true } },
      'このターンルリグダメージ無効'));
  }
  // 色条件によるライフバースト抑制（相手に suppress_life_burst フラグ）。
  // 🆕**boolean ではなく条件（`TargetFilter`）を載せる**（2026-09-02・§5.3 `O-177`）＝
  //   原文は「**対戦相手のセンタールリグと共通する色を持たない**対戦相手のカードの」なので、
  //   旧の `true` は**そのターンの相手のバーストを全部止める**過剰実行だった。
  // ⚠フラグは**クラッシュされる側（`otherState`）**に立つので、`colorNotMatchesLrig` の基準ルリグも
  //   その側のセンタールリグ＝`lifeBurstSuppressedByTurnFlag` がフラグの持ち主基準で解決する。
  // 表示: 条件を満たす対戦相手のライフクロスの【ライフバースト】は発動しない
  if (stub.id === 'SUPPRESS_LIFEBURST_COLOR_CONDITION') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, suppress_life_burst: { colorNotMatchesLrig: true } } },
      'ライフバースト発動抑制（センタールリグと共通する色を持たないカードのみ）'));
  }
  // エナゾーンからカードを手札へ（SELECT→INTERNAL）
  if (stub.id === 'ENERGY_TO_HAND_ON_DECK') {
    const selfEnaETHOD = ctx.ownerState.energy;
    if (selfEnaETHOD.length === 0) return done(addLog(ctx, 'エナゾーンにカードなし'));
    const noopETHOD: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    const contETHOD: StubAction = { type: 'STUB', id: 'INTERNAL_ENERGY_TO_HAND' };
    return needsInteraction(addLog(ctx, 'エナゾーンからカードを選択（手札へ）'), {
      type: 'SELECT_TARGET', candidates: selfEnaETHOD, count: 1, optional: false,
      targetScope: 'self_energy', thenAction: noopETHOD as EffectAction, continuation: contETHOD as EffectAction,
    });
  }
  // ENERGY_TO_HAND_ON_DECK 後処理：選択エナを手札へ
  if (stub.id === 'INTERNAL_ENERGY_TO_HAND') {
    const selectedETH = ctx.lastProcessedCards ?? [];
    if (selectedETH.length === 0) return done(addLog(ctx, 'なし'));
    const newOwnerETH = {
      ...ctx.ownerState,
      energy: ctx.ownerState.energy.filter(cn => !selectedETH.includes(cn)),
      hand: [...ctx.ownerState.hand, ...selectedETH],
    };
    const nameETH = selectedETH.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・');
    return done(addLog({ ...ctx, ownerState: newOwnerETH }, `エナゾーン：${nameETH}→手札`));
  }
  // GAIN_COIN_AND_DISCARD: コイン獲得+手札から捨て。
  // 🆕**枚数は payload（`coinAndDiscard`）**（§5.3 `O-60` 第54バッチ・2026-09-03）。
  // 🔴旧実装のコイン側 regex は `コインN(枚|個)を得る` で、原文の綴り **《コインアイコン》を得**に
  //   **1本も当たっていなかった**（＝いつも既定 1。合っていたのは偶然＝**miss=0 は正しさではない**）。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定へ倒すと原文を読まずにコインを配る。
  if (stub.id === 'GAIN_COIN_AND_DISCARD') {
    const specGCAD = stub.coinAndDiscard;
    if (!specGCAD) return done(addLog(ctx, '枚数なし（未指定）'));
    const coinCountGCAD = specGCAD.coin;
    const discardCountGCAD = specGCAD.discard;
    // コイン付与（🆕§5.3 `O-318`＝獲得は `applyCoinGain` の1本＝「このゲーム得られない」も「得た」記録もここで効く。
    //   🔴旧はここで直に `coins` を足しており、**上限5枚も獲得禁止も無視**していた）。
    const gainGCAD = applyCoinGain(ctx.ownerState, coinCountGCAD);
    const ctxCoinGCAD0 = addLog({ ...ctx, ownerState: gainGCAD.state }, `コイン+${gainGCAD.gained}`);
    const ctxCoinGCAD = gainGCAD.capped > 0 ? addLog(ctxCoinGCAD0, COIN_CAP_LOG) : ctxCoinGCAD0;
    // 手札がなければそのまま終了
    if (ctxCoinGCAD.ownerState.hand.length === 0) return done(ctxCoinGCAD);
    // インタラクティブ捨て（SELECT_TARGET）
    const actualDiscardGCAD = Math.min(discardCountGCAD, ctxCoinGCAD.ownerState.hand.length);
    const discardActionGCAD: TrashAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: actualDiscardGCAD } };
    return selectOrInteract(ctxCoinGCAD.ownerState.hand, actualDiscardGCAD, false, 'self_hand', discardActionGCAD as EffectAction, undefined, ctxCoinGCAD);
  }
  // 自シグニのパワーに等しく相手シグニのパワーを設定
  if (stub.id === 'POWER_EQUAL_TO_SELF_POWER') {
    const selfPwPETS = ctx.effectivePowers?.get(ctx.sourceCardNum ?? '')
      ?? parseInt(ctx.cardMap.get(ctx.sourceCardNum ?? '')?.Power ?? '0', 10);
    const targets = ctx.lastProcessedCards?.length ? ctx.lastProcessedCards
      : fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn);
    const modsPETS = [...(ctx.otherState.temp_power_mods ?? [])];
    for (const cn of targets) {
      const oppPwPETS = ctx.effectivePowers?.get(cn) ?? parseInt(ctx.cardMap.get(cn)?.Power ?? '0', 10);
      if (selfPwPETS !== oppPwPETS) modsPETS.push({ cardNum: cn, delta: selfPwPETS - oppPwPETS });
    }
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsPETS } },
      `相手シグニのパワーを${selfPwPETS}に設定`));
  }
  // 前のシグニのパワーと等しく設定（自シグニを前シグニのパワーに）
  if (stub.id === 'POWER_EQUALS_FRONT_SIGNI') {
    const srcZonePEFS = ctx.sourceCardNum
      ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum)
      : -1;
    const frontCnPEFS = srcZonePEFS >= 0 ? ctx.otherState.field.signi[srcZonePEFS]?.at(-1) : undefined;
    if (!frontCnPEFS || !ctx.sourceCardNum) return done(addLog(ctx, '前シグニなし'));
    const frontPwPEFS = ctx.effectivePowers?.get(frontCnPEFS) ?? parseInt(ctx.cardMap.get(frontCnPEFS)?.Power ?? '0', 10);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      temp_power_mods: withBasePowerSet(ctx.ownerState.temp_power_mods, ctx.sourceCardNum, frontPwPEFS, ctx) } },
      `基本パワーを正面のシグニの${frontPwPEFS}にする`));
  }
  // 捨てたシグニのパワーだけ自場シグニ1体をパワーアップ（SELECT自場→自己再帰）
  if (stub.id === 'POWER_UP_BY_DISCARDED_SIGNI_POWER') {
    const trashedCnPUBDP = ctx.ownerState.trash.at(-1) ?? '';
    const trashedPwPUBDP = parseInt(cardOf(ctx.cardMap, trashedCnPUBDP)?.Power ?? '0') || 0;
    if (trashedPwPUBDP <= 0) return done(addLog(ctx, `パワーアップ不可（トラッシュシグニパワー${trashedPwPUBDP}）`));
    // 自場シグニが選択済みなら適用
    const fieldTargetPUBDP = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn)
      && (!stub.selectTarget?.filter || matchesFilter(cardOf(ctx.cardMap, cn), stub.selectTarget.filter)));
    if (fieldTargetPUBDP) {
      const modsPUBDP = [...(ctx.ownerState.temp_power_mods ?? []), { cardNum: fieldTargetPUBDP, delta: trashedPwPUBDP }];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: modsPUBDP } },
        `${ctx.cardMap.get(fieldTargetPUBDP)?.CardName ?? fieldTargetPUBDP}のパワー+${trashedPwPUBDP}（捨てたシグニのパワー）`));
    }
    // SELECT 1 own field signi
    // 🆕2026-12-06＝対象の絞り込み（`selectTarget.filter`＝WDK08-Y01「あなたの＜水獣＞のシグニ」）・チアゾーンのシグニも候補。
    const filterPUBDP = stub.selectTarget?.filter;
    const ownCandsPUBDP = fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1))
      .filter((cn): cn is string => !!cn && (!filterPUBDP || matchesFilter(cardOf(ctx.cardMap, cn), filterPUBDP)));
    if (ownCandsPUBDP.length === 0) return done(addLog(ctx, '自場にシグニなし'));
    const contPUBDP: StubAction = { type: 'STUB', id: 'POWER_UP_BY_DISCARDED_SIGNI_POWER', selectTarget: stub.selectTarget };
    const noopPUBDP: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return selectOrInteract(ownCandsPUBDP, 1, false, 'self_field', noopPUBDP as EffectAction, contPUBDP as EffectAction, ctx);
  }
  // シャッフル後に全シグニのパワーを半減
  if (stub.id === 'SHUFFLE_DECK_POWER_HALF') {
    // 🆕§5.6 `C-1`＝偏る `sort(() => Math.random() - 0.5)` を一様な Fisher-Yates へ。
    const shuffledSDP = rngShuffle(ctx.ownerState.deck);
    const modsSDHP = [...(ctx.otherState.temp_power_mods ?? [])];
    for (let zi = 0; zi < 3; zi++) {
      const top = ctx.otherState.field.signi[zi]?.at(-1);
      if (!top) continue;
      const curPw = ctx.effectivePowers?.get(top) ?? parseInt(ctx.cardMap.get(top)?.Power ?? '0', 10);
      modsSDHP.push({ cardNum: top, delta: -Math.floor(curPw / 2) });
    }
    return done(addLog(
      { ...ctx, ownerState: { ...ctx.ownerState, deck: shuffledSDP }, otherState: { ...ctx.otherState, temp_power_mods: modsSDHP } },
      `デッキシャッフル→全相手シグニパワー半減`));
  }
  // 公開したシグニをフィールドに出し、残りをトラッシュ
  if (stub.id === 'REVEALED_SIGNI_TO_FIELD_REST_TRASH') {
    const revealedRSTF = ctx.lastProcessedCards ?? [];
    if (revealedRSTF.length === 0) return done(addLog(ctx, '公開カードなし'));
    const signiRSTF = revealedRSTF.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
    const nonSigniRSTF = revealedRSTF.filter(cn => !isSigniCard(ctx.cardMap.get(cn)));
    let newOwnerRSTF = ctx.ownerState;
    // シグニをフィールドへ（空きゾーンへ順番に配置）
    const fieldRSTF = [...newOwnerRSTF.field.signi] as (string[] | null)[];
    for (const cn of signiRSTF) {
      const emptyZoneRSTF = openSigniZones({ ...newOwnerRSTF, field: { ...newOwnerRSTF.field, signi: fieldRSTF } }, ctx.cardMap)[0] ?? -1;
      if (emptyZoneRSTF >= 0) {
        fieldRSTF[emptyZoneRSTF] = [cn];
        const di = newOwnerRSTF.deck.indexOf(cn);
        if (di >= 0) {
          const newDeckRSTF = [...newOwnerRSTF.deck];
          newDeckRSTF.splice(di, 1);
          newOwnerRSTF = { ...newOwnerRSTF, deck: newDeckRSTF };
        }
      } else {
        nonSigniRSTF.push(cn);
      }
    }
    newOwnerRSTF = { ...newOwnerRSTF, field: { ...newOwnerRSTF.field, signi: fieldRSTF } };
    // 残りをトラッシュへ
    for (const cn of nonSigniRSTF) {
      const di = newOwnerRSTF.deck.indexOf(cn);
      if (di >= 0) {
        const newDeckRSTF = [...newOwnerRSTF.deck];
        newDeckRSTF.splice(di, 1);
        newOwnerRSTF = { ...newOwnerRSTF, deck: newDeckRSTF, trash: [...newOwnerRSTF.trash, cn] };
      }
    }
    return done(addLog({ ...ctx, ownerState: newOwnerRSTF },
      `公開シグニ${signiRSTF.length}体→フィールド、非シグニ${nonSigniRSTF.length}枚→トラッシュ`));
  }
  // 相手シグニをデッキのN番目に挿入
  if (stub.id === 'OPP_SIGNI_TO_DECK_NTH') {
    const targetOSTDN = (ctx.lastProcessedCards ?? [])[0];
    if (!targetOSTDN) return done(addLog(ctx, '対象なし'));
    // 🆕**§5.3 `O-60` 第36バッチ（2026-09-03）＝位置は payload（`oppSigniToDeckNth.position`）で受け取る。**
    // 🔴旧実装は `EffectText + BurstText` に `/デッキの上から([０-９\d]*)番目/` を当てていたが、
    //   原文は「**三**番目」＝**漢数字**なので当たらず、`nth` が **0（＝一番上）** に落ちていた
    //   （＝「デッキの奥へ送る」意図と真逆に、次のドローで戻ってくる位置に置いていた）。
    // ⚠**payload が無ければ何もしない**（fail-closed）。
    const posOSTDN = stub.oppSigniToDeckNth?.position;
    if (posOSTDN === undefined) return done(addLog(ctx, 'デッキN番目に置く：位置が無いため何もしない'));
    const nthOSTDN = posOSTDN - 1;
    const removedOSTDN = removeFromField(targetOSTDN, ctx.otherState);
    const newOtherDeckOSTDN = [...removedOSTDN.deck];
    newOtherDeckOSTDN.splice(Math.max(0, nthOSTDN), 0, targetOSTDN);
    return done(addLog({ ...ctx, otherState: { ...removedOSTDN, deck: newOtherDeckOSTDN } },
      `${ctx.cardMap.get(targetOSTDN)?.CardName ?? targetOSTDN}→相手デッキ上から${nthOSTDN + 1}番目`));
  }
  // OPP_SIGNI_LEAVE_TO_TRASH: 「〈期間〉、〈フィルタ〉対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」。
  // 🆕§5.3 `O-299` 第262バッチ（2026-09-11）＝**payload があれば期間つき window を積む。**
  //   🔴旧実装は `banish_redirect:true` だけ＝①turn-end で消える（原文「このターンと次のターン」＝過小）
  //   ②「能力を持たない」フィルタが無い（過剰）③**バニッシュ限定**で「場を離れる場合」全体ではない（過小）。
  //   ⚠**payload が無い形は従来どおり**（live で action として来るのは `WX24-P4-002-E1`③ だけ＝防御的に残す）。
  if (stub.id === 'OPP_SIGNI_LEAVE_TO_TRASH') {
    const winOSLT = stub.leaveToTrashWindow;
    if (winOSLT) {
      const nextOSLT: PlayerState = { ...ctx.ownerState,
        leave_to_trash_windows: [...(ctx.ownerState.leave_to_trash_windows ?? []),
          { turnsRemaining: Math.max(1, winOSLT.turns), ...(winOSLT.requiresNoAbilities ? { requiresNoAbilities: true } : {}) }] };
      return done(addLog({ ...ctx, ownerState: nextOSLT },
        `${winOSLT.turns}ターンの間、${winOSLT.requiresNoAbilities ? '能力を持たない' : ''}対戦相手のシグニが場を離れる場合は代わりにトラッシュへ`));
    }
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, banish_redirect: true } },
      '相手シグニのバニッシュ先→トラッシュに変更'));
  }
  // 表示: あなたの手札が対戦相手より少ない場合、対戦相手は手札を1枚デッキの一番下に置く
  if (stub.id === 'OPP_HAND_TO_DECK_BOTTOM_IF_LESS_HAND') {
    const selfHandCntOHTDB = ctx.ownerState.hand.length;
    const oppHandCntOHTDB = ctx.otherState.hand.length;
    const excessOHTDB = oppHandCntOHTDB - selfHandCntOHTDB;
    if (excessOHTDB <= 0) return done(addLog(ctx, `相手手札${oppHandCntOHTDB}枚≤自手札${selfHandCntOHTDB}枚（条件未達）`));
    // 🆕2026-12-13（§5.8 キーフォーマットのレベル4・`WXK10-025-E2`）＝「対戦相手は手札を**１枚**デッキの一番下に置く」。
    //   🔴旧＝手札の差の枚数（差が手札の枚数以上なら手札全部）を置かせていた。
    return needsInteraction(addLog(ctx, '相手は手札を1枚選んでデッキ下に置く'), {
      type: 'SELECT_TARGET',
      candidates: ctx.otherState.hand,
      count: 1,
      optional: false,
      targetScope: 'opp_hand',
      opponentResponds: true,
      thenAction: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction,
      continuation: ({ type: 'STUB', id: 'INTERNAL_OPP_HAND_TO_DECK_BOTTOM_N' } as StubAction) as EffectAction,
    });
  }
  // INTERNAL_OPP_HAND_TO_DECK_BOTTOM_N: 選択した相手手札をデッキ下へ
  if (stub.id === 'INTERNAL_OPP_HAND_TO_DECK_BOTTOM_N') {
    const selectedIOHTDBN = ctx.lastProcessedCards ?? [];
    if (selectedIOHTDBN.length === 0) return done(addLog(ctx, 'スキップ'));
    const newHandIOHTDBN = ctx.otherState.hand.filter(c => !selectedIOHTDBN.includes(c));
    const newOtherIOHTDBN = { ...ctx.otherState, hand: newHandIOHTDBN, deck: [...ctx.otherState.deck, ...selectedIOHTDBN] };
    return done(addLog({ ...ctx, otherState: newOtherIOHTDBN }, `相手手札${selectedIOHTDBN.length}枚→デッキ下`));
  }
  // トラッシュから3ゾーンへ分配（lastProcessedCards→各ゾーンへ）
  // TRIPLE_ZONE_DISTRIBUTE_FROM_TRASH: トラッシュから3枚選んでエナ/手札/デッキ下に分配
  // 表示: あなたのトラッシュからカード1枚をエナゾーンに置き、1枚を手札に加え、1枚をデッキの一番下に置く
  // 🔴2026-12-26（公式FAQ `WXEX1-19`）＝トラッシュが3枚未満でも**テキスト順に**できるところまで行う（2枚＝エナと手札）。旧＝何も起きなかった。
  // 🔑行き先ごとに1枚ずつ選ばせる（旧＝3枚まとめて選び、選んだ順で行き先が決まることが画面に出なかった）。3枚とも決まってから動かす。
  if (stub.id === 'TRIPLE_ZONE_DISTRIBUTE_FROM_TRASH') {
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
    const prevTZDFT = (stub as unknown as { picked?: string[] }).picked;
    const pickedTZDFT = [...(prevTZDFT ?? []), ...(prevTZDFT ? (ctx.lastProcessedCards ?? []).slice(0, 1) : [])];
    const candsTZDFT = ctx.ownerState.trash.filter(c => !pickedTZDFT.includes(c));
    if (pickedTZDFT.length < 3 && candsTZDFT.length > 0) {
      const destTZDFT = (['INTERNAL_PICK_FOR_ENERGY', 'INTERNAL_PICK_FOR_HAND', 'INTERNAL_PICK_FOR_DECK_BOTTOM'] as const)[pickedTZDFT.length];
      return needsInteraction(ctx, {
        type: 'SELECT_TARGET', candidates: candsTZDFT, count: 1, optional: false, targetScope: 'self_trash',
        thenAction: { type: 'STUB', id: destTZDFT } as EffectAction,
        continuation: { type: 'STUB', id: stub.id, picked: pickedTZDFT } as unknown as EffectAction,
      });
    }
    if (pickedTZDFT.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, 'トラッシュにカードがない'));
    const [toEna, toHand, toDeck] = pickedTZDFT;
    const stTZDFT = ctx.ownerState;
    const nameTZDFT = (c: string) => cardOf(ctx.cardMap, c)?.CardName ?? c;
    return done(addLog({
      ...ctx,
      ownerState: {
        ...stTZDFT,
        trash: stTZDFT.trash.filter(c => !pickedTZDFT.includes(c)),
        energy: [...stTZDFT.energy, toEna],
        hand: toHand ? [...stTZDFT.hand, toHand] : stTZDFT.hand,
        deck: toDeck ? [...stTZDFT.deck, toDeck] : stTZDFT.deck,
      },
      lastProcessedCards: pickedTZDFT,
    }, [`${nameTZDFT(toEna)}をエナゾーンに置く`, ...(toHand ? [`${nameTZDFT(toHand)}を手札に加える`] : []),
      ...(toDeck ? [`${nameTZDFT(toDeck)}をデッキの一番下に置く`] : [])].join('、')));
  }
  // 表示: 選んだカードの行き先を画面に出すための印（動かすのは続きの処理）
  if (stub.id === 'INTERNAL_PICK_FOR_ENERGY' || stub.id === 'INTERNAL_PICK_FOR_HAND' || stub.id === 'INTERNAL_PICK_FOR_DECK_BOTTOM') return done(ctx);
  // 表示: このシグニのパワー以下の対戦相手のシグニ1体を対象とし、それとこのシグニをエナゾーンに置いてもよい
  // 🆕2026-12-14（PLAN §5.3 `O-589`・`WXDi-P14-064-E1`）＝原文どおりに組み直した。
  //   🔴旧＝`lastProcessedCards[0]` を相手の対象として読んでいた＝アタックしたときには空なので、**対象を選べず・パワーの条件も無く・
  //     「してもよい」も無く、このシグニだけを必ずエナゾーンへ置いていた**。
  //   ⇒ 対象の宣言（このシグニのパワー以下・いなければ何もしない）→ 置くかどうかを選ぶ → それとこのシグニをエナゾーンへ。
  if (stub.id === 'TRADE_SELF_AND_OPP_TO_ENERGY') {
    const tradeTSAOTE = {
      type: 'SEQUENCE', steps: [
        { type: 'STUB', id: 'SELECT_TARGET_ONLY', abortIfNoCandidate: true,
          selectTarget: { type: 'SIGNI', owner: 'opponent', count: 1, upToCount: false,
            filter: { cardType: 'シグニ', powerLteSelf: true } } },
        { type: 'STUB', id: 'STORE_LAST_PROCESSED_TARGETS' },
        { type: 'CHOOSE', choose_count: 1, from_count: 1, upTo: true, choices: [{
          choiceId: 'c0', label: 'それとこのシグニをエナゾーンに置く',
          action: { type: 'SEQUENCE', steps: [
            { type: 'SEND_TO_ENERGY', targetsStored: true,
              target: { type: 'SIGNI', owner: 'opponent', count: 1, upToCount: false, filter: { cardType: 'シグニ' } } },
            { type: 'SEND_TO_ENERGY',
              target: { type: 'SIGNI', owner: 'self', count: 1, upToCount: false, filter: { cardType: 'シグニ', thisCardOnly: true } } },
          ] },
        }] },
      ],
    } as unknown as EffectAction;
    return exec(tradeTSAOTE, ctx);
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `SELF_TO_DECK_TOP` は撤去した。`execStubPart1` の同名ハンドラが先に必ず `return` する＝一度も届かない（処理も同じ）。
  // 相手シグニをゲートを通じてデッキへ（バウンス）
  // 🆕§5.3 `O-567`（2026-12-03）＝`WDK09-001-E3`「対戦相手は、【ゲート】がある自分のシグニゾーンにある**すべての**シグニを
  //   デッキに加えてシャッフルする」。🔴旧実装は `lastProcessedCards[0]` を1枚デッキ下へ送るだけで、単独で起動すると
  //   **対象なしで何もしなかった**（live はこの1効果だけ）。【ゲート】は `signi_gate_zones`（相手の場に置いたもの）。
  // 表示: 対戦相手は【ゲート】がある自分のシグニゾーンのシグニをすべてデッキに加えてシャッフルする
  if (stub.id === 'OPP_SIGNI_TO_DECK_BY_GATE') {
    const gatesOSTDBG = ctx.otherState.signi_gate_zones ?? [];
    const targetsOSTDBG = gatesOSTDBG
      .map(zi => ctx.otherState.field.signi[zi]?.at(-1))
      .filter((n): n is string => !!n)
      // 🆕2026-12-14（§5.8 キーフォーマットの残り・`WDK09-001-E3`）＝「対戦相手の効果を受けない」シグニは動かない（旧＝デッキへ戻していた）。
      .filter(n => !isEffectImmuneTarget({ type: 'TRANSFER_TO_DECK' }, n, ctx));
    if (targetsOSTDBG.length === 0) return done(addLog(ctx, '【ゲート】があるシグニゾーンにシグニがない'));
    let otherOSTDBG = ctx.otherState;
    for (const cn of targetsOSTDBG) otherOSTDBG = removeFromField(cn, otherOSTDBG);
    otherOSTDBG = { ...otherOSTDBG, deck: rngShuffle([...otherOSTDBG.deck, ...targetsOSTDBG]) };
    const namesOSTDBG = targetsOSTDBG.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? cn).join('・');
    return done(addLog({ ...ctx, otherState: otherOSTDBG, lastProcessedCards: targetsOSTDBG },
      `${namesOSTDBG}を対戦相手のデッキに加えてシャッフル`));
  }
  // LOOK_TOP_SIGNI_TO_FIELD: デッキの一番上と一番下を見て、その中からシグニを1枚まで場に出し、残りを手札に加える
  // 🔴2026-12-24＝旧は「上から3枚を見て最初のシグニを自動で場に出し、残りをトラッシュ」＝原文と枚数も行き先も違っていた。
  if (stub.id === 'LOOK_TOP_SIGNI_TO_FIELD') {
    const deckLTSTF = ctx.ownerState.deck;
    if (deckLTSTF.length === 0) return done(addLog(ctx, 'デッキなし'));
    const seenLTSTF = [...new Set([deckLTSTF[0], deckLTSTF[deckLTSTF.length - 1]])];
    const restLTSTF = { type: 'STUB', id: 'INTERNAL_LOOKED_REST_TO_HAND', value: JSON.stringify(seenLTSTF) } as StubAction as EffectAction;
    const signiLTSTF = seenLTSTF.filter(cn => isSigniCard(cardOf(ctx.cardMap, cn)));
    const zoneLTSTF = openSigniZones(ctx.ownerState, ctx.cardMap).length > 0;
    if (signiLTSTF.length === 0 || !zoneLTSTF) return exec(restLTSTF, ctx);
    return needsInteraction(logLooked(ctx, 'デッキの一番上と一番下', seenLTSTF, { note: '（シグニを1枚まで場に出し、残りを手札に加える）' }), {
      type: 'SEARCH', visibleCards: signiLTSTF, lookedCards: seenLTSTF, maxPick: 1, optional: true,
      thenAction: { type: 'ADD_TO_FIELD', owner: 'self' } as EffectAction, continuation: restLTSTF,
    });
  }
  if (stub.id === 'INTERNAL_LOOKED_REST_TO_HAND') {
    const restLRTH = (JSON.parse(String(stub.value ?? '[]')) as string[]).filter(cn => ctx.ownerState.deck.includes(cn));
    if (restLRTH.length === 0) return done(ctx);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      deck: ctx.ownerState.deck.filter(cn => !restLRTH.includes(cn)), hand: [...ctx.ownerState.hand, ...restLRTH] } },
      `見たカードの残り${restLRTH.length}枚を手札に加える`));
  }
  // 追加ターンを獲得（ログのみ、ゲームエンジン実装が必要）
  // GAIN_EXTRA_TURN: 追加ターンフラグをセット（BattleScreen側でターン終了時に追加ターンを付与）
  if (stub.id === 'GAIN_EXTRA_TURN') {
    // 🆕**誰が得るかは payload**（§5.3 `O-60` 第10バッチ・2026-08-29）。
    // 🔴旧実装は**カード全文**を `/対戦相手は…追加の…ターンを得る/` で読んでいた＝
    //   同じカードの別能力にその一文があれば `あなたは…` の追加ターンまで相手へ渡る形だった。
    // ⚠省略＝`self`（live 5効果中4が自分側）。
    if (stub.extraTurnOwner === 'opponent') {
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, extra_turn: true } }, '対戦相手が追加ターンを獲得'));
    }
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, extra_turn: true } }, '追加ターンを獲得'));
  }
  // SKIP_NEXT_TURN: 次の自分のターンを丸ごと飛ばす（`WD20-006-E1`・§6.4 O-3 続き491）。
  // ⚠`GAIN_EXTRA_TURN` の裏返し＝消費は `resolveTurnHandover` の1点だけ。
  //   原文の母集団は「次のあなたのターンをスキップする」1件なので owner は self 固定でよい。
  if (stub.id === 'SKIP_NEXT_TURN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, skip_next_turn: true } }, '次の自分のターンをスキップする'));
  }
  // ガードアイコン付与（手札のシグニに付与: フラグ設定）
  if (stub.id === 'HAND_SIGNI_HAS_GUARD_ICON') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, hand_signi_guard_enabled: true } },
      '手札のシグニすべてにガードアイコン付与'));
  }
  // FIELD_ENERGY_SIGNI_GAIN_COLOR: CONTINUOUS効果はeffectEngineで処理済み（no-op）
  if (stub.id === 'FIELD_ENERGY_SIGNI_GAIN_COLOR') {
    return done(ctx);
  }
  // 相手が宣言した色に応じてエナをトラッシュ（相手の宣言が必要→スキップ）
  // DECLARE_COLOR_COND_ENERGY_TRASH: 色を宣言し、エナから宣言色のカードを任意でトラッシュ
  if (stub.id === 'DECLARE_COLOR_COND_ENERGY_TRASH' || stub.id === 'OPP_DECLARE_COLOR_COND_ENERGY_TRASH') {
    if (ctx.ownerState.energy.length === 0) return doneFailed(addLog(ctx, 'エナなし'));
    const noopDCCET: import('../types/effects').SequenceAction = { type: 'SEQUENCE', steps: [] };
    const setColorDCCET = (c: string): StubAction => ({ type: 'STUB', id: 'INTERNAL_DCCE_TRASH_COLOR', value: c });
    const colorOptsDCCET: { id: string; label: string; action: EffectAction; available: boolean; declines?: boolean }[] = ['白', '赤', '青', '緑', '黒'].map(c => ({
      id: `dcce_${c}`, label: `${c}を宣言してエナトラッシュ`, action: setColorDCCET(c) as EffectAction,
      // 置けるエナが無い色を宣言しても何も起きない（「しない」と同じ）＝選べる色だけ押せる。
      available: ctx.ownerState.energy.some(n => cardOf(ctx.cardMap, n)?.Color?.includes(c)),
    }));
    colorOptsDCCET.push({ id: 'dcce_skip', label: 'しない', action: noopDCCET as EffectAction, available: true, declines: true });
    return needsInteraction(addLog(ctx, '色を宣言してエナトラッシュしますか？'), {
      type: 'CHOOSE', options: colorOptsDCCET, count: 1,
    });
  }
  // INTERNAL_DCCE_TRASH_COLOR: 宣言色のエナ1枚をトラッシュ
  // 🔴🆕**2026-09-11（§5.3 `O-320`）＝宣言した色を `declared_color` へ刻むようにした。**
  //   それまで**この経路だけが宣言を state に残していなかった**（`INTERNAL_SET_DECLARED_COLOR` は刻む）。
  //   結果、`SPDi43-22-E1` の【シャドウ:{"declaredColor":true}】は `protectedOwnerState.declared_color` が
  //   常に undefined ＝ `keywords.ts:427` が必ず false を返し、**シャドウが一度も効かない恒久 no-op**だった。
  //   ⚠刻むのは**エナを捨てられたときだけではない**＝原文は「色1つを宣言し、〜置いてもよい」＝
  //     宣言は先に確定する。だからエナ不在で早期 return する枝でも先に刻む。
  if (stub.id === 'INTERNAL_DCCE_TRASH_COLOR') {
    const colorDCCE = typeof stub.value === 'string' ? stub.value : '';
    const declaredCtxDCCE: ExecCtx = colorDCCE
      ? { ...ctx, ownerState: { ...ctx.ownerState, declared_color: colorDCCE } }
      : ctx;
    const matchingDCCE = declaredCtxDCCE.ownerState.energy.filter(cn => {
      const c = declaredCtxDCCE.cardMap.get(cn);
      return c?.Color?.includes(colorDCCE) ?? false;
    });
    if (matchingDCCE.length === 0) return doneFailed(addLog(declaredCtxDCCE, `${colorDCCE}を宣言（${colorDCCE}エナなし）`));
    if (matchingDCCE.length === 1) {
      const cn = matchingDCCE[0];
      const newOwnerDCCE: PlayerState = { ...declaredCtxDCCE.ownerState, energy: declaredCtxDCCE.ownerState.energy.filter(c => c !== cn), trash: [...declaredCtxDCCE.ownerState.trash, cn] };
      return done(addLog({ ...declaredCtxDCCE, ownerState: newOwnerDCCE }, `${colorDCCE}を宣言／${colorDCCE}エナ→トラッシュ`));
    }
    return selectOrInteract(matchingDCCE, 1, false, 'self_energy',
      ({ type: 'TRASH', target: { type: 'ENERGY_CARD', owner: 'self', count: 1 } } as TrashAction) as EffectAction,
      undefined, addLog(declaredCtxDCCE, `${colorDCCE}を宣言／${colorDCCE}エナを1枚選んでトラッシュ`));
  }
  // REVEAL_OPP_FACEDOWN_ONE: 対戦相手のルリグゾーンの裏向きのカード1枚を公開し、シグニならトラッシュ、スペルなら次の相手ターンその名前のコスト＋《無×2》
  // 表示: 対戦相手のルリグゾーンにある裏向きのカード1枚を対象とし、それを公開する。シグニならトラッシュに置き、スペルなら次の対戦相手のターンの間、それと同じカード名のスペルの使用コストは《無×2》増える
  // 🆕2026-11-27（`O-548`・`WX26-P2-061-E2`）。裏向きのカードは置いた側の `facedown_lrig_zone_cards`（対戦相手側）。
  //   ⚠どれを選ぶかは**位置**で選ぶ（中身は見えない）。1枚なら選ばせない。
  //   ⚠スペルの増加は**効果の持ち主**の `opp_cost_up_until_opp_turn` に名前つきで積む（`COST_INCREASE{NEXT_OPP_TURN}` と同じ置き場）。
  if (stub.id === 'REVEAL_OPP_FACEDOWN_ONE' || stub.id === 'INTERNAL_REVEAL_OPP_FACEDOWN_ONE') {
    const fdROF = ctx.otherState.facedown_lrig_zone_cards ?? [];
    if (fdROF.length === 0) return done(addLog(ctx, '対戦相手のルリグゾーンに裏向きのカードが無い'));
    if (stub.id === 'REVEAL_OPP_FACEDOWN_ONE' && fdROF.length > 1) {
      return needsInteraction(addLog(ctx, '公開する裏向きのカードを選ぶ'), {
        type: 'CHOOSE', count: 1,
        options: fdROF.map((_n, i) => ({
          id: `facedown_${i}`, label: `裏向きのカード（${i + 1}枚目）`, available: true,
          action: ({ type: 'STUB', id: 'INTERNAL_REVEAL_OPP_FACEDOWN_ONE', value: i } as StubAction) as EffectAction,
        })),
      });
    }
    const idxROF = stub.id === 'INTERNAL_REVEAL_OPP_FACEDOWN_ONE' && typeof stub.value === 'number' ? stub.value : 0;
    const cnROF = fdROF[idxROF];
    if (!cnROF) return done(addLog(ctx, '裏向きのカードが見つからない'));
    const cardROF = cardOf(ctx.cardMap, cnROF);
    const nameROF = cardROF?.CardName ?? cnROF;
    if ((cardROF?.Type ?? '').startsWith('シグニ')) {
      return done({ ...addLog({ ...ctx, otherState: { ...ctx.otherState,
        facedown_lrig_zone_cards: fdROF.filter((_n, i) => i !== idxROF),
        trash: [...ctx.otherState.trash, cnROF] } }, `裏向きのカードを公開：${nameROF}（シグニ）→トラッシュ`), lastProcessedCards: [cnROF] });
    }
    if (cardROF?.Type === 'スペル') {
      const entryROF = { targetCardType: 'スペル', amount: [{ color: '無', count: 2 }], cardName: nameROF };
      return done({ ...addLog({ ...ctx, ownerState: { ...ctx.ownerState,
        opp_cost_up_until_opp_turn: [...(ctx.ownerState.opp_cost_up_until_opp_turn ?? []), entryROF] } },
        `裏向きのカードを公開：${nameROF}（スペル）→次の対戦相手のターン、《${nameROF}》の使用コスト＋《無×2》`), lastProcessedCards: [cnROF] });
    }
    return done({ ...addLog(ctx, `裏向きのカードを公開：${nameROF}`), lastProcessedCards: [cnROF] });
  }
  // GAIN_ASSIST_GROW_UNDER_LRIG_SUB: このゲームの間、アシストのグロウコストの《無×1》をルリグの下のカード1枚で払ってもよい
  // 表示: このゲームの間、あなたがアシストルリグのグロウコストを支払う際、《無×1》を支払う代わりにあなたのルリグの下からカード1枚をルリグトラッシュに置いてもよい
  // 🆕2026-11-28（§5.3 `O-548`・`WX26-P2-049`）。読み手は `AssistGrowModal`（`assistGrowUnderLrigSubAvailable`）と `performAssistGrow`。
  if (stub.id === 'GAIN_ASSIST_GROW_UNDER_LRIG_SUB') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, game_assist_grow_under_lrig_sub: true } },
      'このゲームの間、アシストのグロウコストの《無×1》をルリグの下のカード1枚で払える'));
  }
  // GAIN_DECLARED_COLOR_THIS_TURN: ターン終了時まで、このシグニは宣言した色を得る
  // 表示: ターン終了時まで、このシグニは宣言した色を得る
  // 🆕2026-11-27（`O-548`・`WX26-P2-113-E2`）＝下の `GAIN_DECLARED_COLOR_UNTIL_OPP_TURN_END` の**このターン版**。
  //   ⚠宣言が無ければ何もしない（fail-closed）。置き場は `signi_extra_colors_this_turn`（turn-end で消える）。
  if (stub.id === 'GAIN_DECLARED_COLOR_THIS_TURN') {
    const colorGDT = ctx.ownerState.declared_color;
    const srcGDT = ctx.sourceCardNum;
    if (!colorGDT || !srcGDT) return done(addLog(ctx, '宣言色または効果元なし'));
    const prevGDT = ctx.ownerState.signi_extra_colors_this_turn ?? {};
    const curGDT = prevGDT[srcGDT] ?? [];
    if (curGDT.includes(colorGDT)) return done(addLog(ctx, `既に${colorGDT}を得ている`));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      signi_extra_colors_this_turn: { ...prevGDT, [srcGDT]: [...curGDT, colorGDT] } } },
      `${cardOf(ctx.cardMap, srcGDT)?.CardName ?? srcGDT}は${colorGDT}を得る（ターン終了時まで）`));
  }
  // GAIN_DECLARED_COLOR_UNTIL_OPP_TURN_END: 次の対戦相手のターン終了時まで、このシグニは追加で宣言した色を得る
  // 🆕**§5.3 `O-320`（2026-09-12）・`SPDi43-22-E1`「〜【シャドウ:{declaredColor}】を得、**追加で宣言した色を得る**」。
  // 🔴**旧はこの文が JSON に1つも出ておらず、恒久 no-op だった**＝【シャドウ:{declaredColor}】は
  //   「相手の**宣言色を持つ**シグニからアタックされない」で、自分が宣言色を得るのは**別の帰結**。
  // ⚠**宣言が無ければ何もしない**（fail-closed）＝`declared_color` は `INTERNAL_DCCE_TRASH_COLOR` が刻む。
  //   宣言を経ていない経路で勝手に色を足さない。
  // ⚠置き場は**効果元シグニの持ち主の state**＝`collectFieldSigniExtraColors` は各 state の場だけを見る。
  if (stub.id === 'GAIN_DECLARED_COLOR_UNTIL_OPP_TURN_END') {
    const colorGDC = ctx.ownerState.declared_color;
    const srcGDC = ctx.sourceCardNum;
    if (!colorGDC || !srcGDC) return done(addLog(ctx, '宣言色または効果元なし'));
    const prevGDC = ctx.ownerState.signi_extra_colors_until_opp_turn ?? {};
    const curGDC = prevGDC[srcGDC] ?? [];
    if (curGDC.includes(colorGDC)) return done(addLog(ctx, `既に${colorGDC}を得ている`));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      signi_extra_colors_until_opp_turn: { ...prevGDC, [srcGDC]: [...curGDC, colorGDC] } } },
      `${cardOf(ctx.cardMap, srcGDC)?.CardName ?? srcGDC}は追加で${colorGDC}を得る（次の対戦相手のターン終了時まで）`));
  }
  // TRASHED_CARD_TO_HAND_OR_ENERGY → 手札選択後処理
  if (stub.id === 'INTERNAL_TRASH_TO_HAND') {
    const targetITTH = (ctx.lastProcessedCards ?? [])[0] ?? ctx.ownerState.trash.at(-1);
    if (!targetITTH) return done(ctx);
    const ti = ctx.ownerState.trash.indexOf(targetITTH);
    if (ti < 0) return done(ctx);
    const newTrashITTH = [...ctx.ownerState.trash]; newTrashITTH.splice(ti, 1);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, trash: newTrashITTH, hand: [...ctx.ownerState.hand, targetITTH] } },
      `トラッシュ：${ctx.cardMap.get(targetITTH)?.CardName ?? targetITTH}→手札`));
  }
  // TRASHED_CARD_TO_HAND_OR_ENERGY → エナ選択後処理
  if (stub.id === 'INTERNAL_TRASH_TO_ENERGY') {
    const targetITTE = (ctx.lastProcessedCards ?? [])[0] ?? ctx.ownerState.trash.at(-1);
    if (!targetITTE) return done(ctx);
    const ti = ctx.ownerState.trash.indexOf(targetITTE);
    if (ti < 0) return done(ctx);
    const newTrashITTE = [...ctx.ownerState.trash]; newTrashITTE.splice(ti, 1);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, trash: newTrashITTE, energy: [...ctx.ownerState.energy, targetITTE] } },
      `トラッシュ：${ctx.cardMap.get(targetITTE)?.CardName ?? targetITTE}→エナゾーン`));
  }
  // この方法で裏向きにしたカードの元ゾーンがターン終了時に埋まっていればトラッシュ
  if (stub.id === 'TRASH_IF_ZONE_OCCUPIED') {
    const targetsTIZO = ctx.lastProcessedCards ?? [];
    const ownerTIZO = markTurnEndFacedownTrashIfOccupied(ctx.ownerState, targetsTIZO);
    const otherTIZO = markTurnEndFacedownTrashIfOccupied(ctx.otherState, targetsTIZO);
    return done(addLog({ ...ctx, ownerState: ownerTIZO, otherState: otherTIZO },
      targetsTIZO.length > 0 ? 'ターン終了時：元ゾーン占有時トラッシュを予約' : '占有時トラッシュ対象なし'));
  }
  // CONDITIONAL_TRASH_TO_ENERGY: このカードをトラッシュからエナゾーンに置く。
  // 🆕**「あなたのセンタールリグが＜X＞の場合」は `CONDITIONAL{LRIG_STORY}` へ出した**
  //   （§5.3 `O-60` 第54バッチ・2026-09-03）＝ここではもうカード全文を読まない。
  // 🔴旧実装は `EffectText + BurstText`（カード全文）に regex を当てており、
  //   **同じカードの別の能力**の＜クラス＞を掴みうるうえ、効果元が `cardMap` から引けない経路では
  //   **条件が丸ごと消えて無条件に成立**していた（`O-60` 第9バッチの実害と同型）。
  if (stub.id === 'CONDITIONAL_TRASH_TO_ENERGY') {
    const targetCTTE = ctx.sourceCardNum && ctx.ownerState.trash.includes(ctx.sourceCardNum)
      ? ctx.sourceCardNum
      : (ctx.lastProcessedCards ?? [])[0] ?? ctx.ownerState.trash.at(-1);
    if (!targetCTTE) return done(addLog(ctx, 'トラッシュにカードなし'));
    const ti = ctx.ownerState.trash.indexOf(targetCTTE);
    if (ti < 0) return done(addLog(ctx, '対象がトラッシュにない'));
    const newTrashCTTE = [...ctx.ownerState.trash]; newTrashCTTE.splice(ti, 1);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, trash: newTrashCTTE, energy: [...ctx.ownerState.energy, targetCTTE] } },
      `トラッシュ：${ctx.cardMap.get(targetCTTE)?.CardName ?? targetCTTE}→エナゾーン`));
  }
  // トラッシュからクラスシグニを手札かエナへ選択
  // 🆕**絞り込みと上限枚数は payload（`trashPickSplit`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
  // 🔴旧実装は `EffectText + BurstText`（**カード全文**）の**最初の `＜…＞`** をクラスとして拾っていた
  //   ＝別の能力の＜クラス＞を掴みうる形だった。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  // 🔴2026-12-26（`WX26-CP1-022`）＝①「３枚まで」なのに断れなかった ②選んだ札が1枚ずつ振り分けへ渡り、**全部が手札に入っていた**
  //   ③手札に加える札（「１枚まで」）を選べなかった。⇒ 対象を全部選ぶ → その中から手札に加える1枚まで → 残りをエナゾーン。
  if (stub.id === 'TRASH_CLASS_TO_HAND_OR_ENERGY') {
    const specTCTHOE2 = stub.trashPickSplit;
    if (!specTCTHOE2) return done(addLog(ctx, '条件なし（未指定）'));
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
    const candsTCTHOE2 = ctx.ownerState.trash.filter(cn =>
      !specTCTHOE2.filter || matchesFilter(cardOf(ctx.cardMap, cn), specTCTHOE2.filter));
    if (candsTCTHOE2.length === 0) return done(addLog(ctx, 'トラッシュに対象なし'));
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: candsTCTHOE2, count: Math.min(specTCTHOE2.maxCount, candsTCTHOE2.length), optional: true,
      targetScope: 'self_trash', thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as EffectAction,
      continuation: { type: 'STUB', id: 'INTERNAL_TRASH_CLASS_SPLIT' } as EffectAction,
    });
  }
  // INTERNAL_TRASH_CLASS_SPLIT: 対象にしたカードの中から1枚まで手札に加え、残りをエナゾーンに置く
  if (stub.id === 'INTERNAL_TRASH_CLASS_SPLIT') {
    const targetsITCS = (stub as unknown as { targets?: string[] }).targets;
    if (!targetsITCS) {
      const chosen = (ctx.lastProcessedCards ?? []).filter(c => ctx.ownerState.trash.includes(c));
      if (chosen.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, '対象を選ばなかった'));
      return needsInteraction(ctx, {
        type: 'SELECT_TARGET', candidates: chosen, count: 1, optional: true, targetScope: 'self_trash',
        thenAction: { type: 'STUB', id: 'INTERNAL_PICK_FOR_HAND' } as EffectAction,
        continuation: { type: 'STUB', id: stub.id, targets: chosen } as unknown as EffectAction,
      });
    }
    const movedITCS = targetsITCS.filter(c => ctx.ownerState.trash.includes(c));
    const handITCS = movedITCS.filter(c => (ctx.lastProcessedCards ?? []).includes(c)).slice(0, 1);
    const enaITCS = movedITCS.filter(c => !handITCS.includes(c));
    const nameITCS = (c: string) => cardOf(ctx.cardMap, c)?.CardName ?? c;
    return done(addLog({
      ...ctx,
      ownerState: {
        ...ctx.ownerState,
        trash: ctx.ownerState.trash.filter(c => !movedITCS.includes(c)),
        hand: [...ctx.ownerState.hand, ...handITCS],
        energy: [...ctx.ownerState.energy, ...enaITCS],
      },
      lastProcessedCards: movedITCS,
    }, [...handITCS.map(c => `${nameITCS(c)}を手札に加える`), ...enaITCS.map(c => `${nameITCS(c)}をエナゾーンに置く`)].join('、')));
  }
  // 「対戦相手のルリグデッキからカードを１枚**見ないで選び**公開する。
  //   それがルリグでない場合、それをルリグトラッシュに置く。」（`PR-469`③・§6.4 O-11）
  // ⚠既存の `OPP_LRIG_DECK_TO_LRIG_TRASH` は**相手が自分で選ぶ**（`opponentResponds`）別文型＝流用できない。
  //   こちらは「見ないで選び」＝ランダム。公開したうえで**ルリグでないときだけ**ルリグトラッシュへ送る。
  // ⚠行先は相手の `lrig_trash`（ルリグデッキのカードはルリグトラッシュへ行く）。
  // 表示: 対戦相手のルリグデッキからカードを1枚見ないで選び公開する。それがルリグでない場合、それをルリグトラッシュに置く
  if (stub.id === 'OPP_LRIG_DECK_BLIND_REVEAL') {
    const deckOBR = ctx.otherState.lrig_deck ?? [];
    const cardsOBR = lrigDeckCardsOf(ctx.otherState, ctx.cardMap);   // クラフトは「カード」ではない＝選べない
    if (cardsOBR.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, '対戦相手のルリグデッキにカードがない'));
    const pickedOBR = cardsOBR[randomInt(cardsOBR.length)];
    const cardOBR = cardOf(ctx.cardMap, pickedOBR);
    const nameOBR = cardOBR?.CardName ?? pickedOBR;
    const isLrigOBR = (cardOBR?.Type ?? '').startsWith('ルリグ');
    if (isLrigOBR) {
      return done(addLog({ ...ctx, lastProcessedCards: [pickedOBR] },
        `対戦相手のルリグデッキから${nameOBR}を見ないで選び公開した（ルリグなのでそのまま戻る）`));
    }
    return done(addLog({
      ...ctx,
      otherState: {
        ...ctx.otherState,
        lrig_deck: deckOBR.filter(n => n !== pickedOBR),
        lrig_trash: [...ctx.otherState.lrig_trash, pickedOBR],
      },
      lastProcessedCards: [pickedOBR],
    }, `対戦相手のルリグデッキから${nameOBR}を見ないで選び公開し、ルリグではないのでルリグトラッシュに置いた`));
  }
  // ルリグデッキにカードを追加（非ルリグをルリグトラッシュへ）
  if (stub.id === 'NON_LRIG_TO_LRIG_TRASH') {
    const target = (ctx.lastProcessedCards ?? [])[0];
    if (!target) return done(addLog(ctx, '対象なし'));
    // フィールドまたはトラッシュから除去してルリグトラッシュへ
    let newOwnerNLTLT = ctx.ownerState;
    if (fieldSigniStacks(newOwnerNLTLT).some(s => s?.at(-1) === target)) {
      newOwnerNLTLT = removeFromField(target, newOwnerNLTLT);
    } else {
      const ti = newOwnerNLTLT.trash.indexOf(target);
      if (ti >= 0) { const t = [...newOwnerNLTLT.trash]; t.splice(ti, 1); newOwnerNLTLT = { ...newOwnerNLTLT, trash: t }; }
    }
    newOwnerNLTLT = { ...newOwnerNLTLT, lrig_trash: [...newOwnerNLTLT.lrig_trash, target] };
    return done(addLog({ ...ctx, ownerState: newOwnerNLTLT },
      `${ctx.cardMap.get(target)?.CardName ?? target}→ルリグトラッシュ`));
  }
  // TRASH_ALL_BY_NAME_FROM_FIELD_AND_ENERGY: 対戦相手の場／エナから「カード名に《X》を含む」カードを一掃
  // 🆕**§5.3 `O-60` 第34バッチ（2026-09-03）＝カード名とゾーンは payload で受け取る。**
  // 🔴旧実装は `/「([^」]+)」/`（**かぎ括弧**）で名前を取ろうとしていたが、原文の綴りは《》なので
  //   **1本も当たらず恒久 no-op** だった。さらに照合が**完全一致**で、原文の「**含む**」（部分一致）と別物。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'TRASH_ALL_BY_NAME_FROM_FIELD_AND_ENERGY') {
    const specTABN = stub.trashAllByName;
    if (!specTABN) return done(addLog(ctx, '名前一致の一掃：対象の指定が無いため何もしない'));
    // 🆕§5.3 `O-306`＝**実効カード**の名前で判定する（`card_identity_overrides` ＋ 宣言名の変身規則）。
    //   🔴旧＝`getCardNum` で instance を剥がして**印刷名**を読んでいた＝同じカード（`WXEX2-10`）の E2 で
    //   《サーバント　ＺＥＲＯ》になったカードを**一掃できなかった**（コンボの本体が恒久 no-op）。
    const hitTABN = (cn: string) => (effectiveCardOf(cn, ctx.otherState, ctx.cardMap)?.CardName ?? '').includes(specTABN.nameContains);
    let newOtherTABN = ctx.otherState;
    let countTABN = 0;
    if (specTABN.zones.includes('field')) {
      for (let zi = 0; zi < 3; zi++) {
        const top = newOtherTABN.field.signi[zi]?.at(-1);
        if (!top || !hitTABN(top)) continue;
        const removedTABN = removeFromField(top, newOtherTABN);
        newOtherTABN = { ...removedTABN, trash: [...removedTABN.trash, top] };
        countTABN++;
      }
    }
    if (specTABN.zones.includes('energy') && !oppZoneMoveBlocked('energy', 'opponent', ctx, 'trash')) {
      const enaToTrashTABN = newOtherTABN.energy.filter(hitTABN);
      countTABN += enaToTrashTABN.length;
      newOtherTABN = {
        ...newOtherTABN,
        energy: newOtherTABN.energy.filter(cn => !hitTABN(cn)),
        trash: [...newOtherTABN.trash, ...enaToTrashTABN],
      };
    }
    return done(addLog({ ...ctx, otherState: newOtherTABN },
      `カード名に《${specTABN.nameContains}》を含むカード${countTABN}枚を対戦相手の${specTABN.zones.join('・')}からトラッシュ`));
  }
  // === バッチ4: デッキ/手札/エナ操作 ===
  // DRAW: N枚ドロー
  // 🆕**§5.3 `O-60` 第59バッチ（2026-09-03）＝枚数は payload（`count`）で受け取る。**
  //   🔴旧実装は `sourceAbilityText(ctx)` に `カードを([０-９\d]+)枚引く` を当てていたが、
  //     この受け皿へ来る唯一の文型（「デッキをシャッフルし一番上のカードを公開し手札に加える」）の
  //     原文には**その句が無い**＝**必ず外れて既定1**だった（たまたま正しい数だっただけ）。
  //   ⚠**payload が無ければ1枚**＝この受け皿は「1枚を手札へ」以外の形を持たない
  //     （枚数が増える文型はすべて typed `DRAW` が拾う）。
  if (stub.id === 'DRAW') {
    const drawCountDRW = stub.count ?? 1;
    const sDRW = ctx.ownerState;
    const canDrawDRW = Math.min(drawCountDRW, sDRW.deck.length);
    const newSDRW: PlayerState = { ...sDRW, hand: [...sDRW.hand, ...sDRW.deck.slice(0, canDrawDRW)], deck: sDRW.deck.slice(canDrawDRW) };
    return done(addLog({ ...ctx, ownerState: newSDRW }, `${drawCountDRW}枚ドロー`));
  }
  // DRAW_DISCARD_COUNT_PLUS_N: 捨てた枚数+Nドロー
  // 🆕**加算値は payload（`drawDiscardPlus`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
  // 🔴旧実装は **カード全文**へ `/枚数に(\d+)を加えた/` を当てていた＝`WXDi-P00-018` は同じ効果内に
  //   「枚数**から**１を**引いた**」（相手側）が並んでおり、綴りが1文字違うだけの隣接表記だった。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定 +1 は原文を読まないドローになる。
  // 🆕**§5.3 `O-280`⑤（2026-09-08）＝引く側を payload で選べるようにした（`drawDiscardOwner`）。**
  //   🔴`WXDi-P00-018-E1` は同じ効果の中で「あなたは…＋１枚引く」「**対戦相手は**…−１枚引く」の
  //     2文を持つのに、このハンドラは `ctx.ownerState` 固定＝相手側の文が catch-all へ落ちていた。
  //   ⚠`plusN` が負のとき `drawCount` が負になりうる＝**0 で下限を切る**
  //     （旧式のままだと `deck.slice(0, -1)` で**デッキ末尾以外が全部手札に入る**）。
  if (stub.id === 'DRAW_DISCARD_COUNT_PLUS_N') {
    const plusN = stub.drawDiscardPlus;
    if (plusN === undefined) return done(addLog(ctx, '加算値なし（未指定）'));
    const discardCount = ctx.lastProcessedCards?.length ?? 0;
    const drawCount = Math.max(0, discardCount + plusN);
    const ownerDDCPN: Owner = stub.drawDiscardOwner === 'opponent' ? 'opponent' : 'self';
    const sDDCPN = ownerDDCPN === 'opponent' ? ctx.otherState : ctx.ownerState;
    const canDraw = Math.min(drawCount, sDDCPN.deck.length);
    const newSDDCPN: PlayerState = { ...sDDCPN, hand: [...sDDCPN.hand, ...sDDCPN.deck.slice(0, canDraw)], deck: sDDCPN.deck.slice(canDraw) };
    const ctxDDCPN = ownerDDCPN === 'opponent'
      ? { ...ctx, otherState: newSDDCPN }
      : { ...ctx, ownerState: newSDDCPN };
    return done(addLog(ctxDDCPN,
      `${ownerDDCPN === 'opponent' ? '対戦相手は' : ''}捨て${discardCount}枚${plusN >= 0 ? '+' : ''}${plusN}→${canDraw}枚ドロー`));
  }
  // 🏁**`LOOK_TOP_N` / `LOOK_TOP_SORT` / `LOOK_TOP_COLOR_SORT` / `LOOK_TOP_BY_LIFE_COUNT` は撤去した**
  //   （2026-09-05 §5.3 `O-60` 第74バッチ）＝**live 0 の死んだ枝**。4つとも見る枚数を
  //   カード全文の `/デッキ(?:の上)?(?:から)?([０-９\d]+)枚/` から読み、外れると**既定 3 枚**へ黙って落ちていた
  //   （隔てない隣の `LOOK_TOP_ONE_RETURN_REST_BOTTOM` が第27バッチで踏んだ罠と同じ形）。
  //   生成元の parser 規則（4本）も同時に撤去したので、この文型は【未実装】として逆翻訳に出る。
  //   ⚠復活させるなら**枚数を payload で受け取る**（隣の `lookTopReturnRestBottom` が先例）。
  // LOOK_TOP_ONE_RETURN_REST_BOTTOM: デッキ上N枚を確認し1枚をトップ・残りをデッキ下に
  // LOOK_TOP_ONE_RETURN_REST_BOTTOM: デッキ上N枚を見て1枚をトップへ・残りを好きな順番でデッキ下へ
  // 🆕**§5.3 `O-60` 第27バッチ（2026-09-03）＝見る枚数は payload で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に `/デッキ(?:の上)?(?:から)?([０-９\d]+)枚/` を当てていたが、
  //   原文は「デッキの上から**カードを**２枚見る」なので当たらず**既定 2** に落ちていた。
  //   しかもこの効果は `CHOOSE` の片方の枝なので、**カード全文には別の枝の数字も並ぶ**（先頭一致で拾う）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'LOOK_TOP_ONE_RETURN_REST_BOTTOM') {
    const specLTORB = stub.lookTopReturnRestBottom;
    if (!specLTORB) return done(addLog(ctx, 'デッキ上の確認：枚数が無いため何もしない'));
    const visLTORB = ctx.ownerState.deck.slice(0, Math.min(specLTORB.lookCount, ctx.ownerState.deck.length));
    if (visLTORB.length === 0) return done(addLog(ctx, 'デッキなし'));
    const newSLTORB: PlayerState = { ...ctx.ownerState, deck: ctx.ownerState.deck.slice(visLTORB.length) };
    return needsInteraction(
      logLooked({ ...ctx, ownerState: newSLTORB }, `デッキの上から${visLTORB.length}枚`, visLTORB, { note: '（1枚をトップへ・残りはデッキ下へ）' }),
      { type: 'LOOK_AND_REORDER', cards: visLTORB, canTrash: false, destLocation: 'deck', destOwner: 'self', destPosition: 'first_top_rest_bottom', private: true },
    );
  }
  // 🏁**`LOOK_TOP_SPELLS_TO_HAND` は撤去した**（2026-09-03 §5.3 `O-60` 第27バッチ）＝**live 0件の死んだ枝**。
  //   唯一の該当カード（`WX10-033-BURST`）は parser の手前で typed な `REVEAL_AND_PICK{filter:{cardType:'スペル'},
  //   pickCount:'ALL'}` に解けており、この STUB へは1件も来ていなかった。
  //   （第5バッチの教訓＝**死んだ枝は catch-all の温床**。同じ壊れた regex を抱えたまま残さない。）
  // LIFE_TO_HAND_OPTIONAL: ライフクロス1枚を手札に加える
  if (stub.id === 'LIFE_TO_HAND_OPTIONAL') {
    const sLTH = ctx.ownerState;
    if (sLTH.life_cloth.length === 0) return done(addLog(ctx, 'ライフクロスなし'));
    const doLTH: StubAction = { type: 'STUB', id: 'INTERNAL_LIFE_TO_HAND_DO' };
    const skipLTH: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, 'ライフクロス1枚を手札に加えてもよい'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'do',   label: 'ライフクロスを手札に加える', action: doLTH   as EffectAction, available: true },
        // 🔴§5.3 `O-391`(b)＝辞退したら「そうした場合」（手札1枚をライフへ）は起きない。
        { id: 'skip', label: 'そうしない',                 action: skipLTH as EffectAction, available: true, declines: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_LIFE_TO_HAND_DO') {
    const sLTH = ctx.ownerState;
    if (sLTH.life_cloth.length === 0) return done(addLog(ctx, 'ライフクロスなし'));
    const topLife = sLTH.life_cloth.at(-1)!;
    const newSLTH: PlayerState = { ...sLTH, life_cloth: sLTH.life_cloth.slice(0, -1), hand: [...sLTH.hand, topLife] };
    return done(addLog({ ...ctx, ownerState: newSLTH }, 'ライフクロス1枚を手札に加えた'));
  }
  // OPP_TRASH_TO_DECK_TOP は line 1211 の handler で処理済み（dead code 削除）
  // この2 id は parser から生成されず、生成されれば原文の「能力を失う」と食い違ってエナをトラッシュする安全網。
  if (stub.id === 'REMOVE_OPP_MULTI_ENA' || stub.id === 'REMOVE_OPP_MULTI_ENA_ONLY') {
    const sROME = ctx.otherState;
    const multiColorROME = sROME.energy.filter(cn => (ctx.cardMap.get(cn)?.Color ?? '').includes('/'));
    if (multiColorROME.length === 0) return done(addLog(ctx, '相手の複数色エナなし'));
    const newSROME: PlayerState = {
      ...sROME,
      energy: sROME.energy.filter(cn => !(ctx.cardMap.get(cn)?.Color ?? '').includes('/')),
      trash: [...sROME.trash, ...multiColorROME],
    };
    return done(addLog({ ...ctx, otherState: newSROME }, `相手の複数色エナ${multiColorROME.length}枚をトラッシュへ`));
  }
  // BOTH_DISCARD_BY_CENTER_LEVEL: 両者センタールリグのレベル分捨て
  if (stub.id === 'BOTH_DISCARD_BY_CENTER_LEVEL') {
    const toHWBDCL = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const getLevel = (state: PlayerState) => {
      const cn = state.field.lrig.at(-1);
      return cn ? parseInt(toHWBDCL(ctx.cardMap.get(cn)?.Level ?? '0')) || 0 : 0;
    };
    // 「場にある最も高いレベルを持つセンタールリグのレベル」= 両者のルリグレベルの最大値
    const centerLevelBDCL = Math.max(getLevel(ctx.ownerState), getLevel(ctx.otherState));
    // 🆕2026-12-04＝**捨てる札は各プレイヤーが自分で選ぶ**（旧＝手札の先頭から自動で捨てていた・`WX16-016`）。
    //   公式FAQ `WX16-016`＝センタールリグが自分4・相手3なら両者4枚。
    if (centerLevelBDCL <= 0) return done(addLog(ctx, '両者センターレベル0枚ずつ捨て'));
    return exec({ type: 'SEQUENCE', steps: [
      { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: centerLevelBDCL } },
      { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: centerLevelBDCL } },
    ] } as EffectAction, addLog(ctx, `両者センターレベル${centerLevelBDCL}枚ずつ捨て`));
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `TRASH_SIGNI_UNDER_FIELD_SIGNI` は撤去した。`execStubPart1` の同名ハンドラ（トラッシュのシグニを場のシグニの下に置く＝live 9効果の原文）が先に必ず `return` する。ここは「シグニの下のカードを全部トラッシュ」という別の意味で、一度も届かなかった。
  // UNDER_SIGNI_TO_ENERGY: シグニ下カードをエナゾーンへ
  // UNDER_SIGNI_TO_ENERGY_IF_NO_CLASS: ソースシグニの下のカードを対象とし、エナに同クラスがなければエナへ
  if (stub.id === 'UNDER_SIGNI_TO_ENERGY_IF_NO_CLASS') {
    const srcUSTENC = ctx.sourceCardNum;
    if (!srcUSTENC) return done(addLog(ctx, 'ソースなし'));
    const srcZoneUSTENC = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === srcUSTENC);
    if (srcZoneUSTENC < 0) return done(addLog(ctx, 'ゾーン不明'));
    const stackUSTENC = ctx.ownerState.field.signi[srcZoneUSTENC] ?? [];
    const underUSTENC = stackUSTENC.slice(0, -1);
    if (underUSTENC.length === 0) return done(addLog(ctx, 'シグニの下にカードなし'));
    // 各underカードについて、エナゾーンに同クラスを持つシグニがない場合エナへ
    const targetCnUSTENC = underUSTENC.find(cn => {
      const cnClass = ctx.cardMap.get(cn)?.CardClass ?? '';
      if (!cnClass) return false;
      const cnClasses = cnClass.split(/[/／]/).map(s => s.trim()).filter(Boolean);
      return !ctx.ownerState.energy.some(enaCn => {
        const enaClass = ctx.cardMap.get(enaCn)?.CardClass ?? '';
        return cnClasses.some(cls => enaClass.includes(cls));
      });
    });
    if (!targetCnUSTENC) return done(addLog(ctx, 'エナゾーンに同クラスあり'));
    const newStackUSTENC = stackUSTENC.filter(c => c !== targetCnUSTENC);
    const newSigniUSTENC = [...ctx.ownerState.field.signi] as (string[] | null)[];
    newSigniUSTENC[srcZoneUSTENC] = newStackUSTENC.length > 0 ? newStackUSTENC : null;
    const newOwnerUSTENC = {
      ...ctx.ownerState,
      field: { ...ctx.ownerState.field, signi: newSigniUSTENC },
      energy: [...ctx.ownerState.energy, targetCnUSTENC],
    };
    return done(addLog({ ...ctx, ownerState: newOwnerUSTENC },
      `${ctx.cardMap.get(targetCnUSTENC)?.CardName ?? targetCnUSTENC}→エナゾーン（同クラスなし）`));
  }
  // ADD_CARD_TO_LRIG_DECK / ADD_CARD_TO_LRIG_DECK_HIDDEN: lastProcessedCards をルリグデッキに加える
  if (stub.id === 'ADD_CARD_TO_LRIG_DECK' || stub.id === 'ADD_CARD_TO_LRIG_DECK_HIDDEN') {
    const cardsACLD = ctx.lastProcessedCards?.length ? ctx.lastProcessedCards : [];
    if (cardsACLD.length > 0) {
      let sACLD = ctx.ownerState;
      for (const cn of cardsACLD) {
        sACLD = {
          ...sACLD,
          hand: sACLD.hand.filter(c => c !== cn),
          trash: sACLD.trash.filter(c => c !== cn),
          lrig_deck: [...sACLD.lrig_deck, cn],
        };
      }
      return done(addLog({ ...ctx, ownerState: sACLD }, `${cardsACLD.length}枚をルリグデッキに加えた`));
    }
    // 🆕**カード名は payload（`addToLrigDeck.cardNames`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
    // 🔴旧実装は `EffectText + BurstText`（**カード全文**）から `《([^》]+)》` を**全部**拾っており、
    //   **コスト記号まで候補に入っていた**（`WXDi-P09-007` は別の【起】の《無》《ゲーム１回》《緑×0》が混じり
    //   候補6件中3件がコスト表記。いまは実体が見つからず黙って捨てられているだけで、
    //   同名のカードが実在すれば**原文に無いカードをルリグデッキへ入れる**）。
    // ⚠**payload が無ければ何もしない**（fail-closed）。
    const nameMatchesACLD = stub.addToLrigDeck?.cardNames ?? [];
    if (nameMatchesACLD.length === 0) return done(addLog(ctx, 'カード名なし（未指定）'));
    // 各カード名に対応するインスタンスを lrig_deck → deck → hand → lrig_trash の順で探す
    const findInstance = (s: PlayerState, name: string): string | undefined => {
      const fromLrigDeck = s.lrig_deck.find(cn => cardOf(ctx.cardMap, cn)?.CardName === name);
      if (fromLrigDeck) return fromLrigDeck;
      const fromDeck = s.deck.find(cn => ctx.cardMap.get(cn)?.CardName === name);
      if (fromDeck) return fromDeck;
      const fromHand = s.hand.find(cn => ctx.cardMap.get(cn)?.CardName === name);
      if (fromHand) return fromHand;
      return s.lrig_trash.find(cn => cardOf(ctx.cardMap, cn)?.CardName === name);
    };
    const moveToLrigDeck = (s: PlayerState, inst: string): PlayerState => ({
      ...s,
      deck: s.deck.filter(c => c !== inst),
      hand: s.hand.filter(c => c !== inst),
      trash: s.trash.filter(c => c !== inst),
      lrig_trash: s.lrig_trash.filter(c => c !== inst),
      lrig_deck: s.lrig_deck.includes(inst) ? s.lrig_deck : [...s.lrig_deck, inst],
    });
    // 既存インスタンスが無ければゲーム外からトークン（レゾナクラフト等）を生成して instanceId を返す。
    // レゾナクラフトの候補（《白羅星姫 サタン》等）やアクセクラフト（《コードイート ケチャチャ》等）は
    // デッキに無いため、CardName→CardNum を解決して新規IDを作る。
    const resolveOrCreate = (name: string): string | undefined =>
      findInstance(ctx.ownerState, name) ?? createTokenInstanceId(ctx.cardMap, name, ctx.ownerState, ctx.otherState);
    // HIDDEN かつ 2候補ある場合：CHOOSE を提示
    if (stub.id === 'ADD_CARD_TO_LRIG_DECK_HIDDEN' && nameMatchesACLD.length >= 2) {
      const instA = resolveOrCreate(nameMatchesACLD[0]);
      const instB = resolveOrCreate(nameMatchesACLD[1]);
      const opts = [
        ...(instA ? [{ id: 'acldh_a', label: nameMatchesACLD[0], action: ({ type: 'STUB', id: 'INTERNAL_ACLDH_APPLY', value: instA } as StubAction) as EffectAction, available: true }] : []),
        ...(instB ? [{ id: 'acldh_b', label: nameMatchesACLD[1], action: ({ type: 'STUB', id: 'INTERNAL_ACLDH_APPLY', value: instB } as StubAction) as EffectAction, available: true }] : []),
      ];
      if (opts.length === 0) return done(addLog(ctx, `対象なし`));
      if (opts.length === 1) {
        const inst = (opts[0].action as StubAction).value as string;
        return done(addPrivateLog(addLog({ ...ctx, ownerState: moveToLrigDeck(ctx.ownerState, inst) }, '1枚を裏向きでルリグデッキに加えた'), `ルリグデッキに加えた札：${opts[0].label}`));
      }
      return needsInteraction(addLog(ctx, `${opts.map(o => o.label).join('・')}を公開`), {
        type: 'CHOOSE', count: 1, options: opts,
      });
    }
    // ADD_CARD_TO_LRIG_DECK（非HIDDEN）または1候補：全て追加
    // 既存インスタンスが無い名前はゲーム外トークン（アクセクラフト等）として生成する。
    let sACLD2 = ctx.ownerState;
    let addedACLD = 0;
    for (const name of nameMatchesACLD) {
      const inst = findInstance(sACLD2, name) ?? createTokenInstanceId(ctx.cardMap, name, sACLD2, ctx.otherState);
      if (inst) {
        sACLD2 = moveToLrigDeck(sACLD2, inst);
        addedACLD++;
      }
    }
    return done(addLog({ ...ctx, ownerState: sACLD2 },
      `ルリグデッキに${addedACLD}枚加えた（${nameMatchesACLD.join('・')}）`));
  }
  // INTERNAL_ACLDH_APPLY: ADD_CARD_TO_LRIG_DECK_HIDDEN の選択後処理
  if (stub.id === 'INTERNAL_ACLDH_APPLY') {
    const inst = typeof stub.value === 'string' ? stub.value : '';
    if (!inst) return done(addLog(ctx, 'インスタンスなし'));
    const moveToLD = (s: PlayerState, id: string): PlayerState => ({
      ...s,
      deck: s.deck.filter(c => c !== id),
      hand: s.hand.filter(c => c !== id),
      trash: s.trash.filter(c => c !== id),
      lrig_trash: s.lrig_trash.filter(c => c !== id),
      lrig_deck: s.lrig_deck.includes(id) ? s.lrig_deck : [...s.lrig_deck, id],
    });
    const name = cardOf(ctx.cardMap, inst)?.CardName ?? inst;
    // 🔴2026-12-28＝原文は「どちらか１枚を**対戦相手に見せずに裏向きで**」＝どちらを加えたかは自分だけの行へ（旧＝共有ログに名前を書いていた）。
    return done(addPrivateLog(addLog({ ...ctx, ownerState: moveToLD(ctx.ownerState, inst) }, 'どちらか1枚を裏向きでルリグデッキに加えた'), `ルリグデッキに加えた札：${name}`));
  }
  // INTERNAL_GEN_TOKEN_TO_LRIG_DECK: 指定 base CardNum のトークンをゲーム外生成しルリグデッキへ（フェゾーネ等）
  if (stub.id === 'INTERNAL_GEN_TOKEN_TO_LRIG_DECK') {
    const baseIGT = typeof stub.value === 'string' ? stub.value : '';
    if (!baseIGT) return done(addLog(ctx, 'CardNumなし'));
    const instIGT = createTokenInstanceId(ctx.cardMap, ctx.cardMap.get(baseIGT)?.CardName ?? baseIGT, ctx.ownerState, ctx.otherState);
    if (!instIGT) return done(addLog(ctx, `生成不可 ${baseIGT}`));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, lrig_deck: [...ctx.ownerState.lrig_deck, instIGT] } },
      `ルリグデッキに加えた: ${ctx.cardMap.get(baseIGT)?.CardName ?? baseIGT}`));
  }
  // 「あなたは対戦相手のレベルN以下のルリグによってダメージを受けない」の**宣言型**（§6.4 O-3 続き492）。
  // ⚠上の `PREVENT_LRIG_DAMAGE` と同じ理由でフラグを書かない＝**レベル限定を state では表せない**
  //   （書くとレベル無制限の1回無効に化ける）。判定は `isLrigDamagePrevented` が `value` を読む。
  if (stub.id === 'PREVENT_LOW_LEVEL_LRIG_DAMAGE') {
    return done(addLog(ctx, `ルリグダメージ無効（レベル${stub.value ?? '?'}以下・【常】宣言）`));
  }
  // PREVENT_DAMAGE_FROM_OPP_EFFECTS / PREVENT_DAMAGE_AND_LIFE_MOVE_BY_OPP:
  //   「あなたは対戦相手の**効果によって**ダメージを受けない」の**【常】宣言型**（§5.3 `O-295` 第259バッチ）。
  // 🔴**`prevent_lrig_damage` を書かない**＝上の `PREVENT_LRIG_DAMAGE` と同じ理由。
  //   旧実装はこのフラグを立てていたが、消費地点が `BattleScreen` の**ルリグアタックのダメージ**で、
  //   ①**アタックは「効果」ではない**（軸違いの過剰実行）②その分岐が消費時に `undefined` へ戻すので
  //   **1回で切れる**（【常】なのに過小実行）＝**両方向に外していた**。
  // 🔑判定は `isEffectDamagePreventedByOpp`（`effectEngine.ts`）が effectsMap と付与ストアから
  //   宣言を読み、**効果によるライフクラッシュの funnel `execLifeCrash`** で効く。
  if (stub.id === 'PREVENT_DAMAGE_FROM_OPP_EFFECTS' || stub.id === 'PREVENT_DAMAGE_AND_LIFE_MOVE_BY_OPP') {
    return done(addLog(ctx, '対戦相手の効果によるダメージ無効'));
  }
  // PREVENT_FIRST_DAMAGE_NEXT_OPP_TURN: 相手の次ターン最初のダメージを無効
  if (stub.id === 'PREVENT_FIRST_DAMAGE_NEXT_OPP_TURN') {
    // 🆕2026-12-24＝次の相手のターンが始まるまで予約として持つ（旧＝`prevent_next_damage` に足していたので、使ったターンの終わりに消えていた）。
    const newSPFDNOT: PlayerState = { ...ctx.ownerState, prevent_next_damage_next_opp_turn: [
      ...(ctx.ownerState.prevent_next_damage_next_opp_turn ?? []),
      { count: 1, ...(stub.damageSource ? { damageSource: stub.damageSource } : {}) },
    ] };
    return done(addLog({ ...ctx, ownerState: newSPFDNOT },
      `次の対戦相手のターンの間、${stub.damageSource === 'lrig' ? '対戦相手のルリグによる' : ''}最初のダメージを受けない`));
  }
  // === バッチ5: アクセ・デッキ・パワー補足 ===
  // 表示: バニッシュ時、トラッシュの《アクセアイコン》を持つシグニ1枚を対象とし、効果元がアクセされていた場合だけエナゾーンに置く（除去直前状態の解決時持ち回りは未実装）
  if (stub.id === 'DEFERRED_TRASH_ACCE_TO_ENERGY_IF_BANISHED_SOURCE_WAS_ACCED') {
    return done(addLog(ctx, '[未実装] バニッシュ前のアクセ状態を参照するトラッシュ→エナ'));
  }
  // ACCE_TO_ENERGY / PLACE_ACCE_SIGNI_TO_ENERGY: アクセカードをエナゾーンへ
  if (stub.id === 'ACCE_TO_ENERGY' || stub.id === 'PLACE_ACCE_SIGNI_TO_ENERGY') {
    const sATE = ctx.ownerState;
    const acceCardsATE = allAcceCards(sATE.field);
    if (acceCardsATE.length === 0) return done({ ...addLog(ctx, 'アクセなし'), lastProcessedCards: [] });
    const newSATE: PlayerState = {
      ...sATE,
      field: { ...sATE.field, signi_acce: [null, null, null] },
      energy: [...sATE.energy, ...acceCardsATE],
    };
    return done(addLog({
      ...ctx,
      ownerState: newSATE,
      lastProcessedCards: acceCardsATE,
    }, `アクセ${acceCardsATE.length}枚をエナゾーンへ`));
  }
  // ACCE_BANISH_SELF_TRASH: アクセを自分のトラッシュへ
  if (stub.id === 'ACCE_BANISH_SELF_TRASH') {
    const sABST = ctx.ownerState;
    const acceCardsABST = allAcceCards(sABST.field);
    if (acceCardsABST.length === 0) return done(addLog(ctx, 'アクセなし'));
    const newSABST: PlayerState = {
      ...sABST,
      field: { ...sABST.field, signi_acce: [null, null, null] },
      trash: [...sABST.trash, ...acceCardsABST],
    };
    return done(addLog({ ...ctx, ownerState: newSABST }, `アクセ${acceCardsABST.length}枚をトラッシュへ`));
  }
  // FROM_TRASH_TO_CENTER_ZONE: トラッシュからカードを中央シグニゾーン（zone[1]）に出す
  if (stub.id === 'FROM_TRASH_TO_CENTER_ZONE') {
    const cnFTCZ = ctx.sourceCardNum
      ? ctx.ownerState.trash.find(cn => cn === ctx.sourceCardNum)
      : (ctx.lastProcessedCards?.[0] ?? ctx.ownerState.trash.at(-1));
    if (!cnFTCZ) return done(addLog(ctx, 'トラッシュにカードなし'));
    const sFTCZ = ctx.ownerState;
    if (!canPlaceInSigniZone(sFTCZ, 1, ctx.cardMap)) return done(addLog(ctx, '中央のシグニゾーンにはシグニを配置できない'));
    // 🔴2026-12-26（公式FAQ `WXDi-P03-087`）＝効果で出すときも、レベル・リミットを超える／中央にすでにシグニがあるなら場に出ない。
    //   旧＝どちらも見ず、中央のシグニを（原文に無い）バニッシュしてまで出していた。
    const nameFTCZ = cardOf(ctx.cardMap, cnFTCZ)?.CardName ?? cnFTCZ;
    if (!openSigniZones(sFTCZ, ctx.cardMap).includes(1)) return done(addLog(ctx, `中央のシグニゾーンが空いていないため${nameFTCZ}を場に出せない`));
    const blockedFTCZ = deployLimitBlockReason({
      placingState: sFTCZ, opponentState: ctx.otherState, cardNum: cnFTCZ, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
      contCountCap: ctx.deployCountCapSelf, lrigLimit: ctx.lrigLimitSelf, isPlacingOwnerTurn: ctx.isOwnerTurn, zoneIndex: 1,
      placementSource: effectPlacementSource(ctx.sourceCardNum, ctx.cardMap), placementSourceCardNum: ctx.sourceCardNum,
    });
    if (blockedFTCZ) return done(addLog(ctx, deployLimitLogMessage(blockedFTCZ, nameFTCZ)));
    const newSigniFTCZ = [...sFTCZ.field.signi] as (string[] | null)[];
    newSigniFTCZ[1] = [cnFTCZ];
    const newOwnerFTCZ: PlayerState = {
      ...sFTCZ,
      trash: sFTCZ.trash.filter(c => c !== cnFTCZ),
      field: { ...sFTCZ.field, signi: newSigniFTCZ },
      signi_played_from_non_hand_this_turn: [...(sFTCZ.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== cnFTCZ), cnFTCZ],
      ...(ctx.sourceCardNum ? { signi_placed_by_source: { ...(sFTCZ.signi_placed_by_source ?? {}), [cnFTCZ]: ctx.sourceCardNum } } : {}),
    };
    return done(addLog({ ...ctx, ownerState: newOwnerFTCZ },
      `${ctx.cardMap.get(cnFTCZ)?.CardName ?? cnFTCZ}をトラッシュから中央ゾーン（zone2）に出す`));
  }
  // VIEW_AND_DISCARD_SPELL: 手札からスペルを選んでトラッシュへ
  if (stub.id === 'INTERNAL_TRASH_CARD') {
    const cnITC = ctx.lastProcessedCards?.[0];
    if (!cnITC) return done(ctx);
    const sITC = ctx.ownerState;
    const newSITC: PlayerState = { ...sITC, hand: sITC.hand.filter(c => c !== cnITC), trash: [...sITC.trash, cnITC] };
    return done(addLog({ ...ctx, ownerState: newSITC }, `${ctx.cardMap.get(cnITC)?.CardName ?? cnITC}をトラッシュへ`));
  }
  // 🗑**`STUB{LRIG_LIMIT_MODIFY}` は撤去した**（§5.3 `O-60` 第52バッチ・2026-09-03）＝
  //   受け皿は**最初から typed `LRIG_LIMIT_MODIFY`（`LrigLimitModifyAction{owner,delta,until}`）だった**。
  //   parser 側の regex が「リミット**は**N（増え|減る）」しか読まず、`WXDi-P16-047-E2` の
  //   「リミット**を**－１**する**」が届かないだけで、この STUB に落ちていた（第50バッチ②と同じ形）。
  // 🔴旧 STUB は **カード全文**へ `/リミットを?([＋+－-]?\d+)/` を当て、`owner` も `until` も持たず
  //   **常に自分のリミットを恒久的に**動かしていた（原文は「**対戦相手の**センタールリグ」「次の相手の
  //   メインフェイズ終了時まで」＝向きも寿命も違う）。
  // 内部: 選んだキーで下の処理をやり直す
  if (stub.id === 'INTERNAL_KEY_TO_CENTER_UNDER') {
    return exec({ ...stub, id: 'LRIG_TRASH_KEY_TO_CENTER_UNDER', value: ctx.lastProcessedCards?.[0] } as StubAction as EffectAction, ctx);
  }
  // 表示: ルリグトラッシュのキーをセンタールリグの下に置く
  if (stub.id === 'LRIG_TRASH_KEY_TO_CENTER_UNDER') {
    const sLTKCU = ctx.ownerState;
    // 🔴2026-12-24（`WXK09-005-E5`「白か黒のキー１枚を対象とし」）＝色で絞り、どれを置くかを選ぶ（旧＝色を見ず、最初のキーを自動で置いていた）。
    const pickedLTKCU = typeof stub.value === 'string' ? stub.value : undefined;
    const candsLTKCU = sLTKCU.lrig_trash.filter(cn => {
      const c = cardOf(ctx.cardMap, cn);
      return c?.Type === 'キー' && (!stub.costColors?.length || stub.costColors.some(col => (c.Color ?? '').includes(col)));
    });
    if (candsLTKCU.length === 0) return done(addLog(ctx, 'ルリグトラッシュに対象のキーなし'));
    if (!pickedLTKCU && candsLTKCU.length > 1) {
      return needsInteraction(addLog(ctx, 'センタールリグの下に置くキーを選ぶ'), {
        type: 'SELECT_TARGET', candidates: candsLTKCU, count: 1, optional: false, targetScope: 'self_lrig_trash',
        thenAction: { type: 'STUB', id: 'INTERNAL_KEY_TO_CENTER_UNDER', costColors: stub.costColors } as StubAction as EffectAction,
      });
    }
    const keyCardLTKCU = pickedLTKCU ?? candsLTKCU[0];
    const newLrigDeckLTKCU = [...sLTKCU.field.lrig];
    if (newLrigDeckLTKCU.length > 0) {
      newLrigDeckLTKCU.splice(newLrigDeckLTKCU.length - 1, 0, keyCardLTKCU);
    } else {
      newLrigDeckLTKCU.push(keyCardLTKCU);
    }
    const newSLTKCU: PlayerState = {
      ...sLTKCU,
      lrig_trash: sLTKCU.lrig_trash.filter(c => c !== keyCardLTKCU),
      field: { ...sLTKCU.field, lrig: newLrigDeckLTKCU },
    };
    return done(addLog({ ...ctx, ownerState: newSLTKCU },
      `${ctx.cardMap.get(keyCardLTKCU)?.CardName ?? keyCardLTKCU}をセンタールリグの下に`));
  }
  // === バッチ6: パワー補足・ウィルス・条件移動 ===
  // 🏁**`POWER_CAP` のここのハンドラは撤去した**（2026-09-03 §5.3 `O-60` 第33バッチ）。
  //   これは**【常】の宣言型**で、実際に効くのは `effectEngine.calcFieldPowers` の `applyCaps`（payload を読む）。
  // 🔴旧実装は `EffectText + BurstText` に `/パワーが?(\d+)以下/` を当てていたが、原文は
  //   「パワーは30000**より大きくならない**」なので**1本も当たらず**、当たった場合でも
  //   `temp_power_mods` に差分を焼き込む＝**【常】の上限が一度きりの補正に化ける**形だった。

  // POWER_COPY_FROM_DOWNED: ダウンしたシグニのパワーを自シグニに加算
  if (stub.id === 'POWER_COPY_FROM_DOWNED') {
    if (!ctx.sourceCardNum) return done(ctx);
    let targetPowerPCFD = 0;
    // 🔴2026-12-25＝コストでダウンしたシグニは `last_cost_downed_signi`（支払いが記録）。旧＝必ず空の `lastProcessedCards` を見て、
    //   下の「ダウンしている左端のシグニ」へ落ちていた＝先にダウンしていた別のシグニのパワーを足した。
    const costDownedPCFD = ctx.ownerState.last_cost_downed_signi?.at(-1) ?? ctx.lastProcessedCards?.[0];
    if (costDownedPCFD) {
      targetPowerPCFD = ctx.effectivePowers?.get(costDownedPCFD) ?? (parseInt(cardOf(ctx.cardMap, costDownedPCFD)?.Power ?? '0') || 0);
    }
    if (!targetPowerPCFD) return done(addLog(ctx, 'ダウンシグニなし'));
    const modsPCFD = [...(ctx.ownerState.temp_power_mods ?? []), { cardNum: ctx.sourceCardNum, delta: targetPowerPCFD }];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: modsPCFD } },
      `ダウンシグニパワー+${targetPowerPCFD}`));
  }
  // POWER_MOD_MIRROR: 捨てたシグニのパワーを±として対象に適用
  // ・WXEX1-23文脈（lastProcessedCardsに相手シグニ）: -(捨てたパワー)を相手シグニへ
  // ・WXK06-049文脈（自場シグニが発動源）: +(捨てたパワー)を自シグニへ
  if (stub.id === 'POWER_MOD_MIRROR') {
    const lastDiscardedPMM = ctx.ownerState.trash.at(-1);
    const discardedPwPMM = lastDiscardedPMM ? (parseInt(ctx.cardMap.get(lastDiscardedPMM)?.Power ?? '0') || 0) : 0;
    const oppTargetPMM = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn));
    if (oppTargetPMM && discardedPwPMM > 0) {
      const modsPMM = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: oppTargetPMM, delta: -discardedPwPMM }];
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsPMM } },
        `${ctx.cardMap.get(oppTargetPMM)?.CardName ?? oppTargetPMM}のパワー-${discardedPwPMM}（捨てたシグニのパワー）`));
    }
    if (ctx.sourceCardNum && fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === ctx.sourceCardNum) && discardedPwPMM > 0) {
      const modsSelfPMM = [...(ctx.ownerState.temp_power_mods ?? []), { cardNum: ctx.sourceCardNum, delta: discardedPwPMM }];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: modsSelfPMM } },
        `${ctx.cardMap.get(ctx.sourceCardNum)?.CardName ?? ctx.sourceCardNum}のパワー+${discardedPwPMM}（捨てたシグニのパワー）`));
    }
    return done(addLog(ctx, `パワーミラー（対象なし / 捨てパワー${discardedPwPMM}）`));
  }
  // PLACE_VIRUS_CENTER: 相手の中央のシグニゾーンにウィルスを設置
  if (stub.id === 'PLACE_VIRUS_CENTER') {
    const sOtherPVC = ctx.otherState;
    const virusPVC = [...(sOtherPVC.field.signi_virus ?? [0, 0, 0])];
    if (isSigniZoneErased(sOtherPVC, 1)) return done(addLog(ctx, '中央のシグニゾーンが消えているため【ウィルス】を置けない'));
    if ((virusPVC[1] ?? 0) > 0) return done(addLog(ctx, '中央シグニゾーンには既に【ウィルス】がある'));
    virusPVC[1] = 1;
    const newSOtherPVC: PlayerState = { ...sOtherPVC, field: { ...sOtherPVC.field, signi_virus: virusPVC } };
    // ON_OPP_VIRUS_CHANGED検出用フラグ（置いた側=効果オーナーが監視者）
    const newOwnerPVC: PlayerState = { ...ctx.ownerState, opp_virus_placed_just: addVirusJust(ctx.ownerState.opp_virus_placed_just, 1) };
    return done(addLog({ ...ctx, ownerState: newOwnerPVC, otherState: newSOtherPVC }, '相手の中央シグニゾーンに【ウィルス】を設置'));
  }
  // PLACE_VIRUS_TO_2: 相手の場のウィルス合計が2になるようにウィルスを置く（WX19-045）
  if (stub.id === 'PLACE_VIRUS_TO_2') {
    const virusPV2 = [...(ctx.otherState.field.signi_virus ?? [0, 0, 0])];
    const totalPV2 = virusPV2.reduce((s, v) => s + v, 0);
    const neededPV2 = Math.max(0, 2 - totalPV2);
    if (neededPV2 === 0) return done(addLog(ctx, '相手のウィルスは既に2個以上'));
    let placedPV2 = 0;
    for (let i = 0; i < 3 && placedPV2 < neededPV2; i++) {
      if ((virusPV2[i] ?? 0) === 0 && !isSigniZoneErased(ctx.otherState, i)) { virusPV2[i] = 1; placedPV2++; }
    }
    const newOtherPV2: PlayerState = { ...ctx.otherState, field: { ...ctx.otherState.field, signi_virus: virusPV2 } };
    const newOwnerPV2: PlayerState = { ...ctx.ownerState, opp_virus_placed_just: addVirusJust(ctx.ownerState.opp_virus_placed_just, placedPV2) };
    return done(addLog({ ...ctx, ownerState: newOwnerPV2, otherState: newOtherPV2 }, `相手シグニゾーンにウィルスを${placedPV2}個置く（合計2個に）`));
  }
  // SELF_TRASH_IF_NO_OPP_VIRUS: 相手にウィルスがなければ自トラッシュ
  if (stub.id === 'SELF_TRASH_IF_NO_OPP_VIRUS') {
    const hasVirusSTINOV = (ctx.otherState.field.signi_virus ?? []).some(v => (v ?? 0) > 0);
    if (hasVirusSTINOV) return done(addLog(ctx, '相手ウィルスあり（トラッシュなし）'));
    if (!ctx.sourceCardNum) return done(ctx);
    if (!fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === ctx.sourceCardNum))
      return done(addLog(ctx, 'フィールドにいない'));
    const removedSTINOV = removeFromField(ctx.sourceCardNum, ctx.ownerState);
    const newSSTINOV: PlayerState = { ...removedSTINOV, trash: [...removedSTINOV.trash, ctx.sourceCardNum] };
    return done(addLog({ ...ctx, ownerState: newSSTINOV }, '相手ウィルスなし→自トラッシュ'));
  }
  // SELF_TRASH_IF_NO_OPP_CHARM: 相手の場に【チャーム】がなければ自トラッシュ（WX13-086等）
  if (stub.id === 'SELF_TRASH_IF_NO_OPP_CHARM') {
    const hasCharmSTINOC = charmsOnField(ctx.otherState).length > 0;
    if (hasCharmSTINOC) return done(addLog(ctx, '相手チャームあり（トラッシュなし）'));
    if (!ctx.sourceCardNum) return done(ctx);
    if (!fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === ctx.sourceCardNum))
      return done(addLog(ctx, 'フィールドにいない'));
    const removedSTINOC = removeFromField(ctx.sourceCardNum, ctx.ownerState);
    const newSSTINOC: PlayerState = { ...removedSTINOC, trash: [...removedSTINOC.trash, ctx.sourceCardNum] };
    return done(addLog({ ...ctx, ownerState: newSSTINOC }, '相手チャームなし→自トラッシュ'));
  }
  // NO_ABILITY_SIGNI_TO_DECK_BOTTOM（`WXEX2-30`）＝【常】「アタックフェイズの間、能力を持たない対戦相手の
  // シグニが場を離れる場合、代わりにデッキの一番下に置かれる」＝**宣言だけ**。
  // 実体は場離れ置換チェーンの `applyEffectLeaveNoAbilityDeckBottomSubstitute`（`effectExecutor.ts`）が担う
  // （`EFFECT_LEAVE_REPLACE_BANISH` と同じ「CONTINUOUS は宣言・置換は離場側で読む」構造）。
  //
  // ⚠🔴**旧実装は「対戦相手のシグニ」を効果元シグニと取り違えて、自分の場のこのカード自身を自分のデッキ下へ
  //   送っていた**（しかも `!!EffectText` 判定は CSV の `-` を「能力あり」と読むので常に no-op ＝表に出なかった）。
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに生ID・カード番号・Markdown 強調がそのまま漏れていた（実装メモは上に残す）。
  // 表示: アタックフェイズの間、能力を持たない対戦相手のシグニが場を離れる場合、代わりにデッキの一番下に置かれる
  if (stub.id === 'NO_ABILITY_SIGNI_TO_DECK_BOTTOM') return done(ctx);
  // FROZEN_SIGNI_TO_TRASH_ON_LEAVE: 凍結状態のシグニが退場するとトラッシュへ
  if (stub.id === 'FROZEN_SIGNI_TO_TRASH_ON_LEAVE') {
    // 凍結シグニをフィールドからトラッシュへ移動
    let sFSTTOL = ctx.ownerState;
    const frozenSigni: string[] = [];
    for (let zi = 0; zi < 3; zi++) {
      if (isZoneFrozen(sFSTTOL, zi)) {
        const top = sFSTTOL.field.signi[zi]?.at(-1);
        if (top) frozenSigni.push(top);
      }
    }
    for (const cn of frozenSigni) {
      const removed = removeFromField(cn, sFSTTOL);
      sFSTTOL = { ...removed, trash: [...removed.trash, cn] };
    }
    return done(addLog({ ...ctx, ownerState: sFSTTOL }, `凍結シグニ${frozenSigni.length}枚をトラッシュへ`));
  }
  // FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM: 凍結シグニのバニッシュをデッキ下へ
  if (stub.id === 'FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM') {
    let sFSBTDB = ctx.ownerState;
    const frozenSigniFSBTDB: string[] = [];
    for (let zi = 0; zi < 3; zi++) {
      if (isZoneFrozen(sFSBTDB, zi)) {
        const top = sFSBTDB.field.signi[zi]?.at(-1);
        if (top) frozenSigniFSBTDB.push(top);
      }
    }
    for (const cn of frozenSigniFSBTDB) {
      const removed = removeFromField(cn, sFSBTDB);
      sFSBTDB = { ...removed, deck: [...removed.deck, cn] };
    }
    return done(addLog({ ...ctx, ownerState: sFSBTDB }, `凍結シグニ${frozenSigniFSBTDB.length}枚をデッキ下へ`));
  }
  // ALL_OPP_SIGNI_SERVANT_ZERO / MAKE_SERVANT_ZERO / MAKE_MULTI_SERVANT_ZERO / SIGNI_SERVANT_ZERO:
  // 対象シグニをサーバントZERO（WXDi-P07-TK01-A: Lv1 精元 無色 1000 能力なし）に変換
  if (stub.id === 'ALL_OPP_SIGNI_SERVANT_ZERO' || stub.id === 'MAKE_SERVANT_ZERO' || stub.id === 'MAKE_MULTI_SERVANT_ZERO' || stub.id === 'SIGNI_SERVANT_ZERO') {
    const SERVANT_ZERO_NUM = 'WXDi-P07-TK01-A';
    // MAKE_SERVANT_ZERO / SIGNI_SERVANT_ZERO: 相手シグニ1体を選択
    if ((stub.id === 'MAKE_SERVANT_ZERO' || stub.id === 'SIGNI_SERVANT_ZERO') && !ctx.lastProcessedCards?.length) {
      const oppSigniMSZ = fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string => !!c);
      if (oppSigniMSZ.length === 0) return done(addLog(ctx, '相手フィールドにシグニなし'));
      const applyMSZ: StubAction = { type: 'STUB', id: stub.id };
      return selectOrInteract(oppSigniMSZ, 1, false, 'opp_field', applyMSZ as EffectAction, undefined, ctx);
    }
    // 🔴2026-12-24（`WXDi-P09-005-E2`）＝「対戦相手のシグニを**２体まで対象とし**」＝選ばせる（旧＝選ばせず、3体いれば3体とも変えていた）。
    //   選んだ分はまとめて適用する（`value:'apply'`）＝1体ずつ適用すると帰結の「それら」が最後の1体になる。
    if (stub.id === 'MAKE_MULTI_SERVANT_ZERO') {
      if (stub.value !== 'apply') {
        const oppMMSZ = fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string => !!c);
        if (oppMMSZ.length === 0) return done(addLog(ctx, '相手フィールドにシグニなし'));
        return selectOrInteract(oppMMSZ, Math.min(stub.count ?? 2, oppMMSZ.length), true, 'opp_field',
          { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction,
          { type: 'STUB', id: 'MAKE_MULTI_SERVANT_ZERO', value: 'apply' } as StubAction, ctx);
      }
      if (!ctx.lastProcessedCards?.length) return done(ctx);
    }
    // 2026-12-26（公式FAQ `WXEX2-06`）＝「効果を受けない」シグニはカードの情報を変えられない＝《サーバント　ＺＥＲＯ》にもならない。
    const targets = (ctx.lastProcessedCards?.length ? ctx.lastProcessedCards :
      fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string => !!c)).filter(n => !isImmovableByEffect(n, ctx));
    if (targets.length === 0) return done(addLog(ctx, '対象なし'));
    // card_identity_overrides_this_turn: instanceId → 'WXDi-P07-TK01-A' に設定
    // battleCardMapがこれを解決し、power=1000/class=精元/color=無/abilities=なし が適用される
    // 🔴§5.3 `O-372`（2026-09-14）＝旧は永続の `card_identity_overrides` へ書いていた＝**ターン終了後もずっと ZERO のまま**だった。
    //   母集団（`census:population`「を《サーバント…》にする」）＝この4 id を使う live 8効果は**全部「ターン終了時まで」**。
    //   ⇒ ターン限定の `card_identity_overrides_this_turn`（turn-end で失効・場を離れたら掃除）へ書く。
    const identOverSZ = { ...(ctx.otherState.card_identity_overrides_this_turn ?? {}) };
    for (const cn of targets) identOverSZ[cn] = SERVANT_ZERO_NUM;
    const newSOtherSZ: PlayerState = { ...clearForIdentityChange(ctx.otherState, targets), card_identity_overrides_this_turn: identOverSZ };
    return done(addLog({ ...ctx, otherState: newSOtherSZ }, `${targets.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}を《サーバント　ＺＥＲＯ》にした`));
  }
  // 表示: ターン終了時まで、そのシグニ（直前に場に出したあなたのシグニ）を《サーバント　ＺＥＲＯ》にする
  // 🆕§5.3 `O-372`（`WXK11-014-E2`）＝**自分側・ターン限定**のサーバントZERO化。
  //   ⚠上の4 id は相手側・永続（`card_identity_overrides`）なので流用しない＝書き込み先は
  //   **`ownerState.card_identity_overrides_this_turn`**（`turnScopedState` の turn-end で失効・場を離れたら掃除）。
  //   読み手は `effectiveIdentityOverrides`（`battleCardMap`／augmented effectsMap／パワー基準値の共通 funnel）。
  if (stub.id === 'SELF_SIGNI_SERVANT_ZERO_THIS_TURN') {
    const SERVANT_ZERO_NUM_TT = 'WXDi-P07-TK01-A';
    const onField = new Set(fieldSigniStacks(ctx.ownerState).flatMap(z => z ?? []));
    const targetsTT = (ctx.lastProcessedCards ?? []).filter(cn => onField.has(cn));
    if (targetsTT.length === 0) return done(addLog(ctx, '対象なし（場に出したシグニがいない）'));
    const overridesTT = { ...(ctx.ownerState.card_identity_overrides_this_turn ?? {}) };
    for (const cn of targetsTT) overridesTT[cn] = SERVANT_ZERO_NUM_TT;
    return done(addLog({ ...ctx, ownerState: { ...clearForIdentityChange(ctx.ownerState, targetsTT), card_identity_overrides_this_turn: overridesTT } },
      `ターン終了時まで、${targetsTT.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}を《サーバント　ＺＥＲＯ》にした`));
  }
  // 表示: 対戦相手のルリグ1体を対象とし、ターン終了時まで、それのレベルを－1する
  // 🆕§5.3 `O-372`（`SP38-005-E1`）。🔑**新しい store は足さない**＝一時レベル store `attack_phase_level_overrides`
  //   （turn-end で失効・`applyContinuousBaseLevelOverride` が cardMap へ反映＝engine のレベル読み手が全部それを見る）。
  //   ⚠置き場は**効果の持ち主の state**（`applyTimedBaseLevel` と同じ規約。funnel は両者を読む）。
  //   ⚠現在値は `ctx.cardMap`（上書き適用済みの写し）から読む＝同じターンに2回使えば2下がる。0 未満にはしない。
  //   ⚠UI 側のレベル参照（グロウ・アーツ使用条件など）は `battleCardMap`＝この store を見ない既存の穴（SET_BASE_LEVEL と同じ）。
  if (stub.id === 'OPP_LRIG_LEVEL_MINUS_UNTIL_END_OF_TURN') {
    // 増減量は `value`（既定 −1）。
    const deltaLL = typeof stub.value === 'number' ? stub.value : -1;
    const picked = (stub as unknown as { lrigInstance?: string }).lrigInstance;
    const topsLL = lrigZoneTops(ctx.otherState.field).filter((n): n is string => !!n);
    if (topsLL.length === 0) return done(addLog(ctx, '対戦相手のルリグがいない（レベル変更なし）'));
    const nameLL = (n: string) => ctx.cardMap.get(n)?.CardName ?? cardOf(ctx.cardMap, n)?.CardName ?? n;
    const levelLL = (n: string) => parseInt((ctx.cardMap.get(n) ?? cardOf(ctx.cardMap, n))?.Level ?? '', 10);
    const target = picked && topsLL.includes(picked) ? picked : topsLL.length === 1 ? topsLL[0] : undefined;
    if (!target) {
      const optsLL = topsLL.map((n, i) => ({
        id: `lrig_${i}`, label: `${nameLL(n)}（レベル${levelLL(n)}）`, available: true,
        action: { type: 'STUB', id: stub.id, value: deltaLL, lrigInstance: n } as unknown as EffectAction,
      }));
      return needsInteraction(addLog(ctx, 'レベルを下げる対戦相手のルリグを選ぶ'), { type: 'CHOOSE', options: optsLL, count: 1 });
    }
    const cur = levelLL(target);
    if (!Number.isFinite(cur)) return done(addLog(ctx, `${nameLL(target)}のレベルが読めない（レベル変更なし）`));
    const next = Math.max(0, cur + deltaLL);
    const storeLL = { ...(ctx.ownerState.attack_phase_level_overrides ?? {}), [target]: next };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, attack_phase_level_overrides: storeLL } },
      `ターン終了時まで、${nameLL(target)}のレベルを${cur}→${next}にする`));
  }
  // 表示: 各プレイヤーは自分の手札からカードを1枚選んで公開する（公開した2枚を「この方法で公開された」カードとして後段が参照する）
  // 🆕§5.3 `O-372`（`WXEX2-80-E1`）。🔑新しい pending 型は足さない＝`selectOrInteract` の2段（自分→対戦相手 `opponentResponds`）。
  //   ⚠1段目の選択は2段目の apply の payload（`revealedSelf`）で運ぶ＝2段目の resume が `lastProcessedCards` を上書きするため。
  //   ⚠手札が0枚のプレイヤーは公開しない（その側を飛ばす）。
  if (stub.id === 'EACH_PLAYER_REVEAL_HAND_CARD') {
    const selfDone: StubAction = { type: 'STUB', id: 'INTERNAL_EACH_REVEAL_HAND_OPP' };
    if (ctx.ownerState.hand.length === 0) {
      return exec(selfDone, { ...ctx, lastProcessedCards: [] });
    }
    return selectOrInteract([...ctx.ownerState.hand], 1, false, 'self_hand', selfDone, undefined,
      addLog(ctx, '各プレイヤーは手札からカードを1枚公開する（あなたから）'));
  }
  if (stub.id === 'INTERNAL_EACH_REVEAL_HAND_OPP') {
    const revealedSelf = (ctx.lastProcessedCards ?? []).filter(cn => ctx.ownerState.hand.includes(cn)).slice(0, 1);
    const apply = { type: 'STUB', id: 'INTERNAL_EACH_REVEAL_HAND_APPLY', revealedSelf } as unknown as StubAction;
    if (ctx.otherState.hand.length === 0) {
      return exec(apply, { ...ctx, lastProcessedCards: [] });
    }
    return selectOrInteract([...ctx.otherState.hand], 1, false, 'opp_hand', apply, undefined, ctx, true);
  }
  if (stub.id === 'INTERNAL_EACH_REVEAL_HAND_APPLY') {
    const revealedSelf = ((stub as unknown as { revealedSelf?: string[] }).revealedSelf ?? []);
    const revealedOpp = (ctx.lastProcessedCards ?? []).filter(cn => ctx.otherState.hand.includes(cn)).slice(0, 1);
    const revealed = [...revealedSelf, ...revealedOpp];
    const nameOf = (cn: string) => cardOf(ctx.cardMap, cn)?.CardName ?? cn;
    return done(addLog({ ...ctx, lastProcessedCards: revealed },
      revealed.length > 0 ? `公開：${revealed.map(nameOf).join('・')}` : '公開されたカードはない'));
  }
  // REMOVE_OWN_MIKOMIKO_GUARD: 【みこみこ親衛隊】自身の【自】の「これを取り除く」（WX25-P3-TK03）
  // 表示: あなたの【みこみこ親衛隊】1つ（これ）を取り除く
  if (stub.id === 'REMOVE_OWN_MIKOMIKO_GUARD') {
    const restMG = Math.max(0, (ctx.ownerState.mikomiko_guards ?? 0) - 1);
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, mikomiko_guards: restMG || undefined } },
      `【みこみこ親衛隊】1つを取り除いた（残り${restMG}）`));
  }
  // DECLARED_NAME_TO_SERVANT_ZERO: 宣言したカード名の対戦相手のカードを《サーバント　ＺＥＲＯ》として扱う規則を置く（value:'field' で場だけ／until:'END_OF_TURN' でこのターンだけ）
  // 🆕§5.3 `O-306`（2026-09-11）＝**発動時点のスナップショットから「規則」へ置き換えた。**
  //   🔴旧＝一致した instance を `card_identity_overrides` へ**永続で**書いていた＝
  //     ①「このターン」（`WXEX2-10-E2`）でも**ターンを跨いで ZERO のまま** ②発動後にその領域へ来たカード
  //     （引いた札・場に出た札）は変身しない ③`WXK03-002-E2`（原文「対戦相手の**場にある**」）は live に
  //     `value` が無く、**手札・デッキ・エナ・トラッシュまで**変身させていた。
  //   ⇒ 規則（宣言名→変身先・領域）を**変身する側の state** に積み、実効の差し替えは
  //     `effectiveIdentityOverrides`（`nameIdentityRules.ts`）が読むたびに合成する。
  //   寿命＝`name_identity_rules_this_turn`（turn-end で失効＝`turnScopedState.ts` の登録表）／`name_identity_rules`（このゲームの間）。
  if (stub.id === 'DECLARED_NAME_TO_SERVANT_ZERO') {
    const SERVANT_ZERO_DN = 'WXDi-P07-TK01-A';
    const declaredDN = ctx.ownerState.declared_card_name ?? '';
    if (!declaredDN) return done(addLog(ctx, '宣言されたカード名がない（サーバントZERO化なし）'));
    if (!ctx.cardMap.has(SERVANT_ZERO_DN)) {
      return done(addLog(ctx, '《サーバント　ＺＥＲＯ》のカードデータが無い（サーバントZERO化なし）'));
    }
    const zonesDN: 'all' | 'field' = stub.value === 'field' ? 'field' : 'all';
    // 🔴2026-12-23（公式FAQ `WXK03-002`）＝「効果を受けない」シグニは変わらない（`nameRuleImmunity.ts`）。
    const topsDN = fieldSigniStacks(ctx.otherState).map(st => st?.at(-1)).filter((cn): cn is string => !!cn);
    const immuneDN = new Set(ctx.otherEffectImmuneNums ?? []);
    const srcTypeDN = cardOf(ctx.cardMap, ctx.sourceCardNum ?? '')?.Type;
    const ruleDN = {
      cardName: declaredDN, toCardNum: SERVANT_ZERO_DN, zones: zonesDN,
      ...(ctx.sourceCardNum ? { srcCardNum: ctx.sourceCardNum } : {}), ...(srcTypeDN ? { srcType: srcTypeDN } : {}),
      onFieldBefore: topsDN,
    };
    const thisTurnDN = stub.until === 'END_OF_TURN';
    // いま場にいる該当シグニは、受けていたパワー修正・得ていた能力を失って変わる（公式FAQ `WXDi-P11-031`）。
    const baseDN = clearForIdentityChange(ctx.otherState,
      topsDN.filter(cn => !immuneDN.has(cn) && cardOf(ctx.cardMap, cn)?.CardName === declaredDN));
    const newSOtherDN: PlayerState = thisTurnDN
      ? { ...baseDN, name_identity_rules_this_turn: [...(ctx.otherState.name_identity_rules_this_turn ?? []), ruleDN] }
      : { ...baseDN, name_identity_rules: [...(ctx.otherState.name_identity_rules ?? []), ruleDN] };
    const nowDN = nameRuleScopeCards(newSOtherDN, zonesDN)
      .filter(cn => !immuneDN.has(cn) && cardOf(ctx.cardMap, cn)?.CardName === declaredDN).length;
    return done(addLog({ ...ctx, otherState: newSOtherDN },
      `${thisTurnDN ? 'このターン' : 'このゲームの間'}、対戦相手の${zonesDN === 'field' ? '場' : 'すべての領域'}にある「${declaredDN}」は《サーバント　ＺＥＲＯ》になる（現在${nowDN}枚）`));
  }
  // === バッチ7: バニッシュ・トラッシュ・条件効果 ===
  // BANISH (STUB版): lastProcessedCards[0] か sourceCardNum をバニッシュ
  // 表示: この方法で処理したカード（無ければこのカード自身）をバニッシュする
  if (stub.id === 'BANISH') {
    const cnBAN = ctx.lastProcessedCards?.[0] ?? ctx.sourceCardNum;
    if (!cnBAN) return done(addLog(ctx, 'バニッシュ対象なし'));
    // バニッシュ先リダイレクト（トラッシュ/手札/デッキ下）を適用
    const foundOppBAN = fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cnBAN);
    if (foundOppBAN) {
      const { state: newSOtherBAN, log: logOppBAN } = banishDestination(removeFromField(cnBAN, ctx.otherState), ctx.ownerState, cnBAN, banishRedirectOpts(ctx, ctx.otherState, cnBAN));
      return done(addLog({ ...ctx, otherState: newSOtherBAN }, `${ctx.cardMap.get(cnBAN)?.CardName ?? cnBAN}${logOppBAN}`));
    }
    const foundSelfBAN = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cnBAN);
    if (foundSelfBAN) {
      const { state: newSBAN, log: logSelfBAN } = banishDestination(removeFromField(cnBAN, ctx.ownerState), ctx.otherState, cnBAN, banishRedirectOpts(ctx, ctx.ownerState, cnBAN));
      return done(addLog({ ...ctx, ownerState: newSBAN }, `${ctx.cardMap.get(cnBAN)?.CardName ?? cnBAN}${logSelfBAN}`));
    }
    return done(addLog(ctx, `${ctx.cardMap.get(cnBAN)?.CardName ?? cnBAN}はフィールドにない`));
  }
  // TRASH (STUB版): lastProcessedCards[0] か sourceCardNum をトラッシュへ
  // 表示: この方法で処理したカード（無ければこのカード自身）をトラッシュに置く
  if (stub.id === 'TRASH') {
    const cnTRS = ctx.lastProcessedCards?.[0] ?? ctx.sourceCardNum;
    if (!cnTRS) return done(addLog(ctx, 'トラッシュ対象なし'));
    // 自フィールド
    if (fieldSigniStacks(ctx.ownerState).some(s => s?.includes(cnTRS))) {
      const removedTRS = removeFromField(cnTRS, ctx.ownerState);
      return done(addLog({ ...ctx, ownerState: { ...removedTRS, trash: [...removedTRS.trash, cnTRS] } },
        `${ctx.cardMap.get(cnTRS)?.CardName ?? cnTRS}をトラッシュへ`));
    }
    // 自手札
    if (ctx.ownerState.hand.includes(cnTRS)) {
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, hand: ctx.ownerState.hand.filter(c => c !== cnTRS), trash: [...ctx.ownerState.trash, cnTRS] } },
        `${ctx.cardMap.get(cnTRS)?.CardName ?? cnTRS}をトラッシュへ`));
    }
    // 相手フィールド
    if (fieldSigniStacks(ctx.otherState).some(s => s?.includes(cnTRS))) {
      const removedTRS = removeFromField(cnTRS, ctx.otherState);
      return done(addLog({ ...ctx, otherState: { ...removedTRS, trash: [...removedTRS.trash, cnTRS] } },
        `${ctx.cardMap.get(cnTRS)?.CardName ?? cnTRS}をトラッシュへ`));
    }
    return done(addLog(ctx, `${ctx.cardMap.get(cnTRS)?.CardName ?? cnTRS}（TRASH STUB）`));
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `BANISH_FROM_GAME` は撤去した。`execStubPart1` の同名ハンドラ（トラッシュの効果元を除外するか問う）が先に必ず `return` する＝一度も届かない。
  // TRASH_ALL_OPP_CARDS: 対戦相手の指定ゾーンにあるカードをすべてトラッシュへ
  // 🆕**§5.3 `O-60` 第34バッチ（2026-09-03）＝対象ゾーンは payload（`trashAllOppZones`）で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に `/《X》を含むすべてのカードをトラッシュに置く/` を当てて
  //   **カード名一致のエナ限定トラッシュ**へ分岐し、外れると「場＋手札」だけの fallback へ落ちていた
  //   ＝原文（`WXK11-047`）にある**エナゾーンが丸ごと落ちる**過少実行だった。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'TRASH_ALL_OPP_CARDS') {
    const zonesTAOC = stub.trashAllOppZones;
    if (!zonesTAOC?.length) return done(addLog(ctx, '相手カードの一掃：対象ゾーンが無いため何もしない'));
    let sOppTAOC = ctx.otherState;
    const toTrashTAOC: string[] = [];
    if (zonesTAOC.includes('hand') && !oppZoneMoveBlocked('hand', 'opponent', ctx, 'trash')) { toTrashTAOC.push(...sOppTAOC.hand); sOppTAOC = { ...sOppTAOC, hand: [] }; }
    if (zonesTAOC.includes('energy') && !oppZoneMoveBlocked('energy', 'opponent', ctx, 'trash')) { toTrashTAOC.push(...sOppTAOC.energy); sOppTAOC = { ...sOppTAOC, energy: [] }; }
    sOppTAOC = { ...sOppTAOC, trash: [...sOppTAOC.trash, ...toTrashTAOC] };
    const handEnergyCtxTAOC = addLog({ ...ctx, otherState: sOppTAOC },
      `対戦相手の${zonesTAOC.filter(z => z !== 'field').map(z => (z === 'hand' ? '手札' : 'エナゾーン')).join('・')}から${toTrashTAOC.length}枚をトラッシュへ`);
    // 🔴2026-12-14（§5.8 キーフォーマットの残り・`WXK11-047-E3`）＝場のシグニは**標準の TRASH（全体）**へ任せる。
    //   旧＝シグニゾーンを `null` で上書きしていた＝①付いていた【チャーム】【アクセ】【ソウル】・ダウン／凍結の印が残る
    //   ②チアゾーンのシグニを見ない ③「対戦相手の効果によって場を離れない」などの保護を無視、の3つが原文どおりでなかった。
    if (zonesTAOC.includes('field')) {
      return exec({ type: 'TRASH', target: { type: 'SIGNI', owner: 'opponent', count: 'ALL', filter: { cardType: 'シグニ' } } } as EffectAction,
        handEnergyCtxTAOC);
    }
    return done(handEnergyCtxTAOC);
  }
  // ABILITY_CHECK_ELSE_TRASH: 「それを手札に戻す。**それ**が能力を持たない場合、代わりにそれをトラッシュに置く」
  // （`WX25-P3-038`／`WX25-P3-069`／`WX25-P3-072`／`WX25-P3-073` の4カード＝いずれも直前ステップが BOUNCE）。
  //
  // ⚠🔴**旧実装は「それ」を効果元シグニだと取り違えていた**＝`ctx.sourceCardNum` の原文を見て、
  //   あまつさえ**自分の場のシグニを自分のトラッシュへ落として**いた（原文は相手シグニの行き先の話）。
  //   さらに `!!EffectText.trim()` 判定は CSV の `-`（素のシグニ158枚）を「能力あり」と読むため、
  //   実際には**常に no-op**で表に出ていなかった＝直したときに初めて誤動作が現れる形だった。
  // ⚠「代わりに」＝手札に戻さずトラッシュへ置く、だが JSON の構造は [BOUNCE, このSTUB] なので
  //   **戻したあとに手札→トラッシュへ移し替える事後補正**で等価な最終盤面を作る。
  //   ⚠その副作用として、BOUNCE 側が立てる `turn_signi_returned_to_hand`（G087 参照）は立ったままになる
  //   ＝「実際には手札を経由していない」ぶんだけ過剰に成立しうる近似（対象4カードは常に1体なので影響は限定的）。
  if (stub.id === 'ABILITY_CHECK_ELSE_TRASH') {
    const bouncedACET = ctx.lastProcessedCards ?? [];
    if (bouncedACET.length === 0) return done(ctx);
    let curACET = ctx;
    for (const numACET of bouncedACET) {
      // 戻した先は「そのシグニの持ち主の手札」＝相手側を先に見る（自分の場のシグニを戻す札もあるため両方見る）
      for (const ownACET of ['opponent', 'self'] as Owner[]) {
        const sACET = ownerState(ownACET, curACET);
        const idxACET = sACET.hand.lastIndexOf(numACET);
        if (idxACET < 0) continue;
        if (!hasNoAbility(numACET, curACET.cardMap, sACET, curACET.effectsMap?.get(getCardNum(numACET)))) {
          curACET = addLog(curACET, `${cardOf(curACET.cardMap, numACET)?.CardName ?? numACET}は能力を持つため手札のまま`);
          break;
        }
        const handACET = [...sACET.hand];
        handACET.splice(idxACET, 1);
        curACET = addLog(setOwnerState(ownACET, { ...sACET, hand: handACET, trash: [...sACET.trash, numACET] }, curACET),
          `${cardOf(curACET.cardMap, numACET)?.CardName ?? numACET}は能力を持たないため代わりにトラッシュへ`);
        break;
      }
    }
    return done(curACET);
  }
  // PICK_FROM_TRASHED_CARDS: 「この方法でトラッシュに置いたカードの中から」N枚（まで）選び、行き先へ送る。
  // 🔑候補は `ctx.lastProcessedCards` ∩ トラッシュ＝**直前のミル／トラッシュで実際に置かれた札だけ**。
  // 🔴従来はペイロードが無く、候補が**トラッシュ全体**・枚数1固定・行き先は手札固定だった
  //   （＝「この方法で」の限定も「N枚まで」も「エナゾーンに置く」も丸ごと落ちていた）。§6.4 O-11。
  // ⚠直前が「〜してもよい」で辞退されたときは lastProcessedCards が空＝候補0＝no-op が正しい挙動。
  //   ここでトラッシュ全体へフォールバックすると、置いていない札まで拾える過剰実行に戻る。
  if (stub.id === 'PICK_FROM_TRASHED_CARDS') {
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
    const pkPFTC = stub.trashedPick;
    if (!pkPFTC) {
      // ペイロード無し（旧 live レコード）＝従来どおりトラッシュ全体から1枚を手札へ。
      const trashPFTC = ctx.ownerState.trash;
      if (trashPFTC.length === 0) return done(addLog(ctx, 'トラッシュなし'));
      const thenPFTC: TransferToHandAction = { type: 'TRANSFER_TO_HAND', source: { type: 'TRASH_CARD', owner: 'self', count: 1 } };
      return needsInteraction(ctx, {
        type: 'SELECT_TARGET', candidates: trashPFTC, count: 1, optional: true,
        targetScope: 'self_trash', thenAction: thenPFTC,
      });
    }
    const candsPFTC = (ctx.lastProcessedCards ?? [])
      .filter(n => ctx.ownerState.trash.includes(n))
      .filter(n => matchesFilter(cardOf(ctx.cardMap, n), pkPFTC.filter));
    if (candsPFTC.length === 0) {
      // 🆕2026-12-24＝宣言だけの形は「1枚も選んでいない」を残す（残さないと、置いたカード全部を宣言したことになる）。
      return done(addLog(pkPFTC.dest === 'declare' ? { ...ctx, lastProcessedCards: [] } : ctx, 'この方法でトラッシュに置いたカードに該当なし'));
    }
    // 🆕`dest:'field'`＝選んだ札を**必ず場に出す**（`applyDirectAction` の ADD_TO_FIELD が
    //   選択された1枚を所在を問わず除去して配置する＝`hand_or_field` の場側と同じ受け皿）。
    // 🆕`dest:'declare'`＝**対象宣言だけ**（§5.3 `O-220` 第7バッチ）＝カードは動かさず選択結果だけを
    //   `lastProcessedCards` に残す（`SELECT_TARGET_ONLY` と同じ規約＝`INTERNAL_NOOP` を then に置く）。
    const thenByDest: EffectAction = pkPFTC.dest === 'declare'
      ? ({ type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction)
      : pkPFTC.dest === 'energy'
      ? ({ type: 'ENERGY_CHARGE', target: { type: 'TRASH_CARD', owner: 'self', count: 1 } } as EffectAction)
      : pkPFTC.dest === 'field'
        ? ({ type: 'ADD_TO_FIELD', owner: 'self' } as EffectAction)
        : ({ type: 'TRANSFER_TO_HAND', source: { type: 'TRASH_CARD', owner: 'self', count: 1 } } as TransferToHandAction as EffectAction);
    // dest:'hand_or_field'＝選んだ札ごとに「手札に加える／場に出す」を問う（既存 CHOOSE 部品を再利用）。
    const contPFTC: EffectAction | undefined = pkPFTC.dest === 'hand_or_field'
      ? ({ type: 'STUB', id: 'INTERNAL_TRASHED_PICK_HAND_OR_FIELD' } as StubAction as EffectAction)
      : undefined;
    return needsInteraction(addLog(ctx, `この方法でトラッシュに置いたカードから${pkPFTC.count}枚${pkPFTC.upTo ? 'まで' : ''}選択`), {
      type: 'SELECT_TARGET',
      candidates: candsPFTC,
      count: Math.min(pkPFTC.count, candsPFTC.length),
      optional: pkPFTC.upTo ?? false,
      targetScope: 'self_trash',
      // hand_or_field は移動を continuation 側で行うので、選択だけして thenAction は何もしない。
      thenAction: (contPFTC ? ({ type: 'SEQUENCE', steps: [], pickVerb: '手札に加えるか場に出す' } as SequenceAction as EffectAction) : thenByDest),
      ...(contPFTC ? { continuation: contPFTC } : {}),
    });
  }
  // INTERNAL_TRASHED_PICK_HAND_OR_FIELD: 上の選択結果（lastProcessedCards）を1枚ずつ手札／場へ振り分ける。
  if (stub.id === 'INTERNAL_TRASHED_PICK_HAND_OR_FIELD') {
    const queueITPHF = (ctx.lastProcessedCards ?? []).filter(n => ctx.ownerState.trash.includes(n));
    const headITPHF = queueITPHF[0];
    if (!headITPHF) return done(ctx);
    const restITPHF = queueITPHF.slice(1);
    // 残りは同じ STUB を自己チェーンする（lastProcessedCards を残り分で差し替えて再入）。
    const restStep: EffectAction | undefined = restITPHF.length === 0 ? undefined
      : ({ type: 'STUB', id: 'INTERNAL_TRASHED_PICK_HAND_OR_FIELD_REST', value: JSON.stringify(restITPHF) } as StubAction as EffectAction);
    const nameITPHF = cardOf(ctx.cardMap, headITPHF)?.CardName ?? headITPHF;
    // ⚠場出しはゾーン選択で中断しうる＝SEQUENCE の後続は落ちる（resumeSelectTarget の ADD_TO_FIELD 特例と
    //   同じ理由）。残りの振り分けは `PLACE_SIGNI_ON_FIELD.afterAction` に載せて配置後に実行する。
    const handBranch: EffectAction = restStep
      ? ({ type: 'SEQUENCE', steps: [{ type: 'STUB', id: 'INTERNAL_TRASHED_TO_HAND' } as StubAction, restStep] } as SequenceAction as EffectAction)
      : ({ type: 'STUB', id: 'INTERNAL_TRASHED_TO_HAND' } as StubAction as EffectAction);
    const fieldBranch: EffectAction = ({
      type: 'PLACE_SIGNI_ON_FIELD', owner: 'self', cardNums: [headITPHF],
      ...(restStep ? { afterAction: restStep } : {}),
    } as import('../types/effects').PlaceSigniOnFieldAction) as EffectAction;
    return needsInteraction(addLog(ctx, `${nameITPHF}を手札に加えるか場に出す`), {
      type: 'CHOOSE', count: 1, options: [
        { id: 'hand', label: '手札に加える', available: true, action: handBranch },
        { id: 'field', label: '場に出す', available: true, action: fieldBranch },
      ],
    });
  }
  if (stub.id === 'INTERNAL_TRASHED_PICK_HAND_OR_FIELD_REST') {
    const restIR: string[] = typeof stub.value === 'string' ? JSON.parse(stub.value) : [];
    return exec({ type: 'STUB', id: 'INTERNAL_TRASHED_PICK_HAND_OR_FIELD' } as StubAction as EffectAction,
      { ...ctx, lastProcessedCards: restIR });
  }
  // CONDITIONAL_ADD_HAND: フィールドにシグニがあれば手札に1枚追加
  if (stub.id === 'CONDITIONAL_ADD_HAND') {
    const hasSigniCAH = fieldSigniStacks(ctx.ownerState).some(s => s && s.length > 0);
    if (!hasSigniCAH) return done(addLog(ctx, 'フィールドにシグニなし（手札追加なし）'));
    const sCAH = ctx.ownerState;
    if (sCAH.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const drawnCAH = sCAH.deck[0];
    const newSCAH: PlayerState = { ...sCAH, deck: sCAH.deck.slice(1), hand: [...sCAH.hand, drawnCAH] };
    return done(addLog({ ...ctx, ownerState: newSCAH }, '条件達成→手札に1枚追加'));
  }
  // CONDITIONAL_DISCARD は退役（タスク12(lxii)・2026-07-31）。「条件付き手札捨て」と称して**条件を一切見ず
  // `ctx.ownerState.hand`＝自分の手札を1枚捨てる**だけの別物で、唯一の使用者 `WD16-016-BURST`
  // （対戦相手が捨てる側）では owner が反転していた。parser 側で `CONDITIONAL{HAND_COUNT}` の
  // 昇格置換へ組み替え、id ごと（アクション型 `ConditionalDiscardAction` も）退役させた。
  // ⚠この下の空行は必須＝genStubsMd の説明抽出（直前のコメント塊を拾う）に本コメントが混ざるのを防ぐ。

  // PICK_FROM_TRASHED_CARDS の後半 / CONDITIONAL_ALTERNATE_EFFECT: 代替効果（スキップ）
  // TRASH_SPELL_FREE_USE_LIMIT: トラッシュスペル無料使用制限（log）
  // OPP_DECLARE_COLOR: 相手が色を宣言（log）
  // 🏁2026-12-13（§5.8 キーフォーマットのレベル4・`WXK10-026-E2`）＝ここにあった `DISCARD_BY_POWER_MATCH` は撤去した。
  //   🔴`execStubPart3` の同名ハンドラより先に当たり、**コストで青のシグニを捨てたあとにもう1枚捨てさせ**、相手の手札から
  //   同じパワーのシグニを**自動で**1枚選んでいた。正しい処理は `execStubPart3`（コストで捨てたシグニのパワーを読む）。
  // === バッチ9: ルリグ・条件サーチ・選択系 ===
  // CRAFT_TO_LRIG_DECK / ADD_CRAFT_TO_LRIG_DECK: クラフトをルリグデッキへ
  // 原文の《クラフト名》を解決し、既存インスタンスが無ければゲーム外から生成して加える。
  // （旧実装は sourceCardNum＝本体カード自身を加える誤りだった。WXK01-042/WXK09-015/WXDi-P16-009）
  // 🆕**束の呼称／クラフト名／枚数は payload（`craftToLrigDeck`）**（§5.3 `O-60` 第56バッチ・2026-09-03）。
  // 🔴旧実装は `sourceAbilityText(ctx)` に `/([０-９\d]+)種類/` と `/《([^》]+)》/` を当てて読み分けていた
  //   ＝この funnel は行に `EffectText` が出ないので **`census:enginetext` から丸ごと隠れていた**
  //   （同じ巡で計器を較正して初めて見えた16ハンドラの1つ）。
  // ⚠**束→カード番号の対応表（`TOKEN_SETS`）は残す**＝あれはゲームデータであって原文の読み取りではない。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'CRAFT_TO_LRIG_DECK' || stub.id === 'ADD_CRAFT_TO_LRIG_DECK') {
    const specCTLD = stub.craftToLrigDeck;
    if (!specCTLD) return done(addLog(ctx, '加えるクラフトが未指定'));
    // 固定トークンセットから「N種類を選んでルリグデッキに加える」型（フェゾーネマジック/ダークアーツ）。
    // これらは原文に個別クラフト名を持たず「○○のクラフトからN種類を…加える(○○は5種類から)」と書かれる。
    const TOKEN_SETS: { keyword: string; nums: string[] }[] = [
      { keyword: 'フェゾーネマジック', nums: ['WXDi-P14-TK01', 'WXDi-P14-TK02', 'WXDi-P14-TK03', 'WXDi-P14-TK04', 'WXDi-P14-TK05'] },
      // 🆕§6.4 O-22(c) 是正＝キーワードは **'ヤミノアーツ'**。'ダークアーツ' は**全 CSV に1件も出ない**綴りで、
      //   `WX25-P1-034-E2`「**ヤミノアーツ**のクラフトから２種類を１枚ずつ…」に一致せず恒久 no-op だった。
      //   ⚠在庫の「クラフト5種が CSV に無い＝データ側の欠落」は **stale**＝実測では `WX25-P1-TK1`〜`TK5`
      //   （ダーク・バウンダリー／背闇之陣／ダーク・アナライズ／闇気揚々／ダーク・アウト＝いずれも
      //   Type『アーツ/クラフト』）が実在する。**カード名だけ見て綴りを決めない**（名前は「ダーク・○○」だが
      //   束の呼称は「ヤミノアーツ」）。
      { keyword: 'ヤミノアーツ',       nums: ['WX25-P1-TK1', 'WX25-P1-TK2', 'WX25-P1-TK3', 'WX25-P1-TK4', 'WX25-P1-TK5'] },
    ];
    const setCTLD = specCTLD.setKeyword ? TOKEN_SETS.find(s => s.keyword === specCTLD.setKeyword) : undefined;
    if (setCTLD) {
      const pickWantCTLD = specCTLD.pickCount ?? 1;
      const optsTS = setCTLD.nums
        .filter(num => !ctx.ownerState.lrig_deck.some(cn => getCardNum(cn) === num)) // 既にあるものは除外
        .map(num => ({
          id: `tokenset_${num}`,
          label: ctx.cardMap.get(num)?.CardName ?? num,
          action: ({ type: 'STUB', id: 'INTERNAL_GEN_TOKEN_TO_LRIG_DECK', value: num } as StubAction) as EffectAction,
          available: true,
        }));
      if (optsTS.length === 0) return done(addLog(ctx, `${setCTLD.keyword}：追加できるクラフトなし`));
      const pickTS = Math.min(pickWantCTLD, optsTS.length);
      return needsInteraction(addLog(ctx, `${setCTLD.keyword}のクラフトから${pickTS}種類を選んでルリグデッキに加える`), {
        type: 'CHOOSE', options: optsTS, count: pickTS, multiSelect: pickTS > 1,
      });
    }
    // payload の《名前》がクラフト/トークンとして解決できるときだけ採用する
    const craftNameCTLD2 = specCTLD.cardName && resolveTokenBase(ctx.cardMap, specCTLD.cardName) !== undefined
      ? specCTLD.cardName : undefined;
    let cnCTLD: string | undefined;
    if (craftNameCTLD2) {
      // 既存インスタンス（lrig_trash→field→lrig_deck）を優先、無ければゲーム外生成
      cnCTLD = ctx.ownerState.lrig_trash.find(cn => ctx.cardMap.get(cn)?.CardName === craftNameCTLD2)
        ?? ctx.ownerState.field.lrig.find(cn => ctx.cardMap.get(cn)?.CardName === craftNameCTLD2)
        ?? ctx.ownerState.lrig_deck.find(cn => cardOf(ctx.cardMap, cn)?.CardName === craftNameCTLD2)
        ?? createTokenInstanceId(ctx.cardMap, craftNameCTLD2, ctx.ownerState, ctx.otherState);
    }
    cnCTLD = cnCTLD ?? ctx.lastProcessedCards?.[0];
    if (!cnCTLD) return done(addLog(ctx, `クラフトカードなし${craftNameCTLD2 ? `（${craftNameCTLD2}）` : ''}`));
    if (ctx.ownerState.lrig_deck.includes(cnCTLD)) {
      return done(addLog(ctx, `${cardOf(ctx.cardMap, cnCTLD)?.CardName ?? cnCTLD}は既にルリグデッキにある`));
    }
    let sCTLD = ctx.ownerState;
    sCTLD = {
      ...sCTLD,
      hand: sCTLD.hand.filter(c => c !== cnCTLD),
      trash: sCTLD.trash.filter(c => c !== cnCTLD),
      lrig_trash: sCTLD.lrig_trash.filter(c => c !== cnCTLD),
      field: { ...sCTLD.field, lrig: sCTLD.field.lrig.filter(c => c !== cnCTLD) },
      lrig_deck: [...sCTLD.lrig_deck, cnCTLD],
    };
    return done(addLog({ ...ctx, ownerState: sCTLD }, `${ctx.cardMap.get(cnCTLD)?.CardName ?? cnCTLD}をルリグデッキに追加`));
  }
  // PLACE_LRIG_FROM_DECK_ON_TOP: 「あなたのルリグデッキから＜X＞１枚をこのルリグの上に置く」（`WXEX1-20-E2`・【グロウ】やグロウコストは無視）。
  // 🔴2026-10-21＝旧は**ルリグデッキの先頭を無条件で**センターへ重ねていた＝アーツ・アシストルリグ・別タイプでも「上に置いた」
  //   （自己対戦で乱数の答えを使ったときに発見した `CONDITIONAL_GROW_AND_KEY_DISABLE` と同じ形）。
  //   ⇒ 候補は**ルリグ（種別）かつ＜X＞**（payload `placeLrigClass`）。2枚以上なら選ばせる。
  // 表示: ルリグデッキから＜X＞のルリグ１枚をこのルリグの上に置く（【グロウ】やグロウコストは無視）
  if (stub.id === 'PLACE_LRIG_FROM_DECK_ON_TOP') {
    const clsPL = stub.placeLrigClass;
    const candsPL = [...new Set(ctx.ownerState.lrig_deck)].filter(id => {
      const c = cardOf(ctx.cardMap, id);
      return c?.Type === 'ルリグ' && (!clsPL || (c.CardClass ?? '').split(/[/／]/).some(x => x.trim().includes(clsPL)));
    });
    if (candsPL.length === 0) return done(ctx);   // 🔴共有ログに「無い」と書かない（ルリグデッキは非公開）
    return selectOrInteract(candsPL, 1, false, 'self_lrig_deck', { type: 'STUB', id: 'INTERNAL_PLACE_SELECTED_LRIG_ON_TOP' } as EffectAction, undefined, ctx);
  }
  // 表示: 選んだルリグをルリグデッキからセンタールリグの上に置く
  if (stub.id === 'INTERNAL_PLACE_SELECTED_LRIG_ON_TOP') {
    const pickPL = (ctx.lastProcessedCards ?? []).find(id => ctx.ownerState.lrig_deck.includes(id));
    if (!pickPL) return done(addLog(ctx, '置くルリグを選べなかった'));
    const newSPL: PlayerState = {
      ...ctx.ownerState,
      lrig_deck: ctx.ownerState.lrig_deck.filter(id => id !== pickPL),
      field: { ...ctx.ownerState.field, lrig: [...ctx.ownerState.field.lrig, pickPL] },
    };
    // 新しく場に出たルリグ＝《ゲーム１回》はあらためて使える（公式FAQ `WXK01-002`＝グロウと同じ）。
    const freshSPL = resetUsageForNewLrig(newSPL, liveEffectsOf(ctx, pickPL));
    return done(addLog({ ...ctx, ownerState: freshSPL }, `${cardOf(ctx.cardMap, pickPL)?.CardName ?? pickPL}をこのルリグの上に置く`));
  }
  // LRIG_LIMIT_UP_AND_COLOR_GAIN: ルリグリミット増加（+1）と色獲得（log）
  if (stub.id === 'LRIG_LIMIT_UP_AND_COLOR_GAIN') {
    const newSLLUACG: PlayerState = { ...ctx.ownerState, lrig_limit_mod: (ctx.ownerState.lrig_limit_mod ?? 0) + 1 };
    return done(addLog({ ...ctx, ownerState: newSLLUACG }, 'ルリグリミット+1（色獲得はエンジン処理）'));
  }
  // CONDITIONAL_SEARCH_IF_FIELD: フィールドにシグニがある場合サーチ
  if (stub.id === 'CONDITIONAL_SEARCH_IF_FIELD') {
    const hasSigniCSIF = fieldSigniStacks(ctx.ownerState).some(s => s && s.length > 0);
    if (!hasSigniCSIF) return done(addLog(ctx, 'フィールドにシグニなし（サーチなし）'));
    // デッキ上3枚からシグニを選択
    const deckCSIF = ctx.ownerState.deck;
    if (deckCSIF.length === 0) return done(addLog(ctx, 'デッキなし'));
    const topCSIF = deckCSIF.slice(0, Math.min(3, deckCSIF.length));
    const signiTopCSIF = topCSIF.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
    if (signiTopCSIF.length === 0) return done(addLog(ctx, 'デッキ上3枚にシグニなし'));
    const newSCSIF: PlayerState = { ...ctx.ownerState, deck: deckCSIF.slice(topCSIF.length), hand: [...ctx.ownerState.hand, signiTopCSIF[0]] };
    return done(addLog({ ...ctx, ownerState: newSCSIF }, `フィールドあり→${ctx.cardMap.get(signiTopCSIF[0])?.CardName ?? signiTopCSIF[0]}を手札へ`));
  }
  // CONDITIONAL_SEARCH_IF_RESONA: フィールドにレゾナがある場合サーチ
  if (stub.id === 'CONDITIONAL_SEARCH_IF_RESONA') {
    const hasResonaCSIR = fieldSigniStacks(ctx.ownerState).some(s => s && s.some(cn => isResonaType(ctx.cardMap.get(cn)?.Type)));
    if (!hasResonaCSIR) return done(addLog(ctx, 'レゾナなし（サーチなし）'));
    const deckCSIR = ctx.ownerState.deck;
    if (deckCSIR.length === 0) return done(addLog(ctx, 'デッキなし'));
    const topCSIR = deckCSIR.slice(0, Math.min(5, deckCSIR.length));
    const signiCSIR = topCSIR.find(cn => isSigniCard(ctx.cardMap.get(cn)));
    if (!signiCSIR) return done(addLog(ctx, 'デッキ上5枚にシグニなし'));
    const restCSIR = topCSIR.filter(cn => cn !== signiCSIR);
    const newSCSIR: PlayerState = { ...ctx.ownerState, deck: [...restCSIR, ...deckCSIR.slice(topCSIR.length)], hand: [...ctx.ownerState.hand, signiCSIR] };
    return done(addLog({ ...ctx, ownerState: newSCSIR }, `レゾナあり→${ctx.cardMap.get(signiCSIR)?.CardName ?? signiCSIR}を手札へ`));
  }
  // CHOSEN_TO_ENERGY_OR_HAND: 選んだカードをエナか手札か選択して追加
  if (stub.id === 'CHOSEN_TO_ENERGY_OR_HAND') {
    const cnCTEOH = ctx.lastProcessedCards?.[0];
    if (!cnCTEOH) return done(addLog(ctx, '対象カードなし'));
    const toHandCTEOH: StubAction = { type: 'STUB', id: 'INTERNAL_TRASH_TO_HAND' };
    const toEnaCTEOH: StubAction = { type: 'STUB', id: 'INTERNAL_TRASH_TO_ENERGY' };
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'to_hand', label: '手札に加える', action: toHandCTEOH, available: true },
        { id: 'to_energy', label: 'エナゾーンへ', action: toEnaCTEOH, available: true },
      ],
    });
  }
  // OPP_ENERGY_OR_DISCARD_CONDITION: 相手はエナゾーンかトラッシュか選択
  // ⚠2026-07-30（タスク12(lxi) 第2波）で**live 使用0**になった。唯一の使用元だった WDK10-001-E2 は
  //   標準ペア STUB{OPPONENT_PAY_OPTIONAL, opponentHandDiscard}＋CONDITIONAL へ移行済み。
  //   ⚠この実装は非回避枝が `ENERGY_CHARGE`（相手に**エナを与える**）になっており原文（相手のエナを
  //   トラッシュに置く）と符号が逆。新しいカードをここへ流さないこと＝回避クローズ形は
  //   OPPONENT_PAY_OPTIONAL を使う。
  if (stub.id === 'OPP_ENERGY_OR_DISCARD_CONDITION') {
    const toEnaOEODC: EnergyChargeAction = { type: 'ENERGY_CHARGE', target: { type: 'ENERGY_CARD', owner: 'opponent', count: 1 } };
    const toTrashOEODC: TrashAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: 1 } };
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1, opponentResponds: true,
      options: [
        { id: 'energy', label: 'エナからカードを置く', action: toEnaOEODC, available: ctx.otherState.energy.length > 0 },
        { id: 'discard', label: '手札を1枚捨てる', action: toTrashOEODC, available: ctx.otherState.hand.length > 0 },
      ],
    });
  }
  // PLACE_SIGNI_UNDER_SIGNI: このカードを、対象にしたシグニ（または場に出たシグニ）の下に置く
  // 🔴2026-12-24（ディーバのスペル照合）＝旧は「直前に処理したカード」を「効果元」の下に置く逆向きで、使う2枚
  //   （`WXDi-P05-060-E1`・`WXDi-P09-078-E1`）はどちらも**何も起きなかった**。
  if (stub.id === 'PLACE_SIGNI_UNDER_SIGNI') {
    const srcPSUS = ctx.sourceCardNum;
    const hostPSUS = stub.targetsTriggerSource ? ctx.triggeringCardNum : ctx.storedTargetCards?.[0];
    if (!srcPSUS || !hostPSUS || hostPSUS === srcPSUS) return done(addLog(ctx, '対象なし'));
    const fieldTopsPSUS = fieldSigniStacks(ctx.ownerState).map(st => st?.at(-1));
    if (!fieldTopsPSUS.includes(hostPSUS)) return done(addLog(ctx, '下に置く先のシグニが場にいない'));
    const isSigniPSUS = isSigniCard(cardOf(ctx.cardMap, srcPSUS));
    if (isSigniPSUS && !fieldTopsPSUS.includes(srcPSUS)) return done(addLog(ctx, 'このシグニが場にいない'));
    // シグニは場を離れ、下にあったカードごと置き先の下へ移る（付いていた札はルール処理でトラッシュ）。
    if (isSigniPSUS) {
      const movedPSUS = moveFieldSigniUnder(ctx.ownerState, srcPSUS, hostPSUS);
      if (!movedPSUS) return done(addLog(ctx, '下に置く先のシグニが場にいない'));
      return done(addLog({ ...ctx, ownerState: movedPSUS },
        `${ctx.cardMap.get(srcPSUS)?.CardName ?? srcPSUS}を${ctx.cardMap.get(hostPSUS)?.CardName ?? hostPSUS}の下に配置`));
    }
    return exec({ type: 'STUB', id: 'INTERNAL_PLACE_SELF_UNDER_SIGNI', value: hostPSUS } as StubAction, ctx);
  }
  // 🏁**`CONDITIONAL_PER_TRASH` は撤去した**（2026-09-05 §5.3 `O-60` 第74バッチ）＝
  //   **live 0 の死んだ枝**。アビリティブロックの原文に `トラッシュにN枚以上` を当てて
  //   閾値を読み、達成したら**1枚ドロー**するというカード固有の近似だった（帰結も原文を見ていない）。
  //   生成元の parser 規則（「この方法でトラッシュに置いたカードの中に」）も同時に撤去した＝
  //   この文型は `MILL_EACH_REPEAT_ON_NAME`（`O-22(b)`）が構造化して取っている。
  // 🆕§6.4 O-22(b) MILL_EACH_REPEAT_ON_NAME（`WX12-037-E2`）＝「各プレイヤーは自分のデッキの上から
  // カードをN枚トラッシュに置く。この方法でトラッシュに置いたカードの中にカード名に《X》を含む
  // カードがある場合、あなたはこの効果を繰り返してもよい。（リフレッシュはこの効果をすべて処理してから行う）」
  // ⚠**ミルもここで行う**（parser が前段の TRASH{DECK_CARD} ごと畳み込む）＝条件が見るのは
  //   「この方法で」置いた**両プレイヤー分**で、SEQUENCE の step ごとに上書きされる
  //   `lastProcessedCards` には相手の分しか残らない（＝分けると過少発火する）。
  // ⚠リフレッシュはこの効果の**処理中には起こさない**（原文の但し書き）＝デッキが尽きたら取れる分だけ取り、
  //   リフレッシュは BattleScreen の通常経路に任せる。デッキが尽きれば繰り返しも自然に止まる。
  if (stub.id === 'MILL_EACH_REPEAT_ON_NAME') {
    const specMER = stub.millEachRepeatOnName;
    if (!specMER) return done(addLog(ctx, 'パラメータなし＝未実装'));
    const millMER = (state: typeof ctx.ownerState) => {
      const took = state.deck.slice(0, specMER.count);
      return { state: { ...state, deck: state.deck.slice(took.length), trash: [...state.trash, ...took] }, took };
    };
    const selfMER = millMER(ctx.ownerState);
    const oppMER = millMER(ctx.otherState);
    const milledMER = [...selfMER.took, ...oppMER.took];
    let curMER = addLog({ ...ctx, ownerState: selfMER.state, otherState: oppMER.state },
      `各プレイヤーがデッキの上から${specMER.count}枚トラッシュへ（自分${selfMER.took.length}／相手${oppMER.took.length}）`);
    // 「カード名に《X》を含む」＝部分一致（《メツム》は《堕落の砲娘 メツミ》には含まれない＝名前そのものを見る）。
    const hitMER = milledMER.some(cn => (cardOf(curMER.cardMap, cn)?.CardName ?? '').includes(specMER.name));
    if (!hitMER || milledMER.length === 0) {
      return done(addLog(curMER, `《${specMER.name}》を含むカードなし（繰り返さない）`));
    }
    // 両者ともデッキが尽きていたら、繰り返しても何も起きないので問わない（無限ループ防止も兼ねる）。
    if (curMER.ownerState.deck.length === 0 && curMER.otherState.deck.length === 0) {
      return done(addLog(curMER, `《${specMER.name}》あり（両者のデッキが尽きたので繰り返さない）`));
    }
    curMER = addLog(curMER, `《${specMER.name}》を含むカードをトラッシュに置いた＝この効果を繰り返せる`);
    return needsInteraction(curMER, {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'repeat', label: 'この効果を繰り返す', action: stub as EffectAction, available: true },
        { id: 'stop', label: '繰り返さない', action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction, available: true },
      ],
    });
  }
  // REPEAT_BODY_WHILE: 条件を満たすかぎり、この効果の本体をもう一度実行して再判定する
  // 🆕**§5.3 `O-322`（2026-09-12）・`WXDi-CP01-033-E1`「そのカードが《コード２４３４　町田ちま》の場合、
  //   この効果を繰り返す」。**
  // 🔴旧＝`STUB{DEFERRED_REPEAT_ON_REVEALED_NAME}`＝`execStub.ts` のログだけの既定処理へ落ちる**真 no-op**。
  // ⚠**判定を先・実行を後**＝ここへ来た時点の `lastProcessedCards`（＝直前に処理したカード）で判定し、
  //   成立したときだけ本体を回す。逆にすると原文が1周多く回る。
  // ⚠**`maxRepeats` は無限ループの安全網**＝デッキが尽きる等で本体が盤面を動かさなくなると
  //   条件が永久に成立し続ける（`lastProcessedCards` が据え置かれる）。再入のたびに1減らす。
  if (stub.id === 'REPEAT_BODY_WHILE') {
    const specRBW = stub.repeatBodyWhile;
    if (!specRBW) return done(addLog(ctx, 'パラメータなし（未指定）'));
    const leftRBW = specRBW.maxRepeats ?? 60;
    // 再帰点（`STUB{REPEAT_BODY_SELF}`）を「1回ぶん寿命を減らした自分自身」へ差し替える。
    // 上限に達したらそこで打ち切る（何もしない SEQUENCE へ差し替える）。
    const selfRBW: EffectAction = leftRBW > 0
      ? ({ ...stub, repeatBodyWhile: { ...specRBW, maxRepeats: leftRBW - 1 } } as StubAction as EffectAction)
      : ({ type: 'SEQUENCE', steps: [] } as EffectAction);
    const substRBW = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(substRBW);
      if (!node || typeof node !== 'object') return node;
      const o = node as Record<string, unknown>;
      if (o.type === 'STUB' && o.id === 'REPEAT_BODY_SELF') return selfRBW;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(o)) out[k] = substRBW(v);
      return out;
    };
    return exec(substRBW(specRBW.body) as EffectAction, ctx);
  }
  // REPEAT_BODY_SELF: 繰り返しの再帰点（`REPEAT_BODY_WHILE` が実行前に自分自身へ差し替える目印）
  // ⚠差し替えられずにここへ来たら**何もしない**（fail-closed）＝上限到達か、単体で書かれた壊れた JSON。
  if (stub.id === 'REPEAT_BODY_SELF') return done(ctx);
  // VIEW_AND_DISCARD_SPELL (STUB版): 手札か場のカードを見てスペルを捨てる → 手札からスペルを1枚捨てる
  // (already implemented by batch 5 VIEW_AND_DISCARD_SPELL)
  // 表示: 対戦相手のトラッシュから選んだカード1枚を、下にカードがない対戦相手のシグニ1体の下に置く
  // OPP_TRASH_TO_OPP_SIGNI_UNDER（`WXK11-069-E2`「対戦相手のトラッシュから対象のカード１枚を、下にカードがない対象の対戦相手のシグニ１体の下に置く」）。
  // 🆕2026-12-13（§5.8 キーフォーマットのレベル3）＝🔴旧＝置くカードを選べず**トラッシュの一番上**に固定・置き先に
  //   「下にカードがない」の条件が無かった。⇒ ①トラッシュのカードを選ぶ（`stub.value` が無いとき）→ ②下にカードがないシグニを選ぶ。
  // 🔴R6-0（2026-09-16）＝置くカードは選択肢の action に焼き込み（`value`）、トラッシュから抜くのはゾーン確定後
  //   （対話をまたぐと `lastProcessedCards` は引き継がれない）。`INTERNAL_PICK_TO_TRAP` と同じ規約。
  if (stub.id === 'OPP_TRASH_TO_OPP_SIGNI_UNDER') {
    const sOTTOSU = ctx.otherState;
    const oppZonesOTTOSU = [0, 1, 2].filter(zi => (sOTTOSU.field.signi[zi]?.length ?? 0) === 1);
    if (oppZonesOTTOSU.length === 0) return done(addLog(ctx, '下にカードがない対戦相手のシグニがない'));
    const picked = typeof stub.value === 'string' ? stub.value : (stub.pickFromProcessed ? ctx.lastProcessedCards?.[0] : undefined);
    if (!picked) {
      if (sOTTOSU.trash.length === 0) return done(addLog(ctx, '相手トラッシュなし'));
      return needsInteraction(addLog(ctx, '対戦相手のトラッシュから下に置くカードを選ぶ'), {
        type: 'SELECT_TARGET', candidates: [...sOTTOSU.trash], count: 1, optional: false, targetScope: 'opp_trash',
        thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction as EffectAction,
        continuation: { type: 'STUB', id: 'OPP_TRASH_TO_OPP_SIGNI_UNDER', pickFromProcessed: true } as StubAction as EffectAction,
      });
    }
    if (!sOTTOSU.trash.includes(picked)) return done(addLog(ctx, '相手トラッシュに置くカードがない'));
    const placeAt = (zi: number) => ({ type: 'STUB', id: 'INTERNAL_OPP_TRASH_UNDER_SIGNI_ZONE', value: picked, count: zi } as StubAction as EffectAction);
    if (oppZonesOTTOSU.length === 1) return exec(placeAt(oppZonesOTTOSU[0]), ctx);
    const zoneOptsOTTOSU = oppZonesOTTOSU.map(zi => ({
      id: `ottbsu_zone_${zi}`, ...zoneAt('opponent', zi),
      label: `${ctx.cardMap.get(sOTTOSU.field.signi[zi]!.at(-1)!)?.CardName ?? ''}（ゾーン${zi + 1}）の下に置く`,
      action: placeAt(zi),
      available: true,
    }));
    return needsInteraction(addLog(ctx, `${ctx.cardMap.get(picked)?.CardName ?? picked}：どのシグニの下に置く？`), {
      type: 'CHOOSE', options: zoneOptsOTTOSU, count: 1,
    });
  }
  // INTERNAL_OPP_TRASH_UNDER_SIGNI_ZONE: stub.value=置くカード、stub.count=ゾーン番号
  if (stub.id === 'INTERNAL_OPP_TRASH_UNDER_SIGNI_ZONE') {
    const zoneIdxOTUSZ = typeof stub.count === 'number' ? stub.count : 0;
    const cardToPlaceOTUSZ = typeof stub.value === 'string' ? stub.value : null;
    if (!cardToPlaceOTUSZ) return done(addLog(ctx, 'カードなし'));
    if (!ctx.otherState.trash.includes(cardToPlaceOTUSZ)) return done(addLog(ctx, '相手トラッシュに置くカードがない'));
    const newSigniOTUSZ = ctx.otherState.field.signi.map((stack, i) => {
      if (i !== zoneIdxOTUSZ) return stack;
      return [cardToPlaceOTUSZ, ...(stack ?? [])];
    }) as (string[] | null)[];
    const newOtherOTUSZ = {
      ...ctx.otherState,
      trash: ctx.otherState.trash.filter(n => n !== cardToPlaceOTUSZ),
      field: { ...ctx.otherState.field, signi: newSigniOTUSZ },
    };
    return done(addLog({ ...ctx, otherState: newOtherOTUSZ, lastProcessedCards: [cardToPlaceOTUSZ] },
      `${ctx.cardMap.get(cardToPlaceOTUSZ)?.CardName ?? cardToPlaceOTUSZ}→相手ゾーン${zoneIdxOTUSZ + 1}のシグニ下へ`));
  }
  // === バッチ18: エンジン必須系 ===
  // トラップ系 ─────────────────────────────────────────────────────────

  // PLACE_TRAP_OPTIONAL / SET_HAND_CARD_AS_TRAP: 【トラップ】設置
  // 🔴`trapSource` を見る前は**手札固定**で、原文が「そのカードを」（直前に見たデッキの札）や
  //   「このシグニをエナゾーンから」と書いていても手札から設置していた＝**別のカードが場に置かれる**
  //   （§5.3 `O-55`・`LOOK_AND_REORDER` の2値フォールバック＝`O-53` と同型の固定フォールバック）。
  // ⚠設置の実体は出所非依存の `INTERNAL_ASK_TRAP_ZONE`→`INTERNAL_PICK_TO_TRAP` に寄せる
  //   （deck / hand / energy のどこからでも抜く）。⚠旧 `INTERNAL_SET_TRAP` は `hand.filter` しかしないので
  //   デッキ／エナ由来に使うと**元ゾーンに残ったままトラップにも現れる複製バグ**になる。
  if (stub.id === 'PLACE_TRAP_OPTIONAL' && stub.trapSource && stub.trapSource !== 'hand') {
    const srcTS = stub.trapSource;
    // 'looked'／'looked_or_hand'＝直前に見たカード（`resumeLookAndReorder` が lastProcessedCards に記録）。
    // ⚠**まだデッキに在るものだけ**を候補にする（見ただけで戻したカードが対象＝既に動いた札は除く）。
    const lookedTS = srcTS === 'energy_self' ? []
      : (ctx.lastProcessedCards ?? []).filter(c => ctx.ownerState.deck.includes(c));
    const candsTS = srcTS === 'energy_self'
      ? ((ctx.sourceCardNum && ctx.ownerState.energy.includes(ctx.sourceCardNum)) ? [ctx.sourceCardNum] : [])
      : srcTS === 'looked_or_hand' ? [...lookedTS, ...ctx.ownerState.hand]
      : lookedTS;
    if (candsTS.length === 0) return done({ ...addLog(ctx, 'トラップ設置：候補なし'), lastProcessedCards: [] });
    // 「設置してもよい」＝任意。⚠`energy_self` は選ぶ余地が無いので**枚数選択ではなく設置する/しないの2択**
    //   （`ADD_TO_FIELD` の thisCardOnly 経路と同規約）。
    // ⚠**ここだけは名前を出してよい**＝`energy_self` の候補は**公開領域のエナゾーンに居る効果元自身**で、
    //   相手には既に見えている（他の設置経路は裏向きなので名前を書かない＝golden `§5.1 V-285`）。
    if (srcTS === 'energy_self') {
      return needsInteraction(addLog(ctx, `${cardOf(ctx.cardMap, candsTS[0])?.CardName ?? candsTS[0]}を【トラップ】として設置しますか？`), {
        type: 'CHOOSE', count: 1, options: [
          { id: 'set', label: '【トラップ】として設置する', available: true,
            action: ({ type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE', value: candsTS[0] } as StubAction) as EffectAction },
          { id: 'skip', label: '設置しない', available: true,
            action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction },
        ],
      });
    }
    // §5.3 `O-87`＝任意かどうかは **payload** で決める（既定は任意＝原文の大多数が「してもよい」）。
    const optTS = stub.trapPlaceOptional !== false;
    return needsInteraction(addLog(ctx, `トラップにするカードを選択${optTS ? '（任意）' : ''}`), {
      type: 'SELECT_TARGET',
      candidates: candsTS,
      count: 1,
      optional: optTS,
      targetScope: 'self_hand',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE' } as StubAction) as EffectAction,
    });
  }
  if (stub.id === 'PLACE_TRAP_OPTIONAL' || stub.id === 'SET_HAND_CARD_AS_TRAP') {
    if (ctx.ownerState.hand.length === 0) return done(addLog(ctx, 'トラップ設置：手札なし'));
    // 🔴§5.3 `O-87`（2026-08-26・実機で判明）＝ここは `CHOOSE_TRAP_ZONE` → `INTERNAL_SET_TRAP{value:zone}` と
    //   繋いでおり、**設置するカードを `lastProcessedCards` に置いたまま対話を跨いでいた**。
    //   `PendingEffect` は `lastProcessedCards` を持たないので、**実アプリでは resume 時に必ず失われ**
    //   「トラップ設置：対象カードなし」で無言 no-op になる（golden は `finish()` が ctx を持ち回るので通ってしまう）。
    //   ⇒ **非手札枝と同じ `INTERNAL_ASK_TRAP_ZONE`（＝カードを stub の value に焼き込む）へ寄せる。**
    // 🔴同時に、ここは**無条件に `optional:false`（強制）**でもあった＝原文「設置しても**よい**」の
    //   `WX19-059-BURST`／`WX21-057-E1` から**設置しない選択を奪う過剰実行**。payload で分ける。
    const optPTO = stub.trapPlaceOptional !== false;
    return needsInteraction(addLog(ctx, `トラップにするカードを選択${optPTO ? '（任意）' : ''}`), {
      type: 'SELECT_TARGET',
      candidates: ctx.ownerState.hand,
      count: 1,
      optional: optPTO,
      targetScope: 'self_hand',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE' } as StubAction) as EffectAction,
    });
  }
  // INTERNAL_SPLIT_REVEALED（タスク12(lix)）: 公開してピックしなかった残りを「好きな枚数をデッキの一番下・
  // 残りを一番上」へ振り分けさせる。カードは resumeSearch が既にデッキから抜いてあるので、
  // G168 の分割UI（LOOK_AND_REORDER + destPosition:'split_top_bottom'）へそのまま載せるだけ。
  if (stub.id === 'INTERNAL_SPLIT_REVEALED') {
    const cardsSR = stub.revealed ?? [];
    if (cardsSR.length === 0) return done(ctx);
    return needsInteraction(ctx, {
      type: 'LOOK_AND_REORDER',
      cards: cardsSR,
      canTrash: false,
      destLocation: 'deck',
      // §6.4 O-2: 戻し先は**公開元デッキの持ち主**（resumeSearch が deckOwner を渡す）。省略時 self＝従来挙動。
      destOwner: stub.owner === 'opponent' ? 'opponent' : 'self',
      destPosition: 'split_top_bottom',
      private: true,
    });
  }
  // INTERNAL_REORDER_REMAINDER（§5.3 `O-51`・2026-08-29）: 公開してピックしなかった残りを
  //   「**好きな順番で**デッキの一番下（上）に置く」。行き先の位置は確定していて、**並び順だけ**を問う。
  //   ⚠`INTERNAL_SPLIT_REVEALED` との違いは destPosition だけ＝あちらは「上か下か」も選ばせる。
  //   カードは呼び出し側（resumeSearch / execRevealAndPick / execLookPickChain）が既にデッキから
  //   抜いてあるので、`LOOK_AND_REORDER` の並べ替えUI へそのまま載せる。
  //   🔴**1枚以下なら対話を出さない**＝順序に選択肢が無いのにモーダルを出すと、288効果すべてで
  //     「OK を押すだけの窓」が増える（`O-51` のブラスト半径はここで決まる）。呼び出し側でも弾くが、
  //     ここでも弾いて二重に守る（fail-safe）。
  if (stub.id === 'INTERNAL_REORDER_REMAINDER') {
    const cardsRR = stub.revealed ?? [];
    const posRR = stub.value === 'top' ? 'top' : 'bottom';
    const ownerRR = stub.owner === 'opponent' ? 'opponent' : 'self';
    if (cardsRR.length === 0) return done(ctx);
    if (cardsRR.length === 1) {
      // 並べ替える余地が無い＝そのまま置く（呼び出し側は既にデッキから抜いている）。
      const sRR = ownerState(ownerRR, ctx);
      const deckRR = posRR === 'bottom' ? [...sRR.deck, ...cardsRR] : [...cardsRR, ...sRR.deck];
      return done(addLog(setOwnerState(ownerRR, { ...sRR, deck: deckRR }, ctx),
        `残り1枚をデッキの${posRR === 'bottom' ? '一番下' : '一番上'}へ`));
    }
    return needsInteraction(ctx, {
      type: 'LOOK_AND_REORDER',
      cards: cardsRR,
      canTrash: false,
      destLocation: 'deck',
      // ⚠owner を渡さないと**効果オーナーのデッキ**へ戻す（deckOwner:'opponent' で複製バグ）＝
      //   `INTERNAL_SPLIT_REVEALED` が §6.4 O-2 で踏んだ穴と同じ。
      destOwner: ownerRR,
      destPosition: posRR,
      private: true,
      // 🔴**残りを片付けるだけの並べ替えで `lastProcessedCards` を潰さない**＝後段の
      //   `{$ref:'last_processed_count'}`（「この方法で手札に加えたカード1枚につき〜」）が
      //   ピック数ではなく残り枚数を読む（実測 `WXDi-P03-061-E2` が 2→3 に化けた）。
      keepLastProcessed: true,
    });
  }
  // INTERNAL_ASK_TRAP_ZONE / INTERNAL_PICK_TO_TRAP（LOOK_PICK_CHAIN の then:'trap'・タスク12(xlvi)(g)）。
  // ⚠既存の INTERNAL_SET_TRAP は **手札からの設置専用**（`hand.filter` でしか元ゾーンから抜かない）ため、
  //   デッキ公開札には使えない（デッキに残ったままトラップゾーンにも現れる＝複製バグになる）。
  //   LOOK_PICK_CHAIN はデッキをスライスしない設計なので、ここで明示的にデッキから抜く。
  if (stub.id === 'INTERNAL_ASK_TRAP_ZONE') {
    const cardAT = typeof stub.value === 'string' ? stub.value : (ctx.lastProcessedCards?.[0] ?? null);
    if (!cardAT) return done(addLog(ctx, 'トラップ設置：対象カードなし'));
    const trapsAT = ctx.ownerState.field.signi_traps ?? [null, null, null];
    const optsAT = [0, 1, 2].map(zi => ({
      id: `lpc_trap_zone_${zi}`, ...zoneAt('self', zi),
      // 既に【トラップ】があるゾーンを選ぶと元のカードはトラッシュへ行く＝ラベルで明示する
      label: trapsAT[zi] ? `ゾーン${zi + 1}に【トラップ】設置（既存の【トラップ】をトラッシュ）` : `ゾーン${zi + 1}に【トラップ】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_PICK_TO_TRAP', value: cardAT, count: zi } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.ownerState, zi),
    }));
    // 🔴**札の名前を書かない**＝`game_logs` は部屋で1本で相手へ同期される（閲覧者ごとの絞り込みは無い）。
    //   【トラップ】は**裏向き**で設置するものなので、ここに名前を出すと相手に中身が割れる（golden `§5.1 V-285`）。
    //   ⚠設置した本人は**自分の【トラップ】を盤面からめくって確認できる**（`BoardComponents` の覗き）。
    return needsInteraction(addLog(ctx, '【トラップ】として設置するゾーンを選択'), {
      type: 'CHOOSE', options: optsAT, count: 1,
    });
  }
  if (stub.id === 'INTERNAL_PICK_TO_TRAP') {
    const cardPT = typeof stub.value === 'string' ? stub.value : (ctx.lastProcessedCards?.[0] ?? null);
    const zonePT = typeof stub.count === 'number' ? stub.count : 0;
    if (!cardPT) return done(addLog(ctx, 'トラップ設置：対象カードなし'));
    const trapsPT = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])] as (string | null)[];
    const trashPT = [...ctx.ownerState.trash];
    if (trapsPT[zonePT]) trashPT.push(trapsPT[zonePT]!);
    trapsPT[zonePT] = cardPT;
    const newOwnerPT: PlayerState = {
      ...ctx.ownerState,
      // 元ゾーン（デッキ／手札／エナ）から抜く。どこにも無ければ何も抜かない（冪等）。
      // ⚠**エナを足さないと「このシグニをエナゾーンから【トラップ】として設置」でカードが複製される**
      //   （エナに残ったままトラップゾーンにも現れる＝§5.3 `O-55`）。
      deck: ctx.ownerState.deck.filter(c => c !== cardPT),
      hand: ctx.ownerState.hand.filter(c => c !== cardPT),
      energy: ctx.ownerState.energy.filter(c => c !== cardPT),
      trash: trashPT,
      field: { ...ctx.ownerState.field, signi_traps: trapsPT },
    };
    // 🔴**札の名前を書かない**（裏向き＝上の `INTERNAL_ASK_TRAP_ZONE` と同じ理由・golden `§5.1 V-285`）。
    return done(addLog({ ...ctx, ownerState: newOwnerPT, lastProcessedCards: [cardPT], trapSetOwners: [...(ctx.trapSetOwners ?? []), 'self'] },
      `【トラップ】をゾーン${zonePT + 1}に設置`));
  }
  // INTERNAL_SET_TRAP: ゾーン番号をstub.valueで受け取りトラップ設置
  // INTERNAL_SET_TRAP: 手札の1枚を指定ゾーンへ【トラップ】として置く（`lastProcessedCards[0]` を使う）。
  // ⚠§5.3 `O-87` 以降、**対話を跨ぐ経路からは呼ばない**（`PendingEffect` が `lastProcessedCards` を運ばず
  //   resume で必ず失われる）。跨ぐ場合は `INTERNAL_ASK_TRAP_ZONE`→`INTERNAL_PICK_TO_TRAP`（カードを value に焼く）。
  if (stub.id === 'INTERNAL_SET_TRAP') {
    const zoneIdxIST = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const trapCardIST = ctx.lastProcessedCards?.[0] ?? null;
    if (!trapCardIST) return done(addLog(ctx, 'トラップ設置：対象カードなし'));
    const currentTrapsIST = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])] as (string | null)[];
    const newTrashIST = [...ctx.ownerState.trash];
    if (currentTrapsIST[zoneIdxIST]) newTrashIST.push(currentTrapsIST[zoneIdxIST]!);
    currentTrapsIST[zoneIdxIST] = trapCardIST;
    const newHandIST = ctx.ownerState.hand.filter(c => c !== trapCardIST);
    const newOwnerIST = { ...ctx.ownerState, hand: newHandIST, trash: newTrashIST, field: { ...ctx.ownerState.field, signi_traps: currentTrapsIST } };
    return done(addLog({ ...ctx, ownerState: newOwnerIST, trapSetOwners: [...(ctx.trapSetOwners ?? []), 'self'] }, `トラップ設置: ゾーン${zoneIdxIST + 1}`));
  }
  // TRAP_TO_HAND: signi_trapsのカードを手札へ（全枚または選択）
  // 表示: 【トラップ】1つを対象とし、それを手札に戻す
  if (stub.id === 'RETURN_TRAP_TO_HAND_ONE') {
    const traps = (ctx.ownerState.field.signi_traps ?? []).filter(Boolean) as string[];
    if (traps.length === 0) return done({ ...addLog(ctx, '戻せるトラップがない'), lastProcessedCards: [] });
    const action: StubAction = { type: 'STUB', id: 'INTERNAL_RETURN_SELECTED_TRAP' };
    return selectOrInteract(traps, 1, false, 'self_field', action as EffectAction, undefined, ctx);
  }
  if (stub.id === 'INTERNAL_RETURN_SELECTED_TRAP') {
    const selected = ctx.lastProcessedCards?.[0];
    if (!selected) return done({ ...ctx, lastProcessedCards: [] });
    const traps = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])];
    const zi = traps.indexOf(selected);
    if (zi < 0) return done({ ...ctx, lastProcessedCards: [] });
    traps[zi] = null;
    return done({ ...ctx, ownerState: { ...ctx.ownerState, hand: [...ctx.ownerState.hand, selected], field: { ...ctx.ownerState.field, signi_traps: traps } }, lastProcessedCards: [selected] });
  }
  // 🆕§5.0 実装キュー 第222バッチ＝`WX19-064-E1` 選択肢②「【トラップ】１つを対象とし、それをトラッシュに置く」。
  //   `RETURN_TRAP_TO_HAND_ONE`（手札へ戻す）の完全な対で、行き先だけトラッシュにする。
  //   ⚠**活性化はしない**（`ACTIVATE_TRAP` とは別物＝トラップ効果を発動させずにただ捨てる）。
  // 表示: 【トラップ】1つを対象とし、それをトラッシュに置く
  if (stub.id === 'TRASH_TRAP_ONE') {
    const trapsTTO = (ctx.ownerState.field.signi_traps ?? []).filter(Boolean) as string[];
    // 🆕2026-12-26＝持ち主を書かない「【トラップ】１つを対象とし」（`WX19-064`②）＝相手の【トラップ】も選べる。
    //   ⚠相手の【トラップ】は裏向き＝カードを見せずシグニゾーンで選ばせる。
    if (stub.owner === 'any' && (ctx.otherState.field.signi_traps ?? []).some(Boolean)) {
      const optsTTO = (['opponent', 'self'] as const).flatMap(side => {
        const st = side === 'self' ? ctx.ownerState : ctx.otherState;
        return [0, 1, 2].filter(z => st.field.signi_traps?.[z]).map(z => ({
          id: `trash_trap_${side}_${z}`, ...zoneAt(side, z),
          label: `${side === 'self' ? '自分' : '相手'}のゾーン${z + 1}の【トラップ】をトラッシュに置く`,
          action: ({ type: 'STUB', id: 'INTERNAL_TRASH_TRAP_AT_ZONE', value: z, owner: side } as StubAction) as EffectAction,
          available: true,
        }));
      });
      return needsInteraction(addLog(ctx, 'トラッシュに置く【トラップ】を選択'), { type: 'CHOOSE', options: optsTTO, count: 1 });
    }
    if (trapsTTO.length === 0) return done({ ...addLog(ctx, 'トラッシュに置ける【トラップ】がない'), lastProcessedCards: [] });
    const actionTTO: StubAction = { type: 'STUB', id: 'INTERNAL_TRASH_SELECTED_TRAP' };
    return selectOrInteract(trapsTTO, 1, false, 'self_field', actionTTO as EffectAction, undefined, ctx);
  }
  if (stub.id === 'INTERNAL_TRASH_TRAP_AT_ZONE') {
    const zTTZ = typeof stub.value === 'number' ? stub.value : -1;
    const keyTTZ = stub.owner === 'self' ? 'ownerState' as const : 'otherState' as const;
    const stTTZ = ctx[keyTTZ];
    const trapTTZ = stTTZ.field.signi_traps?.[zTTZ];
    if (!trapTTZ) return done({ ...ctx, lastProcessedCards: [] });
    const arrTTZ = [...(stTTZ.field.signi_traps ?? [null, null, null])];
    arrTTZ[zTTZ] = null;
    return done(addLog({
      ...ctx, [keyTTZ]: { ...stTTZ, trash: [...stTTZ.trash, trapTTZ], field: { ...stTTZ.field, signi_traps: arrTTZ } },
      lastProcessedCards: [trapTTZ],
    }, `${stub.owner === 'self' ? '自分' : '相手'}のゾーン${zTTZ + 1}の【トラップ】（${cardOf(ctx.cardMap, trapTTZ)?.CardName ?? trapTTZ}）をトラッシュに置く`));
  }
  if (stub.id === 'INTERNAL_TRASH_SELECTED_TRAP') {
    const selected = ctx.lastProcessedCards?.[0];
    if (!selected) return done({ ...ctx, lastProcessedCards: [] });
    const traps = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])];
    const zi = traps.indexOf(selected);
    if (zi < 0) return done({ ...ctx, lastProcessedCards: [] });
    traps[zi] = null;
    return done({ ...ctx, ownerState: { ...ctx.ownerState, trash: [...ctx.ownerState.trash, selected], field: { ...ctx.ownerState.field, signi_traps: traps } }, lastProcessedCards: [selected] });
  }
  // TRAP_TO_HAND: 自分の【トラップ】を `trapToHand.count` 枚だけ手札に加える。
  //
  // 🔴**2026-08-26（§5.3 `O-60` 第7バッチ）＝ここはカード全文を
  //   `【トラップ】をN**枚**まで手札に加える` で読んでいた**が、実データの助数詞は「**つ**」なので
  //   **live 5効果すべてが1本も当たらず、既定の「場の【トラップ】を全部」へ落ちていた**＝
  //   「【トラップ】**１つ**を対象とし、それを手札に加える」が**3つ全部の回収**に化けていた。
  //   ⇒ parser が `trapToHand{count,upTo}` を刻み、engine は payload だけを読む。
  // ⚠**payload が無ければ何もしない**（fail-closed）。旧既定は過剰側だったので、落ちる向きを逆にした。
  if (stub.id === 'TRAP_TO_HAND') {
    const allTrapsTTH = (ctx.ownerState.field.signi_traps ?? [null, null, null]);
    const trapsToHandTTH = allTrapsTTH.filter(Boolean) as string[];
    const specTTH = stub.trapToHand;
    if (!specTTH) return done(addLog(ctx, `[未実装] 手札に加える【トラップ】の枚数が未指定（TRAP_TO_HAND・${ctx.sourceCardNum ?? '?'}）`));
    // 🆕§5.3 `O-87`＝**同じ選択プールに場のシグニも混ぜる**（`WX16-017`「あなたの【トラップ】**と
    //   ＜トリック＞のシグニ**を好きな数対象とし、それらを場から手札に加える」）。
    //   ⚠混ぜるのは**候補**だけで、`lastProcessedCards` に載せるのは【トラップ】だけ（下の APPLY 参照）。
    const signiCandsTTH = specTTH.alsoSigniFilter
      ? fieldCandidates(ctx.ownerState, specTTH.alsoSigniFilter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.ownerState, ctx))
      : [];
    const poolTTH = [...trapsToHandTTH, ...signiCandsTTH];
    if (poolTTH.length === 0) return doneFailed(addLog(ctx, 'トラップなし'));
    const maxCountTTH = specTTH.count === 'ALL' ? poolTTH.length : specTTH.count;
    // 🆕**`upTo` が立っていたら枚数が足りていても必ず選ばせる**（§5.3 `O-87`）＝
    //   `count:'ALL'` は原文「**好きな数**」＝0枚も選べるプレイヤーの選択であって「全部」ではない。
    //   ⚠旧実装は `maxCount < 候補数` のときしか UI を出さず、「好きな数」を**問答無用の全回収**にしていた。
    if (specTTH.upTo === true || (maxCountTTH < poolTTH.length && poolTTH.length > 1)) {
      return needsInteraction(addLog(ctx, `手札に加えるカードを${maxCountTTH}枚${specTTH.upTo ? 'まで' : ''}選択`), {
        type: 'SELECT_TARGET',
        candidates: poolTTH,
        count: maxCountTTH,
        optional: specTTH.upTo === true,
        targetScope: 'self_field',
        thenAction: ({ type: 'STUB', id: 'INTERNAL_TTH_APPLY' } as StubAction) as EffectAction,
      });
    }
    const takeTTH = poolTTH.slice(0, maxCountTTH);
    return done(applyTrapToHand(takeTTH, ctx));
  }
  // INTERNAL_TTH_APPLY: TRAP_TO_HAND選択完了後の適用
  if (stub.id === 'INTERNAL_TTH_APPLY') {
    const selectedTTH = ctx.lastProcessedCards ?? [];
    if (selectedTTH.length === 0) return done({ ...addLog(ctx, 'トラップ未選択'), lastProcessedCards: [] });
    return done(applyTrapToHand(selectedTTH, ctx));
  }
  // ACTIVATE_TRAP / ACTIVATE_TRAP_IN_FIELD: トラップを表向きにしてTRAP_ICON効果を発動
  if (stub.id === 'ACTIVATE_TRAP' || stub.id === 'ACTIVATE_TRAP_IN_FIELD') {
    const trapsAT: (string | null)[] = ctx.ownerState.field.signi_traps ?? [null, null, null];
    // 🆕🔴**§5.3 `O-263`（2026-09-06）＝「どの【トラップ】か」を payload から決める。**
    //   🔴旧はこの下の1行（`findIndex(t => t !== null)`）だけで、**原文2種類のどちらでも
    //     先頭の非 null トラップを自動で取っていた**＝
    //     ①「あなたの【トラップ】１つを**対象とし**」は**プレイヤーが選べない**
    //     ②「**このシグニと同じシグニゾーンにある**【トラップ】」は**別ゾーンを暴発させる**。
    //   ⚠**payload 無しは従来どおり先頭**＝`trapOp:'activate'` からの委譲や内部呼び出しを変えない。
    let zoneCandsAT = trapsAT.map((card, zi) => (card ? zi : -1)).filter(zi => zi >= 0);
    if (stub.trapTargetScope === 'source_zone') {
      // ⚠**効果元は自分の場のシグニ**（【自】アタックしたとき／【起】《ダウン》）。
      //   🔴**ゾーンが引けなければ何もしない**（fail-closed）＝ここで先頭へ落とすと旧バグに戻る。
      const srcAT = ctx.sourceCardNum ?? ctx.triggeringCardNum;
      const srcZoneAT = srcAT
        ? ctx.ownerState.field.signi.findIndex(stack => stack?.includes(srcAT))
        : -1;
      if (srcZoneAT < 0) return done(addLog(ctx, '効果元のシグニゾーンが特定できない'));
      zoneCandsAT = trapsAT[srcZoneAT] ? [srcZoneAT] : [];
      if (zoneCandsAT.length === 0) return done(addLog(ctx, 'このシグニと同じシグニゾーンに【トラップ】がない'));
    }
    // 🆕ルール上の誘発（`naturalTrap.ts`・2026-09-25）＝ゾーンを固定する。誘発から解決までに離れていたら何もしない。
    if (typeof stub.trapZoneIndex === 'number') {
      zoneCandsAT = trapsAT[stub.trapZoneIndex] ? [stub.trapZoneIndex] : [];
      if (zoneCandsAT.length === 0) return done(addLog(ctx, 'そのシグニゾーンに【トラップ】がない'));
    }
    // lastProcessedCardsに指定があればそのトラップを優先、なければ最初のトラップ。
    // 🔴`explicit` だけは **`trapTargetPicked` が立っているときしか読まない**＝先行ステップの
    //   置き土産（`SP26-001-E1` は直前に設置したカードが残る）を「選択」と誤読しないため。
    const selectedAT = stub.trapTargetScope === 'explicit'
      ? (stub.trapTargetPicked ? ctx.lastProcessedCards?.find(c => trapsAT.includes(c)) : undefined)
      : ctx.lastProcessedCards?.[0];
    let firstTrapIdxAT = selectedAT ? trapsAT.findIndex(t => t === selectedAT) : -1;
    // 候補外（別ゾーン）を指されたら捨てる＝`source_zone` の固定を上書きさせない。
    if (firstTrapIdxAT >= 0 && !zoneCandsAT.includes(firstTrapIdxAT)) firstTrapIdxAT = -1;
    // 🆕**`explicit`＝候補が2つ以上あるならプレイヤーに問う**（1つなら問わない＝§4.4 罠8l の規約）。
    if (firstTrapIdxAT < 0 && stub.trapTargetScope === 'explicit'
      && (zoneCandsAT.length > 1 || (stub.trapOptional && zoneCandsAT.length > 0 && !stub.trapTargetPicked))) {
      return needsInteraction(addLog(ctx, '発動する【トラップ】を選択'), {
        type: 'SELECT_TARGET',
        candidates: zoneCandsAT.map(zi => trapsAT[zi]!),
        count: 1,
        optional: !!stub.trapOptional,
        targetScope: 'self_field',
        thenAction: ({ ...stub, trapTargetPicked: true } as StubAction) as EffectAction,
      });
    }
    if (firstTrapIdxAT < 0) firstTrapIdxAT = zoneCandsAT[0] ?? -1;
    if (firstTrapIdxAT < 0) return doneFailed(addLog(ctx, 'トラップなし'));
    // 「…対象とし、トラッシュにあるこのカードをゲームから除外する。そうした場合、それを…」（`WX17-044-E2`）
    if (stub.trapExileSelfFromTrash) {
      const srcEx = ctx.sourceCardNum, st0 = ctx.ownerState;
      if (!srcEx || !st0.trash.includes(srcEx)) return doneFailed(addLog(ctx, 'このカードがトラッシュにない＝除外できない'));
      ctx = addLog({ ...ctx, ownerState: { ...st0, trash: st0.trash.filter(n => n !== srcEx), excluded: [...(st0.excluded ?? []), srcEx] } }, 'このカードをゲームから除外');
    }
    const trapCardAT = trapsAT[firstTrapIdxAT]!;
    const newTrapsAT = [...trapsAT] as (string | null)[];
    newTrapsAT[firstTrapIdxAT] = null;
    // トラップカードをトラッシュへ移動した状態を基点に
    const newOwnerAT = { ...ctx.ownerState, trash: [...ctx.ownerState.trash, trapCardAT], field: { ...ctx.ownerState.field, signi_traps: newTrapsAT } };
    // 🆕2026-12-22（報告 196102af）＝発動元はトラップのカードとその《トラップアイコン》（見出し・発動中の効果欄が読む）。
    const loggedCtxAT = addLog(withAbilitySource({ ...ctx, ownerState: newOwnerAT },
      { cardNum: trapCardAT, effectId: trapIconEffectOf(trapCardAT, { ...ctx, ownerState: newOwnerAT })?.effectId, asSource: true }), `トラップ発動: ゾーン${firstTrapIdxAT + 1}（${ctx.cardMap.get(trapCardAT)?.CardName ?? trapCardAT}）`);
    // TRAP_ICON効果を解析して実行
    // 🆕**§5.3 `O-240`**＝native が無ければ全領域付与（`GRANT_ALL_ZONE_TRAP_ICON`）を見る funnel を通す。
    const trapIconEffAT = trapIconEffectOf(trapCardAT, loggedCtxAT);
    if (trapIconEffAT && trapIconSuppressed(loggedCtxAT)) {
      return done(addLog({ ...loggedCtxAT, trapActivated: true },
        '《トラップアイコン》はこのターン発動しない（トリガー能力抑止）'));
    }
    if (trapIconEffAT) return exec(trapIconEffAT.action, { ...loggedCtxAT, trapActivated: true });
    return done({ ...loggedCtxAT, trapActivated: true });
  }
  // SET_OPP_SIGNI_AS_TRAP: 相手のシグニ1体をトラップとして設置
  if (stub.id === 'SET_OPP_SIGNI_AS_TRAP') {
    let oppSigniCandsSSOSAT = (ctx.otherState.field.signi.map((s, zi) => s?.at(-1) ? { instId: s.at(-1)!, zi } : null).filter(Boolean)) as Array<{ instId: string; zi: number }>;
    // 🆕**§5.3 `O-220` 第8バッチ（2026-09-02）＝任意コストの前に宣言した対象だけへ絞る。**
    //   「対戦相手のシグニ１体を**対象とし**、〈OR 任意コスト〉を払って**もよい**。**そうした場合、それを**
    //   【トラップ】として設置する」（`WX21-025-TRAP`）＝従来は支払いのあとで**もう一度選ばされて**いた。
    const fixedSSOSAT = stub.fixedCardNums ?? (stub.targetsStored ? ctx.storedTargetCards : undefined);
    if (fixedSSOSAT) oppSigniCandsSSOSAT = oppSigniCandsSSOSAT.filter(x => fixedSSOSAT.includes(x.instId));
    // 🔴2026-12-06（§5.8 `WX21-025`）＝「対戦相手のシグニ１体を対象とし」なのに自前の選択で【シャドウ】も効果耐性も見ていなかった。
    //   ⚠宣言済みの対象（`fixedSSOSAT`＝SELECT_TARGET_ONLY が絞り済み）は絞り直さない（耐性は設置の時点でも効かせる）。
    if (!fixedSSOSAT) {
      const keep = new Set(dropShadowedTargets(oppSigniCandsSSOSAT.map(x => x.instId), 'opp_field', ctx));
      oppSigniCandsSSOSAT = oppSigniCandsSSOSAT.filter(x => keep.has(x.instId));
    }
    // 🆕2026-12-24（RULES `R-134`）＝「効果を受けない」シグニも対象にはできる（設置の時点で何も起きない）。先に宣言した対象だけの形は従来どおり外す。
    if (fixedSSOSAT && ctx.otherEffectImmuneNums?.size) oppSigniCandsSSOSAT = oppSigniCandsSSOSAT.filter(x => !ctx.otherEffectImmuneNums!.has(x.instId));
    const guardedSSOSAT = oppSigniCandsSSOSAT.map(x => x.instId).filter(n => ctx.otherEffectImmuneNums?.has(n));
    if (oppSigniCandsSSOSAT.length === 0) return done(addLog(ctx, '相手シグニなし'));
    // 🔴**3点契約の③後半＝選択UIを開かずに即設置する**（実機 `V-130` と同型の罠）。
    if (fixedSSOSAT && oppSigniCandsSSOSAT.length === 1) {
      return exec({ type: 'STUB', id: 'INTERNAL_OPP_SIGNI_TO_TRAP' } as StubAction as EffectAction,
        { ...ctx, lastProcessedCards: [oppSigniCandsSSOSAT[0].instId] });
    }
    return needsInteraction(addLog(ctx, '相手のシグニを選択（トラップ化）'), {
      type: 'SELECT_TARGET',
      candidates: oppSigniCandsSSOSAT.map(x => x.instId),
      ...(guardedSSOSAT.length > 0 ? { protectedCards: guardedSSOSAT } : {}),
      count: 1,
      optional: false,
      targetScope: 'opp_field',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_OPP_SIGNI_TO_TRAP' } as StubAction) as EffectAction,
    });
  }
  // INTERNAL_OPP_SIGNI_TO_TRAP: 選択した相手シグニをトラップゾーンへ
  if (stub.id === 'INTERNAL_OPP_SIGNI_TO_TRAP') {
    const targetIOSTT = ctx.lastProcessedCards?.[0] ?? null;
    if (!targetIOSTT) return done(addLog(ctx, '対象なし'));
    if (ctx.otherEffectImmuneNums?.has(targetIOSTT)) {
      return done({ ...addLog(ctx, `${cardOf(ctx.cardMap, targetIOSTT)?.CardName ?? targetIOSTT}は効果を受けない`), lastProcessedCards: [] });
    }
    let zoneIdxIOSTT = -1;
    for (let zi = 0; zi < 3; zi++) {
      if ((ctx.otherState.field.signi[zi] ?? []).includes(targetIOSTT)) { zoneIdxIOSTT = zi; break; }
    }
    if (zoneIdxIOSTT < 0) return done(addLog(ctx, 'ゾーン特定失敗'));
    // 付いているカード（【チャーム】【アクセ】ほか）は `removeFromField` でトラッシュへ。
    // 🔴2026-12-26（§5.3 `O-619`・公式FAQ `WX21-003`）＝**下にあったカードはそのまま【トラップ】の下に残る**（旧＝すぐトラッシュへ置いていた）。
    const underIOSTT = (ctx.otherState.field.signi[zoneIdxIOSTT] ?? []).slice(0, -1);
    const aloneIOSTT = { ...ctx.otherState, field: { ...ctx.otherState.field, signi: ctx.otherState.field.signi.map((st, i) => i === zoneIdxIOSTT ? [targetIOSTT] : st) } };
    const leftIOSTT = ctx.otherState.field.signi[zoneIdxIOSTT]?.at(-1) === targetIOSTT
      ? removeFromField(targetIOSTT, aloneIOSTT)
      : { ...ctx.otherState, field: { ...ctx.otherState.field, signi: ctx.otherState.field.signi.map((st, i) => i === zoneIdxIOSTT ? null : st) } };
    const newOppTrapsIOSTT = [...(leftIOSTT.field.signi_traps ?? [null, null, null])] as (string | null)[];
    const newOppTrashIOSTT = [...leftIOSTT.trash];
    if (newOppTrapsIOSTT[zoneIdxIOSTT]) newOppTrashIOSTT.push(newOppTrapsIOSTT[zoneIdxIOSTT]!);
    newOppTrapsIOSTT[zoneIdxIOSTT] = targetIOSTT;
    const newOtherIOSTT = { ...leftIOSTT, trash: newOppTrashIOSTT, field: { ...leftIOSTT.field, signi_traps: newOppTrapsIOSTT,
      ...(underIOSTT.length ? { trap_under: { ...(leftIOSTT.field.trap_under ?? {}), [targetIOSTT]: underIOSTT } } : {}) } };
    return done(addLog({ ...ctx, otherState: newOtherIOSTT, trapSetOwners: [...(ctx.trapSetOwners ?? []), 'opponent'] }, `相手シグニ→トラップ: ゾーン${zoneIdxIOSTT + 1}`));
  }
  // TRAP_TO_SIGNI_IF_ZONE_EMPTY: このカードのゾーンにシグニがない場合、signi_traps[zone]→signi[zone]
  if (stub.id === 'TRAP_TO_SIGNI_IF_ZONE_EMPTY') {
    const srcCardTTSIZE = ctx.sourceCardNum ?? null;
    if (!srcCardTTSIZE) return done(addLog(ctx, 'sourceCardNumなし'));
    let zoneIdxTTSIZE = -1;
    for (let zi = 0; zi < 3; zi++) {
      const trapsArr = ctx.ownerState.field.signi_traps ?? [null, null, null];
      if (trapsArr[zi] === srcCardTTSIZE || (ctx.ownerState.field.signi[zi] ?? []).includes(srcCardTTSIZE)) {
        zoneIdxTTSIZE = zi; break;
      }
    }
    if (zoneIdxTTSIZE < 0) return done(addLog(ctx, 'ゾーン特定失敗'));
    if (ctx.ownerState.field.signi[zoneIdxTTSIZE]?.length) return done(addLog(ctx, 'ゾーンにシグニあり'));
    const trapCardTTSIZE = (ctx.ownerState.field.signi_traps ?? [])[zoneIdxTTSIZE];
    if (!trapCardTTSIZE) return done(addLog(ctx, 'トラップなし'));
    const newSigniTTSIZE = [...ctx.ownerState.field.signi] as (string[] | null)[];
    newSigniTTSIZE[zoneIdxTTSIZE] = [trapCardTTSIZE];
    const newTrapsTTSIZE = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])] as (string | null)[];
    newTrapsTTSIZE[zoneIdxTTSIZE] = null;
    const newOwnerTTSIZE = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi: newSigniTTSIZE, signi_traps: newTrapsTTSIZE } };
    return done(addLog({ ...ctx, ownerState: newOwnerTTSIZE }, `トラップ→シグニ: ゾーン${zoneIdxTTSIZE + 1}`));
  }
  // PLACE_TRAP_FROM_REVEALED: 前のLOOK_AND_REORDERで公開されたデッキ上N枚からトラップ設置
  // 🆕**公開枚数は payload（`placeTrapReveal.revealCount`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
  // 🔴旧実装は `EffectText + BurstText`（**カード全文**）を読んでおり、既定 **2枚**は原文（3〜5枚）と
  //   無関係な**過小実行**だった。「N枚見**て**」の連用形を後から足した履歴が、そのまま綴り依存の証拠。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'PLACE_TRAP_FROM_REVEALED') {
    const revealCountPTFR = stub.placeTrapReveal?.revealCount;
    if (revealCountPTFR === undefined) return done(addLog(ctx, '公開枚数なし（未指定）'));
    // デッキ上から公開カードを取得
    const topCardsPTFR = ctx.ownerState.deck.slice(0, revealCountPTFR);
    if (topCardsPTFR.length === 0) return done(addLog(ctx, 'デッキなし'));
    // 🔴R6-0（2026-09-16）＝**公開カードはデッキに残したまま** SEARCH を出す。
    //   旧実装はここでデッキから抜いていたが、`resumeSearch` の `restDest` は**デッキに居る残り札**しか動かさない
    //   ＝選ばなかった2〜3枚がデッキ下へ行かず**どこにも無くなっていた**（`WX16-061-E1`／`WX17-029-E1`／`WXEX2-15-E1`）。
    //   選んだ1枚は `INTERNAL_PICK_TO_TRAP` がデッキから抜く。
    const ctxPTFR = ctx;
    const noopPTFR: SequenceAction = { type: 'SEQUENCE', steps: [], pickVerb: '【トラップ】にする' };
    const contPTFR: StubAction = { type: 'STUB', id: 'INTERNAL_PTFR_CHOOSE_ZONE' };
    return needsInteraction(
      addLog(ctxPTFR, `デッキの上から${topCardsPTFR.length}枚を見て【トラップ】にするカードを選択（任意）`),
      {
        type: 'SEARCH', visibleCards: topCardsPTFR, maxPick: 1,
        thenAction: noopPTFR as EffectAction,
        continuation: contPTFR as EffectAction,
        restDest: 'deck_bottom',  // 未選択カードはデッキ下へ
      },
    );
  }
  // INTERNAL_PTFR_CHOOSE_ZONE: PLACE_TRAP_FROM_REVEALED用のゾーン選択
  if (stub.id === 'INTERNAL_PTFR_CHOOSE_ZONE') {
    const selectedPTFR = ctx.lastProcessedCards?.[0];
    if (!selectedPTFR) return done(addLog(ctx, 'トラップ設置スキップ（選択なし）'));
    const zoneOptsPTFR = [0, 1, 2].map(zi => ({
      id: `ptfr_zone_${zi}`, ...zoneAt('self', zi),
      label: `ゾーン${zi + 1}に【トラップ】設置${ctx.ownerState.field.signi_traps?.[zi] ? '（既存の【トラップ】をトラッシュ）' : ''}`,
      // 公開札由来なので手札専用 INTERNAL_SET_TRAP へは流さない。
      action: ({ type: 'STUB', id: 'INTERNAL_PICK_TO_TRAP', value: selectedPTFR, count: zi } as StubAction) as EffectAction,
      available: true,
    }));
    // 🔴**札の名前を書かない**（裏向き＝`INTERNAL_ASK_TRAP_ZONE` と同じ理由・golden `§5.1 V-285`）。
    //   ⚠この行は「【トラップ】」ではなく「トラップ」と書いていたので、**カギ括弧つきで grep した最初の掃除から漏れた**
    //   ＝挙動のテスト（ログを名前で検査する側）が拾った。**文言の grep だけで在庫を数えない。**
    return needsInteraction(
      addLog({ ...ctx, lastProcessedCards: [selectedPTFR] }, '【トラップ】として設置するゾーンを選択'),
      { type: 'CHOOSE', options: zoneOptsPTFR, count: 1 },
    );
  }
  // O-56: TRAP_OP / TRAP_OPERATION の文単位ペイロード。
  // parser がどの文に一致したかを渡すので、executor はカード全文を読み直さない。
  // live 18効果・再帰21ノードすべてへの搭載を機械確認後、旧全文フォールバックは撤去済み。
  // INTERNAL_TRAP_TRASH_PICKED: 選んだ【トラップ】をトラッシュに置く
  if (stub.id === 'INTERNAL_TRAP_TRASH_PICKED') {
    const pickedITT = ctx.lastProcessedCards ?? [];
    return exec({ type: 'STUB', id: 'TRAP_OP', trapOp: 'trash', count: pickedITT.length, value: JSON.stringify(pickedITT) } as StubAction as EffectAction, ctx);
  }
  // O-56: TRAP_OP / TRAP_OPERATION の文単位ペイロード（どの文に一致したかは parser が渡す）。
  if ((stub.id === 'TRAP_OP' || stub.id === 'TRAP_OPERATION') && stub.trapOp) {
    if (stub.trapOp === 'set') {
      // 🆕§5.3 `O-59`（2026-09-02）＝`trapFixedZone:'previous'`＝「**それがあったシグニゾーンに**手札から
      //   カード1枚を【トラップ】として設置する」（`WX16-028-E2`）。行き先ゾーンは直前に抜いた
      //   `trap_removed_zones` から復元する（`applyTrapToHand` が書く）。
      // ⚠**ゾーンを選ばせない**＝原文がゾーンを決めているので `INTERNAL_ASK_TRAP_ZONE` は通さず、
      //   `INTERNAL_PICK_TO_TRAP{count:zone}` へ直接渡す。
      // ⚠**記憶が無ければ何もしない**（fail-closed）＝自由ゾーンへ誤設置すると原文と別の効果になる。
      if (stub.trapFixedZone === 'previous') {
        const zonePrev = ctx.ownerState.trap_removed_zones?.[0];
        if (zonePrev === undefined) return done(addLog(ctx, 'トラップ設置：直前のゾーンが分からない'));
        const handPrev = ctx.ownerState.hand;
        if (handPrev.length === 0) return done(addLog(ctx, 'トラップ設置：手札なし'));
        return needsInteraction(addLog(ctx, `ゾーン${zonePrev + 1}に【トラップ】として設置するカードを手札から選択`), {
          type: 'SELECT_TARGET', candidates: handPrev, count: 1,
          optional: stub.upToCount === true, targetScope: 'self_hand',
          thenAction: ({ type: 'STUB', id: 'INTERNAL_PICK_TO_TRAP', count: zonePrev } as StubAction) as EffectAction,
        });
      }
      // 相手の場のシグニ由来は、既存funnelに出所除去の口が無い。
      // 自由ゾーンへ誤設置するより安全なno-opに倒し、O-59候補として分離する。
      if (stub.trapFixedZone || stub.trapSource === 'field_signi') {
        return done(addLog(ctx, `[トラップ設置保留: ${stub.trapFixedZone ?? stub.trapSource}]`));
      }
      const maxSet = Math.max(1, stub.count ?? 1);
      if (stub.trapSource === 'deck_top') {
        const remainder = stub.trapRemainder === 'trash'
          ? { location: 'trash' as const, position: 'bottom' as const }
          : stub.trapRemainder === 'hand'
            ? { location: 'hand' as const, position: 'any' as const }
            : stub.trapRemainder === 'deck_bottom'
              ? { location: 'deck' as const, position: 'bottom' as const }
              : { location: 'deck' as const, position: 'top' as const };
        return exec({
          type: 'LOOK_PICK_CHAIN', owner: 'self', revealCount: maxSet,
          stages: [{ pickCount: maxSet, ...(stub.upToCount ? { pickUpTo: true } : {}), then: 'trap', pickNoun: 'カード' }],
          remainder,
        } as EffectAction, ctx);
      }
      const candidates = stub.trapSource === 'hand'
        ? ctx.ownerState.hand
        : (ctx.lastProcessedCards ?? []).filter(cardNum =>
          ctx.ownerState.deck.includes(cardNum) || ctx.ownerState.hand.includes(cardNum) || ctx.ownerState.energy.includes(cardNum));
      if (candidates.length === 0) return done(addLog(ctx, 'トラップ設置：候補なし'));
      return needsInteraction(addLog(ctx, 'トラップにするカードを選択'), {
        type: 'SELECT_TARGET', candidates,
        count: Math.min(maxSet, candidates.length), optional: stub.upToCount === true,
        targetScope: stub.trapSource === 'hand' ? 'self_hand' : 'self_field',
        thenAction: ({ type: 'STUB', id: 'INTERNAL_ASK_TRAP_ZONE' } as StubAction) as EffectAction,
      });
    }
    if (stub.trapOp === 'trash') {
      const maxTrash = Math.max(1, stub.count ?? 1);
      const traps = [...(ctx.ownerState.field.signi_traps ?? [null, null, null])] as (string | null)[];
      // 🆕§5.3 `O-59`（2026-09-02）＝「**その**【トラップ】」＝トリガー元シグニと同じゾーンの1枚だけ。
      // 🔴無指定の経路は**先頭から N 枚**なので、別ゾーンのトラップを巻き込む（`WX21-025-E1`）。
      if (stub.trapZoneOfTriggerSource) {
        const trigTZ = ctx.triggeringCardNum;
        // ⚠トリガー元は**相手のシグニ**（`otherState` 側）。トラップは自分の場にある。
        const zoneTZ = trigTZ
          ? ctx.otherState.field.signi.findIndex(stack => stack?.at(-1) === trigTZ)
          : -1;
        const cardTZ = zoneTZ >= 0 ? traps[zoneTZ] : null;
        if (!cardTZ) return doneFailed(addLog(ctx, 'そのシグニゾーンに【トラップ】がない'));
        const nextTZ = traps.map((c, i) => (i === zoneTZ ? null : c)) as (string | null)[];
        return done(addLog({
          ...ctx,
          ownerState: { ...ctx.ownerState, trash: [...ctx.ownerState.trash, cardTZ],
            field: { ...ctx.ownerState.field, signi_traps: nextTZ } },
          lastProcessedCards: [cardTZ],
        }, `そのシグニゾーンの【トラップ】をトラッシュへ`));
      }
      // 🔴2026-12-24（`WX16-061-E1`）＝どの【トラップ】を置くかを選ぶ（旧＝左から自動）。
      const pickedTT = typeof stub.value === 'string' ? JSON.parse(stub.value) as string[] : undefined;
      const allTT = traps.filter((card): card is string => !!card);
      if (!pickedTT && allTT.length > maxTrash) {
        return needsInteraction(addLog(ctx, `トラッシュに置く【トラップ】を${maxTrash}つ選ぶ`), {
          type: 'SELECT_TARGET', candidates: allTT, count: maxTrash, optional: false, targetScope: 'self_trap',
          thenAction: { type: 'SEQUENCE', steps: [] } as EffectAction,
          continuation: { type: 'STUB', id: 'INTERNAL_TRAP_TRASH_PICKED' } as StubAction as EffectAction,
        });
      }
      const trashed = (pickedTT ?? allTT).slice(0, maxTrash);
      if (trashed.length === 0) return doneFailed(addLog(ctx, 'トラップなし'));
      const nextTraps = traps.map(card => card && trashed.includes(card) ? null : card) as (string | null)[];
      return done(addLog({
        ...ctx,
        ownerState: { ...ctx.ownerState, trash: [...ctx.ownerState.trash, ...trashed], field: { ...ctx.ownerState.field, signi_traps: nextTraps } },
        lastProcessedCards: trashed,
      }, `トラップ${trashed.length}枚をトラッシュへ`));
    }
    if (stub.trapOp === 'activate') {
      // 🆕**§5.0（2026-09-08・`WX19-025-E1`）＝「この方法で**チェックゾーンに置いた**カードの
      //   《トラップアイコン》を発動させる」。** 🔴既存の委譲先 `ACTIVATE_TRAP` は
      //   **シグニゾーンに伏せた【トラップ】**（`field.signi_traps`）しか見ないので、
      //   チェックゾーンの札に当てると必ず「トラップなし」＝**恒久 no-op** になる。
      //   🔑`activate_check_burst` の【ライフバースト】版と同じ形＝対象は `field.check`、
      //     能力の引き方は `trapIconEffectOf`（付与された《トラップアイコン》も同じ funnel から取る）。
      //   ⚠**効果元は発動するカード自身へ差し替える**（`trapOp:'activate'` の場のシグニ版と同じ規約）。
      if (stub.trapSource === 'check') {
        // 🔴2026-12-28＝チェックゾーンに置いた札だけ（旧＝1枚も置いていないと、**見ただけの札**の名前を共有ログに出していた）。
        const checkedAC = ctx.ownerState.field.check ?? ctx.lastProcessedCards?.find(n => (ctx.ownerState.field.check_rest ?? []).includes(n));
        if (!checkedAC) return done(addLog(ctx, 'トラップアイコン：チェックゾーンにカードなし'));
        const trapIconAC = trapIconEffectOf(checkedAC, ctx);
        const nameAC = cardOf(ctx.cardMap, checkedAC)?.CardName ?? checkedAC;
        if (!trapIconAC) return done(addLog(ctx, `${nameAC}: トラップアイコン能力なし`));
        if (trapIconSuppressed(ctx)) {
          return done(addLog({ ...ctx, trapActivated: true },
            `${nameAC}の《トラップアイコン》はこのターン発動しない（トリガー能力抑止）`));
        }
        return exec(trapIconAC.action, addLog({ ...withAbilitySource(ctx, { cardNum: checkedAC, effectId: trapIconAC.effectId, asSource: true }), trapActivated: true },
          `チェックゾーンの${nameAC}の《トラップアイコン》を発動`));
      }
      if (stub.trapSource !== 'field_signi') {
        return exec({ type: 'STUB', id: 'ACTIVATE_TRAP',
          ...(stub.trapTargetScope ? { trapTargetScope: stub.trapTargetScope } : {}), ...(stub.trapOptional ? { trapOptional: true } : {}) } as StubAction, ctx);
      }
      const fieldCandidatesAT = ctx.ownerState.field.signi
        .map(stack => stack?.at(-1)).filter((card): card is string => !!card)
        .filter(card => !stub.trapFilter || matchesFilter(cardOf(ctx.cardMap, card), stub.trapFilter));
      const selectedAT = ctx.lastProcessedCards?.find(card => fieldCandidatesAT.includes(card));
      if (!selectedAT) {
        if (fieldCandidatesAT.length === 0) return done(addLog(ctx, 'トラップアイコンを持つ対象シグニなし'));
        return needsInteraction(addLog(ctx, '《トラップアイコン》を発動するシグニを選択'), {
          type: 'SELECT_TARGET', candidates: fieldCandidatesAT, count: 1, optional: false, targetScope: 'self_field',
          thenAction: ({ ...stub } as StubAction) as EffectAction,
        });
      }
      const targetDataAT = cardOf(ctx.cardMap, selectedAT);
      // 🆕**§5.3 `O-240`**＝付与された《トラップアイコン》も同じ funnel から取る。
      const trapIconAT = trapIconEffectOf(selectedAT, ctx);
      // 🔴**チェックゾーンへ置けていない札はデッキに残る**＝公開領域に居るときだけ名前を出す（`V-286`）。
      if (!trapIconAT) return done(addLog(ctx, `${logCardLabel(ctx, selectedAT)}: トラップアイコン能力なし`));
      if (trapIconSuppressed(ctx)) {
        return done(addLog({ ...ctx, trapActivated: true },
          `${targetDataAT?.CardName ?? selectedAT}の《トラップアイコン》はこのターン発動しない（トリガー能力抑止）`));
      }
      return exec(trapIconAT.action, addLog({ ...withAbilitySource(ctx, { cardNum: selectedAT, effectId: trapIconAT.effectId, asSource: true }), trapActivated: true },
        `場の${targetDataAT?.CardName ?? selectedAT}のトラップアイコンを発動`));
    }
    if (stub.trapOp === 'rearrange') {
      // 🆕§5.3 `O-59`（2026-09-02）＝「あなたのすべての【トラップ】を好きなように配置し直す」（`WX17-062-E1`）。
      // 🔑**新しい対話は作らない**＝シグニの並べ替え（`REARRANGE_SIGNI`）と器だけが違うので `mode:'traps'` で共有する。
      const trapsRA = (ctx.ownerState.field.signi_traps ?? []).filter((c): c is string => !!c);
      if (trapsRA.length === 0) return done(addLog(ctx, '配置し直す【トラップ】がない'));
      if (trapsRA.length === 1) return done(addLog(ctx, '【トラップ】が1つだけなので配置は変わらない'));
      return needsInteraction(addLog(ctx, '【トラップ】を好きなように配置し直す'), {
        type: 'REARRANGE_SIGNI', owner: 'self', signiNums: trapsRA, optional: false, mode: 'traps',
      });
    }
    if (stub.trapOp === 'to_check') {
      const pendingLooked = stub.trapSource === 'looked' && stub.value == null && (ctx.lastProcessedCards?.length ?? 0) > 1;
      const pendingOptional = stub.upToCount === true && stub.value == null;
      if (pendingLooked || pendingOptional) {
        // 🆕🔴**§5.3 `O-152`（2026-09-04・実機で発覚）＝トリガー起点では `lastProcessedCards` が空。**
        //   `WXDi-P11-006-E1`「あなたがシグニを１枚捨てたとき、…**そのシグニを**トラッシュから
        //   チェックゾーンに置いてもよい」は **`ON_HAND_DISCARDED` の StackEntry** から実行されるので、
        //   `lastProcessedCards`（＝同じ効果の中で直前に処理した札）は**必ず空**＝
        //   「チェックゾーン：候補なし」で**恒久 no-op** だった（トリガー自体は正しく積まれて解決していた）。
        //   ⇒ **「そのカード」＝`triggeringCardNum`** を候補のフォールバックにする。
        //   ⚠**`lastProcessedCards` があるときはそちらを優先**（同一効果内の連続処理を壊さない）。
        const trapCheckSeed = (ctx.lastProcessedCards?.length ?? 0) > 0
          ? ctx.lastProcessedCards!
          : (ctx.triggeringCardNum ? [ctx.triggeringCardNum] : []);
        const seedZoned = stub.trapSource === 'trash'
          ? trapCheckSeed.filter(card => ctx.ownerState.trash.includes(card))
          : trapCheckSeed;
        // 🆕**§5.0（2026-09-08・`WX19-025-E1`）＝「その中から《トラップアイコン》を持つカード1枚を」**＝
        //   見た札のうち**限定に合うものだけ**を候補にする。🔴無いと3枚のどれでもチェックゾーンへ置けた
        //   （＝原文の限定が丸ごと落ちる過剰実行）。⚠合う札が1枚も無ければ**何も置かない**（fail-closed）。
        const candidates = stub.trapFilter
          ? seedZoned.filter(card => matchesFilter(cardOf(ctx.cardMap, card), stub.trapFilter))
          : seedZoned;
        if (candidates.length === 0) return done(addLog(ctx, 'チェックゾーンに置くカードを選択'));   // 🔴見た中に無いことを共有ログに書かない
        return needsInteraction(addLog(ctx, 'チェックゾーンに置くカードを選択'), {
          type: 'SELECT_TARGET', candidates, count: 1, optional: stub.upToCount === true,
          targetScope: stub.trapSource === 'trash' ? 'self_trash' : 'self_field',
          thenAction: ({ ...stub, value: pendingLooked ? JSON.stringify(candidates) : 'selected' } as StubAction) as EffectAction,
        });
      }
      const cardToCheck = ctx.lastProcessedCards?.[0]
        ?? (stub.trapSource === 'check' ? ctx.ownerState.field.check : null)
        ?? (stub.trapSource === 'deck_top' ? ctx.ownerState.deck[0] : null)
        // 🆕§5.3 `O-60` 第43バッチ＝デッキの**一番下**（`WXK02-035-E2`）。
        ?? (stub.trapSource === 'deck_bottom' ? (ctx.ownerState.deck.at(-1) ?? null) : null);
      if (!cardToCheck) return done(addLog(ctx, '[チェックゾーン：対象カードなし]'));
      // ⚠上の選択分岐は「見た札が2枚以上」のときしか通らない＝1枚しか見ていない経路でも
      //   `trapFilter` を必ず当てる（当たらなければ置かない＝fail-closed）。
      if (stub.trapFilter && !matchesFilter(cardOf(ctx.cardMap, cardToCheck), stub.trapFilter)) {
        return done(addLog(ctx, 'チェックゾーンに置くカードを選択'));
      }
      let remainderCards: string[] = [];
      if (stub.trapRemainder === 'hand' && typeof stub.value === 'string' && stub.value.startsWith('[')) {
        try { remainderCards = (JSON.parse(stub.value) as string[]).filter(card => card !== cardToCheck); } catch { remainderCards = []; }
      }
      const remove = new Set([cardToCheck, ...remainderCards]);
      // 🆕`trapCheckRest`＝**バースト確認を伴わずチェックゾーンに留める**（§5.3 `O-143`）。
      //   🔴既定の `field.check` はライフバースト確認中の1枚のスロット＝そこへ置くと確認モーダルが開き、
      //     `BattleScreen` のブロック条件に引っかかって盤面が固まる。原文が「置いてもよい
      //     （チェックゾーンにあるカードはターン終了時にトラッシュに置かれる）」の形は `check_rest` へ。
      const checkField = stub.trapCheckRest
        ? { ...ctx.ownerState.field, check_rest: [...(ctx.ownerState.field.check_rest ?? []), cardToCheck] }
        : { ...ctx.ownerState.field, check: cardToCheck };
      const newOwner = {
        ...ctx.ownerState,
        deck: ctx.ownerState.deck.filter(card => !remove.has(card)),
        hand: [...ctx.ownerState.hand.filter(card => card !== cardToCheck), ...remainderCards.filter(card => !ctx.ownerState.hand.includes(card))],
        trash: ctx.ownerState.trash.filter(card => card !== cardToCheck),
        field: checkField,
      };
      return done(addLog({ ...ctx, ownerState: newOwner, lastProcessedCards: [cardToCheck] },
        `${cardOf(ctx.cardMap, cardToCheck)?.CardName ?? cardToCheck}をチェックゾーンへ`));
    }
    if (stub.trapOp === 'from_check') {
      // `trapCheckRest` は、同じ効果の `to_check` が **check_rest の末尾へ積んだ札**を取る印。
      // 間の任意配置は `targetsLastProcessed` でその札だけを候補にするため、辞退時は check_rest を
      // 変更せず、末尾が同一個体のまま保たれる。通常の `field.check` が同時にあっても巻き込まない。
      const fromRest = !!stub.trapCheckRest;
      const checked = fromRest
        ? (idleCheckRest(ctx.ownerState).at(-1) ?? null)
        : (ctx.ownerState.field.check ?? idleCheckRest(ctx.ownerState).at(-1) ?? null);
      if (!checked) return done(addLog(ctx, 'チェックゾーン：カードなし'));
      const newField = !fromRest && ctx.ownerState.field.check === checked
        ? { ...ctx.ownerState.field, check: null }
        : { ...ctx.ownerState.field, check_rest: (ctx.ownerState.field.check_rest ?? []).filter(x => x !== checked) };
      return done(addLog({
        ...ctx,
        ownerState: { ...ctx.ownerState, trash: [...ctx.ownerState.trash, checked], field: newField },
        lastProcessedCards: [checked],
      }, `${cardOf(ctx.cardMap, checked)?.CardName ?? checked}をチェックゾーンからトラッシュへ`));
    }
    if (stub.trapOp === 'under_signi') {
      const spellNum = ctx.sourceCardNum;
      if (!spellNum) return done(addLog(ctx, 'シグニの下へ：効果元なし'));
      const topSigni = ctx.ownerState.field.signi.map(stack => stack?.at(-1)).filter((card): card is string => !!card);
      const namedHosts = stub.trapHostNames?.length
        ? topSigni.filter(card => stub.trapHostNames!.includes(cardOf(ctx.cardMap, card)?.CardName ?? ''))
        : topSigni;
      // 🔴2026-12-24＝名指しのシグニがいなければ置けない（旧＝いないと自分のどのシグニの下にも置けた）。
      if (namedHosts.length === 0) return done(addLog(ctx, 'シグニの下へ：置き先のシグニが場にいない'));
      const options = namedHosts.map(card => ({
        id: `under_${card}`, label: `${cardOf(ctx.cardMap, card)?.CardName ?? card}の下に置く`,
        action: ({ type: 'STUB', id: 'INTERNAL_PLACE_SELF_UNDER_SIGNI', value: card } as StubAction) as EffectAction,
        available: true,
      }));
      options.push({ id: 'skip', label: 'スキップ（トラッシュへ）', action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction, available: true });
      return needsInteraction(addLog(ctx, `${cardOf(ctx.cardMap, spellNum)?.CardName ?? spellNum}をシグニの下に置きますか？`), {
        type: 'CHOOSE', count: 1, options,
      });
    }
    if (stub.trapOp === 'activate_check_burst' || stub.trapOp === 'burst_as_check') {
      // 🔴**対象カードは CHOOSE を出す「前」に確定させる**（続き646 の実機で発見）＝
      //   `lastProcessedCards`（＝直前にトラッシュへ送ったカード）は CHOOSE を1往復すると ctx から消えるため、
      //   再開後に読むと undefined になり**無言で done する**（`WXK11-036-E2` がライフバーストを1度も発動しなかった）。
      //   ⇒ 確定した値を `trapBurstCard` で option の action へ載せて運ぶ。
      const burstCard = stub.trapBurstCard
        ?? (stub.trapOp === 'activate_check_burst'
          ? (ctx.ownerState.field.check ?? ctx.lastProcessedCards?.[0])
          : ctx.lastProcessedCards?.[0]);
      if (!burstCard) return done(addLog(ctx, 'ライフバースト：対象カードなし'));
      if (stub.upToCount && stub.value !== 'activate') {
        return needsInteraction(addLog(ctx, 'ライフバーストを発動しますか？'), {
          type: 'CHOOSE', count: 1, options: [
            { id: 'activate', label: '発動する', available: true, action: ({ ...stub, value: 'activate', trapBurstCard: burstCard } as StubAction) as EffectAction },
            { id: 'skip', label: '発動しない', available: true, action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction },
          ],
        });
      }
      const burstData = cardOf(ctx.cardMap, burstCard);
      const mappedBurst = ctx.effectsMap?.get(burstCard);   // 手書きの修正も効くよう、対戦の効果表を先に見る
      const burstEffects = mappedBurst?.length ? mappedBurst : burstData?.effects?.length ? burstData.effects : burstData ? parseCardEffects(burstData) : [];
      const burstEffect = burstEffects.find(effect => effect.effectType === 'LIFE_BURST');
      if (!burstEffect) return done(addLog(ctx, `${burstData?.CardName ?? burstCard}: ライフバーストなし`));
      return exec(burstEffect.action, addLog(withAbilitySource(ctx, { cardNum: burstCard, effectId: burstEffect.effectId, asSource: true }),
        `ライフバーストをチェックゾーンにあるかのように発動: ${burstData?.CardName ?? burstCard}`));
    }
    if (stub.trapOp === 'gain_trap_ability') {
      // 🆕§5.3 `O-59`（2026-09-02）＝「このカードは**それのトラップ能力を得て**、その能力を発動する」
      //   （`WX17-029-TRAP`＝「あなたのトラッシュからカード1枚を対象とし、《無》を支払ってもよい。そうした場合…」）。
      // 🔑**新しいコピー機構は要らなかった**＝`trapOp:'activate'` と同じく「対象の `TRAP_ICON` 効果を exec する」だけ。
      // 🔴**ただし `sourceCardNum` は差し替えない**＝原文は「**このカードが**得て発動する」なので、
      //   コピー元（トラッシュのカード）を効果元にすると能力中の「このシグニ」が**場に居ないカード**を指す。
      //   （`trapOp:'activate'` は「**場のシグニの**トラップアイコンを発動」なので差し替えるのが正しい＝向きが逆。）
      const poolGTA = stub.trapSource === 'trash' ? ctx.ownerState.trash
        : stub.trapSource === 'hand' ? ctx.ownerState.hand
        : (ctx.ownerState.field.signi_traps ?? []).filter((c): c is string => !!c);
      // 🆕**§5.3 `O-240`**＝候補判定も発動も `trapIconEffectOf` 1本に寄せる
      //   （片方だけ付与を見ると「候補に出るのに発動しない」無言のズレになる）。
      const hasTrapIcon = (cn: string): boolean => trapIconEffectOf(cn, ctx) !== null;
      // ⚠**トラップ能力を持つカードだけを候補にする**（持たないカードを選ばせると必ず空振りになる）。
      const candsGTA = poolGTA.filter(hasTrapIcon);
      if (candsGTA.length === 0) return done(addLog(ctx, 'トラップ能力を持つカードが対象領域にない'));
      // 🆕**§5.3 `O-220` 第6バッチ（2026-09-02）＝任意コストの前に宣言した対象を先に読む。**
      // 🔴`lastProcessedCards` は**支払いで上書きされる**ので、
      //   「あなたのトラッシュからカード１枚を**対象とし**、《無》を支払って**もよい**」（`WX17-029-TRAP`）は
      //   支払いのあとで**もう一度選ばされて**いた（対象宣言が支払いより後ろに落ちていた）。
      const storedGTA = stub.fixedCardNums ?? (stub.targetsStored ? ctx.storedTargetCards : undefined);
      const pickedGTA = (storedGTA ?? ctx.lastProcessedCards)?.find(cn => candsGTA.includes(cn));
      if (!pickedGTA) {
        return needsInteraction(addLog(ctx, 'トラップ能力を得るカードを選択'), {
          type: 'SELECT_TARGET', candidates: candsGTA, count: 1, optional: false,
          targetScope: stub.trapSource === 'hand' ? 'self_hand' : 'self_trash',
          thenAction: ({ ...stub } as StubAction) as EffectAction,
        });
      }
      const cdGTA = cardOf(ctx.cardMap, pickedGTA);
      const iconGTA = trapIconEffectOf(pickedGTA, ctx);
      if (!iconGTA) return done(addLog(ctx, `${cdGTA?.CardName ?? pickedGTA}: トラップアイコン能力なし`));
      if (trapIconSuppressed(ctx)) {
        return done(addLog({ ...ctx, trapActivated: true },
          `${cdGTA?.CardName ?? pickedGTA}の《トラップアイコン》はこのターン発動しない（トリガー能力抑止）`));
      }
      // 🆕2026-12-22（報告 4cd3d901）＝表示の発動元は能力の出所（得たカード）。「このカード」は効果元のまま＝`asSource` を立てない。
      return exec(iconGTA.action, addLog({ ...withAbilitySource(ctx, { cardNum: pickedGTA, effectId: iconGTA.effectId }), trapActivated: true },
        `${cdGTA?.CardName ?? pickedGTA}のトラップ能力を得て発動`));
    }
  }

  // O-56: live の TRAP_OP / TRAP_OPERATION 全21ノードは trapOp ペイロードへ移行済み。
  // カード全文を読む旧フォールバックは、別能力・LBによる誤分岐を再発させるため置かない。
  // INTERNAL_PLACE_SELF_UNDER_SIGNI: sourceCardNum（スペル）をstub.valueのシグニの下に配置しON_PLACED_UNDER_SIGNIを発火
  if (stub.id === 'INTERNAL_PLACE_SELF_UNDER_SIGNI') {
    const hostSigniNumIPSUS = String(stub.value ?? '');
    const spellNumIPSUS = ctx.sourceCardNum;
    if (!hostSigniNumIPSUS || !spellNumIPSUS) return done(addLog(ctx, 'パラメータ不足'));
    const newTrashIPSUS = ctx.ownerState.trash.filter(n => n !== spellNumIPSUS);
    // 🆕§5.3 `O-542`(b)＝置き先はチアゾーンのシグニでもよい。
    const newOwnerIPSUS = placeUnderFieldSigni({ ...ctx.ownerState, trash: newTrashIPSUS }, hostSigniNumIPSUS, [spellNumIPSUS]);
    if (!newOwnerIPSUS) return done(addLog(ctx, `ホスト${hostSigniNumIPSUS}が見つからない`));
    const placedCtxIPSUS = addLog(withAbilitySource({ ...ctx, ownerState: newOwnerIPSUS }, { cardNum: spellNumIPSUS, asSource: true,
      effectId: liveEffectsOf(ctx, spellNumIPSUS).find(e => e.effectType === 'AUTO' && e.timing?.includes('ON_PLACED_UNDER_SIGNI'))?.effectId }),
      `${ctx.cardMap.get(spellNumIPSUS)?.CardName ?? spellNumIPSUS}を${ctx.cardMap.get(hostSigniNumIPSUS)?.CardName ?? hostSigniNumIPSUS}の下に配置`);
    // ON_PLACED_UNDER_SIGNI効果を発火（プリパースJSON優先、なければテキストパーサーフォールバック）
    const spellDataIPSUS = ctx.cardMap.get(spellNumIPSUS);
    if (spellDataIPSUS) {
      const spellEffsIPSUS = (spellDataIPSUS.effects && spellDataIPSUS.effects.length > 0)
        ? spellDataIPSUS.effects
        : parseCardEffects(spellDataIPSUS);
      const placedEffIPSUS = spellEffsIPSUS.find(e => e.effectType === 'AUTO' && e.timing?.includes('ON_PLACED_UNDER_SIGNI'));
      if (placedEffIPSUS) return exec(placedEffIPSUS.action, placedCtxIPSUS);
    }
    return done(placedCtxIPSUS);
  }
  // ─── シード系 ────────────────────────────────────────────────────────────
  // PLACE_SEED_FROM_REVEALED: デッキ上4枚を見て1枚を【シード】として設置
  if (stub.id === 'PLACE_SEED_FROM_REVEALED') {
    const topCardsPSFR = ctx.ownerState.deck.slice(0, 4);
    if (topCardsPSFR.length === 0) return done(addLog(ctx, 'デッキなし'));
    return needsInteraction(addLog(ctx, '【シード】として設置するカードを選択（任意）'), {
      type: 'SEARCH',
      visibleCards: topCardsPSFR,
      maxPick: 1,
      thenAction: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction,
      continuation: ({ type: 'STUB', id: 'INTERNAL_SEED_FROM_DECK' } as StubAction) as EffectAction,
    });
  }
  // INTERNAL_SEED_FROM_DECK: SEARCHで選択したカードをデッキから取り出してゾーン選択
  if (stub.id === 'INTERNAL_SEED_FROM_DECK') {
    const pickedISD = ctx.lastProcessedCards?.[0];
    if (!pickedISD) return done(addLog(ctx, 'シード設置：未選択'));
    const newDeckISD = ctx.ownerState.deck.filter(c => c !== pickedISD);
    const newOwnerISD = { ...ctx.ownerState, deck: newDeckISD };
    // 設置カードは option の seedCards に埋め込む（lastProcessedCards はインタラクション跨ぎで保持されないため）。
    const zoneOptsISD = [0, 1, 2].map(zi => ({
      id: `seed_zone_${zi}`, ...zoneAt('self', zi),
      label: `ゾーン${zi + 1}に【シード】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_SEED', value: zi, seedCards: [pickedISD] } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.ownerState, zi),
    }));
    return needsInteraction(addLog({ ...ctx, ownerState: newOwnerISD }, 'シード設置ゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsISD, count: 1,
    });
  }
  // INTERNAL_SET_SEED: 指定ゾーンにシード設置。設置カードは stub.seedCards[0]（複数枚設置の順次配置）優先、なければ lastProcessedCards[0]。
  if (stub.id === 'INTERNAL_SET_SEED') {
    const zoneIdxISS = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const seedCardISS = stub.seedCards?.[0] ?? ctx.lastProcessedCards?.[0] ?? null;
    if (!seedCardISS) return done(addLog(ctx, 'シード設置：対象カードなし'));
    const currentSeedsISS = [...(ctx.ownerState.field.signi_seeds ?? [null, null, null])] as (string | null)[];
    const newTrashISS = [...ctx.ownerState.trash];
    if (currentSeedsISS[zoneIdxISS]) newTrashISS.push(currentSeedsISS[zoneIdxISS]!);
    currentSeedsISS[zoneIdxISS] = seedCardISS;
    // 手札／デッキにあれば取り除く（手札から設置・デッキから設置の両ケース）
    const newHandISS = ctx.ownerState.hand.filter(c => c !== seedCardISS);
    const newDeckISS = ctx.ownerState.deck.filter(c => c !== seedCardISS);
    const newOwnerISS = { ...ctx.ownerState, hand: newHandISS, deck: newDeckISS, trash: newTrashISS, field: { ...ctx.ownerState.field, signi_seeds: currentSeedsISS } };
    return done(addLog({ ...ctx, ownerState: newOwnerISS }, `シード設置: ゾーン${zoneIdxISS + 1}`));
  }
  // PLACE_SEEDS_FROM_REVEALED: デッキ上4枚を見て stub.value 枚まで【シード】設置（WXK04-010 アンコール・シード）。
  // SEARCH で最大N枚選び、continuation の INTERNAL_SEEDS_PLACE_LOOP が1枚ずつゾーン選択して順次設置する。
  if (stub.id === 'PLACE_SEEDS_FROM_REVEALED') {
    const maxNPSDR = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '1'));
    const topCardsPSDR = ctx.ownerState.deck.slice(0, 4);
    if (topCardsPSDR.length === 0) return done(addLog(ctx, 'デッキなし'));
    return needsInteraction(addLog(ctx, `【シード】として設置するカードを最大${maxNPSDR}枚選択（任意）`), {
      type: 'SEARCH',
      visibleCards: topCardsPSDR,
      maxPick: maxNPSDR,
      thenAction: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction,
      continuation: ({ type: 'STUB', id: 'INTERNAL_SEEDS_PLACE_LOOP' } as StubAction) as EffectAction,
    });
  }
  // INTERNAL_SEEDS_PLACE_LOOP: 選択した【シード】候補を1枚ずつ順次設置する。残りは CHOOSE の continuation に積んで
  // インタラクション跨ぎで保持する（execPlaceSigniOnField と同じ連鎖方式。lastProcessedCards に依存しない）。
  if (stub.id === 'INTERNAL_SEEDS_PLACE_LOOP') {
    const seedsISPL = stub.seedCards ?? ctx.lastProcessedCards ?? [];
    if (seedsISPL.length === 0) return done(addLog(ctx, 'シード設置：完了'));
    const [headISPL, ...restISPL] = seedsISPL;
    // head をデッキから取り出してからゾーン選択（設置確定は INTERNAL_SET_SEED）
    const newDeckISPL = ctx.ownerState.deck.filter(c => c !== headISPL);
    const newCtxISPL = { ...ctx, ownerState: { ...ctx.ownerState, deck: newDeckISPL } };
    const zoneOptsISPL = [0, 1, 2].map(zi => ({
      id: `seeds_zone_${zi}`, ...zoneAt('self', zi),
      label: `ゾーン${zi + 1}に【シード】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_SEED', value: zi, seedCards: [headISPL] } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.ownerState, zi),
    }));
    // 🆕🔴**§5.1 `V-286`＝【シード】は裏向きで置く**（原文の注記「（【シード】であるカードは…裏向きで置くことができ）」）＝
    //   **共有ログに札の名前を書かない**（`game_logs` は部屋で1本＝相手の画面に出る。先行例＝`V-285`【トラップ】）。
    //   🔑選ばせる情報は `SEARCH` の `visibleCards` が配る（`EffectInteractionModal` は応答者にしか描かない）。
    return needsInteraction(addLog(newCtxISPL, '【シード】として設置するゾーンを選択'), {
      type: 'CHOOSE',
      options: zoneOptsISPL,
      count: 1,
      continuation: ({ type: 'STUB', id: 'INTERNAL_SEEDS_PLACE_LOOP', seedCards: restISPL } as StubAction) as EffectAction,
    });
  }
  // SEED_BLOOM: シード1枚（または好きな枚数）を開花する
  // SEED_BLOOM_OPTIONAL: 任意でシード1枚を開花する
  if (stub.id === 'SEED_BLOOM' || stub.id === 'SEED_BLOOM_OPTIONAL') {
    const seedsSB = ctx.ownerState.field.signi_seeds ?? [null, null, null];
    const availableZonesSB = [0, 1, 2].filter(zi => seedsSB[zi] !== null);
    if (availableZonesSB.length === 0) return done(addLog(ctx, 'シード開花：シードなし'));
    // 🆕**枚数・対象は payload で決める**（§5.3 `O-60` 第9バッチ・2026-08-29）。
    // 🔴**旧実装は `(EffectText + BurstText).includes('好きな枚数')`** ＝**カード全文**に1度でも出れば
    //   `１枚を対象とし`の開花まで全開花に化ける形だった（A群でいちばん粗い「リテラル1本」）。
    //   しかも全開花は**過剰実行**でもあった＝レベル超過・リミット超過・シグニ以外のシードを
    //   **問答無用でトラッシュへ送る**ので、プレイヤーは「開花しない」を選べなかった。
    // ⚠**payload が無いときは1枚**（fail-closed＝旧既定の「全開花」の逆側）。

    // 「この【シード】を開花する」＝効果元自身がシード（`WXK04-060-E2`）。選ばせずに直接開花する。
    // ⚠**効果元がシードゾーンに居なければ何もしない**（旧実装はここで「どれでも選べる」に落ちていて、
    //   **別のシードを開花できてしまった**）。
    if (stub.seedTargetSelf) {
      const selfNumSB = ctx.sourceCardNum ? getCardNum(ctx.sourceCardNum) : '';
      // 🔴2026-12-27＝効果元そのものを先に探す（同名の【シード】が2枚あるときに左の1枚を開花していた）。
      const selfZoneSB = [0, 1, 2].find(zi => !!seedsSB[zi] && seedsSB[zi] === ctx.sourceCardNum)
        ?? [0, 1, 2].find(zi => !!seedsSB[zi] && getCardNum(seedsSB[zi]!) === selfNumSB);
      if (selfZoneSB === undefined) return done(addLog(ctx, '開花：この【シード】が見つからない'));
      return exec(({ ...stub, id: 'INTERNAL_BLOOM_SEED', value: selfZoneSB } as StubAction) as EffectAction, ctx);
    }

    // 「好きな枚数」＝**1枚ずつ選んで好きなところで止める**ループ（全開花の強制ではない）。
    // ⚠`continuation` ではなく**選択肢の action を SEQUENCE にして自分を呼び直す**＝
    //   `continuation` は選択肢によらず必ず走るので「やめる」で抜けられない。
    if (stub.seedCount === 'any') {
      const anyOptsSB = availableZonesSB.map(zi => {
        const seedName = ctx.cardMap.get(seedsSB[zi]!)?.CardName ?? seedsSB[zi]!;
        return {
          id: `bloom_any_${zi}`, ...zoneAt('self', zi),
          label: `ゾーン${zi + 1}（${seedName}）を開花`,
          action: ({ type: 'SEQUENCE', steps: [
            ({ type: 'STUB', id: 'INTERNAL_BLOOM_SEED', value: zi,
              ...(stub.bounceOccupant ? { bounceOccupant: true } : {}) } as StubAction) as EffectAction,
            ({ type: 'STUB', id: stub.id, seedCount: 'any',
              ...(stub.bounceOccupant ? { bounceOccupant: true } : {}) } as StubAction) as EffectAction,
          ] } as SequenceAction) as EffectAction,
          available: true,
        };
      });
      anyOptsSB.push({ id: 'bloom_any_stop', label: 'これで開花を終える', action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction, available: true });
      return needsInteraction(addLog(ctx, '開花するシードを選択（好きな枚数・終えるまで繰り返す）'), {
        type: 'CHOOSE', options: anyOptsSB, count: 1,
      });
    }
    const optional = stub.id === 'SEED_BLOOM_OPTIONAL';
    const zoneOptsSB = availableZonesSB.map(zi => {
      const seedName = ctx.cardMap.get(seedsSB[zi]!)?.CardName ?? seedsSB[zi]!;
      return {
        id: `bloom_zone_${zi}`, ...zoneAt('self', zi),
        label: `ゾーン${zi + 1}（${seedName}）を開花`,
        // ⚠「代わりにそのシグニを手札に戻してから開花する」の置換フラグを**選択の向こう側まで運ぶ**
        //   （落とすと選んだ瞬間に素の「シグニあり＝開花不可」へ戻る＝§6.4 O-3）。
        action: ({ type: 'STUB', id: 'INTERNAL_BLOOM_SEED', value: zi,
          ...(stub.bounceOccupant ? { bounceOccupant: true } : {}) } as StubAction) as EffectAction,
        available: true,
      };
    });
    if (optional) {
      zoneOptsSB.push({ id: 'bloom_skip', label: 'スキップ', action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction, available: true });
    }
    return needsInteraction(addLog(ctx, '開花するシードを選択'), {
      type: 'CHOOSE', options: zoneOptsSB, count: 1,
    });
  }
  // INTERNAL_BLOOM_SEED: 指定ゾーンのシードを開花する
  if (stub.id === 'INTERNAL_BLOOM_SEED') {
    const zoneIdxIBS = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const seedCardIBS = (ctx.ownerState.field.signi_seeds ?? [null, null, null])[zoneIdxIBS];
    if (!seedCardIBS) return done(addLog(ctx, `開花：ゾーン${zoneIdxIBS + 1}にシードなし`));
    const newSeedsIBS = [...(ctx.ownerState.field.signi_seeds ?? [null, null, null])] as (string | null)[];
    newSeedsIBS[zoneIdxIBS] = null;
    // 同ゾーンにシグニがある場合は開花しない
    // 🆕`bounceOccupant`＝「代わりにそのシグニを手札に戻してから開花する」（§6.4 O-3・`WDK07-Y07-E1`）。
    //   ⚠戻すのは**スタックの最上段だけ**ではなくそのゾーンのシグニ全体（下のカードも場を離れる）。
    let ctxIBS = ctx;
    const signiStackIBS = ctxIBS.ownerState.field.signi[zoneIdxIBS];
    if (signiStackIBS?.length && stub.bounceOccupant) {
      // 🔴2026-10-24＝**シグニ（一番上）だけを手札へ**＝`removeFromField` で離す（下のカードはトラッシュ・付いていた【アクセ】等も片づく＝`R-41`）。
      //   旧＝ゾーンを手で空にして下のカードまで手札へ入れ、【アクセ】【チャーム】はゾーンに残っていた。
      const topBO = signiStackIBS.at(-1)!;
      const leftBO = removeFromField(topBO, ctxIBS.ownerState);
      ctxIBS = addLog({ ...ctxIBS, ownerState: { ...leftBO, hand: [...leftBO.hand, topBO] } },
        `${cardOf(ctxIBS.cardMap, topBO)?.CardName ?? topBO}を手札に戻してから開花`);
    } else if (signiStackIBS?.length) {
      // 🔴2026-10-24＝**開花できないならシードはそのまま**。旧＝シードをゾーンから外したまま**どこにも置かずに**終わっていた
      //   ＝シードのカードが消えた（自己対戦の `VANISH`＝《満開の巫女　ユキ》の【起】で、シグニのいるゾーンのシードを選んだ）。
      return done(addLog(ctxIBS, `開花：ゾーン${zoneIdxIBS + 1}にシグニあり（開花不可）`));
    }
    if (!canPlaceInSigniZone(ctxIBS.ownerState, zoneIdxIBS, ctx.cardMap)) {
      return done(addLog(ctxIBS, `開花：ゾーン${zoneIdxIBS + 1}にはシグニを配置できない（開花不可）`));
    }
    const seedCardDataIBS = ctxIBS.cardMap.get(seedCardIBS);
    // シグニ以外はトラッシュへ
    if (!seedCardDataIBS || !isSigniCard(seedCardDataIBS)) {
      const newOwnerIBS = { ...ctxIBS.ownerState, trash: [...ctxIBS.ownerState.trash, seedCardIBS], field: { ...ctxIBS.ownerState.field, signi_seeds: newSeedsIBS } };
      return done(addLog({ ...ctxIBS, ownerState: newOwnerIBS }, `開花：シグニでないためトラッシュへ`));
    }
    // ルリグレベルチェック
    const lrigInstIBS = ctxIBS.ownerState.field.lrig.at(-1);
    const lrigCardIBS = lrigInstIBS ? ctxIBS.cardMap.get(lrigInstIBS) : null;
    const lrigLevelIBS = parseInt(lrigCardIBS?.Level ?? '0', 10);
    const signiLevelIBS = parseInt(seedCardDataIBS.Level ?? '0', 10);
    if (signiLevelIBS > lrigLevelIBS) {
      const newOwnerIBS = { ...ctxIBS.ownerState, trash: [...ctxIBS.ownerState.trash, seedCardIBS], field: { ...ctxIBS.ownerState.field, signi_seeds: newSeedsIBS } };
      return done(addLog({ ...ctxIBS, ownerState: newOwnerIBS }, `開花：${seedCardDataIBS.CardName}レベル${signiLevelIBS}超過でトラッシュへ`));
    }
    // リミットチェック（他ゾーンのシグニのリミット消費 + このシグニの消費 > ルリグのリミット）
    const lrigLimitIBS = lrigCardIBS?.Limit === '∞' ? Infinity : (parseInt(lrigCardIBS?.Limit ?? '0', 10) || 0);
    let usedLimitIBS = cardLimitCost(ctxIBS.ownerState, seedCardDataIBS);
    for (let zi = 0; zi < 3; zi++) {
      if (zi === zoneIdxIBS) continue;
      usedLimitIBS += zoneLimitCost(ctxIBS.ownerState, zi, ctxIBS.cardMap);
    }
    if (usedLimitIBS > lrigLimitIBS) {
      const newOwnerIBS = { ...ctxIBS.ownerState, trash: [...ctxIBS.ownerState.trash, seedCardIBS], field: { ...ctxIBS.ownerState.field, signi_seeds: newSeedsIBS } };
      return done(addLog({ ...ctxIBS, ownerState: newOwnerIBS }, `開花：${seedCardDataIBS.CardName}リミット超過でトラッシュへ`));
    }
    // 場に出す。lastProcessedCards にセットし BattleScreen が ON_PLAY 効果を積む
    const newSigniIBS = [...ctxIBS.ownerState.field.signi] as (string[] | null)[];
    newSigniIBS[zoneIdxIBS] = [seedCardIBS];
    const newOwnerIBS = { ...ctxIBS.ownerState, field: { ...ctxIBS.ownerState.field, signi: newSigniIBS, signi_seeds: newSeedsIBS } };
    const doneCtxIBS = addLog({ ...ctxIBS, ownerState: newOwnerIBS }, `開花：${seedCardDataIBS.CardName}がゾーン${zoneIdxIBS + 1}に出た`);
    return { ...(done(doneCtxIBS) as { done: true; ownerState: PlayerState; otherState: PlayerState; logs: string[] }), lastProcessedCards: [seedCardIBS] };
  }
  // SEED_HAND_AND_BLOOM_FROM_DECK_TOP: シード1枚を手札に加え、デッキ上をシード設置
  if (stub.id === 'SEED_HAND_AND_BLOOM_FROM_DECK_TOP') {
    const seedsSHAB = ctx.ownerState.field.signi_seeds ?? [null, null, null];
    const availSHAB = [0, 1, 2].filter(zi => seedsSHAB[zi] !== null);
    // 🆕2026-12-13（公式FAQ `WDK07-Y20` Q3）＝【シード】が無くても、デッキの一番上は【シード】として出す
    //   （旧＝シードが無いとここで降り、デッキの一番上を出さなかった）。
    if (availSHAB.length === 0) {
      return exec(({ type: 'STUB', id: 'INTERNAL_SEED_FROM_DECK_TOP_PLACE' } as StubAction) as EffectAction,
        addLog(ctx, '手札に加える【シード】がない'));
    }
    const optsSHAB = availSHAB.map(zi => {
      const seedName = ctx.cardMap.get(seedsSHAB[zi]!)?.CardName ?? seedsSHAB[zi]!;
      return {
        id: `shabfdt_${zi}`, ...zoneAt('self', zi),
        label: `ゾーン${zi + 1}（${seedName}）を手札に`,
        action: ({ type: 'STUB', id: 'INTERNAL_SEED_TO_HAND_THEN_DECK_TOP', value: zi } as StubAction) as EffectAction,
        available: true,
      };
    });
    return needsInteraction(addLog(ctx, '手札に加えるシードを選択'), {
      type: 'CHOOSE', options: optsSHAB, count: 1,
    });
  }
  // INTERNAL_SEED_TO_HAND_THEN_DECK_TOP: 指定ゾーンのシードを手札に加えてデッキ上をシード設置
  if (stub.id === 'INTERNAL_SEED_TO_HAND_THEN_DECK_TOP') {
    const zoneIdxISTH = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const seedsISTH = [...(ctx.ownerState.field.signi_seeds ?? [null, null, null])] as (string | null)[];
    const seedCardISTH = seedsISTH[zoneIdxISTH];
    if (!seedCardISTH) return done(addLog(ctx, 'シードなし'));
    seedsISTH[zoneIdxISTH] = null;
    const newHandISTH = [...ctx.ownerState.hand, seedCardISTH];
    let newOwnerISTH = { ...ctx.ownerState, hand: newHandISTH, field: { ...ctx.ownerState.field, signi_seeds: seedsISTH } };
    // 🔴【シード】（裏向き）→手札＝どちらも非公開＝名前を書かない（`V-286`）。
    if (newOwnerISTH.deck.length === 0) return done(addLog({ ...ctx, ownerState: newOwnerISTH }, '【シード】を手札へ・デッキなし'));
    const topCardISTH = newOwnerISTH.deck[0];
    const newDeckISTH = newOwnerISTH.deck.slice(1);
    newOwnerISTH = { ...newOwnerISTH, deck: newDeckISTH };
    const zoneOptsISTH = [0, 1, 2].map(zi => ({
      id: `isth_zone_${zi}`, ...zoneAt('self', zi),
      label: `ゾーン${zi + 1}に【シード】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_SEED', value: zi, seedCards: [topCardISTH] } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.ownerState, zi),
    }));
    // 🔴札の名前を書かない（裏向き＝`INTERNAL_SEEDS_PLACE_LOOP` と同じ理由・`V-286`）。
    return needsInteraction(addLog({ ...ctx, ownerState: newOwnerISTH, lastProcessedCards: [topCardISTH] }, 'デッキの一番上を【シード】として設置するゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsISTH, count: 1,
    });
  }
  // SEED_FLOWER_OP: 別シード1枚を開花してデッキ上をシード設置（ヤマレンゲ系）
  if (stub.id === 'SEED_FLOWER_OP') {
    const seedsSFO = ctx.ownerState.field.signi_seeds ?? [null, null, null];
    let availSFO = [0, 1, 2].filter(zi => seedsSFO[zi] !== null);
    // 🆕**§5.3 `O-223`（2026-09-04）＝支払いより前に宣言した【シード】だけへ絞る。**
    // 🔴旧は支払いのあとで**もう一度選ばされて**いた（`O-96`/`O-220` で3度踏んだのと同じ形）。
    const fixedSFO = stub.fixedCardNums ?? (stub.targetsStored ? ctx.storedTargetCards : undefined);
    if (fixedSFO) availSFO = availSFO.filter(zi => fixedSFO.includes(seedsSFO[zi]!));
    // 2026-12-26（公式FAQ `WXK05-050`）＝【シード】を対象にできなくても、デッキの一番上を【シード】として出す。
    if (availSFO.length === 0 && stub.targetsStored) return exec({ type: 'STUB', id: 'INTERNAL_SEED_FROM_DECK_TOP_PLACE' } as StubAction as EffectAction, addLog(ctx, '開花する【シード】がない'));
    if (availSFO.length === 0) return done(addLog(ctx, 'シードなし'));
    // 🔴**3点契約の③後半＝選択UIを開かずに即実行する**（1つに確定しているのに問い直さない）。
    if (fixedSFO && availSFO.length === 1) {
      return exec(({ type: 'SEQUENCE', steps: [
        { type: 'STUB', id: 'INTERNAL_BLOOM_SEED', value: availSFO[0] } as StubAction,
        { type: 'STUB', id: 'INTERNAL_SEED_FROM_DECK_TOP_PLACE' } as StubAction,
      ] } as SequenceAction) as EffectAction, ctx);
    }
    const optsSFO = availSFO.map(zi => {
      const seedName = ctx.cardMap.get(seedsSFO[zi]!)?.CardName ?? seedsSFO[zi]!;
      return {
        id: `sfo_zone_${zi}`, ...zoneAt('self', zi),
        label: `ゾーン${zi + 1}（${seedName}）を開花`,
        // 開花してからデッキ上をシード設置
        action: ({ type: 'SEQUENCE', steps: [
          { type: 'STUB', id: 'INTERNAL_BLOOM_SEED', value: zi } as StubAction,
          { type: 'STUB', id: 'INTERNAL_SEED_FROM_DECK_TOP_PLACE' } as StubAction,
        ] } as SequenceAction) as EffectAction,
        available: true,
      };
    });
    return needsInteraction(addLog(ctx, '開花するシードを選択（ヤマレンゲ効果）'), {
      type: 'CHOOSE', options: optsSFO, count: 1,
    });
  }
  // INTERNAL_SEED_FROM_DECK_TOP_PLACE: デッキ上1枚をシードとして設置
  if (stub.id === 'INTERNAL_SEED_FROM_DECK_TOP_PLACE') {
    if (ctx.ownerState.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const topCardSFDTP = ctx.ownerState.deck[0];
    const newDeckSFDTP = ctx.ownerState.deck.slice(1);
    const newOwnerSFDTP = { ...ctx.ownerState, deck: newDeckSFDTP };
    const zoneOptsSFDTP = [0, 1, 2].map(zi => ({
      id: `sfdtp_zone_${zi}`, ...zoneAt('self', zi),
      label: `ゾーン${zi + 1}に【シード】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_SEED', value: zi, seedCards: [topCardSFDTP] } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.ownerState, zi),
    }));
    // 🔴札の名前を書かない（裏向き＝`INTERNAL_SEEDS_PLACE_LOOP` と同じ理由・`V-286`）。
    return needsInteraction(addLog({ ...ctx, ownerState: newOwnerSFDTP, lastProcessedCards: [topCardSFDTP] }, 'デッキの一番上を【シード】として設置するゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsSFDTP, count: 1,
    });
  }
  // BLOOM_CHOOSE: 開花したとき選択効果（個別効果テキスト依存）
  if (stub.id === 'BLOOM_CHOOSE') {
    return done(addLog(ctx, `[開花時選択効果: ${ctx.sourceCardNum}]`));
  }

  // ─── WXDi-P10-034（羅植姫 ユキ//メモリア）：デッキ上を裏向き設置→次の自メインフェイズ開始時に表向き分岐 ───
  // LOOK_PLACE_FACEDOWN_DELAYED (E1本体): デッキ上 count 枚を見て、1枚を裏向きでシグニゾーンに置き（ゾーンは選ぶ）、
  //   残りを好きな順番でデッキの一番下へ。裏向きカードは pending_facedown_flips に記録され、
  //   次の自メインフェイズ開始時に collectTurnTriggers が RESOLVE_FACEDOWN_FLIP を発火する。
  // 🔴2026-12-24（公式FAQ `WXDi-P10-034`）＝**シグニがいるシグニゾーンにも置ける**・スペルも置ける。旧は最初の空きゾーンへ自動で置き、
  //   空きが無ければ何も置けず、残りの順番も選べなかった。1ゾーンに持てる裏向きカードは1枚（`facedown_signi`）。
  if (stub.id === 'LOOK_PLACE_FACEDOWN_DELAYED') {
    const countLPF = typeof stub.count === 'number' ? stub.count : 4;
    const bonusLPF = typeof stub.value === 'number' ? stub.value : (parseInt(String(stub.value ?? '5000'), 10) || 5000);
    const visibleLPF = ctx.ownerState.deck.slice(0, countLPF);
    if (visibleLPF.length === 0) return done(addLog(ctx, 'デッキが空（裏向き設置スキップ）'));
    const lookedLPF = logLooked(ctx, `デッキの上から${visibleLPF.length}枚`, visibleLPF);
    if (facedownPlaceZones(ctx.ownerState).length === 0) {
      return exec({ type: 'STUB', id: 'INTERNAL_REORDER_REMAINDER', revealed: visibleLPF, owner: 'self', value: 'bottom' } as StubAction as EffectAction,
        { ...lookedLPF, ownerState: { ...ctx.ownerState, deck: ctx.ownerState.deck.slice(visibleLPF.length) } });
    }
    return needsInteraction(lookedLPF, {
      type: 'SEARCH',
      visibleCards: visibleLPF,
      maxPick: 1,
      thenAction: ({ type: 'STUB', id: 'PLACE_FACEDOWN_SIGNI', value: bonusLPF, revealed: visibleLPF } as StubAction) as EffectAction,
    });
  }
  // PLACE_FACEDOWN_SIGNI: SEARCH で選んだ1枚（lastProcessedCards[0]）を置くシグニゾーンを選ぶ（空いているゾーンを先に並べる）。
  if (stub.id === 'PLACE_FACEDOWN_SIGNI') {
    const pickedPFS = ctx.lastProcessedCards?.[0];
    if (!pickedPFS) return done(addLog(ctx, '裏向き設置：対象なし'));
    const zonesPFS = facedownPlaceZones(ctx.ownerState);
    const atPFS = (zi: number) => ({ type: 'STUB', id: 'PLACE_FACEDOWN_SIGNI_AT', value: zi, count: stub.value, fixedCardNums: [pickedPFS], revealed: stub.revealed } as unknown as EffectAction);
    if (zonesPFS.length <= 1) return zonesPFS.length ? exec(atPFS(zonesPFS[0]), ctx) : done(ctx);
    return needsInteraction(ctx, {
      type: 'CHOOSE', count: 1,
      options: zonesPFS.map(zi => ({
        id: `zone_${zi}`, ...zoneAt('self', zi), available: true, action: atPFS(zi),
        label: `シグニゾーン${zi + 1}に裏向きで置く${ctx.ownerState.field.signi[zi]?.length ? '（シグニがいる）' : ''}`,
      })),
    });
  }
  // PLACE_FACEDOWN_SIGNI_AT: 選んだゾーンへ裏向きで置き、見た残りを好きな順番でデッキの一番下へ。
  if (stub.id === 'PLACE_FACEDOWN_SIGNI_AT') {
    const cardPFA = stub.fixedCardNums?.[0];
    const zonePFA = Number(stub.value);
    if (!cardPFA || !ctx.ownerState.deck.includes(cardPFA)) return done(addLog(ctx, '裏向き設置：対象なし'));
    const restPFA = (stub.revealed ?? []).filter(n => n !== cardPFA && ctx.ownerState.deck.includes(n));
    const fdPFA = [...(ctx.ownerState.field.facedown_signi ?? [null, null, null])] as (string | null)[];
    fdPFA[zonePFA] = cardPFA;
    const sPFA: PlayerState = {
      ...ctx.ownerState,
      deck: ctx.ownerState.deck.filter(n => n !== cardPFA && !restPFA.includes(n)),
      field: { ...ctx.ownerState.field, facedown_signi: fdPFA },
      pending_facedown_flips: [...(ctx.ownerState.pending_facedown_flips ?? []),
        { cardNum: cardPFA, zoneIndex: zonePFA, powerBonus: Number(stub.count ?? 5000), sourceCardNum: ctx.sourceCardNum ?? cardPFA }],
    };
    // 🔴**裏向きに置く札の名前を書かない**（`V-286`）＝原文は「デッキの上から4枚**見る**。その中から1枚を**裏向きで**置く」。
    return exec({ type: 'STUB', id: 'INTERNAL_REORDER_REMAINDER', revealed: restPFA, owner: 'self', value: 'bottom' } as StubAction as EffectAction,
      addLog({ ...ctx, ownerState: sPFA }, `カード１枚を裏向きでシグニゾーン${zonePFA + 1}に置く`));
  }
  // RESOLVE_FACEDOWN_FLIP / FACEDOWN_FLIP_UP / FACEDOWN_FLIP_TO_HAND: 次の自メインフェイズ開始時、裏向きカードを表向きにするか選ぶ（合成トリガーから発火）。
  //   `value`＝どの予約か（カード番号）。無ければ先頭。
  if (stub.id === 'RESOLVE_FACEDOWN_FLIP' || stub.id === 'FACEDOWN_FLIP_UP' || stub.id === 'FACEDOWN_FLIP_TO_HAND') {
    const listFF = ctx.ownerState.pending_facedown_flips ?? [];
    const pfFF = stub.value === undefined ? listFF[0] : listFF.find(p => p.cardNum === stub.value);
    if (!pfFF) return done(ctx);
    const restFF = listFF.filter(p => p !== pfFF);
    const clearedFF: PlayerState = { ...ctx.ownerState, pending_facedown_flips: restFF.length ? restFF : undefined };
    const fdFF = [...(ctx.ownerState.field.facedown_signi ?? [null, null, null])] as (string | null)[];
    if (fdFF[pfFF.zoneIndex] !== pfFF.cardNum) return done(addLog({ ...ctx, ownerState: clearedFF }, '裏向きカード消失：表向き分岐スキップ'));
    const cardFF = cardOf(ctx.cardMap, pfFF.cardNum);
    const nameFF = cardFF?.CardName ?? pfFF.cardNum;
    const optFF = (id: string, label: string, stubId: string, extra: object = {}) => ({ id, label, available: true,
      action: { type: 'STUB', id: stubId, value: pfFF.cardNum, ...extra } as unknown as EffectAction });
    if (stub.id === 'RESOLVE_FACEDOWN_FLIP') {
      return needsInteraction(addLog(ctx, '裏向きのカードを表向きにするか選択'), {
        type: 'CHOOSE', count: 1,
        options: [
          optFF('flip', `${nameFF}を表向きにする（パワー＋${pfFF.powerBonus}）`, 'FACEDOWN_FLIP_UP'),
          optFF('hand', '表向きにせず手札に加える', 'FACEDOWN_FLIP_TO_HAND'),
        ],
      });
    }
    if (stub.id === 'FACEDOWN_FLIP_TO_HAND') {
      fdFF[pfFF.zoneIndex] = null;
      // 🔴**表向きにせず手札へ＝誰も見ていない札**（`O-537`／`V-286`）＝共有ログに名前を書かない。
      return done(addLog({ ...ctx, ownerState: settleFlippedSigni({ ...clearedFF, hand: [...clearedFF.hand, pfFF.cardNum], field: { ...clearedFF.field, facedown_signi: fdFF } }, []) },
        `${logCardLabel(ctx, pfFF.cardNum)}を手札に加える`));
    }
    // 表向きにする。公式FAQ＝スペルはシグニゾーンに単独で存在できない→トラッシュ／ゾーンにシグニがいれば**どちらか**をトラッシュに置く。
    //   🔴旧はゾーンのシグニを上書きしていた（下のカードごと消えた）。
    const topFF = ctx.ownerState.field.signi[pfFF.zoneIndex]?.at(-1);
    if (isSigniCard(cardFF) && topFF && !stub.fixedCardNums && canPlaceInSigniZone(ctx.ownerState, pfFF.zoneIndex, ctx.cardMap)) {
      return needsInteraction(addLog(ctx, `${nameFF}を表向きにする（シグニゾーン${pfFF.zoneIndex + 1}にシグニが2体＝どちらかをトラッシュに置く）`), {
        type: 'CHOOSE', count: 1,
        options: [
          optFF('trash_new', `${nameFF}（表向きにしたカード）をトラッシュに置く`, 'FACEDOWN_FLIP_UP', { fixedCardNums: [pfFF.cardNum] }),
          optFF('trash_old', `${cardOf(ctx.cardMap, topFF)?.CardName ?? topFF}をトラッシュに置く`, 'FACEDOWN_FLIP_UP', { fixedCardNums: [topFF] }),
        ],
      });
    }
    fdFF[pfFF.zoneIndex] = null;
    let sFF: PlayerState = { ...clearedFF, field: { ...clearedFF.field, facedown_signi: fdFF } };
    if (!isSigniCard(cardFF) || !canPlaceInSigniZone(ctx.ownerState, pfFF.zoneIndex, ctx.cardMap) || (topFF && stub.fixedCardNums?.includes(pfFF.cardNum))) {
      return done(addLog({ ...ctx, ownerState: settleFlippedSigni({ ...sFF, trash: [...sFF.trash, pfFF.cardNum] }, []) }, `${nameFF}を表向きにする→トラッシュへ`));
    }
    let cFF = ctx;
    if (topFF) {
      sFF = removeFromField(topFF, sFF);
      sFF = { ...sFF, trash: [...sFF.trash, topFF] };
      cFF = addLog(cFF, `${cardOf(ctx.cardMap, topFF)?.CardName ?? topFF}をトラッシュに置く`);
    }
    const signiFF = [...sFF.field.signi] as (string[] | null)[];
    signiFF[pfFF.zoneIndex] = [pfFF.cardNum];
    return done(addLog({ ...cFF, ownerState: settleFlippedSigni({ ...sFF, field: { ...sFF.field, signi: signiFF },
      field_power_mods: [...(sFF.field_power_mods ?? []), { cardNum: pfFF.cardNum, delta: pfFF.powerBonus, srcCardNum: pfFF.sourceCardNum }] }, [pfFF.cardNum]) },
      `${nameFF}を表向きにする（パワー＋${pfFF.powerBonus}）`));
  }

  // 裏向き系（field.facedown_signi へ移し、場のシグニとして扱わない）
  // REMOVE_SIGNI_ZONE: 対戦相手のシグニゾーンを1つ削除
  if (stub.id === 'REMOVE_SIGNI_ZONE') {
    // 対戦相手のゾーン選択（CHOOSEインタラクション）
    const oppZoneOptionsRSZ = [0, 1, 2].map(zi => ({
      id: `zone_${zi}`, ...zoneAt('opponent', zi),
      label: `相手ゾーン${zi + 1}を削除`,
      action: ({
        type: 'STUB', id: 'INTERNAL_REMOVE_SIGNI_ZONE', value: zi,
        ...(stub.zoneBlockNextTurn ? { zoneBlockNextTurn: true } : {}),
        ...(stub.zoneBlockUntilAttackPhaseEnd ? { zoneBlockUntilAttackPhaseEnd: true } : {}),
      } as StubAction) as EffectAction,
      available: true,
    }));
    return needsInteraction(addLog(ctx, '削除する対戦相手のシグニゾーンを選択'), {
      type: 'CHOOSE', options: oppZoneOptionsRSZ, count: 1,
    });
  }
  // INTERNAL_REMOVE_SIGNI_ZONE: 選択したゾーンを削除してシグニをトラッシュへ
  if (stub.id === 'INTERNAL_REMOVE_SIGNI_ZONE') {
    const zoneIdxIRSZ = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const oppStackIRSZ = ctx.otherState.field.signi[zoneIdxIRSZ] ?? [];
    // そのゾーンのシグニをすべてトラッシュへ
    // 🔴2026-12-26（公式FAQ `WXDi-P09-003`）＝シグニ以外のカード（裏向きのカード・【トラップ】【シード】等）もトラッシュへ、
    //   【ウィルス】【ゲート】などはゲームから取り除く。旧＝シグニだけを置き、ほかはゾーンに残っていた。
    const strippedIRSZ = stripSigniZoneNonSigniCards(ctx.otherState, zoneIdxIRSZ);
    let newOtherIRSZ: PlayerState = { ...strippedIRSZ.state, trash: [...strippedIRSZ.state.trash, ...strippedIRSZ.removed.filter(n => !oppStackIRSZ.includes(n))] };
    const zeroIRSZ = (a: number[] | undefined) => a?.map((v, i) => (i === zoneIdxIRSZ ? 0 : v));
    const dropIRSZ = (a: number[] | undefined) => a?.filter(z => z !== zoneIdxIRSZ);
    newOtherIRSZ = { ...newOtherIRSZ,
      field: { ...newOtherIRSZ.field, signi: ctx.otherState.field.signi, signi_virus: zeroIRSZ(newOtherIRSZ.field.signi_virus) },
      ...(newOtherIRSZ.signi_gate_zones ? { signi_gate_zones: dropIRSZ(newOtherIRSZ.signi_gate_zones) } : {}),
      ...(newOtherIRSZ.own_gate_zones ? { own_gate_zones: dropIRSZ(newOtherIRSZ.own_gate_zones) } : {}),
      ...(newOtherIRSZ.hastarliq_zones ? { hastarliq_zones: dropIRSZ(newOtherIRSZ.hastarliq_zones) } : {}),
    };
    // 一番上だけを動かす＝下のカードは `removeFromField` がトラッシュへ置く（旧＝1枚ずつ動かして下のカードが二重に置かれた）。
    for (const cn of oppStackIRSZ.slice(-1)) {
      const removed = removeFromField(cn, newOtherIRSZ);
      newOtherIRSZ = { ...removed, trash: [...removed.trash, cn] };
    }
    // ゾーンを無効化＝発動ターン中は新たに配置できない。長期版は、ブロックを受ける側から見た
    // 「次の自分ターン」予約にも同じゾーンを積み、次の対戦相手ターン終了まで維持する。
    newOtherIRSZ = {
      ...newOtherIRSZ,
      signi_zone_blocks: addSigniZoneBlock(newOtherIRSZ.signi_zone_blocks, { zone: zoneIdxIRSZ, erased: true }),
      ...(stub.zoneBlockNextTurn ? {
        signi_zone_blocks_next_turn: addSigniZoneBlock(newOtherIRSZ.signi_zone_blocks_next_turn,
          { zone: zoneIdxIRSZ, erased: true, ...(stub.zoneBlockUntilAttackPhaseEnd ? { untilAttackPhaseEnd: true } : {}) }),
      } : {}),
    };
    return done(addLog({ ...ctx, otherState: newOtherIRSZ },
      `相手ゾーン${zoneIdxIRSZ + 1}を削除（${oppStackIRSZ.length}体トラッシュ）`));
  }
  // DESIGNATE_SIGNI_ZONE: シグニゾーンを1つ指定する。
  // ⚠`owner` 省略時は従来どおり**相手のゾーン**（原文の大半が「対戦相手のシグニゾーン１つを指定する」）。
  //   `owner:'self'` は「シグニゾーン１つを指定する。…そこにあるシグニのパワーを＋N」型（§6.4 O-16）＝
  //   自分のゾーンを指定する。**保存先を間違えると読み手（target.owner 側の state）と食い違って空振りする。**
  if (stub.id === 'DESIGNATE_SIGNI_ZONE') {
    const ownerDSZ: Owner = stub.owner === 'self' ? 'self' : 'opponent';
    const stateDSZ = ownerDSZ === 'self' ? ctx.ownerState : ctx.otherState;
    // 「シグニゾーンを**２つまで**指定し」（`WX25-P3-014-E2`）＝複数選択。既定は1つ。
    const countDSZ = Math.max(1, Math.min(3, stub.count ?? 1));
    const zoneOptsDSZ = [0, 1, 2].map(zi => ({
      id: `zone_${zi}`, ...zoneAt(ownerDSZ === 'self' ? 'self' : 'opponent', zi),
      label: `ゾーン${zi + 1}を指定`,
      action: ({
        type: 'STUB', id: 'INTERNAL_DESIGNATE_ZONE', value: zi, owner: ownerDSZ,
        ...(stub.requireEmptyZone ? { requireEmptyZone: true } : {}),
      } as StubAction) as EffectAction,
      available: !stub.requireEmptyZone || !(stateDSZ.field.signi[zi]?.length),
    }));
    // ⚠**前回の指定を持ち越さない**＝同じカードを再使用したときに古いゾーンが混ざると、
    //   指定していないゾーンにまで効果が乗る（`designated_zones` は追記式なので必ずここで空にする）。
    const clearedDSZ = ownerDSZ === 'self'
      ? { ...ctx, ownerState: { ...ctx.ownerState, designated_zones: [], designated_zone: undefined } }
      : { ...ctx, otherState: { ...ctx.otherState, designated_zones: [], designated_zone: undefined } };
    // 全ゾーンが占有中なら選べる候補は0。available:false だけの CHOOSE を開くと確定不能になるため、
    // 指定なし（後段の BLOCK_OPP_ZONE_PLACEMENT も fail-closed）で即完了する。
    if (!zoneOptsDSZ.some(option => option.available)) {
      return done(addLog(clearedDSZ, '指定できる空きシグニゾーンがない'));
    }
    return needsInteraction(addLog(clearedDSZ, `指定する${ownerDSZ === 'self' ? '自分の' : '相手'}シグニゾーンを選択`), {
      type: 'CHOOSE', options: zoneOptsDSZ, count: countDSZ,
      ...(countDSZ > 1 ? { multiSelect: true, upTo: true } : {}),
    });
  }
  // INTERNAL_DESIGNATE_ZONE: 選択したゾーンを対象側の State へ**追記**する（複数指定に対応・§6.4 O-16）
  if (stub.id === 'INTERNAL_DESIGNATE_ZONE') {
    const zoneIdxIDZ = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const ownerIDZ: Owner = stub.owner === 'self' ? 'self' : 'opponent';
    const stIDZ = ownerIDZ === 'self' ? ctx.ownerState : ctx.otherState;
    // UI の available は表示制御にすぎないため、外部から占有ゾーンIDを返されても限定を迂回させない。
    if (stub.requireEmptyZone && stIDZ.field.signi[zoneIdxIDZ]?.length) {
      return done(addLog(ctx, `${ownerIDZ === 'self' ? '自分の' : '相手'}ゾーン${zoneIdxIDZ + 1}はシグニがいるため指定できない`));
    }
    const zonesIDZ = [...new Set([...(stIDZ.designated_zones ?? []), zoneIdxIDZ])];
    const nextIDZ = { ...stIDZ, designated_zones: zonesIDZ, designated_zone: undefined };
    const ctxIDZ = ownerIDZ === 'self' ? { ...ctx, ownerState: nextIDZ } : { ...ctx, otherState: nextIDZ };
    return done(addLog(ctxIDZ, `${ownerIDZ === 'self' ? '自分の' : '相手'}ゾーン${zoneIdxIDZ + 1}を指定`));
  }
  // BLOCK_OPP_ZONE_PLACEMENT: 対戦相手のシグニゾーンへの新規配置を禁止する。禁止するゾーンの供給源は
  // parser が `zoneBlockSource` で渡す3種類＝指定ゾーン（DESIGNATE_SIGNI_ZONE）／直前に空いたゾーン／
  // 【ウィルス】のあるゾーン（複数）。
  // 期間は parser が渡す（zoneBlockThisTurn/zoneBlockNextTurn）＝原文3枚とも「次のターンの間」を含み、
  // WXDi-P11-009-E3 だけが「このターンと次のターンの間」＋《無》×5 の支払い回避を持つ。
  // ⚠従来は disabled_signi_zones を書くだけで読み手がおらず完全 no-op だった（タスク12(lxi) 第10波で実働化）。
  // ⚠ゾーンの供給源は3種類（`zoneBlockSource`・タスク12(lxxvi)）＝指定ゾーン／直前に空いたゾーン／
  //   【ウィルス】のあるゾーン（複数）。供給源が0ゾーンなら何も禁止しない（空振り）。
  if (stub.id === 'BLOCK_OPP_ZONE_PLACEMENT') {
    const zonesBOZP: number[] =
      stub.zoneBlockSource === 'vacated'
        ? (ctx.otherState.signi_zone_vacated_just ?? [])
        // 【ウィルス】があるゾーン＝ここでは決めない（増減に合わせて変わる・`whileVirus`＝番号は -1）。
        : stub.zoneBlockSource === 'virus'
          ? [-1]
          // 🆕§5.3 `O-543`＝「中央のシグニゾーン」（`WX26-P1-052-E1`）＝中央は添字 1（`centerZoneOnly` と同じ規約）。
          : stub.zoneBlockSource === 'center'
          ? [1]
          // §6.4 O-16: 指定ゾーンの読みは `designatedZones` へ一本化（複数指定＋旧セーブの単一値を吸収）。
          // ⚠旧実装の `?? 0` は**未指定のときゾーン1を問答無用で禁止する**過剰実行だった。
          //   空配列なら直後の早期 return で「禁止するゾーンがない」に落ちる。
          : designatedZones(ctx.otherState);
    if (zonesBOZP.length === 0) return done(addLog(ctx, '配置を禁止するシグニゾーンがない'));
    // 期間指定が一切ない（旧データ互換）ときは従来どおり「次のターンの間」として扱う。
    const nextTurnBOZP = stub.zoneBlockNextTurn ?? !stub.zoneBlockThisTurn;
    let newOtherBOZP = ctx.otherState;
    for (const zBOZP of zonesBOZP) {
      const blockBOZP: SigniZoneBlock = stub.zoneBlockColorless !== undefined
        ? { zone: zBOZP, colorless: stub.zoneBlockColorless }
        : { zone: zBOZP, ...(zBOZP < 0 ? { whileVirus: true } : {}) };
      if (stub.zoneBlockThisTurn) {
        newOtherBOZP = { ...newOtherBOZP, signi_zone_blocks: addSigniZoneBlock(newOtherBOZP.signi_zone_blocks, blockBOZP) };
      }
      if (nextTurnBOZP) {
        newOtherBOZP = { ...newOtherBOZP, signi_zone_blocks_next_turn: addSigniZoneBlock(newOtherBOZP.signi_zone_blocks_next_turn, blockBOZP) };
      }
    }
    const spanBOZP = stub.zoneBlockThisTurn && nextTurnBOZP ? 'このターンと次のターン' : nextTurnBOZP ? '次のターン' : 'このターン';
    const costBOZP = stub.zoneBlockColorless ? `（《無》×${stub.zoneBlockColorless}を支払えば配置可）` : '';
    return done(addLog({ ...ctx, otherState: newOtherBOZP },
      `${spanBOZP}の間、${stub.zoneBlockSource === 'virus' ? '相手の【ウィルス】があるゾーン' : `相手ゾーン${zonesBOZP.map(z => z + 1).join('・')}`}へのシグニ配置を禁止${costBOZP}`));
  }
  // 🏁**§5.3 `O-60` 第61バッチ（2026-09-03）＝`ARTS_EXTRA_COST_CONDITION` を撤去した。**
  //   「使用する際に〈X〉を置いていた場合、代わりにKつ選ぶ」は `CHOOSE{additionalCostChoose}` が受け皿
  //   （支払いは前段の `STUB{OPTIONAL_COST, energyTrash}` が提示し、成否は `self_optional_effect_taken`）。
  // アーツ条件系（engine: アーツ使用条件未実装）
  // 表示: ARTS_IMMOVABLE: このアーツはあなたのルリグトラッシュから移動しない
  // 表示: ACCE_COST_REDUCTION: このシグニにアクセするためのエナゾーンにあるシグニの【起】能力の使用コストは減る
  if (stub.id === 'ARTS_IMMOVABLE' || stub.id === 'ACCE_COST_REDUCTION') {
    return done(addLog(ctx, 'アーツ・【アクセ】のコスト'));
  }
  // PLAY_SPELL_FREE_IGNORE_RESTRICTION: 〈場所〉のスペルをコストなし・限定条件無視で使用
  // 🆕**§5.3 `O-60` 第20バッチ（2026-09-03）＝候補の場所とコスト上限は payload（`playSpellFree`）で受け取る。**
  // 🔴旧実装は**候補ゾーンを持たず常に自分の手札**から選んでいた＝live 3効果のうち
  //   `WX14-014-E1`（対戦相手のトラッシュから）と `WXEX2-14-E3`（いずれかのプレイヤーの
  //   トラッシュから）は**原文と違う場所のカードを使っていた**。
  // 🔴コスト上限も `EffectText + BurstText` の `/コストの合計が(\d+)以下/` を**カード全文**から
  //   拾っており、さらに合計の計算が `parseInt('《青》×２')`＝NaN→0 だったので
  //   **上限フィルタが常に素通り**していた（＝`WXEX2-14` は5コストのスペルも使えた）。
  // ⚠**payload が無ければ使わせない**（fail-closed）＝旧既定へ倒すと過剰実行に戻る。
  if (stub.id === 'PLAY_SPELL_FREE_IGNORE_RESTRICTION') {
    const specPSFIR = stub.playSpellFree;
    if (!specPSFIR) return done(addLog(ctx, '[スペル無償使用: 場所が無いため何もしない]'));
    const cnPSFIR = stub.carriedCardNum ?? ctx.lastProcessedCards?.[0];
    if (!cnPSFIR) {
      // 印刷コストの合計（`Cost` は「《青》×２《無》×１」形式の文字列）。
      const costTotalOf = (c?: CardData): number =>
        (c?.Cost ?? '').match(/×([０-９\d]+)/g)
          ?.reduce((sum, mm) => sum + (parseInt(mm.replace(/[×０-９]/g,
            ch => (ch === '×' ? '' : String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))), 10) || 0), 0) ?? 0;
      const zonePSFIR = specPSFIR.source === 'self_hand' ? ctx.ownerState.hand
        : specPSFIR.source === 'opp_trash' ? ctx.otherState.trash
        : [...ctx.ownerState.trash, ...ctx.otherState.trash];
      const scopePSFIR: TargetScope = specPSFIR.source === 'self_hand' ? 'self_hand'
        : specPSFIR.source === 'opp_trash' ? 'opp_trash' : 'self_trash';
      const spellCandsPSFIR = zonePSFIR.filter(cn => {
        const c = cardOf(ctx.cardMap, cn);
        if (!c || c.Type !== 'スペル') return false;
        if (specPSFIR.maxCostTotal !== undefined && costTotalOf(c) > specPSFIR.maxCostTotal) return false;
        return canUseByEffect(ctx, cn);
      });
      if (spellCandsPSFIR.length === 0) return done(addLog(ctx, '対象スペルなし'));
      const contPSFIR: StubAction = { type: 'STUB', id: 'PLAY_SPELL_FREE_IGNORE_RESTRICTION', playSpellFree: specPSFIR, ...(stub.exileAfterUse ? { exileAfterUse: true } : {}) };
      return needsInteraction(addLog(ctx, 'スペルを選択（コストなし・限定条件無視）'), {
        type: 'SELECT_TARGET', candidates: spellCandsPSFIR, count: 1, optional: false,
        targetScope: scopePSFIR, thenAction: contPSFIR as EffectAction,
      });
    }
    // 選択済み：選んだスペルの効果を実行する。
    // ⚠**手札から使ったときだけ自分のトラッシュへ移す**＝トラッシュから使う形（`opp_trash`/`any_trash`）は
    //   カードが既に持ち主のトラッシュに在るので、移動させると**持ち主が入れ替わる**。
    const cardPSFIR = cardOf(ctx.cardMap, cnPSFIR);
    if (!cardPSFIR) return done(addLog(ctx, 'カードデータなし'));
    if (!canUseByEffect(ctx, cnPSFIR)) return cannotUseByEffect(ctx, cnPSFIR);
    const effectsPSFIR = liveEffectsOf(ctx, cnPSFIR);
    const mainEffPSFIR = effectsPSFIR.find(e =>
      e.effectType === 'ACTIVATED' || (e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY'))
    );
    if (!mainEffPSFIR) return done(addLog(ctx, `${cardPSFIR.CardName}効果なし`));
    // 🆕**§5.3 `O-260`＝「いま使わせたカード」を控える**（上の funnel と同じ理由）。
    //   `exileAfterUse` のときは**トラッシュへ置かずに `excluded` へ**（＝置換の実効）。
    if (!stub.ownCostIncreasePaid) {
      const askPSFIR = askEffectUsePayment(ctx, cnPSFIR, { setCost: 'なし' },
        () => ({ ...stub, carriedCardNum: cnPSFIR, ownCostIncreasePaid: true } as StubAction) as EffectAction,
        { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction);
      if (askPSFIR) return askPSFIR;
    }
    const exilePSFIR = !!stub.exileAfterUse;
    const ctxPSFIR = specPSFIR.source === 'self_hand'
      ? {
          ...ctx,
          ownerState: {
            ...ctx.ownerState,
            trash: exilePSFIR ? ctx.ownerState.trash : [...ctx.ownerState.trash, cnPSFIR],
            hand: ctx.ownerState.hand.filter(c => c !== cnPSFIR),
            last_effect_used_card: cnPSFIR,
            ...(exilePSFIR ? { excluded: [...(ctx.ownerState.excluded ?? []), cnPSFIR] } : {}),
          },
        }
      : exilePSFIR
        ? {
            ...ctx,
            ownerState: { ...ctx.ownerState, last_effect_used_card: cnPSFIR },
            otherState: {
              ...ctx.otherState,
              trash: ctx.otherState.trash.filter(c => c !== cnPSFIR),
              excluded: [...(ctx.otherState.excluded ?? []), cnPSFIR],
            },
          }
        : { ...ctx, ownerState: { ...ctx.ownerState, last_effect_used_card: cnPSFIR } };
    // 🆕2026-12-04＝効果で使ったスペルの記録（使用回数・「スペルを使用したとき」）。持ち主＝相手のトラッシュ／手札にあったか。
    const oppOwnedPSFIR = ctx.otherState.trash.includes(cnPSFIR) || ctx.otherState.hand.includes(cnPSFIR);
    // 🆕§5.3 `O-582`＝実戦の経路ではスペルをカットイン窓へ回す。
    const queuedPSFIR = queueEffectSpellUse(ctx, cnPSFIR, oppOwnedPSFIR, { exile: exilePSFIR });
    if (queuedPSFIR) return declareQueuedSpellModes(queuedPSFIR, exec);   // 🆕§5.3 `O-581`＝モードは使用宣言時に選ぶ
    return exec(mainEffPSFIR.action,
      addLog({ ...recordEffectSpellUse(withAbilitySource(ctxPSFIR, { cardNum: cnPSFIR, effectId: mainEffPSFIR.effectId, asSource: true }), cnPSFIR, oppOwnedPSFIR), lastProcessedCards: [] },
        `${cardPSFIR.CardName}をコストなし・限定条件無視で使用`));
  }
  // ── INTERNAL_GRANT_TRASH_SPELL_USE（§5.3 `O-185`・2026-09-04）──
  // 「このターン、あなたは**それら**を使用してもよい」＝**選んだカードを動かさずに、そのターンだけ使用可能にする**。
  // ⚠`value` は「どちらのトラッシュに在るか」（`'self'` / `'opponent'`）＝**使用時にどちらの領域から引くか**を決める。
  // ⚠許可は**効果オーナー側**の `trash_spells_usable_this_turn` に積む（使ってよいのは「あなた」だから）。
  if (stub.id === 'INTERNAL_GRANT_TRASH_SPELL_USE') {
    const picked = ctx.lastProcessedCards ?? [];
    if (picked.length === 0) return done(addLog(ctx, '[使用許可: 対象なし]'));
    const fromGTS: 'self' | 'opponent' = stub.value === 'opponent' ? 'opponent' : 'self';
    const curGTS = ctx.ownerState.trash_spells_usable_this_turn ?? [];
    const addGTS = picked
      .filter(cn => !curGTS.some(e => e.cardNum === cn && e.from === fromGTS))
      .map(cn => ({ cardNum: cn, from: fromGTS }));
    if (addGTS.length === 0) return done(ctx);
    const nextGTS: PlayerState = {
      ...ctx.ownerState,
      trash_spells_usable_this_turn: [...curGTS, ...addGTS],
    };
    return done(addLog({ ...ctx, ownerState: nextGTS },
      `${addGTS.map(e => cardOf(ctx.cardMap, e.cardNum)?.CardName ?? e.cardNum).join('・')}をこのターン使用できる（コストは支払う）`));
  }
  // ── USE_SPELL_FROM_TRASH_PAYING_COST（§6.4 O-35・続き530）──
  // 「あなたのトラッシュから〈修飾〉スペル1枚を対象とし、それを**使用**してもよい」（`WXDi-P13-008-E1`）。
  // 🔴既存 `USE_SPELL_FROM_TRASH` は**コストを支払わずに**使うので流用すると過剰実行になる。
  //   原文の「使用」は印刷コストを払う＝ここで払わせてから本体（=USE_SPELL_FROM_TRASH）へ委譲する。
  // 🔑段階は `value` で見分ける（`lastProcessedCards` の有無で見分けると、前段が何か処理していた場合に
  //   選択フェイズを飛ばして無関係なカードを使ってしまう）。
  // ⚠選択を跨ぐと `lastProcessedCards` は失われるので、確定したスペルは `carriedCardNum` で運ぶ。
  if (stub.id === 'USE_SPELL_FROM_TRASH_PAYING_COST') {
    if (stub.value !== 'picked') {
      const filtUS = stub.selectTarget?.filter;
      // 🆕`value2:'opp_trash'`＝**相手のトラッシュ**を候補にする（§5.3 `O-185`）。
      // 🆕`value2:'hand'`＝**あなたの手札**（§5.3 `O-259` 第3）。⚠**id は領域を表していない**
      //   （`'opp_trash'` を足した時点からそう）＝領域の正は常に `value2`。
      const fromHandUS = stub.value2 === 'hand';
      // 🆕`'opp_lrig_trash'`＝**相手のルリグトラッシュ**（§5.3 `O-259` 第5）＝アーツはここに落ちる。
      const zoneUS = stub.value2 === 'opp_trash' ? ctx.otherState.trash
        : stub.value2 === 'opp_lrig_trash' ? ctx.otherState.lrig_trash
          : stub.value2 === 'both_lrig_trash'
            ? [...new Set([...ctx.ownerState.lrig_trash, ...ctx.otherState.lrig_trash])]
          : fromHandUS ? ctx.ownerState.hand
            : ctx.ownerState.trash;
      // 🔴2026-10-20＝**使用中のこのカード自身は候補にしない**。アーツは使用時に先にルリグトラッシュへ置かれるので、
      //   旧＝《ホーリー・グランドスラム》（`WXK09-002`「いずれかのプレイヤーのルリグトラッシュからアーツ１枚を…使用する」）が
      //   **自分自身を選んで使い続けた**（自己対戦の CAP）。
      let candsUS = zoneUS.filter(cn => cn !== ctx.sourceCardNum && matchesFilter(cardOf(ctx.cardMap, cn), filtUS));
      // 🔴🆕**§5.3 `O-281`（2026-09-08）＝この経路は `Restriction`（限定条件）を一度も検査していなかった。**
      //   本体は `USE_SPELL_FROM_TRASH` / `CAST_FROM_OPP_TRASH` / `PLAY_SPELL_FROM_HAND` へ委譲するので、
      //   **live 12効果すべてが事実上「限定条件を無視して」使えた**（原文に当該句があるのは `WXK09-002-E1` の1件だけ
      //   ＝残り11件は過剰実行）。`PR-433-E1` は原文が明示的に「（限定条件、使用タイミングは無視しない）」と書いている。
      //   🔑判定は `meetsRestriction` の**1本だけ**を使う（アーツUI・スペルUI・グロウ・`execPlayFree`＝`O-264` と同じ関数。
      //     写経すると「UI では使えないのに効果からは使える」型の無言のズレになる）。
      //   ⚠**使用者は常に効果の持ち主**＝相手のトラッシュ／ルリグトラッシュ発でも原文は
      //     「**あなたの**手札／ルリグデッキにあるかのように使用する」なので `ownerState` のルリグ限定で見る。
      // 🆕§5.3 `O-586`＝「このターン…使用してもよい」（許可）は対象に取る時点で限定条件・使用タイミングを見ない（使う時点で見る）。
      if (!stub.ignoreRestrictions && !stub.grantUseThisTurn) {
        const lrigNumUS = ctx.ownerState.field.lrig.at(-1);
        const lrigClassUS = effectiveLrigClass(ctx.ownerState, cardOf(ctx.cardMap, lrigNumUS ?? '')?.CardClass);
        candsUS = candsUS.filter(cn => meetsRestriction(cardOf(ctx.cardMap, cn)?.Restriction ?? '', lrigClassUS));
      }
      // 🆕2026-12-04＝**アーツは使用タイミングを無視しない**（`PR-433`・`WXK11-016` の原文「（限定条件、使用タイミングは無視しない）」）。
      //   旧＝メインフェイズに《アタックフェイズ》だけのアーツも使えた。⚠いまのフェイズが分からないときは絞らない。
      const phaseJaUS = ctx.currentPhase === 'MAIN' ? 'メインフェイズ'
        : typeof ctx.currentPhase === 'string' && ctx.currentPhase.startsWith('ATTACK') ? 'アタックフェイズ' : undefined;
      if (phaseJaUS && !stub.grantUseThisTurn) candsUS = candsUS.filter(cn => {
        const c = cardOf(ctx.cardMap, cn);
        return c?.Type !== 'アーツ' || (c.Timing ?? '').includes(phaseJaUS);
      });
      if (!stub.grantUseThisTurn) candsUS = candsUS.filter(cn => canUseByEffect(ctx, cn));
      // ⚠**「コストの合計が２～４の」は `filter.costMin/costMax` が既に受け皿**（`matchesFilter`）＝
      //   ここで数え直さない。印刷コストだけを見る点も原文の注記（「カードの左上に書かれているコストのみを
      //   参照する」）と一致する＝軽減は**支払い時**に効くのであって候補の適格性は変えない。
      const zoneJaUS = fromHandUS ? '手札'
        : stub.value2 === 'opp_trash' ? '相手のトラッシュ'
          : stub.value2 === 'opp_lrig_trash' ? '相手のルリグトラッシュ'
            : stub.value2 === 'both_lrig_trash' ? 'いずれかのプレイヤーのルリグトラッシュ' : 'トラッシュ';
      // ⚠**候補の呼び名は filter から取る**＝アーツも通る経路になったので「スペル」固定は嘘になる。
      const kindJaUS = Array.isArray(filtUS?.cardType) ? filtUS.cardType.join('か') : (filtUS?.cardType ?? 'カード');
      if (candsUS.length === 0) return done(addLog(ctx, `${zoneJaUS}に使用できる${kindJaUS}がない`));
      return needsInteraction(addLog(ctx, `${zoneJaUS}から使用する${kindJaUS}を選ぶ`), {
        type: 'SELECT_TARGET', candidates: candsUS, count: 1,
        optional: stub.selectTarget?.upToCount ?? true,
        targetScope: stub.value2 === 'both_lrig_trash' ? 'both_trash'
          : stub.value2 === 'opp_trash' || stub.value2 === 'opp_lrig_trash' ? 'opp_trash'
          : fromHandUS ? 'self_hand' : 'self_trash',
        thenAction: ({ ...stub, value: 'picked' } as StubAction) as EffectAction,
      });
    }
    const cnUS = stub.carriedCardNum ?? ctx.lastProcessedCards?.[0];
    if (!cnUS) return done(addLog(ctx, '使用するスペルが選ばれていない'));
    const cardUS = cardOf(ctx.cardMap, cnUS);
    if (!cardUS) return done(addLog(ctx, '使用するカードの情報がない'));
    // 🆕**§5.3 `O-586`（2026-12-04）＝「このターン、それを（あなたのルリグデッキにあるかのように）使用してもよい」**（`PR-433-E1`）。
    //   🔴旧＝その場で1回使うだけ＝**後のフェイズ（メインで対象にしてアタックフェイズのアーツを使う）で使えなかった**。
    //   ⇒ カードは動かさず、使用者（効果の持ち主）に**このターンの許可**を積む。使う入口はアーツの一覧
    //   （`artsUseGate.listBorrowedArts`＝相手のルリグトラッシュの表示・カットイン窓・CPU）。
    if (stub.grantUseThisTurn && stub.value2 === 'opp_lrig_trash') {
      const curOA = ctx.ownerState.opp_lrig_arts_usable_this_turn ?? [];
      if (curOA.some(e => e.cardNum === cnUS)) return done(ctx);
      return done(addLog({
        ...ctx,
        ownerState: {
          ...ctx.ownerState,
          opp_lrig_arts_usable_this_turn: [...curOA, { cardNum: cnUS, ...(stub.useIgnoreCostColors ? { ignoreCostColors: true } : {}) }],
        },
      }, `${cardUS.CardName}をこのターン、ルリグデッキにあるかのように使用できる${stub.useIgnoreCostColors ? '（コストの色を無視して支払える）' : ''}`));
    }
    // 🆕「コストをN倍支払って使用する」＝印刷コスト全体をN組へ増やしてから、増減する
    //   （公式FAQ `WXK06-005`「カードに書かれているコストに、さらにコストを追加して使用する」→ そこからカード自身の軽減を引く）。
    const multiplierUS = Math.max(1, Math.floor(stub.useSpellCostMultiplier ?? 1));
    const baseUS = multiplierUS > 1
      ? { setCost: energyCostToString(parseGrowCost(cardUS.Cost ?? '').filter(x => x.color !== 'コイン').map(x => ({ color: x.color, count: x.count * multiplierUS }))) }
      : {};
    // 🆕**§5.3 `O-185`＝相手のトラッシュから使う場合は本体を `CAST_FROM_OPP_TRASH` にする。**
    //   ⚠あちらは「コストなし」型だが、**支払いはこの手前で済ませている**ので二重請求にはならない。
    //   ⚠**相手のトラッシュから取り除くのは `CAST_FROM_OPP_TRASH` の役目**（自分のトラッシュへ積み直さない）。
    // 🆕**「それの使用コストは《青×2》減る」**（§5.3 `O-259` 第3）＝展開した色配列から**同じ色を**引く。
    //   🔴**一致する色しか消えない**＝《青×2》の軽減で《無》は減らない（原文どおり／`WX14-002-E2` は
    //     《青×1》《黒×1》なので青1つと黒1つだけが消える）。⚠足りなければ在る分だけ消す（負にしない）。
    // 🆕**「コストの色を無視して支払える」**（§5.3 `O-259` 第5）＝色スロットをすべて《無》へ読み替える。
    //   🔑`selectOptionalCostEnergy` の `costSlotIsAny('無')` が「どのエナでも1枚」を既に持っている。
    //   🔴**枚数は減らさない**（色だけを無視する＝原文どおり）。⚠軽減（`useSpellCostReduction`）の**後**に
    //     置く＝先に無色化すると「同じ色を引く」軽減が一致しなくなる。
    // 両者集合だけは value2 では側が決まらないため、選ばれた実カードの現在位置で委譲先を決める。
    // 既存の相手専用2領域は従来どおり常に相手側。万一両側に同じ instance id があれば自分側を優先する。
    const fromOppUS = stub.value2 === 'opp_trash' || stub.value2 === 'opp_lrig_trash'
      || (stub.value2 === 'both_lrig_trash'
        && !ctx.ownerState.lrig_trash.includes(cnUS) && ctx.otherState.lrig_trash.includes(cnUS));
    // ⚠**`exileAfterUse` は本体へ引き継ぐ**（除外は「配置する瞬間」に効くので本体側で処理する）。
    const exileUS = stub.exileAfterUse ? { exileAfterUse: true } : {};
    const paidUS = stub.useSpellIgnoreCost ? {} : { ownCostIncreasePaid: true };
    const bodyUS: StubAction = fromOppUS
      ? { type: 'STUB', id: 'CAST_FROM_OPP_TRASH', carriedCardNum: cnUS, ...exileUS, ...paidUS }
      : stub.value2 === 'hand'
        // ⚠手札発は `PLAY_SPELL_FROM_HAND`（手札→トラッシュへ動かして主効果を実行する分岐）へ委譲する。
        //   支払いはこの手前で済ませているので「コストなしで使用」と記録されても二重請求にはならない。
        ? { type: 'STUB', id: 'PLAY_SPELL_FROM_HAND', carriedCardNum: cnUS, ...exileUS, ...paidUS }
        : { type: 'STUB', id: 'USE_SPELL_FROM_TRASH', carriedCardNum: cnUS, ...exileUS, ...paidUS };
    // 🆕`useSpellIgnoreCost`＝「コストを支払わずに使用してもよい」＝選択だけ同じ経路を通し支払いを飛ばす（増えたぶんは本体側で払う）。
    if (stub.useSpellIgnoreCost) return exec(bodyUS as EffectAction, ctx);
    // 🔴🔑**支払いは `resumeOptionalCost` の1箇所だけ**（2026-09-05・`V-159` の実機で発覚）＝
    //   ここに `INTERNAL_CMCLG_DEDUCT` を積むと**二重請求**になる。`costColors` を持つ CHOOSE 選択肢は
    //   汎用の任意コスト経路（`resumeOptionalCost`）が**プレイヤーが選んだエナを先に引いてから**
    //   `option.action` を実行するので、action 側でもう一度引くと**必要1枚の表示で2枚**取られる。
    //   ⚠**golden の autopilot は `resumeChoose`（＝引かない側）を通る**ので、この形は golden では
    //     一生見えない＝`WXDi-P13-008-E1` は2026-08 の実装以来ずっと二重請求だった。
    //   ⇒ 金額の検証は golden でも **`resumeOptionalCost` を明示的に呼ぶ**こと。
    // ⚠可否は枚数ではなく色で見る（`canPayOptionalCost`）。🆕2026-12-23＝増加コスト・【アンコール】【ベット】も含めて1つの窓で聞く。
    const askUS = askEffectUsePayment(ctx, cnUS, { ...baseUS, extraReductions: stub.useSpellCostReduction },
      enc => ({ ...bodyUS, ...(enc ? { effectUseEncore: true } : {}) } as StubAction) as EffectAction,
      { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction, !!stub.useIgnoreCostColors);
    return askUS ?? exec(bodyUS as EffectAction, ctx);
  }
  // CAST_FROM_OPP_TRASH AUTO: lastProcessedCards未設定時は相手トラッシュからスペル選択
  // ⚠**`carriedCardNum` があるときは選び直させない**（§5.3 `O-259` 第5）＝支払い CHOOSE を跨ぐと
  //   `lastProcessedCards` は消えるので、この条件だけだと**確定済みのカードを捨てて選択をやり直す**。
  // 🆕2026-12-05（レガシー Lv4/5 確認・`WXEX1-46-E3`）＝`value2:'opp_lrig_trash'`＝「対戦相手の**ルリグトラッシュ**から**アーツ**１枚を対象とし、
  //   それをコストを支払わずに使用する」。旧は候補が**相手のトラッシュのスペル**に決め打ち＝原文と別の効果になっていた
  //   （アーツはまず見つからず空振り）。本体（下の `PLAY_FREE` 系）はアーツの置き場（ルリグトラッシュ）まで既に扱える。
  if (stub.id === 'CAST_FROM_OPP_TRASH' && stub.value2 === 'opp_lrig_trash' && !stub.carriedCardNum && !(ctx.lastProcessedCards?.length)) {
    const artsInOppLrigTrash = ctx.otherState.lrig_trash.filter(cn => cardOf(ctx.cardMap, cn)?.Type === 'アーツ' && canUseByEffect(ctx, cn));
    if (artsInOppLrigTrash.length === 0) return done(addLog(ctx, '対戦相手のルリグトラッシュにアーツがない'));
    const contCFOL: StubAction = { type: 'STUB', id: 'CAST_FROM_OPP_TRASH', value2: 'opp_lrig_trash', ...(stub.exileAfterUse ? { exileAfterUse: true } : {}) };
    return needsInteraction(addLog(ctx, '対戦相手のルリグトラッシュからアーツを選択して使用'), {
      type: 'SELECT_TARGET', candidates: artsInOppLrigTrash, count: 1, optional: false,
      targetScope: 'opp_lrig_trash', thenAction: contCFOL as EffectAction,
    });
  }
  if (stub.id === 'CAST_FROM_OPP_TRASH' && !stub.carriedCardNum && !(ctx.lastProcessedCards?.length)) {
    const spellsInOppTrash = ctx.otherState.trash.filter(cn => ctx.cardMap.get(cn)?.Type === 'スペル' && canUseByEffect(ctx, cn));
    if (spellsInOppTrash.length === 0) return done(addLog(ctx, '相手トラッシュにスペルなし'));
    const contCFOT: StubAction = { type: 'STUB', id: 'CAST_FROM_OPP_TRASH' };
    return needsInteraction(addLog(ctx, '相手トラッシュからスペルを選択して使用'), {
      type: 'SELECT_TARGET', candidates: spellsInOppTrash, count: 1, optional: false,
      targetScope: 'opp_trash', thenAction: contCFOT as EffectAction,
    });
  }
  // 🆕**§5.3 `O-283`（2026-09-08）＝「ルリグの能力」をコストなしで使う。**
  //   原文＝`WX22-014-E3`「このルリグの**エクシード能力**１つをコストを支払わずに使用する」／
  //         `WX21-Re04-E1`「あなたのルリグの**エクシードの値が３以下の能力**１つをコストを支払わずに使用する
  //         （使用タイミングを無視する）」。
  // 🔴**`PLAY_FREE` では表せない**＝あちらは「カードを使う」経路で、対象は `lastProcessedCards[0]`
  //   （無ければ効果元自身）を `parseCardEffects` して**最初の ACTIVATED/【出】**を実行する。
  //   ルリグの能力は「カード」ではないので、旧 live（`STUB{PLAY_FREE}`）は
  //   **効果元カード自身の別の能力**を実行する別効果に化けていた（`WX22-014` なら E1 が走る）。
  // 🔑ここは**候補を列挙してプレイヤーに選ばせる**＝「能力１つを」＝複数あるなら選択が要る。
  // ⚠**コストは払わない**ので `cost` を落とした effect を実行する（`usageLimit` も見ない＝
  //   原文は「使用する」であって「起動する」ではない＝《ターン１回》の消費対象にしない）。
  // ⚠`maxExceed` は原文の「エクシードの値が３以下」＝**省略時は上限なし**（`WX22-014-E3`）。
  if (stub.id === 'USE_OWN_LRIG_ABILITY_FREE') {
    const lrigNumsUOLA = [
      ctx.ownerState.field.lrig.at(-1),
      ...(stub.lrigAbilityScope === 'all_lrigs'
        ? [ctx.ownerState.field.assist_lrig_l?.at(-1), ctx.ownerState.field.assist_lrig_r?.at(-1)]
        : []),
    ].filter((n): n is string => !!n);
    type CandUOLA = { lrigNum: string; effect: import('../types/effects').CardEffect };
    const candsUOLA: CandUOLA[] = [];
    // 🆕🔴**§5.3 `O-350`（2026-09-12）＝自己除外＋再入チェーン。**
    //   `WX22-014-E3` は**自分自身がエクシード能力**なので、除外しないと候補に自分が入り、
    //   さらに「候補が1つなら CHOOSE を挟まず即実行する」分岐と噛み合って**確定で無限再帰**した
    //   （`npm run fuzz -- --games 2000 --moves 80` で `Maximum call stack size exceeded` × 14）。
    //   ⚠**軽い fuzz（ゲート同梱）では出ない**＝キーが場に無い盤面で E3 が撃てる局面が要る。
    const chainUOLA = ctx.freeLrigAbilityChain ?? [];
    const seenUOLA = new Set<string>();
    const pushCandUOLA = (lrigNum: string, e: import('../types/effects').CardEffect): void => {
      if (e.effectType !== 'ACTIVATED') return;
      const exceed = e.cost?.exceed;
      // 🔴**エクシード能力に限る**＝`exceed` が無い【起】まで拾うと「コストなしで何でも撃てる」になる。
      if (exceed === undefined) return;
      if (stub.maxExceed !== undefined && exceed > stub.maxExceed) return;
      // 🔴**いま解決中の能力自身は候補にしない**（＝「他のエクシード能力１つ」）。
      if (e.effectId && e.effectId === ctx.sourceEffectId) return;
      if (e.effectId && chainUOLA.includes(e.effectId)) return;
      // 🆕2026-12-04＝《ターン１回》は無視しない（公式FAQ `WX21-Re04`＝このターンに使った能力はもう使えない）。
      if (e.usageLimit === 'once_per_turn' && e.effectId && usedCount(ctx.ownerState.actions_done, e) > 0) return;
      if (e.effectId && seenUOLA.has(e.effectId)) return;
      if (e.effectId) seenUOLA.add(e.effectId);
      candsUOLA.push({ lrigNum, effect: e });
    };
    for (const lrigNum of lrigNumsUOLA) {
      const base = getCardNum(lrigNum);
      const effs = ctx.effectsMap?.get(lrigNum) ?? ctx.effectsMap?.get(base)
        ?? ctx.cardMap.get(base)?.effects
        ?? (ctx.cardMap.get(base) ? parseCardEffects(ctx.cardMap.get(base)!) : []);
      for (const e of effs) pushCandUOLA(lrigNum, e);
    }
    // 🆕🔴**付与されたエクシード能力も「このルリグのエクシード能力」**（2026-09-12・§5.3 `O-350`）。
    //   `WX22-014`（共闘の鍵主　ウムル＝フィーラ）の相方は**キー `WX22-006`《差し伸べし者　タウィル》**で、
    //   あちらが `GRANT_LRIG_ABILITY` で**エクシード２の【起】を2本センタールリグへ付ける**＝
    //   E3 が無償で撃つ相手は印字能力ではなく**この付与分**（印字側は E3 自身しか無い）。
    //   ⇒ 自己除外だけを足すと **E3 が恒久 no-op** になる（LESSONS「恒久 no-op は下流のバグを隠す」）。
    //   🔑収集は人間／CPU と同じ funnel（`collectGrantedLrigEffects`＝付与ストア3源をまとめる）を使う。
    const centerLrigUOLA = ctx.ownerState.field.lrig.at(-1);
    if (centerLrigUOLA && ctx.effectsMap) {
      for (const e of collectGrantedLrigEffects(
        ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true, ctx.effectsMap, ctx.cardMap)) {
        if (isPlayerGrantedEffect(ctx.ownerState, e)) continue;   // プレイヤーが得た能力は「ルリグの能力」ではない
        pushCandUOLA(centerLrigUOLA, e);
      }
    }
    // 再入（CHOOSE で選ばれた1本）＝carriedCardNum/carriedEffectId で1件へ絞る。
    const pickedUOLA = stub.carriedEffectId
      ? candsUOLA.filter(c => c.effect.effectId === stub.carriedEffectId
          && (!stub.carriedCardNum || c.lrigNum === stub.carriedCardNum))
      // ⚠**コピーを取る**＝同じ配列を指したまま下で `length = 0` すると、絞り込み結果ごと消える
      //   （golden が「options:[] の CHOOSE」で捕まえた）。
      : [...candsUOLA];
    if (pickedUOLA.length === 0) return done(addLog(ctx, 'コストを支払わずに使用できるルリグの能力がない'));
    candsUOLA.length = 0;
    candsUOLA.push(...pickedUOLA);
    // 🆕2026-12-04＝**「コストを支払わずに」でも、他のカードが足した使用コストは払う**（公式FAQ `WX21-Re04`＝
    //   相手の《星占の巫女　リメンバ・ナイト》の「ルリグの【起】能力の使用コストは《無×1》増える」の《無》は必要）。
    //   増加の数え方は人間の【起】（`LrigGrantedModal`）と同じ式。払えなければ使えない。
    const extraUOLA = ctx.effectsMap
      ? collectIncreaseActCost(ctx.otherState, ctx.isOwnerTurn ?? true, ctx.effectsMap)
        + lrigActCostIncreaseOf(calcActiveCostMods(ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true, ctx.effectsMap, ctx.cardMap).forMy)
      : 0;
    if (extraUOLA > 0 && payableEnergy(ctx.ownerState, ctx.cardMap, ctx.currentPhase).length < extraUOLA) {
      return done(addLog(ctx, `追加の使用コスト《無×${extraUOLA}》を支払えないため使用できない`));
    }
    const freeOf = (c: CandUOLA): EffectAction => {
      const body = c.effect.action;
      return extraUOLA > 0
        ? { type: 'SEQUENCE', steps: [
          { type: 'TRASH', target: { type: 'ENERGY_CARD', owner: 'self', count: extraUOLA } } as EffectAction, body] } as EffectAction
        : body;
    };
    // 🔑**能力の持ち主を `sourceCardNum` に据えて実行する**＝そうしないと「このルリグ」等の自己参照が
    //   **この効果を撃ったカード**（`WX21-Re04` はアーツ）を指してしまう。
    // ⚠候補が1つでも `CHOOSE` を挟まず即実行する（原文は「使用する」＝強制。無意味な確認を出さない）。
    const runUOLA = (c: CandUOLA, base0: ExecCtx): ExecResult => {
      // 《ターン１回》の能力を使ったら記録する（通常の【起】と同じ `actions_done`）。
      const base = c.effect.usageLimit === 'once_per_turn' && c.effect.effectId
        ? { ...base0, ownerState: { ...base0.ownerState, actions_done: [...(base0.ownerState.actions_done ?? []), usageIdOf(c.effect)] } }
        : base0;
      return exec(freeOf(c), {
      ...addLog(base, `${cardOf(base.cardMap, c.lrigNum)?.CardName ?? c.lrigNum}の能力をコストなしで使用`),
      sourceCardNum: c.lrigNum, sourceEffectId: c.effect.effectId,
      // 🔴**§5.3 `O-350`**＝この解決チェーンで無償使用した能力を積む（相互再帰の停止）。
      //   ⚠`ctx.sourceEffectId` も入れる＝再入した先では自分がチェーンの一員になる。
      freeLrigAbilityChain: [
        ...chainUOLA,
        ...(ctx.sourceEffectId ? [ctx.sourceEffectId] : []),
        ...(c.effect.effectId ? [c.effect.effectId] : []),
      ],
      });
    };
    if (candsUOLA.length === 1) return runUOLA(candsUOLA[0], ctx);
    // 🔴**複数あるなら選ばせる**（「能力**１つ**を」）＝先頭を勝手に撃つと別の能力に化ける。
    //   ⚠`CHOOSE` の option の action は engine が**現在の ctx**で実行するので、
    //     持ち主の付け替えは `INTERNAL_USE_LRIG_ABILITY` へ畳んで再入する。
    return needsInteraction(addLog(ctx, 'コストを支払わずに使用する能力を選択'), {
      type: 'CHOOSE', count: 1,
      options: candsUOLA.map((c, i) => ({
        id: `lrig_ability_${i}`,
        label: `${cardOf(ctx.cardMap, c.lrigNum)?.CardName ?? c.lrigNum}：エクシード${c.effect.cost?.exceed}の能力`,
        action: ({ type: 'STUB', id: 'USE_OWN_LRIG_ABILITY_FREE',
          maxExceed: stub.maxExceed, lrigAbilityScope: stub.lrigAbilityScope,
          carriedCardNum: c.lrigNum, carriedEffectId: c.effect.effectId } as StubAction) as EffectAction,
        available: true,
      })),
    });
  }
  // フリープレイ系：lastProcessedCards[0] のカードをコストなしでプレイ
  // 表示: PLAY_FREE: この方法で処理したカードをコストを支払わずに使用する
  if (stub.id === 'PLAY_FREE' || stub.id === 'CAST_FROM_OPP_TRASH'
      || stub.id === 'PLAY_SPELL_FROM_HAND' || stub.id === 'PLAY_SPELL_FROM_HAND_FREE'
      || stub.id === 'USE_SPELL_FROM_TRASH' || stub.id === 'PLAY_EFFECT_TARGET_CLASS_CHANGE') {
    // ⚠`carriedCardNum` 優先＝支払い CHOOSE を跨ぐと `lastProcessedCards` が消えるため
    //   （`USE_SPELL_FROM_TRASH_PAYING_COST` が確定済みスペルを焼き込んで渡す。§6.4 O-35）。
    // 🔴2026-10-20＝**`PLAY_FREE` は効果元へ落とさない**（アクション型の `PLAY_FREE` も選んだ札を `lastProcessedCards` で渡してここへ来る）。
    //   live の2効果（`PR-474`「それがスペルの場合…使用してもよい」／`WX07-014`「打ち消したスペルを使用する」）は
    //   どちらも**直前に見た／打ち消したスペル**を指す。旧＝対象が無いと `sourceCardNum` に落ち、対話をまたぐと
    //   効果元が外側のカードに戻る＝**`PR-433`（相手のアーツを使う）が自分自身をもう一度実行し続けた**（自己対戦の CAP）。
    const cnPF = stub.carriedCardNum ?? ctx.lastProcessedCards?.[0] ?? (stub.id === 'PLAY_FREE' ? undefined : ctx.sourceCardNum);
    if (!cnPF) return done(addLog(ctx, '[フリープレイ: 対象カードなし]'));
    const cardPF = ctx.cardMap.get(cnPF);
    if (!cardPF) return done(addLog(ctx, '[フリープレイ: カードデータなし]'));
    // 🔴2026-12-23（公式FAQ `WX04-015`）＝使用条件・「使用できない」は効果で使うときも見る（旧＝素通り）。
    if (!stub.ownCostIncreasePaid && cnPF !== ctx.sourceCardNum && !canUseByEffect(ctx, cnPF)) return cannotUseByEffect(ctx, cnPF);
    const effectsPF = liveEffectsOf(ctx, cnPF);
    // スペル・アーツは主効果（ACTIVATED/AUTO）を実行
    const mainEffPF = effectsPF.find(e =>
      e.effectType === 'ACTIVATED' ||
      (e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY'))
    );
    const _containsStub = (a: any, sid: string): boolean => {
      if (!a) return false;
      if (a.type === 'STUB' && a.id === sid) return true;
      if (a.type === 'SEQUENCE') return a.steps?.some((s: any) => _containsStub(s, sid));
      return false;
    };
    if (mainEffPF && !_containsStub(mainEffPF.action, stub.id)) {
      // 🔴2026-12-20（CPU観戦の報告 870bec62・公式FAQ `WX20-059`）＝**「コストを支払わずに使用」しても、カード自身の
      //   「使用コストは…につき増える」ぶんは支払う**（《至宝の欠片》＝ライフクロス1枚につき《無》×1）。旧＝0で使えた。
      //   払わない／払えないなら使用しない（カードは動かさない）。live＝WX05-034・WD16-023・WX08-026。
      // 🆕2026-12-23＝相手が増やしたぶん・選ぶ数で増えるぶん・【アンコール】【ベット】も同じ窓で払う（`effectUseGate.ts`）。
      if (!stub.ownCostIncreasePaid) {
        const askPF = askEffectUsePayment(ctx, cnPF, { setCost: 'なし' },
          enc => ({ ...stub, carriedCardNum: cnPF, ownCostIncreasePaid: true, ...(enc ? { effectUseEncore: true } : {}) } as StubAction) as EffectAction,
          { type: 'STUB', id: 'INTERNAL_EFFECT_USE_SKIP', carriedCardNum: cnPF, ...(stub.value2 === 'life' ? { value2: 'life' } : {}) } as StubAction as EffectAction);
        if (askPF) return askPF;
      }
      // 🆕§5.3 `O-582`＝実戦の経路ではスペルをカットイン窓へ回す（相手が【スペルカットイン】できる）。
      {
        const oppOwnedQ = ['hand', 'trash', 'lrig_trash', 'life_cloth'].some(k =>
          (ctx.otherState[k as 'hand'] ?? []).includes(cnPF));
        const queuedPF = queueEffectSpellUse(ctx, cnPF, oppOwnedQ, { exile: !!stub.exileAfterUse });
        if (queuedPF) return declareQueuedSpellModes(queuedPF, exec);   // 🆕§5.3 `O-581`＝モードは使用宣言時に選ぶ
      }
      const newCtxPF = withAbilitySource(ctx, { cardNum: cnPF, effectId: mainEffPF.effectId, asSource: true });
      // カードをトラッシュ/使用済みへ移動してから効果実行
      let stateAfterPF = ctx.ownerState;
      let stateOtherAfterPF = ctx.otherState;
      if (stub.id === 'CAST_FROM_OPP_TRASH') {
        // 相手トラッシュから削除（手札にあるかのように使用するため自トラッシュには加えない）
        // 🆕**ルリグトラッシュからも外す**（§5.3 `O-259` 第5）＝アーツは相手の**ルリグトラッシュ**に
        //   在るので、`trash` だけを削っていた旧実装では**使ったのに相手の手元に残り続けた**。
        // 🔴2026-10-20＝**使い終えたカードは持ち主の置き場へ戻す**（スペル→トラッシュ・アーツ→ルリグトラッシュの一番上）。
        //   旧＝取り除くだけで戻しておらず、**相手に使われたカードがゲームから消えた**（自己対戦で発見・`PR-433` が `PR-474` を使った試合）。
        const wasInLrigTrashPF = stateOtherAfterPF.lrig_trash.includes(cnPF);
        const toLrigTrashPF = cardPF.Type === 'アーツ' || (cardPF.Type !== 'スペル' && wasInLrigTrashPF);
        const trashRestPF = stateOtherAfterPF.trash.filter(c => c !== cnPF);
        const lrigTrashRestPF = stateOtherAfterPF.lrig_trash.filter(c => c !== cnPF);
        stateOtherAfterPF = {
          ...stateOtherAfterPF,
          trash: toLrigTrashPF ? trashRestPF : [...trashRestPF, cnPF],
          lrig_trash: toLrigTrashPF ? [...lrigTrashRestPF, cnPF] : lrigTrashRestPF,
        };
      } else if (cardPF.Type === 'アーツ' && ctx.ownerState.lrig_deck?.includes(cnPF)) {
        // 🆕**§5.3 `O-264`（2026-09-06）＝ルリグデッキのアーツを使ったら**ルリグトラッシュ**へ。
        //   旧実装は `execPlayFree` が `ADD_TO_HAND` へ落としていたので、**アーツが手札に入る**という
        //   ルール上ありえない状態になっていた（`WX04-011-E1`）。
        stateAfterPF = {
          ...stateAfterPF,
          lrig_deck: stateAfterPF.lrig_deck.filter(c => c !== cnPF),
          lrig_trash: [...stateAfterPF.lrig_trash, cnPF],
        };
      } else if (cardPF.Type === 'スペル') {
        // カードの現在位置で移動先を判定（自手札→自トラッシュ / 相手手札から借用→持ち主＝相手のトラッシュ）
        if (stateOtherAfterPF.hand.includes(cnPF)) {
          stateOtherAfterPF = { ...stateOtherAfterPF, hand: stateOtherAfterPF.hand.filter(c => c !== cnPF), trash: [...stateOtherAfterPF.trash, cnPF] };
        } else if (stateOtherAfterPF.trash.includes(cnPF)) {
          // 🆕**§5.3 `O-264`＝相手のトラッシュから借りたスペルは、そのまま持ち主のトラッシュに残る。**
          //   🔴下の else へ落とすと**自分のトラッシュに複製が増える**（`WX05-011-E3`／`WX24-P4-040-E2`）。
          //   ⚠`CAST_FROM_OPP_TRASH` のように相手トラッシュから**取り除いてもいけない**
          //   （あちらは「手札にあるかのように」使ったあと持ち主へ返す別綴りで、ここは元からトラッシュ）。
        } else {
          // USE_SPELL_FROM_TRASH（トラッシュ発の使用）は既にトラッシュにあるため二重積みしない
          stateAfterPF = {
            ...stateAfterPF,
            trash: stateAfterPF.trash.includes(cnPF) ? stateAfterPF.trash : [...stateAfterPF.trash, cnPF],
            hand: stateAfterPF.hand.filter(c => c !== cnPF),
          };
        }
      }
      if (stub.effectUseEncore) {
        const backPF = (s: PlayerState): PlayerState => s.lrig_trash.includes(cnPF)
          ? { ...s, lrig_trash: s.lrig_trash.filter(c => c !== cnPF), lrig_deck: [...s.lrig_deck, cnPF] } : s;
        stateAfterPF = backPF(stateAfterPF); stateOtherAfterPF = backPF(stateOtherAfterPF);
      }
      // 🆕**§5.3 `O-260`＝「いま使わせたカード」を控える**＝`STUB{EXILE_FROM_CHECK_ZONE}` が読む。
      //   ⚠`lastProcessedCards` では駄目＝**スペル本体の効果が上書きする**（対象に取ったシグニ等）。
      stateAfterPF = { ...stateAfterPF, last_effect_used_card: cnPF };
      // 🆕🔴**§5.3 `O-376`（2026-09-15）＝「あなたが**対戦相手の**スペルを使用したとき」の発火元。**
      //   🔑通常のスペル使用 funnel（`BattleScreen` の `useSpell`）は**自分の手札のスペルしか通らない**ので、
      //   この経路（持ち主＝相手のスペルを使う）はそこに一度も現れない。⇒ ここでフラグを積み、
      //   `zone_moved_just` と同じ watcher 形で `ON_SPELL_USE` を収集・クリアする。
      //   ⚠**使用した側（＝ctx.ownerState）に積む**。⚠スペル以外（アーツ・シグニ）では積まない。
      //   🔴2026-12-04＝**`CAST_FROM_OPP_TRASH` 以外の id でも積む**（`recordEffectSpellUse`）＝《クロス・スクランブル》
      //   （`WX07-014`・打ち消した相手のスペル）・`WX04-003`（相手の手札のスペル）でも誘発しなかった。自分のスペルも数える。
      const oppOwnedPF = ctx.otherState.hand.includes(cnPF) || ctx.otherState.trash.includes(cnPF)
        || ctx.otherState.lrig_trash.includes(cnPF);
      // 🆕🔴**`exileAfterUse`＝「それがチェックゾーンから別の領域に移動される場合、代わりに除外」**
      //   （§5.3 `O-260`）。**置き場所を決めるこの地点で `excluded` へ入れ替える**＝別ステップに
      //   分けると、この形（候補選択→支払い CHOOSE→本体の対象選択の3重ネスト）で
      //   **外側 SEQUENCE の残りステップが落ちて一度も走らない**（2026-09-05・実機で実測）。
      if (stub.exileAfterUse) {
        if (stateOtherAfterPF.trash.includes(cnPF) || stateOtherAfterPF.lrig_trash.includes(cnPF)) {
          stateOtherAfterPF = {
            ...stateOtherAfterPF,
            trash: stateOtherAfterPF.trash.filter(c => c !== cnPF),
            lrig_trash: stateOtherAfterPF.lrig_trash.filter(c => c !== cnPF),
            excluded: [...(stateOtherAfterPF.excluded ?? []), cnPF],
          };
        } else {
          stateAfterPF = {
            ...stateAfterPF,
            trash: stateAfterPF.trash.filter(c => c !== cnPF),
            lrig_trash: stateAfterPF.lrig_trash.filter(c => c !== cnPF),
            excluded: [...(stateAfterPF.excluded ?? []), cnPF],
          };
        }
      }
      // 「次に使うアーツのコストは減る」は、効果で使っても使い終わる（公式FAQ `WX10-004`＝実際に減ったかは問わない）。
      if (cardPF.Type === 'アーツ') stateAfterPF = { ...stateAfterPF, next_arts_cost_reduction: remainingNextArtsReductions(stateAfterPF.next_arts_cost_reduction, cardPF.Color) };
      const execCtxPF = recordEffectSpellUse({ ...newCtxPF, ownerState: stateAfterPF, otherState: stateOtherAfterPF }, cnPF, oppOwnedPF);
      // 使ったアーツは処理が終わるまでチェックゾーンに置く（対話で止まった続きは `settleUsingCards` が片付ける）。
      const [heldOwnPF, heldOppPF] = cardPF.Type === 'アーツ'
        ? holdUsingCard(execCtxPF.ownerState, execCtxPF.otherState, cnPF, { by: ctx.sourceCardNum, exile: isExiledAfterUse(cnPF, ctx.cardMap) })
        : [execCtxPF.ownerState, execCtxPF.otherState];
      const resPF = exec(mainEffPF.action, addLog({ ...execCtxPF, ownerState: heldOwnPF, otherState: heldOppPF }, `${cardPF.CardName}を${stub.ownCostIncreasePaid ? '' : 'コストなしで'}使用`));
      if (!resPF.done) return resPF;
      const [ownDonePF, oppDonePF] = releaseUsingCard(resPF.ownerState, resPF.otherState, cnPF);
      return { ...resPF, ownerState: ownDonePF, otherState: oppDonePF };
    }
    // シグニは場に出す
    if (isSigniType(cardPF.Type)) {
      const addPF: AddToFieldAction = { type: 'ADD_TO_FIELD', owner: 'self' };
      return exec(addPF, { ...ctx, lastProcessedCards: [cnPF] });
    }
    return done(addLog(ctx, `[フリープレイ: ${cardPF.CardName} (効果実行不可)]`));
  }
  // REACTIVE_POWER_UP: あなたの効果で相手シグニのパワーが減ったとき、その分だけ自シグニのパワーを上げる
  if (stub.id === 'REACTIVE_POWER_UP') {
    const srcRPU = ctx.sourceCardNum;
    if (!srcRPU) return done(addLog(ctx, 'ソースなし'));
    // 相手シグニの temp_power_mods のマイナス分を合計（このターンに加えられた全マイナス）
    const oppMods = ctx.otherState.temp_power_mods ?? [];
    const totalMinus = oppMods.reduce((acc, m) => acc + (m.delta < 0 ? -m.delta : 0), 0);
    if (totalMinus <= 0) return done(addLog(ctx, 'リアクティブパワーアップ：相手パワーマイナスなし'));
    const selfMods = [...(ctx.ownerState.temp_power_mods ?? [])];
    selfMods.push({ cardNum: srcRPU, delta: totalMinus });
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, temp_power_mods: selfMods } },
      `リアクティブパワーアップ：+${totalMinus}（相手マイナス合計分）`));
  }
  // ⚠**`POWER_MOD_DISTRIBUTE` は撤去した**（§5.3 `O-140`・2026-08-29）＝
  //   ①総量を**カード全文 regex**（`合わせて＋N`）から読み ②配分は**均等割りの近似**（プレイヤーが選べない）
  //   ③自分の場のシグニ限定（原文 `WX17-021` は修飾語が無く両方選べる）――の3点で原文と食い違っていた。
  //   ⇒ `POWER_MODIFY{splitTotal}` ＋ `ALLOCATE_POWER` 対話に統合した（parser が payload を刻む）。
  // POWER_MOD_ON_FRONT_PLACE: 正面に配置された相手シグニに任意で-3000
  if (stub.id === 'POWER_MOD_ON_FRONT_PLACE') {
    const srcZonePMOP = ctx.sourceCardNum
      ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum)
      : -1;
    const frontCnPMOP = srcZonePMOP >= 0 ? ctx.otherState.field.signi[srcZonePMOP]?.at(-1) : undefined;
    if (!frontCnPMOP) return done(addLog(ctx, '正面シグニなし'));
    const applyPMOP: StubAction = { type: 'STUB', id: 'INTERNAL_PMOP_APPLY' };
    const skipPMOP: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, `${ctx.cardMap.get(frontCnPMOP)?.CardName ?? frontCnPMOP}のパワーを－3000してもよい`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'do',   label: '－3000する',  action: applyPMOP as EffectAction, available: true },
        { id: 'skip', label: 'しない',       action: skipPMOP as EffectAction,  available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_PMOP_APPLY') {
    const srcZoneIPMOP = ctx.sourceCardNum
      ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === ctx.sourceCardNum)
      : -1;
    const frontCnIPMOP = srcZoneIPMOP >= 0 ? ctx.otherState.field.signi[srcZoneIPMOP]?.at(-1) : undefined;
    if (!frontCnIPMOP) return done(addLog(ctx, '正面シグニなし'));
    const modsIPMOP = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: frontCnIPMOP, delta: -3000 }];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsIPMOP } },
      `${ctx.cardMap.get(frontCnIPMOP)?.CardName ?? frontCnIPMOP}のパワー-3000`));
  }
  // POWER_MOD_DOUBLE_DIFF: 対象のパワーを、表記されているパワーとの差の2倍だけマイナスする
  if (stub.id === 'POWER_MOD_DOUBLE_DIFF') {
    // 🔴2026-12-25（`WX24-P4-054-E1`）＝「それのパワーを**表記されているパワー**との差の２倍－する」＝対象自身の表記パワーとの差。
    //   旧＝効果元のシグニのパワーとの差を引き、対象の強化も見ていなかった。
    const targetNum = stub.fixedCardNums?.[0] ?? ctx.storedTargetCards?.[0];
    if (!targetNum || !fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === targetNum)) return done(addLog(ctx, 'パワーを下げる対象がいない'));
    const printedPMDD = parseInt(String(cardOf(ctx.cardMap, targetNum)?.Power ?? '0')) || 0;
    const nowPMDD = ctx.effectivePowers?.get(targetNum) ?? printedPMDD;
    if (nowPMDD <= printedPMDD) return done(addLog(ctx, '対象のパワーが表記されているパワーより高くない'));
    const delta = -(nowPMDD - printedPMDD) * 2;
    const mods = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: targetNum, delta }];
    const newOther = { ...ctx.otherState, temp_power_mods: mods };
    return done(addLog({ ...ctx, otherState: newOther }, `${ctx.cardMap.get(targetNum)?.CardName ?? targetNum}パワー${delta}`));
  }
  // レベル修正（engine: ベースレベル変更システム未実装）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧「レベル修正（engine: ベースレベル変更システム未実装）」は **stale**
  //   ＝実体は `effectEngine.ts` の `calcSigniLevels`（実効レベル計算）。ここはログのみ。
  // 表示: このシグニのレベルが、指定されたカードの枚数1つにつき増減する
  if (stub.id === 'LEVEL_MOD_PER_COUNT') {
    return done(addLog(ctx, 'effectEngineで処理'));
  }
  // SET_LEVEL_RANGE: 自シグニ1体を選んでレベル1～4に変更（ターン終了時まで）
  if (stub.id === 'SET_LEVEL_RANGE') {
    const targetSLR = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn),
    );
    if (targetSLR) {
      // Phase 2: レベル選択
      const optsSLR = [1,2,3,4].map(lv => ({
        id: `lv_${lv}`, label: `レベル${lv}にする`,
        action: ({ type: 'STUB', id: 'INTERNAL_SET_LEVEL_RANGE', value: `${targetSLR}:${lv}` } as StubAction) as EffectAction,
        available: true,
      }));
      return needsInteraction(addLog(ctx, 'レベルを選択（1～4）'), { type: 'CHOOSE', options: optsSLR, count: 1 });
    }
    // Phase 1: 対象シグニ選択
    const ownSigniSLR = fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn);
    if (ownSigniSLR.length === 0) return done(addLog(ctx, '対象シグニなし'));
    const noop: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    const cont: StubAction = { type: 'STUB', id: 'SET_LEVEL_RANGE' };
    return needsInteraction(addLog(ctx, 'レベルを変更するシグニを選択'), {
      type: 'SELECT_TARGET', candidates: ownSigniSLR, count: 1, optional: false,
      targetScope: 'self_field', thenAction: noop as EffectAction, continuation: cont as EffectAction,
    });
  }
  if (stub.id === 'INTERNAL_SET_LEVEL_RANGE') {
    const valISLR = typeof stub.value === 'string' ? stub.value : '';
    const [tgtISLR, lvStrISLR] = valISLR.split(':');
    const lvISLR = parseInt(lvStrISLR);
    if (!tgtISLR || isNaN(lvISLR)) return done(addLog(ctx, '引数不正'));
    const overridesISLR = { ...(ctx.ownerState.attack_phase_level_overrides ?? {}), [tgtISLR]: lvISLR };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, attack_phase_level_overrides: overridesISLR } },
      `${ctx.cardMap.get(tgtISLR)?.CardName ?? tgtISLR}の基本レベルを${lvISLR}に変更`));
  }
  // LOCK_OPP_TRASH_MOVE（タスク12(lxxiii)）: 「**次の**対戦相手のメインフェイズとアタックフェイズの間、
  // 対戦相手のトラッシュにあるカードは対戦相手の効果によって他の領域に移動しない」（`WX24-P4-007-E1` の③／
  // `WXDi-P14-005-E1` の c2＝全CSVでこの2枚だけ）。
  // 「次の」＝相手の次のターン用の予約として置き、ターン開始時に this_turn へ昇格する
  // （`signi_zone_blocks_next_turn` と同じ作法）。フェイズ限定は実行時に `isOwnTrashMoveLocked` が見る。
  if (stub.id === 'LOCK_OPP_TRASH_MOVE') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, lock_trash_move_next_turn: true } },
      '次の対戦相手のメイン／アタックフェイズの間、対戦相手は自分のトラッシュのカードを動かせない'));
  }
  // PREVENT_ZONE_MOVE_BY_OPP / PREVENT_NON_FIELD_MOVE_BY_OPP: **【常】の宣言型**（§6.4 O-3 続き493）。
  // ⚠🔴期間つきの札は `ZONE_MOVE_IMMUNITY`（typed action）へ移行済み＝ここで state を書かない。
  //   旧実装は `prevent_opp_trash_from` を立てるだけで**失効地点が1つも無く永続していた**
  //   （`WXK10-083-E1` の原文は「このターンと次のターンの間」なのにゲーム終了まで効いていた）。
  // 判定は `collectProtectedZones`（effectsMap から【常】宣言を読む）＋
  //   `activeOppMoveImmunityZones`（期間つき予約）の合成。
  if (stub.id === 'PREVENT_ZONE_MOVE_BY_OPP' || stub.id === 'PREVENT_NON_FIELD_MOVE_BY_OPP') {
    return done(addLog(ctx, '相手効果による移動禁止'));
  }
  // PREVENT_SIGNI_DOWN_BY_OPP_ALL / PREVENT_SELF_DOWN_BY_OPP / PREVENT_SIGNI_DOWN_BY_OPP: 相手によるシグニダウン防止
  if (stub.id === 'PREVENT_SIGNI_DOWN_BY_OPP_ALL' || stub.id === 'PREVENT_SELF_DOWN_BY_OPP'
      || stub.id === 'PREVENT_BOUNCE_AND_DOWN_BY_OPP') {
    const newOwnerPSD: PlayerState = { ...ctx.ownerState, prevent_signi_down_by_opp: true };
    return done(addLog({ ...ctx, ownerState: newOwnerPSD }, '相手は自シグニをダウンできない'));
  }
  // OPP_SIGNI_ATTACK_POWER_RESTRICT: 相手シグニアタック時パワー制限
  // 🆕**§5.3 `O-60` 第17バッチ（2026-09-03）＝上限値は payload（`oppSigniAttackPowerCap`）で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に `/パワーが(\d+)以下のシグニは/` を当てていたが、
  //   原文は「シグニ**で**アタックできない」（助詞違い）なので live 2効果とも 1本も当たらず、
  //   既定値 12000 へ落ちていた＝原文 10000 より**広く禁止する過剰実行**だった。
  // ⚠**payload が無ければ ban を張らない**（fail-closed）＝旧既定のように任意の数字へ倒すと
  //   「全シグニアタック不可」に化ける。
  if (stub.id === 'OPP_SIGNI_ATTACK_POWER_RESTRICT') {
    const capOSAPR = stub.oppSigniAttackPowerCap;
    if (capOSAPR === undefined) return done(addLog(ctx, '相手シグニアタックパワー制限：上限値が無いため何もしない'));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, opp_signi_attack_power_cap: capOSAPR } },
      `相手シグニアタック時パワー上限: ${capOSAPR}`));
  }
  // SIGNI_FLIP_FACEDOWN: 自シグニ（または相手lastProcessed）を裏向きにする
  if (stub.id === 'SIGNI_FLIP_FACEDOWN') {
    if (stub.faceDownTarget) {
      const specSFD = stub.faceDownTarget;
      if (specSFD.delayUntilTurnEnd) {
        if (specSFD.owner !== 'self' || specSFD.count !== 'ALL' || specSFD.returnTiming !== 'NEXT_OPP_ATTACK_PHASE_START') {
          return done(addLog({ ...ctx, lastProcessedCards: [] }, '未対応の遅延裏向き対象'));
        }
        const requestSFD = {
          sourceCardNum: ctx.sourceCardNum ?? '',
          returnTiming: specSFD.returnTiming,
        } as const;
        if (!requestSFD.sourceCardNum) return done(addLog({ ...ctx, lastProcessedCards: [] }, '遅延裏向き：効果元なし'));
        const requestsSFD = [...(ctx.ownerState.turn_end_facedown_all ?? []), requestSFD];
        return done(addLog({
          ...ctx,
          ownerState: { ...ctx.ownerState, turn_end_facedown_all: requestsSFD },
          lastProcessedCards: [],
        }, 'ターン終了時：自分のすべてのシグニを裏向きにする予約'));
      }
      const targetStateSFD = specSFD.owner === 'self' ? ctx.ownerState : ctx.otherState;
      let candsSFD = targetStateSFD.field.signi
        .map(stack => stack?.at(-1))
        .filter((cn): cn is string => !!cn);
      if (specSFD.frontOfSelf) {
        const sourceZoneSFD = ctx.ownerState.field.signi.findIndex(stack => stack?.at(-1) === ctx.sourceCardNum);
        const frontSFD = sourceZoneSFD >= 0 ? ctx.otherState.field.signi[2 - sourceZoneSFD]?.at(-1) : undefined;
        candsSFD = frontSFD ? [frontSFD] : [];
      }
      const selectedSFD = (ctx.lastProcessedCards ?? []).filter(cn => candsSFD.includes(cn));
      const autoSFD = specSFD.frontOfSelf || specSFD.count === 'ALL';
      if (!autoSFD && selectedSFD.length === 0) {
        const maxSFD = typeof specSFD.count === 'number' ? specSFD.count : candsSFD.length;
        if (candsSFD.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, '裏向きにできる対象なし'));
        return selectOrInteract(
          candsSFD,
          maxSFD,
          specSFD.upToCount === true,
          specSFD.owner === 'self' ? 'self_field' : 'opp_field',
          stub as EffectAction,
          undefined,
          { ...ctx, lastProcessedCards: [] },
        );
      }
      const targetsSFD = (autoSFD ? candsSFD : selectedSFD).filter(n => !isImmovableByEffect(n, ctx));
      let nextStateSFD = targetStateSFD;
      const movedSFD: string[] = [];
      for (const targetSFD of targetsSFD) {
        const moved = moveFieldSigniFacedown(nextStateSFD, targetSFD);
        nextStateSFD = moved.state;
        if (moved.target) movedSFD.push(targetSFD);
      }
      const nextCtxSFD = specSFD.owner === 'self'
        ? { ...ctx, ownerState: nextStateSFD, lastProcessedCards: movedSFD }
        : { ...ctx, otherState: nextStateSFD, lastProcessedCards: movedSFD };
      return done(addLog(nextCtxSFD, movedSFD.length > 0
        ? `${movedSFD.length}体のシグニを裏向きに`
        : '裏向きにできる対象なし'));
    }
    const srcSFD = ctx.lastProcessedCards?.[0] ?? ctx.sourceCardNum;
    if (!srcSFD) return done(addLog(ctx, '裏向き: ソースなし'));
    if (isImmovableByEffect(srcSFD, ctx)) return done(addLog({ ...ctx, lastProcessedCards: [] }, `${cardOf(ctx.cardMap, srcSFD)?.CardName ?? srcSFD}は効果を受けない`));
    // 自フィールドにいれば ownerState、相手フィールドにいれば otherState を移動
    const inOwnerSFD = fieldSigniStacks(ctx.ownerState).some(s => s?.includes(srcSFD));
    if (inOwnerSFD) {
      const movedSFD = moveFieldSigniFacedown(ctx.ownerState, srcSFD);
      return done(addLog({ ...ctx, ownerState: movedSFD.state }, movedSFD.target
        ? `${cardOf(ctx.cardMap, srcSFD)?.CardName ?? srcSFD}を裏向きに`
        : '裏向きにできる対象なし'));
    }
    const movedOppSFD = moveFieldSigniFacedown(ctx.otherState, srcSFD);
    return done(addLog({ ...ctx, otherState: movedOppSFD.state }, movedOppSFD.target
      ? `${cardOf(ctx.cardMap, srcSFD)?.CardName ?? srcSFD}を裏向きに`
      : '裏向きにできる対象なし'));
  }
  // ═══ §6.4 O-9(b)＝**繰り返す**遅延ゲート（`WXDi-P07-010-E2`）═══
  // 「各アタックフェイズ開始時、裏向きのそれと同じ場所にシグニがない場合、
  //   対戦相手は《無》《無》を支払うか手札を２枚捨ててもよい。そうした場合、それを表向きにする。」
  // ⚠**予約は裏向きカードの持ち主（＝支払う側）に載せる**＝効果を使った側に置くと支払い主体が反転する。
  // ⚠一度きりの `pending_*` と違い**支払われるまで毎アタックフェイズ残す**（解決しても消さない）。
  if (stub.id === 'FACEDOWN_RELEASE_BY_OPP_PAYMENT') {
    const targetFRP = ctx.lastProcessedCards?.[0];
    const fdFRP = ctx.otherState.field.facedown_signi ?? [null, null, null];
    const zoneFRP = targetFRP ? fdFRP.findIndex(n => n === targetFRP) : -1;
    if (!targetFRP || zoneFRP < 0) return done(addLog(ctx, '裏向きの解除条件を予約できる対象がない'));
    const entryFRP = {
      cardNum: targetFRP, zoneIndex: zoneFRP, sourceCardNum: ctx.sourceCardNum ?? '',
      colorlessCost: typeof stub.value === 'number' ? stub.value : 2,
      handDiscard: typeof stub.handDiscard?.count === 'number' ? stub.handDiscard.count : 2,
    };
    return done(addLog({
      ...ctx,
      otherState: {
        ...ctx.otherState,
        facedown_release_by_payment: [...(ctx.otherState.facedown_release_by_payment ?? []), entryFRP],
      },
    }, '各アタックフェイズ開始時の表向き解除（対戦相手の支払い）を予約'));
  }
  // RESOLVE_FACEDOWN_RELEASE_PAYMENT: 上の予約を各アタックフェイズ開始時に問う合成トリガー。
  // ⚠`ctx.ownerState` は**裏向きカードの持ち主**（合成エントリの playerId をその側にしてある）＝
  //   ここで `opponentResponds` を付けると相手側に問うことになり支払い主体が二重反転する。
  if (stub.id === 'RESOLVE_FACEDOWN_RELEASE_PAYMENT') {
    const pendFRP = ctx.ownerState.facedown_release_by_payment ?? [];
    const fdRFP = ctx.ownerState.field.facedown_signi ?? [null, null, null];
    // 「同じ場所にシグニがない場合」＝ゾーンが空いているものだけが解除の候補。
    const liveFRP = pendFRP.find(t => fdRFP[t.zoneIndex] === t.cardNum
      && !(ctx.ownerState.field.signi[t.zoneIndex]?.length));
    if (!liveFRP) return done(addLog(ctx, '表向きにできる裏向きシグニがない（同じ場所にシグニがある）'));
    const canEnergyFRP = payableEnergy(ctx.ownerState, ctx.cardMap, ctx.currentPhase).length >= liveFRP.colorlessCost;
    const canHandFRP = ctx.ownerState.hand.length >= liveFRP.handDiscard;
    if (!canEnergyFRP && !canHandFRP) return done(addLog(ctx, '表向きにするコストを支払えない'));
    const flipFRP: StubAction = { type: 'STUB', id: 'INTERNAL_FACEDOWN_RELEASE_FLIP', value: liveFRP.cardNum };
    const nameFRP = cardOf(ctx.cardMap, liveFRP.cardNum)?.CardName ?? liveFRP.cardNum;
    return needsInteraction(addLog(ctx, `裏向きの${nameFRP}を表向きにしますか？`), {
      type: 'CHOOSE', count: 1,
      options: [
        {
          id: 'energy', label: `${'《無》'.repeat(liveFRP.colorlessCost)}を支払う`,
          action: flipFRP as EffectAction, available: canEnergyFRP,
          costColors: Array.from({ length: liveFRP.colorlessCost }, () => '無'),
        },
        {
          id: 'hand', label: `手札を${liveFRP.handDiscard}枚捨てる`,
          action: { type: 'SEQUENCE', steps: [
            { type: 'TRASH', asCost: true, target: { type: 'HAND_CARD', owner: 'self', count: liveFRP.handDiscard } },
            flipFRP,
          ] } as EffectAction,
          available: canHandFRP,
        },
        { id: 'skip', label: '支払わない', action: { type: 'SEQUENCE', steps: [] } as EffectAction, available: true },
      ],
    });
  }
  // INTERNAL_FACEDOWN_RELEASE_FLIP: 支払い後に裏向きカードを同じゾーンへ表向きで戻し、予約を解除する。
  if (stub.id === 'INTERNAL_FACEDOWN_RELEASE_FLIP') {
    const numIFR = typeof stub.value === 'string' ? stub.value : '';
    const flippedIFR = flipFacedownSigniFaceUp(ctx.ownerState, numIFR);
    if (!flippedIFR.flipped) return done(addLog(ctx, '表向きに戻せなかった（同じ場所にシグニがある）'));
    const remainIFR = (flippedIFR.state.facedown_release_by_payment ?? []).filter(t => t.cardNum !== numIFR);
    return done(addLog({
      ...ctx,
      ownerState: {
        ...flippedIFR.state,
        facedown_release_by_payment: remainIFR.length > 0 ? remainIFR : undefined,
      },
    }, `${cardOf(ctx.cardMap, numIFR)?.CardName ?? numIFR}を表向きにした`));
  }
  // RESOLVE_OPP_ATTACK_FACEDOWN_FLIPS: 次の対戦相手アタックフェイズ開始時の合成トリガー。
  if (stub.id === 'RESOLVE_OPP_ATTACK_FACEDOWN_FLIPS') {
    const resolvedOAF = resolveOpponentAttackFacedownReturns(ctx.ownerState);
    return done(addLog({ ...ctx, ownerState: resolvedOAF.state }, resolvedOAF.flipped.length > 0
      ? `裏向きシグニ${resolvedOAF.flipped.length}体を表向きに`
      : '表向きにできる裏向きシグニなし'));
  }
  // FLIP_FACE_DOWN_SIGNI: この方法で裏向きにした対象だけをターン終了時の表向き復帰へ予約
  if (stub.id === 'FLIP_FACE_DOWN_SIGNI') {
    const targetsFBSFD = ctx.lastProcessedCards ?? [];
    const newOwnerFBSFD = scheduleTurnEndFacedownReturns(ctx.ownerState, targetsFBSFD);
    const newOtherFBSFD = scheduleTurnEndFacedownReturns(ctx.otherState, targetsFBSFD);
    return done(addLog({ ...ctx, ownerState: newOwnerFBSFD, otherState: newOtherFBSFD },
      targetsFBSFD.length > 0 ? `裏向きシグニ${targetsFBSFD.length}体のターン終了時復帰を予約` : '裏向き復帰対象なし'));
  }
  // FACE_DOWN_OPP_SIGNI: 相手シグニを対象選択→裏向きにする
  if (stub.id === 'FACE_DOWN_OPP_SIGNI') {
    // lastProcessedCardsが既にある場合はそれを使用（他STUBから連鎖）
    const preselectedFDOS = ctx.lastProcessedCards?.[0];
    if (preselectedFDOS && fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === preselectedFDOS)) {
      if (isImmovableByEffect(preselectedFDOS, ctx)) return done(addLog({ ...ctx, lastProcessedCards: [] }, `${cardOf(ctx.cardMap, preselectedFDOS)?.CardName ?? preselectedFDOS}は効果を受けない`));
      const movedFDOS = moveFieldSigniFacedown(ctx.otherState, preselectedFDOS);
      return done(addLog({ ...ctx, otherState: movedFDOS.state }, movedFDOS.target
        ? `${cardOf(ctx.cardMap, preselectedFDOS)?.CardName ?? preselectedFDOS}を裏向きに`
        : '裏向きにできる対象なし'));
    }
    // 相手シグニを選択
    const candsFDOS = fieldCandidates(ctx.otherState, { cardType: 'シグニ' }, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.otherState, ctx));
    if (candsFDOS.length === 0) return done(addLog(ctx, '裏向き対象なし（相手フィールド空）'));
    const applyFDOS: StubAction = { type: 'STUB', id: 'FACE_DOWN_OPP_SIGNI' };
    return selectOrInteract(candsFDOS, 1, false, 'opp_field', applyFDOS as EffectAction, undefined, ctx);
  }
  // 保護・移動防止系（engine: 各防止フラグシステム未実装）
  if (stub.id === 'PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH'
      || stub.id === 'PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH' || stub.id === 'PREVENT_NON_FIELD_MOVE_BY_OPP'
      || stub.id === 'PREVENT_OPP_SIGNI_ABILITY_GAIN'
      || stub.id === 'PREVENT_SIGNI_ABILITY_LOSS_BY_OPP' || stub.id === 'PREVENT_POWER_MINUS_BY_OPP'
      || stub.id === 'PREVENT_OPP_POWER_PLUS' || stub.id === 'PREVENT_ABILITY_CHANGE_BY_OPP'
      || stub.id === 'PREVENT_INFECTED_SIGNI_ACTIVATE'
      || stub.id === 'SIGNI_PROTECT_MOVE_EXCEPT_ENERGY') {
    return done(addLog(ctx, `[保護効果: ${stub.id}]`));
  }
  // 🆕SUPPRESS_GAIN_ABILITY:「このターン、あなたのシグニは新たに能力を得られない」（§5.3 `O-159`・2026-08-30）。
  // 🔴**旧実装は上の共通枝で `[保護効果: …]` とログを出すだけの真 no-op**だった（engine のどこにも消費が無く、
  //   `WX13-029-E1` の選択肢③は**選んでも何も起きなかった**）。⇒ 状態フラグを立て、
  //   `effectEngine.ts` の能力付与 `protected_` 収集がこれを読む（ターン終了時リセットは `turnScopedState.ts` に登録済み）。
  // ⚠**対象は「あなたのシグニ」＝効果を使った側**なので `ownerState` に立てる。
  // 表示: SIGNI_CANT_BOUNCE_FROM_FIELD: このターン、あなたのシグニは場から手札に戻らない
  // 🆕2026-12-06（§5.8 `WX13-029-E1`②）＝解決したら**このターンのフラグ**を立てる（判定は `enforceTurnSigniLocks`）。
  //   🔴旧＝上の共通枝でログを出すだけ＝選んでも何も起きなかった。⚠【常】の宣言（`WXK05-024-E1`）は executeAction を通らず
  //   `collectBounceProtectedSigni` が effectsMap から読む＝ここへは来ない。
  if (stub.id === 'SIGNI_CANT_BOUNCE_FROM_FIELD') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, signi_bounce_blocked_this_turn: true } },
      'このターン、あなたのシグニは場から手札に戻らない'));
  }
  // 表示: PREVENT_SIGNI_DOWN_BY_OPP: このターン、あなたのシグニは対戦相手の効果によってダウンしない
  // 🆕2026-12-06（§5.8 `WX13-029-E1`④）＝同上（🔴旧＝ログだけ）。
  if (stub.id === 'PREVENT_SIGNI_DOWN_BY_OPP') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, signi_down_by_opp_blocked_this_turn: true } },
      'このターン、あなたのシグニは対戦相手の効果によってダウンしない'));
  }
  if (stub.id === 'SUPPRESS_GAIN_ABILITY') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, ability_gain_blocked_this_turn: true } },
      'このターン、あなたのシグニは新たに能力を得られない'));
  }
  // PREVENT_ATTACK_UNTIL_OPP_ATTACK_PHASE: 次の相手ATKフェイズ開始時、このシグニはアタック不可
  if (stub.id === 'PREVENT_ATTACK_UNTIL_OPP_ATTACK_PHASE') {
    const srcPAUOAP = ctx.lastProcessedCards?.[0] ?? ctx.sourceCardNum;
    if (!srcPAUOAP) return done(addLog(ctx, '対象なし'));
    // 対象シグニのオーナー側のblocked_actionsにATTACK:{cardId}を追加
    const inOwnerPAUOAP = fieldSigniStacks(ctx.ownerState).some(s => s?.includes(srcPAUOAP));
    if (inOwnerPAUOAP) {
      const newBlockedPAUOAP = [...(ctx.ownerState.blocked_actions ?? []), `ATTACK:${srcPAUOAP}`];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, blocked_actions: newBlockedPAUOAP } },
        `${ctx.cardMap.get(srcPAUOAP)?.CardName ?? srcPAUOAP}は次の相手ATKフェイズ中アタック不可`));
    }
    const newBlockedOtherPAUOAP = [...(ctx.otherState.blocked_actions ?? []), `ATTACK:${srcPAUOAP}`];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedOtherPAUOAP } },
      `${ctx.cardMap.get(srcPAUOAP)?.CardName ?? srcPAUOAP}は次の相手ATKフェイズ中アタック不可`));
  }
  // PREVENT_TARGET_LRIG_ATTACK_THIS_TURN: このターン対象ルリグのアタックを防ぐ
  if (stub.id === 'PREVENT_TARGET_LRIG_ATTACK_THIS_TURN') {
    // 🆕2026-12-04＝対象は**相手のセンタールリグ**（live は `WX09-Re03` の1効果だけ）。
    //   🔴旧①＝`lastProcessedCards[0]` を先に見ており、モード選択で③（バウンス）が先に解決すると
    //   直前に処理したシグニを封じてルリグはアタックできた。
    //   🔴旧②＝`negated_attacks`（アタックを**宣言したら無効**）に置いていた＝原文「このターン、プレイヤーはそれで
    //   **アタックできない**」と違い、アタックの宣言はできた。⇒ `WX11-021` ①と同じ「アタックできない」の付与へ
    //   （`keyword_grants`＝ターン終了で消える。`lrigAttackGate`／`performLrigAttack` が読む）。
    const tgtPTLAT = ctx.otherState.field.lrig.at(-1);
    if (!tgtPTLAT) return done(addLog(ctx, 'ルリグアタック防止: 対象なし'));
    // 「プレイヤーはそれでアタックできない」＝ルリグが能力を得るのではない。
    return done(addLog({ ...ctx, otherState: withNonAbilityKeywords(ctx.otherState, tgtPTLAT, ['アタックできない']) },
      `${ctx.cardMap.get(tgtPTLAT)?.CardName ?? tgtPTLAT}はこのターンアタックできない`));
  }
  // INTERNAL_GRANT_NO_ATTACK_LRIG: CHOOSE_SAME_OPTION_TWICEから呼ばれる内部ハンドラ
  // 相手センタールリグにアタック不可（negated_attacks）を付与
  if (stub.id === 'INTERNAL_GRANT_NO_ATTACK_LRIG') {
    const lrigIGNAL = ctx.otherState.field.lrig.at(-1);
    if (!lrigIGNAL) return done(addLog(ctx, 'ルリグなし'));
    const newNegIGNAL = [...new Set([...(ctx.otherState.negated_attacks ?? []), lrigIGNAL])];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, negated_attacks: newNegIGNAL } },
      `${ctx.cardMap.get(lrigIGNAL)?.CardName ?? lrigIGNAL}はこのターンアタックできない`));
  }
  // BLOCK_OPP_ENCORE_AND_BET: 相手のアンコール/ベット封じ
  if (stub.id === 'BLOCK_OPP_ENCORE_AND_BET') {
    const newBlockedBOEB = [...(ctx.otherState.blocked_actions ?? []), 'ENCORE', 'BET'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBOEB } },
      '相手はアンコール・ベットできない'));
  }
  // PREVENT_OWN_ARTS_USE: 自分のアーツ使用封じ
  if (stub.id === 'PREVENT_OWN_ARTS_USE') {
    const newBlockedPOAU = [...(ctx.ownerState.blocked_actions ?? []), 'USE_ARTS'];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, blocked_actions: newBlockedPOAU } },
      '自分はアーツを使用できない'));
  }
  // PREVENT_ALL_SIGNI_POWER_MINUS_BY_OPP: 全シグニの相手パワーマイナス防止（effectEngineで動的処理）
  if (stub.id === 'PREVENT_ALL_SIGNI_POWER_MINUS_BY_OPP') {
    return done(addLog(ctx, '[全シグニパワーマイナス防止: effectEngineで動的処理]'));
  }
  // 🆕🏁**§5.3 `O-345`（2026-09-13・第316バッチ）＝`CONDITIONAL_FREE_GROW` を「その場グロウの予約」にした。**
  // 🔴**旧実装は `free_grow_this_turn` を立てるだけ**＝原文「あなたのルリグデッキから《A》か《B》に
  //   グロウコストを支払わずに**グロウする**」に対し、①グロウ先の名前指定が無い ②実際にグロウしない
  //   ③代わりに**このターンのあらゆるグロウが無料**になる、という**過剰かつ過少**な別物だった（`WX19-007-E2`）。
  // 🔑**実グロウは engine でやらない**＝`GROW_BY_EFFECT`（`O-83`）と同じく `pending_effect_grow` を積み、
  //   `BattleScreen.executeGrow`（正規経路）に任せる。ここで `field.lrig` へ push すると
  //   【出】・リミット再計算・コイン獲得が丸ごと落ちる。
  // ⚠**payload が無ければ何もしない（fail-closed）**＝旧既定（全グロウ無料）へ倒さない。
  // 表示: CONDITIONAL_FREE_GROW: ルリグデッキの指定したルリグへその場でグロウする（コストは payload 次第）
  if (stub.id === 'CONDITIONAL_FREE_GROW') {
    if (growForbidden(ctx.ownerState)) return done(addLog(ctx, 'グロウできない'));
    const specCFG = stub.growFromLrigDeck;
    if (!specCFG || specCFG.cardNames.length === 0) {
      return done(addLog(ctx, 'グロウ先の指定が無いため何もしない'));
    }
    // ルリグデッキに指定名が1枚も無ければグロウは起きない（対話を開いても選べないため）。
    const deckNamesCFG = new Set((ctx.ownerState.lrig_deck ?? [])
      .map(cn => cardOf(ctx.cardMap, cn)?.CardName)
      .filter((n): n is string => !!n));
    const availCFG = specCFG.cardNames.filter(n => deckNamesCFG.has(n));
    if (availCFG.length === 0) {
      return done(addLog(ctx, 'グロウしない'));   // 🔴「ルリグデッキに無い」と書かない（非公開）
    }
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState,
      pending_effect_grow: { cardNames: availCFG, ...(specCFG.free ? { free: true } : {}) },
    } }, `${availCFG.map(n => `《${n}》`).join('か')}に${specCFG.free ? 'グロウコストを支払わずに' : ''}グロウする`));
  }
  // グロウコスト変更（engine: グロウコスト処理未実装）
  // ⚠**live 0 の安全網**＝parser に生成元が無い（2026-09-13 実測）。触らない・消さない。
  // 表示: GROW_COST_ZERO: このターン、グロウコストを支払わずにグロウできるようになる
  if (stub.id === 'GROW_COST_ZERO') {
    const newOwnerGCZ: PlayerState = { ...ctx.ownerState, free_grow_this_turn: true };
    return done(addLog({ ...ctx, ownerState: newOwnerGCZ }, 'グロウコスト0（次のグロウは無料）'));
  }
  // FREE_GROW_NEXT_TURN: 次の自分ターンのグロウコストを0にする予約（WX03-024-BURST）
  // 🆕§5.3 `O-278`（2026-09-08）＝`sameLrigTypeExact` は parser が原文から決めて payload に載せる
  //   （engine に原文 regex を書かない＝`census:enginetext` A群の規約）。**省略は従来どおり無制限**。
  if (stub.id === 'FREE_GROW_NEXT_TURN') {
    const scopeGNT = stub.sameLrigTypeExact ? ({ sameLrigTypeExact: true } as const) : true;
    const newOwnerGNT: PlayerState = { ...ctx.ownerState, free_grow_next_turn: scopeGNT };
    return done(addLog({ ...ctx, ownerState: newOwnerGNT },
      stub.sameLrigTypeExact
        ? '次の自分ターン、センタールリグと完全に同一のルリグタイプへのグロウは無料'
        : '次の自分ターンのグロウは無料'));
  }
  // 🆕§5.3 `O-549`（2026-11-30・`PR-477`③）＝次の自分ターン、レベル `growFromLevel` のセンタールリグは
  //   完全に同一のルリグタイプを持つルリグへレベルを無視してグロウできる（読み手＝`listGrowCandidates`）。
  // 表示: GROW_IGNORE_LEVEL_NEXT_TURN: 次の自分ターン、指定レベルのセンタールリグは同一のルリグタイプのルリグへレベルを無視してグロウできる
  if (stub.id === 'GROW_IGNORE_LEVEL_NEXT_TURN') {
    const fromLevelGIL = stub.growFromLevel ?? 3;
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, grow_ignore_level_next_turn: { fromLevel: fromLevelGIL } } },
      `次の自分ターン、レベル${fromLevelGIL}のセンタールリグは同一のルリグタイプのルリグへレベルを無視してグロウできる`));
  }
  if (stub.id === 'GROW_COST_SUBSTITUTE_TRASH_SIGNI') {
    return done(addLog(ctx, '[グロウコスト代替: GROW_COST_SUBSTITUTE_TRASH_SIGNI]'));
  }
  // コスト軽減系（engine: コスト計算システム未実装）
  // CONDITIONAL_COST_REDUCTION_BY_FIELD: 場の条件による使用コスト軽減の**宣言**。
  // 🆕**§5.3 `O-60` 第54バッチ（2026-09-03）＝カード全文 regex を撤去した。**
  // 🔴このハンドラは**ログを出すだけ**（盤面を1ビットも変えない）のに、実コストを決める側と
  //   **別の判定式**をカード全文から組み立てていた＝食い違っても誰も気づけない二重実装だった。
  //   実害＝①`WX15-034` の条件は原文「場に**パワー15000以上**のシグニがある場合」なのに、
  //   全文の最初の `＜…＞`（**選択肢①の＜武勇＞**）を拾って別の条件を判定していた
  //   ②`WX12-049` の原文は「青の＜電機＞があれば《青》減り、黒の＜電機＞があれば《黒》減る」＝
  //   **独立した2本**なのに `every` で **両方必要**にしていた。
  // ⚠実コストの軽減は `EffectCost.costReplacement`（`accumulate` つき）が持ち、UI 層はその payload
  //   だけを読む（§5.3 `O-86` でそう決めた）。live 3効果とも `costReplacement` は刻まれている。
  if (stub.id === 'CONDITIONAL_COST_REDUCTION_BY_FIELD') {
    return done(addLog(ctx, '使用コストの軽減条件（実コストは使用時に costReplacement payload で適用済み）'));
  }
  // CONDITIONAL_CARD_COST_BY_OPP_LRIG: 対戦相手のセンタールリグ色による基本コスト置換の**宣言**。
  // 🆕**§5.3 `O-60` 第48バッチ（2026-09-03）＝カード全文 regex を撤去した。**
  // 🔴このハンドラは**ログを出すだけ**（盤面を1ビットも変えない）なのに、実コストを決める側と
  //   **同じ意味をもう一度カード全文から読み直して**いた＝食い違っても誰も気づけない二重実装だった。
  // ⚠実コストの置換は `src/data/keywordCosts.ts` の `parseCostReplacementTerms`（原文を読む唯一の場所）が
  //   `EffectCost.costReplacement` に刻み、UI 層はその payload だけを読む（§5.3 `O-86` でそう決めた）。
  if (stub.id === 'CONDITIONAL_CARD_COST_BY_OPP_LRIG') {
    return done(addLog(ctx, '基本コストの置換条件（実コストは使用時に costReplacement payload で適用済み）'));
  }
  if (stub.id === 'SPELL_COST_REDUCTION_BY_TRASH_COUNT' || stub.id === 'SPECIFIC_CARD_COST_REDUCE'
      || stub.id === 'ARTS_COST_REDUCTION_BY_COST_THRESHOLD') {
    return done(addLog(ctx, `[コスト軽減: ${stub.id}]`));
  }
  // REDUCE_PLAY_ABILITY_COST: 次の【出】能力コストを軽減。
  // 🆕**軽減する色と枚数は payload（`reduceNextOnPlayCost`）**（§5.3 `O-60` 第54バッチ・2026-09-03）。
  // 🔴旧実装は `EffectText`（カード全文）を2本の regex で読み、外れると**《赤》×1**へ落ちていた
  //   ＝原文と無関係な色を軽減しうる形だった。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'REDUCE_PLAY_ABILITY_COST') {
    const specRPAC = stub.reduceNextOnPlayCost;
    if (!specRPAC) return done(addLog(ctx, '軽減内容なし（未指定）'));
    const newOwnerRPAC: PlayerState = { ...ctx.ownerState, reduce_next_on_play_cost: { color: specRPAC.color, count: specRPAC.count } };
    return done(addLog({ ...ctx, ownerState: newOwnerRPAC }, `次の【出】能力コスト軽減（${specRPAC.color}×${specRPAC.count}）`));
  }
  // ガード系（engine: ガードコスト処理未実装）
  // 🆕§5.3 `O-354`（2026-09-13）＝表示ラベルを実装に合わせた（旧「ガード系（engine: ガードコスト処理未実装）」は
  //   **stale**＝実体は `effectEngine`＋`GuardResponseDialog` に在る。ここは AUTO/ACTIVATED で来た場合のログのみ）。
  // 表示: EXTRA_GUARD_COST_FROM_HAND: 対戦相手は、手札から《ガードアイコン》を持つカードを追加で1枚捨てないかぎり【ガード】ができない
  // 表示: GUARD_ALTERNATIVE_COST: あなたが【ガード】する際、《ガードアイコン》を持つカードを1枚捨てる代わりに、指定されたコストを支払ってもよい
  // 表示: OPTIONAL_TRADE_GUARD_SIGNI: 手札のシグニ1枚を捨てることで【ガード】の代わりにしてもよい
  // 🆕2026-12-14（§5.8 キーフォーマットの残り）＝【自】の解決（`WDK04-001-E1`「このターン、対戦相手は…」）は効果を使った側へ印を立てる。
  //   旧＝ログだけ＝**何も起きなかった**（読み手の `collectOppExtraGuardFromHand` は【常】の宣言しか見ていなかった）。
  if (stub.id === 'EXTRA_GUARD_COST_FROM_HAND') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, opp_extra_guard_from_hand_this_turn: true } },
      'このターン、対戦相手は手札から《ガードアイコン》を持つカードを追加で1枚捨てないかぎり【ガード】ができない'));
  }
  if (stub.id === 'GUARD_ALTERNATIVE_COST' || stub.id === 'OPTIONAL_TRADE_GUARD_SIGNI') {
    return done(addLog(ctx, `[ガードコスト: ${stub.id}]`));
  }
  // 選んだキーワード/保護能力付与（シグニ対象・SELECT_TARGET→CHOOSEインタラクション）
  // ※ SIGNI_GRANT_CHOSEN_ABILITY（WXK09-050＝表記パワー比較＋DOWN/BOUNCE 保護）は execStubPart1 の
  //   カード固有ハンドラが先取りするためここには到達しない（generic は power 比較/保護を扱えない・タスク12(iii)）。
  // 🆕🔴**§5.3 `O-60` 第59バッチ（2026-09-03）＝選択肢・選択数・対象クラスは payload で受け取る。**
  //   旧実装は `sourceAbilityText(ctx)` に**8本のキーワード regex**を当てて選択肢を組み立てており、
  //   ①**原文の①②③の並び順を無視して engine 側のパターン順**で提示し、
  //   ②8種の表に無いキーワードの効果は**「能力解析不可」で無言 no-op** になっていた。
  // ⚠**payload が無い宣言は何もしない**（fail-closed）。
  if (stub.id === 'GRANT_CHOSEN_ABILITY' || stub.id === 'GRANT_CHOSEN_ABILITY_SELF') {
    const specGCA = stub.chosenAbility;
    if (!specGCA) return done(addLog(ctx, '[未実装] 選んだ能力の付与（payload なし）'));
    // _SELF は「このシグニは選んだ能力を得る」＝対象選択なしで効果元自身（WXK08-026。
    // 従来は自シグニ全体から SELECT_TARGET していた＝対象の過剰許容・続き77 Opusタスク12(e)）
    const selfTargetGCA = stub.id === 'GRANT_CHOSEN_ABILITY_SELF' && ctx.sourceCardNum
      && fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === ctx.sourceCardNum)
      ? ctx.sourceCardNum : undefined;
    // 自フィールドシグニが対象（lastProcessedCardsに対象シグニを設定）
    const targetFromLP = selfTargetGCA ?? (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn)
    );
    if (!targetFromLP) {
      // SELECT_TARGET: 自フィールドシグニを選択してから能力付与へ。
      // 原文に「あなたの＜X＞のシグニ１体を対象とし」のクラス限定があれば候補に適用する
      // （フィルタ無視の過剰許容を防ぐ＝続き77 Opusタスク12(e)。パワー比較条件等の複雑形は
      //  カード固有ハンドラ（execStubPart1 の SIGNI_GRANT_CHOSEN_ABILITY＝WXK09-050）の管轄）
      const tgtClassGCA = specGCA.targetStory;
      const fieldCandsGCA = fieldSigniStacks(ctx.ownerState)
        .map(stack => stack?.at(-1))
        .filter((cn): cn is string => !!cn)
        .filter(cn => !tgtClassGCA || (ctx.cardMap.get(cn.includes('#') ? cn.slice(0, cn.indexOf('#')) : cn)?.CardClass ?? '').includes(tgtClassGCA));
      if (fieldCandsGCA.length === 0) return done(addLog(ctx, '能力付与対象なし（自シグニなし）'));
      const noopGCA: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      // 🔴**継続ステップにも payload を積む**（自己再帰する受け皿。第59バッチの教訓）。
      const contGCA: StubAction = { type: 'STUB', id: stub.id, chosenAbility: specGCA };
      return needsInteraction(addLog(ctx, '能力を付与するシグニを選択'), {
        type: 'SELECT_TARGET', candidates: fieldCandsGCA, count: 1, optional: false,
        targetScope: 'self_field', thenAction: noopGCA as EffectAction, continuation: contGCA as EffectAction,
      });
    }
    // 選択数と選択肢は payload（原文の①②③の並び順）。ラベルは表示側（`choiceTextOf`）が原文の①〜の文にする。
    const chooseCountGCA = specGCA.chooseCount;
    const abilitiesGCA = specGCA.keywords.map((kw, i) => ({ label: `選択肢${i + 1}`, kw }));
    if (abilitiesGCA.length === 0) return done(addLog(ctx, '[未実装] 選んだ能力の付与（選択肢なし）'));
    const optionsGCA = abilitiesGCA.map(({ label, kw }) => ({
      id: kw,
      label,
      action: ({ type: 'STUB', id: 'INTERNAL_GRANT_KEYWORD_TO_TARGET', value: `${targetFromLP}:${kw}` } as StubAction) as EffectAction,
      available: true,
    }));
    return needsInteraction(addLog(ctx, '付与する能力を選択'), {
      type: 'CHOOSE', options: optionsGCA, count: chooseCountGCA,
      // 🔴2026-12-23＝「５つから２つを選ぶ」（`WXK04-002-E3`）は複数選択＝旧は1つしか選べなかった。
      ...(chooseCountGCA > 1 ? { multiSelect: true } : {}),
    });
  }
  // INTERNAL_GRANT_KEYWORD_TO_TARGET: 選択されたキーワード/保護能力を対象シグニに付与
  if (stub.id === 'INTERNAL_GRANT_KEYWORD_TO_TARGET') {
    const valIGKTT = typeof stub.value === 'string' ? stub.value : '';
    const [targetCnIGKTT, kwIGKTT] = valIGKTT.split(':');
    if (!targetCnIGKTT || !kwIGKTT) return done(addLog(ctx, 'キーワード付与失敗（引数不正）'));
    // keyword_grants に追加（保護系も含む）
    let newOwnerIGKTT = ctx.ownerState;
    const grantsIGKTT = { ...(newOwnerIGKTT.keyword_grants ?? {}) };
    // 🔴2026-12-28（`WXK04-002-E3`③④⑤）＝守りは**判定が読む形**で積む。旧＝選択肢の名前（「バニッシュ不可」等）のまま積んでいて、どこも読まず効いていなかった。
    const storedIGKTT = ({ バニッシュ不可: 'バニッシュされない', ダウン不可: 'PROTECTION:DOWN:opponent', バウンス不可: 'PROTECTION:BOUNCE:opponent' } as Record<string, string>)[kwIGKTT] ?? kwIGKTT;
    grantsIGKTT[targetCnIGKTT] = [...new Set([...(grantsIGKTT[targetCnIGKTT] ?? []), storedIGKTT])];
    newOwnerIGKTT = { ...newOwnerIGKTT, keyword_grants: grantsIGKTT };
    return done(addLog({ ...ctx, ownerState: newOwnerIGKTT },
      `${ctx.cardMap.get(targetCnIGKTT)?.CardName ?? targetCnIGKTT}に【${kwIGKTT}】付与`));
  }
  // GRANT_CHOSEN_ABILITY_FROM_PLAY: 【出】で選んだ能力（keyword_grants記録済み）を常在で参照
  // このCONTINUOUS効果はexecStubではなくeffectEngine側でkeyword_grantsを参照するため、ここでは何もしない
  // 表示: 【出】能力で選んだ能力を、このシグニが場にあるかぎり得る
  if (stub.id === 'GRANT_CHOSEN_ABILITY_FROM_PLAY') {
    // keyword_grants に同カードの付与済みキーワードがあれば継続（effectEngineで動的参照）
    return done(ctx);
  }
  // SIGNI_GRANT_QUOTED_CONSTANT_ABILITY: 引用【常】能力の付与（**構造化できなかったときの残余**）。
  // 🆕**§5.3 `O-60` 第55バッチ（2026-09-03）＝カード全文 regex を撤去した。**
  // 🔴旧実装は `EffectText + BurstText`（カード全文）から
  //   ①付与するキーワード（`アサシン`/`シャドウ`/`ランサー`/`ダブルクラッシュ` の includes）
  //   ②対象体数（`シグニをN体まで`）③ゲート（`buildGatedKeywordGrant` にカード全文を渡す）
  //   を読み直していた。実害2件＝
  //   ・`WXDi-P01-002`「正面に**パワー12000以上のシグニがある**かぎり」は `buildGatedKeywordGrant` の
  //     どの綴りにも当たらず **2体へ無条件に【アサシン】**を配っていた（過剰実行）。
  //   ・`WXDi-P14-008`「【シャドウ（レベル３以上）】」は**括弧内スコープが落ちて**素の `シャドウ` になり、
  //     レベル2以下のシグニに対してもシャドウが効いていた（過剰実行）。
  // ⇒ いまは parser が `GRANT_EFFECT{rawText}` を出し、`expandGrantEffectRawTexts` が
  //   `activeCondition` つきの本物の `CardEffect` へ展開する（live 3効果すべてが移行済み＝この id は live 0）。
  // ⚠**残っているのは「対象か引用が読めなかった」ときの残余**＝**何もしない**（fail-closed）。
  if (stub.id === 'SIGNI_GRANT_QUOTED_CONSTANT_ABILITY') {
    return done(addLog(ctx, '引用能力を構造化できず（未実装）'));
  }
  // 能力付与系（CONTINUOUS効果はeffectEngineで処理、AUTO/ACTIVATEDでも来た場合のフォールバック）
  // GRANT_UNDER_SIGNI_*/GRANT_UNDER_LRIG_*/GRANT_LRIG_TRASH_ACTIVATE_ABILITY
  // → collectGrantedFromUnderSigni / collectLrigGrantedEffectsで処理済み
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに生ID群（`GRANT_UNDER_SIGNI_*` ほか）と engine ファイル名が漏れていた。
  // 表示: GRANT_LRIG_ABILITY: あなたのルリグは指定された能力を得る
  // 表示: GRANT_LRIG_TRASH_ACTIVATE_ABILITY: あなたのルリグトラッシュにあるカードの【起】能力を使用できるようになる
  if (stub.id === 'GRANT_LRIG_ABILITY' || stub.id === 'GRANT_LRIG_TRASH_ACTIVATE_ABILITY'
      || stub.id === 'GRANT_UNDER_LRIG_ACTIVATE_ABILITY' || stub.id === 'GRANT_UNDER_LRIG_AUTO_ABILITY'
      || stub.id === 'GRANT_UNDER_SIGNI_ALL_ABILITIES' || stub.id === 'GRANT_UNDER_SIGNI_CONSTANT_ABILITY'
      || stub.id === 'GRANT_UNDER_SIGNI_AUTO_ABILITY_ATTACK_PHASE'
      || stub.id === 'GRANT_LRIG_TYPE_GAME_WIDE') {
    return done(addLog(ctx, `[能力付与: ${stub.id}]`));
  }
  // COPY_ABILITY: このシグニはその能力を得る
  if (stub.id === 'COPY_ABILITY') {
    const targetCA = ctx.sourceCardNum;
    // ON_KEYWORD_GAINED 経路（WXDi-P04-035）: 「その能力」＝トリガーで得られたキーワード（triggeringKeyword）を
    // watcher 自身（sourceCardNum）へターン終了時まで付与する。keyword_grants は日本語正式名で照合される（短縮コード不可）。
    if (ctx.triggeringKeyword && targetCA) {
      const grantsCA = { ...(ctx.ownerState.keyword_grants ?? {}) };
      grantsCA[targetCA] = [...new Set([...(grantsCA[targetCA] ?? []), ctx.triggeringKeyword])];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, keyword_grants: grantsCA } },
        `${ctx.cardMap.get(targetCA)?.CardName ?? targetCA}が【${ctx.triggeringKeyword}】を得る（ターン終了時まで）`));
    }
    const copiedCA = ctx.lastProcessedCards?.[0];
    if (!targetCA || !copiedCA) return done(addLog(ctx, '対象またはコピー元なし'));
    const copiedCardCA = ctx.cardMap.get(copiedCA);
    if (!copiedCardCA) return done(addLog(ctx, 'コピー元カードデータなし'));
    const copiedEffsCA = liveEffectsOf(ctx, copiedCA);
    const grantedCA = { ...(ctx.ownerState.granted_effects ?? {}) };
    grantedCA[targetCA] = [...(grantedCA[targetCA] ?? []), ...copiedEffsCA];
    const newOwnerCA: PlayerState = { ...ctx.ownerState, granted_effects: grantedCA };
    return done(addLog({ ...ctx, ownerState: newOwnerCA },
      `${ctx.cardMap.get(targetCA)?.CardName ?? targetCA}が${copiedCardCA.CardName}の能力をコピー`));
  }
  // GRANT_ABILITY_UNTIL_OPP_TURN: 次の対戦相手のターン終了時まで①の能力を付与
  // 付与先: 直前のTARGET_ONLY等でlastProcessedCardsが設定済みならそれを使う（「あなたのシグニ1体を対象とし」型）。
  // 未設定ならsourceCardNum自身に付与（自己対象型）。テキスト解析は常にsourceCardNum（効果の発生源）から行う。
  if (stub.id === 'GRANT_ABILITY_UNTIL_OPP_TURN') {
    const srcGAUOT = ctx.sourceCardNum;
    if (!srcGAUOT) return done(addLog(ctx, 'ソースなし'));
    const tgtGAUOT = ctx.lastProcessedCards?.[0] ?? srcGAUOT;
    const srcCardGAUOT = ctx.cardMap.get(srcGAUOT);
    const txtGAUOT = srcCardGAUOT ? (srcCardGAUOT.EffectText ?? '') + ' ' + (srcCardGAUOT.BurstText ?? '') : '';
    // 注意: keyword_grantsはhasGrantedKeyword/hasKeyword（utils/keywords.ts）が日本語の正式名でしか
    // 照合しないため、英語短縮コード（'lancer'等）を入れると常時非発火になる（2026-06-17発見・修正）
    let kwGAUOT: string | null = null;
    if (textHasKeyword(txtGAUOT, 'Sランサー')) kwGAUOT = 'Sランサー';  // ⚠全角【Ｓランサー】を吸収（§6.4 O-28）
    else if (txtGAUOT.includes('ランサー')) kwGAUOT = 'ランサー';
    else if (txtGAUOT.includes('アサシン')) kwGAUOT = 'アサシン';
    else if (txtGAUOT.includes('ダブルクラッシュ')) kwGAUOT = 'ダブルクラッシュ';
    else if (txtGAUOT.includes('シャドウ')) kwGAUOT = 'シャドウ';
    if (!kwGAUOT) return done(addLog(ctx, `キーワード解析不可`));
    const grantsGAUOT = { ...(ctx.ownerState.keyword_grants ?? {}) };
    grantsGAUOT[tgtGAUOT] = [...new Set([...(grantsGAUOT[tgtGAUOT] ?? []), kwGAUOT])];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, keyword_grants: grantsGAUOT } },
      `${ctx.cardMap.get(tgtGAUOT)?.CardName ?? tgtGAUOT}に${kwGAUOT}（次の相手ターン終了まで）`));
  }
  // GRANT_SIGNI_CLASS: このシグニに＜X＞クラスを付与
  if (stub.id === 'GRANT_SIGNI_CLASS') {
    const srcGSC = ctx.sourceCardNum;
    if (!srcGSC) return done(addLog(ctx, 'ソースなし'));
    const srcCardGSC = ctx.cardMap.get(srcGSC);
    // 🆕**得るクラスは payload（`grantSigniClass.cardClass`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
    // ⚠**payload が無ければ何もしない**（fail-closed）。
    const classNameGSC = stub.grantSigniClass?.cardClass ?? '';
    if (!classNameGSC) return done(addLog(ctx, 'クラスなし（未指定）'));
    const existingGSC = srcCardGSC?.CardClass ?? '';
    const newClassGSC = existingGSC.includes(classNameGSC) ? existingGSC : `${existingGSC}:${classNameGSC}`;
    const overridesGSC = { ...(ctx.ownerState.card_class_overrides ?? {}), [srcGSC]: newClassGSC };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, card_class_overrides: overridesGSC } },
      `${ctx.cardMap.get(srcGSC)?.CardName ?? srcGSC}が＜${classNameGSC}＞を得る`));
  }
  // LAYER_ABILITY_COPY: 対象シグニの《レイヤーアイコン》能力を自シグニにコピー
  // 🆕**§5.3 `O-60` 第22バッチ（2026-09-03）＝候補の場所は payload（`layerCopy.source`）で受け取る。**
  // 🔴旧実装は `card.EffectText.includes('トラッシュから')` を**カード全文**に当てており、
  //   同じカードの別の能力に「トラッシュから」があると**場所が裏返る**形だった。
  // 🔴さらに絞り込みが **`'怪異'` のハードコード**で、`selectTarget.filter`（parser は既に
  //   `story:'怪異'` / `excludeSelf:true` まで出している）を**トラッシュ分岐では丸ごと無視**していた。
  // ⚠**payload と `selectTarget` が揃わなければ何もしない**（fail-closed）。
  if (stub.id === 'LAYER_ABILITY_COPY') {
    const specLAC = stub.layerCopy;
    // 🆕**§5.3 `O-60` 第67バッチ（2026-09-04）＝`source:'last_processed'`＝選択を出さずに
    //   「この方法でトラッシュに置いたシグニ」全部の《レイヤーアイコン》能力を効果元へ積む**
    //   （`WXEX1-32-E2`）。
    // 🔑**レイヤー能力の実体は `-LAYER` 効果の `GRANT_FIELD_SIGNI_ABILITY.abilities[]`**
    //   （parser が `《レイヤーアイコン》` ブロックをそこへ畳んでいる）＝**カード原文を読まない**。
    //   ⚠兄弟の `INTERNAL_LAYER_COPY_APPLY` は対象カードの原文へ regex を当ててキーワードだけ拾う
    //     古い形（＝表に無い能力は落ちる）。こちらは構造化済みの能力をそのまま渡す。
    if (specLAC?.source === 'last_processed') {
      const srcLP = ctx.sourceCardNum;
      const picksLP = ctx.lastProcessedCards ?? [];
      if (!srcLP || picksLP.length === 0) return done(addLog(ctx, 'レイヤー能力コピー：直前に処理したシグニが無い'));
      const copiedLP: import('../types/effects').CardEffect[] = [];
      for (const cn of picksLP) {
        const baseLP = getCardNum(cn);
        const effsLP = ctx.effectsMap?.get(cn) ?? ctx.effectsMap?.get(baseLP) ?? ctx.cardMap.get(baseLP)?.effects ?? [];
        for (const effLP of effsLP) {
          if (!/-LAYER$/.test(effLP.effectId ?? '')) continue;
          const actLP = effLP.action as import('../types/effects').GrantFieldSigniAbilityAction;
          if (actLP?.type !== 'GRANT_FIELD_SIGNI_ABILITY') continue;
          for (const ab of (actLP.abilities ?? [])) {
            copiedLP.push({ ...ab, effectId: `${srcLP}-layercopy-${copiedLP.length + 1}` });
          }
        }
      }
      if (copiedLP.length === 0) return done(addLog(ctx, 'レイヤー能力コピー：コピーできる《レイヤーアイコン》能力が無かった'));
      const grantedLP = { ...(ctx.ownerState.granted_effects ?? {}) };
      grantedLP[srcLP] = [...(grantedLP[srcLP] ?? []), ...copiedLP];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, granted_effects: grantedLP } },
        `この方法でトラッシュに置いたシグニの《レイヤーアイコン》能力${copiedLP.length}件をコピー（ターン終了時まで）`));
    }
    const filterLAC = stub.selectTarget?.filter;
    if (!specLAC || !filterLAC) return done(addLog(ctx, 'レイヤー能力コピー：対象の指定が無いため何もしない'));
    const srcLAC = ctx.sourceCardNum;
    const candsLAC = specLAC.source === 'trash'
      ? ctx.ownerState.trash.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), filterLAC))
      : fieldSigniStacks(ctx.ownerState)
          .map(stack => stack?.at(-1))
          .filter((cn): cn is string => !!cn
            && (!filterLAC.excludeSelf || cn !== srcLAC)
            && matchesFilter(ctx.cardMap.get(cn), filterLAC));
    const scopeLAC: TargetScope = specLAC.source === 'trash' ? 'self_trash' : 'self_field';
    if (candsLAC.length === 0) {
      return done(addLog(ctx, `レイヤー能力コピー：対象なし（${specLAC.source === 'trash' ? 'トラッシュ' : 'フィールド'}）`));
    }
    const noopLAC: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    const contLAC: StubAction = { type: 'STUB', id: 'INTERNAL_LAYER_COPY_APPLY' };
    return needsInteraction(addLog(ctx, 'レイヤー能力をコピーするシグニを選択'), {
      type: 'SELECT_TARGET', candidates: candsLAC, count: 1, optional: false,
      targetScope: scopeLAC, thenAction: noopLAC as EffectAction, continuation: contLAC as EffectAction,
    });
  }
  // INTERNAL_LAYER_COPY_APPLY: 選択シグニのレイヤー能力を自シグニに付与
  if (stub.id === 'INTERNAL_LAYER_COPY_APPLY') {
    const srcILCA = ctx.sourceCardNum;
    const targetILCA = (ctx.lastProcessedCards ?? [])[0];
    if (!srcILCA || !targetILCA) return done(addLog(ctx, 'レイヤーコピー失敗'));
    const targetCardILCA = ctx.cardMap.get(targetILCA);
    const targetTxtILCA = (targetCardILCA?.EffectText ?? '') + ' ' + (targetCardILCA?.BurstText ?? '');
    // レイヤー能力部分を抽出（《レイヤーアイコン》以降）
    const layerMatchILCA = targetTxtILCA.match(/《レイヤーアイコン》(.+)/);
    const layerTxtILCA = layerMatchILCA?.[1] ?? '';
    const knownKwsILCA = ['Sランサー', 'ランサー', 'ダブルクラッシュ', 'アサシン', 'シャドウ', 'マルチエナ'];
    const copiedKwsILCA = knownKwsILCA.filter(kw => textHasKeyword(layerTxtILCA, kw));  // ⚠全角【Ｓランサー】を吸収（§6.4 O-28）
    // Sランサー（パワー条件付き）
    if (layerTxtILCA.match(/12000以上.*Sランサー|Sランサー.*12000以上/)) {
      const srcPow = ctx.effectivePowers?.get(srcILCA) ?? parseInt(ctx.cardMap.get(srcILCA)?.Power ?? '0');
      if (srcPow >= 12000) copiedKwsILCA.push('Sランサー');
    }
    if (copiedKwsILCA.length > 0) {
      const grantsILCA = { ...(ctx.ownerState.keyword_grants ?? {}) };
      grantsILCA[srcILCA] = [...new Set([...(grantsILCA[srcILCA] ?? []), ...copiedKwsILCA])];
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, keyword_grants: grantsILCA } },
        `${targetCardILCA?.CardName ?? targetILCA}のレイヤー【${copiedKwsILCA.join('・')}】をコピー`));
    }
    // パワー保護など非キーワード系
    if (layerTxtILCA.includes('パワーは増減しない')) {
      return done(addLog(ctx, `${targetCardILCA?.CardName ?? targetILCA}のレイヤー（パワー保護）をコピー`));
    }
    return done(addLog(ctx, `${targetCardILCA?.CardName ?? targetILCA}のレイヤー能力をコピー（ログのみ）`));
  }
  // RIDE_ON: ルリグが乗機シグニ1体に任意でライド（【ライド】・`WXK03-022-E2/E3`「〜に乗ってもよい」）。
  // 🔴2026-12-14（§5.8 キーのレベル4 2巡目）＝旧は2つ外していた。
  //   ①**すでに乗っていたら何もしなかった**＝`WXK03-022` の注記「（ルリグがすでに他のシグニに乗っている場合は乗り換える）」に反する
  //     ⇒ `value:'switch'`（parser が「乗ってもよい」の文に付ける）なら、乗っていないほかの＜乗機＞へ乗り換えられる。
  //     ⚠【ライド】そのもの（値なし）は注記「このルリグがドライブ状態でない場合に使用できる」＝乗っていたら何もしない
  //       （使用の入口でも出さない＝`collectCenterLrigActivatedEffects`）。
  //   ②入口で `lastProcessedCards` に場のシグニがあると**聞かずにそれへ乗っていた**（誘発の前の処理の残り）
  //     ⇒ 選んだあとの再入だけを `value:'apply'` で見分ける。
  if (stub.id === 'RIDE_ON') {
    const ridingRO = ctx.ownerState.lrig_riding_signi ?? [];
    if (stub.value !== 'apply' && stub.value !== 'switch' && ridingRO.length > 0) {
      return done(addLog(ctx, 'ルリグはすでにドライブ状態（【ライド】は使えない）'));
    }
    if (stub.value === 'apply') {
      const selectedRO = (ctx.lastProcessedCards ?? []).find(cn =>
        fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn));
      if (!selectedRO) return done(addLog(ctx, '乗る＜乗機＞のシグニが選ばれていない'));
      const newOwnerRO = { ...ctx.ownerState, lrig_riding_signi: [selectedRO],
        drive_became_just: [...(ctx.ownerState.drive_became_just ?? []), selectedRO] };
      const namRO = ctx.cardMap.get(selectedRO)?.CardName ?? selectedRO;
      return done(addLog({ ...ctx, ownerState: newOwnerRO }, `ルリグが${namRO}に${ridingRO.length > 0 ? '乗り換える' : '乗る'}（ドライブ状態）`));
    }
    const rideCandRO = [0, 1, 2].flatMap(zi => {
      const top = ctx.ownerState.field.signi[zi]?.at(-1);
      if (!top || ridingRO.includes(top)) return [];
      return ctx.cardMap.get(top)?.CardClass?.includes('乗機') ? [top] : [];
    });
    if (rideCandRO.length === 0) return done(addLog(ctx, '乗機シグニなし'));
    const applyRO: StubAction = { type: 'STUB', id: 'INTERNAL_RIDE_ON_APPLY' };
    const skipRO:  StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, 'ルリグを乗機シグニに乗せてもよい'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'ride', label: '乗る', action: applyRO as EffectAction, available: true },
        { id: 'skip', label: 'しない', action: skipRO as EffectAction, available: true },
      ],
    });
  }
  return null;
}
