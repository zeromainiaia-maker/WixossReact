import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';
import { usedCount } from '../../../engine/usageKey';
import { MAX_COINS } from '../../../engine/coinGain';
import { parseCoinCost } from '../cost/costs';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';

/**
 * 🆕2026-12-25（CP-20・ユーザー指示「デッキ全体でコインの取得と使用個数を比べてから考えて使う、
 *   今後コインを使うことがないなら使い切ってもいい」）＝**コインの収支**。
 *
 * - **使う枚数**＝ルリグデッキに残っているベット・アンコール・コインを払う能力・グロウコスト ＋ いまのルリグと場のシグニ・手札のコインを払う能力。
 * - **得る枚数**＝これからグロウするルリグの印刷コインと、払わずに得る【出】・ターン開始時の【自】。
 * - 値段が付くのは「使う枚数 − これから得る枚数」まで＝**余る分は0点**（惜しまずに使う・払って買い足さない）。
 * - 🆕**払いきれない使い道は数えない**（ユーザー指示「今後コインを使うことはないのに温存しない」）＝残り1枚で、使い道が2枚のベットだけ・もう増えないなら0点。
 *   使い終わった《ゲーム１回》の能力も数えない。
 *
 * ⚠見るのは自分のカードだけ。使用の可否は判定しない（gate の仕事）＝枚数の見積もりだけ。
 * ⚠何度でも使える能力は、残りのゲームで2回と見積もる（《ゲーム１回》は1回）。払って得る【出】は「得る枚数」に入れない（払うかどうかを決める側だから）。
 */
interface CoinFlow { onUse: number[]; ability: { cost: number; effect: CardEffect }[]; onPlay: number[]; gainOnPlay: number; gainPerTurn: number }
const REPEAT_USES = 2;
const flowMemo = new WeakMap<readonly CardEffect[], CoinFlow>();

function gainOf(action: unknown): number {
  const a = action as { type?: string; owner?: string; count?: unknown; steps?: unknown[] } | undefined;
  if (a?.type === 'GAIN_COIN') return a.owner === 'opponent' ? 0 : typeof a.count === 'number' ? a.count : 0;
  return a?.type === 'SEQUENCE' ? (a.steps ?? []).reduce((n: number, s) => n + gainOf(s), 0) : 0;
}

function flowOf(effects: readonly CardEffect[]): CoinFlow {
  const hit = flowMemo.get(effects);
  if (hit) return hit;
  const f: CoinFlow = { onUse: [], ability: [], onPlay: [], gainOnPlay: 0, gainPerTurn: 0 };
  for (const e of effects) {
    const c = e.cost;
    const bet = c?.betOptions;
    if (bet) f.onUse.push(bet.options.length > 0 ? Math.min(...bet.options) : 1);
    if (c?.encoreCost?.coins) f.onUse.push(c.encoreCost.coins);
    const onPlay = e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY');
    if (typeof c?.coin === 'number' && c.coin > 0) {
      if (onPlay) f.onPlay.push(c.coin);
      else f.ability.push({ cost: c.coin, effect: e });
    }
    if (!c && e.effectType === 'AUTO') {
      if (onPlay) f.gainOnPlay += gainOf(e.action);
      else if (e.timing?.includes('ON_TURN_START')) f.gainPerTurn += gainOf(e.action);
    }
  }
  flowMemo.set(effects, f);
  return f;
}

const sum = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0);

/** これから使う枚数・得る枚数・次のグロウで得る枚数（`uses`＝使い道1つずつの枚数）。 */
export function coinBudget(
  st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>, countKeys = true,
): { spend: number; income: number; nextIncome: number; uses: number[] } {
  const card = (id: string) => cardOf(cardMap, id) ?? cardMap.get(id);
  const level = (id: string | undefined) => parseInt((id ? card(id)?.Level : undefined) ?? '0', 10) || 0;
  const center = st.field.lrig.at(-1);
  const now = level(center);
  const uses: number[] = [];
  let income = 0;
  const abilityUses = (f: CoinFlow) => f.ability.flatMap(a => a.effect.usageLimit !== 'once_per_game' ? Array.from({ length: REPEAT_USES }, () => a.cost)
    : usedCount(st.game_actions_done, a.effect) > 0 ? [] : [a.cost]);
  // 同じレベルのルリグが2枚あっても乗るのは1枚＝レベルごとに多いほうだけ数える。
  const byLevel = new Map<number, { uses: number[]; gain: number }>();
  for (const id of st.lrig_deck) {
    const c = card(id), f = flowOf(effectsOf(id));
    // 🔴2026-12-27＝**キーを置くコイン**も使い道（旧は数えず、ほかへ使い切ってキーを置けなくなっていた・`coinKeyCost`）。
    if (c?.Type !== 'ルリグ') { uses.push(...(countKeys && c?.Type === 'キー' ? [parseCoinCost(c.Cost ?? '')] : []), ...f.onUse, ...abilityUses(f), ...f.onPlay); continue; }
    const lv = level(id);
    if (lv <= now) continue;
    const cur = byLevel.get(lv) ?? { uses: [], gain: 0 };
    const mine = [...abilityUses(f), ...f.onPlay, parseCoinCost(c.GrowCost)];
    byLevel.set(lv, {
      uses: sum(mine) > sum(cur.uses) ? mine : cur.uses,
      gain: Math.max(cur.gain, f.gainOnPlay + f.gainPerTurn * REPEAT_USES + (parseInt(c.Coin ?? '', 10) || 0)),
    });
  }
  for (const v of byLevel.values()) { uses.push(...v.uses); income += v.gain; }
  if (center) { const f = flowOf(effectsOf(center)); uses.push(...abilityUses(f)); income += f.gainPerTurn * REPEAT_USES; }
  for (const z of st.field.signi) { const top = z?.at(-1); if (top) uses.push(...abilityUses(flowOf(effectsOf(top)))); }
  for (const id of st.hand) { const f = flowOf(effectsOf(id)); uses.push(...f.onUse, ...f.onPlay, ...abilityUses(f)); }
  return { uses, spend: sum(uses), income, nextIncome: byLevel.get(now + 1)?.gain ?? 0 };
}

/** 値段が付くコインの枚数＝持っている枚数のうち、これから得る分では足りない枚数（次のグロウで上限を超えて捨てる分も除く）。 */
export function usefulCoins(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>, countKeys = true): number {
  const have = st.coins ?? 0;
  if (have <= 0) return 0;
  const b = coinBudget(st, effectsOf, cardMap, countKeys);
  // 手持ちとこれから得る分で実際に払いきれる使い道の合計（部分和）。
  const budget = Math.min(30, have + b.income);
  let sums = 1;
  for (const n of b.uses) if (n > 0 && n <= budget) sums |= sums << n;
  let reach = budget;
  while (reach > 0 && !((sums >>> reach) & 1)) reach--;
  return Math.max(0, Math.min(have, reach - b.income, MAX_COINS - b.nextIncome));
}

/** ベットの値段を引いた増分（解けない札の `null` はそのまま）。 */
export function gainAfterBet(gain: number | null, st: PlayerState, betCoins: number, look: Parameters<typeof coinSpendCost>[2]): number | null {
  return gain === null ? null : gain - betPriceInGain(st, betCoins, look);
}

/** カードを選ぶ段の増分から引く、ベットで払うコインの値段（`coinValue` が0なら引かない＝従来）。 */
export function betPriceInGain(st: PlayerState, betCoins: number, look: Parameters<typeof coinSpendCost>[2]): number {
  return (look.policy ?? DEFAULT_CPU_POLICY).coinValue > 0 ? coinSpendCost(st, betCoins, look) : 0;
}

/**
 * コインを `coins` 枚払うことの値段（ベット・アンコールの判断で「払わない形」と比べるときに引く）。
 * 🔴`scoreCardUseGain` は「払った後の盤面」からの増分を返す＝ベットの支払いは採点に出てこないので、ここで引く。
 * `coinValue` が0なら従来どおり1枚いくらの固定（`betCoinValue`）。
 */
export function coinSpendCost(
  st: PlayerState, coins: number,
  look: { effectsOf: (id: string) => readonly CardEffect[]; cardMap: Map<string, CardData>; policy?: CpuPolicy },
): number {
  if (coins <= 0) return 0;
  const pol = look.policy ?? DEFAULT_CPU_POLICY;
  if (pol.coinValue <= 0) return coins * pol.betCoinValue;
  const left = { ...st, coins: Math.max(0, (st.coins ?? 0) - coins) };
  return (usefulCoins(st, look.effectsOf, look.cardMap, pol.coinKeyCost > 0) - usefulCoins(left, look.effectsOf, look.cardMap, pol.coinKeyCost > 0)) * pol.coinValue;
}
