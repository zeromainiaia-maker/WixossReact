import type { CardData, PlayerState } from '../../../types';
import { cardOf } from '../../../engine/execUtils';
import { dropUnboundLrigGrants } from '../../../engine/grantedStore';
import { effectiveLrigClass } from '../play/growLogic';

export type AssistSide = 'l' | 'r';

/**
 * 場に「完全に同一のルリグタイプ」を持つルリグが並んでいる状態。
 * `forced`＝センタールリグと同じ＝選択の余地なくルリグトラッシュへ／`choice`＝アシストルリグどうしが同じ＝持ち主がどちらか1体を選ぶ。
 */
export interface LrigTypeClash { forced: AssistSide[]; choice: AssistSide[] }

const typeKey = (cls: string | undefined): string =>
  [...new Set((cls ?? '').split(/[/／]/).map(s => s.trim()).filter(s => s && s !== '-'))].sort().join('/');

/**
 * 🆕2026-12-26（§5.3 `O-618`・公式FAQ `WX24-P2-043`・RULES `R-47`）＝同じルリグタイプのルリグが場に並んだときのルール処理。
 * ＜タマ＞と＜タマ/イオナ＞のような一部だけの一致は対象外（公式FAQ＝「完全に同一のルリグタイプ」）。
 */
export function lrigTypeClashOf(owner: PlayerState, cardMap: Map<string, CardData>): LrigTypeClash | null {
  const l = owner.field?.assist_lrig_l?.at(-1), r = owner.field?.assist_lrig_r?.at(-1);
  if (!l && !r) return null;
  const c = owner.field.lrig.at(-1);
  const center = c ? typeKey(effectiveLrigClass(owner, cardOf(cardMap, c)?.CardClass)) : '';
  const left = l ? typeKey(cardOf(cardMap, l)?.CardClass) : '', right = r ? typeKey(cardOf(cardMap, r)?.CardClass) : '';
  const forced: AssistSide[] = [];
  if (center && left === center) forced.push('l');
  if (center && right === center) forced.push('r');
  if (forced.length > 0) return { forced, choice: [] };
  return left && left === right ? { forced: [], choice: ['l', 'r'] } : null;
}

/** 持ち主に問えないとき（CPU）に落とすほう＝レベルの低いほう（同じなら左）。 */
export function pickLrigTypeClashSide(owner: PlayerState, cardMap: Map<string, CardData>): AssistSide {
  const lv = (s?: string[]) => parseInt((s?.at(-1) ? cardOf(cardMap, s.at(-1)!)?.Level : '') ?? '', 10) || 0;
  return lv(owner.field.assist_lrig_r) < lv(owner.field.assist_lrig_l) ? 'r' : 'l';
}

/** アシストルリグを、下のカードごとルリグトラッシュに置く。 */
export function trashAssistLrigs(owner: PlayerState, sides: readonly AssistSide[]): PlayerState {
  let st = owner;
  for (const side of sides) {
    const key = side === 'l' ? 'assist_lrig_l' as const : 'assist_lrig_r' as const;
    const stack = st.field[key] ?? [];
    if (stack.length === 0) continue;
    st = { ...st, lrig_trash: [...st.lrig_trash, ...stack], field: { ...st.field, [key]: [], [`${key}_down`]: false, [`${key}_frozen`]: false } };
  }
  return st === owner ? owner : dropUnboundLrigGrants(st);
}
