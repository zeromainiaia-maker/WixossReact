// 🆕2026-12-25（§5.3 `O-617`）＝パワー0以下でバニッシュされる自分のシグニに「代わりに〜してもよい」があるとき、使うかを選ぶ。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { BANISH_SHIELD_PICK } from '../../../engine/effectEngine';
import { confirmColor } from '../ui/pickStyle';
import type { BattleModalCtx } from './types';

export function RuleLeaveModal(p: { ctx: BattleModalCtx; onDecide: (key: string) => void }) {
  const { my, loading, battleCardMap } = p.ctx;
  const pend = my.pending_rule_leave_choice;
  if (!pend) return null;
  const victimName = battleCardMap.get(pend.victimNum)?.CardName ?? pend.victimNum;
  const isShieldPick = pend.victimNum === BANISH_SHIELD_PICK;   // 同時にバニッシュされるシグニから守る1体を選ぶ（`O-621`）
  const buttons = [
    ...pend.options.map(o => ({ key: o.key, label: o.label, stays: o.stays })),
    ...(pend.options.every(o => o.mandatory) ? [] : [{ key: 'none', label: '使わない（バニッシュされる）', stays: false }]),
  ];
  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, zIndex: 4600,
      backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div style={{
        backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(92vw, 360px)', maxHeight: '86vh', overflowY: 'auto',
        display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
      }}>
        <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>{isShieldPick ? 'バニッシュされるシグニ' : 'パワーが0以下のシグニ'}</p>
        <p style={{ color: C.textSub, fontSize: 13, margin: 0 }}>
          {isShieldPick ? '同時にバニッシュされるシグニのうち、バニッシュされない1体を選択してください。'
            : `《${victimName}》がバニッシュされます。代わりの処理を使うかを選択してください。`}
          {!isShieldPick && pend.options.some(o => o.stays) && '場に残してもパワーは0以下のままなので、続けてバニッシュされます。'}
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {buttons.map(b => (
            <button key={b.key} data-testid={`rule-leave-${b.key}`} onClick={() => p.onDecide(b.key)} disabled={loading}
              style={{ padding: '11px 8px', borderRadius: 8, border: 'none', backgroundColor: confirmColor(!loading),
                color: '#fff', fontSize: 14, fontWeight: 'bold', cursor: loading ? 'default' : 'pointer' }}>
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
