import type { PlayerState } from '../../../types';
import { countBarrierTokens, LRIG_BARRIER_CARD, SIGNI_BARRIER_CARD } from '../../../engine/execUtils';
import { zoneCanStillAttack } from '../attack/crashLanes';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { applyCpuMoveSim, listCpuMoves, CPU_SIM_APPLICABLE_KINDS, type CpuMove, type CpuMoveCtx } from './cpuMoves';

/**
 * 🆕2026-12-29（CPU観戦の報告 2f19a33f）＝**自分のアーツステップで「このターンに勝てる手順」を探す**（`CpuPolicy.winSearch`）。
 *
 * 🔴なぜ要るか＝採点の `lethalValue` は「いまの盤面で通るアタック」だけを数え、アタック時の【自】を順に解かない。
 *   報告の盤面＝アーツ2枚でエナを7枚以下にすれば《幻竜姫　スヴァローグ》の「アタックしたとき」が働いて勝てたが、
 *   1枚目のアーツは「シグニが1体ダウンする損」にしか見えず使わなかった。
 * ■ 形＝アーツ・【起】を最大2手 → 残りのシグニを全部の順番でアタックさせ（アタック時の【自】も解く）、ライフ0の相手に1回通れば勝ち。
 * ■ 🔑勝てると言うのは**シグニのアタックだけで決まるとき**（ルリグのアタックは、相手の手札が0枚＝ガードされないときだけ数える）。
 * ⚠見ないもの＝相手のライフバースト・防御のアーツ（非公開）。身を守る印・バリアがある相手には言わない（`shielded`）。
 */

/** 途中の解決の回数の上限（決定論のため時間では切らない）。 */
const NODE_CAP = 600;
/** 勝てる盤面に足す点（対象・選択肢の比較で他の得に負けない大きさ）。 */
export const WIN_GOAL_VALUE = 60000;

interface Budget { left: number; memo: Map<string, boolean> }

const shielded = (opp: PlayerState): boolean =>
  !!opp.negate_opp_attacks?.length || !!opp.prevent_next_damage || !!opp.prevent_next_damage_reservations?.length
  || !!opp.prevent_damage_windows?.length || !!opp.life_crash_replacements?.length
  || countBarrierTokens(opp.field.free_zone, SIGNI_BARRIER_CARD) + countBarrierTokens(opp.field.free_zone, LRIG_BARRIER_CARD) > 0;

/** このあとアタックできる回数の見込み（足りなければ探さない＝安い足切り）。 */
const attackersLeft = (cpu: PlayerState, opp: PlayerState): number =>
  [0, 1, 2].filter(zi => cpu.field.signi[zi]?.length && zoneCanStillAttack(cpu, zi)).length
  + (cpu.field.lrig.length > 0 && !cpu.field.lrig_down && !cpu.field.lrig_frozen && opp.hand.length === 0 ? 1 : 0);

const at = (ctx: CpuMoveCtx, cpu: PlayerState, opp: PlayerState, goal?: (c: PlayerState, o: PlayerState) => number): CpuMoveCtx =>
  ({ ...ctx, actor: cpu, opponent: opp, lookahead: { ...ctx.lookahead, goal } });

/** 残りのアタックだけで勝てるか（全部の順番を試す）。 */
function attacksWin(ctx: CpuMoveCtx, cpu: PlayerState, opp: PlayerState, b: Budget): boolean {
  if (attackersLeft(cpu, opp) <= opp.life_cloth.length) return false;
  const c = at(ctx, cpu, opp);
  for (const m of listCpuMoves(c, 'ATTACK_SIGNI', { pendingSpell: false })) {
    if (m.kind !== 'signiAttack' || b.left-- <= 0) continue;
    // アタック時の【自】の対象は「そのアタックと残りのアタックで勝てるか」で選ぶ（本番の応答も同じ＝`cpuAttackWinGoal`）。
    const r = applyCpuMoveSim(at(ctx, cpu, opp, attackGoal(ctx, m.zone, b)), m);
    if (r && (r.won || attacksWin(ctx, r.cpu, r.opp, b))) return true;
  }
  return opp.hand.length === 0 && opp.life_cloth.length === 0
    && listCpuMoves(c, 'ATTACK_LRIG', { pendingSpell: false }).some(m => m.kind === 'lrigAttack');
}

/** アタック中のシグニ（`zone`）の【自】を解決した盤面から、そのアタックと残りのアタックで勝てるか。 */
const attackGoal = (ctx: CpuMoveCtx, zone: number, b: Budget) => (cpu: PlayerState, opp: PlayerState): number => {
  const open = !opp.field.signi[2 - zone]?.length;
  if (open && opp.life_cloth.length === 0) return WIN_GOAL_VALUE;
  const next = open ? { ...opp, life_cloth: opp.life_cloth.slice(0, -1), energy: [...opp.energy, opp.life_cloth.at(-1)!] } : opp;
  return attacksWin(ctx, cpu, next, b) ? WIN_GOAL_VALUE : 0;
};

/** 自分のシグニのアタック時の【自】の対象選び（`sourceId`＝アタックしたシグニ）。 */
export function cpuAttackWinGoal(ctx: CpuMoveCtx, sourceId: string | undefined): ((cpu: PlayerState, opp: PlayerState) => number) | undefined {
  const zone = ctx.actor.field.signi.findIndex(z => z?.at(-1) === sourceId);
  return zone < 0 || (ctx.lookahead.policy ?? DEFAULT_CPU_POLICY).winSearch <= 0 || shielded(ctx.opponent) ? undefined
    : attackGoal(ctx, zone, { left: NODE_CAP, memo: new Map() });
}

function stepMoves(ctx: CpuMoveCtx): CpuMove[] {
  return listCpuMoves(ctx, 'ATTACK_ARTS', { pendingSpell: false }).filter(m => CPU_SIM_APPLICABLE_KINDS.has(m.kind));
}

function canWin(ctx: CpuMoveCtx, cpu: PlayerState, opp: PlayerState, depth: number, b: Budget): boolean {
  if (shielded(opp) || attackersLeft(cpu, opp) <= opp.life_cloth.length) return false;
  const key = JSON.stringify([depth, cpu.field, cpu.energy, cpu.lrig_deck, cpu.hand.length, cpu.temp_power_mods, cpu.keyword_grants, cpu.granted_effects,
    cpu.cpu_used_card_nums_this_turn, cpu.cpu_activated_effect_ids_this_turn, opp.field, opp.energy, opp.life_cloth.length, opp.temp_power_mods]);
  const known = b.memo.get(key);
  if (known !== undefined) return known;
  let won = attacksWin(ctx, cpu, opp, b);
  if (!won && depth > 0) {
    const c = at(ctx, cpu, opp, goalOf(ctx, depth - 1, b));
    for (const m of stepMoves(c)) {
      if (b.left-- <= 0) break;
      const r = applyCpuMoveSim(c, m);
      if (r && canWin(ctx, r.cpu, r.opp, depth - 1, b)) { won = true; break; }
    }
  }
  b.memo.set(key, won);
  return won;
}

const goalOf = (ctx: CpuMoveCtx, depth: number, b: Budget) =>
  (cpu: PlayerState, opp: PlayerState): number => (canWin(ctx, cpu, opp, depth, b) ? WIN_GOAL_VALUE : 0);

/** 対象・選択肢を選ぶときの加点（アーツステップの効果の解決中＝このあともう1手まで読む）。 */
export function cpuWinGoal(ctx: CpuMoveCtx): ((cpu: PlayerState, opp: PlayerState) => number) | undefined {
  return (ctx.lookahead.policy ?? DEFAULT_CPU_POLICY).winSearch > 0 ? goalOf(ctx, 1, { left: NODE_CAP, memo: new Map() }) : undefined;
}

/** このターンに勝てる手順の最初の1手（何も使わなくても勝てる・見つからないなら `null`）。 */
export function findCpuWinMove(ctx: CpuMoveCtx): CpuMove | null {
  if ((ctx.lookahead.policy ?? DEFAULT_CPU_POLICY).winSearch <= 0) return null;
  const { actor, opponent } = ctx;
  if (shielded(opponent) || attackersLeft(actor, opponent) <= opponent.life_cloth.length) return null;
  const b: Budget = { left: NODE_CAP, memo: new Map() };
  if (attacksWin(ctx, actor, opponent, b)) return null;
  // 1手で勝てるならそれを使う（2手より先に全部見る）。
  for (const depth of [0, 1]) {
    const c = at(ctx, actor, opponent, goalOf(ctx, depth, b));
    for (const m of stepMoves(c)) {
      if (b.left-- <= 0) return null;
      const r = applyCpuMoveSim(c, m);
      if (r && canWin(ctx, r.cpu, r.opp, depth, b)) return m;
    }
  }
  return null;
}
