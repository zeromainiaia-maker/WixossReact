import type { PlayerState } from '../types';

/**
 * 🆕§5.3 `O-555`(a)（2026-12-01）＝「このターン、あなたはゲームに敗北しない」の判定を1本にする。
 *
 * - `prevent_defeat`＝このターン／`prevent_defeat_until_opp_turn`＝次の対戦相手のターン終了時まで
 *   （`clearUntilOppTurnEffects` が自分の次のターン開始時に消す）。
 * - 値が `'lrig'` なら「対戦相手の**ルリグからのダメージ**によって」だけ（`WX26-P1-004`・`WX25-P3-049`）。
 * 🔴**判定で消費しない**＝原文はどれも「このターン」（1回きりの文は live に0件）。旧＝最初の敗北を1回止めると印を消していた。
 *
 * `cause`＝敗北の原因。`'lrig'`＝ルリグのアタック／ルリグが発生源の効果のダメージ、`'signi'`＝シグニのアタック、
 * `'effect'`＝それ以外の効果（「ゲームに敗北する」を含む）。
 */
export type DefeatCause = 'lrig' | 'signi' | 'effect';

export function isDefeatPrevented(state: PlayerState, cause: DefeatCause): boolean {
  const scopes = [state.prevent_defeat, state.prevent_defeat_until_opp_turn];
  return scopes.some(v => v === true || (v === 'lrig' && cause === 'lrig'));
}
