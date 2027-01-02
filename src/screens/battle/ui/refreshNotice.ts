import type { PlayerState } from '../../../types';
import { refreshForcesTurnEnd } from '../phase/refreshTurnEnd';

/** 画面のお知らせの種類（`null`＝出さない）。 */
export type RefreshNoticeKind = 'refresh' | 'secondTurnEnd';

/**
 * 🆕2026-12-08（ユーザー要望）＝**リフレッシュが起きたプレイヤーにお知らせを出す**か。
 * - 自分の `refresh_count_game`（リセットしない回数）が前に見た盤面より増えたら出す。
 *   ⚠ターンの回数（`refresh_count_this_turn`）では見ない＝ドローフェイズのリフレッシュは「0 に戻してから +1」で
 *   前のターンの値より小さくなりうる。
 * - **ターンプレイヤーのこのターン2回目**なら「エンドフェイズに移行します」の文言（`secondTurnEnd`）。
 *   ⚠ターンが同じ書き込みで相手へ移ることがある（スタック解決の強制終了）＝ターンプレイヤーは**前の盤面**の手番で決める。
 * 純関数（golden で直接検査する）。
 */
export function refreshNoticeOf(
  prev: { state: PlayerState; activeUserId: string | null } | null,
  cur: PlayerState, myId: string,
): RefreshNoticeKind | null {
  if (!prev) return null;
  const before = prev.state.refresh_count_game ?? 0;
  const after = cur.refresh_count_game ?? 0;
  if (after <= before) return null;
  if (prev.activeUserId === myId && refreshForcesTurnEnd(cur)) return 'secondTurnEnd';
  return 'refresh';
}

export const REFRESH_NOTICE_TEXT: Record<RefreshNoticeKind, string> = {
  refresh: 'リフレッシュが起きました',
  secondTurnEnd: '２回目のリフレッシュが起きました。エンドフェイズに移行します',
};
