// マリガン用カード（タップで選択、右上のボタンで拡大）。BattleScreen.tsx から Stage 0 で抽出。
import type { CardData } from '../../types';
import { getCardNum } from '../../engine/effectExecutor';
import { C } from '../../components/BoardComponents';
import { MisprintBadge } from '../../components/Misprint';
import { CardThumb } from './modals/CardThumb';
import { CARD_SIZE } from './ui/cardSizes';

export function MulliganCard({ cardNum, cards, selected, onToggle }: {
  cardNum: string;
  cards: CardData[];
  selected: boolean;
  onToggle: () => void;
}) {
  const card = cards.find(c => c.CardNum === getCardNum(cardNum));
  return (
    <div data-testid="mulligan-card" onClick={onToggle} onContextMenu={e => e.preventDefault()}
      style={{
        ...CARD_SIZE.mulligan, position: 'relative', flexShrink: 0, borderRadius: 6,
        overflow: 'hidden', userSelect: 'none', touchAction: 'manipulation', boxSizing: 'border-box',
        border: selected ? C.borderMulliganSel : C.borderMulligan,
        cursor: 'pointer',
      }}>
      {card ? (
        <CardThumb card={card} style={{ width: '100%', height: '100%' }} />
      ) : (
        <div style={{ width: '100%', height: '100%', backgroundColor: C.bgButton, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <span style={{ fontSize: 9, color: C.textFaint, textAlign: 'center', padding: 4 }}>{cardNum}</span>
        </div>
      )}
      {/* 拡大ボタン（右上）と重ならないよう下げる */}
      <MisprintBadge card={card} size={18} style={{ top: 26 }} />
      {selected && (
        <div style={{
          position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.4)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
        }}>
          <span style={{ fontSize: 12, fontWeight: 'bold', color: C.text, textShadow: '0 1px 4px #000' }}>戻す</span>
        </div>
      )}
    </div>
  );
}
