import type { BattleStateRow } from '../../../types';
import { refreshForcesTurnEnd } from './refreshTurnEnd';

/**
 * 🆕2026-12-30（ユーザー要望）＝**アップフェイズ・ドローフェイズに処理するものが何も無ければ、ボタンを待たずに次へ進む。**
 *
 * - アップフェイズ＝ルリグのアップ条件（《無》や手札を払う確認）があるときだけ待つ。
 * - ドローフェイズ＝このフェイズで効果を1つでも処理した回（`handled`）は、結果を見られるように待つ（エンドフェイズと同じ扱い）。
 *   このターン2回目のリフレッシュが起きていたら進めない＝ターンを終える処理が先。
 * ⚠呼ぶ側は手番の人の画面だけ（CPU・ヘッドレスは `cpuTurn` が自分で進める）。
 */
export function startPhaseAutoAdvances(bs: BattleStateRow, handled: boolean): boolean {
  if (bs.global_phase !== 'PLAYING') return false;
  if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return false;
  const [h, g] = [bs.host_state, bs.guest_state];
  if (!h || !g || h.field.check || g.field.check) return false;
  const active = bs.active_user_id === bs.host_id ? h : g;
  if (bs.turn_phase === 'UP') return !active.lrig_upkeep_condition;
  return bs.turn_phase === 'DRAW' && !handled && !refreshForcesTurnEnd(active);
}
