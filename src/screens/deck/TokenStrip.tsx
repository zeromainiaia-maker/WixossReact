import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { CardData } from '../../types';
import { getThumbUrl } from './cardListStyles';

/**
 * 🆕2026-12-02（ユーザー要望）＝**そのカードが使うトークン**を拡大表示の下に小さく並べる（絵柄違いの並びと同じ見た目）。
 * 押すとそのトークンを大きく出す（もう一度押すと閉じる）。カード一覧・デッキ編成・対戦の拡大表示（`CardModal`）で共用。
 * ⚠親の拡大表示は「押したら閉じる」作りが多い＝ここで押した操作は**親へ伝えない**（click・touchend・pointerdown とも）。
 */
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

export function TokenStrip({ tokens }: { tokens: CardData[] }) {
  const [zoom, setZoom] = useState<CardData | null>(null);
  if (tokens.length === 0) return null;
  const close = (e: React.SyntheticEvent) => { e.stopPropagation(); e.preventDefault(); setZoom(null); };
  return (
    <div data-testid="token-strip" style={{ width: '100%' }} onClick={stop} onTouchEnd={stop} onPointerDown={stop}>
      <p style={{ fontSize: '11px', color: '#bbb', margin: '0 0 4px', textAlign: 'center' }}>使うトークン（{tokens.length}種）</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center', maxHeight: '160px', overflowY: 'auto' }}>
        {tokens.map(t => (
          <button
            key={t.CardNum}
            data-testid={`token-strip-${t.CardNum}`}
            title={t.CardName}
            onClick={e => { e.stopPropagation(); setZoom(t); }}
            onTouchEnd={e => { e.stopPropagation(); e.preventDefault(); setZoom(t); }}
            style={{ padding: 0, border: '2px solid transparent', borderRadius: '4px', background: 'none', cursor: 'pointer', lineHeight: 0 }}
          >
            <img
              src={getThumbUrl(t.ImgURL)}
              alt={t.CardName}
              loading="lazy"
              style={{ width: '40px', height: '56px', objectFit: 'cover', borderRadius: '2px', display: 'block' }}
              onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
            />
          </button>
        ))}
      </div>
      {zoom && createPortal(
        <div
          data-testid="token-strip-zoom"
          onClick={close}
          onTouchEnd={close}
          onPointerDown={stop}
          style={{ position: 'fixed', inset: 0, zIndex: 9500, backgroundColor: 'rgba(0,0,0,0.92)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '16px', cursor: 'pointer', overflowY: 'auto' }}
        >
          <img
            src={zoom.ImgURL}
            alt={zoom.CardName}
            style={{ maxWidth: '80vw', maxHeight: '55vh', objectFit: 'contain', borderRadius: '8px' }}
            onError={e => { const img = e.target as HTMLImageElement; if (!img.src.endsWith('/ErrerCard.webp')) img.src = '/ErrerCard.webp'; }}
          />
          <p style={{ color: '#fff', fontSize: '14px', fontWeight: 'bold', margin: '10px 0 2px', textAlign: 'center' }}>{zoom.CardName}</p>
          <p style={{ color: '#aaa', fontSize: '11px', margin: 0, textAlign: 'center' }}>{zoom.CardNum} / {zoom.Type}{zoom.Level && zoom.Level !== '-' ? ` / Lv.${zoom.Level}` : ''}{zoom.Power && zoom.Power !== '-' ? ` / ${zoom.Power}` : ''}</p>
          {zoom.EffectText && zoom.EffectText !== '-' && (
            <p style={{ color: '#ddd', fontSize: '11px', lineHeight: 1.6, whiteSpace: 'pre-wrap', maxWidth: 'min(90vw, 360px)', margin: '8px 0 0', backgroundColor: 'rgba(255,255,255,0.07)', borderRadius: '6px', padding: '8px 10px' }}>{zoom.EffectText}</p>
          )}
          <p style={{ color: '#777', fontSize: '11px', marginTop: '10px' }}>タップして閉じる</p>
        </div>,
        document.body,
      )}
    </div>
  );
}
