// 枚数が変わらない入れ替えの点（2026-12-29・CP-37 の残り）。
//
// 🔴旧＝採点は手札・ライフクロスの**枚数**しか見ない＝「相手の手札を見て1枚をデッキの下に置き、相手は1枚引く」（`WDK09-017-E1`）・
//   「ライフクロスを1枚手札に加え、手札を1枚ライフクロスに加える」（`WX02-019-E1`）は必ず0点＝使わないか、どの札を選ぶかが決まらなかった。
// ■ 効果を最後まで解いたとき（`cpuLookahead.runToDone`）に、解く前と後を比べた点を**先読みの盤面**に持たせ、`evaluateBoard` が足す。
//   先読みの盤面は本番へ書き戻さない＝対戦の状態には出ない。
// ⚠中身を評価するのは**CPU に見えた札だけ**（対話の候補に出た札・自分の手札や公開されている場所から来た札）＝それ以外は平均と見て0点。
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';
import { cardStrength } from './cpuCardStrength';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';

/** 先読みの盤面（`PlayerState`）に載せる印。 */
type SimState = PlayerState & { sim_quiet_gain?: number };
export const quietGainOf = (st: PlayerState): number => (st as SimState).sim_quiet_gain ?? 0;

/** ライフバースト1枚の点と、中身の分からないライフクロス1枚に期待する分（デッキの半分がライフバースト）。 */
const BURST = 1500, BURST_AVG = 750;
/** 引いた札と要らない札を取り替えた1枚の点。 */
const LOOT = 300;

export interface QuietCtx {
  cardMap: Map<string, CardData>;
  effectsOf: (id: string) => readonly CardEffect[];
  policy?: CpuPolicy;
  /** 対話に出た札の番号を含む文字列（`JSON.stringify(pending)` をつないだもの）。 */
  seen: string;
}

const shown = (seen: string, id: string): boolean => {
  for (let at = seen.indexOf(id); at >= 0; at = seen.indexOf(id, at + 1)) if (!/\d/.test(seen[at + id.length] ?? '')) return true;
  return false;
};

/** 効果の持ち主（`me`）から見た入れ替えの点。 */
function gainOf(me0: PlayerState, them0: PlayerState, me: PlayerState, them: PlayerState, c: QuietCtx): number {
  const W = (c.policy ?? DEFAULT_CPU_POLICY).boardWeights;
  const diff = (a: readonly string[], b: readonly string[]) => { const s = new Set(b); return a.filter(x => !s.has(x)); };
  const burst = (id: string) => { const b = cardOf(c.cardMap, id)?.LifeBurst?.trim(); return (b && b !== '-' && b !== '0' ? BURST : 0) - BURST_AVG; };
  let v = 0;
  // 自分の手札＝選んで手放した札と引いた札の取り替え。
  const handIn = diff(me.hand, me0.hand), handOut = diff(me0.hand, me.hand);
  const dropped = handOut.filter(id => me.trash.includes(id) || me.deck.includes(id) || me.life_cloth.includes(id) || me.energy.includes(id));
  v += Math.min(handIn.length, dropped.length) * LOOT;
  // ライフクロス＝枚数が減った（増えた）分は枚数の点が数える。ここは中身だけ。
  const openCards = new Set([...me0.hand, ...me0.trash, ...me0.energy, ...them0.trash, ...them0.energy]);
  const lifeSwap = (before: PlayerState, after: PlayerState): number => {
    const known = (id: string) => openCards.has(id) || shown(c.seen, id);
    return diff(after.life_cloth, before.life_cloth).filter(known).reduce((n, id) => n + burst(id), 0)
      - diff(before.life_cloth, after.life_cloth).filter(id => shown(c.seen, id)).reduce((n, id) => n + burst(id), 0);
  };
  v += lifeSwap(me0, me) - lifeSwap(them0, them);
  // 相手の手札＝見えた札の強さ（平均との差）。
  const out = diff(them0.hand, them.hand).filter(id => shown(c.seen, id)), into = diff(them.hand, them0.hand).filter(id => shown(c.seen, id));
  if (out.length > 0 || into.length > 0) {
    const strength = (id: string) => Math.max(0, cardStrength(cardOf(c.cardMap, id), c.effectsOf(id), 'deploy', undefined, c.policy));
    const pool = [...new Set([...them0.hand.filter(id => shown(c.seen, id)), ...into])];
    const avg = pool.reduce((n, id) => n + strength(id), 0) / pool.length || 1;
    const quality = (id: string) => (Math.max(-1, Math.min(1, strength(id) / avg - 1)) + (cardOf(c.cardMap, id)?.Guard === '1' ? 0.5 : 0)) * W.hand * 0.5;
    v += out.reduce((n, id) => n + quality(id), 0) - into.reduce((n, id) => n + quality(id), 0);
  }
  return v;
}

/** 解いた盤面に入れ替えの点を載せる（点が無ければそのまま）。 */
export function withQuietGain<T extends { cpu: PlayerState; opp: PlayerState }>(before: T, end: T, c: QuietCtx): T {
  const w = (c.policy ?? DEFAULT_CPU_POLICY).peekSwap;
  if (w <= 0) return end;
  const v = gainOf(before.cpu, before.opp, end.cpu, end.opp, c) * w;
  return v === 0 ? end : { ...end, cpu: { ...end.cpu, sim_quiet_gain: quietGainOf(end.cpu) + v } as SimState };
}
