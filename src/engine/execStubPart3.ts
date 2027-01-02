import { takeUsingCard } from './usingCards';
import { payableEnergy } from './energyPayLimit';
import { askEffectUsePayment, canUseByEffect, cannotUseByEffect } from './effectUseGate';
import { isResonaType, isSigniCard } from '../utils/cardType';
import { askRevealPlusOneStub } from './revealPlusOne';
import { isDefeatPrevented } from './defeatPrevention';
import { fieldSigniStacks, placeUnderFieldSigni, placeUnderZone } from './cheerZoneView';
import type { AttackNegationWindow, PlayerState, TargetScope, Owner } from '../types';
import type {
  EffectAction, StubAction, BanishAction, TrashAction, AddToFieldAction, SequenceAction, AddToHandAction, TransferToDeckAction, AttachAcceAction, } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';
import { askLevelAs, levelChoicesOf, logCardLabel, logLooked, cannotLeaveFieldByEffect, clearForIdentityChange, isImmovableByEffect, signiZoneCardLabel, formatCostSlot, reservedSource, showOppHand, withAbilitySource, zoneAt } from './execUtils';
import { randomInt } from './rng';
import {
  done, handDiscardedMark, markSelfMoved, addLog, addPrivateLog, needsInteraction, ownerState, setOwnerState,
  removeFromField, moveFieldSigniUnder, fieldCandidates, kwCtxFor, selectOrInteract, canPayOptionalCost, selectOptionalCostEnergy, banishDestination, banishRedirectOpts,
  getCardNum, cardOf, shuffle, addToBeatZone,
  attachedToSigniCards, dropShadowedTargets, fieldLevelOf, unplaceableCardsFor,
  LRIG_BARRIER_CARD, SIGNI_BARRIER_CARD, HOLOGRAPH_TOKEN_CARD, addBarrierTokens,
  resolveOptionalCostSpec, canAffordOptionalCostSpec,
  isOwnTrashMoveLocked,
  matchesFilter,
  resolveHandCardPick, handCardPickLabel,
  fieldCandidatesByOwner, energyCandidatesForOwner, movableTrashCandidates, oppZoneMoveBlocked,
  signiZoneNonSigniCards, stripSigniZoneNonSigniCards, pluckSigniZoneNonSigniCard, lrigZoneTops,
  liveEffectsOf, recordEffectSpellUse, queueEffectSpellUse, declareQueuedSpellModes,
} from './execUtils';
import { withNonAbilityKeywords } from './abilityStamps';
import { withGrantedEffect } from './grantedStore';
import { gainedStub, collectMultiAcceLimits, bumpStack, collectForcePlaceFrontZones } from './effectEngine';
import { clearSigniMarks, swapSigniZones } from './signiZoneMove';
import { negateCoinAbility } from './coinAbilityNegation';
import { isCraftNum, lrigDeckCardsOf, pairedFaceBlocksSummon } from './resonaZone';
import { deployLimitBlockReason, deployLimitLogMessage, effectPlacementSource, type DeployBlockReason } from './deployLimit';

/** 🆕2026-12-05＝「出現条件を無視して場に出す」レゾナの配置の関所（レベル・リミット・体数・配置禁止）。 */
function resonaEffectDeployBlock(ctx: ExecCtx, cardNum: string): DeployBlockReason | null {
  return deployLimitBlockReason({
    placingState: ctx.ownerState, opponentState: ctx.otherState, cardNum,
    cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
    contCountCap: ctx.deployCountCapSelf, lrigLimit: ctx.lrigLimitSelf, isPlacingOwnerTurn: ctx.isOwnerTurn,
    placementSource: effectPlacementSource(ctx.sourceCardNum, ctx.cardMap), placementSourceCardNum: ctx.sourceCardNum,
  });
}
import { resonatorCopyFlags, resonatorPairCandidates, isResonatorPair } from './resonator';
import { acceCardsAt, cloneAcceSlots, countAcce, findAcceZone } from '../utils/acce';
import { applyInnocence } from './innocence';
import { canPlaceInSigniZone, isSigniZoneErased, openSigniZones, payZonePlacement } from '../screens/battle/gate/signiZoneBlock';
import { canFlipGrowTo, growForbidden } from '../screens/battle/play/growLogic';

export function execStubPart3(
  stub: StubAction,
  ctx: ExecCtx,
  exec: (action: EffectAction, ctx: ExecCtx) => ExecResult,
): ExecResult | null {
  const canAttachSelf = (host: string, zoneIdx: number): boolean => {
    const limit = ctx.effectsMap
      ? (collectMultiAcceLimits(ctx.ownerState, ctx.effectsMap, ctx.cardMap, ctx.otherState, ctx.isOwnerTurn ?? true).get(host) ?? 1)
      : 1;
    return acceCardsAt(ctx.ownerState.field, zoneIdx).length < limit;
  };
  // WDK07-E15: REVEAL_AND_PICK passes the picked deck card in
  // lastProcessedCards. Attach that exact card to the effect source itself.
  // 表示: この方法で公開したカードをこのシグニの【アクセ】にする
  if (stub.id === 'INTERNAL_ACCE_PICKED_TO_SELF') {
    const picked = ctx.lastProcessedCards?.[0];
    const host = ctx.sourceCardNum;
    if (!picked || !host) return done(addLog(ctx, '公開カードまたはアクセ先がないためアクセ化できない'));
    const zoneIdx = ctx.ownerState.field.signi.findIndex(stack => stack?.at(-1) === host);
    if (zoneIdx < 0) return done(addLog(ctx, '効果元シグニが場にいないためアクセ化できない'));
    if (!canAttachSelf(host, zoneIdx)) return done(addLog(ctx, '効果元シグニのアクセ上限に達している'));
    // 🆕2026-12-13（`WDK17-011-E1`）＝トラッシュから選んだカードも付ける（`stub.value === 'trash'`）。
    const fromTrashAPS = stub.value === 'trash';
    const zoneAPS = fromTrashAPS ? ctx.ownerState.trash : ctx.ownerState.deck;
    const deckIdx = zoneAPS.indexOf(picked);
    if (deckIdx < 0) return done(addLog(ctx, fromTrashAPS ? '選んだカードがトラッシュにないためアクセ化できない' : '公開カードがデッキにないためアクセ化できない'));

    const deck = [...zoneAPS];
    deck.splice(deckIdx, 1);
    const signiAcce = cloneAcceSlots(ctx.ownerState.field);
    signiAcce[zoneIdx] = [...acceCardsAt(ctx.ownerState.field, zoneIdx), picked];
    const ownerState = {
      ...ctx.ownerState,
      ...(fromTrashAPS ? { trash: deck } : { deck }),
      field: { ...ctx.ownerState.field, signi_acce: signiAcce },
      acce_just_done: host,
    };
    return done(addLog(
      { ...ctx, ownerState },
      `${ctx.cardMap.get(picked)?.CardName ?? picked}を${ctx.cardMap.get(host)?.CardName ?? host}にアクセ`,
    ));
  }
  // INTERNAL_ASK_ACCE_HOST / INTERNAL_ATTACH_ACCE_TO_HOST（§6.4 O-11・2026-08-16）＝
  // 「あなたのデッキから〈X〉のシグニ1枚を探して**それの【アクセ】にし**、デッキをシャッフルする」。
  // ⚠既存の `ATTACH_ACCE` は**アクセ元がエナ／手札のときしか**カードを抜けない（`applyDirectAction` が
  //   `energy`／`hand` からしか除去せず、デッキ由来だと「エナ/手札にない」で不発になる）。
  //   上の `INTERNAL_ACCE_PICKED_TO_SELF` は付け先が**効果元自身に固定**なので、
  //   「あなたの＜X＞のシグニ1体を対象とし〜それの【アクセ】にし」には使えない＝ホストを選ぶ版を置く。
  // 🔑ホスト選択は1枚ずつ。複数枚ピック時は `resumeSearch` が枚数ぶん展開する（【トラップ】設置と同じ形）。
  if (stub.id === 'INTERNAL_ASK_ACCE_HOST') {
    const cardAAH = typeof stub.value === 'string' ? stub.value : (ctx.lastProcessedCards?.[0] ?? null);
    if (!cardAAH) return done(addLog(ctx, 'アクセ設置：対象カードなし'));
    // 🆕🔴**§5.3 `O-355`（2026-09-13）＝`acceHostFilter.thisCardOnly` を先に剥がして候補を効果元だけに絞る。**
    //   原文「…シグニ１枚を**このシグニの**【アクセ】にする」（`WX17-033-E1`）は付け先を選ばせない。
    //   🔴**`matchesFilter` は `thisCardOnly` を黙って無視する**（`src/types/effects.ts` の同名フィールドの
    //     注記どおり＝`execAddToLife` も同じ理由で自前で剥がしている）＝渡すだけでは**自分の全シグニが候補**に
    //     なり、原文に無い選択肢が出る。⚠**無視される軸を渡して安心しない。**
    const { thisCardOnly: acceHostSelfAAH, ...acceHostRestAAH } = stub.acceHostFilter ?? {};
    const acceHostFilterAAH = Object.keys(acceHostRestAAH).length > 0 ? acceHostRestAAH : undefined;
    const hostsAAH = (ctx.ownerState.field.signi ?? []).flatMap((stack, i) => {
      const top = stack?.at(-1);
      if (!top) return [];
      if (!canAttachSelf(top, i)) return [];
      if (stub.targetsStored && !(ctx.storedTargetCards ?? []).includes(top)) return [];
      if (stub.fixedCardNums && !stub.fixedCardNums.includes(top)) return [];
      // 🆕2026-12-26＝「この」は効果元の1体だけ＝同名の別の1体を候補に出さない（旧＝番号で比べて2体とも出していた）。
      if (acceHostSelfAAH && top !== ctx.sourceCardNum) return [];
      if (acceHostFilterAAH && !matchesFilter(cardOf(ctx.cardMap, top), acceHostFilterAAH)) return [];
      return [top];
    });
    if (hostsAAH.length === 0) return done(addLog(ctx, 'アクセできるシグニがいない'));
    // 🆕2026-12-25＝付け先を先に宣言済み（`WXK10-074-E1`）＝選び直させない。
    if (stub.fixedCardNums) {
      return exec({ type: 'STUB', id: 'INTERNAL_ATTACH_ACCE_TO_HOST', value: cardAAH } as StubAction as EffectAction, { ...ctx, lastProcessedCards: [hostsAAH[0]] });
    }
    return needsInteraction(
      addLog(ctx, `${cardOf(ctx.cardMap, cardAAH)?.CardName ?? cardAAH}をどのシグニの【アクセ】にしますか？`), {
        // 🆕`acceHostOptional`＝「〜の【アクセ】にしてもよい」（`WD18-009-BURST`）。
        type: 'SELECT_TARGET', candidates: hostsAAH, count: 1, optional: stub.acceHostOptional === true, targetScope: 'self_field',
        thenAction: { type: 'STUB', id: 'INTERNAL_ATTACH_ACCE_TO_HOST', value: cardAAH } as StubAction as EffectAction,
      });
  }
  if (stub.id === 'INTERNAL_ATTACH_ACCE_TO_HOST') {
    const acceATH = typeof stub.value === 'string' ? stub.value : null;
    const hostATH = ctx.lastProcessedCards?.[0];
    if (!acceATH || !hostATH) return done(addLog(ctx, 'アクセ設置：対象が確定していない'));
    const zoneATH = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === hostATH);
    if (zoneATH < 0) return done(addLog(ctx, 'アクセ設置：ホストが場にいない'));
    const acceSlotsATH = cloneAcceSlots(ctx.ownerState.field);
    acceSlotsATH[zoneATH] = [...acceCardsAt(ctx.ownerState.field, zoneATH), acceATH];
    const newOwnerATH: PlayerState = {
      ...ctx.ownerState,
      // 元ゾーン（デッキ／手札／エナ）から抜く。どこにも無ければ何も抜かない（冪等）。
      deck: ctx.ownerState.deck.filter(c => c !== acceATH),
      hand: ctx.ownerState.hand.filter(c => c !== acceATH),
      energy: ctx.ownerState.energy.filter(c => c !== acceATH),
      trash: ctx.ownerState.trash.filter(c => c !== acceATH),
      field: { ...ctx.ownerState.field, signi_acce: acceSlotsATH },
      acce_just_done: hostATH,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerATH, lastProcessedCards: [acceATH] },
      `${cardOf(ctx.cardMap, acceATH)?.CardName ?? acceATH}を${cardOf(ctx.cardMap, hostATH)?.CardName ?? hostATH}の【アクセ】にした`));
  }
  if (stub.id === 'INTERNAL_RIDE_ON_APPLY') {
    // ⚠いま乗っているシグニは候補から外す（`RIDE_ON` と同じ＝乗り換え先だけ）。
    const ridingIROA = ctx.ownerState.lrig_riding_signi ?? [];
    const rideCandIROA = [0, 1, 2].flatMap(zi => {
      const top = ctx.ownerState.field.signi[zi]?.at(-1);
      if (!top || ridingIROA.includes(top)) return [];
      return ctx.cardMap.get(top)?.CardClass?.includes('乗機') ? [top] : [];
    });
    if (rideCandIROA.length === 0) return done(addLog(ctx, '乗機シグニなし'));
    const contIROA: StubAction = { type: 'STUB', id: 'RIDE_ON', value: 'apply' };
    const noopIROA: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return selectOrInteract(rideCandIROA, 1, false, 'self_field', noopIROA as EffectAction, contIROA as EffectAction, ctx);
  }
  // ライズ/スタック系（engine: ライズシステム未実装）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧「ライズ/スタック系（engine: ライズシステム未実装）」は **stale**
  //   ＝実体は `effectEngine.ts` の離場置換＋`BattleScreen`。ここはログのみ。
  // 表示: RISE_BANISH_SUBSTITUTE: 《ライズアイコン》を持つこのシグニがバニッシュされる場合、代わりにその下からカードをトラッシュに置いてもよい
  // 表示: RISE_LEAVE_DISCARD_STACK: 《ライズアイコン》を持つこのシグニが場を離れるとき、その下のカードをトラッシュに置く
  if (stub.id === 'RISE_BANISH_SUBSTITUTE' || stub.id === 'RISE_LEAVE_DISCARD_STACK'
      || stub.id === 'BANISH_SUBSTITUTE_RISE_STACK' || stub.id === 'RESONANCE_LEAVE_SELF_TRASH_SUBSTITUTE'
      || stub.id === 'COOKING_BANISH_SUBSTITUTE') {
    return done(addLog(ctx, `[ライズ/スタック: ${stub.id}]`));
  }
  // ENERGY_COLOR_SUBSTITUTE_赤_OR_青_TO_白: CONTINUOUS効果（effectEngine.collectEnergyColorSubsで動的計算）
  if (stub.id === 'ENERGY_COLOR_SUBSTITUTE_赤_OR_青_TO_白') {
    return done(addLog(ctx, 'effectEngineで動的処理中'));
  }
  // エナ代替系（effectEngine.collectEnergyTrashSubstituteInfoで動的計算）
  // 表示: ENERGY_COLOR_SUBSTITUTE_TRASH: エナコストを支払う代わりに、エナゾーンからカードをトラッシュに置いて支払う
  // 表示: ENERGY_SUBSTITUTE_TRASH_SIGNI: エナコストを支払う代わりに、エナゾーンからシグニをトラッシュに置いて支払う
  if (stub.id === 'ENERGY_COLOR_SUBSTITUTE_TRASH' || stub.id === 'ENERGY_SUBSTITUTE_TRASH_SIGNI'
      || stub.id === 'ENERGY_SUBSTITUTE_TRASH_KEY' || stub.id === 'ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI') {
    return done(ctx);   // 宣言だけ（支払いの画面が処理する）＝ログは書かない
  }
  // CLASS_CHANGE: シグニのクラスを一時変更
  // 🆕**§5.3 `O-60` 第18バッチ（2026-09-03）＝中身は payload（`classChange`）で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に**4本の regex**を当てて「得るクラス」「全体か」
  //   「色の限定」を決めていた＝**カード全文**なので、`＜([^＞]+)＞を得る` は**別の能力**の
  //   ＜＞を拾いうるし、色の regex は文をまたいで当たる（`WXEX2-06` は同じカードに
  //   「＜怪異＞のシグニ１体がアタックしたとき」が別の【自】として並ぶ）。
  // 🔴さらに旧実装は `declared_class` を**payload の有無に関係なく最優先**で読んでいたので、
  //   同じターンに別の効果がクラスを宣言していると「＜怪異＞を得る」が宣言クラスへ化けた。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝カード全文へフォールバックしない。
  if (stub.id === 'CLASS_CHANGE') {
    const specCC = stub.classChange;
    if (!specCC) return done(addLog(ctx, 'クラス変更：内容が無いため何もしない'));
    const newClass = specCC.fromDeclared ? ctx.ownerState.declared_class : specCC.newClass;
    if (!newClass) return done(addLog(ctx, 'クラス変更先不明'));
    // 「〈所有者〉のすべての〈色〉のシグニは」→ 対象選択なし（全員適用）
    if (specCC.all) {
      const allOwnerCC = specCC.all.owner === 'opponent' ? ctx.otherState : ctx.ownerState;
      const reqColors = specCC.all.colors ?? [];
      const targets = fieldSigniStacks(allOwnerCC)
        .map(stack => stack?.at(-1))
        .filter((cn): cn is string => {
          if (!cn || isImmovableByEffect(cn, ctx)) return false;
          if (reqColors.length === 0) return true;
          const c = ctx.cardMap.get(cn);
          return reqColors.some(col => (c?.Color ?? '').includes(col));
        });
      if (targets.length === 0) return done(addLog(ctx, 'クラス変更対象なし'));
      const overridesCC = { ...(allOwnerCC.card_class_overrides ?? {}) };
      for (const cn of targets) overridesCC[cn] = newClass;
      const nextOwnerCC: PlayerState = { ...allOwnerCC, card_class_overrides: overridesCC };
      const ctxAllCC = specCC.all.owner === 'opponent'
        ? { ...ctx, otherState: nextOwnerCC }
        : { ...ctx, ownerState: nextOwnerCC };
      return done(addLog(ctxAllCC, `${targets.length}体のシグニのクラスを＜${newClass}＞に変更`));
    }
    // 🆕2026-12-13（`WX25-P1-058-E1`）＝宣言した対象（`targetsStored`＝支払いを跨ぐと `fixedCardNums` に焼かれる）。
    //   宣言した対象がもう場にいなければ何もしない（選び直さない）。
    const declaredCC = stub.fixedCardNums ?? (stub.targetsStored ? ctx.storedTargetCards : undefined);
    if (declaredCC) {
      const onFieldCC = declaredCC.find(cn => fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn) || fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn));
      if (!onFieldCC) return done(addLog(ctx, 'クラス変更：宣言した対象が場にいない'));
    }
    // lastProcessedCards に対象シグニがある場合（SEQUENCE内のターゲット選択後）
    const targetFromContext = (declaredCC ?? ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn) ||
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn)
    );
    // 🔴2026-12-26（公式FAQ `WXEX2-06`）＝「効果を受けない」シグニはクラスなどカードの情報も変えられない。
    if (targetFromContext && isImmovableByEffect(targetFromContext, ctx)) return done(addLog(ctx, `${cardOf(ctx.cardMap, targetFromContext)?.CardName ?? targetFromContext}は効果を受けない`));
    if (targetFromContext) {
      const inOwnCC2 = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === targetFromContext);
      if (inOwnCC2) {
        const ovCC2 = { ...(ctx.ownerState.card_class_overrides ?? {}), [targetFromContext]: newClass };
        return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, card_class_overrides: ovCC2 } },
          `${ctx.cardMap.get(targetFromContext)?.CardName ?? targetFromContext}のクラスを＜${newClass}＞に変更`));
      }
      const ovCC2Op = { ...(ctx.otherState.card_class_overrides ?? {}), [targetFromContext]: newClass };
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, card_class_overrides: ovCC2Op } },
        `${ctx.cardMap.get(targetFromContext)?.CardName ?? targetFromContext}のクラスを＜${newClass}＞に変更`));
    }
    // 対象選択（1体）
    const allSigniCC = dropShadowedTargets([
      ...fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1)).filter((c): c is string => !!c),
      ...fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string => !!c),
    ], 'both_field', ctx);
    if (allSigniCC.length === 0) return done(addLog(ctx, 'クラス変更対象なし'));
    const changeClassStub: StubAction = { type: 'STUB', id: 'INTERNAL_APPLY_CLASS_CHANGE', value: newClass };
    return needsInteraction(addLog(ctx, `クラスを＜${newClass}＞に変更する対象を選択`), {
      type: 'SELECT_TARGET', candidates: allSigniCC, count: 1, optional: false,
      targetScope: 'both_field', thenAction: changeClassStub as EffectAction,
    });
  }
  // INTERNAL_APPLY_CLASS_CHANGE: 選択シグニのクラスを変更
  if (stub.id === 'INTERNAL_APPLY_CLASS_CHANGE') {
    const targetCnIACC = ctx.lastProcessedCards?.[0];
    const newClassIACC = typeof stub.value === 'string' ? stub.value : '';
    if (!targetCnIACC || !newClassIACC) return done(addLog(ctx, 'クラス変更適用失敗'));
    if (isImmovableByEffect(targetCnIACC, ctx)) return done(addLog(ctx, `${cardOf(ctx.cardMap, targetCnIACC)?.CardName ?? targetCnIACC}は効果を受けない`));
    // 自分・相手どちらのフィールドかを判断
    const inOwnIACC = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === targetCnIACC);
    if (inOwnIACC) {
      const overridesIACC = { ...(ctx.ownerState.card_class_overrides ?? {}), [targetCnIACC]: newClassIACC };
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, card_class_overrides: overridesIACC } },
        `${ctx.cardMap.get(targetCnIACC)?.CardName ?? targetCnIACC}のクラスを＜${newClassIACC}＞に変更`));
    }
    const overridesIACCOp = { ...(ctx.otherState.card_class_overrides ?? {}), [targetCnIACC]: newClassIACC };
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, card_class_overrides: overridesIACCOp } },
      `${ctx.cardMap.get(targetCnIACC)?.CardName ?? targetCnIACC}のクラスを＜${newClassIACC}＞に変更`));
  }
  // LOSE_COLOR_ALL_ZONES: CONTINUOUS効果（effectEngine.collectColorlessOverridesで動的計算）
  if (stub.id === 'LOSE_COLOR_ALL_ZONES') {
    return done(addLog(ctx, 'effectEngineで動的処理中'));
  }
  // CHANGE_SIGNI_COLOR: 対象シグニの色を指定色に変更（ターン終了時まで）
  if (stub.id === 'CHANGE_SIGNI_COLOR') {
    // 2026-12-26（公式FAQ `WXEX2-06`）＝「効果を受けない」シグニは色も変わらない。
    const immuneCSC = ctx.lastProcessedCards?.[0];
    if (immuneCSC && isImmovableByEffect(immuneCSC, ctx)) return done(addLog(ctx, `${cardOf(ctx.cardMap, immuneCSC)?.CardName ?? immuneCSC}は効果を受けない`));
    // value がある場合：SELECT_TARGET の後処理（対象 = lastProcessedCards[0]）
    if (typeof stub.value === 'string' && ctx.lastProcessedCards?.length) {
      const targetCSC2 = ctx.lastProcessedCards[0];
      const newColorCSC2 = stub.value as string;
      const overridesCSC2 = { ...(ctx.otherState.signi_color_overrides ?? {}), [targetCSC2]: newColorCSC2 };
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, signi_color_overrides: overridesCSC2 } },
        `${ctx.cardMap.get(targetCSC2)?.CardName ?? targetCSC2}の色を${newColorCSC2}に変更`));
    }
    // 🆕**変更先の色と対象の絞り込みは payload（`changeSigniColor`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
    // 🔴旧実装は `EffectText + BurstText`（**カード全文**）へ2本の regex を当てており、`WX25-P3-111` は
    //   【起】にも「パワー5000以下のシグニ」があるので**別の能力の絞り込みを掴みうる**形だった。
    // ⚠**payload が無ければ何もしない**（fail-closed）。
    const specCSC = stub.changeSigniColor;
    if (!specCSC) return done(addLog(ctx, '変更先色なし（未指定）'));
    const newColorCSC = specCSC.color;
    const oppSigniCSC = fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((c): c is string =>
      !!c && (!specCSC.filter || matchesFilter(cardOf(ctx.cardMap, c), specCSC.filter)));
    if (oppSigniCSC.length === 0) return done(addLog(ctx, '相手シグニなし'));
    const targetCSC = ctx.lastProcessedCards?.[0];
    if (targetCSC && oppSigniCSC.includes(targetCSC)) {
      const overridesCSC = { ...(ctx.otherState.signi_color_overrides ?? {}), [targetCSC]: newColorCSC };
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, signi_color_overrides: overridesCSC } },
        `${ctx.cardMap.get(targetCSC)?.CardName ?? targetCSC}の色を${newColorCSC}に変更`));
    }
    // 対象選択
    const applyCSC: StubAction = { type: 'STUB', id: 'CHANGE_SIGNI_COLOR', value: newColorCSC };
    return selectOrInteract(oppSigniCSC, 1, false, 'opp_field', applyCSC as EffectAction, undefined, ctx);
  }
  // カード属性変更系（engine: 属性変更システム未実装）
  // SIGNI_LOSE_COLOR: 対戦相手のシグニ1体が色を失う（ターン終了時まで）
  if (stub.id === 'SIGNI_LOSE_COLOR') {
    const targetSLC = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn),
    );
    if (targetSLC && isImmovableByEffect(targetSLC, ctx)) return done(addLog(ctx, `${cardOf(ctx.cardMap, targetSLC)?.CardName ?? targetSLC}は効果を受けない`));
    if (targetSLC) {
      const oppOverridesSLC = { ...(ctx.otherState.signi_color_overrides ?? {}), [targetSLC]: '無' };
      return done(addLog({ ...ctx, otherState: { ...ctx.otherState, signi_color_overrides: oppOverridesSLC } },
        `${ctx.cardMap.get(targetSLC)?.CardName ?? targetSLC}が色を失う`));
    }
    const oppCandsSLC = dropShadowedTargets(fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn), 'opp_field', ctx);
    if (oppCandsSLC.length === 0) return done(addLog(ctx, '相手シグニなし'));
    const applySLC: StubAction = { type: 'STUB', id: 'SIGNI_LOSE_COLOR' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: oppCandsSLC, count: 1, optional: false,
      targetScope: 'opp_field', thenAction: applySLC as EffectAction,
    });
  }
  // COPY_SIGNI: 自フィールドシグニ1体をトラッシュのシグニと同じカードにする（ターン終了時まで）
  if (stub.id === 'COPY_SIGNI') {
    const fieldSigniCS = fieldSigniStacks(ctx.ownerState)
      .map(stack => stack?.at(-1))
      .filter((cn): cn is string => !!cn);
    const trashSigniCS = ctx.ownerState.trash.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
    // Phase 1: lastProcessedCards にフィールドシグニがなければ選択
    const fieldTargetCS = (ctx.lastProcessedCards ?? []).find(cn => fieldSigniCS.includes(cn));
    if (!fieldTargetCS) {
      if (fieldSigniCS.length === 0) return done(addLog(ctx, 'コピー対象なし（自シグニなし）'));
      const noopCS: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      const contCS: StubAction = { type: 'STUB', id: 'COPY_SIGNI' };
      return needsInteraction(addLog(ctx, 'コピーするシグニを選択（フィールドから）'), {
        type: 'SELECT_TARGET', candidates: fieldSigniCS, count: 1, optional: false,
        targetScope: 'self_field', thenAction: noopCS as EffectAction, continuation: contCS as EffectAction,
      });
    }
    // Phase 2: トラッシュシグニを選択（コピー元）
    if (trashSigniCS.length === 0) return done(addLog(ctx, 'コピー元なし（トラッシュにシグニなし）'));
    const noopCS2: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    const contCS2: StubAction = { type: 'STUB', id: 'INTERNAL_COPY_SIGNI_APPLY', value: fieldTargetCS };
    return needsInteraction(addLog(ctx, 'コピー元シグニを選択（トラッシュから）'), {
      type: 'SELECT_TARGET', candidates: trashSigniCS, count: 1, optional: false,
      targetScope: 'self_trash', thenAction: noopCS2 as EffectAction, continuation: contCS2 as EffectAction,
    });
  }
  // INTERNAL_COPY_SIGNI_APPLY: card_identity_overrides_this_turn を設定してコピーを適用
  if (stub.id === 'INTERNAL_COPY_SIGNI_APPLY') {
    const fieldNumICSA = typeof stub.value === 'string' ? stub.value : '';
    const trashNumICSA = (ctx.lastProcessedCards ?? [])[0];
    if (!fieldNumICSA || !trashNumICSA) return done(addLog(ctx, 'コピー適用失敗'));
    // 🔴2026-12-22＝旧は期限の無い `card_identity_overrides` へ書いていた＝ターンが終わっても元に戻らなかった（`COPY_CARD` も同じ）。
    const overridesICSA = { ...(ctx.ownerState.card_identity_overrides_this_turn ?? {}), [fieldNumICSA]: trashNumICSA };
    const newOwnerICSA: PlayerState = { ...clearForIdentityChange(ctx.ownerState, [fieldNumICSA]), card_identity_overrides_this_turn: overridesICSA };
    const fieldName = ctx.cardMap.get(fieldNumICSA)?.CardName ?? fieldNumICSA;
    const trashName = ctx.cardMap.get(trashNumICSA)?.CardName ?? trashNumICSA;
    return done(addLog({ ...ctx, ownerState: newOwnerICSA },
      `${fieldName}が${trashName}と同じカードになる（ターン終了時まで）`));
  }
  // ALL_CLASS: CONTINUOUS→effectEngine.collectAllClassSigniで動的処理済み
  // 表示: このシグニはすべてのクラスを持つ
  if (stub.id === 'ALL_CLASS') return done(addLog(ctx, 'effectEngineで処理'));
  // ALL_COLOR: CONTINUOUS→effectEngine.collectAllColorSigniで動的処理済み
  // 表示: このシグニはすべての色を得る
  if (stub.id === 'ALL_COLOR') return done(addLog(ctx, 'effectEngineで処理'));
  // ALL_ZONE_BLACK: CONTINUOUS→effectEngine.collectAllZoneBlackCardNumsで動的処理済み
  // 表示: このシグニはすべての領域で黒でもある
  if (stub.id === 'ALL_ZONE_BLACK') return done(addLog(ctx, 'effectEngineで処理'));
  // ALL_CARDS_COLOR_CHANGE_BLACK: CONTINUOUS→effectEngine.hasAllCardsColorBlackで動的処理済み
  // 表示: あなたのすべてのカードは黒でもある
  if (stub.id === 'ALL_CARDS_COLOR_CHANGE_BLACK') return done(addLog(ctx, 'effectEngineで処理'));
  // ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE: ゲーム全体ルリグタイプ付与（effectEngine lrig_gained_types参照）
  // 🆕**ルリグタイプは payload（`gainedLrigType`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  // ⚠**据置**＝原文は「**すべての**場にあるセンタールリグ」だが engine は**自分側にしか積まない**
  //   （`lrig_gained_types` は `PlayerState` ごと）。両者化は別項目（`O-60` 登録票に記録）。
  if (stub.id === 'ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE') {
    const typeName = stub.gainedLrigType;
    if (!typeName) return done(addLog(ctx, 'タイプ名なし（未指定）'));
    const current = ctx.ownerState.lrig_gained_types ?? [];
    if (current.includes(typeName)) return done(addLog(ctx, `＜${typeName}＞は既に得ている`));
    const newOwnerACLGTGW: PlayerState = { ...ctx.ownerState, lrig_gained_types: [...current, typeName] };
    return done(addLog({ ...ctx, ownerState: newOwnerACLGTGW }, `このゲーム：全センタールリグが＜${typeName}＞を追加で得る`));
  }
  // CHANGE_BASE_LEVEL: このシグニの基本レベルを1～3にしてもよい（ターン終了まで）
  if (stub.id === 'CHANGE_BASE_LEVEL') {
    const srcCBL = ctx.sourceCardNum;
    if (!srcCBL) return done(addLog(ctx, 'ソースなし'));
    if (typeof stub.value === 'number') {
      const newOvCBL = { ...(ctx.ownerState.attack_phase_level_overrides ?? {}), [srcCBL]: stub.value as number };
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, attack_phase_level_overrides: newOvCBL } },
        `${ctx.cardMap.get(srcCBL)?.CardName ?? srcCBL}の基本レベルを${stub.value}に変更`));
    }
    const optsCBL = [1,2,3].map(lv => ({
      id: `lv_${lv}`, label: `レベル${lv}にする`,
      action: ({ type: 'STUB', id: 'CHANGE_BASE_LEVEL', value: lv } as StubAction) as EffectAction,
      available: true,
    }));
    optsCBL.push({ id: 'skip', label: 'スキップ',
      action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction, available: true });
    return needsInteraction(addLog(ctx, '基本レベルを変更してもよい（1～3）'), {
      type: 'CHOOSE', options: optsCBL, count: 1,
    });
  }
  // 🏁**§5.3 `O-331`（2026-09-12）＝`CHANGE_BASE_LEVEL_UNTIL_NEXT_TURN` のハンドラは撤去した。**
  //   `SET_BASE_LEVEL{until:'UNTIL_NEXT_OWN_TURN_END'}` へ typed 化し、parser の生成元も無くなった。
  // 🔴撤去した理由＝このハンドラは書き先が `attack_phase_level_overrides`（turn-end で消える）で、
  //   原文「**次のあなたの**ターンのターン終了時まで」より**1ターン短かった**（`O-186` と同じ形の過小）。
  // COPY_CARD: このシグニはlastProcessed[0]のカードと同じになる（card_identity_overrides_this_turn・`copyKeepLevel` があればレベルだけ固定）
  // 表示: ターン終了時まで、このシグニは対象にしたカードと同じカードになる
  if (stub.id === 'COPY_CARD') {
    const srcCC = ctx.sourceCardNum;
    // 🆕**§5.3 `O-220` 第6バッチ（2026-09-02）＝任意コストの前に宣言した対象を先に読む。**
    // 🔴`lastProcessedCards` は**支払いで上書きされる**ので、
    //   「〈シグニ〉１体を**対象とし**、〈任意コスト〉して**もよい**。**そうした場合**〜**それと**同じカードに
    //   なる」（`WX21-034-E1`）はここまで来ても常に空＝**無言 no-op** だった（対象宣言ごと落ちていた）。
    const targetCC = stub.fixedCardNums?.[0]
      ?? (stub.targetsStored ? ctx.storedTargetCards?.[0] : undefined)
      ?? ctx.lastProcessedCards?.[0];
    if (!srcCC || !targetCC) return done(addLog(ctx, 'ソースまたはコピー元なし'));
    const overridesCC2 = { ...(ctx.ownerState.card_identity_overrides_this_turn ?? {}), [srcCC]: targetCC };
    const clearedCC2 = clearForIdentityChange(ctx.ownerState, [srcCC]);
    const newOwnerCC2: PlayerState = {
      ...clearedCC2, card_identity_overrides_this_turn: overridesCC2,
      // 「レベル２であることを除き、それと同じカードになる」（`WX21-034-E1`）。
      ...(stub.copyKeepLevel !== undefined
        ? { attack_phase_level_overrides: { ...(clearedCC2.attack_phase_level_overrides ?? {}), [srcCC]: stub.copyKeepLevel } } : {}),
    };
    return done(addLog({ ...ctx, ownerState: newOwnerCC2 },
      `${ctx.cardMap.get(srcCC)?.CardName ?? srcCC}が${ctx.cardMap.get(targetCC)?.CardName ?? targetCC}のコピーになる`));
  }
  // DECK_SIGNI_LEVEL_OVERRIDE_ALL: 「このターン、あなたのデッキにある**シグニ**のレベルはNになる」
  // （クラス指定なし＝全シグニ・`WXK07-034-E1`①・§6.4 O-34(c)）。
  // ⚠クラス版（下の `DECK_SIGNI_LEVEL_OVERRIDE`）とは**同じ state フィールドを共有**する＝
  //   `class:'*'` が「全シグニ」の目印。読み手は `deckSigniOverrideLevel` の1点。
  if (stub.id === 'DECK_SIGNI_LEVEL_OVERRIDE_ALL') {
    const levelDSLOA = typeof stub.value === 'number' ? stub.value : 4;
    const newOwnerDSLOA: PlayerState = { ...ctx.ownerState, deck_signi_level_override: { class: '*', level: levelDSLOA } };
    return done(addLog({ ...ctx, ownerState: newOwnerDSLOA },
      `このターン、デッキ内のシグニのレベルをLv${levelDSLOA}として扱う`));
  }
  // DECK_SIGNI_LEVEL_OVERRIDE: デッキ内指定クラスのシグニレベルをN扱い（このターン）
  // 🆕**クラスとレベルは payload（`deckSigniLevelOverride`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
  // 🔴旧実装は `EffectText` を読み、外れると **`'宇宙'` / レベル4 の焼き込み**へ落ちていた
  //   （＝原文と無関係なクラスのレベルを書き換える）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'DECK_SIGNI_LEVEL_OVERRIDE') {
    const specDSLO = stub.deckSigniLevelOverride;
    if (!specDSLO) return done(addLog(ctx, 'クラス／レベルなし（未指定）'));
    const targetClassDSLO = specDSLO.story;
    const levelDSLO = specDSLO.level;
    const newOwnerDSLO: PlayerState = { ...ctx.ownerState, deck_signi_level_override: { class: targetClassDSLO, level: levelDSLO, ...(specDSLO.optional ? { optional: true } : {}) } };
    return done(addLog({ ...ctx, ownerState: newOwnerDSLO }, `このターン、デッキにある＜${targetClassDSLO}＞のシグニはレベル${levelDSLO}${specDSLO.optional ? 'として扱ってもよい' : 'になる'}`));
  }
  // LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT: このカード自身のレベル参照をLv4として扱う（デッキ/手札/トラッシュ在中）
  if (stub.id === 'LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT') {
    return done(addLog(ctx, 'effectEngineで処理'));
  }
  if (stub.id === 'DYNAMIC_LEVEL_BY_ENERGY'
      || stub.id === 'LEVEL_REFERENCE_OVERRIDE'
      || stub.id === 'CENTER_LRIG_COLOR_CHANGE_BLACK'
      || stub.id === 'INHERIT_OPP_LRIG_TYPE' || stub.id === 'INHERIT_UNDER_SIGNI_COLOR') {
    return done(addLog(ctx, `[属性変更: ${stub.id}]`));
  }
  // SIGNI_GAIN_ONE_LRIG_COLOR: このシグニがルリグの色を1つ得る（ターン終了時まで）
  // 表示: このシグニは、あなたのルリグ（アシストルリグを含む）1体が持つ色1つを得る（ターン終了時まで）
  if (stub.id === 'SIGNI_GAIN_ONE_LRIG_COLOR') {
    const srcSGOLC = ctx.sourceCardNum;
    if (!srcSGOLC) return done(addLog(ctx, 'ソースなし'));
    // 🆕§5.3 `O-557`（2026-12-02）＝原文「あなたの**ルリグ**１体を対象とし、このシグニはそれが持つ色１つを得る」
    //   （`WXDi-P03-074-E2`）＝センター＋アシストのどれか1体の、持つ色のうち1つ。旧＝センターの1色目に固定。
    //   🔑選べる結果は「場のルリグが持つ色の和集合から1色」と同じ＝色で選ばせる（ルリグと色の2段にしない）。
    //   ⚠「無」は色ではない（`O-555`(g) と同じ規約）。
    const pickedSGOLC = (stub as unknown as { pickedColor?: string }).pickedColor;
    const colorsSGOLC = [...new Set(lrigZoneTops(ctx.ownerState.field)
      .flatMap(n => n ? [...((ctx.cardMap.get(n) ?? cardOf(ctx.cardMap, n))?.Color ?? '')] : [])
      .filter(c => '白赤青緑黒'.includes(c)))];
    if (colorsSGOLC.length === 0) return done(addLog(ctx, 'ルリグ色不明'));
    if (!pickedSGOLC && colorsSGOLC.length > 1) {
      return needsInteraction(addLog(ctx, 'このシグニが得る色を選ぶ（あなたのルリグが持つ色）'), {
        type: 'CHOOSE', count: 1,
        options: colorsSGOLC.map(c => ({ id: `color_${c}`, label: c, available: true,
          action: { type: 'STUB', id: stub.id, pickedColor: c } as unknown as EffectAction })),
      });
    }
    const lrigColorSGOLC = pickedSGOLC && colorsSGOLC.includes(pickedSGOLC) ? pickedSGOLC : colorsSGOLC[0];
    const origCardSGOLC = ctx.cardMap.get(srcSGOLC);
    const origColorSGOLC = origCardSGOLC?.Color ?? '無';
    const newColorSGOLC = origColorSGOLC.includes(lrigColorSGOLC) ? origColorSGOLC : origColorSGOLC + lrigColorSGOLC;
    const overridesSGOLC = { ...(ctx.ownerState.signi_color_overrides ?? {}), [srcSGOLC]: newColorSGOLC };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, signi_color_overrides: overridesSGOLC } },
      `${origCardSGOLC?.CardName ?? srcSGOLC}が${lrigColorSGOLC}を得る`));
  }
  // STACK_ALL_LRIG_UNDER: ルリグトラッシュ全ルリグをこのカードの下に置く
  if (stub.id === 'STACK_ALL_LRIG_UNDER') {
    const lrigTrashSALU = ctx.ownerState.lrig_trash ?? [];
    if (lrigTrashSALU.length === 0) return done(addLog(ctx, 'ルリグトラッシュなし'));
    const newLrigStack = [...lrigTrashSALU, ...ctx.ownerState.field.lrig];
    const newOwnerSALU: PlayerState = {
      ...ctx.ownerState,
      lrig_trash: [],
      field: { ...ctx.ownerState.field, lrig: newLrigStack },
    };
    return done(addLog({ ...ctx, ownerState: newOwnerSALU },
      `ルリグトラッシュ${lrigTrashSALU.length}枚をルリグスタック下に配置`));
  }
  // LRIG_RIDE_SIGNI: センタールリグがすべての乗機シグニに乗る（ドライブ状態）
  if (stub.id === 'LRIG_RIDE_SIGNI') {
    const ridingAllLRS = [0, 1, 2].flatMap(zi => {
      const top = ctx.ownerState.field.signi[zi]?.at(-1);
      if (!top) return [];
      return ctx.cardMap.get(top)?.CardClass?.includes('乗機') ? [top] : [];
    });
    if (ridingAllLRS.length === 0) return done(addLog(ctx, '乗機シグニなし'));
    const newlyDriveLRS = ridingAllLRS.filter(cn => !(ctx.ownerState.lrig_riding_signi ?? []).includes(cn));
    const newOwnerLRS = { ...ctx.ownerState, lrig_riding_signi: ridingAllLRS,
      ...(newlyDriveLRS.length ? { drive_became_just: [...(ctx.ownerState.drive_became_just ?? []), ...newlyDriveLRS] } : {}) };
    return done(addLog({ ...ctx, ownerState: newOwnerLRS },
      `ルリグが${ridingAllLRS.length}体の乗機シグニに乗る（ドライブ状態）`));
  }
  // CENTER_LRIG_RIDES_ON_SIGNI: センタールリグが選択した1体の乗機シグニに乗る（乗り換え可）
  if (stub.id === 'CENTER_LRIG_RIDES_ON_SIGNI') {
    const selectedCLR = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn));
    if (selectedCLR) {
      const newlyDriveCLR = (ctx.ownerState.lrig_riding_signi ?? []).includes(selectedCLR) ? [] : [selectedCLR];
      const newOwnerCLR = { ...ctx.ownerState, lrig_riding_signi: [selectedCLR],
        ...(newlyDriveCLR.length ? { drive_became_just: [...(ctx.ownerState.drive_became_just ?? []), ...newlyDriveCLR] } : {}) };
      return done(addLog({ ...ctx, ownerState: newOwnerCLR },
        `ルリグが${ctx.cardMap.get(selectedCLR)?.CardName ?? selectedCLR}に乗る（ドライブ状態）`));
    }
    const rideCandCLR = [0, 1, 2].flatMap(zi => {
      const top = ctx.ownerState.field.signi[zi]?.at(-1);
      if (!top) return [];
      return ctx.cardMap.get(top)?.CardClass?.includes('乗機') ? [top] : [];
    });
    if (rideCandCLR.length === 0) return done(addLog(ctx, '乗機シグニなし'));
    const contCLR: StubAction = { type: 'STUB', id: 'CENTER_LRIG_RIDES_ON_SIGNI' };
    const noopCLR: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return selectOrInteract(rideCandCLR, 1, false, 'self_field', noopCLR as EffectAction, contCLR as EffectAction, ctx);
  }
  // CENTER_LRIG_DISMOUNT: センタールリグがすべての乗機シグニから降りる（ドライブ解除・任意）
  if (stub.id === 'CENTER_LRIG_DISMOUNT') {
    if (!ctx.ownerState.lrig_riding_signi?.length) {
      return done(addLog(ctx, 'ドライブ状態ではない'));
    }
    const dismountOpt: StubAction = { type: 'STUB', id: 'INTERNAL_DISMOUNT_DO' };
    const skipOpt: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, 'センタールリグが乗機シグニから降りますか？'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'dismount', label: '降りる（ドライブ解除）', action: dismountOpt as EffectAction, available: true },
        { id: 'stay',     label: 'そのまま',              action: skipOpt as EffectAction,     available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_DISMOUNT_DO') {
    const newOwnerDM = { ...ctx.ownerState, lrig_riding_signi: [] };
    return done(addLog({ ...ctx, ownerState: newOwnerDM }, 'センタールリグが降りた（ドライブ解除）'));
  }
  // ルリグシステム（未実装残）
  if (stub.id === 'LRIG_GAIN_ABILITY' || stub.id === 'LRIG_ALL_NAMES'
      || stub.id === 'GAIN_ADDITIONAL_LRIG_TYPE' || stub.id === 'GAIN_LRIG_COLOR') {
    return done(addLog(ctx, `[ルリグシステム: ${stub.id}]`));
  }
  // ドロー枚数制限（次のターン）
  // 🆕**上限は payload（`drawLimit`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
  // 🔴旧実装は **カード全文**へ `/合計(\d+)枚までしか引けない/` を当てていた＝`WXK06-004` は
  //   同じカードに「シグニを２体までしか場に出すことができない」等の別上限が並ぶ形だった。
  // ⚠**payload が無ければ制限を張らない**（fail-closed）＝旧既定 1 は「原文を読まずに1枚へ絞る」過剰実行。
  if (stub.id === 'LIMIT_OPP_DRAW_COUNT') {
    const limitVal = stub.drawLimit;
    if (limitVal === undefined) return done(addLog(ctx, '上限なし（未指定）'));
    const newOtherLODC: PlayerState = { ...ctx.otherState, draw_limit: limitVal };
    return done(addLog({ ...ctx, otherState: newOtherLODC }, `対戦相手の次ターンのドロー上限${limitVal}枚に制限`));
  }
  // 手札上限増加（CONTINUOUS：シグニがフィールドにある間）
  // HAND_SIZE_INCREASE: 手札上限を増やす / REDUCE_OPP_HAND_LIMIT: 相手の手札上限を減らす
  // 🆕**§5.3 `O-60` 第19バッチ（2026-09-03）＝ここは【常】の宣言型。state を書かない。**
  // 🔴旧実装は `EffectText + BurstText` を3本の regex で読んで `PlayerState.hand_limit` へ
  //   絶対値を書いていたが、**`hand_limit` を読む地点は engine にも UI にも1つも無かった**（真no-op）。
  //   実際に効くのは `effectEngine.collectHandLimits`（CONTINUOUS 走査・payload を読む）だけ。
  // ⚠**ACTIVATED 経路の `WX25-P2-005-E1`（このゲームの間〜）は `GAIN_ABILITY_THIS_GAME` が
  //   `game_hand_size_bonus` を積む**ので、ここで足すと**二重に増える**。書かないのが正しい。
  if (stub.id === 'HAND_SIZE_INCREASE' || stub.id === 'REDUCE_OPP_HAND_LIMIT') {
    // ⚠ログは利用者向けの日本語（旧＝内部の関数名と STUB id がそのまま対戦ログに出ていた・2026-10-21 自己対戦のログで発見）。
    return done(addLog(ctx, stub.id === 'HAND_SIZE_INCREASE' ? '手札上限が増える' : '対戦相手の手札上限が減る'));
  }
  // ライフバースト特殊（engine: 発動システム改修必要）
  // LIFE_BURST_DOUBLE: 「次に」ありは1回消費、無しはこのターン中の全ライフバーストを2回発動する。
  if (stub.id === 'LIFE_BURST_DOUBLE') {
    const onceOnlyLBD = stub.lifeBurstOnceOnly === true;
    const newOwnerLBD: PlayerState = onceOnlyLBD
      ? { ...ctx.ownerState, life_burst_double_next: true }
      : { ...ctx.ownerState, life_burst_double_this_turn: true };
    return done(addLog({ ...ctx, ownerState: newOwnerLBD },
      onceOnlyLBD ? 'このターン次のライフバーストは2回発動する' : 'このターンすべてのライフバーストは2回発動する'));
  }
  // TRIGGER_LIFE_BURST: 見た／公開したカードをチェックゾーンに置き、そのライフバーストを発動する。
  // 🆕§5.3 `O-570`（2026-12-03）＝①見たカードが2枚以上なら1枚を選ばせる（`WXEX1-11-E2`「２枚見る。その中から１枚を〜」）
  //   ②`check_by_effect` に印を付ける＝ライフバーストの処理側（`performLifeBurstResponse`）が**クラッシュとして扱わない**
  //   （クラッシュ時の【自】・置換を動かさない／行き先は自分の札ならエナ、相手の札なら持ち主のトラッシュ＝`checkByEffect.ts`）。
  // 表示: この方法で処理したカードをチェックゾーンに置き、その【ライフバースト】を発動する
  if (stub.id === 'TRIGGER_LIFE_BURST') {
    const seenTLB = (ctx.lastProcessedCards ?? []).filter(n => !!ctx.cardMap.get(n)?.BurstText);
    // 🆕2026-12-23（公式FAQ `WX06-033`）＝1枚多く公開した2枚は、【ライフバースト】を持つものをすべて発動する。
    const pairTLB = ctx.ownerState.reveal_plus_pair_this_turn;
    if (stub.value !== 'picked' && pairTLB?.length === 2 && pairTLB.every(n => ctx.lastProcessedCards?.includes(n))) {
      const lbTLB = pairTLB.filter(n => { const b = cardOf(ctx.cardMap, n)?.BurstText; return !!b && b !== '-'; });
      let cur: ExecCtx = ctx;
      for (const n of lbTLB) {
        const r = execStubPart3({ ...stub, value: 'picked' }, { ...cur, lastProcessedCards: [n] }, exec);
        if (r) cur = { ...cur, ownerState: r.ownerState, otherState: r.otherState, logs: r.logs };
      }
      return done(lbTLB.length ? cur : addLog(cur, '公開したカードは【ライフバースト】を持たない'));
    }
    if (stub.value !== 'picked' && seenTLB.length > 1) {
      const fromOppLifeTLB = seenTLB.every(n => ctx.otherState.life_cloth.includes(n));
      return needsInteraction(addLog(ctx, 'チェックゾーンに置くカードを１枚選択'), {
        type: 'SELECT_TARGET', candidates: seenTLB, count: 1, optional: false,
        targetScope: fromOppLifeTLB ? 'opp_life' : 'self_hand',
        thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT', pickVerb: 'チェックゾーンに置く' } as EffectAction,
        continuation: { type: 'STUB', id: 'TRIGGER_LIFE_BURST', value: 'picked' } as EffectAction,
      });
    }
    const cardTLB = ctx.lastProcessedCards?.[0];   // 🔴2026-12-26＝見たカードが無ければ何も置かない（旧＝効果元のルリグ自身をチェックゾーンに置いていた・公式FAQ `WXEX1-11` ライフ0枚）
    if (!cardTLB) return done(addLog(ctx, 'カードなし'));
    const dataTLB = ctx.cardMap.get(cardTLB);
    if (!dataTLB?.BurstText) return done(addLog(ctx, `${dataTLB?.CardName ?? cardTLB}: LBなし`));
    // 🔴R6-1 I1（2026-09-16）＝**元の領域から抜いてから**チェックゾーンへ置く。旧実装は `check` に書くだけで、
    //   デッキ（`WX13-032-E2`／`WXEX2-13-E1`）や対戦相手のライフクロス（`WXEX1-11-E2`）にも同じカードが残っていた（複製）。
    const withoutTLB = (arr: string[]) => arr.filter(n => n !== cardTLB);
    if (ctx.otherState.life_cloth.includes(cardTLB) && oppZoneMoveBlocked('life', 'opponent', ctx)) return done(addLog(ctx, 'ライフクロス保護により効果なし'));
    const oppCardTLB = ctx.otherState.life_cloth.includes(cardTLB) || ctx.otherState.deck.includes(cardTLB);
    const markTLB = { cardNum: cardTLB, cardOwner: oppCardTLB ? 'opponent' as const : 'self' as const };
    // 🔴2026-12-23（自己対戦の VANISH）＝**前の1枚がバースト待ちなら上書きせずに待たせる**（《エルドラ×マークＶ　ＵＬＴＲＡ》と
    //   《幻深水姫　デメニギス》の「アタックしたとき」が続くと、先に置いた札がゲームから消えていた）。
    const busyTLB = !!ctx.ownerState.field.check;
    const newOwnerTLB: PlayerState = {
      ...ctx.ownerState, deck: withoutTLB(ctx.ownerState.deck), life_cloth: withoutTLB(ctx.ownerState.life_cloth),
      ...(busyTLB
        ? { field: { ...ctx.ownerState.field, check_rest: [...(ctx.ownerState.field.check_rest ?? []), cardTLB] },
            check_by_effect_waiting: [...(ctx.ownerState.check_by_effect_waiting ?? []), markTLB] }
        : { field: { ...ctx.ownerState.field, check: cardTLB }, check_by_effect: markTLB }),
    };
    const newOtherTLB: PlayerState = { ...ctx.otherState, deck: withoutTLB(ctx.otherState.deck), life_cloth: withoutTLB(ctx.otherState.life_cloth) };
    return done(addLog({ ...ctx, ownerState: newOwnerTLB, otherState: newOtherTLB },
      `ライフバースト発動: ${dataTLB.CardName}`));
  }
  // BATTLE_BANISH_LIFE_BURST: バトルでバニッシュしたシグニの【ライフバースト】を、自分のチェックゾーンにあるかのように発動させてもよい
  if (stub.id === 'BATTLE_BANISH_LIFE_BURST') {
    // 🔴2026-12-19（報告 `363907bb`）＝対象は誘発元（バニッシュされたシグニ）。旧は直前に処理したカードを見ていて常に空振りし、
    //   見つかっても**相手の**チェックゾーンへ置いていた。カードは動かさず、ライフバーストの効果だけを自分が発動する。
    const cardBBLB = ctx.triggeringCardNum;
    if (!cardBBLB) return done(addLog(ctx, 'バニッシュしたシグニが無い'));
    const dataBBLB = cardOf(ctx.cardMap, cardBBLB);
    if (!dataBBLB?.BurstText || dataBBLB.BurstText === '-') return done(addLog(ctx, `${dataBBLB?.CardName ?? cardBBLB}: ライフバーストなし`));
    return exec({ type: 'STUB', id: 'TRAP_OP', trapOp: 'burst_as_check', upToCount: true, trapBurstCard: cardBBLB } as StubAction, ctx);
  }
  // INTERNAL_MOVE_TO_BEAT: 選択シグニをビートゾーンへ移動（TRASH_SIGNI_TO_BEAT の後段）
  if (stub.id === 'INTERNAL_MOVE_TO_BEAT') {
    const cardIMTB = ctx.lastProcessedCards?.[0];
    if (!cardIMTB) return done(addLog(ctx, 'カードなし'));
    const newSigniIMTB = ctx.ownerState.field.signi.map(s => {
      if (!s?.at(-1)?.includes(cardIMTB)) return s;
      const f = s.filter(c => c !== cardIMTB);
      return f.length > 0 ? f : null;
    }) as (string[] | null)[];
    // 場から除去 → addToBeatZone（beat_zone＋beat_became_just＝ON_BECOME_BEAT 検出用）
    const removedIMTB: PlayerState = {
      ...ctx.ownerState,
      trash: ctx.ownerState.trash.filter(c => c !== cardIMTB),
      field: { ...ctx.ownerState.field, signi: newSigniIMTB },
    };
    const newOwnerIMTB = addToBeatZone(removedIMTB, [cardIMTB]);
    return done(addLog({ ...ctx, ownerState: newOwnerIMTB },
      `${ctx.cardMap.get(cardIMTB)?.CardName ?? cardIMTB}をビートゾーンへ`));
  }
  if (stub.id === 'TRASH_SIGNI_TO_BEAT') {
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
    const selectedTSTB = ctx.lastProcessedCards ?? [];
    if (selectedTSTB.length > 0) {
      const newTrashTSTB = ctx.ownerState.trash.filter(cn => !selectedTSTB.includes(cn));
      // トラッシュから除去 → addToBeatZone（beat_zone＋beat_became_just＝ON_BECOME_BEAT 検出用）
      const newOwnerTSTB = addToBeatZone({ ...ctx.ownerState, trash: newTrashTSTB }, selectedTSTB);
      const namesTSTB = selectedTSTB.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・');
      return done(addLog({ ...ctx, ownerState: newOwnerTSTB }, `${namesTSTB}をビートゾーンへ`));
    }
    // 「選ばない」と答えて戻ってきた＝何もしない（聞き直さない）
    if (stub.askedOnce) return done(addLog({ ...ctx, lastProcessedCards: [] }, 'ビートにしなかった'));
    const wxk08029TSTB = stub.value === 'WXK08-029';
    const candsTSTB = ctx.ownerState.trash.filter(cn => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && (!wxk08029TSTB || (c.CardClass ?? '').includes('悪魔'));
    });
    if (candsTSTB.length === 0) return done({ ...addLog(ctx, 'トラッシュにシグニなし'), lastProcessedCards: [] });
    const noopTSTB: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    // 🆕**§5.3 `O-197`（2026-09-04）＝原文の「それぞれレベルの異なる」を対話へ渡す。**
    //   ⚠**継続にも積む**（`SELECT_TARGET` の continuation で自分自身へ再入するので、
    //   落とすと2周目の選択で制約が消える＝`O-60` 第59バッチの「payload 積み忘れ」と同型）。
    const contTSTB: StubAction = { type: 'STUB', id: 'TRASH_SIGNI_TO_BEAT', askedOnce: true,
      ...(wxk08029TSTB ? { value: 'WXK08-029' } : {}),
      ...(stub.selectionConstraint ? { selectionConstraint: stub.selectionConstraint } : {}) };
    const pickCountTSTB = wxk08029TSTB ? 1 : Math.min(2, candsTSTB.length);
    return needsInteraction(addLog(ctx, wxk08029TSTB ? 'ビートにする＜悪魔＞を選択' : 'ビートにするシグニを最大2枚選択'), {
      type: 'SELECT_TARGET', candidates: candsTSTB, count: pickCountTSTB, optional: !wxk08029TSTB,
      targetScope: 'self_trash',
      ...(stub.selectionConstraint ? { selectionConstraint: stub.selectionConstraint } : {}),
      thenAction: (wxk08029TSTB ? ({ type: 'STUB', id: 'INTERNAL_MOVE_TO_BEAT' } as StubAction) : noopTSTB) as EffectAction,
      ...(wxk08029TSTB ? {} : { continuation: contTSTB as EffectAction }),
    });
  }
  // SIGNI_UNDER_WEAPON_SIGNI: 自シグニ1体を自＜ウェポン＞シグニの下に置く
  if (stub.id === 'SIGNI_UNDER_WEAPON_SIGNI') {
    const ownFieldSUWS = fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn);
    const sourceSUWS = (ctx.lastProcessedCards ?? []).find(cn => ownFieldSUWS.includes(cn));
    if (!sourceSUWS) {
      if (ownFieldSUWS.length === 0) return done(addLog(ctx, '自シグニなし'));
      const noop: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      const cont: StubAction = { type: 'STUB', id: 'SIGNI_UNDER_WEAPON_SIGNI' };
      return needsInteraction(addLog(ctx, '下に置くシグニを選択'), {
        type: 'SELECT_TARGET', candidates: ownFieldSUWS, count: 1, optional: false,
        targetScope: 'self_field', thenAction: noop as EffectAction, continuation: cont as EffectAction,
      });
    }
    const weaponCandsSUWS = fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1))   // 🆕§5.3 `O-542`(b)＝チアゾーンも置き先
      .filter((cn): cn is string => !!cn && cn !== sourceSUWS &&
        (ctx.cardMap.get(cn)?.CardClass ?? '').includes('ウェポン'));
    if (weaponCandsSUWS.length === 0) return done(addLog(ctx, 'ウェポンシグニなし'));
    const applyStubSUWS: StubAction = { type: 'STUB', id: 'INTERNAL_SIGNI_UNDER_WEAPON', value: sourceSUWS };
    return needsInteraction(addLog(ctx, '下に置く先の＜ウェポン＞シグニを選択'), {
      type: 'SELECT_TARGET', candidates: weaponCandsSUWS, count: 1, optional: false,
      targetScope: 'self_field', thenAction: applyStubSUWS as EffectAction,
    });
  }
  // INTERNAL_SIGNI_UNDER_WEAPON: 選択シグニを＜ウェポン＞の下に配置
  if (stub.id === 'INTERNAL_SIGNI_UNDER_WEAPON') {
    const srcSUWI = typeof stub.value === 'string' ? stub.value : '';
    const weaponSUWI = ctx.lastProcessedCards?.[0];
    if (!srcSUWI || !weaponSUWI) return done(addLog(ctx, '対象なし'));
    // 🆕2026-12-06＝置く元は**場から離す共通処理**（`removeFromField`）を通す＝チアゾーンのシグニも置ける・
    //   置く元の下のカード／付いていたカードはルールどおりの置き場へ（旧＝ゾーンの重なりから一番上だけ抜き、下のカードがゾーンに残った）。
    if (!fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === srcSUWI)) return done(addLog(ctx, 'ゾーン特定不可'));
    // 🆕§5.3 `O-542`(b)＝置き先の＜ウェポン＞はチアゾーンのシグニでもよい。
    const newOwnerSUWI = moveFieldSigniUnder(ctx.ownerState, srcSUWI, weaponSUWI);
    if (!newOwnerSUWI) return done(addLog(ctx, 'ゾーン特定不可'));
    return done(addLog({ ...ctx, ownerState: newOwnerSUWI },
      `${ctx.cardMap.get(srcSUWI)?.CardName ?? srcSUWI}を${ctx.cardMap.get(weaponSUWI)?.CardName ?? weaponSUWI}の下に配置`));
  }
  // PLACE_DECK_TOP_UNDER_WEAPON_SIGNI: 「あなたの＜ウェポン＞のシグニ１体を対象とし、あなたのデッキの一番上のカードをそれの下に置く」（`WXK08-088-E1`）。
  // 表示: あなたの＜ウェポン＞のシグニ1体を対象とし、デッキの一番上のカードをそれの下に置く
  // 🆕2026-12-13（§5.8 キーフォーマットのレベル1シグニ）＝**置き先を選ばせる**。旧は最初に見つかった＜ウェポン＞の下へ黙って置いていた
  //   （＜ウェポン＞が2体以上いても選べない）。候補が1体ならそのまま置く。
  if (stub.id === 'PLACE_DECK_TOP_UNDER_WEAPON_SIGNI' || stub.id === 'INTERNAL_PDTUW_PLACE') {
    if (ctx.ownerState.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const stacksPDTUW = fieldSigniStacks(ctx.ownerState);
    const weaponZonesPDTUW = stacksPDTUW.map((_, zi) => zi).filter(zi => {
      const topNum = stacksPDTUW[zi]?.at(-1);
      const card = topNum ? cardOf(ctx.cardMap, topNum) : undefined;
      return !!card?.CardClass?.includes('ウェポン');
    });
    if (weaponZonesPDTUW.length === 0) return done(addLog(ctx, 'ウェポンシグニなし'));
    const pickedPDTUW = stub.id === 'INTERNAL_PDTUW_PLACE' && typeof stub.value === 'number' ? stub.value : undefined;
    if (pickedPDTUW === undefined && weaponZonesPDTUW.length > 1) {
      return needsInteraction(addLog(ctx, 'デッキの一番上のカードをどの＜ウェポン＞の下に置く？'), {
        type: 'CHOOSE', count: 1,
        options: weaponZonesPDTUW.map(zi => ({
          id: `zone_${zi}`, ...zoneAt('self', zi),
          label: `${cardOf(ctx.cardMap, stacksPDTUW[zi]!.at(-1)!)?.CardName ?? ''}の下（${zi === 3 ? 'チアゾーン' : `ゾーン${zi + 1}`}）`,
          action: { type: 'STUB', id: 'INTERNAL_PDTUW_PLACE', value: zi } as StubAction as EffectAction,
          available: true,
        })),
      });
    }
    const zonePDTUW = pickedPDTUW ?? weaponZonesPDTUW[0];
    if (!weaponZonesPDTUW.includes(zonePDTUW)) return done(addLog(ctx, '置き先の＜ウェポン＞が場にいない'));
    const topCardPDTUW = ctx.ownerState.deck[0];
    const newOwnerPDTUW = placeUnderZone({ ...ctx.ownerState, deck: ctx.ownerState.deck.slice(1) }, zonePDTUW, [topCardPDTUW]);
    if (!newOwnerPDTUW) return done(addLog(ctx, 'ウェポンシグニなし'));
    return done(addLog({ ...ctx, ownerState: newOwnerPDTUW }, `ウェポン下にデッキ上配置: ${ctx.cardMap.get(topCardPDTUW)?.CardName ?? topCardPDTUW}`));
  }
  // PLACE_TRASH_SIGNI_UNDER_ALL_WEAPON: 「あなたのすべての＜ウェポン＞のシグニの下に、それぞれあなたのトラッシュからシグニを１枚ずつ選び置く」（`WXK08-030-E2`）。
  // 表示: あなたのすべての＜ウェポン＞のシグニの下に、それぞれトラッシュからシグニを1枚ずつ選んで置く
  // 🆕2026-12-13（§5.8）＝**＜ウェポン＞ごとに1枚ずつ**。旧は1体目の＜ウェポン＞にしか置かなかった。
  //   ⚠置き先の一覧は解決の始めに決める（`INTERNAL_PTSUAW_PLACE` の value＝"置き先,残りの置き先…"）。
  if (stub.id === 'PLACE_TRASH_SIGNI_UNDER_ALL_WEAPON') {
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは自分の効果で移動できない'));
    const weaponZonesPTSUAW: number[] = [];
    const stacksPTSUAW = fieldSigniStacks(ctx.ownerState);   // 🆕§5.3 `O-542`(b)＝チアゾーン（添字3）も
    for (let zi = 0; zi < stacksPTSUAW.length; zi++) {
      const top = stacksPTSUAW[zi]?.at(-1);
      if (!top) continue;
      const c = cardOf(ctx.cardMap, top);
      if (c?.CardClass?.includes('ウェポン')) weaponZonesPTSUAW.push(zi);
    }
    if (weaponZonesPTSUAW.length === 0) return done(addLog(ctx, 'ウェポンシグニなし'));
    // 🔴2026-12-26（公式FAQ `WXK08-030`）＝トラッシュのシグニが足りなければ、どの＜ウェポン＞の下に置くかを選ぶ（旧＝左から順に決めていた）。
    const trashCountPTSUAW = ctx.ownerState.trash.filter(cn => isSigniCard(ctx.cardMap.get(cn))).length;
    if (trashCountPTSUAW > 0 && trashCountPTSUAW < weaponZonesPTSUAW.length) {
      return exec({ type: 'SEQUENCE', steps: [
        { type: 'STUB', id: 'SELECT_TARGET_ONLY', selectTarget: { type: 'SIGNI', owner: 'self', count: trashCountPTSUAW, filter: { cardType: 'シグニ', story: 'ウェポン' } } },
        { type: 'STUB', id: 'INTERNAL_PTSUAW_CHOSEN' },
      ] } as unknown as EffectAction, ctx);
    }
    return askPtsuawPlace(ctx, weaponZonesPTSUAW);
  }
  // INTERNAL_PTSUAW_CHOSEN: 選んだ＜ウェポン＞の下に、トラッシュのシグニを1枚ずつ置く
  if (stub.id === 'INTERNAL_PTSUAW_CHOSEN') {
    const zonesPTSUAWC = fieldSigniStacks(ctx.ownerState).map((s, zi) => (s?.length && (ctx.lastProcessedCards ?? []).includes(s.at(-1)!) ? zi : -1)).filter(zi => zi >= 0);
    return zonesPTSUAWC.length > 0 ? askPtsuawPlace(ctx, zonesPTSUAWC) : done(ctx);
  }
  // INTERNAL_PTSUAW_PLACE: ウェポン下シグニ配置の実行（value＝"置き先,残りの置き先…"＝残りがあれば次の＜ウェポン＞へ）
  if (stub.id === 'INTERNAL_PTSUAW_PLACE') {
    const zonesIPTSUAW = String(stub.value ?? '0').split(',').map(Number).filter(n => !Number.isNaN(n));
    const [zoneIdxIPTSUAW, ...restIPTSUAW] = zonesIPTSUAW;
    const cardIPTSUAW = ctx.lastProcessedCards?.[0];
    let curIPTSUAW = ctx;
    if (cardIPTSUAW && ctx.ownerState.trash.includes(cardIPTSUAW)) {
      const newTrashIPTSUAW = ctx.ownerState.trash.filter(c => c !== cardIPTSUAW);
      // 🆕§5.3 `O-542`(b)＝ゾーン3はチアゾーン。
      const newOwnerIPTSUAW = placeUnderZone({ ...ctx.ownerState, trash: newTrashIPTSUAW }, zoneIdxIPTSUAW, [cardIPTSUAW]);
      curIPTSUAW = newOwnerIPTSUAW
        ? addLog({ ...ctx, ownerState: newOwnerIPTSUAW }, `ウェポン下に配置: ${ctx.cardMap.get(cardIPTSUAW)?.CardName ?? cardIPTSUAW}`)
        : addLog(ctx, '置き先のシグニが場にいない');
    }
    if (restIPTSUAW.length === 0) return done(curIPTSUAW);
    return askPtsuawPlace(curIPTSUAW, restIPTSUAW);
  }
  // CONDITIONAL_TRASH_UNDER_SIGNI: 相手エナN枚以上の場合、シグニ下カードを任意でトラッシュ
  // 🆕**しきい値は payload（`oppEnergyThreshold`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
  // 🔴旧実装は **カード全文**を読み、**同じ文を読む `OPP_ENERGY_EXCESS_TRASH` と既定値が 3 と 5 で
  //   食い違っていた**（どちらが正しいのか JSON からは決して分からない形）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'CONDITIONAL_TRASH_UNDER_SIGNI') {
    const enaThreshCTUS = stub.oppEnergyThreshold;
    if (enaThreshCTUS === undefined) return done(addLog(ctx, 'しきい値なし（未指定）'));
    if (ctx.otherState.energy.length < enaThreshCTUS) {
      return done(addLog(ctx, `条件不成立（相手エナ${ctx.otherState.energy.length}枚 < ${enaThreshCTUS}）`));
    }
    // シグニ下カード（スタック深さ>1のもの）を収集
    const underCardsCTUS: string[] = fieldSigniStacks(ctx.ownerState).flatMap(stack => {
      if (!stack || stack.length <= 1) return [];
      return stack.slice(0, stack.length - 1); // top以外
    });
    if (underCardsCTUS.length === 0) return done(addLog(ctx, 'シグニ下カードなし'));
    const noopCTUS: import('../types/effects').SequenceAction = { type: 'SEQUENCE', steps: [] };
    return needsInteraction(addLog(ctx, 'シグニ下カードをトラッシュに置きますか？'), {
      type: 'SELECT_TARGET',
      candidates: underCardsCTUS,
      count: 1,
      optional: true,
      targetScope: 'self_field',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_TRASH_UNDER_SIGNI' } as StubAction) as EffectAction,
      continuation: noopCTUS as EffectAction,
    });
  }
  // INTERNAL_TRASH_UNDER_SIGNI: シグニ下カードをトラッシュへ移動
  if (stub.id === 'INTERNAL_TRASH_UNDER_SIGNI') {
    const cardsITUS = ctx.lastProcessedCards ?? [];
    if (cardsITUS.length === 0) return done(addLog(ctx, 'カードなし'));
    const newSigniITUS = ctx.ownerState.field.signi.map(stack => {
      if (!stack) return stack;
      return stack.filter(cardNum => !cardsITUS.includes(cardNum));
    }) as (string[] | null)[];
    const newOwnerITUS: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, ...cardsITUS],
      field: { ...ctx.ownerState.field, signi: newSigniITUS },
    };
    return done({ ...addLog({ ...ctx, ownerState: newOwnerITUS },
      `シグニの下から${cardsITUS.length}枚をトラッシュへ`), lastProcessedCards: cardsITUS });
  }
  // TRASH_UNDER_SIGNI_UP_TO_ALL: あなたのシグニの下にあるカードを好きな枚数選び、それらをトラッシュに置く
  if (stub.id === 'TRASH_UNDER_SIGNI_UP_TO_ALL') {
    const candidates = fieldSigniStacks(ctx.ownerState).flatMap(stack => stack && stack.length > 1 ? stack.slice(0, -1) : []);
    if (candidates.length === 0) return done({ ...addLog(ctx, 'シグニの下にカードがない'), lastProcessedCards: [] });
    return needsInteraction(addLog(ctx, 'シグニの下のカードを好きな枚数トラッシュに置く'), {
      type: 'SELECT_TARGET', candidates, count: candidates.length, optional: true,
      targetScope: 'self_field', thenAction: { type: 'STUB', id: 'INTERNAL_TRASH_UNDER_SIGNI' } as StubAction,
    });
  }
  // SELECT_OPP_SIGNI_FOR_BOTTOM_MILL: 対戦相手のシグニ1体を対象とし、デッキの下から4枚をトラッシュに置く（この方法でレベルの異なるシグニ4枚が置かれた場合、それをバニッシュする）
  if (stub.id === 'SELECT_OPP_SIGNI_FOR_BOTTOM_MILL') {
    const candidates = dropShadowedTargets(fieldSigniStacks(ctx.otherState).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []), 'opp_field', ctx);
    if (candidates.length === 0) return done(addLog(ctx, '対象にできる対戦相手のシグニがない'));
    return needsInteraction(addLog(ctx, '対戦相手のシグニ1体を対象とする'), {
      type: 'SELECT_TARGET', candidates, count: 1, optional: false, targetScope: 'opp_field',
      thenAction: { type: 'STUB', id: 'INTERNAL_MILL_BOTTOM_DISTINCT4_BANISH' } as StubAction,
    });
  }
  // ASSIST_LRIG_ATTACK_THIS_TURN: このターン、レベルが minLevel 以上のアシストルリグでアタックできる
  // （`WX25-P1-048`。§6.4 A群＝engine に消費地点が無く恒久 no-op だった。続き427）。
  // ⚠フラグはアタックする側（＝この効果のコントローラー）に立てる。判定・アタック実行は
  //   `screens/battle/attack/assistLrigAttack.ts` ＋ `performLrigAttack(slot)` の側。
  if (stub.id === 'ASSIST_LRIG_ATTACK_THIS_TURN') {
    const minLv = stub.minLevel ?? 1;
    const newSelfALA: PlayerState = { ...ctx.ownerState, assist_lrig_attack_min_level: minLv };
    return done(addLog({ ...ctx, ownerState: newSelfALA },
      `このターン、レベル${minLv}以上のアシストルリグでアタックできる`));
  }
  // 表示: LIMIT_OPP_ATTACK_ONCE: このターン、対戦相手のセンタールリグとシグニはそれぞれ一度しかアタックできない
  // 🆕2026-12-04＝**「それぞれ一度」**（`WD13-010`②）。🔴旧＝下の「シグニで合計一度」と同じハンドラに束ねられていた＝
  //   相手は**シグニ1体でしか**アタックできず、センタールリグには何の制限も掛からなかった（原文は各シグニ・ルリグが1回ずつ）。
  //   ルリグ側は既存の上限（`lrig_attack_limit_this_turn`＝`O-236`）を1にする。上限が無かったターンは回数を数えていないので、
  //   既にアタックしていれば（`lrig_has_attacked`）1回と数える。⚠アップされても2回目はできない（公式FAQ）。
  if (stub.id === 'LIMIT_OPP_ATTACK_ONCE') {
    const oppLAO = ctx.otherState;
    const countedLAO = oppLAO.lrig_attack_limit_this_turn !== undefined;
    const nextOppLAO: PlayerState = {
      ...oppLAO,
      signi_attack_each_once_limit: true,
      lrig_attack_limit_this_turn: Math.min(oppLAO.lrig_attack_limit_this_turn ?? 1, 1),
      lrig_attack_count_this_turn: countedLAO ? (oppLAO.lrig_attack_count_this_turn ?? 0) : (oppLAO.lrig_has_attacked ? 1 : 0),
    };
    return done(addLog({ ...ctx, otherState: nextOppLAO }, 'このターン、対戦相手のセンタールリグとシグニはそれぞれ一度しかアタックできない'));
  }
  // 表示: LIMIT_OPP_SIGNI_ATTACKS_ONCE: 対戦相手は各シグニアタックステップにシグニで合計一度しかアタックできない
  if (stub.id === 'LIMIT_OPP_SIGNI_ATTACKS_ONCE') {
    // 🆕2026-12-05＝「**各シグニアタックステップに**」＝ステップ単位（追加のアタックフェイズではもう1回）。
    const newOtherOSS: PlayerState = { ...ctx.otherState, signi_attack_once_per_attack_step: stub.value === 'UNTIL_NEXT_OWN_TURN' ? 'until_source_turn' : true };
    return done(addLog({ ...ctx, otherState: newOtherOSS }, '相手は各シグニアタックステップにシグニで合計1回しかアタックできない'));
  }
  // 表示: OPP_SIGNI_ONE_ATTACK_TOTAL: このターン、対戦相手はシグニで合計一度しかアタックできない
  if (stub.id === 'OPP_SIGNI_ONE_ATTACK_TOTAL') {
    const newOtherOSA: PlayerState = { ...ctx.otherState, signi_attack_once_limit: true };
    return done(addLog({ ...ctx, otherState: newOtherOSA }, '相手シグニは合計1回しかアタックできない'));
  }
  // アタック制限系（engine: アタック制限システム未実装）
  // 🆕§5.3 `O-354`（2026-09-13）＝表示ラベルを実装に合わせた（旧「アタック制限系（engine: アタック制限システム未実装）」は
  //   **stale**＝実体は `effectEngine.ts` の宣言読み取り＋`signiAttackGate.ts`。ここはフォールバックのログのみ）。
  // 表示: ONE_ATTACK_PER_TURN: このシグニは各ターンに一度しかアタックできない
  // 表示: ODD_LEVEL_SIGNI_CANT_ATTACK: レベルが奇数の対戦相手のシグニは「アタックできない」を得る
  if (stub.id === 'ONE_ATTACK_PER_TURN' || stub.id === 'ODD_LEVEL_SIGNI_CANT_ATTACK'
      || stub.id === 'ATTACK_COUNT_BY_POWER'
      || stub.id === 'ADJACENT_ZONE_ATTACK'
      || stub.id === 'MULTI_ZONE_ATTACK' || stub.id === 'BLOCK_FRONT_SIGNI_ATTACK') {
    return done(addLog(ctx, `[アタック制限: ${stub.id}]`));
  }
  // BLOCK_OPP_ARTS_SPELL_ACT: このターン対戦相手はアーツ・スペル・起動能力を使用できない
  if (stub.id === 'BLOCK_OPP_ARTS_SPELL_ACT') {
    const newBlockedBOASA = [...(ctx.otherState.blocked_actions ?? []), 'USE_ARTS', 'USE_SPELL', 'USE_ACT'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBOASA } },
      'このターン、対戦相手はアーツ・スペル・起動能力を使用できない'));
  }
  // BLOCK_OPP_ARTS_SPELL_ACT_NEXT_TURN（§6.4 O-14(a)・`WX15-003-E3`）:
  // 「**次のターンの間**、対戦相手はアーツとスペルと【起】能力を使用できず〜」＝上の当ターン版の予約形。
  // ⚠`:NEXT_TURN` 接尾辞つきで積む＝`clearTurnEndScopedState` が接尾辞つきだけを跨がせ、
  //   `activateTurnStartScopedState` が**そのプレイヤーのターン開始時**に接尾辞を外して active にする
  //   （既存 `BLOCK_OPP_SPELL_ACT_NEXT_TURN` と同じ2スロット規約。接尾辞なしで積むと自分のターン中に効く）。
  // 表示: 次のターンの間、対戦相手はアーツとスペルと【起】能力を使用できない
  if (stub.id === 'BLOCK_OPP_ARTS_SPELL_ACT_NEXT_TURN') {
    const newBlockedBOASANT = [...new Set([
      ...(ctx.otherState.blocked_actions ?? []),
      'USE_ARTS:NEXT_TURN', 'USE_SPELL:NEXT_TURN', 'USE_ACT:NEXT_TURN',
    ])];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBOASANT } },
      '次のターン、対戦相手はアーツ・スペル・起動能力を使用できない'));
  }
  // BLOCK_COLORLESS_PLAY: 相手の無色プレイを封じる
  if (stub.id === 'BLOCK_COLORLESS_PLAY') {
    const newBlockedBCP = [...(ctx.otherState.blocked_actions ?? []), 'PLAY_COLORLESS'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBCP } },
      '相手は無色カードをプレイできない'));
  }
  // BLOCK_ALL_OPP_ACTIVATE_ABILITY: 全相手起動能力封じ
  if (stub.id === 'BLOCK_ALL_OPP_ACTIVATE_ABILITY') {
    const newBlockedBAAA = [...(ctx.otherState.blocked_actions ?? []), 'USE_SIGNI_ACT'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBAAA } },
      '相手はシグニの起動能力を使用できない'));
  }
  // ブロック系（engine: 行動ブロック未実装）
  // BLOCK_OPP_SPELL_ACT_NEXT_TURN: 次の対戦相手のターン中、スペルと起動能力を使用できない
  if (stub.id === 'BLOCK_OPP_SPELL_ACT_NEXT_TURN') {
    const blockedBOSANT = [...(ctx.otherState.blocked_actions ?? []), 'USE_SPELL:NEXT_TURN', 'USE_ACT:NEXT_TURN'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: blockedBOSANT } },
      '次の対戦相手のターン中、相手はスペルと起動能力を使用できない'));
  }
  // 表示: このターン、対戦相手のシグニの【自】能力は発動しない
  // BLOCK_OPP_SIGNI_AUTO_THIS_TURN（2026-10-03・`WX26-P1-006-E1`）＝下の EXTENDED から「次のターン」の予約を外した形。
  //   ⚠封じは**効果の持ち主の** `blocked_actions` に積む（`triggerCollect` は持ち主側を見る）。
  //   ターン終了時に `clearTurnEndScopedState` が**両プレイヤー**とも `:NEXT_TURN` 以外を落とす＝相手ターンに使っても次へ残らない。
  // 🆕§5.3 `O-555`(d)（2026-12-01）＝**相手側にも `BLOCK_OWN_SIGNI_AUTO` を積む**。収集（`triggerCollect` の48箇所）が読むのは
  //   シグニの持ち主側の `BLOCK_OWN_SIGNI_AUTO` で、宣言者側の `BLOCK_OPP_SIGNI_AUTO` を読むのは1箇所だけ
  //   ＝旧は相手のシグニの【自】がほとんど止まっていなかった。⚠`WX26-P1-030`「次の対戦相手のアタックフェイズの間」は
  //   アタックフェイズ開始時に積み、ターン終了時まで残る（アタックフェイズ終了時に解く口が無い＝近似）。
  // 🆕2026-12-24＝`value:'ATTACK_PHASE'`（`WX26-P1-030-E2`「次の対戦相手の**アタックフェイズの間**」）＝アタックフェイズの終わりで
  //   この1回ぶんだけを外す（台帳 `blocked_actions_this_attack_phase`＝`clearEndOfAttackPhaseDelayedTriggers` が引く）。
  //   🔴旧＝ターン終了時まで残り、相手のシグニの「ターン終了時」の【自】まで止めていた。
  if (stub.id === 'BLOCK_OPP_SIGNI_AUTO_THIS_TURN') {
    const apOnly = stub.value === 'ATTACK_PHASE';
    const note = (s: PlayerState, id: string) => apOnly ? { blocked_actions_this_attack_phase: [...(s.blocked_actions_this_attack_phase ?? []), id] } : {};
    if (apOnly) return done(addLog({ ...ctx,
      ownerState: { ...ctx.ownerState, blocked_actions: [...(ctx.ownerState.blocked_actions ?? []), 'BLOCK_OPP_SIGNI_AUTO'], ...note(ctx.ownerState, 'BLOCK_OPP_SIGNI_AUTO') },
      otherState: { ...ctx.otherState, blocked_actions: [...(ctx.otherState.blocked_actions ?? []), 'BLOCK_OWN_SIGNI_AUTO'], ...note(ctx.otherState, 'BLOCK_OWN_SIGNI_AUTO') } },
      'このアタックフェイズの間: 相手シグニの【自】能力は発動しない'));
    return done(addLog({ ...ctx,
      ownerState: { ...ctx.ownerState, blocked_actions: [...(ctx.ownerState.blocked_actions ?? []), 'BLOCK_OPP_SIGNI_AUTO'] },
      otherState: { ...ctx.otherState, blocked_actions: [...(ctx.otherState.blocked_actions ?? []), 'BLOCK_OWN_SIGNI_AUTO'] } },
      'このターン: 相手シグニの【自】能力は発動しない'));
  }
  // BLOCK_OPP_AUTO_ABILITY_EXTENDED: このターンと次のターン、相手シグニの【自】能力は発動しない
  if (stub.id === 'BLOCK_OPP_AUTO_ABILITY_EXTENDED') {
    const newBlocedBOAE = [
      ...(ctx.ownerState.blocked_actions ?? []),
      'BLOCK_OPP_SIGNI_AUTO',
      'BLOCK_OPP_SIGNI_AUTO:NEXT_TURN',
    ];
    const newOwnerBOAE: PlayerState = { ...ctx.ownerState, blocked_actions: newBlocedBOAE };
    // 🆕§5.3 `O-555`(d)＝相手側にも（このターン＋次のターンの予約）。理由は上の `BLOCK_OPP_SIGNI_AUTO_THIS_TURN`。
    const newOtherBOAE: PlayerState = { ...ctx.otherState, blocked_actions: [
      ...(ctx.otherState.blocked_actions ?? []), 'BLOCK_OWN_SIGNI_AUTO', 'BLOCK_OWN_SIGNI_AUTO:NEXT_TURN'] };
    return done(addLog({ ...ctx, ownerState: newOwnerBOAE, otherState: newOtherBOAE }, 'このターンと次のターン: 相手シグニの【自】能力は発動しない'));
  }
  if (stub.id === 'BLOCK_NON_WHITE_SPELL'
      || stub.id === 'BLOCK_LOW_COST_SPELL_BY_CHARM_COUNT' || stub.id === 'BLOCK_OPP_DECK_TO_ENERGY'
      || stub.id === 'BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT') {
    return done(addLog(ctx, `[ブロック効果: ${stub.id}]`));
  }
  // OPP_MAIN_PHASE_LIMIT_DOWN: 次の相手メインフェイズの間、センタールリグのリミット-2
  if (stub.id === 'OPP_MAIN_PHASE_LIMIT_DOWN') {
    const newOtherMPLD: PlayerState = { ...ctx.otherState, pending_lrig_limit_mod: (ctx.otherState.pending_lrig_limit_mod ?? 0) - 2 };
    return done(addLog({ ...ctx, otherState: newOtherMPLD }, '次の相手メインフェイズ中、相手リミット-2'));
  }
  // OPP_SIGNI_ATTACK_COST: ターン終了時まで、相手シグニのアタックに《無》×2コスト
  if (stub.id === 'OPP_SIGNI_ATTACK_COST') {
    const newOtherSAC: PlayerState = { ...ctx.otherState, signi_attack_cost: 2 };
    return done(addLog({ ...ctx, otherState: newOtherSAC }, 'ターン終了時まで、対戦相手シグニアタックに《無》×2コスト'));
  }
  // EXILE_CRAFTS_RESET_ZONES_AND_DRAW（WX24-P2-014-E2）:
  //   「各プレイヤーは自分の手札とシグニゾーンとエナゾーンとトラッシュにある、すべてのクラフトを
  //     ゲームから除外し、すべてのカードをデッキに加えてシャッフルし、カードをN枚引く」
  // ⚠**両プレイヤーに同じ処理をする**（従来は自分の DRAW 6 だけが残り、盤面リセットが丸ごと落ちていた）。
  // 🔴2026-12-21＝クラフトは `excluded` へ（旧＝どこにも置かず消していた）・付いていた【ソウル】はルリグトラッシュへ（旧＝空のゾーンに残った）。
  // ⚠ライフクロス／ルリグ／ルリグトラッシュ／デッキは原文の対象外なので触らない。
  if (stub.id === 'EXILE_CRAFTS_RESET_ZONES_AND_DRAW') {
    const drawN = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '6'), 10);
    const isCraft = (n: string) => isCraftNum(n, ctx.cardMap);
    const resetOne = (s0: PlayerState): { state: PlayerState; exiled: number } => {
      // 「効果を受けない」シグニはそのまま残す＝先に場から外しておき、最後に元のゾーンへ戻す（下のカードも一緒）。
      const keptStacks = s0.field.signi.map(st => (st?.length && cannotLeaveFieldByEffect(st.at(-1)!, ctx) ? st : null));
      const s: PlayerState = { ...s0, field: { ...s0.field, signi: s0.field.signi.map((st, zi) => (keptStacks[zi] ? null : st)) } };
      const gone = [0, 1, 2].filter(zi => !keptStacks[zi]);
      const keep = <T,>(arr: T[] | undefined, none: T): T[] => [0, 1, 2].map(zi => (keptStacks[zi] ? (arr?.[zi] ?? none) : none));
      const fieldCards = fieldSigniStacks(s).flatMap(stack => stack ?? []);   // 🆕`O-540`＝チアゾーンも
      const charmCards = (s.field.signi_charms ?? []).filter((c): c is string => !!c);
      const acceCards = (s.field.signi_acce ?? []).flatMap(a => a ?? []);
      const gathered = [...s.hand, ...fieldCards, ...charmCards, ...acceCards, ...s.energy, ...s.trash];
      const toDeck = gathered.filter(n => !isCraft(n));
      const shuffled = shuffle([...s.deck, ...toDeck]);
      return {
        state: {
          ...s,
          hand: shuffled.slice(0, drawN),
          deck: shuffled.slice(drawN),
          energy: [], trash: [],
          excluded: [...(s.excluded ?? []), ...gathered.filter(isCraft)],
          lrig_trash: [...s.lrig_trash, ...(s.field.signi_soul ?? []).filter((n, zi): n is string => !!n && !keptStacks[zi])],
          field: {
            ...clearSigniMarks(s.field, ...gone),
            signi_soul: keep(s0.field.signi_soul, null),
            signi: keptStacks,
            signi_down: keep(s0.field.signi_down, false),
            signi_frozen: keep(s0.field.signi_frozen, false),
            signi_charms: [null, null, null],
            signi_acce: [null, null, null],
            cheer: null, cheer_down: false, cheer_frozen: false, cheer_under: [],
          },
          deck_shuffled_count: (s.deck_shuffled_count ?? 0) + 1,
        },
        exiled: gathered.length - toDeck.length,
      };
    };
    const own = resetOne(ctx.ownerState);
    const other = resetOne(ctx.otherState);
    return done(addLog({ ...ctx, ownerState: own.state, otherState: other.state },
      `各プレイヤーはクラフト${own.exiled + other.exiled}枚をゲームから除外し、`
      + `手札・シグニゾーン・エナゾーン・トラッシュをデッキに加えてシャッフルし、カードを${drawN}枚引いた`));
  }
  // OPP_ZONE_PLACEMENT_RESTRICT: CONTINUOUS効果（effectEngineで動的判定）
  if (stub.id === 'OPP_ZONE_PLACEMENT_RESTRICT') {
    return done(addLog(ctx, '[配置制限: OPP_ZONE_PLACEMENT_RESTRICT（CONTINUOUS）]'));
  }
  // コストアップ系（engine: コスト計算未実装）
  // 🆕§5.3 `O-354`（2026-09-13）＝表示ラベルを実装に合わせた（旧「コストアップ系（engine: コスト計算未実装）」は
  //   **stale**＝実体は `effectEngine.ts` の宣言読み取り＋`spellUseGate.ts` / `BattleScreen`。ここはログのみ）。
  // 表示: FIRST_SPELL_COST_UP: 各ターン、対戦相手が最初に使用するスペルの使用コストが《無×1》増える
  // 表示: OPP_LRIG_ATTACK_COST: 対戦相手は《無》を支払わないかぎりルリグでアタックできない
  if (stub.id === 'FIRST_SPELL_COST_UP' || stub.id === 'OPP_LRIG_ATTACK_COST'
      || stub.id === 'ARTS_COLORLESS_MUST_PAY_CENTER_COLOR') {
    return done(ctx);   // 宣言だけ＝ログは書かない
  }
  // MOVE_TO_ATTACKER_FRONT: 相手シグニアタック時、正面が空なら自分をそのアタッカーの正面ゾーンに移動（してもよい）。実装済み（stub.value 優先、なければ attacked_signi_ids から動的特定）
  if (stub.id === 'MOVE_TO_ATTACKER_FRONT') {
    const srcMTAF = ctx.sourceCardNum;
    if (!srcMTAF) return done(addLog(ctx, 'アタッカー前移動：ソースなし'));
    // アタッカーゾーンを特定（stub.value 優先、なければ attacked_signi_ids から動的取得）
    let targetZoneMTAF: number;
    if (typeof stub.value === 'number' && stub.value >= 0) {
      targetZoneMTAF = stub.value;
    } else {
      // 🆕2026-12-06（§5.8 `WX04-029`）＝「アタックしたシグニの**正面**」＝相手のゾーン zi の正面は自分のゾーン 2-zi
      //   （`performSigniAttack` の `opFrontZoneIdx` と同じ）。🔴旧＝同じ番号のゾーンへ動かしていた（中央以外で正面ではない）。
      //   アタッカーは誘発元（`triggeringCardNum`）を優先する（効果が SEQUENCE だと専用の収集を通らずここへ来る）。
      const attackerIds = ctx.otherState.attacked_signi_ids ?? [];
      const trig = ctx.triggeringCardNum;
      const attacker = trig && ctx.otherState.field.signi.some(s => s?.at(-1) === trig) ? trig : attackerIds[attackerIds.length - 1];
      const ziAtk = attacker
        ? ctx.otherState.field.signi.findIndex(s => s?.at(-1) === attacker)
        : (ctx.otherState.field.signi_down ?? []).findIndex(d => d);
      targetZoneMTAF = ziAtk < 0 ? -1 : 2 - ziAtk;
    }
    if (targetZoneMTAF < 0) return done(addLog(ctx, 'アタッカー前移動：ゾーン特定不可'));
    // 自分の同ゾーンが空でなければ移動不可
    const frontStack = ctx.ownerState.field.signi[targetZoneMTAF];
    if (frontStack && frontStack.length > 0 && frontStack.at(-1) !== srcMTAF) {
      return done(addLog(ctx, `アタッカー正面ゾーン${targetZoneMTAF + 1}は占有済み（移動不可）`));
    }
    const curZoneMTAF = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === srcMTAF);
    if (curZoneMTAF < 0) return done(addLog(ctx, 'アタッカー前移動：フィールドにいない'));
    if (curZoneMTAF === targetZoneMTAF) return done(addLog(ctx, 'アタッカー前移動：すでに正面ゾーン'));
    // 🆕2026-12-21（PLAN `O-600`・ユーザー決定）＝相手の《ギロッポン》の正面が空いていれば、配置できるのはそこだけ。
    const forcedMTAF = ctx.effectsMap
      ? collectForcePlaceFrontZones(ctx.otherState, ctx.ownerState, ctx.cardMap, ctx.effectsMap, !(ctx.isOwnerTurn ?? true))
      : new Set<number>();
    if (forcedMTAF.size > 0 && !forcedMTAF.has(targetZoneMTAF)) {
      return done(addLog(ctx, `《ギロッポン》の正面に配置しなければならないため、ゾーン${targetZoneMTAF + 1}に配置できない`));
    }
    if (!canPlaceInSigniZone(ctx.ownerState, targetZoneMTAF, ctx.cardMap)) return done(addLog(ctx, `ゾーン${targetZoneMTAF + 1}にはシグニを配置できない`));
    // 移動するかどうか選択
    const moveStubMTAF: StubAction = { type: 'STUB', id: 'INTERNAL_MOVE_TO_ZONE', value: targetZoneMTAF };
    const skipStubMTAF: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, `ゾーン${targetZoneMTAF + 1}（アタッカー正面）に移動してもよい`), {
      type: 'CHOOSE',
      options: [
        { id: 'move', label: `ゾーン${targetZoneMTAF + 1}に移動`, action: moveStubMTAF as EffectAction, available: true },
        { id: 'skip', label: 'スキップ', action: skipStubMTAF as EffectAction, available: true },
      ],
      count: 1,
    });
  }
  // OPP_TRASH_LOSE_COLOR_AND_CLASS: CONT効果（effectEngineで処理）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルが「CONT効果（effectEngineで処理）」＝engine ファイル名だけで内容が無かった。
  // 表示: 対戦相手のトラッシュにあるカードは色とクラスを失う
  if (stub.id === 'OPP_TRASH_LOSE_COLOR_AND_CLASS') {
    return done(addLog(ctx, 'effectEngineで処理'));
  }
  // FORCE_TARGET_SELF: このシグニしか対象にできない（ログのみ）
  if (stub.id === 'FORCE_TARGET_SELF') {
    return done(addLog(ctx, `[強制自己対象: ${stub.id}]`));
  }
  // BANISH_BY_SELF_GOES_TO_TRASH: このシグニによるバニッシュはエナでなくトラッシュへ
  if (stub.id === 'BANISH_BY_SELF_GOES_TO_TRASH') {
    const srcBBSGTT = ctx.sourceCardNum;
    if (!srcBBSGTT) return done(addLog(ctx, 'ソースなし'));
    const currentBTBS = ctx.ownerState.banish_to_trash_by_self ?? [];
    const newBTBS = [...new Set([...currentBTBS, srcBBSGTT])];
    const newOwnerBBSGTT: PlayerState = { ...ctx.ownerState, banish_to_trash_by_self: newBTBS };
    return done(addLog({ ...ctx, ownerState: newOwnerBBSGTT },
      `${ctx.cardMap.get(srcBBSGTT)?.CardName ?? srcBBSGTT}のバニッシュ→トラッシュへ誘導`));
  }
  // SELF_CRASH_TO_TRASH_AND_REFILL: この方法でチェックゾーンに置かれたカードがエナゾーンに置かれる場合、代わりにそれをトラッシュへ置きデッキの一番上のカードをライフクロスに加える
  //   （`WD06-009-E2` / `WX20-043-E1`）。
  // ⚠**回数制**（`stub.value` 省略＝1回）＝1クラッシュにつき1消費する。`performLifeBurstResponse` が読む。
  if (stub.id === 'SELF_CRASH_TO_TRASH_AND_REFILL') {
    const addSC = typeof stub.value === 'number' ? stub.value : 1;
    const newOwnerSC = {
      ...ctx.ownerState,
      self_crash_to_trash_and_refill: (ctx.ownerState.self_crash_to_trash_and_refill ?? 0) + addSC,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerSC },
      `この方法でチェックゾーンに置かれたカードは、エナゾーンではなくトラッシュへ置かれる（残り${addSC}回）`));
  }
  // CRASH_TO_TRASH_INSTEAD: このターン相手のライフクロスクラッシュ時、エナではなくトラッシュへ
  // 🆕**`untilEndOfAttack`＝「そのアタックの間」だけ**（§5.3 `O-367`・2026-09-14・`WX19-034-E1`）。
  //   ⚠**消費地点（`BattleScreen` のクラッシュ解決）は `crash_to_trash_instead` だけを見る**＝読み手は増えない。
  //     印（`crash_to_trash_ends_this_attack`）は `clearEndOfAttackEffects` が落とすためだけに在る。
  //   ⚠**既定はターン継続のまま**＝`WX25-P3-032-E2`（原文「このターン、次に〜」）の挙動は変えない。
  // 🆕**`nextCrashOnly`＝「次にクラッシュされる1枚」だけ**（§5.3 `O-522`・2026-09-16）＝
  //   `WX25-P3-032-E2` の原文「このターン、**次にアタックによって**〜」は**置換も抑止も1回だけ**。
  //   ⚠上の「既定はターン継続のまま」は `O-367` 時点の据置で、`O-522` でその近似を返済した
  //   （印は `performLifeBurstResponse` が1枚解決したあとに落とす）。
  if (stub.id === 'CRASH_TO_TRASH_INSTEAD') {
    const endsThisAttack = stub.untilEndOfAttack === true;
    const nextCrashOnly = !!stub.nextCrashOnly;
    const newOwner: PlayerState = {
      ...ctx.ownerState,
      crash_to_trash_instead: true,
      ...(endsThisAttack ? { crash_to_trash_ends_this_attack: true } : {}),
      ...(nextCrashOnly ? { crash_to_trash_next_crash_only: stub.nextCrashOnly === 'attack' ? 'attack' as const : true } : {}),
    };
    return done(addLog({ ...ctx, ownerState: newOwner },
      `${nextCrashOnly ? '次にクラッシュされる1枚は' : endsThisAttack ? 'そのアタックの間' : 'このターン'}、クラッシュされたカードはトラッシュに置かれる`));
  }
  // BANISH_REDIRECT_TO_HAND: このターン、対戦相手のシグニがバニッシュされる場合エナゾーンではなく手札に戻る
  if (stub.id === 'BANISH_REDIRECT_TO_HAND') {
    const newOwnerBRTH: PlayerState = { ...ctx.ownerState, banish_redirect_to_hand: true };
    return done(addLog({ ...ctx, ownerState: newOwnerBRTH }, 'このターン、対戦相手のシグニバニッシュ先→手札'));
  }
  // BANISH_REDIRECT_POWER0_TRASH: このターン、パワー0以下のシグニがバニッシュされる場合エナの代わりにトラッシュへ（所有者問わず。WX04-038-E1）
  if (stub.id === 'BANISH_REDIRECT_POWER0_TRASH') {
    const newOwnerBRP0: PlayerState = { ...ctx.ownerState, power0_banish_to_trash: true };
    return done(addLog({ ...ctx, ownerState: newOwnerBRP0 }, 'このターン、パワー0以下のシグニのバニッシュ先→トラッシュ'));
  }
  // DOUBLE_POWER_MINUS_THIS_TURN: このターン、あなたのシグニの効果で対戦相手のシグニのパワーが－される場合2倍－される（WX04-038-E1）
  if (stub.id === 'DOUBLE_POWER_MINUS_THIS_TURN') {
    const newOwnerDPM: PlayerState = { ...ctx.ownerState, double_power_minus_this_turn: bumpStack(ctx.ownerState.double_power_minus_this_turn) };
    return done(addLog({ ...ctx, ownerState: newOwnerDPM }, 'このターン、あなたのシグニ効果による相手へのパワーマイナスが2倍'));
  }
  // OPP_RETURN_HAND_ON_SELF_BANISH: バニッシュされたとき、対戦相手は手札を1枚デッキの一番上に置く
  if (stub.id === 'OPP_RETURN_HAND_ON_SELF_BANISH') {
    const candsORHOSB = ctx.otherState.hand;
    if (candsORHOSB.length === 0) return done(addLog(ctx, '対戦相手の手札なし'));
    const ttdActionORHOSB: EffectAction = {
      type: 'TRANSFER_TO_DECK',
      source: { type: 'HAND_CARD', owner: 'opponent', count: 1 },
      shuffle: false,
      position: 'top',
    } as TransferToDeckAction;
    return selectOrInteract(candsORHOSB, 1, false, 'opp_hand', ttdActionORHOSB, undefined, ctx, true);
  }
  // MULTI_DAMAGE_ON_LRIG_ATTACK: このターン、ルリグアタックをN回与える（lrig_attack_remainingフラグでBattleScreen側が管理）
  // 🆕**回数は payload（`lrigAttackTimes`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定 3 は原文を読まずに3回攻撃させる過剰実行。
  if (stub.id === 'MULTI_DAMAGE_ON_LRIG_ATTACK') {
    const totalMDALA = stub.lrigAttackTimes;
    if (totalMDALA === undefined) return done(addLog(ctx, '回数なし（未指定）'));
    // 残り回数 = 合計 - 1（1回目は通常アタック扱い）
    const newOwnerMDALA = { ...ctx.ownerState, lrig_attack_remaining: totalMDALA - 1 };
    return done(addLog({ ...ctx, ownerState: newOwnerMDALA }, `このターン、ルリグが${totalMDALA}回アタックする（残り${totalMDALA - 1}回）`));
  }
  // ダメージ特殊（engine: ダメージ処理拡張必要）
  if (stub.id === 'ATTACK_PHASE_LEVEL_OVERRIDE') {
    return done(addLog(ctx, `[ダメージ/フェイズ特殊: ${stub.id}]`));
  }
  // ウェポン・プロテクション系（engine: 種族保護フラグ未実装）
  // DRIVE_SIGNI_PREVENT_DOWN: ドライブ状態のシグニに対戦相手の効果によるダウン防止を付与
  if (stub.id === 'DRIVE_SIGNI_PREVENT_DOWN') {
    const targetDSPD = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cn),
    );
    if (targetDSPD) {
      // 原文「ターン終了時まで、それは対戦相手の効果によってダウンしない」＝「〜を得る」ではない＝能力の付与ではない。
      return done(addLog({ ...ctx, ownerState: withNonAbilityKeywords(ctx.ownerState, targetDSPD, ['PROTECTION:DOWN:opponent']) },
        `${ctx.cardMap.get(targetDSPD)?.CardName ?? targetDSPD}→ターン終了時まで対戦相手効果によるダウン不可`));
    }
    const driveCandsDSPD = fieldSigniStacks(ctx.ownerState).map(stack => stack?.at(-1))
      .filter((cn): cn is string => !!cn);
    if (driveCandsDSPD.length === 0) return done(addLog(ctx, '自フィールドにシグニなし'));
    const applyDSPD: StubAction = { type: 'STUB', id: 'DRIVE_SIGNI_PREVENT_DOWN' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: driveCandsDSPD, count: 1, optional: false,
      targetScope: 'self_field', thenAction: applyDSPD as EffectAction,
    });
  }
  // DRIVE_CONT_BANISH_RESIST: ドライブ常→このシグニはバニッシュされない（effectEngineで処理）
  if (stub.id === 'DRIVE_CONT_BANISH_RESIST') {
    return done(addLog(ctx, '[ドライブ常：バニッシュ耐性]'));
  }
  // DRIVE_AUTO_BANISH_ALL_OPP: ドライブ自→アタック時に相手全シグニをバニッシュ（IS_DRIVE_STATEチェック付き）
  if (stub.id === 'DRIVE_AUTO_BANISH_ALL_OPP') {
    if (!(ctx.ownerState.lrig_riding_signi?.includes(ctx.sourceCardNum ?? ''))) {
      return done(addLog(ctx, 'ドライブ状態でない'));
    }
    const oppAllDABA = [0, 1, 2].flatMap(zi => {
      const top = ctx.otherState.field.signi[zi]?.at(-1);
      return top ? [top] : [];
    });
    if (oppAllDABA.length === 0) return done(addLog(ctx, '相手シグニなし'));
    let newOtherDABA = ctx.otherState;
    for (const cn of oppAllDABA) {
      const removed = removeFromField(cn, newOtherDABA);
      newOtherDABA = { ...removed, trash: [...removed.trash, cn] };
    }
    return done(addLog({ ...ctx, otherState: newOtherDABA }, `ドライブ自：相手全シグニ${oppAllDABA.length}体をバニッシュ`));
  }
  if (stub.id === 'WEAPON_SIGNI_PROTECT_DOWN'
      || stub.id === 'WEAPON_SIGNI_PROTECTION' || stub.id === 'ARM_SIGNI_LRIG_PROTECTION'
      || stub.id === 'WHITE_SIGNI_ABILITY_PROTECT' || stub.id === 'WEAPON_SIGNI_PREVENT_DOWN') {
    return done(addLog(ctx, `[種族保護: ${stub.id}]`));
  }
  // === バッチ17: パワー反転・条件分岐・ターゲット系 ===
  // REVERSE_OPP_POWER_MINUS: 【常】＝宣言だけ（読むのは effectEngine の `oppMinusToPlusNums`）
  // 表示: このシグニのパワーが対戦相手の効果によって－される場合、代わりに＋される
  if (stub.id === 'REVERSE_OPP_POWER_MINUS') {
    return done(ctx);
  }
  // NEGATE_THAT_ATTACK: 現在のアタックを無効化
  if (stub.id === 'NEGATE_THAT_ATTACK') {
    // lastProcessedCards の1枚目を攻撃中のシグニとして無効化
    // ⚠negated_attacks は「アタックできなくなるカードの持ち主の state」に積む（execNegateAttack・
    //   PREVENT_TARGET_LRIG_ATTACK_THIS_TURN・INTERNAL_GRANT_NO_ATTACK_LRIG と同じ規約）。
    //   本 STUB は防御側が使う＝対象アタッカーは otherState 側。ownerState へ積むと消費側
    //   （BattleScreen のシグニ/ルリグアタック判定＝いずれも自分 state を見る）に届かず no-op になる。
    // 🆕2026-12-03（レガシー Lv5 照合・`WXEX2-17-E1`／`WXDi-D06-010-sub-E1`）＝🔴旧は `lastProcessedCards[0]` しか読まず、
    //   【自】の解決時は空なので**常に「対象不明」で何もしなかった**。さらに `negated_attacks` は**アタック宣言時**に見る
    //   事前登録なので、宣言後の【自】から積んでも**進行中のアタックは止まらない**。
    //   ⇒ アタッカーは `triggeringCardNum`（トリガー収集が載せる）を先に読み、進行中なら `NEGATE_ATTACK` と同じく
    //     `cancel_current_signi_attack`／`cancel_current_lrig_attack` を立てる。
    const attackerNTA = ctx.triggeringCardNum ?? ctx.lastProcessedCards?.[0];
    const atkStNTA = ctx.otherState;
    const atkSigniNTA = atkStNTA.pending_signi_battle ? atkStNTA.field.signi[atkStNTA.pending_signi_battle.zoneIndex]?.at(-1) : undefined;
    const atkLrigNTA = atkStNTA.pending_lrig_attack ? (atkStNTA.pending_lrig_attack_num ?? atkStNTA.field.lrig.at(-1)) : undefined;
    if (attackerNTA && ctx.otherAttackNegationProtectedNums?.has(attackerNTA)) {
      return done(addLog(ctx, 'このシグニのアタックは対戦相手の効果によって無効にならない'));
    }
    if (attackerNTA && attackerNTA === atkSigniNTA) {
      return done(addLog({ ...ctx, otherState: { ...atkStNTA, cancel_current_signi_attack: true } },
        `${cardOf(ctx.cardMap, attackerNTA)?.CardName ?? attackerNTA}のアタックを無効にした`));
    }
    if (attackerNTA && attackerNTA === atkLrigNTA) {
      if ((atkStNTA.lrig_attack_negate_immune_this_turn || atkStNTA.lrig_attack_negate_immune_attack) && atkStNTA.field.lrig.at(-1) === attackerNTA) {
        return done(addLog(ctx, 'このルリグのアタックは対戦相手の効果によって無効にならない'));
      }
      return done(addLog({ ...ctx, otherState: { ...atkStNTA, cancel_current_lrig_attack: true } },
        `${cardOf(ctx.cardMap, attackerNTA)?.CardName ?? attackerNTA}のアタックを無効にした`));
    }
    if (attackerNTA) {
      const negatedNTA = [...new Set([...(ctx.otherState.negated_attacks ?? []), attackerNTA])];
      const newSNTA: PlayerState = { ...ctx.otherState, negated_attacks: negatedNTA };
      return done(addLog({ ...ctx, otherState: newSNTA }, `${ctx.cardMap.get(attackerNTA)?.CardName ?? attackerNTA}のアタックを無効化`));
    }
    return done(addLog(ctx, 'アタック無効化（対象不明）'));
  }
  // NEGATE_NTH_ATTACK: このターン、対象種別の相手アタックを共有カウントでN回目まで自動無効化
  if (stub.id === 'NEGATE_NTH_ATTACK') {
    // 🆕**§5.3 `O-60` 第44バッチ（2026-09-03）＝窓（回数と対象種別）は payload だけを読む。**
    // 🔴旧実装は `EffectText`＋`BurstText` に3本の regex を当てるフォールバックを持っていたが、
    //   live 3効果は**すべて `negateNthAttack` を持っている**（`SP27-016` は `fixLrigColorFilters.mjs` が
    //   build 後に付ける）＝フォールバックは1度も使われないうえ、
    //   ①`一度目か二度目` を先に見るので `一度目か二度目か三度目` に**永久に到達しない**
    //   ②`SP27-016` の①②③の選択肢テキスト全体を読むので**別の枝の数字**を拾いうる、
    //   という2つの壊れ方を抱えていた。
    // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定は「シグニのアタックを1回無効」＝
    //   原文に無い無効化を配る側なので逆へ倒す。
    const params = stub.negateNthAttack;
    if (!params) return done(addLog(ctx, 'アタック無効化の窓が指定されていないため何もしない'));
    // 🆕2026-12-21＝「このターン一度目（か二度目）の場合」は**使う前に済んだアタックも数える**（公式FAQ `WX10-018`）。
    //   「次に」（`next`）と回数の限定なし（`ALL`）は数えない。
    const doneAttacks = params.count === 'ALL' || params.next || params.anyPlayer ? 0
      : (params.signi ? ctx.otherState.attacked_signi_ids?.length ?? 0 : 0)
        + (params.lrig && ctx.otherState.lrig_has_attacked ? 1 : 0);
    const remaining = params.count === 'ALL' ? 'ALL' as const : params.count - doneAttacks;
    if (remaining !== 'ALL' && remaining <= 0) return done(addLog(ctx, '対象の回数のアタックはすでに終わっている'));
    const added: AttackNegationWindow = {
      remaining, signi: params.signi, lrig: params.lrig,
      ...(params.assist ? { assist: true } : {}), ...(params.anyPlayer ? { anyPlayer: true } : {}),
    };
    const newOwner = { ...ctx.ownerState, negate_opp_attacks: [...(ctx.ownerState.negate_opp_attacks ?? []), added] };
    const targets = [added.signi ? 'シグニ' : '', added.lrig ? (added.assist ? 'ルリグ' : 'センタールリグ') : ''].filter(Boolean).join('・');
    return done(addLog({ ...ctx, ownerState: newOwner },
      `このターン、${added.anyPlayer ? '次の' : '相手の'}${targets}のアタックを${remaining === 'ALL' ? 'すべて' : `${remaining}回`}無効にする`));
  }
  // NEGATE_COIN_ABILITY: このターンの前のターンに発動されたコイン技を無効にする
  // 🏁**§5.3 `O-333`（2026-09-12・第285バッチ）＝帰結まで実装した。**
  // 🔴旧①（第283 以前）＝**前提条件が1つも無く**「このターン相手はコイン能力（ベット）を使えない」を
  //   立てるだけ＝**原文と別の効果**（これから使えなくする／もう使ったものを消す）。
  // 🔴旧②（第284）＝前提条件だけ足したが帰結は同じ近似のまま。
  // 🔑**いまの形**＝台帳（`coin_abilities_used_last_turn`）が**発動時に畳んだ引き算指示**を持っており、
  //   置いたはずのものを両者の state から**引き算する**（詳細と限界は `coinAbilityNegation.ts` の冒頭）。
  // 🔴**`effectsMap` から宣言を引き直す形にしない**＝`ctx.effectsMap` は BattleScreen のどの
  //   `ExecCtx` 生成地点でも代入されていない（続き296 の dead flag の罠）。実装中に一度踏んだ。
  // ⚠**原文に所有者の限定が無い**＝「前のターンに発動したコイン技」は**どちらのプレイヤーのものも**対象。
  //   通常の手番では前のターンは対戦相手のターンなので実質相手側だけが当たるが、追加ターンを挟むと
  //   自分のコイン技も対象になる＝原文どおり両側の台帳を見る。
  // ⚠**取り消せるのは「続いている宣言」だけ**＝既に動いた盤面（カードの移動・バニッシュ）は戻らない。
  if (stub.id === 'NEGATE_COIN_ABILITY') {
    let ctxNCA = ctx;
    let negatedNCA = 0;
    let removedNCA = 0;
    // 相手側の台帳＝発動者は otherState／その対戦相手は ownerState。
    for (const entryNCA of ctxNCA.otherState.coin_abilities_used_last_turn ?? []) {
      const rNCA = negateCoinAbility(entryNCA.removals ?? [], ctxNCA.otherState, ctxNCA.ownerState);
      ctxNCA = { ...ctxNCA, otherState: rNCA.activator, ownerState: rNCA.victim };
      negatedNCA++; removedNCA += rNCA.removed;
    }
    // 自分側の台帳＝発動者は ownerState／その対戦相手は otherState。
    for (const entryNCA of ctxNCA.ownerState.coin_abilities_used_last_turn ?? []) {
      const rNCA = negateCoinAbility(entryNCA.removals ?? [], ctxNCA.ownerState, ctxNCA.otherState);
      ctxNCA = { ...ctxNCA, ownerState: rNCA.activator, otherState: rNCA.victim };
      negatedNCA++; removedNCA += rNCA.removed;
    }
    if (negatedNCA === 0) {
      return done(addLog(ctxNCA, '前のターンに発動されたコイン技が無い（無効化する対象なし）'));
    }
    return done(addLog(ctxNCA,
      `前のターンに発動されたコイン技${negatedNCA}件を無効にした（取り消した宣言${removedNCA}件）`));
  }
  // 🆕§5.3 `O-572`（2026-12-03・公式 FAQ どおり）＝イノセンス「ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない」。
  //   🔴旧実装は相手の【常】を**全部**（後から場に出たカードも含めて）パワー計算と変異計算でだけ止めていた＝
  //     キーワード・耐性・コスト・制限の【常】は効いたまま、相手の効果が残した付与・パワー修正・遅延トリガーもそのまま。
  //   ⇒ 本体は `engine/innocence.ts`（使った時点の公開領域の【常】を止める／相手の効果が残したものを外す）。
  // 表示: ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない
  if (stub.id === 'NEGATE_ALL_OPP_EFFECTS') {
    const inn = applyInnocence(ctx.ownerState, ctx.otherState);
    return done(addLog({ ...ctx, ownerState: inn.owner, otherState: inn.opp },
      'ターン終了時まで、現在影響している対戦相手のすべての効果は何もしない'));
  }
  // 🗑**`STUB{EFFECT_LIMIT}` は撤去した**（§5.3 `O-60` 第52バッチ・2026-09-03）＝
  //   「この効果はN枚までしか適用されない」は parser が**直前の枚数比例パワー修正へ畳む**ようになった
  //   （`POWER_MODIFY_PER_TRASH_COUNT.maxUnits` ／ `POWER_MODIFY.deltaFromZone.maxCount`）。
  // 🔴旧実装は **カード全文**から上限を読み、`temp_power_mods` の最後のエントリを **`上限×1000`** で
  //   キャップしていた＝①単価 1000 が焼き込み（原文の「１枚につき±X」を読んでいない）
  //   ②🔴**【常】経路（`effectEngine` の CONTINUOUS 計算）は `temp_power_mods` を通らない**ので
  //   `WX13-053` では**上限が1ビットも効いていなかった**（トラッシュ20枚で原文＋10000のところ＋20000）。
  // DISONA_RESTRICTION: 「このターン、あなたは《ディソナアイコン》ではないスペルを使用できない」
  // （使用条件側「すでに非ディソナスペルを使用していた場合は使用不可」はeffect.conditionで判定済み）
  if (stub.id === 'DISONA_RESTRICTION') {
    const newOwnerDR: PlayerState = { ...ctx.ownerState, dissona_only_spells_this_turn: true };
    return done(addLog({ ...ctx, ownerState: newOwnerDR }, 'このターン、《ディソナアイコン》ではないスペルを使用できない'));
  }
  // COIN_SPEND_CONDITION: ターン終了時にコイン消費チェック、未達時トラッシュ
  if (stub.id === 'COIN_SPEND_CONDITION') {
    // lastProcessedCards[0] が今ターン場に出たシグニ → ターン終了時チェック対象として登録
    const cnCCSC = ctx.lastProcessedCards?.[0];
    if (!cnCCSC) return done(addLog(ctx, '対象シグニなし'));
    // 🆕**しきい値は payload（`coinSpentMin`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
    // ⚠**payload が無ければ登録しない**（fail-closed）＝旧既定 1 は原文を読まないチェックになる。
    const minCoins = stub.coinSpentMin;
    if (minCoins === undefined) return done(addLog(ctx, 'しきい値なし（未指定）'));
    const newCCSC = [...(ctx.ownerState.coin_condition_signi_instances ?? []), cnCCSC];
    const newOwnerCCSC: PlayerState = { ...ctx.ownerState, coin_condition_signi_instances: newCCSC };
    return done(addLog({ ...ctx, ownerState: newOwnerCCSC }, `コイン消費チェック登録：${ctx.cardMap.get(cnCCSC)?.CardName ?? cnCCSC}（コイン${minCoins}枚以上要）`));
  }
  // COIN_USE_RESTRICTION: コイン使用先をスペルとシグニに限定（ゲーム中永続）
  if (stub.id === 'COIN_USE_RESTRICTION') {
    const newOwnerCUR: PlayerState = { ...ctx.ownerState, coin_use_restriction: 'spell_signi_only' };
    return done(addLog({ ...ctx, ownerState: newOwnerCUR }, 'このゲームの間：コインはスペルとシグニにしか支払えない'));
  }
  // RETURN_SELF_SPELL_TO_HAND: このスペルを手札に戻す
  // （§5.3 `O-258`・`WXK08-040-E1`③）🔴旧は汎用 BOUNCE に食われて
  //   「あなたのシグニ1体を手札に戻す」に化けていた＝原文と別物。
  // ⚠**トラッシュ送りは `finalizeUsedCardPlacement` が担当**＝手札に入っていたら置かない、という
  //   ガードを同関数へ足してある（ここで hand に入れるだけだと手札とトラッシュに二重で現れる）。
  if (stub.id === 'RETURN_SELF_SPELL_TO_HAND') {
    const selfRSS = ctx.sourceCardNum;
    if (!selfRSS) return done(addLog(ctx, 'このスペルを手札に戻す：使用中のカードが特定できない'));
    if (ctx.ownerState.hand.includes(selfRSS) || ctx.otherState.hand.includes(selfRSS)) return done(ctx);
    const nameRSS = cardOf(ctx.cardMap, selfRSS)?.CardName ?? selfRSS;
    // 効果で使ったスペルは、控えてある行き先（除外）が優先。相手のスペルなら持ち主＝相手の手札へ。
    const takenRSS = takeUsingCard(ctx.ownerState, ctx.otherState, selfRSS);
    const baseRSS: ExecCtx = takenRSS ? { ...ctx, ownerState: takenRSS.user, otherState: takenRSS.other } : ctx;
    if (takenRSS?.exiled) return done(addLog(baseRSS, `${nameRSS}はゲームから除外された`));
    const toHandRSS = (s: PlayerState): PlayerState => ({
      ...s, hand: [...s.hand, selfRSS],
      // 既にトラッシュへ置かれていたら取り除く（解決順が変わっても二重にしない）。
      trash: s.trash.filter(n => n !== selfRSS),
    });
    const oppRSS = takenRSS ? takenRSS.ownerIsOpponent
      : !ctx.sourcePlacementPending && !ctx.ownerState.trash.includes(selfRSS) && ctx.otherState.trash.includes(selfRSS);
    return done(addLog(oppRSS ? { ...baseRSS, otherState: toHandRSS(baseRSS.otherState) } : { ...baseRSS, ownerState: toHandRSS(baseRSS.ownerState) },
      `${nameRSS}を${oppRSS ? '持ち主（対戦相手）の' : ''}手札に戻した`));
  }
  // TURN_CARD_COST_REDUCE: このターン、指定カード名の使用コストが《無×N》減る
  // （§5.3 `O-259` 第2バッチ・`WXDi-P16-009/010/011-E3`「そのピースの使用コストは《無×1》減る」）
  // 🔴読み口は `collectSpecificCardCostReductions` に合流させてある＝支払いは常設軽減と同じ1本を通る。
  if (stub.id === 'TURN_CARD_COST_REDUCE' && stub.turnCardCostReduce) {
    const tcr = stub.turnCardCostReduce;
    const newOwnerTCR: PlayerState = {
      ...ctx.ownerState,
      turn_specific_cost_reductions: [...(ctx.ownerState.turn_specific_cost_reductions ?? []), tcr],
    };
    // 🆕**レベル比例／色つき**も同じ予約に載る（§5.3 `O-259` 第6バッチ）＝解決は読み口（`collectSpecificCardCostReductions`）。
    const amountJaTCR = tcr.perCenterLrigLevel !== undefined
      ? `あなたのセンタールリグのレベル1につき《${tcr.color ?? '無'}×${tcr.perCenterLrigLevel}》`
      : `《${tcr.color ?? '無'}×${tcr.colorlessReduction ?? 0}》`;
    return done(addLog({ ...ctx, ownerState: newOwnerTCR },
      `このターン、《${tcr.targetCardName}》の使用コストが${amountJaTCR}減る`));
  }
  // 🆕COIN_ABILITY_BOOST: 「このゲームの間、あなたの＜レイラ＞が持つコイン技の《ゲーム１回》を
  //   《ゲーム２回》にし、あなたが次に使用するコイン技の使用コストは《コイン×1》減る」
  //   （§5.3 `O-259` 第10バッチ・2026-09-06・`SPK06-01-E1`）。
  // ⚠**回数はゲーム間・軽減は次の1回だけ**＝寿命が違うので別キーに積む。
  if (stub.id === 'COIN_ABILITY_BOOST' && stub.coinAbilityBoost) {
    const cab = stub.coinAbilityBoost;
    let nextOwnerCAB: PlayerState = ctx.ownerState;
    const logsCAB: string[] = [];
    if (cab.extraGameUse) {
      const cur = nextOwnerCAB.coin_ability_extra_game_uses ?? [];
      if (!cur.includes(cab.story)) {
        nextOwnerCAB = { ...nextOwnerCAB, coin_ability_extra_game_uses: [...cur, cab.story] };
      }
      logsCAB.push(`＜${cab.story}＞のコイン技の《ゲーム１回》が《ゲーム２回》になる`);
    }
    if (cab.nextCostReduction) {
      nextOwnerCAB = { ...nextOwnerCAB, next_coin_ability_cost_reduction: cab.nextCostReduction };
      logsCAB.push(`次に使用するコイン技の使用コストが《コイン×${cab.nextCostReduction}》減る`);
    }
    return done(addLog({ ...ctx, ownerState: nextOwnerCAB }, logsCAB.join('／') || 'コイン技の強化'));
  }
  // 🆕NEXT_SPELL_WILD_COST_SLOT: 「このターン、あなたが次にスペルを使用する場合、その使用コストに
  //   含まれるエナコスト1つを選んで代わりに《無》として支払ってもよい」
  //   （§5.3 `O-259` 第8バッチ・2026-09-06・`WXDi-P06-066-E1`）。
  // 🔑**枚数は減らない**（色指定が1つ任意色になるだけ）＝`next_spell_cost_reduction` とは別軸。
  if (stub.id === 'NEXT_SPELL_WILD_COST_SLOT') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, next_spell_wild_cost_slot: true } },
      'このターン、次に使用するスペルのエナコスト1つを《無》として支払える'));
  }
  // INCREASE_ACT_ABILITY_COST: 起動能力のコストを増加（ログのみ）
  if (stub.id === 'INCREASE_ACT_ABILITY_COST') {
    return done(addLog(ctx, '起動能力コスト増加'));
  }
  // SELECT_OTHER_SIGNI: ソース以外のシグニを選択
  if (stub.id === 'SELECT_OTHER_SIGNI') {
    const srcSOS = ctx.sourceCardNum;
    const targetFilterSOS = stub.selectTarget?.filter;
    const candsSOS = (ctx.ownerState.field.signi ?? []).flatMap(s => {
      if (!s || s.length === 0) return [];
      const top = s[s.length - 1];
      return top !== srcSOS && (!targetFilterSOS || matchesFilter(ctx.cardMap.get(top), targetFilterSOS)) ? [top] : [];
    });
    if (candsSOS.length === 0) return done(addLog(ctx, '選択可能な他シグニなし'));
    const noopSOS: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: candsSOS, count: 1, optional: true,
      targetScope: 'self_field', thenAction: noopSOS as EffectAction,
    });
  }
  // LEVEL_BASED_CONDITIONAL: 公開したシグニのレベルN枚だけ手札を捨てる
  if (stub.id === 'LEVEL_BASED_CONDITIONAL') {
    const toHWLBC = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
    const revealedLBC = ctx.lastProcessedCards?.[0];
    const revealedCardLBC = revealedLBC ? ctx.cardMap.get(revealedLBC) : undefined;
    const levelLBC = revealedCardLBC ? (parseInt(toHWLBC(revealedCardLBC.Level ?? '0')) || 0) : 0;
    if (levelLBC === 0 || ctx.ownerState.hand.length === 0) {
      return done(addLog(ctx, `レベル条件: Lv${levelLBC}→手札捨てなし`));
    }
    const discardNLBC = Math.min(levelLBC, ctx.ownerState.hand.length);
    const discardActionLBC: TrashAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: discardNLBC } };
    return selectOrInteract(ctx.ownerState.hand, discardNLBC, false, 'self_hand', discardActionLBC as EffectAction, undefined,
      addLog(ctx, `レベル${levelLBC}のシグニ → 手札${discardNLBC}枚捨て`));
  }
  // OPP_DECLARE_COLOR: 相手が色を宣言（5色CHOOSE opponentResponds→INTERNAL_SET_OPP_DECLARED_COLOR）
  if (stub.id === 'OPP_DECLARE_COLOR') {
    const colorsODC = ['白', '赤', '青', '緑', '黒'];
    const setColorODC = (c: string): StubAction => ({ type: 'STUB', id: 'INTERNAL_SET_OPP_DECLARED_COLOR', value: c });
    const optsODC = colorsODC.map(c => ({
      id: `opp_color_${c}`, label: `${c}を宣言`, action: setColorODC(c) as EffectAction, available: true,
    }));
    return needsInteraction(addLog(ctx, '対戦相手が色を宣言する（白/赤/青/緑/黒）'), {
      type: 'CHOOSE', options: optsODC, count: 1, opponentResponds: true,
    });
  }
  if (stub.id === 'INTERNAL_SET_OPP_DECLARED_COLOR') {
    const colorSODC = typeof stub.value === 'string' ? stub.value : String(stub.value ?? '');
    // 🔴2026-12-14＝宣言させた効果元ごとに、効果元の持ち主の側へ置く（旧＝相手の共通の `declared_color` へ書いた＝
    //   相手が自分の効果で色を宣言すると上書きされ、相手の「あなたが宣言した色」の効果まで書き換えた）。
    const srcSODC = ctx.sourceCardNum ?? '';
    const newOwnerSODC = { ...ctx.ownerState,
      opp_declared_color_by_source: { ...(ctx.ownerState.opp_declared_color_by_source ?? {}), [srcSODC]: colorSODC } };
    return done(addLog({ ...ctx, ownerState: newOwnerSODC }, `対戦相手が色「${colorSODC}」を宣言`));
  }
  // COLLAB: コラボ効果（「コラボライバーN人を呼ぶ」）
  // 🆕🔴**§5.3 `O-60` 第58バッチ（2026-09-03）＝原文 regex を撤去して payload で人数を決める。**
  //   旧実装は `sourceAbilityText(ctx)` に「`コラボライバー` を含む ∧ `呼ぶ` を含む」を当てて
  //   1人 / 2人 を決めていたので、**「呼ぶ」を含まない文**（`WXDi-CP01-005-E1`＝
  //   「【ガード】する際、…《無》を支払い**コラボライバー１人とコラボしてもよい**」＝
  //   ガードの代替コストという別機構）が**下の「コラボしてもよい」既定へ落ちて**
  //   原文と無関係にアシストルリグを場へ出す対話を開いていた。
  //   ⇒ その文型は parser が `DEFERRED_GUARD_ALT_COST_COLLAB` へ分ける（§5.3 `O-230`）。
  // ⚠**payload が無い宣言は何もしない**（fail-closed）。
  // 🔴🆕**§5.3 `O-292`（2026-09-12）＝「呼ぶ」はライバートークンを得るだけ**（公式 FAQ `WXDi-CP01-005`/`-006`
  //   「この効果を発動したら、『ライバートークン』を2つ得ます。…使用したトークンはゲームから取り除かれます。」）。
  //   🔴旧実装は**ルリグデッキのアシストルリグを空きアシストゾーンへ出していた**＝原文に無い配置で盤面を変え、
  //   そのアシストルリグの【出】まで BattleScreen が発火していた（過剰実行）。トークンは場に置かれない。
  if (stub.id === 'COLLAB') {
    const specCL = stub.collabCall;
    if (!specCL) return done(addLog(ctx, '[未実装] コラボライバーを呼ぶ（payload なし）'));
    if (specCL.count <= 0) return done(addLog(ctx, 'コラボライバーを呼ぶ人数が0'));
    const tokensCL = (ctx.ownerState.liver_tokens ?? 0) + specCL.count;
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, liver_tokens: tokensCL } },
      `コラボライバー${specCL.count}人を呼んだ（ライバートークン${tokensCL}個）`));
  }
  // 🔴🆕**「コラボしてもよい」の任意召喚フォールバックは撤去した**（§5.3 `O-60` 第58バッチ・2026-09-03）。
  //   `WXDi-CP01-005-E1`（【ガード】の代替コスト）だけがここへ落ちており、**原文と無関係に
  //   アシストルリグを場へ出す対話**を開いていた。いまは parser が `DEFERRED_GUARD_ALT_COST_COLLAB`
  //   へ分けるので、この枝に来る効果は無い（§5.3 `O-230`）。
  //   ⚠**復活させないこと**＝「コラボする」はガード時の支払い手段であって、能力の効果ではない。
  // BAKE_LAST_PROCESSED_REFS: 直前に処理したカードのレベル／パワーを後続アクションへ具体値として焼き込んでから実行する
  // 🆕§5.3 `O-311`（2026-09-12）＝`lastProcessedCards` は**対話（探索・任意コスト・ゾーン選択）を跨ぐと置き換わる**ので、
  //   「そのシグニと同じレベル」（`WXEX2-29-E3`＝自分の探索のあとで相手の探索が参照を失う）や
  //   「この方法でデッキに移動したシグニと同じパワー」（`WX24-P4-048-E2`＝任意コストの支払い後に参照を失う）を
  //   後段で読むと空振りする。⇒ **参照が生きているうちに** `levelEqLastProcessed`／`powerEqLastProcessed` を
  //   `level`／`powerRange` の具体値へ置き換える（状態の carrier を増やさない）。
  // ⚠参照不能（直前に何も処理していない）なら**到達不能な値**を焼く＝fail-closed（「何でも当たる」に化けさせない）。
  if (stub.id === 'BAKE_LAST_PROCESSED_REFS') {
    const innerBLP = stub.bakeThen;
    if (!innerBLP) return done(addLog(ctx, '焼き込み：後続アクションなし'));
    const refBLP = ctx.lastProcessedCards?.[0];
    const cardBLP = refBLP ? cardOf(ctx.cardMap, refBLP) : undefined;
    const lvBLP = cardBLP ? parseInt(cardBLP.Level ?? '', 10) : NaN;
    const pwBLP = cardBLP ? parseInt(cardBLP.Power ?? '', 10) : NaN;
    const bakeBLP = (node: unknown): unknown => {
      if (Array.isArray(node)) return node.map(bakeBLP);
      if (!node || typeof node !== 'object') return node;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) out[k] = bakeBLP(v);
      if (out.levelEqLastProcessed === true) {
        delete out.levelEqLastProcessed;
        out.level = Number.isNaN(lvBLP) ? -1 : lvBLP;
      }
      if (out.powerEqLastProcessed === true) {
        delete out.powerEqLastProcessed;
        out.powerRange = Number.isNaN(pwBLP) ? { min: 1, max: 0 } : { min: pwBLP, max: pwBLP };
      }
      return out;
    };
    return exec(bakeBLP(innerBLP) as EffectAction, addLog(ctx, cardBLP
      ? `${cardBLP.CardName}（レベル${Number.isNaN(lvBLP) ? '-' : lvBLP}・パワー${Number.isNaN(pwBLP) ? '-' : pwBLP}）を基準にする`
      : '基準となるカードが無い（以後の対象は無し）'));
  }
  // OPP_FIELD_OR_ENERGY_PER_COLOR_TO_HAND: 対戦相手のシグニゾーンかエナゾーンから、色ごとにカードを1枚まで対象とし手札に戻す
  // 🆕§5.3 `O-310`（2026-09-12・`WX24-P4-022-E3`）＝`value` は色の並び（「白、赤、青、緑、黒についても同様に行う」）。
  //   1色ずつ「シグニゾーン＋エナゾーン」を**1つの候補プール**（`opp_field_energy`）で選ばせ、全色を選び終えてから同時に戻す
  //   （2026-12-24・公式FAQ `WX24-P4-022`＝旧は1色ずつその場で戻していた）。選んだ札は `fixedCardNums` に積む。
  //   🔴同FAQ＝**シグニの下のカード・【ソウル】【アクセ】【チャーム】も選べる**（クラフトは不可）＝旧は場の一番上だけだった。
  // ⚠シグニ側は `fieldCandidatesByOwner`（効果耐性の合流点）＋`selectOrInteract` のシャドウ判定、エナ側はエナ保護を通す。
  if (stub.id === 'OPP_FIELD_OR_ENERGY_PER_COLOR_TO_HAND') {
    const colorsOFE = String(stub.value ?? '').split(',').map(s => s.trim()).filter(Boolean);
    const pickedOFE = [...(stub.fixedCardNums ?? []), ...(stub.fixedCardNums ? (ctx.lastProcessedCards ?? []) : [])];
    if (colorsOFE.length === 0) return pickedOFE.length === 0 ? done({ ...ctx, lastProcessedCards: [] })
      : exec({ type: 'STUB', id: 'INTERNAL_OPP_FIELD_OR_ENERGY_TO_HAND', fixedCardNums: pickedOFE } as StubAction as EffectAction, ctx);
    const [colorOFE, ...restOFE] = colorsOFE;
    const nextOFE = { type: 'STUB', id: 'OPP_FIELD_OR_ENERGY_PER_COLOR_TO_HAND', value: restOFE.join(','), fixedCardNums: pickedOFE } as StubAction as EffectAction;
    const attachedOFE = attachedToSigniCards(ctx.otherState).filter(n => !isCraftNum(n, ctx.cardMap)
      && !!cardOf(ctx.cardMap, n) && matchesFilter(cardOf(ctx.cardMap, n)!, { color: colorOFE }));
    const fieldOFE = fieldCandidatesByOwner('opponent', { color: colorOFE }, ctx).cands;
    const energyOFE = oppZoneMoveBlocked('energy', 'opponent', ctx, 'hand') ? []
      : energyCandidatesForOwner('opponent', ctx.otherState, { color: colorOFE }, ctx.cardMap, ctx);
    const candsOFE = [...fieldOFE.filter(n => !isCraftNum(n, ctx.cardMap)), ...attachedOFE, ...energyOFE].filter(n => !pickedOFE.includes(n));
    const logOFE = addLog(ctx, `対戦相手のシグニゾーンかエナゾーンから${colorOFE}のカードを１枚まで対象とする`);
    const skipOFE = { ...logOFE, lastProcessedCards: [] };
    if (dropShadowedTargets(candsOFE, 'opp_field_energy', ctx).length === 0) return exec(nextOFE, skipOFE);
    return selectOrInteract(candsOFE, 1, true, 'opp_field_energy',
      ({ type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction) as EffectAction, nextOFE, skipOFE);
  }
  // OPP_TRASH_TO_DECK_TOP_OPP_ORDERS: 対戦相手のトラッシュからカードをN枚まで対象としデッキの一番上に置く（置く順番は対戦相手が非公開で選ぶ）
  // 🆕§5.3 `O-309`③（2026-09-12・`WXK06-028-E1`）＝原文の括弧書き「（置く順番は対戦相手が選ぶ）」＋公式 FAQ
  //   「対戦相手が選び、その順番は非公開です」。旧 live の `TRANSFER_TO_DECK{position:'top'}` は**使用者の選択順**で積んでいた。
  // ⚠候補は `movableTrashCandidates`（相手トラッシュの保護の合流点）。
  if (stub.id === 'OPP_TRASH_TO_DECK_TOP_OPP_ORDERS') {
    const maxOTD = Math.max(1, parseInt(String(stub.value ?? '2'), 10) || 2);
    const candsOTD = movableTrashCandidates('opponent', ctx.otherState, undefined, ctx.cardMap, ctx, ctx.treatAsClassAllZones, 'deck');
    if (candsOTD.length === 0) return done(addLog(ctx, '対戦相手のトラッシュに対象なし'));
    return selectOrInteract(candsOTD, Math.min(maxOTD, candsOTD.length), true, 'opp_trash',
      ({ type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction) as EffectAction,
      ({ type: 'STUB', id: 'INTERNAL_OPP_ORDERS_DECK_TOP' } as StubAction) as EffectAction, ctx);
  }
  // INTERNAL_OPP_ORDERS_DECK_TOP: 選ばれた相手トラッシュの札の置く順番を対戦相手に選ばせる（2枚のときだけ対話）
  if (stub.id === 'INTERNAL_OPP_ORDERS_DECK_TOP') {
    const pickedOOD = (ctx.lastProcessedCards ?? []).filter(n => ctx.otherState.trash.includes(n));
    if (pickedOOD.length === 0) return done(ctx);
    if (pickedOOD.length === 1) {
      return exec(({ type: 'STUB', id: 'INTERNAL_OPP_DECK_TOP_PLACE', revealed: pickedOOD } as StubAction) as EffectAction, ctx);
    }
    const nameOOD = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;
    const [aOOD, bOOD, ...restOOD] = pickedOOD;
    // ⚠応答者は相手＝コストの無い選択なので `costlessOpponentChoice`（無いと BattleScreen が相手の支払いとして扱い潰れる）。
    return needsInteraction(addLog(ctx, '対戦相手がデッキの一番上に置く順番を選ぶ（非公開）'), {
      type: 'CHOOSE', count: 1, opponentResponds: true, costlessOpponentChoice: true,
      options: [
        { id: 'first', label: `《${nameOOD(aOOD)}》を一番上にする`, available: true,
          action: ({ type: 'STUB', id: 'INTERNAL_OPP_DECK_TOP_PLACE', revealed: [aOOD, bOOD, ...restOOD] } as StubAction) as EffectAction },
        { id: 'second', label: `《${nameOOD(bOOD)}》を一番上にする`, available: true,
          action: ({ type: 'STUB', id: 'INTERNAL_OPP_DECK_TOP_PLACE', revealed: [bOOD, aOOD, ...restOOD] } as StubAction) as EffectAction },
      ],
    });
  }
  // INTERNAL_OPP_DECK_TOP_PLACE: 相手トラッシュの札を `revealed` の順（先頭＝一番上）で相手デッキの一番上へ置く
  if (stub.id === 'INTERNAL_OPP_DECK_TOP_PLACE') {
    const orderODP = (stub.revealed ?? []).filter(n => ctx.otherState.trash.includes(n));
    if (orderODP.length === 0) return done(ctx);
    const newOtherODP: PlayerState = {
      ...ctx.otherState,
      trash: ctx.otherState.trash.filter(n => !orderODP.includes(n)),
      deck: [...orderODP, ...ctx.otherState.deck],
    };
    return done(addLog({ ...ctx, otherState: newOtherODP, lastProcessedCards: orderODP },
      `対戦相手のトラッシュのカード${orderODP.length}枚を対戦相手のデッキの一番上に置いた（順番は対戦相手が決めた・非公開）`));
  }
  // OPP_HAND_BLIND_LOOK_TO_DECK_BOTTOM: 対戦相手の手札をN枚まで見ないで選び、それらを見て1枚を対戦相手のデッキの一番下に置く
  // 🆕§5.3 `O-311`（2026-09-12・`WXDi-P00-037-E1`）＝「見ないで選ぶ」は engine では**無作為**（`TRASH{HAND_CARD, blind}` と同じ規約）。
  //   選んだN枚だけを使用者に見せて1枚を選ばせる＝**残りの手札は見せない**（候補は `candidates` にだけ載る）。
  if (stub.id === 'OPP_HAND_BLIND_LOOK_TO_DECK_BOTTOM') {
    const nOHB = Math.max(1, parseInt(String(stub.value ?? '3'), 10) || 3);
    const pickedOHB = shuffle([...ctx.otherState.hand]).slice(0, nOHB);
    if (pickedOHB.length === 0) return done(addLog(ctx, '対戦相手の手札が無い'));
    return needsInteraction(addLog(ctx, `対戦相手の手札を${pickedOHB.length}枚見ないで選んだ`), {
      type: 'SELECT_TARGET', candidates: pickedOHB, count: 1, optional: false, targetScope: 'opp_hand',
      thenAction: ({ type: 'TRANSFER_TO_DECK', source: { type: 'HAND_CARD', owner: 'opponent', count: 1 }, shuffle: false, position: 'bottom' } as TransferToDeckAction) as EffectAction,
    });
  }
  // RECORD_ON_PLAY_CHOSEN_SIGNI: 【出】で選んだシグニを効果元ごとに記録する（「このシグニの【出】能力で選んだシグニ」の受け皿）
  // 🆕§5.3 `O-311`（2026-09-12・`WXDi-P10-052-E1`）＝直前の `SELECT_TARGET_ONLY` が `lastProcessedCards` に残した1体を記録する。
  //   読み手＝`collectBanishSubstitutes` の `victimFilter:'chosenByOnPlay'`（E2）。
  if (stub.id === 'RECORD_ON_PLAY_CHOSEN_SIGNI') {
    const chosenRC = ctx.lastProcessedCards?.[0];
    const srcRC = ctx.sourceCardNum;
    if (!chosenRC || !srcRC) return done(addLog(ctx, '【出】で選んだシグニの記録：対象なし'));
    return done(addLog({
      ...ctx,
      ownerState: { ...ctx.ownerState, on_play_chosen_signi: { ...(ctx.ownerState.on_play_chosen_signi ?? {}), [srcRC]: chosenRC } },
    }, `${cardOf(ctx.cardMap, chosenRC)?.CardName ?? chosenRC}を選んだ`));
  }
  // INTERNAL_DO_COLLAB: 「コラボライバーN人とコラボする」＝ライバートークンをN個取り除く（§5.3 `O-292`）。
  // 🔴旧＝**ルリグデッキのアシストルリグを場へ出していた**（「コラボ＝アシストルリグ召喚」という誤読）。
  // ⚠いまの生成元は無い（ルリグ【起】は `cost.collab`、【ガード】の代替は `handleGuardWithCollabAlternative` が
  //   支払いの場で直接減らす）。残すのは値つき STUB が将来来たときに**配置へ化けない**ための受け皿。
  // ⚠足りなければ何もしない（fail-closed＝トークンを負数にしない）。
  if (stub.id === 'INTERNAL_DO_COLLAB') {
    const needIDC = Math.max(1, parseInt(String(stub.value ?? '1')) || 1);
    const haveIDC = ctx.ownerState.liver_tokens ?? 0;
    if (haveIDC < needIDC) return done(addLog(ctx, `コラボできない（ライバートークン${haveIDC}個）`));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, liver_tokens: haveIDC - needIDC } },
      `コラボライバー${needIDC}人とコラボ（ライバートークン残り${haveIDC - needIDC}個）`));
  }
  // GATE: ゲート効果（ログのみ）
  // GATE: 相手のシグニゾーン1つに【ゲート】を設置（次のアタックフェイズに条件付きでアタック不可）
  if (stub.id === 'GATE') {
    const zoneOptsGATE = [0, 1, 2].map(zi => ({
      id: `gate_zone_${zi}`, ...zoneAt('opponent', zi),
      label: `相手ゾーン${zi + 1}に【ゲート】設置`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_GATE', value: zi } as StubAction) as EffectAction,
      available: !isSigniZoneErased(ctx.otherState, zi),
    }));
    return needsInteraction(addLog(ctx, '【ゲート】を設置するゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsGATE, count: 1,
    });
  }
  if (stub.id === 'INTERNAL_SET_GATE') {
    const gateZoneIdx: number = (typeof stub.value === 'number' ? stub.value : 0) as number;
    const currentGates = [...(ctx.otherState.signi_gate_zones ?? [])];
    if (!currentGates.includes(gateZoneIdx)) currentGates.push(gateZoneIdx);
    // 🔴**設置そのものはアタックを禁止しない**（§6.4 O-33 据置分・続き508）＝原文（`WDK09-001-E1`／
    //   `WDK09-006-E1`）は「【ゲート】１つを置く」としか書いておらず、アタック禁止は**別の効果**
    //   （`WDK09-001-E2`＝公開したカードが【ライフバースト】を持たない場合に限る）が課す。
    // ⚠従来はここで `blocked_actions:'ATTACK:<設置時のトップ>'` を積んでいた＝
    //   ①条件を無視して常に禁止 ②**設置時に居た1枚**に焼き込むのでゾーンが入れ替わると外れる、の二重の誤り。
    //   禁止は `SIGNI_ATTACK_BAN{zoneSource:'gate'}`（判定地点で `signi_gate_zones` を引く）が担う。
    const newOtherGATE = { ...ctx.otherState, signi_gate_zones: currentGates };
    return done(addLog({ ...ctx, otherState: newOtherGATE }, `相手ゾーン${gateZoneIdx + 1}に【ゲート】設置`));
  }
  // PLACE_OWN_GATE: あなたのシグニゾーン1つにTHE DOOR【ゲート】を置く（own_gate_zones）。
  // signi_gate_zones（相手ゾーンのアタック妨害ゲート）とは別概念。THE DOORシグニが参照する自ゲート。
  if (stub.id === 'PLACE_OWN_GATE') {
    const existingOwnGates = ctx.ownerState.own_gate_zones ?? [];
    const zoneOptsOG = [0, 1, 2].map(zi => ({
      id: `own_gate_zone_${zi}`, ...zoneAt('self', zi),
      label: existingOwnGates.includes(zi) ? `ゾーン${zi + 1}（既に【ゲート】あり）` : `ゾーン${zi + 1}に【ゲート】を置く`,
      action: ({ type: 'STUB', id: 'INTERNAL_SET_OWN_GATE', value: zi } as StubAction) as EffectAction,
      available: !existingOwnGates.includes(zi) && !isSigniZoneErased(ctx.ownerState, zi),
    }));
    if (zoneOptsOG.every(o => !o.available)) {
      return done(addLog(ctx, '全シグニゾーンに既に【ゲート】があるため設置をスキップ'));
    }
    return needsInteraction(addLog(ctx, '【ゲート】を置くあなたのシグニゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsOG, count: 1,
    });
  }
  if (stub.id === 'INTERNAL_SET_OWN_GATE') {
    const ownGateIdx: number = (typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'))) as number;
    const currentOwnGates = [...(ctx.ownerState.own_gate_zones ?? [])];
    if (!currentOwnGates.includes(ownGateIdx)) currentOwnGates.push(ownGateIdx);
    const newOwnerOG = { ...ctx.ownerState, own_gate_zones: currentOwnGates };
    return done(addLog({ ...ctx, ownerState: newOwnerOG }, `あなたのゾーン${ownGateIdx + 1}に【ゲート】を置いた`));
  }
  // PLACE_MAGIC_BOX: lastProcessedCards[0]のカードをMBとして設置（ゾーン選択→INTERNAL_SET_MAGIC_BOX）
  // 表示: この方法で処理したカードを【マジックボックス】として設置する
  if (stub.id === 'PLACE_MAGIC_BOX') {
    // 🆕§5.3 `O-543`＝「あなたの**手札から**カードを１枚まで【マジックボックス】として設置する」。
    //   手札から1枚まで選ばせ、選んだカードを `lastProcessedCards` に載せて出所なしの本処理へ戻る。
    if (stub.magicBoxSource === 'hand') {
      if (ctx.ownerState.hand.length === 0) return done(addLog(ctx, '【マジックボックス】設置：手札なし'));
      const placeFromPicked: StubAction = { type: 'STUB', id: 'PLACE_MAGIC_BOX' };
      return selectOrInteract(ctx.ownerState.hand, 1, true, 'self_hand', placeFromPicked as EffectAction, undefined, ctx);
    }
    const cardPMB = ctx.lastProcessedCards?.[0] ?? null;
    if (!cardPMB) return done(addLog(ctx, '【マジックボックス】設置：カードなし'));
    const zoneLabelsPMB = [0, 1, 2].map(zi => {
      const existingMB = (ctx.ownerState.field.signi_magic_boxes ?? [null, null, null])[zi];
      const label = existingMB
        ? `ゾーン${zi + 1}に【マジックボックス】設置（既存の【マジックボックス】をトラッシュ）`
        : `ゾーン${zi + 1}に【マジックボックス】設置`;
      // 🆕`V-214`（2026-09-13）＝**置くカードを選択肢の payload に入れる**（`ゾーン:カード`）。
      //   🔴旧＝`value: zi` だけで、`INTERNAL_SET_MAGIC_BOX` は置くカードを `ctx.lastProcessedCards[0]` から読んでいた。
      //   実アプリは CHOOSE の解決を**別の ExecCtx で再開**し（`BattleScreen.handleEffectInteraction`）、
      //   そこでは `lastProcessedCards` を復元しない＝**ゾーンを選んでも「カードなし」で何も置かれなかった**（実機で発見）。
      //   golden のオートパイロットは同じ ctx のまま再開するので緑だった。
      return { id: `zone_${zi}`, ...zoneAt('self', zi), label, action: ({ type: 'STUB', id: 'INTERNAL_SET_MAGIC_BOX', value: `${zi}:${cardPMB}` } as StubAction) as EffectAction, available: !isSigniZoneErased(ctx.ownerState, zi) };
    });
    // 🆕§5.3 `O-356`（2026-09-13）＝「設置しない」を足した。原文はどれも「設置**してもよい**」／「１枚**まで**」なのに
    //   ゾーン選択に辞退肢が無く、`WX24-P3-089-E2` / `WX24-P4-064-E1`（デッキの一番上を見て設置してもよい）は
    //   **見たカードが必ず MB になっていた**（過剰実行）。
    const skipPMB = { id: 'skip', label: '設置しない', action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction, available: true };
    return needsInteraction(addLog(ctx, '【マジックボックス】を設置するゾーンを選択'), {
      type: 'CHOOSE', options: [...zoneLabelsPMB, skipPMB], count: 1,
    });
  }
  // 表示: あなたの【マジックボックス】を指定の数まで手札に戻す
  // 🆕§5.3 `O-543`（`WX26-P1-058-E2`「あなたの【マジックボックス】を３つまで手札に戻す」）。
  //   【マジックボックス】を選ぶ選択範囲は無い＝ゾーンを1つずつ CHOOSE で選ばせ、残り個数を減らして再入する。
  //   🔑**ラベルに中身の名前を書かない**（裏向き＝相手に見せない・`V-286`）。手札に戻した後も公開しない。
  if (stub.id === 'MAGIC_BOX_TO_HAND') {
    const leftMBH = stub.magicBoxToHandCount ?? 1;
    const mbsMBH = ctx.ownerState.field.signi_magic_boxes ?? [null, null, null];
    const zonesMBH = [0, 1, 2].filter(zi => !!mbsMBH[zi]);
    if (leftMBH <= 0 || zonesMBH.length === 0) return done(ctx);
    const optsMBH = zonesMBH.map(zi => ({
      id: `zone_${zi}`, ...zoneAt('self', zi), label: `ゾーン${zi + 1}の【マジックボックス】を手札に戻す`,
      action: ({ type: 'SEQUENCE', steps: [
        { type: 'STUB', id: 'INTERNAL_MAGIC_BOX_TO_HAND', value: zi },
        { type: 'STUB', id: 'MAGIC_BOX_TO_HAND', magicBoxToHandCount: leftMBH - 1 },
      ] } as unknown) as EffectAction,
      available: true,
    }));
    const stopMBH = { id: 'stop', label: '戻さない（終わる）', action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction, available: true };
    return needsInteraction(addLog(ctx, `手札に戻す【マジックボックス】を選択（あと${leftMBH}つまで）`), {
      type: 'CHOOSE', options: [...optsMBH, stopMBH], count: 1,
    });
  }
  if (stub.id === 'INTERNAL_MAGIC_BOX_TO_HAND') {
    const ziMBH = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '-1'), 10);
    const mbsIMBH = [...(ctx.ownerState.field.signi_magic_boxes ?? [null, null, null])] as (string | null)[];
    const cardIMBH = mbsIMBH[ziMBH];
    if (!cardIMBH) return done(ctx);
    mbsIMBH[ziMBH] = null;
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, hand: [...ctx.ownerState.hand, cardIMBH],
      field: { ...ctx.ownerState.field, signi_magic_boxes: mbsIMBH } } },
      `ゾーン${ziMBH + 1}の【マジックボックス】を手札に戻した`));
  }
  // INTERNAL_SET_MAGIC_BOX: ゾーン確定後の実設置処理
  if (stub.id === 'INTERNAL_SET_MAGIC_BOX') {
    // 🆕`V-214`＝`value` は `ゾーン:カード`（置くカードを payload で運ぶ）。数値だけの旧形は `lastProcessedCards` を見る。
    const rawSMB = String(stub.value ?? '0');
    const sepSMB = rawSMB.indexOf(':');
    const zoneIdxSMB: number = parseInt(sepSMB >= 0 ? rawSMB.slice(0, sepSMB) : rawSMB, 10);
    const cardSMB = (sepSMB >= 0 ? rawSMB.slice(sepSMB + 1) : '') || (ctx.lastProcessedCards?.[0] ?? null);
    if (!cardSMB) return done(addLog(ctx, 'カードなし'));
    const currentMBs = [...(ctx.ownerState.field.signi_magic_boxes ?? [null, null, null])] as (string | null)[];
    const newTrashSMB = [...ctx.ownerState.trash];
    if (currentMBs[zoneIdxSMB]) newTrashSMB.push(currentMBs[zoneIdxSMB]!);
    currentMBs[zoneIdxSMB] = cardSMB;
    // カードをデッキ/手札から除去（どちらにあっても対応）
    const newDeckSMB = ctx.ownerState.deck.filter(c => c !== cardSMB);
    const newHandSMB = ctx.ownerState.hand.filter(c => c !== cardSMB);
    const newOwnerSMB: PlayerState = {
      ...ctx.ownerState,
      deck: newDeckSMB,
      hand: newHandSMB,
      trash: newTrashSMB,
      field: { ...ctx.ownerState.field, signi_magic_boxes: currentMBs },
    };
    // 🆕🔴**§5.1 `V-286`＝【マジックボックス】は裏向きで設置する**（原文の注記）＝**共有ログに名前を書かない**。
    //   出所はデッキか手札（上の `filter` を見よ）＝相手はその札を見ていない。先行例＝`V-285`【トラップ】。
    //   ⚠所有者は盤面の 📦 を押して中身を確認できる（`BoardComponents` の `showMBPeek`＝`isMe` ガード付き）。
    return done(addLog({ ...ctx, ownerState: newOwnerSMB }, `【マジックボックス】設置: ゾーン${zoneIdxSMB + 1}`));
  }
  // OPEN_MAGIC_BOX: このシグニと同ゾーンのMBを表向きにしてトラッシュへ（任意）
  if (stub.id === 'OPEN_MAGIC_BOX') {
    const srcOMB = ctx.sourceCardNum;
    const signiFieldOMB = ctx.ownerState.field.signi;
    const zoneIdxOMB = signiFieldOMB.findIndex(stack => stack?.includes(srcOMB ?? ''));
    const mbsOMB = ctx.ownerState.field.signi_magic_boxes ?? [null, null, null];
    const mbCardOMB = zoneIdxOMB >= 0 ? (mbsOMB[zoneIdxOMB] ?? null) : null;
    if (!mbCardOMB) return done(addLog({ ...ctx, lastProcessedCards: [] }, `ゾーン${zoneIdxOMB >= 0 ? zoneIdxOMB + 1 : '?'}にMBなし`));
    const mbNameOMB = ctx.cardMap.get(mbCardOMB ?? '')?.CardName ?? (mbCardOMB ?? '');
    // 🔴**見出しに名前を書かない**（裏向きのまま断ることがある＝断ったら相手に中身が割れたままになる・`V-286`）。
    //   🔑**決めるのは所有者なので中身は要る**⇒ `addPrivateLog`＝自分の画面にだけ出す行で配る。
    return needsInteraction(addPrivateLog(addLog(ctx, '【マジックボックス】を表向きにしますか？'), `【マジックボックス】の中身: ${mbNameOMB}`), {
      type: 'CHOOSE',
      options: [
        {
          id: 'open', label: '表向きにしてトラッシュへ',
          action: ({ type: 'STUB', id: 'INTERNAL_OPEN_MB_DO', value: zoneIdxOMB } as StubAction) as EffectAction,
          available: true,
        },
        { id: 'skip', label: 'しない', action: ({ type: 'STUB', id: 'INTERNAL_OPEN_MB_SKIP' } as StubAction) as EffectAction, available: true },
      ],
      count: 1,
    });
  }
  // INTERNAL_OPEN_MB_SKIP: 【マジックボックス】を表向きにしない（「〜してもよい」を断った枝）
  if (stub.id === 'INTERNAL_OPEN_MB_SKIP') {
    return done(addLog({ ...ctx, lastProcessedCards: [] }, '【マジックボックス】を公開しない'));
  }
  // INTERNAL_OPEN_MB_DO: MB表向き確定後のトラッシュ移動
  if (stub.id === 'INTERNAL_OPEN_MB_DO') {
    const zoneIdxOD = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '0'));
    const mbsOD = [...(ctx.ownerState.field.signi_magic_boxes ?? [null, null, null])] as (string | null)[];
    const mbCardOD = mbsOD[zoneIdxOD];
    if (!mbCardOD) return done(addLog(ctx, 'MBなし'));
    mbsOD[zoneIdxOD] = null;
    const newOwnerOD: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, mbCardOD],
      field: { ...ctx.ownerState.field, signi_magic_boxes: mbsOD },
    };
    return done(addLog(
      { ...ctx, ownerState: newOwnerOD, lastProcessedCards: [mbCardOD] },
      `【マジックボックス】公開: ${ctx.cardMap.get(mbCardOD)?.CardName ?? mbCardOD}→トラッシュ`,
    ));
  }
  // TARGET_OPP_SIGNI_ONLY: 「対戦相手のシグニ１体を対象とする。対戦相手は手札を２枚捨てないかぎり、それをデッキの一番下に置く。」
  // 対象選択→対戦相手が手札2枚を捨てて回避するか、シグニがデッキの一番下に送られるかを選ぶ（WXDi-P01-028）
  if (stub.id === 'TARGET_OPP_SIGNI_ONLY') {
    const candsTOSO = ctx.otherState.field.signi
      .flatMap((s: string[] | null) => (s?.length ? [s[s.length - 1]] : []))
      .filter(Boolean) as string[];
    if (candsTOSO.length === 0) return done(addLog(ctx, '対象シグニなし'));
    const internalTOSO: StubAction = { type: 'STUB', id: 'INTERNAL_TOSO_AFTER_SELECT' };
    return selectOrInteract(candsTOSO, 1, false, 'opp_field', internalTOSO as EffectAction, undefined, ctx, true);
  }
  // 表示: 対戦相手は【エナチャージ】をしてもよい（するかどうかは対戦相手が選ぶ）
  // 🆕§5.3 `O-448`（2026-09-16）＝「対戦相手は【エナチャージ１】をしてもよい」＝**選ぶのは対戦相手**
  //   （旧＝`ENERGY_CHARGE_FROM_DECK{owner:'opponent'}` を素で置いた辞退肢の無い強制。`WXDi-P06-011-E1`）。
  if (stub.id === 'OPPONENT_OPTIONAL_ENERGY_CHARGE') {
    const nOOEC = typeof stub.value === 'number' ? stub.value : 1;
    return needsInteraction(addLog(ctx, `対戦相手：【エナチャージ${nOOEC}】をするか選択`), {
      type: 'CHOOSE', count: 1, opponentResponds: true, options: [
        { id: 'charge', label: `【エナチャージ${nOOEC}】をする`,
          action: { type: 'ENERGY_CHARGE_FROM_DECK', owner: 'opponent', count: nOOEC } as EffectAction, available: true },
        { id: 'skip', label: 'しない', action: { type: 'SEQUENCE', steps: [] } as EffectAction, available: true },
      ],
    });
  }
  // INTERNAL_TOSO_AFTER_SELECT: 選択後、対戦相手の手札が2枚未満なら強制でデッキ下へ。
  // 2枚以上ある場合は対戦相手に「手札2枚を捨てて回避」か「デッキの一番下に送られるのを許す」かを選ばせる
  if (stub.id === 'INTERNAL_TOSO_AFTER_SELECT') {
    const targetTOSO = ctx.lastProcessedCards?.[0];
    if (!targetTOSO) return done(addLog(ctx, '対象なし'));
    const nameTOSO = ctx.cardMap.get(targetTOSO)?.CardName ?? targetTOSO;
    if (ctx.otherState.hand.length < 2) {
      return exec({ type: 'STUB', id: 'INTERNAL_TOSO_TO_DECK' } as StubAction, { ...ctx, lastProcessedCards: [targetTOSO] });
    }
    const optsTOSO = [
      { id: 'discard2', label: '手札を2枚捨てる（回避）', action: ({ type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: 2 } }) as EffectAction, available: true },
      { id: 'allow', label: `${nameTOSO}をデッキの一番下に置かれるのを許す`, action: ({ type: 'STUB', id: 'INTERNAL_TOSO_TO_DECK' }) as StubAction as EffectAction, available: true },
    ];
    return needsInteraction(addLog(ctx, `対戦相手：${nameTOSO}を対象→手札2枚を捨てるか選択`), {
      type: 'CHOOSE', options: optsTOSO, count: 1, opponentResponds: true,
    });
  }
  // INTERNAL_TOSO_TO_DECK: 選択した相手シグニをデッキの一番下へ
  if (stub.id === 'INTERNAL_TOSO_TO_DECK') {
    const tnTOSO = ctx.lastProcessedCards?.[0];
    if (!tnTOSO) return done(addLog(ctx, '対象なし'));
    const removedTOSO = removeFromField(tnTOSO, ctx.otherState);
    const newOtherTOSO: PlayerState = { ...removedTOSO, deck: [...removedTOSO.deck, tnTOSO] };
    return done(addLog({ ...ctx, otherState: newOtherTOSO }, `${ctx.cardMap.get(tnTOSO)?.CardName ?? tnTOSO}をデッキの一番下に置く`));
  }
  // TARGET_OPP_SIGNI_FROM_CONTEXT_CHOOSE: 相手シグニ1体を対象とし、バウンスかトラッシュを選ぶ
  // （WXDi-P10-033: デッキ5枚公開後の条件付き選択効果）
  if (stub.id === 'TARGET_OPP_SIGNI_FROM_CONTEXT_CHOOSE') {
    const candsTOSFC = ctx.otherState.field.signi
      .flatMap((s: string[] | null) => (s?.length ? [s[s.length - 1]] : []))
      .filter(Boolean) as string[];
    if (candsTOSFC.length === 0) return done(addLog(ctx, '対象シグニなし'));
    // 🔴2026-12-23＝①②は**公開した5枚の中身**が条件（旧＝条件を見ず、いつでもどちらでも選べた）。対象を選ぶと直前の公開は上書きされるので先に数える。
    const shownTOSFC = (ctx.lastProcessedCards ?? []).map(n => ctx.cardMap.get(n) ?? ctx.cardMap.get(getCardNum(n)));
    const internalT: StubAction = { type: 'STUB', id: 'INTERNAL_TOSFC_AFTER_SELECT', revealedChoiceOk: {
      bounce: shownTOSFC.some(c => isSigniCard(c) && (c.CardClass ?? '').includes('プリパラ')),
      trash: ['プリパラアイドル　南みれぃ', 'プリパラアイドル　北条そふぃ'].every(nm => shownTOSFC.some(c => c?.CardName === nm)),
    } };
    return selectOrInteract(candsTOSFC, 1, false, 'opp_field', internalT as EffectAction, undefined, ctx);
  }
  // INTERNAL_TOSFC_AFTER_SELECT: 選択後にバウンスかトラッシュを選択
  if (stub.id === 'INTERNAL_TOSFC_AFTER_SELECT') {
    const targetTN = ctx.lastProcessedCards?.[0];
    if (!targetTN) return done(addLog(ctx, '対象なし'));
    const tNameT = ctx.cardMap.get(targetTN)?.CardName ?? targetTN;
    // 条件を満たさない方も選べる（選んでも何も起きない）。
    const nothingT = { type: 'SEQUENCE', steps: [] } as unknown as EffectAction;
    const optT = (id: 'bounce' | 'trash', label: string, stubId: string) => {
      const met = !!stub.revealedChoiceOk?.[id];
      return { id, label: met ? label : `${label}（条件を満たしていない）`, action: met ? ({ type: 'STUB', id: stubId }) as StubAction as EffectAction : nothingT, available: true };
    };
    const optsT = [
      optT('bounce', `${tNameT}を手札に戻す`, 'INTERNAL_TOSFC_BOUNCE'),
      optT('trash', `${tNameT}をトラッシュに置く`, 'INTERNAL_TOSFC_TRASH'),
    ];
    return needsInteraction(addLog(ctx, `${tNameT}への効果を選択`), { type: 'CHOOSE', options: optsT, count: 1 });
  }
  // INTERNAL_TOSFC_BOUNCE: 選択した相手シグニをバウンス
  if (stub.id === 'INTERNAL_TOSFC_BOUNCE') {
    const tnB = ctx.lastProcessedCards?.[0];
    if (!tnB) return done(addLog(ctx, '対象なし'));
    const removedB = removeFromField(tnB, ctx.otherState);
    // turn_signi_returned_to_hand: このターンにシグニが場から手札に戻ったフラグ（G087）
    const newOtherB: PlayerState = { ...removedB, hand: [...removedB.hand, tnB], turn_signi_returned_to_hand: true, signi_returned_to_hand_count_this_turn: (removedB.signi_returned_to_hand_count_this_turn ?? 0) + 1 };
    return done(addLog({ ...ctx, otherState: newOtherB }, `${ctx.cardMap.get(tnB)?.CardName ?? tnB}を手札に戻す`));
  }
  // INTERNAL_TOSFC_TRASH: 選択した相手シグニをトラッシュ
  if (stub.id === 'INTERNAL_TOSFC_TRASH') {
    const tnTr = ctx.lastProcessedCards?.[0];
    if (!tnTr) return done(addLog(ctx, '対象なし'));
    const removedTr = removeFromField(tnTr, ctx.otherState);
    const newOtherTr: PlayerState = { ...removedTr, trash: [...removedTr.trash, tnTr] };
    return done(addLog({ ...ctx, otherState: newOtherTr }, `${ctx.cardMap.get(tnTr)?.CardName ?? tnTr}をトラッシュに置く`));
  }
  // USE_CONDITION_ARTS_USED: このターンにアーツを使用していた場合、このカードは使用不可
  // actions_done に 'USE_ARTS' が含まれるかチェック（BattleScreenがartsUse時に追加）
  if (stub.id === 'USE_CONDITION_ARTS_USED') {
    const usedArtsUCU = ctx.ownerState.actions_done?.includes('USE_ARTS') ?? false;
    if (usedArtsUCU) {
      return done(addLog(ctx, 'このターンすでにアーツを使用済み → 使用不可'));
    }
    return done(addLog(ctx, 'アーツ未使用 → 使用可'));
  }
  // CENTER_ZONE_CONDITION: このシグニが中央ゾーン（zone[1]）にある場合のみ続行
  if (stub.id === 'CENTER_ZONE_CONDITION') {
    const srcCZC = ctx.sourceCardNum;
    if (srcCZC) {
      const centerStack = ctx.ownerState.field.signi[1];
      const inCenter = centerStack?.includes(srcCZC) ?? false;
      if (!inCenter) return done(addLog(ctx, '中央ゾーン条件: 不成立（スキップ）'));
    }
    return done(addLog(ctx, '中央ゾーン条件: 成立'));
  }
  // 🆕2026-12-05＝配置数の上限を超えている側に、残すシグニを選ばせる（`DEPLOY_RESTRICT` の count）。
  //   🔑候補は**場のすべてのシグニ**＝ルール処理なので「対戦相手の効果を受けない」・シャドウで外さない（`selectOrInteract` を通さない）。
  //   ⚠相手が答える対話でも ctx の視点は反転しない＝置き場の持ち主は `value` で決める。
  if (stub.id === 'INTERNAL_DEPLOY_LIMIT_ASK') {
    const sideDA = stub.value === 'opponent' ? 'opponent' : 'self';
    const stDA = sideDA === 'opponent' ? ctx.otherState : ctx.ownerState;
    const capDA = stDA.signi_deploy_count_limit;
    const topsDA = stDA.field.signi.map(st => st?.at(-1)).filter((x): x is string => !!x);
    const excessDA = capDA === undefined ? 0 : topsDA.length - capDA;
    if (excessDA <= 0) return done(ctx);
    return needsInteraction(addLog(ctx, `${sideDA === 'opponent' ? '対戦相手' : 'あなた'}は場のシグニを${capDA}体になるように${excessDA}体選んでトラッシュに置く`), {
      type: 'SELECT_TARGET', candidates: topsDA, count: excessDA, optional: false,
      targetScope: sideDA === 'opponent' ? 'opp_field' : 'self_field',
      opponentResponds: sideDA === 'opponent',
      thenAction: { type: 'STUB', id: 'INTERNAL_DEPLOY_LIMIT_TRASH', value: sideDA } as StubAction as EffectAction,
    });
  }
  if (stub.id === 'INTERNAL_DEPLOY_LIMIT_TRASH') {
    const sideDT = stub.value === 'opponent' ? 'opponent' : 'self';
    let stDT = sideDT === 'opponent' ? ctx.otherState : ctx.ownerState;
    const trashedDT: string[] = [];
    for (const cn of ctx.lastProcessedCards ?? []) {
      if (!fieldSigniStacks(stDT).some(st => st?.at(-1) === cn)) continue;
      stDT = removeFromField(cn, stDT);
      stDT = { ...stDT, trash: [...stDT.trash, cn] };
      trashedDT.push(cn);
    }
    if (trashedDT.length === 0) return done(ctx);
    const nextDT = sideDT === 'opponent' ? { ...ctx, otherState: stDT } : { ...ctx, ownerState: stDT };
    return done(addLog(nextDT, `${trashedDT.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}をトラッシュに置く（配置数の上限）`));
  }
  // DEPLOY_RESTRICT: 配置制限（CONTINUOUSは動的処理、AUTOはフラグ設置）
  //
  // 🔴**2026-08-26（§5.3 `O-60` 第4バッチ）＝ここはカード全文を「。」で割って主語・上限・パワー下限を
  //   regex で読んでいた**（同じ判定が `effectEngine.collectDeployCountLimit` にもコピーされており、
  //   片方だけ直すと【常】版と【自】版で挙動がずれる形だった）。⇒ parser が `deployRestrict` を刻む。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'DEPLOY_RESTRICT') {
    const specDR = stub.deployRestrict;
    if (!specDR) return done(addLog(ctx, `[未実装] 配置制限の形が未指定（DEPLOY_RESTRICT・${ctx.sourceCardNum ?? '?'}）`));

    if (specDR.kind === 'count') {
      const cap = specDR.cap ?? 0;
      const subject = specDR.subject ?? 'opponent';
      // 「そのターンの間、あなたは〜」＝**追加ターンへの予約**（即時適用ではない）。
      if (subject === 'self' && specDR.extraTurnReservation && ctx.ownerState.extra_turn === true) {
        const ownerState = { ...ctx.ownerState, signi_deploy_count_limit_next_turn: cap };
        return done(addLog({ ...ctx, ownerState },
          `次の自分の追加ターンはシグニを${cap}体までしか場に出せない（予約）`));
      }
      // 🆕2026-12-05（レガシーのルリグ確認・`WX12-008-E1`）＝「（すでに場に３体ある場合は２体になるようにシグニをトラッシュに置く）」は
      //   **持ち主がどれを残すかを選ぶ**。🔴旧＝`applyDeployCountLimit` が右のゾーンから自動で落としていた（相手は選べなかった）。
      //   ⇒ 上限の印だけを先に立て、超過があれば持ち主へ選ばせる（`INTERNAL_DEPLOY_LIMIT_ASK`）。ターンプレイヤー（効果の持ち主）が先。
      const capOf = (st: PlayerState): PlayerState => ({ ...st, signi_deploy_count_limit: Math.min(st.signi_deploy_count_limit ?? cap, cap) });
      const selfDR = subject === 'self' || subject === 'both';
      const oppDR = subject === 'opponent' || subject === 'both';
      const subjectLabel = subject === 'both' ? 'すべてのプレイヤー' : subject === 'self' ? 'あなた' : '対戦相手';
      const ctxDR = addLog({
        ...ctx,
        ownerState: selfDR ? capOf(ctx.ownerState) : ctx.ownerState,
        otherState: oppDR ? capOf(ctx.otherState) : ctx.otherState,
      }, `${subjectLabel}はシグニを${cap}体までしか場に出せない`);
      const asks: EffectAction[] = [
        ...(selfDR ? [{ type: 'STUB', id: 'INTERNAL_DEPLOY_LIMIT_ASK', value: 'self' } as StubAction as EffectAction] : []),
        ...(oppDR ? [{ type: 'STUB', id: 'INTERNAL_DEPLOY_LIMIT_ASK', value: 'opponent' } as StubAction as EffectAction] : []),
      ];
      return exec(asks.length === 1 ? asks[0] : { type: 'SEQUENCE', steps: asks } as EffectAction, ctxDR);
    }

    // 「パワーN以上のシグニを新たに場に出せない」→ 相手に配置パワー禁止を設定（期間は payload の `turns`／`fromNextTurn`）。
    // ⚠旧実装は専用フィールド `signi_deploy_power_limit` に書いていたが、**どこでもクリアされておらず
    //   「このターンと次のターン」が永続していた**（§6.4 O-3 続き487）。寿命つきの ban ストアへ統合した。
    if (specDR.kind === 'power_gte') {
      const cap = specDR.powerGte ?? 0;
      const newOtherDR: PlayerState = {
        ...ctx.otherState,
        signi_deploy_bans: [...(ctx.otherState.signi_deploy_bans ?? []),
          { turnsRemaining: specDR.fromNextTurn ? 2 : Math.max(1, specDR.turns ?? 1), powerGte: cap, label: `パワー${cap}以上`,
            ...(specDR.fromNextTurn ? { fromNextTurn: true } : {}) }],
      };
      // 🔴2026-12-24（`WXDi-P15-039-E1`）＝「**次の**対戦相手のターンの間」なのに発動したターンにも効いていた。
      return done(addLog({ ...ctx, otherState: newOtherDR },
        `${specDR.fromNextTurn ? '次のターンの間' : (specDR.turns ?? 1) >= 2 ? 'このターンと次のターン' : 'このターン'}、対戦相手はパワー${cap}以上のシグニを場に出せない`));
    }

    // 「〜の効果によってしか新たに場に出せない」→ 機構未実装（ログのみ・§5.3 `O-78`）。
    const srcDR = ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum) : undefined;
    return done(addLog(ctx, `[未実装] 配置制限（特定効果のみ）：${srcDR?.CardName ?? ''}は特定効果でのみ場に出せる`));
  }
  // DEFEAT: 敗北処理 - ライフクロスを0にしてゲーム終了を誘発
  if (stub.id === 'DEFEAT') {
    // 🆕§5.3 `O-314`（2026-09-12）＝`owner` を読む（「**対戦相手は**ゲームに敗北する」`WXK02-002-E3`）。
    //   🔴旧は `ctx.ownerState` 固定＝相手を敗北させる原文が**自分の敗北**に化けていた。
    const defeatOwner: Owner = stub.owner ?? 'self';
    const defeatState = ownerState(defeatOwner, ctx);
    if (isDefeatPrevented(defeatState, 'effect')) {
      return done(addLog(ctx, '敗北無効（PREVENT_DEFEAT発動）'));
    }
    // 🆕§5.3 `O-552`（2026-12-01）＝旧＝ライフクロスを0にするだけ＝**ライフ0は敗北ではない**ので試合が終わらなかった
    //   （しかもライフクロスのカードがどこにも行かずに消えていた）。`defeated` を立てて `reduceBattle` に試合を終わらせる。
    return done(addLog(setOwnerState(defeatOwner, { ...defeatState, defeated: true }, ctx),
      `${defeatOwner === 'opponent' ? '対戦相手が' : 'あなたが'}ゲームに敗北`));
  }
  // REPEAT_N_TIMES / REPEAT_EFFECT（§6.4 O-32 で本体は撤去）
  // 🔴**旧実装はカード全文の regex を読んで自分でN回ぶん実行する O-20 クラスの受け皿**だった＝
  //   `SEQUENCE` の後続ステップ（＝parse された本文）も走るので**二重に効いていた**
  //   （`WXDi-P07-007-E3` は相手デッキが16枚落ちた／原文は最大12枚）。しかも文型に当たらない札では
  //   ログだけ出す無言 no-op で、どちらに転ぶかが原文の言い回し次第という最悪の形だった。
  // 🔑**正準形は `REPEAT{count, action}`**（`execRepeat`＝continuation も合成する）＝parser が
  //   「以下をN回行う。「〈本文〉」」「〜あとN回まで繰り返してもよい（`REPEAT.optional`）」を組み立てる。
  // ⚠**live の `REPEAT_N_TIMES` は 0 件**（golden にトリップワイヤあり）。ここへ戻ってくるのは
  //   parser の退行なので、黙って実行せず**何もしない**（過少側）に倒す。
  // ⚠残る唯一の利用者は `WX22-016-E1`（MANUAL）の「このアーツの効果を一度繰り返す」＝
  //   ベットのコイン枚数ぶん同じ選択肢を選べる §6.4 O-29 の機構が要るため未実装のまま（PLAN §6.4 O-32 参照）。
  if (stub.id === 'REPEAT_N_TIMES' || stub.id === 'REPEAT_EFFECT') {
    return done(addLog(ctx, `[反復未実装: ${stub.id}]`));
  }
  // PLACE_CHOKKIN: sourceCardNumのゾーンに【貯菌】カウンターを+1
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに内部変数名 `sourceCardNum` が漏れていた。
  // 表示: このシグニがあるシグニゾーンに【貯菌】カウンターを1つ置く
  if (stub.id === 'PLACE_CHOKKIN') {
    if (!ctx.sourceCardNum) return done(addLog(ctx, 'チョッキン設置先不明'));
    let ziPC = -1;
    for (let i = 0; i < 3; i++) {
      if (ctx.ownerState.field.signi[i]?.at(-1) === ctx.sourceCardNum) { ziPC = i; break; }
    }
    if (ziPC < 0) return done(addLog(ctx, 'チョッキン設置先シグニなし'));
    const chokkinPC = [...(ctx.ownerState.field.signi_chokkin ?? [0, 0, 0])];
    chokkinPC[ziPC] = (chokkinPC[ziPC] ?? 0) + 1;
    const newOwnerPC: PlayerState = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi_chokkin: chokkinPC } };
    return done(addLog({ ...ctx, ownerState: newOwnerPC }, `【貯菌】×${chokkinPC[ziPC]}（ゾーン${ziPC + 1}）`));
  }
  // ADD_RESONANCE_CONDITION: ルリグデッキのレゾナにアタックフェイズタイミングを追加（effectEngineで処理）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに engine ファイル名 `effectEngine` が漏れていた。
  // 表示: あなたのルリグデッキにあるレゾナを、アタックフェイズにも場に出せるようになる
  if (stub.id === 'ADD_RESONANCE_CONDITION') {
    return done(addLog(ctx, 'effectEngineで処理済み'));
  }
  // IGNORE_LRIG_RESTRICTION_ARTS: ルリグ制限アーツを無視（ログのみ）
  if (stub.id === 'IGNORE_LRIG_RESTRICTION_ARTS') {
    return done(addLog(ctx, 'ルリグ制限アーツを無視'));
  }
  // COST_COLOR_SELECT（WX04-063 ゲット・ゲート）:
  // 支払われたエナ1つにつきその色を1つ選択し、選択した「色の種類」1つにつき
  // その色のシグニ1枚をデッキから探して公開・手札に加える（その後シャッフル）。無色は色に含まれない。
  if (stub.id === 'COST_COLOR_SELECT') {
    const COLORS_CCS = ['白', '赤', '青', '緑', '黒'];
    // 実際に支払ったエナ1枚ごとの色集合（無色エナ＝空配列は除外）。
    let colorSetsCCS: string[][] = (ctx.paidEnergyColorSets ?? [])
      .map(cs => cs.filter(c => COLORS_CCS.includes(c)))
      .filter(cs => cs.length > 0);
    // フォールバック: paidEnergyColorSets 未提供（CPU 等）時はコスト仕様から推定（無色枠は全色ワイルド扱い）。
    if (!ctx.paidEnergyColorSets) {
      const srcCCS = ctx.sourceCardNum ? ctx.cardMap.get(ctx.sourceCardNum) : undefined;
      const costCCS = srcCCS && Array.isArray((srcCCS as any).Cost) ? (srcCCS as any).Cost : [];
      const fbCCS: string[][] = [];
      for (const c of costCCS) {
        const cntCCS = c.count ?? 1;
        if (c.color && c.color !== '無') for (let i = 0; i < cntCCS; i++) fbCCS.push([c.color]);
        else if (c.color === '無') for (let i = 0; i < cntCCS; i++) fbCCS.push([...COLORS_CCS]);
      }
      colorSetsCCS = fbCCS;
    }
    // 二部マッチング（エナ→色、各エナ1色）で「同時に取れる色の種類」最大数を求める。
    const matchByColorCCS: Record<string, number> = {};
    const tryAssignCCS = (ei: number, seen: Set<string>): boolean => {
      for (const col of colorSetsCCS[ei]) {
        if (seen.has(col)) continue;
        seen.add(col);
        if (matchByColorCCS[col] === undefined || tryAssignCCS(matchByColorCCS[col], seen)) {
          matchByColorCCS[col] = ei; return true;
        }
      }
      return false;
    };
    let maxDistinctCCS = 0;
    for (let ei = 0; ei < colorSetsCCS.length; ei++) if (tryAssignCCS(ei, new Set())) maxDistinctCCS++;
    const unionColorsCCS = COLORS_CCS.filter(col => colorSetsCCS.some(cs => cs.includes(col)));
    if (maxDistinctCCS === 0 || unionColorsCCS.length === 0) {
      return done(addLog(ctx, 'コスト色選択：色を持つエナが支払われていない（不発）'));
    }
    // 色ごとに「その色のシグニ1枚をデッキから探して手札へ→シャッフル」を選択肢化。
    const colorOptsCCS = unionColorsCCS.map(col => ({
      id: `ccs_${col}`, label: `《${col}》のシグニ1枚をデッキから手札に`,
      action: ({ type: 'SEARCH', from: { location: 'deck', owner: 'self' }, filter: { cardType: 'シグニ', color: col }, maxCount: 1, then: { type: 'SEQUENCE', steps: [{ type: 'REVEAL' }, { type: 'ADD_TO_HAND', owner: 'self' }] }, afterSearch: { type: 'SHUFFLE_DECK', owner: 'self' } } as EffectAction),
      available: true,
    }));
    // 取得可能な色の種類数（maxDistinctCCS）まで選択。upTo=true で「N色まで」。
    return needsInteraction(
      addLog(ctx, `コスト色選択：${maxDistinctCCS}色まで（支払ったエナの色からシグニを手札へ）`),
      { type: 'CHOOSE', options: colorOptsCCS, count: Math.min(maxDistinctCCS, colorOptsCCS.length), multiSelect: true, upTo: true },
    );
  }
  // HASTARLIQ: 【ハスターリク】(WXDi-P05-TK01A)を相手シグニゾーンに設置
  // 表示: 対戦相手のシグニゾーン1つに【ハスターリク】1つを置く
  if (stub.id === 'HASTARLIQ') {
    const selectedZoneHL = typeof stub.value === 'number' ? stub.value : -1;
    if (selectedZoneHL >= 0) {
      const currentHL = [...(ctx.otherState.hastarliq_zones ?? [])];
      if (!currentHL.includes(selectedZoneHL)) currentHL.push(selectedZoneHL);
      const newOtherHL = { ...ctx.otherState, hastarliq_zones: currentHL };
      return done(addLog({ ...ctx, otherState: newOtherHL }, `相手ゾーン${selectedZoneHL + 1}に【ハスターリク】設置`));
    }
    const setHLZone = (zi: number): StubAction => ({ type: 'STUB', id: 'HASTARLIQ', value: zi });
    const zoneOptsHL = [0, 1, 2].map(zi => ({
      id: `hastarliq_zone_${zi}`, ...zoneAt('opponent', zi),
      label: `相手ゾーン${zi + 1}に【ハスターリク】設置`,
      action: setHLZone(zi) as EffectAction,
      available: !isSigniZoneErased(ctx.otherState, zi),
    }));
    return needsInteraction(addLog(ctx, '【ハスターリク】を設置するゾーンを選択'), {
      type: 'CHOOSE', options: zoneOptsHL, count: 1,
    });
  }
  // HASTARLIQ_TRIGGER: 【ハスターリク】の【自】（`collectTurnTriggers` が置いた側のアタックフェイズ開始時に積む・value=ゾーン番号）
  // 表示: 対戦相手が手札を1枚捨てるか《無》を支払わないかぎり、このシグニゾーンにあるシグニをバニッシュする
  // 🔴2026-12-24＝旧は自前で書いており、払うエナが先頭の1枚に決まっていて、バニッシュ耐性・効果を受けない・身代わりも見なかった
  //   （公式FAQ `WXDi-P05-TK01A`＝ルリグ以外の効果を受けないシグニはバニッシュされない）。⇒ 共通の「〜しないかぎり」と BANISH に任せる。
  // ⚠対象に取らない＝`count:'ALL'`＋`fixedCardNums`（【シャドウ】では防げない）。
  if (stub.id === 'HASTARLIQ_TRIGGER') {
    const zoneHL = typeof stub.value === 'number' ? stub.value : 0;
    const topHL = ctx.otherState.field.signi[zoneHL]?.at(-1);
    if (!topHL) return done(addLog(ctx, `【ハスターリク】ゾーン${zoneHL + 1}: シグニなし（不発）`));
    return exec({ type: 'SEQUENCE', steps: [
      { type: 'STUB', id: 'OPPONENT_PAY_OPTIONAL', opponentHandDiscard: 1, costColors: ['無'] },
      { type: 'CONDITIONAL', condition: { type: 'IS_MY_TURN' }, then: {
        type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 'ALL', filter: { cardType: 'シグニ' } }, fixedCardNums: [topHL] } },
    ] } as EffectAction, addLog(ctx, `【ハスターリク】発動：ゾーン${zoneHL + 1}の${cardOf(ctx.cardMap, topHL)?.CardName ?? topHL}`));
  }
  // 🆕§5.3 `O-568`（2026-12-03）＝`WXEX1-18-E3`「このターンのアタックフェイズの間、あなたの【英知】能力は有効になる」。
  //   🔴旧実装は**効果元（ルリグ）の【出】を再実行**していた（2枚公開して＜英知＞を手札へ）＝原文と無関係の効果。
  //   ⇒ フラグを立て、`checkActiveCondition` の `EICHI_LEVEL_SUM` がアタックフェイズの間だけ成立させる。
  // 表示: このターンのアタックフェイズの間、あなたの【英知】能力は有効になる
  if (stub.id === 'ACTIVATE_EICHI_ABILITY') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, eichi_enabled_attack_phase_this_turn: true } },
      'このターンのアタックフェイズの間、あなたの【英知】能力は有効になる'));
  }
  // CHANGE_EICHI_SIGNI_BASE_LEVEL: 英知シグニを選択→基本レベルを1～3に変更（ターン終了まで）
  if (stub.id === 'CHANGE_EICHI_SIGNI_BASE_LEVEL') {
    // レベルを選んだあと＝適用する。🔴2026-12-25＝対象は選択肢に持たせる（`carriedCardNum`）。旧は `lastProcessedCards` から読んでいたが、
    //   選択をはさむと実機でも引き継がれない＝**レベルを選んでも何も起きなかった**（`census:routes` で発見）。
    if (typeof stub.value === 'number' && stub.carriedCardNum) {
      const targetCESBL = stub.carriedCardNum;
      const newOvCESBL = { ...(ctx.ownerState.attack_phase_level_overrides ?? {}), [targetCESBL]: stub.value as number };
      return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, attack_phase_level_overrides: newOvCESBL } },
        `${ctx.cardMap.get(targetCESBL)?.CardName ?? targetCESBL}の基本レベルを${stub.value}に変更`));
    }
    // lastProcessedCardsあり（ターゲット選択済み）→レベル選択
    if (ctx.lastProcessedCards?.length) {
      const targetCESBL2 = ctx.lastProcessedCards[0];
      const optsCESBL = [1,2,3].map(lv => ({
        id: `lv_${lv}`, label: `レベル${lv}`,
        action: ({ type: 'STUB', id: 'CHANGE_EICHI_SIGNI_BASE_LEVEL', value: lv, carriedCardNum: targetCESBL2 } as StubAction) as EffectAction,
        available: true,
      }));
      return needsInteraction(addLog(ctx, `${ctx.cardMap.get(targetCESBL2)?.CardName ?? targetCESBL2}のレベルを選択`), {
        type: 'CHOOSE', options: optsCESBL, count: 1,
      });
    }
    // SELECT_TARGET: 自フィールドの対象シグニ
    // 🆕**絞り込みは payload（既存の汎用 `selectTarget.filter`）**（§5.3 `O-60` 第53バッチ・2026-09-03）。
    // 🔴旧実装は `EffectText + BurstText`（**カード全文**）の**最初の `＜X＞のシグニ`** を拾っており、
    //   `WXEX1-71` は【常】にも「あなたの＜英知＞のシグニ」があるので**別の能力の＜＞を掴みうる**形
    //   （既定も `'英知'` の焼き込み）。
    // ⚠**payload が無ければ何もしない**（fail-closed）。
    const filterCESBL = stub.selectTarget?.filter;
    if (!filterCESBL) return done(addLog(ctx, '対象条件なし（未指定）'));
    const classNameCESBL = Array.isArray(filterCESBL.story) ? filterCESBL.story.join('か') : (filterCESBL.story ?? 'シグニ');
    const eichiCandsCESBL = fieldSigniStacks(ctx.ownerState).flatMap(s => {
      const top = s?.at(-1);
      if (!top || top === ctx.sourceCardNum) return [];
      return matchesFilter(cardOf(ctx.cardMap, top), filterCESBL) ? [top] : [];
    });
    if (eichiCandsCESBL.length === 0) return done(addLog(ctx, `＜${classNameCESBL}＞シグニなし`));
    const contCESBL: StubAction = { type: 'STUB', id: 'CHANGE_EICHI_SIGNI_BASE_LEVEL', selectTarget: stub.selectTarget };
    return needsInteraction(addLog(ctx, `＜${classNameCESBL}＞シグニを選択（基本レベル変更）`), {
      type: 'SELECT_TARGET', candidates: eichiCandsCESBL, count: 1, optional: false,
      targetScope: 'self_field', thenAction: contCESBL as EffectAction,
    });
  }
  // TRIGGER_OTHER_SIGNI_EICHI_ABILITY: 他の自シグニを選択し、その英知AUTO能力を発動させる
  if (stub.id === 'TRIGGER_OTHER_SIGNI_EICHI_ABILITY') {
    const selectedSourceTOSEA = stub.eichiAbilitySourceCardNum ?? ctx.lastProcessedCards?.[0];
    if (selectedSourceTOSEA) {
      const targetTOSEA = selectedSourceTOSEA;
      const cardTOSEA = ctx.cardMap.get(targetTOSEA);
      if (!cardTOSEA) return done(addLog(ctx, 'カードなし'));
      const effectsTOSEA = liveEffectsOf(ctx, targetTOSEA);
      // 英知AUTO能力を列挙する。「能力1つ」なので複数なら能力を選ばせる。
      const eichiEffsTOSEA = effectsTOSEA.filter(e =>
        e.effectType === 'AUTO' && e.activeCondition?.type === 'EICHI_LEVEL_SUM');
      if (eichiEffsTOSEA.length === 0) return done(addLog(ctx, `${cardTOSEA.CardName}に英知AUTO能力なし`));
      if (typeof stub.value === 'number') {
        const chosenTOSEA = eichiEffsTOSEA[stub.value];
        if (!chosenTOSEA) return done(addLog(ctx, `${cardTOSEA.CardName}の英知AUTO能力選択が不正`));
        return exec(chosenTOSEA.action,
          addLog({ ...withAbilitySource(ctx, { cardNum: targetTOSEA, effectId: chosenTOSEA.effectId, asSource: true }), lastProcessedCards: [] },
            `${cardTOSEA.CardName}の${chosenTOSEA.effectId}を発動`));
      }
      if (eichiEffsTOSEA.length === 1) {
        return exec(eichiEffsTOSEA[0].action,
          addLog({ ...withAbilitySource(ctx, { cardNum: targetTOSEA, effectId: eichiEffsTOSEA[0].effectId, asSource: true }), lastProcessedCards: [] },
            `${cardTOSEA.CardName}の${eichiEffsTOSEA[0].effectId}を発動`));
      }
      return needsInteraction(addLog(ctx, `${cardTOSEA.CardName}の英知AUTO能力を選択`), {
        type: 'CHOOSE', count: 1,
        options: eichiEffsTOSEA.map((effect, index) => ({
          id: `eichi_${index}`,
          label: `${effect.effectId}（英知=${effect.activeCondition?.type === 'EICHI_LEVEL_SUM' ? effect.activeCondition.value : '?'}）`,
          action: { type: 'STUB', id: 'TRIGGER_OTHER_SIGNI_EICHI_ABILITY', value: index, eichiAbilitySourceCardNum: targetTOSEA } as StubAction,
          available: true,
        })),
      });
    }
    // 実行可能な「他の自シグニ」だけを選択候補にする。
    const otherSigniTOSEA = fieldSigniStacks(ctx.ownerState).flatMap(s => {
      const top = s?.at(-1);
      if (!top || top === ctx.sourceCardNum) return [];
      const card = ctx.cardMap.get(top);
      if (!card) return [];
      return liveEffectsOf(ctx, top).some(e =>
        e.effectType === 'AUTO' && e.activeCondition?.type === 'EICHI_LEVEL_SUM') ? [top] : [];
    });
    if (otherSigniTOSEA.length === 0) return done(addLog(ctx, '他のシグニなし'));
    const contTOSEA: StubAction = { type: 'STUB', id: 'TRIGGER_OTHER_SIGNI_EICHI_ABILITY' };
    return needsInteraction(addLog(ctx, '英知能力を発動させるシグニを選択'), {
      type: 'SELECT_TARGET', candidates: otherSigniTOSEA, count: 1, optional: false,
      targetScope: 'self_field', thenAction: contTOSEA as EffectAction,
    });
  }
  // GROW_BY_EFFECT（§5.3 `O-83`・`SP38-001-E1`）＝「あなたのセンタールリグをグロウしてもよい」。
  // 🔑**engine は予約だけ**＝実際のグロウは BattleScreen が `executeGrow`（正規経路）で行う
  //   （`CHECK_ZONE_FLIP_FREE_GROW` と同じ理由＝ここで `field.lrig` へ push すると【出】・リミット
  //    再計算・コイン獲得が丸ごと落ちる）。
  // 🔴**`GROW_FREE` を流用しない**＝あちらは「コストを支払わずに」＝原文に無い踏み倒しになる。
  //   予約を受けた UI は `freeGrowFilter:'plus1_paid'`＝**通常のグロウコストを払う**。
  if (stub.id === 'GROW_BY_EFFECT') {
    if (growForbidden(ctx.ownerState)) return done(addLog(ctx, 'グロウできない'));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, pending_effect_grow: {} } },
      'あなたのセンタールリグをグロウしてもよい（グロウコストを支払う）'));
  }
  // GROW_BY_EFFECT_SUPPRESS_ON_PLAY（§5.3 `O-83`）＝「この方法でグロウしたルリグの【出】能力は発動しない」。
  // ⚠**直前の `GROW_BY_EFFECT` の予約へ載せる**＝ターン全体のフラグ（`suppress_center_on_play`）へ倒すと、
  //   同じターンの別のグロウまで黙って抑制する（原文は「この方法で」＝そのグロウ1回だけ）。
  // ⚠予約が無い（条件を満たさずグロウが起きない）回は**何もしない**。
  if (stub.id === 'GROW_BY_EFFECT_SUPPRESS_ON_PLAY') {
    if (!ctx.ownerState.pending_effect_grow) return done(ctx);
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState, pending_effect_grow: { ...ctx.ownerState.pending_effect_grow, suppressOnPlay: true },
    } }, 'この方法でグロウしたルリグの【出】能力は発動しない'));
  }
  // SUPPRESS_CENTER_ON_PLAY: このターン自分のセンタールリグの【出】効果を抑制
  if (stub.id === 'SUPPRESS_CENTER_ON_PLAY') {
    const newOwner = { ...ctx.ownerState, suppress_center_on_play: true };
    return done(addLog({ ...ctx, ownerState: newOwner }, 'このターン、センタールリグの【出】能力は発動しない'));
  }
  // SUBSTITUTE_DAMAGE_WITH_SELF_TRASH: このシグニをトラッシュに置く代わりにダメージ無効（任意）
  if (stub.id === 'SUBSTITUTE_DAMAGE_WITH_SELF_TRASH') {
    const srcSDWT = ctx.sourceCardNum;
    if (!srcSDWT) return done(addLog(ctx, 'ソースなし'));
    const inFieldSDWT = fieldSigniStacks(ctx.ownerState).some(s => s?.includes(srcSDWT));
    if (!inFieldSDWT) return done(addLog(ctx, 'フィールドにシグニなし'));
    const noopSDWT: import('../types/effects').SequenceAction = { type: 'SEQUENCE', steps: [] };
    return needsInteraction(addLog(ctx, `${ctx.cardMap.get(srcSDWT)?.CardName ?? srcSDWT}をトラッシュ→ダメージ無効しますか？`), {
      type: 'CHOOSE', count: 1,
      options: [
        {
          id: 'trash_prevent', label: `${ctx.cardMap.get(srcSDWT)?.CardName ?? srcSDWT}をトラッシュしてダメージ無効`,
          action: ({ type: 'STUB', id: 'INTERNAL_SDWT_DO' } as StubAction) as EffectAction, available: true,
        },
        { id: 'skip', label: 'しない（ダメージを受ける）', action: noopSDWT as EffectAction, available: true },
      ],
    });
  }
  // INTERNAL_SDWT_DO: シグニトラッシュ+ダメージ無効実行
  if (stub.id === 'INTERNAL_SDWT_DO') {
    const srcISDWT = ctx.sourceCardNum;
    if (!srcISDWT) return done(addLog(ctx, 'ソースなし'));
    const newSigniISDWT = ctx.ownerState.field.signi.map(s => {
      if (!s?.includes(srcISDWT)) return s;
      const f = s.filter(c => c !== srcISDWT);
      return f.length > 0 ? f : null;
    }) as (string[] | null)[];
    const newOwnerISDWT: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, srcISDWT],
      field: { ...ctx.ownerState.field, signi: newSigniISDWT },
      prevent_next_damage: (ctx.ownerState.prevent_next_damage ?? 0) + 1,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerISDWT },
      `${ctx.cardMap.get(srcISDWT)?.CardName ?? srcISDWT}をトラッシュ→ダメージ無効`));
  }
  // SELECT_NO_COMMON_COLOR: 共通色なしを選択（ログのみ）
  // SELECT_NO_COMMON_COLOR: WX22-050 エンジェル・アウェイク
  // LOOK_AND_REORDER後のlastProcessedCards（デッキ上3枚）から天使シグニを選択
  // 「それぞれ共通する色を持たないように」: プレイヤーが手動でルールを守る前提
  // 選択したカードは「手札 or エナ」を1枚ずつ選択、非選択はトラッシュへ
  if (stub.id === 'SELECT_NO_COMMON_COLOR') {
    const revealedSNC = ctx.lastProcessedCards ?? [];

    // Phase 2: 選択後の個別行き先CHOOSE（stub.valueにJSON配列で残カード一覧）
    if (typeof stub.value === 'string' && stub.value.startsWith('SNC_DIST:')) {
      const queueSNC: string[] = JSON.parse(stub.value.slice('SNC_DIST:'.length));
      if (queueSNC.length === 0) return done(addLog(ctx, '選択処理完了'));
      const [firstSNC, ...restSNC] = queueSNC;
      const cardNameSNC = ctx.cardMap.get(firstSNC)?.CardName ?? firstSNC;
      const contNextSNC: StubAction | null = restSNC.length > 0
        ? { type: 'STUB', id: 'SELECT_NO_COMMON_COLOR', value: `SNC_DIST:${JSON.stringify(restSNC)}` }
        : null;
      const toHandContSNC: EffectAction = contNextSNC
        ? { type: 'SEQUENCE', steps: [{ type: 'STUB', id: 'INTERNAL_SNC_MOVE_TO_HAND', value: firstSNC } as StubAction, contNextSNC] as EffectAction[] } as import('../types/effects').SequenceAction
        : { type: 'STUB', id: 'INTERNAL_SNC_MOVE_TO_HAND', value: firstSNC } as StubAction;
      const toEnaContSNC: EffectAction = contNextSNC
        ? { type: 'SEQUENCE', steps: [{ type: 'STUB', id: 'INTERNAL_SNC_MOVE_TO_ENERGY', value: firstSNC } as StubAction, contNextSNC] as EffectAction[] } as import('../types/effects').SequenceAction
        : { type: 'STUB', id: 'INTERNAL_SNC_MOVE_TO_ENERGY', value: firstSNC } as StubAction;
      return needsInteraction(addLog(ctx, `${cardNameSNC}の行き先を選択`), {
        type: 'CHOOSE', count: 1, options: [
          { id: 'hand', label: `手札へ（${cardNameSNC}）`, action: toHandContSNC, available: true },
          { id: 'energy', label: `エナゾーンへ（${cardNameSNC}）`, action: toEnaContSNC, available: true },
        ],
      });
    }

    // Phase 1: 天使シグニを抽出し、非天使は即トラッシュ、天使はSEARCHで選択
    const isAngelSNC = (cn: string) => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && !!(c.CardClass?.includes('天使'));
    };
    const angelSNC   = revealedSNC.filter(isAngelSNC);
    const nonAngelSNC = revealedSNC.filter(cn => !isAngelSNC(cn));

    // 非天使をデッキからトラッシュへ
    let curSNC = ctx;
    for (const cn of nonAngelSNC) {
      const di = curSNC.ownerState.deck.indexOf(cn);
      if (di < 0) continue;
      const newDeck = [...curSNC.ownerState.deck]; newDeck.splice(di, 1);
      curSNC = { ...curSNC, ownerState: { ...curSNC.ownerState, deck: newDeck, trash: [...curSNC.ownerState.trash, cn] } };
    }

    if (angelSNC.length === 0) {
      return done(addLog(curSNC, '天使シグニなし→全カードをトラッシュへ'));
    }

    // ヒント: 選んだカードは互いに共通する色を持たないように（ルール上の制約・表示のみ）
    const colorHintSNC = angelSNC.map(cn => {
      const c = ctx.cardMap.get(cn);
      return `${c?.CardName ?? cn}(${c?.Color ?? '?'})`;
    }).join('、');

    // 天使シグニ選択 → continuation でエナ/手札振り分け
    const contSNC: StubAction = { type: 'STUB', id: 'INTERNAL_SNC_AFTER_SEARCH' };
    return needsInteraction(addLog(curSNC, `天使シグニを選ぶ（共通色を持たないように）: ${colorHintSNC}`), {
      type: 'SEARCH',
      visibleCards: angelSNC,
      maxPick: angelSNC.length,
      thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as EffectAction,
      restDest: 'trash',
      continuation: contSNC as EffectAction,
    });
  }
  // INTERNAL_SNC_AFTER_SEARCH: SEARCHで非選択→trash済み、選択カードはまだdeckに残っている
  // SEARCH+restDestがdeck上カードをtrashに移動済み（非選択分）
  // 選択分はdeck内に残っているので、LOOK_AND_REORDER前後のdeckを比較して特定するか
  // SEARCH.visibleCardsの中で今もdeckにあるカードを選択済みとみなす
  // → lastProcessedCards で拾えないのでdeckを走査して特定
  // ここでは: SNC_AFTER_SEARCH stateを受け取って振り分けへ
  if (stub.id === 'INTERNAL_SNC_AFTER_SEARCH') {
    // lastProcessedCardsはSEARCH後に更新されないため、deck内に残っている天使シグニを探す
    // (非選択分はrestDest:'trash'でtrash済み, 選択分はまだdeckにある)
    // ctx.lastProcessedCardsには選択カードが入っているはず（applyDirectAction経由で更新）
    // RULE_REMINDER_TEXT は done(ctx) なので lastProcessedCards は変わらない
    // → SEARCHのvisibleCards情報は失われているが、continuation実行時の ctx.lastProcessedCards は
    //   resumeSearch前の値のままのはず(top3)なのでそこから天使でdeck内のものを抽出
    const deckSNC = ctx.ownerState.deck;
    const revSNC = ctx.lastProcessedCards ?? [];
    const selectedSNC = revSNC.filter(cn => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && c.CardClass?.includes('天使') && deckSNC.includes(cn);
    });
    if (selectedSNC.length === 0) return done(addLog(ctx, '天使シグニ選択なし'));
    // Phase 2 へ: カードを1枚ずつ手札 or エナへ
    const queuePayload = `SNC_DIST:${JSON.stringify(selectedSNC)}`;
    return exec({ type: 'STUB', id: 'SELECT_NO_COMMON_COLOR', value: queuePayload } as StubAction as EffectAction, ctx);
  }
  // INTERNAL_SNC_MOVE_TO_HAND: 指定カードをデッキから手札へ
  if (stub.id === 'INTERNAL_SNC_MOVE_TO_HAND') {
    const cnSMTH = typeof stub.value === 'string' ? stub.value : (ctx.lastProcessedCards?.[0] ?? '');
    if (!cnSMTH) return done(addLog(ctx, '対象カードなし'));
    const diSMTH = ctx.ownerState.deck.indexOf(cnSMTH);
    if (diSMTH < 0) return done(addLog(ctx, `${ctx.cardMap.get(cnSMTH)?.CardName ?? cnSMTH}はデッキにない`));
    const newDeckSMTH = [...ctx.ownerState.deck]; newDeckSMTH.splice(diSMTH, 1);
    const newOwnerSMTH: PlayerState = { ...ctx.ownerState, deck: newDeckSMTH, hand: [...ctx.ownerState.hand, cnSMTH] };
    return done(addLog({ ...ctx, ownerState: newOwnerSMTH },
      `${ctx.cardMap.get(cnSMTH)?.CardName ?? cnSMTH}→手札`));
  }
  // INTERNAL_SNC_MOVE_TO_ENERGY: 指定カードをデッキからエナゾーンへ
  if (stub.id === 'INTERNAL_SNC_MOVE_TO_ENERGY') {
    const cnSMTE = typeof stub.value === 'string' ? stub.value : (ctx.lastProcessedCards?.[0] ?? '');
    if (!cnSMTE) return done(addLog(ctx, '対象カードなし'));
    const diSMTE = ctx.ownerState.deck.indexOf(cnSMTE);
    if (diSMTE < 0) return done(addLog(ctx, `${ctx.cardMap.get(cnSMTE)?.CardName ?? cnSMTE}はデッキにない`));
    const newDeckSMTE = [...ctx.ownerState.deck]; newDeckSMTE.splice(diSMTE, 1);
    const newOwnerSMTE: PlayerState = { ...ctx.ownerState, deck: newDeckSMTE, energy: [...ctx.ownerState.energy, cnSMTE] };
    return done(addLog({ ...ctx, ownerState: newOwnerSMTE },
      `${ctx.cardMap.get(cnSMTE)?.CardName ?? cnSMTE}→エナゾーン`));
  }
  // DISCARD_BY_POWER_MATCH: コストで捨てたシグニと同パワーの相手手札シグニを捨てさせる
  if (stub.id === 'DISCARD_BY_POWER_MATCH') {
    const targetPowerDBPM = ctx.ownerState.last_discarded_signi_power;
    if (!targetPowerDBPM) return done(addLog(ctx, '捨てたシグニのパワー未記録'));
    const oppHandDBPM = ctx.otherState.hand;
    const matchingDBPM = oppHandDBPM.filter(cn => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && parseInt(c.Power ?? '0', 10) === targetPowerDBPM;
    });
    if (matchingDBPM.length === 0) {
      return showOppHand(addLog(ctx, `対戦相手の手札にパワー${targetPowerDBPM}のシグニなし`));
    }
    // 🆕2026-12-13＝「対戦相手の手札を見て、〜１枚を選び、捨てさせる」＝**選ぶのは効果の使用者**（旧＝対戦相手が選んでいた）。
    const internalDBPM: StubAction = { type: 'STUB', id: 'INTERNAL_DBPM_DISCARD' };
    return selectOrInteract(matchingDBPM, 1, false, 'opp_hand', internalDBPM as EffectAction, undefined, ctx, false);
  }
  if (stub.id === 'INTERNAL_DBPM_DISCARD') {
    const targetDBPM = ctx.lastProcessedCards?.[0];
    if (!targetDBPM) return done(addLog(ctx, '対象なし'));
    const newOtherDBPM: PlayerState = {
      ...ctx.otherState,
      hand: ctx.otherState.hand.filter(cn => cn !== targetDBPM),
      trash: [...ctx.otherState.trash, targetDBPM],
    };
    return done(addLog({ ...ctx, otherState: newOtherDBPM },
      `${ctx.cardMap.get(targetDBPM)?.CardName ?? targetDBPM}（パワー一致）→相手トラッシュ`));
  }
  // DECLARE_NUMBER_RANGE: 「N～Mの数字１つを宣言する」。
  // 🆕§5.3 `O-356`（2026-09-13）＝範囲は parser が `numberChoices` に載せる（無ければ従来の 0〜5）。
  //   🔴旧＝原文の範囲を読まず常に 0〜5 を提示していた＝`WX25-CP1-007-E1`（０～１０）は6〜10を宣言できず、
  //   `WXDi-P06-013-E2`（１～３）は 0・4・5 を宣言できた（逆翻訳は原文を貼っていたので正しく見えていた）。
  if (stub.id === 'DECLARE_NUMBER_RANGE') {
    const setDNR = (n: number): StubAction => ({ type: 'STUB', id: 'SET_DECLARED_NUMBER', value: n });
    const choicesDNR = stub.numberChoices?.length ? [...new Set(stub.numberChoices)] : [0, 1, 2, 3, 4, 5];
    const optsDNR = choicesDNR.map(n => ({
      id: `dnr_${n}`, label: `${n}を宣言`, action: setDNR(n) as EffectAction, available: true,
    }));
    return needsInteraction(addLog(ctx, `数字を宣言してください（${choicesDNR[0]}〜${choicesDNR[choicesDNR.length - 1]}）`), {
      type: 'CHOOSE', options: optsDNR, count: 1,
    });
  }
  // DECLARE_NUMBER_POWER: パワー値宣言（3000〜15000）→ declared_number に保存（§6.4 O-41 で改名）
  // 表示: パワーの値1つを宣言する
  if (stub.id === 'DECLARE_NUMBER_POWER') {
    const setDNP = (n: number): StubAction => ({ type: 'STUB', id: 'SET_DECLARED_NUMBER', value: n });
    const optsDNP = [3000, 5000, 7000, 10000, 12000, 15000].map(n => ({
      id: `pwr_${n}`, label: `${n.toLocaleString()}を宣言`, action: setDNP(n) as EffectAction, available: true,
    }));
    return needsInteraction(addLog(ctx, 'パワーを宣言してください'), {
      type: 'CHOOSE', options: optsDNP, count: 1,
    });
  }
  // 🏁**§5.3 `O-60` 第60バッチ（2026-09-03）＝`CONDITIONAL_ALTERNATE_EFFECT` ハンドラを撤去した。**
  //   「追加で手札をN枚捨てていた場合、代わりにKつを選ぶ」は parser の `CHOOSE{additionalCostChoose}` へ。
  //   🔴旧ハンドラは**選択肢の中身（トラッシュ／デッキから《ライフバースト》を持つカード）まで
  //     ハンドラ内にベタ書き**しており、`WD23-044-EA` 1枚のためのカード専用コードだった。
  //   ⚠同居していた「あなたの場に＜X＞のシグニがある場合、代わりに」枝は **live 0**（`--id` 実測）。
  // TRASH_SPELL_FREE_USE_LIMIT: トラッシュスペル無料使用制限（ログのみ）
  // TRASH_SPELL_FREE_USE_LIMIT: トラッシュからコスト上限以下のスペルをコストなしで使用
  if (stub.id === 'TRASH_SPELL_FREE_USE_LIMIT') {
    const cnTSFUL = stub.carriedCardNum ?? ctx.lastProcessedCards?.[0];
    if (!cnTSFUL) {
      // 🆕**コスト上限は payload（`trashSpellCostMax`）**（§5.3 `O-60` 第52バッチ・2026-09-03）。
      // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定 2 は原文を読まない上限。
      const costLimTSFUL = stub.trashSpellCostMax;
      if (costLimTSFUL === undefined) return done(addLog(ctx, 'コスト上限なし（未指定）'));
      const trashSpellsTSFUL = ctx.ownerState.trash.filter(cn => {
        const c = ctx.cardMap.get(cn);
        if (!c || c.Type !== 'スペル') return false;
        const colorCount = (c.Cost ?? '').match(/[赤青緑黒白無]/g)?.length ?? 0;
        return colorCount <= costLimTSFUL && canUseByEffect(ctx, cn);
      });
      if (trashSpellsTSFUL.length === 0) return done(addLog(ctx, `トラッシュにコスト${costLimTSFUL}以下のスペルなし`));
      const contTSFUL: StubAction = { type: 'STUB', id: 'TRASH_SPELL_FREE_USE_LIMIT' };
      return needsInteraction(addLog(ctx, 'トラッシュのスペルを選択（コストなし使用）'), {
        type: 'SELECT_TARGET', candidates: trashSpellsTSFUL, count: 1, optional: false,
        targetScope: 'self_trash', thenAction: contTSFUL as EffectAction,
      });
    }
    const cardTSFUL = ctx.cardMap.get(cnTSFUL);
    if (!cardTSFUL) return done(addLog(ctx, 'カードなし'));
    if (!canUseByEffect(ctx, cnTSFUL)) return cannotUseByEffect(ctx, cnTSFUL);
    const effectsTSFUL = liveEffectsOf(ctx, cnTSFUL);
    const mainEffTSFUL = effectsTSFUL.find(e =>
      e.effectType === 'ACTIVATED' || (e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY')));
    if (!mainEffTSFUL) return done(addLog(ctx, `${cardTSFUL.CardName}効果なし`));
    if (!stub.ownCostIncreasePaid) {
      const askTSFUL = askEffectUsePayment(ctx, cnTSFUL, { setCost: 'なし' },
        () => ({ ...stub, carriedCardNum: cnTSFUL, ownCostIncreasePaid: true } as StubAction) as EffectAction,
        { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction as EffectAction);
      if (askTSFUL) return askTSFUL;
    }
    // 🆕§5.3 `O-582`＝実戦の経路ではスペルをカットイン窓へ回す。
    const queuedTSFUL = queueEffectSpellUse(ctx, cnTSFUL, ctx.otherState.trash.includes(cnTSFUL));
    if (queuedTSFUL) return declareQueuedSpellModes(queuedTSFUL, exec);   // 🆕§5.3 `O-581`＝モードは使用宣言時に選ぶ
    return exec(mainEffTSFUL.action,
      // 🆕2026-12-04＝効果で使ったスペルの記録（自分のトラッシュから＝持ち主は自分）。
      addLog({ ...recordEffectSpellUse(withAbilitySource(ctx, { cardNum: cnTSFUL, effectId: mainEffTSFUL.effectId, asSource: true }), cnTSFUL, ctx.otherState.trash.includes(cnTSFUL)), lastProcessedCards: [] },
        `${cardTSFUL.CardName}をトラッシュからコストなしで使用`));
  }
  // UPKEEP_OR_NO_UP: 次の相手UPフェーズに条件未達でセンタールリグをアップさせない。
  // 🆕**回避条件は payload（`upkeepCondition`）**（§5.3 `O-60` 第54バッチ・2026-09-03）。
  // 🔴旧実装は効果元のカード全文を読んでいたが、`WXDi-P06-002-E1` はこの STUB が
  //   `GRANT_LRIG_ABILITY` の子にあり、実行時の効果元は**付与先のルリグ**になる＝
  //   原文の《無》《無》《無》に**1本も当たらず**既定 `pay_colorless1` へ落ちていた
  //   （＝相手は《無》1つで回避できる＝**原文の 1/3 の重さ**）。第53バッチ④ と同型の経路依存。
  // ⚠**payload が無ければ制限を張らない**（fail-closed）＝旧既定へ倒すと原文に無い重さで縛る。
  if (stub.id === 'UPKEEP_OR_NO_UP') {
    const condUONU = stub.upkeepCondition;
    if (!condUONU) return done(addLog(ctx, '回避条件なし（未指定）'));
    // 公式FAQ `WXDi-P13-075`＝重ねて受けたら、受けた回数だけ支払わないとアップしない。
    const newOtherUONU: PlayerState = ctx.otherState.lrig_upkeep_condition
      ? { ...ctx.otherState, lrig_upkeep_more: [...(ctx.otherState.lrig_upkeep_more ?? []), condUONU] }
      : { ...ctx.otherState, lrig_upkeep_condition: condUONU };
    const condLabel = condUONU === 'pay_colorless3' ? '《無》×3を支払う' : condUONU === 'discard_or_colorless1' ? '手札1枚捨てるか《無》払う' : '《無》×1を支払う';
    return done(addLog({ ...ctx, otherState: newOtherUONU }, `次の対戦相手UPフェーズ：${condLabel}かセンタールリグはアップしない`));
  }
  // ACTIVATE_COST_ZERO_BLACK: トラッシュのシグニを選択→次の起動コストを《黒×0》に
  if (stub.id === 'ACTIVATE_COST_ZERO_BLACK') {
    if (!ctx.lastProcessedCards?.length) {
      const trashSigniACZB = ctx.ownerState.trash.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
      if (trashSigniACZB.length === 0) return done(addLog(ctx, 'トラッシュにシグニなし'));
      const contACZB: StubAction = { type: 'STUB', id: 'ACTIVATE_COST_ZERO_BLACK' };
      return needsInteraction(addLog(ctx, 'コスト0にするシグニを選択（トラッシュから）'), {
        type: 'SELECT_TARGET', candidates: trashSigniACZB, count: 1, optional: false,
        targetScope: 'self_trash', thenAction: contACZB as EffectAction,
      });
    }
    const targetACZB = ctx.lastProcessedCards[0];
    const newOwnerACZB = { ...ctx.ownerState, activate_cost_zero_signi: targetACZB };
    return done(addLog({ ...ctx, ownerState: newOwnerACZB },
      `${ctx.cardMap.get(targetACZB)?.CardName ?? targetACZB}の次の起動コスト→《黒×0》`));
  }
  // 🏁**§5.3 `O-60` 第61バッチ（2026-09-03）＝`BET_CONDITION` と `INTERNAL_BET_EXTRA_TO_HAND` を撤去した。**
  //   旧実装は**アビリティブロック全文**に「A枚の代わりにB枚まで対象とし」を当て、差分(B-A)枚を
  //   **追加で選ばせて**いた。🔴その追加選択の候補は **`trash` の「シグニ」全部**で、原文の絞り込み
  //   （センタールリグと共通する色／それぞれレベルが異なる）が**追加の1枚にだけ掛からない**過剰実行だった。
  //   いまは parser が `CONDITIONAL{IS_BETTING}` の then/else に**枚数だけ差し替えた同じ本文**を置く
  //   ＝絞り込みは本文側の規則がそのまま効くので片方だけ緩むことがない。
  // DISABLE_FIRST_ABILITY_ON_ATTACK: アタック時最初の能力を無効化（ログのみ）
  if (stub.id === 'DISABLE_FIRST_ABILITY_ON_ATTACK') {
    return done(addLog(ctx, 'アタック時最初の能力を無効化'));
  }
  // REPLACE_PLUS_N: このターン、相手シグニへの正パワー修正を負に置換
  if (stub.id === 'REPLACE_PLUS_N') {
    const newOwnerRPN: PlayerState = { ...ctx.ownerState, replace_opp_power_plus: true };
    return done(addLog({ ...ctx, ownerState: newOwnerRPN }, 'このターン相手シグニへの+パワー修正を-に置換'));
  }
  // === バッチ16: アクセ・公開・汎用選択系 ===
  // 🏁**§5.3 `O-246`（2026-09-04）＝実装した。**
  //   🔴旧 `GRID_REVEAL_PLUS` は `grid_reveal_plus_one_this_turn` を立てるだけで**読み手が1人もいなかった**
  //     （`npm run census:deadstate` で検出）＝宣言だけ立って公開枚数は増えない真 no-op。撤去済み。
  //   🆕いまは `REVEAL_COUNT_PLUS_ONE_OPTIONAL` が `reveal_count_plus_one_this_turn` を立て、
  //     **公開のたびに**「1枚多く公開しますか？」を出す（`maybeAskRevealPlusOne`）。
  //     ⚠**自動加算にしない**＝原文は「してもよい」＝任意の置換なので、問わずに増やすと過剰実行。
  // ── LRIG_ATTACK_LIMIT / REDUCE_LRIG_ATTACK_LIMIT（§5.3 `O-236`・2026-09-04）──
  // 「このルリグは**ダウン状態でもアタックでき**、1ターンにこのルリグが**アタックできる上限は N になる**」
  //   ＋「このターン、このルリグがアタックできる**上限を M 減らす**」（`WXDi-D04-011-E1`）
  // ⚠**上限は「なる」＝置き換え**（加算ではない）。⚠**減らすのは下限0でクランプ**する。
  if (stub.id === 'LRIG_ATTACK_LIMIT') {
    const specLA = stub.lrigAttackLimit;
    if (!specLA) return done(addLog(ctx, '[ルリグのアタック上限: 内容が無いため何もしない]'));
    const nextLA: PlayerState = {
      ...ctx.ownerState,
      lrig_attack_limit_this_turn: specLA.limit,
      ...(specLA.whileDown ? { lrig_attack_while_down_this_turn: true } : {}),
    };
    return done(addLog({ ...ctx, ownerState: nextLA },
      `このターン、ルリグは${specLA.whileDown ? 'ダウン状態でもアタックでき、' : ''}アタックできる上限が${specLA.limit}になる`));
  }
  // 🆕§5.3 `O-236`＝デッキの一番上を公開し、そのレベルに応じて上限を減らす（`WXDi-D04-011-E1` の【自】）。
  //   ⚠**一致しないレベルなら何も減らさない**（原文はレベル1と2しか書いていない＝過剰に減らさない）。
  if (stub.id === 'REVEAL_DECK_TOP_AND_REDUCE_LRIG_ATTACK_LIMIT') {
    const tableRR = stub.revealReduceLrigLimit ?? [];
    const topRR = ctx.ownerState.deck[0];
    if (!topRR) return done(addLog(ctx, 'デッキにカードがない'));
    const cardRR = cardOf(ctx.cardMap, topRR);
    const ctxRR = addLog(ctx, `デッキの一番上を公開：${cardRR?.CardName ?? topRR}`);
    const lvsRR = levelChoicesOf(cardRR);
    if (lvsRR.length === 0) return done(ctxRR);
    if (lvsRR.length > 1 && stub.value === undefined) return askLevelAs(topRR, ctxRR, lv => ({ ...stub, value: lv } as EffectAction));
    const lvRR = typeof stub.value === 'number' ? stub.value : lvsRR[0];
    const hitRR = tableRR.find(t => t.level === lvRR);
    if (!hitRR) return done(ctxRR);
    return exec({ type: 'STUB', id: 'REDUCE_LRIG_ATTACK_LIMIT', value: hitRR.reduce } as StubAction as EffectAction, ctxRR);
  }
  if (stub.id === 'REDUCE_LRIG_ATTACK_LIMIT') {
    const decLA = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '1'), 10);
    const curLA = ctx.ownerState.lrig_attack_limit_this_turn;
    if (curLA === undefined) return done(addLog(ctx, 'アタック上限が設定されていない（減らせない）'));
    const nextLimit = Math.max(0, curLA - (Number.isFinite(decLA) ? decLA : 1));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, lrig_attack_limit_this_turn: nextLimit } },
      `このターン、ルリグがアタックできる上限が${nextLimit}になる（−${decLA}）`));
  }
  // ── CHECK_ZONE_FREE_CAST（§5.3 `O-244`・2026-09-04）──
  // 「デッキの上からN枚見る。その中から**コストの合計がM以下になるように**スペルをK枚まで**チェックゾーンに置き**、
  //   残りをデッキに加えてシャッフルする。この方法でチェックゾーンに置いたスペルを
  //   **好きな順番でコストを支払わずに使用する**」（`WXDi-P10-007-E3`）
  // 🔴旧 live は `LOOK_AND_REORDER{count:10}` だけで**本文が丸ごと落ちて**おり、しかも逆翻訳が
  //   「デッキの上10枚を見る」と**実装済みのように読めた**（census の高シグナルでしか気づけなかった）。
  // 🔑**受け皿は既存を組み合わせる**＝チェックゾーンは `field.check_rest`（`O-143` で複数枚対応済み）、
  //   無料使用の本体は `USE_SPELL_FROM_TRASH`（フリープレイ系＝主効果を実行する）。
  // 🔑**段階は `value` で見分ける**（`lastProcessedCards` の有無で見分けない＝前段の処理を巻き込む）。
  if (stub.id === 'CHECK_ZONE_FREE_CAST') {
    const specCF = stub.checkZoneFreeCast;
    if (!specCF) return done(addLog(ctx, '[チェックゾーンへ置いて使用: 内容が無いため何もしない]'));
    // ── 段0＝デッキの上からN枚を見て、その中からスペルを選ぶ（コスト合計の上限つき）。
    if (stub.value !== 'placed' && stub.value !== 'casting') {
      const lookedCF = ctx.ownerState.deck.slice(0, specCF.lookCount);
      if (lookedCF.length === 0) return done(addLog(ctx, 'デッキにカードがない'));
      const candsCF = lookedCF.filter(cn => cardOf(ctx.cardMap, cn)?.Type === 'スペル' && canUseByEffect(ctx, cn));
      // 🔴スペルが無くても選ぶ画面を出す＝旧は「（スペルなし）」と共有ログに書き、見た中身が相手に伝わった（報告 ba65b667 と同じ）。
      // ⚠**デッキ上を見て選ぶのは `SEARCH`**（`TargetScope` に `self_deck` は無い＝
      //   既存の「N枚見てその中から選ぶ」は全部 `SEARCH{visibleCards}` を通る）。
      return needsInteraction(logLooked(ctx, `デッキの上から${lookedCF.length}枚`, lookedCF), {
        type: 'SEARCH', visibleCards: candsCF,
        maxPick: candsCF.length ? Math.min(specCF.maxPick, candsCF.length) : specCF.maxPick, optional: true,
        selectionConstraint: { totalCostMax: specCF.totalCostMax },
        thenAction: ({ ...stub, value: 'placed',
          value2: lookedCF.join(',') } as StubAction) as EffectAction,
      });
    }
    // ── 段1＝選んだスペルをチェックゾーンへ、見た残りをデッキへ戻してシャッフル。
    if (stub.value === 'placed') {
      const lookedCF2 = stub.value2 ? stub.value2.split(',').filter(Boolean) : [];
      const chosenCF = (ctx.lastProcessedCards ?? []).filter(cn => lookedCF2.includes(cn));
      const restCF = lookedCF2.filter(cn => !chosenCF.includes(cn));
      const deckAfterCF = ctx.ownerState.deck.filter(cn => !lookedCF2.includes(cn));
      const stateCF: PlayerState = {
        ...ctx.ownerState,
        deck: shuffle([...deckAfterCF, ...restCF]),
        field: { ...ctx.ownerState.field, check_rest: [...(ctx.ownerState.field.check_rest ?? []), ...chosenCF] },
      };
      const ctxCF = addLog({ ...ctx, ownerState: stateCF },
        chosenCF.length > 0
          ? `${chosenCF.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? cn).join('・')}をチェックゾーンに置いた`
          : 'チェックゾーンに置かなかった');
      if (chosenCF.length === 0) return done(ctxCF);
      return exec({ ...stub, value: 'casting', value2: chosenCF.join(',') } as StubAction as EffectAction, ctxCF);
    }
    // ── 段2＝「好きな順番で」コストを支払わずに使用する（1枚ずつ選ばせる）。
    const remainCF = stub.value2 ? stub.value2.split(',').filter(Boolean) : [];
    if (remainCF.length === 0) return done(ctx);
    const castOne = (cn: string): EffectAction => ({
      type: 'SEQUENCE', steps: [
        // ⚠**チェックゾーンから外してから使う**＝残したままだと確認スロットが埋まって盤面が固まる
        //   （§5.1 `V-135`② で見た形）。
        { type: 'STUB', id: 'INTERNAL_CZFC_REMOVE_CHECK', carriedCardNum: cn } as StubAction,
        { type: 'STUB', id: 'USE_SPELL_FROM_TRASH', carriedCardNum: cn } as StubAction,
        { type: 'STUB', id: 'CHECK_ZONE_FREE_CAST', checkZoneFreeCast: specCF, value: 'casting',
          value2: remainCF.filter(x => x !== cn).join(',') } as StubAction,
      ],
    } as EffectAction);
    if (remainCF.length === 1) return exec(castOne(remainCF[0]), ctx);
    return needsInteraction(addLog(ctx, 'どちらのスペルから使用しますか？'), {
      type: 'CHOOSE', count: 1,
      options: remainCF.map((cn, i) => ({
        id: `czfc_${i}`,
        label: `${cardOf(ctx.cardMap, cn)?.CardName ?? cn} を使用`,
        action: castOne(cn), available: true,
      })),
    });
  }
  // INTERNAL_CZFC_REMOVE_CHECK: 使用する1枚をチェックゾーンから外す（§5.3 `O-244`）。
  if (stub.id === 'INTERNAL_CZFC_REMOVE_CHECK') {
    const cnRC = stub.carriedCardNum;
    if (!cnRC) return done(ctx);
    return done({ ...ctx, ownerState: { ...ctx.ownerState,
      field: { ...ctx.ownerState.field,
        check_rest: (ctx.ownerState.field.check_rest ?? []).filter(x => x !== cnRC) } } });
  }
  // ── CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM（§5.3 `O-243`・2026-09-04）──
  // 「**対戦相手の、シグニ1体とエナゾーンにあるカード1枚とトラッシュにあるカード1枚**を対象とし、
  //   **あなたのエナゾーンから赤と青と緑の＜天使＞のシグニを1枚ずつ**デッキに加えてシャッフルする。
  //   **そうした場合、それらを**シャッフルしてデッキの一番下に置く」（`WX21-028-E2`）
  // 🔑**段階は `value` で見分ける**（`lastProcessedCards` の有無で見分けると前段の処理を巻き込む＝
  //   `USE_SPELL_FROM_TRASH_PAYING_COST` と同じ規約）。確定した対象は `value2` へ焼き込んで運ぶ。
  // 🔴**「そうした場合」＝コストを払えなければ対象は動かさない**（払えないのに動かすと過剰実行）。
  if (stub.id === 'CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM') {
    const specCZ = stub.crossZoneTriple;
    if (!specCZ) return done(addLog(ctx, '[3ゾーン対象: 内容が無いため何もしない]'));
    const pickedCZ: string[] = stub.value2 ? stub.value2.split(',').filter(Boolean) : [];
    // 🆕🔴**§5.3 `O-350`（2026-09-12）＝段数は「選べた枚数」と別に数える。**
    //   旧実装は `value2` の要素数を段数にしつつ、**空文字（＝候補が居ないゾーンを飛ばした印）を
    //   `filter(Boolean)` で捨てていた**＝飛ばしても段が進まず**同じ段を無限に再入**した
    //   （`''.join(',')` が falsy な `''` になるので、1段目が空なら `value2` ごと消える）。
    //   ⇒ `npm run fuzz -- --games 2000 --moves 80` で `Maximum call stack size exceeded` × 10。
    //   ⚠**相手の場・エナ・トラッシュのどれかが空**なら必ず踏む（＝軽い fuzz でも運次第で出る形）。
    const stageCZ = typeof stub.value === 'number' ? stub.value : pickedCZ.length;
    // ── 段0〜2＝相手の 場／エナ／トラッシュ から1枚ずつ宣言する。
    if (stageCZ < 3) {
      const zonesCZ: Array<{ cands: string[]; scope: TargetScope; label: string }> = [
        { cands: fieldSigniStacks(ctx.otherState).flatMap(st2 => st2?.at(-1) ? [st2.at(-1)!] : []), scope: 'opp_field', label: '対戦相手のシグニ' },
        { cands: [...ctx.otherState.energy], scope: 'opp_energy', label: '対戦相手のエナゾーン' },
        { cands: [...ctx.otherState.trash], scope: 'opp_trash', label: '対戦相手のトラッシュ' },
      ];
      const zCZ = zonesCZ[stageCZ];
      // ⚠**候補が無いゾーンは飛ばす**（原文「1枚を対象とし」＝居なければその枠は取れない）。
      if (zCZ.cands.length === 0) {
        return exec({ ...stub, value: stageCZ + 1, value2: pickedCZ.join(',') } as StubAction as EffectAction, ctx);
      }
      return needsInteraction(addLog(ctx, `${zCZ.label}から1枚を対象にする`), {
        type: 'SELECT_TARGET', candidates: zCZ.cands, count: 1, optional: false, targetScope: zCZ.scope,
        thenAction: ({ type: 'STUB', id: 'INTERNAL_CZT_PICKED', crossZoneTriple: specCZ,
          value: stageCZ, value2: pickedCZ.join(',') } as StubAction) as EffectAction,
      });
    }
    // ── 段3＝コスト（エナから指定色の＜story＞のシグニを1枚ずつデッキへ）。
    // 🔴2026-12-24＝どのカードで払うかを色ごとに選ぶ（旧＝先頭から自動・複数の色を持つカードを先に使って足りなくなることもあった）。
    const targetsCZ = pickedCZ.filter(Boolean);
    const colorCandsCZ = (color: string, used: string[]): string[] => ctx.ownerState.energy.filter(cn => {
      const c = cardOf(ctx.cardMap, cn);
      return !used.includes(cn) && isSigniCard(c) && (c.Color ?? '').includes(color) && (c.CardClass ?? '').includes(specCZ.story);
    });
    const canFinishCZ = (used: string[], i: number): boolean => i >= specCZ.colors.length
      || colorCandsCZ(specCZ.colors[i], used).some(cn => canFinishCZ([...used, cn], i + 1));
    // 🔴**払えなければ「そうした場合」が成立しない**＝対象は1枚も動かさない。
    if (!canFinishCZ([], 0)) {
      return done(addLog(ctx, `エナに${specCZ.colors.map(c => `《${c}》`).join('')}の＜${specCZ.story}＞のシグニが揃っていない（対象は動かない）`));
    }
    const payCZ: string[] = stub.pileHandCards ? [...stub.pileHandCards] : [];
    while (payCZ.length < specCZ.colors.length) {
      const color = specCZ.colors[payCZ.length];
      const cands = colorCandsCZ(color, payCZ).filter(cn => canFinishCZ([...payCZ, cn], payCZ.length + 1));
      if (cands.length === 1) { payCZ.push(cands[0]); continue; }
      return needsInteraction(addLog(ctx, `デッキに加える${color}の＜${specCZ.story}＞のシグニを選ぶ`), {
        type: 'SELECT_TARGET', candidates: cands, count: 1, optional: false, targetScope: 'self_energy',
        thenAction: { ...stub, id: 'INTERNAL_CZT_PAID', pileHandCards: payCZ } as StubAction as EffectAction,
      });
    }
    const usedCZ = new Set<string>(payCZ);
    const ownerAfterCZ: PlayerState = {
      ...ctx.ownerState,
      energy: ctx.ownerState.energy.filter(cn => !usedCZ.has(cn)),
      deck: shuffle([...ctx.ownerState.deck, ...payCZ]),
    };
    // 対象は**それぞれの持ち主のデッキ**の一番下へ（原文「それらをシャッフルしてデッキの一番下に置く」）。
    // 🔴2026-12-14（§5.8 キーフォーマットの残り・同じ形の全数）＝場のシグニは**場を離れる共通の1本**（`removeFromField`）で離す。
    //   旧＝ゾーンを `null` にしていた＝下に重なっていたカードが消え、【チャーム】【アクセ】・印が残り、チアゾーンのシグニは場に残ったままデッキにも入った。
    const fieldTargetsCZ = targetsCZ.filter(cn => fieldSigniStacks(ctx.otherState).some(st2 => st2?.at(-1) === cn));
    const leftCZ = fieldTargetsCZ.reduce((st, cn) => removeFromField(cn, st), ctx.otherState);
    const otherAfterCZ: PlayerState = {
      ...leftCZ,
      energy: leftCZ.energy.filter(cn => !targetsCZ.includes(cn)),
      trash: leftCZ.trash.filter(cn => !targetsCZ.includes(cn)),
      deck: [...leftCZ.deck, ...shuffle([...targetsCZ])],
    };
    return done(addLog({ ...ctx, ownerState: ownerAfterCZ, otherState: otherAfterCZ, lastProcessedCards: targetsCZ },
      `エナから${payCZ.length}枚をデッキへ加えてシャッフルし、対象${targetsCZ.length}枚を対戦相手のデッキの一番下へ`));
  }
  // INTERNAL_CZT_PICKED: `CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM` の各段の確定（選んだ1枚を積んで再入）。
  // INTERNAL_CZT_PAID: 同じ効果のコストで選んだ1枚を積んで再入
  if (stub.id === 'INTERNAL_CZT_PAID') {
    return exec({ ...stub, id: 'CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM',
      pileHandCards: [...(stub.pileHandCards ?? []), ...(ctx.lastProcessedCards ?? [])] } as StubAction as EffectAction, ctx);
  }
  if (stub.id === 'INTERNAL_CZT_PICKED') {
    // 🔴**§5.3 `O-350`**＝段は `value` で数え、`value2` には**実際に選べた対象だけ**を積む
    //   （旧は空文字を段の印として `value2` へ積んでいたが、読み手が `filter(Boolean)` で捨てていた）。
    const prevCZP = stub.value2 ? stub.value2.split(',').filter(Boolean) : [];
    const stagePrevCZP = typeof stub.value === 'number' ? stub.value : prevCZP.length;
    const gotCZP = ctx.lastProcessedCards?.[0];
    return exec({ type: 'STUB', id: 'CROSS_ZONE_TRIPLE_TARGET_TO_DECK_BOTTOM',
      crossZoneTriple: stub.crossZoneTriple,
      value: stagePrevCZP + 1,
      value2: [...prevCZP, ...(gotCZP ? [gotCZP] : [])].join(','),
    } as StubAction as EffectAction, ctx);
  }
  if (stub.id === 'REVEAL_COUNT_PLUS_ONE_OPTIONAL') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, reveal_count_plus_one_this_turn: true } },
      'このターン、デッキの上から公開する枚数を1枚増やしてもよい'));
  }
  // MAGIC_BOX_REVEAL: 場のMBを表向きにしてシグニにする。
  // payload 付きは「N枚まで」なので、条件を満たすMBの任意の部分集合（0枚を含む）を選ばせる。
  if (stub.id === 'MAGIC_BOX_REVEAL' && stub.magicBoxReveal) {
    const mbsReveal = ctx.ownerState.field.signi_magic_boxes ?? [null, null, null];
    const eligibleZones = mbsReveal.flatMap((mbCard, zone) => {
      if (!mbCard) return [];
      // 🔴2026-10-22＝シグニが居るゾーンの【マジックボックス】はシグニにできない（置き場が無い）＝候補に出さない。
      //   旧＝表向きにしたカードでゾーンを**上書き**し、居たシグニがゲームから消えた（自己対戦の VANISH・《ちより　第三章》）。
      if (ctx.ownerState.field.signi[zone]?.length) return [];
      const cardData = cardOf(ctx.cardMap, mbCard);
      return isSigniCard(cardData) && matchesFilter(cardData, stub.magicBoxReveal!.filter)
        ? [zone] : [];
    });
    if (eligibleZones.length === 0) {
      return done({ ...addLog(ctx, '条件を満たす【マジックボックス】なし'), lastProcessedCards: [] });
    }
    const max = Math.min(stub.magicBoxReveal.count, eligibleZones.length);
    const subsets: number[][] = [];
    for (let mask = 1; mask < (1 << eligibleZones.length); mask++) {
      const zones = eligibleZones.filter((_, i) => (mask & (1 << i)) !== 0);
      if (zones.length <= max) subsets.push(zones);
    }
    return exec({
      type: 'CHOOSE', choose_count: 1, from_count: subsets.length + 1,
      choices: [
        ...subsets.map(zones => ({
          choiceId: `magic_box_${zones.join('_')}`,
          label: zones.map(zone => {
            const cardNum = mbsReveal[zone]!;
            return `シグニゾーン${zone + 1}（${cardOf(ctx.cardMap, cardNum)?.CardName ?? cardNum}）`;
          }).join('・') + 'を表向きにする',
          action: {
            type: 'STUB', id: 'INTERNAL_MAGIC_BOX_REVEAL',
            magicBoxReveal: stub.magicBoxReveal,
            magicBoxRevealZones: zones,
          } as StubAction as EffectAction,
        })),
        {
          choiceId: 'magic_box_skip', label: '表向きにしない',
          action: { type: 'STUB', id: 'INTERNAL_MAGIC_BOX_REVEAL', magicBoxRevealZones: [] } as StubAction,
        },
      ],
    }, ctx);
  }
  // 旧payload無しは従来互換で全MBを処理。内部actionは選ばれたゾーンだけを処理する。
  if (stub.id === 'MAGIC_BOX_REVEAL' || stub.id === 'INTERNAL_MAGIC_BOX_REVEAL') {
    const mbsReveal = ctx.ownerState.field.signi_magic_boxes ?? [null, null, null];
    const newSigniReveal = [...ctx.ownerState.field.signi] as (string[] | null)[];
    const newMBsReveal = [...mbsReveal] as (string | null)[];
    const revealedCards: string[] = [];
    const revealLimit = stub.magicBoxReveal?.count ?? 3;
    const requestedZones = stub.id === 'INTERNAL_MAGIC_BOX_REVEAL'
      ? (stub.magicBoxRevealZones ?? []).slice(0, revealLimit)
      : [0, 1, 2];
    for (const i of requestedZones) {
      if (revealedCards.length >= revealLimit) break;
      if (i < 0 || i >= 3) continue;
      if (!mbsReveal[i]) continue;
      if (newSigniReveal[i]?.length || !canPlaceInSigniZone(ctx.ownerState, i, ctx.cardMap)) continue;   // シグニが居るゾーンは上書きしない（上の候補と同じ規約）
      const mbCard = mbsReveal[i]!;
      const cardData = cardOf(ctx.cardMap, mbCard);
      // 中身がシグニでない、またはpayloadのクラス等を満たさないMBは裏向きのまま残す。
      // 不明なカードも場へ出さない（旧実装は cardMap miss を通す fail-open だった）。
      if (!cardData || !isSigniCard(cardData)
          || (stub.magicBoxReveal?.filter && !matchesFilter(cardData, stub.magicBoxReveal.filter))) continue;
      newSigniReveal[i] = [mbCard];
      newMBsReveal[i] = null;
      revealedCards.push(mbCard);
    }
    if (revealedCards.length === 0) {
      return done({ ...addLog(ctx, 'MBを表向きにしない（または条件を満たす中身なし）'), lastProcessedCards: [] });
    }
    const newOwnerReveal: PlayerState = {
      ...ctx.ownerState,
      field: { ...ctx.ownerState.field, signi: newSigniReveal, signi_magic_boxes: newMBsReveal },
    };
    const names = revealedCards.map(c => ctx.cardMap.get(c)?.CardName ?? c).join('、');
    return done(addLog({ ...ctx, ownerState: newOwnerReveal, lastProcessedCards: revealedCards },
      `【マジックボックス】表向き→シグニ：${names}`));
  }
  // ACCE_OP: アクセ操作（汎用ログ）
  if (stub.id === 'ACCE_OP') {
    const acceCountAO = countAcce(ctx.ownerState.field);
    return done(addLog(ctx, `アクセ操作（現在${acceCountAO}個のアクセ）`));
  }
  // ACCE_SIGNI_ALL_COLOR: アクセ中のシグニを全色にする
  if (stub.id === 'ACCE_SIGNI_ALL_COLOR') {
    const srcASAC = ctx.sourceCardNum;
    const zoneIdxASAC = findAcceZone(ctx.ownerState.field, srcASAC);
    if (zoneIdxASAC < 0) return done(addLog(ctx, 'アクセ中のシグニが見つからない'));
    const targetSigniASAC = fieldSigniStacks(ctx.ownerState)[zoneIdxASAC]?.at(-1);   // 🆕`O-540`＝チアゾーンは添字3
    if (!targetSigniASAC) return done(addLog(ctx, 'アクセ先のシグニがいない'));
    // story_overrides にフラグとして記録（全色付与の意）
    const ovASAC = { ...(ctx.ownerState.story_overrides ?? {}), [targetSigniASAC]: 'ALL_COLOR' };
    const newSASAC: PlayerState = { ...ctx.ownerState, story_overrides: ovASAC };
    return done(addLog({ ...ctx, ownerState: newSASAC },
      `${ctx.cardMap.get(targetSigniASAC)?.CardName ?? targetSigniASAC}が全色を持つ`));
  }
  // SET_ACCE_CHOICE: アクセ装着時に選んだ付与能力のインデックスを記録（SPK01-11 ラズベリー）。
  // sourceCardNum（=このアクセカード）をキーに ownerState.acce_choice へ保存。GRANT_ACCE_HOST_ABILITY(byChoice)
  // がこのインデックスを読み、対応する1能力だけをホストへ付与する。
  if (stub.id === 'SET_ACCE_CHOICE') {
    const acceSAC = ctx.sourceCardNum;
    if (!acceSAC) return done(ctx);
    const idxSAC = typeof stub.value === 'string' ? parseInt(stub.value, 10) : (stub.value ?? 0);
    const newChoice = { ...(ctx.ownerState.acce_choice ?? {}), [acceSAC]: idxSAC };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, acce_choice: newChoice } },
      `アクセ付与能力（${idxSAC + 1}番目）を選択`));
  }
  // TRASH_ACCE_AT_TURN_END: アクセカードをターン終了時にトラッシュ（即座に処理）
  // TRASH_ACCE_AT_TURN_END: このシグニに付いているアクセ1枚をトラッシュへ
  if (stub.id === 'TRASH_ACCE_AT_TURN_END') {
    const srcTATE = ctx.sourceCardNum;
    const zoneIdxTATE = srcTATE
      ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === srcTATE)
      : -1;
    const acceTATE = zoneIdxTATE >= 0 ? acceCardsAt(ctx.ownerState.field, zoneIdxTATE)[0] : null;
    if (!acceTATE) return done(addLog(ctx, 'アクセなし'));
    const newAcceTATE = cloneAcceSlots(ctx.ownerState.field);
    const remainingTATE = acceCardsAt(ctx.ownerState.field, zoneIdxTATE).filter(cn => cn !== acceTATE);
    newAcceTATE[zoneIdxTATE] = remainingTATE.length > 0 ? remainingTATE : null;
    const newSTATE: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, acceTATE],
      field: { ...ctx.ownerState.field, signi_acce: newAcceTATE },
    };
    return done(addLog({ ...ctx, ownerState: newSTATE },
      `${ctx.cardMap.get(acceTATE)?.CardName ?? acceTATE}（アクセ）→トラッシュ`));
  }
  // TRASH_SELF_ACCE_ALL: 効果元シグニに付いている全【アクセ】をトラッシュへ。
  if (stub.id === 'TRASH_SELF_ACCE_ALL') {
    const source = ctx.sourceCardNum;
    const zoneIdx = source ? ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === source) : -1;
    if (zoneIdx < 0) return done({ ...addLog(ctx, '効果元シグニが場にない'), lastProcessedCards: [] });
    const trashed = acceCardsAt(ctx.ownerState.field, zoneIdx);
    if (trashed.length === 0) return done({ ...addLog(ctx, 'アクセなし'), lastProcessedCards: [] });
    const nextAcce = cloneAcceSlots(ctx.ownerState.field);
    nextAcce[zoneIdx] = null;
    const nextState: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, ...trashed],
      field: { ...ctx.ownerState.field, signi_acce: nextAcce },
    };
    return done({ ...addLog({ ...ctx, ownerState: nextState }, `効果元シグニのアクセ${trashed.length}枚をトラッシュへ`), lastProcessedCards: trashed });
  }
  // 表示: 宣言したシグニは場にあるかぎり、好きな枚数の【アクセ】を付けることができる
  // GRANT_MULTI_ACCE_WHILE_ON_FIELD（`WXK04-053`）＝読み手は `collectMultiAcceLimits`。
  if (stub.id === 'GRANT_MULTI_ACCE_WHILE_ON_FIELD') {
    const targetsGM = stub.fixedCardNums ?? (stub.targetsStored ? (ctx.storedTargetCards ?? []) : []);
    const onFieldGM = targetsGM.filter(n => fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === n));
    if (onFieldGM.length === 0) return done(addLog(ctx, '対象のシグニがいない'));
    const tGM = (ctx.ownerState.ability_clock ?? 0) + 0.5;
    const mapGM = { ...(ctx.ownerState.multi_acce_unlimited_while_on_field ?? {}) };
    for (const n of onFieldGM) mapGM[n] = tGM;
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, multi_acce_unlimited_while_on_field: mapGM } },
      `${onFieldGM.map(n => ctx.cardMap.get(n.split('#')[0])?.CardName ?? n).join('・')}は場にあるかぎり、好きな枚数の【アクセ】を付けられる`));
  }
  // MULTI_ACCE_LIMIT: アクセを特定枚数に制限（ログのみ）
  if (stub.id === 'MULTI_ACCE_LIMIT') {
    const acceCountMAL = countAcce(ctx.ownerState.field);
    return done(addLog(ctx, `マルチアクセ制限（現在${acceCountMAL}個）`));
  }
  // CHOOSE_HAND_CARD: 手札から1枚選択（lastProcessedCardsに設定）
  if (stub.id === 'CHOOSE_HAND_CARD') {
    const handCHC = ctx.ownerState.hand;
    if (handCHC.length === 0) return done(addLog(ctx, '手札なし'));
    const noopCHC: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: handCHC, count: 1, optional: true,
      targetScope: 'self_hand', thenAction: noopCHC as EffectAction,
    });
  }
  // CHOOSE_HAND_OR_ENERGY: デッキ上N枚から任意枚数を手札に加え、残りをエナへ（LOOK_AND_REORDER後）。
  // 🆕**見る枚数は payload（`handOrEnergyLookCount`）**（§5.3 `O-60` 第54バッチ・2026-09-03）。
  // 🔑N は**「その中から〜」の前の文**にあるので文単位では読めない＝`effectParser` の
  //   **効果単位の後処理**（`fillReveal`）が `①②③` のセグメントへスコープを狭めて刻む。
  // 🔴旧実装は `EffectText + BurstText`（カード全文）の最初の `N枚見る` を拾い、外れると
  //   **既定 3 枚**へ落ちていた＝`WXDi-CP01-004` のように**別の選択肢の数字**が先に並ぶ形では
  //   原文と違う枚数になりうるし、原文 5 枚の `WXDi-CP02-003` は当たっていたから合っていただけ。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'CHOOSE_HAND_OR_ENERGY') {
    const revealCountCHOE = stub.handOrEnergyLookCount;
    if (revealCountCHOE === undefined) return done(addLog(ctx, '見る枚数なし（未指定）'));
    const topCardsCHOE = ctx.ownerState.deck.slice(0, revealCountCHOE);
    if (topCardsCHOE.length === 0) return done(addLog(ctx, 'デッキなし'));
    const addToHandCHOE: import('../types/effects').AddToHandAction = { type: 'ADD_TO_HAND', owner: 'self' };
    return needsInteraction(addLog(ctx, `デッキ上${topCardsCHOE.length}枚から手札に加えるカードを選択（残りはエナへ）`), {
      type: 'SEARCH', visibleCards: topCardsCHOE, maxPick: topCardsCHOE.length,
      thenAction: addToHandCHOE as EffectAction, restDest: 'energy',
    });
  }
  // INTERNAL_OPP_DECK_TRASH_N: 相手デッキの上からN枚をトラッシュ
  if (stub.id === 'INTERNAL_OPP_DECK_TRASH_N') {
    const cntIODTN = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '4'));
    const trashedIODTN = ctx.otherState.deck.slice(0, cntIODTN);
    const newOtherIODTN: PlayerState = {
      ...ctx.otherState,
      deck: ctx.otherState.deck.slice(cntIODTN),
      trash: [...ctx.otherState.trash, ...trashedIODTN],
    };
    return done(addLog({ ...ctx, otherState: newOtherIODTN }, `相手デッキ上から${trashedIODTN.length}枚トラッシュ`));
  }
  // INTERNAL_ODC_COLOR_CHECK: 色宣言後、lastProcessedCards[0]の色を確認してペナルティ適用
  // 🗑**2026-09-02（索引 B 第2巡・§5.3 `O-163`）＝到達不能になった**＝唯一の呼び出し元だった
  //   `OPP_DECLARE_CHOICE` のカード全文 regex 枝を撤去したため。**残してあるのは互換のためではない**＝
  //   `execStubPart*` の id は保存済みの `pending_effect` から復帰しうるので、
  //   進行中の対戦を壊さないよう1バージョンだけ残す（次に触るとき消してよい）。
  if (stub.id === 'INTERNAL_ODC_COLOR_CHECK') {
    const declaredColor = typeof stub.value === 'string' ? stub.value : '';
    const targetInstIOCC = ctx.lastProcessedCards?.[0];
    const targetCardIOCC = targetInstIOCC ? cardOf(ctx.cardMap, targetInstIOCC) : undefined;
    const cardColorIOCC = targetCardIOCC?.Color ?? '';
    const revealName = targetCardIOCC?.CardName ?? targetInstIOCC ?? '?';
    // 宣言色と一致しないか確認（カードの色が宣言を含まない → 対戦相手の全シグニをトラッシュ）
    const colorMatchIOCC = cardColorIOCC.includes(declaredColor);
    const logMsg = `公開: ${revealName}（色: ${cardColorIOCC}）/ 宣言: ${declaredColor} → ${colorMatchIOCC ? '一致（ペナルティなし）' : '不一致→相手全シグニトラッシュ'}`;
    if (!colorMatchIOCC) {
      // 相手の全シグニをトラッシュへ（スタック下のカードも含めて）
      // 🔴2026-10-21＝場を離れる処理の共通の1本（`removeFromField`）を通す＝【チャーム】【アクセ】はトラッシュ・【ソウル】はルリグトラッシュ
      //   （旧＝ゾーンを手で null にしていた＝付いていた札が浮いて残った）。下のカードは removeFromField がトラッシュへ置く。
      let newOtherIOCC = ctx.otherState;
      for (let zi = 0; zi < 3; zi++) {
        const topIOCC = newOtherIOCC.field.signi[zi]?.at(-1);
        if (!topIOCC) continue;
        newOtherIOCC = removeFromField(topIOCC, newOtherIOCC);
        newOtherIOCC = { ...newOtherIOCC, trash: [...newOtherIOCC.trash, topIOCC] };
      }
      return done(addLog({ ...ctx, otherState: newOtherIOCC }, logMsg));
    }
    return done(addLog(ctx, logMsg));
  }
  // ═══ DECLARED_ICON_HAND_DISCARD_BANISH（§6.4 O-34(e)・`WXDi-P12-055-E1`）═══
  // 「対戦相手のシグニ１体を対象とし、あなたの手札を１枚選んでもよい。そうした場合、対戦相手は
  //  《白》〜《無》から１つを宣言する。あなたはその選んだカードを捨て、そのカードが宣言されたアイコンを
  //  持たない場合、それをバニッシュする。」＝**対象宣言→手札選択（任意）→相手の色宣言→捨てて判定**の4段。
  // 🔴従来はこの効果が丸ごと UNKNOWN に落ち、汎用 `OPP_DECLARE_CHOICE`（外れると**相手の全シグニを
  //   トラッシュ**する別カード用の分岐）と `BANISH{owner:'self'}`（＝**自分のシグニをバニッシュ**）
  //   だけが残っていた＝対象・手札選択・捨てる処理がすべて欠落した別物。
  // 🔑**段を跨ぐ参照は `carried*` に焼き込む**＝`lastProcessedCards` は resume を跨いで生存しない。
  if (stub.id === 'DECLARED_ICON_HAND_DISCARD_BANISH') {
    const candsDIHD = fieldCandidates(ctx.otherState, { cardType: 'シグニ' }, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.otherState, ctx));
    if (candsDIHD.length === 0) return done(addLog(ctx, '対象にできる対戦相手のシグニがいない'));
    return selectOrInteract(candsDIHD, 1, false, 'opp_field',
      { type: 'STUB', id: 'INTERNAL_DECLARED_ICON_PICK_HAND' } as StubAction as EffectAction, undefined, ctx);
  }
  if (stub.id === 'INTERNAL_DECLARED_ICON_PICK_HAND') {
    const targetDIPH = ctx.lastProcessedCards?.[0];
    if (!targetDIPH) return done(addLog(ctx, '対象が確定していない'));
    if (ctx.ownerState.hand.length === 0) return done(addLog(ctx, '手札が無いため何も起きない'));
    // ⚠**任意**（「選んでもよい」）＝選ばなければ後段（宣言・捨てる・バニッシュ）は一切走らない。
    return needsInteraction(addLog(ctx, '手札を1枚選ぶ（選ばなければ何も起きない）'), {
      type: 'SELECT_TARGET', candidates: [...ctx.ownerState.hand], count: 1, optional: true,
      targetScope: 'self_hand',
      thenAction: { type: 'STUB', id: 'INTERNAL_DECLARED_ICON_DECLARE', carriedTargetNum: targetDIPH } as StubAction as EffectAction,
    });
  }
  if (stub.id === 'INTERNAL_DECLARED_ICON_DECLARE') {
    const handDIDD = ctx.lastProcessedCards?.[0];
    const targetDIDD = stub.carriedTargetNum;
    if (!handDIDD || !targetDIDD) return done(addLog(ctx, 'アイコン宣言の前提が揃っていない'));
    // ⚠《無》を含む6択（既存の `OPP_DECLARE_COLOR` は5色＝無が無い）。原文の候補は
    //   《白》《赤》《青》《緑》《黒》《無》の6つ。
    const colorsDIDD = ['白', '赤', '青', '緑', '黒', '無'];
    return needsInteraction(addLog(ctx, '対戦相手がアイコンを宣言する（白/赤/青/緑/黒/無）'), {
      type: 'CHOOSE', count: 1, opponentResponds: true,
      options: colorsDIDD.map(c => ({
        id: `declared_icon_${c}`, label: `《${c}》を宣言`, available: true,
        action: { type: 'STUB', id: 'INTERNAL_DECLARED_ICON_RESOLVE',
          value: c, carriedCardNum: handDIDD, carriedTargetNum: targetDIDD } as StubAction as EffectAction,
      })),
    });
  }
  if (stub.id === 'INTERNAL_DECLARED_ICON_RESOLVE') {
    const declaredDIR = typeof stub.value === 'string' ? stub.value : '';
    const handDIR = stub.carriedCardNum;
    const targetDIR = stub.carriedTargetNum;
    if (!handDIR || !targetDIR) return done(addLog(ctx, 'アイコン判定の前提が揃っていない'));
    const cardDIR = cardOf(ctx.cardMap, handDIR);
    const nameDIR = cardDIR?.CardName ?? handDIR;
    // 「あなたはその選んだカードを捨て」＝判定の**前**に必ず捨てる（外れても当たっても捨てる）。
    let cDIR = addLog({
      ...ctx,
      ownerState: {
        ...ctx.ownerState,
        hand: ctx.ownerState.hand.filter(n => n !== handDIR),
        trash: [...ctx.ownerState.trash, handDIR],
      },
    }, `${nameDIR}を捨てた（宣言《${declaredDIR}》）`);
    // 「そのカードが宣言されたアイコンを持たない場合」＝**色アイコン**の照合（多色は部分一致）。
    if ((cardDIR?.Color ?? '').includes(declaredDIR)) {
      return done(addLog(cDIR, `${nameDIR}は《${declaredDIR}》を持つためバニッシュされない`));
    }
    cDIR = addLog(cDIR, `${nameDIR}は《${declaredDIR}》を持たない`);
    return exec({
      type: 'BANISH',
      target: { type: 'SIGNI', owner: 'opponent', count: 1, filter: { cardType: 'シグニ' } },
      fixedCardNums: [targetDIR],
    } as unknown as EffectAction, cDIR);
  }
  // ═══ DECLARE_ICON_REVEAL_CHECK（§5.3 `O-163`・2026-09-02 索引 B 第2巡）═══
  // 「あなたの手札を１枚選ぶ。対戦相手は《白》〜《無》から１つ（と、シグニかスペルから１つ）を宣言する。
  //  そのカードを公開し、〈一致した軸の数〉に応じた帰結を行う」＝**手札選択→宣言（1〜2軸）→公開→分岐**。
  // 🔴旧実装＝`OPP_DECLARE_CHOICE`＋`INTERNAL_ODC_COLOR_CHECK` が**カード全文 regex**でペナルティを
  //   「相手の全シグニをトラッシュ」1種類に焼き込んでおり（`census:enginetext` A群）、
  //   `WX16-Re17-E1` の3分岐は JSON 側に**素の3ステップ**として並んでいた＝毎回まとめて起きていた。
  // 🔑段を跨ぐ状態は `stub.declareIconReveal` と `carriedCardNum` に焼き込む
  //   （`lastProcessedCards` は resume を跨いで生存しない＝`DECLARED_ICON_HAND_DISCARD_BANISH` と同じ規約）。
  if (stub.id === 'INTERNAL_DIRC_DECLARE_ICON') {
    const specDI = stub.declareIconReveal;
    const handDI = ctx.lastProcessedCards?.[0];
    if (!specDI || !handDI) return done(addLog(ctx, 'アイコン宣言の前提が揃っていない'));
    // ⚠《無》を含む6択（原文の候補は《白》《赤》《青》《緑》《黒》《無》）。
    const colorsDI = ['白', '赤', '青', '緑', '黒', '無'];
    return needsInteraction(addLog(ctx, '対戦相手がアイコンを宣言する（白/赤/青/緑/黒/無）'), {
      type: 'CHOOSE', count: 1, opponentResponds: true,
      options: colorsDI.map(c => ({
        id: `dirc_icon_${c}`, label: `《${c}》を宣言`, available: true,
        action: { type: 'STUB', id: 'INTERNAL_DIRC_DECLARE_TYPE', carriedCardNum: handDI,
          declareIconReveal: { ...specDI, icon: c } } as StubAction as EffectAction,
      })),
    });
  }
  if (stub.id === 'INTERNAL_DIRC_DECLARE_TYPE') {
    const specDT = stub.declareIconReveal;
    const handDT = stub.carriedCardNum;
    if (!specDT || !handDT) return done(addLog(ctx, 'カード種類宣言の前提が揃っていない'));
    // 種類を宣言しない形（`WX05-006-E3` / `PR-K060-E2-G`）はそのまま判定へ。
    if (!specDT.declare.includes('cardType')) {
      return exec(({ type: 'STUB', id: 'INTERNAL_DIRC_RESOLVE', carriedCardNum: handDT,
        declareIconReveal: specDT } as StubAction) as EffectAction, ctx);
    }
    const typesDT = ['シグニ', 'スペル'];
    return needsInteraction(addLog(ctx, '対戦相手がカードの種類を宣言する（シグニ/スペル）'), {
      type: 'CHOOSE', count: 1, opponentResponds: true,
      options: typesDT.map(tp => ({
        id: `dirc_type_${tp}`, label: `${tp}を宣言`, available: true,
        action: { type: 'STUB', id: 'INTERNAL_DIRC_RESOLVE', carriedCardNum: handDT,
          declareIconReveal: { ...specDT, cardType: tp } } as StubAction as EffectAction,
      })),
    });
  }
  if (stub.id === 'INTERNAL_DIRC_RESOLVE') {
    const specRS = stub.declareIconReveal;
    const handRS = stub.carriedCardNum;
    if (!specRS || !handRS) return done(addLog(ctx, 'アイコン判定の前提が揃っていない'));
    const cardRS = cardOf(ctx.cardMap, handRS);
    const nameRS = cardRS?.CardName ?? handRS;
    // ⚠「宣言されたアイコン」は**カードの色**で近似する（`DECLARED_ICON_HAND_DISCARD_BANISH` と同じ判定）。
    const iconHit = specRS.declare.includes('icon')
      && !!specRS.icon && (cardRS?.Color ?? '').includes(specRS.icon);
    const typeHit = specRS.declare.includes('cardType')
      && !!specRS.cardType && cardRS?.Type === specRS.cardType;
    const matched = (iconHit ? 1 : 0) + (typeHit ? 1 : 0);
    const declaredLabel = [specRS.icon ? `《${specRS.icon}》` : null, specRS.cardType].filter(Boolean).join('・');
    // 「そのカードを公開し」＝公開するだけ（捨てない）。
    const cRS = addLog(ctx, `${nameRS}を公開（宣言: ${declaredLabel} / 一致 ${matched}軸）`);
    const hitRS = specRS.outcomes.find(o => o.matched === matched);
    if (!hitRS) return done(addLog(cRS, '一致数に対応する帰結なし（何も起きない）'));
    return exec(hitRS.action, cRS);
  }
  // OPP_DECLARE_CHOICE: 対戦相手が《色》を宣言する（ウリス系のエクシード）。
  // ⚠①②パターン（「対戦相手は以下のNつから1つを選び、〇〇はそれを行う」）は
  //   §5.3 `O-60` 第14バッチで **parser の `CHOOSE{opponentResponds, costlessOpponentChoice}`** へ移した。
  //   旧実装は実行時に**カード全文**から `①([^②③]+)` を切り出して数本の regex でアクションを推測しており、
  //   **当たらない選択肢は静かに消え、0個なら no-op**、さらに**実行者を `stub.id` で決めていた**。
  //   ここに戻さないこと（JSON を見ても何が起きるか分からなくなる）。
  if (stub.id === 'OPP_DECLARE_CHOICE') {
    // 🆕**2026-09-02（索引 B 第2巡・§5.3 `O-163`）＝カード全文 regex の枝を撤去した。**
    //   旧＝ここで `EffectText` 全文を読んで「ウリス系の色宣言」と判定し、
    //   `INTERNAL_ODC_COLOR_CHECK`（ペナルティが「相手の全シグニをトラッシュ」1種類に焼き込み）へ流していた。
    //   ⇒ 該当3効果は `DECLARE_ICON_REVEAL_CHECK`（宣言する軸と一致軸数ごとの帰結を JSON に持つ）へ移した＝
    //   **live にこの STUB を出す効果は0件**。parser 側の綴り（`parseSentencePart3`）は残してあるので、
    //   新しいカードがここへ落ちたら**ログだけ**が出る＝`census:stubs` A群🔴 が拾って気づける。
    return done(addLog(ctx, `相手選択（解析不可: ${stub.id}）`));
  }
  // OPP_LRIG_UNDER_TO_LRIG_TRASH: 対戦相手のセンタールリグの下からカードを対象とし、相手のルリグトラッシュへ。
  // 表示: OPP_LRIG_UNDER_TO_LRIG_TRASH: 対戦相手のセンタールリグの下からカードを対象とし、それらをルリグトラッシュに置く
  //
  // 🆕🔴**2026-09-13（§5.3 `O-349`③）＝2点直した。parser が繋がって初めて実害が出る形だった。**
  //   （それまで `WD23-012-A-E1`③ は `STUB{DEFERRED_OPP_LRIG_UNDER_TO_TRASH}`＝**宣言だけの no-op** で、
  //     このハンドラは **live 0件＝一度も走っていなかった**。⚠**live 0 のハンドラは検証されていない。**）
  //   ①🔴**「N枚まで」なのに選ばせていなかった**＝下から機械的に N 枚取っていた。
  //     原文（`WD23-012-A-E1`③）は「カードを**２枚まで対象とし**」＝**0〜N枚をプレイヤーが選ぶ**。
  //   ②🔴**下が N 枚未満だと丸ごと no-op だった**（`stack.length <= count` で早期 return）＝
  //     「２枚**まで**」なので**1枚しか無ければ1枚取れる**のが原文。過少実行だった。
  // ⚠**センターの下だけ**（原文が「センタールリグの下から」と明示）＝アシストは含めない。
  // ⚠**行き先は相手のルリグトラッシュ**＝自分側の対（`LRIG_UNDER_TRASH_ANY`・`execStubPart1.ts:936`）と
  //   持ち主が違う。ここを取り違えると自分のルリグトラッシュが増える。
  if (stub.id === 'OPP_LRIG_UNDER_TO_LRIG_TRASH') {
    const poolOLU = ctx.otherState.field.lrig.slice(0, -1);
    if (poolOLU.length === 0) return done(addLog(ctx, '対戦相手のセンタールリグの下にカードがない'));
    const maxOLU = typeof stub.value === 'number' ? stub.value : 1;
    const contOLU: StubAction = { type: 'STUB', id: 'INTERNAL_OPP_LRIG_UNDER_TRASHED' };
    return selectOrInteract(poolOLU, Math.min(maxOLU, poolOLU.length), true, 'opp_lrig_under',
      contOLU as EffectAction, undefined, ctx);
  }
  // INTERNAL_OPP_LRIG_UNDER_TRASHED: 上で選んだ相手ルリグ下のカードを、相手のルリグトラッシュへ移す。
  if (stub.id === 'INTERNAL_OPP_LRIG_UNDER_TRASHED') {
    const selectedOLU = ctx.lastProcessedCards ?? [];
    if (selectedOLU.length === 0) return done(addLog(ctx, '対戦相手のルリグの下からは選ばなかった'));
    const movedOLU = new Set(selectedOLU);
    return done(addLog({ ...ctx, otherState: {
      ...ctx.otherState,
      field: { ...ctx.otherState.field, lrig: ctx.otherState.field.lrig.filter(n => !movedOLU.has(n)) },
      lrig_trash: [...ctx.otherState.lrig_trash, ...selectedOLU],
    }, lastProcessedCards: selectedOLU },
      `対戦相手のセンタールリグの下から${selectedOLU.length}枚をルリグトラッシュへ`));
  }
  // HAND_EXCESS_TO_ENERGY: 手札がN枚（value、既定5）より多い場合、差分を手札からエナゾーンへ（WDK08-Y08）
  if (stub.id === 'HAND_EXCESS_TO_ENERGY') {
    const limitHETE = typeof stub.value === 'number' ? stub.value : 5;
    const excessHETE = ctx.ownerState.hand.length - limitHETE;
    if (excessHETE <= 0) return done(addLog(ctx, `手札${limitHETE}枚以下のため移動なし`));
    const chargeHETE = { type: 'ENERGY_CHARGE',
      target: { type: 'HAND_CARD', owner: 'self', count: excessHETE } } as unknown as EffectAction;
    return exec(chargeHETE, ctx);
  }
  // DRAW_UNTIL_HAND_SIZE: 手札がN枚（value、既定6）になるまで引く
  if (stub.id === 'DRAW_UNTIL_HAND_SIZE') {
    const targetNDUHS = typeof stub.value === 'number' ? stub.value : 6;
    const needDUHS = Math.max(0, targetNDUHS - ctx.ownerState.hand.length);
    if (needDUHS === 0) return done(addLog(ctx, `手札${targetNDUHS}枚以上のためドローなし`));
    const canDrawDUHS = Math.min(needDUHS, ctx.ownerState.deck.length);
    const newOwnerDUHS = { ...ctx.ownerState,
      hand: [...ctx.ownerState.hand, ...ctx.ownerState.deck.slice(0, canDrawDUHS)],
      deck: ctx.ownerState.deck.slice(canDrawDUHS) };
    return done(addLog({ ...ctx, ownerState: newOwnerDUHS }, `${canDrawDUHS}枚ドロー（手札${targetNDUHS}枚まで）`));
  }
  // 🏁**§5.3 `O-60` 第60バッチ（2026-09-03）＝`CONDITIONAL_MULTI_CHOOSE_BY_CENTER` ハンドラを撤去した。**
  //   「〈盤面条件〉の場合、代わりにKつまで選ぶ」は parser の `CHOOSE{conditionChoose}` が受け皿。
  //   🔴旧ハンドラは「あなたのセンタールリグが＜タウィル＞か＜ウムル＞の場合」を**ルリグのカード名**と
  //     突き合わせており（正しくは `CardClass`＝`LRIG_STORY`）、`'＜リル＞'.includes(CardName)` という
  //     逆包含のまぐれ当たりでしか成立しなかった＝通常のルリグ名では**昇格が永久に起きない**過小実行だった。
  // INTERNAL_DOWN_AND_FREEZE_OPP: 相手シグニ1体をダウン+全シグニを凍結
  if (stub.id === 'INTERNAL_DOWN_AND_FREEZE_OPP') {
    const downCandsDFO = ctx.otherState.field.signi.flatMap((s, zi) => s?.at(-1) ? [{ cn: s.at(-1)!, zi }] : []);
    if (downCandsDFO.length === 0) return done(addLog(ctx, '相手シグニなし'));
    // 1体ダウン（最初の1体、インタラクティブ選択は省略）
    const targetDFO = downCandsDFO[0];
    const newDownDFO = [...(ctx.otherState.field.signi_down ?? [false, false, false])];
    newDownDFO[targetDFO.zi] = true;
    // 全シグニ凍結
    const newFrozenDFO = [true, true, true];
    const newOtherDFO = { ...ctx.otherState, field: { ...ctx.otherState.field, signi_down: newDownDFO, signi_frozen: newFrozenDFO } };
    return done(addLog({ ...ctx, otherState: newOtherDFO },
      `${ctx.cardMap.get(targetDFO.cn)?.CardName ?? targetDFO.cn}をダウン + 全シグニ凍結`));
  }
  // INTERNAL_BANISH_OPP_POWER_GTE: 相手のパワーN以上のシグニ1体をバニッシュ
  if (stub.id === 'INTERNAL_BANISH_OPP_POWER_GTE') {
    const minPwr = typeof stub.value === 'number' ? stub.value : 0;
    const candsBOPG = fieldSigniStacks(ctx.otherState).flatMap((s, zi) => {
      const top = s?.at(-1);
      if (!top) return [];
      const ep = ctx.effectivePowers;
      // Power「∞」はInfinity扱い（「パワーN以上」の対象に含める）
      const rawBOPG = ctx.cardMap.get(top)?.Power;
      const pwr = (ep instanceof Map ? ep.get(top) : (ep as Record<string, number> | undefined)?.[top])
        ?? (rawBOPG === '∞' ? Infinity : parseInt(rawBOPG ?? '0'));
      return pwr >= minPwr ? [{ cn: top, zi }] : [];
    });
    if (candsBOPG.length === 0) return done(addLog(ctx, `パワー${minPwr}以上の相手シグニなし`));
    const banishAct: BanishAction = { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1, filter: { powerRange: { min: minPwr } } } };
    return exec(banishAct as EffectAction, ctx);
  }
  // INTERNAL_BANISH_ALL_POWER_GTE: パワーN以上のすべてのシグニ（両プレイヤー）をバニッシュ
  if (stub.id === 'INTERNAL_BANISH_ALL_POWER_GTE') {
    const minPwrBAPG = typeof stub.value === 'number' ? stub.value : 0;
    const banishSeqBAPG: SequenceAction = {
      type: 'SEQUENCE', steps: [
        { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 'ALL', filter: { powerRange: { min: minPwrBAPG } } } } as BanishAction,
        { type: 'BANISH', target: { type: 'SIGNI', owner: 'self', count: 'ALL', filter: { powerRange: { min: minPwrBAPG } } } } as BanishAction,
      ],
    };
    return exec(banishSeqBAPG as EffectAction, addLog(ctx, `パワー${minPwrBAPG}以上のすべてのシグニをバニッシュ`));
  }
  // INTERNAL_FREEZE_OPP_LRIG: 相手センタールリグを凍結（ダウン+凍結状態）
  if (stub.id === 'INTERNAL_FREEZE_OPP_LRIG') {
    const newOtherFOL: PlayerState = {
      ...ctx.otherState,
      field: { ...ctx.otherState.field, lrig_down: true, lrig_frozen: true },
    };
    return done(addLog({ ...ctx, otherState: newOtherFOL }, '対戦相手のセンタールリグを凍結'));
  }
  // INTERNAL_TRASH_SIGNI_TO_HAND: トラッシュからシグニ1枚を手札へ（CONDITIONAL_MULTI_CHOOSE系）
  if (stub.id === 'INTERNAL_TRASH_SIGNI_TO_HAND') {
    const signiTrashTSTH = ctx.ownerState.trash.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
    if (signiTrashTSTH.length === 0) return done(addLog(ctx, 'トラッシュにシグニなし'));
    const addHandTSTH: AddToHandAction = { type: 'ADD_TO_HAND', owner: 'self' };
    return needsInteraction(addLog(ctx, 'トラッシュからシグニを手札に加える'), {
      type: 'SEARCH', visibleCards: signiTrashTSTH, maxPick: 1, thenAction: addHandTSTH as EffectAction,
    });
  }
  // INTERNAL_DRAW_PER_CENTER_LEVEL: センタールリグのレベル1につき1ドロー
  if (stub.id === 'INTERNAL_DRAW_PER_CENTER_LEVEL') {
    const lrigCnDPCL = ctx.ownerState.field.lrig.at(-1);
    const lvDPCL = lrigCnDPCL ? (parseInt(ctx.cardMap.get(lrigCnDPCL)?.Level ?? '0') || 0) : 0;
    if (lvDPCL <= 0) return done(addLog(ctx, 'センタールリグなし'));
    const sDPCL = ctx.ownerState;
    const canDPCL = Math.min(lvDPCL, sDPCL.deck.length);
    const newSDPCL: PlayerState = { ...sDPCL, hand: [...sDPCL.hand, ...sDPCL.deck.slice(0, canDPCL)], deck: sDPCL.deck.slice(canDPCL) };
    return done(addLog({ ...ctx, ownerState: newSDPCL }, `ルリグレベル${lvDPCL}→${canDPCL}枚ドロー`));
  }
  // INTERNAL_CHARGE_PER_CENTER_LEVEL: センタールリグのレベル1につきエナチャージ1
  if (stub.id === 'INTERNAL_CHARGE_PER_CENTER_LEVEL') {
    const lrigCnCPCL = ctx.ownerState.field.lrig.at(-1);
    const lvCPCL = lrigCnCPCL ? (parseInt(ctx.cardMap.get(lrigCnCPCL)?.Level ?? '0') || 0) : 0;
    if (lvCPCL <= 0) return done(addLog(ctx, 'センタールリグなし'));
    const sCPCL = ctx.ownerState;
    const tookCPCL = sCPCL.deck.slice(0, Math.min(lvCPCL, sCPCL.deck.length));
    const newSCPCL: PlayerState = { ...sCPCL, deck: sCPCL.deck.slice(tookCPCL.length), energy: [...sCPCL.energy, ...tookCPCL] };
    return done(addLog({ ...ctx, ownerState: newSCPCL }, `ルリグレベル${lvCPCL}→エナチャージ${tookCPCL.length}`));
  }
  // INTERNAL_DECK_TRASH_BOTH: 両プレイヤーのデッキ上N枚をトラッシュ
  if (stub.id === 'INTERNAL_DECK_TRASH_BOTH') {
    const cntIDTB = typeof stub.value === 'number' ? stub.value : 7;
    const selfDeckIDTB = ctx.ownerState.deck;
    const oppDeckIDTB = ctx.otherState.deck;
    const selfTrashIDTB = selfDeckIDTB.slice(0, Math.min(cntIDTB, selfDeckIDTB.length));
    const oppTrashIDTB = oppDeckIDTB.slice(0, Math.min(cntIDTB, oppDeckIDTB.length));
    const newOwnerIDTB: PlayerState = { ...ctx.ownerState, deck: selfDeckIDTB.slice(selfTrashIDTB.length), trash: [...ctx.ownerState.trash, ...selfTrashIDTB] };
    const newOtherIDTB: PlayerState = { ...ctx.otherState, deck: oppDeckIDTB.slice(oppTrashIDTB.length), trash: [...ctx.otherState.trash, ...oppTrashIDTB] };
    return done(addLog({ ...ctx, ownerState: newOwnerIDTB, otherState: newOtherIDTB },
      `各プレイヤーデッキ上${cntIDTB}枚トラッシュ`));
  }
  // INTERNAL_POWER_MOD_OPP_ONE: 相手の1体にパワー修正
  if (stub.id === 'INTERNAL_POWER_MOD_OPP_ONE') {
    const deltaIPMOO = typeof stub.value === 'number' ? stub.value : -12000;
    const targetIPMOO = ctx.lastProcessedCards?.[0]
      ?? fieldSigniStacks(ctx.otherState).map(stack => stack?.at(-1)).find(c => !!c);
    if (!targetIPMOO) return done(addLog(ctx, '対象なし'));
    const modsIPMOO = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: targetIPMOO, delta: deltaIPMOO }];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, temp_power_mods: modsIPMOO } },
      `${ctx.cardMap.get(targetIPMOO)?.CardName ?? targetIPMOO}パワー${deltaIPMOO}`));
  }
  // INTERNAL_BANISH_OPP_POWER_LTE: パワーN以下の相手シグニをバニッシュ（対象選択）
  if (stub.id === 'INTERNAL_BANISH_OPP_POWER_LTE') {
    const maxPwrIBOPL = typeof stub.value === 'number' ? stub.value : 7000;
    const candsIBOPL = fieldSigniStacks(ctx.otherState)
      .map(stack => stack?.at(-1))
      .filter((cn): cn is string => {
        if (!cn) return false;
        // 実効パワー優先・Power「∞」はInfinity扱い（「パワーN以下」の対象にしない）
        const ep = ctx.effectivePowers;
        const raw = ctx.cardMap.get(cn)?.Power;
        const pw = (ep instanceof Map ? ep.get(cn) : (ep as Record<string, number> | undefined)?.[cn])
          ?? (raw === '∞' ? Infinity : parseInt(raw ?? '99999'));
        return pw <= maxPwrIBOPL;
      });
    if (candsIBOPL.length === 0) return done(addLog(ctx, `バニッシュ対象なし（パワー${maxPwrIBOPL}以下）`));
    const banishIBOPL: BanishAction = { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1 } };
    return selectOrInteract(candsIBOPL, 1, false, 'opp_field', banishIBOPL as EffectAction, undefined, ctx);
  }
  // SUMMON_FROM_ENERGY: エナゾーンからシグニを場に出す（シグニ限定）
  // REVEAL_TOP_LEVEL_ROUTE: デッキの一番上を公開しシグニのレベル別効果を実行（WX12-CB02）
  // Lv1:自パワー+5000 / Lv2:エナチャージ1 / Lv3:ランサー付与 / Lv4:1ドロー / Lv5:相手シグニバニッシュ
  if (stub.id === 'REVEAL_TOP_LEVEL_ROUTE') {
    const topRTLR = ctx.ownerState.deck[0];
    if (!topRTLR) return done(addLog(ctx, 'デッキが空（公開不可）'));
    const cardRTLR = ctx.cardMap.get(topRTLR);
    const isSigniRTLR = isSigniCard(cardRTLR);
    const lvRTLR = isSigniRTLR ? (parseInt(cardRTLR?.Level ?? '0') || 0) : 0;
    const curRTLR = addLog(ctx, `デッキトップ公開: ${cardRTLR?.CardName ?? topRTLR}（${isSigniRTLR ? `レベル${lvRTLR}` : 'シグニ以外'}）`);
    if (!isSigniRTLR) return done(curRTLR);
    if (lvRTLR === 1 && ctx.sourceCardNum) {
      const modsRTLR = [...(curRTLR.ownerState.temp_power_mods ?? []), { cardNum: ctx.sourceCardNum, delta: 5000 }];
      return done(addLog({ ...curRTLR, ownerState: { ...curRTLR.ownerState, temp_power_mods: modsRTLR } }, 'このシグニのパワー＋5000'));
    }
    if (lvRTLR === 2) return exec({ type: 'ENERGY_CHARGE_FROM_DECK', owner: 'self', count: 1 } as EffectAction, curRTLR);
    if (lvRTLR === 3 && ctx.sourceCardNum) {
      const grantsRTLR = { ...(curRTLR.ownerState.keyword_grants ?? {}) };
      grantsRTLR[ctx.sourceCardNum] = [...new Set([...(grantsRTLR[ctx.sourceCardNum] ?? []), 'ランサー'])];
      return done(addLog({ ...curRTLR, ownerState: { ...curRTLR.ownerState, keyword_grants: grantsRTLR } }, 'このシグニは【ランサー】を得る'));
    }
    if (lvRTLR === 4) return exec({ type: 'DRAW', owner: 'self', count: 1 } as EffectAction, curRTLR);
    if (lvRTLR === 5) {
      return exec({ type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1, filter: { cardType: 'シグニ' }, upToCount: false } } as BanishAction as EffectAction, curRTLR);
    }
    return done(curRTLR);
  }
  // RETURN_SUMMONED_RESONA_AT_TURN_END: 「ターン終了時、（その）レゾナを場からルリグデッキに戻す」の予約。
  // ⚠**直前の SUMMON が置いたレゾナ**を対象にする（`last_summoned_resonas`＝ゾーン選択の pause を
  //   跨ぐので ctx ではなく state に置いてある）。解決は `screens/battle/phase/turnEndLrigDeckReturn.ts`。
  if (stub.id === 'RETURN_SUMMONED_RESONA_AT_TURN_END') {
    const summoned = ctx.ownerState.last_summoned_resonas ?? [];
    if (summoned.length === 0) return done(addLog(ctx, '戻す対象のレゾナがない'));
    const newOwnerRSR: PlayerState = {
      ...ctx.ownerState,
      turn_end_return_to_lrig_deck: [...new Set([...(ctx.ownerState.turn_end_return_to_lrig_deck ?? []), ...summoned])],
      last_summoned_resonas: undefined,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerRSR },
      `ターン終了時に${summoned.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}をルリグデッキへ戻す（予約）`));
  }
  // ═══ SUMMON_RESONA_FROM_LRIG_DECK（§6.4 O-5）═══
  // 「あなたのルリグデッキから〈絞り込み〉のレゾナを〈枚数〉出現条件を無視して場に出す」。
  //
  // 🔴**旧実装はカード全文 regex でクラスだけを読み、candidates[0] を1枚だけ自動で出していた**（O-20 クラス）＝
  //   ①「２枚まで」「好きな枚数」が**1枚に潰れる**（WX16-Re18-E1／WX13-007-E3＝過少）
  //   ②レベル・色の絞り込みが落ちて**どのレゾナでも出せる**（WD12-007-E1／WX07-050-E1＝過剰）
  //   ③クラスの OR（「＜空獣＞か＜地獣＞」）は includes に当たらず**無条件**（WX19-028-E3）
  //   ④**どれを出すか選べない**（候補が複数でも先頭固定）。
  // 🔑いまは parser が渡す resonaSummon ペイロードだけを見る（原文は一切読まない）。
  // ⚠ペイロードが無い live（MANUAL 等）は**1枚・絞り込み無し**の従来動作へフォールバックする。
  //   golden にトリップワイヤを置いてあるので、新しく生えたら気付ける。
  if (stub.id === 'SUMMON_RESONA_FROM_LRIG_DECK') {
    const specSRLD = stub.resonaSummon;
    const candsSRLD = (ctx.ownerState.lrig_deck ?? []).filter(cn => {
      const c = cardOf(ctx.cardMap, cn);
      if (!c || !isResonaType(c?.Type)) return false;
      if (pairedFaceBlocksSummon(ctx.ownerState, cn)) return false;   // 両面レゾナのもう片方が出ている
      if (specSRLD?.filter && !matchesFilter(c, specSRLD.filter)) return false;
      // 🆕2026-12-05（レガシーのレゾナ確認）＝無視するのは**出現条件だけ**＝レベル・リミット・体数・配置禁止は効く（`R-48`）。
      //   🔴旧＝関所を通らず、センタールリグのレベルやリミットを超えるレゾナも出せた。
      return resonaEffectDeployBlock(ctx, cn) === null;
    });
    if (candsSRLD.length === 0) return done(ctx);   // 🔴共有ログに「無い」と書かない（ルリグデッキは非公開）
    const emptyZonesSRLD = openSigniZones(ctx.ownerState, ctx.cardMap).length;
    if (emptyZonesSRLD === 0) return done(addLog(ctx, '空きシグニゾーンなし（レゾナ配置不可）'));
    // 「好きな枚数」＝候補数まで。⚠**空きゾーン数でも頭打ちにする**（出せない枚数を選ばせない）。
    const wantSRLD = specSRLD?.count === 'ALL' ? candsSRLD.length : (specSRLD?.count ?? 1);
    const pickCountSRLD = Math.min(wantSRLD, candsSRLD.length, emptyZonesSRLD);
    if (pickCountSRLD <= 0) return done(addLog(ctx, 'レゾナを出せない'));
    const chainSRLD = (picked?: string[]): EffectAction => ({
      type: 'STUB', id: 'INTERNAL_PLACE_SUMMONED_RESONAS',
      ...(picked ? { value: JSON.stringify(picked) } : {}),
      ...(stub.suppressOnPlay ? { suppressOnPlay: true } : {}),
    } as StubAction) as EffectAction;
    // 候補がちょうど必要数で任意でもないなら選択を挟まない（選択肢が1通りのモーダルを出さない）。
    if (candsSRLD.length === pickCountSRLD && !specSRLD?.upTo) {
      return exec(chainSRLD(candsSRLD.slice(0, pickCountSRLD)), ctx);
    }
    const labelSRLD = specSRLD?.upTo
      ? 'ルリグデッキから出すレゾナを選ぶ（' + pickCountSRLD + '枚まで）'
      : 'ルリグデッキから出すレゾナを選ぶ（' + pickCountSRLD + '枚）';
    return needsInteraction(addLog(ctx, labelSRLD), {
      type: 'SELECT_TARGET', candidates: candsSRLD, count: pickCountSRLD,
      optional: !!specSRLD?.upTo, targetScope: 'self_lrig_deck',
      thenAction: chainSRLD(),
    });
  }
  // ═══ 🆕§5.3 `O-550`（2026-11-30）《Ｓｔｉｒｒｅｄ　Ｈｅｒｏｉｎｅｓ》の【起】（`PR-K065A-E2`）═══
  // 「このキーを場からルリグトラッシュに置き、トラッシュからレベルの合計が６以下になるように共通する色とクラスを持つ
  //   シグニ２枚をゲームから除外する：あなたのルリグトラッシュから《レゾネーター》をレゾナとして場に出す」。
  // 🔑コストは**払えるときだけ**払う＝キーが場に無い／組が作れない／《レゾネーター》が無い／空きゾーンが無いなら何もしない。
  // 🔑両面カードの裏はルリグデッキに入っている（`goesToLrigDeck`）＝出す元は**ルリグトラッシュ → ルリグデッキ**の順に探す。
  // ⚠`pairedFaceBlocksSummon` は通さない＝表（このキー）をルリグトラッシュへ置いてから裏を出す形なので必ず弾かれる。
  // 表示: RESONATOR_SUMMON: このキーをルリグトラッシュに置き、トラッシュからレベルの合計が６以下で共通する色とクラスを持つシグニ２枚を除外して、《レゾネーター》をレゾナとして場に出す
  if (stub.id === 'RESONATOR_SUMMON') {
    const keyRS = ctx.sourceCardNum ?? '';
    const fieldRS = ctx.ownerState.field;
    if (!keyRS || !(fieldRS.key_piece === keyRS || (fieldRS.key_piece_extra ?? []).includes(keyRS))) {
      return done(addLog(ctx, 'このキーが場に無い（《レゾネーター》を出せない）'));
    }
    const resNameRS = typeof stub.value === 'string' ? stub.value : 'レゾネーター';
    const isResRS = (n: string) => cardOf(ctx.cardMap, n)?.CardName === resNameRS;
    const resRS = (ctx.ownerState.lrig_trash ?? []).find(isResRS) ?? (ctx.ownerState.lrig_deck ?? []).find(isResRS);
    if (!resRS) return done(addLog(ctx, `ルリグトラッシュに《${resNameRS}》が無い`));
    if (openSigniZones(ctx.ownerState, ctx.cardMap).length === 0) return done(addLog(ctx, '空きシグニゾーンなし（《レゾネーター》を出せない）'));
    const firstsRS = resonatorPairCandidates(ctx.ownerState.trash, ctx.cardMap);
    if (firstsRS.length === 0) return done(addLog(ctx, 'トラッシュに条件を満たすシグニ２枚が無い（コストを払えない）'));
    // 🔴写しの宣言（E1/E2）は**ここで読んで持ち回す**＝対象を選んだ後の再開（`effectInteraction.ts`）の ExecCtx は
    //   `effectsMap` を持たない（実機で踏んだ＝最後の段で読むと両方 false になり何も写さなかった）。
    //   読めないときは印刷どおり（《レゾネーター》は E1/E2 を両方持つ）。
    const effsRS = ctx.effectsMap?.get(getCardNum(resRS)) ?? ctx.effectsMap?.get(resRS);
    const flagsRS = effsRS ? resonatorCopyFlags(effsRS) : { copyLevelPower: true, copyAbilities: true };
    return needsInteraction(addLog(ctx, '除外するシグニの1枚目を選ぶ（レベルの合計が６以下・共通する色とクラス）'), {
      type: 'SELECT_TARGET', candidates: firstsRS, count: 1, optional: false, targetScope: 'self_trash',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_RESONATOR_PICK2', value: JSON.stringify({ key: keyRS, res: resRS, ...flagsRS }) } as StubAction) as EffectAction,
    });
  }
  // 表示: INTERNAL_RESONATOR_PICK2: 除外するシグニの2枚目を選ぶ
  if (stub.id === 'INTERNAL_RESONATOR_PICK2') {
    const argRP = JSON.parse(String(stub.value ?? '{}')) as { key: string; res: string; copyLevelPower?: boolean; copyAbilities?: boolean };
    const firstRP = ctx.lastProcessedCards?.[0];
    if (!firstRP) return done(addLog(ctx, '除外するシグニが選ばれなかった'));
    const secondsRP = resonatorPairCandidates(ctx.ownerState.trash, ctx.cardMap, firstRP);
    if (secondsRP.length === 0) return done(addLog(ctx, '組になるシグニが無い（コストを払えない）'));
    return needsInteraction(addLog(ctx, '除外するシグニの2枚目を選ぶ'), {
      type: 'SELECT_TARGET', candidates: secondsRP, count: 1, optional: false, targetScope: 'self_trash',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_RESONATOR_FINISH', value: JSON.stringify({ ...argRP, first: firstRP }) } as StubAction) as EffectAction,
    });
  }
  // 表示: INTERNAL_RESONATOR_FINISH: コストを払い、《レゾネーター》をレゾナとして場に出す
  if (stub.id === 'INTERNAL_RESONATOR_FINISH') {
    const argRF = JSON.parse(String(stub.value ?? '{}')) as { key: string; res: string; first: string; copyLevelPower?: boolean; copyAbilities?: boolean };
    const secondRF = ctx.lastProcessedCards?.[0];
    const own = ctx.ownerState;
    const cardRF = (n: string) => ctx.cardMap.get(n) ?? cardOf(ctx.cardMap, n);
    const a = cardRF(argRF.first); const b = secondRF ? cardRF(secondRF) : undefined;
    if (!secondRF || !a || !b || !own.trash.includes(argRF.first) || !own.trash.includes(secondRF) || !isResonatorPair(a, b)) {
      return done(addLog(ctx, '除外するシグニ２枚が揃わない（コストを払えない）'));
    }
    const keyOnMain = own.field.key_piece === argRF.key;
    const keyExtra = (own.field.key_piece_extra ?? []).filter(k => k !== argRF.key);
    if (!keyOnMain && keyExtra.length === (own.field.key_piece_extra ?? []).length) return done(addLog(ctx, 'このキーが場に無い'));
    const fromTrash = (own.lrig_trash ?? []).includes(argRF.res);
    if (!fromTrash && !(own.lrig_deck ?? []).includes(argRF.res)) return done(addLog(ctx, '《レゾネーター》が無い'));
    const flagsRF = { copyLevelPower: argRF.copyLevelPower !== false, copyAbilities: argRF.copyAbilities !== false };
    const paidRF: PlayerState = {
      ...own,
      field: { ...own.field, ...(keyOnMain ? { key_piece: null } : { key_piece_extra: keyExtra.length > 0 ? keyExtra : undefined }) },
      trash: own.trash.filter(n => n !== argRF.first && n !== secondRF),
      excluded: [...(own.excluded ?? []), argRF.first, secondRF],
      lrig_trash: [...(own.lrig_trash ?? []).filter(n => n !== argRF.res), argRF.key],
      lrig_deck: (own.lrig_deck ?? []).filter(n => n !== argRF.res),
      resonator_sources: { ...(own.resonator_sources ?? {}), [argRF.res]: { sources: [argRF.first, secondRF], ...flagsRF } },
    };
    const ctxRF = addLog({ ...ctx, ownerState: paidRF },
      `${cardRF(argRF.key)?.CardName ?? 'キー'}をルリグトラッシュに置き、${a.CardName}と${b.CardName}をゲームから除外する`);
    const emptyRF = openSigniZones(paidRF, ctx.cardMap).map(i => ({ i, empty: true }));
    if (emptyRF.length === 0) return done(addLog(ctxRF, '空きシグニゾーンなし（《レゾネーター》を出せない）'));
    // 🆕2026-12-12＝場に出すときもリミット・体数・配置禁止を見る（旧＝見ずに出した）。⚠レベルは写したあとの値
    //   （基本レベル＝除外したシグニの最も大きい値）＝場に出た時点のレベルで数える。コストは払ったまま（出せないだけ）。
    const resCardRF = cardRF(argRF.res);
    const lvRF = Math.max(parseInt(a.Level ?? '', 10) || 0, parseInt(b.Level ?? '', 10) || 0);
    const cmRF = resCardRF && flagsRF.copyLevelPower
      ? new (ctx.cardMap.constructor as MapConstructor)<string, import('../types').CardData>(ctx.cardMap).set(argRF.res, { ...resCardRF, Level: String(lvRF) })
      : ctx.cardMap;
    const blockRF = resonaEffectDeployBlock({ ...ctxRF, cardMap: cmRF }, argRF.res);
    if (blockRF) return done(addLog(ctxRF, deployLimitLogMessage(blockRF, resCardRF?.CardName ?? 'レゾネーター')));
    if (emptyRF.length >= 2) {
      return needsInteraction(ctxRF, { type: 'SELECT_SIGNI_ZONE', cardNum: argRF.res, owner: 'self', fromNonHand: true });
    }
    const zoneRF = emptyRF[0].i;
    const placedRF: PlayerState = {
      ...payZonePlacement(paidRF, zoneRF, ctx.cardMap),
      field: { ...paidRF.field, signi: paidRF.field.signi.map((z, zi) => (zi === zoneRF ? [argRF.res] : z)) },
      signi_played_from_non_hand_this_turn: [...(paidRF.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== argRF.res), argRF.res],
    };
    return done(addLog({ ...ctxRF, ownerState: placedRF }, `${cardRF(argRF.res)?.CardName ?? 'レゾネーター'}をレゾナとして場に出す`));
  }
  // INTERNAL_PLACE_SUMMONED_RESONAS: 選ばれたレゾナを1枚ずつ空きゾーンへ置く（§6.4 O-5）。
  // ⚠**1枚ずつ再帰する**＝ゾーン選択は pause を挟むので、残りは value（JSON）に焼き込んで運ぶ
  //   （lastProcessedCards は resume を跨いで生存しない）。
  // ⚠SELECT_TARGET の thenAction 経由では applyDirectAction が**1枚ずつ**呼ぶので value が無い＝
  //   その回の lastProcessedCards（1枚）だけを処理する。
  if (stub.id === 'INTERNAL_PLACE_SUMMONED_RESONAS') {
    const queueIPSR: string[] = typeof stub.value === 'string' && stub.value.startsWith('[')
      ? (JSON.parse(stub.value) as string[])
      : [...(ctx.lastProcessedCards ?? [])];
    if (queueIPSR.length === 0) return done(ctx);
    const headIPSR = queueIPSR[0];
    const restIPSR = queueIPSR.slice(1);
    // 🆕2026-12-05＝1枚ずつ関所を通す（先に出した分でリミット・体数が埋まる）。出せない札はルリグデッキに残す。
    const blockIPSR = resonaEffectDeployBlock(ctx, headIPSR);
    if (blockIPSR) {
      const skipBlk = addLog(ctx, deployLimitLogMessage(blockIPSR, cardOf(ctx.cardMap, headIPSR)?.CardName ?? headIPSR));
      return restIPSR.length > 0
        ? exec(({ type: 'STUB', id: 'INTERNAL_PLACE_SUMMONED_RESONAS', value: JSON.stringify(restIPSR),
            ...(stub.suppressOnPlay ? { suppressOnPlay: true } : {}) } as StubAction) as EffectAction, skipBlk)
        : done(skipBlk);
    }
    // 🆕2026-11-30＝両面レゾナの表と裏を一緒に選んだ場合、先に置いた面のもう片方は出さない（1枚のカード）。
    if (pairedFaceBlocksSummon(ctx.ownerState, headIPSR)) {
      const skipIPSR = addLog(ctx, `${cardOf(ctx.cardMap, headIPSR)?.CardName ?? headIPSR}はもう片方の面が場に出ているので出せない`);
      return restIPSR.length > 0
        ? exec(({ type: 'STUB', id: 'INTERNAL_PLACE_SUMMONED_RESONAS', value: JSON.stringify(restIPSR),
            ...(stub.suppressOnPlay ? { suppressOnPlay: true } : {}) } as StubAction) as EffectAction, skipIPSR)
        : done(skipIPSR);
    }
    const emptyIdxIPSR = openSigniZones(ctx.ownerState, ctx.cardMap).map(i => ({ i, empty: true }));
    if (emptyIdxIPSR.length === 0) return done(addLog(ctx, '空きシグニゾーンなし（残りのレゾナは出せない）'));
    const afterRemoveIPSR: PlayerState = {
      ...ctx.ownerState,
      lrig_deck: (ctx.ownerState.lrig_deck ?? []).filter(n => n !== headIPSR),
      // 🆕2026-12-05＝**出現条件を払っていない**＝「このレゾナの出現条件で〜」（`WX07-009-E1`・`WD11-007-E1`）が
      //   同じターンに先に出したレゾナの支払いを読まないよう空にする（記録は支払いの funnel だけが書く）。
      last_appearance_cost_cards: undefined,
    };
    const ctxIPSR = { ...ctx, ownerState: afterRemoveIPSR };
    const contIPSR = restIPSR.length > 0
      ? (({ type: 'STUB', id: 'INTERNAL_PLACE_SUMMONED_RESONAS', value: JSON.stringify(restIPSR),
            ...(stub.suppressOnPlay ? { suppressOnPlay: true } : {}) } as StubAction) as EffectAction)
      : undefined;
    if (emptyIdxIPSR.length >= 2) {
      // ⚠一時レゾナ（WX07-050／WX16-Re18）の返却対象は**ゾーン選択の pause を跨ぐ**ので
      //   pending にフラグを載せ、resume 側で last_summoned_resonas に記録する。
      return needsInteraction(ctxIPSR, {
        type: 'SELECT_SIGNI_ZONE', cardNum: headIPSR, owner: 'self', fromNonHand: true,
        recordSummonedResona: true, ...(contIPSR ? { continuation: contIPSR } : {}),
      });
    }
    const zoneIPSR = emptyIdxIPSR[0].i;
    const newSigniIPSR = afterRemoveIPSR.field.signi.map((z, zi) => (zi === zoneIPSR ? [headIPSR] : z));
    const newOwnerIPSR: PlayerState = {
      ...payZonePlacement(afterRemoveIPSR, zoneIPSR, ctx.cardMap),
      field: { ...afterRemoveIPSR.field, signi: newSigniIPSR },
      signi_played_from_non_hand_this_turn: [
        ...(afterRemoveIPSR.signi_played_from_non_hand_this_turn ?? []).filter(n => n !== headIPSR), headIPSR,
      ],
      // 「ターン終了時、それらをルリグデッキに戻す」が次のステップで参照する（state に置くのは pause 跨ぎのため）。
      last_summoned_resonas: [...(afterRemoveIPSR.last_summoned_resonas ?? []), headIPSR],
    };
    const placedIPSR = addLog({ ...ctxIPSR, ownerState: newOwnerIPSR },
      (cardOf(ctx.cardMap, headIPSR)?.CardName ?? headIPSR) + 'を出現条件を無視して場に出す');
    return contIPSR ? exec(contIPSR, placedIPSR) : done(placedIPSR);
  }
  // 🆕**§5.3 `O-60` 第35バッチ（2026-09-03）＝レベル制限は payload（`summonFromEnergy.maxLevel`）で受け取る。**
  // 🔴旧実装は `card.EffectText` に `/レベル([０-９\d]+)以下の/` を当てていた＝**カード全文**なので
  //   別の能力のレベル表記を拾いうるし、`choiceTextParser`（実行時の①②選択肢）から来る経路では
  //   そもそも選択肢テキストと効果元の全文が一致しないので読みようがなかった。
  // ⚠**省略＝レベル制限なし**（原文に制限が書かれていない形が正常）＝ここは fail-closed にしない。
  //   parser 経路は typed `ADD_TO_FIELD{source:{ENERGY_CARD,…}}` へ寄せてある（live 3効果で稼働中）。
  if (stub.id === 'SUMMON_FROM_ENERGY') {
    const maxLvSFE = stub.summonFromEnergy?.maxLevel;
    const signiInEnaSFE = ctx.ownerState.energy.filter(cn => {
      const c = ctx.cardMap.get(cn);
      if (!c || !isSigniCard(c)) return false;
      return maxLvSFE === undefined || parseInt(c.Level ?? '0') <= maxLvSFE;
    });
    if (signiInEnaSFE.length === 0) return done(addLog(ctx, 'エナゾーンにシグニなし'));
    const addFieldAct: AddToFieldAction = { type: 'ADD_TO_FIELD', owner: 'self' };
    return selectOrInteract(signiInEnaSFE, 1, false, 'self_energy', addFieldAct as EffectAction, undefined, ctx);
  }
  // INTERNAL_DISCARD_ALL_DRAW_N: 手札をすべて捨てN枚引く
  if (stub.id === 'INTERNAL_DISCARD_ALL_DRAW_N') {
    const drawNIDADN = typeof stub.value === 'number' ? stub.value : 4;
    const newOwnerIDADN = { ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, ...ctx.ownerState.hand],
      hand: [],
    };
    const canDraw = Math.min(drawNIDADN, newOwnerIDADN.deck.length);
    const finalOwner = { ...newOwnerIDADN,
      hand: newOwnerIDADN.deck.slice(0, canDraw),
      deck: newOwnerIDADN.deck.slice(canDraw),
    };
    return done(addLog({ ...ctx, ownerState: finalOwner }, `手札すべて捨て→${drawNIDADN}枚ドロー`));
  }
  // INTERNAL_DECK_BOTTOM_SUMMON: デッキ下1枚トラッシュ→シグニなら場に出す
  if (stub.id === 'INTERNAL_DECK_BOTTOM_SUMMON') {
    const deck = ctx.ownerState.deck;
    if (deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const bottom = deck[deck.length - 1];
    const newDeck = deck.slice(0, -1);
    const card = ctx.cardMap.get(bottom);
    const newOwner = { ...ctx.ownerState, deck: newDeck, trash: [...ctx.ownerState.trash, bottom] };
    const ctxIDBSM = addLog({ ...ctx, ownerState: newOwner }, `デッキ下(${card?.CardName ?? bottom})をトラッシュへ`);
    if (isSigniCard(card)) {
      const addField: AddToFieldAction = { type: 'ADD_TO_FIELD', owner: 'self' };
      return exec(addField as EffectAction, { ...ctxIDBSM, lastProcessedCards: [bottom] });
    }
    return done(ctxIDBSM);
  }
  // INTERNAL_DECK_BOTTOM_LEVEL_DOWN: デッキ下1枚トラッシュ→シグニなら同レベル相手シグニをダウン
  if (stub.id === 'INTERNAL_DECK_BOTTOM_LEVEL_DOWN') {
    const deckIDBLD = ctx.ownerState.deck;
    if (deckIDBLD.length === 0) return done(addLog(ctx, 'デッキなし'));
    const bottomIDBLD = deckIDBLD[deckIDBLD.length - 1];
    const bottomCard = ctx.cardMap.get(bottomIDBLD);
    const newDeckIDBLD = deckIDBLD.slice(0, -1);
    const newOwnerIDBLD = { ...ctx.ownerState, deck: newDeckIDBLD, trash: [...ctx.ownerState.trash, bottomIDBLD] };
    let ctxIDBLD = addLog({ ...ctx, ownerState: newOwnerIDBLD }, `デッキ下(${bottomCard?.CardName ?? bottomIDBLD})をトラッシュへ`);
    if (isSigniCard(bottomCard)) {
      const lv = parseInt(bottomCard.Level ?? '0');
      const targets = [0,1,2].map(zi => ctxIDBLD.otherState.field.signi[zi]?.at(-1))
        .filter((cn): cn is string => {
          if (!cn) return false;
          return parseInt(ctx.cardMap.get(cn)?.Level ?? '-1') === lv;
        });
      const newDown = [...(ctxIDBLD.otherState.field.signi_down ?? [false,false,false])];
      for (let zi = 0; zi < 3; zi++) {
        if (targets.includes(ctxIDBLD.otherState.field.signi[zi]?.at(-1) ?? '')) newDown[zi] = true;
      }
      ctxIDBLD = addLog({ ...ctxIDBLD, otherState: { ...ctxIDBLD.otherState, field: { ...ctxIDBLD.otherState.field, signi_down: newDown } } },
        `同レベル(${lv})の相手シグニ${targets.length}体をダウン`);
    }
    return done(ctxIDBLD);
  }
  // INTERNAL_BLOCK_ATTACK_THIS_TURN: 対象がアタックできない
  // 発動者（ownerState）の keyword_grants に格納する。相手ターン開始の UPフェイズで
  // otherState.keyword_grants がリセットされても情報が失われないようにするため。
  if (stub.id === 'INTERNAL_BLOCK_ATTACK_THIS_TURN') {
    const targetIBAC = ctx.lastProcessedCards?.[0];
    if (!targetIBAC) return done(addLog(ctx, '対象なし'));
    return done(addLog({ ...ctx, ownerState: withNonAbilityKeywords(ctx.ownerState, targetIBAC, ['アタックできない']) },
      `${ctx.cardMap.get(targetIBAC)?.CardName ?? targetIBAC}はアタックできない`));
  }
  // MARK_MATERIAL_TARGET（改造素材機構 Step2/3b）: 直前に処理したシグニ（lastProcessedCards＝《改造素材》を
  // 使用した対象＜電機＞シグニ）を ownerState.material_used_targets に記録。BattleScreen が ON_MATERIAL_USED
  // （self/any_ally）を発火後にクリアする。対象が無ければ no-op。
  if (stub.id === 'MARK_MATERIAL_TARGET') {
    const marks = ctx.lastProcessedCards ?? [];
    if (marks.length === 0) return done(ctx);
    return done({ ...ctx, ownerState: { ...ctx.ownerState,
      material_used_targets: [...(ctx.ownerState.material_used_targets ?? []), ...marks] } });
  }
  // DOWN_UP_SIGNI_AND_CHOOSE: アップ状態の〈条件〉シグニをN体（まで）ダウンする（コスト軽減素材）
  // 🆕**§5.3 `O-60` 第26バッチ（2026-09-03）＝絞り込み・枚数・任意は payload で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に `/アップ状態の＜([^＞]+)＞のシグニ/` を当てていたが、
  //   原文が**色**指定（`SPDi43-23`＝「アップ状態の**白の**シグニ」）だと1本も当たらず
  //   **絞り込みが丸ごと消えて場のアップシグニ全部が候補**になっていた（過剰実行）。
  // 🔴さらに**枚数を一切読んでいなかった**＝`CHOOSE` の1択で必ず1体しかダウンできず、
  //   原文「２体まで」が表現できていなかった（過少実行）。
  // ⚠**`selectTarget` が無い宣言は何もしない**（fail-closed）。
  if (stub.id === 'DOWN_UP_SIGNI_AND_CHOOSE') {
    const tgtDUSC = stub.selectTarget;
    if (!tgtDUSC) return done(addLog(ctx, 'アップシグニのダウン：対象の指定が無いため何もしない'));
    // `filter.isUp` は `fieldCandidates` が `matchesStateFilter` で見る（アップ判定はここで写経しない）。
    const candsDUSC = fieldCandidates(ctx.ownerState, tgtDUSC.filter, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.ownerState, ctx));
    if (candsDUSC.length === 0) {
      return done(addLog(ctx, 'アップ状態の対象シグニなし'));
    }
    const maxDUSC = typeof tgtDUSC.count === 'number' ? tgtDUSC.count : candsDUSC.length;
    const optionalDUSC = stub.downUpSigniChoose?.optional === true || tgtDUSC.upToCount === true;
    const downDUSC: StubAction = { type: 'STUB', id: 'INTERNAL_DOWN_SELECTED_SIGNI' };
    return selectOrInteract(candsDUSC, Math.min(maxDUSC, candsDUSC.length), optionalDUSC, 'self_field',
      downDUSC as EffectAction, undefined, ctx);
  }
  // INTERNAL_DOWN_SELECTED_SIGNI: 選ばれたシグニをまとめてダウンする（ダウンした分を lastProcessedCards に残す）
  if (stub.id === 'INTERNAL_DOWN_SELECTED_SIGNI') {
    const picked = (ctx.lastProcessedCards ?? []);
    const downArr = [...(ctx.ownerState.field.signi_down ?? [false, false, false])];
    const downed: string[] = [];
    for (const cn of picked) {
      const zi = ctx.ownerState.field.signi.findIndex(st => st?.at(-1) === cn);
      if (zi < 0 || downArr[zi]) continue;
      downArr[zi] = true;
      downed.push(cn);
    }
    if (downed.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, 'ダウンしたシグニなし'));
    const newOwnerIDSS = { ...ctx.ownerState, field: { ...ctx.ownerState.field, signi_down: downArr } };
    return done(addLog({ ...ctx, ownerState: newOwnerIDSS, lastProcessedCards: downed },
      `${downed.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・')}をダウン`));
  }
  // 🏁**`INTERNAL_DOWN_SIGNI_BY_ZONE` は撤去した**（2026-09-03 §5.3 `O-60` 第26バッチ）＝
  //   1体ずつ `CHOOSE` させる旧実装の受け皿で、枚数指定（「２体まで」）を表せなかった。
  //   いまは `INTERNAL_DOWN_SELECTED_SIGNI` が選ばれた分をまとめてダウンする。

  // 🏁**§5.3 `O-60` 第61バッチ（2026-09-03）＝`CHOOSE_N_FROM_LIST` を撤去した。**
  //   カード全文から選択数を regex で読み、選択肢は `choiceTextParser` に全文ごと渡す受け皿だった。
  //   parser が `CHOOSE` を出す（見出しの綴りゆれ「以下**から**Nつから」も受けるようにした）。
  // CHOOSE_COLOR_FROM_LIST / CHOOSE_SAME_OPTION_TWICE / CHOOSE_SAME_OPTION_MULTIPLE
  // CHOOSE_COLOR_FROM_LIST: エナゾーンの色から選ぶ（最大N色）→ selectedColors に保存
  if (stub.id === 'CHOOSE_COLOR_FROM_LIST') {
    const clearedOverridesCCL = { ...(ctx.ownerState.story_overrides ?? {}) };
    delete clearedOverridesCCL['__selected_colors__'];
    const clearedCtxCCL = { ...ctx, ownerState: { ...ctx.ownerState, story_overrides: clearedOverridesCCL } };
    const colorNames = ['白', '赤', '青', '緑', '黒'];
    // エナゾーンにある色を収集
    const enaColorsCCL = new Set<string>();
    ctx.ownerState.energy.forEach(cn => {
      const c = ctx.cardMap.get(cn);
      (c?.Color ?? '').split(/[・,、]/).forEach(col => { if (colorNames.includes(col.trim())) enaColorsCCL.add(col.trim()); });
    });
    if (enaColorsCCL.size === 0) return done(addLog(clearedCtxCCL, '色選択：エナに色なし'));
    const optsCCL = [...enaColorsCCL].map(col => ({
      id: `color_${col}`,
      label: `《${col}》を選ぶ`,
      action: ({ type: 'STUB', id: 'INTERNAL_SELECT_COLOR', value: col } as StubAction) as EffectAction,
      available: true,
    }));
    // 🔴§5.3 `O-87`（2026-08-26）＝ここは**カード全文を `最大N色` で読んでいた**（`O-60` A群）。
    //   「エナゾーンにある色から最大N色まで選ぶ」は typed アクション `SELECT_COLOR{from:'energy',count}` へ移した
    //   （`WX10-025`）。**残るのは固定リスト表記（「白、赤、青、黒から１つを選ぶ」）だけ**なので上限は常に1。
    //   ⚠live 0件＝この枝はいま誰も通らない。通す文型が現れたら**まず payload を足す**（全文 regex に戻さない）。
    const maxCount = 1;
    return needsInteraction(addLog(clearedCtxCCL, `色を選択（最大${maxCount}色）`), {
      type: 'CHOOSE', options: optsCCL, count: Math.min(maxCount, optsCCL.length),
    });
  }
  if (stub.id === 'INTERNAL_SELECT_COLOR') {
    const colISC = typeof stub.value === 'string' ? stub.value : '';
    const selectedColors = [...(ctx.ownerState.story_overrides?.['__selected_colors__']?.split(',') ?? []), colISC].filter(Boolean);
    const newOv = { ...(ctx.ownerState.story_overrides ?? {}), '__selected_colors__': selectedColors.join(',') };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, story_overrides: newOv } }, `《${colISC}》を選択`));
  }
  // INTERNAL_DISCARD_CLASS_OR_PENALTY: 「＜クラス＞のシグニを1枚捨てないかぎり、カードをN枚捨てる」（WXK04-014①）。
  //   value="クラス:N"。＜クラス＞シグニを手札に持つ場合のみ「1枚捨ててペナルティ回避」を選べる。
  if (stub.id === 'INTERNAL_DISCARD_CLASS_OR_PENALTY') {
    const [clsDCP, penStrDCP] = (typeof stub.value === 'string' ? stub.value : '').split(':');
    const penaltyDCP = parseInt(penStrDCP || '2', 10);
    // 🆕2026-12-04＝`discardFilter`／`discardLabel` で「無色のカード」等も表せる（`WX22-021-BURST`）。
    const fDCP = stub.discardFilter ?? { cardType: 'シグニ', story: clsDCP };
    const labelDCP = stub.discardLabel ?? `＜${clsDCP}＞のシグニ`;
    const classCardsDCP = ctx.ownerState.hand.filter(cn => matchesFilter(cardOf(ctx.cardMap, cn), fDCP));
    const payActDCP: EffectAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: 1, filter: fDCP } } as TrashAction as EffectAction;
    const penaltyActDCP: EffectAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: penaltyDCP } } as TrashAction as EffectAction;
    const optsDCP = [
      { id: 'dcp_pay', label: `${labelDCP}を1枚捨てる（${penaltyDCP}枚捨てを回避）`, action: payActDCP, available: classCardsDCP.length > 0 },
      { id: 'dcp_pen', label: `カードを${penaltyDCP}枚捨てる`, action: penaltyActDCP, available: true },
    ];
    return needsInteraction(addLog(ctx, `${labelDCP}を1枚捨てないかぎりカードを${penaltyDCP}枚捨てる`), {
      type: 'CHOOSE', options: optsDCP, count: 1,
    });
  }
  // INTERNAL_KIYOHIME_CHOOSE: WDK08-L14 紅蓮の使い魔 清姫。
  //   【自】アタック時、以下の3つから1つを選ぶ。血晶武装状態の場合は代わりに3つまで選ぶ（同じ選択肢を2回以上選んでもよい）。
  //   ①対戦相手の全シグニ-1000（ターン終了時まで） ②相手シグニ1体（パワー4000以下）をバニッシュ ③2枚引き2枚捨て
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルがカード番号だけの「WDK08-L14 紅蓮の使い魔 清姫。」で、何をするかが書かれていなかった。
  // 表示: 以下の3つから1つを選ぶ（血晶武装状態なら代わりに3つまで選び、同じ選択肢を2回以上選んでもよい）。①ターン終了時まで対戦相手のすべてのシグニのパワーを－1000する ②対戦相手のシグニ1体を対象とし、それのパワーが4000以下の場合それをバニッシュする ③カードを2枚引き、手札を2枚捨てる
  if (stub.id === 'INTERNAL_KIYOHIME_CHOOSE') {
    const srcKIY = ctx.sourceCardNum;
    const isArmoredKIY = (() => {
      if (!srcKIY) return false;
      const ziKIY = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === srcKIY);
      return ziKIY >= 0 ? (ctx.ownerState.field.signi_armor?.[ziKIY] ?? false) : false;
    })();
    // 🆕2026-12-13（§5.8 キーフォーマットのレベル3）＝「３つまで選ぶ」は**選び終えてから記載の順（①→②→③）に**処理し、
    //   1つか2つでやめてもよい。🔴旧＝1つ選ぶたびにその場で処理（選んだ順）・3つ選ぶまでやめられなかった。
    //   選んだものは `kiyPicks`（'1,3,1' のような番号の列）に貯め、最後に番号順に並べて実行する。
    const picksKIY = (stub.kiyPicks ?? '').split(',').filter(Boolean).map(Number);
    const remainingKIY = typeof stub.value === 'number' ? stub.value : (isArmoredKIY ? 3 : 1);
    const actsKIY: Record<number, EffectAction> = {
      1: { type: 'POWER_MODIFY', target: { type: 'SIGNI', owner: 'opponent', count: 'ALL', filter: { cardType: 'シグニ' } }, delta: -1000, duration: 'UNTIL_END_OF_TURN' } as EffectAction,
      2: { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1, filter: { cardType: 'シグニ', powerRange: { max: 4000 } }, upToCount: false } } as EffectAction,
      3: { type: 'SEQUENCE', steps: [
        { type: 'DRAW', owner: 'self', count: 2 },
        { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: 2 } },
      ] } as EffectAction,
    };
    if (remainingKIY <= 0 || stub.kiyDone) {
      const orderedKIY = [...picksKIY].sort((a, b) => a - b).map(n => actsKIY[n]).filter(Boolean);
      if (orderedKIY.length === 0) return done(addLog(ctx, '清姫：選択なし'));
      return exec((orderedKIY.length === 1 ? orderedKIY[0] : { type: 'SEQUENCE', steps: orderedKIY }) as EffectAction,
        addLog(ctx, `清姫：${[...picksKIY].sort((a, b) => a - b).map(n => '①②③'[n - 1]).join('')}を処理`));
    }
    const nextKIY = (n: number): EffectAction => ({ type: 'STUB', id: 'INTERNAL_KIYOHIME_CHOOSE', value: remainingKIY - 1, kiyPicks: [...picksKIY, n].join(',') } as StubAction as EffectAction);
    const optsKIY = [
      { id: 'kiy1', label: '①対戦相手のすべてのシグニのパワーを-1000（ターン終了時まで）', action: nextKIY(1), available: true },
      { id: 'kiy2', label: '②対戦相手のシグニ1体（パワー4000以下）をバニッシュ', action: nextKIY(2), available: true },
      { id: 'kiy3', label: '③カードを2枚引き、手札を2枚捨てる', action: nextKIY(3), available: true },
      ...(picksKIY.length > 0 ? [{ id: 'kiy_end', label: '選ぶのをやめる', action: { type: 'STUB', id: 'INTERNAL_KIYOHIME_CHOOSE', value: 0, kiyPicks: picksKIY.join(',') } as StubAction as EffectAction, available: true }] : []),
    ];
    return needsInteraction(addLog(ctx, `清姫：選択（残り${remainingKIY}回、同一選択肢可）`), {
      type: 'CHOOSE', options: optsKIY, count: 1,
    });
  }
  // 🏁**`CHOOSE_SAME_OPTION_TWICE` / `CHOOSE_SAME_OPTION_MULTIPLE` は撤去した**（2026-09-05 §5.3 `O-60` 第74バッチ）＝
  //   **live 0 の死んだ catch-all**。ハンドラは効果元の**カード全文**から「①…手札に戻す」「②…アタックできない」
  //   「③…デッキから＜X＞のシグニN枚を探して」を regex で読み取って選択肢を組み立てていた（8本のリテラル）＝
  //   §5.3 `O-60` A群の典型。生成元の parser 規則（「同じ選択肢を2回選んでもよい」「N回以上選んでもよい」）も
  //   同時に撤去したので、この文型は【未実装】として逆翻訳に出る（＝名前のある穴）。
  //   ⚠**復活させない**＝選択肢の中身は原文ではなく `CHOOSE` の構造で表す（`O-20` で潰した型の生き残りだった）。
  // REVEAL: デッキ上を公開（名前ログ）
  if (stub.id === 'REVEAL') {
    const sREV = ctx.ownerState;
    if (sREV.deck.length === 0) return done(addLog(ctx, 'デッキなし（公開できず）'));
    const topREV = sREV.deck[0];
    const cardREV = ctx.cardMap.get(topREV);
    return done(addLog({ ...ctx, lastProcessedCards: [topREV] }, `公開：${cardREV?.CardName ?? topREV}`));
  }
  // HAND_REVEAL_CLASS_SIGNI: 手札のクラスシグニを選択して公開（SELECT_TARGET）
  // 🆕**絞り込みと枚数は payload（`handCardPick`）で受け取る**（§5.3 `O-60` 第51バッチ・2026-09-03）。
  // 🔴旧実装は `EffectText + BurstText`（**カード全文**）へ `/手札から(?:好きな枚数の?)?[＜《]([^＞》]+)[＞》]/`
  //   を当てていたので、同じカードの**別の能力**の＜クラス＞を掴みうるうえ、`好きな枚数` の判定も
  //   全文 `includes` だった（別の能力に「好きな枚数」があると**1枚のはずが全部公開できる**）。
  // ⚠**payload が無ければ何も公開しない**（fail-closed）。
  if (stub.id === 'HAND_REVEAL_CLASS_SIGNI') {
    const pickHRCS = resolveHandCardPick(stub.handCardPick, ctx);
    if (!pickHRCS) return done(addLog({ ...ctx, lastProcessedCards: [] }, '公開条件なし（未指定）'));
    const labelHRCS = handCardPickLabel(stub.handCardPick);
    if (pickHRCS.cands.length === 0) {
      // 🔴「無い」と書かない＝候補があるときと同じ文を出す（手札は非公開）。
      return done(addLog({ ...ctx, lastProcessedCards: [] },
        `手札から${labelHRCS}を${stub.handCardPick?.anyCount ? '好きな枚数' : `${pickHRCS.count}枚`}公開する`));
    }
    // 公開カードを hand_revealed_just に記録（ON_REVEALED_FROM_HANDトリガー検出用）
    const markRevealHRCS: StubAction = { type: 'STUB', id: 'INTERNAL_MARK_REVEALED_FROM_HAND' };
    return needsInteraction(
      addLog(ctx, `手札から${labelHRCS}を${stub.handCardPick?.anyCount ? '好きな枚数' : `${pickHRCS.count}枚`}公開する`),
      {
        type: 'SELECT_TARGET',
        candidates: pickHRCS.cands,
        count: pickHRCS.count,
        optional: pickHRCS.optional,
        targetScope: 'self_hand',
        thenAction: markRevealHRCS as EffectAction,
      }
    );
  }
  // INTERNAL_MARK_REVEALED_FROM_HAND: 手札公開の記録（applyDirectAction経由で選択カードごとに呼ばれる）
  // BattleScreenが hand_revealed_just を検出してON_REVEALED_FROM_HANDトリガーを発火しクリアする
  if (stub.id === 'INTERNAL_MARK_REVEALED_FROM_HAND' || stub.id === 'INTERNAL_MARK_REVEALED_NAMED') {
    let revealedMRFH: string[];
    if (stub.id === 'INTERNAL_MARK_REVEALED_NAMED') {
      // 🆕**§5.3 `O-60` 第72バッチ（2026-09-05）＝カード名は payload（`optionalHandRevealNamed.cardName`）で受け取る。**
      // 🔴旧実装は `EffectText + BurstText` に `/《([^《》]+)》を公開/` を当てて名前を導出していたが、
      //   原文は「《X》**１枚を**公開してもよい」＝間に枚数が入るので**1本も当たらず**、
      //   公開の記録が常に空＝`hand_revealed_just` が立たず `ON_REVEALED_FROM_HAND` が永久に不発だった。
      //   （⚠すぐ下の `OPTIONAL_HAND_REVEAL_NAMED` が第36バッチで踏んだ罠と**同じ形**＝生成側だけ直して
      //     内部 STUB 側が取り残されていた。**catch-all を割ったら、そこから積む内部 STUB も見る。**）
      // ⚠**payload が無ければ記録しない**（fail-closed＝誰かが名前を勝手に決めない）。
      const nameMRFH = stub.optionalHandRevealNamed?.cardName;
      const foundMRFH = nameMRFH ? ctx.ownerState.hand.find(cn => ctx.cardMap.get(cn)?.CardName === nameMRFH) : undefined;
      revealedMRFH = foundMRFH ? [foundMRFH] : [];
    } else {
      revealedMRFH = ctx.lastProcessedCards ?? [];
    }
    if (revealedMRFH.length === 0) return done(ctx);
    const newOwnerMRFH: PlayerState = {
      ...ctx.ownerState,
      hand_revealed_just: [...(ctx.ownerState.hand_revealed_just ?? []), ...revealedMRFH],
      hand_revealed_just_source_card_num: ctx.sourceCardNum ?? null,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerMRFH },
      `手札から${revealedMRFH.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('・')}を公開`));
  }
  // OPTIONAL_HAND_REVEAL_NAMED: 名称指定で手札カードを任意公開
  if (stub.id === 'OPTIONAL_HAND_REVEAL_NAMED') {
    // 🆕**§5.3 `O-60` 第36バッチ（2026-09-03）＝カード名は payload で受け取る。**
    // 🔴旧実装は `/「([^」]+)」/`（**かぎ括弧**）で名前を取ろうとしていたが原文の綴りは《》なので
    //   **1本も当たらず**、常に「手札に『』なし（公開なし）」で終わっていた（恒久 no-op）。
    // ⚠**payload が無ければ公開させない**（fail-closed）。
    const nameOHRN = stub.optionalHandRevealNamed?.cardName ?? '';
    const matchingOHRN = ctx.ownerState.hand.filter(cn => nameOHRN && ctx.cardMap.get(cn)?.CardName === nameOHRN);
    if (matchingOHRN.length === 0) return done(ctx);   // 🔴共有ログに「無い」と書かない（手札は非公開）
    const newOwnerOHRN: PlayerState = {
      ...ctx.ownerState,
      hand_revealed_just: [...(ctx.ownerState.hand_revealed_just ?? []), ...matchingOHRN],
      hand_revealed_just_source_card_num: ctx.sourceCardNum ?? null,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerOHRN, lastProcessedCards: matchingOHRN },
      `手札「${nameOHRN}」を公開（${matchingOHRN.length}枚）`));
  }
  // ACCE_SIGNI_GRANT_ABILITY: アクセ中のシグニにキーワード能力を付与
  if (stub.id === 'ACCE_SIGNI_GRANT_ABILITY') {
    const srcAcceAGSA = ctx.sourceCardNum;
    const zoneIdxAGSA = findAcceZone(ctx.ownerState.field, srcAcceAGSA);
    if (zoneIdxAGSA < 0) return done(addLog(ctx, 'アクセ中のシグニが見つからない'));
    const targetSigniAGSA = fieldSigniStacks(ctx.ownerState)[zoneIdxAGSA]?.at(-1);   // 🆕`O-540`＝チアゾーンは添字3
    if (!targetSigniAGSA) return done(addLog(ctx, 'アクセ先のシグニがいない'));
    const srcCardAGSA = ctx.cardMap.get(srcAcceAGSA ?? '');
    const txtAGSA = srcCardAGSA ? (srcCardAGSA.EffectText ?? '') : '';
    const mKwAGSA = txtAGSA.match(/【([^】]+)】/);
    const kwAGSA = mKwAGSA ? mKwAGSA[1] : 'ランサー';
    const kwGrantsAGSA = { ...(ctx.ownerState.keyword_grants ?? {}) };
    const existingAGSA = kwGrantsAGSA[targetSigniAGSA] ?? [];
    if (!existingAGSA.includes(kwAGSA)) kwGrantsAGSA[targetSigniAGSA] = [...existingAGSA, kwAGSA];
    const newSAGSA: PlayerState = { ...ctx.ownerState, keyword_grants: kwGrantsAGSA };
    return done(addLog({ ...ctx, ownerState: newSAGSA },
      `${ctx.cardMap.get(targetSigniAGSA)?.CardName ?? targetSigniAGSA}に【${kwAGSA}】付与`));
  }
  // MOVE_ACCE_TO_SIGNI: 「対象のあなたの【アクセ】１枚を対象のあなたの＜調理＞のシグニ１体に付けてもよい」（`WXK05-064-E2`）。
  // 表示: あなたの【アクセ】1枚をあなたの＜調理＞のシグニ1体に付け替えてもよい
  // 🆕2026-12-13（§5.8 キーフォーマットのレベル4）＝**付け替えるアクセを選ぶ → 付ける＜調理＞を選ぶ**の2段。
  //   🔴旧＝効果元（場に出たこのシグニ）を「アクセ」とみなして探し、場のシグニなので必ず「見つからない」で何もしなかった。
  //   アクセは CHOOSE（名前で選ぶ）・付け先は SELECT_TARGET。そのアクセが付いているシグニを選んだら何も起きない（原文の注記）。
  //   付け先の枚数上限（`MULTI_ACCE_LIMIT`）は `canAttachSelf` で見る。
  if (stub.id === 'MOVE_ACCE_TO_SIGNI') {
    const fMATS = ctx.ownerState.field;
    const picked = typeof stub.value === 'string' ? stub.value : null;
    if (!picked) {
      const accesMATS = [0, 1, 2].flatMap(zi => acceCardsAt(fMATS, zi));
      if (accesMATS.length === 0) return done(addLog(ctx, 'あなたの【アクセ】がない'));
      return needsInteraction(addLog(ctx, '付け替える【アクセ】を選ぶ（しなくてもよい）'), {
        type: 'CHOOSE', count: 1, options: [
          ...accesMATS.map((cn, i) => ({ id: `acce${i}`, label: `${ctx.cardMap.get(cn)?.CardName ?? cn}（${ctx.cardMap.get(fMATS.signi[findAcceZone(fMATS, cn)]?.at(-1) ?? '')?.CardName ?? ''}に付いている）`,
            action: { type: 'STUB', id: 'MOVE_ACCE_TO_SIGNI', value: cn } as StubAction as EffectAction, available: true })),
          { id: 'skip', label: '付け替えない', action: { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as StubAction as EffectAction, available: true },
        ],
      });
    }
    const srcZoneMATS = findAcceZone(fMATS, picked);
    if (srcZoneMATS < 0) return done(addLog(ctx, 'その【アクセ】はもう場にない'));
    const hostsMATS = [0, 1, 2].flatMap(zi => {
      const host = fMATS.signi[zi]?.at(-1);
      if (!host || !matchesFilter(cardOf(ctx.cardMap, host), { cardType: 'シグニ', story: '調理' })) return [];
      return zi === srcZoneMATS || canAttachSelf(host, zi) ? [host] : [];
    });
    if (hostsMATS.length === 0) return done(addLog(ctx, '付け替え先の＜調理＞のシグニがない'));
    const hostChosen = (ctx.lastProcessedCards ?? []).find(cn => hostsMATS.includes(cn));
    if (!stub.acceHostChosen) {
      return needsInteraction(addLog(ctx, `${ctx.cardMap.get(picked)?.CardName ?? picked}を付ける＜調理＞のシグニを選ぶ`), {
        type: 'SELECT_TARGET', candidates: hostsMATS, count: 1, optional: false, targetScope: 'self_field',
        thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction as EffectAction,
        continuation: { type: 'STUB', id: 'MOVE_ACCE_TO_SIGNI', value: picked, acceHostChosen: true } as StubAction as EffectAction,
      });
    }
    if (!hostChosen) return done(addLog(ctx, '付け替え先が選ばれていない'));
    const dstZoneMATS = fMATS.signi.findIndex(z => z?.at(-1) === hostChosen);
    if (dstZoneMATS === srcZoneMATS) return done(addLog(ctx, 'その【アクセ】が付いているシグニを選んだ（何も起きない）'));
    const acceMATS = cloneAcceSlots(fMATS);
    const restMATS = acceCardsAt(fMATS, srcZoneMATS).filter(cn => cn !== picked);
    acceMATS[srcZoneMATS] = restMATS.length > 0 ? restMATS : null;
    acceMATS[dstZoneMATS] = [...acceCardsAt(fMATS, dstZoneMATS), picked];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, field: { ...fMATS, signi_acce: acceMATS }, acce_just_done: hostChosen } },
      `${ctx.cardMap.get(picked)?.CardName ?? picked}を${ctx.cardMap.get(hostChosen)?.CardName ?? hostChosen}に付け替えた`));
  }
  // PEEP_HAND: 相手の手札を見る（名前は見た本人だけの行）
  if (stub.id === 'PEEP_HAND') {
    const oppHandPH = ctx.otherState.hand;
    return done(logLooked(ctx, `対戦相手の手札${oppHandPH.length}枚`, oppHandPH));
  }
  // REVEAL_OPP_HAND_CARD: 相手の手札のカードを1枚公開
  if (stub.id === 'REVEAL_OPP_HAND_CARD') {
    const oppHandROHC = ctx.otherState.hand;
    if (oppHandROHC.length === 0) return done(addLog(ctx, '相手の手札なし'));
    const randROHC = oppHandROHC[randomInt(oppHandROHC.length)];
    return done(addLog({ ...ctx, lastProcessedCards: [randROHC] },
      `相手の手札を公開：${ctx.cardMap.get(randROHC)?.CardName ?? randROHC}`));
  }
  // RESTORE_REVEALED_DECK_CARDS: この効果で公開したカードを参照し直す（間にドロー等を挟んでも後続の条件が公開カードを見られるようにする）
  if (stub.id === 'RESTORE_REVEALED_DECK_CARDS') {
    return done({ ...ctx, lastProcessedCards: [...(ctx.ownerState.last_revealed_deck_cards ?? [])] });
  }
  // OPP_REVEAL_HAND_AND_LRIG_DECK / OPP_REVEAL_LRIG_DECK / OPP_REVEAL_TOP_AND_HAND: 公開ログ
  if (stub.id === 'OPP_REVEAL_HAND_AND_LRIG_DECK' || stub.id === 'OPP_REVEAL_LRIG_DECK' || stub.id === 'OPP_REVEAL_TOP_AND_HAND') {
    const handNames = ctx.otherState.hand.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('、');
    const lrigNames = ctx.otherState.lrig_deck.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('、');
    // 「対戦相手は自分のルリグデッキからカードを１枚公開する」（`WXDi-P09-039-E3`）＝相手が1枚選んで公開する。
    // 🔴2026-12-21＝旧実装はルリグデッキを**全部**公開していた。
    if (stub.id === 'OPP_REVEAL_LRIG_DECK') {
      const nameORL = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;
      if (stub.value === 'selected') {
        const pickedORL = (ctx.lastProcessedCards ?? []).filter(n => ctx.otherState.lrig_deck.includes(n));
        return done(addLog({ ...ctx, lastProcessedCards: pickedORL }, `対戦相手はルリグデッキから公開：${pickedORL.map(nameORL).join('、') || 'なし'}`));
      }
      const candsORL = lrigDeckCardsOf(ctx.otherState, ctx.cardMap);
      if (candsORL.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, '対戦相手のルリグデッキにカードがない'));
      return selectOrInteract(candsORL, 1, false, 'opp_lrig_deck', { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction,
        { ...stub, value: 'selected' } as StubAction, addLog(ctx, '対戦相手はルリグデッキから公開するカードを1枚選ぶ'), true);
    }
    if (stub.id === 'OPP_REVEAL_TOP_AND_HAND') {
      const topName = ctx.cardMap.get(ctx.otherState.deck[0] ?? '')?.CardName ?? 'なし';
      return done(addLog(ctx, `相手のデッキ上（${topName}）+手札（${handNames || 'なし'}）を公開`));
    }
    const revealSpec = stub.oppLrigDeckReveal;
    if (revealSpec) {
      if (stub.value === 'selected') {
        const selected = (ctx.lastProcessedCards ?? []).filter(n => ctx.otherState.lrig_deck.includes(n));
        const names = selected.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('、');
        return done(addLog({ ...ctx, lastProcessedCards: selected },
          `相手のルリグデッキから${selected.length}枚を公開：${names || 'なし'}`));
      }
      const revealedHand = addLog(ctx, `相手の手札を公開：${handNames || 'なし'}`);
      const candidates = lrigDeckCardsOf(ctx.otherState, ctx.cardMap);   // クラフトは「カード」ではない
      const count = Math.min(revealSpec.count, candidates.length);
      if (count === 0) return done({ ...addLog(revealedHand, '相手のルリグデッキにカードなし'), lastProcessedCards: [] });
      if (revealSpec.upToCount && candidates.length <= revealSpec.count) {
        const names = candidates.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('、');
        return done(addLog({ ...revealedHand, lastProcessedCards: candidates },
          `相手のルリグデッキを${candidates.length}枚すべて公開：${names}`));
      }
      return selectOrInteract(candidates, count, false, 'opp_lrig_deck',
        { type: 'STUB', id: 'INTERNAL_NOOP' } as StubAction,
        { ...stub, value: 'selected' } as StubAction,
        addLog(revealedHand, `相手はルリグデッキから公開するカードを${count}枚選ぶ`),
        revealSpec.selectedBy === 'opponent');
    }
    return done(addLog(ctx, `相手の手札（${handNames || 'なし'}）+ルリグデッキ（${lrigNames || 'なし'}）を公開`));
  }
  // === バッチ14: シグニ移動・エナ操作・複数対象系 ===
  // OPP_SIGNI_TO_DECK_AND_SHUFFLE / OPP_SIGNI_TO_DECK_BY_GATE / OPP_SIGNI_TO_DECK_NTH は line 2567 の handler で処理済み（dead code 削除）
  // INTERNAL_BOUNCE_TO_DECK: 選択シグニをデッキにランダム挿入
  if (stub.id === 'INTERNAL_BOUNCE_TO_DECK') {
    const cnIBTD = ctx.lastProcessedCards?.[0];
    if (!cnIBTD) return done(addLog(ctx, '対象なし'));
    const inOwnIBTD = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cnIBTD);
    const ownerIBTD: Owner = inOwnIBTD ? 'self' : 'opponent';
    const sIBTD = ownerState(ownerIBTD, ctx);
    const removedIBTD = removeFromField(cnIBTD, sIBTD);
    const deckIBTD = [...removedIBTD.deck];
    const insertIBTD = randomInt(deckIBTD.length + 1);
    deckIBTD.splice(insertIBTD, 0, cnIBTD);
    const newSIBTD: PlayerState = { ...removedIBTD, deck: deckIBTD };
    return done(addLog(setOwnerState(ownerIBTD, newSIBTD, ctx),
      `${ctx.cardMap.get(cnIBTD)?.CardName ?? cnIBTD}をデッキに混ぜた（シャッフル）`));
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `OPP_SIGNI_LEAVE_TO_TRASH` は撤去した。`execStubPart2` の同名ハンドラ（期間つきの置換を立てる＝`WX24-P4-002-E1`③）が先に必ず `return` する。ここは相手のシグニを1体選んでトラッシュへ置く別の意味だった。【常】の `WXDi-P04-037-E1` は `effectEngine.ts` が読む。
  // INTERNAL_LEAVE_TO_TRASH: 選択シグニをトラッシュに置く
  if (stub.id === 'INTERNAL_LEAVE_TO_TRASH') {
    const cnILT = ctx.lastProcessedCards?.[0];
    if (!cnILT) return done(addLog(ctx, '対象なし'));
    const inOwnILT = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cnILT);
    const ownerILT: Owner = inOwnILT ? 'self' : 'opponent';
    const sILT = ownerState(ownerILT, ctx);
    const removedILT = removeFromField(cnILT, sILT);
    const newSILT: PlayerState = { ...removedILT, trash: [...removedILT.trash, cnILT] };
    return done(addLog(setOwnerState(ownerILT, newSILT, ctx),
      `${ctx.cardMap.get(cnILT)?.CardName ?? cnILT}をトラッシュへ退場`));
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `TRADE_SELF_AND_OPP_TO_ENERGY` は撤去した。`execStubPart2` の同名ハンドラが先に必ず `return` する。ここは相手のシグニをバニッシュしていた（原文はエナゾーン）。
  // === バッチ13: エナ操作・カウント・条件分岐系 ===
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `ENERGY_TO_HAND_ON_DECK` は撤去した。`execStubPart2` の同名ハンドラが先に必ず `return` する（live 0）。ここはエナの末尾を選ばずに手札へ加えていた。
  // DISCARD_OR_PENALTY: 特定カード1枚捨てるかペナルティ（N枚捨て）を選ぶ
  // 🆕**捨てる条件（`handCardPick`）とペナルティ枚数（`discardPenalty`）は payload**
  //   （§5.3 `O-60` 第51バッチ・2026-09-03）。
  // 🔴旧実装はここと後段 `INTERNAL_DISCARD_MATCHING_HAND_DOP` の**2地点**がそれぞれ違う regex で
  //   カード全文を読んでおり（前者は「〜を１枚捨てないかぎり」まで含む／後者は「手札から〜」だけ）、
  //   **綴りがズレると選択肢のラベルと実際に捨てられるカードが食い違う**形だった。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定はペナルティ **2枚**を焼き込んでおり、
  //   原文を1文字も読まずに手札を捨てさせる過剰実行だった。
  if (stub.id === 'DISCARD_OR_PENALTY') {
    const pickDOP = resolveHandCardPick(stub.handCardPick, ctx);
    const penaltyCount = stub.discardPenalty?.count;
    if (!pickDOP || penaltyCount === undefined) {
      return done(addLog(ctx, '捨てる条件／ペナルティ枚数なし（未指定）'));
    }
    const labelDOP = `${handCardPickLabel(stub.handCardPick)}を${pickDOP.count}枚捨てる`;
    const penaltyActionDOP: StubAction = { type: 'STUB', id: 'INTERNAL_DISCARD_PENALTY', value: penaltyCount };
    if (pickDOP.cands.length < pickDOP.count) {
      return exec(penaltyActionDOP as EffectAction, addLog(ctx, `指定カードなし→手札を${penaltyCount}枚捨てる`));
    }
    return needsInteraction(addLog(ctx, `${labelDOP}か手札を${penaltyCount}枚捨てるか選択`), {
      type: 'CHOOSE', count: 1, options: [
        // 🔑後段へ**同じ payload を持たせて渡す**＝2地点が別々に原文を読み直す形をここで断ち切る。
        { id: 'specific', label: labelDOP,
          action: { type: 'STUB', id: 'INTERNAL_DISCARD_MATCHING_HAND_DOP', handCardPick: stub.handCardPick } as EffectAction,
          available: true },
        { id: 'penalty',  label: `手札を${penaltyCount}枚捨てる`, action: penaltyActionDOP as EffectAction, available: ctx.ownerState.hand.length >= penaltyCount },
      ],
    });
  }
  if (stub.id === 'INTERNAL_DISCARD_MATCHING_HAND_DOP') {
    const pickIDMD = resolveHandCardPick(stub.handCardPick, ctx);
    if (!pickIDMD) return done(addLog(ctx, '捨てる条件なし（未指定）'));
    if (pickIDMD.cands.length === 0) return done(ctx);
    const trashOneIDMD: TrashAction = { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: 1 } };
    return selectOrInteract(pickIDMD.cands, pickIDMD.count, false, 'self_hand', trashOneIDMD as EffectAction, undefined, ctx);
  }
  if (stub.id === 'INTERNAL_DISCARD_PENALTY') {
    const cntIDP = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? '2'));
    // 🔴2026-12-24＝どの手札を捨てるかは本人が選ぶ（旧＝手札の左から自動で捨てていた・3枚）。
    return exec({ type: 'TRASH', target: { type: 'HAND_CARD', owner: 'self', count: Math.min(cntIDP, ctx.ownerState.hand.length) } } as EffectAction, ctx);
  }
  // REVEAL_TOP_PLACE_AS_ATTACKER_IF_SIGNI: このシグニを手札に戻した場合のみ、デッキの一番上を公開し、シグニならアタッカーの元ゾーンにダウン状態で出してアタックを継続する（G186）
  if (stub.id === 'REVEAL_TOP_PLACE_AS_ATTACKER_IF_SIGNI') {
    const sRTP = ctx.ownerState;
    // 「このシグニを場から手札に戻してもよい。そうした場合、…」: 直前の BOUNCE が実行された場合のみ後続が起きる。
    // バウンスを選ばなければアタッカーは自分のシグニゾーンに残ったまま → 不発。
    // アタッカーの元ゾーン(zoneIndex)で判定する（field.signi はカード番号管理のため、同名の別コピーを
    // 全ゾーン走査で誤検知しないようゾーン特定で見る）。pending が無い異常系のみ全ゾーン走査にフォールバック。
    const srcRTP = ctx.sourceCardNum;
    const atkZoneRTP = sRTP.pending_signi_battle?.zoneIndex;
    const stillOnField = atkZoneRTP != null
      ? sRTP.field.signi[atkZoneRTP]?.at(-1) === srcRTP
      : (srcRTP != null && fieldSigniStacks(sRTP).some(z => z?.at(-1) === srcRTP));
    if (stillOnField) {
      return done(addLog(ctx, 'このシグニを手札に戻さなかったため不発'));
    }
    if (sRTP.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    // 🆕2026-12-23（`WX06-033`）＝1枚多く公開できる。シグニが1枚だけならそれを、2枚ともシグニならどちらを「アタックしているシグニ」にするか選ぶ。
    if (sRTP.reveal_count_plus_one_this_turn && stub.value === undefined) return askRevealPlusOneStub(stub, ctx);
    const seenRTP = sRTP.deck.slice(0, 2);
    const signiSeenRTP = seenRTP.filter(n => isSigniCard(cardOf(ctx.cardMap, n)));
    if (stub.value === 'plus' && signiSeenRTP.length === 2) {
      return needsInteraction(addLog(ctx, `デッキの上から2枚を公開：${seenRTP.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('・')}`), {
        type: 'CHOOSE', count: 1, options: signiSeenRTP.map((n, i) => ({
          id: `atk_${i}`, label: `${cardOf(ctx.cardMap, n)?.CardName ?? n}を場に出す`, available: true, action: { ...stub, value: `pick:${n}` } as EffectAction,
        })),
      });
    }
    const topRTP = typeof stub.value === 'string' && stub.value.startsWith('pick:') ? stub.value.slice(5)
      : stub.value === 'plus' ? signiSeenRTP[0] ?? sRTP.deck[0] : sRTP.deck[0];
    const cardRTP = ctx.cardMap.get(topRTP);
    const nameRTP = cardRTP?.CardName ?? topRTP;
    // それがシグニの場合のみ場に出す（シグニでなければデッキトップに残し公開のみ）
    if (!(cardRTP?.Type ?? '').includes('シグニ')) {
      return done(addLog(ctx, `デッキトップ公開：${nameRTP}（シグニでないため場に出さない）`));
    }
    // 「アタックしているシグニとして」: バトル解決(Phase2)は pending_signi_battle.zoneIndex のシグニを
    // アタッカーとして処理するため、手札に戻ったアタッカーの元ゾーン（=今は空）へ出せばアタックがそのまま継続する。
    const signiRTP = [...sRTP.field.signi] as (string[] | null)[];
    const placeIdxRTP = (atkZoneRTP != null && openSigniZones(sRTP, ctx.cardMap).includes(atkZoneRTP))
      ? atkZoneRTP
      : openSigniZones(sRTP, ctx.cardMap)[0] ?? -1; // 防御的フォールバック（通常は元ゾーンが空）
    if (placeIdxRTP < 0) {
      return done(addLog(ctx, `デッキトップ公開：${nameRTP}（空きシグニゾーンなしで場に出せない）`));
    }
    // 🔴2026-12-26＝効果で出す配置の関所（レベル・リミット・「手札以外から場に出せない」）を通す（旧＝素通り）。
    const blockedRTP = resonaEffectDeployBlock(ctx, topRTP);
    if (blockedRTP) return done(addLog(ctx, deployLimitLogMessage(blockedRTP, nameRTP)));
    signiRTP[placeIdxRTP] = [topRTP];
    const newDownRTP = [...(sRTP.field.signi_down ?? [false, false, false])] as boolean[];
    newDownRTP[placeIdxRTP] = true;
    const newSRTP: PlayerState = { ...sRTP, deck: sRTP.deck.filter(n => n !== topRTP), field: { ...sRTP.field, signi: signiRTP, signi_down: newDownRTP } };
    return done(addLog({ ...ctx, ownerState: newSRTP }, `デッキトップ公開：${nameRTP}をアタックしているシグニとしてダウン状態で場に出す（アタック継続）`));
  }
  // === バッチ12: アクセ・シグニ配置・能力付与・無効系 ===
  // ACCE_FROM_HAND: このカード自身を自分のシグニに【アクセ】として付ける（手札発が大半だが、
  //   🆕§5.0 実装キュー 第221バッチ＝`WX16-074-E1`「このカードを**エナゾーンから**…【アクセ】にする」も
  //   同じ parser catch-all（`parseSentencePart2.ts` の「【アクセ】にする」）に落ちる＝この STUB がエナ発も担う。
  //   🔴旧実装は `hand.includes` だけを見ており、エナゾーン発は「アクセカードが手札にない」で常に無言 no-op だった。
  //   ⚠**下の `ATTACH_ACCE`（`applyDirectAction`）は元から `energy`/`hand` の両方を見て除去する**（`effectExecutor.ts`
  //   の `ATTACH_ACCE` ケース）＝**壊れていたのはこのゲート1行だけ**（新機構は不要）。
  if (stub.id === 'ACCE_FROM_HAND' || stub.id === 'MULTI_ACCE_FROM_HAND') {
    const srcAFH = ctx.sourceCardNum;
    const srcInZoneAFH = !!srcAFH && (ctx.ownerState.hand.includes(srcAFH) || ctx.ownerState.energy.includes(srcAFH));
    if (!srcInZoneAFH) return done(addLog(ctx, 'アクセカードが手札/エナにない'));
    const candidatesAFH = (ctx.ownerState.field.signi ?? []).flatMap((stack, i) => {
      if (!stack || stack.length === 0) return [];
      const host = stack[stack.length - 1];
      return canAttachSelf(host, i) ? [host] : [];
    });
    if (candidatesAFH.length === 0) return done(addLog(ctx, 'アクセ対象のシグニなし'));
    const attachAFH: AttachAcceAction = { type: 'ATTACH_ACCE', targetSigniOwner: 'self', sourceOwner: 'self' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: candidatesAFH, count: 1, optional: false,
      targetScope: 'self_field', thenAction: attachAFH as EffectAction,
    });
  }
  // NAMED_SIGNI_ACCE_FROM_TRASH: 「【出】：あなたのトラッシュから《X》１枚を対象とし、それをこのシグニの【アクセ】にする」（`WDK17-011-E1`）。
  // 表示: あなたのトラッシュから指定の名前のカード1枚をこのシグニの【アクセ】にする
  // 🆕2026-12-13（§5.8 キーフォーマットのレベル4）＝名前は payload（`stub.value`）。🔴旧＝下の `ACCE_FROM_TRASH` に落ち、
  //   **効果元（場に出たこのシグニ）**をトラッシュに探して必ず「トラッシュにない」で何もしなかった。
  if (stub.id === 'NAMED_SIGNI_ACCE_FROM_TRASH' && typeof stub.value === 'string') {
    const nameNSAFT = stub.value;
    const candsNSAFT = ctx.ownerState.trash.filter(cn => ctx.cardMap.get(cn)?.CardName === nameNSAFT);
    if (candsNSAFT.length === 0) return done(addLog(ctx, `トラッシュに《${nameNSAFT}》がない`));
    return selectOrInteract(candsNSAFT, 1, false, 'self_trash',
      { type: 'STUB', id: 'INTERNAL_ACCE_PICKED_TO_SELF', value: 'trash' } as StubAction as EffectAction, undefined, ctx);
  }
  // ACCE_FROM_TRASH: トラッシュのアクセカードを自分のシグニに付ける
  if (stub.id === 'ACCE_FROM_TRASH' || stub.id === 'NAMED_SIGNI_ACCE_FROM_TRASH') {
    const candidatesAFTR = (ctx.ownerState.field.signi ?? []).flatMap((stack, i) => {
      if (!stack || stack.length === 0) return [];
      const host = stack[stack.length - 1];
      return canAttachSelf(host, i) ? [host] : [];
    });
    if (candidatesAFTR.length === 0) return done(addLog(ctx, 'アクセ対象のシグニなし'));
    // トラッシュのアクセカードをいったん手札に移し、ATTACH_ACCEで処理
    const srcAFTR = ctx.sourceCardNum;
    const trashAcceAFTR = srcAFTR && ctx.ownerState.trash.includes(srcAFTR) ? srcAFTR : null;
    if (!trashAcceAFTR) return done(addLog(ctx, 'アクセカードがトラッシュにない'));
    const newSAFTR: PlayerState = {
      ...ctx.ownerState,
      trash: ctx.ownerState.trash.filter(c => c !== trashAcceAFTR),
      hand: [...ctx.ownerState.hand, trashAcceAFTR],
    };
    const attachAFTR: AttachAcceAction = { type: 'ATTACH_ACCE', targetSigniOwner: 'self', sourceOwner: 'self' };
    return needsInteraction({ ...ctx, ownerState: newSAFTR }, {
      type: 'SELECT_TARGET', candidates: candidatesAFTR, count: 1, optional: false,
      targetScope: 'self_field', thenAction: attachAFTR as EffectAction,
    });
  }
  // DEFERRED_SWAP_OPP_LIFE_TOP_AND_DECK_TOP / DEFERRED_SWAP_DECK_TOP_WITH_SELF_IN_ENERGY:
  //   **2つのゾーンの一番上を入れ替える**（**機構が無い**・§5.3 `O-229`）。
  // 🆕**§5.3 `O-60` 第56バッチ（2026-09-03）＝旧 `SWAP_OPTIONAL` から分離した。**
  // 🔴旧 id は下の「シグニの配置替え」ハンドラに落ちており、原文が**ゾーンの一番上どうしの入れ替え**
  //   （`WX13-073`＝対戦相手のライフクロス上とデッキ上／`WXDi-P10-047`＝デッキ上とエナのこのシグニ）
  //   なのに **自分の場のシグニをゾーン移動する UI** が開いていた＝原文と無関係な盤面操作（過剰実行）。
  // 🏁**§5.3 `O-229`（2026-09-04）＝実装した。**
  //   ①`DEFERRED_SWAP_OPP_LIFE_TOP_AND_DECK_TOP` は**受け皿が既に在った**（`SWAP_DECK_TOP_AND_LIFE`）ので
  //     parser 側を張り替えて id ごと撤去した。
  //   ②こちらは入れ替える相手が**エナゾーンにある効果元自身**なので専用ハンドラを1本置く。
  // 🔴**「エナゾーンにあるこのシグニ」＝バニッシュ後の自分自身**（`WXDi-P10-047-E1` は【自】バニッシュ時）＝
  //   場ではなくエナから探す。居なければ何もしない（fail-closed）。
  if (stub.id === 'SWAP_DECK_TOP_WITH_SELF_IN_ENERGY') {
    const stSW = ctx.ownerState;
    const selfSW = ctx.sourceCardNum;
    const enaIdxSW = selfSW ? stSW.energy.indexOf(selfSW) : -1;
    if (enaIdxSW < 0) return done(addLog(ctx, 'エナゾーンにこのシグニがないため入れ替えない'));
    if (stSW.deck.length === 0) return done(addLog(ctx, 'デッキが空のため入れ替えない'));
    if (stub.swapOptional) {
      return needsInteraction(ctx, {
        type: 'CHOOSE', count: 1, options: [
          { id: 'swap', label: 'デッキの一番上とエナゾーンにあるこのシグニを入れ替える',
            action: { ...stub, swapOptional: false } as EffectAction, available: true },
          { id: 'skip', label: '入れ替えない',
            action: { type: 'STUB', id: 'INTERNAL_SKIP_OPTIONAL_ACTION' } as StubAction as EffectAction, available: true },
        ],
      });
    }
    const deckTopSW = stSW.deck[0];
    const newEnergySW = [...stSW.energy];
    newEnergySW[enaIdxSW] = deckTopSW;
    return done(addLog({ ...ctx, ownerState: {
      ...stSW, deck: [selfSW!, ...stSW.deck.slice(1)], energy: newEnergySW,
    } }, `デッキの一番上（${cardOf(ctx.cardMap, deckTopSW)?.CardName ?? deckTopSW}）とエナゾーンのこのシグニを入れ替えた`));
  }
  // SIGNI_REPOSITION: シグニを別のゾーンに移動（自or相手、1体 or 全体）
  // MOVE_TARGET_SIGNI_TO_OTHER_ZONE: 対象の自シグニを他のシグニゾーンへ移動（同処理）
  // 🆕**持ち主は既存の汎用 payload `owner`／全体形は `repositionAll`**（§5.3 `O-60` 第56バッチ・2026-09-03）。
  // 🔴旧実装は `sourceAbilityText(ctx)` の `includes('対戦相手のシグニ')` で持ち主を決めていた
  //   ＝**持ち主は前の文にある**（「対戦相手のシグニ1体を対象とし、**それを**〜配置してもよい」）ので、
  //   engine がブロック全文を読み直すしかなかった。⇒ `effectParser` の効果単位の後処理で刻む。
  // 🔴あわせて `SWAP_OPTIONAL` をこの門から外した＝**「入れ替える」2効果が配置替えに化けていた**
  //   （`WX13-073` は相手のライフ上とデッキ上、`WXDi-P10-047` はデッキ上とエナのこのシグニ）。
  //   いまは `DEFERRED_SWAP_*` で機構が無いことを宣言する（`O-229`）。
  // ⚠**payload が無ければ何もしない**（fail-closed）＝旧既定（自分の場のシグニ）へ倒すと
  //   原文が相手を指しているときに**自分の盤面を動かす**別物になる。
  if (stub.id === 'SIGNI_REPOSITION' || stub.id === 'MOVE_TARGET_SIGNI_TO_OTHER_ZONE') {
    if (stub.owner !== 'self' && stub.owner !== 'opponent' && stub.owner !== 'any') {
      return done(addLog(ctx, '対象の持ち主が未指定'));
    }
    // 🆕**`owner:'any'`＝原文が持ち主を書いていない**（2026-09-14・§5.3 `O-372` 第4バッチ・
    //   `WDK09-015-E1`「**対象の**シグニ１体を他のシグニゾーンに配置してもよい」）。
    //   🔴既定（自分 or 相手）へ倒すと**原文が許す片側を落とす**ので、候補は両者の場から出す。
    //   ⚠選んだ札がどちら側かは移動時に引き直す（下の `INTERNAL_REPOSITION_TO_ZONE` の `isOpp` 引数）。
    const isAnySR = stub.owner === 'any';
    const isOppSR = stub.owner === 'opponent';
    const isAllSR = stub.repositionAll === true && !isOppSR && !isAnySR;
    const targetStateSR = isOppSR ? ctx.otherState : ctx.ownerState;
    const targetScopeSR: TargetScope = isAnySR ? 'both_field' : isOppSR ? 'opp_field' : 'self_field';
    // 全シグニ配置替え: フィールドのシグニ全体をゾーン選択で入れ替える
    if (isAllSR) {
      // 🆕2026-12-25＝「あなたのすべてのシグニを、好きなように配置し直してもよい」＝並べ替えの画面1回で全部を決める。
      //   旧＝1体を1回動かしたら終わりで、「選ばない」と答えると同じ質問が永久に繰り返された（`census:routes` で発見）。
      const topsSRAll = ctx.ownerState.field.signi.flatMap(z => z && z.length > 0 ? [z[z.length - 1]] : []);
      if (topsSRAll.length === 0) return done(addLog(ctx, 'シグニなし（配置し直し）'));
      return needsInteraction(addLog(ctx, 'シグニの配置し直し'), { type: 'REARRANGE_SIGNI', owner: 'self', signiNums: topsSRAll, optional: true });
    }
    // 対象シグニ選択
    // 🆕`any` は**両者の場**から候補を出し、選ばれた札がどちら側かを後で引き直す。
    const topsOf = (st: PlayerState): string[] =>
      st.field.signi.flatMap(s => s && s.length > 0 ? [s[s.length - 1]] : []);
    const ownerOfSR = (cn: string): PlayerState =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn) ? ctx.otherState : ctx.ownerState;
    const selectedSR = (ctx.lastProcessedCards ?? []).find(cn =>
      (isAnySR ? [...topsOf(ctx.ownerState), ...topsOf(ctx.otherState)] : topsOf(targetStateSR)).includes(cn),
    );
    // 「選ばない」と答えて戻ってきた＝配置しない（聞き直さない）
    if (!selectedSR && stub.askedOnce) return done(addLog({ ...ctx, lastProcessedCards: [] }, '配置しなかった'));
    if (!selectedSR) {
      const candsSR = isAnySR
        ? [...topsOf(ctx.ownerState), ...topsOf(ctx.otherState)]
        : isOppSR ? dropShadowedTargets(topsOf(targetStateSR), 'opp_field', ctx) : topsOf(targetStateSR);
      if (candsSR.length === 0) return done(addLog(ctx, 'シグニなし'));
      const noopSR: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
      // Preserve owner/optionality across the target-selection pause.
      const contSR: StubAction = { ...stub, askedOnce: true };
      return needsInteraction(addLog(ctx, '配置替えするシグニを選択'), {
        // ⚠**第56バッチ前と同じ**＝旧 `optional: stub.id === 'SWAP_OPTIONAL'` は
        //   `SIGNI_REPOSITION` / `MOVE_TARGET_SIGNI_TO_OTHER_ZONE` では常に `false` だった
        //   （`SWAP_OPTIONAL` はこの門から外したので、この式はもう分岐しない）。
        // 🆕🔴**§5.3 `O-511`（2026-09-15）＝`repositionDeclareTarget` が立っていたら対象選択は強制。**
        //   原文「〈対象〉を**対象とし**、それを〜配置して**もよい**」は宣言が強制で、辞退できるのは
        //   配置だけ（＝下のゾーン選択の「配置しない」）。ここを任意にすると 0体選択で
        //   `resumeSelectTarget` が continuation（＝このステップ自身）へ再入し**同じ問いを無限に繰り返す**。
        type: 'SELECT_TARGET', candidates: candsSR, count: 1,
        optional: stub.repositionOptional === true && stub.repositionDeclareTarget !== true,
        targetScope: targetScopeSR, thenAction: noopSR as EffectAction, continuation: contSR as EffectAction,
      });
    }
    if (isImmovableByEffect(selectedSR, ctx)) return done(addLog({ ...ctx, lastProcessedCards: [] }, `${cardOf(ctx.cardMap, selectedSR)?.CardName ?? selectedSR}は効果を受けない`));
    // 移動先ゾーン選択（`any` は選ばれた札の持ち主側の盤面で決める）。
    const sideStateSR = isAnySR ? ownerOfSR(selectedSR) : targetStateSR;
    const selectedIsOppSR = isAnySR ? sideStateSR === ctx.otherState : isOppSR;
    const currentZoneSR = sideStateSR.field.signi.findIndex(s => s?.at(-1) === selectedSR);
    // 🆕**`repositionEmptyOnly`＝「（すでにシグニのあるシグニゾーンには配置できない）」**（2026-09-14）。
    //   ⚠既定（省略）は従来どおり**占有ゾーンなら入れ替え**＝live 3効果の綴りはそれが正しい。
    const emptyOnlySR = stub.repositionEmptyOnly === true;
    const zoneOpenSR = (zi: number): boolean =>
      (!emptyOnlySR || !(sideStateSR.field.signi[zi] && sideStateSR.field.signi[zi]!.length > 0))
      && !isImmovableByEffect(sideStateSR.field.signi[zi]?.at(-1) ?? '', ctx)
      && canPlaceInSigniZone(sideStateSR, zi, ctx.cardMap)
      && (!(sideStateSR.field.signi[zi]?.length) || canPlaceInSigniZone(sideStateSR, currentZoneSR, ctx.cardMap));
    const zoneOptsSR: Array<{ id: string; label: string; action: EffectAction; available: boolean; declines?: boolean }>
      = [0,1,2].filter(i => i !== currentZoneSR && zoneOpenSR(i)).map(zi => ({
      id: `zone_${zi}`, ...zoneAt(selectedIsOppSR ? 'opponent' : 'self', zi), label: `ゾーン${zi+1}へ移動`,
      action: ({ type: 'STUB', id: 'INTERNAL_REPOSITION_TO_ZONE',
        value: `${selectedSR}:${zi}:${selectedIsOppSR}` } as StubAction) as EffectAction,
      available: true,
    }));
    // 🔴空きが1つも無ければ配置できない（強制形でも**入れ替えない**）。
    if (zoneOptsSR.length === 0) return done(addLog(ctx, '配置できる空きシグニゾーンがない'));
    // 🆕🔴**§5.3 `O-511`（2026-09-15）＝辞退したら「そうした場合」ごと落とす（`declines`）。**
    //   `WXDi-P00-068-E1`「それを他のシグニゾーン1つに配置してもよい。**そうした場合**、ターン終了時まで
    //   それのパワーを＋3000する」は、配置しなくてもパワーが上がっていた（`O-391`(b) と同じ契約）。
    if (stub.repositionOptional) zoneOptsSR.push({
      id: 'skip', label: '配置しない',
      action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction,
      available: true, declines: true,
    });
    return needsInteraction(addLog(ctx, '移動先ゾーンを選択'), { type: 'CHOOSE', options: zoneOptsSR, count: 1 });
  }
  // INTERNAL_REPOSITION_MOVE: 選択シグニを空きゾーンへ移動（後方互換）
  if (stub.id === 'INTERNAL_REPOSITION_MOVE') {
    const cnIRM = ctx.lastProcessedCards?.[0];
    if (!cnIRM) return done(addLog(ctx, '対象なし'));
    const signiIRM = ctx.ownerState.field.signi;
    const srcIdxIRM = signiIRM.findIndex(s => s?.at(-1) === cnIRM);
    const dstIdxIRM = openSigniZones(ctx.ownerState, ctx.cardMap)[0] ?? -1;
    if (srcIdxIRM < 0 || dstIdxIRM < 0) return done(addLog(ctx, 'シグニ移動不可'));
    const newSIRM: PlayerState = { ...ctx.ownerState, field: swapSigniZones(ctx.ownerState.field, srcIdxIRM, dstIdxIRM),
      zone_moved_just: [...(ctx.ownerState.zone_moved_just ?? []), cnIRM] };
    return done(addLog({ ...ctx, ownerState: newSIRM },
      `${ctx.cardMap.get(cnIRM)?.CardName ?? cnIRM}をゾーン${srcIdxIRM + 1}→${dstIdxIRM + 1}に移動`));
  }
  // INTERNAL_REPOSITION_TO_ZONE: 選択シグニを指定ゾーンへ移動（SIGNI_REPOSITIONの後半）
  if (stub.id === 'INTERNAL_REPOSITION_TO_ZONE') {
    const valIRTZ = typeof stub.value === 'string' ? stub.value : '';
    const [cnIRTZ, dstStrIRTZ, isOppStrIRTZ] = valIRTZ.split(':');
    const dstIdxIRTZ = parseInt(dstStrIRTZ);
    const isOppIRTZ = isOppStrIRTZ === 'true';
    if (!cnIRTZ || isNaN(dstIdxIRTZ)) return done(addLog(ctx, '引数不正'));
    const targetStateIRTZ = isOppIRTZ ? ctx.otherState : ctx.ownerState;
    const srcIdxIRTZ = targetStateIRTZ.field.signi.findIndex(s => s?.at(-1) === cnIRTZ);
    if (srcIdxIRTZ < 0) return done(addLog(ctx, 'ゾーン特定不可'));
    // 移動先が空きなら移動、占有なら入れ替え（下のカード・付いているカード・状態も一緒に動く＝`swapSigniZones`）。
    const topDstIRTZ = targetStateIRTZ.field.signi[dstIdxIRTZ]?.at(-1);
    // 「効果を受けない」シグニは動かせない（入れ替えの相手側も同じ）。
    if (isImmovableByEffect(cnIRTZ, ctx) || (topDstIRTZ && isImmovableByEffect(topDstIRTZ, ctx))) {
      return done(addLog({ ...ctx, lastProcessedCards: [], zoneMoveBlocked: true }, '効果を受けないシグニは配置し直せない'));
    }
    const movedIRTZ = topDstIRTZ ? [cnIRTZ, topDstIRTZ] : [cnIRTZ]; // ON_ZONE_MOVED 用：移動したシグニ（入れ替え時は両方）
    const newStateIRTZ = { ...payZonePlacement(targetStateIRTZ, dstIdxIRTZ, ctx.cardMap), field: swapSigniZones(targetStateIRTZ.field, srcIdxIRTZ, dstIdxIRTZ),
      zone_moved_just: [...(targetStateIRTZ.zone_moved_just ?? []), ...movedIRTZ] };
    // 🆕2026-12-25＝動かしたシグニを「それ」として残す（`WXDi-P00-068-E1`「それを配置してもよい。そうした場合、それのパワーを＋3000」が
    //   ゾーンを選んだ時点で「それ」を失い、パワーが上がらなかった＝`census:routes` で発見）。
    const newCtxIRTZ = isOppIRTZ
      ? { ...ctx, otherState: newStateIRTZ, lastProcessedCards: [cnIRTZ] }
      : { ...ctx, ownerState: newStateIRTZ, lastProcessedCards: [cnIRTZ] };
    return done(addLog(newCtxIRTZ,
      `${ctx.cardMap.get(cnIRTZ)?.CardName ?? cnIRTZ}をゾーン${srcIdxIRTZ+1}→${dstIdxIRTZ+1}に移動`));
  }
  // GRANT_CONDITIONAL_ASSASSIN_ABILITY: 条件付きアサシンをkeyword_grantsに付与
  // 表示: 対象のシグニは「正面に凍結状態のシグニがあるかぎり【アサシン】を得る」を得る
  if (stub.id === 'GRANT_CONDITIONAL_ASSASSIN_ABILITY') {
    const cnGCAA = ctx.sourceCardNum;
    if (!cnGCAA) return done(addLog(ctx, 'ソースカードなし'));
    const kwGCAA = { ...(ctx.ownerState.keyword_grants ?? {}) };
    const existingGCAA = kwGCAA[cnGCAA] ?? [];
    if (!existingGCAA.includes('アサシン')) kwGCAA[cnGCAA] = [...existingGCAA, 'アサシン'];
    const newSGCAA: PlayerState = { ...ctx.ownerState, keyword_grants: kwGCAA };
    return done(addLog({ ...ctx, ownerState: newSGCAA },
      `${ctx.cardMap.get(cnGCAA)?.CardName ?? cnGCAA}にアサシン付与（条件付き）`));
  }
  // POWER_MINUS_PER_OWN_LEVEL: このシグニのレベル×2000だけ対戦相手シグニのパワーを下げる
  // WXK08-078（弩書　エムショ）のGRANT_SIGNI_ABOVE_ABILITYで付与されるACTIVATED効果
  if (stub.id === 'POWER_MINUS_PER_OWN_LEVEL') {
    const srcLevelPMPOL = ctx.sourceCardNum ? fieldLevelOf(ctx.sourceCardNum, ctx.ownerState, ctx.otherState, ctx.cardMap) || 0 : 0;
    const deltaPMPOL = -2000 * srcLevelPMPOL;
    const targetPMPOL = (ctx.lastProcessedCards ?? []).find(cn =>
      fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === cn),
    );
    if (targetPMPOL) {
      const newMods = [...(ctx.otherState.temp_power_mods ?? []), { cardNum: targetPMPOL, delta: deltaPMPOL }];
      const newOtherPMPOL: PlayerState = { ...ctx.otherState, temp_power_mods: newMods };
      return done(addLog({ ...ctx, otherState: newOtherPMPOL },
        `${ctx.cardMap.get(targetPMPOL)?.CardName ?? targetPMPOL} パワー${deltaPMPOL}（レベル${srcLevelPMPOL}×-2000）`));
    }
    const oppCandsPMPOL = dropShadowedTargets(fieldCandidates(ctx.otherState, { cardType: 'シグニ' }, ctx.cardMap, ctx.effectivePowers, undefined, undefined, kwCtxFor(ctx.otherState, ctx)), 'opp_field', ctx);
    if (oppCandsPMPOL.length === 0) return done(addLog(ctx, '対象相手シグニなし'));
    const thenPMPOL: StubAction = { type: 'STUB', id: 'POWER_MINUS_PER_OWN_LEVEL' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: oppCandsPMPOL, count: 1, optional: false,
      targetScope: 'opp_field', thenAction: thenPMPOL as EffectAction,
    });
  }
  // NEGATE_OPP_SIGNI_ABILITY_BY_UNDER_TRASH: 【常】＝宣言だけ（読むのは `engine/signiAbilityNegate.ts`）
  // 表示: 対戦相手のシグニの【自】【出】【起】能力が発動する場合、このシグニの下からカード２枚をトラッシュに置いてもよい。そうした場合、代わりにその能力は何もしない
  if (stub.id === 'NEGATE_OPP_SIGNI_ABILITY_BY_UNDER_TRASH') return done(ctx);
  // INTERNAL_ASK_NEGATE_ABILITY: 能力を発動した側の対戦相手が、打ち消すかどうかを選ぶ
  if (stub.id === 'INTERNAL_ASK_NEGATE_ABILITY') {
    const srcANA = cardOf(ctx.cardMap, ctx.sourceCardNum ?? '')?.CardName ?? '';
    return needsInteraction(addLog(ctx, `対戦相手が《${srcANA}》の能力を打ち消すかを選ぶ`), {
      type: 'CHOOSE', count: 1, opponentResponds: true, costlessOpponentChoice: true,
      options: [
        ...(stub.negaters ?? []).map((n, i) => ({
          id: `negate${i}`, available: true,
          label: `《${cardOf(ctx.cardMap, n.cardNum)?.CardName ?? n.cardNum}》の下からカードを${n.count}枚トラッシュに置き、《${srcANA}》の能力を何もしない`,
          action: ({ type: 'STUB', id: 'INTERNAL_NEGATE_ABILITY_PAY', negaters: [n] } as StubAction) as EffectAction,
        })),
        { id: 'skip', label: '使わない（能力をそのまま解決する）', available: true, action: stub.negatedAction ?? ({ type: 'SEQUENCE', steps: [] } as unknown as EffectAction) },
      ],
    });
  }
  // INTERNAL_NEGATE_ABILITY_PAY: 下に置いてあるカードから、置くカードを持ち主が選ぶ（ちょうどの枚数なら選ばない）
  if (stub.id === 'INTERNAL_NEGATE_ABILITY_PAY') {
    const nNAP = stub.negaters?.[0];
    const underNAP = nNAP ? (fieldSigniStacks(ctx.otherState).find(s => s?.at(-1) === nNAP.cardNum) ?? []).slice(0, -1) : [];
    if (!nNAP || underNAP.length < nNAP.count) return done(addLog(ctx, '下のカードが足りない'));
    const paidNAP = ({ type: 'STUB', id: 'INTERNAL_NEGATE_ABILITY_PAID' } as StubAction) as EffectAction;
    if (underNAP.length === nNAP.count) return exec(paidNAP, { ...ctx, lastProcessedCards: underNAP });
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: underNAP, count: nNAP.count, optional: false, targetScope: 'opp_field',
      opponentResponds: true, thenAction: paidNAP,
    });
  }
  // INTERNAL_NEGATE_ABILITY_PAID: 選んだカードをトラッシュに置く（能力は何もしない）
  if (stub.id === 'INTERNAL_NEGATE_ABILITY_PAID') {
    const movedNAP = new Set(ctx.lastProcessedCards ?? []);
    const fNAP = ctx.otherState.field;
    const signiNAP = fNAP.signi.map(s => s ? s.filter((n, i) => i === s.length - 1 || !movedNAP.has(n)) : s) as (string[] | null)[];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, trash: [...ctx.otherState.trash, ...movedNAP], field: { ...fNAP, signi: signiNAP } }, lastProcessedCards: [] },
      `シグニの下からカードを${movedNAP.size}枚トラッシュに置いた：能力は何もしない`));
  }
  // NEGATE_ABILITY: 対象シグニの能力を無効化（abilities_removedに追加）
  // 表示: 対象にしたシグニの能力を失わせる
  if (stub.id === 'NEGATE_ABILITY') {
    const targetNA = ctx.lastProcessedCards?.[0];
    if (targetNA) {
      // 対象がいずれかのフィールドに存在するか確認
      const inOwnNA = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === targetNA);
      const inOppNA = fieldSigniStacks(ctx.otherState).some(s => s?.at(-1) === targetNA);
      if (inOwnNA) {
        const newOwnerNA: PlayerState = { ...ctx.ownerState, abilities_removed: [...(ctx.ownerState.abilities_removed ?? []), targetNA] };
        return done(addLog({ ...ctx, ownerState: newOwnerNA }, `${ctx.cardMap.get(targetNA)?.CardName ?? targetNA}の能力を無効化`));
      }
      if (inOppNA) {
        if ((ctx.otherProtectedSigniNums ?? []).includes(targetNA)) {
          return done(addLog(ctx, `${ctx.cardMap.get(targetNA)?.CardName ?? targetNA}は保護されているため能力を失わない`));
        }
        const newOtherNA: PlayerState = { ...ctx.otherState, abilities_removed: [...(ctx.otherState.abilities_removed ?? []), targetNA] };
        return done(addLog({ ...ctx, otherState: newOtherNA }, `${ctx.cardMap.get(targetNA)?.CardName ?? targetNA}の能力を無効化`));
      }
    }
    // 対象が不明: 相手フィールドからSELECT（保護済みシグニを除く）
    const candNA = dropShadowedTargets(fieldSigniStacks(ctx.otherState).flatMap(s => s && s.length > 0 ? [s[s.length - 1]] : [])
      .filter(n => !(ctx.otherProtectedSigniNums ?? []).includes(n)), 'opp_field', ctx);
    if (candNA.length === 0) return done(addLog(ctx, '無効化対象なし'));
    const thenNA: StubAction = { type: 'STUB', id: 'INTERNAL_NEGATE_ABILITY' };
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET', candidates: candNA, count: 1, optional: false,
      targetScope: 'opp_field', thenAction: thenNA as EffectAction,
    });
  }
  // INTERNAL_NEGATE_ABILITY: 選択シグニの能力を無効化
  if (stub.id === 'INTERNAL_NEGATE_ABILITY') {
    const cnINA = ctx.lastProcessedCards?.[0];
    if (!cnINA) return done(addLog(ctx, '対象なし'));
    const inOwnINA = fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === cnINA);
    if (inOwnINA) {
      const newOwnerINA: PlayerState = { ...ctx.ownerState, abilities_removed: [...(ctx.ownerState.abilities_removed ?? []), cnINA] };
      return done(addLog({ ...ctx, ownerState: newOwnerINA }, `${ctx.cardMap.get(cnINA)?.CardName ?? cnINA}の能力を無効化`));
    }
    if ((ctx.otherProtectedSigniNums ?? []).includes(cnINA)) {
      return done(addLog(ctx, `${ctx.cardMap.get(cnINA)?.CardName ?? cnINA}は保護されているため能力を失わない`));
    }
    const newOtherINA: PlayerState = { ...ctx.otherState, abilities_removed: [...(ctx.otherState.abilities_removed ?? []), cnINA] };
    return done(addLog({ ...ctx, otherState: newOtherINA }, `${ctx.cardMap.get(cnINA)?.CardName ?? cnINA}の能力を無効化`));
  }
  // === バッチ11: デッキ/エナ/ドロー系 ===
  // 🆕§5.3 `O-574`（2026-12-03）＝`WXEX1-16-E1`「トラッシュからそのレゾナの出現条件のためにトラッシュに置いたカードを２枚まで
  //   対象とし、それらをエナゾーンに置く」。🔴旧実装は `lastProcessedCards` を読んでおり、【自】（レゾナが場に出たとき）の
  //   解決時には空＝**恒久 no-op** だった。⇒ 支払いの唯一の funnel が刻む `last_appearance_cost_cards` のうち、
  //   まだトラッシュにあるものを2枚まで運ぶ。3枚以上あるときは選ばせる（`COPY_SIGNI` と同じ `SELECT_TARGET`→継続の形）。
  // 表示: そのレゾナの出現条件のためにトラッシュに置いたカードを２枚までエナゾーンに置く
  if (stub.id === 'RESONANCE_COST_CARDS_TO_ENERGY') {
    const trashRCCTE = ctx.ownerState.trash;
    const candRCCTE = (ctx.ownerState.last_appearance_cost_cards ?? []).filter(c => trashRCCTE.includes(c));
    if (stub.value !== 'picked' && candRCCTE.length > 2) {
      return needsInteraction(addLog(ctx, 'エナゾーンに置くカードを２枚まで選択（出現条件でトラッシュに置いたカード）'), {
        type: 'SELECT_TARGET', candidates: candRCCTE, count: 2, optional: true, targetScope: 'self_trash',
        thenAction: { type: 'STUB', id: 'RULE_REMINDER_TEXT' } as EffectAction,
        continuation: { type: 'STUB', id: 'RESONANCE_COST_CARDS_TO_ENERGY', value: 'picked' } as EffectAction,
      });
    }
    const cardsRCCTE = stub.value === 'picked'
      ? (ctx.lastProcessedCards ?? []).filter(c => candRCCTE.includes(c)).slice(0, 2)
      : candRCCTE;
    if (cardsRCCTE.length === 0) return done(addLog(ctx, 'レゾナコストカードなし'));
    const newSRCCTE: PlayerState = {
      ...ctx.ownerState,
      energy: [...ctx.ownerState.energy, ...cardsRCCTE],
      trash: ctx.ownerState.trash.filter(c => !cardsRCCTE.includes(c)),
    };
    return done(addLog({ ...ctx, ownerState: newSRCCTE }, `レゾナコスト${cardsRCCTE.length}枚→エナゾーンへ`));
  }
  // 🏁2026-12-14（PLAN §5.3 `O-589`）＝ここにあった `ENERGY_TO_TRASH` は撤去した。`execStubPart2` の同名ハンドラ（エナから選んでトラッシュ＝原文「選び」）が先に必ず `return` する。ここはエナの末尾を選ばずに置いていた。
  // PLACE_LIMIT_UPPER: 【リミットアッパー】トークンをルリグゾーンに置く（1つまで）
  // トークン効果（ルリグ1体かつレベル3以上でリミット+2）はBattleScreenのリミット計算側で適用
  if (stub.id === 'PLACE_LIMIT_UPPER') {
    if (ctx.ownerState.limit_upper_token) {
      return done(addLog(ctx, '【リミットアッパー】は既にルリグゾーンにある（1つまで）'));
    }
    const newSPLU: PlayerState = { ...ctx.ownerState, limit_upper_token: true };
    return done(addLog({ ...ctx, ownerState: newSPLU }, '【リミットアッパー】をルリグゾーンに置く（ルリグ1体かつレベル3以上でリミット+2）'));
  }
  // LOOK_DECK_BOTTOM: デッキ下を1枚確認
  if (stub.id === 'LOOK_DECK_BOTTOM') {
    const sLDB = ctx.ownerState;
    if (sLDB.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const bottomLDB = sLDB.deck.at(-1)!;
    // resumeLookAndReorder がカードをデッキに戻すため、先にデッキから取り除く（戻さないと複製される）
    const newSLDB: PlayerState = { ...sLDB, deck: sLDB.deck.slice(0, -1) };
    return needsInteraction(logLooked({ ...ctx, ownerState: newSLDB }, 'デッキの一番下', [bottomLDB]), {
      type: 'LOOK_AND_REORDER',
      cards: [bottomLDB],
      canTrash: false,
      destLocation: 'deck',
      destOwner: 'self',
      destPosition: 'bottom',
      private: true,
    });
  }
  // LOOK_TOP_BOTTOM: デッキ上1枚とデッキ下1枚を確認
  if (stub.id === 'LOOK_TOP_BOTTOM') {
    const sLTB = ctx.ownerState;
    if (sLTB.deck.length === 0) return done(addLog(ctx, 'デッキなし'));
    const topLTB = sLTB.deck[0];
    const bottomLTB = sLTB.deck.at(-1)!;
    const cardsLTB = sLTB.deck.length === 1 ? [topLTB] : [topLTB, bottomLTB];
    // resumeLookAndReorder がカードをデッキに戻すため、先にデッキから取り除く（戻さないと複製される）
    const newDeckLTB = sLTB.deck.length === 1 ? [] : sLTB.deck.slice(1, -1);
    const newSLTB: PlayerState = { ...sLTB, deck: newDeckLTB };
    return needsInteraction({ ...ctx, ownerState: newSLTB }, {
      type: 'LOOK_AND_REORDER',
      cards: cardsLTB,
      canTrash: false,
      destLocation: 'deck',
      destOwner: 'self',
      // 1枚目(デッキ上のカード)→トップ、2枚目(デッキ下のカード)→ボトムに戻す
      destPosition: 'first_top_rest_bottom',
      private: true,
    });
  }
  // LOOK_TOP_OPP_CHOOSE_TRASH: 公開したカードから相手がN枚選んでトラッシュ、残りは手札へ
  // 🆕**§5.3 `O-60` 第24バッチ（2026-09-03）＝枚数は payload、候補は直前の公開結果から取る。**
  // 🔴旧実装は `EffectText + BurstText` に `/上から([０-９\d]+)枚/` を当てて**公開枚数を決め直し**、
  //   デッキ上を切り直していた（原文は「上から**カードを**３枚」なので外れて既定 3 に落ちていた）。
  // 🔴さらに**帰結そのものが壊れていた**＝選ばれた1枚を `INTERNAL_TRASH_CARD` に渡していたが、
  //   あれは**手札から**取り除く実装なのでデッキは減らず**トラッシュへ複製**されていた。
  //   「残りを手札に加える」も 1行も実装が無かった。
  // 🔑候補は前段 `LOOK_AND_REORDER` が残した `lastProcessedCards`（＝公開したカード）＝
  //   原文の「**その中から**」がそのまま成立する。
  // ⚠**payload が無い／公開結果が無ければ何もしない**（fail-closed）。
  if (stub.id === 'LOOK_TOP_OPP_CHOOSE_TRASH') {
    const specLTOCT = stub.lookTopOppChooseTrash;
    if (!specLTOCT) return done(addLog(ctx, '公開カードの選択：枚数が無いため何もしない'));
    const revealedLTOCT = (ctx.lastProcessedCards ?? []).filter(cn => ctx.ownerState.deck.includes(cn));
    if (revealedLTOCT.length === 0) return done(addLog(ctx, '公開されたカードがない'));
    const pickLTOCT = Math.min(specLTOCT.trashCount, revealedLTOCT.length);
    const thenLTOCT: StubAction = { type: 'STUB', id: 'INTERNAL_LTOCT_APPLY', value: revealedLTOCT.join(',') };
    return needsInteraction(addLog(ctx, `公開した${revealedLTOCT.length}枚から対戦相手が${pickLTOCT}枚選ぶ`), {
      type: 'SELECT_TARGET',
      candidates: revealedLTOCT,
      count: pickLTOCT,
      optional: false,
      // ⚠デッキ用の `TargetScope` が無いので、公開カードのプール表示は従来どおり `self_hand` を借りる。
      targetScope: 'self_hand' as TargetScope,
      thenAction: thenLTOCT as EffectAction,
      opponentResponds: true,
    });
  }
  // INTERNAL_LTOCT_APPLY: 公開カードのうち相手が選んだ分をトラッシュへ、残りを手札へ
  // ⚠`value` に公開カード全部（カンマ区切り）を運ぶ＝選択を跨ぐと `lastProcessedCards` が
  //   「選ばれた分」に上書きされ、**残りが誰にも拾われず山に置き去りになる**。
  if (stub.id === 'INTERNAL_LTOCT_APPLY') {
    const chosenILA = ctx.lastProcessedCards ?? [];
    const poolILA = typeof stub.value === 'string' ? stub.value.split(',').filter(Boolean) : [];
    if (poolILA.length === 0) return done(addLog(ctx, '公開カードの記録なし'));
    const restILA = poolILA.filter(cn => !chosenILA.includes(cn));
    const sILA = ctx.ownerState;
    const newSILA: PlayerState = {
      ...sILA,
      deck: sILA.deck.filter(cn => !poolILA.includes(cn)),
      trash: [...sILA.trash, ...chosenILA.filter(cn => poolILA.includes(cn))],
      hand: [...sILA.hand, ...restILA],
    };
    const nameILA = (cn: string) => cardOf(ctx.cardMap, cn)?.CardName ?? cn;
    return done(addLog({ ...ctx, ownerState: newSILA, lastProcessedCards: chosenILA },
      `${chosenILA.map(nameILA).join('・') || 'なし'}をトラッシュへ／残り${restILA.length}枚を手札へ`));
  }
  // ALL_PLAYER_MILL: 各プレイヤーが自分のデッキ上N枚をトラッシュ
  // 🆕**§5.3 `O-60` 第28バッチ（2026-09-03）＝枚数は payload（`allPlayerMill`）で受け取る。**
  // 🔴旧実装は `EffectText + BurstText` に2本の regex を当てていたが、原文（`WX22-017` の選択肢③）は
  //   「自分のセンタールリグのレベル１に**つき**カードを３枚」なのでどちらも当たらず**既定 1枚**へ
  //   落ちていた（Lv4 なら12枚＝桁違いの過少実行）。しかも `CHOOSE` の4つの枝の1つなので、
  //   **カード全文には他の枝の数字も並ぶ**。
  // 🔑`perOwnLrigLevel` は**プレイヤーごとに自分のセンタールリグのレベル**を掛ける
  //   （原文「**自分の**センタールリグのレベル」＝両者で枚数が違いうる）。
  // ⚠**payload が無ければ何もしない**（fail-closed）。
  if (stub.id === 'ALL_PLAYER_MILL') {
    const specAPM = stub.allPlayerMill;
    if (!specAPM) return done(addLog(ctx, '各プレイヤーのデッキトラッシュ：枚数が無いため何もしない'));
    const lrigLvAPM = (st: PlayerState): number => {
      const top = st.field.lrig.at(-1);
      return top ? (parseInt(cardOf(ctx.cardMap, top)?.Level ?? '0', 10) || 0) : 0;
    };
    const countFor = (st: PlayerState): number => specAPM.count
      ?? (specAPM.perOwnLrigLevel !== undefined ? specAPM.perOwnLrigLevel * lrigLvAPM(st) : 0);
    const nSelfAPM = countFor(ctx.ownerState);
    const nOppAPM = countFor(ctx.otherState);
    const selfMillAPM = ctx.ownerState.deck.slice(0, Math.min(nSelfAPM, ctx.ownerState.deck.length));
    const oppMillAPM = ctx.otherState.deck.slice(0, Math.min(nOppAPM, ctx.otherState.deck.length));
    const newOwnerAPM: PlayerState = { ...ctx.ownerState, deck: ctx.ownerState.deck.slice(selfMillAPM.length), trash: [...ctx.ownerState.trash, ...selfMillAPM] };
    const newOtherAPM: PlayerState = { ...ctx.otherState, deck: ctx.otherState.deck.slice(oppMillAPM.length), trash: [...ctx.otherState.trash, ...oppMillAPM] };
    return done(addLog({ ...ctx, ownerState: newOwnerAPM, otherState: newOtherAPM },
      `各プレイヤーがデッキ上をトラッシュ（あなた${selfMillAPM.length}枚／対戦相手${oppMillAPM.length}枚）`));
  }
  // SUPPRESS_OPP_SIGNI_ABILITIES: 相手フィールドの全シグニの能力を消去
  if (stub.id === 'SUPPRESS_OPP_SIGNI_ABILITIES') {
    const oppTopsSOS = ctx.otherState.field.signi
      .map(s => s?.at(-1))
      .filter((n): n is string => !!n && !(ctx.otherProtectedSigniNums ?? []).includes(n));
    const newRemovedSOS = [...new Set([...(ctx.otherState.abilities_removed ?? []), ...oppTopsSOS])];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, abilities_removed: newRemovedSOS } },
      '相手フィールドの全シグニの能力を消去'));
  }
  // §5.3 O-337：対戦相手の全領域のシグニトリガーを、LB 以外このターン抑止する。
  if (stub.id === 'SUPPRESS_OPP_SIGNI_TRIGGERS_THIS_TURN') {
    return done(addLog({
      ...ctx,
      otherState: { ...ctx.otherState, signi_trigger_abilities_suppressed_this_turn: true },
    }, 'このターン、対戦相手のシグニのトリガー能力（ライフバースト以外）は発動しない'));
  }
  // END_ATTACK_IF_EXTRA_TURN: 追加ターンならアタックフェイズを終了（進め方は `attackPhaseEnd.ts`）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに生の timing 名 `ATTACK_SIGNI`/`ATTACK_LRIG` が漏れていた。
  // 表示: このターンが効果によって追加されたターンである場合、このアタックフェイズを終了する
  if (stub.id === 'END_ATTACK_IF_EXTRA_TURN') {
    // 2027-01-03＝印はターンプレイヤーにだけ付く（相手の追加ターンに使うのが本来の使い方）。
    //   🔴旧＝追加ターンの**予約**（`extra_turn`）を使った側だけで見ていた＝追加ターン中には何も起きなかった。
    const end = (s: PlayerState): PlayerState => ({ ...s, attack_phase_ended_this_turn: true,
      blocked_actions: [...(s.blocked_actions ?? []), 'ATTACK_SIGNI', 'ATTACK_LRIG'],
      blocked_actions_this_attack_phase: [...(s.blocked_actions_this_attack_phase ?? []), 'ATTACK_SIGNI', 'ATTACK_LRIG'] });
    if (ctx.ownerState.in_extra_turn_this_turn) return done(addLog({ ...ctx, ownerState: end(ctx.ownerState) }, 'このアタックフェイズを終了する'));
    if (ctx.otherState.in_extra_turn_this_turn) return done(addLog({ ...ctx, otherState: end(ctx.otherState) }, 'このアタックフェイズを終了する'));
    return done(addLog(ctx, '追加ターンではないため何も起きない'));
  }
  /* ⚠id は「IF_OPP_TURN」だが**ターン判定はここでは見ない**＝§6.4 O-36（続き534）で
     「対戦相手のターンの場合、」が `CONDITIONAL{TURN_OWNER opponent}` として外側に付くようになった。 */
  // BLOCK_OPP_SIGNI_PLAY_IF_OPP_TURN: このターン、対戦相手はシグニを新たに場に出せない
  if (stub.id === 'BLOCK_OPP_SIGNI_PLAY_IF_OPP_TURN') {
    const newBlockedBOSP = [...(ctx.otherState.blocked_actions ?? []), 'PLACE_SIGNI'];
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, blocked_actions: newBlockedBOSP } },
      '相手はシグニを配置できない'));
  }
  // 表示: あなたのルリグデッキからアーツ1枚をルリグトラッシュに置いてもよい
  // 🆕§5.3 `O-543`（`WX26-P1-048-E1`①）＝選んだ札を `lastProcessedCards` に載せる（後段の「そうした場合」が読む）。
  if (stub.id === 'LRIG_DECK_ARTS_TO_LRIG_TRASH') {
    const artsLDA = (ctx.ownerState.lrig_deck ?? []).filter(n => cardOf(ctx.cardMap, n)?.Type === 'アーツ');
    if (artsLDA.length === 0) return done({ ...ctx, lastProcessedCards: [] });   // 🔴共有ログに「無い」と書かない（ルリグデッキは非公開）
    return selectOrInteract(artsLDA, 1, true, 'self_lrig_deck',
      ({ type: 'STUB', id: 'INTERNAL_LRIG_DECK_TO_LRIG_TRASH' } as StubAction) as EffectAction, undefined, ctx);
  }
  if (stub.id === 'INTERNAL_LRIG_DECK_TO_LRIG_TRASH') {
    const cnLDT = ctx.lastProcessedCards?.[0];
    if (!cnLDT || !(ctx.ownerState.lrig_deck ?? []).includes(cnLDT)) return done({ ...ctx, lastProcessedCards: [] });
    return done(addLog({ ...ctx, lastProcessedCards: [cnLDT], ownerState: { ...ctx.ownerState,
      lrig_deck: ctx.ownerState.lrig_deck.filter(n => n !== cnLDT), lrig_trash: [...(ctx.ownerState.lrig_trash ?? []), cnLDT] } },
      `${cardOf(ctx.cardMap, cnLDT)?.CardName ?? cnLDT}をルリグデッキからルリグトラッシュに置いた`));
  }
  // 表示: あなたの場にある他のシグニ（対象にはしない）
  // 🆕§5.3 `O-543`（`WX26-P1-063-E1`「このシグニのパワーをあなたの場にある**他のシグニのパワーの合計と同じだけ**－する」）＝
  //   自分の場の効果元以外のシグニを `lastProcessedCards` に載せるだけ（対象に取らない・盤面は動かさない）。
  //   後段の `POWER_MODIFY{perLastProcessed:{unit:'power_sum'}}` が**実効パワー**（`ctx.effectivePowers`）で合計する。
  if (stub.id === 'SET_LAST_PROCESSED_OTHER_OWN_SIGNI') {
    const othersSLP = fieldSigniStacks(ctx.ownerState)
      .flatMap(st => (st?.at(-1) && st.at(-1) !== ctx.sourceCardNum ? [st.at(-1)!] : []));
    return done({ ...ctx, lastProcessedCards: othersSLP });
  }
  // 表示: ターン終了時まで、このルリグはこの能力を失う
  // 🆕§5.3 `O-543`（`WX26-P1-022-E1`／`026-E1`）＝**解決中の能力1つ**を失う。読み手は `executeEffect` の入口。
  //   🔴旧は《ターン1回》で近似しており、`022` は**《赤》を払わなかった回も**使い切っていた。
  if (stub.id === 'LOSE_THIS_ABILITY_THIS_TURN') {
    const lostId = ctx.sourceEffectId;
    if (!lostId) return done(addLog(ctx, '失う能力が特定できない'));
    const lost = ctx.ownerState.effects_lost_this_turn ?? [];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      effects_lost_this_turn: lost.includes(lostId) ? lost : [...lost, lostId] } },
    'ターン終了時まで、この能力を失う'));
  }
  // 表示: ターン終了時まで、あなたは「【常】：あなたが【ガード】する際、《ガードアイコン》を持つカードを1枚捨てる代わりにこの能力を失ってもよい。」を得る
  // 🆕§5.3 `O-543`（`WX26-P1-002` のリコレクト）＝読み手は `GuardResponseDialog`（使うと消える1回きり）。
  if (stub.id === 'GAIN_GUARD_ALT_LOSE_ABILITY_THIS_TURN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, guard_alt_lose_ability_this_turn: true } },
      'ターン終了時まで、【ガード】する際《ガードアイコン》を持つカードを捨てる代わりにこの能力を失ってもよい'));
  }
  // 表示: あなたのセンタールリグがレベル3以上の場合、あなたのレベル2のアシストルリグ1体はルリグデッキのレベル3のルリグ1枚にグロウする（グロウコストを支払う）。そうした場合、このゲームの間、センタールリグのリミットを＋1する
  // 🆕§5.3 `O-543`（`WX26-P1-049`・Q&A）＝**グロウコストは払う**／**グロウ可能なルリグタイプ**（重なり1つ）に限る。
  //   グロウ先の元のリミットは無視される（リミットはセンターの値＋補正だけで決まる＝`lrigLimit.ts`）。
  //   アタック不可・自身ダウンの【起】不可は「アシストルリグである」ことから既存の判定がそのまま効く。
  //   🔑払ってから予約＝実際の配置と【出】は `performAssistGrow`（`BattleScreen` が予約を消費）。
  if (stub.id === 'ASSIST_GROW_TO_LV3') {
    const st = ctx.ownerState;
    if (growForbidden(st)) return done(addLog(ctx, 'グロウできない'));
    const centerLv = parseInt(cardOf(ctx.cardMap, st.field.lrig.at(-1) ?? '')?.Level ?? '', 10) || 0;
    if (centerLv < 3) return done(addLog(ctx, 'センタールリグがレベル3未満（グロウしない）'));
    const classes = (s: string | undefined) => (s ?? '').split(/[/／]/).map(x => x.trim()).filter(Boolean);
    const options: { id: string; label: string; action: EffectAction; available: boolean; costColors?: string[] }[] = [];
    for (const side of ['l', 'r'] as const) {
      const top = (side === 'l' ? st.field.assist_lrig_l : st.field.assist_lrig_r)?.at(-1);
      const topCard = top ? cardOf(ctx.cardMap, top) : undefined;
      if (!topCard || topCard.Type !== 'アシストルリグ' || topCard.Level !== '2') continue;
      const from = new Set(classes(topCard.CardClass));
      const seen = new Set<string>();
      for (const inst of st.lrig_deck) {
        const c = cardOf(ctx.cardMap, inst);
        if (!c || c.Type !== 'ルリグ' || c.Level !== '3' || seen.has(c.CardNum)) continue;
        if (!classes(c.CardClass).some(x => from.has(x))) continue;
        seen.add(c.CardNum);
        const costColors = [...(c.GrowCost ?? '').matchAll(/《([^》]+)》×([０-９\d]+)/g)].flatMap(m =>
          m[1].startsWith('コイン') ? [] : Array.from({ length: parseInt(m[2].replace(/[０-９]/g, d => String('０１２３４５６７８９'.indexOf(d))), 10) || 0 }, () => m[1]));
        const spec = resolveOptionalCostSpec({ type: 'STUB', id: 'OPTIONAL_COST', costColors } as StubAction, ctx);
        options.push({
          id: `${side}:${inst}`,
          label: `${side === 'l' ? '左' : '右'}の《${topCard.CardName}》→《${c.CardName}》（${costColors.length ? costColors.map(formatCostSlot).join('') : 'コストなし'}）`,
          // 🔑支払いは選択肢の `costColors`＝UI／CPU がエナを選び `resumeOptionalCost` が払ってから本体へ進む。
          action: { type: 'STUB', id: 'INTERNAL_ASSIST_GROW_TO_LV3_DO', value: side, value2: inst } as StubAction as EffectAction,
          available: canAffordOptionalCostSpec(spec, ctx),
          ...(costColors.length ? { costColors } : {}),
        });
      }
    }
    if (!options.some(o => o.available)) return done(addLog(ctx, 'グロウできるアシストルリグとルリグの組がない（またはグロウコストを払えない）'));
    return needsInteraction(addLog(ctx, 'グロウするアシストルリグとグロウ先を選ぶ'), { type: 'CHOOSE', count: 1, options });
  }
  if (stub.id === 'INTERNAL_ASSIST_GROW_TO_LV3_DO') {
    const side = stub.value === 'r' ? 'r' : 'l';
    const inst = String(stub.value2 ?? '');
    if (!ctx.ownerState.lrig_deck.includes(inst)) return done(addLog(ctx, 'グロウ先がルリグデッキにない'));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState,
      pending_effect_assist_grow: { side, instanceId: inst },
      game_lrig_limit_bonus: (ctx.ownerState.game_lrig_limit_bonus ?? 0) + 1 } },
    `${side === 'l' ? '左' : '右'}のアシストルリグを《${cardOf(ctx.cardMap, inst)?.CardName ?? inst}》にグロウする（このゲームの間、センタールリグのリミット＋1）`));
  }
  // 表示: あなたは【ホログラフ】1つを得る
  // 🆕§5.3 `O-543`（`WX26-P1-026-E2`）＝トークン（`WX26-P1-TK01B`）をフリーゾーンへ。【自】は `collectLrigAttackDefenderTriggers`。
  if (stub.id === 'GAIN_HOLOGRAPH_TOKEN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, field: { ...ctx.ownerState.field,
      free_zone: addBarrierTokens(ctx.ownerState.field.free_zone, HOLOGRAPH_TOKEN_CARD, 1, ctx.otherState) } } }, '【ホログラフ】1つを得た'));
  }
  // 表示: あなたと対戦相手は自分のデッキの一番上を公開する。どちらも【ライフバースト】を持つか、どちらも持たない場合、そのアタックを無効にし、この【ホログラフ】を取り除く
  // 🆕§5.3 `O-543`（`WX26-P1-TK01B`）＝自分側は `REVEAL_DECK_TOP`（ホログラフの公開＝`WX16-004` の置換が掛かる）→ 比較。
  if (stub.id === 'HOLOGRAPH_TOKEN_REVEAL_NEGATE') {
    return exec({ type: 'SEQUENCE', steps: [
      { type: 'REVEAL_DECK_TOP', owner: 'self', count: 1 },
      { type: 'STUB', id: 'INTERNAL_HOLOGRAPH_TOKEN_COMPARE' },
    ] } as EffectAction, ctx);
  }
  if (stub.id === 'INTERNAL_HOLOGRAPH_TOKEN_COMPARE') {
    const mine = ctx.ownerState.deck[0];
    const theirs = ctx.otherState.deck[0];
    if (!mine || !theirs) return done(addLog(ctx, 'デッキが空で公開できない（アタックは無効にならない）'));
    const nm = (n: string) => cardOf(ctx.cardMap, n)?.CardName ?? n;
    const lb = (n: string) => matchesFilter(cardOf(ctx.cardMap, n), { hasLifeBurst: true });
    const logged = addLog(ctx, `対戦相手のデッキの一番上を公開：${nm(theirs)}`);
    if (lb(mine) !== lb(theirs)) return done(addLog(logged, 'ライフバーストの有無が揃わない（アタックは無効にならない）'));
    const tok = ctx.sourceCardNum;
    const negated = exec({ type: 'NEGATE_ATTACK', target: { type: 'CENTER_LRIG_OR_SIGNI', owner: 'opponent', count: 1 }, attackingOnly: true } as EffectAction, logged);
    if (!negated.done) return negated;
    const fz = negated.ownerState.field.free_zone ?? [];
    const idx = tok ? fz.indexOf(tok) : -1;
    const removedFz = idx >= 0 ? fz.filter((_, i) => i !== idx) : fz;
    return done(addLog({ ...ctx, ownerState: { ...negated.ownerState, field: { ...negated.ownerState.field, free_zone: removedFz } },
      otherState: negated.otherState, logs: negated.logs }, 'アタックを無効にし、【ホログラフ】を取り除いた'));
  }
  // 表示: アタックしたシグニの正面の、中身が＜トリック＞のシグニである【マジックボックス】を表向きにしトラッシュに置いてもよい。それとアタックしたシグニのライフバーストの有無が揃えば、そのアタックを無効にし、ターン終了時まで、この能力を失う
  // 🆕§5.3 `O-543`（`WX26-P1-026-E1`）＝正面は `2 - アタッカーのゾーン`（`BANISH_ATTACKER_IF_WEAKER_THAN_FRONT` と同じ）。
  //   ⚠中身を知っているのは持ち主だけ＝条件に合わない【マジックボックス】は選ばせない（問い自体を出さない）。
  if (stub.id === 'MB_FRONT_OF_ATTACKER_NEGATE') {
    const attacker = ctx.triggeringCardNum;
    const zi = attacker ? ctx.otherState.field.signi.findIndex(s => s?.at(-1) === attacker) : -1;
    if (!attacker || zi < 0) return done(addLog(ctx, 'アタックしたシグニが場にいない'));
    const fz = 2 - zi;
    const mb = (ctx.ownerState.field.signi_magic_boxes ?? [null, null, null])[fz] ?? null;
    const mbCard = mb ? cardOf(ctx.cardMap, mb) : undefined;
    if (!mb || !mbCard || !matchesFilter(mbCard, { cardType: 'シグニ', story: 'トリック' })) {
      return done(addLog(ctx, '正面に中身が＜トリック＞の【マジックボックス】がない'));
    }
    return needsInteraction(addPrivateLog(addLog(ctx, '正面の【マジックボックス】を表向きにしますか？'), `【マジックボックス】の中身: ${mbCard.CardName}`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'open', label: '表向きにしてトラッシュへ',
          action: ({ type: 'STUB', id: 'INTERNAL_MB_FRONT_OF_ATTACKER_DO', value: fz } as StubAction) as EffectAction, available: true },
        { id: 'skip', label: 'しない', action: ({ type: 'STUB', id: 'INTERNAL_OPEN_MB_SKIP' } as StubAction) as EffectAction, available: true },
      ],
    });
  }
  // 表示: 正面の【マジックボックス】を表向きにしてトラッシュへ置き、ライフバーストの有無が揃えばアタックを無効にする
  if (stub.id === 'INTERNAL_MB_FRONT_OF_ATTACKER_DO') {
    const opened = exec({ type: 'STUB', id: 'INTERNAL_OPEN_MB_DO', value: stub.value } as StubAction as EffectAction, ctx);
    if (!opened.done) return opened;
    const mb = opened.lastProcessedCards?.[0];
    const attacker = ctx.triggeringCardNum;
    const after: ExecCtx = { ...ctx, ownerState: opened.ownerState, otherState: opened.otherState, logs: opened.logs, lastProcessedCards: opened.lastProcessedCards };
    if (!mb || !attacker) return done(after);
    const lb = (n: string) => matchesFilter(cardOf(ctx.cardMap, n), { hasLifeBurst: true });
    if (lb(mb) !== lb(attacker)) return done(addLog(after, 'ライフバーストの有無が揃わない（アタックは無効にならない）'));
    return exec({ type: 'SEQUENCE', steps: [
      { type: 'NEGATE_ATTACK', target: { type: 'SIGNI', owner: 'opponent', count: 1 }, attackingOnly: true },
      { type: 'STUB', id: 'LOSE_THIS_ABILITY_THIS_TURN' },
    ] } as EffectAction, after);
  }
  // 表示: このターン、このルリグのアタックは対戦相手の効果によって無効にならない
  // 🆕§5.3 `O-543`（`WX26-P1-022-E2`）＝読み手は `NEGATE_ATTACK` と `getTargetedAttackNegation`。
  if (stub.id === 'LRIG_ATTACK_NEGATE_IMMUNE_THIS_TURN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, lrig_attack_negate_immune_this_turn: true } },
      'このターン、このルリグのアタックは対戦相手の効果によって無効にならない'));
  }
  // 表示: このターン、あなたは自分の効果によってシグニを場に出せない
  // 🆕§5.3 `O-543`（`WX26-P1-010-E1` ②）＝上の相手版の自分側。読み手は `deployLimitBlockReason`（効果で出すときだけ塞ぐ）。
  if (stub.id === 'BLOCK_SELF_SIGNI_PLAY_BY_EFFECT') {
    const blockedBSSP = [...new Set([...(ctx.ownerState.blocked_actions ?? []), 'PLACE_SIGNI'])];
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, blocked_actions: blockedBSSP } },
      'このターン、自分の効果によってシグニを場に出せない'));
  }
  // PREVENT_OPP_UPKEEP: 「このターン、対戦相手のセンタールリグとシグニはアップしない」（`WXK10-012-E1`①）
  // 表示: このターン、対戦相手のセンタールリグとシグニはアップしない
  // 🆕2026-12-12＝旧は `blocked_actions` に 'UPKEEP' を足すだけで**読み手が1人もいなかった**（真 no-op）。
  //   判定は `enforceTurnSigniLocks` ⑤（効果の出口で、ダウンからアップしたものをダウンへ戻す）。
  if (stub.id === 'PREVENT_OPP_UPKEEP') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, lrig_signi_up_blocked_this_turn: true } },
      'このターン、対戦相手のセンタールリグとシグニはアップしない'));
  }
  // DRAW_IF_OPP_DISCARDED_HAND: 相手が手札を捨てたときドロー（トリガー系・ログのみ）
  if (stub.id === 'DRAW_IF_OPP_DISCARDED_HAND') {
    return done(addLog(ctx, '[相手手札捨て時ドロートリガー: BattleScreen側未実装]'));
  }
  // OPTIONAL_DISCARD_GUARD: 手札から任意カードを捨ててガード可能フラグを設定
  if (stub.id === 'OPTIONAL_DISCARD_GUARD') {
    const newOwnerODG: PlayerState = { ...ctx.ownerState, optional_discard_guard_enabled: true };
    return done(addLog({ ...ctx, ownerState: newOwnerODG }, '手札から任意カードを捨ててガード可能（このターン）'));
  }

  // OPP_DRAW_LIMIT_PER_TURN: ドローフェイズ中の相手ドローを1枚に制限（BattleScreen側処理）
  if (stub.id === 'OPP_DRAW_LIMIT_PER_TURN') {
    return done(addLog(ctx, '対戦相手のドローフェイズのドロー上限：１枚'));
  }
  // REDIRECT_ATTACK_TO_SELF_ZONE: 相手シグニの直接アタックをこのシグニゾーンにリダイレクト（BattleScreen側処理）
  if (stub.id === 'REDIRECT_ATTACK_TO_SELF_ZONE') {
    return done(addLog(ctx, '正面アタックをこのシグニゾーンへリダイレクト'));
  }
  // BANISH_THRESHOLD_BOOST_7_15: WX09-027(オリハルティア)の常在マーカー。
  // 実体は execBanish が自場のオリハルティア存在を検出して 7000→15000 に書き換える（no-op）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルはカード番号だけの「WX09-027(オリハルティア)の常在マーカー。」で、
  //   カードが何をするかが1文字も書かれていなかった。
  // 表示: あなたの場にある他のシグニの「パワー7000以下のシグニ1体をバニッシュする」が「パワー15000以下のシグニ1体をバニッシュする」になる
  if (stub.id === 'BANISH_THRESHOLD_BOOST_7_15') {
    return done(addLog(ctx, 'バニッシュ閾値書き換え'));
  }
  // BATTLE_LEAVE_REPLACE_WITH_DOWN: 「アップ状態のこのシグニが**バトルか対戦相手の効果によって**
  //   場を離れる場合、代わりにこのシグニをダウンしてもよい」（`WXDi-CP02-TK01A-E2`）の**【常】宣言**。
  // 🆕§5.3 `O-299` 第260バッチ（2026-09-11）＝**読み手が2つになった**＝
  //   ①バトル経路＝`BattleScreen.tsx` の `leaveReplaceDown`（従来からある）
  //   ②効果による離場＝`collectLeaveSubstituteOptions` の `selfDown` 軸（今回追加）。
  //   🔴従来は①しか無く、原文が並記している「対戦相手の**効果によって**」の側が**恒久 no-op** だった。
  if (stub.id === 'BATTLE_LEAVE_REPLACE_WITH_DOWN') {
    return done(addLog(ctx, '場離れ代替ダウン'));
  }
  // BATTLE_LEAVE_REPLACE_DOWN_TRASH_UNDER_ENERGY: バニッシュ代わりにダウン＋下1枚＋エナ1枚トラッシュ（WXDi-P06-034・BattleScreen側処理）
  // 表示: バニッシュされる代わりに、アップ状態のこのシグニをダウンし、このシグニの下からカード1枚とあなたのエナゾーンからカード1枚をトラッシュに置く
  if (stub.id === 'BATTLE_LEAVE_REPLACE_DOWN_TRASH_UNDER_ENERGY') {
    return done(addLog(ctx, 'バニッシュ代替（ダウン＋下/エナトラッシュ）'));
  }
  // BATTLE_LEAVE_REPLACE_WITH_EXILE: 「このシグニが場を離れる場合、代わりにこのシグニを
  //   **ゲームから除外する**」（`WXK05-024-E2`）の**【常】宣言**。
  // 🆕§5.3 `O-299` 第260バッチ（2026-09-11）＝効果による離場は
  //   `collectLeaveSubstituteOptions` の `selfExile` 軸が読む（原文に「してもよい」が無いので強制）。
  //   🔴従来はバトル経路にしか無く、しかも**除外をトラッシュで近似**していた
  //   （トラッシュとの差は実害がある＝回収・蘇生が効くかどうか）。`selfExile` 軸は `excluded` へ入れる。
  //   🔴2026-12-14＝バトルでのバニッシュも `excluded` へ（旧＝トラッシュで近似のまま残っていた）。
  // 表示: このシグニが場を離れる場合、代わりにこのシグニをゲームから除外する
  if (stub.id === 'BATTLE_LEAVE_REPLACE_WITH_EXILE') {
    return done(addLog(ctx, '場離れ代替除外'));
  }
  // BANISH_SUBSTITUTE (F-3): バニッシュ時の任意身代わり置換（CONTINUOUS宣言・BattleScreen側で対話処理）
  if (stub.id === 'BANISH_SUBSTITUTE') {
    return done(addLog(ctx, '身代わりバニッシュ'));
  }
  // REMOVE_SELF_SIGNI_FROM_GAME: このシグニをゲームから除外する（クラフトルール適用）
  if (stub.id === 'REMOVE_SELF_SIGNI_FROM_GAME') {
    const srcCnRSG = ctx.sourceCardNum;
    if (!srcCnRSG) return done(addLog(ctx, 'ソースなし'));
    const removedRSG = removeFromField(srcCnRSG, ctx.ownerState);
    // 🔴2026-10-20＝**除外の置き場（`excluded`）へ**。旧＝「ゲームから除外」と言いながらトラッシュへ置いていた（`WXDi-CP02-TK01A`）。
    const newOwnerRSG: PlayerState = { ...removedRSG, excluded: [...(removedRSG.excluded ?? []), srcCnRSG] };
    return done(addLog({ ...ctx, ownerState: newOwnerRSG },
      `${ctx.cardMap.get(srcCnRSG)?.CardName ?? srcCnRSG}をゲームから除外`));
  }

  // MOVE_LRIG_TRASH_UNDER: ルリグトラッシュからルリグをセンタールリグの下に置き、白/黒アーツをルリグデッキへ
  if (stub.id === 'MOVE_LRIG_TRASH_UNDER') {
    const lrigTrash = ctx.ownerState.lrig_trash;
    const lrigsMLTU = lrigTrash.filter(cn => ctx.cardMap.get(cn)?.Type === 'ルリグ');
    const whiteBlackArtsMLTU = lrigTrash.filter(cn => {
      const c = ctx.cardMap.get(cn);
      if (c?.Type !== 'アーツ') return false;
      const color = c.Color ?? '';
      return color.includes('白') || color.includes('黒');
    });
    const remaining = lrigTrash.filter(cn => !lrigsMLTU.includes(cn) && !whiteBlackArtsMLTU.includes(cn));
    // ルリグをlrig_deckの末尾（スタック下）へ、アーツをlrig_deckの先頭へ
    const newLrigDeck = [...whiteBlackArtsMLTU, ...(ctx.ownerState.lrig_deck ?? []), ...lrigsMLTU];
    const newOwnerMLTU: PlayerState = { ...ctx.ownerState, lrig_trash: remaining, lrig_deck: newLrigDeck };
    return done(addLog({ ...ctx, ownerState: newOwnerMLTU, lastProcessedCards: [...lrigsMLTU, ...whiteBlackArtsMLTU] },
      `ルリグ${lrigsMLTU.length}枚をデッキ下に、白/黒アーツ${whiteBlackArtsMLTU.length}枚をルリグデッキに追加`));
  }
  // INHERIT_LRIG_TRASH_ABILITIES: ルリグトラッシュにあるルリグの起動能力を継承する（BattleScreen側処理）
  if (stub.id === 'INHERIT_LRIG_TRASH_ABILITIES') {
    return done(addLog(ctx, 'ルリグトラッシュにあるルリグの起動能力を継承'));
  }
  // FORCE_COLOR_BLACK: エナゾーン以外の領域にあるシグニは黒になる（collectFieldSigniExtraColorsで処理）
  if (stub.id === 'FORCE_COLOR_BLACK') {
    return done(addLog(ctx, 'エナゾーン以外のシグニは黒になる'));
  }
  // REORDER_LIFE_CLOTHS: ライフクロスを好きな枚数トラッシュに置き同数デッキ上から補充し並び替え
  if (stub.id === 'REORDER_LIFE_CLOTHS') {
    // INTERNAL_REORDER_LIFE_APPLY で枚数を受け取り処理
    const lifeCount = ctx.ownerState.life_cloth.length;
    if (lifeCount === 0) return done(addLog(ctx, 'ライフクロスが0枚のためスキップ'));
    // 0〜lifeCount枚の選択肢を提示
    const optsRLC = Array.from({ length: lifeCount + 1 }, (_, i) => ({
      id: `count_${i}`,
      label: i === 0 ? '並び替えなし（0枚）' : `${i}枚をデッキ上と入れ替え`,
      action: ({ type: 'STUB', id: 'INTERNAL_REORDER_LIFE_APPLY', value: i } as StubAction) as EffectAction,
      available: i === 0 || ctx.ownerState.deck.length >= i,
    }));
    return needsInteraction(addLog(ctx, `ライフクロスを何枚入れ替えますか？（デッキ${ctx.ownerState.deck.length}枚）`), {
      type: 'CHOOSE', count: 1, options: optsRLC,
    });
  }
  // INTERNAL_REORDER_LIFE_APPLY: N枚のライフをトラッシュに置き、デッキ上からN枚をライフに追加
  if (stub.id === 'INTERNAL_REORDER_LIFE_APPLY') {
    const n = typeof stub.value === 'number' ? stub.value : 0;
    if (n === 0) return done(addLog(ctx, 'ライフクロス入れ替えなし'));
    const actual = Math.min(n, ctx.ownerState.life_cloth.length, ctx.ownerState.deck.length);
    const toTrash = ctx.ownerState.life_cloth.slice(0, actual);
    const newLife = ctx.ownerState.life_cloth.slice(actual);
    const fromDeck = ctx.ownerState.deck.slice(0, actual);
    const newDeck = ctx.ownerState.deck.slice(actual);
    const newOwnerIRL: PlayerState = {
      ...ctx.ownerState,
      life_cloth: [...newLife, ...fromDeck],
      trash: [...ctx.ownerState.trash, ...toTrash],
      deck: newDeck,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerIRL, lastProcessedCards: fromDeck },
      `ライフクロス${actual}枚をトラッシュに置き、デッキ上${actual}枚をライフに追加`));
  }
  // FROZEN_LOSES_ABILITIES: 対戦相手の凍結状態のシグニは能力を失う（effectEngineで処理）
  if (stub.id === 'FROZEN_LOSES_ABILITIES') {
    return done(addLog(ctx, '凍結シグニは能力を失う'));
  }
  // RETURN_SELF_ARTS_TO_LRIG_DECK: 使用後の自身をルリグデッキに戻す。
  // アーツは lrig_trash、アシストルリグは左右いずれかのアシストルリグスタックにある。
  if (stub.id === 'RETURN_SELF_ARTS_TO_LRIG_DECK') {
    const srcRSA = ctx.sourceCardNum;
    if (srcRSA && ctx.ownerState.lrig_trash.includes(srcRSA)) {
      const newOwnerRSA = {
        ...ctx.ownerState,
        lrig_trash: ctx.ownerState.lrig_trash.filter(n => n !== srcRSA),
        lrig_deck: [...(ctx.ownerState.lrig_deck ?? []), srcRSA],
      };
      return done(addLog({ ...ctx, ownerState: newOwnerRSA }, `${ctx.cardMap.get(srcRSA)?.CardName ?? srcRSA}をルリグデッキに戻す`));
    }
    if (srcRSA) {
      const leftRSA = ctx.ownerState.field.assist_lrig_l ?? [];
      const rightRSA = ctx.ownerState.field.assist_lrig_r ?? [];
      const inLeftRSA = leftRSA.includes(srcRSA);
      const inRightRSA = rightRSA.includes(srcRSA);
      if (inLeftRSA || inRightRSA) {
        const nextLeftRSA = inLeftRSA ? leftRSA.filter(n => n !== srcRSA) : leftRSA;
        const nextRightRSA = inRightRSA ? rightRSA.filter(n => n !== srcRSA) : rightRSA;
        const newOwnerRSA = {
          ...ctx.ownerState,
          field: {
            ...ctx.ownerState.field,
            assist_lrig_l: nextLeftRSA,
            assist_lrig_r: nextRightRSA,
            // ダウン状態はスタック最上段の状態。自身を抜いた後に下のカードが残るなら維持し、
            // ゾーンが空になったときだけ初期化する。
            assist_lrig_l_down: nextLeftRSA.length > 0 ? ctx.ownerState.field.assist_lrig_l_down : false,
            assist_lrig_r_down: nextRightRSA.length > 0 ? ctx.ownerState.field.assist_lrig_r_down : false,
          },
          lrig_deck: [...(ctx.ownerState.lrig_deck ?? []), srcRSA],
        };
        return done(addLog({ ...ctx, ownerState: newOwnerRSA }, `${ctx.cardMap.get(srcRSA)?.CardName ?? srcRSA}をルリグデッキに戻す`));
      }
    }
    return done(addLog(ctx, 'ルリグデッキに戻す対象なし'));
  }
  // OPTIONAL_RETURN_TO_LRIG_DECK: 任意コストを支払ってルリグトラッシュからルリグをルリグデッキに戻す
  if (stub.id === 'OPTIONAL_RETURN_TO_LRIG_DECK') {
    const costColorsORL = stub.costColors ?? ['青'];
    const lrigInTrashORL = ctx.ownerState.lrig_trash.filter(cn => ctx.cardMap.get(cn)?.Type === 'ルリグ');
    if (lrigInTrashORL.length === 0) {
      return done(addLog(ctx, 'ルリグトラッシュにルリグなし→スキップ'));
    }
    const canAffordORL = canPayOptionalCost(costColorsORL, ctx.ownerState, ctx.cardMap, ctx.currentPhase);
    const payLabelORL = `発動する（${costColorsORL.map(formatCostSlot).join('')}）`;
    const payActionORL: StubAction = { type: 'STUB', id: 'INTERNAL_RETURN_LRIG_TO_DECK' };
    const noopORL: import('../types/effects').SequenceAction = { type: 'SEQUENCE', steps: [] };
    return needsInteraction(addLog(ctx, 'ルリグをルリグデッキに戻しますか？'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'pay',  label: payLabelORL, action: payActionORL as EffectAction, available: canAffordORL, costColors: costColorsORL },
        { id: 'skip', label: 'スキップ', action: noopORL as EffectAction, available: true },
      ],
    });
  }
  // INTERNAL_RETURN_LRIG_TO_DECK: ルリグトラッシュの最初のルリグをlrig_deckへ移動
  if (stub.id === 'INTERNAL_RETURN_LRIG_TO_DECK') {
    const lrigInTrashIRL = ctx.ownerState.lrig_trash.filter(cn => ctx.cardMap.get(cn)?.Type === 'ルリグ');
    if (lrigInTrashIRL.length === 0) {
      return done(addLog(ctx, 'ルリグトラッシュにルリグなし'));
    }
    const targetIRL = lrigInTrashIRL[0];
    const newLrigTrash = ctx.ownerState.lrig_trash.filter(cn => cn !== targetIRL);
    const newLrigDeck = [...(ctx.ownerState.lrig_deck ?? []), targetIRL];
    const newOwner = { ...ctx.ownerState, lrig_trash: newLrigTrash, lrig_deck: newLrigDeck };
    const cardName = ctx.cardMap.get(targetIRL)?.CardName ?? targetIRL;
    return done(addLog({ ...ctx, ownerState: newOwner, lastProcessedCards: [targetIRL] },
      `${cardName}をルリグデッキに戻した`));
  }
  // TRASH_AT_TURN_END: ターン終了時にlastProcessedCardsのシグニをフィールドからトラッシュに置く（WX02-005 ホワイト・ホープ）
  if (stub.id === 'TRASH_AT_TURN_END') {
    const targets = ctx.lastProcessedCards ?? [];
    if (targets.length === 0) return done(addLog(ctx, 'ターン終了時トラッシュ対象なし'));
    const existing = ctx.ownerState.turn_end_field_trash_targets ?? [];
    const newTargets = [...new Set([...existing, ...targets])];
    const newOwnerTATTE = { ...ctx.ownerState, turn_end_field_trash_targets: newTargets };
    return done(addLog({ ...ctx, ownerState: newOwnerTATTE },
      `ターン終了時にトラッシュ予定: ${targets.map(n => ctx.cardMap.get(n)?.CardName ?? n).join(', ')}`));
  }

  // RESOLVE_EXTRA_ATTACK_PHASE_START（§6.4 O-3）: 追加したアタックフェイズの開始時本文を1件取り出して実行する。
  // ⚠**取り出しと実行を同じハンドラで行う**＝collector は予約1件につき1エントリを積むので、
  //   ここで先頭から1件ずつ消化すれば複数予約でも取りこぼさない。
  if (stub.id === 'RESOLVE_EXTRA_ATTACK_PHASE_START') {
    const pendingREAPS = ctx.ownerState.pending_extra_attack_phase_start_effects ?? [];
    if (pendingREAPS.length === 0) return done(addLog(ctx, '追加アタックフェイズ開始時の効果なし'));
    const [headREAPS, ...restREAPS] = pendingREAPS;
    const ctxREAPS: ExecCtx = {
      ...ctx,
      ownerState: {
        ...ctx.ownerState,
        pending_extra_attack_phase_start_effects: restREAPS.length > 0 ? restREAPS : undefined,
      },
      ...reservedSource(ctx, headREAPS),
    };
    return exec(headREAPS.action, addLog(ctxREAPS, '追加したアタックフェイズの開始時の効果'));
  }

  // RESOLVE_NEXT_OPP_ATTACK_PHASE_EFFECT（§6.4 O-3）: 「次の対戦相手のアタックフェイズ開始時、〜」の本文を
  // 1件取り出して実行する。collector が予約1件につき1エントリを積むので、先頭から順に消化すれば取りこぼさない。
  if (stub.id === 'RESOLVE_NEXT_OPP_ATTACK_PHASE_EFFECT') {
    const pendingRN = ctx.ownerState.pending_next_opp_attack_phase_effects ?? [];
    if (pendingRN.length === 0) return done(addLog(ctx, '次の対戦相手のアタックフェイズ開始時の効果なし'));
    const [headRN, ...restRN] = pendingRN;
    const ctxRN: ExecCtx = {
      ...ctx,
      ownerState: {
        ...ctx.ownerState,
        pending_next_opp_attack_phase_effects: restRN.length > 0 ? restRN : undefined,
      },
      ...reservedSource(ctx, headRN),
    };
    return exec(headRN.action, addLog(ctxRN, '次の対戦相手のアタックフェイズ開始時の効果'));
  }

  // RESOLVE_OWN_TURN_END_EFFECT（§6.4 O-4）: 「次の**あなたの**ターン終了時、〜」の本文を1件取り出して実行する。
  if (stub.id === 'RESOLVE_OWN_TURN_END_EFFECT') {
    const pendingOT = ctx.ownerState.pending_own_turn_end_effects ?? [];
    if (pendingOT.length === 0) return done(addLog(ctx, 'あなたのターン終了時の予約効果なし'));
    const [headOT, ...restOT] = pendingOT;
    const ctxOT: ExecCtx = {
      ...ctx,
      ownerState: { ...ctx.ownerState, pending_own_turn_end_effects: restOT.length > 0 ? restOT : undefined },
      ...reservedSource(ctx, headOT),
    };
    return exec(headOT.action, addLog(ctxOT, 'あなたのターン終了時の予約効果'));
  }
  // RESOLVE_NEXT_OPP_TURN_END_EFFECT（§6.4 O-3）: 「次の対戦相手のターン終了時、〜」の本文を
  // 1件取り出して実行する（アタックフェイズ版と同型＝collector が予約1件につき1エントリを積む）。
  if (stub.id === 'RESOLVE_NEXT_OPP_TURN_END_EFFECT') {
    const pendingRT = ctx.ownerState.pending_next_opp_turn_end_effects ?? [];
    if (pendingRT.length === 0) return done(addLog(ctx, '次の対戦相手のターン終了時の効果なし'));
    const [headRT, ...restRT] = pendingRT;
    const ctxRT: ExecCtx = {
      ...ctx,
      ownerState: {
        ...ctx.ownerState,
        pending_next_opp_turn_end_effects: restRT.length > 0 ? restRT : undefined,
      },
      ...reservedSource(ctx, headRT),
    };
    return exec(headRT.action, addLog(ctxRT, '次の対戦相手のターン終了時の効果'));
  }

  // TRASH_ENERGY_AT_TURN_END: ターン終了時に lastProcessedCards を**エナゾーンから**トラッシュへ（SPK01-10）。
  // ⚠`ENERGY_CHARGE_FROM_DECK` は置いたカードを `lastProcessedCards` に残すので、そのまま予約に使える。
  if (stub.id === 'TRASH_ENERGY_AT_TURN_END') {
    const targetsTEATE = ctx.lastProcessedCards ?? [];
    if (targetsTEATE.length === 0) return done(addLog(ctx, 'ターン終了時エナトラッシュ対象なし'));
    const existingTEATE = ctx.ownerState.turn_end_energy_trash_targets ?? [];
    const newOwnerTEATE = {
      ...ctx.ownerState,
      turn_end_energy_trash_targets: [...new Set([...existingTEATE, ...targetsTEATE])],
    };
    return done(addLog({ ...ctx, ownerState: newOwnerTEATE },
      `ターン終了時にエナゾーンからトラッシュ予定: ${targetsTEATE.map(n => ctx.cardMap.get(n)?.CardName ?? n).join(', ')}`));
  }

  // DRAW_AT_TURN_END: このターン終了時にカードをN枚引く予約（場を離れても引く。WXK01-054/089）
  if (stub.id === 'DRAW_AT_TURN_END') {
    const nDATE = typeof stub.value === 'number' ? stub.value : 1;
    const newOwnerDATE = {
      ...ctx.ownerState,
      turn_end_draw_count: (ctx.ownerState.turn_end_draw_count ?? 0) + nDATE,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerDATE },
      `このターン終了時にカードを${nDATE}枚引く（予約）`));
  }

  // DECLARE_AND_MILL: effects.jsonではDECLARE_NUMBER+MILL(useDeclaredCount)に移行済み
  if (stub.id === 'DECLARE_AND_MILL') {
    return done(addLog(ctx, '宣言枚数ミル（effects.json側でDECLARE_NUMBER+MILLに移行済み）'));
  }

  // RETURN_ANGEL_SIGNI_TO_DECK: トラッシュから天使シグニ7枚をデッキ下に置く（WX06-001 タウィル＝フィーラ E2）
  if (stub.id === 'RETURN_ANGEL_SIGNI_TO_DECK') {
    const angelCards = ctx.ownerState.trash.filter(cn => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && (c?.CardClass?.includes('天使') || c?.Story?.includes('天使'));
    });
    if (angelCards.length < 7) {
      return done(addLog(ctx, `トラッシュの天使シグニが${angelCards.length}枚（7枚必要）→スキップ`));
    }
    const toReturn = angelCards.slice(0, 7);
    const newTrash = ctx.ownerState.trash.filter(cn => !toReturn.includes(cn));
    const newDeck = [...ctx.ownerState.deck, ...toReturn];
    const newOwner = { ...ctx.ownerState, trash: newTrash, deck: newDeck };
    return done(addLog({ ...ctx, ownerState: newOwner, lastProcessedCards: toReturn }, `天使シグニ${toReturn.length}枚をデッキ下に配置`));
  }

  // RETURN_UNIQUE_ANGEL_SIGNI_TO_DECK: トラッシュから名前の異なる天使シグニ7枚をデッキ下に置く（WX06-001 E3）
  if (stub.id === 'RETURN_UNIQUE_ANGEL_SIGNI_TO_DECK') {
    const angelCardsUA = ctx.ownerState.trash.filter(cn => {
      const c = ctx.cardMap.get(cn);
      return isSigniCard(c) && (c?.CardClass?.includes('天使') || c?.Story?.includes('天使'));
    });
    const seenNamesUA = new Set<string>();
    const uniqueUA = angelCardsUA.filter(cn => {
      const name = ctx.cardMap.get(cn)?.CardName ?? cn;
      if (seenNamesUA.has(name)) return false;
      seenNamesUA.add(name);
      return true;
    });
    if (uniqueUA.length < 7) {
      return done(addLog(ctx, `名前の異なる天使シグニが${uniqueUA.length}枚（7枚必要）→スキップ`));
    }
    const toReturnUA = uniqueUA.slice(0, 7);
    const newTrashUA = ctx.ownerState.trash.filter(cn => !toReturnUA.includes(cn));
    const newDeckUA = [...ctx.ownerState.deck, ...toReturnUA];
    const newOwnerUA = { ...ctx.ownerState, trash: newTrashUA, deck: newDeckUA };
    return done(addLog({ ...ctx, ownerState: newOwnerUA, lastProcessedCards: toReturnUA }, `名前の異なる天使シグニ${toReturnUA.length}枚をデッキ下に配置`));
  }

  // NEGATE_SPELL: コスト合計5以下のスペルを打ち消す（WX11-017 ブルー・パニッシュ）
  if (stub.id === 'NEGATE_SPELL') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, spell_negated_this_turn: true } },
      'スペル打ち消し（BattleScreen側でアーツ使用を無効化）'));
  }

  // GRANT_TURN_TRIGGER_3RD_DOWN: このターン植物シグニ3回目ダウン時トリガー付与（WX05-042 増武）
  if (stub.id === 'GRANT_TURN_TRIGGER_3RD_DOWN') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, turn_trigger_3rd_plant_down: true } },
      'このターン、植物シグニが3回目ダウンになったときの効果を付与'));
  }




  // DECLARE_NUMBER: 数字を宣言する（DECLARE_AND_MILLの分離STUBとして使用）
  // → execStub.tsではDECLARE_NUMBERが既に実装済み（docs/generated/STUBS.md ✅）のため不要

  // OPP_ENERGY_REDUCE_TO_N: 相手のエナをstub.value枚になるようにトラッシュ（WXK06-055 CHOOSE選択肢）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに内部変数名 `stub.value` とカード番号が漏れていた。
  // 表示: 対戦相手は、自分のエナゾーンにあるカードが指定の枚数になるように、エナゾーンからカードをトラッシュに置く
  if (stub.id === 'OPP_ENERGY_REDUCE_TO_N') {
    const target = typeof stub.value === 'number' ? stub.value : 6;
    const opp = ctx.otherState;
    if (opp.energy.length <= target) {
      return done(addLog(ctx, `相手エナ${opp.energy.length}枚≤${target}のため何もしない`));
    }
    // 🔴2026-12-23＝置く札は対戦相手が選ぶ・エナを守る効果にも従う（旧＝古い順に自動）。
    return exec({ type: 'EQUALIZE_ENERGY', targetCount: target, owner: 'opponent' } as EffectAction, ctx);
  }

  // BANISH_FACING_IF_SELF_POWER_GE_15000: アタック時、自パワー15000以上なら正面相手シグニをバニッシュ（WD17-009）
  if (stub.id === 'BANISH_FACING_IF_SELF_POWER_GE_15000') {
    const attackerNum = ctx.sourceCardNum;
    if (!attackerNum) return done(addLog(ctx, 'アタッカー不明'));
    const zoneIdx = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === attackerNum);
    if (zoneIdx < 0) return done(addLog(ctx, 'アタッカーゾーン不明'));
    const attackerPower = ctx.effectivePowers?.get(attackerNum)
      ?? parseInt(ctx.cardMap.get(attackerNum)?.Power ?? '0', 10);
    if (attackerPower < 15000) {
      return done(addLog(ctx, `自パワー${attackerPower}が15000未満のため不発`));
    }
    const oppStack = ctx.otherState.field.signi[zoneIdx];
    const oppTopNum = oppStack?.at(-1);
    if (!oppTopNum) return done(addLog(ctx, '正面に相手シグニなし'));
    const oppName = ctx.cardMap.get(oppTopNum)?.CardName ?? oppTopNum;
    const removedOpp = removeFromField(oppTopNum, ctx.otherState);
    const { state: withDest, log: destLog } = banishDestination(removedOpp, ctx.ownerState, oppTopNum, banishRedirectOpts(ctx, ctx.otherState, oppTopNum));
    return done(addLog({ ...ctx, otherState: withDest }, `${oppName}${destLog}（パワー15000以上アタック）`));
  }

  // SELF_TRASH_UNLESS_TRASH_OTHERS: 他の＜原子＞2体をトラッシュしないかぎり自分をトラッシュ（WXK10-039【出】）
  if (stub.id === 'SELF_TRASH_UNLESS_TRASH_OTHERS') {
    const selfNum = ctx.sourceCardNum;
    if (!selfNum) return done(addLog(ctx, '発動元不明'));
    const otherAtomCands: string[] = [];
    for (const stack of fieldSigniStacks(ctx.ownerState)) {
      const cn = stack?.at(-1);
      if (!cn || cn === selfNum) continue;
      const cls = ctx.ownerState.card_class_overrides?.[cn] ?? ctx.cardMap.get(cn)?.CardClass ?? '';
      if (cls.includes('原子')) otherAtomCands.push(cn);
    }
    const selfName = ctx.cardMap.get(selfNum)?.CardName ?? selfNum;
    if (otherAtomCands.length < 2) {
      const removed = removeFromField(selfNum, ctx.ownerState);
      const newOwner = { ...removed, trash: [...removed.trash, selfNum] };
      return done(addLog({ ...ctx, ownerState: newOwner },
        `${selfName}をトラッシュ（他の＜原子＞が${otherAtomCands.length}体のみ）`));
    }
    const selectOthers: StubAction = { type: 'STUB', id: 'INTERNAL_STUTO_SELECT_OTHERS' };
    const trashSelf: StubAction = { type: 'STUB', id: 'INTERNAL_STUTO_TRASH_SELF' };
    return needsInteraction(addLog(ctx, `${selfName}の【出】: 他の＜原子＞2体をトラッシュ or このシグニをトラッシュ`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'c0', label: '他の＜原子＞2体をトラッシュ', action: selectOthers as EffectAction, available: true },
        { id: 'c1', label: `${selfName}をトラッシュ`, action: trashSelf as EffectAction, available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_STUTO_SELECT_OTHERS') {
    const selfNum = ctx.sourceCardNum;
    const cands: string[] = [];
    for (const stack of fieldSigniStacks(ctx.ownerState)) {
      const cn = stack?.at(-1);
      if (!cn || cn === selfNum) continue;
      const cls = ctx.ownerState.card_class_overrides?.[cn] ?? ctx.cardMap.get(cn)?.CardClass ?? '';
      if (cls.includes('原子')) cands.push(cn);
    }
    if (cands.length < 2 && selfNum && fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === selfNum)) {
      const removed = removeFromField(selfNum, ctx.ownerState);
      const newOwner = { ...removed, trash: [...removed.trash, selfNum] };
      return done(addLog({ ...ctx, ownerState: newOwner },
        `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}をトラッシュ（＜原子＞2体不足）`));
    }
    return needsInteraction(ctx, {
      type: 'SELECT_TARGET',
      candidates: cands,
      count: 2,
      optional: false,
      targetScope: 'self_field',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_STUTO_TRASH_SELECTED' } as StubAction) as EffectAction,
    });
  }
  if (stub.id === 'INTERNAL_STUTO_TRASH_SELECTED') {
    const targets = ctx.lastProcessedCards ?? [];
    let st = ctx.ownerState;
    const names: string[] = [];
    for (const cn of targets) {
      if (fieldSigniStacks(st).some(s => s?.at(-1) === cn)) {
        const removed = removeFromField(cn, st);
        st = { ...removed, trash: [...removed.trash, cn] };
        names.push(ctx.cardMap.get(cn)?.CardName ?? cn);
      }
    }
    return done(addLog({ ...ctx, ownerState: st }, `${names.join('/')}をトラッシュ`));
  }
  if (stub.id === 'INTERNAL_STUTO_TRASH_SELF') {
    const selfNum = ctx.sourceCardNum;
    if (!selfNum) return done(addLog(ctx, '発動元不明'));
    if (!fieldSigniStacks(ctx.ownerState).some(s => s?.at(-1) === selfNum)) {
      return done(addLog(ctx, 'このシグニはフィールドにない'));
    }
    const removed = removeFromField(selfNum, ctx.ownerState);
    const newOwner = { ...removed, trash: [...removed.trash, selfNum] };
    return done(addLog({ ...ctx, ownerState: newOwner },
      `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}をトラッシュ`));
  }

  // OPP_PUNISHER_CHOICE: 相手が3択（手札2捨て/エナ3トラッシュ/シグニ1トラッシュ）を選ぶ（WXK05-001【出】）
  if (stub.id === 'OPP_PUNISHER_CHOICE') {
    const discard2: TrashAction = {
      type: 'TRASH',
      target: { type: 'HAND_CARD', owner: 'opponent', count: 2, blind: true },
    };
    const energyTrash3: TrashAction = {
      type: 'TRASH',
      target: { type: 'ENERGY_CARD', owner: 'opponent', count: 3 },
    };
    const signiTrash1: TrashAction = {
      type: 'TRASH',
      target: { type: 'SIGNI', owner: 'opponent', count: 1 },
    };
    const canDiscard2 = ctx.otherState.hand.length >= 2;
    const canEnergyTrash3 = ctx.otherState.energy.length >= 3;
    return needsInteraction(addLog(ctx, '相手：手札2枚捨てる/エナ3枚トラッシュ/シグニ1体トラッシュを選択'), {
      type: 'CHOOSE', count: 1,
      opponentResponds: true,
      options: [
        { id: 'c0', label: '手札を2枚捨てる', action: discard2 as EffectAction, available: canDiscard2 },
        { id: 'c1', label: 'エナ3枚をトラッシュ', action: energyTrash3 as EffectAction, available: canEnergyTrash3 },
        { id: 'c2', label: '自シグニ1体をトラッシュ', action: signiTrash1 as EffectAction, available: true },
      ],
    });
  }

  // BANISH_IF_DISCARDED_3_THIS_TURN: このターン手札3枚以上捨てていればバニッシュ+相手エナトラッシュ（WXK03-021 ON_ATTACK_PHASE_START）
  if (stub.id === 'BANISH_IF_DISCARDED_3_THIS_TURN') {
    const count = ctx.ownerState.turn_hand_discarded_count ?? 0;
    if (count < 3) {
      return done(addLog(ctx, `手札捨て${count}枚（3枚未満のため不発）`));
    }
    const oppCands = dropShadowedTargets(fieldSigniStacks(ctx.otherState).filter(s => s?.at(-1)).map(s => s!.at(-1)!), 'opp_field', ctx);
    if (oppCands.length === 0) {
      return done(addLog(ctx, `手札${count}枚捨て済み → 相手シグニなし`));
    }
    const banishNext: StubAction = { type: 'STUB', id: 'INTERNAL_BIDC_BANISH' };
    return needsInteraction(
      addLog(ctx, `手札${count}枚捨て済み → 相手シグニ1体バニッシュ`),
      {
        type: 'SELECT_TARGET', candidates: oppCands, count: 1, optional: false,
        targetScope: 'opp_field' as TargetScope,
        thenAction: banishNext as EffectAction,
      },
    );
  }
  if (stub.id === 'INTERNAL_BIDC_BANISH') {
    const targetNum = (ctx.lastProcessedCards ?? [])[0];
    if (!targetNum) return done(addLog(ctx, '対象なし'));
    const targetName = ctx.cardMap.get(targetNum)?.CardName ?? targetNum;
    const removed = removeFromField(targetNum, ctx.otherState);
    const { state: withDest, log: destLog } = banishDestination(removed, ctx.ownerState, targetNum, banishRedirectOpts(ctx, ctx.otherState, targetNum));
    const oppEnergyCands = ctx.otherState.energy;
    if (oppEnergyCands.length === 0) {
      return done(addLog({ ...ctx, otherState: withDest }, `${targetName}${destLog}（相手エナなし）`));
    }
    const energyNext: StubAction = { type: 'STUB', id: 'INTERNAL_BIDC_ENERGY' };
    return needsInteraction(
      addLog({ ...ctx, otherState: withDest }, `${targetName}${destLog} → 相手エナ1枚をトラッシュ`),
      {
        type: 'SELECT_TARGET', candidates: oppEnergyCands, count: 1, optional: false,
        targetScope: 'opp_energy' as TargetScope,
        thenAction: energyNext as EffectAction,
      },
    );
  }
  if (stub.id === 'INTERNAL_BIDC_ENERGY') {
    const energyNum = (ctx.lastProcessedCards ?? [])[0];
    if (!energyNum) return done(addLog(ctx, '対象なし'));
    const energyName = ctx.cardMap.get(energyNum)?.CardName ?? energyNum;
    const newOther = {
      ...ctx.otherState,
      energy: ctx.otherState.energy.filter(cn => cn !== energyNum),
      trash: [...ctx.otherState.trash, energyNum],
    };
    return done(addLog({ ...ctx, otherState: newOther }, `${energyName}をエナからトラッシュへ`));
  }

  // OPP_LRIG_LOSE_ABILITY: 相手ターンの場合、ターン終了時まで相手センタールリグは能力を失う（WX20-003）
  // カットインが未実装のため自ターンに発動することはないが、構造上は otherState にフラグをセット
  if (stub.id === 'OPP_LRIG_LOSE_ABILITY') {
    const lrigTopId = ctx.otherState.field.lrig?.at(-1);
    if (lrigTopId && ctx.otherEffectImmuneNums?.has(lrigTopId)) {
      return done(addLog(ctx, 'センタールリグは効果を受けない（能力消失無効）'));
    }
    const newOther = { ...ctx.otherState, lrig_abilities_disabled: true };
    return done(addLog({ ...ctx, otherState: newOther }, '相手センタールリグはターン終了時まで能力を失う'));
  }

  // SELF_LRIG_LOSE_ABILITY（§6.4 O-10・続き509）＝「あなたの（赤の）センタールリグ１体を対象とし、
  // ターン終了時まで、それは能力を失い『…』を得る」（`WXK08-002-E1` の選択肢③）。
  // 上の `OPP_LRIG_LOSE_ABILITY` の**自分側**版（フラグは同じ `lrig_abilities_disabled`）。
  // 🔑**同時に得る能力は消えない**＝`GRANT_EFFECT{target:LRIG}` は `granted_effects[<ルリグ instId>]` へ入り
  //   BattleScreen の augmented `effectsMap` 経由で読まれる。`lrig_abilities_disabled` が落とすのは
  //   `grantedStoreWatchers`（`lrig_granted_auto_effects` 系）と CONTINUOUS の走査であって、この経路ではない。
  //   ⚠つまり**付与に `GRANT_LRIG_ABILITY` を使うと自分で消してしまう**（原文は「失い、得る」＝得た側は残る）。
  // SET_STORED_BASE_LEVEL（§6.4 O-10・続き509）＝「ターン終了時まで、**それ**の基本レベルをNにする」。
  // 直前に処理／固定したカード（`storedTargetCards` → `lastProcessedCards` の順）へ
  // `attack_phase_level_overrides` を書く。読み手は `applyContinuousBaseLevelOverride`（cardMap 上書き）1本。
  // ⚠既存の `SET_BASE_LEVEL{until:'END_OF_TURN'}` は **`ctx.sourceCardNum` 固定**で「それ」を指せない。
  // 表示: この方法で対象にしたシグニの基本レベルを記録して参照する
  if (stub.id === 'SET_STORED_BASE_LEVEL') {
    const targetsSSBL = (ctx.storedTargetCards?.length ? ctx.storedTargetCards : ctx.lastProcessedCards) ?? [];
    if (targetsSSBL.length === 0) return done(addLog(ctx, '基本レベル変更：対象が確定していない'));
    const lvSSBL = typeof stub.value === 'number' ? stub.value : 1;
    const ovSSBL = { ...(ctx.ownerState.attack_phase_level_overrides ?? {}) };
    for (const cn of targetsSSBL) ovSSBL[cn] = lvSSBL;
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, attack_phase_level_overrides: ovSSBL } },
      `${targetsSSBL.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? cn).join('・')}の基本レベルを${lvSSBL}に変更（ターン終了時まで）`));
  }
  // RETURN_TO_HAND_AT_TURN_END（§6.4 O-10・続き509）＝「ターン終了時、それを場から手札に戻す」。
  // 予約だけを積み、解決は `screens/battle/phase/turnEndHandReturn.ts` の funnel（ターン終了2経路で同じ関数）。
  // 表示: ターン終了時、それを場から手札に戻す
  if (stub.id === 'RETURN_TO_HAND_AT_TURN_END') {
    const targetsRTH = (ctx.storedTargetCards?.length ? ctx.storedTargetCards : ctx.lastProcessedCards) ?? [];
    if (targetsRTH.length === 0) return done(addLog(ctx, 'ターン終了時の手札戻し：対象が確定していない'));
    const existingRTH = ctx.ownerState.turn_end_return_to_hand ?? [];
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState,
      turn_end_return_to_hand: [...new Set([...existingRTH, ...targetsRTH])],
    } }, `ターン終了時に${targetsRTH.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? cn).join('・')}を手札に戻す（予約）`));
  }
  // SELF_SIGNI_ATTACK_NEGATE_IMMUNITY（§6.4 O-10・続き510）＝
  // 「このターン、あなたの効果によってシグニのアタックは無効にならない」（`WX24-P4-016-E3`）。
  // ⚠**利得側の効果**（自分の足枷を外す）なので、落ちていても盤面は壊れず「使ってもデメリットが消えない」
  //   という**過少実行**として現れる＝A群にも映らない型（だからこそ計器へ載せて実装する）。
  // BLOCK_COLORLESS_ENERGY_PAY（§6.4 O-10・続き512）＝
  // 「対戦相手はこのアタックフェイズの間、**無色のカードで**エナコストを支払えず」（`WXK07-001-E1` の引用【自】）。
  // ⚠**制限を受ける側（＝対戦相手）の state** に載せる＝支払い可否 funnel
  //   （`canAffordGrowCost` / `canAffordWithExtraCost` の `banColorlessPay`）が払う側の state から読む。
  // CHECK_ZONE_FLIP_FREE_GROW（§6.4 O-10・続き515・`WXDi-P16-001A`）＝
  // 「このターンにあなたのセンタールリグがグロウしていない場合、チェックゾーンにあるこのカードを裏返し、
  //  あなたのセンタールリグはこの《扉の俯瞰者　ウトゥルス》にグロウコストを支払わずにグロウする。」
  // 🔑**engine では条件判定と予約だけ**＝実際のグロウは BattleScreen が `executeGrow`（正規経路）で行う。
  //   ここで `field.lrig` へ直接 push すると**グロウ時トリガー（【出】）・リミット再計算・コイン獲得が
  //   丸ごと落ちる**（GROW_FREE が「BattleScreen 処理」なのと同じ理由）。
  // ⚠裏面 CardNum は**ペイロードから読む**（原文の再パースをしない規約）。
  // 表示: チェックゾーンにあるこのカードを裏返し、コストを支払わずにグロウする
  if (stub.id === 'CHECK_ZONE_FLIP_FREE_GROW') {
    if (ctx.ownerState.lrig_grew_this_turn) {
      return done(addLog(ctx, 'このターンに既にグロウしているため何も起きない'));
    }
    // ⚠原文にあるのは**カード名**なので `cardMap` から CardNum を解決する（Type='ルリグ' で絞る）。
    //   見つからなければ**何もしない**＝壊れたルリグへグロウさせない（過少側に倒す）。
    const flipName = typeof stub.value === 'string' ? stub.value : undefined;
    if (!flipName) return done(addLog(ctx, 'グロウ先（裏面）が指定されていない'));
    const flipTo = [...ctx.cardMap.entries()]
      .find(([, c]) => c.Type === 'ルリグ' && c.CardName === flipName)?.[0];
    if (!flipTo) return done(addLog(ctx, `グロウ先《${flipName}》がカードデータに無い`));
    // 公式FAQ＝グロウの条件（レベル・ルリグタイプ）を満たさなければグロウできず、使い終わったピースとして除外される。
    if (!canFlipGrowTo(ctx.ownerState, flipTo, ctx.cardMap, ctx.effectsMap ?? new Map())) {
      return done(addLog(ctx, `グロウの条件を満たさないため、${flipName}へグロウできない`));
    }
    // ⚠**このカード自身は使い終わった置き場（除外）に残さない**＝裏返してルリグになる。
    const selfIdCZ = ctx.sourceCardNum;
    const lrigTrashCZ = selfIdCZ
      ? ctx.ownerState.lrig_trash.filter(n => n !== selfIdCZ)
      : ctx.ownerState.lrig_trash;
    // 🔴2026-10-24＝**裏返しても同じ個体**＝個体番号はそのまま（`WXDi-P16-001A#g1`）で、`card_identity_overrides` で裏面として扱う
    //   （夢限 -Q- → -A- と同じ規約）。旧＝予約に素のカード番号（`WXDi-P16-001B`）を入れていた＝個体番号の無いカードが
    //   ルリグゾーンに現れ、ピースの個体は消えた（自己対戦の `NEW`）。⚠効果元が分からなければ従来どおり素の番号（過少側）。
    const flipInstCZ = selfIdCZ ?? flipTo;
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState, lrig_trash: lrigTrashCZ, excluded: ctx.ownerState.excluded?.filter(n => n !== selfIdCZ), pending_flip_grow_card: flipInstCZ,
      ...(selfIdCZ ? { card_identity_overrides: { ...(ctx.ownerState.card_identity_overrides ?? {}), [selfIdCZ]: flipTo } } : {}),
    } }, `チェックゾーンのこのカードを裏返し、${flipName}へグロウする（コスト不要）`));
  }
  // COUNTER_TEAM_PIECE_AND_EXILE（§6.4 O-10・続き518・`WXDi-P05-006-E1` の選択肢①）＝
  // 「【使用条件】【チーム】を持つ対戦相手のピース１枚を対象とし、それの効果を打ち消す。
  //  この方法で打ち消されたピースはゲームから除外される。」
  // 🔑**対象はいま使用中のピース1枚だけ**（応答窓が開いている＝その1枚しか候補が無い）＝
  //   ここでは「打ち消した」フラグだけを**ピースを使った側**（`otherState`）に立て、
  //   実際の除外と解決スキップは窓を閉じる `resolvePendingPiece` が行う（窓の id を知っているのはそちら）。
  // 表示: 【使用条件】【チーム】を持つ対戦相手のピース1枚を対象とし、それの効果を打ち消す（打ち消されたピースはゲームから除外される）
  if (stub.id === 'COUNTER_TEAM_PIECE_AND_EXILE') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, piece_use_countered: true } },
      '対戦相手のピースの効果を打ち消す（ゲームから除外）'));
  }
  // BLOCK_COLORLESS_ENERGY_PAY: このアタックフェイズの間、対戦相手は無色のカードでエナコストを支払えない
  if (stub.id === 'BLOCK_COLORLESS_ENERGY_PAY') {
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, cannot_pay_colorless_this_attack_phase: true } },
      '対戦相手はこのアタックフェイズの間、無色のカードでエナコストを支払えない'));
  }
  // SELF_SIGNI_ATTACK_NEGATE_IMMUNITY: このターン、あなたの効果によってシグニのアタックは無効にならない
  if (stub.id === 'SELF_SIGNI_ATTACK_NEGATE_IMMUNITY') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, own_effects_cannot_negate_signi_attack_this_turn: true } },
      'このターン、あなたの効果によってシグニのアタックは無効にならない'));
  }
  // SELF_LRIG_LOSE_ABILITY: ターン終了時まで、あなたのセンタールリグは能力を失う
  if (stub.id === 'SELF_LRIG_LOSE_ABILITY') {
    const lrigTopSLLA = ctx.ownerState.field.lrig?.at(-1);
    if (!lrigTopSLLA) return done(addLog(ctx, 'センタールリグがいない（能力喪失なし）'));
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, lrig_abilities_disabled: true } },
      `${cardOf(ctx.cardMap, lrigTopSLLA)?.CardName ?? lrigTopSLLA}はターン終了時まで能力を失う`));
  }

  // LIFE_CLOTH_LOOK_TRASH_REFILL: 全ライフクロスを見て好きな枚数トラッシュ→同数デッキ上から補充（WX05-010）
  if (stub.id === 'LIFE_CLOTH_LOOK_TRASH_REFILL') {
    const lifeCloth = ctx.ownerState.life_cloth;
    if (lifeCloth.length === 0) return done(addLog(ctx, 'ライフクロスなし'));
    const trashStub: StubAction = { type: 'STUB', id: 'INTERNAL_LCLTR_TRASH' };
    return needsInteraction(
      addLog(ctx, `全ライフクロス${lifeCloth.length}枚 → 好きな枚数をトラッシュに置く（任意）`),
      {
        type: 'SELECT_TARGET',
        candidates: lifeCloth,
        count: lifeCloth.length,
        optional: true,
        targetScope: 'self_field' as TargetScope,
        thenAction: trashStub as EffectAction,
      },
    );
  }
  if (stub.id === 'INTERNAL_LCLTR_TRASH') {
    const selected = ctx.lastProcessedCards ?? [];
    const trashCount = selected.length;
    if (trashCount === 0) return done(addLog(ctx, 'ライフクロスをトラッシュしなかった'));
    const newLife = ctx.ownerState.life_cloth.filter(cn => !selected.includes(cn));
    const took = ctx.ownerState.deck.slice(0, trashCount);
    const newDeck = ctx.ownerState.deck.slice(trashCount);
    const newOwner = {
      ...ctx.ownerState,
      life_cloth: [...newLife, ...took],
      deck: newDeck,
      trash: [...ctx.ownerState.trash, ...selected],
    };
    return done(addLog({ ...ctx, ownerState: newOwner },
      `ライフクロス${trashCount}枚トラッシュ→デッキ上から${took.length}枚補充`));
  }

  // LRIG_TRASH_TO_UNDER_AND_RETURN_ARTS: ルリグトラッシュの全ルリグをこのカードの下に、アーツをルリグデッキへ（WX05-001, WXEX2-84）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルにカード番号 `WX05-001, WXEX2-84` が漏れていた。
  // 表示: あなたのルリグトラッシュからすべてのルリグをこのカードの下に置き、対象のアーツをルリグデッキに加える
  if (stub.id === 'LRIG_TRASH_TO_UNDER_AND_RETURN_ARTS') {
    const lrigTrash = ctx.ownerState.lrig_trash ?? [];
    const lrigNums = lrigTrash.filter(cn => ctx.cardMap.get(cn)?.Type === 'ルリグ');
    // 🆕§5.3 `O-208`＝`skipArtsReturn` を立てた形はアーツに触らない（後続の
    //   `TRASH{LRIG_TRASH_CARD → lrig_deck}` が「対象の2枚まで」を選択つきで処理する）。
    //   🔴既定はアーツを**全部**戻すので、原文が枚数を切っているカードでは過剰実行になる。
    const artsNums = stub.skipArtsReturn ? [] : lrigTrash.filter(cn => ctx.cardMap.get(cn)?.Type === 'アーツ');
    if (lrigNums.length === 0 && artsNums.length === 0) {
      return done(addLog(ctx, 'ルリグトラッシュにルリグ/アーツなし'));
    }
    const newLrigTrash = lrigTrash.filter(cn =>
      cn !== undefined && !lrigNums.includes(cn) && !artsNums.includes(cn),
    );
    const newLrig = [...lrigNums, ...ctx.ownerState.field.lrig];
    const newLrigDeck = [...artsNums, ...(ctx.ownerState.lrig_deck ?? [])];
    const newOwner = {
      ...ctx.ownerState,
      lrig_trash: newLrigTrash,
      lrig_deck: newLrigDeck,
      field: { ...ctx.ownerState.field, lrig: newLrig },
    };
    const lrigNames = lrigNums.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('/');
    return done(addLog({ ...ctx, ownerState: newOwner },
      `ルリグ${lrigNums.length}体(${lrigNames})を下に、アーツ${artsNums.length}枚をルリグデッキへ`));
  }


  // TRASH_UNDER_SPELLS_POWER_MINUS: このシグニの下スペルを任意枚数トラッシュ→相手シグニに-5000×枚数（WXDi-P10-040）
  if (stub.id === 'TRASH_UNDER_SPELLS_POWER_MINUS') {
    const selfNum = ctx.sourceCardNum;
    if (!selfNum) return done(addLog(ctx, '発動元不明'));
    const zoneStack = fieldSigniStacks(ctx.ownerState).find(s => s?.at(-1) === selfNum);
    if (!zoneStack || zoneStack.length <= 1) {
      return done(addLog(ctx, `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}: 下にスペルなし`));
    }
    const underSpells = zoneStack.slice(0, -1).filter(cn => {
      const card = ctx.cardMap.get(cn);
      return card?.Type?.includes('スペル') || card?.Type?.includes('spell');
    });
    if (underSpells.length === 0) {
      return done(addLog(ctx, `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}: 下にスペルなし`));
    }
    const trashStub: StubAction = { type: 'STUB', id: 'INTERNAL_TUSP_TRASH' };
    return needsInteraction(
      addLog(ctx, `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}の下のスペルを好きな枚数トラッシュ`),
      {
        type: 'SELECT_TARGET',
        candidates: underSpells,
        count: underSpells.length,
        optional: true,
        targetScope: 'self_field' as TargetScope,
        thenAction: trashStub as EffectAction,
      },
    );
  }
  if (stub.id === 'INTERNAL_TUSP_TRASH') {
    const selectedSpells = ctx.lastProcessedCards ?? [];
    const trashCount = selectedSpells.length;
    const newSigni = ctx.ownerState.field.signi.map(stack => {
      if (!stack) return null;
      const filtered = stack.filter(cn => !selectedSpells.includes(cn));
      return filtered.length > 0 ? filtered : null;
    }) as (string[] | null)[];
    const newOwner = {
      ...ctx.ownerState,
      field: { ...ctx.ownerState.field, signi: newSigni },
      trash: [...ctx.ownerState.trash, ...selectedSpells],
    };
    if (trashCount === 0) return done(addLog({ ...ctx, ownerState: newOwner }, 'スペルをトラッシュしなかった'));
    const spellNames = selectedSpells.map(cn => ctx.cardMap.get(cn)?.CardName ?? cn).join('/');
    const oppCands = dropShadowedTargets(fieldSigniStacks(ctx.otherState).filter(s => s?.at(-1)).map(s => s!.at(-1)!), 'opp_field', ctx);
    if (oppCands.length === 0) {
      return done(addLog({ ...ctx, ownerState: newOwner }, `${spellNames}をトラッシュ（相手シグニなし）`));
    }
    const applyStub: StubAction = { type: 'STUB', id: 'INTERNAL_TUSP_APPLY', value: trashCount };
    return needsInteraction(
      addLog({ ...ctx, ownerState: newOwner }, `${spellNames}をトラッシュ → 相手シグニ選択（-${trashCount * 5000}）`),
      {
        type: 'SELECT_TARGET',
        candidates: oppCands,
        count: 1,
        optional: false,
        targetScope: 'opp_field' as TargetScope,
        thenAction: applyStub as EffectAction,
      },
    );
  }
  if (stub.id === 'INTERNAL_TUSP_APPLY') {
    const targetNum = (ctx.lastProcessedCards ?? [])[0];
    const trashCount = typeof stub.value === 'number' ? stub.value : 0;
    if (!targetNum || trashCount === 0) return done(addLog(ctx, '対象または枚数なし'));
    const delta = -(trashCount * 5000);
    const newOther = {
      ...ctx.otherState,
      temp_power_mods: [...(ctx.otherState.temp_power_mods ?? []), { cardNum: targetNum, delta }],
    };
    const targetName = ctx.cardMap.get(targetNum)?.CardName ?? targetNum;
    return done(addLog({ ...ctx, otherState: newOther },
      `${targetName}にパワー${delta}（スペル${trashCount}枚トラッシュ）`));
  }

  // GAIN_LRIG_BARRIER: 【ルリグバリア】を得る（フリーゾーンにトークンとして設置。ルリグアタック1回を無効）
  if (stub.id === 'GAIN_LRIG_BARRIER') {
    const countGLB = (stub as { count?: number }).count ?? 1;
    const fzGLB = addBarrierTokens(ctx.ownerState.field.free_zone, LRIG_BARRIER_CARD, countGLB, ctx.otherState);
    const newOwnerGLB: PlayerState = { ...ctx.ownerState, field: { ...ctx.ownerState.field, free_zone: fzGLB } };
    return done(addLog({ ...ctx, ownerState: newOwnerGLB },
      `【ルリグバリア】+${countGLB}（フリーゾーンに設置）`));
  }

  // GAIN_SIGNI_BARRIER: 【シグニバリア】を得る（フリーゾーンにトークンとして設置。相手シグニからのダメージ1回を無効）
  if (stub.id === 'GAIN_SIGNI_BARRIER') {
    const countGSB = (stub as { count?: number }).count ?? 1;
    const fzGSB = addBarrierTokens(ctx.ownerState.field.free_zone, SIGNI_BARRIER_CARD, countGSB, ctx.otherState);
    const newOwnerGSB: PlayerState = { ...ctx.ownerState, field: { ...ctx.ownerState.field, free_zone: fzGSB } };
    return done(addLog({ ...ctx, ownerState: newOwnerGSB },
      `【シグニバリア】+${countGSB}（フリーゾーンに設置）`));
  }

  // 🆕TREAT_SELF_AS_RESONA: 「あなたの効果１つによってこのシグニを参照する場合、レゾナとしても扱う」
  //   （§5.3 `O-203`・`WX25-P2-052-E2`）。参照側（`fieldCandidates`）が `Type` を差し替えて読む。
  // 🔑**「としても」＝シグニでもある**＝`matchesFilter` は `Type==='レゾナ'` を `cardType:'シグニ'` にも
  //   一致させる（非対称の緩和が既存）ので、差し替えるだけで両方に当たる。
  // 🆕2026-12-22（§5.3 `O-605`）＝シグニが**得る**能力＝付与の表へ（旧＝専用の一覧＝能力を失っても効き続けた）。
  if (stub.id === 'TREAT_SELF_AS_RESONA') {
    if (!ctx.sourceCardNum) return done(addLog(ctx, 'レゾナとしても扱う（効果元不明のため適用なし）'));
    return done(addLog({ ...ctx, ownerState: withGrantedEffect(ctx.ownerState, [ctx.sourceCardNum],
      gainedStub(`${ctx.sourceEffectId ?? ''}-GAINED`, { type: 'STUB', id: 'TREATED_AS_RESONA' }), 'granted_effects_until_opp_turn') }, `${cardOf(ctx.cardMap, ctx.sourceCardNum)?.CardName ?? ctx.sourceCardNum}はレゾナとしても扱われる`));
  }

  // LOSE_SIGNI_BARRIER / LOSE_LRIG_BARRIER: 対戦相手は【○バリア】Nつを失う
  // （相手フリーゾーンのバリアトークンを取り除く。WX24-P1-043 の引用付与内側【自】）
  if (stub.id === 'LOSE_SIGNI_BARRIER' || stub.id === 'LOSE_LRIG_BARRIER') {
    const kindLB = stub.id === 'LOSE_SIGNI_BARRIER' ? SIGNI_BARRIER_CARD : LRIG_BARRIER_CARD;
    const labelLB = stub.id === 'LOSE_SIGNI_BARRIER' ? 'シグニバリア' : 'ルリグバリア';
    const countLB = (stub as { count?: number }).count ?? 1;
    const fzLB = [...(ctx.otherState.field.free_zone ?? [])];
    let removedLB = 0;
    for (let i = fzLB.length - 1; i >= 0 && removedLB < countLB; i--) {
      const base = fzLB[i].includes('#') ? fzLB[i].slice(0, fzLB[i].indexOf('#')) : fzLB[i];
      if (base === kindLB) { fzLB.splice(i, 1); removedLB++; }
    }
    if (removedLB === 0) return done(addLog(ctx, `対戦相手に【${labelLB}】がない（失うものなし）`));
    const newOtherLB: PlayerState = { ...ctx.otherState, field: { ...ctx.otherState.field, free_zone: fzLB } };
    return done(addLog({ ...ctx, otherState: newOtherLB },
      `対戦相手は【${labelLB}】${removedLB}つを失った`));
  }

  // EVDIVA_PER_LRIG_COLOR: WX25-P3-050 エビディバ!!!!! 場の色別ルリグ数ぶんに各効果を行う。
  // 白=【ルリグバリア】/青=ドロー3/緑=エナチャージ3/黒=相手デッキ10トラッシュ（決定的）。
  // 赤=対象選択を伴うバニッシュのため未実装（ログのみ）。
  if (stub.id === 'EVDIVA_PER_LRIG_COLOR') {
    const sEPLC = ctx.ownerState;
    const lrigNumsEPLC = [
      sEPLC.field.lrig.at(-1),
      sEPLC.field.assist_lrig_l?.at(-1),
      sEPLC.field.assist_lrig_r?.at(-1),
    ].filter((n): n is string => !!n);
    const colorCntEPLC = (col: string) =>
      lrigNumsEPLC.filter(n => (ctx.cardMap.get(n)?.Color ?? '').includes(col)).length;
    const whiteEPLC = colorCntEPLC('白'), redEPLC = colorCntEPLC('赤'), blueEPLC = colorCntEPLC('青'),
          greenEPLC = colorCntEPLC('緑'), blackEPLC = colorCntEPLC('黒');

    let ownEPLC: PlayerState = { ...sEPLC, field: { ...sEPLC.field } };
    let othEPLC: PlayerState = ctx.otherState;
    const logsEPLC: string[] = [];

    if (whiteEPLC > 0) {
      ownEPLC = { ...ownEPLC, field: { ...ownEPLC.field, free_zone: addBarrierTokens(ownEPLC.field.free_zone, LRIG_BARRIER_CARD, whiteEPLC, ctx.otherState) } };
      logsEPLC.push(`白ルリグ${whiteEPLC}体→【ルリグバリア】+${whiteEPLC}`);
    }
    if (blueEPLC > 0) {
      const dEPLC = blueEPLC * 3;
      const drawnEPLC = ownEPLC.deck.slice(0, dEPLC);
      ownEPLC = { ...ownEPLC, deck: ownEPLC.deck.slice(dEPLC), hand: [...ownEPLC.hand, ...drawnEPLC] };
      logsEPLC.push(`青ルリグ${blueEPLC}体→${drawnEPLC.length}枚ドロー`);
    }
    if (greenEPLC > 0) {
      const cEPLC = greenEPLC * 3;
      const chargedEPLC = ownEPLC.deck.slice(0, cEPLC);
      ownEPLC = { ...ownEPLC, deck: ownEPLC.deck.slice(cEPLC), energy: [...ownEPLC.energy, ...chargedEPLC] };
      logsEPLC.push(`緑ルリグ${greenEPLC}体→エナチャージ${chargedEPLC.length}`);
    }
    if (blackEPLC > 0) {
      const mEPLC = blackEPLC * 10;
      const milledEPLC = othEPLC.deck.slice(0, mEPLC);
      othEPLC = { ...othEPLC, deck: othEPLC.deck.slice(mEPLC), trash: [...othEPLC.trash, ...milledEPLC] };
      logsEPLC.push(`黒ルリグ${blackEPLC}体→相手デッキ${milledEPLC.length}枚トラッシュ`);
    }
    if (logsEPLC.length === 0 && redEPLC === 0) logsEPLC.push('対象の色のルリグなし');

    const afterCtxEPLC = { ...ctx, ownerState: ownEPLC, otherState: othEPLC };
    if (redEPLC > 0) {
      // 赤：相手シグニ2体まで選択→パワー合計12000以下ならバニッシュ
      // 赤2体以上の場合は1回目の選択のみ実施（2回目以降は相手シグニが残っていれば近似）
      const oppSigsEPLC = dropShadowedTargets(fieldSigniStacks(othEPLC).flatMap(z => z?.at(-1) ? [z.at(-1)!] : []), 'opp_field', afterCtxEPLC);
      const loggedCtxEPLC = logsEPLC.length > 0
        ? addLog(afterCtxEPLC, logsEPLC.join(' / '))
        : afterCtxEPLC;
      if (oppSigsEPLC.length === 0) {
        return done(addLog(loggedCtxEPLC, `赤ルリグ${redEPLC}体→相手シグニなし`));
      }
      const redSuffix = redEPLC > 1 ? `（${redEPLC}回分）` : '';
      return needsInteraction(
        addLog(loggedCtxEPLC, `赤ルリグ${redEPLC}体→相手シグニ2体まで選択${redSuffix}`),
        {
          type: 'SELECT_TARGET', candidates: oppSigsEPLC,
          count: Math.min(2, oppSigsEPLC.length), optional: true,
          targetScope: 'opp_field' as TargetScope,
          thenAction: { type: 'STUB', id: 'INTERNAL_EVDIVA_RED_BANISH' } as EffectAction,
        },
      );
    }
    return done(addLog(afterCtxEPLC, logsEPLC.join(' / ')));
  }

  // INTERNAL_EVDIVA_RED_BANISH: 選択したシグニのパワー合計が12000以下ならバニッシュ（エビディバ赤効果）
  if (stub.id === 'INTERNAL_EVDIVA_RED_BANISH') {
    const targetsIERB = ctx.lastProcessedCards ?? [];
    if (targetsIERB.length === 0) return done(addLog(ctx, '対象なし'));
    const totalPowerIERB = targetsIERB.reduce((sum, n) => {
      const p = ctx.effectivePowers?.get(n) ?? parseInt(ctx.cardMap.get(n)?.Power ?? '0', 10);
      return sum + (isNaN(p) ? 0 : p);
    }, 0);
    if (totalPowerIERB > 12000) {
      return done(addLog(ctx, `パワー合計${totalPowerIERB}>12000のためバニッシュ不発`));
    }
    let cIERB = ctx;
    for (const t of targetsIERB) {
      const removedIERB = removeFromField(t, cIERB.otherState);
      const { state: withDestIERB } = banishDestination(removedIERB, cIERB.ownerState, t, banishRedirectOpts(cIERB, cIERB.otherState, t));
      cIERB = { ...cIERB, otherState: withDestIERB };
    }
    const namesIERB = targetsIERB.map(n => ctx.cardMap.get(n)?.CardName ?? n).join('・');
    return done(addLog(cIERB, `パワー合計${totalPowerIERB}≤12000 → ${namesIERB}をバニッシュ`));
  }

  // GRANT_PRIOKE_PENDING_ATTACK_TRASH: FUTURE SESSION③ 次のAPS時にプリオケシグニへ能力付与をフラグとして予約
  if (stub.id === 'GRANT_PRIOKE_PENDING_ATTACK_TRASH') {
    const newSGPPAT: PlayerState = { ...ctx.ownerState, pending_prioke_attack_trash_grant: true };
    return done(addLog({ ...ctx, ownerState: newSGPPAT }, '次のアタックフェイズ開始時にプリオケシグニへアタック時トラッシュ能力を付与（予約）'));
  }

  // INTERNAL_APPLY_PRIOKE_ATTACK_TRASH: 予約したアタック時トラッシュ能力を対象プリオケシグニに適用
  if (stub.id === 'INTERNAL_APPLY_PRIOKE_ATTACK_TRASH') {
    const targetIAPAT = (ctx.lastProcessedCards ?? [])[0];
    if (!targetIAPAT) {
      // 対象未選択 → プリオケシグニを SELECT_TARGET で選択させる
      const priokeCands = fieldSigniStacks(ctx.ownerState).flatMap(s => {
        const top = s?.at(-1);
        return (top && (ctx.cardMap.get(top)?.CardClass ?? '').includes('プリオケ')) ? [top] : [];
      });
      if (priokeCands.length === 0) {
        const cleared2: PlayerState = { ...ctx.ownerState, pending_prioke_attack_trash_grant: false };
        return done(addLog({ ...ctx, ownerState: cleared2 }, 'プリオケシグニなし（FS3スキップ）'));
      }
      return needsInteraction(addLog(ctx, 'プリオケシグニ1体を選択（アタック時トラッシュ能力付与）'), {
        type: 'SELECT_TARGET', candidates: priokeCands, count: 1, optional: false,
        targetScope: 'self_field' as TargetScope,
        thenAction: { type: 'STUB', id: 'INTERNAL_APPLY_PRIOKE_ATTACK_TRASH' } as EffectAction,
      });
    }
    // granted_effects にアタック時トラッシュ能力を付与（ターン終了時まで）
    const trashEff: import('../types/effects').CardEffect = {
      effectId: `${targetIAPAT}-FS3-GRANTED`,
      effectType: 'AUTO',
      timing: ['ON_ATTACK_SIGNI'],
      // カードは「トラッシュに置く」（＝バニッシュではない。被バニッシュ反応を誘発しない）
      action: {
        type: 'TRASH',
        target: { type: 'SIGNI', owner: 'opponent', count: 1,
          filter: { cardType: 'シグニ' } },
      },
      duration: 'INSTANT',
      mandatory: true,
    };
    const prevGranted = ctx.ownerState.granted_effects ?? {};
    const prevEffs = prevGranted[targetIAPAT] ?? [];
    const newGranted = { ...prevGranted, [targetIAPAT]: [...prevEffs, trashEff] };
    const cleared: PlayerState = { ...ctx.ownerState,
      pending_prioke_attack_trash_grant: false,
      granted_effects: newGranted,
    };
    const targetName = ctx.cardMap.get(targetIAPAT)?.CardName ?? targetIAPAT;
    return done(addLog({ ...ctx, ownerState: cleared }, `${targetName}にアタック時「相手シグニ1体をトラッシュ」を付与（ターン終了時まで）`));
  }

  // PRDI035_PARADISE_COLOR: 次のアタックフェイズ開始時判定フラグをセット。
  if (stub.id === 'PRDI035_PARADISE_COLOR') {
    const nextOwner: PlayerState = { ...ctx.ownerState, pending_pridi035_paradise: true };
    return done(addLog({ ...ctx, ownerState: nextOwner }, 'PR-Di035：次のアタックフェイズ開始時に色別効果を評価'));
  }

  // PRDI035_APPLY_PARADISE: PR-Di035 OPEN DREAM LAND! 色分岐（アタックフェイズ開始時に評価）。
  // 場の＜プリパラ＞のシグニが3体、共通する色を持ちレベルが異なるなら、その色の効果を行う。
  // 🔴2026-12-24＝各色の処理は**普通のアクションに任せる**（旧＝ここで盤面を直接書き換えており、エナ送りの保護・
  //   「カードを引けない」・デッキの保護などが効かなかった）。
  if (stub.id === 'PRDI035_APPLY_PARADISE') {
    const qualifies = (color: string): boolean => {
      const signi = fieldCandidates(ctx.ownerState, { cardType: 'シグニ', story: 'プリパラ', color } as import('../types/effects').TargetFilter, ctx.cardMap,
        ctx.effectivePowers, ctx.allColorSigniNums, ctx.fieldSigniExtraColors);
      return signi.length >= 3 && new Set(signi.map(n => cardOf(ctx.cardMap, n)?.Level)).size >= 3;
    };
    const steps: EffectAction[] = [];
    if (qualifies('白')) steps.push({ type: 'STUB', id: 'GAIN_SIGNI_BARRIER' } as StubAction, { type: 'STUB', id: 'GAIN_LRIG_BARRIER' } as StubAction);
    if (qualifies('赤')) steps.push({ type: 'LIFE_CRASH', owner: 'opponent', count: 1, triggerBurst: false } as EffectAction);
    if (qualifies('青')) steps.push({ type: 'DRAW', owner: 'self', count: 3 } as EffectAction,
      { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: 3 } } as EffectAction);
    if (qualifies('緑')) steps.push({ type: 'SEND_TO_ENERGY', target: { type: 'SIGNI', owner: 'opponent', count: 'ALL' } } as EffectAction);
    if (qualifies('黒')) steps.push({ type: 'TRASH', target: { type: 'DECK_CARD', owner: 'opponent', count: 20 } } as EffectAction);
    const cleared: ExecCtx = { ...ctx, ownerState: { ...ctx.ownerState, pending_pridi035_paradise: false } };
    if (steps.length === 0) return done(addLog(cleared, '《OPEN　DREAM　LAND!》：条件を満たしていない'));
    return exec({ type: 'SEQUENCE', steps } as EffectAction, cleared);
  }

  // EXILE_SELF_AFTER_USE: 使用後の既定配置を excluded に置換する。
  // 使用中スペルは解決中どのゾーンにもいないため、未配置なら探索せず直接置換を記録する。
  // 既に使用済みゾーンへ置かれるアーツ等は field / trash / lrig_trash だけを探索する。
  if (stub.id === 'EXILE_SELF_AFTER_USE') {
    const srcESAU = ctx.sourceCardNum;
    if (!srcESAU) return done(addLog(ctx, 'sourceCardNum なし'));
    const nameESAU = cardOf(ctx.cardMap, srcESAU)?.CardName ?? srcESAU;
    if (ctx.sourcePlacementPending) {
      if (ctx.ownerState.excluded?.includes(srcESAU)) return done(ctx);
      const newOwnerESAU: PlayerState = {
        ...ctx.ownerState,
        excluded: [...(ctx.ownerState.excluded ?? []), srcESAU],
      };
      return done(addLog({ ...ctx, ownerState: newOwnerESAU }, `${nameESAU}をゲームから除外`));
    }
    // フィールドから除去（付帯カードは removeFromField の通常処理に従う）。
    const removeOneESAU = (cards: string[]): [string[], boolean] => {
      const idx = cards.indexOf(srcESAU);
      if (idx < 0) return [cards, false];
      return [[...cards.slice(0, idx), ...cards.slice(idx + 1)], true];
    };
    const foundOnFieldESAU = fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(srcESAU))
      || ctx.ownerState.field.lrig.includes(srcESAU);
    let removedESAU = foundOnFieldESAU ? removeFromField(srcESAU, ctx.ownerState) : ctx.ownerState;
    let foundESAU = foundOnFieldESAU;
    for (const zone of ['trash', 'lrig_trash'] as const) {
      if (foundESAU) break;
      const [cards, removed] = removeOneESAU(removedESAU[zone]);
      if (removed) { removedESAU = { ...removedESAU, [zone]: cards }; foundESAU = true; }
    }
    if (!foundESAU) {
      // 相手のカードを使っていた（持ち主＝相手のトラッシュへ置いてある）なら、相手の除外へ。もう除外されているなら何もしない。
      const op = ctx.otherState;
      const atOpp = (['trash', 'lrig_trash'] as const).find(z => op[z].includes(srcESAU));
      if (atOpp) return done(addLog({ ...ctx, otherState: { ...op, [atOpp]: op[atOpp].filter(n => n !== srcESAU), excluded: [...(op.excluded ?? []), srcESAU] } }, `${nameESAU}をゲームから除外`));
      if ([ctx.ownerState, op].some(s => s.excluded?.includes(srcESAU))) return done(ctx);
      return done(addLog(ctx, `${nameESAU}は既に通常ゾーンにない`));
    }
    const newOwnerESAU: PlayerState = { ...removedESAU, excluded: [...(removedESAU.excluded ?? []), srcESAU] };
    return done(addLog({ ...ctx, ownerState: newOwnerESAU }, `${nameESAU}をゲームから除外`));
  }
  // OPTIONAL_RETURN_SELF_ARTS_FIRST_USE: 同名アーツの当ターン初回使用時だけ、
  // 使用済みの自身をルリグデッキへ戻す任意選択を提示する。
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルは実装コメントの**1行目だけ**を拾って
  //   「同名アーツの当ターン初回使用時だけ、」で切れていた。
  // 表示: このターンにあなたがこのカードを使用したのが一度目の場合、このカードをルリグデッキに戻してもよい
  if (stub.id === 'OPTIONAL_RETURN_SELF_ARTS_FIRST_USE') {
    const src = ctx.sourceCardNum;
    const cardName = src ? cardOf(ctx.cardMap, src)?.CardName : undefined;
    const uses = cardName
      ? (ctx.ownerState.turn_arts_used_names ?? []).filter(name => name === cardName).length
      : 0;
    if (!src || !cardName || uses !== 1
      || !(ctx.ownerState.lrig_trash.includes(src) || ctx.ownerState.using_cards?.some(c => c.id === src && c.place === 'lrig_trash'))) {
      return done(ctx);
    }
    const returnSelf: StubAction = { type: 'STUB', id: 'RETURN_SELF_ARTS_TO_LRIG_DECK' };
    const noop: import('../types/effects').SequenceAction = { type: 'SEQUENCE', steps: [] };
    return needsInteraction(addLog(ctx, `${cardName}をルリグデッキに戻しますか？`), {
      type: 'CHOOSE',
      count: 1,
      options: [
        { id: 'return', label: 'ルリグデッキに戻す', action: returnSelf as EffectAction, available: true },
        { id: 'skip', label: '戻さない', action: noop as EffectAction, available: true },
      ],
    });
  }

  // MARK_SELF_DELAYED_EXILE: この解決で実際に場へ戻った自身だけを遅延除外対象にする。
  if (stub.id === 'MARK_SELF_DELAYED_EXILE') {
    const src = ctx.sourceCardNum;
    if (!src || !fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(src))) {
      return done(addLog(ctx, '遅延除外マーク対象なし'));
    }
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState,
      pending_exile_nums: [...new Set([...(ctx.ownerState.pending_exile_nums ?? []), src])],
    } }, `${cardOf(ctx.cardMap, src)?.CardName ?? src}はターン終了時、または場を離れる場合に、ゲームから除外される`));
  }

  // PIECE_FLIP_SELF_TO_FIELD: 使ったピース自身を裏返し、裏面（`value`＝裏面のカード番号）のシグニとして場に出す（`WXDi-P13-004A-E1`）。
  // 🔴2026-10-22＝旧 live は出所の無い `ADD_TO_FIELD`＝**デッキの一番上**を出していた（ピースは場に出なかった）。
  // ⚠使ったピースは行き先（除外）へ置いてから動かす（`releaseSelfMover`）＝そこから抜いて置き、裏面として扱う
  //   （`card_identity_overrides`＝`PLACE_REV_SIGNI` と同じ受け皿・場を離れれば `removeFromField` が消す）。
  // 表示: このカードを裏返して、裏面を場に出す
  if (stub.id === 'PIECE_FLIP_SELF_TO_FIELD') {
    const backPF = typeof stub.value === 'string' ? stub.value : null;
    const srcPF = ctx.sourceCardNum;
    if (!backPF || !srcPF) return done(addLog(ctx, '裏返すカードがない'));
    const stPF = ctx.ownerState;
    const backName = ctx.cardMap.get(backPF)?.CardName ?? backPF;
    const zonePF = (openSigniZones(stPF, ctx.cardMap)[0] ?? -1);
    // 出せなかったカードは、使い終わったピースとして通常の置き場へ行く（公式FAQ `WXDi-P13-004A`）＝裏返しの印も付けない。
    if (zonePF < 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, `空きシグニゾーンなし（${backName}を場に出せない）`));
    // 🔴2026-12-28（公式FAQ `WXDi-P13-004A`）＝センタールリグのレベルが足りないときは場に出せない。旧＝関所を通さず一度場に出てから
    //   ルール処理で落ちていた。⚠裏面の姿（レベル・種類）で数える＝個体番号の行に裏面を当てた写しで見る。
    const backCardPF = ctx.cardMap.get(backPF);
    const cmPF = backCardPF
      ? new (ctx.cardMap.constructor as MapConstructor)<string, import('../types').CardData>(ctx.cardMap).set(srcPF, backCardPF) : ctx.cardMap;
    const emPF = ctx.effectsMap
      ? new (ctx.effectsMap.constructor as MapConstructor)<string, import('../types/effects').CardEffect[]>(ctx.effectsMap).set(srcPF, ctx.effectsMap.get(backPF) ?? []) : undefined;
    const blockPF = resonaEffectDeployBlock({ ...ctx, cardMap: cmPF, effectsMap: emPF }, srcPF);
    if (blockPF) return done(addLog({ ...ctx, lastProcessedCards: [] }, deployLimitLogMessage(blockPF, backName)));
    const takenPF: PlayerState = {
      ...stPF,
      lrig_trash: stPF.lrig_trash.filter(n => n !== srcPF),
      excluded: stPF.excluded?.filter(n => n !== srcPF),
      field: { ...stPF.field, check: stPF.field.check === srcPF ? null : stPF.field.check },
      card_identity_overrides: { ...(stPF.card_identity_overrides ?? {}), [srcPF]: backPF },
    };
    // 🔴2026-12-24＝置くシグニゾーンは持ち主が選ぶ（旧＝左の空きゾーンへ自動）。
    if (openSigniZones(stPF, ctx.cardMap).length > 1) {
      return needsInteraction(setOwnerState('self', takenPF, ctx), { type: 'SELECT_SIGNI_ZONE', cardNum: srcPF, owner: 'self', fromNonHand: true, placedSoFar: [] });
    }
    const signiPF = [...stPF.field.signi] as (string[] | null)[];
    signiPF[zonePF] = [srcPF];
    const nextPF: PlayerState = { ...payZonePlacement(takenPF, zonePF, ctx.cardMap), field: { ...takenPF.field, signi: signiPF } };
    return done({ ...addLog(setOwnerState('self', nextPF, ctx), `${backName}をゾーン${zonePF + 1}に場に出す（裏返し）`), lastProcessedCards: [srcPF] });
  }

  // LIFE_TOP_SIGNI_TO_FIELD_OR_SPELL_FREE: 「あなたのライフクロスの一番上を見る。それがシグニの場合、場に出してもよい。
  //   それがスペルの場合、コストを支払わずに使用してもよい」（`PR-474-E1`《ラッキー・パンチ》）。
  // 🔴2026-10-22＝旧 live は出所の無い `ADD_TO_FIELD`＝**デッキの一番上**を（種類も見ずに）出していた。
  // 表示: ライフクロスの一番上を見て、シグニなら場に出してもよい／スペルならコストを支払わずに使用してもよい
  if (stub.id === 'LIFE_TOP_SIGNI_TO_FIELD_OR_SPELL_FREE') {
    const topLT = ctx.ownerState.life_cloth.at(-1);
    if (!topLT) return done(addLog(ctx, 'ライフクロスがない'));
    const cdLT = ctx.cardMap.get(topLT) ?? cardOf(ctx.cardMap, topLT);
    const nameLT = cdLT?.CardName ?? topLT;
    const lookedLT = addPrivateLog(addLog(ctx, 'ライフクロスの一番上を見た'), `ライフクロスの一番上：${nameLT}`);
    const skipLT = { type: 'SEQUENCE', steps: [] } as unknown as EffectAction;
    if (isSigniCard(cdLT) && openSigniZones(ctx.ownerState, ctx.cardMap).length > 0) {
      return needsInteraction(lookedLT, { type: 'CHOOSE', count: 1, options: [
        { id: 'place', label: `${nameLT}を場に出す`, action: { type: 'STUB', id: 'INTERNAL_LIFE_TOP_TO_FIELD' } as StubAction as EffectAction, available: true },
        { id: 'skip', label: '場に出さない', action: skipLT, available: true },
      ] });
    }
    if (cdLT?.Type === 'スペル') {
      return needsInteraction(lookedLT, { type: 'CHOOSE', count: 1, options: [
        { id: 'use', label: `${nameLT}をコストを支払わずに使用する`, action: { type: 'SEQUENCE', steps: [
          { type: 'STUB', id: 'INTERNAL_LIFE_TOP_TAKE' },
          { type: 'STUB', id: 'PLAY_FREE', carriedCardNum: topLT, value2: 'life' },
        ] } as unknown as EffectAction, available: canUseByEffect(ctx, topLT) },
        { id: 'skip', label: '使用しない', action: skipLT, available: true },
      ] });
    }
    return done(lookedLT);
  }
  // 表示: ライフクロスの一番上のシグニを場に出す
  if (stub.id === 'INTERNAL_LIFE_TOP_TO_FIELD' || stub.id === 'INTERNAL_LIFE_TOP_TAKE') {
    const topIL = ctx.ownerState.life_cloth.at(-1);
    if (!topIL) return done(ctx);
    const takenIL = setOwnerState('self', { ...ctx.ownerState, life_cloth: ctx.ownerState.life_cloth.slice(0, -1) }, ctx);
    if (stub.id === 'INTERNAL_LIFE_TOP_TAKE') return done({ ...takenIL, lastProcessedCards: [topIL] });
    // デッキの一番上を出す経路（`execAddToField` の出所なし分岐）と同じ形＝元の領域から抜いてからゾーンを選ばせる
    return needsInteraction({ ...takenIL, lastProcessedCards: [topIL] }, { type: 'SELECT_ZONE', cardNum: topIL, owner: 'self' });
  }

  // LIFE_PICK_TO_FIELD_OR_ENERGY: 「あなたのライフクロスをすべて見て、その中からカード１枚を場に出すかエナゾーンに置き、
  //   残りをシャッフルする」（`WX25-P2-026-E2`）。🔴旧＝見るだけで終わっていた（2026-12-24）。
  // 表示: ライフクロスをすべて見て、その中からカード1枚を場に出すかエナゾーンに置き、残りをシャッフルする
  if (stub.id === 'LIFE_PICK_TO_FIELD_OR_ENERGY') {
    const lifeLPF = ctx.ownerState.life_cloth;
    if (lifeLPF.length === 0) return done(addLog({ ...ctx, lastProcessedCards: [] }, 'ライフクロスがない'));
    const cardLPF = stub.value === 'picked' ? (ctx.lastProcessedCards ?? []).find(n => lifeLPF.includes(n)) : undefined;
    if (!cardLPF) {
      return needsInteraction(addPrivateLog(addLog(ctx, `ライフクロス${lifeLPF.length}枚をすべて見た`),
        `ライフクロス＝${lifeLPF.map(n => cardOf(ctx.cardMap, n)?.CardName ?? n).join('、')}`), {
        type: 'SELECT_TARGET', candidates: [...lifeLPF], count: 1, optional: false, targetScope: 'self_life',
        thenAction: { type: 'STUB', id: 'INTERNAL_NOOP', pickVerb: '場に出すかエナに置く' } as StubAction as EffectAction,
        continuation: { type: 'STUB', id: 'LIFE_PICK_TO_FIELD_OR_ENERGY', value: 'picked' } as StubAction as EffectAction,
      });
    }
    const placeLPF = isSigniCard(cardOf(ctx.cardMap, cardLPF)) && openSigniZones(ctx.ownerState, ctx.cardMap).length > 0
      && unplaceableCardsFor({ type: 'SELECT_TARGET', candidates: [cardLPF], count: 1, optional: false, targetScope: 'self_life',
        thenAction: { type: 'ADD_TO_FIELD', owner: 'self' } as EffectAction }, ctx).length === 0;
    const toLPF = (dest: 'field' | 'energy') => ({ type: 'STUB', id: 'INTERNAL_LIFE_PICK_MOVE', value: dest, carriedCardNum: cardLPF } as StubAction as EffectAction);
    if (!placeLPF) return exec(toLPF('energy'), ctx);
    return needsInteraction(ctx, { type: 'CHOOSE', count: 1, options: [
      { id: 'field', label: '場に出す', action: toLPF('field'), available: true },
      { id: 'energy', label: 'エナゾーンに置く', action: toLPF('energy'), available: true },
    ] });
  }
  // 表示: 選んだライフクロスのカードを場に出す（またはエナゾーンに置く）。残りをシャッフルする
  if (stub.id === 'INTERNAL_LIFE_PICK_MOVE') {
    const cardLPM = stub.carriedCardNum;
    if (!cardLPM || !ctx.ownerState.life_cloth.includes(cardLPM)) return done(ctx);
    const restLPM = { ...ctx.ownerState, life_cloth: shuffle(ctx.ownerState.life_cloth.filter(n => n !== cardLPM)) };
    if (stub.value === 'field') {
      return needsInteraction(addLog({ ...ctx, ownerState: restLPM, lastProcessedCards: [cardLPM] }, 'ライフクロスをシャッフルした'),
        { type: 'SELECT_ZONE', cardNum: cardLPM, owner: 'self' });
    }
    return done(addLog({ ...ctx, ownerState: { ...restLPM, energy: [...restLPM.energy, cardLPM] }, lastProcessedCards: [cardLPM] },
      `${cardOf(ctx.cardMap, cardLPM)?.CardName ?? cardLPM}をエナゾーンに置いた（残りのライフクロスをシャッフル）`));
  }

  // MARK_PLACED_DELAYED_EXILE: この解決で**場に出したカード**（lastProcessedCards）を遅延除外対象にする
  // （「この方法で場に出た《X》が場を離れる場合、代わりにゲームから除外される」＝§6.4 O-4・`WXDi-P13-004A-E1`）。
  // ⚠`MARK_SELF_DELAYED_EXILE` は**効果元自身**を見る別軸＝ここは「出したカード」なので流用できない。
  // 表示: この方法で場に出したカードが場を離れる場合、代わりにゲームから除外する
  if (stub.id === 'MARK_PLACED_DELAYED_EXILE') {
    const placedMPDE = (ctx.lastProcessedCards ?? [])
      .filter(n => fieldSigniStacks(ctx.ownerState).some(stack => stack?.includes(n)));
    if (placedMPDE.length === 0) return done(ctx);
    // 🔴2026-11-30＝旧は `pending_exile_nums`（「ターン終了時に、**または**場を離れる場合に除外」＝`WX21-Re06` 等の印）へ
    //   書いていた＝**場に出したターンの終了時に、場に居るまま除外された**。原文は「場を離れる場合」だけ＝別の印へ書く。
    return done(addLog({ ...ctx, ownerState: {
      ...ctx.ownerState,
      exile_on_leave_nums: [...new Set([...(ctx.ownerState.exile_on_leave_nums ?? []), ...placedMPDE])],
    } }, `${placedMPDE.map(n => {
      const flipMP = ctx.ownerState.card_identity_overrides?.[n];   // 同じ解決の中で裏返ったカードは裏面の名前で書く
      return (flipMP ? ctx.cardMap.get(flipMP) : cardOf(ctx.cardMap, n))?.CardName ?? n;
    }).join('・')}は場を離れる場合、代わりにゲームから除外される`));
  }

  // 🏁**§5.3 `O-355`（2026-09-13）＝`ATTACH_SEARCHED_AS_ACCE` を撤去した。**
  //   旧実装は「手札経由近似」＝**手札に無いと何もしない**（`ownerState.hand.includes(...)` が必須条件）ので、
  //   呼び出し側が `LOOK_PICK_CHAIN{then:'hand'}` で**いったん手札に入れてから**付け替えるしかなかった。
  //   さらにホスト候補が**自分の全シグニ**で、原文「**このシグニの**【アクセ】にする」より広かった。
  //   ⇒ 唯一の利用者 `WX17-033-E1` を `LOOK_PICK_CHAIN{then:'acce', acceHostFilter:{thisCardOnly:true}}`
  //     へ移した（parser はこの id を生成しないので live 0＝安全網を壊していない）。

  // CONDITIONAL_GROW_AND_KEY_DISABLE: WXK02-029 ビカム・ユー（アーツ）の選択肢①。
  //   「あなたのセンタールリグが対戦相手のセンタールリグのレベル以下の場合、あなたのセンタールリグはグロウする。
  //    ターン終了時まで、あなたのすべてのキーは能力を失う。（グロウコストは支払う）」
  //   条件付きグロウ（GROW_CENTER_IF_LEVEL_LTE_OPP と同ロジック）＋ keys_abilities_disabled フラグ（このターン）。
  if (stub.id === 'CONDITIONAL_GROW_AND_KEY_DISABLE') {
    const myLrigCnCG = ctx.ownerState.field.lrig.at(-1);
    const oppLrigCnCG = ctx.otherState.field.lrig.at(-1);
    const myLvCG = myLrigCnCG ? parseInt(ctx.cardMap.get(myLrigCnCG)?.Level ?? '0') || 0 : 0;
    const oppLvCG = oppLrigCnCG ? parseInt(ctx.cardMap.get(oppLrigCnCG)?.Level ?? '0') || 0 : 0;
    let ownerCG: PlayerState = { ...ctx.ownerState, keys_abilities_disabled: true };
    let logCG = 'ターン終了時まで、あなたのすべてのキーは能力を失う';
    // 🔴2026-10-21＝旧は**ルリグデッキの先頭を無条件で**センターへ重ねていた（アーツでもレベル違いでも「グロウ」・コストも払わない＝
    //   ログの「コスト支払い済み」は嘘）。⇒ `GROW_BY_EFFECT` と同じ**効果によるグロウの予約**（`pending_effect_grow`）を積み、
    //   実際のグロウは正規経路（人間＝グロウ先の選択窓／CPU＝`cpuTurn` の予約消費）が行う＝候補の判定・グロウコスト（原文「グロウコストは支払う」）・【出】を通る。
    if (growForbidden(ctx.ownerState)) {
      logCG = `グロウできない。${logCG}`;
    } else if (myLvCG <= oppLvCG) {
      ownerCG = { ...ownerCG, pending_effect_grow: {} };
      logCG = `グロウ条件成立（自Lv${myLvCG}≤相手Lv${oppLvCG}）→センタールリグはグロウする（グロウコストを支払う）。${logCG}`;
    } else {
      logCG = `グロウ条件不成立（自Lv${myLvCG} > 相手Lv${oppLvCG}）。${logCG}`;
    }
    return done(addLog({ ...ctx, ownerState: ownerCG }, logCG));
  }
  // GROW_CENTER_IF_LEVEL_LTE_OPP: センタールリグのレベルが相手以下なら無コストグロウ
  if (stub.id === 'GROW_CENTER_IF_LEVEL_LTE_OPP') {
    const myLrigCnGC = ctx.ownerState.field.lrig.at(-1);
    const oppLrigCnGC = ctx.otherState.field.lrig.at(-1);
    const myLvGC = myLrigCnGC ? parseInt(ctx.cardMap.get(myLrigCnGC)?.Level ?? '0') || 0 : 0;
    const oppLvGC = oppLrigCnGC ? parseInt(ctx.cardMap.get(oppLrigCnGC)?.Level ?? '0') || 0 : 0;
    if (myLvGC > oppLvGC) {
      return done(addLog(ctx, `グロウ条件不成立（自Lv${myLvGC} > 相手Lv${oppLvGC}）`));
    }
    const nextLrigGC = ctx.ownerState.lrig_deck?.at(0);
    if (!nextLrigGC) return done(addLog(ctx, 'グロウ不可（ルリグデッキ空）'));
    const newOwnerGC: PlayerState = {
      ...ctx.ownerState,
      lrig_deck: ctx.ownerState.lrig_deck?.slice(1) ?? [],
      field: { ...ctx.ownerState.field, lrig: [...ctx.ownerState.field.lrig, nextLrigGC] },
    };
    const nextNameGC = ctx.cardMap.get(nextLrigGC)?.CardName ?? nextLrigGC;
    return done(addLog({ ...ctx, ownerState: newOwnerGC },
      `グロウ条件成立（自Lv${myLvGC}≤相手Lv${oppLvGC}）→${nextNameGC}にグロウ（コストなし近似）`));
  }

  // TRASH_ATTACHED_OR_UNDER_CARD: シグニに付いているカードまたは下のカード1枚をトラッシュ
  if (stub.id === 'TRASH_ATTACHED_OR_UNDER_CARD') {
    const acceTAUC = ctx.ownerState.field.signi_acce ?? [null, null, null];
    const charmTAUC = ctx.ownerState.field.signi_charms ?? [null, null, null];
    const candidatesTAUC: string[] = [];
    for (let iTAUC = 0; iTAUC < 3; iTAUC++) {
      candidatesTAUC.push(...(acceTAUC[iTAUC] ?? []));
      if (charmTAUC[iTAUC]) candidatesTAUC.push(charmTAUC[iTAUC]!);
      const stackTAUC = ctx.ownerState.field.signi[iTAUC];
      if (stackTAUC && stackTAUC.length > 1) candidatesTAUC.push(...stackTAUC.slice(0, -1));
    }
    if (candidatesTAUC.length === 0) return done(addLog(ctx, '付属カードなし'));
    // 自動選択: 最初の候補をトラッシュ（近似）
    const pickedTAUC = candidatesTAUC[0];
    const newAcceTAUC = acceTAUC.map(cards => {
      const remaining = (cards ?? []).filter(c => c !== pickedTAUC);
      return remaining.length > 0 ? remaining : null;
    });
    const newCharmTAUC = (charmTAUC as (string | null)[]).map(c => c === pickedTAUC ? null : c);
    const newSigniTAUC = ctx.ownerState.field.signi.map(s => {
      if (!s || !s.includes(pickedTAUC)) return s;
      const filtered = s.filter(c => c !== pickedTAUC);
      return filtered.length > 0 ? filtered : null;
    });
    const newOwnerTAUC: PlayerState = {
      ...ctx.ownerState,
      trash: [...ctx.ownerState.trash, pickedTAUC],
      field: {
        ...ctx.ownerState.field,
        signi_acce: newAcceTAUC,
        signi_charms: newCharmTAUC,
        signi: newSigniTAUC as typeof ctx.ownerState.field.signi,
      },
    };
    return done(addLog({ ...ctx, ownerState: newOwnerTAUC },
      `${ctx.cardMap.get(pickedTAUC)?.CardName ?? pickedTAUC}をトラッシュ（付属カード）`));
  }

  // ARTS_SELF_RECYCLE_ON_TRIGGER: ルリグトラッシュのアーツがトリガー時に自己回収
  if (stub.id === 'ARTS_SELF_RECYCLE_ON_TRIGGER') {
    const selfNum = ctx.sourceCardNum;
    const costCs = stub.costColors ?? [];
    const inLrigTrash = selfNum && (ctx.ownerState.lrig_trash ?? []).includes(selfNum);
    if (!inLrigTrash) {
      return done(addLog(ctx, `${selfNum} はルリグトラッシュにない`));
    }
    const canAffordASR = costCs.length === 0 || canPayOptionalCost(costCs, ctx.ownerState, ctx.cardMap, ctx.currentPhase);
    const costLabelASR = costCs.length > 0 ? `（${costCs.map(formatCostSlot).join('')}）` : '';
    const recycleAction: StubAction = { type: 'STUB', id: 'INTERNAL_ARTS_RECYCLE_EXECUTE' };
    const skipAction: SequenceAction = { type: 'SEQUENCE', steps: [] };
    return needsInteraction(addLog(ctx, `アーツ自己回収${costLabelASR}：ルリグデッキに戻しますか？`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'pay', label: `ルリグデッキに戻す${costLabelASR}`, action: recycleAction as EffectAction,
          available: canAffordASR, ...(costCs.length ? { costColors: costCs } : {}) },
        { id: 'skip', label: 'しない', action: skipAction as EffectAction, available: true },
      ],
    });
  }

  // INTERNAL_ARTS_RECYCLE_EXECUTE: アーツをルリグトラッシュからルリグデッキへ回収実行
  if (stub.id === 'INTERNAL_ARTS_RECYCLE_EXECUTE') {
    const selfNum = ctx.sourceCardNum;
    if (!selfNum) return done(ctx);
    const newLrigTrash = (ctx.ownerState.lrig_trash ?? []).filter(n => n !== selfNum);
    const newLrigDeck = shuffle([...(ctx.ownerState.lrig_deck ?? []), selfNum]);
    const newOwnerASR: PlayerState = {
      ...ctx.ownerState,
      lrig_trash: newLrigTrash,
      lrig_deck: newLrigDeck,
    };
    return done(addLog({ ...ctx, ownerState: newOwnerASR },
      `${ctx.cardMap.get(selfNum)?.CardName ?? selfNum}をルリグデッキに戻してシャッフル`));
  }

  // DECLARE_ZONE_FOR_CLASS_CHANGE: メインデッキ/手札/シグニゾーン/トラッシュの1つを指定
  // 指定領域にある相手シグニはクラス/色を失い＜精元＞を得る（CONTINUOUS）
  if (stub.id === 'DECLARE_ZONE_FOR_CLASS_CHANGE') {
    const selfNumDZCC = ctx.sourceCardNum;
    if (!selfNumDZCC) return done(addLog(ctx, 'sourceCardNum未設定'));
    const makeDZCCAction = (zone: 'deck' | 'hand' | 'signi' | 'trash'): StubAction =>
      ({ type: 'STUB', id: 'INTERNAL_DECLARE_ZONE_EXECUTE', value: zone } as StubAction);
    return needsInteraction(addLog(ctx, '領域を指定：指定領域の相手シグニはクラス/色を失い＜精元＞を得る'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'deck',  label: 'メインデッキ',   action: makeDZCCAction('deck')  as EffectAction, available: true },
        { id: 'hand',  label: '手札',            action: makeDZCCAction('hand')  as EffectAction, available: true },
        { id: 'signi', label: 'シグニゾーン',    action: makeDZCCAction('signi') as EffectAction, available: true },
        { id: 'trash', label: 'トラッシュ',      action: makeDZCCAction('trash') as EffectAction, available: true },
      ],
    });
  }

  // INTERNAL_DECLARE_ZONE_EXECUTE: 選択した領域を declared_class_zones に記録
  if (stub.id === 'INTERNAL_DECLARE_ZONE_EXECUTE') {
    const zone = stub.value as 'deck' | 'hand' | 'signi' | 'trash';
    const srcDZE = ctx.sourceCardNum;
    if (!srcDZE || !zone) return done(ctx);
    const zoneLabel = { deck: 'メインデッキ', hand: '手札', signi: 'シグニゾーン', trash: 'トラッシュ' }[zone] ?? zone;
    const prevDecls = ctx.ownerState.declared_class_zones ?? [];
    const newDecls = [...prevDecls.filter(d => d.sourceCardNum !== srcDZE), { sourceCardNum: srcDZE, zone }];
    const newOwnerDZE: PlayerState = { ...ctx.ownerState, declared_class_zones: newDecls };
    return done(addLog({ ...ctx, ownerState: newOwnerDZE },
      `領域指定：${zoneLabel}の相手シグニはクラス/色を失い＜精元＞を得る`));
  }

  // OPP_DISCARD_OR_PAY_ENERGY: アタックフェイズ開始時、対戦相手は《無》を支払うか手札を1枚捨てる
  if (stub.id === 'OPP_DISCARD_OR_PAY_ENERGY') {
    const canPayDPE    = payableEnergy(ctx.otherState, ctx.cardMap, ctx.currentPhase).length >= 1;
    const canDiscardDPE = ctx.otherState.hand.length >= 1;
    const optsDPE: { id: string; label: string; action: EffectAction; available: boolean }[] = [];
    if (canPayDPE) {
      optsDPE.push({ id: 'dpe_pay', label: '《無》を1枚支払う',
        action: { type: 'STUB', id: 'INTERNAL_DPE_PAY' } as StubAction as EffectAction, available: true });
    }
    if (canDiscardDPE) {
      optsDPE.push({ id: 'dpe_discard', label: '手札を1枚捨てる',
        action: { type: 'STUB', id: 'INTERNAL_DPE_SELECT_DISCARD' } as StubAction as EffectAction, available: true });
    }
    if (optsDPE.length === 0) return done(addLog(ctx, '対戦相手：エナも手札もなし（効果なし）'));
    return needsInteraction(addLog(ctx, '対戦相手：《無》を支払うか手札を1枚捨てますか？'), {
      type: 'CHOOSE', options: optsDPE, count: 1, opponentResponds: true,
    });
  }
  if (stub.id === 'INTERNAL_DPE_PAY') {
    const lastEn = payableEnergy(ctx.otherState, ctx.cardMap, ctx.currentPhase).at(-1);
    if (!lastEn) return done(addLog(ctx, '対戦相手：支払えるエナなし'));
    const newOtherDPE: PlayerState = { ...ctx.otherState, energy: ctx.otherState.energy.filter(n => n !== lastEn), trash: [...ctx.otherState.trash, lastEn] };
    return done(addLog({ ...ctx, otherState: newOtherDPE }, `対戦相手が《無》を消費（${ctx.cardMap.get(lastEn)?.CardName ?? lastEn}）`));
  }
  if (stub.id === 'INTERNAL_DPE_SELECT_DISCARD') {
    if (ctx.otherState.hand.length === 0) return done(addLog(ctx, '対戦相手：手札なし'));
    const optsDPS = ctx.otherState.hand.map((cn, idx) => ({
      id: `dpe_h${idx}`, label: ctx.cardMap.get(cn)?.CardName ?? cn,
      action: { type: 'STUB', id: 'INTERNAL_DPE_DO_DISCARD', value: idx } as StubAction as EffectAction, available: true,
    }));
    return needsInteraction(addLog(ctx, '対戦相手：捨てる手札を選んでください'), {
      type: 'CHOOSE', options: optsDPS, count: 1, opponentResponds: true,
    });
  }
  if (stub.id === 'INTERNAL_DPE_DO_DISCARD') {
    const idxDPE = typeof stub.value === 'number' ? stub.value : 0;
    const discardedCnDPE = ctx.otherState.hand[idxDPE];
    if (!discardedCnDPE) return done(addLog(ctx, '対戦相手：選択手札なし'));
    const newHandDPE = ctx.otherState.hand.filter((_, i) => i !== idxDPE);
    const newOtherDPE2: PlayerState = { ...ctx.otherState, hand: newHandDPE, trash: [...ctx.otherState.trash, discardedCnDPE] };
    return done(addLog({ ...ctx, otherState: newOtherDPE2 }, `対戦相手が手札（${ctx.cardMap.get(discardedCnDPE)?.CardName ?? discardedCnDPE}）を捨てる`));
  }

  // OPP_DRAW_LIMIT: 対戦相手のターン開始時、そのターンのドローを1枚に制限（triggerScope: any_opp で相手ターン発動）
  if (stub.id === 'OPP_DRAW_LIMIT') {
    // 🆕§5.3 `O-356`（2026-09-13）＝手札枚数の条件は payload（`oppHandMin`）があるときだけ見る。
    //   🔴旧＝「2枚未満なら何もしない」を**全カードに焼き込んでいた**＝原文に手札条件の無い `WXDi-P16-005-E1`
    //   （「次の対戦相手のドローフェイズの間、対戦相手はカードを合計１枚までしか引けない」）が、
    //   相手の手札が1枚以下のときだけ**制限そのものが消えていた**（過少実行）。
    const oppHand = ctx.otherState.hand.length;
    if (typeof stub.oppHandMin === 'number' && oppHand < stub.oppHandMin) {
      return done(addLog(ctx, `対戦相手の手札が${stub.oppHandMin}枚未満：ドロー制限なし`));
    }
    const newOtherODL: PlayerState = { ...ctx.otherState, draw_limit: 1 };
    return done(addLog({ ...ctx, otherState: newOtherODL }, '次のドローフェイズ、対戦相手が引けるカードは合計1枚まで'));
  }

  // BattleScreen側処理済みSTUB（execStub呼び出し時はログのみ）
  // 表示: 対戦相手のセンタールリグの基本リミットは5になる
  if (stub.id === 'OPP_CENTER_LRIG_LIMIT_SET_5') return done(addLog(ctx, '相手センタールリグの基本リミットを5に変更'));
  if (stub.id === 'CARDS_OUTSIDE_ENERGY_BECOME_WHITE') return done(addLog(ctx, 'エナゾーン以外のカードは白になる'));
  if (stub.id === 'ENERGY_NON_COLORLESS_ALL_COLORS') return done(addLog(ctx, 'エナゾーンの非無色カードはすべての色を持つ'));
  if (stub.id === 'BANISH_TO_LRIG_TRASH_INSTEAD') return done(addLog(ctx, 'バニッシュ先をルリグトラッシュに変更'));
  if (stub.id === 'RESTRICT_CHARMED_SIGNI_ACTIVATED') return done(addLog(ctx, 'チャーム付きシグニの起動封じ'));
  if (stub.id === 'COPY_LRIG_TRASH_ACTIVATED') return done(addLog(ctx, 'ルリグトラッシュの起動能力を継承'));
  if (stub.id === 'ALLOW_ATTACK_WHILE_DRIVE') return done(addLog(ctx, 'ドライブ状態でもアタック可'));
  if (stub.id === 'PREVENT_LIFE_REFRESH_TRASH') return done(addLog(ctx, 'リフレッシュでライフがトラッシュに移動しない'));
  if (stub.id === 'GROW_FROM_LEVEL0') return done(addLog(ctx, 'レベル0からグロウ可能'));
  if (stub.id === 'REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER') return done(addLog(ctx, '場離れ代替：スタック下をトラッシュ'));
  if (stub.id === 'PREVENT_SELF_MOVE_BY_OPP') return done(addLog(ctx, '対戦相手効果による場移動不可'));
  if (stub.id === 'PREVENT_ABILITY_GAIN_BY_OPP') return done(addLog(ctx, '対戦相手効果での能力付与不可'));
  if (stub.id === 'CHANGE_ALL_SIGNI_COLOR_TO_BLACK') return done(addLog(ctx, 'エナゾーン以外のシグニは黒になる'));
  if (stub.id === 'GUARD_EXTRA_COST_BY_OPP') {
    // 「このゲームの間」2件に並ぶ重複STUBは until 省略なので従来どおりログのみ。
    if (stub.until !== 'END_OF_TURN') {
      return done(addLog(ctx, 'ガード追加コスト'));
    }
    const count = stub.count ?? 1;
    const total = (ctx.ownerState.opp_guard_extra_colorless_this_turn ?? 0) + count;
    return done(addLog({
      ...ctx,
      ownerState: { ...ctx.ownerState, opp_guard_extra_colorless_this_turn: total },
    }, `このターン、対戦相手のガード追加コスト《無》×${count}`));
  }

  // BUFF_HOST_WHEN_PLACED_UNDER: このカードがシグニの下に置かれたとき上のシグニ+2000（WXDi-P11-063）
  if (stub.id === 'BUFF_HOST_WHEN_PLACED_UNDER') {
    const underCardNumBHWPU = ctx.sourceCardNum;
    if (!underCardNumBHWPU) return done(addLog(ctx, 'sourceCardNum未設定'));
    let hostSigniNumBHWPU: string | null = null;
    for (const stack of fieldSigniStacks(ctx.ownerState)) {
      if (!stack || stack.length < 2) continue;
      const idx = stack.indexOf(underCardNumBHWPU);
      if (idx >= 0 && idx < stack.length - 1) {
        hostSigniNumBHWPU = stack.at(-1) ?? null;
        break;
      }
    }
    if (!hostSigniNumBHWPU) return done(addLog(ctx, '宿主シグニが見つからない'));
    const newModsBHWPU = [...(ctx.ownerState.temp_power_mods ?? []), { cardNum: hostSigniNumBHWPU, delta: 2000 }];
    const newOwnerBHWPU: PlayerState = { ...ctx.ownerState, temp_power_mods: newModsBHWPU };
    return done(addLog({ ...ctx, ownerState: newOwnerBHWPU },
      `${ctx.cardMap.get(hostSigniNumBHWPU)?.CardName ?? hostSigniNumBHWPU}のパワー+2000（ターン終了時まで）`));
  }

  // WXK07-043「羅菌 マグネ」: 対戦相手のAPS開始時、チャームがある場合バニッシュされない（ターン終了まで）
  if (stub.id === 'WXK07_043_CHARM_BANISH') {
    const srcNum = ctx.sourceCardNum;
    if (!srcNum) return done(addLog(ctx, 'sourceCardNum未設定'));
    const zoneIdx = ctx.ownerState.field.signi.findIndex(s => s?.at(-1) === srcNum);
    if (zoneIdx < 0) return done(addLog(ctx, 'ゾーン不明'));
    const hasCharm = (ctx.ownerState.field.signi_charms?.[zoneIdx] ?? null) !== null;
    if (!hasCharm) return done(addLog(ctx, '【チャーム】なし（WXK07-043スキップ）'));
    const grants = { ...(ctx.ownerState.keyword_grants ?? {}) };
    // テキストは全方位「バニッシュされない」。効果バニッシュは PROTECTION:BANISH 経路、
    // バトル/ルールバニッシュ（パワー0以下）は hasBanishResist が 'バニッシュされない' を見るため両方付与する。
    grants[srcNum] = [...new Set([...(grants[srcNum] ?? []), 'PROTECTION:BANISH:opponent', 'バニッシュされない'])];
    const newOwner: PlayerState = { ...ctx.ownerState, keyword_grants: grants };
    return done(addLog({ ...ctx, ownerState: newOwner },
      `${ctx.cardMap.get(srcNum)?.CardName ?? srcNum}：バニッシュされない（ターン終了時まで）`));
  }

  // GRANT_NEXT_SPELL_UNCOUNTERABLE: 次に自分が使用するスペルは対戦相手の効果で打ち消されない（WX04-008 ファフニール）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルにカード番号 `WX04-008` が漏れていた。
  // 表示: 次にあなたが使用するスペルは対戦相手の効果によって打ち消されない
  if (stub.id === 'GRANT_NEXT_SPELL_UNCOUNTERABLE') {
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, next_spell_uncounterable: true } },
      '次に使用するスペルは対戦相手の効果で打ち消されない'));
  }

  // SET_CANCEL_ATTACK_FLAG: アタックキャンセルフラグをセット（NEGATE_ATTACK_ON_TRIGGERのYes時。攻撃側=効果オーナー自身のアタックを無効化）
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに生ID `NEGATE_ATTACK_ON_TRIGGER` が漏れていた（live 6箇所）。
  // 表示: そのアタックを無効にする
  if (stub.id === 'SET_CANCEL_ATTACK_FLAG') {
    // §6.4 O-10（続き510）＝「このターン、あなたの効果によってシグニのアタックは無効にならない」
    // （`WX24-P4-016-E3`）。⚠**フラグの持ち主＝効果を使う側**なので `ownerState` を見る。
    if (ctx.ownerState.own_effects_cannot_negate_signi_attack_this_turn) {
      return done(addLog(ctx, 'このターン、あなたの効果によってシグニのアタックは無効にならない'));
    }
    // 🆕§5.3 `O-241`（2026-09-04）＝**カード単位**の免疫＝「このシグニのアタックは**このシグニの効果に
    //   よって**無効にされない」。`sourceCardNum`（＝無効化を宣言した効果の持ち主）が免疫リストに居れば
    //   何もしない。⚠**発生源と対象が同じシグニ**の場合だけ効く（他人の効果による無効化は通す）。
    if (ctx.sourceCardNum && (ctx.ownerState.attack_not_negated_by_self_effect_this_turn ?? []).includes(ctx.sourceCardNum)) {
      return done(addLog(ctx, `${cardOf(ctx.cardMap, ctx.sourceCardNum)?.CardName ?? ctx.sourceCardNum}のアタックはこのシグニの効果によって無効にされない`));
    }
    return done({ ...ctx, ownerState: { ...ctx.ownerState, cancel_current_signi_attack: true,
      // すでに相手の効果で無効になっていれば印を付けない（無効にしたのは相手）
      ...(ctx.ownerState.cancel_current_signi_attack ? {} : { signi_attack_cancelled_by_own: true }) } });
  }

  // GRANT_ATTACK_NOT_NEGATED_BY_SELF: 対象のシグニ1体は、このターン、自分自身の効果ではアタックを無効にされない
  // 🆕§5.3 `O-241`（2026-09-04）＝原文（`WXDi-P05-068-E1`）＝「あなたの《大罠　ハーメルン》１体を対象とし、
  //   ターン終了時まで、それは『【常】：このシグニのアタックはこのシグニの効果によって無効にされない。』を得る。」
  //   ⚠**対象が居なければ何もしない**（fail-closed）。候補が1体なら対話を出さない（§`O-51` の規約）。
  if (stub.id === 'GRANT_ATTACK_NOT_NEGATED_BY_SELF' || stub.id === 'INTERNAL_GRANT_ATTACK_NOT_NEGATED_BY_SELF') {
    const applyANN = (picked: string[], cur: ExecCtx): ExecResult => done(addLog({
      ...cur,
      ownerState: { ...cur.ownerState,
        attack_not_negated_by_self_effect_this_turn: [...(cur.ownerState.attack_not_negated_by_self_effect_this_turn ?? []), ...picked] },
    }, `${picked.map(n => cardOf(cur.cardMap, n)?.CardName ?? n).join('・')}のアタックはこのシグニの効果によって無効にされない（ターン終了時まで）`));
    if (stub.id === 'INTERNAL_GRANT_ATTACK_NOT_NEGATED_BY_SELF') {
      const pickedANN = ctx.lastProcessedCards ?? [];
      if (pickedANN.length === 0) return done(addLog(ctx, 'アタック無効化耐性：対象なし'));
      return applyANN(pickedANN, ctx);
    }
    const candsANN = ctx.ownerState.field.signi
      .map(st2 => st2?.at(-1))
      .filter((n): n is string => !!n
        && (!stub.selectTarget?.filter || matchesFilter(cardOf(ctx.cardMap, n), stub.selectTarget.filter)));
    if (candsANN.length === 0) return done(addLog(ctx, 'アタック無効化耐性：対象なし'));
    if (candsANN.length === 1) return applyANN([candsANN[0]], ctx);
    return needsInteraction(addLog(ctx, 'アタック無効化耐性を与えるシグニを選択'), {
      type: 'SELECT_TARGET', candidates: candsANN, count: 1, optional: false, targetScope: 'self_field',
      thenAction: ({ type: 'STUB', id: 'INTERNAL_GRANT_ATTACK_NOT_NEGATED_BY_SELF' } as StubAction) as EffectAction,
    });
  }

  // SET_CANCEL_OPP_ATTACK_FLAG: 守備側の効果が「対戦相手のアタック」を無効化する場合に使う。
  // Phase2(resolvePendingSigniBattleFor)はアタッカー側stateの cancel_current_signi_attack を見るため、
  // 守備側効果(owner=守備側)からは otherState(=アタッカー)にフラグを立てる必要がある（WX04-004-E2）。
  if (stub.id === 'SET_CANCEL_OPP_ATTACK_FLAG') {
    // 同上（§6.4 O-10 続き510）＝原文は「**シグニの**アタック」を無効にする側を主語にしていないので、
    // 相手のアタックを止める防御用途にも同じ免疫が掛かる。⚠見るのは**宣言者＝`ownerState`**。
    if (ctx.ownerState.own_effects_cannot_negate_signi_attack_this_turn) {
      return done(addLog(ctx, 'このターン、あなたの効果によってシグニのアタックは無効にならない'));
    }
    return done({ ...ctx, otherState: { ...ctx.otherState, cancel_current_signi_attack: true } });
  }

  // OPP_DIRECT_ATTACK_NEGATE: 相手シグニが正面なしでアタックしたとき、コスト（costColorsのエナ＋＜美巧＞シグニ1枚捨て）を
  // 支払ってそのアタックを無効にしてもよい（WX04-004-E2）。owner=守備側。支払い不能なら発動しない。
  // 🆕§5.3 `O-354`（2026-09-13）＝旧ラベルに内部変数名 `costColors` が漏れ、末尾も「を コスト緑無」で壊れていた。
  // 表示: 対戦相手のシグニが正面にシグニがない状態でアタックしたとき、コストを支払ってそのアタックを無効にしてもよい
  if (stub.id === 'OPP_DIRECT_ATTACK_NEGATE') {
    const costColorsODN = stub.costColors ?? ['緑', '無'];
    const hasBikoODN = ctx.ownerState.hand.some(n => {
      const c = ctx.cardMap.get(n);
      return isSigniCard(c) && (c.CardClass ?? '').includes('美巧');
    });
    if (!canPayOptionalCost(costColorsODN, ctx.ownerState, ctx.cardMap, ctx.currentPhase) || !hasBikoODN) {
      return done(ctx); // コスト不能：何もしない（アタックはそのまま通る）
    }
    // pay: ＜美巧＞シグニを手札から選んで捨てる（TRASH選択UI）→ エナ支払い＋アタッカー無効化フラグ（continuation）
    const discardStepODN: TrashAction = {
      type: 'TRASH',
      target: { type: 'HAND_CARD', owner: 'self', count: 1, filter: { cardType: 'シグニ', story: '美巧' } },
    };
    const payStepODN: StubAction = { type: 'STUB', id: 'OPP_DIRECT_ATTACK_NEGATE_PAY', costColors: costColorsODN };
    const payActionODN: SequenceAction = { type: 'SEQUENCE', steps: [discardStepODN as EffectAction, payStepODN as EffectAction] };
    return needsInteraction(addLog(ctx, `${costColorsODN.map(formatCostSlot).join('')}＋＜美巧＞のシグニ1枚を捨ててアタックを無効にしてもよい`), {
      type: 'CHOOSE',
      options: [
        { id: 'pay', label: 'コストを払いアタックを無効にする', action: payActionODN as EffectAction, available: true },
        { id: 'skip', label: '無効にしない', action: ({ type: 'SEQUENCE', steps: [] } as SequenceAction) as EffectAction, available: true },
      ],
      count: 1,
    });
  }

  // OPP_DIRECT_ATTACK_NEGATE_PAY: ＜美巧＞捨て選択の後続。エナ（costColors）を支払い、
  // アタッカー(otherState)の cancel_current_signi_attack を立てる（＜美巧＞捨ては直前のTRASHステップで実行済み）。
  if (stub.id === 'OPP_DIRECT_ATTACK_NEGATE_PAY') {
    const costColorsPay = stub.costColors ?? ['緑', '無'];
    const paidEnergy = selectOptionalCostEnergy(costColorsPay, ctx.ownerState, ctx.cardMap, ctx.currentPhase);
    if (!paidEnergy) return done(addLog(ctx, 'アタック無効化：エナ不足で支払い不能')); // 念のため
    const newEnergy = ctx.ownerState.energy.filter(n => !paidEnergy.includes(n));
    const newOwnerODN: PlayerState = {
      ...markSelfMoved(ctx.ownerState, paidEnergy),
      energy: newEnergy,
      trash: [...ctx.ownerState.trash, ...paidEnergy],
    };
    const newOtherODN: PlayerState = { ...ctx.otherState, cancel_current_signi_attack: true };
    return done(addLog({ ...ctx, ownerState: newOwnerODN, otherState: newOtherODN },
      `${costColorsPay.map(formatCostSlot).join('')}を支払い、アタックを無効にした`));
  }

  // 🆕§5.3 `O-314`（2026-09-12）＝**トラッシュから最大N枚を自分のシグニの【アクセ】にし、
  //   ターン終了時に「この方法でアクセにしたカードだけ」を手札へ戻す**（`WXK04-033-E1`）。
  // 🔴旧 live は `SEQUENCE[ACCE_FROM_HAND, BOUNCE{SIGNI self ALL}]`＝**自分の場のシグニ全部を即手札へ**
  //   戻す自壊級の過剰実行だった（原文は「この方法でアクセにしたすべてのカード」＝付けた札だけ）。
  // 🔑戻す対象は**遅延トリガーへ焼き込む**（`storedTargetCards` は設置と発火で ExecCtx が別物）。
  if (stub.id === 'ACCE_FROM_TRASH_MULTI') {
    const spec = stub.acceFromTrash ?? { count: 1 };
    const remaining = stub.acceRemaining ?? spec.count;
    const doneCards = stub.acceDoneCards ?? [];
    const finish = (c: ExecCtx): ExecResult => {
      if (doneCards.length === 0) return done(addLog(c, '【アクセ】にしたカードなし'));
      // ターン終了時に「この方法でアクセにしたカードだけ」を手札へ戻す予約（カード番号を焼き込む）。
      const install: StubAction = { type: 'STUB', id: 'INTERNAL_RETURN_ACCED_CARDS_TO_HAND', acceDoneCards: doneCards };
      const dt = {
        type: 'INSTALL_DELAYED_TRIGGER' as const, duration: 'THIS_TURN' as const, once: true,
        sourceCardNum: c.sourceCardNum,
        trigger: { timing: 'ON_TURN_END' }, effect: install as EffectAction,
      };
      return done(addLog({
        ...c,
        ownerState: { ...c.ownerState, delayed_triggers: [...(c.ownerState.delayed_triggers ?? []), dt] },
        lastProcessedCards: doneCards,
      }, `${doneCards.length}枚を【アクセ】にした（ターン終了時に手札へ戻す）`));
    };
    if (remaining <= 0) return finish(ctx);
    const pool = ctx.ownerState.trash.filter(cn =>
      !doneCards.includes(cn) && (!spec.filter || matchesFilter(cardOf(ctx.cardMap, cn), spec.filter)));
    const hosts = (ctx.ownerState.field.signi ?? []).flatMap((stack, i) => {
      const host = stack?.at(-1);
      if (!host) return [];
      if (spec.hostFilter && !matchesFilter(cardOf(ctx.cardMap, host), spec.hostFilter)) return [];
      return canAttachSelf(host, i) ? [host] : [];
    });
    if (pool.length === 0 || hosts.length === 0) return finish(ctx);
    const opts = [
      ...pool.map(cn => ({
        id: `aftm_${cn}`, label: cardOf(ctx.cardMap, cn)?.CardName ?? cn,
        action: ({ ...stub, id: 'INTERNAL_ACCE_PICK_HOST', acceStagedCard: cn, acceRemaining: remaining, acceDoneCards: doneCards } as StubAction) as EffectAction,
        available: true,
      })),
      // 「３枚まで」＝0枚で止められる。
      { id: 'aftm_stop', label: 'ここまでにする',
        action: ({ ...stub, acceRemaining: 0, acceDoneCards: doneCards } as StubAction) as EffectAction, available: true },
    ];
    return needsInteraction(addLog(ctx, `トラッシュから【アクセ】にするカードを選ぶ（残り${remaining}枚）`),
      { type: 'CHOOSE', options: opts, count: 1 });
  }
  if (stub.id === 'INTERNAL_ACCE_PICK_HOST') {
    const spec = stub.acceFromTrash ?? { count: 1 };
    const staged = stub.acceStagedCard;
    if (!staged) return done(addLog(ctx, '【アクセ】にするカードが選ばれていない'));
    const hosts = (ctx.ownerState.field.signi ?? []).flatMap((stack, i) => {
      const host = stack?.at(-1);
      if (!host) return [];
      if (spec.hostFilter && !matchesFilter(cardOf(ctx.cardMap, host), spec.hostFilter)) return [];
      return canAttachSelf(host, i) ? [{ host, zone: i }] : [];
    });
    if (hosts.length === 0) {
      return execStubPart3({ ...stub, id: 'ACCE_FROM_TRASH_MULTI', acceRemaining: 0 }, ctx, exec);
    }
    const opts = hosts.map(({ host, zone }) => ({
      id: `aph_${zone}`, label: `${cardOf(ctx.cardMap, host)?.CardName ?? host}に付ける`,
      action: ({ ...stub, id: 'INTERNAL_ACCE_ATTACH_TO_ZONE', value: zone } as StubAction) as EffectAction,
      available: true,
    }));
    return needsInteraction(addLog(ctx, `${cardOf(ctx.cardMap, staged)?.CardName ?? staged}をどのシグニの【アクセ】にしますか？`),
      { type: 'CHOOSE', options: opts, count: 1 });
  }
  if (stub.id === 'INTERNAL_ACCE_ATTACH_TO_ZONE') {
    const staged = stub.acceStagedCard;
    const zone = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value ?? ''), 10);
    if (!staged || !Number.isFinite(zone)) return done(addLog(ctx, '【アクセ】化：対象が不明'));
    if (!ctx.ownerState.trash.includes(staged)) return done(addLog(ctx, '【アクセ】化：カードがトラッシュに無い'));
    const slots = cloneAcceSlots(ctx.ownerState.field);
    slots[zone] = [...(slots[zone] ?? []), staged];
    const next: PlayerState = {
      ...ctx.ownerState,
      trash: ctx.ownerState.trash.filter(cn => cn !== staged),
      field: { ...ctx.ownerState.field, signi_acce: slots },
    };
    const ctx2 = addLog({ ...ctx, ownerState: next },
      `${cardOf(ctx.cardMap, staged)?.CardName ?? staged}を【アクセ】にした`);
    return execStubPart3({
      ...stub, id: 'ACCE_FROM_TRASH_MULTI',
      acceStagedCard: undefined,
      acceRemaining: (stub.acceRemaining ?? 1) - 1,
      acceDoneCards: [...(stub.acceDoneCards ?? []), staged],
    }, ctx2, exec);
  }
  if (stub.id === 'INTERNAL_RETURN_ACCED_CARDS_TO_HAND') {
    // ⚠**場に残っているぶんだけ**を戻す（ホストが離れて既にトラッシュへ行った札は戻さない）。
    const want = stub.acceDoneCards ?? [];
    const slots = cloneAcceSlots(ctx.ownerState.field);
    const moved: string[] = [];
    for (let z = 0; z < slots.length; z++) {
      const keep = (slots[z] ?? []).filter(cn => {
        if (!want.includes(cn)) return true;
        moved.push(cn);
        return false;
      });
      slots[z] = keep.length > 0 ? keep : null;
    }
    if (moved.length === 0) return done(addLog(ctx, '【アクセ】として場に残っているカードが無い'));
    const next: PlayerState = {
      ...ctx.ownerState,
      field: { ...ctx.ownerState.field, signi_acce: slots },
      hand: [...ctx.ownerState.hand, ...moved],
    };
    return done(addLog({ ...ctx, ownerState: next, lastProcessedCards: moved },
      `この方法で【アクセ】にした${moved.length}枚を手札に戻した`));
  }
  // 🆕§5.3 `O-313`（2026-09-12）＝**シグニゾーン1つの「シグニではないカード」全部をトラッシュへ**
  //   （`WXK07-003-E1`「対戦相手のシグニゾーン１つにある、シグニではないすべてのカードをトラッシュに置く」）。
  // 🔴**旧 live はこの文を `TRASH{SIGNI owner:opponent count:1}` にしていた**＝
  //   原文に1文字も無い「相手シグニ1体をトラッシュ送り」を無料で撃つ**過剰実行**だった
  //   （付属札・下敷き・裏向き札には一切触っていなかった）。
  // ⚠**候補は「抜けるカードが1枚以上あるゾーン」だけ**＝空ゾーンを選ばせて空振りさせない。
  if (stub.id === 'TRASH_SIGNI_ZONE_NON_SIGNI') {
    const tsznOwner: Owner = stub.owner ?? 'opponent';
    const tsznState = ownerState(tsznOwner, ctx);
    const tsznZones = [0, 1, 2].filter(z => signiZoneNonSigniCards(tsznState, z).length > 0);
    if (tsznZones.length === 0) {
      return done(addLog(ctx, 'シグニゾーンの非シグニ札：対象のゾーンが無い'));
    }
    if (stub.value === undefined || stub.value === null) {
      if (tsznZones.length === 1) {
        return execStubPart3({ ...stub, value: tsznZones[0] }, ctx, exec);
      }
      const tsznOpts = tsznZones.map(z => ({
        id: `tszn_${z}`, ...zoneAt(tsznOwner === 'self' ? 'self' : 'opponent', z), label: `シグニゾーン${z + 1}（${signiZoneNonSigniCards(tsznState, z).length}枚）`,
        action: ({ ...stub, value: z } as StubAction) as EffectAction,
        available: true,
      }));
      return needsInteraction(addLog(ctx, 'どのシグニゾーンの非シグニ札をトラッシュに置きますか？'),
        { type: 'CHOOSE', options: tsznOpts, count: 1 });
    }
    const tsznIdx = typeof stub.value === 'number' ? stub.value : parseInt(String(stub.value), 10);
    const tsznRes = stripSigniZoneNonSigniCards(tsznState, tsznIdx);
    if (tsznRes.removed.length === 0) return done(addLog(ctx, 'シグニゾーンの非シグニ札：そのゾーンには無い'));
    const tsznNext: PlayerState = { ...tsznRes.state, trash: [...tsznRes.state.trash, ...tsznRes.removed] };
    const tsznNames = tsznRes.removed.map(cn => cardOf(ctx.cardMap, cn)?.CardName ?? cn).join('、');
    return done({
      ...addLog(setOwnerState(tsznOwner, tsznNext, ctx),
        `シグニゾーン${tsznIdx + 1}のシグニではないカード${tsznRes.removed.length}枚をトラッシュに置いた（${tsznNames}）`),
      lastProcessedCards: tsznRes.removed,
    });
  }
  // 🆕§5.3 `O-313`（2026-09-12）＝**シグニゾーンにある「カード」1枚を手札に戻す**
  //   （`WXK08-024-E2`「各ターン終了時、対戦相手のシグニゾーンからカード１枚を対象とし、それを手札に戻してもよい」）。
  // 🔴**旧 live は `BOUNCE{SIGNI}`**＝**最上面のシグニしか候補にならず**、原文の「カード」
  //   （付属札・下敷き・裏向き札）を1枚も戻せなかった。
  // 🔑最上面のシグニを選んだときは **`BOUNCE` へ委譲する**＝離場のトリガー・付属札の処理を
  //   自前の state 編集で取りこぼさない。非シグニ札だけをここで直接動かす。
  if (stub.id === 'BOUNCE_SIGNI_ZONE_CARD') {
    const bszOwner: Owner = stub.owner ?? 'opponent';
    const bszState = ownerState(bszOwner, ctx);
    const bszTops = bszState.field.signi
      .map(stack => stack?.at(-1))
      .filter((n): n is string => !!n);
    const bszOthers = [0, 1, 2].flatMap(z => signiZoneNonSigniCards(bszState, z));
    const bszOtherLabel = (cn: string) => signiZoneCardLabel(cn, bszState, bszOwner, ctx);
    if (bszTops.length === 0 && bszOthers.length === 0) {
      return done(addLog(ctx, 'シグニゾーンのカード：候補が無い'));
    }
    const bszLabel = (cn: string) => cardOf(ctx.cardMap, cn)?.CardName ?? cn;
    const bszOpts = [
      ...bszTops.map(cn => ({
        id: `bsz_s_${cn}`, label: `${bszLabel(cn)}（シグニ）`,
        action: ({ type: 'BOUNCE', target: { type: 'SIGNI', owner: bszOwner, count: 1 }, fixedCardNums: [cn] } as EffectAction),
        available: true,
      })),
      ...bszOthers.map(cn => ({
        id: `bsz_o_${cn}`, label: bszOtherLabel(cn),
        action: ({ type: 'STUB', id: 'INTERNAL_SIGNI_ZONE_CARD_TO_HAND', owner: bszOwner, value: cn } as StubAction) as EffectAction,
        available: true,
      })),
      // 原文「手札に戻して**もよい**」＝戻さない肢を必ず出す。
      {
        id: 'bsz_skip', label: '戻さない',
        action: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction,
        available: true,
      },
    ];
    return needsInteraction(addLog(ctx, `${bszOwner === 'opponent' ? '対戦相手' : 'あなた'}のシグニゾーンから手札に戻すカードを選ぶ`),
      { type: 'CHOOSE', options: bszOpts, count: 1 });
  }
  // SELECT_SIGNI_ZONE_CARD: シグニゾーンにあるカード1枚を対象とする（盤面は変えない＝続く STORE_LAST_PROCESSED_TARGETS で固定する）。
  //   公式FAQ `WXK06-030`＝シグニ・付いているカード・下にあるカード・裏向きのカードを対象にできる。1枚も無くても後の処理は行う。
  // 表示: SELECT_SIGNI_ZONE_CARD: 対戦相手のシグニゾーンからカード1枚（シグニ・付いているカード・下にあるカード・裏向きのカード）を対象とする
  if (stub.id === 'SELECT_SIGNI_ZONE_CARD') {
    const szcOwner: Owner = stub.owner ?? 'opponent';
    const szcState = ownerState(szcOwner, ctx);
    const szcTops = dropShadowedTargets(szcState.field.signi.map(st => st?.at(-1)).filter((n): n is string => !!n),
      szcOwner === 'opponent' ? 'opp_field' : 'self_field', ctx);
    const szcOthers = [0, 1, 2].flatMap(z => signiZoneNonSigniCards(szcState, z));
    if (szcTops.length + szcOthers.length === 0) {
      return done({ ...addLog(ctx, 'シグニゾーンに対象にできるカードがない'), lastProcessedCards: [] });
    }
    return needsInteraction(addLog(ctx, `${szcOwner === 'opponent' ? '対戦相手' : 'あなた'}のシグニゾーンからカード1枚を対象とする`), {
      type: 'CHOOSE', count: 1,
      options: [...szcTops, ...szcOthers].map(cn => ({
        id: `szc_${cn}`,
        label: szcTops.includes(cn) ? `${cardOf(ctx.cardMap, cn)?.CardName ?? cn}（シグニ）` : signiZoneCardLabel(cn, szcState, szcOwner, ctx),
        action: ({ type: 'STUB', id: 'INTERNAL_PICK_SIGNI_ZONE_CARD', owner: szcOwner, value: cn } as StubAction) as EffectAction,
        available: true,
      })),
    });
  }
  // 表示: TRASH_ONE_CARD_EITHER_PLAYER: いずれかのプレイヤーの、センタールリグの下のカード1枚をルリグトラッシュに置くか、シグニゾーンかエナゾーンのカード1枚をトラッシュに置くか、ライフクロス1枚をトラッシュに置く
  // 2026-12-26（公式FAQ `WXK09-001`）＝「どちらのプレイヤーのカードでも対象とし」。旧＝自分のカードだけだった。
  if (stub.id === 'TRASH_ONE_CARD_EITHER_PLAYER') {
    const seqTOE = (steps: unknown[]) => ({ type: 'SEQUENCE', steps }) as unknown as EffectAction;
    const optionsTOE = (['opponent', 'self'] as Owner[]).flatMap(o => {
      const s = ownerState(o, ctx);
      const who = o === 'opponent' ? '対戦相手' : 'あなた';
      const zoneCards = s.field.signi.some(st => st?.length) || [0, 1, 2].some(z => signiZoneNonSigniCards(s, z).length > 0);
      return [
        { id: `${o}_field`, label: `${who}のシグニゾーンのカード1枚をトラッシュへ`, available: zoneCards,
          action: seqTOE([{ type: 'STUB', id: 'SELECT_SIGNI_ZONE_CARD', owner: o }, { type: 'STUB', id: 'STORE_LAST_PROCESSED_TARGETS' }, { type: 'STUB', id: 'TRASH_STORED_SIGNI_ZONE_CARD', owner: o }]) },
        { id: `${o}_energy`, label: `${who}のエナゾーンのカード1枚をトラッシュへ`, available: s.energy.length > 0,
          action: { type: 'TRASH', target: { type: 'ENERGY_CARD', owner: o, count: 1 } } as EffectAction },
        { id: `${o}_life`, label: `${who}のライフクロス1枚をトラッシュへ`, available: s.life_cloth.length > 0,
          action: { type: 'LIFE_CRASH', owner: o, count: 1, triggerBurst: false } as EffectAction },
        { id: `${o}_under_lrig`, label: `${who}のセンタールリグの下のカード1枚をルリグトラッシュへ`, available: s.field.lrig.length > 1,
          action: { type: 'STUB', id: 'TRASH_UNDER_LRIG_CARD', owner: o } as StubAction as EffectAction },
      ];
    });
    if (!optionsTOE.some(o => o.available)) return done(addLog(ctx, '置けるカードがない'));
    return needsInteraction(ctx, { type: 'CHOOSE', count: 1, options: optionsTOE });
  }
  if (stub.id === 'INTERNAL_PICK_SIGNI_ZONE_CARD') return done({ ...ctx, lastProcessedCards: [String(stub.value ?? '')] });
  // TRASH_STORED_SIGNI_ZONE_CARD: SELECT_SIGNI_ZONE_CARD で対象にしたカードをトラッシュに置く（シグニは TRASH へ委譲＝離場の処理を取りこぼさない）。
  // 表示: TRASH_STORED_SIGNI_ZONE_CARD: 対象にしたシグニゾーンのカードをトラッシュに置く
  if (stub.id === 'TRASH_STORED_SIGNI_ZONE_CARD') {
    const tszOwner: Owner = stub.owner ?? 'opponent';
    const tszCard = (stub.fixedCardNums ?? ctx.storedTargetCards ?? [])[0];
    if (!tszCard) return done({ ...addLog(ctx, 'トラッシュに置く対象がない'), lastProcessedCards: [] });
    const tszState = ownerState(tszOwner, ctx);
    if (tszState.field.signi.some(st => st?.at(-1) === tszCard)) {
      return exec({ type: 'TRASH', target: { type: 'SIGNI', owner: tszOwner, count: 1 }, fixedCardNums: [tszCard] } as EffectAction, ctx);
    }
    const tszRes = pluckSigniZoneNonSigniCard(tszState, tszCard);
    if (!tszRes.ok) return done({ ...addLog(ctx, '対象にしたカードがシグニゾーンにない'), lastProcessedCards: [] });
    return done({
      ...addLog(setOwnerState(tszOwner, { ...tszRes.state, trash: [...tszRes.state.trash, tszCard] }, ctx),
        `${cardOf(ctx.cardMap, tszCard)?.CardName ?? tszCard}をシグニゾーンからトラッシュへ`),
      lastProcessedCards: [tszCard],
    });
  }
  if (stub.id === 'INTERNAL_SIGNI_ZONE_CARD_TO_HAND') {
    const iszOwner: Owner = stub.owner ?? 'opponent';
    const iszState = ownerState(iszOwner, ctx);
    const iszCard = typeof stub.value === 'string' ? stub.value : String(stub.value ?? '');
    const iszRes = pluckSigniZoneNonSigniCard(iszState, iszCard);
    if (!iszRes.ok) return done(addLog(ctx, 'シグニゾーンのカード：選んだカードが見つからない'));
    const iszNext: PlayerState = { ...iszRes.state, hand: [...iszRes.state.hand, iszCard] };
    return done({
      ...addLog(setOwnerState(iszOwner, iszNext, ctx),
        `${logCardLabel(ctx, iszCard, '裏向きのカード１枚')}を手札に戻した`),
      lastProcessedCards: [iszCard],
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // §5.3 明示 defer の解体 第1バッチ（2026-09-14）
  // 「1枚のために機構を作らない」と宣言していた `DEFERRED_*` を、**受け皿が既にある順に**
  // 実装へ戻す（§5.3「1〜3枚の項目の取り方」＝まず受け皿を疑う）。
  // ⚠**新しいアクション型は1つも足していない**＝どれも `STUB` ハンドラ1本と既存の受け皿で書ける。
  // ══════════════════════════════════════════════════════════════════════════

  // SELF_FROM_TRASH_TO_DECK_BOTTOM（`WX22-Re17-E2`）
  // 🔑入口（トラッシュUI）の側も同じ回に直した＝`effectParser` の `trashActivated` に
  //   「トラッシュからデッキの一番上／一番下に置く」を足すまで、この【起】はどの入口からも出なかった。
  // 表示: このカードをトラッシュからデッキの一番下に置く
  if (stub.id === 'SELF_FROM_TRASH_TO_DECK_BOTTOM') {
    const selfSFTD = ctx.sourceCardNum;
    if (!selfSFTD) return done(addLog(ctx, '効果元が不明（トラッシュからデッキの一番下へ）'));
    if (isOwnTrashMoveLocked('self', ctx)) return done(addLog(ctx, 'トラッシュのカードは移動できない'));
    const idxSFTD = ctx.ownerState.trash.indexOf(selfSFTD);
    if (idxSFTD < 0) return done(addLog(ctx, 'このカードがトラッシュにないためデッキへ戻せない'));
    const trashSFTD = [...ctx.ownerState.trash];
    trashSFTD.splice(idxSFTD, 1);
    return done({
      ...addLog({ ...ctx, ownerState: { ...ctx.ownerState, trash: trashSFTD, deck: [...ctx.ownerState.deck, selfSFTD] } },
        `${cardOf(ctx.cardMap, selfSFTD)?.CardName ?? selfSFTD}をトラッシュからデッキの一番下へ`),
      lastProcessedCards: [selfSFTD],
    });
  }

  // OPP_DECK_TOP_REVEAL_TO_BOTTOM（`WXDi-P00-063-E2`）
  // 「対戦相手はデッキの一番上を公開する。**あなたは**それを対戦相手のデッキの一番下に置いてもよい。」
  // ⚠公開そのものは直前の `LOOK_AND_REORDER{owner:'opponent', private:false}` が済ませている＝
  //   ここで出すのは**置くか置かないかの二択だけ**（選ぶのは効果の使用者＝あなた）。
  // 表示: 対戦相手のデッキの一番上を、あなたがそのデッキの一番下に置いてもよい
  if (stub.id === 'OPP_DECK_TOP_REVEAL_TO_BOTTOM') {
    const deckODTB = ctx.otherState.deck;
    if (deckODTB.length === 0) return done(addLog(ctx, '対戦相手のデッキにカードがない'));
    const nameODTB = cardOf(ctx.cardMap, deckODTB[0])?.CardName ?? deckODTB[0];
    const moveODTB: StubAction = { type: 'STUB', id: 'INTERNAL_OPP_DECK_TOP_TO_BOTTOM' };
    const skipODTB: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, `対戦相手のデッキの一番上：${nameODTB}`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'bottom', label: `${nameODTB}をデッキの一番下に置く`, action: moveODTB as EffectAction, available: true },
        { id: 'skip', label: 'そのままにする', action: skipODTB as EffectAction, available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_OPP_DECK_TOP_TO_BOTTOM') {
    const dOD = ctx.otherState.deck;
    if (dOD.length === 0) return done(addLog(ctx, '対戦相手のデッキにカードがない'));
    return done(addLog({ ...ctx, otherState: { ...ctx.otherState, deck: [...dOD.slice(1), dOD[0]] } },
      `${cardOf(ctx.cardMap, dOD[0])?.CardName ?? dOD[0]}を対戦相手のデッキの一番下へ`));
  }

  // OPP_DECK_BOTTOM_MILL（`WXDi-P00-037-E2` 前半）
  // 「対戦相手はデッキの**一番下**のカードをトラッシュに置く。」
  // 🔑後続の「そのカードと同じカード名の対戦相手のシグニ1体をバニッシュ」は、既存の
  //   `TargetFilter.nameEqLastProcessed` が読む＝ここは `lastProcessedCards` に置いた札を残すだけでよい。
  // 表示: 対戦相手のデッキの一番下のカードをトラッシュに置く
  if (stub.id === 'OPP_DECK_BOTTOM_MILL') {
    const deckODBM = ctx.otherState.deck;
    if (deckODBM.length === 0) return done({ ...addLog(ctx, '対戦相手のデッキにカードがない'), lastProcessedCards: [] });
    const bottomODBM = deckODBM[deckODBM.length - 1];
    return done({
      ...addLog({ ...ctx, otherState: {
        ...ctx.otherState,
        deck: deckODBM.slice(0, -1),
        trash: [...ctx.otherState.trash, bottomODBM],
      } }, `対戦相手のデッキの一番下（${cardOf(ctx.cardMap, bottomODBM)?.CardName ?? bottomODBM}）をトラッシュへ`),
      lastProcessedCards: [bottomODBM],
    });
  }

  // ── §5.3 `O-372` 第2バッチ（2026-09-14）＝明示 defer の解体（その2）──────────────────────
  // 🔑**「見ないで選び」は engine では無作為**（既存の規約＝`EffectTarget.blind` ／ `OPP_LRIG_DECK_BLIND_REVEAL`
  //   ／ `OPP_HAND_BLIND_LOOK_TO_DECK_BOTTOM` と同じ）。選ぶ主体が相手でも、**情報が誰にも増えない**ので
  //   ランダム1回で等価になる。

  // MY_LRIG_DECK_BLIND_REVEAL（`PR-K070-E2` 後半）
  // 「対戦相手はあなたのルリグデッキからカード１枚を見ないで選び、あなたはそれを公開する。」
  // ⚠**カードは動かない**（公開するだけ）＝盤面差分はログと `lastProcessedCards` のみ。
  // ⚠既存の `OPP_LRIG_DECK_BLIND_REVEAL` とは**ルリグデッキの持ち主が逆**（あちらは相手のデッキ）。
  // 表示: 対戦相手があなたのルリグデッキからカードを1枚見ないで選び、あなたはそれを公開する
  if (stub.id === 'MY_LRIG_DECK_BLIND_REVEAL') {
    const deckMLB = lrigDeckCardsOf(ctx.ownerState, ctx.cardMap);   // クラフトは「カード」ではない＝選べない
    if (deckMLB.length === 0) return done({ ...addLog(ctx, 'あなたのルリグデッキにカードがない'), lastProcessedCards: [] });
    const pickedMLB = deckMLB[randomInt(deckMLB.length)];
    return done({
      ...addLog(ctx, `対戦相手があなたのルリグデッキから${cardOf(ctx.cardMap, pickedMLB)?.CardName ?? pickedMLB}を見ないで選び、公開した`),
      lastProcessedCards: [pickedMLB],
    });
  }

  // MY_HAND_BLIND_REVEAL（`PR-K078-E2` 前半）
  // 「対戦相手はあなたの手札を１枚見ないで選び、あなたはそれを公開する。」
  // 🔑後続の「それが＜悪魔＞かレベル３以上のシグニの場合」は既存の `LAST_PROCESSED_MATCHES` が読む＝
  //   ここは公開した札を `lastProcessedCards` に残すだけでよい。
  // 🔴旧 live は defer（no-op）で、しかも**後続の【ランサー】付与が無条件**だった＝
  //   「手札が0枚でも／公開したのがレベル1のスペルでも必ずランサー」という過剰実行。
  // 表示: 対戦相手があなたの手札を1枚見ないで選び、あなたはそれを公開する
  if (stub.id === 'MY_HAND_BLIND_REVEAL') {
    const handMHB = ctx.ownerState.hand;
    if (handMHB.length === 0) return done({ ...addLog(ctx, 'あなたの手札がない（公開なし）'), lastProcessedCards: [] });
    const pickedMHB = handMHB[randomInt(handMHB.length)];
    return done({
      ...addLog(ctx, `対戦相手があなたの手札から${cardOf(ctx.cardMap, pickedMHB)?.CardName ?? pickedMHB}を見ないで選び、公開した`),
      lastProcessedCards: [pickedMHB],
    });
  }

  // DRAWN_COUNT_HAND_TO_DECK_BOTTOM（`WXK03-025-E2` 後半）
  // 「この方法で引いたカードの枚数と同じ枚数のカードを手札から好きな順番でデッキの一番下に置く。」
  // 🔑枚数は**実際に引いた枚数**＝直前の `DRAW_PER_FIELD_COUNT{recordDrawn:true}` が
  //   `lastProcessedCards` に残す（デッキ切れで少なく引いた回もそのまま合う）。
  // 🔑置くのは既存の `INTERNAL_HAND_TO_DECK_BOTTOM`（選んだ順＝積まれる順＝「好きな順番で」）。
  // ⚠**0枚なら何もしない**（凍結シグニが無ければドローも戻しも起きない）。
  // 表示: この方法で引いた枚数と同じ枚数のカードを手札から好きな順番でデッキの一番下に置く
  if (stub.id === 'DRAWN_COUNT_HAND_TO_DECK_BOTTOM') {
    const nDCH = (ctx.lastProcessedCards ?? []).length;
    if (nDCH === 0) return done(addLog(ctx, '引いた枚数が0（デッキの一番下に置くカードなし）'));
    const handDCH = ctx.ownerState.hand;
    if (handDCH.length === 0) return done(addLog(ctx, '手札がない（デッキの一番下に置けない）'));
    const countDCH = Math.min(nDCH, handDCH.length);
    return needsInteraction(addLog(ctx, `手札を${countDCH}枚、好きな順番でデッキの一番下に置く`), {
      type: 'SELECT_TARGET',
      candidates: [...handDCH],
      count: countDCH,
      optional: false,
      targetScope: 'self_hand',
      thenAction: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction,
      continuation: ({ type: 'STUB', id: 'INTERNAL_HAND_TO_DECK_BOTTOM' } as StubAction) as EffectAction,
    });
  }

  // SELF_BECOME_ACCE_OF_PLAYED_SIGNI（`WDK17-015-E1`）
  // 「【自】：あなたのシグニ１体が場に出たとき、**このシグニを**それの【アクセ】にしてもよい。」
  // 🔴既存の `ATTACH_ACCE` は**アクセ札の出どころが エナ／手札／ルリグデッキ**の3経路しか無く、
  //   「**場に居る効果元自身**がアクセになる」形は書けない（`fromHand`/`fromEnergy`/`fromLrigDeck` のどれでもない）。
  //   ⇒ ここは STUB ハンドラ1本で書く（新しいアクション型は足さない）。
  // ⚠ホストは `ctx.triggeringCardNum`（＝場に出たシグニ）。**効果元自身がホストになることはない**ので除外する。
  // ⚠アクセ上限は既存の `canAttachSelf`（`collectMultiAcceLimits`）で見る＝上限に達していたら提示しない。
  // 表示: このシグニを、場に出たあなたのシグニの【アクセ】にしてもよい
  if (stub.id === 'SELF_BECOME_ACCE_OF_PLAYED_SIGNI') {
    const selfSBA = ctx.sourceCardNum;
    const hostSBA = ctx.triggeringCardNum;
    if (!selfSBA || !hostSBA || selfSBA === hostSBA) return done(addLog(ctx, 'アクセ化できる組み合わせがない'));
    const signiSBA = ctx.ownerState.field.signi;
    const selfZoneSBA = signiSBA.findIndex(st => st?.at(-1) === selfSBA);
    const hostZoneSBA = signiSBA.findIndex(st => st?.at(-1) === hostSBA);
    if (selfZoneSBA < 0) return done(addLog(ctx, 'このシグニが場にいないためアクセ化できない'));
    if (hostZoneSBA < 0) return done(addLog(ctx, '場に出たシグニが見つからないためアクセ化できない'));
    if (!canAttachSelf(hostSBA, hostZoneSBA)) return done(addLog(ctx, 'アクセ先のシグニはアクセ上限に達している'));
    const hostNameSBA = cardOf(ctx.cardMap, hostSBA)?.CardName ?? hostSBA;
    const applySBA: StubAction = { type: 'STUB', id: 'INTERNAL_SELF_TO_ACCE_OF_TRIGGER' };
    const skipSBA: StubAction = { type: 'STUB', id: 'RULE_REMINDER_TEXT' };
    return needsInteraction(addLog(ctx, `このシグニを${hostNameSBA}の【アクセ】にしますか？`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'acce', label: `${hostNameSBA}の【アクセ】にする`, action: applySBA as EffectAction, available: true },
        { id: 'skip', label: 'しない', action: skipSBA as EffectAction, available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_SELF_TO_ACCE_OF_TRIGGER') {
    const selfIST = ctx.sourceCardNum;
    const hostIST = ctx.triggeringCardNum;
    if (!selfIST || !hostIST) return done(addLog(ctx, 'アクセ化できる組み合わせがない'));
    const fieldIST = ctx.ownerState.field;
    const selfZoneIST = fieldIST.signi.findIndex(st => st?.at(-1) === selfIST);
    const hostZoneIST = fieldIST.signi.findIndex(st => st?.at(-1) === hostIST);
    if (selfZoneIST < 0 || hostZoneIST < 0) return done(addLog(ctx, 'アクセ化できる組み合わせがない'));
    // ⚠**効果元シグニを場から抜く**＝下にカードがあるならスタックの残りはその場に留める
    //   （`removeFromField` と同じ規約＝頂点だけを外す）。
    const stackIST = fieldIST.signi[selfZoneIST]!;
    const signiIST = [...fieldIST.signi] as (string[] | null)[];
    signiIST[selfZoneIST] = stackIST.length > 1 ? stackIST.slice(0, -1) : null;
    const acceIST = cloneAcceSlots(fieldIST);
    acceIST[hostZoneIST] = [...acceCardsAt(fieldIST, hostZoneIST), selfIST];
    const nextIST: PlayerState = {
      ...ctx.ownerState,
      field: { ...fieldIST, signi: signiIST, signi_acce: acceIST },
      acce_just_done: hostIST,
    };
    return done(addLog({ ...ctx, ownerState: nextIST },
      `${cardOf(ctx.cardMap, selfIST)?.CardName ?? selfIST}を${cardOf(ctx.cardMap, hostIST)?.CardName ?? hostIST}の【アクセ】にした`));
  }

  // ── §5.3 `O-372` 第3バッチ（2026-09-14）＝明示 defer の解体（その3）──────────────────────

  // SELF_SIGNI_COLOR_TO_DECLARED（`WX22-042-E1` 後半）
  // 「色１つを宣言する。ターン終了時まで、このシグニは**色を失い**、宣言した色を**得る**。」
  // 🔑受け皿は既存の `signi_color_overrides`（`SIGNI_GAIN_ONE_LRIG_COLOR` と同じ置き場・
  //   寿命は `BattleScreen.tsx:4324` のターン境界リセット＝原文の「ターン終了時まで」と一致）。
  // ⚠**元の色に足すのではなく置き換える**＝原文が「色を失い」と書いている（`SIGNI_GAIN_ONE_LRIG_COLOR`
  //   は「得る」だけなので連結している）。
  // ⚠宣言が無ければ何もしない（fail-closed）。宣言は直前の `DECLARE_COLOR` が `declared_color` へ置く。
  // 表示: このシグニは色を失い、宣言した色を得る（ターン終了時まで）
  if (stub.id === 'SELF_SIGNI_COLOR_TO_DECLARED') {
    const selfSCD = ctx.sourceCardNum;
    const declaredSCD = ctx.ownerState.declared_color;
    if (!selfSCD) return done(addLog(ctx, '効果元が不明（色の置き換えなし）'));
    if (!declaredSCD) return done(addLog(ctx, '宣言された色がない（色の置き換えなし）'));
    const overridesSCD = { ...(ctx.ownerState.signi_color_overrides ?? {}), [selfSCD]: declaredSCD };
    return done(addLog({ ...ctx, ownerState: { ...ctx.ownerState, signi_color_overrides: overridesSCD } },
      `${cardOf(ctx.cardMap, selfSCD)?.CardName ?? selfSCD}は色を失い${declaredSCD}を得た`));
  }

  // OPTIONAL_SELF_MILL_TOP（`WX24-P4-085-E1` 前半）
  // 「あなたのデッキの一番上のカードをトラッシュに置いて**もよい**。」
  // 🔑後半「この方法でトラッシュに置かれた**シグニのレベル１につき**対戦相手のデッキの上から１枚」は
  //   既存の `{$ref:'last_processed_level_sum'}` が読む＝ここは落とした札を `lastProcessedCards` に残すだけ。
  // ⚠**スキップしたら空にする**＝残すと前のステップの札のレベルで相手のデッキが削れる（無から有の過剰実行）。
  // 表示: あなたのデッキの一番上のカードをトラッシュに置いてもよい
  if (stub.id === 'OPTIONAL_SELF_MILL_TOP') {
    const deckOSM = ctx.ownerState.deck;
    if (deckOSM.length === 0) return done({ ...addLog(ctx, 'デッキにカードがない'), lastProcessedCards: [] });
    const topOSM = deckOSM[0];
    const nameOSM = cardOf(ctx.cardMap, topOSM)?.CardName ?? topOSM;
    // 🔴**共有ログに名前を書かない**＝置くのを断ればその札はデッキに残る＝相手は知りようがない（`V-286`）。
    //   ⚠選択肢ラベルには残す（`EffectInteractionModal` は応答者にしか描かない＝漏れない）。
    return needsInteraction(addLog(ctx, 'デッキの一番上をトラッシュに置きますか？'), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'mill', label: `${nameOSM}をトラッシュに置く`,
          action: ({ type: 'STUB', id: 'INTERNAL_SELF_MILL_TOP_APPLY' } as StubAction) as EffectAction, available: true },
        { id: 'skip', label: '置かない',
          action: ({ type: 'STUB', id: 'INTERNAL_SELF_MILL_TOP_SKIP' } as StubAction) as EffectAction, available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_SELF_MILL_TOP_APPLY') {
    const deckAPP = ctx.ownerState.deck;
    if (deckAPP.length === 0) return done({ ...addLog(ctx, 'デッキにカードがない'), lastProcessedCards: [] });
    const topAPP = deckAPP[0];
    return done({
      ...addLog({ ...ctx, ownerState: { ...ctx.ownerState, deck: deckAPP.slice(1), trash: [...ctx.ownerState.trash, topAPP] } },
        `${cardOf(ctx.cardMap, topAPP)?.CardName ?? topAPP}をデッキの一番上からトラッシュへ`),
      lastProcessedCards: [topAPP],
    });
  }
  if (stub.id === 'INTERNAL_SELF_MILL_TOP_SKIP') {
    // 🔴**空にするのが要**＝残すと後続の「レベル1につき」が前のステップの札を読む。
    return done({ ...addLog(ctx, 'デッキの一番上を置かなかった'), lastProcessedCards: [] });
  }

  // PLACE_LOOKED_CARD_UNDER_SIGNI（`WXK08-084-E1`）
  // 「あなたの＜ウェポン＞のシグニ１体を**対象とし**、あなたのデッキの上からカードを２枚見る。
  //   その中から１枚を**それの**下に置く。残りをデッキの一番下に置く。」
  // 🔴置き先は**効果元ではなく対象のシグニ**＝`PLACE_UNDER_SOURCE_SIGNI` の既定（効果元の下）では原文と違う。
  //   ⇒ ①対象を選ぶ ②公開2枚から1枚を選ぶ ③残りをデッキの一番下へ、の3段で書く。
  // ⚠置き先フィルタは payload（`placeUnderHostFilter`）＝engine が原文を読み直さない。
  // 表示: あなたの対象のシグニ1体を選び、デッキの上から2枚のうち1枚をその下に置き、残りをデッキの一番下に置く
  if (stub.id === 'PLACE_LOOKED_CARD_UNDER_SIGNI') {
    const hostFilterPLC = stub.placeUnderHostFilter;
    const candsPLC = fieldCandidatesByOwner('self', hostFilterPLC, ctx).cands;
    if (candsPLC.length === 0) return done(addLog(ctx, '置き先にできるシグニが場にいない'));
    const selectedPLC = (ctx.lastProcessedCards ?? []).find(cn => candsPLC.includes(cn));
    if (!selectedPLC) {
      return needsInteraction(addLog(ctx, 'カードを下に置くシグニを選ぶ'), {
        type: 'SELECT_TARGET', candidates: candsPLC, count: 1, optional: false, targetScope: 'self_field',
        thenAction: ({ type: 'STUB', id: 'RULE_REMINDER_TEXT' } as StubAction) as EffectAction,
        continuation: ({ ...stub } as StubAction) as EffectAction,
      });
    }
    // 公開2枚（デッキの上から）。1枚しか無ければそれを置く。
    const lookPLC = ctx.ownerState.deck.slice(0, 2);
    if (lookPLC.length === 0) return done(addLog(ctx, 'デッキにカードがない'));
    const optsPLC = lookPLC.map(cn => ({
      id: `under_${cn}`,
      label: `${cardOf(ctx.cardMap, cn)?.CardName ?? cn}を下に置く`,
      action: ({ type: 'STUB', id: 'INTERNAL_LOOKED_CARD_UNDER_APPLY',
        value: `${selectedPLC}:${cn}` } as StubAction) as EffectAction,
      available: true,
    }));
    // 🆕🔴**§5.1 `V-286`＝原文は「デッキの上からカードを２枚**見る**」**＝共有ログに中身を書かない。
    //   🔑中身は上の選択肢ラベル（`${名}を下に置く`）が配る＝`EffectInteractionModal` は応答者にしか描かない。
    return needsInteraction(logLooked(ctx, `デッキの上から${lookPLC.length}枚`, lookPLC),
      { type: 'CHOOSE', options: optsPLC, count: 1 });
  }
  if (stub.id === 'INTERNAL_LOOKED_CARD_UNDER_APPLY') {
    const valILU = typeof stub.value === 'string' ? stub.value : '';
    const [hostILU, pickILU] = valILU.split(':');
    if (!hostILU || !pickILU) return done(addLog(ctx, '引数不正（シグニの下に置く）'));
    const lookedILU = ctx.ownerState.deck.slice(0, 2);
    const restILU = lookedILU.filter(cn => cn !== pickILU);
    // ⚠**公開した2枚をまとめてデッキから抜き**、残りを一番下へ回す（原文「残りをデッキの一番下に置く」）。
    const newDeckILU = [...ctx.ownerState.deck.slice(lookedILU.length), ...restILU];
    // 🆕§5.3 `O-542`(b)＝置き先はチアゾーンのシグニでもよい（候補の `fieldCandidatesByOwner` は既にチアゾーン込み＝
    //   🔴旧はここの `findIndex` が -1 で「置き先のシグニが場にいない」になり、選べるのに置けなかった）。
    const ownerILU = placeUnderFieldSigni({ ...ctx.ownerState, deck: newDeckILU }, hostILU, [pickILU]);
    if (!ownerILU) return done(addLog(ctx, '置き先のシグニが場にいない'));
    return done(addLog({
      ...ctx,
      ownerState: ownerILU,
      // 🔴**見た2枚はどちらも非公開**＝下に置く札の名前を書かない（置き先のシグニは場＝公開なので残す）。
    }, `カード１枚を${cardOf(ctx.cardMap, hostILU)?.CardName ?? hostILU}の下に置き、残り${restILU.length}枚をデッキの一番下へ`));
  }

  // OPP_SPLIT_HAND_TWO_PILES（`WX25-P2-022-E2`）
  // 「対戦相手は手札を裏向きで２つの束に分ける。あなたはどちらかの束を選び、対戦相手はその束を捨てる。」
  // 🔑**先例と同じ骨格**＝`OPP_SPLIT_LRIG_DECK_LOOK_PILE_ARTS_TO_LRIG_TRASH`（§5.3 `O-307`）の
  //   ゾーンを `lrig_deck` → `hand` に、3段目を「見る」→「捨てさせる」に替えただけ。
  //   **新しい pending 型は足さない**＝既存2部品で原文の情報公開範囲がそのまま出る：
  //   ①分割＝`opp_hand` × `opponentResponds` の SELECT_TARGET（**応答者だけに中身が見える**）。
  //     選んだカードが束A、残りが束B。0枚の束も作れる（`optional`）。
  //   ②束の選択＝効果使用者の CHOOSE。**見出しは枚数だけ**＝裏向き（中身を見ないで選ぶ）。
  // ⚠**ctx の視点は反転しない**＝候補も適用先も `ctx.otherState`（`opponentResponds` は誰がクリックするかだけ）。
  // 表示: 対戦相手は手札を裏向きで2つの束に分け、あなたが選んだ束を対戦相手が捨てる
  if (stub.id === 'OPP_SPLIT_HAND_TWO_PILES') {
    const handOSH = ctx.otherState.hand;
    if (handOSH.length === 0) {
      return done(addLog({ ...ctx, lastProcessedCards: [] }, '対戦相手の手札がない（束に分けられない）'));
    }
    return selectOrInteract(handOSH, handOSH.length, true, 'opp_hand',
      { type: 'STUB', id: 'INTERNAL_NOOP', pickVerb: '束Aにする' } as StubAction,
      { type: 'STUB', id: 'INTERNAL_HAND_PILES_CHOOSE' } as StubAction,
      addLog(ctx, '対戦相手は手札を裏向きで2つの束に分ける（選んだカードが束A・残りが束B）'), true);
  }
  if (stub.id === 'INTERNAL_HAND_PILES_CHOOSE') {
    const handHPC = ctx.otherState.hand;
    const pickedHPC = new Set((ctx.lastProcessedCards ?? []).filter(n => handHPC.includes(n)));
    const pileAHPC = handHPC.filter(n => pickedHPC.has(n));
    const pileBHPC = handHPC.filter(n => !pickedHPC.has(n));
    const discardPile = (pileCards: string[]): EffectAction =>
      ({ type: 'STUB', id: 'INTERNAL_HAND_PILE_DISCARD', pileCards } as StubAction as EffectAction);
    return needsInteraction(addLog({ ...ctx, lastProcessedCards: [] },
      `対戦相手は束A${pileAHPC.length}枚・束B${pileBHPC.length}枚に分けた`), {
      type: 'CHOOSE', count: 1,
      options: [
        { id: 'hand_pile_a', label: `束A（${pileAHPC.length}枚）を捨てさせる`, action: discardPile(pileAHPC), available: true },
        { id: 'hand_pile_b', label: `束B（${pileBHPC.length}枚）を捨てさせる`, action: discardPile(pileBHPC), available: true },
      ],
    });
  }
  if (stub.id === 'INTERNAL_HAND_PILE_DISCARD') {
    const handHPD = ctx.otherState.hand;
    const pileHPD = (stub.pileCards ?? []).filter(n => handHPD.includes(n));
    if (oppZoneMoveBlocked('hand', 'opponent', ctx, 'trash')) return done({ ...addLog(ctx, '手札保護により効果なし'), lastProcessedCards: [] });
    if (pileHPD.length === 0) return done({ ...addLog(ctx, '選んだ束は0枚（捨てるカードなし）'), lastProcessedCards: [] });
    const nextHPD: PlayerState = {
      ...ctx.otherState,
      hand: handHPD.filter(n => !pileHPD.includes(n)),
      trash: [...ctx.otherState.trash, ...pileHPD],
      // 🔑相手側から見れば「対戦相手の効果によって」手札を失った（`HAND_TRASHED_BY_OPP` 等の材料）。
      ...handDiscardedMark(ctx.otherState, ctx.ownerState, pileHPD),
      hand_discarded_just_by_opp: true,
      hand_trashed_by_opp_this_turn: (ctx.otherState.hand_trashed_by_opp_this_turn ?? 0) + pileHPD.length,
    };
    return done({
      ...addLog({ ...ctx, otherState: nextHPD }, `対戦相手は選ばれた束${pileHPD.length}枚を捨てた`),
      lastProcessedCards: pileHPD,
    });
  }

  return null;
}

/** `PLACE_TRASH_SIGNI_UNDER_ALL_WEAPON` の1体ぶん＝`zones[0]` の＜ウェポン＞の下に置くトラッシュのシグニを選ばせる（残りは value で持ち越す）。 */
function askPtsuawPlace(ctx: ExecCtx, zones: number[]): ExecResult {
  const trashSigni = ctx.ownerState.trash.filter(cn => isSigniCard(ctx.cardMap.get(cn)));
  if (trashSigni.length === 0) return done(addLog(ctx, 'トラッシュにシグニなし'));
  const [zone] = zones;
  return needsInteraction(addLog(ctx, `ウェポン（${zone === 3 ? 'チアゾーン' : `ゾーン${zone + 1}`}）下にトラッシュシグニを置く`), {
    type: 'SELECT_TARGET',
    candidates: trashSigni,
    count: 1,
    optional: false,
    targetScope: 'self_trash',
    thenAction: ({ type: 'STUB', id: 'INTERNAL_PTSUAW_PLACE', value: zones.join(',') } as StubAction) as EffectAction,
  });
}
