import { defenseArtsGain, hasIncomingThreat, listCpuArts } from './cpuArts';
import { evaluateBoard, type LookaheadCtx } from './cpuLookahead';
import { applyCpuMoveSim, cpuArtsInput, listCpuResonas, type CpuMove, type CpuMoveCtx } from './cpuMoves';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';

/**
 * 🆕2027-01-02（`O-631`）＝**相手のアーツステップで出すレゾナ**を1体選ぶ（出さないなら `null`）。
 *
 * 《アタックフェイズアイコン》だけのレゾナ（プルート・クマムス・エリスほか）の【出】は「それはアタックできない」＝**守りの札**。
 * 採点は応答窓のアーツ（`defenseArtsGain`）と同じ材料＝このアタックフェイズに通るクラッシュをライフと同じ重みで数える。
 * - 実害が出る見込みが無ければ出さない（アーツと同じ足切り）。
 * - 使えるアーツのほうが得なら `null`＝アーツに先を譲る（素材のエナを先に減らさない）。
 */
export function pickCpuResponseResona(ctx: CpuMoveCtx): Extract<CpuMove, { kind: 'resona' }> | null {
  const moves = listCpuResonas(ctx, 'ATTACK_ARTS_OP');
  if (moves.length === 0) return null;
  const policy = ctx.policy ?? ctx.lookahead.policy ?? DEFAULT_CPU_POLICY;
  const lctx: LookaheadCtx = {
    ...ctx.lookahead, turnPhase: 'ATTACK_ARTS_OP', isCpuTurn: false, expireTurnPowerMods: true,
    policy: { ...policy, boardWeights: { ...policy.boardWeights, turnDamage: policy.boardWeights.life } },
  };
  if (!hasIncomingThreat(ctx.actor, ctx.opponent, lctx)) return null;
  const before = evaluateBoard(ctx.actor, ctx.opponent, lctx);
  let best: { move: Extract<CpuMove, { kind: 'resona' }>; gain: number } | null = null;
  for (const move of moves) {
    const after = applyCpuMoveSim({ ...ctx, lookahead: lctx }, move);
    if (!after) continue;
    const gain = evaluateBoard(after.cpu, after.opp, lctx) - before;
    if (gain > 0 && (!best || gain > best.gain)) best = { move, gain };
  }
  if (!best) return null;
  const artsIn = cpuArtsInput(ctx, 'ATTACK_ARTS_OP');
  for (const cand of listCpuArts(artsIn, false)) {
    if ((defenseArtsGain(artsIn, cand) ?? 0) > best.gain) return null;
  }
  return best.move;
}
