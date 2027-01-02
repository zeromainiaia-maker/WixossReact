import type { CardData, PlayerState, StackEntry } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardOf } from '../../../engine/execUtils';
import { generateUUID } from '../battleUtils';

/**
 * **「このターン、それらを使用してもよい」で許可されたトラッシュのスペル**（`WX25-P1-022`《ミルルン・ケミストリー》ハプニング）。
 *
 * 公式FAQ＝コストは支払う・「通常通りスペルを使用できるタイミングであれば」使える ⇒ **使えるかは手札のスペルと同じ `checkSpellUse`** で見る
 * （メインフェイズ・限定条件・使用条件・使用の禁止）。画面のボタンと CPU がこの一覧を共有する。
 * ⚠カードはトラッシュに置いたまま。使ってトラッシュを離れた時点で許可が消える（`reduceBattle` の `settleUsePermits`）。
 */
export interface GrantedTrashSpell { instId: string; from: 'self' | 'opponent'; card: CardData }

export function listGrantedTrashSpells(my: PlayerState, op: PlayerState, cardMap: Map<string, CardData>): GrantedTrashSpell[] {
  return (my.trash_spells_usable_this_turn ?? []).flatMap(({ cardNum, from }) => {
    const card = (from === 'self' ? my : op).trash.includes(cardNum) ? cardOf(cardMap, cardNum) : undefined;
    return card?.Type === 'スペル' ? [{ instId: cardNum, from, card }] : [];
  });
}

/** 許可されたスペルを使うスタックの1件。支払い（と「使用しない」）は解決のときに聞く。 */
export function grantedTrashSpellEntry(playerId: string, s: GrantedTrashSpell): StackEntry {
  const effectId = `GRANTED-USE-${s.instId}`;
  return {
    id: generateUUID(), playerId, cardNum: s.instId, effectId, label: `${s.card.CardName} を使用（コストを支払う）`,
    effect: {
      effectId, effectType: 'ACTIVATED', duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
      action: { type: 'STUB', id: 'USE_SPELL_FROM_TRASH_PAYING_COST', value: 'picked', carriedCardNum: s.instId,
        ...(s.from === 'opponent' ? { value2: 'opp_trash' } : {}) },
    } as unknown as CardEffect,
  };
}
