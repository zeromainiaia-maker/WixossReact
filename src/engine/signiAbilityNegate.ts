// 🆕2026-12-30（公式FAQ `WXDi-P08-044`）＝**「対戦相手のシグニの【自】【出】【起】能力が発動する場合、このシグニの下からカードN枚を
//   トラッシュに置いてもよい。そうした場合、代わりに発動したその能力は何もしない。」**
// 🔴旧＝【常】の中に「コストを払って能力を失わせる」手順が書かれているだけで、どこからも実行されず**一度も働かなかった**。
// 🔑`blockAction.ts` の「支払わないかぎり何もしない」と同じく、**スタック解決の1点**で能力を包む：
//   - 能力は「発動はする」＝《ターン1回》は消費され、コストも戻らない（公式FAQ）。
//   - 場以外のシグニの能力にも使える（公式FAQ《凶魔　ガミジン》）／【ランサー】などのキーワードには使えない。
//   - 下に足りる枚数が無ければ使えない（公式FAQ＝1枚だけでは使えない）。
import { checkActiveCondition, collectContinuousAbilitiesRemovedSigni } from './effectEngine';

import { perCardLossOf } from './abilityStamps';
import { fieldSigniStacks } from './cheerZoneView';
import { isSigniType } from '../utils/cardType';
import type { CardData, PlayerState } from '../types';
import type { CardEffect, EffectAction, StubAction } from '../types/effects';

export const SIGNI_ABILITY_NEGATE_STUB = 'NEGATE_OPP_SIGNI_ABILITY_BY_UNDER_TRASH';

/** この能力が打ち消しの対象か＝シグニ（レゾナ）の【自】【出】【起】。ライフバーストは含まない。 */
export function isNegatableSigniAbility(effect: CardEffect, hostCardNum: string, cardMap: Map<string, CardData>): boolean {
  if (effect.effectType !== 'AUTO' && effect.effectType !== 'ACTIVATED') return false;
  return isSigniType((cardMap.get(hostCardNum) ?? cardMap.get(hostCardNum.split('#')[0]))?.Type);
}

/** いま打ち消しを使えるシグニ（個体番号と置く枚数）。`declarer`＝宣言する側、`abilityOwner`＝能力を発動した側。 */
export function signiAbilityNegaters(
  declarer: PlayerState, abilityOwner: PlayerState, isDeclarerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { cardNum: string; count: number }[] {
  if (declarer.all_cont_effects_negated) return [];
  const out: { cardNum: string; count: number }[] = [];
  let lost: Set<string> | null = null;
  for (const stack of fieldSigniStacks(declarer)) {
    const top = stack?.at(-1);
    if (!stack || !top || perCardLossOf(declarer, top)) continue;
    for (const e of effectsMap.get(top) ?? []) {
      const a = e.action as StubAction;
      if (e.effectType !== 'CONTINUOUS' || a.type !== 'STUB' || a.id !== SIGNI_ABILITY_NEGATE_STUB) continue;
      const count = a.underTrashCount ?? 0;
      if (count <= 0 || stack.length - 1 < count) continue;
      if (!checkActiveCondition(e.activeCondition, declarer, abilityOwner, isDeclarerTurn, cardMap, top)) continue;
      lost ??= collectContinuousAbilitiesRemovedSigni(declarer, abilityOwner, isDeclarerTurn, effectsMap, cardMap, '常');
      if (!lost.has(top)) out.push({ cardNum: top, count });
    }
  }
  return out;
}

/** 能力の解決を「対戦相手が打ち消すかどうかを選ぶ」で包む。 */
export function wrapSigniAbilityNegate(effect: CardEffect, negaters: { cardNum: string; count: number }[]): CardEffect {
  const ask: StubAction = { type: 'STUB', id: 'INTERNAL_ASK_NEGATE_ABILITY', negaters, negatedAction: effect.action };
  return { ...effect, action: ask as EffectAction };
}
