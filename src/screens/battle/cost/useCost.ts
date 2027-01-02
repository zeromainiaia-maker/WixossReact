import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { collectFirstSpellCostUp, collectIncreaseActCost, lrigActCostIncreaseOf, type ActiveCostMod } from '../../../engine/effectEngine';
import { cardOf } from '../../../engine/effectExecutor';
import type { ArtsPayerCtx } from '../gate/artsUseGate';
import {
  addNColorToCost, applyNextLrigActCostReduction, energyCostToString, applyContinuousCostDecreases, applyCostScalingTerms, applyMeltFactPreUseCost, applyNextArtsCostReduction,
  applySpecificCardCostReduction, computeArtsEffectiveCost, costReplacementOf, costScalingOf, declaredChooseScalingOf, parseGrowCost,
  removeNColorFromCost,
} from './costs';

type CostPart = { color: string; count: number };

export interface UseCostInput {
  card: CardData;
  my: PlayerState;
  op: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  payer: Partial<Pick<ArtsPayerCtx, 'lrigNameAliases' | 'artsThresholdReductions' | 'costModsForMy' | 'specificCardCostReductions'>>;
  /** 印刷コストの代わりに使う値（「対戦相手のターンの間、使用コストは〜になる」・「コストを支払わずに」＝`'なし'`・「２倍支払って」）。 */
  setCost?: string;
  isBetting?: boolean;
  /** 「手札をN枚捨てるなら使用コストは《X》になる」の任意支払いを済ませたか。 */
  paidOptionalDiscard?: boolean;
  /** 「選んだ数だけ増える／減る」の宣言した数。 */
  declaredChooseCount?: number;
  /** `WX15-067`（メルト・ファクト）の事前ウィルス除去枚数。 */
  virusRemovalByZone?: number[];
  /** この使用にだけ乗る増加（打ち消すスペルのコストぶん増える ほか）。 */
  extraIncreases?: readonly CostPart[];
  /** この使用にだけ効く軽減（「それの使用コストは《青×2》減る」）。 */
  extraReductions?: readonly CostPart[];
}

/** 使用コストの修正が見る種別。キーは「使用」ではなく配置＝修正の対象外（null）。 */
function useCostKind(type: string): 'スペル' | 'アーツ' | 'ピース' | null {
  return type.includes('ピース') ? 'ピース' : type.startsWith('スペル') ? 'スペル' : type.startsWith('アーツ') ? 'アーツ' : null;
}

/** 使うカードに今かかっている使用コストの増加（場・相手の効果・「最初に使用するスペル」）。 */
export function useCostIncreases(p: Pick<UseCostInput, 'card' | 'my' | 'op' | 'effectsMap' | 'payer'>): CostPart[] {
  const kind = useCostKind(p.card.Type);
  const up = (p.payer.costModsForMy ?? [])
    .filter(m => m.direction === 'increase' && m.targetCardType === kind && (!m.cardName || m.cardName === p.card.CardName))
    .flatMap(m => m.amount.map(a => ({ color: a.color, count: a.count })));
  const first = kind === 'スペル' && !p.my.actions_done?.includes('USE_SPELL') ? collectFirstSpellCostUp(p.op, p.effectsMap) : 0;
  return first > 0 ? [...up, { color: '無', count: first }] : up;
}

/**
 * 🆕2026-12-26＝**カードの使用コスト**（スペル・アーツ・ピース・キーの全入口＝提示・支払い画面・CPU・効果での使用が共有する1本）。
 *
 * 公式FAQが決めている順番：
 *   ① 特定の値にする（「使用コストは〜になる」）→ ② 増やす → ③ 減らす。
 *   - `WXK09-006`「先に特定の値にしてから増減させます」
 *   - `WXK01-060`・`WXK05-002`・`WXK05-004`「増えた分のエナコストの支払いが加えられた後に…減らされ」
 *   - `WX12-Re04`＝《ロック・ユー》で増えた《無×3》も自身の軽減で減らせる（黒×1・無×1）
 * 🔴旧＝②と③が逆で、増えたぶんは別枠（`extraCosts`）で請求していた＝軽減しきって余った分が増えたぶんに効かない。
 *   支払い画面（アーツ・カットイン）は必要枚数にも増えたぶんを数えておらず、「〜になる」のアーツには増減が掛からなかった。
 * ⚠「コストは減る」と書く《コードハート　Ｖ・Ａ・Ｃ》・《コードアート　Ｒ・Ｇ・Ｎ》は増えた「使用コスト」を減らせない（公式FAQ `WD16-023`）
 *   ＝②の前に引く（`ActiveCostMod.printedCostOnly`）。
 */
export function useCostOf(p: UseCostInput): string {
  const { card, my, op, cardMap, effectsMap, payer } = p;
  const kind = useCostKind(card.Type);
  const mods = payer.costModsForMy ?? [];
  const lrig = cardMap.get(my.field.lrig.at(-1) ?? '');
  const scaling = costScalingOf(card.CardNum, effectsMap);
  const declared = declaredChooseScalingOf(card.CardNum, effectsMap) ?? [];
  const declare = (cost: string, direction: 'increase' | 'reduce') => {
    const terms = declared.filter(t => t.direction === direction);
    return p.declaredChooseCount && terms.length
      ? applyCostScalingTerms(cost, terms, { ...my, declared_choose_count: p.declaredChooseCount }, op, cardMap) ?? cost : cost;
  };
  const down = (cost: string, printedOnly: boolean) => kind
    ? applyContinuousCostDecreases(cost, kind, card.Color, mods.filter(m => !!m.printedCostOnly === printedOnly)) : cost;
  const reduce = (cost: string, parts: readonly CostPart[] | undefined) => (parts ?? []).reduce((c, r) => removeNColorFromCost(c, r.color, r.count), cost);

  let cost = computeArtsEffectiveCost(
    p.setCost === undefined ? card : { ...card, Cost: p.setCost }, my, lrig?.CardName, cardOf(cardMap, op.field.lrig.at(-1) ?? '')?.Color ?? '',
    lrig ? parseInt(lrig.Level ?? '0') : 0, cardMap, payer.lrigNameAliases, kind === 'スペル' ? undefined : payer.artsThresholdReductions,
    { oppState: op, cardCostReplacements: p.setCost === undefined ? my.card_cost_replacements : undefined, effectsMap,
      isBetting: p.isBetting, paidOptionalDiscard: p.paidOptionalDiscard },
    // `setCost` で値が決まっているときは、カード自身の「〜になる」は使わない（「コストを支払わずに」使うのに置換後の額を請求しない）。
    scaling, costReplacementOf(card.CardNum, effectsMap)?.filter(t => p.setCost === undefined || t.mode !== 'replace'),
    set => declare([...useCostIncreases(p), ...(p.extraIncreases ?? [])].reduce((c, u) => addNColorToCost(c, u.color, u.count), down(set, true)), 'increase'),
  );
  cost = down(declare(cost, 'reduce'), false);
  if (kind === 'スペル') cost = reduce(cost, my.next_spell_cost_reduction);
  cost = applySpecificCardCostReduction(cost, card.CardName, payer.specificCardCostReductions ?? []);
  if (kind === 'アーツ') cost = applyNextArtsCostReduction(cost, my.next_arts_cost_reduction, card.Color);
  cost = applyMeltFactPreUseCost(card.CardNum, reduce(cost, p.extraReductions), p.virusRemovalByZone);
  // 「このスペルの使用コストの合計は０以下にならない」（`WXK05-048`）＝全部の軽減のあとで下限まで《無》を戻す。
  const floor = Math.max(0, ...(scaling ?? []).map(t => t.floorTotal ?? 0));
  const total = parseGrowCost(cost).reduce((sum, part) => sum + part.count, 0);
  return total < floor ? addNColorToCost(cost, '無', floor - total) : cost;
}

/** ルリグの【起】のエナコスト（増やしてから「次に使用するルリグの【起】」の軽減を引く）。人間の支払い画面と CPU が共有する。 */
export function lrigActivateCostOf(
  effect: CardEffect, my: PlayerState, op: PlayerState, isMyTurn: boolean, effectsMap: Map<string, CardEffect[]>, mods: readonly ActiveCostMod[],
): string {
  const up = collectIncreaseActCost(op, isMyTurn, effectsMap) + lrigActCostIncreaseOf(mods);
  return applyNextLrigActCostReduction(addNColorToCost(energyCostToString(effect.cost?.energy ?? []), '無', up), my.next_lrig_act_cost_reduction);
}
