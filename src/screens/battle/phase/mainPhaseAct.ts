/**
 * 🆕**「このメインフェイズに行動したか」**（2026-12-20 ユーザー要望＝バグ報告 `03fb4933`
 * 「行動をしないままアタックフェイズに入ろうとした時にポップアップを出す」）。
 *
 * 🔑**自分が始めた行動の書き込みにだけ印を付ける**（`actions_done` に `MAIN_PHASE_ACT`＝ターンの変わり目で消える）。
 *   召喚・リムーブ・スペル・アーツ・キー／ピース・アシストグロウ・【起】の実行関数が書く盤面を `markMainPhaseAct` に通す。
 * ⚠**「メインフェイズ開始時」のトリガーの解決やルール処理の書き込みには付けない**＝自動で起きたことは行動ではない。
 * 🔑盤面に持つので、リロードしても「何手目に戻る」で戻しても正しい。
 */
import type { BattleStateRow } from '../../../types';

export const MAIN_PHASE_ACT_MARK = 'MAIN_PHASE_ACT';

/** 自分のメインフェイズの行動が書く盤面に印を付ける（それ以外のフェイズ・相手のターン・自分の盤面を書かない更新はそのまま）。 */
export function markMainPhaseAct(
  patch: Partial<BattleStateRow>,
  bs: Pick<BattleStateRow, 'turn_phase' | 'active_user_id' | 'host_id'>,
  userId: string,
): Partial<BattleStateRow> {
  if (bs.turn_phase !== 'MAIN' || bs.active_user_id !== userId) return patch;
  const key = bs.host_id === userId ? 'host_state' : 'guest_state';
  const state = patch[key];
  if (!state || state.actions_done?.includes(MAIN_PHASE_ACT_MARK)) return patch;
  return { ...patch, [key]: { ...state, actions_done: [...(state.actions_done ?? []), MAIN_PHASE_ACT_MARK] } };
}

/** アタックフェイズへ進む前に確認を出すか（＝メインフェイズに何もしていない）。 */
export const needsMainPhaseSkipConfirm = (turnPhase: string, actionsDone: readonly string[] | undefined): boolean =>
  turnPhase === 'MAIN' && !(actionsDone ?? []).includes(MAIN_PHASE_ACT_MARK);
