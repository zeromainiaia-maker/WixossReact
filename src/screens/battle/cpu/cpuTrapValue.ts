// CPU から見た【トラップ】の値打ち（2026-12-29・CPU観戦の報告 cba1c0ec・ec2e1184「トラップをうまく使えていない」）。
//
// 🔴旧＝盤面の採点に【トラップ】が無かった＝設置は「手札やエナを1枚失うだけ」に見えて断り、設置するときはどの札をどのゾーンへ置いても同点
//   ＝乱数で決めて、設置済みの《神罠　フーディナ》の上に《サーバント　Ｏ２》を置いて捨てていた。
// ■ 値打ち＝表向きになったときに発動する《トラップアイコン》の効果の点 × `trapValue`（相手が正面へアタックしてこないと発動しない分の割引）。
// ■ アイコンの無い札は、ほかの効果の材料になる分だけの小さい点。相手の【トラップ】は裏向き＝中身を見ず一定の点。
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { selectOptionalCostEnergy } from '../../../engine/execUtils';
import { effectValueOf } from './cpuCardStrength';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';

export interface TrapValueCtx {
  effectsOf: (id: string) => readonly CardEffect[];
  cardMap: Map<string, CardData>;
  policy?: CpuPolicy;
}

/** アイコンの無い【トラップ】の点（割引前）。 */
const BLANK_TRAP = 600;
/** 裏向きの相手の【トラップ】の点（割引前）。 */
const HIDDEN_TRAP = 3000;

interface IconInfo { policy: CpuPolicy; value: number; colors: string[] | null; needsOther: boolean }
const iconMemo = new WeakMap<CardEffect, IconInfo>();

function iconInfoOf(e: CardEffect, policy: CpuPolicy): IconInfo {
  let v = iconMemo.get(e);
  if (v?.policy === policy) return v;
  // 発動したときの点＝タイミングの割引を掛けない（`effectValueOf` は【常】を満額で数える）。
  let value = effectValueOf([{ ...e, effectType: 'CONTINUOUS' }], 'field', policy);
  let colors: string[] | null = null, needsOther = false;
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    const o = n as Record<string, unknown>;
    // 相手のシグニをシグニゾーンから外す効果だが、種類名からは除去と読めない。
    if (o.id === 'SET_OPP_SIGNI_AS_TRAP') value += policy.strengthWeights.removal * 0.7;
    if (o.id === 'OPTIONAL_COST') {
      if (Array.isArray(o.costColors)) colors = o.costColors as string[];
      if (o.fieldTrapTrash) needsOther = true;
    }
    Object.values(o).forEach(walk);
  };
  walk(e.action);
  v = { policy, value, colors, needsOther };
  iconMemo.set(e, v);
  return v;
}

/** `id` を【トラップ】として `owner` の場に置いたときの点（ゾーンは見ない）。コストを払えない効果は割り引く。 */
export function trapCardValue(id: string, owner: PlayerState, ctx: TrapValueCtx): number {
  const policy = ctx.policy ?? DEFAULT_CPU_POLICY;
  if (policy.trapValue <= 0) return 0;
  const icon = ctx.effectsOf(id).find(e => e.effectType === 'TRAP_ICON');
  if (!icon) return BLANK_TRAP * policy.trapValue;
  const info = iconInfoOf(icon, policy);
  const payable = (!info.colors || selectOptionalCostEnergy(info.colors, owner, ctx.cardMap) !== null)
    && (!info.needsOther || (owner.field.signi_traps ?? []).some(t => !!t && t !== id));
  return Math.max(BLANK_TRAP, info.value * (payable ? 1 : 0.4)) * policy.trapValue;
}

/**
 * 場の【トラップ】の点（`mine`＝中身を見てよい側）。
 * 正面のシグニがアタックし、同じゾーンにシグニがいないときに発動する＝自分のシグニが塞いでいるゾーンは低く、正面に相手がいるゾーンは高い。
 */
export function boardTrapValue(st: PlayerState, other: PlayerState, mine: boolean, ctx: TrapValueCtx): number {
  const traps = st.field.signi_traps;
  const policy = ctx.policy ?? DEFAULT_CPU_POLICY;
  if (policy.trapValue <= 0 || !traps?.some(t => !!t)) return 0;
  return traps.reduce((sum, t, zi) => {
    if (!t) return sum;
    const zone = st.field.signi[zi]?.length ? 0.6 : other.field.signi[2 - zi]?.length ? 1 : 0.8;
    return sum + (mine ? trapCardValue(t, st, ctx) : HIDDEN_TRAP * policy.trapValue) * zone;
  }, 0);
}

/**
 * 【トラップ】にする札を選ぶ（点の高い順）。`upTo`＝選ばなくてもよい形では、いま置いてある【トラップ】より良くなる分だけ取る。
 * `cost`＝その札を手放す点（手札から置くとき）。同点なら `keep`（ほかの使い道の点）が低い札から。
 */
export function pickTrapCards(
  candidates: readonly string[], max: number, upTo: boolean, owner: PlayerState, ctx: TrapValueCtx,
  cost: number, keep: (id: string) => number,
): string[] {
  const rows = candidates.map(id => ({ id, v: trapCardValue(id, owner, ctx), k: keep(id) }))
    .sort((a, b) => b.v - a.v || a.k - b.k);
  const placed = [0, 1, 2].map(z => owner.field.signi_traps?.[z])
    .map(t => (t ? trapCardValue(t, owner, ctx) : 0)).sort((a, b) => a - b);
  const out: string[] = [];
  for (const r of rows) {
    if (out.length >= max) break;
    if (upTo && (out.length >= 3 || r.v <= placed[out.length] + cost)) break;
    out.push(r.id);
  }
  return out;
}

/** 「あなたの【トラップ】N個を手札に加える」のコストで戻す札＝いちばん点の低いものから（先読みと実行の両方がこれを呼ぶ）。 */
export function cpuTrapToHandPicks(st: PlayerState, count: number | undefined, ctx: TrapValueCtx): string[] | undefined {
  const policy = ctx.policy ?? DEFAULT_CPU_POLICY;
  const present = (st.field.signi_traps ?? []).filter((t): t is string => !!t);
  if (!count || policy.trapValue <= 0 || present.length <= count) return undefined;
  return present.map(id => ({ id, v: trapCardValue(id, st, ctx) })).sort((a, b) => a.v - b.v).slice(0, count).map(x => x.id);
}
