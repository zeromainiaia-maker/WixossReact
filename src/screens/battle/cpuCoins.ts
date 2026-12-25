import type { CardData, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';
import { cardOf } from '../../engine/execUtils';
import { MAX_COINS } from '../../engine/coinGain';
import { parseCoinCost } from './costs';

/**
 * 🆕2026-12-25（CP-20・ユーザー指示「デッキ全体でコインの取得と使用個数を比べてから考えて使う、
 *   今後コインを使うことがないなら使い切ってもいい」）＝**コインの収支**。
 *
 * - **使う枚数**＝ルリグデッキに残っているベット・アンコール・コインを払う能力・グロウコスト ＋ いまのルリグと場のシグニ・手札のコインを払う能力。
 * - **得る枚数**＝これからグロウするルリグの印刷コインと、払わずに得る【出】・ターン開始時の【自】。
 * - 値段が付くのは「使う枚数 − これから得る枚数」まで＝**余る分は0点**（惜しまずに使う・払って買い足さない）。
 *
 * ⚠見るのは自分のカードだけ。使用の可否は判定しない（gate の仕事）＝枚数の見積もりだけ。
 * ⚠何度でも使える能力は、残りのゲームで2回と見積もる（《ゲーム１回》は1回）。払って得る【出】は「得る枚数」に入れない（払うかどうかを決める側だから）。
 */
interface CoinFlow { onUse: number; ability: number; onPlay: number; gainOnPlay: number; gainPerTurn: number }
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
  const f: CoinFlow = { onUse: 0, ability: 0, onPlay: 0, gainOnPlay: 0, gainPerTurn: 0 };
  for (const e of effects) {
    const c = e.cost;
    const bet = c?.betOptions;
    if (bet) f.onUse += bet.options.length > 0 ? Math.min(...bet.options) : 1;
    f.onUse += c?.encoreCost?.coins ?? 0;
    const onPlay = e.effectType === 'AUTO' && !!e.timing?.includes('ON_PLAY');
    if (typeof c?.coin === 'number' && c.coin > 0) {
      if (onPlay) f.onPlay += c.coin;
      else f.ability += c.coin * (e.usageLimit === 'once_per_game' ? 1 : REPEAT_USES);
    }
    if (!c && e.effectType === 'AUTO') {
      if (onPlay) f.gainOnPlay += gainOf(e.action);
      else if (e.timing?.includes('ON_TURN_START')) f.gainPerTurn += gainOf(e.action);
    }
  }
  flowMemo.set(effects, f);
  return f;
}

/** これから使う枚数・得る枚数・次のグロウで得る枚数。 */
export function coinBudget(
  st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>,
): { spend: number; income: number; nextIncome: number } {
  const card = (id: string) => cardOf(cardMap, id) ?? cardMap.get(id);
  const level = (id: string | undefined) => parseInt((id ? card(id)?.Level : undefined) ?? '0', 10) || 0;
  const center = st.field.lrig.at(-1);
  const now = level(center);
  let spend = 0, income = 0;
  // 同じレベルのルリグが2枚あっても乗るのは1枚＝レベルごとに多いほうだけ数える。
  const byLevel = new Map<number, { spend: number; gain: number }>();
  for (const id of st.lrig_deck) {
    const c = card(id), f = flowOf(effectsOf(id));
    if (c?.Type !== 'ルリグ') { spend += f.onUse + f.ability + f.onPlay; continue; }
    const lv = level(id);
    if (lv <= now) continue;
    const cur = byLevel.get(lv) ?? { spend: 0, gain: 0 };
    byLevel.set(lv, {
      spend: Math.max(cur.spend, f.ability + f.onPlay + parseCoinCost(c.GrowCost)),
      gain: Math.max(cur.gain, f.gainOnPlay + f.gainPerTurn * REPEAT_USES + (parseInt(c.Coin ?? '', 10) || 0)),
    });
  }
  for (const v of byLevel.values()) { spend += v.spend; income += v.gain; }
  if (center) { const f = flowOf(effectsOf(center)); spend += f.ability; income += f.gainPerTurn * REPEAT_USES; }
  for (const z of st.field.signi) { const top = z?.at(-1); if (top) spend += flowOf(effectsOf(top)).ability; }
  for (const id of st.hand) { const f = flowOf(effectsOf(id)); spend += f.onUse + f.onPlay + f.ability; }
  return { spend, income, nextIncome: byLevel.get(now + 1)?.gain ?? 0 };
}

/** 値段が付くコインの枚数＝持っている枚数のうち、これから得る分では足りない枚数（次のグロウで上限を超えて捨てる分も除く）。 */
export function usefulCoins(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], cardMap: Map<string, CardData>): number {
  const have = st.coins ?? 0;
  if (have <= 0) return 0;
  const b = coinBudget(st, effectsOf, cardMap);
  return Math.max(0, Math.min(have, b.spend - b.income, MAX_COINS - b.nextIncome));
}
