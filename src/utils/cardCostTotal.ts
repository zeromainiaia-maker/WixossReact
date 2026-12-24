import type { CardData } from '../types';
import { signiAbilityCosts } from './signiAbilityCost';

/**
 * 🆕2026-12-18（ユーザー要望）＝カード一覧のリストに出す「コスト」と、絞り込みの「コスト」。
 * - ルリグ・アシストルリグ＝グロウコスト（`GrowCost`）のエナの数の合計
 * - アーツ・スペル・ピース・リレーピース・キー＝使用コスト（`Cost`）のエナの数の合計（「／クラフト」も同じ）
 * - それ以外（シグニ・レゾナ・トークンなど）はコストなし（null）
 * 例＝`《白》×１《無》×２` → 3。⚠**コイン（`《コイン》×２`）は数えない**＝エナではない。
 */
const GROW_COST_TYPES = new Set(['ルリグ', 'アシストルリグ']);
const USE_COST_TYPES = new Set(['アーツ', 'スペル', 'ピース', 'チームピース', 'リレーピース', 'キー']);

const toHalfDigits = (s: string) => s.replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));

/** コスト欄（`《白》×１《無》×２` など）のエナの数の合計。書かれていなければ null。 */
export function sumCostText(text: string | undefined): number | null {
  if (!text || text === '-') return null;
  let total = 0;
  let found = false;
  for (const m of text.matchAll(/《([^》]+)》×([0-9０-９]+)/g)) {
    found = true;
    if (m[1].includes('コイン')) continue;
    total += Number(toHalfDigits(m[2]));
  }
  return found ? total : null;
}

/** そのカードの一覧に出すコスト（上の規則）。コストを持たない種類なら null。 */
export function cardCostTotal(card: Pick<CardData, 'Type' | 'Cost' | 'GrowCost'>): number | null {
  const base = (card.Type ?? '').split(/[/／]/)[0];
  if (GROW_COST_TYPES.has(base)) return sumCostText(card.GrowCost);
  if (USE_COST_TYPES.has(base)) return sumCostText(card.Cost);
  return null;
}

/** 絞り込みの選択肢（5 は「5以上」）。 */
export const COST_FILTER_VALUES = ['0', '1', '2', '3', '4', '5'] as const;
export type CostFilterValue = typeof COST_FILTER_VALUES[number];
export const costFilterLabel = (v: CostFilterValue) => (v === '5' ? '5以上' : v);

/**
 * そのカードのコストが選んだ値に当たるか（コストを持たないカードは当たらない）。
 * 🆕2026-12-24（ユーザー要望）＝**シグニとレゾナは能力で払うエナの個数で絞る**（`signiAbilityCosts`＝どれか1つが当たれば出る）。
 *   タイプを選んでいなくても出る。払う能力が1つも無いシグニ（0）だけは、タイプを選んでいるときの「0」にだけ出す。
 */
export function matchesCostFilter(card: Pick<CardData, 'Type' | 'Cost' | 'GrowCost' | 'effects'>, selected: ReadonlySet<string>, typeSelected: boolean): boolean {
  if (!selected.size) return true;
  const ability = signiAbilityCosts(card);
  if (ability) return ability.length ? ability.some(n => selected.has(bucket(n))) : typeSelected && selected.has('0');
  const cost = cardCostTotal(card);
  return cost !== null && selected.has(bucket(cost));
}
const bucket = (cost: number) => (cost >= 5 ? '5' : String(cost));
