// Stage3 骨組み①：battle_states への I/O を1点に集約する永続化チョークポイント。
//
// 現状 BattleScreen.tsx には `supabase.from('battle_states').update(update).eq('room_id', roomId)`
// が114箇所インライン散在している。純粋バトルコントローラ（reduceBattle）が計算した
// パッチ（Partial<BattleStateRow>）を、この1関数経由でのみ DB へ書き込む形へ寄せることで、
// 「状態遷移の計算（純粋）」と「永続化（副作用）」を分離する seam を作る。
//
// ⚠移行はインクリメンタル：既存のインライン書き込みを1箇所ずつ commit() へ置換していく。
//   置換は挙動同値（同じ update を同じ where で書くだけ）なので型検査で安全に進められる。
import { useCallback } from 'react';
import { supabase } from '../../../supabaseClient';
import type { BattleStateRow } from '../../../types';

/** supabase のエラー形（.message を保持）。 */
type DbError = { message: string; code?: string } | null;

/** battle_states への読み書きを roomId 固定で集約するハンドル。 */
export interface BattlePersist {
  /** パッチを1回で書き込む（純粋 reducer の出力をそのまま渡す）。 */
  /**
   * ⚠🆕§5.1 `V-247`＝**書き込んだ行の `updated_at` を返す**（DB のトリガーで更新のたびに進む）。
   *   CPU の起動が「自分の書き込みの通知が届いたか」を判定するのに使う（`BattleScreen` の `runCpuTurn`）。
   */
  commit: (patch: Partial<BattleStateRow>) => PromiseLike<{ error: DbError; data?: { updated_at: string }[] | null }>;
  /** 最新の盤面を取得する（初期ロード・再同期用）。 */
  fetchState: () => PromiseLike<{ data: BattleStateRow | null; error: DbError }>;
  /** 対戦を破棄する（退出・リセット用）。 */
  remove: () => PromiseLike<{ error: DbError }>;
}

/** roomId に束ねた battle_states 永続化チョークポイント。 */
export function useBattlePersist(roomId: string): BattlePersist {
  const commit = useCallback(
    (patch: Partial<BattleStateRow>) =>
      supabase.from('battle_states').update(patch).eq('room_id', roomId).select('updated_at'),
    [roomId],
  );
  const fetchState = useCallback(
    () =>
      supabase
        .from('battle_states')
        .select('*')
        .eq('room_id', roomId)
        .single() as unknown as PromiseLike<{ data: BattleStateRow | null; error: DbError }>,
    [roomId],
  );
  const remove = useCallback(
    () => supabase.from('battle_states').delete().eq('room_id', roomId),
    [roomId],
  );
  return { commit, fetchState, remove };
}
