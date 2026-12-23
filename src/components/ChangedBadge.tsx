import type { CSSProperties } from 'react';
import type { CardData } from '../types';
import { isChangedCard } from './changedCards';

/** 「変化」の印（効果で別のカードになっている）。カード画像の枠（`position: relative`）の左上に置く。 */
export function ChangedBadge({ card, fontSize = 7, style }: { card: CardData | null | undefined; fontSize?: number; style?: CSSProperties }) {
  if (!isChangedCard(card)) return null;
  return (
    <span data-testid="changed-badge" title={`変化している（元のカード：${card!.changedFrom!.card.CardName}）`}
      style={{
        position: 'absolute', top: 2, left: 2, zIndex: 2, pointerEvents: 'none', userSelect: 'none',
        backgroundColor: 'rgba(0,120,140,0.95)', color: '#fff', fontSize, fontWeight: 'bold', borderRadius: 3,
        padding: '1px 3px', lineHeight: 1, whiteSpace: 'nowrap', ...style,
      }}
    >変化</span>
  );
}
