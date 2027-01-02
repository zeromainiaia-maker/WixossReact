// シグニ起動効果【起】コスト支払いモーダル（エナ/手札捨て/チャーム/エナトラッシュ/場トラッシュ/ビート等の複合コスト）。BattleScreen.tsx から Stage 1 で抽出。
import { canAddToSelection } from '../../../engine/execUtils';
import { constraintNote, filterNoun, signiNoun } from '../ui/filterText';
import { restCostLabels } from '../cost/costLabels';
import { payerAffordFields } from '../gate/artsUseGate';
import { createPortal } from 'react-dom';
import { useState, type Dispatch, type SetStateAction } from 'react';
import type { CardEffect } from '../../../types/effects';
import { getCardNum, cardOf, matchesFilter, analyzeBeatSigniCost, beatSigniCostCount } from '../../../engine/effectExecutor';
import { canSatisfyDiscardGroups } from '../../../engine/execUtils';
import { collectIncreaseActCost } from '../../../engine/effectEngine';
import { C } from '../../../components/BoardComponents';
import { fmtDiscardFilterLabel, fmtHandDiscardSigniLabel, matchesHandDiscardSigni, handDiscardSigniCostSatisfied, canAddHandDiscardSigniIndex, energyCostToString, isEnergyPaymentSelectionValid, isMultiEna, energyTrashCostSatisfied, canAddEnergyTrashIndex, trashExileCostSatisfied, canAddTrashExileIndex } from '../cost/costs';
import { fieldTrashGroupsSatisfied, fieldTrashGroupsSelectableZones, fieldTrashSelectableZones } from '../gate/fieldLimit';
import { activateCostZeroApplies } from '../cost/activateCostZero';
import { payUnderAnySigniTrash, payUnderSelfTrash, underAnySigniCostCandidates, underSelfCostCandidates } from '../cost/underAnySigniCost';
import { attachedOrUnderCostCandidates, payAttachedOrUnderTrash } from '../cost/attachedOrUnderCost';
import { lrigDownCandidates, payLrigDownCost, fmtLrigDownCostLabel } from '../cost/lrigDownCost';
import { fieldDownCandidates } from '../cost/fieldDownCost';
import { energyPayEntryLabel } from '../cost/energyPaySource';
import type { BattleModalCtx } from './types';
import { OppVirusPicker } from './OppVirusPicker';
import { deckTrashAffordable } from '../cost/deckTrashCost';
import { oppVirusChoiceNeeded, ownCharmCandidates, ownAcceCandidates, ownCostChoiceNeeded, exceedPoolOf, exceedColorsSatisfied } from '../cost/costs';
import { CostCardPicker } from './CostCardPicker';
import { CardThumb } from './CardThumb';
import { PICK_TINT, confirmColor, pickBorder, pickCardStyle } from '../ui/pickStyle';
import { PickMark } from './PickMark';
import { backdropCancel } from '../ui/modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalCardHead, ModalTitle } from './ModalParts';

interface SigniActivatedModalProps {
  ctx: BattleModalCtx;
  pendingSigniActivated: { cardNum: string; effect: CardEffect } | null;
  setPendingSigniActivated: Dispatch<SetStateAction<{ cardNum: string; effect: CardEffect } | null>>;
  selectedSigniActivatedCost: Set<number>;
  setSelectedSigniActivatedCost: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedDiscard: Set<number>;
  setSelectedSigniActivatedDiscard: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedDiscardVar: Set<number>;
  setSelectedSigniActivatedDiscardVar: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedFieldTrash: Set<number>;
  setSelectedSigniActivatedFieldTrash: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedUnderTrash: Set<string>;
  setSelectedSigniActivatedUnderTrash: Dispatch<SetStateAction<Set<string>>>;
  selectedSigniActivatedEnergyTrash: Set<number>;
  setSelectedSigniActivatedEnergyTrash: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedTrashExile: Set<number>;
  setSelectedSigniActivatedTrashExile: Dispatch<SetStateAction<Set<number>>>;
  selectedSigniActivatedBeat: Set<number>;
  setSelectedSigniActivatedBeat: Dispatch<SetStateAction<Set<number>>>;
  signiActCharmTrashVar: number;
  setSigniActCharmTrashVar: Dispatch<SetStateAction<number>>;
  keySubstituteEnabled: boolean;
  setKeySubstituteEnabled: Dispatch<SetStateAction<boolean>>;
  executeSigniActivated: (cardNum: string, effect: CardEffect, costIndices: Set<number>, discardCostIndices: Set<number>, useKeySub?: boolean, discardVarIndices?: Set<number>, energyTrashIndices?: Set<number>, trashExileIndices?: Set<number>, fieldTrashZones?: Set<number>, beatZones?: Set<number>, underTrashKeys?: Set<string>, virusZones?: number[], charmPicks?: string[], accePicks?: string[], exceedPicks?: string[], lrigDownPicks?: string[], fieldDownPicks?: string[]) => void;
}

export function SigniActivatedModal(p: SigniActivatedModalProps) {
  // 🆕2026-09-29＝取り除く【ウィルス】のゾーン（カード＋効果ごと。別の効果を開いたら空に戻る）
  const [virusPick, setVirusPick] = useState<{ key: string; zones: number[] }>({ key: '', zones: [] });
  // 🆕2026-09-29＝コストで置く【チャーム】／【アクセ】（カード＋効果ごと）
  const [cardPick, setCardPick] = useState<{ key: string; charm: string[]; acce: string[] }>({ key: '', charm: [], acce: [] });
  // 🆕2026-12-13＝エクシードで置くルリグの下のカード（選ばなければ色指定を満たして下から）。
  const [exceedPick, setExceedPick] = useState<{ key: string; picks: string[] }>({ key: '', picks: [] });
  const [lrigDownPick, setLrigDownPick] = useState<{ key: string; picks: string[] }>({ key: '', picks: [] });
  // 🆕2026-12-25＝コスト（`fieldDown`）でダウンするシグニ（旧＝選べず左から順）。
  const [fieldDownPick, setFieldDownPick] = useState<{ key: string; picks: string[] }>({ key: '', picks: [] });
  const { myArtsPayerCtx, my, op, isMyTurn, loading, battleCards, battleCardMap, effectsMap, myEnaAllMulti, myEnaMultiStripped, myEnergyTrashSubInfo, myWholeEnergySubstitutes , myEnergyPayPool } = p.ctx;
  const { pendingSigniActivated, setPendingSigniActivated, selectedSigniActivatedCost, setSelectedSigniActivatedCost, selectedSigniActivatedDiscard, setSelectedSigniActivatedDiscard, selectedSigniActivatedDiscardVar, setSelectedSigniActivatedDiscardVar, selectedSigniActivatedFieldTrash, setSelectedSigniActivatedFieldTrash, selectedSigniActivatedUnderTrash, setSelectedSigniActivatedUnderTrash, selectedSigniActivatedEnergyTrash, setSelectedSigniActivatedEnergyTrash, selectedSigniActivatedTrashExile, setSelectedSigniActivatedTrashExile, selectedSigniActivatedBeat, setSelectedSigniActivatedBeat, signiActCharmTrashVar, setSigniActCharmTrashVar, keySubstituteEnabled, setKeySubstituteEnabled, executeSigniActivated } = p;
  const cancel = () => {
    setPendingSigniActivated(null);
    setSelectedSigniActivatedCost(new Set());
    setSelectedSigniActivatedDiscard(new Set());
    setKeySubstituteEnabled(false);
    setSelectedSigniActivatedFieldTrash(new Set());
    setSelectedSigniActivatedUnderTrash(new Set());
    setSelectedSigniActivatedDiscardVar(new Set());
    setSigniActCharmTrashVar(0);
    setSelectedSigniActivatedEnergyTrash(new Set());
    setSelectedSigniActivatedTrashExile(new Set());
    setSelectedSigniActivatedBeat(new Set());
  };
  return (
    <>
      {pendingSigniActivated && createPortal(
        <div {...backdropCancel(cancel, loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 4000,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {/* カード情報 */}
            {(() => {
              const card = battleCardMap.get(pendingSigniActivated.cardNum);
              const eff  = pendingSigniActivated.effect;
              // 🆕§5.6 `C-0`＝判定は `activateCostZero.ts` の1本（トラッシュ【起】・CPU と同じ funnel）。
              const isCostZeroByEffect = activateCostZeroApplies(my, pendingSigniActivated.cardNum);
              const energyTotal = isCostZeroByEffect ? 0 : (eff.cost?.energy ?? []).reduce((s, c) => s + c.count, 0);
              const actDiscardGroups = eff.cost?.discardGroups;
              // 🆕**`handDiscardSigni`（「手札から＜X＞のシグニをN枚捨てる」）を手札捨てコストに合流**（§5.3 `O-46`）。
              //   ⚠これが無いと**枚数要求が 0 になり、選択させないまま「発動」できる**＝コストの踏み倒し。
              //   実測＝`WX21-043-E2`（＜毒牙＞1枚）／`WXDi-P16-085-E1`（レベル1のシグニ1枚）。
              //   ⚠`discard` との**同時指定は無い**（parser は片方しか立てない）ので枚数は加算でよい。
              const actHandDiscardSigni = eff.cost?.handDiscardSigni;
              // 🆕§5.7 `S-31` ② 第6段＝**`handBottomDeck`（手札をデッキの一番下へ）も同じ選択UIで払う**。
              //   🔴旧＝この UI が出ず、**1枚も選ばないまま「発動」でき、支払いもどこにも無かった**（踏み倒し）。
              //   ⚠**行き先だけが違う**（トラッシュではなくデッキの一番下）＝支払いは別 funnel（`handBottomDeckCost.ts`）。
              const actHandBottomDeck = eff.cost?.handBottomDeck ?? 0;
              const discardNeeded = actDiscardGroups
                ? actDiscardGroups.reduce((s, g) => s + g.count, 0)
                : (eff.cost?.discard ?? 0) + (actHandDiscardSigni?.count ?? 0) + actHandBottomDeck;
              const actDiscardFilter = eff.cost?.discardFilter;
              const actFilterLabel = actDiscardGroups
                ? actDiscardGroups.map(g => `${fmtDiscardFilterLabel(g.filter) || 'カード'}${g.count}枚`).join('と')
                : fmtDiscardFilterLabel(actDiscardFilter);
              // 🔴`parseGrowCost` は《色》×N 形式しか読まない＝素の `赤1` を渡すと**コストが空と解釈され色の照合が丸ごと効かない**
              //   （枚数だけ合っていれば任意の色で払えた・2026-08-18 続き551 に golden が検出）。変換は `energyCostToString` に一本化する。
              const costStr = isCostZeroByEffect ? '' : energyCostToString(eff.cost?.energy ?? []);
              const keySubCount = (!isCostZeroByEffect && keySubstituteEnabled && myEnergyTrashSubInfo.keySubInstId) ? 2 : 0;
              // INCREASE_ACT_ABILITY_COST: 相手フィールドが持つ場合、自分のターン中に起動能力コスト+1
              const actCostExtra = isCostZeroByEffect ? 0 : collectIncreaseActCost(op, isMyTurn, effectsMap);
              const actExtraCosts: { color: string; count: number }[] =
                actCostExtra > 0 ? [{ color: '無', count: actCostExtra }] : [];
              const adjustedTotal = Math.max(0, energyTotal + actCostExtra - keySubCount);
              const selectedNums = [...selectedSigniActivatedCost].map(i => myEnergyPayPool[i].cardNum);
              const energyOk = energyTotal === 0 && actCostExtra === 0
                ? true
                : isEnergyPaymentSelectionValid({
                    ...payerAffordFields(myArtsPayerCtx, my),
                    selectedEnergyNums: selectedNums, cards: battleCards, baseCost: costStr,
                    extraCosts: actExtraCosts,
                    extraWildCount: keySubCount,
                    // 🆕2026-12-26＝「無色ではないカードでしか支払えない」（`WX20-027-E3`）。
                    ...(eff.cost?.nonColorlessPayOnly ? { banColorlessPay: true } : {}),
                  });
              const actDiscardVar = eff.cost?.discardVariable;
              const discardVarOk = actDiscardVar
                ? (selectedSigniActivatedDiscardVar.size >= actDiscardVar.min)
                : true;
              const discardOk = eff.cost?.discardAll
                ? true // 手札をすべて捨てる：選択不要・常に支払い可能
                : actDiscardVar
                  ? discardVarOk
                  : actDiscardGroups
                    ? (selectedSigniActivatedDiscard.size === discardNeeded &&
                       canSatisfyDiscardGroups([...selectedSigniActivatedDiscard].map(i => battleCardMap.get(my.hand[i])), actDiscardGroups))
                    : selectedSigniActivatedDiscard.size >= discardNeeded
                      // `handDiscardSigni` は**枚数だけでなく中身**（色／クラス／レベル）も条件。
                      && (!actHandDiscardSigni || [...selectedSigniActivatedDiscard]
                        .every(i => matchesHandDiscardSigni(cardOf(battleCardMap, my.hand[i]), actHandDiscardSigni)))
                      // 🆕§5.3 `O-108`＝**集合制約**（「それぞれ名前の異なる」）。可否ゲートと同じ関数を通す。
                      && handDiscardSigniCostSatisfied(my.hand, selectedSigniActivatedDiscard, actHandDiscardSigni, battleCardMap);
              // 《コインアイコン》コスト（リル//メモリア等の【起】コイン）
              const coinNeededAct = isCostZeroByEffect ? 0 : (eff.cost?.coin ?? 0);
              const coinOkAct = coinNeededAct === 0 || (my.coins ?? 0) >= coinNeededAct;
              const virusNeededAct = eff.cost?.removeOppVirus ?? 0;
              const actVirusKey = `${pendingSigniActivated.cardNum}:${eff.effectId}`;
              const actVirusNeedSelect = oppVirusChoiceNeeded(op, virusNeededAct);
              const actVirusZones = virusPick.key === actVirusKey ? virusPick.zones : [];
              const actVirusSelectOk = !actVirusNeedSelect || actVirusZones.length === virusNeededAct;
              // 🆕2026-12-13（§5.8 `WXK10-082`）＝可変枚数（`charmTrashVariable`）も選んだ枚数ぶん、置く【チャーム】を選ぶ（【出】の画面と同じ）。
              const actCharmNeed = (eff.cost?.charmTrash ?? 0) || (eff.cost?.charmTrashVariable ? signiActCharmTrashVar : 0);
              const actAcceNeed = eff.cost?.acceTrash ?? 0;
              const actCharmCands = ownCharmCandidates(my, eff.cost?.charmTrashSelf ? pendingSigniActivated.cardNum : undefined);
              const actAcceCands = ownAcceCandidates(my);
              const actCharmNeedSelect = ownCostChoiceNeeded(actCharmCands, actCharmNeed);
              const actAcceNeedSelect = ownCostChoiceNeeded(actAcceCands, actAcceNeed);
              const actCardPick = cardPick.key === actVirusKey ? cardPick : { key: actVirusKey, charm: [], acce: [] };
              const actCardSelectOk = (!actCharmNeedSelect || actCardPick.charm.length === actCharmNeed)
                && (!actAcceNeedSelect || actCardPick.acce.length === actAcceNeed)
                && actAcceCands.length >= actAcceNeed;
              const actExceedNeed = eff.cost?.exceed ?? 0;
              const actExceedPool = actExceedNeed > 0 ? exceedPoolOf(my) : [];
              const actExceedNeedSelect = actExceedNeed > 0 && actExceedPool.length > actExceedNeed;
              const actExceedPicks = exceedPick.key === actVirusKey ? exceedPick.picks : [];
              const actExceedOk = actExceedPicks.length === 0
                || (actExceedPicks.length === actExceedNeed && exceedColorsSatisfied(actExceedPicks, eff.cost?.exceedColors, battleCardMap));
              const virusOkAct = virusNeededAct === 0 || (op.field.signi_virus ?? []).reduce((s, v) => s + v, 0) >= virusNeededAct;
              const charmTrashNActM = eff.cost?.charmTrash ?? 0;
              const charmOkAct = charmTrashNActM === 0 || actCharmCands.length >= charmTrashNActM;
              const charmVarActCostM = eff.cost?.charmTrashVariable;
              const totalActCharmsM = (my.field.signi_charms ?? []).filter(Boolean).length;
              const charmVarActOk = !charmVarActCostM || signiActCharmTrashVar >= charmVarActCostM.min;
              // energyTrash: エナゾーンから指定カードN枚コスト
              const actEnergyTrashCost = eff.cost?.energyTrash;
              // ⚠枚数だけでなく**集合制約**（「それぞれレベルの異なる」等）も見る＝共有判定は `costs.ts` の1本
              const actEnergyTrashOk = energyTrashCostSatisfied(my.energy, selectedSigniActivatedEnergyTrash, actEnergyTrashCost, battleCardMap);
              // trashExile: トラッシュからカードをゲーム除外コスト
              const actTrashExileCost = eff.cost?.trashExile;
              // ⚠枚数だけでなく**集合制約**（「それぞれ名前の異なるスペル3枚」）も見る（§5.3 `O-206`）＝
              //   共有判定は `costs.ts` の1本（`LrigGrantedModal` と写経しない）。
              const actTrashExileOk = trashExileCostSatisfied(my.trash, selectedSigniActivatedTrashExile, actTrashExileCost, battleCardMap);
              // fieldTrash: 場のシグニをコストでトラッシュ（excludeSelf=効果元自身を除く。WX03-035等）
              // 🆕fieldBanish（§5.3 `O-67`・`WX05-044-E1`）は**同じゾーン選択UI**を使う（parser が片方しか
              // 立てないので state を共用できる）。⚠**行き先だけが違う**（エナゾーン）＝支払いは
              // `payFieldBanishCost`／ラベルも「バニッシュ」に切り替える。
              // 🆕`fieldToDeckTop`（§5.3 `O-256`）も**同じゾーン選択UI**を使う。⚠行き先だけが違う
              //   （デッキの一番上＝引き直せる）ので、支払いは `payFieldToDeckTopCost`／ラベルも書き分ける。
              const actFieldBanishCost = eff.cost?.fieldBanish;
              const actFieldToDeckTopCost = eff.cost?.fieldToDeckTop;
              const actFieldTrashCost = eff.cost?.fieldTrash ?? actFieldBanishCost ?? actFieldToDeckTopCost;
              const actFieldIsBanish = !eff.cost?.fieldTrash && !!actFieldBanishCost;
              const actFieldIsDeckTop = !eff.cost?.fieldTrash && !actFieldBanishCost && !!actFieldToDeckTopCost;
              const actFieldTrashGroups = eff.cost?.fieldTrashGroups;
              const actSelfZoneFt = my.field.signi.findIndex(s => s?.at(-1) === pendingSigniActivated.cardNum);
              const actFtNeeded = actFieldTrashGroups
                ? actFieldTrashGroups.reduce((s, g) => s + g.count, 0)
                : (actFieldTrashCost?.count ?? 0);
              // ⚠可否ゲート（`signiActivateGate`）と同じ関数を通す。
              const actFtSelectableZones = actFieldTrashGroups
                ? fieldTrashGroupsSelectableZones(actFieldTrashGroups, my, battleCardMap)
                : fieldTrashSelectableZones(actFieldTrashCost, my, battleCardMap, actSelfZoneFt, actFieldIsBanish || actFieldIsDeckTop);
              // 🆕**「N体まで」＝可変枚数**（§5.3 `O-271`）＝`fieldTrash` にだけ付く（`fieldBanish`/`fieldToDeckTop` には無い）。
              const actFtUpTo = eff.cost?.fieldTrash?.upToCount === true;
              const actFieldTrashOk = actFieldTrashGroups
                ? fieldTrashGroupsSatisfied(actFieldTrashGroups, [...selectedSigniActivatedFieldTrash], my.field.signi, battleCardMap)
                : (actFtNeeded === 0
                  || (actFtUpTo ? selectedSigniActivatedFieldTrash.size <= actFtNeeded
                    : selectedSigniActivatedFieldTrash.size === actFtNeeded));
              const actUnderTrashCost = eff.cost?.underSelfTrash;
              // 🆕§5.7 `S-31` ② 第5段＝「**あなたのシグニの下から**」（全ゾーン版・`WXEX1-61-E2` ほか）。
              //   ⚠**キーの形（`"<ゾーン>:<添字>"`）が同じ**なので選択 state と下の UI を共用し、
              //     候補の出どころと可否判定だけ差し替える（parser は2つを同時に立てない）。
              const actUnderAnyCost = eff.cost?.underAnySigniTrash;
              const actUnderZone = my.field.signi.findIndex(stack => stack?.at(-1) === pendingSigniActivated.cardNum);
              const actUnderCandidates = actUnderAnyCost
                ? underAnySigniCostCandidates(my)
                : actUnderTrashCost && actUnderZone >= 0
                  ? underSelfCostCandidates(my, actUnderZone, battleCardMap, actUnderTrashCost.filter)
                  : [];
              const actUnderTrashOk = actUnderAnyCost
                ? payUnderAnySigniTrash(my, selectedSigniActivatedUnderTrash, actUnderAnyCost.count) !== null
                : !actUnderTrashCost || (actUnderZone >= 0 && payUnderSelfTrash(
                  my, actUnderZone, selectedSigniActivatedUnderTrash, actUnderTrashCost.count, battleCardMap,
                  actUnderTrashCost.filter, actUnderTrashCost.selectionConstraint,
                ) !== null);
              // 🆕§5.3 `O-313`（2026-09-12・`WXK10-018-E2`）＝「シグニに**付いている**カード1枚か
              //   **下にある**カード1枚をトラッシュ」。
              // ⚠**選択 state は `selectedSigniActivatedUnderTrash` を共用する**（同じ効果に両方の
              //   コストが載ることは無い＝live 実測）。ただし**中身の型が違う**＝
              //   `underSelfTrash` は `"<zone>:<index>"` キー／こちらは**カードの instanceId**。
              //   どちらを見るかは `eff.cost` の側で決まるので取り違えない。
              const actAttachedCost = eff.cost?.attachedOrUnderTrash;
              const actAttachedCandidates = actAttachedCost ? attachedOrUnderCostCandidates(my) : [];
              const actAttachedOk = !actAttachedCost || payAttachedOrUnderTrash(
                my, selectedSigniActivatedUnderTrash, actAttachedCost.count) !== null;
              // beat_signi: 「他の/任意」シグニを【ビート】にする対象のゾーン選択（候補が必要数より多いとき）
              const actBeatCost = analyzeBeatSigniCost(my, pendingSigniActivated.cardNum, battleCardMap, eff.cost?.beat_signi ?? 0);
              const actBeatNeedSelect = beatSigniCostCount(eff.cost?.beat_signi) > 0 && actBeatCost.otherPart > 0 && actBeatCost.eligibleOtherZones.length > actBeatCost.otherPart;
              const actBeatSelectOk = !actBeatNeedSelect || selectedSigniActivatedBeat.size === actBeatCost.otherPart;
              // lrigDown: アップ状態のルリグN体をダウンするコスト（自動支払い）。支払い可否は実際の
              // 支払い関数に判定させる（centerOnly / level の条件を UI 側で写経しない）。タスク12(cviii)
              const actLrigDownCost = eff.cost?.lrigDown;
              const actLrigDownOk = !actLrigDownCost || payLrigDownCost(my, actLrigDownCost, battleCardMap) !== null;
              // 🆕2026-12-24＝どのルリグをダウンするかは選ぶ（旧＝センターから順に自動）。
              const actLrigDownCands = actLrigDownCost ? lrigDownCandidates(my, actLrigDownCost, battleCardMap) : [];
              const actLrigDownNeedSelect = !!actLrigDownCost && ownCostChoiceNeeded(actLrigDownCands, actLrigDownCost.count);
              const actLrigDownPicks = lrigDownPick.key === actVirusKey ? lrigDownPick.picks : [];
              const actFieldDownCost = eff.cost?.fieldDown;
              // 《ダウン》も一緒に払う効果では、このシグニ自身は先にダウンしている＝候補に出さない（支払いと同じ順）。
              const actSelfDownView = eff.cost?.down_self
                ? { ...my, field: { ...my.field, signi_down: my.field.signi.map((s, zi) => (my.field.signi_down?.[zi] ?? false) || s?.at(-1) === pendingSigniActivated.cardNum) } }
                : my;
              const actFieldDownCands = actFieldDownCost ? fieldDownCandidates(actSelfDownView, actFieldDownCost, battleCardMap, pendingSigniActivated.cardNum) : [];
              const actFieldDownNeedSelect = !!actFieldDownCost && ownCostChoiceNeeded(actFieldDownCands, actFieldDownCost.count);
              const actFieldDownPicks = fieldDownPick.key === actVirusKey ? fieldDownPick.picks : [];
              const actFieldDownPickOk = !actFieldDownNeedSelect || actFieldDownPicks.length === actFieldDownCost!.count;
              const actLrigDownPickOk = !actLrigDownNeedSelect || actLrigDownPicks.length === actLrigDownCost!.count;
              const canAfford = energyOk && discardOk && deckTrashAffordable(my, eff.cost) && coinOkAct && virusOkAct && charmOkAct && charmVarActOk && actEnergyTrashOk && actTrashExileOk && actFieldTrashOk && actUnderTrashOk && actAttachedOk && actBeatSelectOk && actLrigDownOk && actLrigDownPickOk && actFieldDownPickOk && actVirusSelectOk && actCardSelectOk && actExceedOk;

              return (
                <>
                  <ModalTitle>【起】効果を発動</ModalTitle>
                  {card && (
                    <ModalCardHead card={card}>
                      <p style={{ color: C.textDim, fontSize: 11, margin: 0 }}>
                        コスト: {[
                          energyTotal > 0 ? `エナ${energyTotal}枚` : null,
                          eff.cost?.energyTrashAll ? 'エナをすべてトラッシュ' : null,
                          eff.cost?.discardAll ? `手札をすべて捨てる（${my.hand.length}枚）` :
                            actDiscardVar ? `手札から${filterNoun(actDiscardVar.filter)}${actDiscardVar.min}枚以上` :
                            actDiscardGroups ? `手札から${actFilterLabel}` :
                              eff.cost?.discard ? `手札${actDiscardFilter ? `の${actFilterLabel}` : ''}${eff.cost.discard}枚` : null,
                              actHandBottomDeck > 0 ? `手札${actHandBottomDeck}枚をデッキの一番下へ` : null,
                          coinNeededAct > 0 ? `《コイン》×${coinNeededAct}（所持${my.coins ?? 0}）` : null,
                          eff.cost?.down_self ? 'このシグニをダウン' : null,
                          // 🆕§5.3 `O-255`＝自傷パワーのコスト（ターン終了時まで）。
                          //   書かないと「《無×1》だけで撃てる」ように見える（実際に engine もそうだった）。
                          eff.cost?.selfPowerDown ? `このシグニのパワーを－${eff.cost.selfPowerDown}（ターン終了時まで）` : null,
                          virusNeededAct > 0 ? `相手の【ウィルス】${virusNeededAct}個除去（現在${(op.field.signi_virus ?? []).reduce((s, v) => s + v, 0)}個）` : null,
                          eff.cost?.trash_self ? 'このシグニをトラッシュ' : null,
                          eff.cost?.bounceSelf ? 'このシグニを手札に戻す' : null,
                          eff.cost?.fieldExileSelf ? '場にあるこのシグニをゲームから除外' : null,
                          eff.cost?.trash_key ? 'このキーをルリグトラッシュ' : null,
                          charmTrashNActM > 0 ? `${eff.cost?.charmTrashSelf ? 'このシグニに付いている' : ''}チャーム${charmTrashNActM}枚トラッシュ（現在${actCharmCands.length}枚）` : null,
                          charmVarActCostM ? `チャーム${charmVarActCostM.min}枚以上トラッシュ（現在${totalActCharmsM}枚）` : null,
                          actEnergyTrashCost ? `エナ${filterNoun(actEnergyTrashCost.filter)}${actEnergyTrashCost.count}枚${actEnergyTrashCost.atLeast ? '以上' : ''}トラッシュ${constraintNote(actEnergyTrashCost.selectionConstraint)}` : null,
                          actTrashExileCost?.self ? 'このカードをゲームから除外' : actTrashExileCost ? `トラッシュから${filterNoun(actTrashExileCost.filter)}${actTrashExileCost.count ?? 1}枚をゲームから除外${constraintNote(actTrashExileCost.selectionConstraint)}` : null,
                          actUnderTrashCost ? `このシグニの下から${filterNoun(actUnderTrashCost.filter)}${actUnderTrashCost.count}枚トラッシュ${constraintNote(actUnderTrashCost.selectionConstraint)}` : null,
                          actAttachedCost ? `シグニに付いているカードか下にあるカードを${actAttachedCost.count}枚トラッシュ` : null,
                          actFieldBanishCost ? `場から${actFieldBanishCost.excludeSelf ? '他の' : ''}${signiNoun(actFieldBanishCost.filter)}${actFieldBanishCost.count}体をバニッシュ` : null,
                          actLrigDownCost ? fmtLrigDownCostLabel(actLrigDownCost) : null,
                          ...restCostLabels(eff.cost, ['energy', 'energyTrashAll', 'discardAll', 'discardVariable', 'discardGroups', 'discard', 'handBottomDeck', 'coin', 'down_self', 'selfPowerDown', 'removeOppVirus', 'trash_self', 'bounceSelf', 'fieldExileSelf', 'trash_key', 'charmTrash', 'charmTrashVariable', 'energyTrash', 'trashExile', 'underSelfTrash', 'attachedOrUnderTrash', 'fieldBanish', 'lrigDown', 'fieldTrash', 'fieldToDeckTop', 'fieldDown']),
                          // 🆕2026-12-25＝場から払うコストが抜けており「コスト: なし」と出ていた。
                          eff.cost?.fieldTrash ? `場から${eff.cost.fieldTrash.excludeSelf ? '他の' : ''}${signiNoun(eff.cost.fieldTrash.filter)}${eff.cost.fieldTrash.count}体${eff.cost.fieldTrash.upToCount ? 'まで' : ''}をトラッシュ` : null,
                          actFieldToDeckTopCost ? `場から${actFieldToDeckTopCost.excludeSelf ? '他の' : ''}${signiNoun(actFieldToDeckTopCost.filter)}${actFieldToDeckTopCost.count}体をデッキの一番上へ` : null,
                          actFieldDownCost ? `アップ状態の${actFieldDownCost.excludeSelf ? '他の' : ''}${signiNoun({ ...actFieldDownCost.filter, isUp: undefined })}${actFieldDownCost.count}体をダウン` : null,
                        ].filter(Boolean).join('・') || 'なし'}
                      </p>
                      {actLrigDownCost && !actLrigDownOk && (
                        <p style={{ color: C.warn, fontSize: 11, margin: '4px 0 0' }}>
                          ダウンできるルリグが不足しています
                        </p>
                      )}
                    </ModalCardHead>
                  )}

                  {(actUnderTrashCost || actUnderAnyCost) && (
                    <>
                      <p style={{ color: actUnderTrashOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        {actUnderAnyCost ? `あなたのシグニの下から${filterNoun(actUnderAnyCost.filter)}をトラッシュ` : `このシグニの下から${filterNoun(actUnderTrashCost?.filter)}をトラッシュ`}:
                        {' '}{selectedSigniActivatedUnderTrash.size} / {(actUnderTrashCost ?? actUnderAnyCost)!.count}枚{constraintNote(actUnderTrashCost?.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {actUnderCandidates.map(candidate => {
                          const key = `${candidate.zone}:${candidate.index}`;
                          const c = cardOf(battleCardMap, candidate.cardNum);
                          const isSel = selectedSigniActivatedUnderTrash.has(key);
                          // 組み合わせの条件（「同じ名前の２枚」）に合わない札は灰色にする
                          const fits = isSel || canAddToSelection(actUnderCandidates.filter(x => selectedSigniActivatedUnderTrash.has(`${x.zone}:${x.index}`)).map(x => x.cardNum),
                            candidate.cardNum, actUnderTrashCost?.selectionConstraint, battleCardMap);
                          return (
                            <div key={key}
                              onClick={() => setSelectedSigniActivatedUnderTrash(prev => {
                                const next = new Set(prev);
                                if (next.has(key)) { next.delete(key); return next; }
                                if (next.size >= (actUnderTrashCost ?? actUnderAnyCost)!.count) return prev;
                                if (!fits) return prev;
                                next.add(key); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: fits })}>
                              {c ? <CardThumb card={c} num={candidate.cardNum} style={{ width: '100%', height: '100%' }} /> : null}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {actAttachedCost && (
                    <>
                      <p style={{ color: actAttachedOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        シグニに付いているカード／下にあるカードをトラッシュ:
                        {' '}{selectedSigniActivatedUnderTrash.size} / {actAttachedCost.count}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {actAttachedCandidates.map(candidate => {
                          const c = cardOf(battleCardMap, candidate);
                          const isSel = selectedSigniActivatedUnderTrash.has(candidate);
                          return (
                            <div key={candidate}
                              // ⚠**実機ドライバが掴める印を付ける**＝素の `div` は role が無く
                              //   `stdStep` から見えない（§5.3 `O-313` の実機で踏んだ）。
                              data-testid={`aou-cand-${candidate}`}
                              onClick={() => setSelectedSigniActivatedUnderTrash(prev => {
                                const next = new Set(prev);
                                if (next.has(candidate)) { next.delete(candidate); return next; }
                                if (next.size >= actAttachedCost.count) return prev;
                                next.add(candidate); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {c ? <CardThumb card={c} num={candidate} style={{ width: '100%', height: '100%' }} /> : null}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* キーピース代替トグル */}
                  {myEnergyTrashSubInfo.keySubInstId && energyTotal > 0 && (
                    <button
                      onClick={() => {
                        setKeySubstituteEnabled(v => !v);
                        setSelectedSigniActivatedCost(new Set());
                      }}
                      style={{ padding: '6px 10px', borderRadius: 6, border: pickBorder(keySubstituteEnabled, 'pick', C.borderUI),
                        backgroundColor: keySubstituteEnabled ? PICK_TINT.pick : 'transparent',
                        color: C.text, fontSize: 11, cursor: 'pointer', textAlign: 'left' }}>
                      {keySubstituteEnabled ? '✓ ' : ''}キー代替: {battleCardMap.get(myEnergyTrashSubInfo.keySubInstId)?.CardName ?? 'キー'} をルリグTへ (エナ2任意色分)
                    </button>
                  )}

                  {(energyTotal > 0 || actCostExtra > 0) && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        エナゾーンから選択: {selectedSigniActivatedCost.size} / {adjustedTotal}枚
                        {actCostExtra > 0 && (
                          <span style={{ marginLeft: 6, color: C.warn }}>(+《無》×{actCostExtra})</span>
                        )}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const c = battleCardMap.get(num);
                          const isSel = selectedSigniActivatedCost.has(i);
                          const isWild = isMultiEna(num, battleCards, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped);
                          const isTrashWild = myEnergyTrashSubInfo.wildcardInstIds.has(num);
                          const trashColor = myEnergyTrashSubInfo.colorOverrideMap.get(num);
                          const isWholeSub = myWholeEnergySubstitutes.some(option => option.eligibleEnergyInstIds.has(num));
                          const markColor = isWholeSub ? '#00bcd4' : isTrashWild ? '#4caf50' : trashColor ? '#9c27b0' : isWild ? '#ffcc00' : undefined;
                          return (
                            // V-04（§5.1・2026-08-24）＝**シグニ【起】だけ testid が無く、同名エナを決定論的に
                            // 選べなかった**（PLAN が「踏むなら testid 追加が先」と名指ししていた地点）。
                            // 他の支払いモーダル（`spellcost-energy-{i}` / `artscost-energy-{i}`）と綴りを揃える。
                            // ⚠`i` は **pool の index**（＝先頭 `my.energy.length` 件はエナゾーンと同順）。
                            <div key={i} data-testid={`signiactcost-energy-${i}`} data-card-num={num}
                              title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined}
                              onClick={() => setSelectedSigniActivatedCost(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (next.size >= adjustedTotal) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, mark: markColor })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {!isSel && (isWholeSub || isTrashWild || trashColor || isWild) && (
                                <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0,
                                  backgroundColor: isWholeSub ? 'rgba(0,188,212,0.9)' : isTrashWild ? 'rgba(76,175,80,0.85)' : trashColor ? 'rgba(156,39,176,0.85)' : 'rgba(255,204,0,0.85)',
                                  textAlign: 'center' }}>
                                  <span style={{ fontSize: 7, fontWeight: 'bold', color: '#fff' }}>
                                    {isWholeSub ? '一括代替' : isTrashWild ? '代替' : trashColor ? trashColor : 'マルチ'}
                                  </span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* discardAll: 手札をすべて捨てる（選択不要） */}
                  {eff.cost?.discardAll && my.hand.length > 0 && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      手札 {my.hand.length} 枚をすべてトラッシュに捨てます
                    </p>
                  )}
                  {eff.cost?.energyTrashAll && my.energy.length > 0 && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      エナゾーン {my.energy.length} 枚をすべてトラッシュに置きます
                    </p>
                  )}

                  {/* discardVariable: 可変枚数手札捨て（WDK13-011: ＜宇宙＞シグニを1枚以上） */}
                  {actDiscardVar && (
                    <>
                      <p style={{ color: discardVarOk ? C.success : C.textMuted, fontSize: 12, margin: 0 }}>
                        手札から{filterNoun(actDiscardVar.filter)}を選択（{actDiscardVar.min}枚以上）:
                        {' '}{selectedSigniActivatedDiscardVar.size}枚選択中
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.hand.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const matchesVar = !actDiscardVar.filter || matchesFilter(c, actDiscardVar.filter);
                          const isSel = selectedSigniActivatedDiscardVar.has(i);
                          return (
                            <div key={i}
                              onClick={() => matchesVar && setSelectedSigniActivatedDiscardVar(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); } else { next.add(i); }
                                return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matchesVar })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {!eff.cost?.discardAll && !actDiscardVar && discardNeeded > 0 && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        {actHandBottomDeck > 0 ? '手札からデッキの一番下に置くカードを選択' : '手札から捨てるカードを選択'}: {selectedSigniActivatedDiscard.size} / {discardNeeded}枚
                        {actDiscardGroups ? `（${actFilterLabel}）` : actDiscardFilter ? `（${actFilterLabel}のみ）`
                          : actHandDiscardSigni ? `（${fmtHandDiscardSigniLabel(actHandDiscardSigni)}シグニのみ）${constraintNote(actHandDiscardSigni.selectionConstraint)}` : ''}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.hand.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const isSel = selectedSigniActivatedDiscard.has(i);
                          const matchesActDiscard = actDiscardGroups
                            ? actDiscardGroups.some(g => matchesFilter(c, g.filter))
                            : actHandDiscardSigni
                              // 🆕§5.3 `O-108`＝**制約を壊す組み合わせは選ばせない**（選んでから赤くしない）。
                              ? canAddHandDiscardSigniIndex(my.hand, selectedSigniActivatedDiscard, i, actHandDiscardSigni, battleCardMap)
                              : (!actDiscardFilter || matchesFilter(c, actDiscardFilter));
                          return (
                            // 🆕実機ドライバ用の testid（§5.3 `O-46`）。⚠**値はインスタンスIDではなく手札 index**＝
                            //   同名カードが並んでも一意（罠8o＝`data-card-num` の意味はモーダルごとに違う）。
                            <div key={i} data-testid={`signiact-discard-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => matchesActDiscard && setSelectedSigniActivatedDiscard(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (next.size >= discardNeeded) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matchesActDiscard })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* charmTrashVariable: 可変チャームトラッシュ枚数選択ステッパー */}
                  {charmVarActCostM && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <p style={{ color: charmVarActOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        チャームをトラッシュする枚数を選択（{charmVarActCostM.min}枚以上）: 場のチャーム {totalActCharmsM}枚
                      </p>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                        <button
                          onClick={() => setSigniActCharmTrashVar(v => Math.max(0, v - 1))}
                          disabled={signiActCharmTrashVar <= 0}
                          style={{ width: 32, height: 32, borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButton,
                            color: C.text, fontSize: 18, cursor: signiActCharmTrashVar <= 0 ? 'default' : 'pointer' }}>
                          −
                        </button>
                        <span style={{ minWidth: 40, textAlign: 'center', color: C.text, fontSize: 16, fontWeight: 'bold' }}>
                          {signiActCharmTrashVar}枚
                        </span>
                        <button
                          onClick={() => setSigniActCharmTrashVar(v => Math.min(totalActCharmsM, v + 1))}
                          disabled={signiActCharmTrashVar >= totalActCharmsM}
                          style={{ width: 32, height: 32, borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButton,
                            color: C.text, fontSize: 18, cursor: signiActCharmTrashVar >= totalActCharmsM ? 'default' : 'pointer' }}>
                          ＋
                        </button>
                      </div>
                    </div>
                  )}

                  {/* energyTrash: エナゾーンから指定シグニをトラッシュするコスト選択 */}
                  {actEnergyTrashCost && (
                    <>
                      <p style={{ color: actEnergyTrashOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        エナから{filterNoun(actEnergyTrashCost.filter)}をトラッシュに置く:
                        {' '}{selectedSigniActivatedEnergyTrash.size} / {actEnergyTrashCost.count}枚{actEnergyTrashCost.atLeast ? '以上' : ''}{constraintNote(actEnergyTrashCost.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.energy.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const matches = (!actEnergyTrashCost.filter || matchesFilter(c, actEnergyTrashCost.filter))
                            && canAddEnergyTrashIndex(my.energy, selectedSigniActivatedEnergyTrash, i, actEnergyTrashCost, battleCardMap);
                          const isSel = selectedSigniActivatedEnergyTrash.has(i);
                          return (
                            <div key={i} data-testid={`signiact-energytrash-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => matches && setSelectedSigniActivatedEnergyTrash(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matches })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* trashExile: トラッシュからカードをゲーム除外するコスト選択 */}
                  {actTrashExileCost && !actTrashExileCost.self && (
                    <>
                      <p style={{ color: actTrashExileOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        トラッシュから{filterNoun(actTrashExileCost.filter)}をゲームから除外:
                        {' '}{selectedSigniActivatedTrashExile.size} / {actTrashExileCost.count ?? 1}枚{constraintNote(actTrashExileCost.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.trash.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const matches = canAddTrashExileIndex(my.trash, selectedSigniActivatedTrashExile, i, actTrashExileCost, battleCardMap);   // 組み合わせの条件に合わない札も灰色にする
                          const isSel = selectedSigniActivatedTrashExile.has(i);
                          return (
                            // 🆕`data-testid` は実機ドライバの操作点（§5.1・`signiact-energytrash-*` と同型）。
                            <div key={i} data-testid={`signiact-trashexile-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => matches && setSelectedSigniActivatedTrashExile(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                // ⚠制約を壊す組み合わせは**選ばせない**（選んでから赤くするのではなく弾く）。
                                if (!canAddTrashExileIndex(my.trash, prev, i, actTrashExileCost, battleCardMap)) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: matches })}>
                              {c ? (
                                <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                </div>
                              )}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {actTrashExileCost?.self && (
                    <p style={{ color: C.warn, fontSize: 12, margin: 0, textAlign: 'center' }}>
                      このカードをゲームから除外します
                    </p>
                  )}

                  {/* fieldTrash: 場のシグニを場からトラッシュするコスト選択（excludeSelf=効果元を除く。WX03-035等） */}
                  {(actFieldTrashCost || actFieldTrashGroups) && actFtNeeded > 0 && (
                    <>
                      <p style={{ color: actFieldTrashOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        場から{actFieldTrashGroups
                          ? actFieldTrashGroups.map(g => `${signiNoun(g.filter)}${g.count}体`).join('と')
                          : `${actFieldTrashCost!.excludeSelf ? '他の' : ''}${signiNoun(actFieldTrashCost!.filter)}`}を{actFieldIsBanish ? 'バニッシュ' : actFieldIsDeckTop ? 'デッキの一番上へ' : 'トラッシュ'}:
                        {' '}{selectedSigniActivatedFieldTrash.size} / {actFtNeeded}体{actFtUpTo ? 'まで' : ''}
                      </p>
                      {actFtSelectableZones.length === 0 ? (
                        <p style={{ color: C.warn, fontSize: 11, margin: 0 }}>対象シグニがいません</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {actFtSelectableZones.map(zi => {
                            const top = my.field.signi[zi]?.at(-1);
                            const c = top ? cardOf(battleCardMap, top) : undefined;
                            const isSel = selectedSigniActivatedFieldTrash.has(zi);
                            return (
                              <div key={zi}
                                data-testid={`signiact-fieldtrash-${zi}`}
                                onClick={() => setSelectedSigniActivatedFieldTrash(prev => {
                                  const next = new Set(prev);
                                  if (next.has(zi)) { next.delete(zi); return next; }
                                  if (next.size >= actFtNeeded) return prev;
                                  next.add(zi); return next;
                                })}
                                onContextMenu={e => e.preventDefault()}
                                style={pickCardStyle({ selected: isSel })}>
                                {c ? (
                                  <CardThumb card={c} num={top} style={{ width: '100%', height: '100%' }} />
                                ) : (
                                  <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{top}</span>
                                  </div>
                                )}
                                {isSel && <PickMark />}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                  {actVirusNeedSelect && (
                    <OppVirusPicker op={op} count={virusNeededAct} cardMap={battleCardMap}
                      value={actVirusZones} onChange={zones => setVirusPick({ key: actVirusKey, zones })} />
                  )}
                  {actExceedNeedSelect && (
                    <CostCardPicker label={`エクシード${actExceedNeed}：ルリグの下から置くカードを選択${eff.cost?.exceedColors?.length ? `（${eff.cost.exceedColors.join('と')}のカードが要る）` : ''}${actExceedPicks.length === 0 ? '（選ばなければ自動で下から）' : ''}`}
                      candidates={actExceedPool} count={actExceedNeed}
                      cardMap={battleCardMap} testIdPrefix="signiact-exceed" value={actExceedPicks}
                      onChange={picks => setExceedPick({ key: actVirusKey, picks })} />
                  )}
                  {actFieldDownNeedSelect && (
                    <CostCardPicker label="ダウンするシグニを選択" candidates={actFieldDownCands} count={actFieldDownCost!.count}
                      cardMap={battleCardMap} testIdPrefix="signiact-fielddown" value={actFieldDownPicks} onChange={picks => setFieldDownPick({ key: actVirusKey, picks })} />
                  )}
                  {actLrigDownNeedSelect && (
                    <CostCardPicker label="ダウンするルリグを選択" candidates={actLrigDownCands} count={actLrigDownCost!.count}
                      cardMap={battleCardMap} testIdPrefix="signiact-lrigdown" value={actLrigDownPicks} onChange={picks => setLrigDownPick({ key: actVirusKey, picks })} />
                  )}
                  {actCharmNeedSelect && (
                    <CostCardPicker label="トラッシュに置く【チャーム】を選択" candidates={actCharmCands} count={actCharmNeed}
                      cardMap={battleCardMap} testIdPrefix="signiact-charm" value={actCardPick.charm}
                      onChange={charm => setCardPick({ ...actCardPick, charm })} />
                  )}
                  {actAcceNeedSelect && (
                    <CostCardPicker label="トラッシュに置く【アクセ】を選択" candidates={actAcceCands} count={actAcceNeed}
                      cardMap={battleCardMap} testIdPrefix="signiact-acce" value={actCardPick.acce}
                      onChange={acce => setCardPick({ ...actCardPick, acce })} />
                  )}
                  {/* beat_signi: 「他の/任意」シグニを【ビート】にする対象のゾーン選択（候補が必要数より多いとき） */}
                  {actBeatNeedSelect && (
                    <>
                      <p style={{ color: actBeatSelectOk ? C.text : C.warn, fontSize: 12, margin: 0 }}>
                        【ビート】にするシグニを選択: {selectedSigniActivatedBeat.size} / {actBeatCost.otherPart}体
                        {actBeatCost.includeSelf ? '（このシグニは自動で【ビート】に）' : '（このシグニ以外）'}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {actBeatCost.eligibleOtherZones.map(zi => {
                          const top = my.field.signi[zi]?.at(-1);
                          const c = top ? cardOf(battleCardMap, top) : undefined;
                          const isSel = selectedSigniActivatedBeat.has(zi);
                          return (
                            <div key={zi}
                              onClick={() => setSelectedSigniActivatedBeat(prev => {
                                const next = new Set(prev);
                                if (next.has(zi)) { next.delete(zi); return next; }
                                if (next.size >= actBeatCost.otherPart) return prev;
                                next.add(zi); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {c ? (
                                <CardThumb card={c} num={top} style={{ width: '100%', height: '100%' }} />
                              ) : (
                                <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ fontSize: 7, color: C.textFaint }}>{top}</span>
                                </div>
                              )}
                              {isSel && <PickMark label="ビート" />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <div style={MODAL_BUTTONS}>
                    <CancelButton onClick={cancel} loading={loading} />
                    <button
                      data-testid="signiact-fire"
                      onClick={() => executeSigniActivated(pendingSigniActivated.cardNum, eff, selectedSigniActivatedCost, selectedSigniActivatedDiscard, keySubstituteEnabled, selectedSigniActivatedDiscardVar, selectedSigniActivatedEnergyTrash, selectedSigniActivatedTrashExile, selectedSigniActivatedFieldTrash, selectedSigniActivatedBeat, selectedSigniActivatedUnderTrash, actVirusZones, actCardPick.charm, actCardPick.acce, actExceedPicks, actLrigDownPicks, actFieldDownPicks)}
                      disabled={loading || !canAfford}
                      style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                        backgroundColor: confirmColor(!loading && canAfford),
                        color: C.text, fontWeight: 'bold',
                        cursor: (loading || !canAfford) ? 'default' : 'pointer' }}>
                      発動
                    </button>
                  </div>
                </>
              );
            })()}
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
