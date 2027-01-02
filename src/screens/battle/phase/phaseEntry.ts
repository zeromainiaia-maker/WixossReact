import type { CardData, PlayerState, TurnPhase } from '../../../types';
import { divertRestrictedEnergyPlacements } from '../../../engine/effectEngine';
import { recordEnergyPlacements } from '../../../engine/energyPlacement';
import { resolveSecondMainFacedownReturns } from '../../../engine/facedownSigni';
import type { CardEffect } from '../../../types/effects';
import type { StackEntry } from '../../../types';
import { generateUUID } from '../battleUtils';
import { clearEnergyPhaseEndScopedState } from './turnScopedState';

/**
 * 🆕2026-10-21＝**フェイズに入るときの「このゲームの間」の処理**（ターンプレイヤーの state だけを書く）。
 * 人間の `phaseAdvance`（遷移の地点）と CPU の `cpuTurn`（そのフェイズを初めて処理する地点）が同じ1本を呼ぶ。
 *
 * 🔴旧＝`phaseAdvance` にだけ書かれており、**CPU のターンでは5つとも一度も起きなかった**
 *   （グロウフェイズ開始のリミット＋・相手が予約したリミット修正・メインフェイズ開始ドロー・エナフェイズ開始ドロー／エナチャージ）。
 * ⚠判定は**遷移先**のフェイズ（§6.4 O-3＝飛ばされたフェイズの開始時処理は走らない）。
 * ⚠ログの文言は旧 `phaseAdvance` と同じ。
 */
/** エナへ置く処理の「代わりにトラッシュ」（`WXK09-037-E3`）を掛けるための相手の盤面。 */
export interface PhaseEntryRestrict { opponent: PlayerState; effectsMap: Map<string, CardEffect[]>; cardMap: Map<string, CardData> }
export function applyPhaseEntryState(state: PlayerState, entering: TurnPhase, restrict?: PhaseEntryRestrict): { state: PlayerState; logs: string[] } {
  let s = entering === 'GROW' || entering === 'MAIN' ? clearEnergyPhaseEndScopedState(state) : state;
  const logs: string[] = [];
  // →GROW（グロウフェイズ開始時）: game_grow_phase_limit_plus で game_lrig_limit_bonus を累積
  if (entering === 'GROW' && (s.game_grow_phase_limit_plus ?? 0) > 0) {
    const glp = s.game_grow_phase_limit_plus!;
    s = { ...s, game_lrig_limit_bonus: (s.game_lrig_limit_bonus ?? 0) + glp };
    logs.push(`グロウフェイズ開始：リミット+${glp}（このゲーム・累積${s.game_lrig_limit_bonus}）`);
  }
  // →MAIN 移行時: pending_lrig_limit_mod を「メインフェイズの間」のリミット修正へ（OPP_MAIN_PHASE_LIMIT_DOWN）。
  // 🆕2026-12-05 `O-588`（ユーザー裁定＝読みA）＝**メインフェイズの終わりで切れる**。🔴旧＝`lrig_limit_mod`（ターン終了まで）へ移していた。
  if (entering === 'MAIN' && s.pending_lrig_limit_mod !== undefined) {
    s = { ...s, lrig_limit_mod_main_phase: (s.lrig_limit_mod_main_phase ?? 0) + s.pending_lrig_limit_mod, pending_lrig_limit_mod: undefined };
  }
  // →MAIN（メインフェイズ開始時）: game_main_draw（手札5枚以下ならドロー）
  if (entering === 'MAIN' && s.game_main_draw && s.hand.length <= 5 && s.deck.length > 0) {
    s = { ...s, deck: s.deck.slice(1), hand: [...s.hand, s.deck[0]] };
    logs.push('メインフェイズ開始ドロー（このゲーム）');
  }
  // →ENERGY（エナフェイズ開始時）: game_energy_phase_draw
  if (entering === 'ENERGY' && s.game_energy_phase_draw && s.deck.length > 0) {
    s = { ...s, deck: s.deck.slice(1), hand: [...s.hand, s.deck[0]] };
    logs.push('エナフェイズ開始ドロー（このゲーム）');
  }
  // →ENERGY: game_energy_phase_charge（`WX25-P2-007-E1`）＝デッキの上をエナゾーンへ（台帳へ `cause:'rule'`）
  const enaChargeN = s.game_energy_phase_charge ?? 0;
  if (entering === 'ENERGY' && enaChargeN > 0 && s.deck.length > 0) {
    const charged = s.deck.slice(0, enaChargeN);
    const beforeCharge = s;
    s = recordEnergyPlacements({ ...s, deck: s.deck.slice(charged.length), energy: [...s.energy, ...charged] }, charged, 'rule');
    if (restrict) s = divertRestrictedEnergyPlacements(beforeCharge, s, restrict.opponent, restrict.effectsMap, restrict.cardMap).state;
    logs.push(`エナフェイズ開始【エナチャージ${charged.length}】（このゲーム）`);
  }
  return { state: s, logs };
}

/**
 * 🆕2026-10-21＝**メインフェイズ開始時の「次の次のあなたのメインフェイズ開始時」の裏向き復帰**（§5.3 `O-299`・`WXDi-P00-038-E1`）。
 * 人間の `phaseAdvance` と CPU の `cpuTurn` が同じ1本を呼ぶ（旧＝人間の進行にしか無く、CPU のターンでは予約が減らず表向きにならなかった）。
 * ⚠**表向きになった分だけ**「対戦相手は手札を2枚捨てる」をスタックに積む（直接 state を書くと選択と【自】の誘発を飛ばす）。
 */
export function resolveMainEntryFacedown(state: PlayerState, playerId: string): { state: PlayerState; logs: string[]; entries: StackEntry[] } {
  const r = resolveSecondMainFacedownReturns(state);
  const logs = r.flipped.length > 0 ? [`裏向きシグニ${r.flipped.length}体を表向きにした`] : [];
  const entries: StackEntry[] = r.discard > 0 ? [{
    id: generateUUID(),
    playerId,
    cardNum: r.flipped[0] ?? 'WXDi-P00-038',
    effectId: 'WXDi-P00-038-E1-FLIP',
    label: '裏向きから戻ったシグニの効果（対戦相手は手札を2枚捨てる）',
    effect: {
      effectId: 'WXDi-P00-038-E1-FLIP', effectType: 'AUTO', timing: ['ON_MAIN_PHASE_START'],
      action: { type: 'TRASH', target: { type: 'HAND_CARD', owner: 'opponent', count: r.discard } },
      duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
    } as CardEffect,
  }] : [];
  return { state: r.state, logs, entries };
}
