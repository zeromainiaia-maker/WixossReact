// リムーブ選択モーダル。BattleScreen.tsx から Stage 1 で抽出。
import { isSelfTrashBanned } from '../../../engine/zoneColors';
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { isResonaType } from '../../../utils/cardType';
import { ZoneTileRow } from './ZoneTile';
import { confirmColor } from '../pickStyle';
import { backdropCancel } from '../modalBackdrop';
import { CancelButton, MODAL_BUTTONS, MODAL_CONFIRM, ModalTitle } from './ModalParts';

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
        <div {...backdropCancel(() => setShowRemoveModal(false), loading)}
          style={{ position: 'fixed', inset: 0, zIndex: 3500,
            backgroundColor: 'rgba(0,0,0,0.88)',
            display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
              padding: '24px 20px', width: 'min(95vw, 380px)', textAlign: 'center',
              display: 'flex', flexDirection: 'column', gap: 14 }}>
            <ModalTitle>リムーブ</ModalTitle>
            <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>
              トラッシュに送るゾーンを選択（レゾナ不可）
            </p>
            <ZoneTileRow state={my} mine cardMap={battleCardMap} loading={loading}
              view={zi => {
                const top = my.field.signi[zi]?.at(-1);
                const isResona = isResonaType(top ? battleCardMap.get(top)?.Type : undefined); // レゾナクラフトも含む
                const banned = isSelfTrashBanned(battleCardMap, top);
                return { disabled: !top || isResona || banned, selected: selectedRemoveZones.has(zi), kind: 'pay',
                  note: isResona ? 'レゾナ' : banned ? '置けない' : undefined, danger: isResona || banned, onPick: () => toggleRemoveZone(zi) };
              }} />
            <div style={MODAL_BUTTONS}>
              <CancelButton onClick={() => setShowRemoveModal(false)} loading={loading} />
              <button onClick={handleRemove}
                disabled={loading || selectedRemoveZones.size === 0}
                style={{ ...MODAL_CONFIRM, borderRadius: 8, border: 'none',
                  backgroundColor: confirmColor(selectedRemoveZones.size > 0, true),
                  color: C.text, fontSize: 14, fontWeight: 'bold',
                  cursor: (loading || selectedRemoveZones.size === 0) ? 'default' : 'pointer' }}>
                {selectedRemoveZones.size > 0 ? `${selectedRemoveZones.size}枚をトラッシュへ` : 'ゾーンを選択してください'}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
