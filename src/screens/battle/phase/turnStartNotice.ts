import type { BattleStateRow } from '../../../types';

/** ターンの切り替わりを見分けるのに要る分だけ（`turn` は対戦前なら 0）。 */
export interface TurnMark { turn: number; mine: boolean }

export function turnMarkOf(bs: Pick<BattleStateRow, 'global_phase' | 'turn_count' | 'active_user_id'> | null | undefined, userId: string): TurnMark | null {
  if (!bs) return null;
  return { turn: bs.global_phase === 'SETUP' ? 0 : bs.turn_count, mine: bs.active_user_id === userId };
}

/**
 * 「ターン開始」を流すか。
 * ターンが進んだときだけ＝画面を開いた直後（`prev` が null）と、手を戻したとき（ターン数が減る・同じ）は流さない。
 */
export function announcesTurnStart(prev: TurnMark | null, next: TurnMark | null): boolean {
  return !!prev && !!next && next.turn > prev.turn;
}
