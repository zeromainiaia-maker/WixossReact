import { keepSourceTurnLongGrants } from '../../../engine/sourceTurnSpan';
import type { PlayerState } from '../../../types';

/** 次の相手ターン終了時（＝このプレイヤーの次ターン開始時）までの状態をクリアする。 */
/** 「次のあなたのターンまで」の印が付いた記録は残す（掛けた側のターンが始まるときに `reduceBattle` が消す・§5.3 `O-611`）。 */
export function clearUntilOppTurnEffects(state: PlayerState): PlayerState {
  return {
    ...state,
    prevent_defeat_until_opp_turn: undefined, // §5.3 `O-555`(a)（次の対戦相手のターン終了時まで敗北しない）
    ...keepSourceTurnLongGrants(state),
    guard_alt_hand_until_opp_turn: undefined,
    opp_cost_up_until_opp_turn: undefined,
    prevent_refresh_until_opp_turn: undefined,
    base_level_overrides_until_opp_turn: undefined, // §5.3 `O-296`（次の対戦相手のターン終了時まで基本レベルはNになる）
    signi_extra_colors_until_opp_turn: undefined, // §5.3 `O-320`（追加で宣言した色を得る）
  };
}
