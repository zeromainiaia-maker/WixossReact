import type { CardData } from '../types';
import { isSigniType } from './cardType';

/**
 * 🆕2026-12-24（ユーザー要望）＝シグニが持つ能力（ライフバーストを含む）で**自分が払うエナの個数**の一覧。
 * - 能力ごとに別々に数える（【出】で2個・【起】で3個なら 2 と 3）。《青×0》のような0個は「払わない」と同じ。
 * - 対戦相手が払うもの（「対戦相手は《無》を支払ってもよい」・対戦相手のシグニに与える能力）は数えない。
 * - 個数が変わるもの（「レベル１につき《無》」など）は、ありうる個数を全部入れる。
 * 読むのは効果データだけ（原文は読まない）。原文から数えた結果との一致は golden「シグニの能力コスト」が全カードで見る。
 */
type Node = Record<string, unknown>;
const ANY_MAX = 5;   // 絞り込みは「5以上」まで＝個数に上限が無いものは 1〜5 を入れれば足りる
const cache = new WeakMap<object, ReadonlySet<number>>();

function collect(root: unknown): Set<number> {
  const out = new Set<number>();
  const upTo = (max: number, min = 1) => { for (let n = min; n <= max; n++) out.add(n); };
  const walk = (v: unknown, levelMax: number): void => {
    if (Array.isArray(v)) {
      let max = levelMax;   // 「レベル２以下のシグニを対象とし、レベル１につき」＝対象を選ぶ手順は支払いより前に並ぶ
      for (const x of v) {
        const lv = (x as { selectTarget?: { filter?: { level?: { max?: number } } } } | null)?.selectTarget?.filter?.level?.max;
        if (typeof lv === 'number') max = lv;
        walk(x, max);
      }
      return;
    }
    if (!v || typeof v !== 'object') return;
    const o = v as Node;
    const energy = (o.cost as { energy?: { count?: number }[] } | undefined)?.energy;
    if (Array.isArray(energy)) out.add(energy.reduce((sum, e) => sum + (e.count ?? 1), 0));
    if (Array.isArray(o.costColors) && o.id !== 'OPPONENT_PAY_OPTIONAL') {
      if (o.costColorsMinusRevealedLevel1) upTo(o.costColors.length); else out.add(o.costColors.length);
    }
    if (o.costColorsPerTargetLevel) upTo(levelMax);
    if (o.costColorsPerTargetLevelSum) upTo(ANY_MAX);
    const toOpponent = typeof o.type === 'string' && o.type.startsWith('GRANT') && (o.target as { owner?: string } | undefined)?.owner === 'opponent';
    if (toOpponent) return;
    for (const k in o) walk(o[k], levelMax);
  };
  walk(root, ANY_MAX);
  out.delete(0);
  return out;
}

/** シグニ（レゾナを含む）が能力で払うエナの個数（小さい順）。1つも無ければ空。シグニでなければ null。 */
export function signiAbilityCosts(card: Pick<CardData, 'Type' | 'effects'>): readonly number[] | null {
  if (!isSigniType(card.Type)) return null;
  const effects = card.effects ?? [];
  let costs = cache.get(effects);
  if (!costs) { costs = collect(effects); cache.set(effects, costs); }
  return [...costs].sort((a, b) => a - b);
}
