import type { CSSProperties } from 'react';
import { misprintOfCard, misprintSegments, type MisprintFix } from '../utils/misprint';

/**
 * 🆕2026-12-16（ユーザー決定）＝誤表記カードの「誤」の印。カード画像の枠（`position: relative`）の中に置く。
 * 誤表記の印刷を表示していなければ何も出さない。`size` は印の直径（px）。
 */
export function MisprintBadge({ card, size = 18, style }: {
  card: { ImgURL?: string; CardNum?: string } | null | undefined; size?: number; style?: CSSProperties;
}) {
  const m = misprintOfCard(card);
  if (!m) return null;
  return (
    <span
      data-testid={`misprint-badge-${m.num}`}
      title="誤表記カード（公式の誤表記の告知があります）"
      style={{
        position: 'absolute', top: Math.max(1, Math.round(size / 6)), right: Math.max(1, Math.round(size / 6)), zIndex: 2,
        width: size, height: size, borderRadius: '50%', backgroundColor: '#d32f2f', color: '#fff',
        border: '1px solid #fff', boxShadow: '0 1px 3px rgba(0,0,0,0.6)',
        fontSize: Math.round(size * 0.62), fontWeight: 'bold', lineHeight: `${size}px`, textAlign: 'center',
        pointerEvents: 'none', userSelect: 'none', ...style,
      }}
    >誤</span>
  );
}

/** 本文を表示する。表示している絵柄が誤表記の印刷なら、訂正された箇所を赤字にする。 */
export function MisprintText({ text, card, field }: {
  text: string; card: { ImgURL?: string; CardNum?: string } | null | undefined; field: MisprintFix['field'];
}) {
  const segs = misprintSegments(text, misprintOfCard(card), field);
  if (segs.length === 1 && !segs[0].fixed) return <>{text}</>;
  return <>{segs.map((s, i) => s.fixed
    ? <span key={i} data-testid="misprint-fixed" style={{ color: '#ff5252', fontWeight: 'bold' }}>{s.text}</span>
    : <span key={i}>{s.text}</span>)}</>;
}
