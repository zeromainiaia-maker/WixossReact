import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { acAll } from '../../../engine/effectConditions';
import { eichiLevelOptionsOf } from '../../../engine/effectEngine';

/**
 * cpuEichi.ts — CPU の採点が「英知＝N」（あなたの場の＜英知＞のシグニのレベルの合計がちょうど N）を見るための部品（`CpuPolicy.eichiAware`）。
 * 合っているかの判定そのものは engine の `checkActiveCondition`（`EICHI_LEVEL_SUM`）を使う＝ここでは足し算をしない。
 */

const gatedMemo = new WeakMap<CardEffect, boolean>();
/** 「英知＝N」を条件に持つ能力か。 */
export function isEichiGated(e: CardEffect): boolean {
  let v = gatedMemo.get(e);
  if (v === undefined) { v = JSON.stringify(acAll(e) ?? null).includes('"EICHI_LEVEL_SUM"'); gatedMemo.set(e, v); }
  return v;
}

/**
 * 「アタックフェイズの間、このシグニのレベルは１～９として扱う」を持つシグニに、取りうるレベルを書いた盤面（無ければ同じ盤面）。
 * 🔑採点は「このあとアタックしたらどうなるか」を見るので、メインフェイズでもアタックフェイズの読み替えで数える。
 *   場に出したときの【出】の判定には使わない（メインフェイズでは読み替えが働かない）。
 */
export function withAttackPhaseEichi(st: PlayerState, cardMap: Map<string, CardData>): PlayerState {
  let options: Record<string, number[]> | undefined;
  for (const z of [...st.field.signi, st.field.cheer ? [st.field.cheer] : null]) {
    const top = z?.at(-1);
    if (!top || st.eichi_level_options?.[top] || st.abilities_removed?.includes(top)) continue;
    const o = eichiLevelOptionsOf(cardMap.get(top), true);
    if (o) options = { ...(options ?? st.eichi_level_options ?? {}), [top]: o };
  }
  return options ? { ...st, eichi_level_options: options } : st;
}
