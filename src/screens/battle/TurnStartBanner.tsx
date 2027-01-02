// ターンの始めに「ターン開始」を右から左へ流す（2026-12-30 ユーザー要望）。
//   押す操作を遮らない（pointerEvents: none）・選択画面やカードの拡大表示（z 3000〜）より後ろ・流れ終わったら消える。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { BattleStateRow } from '../../types';
import { announcesTurnStart, turnMarkOf, type TurnMark } from './phase/turnStartNotice';

const MS = 1700;
const MINE = { main: '#7ab8ff', deep: '0,90,200' }, OPP = { main: '#ff8a7a', deep: '190,30,30' };

// 文字＝すばやく入る → 中央をゆっくり通る（読める時間）→ すばやく抜ける。帯は右から伸びて左へ縮む。
const CSS = `
@keyframes turnStartText {
  0% { transform: translateX(100vw); animation-timing-function: cubic-bezier(.1,.8,.3,1); }
  26% { transform: translateX(5vw); animation-timing-function: linear; }
  74% { transform: translateX(-5vw); animation-timing-function: cubic-bezier(.7,0,.9,.2); }
  100% { transform: translateX(-100vw); }
}
@keyframes turnStartBand {
  0% { clip-path: inset(0 0 0 100%); animation-timing-function: ease-out; }
  20% { clip-path: inset(0 0 0 0); }
  80% { clip-path: inset(0 0 0 0); animation-timing-function: ease-in; }
  100% { clip-path: inset(0 100% 0 0); }
}
@keyframes turnStartFade { 0%, 100% { opacity: 0; } 15%, 85% { opacity: 1; } }
.turn-start-band { animation: turnStartBand ${MS}ms both; }
.turn-start-text { animation: turnStartText ${MS}ms both; }
@media (prefers-reduced-motion: reduce) {
  .turn-start-band { animation-name: turnStartFade; }
  .turn-start-text { animation: none; }
}`;

export function TurnStartBanner({ bs, userId }: { bs: BattleStateRow | null | undefined; userId: string }) {
  const now = turnMarkOf(bs, userId);
  const [prev, setPrev] = useState<TurnMark | null>(now);
  const [shown, setShown] = useState<TurnMark | null>(null);
  if (now && (now.turn !== prev?.turn || now.mine !== prev.mine)) {
    setPrev(now);
    setShown(announcesTurnStart(prev, now) ? now : null);
  }
  if (!shown) return null;
  const { main, deep } = shown.mine ? MINE : OPP;
  const line = `linear-gradient(90deg, transparent, ${main} 20%, #fff 50%, ${main} 80%, transparent)`;
  return createPortal(
    <div key={shown.turn} data-testid="turn-start-banner" role="status"
      style={{ position: 'fixed', left: 0, right: 0, top: '50%', transform: 'translateY(-50%)', zIndex: 2900, pointerEvents: 'none', overflow: 'hidden', userSelect: 'none' }}>
      <style>{CSS}</style>
      <div className="turn-start-band" onAnimationEnd={e => { if (e.target === e.currentTarget) setShown(null); }}
        style={{ padding: '10px 0 12px', background: `linear-gradient(90deg, rgba(${deep},0.15), rgba(${deep},0.5) 25%, rgba(5,8,20,0.8) 50%, rgba(${deep},0.5) 75%, rgba(${deep},0.15))` }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 2, background: line }} />
        <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2, background: line }} />
        <div className="turn-start-text" style={{ textAlign: 'center', whiteSpace: 'nowrap', fontStyle: 'italic', fontWeight: 900, lineHeight: 1.15 }}>
          <div style={{ color: main, fontSize: 13, letterSpacing: '0.3em', textShadow: '0 1px 3px #000' }}>{shown.mine ? 'あなたのターン' : '相手のターン'}</div>
          <div style={{ color: '#fff', fontSize: 'clamp(34px, 10vw, 60px)', letterSpacing: '0.12em', textShadow: `0 0 14px ${main}, 0 0 4px rgba(${deep},1), 0 2px 4px #000` }}>ターン開始</div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
