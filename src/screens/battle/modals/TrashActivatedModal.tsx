// トラッシュ自己起動【起】（「このシグニをトラッシュから場に出す」等）のコスト支払いモーダル。
// エナに加えて手札捨て／コイン／【ウィルス】除去／【チャーム】／ルリグダウン／エクシードを払える（PLAN §6.4）。
// ⚠ 支払い可否の判定は `trashActivateCost.ts` の共有関数だけを使う（自前で条件を写経しない）。
import { constraintNote, filterNoun } from '../ui/filterText';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import type { CardEffect } from '../../../types/effects';
import { C } from '../../../components/BoardComponents';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import { energyCostToString, canAffordGrowCost, isEnergyPaymentSelectionValid, isMultiEna, canAddTrashExileIndex, oppVirusChoiceNeeded } from '../cost/costs';
import { OppVirusPicker } from './OppVirusPicker';
import { CostCardPicker } from './CostCardPicker';
import { lrigDownCandidates } from '../cost/lrigDownCost';
import { payerAffordFields } from '../gate/artsUseGate';
import { applyActivateCostZero } from '../cost/activateCostZero';
import {
  trashActivateAutoCostShortfall, trashActivateCostLabels, trashActivateEnergyTotal, trashActivateOutcomeLabel,
  trashActivateExceedPool, trashActivateHandDiscard, trashActivateSelectionsSatisfied, trashActivateTrashExile,
} from '../cost/trashActivateCost';
import { energyPayEntryLabel } from '../cost/energyPaySource';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { confirmColor, pickCardStyle } from '../ui/pickStyle';
import { PickMark } from './PickMark';
import { backdropCancel } from '../ui/modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalCardHead, ModalTitle } from './ModalParts';

interface TrashActivatedModalProps {
  ctx: BattleModalCtx;
  pendingTrashActivated: { cardNum: string; effect: CardEffect } | null;
  setPendingTrashActivated: Dispatch<SetStateAction<{ cardNum: string; effect: CardEffect } | null>>;
  selectedTrashActivatedCost: Set<number>;
  setSelectedTrashActivatedCost: Dispatch<SetStateAction<Set<number>>>;
  selectedTrashActivatedDiscard: Set<number>;
  setSelectedTrashActivatedDiscard: Dispatch<SetStateAction<Set<number>>>;
  selectedTrashActivatedExceed: Set<number>;
  setSelectedTrashActivatedExceed: Dispatch<SetStateAction<Set<number>>>;
  selectedTrashActivatedTrashExile: Set<number>;
  setSelectedTrashActivatedTrashExile: Dispatch<SetStateAction<Set<number>>>;
  executeTrashActivated: (
    cardNum: string, effect: CardEffect,
    costIndices: Set<number>, discardIndices: Set<number>, exceedIndices: Set<number>,
    trashExileIndices: Set<number>,
    virusZones?: number[], lrigDownPicks?: string[],
  ) => void;
}

/** 選択トグル（上限つき）。エナ／手札／エクシードで同じ挙動なので1本にまとめる。 */
function toggleCapped(prev: Set<number>, index: number, cap: number): Set<number> {
  const next = new Set(prev);
  if (next.has(index)) { next.delete(index); return next; }
  if (next.size >= cap) return prev;
  next.add(index);
  return next;
}

export function TrashActivatedModal(p: TrashActivatedModalProps) {
  // 🆕2026-09-29＝取り除く【ウィルス】のゾーン（開いたカードごと）
  const [virusSel, setVirusSel] = useState<{ owner: TrashActivatedModalProps['pendingTrashActivated']; zones: number[] }>({ owner: null, zones: [] });
  const [lrigDownSel, setLrigDownSel] = useState<{ owner: TrashActivatedModalProps['pendingTrashActivated']; picks: string[] }>({ owner: null, picks: [] });
  const { my, op, loading, battleCards, battleCardMap, myArtsPayerCtx, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myEnergyExtraColors, myEnergyTrashSubInfo , myEnergyPayPool } = p.ctx;
  const {
    pendingTrashActivated, setPendingTrashActivated,
    selectedTrashActivatedCost, setSelectedTrashActivatedCost,
    selectedTrashActivatedDiscard, setSelectedTrashActivatedDiscard,
    selectedTrashActivatedExceed, setSelectedTrashActivatedExceed,
    selectedTrashActivatedTrashExile, setSelectedTrashActivatedTrashExile,
    executeTrashActivated,
  } = p;
  const closeAll = () => {
    setPendingTrashActivated(null);
    setSelectedTrashActivatedCost(new Set());
    setSelectedTrashActivatedDiscard(new Set());
    setSelectedTrashActivatedExceed(new Set());
    setSelectedTrashActivatedTrashExile(new Set());
  };
  return (
    <>
      {pendingTrashActivated && createPortal(
        <div data-testid="trashact-modal" {...backdropCancel(closeAll, loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 3500,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(92vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(() => {
              const taCard = battleCardMap.get(pendingTrashActivated.cardNum);
              if (!taCard) return null;
              // 🆕§5.6 `C-0`＝《黒×0》（`ACTIVATE_COST_ZERO_BLACK`）をコスト機構の手前で焼き込む。
              //   🔴旧は満額を請求していた＝ウムル＝フィーラの【出】がトラッシュ【起】に効かなかった。
              //   ⚠**支払い実行（`offFieldActivateExec`）も同じ関数を通す**（写経すると「表示は0・請求は満額」になる）。
              const taEffect = applyActivateCostZero(pendingTrashActivated.effect, my, pendingTrashActivated.cardNum);
              const energyCosts = taEffect.cost?.energy ?? [];
              const energyTotal = trashActivateEnergyTotal(taEffect.cost);
              const energyCostStr = energyCostToString(energyCosts);
              const selectedNums = [...selectedTrashActivatedCost].map(i => myEnergyPayPool[i].cardNum);
              const energyOk = energyTotal === 0 ||
                // 🆕2026-12-06＝エナ代替（《美しき弦奏　コントラ》＝エナのこれを《白》として払う ほか）も渡す＝報告 `3ff05c4f` の取りこぼし。
                //   ⚠共有の選択版（`isEnergyPaymentSelectionValid`）へは寄せない＝この画面は元から枚数を検査しない別形（§5.3 `O-342`）。
                canAffordGrowCost(selectedNums, battleCards, energyCostStr, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myEnergyExtraColors,
                  myEnergyTrashSubInfo.wildcardInstIds, myEnergyTrashSubInfo.colorOverrideMap, undefined, my.cannot_pay_colorless_this_attack_phase)
                // 1枚でまとめて払う代替（`wholeSubstitutes`）は共有の判定で見る（2026-12-23）。
                || isEnergyPaymentSelectionValid({ ...payerAffordFields(myArtsPayerCtx, my), selectedEnergyNums: selectedNums, cards: battleCards, baseCost: energyCostStr });
              const handDiscard = trashActivateHandDiscard(taEffect.cost);
              const exceedCost = taEffect.cost?.exceed ?? 0;
              const exceedPool = exceedCost > 0 ? trashActivateExceedPool(my) : [];
              const shortfall = trashActivateAutoCostShortfall(taEffect, my, op, battleCardMap);
              const selectionsOk = trashActivateSelectionsSatisfied(
                taEffect, my,
                { energy: selectedTrashActivatedCost, handDiscard: selectedTrashActivatedDiscard, exceed: selectedTrashActivatedExceed, trashExile: selectedTrashActivatedTrashExile },
                battleCardMap,
              );
              const trashExileCost = trashActivateTrashExile(taEffect.cost);
              const virusNeededTA = taEffect.cost?.removeOppVirus ?? 0;
              const virusNeedSelectTA = oppVirusChoiceNeeded(op, virusNeededTA);
              const virusZonesTA = virusSel.owner === pendingTrashActivated ? virusSel.zones : [];
              const lrigDownTA = taEffect.cost?.lrigDown;
              const lrigDownCandsTA = lrigDownTA ? lrigDownCandidates(my, lrigDownTA, battleCardMap) : [];
              const lrigDownNeedSelectTA = !!lrigDownTA && lrigDownCandsTA.length > lrigDownTA.count;
              const lrigDownPicksTA = lrigDownSel.owner === pendingTrashActivated ? lrigDownSel.picks : [];
              const isValid = energyOk && selectionsOk && shortfall === null
                && (!virusNeedSelectTA || virusZonesTA.length === virusNeededTA)
                && (!lrigDownNeedSelectTA || lrigDownPicksTA.length === lrigDownTA!.count);
              const costLabels = trashActivateCostLabels(taEffect, my, op);
              return (
                <>
                  <ModalTitle>【起】効果を発動</ModalTitle>
                  <ModalCardHead card={taCard}>
                    {/* 🆕**何が起きるかは `trashActivateOutcomeLabel` の1本から出す**（§5.1 `V-168`）＝
                        固定文言だと自己除外【起】・自己回収【起】・エナゾーン起動【起】で嘘になる。 */}
                    <p style={{ color: C.textDim, fontSize: 11, margin: 0 }}>
                      {trashActivateOutcomeLabel(taEffect)}
                    </p>
                    <p data-testid="trashact-cost-summary"
                      data-coin-cost={taEffect.cost?.coin ?? 0}
                      data-lrig-down-count={taEffect.cost?.lrigDown?.count ?? 0}
                      data-lrig-down-level={taEffect.cost?.lrigDown?.level ?? 0}
                      style={{ color: C.textDim, fontSize: 11, margin: '2px 0 0' }}>
                      コスト: {costLabels.join('・') || 'なし'}
                    </p>
                    {shortfall && (
                      <p style={{ color: C.warn, fontSize: 11, margin: '4px 0 0' }}>{shortfall}</p>
                    )}
                  </ModalCardHead>
                  {energyTotal > 0 && (
                    <>
                      <p style={{ color: energyOk && selectedTrashActivatedCost.size === energyTotal ? C.success : C.textMuted,
                        fontSize: 12, margin: 0, textAlign: 'center' }}>
                        エナゾーンから選択: {selectedTrashActivatedCost.size} / {energyTotal}枚
                        {energyCosts.map((c, i) => (
                          <span key={i} style={{ marginLeft: 6, color: C.textDim }}>({c.color}×{c.count})</span>
                        ))}
                      </p>
                      <div style={{ overflowY: 'auto', maxHeight: 160, display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const card = battleCardMap.get(num);
                          const isSel = selectedTrashActivatedCost.has(i);
                          const isWild = isMultiEna(num, battleCards, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped);
                          return (
                            <div key={i} data-testid={`trashact-energy-${i}`} data-card-num={getCardNum(num)}
                              title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined}
                              onClick={() => setSelectedTrashActivatedCost(prev => toggleCapped(prev, i, energyTotal))}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, mark: isWild ? '#ffcc00' : undefined })}>
                              {card
                                ? <CardThumb card={card} num={num} style={{ width: '100%', height: '100%' }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 8, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* 手札捨てコスト（discard / discardFilter / handDiscardSigni を1つの選択UIに畳んである） */}
                  {handDiscard && (
                    <>
                      <p style={{ color: selectedTrashActivatedDiscard.size === handDiscard.count ? C.success : C.textMuted,
                        fontSize: 12, margin: 0 }}>
                        {handDiscard.label}: {selectedTrashActivatedDiscard.size} / {handDiscard.count}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 160 }}>
                        {my.hand.map((num, i) => {
                          const card = battleCardMap.get(num);
                          const canPick = handDiscard.matches(card);
                          const isSel = selectedTrashActivatedDiscard.has(i);
                          return (
                            <div key={i} data-testid={`trashact-hand-${i}`} data-card-num={getCardNum(num)} data-selectable={canPick}
                              onClick={() => canPick && setSelectedTrashActivatedDiscard(prev => toggleCapped(prev, i, handDiscard.count))}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: canPick })}>
                              {card
                                ? <CardThumb card={card} num={num} style={{ width: '100%', height: '100%' }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* エクシード: ルリグの下から選んでルリグトラッシュへ */}
                  {exceedCost > 0 && (
                    <>
                      <p style={{ color: selectedTrashActivatedExceed.size === exceedCost ? C.success : C.textMuted,
                        fontSize: 12, margin: 0 }}>
                        ルリグの下から選択（エクシード）: {selectedTrashActivatedExceed.size} / {exceedCost}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 160 }}>
                        {exceedPool.map((num, i) => {
                          const card = cardOf(battleCardMap, num);
                          const isSel = selectedTrashActivatedExceed.has(i);
                          return (
                            <div key={i} data-testid={`trashact-exceed-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => setSelectedTrashActivatedExceed(prev => toggleCapped(prev, i, exceedCost))}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {card
                                ? <CardThumb card={card} num={num} style={{ width: '100%', height: '100%' }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {/* 🆕§5.3 `O-373`＝トラッシュから除外する札（`trashExile{count}`）。
                      ⚠判定は `costs.ts` の `canAddTrashExileIndex` 1本（シグニ／ルリグ付与モーダルと同じ）。
                      ⚠効果元自身も選べる（「トラッシュに《X》が4枚ある場合…4枚を除外」＝自分込み）。 */}
                  {trashExileCost && (
                    <>
                      <p style={{ color: selectedTrashActivatedTrashExile.size === trashExileCost.count ? C.success : C.textMuted,
                        fontSize: 12, margin: 0 }}>
                        トラッシュから{filterNoun(trashExileCost.filter)}をゲームから除外: {selectedTrashActivatedTrashExile.size} / {trashExileCost.count}枚{constraintNote(trashExileCost.selectionConstraint)}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 160 }}>
                        {my.trash.map((num, i) => {
                          const card = cardOf(battleCardMap, num);
                          const isSel = selectedTrashActivatedTrashExile.has(i);
                          const canPick = isSel || canAddTrashExileIndex(my.trash, selectedTrashActivatedTrashExile, i, trashExileCost, battleCardMap);
                          return (
                            <div key={i} data-testid={`trashact-trashexile-${i}`} data-card-num={getCardNum(num)} data-selectable={canPick}
                              onClick={() => canPick && setSelectedTrashActivatedTrashExile(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (!canAddTrashExileIndex(my.trash, prev, i, trashExileCost, battleCardMap)) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, enabled: canPick })}>
                              {card
                                ? <CardThumb card={card} num={num} style={{ width: '100%', height: '100%' }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {lrigDownNeedSelectTA && (
                    <CostCardPicker label="ダウンするルリグを選択" candidates={lrigDownCandsTA} count={lrigDownTA!.count}
                      cardMap={battleCardMap} testIdPrefix="trashact-lrigdown" value={lrigDownPicksTA} onChange={picks => setLrigDownSel({ owner: pendingTrashActivated, picks })} />
                  )}
                  {virusNeedSelectTA && (
                    <OppVirusPicker op={op} count={virusNeededTA} cardMap={battleCardMap}
                      value={virusZonesTA} onChange={zones => setVirusSel({ owner: pendingTrashActivated, zones })} />
                  )}
                  <div style={MODAL_BUTTONS}>
                    <CancelButton onClick={closeAll} loading={loading} testId="trashact-cancel" />
                    <button data-testid="trashact-pay"
                      onClick={() => executeTrashActivated(
                        pendingTrashActivated.cardNum, taEffect,
                        selectedTrashActivatedCost, selectedTrashActivatedDiscard, selectedTrashActivatedExceed,
                        selectedTrashActivatedTrashExile, virusZonesTA, lrigDownPicksTA,
                      )}
                      disabled={loading || !isValid}
                      style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                        backgroundColor: confirmColor(isValid),
                        color: C.text, fontWeight: 'bold',
                        cursor: (loading || !isValid) ? 'default' : 'pointer' }}>
                      {/* 🆕**文言は本体アクションと入口から決める**（§5.3 `O-114`・実機で発見）＝
                          旧はここが「トラッシュから場に出す」固定だったので、自己回収【起】や
                          エナゾーン起動【起】で**嘘のラベル**を出していた（アクション出し側だけ直しても片肺）。
                          🆕§5.1 `V-168`＝`trashExile.self` の自己除外【起】も同じ嘘を出していたので、
                          3分岐を `trashActivateOutcomeLabel` の1本へ畳んだ。 */}
                      発動する（{trashActivateOutcomeLabel(taEffect)}）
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
