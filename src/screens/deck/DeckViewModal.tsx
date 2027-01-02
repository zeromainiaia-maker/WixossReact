import { useMemo, useState } from 'react';
import type { CardData, Deck } from '../../types';
import { CardModal } from '../../components/BoardComponents';
import { getGridImgUrl, isLandscapeCard } from './cardListStyles';
import { deckTokensOf } from '../../utils/cardTokens';
import { deckSummary, mainDeckSections, sortLrigEntries } from './deckDisplayOrder';

/** デッキの中身を見るだけの窓（並びはデッキ編集画面と同じ・カードを押すと拡大）。 */
export function DeckViewModal({ deck, cards, onClose }: { deck: Deck; cards: CardData[]; onClose: () => void }) {
  const [zoom, setZoom] = useState<CardData | null>(null);
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c])), [cards]);
  const sections = useMemo(() => {
    const { lbYes, lbNo } = mainDeckSections(deck.mainDeck, cardMap);
    return [
      { key: 'lrig', title: 'ルリグデッキ', entries: sortLrigEntries(deckSummary(deck.lrigDeck), cardMap) },
      { key: 'tokens', title: '使うトークン', entries: deckTokensOf([...deck.lrigDeck, ...deck.mainDeck], n => cardMap.get(n)).map((t): [string, number] => [t.CardNum, 1]) },
      { key: 'lb', title: 'メインデッキ（ライフバーストあり）', entries: lbYes },
      { key: 'nolb', title: 'メインデッキ（ライフバーストなし）', entries: lbNo },
    ].filter(s => s.entries.length > 0);
  }, [deck, cardMap]);

  // ⚠拡大表示は窓の外に置く＝拡大を閉じる操作が、この窓の「外側を押したら閉じる」へ伝わらないように。
  return (
    <>
      <div data-testid="deck-view-backdrop" onClick={onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 310 }}>
        <div data-testid="deck-view-modal" onClick={e => e.stopPropagation()} style={{
          backgroundColor: '#1a1a2e', borderRadius: 12, padding: 16, width: 'min(94vw, 480px)', maxHeight: '88vh', boxSizing: 'border-box',
          display: 'flex', flexDirection: 'column', gap: 10, border: '1px solid #444', color: '#ddd', fontSize: 13,
        }}>
          <h3 style={{ color: '#fff', fontSize: 15, margin: 0, textAlign: 'center', overflowWrap: 'anywhere' }}>{deck.name}</h3>
          <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, minHeight: 0 }}>
            {sections.map(s => (
              <section key={s.key} data-testid={`deck-view-${s.key}`}>
                <p style={{ margin: '0 0 6px', color: '#bbb', fontSize: 12 }}>{s.title}　{s.entries.reduce((n, [, c]) => n + c, 0)}{s.key === 'tokens' ? '種' : '枚'}</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))', gap: 6 }}>
                  {s.entries.map(([num, count]) => {
                    const card = cardMap.get(num);
                    const wide = !!card && isLandscapeCard(card);
                    return (
                      <button key={num} data-testid={`deck-view-card-${num}`} title={card?.CardName ?? num} disabled={!card} onClick={() => card && setZoom(card)}
                        style={{ position: 'relative', padding: 0, border: 'none', background: 'none', cursor: card ? 'pointer' : 'default', lineHeight: 0, gridColumn: wide ? 'span 2' : undefined }}>
                        <img src={card ? getGridImgUrl(card.ImgURL, 104, wide) : '/ErrerCard.webp'} alt={card?.CardName ?? num} loading="lazy"
                          style={{ width: '100%', aspectRatio: wide ? '7 / 5' : '5 / 7', objectFit: 'cover', borderRadius: 4, display: 'block' }}
                          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
                        {s.key !== 'tokens' && <span style={{ position: 'absolute', right: 2, bottom: 2, padding: '2px 6px', borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.85)', color: '#fff', fontSize: 12, fontWeight: 'bold', lineHeight: 1.3 }}>×{count}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
          <button data-testid="deck-view-close" onClick={onClose} style={{ padding: 12, borderRadius: 8, border: '1px solid #555', backgroundColor: 'transparent', color: '#fff', fontSize: 14, cursor: 'pointer', flexShrink: 0 }}>閉じる</button>
        </div>
      </div>
      {zoom && <CardModal card={zoom} onClose={() => setZoom(null)} />}
    </>
  );
}
