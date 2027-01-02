import type { CardData, PlayerState } from '../../../types';
import type { EncoreCostSpec } from '../../../types/effects';
import { keySlotCardNums } from '../../../engine/effectEngine';
import { cardOf, matchesFilter } from '../../../engine/execUtils';
import { quotedNames } from '../../../engine/movedNamesLog';
import { centerLrigUnderPoolOf, coinPayableFor, payCenterLrigUnder } from './costs';
import { removeKeyToLrigTrash } from '../rules/keyZone';

/**
 * 🆕2026-12-15＝【アンコール】の**エナ以外の支払い**（コイン・センタールリグの下・キー・手札）を1か所に集めたもの。
 * 使うのは3つ＝通常の使用（`performArts`）・スペルカットインでの使用（`performCutinUse`）・CPU の判断（`cpuArtsDeclare.ts`）。
 * 🔴スペルカットインの窓は人間にもアンコールを宣言する口が無かった（`WX13-015` はこの窓でしか使えない札＝一度も戻せなかった）。
 */

/** 手札から捨てられる札か（「手札から＜美巧＞のシグニを１枚捨てる」）。 */
export function encoreHandCandidate(spec: EncoreCostSpec, cardNum: string, cardMap: Map<string, CardData>): boolean {
  const h = spec.handDiscardSigni;
  const c = cardOf(cardMap, cardNum);
  return !!h && c?.Type === 'シグニ' && (!h.story || matchesFilter(c, { story: h.story }));
}

/** エナ以外の部分を払えるか（`reservedCoins`＝同時に宣言しているベットの枚数）。 */
export function encorePayable(my: PlayerState, spec: EncoreCostSpec, cardMap: Map<string, CardData>, reservedCoins = 0): boolean {
  return (spec.coins === 0 || (coinPayableFor(my, 'arts') && (my.coins ?? 0) >= spec.coins + reservedCoins))
    && centerLrigUnderPoolOf(my).length >= (spec.exceed ?? 0)
    && (!spec.trashOwnKey || keySlotCardNums(my).length > 0)
    && (!spec.handDiscardSigni || my.hand.filter(n => encoreHandCandidate(spec, n, cardMap)).length >= spec.handDiscardSigni.count);
}

/** センタールリグの下・キーの支払い（コインと手札は使用の経路がまとめて払う）。払えなければ `null`。 */
export function payEncoreZones(
  state: PlayerState, spec: EncoreCostSpec, cardMap: Map<string, CardData>, underIndices?: Set<number>, keyId?: string,
): { state: PlayerState; logs: string[] } | null {
  let st = state;
  const logs: string[] = [];
  if (spec.exceed) {
    const pool = centerLrigUnderPoolOf(st);
    // 未指定（CPU）は古い側から。
    const idx = underIndices ?? new Set(Array.from({ length: Math.min(spec.exceed, pool.length) }, (_, i) => i));
    const after = payCenterLrigUnder(st, spec.exceed, idx);
    if (!after) return null;
    st = after;
    logs.push(`アンコール：センタールリグの下から${spec.exceed}枚をルリグトラッシュに置いた：${quotedNames([...idx].map(i => pool[i]), cardMap)}`);
  }
  if (spec.trashOwnKey) {
    // 「キー１枚を」＝持ち主が選ぶ（未指定＝CPU・1枚しか無いときは先頭）。
    const key = keyId ?? keySlotCardNums(st)[0];
    if (!key) return null;
    const r = removeKeyToLrigTrash(st.field, st.lrig_trash, key);
    if (!r.removed) return null;
    st = { ...st, field: r.field, lrig_trash: r.lrigTrash };
    logs.push(`アンコール：キーを場からルリグトラッシュに置いた：${quotedNames([key], cardMap)}`);
  }
  return { state: st, logs };
}
