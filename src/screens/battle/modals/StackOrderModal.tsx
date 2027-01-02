// 効果スタック 整列モーダル。BattleScreen.tsx から Stage 1 で抽出。
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { abilityTextOfSource } from '../ui/effectSourceInfo';
import type { BattleModalCtx } from './types';
import { CardThumb } from './CardThumb';
import { CARD_SIZE } from '../ui/cardSizes';

interface StackOrderModalProps {
  ctx: BattleModalCtx;
  stackOrderIds: string[];
  setStackOrderIds: Dispatch<SetStateAction<string[]>>;
  handleConfirmStackOrder: (orderedIds: string[]) => void;
}

export function StackOrderModal(p: StackOrderModalProps) {
  const { bs, user, loading, battleCardMap } = p.ctx;
  const { stackOrderIds, setStackOrderIds, handleConfirmStackOrder } = p;
  if (!bs.effect_stack || !user) return null;
  if (bs.pending_effect) return null;   // 🆕2026-12-23＝効果の途中の選択が先（残りの誘発も集まってから順番を選ぶ）
  const stack = bs.effect_stack;
  const isTurnPlayer = bs.active_user_id === user.id;
  const myPending = isTurnPlayer ? stack.pendingTurn : stack.pendingOpp;
  const needOrder = isTurnPlayer ? !stack.orderTurnDone : !stack.orderOppDone;
  if (!needOrder || myPending.length <= 1) return null;

  const ordered = stackOrderIds
    .map(id => myPending.find(e => e.id === id))
    .filter((e): e is NonNullable<typeof e> => !!e);

  // コストで誘発した【自】は、その能力より前へは動かせない（`effectStack.keepAfter` と同じ決まり）。
  const stuck = (idx: number) => idx > 0 && ordered[idx]?.afterEntryId === ordered[idx - 1]?.id;
  const moveUp = (idx: number) => {
    if (idx === 0 || stuck(idx)) return;
    const next = [...stackOrderIds];
    [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
    setStackOrderIds(next);
  };
  const moveDown = (idx: number) => {
    if (idx >= stackOrderIds.length - 1 || stuck(idx + 1)) return;
    const next = [...stackOrderIds];
    [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
    setStackOrderIds(next);
  };

  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 4100,
      backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
          padding: '20px 16px', width: 'min(95vw, 420px)', maxHeight: '88vh',
          display: 'flex', flexDirection: 'column', gap: 12 }}>
        <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>
          効果の発動順序を決めてください
        </p>
        <p style={{ color: C.text, fontSize: 12, margin: 0, textAlign: 'center' }}>
          ↑↓ ボタンで順序を変更し「確定」を押してください
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, overflowY: 'auto', minHeight: 0 }}>
          {ordered.map((entry, idx) => {
            const card = battleCardMap.get(entry.cardNum);
            // 🆕2026-12-22＝同じカードの能力が2つ並ぶと、名前だけではどちらか分からない（報告 abcd9534）＝文面も出す。
            const text = abilityTextOfSource(entry.cardNum, entry.abilityEffectId ?? entry.effectId, battleCardMap);
            return (
              <div key={entry.id}
                style={{ display: 'flex', alignItems: 'center', gap: 8,
                  backgroundColor: C.bgButton, borderRadius: 8, padding: '6px 10px' }}>
                <span style={{ color: C.textFaint, fontSize: 12, minWidth: 20, textAlign: 'center' }}>
                  {idx + 1}
                </span>
                {card && (
                  <CardThumb card={card} num={entry.cardNum} tapZoom style={{ ...CARD_SIZE.row, borderRadius: 3, flexShrink: 0 }} />
                )}
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
                  <span style={{ color: C.text, fontSize: 12 }}>{entry.label}</span>
                  {text && (
                    <span data-testid="stack-order-text" style={{ color: C.textSub, fontSize: 11, lineHeight: 1.45, maxHeight: 80, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>{text}</span>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                  <button onClick={() => moveUp(idx)} disabled={idx === 0 || stuck(idx) || loading}
                    style={{ padding: '2px 8px', borderRadius: 4, border: 'none',
                      backgroundColor: idx === 0 || stuck(idx) ? C.disabled : C.bgButton,
                      color: C.text, cursor: idx === 0 || stuck(idx) ? 'default' : 'pointer', fontSize: 12 }}>
                    ↑
                  </button>
                  <button onClick={() => moveDown(idx)} disabled={idx >= ordered.length - 1 || stuck(idx + 1) || loading}
                    style={{ padding: '2px 8px', borderRadius: 4, border: 'none',
                      backgroundColor: idx >= ordered.length - 1 || stuck(idx + 1) ? C.disabled : C.bgButton,
                      color: C.text, cursor: idx >= ordered.length - 1 || stuck(idx + 1) ? 'default' : 'pointer', fontSize: 12 }}>
                    ↓
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <button
          onClick={() => handleConfirmStackOrder(stackOrderIds)}
          disabled={loading}
          style={{ padding: '12px 0', borderRadius: 8, border: 'none',
            backgroundColor: loading ? C.disabled : C.success,
            color: C.text, fontSize: 14, fontWeight: 'bold',
            cursor: loading ? 'default' : 'pointer' }}>
          発動順序を確定
        </button>
      </div>
    </div>,
    document.body,
  );
}
