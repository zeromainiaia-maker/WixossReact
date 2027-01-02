import type { PlayerState } from '../../../types';
import type { CardEffect, EffectAction } from '../../../types/effects';
import { cardOf, matchesFilter } from '../../../engine/execUtils';
import { cardUseEffects } from '../play/cardUseEffects';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { cpuPlanDeployRoom, listCpuMoves, type CpuMoveCtx } from './cpuMoves';

/**
 * 🆕2026-12-29（CPU観戦の報告 e9fee14a「もっと上手くパワーダウンさせていれば全部バニッシュできた」）＝
 * **「それのパワーを－N」の対象を、このターンに残っているパワーマイナスの配分で選ぶ**（`CpuPolicy.powerDownPlan`）。
 *
 * 🔴なぜ要るか＝対象は1回ごとに「いま一番得な1体」で選んでいた＝－2000 を同じシグニに重ね、
 *   あとから使う《フェイタル・パニッシュ》（全体－7000）と【起】（－10000）では、残り1000 のシグニが倒せずに残った。
 * ■ 形＝このターンに使えるパワーマイナス（アーツ・【起】・これから出すシグニの【出】と、それで働く場の【自】）を集め、
 *   倒せる数が一番多くなる割り当てを全部試す（相手のシグニは3体まで＝安い）。
 * ⚠見るのは数値の決まった－N だけ。エナは枚数だけで数える（色は1枚ずつ払えることを `listCpuMoves` が確かめている）。
 */

/** パワーマイナス1回。`all`＝相手のシグニ全部。 */
export interface PowerHit { delta: number; all: boolean }
/** 使える手1つ（アーツ・【起】・シグニを出す）。 */
export interface PowerDownUse { hits: PowerHit[]; energy: number; zones: number; levels: number }
export interface PowerDownBudget { energy: number; zones: number; levels: number }

/** 比べる手の数の上限（組み合わせの爆発を防ぐ）。 */
const USE_CAP = 6;

/** 効果の中の「相手のシグニ（1体／全部）のパワーを－N」。ほかの条件が付くものは数えない。 */
export function powerHitsOf(action: EffectAction | undefined): PowerHit[] {
  if (!action) return [];
  if (action.type === 'SEQUENCE') return action.steps.flatMap(powerHitsOf);
  if (action.type === 'CONDITIONAL') return action.condition.type === 'IS_BETTING' ? powerHitsOf(action.else) : [];
  if (action.type !== 'POWER_MODIFY') return [];
  const { target, delta } = action;
  if (typeof delta !== 'number' || delta >= 0 || target.type !== 'SIGNI' || target.owner !== 'opponent') return [];
  if (Object.keys(target.filter ?? {}).some(k => k !== 'cardType')) return [];
  return target.count === 'ALL' ? [{ delta, all: true }] : target.count === 1 ? [{ delta, all: false }] : [];
}

/** 倒せるシグニの点＝数が第一・同じ数ならパワーの高いほう。 */
const killValue = (power: number) => 100000 + power;

/** `uses` を好きに使って倒せるシグニの点の最大（`powers`＝いまの実効パワー）。 */
export function bestPowerDownKills(powers: readonly number[], uses: readonly PowerDownUse[], budget: PowerDownBudget): number {
  const memo = new Map<string, number>();
  const run = (left: readonly number[], i: number, b: PowerDownBudget): number => {
    if (i >= uses.length) return left.reduce((sum, p, k) => (p <= 0 ? sum + killValue(powers[k]) : sum), 0);
    // 倒したあとの余りは同じ（0 にそろえる）。
    const key = `${left.map(p => Math.max(0, p)).join()}|${i}|${b.energy}|${b.zones}|${b.levels}`;
    const known = memo.get(key);
    if (known !== undefined) return known;
    let best = run(left, i + 1, b);
    const u = uses[i];
    if (u.energy <= b.energy && u.zones <= b.zones && u.levels <= b.levels) {
      const next = { energy: b.energy - u.energy, zones: b.zones - u.zones, levels: b.levels - u.levels };
      let states: number[][] = [[...left]];
      for (const h of u.hits) {
        states = h.all ? states.map(s => s.map(p => p + h.delta))
          : states.flatMap(s => { const alive = s.map((p, k) => ({ p, k })).filter(x => x.p > 0); return alive.length === 0 ? [s] : alive.map(x => s.map((p, k) => (k === x.k ? p + h.delta : p))); });
      }
      for (const s of states) best = Math.max(best, run(s, i + 1, next));
    }
    memo.set(key, best);
    return best;
  };
  return run(powers, 0, budget);
}

const isOnPlay = (e: CardEffect) => e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY') && !e.cost;

/** このターンに使えるパワーマイナスの手。 */
export function listPowerDownUses(ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS'): PowerDownUse[] {
  const uses = new Map<string, PowerDownUse>();
  const effectsOf = ctx.lookahead.effectsOf;
  const room = cpuPlanDeployRoom(ctx, ctx.actor);
  const allies = [...ctx.actor.field.signi.map(z => z?.at(-1)), ctx.actor.field.lrig.at(-1)].filter((x): x is string => !!x);
  for (const m of listCpuMoves(ctx, phase, { pendingSpell: false })) {
    if (m.kind === 'arts') {
      const hits = cardUseEffects(effectsOf(m.choice.card.CardNum)).flatMap(e => powerHitsOf(e.action));
      const key = `arts:${m.choice.card.CardNum}`, energy = m.choice.costIndices.size;
      if (hits.length > 0 && energy < (uses.get(key)?.energy ?? Infinity)) uses.set(key, { hits, energy, zones: 0, levels: 0 });
    } else if (m.kind === 'lrigActivate' || m.kind === 'activate') {
      const hits = powerHitsOf(m.choice.effect.action);
      const at = m.kind === 'activate' ? m.choice.zoneIndex : 'lrig';
      if (hits.length > 0) uses.set(`act:${at}:${m.choice.effect.effectId}`, { hits, energy: m.choice.costIndices.size, zones: 0, levels: 0 });
    } else if (m.kind === 'deploy') {
      const card = cardOf(ctx.cardMap, m.id);
      if (!card) continue;
      const own = effectsOf(m.id).filter(e => isOnPlay(e) && (e.triggerScope ?? 'self') === 'self' && !e.crossOnly && !e.condition && !e.activeCondition);
      const triggered = allies.flatMap(id => effectsOf(id)).filter(e => {
        if (!isOnPlay(e) || e.triggerScope !== 'any_ally' || e.condition || e.activeCondition || e.usageLimit) return false;
        const { excludeSelf: _x, ...filter } = e.triggerFilter ?? {};
        return Object.keys(filter).length === 0 || matchesFilter(card, filter);
      });
      const hits = [...own, ...triggered].flatMap(e => powerHitsOf(e.action));
      if (hits.length > 0) uses.set(`deploy:${m.id}`, { hits, energy: 0, zones: 1, levels: room.limitCostOf?.(m.id) ?? 0 });
    }
  }
  const total = (u: PowerDownUse) => u.hits.reduce((n, h) => n - h.delta * (h.all ? 3 : 1), 0);
  return [...uses.values()].sort((a, b) => total(b) - total(a)).slice(0, USE_CAP);
}

/**
 * 「相手のシグニ1体のパワーを－N」の対象＝残りのパワーマイナスと合わせて倒せる数が、`chosen`（従来の選び方）より増えるシグニ。
 * 増えない・`chosen` がいますぐ倒せる、なら `null`（従来どおり）。
 */
export function pickPowerDownTarget(
  ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS', candidates: readonly string[], action: EffectAction | undefined, chosen: string | undefined,
): string | null {
  if ((ctx.lookahead.policy ?? DEFAULT_CPU_POLICY).powerDownPlan <= 0 || !chosen || candidates.length < 2) return null;
  const [hit, ...more] = powerHitsOf(action);
  if (!hit || hit.all || more.length > 0) return null;
  const map = ctx.lookahead.powersOf?.(ctx.actor, ctx.opponent);
  if (!map) return null;
  const foes = topsOf(ctx.opponent).filter(id => (map.get(id) ?? 0) > 0);
  if (!foes.includes(chosen) || (map.get(chosen) ?? 0) + hit.delta <= 0) return null;
  const uses = listPowerDownUses(ctx, phase);
  if (uses.length === 0) return null;
  const room = cpuPlanDeployRoom(ctx, ctx.actor);
  const budget = { energy: ctx.actor.energy.length, zones: room.zonesLeft, levels: room.limitLeft };
  const powers = foes.map(id => map.get(id)!);
  const valueOf = (id: string) => {
    const k = foes.indexOf(id);
    return bestPowerDownKills(powers.map((p, i) => (i === k ? p + hit.delta : p)), uses, budget);
  };
  let best: { id: string; v: number } | null = null;
  const base = Math.floor(valueOf(chosen) / 100000);
  for (const id of candidates) {
    if (id === chosen || !foes.includes(id)) continue;
    const v = valueOf(id);
    if (Math.floor(v / 100000) > base && (!best || v > best.v)) best = { id, v };
  }
  return best?.id ?? null;
}

const topsOf = (st: PlayerState): string[] => st.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x);
