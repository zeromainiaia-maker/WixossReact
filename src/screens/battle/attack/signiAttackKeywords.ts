import { keywordGrantAt, keywordSurvives, lossOfRemoved, mergeLoss, perCardLossOf } from '../../../engine/abilityStamps';
import type { CardData, PlayerState } from '../../../types';
import type { GrantKeywordAction } from '../../../types/effects';
import { hasApplicableAssassin, hasKeyword, isKeywordAbilityRemoved, isSelfOwnedKeywordGrant } from '../../../utils/keywords';
import { activeFieldGrantKeywordsForSigni, collectContinuousAbilitiesRemovedSigni } from '../../../engine/effectEngine';
import type { CardEffect } from '../../../types/effects';
import { acAll } from '../../../engine/effectConditions';

export interface SigniAttackKeywordState {
  isAssassin: boolean;
  isLancer: boolean;
  lancerKeywords: string[];
  isSLancer: boolean;
  isDoubleCrush: boolean;
  isTripleCrush: boolean;
  isShoot: boolean;
}

/** シグニアタック解決が実際に消費するキーワードを1か所で判定する純関数。 */
export function getSigniAttackKeywordState(
  cardNum: string,
  attacker: PlayerState,
  defender: PlayerState,
  cardMap: Map<string, CardData>,
  effectivePowers: Map<string, number>,
  continuousKeywords: Iterable<string> = [],
  /**
   * 🆕§5.3 `O-543`＝正面のシグニ（条件付き【アサシン（X）】は**正面**が X のときだけ成立）。
   * 省略＝従来どおり場全体（正面を知らない呼び出し元の互換）。`null`＝正面が空。
   */
  defenderFrontNum?: string | null,
  /**
   * 🆕2026-12-06（§5.8 `WX18-038-E1`）＝**【常】による能力の喪失**（「【チャーム】が付いている対戦相手のシグニは能力を失い」・
   *   「凍結状態の〜」・「このシグニの正面の〜」）も見る材料。🔴旧＝状態に記録された `abilities_removed` しか見ず、
   *   印刷の【ランサー】等がそのまま効いていた。
   */
  removalCtx?: { effectsMap: Map<string, CardEffect[]>; isAttackerTurn: boolean },
): SigniAttackKeywordState {
  // 🆕2026-12-06（§5.8 `WX05-019`）＝喪失の時点（1回きり＋【常】）＝失った後に得たキーワードは残す。
  let loss = perCardLossOf(attacker, cardNum);
  let cont: ReturnType<typeof collectContinuousAbilitiesRemovedSigni> | undefined;
  if (removalCtx) {
    cont = collectContinuousAbilitiesRemovedSigni(attacker, defender, removalCtx.isAttackerTurn, removalCtx.effectsMap, cardMap, '常', 'ATTACK_SIGNI');
    loss = mergeLoss(loss, lossOfRemoved(cont, cardNum));
  }
  if (loss && !attacker.abilities_removed?.includes(cardNum)) {
    attacker = { ...attacker, abilities_removed: [...(attacker.abilities_removed ?? []), cardNum] };
  }
  // 🔴2026-12-06＝能力を失ったシグニは【常】由来のキーワード（`continuousKeywords`）も持たない（旧＝素通り）。
  //   ⚠呼び出し側の `continuousKeywords` は付与の時点を持たない＝失っていれば落とす（`collectContinuousGrantedKeywords` 経由の分は時点つきで別に入る）。
  const lostAll = !!loss;
  const activeFieldKeywords = activeFieldGrantKeywordsForSigni(attacker, defender, cardNum, cardMap, cont);
  const continuous = (lostAll ? [] : [...continuousKeywords])
    .filter(keyword => !isKeywordAbilityRemoved(cardNum, keyword, attacker.keyword_abilities_removed));
  const has = (keyword: string): boolean =>
    hasKeyword(cardNum, keyword, cardMap,
      attacker.keyword_grants, undefined,
      attacker.keyword_grants_until_opp_turn, activeFieldKeywords,
      attacker.abilities_removed, attacker.keyword_abilities_removed, { state: attacker, loss })
    || continuous.some(value => value === keyword || value.startsWith(`${keyword}:`));

  const kwSurvive = (store: string) => (kw: string) => keywordSurvives(loss, keywordGrantAt(attacker, store, cardNum, kw), kw);
  const attackKeywords = new Set<string>([
    ...(attacker.keyword_grants?.[cardNum] ?? []).filter(kwSurvive('keyword_grants')),
    ...(attacker.keyword_grants_until_opp_turn?.[cardNum] ?? []).filter(kwSurvive('keyword_grants_until_opp_turn')),
    ...activeFieldKeywords,
    ...continuous,
    ...((lostAll ? [] : cardMap.get(cardNum)?.effects ?? [])
      .filter(effect => effect.effectType === 'CONTINUOUS' && effect.action.type === 'GRANT_KEYWORD' && !acAll(effect)
        && isSelfOwnedKeywordGrant(effect.action as GrantKeywordAction))
      .map(effect => (effect.action as GrantKeywordAction).keyword)),
  ].filter(keyword => !isKeywordAbilityRemoved(cardNum, keyword, attacker.keyword_abilities_removed)));

  return {
    // 🆕2026-12-06＝能力を失っていても、失った後に得た【アサシン】は効く（`attackKeywords` は喪失の後のものだけ）。
    isAssassin:
      // ⚠`attacker` も渡す＝「あなたの手札がN枚以下であるかぎり」（`selfHandLte`）は**アタック側**の条件（§6.4 O-28）。
      hasApplicableAssassin(attackKeywords, defender, cardMap, effectivePowers, attacker, defenderFrontNum, cardNum),
    isLancer: has('ランサー'),
    lancerKeywords: [...attackKeywords].filter(keyword => keyword === 'ランサー' || keyword.startsWith('ランサー:')),
    isSLancer: has('Sランサー'),
    isDoubleCrush: has('ダブルクラッシュ'),
    isTripleCrush: has('トリプルクラッシュ'),
    isShoot: has('シュート'),
  };
}
