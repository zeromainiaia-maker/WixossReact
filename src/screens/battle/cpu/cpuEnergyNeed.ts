import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';

/**
 * 🆕2026-12-25（CP-23・ユーザー指示「シグニでまだまだエナを使うのに、エナは十分と判断していないか」）＝
 *   **1ターンに自分のシグニで払いうるエナの枚数**＝場のシグニの【起】と、手札からいま出せるシグニの【出】＋【起】を、多いほうから3体ぶん足す。
 * ⚠見積もりだけ（使えるか・得かは判定しない）。1体の【起】は一番重い1つだけ・1回だけ数える。
 */
interface SigniEnergy { activated: number; onPlay: number }
const memo = new WeakMap<readonly CardEffect[], SigniEnergy>();
const energyOf = (e: CardEffect) => (e.cost?.energy ?? []).reduce((n, c) => n + c.count, 0);

function signiEnergyOf(effects: readonly CardEffect[]): SigniEnergy {
  const hit = memo.get(effects);
  if (hit) return hit;
  const v: SigniEnergy = { activated: 0, onPlay: 0 };
  for (const e of effects) {
    if (e.effectType === 'ACTIVATED') v.activated = Math.max(v.activated, energyOf(e));
    else if (e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY')) v.onPlay += energyOf(e);
  }
  memo.set(effects, v);
  return v;
}

export function signiEnergyNeed(
  st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>, lrigLevel: number,
): number {
  const needs: number[] = [];
  for (const z of st.field.signi) { const top = z?.at(-1); if (top) needs.push(signiEnergyOf(effectsOf(top)).activated); }
  for (const id of st.hand) {
    const c = cardOf(cardMap, id);
    if (c?.Type !== 'シグニ' || (parseInt(c.Level ?? '', 10) || 0) > lrigLevel) continue;
    const v = signiEnergyOf(effectsOf(id));
    needs.push(v.activated + v.onPlay);
  }
  return needs.sort((a, b) => b - a).slice(0, 3).reduce((n, x) => n + x, 0);
}
