import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { attackFieldTrashSelectableZones, lrigAttackFieldTrashSelectableZones } from '../attackFieldTrashCost';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { PICK_SIZE, PICK_TINT, confirmColor, pickBorder } from '../pickStyle';

interface AttackFieldTrashCostModalProps {
  ctx: BattleModalCtx;
  payment: { zoneIndex: number; targetOpZone?: number; cardNum: string; count: number;
    forLrig?: boolean; lrigSlot?: 'center' | 'assist_l' | 'assist_r' } | null;
  selectedZones: Set<number>;
  setSelectedZones: Dispatch<SetStateAction<Set<number>>>;
  onPay: () => void;
  onCancel: () => void;
}

export function AttackFieldTrashCostModal(p: AttackFieldTrashCostModalProps) {
  const { my, op, effectsMap, loading, battleCardMap } = p.ctx;
  // ⚠**ルリグ版は自己除外しない**＝原文は「あなたのシグニ１体」で「他の」が無い。
  const candidates = !p.payment ? []
    : p.payment.forLrig
      ? lrigAttackFieldTrashSelectableZones(my, p.payment.count, battleCardMap)
      : attackFieldTrashSelectableZones(my, p.payment.cardNum, battleCardMap, { defender: op, effectsMap });
  return p.payment ? createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 3600, backgroundColor: 'rgba(0,0,0,0.92)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
          padding: '20px 16px', width: 'min(92vw, 420px)', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ color: C.danger, fontSize: 14, fontWeight: 'bold', margin: 0 }}>
          {battleCardMap.get(p.payment.cardNum)?.CardName ?? p.payment.cardNum} のアタック解除コスト
        </p>
        <p style={{ color: C.textMuted, fontSize: 12, margin: 0 }}>
          {p.payment.forLrig ? '' : '他の'}シグニを{p.payment.count}体、場からトラッシュに置きます（{p.selectedZones.size}/{p.payment.count}体選択中）
        </p>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
          {candidates.map(zone => {
            const num = my.field.signi[zone]?.at(-1);
            if (!num) return null;
            const card = battleCardMap.get(num);
            const selected = p.selectedZones.has(zone);
            return (
              <button key={zone} onClick={() => p.setSelectedZones(prev => {
                const next = new Set(prev);
                if (next.has(zone)) next.delete(zone);
                else if (next.size < p.payment!.count) next.add(zone);
                return next;
              })} style={{ padding: 4, borderRadius: 6, cursor: 'pointer',
                border: pickBorder(selected, 'pay'),
                backgroundColor: selected ? PICK_TINT.pay : C.bgButton }}>
                {card
                  ? <CardThumb card={card} style={PICK_SIZE} />
                  : <span style={{ color: C.text }}>{num}</span>}
              </button>
            );
          })}
        </div>
        <button onClick={p.onPay} disabled={loading || p.selectedZones.size !== p.payment.count}
          style={{ padding: '11px 0', borderRadius: 8, border: 'none',
            backgroundColor: confirmColor(p.selectedZones.size === p.payment.count, true),
            color: C.text, fontSize: 14, fontWeight: 'bold' }}>
          {p.payment.count}体をトラッシュに置いてアタックする
        </button>
        <button onClick={p.onCancel} disabled={loading}
          style={{ padding: '9px 0', borderRadius: 8, border: C.borderUI,
            backgroundColor: 'transparent', color: C.textDim, fontSize: 13 }}>
          キャンセル
        </button>
      </div>
    </div>,
    document.body,
  ) : null;
}
