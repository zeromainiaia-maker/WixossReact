import { MisprintBadge, MisprintEffectPanel } from './Misprint';
import { misprintOfCard } from '../utils/misprint';
import { shownCardNum } from '../utils/cardArtVariants';
import { isZoneFrozen } from '../engine/cheerZoneView';
import { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { CardData, PlayerState } from '../types';
import { getCardNum } from '../engine/effectExecutor';
import { normalizeAcceSlot } from '../utils/acce';
import { facedownPeek } from '../screens/battle/facedownPeek';
import { TokenStrip } from '../screens/deck/TokenStrip';
import { tokensUsedBy } from '../utils/cardTokens';
import { OfficialPageCorner } from './ExpandedCardFooter';
import { peekViewProps, usePeekViewOnly } from '../screens/battle/peekViewOnly';
import { freeZoneTokenNums } from '../screens/battle/freeZoneTokens';

/** 盤面のカードの幅に合わせた「誤」の印の大きさ。 */
const misprintBadgeSize = (w: number) => Math.max(10, Math.round(w * 0.22));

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

// ─── カード拡大モーダル ─────────────────────────────────────────────
export function CardModal({ card, onClose, actions: actionsIn }: { card: CardData; onClose: () => void; actions?: CardAction[] }) {
  // 🆕2026-12-02＝「盤面を見る」の間は見るだけ（操作ボタンを出さない＝選択の途中に別の操作を始めない）。
  const actions = usePeekViewOnly() ? undefined : actionsIn;
  return createPortal(
    <div
      {...peekViewProps}
      data-testid="card-detail-modal"
      onClick={onClose}
      onTouchEnd={e => { e.preventDefault(); onClose(); }}
      style={{
        position: 'fixed', inset: 0, zIndex: 3000,
        backgroundColor: 'rgba(0,0,0,0.95)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: misprintOfCard(card) ? 'flex-start' : 'center', padding: 20, overflowY: 'auto',
      }}
    >
      <div style={{ position: 'relative', lineHeight: 0 }}>
        <img
          src={card.ImgURL} alt={card.CardName}
          style={{ maxWidth: '90vw', maxHeight: misprintOfCard(card) ? '44vh' : '62vh', objectFit: 'contain', borderRadius: 10, boxShadow: '0 0 40px #007bff44' }}
          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
        />
        <MisprintBadge card={card} size={32} />
      </div>
      <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', marginTop: 14, textAlign: 'center' }}>{card.CardName}</p>
      <p style={{ color: C.textFaint, fontSize: 11, margin: '4px 0 0', textAlign: 'center' }}>
        {shownCardNum(card.CardNum)} / {card.Type}{card.Level ? ` Lv.${card.Level}` : ''} / {card.Color}
      </p>
      {/* 🆕2026-12-02＝そのカードが使うトークン（押すと大きく出る） */}
      <div style={{ width: 'min(90vw, 360px)', marginTop: 10 }}><TokenStrip tokens={tokensUsedBy(card)} /></div>
      {/* 🆕2026-12-16（ユーザー要望）＝誤表記カードは正しい本文も出す（印刷の表記が誤っているため） */}
      <MisprintEffectPanel card={card} />
      {actions && actions.length > 0 && (
        <div
          onClick={e => e.stopPropagation()}
          onTouchEnd={e => e.stopPropagation()}
          style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
          {actions.map((act, i) => (
            <button key={i} data-testid={`card-action-${i}`} data-action-label={act.label}
              onClick={() => { act.onClick(); onClose(); }}
              onTouchEnd={e => { e.preventDefault(); e.stopPropagation(); act.onClick(); onClose(); }}
              style={{
                padding: '10px 24px', borderRadius: 8, border: 'none',
                backgroundColor: act.color ?? C.accent, color: C.text,
                fontSize: 14, fontWeight: 'bold', cursor: 'pointer',
              }}>
              {act.label}
            </button>
          ))}
        </div>
      )}
      <OfficialPageLink cardNum={shownCardNum(card.CardNum)} />
      <p style={{ color: C.textVeryFaint, fontSize: 11, marginTop: 10 }}>タップして閉じる</p>
    </div>,
    document.body,
  );
}

// ─── CardStackModal: スタックカード拡大（スワイプで上下移動） ──────────
export function CardStackModal({ stack, cards, onClose, actions: actionsIn, labels }: {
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
  const [idx, setIdx] = useState(stack.length - 1);
  const actions = usePeekViewOnly() ? undefined : actionsIn;   // 🆕2026-12-02＝「盤面を見る」の間は見るだけ
  const touchStart = useRef<{ x: number; y: number } | null>(null);

  const card = cards.find(c => c.CardNum === getCardNum(stack[idx]));
  const isTop = idx === stack.length - 1;
  const isBottom = idx === 0;
  const hasStack = stack.length > 1;

  const goDeeper  = () => setIdx(i => Math.max(0, i - 1));
  const goShallow = () => setIdx(i => Math.min(stack.length - 1, i + 1));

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
    if (Math.abs(dx) >= Math.abs(dy)) {
      if (dx < -40) goDeeper(); else if (dx > 40) goShallow();
    } else {
      if (dy > 40) goDeeper(); else if (dy < -40) goShallow();
    }
  };

  return createPortal(
    <div
      {...peekViewProps}
      data-testid="stack-detail-modal"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 3000,
        backgroundColor: 'rgba(0,0,0,0.95)',
        display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: misprintOfCard(card) ? 'flex-start' : 'center',
        padding: 20, userSelect: 'none', overflowY: 'auto',
      }}
    >
      {hasStack && (
        <div style={{ display: 'flex', gap: 6, marginBottom: 10 }} onClick={e => e.stopPropagation()}>
          {[...stack].reverse().map((_, ri) => {
            const si = stack.length - 1 - ri;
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
        {labels?.[idx] ? <span data-testid="stack-detail-kind" style={{ color: C.textSub, fontWeight: 'bold', marginRight: 6 }}>{labels[idx]}</span> : null}
        {isTop ? '最上層（アクティブ）' : isBottom ? '最下層' : `上から${stack.length - idx}枚目`}
        {hasStack && <span style={{ color: C.textVeryFaint, marginLeft: 8 }}>{idx + 1} / {stack.length}</span>}
      </div>
      {card ? (
        <div style={{ position: 'relative', lineHeight: 0 }}>
        <MisprintBadge card={card} size={32} />
        <img
          src={card.ImgURL} alt={card.CardName}
          onClick={e => e.stopPropagation()}
          style={{ maxWidth: '86vw', maxHeight: misprintOfCard(card) ? '44vh' : '66vh', objectFit: 'contain', borderRadius: 10, boxShadow: '0 0 40px #007bff44' }}
          onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
        />
        </div>
      ) : (
        <div style={{ width: 200, height: 280, backgroundColor: C.bgButtonDark, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={e => e.stopPropagation()}>
          <span style={{ color: C.textUiFaint, fontSize: 12 }}>{stack[idx]}</span>
        </div>
      )}
      <p style={{ color: C.textSub, fontSize: 14, fontWeight: 'bold', marginTop: 12, textAlign: 'center' }}>
        {card?.CardName ?? stack[idx]}
      </p>
      <p style={{ color: C.textFaint, fontSize: 11, margin: '4px 0 0', textAlign: 'center' }}>
        {card ? shownCardNum(card.CardNum) : ''} / {card?.Type}{card?.Level ? ` Lv.${card.Level}` : ''} / {card?.Color}
      </p>
      {/* 🆕2026-12-16（ユーザー要望）＝誤表記カードは正しい本文も出す */}
      <MisprintEffectPanel card={card} />
      {actions && actions.length > 0 && (
        <div
          onClick={e => e.stopPropagation()}
          onTouchEnd={e => e.stopPropagation()}
          style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
          {actions.map((act, i) => (
            <button key={i} data-testid={`card-action-${i}`} data-action-label={act.label}
              onClick={() => { act.onClick(); onClose(); }}
              onTouchEnd={e => { e.preventDefault(); e.stopPropagation(); act.onClick(); onClose(); }}
              style={{ padding: '10px 24px', borderRadius: 8, border: 'none',
                backgroundColor: act.color ?? C.accent, color: C.text,
                fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}>
              {act.label}
            </button>
          ))}
        </div>
      )}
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
  cardNum: string | null;
  cards: CardData[];
  width?: number;
  height?: number;
  label?: string;
  faceDown?: boolean;
  actions?: CardAction[];
  testId?: string;
}

export function CardSlot({ cardNum, cards, width = 60, height = 84, label, faceDown, actions, testId }: CardSlotProps) {
  const [enlarged, setEnlarged] = useState(false);
  const touchPos = useRef<{ x: number; y: number } | null>(null);
  const card = cardNum ? cards.find(c => c.CardNum === getCardNum(cardNum)) : null;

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
          border: cardNum ? C.borderCard : C.borderEmpty,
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
              style={{ width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none', display: 'block' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
            <MisprintBadge card={card} size={misprintBadgeSize(width)} />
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
}

export function StackSlot({ stack, cards, width = 60, height = 84, label, faceDown, actions, isDown = false, isFrozen = false, testId }: StackSlotProps) {
  const [showModal, setShowModal] = useState(false);
  const touchPos = useRef<{ x: number; y: number } | null>(null);

  const topCard = stack.length > 0 ? stack[stack.length - 1] : null;
  const card = topCard ? cards.find(c => c.CardNum === getCardNum(topCard)) : null;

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
                  ...(isDown ? { transform: 'rotate(90deg)' } : {}) }}
                onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
              />
              <MisprintBadge card={card} size={misprintBadgeSize(width)} />
            </>
          ) : (
            <span style={{ fontSize: 8, color: C.textGhost, textAlign: 'center', padding: 2, lineHeight: 1.3 }}>{label}</span>
          )}
        </div>
        {stack.length > 1 && (
          <div style={{
            position: 'absolute', bottom: 2, right: 2,
            backgroundColor: C.accent, color: C.text,
            fontSize: 8, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none',
          }}>
            ×{stack.length}
          </div>
        )}
        {isFrozen && (
          <div style={{
            position: 'absolute', bottom: 2, left: 0, right: 0,
            backgroundColor: 'rgba(100,180,255,0.88)', color: '#003366',
            fontSize: 8, fontWeight: 'bold', textAlign: 'center',
            pointerEvents: 'none', lineHeight: '13px',
          }}>
            凍結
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
 * 並び＝下のカード（古いほど下）→ アクセ → シグニ（最上層）＝**上からスワイプすると シグニ → アクセ → 下のカード**。
 */
export function signiStackView(stack: string[], acceCardNums?: string[] | null): { stack: string[]; labels: (string | undefined)[] } {
  if (!stack.length) return { stack: [], labels: [] };
  const under = stack.slice(0, -1);
  const acce = acceCardNums ?? [];
  return {
    stack: [...under, ...acce, stack[stack.length - 1]],
    labels: [...under.map(() => '下のカード'), ...acce.map(() => 'アクセ'), undefined],
  };
}

// ─── StackedSigniSlot: シグニゾーン用スタックスロット ──────────────
export const SIGNI_STACK_OFFSET = 4;

// シグニの状態キーワードを盤面バッジで表示する定義（感染「V」と同様の視認性向上）。
// 表示順は配列順（上から）。label は省スペースのため短縮表記。
const KEYWORD_BADGES: { keyword: string; label: string; fg: string; bg: string }[] = [
  { keyword: 'アサシン', label: '殺', fg: '#fff', bg: 'rgba(150,0,90,0.9)' },
  { keyword: 'Sランサー', label: 'S槍', fg: '#fff', bg: 'rgba(170,30,30,0.9)' },
  { keyword: 'ランサー', label: '槍', fg: '#fff', bg: 'rgba(170,30,30,0.9)' },
  { keyword: 'トリプルクラッシュ', label: '3C', fg: '#fff', bg: 'rgba(200,90,0,0.9)' },
  { keyword: 'ダブルクラッシュ', label: 'W', fg: '#fff', bg: 'rgba(200,90,0,0.9)' },
  { keyword: 'シャドウ', label: '影', fg: '#ddd', bg: 'rgba(40,40,60,0.92)' },
];

// シグニのトップカードが現在表示すべき状態キーワード（固有＋付与）を算出する。
// 能力消去中は何も表示しない。上位キーワード（Sランサー/トリプルクラッシュ）がある場合は
// 下位（ランサー/ダブルクラッシュ）を重複表示しない。
export function getSigniStatusKeywords(
  stack: string[] | null,
  cards: CardData[],
  keywordGrants?: Record<string, string[]>,
  abilitiesRemoved?: string[],
  keywordAbilitiesRemoved?: Record<string, string[]>,
  dynamicKeywords?: Record<string, string[]>,
  fieldKeywords?: string[], // 自ターン中に全自シグニが得ているキーワード（field_keyword_grants_active）
): string[] {
  if (!stack || stack.length === 0) return [];
  const topNum = stack[stack.length - 1];
  if (abilitiesRemoved?.includes(topNum)) return [];
  const card = cards.find(c => c.CardNum === getCardNum(topNum));
  const text = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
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
    if (fieldKeywords?.some(matches)) return true;
    // 🆕2026-12-06（CPU観戦の報告 `1ae8bbac`・`f1b9102d`＝条件を満たさないセイリュにランサーの印）＝
    //   「【ランサー】と「【自】：…」を得る」「【アサシン】と【ダブルクラッシュ】を得る」も**効果で得るもの**として除く
    //   （旧＝直後が「を得る」の形だけを除いたので、`WD04-009` ほか13枚で条件と無関係に印が出ていた）。
    const stripped = text.replace(new RegExp(`【${kw}】(?:(?:と|、|や)(?:「[^」]*」|[^。「])*?)?(を得る|を得て|を得た|を持|を与え)`, 'g'), '');
    return stripped.includes(`【${kw}】`);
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
  isAbilityRemoved?: boolean;
  effectivePowers?: Map<string, number>;
  charmCardNum?: string | null;
  /** 裏向きで付けられたカード（§5.3 `O-81`・`WX16-003-E2`）。⚠**【チャーム】とは別ゾーン**なので併存する。 */
  facedownAttachedNums?: string[] | null;
  acceCardNums?: string[] | null;
  virusCount?: number;
  chokkinCount?: number;
  isMe?: boolean;
  trapCardNum?: string | null;
  seedCardNum?: string | null;
  faceDownCardNum?: string | null; // 裏向きでシグニゾーンに置かれたカード（WXDi-P10-034）
  magicBoxCardNum?: string | null;
  statusKeywords?: string[];
  hasGate?: boolean;
}

export function StackedSigniSlot({ stack, cards, width = 82, height = 82, label, actions, isDown = false, isFrozen = false, isArmored = false, isAbilityRemoved = false, effectivePowers, charmCardNum, facedownAttachedNums, acceCardNums, virusCount = 0, chokkinCount = 0, isMe, trapCardNum, seedCardNum, faceDownCardNum, magicBoxCardNum, statusKeywords = [], hasGate = false }: StackedSigniSlotProps) {
  const [showModal, setShowModal] = useState(false);
  const [showCharmModal, setShowCharmModal] = useState(false);
  const [showFacedownModal, setShowFacedownModal] = useState(false);
  const [showMBPeek, setShowMBPeek] = useState(false);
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
              : virusCount > 0 ? '1px dashed #ff5555' : C.borderEmpty,
            backgroundColor: trapCardNum ? 'rgba(40,30,0,0.6)'
              : magicBoxCardNum ? 'rgba(40,0,80,0.6)'
              : seedCardNum ? 'rgba(0,40,20,0.6)'
              : faceDownCardNum ? 'rgba(20,30,50,0.7)'
              : virusCount > 0 ? 'rgba(60,0,0,0.55)' : C.bgCardEmpty,
            cursor: (magicBoxCardNum && isMe) || trapPeek.canPeek ? 'pointer' : undefined,
          }}
          onClick={() => {
            if (magicBoxCardNum && isMe) setShowMBPeek(true);
            else if (trapPeek.canPeek) setShowTrapPeek(true);
          }}
        >
          {trapCardNum ? (
            // 🔴**名前も画像も描かない**（相手にも同じものが見える）＝自分のぶんは下の覗きで開く。
            <div data-testid={trapPeek.canPeek ? 'my-trap-marker' : 'op-trap-marker'}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 14, lineHeight: 1 }}>🪤</span>
              <span style={{ fontSize: 7, color: '#ffd700', fontWeight: 'bold', lineHeight: 1 }}>TRAP</span>
            </div>
          ) : magicBoxCardNum ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 14, lineHeight: 1 }}>📦</span>
              <span style={{ fontSize: 7, color: '#bb88ff', fontWeight: 'bold', lineHeight: 1 }}>M.BOX</span>
            </div>
          ) : seedCardNum ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 14, lineHeight: 1 }}>🌱</span>
              <span style={{ fontSize: 7, color: '#44ff88', fontWeight: 'bold', lineHeight: 1 }}>SEED</span>
            </div>
          ) : faceDownCardNum ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 14, lineHeight: 1 }}>🂠</span>
              <span style={{ fontSize: 7, color: '#aaccee', fontWeight: 'bold', lineHeight: 1 }}>裏向き</span>
            </div>
          ) : virusCount > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
              <span style={{ fontSize: 14, lineHeight: 1 }}>🦠</span>
              <span style={{ fontSize: 7, color: '#ff8888', fontWeight: 'bold', lineHeight: 1 }}>VIRUS</span>
            </div>
          ) : (
            <span style={{ fontSize: 8, color: C.textGhost, textAlign: 'center', padding: 2, lineHeight: 1.3 }}>{label}</span>
          )}
          {virusCount > 0 && (trapCardNum || magicBoxCardNum || seedCardNum) && (
            <div style={{
              position: 'absolute', top: 2, right: 2,
              backgroundColor: 'rgba(180,0,0,0.88)', color: '#fff',
              fontSize: 8, fontWeight: 'bold', borderRadius: 3,
              padding: '1px 3px', lineHeight: 1, pointerEvents: 'none',
            }}>
              V
            </div>
          )}
          {hasGate && (
            <div title="THE DOOR【ゲート】" style={{
              position: 'absolute', top: 2, left: '50%', transform: 'translateX(-50%)',
              backgroundColor: 'rgba(20,40,90,0.92)', color: '#9fd0ff',
              fontSize: 7, fontWeight: 'bold', borderRadius: 3,
              padding: '1px 3px', lineHeight: 1, pointerEvents: 'none',
              whiteSpace: 'nowrap',
            }}>🚪GATE</div>
          )}
        </div>
        {charmCardNum && (
          <CharmPeek width={width} onTap={() => setShowCharmModal(true)} />
        )}
        {facedownTop && (
          <CharmPeek width={width} onTap={() => setShowFacedownModal(true)} />
        )}
        {showCharmModal && charmCardNum && (
          <CharmModal cardNum={charmCardNum} cards={cards} isMe={!!isMe} onClose={() => setShowCharmModal(false)} />
        )}
        {showFacedownModal && facedownTop && (
          <CharmModal cardNum={facedownTop} cards={cards} isMe={!!isMe} label="裏向きで付いたカード（非公開）"
            onClose={() => setShowFacedownModal(false)} />
        )}
        {showMBPeek && magicBoxCardNum && isMe && (() => {
          const mbCardData = cards.find(c => c.CardNum === magicBoxCardNum.split('#')[0]);
          return mbCardData ? <CardModal card={mbCardData} onClose={() => setShowMBPeek(false)} /> : null;
        })()}
        {showTrapPeek && trapPeek.canPeek && (() => {
          const trapCardData = cards.find(c => c.CardNum === getCardNum(trapPeek.cardNum));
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
          borderRadius: charmCardNum ? '4px 4px 0 0' : 4,
        }}
        onClick={() => { if (n) setShowModal(true); }}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={() => { touchPos.current = null; }}
      >
        {stack!.map((cardNum, i) => {
          const card = cards.find(c => c.CardNum === getCardNum(cardNum));
          const top = (n - 1 - i) * SIGNI_STACK_OFFSET;
          const isTopCard = i === n - 1;
          const imgTransform = isDown && isTopCard ? 'rotate(90deg)' : undefined;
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
                      ...(imgTransform ? { transform: imgTransform } : {}) }}
                    onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
                  />
                  <MisprintBadge card={card} size={misprintBadgeSize(width)} />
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
          const topCard = cards.find(c => c.CardNum === getCardNum(topNum));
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
        {n > 1 && (
          <div style={{
            position: 'absolute', top: extraH + 2, right: 2,
            backgroundColor: C.accent, color: C.text,
            fontSize: 8, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none',
            zIndex: n + 2,
          }}>
            ×{n}
          </div>
        )}
        {isArmored && (
          <div style={{
            position: 'absolute', top: extraH + 2, left: 2,
            backgroundColor: 'rgba(180,0,0,0.90)', color: '#ffe0e0',
            fontSize: 7, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 3,
          }}>
            血晶
          </div>
        )}
        {isAbilityRemoved && (
          <div style={{
            position: 'absolute', top: extraH + 2, left: 0, right: 0,
            backgroundColor: 'rgba(80,0,80,0.82)', color: '#ffaaff',
            fontSize: 7, fontWeight: 'bold', textAlign: 'center',
            pointerEvents: 'none', zIndex: n + 2, lineHeight: '13px',
          }}>
            能力消去
          </div>
        )}
        {virusCount > 0 && (
          <div style={{
            position: 'absolute', top: extraH + 2, right: 2,
            backgroundColor: 'rgba(180,0,0,0.88)', color: '#fff',
            fontSize: 8, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 3,
          }}>
            V
          </div>
        )}
        {hasGate && (
          <div title="THE DOOR【ゲート】" style={{
            position: 'absolute', top: extraH + 2, left: '50%', transform: 'translateX(-50%)',
            display: 'flex', alignItems: 'center', gap: 1,
            backgroundColor: 'rgba(20,40,90,0.92)', color: '#9fd0ff',
            fontSize: 7, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 5,
            whiteSpace: 'nowrap',
          }}>🚪GATE</div>
        )}
        {(isFrozen || statusKeywords.length > 0) && (
          <div style={{
            // 左上に横並び。血晶バッジがある場合は右にずらし、右上の V と被らないよう折り返す
            position: 'absolute', top: extraH + 2, left: isArmored ? 26 : 2,
            display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: 1,
            maxWidth: width - (isArmored ? 28 : 4) - 14,
            pointerEvents: 'none', zIndex: n + 4,
          }}>
            {isFrozen && (
              <div title="凍結" style={{
                backgroundColor: 'rgba(100,180,255,0.92)', color: '#003366',
                fontSize: 7, fontWeight: 'bold', borderRadius: 2,
                padding: '1px 2px', lineHeight: 1, minWidth: 8, textAlign: 'center',
              }}>凍</div>
            )}
            {statusKeywords.map(kw => {
              const b = KEYWORD_BADGES.find(x => x.keyword === kw);
              if (!b) return null;
              return (
                <div key={kw} title={kw} style={{
                  backgroundColor: b.bg, color: b.fg,
                  fontSize: 7, fontWeight: 'bold', borderRadius: 2,
                  padding: '1px 2px', lineHeight: 1, minWidth: 8, textAlign: 'center',
                }}>{b.label}</div>
              );
            })}
          </div>
        )}
        {chokkinCount > 0 && (
          <div style={{
            position: 'absolute', bottom: extraH + 18, left: '50%', transform: 'translateX(-50%)',
            backgroundColor: 'rgba(0,120,30,0.90)', color: '#fff',
            fontSize: 8, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 4px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 3,
            whiteSpace: 'nowrap',
          }}>
            菌×{chokkinCount}
          </div>
        )}
        {!!acceCardNums?.length && (
          <div style={{
            position: 'absolute', bottom: extraH + 2, right: 2,
            backgroundColor: 'rgba(0,120,60,0.9)', color: '#fff',
            fontSize: 7, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 3,
          }}>
            ACE{acceCardNums.length > 1 ? `×${acceCardNums.length}` : ''}
          </div>
        )}
        {trapCardNum && (
          // 🔑シグニが居るゾーンの【トラップ】は札の上のバッジ＝**自分のぶんだけ押して中身を見られる**。
          //   ⚠押せるようにするので `stopPropagation`（親はシグニのカード詳細を開く）。
          <div
            data-testid={trapPeek.canPeek ? 'my-trap-marker' : 'op-trap-marker'}
            onClick={e => { if (trapPeek.canPeek) { e.stopPropagation(); setShowTrapPeek(true); } }}
            style={{
              position: 'absolute', bottom: extraH + 2, left: 2,
              backgroundColor: 'rgba(80,60,0,0.9)', color: '#ffd700',
              fontSize: 7, fontWeight: 'bold', borderRadius: 3,
              padding: '1px 3px', lineHeight: 1, zIndex: n + 3,
              pointerEvents: trapPeek.canPeek ? 'auto' : 'none',
              cursor: trapPeek.canPeek ? 'pointer' : undefined,
            }}>
            TRAP
          </div>
        )}
        {seedCardNum && (
          <div style={{
            position: 'absolute', bottom: extraH + 2, left: trapCardNum ? 36 : 2,
            backgroundColor: 'rgba(0,60,20,0.9)', color: '#44ff88',
            fontSize: 7, fontWeight: 'bold', borderRadius: 3,
            padding: '1px 3px', lineHeight: 1, pointerEvents: 'none', zIndex: n + 3,
          }}>
            SEED
          </div>
        )}
        {magicBoxCardNum && (
          <div
            style={{
              position: 'absolute', top: 2, right: 2,
              backgroundColor: 'rgba(60,0,120,0.9)', color: '#bb88ff',
              fontSize: 7, fontWeight: 'bold', borderRadius: 3,
              padding: '1px 3px', lineHeight: 1, zIndex: n + 3,
              cursor: isMe ? 'pointer' : 'default',
            }}
            onClick={(e) => { if (isMe) { e.stopPropagation(); setShowMBPeek(true); } }}
          >
            MB
          </div>
        )}
      </div>
      {charmCardNum && (
        <CharmPeek width={width}
          onTap={() => setShowCharmModal(true)} />
      )}
      {facedownTop && (
        <CharmPeek width={width}
          onTap={() => setShowFacedownModal(true)} />
      )}
      </div>
      {showModal && stack && (() => {
        // 🆕2026-10-01（ユーザー要望「アクセなど重なったカードの下が見えない。ルリグと同じスワイプで」）＝
        //   **シグニ → アクセ → 下のカード** の順にスワイプで見られる（アクセは別の置き場なので、旧は「ACE」の印しか無かった）。
        //   ⚠チャーム・裏向きで付いたカードは非公開＝ここには入れない（従来どおり別の小窓）。
        const view = signiStackView(stack, acceCardNums);
        return <CardStackModal stack={view.stack} labels={view.labels} cards={cards} onClose={() => setShowModal(false)} actions={actions} />;
      })()}
      {showMBPeek && magicBoxCardNum && isMe && (() => {
        const mbCard = cards.find(c => c.CardNum === getCardNum(magicBoxCardNum));
        return mbCard ? <CardModal card={mbCard} onClose={() => setShowMBPeek(false)} /> : null;
      })()}
      {showCharmModal && charmCardNum && (
        <CharmModal cardNum={charmCardNum} cards={cards} isMe={!!isMe} onClose={() => setShowCharmModal(false)} />
      )}
      {showFacedownModal && facedownTop && (
        <CharmModal cardNum={facedownTop} cards={cards} isMe={!!isMe} label="裏向きで付いたカード（非公開）"
          onClose={() => setShowFacedownModal(false)} />
      )}
      {showTrapPeek && trapPeek.canPeek && (() => {
        const trapCard = cards.find(c => c.CardNum === getCardNum(trapPeek.cardNum));
        return trapCard ? <CardModal card={trapCard} onClose={() => setShowTrapPeek(false)} /> : null;
      })()}
    </>
  );
}

// ─── CharmPeek: チャームカードの覗き表示 ──────────────────────────
const CHARM_PEEK_H = 20;
export function CharmPeek({ width, onTap }: { width: number; onTap: () => void; }) {
  const touchPos = useRef<{ x: number; y: number } | null>(null);
  return (
    <div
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
          display: 'block', pointerEvents: 'none' }}
      />
    </div>
  );
}

// ─── CharmModal: チャームタップ時モーダル ──────────────────────────
export function CharmModal({ cardNum, cards, isMe, onClose, label = 'チャーム（非公開）' }: {
  cardNum: string; cards: CardData[]; isMe: boolean; onClose: () => void; label?: string;
}) {
  const card = cards.find(c => c.CardNum === getCardNum(cardNum));
  if (isMe && card) return <CardModal card={card} onClose={onClose} />;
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
export function HandCards({ cardNums, cards, faceDown, getCardActions }: {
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
              <CardSlot cardNum={num} cards={cards} width={cardW} height={cardH} faceDown={faceDown}
                actions={!faceDown && getCardActions ? getCardActions(num, i) : undefined} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── 数値バッジ ──────────────────────────────────────────────────────
export function Stat({ label, value, color = C.statDefault, onClick, testId }: {
  label: string; value: number; color?: string; onClick?: () => void; testId?: string;
}) {
  return onClick ? (
    <div
      data-testid={testId}
      onClick={onClick}
      style={{
        display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
        padding: '5px 5px', borderRadius: 7,
        backgroundColor: C.bgBadge, border: C.borderBadge,
        cursor: 'pointer', userSelect: 'none',
      }}
    >
      <span style={{ fontSize: 14, fontWeight: 'bold', color, lineHeight: 1 }}>{value}</span>
      <span style={{ fontSize: 8, color: C.textBadge, lineHeight: 1 }}>{label}</span>
    </div>
  ) : (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, padding: '3px 4px' }}>
      <span style={{ fontSize: 13, fontWeight: 'bold', color, lineHeight: 1 }}>{value}</span>
      <span style={{ fontSize: 8, color: C.textStatDim, lineHeight: 1 }}>{label}</span>
    </div>
  );
}

// ─── ZoneCardModal: ゾーンのカード一覧 ──────────────────────────────
export function ZoneCardModal({ title, cardNums, cards, onClose, getCardActions }: {
  title: string;
  cardNums: string[];
  cards: CardData[];
  onClose: () => void;
  getCardActions?: (cardNum: string) => CardAction[];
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
                <CardSlot cardNum={num} cards={cards} width={62} height={87}
                  actions={getCardActions ? getCardActions(num) : undefined} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

// ─── プレイヤー盤面 ──────────────────────────────────────────────────
export function PlayerField({ state, cards, isMe, getSigniZoneActions, getLrigDeckCardActions, getLrigFieldActions, getKeyPieceActions, getAssistLActions, getAssistRActions, getFreeZoneActions, getTrashCardActions, getLrigTrashCardActions, getEnergyCardActions, closeZoneSignal, effectivePowers, dynamicKeywords, revealLrigDeck }: {
  state: PlayerState; cards: CardData[]; isMe: boolean;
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
  /** 🆕2026-12-02＝相手側でもルリグデッキを開ける（CPU観戦の上の席＝両者とも見てよい）。対戦では渡さない。 */
  revealLrigDeck?: boolean;
}) {
  const [zoneModal, setZoneModal] = useState<{
    title: string; cardNums: string[]; isLrigDeck?: boolean; isFreeZone?: boolean; isTrash?: boolean; isEnergy?: boolean; isLrigTrash?: boolean;
  } | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (closeZoneSignal) setZoneModal(null);
  }, [closeZoneSignal]);
  const signiW = 82, signiH = 82;
  const lowerW = 58, lowerH = 58;
  const lrigW  = 70, lrigH  = 70;


  const statsRow = (
    <div style={{ display: 'flex', gap: 3, justifyContent: 'center', flexWrap: 'wrap', padding: '2px 0', alignItems: 'center' }}>
      <Stat label="手札"        value={state.hand.length} color="#7ab8ff" />
      <Stat label="デッキ"      value={state.deck.length} />
      {isMe || revealLrigDeck
        ? <Stat label="ルリグDK" value={state.lrig_deck.length} testId={isMe ? 'my-lrig-dk' : 'op-lrig-dk'} onClick={() => setZoneModal({ title: 'ルリグデッキ', cardNums: state.lrig_deck, isLrigDeck: true })} />
        : <Stat label="ルリグDK" value={state.lrig_deck.length} />
      }
      <Stat label="ライフ"      value={state.life_cloth.length} color="#bb3333" />
      <Stat label="エナ"        value={state.energy.length}     testId={isMe ? 'my-energy' : undefined} onClick={() => setZoneModal({ title: 'エナゾーン', cardNums: state.energy, isEnergy: isMe })} />
      {/* 🆕**§5.3 `O-185`（2026-09-04）＝相手のトラッシュにもカードアクションを出せるようにした。**
          原文「**対戦相手の**トラッシュからスペルを…このターン、あなたはそれらを使用してもよい」は、
          **相手のトラッシュに置いたまま使う**ので、入口が相手側のゾーンにしか無い。
          ⚠`isTrash` を `isMe` で切っていたため、相手のトラッシュは**アクション欄そのものが無効**だった。
          ⚠`getTrashCardActions` が未指定の呼び出し（従来どおり）では何も出ないので、既存画面は変わらない。 */}
      <Stat label="トラッシュ"  value={state.trash.length}      testId={isMe ? 'my-trash' : 'op-trash'} onClick={() => setZoneModal({ title: 'トラッシュ', cardNums: state.trash, isTrash: true })} />
      <Stat label="Lトラッシュ" value={state.lrig_trash.length} testId={isMe ? 'my-lrig-trash' : 'op-lrig-trash'} onClick={() => setZoneModal({ title: 'ルリグトラッシュ', cardNums: state.lrig_trash, isLrigTrash: true })} />
      <Stat label="コイン"      value={state.coins} color="#cc8800" />
      {/* 🆕§5.3 `O-292`＝ライバートークン（「コラボライバーN人を呼ぶ」で得て「コラボする」で使う）。持っているときだけ出す。 */}
      {(state.liver_tokens ?? 0) > 0 && (
        <Stat label="ライバー" value={state.liver_tokens ?? 0} color="#d08bd0" testId={isMe ? 'my-liver-tokens' : 'op-liver-tokens'} />
      )}
    </div>
  );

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
  // 🆕2026-12-15＝絆・コラボライバーのトークン（見せるだけ・操作は無い＝`battle/freeZoneTokens.ts`）。
  const tokenCards = freeZoneTokenNums(state, cards);
  // フリーゾーンとビートゾーンを合算して表示
  const allFreeCards = [...(cheerNum ? [cheerNum] : []), ...freeZoneCards, ...beatZoneCards, ...tokenCards];
  const hasBeat = beatZoneCards.length > 0;
  const freeZoneW = 52, freeZoneH = signiH;

  const freeZoneSlot = (
    <div
      data-testid={`${isMe ? 'my' : 'op'}-cheer-zone`}
      data-cheer={cheerNum ?? ''}
      data-free-tokens={tokenCards.join(',')}
      data-cheer-down={cheerDown ? '1' : '0'}
      data-cheer-frozen={cheerFrozen ? '1' : '0'}
      onClick={() => allFreeCards.length > 0 && setZoneModal({ title: 'フリーゾーン/ビート', cardNums: [...allFreeCards, ...(cheerNum ? (normalizeAcceSlot(state.field.signi_acce?.[3]) ?? []) : []), ...cheerUnderCards], isFreeZone: isMe })}
      style={{
        width: freeZoneW, height: freeZoneH, borderRadius: 6, flexShrink: 0,
        border: hasBeat ? '1px solid #ff8844' : (allFreeCards.length > 0 ? '1px solid #5599bb' : '1px dashed #334455'),
        backgroundColor: hasBeat ? 'rgba(120,50,0,0.35)' : (allFreeCards.length > 0 ? 'rgba(40,80,100,0.35)' : 'rgba(20,30,40,0.2)'),
        cursor: allFreeCards.length > 0 ? 'pointer' : 'default',
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        position: 'relative', overflow: 'hidden',
      }}>
      {allFreeCards.length > 0 ? (
        <>
          <img
            src={cards.find(c => c.CardNum === getCardNum(cheerNum ?? allFreeCards[allFreeCards.length - 1]))?.ImgURL ?? ''}
            alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: cheerNum ? (cheerDown ? 0.5 : 0.9) : 0.6,
              ...(cheerDown ? { transform: 'rotate(90deg) scale(0.7)' } : {}) }}
            onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
          <div style={{ position: 'relative', zIndex: 1, textAlign: 'center' }}>
            {hasBeat && (
              <div style={{ fontSize: 8, color: '#ffaa66', fontWeight: 'bold', marginBottom: 2 }}>BEAT</div>
            )}
            {(cheerNum || freeZoneCards.some(n => state.keyword_grants?.[n]?.includes('チアガール'))) && (
              <div style={{ fontSize: 8, color: '#aaddff', fontWeight: 'bold', marginBottom: 2 }}>CHEER</div>
            )}
            {cheerFrozen && (
              <div style={{ fontSize: 8, color: '#9fe8ff', fontWeight: 'bold', marginBottom: 2 }}>凍結</div>
            )}
            {(cheerCharm || cheerAcceCount > 0) && (
              <div data-testid={`${isMe ? 'my' : 'op'}-cheer-attached`}
                style={{ fontSize: 8, color: '#ffd27f', fontWeight: 'bold', marginBottom: 2 }}>
                {[cheerCharm ? 'チャーム' : '', cheerAcceCount > 0 ? `アクセ${cheerAcceCount}` : ''].filter(Boolean).join('・')}
              </div>
            )}
            {cheerUnderCards.length > 0 && (
              <div data-testid={`${isMe ? 'my' : 'op'}-cheer-under`}
                style={{ fontSize: 8, color: '#c8b8ff', fontWeight: 'bold', marginBottom: 2 }}>
                下{cheerUnderCards.length}
              </div>
            )}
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
      ) : (
        <span style={{ fontSize: 8, color: '#334455', textAlign: 'center', lineHeight: 1.3 }}>FREE<br/>ZONE</span>
      )}
    </div>
  );

  const signiRow = (
    <div style={{ display: 'flex', gap: 5, alignItems: 'flex-start', justifyContent: 'center' }}>
      {freeZoneSlot}
      {displaySigni.map((s, i) => {
        const rawIdx = isMe ? i : (rawSigni.length - 1 - i);
        return (
          <div key={i} data-testid={`${isMe ? 'my' : 'op'}-signi-zone-${rawIdx}`} style={{ display: 'flex' }}>
          <StackedSigniSlot stack={s} cards={cards} width={signiW} height={signiH}
            label={`シグニ${rawIdx + 1}`}
            actions={getSigniZoneActions ? getSigniZoneActions(rawIdx) : undefined}
            isDown={state.field.signi_down?.[rawIdx] ?? false}
            isFrozen={isZoneFrozen(state, rawIdx)}
            isArmored={state.field.signi_armor?.[rawIdx] ?? false}
            isAbilityRemoved={s ? s.some(num => state.abilities_removed?.includes(num)) : false}
            effectivePowers={effectivePowers}
            charmCardNum={state.field.signi_charms?.[rawIdx] ?? null}
            facedownAttachedNums={state.field.signi_facedown_attached?.[rawIdx] ?? null}
            acceCardNums={normalizeAcceSlot(state.field.signi_acce?.[rawIdx])}
            virusCount={state.field.signi_virus?.[rawIdx] ?? 0}
            chokkinCount={state.field.signi_chokkin?.[rawIdx] ?? 0}
            trapCardNum={state.field.signi_traps?.[rawIdx] ?? null}
            seedCardNum={state.field.signi_seeds?.[rawIdx] ?? null}
            faceDownCardNum={state.field.facedown_signi?.[rawIdx] ?? null}
            magicBoxCardNum={state.field.signi_magic_boxes?.[rawIdx] ?? null}
            statusKeywords={getSigniStatusKeywords(s, cards, state.keyword_grants, state.abilities_removed, state.keyword_abilities_removed, dynamicKeywords, state.field_keyword_grants_active)}
            hasGate={state.own_gate_zones?.includes(rawIdx) ?? false}
            isMe={isMe} />
          </div>
        );
      })}
      {/* 登録者数カウンター（にじさんじシリーズ用） */}
      {(() => {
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
      })()}
    </div>
  );

  const check     = state.field.check ?? null;
  // 🆕**チェックゾーンに留まっているカード**（§5.3 `O-143`）＝`check_rest`。1枚も無ければ従来どおり
  //   `CardSlot`（バースト確認中の1枚だけ）を描く＝**既存カードの見た目は1ピクセルも変えない**。
  //   ⚠ここを描かないと、プレイヤーは「チェックゾーンにあるカード1枚につき－1000」の枚数を**盤面から読めない**。
  const checkRest = state.field.check_rest ?? [];
  const assist_l  = state.field.assist_lrig_l ?? [];
  const lrig      = state.field.lrig ?? [];
  const assist_r  = state.field.assist_lrig_r ?? [];
  const key_piece = state.field.key_piece ?? null;
  // 🆕2026-12-12＝増設枠のキー（`key_piece_extra`・`WXK02-004`／`WXK03-003` で2枚以上置ける）も描く。
  //   🔴旧＝メイン枠の1枚だけ＝増設枠のキーは盤面のどこにも出ず、メイン枠が空になると押す場所も無かった。
  const keyStack = [key_piece, ...(state.field.key_piece_extra ?? [])].filter((n): n is string => !!n);
  const keySlot: Slot = keyStack.length > 1
    ? { key: 'key', stack: keyStack, label: 'KEY', w: lowerW, h: lowerH }
    : { key: 'key', cardNum: keyStack[0] ?? null, label: 'KEY', w: lowerW, h: lowerH };

  type Slot = { key: 'center' | 'assist-l' | 'assist-r' | 'key' | 'check'; label: string; w: number; h: number; cardNum?: string | null; stack?: string[] };

  // 【リミットアッパー】トークン（WX24-D1-TK1）はアシスト左の位置に配置する（1つまで）。
  // リミットアッパー有効時はアシストルリグ不在＝アシスト左ゾーンが空のため、その枠に表示する。
  const LIMIT_UPPER_CARD = 'WX24-D1-TK1';
  const assistLSlot: Slot = (state.limit_upper_token && assist_l.length === 0)
    ? { key: 'assist-l', cardNum: LIMIT_UPPER_CARD, label: 'Lアッパー', w: lowerW, h: lowerH }
    : { key: 'assist-l', stack: assist_l, label: 'アシスト左', w: lowerW, h: lowerH };

  // 留まっているカードがあるときだけスタック表示（枚数が見える）。無ければ従来の1枚スロット。
  const checkSlot: Slot = checkRest.length > 0
    ? { key: 'check', stack: [...checkRest, ...(check ? [check] : [])], label: `CHECK(${checkRest.length + (check ? 1 : 0)})`, w: lowerW, h: lowerH }
    : { key: 'check', cardNum: check, label: 'CHECK', w: lowerW, h: lowerH };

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
              key={i} testId={`${isMe ? 'my' : 'op'}-lrig-slot-${slot.key}`} stack={slot.stack} cards={cards} width={slot.w} height={slot.h} label={slot.label}
              actions={
                slot.label === 'LRIG'      && isMe && getLrigFieldActions ? getLrigFieldActions() :
                slot.label === 'アシスト左' && isMe && getAssistLActions  ? getAssistLActions()  :
                slot.label === 'アシスト右' && isMe && getAssistRActions  ? getAssistRActions()  :
                slot.label === 'KEY'       && isMe && getKeyPieceActions ? getKeyPieceActions() :
                undefined
              }
              isDown={slot.label === 'LRIG' ? lrig_down
                : slot.label === 'アシスト左' ? (state.field.assist_lrig_l_down ?? false)
                : slot.label === 'アシスト右' ? (state.field.assist_lrig_r_down ?? false) : false}
              isFrozen={slot.label === 'LRIG' ? (state.field.lrig_frozen ?? false)
                : slot.label === 'アシスト左' ? (state.field.assist_lrig_l_frozen ?? false)
                : slot.label === 'アシスト右' ? (state.field.assist_lrig_r_frozen ?? false) : false}
            />
          : <CardSlot key={i} testId={`${isMe ? 'my' : 'op'}-lrig-slot-${slot.key}`} cardNum={slot.cardNum ?? null} cards={cards} width={slot.w} height={slot.h} label={slot.label}
              actions={slot.label === 'KEY' && isMe && getKeyPieceActions ? getKeyPieceActions() : undefined} />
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
