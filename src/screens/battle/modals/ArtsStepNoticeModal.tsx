// 🆕2026-12-29（ユーザー要望）＝相手のターンの自分のアーツステップに入ったお知らせ＋OK。判定は `artsStepNotice.ts`。
//   ⚠ステップの間だけ置く部品＝閉じた印はステップを抜けると消え、次のアーツステップでまた出る。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { PEEK_UI_ATTR } from '../ChoicePeek';

/** @param resolving 効果の解決中（選択画面・相手の応答待ち）＝終わってから出す。 */
export function ArtsStepNoticeModal({ resolving }: { resolving: boolean }) {
  const [closed, setClosed] = useState(false);
  if (closed || resolving) return null;
  return createPortal(
    <div {...{ [PEEK_UI_ATTR]: '' }} data-testid="arts-step-notice" style={{ position: 'fixed', inset: 0, zIndex: 4550,
      backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: `2px solid ${C.accent}`, borderRadius: 12, padding: '24px 20px',
        width: 'min(90vw, 340px)', display: 'flex', flexDirection: 'column', gap: 12, textAlign: 'center' }}>
        <p style={{ color: C.textDim, fontSize: 12, margin: 0 }}>相手のアタックフェイズ</p>
        <p style={{ color: C.textSub, fontSize: 18, fontWeight: 'bold', margin: 0, lineHeight: 1.6 }}>
          あなたのアーツステップです
        </p>
        <p style={{ color: C.textDim, fontSize: 12, margin: 0, lineHeight: 1.6 }}>
          アーツなどを使えます。終わったら「アーツ終了」を押してください。
        </p>
        <button data-testid="arts-step-notice-ok" onClick={() => setClosed(true)}
          style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: C.bgButton,
            color: C.textSub, fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}>
          OK
        </button>
      </div>
    </div>,
    document.body,
  );
}
