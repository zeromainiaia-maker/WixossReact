import type { CardEffect, EffectCost } from '../../../types/effects';

/**
 * 🆕2026-12-06（§5.8 `WX07-027`・公式FAQ）＝「この能力の使用コストに含まれる《青》を支払う際、代わりに手札から＜原子＞のシグニを
 *   １枚捨ててもよい」（`cost.costSubstitute`）。FAQ＝**《青》の1つ1つを**捨てることに代えられる（3枚捨てればエナ0枚でも使える）。
 *   🔴旧＝宣言だけで支払いのどこも読んでおらず、代えられなかった。
 *
 * 🔑**代えた数ごとの別の【起】として出す**（0〜N）＝コストが「《青》を k 個減らし、＜原子＞のシグニを k 枚捨てる」の効果。
 *   支払い画面・提示の可否・CPU の支払いは既存のコスト（`energy`／`handDiscardSigni`）をそのまま読むので、新しい支払いの道を作らない。
 *   効果の id は同じ（《ターン１回》などの数え方は変わらない）。
 */
export function expandCostSubstituteVariants(effs: CardEffect[]): CardEffect[] {
  if (!effs.some(e => e.cost?.costSubstitute)) return effs;
  return effs.flatMap(e => {
    const sub = e.cost?.costSubstitute;
    if (!sub?.discardFromHand) return [e];
    const color = sub.originalCost.color;
    const per = Math.max(1, sub.originalCost.count);
    const total = (e.cost?.energy ?? []).filter(c => c.color === color).reduce((s, c) => s + c.count, 0);
    const maxK = Math.floor(total / per);
    const { costSubstitute: _drop, ...rest } = e.cost!;
    const out: CardEffect[] = [{ ...e, cost: rest as EffectCost }];
    for (let k = 1; k <= maxK; k++) {
      let remove = k * per;
      const energy = (rest.energy ?? []).map(c => {
        if (c.color !== color || remove === 0) return c;
        const take = Math.min(c.count, remove);
        remove -= take;
        return { ...c, count: c.count - take };
      }).filter(c => c.count > 0);
      const f = sub.discardFromHand.filter;
      const discardCount = k * sub.discardFromHand.count;
      out.push({
        ...e,
        cost: {
          ...rest,
          energy,
          handDiscardSigni: {
            count: discardCount,
            ...(f?.story ? { story: f.story as string | string[] } : {}),
            ...(f?.color ? { color: f.color as string | string[] } : {}),
          },
        },
      });
    }
    return out;
  });
}
