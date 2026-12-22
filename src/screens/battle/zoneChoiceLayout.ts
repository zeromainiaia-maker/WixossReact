/**
 * 🆕2026-12-22（報告 bf3ebc3e「ゾーンのボタンは縦並びではなく横並びに」）＝**ゾーンを選ぶ選択肢を盤面と同じ並びにする**。
 * 選択肢の `zone`（engine が付ける）だけを読む＝ラベルの文字や id から推測しない。
 * ⚠自分の場は添字0が左、相手の場は左右が反転して並ぶ（`PlayerField` の `displaySigni` と同じ）。
 */
import type { ChoiceZone } from '../../types';

type ZoneOption = { label: string; zone?: ChoiceZone };

export const ZONE_COLUMN_NAMES = ['左', '中央', '右'] as const;

/** 画面の列（0＝左）。シグニゾーンでなければ（チアゾーン）null。 */
export function zoneColumn(zone: ChoiceZone | undefined, sourceIsViewer: boolean): number | null {
  if (!zone || zone.index < 0 || zone.index > 2) return null;
  return (zone.side === 'self') === sourceIsViewer ? zone.index : 2 - zone.index;
}

/**
 * 横に並べる3列（選べないゾーンは null）と、その下に縦に並べる残り（「スキップ」など）。
 * ゾーンの選択肢でない・同じ列に2つ来る（両者のゾーンが混ざる）なら null＝従来どおり縦に並べる。
 */
export function zoneChoiceLayout<T extends ZoneOption>(options: readonly T[], sourceIsViewer: boolean): { columns: (T | null)[]; rest: T[] } | null {
  const columns: (T | null)[] = [null, null, null];
  const rest: T[] = [];
  for (const o of options) {
    const col = zoneColumn(o.zone, sourceIsViewer);
    if (col === null) { rest.push(o); continue; }
    if (columns[col]) return null;
    columns[col] = o;
  }
  return columns.some(Boolean) ? { columns, rest } : null;
}

/** ラベルの「ゾーン1」を画面の見た目の位置（左・中央・右）に直す。 */
export function zoneChoiceLabel(o: ZoneOption, sourceIsViewer: boolean): string {
  const col = zoneColumn(o.zone, sourceIsViewer);
  return col === null ? o.label : o.label.replace(/(相手)?(の)?(?:シグニ)?ゾーン[1-3]/, (_m, opp?: string) => `${opp ? '相手の' : ''}${ZONE_COLUMN_NAMES[col]}のゾーン`);
}
