import type { CardData, Deck } from '../../types';
import { PACK_LIMITS, outOfPackLimitCardNums } from '../../utils/packLimit';

/** 制限を選ぶ欄（空＝上限なし）。デッキの作成とデッキ設定で共用。 */
export function PackLimitSelect({ value, onChange, style }: { value: string | undefined; onChange: (v: string | undefined) => void; style?: React.CSSProperties }) {
  return (
    <select data-testid="deck-pack-limit-select" value={value ?? ''} onChange={e => onChange(e.target.value || undefined)}
      style={{ width: '100%', padding: 10, borderRadius: 6, border: '1px solid #444', backgroundColor: '#0a0a0f', color: '#fff', fontSize: 14, boxSizing: 'border-box', ...style }}>
      <option value="">上限なし</option>
      {PACK_LIMITS.map(l => <option key={l} value={l}>{l}</option>)}
    </select>
  );
}

/** パック上限の設定（`utils/packLimit.ts`）。 */
export function PackLimitModal({ deck, cardMap, onChange, onClose }: {
  deck: Deck; cardMap: Map<string, CardData>; onChange: (packLimit: string | undefined) => void; onClose: () => void;
}) {
  const out = outOfPackLimitCardNums(deck, cardMap);
  const outNames = [...new Set(out.map(n => cardMap.get(n)?.CardName ?? n))];
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 320 }}>
      <div data-testid="pack-limit-modal" onClick={e => e.stopPropagation()} style={{ backgroundColor: '#1a1a2e', borderRadius: 12, padding: 20, width: 'min(90vw, 420px)', maxHeight: '80vh', overflowY: 'auto', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 10, border: '1px solid #444' }}>
        <h3 style={{ color: '#fff', fontSize: 15, margin: 0 }}>パック上限</h3>
        <p style={{ color: '#aaa', fontSize: 11, margin: 0, lineHeight: 1.6 }}>
          選んだパックまでに登場したカードだけを使えるようにします。フォーマットの制限とは別に掛かります。レベル0のルリグはどの上限でも使えます。
        </p>
        <PackLimitSelect value={deck.packLimit} onChange={onChange} />
        {outNames.length > 0 && (
          <div data-testid="pack-limit-violations" style={{ backgroundColor: '#3a2020', border: '1px solid #7a3a3a', borderRadius: 8, padding: 10, fontSize: 12, color: '#ffbbbb' }}>
            ⚠ この上限で使えないカードが <b>{out.length}枚</b> 入っています（{outNames.length}種）。
            <div style={{ color: '#ddaaaa', fontSize: 11, marginTop: 4, lineHeight: 1.6 }}>{outNames.join(' / ')}</div>
            <div style={{ color: '#cc9999', fontSize: 11, marginTop: 4 }}>「デッキ内容」タブから取り除いてください。</div>
          </div>
        )}
        <button onClick={onClose} style={{ padding: 10, borderRadius: 8, border: 'none', backgroundColor: '#3a3a5a', color: '#fff', fontSize: 14, cursor: 'pointer' }}>閉じる</button>
      </div>
    </div>
  );
}
