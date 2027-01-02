// 🆕2026-12-13＝「このスペルを使用する際、使用コストとして追加で〜（してもよい）」＝**使用時（カットインの前）に払う**追加コスト。
//
// 🔴旧＝効果の解決中に `STUB{OPTIONAL_COST}` で払っていた（`WXK03-023`／エクシード4・7の11枚／`WD23-044-EA`／`WX16-048`／
//   `WX21-Re18`）＝相手のカットインを見てから払うかを決められ、打ち消されれば払わずに済んだ。
// ⚠**人間（`SpellCastModal`）・CPU（`cpuTurn`）・実行（`performSpell`）が同じ関数を通る**＝候補・有効な選び方・支払いを割らない。
// ⚠【ウィルス】（`oppVirusRemove`）はゾーンごとの個数を選ぶので、既存の `WX15-067` と同じ `virusRemovalByZone` で受ける（ここは候補を持たない）。
import type { CardData, PlayerState } from '../../../types';
import type { AdditionalUseCostSpec, CardEffect } from '../../../types/effects';
import { getCardNum } from '../../../engine/effectExecutor';
import { exceedPoolOf, paySelectedExceed } from './costs';

/** そのスペルの追加コスト（無ければ null）。 */
export function additionalUseCostOf(cardNum: string, effectsMap: Map<string, CardEffect[]>): AdditionalUseCostSpec | null {
  for (const e of effectsMap.get(getCardNum(cardNum)) ?? []) {
    if (e.cost?.additionalUseCost) return e.cost.additionalUseCost;
  }
  return null;
}

/** 支払いに選べるカード（instanceId）。`handIdx`＝使うスペル自身の手札の位置（捨てる候補から外す）。 */
export function additionalUseCostCandidates(spec: AdditionalUseCostSpec, my: PlayerState, handIdx: number): string[] {
  switch (spec.kind) {
    case 'exceed': return exceedPoolOf(my);
    case 'handDiscard': return my.hand.filter((_, i) => i !== handIdx);
    case 'underSigniTrash': return my.field.signi.flatMap(s => (s && s.length > 1 ? s.slice(0, -1) : []));
    case 'energyTrash': return [...my.energy];
    case 'oppVirusRemove': return [];
  }
}

/** 選び方の枚数の幅（0＝払わない）。 */
export function additionalUseCostRange(spec: AdditionalUseCostSpec, candidateCount: number): { min: number; max: number } {
  const max = spec.atLeast ? candidateCount : Math.min(spec.count, candidateCount);
  const min = spec.upTo ? 1 : spec.count;
  return { min, max };
}

/** 選んだ枚数が支払いとして成り立つか（0枚＝払わない。`mandatory` は0を認めない）。 */
export function additionalUseCostSelectionValid(spec: AdditionalUseCostSpec, picks: readonly string[], candidates: readonly string[]): boolean {
  if (picks.some(p => !candidates.includes(p)) || new Set(picks).size !== picks.length) return false;
  if (picks.length === 0) return !spec.mandatory;
  if (spec.upTo) return picks.length <= spec.count;
  if (spec.atLeast) return picks.length >= spec.count;
  return picks.length === spec.count;
}

/** 払えるか（`mandatory` の札はこれが偽なら使えない）。 */
export function additionalUseCostPayable(spec: AdditionalUseCostSpec, my: PlayerState, handIdx: number): boolean {
  if (spec.kind === 'oppVirusRemove') return true;
  const n = additionalUseCostCandidates(spec, my, handIdx).length;
  return spec.upTo ? n >= 1 : n >= spec.count;
}

/**
 * 追加コストを払った盤面を返す（不正な選択は null）。
 * ⚠**手札を捨てる形は呼び手（`performSpell`）の捨て札の経路に合流させる**＝ここでは手札を触らない
 *   （手札の位置がずれる・「捨てたとき」の記録を二重にしないため）。返す `handDiscardPicks` を呼び手が捨てる。
 */
export function payAdditionalUseCost(
  my: PlayerState, spec: AdditionalUseCostSpec, picks: readonly string[], handIdx: number, cardMap: Map<string, CardData>,
): { state: PlayerState; paidCards: string[]; handDiscardPicks: string[]; log: string | null } | null {
  const cands = additionalUseCostCandidates(spec, my, handIdx);
  if (!additionalUseCostSelectionValid(spec, picks, cands)) return null;
  if (picks.length === 0) return { state: my, paidCards: [], handDiscardPicks: [], log: null };
  const names = picks.map(n => cardMap.get(getCardNum(n))?.CardName ?? n).join('・');
  switch (spec.kind) {
    case 'exceed': {
      const pool = exceedPoolOf(my);
      const paid = paySelectedExceed(my, spec.count, new Set(picks.map(n => pool.indexOf(n))));
      return paid ? { state: paid, paidCards: [...picks], handDiscardPicks: [], log: `使用時の追加コスト：エクシード${spec.count}（${names}）` } : null;
    }
    case 'handDiscard':
      return { state: my, paidCards: [...picks], handDiscardPicks: [...picks], log: `使用時の追加コスト：手札を${picks.length}枚捨てる（${names}）` };
    case 'underSigniTrash': {
      const set = new Set(picks);
      const signi = my.field.signi.map(s => (s ? [...s.slice(0, -1).filter(n => !set.has(n)), s[s.length - 1]] : s)) as (string[] | null)[];
      return { state: { ...my, trash: [...my.trash, ...picks], field: { ...my.field, signi } }, paidCards: [...picks], handDiscardPicks: [],
        log: `使用時の追加コスト：シグニの下から${picks.length}枚をトラッシュへ（${names}）` };
    }
    case 'energyTrash': {
      const set = new Set(picks);
      // 「これの使用コストとして追加で〈色〉のカードがトラッシュに置かれた場合」（`COST_ENERGY_TRASHED_COLOR`）の材料。
      const colors = [...new Set(picks.flatMap(n => ((cardMap.get(n) ?? cardMap.get(getCardNum(n)))?.Color ?? '').match(/白|赤|青|緑|黒/g) ?? []))];
      return { state: { ...my, energy: my.energy.filter(n => !set.has(n)), trash: [...my.trash, ...picks], last_cost_energy_trash_colors: colors },
        paidCards: [...picks], handDiscardPicks: [], log: `使用時の追加コスト：エナゾーンから${picks.length}枚をトラッシュへ（${names}）` };
    }
    case 'oppVirusRemove': return null;
  }
}

/**
 * CPU の選び方＝払えるなら払う（任意の追加コストは効果を強くするだけ）。
 * - 「まで」は払える最大まで／「以上」はエナの色を1枚ずつ（色ごとに効果が増える `WX21-Re18`）・下限に届かなければ残りで埋める。
 * - 手札を捨てる形は手札の最後の札（使うスペル以外）。
 */
export function cpuAdditionalUseCostPicks(spec: AdditionalUseCostSpec, my: PlayerState, handIdx: number, cardMap: Map<string, CardData>): string[] {
  const cands = additionalUseCostCandidates(spec, my, handIdx);
  if (spec.kind === 'oppVirusRemove' || !additionalUseCostPayable(spec, my, handIdx)) return [];
  if (spec.kind === 'handDiscard') {
    // 手札が使うスペル1枚だけ（捨てると手札が0）でも払う＝原文の強化を取る。候補の末尾から。
    return cands.slice(-spec.count);
  }
  if (spec.atLeast) {
    const picks: string[] = [];
    const seen = new Set<string>();
    for (const n of cands) {
      const cols = ((cardMap.get(n) ?? cardMap.get(getCardNum(n)))?.Color ?? '').match(/白|赤|青|緑|黒/g) ?? [];
      if (cols.some(c => !seen.has(c))) { picks.push(n); cols.forEach(c => seen.add(c)); }
    }
    for (const n of cands) if (picks.length < spec.count && !picks.includes(n)) picks.push(n);
    return picks.length >= spec.count ? picks : [];
  }
  return cands.slice(0, Math.min(spec.count, cands.length));
}
