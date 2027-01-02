/**
 * 🆕2026-12-22（ユーザー要望）＝対戦画面でカードを選ぶときの見た目の決まり（枠の色・大きさ・決定ボタンの色）。
 * 🔑色は2つだけ＝**払う・捨てるカードは赤（`pay`）／それ以外の選択は緑（`pick`）**。画面ごとに色を書かない（golden が見張る）。
 */
import type { CSSProperties } from 'react';
import { C } from '../../../components/BoardComponents';
import { CARD_SIZE } from './cardSizes';

export type PickKind = 'pay' | 'pick';

/** 選ぶカードの大きさ（ゾーンのタイルの画像と同じ）。 */
export const PICK_SIZE = CARD_SIZE.pick;

export const PICK_COLOR: Record<PickKind, string> = { pay: '#f44336', pick: C.success };
/** 選択中のカードにかける膜・選択中のボタンの地。 */
export const PICK_VEIL: Record<PickKind, string> = { pay: 'rgba(244,67,54,0.4)', pick: 'rgba(76,175,80,0.4)' };
export const PICK_TINT: Record<PickKind, string> = { pay: 'rgba(244,67,54,0.2)', pick: 'rgba(76,175,80,0.2)' };

/** 選択中・未選択の枠線。 */
export function pickBorder(selected: boolean, kind: PickKind, idle: string = C.borderCard): string {
  return selected ? `2px solid ${PICK_COLOR[kind]}` : idle;
}

/** 選べるカード1枚の枠。`mark`＝未選択のときの枠の色（マルチエナ・代替など）、`enabled:false`＝選べない（薄く出す）。 */
export function pickCardStyle({ selected, kind = 'pay', mark, enabled = true }: {
  selected: boolean; kind?: PickKind; mark?: string; enabled?: boolean;
}): CSSProperties {
  return {
    position: 'relative', ...PICK_SIZE, boxSizing: 'border-box', borderRadius: 4, flexShrink: 0, overflow: 'hidden',
    border: pickBorder(selected, kind, mark ? `1px solid ${mark}` : C.borderCard),
    cursor: enabled ? 'pointer' : 'default', opacity: enabled || selected ? 1 : 0.35,
  };
}

/** 効果で選ぶカードの色。自分のカードをトラッシュに置く・バニッシュするときだけ `pay`（赤）。 */
export function effectPickKind(actionType: string, candidates: readonly string[], my: {
  hand: readonly string[]; energy: readonly string[]; field: { signi: readonly (readonly string[] | null)[] };
}): PickKind {
  if (actionType !== 'TRASH' && actionType !== 'BANISH') return 'pick';
  const mine = new Set([...my.hand, ...my.energy, ...my.field.signi.flatMap(s => s ?? [])]);
  return candidates.length > 0 && candidates.every(n => mine.has(n)) ? 'pay' : 'pick';
}

/** 決定ボタンの地の色。通常は緑、`danger`＝カードを失う・アタックするなど戻せない決定は赤。 */
export function confirmColor(ready: boolean, danger = false): string {
  return !ready ? C.disabled : danger ? '#e53935' : C.success;
}
