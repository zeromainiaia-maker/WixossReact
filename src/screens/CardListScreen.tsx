import { useMemo, useState } from 'react';
import type { CardData } from '../types';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { buildDoubleFacedIndex, withTokenBackFaces } from '../utils/doubleFaced';
import type { CardFavorites, FavoriteMark } from '../utils/cardFavorites';
import { CardSearchPanel, FavoriteToggles } from './deck/CardSearchPanel';

/**
 * 🆕2026-11-30（ユーザー依頼）＝**カード一覧**（メインページの「デッキ編成」と「CPU観戦」の間から開く）。
 * 検索・絞り込み・一覧はデッキ編成の「カード追加」と同じ部品（`deck/CardSearchPanel.tsx`）。
 * ここではデッキに入れる代わりに ★／♡ を付け外しする（デッキ編成の絞り込みで使える）。
 */
interface Props {
  cards: CardData[];
  variantCards: CardData[];
  tkCards: CardData[];
  favorites: CardFavorites;
  onToggleFavorite: (cardNum: string, mark: FavoriteMark) => void;
  onBack: () => void;
}

// 🆕2026-11-30＝並べ方（リスト／画像だけ）は次に開いたときも同じにする（この端末だけ）。
const LAYOUT_KEY = 'cardListLayout';
const readLayout = (): 'list' | 'grid' => {
  try { return localStorage.getItem(LAYOUT_KEY) === 'grid' ? 'grid' : 'list'; } catch { return 'list'; }
};

export default function CardListScreen({ cards, variantCards, tkCards, favorites, onToggleFavorite, onBack }: Props) {
  const [expandedCardNum, setExpandedCardNum] = useState<string | null>(null);
  const [layout, setLayoutState] = useState<'list' | 'grid'>(readLayout);
  const setLayout = (next: 'list' | 'grid') => {
    setLayoutState(next);
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* 保存できなくても表示は切り替わる */ }
  };
  const cardMap = useMemo(() => {
    const map = new Map<string, CardData>();
    [...variantCards, ...tkCards, ...cards].forEach(c => map.set(c.CardNum, c));
    return map;
  }, [cards, variantCards, tkCards]);
  const doubleFaced = useMemo(() => buildDoubleFacedIndex(cards, tkCards), [cards, tkCards]);
  const listCards = useMemo(() => withTokenBackFaces(cards, tkCards, doubleFaced), [cards, tkCards, doubleFaced]);
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);

  const card = expandedCardNum ? cardMap.get(expandedCardNum) : undefined;
  const hasLB = card?.LifeBurst === '1';
  const otherFaceNum = card ? doubleFaced.otherFace.get(card.CardNum) : undefined;
  const favCount = favorites.star.size + favorites.heart.size;

  return (
    <div data-testid="card-list-screen" style={{ height: '100vh', display: 'flex', flexDirection: 'column', backgroundColor: '#000000', color: '#222' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderBottom: '1px solid #e0e0e0', backgroundColor: '#ffffff', flexShrink: 0 }}>
        <button onClick={onBack} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #c8bce8', backgroundColor: 'transparent', color: '#555', fontSize: '13px', cursor: 'pointer' }}>← 戻る</button>
        <h2 style={{ margin: 0, fontSize: '18px', color: '#333' }}>カード一覧</h2>
        <div data-testid="card-list-layout" style={{ display: 'flex', marginLeft: 'auto', order: 2, border: '1px solid #c8bce8', borderRadius: '6px', overflow: 'hidden', flexShrink: 0 }}>
          {(['list', 'grid'] as const).map(m => (
            <button key={m} data-testid={`card-list-layout-${m}`} aria-pressed={layout === m} onClick={() => setLayout(m)}
              style={{ padding: '6px 12px', border: 'none', fontSize: '13px', cursor: 'pointer',
                backgroundColor: layout === m ? '#7755dd' : '#fff', color: layout === m ? '#fff' : '#555', fontWeight: layout === m ? 'bold' : 'normal' }}>
              {m === 'list' ? '☰ リスト' : '▦ 画像'}
            </button>
          ))}
        </div>
        <span style={{ fontSize: '12px', color: '#888' }}>
          ★／♡ を押すと付け外しできます（デッキ編成の絞り込みで使えます）
          {favCount > 0 && <>　★{favorites.star.size}・♥{favorites.heart.size}</>}
        </span>
      </div>

      {cards.length === 0
        ? <p style={{ color: '#aaa', textAlign: 'center', padding: '24px' }}>カードデータを読み込み中…</p>
        : (
          <CardSearchPanel
            listCards={listCards}
            optionCards={cards}
            variantNumIndex={variantNumIndex}
            favorites={favorites}
            onToggleFavorite={onToggleFavorite}
            onCardClick={c => setExpandedCardNum(c.CardNum)}
            layout={layout}
          />
        )}

      {card && (
        <div
          data-testid="card-list-expanded"
          onClick={() => setExpandedCardNum(null)}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 200, cursor: 'pointer', overflowY: 'auto', padding: '16px 0' }}
        >
          <div onClick={e => e.stopPropagation()} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)', cursor: 'default' }}>
            <img
              src={card.ImgURL}
              alt={card.CardName}
              style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p>
              {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
              <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} size={20} />
            </div>
            <p style={{ fontSize: '11px', color: '#aaa', textAlign: 'center', margin: 0 }}>{card.CardNum} / {card.Type} / {card.Color}{card.Level ? ` / Lv.${card.Level}` : ''}</p>
            {card.CardClass && <p style={{ fontSize: '11px', color: '#888', textAlign: 'center', margin: 0 }}>{card.CardClass}</p>}
            {otherFaceNum && (
              <button onClick={() => setExpandedCardNum(otherFaceNum)} style={{ padding: '6px 16px', border: '1px solid #7755dd', borderRadius: '6px', backgroundColor: '#2e2650', color: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                {/\dA$/.test(card.CardNum) ? '裏面を見る' : '表面を見る'}：{cardMap.get(otherFaceNum)?.CardName}
              </button>
            )}
            {card.EffectText && card.EffectText !== '-' && (
              <div style={{ width: '100%', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #7755dd' }}>
                <p style={{ fontSize: '10px', color: '#bb99ff', fontWeight: 'bold', margin: '0 0 4px' }}>通常効果</p>
                <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.EffectText}</p>
              </div>
            )}
            {hasLB && card.BurstText && card.BurstText !== '-' && (
              <div style={{ width: '100%', backgroundColor: 'rgba(255,200,100,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #e05c00' }}>
                <p style={{ fontSize: '10px', color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
                <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{card.BurstText}</p>
              </div>
            )}
            <button onClick={() => setExpandedCardNum(null)} style={{ marginTop: '4px', padding: '8px 24px', border: 'none', borderRadius: '6px', backgroundColor: 'rgba(255,255,255,0.15)', color: '#fff', fontSize: '13px', cursor: 'pointer' }}>閉じる</button>
          </div>
        </div>
      )}
    </div>
  );
}
