// 🆕2026-12-22（ユーザー要望）＝対戦画面の窓の共通部品（題名・使うカードの行・下のボタン）。
// 取り消しボタンの言葉と背景を押したときの動きの決まりは `../modalBackdrop.ts`。
import type { CSSProperties, ReactNode } from 'react';
import { C } from '../../../components/BoardComponents';
import type { CardData } from '../../../types';
import { CardThumb } from './CardThumb';
import { CARD_SIZE } from '../ui/cardSizes';
import { btnPx } from '../../../utils/battleSettings';

export function ModalTitle({ children, color = C.textSub }: { children: ReactNode; color?: string }) {
  return <p style={{ color, fontSize: 15, fontWeight: 'bold', margin: 0, textAlign: 'center' }}>{children}</p>;
}

/** 使うカードの画像と名前。`children`＝コストなどの説明。 */
export function ModalCardHead({ card, children }: { card: CardData; children?: ReactNode }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', textAlign: 'left' }}>
      <CardThumb card={card} tapZoom style={{ ...CARD_SIZE.pick, borderRadius: 4, flexShrink: 0 }} />
      <div style={{ minWidth: 0 }}>
        <p style={{ color: C.text, fontSize: 13, fontWeight: 'bold', margin: '0 0 4px' }}>{card.CardName}</p>
        {children}
      </div>
    </div>
  );
}

/** 下のボタンの並び＝左に取り消し・右に決定（`MODAL_CONFIRM`＝大きさはゲーム設定で変わる）。 */
export const MODAL_BUTTONS: CSSProperties = { display: 'flex', gap: 8, flexShrink: 0 };
export const MODAL_CONFIRM: CSSProperties = { flex: 2, padding: `${btnPx(11)} 8px`, fontSize: btnPx(14) };

export function CancelButton({ onClick, loading = false, label = 'キャンセル', testId }: {
  onClick: () => void; loading?: boolean; label?: 'キャンセル' | '戻る' | 'スキップ'; testId?: string;
}) {
  return (
    <button data-testid={testId} onClick={onClick} disabled={loading}
      style={{ flex: 1, padding: '11px 0', borderRadius: 8, border: C.borderUI, backgroundColor: 'transparent',
        color: C.textSub, fontSize: 13, cursor: loading ? 'default' : 'pointer' }}>
      {label}
    </button>
  );
}
