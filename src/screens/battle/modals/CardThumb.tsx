// 選択画面・支払い画面に出すカード画像（2026-12-22 ユーザー要望＝選ぶときにもカードを拡大して読みたい）。
//  - 選べるカード（既定）＝右上に拡大ボタン。押しても選択は変わらない。
//  - `tapZoom`＝選択肢ではない画像（見出しの「どのカードの効果か」など）＝画像を押すと拡大。
import { useContext, useEffect, useRef, type CSSProperties } from 'react';
import { AbilityMarks, CardModal } from '../../../components/BoardComponents';
import { ChangedBadge } from '../../../components/ChangedBadge';
import { useIconSize } from '../../../components/iconLabels';
import { scaleIcon } from '../../../utils/battleSettings';
import type { CardData } from '../../../types';
import { setPickZoom, usePickZoom } from '../ui/pickZoom';
import { OffFieldMarksContext } from '../../../components/changedCards';

const STOPPED_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend'] as const;

/**
 * 押したら拡大する要素の ref。
 * 🔑React の onClick ではなく DOM に直接付ける＝親が使えない選択肢（`<button disabled>`）だと React のハンドラは
 *   呼ばれない（エナが足りないアーツも読めるように）。親の選択へは伝えない。
 */
function useZoomRef(card: CardData | undefined, enabled: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !card || !enabled) return;
    const stop = (e: Event) => e.stopPropagation();
    const open = (e: Event) => { e.stopPropagation(); e.preventDefault(); setPickZoom(card); };
    STOPPED_EVENTS.forEach(t => el.addEventListener(t, stop));
    el.addEventListener('click', open);
    return () => {
      STOPPED_EVENTS.forEach(t => el.removeEventListener(t, stop));
      el.removeEventListener('click', open);
    };
  }, [card, enabled]);
  return ref;
}

export function CardThumb({ card, num, alt, style, tapZoom = false, loading }: {
  card: CardData | undefined;
  /** 個体番号＝エナ・トラッシュのカードに掛かっている効果の印を出す（`offFieldMarks.ts`）。 */
  num?: string | null;
  /** カードが引けないときに出す文字（既定＝カード名）。 */
  alt?: string;
  style?: CSSProperties;
  tapZoom?: boolean;
  loading?: 'lazy';
}) {
  const iconPx = useIconSize();
  const marks = useContext(OffFieldMarksContext);
  const mark = num ? marks?.[num] : undefined;
  const wrapRef = useZoomRef(card, tapZoom);
  const btnRef = useZoomRef(card, !tapZoom);
  const { objectFit = 'cover', aspectRatio, ...box } = style ?? {};
  return (
    <span ref={wrapRef} data-testid={tapZoom && card ? 'card-zoom-tap' : undefined}
      style={{ display: 'block', ...box, position: 'relative', cursor: tapZoom && card ? 'zoom-in' : box.cursor }}>
      <img src={card?.ImgURL ?? '/ErrerCard.webp'} alt={alt ?? card?.CardName} draggable={false} loading={loading}
        style={{ display: 'block', width: '100%', height: box.height !== undefined ? '100%' : undefined, aspectRatio, objectFit, borderRadius: box.borderRadius }}
        onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }} />
      <ChangedBadge card={card} fontSize={scaleIcon(9, iconPx)} />
      {/* `labels` を持つ＝場以外のカード（場のシグニの印は盤面だけ）。 */}
      {mark?.labels && <AbilityMarks mark={mark} offset={-15} fitWidth={52} />}
      {!tapZoom && card && (
        // ⚠選択肢が `<button>` のことがある＝入れ子の button は不正なので span。z-index は「選択中」の色の膜より上に出すため。
        <span ref={btnRef} role="button" aria-label={`${card.CardName}を拡大`} data-testid="card-zoom-btn"
          style={{ position: 'absolute', top: 0, right: 0, zIndex: 2, width: 22, height: 22, cursor: 'zoom-in',
            display: 'flex', alignItems: 'center', justifyContent: 'center', borderBottomLeftRadius: 6,
            backgroundColor: 'rgba(0,0,0,0.72)', touchAction: 'manipulation' }}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <circle cx="6.5" cy="6.5" r="4.5" /><path d="M10 10l4.5 4.5M6.5 4.5v4M4.5 6.5h4" />
          </svg>
        </span>
      )}
    </span>
  );
}

/** 拡大表示（手札・場のカードを押したときと同じ `CardModal`）。選択画面より手前に出す。 */
export function PickZoomHost() {
  const card = usePickZoom();
  useEffect(() => () => setPickZoom(null), []);
  return card ? <CardModal card={card} zIndex={9000} onClose={() => setPickZoom(null)} /> : null;
}
