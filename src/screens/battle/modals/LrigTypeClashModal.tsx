// 🆕2026-12-26（§5.3 `O-618`・公式FAQ `WX24-P2-043`）＝同じルリグタイプのアシストルリグが2体並んだとき、ルリグトラッシュに置く1体を持ち主が選ぶ（ルール処理＝キャンセルは無い）。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { AssistSide, LrigTypeClash } from '../attack/lrigTypeClash';
import { CardThumb } from './CardThumb';
import { ModalTitle } from './ModalParts';
import type { BattleModalCtx } from './types';

export function LrigTypeClashModal(p: { ctx: BattleModalCtx; clash: LrigTypeClash | null; onPick: (side: AssistSide) => void }) {
  const { loading, battleCardMap, my } = p.ctx;
  if (!p.clash) return null;
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 3600,
      backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(95vw, 380px)', textAlign: 'center',
        display: 'flex', flexDirection: 'column', gap: 14 }}>
        <ModalTitle>ルリグタイプの重複</ModalTitle>
        <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
          同じルリグタイプのルリグは場に1体までです。下のカードごとルリグトラッシュに置くアシストルリグを1体選択してください。
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          {p.clash.choice.map(side => {
            const num = (side === 'l' ? my.field.assist_lrig_l : my.field.assist_lrig_r)?.at(-1);
            const card = num ? battleCardMap.get(num) : undefined;
            return (
              <button key={side} data-testid={`lrig-type-clash-${side}`} disabled={loading} onClick={() => p.onPick(side)}
                style={{ width: 110, padding: 4, borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent',
                  color: C.textSub, fontSize: 12, cursor: loading ? 'default' : 'pointer' }}>
                {card && <CardThumb card={card} num={num} style={{ width: '100%' }} />}
                {card?.CardName ?? num}（{side === 'l' ? '左' : '右'}）
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
