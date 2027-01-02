import { exclusionPileOf } from '../utils/cardType';
import { MisprintBadge, MisprintEffectPanel } from './Misprint';
import { ChangedBadge } from './ChangedBadge';
import { isChangedCard, pagesOfCard, swipePage, useBoardCard, type CardPage } from './changedCards';
import { misprintOfCard } from '../utils/misprint';
import { shownCardNum } from '../utils/cardArtVariants';
import { isZoneFrozen } from '../engine/cheerZoneView';
import { useState, useEffect, useRef, useContext } from 'react';
import { ActivationGlowContext, GLOW_BORDER, GLOW_SHADOW } from './glow';
import type { GlowSpot } from '../screens/battle/ui/activationGlow';
import { createPortal } from 'react-dom';
import type { CardData, PlayerState } from '../types';
import { getCardNum } from '../engine/effectExecutor';
import { HASTARLIQ_CARD } from '../engine/triggerCollect';
import { boardCardTransform } from '../utils/boardCardRotation';
import { normalizeAcceSlot } from '../utils/acce';
import { facedownPeek } from '../screens/battle/ui/facedownPeek';
import { TokenStrip } from '../screens/deck/TokenStrip';
import { tokensUsedBy } from '../utils/cardTokens';
import { OfficialPageCorner } from './ExpandedCardFooter';
import { CardFurigana, CardFlavor } from './CardTextParts';
import { peekViewProps, usePeekViewOnly } from '../screens/battle/ui/peekViewOnly';
import { innateKeywordsOf, type AbilityMark, type FieldMarks } from '../screens/battle/ui/fieldMarks';
import type { ZoneBlockMark } from '../screens/battle/ui/zoneBlockMarks';
import type { ZoneEffectMark } from '../screens/battle/ui/zoneEffectMarks';
import { freeZoneTokenNums } from '../screens/battle/ui/freeZoneTokens';
import { useLingeringCheck } from './useLingeringCheck';
import { useIconLabels, useIconSize } from './iconLabels';
import { btnPx, zoomImageHeight, DEFAULT_ICON_SIZE, fitIconColumns, fitIconSize, iconRowHeight, scaleIcon, type IconLabelKey } from '../utils/battleSettings';

/** 盤面のカードの幅に合わせた「誤」の印の大きさ。 */
const misprintBadgeSize = (w: number, px: number) => scaleIcon(Math.max(10, Math.round(w * 0.22)), px);

// 🆕2026-12-16（ユーザー要望）＝盤面の状態の印（誤表記の印を除く）は**すべてこの形**＝文字の大きさ・角の丸み・余白をそろえる。
//   `size`＝文字の大きさ（ゲーム設定・`useIconSize`）。余白も同じ割合。
const markStyle = (bg: string, fg: string, size: number): React.CSSProperties => ({
  backgroundColor: bg, color: fg, fontSize: size, fontWeight: 'bold', borderRadius: 3,
  padding: `${scaleIcon(1, size)}px ${scaleIcon(3, size)}px`, lineHeight: 1, minWidth: scaleIcon(8, size), textAlign: 'center', whiteSpace: 'nowrap', boxSizing: 'content-box',
});

/** 印字から上がった（青）／下がった（赤）数値の印。パワーの色分けと同じ向き。 */
const changeMarkStyle = (up: boolean, size: number): React.CSSProperties => markStyle(up ? 'rgba(0,80,220,0.92)' : 'rgba(210,30,0,0.92)', '#fff', size);

/**
 * 🆕2026-12-22（ユーザー要望）＝「能力消去」「能力取得」の印＝**パワーの数字のすぐ上**に縦に並べる。
 * ルリグ（パワーの数字が無い）も同じ高さに出す。`offset`＝重なったカードのぶんの下げ幅。
 */
export function AbilityMarks({ mark, offset = 0, zIndex, fitWidth }: { mark?: Pick<AbilityMark, 'lost' | 'gained' | 'labels'>; offset?: number; zIndex?: number; /** カードの幅＝大きい文字の設定でもはみ出さない。 */ fitWidth?: number }) {
  const iconPx = useIconSize();
  if (!mark || (!mark.lost && !mark.gained && !mark.labels?.length)) return null;
  const px = (text: string) => fitWidth ? fitIconSize(iconPx, text, fitWidth) : iconPx;
  return (
    <div data-testid="ability-marks" style={{
      position: 'absolute', bottom: offset + 18, left: 0, right: 0, zIndex, pointerEvents: 'none',
      display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
    }}>
      {mark.lost && <div title="能力を失っている" style={markStyle('rgba(80,0,80,0.88)', '#ffaaff', px('能力消去'))}>能力消去</div>}
      {mark.gained && <div title="効果で能力を得ている" style={markStyle('rgba(0,95,115,0.92)', '#c8f6ff', px('能力取得'))}>能力取得</div>}
      {mark.labels?.map(l => <div key={l.text} title={l.title} style={markStyle(LABEL_BG[l.tone], '#fff', px(l.text))}>{l.text}</div>)}
    </div>
  );
}
const LABEL_BG = { change: 'rgba(60,65,80,0.94)', block: 'rgba(170,20,20,0.92)', cost: 'rgba(20,110,40,0.94)' } as const;

// ── テーマカラー ──────────────────────────────────────────────────────
export const C = {
  bgApp:        '#050508',
  bgSetup:      '#0a0a0f',
  bgBar:        '#0a0a0d',
  bgOpponent:   '#08080e',
  bgSelf:       '#0b0d12',
  bgModal:      '#0d0d14',
  bgCard:       '#060d1a',
  bgCardEmpty:  '#070707',
  bgButton:     '#1a1a2e',
  bgButtonDark: '#111',
  bgBadge:      '#0a0f1a',

  borderCard:        '1px solid #2a4a7a',
  borderEmpty:       '1px dashed #1a1a1a',
  borderBadge:       '1px solid #1e3050',
  borderUI:          '1px solid #333',
  borderUIMid:       '1px solid #444',
  borderPanel:       '1px solid #141414',
  borderSelf:        '1px solid #0a1a2e',
  borderBar:         '1px solid #111',
  borderBarBtn:      '1px solid #1a1a1a',
  borderMulligan:    '2px solid #333',
  borderMulliganSel: '2px solid #f44336',

  text:         '#fff',
  textSub:      '#ddd',
  textMuted:    '#ccc',
  textAlt:      '#aaa',
  textDim:      '#888',
  textDimmer:   '#666',
  textFaint:    '#555',
  textUiFaint:  '#444',
  textVeryFaint:'#333',
  textDimmost:  '#222',
  textGhost:    '#1e1e1e',
  textBadge:    '#688cd2',
  textStatDim:  '#adadad',
  textOpLabel:  '#252525',
  textMyLabel:  '#152030',
  statDefault:  '#999',
  disabled:     '#555',

  accent:       '#007bff',
  accentLight:  '#7ab8ff',
  success:      '#4caf50',
  danger:       '#f44336',
  dangerDark:   '#e53935',
  dangerEnd:    '#c0392b',
  life:         '#bb3333',
  coin:         '#cc8800',
  aiko:         '#ffcc00',
  warn:         '#ffaa00',
} as const;

// ─── フェイズアクション定義 ───────────────────────────────────────────
export interface CardAction {
  label: string;
  color?: string;
  onClick: () => void;
}

// 🆕2026-12-03（ユーザー要望）＝拡大表示から公式サイトのカードページを新しいタブで開く。
// ⚠拡大表示には表向きのカードしか来ない（裏向きは `facedownPeek` が相手側で番号を返さない）＝番号を出しても漏れない。
//   押しても拡大表示は閉じない（親の「押したら閉じる」へ伝えない）。
function OfficialPageLink({ cardNum }: { cardNum: string }) {
  // 🆕2026-12-04（ユーザー要望）＝画面の左上に固定（カード一覧・デッキ編成・繭の部屋と同じ部品）。
  return <OfficialPageCorner cardNum={cardNum} testId="card-detail-official-page" />;
}

/** 拡大表示の画像のすぐ下（カード名より上）に出す操作ボタン（召喚・アタック・【起】・発動・グロウなど）。大きさはゲーム設定（`btnPx`）。 */
function CardActionButtons({ actions, onClose }: { actions?: CardAction[]; onClose: () => void }) {
  if (!actions?.length) return null;
  return (
    <div
      onClick={e => e.stopPropagation()}
      onTouchEnd={e => e.stopPropagation()}
      style={{ display: 'flex', gap: 10, marginTop: 14, flexWrap: 'wrap', justifyContent: 'center' }}>
      {actions.map((act, i) => (
        <button key={i} data-testid={`card-action-${i}`} data-action-label={act.label}
          onClick={() => { act.onClick(); onClose(); }}
          onTouchEnd={e => { e.preventDefault(); e.stopPropagation(); act.onClick(); onClose(); }}
          style={{
            padding: `${btnPx(10)} ${btnPx(24)}`, borderRadius: 8, border: 'none',
            backgroundColor: act.color ?? C.accent, color: C.text,
            fontSize: btnPx(14), fontWeight: 'bold', cursor: 'pointer',
          }}>
          {act.label}
        </button>
      ))}
    </div>
  );
}

// ─── カード拡大モーダル ─────────────────────────────────────────────
export function CardModal({ card, onClose, actions: actionsIn, zIndex = 3000 }: { card: CardData; onClose: () => void; actions?: CardAction[]; zIndex?: number }) {
  // 🆕2026-12-02＝「盤面を見る」の間は見るだけ（操作ボタンを出さない＝選択の途中に別の操作を始めない）。
  const actions = usePeekViewOnly() ? undefined : actionsIn;
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  // 🆕2026-12-23＝別のカードになったものは、重なったカードと同じ画面で「元のカード」も見られる。
  if (card.changedFrom) return <CardPagesModal pages={pagesOfCard(card, card.CardNum)} onClose={onClose} actions={actionsIn} zIndex={zIndex} />;
  return createPortal(
    <div
      {...peekViewProps}
      data-testid="card-detail-modal"
      onClick={onClose}
      onTouchStart={e => { touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={e => {
        const from = touchStart.current, to = e.changedTouches[0];
        touchStart.current = null;
        // 指でスクロールしただけでは閉じない（下のボタンまで送れるように）。
        if (from && Math.hypot(to.clientX - from.x, to.clientY - from.y) >= 12) return;
        e.preventDefault(); onClose();
      }}
      style={{
        position: 'fixed', inset: 0, zIndex,
        backgroundColor: 'rgba(0,0,0,0.95)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: misprintOfCard(card) ? 'flex-start' : 'safe center', padding: 20, overflowY: 'auto',
      }}
    >
      <div style={{ position: 'relative', lineHeight: 0 }}>
        <img
          src={card.ImgURL} alt={card.CardName}
          style={{ maxWidth: '90vw', maxHeight: zoomImageHeight(misprintOfCard(card) ? 44 : 62, actions?.length ?? 0), objectFit: 'contain', borderRadius: 10, boxShadow: '0 0 40px #007bff44' }}
          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
        />
        <MisprintBadge card={card} size={32} />
      </div>
      <CardActionButtons actions={actions} onClose={onClose} />
      <div style={{ marginTop: 12 }}><CardFurigana card={card} /></div>
      <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: '2px 0 0', textAlign: 'center' }}>{card.CardName}</p>
      <p style={{ color: C.textFaint, fontSize: 11, margin: '4px 0 0', textAlign: 'center' }}>
        {shownCardNum(card.CardNum)} / {card.Type}{card.Level ? ` Lv.${card.Level}` : ''} / {card.Color}
      </p>
      <CardFlavor card={card} />
      {/* 🆕2026-12-02＝そのカードが使うトークン（押すと大きく出る） */}
      <div style={{ width: 'min(90vw, 360px)', marginTop: 10 }}><TokenStrip tokens={tokensUsedBy(card)} /></div>
      {/* 🆕2026-12-16（ユーザー要望）＝誤表記カードは正しい本文も出す（印刷の表記が誤っているため） */}
      <MisprintEffectPanel card={card} />
      <OfficialPageLink cardNum={shownCardNum(card.CardNum)} />
      <p style={{ color: C.textVeryFaint, fontSize: 11, marginTop: 10 }}>タップして閉じる</p>
    </div>,
    document.body,
  );
}

// ─── CardStackModal: スタックカード拡大（スワイプで上下移動） ──────────
export function CardStackModal({ stack, cards, onClose, actions, labels }: {
  stack: string[];
  cards: CardData[];
  onClose: () => void;
  actions?: CardAction[];
  /**
   * 🆕2026-10-01（ユーザー要望）＝各カードの種類（`stack` と同じ並び＝先頭が一番下）。例「アクセ」「下のカード」。
   * 省略時は従来どおり「最上層／上からN枚目／最下層」だけ。
   */
  labels?: (string | undefined)[];
}) {
  const cardOf = useBoardCard(cards);
  return <CardPagesModal pages={stack.flatMap((num, i) => pagesOfCard(cardOf(num), num, labels?.[i]))} onClose={onClose} actions={actions} />;
}

/** 何枚かのカードを払ってめくる拡大表示（`pages` は先頭が一番下）。 */
function CardPagesModal({ pages, onClose, actions: actionsIn, zIndex = 3000 }: {
  pages: CardPage[]; onClose: () => void; actions?: CardAction[]; zIndex?: number;
}) {
  const [idxRaw, setIdx] = useState(pages.length - 1);
  const idx = Math.min(idxRaw, pages.length - 1);   // 開いている間に枚数が減ることがある
  const forward = useRef<1 | -1>(-1);   // 下へ進む向き（最初に払った向き）
  const actions = usePeekViewOnly() ? undefined : actionsIn;   // 🆕2026-12-02＝「盤面を見る」の間は見るだけ
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const { card, id, label } = pages[idx];
  const isTop = idx === pages.length - 1;
  const isBottom = idx === 0;
  const hasStack = pages.length > 1;

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStart.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    if (!touchStart.current) return;
    const dx = e.changedTouches[0].clientX - touchStart.current.x;
    const dy = e.changedTouches[0].clientY - touchStart.current.y;
    const dist = Math.sqrt(dx * dx + dy * dy);
    touchStart.current = null;
    if (dist < 12) { onClose(); return; }
    const next = swipePage({ idx, count: pages.length, dx, dy, forward: forward.current });
    forward.current = next.forward;
    setIdx(next.idx);
  };

  return createPortal(
    <div
      {...peekViewProps}
      data-testid="stack-detail-modal"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex,
        backgroundColor: 'rgba(0,0,0,0.95)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: misprintOfCard(card) ? 'flex-start' : 'safe center',
        padding: 20, userSelect: 'none', overflowY: 'auto',
      }}
    >
      {hasStack && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }} onClick={e => e.stopPropagation()}>
          {pages.map((_, ri) => {
            const si = pages.length - 1 - ri;
            return (
              <div key={ri} data-testid={`stack-dot-${si}`} onClick={e => { e.stopPropagation(); setIdx(si); }}
                style={{
                  width: 9, height: 9, borderRadius: '50%', cursor: 'pointer',
                  backgroundColor: si === idx ? C.accent : C.textVeryFaint,
                  border: si === idx ? '1px solid #7ab8ff' : '1px solid #222',
                }} />
            );
          })}
        </div>
      )}
      <div style={{ color: C.textFaint, fontSize: 10, marginBottom: 6, textAlign: 'center' }}>
        {label ? <span data-testid="stack-detail-kind" style={{ color: C.textSub, fontWeight: 'bold', marginRight: 6 }}>{label}</span> : null}
        {isTop ? '最上層（アクティブ）' : isBottom ? '最下層' : `上から${pages.length - idx}枚目`}
        {hasStack && <span style={{ color: C.textVeryFaint, marginLeft: 8 }}>{idx + 1} / {pages.length}</span>}
      </div>
      {card ? (
        <div style={{ position: 'relative', lineHeight: 0 }}>
        <MisprintBadge card={card} size={32} />
        <ChangedBadge card={card} fontSize={16} style={{ top: 8, left: 8, padding: '3px 7px', borderRadius: 5 }} />
        <img
          src={card.ImgURL} alt={card.CardName}
          onClick={e => e.stopPropagation()}
          style={{ maxWidth: '86vw', maxHeight: zoomImageHeight(misprintOfCard(card) ? 44 : 66, actions?.length ?? 0), objectFit: 'contain', borderRadius: 10, boxShadow: '0 0 40px #007bff44' }}
          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
        />
        </div>
      ) : (
        <div style={{ width: 200, height: 280, backgroundColor: C.bgButtonDark, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={e => e.stopPropagation()}>
          <span style={{ color: C.textUiFaint, fontSize: 12 }}>{id}</span>
        </div>
      )}
      <CardActionButtons actions={actions} onClose={onClose} />
      <div style={{ marginTop: 10 }}>{card && <CardFurigana card={card} />}</div>
      <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', margin: '2px 0 0', textAlign: 'center' }}>
        {card?.CardName ?? id}
      </p>
      <p style={{ color: C.textFaint, fontSize: 11, margin: '4px 0 0', textAlign: 'center' }}>
        {card ? shownCardNum(card.CardNum) : ''} / {card?.Type}{card?.Level ? ` Lv.${card.Level}` : ''} / {card?.Color}
      </p>
      {card && <CardFlavor card={card} />}
      {/* 🆕2026-12-16（ユーザー要望）＝誤表記カードは正しい本文も出す */}
      <MisprintEffectPanel card={card} />
      {card && <OfficialPageLink cardNum={shownCardNum(card.CardNum)} />}
      <p style={{ color: C.textDimmost, fontSize: 10, marginTop: 12 }}>
        {hasStack ? 'スワイプで移動 / タップで閉じる' : 'タップして閉じる'}
      </p>
    </div>,
    document.body,
  );
}

// ─── CardSlot: フィールド用 ─────────────────────────────────────────
export interface CardSlotProps {
  /** 効果が発動中＝枠を金色に光らせる。 */
  glow?: boolean;
  cardNum: string | null;
  cards: CardData[];
  width?: number;
  height?: number;
  label?: string;
  faceDown?: boolean;
  actions?: CardAction[];
  testId?: string;
  /** 画像だけを180度回す（相手の盤面・対戦設定）。 */
  flipped?: boolean;
  /** 掛かっている効果の印（エナゾーン・トラッシュ・ルリグトラッシュの一覧）。 */
  abilityMark?: AbilityMark;
}

export function CardSlot({ cardNum, cards, width = 60, height = 84, label, faceDown, actions, testId, flipped = false, glow, abilityMark }: CardSlotProps) {
  const [enlarged, setEnlarged] = useState(false);
  const px = useIconSize();
  const touchPos = useRef<{ x: number; y: number } | null>(null);
  const card = useBoardCard(cards)(cardNum);

  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    touchPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    if (!touchPos.current || !cardNum || faceDown) { touchPos.current = null; return; }
    const dx = e.changedTouches[0].clientX - touchPos.current.x;
    const dy = e.changedTouches[0].clientY - touchPos.current.y;
    touchPos.current = null;
    if (Math.sqrt(dx * dx + dy * dy) < 10) setEnlarged(true);
  };

  return (
    <>
      <div
        data-testid={testId}
        style={{
          position: 'relative', width, height, flexShrink: 0, borderRadius: 4, overflow: 'hidden',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          border: glow ? GLOW_BORDER : cardNum ? C.borderCard : C.borderEmpty,
          boxShadow: glow ? GLOW_SHADOW : undefined,
          backgroundColor: cardNum ? C.bgCard : C.bgCardEmpty,
          userSelect: 'none', touchAction: 'none',
          cursor: cardNum && !faceDown ? 'pointer' : 'default',
        }}
        onClick={() => { if (cardNum && !faceDown) setEnlarged(true); }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchPos.current = null; }}
      >
        {faceDown && cardNum ? (
          <img src="/Card_Black.jpg" alt="card back" draggable={false}
            style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block' }} />
        ) : card ? (
          <>
            <img src={card.ImgURL} alt={card.CardName} draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block', transform: boardCardTransform({ down: false, flipped }) }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
            <MisprintBadge card={card} size={misprintBadgeSize(width, px)} />
            <ChangedBadge card={card} fontSize={px} />
            <AbilityMarks mark={abilityMark} offset={-15} fitWidth={width} />
          </>
        ) : (
          <span style={{ fontSize: 8, color: C.textGhost, textAlign: 'center', padding: 2, lineHeight: 1.3 }}>{label}</span>
        )}
      </div>
      {enlarged && card && <CardModal card={card} onClose={() => setEnlarged(false)} actions={actions} />}
    </>
  );
}

// ─── StackSlot: ルリグ・アシストルリグ用スタックスロット ─────────────
export interface StackSlotProps {
  /** 効果が発動中＝枠を金色に光らせる。 */
  glow?: boolean;
  stack: string[];
  cards: CardData[];
  width?: number;
  height?: number;
  label?: string;
  faceDown?: boolean;
  actions?: CardAction[];
  isDown?: boolean;
  isFrozen?: boolean;
  testId?: string;
  /** 右上に縦に並べる印（up あり＝印字からの上下で色を分ける）。 */
  marks?: { text: string; up?: boolean }[];
  /** 「能力消去」「能力取得」の印。 */
  abilityMark?: AbilityMark;
  /** 画像だけを180度回す（相手の盤面・対戦設定）。 */
  flipped?: boolean;
}

export function StackSlot({ stack, cards, width = 60, height = 84, label, faceDown, actions, isDown = false, isFrozen = false, marks, abilityMark, testId, flipped = false, glow }: StackSlotProps) {
  const [showModal, setShowModal] = useState(false);
  const iconLabels = useIconLabels();
  const px = useIconSize();
  const touchPos = useRef<{ x: number; y: number } | null>(null);

  const topCard = stack.length > 0 ? stack[stack.length - 1] : null;
  const card = useBoardCard(cards)(topCard);

  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    touchPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    if (!touchPos.current || !topCard || faceDown) { touchPos.current = null; return; }
    const dx = e.changedTouches[0].clientX - touchPos.current.x;
    const dy = e.changedTouches[0].clientY - touchPos.current.y;
    touchPos.current = null;
    if (Math.sqrt(dx * dx + dy * dy) < 10) setShowModal(true);
  };

  return (
    <>
      <div data-testid={testId} style={{ position: 'relative', width, flexShrink: 0 }}>
        <div
          style={{
            position: 'relative', width, height, borderRadius: 4, overflow: 'hidden',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            border: topCard ? C.borderCard : C.borderEmpty,
            backgroundColor: topCard ? C.bgCard : C.bgCardEmpty,
            userSelect: 'none', touchAction: 'none',
            cursor: topCard && !faceDown ? 'pointer' : 'default',
          }}
          onClick={() => { if (topCard && !faceDown) setShowModal(true); }}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={() => { touchPos.current = null; }}
        >
          {faceDown && topCard ? (
            <img src="/Card_Black.jpg" alt="card back" draggable={false}
              style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block' }} />
          ) : card ? (
            <>
              <img src={card.ImgURL} alt={card.CardName} draggable={false}
                style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block',
                  transform: boardCardTransform({ down: isDown, flipped, card }) }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <MisprintBadge card={card} size={misprintBadgeSize(width, px)} />
            </>
          ) : (
            <span style={{ fontSize: 8, color: C.textGhost, textAlign: 'center', padding: 2, lineHeight: 1.3 }}>{label}</span>
          )}
        </div>
        {stack.length > 1 && (
          <div style={{
            position: 'absolute', bottom: 2, right: 2, pointerEvents: 'none',
            ...markStyle(C.accent, C.text, px),
          }}>
            ×{stack.length}
          </div>
        )}
        {(!!marks?.length || (!faceDown && isChangedCard(card))) && topCard && (
          <div style={{ position: 'absolute', top: 2, right: 2, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1, pointerEvents: 'none' }}>
            {!faceDown && <ChangedBadge card={card} fontSize={px} style={{ position: 'static' }} />}
            {marks?.map(m => {
              const text = m.text === 'ドライブ' ? iconLabels.drive : m.text;
              const size = fitIconSize(px, text, width - (isFrozen && px > DEFAULT_ICON_SIZE ? [...iconLabels.frozen].length * px + px : 0));   // 左上の「凍」に重ねない
              return <div key={m.text} style={m.up === undefined ? markStyle('rgba(0,90,160,0.92)', '#fff', size) : changeMarkStyle(m.up, size)}>{text}</div>;
            })}
          </div>
        )}
        {topCard && !faceDown && <AbilityMarks mark={abilityMark} />}
        {glow && <div data-testid="activation-glow" style={{ position: 'absolute', top: 0, left: 0, width, height, boxSizing: 'border-box', borderRadius: 4, border: GLOW_BORDER, boxShadow: GLOW_SHADOW, pointerEvents: 'none', zIndex: 1 }} />}
        {isFrozen && (
          // 🆕2026-12-16（ユーザー要望）＝シグニと同じく左上（旧＝下端の帯で右下の ×N と重なった）。
          <div title="凍結" style={{
            position: 'absolute', top: 2, left: 2, pointerEvents: 'none',
            ...markStyle('rgba(100,180,255,0.92)', '#003366', px),
          }}>
            {iconLabels.frozen}
          </div>
        )}
      </div>
      {showModal && topCard && (
        <CardStackModal stack={stack} cards={cards} onClose={() => setShowModal(false)} actions={actions} />
      )}
    </>
  );
}

/**
 * 🆕2026-10-01＝シグニゾーンのスワイプ画面に並べるカード（先頭が一番下）。
 * 並び＝下のカード（古いほど下）→ アクセ → シグニ（最上層）＝**上からスワイプすると シグニ → アクセ → 下のカード → ゾーンのトークン**。
 * `zoneTokens`＝シグニゾーンに置かれたトークン（【ハスターリク】）＝一番下。シグニの下のカードではないので種類を書き分ける。
 */
export function signiStackView(stack: string[], acceCardNums?: string[] | null, zoneTokens: string[] = []): { stack: string[]; labels: (string | undefined)[] } {
  if (!stack.length) return { stack: [], labels: [] };
  const under = stack.slice(0, -1);
  const acce = acceCardNums ?? [];
  return {
    stack: [...zoneTokens, ...under, ...acce, stack[stack.length - 1]],
    labels: [...zoneTokens.map(() => 'ゾーンのトークン'), ...under.map(() => '下のカード'), ...acce.map(() => 'アクセ'), undefined],
  };
}

// ─── StackedSigniSlot: シグニゾーン用スタックスロット ──────────────
export const SIGNI_STACK_OFFSET = 4;

// シグニの状態キーワードを盤面バッジで表示する定義（感染「V」と同様の視認性向上）。
// 表示順は配列順（上から）。label は省スペースのため短縮表記。
// 🆕2026-12-21（ユーザー要望）＝文字は対戦設定で選ぶ（`iconKey`＝`ICON_LABEL_OPTIONS` のキー・既定は先頭の文字）。
const KEYWORD_BADGES: { keyword: string; iconKey: IconLabelKey; fg: string; bg: string }[] = [
  { keyword: 'アサシン', iconKey: 'assassin', fg: '#fff', bg: 'rgba(150,0,90,0.9)' },
  { keyword: 'Sランサー', iconKey: 'sLancer', fg: '#fff', bg: 'rgba(170,30,30,0.9)' },
  { keyword: 'ランサー', iconKey: 'lancer', fg: '#fff', bg: 'rgba(170,30,30,0.9)' },
  { keyword: 'トリプルクラッシュ', iconKey: 'triple', fg: '#fff', bg: 'rgba(200,90,0,0.9)' },
  { keyword: 'ダブルクラッシュ', iconKey: 'double', fg: '#fff', bg: 'rgba(200,90,0,0.9)' },
  { keyword: 'シャドウ', iconKey: 'shadow', fg: '#fff', bg: 'rgba(125,70,230,0.95)' },
  // 🆕2026-12-21（ユーザー要望）＝【シュート】（バトルでバニッシュした相手のシグニをエナの代わりにトラッシュへ）。
  { keyword: 'シュート', iconKey: 'shoot', fg: '#fff', bg: 'rgba(0,120,90,0.9)' },
];

// シグニのトップカードが現在表示すべき状態キーワード（固有＋付与）を算出する。
// 能力消去中はもともとのキーワードを表示しない。上位キーワード（Sランサー/トリプルクラッシュ）がある場合は
// 下位（ランサー/ダブルクラッシュ）を重複表示しない。
export function getSigniStatusKeywords(
  stack: string[] | null,
  cards: CardData[],
  keywordGrants?: Record<string, string[]>,
  abilitiesRemoved?: string[],
  keywordAbilitiesRemoved?: Record<string, string[]>,
  dynamicKeywords?: Record<string, string[]>,
  fieldKeywords?: string[], // 自ターン中に全自シグニが得ているキーワード（field_keyword_grants_active）
  topCardNow?: CardData, // 別のカードになっているとき、いまのカード（もともとのキーワードをこちらで見る）
): string[] {
  if (!stack || stack.length === 0) return [];
  const topNum = stack[stack.length - 1];
  // 🆕2026-12-22＝能力を失っていても、**失った後に得たキーワード**は出す（`keywordGrants`・`dynamicKeywords` は残っているものだけが渡る）。
  const lost = !!abilitiesRemoved?.includes(topNum);
  const card = topCardNow ?? cards.find(c => c.CardNum === getCardNum(topNum));
  const innate = lost ? [] : innateKeywordsOf(card?.EffectText);
  const granted = keywordGrants?.[topNum] ?? [];
  // CONTINUOUS GRANT_KEYWORD（activeCondition 達成）で動的に付与中のキーワード（WD04-010 のパワー条件ランサー等）
  const dynamic = dynamicKeywords?.[topNum] ?? [];
  // 「【kw】を得る/得て/を持つ/を与える」等、効果で付与・参照される記述は固有キーワードとして扱わない。
  // （実際に付与された場合は keywordGrants / dynamicKeywords 側で動的に検出されるため、未発動時にバッジが誤表示されない）
  const has = (kw: string) => {
    if (keywordAbilitiesRemoved?.[topNum]?.some(removed => kw === removed || kw.startsWith(`${removed}:`))) return false;
    const matches = (value: string) => value === kw || value.startsWith(`${kw}:`);
    if (granted.some(matches)) return true;
    if (dynamic.some(matches)) return true;
    if (!lost && fieldKeywords?.some(matches)) return true;
    // 🆕2026-12-06（CPU観戦の報告 `1ae8bbac`・`f1b9102d`＝条件を満たさないセイリュにランサーの印）＝
    //   「【ランサー】と「【自】：…」を得る」「【アサシン】と【ダブルクラッシュ】を得る」も**効果で得るもの**として除く
    //   （旧＝直後が「を得る」の形だけを除いたので、`WD04-009` ほか13枚で条件と無関係に印が出ていた）。
    // 🆕2026-12-19（報告 `2fb99cb2`＝ドライブ状態でないエフワンにアサシンの印）＝除く形を数えるのをやめ、**もともと持つ書き方だけ**を拾う
    //   ＝文頭か「【常】：」の直後に並ぶキーワード。【ドライブ常】など条件つきは `dynamicKeywords` が条件を見て出す。
    //   （旧＝「【ランサー】によってクラッシュしたとき」「【アサシン】か【ダブルクラッシュ】を得る」ほか12枚で常に印が出ていた）。
    return innate.includes(kw);
  };
  const result = KEYWORD_BADGES.filter(b => has(b.keyword)).map(b => b.keyword);
  // 上位キーワードがあれば下位を除外
  const drop = new Set<string>();
  if (result.includes('Sランサー')) drop.add('ランサー');
  if (result.includes('トリプルクラッシュ')) drop.add('ダブルクラッシュ');
  return result.filter(kw => !drop.has(kw));
}

export interface StackedSigniSlotProps {
  stack: string[] | null;
  cards: CardData[];
  width?: number;
  height?: number;
  label?: string;
  actions?: CardAction[];
  isDown?: boolean;
  isFrozen?: boolean;
  isArmored?: boolean;
  /** 🆕2026-12-21（ユーザー要望）＝このシグニに付いている【ソウル】のカード（無ければ null）。 */
  soulCardNum?: string | null;
  abilityMark?: AbilityMark;
  effectivePowers?: Map<string, number>;
  charmCardNum?: string | null;
  /** 裏向きで付けられたカード（§5.3 `O-81`・`WX16-003-E2`）。⚠**【チャーム】とは別ゾーン**なので併存する。 */
  facedownAttachedNums?: string[] | null;
  acceCardNums?: string[] | null;
  virusCount?: number;
  chokkinCount?: number;
  isMe?: boolean;
  /** 効果が発動中＝枠を金色に光らせる。 */
  glow?: boolean;
  trapCardNum?: string | null;
  seedCardNum?: string | null;
  faceDownCardNum?: string | null; // 裏向きでシグニゾーンに置かれたカード（WXDi-P10-034）
  faceDownUnderCount?: number; // その下に残っている表向きのカードの枚数
  magicBoxCardNum?: string | null;
  statusKeywords?: string[];
  hasGate?: boolean;
  hasHastarliq?: boolean;
  isDrive?: boolean;
  isPuppet?: boolean;
  isAwakened?: boolean;
  /** 印字と違うレベルになっているとき、今のレベル。 */
  levelMark?: { now: number; up: boolean };
  /** 「配置不可」の印（`battle/ui/zoneBlockMarks.ts`）。 */
  zoneBlock?: ZoneBlockMark;
  /** ゾーンに掛かっている効果（パワー±N・能力・アタック不可）の印（`battle/ui/zoneEffectMarks.ts`）。 */
  zoneEffects?: ZoneEffectMark[];
  /** 画像だけを180度回す（相手の盤面・対戦設定）。 */
  flipped?: boolean;
}

export function StackedSigniSlot({ stack, cards, width = 82, height = 82, label, actions, isDown = false, isFrozen = false, isArmored = false, soulCardNum = null, abilityMark, effectivePowers, charmCardNum, facedownAttachedNums, acceCardNums, virusCount = 0, chokkinCount = 0, isMe, trapCardNum, seedCardNum, faceDownCardNum, faceDownUnderCount = 0, magicBoxCardNum, statusKeywords = [], hasGate = false, hasHastarliq = false, glow, isDrive = false, isPuppet = false, isAwakened = false, levelMark, zoneBlock, zoneEffects = [], flipped = false }: StackedSigniSlotProps) {
  const [showModal, setShowModal] = useState(false);
  const [showCharmModal, setShowCharmModal] = useState(false);
  const [showFacedownModal, setShowFacedownModal] = useState(false);
  const [showMBPeek, setShowMBPeek] = useState(false);
  const [showHastarliq, setShowHastarliq] = useState(false);
  const cardOf = useBoardCard(cards);
  // 🆕2026-12-27（ユーザー要望）＝シグニのいないゾーンの【ハスターリク】は、トークンのカードそのものを置いて見せる。
  const hastarliqCard = hasHastarliq ? cardOf(HASTARLIQ_CARD) : undefined;
  const iconLabels = useIconLabels();
  const px = useIconSize();
  // 🔑**自分の【トラップ】だけ中身を見られる**＝裏向きなのは「相手に」であって所有者ではない（`§5.1 V-285`）。
  //   判定は `facedownPeek` の1本（相手側では `cardNum` 自体が返らない）。
  const [showTrapPeek, setShowTrapPeek] = useState(false);
  const trapPeek = facedownPeek(trapCardNum, !!isMe);
  const facedownTop = facedownAttachedNums?.[0] ?? null;
  const touchPos = useRef<{ x: number; y: number } | null>(null);

  const n = stack?.length ?? 0;
  const extraH = Math.max(0, n - 1) * SIGNI_STACK_OFFSET;

  const handleTouchStart = (e: React.TouchEvent) => {
    e.preventDefault();
    touchPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    e.preventDefault();
    if (!touchPos.current || !n) { touchPos.current = null; return; }
    const dx = e.changedTouches[0].clientX - touchPos.current.x;
    const dy = e.changedTouches[0].clientY - touchPos.current.y;
    touchPos.current = null;
    if (Math.sqrt(dx * dx + dy * dy) < 10) setShowModal(true);
  };

  if (!n) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <div
          style={{
            width, height, flexShrink: 0, borderRadius: charmCardNum ? '4px 4px 0 0' : 4,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            position: 'relative',
            border: trapCardNum ? '1px dashed #ffd700'
              : magicBoxCardNum ? '1px dashed #bb88ff'
              : seedCardNum ? '1px dashed #44ff88'
              : faceDownCardNum ? '1px dashed #88aacc'
              : virusCount > 0 ? '1px dashed #ff5555'
              : hasGate ? '1px dashed #9fd0ff'
              : zoneBlock ? `1px dashed ${zoneBlock.later ? '#997755' : '#ff9944'}` : C.borderEmpty,
            backgroundColor: trapCardNum ? 'rgba(40,30,0,0.6)'
              : magicBoxCardNum ? 'rgba(40,0,80,0.6)'
              : seedCardNum ? 'rgba(0,40,20,0.6)'
              : faceDownCardNum ? 'rgba(20,30,50,0.7)'
              : virusCount > 0 ? 'rgba(60,0,0,0.55)'
              : hasGate ? 'rgba(20,40,90,0.6)' : C.bgCardEmpty,
            cursor: hastarliqCard || (magicBoxCardNum && isMe) || trapPeek.canPeek ? 'pointer' : undefined,
          }}
          onClick={() => {
            if (hastarliqCard) setShowHastarliq(true);   // 一緒に置かれた【トラップ】などは、それぞれの印を押す
            else if (magicBoxCardNum && isMe) setShowMBPeek(true);
            else if (trapPeek.canPeek) setShowTrapPeek(true);
          }}
        >
          {glow && <div data-testid="activation-glow" style={{ position: 'absolute', top: 0, left: 0, width, height, boxSizing: 'border-box', borderRadius: 4, border: GLOW_BORDER, boxShadow: GLOW_SHADOW, pointerEvents: 'none', zIndex: 5 }} />}
          {hastarliqCard && (
            <img src={hastarliqCard.ImgURL} alt={hastarliqCard.CardName} data-testid="hastarliq-token" draggable={false}
              style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', transform: boardCardTransform({ down: false, flipped, card: hastarliqCard }) }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
          )}
          {(() => {
            // 🆕2026-12-16（ユーザー要望）＝空のゾーンに置かれたものは**全部を横に並べる**（旧＝1つだけ出して他は隠れた・GATE と V は上に重ねた）。
            //   🔴トラップは**名前も画像も描かない**（相手にも同じものが見える）＝自分のぶんは押すと覗ける。
            const marks: { key: string; icon: string; text: string; color: string; lead?: string; note?: string; dim?: boolean; title?: string; testId?: string; onTap?: () => void }[] = [];
            if (zoneBlock) marks.push({ key: 'block', icon: zoneBlock.icon, text: zoneBlock.text, lead: zoneBlock.lead, note: zoneBlock.note, dim: zoneBlock.later, color: '#ffbb77', title: zoneBlock.title, testId: 'zone-block-mark' });
            for (const [i, z] of zoneEffects.entries()) marks.push({ key: `effect${i}`, icon: z.icon, text: z.text, lead: z.lead, note: z.note, dim: z.later, color: z.up ? '#88bbff' : '#ff8877', title: z.title, testId: 'zone-effect-mark' });
            if (trapCardNum) marks.push({ key: 'trap', icon: '🪤', text: faceDownUnderCount && !faceDownCardNum ? `${iconLabels.zoneTrap}（下に${faceDownUnderCount}枚）` : iconLabels.zoneTrap, color: '#ffd700', testId: trapPeek.canPeek ? 'my-trap-marker' : 'op-trap-marker', onTap: trapPeek.canPeek ? () => setShowTrapPeek(true) : undefined });
            if (magicBoxCardNum) marks.push({ key: 'mb', icon: '📦', text: iconLabels.zoneMagicBox, color: '#bb88ff', onTap: isMe ? () => setShowMBPeek(true) : undefined });
            if (seedCardNum) marks.push({ key: 'seed', icon: '🌱', text: iconLabels.zoneSeed, color: '#44ff88' });
            if (faceDownCardNum) marks.push({ key: 'fd', icon: '🂠', text: faceDownUnderCount ? `裏向き（下に${faceDownUnderCount}枚）` : '裏向き', color: '#aaccee' });
            if (virusCount > 0) marks.push({ key: 'virus', icon: '🦠', text: iconLabels.zoneVirus, color: '#ff8888' });
            if (hasGate) marks.push({ key: 'gate', icon: '🚪', text: iconLabels.zoneGate, color: '#9fd0ff', title: '【ゲート】' });
            if (hasHastarliq && !hastarliqCard) marks.push({ key: 'hastarliq', icon: '🐙', text: 'ハスターリク', color: '#66ddcc', title: '【ハスターリク】' });
            if (!marks.length) return hastarliqCard ? null : <span style={{ fontSize: 8, color: C.textGhost, textAlign: 'center', padding: 2, lineHeight: 1.3 }}>{label}</span>;
            // 数が多いほど小さく描く＝枠からはみ出さない（枠の幅を個数で割った幅に収める）。
            const big = px > DEFAULT_ICON_SIZE;   // 大きくするときは1段の個数を減らして、文字の幅を空ける
            const longest = Math.max(...marks.flatMap(m => [m.text, m.lead ?? '', m.note ?? '']).map(t => [...t].length));
            // 長い文字（「ダブルクラッシュ」「アタック不可」）が横並びの幅に入らないときは縦に並べる。
            const perRow = big ? (marks.length <= 2 ? 1 : 2) : marks.length <= 3 ? (longest * 5 > width / marks.length - 4 ? 1 : marks.length) : Math.ceil(marks.length / 2);
            const rowH = Math.floor((height - 6) / Math.ceil(marks.length / perRow)) - 2;
            const cellW = Math.floor((width - (big ? 6 : 4) - (perRow - 1) * 2) / perRow);
            // 設定で大きくしたときも同じ＝それぞれの文字が枠に収まる大きさまで。
            const textBase = Math.max(5, Math.min(7, Math.floor(cellW / (big ? Math.max(...marks.map(m => m.text.length)) : 4.2))));
            const textSizeOf = (text: string) => big
              ? Math.max(textBase, Math.min(px, Math.floor(rowH * 0.45), Math.floor(cellW / [...text].length)))
              : Math.min(textBase, px, Math.max(5, Math.floor(cellW / [...text].length)));
            const textSize = Math.max(...marks.map(m => textSizeOf(m.text)));
            const iconSize = Math.max(6, Math.min(scaleIcon(14, px), Math.floor(cellW * 0.6), rowH - textSize * Math.max(...marks.map(m => 1 + Number(!!m.note) + Number(!!m.lead))) - 2, big ? Infinity : 14));
            return (
              <div style={{
                display: 'flex', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center',
                gap: 2, width: '100%', height: '100%', padding: 2, boxSizing: 'border-box', overflow: 'hidden',
                ...(hastarliqCard ? { position: 'relative', backgroundColor: 'rgba(0,0,0,0.55)' } : {}),   // トークンの上に重ねても読めるように
              }}>
                {marks.map(m => (
                  <div key={m.key} data-testid={m.testId} title={m.title}
                    onClick={m.onTap ? e => { e.stopPropagation(); m.onTap!(); } : undefined}
                    style={{
                      width: cellW, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, overflow: 'hidden', opacity: m.dim ? 0.65 : undefined,
                      cursor: m.onTap ? 'pointer' : undefined,
                    }}>
                    <span style={{ fontSize: iconSize, lineHeight: 1 }}>{m.icon}</span>
                    {m.lead && <span style={{ fontSize: Math.min(textSizeOf(m.text), Math.max(5, Math.floor(cellW / [...m.lead].length))), color: m.color, fontWeight: 'bold', lineHeight: 1, whiteSpace: 'nowrap' }}>{m.lead}</span>}
                    <span style={{ fontSize: textSizeOf(m.text), color: m.color, fontWeight: 'bold', lineHeight: 1, whiteSpace: 'nowrap' }}>{m.text}</span>
                    {m.note && <span style={{ fontSize: Math.min(textSizeOf(m.text), Math.max(5, Math.floor(cellW / [...m.note].length))), color: m.color, lineHeight: 1, whiteSpace: 'nowrap' }}>{m.note}</span>}
                  </div>
                ))}
              </div>
            );
          })()}
        </div>
        {charmCardNum && (
          <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-charm-peek`} onTap={() => setShowCharmModal(true)} />
        )}
        {facedownTop && (
          <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-facedown-peek`} onTap={() => setShowFacedownModal(true)} />
        )}
        {showHastarliq && hastarliqCard && <CardModal card={hastarliqCard} onClose={() => setShowHastarliq(false)} />}
        {showCharmModal && charmCardNum && (
          <CharmModal cardNum={charmCardNum} cards={cards} canView onClose={() => setShowCharmModal(false)} />
        )}
        {showFacedownModal && facedownTop && (
          <CharmModal cardNum={facedownTop} cards={cards} canView={!!isMe} label="裏向きで付いたカード（非公開）"
            onClose={() => setShowFacedownModal(false)} />
        )}
        {showMBPeek && magicBoxCardNum && isMe && (() => {
          const mbCardData = cardOf(magicBoxCardNum);
          return mbCardData ? <CardModal card={mbCardData} onClose={() => setShowMBPeek(false)} /> : null;
        })()}
        {showTrapPeek && trapPeek.canPeek && (() => {
          const trapCardData = cardOf(trapPeek.cardNum);
          return trapCardData ? <CardModal card={trapCardData} onClose={() => setShowTrapPeek(false)} /> : null;
        })()}
      </div>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
      <div
        style={{
          position: 'relative', width, height: height + extraH, flexShrink: 0,
          userSelect: 'none', touchAction: 'none', cursor: 'pointer',
          borderRadius: charmCardNum || trapCardNum ? '4px 4px 0 0' : 4,
        }}
        onClick={() => { if (n) setShowModal(true); }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchPos.current = null; }}
      >
        {stack!.map((cardNum, i) => {
          const card = cardOf(cardNum);
          const top = (n - 1 - i) * SIGNI_STACK_OFFSET;
          const isTopCard = i === n - 1;
          const imgTransform = boardCardTransform({ down: isDown && isTopCard, flipped, card });
          return (
            <div key={i} style={{
              position: 'absolute', top, left: 0,
              width, height, borderRadius: 4, overflow: 'hidden',
              zIndex: i + 1,
              border: C.borderCard, backgroundColor: C.bgCard,
            }}>
              {card ? (
                <>
                  <img src={card.ImgURL} alt={card.CardName} draggable={false}
                    style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block',
                      transform: imgTransform }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                  />
                  {/* 誤表記の印は右上の印の列に出す（下の重ねたカードには出さない）。 */}
                </>
              ) : (
                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <span style={{ fontSize: 8, color: C.textVeryFaint }}>{cardNum}</span>
                </div>
              )}
            </div>
          );
        })}
        {(() => {
          const topNum = stack![n - 1];
          const topCard = cardOf(topNum);
          const basePow = topCard?.Power;
          if (!basePow || basePow === '-') return null;
          const effPow = effectivePowers?.get(topNum);
          // Power「∞」はInfinity扱い（parseIntだとNaNになり常時デバフ色で表示されてしまう）
          const baseNum = basePow === '∞' ? Infinity : parseInt(basePow, 10);
          const rawPow = effPow !== undefined ? effPow : baseNum;
          const displayPow = Math.max(0, rawPow);
          const isBuffed = effPow !== undefined && effPow !== baseNum;
          return (
            <div style={{
              position: 'absolute',
              bottom: extraH + 3,
              left: 0, right: 0,
              textAlign: 'center',
              zIndex: n + 1,
              pointerEvents: 'none',
              fontSize: 13,
              fontWeight: 'bold',
              color: isBuffed ? (effPow! > baseNum ? '#0066ff' : '#ff2200') : '#000000',
              lineHeight: 1,
              textShadow: [
                '-1px -1px 0 #fff', '1px -1px 0 #fff',
                '-1px  1px 0 #fff', '1px  1px 0 #fff',
                ' 0px -1px 0 #fff', '0px  1px 0 #fff',
                '-1px  0px 0 #fff', '1px  0px 0 #fff',
              ].join(', '),
            }}>
              {displayPow.toLocaleString()}
            </div>
          );
        })()}
        <AbilityMarks mark={abilityMark} offset={extraH} zIndex={n + 6} />
        {glow && <div data-testid="activation-glow" style={{ position: 'absolute', top: 0, left: 0, width, height, boxSizing: 'border-box', borderRadius: 4, border: GLOW_BORDER, boxShadow: GLOW_SHADOW, pointerEvents: 'none', zIndex: n + 7 }} />}
        {(() => {
          // 🆕2026-12-16（ユーザー要望）＝**キーワード能力と凍結は左上に縦に並べ、それ以外の印は右上に縦に並べる**
          //   （旧＝右上の V・×N・MB が同じ位置で重なり、TRAP・SEED・ACE・菌は下に散っていた）。
          //   列が枠の高さを超えたら内側へ次の列を作る（パワーの数字の上で止める）。
          //   大きくしたときは「能力消去」「能力取得」の手前でも止める（重なって読めなくなるため）。
          const abilityRows = px > DEFAULT_ICON_SIZE ? Number(!!abilityMark?.lost) + Number(!!abilityMark?.gained) : 0;
          const heightOf = (size: number) => Math.max(16, iconRowHeight(size), height - 20 - abilityRows * iconRowHeight(px));
          const topCard = cardOf(stack![n - 1]);
          const leftTexts = [...(isFrozen ? [iconLabels.frozen] : []), ...statusKeywords.flatMap(kw => { const b = KEYWORD_BADGES.find(x => x.keyword === kw); return b ? [iconLabels[b.iconKey]] : []; })];
          // ⚠下の右上の列と同じ中身（増やすときは両方に足す＝大きくしたときに印が隠れない大きさを決めるため）。
          const rightTexts = [
            ...(zoneBlock ? [zoneBlock.badge] : []), ...zoneEffects.flatMap(z => z.badge ?? []),
            ...(topCard && misprintOfCard(topCard) ? ['誤', '誤'] : []), ...(isChangedCard(topCard) ? ['変化'] : []), ...(n > 1 ? [`×${n}`] : []), ...(virusCount > 0 ? ['感染'] : []),
            ...(hasGate ? [iconLabels.gate] : []), ...(hasHastarliq ? ['ハスターリク'] : []), ...(levelMark ? [`Lv${levelMark.now}`] : []), ...(isDrive ? [iconLabels.drive] : []), ...(isAwakened ? ['覚醒'] : []), ...(isPuppet ? ['傀儡'] : []),
            ...(charmCardNum ? ['チャーム'] : []), ...(isArmored ? ['血晶'] : []), ...(soulCardNum ? ['ソウル'] : []), ...(chokkinCount > 0 ? [`菌×${chokkinCount}`] : []),
            ...(acceCardNums?.length ? [`アクセ${acceCardNums.length > 1 ? `×${acceCardNums.length}` : ''}`] : []),
            ...(trapCardNum ? [iconLabels.trap] : []), ...(seedCardNum ? [iconLabels.seed] : []), ...(magicBoxCardNum ? [iconLabels.magicBox] : []),
          ];
          const colPx = fitIconColumns(px, leftTexts, rightTexts, width, heightOf);
          const colMax = heightOf(colPx);
          const badge = (bg: string, fg: string, text = '') => markStyle(bg, fg, fitIconSize(colPx, text, width));
          const hasLeft = isFrozen || statusKeywords.length > 0;
          return (
            <>
              {hasLeft && (
                <div style={{
                  position: 'absolute', top: extraH + 2, left: 2, maxHeight: colMax,
                  display: 'flex', flexDirection: 'column', flexWrap: 'wrap', alignItems: 'flex-start', alignContent: 'flex-start', gap: 1,
                  pointerEvents: 'none', zIndex: n + 4,
                }}>
                  {isFrozen && (
                    <div title="凍結" style={markStyle('rgba(100,180,255,0.92)', '#003366', colPx)}>{iconLabels.frozen}</div>
                  )}
                  {statusKeywords.map(kw => {
                    const b = KEYWORD_BADGES.find(x => x.keyword === kw);
                    if (!b) return null;
                    return (
                      <div key={kw} title={kw} style={markStyle(b.bg, b.fg, fitIconSize(colPx, iconLabels[b.iconKey], width))}>{iconLabels[b.iconKey]}</div>
                    );
                  })}
                </div>
              )}
              <div style={{
                position: 'absolute', top: extraH + 2, right: 2, maxHeight: colMax,
                display: 'flex', flexDirection: 'column', flexWrap: 'wrap-reverse', alignItems: 'flex-end', alignContent: 'flex-start', gap: 1,
                pointerEvents: 'none', zIndex: n + 5,
              }}>
                {/* 誤表記の印は一番上（印の半分の高さぶん下げた位置から並べ始める）。 */}
                {topCard && <MisprintBadge card={topCard} size={misprintBadgeSize(width, colPx)}
                  style={{ position: 'static', marginTop: Math.round(misprintBadgeSize(width, colPx) / 2) }} />}
                <ChangedBadge card={topCard} fontSize={colPx} style={{ position: 'static' }} />
                {zoneBlock && <div data-testid="zone-block-mark" title={zoneBlock.title} style={{ ...badge('rgba(150,60,0,0.92)', '#ffe2c4', zoneBlock.badge), opacity: zoneBlock.later ? 0.75 : undefined }}>{zoneBlock.badge}</div>}
                {zoneEffects.map((z, i) => z.badge && (
                  <div key={i} data-testid="zone-effect-mark" title={z.title} style={{ ...badge(z.up ? 'rgba(20,60,140,0.92)' : 'rgba(130,20,20,0.92)', '#fff', z.badge), opacity: z.later ? 0.75 : undefined }}>{z.badge}</div>
                ))}
                {n > 1 && <div style={badge(C.accent, C.text)}>×{n}</div>}
                {virusCount > 0 && <div style={badge('rgba(180,0,0,0.88)', '#fff')}>感染</div>}
                {hasGate && <div title="【ゲート】" style={badge('rgba(20,40,90,0.92)', '#9fd0ff')}>{iconLabels.gate}</div>}
                {hasHastarliq && <div title="【ハスターリク】" style={badge('rgba(0,70,70,0.92)', '#66ddcc', 'ハスターリク')}>ハスターリク</div>}
                {/* 🆕2026-12-19（報告）＝レベルの変動・ドライブ・覚醒・傀儡・チャーム */}
                {levelMark && <div title="レベルが変わっている" style={changeMarkStyle(levelMark.up, colPx)}>Lv{levelMark.now}</div>}
                {isDrive && <div style={badge('rgba(0,90,160,0.92)', '#fff')}>{iconLabels.drive}</div>}
                {isAwakened && <div style={badge('rgba(190,130,0,0.92)', '#fff')}>覚醒</div>}
                {isPuppet && <div style={badge('rgba(70,40,110,0.92)', '#e6d4ff')}>傀儡</div>}
                {charmCardNum && <div style={badge('rgba(120,20,90,0.92)', '#ffd6f2')}>チャーム</div>}
                {isArmored && <div style={badge('rgba(180,0,0,0.90)', '#ffe0e0')}>血晶</div>}
                {soulCardNum && <div title={`【ソウル】${cardOf(soulCardNum)?.CardName ?? ''}`} style={badge('rgba(170,60,0,0.92)', '#ffe6cc')}>ソウル</div>}
                {chokkinCount > 0 && <div style={badge('rgba(0,120,30,0.90)', '#fff')}>菌×{chokkinCount}</div>}
                {!!acceCardNums?.length && (
                  <div style={badge('rgba(0,120,60,0.9)', '#fff')}>アクセ{acceCardNums.length > 1 ? `×${acceCardNums.length}` : ''}</div>
                )}
                {trapCardNum && (
                  // 🔑シグニが居るゾーンの【トラップ】は札の上のバッジ＝**自分のぶんだけ押して中身を見られる**。
                  //   ⚠押せるようにするので `stopPropagation`（親はシグニのカード詳細を開く）。
                  <div
                    data-testid={trapPeek.canPeek ? 'my-trap-marker' : 'op-trap-marker'}
                    onClick={e => { if (trapPeek.canPeek) { e.stopPropagation(); setShowTrapPeek(true); } }}
                    style={{ ...badge('rgba(80,60,0,0.9)', '#ffd700', iconLabels.trap),
                      pointerEvents: trapPeek.canPeek ? 'auto' : 'none', cursor: trapPeek.canPeek ? 'pointer' : undefined }}>
                    {iconLabels.trap}
                  </div>
                )}
                {seedCardNum && <div style={badge('rgba(0,60,20,0.9)', '#44ff88')}>{iconLabels.seed}</div>}
                {magicBoxCardNum && (
                  <div
                    style={{ ...badge('rgba(60,0,120,0.9)', '#bb88ff', iconLabels.magicBox), pointerEvents: 'auto', cursor: isMe ? 'pointer' : 'default' }}
                    onClick={(e) => { if (isMe) { e.stopPropagation(); setShowMBPeek(true); } }}
                  >
                    {iconLabels.magicBox}
                  </div>
                )}
              </div>
            </>
          );
        })()}
      </div>
      {charmCardNum && (
        <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-charm-peek`}
          onTap={() => setShowCharmModal(true)} />
      )}
      {facedownTop && (
        <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-facedown-peek`}
          onTap={() => setShowFacedownModal(true)} />
      )}
      {/* 🆕2026-12-22（報告 cf492ef3「シグニの下にあるトラップが分からない」）＝チャームと同じく札の下に裏向きの端を見せる。
          中身を見られるのは自分のぶんだけ（`facedownPeek`）＝相手のものは押しても何も出ない。 */}
      {trapCardNum && (
        <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-trap-peek`}
          onTap={() => { if (trapPeek.canPeek) setShowTrapPeek(true); }} />
      )}
      {/* 🆕2026-12-22＝同じ形の【シード】【マジックボックス】も、シグニが居るゾーンでは札の下に端を見せる（旧＝小さい印だけ）。 */}
      {seedCardNum && (
        <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-seed-peek`} onTap={() => {}} />
      )}
      {magicBoxCardNum && (
        <CharmPeek flipped={flipped} width={width} testId={`${isMe ? 'my' : 'op'}-magicbox-peek`}
          onTap={() => { if (isMe) setShowMBPeek(true); }} />
      )}
      </div>
      {showModal && stack && (() => {
        // 🆕2026-10-01（ユーザー要望「アクセなど重なったカードの下が見えない。ルリグと同じスワイプで」）＝
        //   **シグニ → アクセ → 下のカード** の順にスワイプで見られる（アクセは別の置き場なので、旧は「ACE」の印しか無かった）。
        //   ⚠チャーム（お互いに見られる）・裏向きで付いたカード（持ち主だけ）は下の小窓をタップして見る＝ここには入れない。
        const view = signiStackView(stack, acceCardNums, hastarliqCard ? [HASTARLIQ_CARD] : []);
        return <CardStackModal stack={view.stack} labels={view.labels} cards={cards} onClose={() => setShowModal(false)} actions={actions} />;
      })()}
      {showMBPeek && magicBoxCardNum && isMe && (() => {
        const mbCard = cardOf(magicBoxCardNum);
        return mbCard ? <CardModal card={mbCard} onClose={() => setShowMBPeek(false)} /> : null;
      })()}
      {showCharmModal && charmCardNum && (
        <CharmModal cardNum={charmCardNum} cards={cards} canView onClose={() => setShowCharmModal(false)} />
      )}
      {showFacedownModal && facedownTop && (
        <CharmModal cardNum={facedownTop} cards={cards} canView={!!isMe} label="裏向きで付いたカード（非公開）"
          onClose={() => setShowFacedownModal(false)} />
      )}
      {showTrapPeek && trapPeek.canPeek && (() => {
        const trapCard = cardOf(trapPeek.cardNum);
        return trapCard ? <CardModal card={trapCard} onClose={() => setShowTrapPeek(false)} /> : null;
      })()}
    </>
  );
}

// ─── CharmPeek: チャームカードの覗き表示 ──────────────────────────
const CHARM_PEEK_H = 20;
export function CharmPeek({ width, onTap, testId, flipped = false }: { width: number; onTap: () => void; testId?: string; flipped?: boolean; }) {
  const touchPos = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      data-testid={testId}
      style={{
        width, height: CHARM_PEEK_H, overflow: 'hidden', flexShrink: 0,
        cursor: 'pointer', borderRadius: '0 0 4px 4px',
        border: '1px solid rgba(100,150,255,0.35)', borderTop: 'none',
        touchAction: 'none', userSelect: 'none',
      }}
      onClick={onTap}
      onTouchStart={e => { e.preventDefault(); touchPos.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={e => {
        e.preventDefault();
        if (!touchPos.current) return;
        const dx = e.changedTouches[0].clientX - touchPos.current.x;
        const dy = e.changedTouches[0].clientY - touchPos.current.y;
        touchPos.current = null;
        if (Math.sqrt(dx * dx + dy * dy) < 10) onTap();
      }}
      onTouchCancel={() => { touchPos.current = null; }}
    >
      <img
        src="/Card_Black.jpg"
        alt="charm"
        draggable={false}
        style={{ width: '100%', height: Math.round(width * 1.4), objectFit: 'cover', objectPosition: 'top',
          display: 'block', pointerEvents: 'none', transform: boardCardTransform({ down: false, flipped }) }}
      />
    </div>
  );
}

// ─── CharmModal: チャーム・裏向きで付いたカードをタップしたとき ──────────────────────────
// 🔴2026-12-20（報告 9567c98f・ユーザー確認）＝**【チャーム】は裏向きで付くが、お互いのプレイヤーが中身を確認できる**＝常に `canView`。
//   裏向きで付けられたカード（`signi_facedown_attached`）は別物＝持ち主だけ。
export function CharmModal({ cardNum, cards, canView, onClose, label = '裏向きのカード（非公開）' }: {
  cardNum: string; cards: CardData[]; canView: boolean; onClose: () => void; label?: string;
}) {
  const card = useBoardCard(cards)(cardNum);
  if (canView && card) return <CardModal card={card} onClose={onClose} />;
  return createPortal(
    <div
      {...peekViewProps}
      onClick={onClose}
      onTouchEnd={e => { e.preventDefault(); onClose(); }}
      style={{ position: 'fixed', inset: 0, zIndex: 3000,
        backgroundColor: 'rgba(0,0,0,0.95)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', padding: 20 }}
    >
      <img src="/Card_Black.jpg" alt="charm back" draggable={false}
        style={{ maxWidth: '90vw', maxHeight: '62vh', objectFit: 'contain', borderRadius: 10 }} />
      <p style={{ color: C.textFaint, fontSize: 12, marginTop: 12 }}>{label}</p>
    </div>,
    document.body,
  );
}

// ─── 手札表示 ──────────────────────────────────────────────────────
export function HandCards({ cardNums, cards, faceDown, getCardActions, isMe = true }: {
  /** 下の席の手札か（CPU観戦の上の席だけ false＝個体番号は両者で重なるので、光らせる側を分ける）。 */
  isMe?: boolean;
  cardNums: string[];
  cards: CardData[];
  faceDown?: boolean;
  getCardActions?: (cardNum: string, index: number) => CardAction[];
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [cw, setCw] = useState(0);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    setCw(el.clientWidth);
    const ro = new ResizeObserver(([entry]) => setCw(entry.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const glowing = useContext(ActivationGlowContext);
  const cardW = 50;
  const cardH = 70;
  const n = cardNums.length;

  const spacing = n <= 1
    ? 0
    : Math.min(cardW + 4, cw > cardW ? (cw - cardW) / (n - 1) : 4);

  return (
    // 🆕2026-09-22＝**手札が0枚でも1枚分の高さを確保する**（ユーザー指摘＝0枚になると列が消えて盤面がガタつく）。
    <div ref={containerRef} {...peekViewProps} style={{ width: '100%', height: cardH, flexShrink: 0 }}>
      {n > 0 && (
        <div style={{ position: 'relative', height: cardH, width: '100%' }}>
          {cardNums.map((num, i) => (
            <div key={i} data-testid={`${faceDown ? 'op' : 'my'}-hand-card-${i}`} data-card-num={faceDown ? undefined : getCardNum(num)}
              style={{ position: 'absolute', left: i * spacing, top: 0, zIndex: i }}>
              <CardSlot cardNum={num} cards={cards} width={cardW} height={cardH} faceDown={faceDown} glow={!faceDown && glowing?.spot === 'hand' && glowing.isMe === isMe && glowing.id === num}
                actions={!faceDown && getCardActions ? getCardActions(num, i) : undefined} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── 数値バッジ ──────────────────────────────────────────────────────
export function Stat({ label, value, color = C.statDefault, onClick, testId, glow, badge }: {
  /** 右上に重ねる小さな札（高さは変えない）。 */
  badge?: string; glow?: boolean; label: string; value: number; color?: string; onClick?: () => void; testId?: string;
}) {
  return onClick ? (
    <div
      data-testid={testId}
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
        padding: '5px 5px', borderRadius: 7,
        backgroundColor: C.bgBadge, border: C.borderBadge,
        ...(glow ? { outline: GLOW_BORDER, boxShadow: GLOW_SHADOW } : {}),
        cursor: 'pointer', userSelect: 'none', position: 'relative',
      }}
    >
      {badge && (
        <span data-testid={testId ? `${testId}-badge` : undefined} style={{
          position: 'absolute', top: -5, right: -4, zIndex: 6, padding: '1px 3px', borderRadius: 5, pointerEvents: 'none',
          fontSize: 8, fontWeight: 'bold', lineHeight: 1.1, whiteSpace: 'nowrap', color: '#ffffff', backgroundColor: '#8a3f8a',
        }}>{badge}</span>
      )}
      <span style={{ fontSize: 14, fontWeight: 'bold', color, lineHeight: 1 }}>{value}</span>
      <span style={{ fontSize: 8, color: C.textBadge, lineHeight: 1 }}>{label}</span>
    </div>
  ) : (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, padding: '3px 4px', borderRadius: 7, ...(glow ? { outline: GLOW_BORDER, boxShadow: GLOW_SHADOW } : {}) }}>
      <span style={{ fontSize: 13, fontWeight: 'bold', color, lineHeight: 1 }}>{value}</span>
      <span style={{ fontSize: 8, color: C.textStatDim, lineHeight: 1 }}>{label}</span>
    </div>
  );
}

// ─── ZoneCardModal: ゾーンのカード一覧 ──────────────────────────────
export function ZoneCardModal({ title, cardNums, cards, onClose, getCardActions, abilityMarks, excluded, tokens }: {
  /** 🆕2027-01-03＝デッキのカードが使うトークン＝ルリグデッキの一覧の下に並べる（見るだけ・絵柄は自分のデッキのもの）。 */
  tokens?: CardData[];
  /** ゲームから除外されたカード＝区切り線の下に並べる（トラッシュとルリグトラッシュの一覧が渡す・分け方は `exclusionPileOf`・操作は無い）。 */
  excluded?: string[];
  title: string;
  cardNums: string[];
  cards: CardData[];
  onClose: () => void;
  getCardActions?: (cardNum: string) => CardAction[];
  abilityMarks?: Record<string, AbilityMark>;
}) {
  return createPortal(
    <div
      {...peekViewProps}
      onClick={onClose}
      onTouchEnd={e => { e.preventDefault(); onClose(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 2500,
        backgroundColor: 'rgba(0,0,0,0.93)',
        display: 'flex', flexDirection: 'column',
        // 🆕2026-12-02＝上端は右上の ↺・終了（`SystemOverlays`・z 9998）と重なって「閉じる」が押せなかった＝その下から始める。
        padding: '42px 12px 14px', boxSizing: 'border-box',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        onTouchEnd={e => e.stopPropagation()}
        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12, flexShrink: 0 }}>
        <span style={{ color: C.textSub, fontWeight: 'bold', fontSize: 15 }}>
          {title}
          <span style={{ color: C.textUiFaint, fontSize: 12, fontWeight: 'normal', marginLeft: 8 }}>{cardNums.length}枚</span>
        </span>
        <button onClick={onClose}
          style={{ padding: '5px 16px', borderRadius: 6, border: C.borderUI, backgroundColor: C.bgButtonDark, color: C.textDim, cursor: 'pointer', fontSize: 13 }}>
          閉じる
        </button>
      </div>
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {cardNums.length === 0 ? (
          <p style={{ color: C.textVeryFaint, textAlign: 'center', marginTop: 40, fontSize: 13 }}>カードなし</p>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {cardNums.map((num, i) => (
              <div key={i}
                data-testid={`zone-card-${i}`} data-card-num={getCardNum(num)}
                onClick={e => e.stopPropagation()}
                onTouchEnd={e => e.stopPropagation()}>
                <CardSlot cardNum={num} cards={cards} width={62} height={87} abilityMark={abilityMarks?.[num]}
                  actions={getCardActions ? getCardActions(num) : undefined} />
              </div>
            ))}
          </div>
        )}
        {!!tokens?.length && (
          <div data-testid="deck-tokens" style={{ marginTop: 18, paddingTop: 10, borderTop: '2px solid #a8842c' }}>
            <p style={{ color: C.textSub, fontWeight: 'bold', fontSize: 14, margin: '0 0 8px' }}>
              使うトークン
              <span style={{ color: C.textUiFaint, fontSize: 12, fontWeight: 'normal', marginLeft: 8 }}>{tokens.length}種</span>
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {tokens.map(t => (
                <div key={t.CardNum} data-testid={`deck-token-${t.CardNum}`} onClick={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()}>
                  <CardSlot cardNum={t.CardNum} cards={tokens} width={62} height={87} />
                </div>
              ))}
            </div>
          </div>
        )}
        {excluded && (
          <div data-testid="excluded-zone" style={{ marginTop: 18, paddingTop: 10, borderTop: '2px solid #8a3f8a' }}>
            <p style={{ color: C.textSub, fontWeight: 'bold', fontSize: 14, margin: '0 0 8px' }}>
              ゲームから除外
              <span style={{ color: C.textUiFaint, fontSize: 12, fontWeight: 'normal', marginLeft: 8 }}>{excluded.length}枚</span>
            </p>
            {excluded.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {excluded.map((num, i) => (
                  <div key={i}
                    data-testid={`excluded-card-${i}`} data-card-num={getCardNum(num)}
                    onClick={e => e.stopPropagation()}
                    onTouchEnd={e => e.stopPropagation()}>
                    <CardSlot cardNum={num} cards={cards} width={62} height={87} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ─── プレイヤー盤面 ──────────────────────────────────────────────────
export function PlayerField({ state, cards, isMe, deckTokens, getSigniZoneActions, getLrigDeckCardActions, getLrigFieldActions, getKeyPieceActions, getAssistLActions, getAssistRActions, getFreeZoneActions, getTrashCardActions, getLrigTrashCardActions, getEnergyCardActions, closeZoneSignal, effectivePowers, dynamicKeywords, fieldMarks, abilityMarks, zoneBlockMarks, zoneEffectMarks, revealLrigDeck, flipped = false }: {
  state: PlayerState; cards: CardData[]; isMe: boolean;
  /** 🆕2027-01-03＝自分のデッキのカードが使うトークン（ルリグデッキの一覧の下に出す）。 */
  deckTokens?: CardData[];
  getSigniZoneActions?: (rawZoneIdx: number) => CardAction[];
  getLrigDeckCardActions?: (cardNum: string) => CardAction[];
  getLrigFieldActions?: () => CardAction[];
  getKeyPieceActions?: () => CardAction[];
  getAssistLActions?: () => CardAction[];
  getAssistRActions?: () => CardAction[];
  getFreeZoneActions?: (cardNum: string) => CardAction[];
  getTrashCardActions?: (cardNum: string) => CardAction[];
  /** 🆕§5.3 `O-586`＝ルリグトラッシュのカードアクション（相手側＝`PR-433` で借りたアーツの使用）。 */
  getLrigTrashCardActions?: (cardNum: string) => CardAction[];
  /** 🆕エナゾーンのカードから起動する【起】（§5.3 `O-114`・`WXDi-P06-077-E2`）。トラッシュ側と同型。 */
  getEnergyCardActions?: (cardNum: string) => CardAction[];
  closeZoneSignal?: number;
  effectivePowers?: Map<string, number>;
  dynamicKeywords?: Record<string, string[]>;
  /** 🆕2026-12-19＝レベル・リミットの変動の印（`battle/ui/fieldMarks.ts`）。 */
  fieldMarks?: FieldMarks;
  /** 🆕2026-12-22＝「能力消去」「能力取得」の印（`battle/ui/fieldMarks.ts` の `collectAbilityMarks`）。 */
  abilityMarks?: Record<string, AbilityMark>;
  /** 🆕2026-12-27＝シグニゾーンごとの「配置不可」の印（`battle/ui/zoneBlockMarks.ts`）。 */
  zoneBlockMarks?: (ZoneBlockMark | undefined)[];
  /** 🆕2026-12-28＝シグニゾーンごとの、掛かっている効果の印（`battle/ui/zoneEffectMarks.ts`）。 */
  zoneEffectMarks?: ZoneEffectMark[][];
  /** 🆕2026-12-02＝相手側でもルリグデッキを開ける（CPU観戦の上の席＝両者とも見てよい）。対戦では渡さない。 */
  revealLrigDeck?: boolean;
  /** 盤面のカードの画像だけを180度回す（対戦設定「相手のカードの反転表示」）。 */
  flipped?: boolean;
}) {
  const [zoneModal, setZoneModal] = useState<{
    title: string; cardNums: string[]; isLrigDeck?: boolean; isFreeZone?: boolean; isTrash?: boolean; isEnergy?: boolean; isLrigTrash?: boolean;
  } | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (closeZoneSignal) setZoneModal(null);
  }, [closeZoneSignal]);
  const lingering = useLingeringCheck(state);
  const glowing = useContext(ActivationGlowContext);
  const glowSpot = glowing && glowing.isMe === isMe ? glowing.spot : null;
  const glowAt = (s: GlowSpot) => glowSpot === s;
  const cardOf = useBoardCard(cards);
  const iconPx = useIconSize();
  const signiW = 82, signiH = 82;
  const lowerW = 58, lowerH = 58;
  const lrigW  = 70, lrigH  = 70;


  // 除外されたカードの置き場は1つ（`state.excluded`）＝見せるときだけ種類で2つの一覧に分ける。
  const excludedIn: Record<'trash' | 'lrig_trash', string[]> = { trash: [], lrig_trash: [] };
  for (const n of state.excluded ?? []) excludedIn[exclusionPileOf(cards.find(c => c.CardNum === getCardNum(n))?.Type)].push(n);
  const statsRow = (
    <div style={{ display: 'flex', gap: 3, justifyContent: 'center', flexWrap: 'wrap', padding: '2px 0', alignItems: 'center' }}>
      <Stat label="手札" glow={glowAt('hand') && !((isMe || revealLrigDeck) && state.hand.includes(glowing!.id))}        value={state.hand.length} color="#7ab8ff" />
      <Stat label="デッキ" glow={glowAt('deck')}      value={state.deck.length} />
      {isMe || revealLrigDeck
        ? <Stat label="ルリグDK" glow={glowAt('lrig_deck')} value={state.lrig_deck.length} testId={isMe ? 'my-lrig-dk' : 'op-lrig-dk'} onClick={() => setZoneModal({ title: 'ルリグデッキ', cardNums: state.lrig_deck, isLrigDeck: true })} />
        : <Stat label="ルリグDK" glow={glowAt('lrig_deck')} value={state.lrig_deck.length} />
      }
      <Stat label="ライフ" glow={glowAt('life')}      value={state.life_cloth.length} color="#bb3333" />
      <Stat label="エナ" glow={glowAt('energy')}        value={state.energy.length}     testId={isMe ? 'my-energy' : undefined} onClick={() => setZoneModal({ title: 'エナゾーン', cardNums: state.energy, isEnergy: isMe })} />
      {/* 🆕**§5.3 `O-185`（2026-09-04）＝相手のトラッシュにもカードアクションを出せるようにした。**
          原文「**対戦相手の**トラッシュからスペルを…このターン、あなたはそれらを使用してもよい」は、
          **相手のトラッシュに置いたまま使う**ので、入口が相手側のゾーンにしか無い。
          ⚠`isTrash` を `isMe` で切っていたため、相手のトラッシュは**アクション欄そのものが無効**だった。
          ⚠`getTrashCardActions` が未指定の呼び出し（従来どおり）では何も出ないので、既存画面は変わらない。 */}
      <Stat label="トラッシュ" glow={glowAt('trash')}  value={state.trash.length}      testId={isMe ? 'my-trash' : 'op-trash'}
        badge={excludedIn.trash.length ? `除外${excludedIn.trash.length}` : undefined} onClick={() => setZoneModal({ title: 'トラッシュ', cardNums: state.trash, isTrash: true })} />
      <Stat label="Lトラッシュ" glow={glowAt('lrig_trash')} value={state.lrig_trash.length} testId={isMe ? 'my-lrig-trash' : 'op-lrig-trash'}
        badge={excludedIn.lrig_trash.length ? `除外${excludedIn.lrig_trash.length}` : undefined} onClick={() => setZoneModal({ title: 'ルリグトラッシュ', cardNums: state.lrig_trash, isLrigTrash: true })} />
      <Stat label="コイン"      value={state.coins} color="#cc8800" />
      {/* 🆕§5.3 `O-292`＝ライバートークン（「コラボライバーN人を呼ぶ」で得て「コラボする」で使う）。持っているときだけ出す。 */}
      {(state.liver_tokens ?? 0) > 0 && (
        <Stat label="ライバー" value={state.liver_tokens ?? 0} color="#d08bd0" testId={isMe ? 'my-liver-tokens' : 'op-liver-tokens'} />
      )}
    </div>
  );

  // キーワードの印の材料＝能力を失った後も残っている付与だけ（次の相手ターン終了時までの付与も含む）。
  const grantedKeywords = abilityMarks
    ? Object.fromEntries(Object.entries(abilityMarks).map(([num, m]) => [num, m.keywords])) : state.keyword_grants;
  const lostNums = abilityMarks ? Object.keys(abilityMarks).filter(num => abilityMarks[num].lost) : state.abilities_removed;
  const rawSigni = state.field.signi ?? [null, null, null];
  const displaySigni = isMe ? rawSigni : [...rawSigni].reverse();
  const freeZoneCards = state.field.free_zone ?? [];
  const beatZoneCards = state.field.beat_zone ?? [];
  // 🆕§5.3 `O-538`＝チアゾーン（`field.cheer`）も同じ枠に出す（先頭＝画像はチアゾーンのカード）
  const cheerNum = state.field.cheer ?? null;
  const cheerDown = !!cheerNum && !!state.field.cheer_down;
  const cheerFrozen = !!cheerNum && !!state.field.cheer_frozen;   // 🆕§5.3 `O-538` 段階5
  // 🆕§5.3 `O-540`＝チアゾーンのシグニに付いた【チャーム】【アクセ】（置き場は添字3）。
  const cheerCharm = cheerNum ? (state.field.signi_charms?.[3] ?? null) : null;
  const cheerAcceCount = cheerNum ? (normalizeAcceSlot(state.field.signi_acce?.[3])?.length ?? 0) : 0;
  // 🆕§5.3 `O-542`(b)＝チアゾーンのシグニの下のカード（公開＝シグニゾーンの重なりと同じ）。
  const cheerUnderCards = cheerNum ? (state.field.cheer_under ?? []) : [];
  // 🆕2026-12-15＝絆・コラボライバーのトークン（見せるだけ・操作は無い＝`battle/ui/freeZoneTokens.ts`）。
  const tokenCards = freeZoneTokenNums(state, cards);
  // フリーゾーンとビートゾーンを合算して表示
  const allFreeCards = [...(cheerNum ? [cheerNum] : []), ...freeZoneCards, ...beatZoneCards, ...tokenCards];
  const hasBeat = beatZoneCards.length > 0;
  const freeZoneW = 52, freeZoneH = signiH;
  const freeMark = fitIconSize(scaleIcon(8, iconPx), '能力消去', freeZoneW);   // フリーゾーンの中の印（4文字が枠に収まる大きさまで）

  const freeZoneSlot = (
    <div
      data-testid={`${isMe ? 'my' : 'op'}-cheer-zone`}
      data-cheer={cheerNum ?? ''}
      data-free-tokens={tokenCards.join(',')}
      data-cheer-down={cheerDown ? '1' : '0'}
      data-cheer-frozen={cheerFrozen ? '1' : '0'}
      onClick={() => allFreeCards.length > 0 && setZoneModal({ title: 'フリーゾーン/ビート', cardNums: [...allFreeCards, ...(cheerNum ? (normalizeAcceSlot(state.field.signi_acce?.[3]) ?? []) : []), ...(cheerCharm ? [cheerCharm] : []), ...cheerUnderCards], isFreeZone: isMe })}
      style={{
        width: freeZoneW, height: freeZoneH, borderRadius: 6, flexShrink: 0,
        boxShadow: glowAt('free') ? GLOW_SHADOW : undefined,
        border: glowAt('free') ? GLOW_BORDER : hasBeat ? '1px solid #ff8844' : (allFreeCards.length > 0 ? '1px solid #5599bb' : '1px dashed #334455'),
        backgroundColor: hasBeat ? 'rgba(120,50,0,0.35)' : (allFreeCards.length > 0 ? 'rgba(40,80,100,0.35)' : 'rgba(20,30,40,0.2)'),
        cursor: allFreeCards.length > 0 ? 'pointer' : 'default',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        position: 'relative', overflow: 'hidden',
        // 🆕2026-12-21（ユーザー要望）＝カードが無いときは出さない（場所は残す＝シグニの列が左右にずれない・要素は実機シナリオが読む）。
        visibility: allFreeCards.length > 0 ? 'visible' : 'hidden',
      }}>
      {allFreeCards.length > 0 ? (
        <>
          <img
            src={cardOf(cheerNum ?? allFreeCards[allFreeCards.length - 1])?.ImgURL ?? ''}
            alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: cheerNum ? (cheerDown ? 0.5 : 0.9) : 0.6,
              transform: [boardCardTransform({ down: cheerDown, flipped, card: cardOf(cheerNum) }), cheerDown ? 'scale(0.7)' : ''].filter(Boolean).join(' ') || undefined }}
            onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
          <div style={{ position: 'relative', zIndex: 1, textAlign: 'center' }}>
            {hasBeat && (
              <div style={{ fontSize: freeMark, color: '#ffaa66', fontWeight: 'bold', marginBottom: 2 }}>BEAT</div>
            )}
            {(cheerNum || freeZoneCards.some(n => state.keyword_grants?.[n]?.includes('チアガール'))) && (
              <div style={{ fontSize: freeMark, color: '#aaddff', fontWeight: 'bold', marginBottom: 2 }}>CHEER</div>
            )}
            {isChangedCard(cardOf(cheerNum)) && <ChangedBadge card={cardOf(cheerNum)} fontSize={freeMark} style={{ position: 'static', display: 'inline-block', marginBottom: 2 }} />}
            {cheerFrozen && (
              <div style={{ fontSize: freeMark, color: '#9fe8ff', fontWeight: 'bold', marginBottom: 2 }}>凍結</div>
            )}
            {(cheerCharm || cheerAcceCount > 0) && (
              <div data-testid={`${isMe ? 'my' : 'op'}-cheer-attached`}
                style={{ fontSize: freeMark, color: '#ffd27f', fontWeight: 'bold', marginBottom: 2 }}>
                {[cheerCharm ? 'チャーム' : '', cheerAcceCount > 0 ? `アクセ${cheerAcceCount}` : ''].filter(Boolean).join('・')}
              </div>
            )}
            {cheerUnderCards.length > 0 && (
              <div data-testid={`${isMe ? 'my' : 'op'}-cheer-under`}
                style={{ fontSize: freeMark, color: '#c8b8ff', fontWeight: 'bold', marginBottom: 2 }}>
                下{cheerUnderCards.length}
              </div>
            )}
            {cheerNum && abilityMarks?.[cheerNum]?.lost && <div style={{ fontSize: freeMark, color: '#ffaaff', fontWeight: 'bold', marginBottom: 2 }}>能力消去</div>}
            {cheerNum && abilityMarks?.[cheerNum]?.gained && <div style={{ fontSize: freeMark, color: '#c8f6ff', fontWeight: 'bold', marginBottom: 2 }}>能力取得</div>}
            {/* 🆕§5.3 `O-538` 段階5＝チアゾーンのシグニの実効パワー（【常】・一時修正込み＝段階3で計算される）。 */}
            {cheerNum && effectivePowers?.get(cheerNum) !== undefined && (
              <div data-testid={`${isMe ? 'my' : 'op'}-cheer-power`}
                style={{ fontSize: 9, color: '#fff', fontWeight: 'bold', marginBottom: 2, textShadow: '0 0 3px #000' }}>
                {effectivePowers.get(cheerNum)!.toLocaleString()}
              </div>
            )}
            <div style={{
              backgroundColor: 'rgba(0,0,0,0.7)', borderRadius: 8, padding: '1px 5px',
              fontSize: 11, color: '#fff', fontWeight: 'bold',
            }}>{allFreeCards.length}</div>
          </div>
        </>
      ) : null}
    </div>
  );

  // 登録者数カウンター（にじさんじシリーズ用）。フリーゾーンの反対側の端に置く。
  // 🔴2026-12-21（ユーザー報告）＝両端は**同じ幅の枠を1つずつ**＝シグニゾーン２が画面の中心に来る（旧＝片側に空きが2つあり左へずれた）。
  const subscriberSlot = (() => {
    const subCnt = state.subscriber_count ?? 0;
    if (subCnt === 0) return <div style={{ width: freeZoneW, flexShrink: 0 }} />;
    return (
      <div style={{
        width: freeZoneW, height: freeZoneH, borderRadius: 6, flexShrink: 0,
        border: '1px solid #cc77dd',
        backgroundColor: 'rgba(100,40,120,0.45)',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        gap: 2,
      }}>
        <div style={{ fontSize: 7, color: '#dd99ee', fontWeight: 'bold', textAlign: 'center', lineHeight: 1.2 }}>
          登録者数
        </div>
        <div style={{
          fontSize: subCnt >= 1000 ? 10 : 12,
          color: '#ffffff', fontWeight: 'bold', textAlign: 'center',
        }}>
          {subCnt.toLocaleString()}
        </div>
        <div style={{ fontSize: 7, color: '#cc88ee' }}>万人</div>
      </div>
    );
  })();

  const signiRow = (
    <div style={{ display: 'flex', gap: 5, alignItems: 'flex-start', justifyContent: 'center' }}>
      {/* 🆕2026-12-21（ユーザー要望）＝相手のフリーゾーンは右端（向かい合って座ったときの相手の左手側＝自分の左端と点対称）。 */}
      {/*   反対側には同じ幅の登録者数の枠を置く＝自分と相手のシグニゾーンが上下でまっすぐ並ぶ（正面がずれない）。 */}
      {isMe ? freeZoneSlot : subscriberSlot}
      {displaySigni.map((s, i) => {
        const rawIdx = isMe ? i : (rawSigni.length - 1 - i);
        return (
          <div key={i} data-testid={`${isMe ? 'my' : 'op'}-signi-zone-${rawIdx}`} style={{ display: 'flex' }}>
          <StackedSigniSlot flipped={flipped} glow={glowAt(`signi${rawIdx as 0 | 1 | 2}`)} stack={s} cards={cards} width={signiW} height={signiH}
            label={`シグニ${rawIdx + 1}`}
            actions={getSigniZoneActions ? getSigniZoneActions(rawIdx) : undefined}
            isDown={state.field.signi_down?.[rawIdx] ?? false}
            isFrozen={isZoneFrozen(state, rawIdx)}
            isArmored={state.field.signi_armor?.[rawIdx] ?? false}
            soulCardNum={state.field.signi_soul?.[rawIdx] ?? null}
            abilityMark={s?.length ? abilityMarks?.[s[s.length - 1]] : undefined}
            effectivePowers={effectivePowers}
            charmCardNum={state.field.signi_charms?.[rawIdx] ?? null}
            facedownAttachedNums={state.field.signi_facedown_attached?.[rawIdx] ?? null}
            acceCardNums={normalizeAcceSlot(state.field.signi_acce?.[rawIdx])}
            virusCount={state.field.signi_virus?.[rawIdx] ?? 0}
            chokkinCount={state.field.signi_chokkin?.[rawIdx] ?? 0}
            trapCardNum={state.field.signi_traps?.[rawIdx] ?? null}
            seedCardNum={state.field.signi_seeds?.[rawIdx] ?? null}
            faceDownCardNum={state.field.facedown_signi?.[rawIdx] ?? null}
            faceDownUnderCount={(state.field.facedown_under?.[rawIdx]?.length ?? 0) + (state.field.trap_under?.[state.field.signi_traps?.[rawIdx] ?? '']?.length ?? 0)}
            magicBoxCardNum={state.field.signi_magic_boxes?.[rawIdx] ?? null}
            statusKeywords={getSigniStatusKeywords(s, cards, grantedKeywords, lostNums, state.keyword_abilities_removed, dynamicKeywords, state.field_keyword_grants_active, cardOf(s?.at(-1)))}
            isDrive={!!s?.length && (state.lrig_riding_signi ?? []).includes(s[s.length - 1])}
            isPuppet={!!s?.length && (state.field.puppet_signi ?? []).includes(s[s.length - 1])}
            isAwakened={!!s?.length && (state.awakened_signi ?? []).includes(s[s.length - 1])}
            levelMark={s?.length ? fieldMarks?.levels[s[s.length - 1]] : undefined}
            hasGate={!!state.own_gate_zones?.includes(rawIdx) || !!state.signi_gate_zones?.includes(rawIdx)}
            hasHastarliq={state.hastarliq_zones?.includes(rawIdx) ?? false}
            zoneBlock={zoneBlockMarks?.[rawIdx]}
            zoneEffects={zoneEffectMarks?.[rawIdx]}
            isMe={isMe} />
          </div>
        );
      })}
      {isMe ? subscriberSlot : freeZoneSlot}
    </div>
  );

  const check     = state.field.check ?? null;
  // 🆕**チェックゾーンに留まっているカード**（§5.3 `O-143`）＝`check_rest`。1枚も無ければ従来どおり
  //   `CardSlot`（バースト確認中の1枚だけ）を描く＝**既存カードの見た目は1ピクセルも変えない**。
  //   ⚠ここを描かないと、プレイヤーは「チェックゾーンにあるカード1枚につき－1000」の枚数を**盤面から読めない**。
  //   解決待ち・解決中のスペル（`spell_in_check_zone`）もここに並べる。使用中のアーツ・ピースは `check_rest` に居る。
  const checkRest = [...(state.field.check_rest ?? []), ...(state.spell_in_check_zone ? [state.spell_in_check_zone] : [])];
  const assist_l  = state.field.assist_lrig_l ?? [];
  const lrig      = state.field.lrig ?? [];
  const assist_r  = state.field.assist_lrig_r ?? [];
  const key_piece = state.field.key_piece ?? null;
  // 🆕2026-12-12＝増設枠のキー（`key_piece_extra`・`WXK02-004`／`WXK03-003` で2枚以上置ける）も描く。
  //   🔴旧＝メイン枠の1枚だけ＝増設枠のキーは盤面のどこにも出ず、メイン枠が空になると押す場所も無かった。
  const keyStack = [key_piece, ...(state.field.key_piece_extra ?? [])].filter((n): n is string => !!n);
  const keySlot: Slot = keyStack.length > 1
    ? { key: 'key', stack: keyStack, label: 'キー', w: lowerW, h: lowerH }
    : { key: 'key', cardNum: keyStack[0] ?? null, label: 'キー', w: lowerW, h: lowerH };

  type Slot = { key: 'center' | 'assist-l' | 'assist-r' | 'key' | 'check'; label: string; w: number; h: number; cardNum?: string | null; stack?: string[] };

  // 【リミットアッパー】トークン（WX24-D1-TK1）はアシスト左の位置に配置する（1つまで）。
  // リミットアッパー有効時はアシストルリグ不在＝アシスト左ゾーンが空のため、その枠に表示する。
  const LIMIT_UPPER_CARD = 'WX24-D1-TK1';
  const assistLSlot: Slot = (state.limit_upper_token && assist_l.length === 0)
    ? { key: 'assist-l', cardNum: LIMIT_UPPER_CARD, label: 'Lアッパー', w: lowerW, h: lowerH }
    : { key: 'assist-l', stack: assist_l, label: 'アシスト左', w: lowerW, h: lowerH };

  // 処理が終わったばかりの使用カード（少しの間だけ見せる。枚数には数えない）。
  const justUsed = lingering.filter(n => n !== check && !checkRest.includes(n));
  // 留まっているカードがあるときだけスタック表示（枚数が見える）。無ければ従来の1枚スロット。
  const checkSlot: Slot = checkRest.length > 0
    ? { key: 'check', stack: [...justUsed, ...checkRest, ...(check ? [check] : [])], label: `CHECK(${checkRest.length + (check ? 1 : 0)})`, w: lowerW, h: lowerH }
    : { key: 'check', cardNum: check ?? justUsed.at(-1) ?? null, label: 'チェック', w: lowerW, h: lowerH };

  const lowerSlots: Slot[] = isMe
    ? [
        checkSlot,
        assistLSlot,
        { key: 'center', stack:   lrig,     label: 'LRIG',        w: lrigW,  h: lrigH  },
        { key: 'assist-r', stack:   assist_r, label: 'アシスト右',  w: lowerW, h: lowerH },
        keySlot,
      ]
    : [
        keySlot,
        { key: 'assist-r', stack:   assist_r, label: 'アシスト右',  w: lowerW, h: lowerH },
        { key: 'center', stack:   lrig,     label: 'LRIG',        w: lrigW,  h: lrigH  },
        assistLSlot,
        checkSlot,
      ];

  const lrig_down = state.field.lrig_down ?? false;

  const lowerRow = (
    <div style={{ display: 'flex', gap: 4, justifyContent: 'center', alignItems: 'center' }}>
      {lowerSlots.map((slot, i) =>
        slot.stack !== undefined
          ? <StackSlot
              key={i} glow={glowAt(slot.key)} flipped={flipped} testId={`${isMe ? 'my' : 'op'}-lrig-slot-${slot.key}`} stack={slot.stack} cards={cards} width={slot.w} height={slot.h} label={slot.label}
              actions={
                slot.label === 'LRIG'      && isMe && getLrigFieldActions ? getLrigFieldActions() :
                slot.label === 'アシスト左' && isMe && getAssistLActions  ? getAssistLActions()  :
                slot.label === 'アシスト右' && isMe && getAssistRActions  ? getAssistRActions()  :
                slot.key === 'key'         && isMe && getKeyPieceActions ? getKeyPieceActions() :
                undefined
              }
              isDown={slot.label === 'LRIG' ? lrig_down
                : slot.label === 'アシスト左' ? (state.field.assist_lrig_l_down ?? false)
                : slot.label === 'アシスト右' ? (state.field.assist_lrig_r_down ?? false) : false}
              marks={slot.label === 'LRIG' ? [
                ...(fieldMarks?.lrigLevel ? [{ text: `Lv${fieldMarks.lrigLevel.now}`, up: fieldMarks.lrigLevel.up }] : []),
                ...(fieldMarks?.limit ? [{ text: `リミット${fieldMarks.limit.now === Infinity ? '∞' : fieldMarks.limit.now}`, up: fieldMarks.limit.up }] : []),
                ...((state.lrig_riding_signi?.length ?? 0) > 0 ? [{ text: 'ドライブ' }] : []),
              ] : undefined}
              abilityMark={(slot.key === 'center' || slot.key === 'assist-l' || slot.key === 'assist-r') && slot.stack.length > 0
                ? abilityMarks?.[slot.stack[slot.stack.length - 1]] : undefined}
              isFrozen={slot.label === 'LRIG' ? (state.field.lrig_frozen ?? false)
                : slot.label === 'アシスト左' ? (state.field.assist_lrig_l_frozen ?? false)
                : slot.label === 'アシスト右' ? (state.field.assist_lrig_r_frozen ?? false) : false}
            />
          : <CardSlot key={i} glow={glowAt(slot.key)} flipped={flipped} testId={`${isMe ? 'my' : 'op'}-lrig-slot-${slot.key}`} cardNum={slot.cardNum ?? null} cards={cards} width={slot.w} height={slot.h} label={slot.label}
              actions={slot.key === 'key' && isMe && getKeyPieceActions ? getKeyPieceActions() : undefined} />
      )}
    </div>
  );

  // 🆕2026-12-02＝盤面は「盤面を見る」の間も押せる（拡大表示・ゾーンの一覧だけ＝操作ボタンは見るだけモードで消える）。
  const content = isMe ? (
    <div {...peekViewProps} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {signiRow}
      {lowerRow}
      {statsRow}
    </div>
  ) : (
    <div {...peekViewProps} style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {statsRow}
      {lowerRow}
      {signiRow}
    </div>
  );

  return (
    <>
      {content}
      {zoneModal && (
        <ZoneCardModal
          title={zoneModal.title}
          cardNums={zoneModal.isLrigDeck ? state.lrig_deck : zoneModal.cardNums}
          cards={cards}
          onClose={() => setZoneModal(null)}
          tokens={zoneModal.isLrigDeck ? deckTokens : undefined}
          excluded={zoneModal.isTrash ? excludedIn.trash : zoneModal.isLrigTrash ? excludedIn.lrig_trash : undefined}
          abilityMarks={['エナゾーン', 'トラッシュ', 'ルリグトラッシュ'].includes(zoneModal.title) ? abilityMarks : undefined}
          getCardActions={
            zoneModal.isLrigDeck ? getLrigDeckCardActions :
            zoneModal.isFreeZone  ? getFreeZoneActions :
            zoneModal.isTrash     ? getTrashCardActions :
            zoneModal.isLrigTrash ? getLrigTrashCardActions :
            zoneModal.isEnergy    ? getEnergyCardActions :
            undefined
          }
        />
      )}
    </>
  );
}
