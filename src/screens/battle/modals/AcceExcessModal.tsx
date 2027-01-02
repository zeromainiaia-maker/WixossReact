// 🆕2026-12-26（公式FAQ `WX16-031`）＝付けられる枚数を超えた【アクセ】から、トラッシュに置く1枚を持ち主が選ぶ（ルール処理＝キャンセルは無い）。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { AcceExcess } from '../rules/acceExcess';
import { CardThumb } from './CardThumb';
import { ModalTitle } from './ModalParts';
import type { BattleModalCtx } from './types';

export function AcceExcessModal(p: { ctx: BattleModalCtx; excess: AcceExcess | null; onPick: (zone: number, card: string) => void }) {
  const { loading, battleCardMap } = p.ctx;
  const ex = p.excess;
  if (!ex) return null;
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 3600,
      backgroundColor: 'rgba(0,0,0,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(95vw, 380px)', textAlign: 'center',
        display: 'flex', flexDirection: 'column', gap: 14 }}>
        <ModalTitle>【アクセ】の枚数を超過</ModalTitle>
        <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
          《{battleCardMap.get(ex.host)?.CardName ?? ex.host}》に付けられる【アクセ】は{ex.limit}枚までです。トラッシュに置く【アクセ】を1枚選択してください。
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'center' }}>
          {ex.cards.map(n => {
            const card = battleCardMap.get(n);
            return (
              <button key={n} data-testid={`acce-excess-${n}`} disabled={loading} onClick={() => p.onPick(ex.zone, n)}
                style={{ width: 92, padding: 4, borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent',
                  color: C.textSub, fontSize: 12, cursor: loading ? 'default' : 'pointer' }}>
                {card && <CardThumb card={card} num={n} style={{ width: '100%' }} />}
                {card?.CardName ?? n}
              </button>
            );
          })}
        </div>
      </div>
    </div>,
    document.body,
  );
}
