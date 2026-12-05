// トラッシュ自己起動【起】（「このシグニをトラッシュから場に出す」等）のコスト支払いモーダル。
// エナに加えて手札捨て／コイン／【ウィルス】除去／【チャーム】／ルリグダウン／エクシードを払える（PLAN §6.4）。
// ⚠ 支払い可否の判定は `trashActivateCost.ts` の共有関数だけを使う（自前で条件を写経しない）。
import { useState, type Dispatch, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import type { CardEffect } from '../../../types/effects';
import { C } from '../../../components/BoardComponents';
import { getCardNum } from '../../../engine/effectExecutor';
import { energyCostToString, canAffordGrowCost, isMultiEna, canAddTrashExileIndex, oppVirusChoiceNeeded } from '../costs';
import { OppVirusPicker } from './OppVirusPicker';
import { applyActivateCostZero } from '../activateCostZero';
import {
  trashActivateAutoCostShortfall, trashActivateCostLabels, trashActivateEnergyTotal, trashActivateOutcomeLabel,
  trashActivateExceedPool, trashActivateHandDiscard, trashActivateSelectionsSatisfied, trashActivateTrashExile,
} from '../trashActivateCost';
import { energyPayEntryLabel } from '../energyPaySource';
import type { BattleModalCtx } from './types';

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
    virusZones?: number[],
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
  const { my, op, loading, battleCards, battleCardMap, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myEnergyExtraColors, myEnergyTrashSubInfo, pickLongPressTimer, setExpandedPickImgUrl , myEnergyPayPool } = p.ctx;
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
        <div data-testid="trashact-modal" onClick={closeAll}
          style={{ position: 'fixed', inset: 0, zIndex: 3500,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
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
                  myEnergyTrashSubInfo.wildcardInstIds, myEnergyTrashSubInfo.colorOverrideMap);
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
              const isValid = energyOk && selectionsOk && shortfall === null
                && (!virusNeedSelectTA || virusZonesTA.length === virusNeededTA);
              const costLabels = trashActivateCostLabels(taEffect, my, op);
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button data-testid="trashact-cancel" onClick={closeAll}
                      style={{ padding: '4px 10px', borderRadius: 6, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textDim, cursor: 'pointer', fontSize: 12 }}>
                      ← キャンセル
                    </button>
                    <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0 }}>
                      【起】トラッシュ発動
                    </p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <img src={taCard.ImgURL} alt={taCard.CardName}
                      style={{ width: 36, height: 50, objectFit: 'cover', borderRadius: 3, flexShrink: 0 }}
                      onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                    <div>
                      <p style={{ color: C.text, fontSize: 12, fontWeight: 'bold', margin: '0 0 2px' }}>{taCard.CardName}</p>
                      {/* 🆕**何が起きるかは `trashActivateOutcomeLabel` の1本から出す**（§5.1 `V-168`）＝
                          固定文言だと自己除外【起】・自己回収【起】・エナゾーン起動【起】で嘘になる。 */}
                      <p style={{ color: C.textDim, fontSize: 11, margin: 0 }}>
                        {trashActivateOutcomeLabel(taEffect)}
                      </p>
                      <p data-testid="trashact-cost-summary"
                        data-coin-cost={taEffect.cost?.coin ?? 0}
                        data-lrig-down-count={taEffect.cost?.lrigDown?.count ?? 0}
                        data-lrig-down-level={taEffect.cost?.lrigDown?.level ?? 0}
                        style={{ color: C.textFaint, fontSize: 11, margin: '2px 0 0' }}>
                        コスト: {costLabels.join('・') || 'なし'}
                      </p>
                      {shortfall && (
                        <p style={{ color: C.warn, fontSize: 11, margin: '4px 0 0' }}>{shortfall}</p>
                      )}
                    </div>
                  </div>
                  {energyTotal > 0 && (
                    <>
                      <p style={{ color: energyOk && selectedTrashActivatedCost.size === energyTotal ? C.success : C.textMuted,
                        fontSize: 12, margin: 0, textAlign: 'center' }}>
                        エナから選択: {selectedTrashActivatedCost.size} / {energyTotal}枚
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
                              style={{ position: 'relative', width: 52, height: 73, borderRadius: 4,
                                overflow: 'hidden', cursor: 'pointer', flexShrink: 0,
                                border: isSel ? C.borderMulliganSel : isWild ? '1px solid #ffcc00' : C.borderCard }}>
                              {card
                                ? <img src={card.ImgURL} alt={card.CardName} draggable={false}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 8, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && (
                                <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.45)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ color: C.text, fontSize: 14, fontWeight: 'bold' }}>✓</span>
                                </div>
                              )}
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
                              onPointerDown={() => { pickLongPressTimer.current = setTimeout(() => { setExpandedPickImgUrl(card?.ImgURL ?? null); }, 500); }}
                              onPointerUp={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                              onPointerLeave={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                              onContextMenu={e => e.preventDefault()}
                              style={{ position: 'relative', width: 44, height: 62, borderRadius: 3, flexShrink: 0,
                                border: isSel ? '2px solid #ff9800' : C.borderCard,
                                opacity: canPick ? 1 : 0.35,
                                cursor: canPick ? 'pointer' : 'default', overflow: 'hidden' }}>
                              {card
                                ? <img src={card.ImgURL} alt={card.CardName} draggable={false}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && (
                                <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(255,152,0,0.4)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>✓</span>
                                </div>
                              )}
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
                        エクシード（ルリグの下）から選択: {selectedTrashActivatedExceed.size} / {exceedCost}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 160 }}>
                        {exceedPool.map((num, i) => {
                          const card = battleCardMap.get(getCardNum(num));
                          const isSel = selectedTrashActivatedExceed.has(i);
                          return (
                            <div key={i} data-testid={`trashact-exceed-${i}`} data-card-num={getCardNum(num)}
                              onClick={() => setSelectedTrashActivatedExceed(prev => toggleCapped(prev, i, exceedCost))}
                              onContextMenu={e => e.preventDefault()}
                              style={{ position: 'relative', width: 44, height: 62, borderRadius: 3, flexShrink: 0,
                                border: isSel ? '2px solid #2196f3' : C.borderCard,
                                cursor: 'pointer', overflow: 'hidden' }}>
                              {card
                                ? <img src={card.ImgURL} alt={card.CardName} draggable={false}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && (
                                <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(33,150,243,0.4)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>✓</span>
                                </div>
                              )}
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
                        トラッシュから{trashExileCost.filter?.cardName ? `《${trashExileCost.filter.cardName}》` : 'カード'}をゲームから除外: {selectedTrashActivatedTrashExile.size} / {trashExileCost.count}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 160 }}>
                        {my.trash.map((num, i) => {
                          const card = battleCardMap.get(getCardNum(num));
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
                              style={{ position: 'relative', width: 44, height: 62, borderRadius: 3, flexShrink: 0,
                                border: isSel ? '2px solid #9c27b0' : C.borderCard,
                                opacity: canPick ? 1 : 0.35,
                                cursor: canPick ? 'pointer' : 'default', overflow: 'hidden' }}>
                              {card
                                ? <img src={card.ImgURL} alt={card.CardName} draggable={false}
                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                                : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton,
                                    display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <span style={{ fontSize: 7, color: C.textFaint }}>{num}</span>
                                  </div>
                              }
                              {isSel && (
                                <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(156,39,176,0.4)',
                                  display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                  <span style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>✓</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}

                  {virusNeedSelectTA && (
                    <OppVirusPicker op={op} count={virusNeededTA} cardMap={battleCardMap}
                      value={virusZonesTA} onChange={zones => setVirusSel({ owner: pendingTrashActivated, zones })} />
                  )}
                  <button data-testid="trashact-pay"
                    onClick={() => executeTrashActivated(
                      pendingTrashActivated.cardNum, taEffect,
                      selectedTrashActivatedCost, selectedTrashActivatedDiscard, selectedTrashActivatedExceed,
                      selectedTrashActivatedTrashExile, virusZonesTA,
                    )}
                    disabled={loading || !isValid}
                    style={{ padding: '11px 0', borderRadius: 8, border: 'none',
                      backgroundColor: isValid ? '#ff6b35' : C.disabled,
                      color: C.text, fontSize: 14, fontWeight: 'bold',
                      cursor: (loading || !isValid) ? 'default' : 'pointer' }}>
                    {/* 🆕**文言は本体アクションと入口から決める**（§5.3 `O-114`・実機で発見）＝
                        旧はここが「トラッシュから場に出す」固定だったので、自己回収【起】や
                        エナゾーン起動【起】で**嘘のラベル**を出していた（アクション出し側だけ直しても片肺）。
                        🆕§5.1 `V-168`＝`trashExile.self` の自己除外【起】も同じ嘘を出していたので、
                        3分岐を `trashActivateOutcomeLabel` の1本へ畳んだ。 */}
                    発動する（{trashActivateOutcomeLabel(taEffect)}）
                  </button>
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
