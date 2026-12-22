// アシストルリグ 起動効果モーダル（【起】コスト＝エナ＋手札捨て＋ウィルス除去）。BattleScreen.tsx から Stage 1 で抽出。
import { createPortal } from 'react-dom';
import { useState, type Dispatch, type SetStateAction } from 'react';
import type { CardEffect } from '../../../types/effects';
import { C } from '../../../components/BoardComponents';
import { isEnergyPaymentSelectionValid, isMultiEna, oppVirusChoiceNeeded } from '../costs';
import { OppVirusPicker } from './OppVirusPicker';
import { energyPayEntryLabel } from '../energyPaySource';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { confirmColor, pickCardStyle } from '../pickStyle';
import { PickMark } from './PickMark';
import { backdropCancel } from '../modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalCardHead, ModalTitle } from './ModalParts';

interface AssistActivatedModalProps {
  ctx: BattleModalCtx;
  pendingAssistActivated: { cardNum: string; effect: CardEffect } | null;
  setPendingAssistActivated: Dispatch<SetStateAction<{ cardNum: string; effect: CardEffect } | null>>;
  selectedAssistActivatedCost: Set<number>;
  setSelectedAssistActivatedCost: Dispatch<SetStateAction<Set<number>>>;
  selectedAssistActivatedDiscard: Set<number>;
  setSelectedAssistActivatedDiscard: Dispatch<SetStateAction<Set<number>>>;
  executeAssistActivated: (cardNum: string, effect: CardEffect, costIndices: Set<number>, discardIndices?: Set<number>, virusZones?: number[]) => void;
}

export function AssistActivatedModal(p: AssistActivatedModalProps) {
  // 🆕2026-09-29＝取り除く【ウィルス】のゾーン（カード＋効果ごと）
  const [virusPick, setVirusPick] = useState<{ key: string; zones: number[] }>({ key: '', zones: [] });
  const { my, op, loading, battleCards, battleCardMap, myEnaAllMulti, myEnaMultiStripped, myColorlessOverrides, myColorSubs, myEnergyExtraColors, myWholeEnergySubstitutes , myEnergyPayPool, myEnergyTrashSubInfo } = p.ctx;
  const { pendingAssistActivated, setPendingAssistActivated, selectedAssistActivatedCost, setSelectedAssistActivatedCost, selectedAssistActivatedDiscard, setSelectedAssistActivatedDiscard, executeAssistActivated } = p;
  const cancel = () => {
    setPendingAssistActivated(null);
    setSelectedAssistActivatedCost(new Set());
    setSelectedAssistActivatedDiscard(new Set());
  };
  return (
    <>
      {pendingAssistActivated && createPortal(
        <div {...backdropCancel(cancel, loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(95vw, 400px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            {(() => {
              const card = battleCardMap.get(pendingAssistActivated.cardNum);
              const eff = pendingAssistActivated.effect;
              const energyTotal = (eff.cost?.energy ?? []).reduce((s, c) => s + c.count, 0);
              const discardNeeded = eff.cost?.discard ?? 0;
              const costStr = (eff.cost?.energy ?? []).map(e => `《${e.color}》×${e.count}`).join('') || '';
              const selectedNums = [...selectedAssistActivatedCost].map(i => myEnergyPayPool[i].cardNum);
              const energyOk = energyTotal === 0 || isEnergyPaymentSelectionValid({
                selectedEnergyNums: selectedNums, cards: battleCards, baseCost: costStr,
                keywordGrants: my.keyword_grants, allMulti: myEnaAllMulti, trashSubWilds: myEnergyTrashSubInfo.wildcardInstIds, trashSubColors: myEnergyTrashSubInfo.colorOverrideMap, stripped: myEnaMultiStripped,
                colorlessOverrides: myColorlessOverrides, colorSubs: myColorSubs, extraColorMap: myEnergyExtraColors,
                banColorlessPay: my.cannot_pay_colorless_this_attack_phase,
                wholeSubstitutes: myWholeEnergySubstitutes,
              });
              const virusNeededAssist = eff.cost?.removeOppVirus ?? 0;
              const virusOkAssist = virusNeededAssist === 0 || (op.field.signi_virus ?? []).reduce((s, v) => s + v, 0) >= virusNeededAssist;
              const virusKeyAssist = `${pendingAssistActivated.cardNum}:${eff.effectId}`;
              const virusNeedSelectAssist = oppVirusChoiceNeeded(op, virusNeededAssist);
              const virusZonesAssist = virusPick.key === virusKeyAssist ? virusPick.zones : [];
              const canAfford = energyOk && selectedAssistActivatedDiscard.size >= discardNeeded && virusOkAssist
                && (!virusNeedSelectAssist || virusZonesAssist.length === virusNeededAssist);
              return (
                <>
                  <ModalTitle>アシスト【起】効果を発動</ModalTitle>
                  {card && (
                    <ModalCardHead card={card}>
                      <p style={{ color: C.textDim, fontSize: 11, margin: 0 }}>コスト: {[
                        energyTotal > 0 ? `エナ${energyTotal}枚` : null,
                        discardNeeded > 0 ? `手札${discardNeeded}枚` : null,
                        virusNeededAssist > 0 ? `相手の【ウィルス】${virusNeededAssist}個除去（現在${(op.field.signi_virus ?? []).reduce((s, v) => s + v, 0)}個）` : null,
                      ].filter(Boolean).join('・') || 'なし'}</p>
                    </ModalCardHead>
                  )}
                  {energyTotal > 0 && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>エナゾーンから選択: {selectedAssistActivatedCost.size} / {energyTotal}枚</p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {myEnergyPayPool.map((payEntry, i) => {
                          const num = payEntry.cardNum;
                          const c = battleCardMap.get(num);
                          const isSel = selectedAssistActivatedCost.has(i);
                          const isWild = isMultiEna(num, battleCards, my.keyword_grants, myEnaAllMulti, myEnaMultiStripped);
                          return (
                            <div key={i} title={energyPayEntryLabel(payEntry, battleCardMap) ?? undefined} onClick={() => setSelectedAssistActivatedCost(prev => { const next = new Set(prev); if (next.has(i)) { next.delete(i); return next; } if (next.size >= energyTotal) return prev; next.add(i); return next; })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel, mark: isWild ? '#ffcc00' : undefined })}>
                              {c ? <CardThumb card={c} style={{ width: '100%', height: '100%' }} />
                                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: 7, color: C.textFaint }}>{num}</span></div>}
                              {isWild && !isSel && <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: 'rgba(255,204,0,0.85)', textAlign: 'center' }}><span style={{ fontSize: 7, fontWeight: 'bold', color: '#000' }}>マルチ</span></div>}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {discardNeeded > 0 && (
                    <>
                      <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
                        手札から捨てるカードを選択: {selectedAssistActivatedDiscard.size} / {discardNeeded}枚
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
                        {my.hand.map((num, i) => {
                          const c = battleCardMap.get(num);
                          const isSel = selectedAssistActivatedDiscard.has(i);
                          return (
                            <div key={i}
                              onClick={() => setSelectedAssistActivatedDiscard(prev => {
                                const next = new Set(prev);
                                if (next.has(i)) { next.delete(i); return next; }
                                if (next.size >= discardNeeded) return prev;
                                next.add(i); return next;
                              })}
                              onContextMenu={e => e.preventDefault()}
                              style={pickCardStyle({ selected: isSel })}>
                              {c ? <CardThumb card={c} style={{ width: '100%', height: '100%' }} />
                                 : <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ fontSize: 7, color: C.textFaint }}>{num}</span></div>}
                              {isSel && <PickMark />}
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                  {virusNeedSelectAssist && (
                    <OppVirusPicker op={op} count={virusNeededAssist} cardMap={battleCardMap}
                      value={virusZonesAssist} onChange={zones => setVirusPick({ key: virusKeyAssist, zones })} />
                  )}
                  <div style={MODAL_BUTTONS}>
                    <CancelButton onClick={cancel} loading={loading} />
                    <button onClick={() => executeAssistActivated(pendingAssistActivated.cardNum, eff, selectedAssistActivatedCost, selectedAssistActivatedDiscard, virusZonesAssist)} disabled={loading || !canAfford}
                      style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                        backgroundColor: confirmColor(!loading && canAfford),
                        color: C.text, fontSize: 14, fontWeight: 'bold', cursor: (loading || !canAfford) ? 'default' : 'pointer' }}>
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
