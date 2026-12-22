// 🆕2026-12-22（ユーザー要望）＝ゲーム設定の「パスワードの変更」。
import { useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../supabaseClient';
import { loginNameOf, passwordChangeProblem, PASSWORD_MIN } from '../utils/accountName';

const note: React.CSSProperties = { margin: 0, fontSize: 11, color: '#888', lineHeight: 1.6 };
const NETWORK_ERROR = '変更できませんでした。通信状態を確認して、しばらくしてからもう一度お試しください。';

export function PasswordSetting({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const reset = () => { setCurrent(''); setNext(''); setConfirm(''); setShow(false); };
  const fail = (text: string) => { setMessage({ ok: false, text }); setSaving(false); };

  const save = async () => {
    if (saving) return;
    const problem = passwordChangeProblem(current, next, confirm);
    if (problem) { fail(problem); return; }
    setSaving(true);
    setMessage(null);
    // 本人の確認＝いまのパスワードでログインし直せるか（開いたままの端末を他人に触られても変えられないように）。
    const { error: authError } = await supabase.auth.signInWithPassword({ email: user.email ?? '', password: current });
    if (authError) {
      fail(authError.code === 'invalid_credentials' ? '現在のパスワードが違います。' : NETWORK_ERROR);
      return;
    }
    const { error } = await supabase.auth.updateUser({ password: next });
    if (error) {
      fail(error.code === 'weak_password' ? 'パスワードが簡単すぎます。英数字を組み合わせてください。'
        : error.code === 'same_password' ? '現在と違うパスワードを入力してください。' : NETWORK_ERROR);
      return;
    }
    reset();
    setSaving(false);
    setOpen(false);
    setMessage({ ok: true, text: 'パスワードを変更しました。次のログインから新しいパスワードを使ってください。' });
  };

  const field = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, color: '#ccc', fontSize: 12 }}>
      {label}
      <input data-testid={`setting-password-${id}`} type={show ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="none" spellCheck={false}
        value={value} onChange={e => { set(e.target.value); setMessage(null); }}
        style={{ padding: '8px 10px', borderRadius: 6, border: '1px solid #444', backgroundColor: '#1a1a2e', color: '#fff', fontSize: 16 }} />
    </label>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', color: '#ddd', fontSize: 14 }}>
        <span>パスワード</span>
        <button data-testid="setting-password-open" aria-expanded={open} disabled={saving} onClick={() => { reset(); setMessage(null); setOpen(v => !v); }}
          style={{ padding: '6px 16px', borderRadius: 6, border: '1px solid #444', backgroundColor: 'transparent', color: '#ccc', fontSize: 13 }}>
          {open ? 'やめる' : '変更する'}
        </button>
      </div>
      {open && (
        <form onSubmit={e => { e.preventDefault(); void save(); }} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {/* 端末のパスワード保存機能に、どのアカウントのパスワードかを伝える（画面には出さない）。 */}
          <input type="text" autoComplete="username" value={loginNameOf(user)} readOnly hidden />
          {field('current', '現在のパスワード', current, setCurrent, 'current-password')}
          {field('new', `新しいパスワード（${PASSWORD_MIN}文字以上）`, next, setNext, 'new-password')}
          {field('confirm', '新しいパスワード（確認）', confirm, setConfirm, 'new-password')}
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#aaa', fontSize: 12 }}>
            <input type="checkbox" checked={show} onChange={e => setShow(e.target.checked)} />パスワードを表示する
          </label>
          <button data-testid="setting-password-save" type="submit" disabled={saving}
            style={{ padding: '10px 0', borderRadius: 6, border: '1px solid #444', backgroundColor: saving ? '#26262f' : '#007bff', color: saving ? '#777' : '#fff', fontSize: 13, fontWeight: 'bold' }}>
            {saving ? '...' : 'パスワードを変更'}
          </button>
          <p style={note}>変更すると、ほかの端末ではログインし直しが必要になります。忘れると自分では再設定できません。忘れないように控えておいてください。</p>
        </form>
      )}
      {message && <p data-testid="setting-password-message" role="status" style={{ ...note, color: message.ok ? '#8fe08f' : '#ff9b9b' }}>{message.text}</p>}
    </div>
  );
}
