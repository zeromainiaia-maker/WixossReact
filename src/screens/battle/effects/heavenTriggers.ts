// 《ヘブン》＝クロスしているシグニの一方がアタックしてダウンし、その組が全部ダウン状態になった。
//
// 🔴2026-12-29（公式FAQ `WX08-024`）＝「「アタックしたとき」や「《ヘブン》したとき」…は、そのシグニが正面のシグニとバトルを行ったり、
//   対戦相手にダメージを与えたりするより先に、解決されます。《羅石サンスト》…アサシンを得ますので、正面のシグニとバトルを行うことなく…」。
//   🔴旧＝バトルの解決（`resolveSigniBattle`）の後で収集していた＝ヘブンで得た【アサシン】も、正面をどかす能力も、そのアタックに間に合わなかった。
//   ⇒ アタック宣言（`performSigniAttack`）で「アタックしたとき」と同じ段に積む。無効にされるアタックでも、宣言してダウンすれば《ヘブン》する。
import type { CardData, PlayerState, StackEntry } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { cardHasCrossIcon, collectCrossGroups } from '../../../engine/effectEngine';
import { cardOf, matchesFilter } from '../../../engine/effectExecutor';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { signiStackAt } from '../../../engine/cheerZone';
import { liveAutoEffectsOf, triggerGateOk, type TrigCtx } from '../../../engine/triggerCollect';
import { usageIdOf, usedCount } from '../../../engine/usageKey';
import { generateUUID } from '../battleUtils';

export interface HeavenResult {
  entries: StackEntry[];
  /** `heaven_state` と《ターン１回》の消費を書いた後の盤面。 */
  state: PlayerState;
  /** ヘブンしたシグニ。 */
  cards: string[];
}

/**
 * `my`＝アタックしたシグニがダウンした後の盤面・`zoneIndex`＝アタックしたシグニのゾーン。ヘブンしないなら `null`。
 * 🔴2026-12-21（公式FAQ `WX25-P1-054`）＝《ヘブン》するのは**アタックしたシグニとクロスしている組**がダウンしたとき。
 */
export function collectHeaven(
  my: PlayerState, op: PlayerState, zoneIndex: number, attackerId: string, trigCtx: TrigCtx,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): HeavenResult | null {
  const attacker = signiStackAt(my, zoneIndex)?.at(-1);
  if (!attacker || !cardHasCrossIcon(cardMap.get(attacker))) return null;
  const groups = collectCrossGroups(my, cardMap)
    .filter(g => g.includes(zoneIndex) && g.every(z => my.field.signi_down?.[z] ?? false));
  const zones = [0, 1, 2].filter(z => groups.some(g => g.includes(z)));
  if (zones.length < 2) return null;
  const cards = zones.map(z => (my.field.signi[z] ?? []).at(-1)).filter((n): n is string => !!n);
  const isActive = trigCtx.activeUserId === attackerId;
  const used: string[] = [];
  // 🔴2026-12-14＝《ターン１回》＝アップして再びヘブンしても2回目は発動しない。
  const gateOk = (e: CardEffect, num: string): boolean => {
    if (!triggerGateOk(trigCtx, e, my, op, attackerId, num)) return false;
    const max = e.usageLimit === 'once_per_turn' ? 1 : e.usageLimit === 'twice_per_turn' ? 2 : Infinity;
    if (max === Infinity) return true;
    if (usedCount([...(my.actions_done ?? []), ...used], e) >= max) return false;
    used.push(usageIdOf(e));
    return true;
  };
  const heavenEffectsOf = (num: string) => liveAutoEffectsOf({ effectsMap, cardMap }, num, my, op, isActive)
    .filter(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_HEAVEN'));
  const entries: StackEntry[] = [];
  const push = (e: CardEffect, num: string, what: string) => entries.push({
    id: generateUUID(), playerId: attackerId, cardNum: num, effectId: e.effectId,
    label: `${cardOf(cardMap, num)?.CardName ?? num} の【自】効果（${what}）`, effect: e,
  } satisfies StackEntry);

  // 「このシグニが《ヘブン》したとき」＝ヘブンしたシグニ自身（味方監視は下で拾う＝ここで拾うと二重に発動する）。
  for (const num of cards) {
    for (const e of heavenEffectsOf(num)) {
      if ((e.triggerScope ?? 'self') === 'self' && gateOk(e, num)) push(e, num, 'ヘブン');
    }
  }
  // 「あなたの〔色の〕シグニが《ヘブン》したとき」＝ルリグや場の他のシグニ。ヘブン1回につき1度・色の条件はヘブンしたどれかが一致すればよい。
  const lrigTop = my.field.lrig.at(-1);
  const watchers = [...fieldSigniStacks(my).flatMap(st => (st?.at(-1) ? [st.at(-1)!] : [])), ...(lrigTop ? [lrigTop] : [])];
  for (const num of watchers) {
    for (const e of heavenEffectsOf(num)) {
      if (e.triggerScope !== 'any_ally' && e.triggerScope !== 'any') continue;
      if (e.triggerFilter) {
        const { excludeSelf, ...rest } = e.triggerFilter;
        if (excludeSelf && cards.every(n => n === num)) continue;
        if (Object.keys(rest).length > 0 && !cards.some(n => matchesFilter(cardOf(cardMap, n), rest))) continue;
      }
      if (gateOk(e, num)) push(e, num, '味方がヘブン');
    }
  }
  const heavenState = [...(my.field.heaven_state ?? [false, false, false])];
  zones.forEach(z => { heavenState[z] = true; });
  return {
    entries, cards,
    state: {
      ...my, field: { ...my.field, heaven_state: heavenState },
      ...(used.length > 0 ? { actions_done: [...(my.actions_done ?? []), ...used] } : {}),
    },
  };
}
