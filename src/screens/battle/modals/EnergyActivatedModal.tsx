// エナゾーンACTIVATED（アクセカード）モーダル（ACCE_COST_REDUCTION 軽減つきコスト支払い）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import type { Dispatch, SetStateAction } from 'react';
import type { CardEffect } from '../../../types/effects';
import { collectAcceCostReduction } from '../../../engine/effectEngine';
import { C } from '../../../components/BoardComponents';
import { isEnergyPaymentSelectionValid, energyCostToString, isMultiEna } from '../costs';
import { energyPayEntryLabel } from '../energyPaySource';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { confirmColor, pickCardStyle } from '../pickStyle';
import { PickMark } from './PickMark';

interface EnergyActivatedModalProps {
  ctx: BattleModalCtx;
  pendingEnergyActivated: { cardNum: string; effect: CardEffect } | null;
  setPendingEnergyActivated: Dispatch<SetStateAction<{ cardNum: string; effect: CardEffect } | null>>;
  selectedEnergyActivatedCost: Set<number>;
  setSelectedEnergyActivatedCost: Dispatch<SetStateAction<Set<number>>>;
  executeEnergyActivated: (cardNum: string, effect: CardEffect, costIndices: Set<number>) => void;
}

export function EnergyActivatedModal(p: EnergyActivatedModalProps) {
  const { my, loading, battleCards, battleCardMap, effectsMap, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myEnergyExtraColors, myWholeEnergySubstitutes, myEnergyPayPool, myEnergyTrashSubInfo } = p.ctx;
  const { pendingEnergyActivated, setPendingEnergyActivated, selectedEnergyActivatedCost, setSelectedEnergyActivatedCost, executeEnergyActivated } = p;
  return (
    <>
      {pendingEnergyActivated && createPortal(
        <div
          onClick={() => { setPendingEnergyActivated(null); setSelectedEnergyActivatedCost(new Set()); }}
          style={{ position: 'fixed', inset: 0, zIndex: 4000,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div
            onClick={e => e.stopPropagation()}
            style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(() => {
              const card = battleCardMap.get(pendingEnergyActivated.cardNum);
              const eff = pendingEnergyActivated.effect;
              // ACCE_COST_REDUCTION: WX16-044等が場にある場合、緑コストを1軽減
              const acceGreenReduction = collectAcceCostReduction(my, effectsMap);
              const baseCostItems = eff.cost?.energy ?? [];
              const reducedCostItems = acceGreenReduction > 0
                ? (() => {
                    let rem = acceGreenReduction;
                    return baseCostItems.map(c => {
                      if (rem > 0 && c.color === '緑' && c.count > 0) {
                        const reduce = Math.min(rem, c.count);
                        rem -= reduce;
                        return { ...c, count: c.count - reduce };
                      }
                      return c;
                    }).filter(c => c.count > 0);
                  })()
                : baseCostItems;
              const energyTotal = reducedCostItems.reduce((s, c) => s + c.count, 0);
              // 🔴`parseGrowCost` は《色》×N 形式しか読まない（続き551）＝素の `赤1` では色の照合が効かない。
              const costStr = energyCostToString(reducedCostItems);
              const selectedNums = [...selectedEnergyActivatedCost].map(i => myEnergyPayPool[i].cardNum);
              const canAfford = energyTotal === 0
                ? true
                : isEnergyPaymentSelectionValid({
                  selectedEnergyNums: selectedNums, cards: battleCards, baseCost: costStr,
                  keywordGrants: my.keyword_grants, allMulti: myEnaAllMulti, trashSubWilds: myEnergyTrashSubInfo.wildcardInstIds, trashSubColors: myEnergyTrashSubInfo.colorOverrideMap, stripped: myEnaMultiStripped,
                  colorlessOverrides: myColorlessOverrides, colorSubs: myColorSubs, extraColorMap: myEnergyExtraColors,
                  banColorlessPay: my.cannot_pay_colorless_this_attack_phase,
                  wholeSubstitutes: myWholeEnergySubstitutes,
                });
              return (
                <>
                  <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
                    【アクセ】発動
                  </p>
                  {card && (
                    <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                      <CardThumb card={card} tapZoom style={{ width: 52, height: 72, borderRadius: 4, flexShrink: 0 }} />
                      <div>
                        <p style={{ color: C.text, fontSize: 13, fontWeight: 'bold', margin: '0 0 4px' }}>{card.CardName}</p>
                        <p style={{ color: C.textFaint, fontSize: 11, margin: 0 }}>
                          このカードをエナゾーンからシグニのアクセにする
                        </p>
                        <p style={{ color: C.textFaint, fontSize: 11, margin: '2px 0 0' }}>
                          コスト: {energyTotal > 0 ? reducedCostItems.map(e => `《${e.color}》×${e.count}`).join('') : 'なし'}
                          {acceGreenReduction > 0 && (
                            <span style={{ color: C.success, marginLeft: 4 }}>(《緑》×{acceGreenReduction}軽減)</span>
                          )}
                        </p>
                      </div>
                    </div>
                  )}
                  {energyTotal > 0 && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        エナゾーンから選択: {selectedEnergyActivatedCost.size} / {energyTotal}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const c2 = battleCardMap.get(num);
                          // アクセカード自身は選択対象から除外
                          if (num === pendingEnergyActivated.cardNum) return null;
                          const isSel = selectedEnergyActivatedCost.has(i);
                          const isWild = isMultiEna(num, battleCards, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped);
                          return (
                            <div key={i} title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined}
                              onClick={() => setSelectedEnergyActivatedCost(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (next.size >= energyTotal) return prev;
                                next.add(i); return next;
                              })}
                              style={pickCardStyle({ selected: isSel, mark: isWild ? '#ffcc00' : undefined })}>
                              {c2 ? (
                                <CardThumb card={c2} style={{ width: '100%', height: '100%' }} />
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
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      onClick={() => { setPendingEnergyActivated(null); setSelectedEnergyActivatedCost(new Set()); }}
                      disabled={loading}
                      style={{ flex: 1, padding: '10px 0', borderRadius: 8, border: C.borderUI,
                        backgroundColor: 'transparent', color: C.textSub, fontSize: 13, cursor: 'pointer' }}>
                      キャンセル
                    </button>
                    <button
                      onClick={() => executeEnergyActivated(pendingEnergyActivated.cardNum, eff, selectedEnergyActivatedCost)}
                      disabled={loading || !canAfford}
                      style={{ flex: 2, padding: '10px 0', borderRadius: 8, border: 'none',
                        backgroundColor: confirmColor(!loading && canAfford),
                        color: C.text, fontSize: 14, fontWeight: 'bold',
                        cursor: (loading || !canAfford) ? 'default' : 'pointer' }}>
                      アクセ発動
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
