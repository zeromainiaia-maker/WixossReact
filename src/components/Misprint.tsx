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
        // 🆕2026-12-16（ユーザー要望）＝印の半分の高さぶん下げる。
        position: 'absolute', top: Math.max(1, Math.round(size / 6)) + Math.round(size / 2), right: Math.max(1, Math.round(size / 6)), zIndex: 2,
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

/**
 * 🆕2026-12-16（ユーザー要望）＝**対戦中の拡大表示で、誤表記カードだけ本文を出す**（カード一覧の拡大表示と同じ形）。
 * 印刷の表記は誤っているので、正しい本文を読めるようにする（訂正された箇所は赤字）。誤表記でなければ何も出さない。
 */
export function MisprintEffectPanel({ card, width = 'min(90vw, 360px)' }: {
  card: { ImgURL?: string; CardNum?: string; EffectText?: string; BurstText?: string; LifeBurst?: string } | null | undefined;
  width?: string;
}) {
  if (!card || !misprintOfCard(card)) return null;
  const box = (color: string, bg: string): CSSProperties => ({ width: '100%', boxSizing: 'border-box', backgroundColor: bg, borderRadius: 6, padding: '8px 10px', borderLeft: `3px solid ${color}`, textAlign: 'left' });
  const body: CSSProperties = { fontSize: 11, color: '#ddd', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' };
  const hasEffect = !!card.EffectText && card.EffectText !== '-';
  const hasBurst = card.LifeBurst === '1' && !!card.BurstText && card.BurstText !== '-';
  return (
    <div data-testid="misprint-effect-panel" onClick={e => e.stopPropagation()} onTouchEnd={e => e.stopPropagation()} style={{ width, display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10, lineHeight: 'normal' }}>
      <p style={{ margin: 0, fontSize: 10, color: '#ff8a80', textAlign: 'center' }}>誤表記カード：正しい本文（赤字が訂正された箇所）</p>
      {hasEffect && (
        <div style={box('#7755dd', 'rgba(255,255,255,0.07)')}>
          <p style={{ fontSize: 10, color: '#bb99ff', fontWeight: 'bold', margin: '0 0 4px' }}>通常効果</p>
          <p style={body}><MisprintText text={card.EffectText!} card={card} field="EffectText" /></p>
        </div>
      )}
      {hasBurst && (
        <div style={box('#e05c00', 'rgba(255,200,100,0.07)')}>
          <p style={{ fontSize: 10, color: '#ff9955', fontWeight: 'bold', margin: '0 0 4px' }}>ライフバースト効果</p>
          <p style={body}><MisprintText text={card.BurstText!} card={card} field="BurstText" /></p>
        </div>
      )}
    </div>
  );
}
