/**
 * エナゾーンの【マルチエナ】＝**いま持っているかを決める唯一の場所**（2026-12-23）。
 *
 * 公式FAQ（`WX19-002`・`WXK03-002`）＝「失う」と「持つ／得る」が両方あるときは**後から出たほうが勝つ**。
 * 「失い、**新たに得られない**」（`WX19-002`）は「得る」を止めるが、「**持つ**」（`WX05-006`・`WX01-027`）は止められない。
 * 公式FAQ（`WX24-P3-042`・`WXDi-P05-008`・`WX26-P2-047`）＝エナ全体に与える効果は、後から置かれたカードにも及ぶ。
 *
 * 順番は `PlayerState.color_change_seq` の `m:…` の鍵（書き手は `controller/colorChange.ts` の `settleColorChangeSeq`）。
 * 鍵がまだ無いもの＝いま適用されたばかり（いちばん新しい）。
 */
import type { CardData, PlayerState } from '../types';
import type { CardEffect } from '../types/effects';
import { activeKeyAbilitySources, checkActiveCondition } from './effectEngine';
import { centerLrigAbilitiesLost, grantSurvives, keywordGrantAt, perCardLossOf } from './abilityStamps';
import { fieldSigniStacks } from './cheerZoneView';
import { acAll } from './effectConditions';

/** エナ全体に【マルチエナ】を与える／失わせる常時能力を持つカード（golden が live の宣言と一致を検査する）。 */
export const ENA_MULTI_CARDS: ReadonlySet<string> = new Set([
  'WX01-027', 'WX05-006', 'WXK02-022', 'WX19-002', 'WXK03-002', 'WXK11-020',
]);

const MULTI = 'マルチエナ';

/** 失っているか。集合＝失った後に1枚だけ得たカード（それらは持っている）。 */
export type EnaMultiStrip = boolean | ReadonlySet<string>;

type EnaAction = {
  type?: string; id?: string; keyword?: string; holds?: boolean;
  target?: { type?: string; count?: unknown };
  oppEnaMultiStrip?: { noNewGrant?: boolean; effectImmunity?: boolean };
};

/** エナ全体に与える常時能力か。 */
export const isEnaAllMultiGrant = (e: CardEffect): boolean => {
  const a = e.action as EnaAction;
  return e.effectType === 'CONTINUOUS' && a?.type === 'GRANT_KEYWORD' && a.keyword === MULTI && a.target?.count === 'ALL';
};
/** 対戦相手のエナから失わせる常時能力か。 */
export const isEnaMultiStripEffect = (e: CardEffect): boolean => {
  const a = e.action as EnaAction;
  return e.effectType === 'CONTINUOUS' && a?.type === 'STUB' && a.id === 'STRIP_OPP_ENA_MULTI_ENA';
};

/** そのカード自身が【マルチエナ】を持つか（印刷）。 */
export function hasPrintedMultiEna(card: CardData | undefined): boolean {
  if (!card) return false;
  return (card.effects?.some(e => {
    const a = e.action as EnaAction;
    return e.effectType === 'CONTINUOUS' && a.type === 'GRANT_KEYWORD' && a.keyword === MULTI && a.target?.count !== 'ALL';
  }) ?? false)
    // 効果データの無いカード用＝「【常】：【マルチエナ】」の形（「：あなたの〜」で始まる WX01-027 等は当たらない）。
    || (card.EffectText?.includes('：【マルチエナ】') ?? false);
}

type EffectLookup = { get(id: string): CardEffect[] | undefined };

/** いま能力が働いている発生源（場のシグニ・センタールリグ・キー）と、条件を満たす該当の能力。 */
function sources(
  holder: PlayerState, other: PlayerState, holderTurn: boolean, effects: EffectLookup, cardMap: Map<string, CardData>,
  pick: (e: CardEffect) => boolean,
): { key: string; action: EnaAction }[] {
  const lrig = holder.field.lrig?.at(-1);
  const ids = [
    ...fieldSigniStacks(holder).map(s => s?.at(-1)).filter(n => !!n && !perCardLossOf(holder, n)),
    lrig && !centerLrigAbilitiesLost(holder) && !perCardLossOf(holder, lrig) ? lrig : undefined,
    ...activeKeyAbilitySources(holder),
  ].filter((n): n is string => !!n);
  return ids.flatMap(n => (effects.get(n) ?? effects.get(n.split('#')[0]) ?? [])
    .filter(e => pick(e) && (!acAll(e) || checkActiveCondition(acAll(e)!, holder, other, holderTurn, cardMap, n)))
    .map(e => ({ key: `m:${n}`, action: e.action as EnaAction })));
}

/** `payer` のエナの【マルチエナ】＝全部が持つか／失っているか。 */
export function resolveEnaMulti(
  payer: PlayerState, opponent: PlayerState, isPayerTurn: boolean, effects: EffectLookup, cardMap: Map<string, CardData>,
): { all: boolean; stripped: EnaMultiStrip } {
  const at = (st: PlayerState, key: string): number => st.color_change_seq?.[key] ?? Infinity;
  const strips = sources(opponent, payer, !isPayerTurn, effects, cardMap, isEnaMultiStripEffect);
  const lastStrip = Math.max(-1, ...strips.map(s => at(opponent, s.key)));
  const noNew = strips.some(s => s.action.oppEnaMultiStrip?.noNewGrant);
  // 🔴2026-12-30（公式FAQ `WXK11-020`）＝「対戦相手の効果を受けない」エナは、`payer` の効果では【マルチエナ】を持つことも得ることもない（順番によらない）。
  const immune = strips.some(s => s.action.oppEnaMultiStrip?.effectImmunity);
  const wins = (key: string, holds: boolean): boolean => strips.length === 0 || (!immune && (holds || !noNew) && at(payer, key) > lastStrip);
  const all = sources(payer, opponent, isPayerTurn, effects, cardMap, isEnaAllMultiGrant).some(s => wins(s.key, !!s.action.holds))
    || (!!payer.game_energy_all_multi_ena && wins('m:game', false))
    || (!!payer.turn_energy_all_multi_ena && wins(`m:turn:${payer.turn_energy_all_multi_ena}`, false));
  // 🔴2026-12-28＝能力を失ったエナのカード（`SPDi47-01`・`WX24-P4-013`）は、印刷の【マルチエナ】も持たない（旧＝《サーバント》で何色でも払えた）。
  if (!all && strips.length === 0 && payer.energy.some(n => perCardLossOf(payer, n))) {
    const has = (n: string) => !perCardLossOf(payer, n) && hasPrintedMultiEna(cardMap.get(n));
    const granted = grantedMultiEnergy(payer).filter(n => grantSurvives(perCardLossOf(payer, n), keywordGrantAt(payer, 'keyword_grants', n, MULTI)));
    // エナの代わりに払える、手札・トラッシュ・場のカードは印刷のまま。
    return { all, stripped: new Set([...granted, ...[...payer.energy, ...payer.hand, ...payer.trash, ...fieldSigniStacks(payer).flatMap(s => s ?? [])].filter(has)]) };
  }
  if (all || strips.length === 0) return { all, stripped: false };
  const alive = grantedMultiEnergy(payer).filter(n => wins(`m:c:${n}`, false));
  return { all: false, stripped: alive.length > 0 ? new Set(alive) : true };
}

/** 1枚だけ【マルチエナ】を得たエナのカード。 */
const grantedMultiEnergy = (st: PlayerState): string[] =>
  Object.keys(st.keyword_grants ?? {}).filter(n => st.keyword_grants![n].includes(MULTI) && st.energy.includes(n));

/** いま新しく得ることを止められているか（「新たに得られない」）。 */
export function enaMultiGrantBlocked(
  payer: PlayerState, opponent: PlayerState, isPayerTurn: boolean, effects: EffectLookup, cardMap: Map<string, CardData>,
): boolean {
  return sources(opponent, payer, !isPayerTurn, effects, cardMap, isEnaMultiStripEffect).some(s => s.action.oppEnaMultiStrip?.noNewGrant);
}

/** 1回きりの付与の、順番の鍵。 */
export function enaMultiGrantKeys(st: PlayerState): string[] {
  return [
    ...(st.game_energy_all_multi_ena ? ['m:game'] : []),
    ...(st.turn_energy_all_multi_ena ? [`m:turn:${st.turn_energy_all_multi_ena}`] : []),
    ...grantedMultiEnergy(st).map(n => `m:c:${n}`),
  ];
}

/** エナのカードのうち、印刷と違う状態のもの（番号 → いま持っているか）。 */
export function enaMultiOverrides(
  payer: PlayerState, opponent: PlayerState, isPayerTurn: boolean, effects: EffectLookup, cardMap: Map<string, CardData>,
): Map<string, boolean> {
  const out = new Map<string, boolean>();
  if (payer.energy.length === 0) return out;
  const { all, stripped } = resolveEnaMulti(payer, opponent, isPayerTurn, effects, cardMap);
  const granted = new Set(grantedMultiEnergy(payer));
  for (const n of payer.energy) {
    const printed = hasPrintedMultiEna(cardMap.get(n));
    const now = stripped ? stripped !== true && stripped.has(n) : all || printed || granted.has(n);
    if (now !== printed) out.set(n, now);
  }
  return out;
}
