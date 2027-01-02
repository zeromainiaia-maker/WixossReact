import type { CardData, PlayerState } from '../../../types';
import type { ActiveCondition, CardEffect, Condition } from '../../../types/effects';
import { acAll, condAll } from '../../../engine/effectConditions';
import { checkActiveCondition } from '../../../engine/effectEngine';
import { evalUseCondition } from '../../../engine/effectExecutor';
import { effectValueOf } from './cpuCardStrength';
import type { CpuPolicy } from './cpuPolicy';

/**
 * cpuAutoCondition.ts — 条件つきの【自】を、**その条件がいま合っているときだけ**点に数えるための部品（`CpuPolicy.autoCondAware`）。
 *
 * 🔴旧＝「あなたの場に＜X＞のシグニがある場合」「このシグニが中央にある場合」などを合っていなくても満額で数えた＝
 *   相方と並べる・置く場所を選ぶ得が CPU に見えていなかった（【常】だけは `condAwareEval` で見ていた）。
 *
 * - 盤面の状態（`BOARD`）＝合わなければ 0。
 * - このターンの出来事（`TURN_EVENT`）と、ダウン・凍結状態のシグニを見る条件＝まだなら `PENDING_EVENT`（半分）＝これから満たせる。満たせば満額＝「先にアーツを使う」が得に見える。
 * - それ以外（何回目のアタックか・ベットしたか・直前に処理した札など、その瞬間にしか分からないもの）＝従来どおり満額。
 * ⚠合っているかの判定は engine の関数を使う（ここに書き写さない）。
 */
const BOARD = new Set<string>([
  'HAS_CARD_IN_FIELD', 'ALL_FIELD_SIGNI_MATCH', 'FIELD_COUNT', 'FIELD_CLASS_COUNT', 'FIELD_LEVEL_SUM', 'FIELD_SIGNI_POWER_COUNT',
  'FIELD_SIGNI_ALL_DISTINCT_CLASS', 'FIELD_ATTACHED_COUNT', 'FIELD_LRIGS_SHARE_COLOR', 'FIELD_HAS_GATE', 'HAS_TRAP_IN_FIELD', 'CHARM_COUNT',
  'SAME_ZONE_HAS_GATE', 'SAME_ZONE_HAS_MAGIC_BOX', 'THIS_CARD_IN_CENTER_ZONE', 'IS_SELF_IN_SIDE_ZONE',
  'THIS_CARD_IS_ACCED', 'THIS_CARD_IS_ARMORED', 'THIS_CARD_IS_AWAKENED', 'THIS_CARD_IS_CHARMED', 'THIS_CARD_HAS_UNDER', 'THIS_CARD_HAS_ATTACHED',
  'IS_DRIVE_STATE', 'THIS_CARD_PLACED_BY_CLASS', 'SELF_LEVEL_THRESHOLD', 'EICHI_LEVEL_SUM',
  'LRIG_STORY', 'LRIG_NAME_CONTAINS', 'LRIG_COLOR', 'LRIG_LEVEL', 'LRIG_LEVEL_EQ_OPP', 'LRIG_LEVEL_CMP_OPP', 'LRIG_TEAM_COUNT', 'LRIG_TRASH_COUNT',
]);
/** 同じ効果の先の手順で動きやすいもの＝本文の途中にあるときは見ない（「カードを１枚引く。その後、手札が〜場合」）。 */
const BOARD_COUNTS = new Set<string>([
  'ENERGY_COUNT', 'ENERGY_COUNT_FILTER', 'ENERGY_EACH_LEVEL_FILTER_GTE', 'HAND_COUNT', 'HAND_DIFF', 'TRASH_HAS_CARD', 'TRASH_COUNT',
  'LIFE_COUNT', 'LIFE_COMPARE_OPP', 'SELF_POWER_GTE', 'POWER_MULTIPLE_OF', 'ZONE_SUM_COUNT',
]);
const TURN_EVENT = new Set<string>([
  'ARTS_USED_THIS_TURN', 'SPELL_USED_THIS_TURN', 'TURN_HAND_DISCARD_GTE', 'HAND_DISCARDED_THIS_TURN', 'COINS_PAID_THIS_TURN',
  'SELF_DECK_TO_TRASH_THIS_TURN', 'OPP_CARDS_MOVED_TO_DECK_THIS_TURN', 'SIGNI_BANISHED_THIS_TURN', 'OPP_SIGNI_BANISHED_COUNT_THIS_TURN',
  'SIGNI_RETURNED_TO_HAND_THIS_TURN', 'ENERGY_TRASHED_BY_OPP', 'LIFE_CRASHED_THIS_TURN', 'CARDS_DRAWN_BY_EFFECT',
]);
/** まだ起きていない「このターンの出来事」の重み。 */
const PENDING_EVENT = 0.5;

export interface AutoCondEnv {
  me: PlayerState;
  them: PlayerState;
  cardMap: Map<string, CardData>;
  id: string;
  powers?: Map<string, number>;
  effectsMap?: Map<string, CardEffect[]>;
}
type Leaf = { type: string; conditions?: Leaf[]; owner?: string };

/** 「ダウン状態の」「凍結状態の」シグニがある場合か＝アタックや効果でこのターンに満たせる（いま合わなくても 0 にしない）。 */
const isMomentary = (c: Leaf): boolean => /"is(Down|Up|Frozen)":true/.test(JSON.stringify((c as { filter?: unknown }).filter ?? {}));

const isBoard = (c: Leaf, first: boolean): boolean => BOARD.has(c.type) ? first || c.owner !== 'opponent' : first && BOARD_COUNTS.has(c.type);
/** いま合っているかを確かめられる条件か（「代わりに〜」で働かないほうを引いてよいか）。 */
const isJudged = (c: Leaf, first: boolean): boolean => c.conditions ? c.conditions.every(x => isJudged(x, first)) : isBoard(c, first) || TURN_EVENT.has(c.type);

/** 条件の重み（1＝合っている・見ない種類／0＝合っていない）。`first`＝その効果の最初に確かめる条件か。 */
function weightOf(c: Leaf, holds: (c: Leaf) => boolean, first: boolean): number {
  if (c.type === 'AND' && c.conditions) return Math.min(1, ...c.conditions.map(x => weightOf(x, holds, first)));
  if (c.type === 'OR' && c.conditions?.length) return Math.max(...c.conditions.map(x => weightOf(x, holds, first)));
  const board = isBoard(c, first);
  if (!board && !TURN_EVENT.has(c.type)) return 1;
  if (holds(c)) return 1;
  return board && !isMomentary(c) ? 0 : PENDING_EVENT;
}

/** 対象を選んで覚えるだけの手順か（「対戦相手のシグニ１体を対象とし、手札が〜の場合」＝条件の前に盤面は動かない）。 */
const isTargeting = (s: unknown): boolean => {
  const n = s as { type?: string; id?: string } | undefined;
  return n?.type === 'STUB' && (n.id === 'SELECT_TARGET_ONLY' || n.id === 'STORE_LAST_PROCESSED_TARGETS');
};

interface Gate { cond: Leaf; active: boolean; first: boolean; then: CardEffect; orElse?: CardEffect }
const memo = new WeakMap<CardEffect, { whole: Gate[]; inner: Gate[] }>();
function gatesOf(e: CardEffect): { whole: Gate[]; inner: Gate[] } {
  const known = memo.get(e);
  if (known) return known;
  const whole: Gate[] = [], inner: Gate[] = [];
  // 【出】は場に出すときに解いた結果で採点済み。【常】は `condAwareEval` が見る。
  if (e.effectType === 'AUTO' && !e.timing?.includes('ON_PLAY')) {
    const a = acAll(e), c = condAll(e);
    if (a) whole.push({ cond: a as Leaf, active: true, first: true, then: e });
    if (c) whole.push({ cond: c as Leaf, active: false, first: true, then: e });
    // `only`＝その条件つきの本文のほかに何も起きない（前は対象を選ぶ手順だけ・後ろに手順が無い）＝外れたら効果全体が0。
    const visit = (o: unknown, first: boolean, only: boolean): void => {
      const n = o as { type?: string; condition?: Leaf; steps?: unknown[]; else?: unknown } | undefined;
      if (n?.type === 'SEQUENCE') n.steps?.forEach((s, i) => { const head = first && n.steps!.slice(0, i).every(isTargeting); visit(s, head, only && head && i === n.steps!.length - 1); });
      if (n?.type !== 'CONDITIONAL' || !n.condition) return;
      inner.push({
        cond: n.condition, active: false, first, then: only && !n.else ? e : { ...e, action: { ...n, else: undefined } as unknown as CardEffect['action'] },
        ...(n.else ? { orElse: { ...e, action: { ...n, then: undefined } as unknown as CardEffect['action'] } } : {}),
      });
    };
    visit(e.action, true, true);
  }
  const out = { whole, inner };
  memo.set(e, out);
  return out;
}

const holdsIn = (env: AutoCondEnv, active: boolean) => (c: Leaf): boolean => {
  try {
    return active
      ? checkActiveCondition(c as unknown as ActiveCondition, env.me, env.them, true, env.cardMap, env.id, env.powers, undefined, 'ATTACK_SIGNI')
      : evalUseCondition(c as unknown as Condition, env.me, env.them, env.cardMap, env.id, 'ATTACK_SIGNI', env.powers, env.effectsMap);
  } catch { return true; }
};

/** 能力そのものに付いた条件の重み（1＝いま働く）。 */
export function autoConditionWeight(e: CardEffect, env: AutoCondEnv): number {
  return Math.min(1, ...gatesOf(e).whole.map(g => weightOf(g.cond, holdsIn(env, g.active), g.first)));
}

/** 場の1体の【自】のうち、条件が合っていないために数えすぎている点（`effectValueOf` の合計から引く）。 */
export function unmetAutoValue(effects: readonly CardEffect[], env: AutoCondEnv, policy?: CpuPolicy): number {
  let sum = 0;
  for (const e of effects) {
    const { whole, inner } = gatesOf(e);
    if (whole.length === 0 && inner.length === 0) continue;
    const w = autoConditionWeight(e, env);
    if (w < 1) sum += (1 - w) * effectValueOf([e], 'field', policy);
    if (w <= 0) continue;
    for (const g of inner) {
      const v = weightOf(g.cond, holdsIn(env, false), g.first);
      if (v < 1) sum += w * (1 - v) * effectValueOf([g.then], 'field', policy);
      else if (g.orElse && isJudged(g.cond, g.first)) sum += w * effectValueOf([g.orElse], 'field', policy);
    }
  }
  return sum;
}
