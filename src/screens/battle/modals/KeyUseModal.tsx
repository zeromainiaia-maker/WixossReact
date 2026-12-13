// キーピース 使用モーダル（キーにセット・コイン＋エナコスト支払い）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import type { CardData } from '../../../types';
import { C } from '../../../components/BoardComponents';
import { parseGrowCost, isEnergyPaymentSelectionValid, isMultiEna, colorlessPayableColorsOf, coinPayableFor } from '../costs';
import { keyPieceCostOf } from '../keyPieceUseGate';
import { energyPayEntryLabel } from '../energyPaySource';
import { isPieceCardType } from '../battleUtils';
import type { BattleModalCtx } from './types';
import { AdditionalUseCostPanel } from './AdditionalUseCostPanel';
import { additionalUseCostOf, additionalUseCostCandidates, additionalUseCostSelectionValid } from '../additionalUseCost';

interface KeyUseModalProps {
  ctx: BattleModalCtx;
  showKeyModal: boolean;
  setShowKeyModal: Dispatch<SetStateAction<boolean>>;
  pendingKeyCard: CardData | null;
  setPendingKeyCard: Dispatch<SetStateAction<CardData | null>>;
  selectedKeyCost: Set<number>;
  setSelectedKeyCost: Dispatch<SetStateAction<Set<number>>>;
  executeKeyPiece: (card: CardData, costIndices: Set<number>, additionalUseCostPicks?: string[]) => void;
}

export function KeyUseModal(p: KeyUseModalProps) {
  const { my, op, loading, battleCards, battleCardMap, effectsMap, myLrigNameAliases, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myWholeEnergySubstitutes, specificCardCostReductions, activeCostMods, pickLongPressTimer, setExpandedPickImgUrl , myEnergyPayPool, myEnergyTrashSubInfo } = p.ctx;
  const { showKeyModal, setShowKeyModal, pendingKeyCard, setPendingKeyCard, selectedKeyCost, setSelectedKeyCost, executeKeyPiece } = p;
  // 🆕2026-12-13＝ピースの「使用する際、使用コストとして追加でエクシード４」（`additionalUseCost.ts`）に選んだカード。
  const [addCostPicks, setAddCostPicks] = useState<string[]>([]);
  useEffect(() => { setAddCostPicks([]); }, [pendingKeyCard?.CardNum]);
  return (
    <>
      {showKeyModal && pendingKeyCard && createPortal(
        <div onClick={() => { setShowKeyModal(false); setPendingKeyCard(null); setSelectedKeyCost(new Set()); }}
          style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div onClick={e => e.stopPropagation()}
            style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(() => {
              const card = pendingKeyCard;
              // 🆕§5.6 `C-7`＝コイン（`SELF_PLACE_COIN_COST`）とエナ（EffectText 由来の条件つき軽減・カード名指定の軽減）は
              //   **`keyPieceCostOf` の1本**＝一覧の提示ゲート（`checkKeyPieceUse`）・実行（`performKeyPiece`）・CPU と同じ式。
              const { coinNeeded, effectiveCost: effKeyCostReduced } = keyPieceCostOf({
                card, my, op, cardMap: battleCardMap, effectsMap,
                payer: { lrigNameAliases: myLrigNameAliases, specificCardCostReductions, costModsForMy: activeCostMods.forMy },
              });
              const energyTotal = parseGrowCost(effKeyCostReduced).reduce((s, c) => s + c.count, 0);
              const selectedNums = [...selectedKeyCost].map(i => myEnergyPayPool[i].cardNum);
              const energyOk = energyTotal === 0 || isEnergyPaymentSelectionValid({
                selectedEnergyNums: selectedNums, cards: battleCards, baseCost: effKeyCostReduced,
                keywordGrants: my.keyword_grants, allMulti: myEnaAllMulti, trashSubWilds: myEnergyTrashSubInfo.wildcardInstIds, trashSubColors: myEnergyTrashSubInfo.colorOverrideMap, stripped: myEnaMultiStripped,
                colorlessOverrides: myColorlessOverrides, colorSubs: myColorSubs,
                colorlessPayableColors: colorlessPayableColorsOf(card.CardNum, effectsMap),
                wholeSubstitutes: myWholeEnergySubstitutes,
                requiredSelectionCount: energyTotal,
              });
              // 🆕§5.3 `O-245`（2026-09-04）＝キー／ピースは `coin_use_restriction` の対象。
              const addSpec = isPieceCardType(card.Type) ? additionalUseCostOf(card.CardNum, effectsMap) : null;
              const addCands = addSpec ? additionalUseCostCandidates(addSpec, my, -1) : [];
              const addOk = !addSpec || additionalUseCostSelectionValid(addSpec, addCostPicks, addCands);
              const canAfford = energyOk && addOk && my.coins >= coinNeeded && (coinNeeded === 0 || coinPayableFor(my, 'key'));
              return (
                <>
                  {/* ピースは「セット」ではなく**使用**（1回払って即解決→ルリグトラッシュ。§3 (cxxiii)・続き475g）。 */}
                  <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
                    {isPieceCardType(card.Type) ? 'ピースを使用' : 'キーにセット'}
                  </p>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <img src={card.ImgURL} alt={card.CardName}
                      style={{ width: 52, height: 72, objectFit: 'cover', borderRadius: 4, flexShrink: 0 }} />
                    <div>
                      <p style={{ color: C.text, fontSize: 13, fontWeight: 'bold', margin: '0 0 4px' }}>{card.CardName}</p>
                      <p style={{ color: C.textFaint, fontSize: 11, margin: 0 }}>
                        コスト: {[coinNeeded > 0 ? `コイン${coinNeeded}個` : null, energyTotal > 0 ? `エナ${energyTotal}枚` : null].filter(Boolean).join('・') || 'なし'}
                      </p>
                      {coinNeeded > 0 && <p style={{ color: my.coins >= coinNeeded ? C.coin : C.danger, fontSize: 11, margin: '2px 0 0' }}>手持ちコイン: {my.coins}</p>}
                    </div>
                  </div>
                  {energyTotal > 0 && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>エナゾーンから選択: {selectedKeyCost.size} / {energyTotal}枚</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const c = battleCardMap.get(num);
                          const isSel = selectedKeyCost.has(i);
                          const isWild = isMultiEna(num, battleCards, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped);
                          return (
                            <div key={i} data-testid={`keycost-energy-${i}`} title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined} onClick={() => setSelectedKeyCost(prev => { const next = new Set(prev); if (next.has(i)) { next.delete(i); return next; } if (next.size >= energyTotal) return prev; next.add(i); return next; })}
                              onPointerDown={() => { pickLongPressTimer.current = setTimeout(() => { setExpandedPickImgUrl(c?.ImgURL ?? null); }, 500); }}
                              onPointerUp={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                              onPointerLeave={() => { if (pickLongPressTimer.current) { clearTimeout(pickLongPressTimer.current); pickLongPressTimer.current = null; } }}
                              onContextMenu={e => e.preventDefault()}
                              style={{ position: 'relative', width: 44, height: 62, borderRadius: 3, flexShrink: 0,
                                border: isSel ? '2px solid #f44336' : isWild ? '1px solid #ffcc00' : C.borderCard, cursor: 'pointer', overflow: 'hidden' }}>
                              {c ? <img src={c.ImgURL} alt={c.CardName} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: 7, color: C.textFaint }}>{num}</span></div>}
                              {isWild && !isSel && <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(255,204,0,0.85)', textAlign: 'center' }}><span style={{ fontSize: 7, fontWeight: 'bold', color: '#000' }}>マルチ</span></div>}
                              {isSel && <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.4)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ color: '#fff', fontSize: 18, fontWeight: 'bold' }}>✓</span></div>}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {addSpec && (
                    <AdditionalUseCostPanel spec={addSpec} candidates={addCands} cardMap={battleCardMap}
                      value={addCostPicks} onChange={setAddCostPicks} valid={addOk} />
                  )}
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button onClick={() => { setShowKeyModal(false); setPendingKeyCard(null); setSelectedKeyCost(new Set()); }} disabled={loading}
                      style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
                      キャンセル
                    </button>
                    <button onClick={() => executeKeyPiece(card, selectedKeyCost, addSpec ? addCostPicks : undefined)} disabled={loading || !canAfford}
                      style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none',
                        backgroundColor: (loading || !canAfford) ? C.disabled : '#cc8800',
                        color: C.text, fontSize: 14, fontWeight: 'bold', cursor: (loading || !canAfford) ? 'default' : 'pointer' }}>
                      {isPieceCardType(card.Type) ? '使用' : 'セット'}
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
