import { useMemo, useState, type CSSProperties } from 'react';
import type { CardData } from '../types';
import { OfficialPageCorner } from '../components/ExpandedCardFooter';
import { artChoicesOf, buildArtVariantIndex, shownCardNum } from '../utils/cardArtVariants';
import { ArtVariantStrip } from './deck/ArtVariantStrip';
import { MisprintBadge } from '../components/Misprint';
import { misprintDiff, misprintOfCard, type DiffSeg } from '../utils/misprint';

/** カードの小さい画像を並べる部品と、押したときの拡大表示（繭の部屋・デッキフォーマットの説明で共通）。 */

// ImageKit の画像を縮小して読む（DeckEditorScreen の getThumbUrl と同じ方式・一覧用に少し大きめ）。
const sizedUrl = (imgUrl: string, w: number, h: number) =>
  imgUrl.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, `$1tr:w-${w},h-${h},q-70/`);

export function Tile({ num, testId = 'mayu-room-card', badge, badgeColor, cardMap, onZoom }: { num: string; testId?: string; badge?: string; badgeColor?: string; cardMap: Map<string, CardData>; onZoom: (c: CardData) => void }) {
  const card = cardMap.get(num);
  return (
    <button
      data-testid={`${testId}-${num}`}
      onClick={() => card && onZoom(card)}
      style={{ width: '96px', padding: 0, border: 'none', background: 'transparent', cursor: card ? 'zoom-in' : 'default', textAlign: 'center' }}
    >
      <div style={{ position: 'relative', width: '96px', height: '134px', borderRadius: '6px', overflow: 'hidden', backgroundColor: '#22202c' }}>
        {card && (
          <img
            src={sizedUrl(card.ImgURL, 192, 268)}
            alt={card.CardName}
            loading="lazy"
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
          />
        )}
        <MisprintBadge card={card} size={18} />
        {badge && (
          <span style={{ position: 'absolute', top: 4, left: 4, fontSize: '10px', fontWeight: 'bold', color: '#fff', backgroundColor: badgeColor ?? '#c33', borderRadius: '3px', padding: '1px 5px' }}>
            {badge}
          </span>
        )}
      </div>
      {/* 🆕2026-12-04（ユーザー要望）＝カード名の上にカード番号 */}
      <div data-testid={`${testId}-num-${num}`} style={{ fontSize: '9px', color: '#9a93b0', marginTop: '3px', lineHeight: 1.2, wordBreak: 'break-all' }}>{num}</div>
      <div style={{ fontSize: '10px', color: '#ddd', marginTop: '1px', lineHeight: 1.3, wordBreak: 'break-all' }}>
        {card?.CardName ?? num}
      </div>
    </button>
  );
}

export function Row({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' }}>{children}</div>
  );
}

/** 🆕2026-12-04（ユーザー要望）＝拡大表示で絵柄違いを選べる（カード一覧と同じ部品）。 */
export function CardZoom({ card, variantCards, onClose }: { card: CardData; variantCards: CardData[]; onClose: () => void }) {
  const [artNum, setZoomArtNum] = useState<string | null>(null);
  const artVariantIndex = useMemo(() => buildArtVariantIndex(variantCards), [variantCards]);
  const artChoices = artChoicesOf(card, artVariantIndex);
  const artCard = (artNum ? artChoices.find(c => c.CardNum === artNum) : undefined) ?? card;
  const zoomMisprint = misprintOfCard(artCard);
  return (
    <div
      data-testid="mayu-room-zoom"
      onClick={e => { e.stopPropagation(); onClose(); }}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 1001, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', cursor: 'zoom-out', padding: '16px' }}
    >
      <OfficialPageCorner cardNum={shownCardNum(card.CardNum)} testId="mayu-room-official-page" />
      <div style={{ position: 'relative', lineHeight: 0 }}>
        <img src={artCard?.ImgURL ?? card.ImgURL} alt={card.CardName} style={{ maxWidth: 'min(420px, 90vw)', maxHeight: '70vh', borderRadius: '10px' }} />
        <MisprintBadge card={artCard ?? card} size={32} />
      </div>
      <div style={{ color: '#fff', marginTop: '10px', fontSize: '14px' }}>{card.CardName}（{artCard && artCard.CardNum !== card.CardNum ? `${artCard.CardNum}・本体 ${card.CardNum}` : card.CardNum}）</div>
      {zoomMisprint && (
        <div data-testid="mayu-room-misprint-fixes" style={{ width: 'min(420px, 90vw)', marginTop: '8px', fontSize: '12px', color: '#ddd', lineHeight: 1.6 }}>
          {(() => {
            const d = misprintDiff(zoomMisprint.before, zoomMisprint.after);
            const row = (label: string, color: string, segs: DiffSeg[], mark: CSSProperties, testId: string) => (
              <div data-testid={testId} style={{ backgroundColor: 'rgba(255,255,255,0.06)', borderLeft: `3px solid ${color}`, borderRadius: '6px', padding: '6px 10px', marginTop: '6px' }}>
                <div style={{ fontSize: '11px', fontWeight: 'bold', color, marginBottom: '2px' }}>{label}</div>
                <div style={{ whiteSpace: 'pre-wrap' }}>{segs.map((sg, k) => sg.changed ? <span key={k} data-testid={`${testId}-changed`} style={mark}>{sg.text}</span> : <span key={k}>{sg.text}</span>)}</div>
              </div>
            );
            return (
              <>
                {row('修正前（カードに印刷されている表記）', '#9a93b0', d.before, { color: '#ffb74d', fontWeight: 'bold', textDecoration: 'line-through' }, 'mayu-room-misprint-before')}
                {row('修正後（正しい表記）', '#ff5252', d.after, { color: '#ff5252', fontWeight: 'bold' }, 'mayu-room-misprint-after')}
              </>
            );
          })()}
        </div>
      )}
      {artChoices.length > 1 && (
        <div onClick={e => e.stopPropagation()} style={{ width: 'min(360px, 90vw)', marginTop: '8px', cursor: 'default' }}>
          <ArtVariantStrip choices={artChoices} selectedNum={artCard?.CardNum ?? card.CardNum} onSelect={setZoomArtNum} label="絵柄を見る" />
        </div>
      )}
    </div>
  );
}
