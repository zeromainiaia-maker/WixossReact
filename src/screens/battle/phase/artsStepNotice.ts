import type { BattleStateRow } from '../../../types';

/**
 * 🆕2026-12-29（ユーザー要望）＝**相手のターンの自分のアーツステップ**（`ATTACK_ARTS_OP`）か。
 * 真の間だけ `ArtsStepNoticeModal` を置く＝ステップに入るたびに1回お知らせが出る。
 * 純関数（golden で直接検査する）。
 */
export function isMyResponseArtsStep(
  bs: Pick<BattleStateRow, 'global_phase' | 'turn_phase' | 'active_user_id' | 'host_id' | 'guest_id'>, myId: string,
): boolean {
  return bs.global_phase === 'PLAYING' && bs.turn_phase === 'ATTACK_ARTS_OP'
    && (bs.host_id === myId || bs.guest_id === myId) && !!bs.active_user_id && bs.active_user_id !== myId;
}
