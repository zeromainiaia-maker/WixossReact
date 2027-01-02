import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';
import { cardStrength } from './cpuCardStrength';
import { cpuHandDiscardOrder, cpuLrigLevelOf } from './cpuHandLimit';
import type { CpuPolicy } from './cpuPolicy';
import { applyUseTimeCostReduction, payUseTimeCost, resolveUseTimeCost, useTimeCostCandidates as getTimeCostCandidates } from '../cost/useTimeCost';
import { costScalingOf, matchesOptionalDiscardGroup, optionalDiscardCostOf, optionalDiscardSatisfied, parseGrowCost } from '../cost/costs';

/**
 * 🆕2026-12-14（ユーザー指摘「CPU が状況によってコストが変わるアーツやスペルを考えていない」）。
 *
 * ① **使用時の任意支払い**（「このアーツを使用する際、手札から＜X＞を捨ててもよい。そうした場合、使用コストは減る」＝33枚）を
 *   CPU も宣言する。🔴旧＝CPU は一度も宣言せず、満額のエナが無ければ「使えない札」だった。
 *   🔑ここが作るのは**払い方の候補**（何を何枚払うか）だけ。払った盤面と払わない盤面のどちらが良いかは先読みが比べる
 *   （シグニをダウンすればこのターンのアタックが減る・手札やアーツを失う、が採点にそのまま出る）。
 * ② **盤面が育つと安くなる札**（「あなたの場の＜X＞1体につき減る」など）を、高いうちに急いで使わない（`costWaitGap`）。
 */
export interface CpuUseTimePay {
  /** `performArts`／`performSpell` の `useCostPayKeys`。 */
  keys: Set<string>;
  /** 払ったあとの使用コスト（エナ）。 */
  cost: string;
}

export interface CpuUseTimePayInput {
  card: CardData;
  my: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  /** 払わないときの実効コスト。 */
  baseCost: string;
  /** 使うスペルの手札の位置。 */
  selfHandIdx?: number;
  keepBonus?: (id: string) => number;
  /** 作戦データで「使わない」と書いた札か（ルリグデッキのアーツを払うとき先に手放す）。 */
  isSpare?: (cardNum: string) => boolean;
  policy?: CpuPolicy;
}

const energyTotal = (cost: string): number => parseGrowCost(cost).reduce((n, c) => n + c.count, 0);

/** 払い方の候補（払わない形は含めない）。「1枚につき」の形は枚数ごとに1つ＝安くならない枚数は出さない。 */
export function cpuUseTimePays(p: CpuUseTimePayInput): CpuUseTimePay[] {
  const spec = resolveUseTimeCost(p.card.CardNum, p.effectsMap);
  if (!spec) return [];
  const cands = getTimeCostCandidates(spec, p.my, p.cardMap, p.selfHandIdx, p.card.CardNum);
  // ライフクロスは最後の1枚まで払わない（払うと次のアタックで負ける）。
  const max = Math.min(spec.max, spec.source === 'life_cloth' ? cands.length - 1 : cands.length);
  if (max <= 0) return [];
  const effectsOf = (id: string) => p.effectsMap.get(id) ?? [];
  const value = (id: string) => cardStrength(cardOf(p.cardMap, id), effectsOf(id), spec.source === 'hand' ? 'deploy' : 'field', undefined, p.policy);
  // 手放して惜しくない順。手札は捨て札と同じ1本（`cpuHandDiscardOrder`）。
  let ordered = cands;
  if (spec.source === 'hand') {
    const rank = new Map<string, number>(discardOrderOf(p).map((handIdx, r) => [`h:${handIdx}`, r]));
    ordered = [...cands].sort((a, b) => (rank.get(a.key) ?? 0) - (rank.get(b.key) ?? 0));
  } else if (spec.source !== 'life_cloth') {
    const spare = (id: string) => Number(p.isSpare?.(id.split('#')[0]) ?? false);
    ordered = [...cands].sort((a, b) => (spare(b.cardNum) - spare(a.cardNum)) || (value(a.cardNum) - value(b.cardNum)));
  }
  const out: CpuUseTimePay[] = [];
  let prev = energyTotal(p.baseCost);
  for (const n of spec.perUnit ? Array.from({ length: max }, (_, i) => i + 1) : [spec.max]) {
    if (n > max) break;
    const cost = applyUseTimeCostReduction(p.baseCost, spec, n);
    const total = energyTotal(cost);
    if (total >= prev) break;
    prev = total;
    out.push({ keys: new Set(ordered.slice(0, n).map(c => c.key)), cost });
  }
  return out;
}

/** 惜しくない順の手札の位置（使うスペル自身は除く）。 */
const discardOrderOf = (p: Omit<CpuUseTimePayInput, 'baseCost'>): number[] =>
  cpuHandDiscardOrder(p.my.hand, p.cardMap, id => p.effectsMap.get(id) ?? [], p.keepBonus, p.policy, cpuLrigLevelOf(p.my, p.cardMap), p.my.field)
    .filter(i => i !== p.selfHandIdx);

/**
 * 「手札から青と黒の＜電機＞を１枚ずつ捨ててもよい。そうした場合、使用コストは〜になる」（`WX21-035`／`WX21-071`）で捨てる手札の位置。
 * 揃わなければ `null`。惜しくない順に組み合わせを試す（多色は両方の条件に当たるので、揃うかは支払い UI と同じ `optionalDiscardSatisfied`）。
 */
export function cpuOptionalDiscard(p: Omit<CpuUseTimePayInput, 'baseCost'>): Set<number> | null {
  const spec = optionalDiscardCostOf(p.card.CardNum, p.effectsMap);
  if (!spec) return null;
  const need = spec.groups.reduce((n, g) => n + g.count, 0);
  const cands = discardOrderOf(p).filter(i => spec.groups.some(g => matchesOptionalDiscardGroup(p.my.hand[i], g, p.cardMap)));
  const search = (from: number, picked: number[]): number[] | null => {
    if (picked.length === need) return optionalDiscardSatisfied(spec.groups, picked.map(i => p.my.hand[i]), p.cardMap) ? picked : null;
    for (let k = from; k < cands.length; k++) {
      const r = search(k + 1, [...picked, cands[k]]);
      if (r) return r;
    }
    return null;
  };
  const found = search(0, []);
  return found ? new Set(found) : null;
}

/** 手札を捨てた盤面（探索・先読み用）。 */
export function withCpuHandDiscard(my: PlayerState, indices: ReadonlySet<number>): PlayerState {
  return {
    ...my,
    hand: my.hand.filter((_, i) => !indices.has(i)),
    trash: [...my.trash, ...my.hand.filter((_, i) => indices.has(i))],
  };
}

/** 任意支払いを盤面へ写す（探索・先読み用。本番は `performArts`／`performSpell`＝同じ `payUseTimeCost`）。 */
export function withCpuUseTimePay(
  my: PlayerState, cardNum: string, keys: ReadonlySet<string> | undefined,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]> | undefined,
): PlayerState {
  if (!keys || keys.size === 0 || !effectsMap) return my;
  const spec = resolveUseTimeCost(cardNum, effectsMap);
  return spec ? payUseTimeCost(my, spec, new Set(keys), cardMap).state : my;
}

/**
 * **あと何エナぶん安くなりうるか**＝自分の盤面が育てば減る項だけ（自分の場のシグニの数・ルリグのレベル・ルリグトラッシュのアーツ）。
 * ⚠相手の盤面で変わる項（感染・凍結・相手の手札）は自分では動かせない＝数えない（0）。
 */
export function costWaitGap(card: CardData, my: PlayerState, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, cost: string): number {
  const now = energyTotal(cost);
  if (now <= 0) return 0;
  let gap = 0;
  for (const term of costScalingOf(card.CardNum, effectsMap) ?? []) {
    if (term.direction !== 'reduce' || term.per <= 0) continue;
    const perUnit = term.amount.reduce((n, a) => n + a.count, 0);
    let more = 0;
    for (const c of term.counts) {
      if (c.kind === 'lrigLevel' && c.owner === 'self') {
        const cur = cpuLrigLevelOf(my, cardMap);
        const top = Math.max(cur, ...my.lrig_deck.map(id => cardOf(cardMap, id)).filter(x => x?.Type === 'ルリグ').map(x => parseInt(x!.Level, 10) || 0));
        more += top - cur;
      } else if (c.kind === 'zone' && c.owner === 'self' && c.zone === 'field') {
        more += my.field.signi.filter(z => !z?.length).length;
      } else if (c.kind === 'zone' && c.owner === 'self' && c.zone === 'lrig_trash') {
        more += my.lrig_deck.filter(id => cardOf(cardMap, id)?.Type === 'アーツ' && cardOf(cardMap, id)?.CardNum !== card.CardNum).length;
      }
    }
    gap += Math.floor(more / term.per) * perUnit;
  }
  return Math.min(gap, now);
}
