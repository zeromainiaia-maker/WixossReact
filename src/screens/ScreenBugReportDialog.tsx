import { useState } from 'react';
import { supabase } from '../supabaseClient';
import { APP_VERSION } from '../version';
import { SCREEN_REPORT_TAGS, buildScreenBugReport, type ScreenReportTagId } from './battle/bugReport';

/**
 * 🆕2026-12-05（ユーザー要望）＝**盤面の無い画面（スタート画面）からのバグ報告**。
 * 送る行は `buildScreenBugReport`（純関数）＝対戦の報告と同じ `bug_reports` に入る（`room_id` は空）。
 * 🔴**送れなかったら黙って閉じない**（対戦の報告と同じ規律＝送れたと見せると報告が静かに消える）。
 */
export function ScreenBugReportDialog({ screen, onClose }: { screen: string; onClose: () => void }) {
  const [tag, setTag] = useState<ScreenReportTagId | null>(null);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    if (!tag || sending) return;
    setSending(true); setError(null);
    const row = buildScreenBugReport({
      screen, tag, comment, appVersion: APP_VERSION,
      userAgent: navigator.userAgent, viewport: { w: window.innerWidth, h: window.innerHeight },
    });
    const { error: err } = await supabase.from('bug_reports').insert([row]);
    setSending(false);
    if (err) { setError(err.message); return; }
    setSent(true);
  };

  const btn = (on: boolean): React.CSSProperties => ({
    padding: '10px 12px', borderRadius: 8, fontSize: 14, cursor: 'pointer', textAlign: 'left',
    border: `1px solid ${on ? '#7755dd' : '#333'}`, backgroundColor: on ? '#2e2650' : 'transparent', color: on ? '#fff' : '#aaa',
  });

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 400, backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <div data-testid="screen-bug-report" onClick={e => e.stopPropagation()} style={{
        width: 'min(92vw, 380px)', maxHeight: '88vh', overflowY: 'auto', backgroundColor: '#13131c', border: '1px solid #333',
        borderRadius: 12, padding: '20px 16px', display: 'flex', flexDirection: 'column', gap: 10, boxSizing: 'border-box',
      }}>
        <h3 style={{ margin: 0, color: '#fff', fontSize: 16 }}>バグ報告・要望</h3>
        {sent ? (
          <>
            <p style={{ margin: 0, color: '#4ade80', fontSize: 14 }}>送信しました。ありがとうございます。</p>
            <button data-testid="screen-bug-report-close" onClick={onClose} style={{ ...btn(false), textAlign: 'center' }}>閉じる</button>
          </>
        ) : (
          <>
            <p style={{ margin: 0, color: '#888', fontSize: 12 }}>どんな内容ですか？</p>
            {SCREEN_REPORT_TAGS.map(t => (
              <button key={t.id} data-testid={`screen-bug-tag-${t.id}`} onClick={() => setTag(t.id)} style={btn(tag === t.id)}>{t.label}</button>
            ))}
            <textarea data-testid="screen-bug-comment" value={comment} onChange={e => setComment(e.target.value)}
              placeholder={tag === 'request' ? 'ほしい機能・変えてほしいところ（任意）' : 'どの画面で何をしたら、どうなったか（任意）'} rows={4}
              style={{ width: '100%', boxSizing: 'border-box', borderRadius: 8, border: '1px solid #333', backgroundColor: '#0a0a0f', color: '#ddd', padding: 8, fontSize: 14, resize: 'vertical' }} />
            {error && <p style={{ margin: 0, color: '#ff6b6b', fontSize: 12 }}>送信できませんでした：{error}</p>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={onClose} style={{ ...btn(false), flex: 1, textAlign: 'center' }}>やめる</button>
              <button data-testid="screen-bug-send" onClick={send} disabled={!tag || sending} style={{
                ...btn(false), flex: 1, textAlign: 'center', backgroundColor: tag ? '#7755dd' : '#222', color: tag ? '#fff' : '#666',
                cursor: tag && !sending ? 'pointer' : 'default',
              }}>{sending ? '送信中…' : '送信'}</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
