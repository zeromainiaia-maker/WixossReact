// 場のシグニ上限（LIMIT_ALL_FIELD_N）と fieldTrashGroups コストの判定。BattleScreen.tsx から Stage 0 で抽出。
import type { PlayerState, CardData } from '../../types';
import { getCardNum, matchesFilter } from '../../engine/effectExecutor';
import { matchesStateFilter } from '../../engine/effectEngine';

export function fieldTrashSelectableZones(
  cost: { count: number; filter?: import('../../types/effects').TargetFilter; excludeSelf?: boolean } | undefined,
  state: PlayerState,
  cardMap: Map<string, CardData>,
  sourceZone?: number,
): number[] {
  if (!cost) return [];
  return [0, 1, 2].filter(zi => {
    const top = state.field.signi[zi]?.at(-1);
    if (!top || (cost.excludeSelf && zi === sourceZone)) return false;
    return matchesStateFilter(state, zi, cost.filter)
      && (!cost.filter || matchesFilter(cardMap.get(getCardNum(top)), cost.filter));
  });
}

export function fieldTrashGroupsSelectableZones(
  groups: { count: number; filter?: import('../../types/effects').TargetFilter }[] | undefined,
  state: PlayerState,
  cardMap: Map<string, CardData>,
): number[] {
  if (!groups?.length) return [];
  return [0, 1, 2].filter(zi => {
    const top = state.field.signi[zi]?.at(-1);
    if (!top) return false;
    return groups.some(g => matchesStateFilter(state, zi, g.filter)
      && (!g.filter || matchesFilter(cardMap.get(getCardNum(top)), g.filter)));
  });
}

/**
 * `fieldTrash` / `fieldTrashGroups` の**選択が支払いとして成立しているか**。
 * 🆕**`upToCount`（「N体まで」）**を honor する（2026-09-07・§5.3 `O-271`）＝
 * 🔴無いと「N体ちょうど」しか通らず、**原文が可変枚数の札は N 体いないと撃てない**過小実行になる。
 */
export function fieldTrashSelectionSatisfied(
  cost: { count: number; filter?: import('../../types/effects').TargetFilter; excludeSelf?: boolean; upToCount?: true } | undefined,
  groups: { count: number; filter?: import('../../types/effects').TargetFilter }[] | undefined,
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
  effMap: Map<string, import('../../types/effects').CardEffect[]>,
  getCardNumFn: (id: string) => string,
): number {
  const fromLrig = (state: PlayerState): number | null => {
    const top = state.field.lrig.at(-1);
    if (!top) return null;
    let lim: number | null = null;
    for (const e of (effMap.get(top) ?? effMap.get(getCardNumFn(top)) ?? [])) {
      if (e.effectType !== 'CONTINUOUS') continue;
      const act = e.action as import('../../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      const mm = act.id.match(/^LIMIT_ALL_FIELD_(\d+)$/);
      if (mm) { const v = parseInt(mm[1], 10); lim = lim === null ? v : Math.min(lim, v); }
    }
    return lim;
  };
  const vals = [fromLrig(myState), fromLrig(opState)].filter((x): x is number => x !== null);
  return vals.length > 0 ? Math.min(...vals) : 3;
}

// fieldTrashGroups: 選択ゾーン集合が各グループ（異なるフィルタの組。例「＜アーム＞1体＋＜ウェポン＞1体」）を満たすか。
// 各選択ゾーンを、まだ枠の残るグループへ貪欲に割り当て、全グループが充足し、かつ余分な選択がないことを確認する。
export function fieldTrashGroupsSatisfied(
  groups: { count: number; filter?: import('../../types/effects').TargetFilter }[],
  selectedZones: number[],
  fieldSigni: (string[] | null)[],
  cardMap: Map<string, CardData>,
): boolean {
  const remaining = groups.map(g => g.count);
  for (const zi of selectedZones) {
    const top = fieldSigni[zi]?.at(-1);
    if (!top) return false;
    const card = cardMap.get(getCardNum(top));
    let assigned = false;
    for (let gi = 0; gi < groups.length; gi++) {
      if (remaining[gi] <= 0) continue;
      if (!groups[gi].filter || matchesFilter(card, groups[gi].filter)) { remaining[gi]--; assigned = true; break; }
    }
    if (!assigned) return false;
  }
  return remaining.every(r => r === 0);
}

// 場に fieldTrashGroups を充足するシグニ構成が存在するか（支払可否）。候補の少ないグループから貪欲に確保する。
export function fieldTrashGroupsAffordable(
  groups: { count: number; filter?: import('../../types/effects').TargetFilter }[],
  fieldSigni: (string[] | null)[],
  cardMap: Map<string, CardData>,
): boolean {
  const zoneCards = [0, 1, 2].map(zi => { const t = fieldSigni[zi]?.at(-1); return t ? cardMap.get(getCardNum(t)) : undefined; });
  const matchCount = (g: { filter?: import('../../types/effects').TargetFilter }) =>
    [0, 1, 2].filter(zi => zoneCards[zi] && (!g.filter || matchesFilter(zoneCards[zi], g.filter))).length;
  const order = groups.map((_, i) => i).sort((a, b) => matchCount(groups[a]) - matchCount(groups[b]));
  const used = new Set<number>();
  for (const gi of order) {
    let need = groups[gi].count;
    for (let zi = 0; zi < 3 && need > 0; zi++) {
      if (used.has(zi) || !zoneCards[zi]) continue;
      if (!groups[gi].filter || matchesFilter(zoneCards[zi], groups[gi].filter)) { used.add(zi); need--; }
    }
    if (need > 0) return false;
  }
  return true;
}

// 🆕2026-12-05＝旧 `reduceFieldSigniToLimit`（どれを残すかを自動で決める）は削除した＝どこからも呼ばれておらず、
//   グロウ時の後始末は `performGrow` が持ち主に選ばせる（`__field_limit_trash__`）。効果での配置は `engine/deployLimit.allFieldSigniLimit`。
