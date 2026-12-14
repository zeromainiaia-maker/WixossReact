import type { CardData, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';
import { cpuHandDiscardOrder, cpuLrigLevelOf } from './cpuHandLimit';
import { applyCostScalingTerms, betOptionsOf, boostCostOf, coinPayableFor, declaredChooseMaxOf, declaredChooseScalingOf, encoreCostOf, energyCostToString } from './costs';
import { encoreHandCandidate, encorePayable, payEncoreZones } from './encoreCost';
import { withCpuHandDiscard } from './cpuUseTimeCost';

/**
 * 🆕2026-12-15（`O-592`／`O-593`）＝CPU が**アーツの使用時に宣言するもの**＝【アンコール】32枚・【ブースト】5枚・
 * 「選んだ数だけコストが変わる」5枚（`WX13-003`・`WX20-Re20`・`WX22-016`・`PR-K056`・`WXK05-002`）。
 *
 * 🔴旧＝CPU は一度も宣言しなかった＝アンコールで手元に残せるアーツを毎回使い切り、ブーストの強い側を使わず、
 *   数を選ぶ5枚は**増えるコストを払わずに全部の選択肢を選んでいた**（人間より安い）。
 * 🔑ここが作るのは「宣言の形とそのコスト」だけ。どの形が得かは `listCpuArts` が先読みで比べる。
 */
export interface CpuArtsDeclare {
  encore?: true;
  /** アンコールのコストで捨てる手札の位置（`performArts` の `discardIndices`）。 */
  encoreDiscard?: Set<number>;
  boosting?: true;
  declaredChooseCount?: number;
}

export interface CpuArtsForm {
  /** この形で払うエナ。 */
  cost: string;
  betCoins: number;
  /** この宣言のために払うコイン（採点で値段を引く）。 */
  coins: number;
  declare: CpuArtsDeclare;
}

export interface CpuArtsFormInput {
  card: CardData;
  my: PlayerState;
  opponent: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  baseCost: string;
  blockedSelf: ReadonlySet<string>;
  /** 借りた相手のアーツ（アンコールしても相手のルリグデッキへ戻るだけ＝宣言しない）。 */
  borrowed: boolean;
  keepBonus?: (id: string) => number;
}

const blocked = (p: CpuArtsFormInput, id: string) => (p.my.blocked_actions?.includes(id) ?? false) || p.blockedSelf.has(id);

/** 数を宣言する札の形（数が小さい順・宣言が要らない札は `null`）。ベットした枚数まで宣言できる形（`WX22-016`）は枚数も組み合わせる。 */
export function cpuDeclaredCountForms(p: CpuArtsFormInput): CpuArtsForm[] | null {
  const terms = declaredChooseScalingOf(p.card.CardNum, p.effectsMap);
  if (!terms) return null;
  const costFor = (n: number) => applyCostScalingTerms(p.baseCost, terms, { ...p.my, declared_choose_count: n }, p.opponent, p.cardMap) ?? p.baseCost;
  if (terms.some(t => t.declaredMaxFromBet)) {
    const canBet = betOptionsOf(p.card.CardNum, p.effectsMap).variable && !blocked(p, 'BET') && coinPayableFor(p.my, 'arts');
    const maxBet = canBet ? Math.min(5, p.my.coins ?? 0) : 0;
    const out: CpuArtsForm[] = [];
    for (let bet = 0; bet <= maxBet; bet++) {
      for (let n = 0; n <= bet; n++) out.push({ cost: costFor(n), betCoins: bet, coins: bet, declare: { declaredChooseCount: n } });
    }
    return out;
  }
  const max = declaredChooseMaxOf(p.card.CardNum, p.effectsMap) ?? 0;
  return Array.from({ length: max }, (_, i) => ({ cost: costFor(i + 1), betCoins: 0, coins: 0, declare: { declaredChooseCount: i + 1 } }));
}

/** 宣言しても・しなくても使える札の「宣言する形」（アンコール・ブースト）。 */
export function cpuOptionalDeclareForms(p: CpuArtsFormInput): CpuArtsForm[] {
  const out: CpuArtsForm[] = [];
  const boost = boostCostOf(p.card.CardNum, p.effectsMap);
  if (boost.length > 0) {
    out.push({ cost: p.baseCost + energyCostToString(boost), betCoins: 0, coins: 0, declare: { boosting: true } });
  }
  const enc = encoreCostOf(p.card.CardNum, p.effectsMap);
  if (enc && !p.borrowed && !blocked(p, 'ENCORE') && encorePayable(p.my, enc, p.cardMap)) {
    const need = enc.handDiscardSigni?.count ?? 0;
    const discard = need > 0
      ? cpuHandDiscardOrder(p.my.hand, p.cardMap, id => p.effectsMap.get(id) ?? [], p.keepBonus, undefined, cpuLrigLevelOf(p.my, p.cardMap), p.my.field)
        .filter(i => encoreHandCandidate(enc, p.my.hand[i], p.cardMap)).slice(0, need)
      : [];
    out.push({
      cost: p.baseCost + energyCostToString(enc.energy), betCoins: 0, coins: enc.coins,
      declare: { encore: true, ...(need > 0 ? { encoreDiscard: new Set(discard) } : {}) },
    });
  }
  return out;
}

/** 宣言した直後の盤面（探索・先読み用。本番は `performArts`）。エナとベットのコインは呼び出し側が払う。 */
export function withCpuArtsDeclare(
  my: PlayerState, cardNum: string, declare: CpuArtsDeclare | undefined,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]> | undefined,
): PlayerState {
  if (!declare || !effectsMap) return my;
  let st: PlayerState = {
    ...my,
    is_boosting_this_effect: declare.boosting ? true : undefined,
    declared_choose_count: declare.declaredChooseCount,
  };
  const enc = declare.encore ? encoreCostOf(cardNum, effectsMap) : null;
  if (!enc) return st;
  if (declare.encoreDiscard) st = withCpuHandDiscard(st, declare.encoreDiscard);
  st = { ...st, coins: Math.max(0, (st.coins ?? 0) - enc.coins), coins_paid_this_turn: (st.coins_paid_this_turn ?? 0) + enc.coins };
  return payEncoreZones(st, enc, cardMap)?.state ?? st;
}
