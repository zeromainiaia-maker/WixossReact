import { payableEnergy } from '../engine/energyPayLimit';
import { retryLoad } from '../utils/retryLoad';
import { usageIdOf } from '../engine/usageKey';
import { settleSigniZones, settleSigniZonesPatch } from '../engine/resonaZone';
import { withEnergyAddedTriggers } from './battle/controller/energyAddedCommit';
import { collectAbilityMarks, collectFieldMarks } from './battle/ui/fieldMarks';
import { collectZoneBlockMarks } from './battle/ui/zoneBlockMarks';
import { collectZoneEffectMarks } from './battle/ui/zoneEffectMarks';
import {useCallback, useEffect, useMemo, useState, useRef} from 'react';
import { CHEER_ZONE, cheerCardOf, signiStackAt } from '../engine/cheerZone';
import {supabase} from '../supabaseClient';
import type {User} from '@supabase/supabase-js';
import type {BattleStateRow, PlayerState, CardData, StackEntry, EffectStack} from '../types';
import {calcActiveCostMods, calcContinuousBlockedActions, collectColorlessOverrides, collectEnergyColorSubs, collectEnergyTrashSubstituteInfo, collectEnergyCostSubstitutes, collectSpecificCardCostReductions, collectLrigNameAliases, collectArtsThresholdCostReductions, collectOppTurnArtsCostReductions, collectOppLrigAttackExtraCost, collectHandGuardIconClasses, collectGuardAlternativeCost, collectGuardTrashSelfSigni, collectContinuousGrantedKeywords, resolveForcedSigniAttack, collectGrowCostReductions} from '../engine/effectEngine';
import {getCardNum, isHandGainBlockedForCost} from '../engine/effectExecutor';
import {costLogLines, quotedNames} from '../engine/movedNamesLog';
import {LRIG_BARRIER_CARD, countBarrierTokens, addBarrierTokens, virusJustCount} from '../engine/execUtils';
import {repeatPerVirus} from './battle/controller/justFlags';
import {initStack, pushToStack, confirmTurnOrder, confirmOppOrder, isReadyToResolve} from '../engine/effectStack';
import { collectMarkedHandDiscardTriggers as pureCollectMarkedHandDiscardTriggers, collectCoinPaidTriggers as pureCollectCoinPaidTriggers, collectSelfEventTriggers as pureCollectSelfEventTriggers, collectZoneMovedTriggers as pureCollectZoneMovedTriggers, collectEffectSpellUseTriggers as pureCollectEffectSpellUseTriggers, collectDriveBecameTriggers as pureCollectDriveBecameTriggers, collectBeatBecameTriggers as pureCollectBeatBecameTriggers, collectHandDiscardTriggers as pureCollectHandDiscardTriggers, type TrigCtx} from '../engine/triggerCollect';
import { collectLrigAttackGuardedTriggers as pureCollectLrigAttackGuardedTriggers, collectRevealedFromHandTriggers as pureCollectRevealedFromHandTriggers, collectSelfRevealFromHandTriggers as pureCollectSelfRevealFromHandTriggers} from '../engine/triggerCollect';
import {allAcceCards} from '../utils/acce';
import {C, CardModal, HandCards, PlayerField} from '../components/BoardComponents';
import { ActivationGlowContext } from '../components/glow';
import { useActivationGlow } from './battle/hooks/useActivationGlow';
import { BoardCardMapContext, OffFieldMarksContext, printedCardOf } from '../components/changedCards';
import { PickZoomHost } from './battle/modals/CardThumb';
import type {CardAction} from '../components/BoardComponents';
import {consumeLifeCrashReplaceDecision} from './battle/attack/lifeCrashReplace';
import {type HandActivateSelections} from './battle/cost/handActivateCost';
import {isEnergyAcceActivated, listOffFieldActivatableEffects, offFieldActivateTiming} from './battle/gate/offFieldActivateGate';
import {removeFromField} from '../engine/execUtils';
import {consumeGuardAltLoseAbility} from './battle/phase/turnScopedState';
import {collectCutinCandidates} from './battle/play/cutinCandidates';
import {performCutinUse} from './battle/controller/performCutinUse';
import {buildEnergyPayPool, energyPoolCardNums, isEnergyPayBlocked, planEnergyPayment, type EnergyPayEntry} from './battle/cost/energyPaySource';
import {logTextFor, splitLogActor, tagLogText, toWriterPerspective} from './battle/log/logPerspective';
import {buildLogCardMatcher} from './battle/log/logCardLinks';
import {handCountLogLines, lifeCountLogLines, coinCountLogLines} from './battle/log/handCountLog';
import {countLogNote, foldCountLogs, logDisplayGroups} from './battle/log/logFold';
import {phaseChangeLogLine} from './battle/log/spectateLog';
import {displayLogLines} from './battle/log/logText';
import {BattleLogPanel} from './battle/BattleLogPanel';
import {readBattleSettings} from '../utils/battleSettings';
import {resolveRewindTarget, rewindLogCount, shouldAskRewindConsent, isMyRewindPending} from './battle/rewind';
import {RescueProgress, RewindConsentDialog, RewindWaitDialog} from './battle/modals/RewindDialogs';

interface Props {
  user: User;
  roomId: string;
  myDeckId: string;
  cards: CardData[];
  /** 🆕2026-12-20＝再録・別絵柄（デッキのフォーマットの推定に使う）。 */
  variantCards: CardData[];
  /** スタート画面へ戻る。`closedByOpponent`＝相手がルームを終了したので戻る（スタート画面で知らせる）。 */
  onBack: (closedByOpponent?: boolean) => void;
  /** 🆕2026-12-15＝デバッグ対戦（右上に「デバッグ用」ボタン＝`battle/ui/debugActions.ts`）。 */
  debugMode?: boolean;
  /** デバッグ対戦の名前の宣言の候補＝パックのカード（トークンを除く）。省略時は `cards`。 */
  debugPoolCards?: CardData[];
}

import { cpuJankenPick } from './battle/cpu/cpuDriver';
import {CPU_PLAYER_ID, CPU_ACTION_DELAY, generateUUID, shuffle, assignInstanceIds, assignGuestInstanceIds, jankenResultMs, jankenWinner} from './battle/battleUtils';
import {performEnergyCharge, type EnergyChargeSource} from './battle/controller/performEnergyCharge';
import {isEnaMultiStripped, applyGrowCostReduction, parseCoinCost, canAffordEnergyCostWithSubstitutes} from './battle/cost/costs';
import {effectiveLrigClass, listGrowCandidates} from './battle/play/growLogic';
import {fieldLimitCost} from '../engine/signiLimitCost';
import {computeFieldSigniLimit} from './battle/gate/fieldLimit';
import {MAYU_ENCOUNTER_A} from './battle/mayuEncounter';
import {computeEffectiveLrigLimit} from './battle/rules/lrigLimit';
import {discardHandForAttack} from './battle/attack/attackNegation';
import {moveFieldSigniFacedown, scheduleTurnEndFacedownReturns} from '../engine/facedownSigni';
import {PHASE_LABEL, NON_TURN_PLAYER_PHASES, WAITING_MSG} from './battle/ui/uiConstants';
import {SetupPhaseView} from './battle/SetupPhaseView';
import type {BattleModalCtx, CutinCandidate} from './battle/modals/types';
import {GrowModal} from './battle/modals/GrowModal';
import {ArtsModal} from './battle/modals/ArtsModal';
import {CutinModal} from './battle/modals/CutinModal';
import {SigniActivatedModal} from './battle/modals/SigniActivatedModal';
import {SigniOnPlayCostModal} from './battle/modals/SigniOnPlayCostModal';
import {LrigGrantedModal} from './battle/modals/LrigGrantedModal';
import {EffectInteractionModal} from './battle/modals/EffectInteractionModal';
import {KeyUseModal} from './battle/modals/KeyUseModal';
import {KeyActivatedModal} from './battle/modals/KeyActivatedModal';
import {AssistGrowModal} from './battle/modals/AssistGrowModal';
import {AssistActivatedModal} from './battle/modals/AssistActivatedModal';
import {EnergyActivatedModal} from './battle/modals/EnergyActivatedModal';
import {GuardResponseDialog} from './battle/modals/GuardResponseDialog';
import {LifeCrashReplaceModal} from './battle/modals/LifeCrashReplaceModal';
import {StackOrderModal} from './battle/modals/StackOrderModal';
import {SigniSummonZoneModal} from './battle/modals/SigniSummonZoneModal';
import {ResonaSummonModal} from './battle/modals/ResonaSummonModal';
import {RemoveZoneModal} from './battle/modals/RemoveZoneModal';
import {LifeBurstCheckModal} from './battle/modals/LifeBurstCheckModal';
import {allZoneBurstGrantMatches} from './battle/attack/allZoneBurst';
import {EndDiscardModal} from './battle/modals/EndDiscardModal';
import {LingeringEffectsPanel} from './battle/LingeringEffectsPanel';
import {BanishSubstituteModal} from './battle/modals/BanishSubstituteModal';
import {BanishDestinationModal} from './battle/modals/BanishDestinationModal';
import {RuleLeaveModal} from './battle/modals/RuleLeaveModal';
import {decideRuleLeave} from './battle/rules/ruleLeaveChoice';
import {PhaseConfirmDialogs} from './battle/modals/PhaseConfirmDialogs';
import {SpellCastModal} from './battle/modals/SpellCastModal';
import {HandActivatedModal} from './battle/modals/HandActivatedModal';
import {TrashActivatedModal} from './battle/modals/TrashActivatedModal';
import {GuardBarrierActModal} from './battle/modals/GuardBarrierActModal';
import {NegateEscapeModal} from './battle/modals/NegateEscapeModal';
import {AttackFieldTrashCostModal} from './battle/modals/AttackFieldTrashCostModal';
import { CheerAttackTargetModal } from './battle/modals/CheerAttackTargetModal';
import { cheerAttackTargets } from './battle/attack/cheerAttack';
import {AttackEnergyCostModal} from './battle/modals/AttackEnergyCostModal';
import {AttackHandDiscardCostModal} from './battle/modals/AttackHandDiscardCostModal';
import {SpellCutinOverlays} from './battle/modals/SpellCutinOverlays';
import {EndConfirmModal} from './battle/modals/EndConfirmModal';
import { BATTLE_BOARD_AREA_ATTR, DEBUG_FRAME_LAYOUT_MESSAGE } from '../utils/debugBattle';
import {FinishedPopup} from './battle/modals/FinishedPopup';
import {SystemOverlays} from './battle/modals/SystemOverlays';
import { TurnStartBanner } from './battle/TurnStartBanner';
import {ChoicePeek} from './battle/ChoicePeek';
import {useGrowModal} from './battle/hooks/useGrowModal';
import {useArtsModal} from './battle/hooks/useArtsModal';
import {useSpellCast} from './battle/hooks/useSpellCast';
import {useKeyModals} from './battle/hooks/useKeyModals';
import {useAssistModals} from './battle/hooks/useAssistModals';
import {phaseButtonLabel} from './battle/attack/attackStepPhase';
import {markMainPhaseAct, needsMainPhaseSkipConfirm} from './battle/phase/mainPhaseAct';
import {dropAssistRolesOfRow} from '../utils/deckAssistFormat';
import {buildVariantNumIndex} from '../utils/cardSearch';
import {usePhaseConfirms} from './battle/hooks/usePhaseConfirms';
import {useSigniOnPlayCost} from './battle/hooks/useSigniOnPlayCost';
import {useSigniActivated} from './battle/hooks/useSigniActivated';
import {useActivatedModals} from './battle/hooks/useActivatedModals';
import {useCutin} from './battle/hooks/useCutin';
import {useEffectInteraction} from './battle/hooks/useEffectInteraction';
import {useRemoveZone, useGuardResponses, useEndDiscard} from './battle/hooks/useMiscBattleUI';
import {useBattleSession, DECK_DATA_COLUMNS} from './battle/hooks/useBattleSession';
import {deckTokensOf} from '../utils/cardTokens';
import {withArt} from '../utils/cardArtVariants';
import {useBattleLog} from './battle/hooks/useBattleLog';
import {useGameStartSetup, useSigniSummonFlow} from './battle/hooks/useSetupFlow';
import {normalizeBattleRow, useBattleSync} from './battle/hooks/useBattleSync';
import {useCpuDriver} from './battle/hooks/useCpuDriver';
import {payOnPlayCost} from './battle/cost/onPlayCostPayment';
import {withCostBoardTriggers, withLeaveTriggers} from './battle/cost/costBoardTriggers';
import { applyExceedCostUsed, collectExceedCostTriggers, exceedPaidCardsOf } from './battle/cost/exceedCostTriggers';
import {effectResolving, handCardActions, opTrashCardActions, opLrigTrashCardActions, trashCardActions, energyCardActions, lrigDeckCardActions, signiZoneActions, lrigFieldActions, keyPieceActions, assistActions, type CardActionCtx, type CardActionHandlers, type FieldActionCtx, type FieldActionHandlers} from './battle/ui/cardActions';
import {makeBoardDiffCollector, type BoardDiffCollector} from './battle/controller/boardDiffTriggers';
// 🆕§5.7 `S-5d` 第3段（2026-09-19）＝盤面の材料（カード表・効果表・有効パワー）の本体。
import { isSelfTrashBanned } from '../engine/zoneColors';
import {buildBattleCardMap, buildBaseEffectsMap, buildAugmentedEffectsMap, buildEffectivePowers} from './battle/controller/battleMaterials';
// 🆕§5.7 `S-5d` 第3段（2026-09-19）＝ルール処理8本の本体（画面の `useEffect` から回る受け皿）。
import {makeRuleChecks, createRuleCheckMemo} from './battle/controller/ruleChecks';
import {endPhaseAutoAdvances} from './battle/phase/endPhaseAuto';
import { startPhaseAutoAdvances } from './battle/phase/startPhaseAuto';
import {collectOnAcceTriggers} from './battle/controller/acceTriggers';
import {collectEnergyPowerTriggers} from './battle/controller/energyPowerWatch';
import {makeTrigCtx} from './battle/controller/execCtxDeps';
import {performAssistGrow as performAssistGrowImpl} from './battle/controller/performAssistGrow';
import {performLrigAttack as performLrigAttackImpl} from './battle/controller/performLrigAttack';
import {performLrigActivated as performLrigActivatedImpl} from './battle/controller/performLrigActivated';
import {performKeyActivated as performKeyActivatedImpl} from './battle/controller/performKeyActivated';
import {performSigniActivated as performSigniActivatedImpl} from './battle/controller/performSigniActivated';
import {performSummonSigni as performSummonSigniImpl} from './battle/controller/performSummonSigni';
import {performGuardResponse as performGuardResponseImpl} from './battle/controller/performGuardResponse';
import { collectRuleHandDiscardTriggers } from '../engine/triggerCollect';
import {performArts as performArtsImpl} from './battle/controller/performArts';
import {performKeyPiece as performKeyPieceImpl} from './battle/controller/performKeyPiece';
import {executeHandActivated as executeHandActivatedImpl, executeTrashActivated as executeTrashActivatedImpl, type OffFieldActor} from './battle/controller/offFieldActivateExec';
import {performSigniAttack as performSigniAttackImpl} from './battle/controller/performSigniAttack';
import {doPhaseAdvance as doPhaseAdvanceImpl} from './battle/controller/phaseAdvance';
import type { UpkeepPay } from './battle/cost/upkeepCost';
import {confirmEndDiscard as confirmEndDiscardImpl} from './battle/controller/endDiscard';
import {handleCutinPass as handleCutinPassImpl} from './battle/controller/cutinPass';
import {cpuTurnAction as cpuTurnActionImpl} from './battle/controller/cpuTurn';
import {resolvePendingSigniBattleFor as resolvePendingSigniBattleImpl, powerZeroBanishCandidates } from './battle/controller/resolveSigniBattle';
import {performLifeBurstResponse as performLifeBurstResponseImpl} from './battle/controller/performLifeBurstResponse';
import {performGrow as performGrowImpl} from './battle/controller/performGrow';
import {performSpell as performSpellImpl} from './battle/controller/performSpell';
import {queueCardEffects as queueCardEffectsImpl} from './battle/controller/queueCardEffects';
import {resolvePendingPiece as resolvePendingPieceImpl} from './battle/controller/resolvePendingPiece';
import type {PerformCtx} from './battle/controller/performCtx';
import type {BattleIo} from './battle/controller/battleIo';
import { resolveStackStep, stackStepPatch, type StackResolveDeps} from './battle/controller/stackResolve';
// 🆕§5.7 `S-5d` 第1段（2026-09-19）＝対話の解決7本（566行）の本体。
import {makeEffectInteractionHandlers} from './battle/controller/effectInteraction';
import {reduceBattle, type PlayerStateKey} from './battle/controller/battleController';
import {canCardGuard, guardAlternativeClassCandidates} from './battle/attack/guard';
import {performRemove} from './battle/controller/performRemove';
import {planLimitExcess, limitExcessNeedsChoice, limitExcessReason, limitRuleBeforeStack} from './battle/rules/limitExcess';
import { powerZeroBeforeStack } from './battle/rules/powerZeroRule';
import {LimitExcessModal} from './battle/modals/LimitExcessModal';
import {AcceExcessModal} from './battle/modals/AcceExcessModal';
import {acceExcessOf} from './battle/rules/acceExcess';
import {LrigTypeClashModal} from './battle/modals/LrigTypeClashModal';
import {lrigTypeClashOf, type AssistSide} from './battle/attack/lrigTypeClash';
import {normalizeCpuDeckPlan} from './battle/cpu/cpuDeckPlan';
// 🆕§5.7 `S-5d` 第2段（2026-09-19）＝CPU の対話応答の振り分け（純関数）。
import {decideCpuInteractionResponse} from './battle/cpu/cpuInteractionRespond';
import {performCpuMulligan} from './battle/controller/performMulligan';
import {buildLrigSetupState} from './battle/phase/lrigSetup';
import {resolveDeckLrigSetup, lrigRolesOfRow} from '../utils/deckLrigSetup';
import {listAssistGrowCandidates} from './battle/play/assistGrow';
import {clearEndOfAttackEffects} from './battle/attack/attackDuration';
import {type ResonaPaymentItem, type ResonaPaymentSelection, type ResonaSummonCandidate} from './battle/play/resonaSummon';
import {pendingEffectCardNums} from './battle/effects/pendingEffectCards';
import {type RiseSelection} from './battle/play/riseSummon';
import {attackFieldTrashCost, canPayAttackFieldTrashCost, canPayLrigAttackFieldTrashCost} from './battle/cost/attackFieldTrashCost';
import {collectForcedAttackZones} from './battle/gate/signiAttackGate';
import {collectGrantedLrigEffects} from './battle/gate/lrigActivateGate';
import {type ArtsPayerCtx, buildArtsPayerCtx, collectEnaAllMulti, collectEnergyExtraColors} from './battle/gate/artsUseGate';
import {keyPieceCostOf} from './battle/gate/keyPieceUseGate';
import {signiAttackBanHandDiscardCost, lrigAttackBanCost} from './battle/gate/signiAttackBan';
import {assistLrigAttackableSlots, lrigSlotTop, type LrigAttackSlot} from './battle/attack/assistLrigAttack';
// 「このターン手札から捨てた」台帳の唯一の入口（`V-101`②）。支払い地点ごとに書くと必ずどれかが落ちる。
import {handDiscardHistoryRecord} from './battle/cost/costs';
import {splitLogsByVisibility} from '../engine/hiddenInfo';
import {canShowPrivateLog} from './battle/log/privateLogVisibility';
import {stackResolverId} from './battle/effects/stackResolver';
import {refreshNoticeOf, type RefreshNoticeKind} from './battle/ui/refreshNotice';
import {RefreshNoticeModal} from './battle/modals/RefreshNoticeModal';
import {isMyResponseArtsStep} from './battle/phase/artsStepNotice';
import {ArtsStepNoticeModal} from './battle/modals/ArtsStepNoticeModal';
import {migrateMergedCardNums} from '../utils/mergedCardNums';
import {freeZoneTokenNums, withLiverArtVariants} from './battle/ui/freeZoneTokens';
import {applyDebugAction, debugInstanceId, type DebugActionId} from './battle/ui/debugActions';
import {DebugActionsModal} from './battle/modals/DebugActionsModal';
import {applyRescuePlan, rescueConsentLines, rescueBoardBusy, rescueMustWait, rescueOpText, shouldRunRescue, type RescueOp} from './battle/ui/rescueActions';
import {RescueModal} from './battle/modals/RescueModal';

// ─── メインコンポーネント ────────────────────────────────────────────
export default function BattleScreen({ user, roomId, myDeckId, cards, variantCards, onBack, debugMode = false, debugPoolCards }: Props) {
  /** 🆕2026-12-16＝デバッグ対戦の並べ方（縦／横）の切り替え＝並べているのは親の画面（`DebugBattleScreen`）なので合図を送るだけ。 */
  const debugLayoutToggle = () => window.parent.postMessage(DEBUG_FRAME_LAYOUT_MESSAGE, window.location.origin);
  const leavingRef = useRef(false);
  /** 決着後の「対戦終了」を自分も押したか＝押したあとに部屋が消えるのは普通の終わり方（知らせない）。 */
  const endAckedRef = useRef(false);
  const [showDebug, setShowDebug] = useState(false);
  const [showRescue, setShowRescue] = useState(false);
  // 盤面の同期（state・書き込みの記録・Realtime・取りこぼしの見張り）＝`battle/hooks/useBattleSync.ts`
  const settlePatchRef = useRef((patch: Partial<BattleStateRow>) => patch);
  const { bs, setBs, bsRef, persist, pendingCommitsRef, lastCommitUpdatedAtRef, ownCommitsArrived } = useBattleSync({
    roomId, settlePatchRef,
    onRoomDeleted: () => { if (!leavingRef.current) { leavingRef.current = true; onBack(!endAckedRef.current); } },
  });
  // 発動中の効果のカードを金色に光らせる（光っている間は次の効果へ進まない＝`resolveStackNext`）。
  const { glow, waiting: glowWaiting, intro: glowIntro } = useActivationGlow(bs);
  // 試合セッション/構成レベル（読み込み・自/CPU デッキ・CPU 戦フラグ）
  const {
    loading: sessionLoading, setLoading, myDeckData, setMyDeckData,
    isCpuBattle, setIsCpuBattle, cpuDeckData, setCpuDeckData,
  } = useBattleSession();
  // 🔴2026-12-23＝**自分の書き込みが手元に届くまでは「処理中」**＝手で押す操作も受け付けない。
  //   旧＝自動処理だけが `ownCommitsArrived` を見ていた＝手札超過の2枚を捨てた直後に「ターン終了」を押すと、
  //   捨てる前の盤面から書き込んで**捨てた2枚が手札に戻った**（実機 `sakuraeHandLimitEnd` で発見）。
  const loading = sessionLoading || !ownCommitsArrived(bs);
  // ゲーム開始時セットアップ（マリガン選択＋アシストルリグ配置の中間状態）
  const { mulliganSelected, setMulliganSelected } = useGameStartSetup();
  // シグニ召喚ゾーン選択フロー
  const {
    pendingSigniSummon, setPendingSigniSummon, closeZoneSignal, setCloseZoneSignal,
  } = useSigniSummonFlow();
  const [pendingResonaSummon, setPendingResonaSummon] = useState<ResonaSummonCandidate | null>(null);
  const [selectedResonaPayment, setSelectedResonaPayment] = useState<ResonaPaymentItem[]>([]);
  const {
    showEndConfirm, setShowEndConfirm, showSetupLeaveConfirm, setShowSetupLeaveConfirm,
    showEnergySkipConfirm, setShowEnergySkipConfirm, showGrowSkipConfirm, setShowGrowSkipConfirm,
    showMainSkipConfirm, setShowMainSkipConfirm,
    showSigniAttackSkipConfirm, setShowSigniAttackSkipConfirm, showMustAttackWarning, setShowMustAttackWarning,
    showLrigAttackSkipConfirm, setShowLrigAttackSkipConfirm, showUpkeepPayConfirm, setShowUpkeepPayConfirm,
    showRemoveBlockedWarn, setShowRemoveBlockedWarn,
  } = usePhaseConfirms();
  const {
    showGrowModal, setShowGrowModal, freeGrowFilter, setFreeGrowFilter,
    pendingGrowCard, setPendingGrowCard, selectedGrowCost, setSelectedGrowCost,
    openFreeGrow, closeGrowModal, toggleGrowCost,
    growPayDiscard, toggleGrowPayDiscard, growRestrictNames,
  } = useGrowModal();
  const {
    showArtsModal, setShowArtsModal, pendingArtsCard, setPendingArtsCard,
    selectedArtsCost, setSelectedArtsCost,
    selectedArtsDiscard, setSelectedArtsDiscard, selectedArtsUseCostPay, setSelectedArtsUseCostPay, selectedArtsEncoreUnder, setSelectedArtsEncoreUnder,
    declaredArtsChooseCount, setDeclaredArtsChooseCount, betAmount, setBetAmount, isEncore, setIsEncore,
    isBoosting, setIsBoosting, openArtsModal, closeArtsModal, toggleArtsCost, pendingArtsFromOppLrigTrash,
  } = useArtsModal();
  const { showRemoveModal, setShowRemoveModal, selectedRemoveZones, setSelectedRemoveZones, openRemoveZone } = useRemoveZone();
  const {
    pendingSpellCast, setPendingSpellCast, selectedSpellCost, setSelectedSpellCost, selectedSpellDiscard, setSelectedSpellDiscard, selectedSpellUseCostPay, setSelectedSpellUseCostPay,
    openSpellCast, closeSpellCast, toggleSpellCost,
  } = useSpellCast();
  // 手札【起】／トラッシュ自己起動／エナACTIVATED／ルリグ付与【起】
  const {
    pendingHandActivated, setPendingHandActivated, selectedHandActivatedCost, setSelectedHandActivatedCost,
    pendingTrashActivated, setPendingTrashActivated, selectedTrashActivatedCost, setSelectedTrashActivatedCost,
    selectedTrashActivatedDiscard, setSelectedTrashActivatedDiscard,
    selectedTrashActivatedExceed, setSelectedTrashActivatedExceed,
    selectedTrashActivatedTrashExile, setSelectedTrashActivatedTrashExile,
    pendingEnergyActivated, setPendingEnergyActivated, selectedEnergyActivatedCost, setSelectedEnergyActivatedCost,
    pendingLrigGranted, setPendingLrigGranted, selectedLrigGrantedCost, setSelectedLrigGrantedCost,
    selectedLrigGrantedFieldBanish, setSelectedLrigGrantedFieldBanish,
    selectedLrigGrantedHandDiscard, setSelectedLrigGrantedHandDiscard,
    selectedLrigGrantedEnergyTrash, setSelectedLrigGrantedEnergyTrash,
    selectedLrigGrantedTrashExile, setSelectedLrigGrantedTrashExile,
    openHandActivated, closeHandActivated, openTrashActivated, closeTrashActivated,
    openEnergyActivated, closeEnergyActivated, openLrigGranted, closeLrigGranted,
  } = useActivatedModals();
  // ガード応答（バリア【起】／G154 BURST 回避）
  const {
    pendingGuardBarrierAct, setPendingGuardBarrierAct, selectedBarrierGuardCard, setSelectedBarrierGuardCard,
    negateEscape, selectedNegateEscape, setSelectedNegateEscape,
    attackFieldTrashPayment, selectedAttackFieldTrashZones, setSelectedAttackFieldTrashZones,
    attackHandDiscardPayment, selectedAttackHandDiscard, setSelectedAttackHandDiscard,
    openGuardBarrierAct, closeGuardBarrierAct, openNegateEscape, closeNegateEscape,
    attackEnergyPayment, openAttackEnergyPayment, closeAttackEnergyPayment,
    cheerAttackPicking, setCheerAttackPicking,
    openAttackFieldTrashPayment, closeAttackFieldTrashPayment,
    openAttackHandDiscardPayment, closeAttackHandDiscardPayment,
  } = useGuardResponses();
  const {
    pendingCutinCard, setPendingCutinCard, selectedCutinCost, setSelectedCutinCost,
    selectedCutinExceed, setSelectedCutinExceed, closeCutin, toggleCutinCost,
    selectedCutinUnderTrash, setSelectedCutinUnderTrash,
    cutinBetAmount, setCutinBetAmount,
  } = useCutin();
  // シグニ起動効果
  const {
    pendingSigniActivated, setPendingSigniActivated, selectedSigniActivatedCost, setSelectedSigniActivatedCost,
    selectedSigniActivatedDiscard, setSelectedSigniActivatedDiscard,
    selectedSigniActivatedDiscardVar, setSelectedSigniActivatedDiscardVar,
    selectedSigniActivatedFieldTrash, setSelectedSigniActivatedFieldTrash,
    selectedSigniActivatedUnderTrash, setSelectedSigniActivatedUnderTrash,
    selectedSigniActivatedEnergyTrash, setSelectedSigniActivatedEnergyTrash,
    selectedSigniActivatedTrashExile, setSelectedSigniActivatedTrashExile,
    selectedSigniActivatedBeat, setSelectedSigniActivatedBeat,
    signiActCharmTrashVar, setSigniActCharmTrashVar,
    openSigniActivated, closeSigniActivated,
  } = useSigniActivated();
  // シグニ出現時コスト付き任意【出】効果（＋OPTIONAL_COST エナ選択）
  const {
    pendingSigniOnPlayCost, setPendingSigniOnPlayCost, selectedSigniOnPlayCost, setSelectedSigniOnPlayCost,
    selectedSigniOnPlayDiscard, setSelectedSigniOnPlayDiscard,
    selectedSigniOnPlayEnergyTrash, setSelectedSigniOnPlayEnergyTrash,
    selectedSigniOnPlayFieldTrash, setSelectedSigniOnPlayFieldTrash,
    selectedSigniOnPlayExceed, setSelectedSigniOnPlayExceed,
    selectedSigniOnPlayBeat, setSelectedSigniOnPlayBeat,
    selectedSigniOnPlayArtsTrash, setSelectedSigniOnPlayArtsTrash,
    selectedSigniOnPlayTrashToDeck, setSelectedSigniOnPlayTrashToDeck,
    selectedSigniOnPlayUnderTrash, setSelectedSigniOnPlayUnderTrash,
    signiOnPlayCharmTrashVar, setSigniOnPlayCharmTrashVar,
    selectedOptCost, setSelectedOptCost, closeSigniOnPlayCost,
  } = useSigniOnPlayCost();
  // キーピース
  const {
    showKeyModal, setShowKeyModal, pendingKeyCard, setPendingKeyCard, selectedKeyCost, setSelectedKeyCost,
    pendingKeyActivated, setPendingKeyActivated, selectedKeyActivatedCost, setSelectedKeyActivatedCost,
    selectedKeyActivatedDiscard, setSelectedKeyActivatedDiscard, keySubstituteEnabled, setKeySubstituteEnabled,
    openKeyModal, closeKeyModal, openKeyActivated, closeKeyActivated,
  } = useKeyModals();
  // アシストルリグ
  const {
    showAssistGrowModal, setShowAssistGrowModal, pendingAssistGrowCard, setPendingAssistGrowCard,
    pendingAssistSide, setPendingAssistSide, selectedAssistGrowCost, setSelectedAssistGrowCost,
    pendingAssistActivated, setPendingAssistActivated, selectedAssistActivatedCost, setSelectedAssistActivatedCost,
    selectedAssistActivatedDiscard, setSelectedAssistActivatedDiscard,
    openAssistGrow, closeAssistGrow, openAssistActivated, closeAssistActivated,
  } = useAssistModals();
  // ライフクロスクラッシュ時のカード拡大
  // エンドフェイズ手札捨て選択UI
  const {
    pendingEndDiscard, selectedEndDiscard, setSelectedEndDiscard,
    openEndDiscard, closeEndDiscard, refreshEndDiscard, openRefreshEndDiscard,
  } = useEndDiscard();
  // 効果インタラクション：SELECT_TARGET / SEARCH / CHOOSE / LOOK_AND_REORDER / スタック整列
  const {
    effectSelectedNums, setEffectSelectedNums, rearrangeSlots, setRearrangeSlots,
    stackOrderIds, setStackOrderIds,
    lookReorderOrder, setLookReorderOrder, lookReorderTrash, setLookReorderTrash,
    lookReorderBottom, setLookReorderBottom, selectedMultiChoiceIds, setSelectedMultiChoiceIds,
  } = useEffectInteraction();
  // バトルログUI（展開トグル・ログ配列・自動スクロール ref）
  const [battleSettings] = useState(readBattleSettings);
  const { logExpanded, setLogExpanded, battleLogs, setBattleLogs, logScrollRef } = useBattleLog();
  const prevPhaseRef = useRef<string | null>(null);
  const prevTurnRef  = useRef<number | null>(null);
  // ON_ENERGY_CHARGE / ON_POWER_THRESHOLD 検知用スナップショット（前回観測時のエナ・パワー）
  const prevEnergyRef = useRef<{ host: string[]; guest: string[] } | null>(null);
  /** 🆕手札枚数の前回観測（2026-09-23＝手札の増減をログに出す）。 */
  const prevHandCountRef = useRef<{ host: number; guest: number } | null>(null);
  /** 🆕ライフクロス枚数の前回観測（2026-10-01＝ライフクロスの増減もログに出す）。 */
  const prevLifeCountRef = useRef<{ host: number; guest: number } | null>(null);
  const prevCoinCountRef = useRef<{ host: number; guest: number } | null>(null);
  const prevPowersRef = useRef<Map<string, number> | null>(null);
  // 🆕2026-12-06＝【エナチャージ】をした回数（「あなたが【エナチャージ】をしたとき」＝`energyPowerWatch.ts`）
  const prevEnaChargesRef = useRef<{ host: number; guest: number } | undefined>(undefined);
  // Realtime で受け取った game_logs をローカル state に同期
  const prevGameLogsLenRef = useRef<number>(0);
  // defer: true のログを main update 後に一括 flush するバッファ
  const pendingLogsRef = useRef<import('../types').GameLog[]>([]);
  /**
   * 🆕**§5.1 `V-286`＝自分だけに見えるログ**（DB へは行かない）。
   * 🔴**`battleLogs` と混ぜない**＝下の Realtime 同期が `setBattleLogs(remote)` で**配列ごと入れ替える**ので、
   *   混ぜると相手の1行が届いた瞬間に消える。描画時に時刻でマージする。
   */
  const [privateLogs, setPrivateLogs] = useState<import('../types').GameLog[]>([]);
  /** `appendBattleLogs`（宣言はこれより上）から CPU 対戦かどうかを見るための控え。 */
  const isCpuBattleRef = useRef(false);
  isCpuBattleRef.current = isCpuBattle;
  useEffect(() => {
    const remote = bs?.game_logs ?? [];
    if (remote.length > prevGameLogsLenRef.current) {
      // 🆕2026-10-01＝0手目まで遡れるよう末尾200件への切り詰めを外した（ユーザー報告「ログが0手目まで見えない」）。
      setBattleLogs(remote);
      prevGameLogsLenRef.current = remote.length;
    }
  }, [bs?.game_logs]);

  // 🏁2026-10-22＝「相手の効果が始まった」の上部告知（`EffectAnnounceToast`）は撤去した（ユーザー要望＝邪魔）。
  //   代わりにログのカード名を色付き・タップで拡大にした（下のバトルログ）。
  const [logZoomCard, setLogZoomCard] = useState<CardData | null>(null);

  // 🆕2026-12-08（ユーザー要望）＝**自分がリフレッシュしたらお知らせ**（ターンプレイヤーの2回目は「エンドフェイズに移行します」）。
  //   判定は純関数 `refreshNoticeOf`（前に見た盤面と比べる）。最初に読み込んだ盤面では出さない。
  const [refreshNotice, setRefreshNotice] = useState<RefreshNoticeKind | null>(null);
  const prevRefreshViewRef = useRef<{ state: PlayerState; activeUserId: string | null } | null>(null);
  useEffect(() => {
    if (!bs || !user || bs.global_phase !== 'PLAYING') return;
    const mine = bs.host_id === user.id ? bs.host_state : bs.guest_id === user.id ? bs.guest_state : null;
    if (!mine) return;
    const kind = refreshNoticeOf(prevRefreshViewRef.current, mine, user.id);
    prevRefreshViewRef.current = { state: mine, activeUserId: bs.active_user_id ?? null };
    if (kind) setRefreshNotice(cur => (cur === 'secondTurnEnd' ? cur : kind));
  }, [bs?.host_state, bs?.guest_state, bs?.active_user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  const appendBattleLogs = useCallback((rawEntries: string[], opts?: { defer?: boolean; actor?: string; perspective?: boolean }) => {
    if (rawEntries.length === 0 || !user) return;
    const now = new Date().toISOString();
    // 🆕2026-12-16＝**行の行為者**（表示の [自分]／[相手]＝`logPerspective.ts` の `tagLogText`）。
    //   優先＝行の印（ルール処理＝持ち主）> 呼び手の明示（スタックの解決＝先頭の持ち主）> 解決中の対話の効果の持ち主
    //   > CPU の処理中 > 書いた本人。⚠本文は変えない（印は外して書く）。
    const cur = bsRef.current;
    const defaultActor = opts?.actor ?? cur?.pending_effect?.sourcePlayerId
      ?? (cpuRunningRef.current ? CPU_PLAYER_ID : user.id);
    const actorById = new Map<string, string>();
    const entries = rawEntries.map(l => {
      const { side, text: rawText } = splitLogActor(l);
      let text = rawText;
      const sideId = side === 'host' ? cur?.host_id : side === 'guest' ? cur?.guest_id : undefined;
      // 🆕2026-12-16（WX03-030 の報告）＝engine の本文は持ち主の視点＝書き手（このブラウザ）と違えば書き手の視点へ入れ替えて保存する。
      if (opts?.perspective && side === null) text = toWriterPerspective(text, defaultActor, user.id);
      // 画面に出す本文（`displayLogLines` が処理名の ID を落とした行）でも引けるようにする。
      for (const k of [text, ...displayLogLines([text])]) actorById.set(k, sideId ?? defaultActor);
      return text;
    });
    const actorOf = (line: string) => actorById.get(line) ?? defaultActor;
    // 🆕🔴**§5.1 `V-286`＝「自分だけに見える行」をここで割る**（印は `hiddenInfo.ts`）。
    //   `game_logs` は部屋で1本＝**RPC へ渡した瞬間に相手の画面に出る**ので、
    //   「デッキの一番上を見る」のように**見た本人しか知らないはずの札**は
    //   ローカルの `privateLogs` にだけ積み、**`newLogs`（＝DB 行）には絶対に入れない**。
    const { shared, own } = splitLogsByVisibility(entries);
    if (own.length > 0) {
      // ⚠CPU 対戦では CPU の効果も**この**ブラウザで解決される＝CPU が手番を握っている間は出さない。
      const cpuIsActing = cpuRunningRef.current
        || bsRef.current?.active_user_id === CPU_PLAYER_ID
        || bsRef.current?.pending_effect?.respondPlayerId === CPU_PLAYER_ID;
      if (canShowPrivateLog({ isCpuBattle: isCpuBattleRef.current, cpuIsActing })) {
        const ownLogs = displayLogLines(own).map(action => ({ timestamp: now, user_id: user.id, action, actor: actorOf(action) }));
        setPrivateLogs(prev => [...prev, ...ownLogs]);
      }
    }
    if (shared.length === 0) return;
    // 🆕**行が書かれた時点の盤面番号を刻む**（2026-09-23「何手目に戻る」）＝
    //   画面の「何手目」はログの行番号だが、**戻す先は盤面のスナップショット**なので対応を行に持たせる。
    //   ⚠列が無い環境（SQL 未適用）では `undefined`＝その行は戻し先にできないだけで対戦は動く。
    const moveNo = bsRef.current?.move_no;
    // 🆕2026-12-14（報告 12756459）＝処理名の ID を落として書く（`logText.ts`）。
    const newLogs = displayLogLines(shared).map(action => ({ timestamp: now, user_id: user.id, action, actor: actorOf(action), ...(typeof moveNo === 'number' ? { move_no: moveNo } : {}) }));
    // ローカルに即時反映
    setBattleLogs(prev => {
      const next = [...prev, ...newLogs];
      prevGameLogsLenRef.current = next.length;
      return next;
    });
    if (opts?.defer) {
      // DB 書き込みを pendingLogsRef にバッファ（main update 後に一括 flush）
      pendingLogsRef.current.push(...newLogs);
    } else {
      // DB に即時書き込んで相手に同期
      supabase.rpc('append_battle_logs', { p_room_id: roomId, p_logs: newLogs })
        .then(({ error }) => { if (error) console.error('[battle_log]', error.message); });
    }
  }, [roomId, user]);

  const flushBattleLogs = useCallback(async () => {
    if (pendingLogsRef.current.length === 0) return;
    const toFlush = [...pendingLogsRef.current];
    pendingLogsRef.current = [];
    const { error } = await supabase.rpc('append_battle_logs', { p_room_id: roomId, p_logs: toFlush });
    if (error) console.error('[battle_log]', error.message);
  }, [roomId]);

  const transitioningRef = useRef(false);
  /**
   * 両者のルリグが置けて引き直しへ進める書き込みの最中か。
   * 🔴2026-12-25＝じゃんけんの `transitioningRef` と分ける＝相手が先にじゃんけんを解決した対戦では、自分の解決待ち（1.8秒）の間に
   *   両者の配置が終わり、ここで見送ったまま二度と進まなかった（両者「相手の準備を待っています」・`npm run play:ui` で発見）。
   */
  const lrigPhaseRef = useRef(false);
  /** 🆕§5.1 `V-284`＝じゃんけんの解決を予約した「手の組」（再レンダーで張り直さないための鍵）。 */
  const jankenResolveRef = useRef<string | null>(null);
  const cpuJankenRef = useRef<{ human: string; pick: string } | null>(null);
  const stackProcessingRef        = useRef(false);  // resolveStackNext の多重実行防止
  const lastResolvedEntryIdRef    = useRef<string | null>(null); // 直前に処理したキュー先頭のID（DB伝播前の二重処理防止）
  const doPhaseAdvanceRef                = useRef<(() => Promise<void>) | null>(null);
  // 🆕2026-09-29＝エンドフェイズの自動進行（下の useEffect）は**そのターンのエンドフェイズにつき1回だけ**。
  //   実行中フラグだけでは足りなかった（実機で観測）＝書き込みが返った直後の再発火はまだ古い state を見ており、
  //   ①（予約型の「ターン終了時」）を3回計算してログが三重に出た。古い state のまま書き戻すと、
  //   「ターン終了」で進めたフェイズを END へ戻してしまう危険もある。⇒ ターン単位の鍵で止める。
  const turnEndAutoKeyRef                = useRef<string | null>(null);
  /** アップ・ドローフェイズの自動進行＝進めたフェイズ（1回だけ）と、効果を処理したフェイズ（止まって見せる）。 */
  const startPhaseAutoRef                = useRef<{ key: string | null; handled: string | null }>({ key: null, handled: null });
  const triggerPendingCrashRef           = useRef<(() => Promise<void>) | null>(null);
  const resolveStackNextRef              = useRef<(() => Promise<void>) | null>(null);
  const handleCutinPassRef               = useRef<(() => Promise<void>) | null>(null);
  const checkPowerZeroBanishRef          = useRef<(() => Promise<void>) | null>(null);
  const checkContMutationsRef            = useRef<(() => Promise<void>) | null>(null);
  const checkAttackPhaseEndRef            = useRef<(() => Promise<void>) | null>(null);
  const checkRefreshTurnEndRef            = useRef<(() => Promise<void>) | null>(null);   // §5.6 `C-9` `R-28`
  const checkLimitExcessRef              = useRef<(() => Promise<void>) | null>(null);   // §5.3 `O-532`（`R-44`/`R-48`）
  const checkDeferredRefreshRef          = useRef<(() => Promise<void>) | null>(null);   // 2026-09-18 リフレッシュはすべての処理の後

  const resolvePendingSigniBattleRef     = useRef<(() => Promise<void>) | null>(null);
  const resolvePendingLrigAttackRef      = useRef<(() => Promise<void>) | null>(null);
  // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝ルール処理の二重処理防止の指紋（旧 `last*KeyRef` 5本）は
  //   `controller/ruleChecks.ts` の `RuleCheckMemo` に束ねた。🔴**毎回作り直さない**（指紋が消えると同じ処理を何度も書く）。
  const ruleMemoRef = useRef(createRuleCheckMemo());

  // フェーズ変化をバトルログに記録（アクティブプレイヤーのみDB書き込み）
  useEffect(() => {
    if (!bs) return;
    const phase = bs.turn_phase;
    const turn  = bs.turn_count;
    if (prevPhaseRef.current === phase && prevTurnRef.current === turn) return;
    if (prevPhaseRef.current !== null) {
      if (bs.active_user_id === user.id) {
        // 🆕2026-12-06＝文言は観戦と共有（`spectateLog.ts`）。
        appendBattleLogs([phaseChangeLogLine(phase, turn, 'あなた')]);
      } else if (bs.active_user_id === CPU_PLAYER_ID) {
        appendBattleLogs([phaseChangeLogLine(phase, turn, 'CPU')]);
      }
    }
    prevPhaseRef.current = phase;
    prevTurnRef.current  = turn;
  }, [bs?.turn_phase, bs?.turn_count, bs?.active_user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕**手札の枚数が変わったらログに出す**（2026-09-23 ユーザー要望）。判定は `battle/log/handCountLog.ts`。
  // 🔴**書くのはホスト側だけ**＝`game_logs` は部屋で1本なので両者が書くと同じ行が2回出る
  //   （先行例＝下の ON_ENERGY_CHARGE ウォッチャー「二重 push を避けるため push はホスト側のみ」）。
  // ⚠**セットアップ中（マリガン）は数えない**＝配り直しの往復がそのままログに出て読めなくなる。
  useEffect(() => {
    if (!bs || !user) return;
    const cur = { host: bs.host_state?.hand?.length ?? 0, guest: bs.guest_state?.hand?.length ?? 0 };
    const prev = prevHandCountRef.current;
    prevHandCountRef.current = cur;
    // 🆕ライフクロスも同じ規約（ホストだけ・セットアップ中は数えない・戻した直後は書かない）で差分を書く。
    const curLife = { host: bs.host_state?.life_cloth?.length ?? 0, guest: bs.guest_state?.life_cloth?.length ?? 0 };
    const prevLife = prevLifeCountRef.current;
    prevLifeCountRef.current = curLife;
    // 🆕2026-12-05＝コインも同じ規約（ユーザー要望）。
    const curCoin = { host: bs.host_state?.coins ?? 0, guest: bs.guest_state?.coins ?? 0 };
    const prevCoin = prevCoinCountRef.current;
    prevCoinCountRef.current = curCoin;
    if (bs.global_phase !== 'PLAYING') return;
    if (!prev || !prevLife || !prevCoin || user.id !== bs.host_id) return;
    // 🔴🆕**「手を戻した」ぶんの差は書かない**（2026-09-23 `V-287` の実機で実測）＝盤面が丸ごと
    //   過去へ跳ぶので、そのままだと `相手の手札 -1枚（6枚→5枚）` が**戻した直後に出て、
    //   誰かが札を捨てたように読める**。⚠下の `DONE` の後片付けで ref を消しているが、
    //   この hook のほうが**先に**走るので間に合わない＝ここでも見る（基準の取り直しは上で済んでいる）。
    if (bs.rewind_request?.status === 'DONE') return;
    const lines = [
      ...handCountLogLines({ self: prev.host, opp: prev.guest }, { self: cur.host, opp: cur.guest }),
      ...lifeCountLogLines({ self: prevLife.host, opp: prevLife.guest }, { self: curLife.host, opp: curLife.guest }),
      ...coinCountLogLines({ self: prevCoin.host, opp: prevCoin.guest }, { self: curCoin.host, opp: curCoin.guest }),
    ];
    if (lines.length > 0) appendBattleLogs(lines);
  }, [bs?.host_state?.hand?.length, bs?.guest_state?.hand?.length, bs?.host_state?.life_cloth?.length, bs?.guest_state?.life_cloth?.length, bs?.host_state?.coins, bs?.guest_state?.coins, bs?.global_phase, bs?.rewind_request?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // 🆕2026-12-20＝キー／キー＋レガシー／レガシーのデッキはアシスト左右を置かない（`utils/deckAssistFormat.ts`）。
    let cancelled = false;
    const isCancelled = () => cancelled;
    const deckCardMap = new Map(cards.map(c => [c.CardNum, c] as const));
    const variantIdx = buildVariantNumIndex(variantCards);
    // 🔴2026-12-25＝統合した番号の付け替えもここで通す＝対戦画面は DB の行を直接読むので、一覧（`deckFromRow`）だけで直しても
    //   古い番号で保存されたデッキは対戦で未知のカードになっていた（`npm run play:ui` で発見）。
    const dropAssist = <T extends NonNullable<typeof myDeckData>>(row: T): T => dropAssistRolesOfRow(migrateMergedCardNums(row), deckCardMap, variantIdx);
    persist.fetchState()
      .then(({ data, error }) => {
        if (cancelled) return;
        if (error) console.error('battle_states 取得エラー:', error.message);
        if (data) {
          setBs(data as BattleStateRow);
          if ((data as BattleStateRow).guest_id === CPU_PLAYER_ID) {
            setIsCpuBattle(true);
            void retryLoad(async () => {
              const { data: rd } = await supabase.from('rooms').select('guest_deck_id').eq('id', roomId).single();
              if (!rd?.guest_deck_id) return null;
              return (await supabase.from('decks').select(DECK_DATA_COLUMNS).eq('id', rd.guest_deck_id).single()).data;
            }, { isCancelled }).then(dd => { if (dd) setCpuDeckData(dropAssist(dd as unknown as NonNullable<typeof cpuDeckData>)); });
          }
        }
      });

    void retryLoad(async () => (await supabase.from('decks').select(DECK_DATA_COLUMNS).eq('id', myDeckId).single()).data, { isCancelled })
      .then(data => { if (data) setMyDeckData(dropAssist(data as unknown as NonNullable<typeof myDeckData>)); });
    return () => { cancelled = true; };
  }, [roomId, myDeckId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!bs) return;
    const isHost = user.id === bs.host_id;

    // じゃんけん結果処理（両プレイヤー共通：どちらか一方が実行）
    // 🔴🆕**2026-09-22（§5.1 `V-284`）＝再レンダーのたびに解決を作り直さない。**
    //   旧実装は `setTimeout(1800ms)` を cleanup で**毎回取り消して張り直して**いた＝
    //   1.8秒より短い間隔で `bs` が更新され続けると（realtime のエコー等）**解決が永久に先送りされ**、
    //   画面が「あいこ！ もう一度選んでください…」のまま固まる。
    //   📏実測＝実機の通し対戦（`verifyFullMatch.mjs cpu`）が**3回中3回、初回だけ**この形で止まった
    //   （再実行では通るので「たまの flake」に見えていた）。
    //   🔑**直し方＝同じ手の組に対する予約は1つだけ**（`jankenResolveRef` に組を覚える）＝
    //     再レンダーでは何もせず、走っているタイマーをそのまま完走させる。
    //   ⚠**cleanup でタイマーを消さない**（消すと元の症状に戻る）。⚠失敗時は予約を解放して再試行できるようにする。
    if (bs.setup_phase === 'JAN_KEN' && bs.host_janken && bs.guest_janken) {
      const pairKey = `${bs.host_janken}/${bs.guest_janken}`;
      if (jankenResolveRef.current === pairKey) return;
      jankenResolveRef.current = pairKey;
      const winner = jankenWinner(bs.host_janken, bs.guest_janken, bs.host_id, bs.guest_id);
      const update = reduceBattle(bs, { type: 'RESOLVE_JANKEN', winnerId: winner });
      setTimeout(() => {
        // 相手が先に解決して次の段階へ進んでいたら書かない（後から書くと段階が巻き戻る）
        if (bsRef.current?.setup_phase !== 'JAN_KEN') { jankenResolveRef.current = null; return; }
        persist.commit(update)
          .then(() => { jankenResolveRef.current = null; })
          .catch(() => { jankenResolveRef.current = null; });
      }, jankenResultMs(bs.guest_id));
      return;
    }

    // 以下はホストのみが担当するフェーズ遷移
    if (!isHost || lrigPhaseRef.current) return;

    if (bs.setup_phase === 'LRIG_SELECT' && bs.host_lrig_selected && bs.guest_lrig_selected) {
      lrigPhaseRef.current = true;
      persist.commit(reduceBattle(bs, { type: 'SET_SETUP_PHASE', phase: 'MULLIGAN' }))
        .then(() => { lrigPhaseRef.current = false; }, () => { lrigPhaseRef.current = false; });
      return () => { lrigPhaseRef.current = false; };
    }
  }, [
    bs?.setup_phase,
    bs?.host_lrig_selected, bs?.guest_lrig_selected,
    bs?.host_janken, bs?.guest_janken,
  ]);

  // PLAYING 移行時に loading をリセット（マリガン確定後の loading=true をクリア）
  useEffect(() => {
    if (bs?.global_phase === 'PLAYING') setLoading(false);
  }, [bs?.global_phase]);

  // CPU の起動（セットアップ・ターン）と見張り＝`battle/hooks/useCpuDriver.ts`
  const { cpuTurnRef, cpuSetupRef, cpuRunningRef } = useCpuDriver({
    bs, bsRef, setBs, persist, isCpuBattle, cpuDeckData, pendingCommitsRef, lastCommitUpdatedAtRef,
  });



  // CPU対戦：effectスタック整列をCPUが自動確定
  useEffect(() => {
    if (!isCpuBattle || !bs?.effect_stack || bs.pending_effect || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    const stack = bs.effect_stack;
    const cpuIsTurnPlayer = bs.active_user_id === CPU_PLAYER_ID;
    const cpuNeedsOrder = cpuIsTurnPlayer
      ? (!stack.orderTurnDone && stack.pendingTurn.length > 1)
      : (!stack.orderOppDone && stack.pendingOpp.length > 1);
    if (!cpuNeedsOrder) return;
    const cpuPending = cpuIsTurnPlayer ? stack.pendingTurn : stack.pendingOpp;
    const timer = setTimeout(async () => {
      const orderedIds = cpuPending.map(e => e.id);
      const newStack = cpuIsTurnPlayer
        ? confirmTurnOrder(stack, orderedIds)
        : confirmOppOrder(stack, orderedIds);
      await persist.commit(reduceBattle(bs, { type: 'SET_STACK', stack: newStack, settle: true }));
    }, CPU_ACTION_DELAY);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, isCpuBattle, bs?.effect_stack, bs?.pending_effect]);

  // ── バトルに必要なカードだけを抽出（全1万枚+ を毎回スキャンしない） ────────────
  // 自分のデッキ + bs の全ゾーンにある CardNum を収集し、大本の cards から Map を作る。
  // 大本の cards 配列は一切変更しない。
  const battleCardNums = useMemo(() => {
    const nums = new Set<string>();
    // インスタンスID（CardNum#N）からCardNumを取り出して登録
    const addAll = (arr?: string[]) => arr?.forEach(n => nums.add(getCardNum(n)));
    const addState = (s: PlayerState) => {
      addAll(s.deck); addAll(s.lrig_deck); addAll(s.hand);
      addAll(s.life_cloth); addAll(s.trash); addAll(s.lrig_trash);
      addAll(s.energy); addAll(s.field.lrig);
      // 🆕§5.3 `O-550`（2026-11-30・実機で発見）＝除外ゾーン。《レゾネーター》は除外した2枚のレベル・パワー・能力を写すので、
      //   ここを抜くと除外した瞬間に写し元の CardData／効果が落ち、印刷の 1000 のままになる。
      addAll(s.excluded);
      // ※ battleCardMap は base CardNum でフィルタするため、instanceId（CardNum#N）ではなく
      //    getCardNum で base 化して登録する（通常は deck/hand 経由で既に載るが、盤面直接注入や
      //    効果生成シグニも確実にロードするため）。
      s.field.signi.forEach(stack => stack?.forEach(n => nums.add(getCardNum(n))));
      if (s.field.check) nums.add(getCardNum(s.field.check));
      // 🆕チェックゾーンに留まっているカード（§5.3 `O-143`）＝どのゾーンにも居ないのでここで拾う。
      (s.field.check_rest ?? []).forEach(n => nums.add(getCardNum(n)));
      if (s.spell_in_check_zone) nums.add(getCardNum(s.spell_in_check_zone));
      if (s.field.key_piece) nums.add(getCardNum(s.field.key_piece));
      (s.field.key_piece_extra ?? []).forEach(n => nums.add(getCardNum(n)));
      addAll(s.field.assist_lrig_l); addAll(s.field.assist_lrig_r);
      (s.field.signi_charms ?? []).forEach(n => n && nums.add(getCardNum(n)));
      // 🆕🔴**§5.3 `O-263`（2026-09-06・実機 `V-169` で発見）＝【トラップ】として設置したカード。**
      //   🔴**ここを抜くと、設置した瞬間にそのカードの CardData が `battleCardMap` から落ちる**
      //   （手札／デッキからは外れ、他のどのゾーンにも居ない）＝`trapIconEffectOf` が
      //   `cardMap.get(...) === undefined` で **null を返し、【トラップ】は場を離れるのに
      //   《トラップアイコン》が1度も解決しない無言の no-op** になる。
      //   ⚠**`pending_effect` が候補として抱えている間だけ「たまたま動く」**（下の O-142 の枝で載るため）＝
      //     対話を伴う入口（`explicit`）では緑、伴わない入口（`source_zone`）だけが黙って死ぬ、という
      //     切り分けにくい形で出ていた。
      //   🔑`signi_facedown_attached` / `signi_soul` / `signi_seeds` と**同じ穴**（上の注記と同根）。
      (s.field.signi_traps ?? []).forEach(n => n && nums.add(getCardNum(n)));
      // 🆕**【マジックボックス】も同じ形**（`INTERNAL_SET_MAGIC_BOX` が deck/hand から抜いて
      //   `signi_magic_boxes` へ置く＝どのゾーンにも居なくなる）。上と同じ理由でここに載せる。
      (s.field.signi_magic_boxes ?? []).forEach(n => n && nums.add(getCardNum(n)));
      // §5.3 `O-81`＝**裏向きで付けられたカード**（`signi_facedown_attached`）。⚠**ここを抜くと
      //   付けた瞬間にそのカードの CardData が battleCardMap から落ちる**（手札からは外れ、他のどのゾーンにも居ない）。
      //   実測（2026-08-26 実機）＝`WX16-003-E3` の `FACEDOWN_REVEALED_JUST{cardType:'シグニ'}` が
      //   `cardMap.get(...)===undefined` で常に false になり、離脱時のバニッシュが**一度も発火しなかった**。
      (s.field.signi_facedown_attached ?? []).forEach(arr => arr?.forEach(n => nums.add(getCardNum(n))));
      (s.field.signi_soul   ?? []).forEach(n => n && nums.add(getCardNum(n)));
      (s.field.signi_seeds  ?? []).forEach(n => n && nums.add(getCardNum(n)));
      (s.field.facedown_signi ?? []).forEach(n => n && nums.add(getCardNum(n))); // 裏向きシグニ（WXDi-P10-034）のカードデータをロード
      Object.values(s.field.trap_under ?? {}).flat().forEach(n => nums.add(getCardNum(n)));
      (s.field.facedown_under ?? []).forEach(u => u?.forEach(n => nums.add(getCardNum(n)))); // その下に残ったカード
      // signi_acce: 手札/エナから装着されたアクセカード自身のロードに必須（装着でhand/energyから外れるため
      //   これを走査しないと自身のON_ACCE_ATTACH能力等がeffectsMapから脱落する。WXK05-041デコレ）。
      allAcceCards(s.field).forEach(n => nums.add(getCardNum(n)));
      addAll(s.field.free_zone);
      if (s.field.cheer) nums.add(getCardNum(s.field.cheer));   // 🆕§5.3 `O-538` チアゾーン
      addAll(s.field.cheer_under);   // 🆕§5.3 `O-542`(b) チアゾーンのシグニの下のカード
      // beat_zone: シグニが【ビート】になると field.signi から外れ beat_zone に移るため、これを走査しないと
      //   なったカード自身の ON_BECOME_BEAT（self）が effectsMap から脱落し collectBeatBecameTriggers の
      //   self ループ（effectsMap.get(becameNum)）が空を引く（続き121・WDK14-017 で確認）。any_ally 側は
      //   場に残る発火元シグニ（WDK14-014）から拾えるため非対称に self だけ欠落していた。
      addAll(s.field.beat_zone);
    };
    if (myDeckData) { addAll(myDeckData.main_deck); addAll(myDeckData.lrig_deck); }
    // 🔴CPU のデッキも載せる＝載せないと、人間と別のデッキを持たせた CPU は対戦開始時にルリグの種別・レベルを
    //   引けず（`cardMap.get(...)===undefined`）、**ルリグを置けないままセットアップが止まっていた**
    //   （検証は人間と同じデッキで回していたので出なかった）。
    if (cpuDeckData) { addAll(cpuDeckData.main_deck); addAll(cpuDeckData.lrig_deck); }
    if (bs) { addState(bs.host_state); addState(bs.guest_state); }
    // 🔴🆕**解決待ちの `pending_effect` が抱えているカードも載せる**（§5.3 `O-142`・2026-08-29 実機で発見）。
    //   `LOOK_AND_REORDER` は見たカードを**デッキから抜いて `interaction.cards` に持つ**ので、その間だけ
    //   どのゾーンにも居らず `battleCardMap` から落ちる。⇒ resume の continuation で走る後続ステップが
    //   `cardMap.get(...)===undefined` を引き、**そのカードの属性を読む判定が全部 false / 0 に倒れる**。
    //   実測（実機 `o142LevelSame`）＝「この方法で公開されたシグニの**レベルと同じだけ**－」が
    //   Lv3 のカードでも **0**（＝レベル修整なし）になった。デッキに同名カードが他にも残っていると
    //   **たまたま正しく動く**ため、`WD01-013`（複数枚）では気づけなかった。
    //   ⚠`signi_facedown_attached` を足したとき（`WX16-003-E3`）と**同じクラスの穴**＝
    //   「どのゾーンにも居ない一時的な保持場所」は全部ここへ足す。
    //   ⚠**深さ優先で全文字列を拾う**＝`cards` / `candidates` / `cardNum` / `revealed` … と
    //   `PendingInteractionDef` の形ごとにキー名が違い、増えるたびに漏れるため。
    //   カード番号でない文字列（effectId 等）が混ざっても `cards.filter` で落ちるので無害。
    if (bs?.pending_effect) {
      const addFromPending = (v: unknown): void => {
        if (typeof v === 'string') { nums.add(getCardNum(v)); return; }
        if (Array.isArray(v)) { v.forEach(addFromPending); return; }
        if (v && typeof v === 'object') Object.values(v).forEach(addFromPending);
      };
      addFromPending(bs.pending_effect);
    }
    nums.add('WXDi-P07-TK01-A'); // サーバントZEROトークン（常時ロード）
    nums.add('WX24-D1-TK1');     // 【リミットアッパー】トークン（ルリグゾーン左に表示・常時ロード）
    // クラフトカード（ADD_CRAFT_TO_LRIG_DECKでゲーム外から生成・cardMapに必要）
    nums.add('WXK01-TK-01A');   // 棘々迷路
    nums.add('WXK03-TK-01B');   // 落華流粋
    nums.add('WXK09-TK-01A');   // 改造素材
    nums.add('WX25-P1-TK1');   // ダーク・バウンダリー（ヤミノアーツ①）
    nums.add('WX25-P1-TK2');   // 背闇之陣（ヤミノアーツ②）
    nums.add('WX25-P1-TK3');   // ダーク・アナライズ（ヤミノアーツ③）
    nums.add('WX25-P1-TK4');   // 闇気揚々（ヤミノアーツ④）
    nums.add('WX25-P1-TK5');   // ダーク・アウト（ヤミノアーツ⑤）
    // 🆕§5.3 `O-543`（2026-10-14・実機 `V-296` で発見）＝《メル＝エンゼルキス》（`WX26-P1-030-E1`）がアクセにするクラフト。
    //   🔴ここに無いと cardMap に載らず、クラフトの選択肢が**全部押せない**（`available:false`）まま止まる。
    nums.add('WX26-P1-TK01A');   // コードイート　マヨネーズ
    nums.add('WX26-P1-TK02A');   // コードイート　ステーキソース
    nums.add('WX26-P1-TK03A');   // コードイート　チョコスプレー
    // シグニトークン（ADD_TO_FIELD cardName指定で生成されるゲーム外カード）
    nums.add('WX25-CP1-TK1A');   // 雷ちゃん
    nums.add('WX24-P3-TK1A');    // ママ勇者
    nums.add('WXDi-CP02-TK01A'); // ペロロ人形
    nums.add('WXDi-CP02-TK02A'); // 雨雲号
    nums.add('WXDi-CP02-TK03B'); // クルセイダーちゃん
    nums.add('WX25-P1-TK6');     // 幻怪 ヤミノザンシ（ON_LEAVE_FIELD で怪異シグニ離脱時に生成）
    nums.add('WX25-P3-TK03');    // 【みこみこ親衛隊】キーワードトークン（ON_TURN_END trigger用）
    // レゾナクラフト（ADD_CARD_TO_LRIG_DECK_HIDDEN でゲーム外から生成・ルリグデッキへ。G039）
    nums.add('WXDi-P11-TK01');   // 白羅星姫 サタン
    nums.add('WXDi-P11-TK02');   // 白羅星姫 フルムーン
    nums.add('WXDi-P11-TK03');   // 緑参ノ遊姫 メリゴラン
    nums.add('WXDi-P11-TK04');   // 緑参ノ遊姫 アスレ【HARD】
    nums.add('WXDi-P11-TK05');   // 黒大幻蟲 アラクネ・パイダ
    nums.add('WXDi-P11-TK06');   // 黒大幻蟲 オウグソク【FA】
    nums.add('WX25-P2-TK03');    // コードヒート ウィクロンジャービークル
    nums.add('WX25-P2-TK04');    // コードヒート ウィクロンジャーロボ
    nums.add('WX25-P2-TK05');    // 蒼穹将姫 ニヴルヘイム
    nums.add('WX25-P2-TK06');    // 蒼穹将姫 ユミル
    // アクセクラフト（signi_acce はaddStateが走査しない＝反応的ロード不可のため必須。WXDi-P09-007）
    nums.add('WXDi-P09-TK01A');  // コードイート ケチャチャ
    nums.add('WXDi-P09-TK02A');  // コードイート セアブラマシマシ
    nums.add('WXDi-P09-TK03A');  // コードイート オンタマ
    // ハスターリク（hastarliq_zones はaddStateが走査しない＝反応的ロード不可のため必須。WXDi-P05-016）
    nums.add('WXDi-P05-TK01A');  // 【ハスターリク】
    // ピース/クラフト（ADD_CRAFT_TO_LRIG_DECK でルリグデッキへ。WXDi-P16-009/010/011）
    nums.add('WXDi-P16-TK01');   // インビンシブル・ストーリー
    // フェゾーネマジック（スペル/クラフト。WXDi-P14-006/007/008/009/071）
    nums.add('WXDi-P14-TK01');   // フェゾーネマジック・ホワイト
    nums.add('WXDi-P14-TK02');   // フェゾーネマジック・レッド
    nums.add('WXDi-P14-TK03');   // フェゾーネマジック・BLUE
    nums.add('WXDi-P14-TK04');   // フェゾーネマジック・グリーン
    nums.add('WXDi-P14-TK05');   // フェゾーネマジック・ブラック
    // 下に置くクラフト（PLACE_CARD_UNDER_SIGNI。WX25-CP1-083 / WXDi-CP02-061）
    nums.add('WX25-CP1-TK2A');   // 給食推進車両
    nums.add('WXDi-CP02-TK03A'); // 虎丸
    // バリアトークン（free_zoneは反応的ロード可だが初回描画安定化のため明示）
    nums.add('WX24-P1-TK2A');    // 【ルリグバリア】
    nums.add('WX26-CP1-TK01');   // 【シグニバリア】
    // 変身/REV先（field.signi等へ配置され反応的ロードされるが、確実性のため明示）
    nums.add('WXDi-P13-003B');   // 未知の巫女 マユ
    nums.add('WXDi-P13-004B');   // UNKNOWN-CODE-RU-
    nums.add('WXDi-P16-001B');   // 扉の俯瞰者 ウトゥルス
    nums.add('WXDi-P11-010B');   // 夢限 -A-
    // 🔴🆕**裏返し先は「反応的ロード」では間に合わない**（§5.3 `O-226`・2026-09-06・実機で発覚）＝
    //   `card_identity_overrides` を書く engine は `ctx.cardMap.has(flipTo)` を fail-closed で見るので、
    //   ここに無いカードへは**そもそも裏返らない**（＝どのゾーンにも居ないので反応的には載らない）。
    //   golden では全カードの cardMap を渡すため**この穴は再現しない**＝実機でしか出ない。
    //   ⚠この表は静かな上限＝新しい両面ルリグを足したらここにも足す。
    //   守りは `goldenTest.ts` の「§5.3 O-226 裏面ロード」＝live の全 `flipTo` がここに在ることを assert する。
    nums.add('WXK03-003B');      // 夢限 -Ｅ-
    nums.add('PR-Di017B');       // REV:アンコーリング
    // 解決待ちのスペル/効果は一時的にどのゾーンにも属さない（pending_spell は hand から除かれ pending に保持）。
    // この瞬間に effectsMap から脱落すると handleCutinPass で spellEff=undefined となり効果が no-op 化するため、
    // pending_spell.card_num と pending_effect.sourceCardNum も明示的にロード対象へ含める。
    // 🆕2026-12-30＝救済操作で生成するカード（まだどのゾーンにも無い）。
    for (const o of bs?.rewind_request?.rescue ?? []) if (o.created) nums.add(getCardNum(o.created));
    if (bs?.pending_spell?.card_num) nums.add(getCardNum(bs.pending_spell.card_num));
    if (bs?.pending_effect?.sourceCardNum) nums.add(getCardNum(bs.pending_effect.sourceCardNum));
    for (const n of pendingEffectCardNums(bs?.pending_effect)) nums.add(n);
    // 🆕2026-12-15＝絆・コラボライバーのトークン（フリーゾーンに見せるだけ＝`battle/ui/freeZoneTokens.ts`）の絵も載せる。
    if (bs) for (const s of [bs.host_state, bs.guest_state]) for (const n of freeZoneTokenNums(s, cards)) nums.add(n);
    return nums;
  }, [myDeckData, cpuDeckData, bs, cards]);

  // 宣言名の変身規則（《カーニバル　†ＭＡＩＳ†》）が置かれている間だけ、「効果を受けない」シグニの判定用に素の効果表を作る。
  //   （`baseEffectsMap` は下で `battleCardMap` から作る＝循環するので別に持つ。）
  const hasNameRule = [bs?.host_state, bs?.guest_state].some(s => s?.name_identity_rules?.length || s?.name_identity_rules_this_turn?.length);
  const nameRuleEffectsMap = useMemo(
    () => (hasNameRule ? buildBaseEffectsMap(cards.filter(c => battleCardNums.has(c.CardNum))) : undefined),
    [hasNameRule, cards, battleCardNums],
  );

  const battleCardMap = useMemo(() => {
    // namePool の候補検索と resume 時の妥当性検証に限り、全カードデータを同じ ctx 経路へ載せる。
    // pending 自体には候補を積まないため、永続化サイズは増えない。
    const needsAllCardNames = bs?.pending_effect?.interaction.type === 'CHOOSE'
      && bs.pending_effect.interaction.namePool?.source === 'all_cards';
    const baseCards = needsAllCardNames ? cards : cards.filter(c => battleCardNums.has(c.CardNum));
    // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝本体は `controller/battleMaterials.ts`（ヘッドレスは同じ関数で材料を作る）。
    return buildBattleCardMap({ bs, baseCards, userId: user.id, baseEffectsMap: nameRuleEffectsMap });
  }, [cards, battleCardNums, bs, user.id, nameRuleEffectsMap]);
  settlePatchRef.current = patch => settleSigniZonesPatch(patch, battleCardMap);

  // ── 対戦開始：ルリグの自動配置（デッキ編成の指定どおり） ──────────────
  // 🆕2026-09-17（ユーザー決定）＝対戦開始時のルリグ選択画面を廃止し、**デッキで指定したセンター／アシスト左右をそのまま置く**。
  //   どれを置くかは CPU と同じ `resolveDeckLrigSetup`、盤面は同じ `buildLrigSetupState`。
  //   ⚠二重配置の防止＝書き込み中は ref で止め、失敗したら外す（成功すれば `*_lrig_selected` が立って入口で止まる）。
  const lrigAutoPlaceRef = useRef(false);
  useEffect(() => {
    if (!bs || bs.global_phase !== 'SETUP' || bs.setup_phase !== 'LRIG_SELECT' || !myDeckData) return;
    const localIsHost = user.id === bs.host_id;
    if (localIsHost ? bs.host_lrig_selected : bs.guest_lrig_selected) return;
    if (lrigAutoPlaceRef.current) return;
    const pick = resolveDeckLrigSetup(myDeckData.lrig_deck, lrigRolesOfRow(myDeckData), battleCardMap);
    if (!pick) return; // 指定が対戦に出せない形＝画面が理由を出す
    lrigAutoPlaceRef.current = true;
    // ゲストはホストとinstance IDが衝突しないよう #g プレフィックスを使う
    const assignFn = localIsHost ? assignInstanceIds : assignGuestInstanceIds;
    const mainWithIds = assignFn(shuffle(myDeckData.main_deck));
    const lrigWithIds = assignFn(myDeckData.lrig_deck);
    const myState: PlayerState = buildLrigSetupState({
      lrigWithIds, mainWithIds, centerId: lrigWithIds[pick.centerIdx],
      assistLId: pick.assistIdx ? lrigWithIds[pick.assistIdx[0]] : null,
      assistRId: pick.assistIdx ? lrigWithIds[pick.assistIdx[1]] : null,
      cardMap: battleCardMap,
    });
    persist.commit(reduceBattle(bs, {
      type: 'SELECT_LRIG', isHost: localIsHost, selectedCardNum: myDeckData.lrig_deck[pick.centerIdx], state: myState,
    })).then(res => { if (res.error) lrigAutoPlaceRef.current = false; }, () => { lrigAutoPlaceRef.current = false; });
  }, [bs?.global_phase, bs?.setup_phase, bs?.host_lrig_selected, bs?.guest_lrig_selected, myDeckData, battleCardMap]); // eslint-disable-line react-hooks/exhaustive-deps


  // サブコンポーネントや既存ヘルパーに渡す配列（最大〜100枚）。宣言UI用に全カードを載せた間も
  // effectsMap の構築対象は従来どおり対戦に関係するカードだけに保つ。
  // 🆕2026-12-15＝コラボライバーのトークンの絵柄違い（TK02〜06）も足す＝フリーゾーンでライバーごとに別の絵を出す。
  const battleCards = useMemo(() => withLiverArtVariants([...battleCardMap.entries()]
    .filter(([key]) => battleCardNums.has(getCardNum(key)))
    .map(([, card]) => card)), [battleCardMap, battleCardNums]);
  // ログのカード名（色付き・タップで拡大）の照合器＝対戦のカードの名前だけから当てる（`battle/log/logCardLinks.ts`）。
  const logCardMatcher = useMemo(() => buildLogCardMatcher(battleCards), [battleCards]);

  // CONTINUOUS 効果マップ（ベース: カードデータのみ、静的）
  const baseEffectsMap = useMemo(
    () => buildBaseEffectsMap(battleCards),
    [battleCards],
  );

  // granted_effects + under-signi付与 + card_identity_overrides を加味した augmented 効果マップ
  const effectsMap = useMemo(() => {
    // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝本体は `controller/battleMaterials.ts`（ヘッドレスは同じ関数で材料を作る）。
    return buildAugmentedEffectsMap({ bs, baseEffectsMap, cardMap: battleCardMap, userId: user.id });
  }, [bs, baseEffectsMap, user.id, battleCardMap]);

  // §5.7 `S-2`＝CPU デッキの作戦データ（キーカード・優先して出す札・コンボ）。CPU の選択で強さに足し引きする。
  const cpuPlan = useMemo(() => normalizeCpuDeckPlan(cpuDeckData?.cpu_plan), [cpuDeckData]);
  // 🆕2026-12-07＝バグ報告に載せる CPU の山と作戦データ（CPU が実際に使っている `cpuPlan` をそのまま＝あとで同じ判断を考え直せる）。
  // 🆕2027-01-03（ユーザー要望）＝自分のデッキが使うトークン（ルリグデッキの一覧の下）。
  //   絵柄は自分のデッキの指定から引く（`cards` は同じ札だと相手の絵柄が勝つ）。
  const myDeckTokens = useMemo(() => {
    if (!myDeckData) return [];
    const byNum = new Map(cards.map(c => [c.CardNum, c] as const));
    return deckTokensOf([...myDeckData.lrig_deck, ...myDeckData.main_deck], n => byNum.get(n))
      .map(t => withArt(t, myDeckData.art_overrides?.[t.CardNum]));
  }, [myDeckData, cards]);
  const cpuReportDeck = useMemo(() => (isCpuBattle && cpuDeckData ? {
    name: cpuDeckData.name, lrigDeck: cpuDeckData.lrig_deck, mainDeck: cpuDeckData.main_deck,
    roles: lrigRolesOfRow(cpuDeckData), plan: cpuPlan,
  } : undefined), [isCpuBattle, cpuDeckData, cpuPlan]);

  // §5.7 `S-1`＝`effectsMap`（強さの採点に使う）を参照するので、その定義より後ろに置く（前に置くと React Compiler がメモ化を保てず lint error）。
  // CPU対戦：CPU が respondPlayer として応答すべき pending_effect を自動解決
  // 「対戦相手は手札を捨てる」等、効果の解決をCPUが行う必要がある場合
  useEffect(() => {
    if (!isCpuBattle || !bs?.pending_effect) return;
    // 🆕§5.7 `S-5d` 第2段（2026-09-19）＝**「どのハンドラへ渡すか」の振り分けも純関数へ**（`cpuInteractionRespond.ts`）。
    //   画面に残るのは「人が見て分かる速さで遅らせて、**人間と同じハンドラ**を呼ぶ」だけ＝
    //   ヘッドレス（`S-5`）は待たずに同じ戻り値を使う。
    // ⚠**決めるのは遅延の前**（従来も REARRANGE/ALLOCATE/ゾーンはそうだった）。
    //   `SELECT_TARGET`/`CHOOSE` は従来 `setTimeout` の中で決めていたが、`cpuDriver` は
    //   `pending_effect` がある間は走らない（`cpuDriver.ts:20`）ので、**待っている間に盤面も乱数も動かない**＝同値。
    const res = decideCpuInteractionResponse(bs.pending_effect, {
      cpuPlayerId: CPU_PLAYER_ID, hostId: bs.host_id,
      hostState: bs.host_state, guestState: bs.guest_state,
      cards, cardMap: battleCardMap, effectsMap, cpuPlan,
      activePlayerId: bs.active_user_id ?? undefined, turnPhase: bs.turn_phase, turnCount: bs.turn_count,
    });
    if (!res) return;
    const timer = setTimeout(() => {
      switch (res.kind) {
        case 'rearrange': handleRearrangeSigniConfirm(res.arrangement); break;
        case 'allocate': handleAllocatePowerConfirm(res.alloc); break;
        case 'virusZone': handleSelectVirusZoneForEffect(res.zone); break;
        case 'signiZone': handleSelectSigniZoneForEffect(res.zone); break;
        case 'zone': handleSelectZoneForEffect(res.zone); break;
        default:
          if (res.logs.length > 0) appendBattleLogs(res.logs);
          // 🆕2026-12-01＝並べ替え（LOOK_AND_REORDER）はトラッシュ／一番下の印も CPU の答えで渡す（画面のモーダルの印の代わり）。
          handleEffectInteraction(res.selected, res.reorderTrash || res.reorderBottom ? { trash: res.reorderTrash ?? [], bottom: res.reorderBottom ?? [] } : undefined);
      }
    }, CPU_ACTION_DELAY);
    return () => clearTimeout(timer);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCpuBattle, bs?.pending_effect?.respondPlayerId, bs?.pending_effect]);

  // フィールドシグニの有効パワー（CONTINUOUS 効果適用済み）
  const effectivePowers = useMemo(() => {
    // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝本体は `controller/battleMaterials.ts`（ヘッドレスは同じ関数で材料を作る）。
    return buildEffectivePowers({ bs, effectsMap, cardMap: battleCardMap, userId: user.id });
  }, [bs, effectsMap, battleCardMap, user.id]);

  // CONTINUOUS GRANT_KEYWORD（activeCondition 達成）で動的に付与中のキーワード（バッジ表示用）。
  // WD04-010「パワー10000以上でランサー」等、毎フレーム条件評価で変動する付与を keyword_grants とは別に算出する。
  const dynamicKeywords = useMemo(() => {
    const empty = {} as Record<string, string[]>;
    if (!bs) return { my: empty, op: empty };
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    return {
      my: collectContinuousGrantedKeywords(myS, opS, myTurn, effectsMap, battleCardMap, effectivePowers),
      op: collectContinuousGrantedKeywords(opS, myS, !myTurn, effectsMap, battleCardMap, effectivePowers),
    };
  }, [bs, effectsMap, battleCardMap, user.id, effectivePowers]);

  // 🆕2026-12-19（報告 `8ecac206`）＝レベル・リミットが印字から変わっているときの印。
  const fieldMarks = useMemo(() => {
    if (!bs) return undefined;
    const localIsHost = user.id === bs.host_id;
    const [myS, opS] = localIsHost ? [bs.host_state, bs.guest_state] : [bs.guest_state, bs.host_state];
    const myTurn = bs.active_user_id === user.id;
    const printed = (num: string) => printedCardOf(battleCardMap, cards, num);
    return {
      my: collectFieldMarks(myS, opS, myTurn, battleCardMap, effectsMap, printed),
      op: collectFieldMarks(opS, myS, !myTurn, battleCardMap, effectsMap, printed),
    };
  }, [bs, effectsMap, battleCardMap, user.id, cards]);

  // 🆕2026-12-27（ユーザー要望）＝シグニゾーンの「配置不可」の印。
  const zoneBlockMarks = useMemo(() => {
    if (!bs) return undefined;
    const localIsHost = user.id === bs.host_id;
    const [myS, opS] = localIsHost ? [bs.host_state, bs.guest_state] : [bs.guest_state, bs.host_state];
    const myTurn = bs.active_user_id === user.id;
    return {
      my: collectZoneBlockMarks(myS, opS, myTurn, battleCardMap, effectsMap),
      op: collectZoneBlockMarks(opS, myS, !myTurn, battleCardMap, effectsMap),
    };
  }, [bs, effectsMap, battleCardMap, user.id]);

  // 🆕2026-12-28（ユーザー要望）＝シグニゾーンに掛かっている効果（パワー±N・能力の付与と消去・アタック不可）の印。
  const zoneEffectMarks = useMemo(() => {
    if (!bs) return undefined;
    const localIsHost = user.id === bs.host_id;
    const [myS, opS] = localIsHost ? [bs.host_state, bs.guest_state] : [bs.guest_state, bs.host_state];
    const myTurn = bs.active_user_id === user.id;
    return {
      my: collectZoneEffectMarks(myS, opS, myTurn, battleCardMap, effectsMap, effectivePowers, bs.turn_phase),
      op: collectZoneEffectMarks(opS, myS, !myTurn, battleCardMap, effectsMap, effectivePowers, bs.turn_phase),
    };
  }, [bs, effectsMap, battleCardMap, user.id, effectivePowers]);

  // 🆕2026-12-22（ユーザー要望）＝「能力消去」「能力取得」の印。
  const abilityMarks = useMemo(() => {
    if (!bs) return undefined;
    const localIsHost = user.id === bs.host_id;
    const [myS, opS] = localIsHost ? [bs.host_state, bs.guest_state] : [bs.guest_state, bs.host_state];
    const myTurn = bs.active_user_id === user.id;
    return {
      my: collectAbilityMarks(myS, opS, myTurn, battleCardMap, effectsMap, baseEffectsMap, dynamicKeywords.my),
      op: collectAbilityMarks(opS, myS, !myTurn, battleCardMap, effectsMap, baseEffectsMap, dynamicKeywords.op),
    };
  }, [bs, effectsMap, baseEffectsMap, battleCardMap, user.id, dynamicKeywords]);

  /** 選択画面・支払い画面のカード画像に出す印（場以外のカードだけを `CardThumb` が出す）。 */
  const offFieldMarks = useMemo(() => abilityMarks ? { ...abilityMarks.my, ...abilityMarks.op } : null, [abilityMarks]);

  // CONTINUOUS コスト修正（CostIncreaseAction 効果を集計）＋ 遅延コスト増加（NEXT_OPP_TURN）
  const activeCostMods = useMemo(() => {
    if (!bs) return { forMy: [], forOp: [] };
    const localIsHost = user.id === bs.host_id;
    const myS  = localIsHost ? bs.host_state  : bs.guest_state;
    const opS  = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    const mods = calcActiveCostMods(myS, opS, myTurn, effectsMap, battleCardMap);
    // COST_INCREASE(NEXT_OPP_TURN): 対戦相手(opS)が保持する「相手ターンの相手コスト増加」は
    // 自分(myS)のコストへ加算（forMy）。逆に自分が保持するものは相手のコスト表示用（forOp）。
    const toMods = (arr?: Array<{ targetCardType: string; amount: { color: string; count: number }[]; cardName?: string }>): import('../engine/effectEngine').ActiveCostMod[] =>
      (arr ?? []).map(e => ({ direction: 'increase' as const, targetCardType: e.targetCardType, amount: e.amount as import('../engine/effectEngine').ActiveCostMod['amount'], ...(e.cardName ? { cardName: e.cardName } : {}) }));
    return {
      forMy: [...mods.forMy, ...toMods(opS.opp_cost_up_until_opp_turn)],
      forOp: [...mods.forOp, ...toMods(myS.opp_cost_up_until_opp_turn)],
    };
  }, [bs, effectsMap, battleCardMap, user.id]);

  // SPECIFIC_CARD_COST_REDUCE: 特定カード名のコスト軽減（《無×N》）を収集
  const specificCardCostReductions = useMemo(() => {
    if (!bs) return [];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    return collectSpecificCardCostReductions(myS, battleCardMap, effectsMap);
  }, [bs, effectsMap, battleCardMap, user.id]);

  // フィールドのシグニ・キーピース GRANT_LRIG_ABILITY + lrig_granted_auto_effects でルリグに付与された能力
  const grantedMyLrigEffects = useMemo(() => {
    if (!bs) return [];
    const localIsHost = user.id === bs.host_id;
    const myS  = localIsHost ? bs.host_state  : bs.guest_state;
    const opS  = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    // ⚠収集は `lrigActivateGate.collectGrantedLrigEffects` 1本（CPU も同じ関数を呼ぶ＝§6.4 O-1 (f)）。
    return collectGrantedLrigEffects(myS, opS, myTurn, effectsMap, battleCardMap);
  }, [bs, effectsMap, battleCardMap, user.id]);

  // フィールド（シグニ＋センタールリグ）にCONTINUOUS GRANT_KEYWORD マルチエナ（count:ALL）効果があるか
  // WX01-027（シグニ）・WX05-006（ルリグLv5）のような「全エナにマルチエナ付与」効果を検出
  // ⚠**実装は `artsUseGate.ts` の pure 関数1本**（CPU の候補フィルタも同じ関数を呼ぶ＝§8 `O-1`）。
  //   ここに式を写経すると「人間には剥がれているのに CPU では効かない」型の無言のズレになる。
  const myEnaAllMulti = useMemo(() => {
    if (!bs) return false;
    const localIsHost = user.id === bs.host_id;
    return collectEnaAllMulti(
      localIsHost ? bs.host_state : bs.guest_state,
      localIsHost ? bs.guest_state : bs.host_state,
      bs.active_user_id === user.id, effectsMap, battleCardMap);
  }, [bs, effectsMap, user.id, battleCardMap]);

  // 相手フィールドの WXK11-020 により、自分のエナは印字・付与を問わずマルチエナを失う。
  const myEnaMultiStripped = useMemo(() => {
    if (!bs) return false;
    const localIsHost = user.id === bs.host_id;
    return isEnaMultiStripped(
      localIsHost ? bs.host_state : bs.guest_state,
      localIsHost ? bs.guest_state : bs.host_state,
      bs.active_user_id !== user.id, effectsMap, battleCardMap);
  }, [bs, effectsMap, user.id, battleCardMap]);

  // ── Rules of Hooks 対策：PLAYING セクション由来の hooks を if(!bs)/SETUP return より前に置く ──

  // CPU対戦: ゲーム終了時にCPUのACKを自動設定
  useEffect(() => {
    if (!bs || !isCpuBattle || bs.global_phase !== 'FINISHED' || bs.guest_end_ack) return;
    persist.commit(reduceBattle(bs, { type: 'ACK_END', isHost: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCpuBattle, bs?.global_phase, bs?.guest_end_ack, roomId]);

  // CPU対戦: 両者ACK揃い次第ルームを自動削除
  useEffect(() => {
    if (!isCpuBattle || !bs?.host_end_ack || !bs?.guest_end_ack) return;
    leavingRef.current = true;
    persist.remove().then(() => {
      supabase.from('rooms').delete().eq('id', roomId).then(() => onBack());
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCpuBattle, bs?.host_end_ack, bs?.guest_end_ack, roomId, onBack]);

  // 🆕2026-09-17＝**自分が「対戦終了」を押した後は DB を2秒ごとに読み直す**（対人戦も含む）。
  //   🔴相手の確認やルーム削除の通知（Realtime）を1件取りこぼすと、画面は「終了待機中」のまま二度と動かなかった
  //   （押した瞬間に1回読むだけで、その後は通知頼みだった）。両者が押していれば後始末して戻る／行が消えていれば戻る。
  useEffect(() => {
    if (!bs || bs.global_phase !== 'FINISHED') return;
    const myAck = user.id === bs.host_id ? bs.host_end_ack : bs.guest_end_ack;
    if (!myAck) return;
    const id = setInterval(async () => {
      if (leavingRef.current) return;
      const { data, error } = await supabase
        .from('battle_states').select('host_end_ack, guest_end_ack').eq('room_id', roomId).maybeSingle();
      if (error || leavingRef.current) return;
      if (!data) { leavingRef.current = true; onBack(); return; }
      if (data.host_end_ack && data.guest_end_ack) {
        leavingRef.current = true;
        await persist.remove();
        await supabase.from('rooms').delete().eq('id', roomId);
        onBack();
      }
    }, 2000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.global_phase, bs?.host_end_ack, bs?.guest_end_ack, roomId]);

  // CONTINUOUS BLOCK_ACTION 効果によるアクション禁止（フィールド常駐効果）
  const contBlocked = useMemo(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return { forSelf: new Set<string>(), forOther: new Set<string>(), cannotAttackSigni: new Set<string>(), cannotAttackSigniUnlessPayColorless: new Map<string, number>() };
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    // ⚠実効パワーを渡す（§6.4 O-10）＝`ATTACK_COUNT_BY_POWER`（「自身のパワー10000につき一度まで」）が
    //   印刷パワーで数えると、バフを受けても回数が増えない。gate 側も同じ値を見る。
    return calcContinuousBlockedActions(myS, opS, myTurn, effectsMap, battleCardMap, effectivePowers);

  }, [bs, effectsMap, battleCardMap, user.id, effectivePowers]);

  // DEPLOY_RESTRICT（CONTINUOUS 版・WX07-006 レゾナ等）の配置数上限を ExecCtx へ載せる。
  // ⚠**ExecCtx を作るところでは必ずこれを呼ぶこと**＝`ctx.effectsMap` はスタック解決の1経路でしか
  //   代入されないため、engine 側の配置制限を effectsMap 依存にすると「engine は正しいのに実UIでは
  //   丸ごと効かない」dead flag になる（続き296 と同じ罠）。AUTO フラグ版は PlayerState に載るので不要。
  // 🆕**§5.3 O-66（2026-08-25）＝ライフクラッシュ防止の宣言も同じ理由でここへ載せる。**
  //   `LIFE_CRASH`（効果によるクラッシュ）は engine 側で解決されるので、盤面走査を engine に置くと
  //   同じ dead flag を踏む。**「ダメージ以外によってはクラッシュされない」が効くのは効果経路だけ**
  //   なので、ここを埋め忘れると `WX19-046-E2` / `WD13-010-E1`① が丸ごと無効になる。
  // 🆕§5.7（2026-09-18）＝中身は `controller/execCtxDeps.ts`（ヘッドレスからも同じ関数を作れる）。

  // LOSE_COLOR_ALL_ZONES: チームルリグ3体未満→全ゾーン色喪失カードのリスト
  const myColorlessOverrides = useMemo(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return [] as string[];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    // 🆕§5.3 `O-344`＝宣言（`STUB{LOSE_COLOR_ALL_ZONES}`）と条件（`activeCondition`）を live JSON から読む。
    // ⚠`isMyTurn` はこの hook より後で宣言されるのでここで組む（式は 2699 行と同じ）。
    return collectColorlessOverrides(myS, opS, battleCardMap, effectsMap, bs.active_user_id === user.id).ownerColorless;
  }, [bs, battleCardMap, effectsMap, user.id]);

  // PREVENT_ZONE_MOVE_BY_OPP はresolveStackNext内でotherProtectedZonesとして動的計算

  // ENERGY_COLOR_SUBSTITUTE: 色代替ルール（動的計算）
  const myColorSubs = useMemo(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return [] as { from: string[]; to: string }[];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    return collectEnergyColorSubs(myS, battleCardMap, effectsMap);
   
  }, [bs, battleCardMap, effectsMap, user.id]);

  // エナ代替トラッシュ系CONTINUOUS効果（ENERGY_*_TRASH_*）情報
  const myEnergyTrashSubInfo = useMemo(() => {
    const empty = { wildcardInstIds: new Set<string>(), colorOverrideMap: new Map<string, string>(), keySubInstId: null as string | null };
    if (!bs || bs.global_phase !== 'PLAYING') return empty;
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    return collectEnergyTrashSubstituteInfo(myS, battleCardMap, effectsMap);
  }, [bs, battleCardMap, effectsMap, user.id]);

  // 指定色N個をエナの指定名カード1枚でまとめて置換する常在宣言（§5.3 `O-338`）。
  const myWholeEnergySubstitutes = useMemo(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return [];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    return collectEnergyCostSubstitutes(myS, battleCardMap, effectsMap);
  }, [bs, battleCardMap, effectsMap, user.id]);

  // FIELD_ENERGY_SIGNI_GAIN_COLOR: エナゾーンの追加色マップ（instId -> 追加色）
  // ALL_ZONE_BLACK / ALL_CARDS_COLOR_CHANGE_BLACK も考慮
  const myEnergyExtraColors = useMemo((): Map<string, string> => {
    if (!bs || bs.global_phase !== 'PLAYING') return new Map<string, string>();
    const localIsHost = user.id === bs.host_id;
    return collectEnergyExtraColors(
      localIsHost ? bs.host_state : bs.guest_state,
      localIsHost ? bs.guest_state : bs.host_state,
      bs.active_user_id === user.id, effectsMap, battleCardMap);
  }, [bs, battleCardMap, effectsMap, user.id]);

  // エナコストの支払い元プール（§6.4「エナ支払い元の一本化」＝`screens/battle/cost/energyPaySource.ts`）。
  // 先頭 my.energy.length 件はエナゾーンそのもの＝既存の costIndices（エナ index）がそのまま通る。
  // 追加元（`UNDER_CARD_AS_ENERGY_COST`＝シグニの下）が無ければ my.energy と完全に等価。
  const energyPayCtx = useMemo(() => ({
    turnPhase: bs?.turn_phase ?? 'MAIN',
    isMyTurn: bs?.active_user_id === user.id,
    effectsMap,
  }), [bs?.turn_phase, bs?.active_user_id, effectsMap, user.id]);
  const myEnergyPayPool = useMemo((): EnergyPayEntry[] => {
    if (!bs || bs.global_phase !== 'PLAYING') return [];
    const myS = user.id === bs.host_id ? bs.host_state : bs.guest_state;
    return buildEnergyPayPool(myS, energyPayCtx);
  }, [bs, energyPayCtx, user.id]);

  // COPY_LRIG_NAME_ABILITY (CONT): センタールリグの名前エイリアスリスト
  const myLrigNameAliases = useMemo((): string[] => {
    if (!bs || bs.global_phase !== 'PLAYING') return [];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    return collectLrigNameAliases(myS, battleCardMap, effectsMap, opS);
  }, [bs, battleCardMap, effectsMap, user.id]);

  // ARTS_COST_REDUCTION_BY_COST_THRESHOLD: コスト閾値によるアーツコスト軽減
  const myArtsThresholdReductions = useMemo(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return [] as { minTotalCost: number; color: string; reduction: number }[];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    // §6.4 O-10（続き510）＝「対戦相手のターンにアーツを使用する場合、使用コストは《無×N》減る」
    // （`WXK03-071-E1`）も**同じ funnel**（`computeArtsEffectiveCost` の `artsThresholdReductions`）へ合流させる。
    // `minTotalCost:0`＝コスト合計の閾値なし。⚠1回使うと「この能力を失う」ので、消費は
    // アーツ使用の確定地点（`lost_ability_effect_ids_this_turn` へ刻む）で行う。
    return [
      ...collectArtsThresholdCostReductions(myS, battleCardMap, effectsMap),
      ...collectOppTurnArtsCostReductions(myS, opS, myTurn, battleCardMap, effectsMap)
        .map(r => ({ minTotalCost: 0, color: r.color, reduction: r.reduction })),
    ];
  }, [bs, battleCardMap, effectsMap, user.id]);

  /**
   * アーツの使用可否・実効コストを判定するための「支払う側の常在効果」一式（§8 `O-1`）。
   *
   * ⚠**CPU の応答アーツも同じ `buildArtsPayerCtx` から作る**＝人間UIだけ別の式で組み立てると
   * 「人間には使えるのに CPU には使えない」型の無言のズレになる（PLAN §4 教訓 (d)）。
   */
  const myArtsPayerCtx = useMemo((): ArtsPayerCtx | null => {
    if (!bs || bs.global_phase !== 'PLAYING') return null;
    const localIsHost = user.id === bs.host_id;
    return buildArtsPayerCtx({
      actor: localIsHost ? bs.host_state : bs.guest_state,
      opponent: localIsHost ? bs.guest_state : bs.host_state,
      isActorTurn: bs.active_user_id === user.id,
      turnPhase: bs.turn_phase, cardMap: battleCardMap, effectsMap, effectivePowers,
    });
  }, [bs, battleCardMap, effectsMap, user.id, effectivePowers]);


  // HAND_SIGNI_HAS_GUARD_ICON: 手札の特定クラスのシグニがガード可能
  const myHandGuardClasses = useMemo((): string[] => {
    if (!bs || bs.global_phase !== 'PLAYING') return [];
    const localIsHost = user.id === bs.host_id;
    const myS = localIsHost ? bs.host_state : bs.guest_state;
    const opS = localIsHost ? bs.guest_state : bs.host_state;
    const myTurn = bs.active_user_id === user.id;
    return collectHandGuardIconClasses(myS, battleCardMap, effectsMap, opS, myTurn);
  }, [bs, battleCardMap, effectsMap, user.id]);

  // pending_effect の**中身**の同一性キー。
  // 🔴**オブジェクト同一性（`bs?.pending_effect`）を deps にしてはいけない**（Opusタスク12 (cxlvi)）＝
  //   realtime は `battle_states` の行が更新されるたびに `setBs(payload.new)` で**新しいオブジェクト**を渡すので、
  //   pending が1ビットも変わっていなくても下の useEffect が再実行され、
  //   **プレイヤーが選択中の複数枚（`effectSelectedNums`）が黙って全部消える**。
  //   実害＝「２枚まで選ぶ」で選択途中に無関係な行更新（相手の操作・CPU タイマー・realtime 再購読）が届くと
  //   選択が 0 に戻り、`upTo` の効果は 0/1 枚でも「決定」できてしまうため**過少実行のまま完了する**
  //   （`WX16-Re18-E1`＝「2枚選んだのに1枚しか場に出ない」の正体。実機プローブ
  //    `v44SelectionSurvivesUnrelatedStateUpdate` で「決定(1/2)→決定(0/2)」を決定論的に再現した）。
  //   ⚠deps は `bs` 丸ごとにする（`bs?.pending_effect` だと React Compiler が
  //     「推論した依存（bs）より狭い」と判定して最適化をスキップし lint error になる）。
  //     毎更新で再計算されるが、**返る文字列が同じなら下の useEffect は再実行されない**＝目的は達する。
  const pendingEffectKey = useMemo(
    () => (bs?.pending_effect ? JSON.stringify(bs.pending_effect) : null),
    [bs],
  );

  // pending_effectが変わったらカード選択をリセット（別効果の選択状態が残らないように）
  useEffect(() => {
    setEffectSelectedNums([]);
    setSelectedOptCost(new Set());
    setSelectedMultiChoiceIds(new Set());
    setRearrangeSlots([null, null, null]);
    if (!bs?.pending_effect) return;
    const inter = bs.pending_effect.interaction;
    if (inter.type === 'LOOK_AND_REORDER') {
      setLookReorderOrder(prev => {
        const same = prev.length === inter.cards.length && prev.every((n, i) => n === inter.cards[i]);
        return same ? prev : [...inter.cards];
      });
      setLookReorderTrash(prev => (prev.size === 0 ? prev : new Set()));
      setLookReorderBottom(prev => (prev.size === 0 ? prev : new Set()));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEffectKey]);

  // 効果スタック整列UI の更新
  useEffect(() => {
    if (!bs?.effect_stack || !user) { setStackOrderIds([]); return; }
    const stack = bs.effect_stack;
    const isTurnPlayer = bs.active_user_id === user.id;
    const myPending = isTurnPlayer ? stack.pendingTurn : stack.pendingOpp;
    const needOrder = isTurnPlayer ? !stack.orderTurnDone : !stack.orderOppDone;
    if (needOrder && myPending.length > 1) {
      setStackOrderIds(prev => {
        const prevSet = new Set(prev);
        const same = myPending.length === prev.length && myPending.every(e => prevSet.has(e.id));
        return same ? prev : myPending.map(e => e.id);
      });
    } else {
      setStackOrderIds([]);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.effect_stack]);

  // キューが解決可能になったらターンプレイヤーが自動解決
  useEffect(() => {
    if (!bs || !user) return;
    const stack = bs.effect_stack;
    if (!stack) return;
    if (!isReadyToResolve(stack)) return;
    if (stack.queue.length === 0) return;
    if (bs.pending_effect) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    // 対人戦は1つの画面だけが解決する（持ち主が優先＝`stackResolverId`）。CPU戦のクライアントは人間側だけ＝CPU所有の効果もここで解決する。
    if (!isCpuBattle && stackResolverId(bs) !== user.id) return;
    resolveStackNextRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, glowWaiting, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state]); // eslint-disable-line react-hooks/exhaustive-deps

  // 「このメインフェイズを終了する」（`SKIP_MAIN_PHASE`＝`WXK06-078-E1`・§6.4 O-3 続き491）。
  // ⚠🔴従来は**ログを1行出すだけのハンドラ**で、`census:stubs` は「ハンドラがある＝実装済み」と
  //   判定するため計器にも映らない無言 no-op だった（続き459 の教訓の実例）。
  // 🔑消費は「メインフェイズを封じる」1点（`MAIN_PHASE`＝`PHASE_SKIP_BLOCK_IDS` と同じ語彙）＝
  //   ①CPU 側は召喚ループが止まり ②人間側はここで**自動でアタックフェイズへ送る**。
  //   確認ダイアログ（`handlePhaseAdvance`）は通さない＝ルール上の強制終了なので選択肢が無い。
  useEffect(() => {
    if (!bs || bs.global_phase !== 'PLAYING' || bs.turn_phase !== 'MAIN') return;
    if (bs.active_user_id !== user.id) return;         // ターンプレイヤーだけが進める
    if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    const meState = user.id === bs.host_id ? bs.host_state : bs.guest_state;
    const foeState = user.id === bs.host_id ? bs.guest_state : bs.host_state;
    if (meState.field?.check || foeState.field?.check) return;
    if (!(meState.blocked_actions ?? []).includes('MAIN_PHASE')) return;
    doPhaseAdvanceRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.turn_phase, bs?.effect_stack, bs?.pending_effect, bs?.pending_spell, bs?.host_state, bs?.guest_state]); // eslint-disable-line react-hooks/exhaustive-deps

  // SPELL_CUTINレゾナの支払い・配置・ON_PLAYスタックが完了したら、同じ応答者が元スペルを継続する。
  useEffect(() => {
    if (!bs?.pending_spell?.cutin_response_complete || !user) return;
    if (bs.pending_spell.caster_id === user.id) return;
    if (bs.effect_stack || bs.pending_effect || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    handleCutinPassRef.current?.();
  }, [bs?.pending_spell, bs?.effect_stack, bs?.pending_effect, loading, user]);

  // pending_life_crashes の自動消化
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    if (localMy.field?.check) return;
    if (!(localMy.pending_crashed_cards?.length ?? 0)) return;
    triggerPendingCrashRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state, bs?.global_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // パワー0以下シグニの自動バニッシュ
  // 🆕2026-10-01 バグ報告 131184e7＝**処理中フラグ（`loading`）が下りたときにも見直す**＝処理中に盤面が変わり、その後盤面が動かない局面で永久に見逃していた（CPU のアーツでリミット超過のシグニが場に残った）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    // 🆕2026-10-24＝CPU 戦では CPU の手番も見る（ルール処理は手番に関係なく即座＝旧はパワー0のシグニが CPU の手番中に残った）。
    if (bs.active_user_id !== user.id && !isCpuBattle) return;
    checkPowerZeroBanishRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state, bs?.global_phase, bs?.active_user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕**保留になっていたリフレッシュの受け皿**（2026-09-18・公式ルール）。
  //   通常のリフレッシュは効果1つの解決直後（`applyRefreshOnDone`＝誘発した効果より先）とドローフェイズで行う。
  //   ここは「デッキ0枚でもトラッシュが空で保留→あとからトラッシュにカードが置かれた」等、その2か所を通らなかった残り。
  //   ⚠CPU 戦は人間のクライアントが CPU 側も処理する（PvP はターンプレイヤーのクライアントだけ）。
  // 🆕2026-10-01 バグ報告 131184e7＝**処理中フラグ（`loading`）が下りたときにも見直す**＝処理中に盤面が変わり、その後盤面が動かない局面で永久に見逃していた（CPU のアーツでリミット超過のシグニが場に残った）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.turn_phase === 'UP') return;
    if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.active_user_id !== user.id && !isCpuBattle) return;
    checkDeferredRefreshRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.pending_spell, bs?.host_state, bs?.guest_state, bs?.global_phase, bs?.active_user_id, bs?.turn_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕§5.6 `C-9` `R-28`＝**ターンプレイヤーのこのターン2回目のリフレッシュ → ターンを終了**（ルール処理）。
  //   🔴規則が効果スタックの解決経路1本にしか無かったので、盤面が動くたび見る funnel を受け皿にする
  //     （スペル解決・選択の再開・ドローフェイズからのリフレッシュも通る）。
  //   ⚠`turn_phase === 'UP'` を除く理由は `refreshTurnEnd.ts` に書いた（台帳が前ターンの値のまま）。
  // 🆕2026-10-01 バグ報告 131184e7＝**処理中フラグ（`loading`）が下りたときにも見直す**＝処理中に盤面が変わり、その後盤面が動かない局面で永久に見逃していた（CPU のアーツでリミット超過のシグニが場に残った）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.turn_phase === 'UP') return;
    if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    // 🆕2026-10-23＝CPU 戦では CPU の手番も見る（手札調整を CPU の捨て順で自動で行ってから終える）。
    //   旧＝自分の手番だけ＝CPU が効果スタックの外で2回目のリフレッシュをしてもターンが終わらなかった。
    if (bs.active_user_id !== user.id && !isCpuBattle) return;
    checkRefreshTurnEndRef.current?.();
    checkAttackPhaseEndRef.current?.();   // 「このアタックフェイズを終了する」（`attackPhaseEnd.ts`）
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.pending_spell, bs?.host_state, bs?.guest_state, bs?.global_phase, bs?.active_user_id, bs?.turn_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕§5.3 `O-532`＝**レベル超過／リミット超過のルール処理**（RULES.md `R-44`/`R-48`）。
  //   ⚠**自分の盤面は A（レベル超過＝選択の余地なし）だけ自動**＝B/C は `LimitExcessModal` が持ち主に問う。
  //   ⚠**CPU の盤面は問えない**ので A も B/C も自動（`pickLimitExcessZone`）。
  // 🆕2026-10-01 バグ報告 131184e7＝**処理中フラグ（`loading`）が下りたときにも見直す**＝処理中に盤面が変わり、その後盤面が動かない局面で永久に見逃していた（CPU のアーツでリミット超過のシグニが場に残った）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.pending_effect || bs.pending_spell) return;   // スタックが残っているときの可否は `checkLimitExcessRule` が決める
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    checkLimitExcessRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.pending_spell, bs?.host_state, bs?.guest_state, bs?.global_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // CONTINUOUS BANISH / FREEZE / DOWN の自動適用（mandatory 効果：WX16-045 等）
  // 🆕2026-10-01 バグ報告 131184e7＝**処理中フラグ（`loading`）が下りたときにも見直す**＝処理中に盤面が変わり、その後盤面が動かない局面で永久に見逃していた（CPU のアーツでリミット超過のシグニが場に残った）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.active_user_id !== user.id && !isCpuBattle) return;   // 🆕2026-10-24＝CPU 戦では CPU の手番も見る（パワー0と同じ）
    checkContMutationsRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state, bs?.global_phase, bs?.active_user_id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 🆕2026-12-28＝この画面（ホスト）の見張りがこのあと積む【自】（エナに置かれた／パワーがN以上）があるか＝あればアタックの解決を待つ。 */
  const energyPowerTriggerWaiting = (): boolean => {
    if (!bs || user.id !== bs.host_id || !prevEnergyRef.current || !prevPowersRef.current) return false;
    const prev = { energy: prevEnergyRef.current, powers: prevPowersRef.current, enaCharges: prevEnaChargesRef.current };
    return collectEnergyPowerTriggers({ bs, prev, effectsMap, cardMap: battleCardMap }).entries.length > 0;
  };

  // ON_ATTACK_SIGNI処理完了後のバトル解決（pending_signi_battleが設定されスタックが空になったとき）
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (loading) return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    if (!localMy.pending_signi_battle) return;
    // 🆕🔴バグ報告 `4b765502`（2026-09-18）＝**自分の最後の書き込みが手元に届くまで解決しない**（CPU 側 `V-247` と同じ型）。
    //   Realtime は**ログ追記（`append_battle_logs`）の通知でも行を丸ごと差し替える**ので、解決の途中で書いたログの通知が
    //   最終 commit の後に届くと、手元は「まだ `pending_signi_battle` が立っている古い盤面」に戻って**同じアタックを2回解決**していた
    //   （実測＝「〜がライフをクラッシュ」が2行・実際に割れたのは1枚）。届けば `host_state` が変わってここが再発火する。
    if (!ownCommitsArrived(bs)) return;
    if (energyPowerTriggerWaiting()) return;   // 「エナに置かれたとき／パワーがN以上になったとき」の【自】が先（下の見張りが積む）
    resolvePendingSigniBattleRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state, bs?.global_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // ON_ATTACK_LRIG処理完了後のガード応答セット（pending_lrig_attackが設定されスタックが空になったとき）
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (loading) return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    if (!localMy.pending_lrig_attack) return;
    if (!ownCommitsArrived(bs)) return;   // ↑シグニアタックと同じ（バグ報告 `4b765502`）
    if (energyPowerTriggerWaiting()) return;   // 「エナに置かれたとき／パワーがN以上になったとき」の【自】が先（下の見張りが積む）
    resolvePendingLrigAttackRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, bs?.effect_stack, bs?.pending_effect, bs?.host_state, bs?.guest_state, bs?.global_phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // ATTACH_ACCE完了後にacce_just_doneフラグを検出してON_ACCEトリガーを発火
  // my は後で定義されるため bs から直接参照（isHost も後定義のため bs から計算）
  const acceJustDoneRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.acce_just_done : bs.guest_state?.acce_just_done)
    : undefined;
  useEffect(() => {
    if (!bs || !user || !acceJustDoneRef || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.active_user_id !== user.id) return;
    if (bs.effect_stack || bs.pending_effect) return;
    const hostCardNum = acceJustDoneRef;
    const localIsHost = user.id === bs.host_id;
    const localMy: PlayerState = localIsHost ? bs.host_state : bs.guest_state;
    const stateKey = localIsHost ? 'host_state' : 'guest_state';
    const cleared: PlayerState = { ...localMy, acce_just_done: null };
    (async () => {
      setLoading(true);
      try {
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: cleared }));
        await checkAndFireOnAcceTriggersForOwner(cleared, hostCardNum);
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, acceJustDoneRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // 手札公開（hand_revealed_just）/効果による手札捨て（hand_discarded_just）フラグを検出してトリガーを発火
  // フラグはトリガーの有無に関わらず必ずクリアする（残存すると後で誤発火するため）
  const handRevealedJustRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.hand_revealed_just : bs.guest_state?.hand_revealed_just)
    : undefined;
  const handDiscardedJustRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.hand_discarded_just : bs.guest_state?.hand_discarded_just)
    : undefined;
  // CPU戦: CPU(=guest)が効果で捨てた手札のフラグも人間(host)クライアントが処理する（ON_HAND_DISCARDED 'any' 等）
  const cpuHandDiscardedRef = (user && bs && isCpuBattle && user.id === bs.host_id)
    ? bs.guest_state?.hand_discarded_just : undefined;
  // 🆕2026-10-21＝CPU が手札を**公開した**印も処理する（旧＝捨てた印だけ＝CPU の「手札から公開されたとき」の【自】が発動せず印も残った）。
  const cpuHandRevealedRef = (user && bs && isCpuBattle && user.id === bs.host_id)
    ? bs.guest_state?.hand_revealed_just : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    const revealedHJ = handRevealedJustRef ?? [];
    const discardedHJ = handDiscardedJustRef ?? [];
    const cpuDiscardedHJ = cpuHandDiscardedRef ?? [];
    const cpuRevealedHJ = cpuHandRevealedRef ?? [];
    if (revealedHJ.length === 0 && discardedHJ.length === 0 && cpuDiscardedHJ.length === 0 && cpuRevealedHJ.length === 0) return;
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const localMy: PlayerState = localIsHost ? bs.host_state : bs.guest_state;
    const stateKey = localIsHost ? 'host_state' : 'guest_state';
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        // ON_REVEALED_FROM_HAND: 公開されたカード自身のAUTO効果（まだ手札にあるもののみ）
        entries.push(...pureCollectRevealedFromHandTriggers(
          mkTrigCtx(), revealedHJ, localMy, user.id,
          localMy.hand_revealed_just_source_card_num ?? undefined,
        ));
        // ON_SELF_REVEAL_FROM_HAND: あなたが自分の効果で手札からカードを公開したとき、場のシグニ自身のAUTO効果が反応（G198）
        // （hand_revealed_just は1回の公開処理ごとに立つので「同時に複数公開でも一度しか発動しない」が自然に満たされる）
        const selfReveal = revealedHJ.length > 0 ? pureCollectSelfRevealFromHandTriggers(mkTrigCtx(), localMy, user.id) : { entries: [], usedOncePerTurnIds: [] };
        entries.push(...selfReveal.entries);
        // ON_HAND_DISCARDED: 効果による手札捨て（コスト捨てはコスト支払い側で別途収集）
        // ⚠効果の解決で捨てた分は解決の側（`boardDiffTriggers.ts`）が集めて印を消す＝ここに来るのはアタックのために捨てた分など。
        const hd = pureCollectMarkedHandDiscardTriggers(mkTrigCtx(), localMy, user.id,
          localIsHost ? bs.guest_state : bs.host_state, localIsHost ? bs.guest_id : bs.host_id);
        entries.push(...hd.entries);
        const cleared: PlayerState = {
          ...hd.st,
          hand_revealed_just: null,
          hand_revealed_just_source_card_num: null,
          actions_done: selfReveal.usedOncePerTurnIds.length > 0
            ? [...(hd.st.actions_done ?? []), ...selfReveal.usedOncePerTurnIds] : hd.st.actions_done,
        };
        const states: Partial<Record<PlayerStateKey, PlayerState>> = { [stateKey]: cleared };
        // 🆕2026-10-21＝CPU(guest)が手札から公開したカード自身の【自】（ON_REVEALED_FROM_HAND）＋場の ON_SELF_REVEAL_FROM_HAND。
        if (cpuRevealedHJ.length > 0) {
          const gs = bs.guest_state;
          entries.push(...pureCollectRevealedFromHandTriggers(mkTrigCtx(), cpuRevealedHJ, gs, CPU_PLAYER_ID, gs.hand_revealed_just_source_card_num ?? undefined));
          const cpuSelfReveal = pureCollectSelfRevealFromHandTriggers(mkTrigCtx(), gs, CPU_PLAYER_ID);
          entries.push(...cpuSelfReveal.entries);
          const gsBase = states.guest_state ?? gs;
          states.guest_state = { ...gsBase, hand_revealed_just: null, hand_revealed_just_source_card_num: null,
            ...(cpuSelfReveal.usedOncePerTurnIds.length ? { actions_done: [...(gsBase.actions_done ?? []), ...cpuSelfReveal.usedOncePerTurnIds] } : {}) };
        }
        // CPU戦: CPU(guest)が捨てた手札 → CPU自身の self/any 効果 + 人間(host)の 'any' 効果を収集し、guest フラグをクリア
        if (cpuDiscardedHJ.length > 0) {
          const cpuHd = pureCollectMarkedHandDiscardTriggers(mkTrigCtx(), states.guest_state ?? bs.guest_state, CPU_PLAYER_ID, bs.host_state, bs.host_id);
          entries.push(...cpuHd.entries);
          states.guest_state = cpuHd.st;
        }
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, handRevealedJustRef, handDiscardedJustRef, cpuHandDiscardedRef, cpuHandRevealedRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // 対戦相手の場のウィルス増減フラグ（opp_virus_placed_just / opp_virus_removed_just）を検出して
  // ON_OPP_VIRUS_REMOVED / ON_OPP_VIRUS_CHANGED トリガーを発火（WD19-009 / WX21-030）
  // フラグはトリガーの有無に関わらず必ずクリアする。CPU戦ではCPU側のフラグも人間クライアントが処理する
  const myVirusPlacedRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.opp_virus_placed_just : bs.guest_state?.opp_virus_placed_just)
    : undefined;
  const myVirusRemovedRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.opp_virus_removed_just : bs.guest_state?.opp_virus_removed_just)
    : undefined;
  const cpuVirusPlacedRef = isCpuBattle ? bs?.guest_state?.opp_virus_placed_just : undefined;
  const cpuVirusRemovedRef = isCpuBattle ? bs?.guest_state?.opp_virus_removed_just : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const processOwn = !!(myVirusPlacedRef || myVirusRemovedRef);
    // CPU戦ではCPU=guest固定。人間がguestになることはないが、自分側と二重処理しないようガード
    const processCpu = isCpuBattle && localIsHost && !!(cpuVirusPlacedRef || cpuVirusRemovedRef);
    if (!processOwn && !processCpu) return;
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        const handleVirusFlagsFor = (
          state: PlayerState, opState: PlayerState, stateKey: PlayerStateKey, ownerId: string,
          placed: number, removed: number,
        ) => {
          let usedIds: string[] = [];
          if (placed) {
            const rp = collectSelfEventTriggers('ON_OPP_VIRUS_PLACED', state, opState, 'ウィルス配置時', ownerId);
            entries.push(...repeatPerVirus(rp.entries, placed));
            usedIds = [...usedIds, ...rp.usedOncePerTurnIds];
          }
          if (removed) {
            const r = collectSelfEventTriggers('ON_OPP_VIRUS_REMOVED', state, opState, 'ウィルス除去時', ownerId);
            entries.push(...repeatPerVirus(r.entries, removed));
            usedIds = [...usedIds, ...r.usedOncePerTurnIds];
          }
          if (placed || removed) {
            const r2 = collectSelfEventTriggers('ON_OPP_VIRUS_CHANGED', state, opState, 'ウィルス増減時', ownerId);
            entries.push(...repeatPerVirus(r2.entries, placed + removed));
            usedIds = [...usedIds, ...r2.usedOncePerTurnIds];
          }
          states[stateKey] = {
            ...state,
            opp_virus_placed_just: null,
            opp_virus_removed_just: null,
            actions_done: usedIds.length > 0 ? [...(state.actions_done ?? []), ...usedIds] : state.actions_done,
          };
        };
        const hostS = bs.host_state;
        const guestS = bs.guest_state;
        if (processOwn) {
          handleVirusFlagsFor(
            localIsHost ? hostS : guestS, localIsHost ? guestS : hostS,
            localIsHost ? 'host_state' : 'guest_state', user.id,
            virusJustCount(myVirusPlacedRef), virusJustCount(myVirusRemovedRef),
          );
        }
        if (processCpu) {
          handleVirusFlagsFor(guestS, hostS, 'guest_state', CPU_PLAYER_ID,
            virusJustCount(cpuVirusPlacedRef), virusJustCount(cpuVirusRemovedRef));
        }
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, myVirusPlacedRef, myVirusRemovedRef, cpuVirusPlacedRef, cpuVirusRemovedRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕🔴§5.3 `O-376`（2026-09-15）＝「あなたが**対戦相手の**スペルを使用したとき」（`opp_spell_used_just`）。
  // 🔑通常のスペル使用 funnel（下の `useSpell`）は**自分の手札のスペルしか通らない**ので、
  //    持ち主が相手のスペル（`CAST_FROM_OPP_TRASH`）を使った瞬間はそこに現れない。engine が積んだ
  //    フラグをここで拾う。⚠フラグは**使用した側**の state に積まれる（`zone_moved_just` と同型）。
  // 🆕2026-12-04＝効果で**自分の**スペルを使った印（`effect_spell_used_just`）も同じ見張りで処理する（`recordEffectSpellUse`）。
  const spellUsedJustOf = (st: PlayerState | undefined) =>
    [...(st?.opp_spell_used_just ?? []), ...(st?.effect_spell_used_just ?? [])];
  const myOppSpellUsedRef = (user && bs)
    ? spellUsedJustOf(user.id === bs.host_id ? bs.host_state : bs.guest_state).join(',')
    : undefined;
  const cpuOppSpellUsedRef = isCpuBattle ? spellUsedJustOf(bs?.guest_state).join(',') : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const processOwn = !!(myOppSpellUsedRef && myOppSpellUsedRef.length > 0);
    const processCpu = isCpuBattle && localIsHost && !!(cpuOppSpellUsedRef && cpuOppSpellUsedRef.length > 0);
    if (!processOwn && !processCpu) return;
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        const usedByKey: Partial<Record<PlayerStateKey, string[]>> = {};
        const handleFor = (
          casterState: PlayerState, otherState: PlayerState, casterKey: PlayerStateKey, casterId: string,
          otherKey: PlayerStateKey, otherId: string,
        ) => {
          const used: [string, boolean][] = [
            ...(casterState.opp_spell_used_just ?? []).map(n => [n, true] as [string, boolean]),
            ...(casterState.effect_spell_used_just ?? []).map(n => [n, false] as [string, boolean]),
          ];
          for (const [spellNum, oppOwned] of used) {
            const r = pureCollectEffectSpellUseTriggers(mkTrigCtx(), spellNum, oppOwned, casterState, otherState, casterId, otherId);
            entries.push(...r.entries);
            if (r.usedIds.length) usedByKey[casterKey] = [...(usedByKey[casterKey] ?? []), ...r.usedIds];
            if (r.otherUsedIds.length) usedByKey[otherKey] = [...(usedByKey[otherKey] ?? []), ...r.otherUsedIds];
          }
        };
        const hostS = bs.host_state, guestS = bs.guest_state;
        const guestId = isCpuBattle ? CPU_PLAYER_ID : bs.guest_id;
        if (processOwn) {
          if (localIsHost) handleFor(hostS, guestS, 'host_state', bs.host_id, 'guest_state', guestId);
          else handleFor(guestS, hostS, 'guest_state', bs.guest_id, 'host_state', bs.host_id);
        }
        if (processCpu) handleFor(guestS, hostS, 'guest_state', CPU_PLAYER_ID, 'host_state', bs.host_id);
        const applyState = (key: PlayerStateKey, base: PlayerState, clearFlag: boolean) => {
          const used = usedByKey[key];
          if (!used && !clearFlag) return;
          states[key] = {
            ...(states[key] ?? base),
            ...(clearFlag ? { opp_spell_used_just: null, effect_spell_used_just: null } : {}),
            ...(used ? { actions_done: [...(base.actions_done ?? []), ...used] } : {}),
          };
        };
        applyState('host_state', hostS, !!(processOwn && localIsHost));
        applyState('guest_state', guestS, !!((processOwn && !localIsHost) || processCpu));
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        if (Object.keys(states).length > 0 || newStack !== undefined) {
          await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
        }
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, myOppSpellUsedRef, cpuOppSpellUsedRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // シグニが効果によって他のシグニゾーンに移動した直後フラグ（zone_moved_just）を検出して ON_ZONE_MOVED を発火（G073 等）。
  // フラグは移動シグニの所有者(=mover)の state に積まれる。mover のクライアントが処理し、mover 側(self/any_ally/any)と
  // 対戦相手側(any_opp/any)の両トリガーを収集する。CPU(=guest)のフラグはホスト(人間)が代行処理する。
  const myZoneMovedRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.zone_moved_just : bs.guest_state?.zone_moved_just)
    : undefined;
  const cpuZoneMovedRef = isCpuBattle ? bs?.guest_state?.zone_moved_just : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const processOwn = !!(myZoneMovedRef && myZoneMovedRef.length > 0);
    const processCpu = isCpuBattle && localIsHost && !!(cpuZoneMovedRef && cpuZoneMovedRef.length > 0);
    if (!processOwn && !processCpu) return;
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        const usedByKey: Partial<Record<PlayerStateKey, string[]>> = {};
        const handleMovedFor = (
          moverState: PlayerState, otherState: PlayerState,
          moverKey: PlayerStateKey, otherKey: PlayerStateKey, moverId: string, otherId: string,
        ) => {
          for (const movedNum of moverState.zone_moved_just ?? []) {
            const r = collectZoneMovedTriggers(movedNum, moverState, otherState, moverId, otherId);
            entries.push(...r.entries);
            if (r.moverUsedIds.length) usedByKey[moverKey] = [...(usedByKey[moverKey] ?? []), ...r.moverUsedIds];
            if (r.otherUsedIds.length) usedByKey[otherKey] = [...(usedByKey[otherKey] ?? []), ...r.otherUsedIds];
          }
        };
        const hostS = bs.host_state, guestS = bs.guest_state;
        if (processOwn) {
          if (localIsHost) handleMovedFor(hostS, guestS, 'host_state', 'guest_state', bs.host_id, bs.guest_id);
          else handleMovedFor(guestS, hostS, 'guest_state', 'host_state', bs.guest_id, bs.host_id);
        }
        if (processCpu) handleMovedFor(guestS, hostS, 'guest_state', 'host_state', CPU_PLAYER_ID, bs.host_id);
        // フラグクリア＋usageLimit永続化（mover 側のフラグのみクリア）
        const applyState = (key: PlayerStateKey, base: PlayerState, clearFlag: boolean) => {
          const used = usedByKey[key];
          if (!used && !clearFlag) return;
          states[key] = {
            ...(states[key] ?? base),
            ...(clearFlag ? { zone_moved_just: null } : {}),
            ...(used ? { actions_done: [...(base.actions_done ?? []), ...used] } : {}),
          };
        };
        applyState('host_state', hostS, !!(processOwn && localIsHost));
        applyState('guest_state', guestS, !!((processOwn && !localIsHost) || processCpu));
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        if (Object.keys(states).length > 0 || newStack !== undefined) {
          await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
        }
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, myZoneMovedRef, cpuZoneMovedRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // シグニがドライブ状態になった直後フラグ（drive_became_just）を検出して ON_SIGNI_BECOMES_DRIVE を発火（G184/G218）。
  // フラグはドライブ化したシグニの所有者(=driver)の state に積まれる。driver のクライアントが処理し、driver 側(self/any_ally/any)と
  // 対戦相手側(any_opp/any)の両トリガーを収集する。CPU(=guest)のフラグはホスト(人間)が代行処理する。zone_moved_just と同型。
  const myDriveBecameRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.drive_became_just : bs.guest_state?.drive_became_just)
    : undefined;
  const cpuDriveBecameRef = isCpuBattle ? bs?.guest_state?.drive_became_just : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const processOwn = !!(myDriveBecameRef && myDriveBecameRef.length > 0);
    const processCpu = isCpuBattle && localIsHost && !!(cpuDriveBecameRef && cpuDriveBecameRef.length > 0);
    if (!processOwn && !processCpu) return;
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        const usedByKey: Partial<Record<PlayerStateKey, string[]>> = {};
        const handleDriveFor = (
          driverState: PlayerState, otherState: PlayerState,
          driverKey: PlayerStateKey, otherKey: PlayerStateKey, driverId: string, otherId: string,
        ) => {
          for (const becameNum of driverState.drive_became_just ?? []) {
            const r = collectDriveBecameTriggers(becameNum, driverState, otherState, driverId, otherId);
            entries.push(...r.entries);
            if (r.driverUsedIds.length) usedByKey[driverKey] = [...(usedByKey[driverKey] ?? []), ...r.driverUsedIds];
            if (r.otherUsedIds.length) usedByKey[otherKey] = [...(usedByKey[otherKey] ?? []), ...r.otherUsedIds];
          }
        };
        const hostS = bs.host_state, guestS = bs.guest_state;
        if (processOwn) {
          if (localIsHost) handleDriveFor(hostS, guestS, 'host_state', 'guest_state', bs.host_id, bs.guest_id);
          else handleDriveFor(guestS, hostS, 'guest_state', 'host_state', bs.guest_id, bs.host_id);
        }
        if (processCpu) handleDriveFor(guestS, hostS, 'guest_state', 'host_state', CPU_PLAYER_ID, bs.host_id);
        // フラグクリア＋usageLimit永続化（driver 側のフラグのみクリア）
        const applyState = (key: PlayerStateKey, base: PlayerState, clearFlag: boolean) => {
          const used = usedByKey[key];
          if (!used && !clearFlag) return;
          states[key] = {
            ...(states[key] ?? base),
            ...(clearFlag ? { drive_became_just: null } : {}),
            ...(used ? { actions_done: [...(base.actions_done ?? []), ...used] } : {}),
          };
        };
        applyState('host_state', hostS, !!(processOwn && localIsHost));
        applyState('guest_state', guestS, !!((processOwn && !localIsHost) || processCpu));
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        if (Object.keys(states).length > 0 || newStack !== undefined) {
          await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
        }
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, myDriveBecameRef, cpuDriveBecameRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // カードが【ビート】になった直後フラグ（beat_became_just）を検出して ON_BECOME_BEAT を発火。
  // フラグは【ビート】になったカードの所有者の state に積まれる（drive_became_just と同型）。
  const myBeatBecameRef = (user && bs)
    ? (user.id === bs.host_id ? bs.host_state?.beat_became_just : bs.guest_state?.beat_became_just)
    : undefined;
  const cpuBeatBecameRef = isCpuBattle ? bs?.guest_state?.beat_became_just : undefined;
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (!ownCommitsArrived(bs)) return;   // 🆕2026-10-24＝自分の書き込みが手元に届くまで待つ（`loading` が下りた直後の古い盤面で二重に処理しない）
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const processOwn = !!(myBeatBecameRef && myBeatBecameRef.length > 0);
    const processCpu = isCpuBattle && localIsHost && !!(cpuBeatBecameRef && cpuBeatBecameRef.length > 0);
    if (!processOwn && !processCpu) return;
    (async () => {
      setLoading(true);
      try {
        const entries: StackEntry[] = [];
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        const usedByKey: Partial<Record<PlayerStateKey, string[]>> = {};
        const handleBeatFor = (ownerState: PlayerState, ownerKey: PlayerStateKey, ownerId: string) => {
          for (const becameNum of ownerState.beat_became_just ?? []) {
            const r = collectBeatBecameTriggers(becameNum, ownerState, ownerId);
            entries.push(...r.entries);
            if (r.usedIds.length) usedByKey[ownerKey] = [...(usedByKey[ownerKey] ?? []), ...r.usedIds];
          }
        };
        const hostS = bs.host_state, guestS = bs.guest_state;
        if (processOwn) {
          if (localIsHost) handleBeatFor(hostS, 'host_state', bs.host_id);
          else handleBeatFor(guestS, 'guest_state', bs.guest_id);
        }
        if (processCpu) handleBeatFor(guestS, 'guest_state', CPU_PLAYER_ID);
        const applyState = (key: PlayerStateKey, base: PlayerState, clearFlag: boolean) => {
          const used = usedByKey[key];
          if (!used && !clearFlag) return;
          states[key] = {
            ...(states[key] ?? base),
            ...(clearFlag ? { beat_became_just: null } : {}),
            ...(used ? { actions_done: [...(base.actions_done ?? []), ...used] } : {}),
          };
        };
        applyState('host_state', hostS, !!(processOwn && localIsHost));
        applyState('guest_state', guestS, !!((processOwn && !localIsHost) || processCpu));
        let newStack: EffectStack | undefined;
        if (entries.length > 0) {
          const existingStack = bs.effect_stack ?? null;
          newStack = existingStack
            ? pushToStack(existingStack, entries)
            : initStack(bs.active_user_id ?? user.id, entries);
        }
        if (Object.keys(states).length > 0 || newStack !== undefined) {
          await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
        }
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, myBeatBecameRef, cpuBeatBecameRef, bs?.effect_stack, bs?.pending_effect]); // eslint-disable-line react-hooks/exhaustive-deps

  // ON_ENERGY_CHARGE / ON_POWER_THRESHOLD の検知ウォッチャー（WX03-032）。
  // 状態変化のたびに、前回スナップショット（prevEnergyRef/prevPowersRef）と比較して
  //  - エナゾーンにカードがちょうど1枚増えた → ON_ENERGY_CHARGE（2枚同時=エナチャージ2等は不発）
  //  - シグニのパワーが閾値（SELF_POWER_GTE.value）を下から跨いで到達 → ON_POWER_THRESHOLD
  // を検知してスタックに積む。二重pushを避けるため push はホスト側クライアントのみ行う。
  useEffect(() => {
    if (!bs || !user || loading) return;
    if (bs.effect_stack || bs.pending_effect) return;
    if (bs.global_phase !== 'PLAYING') return;
    const hostState = bs.host_state, guestState = bs.guest_state;
    // 🆕2026-10-21＝判定はヘッドレスと同じ1本（`controller/energyPowerWatch.ts`）。ここは前回の盤面の記録と書き込みだけ。
    const prevSnap = prevEnergyRef.current && prevPowersRef.current
      ? { energy: prevEnergyRef.current, powers: prevPowersRef.current, enaCharges: prevEnaChargesRef.current } : null;
    // 初回観測 or push権を持たない（非ホスト）クライアントはスナップショット更新のみ
    const pushable = !!prevSnap && user.id === bs.host_id;
    const { entries, autoUsedByKey, current } = collectEnergyPowerTriggers({ bs, prev: pushable ? prevSnap : null, effectsMap, cardMap: battleCardMap });
    const snapshot = () => {
      prevEnergyRef.current = current.energy;
      prevPowersRef.current = current.powers;
      prevEnaChargesRef.current = current.enaCharges;
    };
    if (!pushable) { snapshot(); return; }
    if (entries.length === 0) { snapshot(); return; }
    (async () => {
      setLoading(true);
      try {
        const existingStack = bs.effect_stack ?? null;
        const newStack = existingStack ? pushToStack(existingStack, entries) : initStack(bs.active_user_id ?? user.id, entries);
        const states: Partial<Record<PlayerStateKey, PlayerState>> = {};
        if (autoUsedByKey.host.length > 0) {
          states.host_state = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...autoUsedByKey.host] };
        }
        if (autoUsedByKey.guest.length > 0) {
          states.guest_state = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...autoUsedByKey.guest] };
        }
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states, effectStack: newStack }));
        snapshot();
      } finally {
        setLoading(false);
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // ON_TURN_END 解決後の自動フェーズ進行
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.global_phase !== 'PLAYING') return;
    if (bs.turn_phase !== 'END') return;
    const localIsMyTurn = bs.active_user_id === user.id;
    if (!localIsMyTurn || loading) return;
    if (bs.effect_stack || bs.pending_effect) return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    // 解決しきっていないもの（バースト・パワー0以下のバニッシュ）があるうちは進めない＝盤面が変わればこの処理がもう一度走る。
    if (bs.host_state.field.check || bs.guest_state.field.check || localMy.pending_signi_battle) return;
    if (powerZeroBanishCandidates(bs, bs.host_state, bs.guest_state, effectsMap, battleCardMap).length > 0) return;
    // エンドフェイズ開始時に収集した回（phaseAdvance.ts の →END 収集）＝【自】の解決後に1回だけ進めて
    // 予約型の「ターン終了時」（①の残り）を解決し、あとは「ターン終了」ボタンを待つ。
    // 🆕2026-12-30＝処理するものが何も無ければ、ここからそのままターンを終える（`endPhaseAuto.ts`）。
    if (!endPhaseAutoAdvances(localMy)) return;
    const autoKey = `${bs.room_id}:${bs.turn_count}:${bs.active_user_id}:${localMy.actions_done?.includes('__TURN_END_ON_ENTRY__') ? 'entry' : localMy.actions_done?.includes('__TURN_END__') ? 'end' : 'none'}`;
    if (turnEndAutoKeyRef.current === autoKey) return;
    turnEndAutoKeyRef.current = autoKey;
    doPhaseAdvanceRef.current?.();
  // 🔴2026-10-21＝**`loading` も見る**（実機の通し対戦で手詰まり）＝操作中に盤面が届くと上の `loading` で抜け、
  //   `loading` が解けても動き直さなかった＝「①を解決済み」の印が立たず、`handlePhaseAdvance` も
  //   「自動解決が届くまで受け付けない」で止まる＝**エンドフェイズから永久に進めない**。⚠二重には動かない（`autoKey`）。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.turn_phase, bs?.effect_stack, bs?.pending_effect, bs?.global_phase, bs?.active_user_id, bs?.host_state, bs?.guest_state, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // 🆕2026-12-30（ユーザー要望）＝アップ・ドローフェイズに処理するものが無ければ自動で次へ進む（判定は `startPhaseAuto.ts`）。
  useEffect(() => {
    if (!bs || !user) return;
    if (bs.turn_phase !== 'UP' && bs.turn_phase !== 'DRAW') { startPhaseAutoRef.current = { key: null, handled: null }; return; }
    const memo = startPhaseAutoRef.current;
    const phaseKey = `${bs.room_id}:${bs.turn_count}:${bs.active_user_id}:${bs.turn_phase}`;
    if (bs.effect_stack || bs.pending_effect) { memo.handled = phaseKey; return; }
    if (bs.active_user_id !== user.id || loading) return;
    if (!ownCommitsArrived(bs)) return;
    if (!startPhaseAutoAdvances(bs, memo.handled === phaseKey)) return;
    // パワー0以下のバニッシュは先に片付ける（盤面が変わればもう一度ここへ来る）。
    if (bs.turn_phase === 'DRAW' && powerZeroBanishCandidates(bs, bs.host_state, bs.guest_state, effectsMap, battleCardMap).length > 0) return;
    if (memo.key === phaseKey) return;
    memo.key = phaseKey;
    doPhaseAdvanceRef.current?.();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs, loading]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * §6.4 O-10（続き515）＝`CHECK_ZONE_FLIP_FREE_GROW` の予約（`pending_flip_grow_card`）を消費して
   * **正規のグロウ経路**（`executeGrow`）でグロウする。
   *
   * 🔑engine 側で `field.lrig` へ直接 push すると、グロウ時トリガー（【出】）・リミット再計算・
   * コイン獲得が**丸ごと落ちる**（`GROW_FREE` が「BattleScreen 処理」なのと同じ理由）。
   * ⚠**多重発火ガード**＝予約は commit が返るまで state に残るので、同じ対象で2回走らないよう ref で締める。
   * ⚠`freeCost:true`／`consumeGrowAction:false`＝「グロウコストを支払わずに」かつ通常グロウ枠を消費しない。
   *
   * ⚠🔴**この2つの hook は必ず `if (!bs) return` より前に置くこと**（2026-08-18 続き554・実機で発見）＝
   *   後ろに置くと **bs 到着後の再レンダーで hook 数が増え**、React #310
   *   "Rendered more hooks than during the previous render." で **BattleScreen が丸ごと落ちて画面が真っ黒**になる。
   *   ⚠**typecheck も lint も golden も踏めない層**（`react-hooks/rules-of-hooks` は「早期 return の後ろの hook」を
   *   検出しない）＝**実機で初めて出る**。この節の他の hook と同じく、必要な値は `bs` から**その場で導出**する
   *   （`my`／`isMyTurn` は下の PLAYING セクションで定義されるので、**依存配列からは参照できない**）。
   * ⚠effect の**本体**は render 後に走るので、後方で定義される `executeGrow` を参照してよい（TDZ に掛からない）。
   *   掛かるのは**依存配列**（hook 呼び出し時に評価される）だけ。
   */
  const flipGrowRef = useRef<string | null>(null);
  useEffect(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    const target = localMy?.pending_flip_grow_card;
    if (!target) { flipGrowRef.current = null; return; }
    if (bs.active_user_id !== user.id || loading) return;
    if (flipGrowRef.current === target) return;
    const card = battleCardMap.get(target);
    if (!card) return;                 // カードデータが無ければ何もしない（壊れたルリグを作らない）
    flipGrowRef.current = target;
    void executeGrow(card, new Set(), {
      baseState: { ...localMy, pending_flip_grow_card: undefined },
      freeCost: true,
      consumeGrowAction: false,
      instanceId: target,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.host_state?.pending_flip_grow_card, bs?.guest_state?.pending_flip_grow_card,
      bs?.active_user_id, loading, bs?.global_phase]);

  /**
   * 🆕§5.3 `O-543`（`WX26-P1-049`）＝効果によるアシストルリグのグロウの予約（`pending_effect_assist_grow`）を消費して
   * **正規のアシストグロウ経路**（`performAssistGrow`＝【出】・コイン獲得）で配置する。
   * ⚠グロウコストは engine が払い終えている＝ここは `costIndices` 空（支払いなし）。
   * ⚠🔴この hook も `if (!bs) return` より前（上の `flipGrowRef` と同じ理由＝React #310）。
   */
  const effectAssistGrowRef = useRef<string | null>(null);
  useEffect(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    const localOp = localIsHost ? bs.guest_state : bs.host_state;
    const req = localMy?.pending_effect_assist_grow;
    if (!req) { effectAssistGrowRef.current = null; return; }
    if (bs.active_user_id !== user.id || loading || !localOp) return;
    if (effectAssistGrowRef.current === req.instanceId) return;
    const card = battleCardMap.get(getCardNum(req.instanceId));
    if (!card) return;
    effectAssistGrowRef.current = req.instanceId;
    void performAssistGrow(card, req.side, new Set(), {
      owner: { ...localMy, pending_effect_assist_grow: undefined }, other: localOp,
      ownerId: user.id, ownerKey: localIsHost ? 'host_state' : 'guest_state', energyPayPool: [],
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.host_state?.pending_effect_assist_grow, bs?.guest_state?.pending_effect_assist_grow,
      bs?.active_user_id, loading, bs?.global_phase]);

  /**
   * §5.3 `O-83`（`SP38-001-E1`）＝`STUB{GROW_BY_EFFECT}` の予約（`pending_effect_grow`）を消費して
   * **グロウ先選択モーダル**を開く。実際のグロウは `executeGrow`（正規経路）が行う。
   *
   * 🔴**`GROW_FREE` と違い `freeCost` は false**＝原文が「コストを支払わずに」と書いていないので
   *   通常のグロウコストを払う（`freeGrowFilter:'plus1_paid'`）。ここを `'plus1'` にするとコスト踏み倒し。
   * ⚠原文は「グロウしても**よい**」＝任意なので、モーダルを閉じれば何も起きない（予約はここで消す）。
   * ⚠`suppressOnPlay`＝「この方法でグロウしたルリグの【出】能力は発動しない」を**そのグロウ1回だけ**へ効かせる。
   * ⚠🔴**この hook も `if (!bs) return` より前**（上の `flipGrowRef` と同じ理由＝後ろに置くと React #310）。
   */
  const effectGrowRef = useRef(false);
  /** 直後の1回のグロウだけ【出】を抑制するか（`pending_effect_grow.suppressOnPlay` の持ち越し）。 */
  const effectGrowSuppressRef = useRef(false);
  useEffect(() => {
    if (!bs || bs.global_phase !== 'PLAYING') return;
    const localIsHost = user.id === bs.host_id;
    const localMy = localIsHost ? bs.host_state : bs.guest_state;
    const req = localMy?.pending_effect_grow;
    if (!req) { effectGrowRef.current = false; return; }
    // 予約を積んだ効果に続くトリガーや対話が残っている間は待つ（CPU の消費と同じ）。
    if (bs.active_user_id !== user.id || loading || bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    if (effectGrowRef.current) return;
    effectGrowRef.current = true;
    // 予約は「開いた時点で」消す＝モーダルを閉じた（＝グロウしない）場合に再度開き直さないため。
    // ⚠【出】抑制は state ではなく ref で1回だけ持ち越す（`executeGrow` の `suppressOnPlayOnce`）。
    const cleared: PlayerState = { ...localMy, pending_effect_grow: undefined };
    void persist.commit(reduceBattle(bs, {
      type: 'WRITE_STATE', myKey: localIsHost ? 'host_state' : 'guest_state', myState: cleared,
    }));
    effectGrowSuppressRef.current = req.suppressOnPlay === true;
    // 🆕§5.3 `O-345`＝原文に「グロウコストを支払わずに」がある形だけ `'plus1'`（無償）。
    //   🔴既定は `'plus1_paid'` のまま＝ここを取り違えるとコスト踏み倒しになる（`O-83` の注意書き）。
    //   `cardNames` はグロウ先の名前限定（`WX19-007-E2`）。
    openFreeGrow(req.sameLevel ? 'same' : req.free ? 'plus1' : 'plus1_paid', req.cardNames?.length ? req.cardNames : null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bs?.host_state?.pending_effect_grow, bs?.guest_state?.pending_effect_grow,
      bs?.active_user_id, loading, bs?.global_phase, bs?.effect_stack, bs?.pending_effect, bs?.pending_spell]);

  /**
   * ⚠🔴**このブロックも `if (!bs) return` より前**（上の2つの hook と同じ理由＝後ろに置くと React #310）。
   *   `useState` と `useEffect` を含むので、`bs` 到着後の再レンダーで hook 数が増えると画面が丸ごと落ちる。
   */
  // ══════════ 「手を戻す」（2026-09-23 ユーザー要望・判定は `battle/rewind.ts`・SQL は `docs/sql/SQL_REWIND.md`） ══════════
  // 🔑**盤面の履歴は DB（`battle_snapshots`）が持つ**＝ここは「どの番号へ戻すか」を決めて RPC を呼ぶだけ。
  // ⚠**SQL 未適用の環境では `move_no` が来ない**＝入口ごと出さない（押せるのに必ず失敗するボタンを作らない）。
  const rewindAvailable = typeof bs?.move_no === 'number';
  const rewindReq = bs?.rewind_request ?? null;
  const [rewindBusy, setRewindBusy] = useState(false);
  /** 申請を書く／取り下げる（盤面の列は触らないので `move_no` は進まない）。 */
  const writeRewindRequest = async (request: BattleStateRow['rewind_request']) => {
    if (!bs) return 'まだ対戦が読み込まれていません';
    const { error } = await persist.commit(reduceBattle(bs, { type: 'SET_REWIND_REQUEST', request }));
    return error ? error.message : null;
  };
  /** スナップショットを現在の行へ書き戻す（同意が済んでから呼ぶ）。 */
  const applyRewind = async (logNo: number, stateNo: number) => {
    const { error } = await supabase.rpc('rewind_battle', {
      p_room_id: roomId, p_state_no: stateNo, p_log_no: logNo,
    });
    return error ? error.message : null;
  };
  const requestRewind = async (t: { logNo: number; stateNo: number; text: string }) => {
    // 🔑**CPU 対戦は同意を取る相手が居ない**＝その場で戻す。
    if (isCpuBattle) return applyRewind(t.logNo, t.stateNo);
    return writeRewindRequest({ by: user.id, logNo: t.logNo, stateNo: t.stateNo, text: t.text, status: 'PENDING', at: new Date().toISOString() });
  };
  const acceptRewind = async () => {
    if (!rewindReq || rewindBusy) return;
    setRewindBusy(true);
    // 🔴**RPC が申請を `DONE` にする**＝ここで先に消すと、相手の画面に「戻った」が伝わらない。
    const err = await applyRewind(rewindReq.logNo, rewindReq.stateNo);
    if (err) { await writeRewindRequest(null); console.error('[rewind]', err); }
    setRewindBusy(false);
  };
  const declineRewind = async () => {
    if (!rewindReq || rewindBusy) return;
    setRewindBusy(true);
    await writeRewindRequest({ ...rewindReq, status: 'DECLINED', at: new Date().toISOString() });
    setRewindBusy(false);
  };
  useEffect(() => {
    if (!bs || !rewindReq || rewindReq.status !== 'DONE') return;
    // 🔴**戻した直後はローカルの「同じ処理を2度書かない」指紋が全部古い**＝両者とも捨てる。
    //   残すと、戻した先で本来もう一度起きるべきルール処理が「済み」と見なされて盤面が進まなくなる。
    ruleMemoRef.current = createRuleCheckMemo();
    lastResolvedEntryIdRef.current = null;
    prevPhaseRef.current = null; prevTurnRef.current = null;
    prevEnergyRef.current = null; prevPowersRef.current = null; prevEnaChargesRef.current = undefined;
    prevHandCountRef.current = null;
    prevLifeCountRef.current = null;
    prevCoinCountRef.current = null;
    // ⚠**申請の後片付けは `by` に書かれた側だけ**（両者が消すと同じ書き込みが二重に飛ぶ）。
    if (rewindReq.by === user.id) void writeRewindRequest(null);
  }, [rewindReq?.status, rewindReq?.by, rewindReq?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // ══════════ 「救済操作」（2026-12-30 ユーザー要望・中身は `battle/ui/rescueActions.ts`） ══════════
  // 🔑**相手の同意が要る**（ユーザー決定）＝申請は「手を戻す」と同じ共有スロット（`rewind_request`）に載せる＝同時に2つ走らない。
  //   申請（PENDING）→ 相手が同意（ACCEPTED）→ **申請した本人の画面が**実行して申請を消す（ログの視点が申請者のまま書ける）。CPU 対戦は同意なし。
  //   🔑**上から順番に1件ずつ書き込む**（ユーザー決定）＝残りは申請の `rescue` に持つ＝読み込み直しても続きから進む。
  /** 救済操作の窓に入れておく予約。`n` を進めると窓を作り直す（済んだら空・途中で止まったら残り）。 */
  const [rescueSeed, setRescueSeed] = useState<{ n: number; ops: RescueOp[] }>({ n: 0, ops: [] });
  const seedRescue = (ops: RescueOp[]) => setRescueSeed(s => ({ n: s.n + 1, ops }));
  const [rescueTick, setRescueTick] = useState(0);
  const rescueRunRef = useRef<string | null>(null);
  const rescueCancelledRef = useRef<string | null>(null);
  const rescueStepKey = (r: NonNullable<BattleStateRow['rewind_request']>) => `${r.at}:${r.rescue?.length ?? 0}`;
  /** 先頭の1件を**直前に読み直した盤面**へ当て、変えた側と残りの予約を同じ書き込みで書く。 */
  const runRescueStep = async (key: string) => {
    setLoading(true);
    try {
      const { data, error } = await persist.fetchState();
      if (error || !data) { rescueRunRef.current = null; setTimeout(() => setRescueTick(t => t + 1), 1000); return; }
      const row = normalizeBattleRow(data), req = row.rewind_request;
      // 中止された・もう進んでいる／読み直したら効果の解決が始まっていた＝その盤面を反映して待つ。
      if (!req?.rescue?.length || !shouldRunRescue(req, user.id) || rescueStepKey(req) !== key || rescueMustWait(req, row)) { rescueRunRef.current = null; setBs(row); return; }
      const [op, ...rest] = req.rescue;
      const [myKey, opKey] = user.id === row.host_id ? ['host_state', 'guest_state'] as const : ['guest_state', 'host_state'] as const;
      const r = applyRescuePlan({ my: row[myKey], op: row[opKey] }, [op], battleCardMap);
      const res = r.ok ? await persist.commit({
        ...reduceBattle(row, { type: 'WRITE_STATES', states: {
          ...(r.board.my !== row[myKey] ? { [myKey]: r.board.my } : {}), ...(r.board.op !== row[opKey] ? { [opKey]: r.board.op } : {}),
        } }),
        rewind_request: rest.length > 0 ? { ...req, rescue: rest, started: true, noWait: req.started ? req.noWait : rescueBoardBusy(row) } : null,
      }) : null;
      if (r.ok && !res?.error) {
        appendBattleLogs(r.logs.map(l => `[救済操作] ${l}`));
        if (rest.length === 0) seedRescue([]);
        return;
      }
      seedRescue(req.rescue);
      await writeRewindRequest({ ...req, status: 'DECLINED',
        reason: `${res?.error ? `書き込みに失敗しました（${res.error.message}）` : '今の盤面では次の操作を実行できません'}。${req.started ? 'ここで止めました。残りの操作：' : 'まだ何も変えていません。'}` });
    } finally {
      setLoading(false);
    }
  };
  const requestRescue = async (ops: RescueOp[]): Promise<string | null> => {
    if (loading) return '処理中です。少し待ってからもう一度押してください';
    if (cpuRunningRef.current) return 'CPUが操作しています。少し待ってからもう一度押してください';
    const { data } = await persist.fetchState();
    const cur = data?.rewind_request;
    if (cur && (cur.status === 'PENDING' || cur.status === 'ACCEPTED')) return 'ほかの申請の返事を待っています。それが済んでから送ってください';
    return writeRewindRequest({ by: user.id, logNo: 0, stateNo: 0, text: '救済操作', status: isCpuBattle ? 'ACCEPTED' : 'PENDING', at: new Date().toISOString(), rescue: ops });
  };
  /** 相手の救済操作に同意する（取り消された申請には同意しない）。 */
  const acceptRescue = async () => {
    if (!rewindReq?.rescue || rewindBusy) return;
    setRewindBusy(true);
    const { data } = await persist.fetchState();
    if (data?.rewind_request?.at === rewindReq.at && data.rewind_request.status === 'PENDING') await writeRewindRequest({ ...rewindReq, status: 'ACCEPTED' });
    else if (data) setBs(data);
    setRewindBusy(false);
  };
  /** 救済操作の申請を取り消す・途中で中止する（残りの予約は窓に戻す）。 */
  const cancelRescue = () => {
    if (!rewindReq) return;
    rescueCancelledRef.current = rewindReq.at;
    if (rewindReq.started && rewindReq.rescue) seedRescue(rewindReq.rescue);
    void writeRewindRequest(null);
  };
  useEffect(() => {
    if (!bs || loading || !rewindReq?.rescue || !shouldRunRescue(rewindReq, user.id)) return;
    if (!ownCommitsArrived(bs)) return;   // 自分の書き込みが手元に届くまで待つ
    const key = rescueStepKey(rewindReq);
    if (rescueRunRef.current === key) return;
    // 取り消しと同意がすれ違った＝実行せずに片付ける。
    if (rescueCancelledRef.current === rewindReq.at) { rescueRunRef.current = key; void writeRewindRequest(null); return; }
    if (rescueMustWait(rewindReq, bs)) return;   // 解決が終われば盤面が変わってまた来る
    // 🔑盤面が変わるたびに数え直す＝前の操作によるルール処理（パワー0・リフレッシュなど）が落ち着いてから次へ進む。
    const id = setTimeout(() => {
      if (cpuRunningRef.current) { setRescueTick(t => t + 1); return; }
      rescueRunRef.current = key;
      void runRescueStep(key);
    }, rewindReq.started ? 900 : 100);
    return () => clearTimeout(id);
  }, [bs, rewindReq, loading, rescueTick]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!bs) return (
    <div style={{ height: '100vh', display: 'flex', justifyContent: 'center', alignItems: 'center', backgroundColor: C.bgSetup, color: C.text }}>
      読み込み中...
    </div>
  );

  const isHost = user.id === bs.host_id;

  // CPU セットアップ自動行動（SETUPブロックより前に定義・代入が必要）
  const cpuSetupAction = async () => {
    if (!bs) return;
    const phase = bs.setup_phase;

    if (phase === 'JAN_KEN') {
      // 🆕2026-10-23＝**DB に CPU の手が既にあれば出し直さない**（通知を取りこぼしただけ＝盤面を読み直して画面を進める）。
      //   出し直すと手が変わり、人間側で計算済みの勝敗と食い違う。
      const { data: latest } = await persist.fetchState();
      if (latest?.setup_phase === 'JAN_KEN' && latest.guest_janken) { setBs(latest); return; }
      if (latest && latest.setup_phase !== 'JAN_KEN') { setBs(latest); return; }
      const human = latest?.host_janken ?? bs.host_janken;
      if (!human) return;
      // やり直しで手が変わらないように、一度決めた手を使い回す（同じ人間の手に対して）。
      if (cpuJankenRef.current?.human !== human) cpuJankenRef.current = { human, pick: cpuJankenPick(human) };
      const { pick } = cpuJankenRef.current;
      await persist.commit(reduceBattle(bs, { type: 'SUBMIT_JANKEN', isHost: false, pick }));
      return;
    }

    if (phase === 'LRIG_SELECT' && cpuDeckData) {
      const lrigWithIds = assignGuestInstanceIds(cpuDeckData.lrig_deck);
      const mainWithIds = assignGuestInstanceIds(shuffle(cpuDeckData.main_deck));
      // 🆕2026-09-17＝**どれを置くかはデッキ編成の指定**（人間と同じ `resolveDeckLrigSetup`）。
      //   盤面の組み立ても人間と同じ `buildLrigSetupState`（§5.6 `C-5` 追補＝旧実装はセンターしか置かなかった）。
      const cpuSetupPick = resolveDeckLrigSetup(cpuDeckData.lrig_deck, lrigRolesOfRow(cpuDeckData), battleCardMap);
      if (!cpuSetupPick) return;
      const lv0Idx = cpuSetupPick.centerIdx;
      const cpuState: PlayerState = buildLrigSetupState({
        lrigWithIds, mainWithIds, centerId: lrigWithIds[lv0Idx],
        assistLId: cpuSetupPick.assistIdx ? lrigWithIds[cpuSetupPick.assistIdx[0]] : null,
        assistRId: cpuSetupPick.assistIdx ? lrigWithIds[cpuSetupPick.assistIdx[1]] : null,
        cardMap: battleCardMap,
      });
      if (cpuSetupPick.assistIdx) {
        appendBattleLogs([`[CPU] アシストルリグを配置: ${cpuSetupPick.assistIdx.map(i => battleCardMap.get(cpuDeckData.lrig_deck[i])?.CardName ?? cpuDeckData.lrig_deck[i]).join('・')}`]);
      }
      await persist.commit(reduceBattle(bs, {
        type: 'SELECT_LRIG', isHost: false,
        selectedCardNum: cpuDeckData.lrig_deck[lv0Idx], state: cpuState,
      }));
      return;
    }

    if (phase === 'MULLIGAN' && bs.guest_mulligan_done) {
      // 見張りからだけ来る＝両者とも済んでいるのに、開始の書き込みが失われた。
      if (bs.host_mulligan_done && bs.first_player_id) await persist.commit(reduceBattle(bs, { type: 'START_PLAYING', activeUserId: bs.first_player_id }));
      return;
    }

    if (phase === 'MULLIGAN') {
      const cpuSt = bs.guest_state;
      // 🆕§5.6 `C-4`＝**CPU も引き直す**。戻す札は `pickCpuMulliganIndices`、処理は人間と同じ `applyMulligan`
      //   （旧実装は引き直さずライフを置くだけの別実装だった）。
      // 🆕§5.7 `S-24`（2026-09-21）＝**判断と実行を繋ぐ段も `controller/performMulligan.ts` の1本**にした
      //   ＝自己対戦（`headlessSelfPlay.ts`）が同じ関数を通る（旧＝ここにしか無く、ハーネスはマリガンを踏めなかった）。
      const cpuMull = performCpuMulligan({ state: cpuSt, cardMap: battleCardMap });
      appendBattleLogs(cpuMull.logs);
      const newCpuSt: PlayerState = cpuMull.state;
      await persist.commit(reduceBattle(bs, { type: 'COMPLETE_MULLIGAN', isHost: false, state: newCpuSt }));
      const { data: fresh } = await supabase
        .from('battle_states').select('host_mulligan_done, guest_mulligan_done, first_player_id')
        .eq('room_id', roomId).single();
      if (fresh?.host_mulligan_done && fresh?.guest_mulligan_done) {
        await persist.commit(reduceBattle(bs, { type: 'START_PLAYING', activeUserId: fresh.first_player_id as string }));
      }
    }
  };
  cpuSetupRef.current = cpuSetupAction;

  // ══════════════════════════════════════════
  // SETUP フェイズ
  // ══════════════════════════════════════════

  const handleSetupLeave = async () => {
    setShowSetupLeaveConfirm(false);
    leavingRef.current = true;
    await persist.remove();
    await supabase.from('rooms').delete().eq('id', roomId);
    onBack();
  };

  // セットアップ画面（じゃんけん・ルリグ配置・マリガン）＝`battle/SetupPhaseView.tsx`。
  //   ⚠3つの段階のどれでもなければ従来どおり下の対戦画面へ進む（旧実装の if の外へ落ちる形を保つ）。
  if (bs.global_phase === 'SETUP' && (bs.setup_phase === 'JAN_KEN' || bs.setup_phase === 'LRIG_SELECT' || bs.setup_phase === 'MULLIGAN')) {
    return <SetupPhaseView bs={bs} bsRef={bsRef} isHost={isHost} user={user} loading={loading} setLoading={setLoading} persist={persist} roomId={roomId} transitioningRef={transitioningRef} jankenResolveRef={jankenResolveRef} myDeckData={myDeckData} battleCardMap={battleCardMap} battleCards={battleCards} mulliganSelected={mulliganSelected} setMulliganSelected={setMulliganSelected} showSetupLeaveConfirm={showSetupLeaveConfirm} setShowSetupLeaveConfirm={setShowSetupLeaveConfirm} handleSetupLeave={handleSetupLeave}
      layoutToggle={debugMode ? debugLayoutToggle : undefined} />;
  }

  // ══════════════════════════════════════════
  // PLAYING フェイズ
  // ══════════════════════════════════════════
  const my = isHost ? bs.host_state : bs.guest_state;
  const glowValue = glow ? { id: glow.id, isMe: glow.onHost === isHost, spot: glow.spot } : null;
  const op = isHost ? bs.guest_state : bs.host_state;
  const isMyTurn = bs.active_user_id === user.id;
  // LIMIT_ALL_FIELD_N: すべてのプレイヤーのシグニ場出し数の上限（WX04-005-E3）。無ければ3。
  const fieldSigniCountLimit: number = computeFieldSigniLimit(my, op, effectsMap, getCardNum);
  // このフェイズの進行ボタンを自分が持つか
  const iControlThisPhase = NON_TURN_PLAYER_PHASES.includes(bs.turn_phase) ? !isMyTurn : isMyTurn;

  // blocked_actions（一時的封じ）＋ CONTINUOUS 効果の両方を考慮した禁止チェック
  const isActionBlocked = (actionId: string) =>
    (my.blocked_actions?.some(a => a === actionId) ?? false) || contBlocked.forSelf.has(actionId);

  // 「対戦相手はルリグの【起】能力を使用できない」（`USE_LRIG_ACT`・§6.4 O-3 続き487）＝**ルリグ／アシストルリグ
  // の【起】だけ**を封じる。⚠既存の `USE_ACT` はシグニ・キー・付与も含む全【起】を止めるので流用できない。
  /**
   * アーツを使用できないか（§6.4 O-10・続き512）。
   *
   * 🔴`ARTS_LIMIT_1`（「対戦相手は各ターンに一度しかアーツを使用できない」＝`WX13-007-E1`）は
   * **parser が生成するのに engine/UI の誰も読んでいなかった**＝恒久 no-op だった
   * （memory「未消費の `BLOCK_ACTION` id」クラス）。
   * ⚠**回数は `actions_done` の 'USE_ARTS' で数える**＝このターンぶんだけ（自分のターン開始と自分のターン終了で
   *   クリアされるので、相手ターン中に使った分もその1ターン内で正しく数えられる）。
   * ⚠**表示ゲートと実行ゲートの両方で呼ぶ**（片方だけだと「押せるのに無反応」か「UI を迂回して使える」になる）。
   */


  // ─── バニッシュ・ターントリガー ヘルパー ─────────────────────────────
  // detect*/count*（盤面差分の検出/計数）は Stage2 で pure 化＝src/engine/boardDiff.ts に集約（上部 import）。



  // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝ON_BANISH／ON_SIGNI_POWER_ZERO_OR_LESS の薄いラッパも `controller/ruleChecks.ts` へ（同上）。
  /**
   * ON_TARGETED（「このシグニが対戦相手の能力か効果の対象になったとき」）のトリガーを収集する（C1 配線）。
   * targetedNums=対象に取られたシグニのカード番号群／targetedOwnerId=その所有者（＝効果発生源の対戦相手）。
   * 両プレイヤーの場シグニから ON_TARGETED AUTO を triggerScope で絞って収集する。
   *   self（既定）: 対象に取られたシグニ自身が ON_TARGETED を持つ場合（WXDi-P11-040/WX25-P2-055 等）
   *   any_ally: watcher 自分側のシグニが対象に取られ triggerFilter（色等）に一致する場合（発火元は能力保持シグニ・WXDi-D09-H14 等）
   *   any_opp/any: 対戦相手側 / いずれか
   * triggerCondition.turnOwner（「対戦相手のターンの間」WXDi-P11-040 等）・condition（WX25-CP1-060）・usageLimit（《ターン1回》）も評価。
   */
  // C1 トリガー収集の依存 ctx（pure 関数 triggerCollect.ts へ注入）。ロジックは同モジュールに集約し、
  // ここは bs/effectsMap/battleCardMap 等を束ねて渡すだけ（golden/fuzz から pure 関数を直接検証可能にするため）。
  const mkTrigCtx = (): TrigCtx =>
    makeTrigCtx({ bs, effectsMap, cardMap: battleCardMap, effectivePowers, userId: user.id });

  /**
   * 🆕§5.7 `S-5c` 第2段（2026-09-18）＝**実行関数の I/O 口**（`controller/battleIo.ts`）。
   * ⚠画面側はこの3つだけを渡す＝ヘッドレスは `createHeadlessIo(memoryPersist)` を渡して**同じ実行関数**を回す。
   */
  const screenIo: BattleIo = {
    commit: persist.commit,
    appendLogs: (lines, opts) => appendBattleLogs(lines, opts),
    flushLogs: flushBattleLogs,
    setLoading,
  };

  /** 🆕§5.7 `S-5c` 第2段＝`perform*` へ渡す共通の材料（`controller/performCtx.ts`）。 */
  const performCtx = (): PerformCtx => ({
    bs, cardMap: battleCardMap, effectsMap, baseEffectsMap, cards: battleCards, userId: user.id, isHost, effectivePowers,
    trigCtx: mkTrigCtx, collectBoardDiff: collectBoardDiffTriggers, io: screenIo,
  });
  /** 🆕2026-12-20＝**自分が始める行動**（召喚・アーツ・スペル・【起】…）用＝書く盤面に「メインフェイズに行動した」印を付ける（`battle/phase/mainPhaseAct.ts`）。 */
  const actIo: BattleIo = { ...screenIo, commit: patch => persist.commit(markMainPhaseAct(patch, bs, user.id)) };
  const actCtx = (): PerformCtx => ({ ...performCtx(), io: actIo });

  /**
   * 🆕**フェイズ遷移先を基準にした `TrigCtx`**（2026-09-02・§5.3 `O-72`）。
   *
   * 🔴**症状**＝`WXK08-048-E1`「【常】：**あなたのアタックフェイズの間**、このシグニはこのカードの下にある
   *   …シグニの**【自】能力**を得る」で得た `ON_ATTACK_PHASE_START` の【自】が**永久に発火しない**。
   * 🔑**真因**＝`effectsMap`（memo）は **`bs.turn_phase`＝遷移「前」**（MAIN）で組まれるので、
   *   `collectGrantedFromUnderSigni` の `activeCondition:{DURING_ATTACK_PHASE}` がまだ false ＝
   *   **付与された【自】が augmented map に載る前に `ON_ATTACK_PHASE_START` を収集していた**。
   *   `checkActiveCondition` の評価タイミングと収集タイミングのズレ（登録票の「当て」どおり）。
   * ⚠**遷移先フェイズで組み直すのは下カード付与だけ**＝ここは `DURING_*` 限定の付与が実在する唯一の経路。
   *   全部を組み直すと memo を捨てることになるうえ、**フェイズ以外の条件は遷移で変わらない**。
   * ⚠**effectId で重複を弾く**（遷移前から載っていた分を二度足さない＝同じ【自】が2回発火する）。
   */
  const collectCoinPaidTriggers = (payerId: string, afterPayerState: PlayerState, afterOpState: PlayerState): { entries: StackEntry[]; usedIds: string[] } =>
    pureCollectCoinPaidTriggers(mkTrigCtx(), payerId, afterPayerState, afterOpState);
  // ON_COIN_PAID の usedIds（《ターン1回/2回》消化）を payer 状態の actions_done へ書き戻すヘルパー（続き106）。
  const applyCoinPaidUsed = (st: PlayerState, coin: { usedIds: string[] }): PlayerState =>
    coin.usedIds.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...coin.usedIds] } : st;







  /**
   * 🆕§5.7 `S-5b`（2026-09-18）＝**盤面差分トリガーの収集本体（579行＋ラッパ26本）は
   *   `controller/boardDiffTriggers.ts` へ移した**。ここは材料（before 盤面・ID・フェイズ）を束ねるだけ。
   * 🔴**ここに収集を書き戻さない**＝ヘッドレス（`S-5`）は同じ factory を自前で作って回す。golden `§5.7 S-5b` が見張る。
   */
  const collectBoardDiffTriggers: BoardDiffCollector = (afterHost, afterGuest, meta) =>
    makeBoardDiffCollector({
      bs, cardMap: battleCardMap, effectsMap, isHost, userId: user.id, trigCtx: mkTrigCtx,
    })(afterHost, afterGuest, meta);





  // ON_REFRESH トリガー収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝ON_REFRESH の薄いラッパは `controller/ruleChecks.ts` へ（呼び出しはルール処理の中だけ）。







  // フェイズ進行（実処理）。upkeepPay: UPKEEP_OR_NO_UPのコストを支払ってアップする場合に指定
  // 🆕§5.7 `S-5c` 第3段（2026-09-18）＝本体（683行）は `controller/phaseAdvance.ts` へ逐語で移設。画面は材料と UI（捨て札モーダル）を渡すだけ。
  const doPhaseAdvance = async (upkeepPay?: UpkeepPay[]) =>
    doPhaseAdvanceImpl(upkeepPay, performCtx(), { openEndDiscard });

  // エンドフェイズ手札捨て選択の確定処理
  // 🆕§5.7 `S-5c` 第3段（2026-09-18）＝本体（234行）は `controller/endDiscard.ts` へ逐語で移設。画面は材料とモーダルの状態を渡すだけ。
  // 🆕2026-10-23＝2回目のリフレッシュでのターン終了の手札調整は確定先が違う（捨てるだけ＝ターンを終えるのはルール処理）。
  const confirmRefreshEndDiscard = async () => {
    if (pendingEndDiscard === null || loading || selectedEndDiscard.size !== pendingEndDiscard) return;
    const picked = [...selectedEndDiscard];
    closeEndDiscard();
    await ruleChecks().confirmRefreshEndDiscard(picked);
  };
  const confirmEndDiscard = async () => refreshEndDiscard
    ? confirmRefreshEndDiscard()
    : confirmEndDiscardImpl(performCtx(), { pendingEndDiscard, selectedEndDiscard, closeEndDiscard, loading });

  // UPKEEP_OR_NO_UP: アップ条件のコストを支払ってセンタールリグをアップする
  const handleUpkeepPay = (pays: UpkeepPay[]) => {
    setShowUpkeepPayConfirm(false);
    doPhaseAdvance(pays);
  };
  // UPKEEP_OR_NO_UP: コストを支払わずセンタールリグをダウンのままにする
  const handleUpkeepDecline = () => {
    setShowUpkeepPayConfirm(false);
    doPhaseAdvance();
  };

  // 全体強制（ターン限定フラグ＋印字/付与の【常】）は resolveForcedSigniAttack に一本化する。
  // ⚠`my.must_attack_signi` を直接読むと【常】（WD07-004/WX14-018/WX20-Re07〜09/WX12-010）が恒久 no-op に戻る。
  const myForcedAttack = resolveForcedSigniAttack(my, op, isMyTurn, effectsMap, battleCardMap);
  const opForcedAttack = resolveForcedSigniAttack(op, my, !isMyTurn, effectsMap, battleCardMap);

  // 強制攻撃: まだアタック（ダウン）しておらず、アタック可能な「強制対象」シグニのゾーン一覧。
  // 🆕§6.4 O-8(a)＝**判定は `collectForcedAttackZones`（signiAttackGate）に一本化**した。
  //   同じ関数がアタックボタン側の順序規則（`FORCED_ATTACK_ORDER`）も決めるので、
  //   「ボタンは消えるのにフェイズは進める」型の軸ズレが構造的に起きない。
  //   ⚠ここに条件を写経し直さないこと（旧実装は `getMySigniZoneActions` のラベル照合で判定していた）。
  const mustAttackRemainingZones = (): number[] => collectForcedAttackZones({
    attacker: my, defender: op, effectsMap, cardMap: battleCardMap,
    contBlocked, effectivePowers, turnPhase: bs.turn_phase,
  });

  // フェイズ進行（エナフェイズ・グロウフェイズ未使用時は確認ポップアップ）
  const handlePhaseAdvance = () => {
    if (!iControlThisPhase || loading) return;
    if (my.pending_signi_battle) return; // シグニアタック解決中はフェイズ移行不可
    if (my.field.check || op.field.check) return; // チェックゾーンにカードがある間はブロック
    // 🆕2026-09-29＝エンドフェイズ①（予約型の「ターン終了時」）の自動解決が画面に届くまでは「ターン終了」を受け付けない
    //   （届く前に押すと古い state から①をもう一度計算し、ログが二重に出て END に留まる＝実機で観測）。
    //   ⚠パワー0以下のシグニが残って自動で進まない場面では、ボタンを受け付ける（手詰まりにしない）。
    if (bs.turn_phase === 'END' && endPhaseAutoAdvances(my)
      && powerZeroBanishCandidates(bs, bs.host_state, bs.guest_state, effectsMap, battleCardMap).length === 0) return;
    // UPKEEP_OR_NO_UP: センタールリグのアップ条件未払いなら確認を挟む
    if (bs.turn_phase === 'UP' && my.lrig_upkeep_condition) {
      setShowUpkeepPayConfirm(true);
      return;
    }
    if (bs.turn_phase === 'ENERGY') {
      const used    = my.actions_done?.includes('ENERGY') ?? false;
      const blocked = my.blocked_actions?.includes('ENERGY') ?? false;
      if (!used && !blocked) {
        setShowEnergySkipConfirm(true);
        return;
      }
    }
    if (bs.turn_phase === 'GROW') {
      const grew    = my.actions_done?.includes('GROW') ?? false;
      // 静的封じ + CONTINUOUS（グロウフェイズスキップ常在）+ no_grow を考慮
      const blocked = isActionBlocked('GROW') || (my.no_grow ?? false);
      if (!grew && !blocked) {
        const hasAffordable = growCandidates.some(card => {
          // 🆕**§5.3 `O-219`**＝グロウ先カード自身の軽減（「このカードにグロウするためのコストは〜」）は
          //   **候補ごとに違う**ので、ループの外で1回だけ計算しない。
          const growRed = collectGrowCostReductions(my, op, isMyTurn, effectsMap, battleCardMap, card.CardNum);
          const gCoin = parseCoinCost(card.GrowCost);
          return (gCoin === 0 || my.coins >= gCoin) &&
            // エナ代替トラッシュ（COST_SUBSTITUTE / ENERGY_SUBSTITUTE_TRASH_SIGNI 等）はグロウ支払いにも効く
            // ＝原文「あなたが《X》を支払う際」はグロウコストを含む（タスク12(xxxvi)・続き206）。
            canAffordEnergyCostWithSubstitutes({
              poolNums: energyPoolCardNums(myEnergyPayPool), cards: battleCards,
              baseCost: applyGrowCostReduction(card.GrowCost, growRed), keywordGrants: my.keyword_grants,
              allMulti: myEnaAllMulti, stripped: myEnaMultiStripped,
              colorlessOverrides: myColorlessOverrides, colorSubs: myColorSubs, extraColorMap: myEnergyExtraColors,
              trashSubWilds: myEnergyTrashSubInfo.wildcardInstIds,
              trashSubColors: myEnergyTrashSubInfo.colorOverrideMap,
              banColorlessPay: my.cannot_pay_colorless_this_attack_phase,
              wholeSubstitutes: myWholeEnergySubstitutes,
            });
        });
        if (hasAffordable) {
          setShowGrowSkipConfirm(true);
          return;
        }
      }
    }
    // 🆕2026-12-20（ユーザー要望 `03fb4933`）＝メインフェイズに何もしていなければ確認する。
    if (needsMainPhaseSkipConfirm(bs.turn_phase, my.actions_done)) {
      setShowMainSkipConfirm(true);
      return;
    }
    if (bs.turn_phase === 'ATTACK_SIGNI') {
      const signiDown   = my.field.signi_down   ?? [false, false, false];
      // 強制攻撃: アタック（ダウン）していない「可能ならばアタックしなければならない」対象シグニが
      // 残っている間は次フェイズへ進めない（感染状態限定の場合は感染シグニのみ対象）
      if (mustAttackRemainingZones().length > 0) {
        setShowMustAttackWarning(true);
        return;
      }
      const hasUpSigni  = my.field.signi.some((stack, i) =>
        (stack?.length ?? 0) > 0 && !signiDown[i],
      );
      if (hasUpSigni) {
        setShowSigniAttackSkipConfirm(true);
        return;
      }
    }
    if (bs.turn_phase === 'ATTACK_LRIG') {
      const hasLrig  = (my.field.lrig?.length ?? 0) > 0;
      const lrigUp   = !(my.field.lrig_down ?? false);
      // ⚠アシストルリグがアタックできるターン（`ASSIST_LRIG_ATTACK_THIS_TURN`）は**未アタックのアシスト**も
      //   スキップ確認の対象にする（確認せずに進めると 1回きりのピースの効果を黙って捨てることになる）。
      //   強制ではない（原文は「アタックできる」）ので、警告ではなく確認ダイアログ止まり。
      const assistCanAttack = assistLrigAttackableSlots(my, battleCardMap).length > 0;
      if ((hasLrig && lrigUp) || assistCanAttack) {
        setShowLrigAttackSkipConfirm(true);
        return;
      }
    }
    doPhaseAdvance();
  };

  /**
   * エナチャージ（手札／場のシグニ）。
   * 🆕🔴§5.7 `S-28`（2026-09-21）＝**実行は `controller/performEnergyCharge` の1本**＝
   *   旧はここに**ほぼ同じ手順が2本**あり、さらに **CPU が第3の写経**で**色制限を無視していた**。
   */
  const handleEnergyCharge = async (source: EnergyChargeSource) => {
    if (!isMyTurn || loading) return;
    setLoading(true);
    try {
      const r = performEnergyCharge(my, op, source, battleCardMap, effectsMap);
      if (!r.charged) return;
      appendBattleLogs(r.logs);
      const stateKey = isHost ? 'host_state' : 'guest_state';
      // 🔴2026-12-29（報告 `63cc0fbd`）＝場のシグニを置いたら「場を離れたとき」が誘発する（旧＝何も集めていなかった）。
      const left = withLeaveTriggers(mkTrigCtx(), { before: my, after: r.state, opponent: op, ownerId: user.id, cause: 'rule' });
      await persist.commit(withEnergyAddedTriggers(bs, reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: left.me,
        opp: left.opponent !== op ? { key: isHost ? 'guest_state' : 'host_state', state: left.opponent } : undefined,
        effectStack: left.entries.length > 0 ? (bs.effect_stack ? pushToStack(bs.effect_stack, left.entries) : initStack(user.id, left.entries)) : undefined }), mkTrigCtx));
    } finally {
      setLoading(false);
    }
  };
  const handleEnergyChargeFromHand = (handIndex: number) => handleEnergyCharge({ from: 'hand', handIndex });
  const handleEnergyChargeFromSigni = (zoneIndex: number) => handleEnergyCharge({ from: 'field', zone: zoneIndex });

  // ===== 効果エンジン統合 =====

  // 効果タイプの表示ラベル
   const queueCardEffects = (
    a0: Parameters<typeof queueCardEffectsImpl>[0], a1: Parameters<typeof queueCardEffectsImpl>[1],
    a2: Parameters<typeof queueCardEffectsImpl>[2], a3: Parameters<typeof queueCardEffectsImpl>[3],
    a4: Parameters<typeof queueCardEffectsImpl>[4], a5?: Parameters<typeof queueCardEffectsImpl>[5],
    a6?: Parameters<typeof queueCardEffectsImpl>[6], a7?: Parameters<typeof queueCardEffectsImpl>[7],
    a8?: Parameters<typeof queueCardEffectsImpl>[8],
  ) => queueCardEffectsImpl(a0, a1, a2, a3, a4, a5 ?? undefined, a6 ?? 1, a7 ?? [], a8, performCtx());

  // --- スタック解決 ---

  /**
   * キューの先頭エントリを取り出して effectExecutor で実行し DB に保存する。
   * ターンプレイヤーが呼び出す（useEffect で監視）。
   */
  /**
   * 🆕§5.7 `S-5a`（2026-09-18）＝スタック解決の**材料**。
   * 🆕**データだけになった**（同日の `S-5c` 下ごしらえ）＝誘発の収集・`TrigCtx`・配置数制限は
   *   `resolveStackStep` が中で組み立てる。⚠ここにクロージャを足さない（足すとヘッドレスから遠ざかる）。
   */
  const stackResolveDeps = (): StackResolveDeps => ({
    cardMap: battleCardMap, effectsMap, userId: user.id, isHost, effectivePowers,
  });

  /**
   * スタックの先頭1件を解決する（画面側のシェル）。
   * 🆕§5.7 `S-5a`＝**本体385行は `stackResolve.ts` の `resolveStackStep`（純関数）へ移した**。
   *   ここに残すのは React/DB の都合だけ＝`loading`・多重実行の防止・ログの flush・`persist.commit`。
   * 🔴**ここに解決の中身を書き戻さない**（写経すると人間経路とヘッドレスで挙動が割れる）＝golden `§5.7 S-5a` が見張る。
   */
  const resolveStackNext = async () => {
    if (!bs?.effect_stack || loading) return;
    const stack = bs.effect_stack;
    if (!isReadyToResolve(stack) || stack.queue.length === 0) return;
    // 🆕2026-12-23＝次の誘発の前に、レベル・リミット・体数の超過を片付ける（公式FAQ `WX07-006`）。片付くと盤面が変わり、ここがもう一度呼ばれる。
    // 🆕同日（`O-612`）＝パワー0以下のバニッシュも（こちらが先）。解決するクライアントがそのまま片付ける。
    if (powerZeroBeforeStack(bs, battleCardMap, effectsMap, ruleMemoRef.current.lastBanishedKeyRef)) { await checkPowerZeroBanishRef.current?.(); return; }
    if (limitRuleBeforeStack(bs, battleCardMap, effectsMap, ruleMemoRef.current.settledLevelsRef.current)) return;
    if (glowWaiting) return;   // 🆕2026-12-27＝前に発動したカードが光っている間は次へ進まない（1枚ずつ順番に光らせる）
    if (stackProcessingRef.current) return;  // stale closure による多重実行を防ぐ
    // DB伝播前に setLoading(false) で useEffect が再発火しても同一エントリを二重処理しない
    if (stack.queue[0].id === lastResolvedEntryIdRef.current) return;
    stackProcessingRef.current = true;

    setLoading(true);
    try {
      const step = resolveStackStep(bs, stackResolveDeps());
      if (!step) return;
      if (step.entryId) lastResolvedEntryIdRef.current = step.entryId;
      // 🆕2026-12-16＝行の行為者＝解決するスタックの先頭の持ち主（表示の [自分]／[相手]）。
      if (step.logs.length > 0) appendBattleLogs(step.logs, { defer: true, actor: stack.queue[0].playerId, perspective: true });
      await persist.commit(stackStepPatch(bs, step, stackResolveDeps()));
      // main update が確定してから flush（先に RPC が届いて stale な effect_stack で再実行されるのを防ぐ）
      await flushBattleLogs();
    } finally {
      stackProcessingRef.current = false;
      setLoading(false);
    }
  };


  // --- 整列UI用ハンドラ ---

  /**
   * 🆕§5.7 `S-5d` 第1段（2026-09-19）＝**対話の解決 7本（566行）は `controller/effectInteraction.ts` へ逐語で移設**。
   * 画面は材料（`performCtx()`）とモーダルの状態を渡すだけ。
   * 🔑**ヘッドレス（`S-5`）は `loading:false` だけ渡して同じ7本を呼ぶ**＝「誰が答えたか」の経路を1本に保つ。
   */
  // 🆕2026-12-01＝`reorder`＝並べ替えのトラッシュ／一番下の印を差し替える（CPU の答え＝画面のモーダルの印の代わり）。
  const effectInteractionHandlers = (reorder?: { trash: string[]; bottom: string[] }) => makeEffectInteractionHandlers(performCtx(), {
    loading, lookReorderTrash: reorder ? new Set(reorder.trash) : lookReorderTrash,
    lookReorderBottom: reorder ? new Set(reorder.bottom) : lookReorderBottom, setEffectSelectedNums, setRearrangeSlots,
  });
  const handleConfirmStackOrder = (orderedIds: string[]) =>
    effectInteractionHandlers().handleConfirmStackOrder(orderedIds);
  const handleEffectInteraction = (selectedOrChoiceId: string[], reorder?: { trash: string[]; bottom: string[] }) =>
    effectInteractionHandlers(reorder).handleEffectInteraction(selectedOrChoiceId);
  const handleSelectZoneForEffect = (zoneIndex: number) =>
    effectInteractionHandlers().handleSelectZoneForEffect(zoneIndex);
  const handleSelectSigniZoneForEffect = (zoneIndex: number) =>
    effectInteractionHandlers().handleSelectSigniZoneForEffect(zoneIndex);
  const handleAllocatePowerConfirm = (alloc: Record<string, number>) =>
    effectInteractionHandlers().handleAllocatePowerConfirm(alloc);
  const handleRearrangeSigniConfirm = (newArrangement: string[] | null) =>
    effectInteractionHandlers().handleRearrangeSigniConfirm(newArrangement);
  const handleSelectVirusZoneForEffect = (zoneIndex: number | null) =>
    effectInteractionHandlers().handleSelectVirusZoneForEffect(zoneIndex);



  /**
   * 自分側イベント（ON_LIFE_CRASHED / ON_GUARD）に反応する自フィールドシグニの AUTO 効果を収集する。
   * usageLimit 'once_per_turn' は actions_done（effectId）で管理する。発火させた effectId を
   * usedOncePerTurnIds として返すので、呼び出し側で actions_done に追加して保存すること。
   */
  // ON_LIFE_CRASHED/ON_GUARD/ウィルス系 自イベント収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  const collectSelfEventTriggers = (
    timing: 'ON_LIFE_CRASHED' | 'ON_GUARD' | 'ON_OPP_SIGNI_ATTACK_NEGATED_BY_EFFECT' | 'ON_OPP_VIRUS_PLACED' | 'ON_OPP_VIRUS_REMOVED' | 'ON_OPP_VIRUS_CHANGED',
    myState: PlayerState,
    opState: PlayerState,
    labelSuffix: string,
    ownerId: string = user.id, // myState の持ち主（CPU効果収集時はCPU_PLAYER_ID）
  ): { entries: StackEntry[]; usedOncePerTurnIds: string[] } =>
    pureCollectSelfEventTriggers(mkTrigCtx(), timing, myState, opState, labelSuffix, ownerId);

  const collectLrigAttackGuardedTriggers = (
    attackerId: string,
    attackerState: PlayerState,
    defenderState: PlayerState,
    defenderId?: string,
  ): { entries: StackEntry[]; usedOncePerTurnIds: string[]; usedDefenderIds: string[] } =>
    pureCollectLrigAttackGuardedTriggers(mkTrigCtx(), attackerId, attackerState, defenderState, defenderId);

  /**
   * シグニが効果によって他のシグニゾーンに移動したとき（ON_ZONE_MOVED）のトリガーを収集する。
   * - 移動シグニの所有者(moverState)側: scope self(=移動シグニ自身) / any_ally / any を収集
   * - 対戦相手(otherState)側: scope any_opp / any を収集（相手シグニの移動を観測）
   * triggeringCardNum=移動シグニ（「このシグニ」「それ」参照／targetsTriggerSourceで自動対象化）。
   * usageLimit は actions_done(effectId) の出現回数で制御。usedIds を呼び出し側で各 actions_done に追加して保存する。
   */
  // ON_ZONE_MOVED 収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  const collectZoneMovedTriggers = (
    movedNum: string,
    moverState: PlayerState,
    otherState: PlayerState,
    moverId: string,
    otherId: string,
  ): { entries: StackEntry[]; moverUsedIds: string[]; otherUsedIds: string[] } =>
    pureCollectZoneMovedTriggers(mkTrigCtx(), movedNum, moverState, otherState, moverId, otherId);

  // シグニがドライブ状態になったとき（ルリグがライドした瞬間）の ON_SIGNI_BECOMES_DRIVE を収集（G184/G218）。
  // フラグ drive_became_just はドライブ化したシグニの所有者(=driver)の state に積まれる。collectZoneMovedTriggers と同型：
  // driver 側=self(=そのシグニ自身)/any_ally/any、対戦相手側=any_opp/any。triggeringCardNum=ドライブ化したシグニ。
  // ON_SIGNI_BECOMES_DRIVE 収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  const collectDriveBecameTriggers = (
    becameNum: string,
    driverState: PlayerState,
    otherState: PlayerState,
    driverId: string,
    otherId: string,
  ): { entries: StackEntry[]; driverUsedIds: string[]; otherUsedIds: string[] } =>
    pureCollectDriveBecameTriggers(mkTrigCtx(), becameNum, driverState, otherState, driverId, otherId);

  // カードが【ビート】になったとき（beat_zone へ入った瞬間）の ON_BECOME_BEAT を収集。
  // becameNum は beat_zone に在中（＝場にいない）。self=なったカード自身の効果／any_ally・any=オーナーの場のシグニの効果（「他のカードが【ビート】になったとき」WDK14-014）。
  // ON_BECOME_BEAT 収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  const collectBeatBecameTriggers = (
    becameNum: string,
    ownerState: PlayerState,
    ownerId: string,
  ): { entries: StackEntry[]; usedIds: string[] } =>
    pureCollectBeatBecameTriggers(mkTrigCtx(), becameNum, ownerState, ownerId);

  /**
   * 手札が捨てられたときのトリガーを収集する。discarder=手札を捨てたプレイヤー（=このクライアントの user）。
   * - ON_DISCARDED_AS_COST（asCost=true時のみ）: 捨てられたカード自身のAUTO効果（WX25-P3-085 ユーグレナ）
   * - ON_HAND_DISCARDED: フィールドシグニのAUTO効果。triggerFilterで捨てカードを照合（WXDi-CP02-077 花岡ユズ）。
   *   - triggerScope 未指定/'self'/'any_ally'（「あなたが手札を捨てたとき」）: discarder の自フィールド・自ターンのみ。
   *   - triggerScope 'any'（「いずれかのプレイヤーが手札を捨てたとき」WXK09-038）: discarder の自フィールドは
   *     ターン問わず発火。さらに opState が渡されていれば discarder の相手フィールドの 'any' 効果も
   *     その相手をコントローラーとして収集する（相手が捨てた＝対戦相手から見て「いずれか」が捨てた）。
   *   ガードによる手札捨ては hand_discarded_just / asCost いずれも立たない（performGuardResponse 参照）ため、
   *   「ガードステップ以外で」は構造的に担保される。
   * usageLimitは actions_done(effectId) の出現回数で制御（once_per_turn=1回 / twice_per_turn=2回）。
   * usedLimitIds（discarder側のみ）を呼び出し側で actions_done に追加して保存すること。
   */
  // ON_HAND_DISCARDED/ON_DISCARDED_AS_COST 収集（Stage2 で pure 化＝triggerCollect.ts。ここは薄いラッパ）。
  const collectHandDiscardTriggers = (
    discardedNums: string[],
    myState: PlayerState,
    discarderId: string,
    asCost: boolean,
    opState?: PlayerState,
    opId?: string,
    costSourceNum?: string,
    byOppEffect?: boolean,
    causeOwnerId?: string,
    causeCardNum?: string,
  ): { entries: StackEntry[]; usedLimitIds: string[] } =>
    pureCollectHandDiscardTriggers(mkTrigCtx(), discardedNums, myState, discarderId, asCost, opState, opId, costSourceNum, byOppEffect, causeOwnerId, causeCardNum);

  // シグニ召喚（ゾーン選択後に実行）
  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performSummonSigni.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performSummonSigni = (
    a0: Parameters<typeof performSummonSigniImpl>[0], a1: Parameters<typeof performSummonSigniImpl>[1],
    a2: Parameters<typeof performSummonSigniImpl>[2], a3: Parameters<typeof performSummonSigniImpl>[3],
    a4: Parameters<typeof performSummonSigniImpl>[4],
  ) => performSummonSigniImpl(a0, a1, a2, a3, {
    ...a4,
    // 🔴**渡し忘れ厳禁**（2026-09-18 のバグ報告＝召喚後もゾーン選択モーダルが開いたままになり、
    //   手札から追加で召喚できてしまった）。移設前はこの2つが `performSummonSigni` の本体にあった。
    closeSummonModals: () => { setPendingSigniSummon(null); setPendingResonaSummon(null); },
    openOnPlayCost: setPendingSigniOnPlayCost,
  }, actCtx());


  const handleSummonSigni = async (
    handIndex: number,
    zoneIndex: number,
    resona?: { candidate: ResonaSummonCandidate; selection: ResonaPaymentSelection },
    riseSelection?: RiseSelection,
  ) => {
    if (loading) return;
    await performSummonSigni(handIndex, zoneIndex, resona, riseSelection, {
      actor: my, opponent: op, actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      isActorTurn: isMyTurn, lrigLevel: currentLrigLevel, lrigLimit, fieldSigniTotal,
      playColorlessBlocked: isActionBlocked('PLAY_COLORLESS'), costOnPlay: 'modal',
    });
  };

  // グロウ
  const myLrig = my.field.lrig ?? [];
  const currentLrigNum = myLrig[myLrig.length - 1] ?? null;
  const currentLrig = currentLrigNum ? battleCardMap.get(currentLrigNum) ?? null : null;
  const currentLrigLevel = currentLrig ? parseInt(currentLrig.Level) || 0 : 0;

  // グロウ候補＝**判定は `growLogic.listGrowCandidates` 1本**（§8 `O-1` (d)）＝
  // レベル・クラス互換・【グロウ】条件・色制限。CPU の候補フィルタも同じ関数を呼ぶ。
  // ⚠ここにコストの支払い可否は含めない（人間UIは払えない候補もグレーで出す）。
  // 🆕`growRestrictNames`（§5.3 `O-345`）＝効果が「《A》か《B》に」と名前で限定したときだけ重なる追加の絞り。
  const growCandidates: CardData[] = listGrowCandidates({ my, cardMap: battleCardMap, effectsMap, freeGrowFilter, restrictNames: growRestrictNames });

  // ルリグのクラス（制限チェック共通）
  // ⚠「〇〇限定」の使用制限も**実効クラス**で見る（追加で得たルリグタイプを含む・§6.4 O-3）。
  const lrigClass = effectiveLrigClass(my, currentLrig?.CardClass);
  // シグニ召喚・表示と効果条件で共有する実効リミット。
  const lrigLimit = computeEffectiveLrigLimit(my, op, battleCardMap, effectsMap, isMyTurn);
  // 🆕2026-12-20＝場のシグニのリミット消費の合計（宣言でレベル0・「リミットは３消費する」の注記は `signiLimitCost.ts` の1本）。
  const fieldSigniTotal = fieldLimitCost(my, battleCardMap);
  // 🆕§5.3 `O-532`＝リミット超過のルール処理の**表示側**（判定は `planLimitExcess` の1本）。
  const limitExcessPlan = planLimitExcess({ owner: my, opponent: op, cardMap: battleCardMap, effectsMap, isOwnerTurn: isMyTurn,
    prevLevels: ruleMemoRef.current.settledLevelsRef.current[isHost ? 'host_state' : 'guest_state'] });
  const limitExcessAsk = bs.global_phase === 'PLAYING' && !bs.pending_effect && !bs.pending_spell
    && (!bs.effect_stack || limitRuleBeforeStack(bs, battleCardMap, effectsMap, ruleMemoRef.current.settledLevelsRef.current))
    && !my.field.check && !op.field.check
    // ⚠**レベル超過（自動）が残っているあいだは問わない**＝先に funnel が片付けてから測り直す。
    && limitExcessNeedsChoice(limitExcessPlan)
    // 🆕2026-12-23（`O-612`）＝パワー0以下のシグニが片付く前に問わない。
    && !powerZeroBeforeStack(bs, battleCardMap, effectsMap, { current: ruleMemoRef.current.lastBanishedKeyRef.current })
    ? limitExcessPlan : null;
  // 🆕2026-12-26（公式FAQ `WX16-031`）＝付けられる枚数を超えた【アクセ】＝持ち主が選ぶ（リミット超過の問いが先）。
  const acceExcessAsk = !limitExcessAsk && bs.global_phase === 'PLAYING' && !bs.pending_effect && !bs.pending_spell
    && (!bs.effect_stack || limitRuleBeforeStack(bs, battleCardMap, effectsMap, ruleMemoRef.current.settledLevelsRef.current))
    && !my.field.check && !op.field.check
    ? acceExcessOf({ owner: my, opponent: op, cardMap: battleCardMap, effectsMap, isOwnerTurn: isMyTurn }) : null;
  // 🆕2026-12-26（§5.3 `O-618`）＝同じルリグタイプのアシストルリグが2体並んだ＝どちらをルリグトラッシュに置くか持ち主が選ぶ。
  const lrigTypeClash = !limitExcessAsk && !acceExcessAsk && bs.global_phase === 'PLAYING' && !bs.pending_effect && !bs.pending_spell
    && (!bs.effect_stack || limitRuleBeforeStack(bs, battleCardMap, effectsMap, ruleMemoRef.current.settledLevelsRef.current))
    && !my.field.check && !op.field.check ? lrigTypeClashOf(my, battleCardMap) : null;
  const lrigTypeClashAsk = lrigTypeClash?.choice.length ? lrigTypeClash : null;


  // アシストグロウ候補（各ゾーンごとに、lrig_deck からアシストルリグを検索）
  // 🆕§5.6 `C-5`＝判定は `listAssistGrowCandidates`（`assistGrow.ts`）の1本＝CPU も同じ関数を見る。
  const getAssistGrowCandidates = (side: 'l' | 'r'): CardData[] => {
    if (!bs) return [];
    return listAssistGrowCandidates({ state: my, side, phase: bs.turn_phase, isOwnerTurn: isMyTurn, cardMap: battleCardMap });
  };

  // スペルカットイン候補（lrig_deck + field lrig + signi_field + hand）
  // 🆕§5.6 `C-10`（2026-09-22）＝**候補の列挙は `cutinCandidates.ts` の1本**（149行を逐語で移設し応答者をパラメータ化）。
  //   🔴**旧はこの式が画面の「自分」専用**だったので、**CPU はカットイン窓で常にパスするしかなかった**。
  const cutinCandidates: CutinCandidate[] = collectCutinCandidates({
    my, op, responderId: user.id, pendingSpell: bs.pending_spell,
    hostState: bs.host_state, guestState: bs.guest_state, hostId: bs.host_id,
    turnPhase: bs.turn_phase, isMyTurn, cardMap: battleCardMap, effectsMap,
    effectivePowers, lrigClass,
  });

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performGrow.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performGrow = (
    a0: Parameters<typeof performGrowImpl>[0], a1: Parameters<typeof performGrowImpl>[1],
    a2: Parameters<typeof performGrowImpl>[2], a3: Parameters<typeof performGrowImpl>[3],
  ) => performGrowImpl(a0, a1, a2, { ...a3, openOnPlayCost: setPendingSigniOnPlayCost }, performCtx());


  /** 人間UI（`GrowModal` ほか）から呼ぶ薄いラッパー。本体は `performGrow`。 */
  const executeGrow = async (
    card: CardData,
    costIndices: Set<number>,
    options: {
      instanceId?: string;
      baseState?: PlayerState;
      freeCost?: boolean;
      consumeGrowAction?: boolean;
      extraEntries?: StackEntry[];
      opponentState?: PlayerState;
      /**
       * 🆕§5.3 `O-83`＝**このグロウ1回だけ**、グロウ先ルリグの【出】能力を発動させない
       * （`SP38-001-E1`「この方法でグロウしたルリグの【出】能力は発動しない」）。
       * ⚠`PlayerState.suppress_center_on_play`（ターン全体）とは別軸＝state に焼き付けない。
       */
      suppressOnPlayOnce?: boolean;
      /** 🆕**§5.3 `O-248`**＝グロウ先の「捨ててもよい」任意コストで捨てる手札の index。 */
      growPayDiscardHandIdx?: number[];
      /** 🆕2026-12-24＝【グロウ】条件で除外する／下に置くカード（`growCardPickOf`）。 */
      growCardPicks?: string[];
    } = {},
  ) => {
    if (loading) return;
    closeGrowModal();
    // 「この方法でグロウしたルリグの【出】能力は発動しない」（`SP38-001`）＝予約から持ち越した1回だけ。🔴旧＝値を置くだけで読んでいなかった。
    const suppressOnPlayOnce = options.suppressOnPlayOnce ?? (freeGrowFilter !== null && effectGrowSuppressRef.current);
    effectGrowSuppressRef.current = false;
    await performGrow(card, costIndices, { ...options, suppressOnPlayOnce }, {
      actor: my, opponent: op,
      actorId: user.id, opponentId: isHost ? bs.guest_id : bs.host_id,
      actorKey: isHost ? 'host_state' : 'guest_state',
      isActorTurn: isMyTurn,
      energyPayPool: myEnergyPayPool,
      onCostOnPlay: 'prompt',
      // 🆕§5.3 `O-83`＝`'plus1_paid'`（効果によるグロウ）は**通常のグロウコストを払う**。
      defaultFreeCost: freeGrowFilter !== null && freeGrowFilter !== 'plus1_paid',
    });
  };

  const toggleRemoveZone = (zi: number) => {
    setSelectedRemoveZones(prev => {
      const next = new Set(prev);
      if (next.has(zi)) next.delete(zi); else next.add(zi);
      return next;
    });
  };

  const handleRemove = async () => {
    if (!isMyTurn || loading || selectedRemoveZones.size === 0) return;
    // SELF_SIGNI_TRASH 封じ（WX04-046-E1等）: リムーブ不可（保険のガード）
    if (isActionBlocked('SELF_SIGNI_TRASH')) { setShowRemoveModal(false); setShowRemoveBlockedWarn(true); return; }
    setLoading(true);
    setShowRemoveModal(false);
    try {
      // 🆕2026-10-25＝本体は `controller/performRemove.ts`（CPU も同じ関数でリムーブする）。
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const rm = performRemove({ me: my, opp: op, meId: user.id, meIsHost: isHost, zones: selectedRemoveZones, cardMap: battleCardMap, trigCtx: mkTrigCtx() });
      const oppUsage = rm.oppChanged
        ? { key: isHost ? ('guest_state' as const) : ('host_state' as const), state: rm.opp }
        : undefined;
      if (rm.logs.length > 0) appendBattleLogs(rm.logs);
      if (rm.entries.length > 0) {
        const existing = bs?.effect_stack ?? null;
        const stack = existing ? pushToStack(existing, rm.entries) : initStack(user.id, rm.entries);
        await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: rm.me, opp: oppUsage, effectStack: stack }));
      } else {
        await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: rm.me, opp: oppUsage }));
      }
    } finally {
      setLoading(false);
      setSelectedRemoveZones(new Set());
    }
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performArts.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performArts = (
    a0: Parameters<typeof performArtsImpl>[0], a1: Parameters<typeof performArtsImpl>[1],
    a2: Parameters<typeof performArtsImpl>[2],
  ) => performArtsImpl(a0, a1, { ...a2, closeZoneModal: () => setCloseZoneSignal(s => s + 1) }, actCtx());


  /** 人間UI（`ArtsModal` / ルリグデッキのカード詳細）から呼ぶ薄いラッパー。本体は `performArts`。 */
  const executeArts = async (card: CardData, costIndices: Set<number>, betCoins: number = 0, encore: boolean = false, discardIndices: Set<number> = new Set(), useKeySub = false, boosting = false, useCostPayKeys: Set<string> = new Set(), declaredChooseCount?: number, encoreUnderIndices?: Set<number>, encoreKeyId?: string) => {
    if (loading) return;
    // 🆕§5.3 `O-586`＝相手のルリグトラッシュから開いたアーツ（閉じる前に控える）。
    const fromOppLrigTrash = pendingArtsFromOppLrigTrash ?? undefined;
    closeArtsModal();
    setKeySubstituteEnabled(false);
    await performArts(card, { costIndices, betCoins, encore, discardIndices, useKeySub, boosting, useCostPayKeys, declaredChooseCount, fromOppLrigTrash, encoreUnderIndices, encoreKeyId }, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      isActorTurn: isMyTurn,
      energyPayPool: myEnergyPayPool,
      energyTrashSubInfo: myEnergyTrashSubInfo,
      blockedSelf: contBlocked.forSelf,
      enaAllMulti: myEnaAllMulti,
      enaMultiStripped: myEnaMultiStripped,
      effectivePowers,
    });
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performKeyPiece.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performKeyPiece = (
    a0: Parameters<typeof performKeyPieceImpl>[0], a1: Parameters<typeof performKeyPieceImpl>[1],
    a2: Parameters<typeof performKeyPieceImpl>[2],
  ) => performKeyPieceImpl(a0, a1,
    { ...a2, closeZoneModal: () => setCloseZoneSignal(s => s + 1), closeKeyModal, growForMayu: executeGrow }, actCtx());


  /** 人間UI（`KeyUseModal`）から呼ぶ薄いラッパー。本体は `performKeyPiece`。 */
  const executeKeyPiece = async (card: CardData, costIndices: Set<number>, additionalUseCostPicks?: string[]) => {
    if (loading || !myArtsPayerCtx) return;
    if (card.CardNum !== MAYU_ENCOUNTER_A) closeKeyModal();
    await performKeyPiece(card, costIndices, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      isActorTurn: isMyTurn,
      energyPayPool: myEnergyPayPool,
      coinNeeded: keyPieceCostOf({ card, my, op, cardMap: battleCardMap, effectsMap, payer: myArtsPayerCtx }).coinNeeded,
      effectivePowers,
      additionalUseCostPicks,
    });
  };

  /**
   * §6.4 O-10（続き515）＝`CHECK_ZONE_FLIP_FREE_GROW` の予約（`pending_flip_grow_card`）を消費して
   * **正規のグロウ経路**（`executeGrow`）でグロウする。
   *
   * 🔑engine 側で `field.lrig` へ直接 push すると、グロウ時トリガー（【出】）・リミット再計算・
   * コイン獲得が**丸ごと落ちる**（`GROW_FREE` が「BattleScreen 処理」なのと同じ理由）。
   * ⚠**多重発火ガード**＝予約は commit が返るまで state に残るので、同じ対象で2回走らないよう ref で締める。
   * ⚠`freeCost:true`／`consumeGrowAction:false`＝「グロウコストを支払わずに」かつ通常グロウ枠を消費しない。
   */
  // ⚠**実体は上の「Rules of Hooks 対策」ブロック**（`if (!bs) return` より前）へ移した（2026-08-18 続き554）。

  // ── キーピース起動効果 ──
  // 🆕2026-10-21＝本体は `controller/performKeyActivated.ts`（CPU も同じ1本を通る）。ここは材料を渡すだけ。
  const executeKeyActivated = async (cardNum: string, effect: import('../types/effects').CardEffect, costIndices: Set<number>, discardIndices: Set<number> = new Set(), artsNums: string[] = [], attachedPicks?: string[]) => {
    if (loading) return;
    closeKeyActivated();
    await performKeyActivatedImpl(cardNum, effect, { costIndices, discardIndices, artsNums, attachedPicks }, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      energyPayPool: myEnergyPayPool,
    }, actCtx());
  };

  // ── アシストルリグ グロウ ──
  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performAssistGrow.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performAssistGrow = (card: CardData, side: 'l' | 'r', costIndices: Set<number>, p: Parameters<typeof performAssistGrowImpl>[3]) =>
    performAssistGrowImpl(card, side, costIndices, p, { bs, trigCtx: mkTrigCtx, io: actIo });


  const executeAssistGrow = async (card: CardData, side: 'l' | 'r', costIndices: Set<number>, useUnderSub?: boolean, underSubPick?: string) => {
    // 🔴§5.6 `C-5`＝旧実装はここで `!isMyTurn` を弾いていた＝候補は「相手のアタックフェイズ」（`ATTACK_ARTS_OP`）でも出るのに、
    //   **押しても何も起きなかった**。フェイズの可否は候補（`listAssistGrowCandidates`）が決める。
    if (loading) return;
    closeAssistGrow();
    await performAssistGrow(card, side, costIndices, {
      owner: my, other: op, ownerId: user.id, ownerKey: isHost ? 'host_state' : 'guest_state', energyPayPool: myEnergyPayPool,
      ...(useUnderSub ? { useUnderSub: true, underSubPick } : {}),
    });
  };

  // ── アシストルリグ 起動効果 ──
  const executeAssistActivated = async (cardNum: string, effect: import('../types/effects').CardEffect, costIndices: Set<number>, discardIndices: Set<number> = new Set(), virusZones: number[] = []) => {
    if (loading) return;
    closeAssistActivated();
    // 🆕2026-09-28＝**センタールリグの【起】と同じ実行関数**（発生源だけ渡す）＝CPU も同じ関数を通る。
    //   🔴旧＝ここに手書きの支払い（エナ・手札・ウィルス除去）があり、《ゲーム１回》の記録もコイン等の支払いも無かった。
    await performLrigActivated(effect, { costIndices, handDiscardIndices: discardIndices, virusZones }, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      energyPayPool: myEnergyPayPool,
      sourceCardNum: cardNum,
    });
  };

  // スペル使用の実行（人間・CPU 共通）。
  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performSpell.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performSpell = (
    card: Parameters<typeof performSpellImpl>[0],
    sel: Parameters<typeof performSpellImpl>[1],
    p: Parameters<typeof performSpellImpl>[2],
  ) => performSpellImpl(card, sel, p, actCtx());


  /** 人間UI（`SpellCastModal`）から呼ぶ薄いラッパー。本体は `performSpell`。 */
  const castSpell = async (card: CardData, costIndices: Set<number>, handIdx: number, fromLrigDeck?: boolean, betCoins: number = 0, virusRemovalByZone?: number[], discardIndices: Set<number> = new Set(), useCostPayKeys: Set<string> = new Set(), declaredModes?: string[], additionalUseCostPicks?: string[]) => {
    if (loading) return;
    closeSpellCast();
    setBetAmount(0);
    await performSpell(card, { costIndices, handIdx, fromLrigDeck, betCoins, virusRemovalByZone, discardIndices, useCostPayKeys, declaredModes, additionalUseCostPicks }, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      isActorTurn: isMyTurn,
      energyPayPool: myEnergyPayPool,
      blockedSelf: contBlocked.forSelf,
      enaAllMulti: myEnaAllMulti,
      enaMultiStripped: myEnaMultiStripped,
    });
  };

  // スペルカットインをパス → スペル解決（スペル効果を発火）
  // 🆕§5.6 `C-12`（2026-09-22）＝**本体は `controller/resolvePendingPiece.ts`**（41行を逐語で移設）。
  //   🔴**なぜ出したか**＝この窓は**応答側のクライアント**が閉じるので、画面の中に閉じていると
  //   **CPU が応答したときに閉じる者がいない**（ヘッドレスでも no-op だった）。
  const resolvePendingPiece = async () => resolvePendingPieceImpl(performCtx());

  // 🆕§5.7 `S-5c` 第3段（2026-09-18）＝本体（194行）は `controller/cutinPass.ts` へ逐語で移設。画面は材料と UI を渡すだけ。
  const handleCutinPass = async () =>
    handleCutinPassImpl(performCtx(), { closeCutin, resolvePendingPiece, loading });
  handleCutinPassRef.current = handleCutinPass;

  // カットイン使用 → カットイン効果発火・スペルをトラッシュ（打ち消し）
  // 🆕§5.6 `C-10` 第2段（2026-09-22）＝**本体は `controller/performCutinUse.ts`**（242行を逐語で移設し
  //   応答者をパラメータ化）。🔴**旧はこの式が画面の「自分」で閉じており、CPU はカットイン窓で常にパスするしかなかった。**
  //   ここは材料（応答者・エナ支払い元・画面だけが持つ口）を渡すだけ。
  const handleCutinUse = async (candidate: CutinCandidate, costIndices: Set<number>, underTrashKeys: Set<string> = new Set(), betCoins = 0, encore = false, encoreKeyId?: string) =>
    performCutinUse(candidate, costIndices, underTrashKeys, betCoins, selectedCutinExceed, {
      actor: my, opponent: op, actorId: user.id, actorIsHost: isHost, isActorTurn: isMyTurn,
      energyPayPool: myEnergyPayPool, enaAllMulti: myEnaAllMulti, enaMultiStripped: myEnaMultiStripped,
    }, performCtx(), {
      closeCutin, loading,
      queueCardEffects: async (cardNum, types, timings, myState, opState) => {
        await queueCardEffects(cardNum, types as never, timings as never, myState, opState);
      },
      fetchLatest: async () => {
        const { data, error } = await persist.fetchState();
        return { data: data ?? null, error: error ? { message: error.message } : null };
      },
    }, encore, encoreKeyId);

  // フェイズ別・手札カードアクションを返す
  // カードを押したときの操作一覧（手札・トラッシュ・エナ・ルリグデッキ）＝本体は `battle/ui/cardActions.ts`（純関数）。
  const cardActionCtx: CardActionCtx = {
    loading, isMyTurn, bs, my, op, battleCards, battleCardMap, effectsMap, baseEffectsMap, effectivePowers,
    myArtsPayerCtx, myEnergyPayPool, lrigClass, currentLrigLevel, fieldSigniTotal, lrigLimit,
    fieldSigniCountLimit,
  };
  const cardActionHandlers: CardActionHandlers = {
    handleEnergyChargeFromHand, setPendingSigniSummon, openSpellCast, setBetAmount, openHandActivated,
    castGrantedTrashSpell: (n, from) => useGrantedTrashSpell(n, from), openTrashActivated, setSelectedResonaPayment, setPendingResonaSummon, openArtsModal, openAssistGrow, openKeyModal,
  };
  const getMyHandCardActions = (cardNum: string, handIndex: number): CardAction[] => handCardActions(cardActionCtx, cardActionHandlers, cardNum, handIndex);

  // トラッシュ自己起動【起】（「このシグニをトラッシュから場に出す」等）。トラッシュゾーンUIから発動。
  // エナ以外のコスト（手札捨て/コイン/【ウィルス】除去/【チャーム】/ルリグダウン/エクシード）と
  // 《アタックフェイズアイコン》起動に対応（PLAN §6.4）。支払い可否は `canOfferTrashActivate` 一本。
  /**
   * 🆕**§5.3 `O-185`（2026-09-04）＝「このターン、あなたはそれらを使用してもよい」で許可されたスペルを使う。**
   * 🔴**許可は「カードを動かさない」**（トラッシュに置いたまま）ので、**使用の入口はトラッシュのカードアクション**。
   * ⚠**印刷コストはここで請求しない**＝`USE_SPELL_FROM_TRASH_PAYING_COST`（`value:'picked'`）が
   *   色を展開して「支払う／使用しない」の CHOOSE を出す（自分のトラッシュ側と同じ関数を通す）。
   * ⚠**許可は1回使ったら消す**＝原文は「使用してもよい」で、使ったカードはトラッシュから出ていく。
   */
  const useGrantedTrashSpell = async (cardNum: string, from: 'self' | 'opponent') => {
    if (loading) return;
    setLoading(true);
    try {
      const entry = {
        id: generateUUID(), playerId: user.id, cardNum, effectId: `O185-USE-${cardNum}`,
        label: `${battleCardMap.get(cardNum)?.CardName ?? cardNum} を使用（コストを支払う）`,
        effect: {
          effectId: `O185-USE-${cardNum}`, effectType: 'ACTIVATED' as const, duration: 'INSTANT' as const,
          mandatory: true, parseStatus: 'MANUAL' as const,
          action: { type: 'STUB', id: 'USE_SPELL_FROM_TRASH_PAYING_COST', value: 'picked',
            carriedCardNum: cardNum, ...(from === 'opponent' ? { value2: 'opp_trash' } : {}) },
        } as unknown as import('../types/effects').CardEffect,
      };
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const nextMy: PlayerState = {
        ...my,
        trash_spells_usable_this_turn: (my.trash_spells_usable_this_turn ?? [])
          .filter(e => !(e.cardNum === cardNum && e.from === from)),
      };
      const existing = bs.effect_stack ?? null;
      const stack = existing ? pushToStack(existing, [entry]) : initStack(bs.active_user_id ?? user.id, [entry]);
      await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: nextMy, effectStack: stack }));
    } finally {
      setLoading(false);
    }
  };

  /** 🆕`O-185`＝**相手のトラッシュ**のカードアクション（許可されたスペルの「使用」だけを出す）。 */
  const getOpTrashCardActions = (cardNum: string): CardAction[] => opTrashCardActions(cardActionCtx, cardActionHandlers, cardNum);
  /** 🆕`O-586`＝**相手のルリグトラッシュ**のカードアクション（`PR-433` で借りたアーツの使用）。 */
  const getOpLrigTrashCardActions = (cardNum: string): CardAction[] => opLrigTrashCardActions(cardActionCtx, cardActionHandlers, cardNum);

  const getMyTrashCardActions = (cardNum: string): CardAction[] => trashCardActions(cardActionCtx, cardActionHandlers, cardNum);

  /**
   * 🆕**エナゾーン自己起動【起】**（§5.3 `O-114`・`WXDi-P06-077-E2`
   * 「【起】《緑×0》：あなたのエナゾーンからこのカードを手札に加える。」）。
   * ⚠**トラッシュ側と同じ関数を通す**（`canOfferTrashActivate` / `trashActivateCostLabels` /
   *   `executeTrashActivated`）＝入口だけが違う。写経すると片方だけ穴が空く。
   * ⚠**カード自身をエナから抜くのは resolver の役目**（`TRANSFER_TO_HAND{ENERGY_CARD, thisCardOnly}`）＝
   *   ここでは他のコストしか払わない（トラッシュ側の規約と同じ）。
   */
  const getMyEnergyCardActions = (cardNum: string): CardAction[] => energyCardActions(cardActionCtx, cardActionHandlers, cardNum);

  // ルリグデッキのカードアクション（アーツ / キーピース / アシストルリグ）
  const getMyLrigDeckCardActions = (cardNum: string): CardAction[] => lrigDeckCardActions(cardActionCtx, cardActionHandlers, cardNum);

  // `crashOneLife`（シグニアタックのライフクラッシュ）は `controller/resolveSigniBattle.ts` へ移設（2026-09-18・呼び出し元がそこだけ）。

  // WXDi-P05-069: フリップアタック（ロビンフッドが自シグニを裏向きにしてアタック）
  const handleFlipAttack = async (attackZone: number, flipZones: number[]) => {
    if (!isMyTurn || loading || bs.turn_phase !== 'ATTACK_SIGNI') return;
    const attackerNum = my.field.signi[attackZone]?.at(-1);
    // 解除コストは「他のシグニ2体をトラッシュ」。3面制限下では支払い後にフリップ対象が残らないため、
    // この代替アタックは成立しない。UIでも非表示にし、直呼びもここで止める。
    if (attackerNum && attackFieldTrashCost(my, attackerNum, battleCardMap, { defender: op, effectsMap }) > 0) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      // 🆕**§5.3 `O-238`（2026-09-05）＝「裏向き」をダウンで近似するのをやめた。**
      //   🔴旧実装は `signi_down` を立てるだけだった＝**裏向きのカードは場のシグニのまま**なので、
      //     付与元《翠将姫　ロビンフッド》自身の「あなたの場に**他にシグニがない**かぎり」が永久に成立せず、
      //     このアタック置換を使う意味（相手の全シグニをエナへ送る【自】を開く）が丸ごと消えていた。
      //   ⇒ 既存の裏向き機構（`facedownSigni.ts`＝`field.facedown_signi` へ移して**場のシグニとして扱わない**）に載せる。
      //     復帰も専用フィールドをやめて `turn_end_facedown_signi_returns`（trashIfOccupied=false＝
      //     「同じ場所にシグニがない場合だけ表向き」）へ寄せた＝**ターン終了の3経路すべてで解決される**
      //     （旧 `flip_attack_signi_zones` は CPU 側のターン終了経路に復帰処理が無かった）。
      let flippedState: PlayerState = my;
      const flippedNums: string[] = [];
      const flippedCards: string[] = [];
      for (const zi of flipZones) {
        const top = flippedState.field.signi[zi]?.at(-1);
        if (!top) continue;
        const moved = moveFieldSigniFacedown(flippedState, top);
        if (!moved.target) continue;
        flippedState = moved.state;
        flippedNums.push(top);
        flippedCards.push(battleCardMap.get(top)?.CardName ?? top);
      }
      flippedState = scheduleTurnEndFacedownReturns(flippedState, flippedNums);
      const attackerName = battleCardMap.get(attackerNum ?? '')?.CardName ?? '';
      // ⚠**`attacked_signi_ids` の追記は経路で分ける**＝`performSigniAttack` は自分で追記するので、
      //   委譲する側（`flippedAttacker`）へ先に足すと同じ id が2回入る。
      const flippedAttacker: PlayerState = clearEndOfAttackEffects(flippedState);
      const newMyState: PlayerState = {
        ...flippedAttacker,
        attacked_signi_ids: [...(flippedAttacker.attacked_signi_ids ?? []), attackerNum ?? ''],
      };
      appendBattleLogs([`フリップアタック：${attackerName}がアタック（${flippedCards.join('・')}を裏向き）`]);
      // 正面の相手シグニとバトル（通常アタックと同じ処理だがアサシン的に直接ダメージ）
      const opZone = 2 - attackZone;
      if (!(op.field.signi[opZone]?.length)) {
        // 正面空き → ダメージ
        const newOtherState: PlayerState = { ...op, field: { ...op.field, lrig_attacked: false } };
        if (op.life_cloth.length > 0) {
          const crashed = op.life_cloth[op.life_cloth.length - 1];
          const opKey = isHost ? 'guest_state' : 'host_state';
          await persist.commit(reduceBattle(bs, {
            type: 'WRITE_STATE', myKey: stateKey, myState: newMyState,
            opp: { key: opKey, state: { ...op, life_cloth: op.life_cloth.slice(0, -1),
              crash_source_card_num: my.field.signi[attackZone]?.at(-1), crash_cause: undefined, life_before_battle_crash: op.life_cloth.length, attack_crashed_cards: [...(op.attack_crashed_cards ?? []), crashed], field: { ...op.field, check: crashed } } },
          }));
          appendBattleLogs([`シグニアタック：ライフクロスをクラッシュ`]);
        } else {
          const opKey = isHost ? 'guest_state' : 'host_state';
          await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOtherState } }));
        }
      } else {
        // 正面にシグニ → バトル（通常アタックの解決器へ**裏向きにした状態を渡して**委譲する）。
        // 🔴🆕**§5.3 `O-238`（2026-09-05・実機でしか出なかった真バグ）＝ここは `handleSigniAttack` を
        //   呼んではいけない。** あれは `attacker: my`＝**React state の（＝裏向きにする前の）盤面**を
        //   渡すので、直前に commit した裏向きが**次の commit で丸ごと上書きされて消える**
        //   （実機では「フリップアタックを押すと普通のアタックになる」＝裏向きが1体も起きない）。
        //   `persist.commit` と React 反映のタイミング差は golden/smoke/fuzz のどれにも映らない。
        // 🔑**直前に自分で作った盤面があるなら、それを引数で渡す**（クロージャの state を読み直さない）。
        await performSigniAttack(attackZone, {
          attacker: flippedAttacker, defender: op,
          attackerId: user.id,
          defenderId: isHost ? bs.guest_id : bs.host_id,
          attackerKey: stateKey,
          // 🔴**裏向きにした直後の盤面で【常】付与を組み直す**＝これが無いと
          //   《翠将姫　ロビンフッド》の「あなたの場に他にシグニがないかぎり」で開く引用【自】が
          //   1度も発火しない（＝フリップアタックを使う意味が消える）。
          regrantLayerAbilities: true,
        });
      }
    } finally { setLoading(false); }
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performSigniAttack.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performSigniAttack = (
    a0: Parameters<typeof performSigniAttackImpl>[0], a1: Parameters<typeof performSigniAttackImpl>[1],
  ) => performSigniAttackImpl(a0, { ...a1, openNegateEscape,
    openAttackEnergyPayment: v => openAttackEnergyPayment({ ...v, resume: picks => { void performSigniAttack(a0, { ...a1, attackEnergyPicks: picks }); } }) }, performCtx());



  // シグニアタック バトル解決（ON_ATTACK_SIGNI処理後に呼ばれるPhase 2）
  // 🆕§5.7 `S-5c` 第3段（2026-09-18）＝本体（1,588行）は `controller/resolveSigniBattle.ts` へ逐語で移設した。
  //   ここは画面の操作ロック（`loading`）を確かめて材料（`performCtx()`）を渡すだけ。人間・CPU 共用。
  const resolvePendingSigniBattleFor = async (
    myS: PlayerState,
    opS: PlayerState,
    myKey: 'host_state' | 'guest_state',
    attackerId: string,
    defenderId: string,
  ) => {
    if (!myS.pending_signi_battle) return;
    if (loading) return;
    await resolvePendingSigniBattleImpl(myS, opS, myKey, attackerId, defenderId, performCtx());
  };

  // resolvePendingSigniBattleFor の人間プレイヤー向けラッパー（useEffectから呼ばれる）
  const resolvePendingSigniBattle = async () => {
    if (!my.pending_signi_battle || loading) return;
    await resolvePendingSigniBattleFor(
      my, op,
      isHost ? 'host_state' : 'guest_state',
      user.id,
      isHost ? bs.guest_id : bs.host_id,
    );
  };

  // ON_ATTACK_LRIG解決後にガード応答をセット（pending_lrig_attackフラグをクリアしてlrig_attackedをセット）
  // 🆕§5.7 `S-5d` 第3段＝本体は `controller/ruleChecks.ts`（ヘッドレスも同じ1本を回す）。
  const resolvePendingLrigAttack = async () => { await ruleChecks().resolvePendingLrigAttack(); };

  // シグニアタック処理（人間プレイヤー用エントリポイント）
  const handleSigniAttack = async (zoneIndex: number, extraOpZone?: number) => {
    if (!isMyTurn || loading || bs.turn_phase !== 'ATTACK_SIGNI') return;
    if (op.field.check) return; // 相手のライフバースト処理待ち中はアタック不可
    const cardNum = my.field.signi[zoneIndex]?.at(-1);
    const fieldTrashCount = cardNum ? attackFieldTrashCost(my, cardNum, battleCardMap, { defender: op, effectsMap }) : 0;
    if (cardNum && fieldTrashCount > 0) {
      if (!canPayAttackFieldTrashCost(my, cardNum, battleCardMap, { defender: op, effectsMap })) return;
      openAttackFieldTrashPayment({ zoneIndex, extraOpZone, cardNum, count: fieldTrashCount });
      return;
    }
    // 「手札をN枚捨てないかぎりアタックできない」（§6.4 O-3）＝どの手札を捨てるかを選ばせる。
    const handTaxCount = cardNum ? signiAttackBanHandDiscardCost(my, cardNum, battleCardMap, undefined, { defender: op, effectsMap }) : 0;
    if (cardNum && handTaxCount > 0) {
      if (my.hand.length < handTaxCount) return;
      openAttackHandDiscardPayment({ zoneIndex, extraOpZone, cardNum, count: handTaxCount });
      return;
    }
    await performSigniAttack(zoneIndex, {
      attacker: my,
      defender: op,
      attackerId: user.id,
      defenderId: isHost ? bs.guest_id : bs.host_id,
      attackerKey: isHost ? 'host_state' : 'guest_state',
      extraOpZone,
    });
  };

  // 【側面アタック】（G077等）: 正面ではなく指定した相手シグニゾーン（正面の1つ隣）を攻撃する。
  const handleSigniSideAttack = async (zoneIndex: number, targetOpZone: number) => {
    if (!isMyTurn || loading || bs.turn_phase !== 'ATTACK_SIGNI') return;
    if (op.field.check) return;
    // 🆕§5.3 `O-538` 段階4＝チアゾーン（`CHEER_ZONE`）からのアタックもここを通る。
    const cardNum = signiStackAt(my, zoneIndex)?.at(-1);
    const fieldTrashCount = cardNum ? attackFieldTrashCost(my, cardNum, battleCardMap, { defender: op, effectsMap }) : 0;
    if (cardNum && fieldTrashCount > 0) {
      if (!canPayAttackFieldTrashCost(my, cardNum, battleCardMap, { defender: op, effectsMap })) return;
      openAttackFieldTrashPayment({ zoneIndex, targetOpZone, cardNum, count: fieldTrashCount });
      return;
    }
    const handTaxCountSide = cardNum ? signiAttackBanHandDiscardCost(my, cardNum, battleCardMap, undefined, { defender: op, effectsMap }) : 0;
    if (cardNum && handTaxCountSide > 0) {
      if (my.hand.length < handTaxCountSide) return;
      openAttackHandDiscardPayment({ zoneIndex, targetOpZone, cardNum, count: handTaxCountSide });
      return;
    }
    await performSigniAttack(zoneIndex, {
      attacker: my,
      defender: op,
      attackerId: user.id,
      defenderId: isHost ? bs.guest_id : bs.host_id,
      attackerKey: isHost ? 'host_state' : 'guest_state',
      targetOpZone,
    });
  };

  const resolveAttackFieldTrashPayment = async () => {
    if (!attackFieldTrashPayment || loading) return;
    if (selectedAttackFieldTrashZones.size !== attackFieldTrashPayment.count) return;
    const pending = attackFieldTrashPayment;
    const zones = [...selectedAttackFieldTrashZones].sort((a, b) => a - b);
    closeAttackFieldTrashPayment();
    // 🆕**ルリグアタックの解除コスト**（§5.3 `O-222`）＝同じモーダルを共有し、行き先だけ分ける。
    if (pending.forLrig) {
      await performLrigAttack({
        attacker: my,
        defender: op,
        attackerId: user.id,
        attackerKey: isHost ? 'host_state' : 'guest_state',
        slot: pending.lrigSlot ?? 'center',
        attackFieldTrashZones: zones,
      });
      return;
    }
    await performSigniAttack(pending.zoneIndex, {
      attacker: my,
      defender: op,
      attackerId: user.id,
      defenderId: isHost ? bs.guest_id : bs.host_id,
      attackerKey: isHost ? 'host_state' : 'guest_state',
      targetOpZone: pending.targetOpZone, extraOpZone: pending.extraOpZone,
      attackFieldTrashZones: zones,
    });
  };

  /** 「手札をN枚捨てないかぎりアタックできない」の支払いを確定してアタックする（§6.4 O-3）。 */
  const resolveAttackHandDiscardPayment = async () => {
    if (!attackHandDiscardPayment || loading) return;
    if (selectedAttackHandDiscard.size !== attackHandDiscardPayment.count) return;
    const pending = attackHandDiscardPayment;
    const indices = [...selectedAttackHandDiscard].sort((a, b) => a - b);
    closeAttackHandDiscardPayment();
    await performSigniAttack(pending.zoneIndex, {
      attacker: my,
      defender: op,
      attackerId: user.id,
      defenderId: isHost ? bs.guest_id : bs.host_id,
      attackerKey: isHost ? 'host_state' : 'guest_state',
      targetOpZone: pending.targetOpZone, extraOpZone: pending.extraOpZone,
      attackHandDiscardIndices: indices,
    });
  };

  // G154 BURST: アタック無効化を「手札N枚捨て」で回避する／受け入れる。どちらもアタックを宣言し直す（zoneIndex=-1 はルリグアタック）。
  // 🆕2026-12-21＝受け入れたときもアタックは行われ、「アタックしたとき」の能力が発動してから無効になる（`resolveDeclaredAttackNegation`）。
  const resolveNegateEscape = async (choice: 'accept' | 'discard') => {
    if (!negateEscape || loading) return;
    if (choice === 'discard' && selectedNegateEscape.size !== negateEscape.count) return;
    const { zoneIndex, targetOpZone, extraOpZone, attackFieldTrashAlreadyPaid, attackHandDiscardAlreadyPaid, attackEnergyPicks } = negateEscape;
    const attacker = choice === 'discard' ? discardHandForAttack(my, selectedNegateEscape) : my;
    if (choice === 'discard') {
      appendBattleLogs([`手札${negateEscape.count}枚を捨ててアタックを通した：${quotedNames([...selectedNegateEscape].map(i => my.hand[i]), battleCardMap)}`]);
    }
    closeNegateEscape();
    if (zoneIndex < 0) {
      await performLrigAttack({
        attacker, defender: op, negateEscape: choice, attackEnergyPicks,
        attackerId: user.id, attackerKey: isHost ? 'host_state' : 'guest_state',
      });
    } else {
      await performSigniAttack(zoneIndex, {
        attacker, defender: op, negateEscape: choice, attackEnergyPicks,
        attackerId: user.id, defenderId: isHost ? bs.guest_id : bs.host_id,
        attackerKey: isHost ? 'host_state' : 'guest_state', targetOpZone, extraOpZone,
        attackFieldTrashAlreadyPaid, attackHandDiscardAlreadyPaid,
      });
    }
  };
  const resolveNegateEscapeDiscard = () => resolveNegateEscape('discard');
  const resolveNegateEscapeAccept = () => resolveNegateEscape('accept');

  /**
   * ルリグアタックの《無》前払いコストと可否を**1か所で**返す（§6.4 O-28）。
   *
   * ⚠**コスト軸をまとめる**＝`OPP_LRIG_ATTACK_COST`（相手フィールドの【常】）と
   *   `signi_attack_bans_this_turn` の `appliesTo:'LRIG'`（付与された「《無》×Nを支払わないかぎり
   *   アタックできない」）はどちらも同じ前払いなので、判定地点（ボタン生成）と引き落とし地点
   *   （`performLrigAttack`）が**同じ数**を見る。軸ごとに関数を分けると片方だけ見る gate ができる。
   * 🔴従来は引き落としだけがあり、**払えないときは黙って0枚払いでアタックできていた**
   *   （`my.energy.length >= cost` の else が素通り）。
   */
  const lrigAttackCostInfo = (
    my: PlayerState, op: PlayerState, lrigNum: string | null | undefined,
  ): { blocked: boolean; colorless: number; fieldTrash: number } => {
    const banCost = lrigAttackBanCost(my, lrigNum, battleCardMap, { defender: op, effectsMap });
    // 解除できない ban（「アタックできない」だけ）が掛かっている＝どれだけ払っても不可。
    if (banCost === null) return { blocked: true, colorless: 0, fieldTrash: 0 };
    const colorless = collectOppLrigAttackExtraCost(op, my, battleCardMap, effectsMap, false) + banCost.colorless;
    // 🆕**「あなたのシグニN体を場からトラッシュに置かないかぎり」**（§5.3 `O-222`・`WX24-P3-049-E1`）。
    // ⚠**払えるかどうかも同じ関数で見る**＝盤面にシグニが足りなければアタック不可
    //   （押せるのに無反応＝§6.4 `O-18` にしない）。
    const fieldTrash = banCost.fieldTrash;
    // 「手札をN枚捨てないかぎり」のルリグ版は**母集団0**（原文はいずれもシグニ）。
    // 万一生えたら支払いUIが無いので過少側（アタック不可）に倒す＝無言で無視しない。
    // §5.3 `O-371`＝《無》の前払いは `buildEnergyPayPool` を通らない＝「1以上のエナコストを支払えない」はここで見る。
    const blocked = banCost.handDiscard > 0
      || my.energy.length < colorless
      || (colorless > 0 && isEnergyPayBlocked(my, bs?.turn_phase ?? 'ATTACK_LRIG'))
      || !canPayLrigAttackFieldTrashCost(my, fieldTrash, battleCardMap);
    return { blocked, colorless, fieldTrash };
  };

  // ルリグアタックの実行（人間・CPU共通）。
  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performLrigAttack.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performLrigAttack = (p: Parameters<typeof performLrigAttackImpl>[0]) =>
    performLrigAttackImpl({ ...p, openNegateEscape,
      openAttackEnergyPayment: v => openAttackEnergyPayment({ ...v, resume: picks => { void performLrigAttack({ ...p, attackEnergyPicks: picks }); } }) }, performCtx());


  // ルリグアタック（人間プレイヤー用エントリポイント）
  const handleLrigAttack = async (slot: LrigAttackSlot = 'center') => {
    if (!isMyTurn || loading || bs.turn_phase !== 'ATTACK_LRIG') return;
    // 🆕**「シグニN体を場からトラッシュに置かないかぎりアタックできない」はどれを置くか選ばせる**
    //   （§5.3 `O-222`）＝シグニ側の `handleSigniAttack` と同じ作法で、支払いUI を先に開く。
    const lrigNumHL = lrigSlotTop(my, slot);
    const costHL = lrigAttackCostInfo(my, op, lrigNumHL);
    if (!costHL.blocked && costHL.fieldTrash > 0) {
      openAttackFieldTrashPayment({
        zoneIndex: -1, cardNum: lrigNumHL ?? '', count: costHL.fieldTrash, forLrig: true, lrigSlot: slot,
      });
      return;
    }
    await performLrigAttack({
      attacker: my,
      defender: op,
      attackerId: user.id,
      attackerKey: isHost ? 'host_state' : 'guest_state',
      slot,
    });
  };

  // 🆕§5.7 `S-5d` 第3段（2026-09-19）＝ルール処理8本の本体は `controller/ruleChecks.ts` へ逐語で移設した。
  //   🔴ここに書き戻さない＝ヘッドレスの対戦ループ（`headlessMatch.ts`）が同じ8本を回す＝二重になると片方だけ直る。
  const ruleChecks = () => makeRuleChecks(performCtx(), {
    loading, isCpuBattle, memo: ruleMemoRef.current,
    // ⚠開いている間は開き直さない（選択が白紙に戻る）。
    openRefreshEndDiscard: (n: number) => { if (pendingEndDiscard === null) openRefreshEndDiscard(n); },
    advancePhase: async () => { await doPhaseAdvanceRef.current?.(); },
  });
  const triggerPendingCrash = async () => { await ruleChecks().triggerPendingCrash(); };
  const checkAndBanishPowerZero = async () => { await ruleChecks().checkAndBanishPowerZero(); };
  const checkAndApplyContMutations = async () => { await ruleChecks().checkAndApplyContMutations(); };
  const checkDeferredRefreshRule = async () => { await ruleChecks().checkDeferredRefreshRule(); };
  const checkRefreshForcedTurnEnd = async () => { await ruleChecks().checkRefreshForcedTurnEnd(); };
  const applyLimitExcessRule = async (
    owner: PlayerState, ownerKey: PlayerStateKey, ownerId: string, zones: number[], reason: string,
  ) => { await ruleChecks().applyLimitExcessRule(owner, ownerKey, ownerId, zones, reason); };
  const checkLimitExcessRule = async () => { await ruleChecks().checkLimitExcessRule(); };

  /** `LimitExcessModal` で持ち主が選んだ1体を落とす（B/C＝1体ずつ・落としたら funnel が測り直す）。 */
  const handleLimitExcessPick = async (zoneIndex: number) => {
    if (loading) return;
    await applyLimitExcessRule(my, isHost ? 'host_state' : 'guest_state', user.id, [zoneIndex], limitExcessAsk ? limitExcessReason(limitExcessAsk) : 'リミット超過');
  };

  const handleAcceExcessPick = async (zone: number, card: string) => {
    if (loading) return;
    await ruleChecks().applyAcceExcessRule(isHost ? 'host_state' : 'guest_state', user.id, zone, card);
  };

  const handleLrigTypeClashPick = async (side: AssistSide) => {
    if (loading) return;
    await ruleChecks().applyLrigTypeClashRule(isHost ? 'host_state' : 'guest_state', [side]);
  };

  // refs を常に最新の関数インスタンスに同期（Rules of Hooks 対応）
  doPhaseAdvanceRef.current                = doPhaseAdvance;
  checkLimitExcessRef.current              = checkLimitExcessRule;
  checkRefreshTurnEndRef.current            = checkRefreshForcedTurnEnd;
  checkAttackPhaseEndRef.current            = async () => { await ruleChecks().checkAttackPhaseEnd(); };
  checkDeferredRefreshRef.current           = checkDeferredRefreshRule;
  triggerPendingCrashRef.current           = triggerPendingCrash;
  resolveStackNextRef.current              = resolveStackNext;
  checkPowerZeroBanishRef.current          = checkAndBanishPowerZero;
  checkContMutationsRef.current            = checkAndApplyContMutations;
  resolvePendingSigniBattleRef.current     = resolvePendingSigniBattle;
  resolvePendingLrigAttackRef.current      = resolvePendingLrigAttack;

  // ══════════════════════════════════════════
  // CPU AI ロジック（ターン行動）
  // ══════════════════════════════════════════

  // CPU ターン自動行動
  // 🆕§5.7 `S-5c` 第3段（2026-09-18）＝本体（1,362行）は `controller/cpuTurn.ts` へ逐語で移設。
  //   画面は材料（`performCtx()`）と、画面だけが持つもの（実行関数のラッパ＝UI コールバック込み・全カード・作戦データ・パワー0の即時処理）を渡すだけ。
  const cpuTurnAction = async () => cpuTurnActionImpl(performCtx(), {
    actions: {
      performSummonSigni, performGrow, performArts, performKeyPiece, performAssistGrow, performSpell,
      performSigniAttack, performLrigAttack, performGuardResponse, performLifeBurstResponse,
      performSigniActivated, performLrigActivated, resolvePendingSigniBattleFor, handleCutinPass,
      performKeyActivated: (a0, a1, a2, a3) => performKeyActivatedImpl(a0, a1, a2, a3, performCtx()),
    },
    allCards: cards,
    cpuPlan,
    checkPowerZeroBanish: () => checkPowerZeroBanishRef.current?.(),
    // 🆕§5.6 `C-12`＝ピース応答窓の「最新盤面の読み直し」（CPU が応答したときに窓を閉じるのに要る）。
    fetchLatest: async () => (await persist.fetchState()).data ?? null,
  });
  cpuTurnRef.current = cpuTurnAction;

  // GUARD_ALTERNATIVE_COST: エナゾーンから指定クラスのシグニをトラッシュしてガード
  const handleGuardWithEnergyAlternative = async () => {
    if (!my.field.lrig_attacked || loading) return;
    const altCost = collectGuardAlternativeCost(my, battleCardMap, effectsMap);
    if (altCost?.spec.kind !== 'energy_trash_class' && altCost?.spec.kind !== 'hand_or_energy_trash_class') return;
    const altClass = altCost.spec.signiClass;
    const energySigni = guardAlternativeClassCandidates(my, altClass, battleCardMap).energyNums;
    if (energySigni.length === 0) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const trashTarget = energySigni[0]; // 最初の該当シグニをトラッシュ
      // ON_GUARD: 代替コストによるガードも【ガード】したときに含まれる
      const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
        collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
      const attackerId = isHost ? bs.guest_id : bs.host_id;
      const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
      guardTriggers.push(...attackGuard.entries);
      const newMyState: PlayerState = {
        ...my,
        energy: my.energy.filter(cn => cn !== trashTarget),
        trash: [...my.trash, trashTarget],
        field: { ...my.field, lrig_attacked: false },
        // ⚠§5.3 `O-458`：**防御側**の「センタールリグ１体がアタックしたとき」の《ターン1回》もここで消費する
        //   （攻撃側の `actions_done` へ入れると別人の台帳に付いて制限が効かない）。
        actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
          ? [...(my.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
          : my.actions_done,
      };
      appendBattleLogs([`ガード代替コスト：エナ＜${altClass}＞（${battleCardMap.get(trashTarget)?.CardName ?? trashTarget}）をトラッシュ`]);
      const opKey = isHost ? 'guest_state' : 'host_state';
      const newOpState = attackGuard.usedOncePerTurnIds.length > 0
        ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
        : clearEndOfAttackEffects(op);
      const existingStackEG = bs.effect_stack ?? null;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
        effectStack: guardTriggers.length > 0
          ? (existingStackEG ? pushToStack(existingStackEG, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers))
          : undefined,
      }));
    } finally { setLoading(false); }
  };

  // GUARD_ALTERNATIVE_COST: 手札から指定クラスのシグニを1枚捨ててガード（エナとの2択の手札側）。
  const handleGuardWithClassHandAlternative = async () => {
    if (!my.field.lrig_attacked || loading) return;
    const altCost = collectGuardAlternativeCost(my, battleCardMap, effectsMap);
    if (altCost?.spec.kind !== 'hand_or_energy_trash_class') return;
    const candidates = guardAlternativeClassCandidates(my, altCost.spec.signiClass, battleCardMap);
    const handIndex = candidates.handIndices[0];
    if (handIndex === undefined) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const discarded = my.hand[handIndex];
      const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
        collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
      const attackerId = isHost ? bs.guest_id : bs.host_id;
      const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
      guardTriggers.push(...attackGuard.entries);
      let newMyState: PlayerState = {
        ...my,
        hand: my.hand.filter((_, i) => i !== handIndex),
        trash: [...my.trash, discarded],
        ...handDiscardHistoryRecord(my, [discarded]),
        field: { ...my.field, lrig_attacked: false },
        // ⚠§5.3 `O-458`：**防御側**の「センタールリグ１体がアタックしたとき」の《ターン1回》もここで消費する
        //   （攻撃側の `actions_done` へ入れると別人の台帳に付いて制限が効かない）。
        actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
          ? [...(my.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
          : my.actions_done,
      };
      // 🆕2026-12-06（§5.8 レベル3・公式 Q&A `WDA-F02-17`）＝代替ガードで捨てた手札も「手札を捨てた」＝誘発する。
      const guardDiscardAlt = collectRuleHandDiscardTriggers(mkTrigCtx(), [discarded], newMyState, user.id, op, attackerId, true);
      guardTriggers.push(...guardDiscardAlt.entries);
      if (guardDiscardAlt.usedLimitIds.length > 0) newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...guardDiscardAlt.usedLimitIds] };
      appendBattleLogs([`ガード代替コスト：手札の＜${altCost.spec.signiClass}＞（${battleCardMap.get(discarded)?.CardName ?? discarded}）を捨てる`]);
      const opKey = isHost ? 'guest_state' : 'host_state';
      const newOpState = attackGuard.usedOncePerTurnIds.length > 0
        ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
        : clearEndOfAttackEffects(op);
      const existingStackHG = bs.effect_stack ?? null;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
        effectStack: guardTriggers.length > 0
          ? (existingStackHG ? pushToStack(existingStackHG, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers))
          : undefined,
      }));
    } finally { setLoading(false); }
  };

  // game_guard_alt_hand: 手札N枚を捨ててガード（ガードアイコン不要の代替）
  /**
   * 🆕**§5.3 `O-230`（2026-09-04）＝【ガード】の代替コストとしての「コラボする」。**
   * `WXDi-CP01-005-E1`「あなたが【ガード】する際、《ガードアイコン》を持つカードを1枚捨てる代わりに
   *   《無》を支払い**コラボライバー1人とコラボしてもよい**。」
   * 🔴旧は `STUB{COLLAB}` の「コラボしてもよい」枝へ落ちて**原文と無関係にアシストルリグを場へ出す対話**が開いていた。
   * 🔑**コラボの実行部（`INTERNAL_DO_COLLAB`）は既にある**＝ここは「ガードの代わりに払う」入口と支払いだけ。
   * ⚠**エナの支払いは《無》＝色を問わない**ので先頭から N 枚取る（他の《無》コストと同じ規約）。
   */
  const handleGuardWithCollabAlternative = async (colorless: number, collab: number) => {
    if (!my.field.lrig_attacked || loading) return;
    const paid = payableEnergy(my, battleCardMap, 'ATTACK_LRIG').slice(0, colorless);
    if (paid.length < colorless) return;
    // 🆕§5.3 `O-292`＝コラボ＝ライバートークンを取り除く（提示側 `GuardResponseDialog` と同じ検算）。
    if ((my.liver_tokens ?? 0) < collab) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
        collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
      const attackerId = isHost ? bs.guest_id : bs.host_id;
      const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
      guardTriggers.push(...attackGuard.entries);
      // 🔴§5.3 `O-292`＝旧はここで `STUB{INTERNAL_DO_COLLAB}` をスタックへ積み、**アシストルリグを場へ出していた**。
      //   コラボはコストの支払い＝**支払いの場でトークンを減らす**（効果の解決を待たない）。
      const newMyState: PlayerState = {
        ...my,
        liver_tokens: (my.liver_tokens ?? 0) - collab,
        energy: my.energy.filter(n => !paid.includes(n)),
        trash: [...my.trash, ...paid],
        field: { ...my.field, lrig_attacked: false },
        // ⚠§5.3 `O-458`：**防御側**の「センタールリグ１体がアタックしたとき」の《ターン1回》もここで消費する
        //   （攻撃側の `actions_done` へ入れると別人の台帳に付いて制限が効かない）。
        actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
          ? [...(my.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
          : my.actions_done,
      };
      appendBattleLogs([`ガード代替：《無》×${colorless}を支払いコラボライバー${collab}人とコラボ`]);
      const opKey = isHost ? 'guest_state' : 'host_state';
      const newOpState = attackGuard.usedOncePerTurnIds.length > 0
        ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
        : clearEndOfAttackEffects(op);
      const existingStackCG = bs.effect_stack ?? null;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
        effectStack: existingStackCG ? pushToStack(existingStackCG, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers),
      }));
    } finally { setLoading(false); }
  };

  /**
   * 🆕**§5.3 `O-266`（2026-09-06）＝【ガード】の代替コスト「エナN枚＋《ガードアイコン》M枚をトラッシュ」。**
   * `WX25-P2-007-E1`「あなたが【ガード】する際、《ガードアイコン》を持つカードを1枚捨てる代わりに
   *   あなたのエナゾーンからカード1枚と《ガードアイコン》を持つカード1枚をトラッシュに置いてもよい。」
   * 🔑**`handleGuardWithHandAlternative` と払う場所が違う**＝あちらは手札だけ。ここは**エナと手札の2箇所**。
   * ⚠エナ側は**色もクラスも問わない**（原文が「カード1枚」）＝先頭から N 枚取る（他の《無》コストと同じ規約）。
   * ⚠**捨てる手札は《ガードアイコン》を持つカードに限る**（`canCardGuard`）＝ここを緩めると
   *   「どの手札でもガードできる」別カードの効果に化ける。
   */
  const handleGuardWithEnergyAndGuardCard = async () => {
    const spec = my.game_guard_alt_energy_and_guard_card;
    if (!spec || !my.field.lrig_attacked || loading) return;
    const guardIdx: number[] = [];
    my.hand.forEach((cn, i) => {
      if (guardIdx.length < spec.guardCardCount && canCardGuard(cn, my, battleCardMap, effectsMap)) guardIdx.push(i);
    });
    if (my.energy.length < spec.energyCount || guardIdx.length < spec.guardCardCount) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const paidEnergy = my.energy.slice(0, spec.energyCount);
      const idxSet = new Set(guardIdx);
      const discarded = my.hand.filter((_, i) => idxSet.has(i));
      const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
        collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
      const attackerId = isHost ? bs.guest_id : bs.host_id;
      const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
      guardTriggers.push(...attackGuard.entries);
      let newMyState: PlayerState = {
        ...my,
        energy: my.energy.slice(spec.energyCount),
        hand: my.hand.filter((_, i) => !idxSet.has(i)),
        trash: [...my.trash, ...paidEnergy, ...discarded],
        field: { ...my.field, lrig_attacked: false },
        // ⚠§5.3 `O-458`：**防御側**の「センタールリグ１体がアタックしたとき」の《ターン1回》もここで消費する
        //   （攻撃側の `actions_done` へ入れると別人の台帳に付いて制限が効かない）。
        actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
          ? [...(my.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
          : my.actions_done,
      };
      // 🆕2026-12-06（§5.8 レベル3・公式 Q&A `WDA-F02-17`）＝代替ガードで捨てた手札も「手札を捨てた」＝誘発する。
      const guardDiscardAlt = collectRuleHandDiscardTriggers(mkTrigCtx(), discarded, newMyState, user.id, op, attackerId, true);
      guardTriggers.push(...guardDiscardAlt.entries);
      if (guardDiscardAlt.usedLimitIds.length > 0) newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...guardDiscardAlt.usedLimitIds] };
      appendBattleLogs([`ガード代替：エナ${spec.energyCount}枚と《ガードアイコン》${spec.guardCardCount}枚（${discarded.map(cn => battleCardMap.get(cn)?.CardName ?? cn).join('、')}）をトラッシュ`]);
      const opKey = isHost ? 'guest_state' : 'host_state';
      const newOpState = attackGuard.usedOncePerTurnIds.length > 0
        ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
        : clearEndOfAttackEffects(op);
      const existingStackEG = bs.effect_stack ?? null;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
        effectStack: guardTriggers.length > 0
          ? (existingStackEG ? pushToStack(existingStackEG, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers))
          : undefined,
      }));
    } finally { setLoading(false); }
  };

  const handleGuardWithHandAlternative = async () => {
    if (!my.field.lrig_attacked || loading) return;
    const altN = Math.max(my.game_guard_alt_hand ?? 0, my.guard_alt_hand_until_opp_turn ?? 0);
    if (altN <= 0 || my.hand.length < altN) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      // 手札の末尾N枚を捨てる
      const discarded = my.hand.slice(-altN);
      // ON_GUARD: 代替コストによるガードも【ガード】したときに含まれる
      const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
        collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
      const attackerId = isHost ? bs.guest_id : bs.host_id;
      const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
      guardTriggers.push(...attackGuard.entries);
      let newMyState: PlayerState = {
        ...my,
        hand: my.hand.slice(0, -altN),
        trash: [...my.trash, ...discarded],
        field: { ...my.field, lrig_attacked: false },
        // ⚠§5.3 `O-458`：**防御側**の「センタールリグ１体がアタックしたとき」の《ターン1回》もここで消費する
        //   （攻撃側の `actions_done` へ入れると別人の台帳に付いて制限が効かない）。
        actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
          ? [...(my.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
          : my.actions_done,
      };
      // 🆕2026-12-06（§5.8 レベル3・公式 Q&A `WDA-F02-17`）＝代替ガードで捨てた手札も「手札を捨てた」＝誘発する。
      const guardDiscardAlt = collectRuleHandDiscardTriggers(mkTrigCtx(), discarded, newMyState, user.id, op, attackerId, true);
      guardTriggers.push(...guardDiscardAlt.entries);
      if (guardDiscardAlt.usedLimitIds.length > 0) newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...guardDiscardAlt.usedLimitIds] };
      appendBattleLogs([`ガード代替：手札${altN}枚を捨てる（${discarded.map(cn => battleCardMap.get(cn)?.CardName ?? cn).join('、')}）`]);
      const opKey = isHost ? 'guest_state' : 'host_state';
      const newOpState = attackGuard.usedOncePerTurnIds.length > 0
        ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
        : clearEndOfAttackEffects(op);
      const existingStackHG = bs.effect_stack ?? null;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
        effectStack: guardTriggers.length > 0
          ? (existingStackHG ? pushToStack(existingStackHG, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers))
          : undefined,
      }));
    } finally { setLoading(false); }
  };

  /**
   * 🆕§5.3 `O-543`＝何も捨てずに【ガード】を成立させる代替2種の共通部（`ON_GUARD` 等の誘発・攻撃側の後始末は既存の代替と同じ）。
   * `trashedFromField` は**コストとして場からトラッシュに置いた**シグニ＝場を離れた誘発は盤面差分で拾う。
   */
  const commitAltGuardNoDiscard = async (paid: PlayerState, log: string, trashedFromField?: string) => {
    const stateKey = isHost ? 'host_state' : 'guest_state';
    const { entries: guardTriggers, usedOncePerTurnIds: guardUsedIds } =
      collectSelfEventTriggers('ON_GUARD', my, op, 'ガード時');
    const attackerId = isHost ? bs.guest_id : bs.host_id;
    const attackGuard = collectLrigAttackGuardedTriggers(attackerId, op, my, user.id);
    guardTriggers.push(...attackGuard.entries);
    let newMyState: PlayerState = {
      ...paid,
      field: { ...paid.field, lrig_attacked: false },
      actions_done: guardUsedIds.length > 0 || attackGuard.usedDefenderIds.length > 0
        ? [...(paid.actions_done ?? []), ...guardUsedIds, ...attackGuard.usedDefenderIds]
        : paid.actions_done,
    };
    let newOpState: PlayerState = attackGuard.usedOncePerTurnIds.length > 0
      ? { ...clearEndOfAttackEffects(op), actions_done: [...(op.actions_done ?? []), ...attackGuard.usedOncePerTurnIds] }
      : clearEndOfAttackEffects(op);
    if (trashedFromField) {
      const bd = collectBoardDiffTriggers(isHost ? newMyState : newOpState, isHost ? newOpState : newMyState, {
        causeOwnerId: user.id, causeSourceCardNum: trashedFromField, fieldTrashCostCards: [trashedFromField],
      });
      newMyState = isHost ? bd.hostState : bd.guestState;
      newOpState = isHost ? bd.guestState : bd.hostState;
      guardTriggers.push(...bd.entries);
    }
    appendBattleLogs([log]);
    const opKey = isHost ? 'guest_state' : 'host_state';
    const existingStack = bs.effect_stack ?? null;
    await persist.commit(reduceBattle(bs, {
      type: 'WRITE_STATE', myKey: stateKey, myState: newMyState, opp: { key: opKey, state: newOpState },
      effectStack: guardTriggers.length > 0
        ? (existingStack ? pushToStack(existingStack, guardTriggers) : initStack(bs.active_user_id ?? user.id, guardTriggers))
        : undefined,
    }));
  };
  // 🆕§5.3 `O-543`（`WX26-P1-002` のリコレクト）＝「《ガードアイコン》を持つカードを捨てる代わりにこの能力を失う」。
  const handleGuardWithLoseAbility = async () => {
    if (!my.field.lrig_attacked || loading || !my.guard_alt_lose_ability_this_turn) return;
    setLoading(true);
    try {
      await commitAltGuardNoDiscard(consumeGuardAltLoseAbility(my),
        'ガード代替：《ガードアイコン》を持つカードを捨てる代わりにこの能力を失う');
    } finally { setLoading(false); }
  };
  // 🆕§5.3 `O-543`（`WX26-P1-073-E1` が付与する能力）＝「代わりにこのシグニを場からトラッシュに置く」。
  const handleGuardWithTrashSelfSigni = async (signiNum: string) => {
    if (!my.field.lrig_attacked || loading) return;
    if (!collectGuardTrashSelfSigni(my, effectsMap).includes(signiNum) || isSelfTrashBanned(battleCardMap, signiNum)) return;
    setLoading(true);
    try {
      const removed = removeFromField(signiNum, my);
      await commitAltGuardNoDiscard(settleSigniZones({ ...removed, trash: [...removed.trash, signiNum] }, battleCardMap),
        `ガード代替：${battleCardMap.get(signiNum)?.CardName ?? signiNum}を場からトラッシュに置く`, signiNum);
    } finally { setLoading(false); }
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performGuardResponse.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performGuardResponse = (a0: Parameters<typeof performGuardResponseImpl>[0], a1: Parameters<typeof performGuardResponseImpl>[1]) => performGuardResponseImpl(a0, a1, performCtx());


  // ガード応答（人間プレイヤー用エントリポイント）
  const handleGuardResponse = async (handIndex: number | null) => {
    if (loading) return;
    // 🆕🔴2026-09-18＝**自分の最後の書き込みが手元に届くまで受け付けない**（バグ報告 `4b765502` と同じ型）。
    //   `loading` は画面の状態＝1回目の commit が届く前の二度押し（ハーネスの周回・人間の素早い連打）を止められず、
    //   **古い盤面からルリグアタックのダメージをもう一度計算していた**（実測＝「ルリグアタック：ライフクロスをクラッシュ」が2行・
    //   CPU 系シナリオ `v78`／`v82` がバッチ中だけ「ターンが終わらない」）。
    if (!ownCommitsArrived(bs)) return;
    await performGuardResponse(handIndex, {
      responder: my,
      attacker: op,
      responderId: user.id,
      attackerId: isHost ? bs.guest_id : bs.host_id,
      responderKey: isHost ? 'host_state' : 'guest_state',
    });
  };

  // クラッシュされたカードが付与ライフバーストの対象か（burstFilter があればクラッシュカードが一致する必要がある）
  const matchesAllZoneBurstGrant = (
    cardNum: string,
    ownerState: PlayerState,
    includeTemporary = bs.active_user_id !== user.id,
  ): boolean => {
    return allZoneBurstGrantMatches(cardNum, ownerState, battleCardMap, effectsMap, includeTemporary);
  };
  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performLifeBurstResponse.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performLifeBurstResponse = (a0: Parameters<typeof performLifeBurstResponseImpl>[0], a1: Parameters<typeof performLifeBurstResponseImpl>[1], a2: Parameters<typeof performLifeBurstResponseImpl>[2]) => performLifeBurstResponseImpl(a0, a1, a2, performCtx());


  // ライフバースト確認（人間プレイヤー用エントリポイント）
  const handleLifeBurstResponse = async (activate: boolean, targetCardNum?: string) => {
    // ⚠解決中の効果があるうちは処理しない（`LifeBurstCheckModal` と同じ条件）＝`clearPending` が対象選択を捨てる。
    if (loading || bs?.pending_effect) return;
    await performLifeBurstResponse(activate, targetCardNum, {
      owner: my,
      opponent: op,
      ownerId: user.id,
      ownerKey: isHost ? 'host_state' : 'guest_state',
    });
  };

  // F-3 BANISH_SUBSTITUTE: 防御側（人間）が身代わりの選択肢を選ぶ。
  // optionIndex=null で「身代わりしない（通常バニッシュ）」。決定後、攻撃側のバトル解決が再入で再開する。
  const handleBanishSubstituteChoice = async (optionIndex: number | null) => {
    if (loading) return;
    const pend = my.pending_banish_substitute;
    if (!pend) return;
    const option = optionIndex != null ? (pend.options[optionIndex] ?? null) : null;
    const myKey = isHost ? 'host_state' : 'guest_state';
    const newMyState: PlayerState = {
      ...my,
      pending_banish_substitute: undefined,
      banish_substitute_choice: { victimNum: pend.victimNum, option },
    };
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: myKey, myState: newMyState }));
  };

  // 🆕2026-12-25（§5.3 `O-617`）＝パワー0以下でバニッシュされる自分のシグニの「代わりに〜してもよい」を選ぶ。決定後、ルール処理がもう一度回る。
  const handleRuleLeaveChoice = async (key: string) => {
    if (loading) return;
    const next = decideRuleLeave(my, key);
    if (next !== my) await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: isHost ? 'host_state' : 'guest_state', myState: next }));
  };

  // 🆕2026-12-22（§5.3 `O-607`）＝バトルでバニッシュされる自分のシグニの行き先を選ぶ（置換が重なった）。決定後、攻撃側のバトル解決が再入で再開する。
  const handleBanishDestinationChoice = async (dest: import('../types').BanishDestination) => {
    if (loading) return;
    const pend = my.pending_banish_destination;
    if (!pend || !pend.options.includes(dest)) return;
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: isHost ? 'host_state' : 'guest_state', myState: {
      ...my, pending_banish_destination: undefined, banish_destination_choice: { victimNum: pend.victimNum, dest },
      banish_destination_choices: { ...(my.banish_destination_choices ?? {}), [pend.victimNum]: dest },
    } }));
  };

  /**
   * 🆕§5.3 `O-414`：ダメージ置換（「代わりに〜して**もよい**」）を被害側が選ぶ。
   * `optionIndex=null` で「置換しない（ダメージをそのまま受ける）」。
   *
   * 🔑**ルリグアタックの枝はその場で再入する**＝【ガードしない】はこのクライアント自身の操作なので、
   *   state 経由の再入を待たずに `performGuardResponse` を呼び直せる（`GuardResponseDialog` は
   *   `pending_life_crash_replace` が立つ間は隠れている＝二重に【ガードしない】を押させない）。
   * ⚠**シグニアタックの枝は commit するだけ**＝解決しているのは**攻撃側のクライアント**で、
   *   `resolvePendingSigniBattle` の useEffect が state 変化で再入する（F-3 と同じ）。
   */
  const handleLifeCrashReplaceChoice = async (optionIndex: number | null, paidCards?: string[]) => {
    if (loading) return;
    const pend = my.pending_life_crash_replace;
    if (!pend) return;
    const picked = optionIndex != null ? (pend.options[optionIndex] ?? null) : null;
    // 🆕§5.3 `O-559`＝支払いのカード（画面で選んだもの）を決定に載せる。
    const option = picked && paidCards?.length ? { ...picked, paidCards } : picked;
    const myKey = isHost ? 'host_state' : 'guest_state';
    // ⚠リセットは funnel（`turnScopedState`）経由＝手書きの `: undefined` は golden `turn-scoped T2` が止める。
    const newMyState: PlayerState = { ...consumeLifeCrashReplaceDecision(my), life_crash_replace_choice: { option } };
    if (my.field.lrig_attacked) {
      // ⚠**`handleGuardResponse` と同じ引数**で呼び直す（【ガードしない】の続きだから）。
      await performGuardResponse(null, {
        responder: newMyState, attacker: op,
        responderId: user.id, attackerId: isHost ? bs.guest_id : bs.host_id,
        responderKey: myKey,
      });
      return;
    }
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey, myState: newMyState }));
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performSigniActivated.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performSigniActivated = (a0: Parameters<typeof performSigniActivatedImpl>[0], a1: Parameters<typeof performSigniActivatedImpl>[1], a2: Parameters<typeof performSigniActivatedImpl>[2], a3: Parameters<typeof performSigniActivatedImpl>[3]) => performSigniActivatedImpl(a0, a1, a2, a3, actCtx());


  /** 人間UI（`SigniActivatedModal`）から呼ぶ薄いラッパー。判定・実行の本体は `performSigniActivated`。 */
  const executeSigniActivated = async (cardNum: string, effect: import('../types/effects').CardEffect, costIndices: Set<number>, discardCostIndices: Set<number>, useKeySub = false, discardVarIndices?: Set<number>, energyTrashIndices: Set<number> = new Set(), trashExileIndices: Set<number> = new Set(), fieldTrashZones: Set<number> = new Set(), beatZones: Set<number> = new Set(), underTrashKeys: Set<string> = new Set(), virusZones: number[] = [], charmPicks?: string[], accePicks?: string[], exceedPicks?: string[], lrigDownPicks?: string[], fieldDownPicks?: string[]) => {
    if (loading) return;
    closeSigniActivated();
    setKeySubstituteEnabled(false);
    await performSigniActivated(cardNum, effect, {
      costIndices, discardCostIndices, useKeySub, discardVarIndices, energyTrashIndices,
      trashExileIndices, fieldTrashZones, beatZones, underTrashKeys, virusZones, charmPicks, accePicks, exceedPicks, lrigDownPicks, fieldDownPicks,
      charmTrashVarCount: signiActCharmTrashVar,
    }, {
      actor: my, opponent: op,
      actorId: user.id, opponentId: isHost ? bs.guest_id : bs.host_id,
      actorKey: isHost ? 'host_state' : 'guest_state',
      energyPayPool: myEnergyPayPool,
      energyTrashSubInfo: myEnergyTrashSubInfo,
    });
  };

  // エナゾーンのACTIVATED能力（アクセカード）を発動
  const executeEnergyActivated = async (
    cardNum: string,
    effect: import('../types/effects').CardEffect,
    costIndices: Set<number>,
  ) => {
    if (loading) return;
    setLoading(true);
    closeEnergyActivated();
    try {
      // アクセカードがエナから取り除かれるのはATTACH_ACCE実行時（effectExecutor側）
      // コストのみ先払い（緑×0の場合は何も消費しない）
      const enaActPay = planEnergyPayment(my, myEnergyPayPool, costIndices);
      const paidNums = enaActPay.paidNums;
      const paid: PlayerState = enaActPay.applyTo({
        ...my,
        trash: [...my.trash, ...paidNums],
        actions_done: [...(my.actions_done ?? []), usageIdOf(effect)],
      });
      const cardName = battleCardMap.get(cardNum)?.CardName ?? cardNum;
      const entry: StackEntry = {
        id: generateUUID(),
        playerId: user.id,
        cardNum,
        effectId: effect.effectId,
        label: `${cardName}【起】アクセ`,
        effect,
      };
      const turnPlayerId = bs.active_user_id ?? user.id;
      const existingStack = bs?.effect_stack ?? null;
      const newStack = existingStack
        ? pushToStack(existingStack, [entry])
        : initStack(turnPlayerId, [entry]);
      const stateKey = isHost ? 'host_state' : 'guest_state';
      await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: paid, effectStack: newStack, clearPending: true }));
    } finally {
      setLoading(false);
    }
  };

  // v0.277: 手札から自身を捨てて発動する【起】効果を実行
  /**
   * 🆕§5.7 `S-7`＝場以外の【起】の**行為者**（CPU も人間と同じ実行関数で撃つ）。省略時は人間（自分）＝従来と同一。
   * ⚠`performSigniActivated` の `p` と同じ形（行為者・相手・ID・state キー・エナ支払い元）。
   */
  const humanOffFieldActor = (): OffFieldActor => ({
    actor: my, opponent: op, actorId: user.id, opponentId: (isHost ? bs.guest_id : bs.host_id) ?? '',
    actorKey: isHost ? 'host_state' : 'guest_state', energyPayPool: myEnergyPayPool,
  });
  // 🆕§5.7 `S-5c` 第3段＝本体は `controller/offFieldActivateExec.ts`（I/O 注入）。ここは行為者と UI を渡すだけ。
  const executeHandActivated = async (
    cardNum: string, handIndex: number, effect: import('../types/effects').CardEffect,
    selections: HandActivateSelections, actorCtx?: OffFieldActor,
  ) => {
    if (!actorCtx && loading) return;
    await executeHandActivatedImpl(cardNum, handIndex, effect, selections,
      actorCtx ?? humanOffFieldActor(), actCtx(), actorCtx ? undefined : { close: closeHandActivated });
  };


  // 🆕§5.7 `S-5c` 第3段＝本体は `controller/offFieldActivateExec.ts`（I/O 注入）。
  const executeTrashActivated = async (
    cardNum: string, effect: import('../types/effects').CardEffect, costIndices: Set<number>,
    discardIndices: Set<number> = new Set(), exceedIndices: Set<number> = new Set(),
    trashExileIndices: Set<number> = new Set(), actorCtx?: OffFieldActor, virusZones?: number[], lrigDownPicks?: string[],
  ) => {
    if (!actorCtx && loading) return;
    await executeTrashActivatedImpl(cardNum, effect, costIndices, discardIndices, exceedIndices, trashExileIndices,
      actorCtx ?? humanOffFieldActor(), actCtx(), actorCtx ? undefined : { close: closeTrashActivated, virusZones, lrigDownPicks });
  };


  // v0.278: WX25-P2-001 付与【起】 ガードシグニ捨て→ルリグバリア
  const executeGuardBarrierAct = async (handIndex: number) => {
    if (loading) return;
    setLoading(true);
    closeGuardBarrierAct();
    try {
      const cardNum = my.hand[handIndex];
      const newHand = my.hand.filter((_, i) => i !== handIndex);
      const fzGBA = addBarrierTokens(my.field.free_zone, LRIG_BARRIER_CARD, 1, op);
      const paid: PlayerState = {
        ...my,
        hand: newHand,
        trash: [...my.trash, cardNum],
        ...handDiscardHistoryRecord(my, [cardNum]),
        field: { ...my.field, free_zone: fzGBA },
        actions_done: [...(my.actions_done ?? []), 'GUARD_BARRIER_ACT'],
      };
      const cardName = battleCardMap.get(cardNum)?.CardName ?? cardNum;
      appendBattleLogs([`【起】ガードシグニ（${cardName}）を捨て→ルリグバリア+1（計${countBarrierTokens(fzGBA, LRIG_BARRIER_CARD)}）`]);
      const stateKey = isHost ? 'host_state' : 'guest_state';
      await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: paid }));
    } finally {
      setLoading(false);
    }
  };

  // ON_ACCE トリガー: ATTACH_ACCE 完了後に自フィールドのシグニの ON_ACCE AUTO効果を発火
  // ⚠triggerScope で主語を絞る（既定 self）＝「**この**シグニに【アクセ】が付いたとき」（WXK05-066/067 等）は
  //   アクセが付いた当のシグニ（acceHostCardNum）でのみ発火する。従来は場の全シグニを無条件に走査していたため、
  //   別のシグニにアクセを付けただけで発火する過剰発火だった。'any_ally'/'any'＝「**あなたの**シグニ1体に
  //   【アクセ】が付いたとき」（WXK04-051/WXK05-064）は従来どおり自フィールド全体が反応する。
  const checkAndFireOnAcceTriggersForOwner = async (state: PlayerState, acceHostCardNum: string) => {
    // 🆕2026-10-21＝集め方は CPU と同じ1本（`controller/acceTriggers.ts`）。
    const { entries: triggerEntries, usedIds: usedOncePerTurnIdsAcce } = collectOnAcceTriggers({
      state, op, acceHostCardNum, ownerId: user.id, effectsMap, cardMap: battleCardMap, turnPhase: bs.turn_phase, effectivePowers,
      isOwnerTurn: bs.active_user_id === user.id,
    });
    if (triggerEntries.length === 0) return;
    const stateToWrite = usedOncePerTurnIdsAcce.length > 0
      ? { ...state, actions_done: [...(state.actions_done ?? []), ...usedOncePerTurnIdsAcce] }
      : state;
    const stateKey = isHost ? 'host_state' : 'guest_state';
    const curStack = bs?.effect_stack ?? null;
    const turnPlayerId = bs.active_user_id ?? user.id;
    const newStack = curStack
      ? pushToStack(curStack, triggerEntries)
      : initStack(turnPlayerId, triggerEntries);
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: stateToWrite, effectStack: newStack }));
  };

  // シグニ出現時コスト付き【出】効果：発動
  // コスト付き任意【出】の連鎖: 残り効果があれば次のモーダルへ、なければDBに確定書き込み
  const finishOrChainSigniOnPlayCost = async (
    cardNum: string,
    placedState: PlayerState,
    entries: StackEntry[],
    remaining: import('../types/effects').CardEffect[] | undefined,
    placedZone?: number,
  ) => {
    if (remaining && remaining.length > 0) {
      setPendingSigniOnPlayCost({
        cardNum,
        costEffect: remaining[0],
        placedState,
        mandatoryEntries: entries,
        remainingCostEffects: remaining.slice(1),
        placedZone,
      });
      return;
    }
    const stateKey = isHost ? 'host_state' : 'guest_state';
    if (entries.length === 0) {
      await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: placedState }));
      return;
    }
    const turnPlayerId = bs.active_user_id ?? user.id;
    const existingStack = bs?.effect_stack ?? null;
    const newStack = existingStack
      ? pushToStack(existingStack, entries)
      : initStack(turnPlayerId, entries);
    await actIo.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: placedState, effectStack: newStack, clearPending: true }));
  };

  const executeSigniOnPlayCost = async (
    cardNum: string,
    costEffect: import('../types/effects').CardEffect,
    costIndices: Set<number>,
    discardIndices: Set<number>,
    placedState: PlayerState,
    mandatoryEntries: StackEntry[],
    energyTrashIndices: Set<number> = new Set(),
    remainingCostEffects?: import('../types/effects').CardEffect[],
    fieldTrashZones: Set<number> = new Set(),
    placedZone?: number,
    beatZones: Set<number> = new Set(),
    exceedIndices: Set<number> = new Set(),
    underTrashKeys: Set<string> = new Set(),
    virusZones: number[] = [],
    charmPicks: string[] = [],
    lrigDownPicks: string[] = [],
  ) => {
    if (loading) return;
    setLoading(true);
    closeSigniOnPlayCost();
    try {
      // 支払いの計算（払った後の盤面・ログ・捨てた札・相手の盤面）＝`battle/cost/onPlayCostPayment.ts`（純関数）。
      const pay = payOnPlayCost({
        cardNum, costEffect, placedState, placedZone, my, myEnergyPayPool, energyPayCtx, op, battleCardMap, effectivePowers,
        sel: {
          costIndices, discardIndices, energyTrashIndices, fieldTrashZones, beatZones, exceedIndices, underTrashKeys,
          virusZones, charmPicks, lrigDownPicks, signiOnPlayCharmTrashVar, selectedSigniOnPlayTrashToDeck, selectedSigniOnPlayArtsTrash,
        },
        // 🆕2026-12-06（§5.8 `WX05-022`）＝手札に加えられない間は「ライフクロスを手札に加える」コストを払えない。
        handGainBlocked: isHandGainBlockedForCost({ my: placedState, op, isMyTurn: bs.active_user_id === user.id,
          phase: bs.turn_phase ?? undefined, cardMap: battleCardMap, effectsMap }),
      });
      if (!pay) return;
      let paid = pay.paid;
      const { payLogs, discardNums, coinCostOPC } = pay;
      if (pay.opState) {
        const oppKey = isHost ? 'guest_state' : 'host_state';
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: oppKey, myState: pay.opState }));
      }
      const namedPayLogs = costLogLines(placedState, pay.paid, payLogs, battleCardMap);
      if (namedPayLogs.length > 0) appendBattleLogs(namedPayLogs);
      const cName = battleCardMap.get(cardNum)?.CardName ?? cardNum;
      const costEntry: StackEntry = {
        id: generateUUID(),
        playerId: user.id,
        cardNum,
        effectId: costEffect.effectId,
        label: `${cName} の【出】効果`,
        effect: costEffect,
      };
      const allEntries = [...mandatoryEntries, costEntry];
      // ON_DISCARDED_AS_COST / ON_HAND_DISCARDED: 【出】コストで手札を捨てた場合のトリガー
      if (discardNums.length > 0) {
        const { entries: hdEntries, usedLimitIds } = collectHandDiscardTriggers(
          discardNums, paid, user.id, true,
          user.id === bs.host_id ? bs.guest_state : bs.host_state, user.id === bs.host_id ? bs.guest_id : bs.host_id, cardNum, undefined, undefined);
        allEntries.push(...hdEntries);
        if (usedLimitIds.length > 0) {
          paid = { ...paid, actions_done: [...(paid.actions_done ?? []), ...usedLimitIds] };
        }
      }
      // ON_COIN_PAID（C1 配線・シグニ【出】《コイン》）: コインを支払った場合に反応【自】を積む。
      if (coinCostOPC > 0) {
        const opcCoin = collectCoinPaidTriggers(user.id, paid, user.id === bs.host_id ? bs.guest_state : bs.host_state);
        allEntries.push(...opcCoin.entries);
        paid = applyCoinPaidUsed(paid, opcCoin); // 《ターン1回/2回》消化を永続化（続き106）
      }
      // ON_EXCEED_COST＝【出】のコストで払ったエクシード（`exceedCostTriggers.ts`＝全入口で同じ関数）。
      const opcExceed = collectExceedCostTriggers({ effectsMap, cardMap: battleCardMap }, user.id, bs.active_user_id === user.id,
        exceedPaidCardsOf(placedState, paid), paid, user.id === bs.host_id ? bs.guest_state : bs.host_state);
      allEntries.push(...opcExceed.entries);
      paid = applyExceedCostUsed(paid, opcExceed);
      // コストで場を離れた・ダウンした・エナに置いた等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。
      const opcOpp = pay.opState ?? (isHost ? bs.guest_state : bs.host_state);
      const opcBoard = withCostBoardTriggers(mkTrigCtx(), { before: placedState, paid, opponent: opcOpp, actorId: user.id });
      allEntries.push(...opcBoard.entries);
      paid = opcBoard.paid;
      if (opcBoard.opponent !== opcOpp) {
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: isHost ? 'guest_state' : 'host_state', myState: opcBoard.opponent }));
      }
      // このコストで誘発した【自】は、この【出】を最後まで処理してから（公式FAQ `WXK09-038`）。
      const paidAt = allEntries.indexOf(costEntry);
      await finishOrChainSigniOnPlayCost(cardNum, paid, allEntries.map((e, i) => i > paidAt ? { ...e, afterEntryId: costEntry.id } : e), remainingCostEffects, placedZone);
    } finally {
      setLoading(false);
    }
  };

  // シグニ出現時コスト付き【出】効果：スキップ（召喚はコミット）
  const skipSigniOnPlayCost = async (
    cardNum: string,
    placedState: PlayerState,
    mandatoryEntries: StackEntry[],
    remainingCostEffects?: import('../types/effects').CardEffect[],
    placedZone?: number,
  ) => {
    if (loading) return;
    setLoading(true);
    closeSigniOnPlayCost();
    try {
      await finishOrChainSigniOnPlayCost(cardNum, placedState, mandatoryEntries, remainingCostEffects, placedZone);
    } finally {
      setLoading(false);
    }
  };

  // 🆕§5.7 `S-5c` 第2段＝本体は `controller/performLrigActivated.ts`（I/O 注入）。ここは材料を渡すだけ。
  const performLrigActivated = (a0: Parameters<typeof performLrigActivatedImpl>[0], a1: Parameters<typeof performLrigActivatedImpl>[1], a2: Parameters<typeof performLrigActivatedImpl>[2]) => performLrigActivatedImpl(a0, a1, a2, actCtx());


  /** 人間UI（`LrigGrantedModal`）から呼ぶ薄いラッパー。本体は `performLrigActivated`。 */
  const executeLrigGranted = async (effect: import('../types/effects').CardEffect, costIndices: Set<number>, handDiscardIndices: Set<number> = new Set(), energyTrashIndices: Set<number> = new Set(), trashExileIndices: Set<number> = new Set(), fieldBanishZones: Set<number> = new Set(), exceedIndices: Set<number> = new Set(), trashArtsNums: string[] = [], virusZones: number[] = [], picks: { charmPicks?: string[]; trapPicks?: string[]; beatZones?: number[]; exileLrigPicks?: string[]; lrigDownPicks?: string[]; fieldDownPicks?: string[] } = {}) => {
    if (loading) return;
    closeLrigGranted();
    // 🆕§5.7 `S-31` ② 第4段＝`trashArtsNums`（ルリグデッキから徴収するアーツ）も実行へ渡す。
    await performLrigActivated(effect, { costIndices, handDiscardIndices, energyTrashIndices, trashExileIndices, fieldBanishZones, exceedIndices, trashArtsNums, virusZones, ...picks }, {
      actor: my, opponent: op,
      actorId: user.id, actorKey: isHost ? 'host_state' : 'guest_state',
      energyPayPool: myEnergyPayPool,
    });
  };

  // シグニゾーンのカードアクション（エナチャージ / 起動 / アタック）
  // 場のシグニ・ルリグ・キー・アシストの操作一覧＝本体は `battle/ui/cardActions.ts`（純関数）。
  const fieldActionCtx: FieldActionCtx = { loading, isMyTurn, bs, my, op, battleCardMap, effectsMap, effectivePowers, myEnergyPayPool, contBlocked, dynamicKeywords, grantedMyLrigEffects, isActionBlocked, lrigAttackCostInfo, getAssistGrowCandidates };
  const fieldActionHandlers: FieldActionHandlers = { handleEnergyChargeFromSigni, handleFlipAttack, handleLrigAttack, handleSigniAttack, handleSigniSideAttack, openCheerAttackTarget: () => setCheerAttackPicking(true), openAssistActivated, openAssistGrow, openGuardBarrierAct, openKeyActivated, openLrigGranted, openSigniActivated };
  const getMySigniZoneActions = (rawZoneIdx: number): CardAction[] => signiZoneActions(fieldActionCtx, fieldActionHandlers, rawZoneIdx);

  // ルリグゾーンのカードアクション（ルリグアタック）
  const getMyLrigFieldActions = (): CardAction[] => lrigFieldActions(fieldActionCtx, fieldActionHandlers);

  // ── キーピース フィールドアクション ──
  const getKeyPieceActions = (): CardAction[] => keyPieceActions(fieldActionCtx, fieldActionHandlers);

  // ── アシストルリグ フィールドアクション ──
  const getAssistActions = (side: 'l' | 'r'): CardAction[] => assistActions(fieldActionCtx, fieldActionHandlers, side);

  // フリーゾーン（チアゾーン・バリアトークン）のカードアクション。
  // 🔴2026-09-28 バグ報告 f51afd57＝旧はここに「手札に戻す／トラッシュへ」の手動操作があり、
  //   チアガールをルールに無い方法で動かせた。チアゾーンのシグニは効果・ルール処理でしか動かない。
  //   🆕§5.3 `O-538` 段階2＝チアゾーンのシグニは【起】を出す（シグニゾーンと同じ関数＝`CHEER_ZONE`）。
  const getMyFreeZoneActions = (cardNum: string): CardAction[] =>
    cheerCardOf(my) === cardNum ? getMySigniZoneActions(CHEER_ZONE) : [];

  // 勝敗確定後の終了確認（両者が押したらルーム削除）
  const handleEndAck = async () => {
    if (loading || !bs) return;
    endAckedRef.current = true;
    setLoading(true);
    // 🔴CPU 戦は **CPU の分も同時に押す**（2026-09-17・ユーザー報告「CPU が対戦終了を押さず、ずっと終了待機中」）。
    //   CPU の確認は決着の瞬間に1回だけ書かれる＝その書き込みが失敗すると再試行されず、人間は永久に待っていた
    //   （実機 `cpuAckWriteLostStillEnds` で再現＝書き込みを1回落とすだけで止まる）。CPU の確認を待つ意味は無い。
    await persist.commit(reduceBattle(bs, { type: 'ACK_END', isHost, cpuBattle: isCpuBattle }));
    // 最新状態を取得して両者が押したか確認
    const { data } = await supabase
      .from('battle_states')
      .select('host_end_ack, guest_end_ack')
      .eq('room_id', roomId)
      .single();
    if (data?.host_end_ack && data?.guest_end_ack) {
      leavingRef.current = true;
      await persist.remove();
      await supabase.from('rooms').delete().eq('id', roomId);
      onBack();
      return;
    }
    setLoading(false);
  };

  // 対戦終了（ルーム削除）
  const handleEnd = async () => {
    leavingRef.current = true;
    setLoading(true);
    await persist.remove();
    await supabase.from('rooms').delete().eq('id', roomId);
    setLoading(false);
    setShowEndConfirm(false);
    onBack();
  };


  // 🆕2026-12-15＝デバッグ対戦の盤面操作（自分の状態だけを書き換える）。
  const handleDebugAction = async (id: DebugActionId, pick?: string, declaredCardNum?: string) => {
    if (!bs || loading) return;
    const r = applyDebugAction(my, id, {
      pick, declaredCardNum,
      newInstanceId: declaredCardNum ? debugInstanceId(declaredCardNum, isHost, Date.now()) : undefined,
      nameOf: c => battleCardMap.get(c)?.CardName ?? cards.find(x => x.CardNum === getCardNum(c))?.CardName ?? getCardNum(c),
    });
    if (!r) return;
    setLoading(true);
    try {
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: isHost ? 'host_state' : 'guest_state', myState: r.state }));
      appendBattleLogs([`[デバッグ] ${r.log}`]);
    } finally {
      setLoading(false);
    }
  };

  const modalCtx: BattleModalCtx = { bs, user, my, op, isMyTurn, loading, battleCards, battleCardMap, effectsMap, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, activeCostMods, myEnergyExtraColors, myEnergyPayPool, myEnergyTrashSubInfo, myWholeEnergySubstitutes, myLrigNameAliases, myArtsThresholdReductions, isActionBlocked, specificCardCostReductions, myArtsPayerCtx };

  return (
    <OffFieldMarksContext.Provider value={offFieldMarks}>
    <div style={{ height: '100vh', backgroundColor: C.bgApp, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>

      {/* 勝敗確定ポップアップ */}
      <FinishedPopup ctx={modalCtx} isHost={isHost} handleEndAck={handleEndAck} />

      {/* 終了確認モーダル */}
      <EndConfirmModal ctx={modalCtx} showEndConfirm={showEndConfirm} setShowEndConfirm={setShowEndConfirm} handleEnd={handleEnd}
        // 🆕2026-12-16＝デバッグ対戦は「終了」から 1P・2P の並べ方（縦／横）を切り替える（並べているのは親の画面）。
        layoutToggle={debugMode ? () => { setShowEndConfirm(false); debugLayoutToggle(); } : undefined}
        cpuDeck={cpuReportDeck}
        onRescue={() => setShowRescue(true)}
        rewind={rewindAvailable ? {
          logCount: rewindLogCount(bs?.game_logs ?? []),
          resolve: (input) => resolveRewindTarget(bs?.game_logs ?? [], input),
          request: requestRewind,
          needsConsent: !isCpuBattle,
        } : undefined} />

      {/* 「手を戻す」の同意（相手から来た申請）／待機（自分が出した申請） */}
      <RewindConsentDialog req={shouldAskRewindConsent(rewindReq, user.id) ? rewindReq : null}
        rescueLines={rewindReq?.rescue && rescueConsentLines(rewindReq.rescue, battleCardMap)}
        busy={rewindBusy} onAccept={rewindReq?.rescue ? acceptRescue : acceptRewind} onDecline={declineRewind} />
      <RewindWaitDialog req={(rewindReq && rewindReq.by === user.id && (isMyRewindPending(rewindReq, user.id) || rewindReq.status === 'DECLINED')) ? rewindReq : null}
        rescueLines={rewindReq?.rescue?.map(o => rescueOpText(o, battleCardMap))}
        onCancel={cancelRescue} />
      {rewindReq?.rescue && rewindReq.status === 'ACCEPTED' && <RescueProgress rest={rewindReq.rescue.length} onStop={rewindReq.by === user.id ? cancelRescue : undefined} />}

      {/* グロウ選択モーダル */}
      <GrowModal ctx={modalCtx} showGrowModal={showGrowModal} setShowGrowModal={setShowGrowModal} pendingGrowCard={pendingGrowCard} setPendingGrowCard={setPendingGrowCard} selectedGrowCost={selectedGrowCost} setSelectedGrowCost={setSelectedGrowCost} freeGrowFilter={freeGrowFilter} setFreeGrowFilter={setFreeGrowFilter} growCandidates={growCandidates} currentLrigLevel={currentLrigLevel} executeGrow={executeGrow} toggleGrowCostCard={toggleGrowCost} growPayDiscard={growPayDiscard} toggleGrowPayDiscard={toggleGrowPayDiscard} />

      {/* アーツ使用モーダル */}
      <ArtsModal ctx={modalCtx} pendingArtsFromOppLrigTrash={pendingArtsFromOppLrigTrash} showArtsModal={showArtsModal} setShowArtsModal={setShowArtsModal} pendingArtsCard={pendingArtsCard} setPendingArtsCard={setPendingArtsCard} selectedArtsCost={selectedArtsCost} setSelectedArtsCost={setSelectedArtsCost} selectedArtsDiscard={selectedArtsDiscard} setSelectedArtsDiscard={setSelectedArtsDiscard} selectedArtsUseCostPay={selectedArtsUseCostPay} setSelectedArtsUseCostPay={setSelectedArtsUseCostPay} selectedArtsEncoreUnder={selectedArtsEncoreUnder} setSelectedArtsEncoreUnder={setSelectedArtsEncoreUnder} declaredArtsChooseCount={declaredArtsChooseCount} setDeclaredArtsChooseCount={setDeclaredArtsChooseCount} betAmount={betAmount} setBetAmount={setBetAmount} isBoosting={isBoosting} setIsBoosting={setIsBoosting} isEncore={isEncore} setIsEncore={setIsEncore} keySubstituteEnabled={keySubstituteEnabled} setKeySubstituteEnabled={setKeySubstituteEnabled} executeArts={executeArts} toggleArtsCostCard={toggleArtsCost} />

      {/* スペル発動コスト選択 */}
      <SpellCastModal ctx={modalCtx} pendingSpellCast={pendingSpellCast} setPendingSpellCast={setPendingSpellCast} selectedSpellCost={selectedSpellCost} setSelectedSpellCost={setSelectedSpellCost} selectedSpellDiscard={selectedSpellDiscard} setSelectedSpellDiscard={setSelectedSpellDiscard} selectedSpellUseCostPay={selectedSpellUseCostPay} setSelectedSpellUseCostPay={setSelectedSpellUseCostPay} betAmount={betAmount} setBetAmount={setBetAmount} toggleSpellCostCard={toggleSpellCost} castSpell={castSpell} />

      {/* v0.277: 手札から発動する【起】コスト選択 */}
      <HandActivatedModal ctx={modalCtx} pendingHandActivated={pendingHandActivated} setPendingHandActivated={setPendingHandActivated} selectedHandActivatedCost={selectedHandActivatedCost} setSelectedHandActivatedCost={setSelectedHandActivatedCost} executeHandActivated={executeHandActivated} />

      {/* トラッシュ自己起動【起】（「このシグニをトラッシュから場に出す」等）のエナコスト支払い */}
      <TrashActivatedModal ctx={modalCtx} pendingTrashActivated={pendingTrashActivated} setPendingTrashActivated={setPendingTrashActivated} selectedTrashActivatedCost={selectedTrashActivatedCost} setSelectedTrashActivatedCost={setSelectedTrashActivatedCost} selectedTrashActivatedDiscard={selectedTrashActivatedDiscard} setSelectedTrashActivatedDiscard={setSelectedTrashActivatedDiscard} selectedTrashActivatedExceed={selectedTrashActivatedExceed} setSelectedTrashActivatedExceed={setSelectedTrashActivatedExceed} selectedTrashActivatedTrashExile={selectedTrashActivatedTrashExile} setSelectedTrashActivatedTrashExile={setSelectedTrashActivatedTrashExile} executeTrashActivated={(cn, eff, cost, discard, exceed, exile, virusZones, lrigDownPicks) => executeTrashActivated(cn, eff, cost, discard, exceed, exile, undefined, virusZones, lrigDownPicks)} />

      {/* v0.278: WX25-P2-001 付与【起】 ガードシグニ捨て→ルリグバリア */}
      <GuardBarrierActModal ctx={modalCtx} pendingGuardBarrierAct={pendingGuardBarrierAct} setPendingGuardBarrierAct={setPendingGuardBarrierAct} selectedBarrierGuardCard={selectedBarrierGuardCard} setSelectedBarrierGuardCard={setSelectedBarrierGuardCard} executeGuardBarrierAct={executeGuardBarrierAct} />

      {/* G154 BURST: アタック無効化の「手札N枚捨て」回避モーダル */}
      <NegateEscapeModal ctx={modalCtx} negateEscape={negateEscape} selectedNegateEscape={selectedNegateEscape} setSelectedNegateEscape={setSelectedNegateEscape} resolveNegateEscapeDiscard={resolveNegateEscapeDiscard} resolveNegateEscapeAccept={resolveNegateEscapeAccept} />

      {/* チアゾーンのシグニのアタック先（相手のシグニゾーンを1つ選ぶ） */}
      {cheerAttackPicking && isMyTurn && bs.turn_phase === 'ATTACK_SIGNI' && my.field.cheer && (
        <CheerAttackTargetModal attacker={my.field.cheer} targets={cheerAttackTargets(op, battleCardMap)} cardMap={battleCardMap}
          powers={effectivePowers} loading={loading} onCancel={() => setCheerAttackPicking(false)}
          onAttack={zone => { setCheerAttackPicking(false); void handleSigniSideAttack(CHEER_ZONE, zone); }} />
      )}

      {/* 解除コストつきアタック制限：「他のシグニ」を選んで場からトラッシュ */}
      <AttackFieldTrashCostModal ctx={modalCtx} payment={attackFieldTrashPayment}
        selectedZones={selectedAttackFieldTrashZones} setSelectedZones={setSelectedAttackFieldTrashZones}
        onPay={resolveAttackFieldTrashPayment} onCancel={closeAttackFieldTrashPayment} />

      {/* 解除コストつきアタック制限（手札版・§6.4 O-3）：「手札をN枚捨てないかぎりアタックできない」 */}
      <AttackHandDiscardCostModal ctx={modalCtx} payment={attackHandDiscardPayment}
        selected={selectedAttackHandDiscard} setSelected={setSelectedAttackHandDiscard}
        onPay={resolveAttackHandDiscardPayment} onCancel={closeAttackHandDiscardPayment} />

      {/* アタックの《無》コスト：どのエナで払うかを選ぶ（エナが必要数より多いとき） */}
      <AttackEnergyCostModal ctx={modalCtx} payment={attackEnergyPayment} onCancel={closeAttackEnergyPayment}
        onPay={picks => { const resume = attackEnergyPayment?.resume; closeAttackEnergyPayment(); resume?.(picks); }} />

      {/* スペルカットイン カード拡大＋スペル発動待機中（発動側） */}
      <SpellCutinOverlays ctx={modalCtx} />

      {/* スペルカットインポップアップ（相手のスペル発動中に表示） */}
      <CutinModal ctx={modalCtx} isEncore={isEncore} setIsEncore={setIsEncore} pendingCutinCard={pendingCutinCard} setPendingCutinCard={setPendingCutinCard} selectedCutinCost={selectedCutinCost} setSelectedCutinCost={setSelectedCutinCost} selectedCutinExceed={selectedCutinExceed} setSelectedCutinExceed={setSelectedCutinExceed} selectedCutinUnderTrash={selectedCutinUnderTrash} setSelectedCutinUnderTrash={setSelectedCutinUnderTrash} cutinBetAmount={cutinBetAmount} setCutinBetAmount={setCutinBetAmount} cutinCandidates={cutinCandidates} handleCutinPass={handleCutinPass} handleCutinUse={handleCutinUse} handleResonaCutinSelect={candidate => {
        if (candidate.kind !== 'resona') return;
        setPendingCutinCard(null);
        setSelectedResonaPayment([]);
        setPendingResonaSummon(candidate.resona);
      }} toggleCutinCostCard={toggleCutinCost} />

      {/* フェイズ進行の小型確認ダイアログ群（エナチャージ/グロウ/UPKEEP/シグニアタック/強制攻撃警告/リムーブ封じ/ルリグアタック） */}
      <PhaseConfirmDialogs ctx={modalCtx} showEnergySkipConfirm={showEnergySkipConfirm} setShowEnergySkipConfirm={setShowEnergySkipConfirm} showGrowSkipConfirm={showGrowSkipConfirm} setShowGrowSkipConfirm={setShowGrowSkipConfirm} showMainSkipConfirm={showMainSkipConfirm} setShowMainSkipConfirm={setShowMainSkipConfirm} showUpkeepPayConfirm={showUpkeepPayConfirm} showSigniAttackSkipConfirm={showSigniAttackSkipConfirm} setShowSigniAttackSkipConfirm={setShowSigniAttackSkipConfirm} showMustAttackWarning={showMustAttackWarning} setShowMustAttackWarning={setShowMustAttackWarning} showRemoveBlockedWarn={showRemoveBlockedWarn} setShowRemoveBlockedWarn={setShowRemoveBlockedWarn} showLrigAttackSkipConfirm={showLrigAttackSkipConfirm} setShowLrigAttackSkipConfirm={setShowLrigAttackSkipConfirm} growCandidates={growCandidates} doPhaseAdvance={doPhaseAdvance} handleUpkeepPay={handleUpkeepPay} handleUpkeepDecline={handleUpkeepDecline} />

      {/* エンドフェイズ：手札上限超過時の捨て選択 */}
      <EndDiscardModal ctx={modalCtx} pendingEndDiscard={pendingEndDiscard} selectedEndDiscard={selectedEndDiscard} setSelectedEndDiscard={setSelectedEndDiscard} confirmEndDiscard={confirmEndDiscard} />

      {/* F-3 身代わりバニッシュ選択（防御側＝自分のシグニがバニッシュされる場合の任意置換） */}
      <BanishSubstituteModal ctx={modalCtx} handleBanishSubstituteChoice={handleBanishSubstituteChoice} />
      <BanishDestinationModal ctx={modalCtx} handleBanishDestinationChoice={handleBanishDestinationChoice} />
      <RuleLeaveModal ctx={modalCtx} onDecide={handleRuleLeaveChoice} />
      <LifeCrashReplaceModal ctx={modalCtx} handleLifeCrashReplaceChoice={handleLifeCrashReplaceChoice} />

      {/* ライフバースト確認＋カード拡大＋相手クラッシュ確認 */}
      <LifeBurstCheckModal ctx={modalCtx} matchesAllZoneBurstGrant={matchesAllZoneBurstGrant} handleLifeBurstResponse={handleLifeBurstResponse} />

      {/* ガード応答ダイアログ（自分が攻撃されたとき・バースト処理中は非表示） */}
      <GuardResponseDialog ctx={modalCtx} contBlocked={contBlocked} myHandGuardClasses={myHandGuardClasses} isHost={isHost} performGuardResponse={performGuardResponse} handleGuardResponse={handleGuardResponse} handleGuardWithEnergyAlternative={handleGuardWithEnergyAlternative} handleGuardWithClassHandAlternative={handleGuardWithClassHandAlternative} handleGuardWithHandAlternative={handleGuardWithHandAlternative} handleGuardWithCollabAlternative={handleGuardWithCollabAlternative} handleGuardWithEnergyAndGuardCard={handleGuardWithEnergyAndGuardCard} handleGuardWithLoseAbility={handleGuardWithLoseAbility} handleGuardWithTrashSelfSigni={handleGuardWithTrashSelfSigni} />

      {/* リムーブ選択モーダル */}
      <LimitExcessModal ctx={modalCtx} plan={limitExcessAsk} onPick={handleLimitExcessPick} />
      <AcceExcessModal ctx={modalCtx} excess={acceExcessAsk} onPick={handleAcceExcessPick} />
      <LrigTypeClashModal ctx={modalCtx} clash={lrigTypeClashAsk} onPick={handleLrigTypeClashPick} />
      <RemoveZoneModal ctx={modalCtx} showRemoveModal={showRemoveModal} setShowRemoveModal={setShowRemoveModal} selectedRemoveZones={selectedRemoveZones} toggleRemoveZone={toggleRemoveZone} handleRemove={handleRemove} />

      {/* シグニ召喚ゾーン選択 */}
      <SigniSummonZoneModal ctx={modalCtx} pendingSigniSummon={pendingSigniSummon} setPendingSigniSummon={setPendingSigniSummon} fieldSigniTotal={fieldSigniTotal} lrigLimit={lrigLimit} handleSummonSigni={handleSummonSigni} />
      <ResonaSummonModal
        ctx={modalCtx}
        pending={pendingResonaSummon}
        selected={selectedResonaPayment}
        setSelected={setSelectedResonaPayment}
        close={() => { setPendingResonaSummon(null); setSelectedResonaPayment([]); }}
        fieldSigniTotal={fieldSigniTotal}
        lrigLimit={lrigLimit}
        zIndex={bs.pending_spell && bs.pending_spell.caster_id !== user.id ? 4100 : undefined}
        execute={zoneIndex => {
          if (!pendingResonaSummon) return;
          void handleSummonSigni(-1, zoneIndex, {
            candidate: pendingResonaSummon,
            selection: { items: selectedResonaPayment },
          });
        }}
      />

      {/* 強制攻撃バナー */}
      {isMyTurn && myForcedAttack.forced && bs.turn_phase === 'ATTACK_SIGNI' && (
        <div style={{ flexShrink: 0, backgroundColor: '#7a1a1a', padding: '4px 12px',
          fontSize: 11, color: '#ffaaaa', textAlign: 'center' }}>
          ⚠ あなたのシグニは可能ならばアタックしなければなりません
        </div>
      )}
      {!isMyTurn && opForcedAttack.forced && bs.turn_phase === 'ATTACK_SIGNI' && (
        <div style={{ flexShrink: 0, backgroundColor: '#1a3a1a', padding: '4px 12px',
          fontSize: 11, color: '#aaffaa', textAlign: 'center' }}>
          対戦相手のシグニは可能ならばアタックしなければなりません
        </div>
      )}

      {/* ステータスバー */}
      <div style={{
        flexShrink: 0, backgroundColor: C.bgBar, borderBottom: C.borderBar,
        padding: '6px 12px', display: 'flex', gap: 8, alignItems: 'center',
      }}>
        <span data-testid="turn-count" style={{ color: C.textMuted, fontWeight: 'bold', fontSize: 13 }}>T{bs.turn_count}</span>
        <span style={{ color: isMyTurn ? C.accent : C.textDim, fontSize: 12, fontWeight: 'bold' }}>
          {PHASE_LABEL[bs.turn_phase] ?? bs.turn_phase}
        </span>

        {/* GROWフェイズのグロウボタン */}
        {isMyTurn && bs.turn_phase === 'GROW' && !effectResolving(bs) && (() => {
          const used    = my.actions_done?.includes('GROW') ?? false;
          const blocked = isActionBlocked('GROW') || (my.no_grow ?? false);
          if (used || blocked || growCandidates.length === 0) return null;
          return (
            <button onClick={() => setShowGrowModal(true)} disabled={loading}
              style={{ padding: '4px 10px', borderRadius: 4, border: 'none', fontSize: 11, fontWeight: 'bold',
                backgroundColor: C.success, color: C.text, cursor: loading ? 'default' : 'pointer' }}>
              グロウ
            </button>
          );
        })()}

        {iControlThisPhase ? (
          bs.turn_phase === 'ATTACK_LRIG' && op.field.lrig_attacked ? (
            <span style={{ fontSize: 11, color: C.textDim }}>ガード応答待ち...</span>
          ) : (
          <button
            onClick={handlePhaseAdvance}
            disabled={!!(bs.effect_stack || bs.pending_effect || loading || my.pending_signi_battle)}
            style={{
              padding: '5px 16px', borderRadius: 5, border: 'none',
              backgroundColor: bs.turn_phase === 'END' ? C.dangerDark : C.accent,
              color: C.text, fontSize: 12, fontWeight: 'bold',
              cursor: 'pointer',
              visibility: (bs.effect_stack || bs.pending_effect || loading || my.pending_signi_battle) ? 'hidden' : 'visible',
            }}
          >
            {phaseButtonLabel(bs.turn_phase, bs.turn_count)}
          </button>
          )
        ) : (
          <span style={{ fontSize: 11, color: C.textDim }}>
            {WAITING_MSG[bs.turn_phase] ?? '相手のターン中...'}
          </span>
        )}

        {/* MAINフェイズのリムーブボタン */}
        {isMyTurn && bs.turn_phase === 'MAIN' && !effectResolving(bs) && !(my.actions_done?.includes('REMOVE') ?? false) && (
          <button onClick={() => {
              // SELF_SIGNI_TRASH 封じ（WX04-046-E1等）: リムーブ不可。警告を表示
              if (isActionBlocked('SELF_SIGNI_TRASH')) { setShowRemoveBlockedWarn(true); return; }
              openRemoveZone();
            }}
            disabled={loading}
            style={{ padding: '4px 10px', borderRadius: 4, border: 'none', fontSize: 11, fontWeight: 'bold',
              backgroundColor: '#8b4513', color: C.text, cursor: loading ? 'default' : 'pointer' }}>
            リムーブ
          </button>
        )}

        {/* エナゾーンのアクセカード発動ボタン */}
        {/* 🆕2026-12-16＝効果の解決中（相手の応答待ちを含む）は出さない（`cardActions.ts` の `effectResolving`）。 */}
        {/* 🔴2026-12-26（`census:useplay`）＝《アタックフェイズアイコン》も持つ `WX17-033-E2` は自分・相手のアーツステップでも使える（旧＝メインだけ）。 */}
        {offFieldActivateTiming('energy', bs.turn_phase, isMyTurn) && !loading && !effectResolving(bs) && (() => {
          const acceTiming = offFieldActivateTiming('energy', bs.turn_phase, isMyTurn)!;
          // 🆕§5.7 `S-33`＝使えるかは CPU と同じ `listOffFieldActivatableEffects`（付け先の有無・回数制限・能力喪失）で決める。
          //   🔴旧は `actions_done` に effectId があるだけで押せなくなり、**同名のアクセ2枚目をそのターンに付けられなかった**
          //     （原文に《ターン１回》は無い）＝トラッシュ【起】で 2026-09-17 に直したのと同じ形。
          const acceEffects: { cardNum: string; effect: import('../types/effects').CardEffect; usable: boolean }[] = [];
          for (const energyCardNum of my.energy) {
            const usables = listOffFieldActivatableEffects({
              zone: 'energy', cardNum: energyCardNum, my, op, turnPhase: bs.turn_phase, isMyTurn,
              cardMap: battleCardMap, effectsMap, effectivePowers, energyPool: myEnergyPayPool,
            });
            for (const eff of (effectsMap.get(energyCardNum) ?? [])) {
              if (!isEnergyAcceActivated(eff) || !eff.timing?.includes(acceTiming)) continue;
              // 🆕2026-12-28＝コストが付け先で変わるとき（`WX16-044`）は、付け先ごとに1つずつ出す（`energyAcceVariants`）。
              const variants = usables.filter(u => u.effectId === eff.effectId);
              for (const effect of variants.length > 0 ? variants : [eff]) acceEffects.push({ cardNum: energyCardNum, effect, usable: variants.length > 0 });
            }
          }
          if (acceEffects.length === 0) return null;
          return (
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {acceEffects.map(({ cardNum, effect, usable }, i) => {
                const card = battleCardMap.get(cardNum);
                const hosts = (effect.action as import('../types/effects').AttachAcceAction)._hostNums;
                const label = `${card?.CardName ?? cardNum}【アクセ】`;
                const hostNames = hosts?.map(n => battleCardMap.get(n)?.CardName ?? n);
                return (
                  <button key={cardNum + effect.effectId + i} title={label + (hostNames ? `→${hostNames.join('か')}` : '')}
                    onClick={() => { openEnergyActivated({ cardNum, effect }); }}
                    disabled={!usable || loading}
                    style={{ padding: '4px 8px', borderRadius: 4, border: 'none', fontSize: 10, fontWeight: 'bold',
                      backgroundColor: !usable ? C.disabled : '#4caf50',
                      color: C.text, cursor: (!usable || loading) ? 'default' : 'pointer',
                      maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {/* 付け先は名前の後ろ半分だけ（「コードイート　ダイフク」→「ダイフク」）＝ボタンの幅を変えない。 */}
                    {hostNames && <div style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>→{hostNames.map(n => n.split('　').at(-1)).join('か')}</div>}
                    {label}
                  </button>
                );
              })}
            </div>
          );
        })()}

      </div>

      {/* 盤面エリア */}
      <div {...{ [BATTLE_BOARD_AREA_ATTR]: '' }} style={{ flex: 1, overflow: 'hidden', padding: 4, display: 'flex', flexDirection: 'column', gap: 3, boxSizing: 'border-box' }}>

        {/* バトルログ */}
        {battleLogs.length > 0 && (() => {
          // 🆕§5.1 `V-286`＝**自分だけに見える行（`privateLogs`）をここで合流**させる。
          //   🔴DB 側（`battleLogs`）と混ぜて持たない＝Realtime 同期が配列ごと入れ替えるため。
          // 🆕**行頭の「何手目」**（2026-09-23）＝`battleLogs` は全件（旧＝末尾200件）だが、
          //   DB 側の総数から**通し番号の起点**を出す（⚠自分の書き込みが先行して
          //   ローカルのほうが長いことがあるので `max` を取る）。`privateLogs` は DB に無い＝番号を振らない。
          const logTotal = Math.max(bs?.game_logs?.length ?? 0, battleLogs.length);
          const logBase = logTotal - battleLogs.length;
          // 🆕2026-11-29＝**番号は表示の行番号**（畳んだ増減ログは番号を持たない＝飛ばない）。
          //   「何手目に戻る」（`resolveRewindTarget`）も同じ `logDisplayGroups` で数える。
          const noBase = logBase > 0 ? logDisplayGroups((bs?.game_logs ?? []).slice(0, logBase).map(l => l.action)).length : 0;
          const rowNo: number[] = [];
          logDisplayGroups(battleLogs.map(l => l.action)).forEach((g, gi) => { for (let k = g.start; k <= g.end; k++) rowNo[k] = noBase + gi + 1; });
          const ordered = [...battleLogs.map((l, i) => ({ l, own: false, no: rowNo[i] as number | null })),
                  ...privateLogs.map(l => ({ l, own: true, no: null as number | null }))]
          .sort((a, b) => (a.l.timestamp < b.l.timestamp ? -1 : a.l.timestamp > b.l.timestamp ? 1 : 0))
          // 🔴**視点の入れ替えは `logPerspective.ts` に1本化**（旧インラインは「自分」を入れ替え損ねていた）。
          .map(e => ({ item: e, text: logTextFor(e.l, user.id) }));
          // 🆕2026-11-29＝手札・ライフの増減ログは直前の行の末尾へ薄く畳む（表示だけ＝DB の行は不変・`logFold.ts`）。
          // 🆕2026-12-06＝枠は観戦と共有（`BattleLogPanel`）。
          // 🆕2026-12-16＝全行に [自分]／[相手]（行の行為者で決める＝`tagLogText`）。⚠畳んだ後に付ける（増減ログの判定は本文の頭で見る）。
          const rows = foldCountLogs(ordered, it => !it.own).map(({ item: { l, own, no }, text, notes }) => ({
            text: countLogNote(text) !== null ? text : tagLogText(text, l, user.id), no, own, notes }));
          return (
            <BattleLogPanel rows={rows} expanded={logExpanded} onToggle={() => setLogExpanded(v => !v)}
              collapsedLines={battleSettings.logLines} showFlavor={battleSettings.logFlavor} matcher={logCardMatcher} onZoom={setLogZoomCard} scrollRef={logScrollRef} />
          );
        })()}

        {/* 🆕2026-10-23＝発動中の効果（盤面に出ない付与・禁止など）。記録は reduceBattle が書く（lingeringEffects.ts）。 */}
        <LingeringEffectsPanel my={my} op={op} cardMap={battleCardMap} effectsMap={effectsMap} onZoom={setLogZoomCard} />

        <ActivationGlowContext.Provider value={glowValue}>
        <BoardCardMapContext.Provider value={battleCardMap}>
        {/* 相手盤面 */}
        <div style={{ border: C.borderPanel, borderRadius: 6, padding: '4px 6px', backgroundColor: C.bgOpponent }}>
          <HandCards cardNums={op.hand} cards={battleCards} faceDown />
          <PlayerField state={op} cards={battleCards} isMe={false} flipped={battleSettings.flipOpponentCards} getTrashCardActions={getOpTrashCardActions} getLrigTrashCardActions={getOpLrigTrashCardActions} effectivePowers={effectivePowers} dynamicKeywords={dynamicKeywords.op} fieldMarks={fieldMarks?.op} abilityMarks={abilityMarks?.op} zoneBlockMarks={zoneBlockMarks?.op} zoneEffectMarks={zoneEffectMarks?.op} />
        </div>

        {/* 中央区切り */}
        <div style={{ height: 2, flexShrink: 0, background: 'linear-gradient(to right, transparent, #007bff33, transparent)' }} />

        {/* 自分の盤面 */}
        <div style={{ border: C.borderSelf, borderRadius: 6, padding: '4px 6px', backgroundColor: C.bgSelf }}>
          <PlayerField state={my} cards={battleCards} isMe={true} deckTokens={myDeckTokens} getSigniZoneActions={getMySigniZoneActions} getLrigDeckCardActions={getMyLrigDeckCardActions} getLrigFieldActions={getMyLrigFieldActions} getKeyPieceActions={getKeyPieceActions} getAssistLActions={() => getAssistActions('l')} getAssistRActions={() => getAssistActions('r')} getFreeZoneActions={getMyFreeZoneActions} getTrashCardActions={getMyTrashCardActions} getEnergyCardActions={getMyEnergyCardActions} closeZoneSignal={closeZoneSignal} effectivePowers={effectivePowers} dynamicKeywords={dynamicKeywords.my} fieldMarks={fieldMarks?.my} abilityMarks={abilityMarks?.my} zoneBlockMarks={zoneBlockMarks?.my} zoneEffectMarks={zoneEffectMarks?.my} />
          <HandCards cardNums={my.hand} cards={battleCards} getCardActions={getMyHandCardActions} />
        </div>
        </BoardCardMapContext.Provider>
        </ActivationGlowContext.Provider>
      </div>

      {/* ===== キーピース 使用モーダル ===== */}
      <KeyUseModal ctx={modalCtx} showKeyModal={showKeyModal} setShowKeyModal={setShowKeyModal} pendingKeyCard={pendingKeyCard} setPendingKeyCard={setPendingKeyCard} selectedKeyCost={selectedKeyCost} setSelectedKeyCost={setSelectedKeyCost} executeKeyPiece={executeKeyPiece} />

      {/* ===== キーピース 起動効果モーダル ===== */}
      <KeyActivatedModal ctx={modalCtx} pendingKeyActivated={pendingKeyActivated} setPendingKeyActivated={setPendingKeyActivated} selectedKeyActivatedCost={selectedKeyActivatedCost} setSelectedKeyActivatedCost={setSelectedKeyActivatedCost} selectedKeyActivatedDiscard={selectedKeyActivatedDiscard} setSelectedKeyActivatedDiscard={setSelectedKeyActivatedDiscard} executeKeyActivated={executeKeyActivated} />

      {/* ===== アシストルリグ グロウモーダル ===== */}
      <AssistGrowModal ctx={modalCtx} showAssistGrowModal={showAssistGrowModal} setShowAssistGrowModal={setShowAssistGrowModal} pendingAssistGrowCard={pendingAssistGrowCard} setPendingAssistGrowCard={setPendingAssistGrowCard} pendingAssistSide={pendingAssistSide} setPendingAssistSide={setPendingAssistSide} selectedAssistGrowCost={selectedAssistGrowCost} setSelectedAssistGrowCost={setSelectedAssistGrowCost} getAssistGrowCandidates={getAssistGrowCandidates} executeAssistGrow={executeAssistGrow} />

      {/* ===== アシストルリグ 起動効果モーダル ===== */}
      <AssistActivatedModal ctx={modalCtx} pendingAssistActivated={pendingAssistActivated} setPendingAssistActivated={setPendingAssistActivated} selectedAssistActivatedCost={selectedAssistActivatedCost} setSelectedAssistActivatedCost={setSelectedAssistActivatedCost} selectedAssistActivatedDiscard={selectedAssistActivatedDiscard} setSelectedAssistActivatedDiscard={setSelectedAssistActivatedDiscard} executeAssistActivated={executeAssistActivated} />

      {/* ===== シグニ起動効果 コスト支払いモーダル ===== */}
      <SigniActivatedModal ctx={modalCtx} pendingSigniActivated={pendingSigniActivated} setPendingSigniActivated={setPendingSigniActivated} selectedSigniActivatedCost={selectedSigniActivatedCost} setSelectedSigniActivatedCost={setSelectedSigniActivatedCost} selectedSigniActivatedDiscard={selectedSigniActivatedDiscard} setSelectedSigniActivatedDiscard={setSelectedSigniActivatedDiscard} selectedSigniActivatedDiscardVar={selectedSigniActivatedDiscardVar} setSelectedSigniActivatedDiscardVar={setSelectedSigniActivatedDiscardVar} selectedSigniActivatedFieldTrash={selectedSigniActivatedFieldTrash} setSelectedSigniActivatedFieldTrash={setSelectedSigniActivatedFieldTrash} selectedSigniActivatedUnderTrash={selectedSigniActivatedUnderTrash} setSelectedSigniActivatedUnderTrash={setSelectedSigniActivatedUnderTrash} selectedSigniActivatedEnergyTrash={selectedSigniActivatedEnergyTrash} setSelectedSigniActivatedEnergyTrash={setSelectedSigniActivatedEnergyTrash} selectedSigniActivatedTrashExile={selectedSigniActivatedTrashExile} setSelectedSigniActivatedTrashExile={setSelectedSigniActivatedTrashExile} selectedSigniActivatedBeat={selectedSigniActivatedBeat} setSelectedSigniActivatedBeat={setSelectedSigniActivatedBeat} signiActCharmTrashVar={signiActCharmTrashVar} setSigniActCharmTrashVar={setSigniActCharmTrashVar} keySubstituteEnabled={keySubstituteEnabled} setKeySubstituteEnabled={setKeySubstituteEnabled} executeSigniActivated={executeSigniActivated} />

      {/* ===== エナゾーンACTIVATED（アクセカード）モーダル ===== */}
      <EnergyActivatedModal ctx={modalCtx} pendingEnergyActivated={pendingEnergyActivated} setPendingEnergyActivated={setPendingEnergyActivated} selectedEnergyActivatedCost={selectedEnergyActivatedCost} setSelectedEnergyActivatedCost={setSelectedEnergyActivatedCost} executeEnergyActivated={executeEnergyActivated} />

      {/* ===== シグニ出現時コスト付き【出】効果 モーダル ===== */}
      <SigniOnPlayCostModal ctx={modalCtx} pendingSigniOnPlayCost={pendingSigniOnPlayCost} selectedSigniOnPlayCost={selectedSigniOnPlayCost} setSelectedSigniOnPlayCost={setSelectedSigniOnPlayCost} selectedSigniOnPlayDiscard={selectedSigniOnPlayDiscard} setSelectedSigniOnPlayDiscard={setSelectedSigniOnPlayDiscard} selectedSigniOnPlayEnergyTrash={selectedSigniOnPlayEnergyTrash} setSelectedSigniOnPlayEnergyTrash={setSelectedSigniOnPlayEnergyTrash} selectedSigniOnPlayFieldTrash={selectedSigniOnPlayFieldTrash} setSelectedSigniOnPlayFieldTrash={setSelectedSigniOnPlayFieldTrash} selectedSigniOnPlayExceed={selectedSigniOnPlayExceed} setSelectedSigniOnPlayExceed={setSelectedSigniOnPlayExceed} selectedSigniOnPlayBeat={selectedSigniOnPlayBeat} setSelectedSigniOnPlayBeat={setSelectedSigniOnPlayBeat} selectedSigniOnPlayArtsTrash={selectedSigniOnPlayArtsTrash} setSelectedSigniOnPlayArtsTrash={setSelectedSigniOnPlayArtsTrash} selectedSigniOnPlayUnderTrash={selectedSigniOnPlayUnderTrash} setSelectedSigniOnPlayUnderTrash={setSelectedSigniOnPlayUnderTrash} selectedSigniOnPlayTrashToDeck={selectedSigniOnPlayTrashToDeck} setSelectedSigniOnPlayTrashToDeck={setSelectedSigniOnPlayTrashToDeck} signiOnPlayCharmTrashVar={signiOnPlayCharmTrashVar} setSigniOnPlayCharmTrashVar={setSigniOnPlayCharmTrashVar} executeSigniOnPlayCost={executeSigniOnPlayCost} skipSigniOnPlayCost={skipSigniOnPlayCost} />

      {/* ===== ルリグ付与能力（GRANT_LRIG_ABILITY）発動モーダル ===== */}
      <LrigGrantedModal ctx={modalCtx} pendingLrigGranted={pendingLrigGranted} setPendingLrigGranted={setPendingLrigGranted} selectedLrigGrantedCost={selectedLrigGrantedCost} setSelectedLrigGrantedCost={setSelectedLrigGrantedCost} selectedLrigGrantedHandDiscard={selectedLrigGrantedHandDiscard} setSelectedLrigGrantedHandDiscard={setSelectedLrigGrantedHandDiscard} selectedLrigGrantedEnergyTrash={selectedLrigGrantedEnergyTrash} setSelectedLrigGrantedEnergyTrash={setSelectedLrigGrantedEnergyTrash} selectedLrigGrantedTrashExile={selectedLrigGrantedTrashExile} setSelectedLrigGrantedTrashExile={setSelectedLrigGrantedTrashExile} selectedLrigGrantedFieldBanish={selectedLrigGrantedFieldBanish} setSelectedLrigGrantedFieldBanish={setSelectedLrigGrantedFieldBanish} executeLrigGranted={executeLrigGranted} />
      {/* ===== 効果スタック 整列モーダル ===== */}
      <StackOrderModal ctx={modalCtx} stackOrderIds={stackOrderIds} setStackOrderIds={setStackOrderIds} handleConfirmStackOrder={handleConfirmStackOrder} />

      {/* ===== 効果インタラクション モーダル ===== */}
      {!glowIntro && <EffectInteractionModal key={pendingEffectKey ?? 'none'} ctx={modalCtx} effectSelectedNums={effectSelectedNums} setEffectSelectedNums={setEffectSelectedNums} selectedOptCost={selectedOptCost} setSelectedOptCost={setSelectedOptCost} selectedMultiChoiceIds={selectedMultiChoiceIds} setSelectedMultiChoiceIds={setSelectedMultiChoiceIds} lookReorderOrder={lookReorderOrder} setLookReorderOrder={setLookReorderOrder} lookReorderTrash={lookReorderTrash} setLookReorderTrash={setLookReorderTrash} lookReorderBottom={lookReorderBottom} setLookReorderBottom={setLookReorderBottom} rearrangeSlots={rearrangeSlots} setRearrangeSlots={setRearrangeSlots} handleEffectInteraction={handleEffectInteraction} handleSelectZoneForEffect={handleSelectZoneForEffect} handleSelectSigniZoneForEffect={handleSelectSigniZoneForEffect} handleSelectVirusZoneForEffect={handleSelectVirusZoneForEffect} handleRearrangeSigniConfirm={handleRearrangeSigniConfirm} handleAllocatePowerConfirm={handleAllocatePowerConfirm} />}

      {/* ===== 観戦表示＋終了ボタン ===== */}
      {/* 🆕2026-12-29＝相手のターンの自分のアーツステップに入ったお知らせ（ステップの間だけ置く＝毎回1度出る） */}
      {isMyResponseArtsStep(bs, user.id) && <ArtsStepNoticeModal resolving={effectResolving(bs)} />}
      <RefreshNoticeModal kind={refreshNotice} onClose={() => setRefreshNotice(null)} />
      <TurnStartBanner bs={bs} userId={user.id} />
      <SystemOverlays ctx={modalCtx} setShowEndConfirm={setShowEndConfirm}
        onDebug={debugMode ? () => setShowDebug(true) : undefined} />
      {debugMode && <DebugActionsModal open={showDebug} onClose={() => setShowDebug(false)} my={my} cardMap={battleCardMap}
        allCards={debugPoolCards ?? cards} busy={loading} onApply={(id, pick, declared) => { void handleDebugAction(id, pick, declared); }} />}
      <RescueModal key={rescueSeed.n} initialOps={rescueSeed.ops} isHost={isHost} allCards={debugPoolCards ?? cards} deckNums={[...(myDeckData?.main_deck ?? []), ...(myDeckData?.lrig_deck ?? [])]} needsConsent={!isCpuBattle} open={showRescue} onClose={() => setShowRescue(false)} board={{ my, op }} cardMap={battleCardMap} busy={loading} onExecute={requestRescue} />
      {/* 🆕2026-12-01＝選択画面を一時的に閉じて盤面を見る（閉じている間は他の操作を止める） */}
      <ChoicePeek right={debugMode ? 180 : 104} />
      {/* 🆕2026-12-22＝選択画面・支払い画面のカードの拡大表示（開くのは `modals/CardThumb.tsx`） */}
      <PickZoomHost />
      {logZoomCard && <CardModal card={logZoomCard} onClose={() => setLogZoomCard(null)} />}

    </div>
    </OffFieldMarksContext.Provider>
  );
}
