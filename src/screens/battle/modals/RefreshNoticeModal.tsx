// 🆕2026-12-08（ユーザー要望）＝リフレッシュのお知らせ（「リフレッシュが起きました」／ターンプレイヤーの2回目は
//   「２回目のリフレッシュが起きました。エンドフェイズに移行します」）＋OK。判定は `refreshNotice.ts`。
import { createPortal } from 'react-dom';
import { C } from '../../../components/BoardComponents';
import { REFRESH_NOTICE_TEXT, type RefreshNoticeKind } from '../ui/refreshNotice';

export function RefreshNoticeModal(p: { kind: RefreshNoticeKind | null; onClose: () => void }) {
  if (!p.kind) return null;
  return createPortal(
    <div data-testid="refresh-notice" style={{ position: 'fixed', inset: 0, zIndex: 4600,
      backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div style={{ backgroundColor: C.bgModal, border: C.borderUI, borderRadius: 12, padding: '24px 20px',
        width: 'min(90vw, 340px)', display: 'flex', flexDirection: 'column', gap: 16, textAlign: 'center' }}>
        <p style={{ color: C.textSub, fontSize: 15, fontWeight: 'bold', margin: 0, lineHeight: 1.6 }}>
          {REFRESH_NOTICE_TEXT[p.kind]}
        </p>
        <button data-testid="refresh-notice-ok" onClick={p.onClose}
          style={{ padding: '10px 0', borderRadius: 8, border: C.borderUI, backgroundColor: C.bgButton,
            color: C.textSub, fontSize: 14, fontWeight: 'bold', cursor: 'pointer' }}>
          OK
        </button>
      </div>
    </div>,
    document.body,
  );
}
