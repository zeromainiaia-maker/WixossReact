// 数字の宣言の入力欄（2026-12-16）＝`CHOOSE{numberInput}`（ボタンの代わりに数字を入れて「決定」）。
import { createPortal } from 'react-dom';
import { useState, type ReactNode } from 'react';
import { C } from '../../../components/BoardComponents';
import { numberInputChoiceId, parseDeclaredNumberInput } from '../ui/declareNumberInput';

interface Props {
  header: ReactNode;
  min: number;
  max: number;
  /** 入力欄の上の説明（engine のログの最後の行）。 */
  hint?: string;
  loading: boolean;
  onConfirm: (choiceId: string) => void;
}

export function DeclareNumberInput(p: Props) {
  const [text, setText] = useState('');
  const parsed = parseDeclaredNumberInput(text, p.min, p.max);
  const ok = 'value' in parsed;
  const submit = () => { if ('value' in parsed && !p.loading) p.onConfirm(numberInputChoiceId(parsed.value)); };
  return createPortal(
    <div style={{ position: 'fixed', inset: 0, zIndex: 4000, backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div onClick={e => e.stopPropagation()}
        style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '16px',
          width: 'min(92vw, 380px)', display: 'flex', flexDirection: 'column', gap: 10 }}>
        {p.header}
        <p style={{ color: C.text, fontSize: 15, fontWeight: 'bold', margin: 0, textAlign: 'center',
          padding: '6px 8px', backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 6 }}>数字１つを宣言してください</p>
        {p.hint && <p style={{ color: C.textSub, fontSize: 12, margin: 0, textAlign: 'center' }}>{p.hint}</p>}
        <input
          data-testid="declare-number-input"
          autoFocus
          inputMode="numeric"
          value={text}
          onChange={e => setText(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') submit(); }}
          placeholder={`${p.min}〜${p.max}`}
          style={{ padding: '10px 12px', borderRadius: 8, border: C.borderUI, textAlign: 'center',
            backgroundColor: C.bgApp, color: C.text, fontSize: 18 }}
        />
        {!ok && text.trim() !== '' && (
          <p style={{ color: '#f44336', fontSize: 12, margin: 0, textAlign: 'center' }}>{parsed.error}</p>
        )}
        <button data-testid="declare-number-confirm"
          disabled={p.loading || !ok}
          onClick={submit}
          style={{ padding: '10px 0', borderRadius: 8, border: 'none',
            backgroundColor: ok ? C.success : C.disabled, color: C.text, fontSize: 14, fontWeight: 'bold',
            cursor: (p.loading || !ok) ? 'default' : 'pointer' }}>
          {ok ? `「${parsed.value}」を宣言` : `${p.min}〜${p.max} の数字を入力`}
        </button>
      </div>
    </div>,
    document.body,
  );
}
