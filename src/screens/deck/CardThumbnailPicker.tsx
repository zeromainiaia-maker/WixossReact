import type { CardData } from '../../types';

/**
 * サムネイルにするカードを選ぶモーダル（デッキ編集のデッキサムネイル／デッキ一覧のフォルダサムネイルで共用）。
 */
export function CardThumbnailPicker({ title, cards, selectedCardNum, onSelect, onClose, testIdPrefix, headerExtra }: {
  /** 🆕一覧の上に出す追加の操作（デッキのサムネイルの「中央／左下／右下」の切り替えなど）。 */
  headerExtra?: React.ReactNode;
  title: string;
  cards: CardData[];
  selectedCardNum?: string | null;
  onSelect: (cardNum: string) => void;
  onClose: () => void;
  testIdPrefix?: string;
}) {
  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 300 }}
    >
      {/* 🆕2026-11-29（ユーザー要望「ぎちぎちに詰まっている」）＝広い枠・縦スクロール。
          🔑一覧の箱に `flex:1; minHeight:0` が無いと、グリッドの行が枠の高さに押し潰されて詰まる。 */}
      <div onClick={e => e.stopPropagation()} style={{ backgroundColor: '#1a1a2e', borderRadius: '12px', padding: '20px', width: 'min(94vw, 760px)', height: 'min(88vh, 900px)', display: 'flex', flexDirection: 'column', border: '1px solid #444', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: '14px' }}>
          <h3 style={{ color: '#fff', fontSize: '15px', margin: 0 }}>{title}<span style={{ marginLeft: 8, fontSize: 11, color: '#888', fontWeight: 'normal' }}>{cards.length} 枚</span></h3>
          <button onClick={onClose} style={{ marginLeft: 'auto', background: 'none', border: 'none', color: '#888', fontSize: '20px', cursor: 'pointer', lineHeight: 1 }}>×</button>
        </div>
        {headerExtra}
        {cards.length === 0 ? (
          <p style={{ color: '#666', textAlign: 'center', padding: '24px' }}>選べるカードがありません</p>
        ) : (
          <div data-testid="thumb-picker-scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto', paddingRight: 4 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))', gap: '12px', alignContent: 'start' }}>
            {cards.map(card => {
              const isSelected = selectedCardNum === card.CardNum;
              return (
                <div
                  key={card.CardNum}
                  data-testid={testIdPrefix ? `${testIdPrefix}${card.CardNum}` : undefined}
                  onClick={() => onSelect(card.CardNum)}
                  style={{ cursor: 'pointer', borderRadius: '6px', overflow: 'hidden', border: isSelected ? '2px solid #7755dd' : '2px solid transparent', position: 'relative' }}
                >
                  <img
                    src={card.ImgURL}
                    alt={card.CardName}
                    loading="lazy"
                    style={{ width: '100%', aspectRatio: '63/88', objectFit: 'cover', display: 'block', backgroundColor: '#111' }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                  />
                  {isSelected && (
                    <div style={{ position: 'absolute', top: '4px', right: '4px', backgroundColor: '#7755dd', borderRadius: '50%', width: '18px', height: '18px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '11px', color: '#fff', fontWeight: 'bold' }}>✓</div>
                  )}
                  <div style={{ padding: '2px 4px', backgroundColor: 'rgba(0,0,0,0.6)', position: 'absolute', bottom: 0, left: 0, right: 0 }}>
                    <p style={{ fontSize: '10px', color: '#fff', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{card.CardName}</p>
                    <p style={{ fontSize: '9px', color: '#aaa', margin: 0 }}>{card.CardNum}</p>
                  </div>
                </div>
              );
            })}
          </div>
          </div>
        )}
      </div>
    </div>
  );
}
