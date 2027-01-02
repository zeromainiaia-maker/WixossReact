import type { PlayerState } from '../../../types';

/** 予約された効果のうち、設置した本人が失うもの（枚数・`Infinity`＝すべて）。 */
interface SelfLoss { hand: number; energy: number; life: number }

/** 予約の中身から、必ず起きる「自分の手札・エナ・ライフクロスを失う」分を足す（選択・条件つきの中は数えない）。 */
function addLoss(action: unknown, loss: SelfLoss): void {
  const a = action as {
    type?: string; id?: string; steps?: unknown[]; target?: { type?: string; owner?: string; count?: unknown };
    trashAllScope?: { owner?: string; zones?: string[] };
  } | undefined;
  if (a?.type === 'SEQUENCE') { a.steps?.forEach(s => addLoss(s, loss)); return; }
  if (a?.type === 'TRASH' && a.target?.owner === 'self') {
    const n = a.target.count === 'ALL' ? Infinity : typeof a.target.count === 'number' ? a.target.count : 1;
    if (a.target.type === 'HAND_CARD') loss.hand += n;
    else if (a.target.type === 'ENERGY_CARD') loss.energy += n;
    else if (a.target.type === 'LIFE_CLOTH_CARD') loss.life += n;
  } else if (a?.type === 'STUB' && a.trashAllScope?.owner === 'self') {
    if (a.trashAllScope.zones?.includes('hand')) loss.hand = Infinity;
    if (a.trashAllScope.zones?.includes('energy')) loss.energy = Infinity;
  }
}

/** このターン中に必ず失う分（無ければ null）。 */
function pendingSelfLossOf(st: PlayerState): SelfLoss | null {
  const delayed = st.delayed_triggers ?? [], atEnd = st.pending_own_turn_end_effects ?? [];
  if (delayed.length === 0 && atEnd.length === 0) return null;
  const loss: SelfLoss = { hand: 0, energy: 0, life: 0 };
  for (const dt of delayed) {
    const timing = dt.trigger?.timing;
    if (dt.duration === 'THIS_TURN' && (timing === 'ON_ATTACK_PHASE_START' || timing === 'ON_TURN_END')) addLoss(dt.effect, loss);
  }
  for (const p of atEnd) addLoss(p.action, loss);
  return loss.hand === 0 && loss.energy === 0 && loss.life === 0 ? null : loss;
}

/**
 * 「引いて、残った手札はこのターン中に捨てる」手か。得かどうかは何を引くかで決まるので、探索は引きを何通りか試す（`cpuSearch.ts`）。
 */
export function isDrawThenDiscard(before: PlayerState, after: PlayerState): boolean {
  return after.hand.length > before.hand.length && (pendingSelfLossOf(after)?.hand ?? 0) > (pendingSelfLossOf(before)?.hand ?? 0);
}

/**
 * 🆕2026-12-28（CPU観戦の報告 c72bd49a「デメリットが大きい3ドローを使っている」）＝
 * **このターン中に必ず失うことが決まっている手札・エナ・ライフクロスを、もう失ったものとした盤面**（先読みの採点用）。
 * 🔴旧＝「カードを３枚引く。次のあなたのアタックフェイズ開始時、手札をすべて捨てる」（`WX11-003`）を、手札が3枚増えるだけと読んでいた。
 * 失う前に場へ出した札・コストに使った札は盤面に残るので、「引いてすぐ使う」得はそのまま点になる。
 */
export function withPendingSelfLoss(st: PlayerState, isGuard: (id: string) => boolean): PlayerState {
  const loss = pendingSelfLossOf(st);
  if (!loss) return st;
  // 捨てる札は自分で選ぶ＝【ガード】は最後まで残す。
  const hand = [...st.hand].sort((a, b) => Number(isGuard(b)) - Number(isGuard(a)));
  const left = <T,>(xs: readonly T[], n: number): T[] => xs.slice(0, Math.max(0, xs.length - n));
  return { ...st, hand: left(hand, loss.hand), energy: left(st.energy, loss.energy), life_cloth: left(st.life_cloth, loss.life) };
}
