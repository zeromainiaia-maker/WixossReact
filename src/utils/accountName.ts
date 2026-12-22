// ログイン用のユーザーネーム（登録時のまま変わらない）と、画面に出すプレイヤー名（ゲーム設定で変えられる）。
//   ログインは「ユーザーネーム → 架空のメールアドレス」で行う＝プレイヤー名（`user_metadata.username`）を変えてもログインには影響しない。
//   ⚠認証側がメールアドレスを小文字に揃えるので、メールアドレスから元のユーザーネームには戻せない
//     ⇒ 名前を変えるときに、ログイン用の名前を `user_metadata.login_name` へ残す。
import type { User } from '@supabase/supabase-js';

export const toFakeEmail = (username: string): string => {
  const bytes = new TextEncoder().encode(username.trim());
  const binary = Array.from(bytes, b => String.fromCharCode(b)).join('');
  const base64 = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
  return `${base64}@wixoss.game`;
};

type Account = Pick<User, 'email' | 'user_metadata'>;

/** 画面に出すプレイヤー名。 */
export const playerNameOf = (user: Account): string => user.user_metadata?.username ?? user.email ?? 'プレイヤー';

/** ログイン用のユーザーネーム（一度も名前を変えていなければプレイヤー名と同じ）。 */
export const loginNameOf = (user: Account): string => user.user_metadata?.login_name ?? playerNameOf(user);

/** プレイヤー名を変えるときに `updateUser` へ渡す中身。 */
export const renameData = (user: Account, name: string) => ({ username: name, login_name: loginNameOf(user) });

export const PLAYER_NAME_MAX = 20;

/** 入力されたプレイヤー名を整える（改行・見えない文字を除き、前後の空白を落とす）。空・長すぎは null。 */
export function normalizePlayerName(input: string): string | null {
  const name = input.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').trim();
  return name && [...name].length <= PLAYER_NAME_MAX ? name : null;
}

export const PASSWORD_MIN = 6;
/** 認証側が受け付ける上限（バイト数）。 */
const PASSWORD_MAX_BYTES = 72;

/** パスワードの変更で、送る前に分かる問題（無ければ null）。 */
export function passwordChangeProblem(current: string, next: string, confirm: string): string | null {
  if (!current) return '現在のパスワードを入力してください。';
  if (next.length < PASSWORD_MIN) return `新しいパスワードは${PASSWORD_MIN}文字以上で入力してください。`;
  if (new TextEncoder().encode(next).length > PASSWORD_MAX_BYTES) return '新しいパスワードが長すぎます。';
  if (next !== confirm) return '新しいパスワードと確認の入力が違います。';
  if (next === current) return '現在と違うパスワードを入力してください。';
  return null;
}
