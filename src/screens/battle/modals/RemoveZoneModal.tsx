// リムーブ選択モーダル。BattleScreen.tsx から Stage 1 で抽出。
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { isResonaType } from '../../../utils/cardType';
import { ZoneTileRow } from './ZoneTile';
import { confirmColor } from '../pickStyle';

interface RemoveZoneModalProps {
  ctx: BattleModalCtx;
  showRemoveModal: boolean;
  setShowRemoveModal: Dispatch<SetStateAction<boolean>>;
  selectedRemoveZones: Set<number>;
  toggleRemoveZone: (zi: number) => void;
  handleRemove: () => void;
}

export function RemoveZoneModal(p: RemoveZoneModalProps) {
  const { my, loading, battleCardMap } = p.ctx;
  const { showRemoveModal, setShowRemoveModal, selectedRemoveZones, toggleRemoveZone, handleRemove } = p;
  return (
    <>
      {showRemoveModal && createPortal(
        <div onClick={() => setShowRemoveModal(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 3500,
            backgroundColor: 'rgba(0,0,0,0.88)',
            display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div onClick={e => e.stopPropagation()}
            style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '24px 20px', width: 'min(95vw, 380px)', textAlign: 'center',
              display: 'flex', flexDirection: 'column', gap: 14 }}>
            <p style={{ color: C.textSub, fontSize: 15, fontWeight: 'bold', margin: 0 }}>リムーブ</p>
            <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
              トラッシュに送るゾーンを選択（レゾナ不可）
            </p>
            <ZoneTileRow state={my} mine cardMap={battleCardMap} loading={loading}
              view={zi => {
                const top = my.field.signi[zi]?.at(-1);
                const isResona = isResonaType(top ? battleCardMap.get(top)?.Type : undefined); // レゾナクラフトも含む
                return { disabled: !top || isResona, selected: selectedRemoveZones.has(zi), kind: 'pay',
                  note: isResona ? 'レゾナ' : undefined, danger: isResona, onPick: () => toggleRemoveZone(zi) };
              }} />
            <button onClick={handleRemove}
              disabled={loading || selectedRemoveZones.size === 0}
              style={{ padding: '11px 0', borderRadius: 8, border: 'none',
                backgroundColor: confirmColor(selectedRemoveZones.size > 0, true),
                color: C.text, fontSize: 14, fontWeight: 'bold',
                cursor: (loading || selectedRemoveZones.size === 0) ? 'default' : 'pointer' }}>
              {selectedRemoveZones.size > 0 ? `${selectedRemoveZones.size}枚をトラッシュへ` : 'ゾーンを選択してください'}
            </button>
            <button onClick={() => setShowRemoveModal(false)}
              style={{ padding: '8px 0', borderRadius: 8, border: C.borderUI,
                backgroundColor: 'transparent', color: C.textDim, cursor: 'pointer', fontSize: 13 }}>
              キャンセル
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
