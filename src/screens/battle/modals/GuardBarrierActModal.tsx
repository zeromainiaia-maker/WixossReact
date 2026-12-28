// v0.278: WX25-P2-001 付与【起】 ガードシグニ捨て→ルリグバリア モーダル。BattleScreen.tsx から Stage 1 で抽出。
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { canCardGuard } from '../guard';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { confirmColor, pickCardStyle } from '../pickStyle';
import { PickMark } from './PickMark';
import { backdropCancel } from '../modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalTitle } from './ModalParts';

interface GuardBarrierActModalProps {
  ctx: BattleModalCtx;
  pendingGuardBarrierAct: boolean;
  setPendingGuardBarrierAct: Dispatch<SetStateAction<boolean>>;
  selectedBarrierGuardCard: number | null;
  setSelectedBarrierGuardCard: Dispatch<SetStateAction<number | null>>;
  executeGuardBarrierAct: (handIndex: number) => void;
}

export function GuardBarrierActModal(p: GuardBarrierActModalProps) {
  const { my, loading, battleCardMap, effectsMap } = p.ctx;
  const { pendingGuardBarrierAct, setPendingGuardBarrierAct, selectedBarrierGuardCard, setSelectedBarrierGuardCard, executeGuardBarrierAct } = p;
  const cancel = () => {
    setPendingGuardBarrierAct(false);
    setSelectedBarrierGuardCard(null);
  };
  return (
    <>
      {pendingGuardBarrierAct && createPortal(
        <div {...backdropCancel(cancel, loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 3500,
            backgroundColor: 'rgba(0,0,0,0.92)',
            display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '20px 16px', width: 'min(92vw, 360px)', maxHeight: '85vh',
              display: 'flex', flexDirection: 'column', gap: 12 }}>
            <ModalTitle>ルリグバリア付与</ModalTitle>
            <p style={{ color: C.textMuted, fontSize: 12, margin: 0 }}>
              手札の《ガードアイコン》を持つシグニを1枚捨てる → ルリグバリア+1
            </p>
            <p style={{ color: C.text, fontSize: 12, margin: 0 }}>
              ガードシグニを選択: {selectedBarrierGuardCard !== null ? '1枚選択中' : '未選択'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, overflowY: 'auto', maxHeight: 180 }}>
              {my.hand.map((num, i) => {
                const c = battleCardMap.get(num);
                const isGuard = canCardGuard(num, my, battleCardMap, effectsMap);
                const isSel = selectedBarrierGuardCard === i;
                return (
                  <div key={i}
                    onClick={() => isGuard && setSelectedBarrierGuardCard(isSel ? null : i)}
                    onContextMenu={e => e.preventDefault()}
                    style={pickCardStyle({ selected: isSel, enabled: isGuard })}>
                    {c
                      ? <CardThumb card={c} num={num} style={{ width: '100%', height: '100%' }} />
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
            <div style={MODAL_BUTTONS}>
              <CancelButton onClick={cancel} loading={loading} />
              <button
                onClick={() => selectedBarrierGuardCard !== null && executeGuardBarrierAct(selectedBarrierGuardCard)}
                disabled={loading || selectedBarrierGuardCard === null}
                style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                  backgroundColor: confirmColor(selectedBarrierGuardCard !== null),
                  color: C.text, fontSize: 14, fontWeight: 'bold',
                  cursor: (loading || selectedBarrierGuardCard === null) ? 'default' : 'pointer' }}>
                ガードシグニを捨ててバリア付与
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
