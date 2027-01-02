/**
 * 🆕2026-12-22（報告 bf3ebc3e「ゾーンのボタンは縦並びではなく横並びに」）＝**ゾーンを選ぶ選択肢を盤面と同じ並びにする**。
 * 選択肢の `zone`（engine が付ける）だけを読む＝ラベルの文字や id から推測しない。
 * ⚠自分の場は添字0が左、相手の場は左右が反転して並ぶ（`PlayerField` の `displaySigni` と同じ）。
 */
import type { ChoiceZone, PlayerState } from '../../../types';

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

/** 画面の左から順のゾーン番号。相手の場は左右が反転して並ぶ。 */
export function zoneOrder(mine: boolean): readonly number[] {
  return mine ? [0, 1, 2] : [2, 1, 0];
}

/** ゾーンの呼び名（画面の見た目の位置）。選択画面はどれもこれを使う＝「ゾーン1」と混ぜない。 */
export function zoneName(zone: number, mine: boolean): string {
  return zone > 2 ? 'チアゾーン' : `${ZONE_COLUMN_NAMES[mine ? zone : 2 - zone]}のゾーン`;
}

/** 効果の選択肢（CHOOSE）がゾーンを選ぶものなら、見出しとゾーンごとの選択肢。そうでなければ null（縦に並べる）。 */
export function zoneChoiceView<T extends ZoneOption>(options: readonly T[], sourceIsViewer: boolean) {
  const layout = zoneChoiceLayout(options, sourceIsViewer);
  if (!layout) return null;
  const picks = layout.columns.filter(o => o !== null) as (T & { zone: ChoiceZone })[];
  const mineOf = (o: { zone: ChoiceZone }) => (o.zone.side === 'self') === sourceIsViewer;
  const mine = mineOf(picks[0]);
  if (picks.some(o => mineOf(o) !== mine)) return null;   // 両者のゾーンが混ざる＝1つの盤面として描けない
  const { heading, notes } = zoneChoiceTexts(picks.map(o => o.label), !mine);
  return { mine, heading, byZone: new Map(picks.map((o, i) => [o.zone.index, { opt: o as T, note: notes[i] }])), rest: layout.rest };
}

/** そのゾーンに置かれている札の印（裏向きの札は種類だけ＝中身の名前は出さない）。 */
export function zoneMarks(state: PlayerState, zone: number): string[] {
  const f = state.field;
  const virus = f.signi_virus?.[zone] ?? 0;
  return [
    virus > 0 ? `【ウィルス】${virus > 1 ? `×${virus}` : ''}` : '',
    f.signi_traps?.[zone] ? '【トラップ】' : '',
    f.signi_seeds?.[zone] ? '【シード】' : '',
    f.signi_magic_boxes?.[zone] ? '【マジックボックス】' : '',
  ].filter(Boolean);
}

/** 選択肢の文から「どのゾーンか」を除いた残り（何をするか `act` と、括弧の補足 `extra`）。 */
export function zoneChoiceParts(label: string): { act: string; extra: string } {
  let s = label.replace(/（ゾーン[1-3]）/, '');
  const head = /^(?:相手)?の?(?:シグニ)?ゾーン[1-3](.*)$/.exec(s);
  if (head) {
    s = head[1]
      .replace(/^（[^（）]*）の/, '')            // 「（いるシグニ）の【ウィルス】を…」＝シグニは画像で見える
      .replace(/^（([^（）]*)）(?=.)/, '$1')     // 「（シードの名前）を開花」
      .replace(/^[にへをの]/, '');
  }
  const tail = /^(.*?)（([^（）]*)）$/.exec(s);
  return tail ? { act: tail[1], extra: tail[2] } : { act: s, extra: '' };
}

/**
 * 見出しの文と、各ゾーンに添える文。
 * どのゾーンでもすることが同じなら見出しにまとめる（「【トラップ】を設置するゾーンを選択してください」）。違うならゾーンごとに書く。
 */
export function zoneChoiceTexts(labels: readonly string[], opponentZones: boolean): { heading: string; notes: string[] } {
  const parts = labels.map(zoneChoiceParts);
  const acts = [...new Set(parts.map(p => p.act).filter(Boolean))];
  const verb = acts.length === 1 ? zoneVerb(acts[0]) : null;
  return {
    heading: zoneHeading(verb ?? '', opponentZones),
    notes: parts.map(p => (verb ? p.extra : [p.act, p.extra && (p.act ? `（${p.extra}）` : p.extra)].filter(Boolean).join(''))),
  };
}

export function zoneHeading(verb: string, opponentZones: boolean): string {
  return `${verb}${opponentZones ? '相手の' : ''}ゾーンを選択してください`;
}

function zoneVerb(act: string): string | null {
  const placed = /^(【[^】]+】)設置$/.exec(act);
  if (placed) return `${placed[1]}を設置する`;
  if (/(設置|移動|指定|削除|開花)$/.test(act)) return `${act}する`;
  return /[るくす]$/.test(act) ? act : null;
}
