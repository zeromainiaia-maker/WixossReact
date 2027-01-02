import type { PlayerState } from '../../../types';

/**
 * 🆕2026-12-30（ユーザー要望）＝**エンドフェイズに処理するものが何も無ければ、ボタンを待たずにターンを終える。**
 *
 * - `__TURN_END__`＝「ターン終了時」の【自】を集め終えた印。
 * - `__TURN_END_ON_ENTRY__`＝エンドフェイズに入った時点で集めた回の印。①（予約）を解決したら END に留まり「ターン終了」を待つ。
 * - `__TURN_END_IDLE__`＝集めたが【自】が1つも無かった印。①でも何も起きなければそのままターンを終える。
 */
export const TURN_END_COLLECTED = '__TURN_END__';
export const TURN_END_ON_ENTRY = '__TURN_END_ON_ENTRY__';
export const TURN_END_IDLE = '__TURN_END_IDLE__';

/** 画面が自動でエンドフェイズを進める場面か（スタックが空のとき）。①を解決して留まっている回だけボタンを待つ。 */
export function endPhaseAutoAdvances(my: PlayerState): boolean {
  return !(my.actions_done?.includes(TURN_END_ON_ENTRY) && my.end_turn_effects_resolved);
}

/** ①の予約の解決で盤面が動いたか（置き場のどれかが変わったか）。 */
export function turnEndStepOneMoved(before: PlayerState, after: PlayerState): boolean {
  const zones = (s: PlayerState) => JSON.stringify([s.hand, s.deck, s.trash, s.energy, s.life_cloth, s.lrig_deck, s.lrig_trash, s.excluded ?? [],
    s.field.signi, s.field.cheer ?? null, s.field.beat_zone ?? [], s.field.facedown_signi ?? []]);
  return zones(before) !== zones(after);
}
