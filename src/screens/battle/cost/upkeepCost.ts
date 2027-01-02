// センタールリグのアップ条件（「〜を支払わないかぎりアップしない」）の支払い計算。
// 🆕2026-12-26（公式FAQ `WXDi-P13-075`）＝同じ条件を2回受けたら**受けた回数だけ**支払わないとアップしない。
//   1つ目は `lrig_upkeep_condition`、2つ目以降は `lrig_upkeep_more` に入る。
import type { PlayerState } from '../../../types';
import { handDiscardHistoryRecord } from './costs';

export type UpkeepCond = NonNullable<PlayerState['lrig_upkeep_condition']>;
/** 支払い1回分（`picks`＝プレイヤーが選んだカード。足りない分は後ろから自動）。 */
export interface UpkeepPay { mode: 'energy' | 'discard'; picks: string[] }

export const upkeepConditions = (s: Pick<PlayerState, 'lrig_upkeep_condition' | 'lrig_upkeep_more'>): UpkeepCond[] =>
  s.lrig_upkeep_condition ? [s.lrig_upkeep_condition, ...(s.lrig_upkeep_more ?? [])] : [];
export const upkeepEnergyNeed = (c: UpkeepCond): number => (c === 'pay_colorless3' ? 3 : 1);

/** 支払うカード＝選んだもの（領域に無い番号は捨てる）を優先し、足りなければ後ろから補う。 */
export function payUpkeepCards(zone: readonly string[], picks: readonly string[], count: number): string[] {
  const chosen = [...new Set(picks)].filter(n => zone.includes(n)).slice(0, count);
  for (let i = zone.length - 1; i >= 0 && chosen.length < count; i--) if (!chosen.includes(zone[i])) chosen.push(zone[i]);
  return chosen;
}

/** 条件を消す（アップしない側の既定）。 */
export const clearUpkeep = (s: PlayerState): PlayerState => ({ ...s, lrig_upkeep_condition: undefined, lrig_upkeep_more: undefined });

/**
 * すべての条件を順に支払う。1つでも払えなければ `null`（＝1枚も動かさない）。
 * `paid`＝1回ごとの内訳（ログ用）。
 */
export function payAllUpkeep(s: PlayerState, pays: readonly UpkeepPay[]): { state: PlayerState; paid: { mode: UpkeepPay['mode']; cards: string[] }[] } | null {
  const conds = upkeepConditions(s);
  if (conds.length === 0 || pays.length < conds.length) return null;
  let cur = s;
  const paid: { mode: UpkeepPay['mode']; cards: string[] }[] = [];
  for (const [i, cond] of conds.entries()) {
    const pay = pays[i];
    if (pay.mode === 'discard') {
      if (cond !== 'discard_or_colorless1') return null;
      const cards = payUpkeepCards(cur.hand, pay.picks, 1);
      if (cards.length < 1) return null;
      cur = { ...cur, ...handDiscardHistoryRecord(cur, cards), hand: cur.hand.filter(n => !cards.includes(n)), trash: [...cur.trash, ...cards] };
      paid.push({ mode: 'discard', cards });
    } else {
      const need = upkeepEnergyNeed(cond);
      const cards = payUpkeepCards(cur.energy, pay.picks, need);
      if (cards.length < need) return null;
      cur = { ...cur, energy: cur.energy.filter(n => !cards.includes(n)), trash: [...cur.trash, ...cards] };
      paid.push({ mode: 'energy', cards });
    }
  }
  return { state: { ...clearUpkeep(cur), field: { ...cur.field, lrig_down: false } }, paid };
}

/** CPU の支払い方＝エナで払えるだけ払い、足りない分は手札で払う。払いきれなければ `null`。 */
export function autoUpkeepPays(s: PlayerState): UpkeepPay[] | null {
  let energy = s.energy.length, hand = s.hand.length;
  const conds = upkeepConditions(s);
  const out: UpkeepPay[] = conds.map(() => ({ mode: 'energy', picks: [] }));
  // エナでしか払えない条件を先に確保する。
  for (const c of conds) if (c !== 'discard_or_colorless1') energy -= upkeepEnergyNeed(c);
  if (energy < 0) return null;
  for (const [i, c] of conds.entries()) {
    if (c !== 'discard_or_colorless1') continue;
    if (energy > 0) { energy--; continue; }
    if (hand <= 0) return null;
    hand--;
    out[i] = { mode: 'discard', picks: [s.hand[conds.slice(0, i).filter((_, k) => out[k].mode === 'discard').length]] };
  }
  return out;
}
