/**
 * 絞り込み条件（`TargetFilter`）と組み合わせ条件（`SelectionConstraint`）を画面の文にする（2026-12-27）。
 *
 * 🔴旧は支払い画面ごとに書き写していて、ディソナ・ライフバースト・マルチエナ・レベルの範囲・「それぞれ名前の異なる」などが
 *   説明から落ち、「シグニシグニ」と二重に出る形もあった。⇒ **名詞句はここだけで作る**。
 * ⚠`FILTER_TEXT_KEYS` に無いキーがコストの条件に現れたら golden が落ちる＝足したら文も足す。
 * ⚠React 非依存の純関数。
 */
import type { SelectionConstraint, TargetFilter } from '../../../types/effects';

const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
const range = (r: { min?: number; max?: number }) =>
  r.min !== undefined && r.max !== undefined ? (r.min === r.max ? `${r.min}` : `${r.min}～${r.max}`)
    : r.max !== undefined ? `${r.max}以下` : `${r.min ?? 0}以上`;

/** 文にできるキー（`excludeSelf` は呼び出し側が「他の」と書く・`minPower`／`maxLevel` は使用時コストの別名）。 */
export const FILTER_TEXT_KEYS: ReadonlySet<string> = new Set(['cardType', 'cardClass', 'story', 'color', 'level', 'levelRange', 'powerRange', 'cardName', 'cardNames',
  'hasIcon', 'hasGuard', 'noGuard', 'hasLifeBurst', 'keyword', 'isDisona', 'nonColorless', 'excludeResona', 'isUp', 'isDown', 'isFrozen', 'isPuppet', 'excludeSelf', 'minPower', 'maxLevel']);

/** カード名の条件。全角の空白や「//」を含むのは1枚のカードの名前そのもの、それ以外は「〜を含む」（部分一致）。 */
const nameText = (n: string) => (/[　/]/.test(n) ? `《${n}》` : `カード名に《${n}》を含む`);

/** 「レゾナではない赤の＜天使＞のシグニ」のような名詞句。`fallback`＝種類の指定が無いときの名詞。 */
export function filterNoun(f: TargetFilter | undefined, fallback = 'カード'): string {
  const types = list(f?.cardType) as string[];
  const noun = types.length ? types.join('か') : fallback;
  if (!f) return noun;
  const exact = [...(f.cardNames ?? []).map(n => `《${n}》`), ...(f.cardName && /[　/]/.test(f.cardName) ? [`《${f.cardName}》`] : [])];
  const mods: string[] = [];
  const alias = f as TargetFilter & { minPower?: number; maxLevel?: number };
  if (f.isUp) mods.push('アップ状態の');
  if (f.isDown) mods.push('ダウン状態の');
  if (f.isFrozen) mods.push('凍結状態の');
  if (f.isPuppet) mods.push('傀儡状態の');
  if (f.excludeResona) mods.push('レゾナではない');
  if (f.nonColorless) mods.push('無色ではない');
  if (f.level !== undefined) mods.push(`レベル${typeof f.level === 'number' ? f.level : range(f.level)}の`);
  if (f.levelRange) mods.push(`レベル${range(f.levelRange)}の`);
  if (f.powerRange) mods.push(`パワー${range(f.powerRange)}の`);
  if (alias.maxLevel !== undefined) mods.push(`レベル${alias.maxLevel}以下の`);
  if (alias.minPower !== undefined) mods.push(`パワー${alias.minPower}以上の`);
  if (f.color) mods.push(`${list(f.color).join('か')}の`);
  const classes = [...list(f.story), ...list(f.cardClass)];
  if (classes.length) mods.push(`${classes.map(s => `＜${s}＞`).join('か')}の`);
  if (f.isDisona) mods.push('《ディソナアイコン》の');
  if (f.hasGuard) mods.push('《ガードアイコン》を持つ');
  if (f.noGuard) mods.push('《ガードアイコン》を持たない');
  if (f.hasIcon) mods.push(`《${f.hasIcon}アイコン》を持つ`);
  if (f.hasLifeBurst === true) mods.push('【ライフバースト】を持つ');
  if (f.hasLifeBurst === false) mods.push('【ライフバースト】を持たない');
  if (f.keyword) mods.push(`${list(f.keyword as string | string[]).map(k => `【${k}】`).join('か')}を持つ`);
  if (f.cardName && !exact.length) mods.push(nameText(f.cardName));
  // カード名の指定だけのときは、名前そのものが名詞になる（「《羅星姫　リゲルル》４枚」）
  return exact.length ? `${mods.join('')}${exact.join('か')}` : `${mods.join('')}${noun}`;
}

const DISTINCT: Record<string, string> = { level: 'それぞれレベルが異なる', name: 'それぞれ名前が異なる', class: '共通するクラスを持たない',
  classDiffers: 'それぞれ異なるクラスを持つ', costSum: 'それぞれコストの合計が異なる' };
const SAME: Record<string, string> = { level: '同じレベル', name: '同じ名前', power: '同じパワー', ability: '同じ能力' };

/** 組み合わせ条件を全部（1つも落とさない）。 */
export function constraintTexts(c: SelectionConstraint | undefined, unit = '枚'): string[] {
  if (!c) return [];
  const out: string[] = [];
  if (c.groups?.length) out.push(`${c.groups.map(g => `${filterNoun(g.filter)}${g.count}${/シグニ|ルリグ|レゾナ/.test(filterNoun(g.filter)) ? unit : '枚'}`).join('と')}まで`);
  if (c.levelMultiset !== undefined) out.push(`レベル${[...c.levelMultiset].sort((a, b) => a - b).join('・')}を1${unit}ずつまで`);
  if (c.totalLevelExact !== undefined) out.push(`レベルの合計がちょうど${c.totalLevelExact}`);
  if (c.totalLevelMax !== undefined) out.push(`レベルの合計が${c.totalLevelMax}以下`);
  if (c.totalCostMax !== undefined) out.push(`コストの合計が${c.totalCostMax}以下`);
  if (c.totalPowerExact !== undefined) out.push(`パワーの合計がちょうど${c.totalPowerExact}`);
  if (c.totalPowerMax !== undefined) out.push(`パワーの合計が${c.totalPowerMax}以下`);
  if (c.distinct) out.push(DISTINCT[c.distinct] ?? '条件に合う組み合わせ');
  if (c.same) out.push(SAME[c.same] ?? '条件に合う組み合わせ');
  if (c.sharedColor === 'all') out.push('すべてに共通する色を持つ');
  if (c.sharedColor === 'none') out.push('共通する色を持たない');
  if (c.sharedClass === 'all') out.push('共通するクラスを持つ');
  if (c.minCount !== undefined && c.minCount > 1) out.push(`${c.minCount}${unit}以上`);
  if (c.minCountUnlessNone !== undefined && c.minCountUnlessNone > 1) out.push(`選ぶなら${c.minCountUnlessNone}${unit}以上`);
  return out;
}

/** 見出しの後ろに付ける「（それぞれレベルが異なる）」。条件が無ければ空。 */
export function constraintNote(c: SelectionConstraint | undefined, unit = '枚', more: string[] = []): string {
  const t = [...constraintTexts(c, unit), ...more];
  return t.length ? `（条件：${t.join('・')}）` : '';
}

/** 場のシグニの名詞句（種類の指定が無くても「シグニ」と書く）。 */
export const signiNoun = (f?: TargetFilter): string => filterNoun(f, 'シグニ');
/** 「（赤の＜天使＞のシグニのみ）」。条件が無ければ空。 */
export const onlyNote = (f?: TargetFilter): string => (f && filterNoun(f) !== 'カード' ? `（${filterNoun(f)}のみ）` : '');
