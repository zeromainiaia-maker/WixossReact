import type { BattleStateRow } from '../../../types';

/**
 * 🆕2026-12-26＝**スタックの先頭を解決する画面はどちらか1つだけ**（対人戦）。
 * 🔴旧＝「ターンプレイヤー、または先頭の効果の持ち主」＝相手のターンの【ライフバースト】などで**両方の画面が同時に解決**していた
 *   （ログが二重・乱数を使う効果は後から書いた側の盤面で上書き・持ち主だけに見えるはずのログがターンプレイヤーにも出る）。
 * 持ち主を優先する。相手のチェックゾーンにカードがある間（バースト処理待ち）は動けないので、その場合だけターンプレイヤーに回す。
 */
export function stackResolverId(bs: Pick<BattleStateRow, 'effect_stack' | 'active_user_id' | 'host_id' | 'guest_id' | 'host_state' | 'guest_state'>): string | null {
  const owner = bs.effect_stack?.queue[0]?.playerId;
  const free = (id: string | null | undefined): id is string => {
    if (!id) return false;
    const op = id === bs.host_id ? bs.guest_state : bs.host_state;
    // §5.3 `O-613`＝相手が使うと宣言した後（`burst_declared`）は、止める側の処理を先に解決する。
    return !op.field?.check || !!op.burst_declared;
  };
  return free(owner) ? owner : free(bs.active_user_id) ? bs.active_user_id : null;
}
