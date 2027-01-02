import type { CardData, PlayerState, SigniAttackBan } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { gainedStubsOf, gainedStubsOfLrigs } from '../../../engine/effectEngine';
import { parsePowerVal } from '../battleUtils';

/** 得た能力（下の2）を読むための材料。アタックするプレイヤーの対戦相手と、画面の合成済み効果表。 */
export interface AttackBanEnv { defender: PlayerState; effectsMap: Map<string, CardEffect[]> }

/**
 * 「このターン、対戦相手は〈条件〉のシグニでアタックできない」の判定（§6.4 O-3）。
 *
 * ⚠**禁止条件はアタッカー側の state に載る**（`signi_attack_bans_this_turn`）。
 *   課した側に載せると `signiAttackGate` が defender を引き回す羽目になり、
 *   さらに `_this_turn` の turn-end 失効レジストリ（`turnScopedState.ts`）にも乗らない。
 *
 * 🆕2026-12-22（§5.3 `O-605`）＝制限の出どころは3つ：
 *   1. `signi_attack_bans_this_turn`＝「このターン、〜でアタックできない」（能力ではない）
 *   2. アタックするカード自身が**得た**「【常】：…アタックできない。」（`GAINED_ATTACK_BAN`）
 *   3. 対戦相手のルリグが**得た**「【常】：対戦相手は…アタックできない。」（`GAINED_OPP_ATTACK_BAN`）
 *   2・3 は付与の表（`granted_effects*`）にある＝持ち主が能力を失えば消える。
 */

/** ban が指すシグニゾーン（指さなければ undefined＝全ゾーン）。 */
const banZonesOf = (ban: SigniAttackBan, attacker: PlayerState): number[] | undefined =>
  ban.zoneSource === 'gate' ? (attacker.signi_gate_zones ?? []) : ban.zones;

/** ban 1件が、いまアタックしようとしているシグニに掛かるか。 */
function banMatches(
  ban: SigniAttackBan,
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower: number | undefined,
): boolean {
  // ゾーン限定（「**中央の**シグニゾーンにあるシグニでアタックできない」＝§6.4 O-33）。
  // 🔑**ゾーン添字は判定地点で引く**＝ban に焼き込むと、掛けたあとにシグニが移動／入れ替わったとき
  //   「いま中央にいるシグニ」ではなく「掛けた時点の1枚」に化ける（原文はゾーンに掛かる制限）。
  // ⚠ゾーンが取れない（＝場のシグニでない＝ルリグ判定経路）ときは掛けない＝過少側に倒す。
  // 「【ゲート】があるシグニゾーンにあるシグニ」＝**動的**ゾーン（§6.4 O-33 据置分・続き508）。
  // 🔑ゾーン集合も判定地点で引く＝ban を張ったあとに【ゲート】が置かれ／消えても追随する
  //   （原文は「【ゲート】がある」という現在形の条件で、掛けた時点の写しではない）。
  const banZones = banZonesOf(ban, attacker);
  if (banZones) {
    const zi = attacker.field.signi.findIndex(stack => stack?.at(-1) === attackerNum);
    if (zi < 0 || !banZones.includes(zi)) return false;
  }
  if (ban.cardNums && !ban.cardNums.includes(attackerNum)) return false;
  // 「選んだシグニ**以外**でアタックできない」＝除外リストに載っていないものだけ止める（§6.4 O-3）。
  if (ban.exceptCardNums && ban.exceptCardNums.includes(attackerNum)) return false;
  if (ban.level !== undefined) {
    const lv = parseInt(cardMap.get(attackerNum)?.Level ?? '', 10);
    if (!Number.isFinite(lv) || lv !== ban.level) return false;
  }
  if (ban.powerDiffersFromPrinted) {
    const printed = parsePowerVal(cardMap.get(attackerNum)?.Power);
    // 実効パワーが取れない走査（引き落とし地点など）では表記パワーへフォールバックする＝一致扱い＝掛からない。
    if ((effectivePower ?? printed) === printed) return false;
  }
  return true;
}

const bansOf = (stubs: { gainedBan?: SigniAttackBan }[]): SigniAttackBan[] => stubs.flatMap(s => (s.gainedBan ? [s.gainedBan] : []));

/** プレイヤー単位の制限（1・3）。 */
function playerBans(attacker: PlayerState, cardMap: Map<string, CardData>, env: AttackBanEnv | undefined): SigniAttackBan[] {
  return [
    ...(attacker.signi_attack_bans_this_turn ?? []),
    ...(env ? bansOf(gainedStubsOfLrigs(env.defender, attacker, false, 'GAINED_OPP_ATTACK_BAN', cardMap)) : []),
  ];
}

/**
 * ゾーンに掛かっているアタックの制限（盤面の印＝`zoneEffectMarks.ts`）。`later`＝いまは相手のターン＝次の自分のターンで効く。
 * ⚠カードやレベルまで絞る制限は出さない（そのゾーンの全部が止まるわけではない）。
 */
export function zoneAttackBans(
  attacker: PlayerState, isAttackerTurn: boolean, cardMap: Map<string, CardData>, env: AttackBanEnv,
): { zones: number[]; later: boolean; pay?: string }[] {
  const now = attacker.signi_attack_bans_this_turn ?? [];
  return playerBans(attacker, cardMap, env)
    .filter(b => b.appliesTo !== 'LRIG' && !b.cardNums && !b.exceptCardNums && b.level === undefined && !b.powerDiffersFromPrinted)
    // 相手のターンの間に、そのターンで消える制限は出さない（アタックする機会が無い）。
    .filter(b => isAttackerTurn || !now.includes(b) || (b.turnsRemaining ?? 1) > 1)
    .flatMap(b => {
      const pay = [b.unlessPayColorless ? `無×${b.unlessPayColorless}` : '', b.unlessPayHandDiscard ? `手札${b.unlessPayHandDiscard}枚` : '',
        b.unlessPayFieldTrash ? `シグニ${b.unlessPayFieldTrash}体` : ''].filter(Boolean).join('＋');
      const zones = banZonesOf(b, attacker);
      return zones?.length ? [{ zones, later: !isAttackerTurn, ...(pay ? { pay } : {}) }] : [];
    });
}

/** 1〜3 のうち、いまアタックしようとしているカードに掛かっているもの。 */
function matchedBans(
  attacker: PlayerState, attackerNum: string, isLrig: boolean, cardMap: Map<string, CardData>,
  effectivePower: number | undefined, env: AttackBanEnv | undefined,
): SigniAttackBan[] {
  return [
    ...playerBans(attacker, cardMap, env)
      .filter(ban => (ban.appliesTo === 'LRIG') === isLrig && banMatches(ban, attacker, attackerNum, cardMap, effectivePower)),
    ...bansOf(gainedStubsOf(attacker, env?.defender, true, attackerNum, 'GAINED_ATTACK_BAN', cardMap, env?.effectsMap)),
  ];
}

/** いまアタックしようとしているシグニに掛かっている ban をすべて返す。 */
export function matchedSigniAttackBans(
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower: number | undefined,
  env?: AttackBanEnv,
): SigniAttackBan[] {
  return matchedBans(attacker, attackerNum, false, cardMap, effectivePower, env);
}

/** ban の判定に実効パワーが要るか（要らないなら gate はパワー計算を省ける）。 */
export function signiAttackBansNeedPower(attacker: PlayerState, cardMap: Map<string, CardData>, env?: AttackBanEnv): boolean {
  return playerBans(attacker, cardMap, env).some(ban => ban.powerDiffersFromPrinted);
}

/** ban 由来のアタック解除コスト。軸ごとに**合算**する（複数 ban が重なれば全部払う）。 */
export interface SigniAttackBanCost {
  /** エナ（《無》×N）。 */
  colorless: number;
  /** 手札を捨てる枚数（「手札をN枚捨てないかぎり」＝**アタックするごとに**払う）。 */
  handDiscard: number;
  /** 🆕**場のシグニを場からトラッシュに置く体数**（§5.3 `O-222`・ルリグ＝`WX24-P3-049-E1`／シグニ＝「他のシグニ２体」`WX24-P2-010-E1`）。 */
  fieldTrash: number;
}

/** 支払いで解除できる軸を1つでも持っているか（持たない ban＝「アタックできない」だけ）。 */
const hasUnlockAxis = (ban: { unlessPayColorless?: number; unlessPayHandDiscard?: number; unlessPayFieldTrash?: number }): boolean =>
  !!ban.unlessPayColorless || !!ban.unlessPayHandDiscard || !!ban.unlessPayFieldTrash;

/**
 * 掛かっている ban の解除コスト。
 * 支払いで解除できない ban が1つでも掛かっていれば `null`（＝どれだけ払ってもアタック不可）。
 *
 * ⚠**支払い軸が増えたらここに足す**＝呼び出し元（gate／引き落とし）は戻り値の形だけを見る。
 *   軸ごとに別関数を生やすと「片方の軸だけ見る gate」が生まれて無言ですり抜ける。
 */
export function signiAttackBanCost(
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower?: number,
  env?: AttackBanEnv,
): SigniAttackBanCost | null {
  return sumBanCosts(matchedSigniAttackBans(attacker, attackerNum, cardMap, effectivePower, env));
}

function sumBanCosts(bans: SigniAttackBan[]): SigniAttackBanCost | null {
  if (bans.some(ban => !hasUnlockAxis(ban))) return null;
  return {
    colorless: bans.reduce((sum, ban) => sum + (ban.unlessPayColorless ?? 0), 0),
    handDiscard: bans.reduce((sum, ban) => sum + (ban.unlessPayHandDiscard ?? 0), 0),
    fieldTrash: bans.reduce((sum, ban) => sum + (ban.unlessPayFieldTrash ?? 0), 0),
  };
}

/** ban 由来のエナコスト（《無》×N）だけを取り出す薄いラッパ（引き落とし地点用）。 */
export function signiAttackBanColorlessCost(
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower?: number,
  env?: AttackBanEnv,
): number | null {
  const cost = signiAttackBanCost(attacker, attackerNum, cardMap, effectivePower, env);
  return cost === null ? null : cost.colorless;
}

/** ban 由来の手札捨てコスト（掛かっていない／解除不能なら 0）。 */
export function signiAttackBanHandDiscardCost(
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower?: number,
  env?: AttackBanEnv,
): number {
  return signiAttackBanCost(attacker, attackerNum, cardMap, effectivePower, env)?.handDiscard ?? 0;
}

/**
 * ルリグのアタックに掛かっている ban の解除コスト（§6.4 O-28）。
 * 戻り値の意味はシグニ版と同じ＝`null` なら**どれだけ払ってもアタック不可**。
 *
 * ⚠**同じ `signi_attack_bans_this_turn` を読む**（ban の置き場を増やすと turn-end 失効の登録も
 *   `turnScopedState` へ二重に要る＝続き487/489 で3回再発した「失効地点が無い」クラスを招く）。
 *   軸の分離は `appliesTo:'LRIG'` の1キーだけで行う。
 * ⚠ルリグは `cardNums` で名指しされた ban だけが掛かる（レベル／パワー条件はシグニ専用の語彙）。
 */
export function lrigAttackBanCost(
  attacker: PlayerState,
  lrigNum: string | null | undefined,
  cardMap: Map<string, CardData>,
  env?: AttackBanEnv,
): SigniAttackBanCost | null {
  if (!lrigNum) return { colorless: 0, handDiscard: 0, fieldTrash: 0 };
  return sumBanCosts(matchedBans(attacker, lrigNum, true, cardMap, undefined, env));
}

/** 掛かっている ban の表示ラベル（アタックボタンの注記用）。 */
export function signiAttackBanLabels(
  attacker: PlayerState,
  attackerNum: string,
  cardMap: Map<string, CardData>,
  effectivePower?: number,
  env?: AttackBanEnv,
): string[] {
  return matchedSigniAttackBans(attacker, attackerNum, cardMap, effectivePower, env)
    .map(ban => ban.label)
    .filter((label): label is string => !!label);
}
