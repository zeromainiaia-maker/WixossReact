// 🆕2026-12-22（§5.3 `O-607`・公式FAQ `WX25-CP1-003`）＝バトルでバニッシュされる自分のシグニの行き先の置換が重なったときに、どれを適用するか選ぶ。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { confirmColor } from '../ui/pickStyle';
import type { BanishDestination } from '../../../types';
import type { BattleModalCtx } from './types';
import { BANISH_DESTINATION_LABEL } from '../attack/battleBanishDestination';

interface BanishDestinationModalProps {
  ctx: BattleModalCtx;
  handleBanishDestinationChoice: (dest: BanishDestination) => void;
}

export function BanishDestinationModal(p: BanishDestinationModalProps) {
  const { my, loading, battleCardMap } = p.ctx;
  const pend = my.pending_banish_destination;
  if (!pend) return null;
  const victimName = battleCardMap.get(pend.victimNum)?.CardName ?? pend.victimNum;
  return createPortal(
    <div style={{
      position: 'fixed', inset: 0, zIndex: 4600,
      backgroundColor: 'rgba(0,0,0,0.92)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    }}>
      <div style={{
        backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12,
        padding: '24px 20px', width: 'min(92vw, 360px)',
        display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center',
      }}>
        <p style={{ color: C.life, fontSize: 15, fontWeight: 'bold', margin: 0 }}>バニッシュの行き先</p>
        <p style={{ color: C.textSub, fontSize: 13, margin: 0 }}>
          《{victimName}》がバニッシュされます。エナゾーンの代わりにどこへ置くかを選択してください。
        </p>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {pend.options.map(dest => (
            <button key={dest} data-testid={`banish-dest-${dest}`} onClick={() => p.handleBanishDestinationChoice(dest)} disabled={loading}
              style={{ padding: '11px 0', borderRadius: 8, border: 'none', backgroundColor: confirmColor(!loading),
                color: '#fff', fontSize: 14, fontWeight: 'bold', cursor: loading ? 'default' : 'pointer' }}>
              {BANISH_DESTINATION_LABEL[dest]}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
