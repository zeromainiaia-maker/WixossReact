import { useMemo, useState } from 'react';
import type { CardData } from '../types';
import { DECK_FORMATS, DECK_FORMAT_JA } from '../utils/deckFormat';
import { FORMAT_ALIAS, FORMAT_HIGHLIGHT, FORMAT_PACKS, formatExceptionGroups } from '../utils/deckFormatGuide';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { CardZoom, Row, Tile } from './CardTileZoom';

interface Props {
  cards: CardData[];
  variantCards?: CardData[];
  onClose: () => void;
}

const note: React.CSSProperties = { fontSize: 12, color: '#9a93b0', margin: '0 0 8px', lineHeight: 1.6 };
const label: React.CSSProperties = { fontSize: 13, fontWeight: 'bold', color: '#ddd', margin: '12px 0 4px' };

/** 🆕2026-12-23（ユーザー要望）＝スタート画面のメニュー「デッキフォーマット」＝使用できるパックと例外のカードの説明。 */
export function DeckFormatGuideModal({ cards, variantCards = [], onClose }: Props) {
  const [zoom, setZoom] = useState<CardData | null>(null);
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c] as const)), [cards]);
  const sections = useMemo(() => {
    const idx = buildVariantNumIndex(variantCards);
    return DECK_FORMATS.map(format => ({ format, groups: formatExceptionGroups(format, cards, idx) }));
  }, [cards, variantCards]);

  return (
    <div
      data-testid="format-guide-modal"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.75)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: 16 }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ width: 'min(920px, 100%)', maxHeight: '100%', overflowY: 'auto', backgroundColor: '#14121c', border: '1px solid #3a3450', borderRadius: 10, padding: '18px 20px 24px', boxSizing: 'border-box' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: -18, zIndex: 5, backgroundColor: '#14121c', margin: '-18px -20px 0', padding: '14px 20px 10px' }}>
          <h2 style={{ margin: 0, fontSize: 20, color: '#fff', letterSpacing: 2 }}>デッキフォーマット</h2>
          <button data-testid="format-guide-close" onClick={onClose} style={{ padding: '6px 14px', fontSize: 12, background: 'transparent', color: '#aaa', border: '1px solid #444', borderRadius: 4, cursor: 'pointer' }}>閉じる</button>
        </div>
        <p style={{ ...note, marginTop: 6 }}>
          デッキに入れられるカードの範囲を決めるものです。同じカードが複数のパックに収録されているときは、そのうち1つでも使用できるパックがあれば、どの絵柄でも使えます。カードを押すと拡大します。
        </p>
        {cards.length === 0 && <p style={{ color: '#888', fontSize: 13 }}>カードデータを読み込み中…</p>}

        {sections.map(({ format, groups }) => (
          <section key={format} data-testid={`format-guide-${format}`}>
            <h3 style={{ fontSize: 16, color: '#e8dcff', margin: '22px 0 4px', borderLeft: '4px solid #8a6cff', paddingLeft: 8 }}>
              {DECK_FORMAT_JA[format]}{FORMAT_ALIAS[format] ? `（${FORMAT_ALIAS[format]}）` : ''}
            </h3>
            {FORMAT_HIGHLIGHT[format] && (
              <p data-testid={`format-guide-${format}-highlight`} style={{ margin: '10px 0 0', padding: '8px 12px', fontSize: 13, lineHeight: 1.7, color: '#ffe3a3', backgroundColor: '#2c2412', border: '1px solid #7a6020', borderRadius: 8 }}>
                {FORMAT_HIGHLIGHT[format]}
              </p>
            )}
            <p style={label}>使用できるパック</p>
            <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13, color: '#ccc', lineHeight: 1.7 }}>
              {FORMAT_PACKS[format].map(p => <li key={p}>{p}</li>)}
            </ul>
            {groups.map(g => (
              <div key={g.id} data-testid={`format-guide-${format}-${g.id}`}>
                <p style={{ ...label, color: g.usable ? '#8fe0a8' : '#ff9b9b' }}>{g.title ?? (g.usable ? '例外で使えるカード' : '例外で使えないカード')}</p>
                <p style={note}>{g.note}</p>
                <Row>{g.nums.map(n => <Tile key={n} testId={`format-guide-${format}-card`} cardMap={cardMap} onZoom={setZoom} num={n} />)}</Row>
              </div>
            ))}
          </section>
        ))}
      </div>
      {zoom && <CardZoom key={zoom.CardNum} card={zoom} variantCards={variantCards} onClose={() => setZoom(null)} />}
    </div>
  );
}
