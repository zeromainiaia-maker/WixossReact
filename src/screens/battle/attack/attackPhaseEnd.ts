import type { BattleStateRow } from '../../../types';

/**
 * 「このアタックフェイズを終了する」（`WX10-026`③）の進め方（2027-01-03）。
 *
 * 効果はターンプレイヤーに `attack_phase_ended_this_turn` を立てるだけ。効果・スタックが片付いたら、
 * 残りのステップを飛ばして**最後のステップ（`ATTACK_LRIG`）へ送り**、そこから通常のフェイズ進行で出る。
 * ⇒ 「アタックフェイズ終了時」の誘発・「アタックフェイズの間」の後始末・追加のアタックフェイズの消化は、いつもの1か所がそのまま行う。
 *
 * - `toLastStep`＝`ATTACK_LRIG` へ送る
 * - `advance`＝`ATTACK_LRIG` に居る＝ターンプレイヤーがフェイズを進める（CPU は `cpuTurn` がアタックせずに進む）
 */
export function attackPhaseEndStep(bs: BattleStateRow): 'toLastStep' | 'advance' | null {
  if (bs.global_phase !== 'PLAYING') return null;
  const sides = [bs.host_state, bs.guest_state];
  const turnPlayer = bs.active_user_id === bs.host_id ? bs.host_state : bs.guest_state;
  if (!turnPlayer.attack_phase_ended_this_turn) return null;
  if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return null;
  // 処理中のクラッシュ・バトル・ルリグのアタックは済ませてから
  if (sides.some(s => s.field.check || s.field.lrig_attacked || s.pending_crashed_cards?.length || s.pending_signi_battle || s.pending_lrig_attack)) return null;
  if (bs.turn_phase === 'ATTACK_LRIG') return 'advance';
  return bs.turn_phase === 'ATTACK_ARTS' || bs.turn_phase === 'ATTACK_ARTS_OP' || bs.turn_phase === 'ATTACK_SIGNI' ? 'toLastStep' : null;
}
