// アタックの《無》コストをどのエナで払うか選ぶ（2026-12-24・旧＝エナの末尾から自動）。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { CostCardPicker } from './CostCardPicker';
import { confirmColor } from '../pickStyle';
import { backdropCancel } from '../modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalTitle } from './ModalParts';

export function AttackEnergyCostModal(p: {
  ctx: BattleModalCtx;
  payment: { cardNum: string; count: number } | null;
  onPay: (picks: string[]) => void;
  onCancel: () => void;
}) {
  const { my, loading, battleCardMap } = p.ctx;
  const [sel, setSel] = useState<{ owner: unknown; picks: string[] }>({ owner: null, picks: [] });
  const payment = p.payment;
  if (!payment) return null;
  const picks = sel.owner === payment ? sel.picks : [];
  const ready = picks.length === payment.count;
  return createPortal(
    <div {...backdropCancel(p.onCancel, loading)} style={{ position: 'fixed', inset: 0, zIndex: 3600, backgroundColor: 'rgba(0,0,0,0.92)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div data-testid="attack-energy-cost-modal" style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
          padding: '20px 16px', width: 'min(92vw, 380px)', maxHeight: '85vh',
          display: 'flex', flexDirection: 'column', gap: 12 }}>
        <ModalTitle>{battleCardMap.get(payment.cardNum)?.CardName ?? payment.cardNum} のアタックのコスト</ModalTitle>
        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <CostCardPicker label={`《無×${payment.count}》を支払うエナを選択`} candidates={my.energy} count={payment.count}
            cardMap={battleCardMap} testIdPrefix="attack-energy" value={picks}
            onChange={next => setSel({ owner: payment, picks: next })} />
        </div>
        <div style={MODAL_BUTTONS}>
          <CancelButton onClick={p.onCancel} loading={loading} testId="attack-energy-cancel" />
          <button onClick={() => p.onPay(picks)} disabled={loading || !ready} data-testid="attack-energy-pay"
            style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none', backgroundColor: confirmColor(ready, true),
              color: C.text, fontSize: 14, fontWeight: 'bold', cursor: (loading || !ready) ? 'default' : 'pointer' }}>
            支払ってアタックする
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
