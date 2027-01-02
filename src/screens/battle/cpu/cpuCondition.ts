import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf, matchesFilter } from '../../../engine/execUtils';
import { effectValueOf } from './cpuCardStrength';
import type { CpuPolicy } from './cpuPolicy';

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-16・ユーザー要望「エナやトラッシュや手札の数などの条件達成で強くなるカードもうまく使う」）＝
 *   **自分の手札・エナ・トラッシュの枚数や中身が条件の効果の「達成度」**（0〜1・満たしていれば 1）。
 *
 * 🔴旧＝【常】は満たした瞬間に満額・それまで0＝「あと3枚」と「あと20枚」が同じ点だった。
 *   【自】【起】の本文中の条件（「あなたの手札が７枚以上の場合」）は満たしていなくても一律の点だった。
 * 🔑見るのは**自分の公開・自分が知る枚数だけ**で、増やす向き（N枚以上）の条件だけ。
 *   それ以外（以下・相手側・場・パワー等）は `null`＝従来どおり `checkActiveCondition` の成否と、実際に解いた結果が見る。
 */
interface CountCond {
  type?: string; owner?: string; location?: string; operator?: string; value?: unknown; color?: string;
  filter?: Parameters<typeof matchesFilter>[1]; minCount?: number; distinctName?: boolean; distinctColor?: boolean; distinctClasses?: boolean;
  sharedClassDistinctNames?: boolean; conditions?: CountCond[];
}

const ZONE_OF: Record<string, 'hand' | 'energy' | 'trash'> = {
  HAND_COUNT: 'hand', HAND_COUNT_FILTER: 'hand', ENERGY_COUNT: 'energy', ENERGY_COUNT_FILTER: 'energy', ENERGY_HAS_CARD: 'energy',
  TRASH_COUNT: 'trash', TRASH_HAS_CARD: 'trash',
};

/**
 * 条件1つの達成度。この物差しで測れない条件は `null`。
 * @param holds 枚数で測れない条件（「センタールリグが青で」等）の成否＝複合条件で不成立なら、枚数が足りていても達成度0。
 */
export function conditionProgress(cond: unknown, st: PlayerState, cardMap: Map<string, CardData>, holds?: (c: unknown) => boolean): number | null {
  const c = cond as CountCond | undefined;
  if (!c?.type) return null;
  if (c.type === 'AND') {
    const subs = (c.conditions ?? []).map(x => ({ x, p: conditionProgress(x, st, cardMap, holds) }));
    const ps = subs.flatMap(s => s.p ?? []);
    if (ps.length === 0) return null;
    return holds && subs.some(s => s.p === null && !holds(s.x)) ? 0 : Math.min(...ps);
  }
  const zone = c.type === 'COUNT_THRESHOLD'
    ? (c.location === 'hand' || c.location === 'energy' || c.location === 'trash' ? c.location : undefined) : ZONE_OF[c.type];
  // ⚠色やクラスの「種類数」は枚数では近づき方が測れない＝対象外。
  if (!zone || c.owner !== 'self' || c.distinctColor || c.distinctClasses || c.sharedClassDistinctNames) return null;
  const has = c.type === 'TRASH_HAS_CARD' || c.type === 'ENERGY_HAS_CARD';
  if (!has && c.operator !== 'gte' && c.operator !== 'gt') return null;
  const need = has ? c.minCount ?? 1 : typeof c.value === 'number' ? c.value + (c.operator === 'gt' ? 1 : 0) : NaN;
  if (!(need > 0)) return null;
  const hits = st[zone].filter(id => {
    const card = cardOf(cardMap, id);
    return (!c.filter || matchesFilter(card, c.filter)) && (!c.color || !!card?.Color?.includes(c.color));
  });
  const n = c.distinctName ? new Set(hits.map(id => cardOf(cardMap, id)?.CardName)).size : hits.length;
  return Math.min(1, n / need);
}

/** 効果のうち条件で守られている部分（【常】＝効果全体／それ以外＝本文中の `CONDITIONAL`）。 */
interface Gate { cond: unknown; part: CardEffect; continuous: boolean }
const gateMemo = new WeakMap<CardEffect, Gate[]>();
function gatesOf(e: CardEffect): Gate[] {
  const known = gateMemo.get(e);
  if (known) return known;
  const out: Gate[] = [];
  // 【出】は場に出すときに解いた結果で採点済み＝場にいる間の点には数えない。ライフバーストも同じ。
  if (e.effectType === 'CONTINUOUS') {
    if (e.activeCondition) out.push({ cond: e.activeCondition, part: e, continuous: true });
  } else if (e.effectType !== 'LIFE_BURST' && !e.timing?.includes('ON_PLAY')) {
    const visit = (o: unknown): void => {
      if (!o || typeof o !== 'object') return;
      const a = o as { type?: string; condition?: unknown };
      if (a.type === 'CONDITIONAL') { out.push({ cond: a.condition, part: { ...e, action: o as CardEffect['action'] }, continuous: false }); return; }
      Object.values(o).forEach(visit);
    };
    visit(e.action);
  }
  gateMemo.set(e, out);
  return out;
}

/**
 * 場の1体の「条件つきの点」の補正（`conditionProgressValue` を掛ける前）。
 * - まだ満たしていない【常】（従来0点）＝達成度の2乗ぶんを足す。
 * - まだ満たしていない本文中の条件（従来は満額）＝足りないぶんを引く。
 */
export function conditionAdjust(effects: readonly CardEffect[], st: PlayerState, cardMap: Map<string, CardData>, policy?: CpuPolicy, holds?: (c: unknown) => boolean): number {
  let sum = 0;
  for (const e of effects) for (const g of gatesOf(e)) {
    // ⚠`holds`（`checkActiveCondition`）が読めるのは【常】の条件だけ＝本文中の条件は枚数だけを見る。
    const p = conditionProgress(g.cond, st, cardMap, g.continuous ? holds : undefined);
    if (p === null || p >= 1) continue;
    const v = effectValueOf([g.part], 'field', policy);
    if (v > 0) sum += g.continuous ? v * p * p : -v * (1 - p * p);
  }
  return sum;
}

/** 場のシグニの、枚数の条件で守られている効果の点の合計（満たしていれば満額）＝エナチャージが条件を満たす／崩すかを比べる物差し。 */
export function conditionStanding(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>, policy?: CpuPolicy): number {
  let sum = 0;
  for (const z of st.field.signi) {
    const top = z?.at(-1);
    if (!top) continue;
    for (const e of effectsOf(top)) for (const g of gatesOf(e)) {
      const p = conditionProgress(g.cond, st, cardMap);
      if (p !== null) sum += Math.max(0, effectValueOf([g.part], 'field', policy)) * p * p;
    }
  }
  return sum;
}
