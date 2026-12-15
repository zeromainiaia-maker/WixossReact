import { useMemo, useState } from 'react';
import type { CardData } from '../types';
import { MAYU_ROOM_BANNED, MAYU_ROOM_DEFERRED_LOW_RES, MAYU_ROOM_ERRATUM_ART, MAYU_ROOM_EXCLUSIVE, MAYU_ROOM_LIMITED, MAYU_ROOM_NOT_IMPLEMENTED } from '../utils/mayuRoom';
import { cardImageUrl } from '../utils/cardImageUrl';
import { OfficialPageCorner } from '../components/ExpandedCardFooter';
import { artChoicesOf, buildArtVariantIndex, shownCardNum } from '../utils/cardArtVariants';
import { ArtVariantStrip } from './deck/ArtVariantStrip';
import { MisprintBadge } from '../components/Misprint';
import { MISPRINT_CARDS, misprintDiff, misprintOfCard, type DiffSeg } from '../utils/misprint';
import type { CSSProperties } from 'react';

/**
 * 🆕2026-11-30（ユーザー指示）＝**「繭の部屋」（禁止・制限カード）の一覧**。メインページ右下のボタンから開く。
 * 規則の正本は `utils/mayuRoom.ts`（デッキ編成の判定と同じデータ）＝ここに規則を書き写さない。
 */

// ImageKit の画像を縮小して読む（DeckEditorScreen の getThumbUrl と同じ方式・一覧用に少し大きめ）。
const sizedUrl = (imgUrl: string, w: number, h: number) =>
  imgUrl.replace(/(https:\/\/ik\.imagekit\.io\/[^/]+\/)/, `$1tr:w-${w},h-${h},q-70/`);

interface Props {
  cards: CardData[];
  /** 🆕2026-12-04＝拡大表示で絵柄違いを出す（`_Variants.csv`）。 */
  variantCards?: CardData[];
  onClose: () => void;
}

const sectionTitle: React.CSSProperties = {
  fontSize: '15px', fontWeight: 'bold', color: '#e8dcff', margin: '18px 0 4px',
  borderLeft: '4px solid #8a6cff', paddingLeft: '8px',
};
const sectionNote: React.CSSProperties = { fontSize: '12px', color: '#9a93b0', margin: '0 0 10px' };

function Tile({ num, badge, badgeColor, cardMap, onZoom }: { num: string; badge?: string; badgeColor?: string; cardMap: Map<string, CardData>; onZoom: (c: CardData) => void }) {
  const card = cardMap.get(num);
  return (
    <button
      data-testid={`mayu-room-card-${num}`}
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
      <div data-testid={`mayu-room-card-num-${num}`} style={{ fontSize: '9px', color: '#9a93b0', marginTop: '3px', lineHeight: 1.2, wordBreak: 'break-all' }}>{num}</div>
      <div style={{ fontSize: '10px', color: '#ddd', marginTop: '1px', lineHeight: 1.3, wordBreak: 'break-all' }}>
        {card?.CardName ?? num}
      </div>
    </button>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' }}>{children}</div>
  );
}

export function MayuRoomModal({ cards, variantCards = [], onClose }: Props) {
  const cardMap = useMemo(() => new Map(cards.map(c => [c.CardNum, c] as const)), [cards]);
  const [zoom, setZoomRaw] = useState<CardData | null>(null);
  const [zoomArtNum, setZoomArtNum] = useState<string | null>(null);
  const setZoom = (c: CardData | null) => { setZoomRaw(c); setZoomArtNum(null); };
  // 🆕2026-12-04（ユーザー要望）＝拡大表示で絵柄違いを選べる（カード一覧と同じ部品）。
  const artVariantIndex = useMemo(() => buildArtVariantIndex(variantCards), [variantCards]);
  const artChoices = zoom ? artChoicesOf(zoom, artVariantIndex) : [];
  const artCard = (zoomArtNum ? artChoices.find(c => c.CardNum === zoomArtNum) : undefined) ?? zoom;
  // 実装しないカードはカードデータに無い＝番号・名前と画像の場所だけで並べる（画像の置き場は App.tsx と同じ）。
  const notImplementedMap = useMemo(() => new Map([...MAYU_ROOM_ERRATUM_ART, ...MAYU_ROOM_NOT_IMPLEMENTED, ...MAYU_ROOM_DEFERRED_LOW_RES].map(c => [c.num, {
    CardNum: c.num, CardName: c.name, Type: c.type, ImgURL: cardImageUrl(import.meta.env.VITE_CARD_IMAGE_BASE, c.num),
  } as CardData] as const)), []);

  // 🆕2026-12-16＝誤表記カードは印刷の番号で並べる（絵柄違いの番号のこともある＝本体の一覧には無い）。
  const misprintMap = useMemo(() => {
    const m = new Map<string, CardData>();
    for (const c of MISPRINT_CARDS) {
      const found = variantCards.find(v => v.CardNum === c.num) ?? cardMap.get(c.num);
      if (found) m.set(c.num, found);
    }
    return m;
  }, [variantCards, cardMap]);
  const zoomMisprint = misprintOfCard(artCard ?? zoom);

  return (
    <div
      data-testid="mayu-room-modal"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.75)', zIndex: 1000, display: 'flex', justifyContent: 'center', alignItems: 'center', padding: '16px' }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{ width: 'min(920px, 100%)', maxHeight: '100%', overflowY: 'auto', backgroundColor: '#14121c', border: '1px solid #3a3450', borderRadius: '10px', padding: '18px 20px 24px', boxSizing: 'border-box' }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0, fontSize: '20px', color: '#fff', letterSpacing: '2px' }}>繭の部屋</h2>
          <button onClick={onClose} style={{ padding: '6px 14px', fontSize: '12px', background: 'transparent', color: '#aaa', border: '1px solid #444', borderRadius: '4px', cursor: 'pointer' }}>閉じる</button>
        </div>
        <p style={{ ...sectionNote, marginTop: '6px' }}>WIXOSS の禁止・制限カードと、このアプリで実装していないカードの一覧です。デッキ編成でもこの制限が掛かります。カードを押すと拡大します。</p>

        {cards.length === 0 && <p style={{ color: '#888', fontSize: '13px' }}>カードデータを読み込み中…</p>}

        <h3 style={sectionTitle}>禁止カード</h3>
        <p style={sectionNote}>デッキに入れることができません。</p>
        <Row>{MAYU_ROOM_BANNED.map(n => <Tile key={n} cardMap={cardMap} onZoom={setZoom} num={n} badge="禁止" />)}</Row>

        <h3 style={sectionTitle}>制限カード</h3>
        <p style={sectionNote}>デッキに入れられる枚数が決まっています。</p>
        <Row>{MAYU_ROOM_LIMITED.map(l => <Tile key={l.num} cardMap={cardMap} onZoom={setZoom} num={l.num} badge={`${l.max}枚まで`} badgeColor="#b8730a" />)}</Row>

        <h3 style={sectionTitle}>同時に使用できない組み合わせ</h3>
        <p style={sectionNote}>同じ枠の左右のカードを、同じデッキに入れて使用することはできません。</p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          {MAYU_ROOM_EXCLUSIVE.map((rule, i) => (
            <div key={i} data-testid={`mayu-room-exclusive-${i}`} style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '12px', padding: '10px', backgroundColor: '#1d1a28', borderRadius: '8px', border: '1px solid #2e2940' }}>
              {rule.right ? (
                <>
                  <Row>{rule.left.map(n => <Tile key={n} cardMap={cardMap} onZoom={setZoom} num={n} />)}</Row>
                  <span style={{ fontSize: '22px', color: '#ff7a7a', fontWeight: 'bold' }}>✕</span>
                  <Row>{rule.right.map(n => <Tile key={n} cardMap={cardMap} onZoom={setZoom} num={n} />)}</Row>
                  {rule.left.length > 1 && (
                    <span style={{ fontSize: '11px', color: '#9a93b0', flexBasis: '100%' }}>左のカードはそれぞれ、右のカードと同時に使用できません。</span>
                  )}
                </>
              ) : (
                <>
                  <Row>{rule.left.map(n => <Tile key={n} cardMap={cardMap} onZoom={setZoom} num={n} />)}</Row>
                  <span style={{ fontSize: '11px', color: '#9a93b0', flexBasis: '100%' }}>この{rule.left.length}種類のうち、2種類以上を同じデッキに入れることはできません。</span>
                </>
              )}
            </div>
          ))}
        </div>

        {/* 🆕2026-12-16（ユーザー決定）＝エラッタカード（`src/data/erratumArtCards.json`）＝実装しないカードの上。 */}
        <h3 style={sectionTitle}>エラッタカード</h3>
        <p style={sectionNote}>テキストが変更される前に印刷されたカードです。この絵柄は使用できません。同じカードの別の印刷を使ってください。</p>
        <div data-testid="mayu-room-erratum">
          <Row>{MAYU_ROOM_ERRATUM_ART.map(c => <Tile key={c.num} cardMap={notImplementedMap} onZoom={setZoom} num={c.num} badge="エラッタ" badgeColor="#7a2e8a" />)}</Row>
        </div>

        {/* 🆕2026-12-16（ユーザー決定）＝誤表記カード（`src/data/misprintCards.json`）＝エラッタカードの下。 */}
        <h3 style={sectionTitle}>誤表記カード</h3>
        <p style={sectionNote}>公式に表記の誤りが告知されている印刷です。デッキに入れて使えます（正しい表記として扱います）。カード一覧・デッキ編集・対戦では右上に「誤」の印が出て、カードの本文の訂正された箇所は赤字になります。</p>
        <div data-testid="mayu-room-misprint">
          <Row>{MISPRINT_CARDS.map(c => <Tile key={c.num} cardMap={misprintMap} onZoom={setZoom} num={c.num} badge="誤表記" badgeColor="#b23a3a" />)}</Row>
        </div>

        {/* 🆕2026-11-30（ユーザー決定）＝実装しないカード（`src/data/notImplementedCards.json`）。 */}
        <h3 style={sectionTitle}>実装しないカード</h3>
        <p style={sectionNote}>このアプリでは実装していないため、デッキに入れることができません。</p>
        <div data-testid="mayu-room-not-implemented">
          <Row>{MAYU_ROOM_NOT_IMPLEMENTED.map(c => <Tile key={c.num} cardMap={notImplementedMap} onZoom={setZoom} num={c.num} badge="未実装" badgeColor="#555" />)}</Row>
        </div>

        {/* 🆕2026-12-02（ユーザー決定）＝見送り（画像の大きさの問題）（`src/data/deferredLowResCards.json`）。 */}
        <h3 style={sectionTitle}>見送り（画像の大きさの問題）</h3>
        <p style={sectionNote}>公式の画像が小さく、きれいに表示できないため見送っています。デッキに入れることはできません。</p>
        <div data-testid="mayu-room-deferred-low-res">
          <Row>{MAYU_ROOM_DEFERRED_LOW_RES.map(c => <Tile key={c.num} cardMap={notImplementedMap} onZoom={setZoom} num={c.num} badge="見送り" badgeColor="#8a6d1f" />)}</Row>
        </div>
      </div>

      {zoom && (
        <div
          data-testid="mayu-room-zoom"
          onClick={e => { e.stopPropagation(); setZoom(null); }}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', zIndex: 1001, display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', cursor: 'zoom-out', padding: '16px' }}
        >
          <OfficialPageCorner cardNum={shownCardNum(zoom.CardNum)} testId="mayu-room-official-page" />
          <div style={{ position: 'relative', lineHeight: 0 }}>
            <img src={artCard?.ImgURL ?? zoom.ImgURL} alt={zoom.CardName} style={{ maxWidth: 'min(420px, 90vw)', maxHeight: '70vh', borderRadius: '10px' }} />
            <MisprintBadge card={artCard ?? zoom} size={32} />
          </div>
          <div style={{ color: '#fff', marginTop: '10px', fontSize: '14px' }}>{zoom.CardName}（{artCard && artCard.CardNum !== zoom.CardNum ? `${artCard.CardNum}・本体 ${zoom.CardNum}` : zoom.CardNum}）</div>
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
                    <div style={{ fontSize: '11px', color: '#9a93b0', marginTop: '4px' }}>色の付いた部分が変わったところです（修正前＝取り消し線、修正後＝赤字）。</div>
                  </>
                );
              })()}
              {zoomMisprint.notice && <div style={{ color: '#9a93b0', fontSize: '11px' }}>公式の告知：{zoomMisprint.notice}</div>}
            </div>
          )}
          {artChoices.length > 1 && (
            <div onClick={e => e.stopPropagation()} style={{ width: 'min(360px, 90vw)', marginTop: '8px', cursor: 'default' }}>
              <ArtVariantStrip choices={artChoices} selectedNum={artCard?.CardNum ?? zoom.CardNum} onSelect={setZoomArtNum} label="絵柄を見る" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
