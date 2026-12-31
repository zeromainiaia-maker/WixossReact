import { screenBottomPad } from '../utils/screenPadding';
import { CardFurigana, CardFlavor } from '../components/CardTextParts';
import { ExpandedCardFooter, closeOnBlank } from '../components/ExpandedCardFooter';
import { useEffect, useMemo, useState } from 'react';
import { fetchListOrder, sortByListOrder } from '../data/listOrder';
import type { CardData } from '../types';
import { buildVariantNumIndex } from '../utils/cardSearch';
import { buildDoubleFacedIndex, withTokenBackFaces } from '../utils/doubleFaced';
import type { CardFavorites, FavoriteMark } from '../utils/cardFavorites';
import { CardSearchPanel, FavoriteToggles } from './deck/CardSearchPanel';
import { CardLayoutControls } from './deck/CardLayoutControls';
import { useCardLayout } from '../hooks/useCardLayout';
import { artChoicesOf, buildArtVariantIndex, shownCardNum } from '../utils/cardArtVariants';
import { ArtVariantStrip } from './deck/ArtVariantStrip';
import { TokenStrip } from './deck/TokenStrip';
import { tokensUsedBy } from '../utils/cardTokens';
import { MisprintBadge, MisprintText } from '../components/Misprint';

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

export default function CardListScreen({ cards, variantCards, tkCards, favorites, onToggleFavorite, onBack }: Props) {
  const [expandedCardNum, setExpandedCardNumRaw] = useState<string | null>(null);
  // 🆕2026-12-02＝拡大表示で見ている絵柄（デッキが無い画面なので見るだけ＝保存しない）。カードを開き直すと本体に戻る。
  const [expandedArtNum, setExpandedArtNum] = useState<string | null>(null);
  const setExpandedCardNum = (num: string | null) => { setExpandedCardNumRaw(num); setExpandedArtNum(null); };
  // 🆕並べ方・画像の大きさ＝操作は絞り込み欄の中（カード追加と同じ・ユーザー要望）。
  const cardLayout = useCardLayout('cardListLayout');
  const cardMap = useMemo(() => {
    const map = new Map<string, CardData>();
    [...variantCards, ...tkCards, ...cards].forEach(c => map.set(c.CardNum, c));
    return map;
  }, [cards, variantCards, tkCards]);
  const doubleFaced = useMemo(() => buildDoubleFacedIndex(cards, tkCards), [cards, tkCards]);
  // 🆕2026-12-03（ユーザー要望）＝並び順は `CardDatas/listOrder.txt`（手で並べ替える表示順・`src/data/listOrder.ts`）
  const [listOrder, setListOrder] = useState<string[]>([]);
  useEffect(() => { let alive = true; fetchListOrder().then(o => { if (alive) setListOrder(o); }); return () => { alive = false; }; }, []);
  const listCards = useMemo(() => withTokenBackFaces(sortByListOrder(cards, listOrder), tkCards, doubleFaced), [cards, listOrder, tkCards, doubleFaced]);
  const variantNumIndex = useMemo(() => buildVariantNumIndex(variantCards), [variantCards]);
  // 🆕2026-12-02（ユーザー要望）＝右上から**トークン一覧**へ切り替える（両面カードの裏はカード一覧のほうに出ているので除く）。
  const [showTokens, setShowTokens] = useState(false);
  const tokenList = useMemo(() => tkCards.filter(t => !doubleFaced.tokenBackNums.has(t.CardNum)), [tkCards, doubleFaced]);
  const artVariantIndex = useMemo(() => buildArtVariantIndex(variantCards), [variantCards]);

  const card = expandedCardNum ? cardMap.get(expandedCardNum) : undefined;
  const hasLB = card?.LifeBurst === '1';
  const otherFaceNum = card ? doubleFaced.otherFace.get(card.CardNum) : undefined;
  const artChoices = card ? artChoicesOf(card, artVariantIndex) : [];
  // 何も選んでいないときは先頭（＝代表絵柄か本体）
  const artCard = (expandedArtNum ? artChoices.find(c => c.CardNum === expandedArtNum) : undefined) ?? artChoices[0] ?? card;

  return (
    <div data-testid="card-list-screen" style={{ height: '100dvh', display: 'flex', flexDirection: 'column', backgroundColor: '#000000', color: '#222', ...screenBottomPad }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '12px 16px', borderBottom: '1px solid #e0e0e0', backgroundColor: '#ffffff', flexShrink: 0 }}>
        <button onClick={onBack} style={{ padding: '6px 12px', borderRadius: '6px', border: '1px solid #c8bce8', backgroundColor: 'transparent', color: '#555', fontSize: '13px', cursor: 'pointer' }}>← 戻る</button>
        <h2 style={{ margin: 0, fontSize: '18px', color: '#333' }}>{showTokens ? 'トークン一覧' : 'カード一覧'}</h2>
        <button
          data-testid="card-list-toggle-tokens"
          onClick={() => setShowTokens(v => !v)}
          style={{ marginLeft: 'auto', padding: '6px 12px', borderRadius: '6px', border: '1px solid #7755dd', backgroundColor: showTokens ? '#7755dd' : 'transparent', color: showTokens ? '#fff' : '#7755dd', fontSize: '13px', cursor: 'pointer' }}
        >{showTokens ? 'カード一覧へ' : 'トークン一覧'}</button>
      </div>

      {cards.length === 0
        ? <p style={{ color: '#aaa', textAlign: 'center', padding: '24px' }}>カードデータを読み込み中…</p>
        : (
          <CardSearchPanel
            key={showTokens ? 'tokens' : 'cards'}
            listCards={showTokens ? tokenList : listCards}
            optionCards={showTokens ? tokenList : cards}
            variantNumIndex={variantNumIndex}
            favorites={favorites}
            onToggleFavorite={onToggleFavorite}
            onCardClick={c => setExpandedCardNum(c.CardNum)}
            layout={cardLayout.layout}
            gridSize={cardLayout.gridSize}
            filterBarExtra={<CardLayoutControls state={cardLayout} />}
          />
        )}

      {card && (
        <div
          data-testid="card-list-expanded"
          onClick={() => setExpandedCardNum(null)}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.88)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', zIndex: 200, cursor: 'pointer', overflowY: 'auto', padding: '56px 0 16px' }}
        >
          <div onClick={closeOnBlank(() => setExpandedCardNum(null))} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px', padding: '16px', width: 'min(90vw, 360px)', cursor: 'pointer' }}>
            <div style={{ position: 'relative', lineHeight: 0 }}>
              <img
                src={artCard?.ImgURL ?? card.ImgURL}
                alt={card.CardName}
                style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <MisprintBadge card={artCard ?? card} size={30} />
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div><CardFurigana card={artCard ?? card} /><p style={{ fontSize: '14px', fontWeight: 'bold', textAlign: 'center', color: '#fff', margin: 0 }}>{card.CardName}</p></div>
              {hasLB && <span style={{ fontSize: '10px', backgroundColor: '#e05c00', color: '#fff', borderRadius: '4px', padding: '2px 6px', fontWeight: 'bold' }}>LB</span>}
              <FavoriteToggles cardNum={card.CardNum} favorites={favorites} onToggle={onToggleFavorite} size={20} />
            </div>
            <ArtVariantStrip choices={artChoices} selectedNum={artCard?.CardNum ?? card.CardNum} onSelect={setExpandedArtNum} label="絵柄を見る" />
            <TokenStrip tokens={tokensUsedBy(card)} />
            <p style={{ fontSize: '11px', color: '#aaa', textAlign: 'center', margin: 0 }}>{artCard && artCard.CardNum !== shownCardNum(card.CardNum) ? `${artCard.CardNum}（本体 ${shownCardNum(card.CardNum)}）` : shownCardNum(card.CardNum)} / {card.Type} / {card.Color}{card.Level ? ` / Lv.${card.Level}` : ''}</p>
            {card.CardClass && <p style={{ fontSize: '11px', color: '#888', textAlign: 'center', margin: 0 }}>{card.CardClass}</p>}
            {otherFaceNum && (
              <button onClick={() => setExpandedCardNum(otherFaceNum)} style={{ padding: '6px 16px', border: '1px solid #7755dd', borderRadius: '6px', backgroundColor: '#2e2650', color: '#fff', fontSize: '12px', cursor: 'pointer' }}>
                {/\dA$/.test(card.CardNum) ? '裏面を見る' : '表面を見る'}：{cardMap.get(otherFaceNum)?.CardName}
              </button>
            )}
            {card.EffectText && card.EffectText !== '-' && (
              <div style={{ width: '100%', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #7755dd' }}>
                <p style={{ fontSize: '10px', color: '#bb99ff', fontWeight: 'bold', margin: '0 0 4px' }}>通常効果</p>
                <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}><MisprintText text={card.EffectText} card={artCard ?? card} field="EffectText" /></p>
              </div>
            )}
            {hasLB && card.BurstText && card.BurstText !== '-' && (
              <div style={{ width: '100%', backgroundColor: 'rgba(255,200,100,0.07)', borderRadius: '6px', padding: '8px 10px', borderLeft: '3px solid #e05c00' }}>
                <p style={{ fontSize: '10px', color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
                <p style={{ fontSize: '11px', color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}><MisprintText text={card.BurstText} card={artCard ?? card} field="BurstText" /></p>
              </div>
            )}
            <CardFlavor card={artCard ?? card} />
            <ExpandedCardFooter cardNum={shownCardNum(card.CardNum)} onClose={() => setExpandedCardNum(null)} />
          </div>
        </div>
      )}
    </div>
  );
}
