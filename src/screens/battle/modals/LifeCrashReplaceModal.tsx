// ダメージ置換の選択（被害側＝「あなたがダメージを受ける場合、代わりに〜してもよい」・§5.3 `O-414`）。
// ⚠**ライフを1枚も割る前に**問う（funnel＝`screens/battle/lifeCrashReplace.ts`）。決定は
//   `PlayerState.life_crash_replace_choice` に刻まれ、消費地点2つ（シグニアタック／ルリグアタック）が読む。
// 🆕§5.3 `O-559`（2026-12-02）＝手札を捨てる／エナを置く／色コストを払う支払い方は、**どのカードで払うか**も選ばせる
//   （旧＝末尾から自動）。候補が枚数ちょうどしか無ければ選ばせない（`lifeCrashPayPicker` が null）。
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import type { BattleModalCtx } from './types';
import { sourceCardCaption } from '../effectSourceInfo';
import { lifeCrashPayPicker, lifeCrashOptionPaidCardsValid } from '../lifeCrashReplace';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';

interface LifeCrashReplaceModalProps {
  ctx: BattleModalCtx;
  handleLifeCrashReplaceChoice: (optionIndex: number | null, paidCards?: string[]) => void;
}

export function LifeCrashReplaceModal(p: LifeCrashReplaceModalProps) {
  const { my, loading, battleCardMap, effectsMap } = p.ctx;
  const { handleLifeCrashReplaceChoice } = p;
  // 支払いのカードを選んでいる選択肢（添字）と、選んだカード。
  const [picking, setPicking] = useState<number | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const pend = my.pending_life_crash_replace;
  if (!pend) return null;
  // 🆕強制の置換（払うカードだけを選ぶ）＝「置換しない」を出さない。
  const allMandatory = pend.options.length > 0 && pend.options.every(o => o.mandatory);
  const pickOpt = picking != null ? pend.options[picking] : undefined;
  const picker = pickOpt ? lifeCrashPayPicker(my, pickOpt, effectsMap) : null;
  const canConfirm = !!pickOpt && !!picker && selected.length === picker.count
    && lifeCrashOptionPaidCardsValid(my, pickOpt, battleCardMap, effectsMap, selected);
  const choose = (i: number) => {
    const opt = pend.options[i];
    if (opt && lifeCrashPayPicker(my, opt, effectsMap)) { setPicking(i); setSelected([]); return; }
    handleLifeCrashReplaceChoice(i);
  };
  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, zIndex: 4650,
      backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div data-testid="life-crash-replace-modal" style={{
        backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(92vw, 420px)', maxHeight: '86vh', overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
      }}>
        <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>ダメージ置換</p>
        {pickOpt && picker ? (
          <>
            <p style={{ color: C.textSub, fontSize: 13, margin: 0 }}>
              {pickOpt.label}<br />
              {picker.zone === 'hand' ? '捨てる手札' : '払うエナ'}を{picker.count}枚選んでください（{selected.length}/{picker.count}）
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
              {picker.candidates.map((id, k) => {
                const c = cardOf(battleCardMap, id);
                const isSel = selected.includes(id);
                return (
                  <div key={id} data-testid={`lcr-pay-${k}`} data-card-num={getCardNum(id)}
                    onClick={() => setSelected(prev => prev.includes(id) ? prev.filter(x => x !== id)
                      : prev.length >= picker.count ? prev : [...prev, id])}
                    style={{ position: 'relative', width: 60, height: 84, borderRadius: 4, cursor: 'pointer', overflow: 'hidden',
                      border: isSel ? '2px solid #f44336' : C.borderCard, flexShrink: 0 }}>
                    {c ? <img src={c.ImgURL} alt={c.CardName} draggable={false} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      : <span style={{ fontSize: 8, color: C.textFaint }}>{id}</span>}
                    {isSel && (
                      <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(244,67,54,0.4)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <span style={{ color: '#fff', fontSize: 20, fontWeight: 'bold' }}>✓</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {selected.length === picker.count && !canConfirm && (
              <p style={{ color: C.danger, fontSize: 12, margin: 0 }}>この組み合わせでは支払えません</p>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button data-testid="lcr-pay-back" onClick={() => { setPicking(null); setSelected([]); }} disabled={loading}
                style={{ flex: 1, padding: '11px 0', borderRadius: 8, border: C.borderUI, backgroundColor: C.bgButton,
                  color: C.textSub, fontSize: 14, cursor: loading ? 'default' : 'pointer' }}>
                戻る
              </button>
              <button data-testid="lcr-pay-confirm" onClick={() => { const i = picking!; const paid = selected; setPicking(null); setSelected([]); handleLifeCrashReplaceChoice(i, paid); }}
                disabled={loading || !canConfirm}
                style={{ flex: 1, padding: '11px 0', borderRadius: 8, border: 'none', backgroundColor: canConfirm ? '#e53935' : C.bgButton,
                  color: '#fff', fontSize: 14, fontWeight: 'bold', cursor: loading || !canConfirm ? 'default' : 'pointer' }}>
                決定
              </button>
            </div>
          </>
        ) : (
          <>
            <p style={{ color: C.textSub, fontSize: 13, margin: 0 }}>
              {allMandatory ? 'ダメージを受ける代わりに、以下を行います。' : 'ダメージを受けます。代わりに以下を行えます。'}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pend.options.map((opt, i) => {
                // 🆕2026-10-01＝どのカードの効果で置換できるのかを添える（効果の選択肢の出所表示）。
                const caption = sourceCardCaption(opt.sourceCardNum, battleCardMap);
                return (
                  <button key={i} data-testid={`lcr-option-${i}`} onClick={() => choose(i)} disabled={loading}
                    style={{ padding: '11px 0', borderRadius: 8, border: 'none', backgroundColor: '#e53935',
                      color: '#fff', fontSize: 14, fontWeight: 'bold', cursor: loading ? 'default' : 'pointer' }}>
                    {opt.label}
                    {caption && <span data-testid="option-source-caption" style={{ display: 'block', fontSize: 11, fontWeight: 'normal', opacity: 0.85, marginTop: 2 }}>{caption}</span>}
                  </button>
                );
              })}
              {!allMandatory && <button onClick={() => handleLifeCrashReplaceChoice(null)} disabled={loading}
                style={{ padding: '11px 0', borderRadius: 8, border: C.borderUI, backgroundColor: C.bgButton,
                  color: C.textSub, fontSize: 14, cursor: loading ? 'default' : 'pointer' }}>
                置換しない（ダメージを受ける）
              </button>}
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
