// 場のシグニ上限（LIMIT_ALL_FIELD_N）と fieldTrashGroups コストの判定。BattleScreen.tsx から Stage 0 で抽出。
import type { PlayerState, CardData } from '../../../types';
import { cardOf, matchesFilter } from '../../../engine/effectExecutor';
import { matchesStateFilter } from '../../../engine/effectEngine';
import { isSelfTrashBanned } from '../../../engine/zoneColors';
import { canAssignSelectionGroups, matchSelectionGroups } from '../../../engine/execUtils';

export function fieldTrashSelectableZones(
  cost: { count: number; filter?: import('../../../types/effects').TargetFilter; excludeSelf?: boolean } | undefined,
  state: PlayerState,
  cardMap: Map<string, CardData>,
  sourceZone?: number,
  /** 行き先がトラッシュではない（バニッシュ・デッキの上・ルリグトラッシュ）＝「自分でトラッシュに置けない」の対象外。 */
  notTrash = false,
): number[] {
  if (!cost) return [];
  return [0, 1, 2].filter(zi => {
    const top = state.field.signi[zi]?.at(-1);
    if (!top || (cost.excludeSelf && zi === sourceZone)) return false;
    if (!notTrash && isSelfTrashBanned(cardMap, top)) return false;
    return matchesStateFilter(state, zi, cost.filter, cardMap)
      && (!cost.filter || matchesFilter(cardOf(cardMap, top), cost.filter));
  });
}

export function fieldTrashGroupsSelectableZones(
  groups: { count: number; filter?: import('../../../types/effects').TargetFilter }[] | undefined,
  state: PlayerState,
  cardMap: Map<string, CardData>,
): number[] {
  if (!groups?.length) return [];
  return [0, 1, 2].filter(zi => {
    const top = state.field.signi[zi]?.at(-1);
    if (!top || isSelfTrashBanned(cardMap, top)) return false;
    return groups.some(g => matchesStateFilter(state, zi, g.filter, cardMap)
      && (!g.filter || matchesFilter(cardOf(cardMap, top), g.filter)));
  });
}

/**
 * `fieldTrash` / `fieldTrashGroups` の**選択が支払いとして成立しているか**。
 * 🆕**`upToCount`（「N体まで」）**を honor する（2026-09-07・§5.3 `O-271`）＝
 * 🔴無いと「N体ちょうど」しか通らず、**原文が可変枚数の札は N 体いないと撃てない**過小実行になる。
 */
export function fieldTrashSelectionSatisfied(
  cost: { count: number; filter?: import('../../../types/effects').TargetFilter; excludeSelf?: boolean; upToCount?: true } | undefined,
  groups: { count: number; filter?: import('../../../types/effects').TargetFilter }[] | undefined,
  selectedZones: number[],
  state: PlayerState,
  cardMap: Map<string, CardData>,
  sourceZone?: number,
): boolean {
  if (groups?.length) return fieldTrashGroupsSatisfied(groups, selectedZones, state.field.signi, cardMap);
  if (!cost) return selectedZones.length === 0;
  const selectable = new Set(fieldTrashSelectableZones(cost, state, cardMap, sourceZone));
  const countOk = cost.upToCount ? selectedZones.length <= cost.count : selectedZones.length === cost.count;
  return countOk && selectedZones.every(zi => selectable.has(zi));
}

// LIMIT_ALL_FIELD_N: すべてのプレイヤーのシグニ場出し数上限を継続STUBから算出（WX04-005-E3）。
// 自分／相手いずれかのセンタールリグが当該STUBを持てば両者に適用。最小値を採用。無ければ3。
export function computeFieldSigniLimit(
  myState: PlayerState,
  opState: PlayerState,
  effMap: Map<string, import('../../../types/effects').CardEffect[]>,
  getCardNumFn: (id: string) => string,
): number {
  const fromLrig = (state: PlayerState): number | null => {
    const top = state.field.lrig.at(-1);
    if (!top) return null;
    let lim: number | null = null;
    for (const e of (effMap.get(top) ?? effMap.get(getCardNumFn(top)) ?? [])) {
      if (e.effectType !== 'CONTINUOUS') continue;
      const act = e.action as import('../../../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      const mm = act.id.match(/^LIMIT_ALL_FIELD_(\d+)$/);
      if (mm) { const v = parseInt(mm[1], 10); lim = lim === null ? v : Math.min(lim, v); }
    }
    return lim;
  };
  const vals = [fromLrig(myState), fromLrig(opState)].filter((x): x is number => x !== null);
  return vals.length > 0 ? Math.min(...vals) : 3;
}

// 割り当て（各カードは1群だけ）が存在し、余分な選択がないことを確認する。
// 各選択ゾーンを、まだ枠の残るグループへ貪欲に割り当て、全グループが充足し、かつ余分な選択がないことを確認する。
export function fieldTrashGroupsSatisfied(
  groups: { count: number; filter?: import('../../../types/effects').TargetFilter }[],
  selectedZones: number[],
  fieldSigni: (string[] | null)[],
  cardMap: Map<string, CardData>,
): boolean {
  // 🆕2026-12-06（§5.8 `WX04-040`）＝両方の群に当たるカード（＜アーム/ウェポン＞）があるので、選んだ順の貪欲ではなく
  //   割り当てが存在するかで見る（旧＝［アーム/ウェポン, アーム］を選ぶと前者がアーム枠を取って不成立になった）。
  const tops: string[] = [];
  for (const zi of selectedZones) { const top = fieldSigni[zi]?.at(-1); if (!top || isSelfTrashBanned(cardMap, top)) return false; tops.push(top); }
  if (tops.length !== groups.reduce((sum, g) => sum + g.count, 0)) return false;
  return canAssignSelectionGroups(tops, groups, cardMap);
}

// 場に fieldTrashGroups を充足するシグニ構成が存在するか（支払可否）。
export function fieldTrashGroupsAffordable(
  groups: { count: number; filter?: import('../../../types/effects').TargetFilter }[],
  fieldSigni: (string[] | null)[],
  cardMap: Map<string, CardData>,
): boolean {
  // 🆕2026-12-06（§5.8 `WX04-040`）＝割り当てを探す（旧＝候補の少ない群からの貪欲）。
  const tops = [0, 1, 2].map(zi => fieldSigni[zi]?.at(-1));
  return matchSelectionGroups(3, groups, (zi, gi) => !!tops[zi] && !isSelfTrashBanned(cardMap, tops[zi])
    && (!groups[gi].filter || matchesFilter(cardOf(cardMap, tops[zi]!), groups[gi].filter))) !== null;
}

// 🆕2026-12-05＝旧 `reduceFieldSigniToLimit`（どれを残すかを自動で決める）は削除した＝どこからも呼ばれておらず、
//   グロウ時の後始末は `performGrow` が持ち主に選ばせる（`__field_limit_trash__`）。効果での配置は `engine/deployLimit.allFieldSigniLimit`。
