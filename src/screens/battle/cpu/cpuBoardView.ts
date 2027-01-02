// CPU の先読み・採点に、解決の途中で変わったレベルとカードを反映する（2026-12-29・CP-37 の残り）。
//
// 🔴旧＝先読みのカード表は判断を始めたときの写しのまま＝「基本レベルは4になる」「それと同じカードになる」を先読みで解いても、
//   採点・次に出せるシグニ・条件の判定は変わる前の札を見ていた＝得が必ず0点で、CPU は使わないか乱数で使った。
// ■ `lookaheadView`＝その盤面のレベルの上書き・カードの差し替えを当てた文脈（変わっていなければ渡されたものをそのまま返す）。
// ■ `levelChangeValue`＝レベルが変わったこと自体の点（上限を超えて失うシグニ・空いたリミット・レベルで対象が決まる自分の札）。
import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { applyTimedBaseLevelOverrides, calcFieldPowers, timedBaseLevelOverrideEntries } from '../../../engine/effectEngine';
import { cardOf, fieldLevelOf, getCardNum } from '../../../engine/execUtils';
import { DEFAULT_CPU_POLICY } from './cpuPolicy';
import { planLimitExcess, pickLimitExcessZone } from '../rules/limitExcess';
import type { LookaheadCtx } from './cpuLookahead';

/** カード表にまだ入っていないカードの差し替え（個体 → 差し替え先の番号）。 */
function pendingIdentities(st: PlayerState, cards: Map<string, CardData>): [string, string][] {
  if (!st.card_identity_overrides && !st.card_identity_overrides_this_turn) return [];
  return Object.entries({ ...(st.card_identity_overrides ?? {}), ...(st.card_identity_overrides_this_turn ?? {}) })
    .filter(([inst, num]) => cards.has(num) && cards.get(inst)?.CardNum !== num);
}

/** その盤面のレベル・カードを当てた先読みの文脈。 */
export function lookaheadView(ctx: LookaheadCtx, a: PlayerState, b: PlayerState): LookaheadCtx {
  if ((ctx.policy ?? DEFAULT_CPU_POLICY).levelAware <= 0) return ctx;
  const ids = [...pendingIdentities(a, ctx.cardMap), ...pendingIdentities(b, ctx.cardMap)];
  const levels = [...timedBaseLevelOverrideEntries(a), ...timedBaseLevelOverrideEntries(b)]
    .some(e => ids.some(([inst]) => inst === e.cn) || (cardOf(ctx.cardMap, e.cn)?.Level ?? String(e.level)) !== String(e.level));
  if (ids.length === 0 && !levels) return ctx;
  let cardMap = ctx.cardMap;
  let { effectsOf, effectsMap } = ctx;
  if (ids.length > 0) {
    const Cards = cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>;
    const swapped = new Map(ids);
    cardMap = new Cards(cardMap);
    for (const [inst, num] of ids) cardMap.set(inst, ctx.cardMap.get(num)!);
    const before = effectsOf;
    effectsOf = id => before(swapped.get(id) ?? id);
    if (effectsMap) {
      const Effects = effectsMap.constructor as new (src: Map<string, CardEffect[]>) => Map<string, CardEffect[]>;
      const base = effectsMap;
      effectsMap = new Effects(base);
      for (const [inst, num] of ids) effectsMap.set(inst, base.get(num) ?? []);
    }
  }
  cardMap = applyTimedBaseLevelOverrides(cardMap, a, b);
  const effs = effectsMap;
  return {
    ...ctx, cardMap, effectsOf, effectsMap,
    ...(ctx.powersOf && effs ? {
      powersOf: (c: PlayerState, o: PlayerState) => calcFieldPowers(c, o, ctx.isCpuTurn ?? true, effs, cardMap, ctx.turnPhase ?? 'MAIN'),
    } : {}),
  };
}

interface LevelRange { owner: 'self' | 'opponent' | 'any'; min: number; max: number }
const rangeMemo = new WeakMap<CardEffect, LevelRange[]>();
/** その効果が「レベルNの〜」で選ぶ・数える場のシグニの範囲（対象・条件・場から払うコスト）。 */
function levelRangesOf(e: CardEffect): LevelRange[] {
  const hit = rangeMemo.get(e);
  if (hit) return hit;
  const out: LevelRange[] = [];
  const walk = (n: unknown, owner: LevelRange['owner']): void => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(x => walk(x, owner)); return; }
    const o = n as { type?: string; owner?: string; filter?: { level?: number | { min?: number; max?: number } } };
    // 場以外（手札・トラッシュ・デッキ…）を指すものは、場のレベルが変わっても関係ない。
    if (typeof o.type === 'string' && /HAND|TRASH_CARD|DECK|ENERGY|LIFE|SEARCH/.test(o.type)) { Object.values(o).forEach(v => { if (Array.isArray(v)) walk(v, owner); }); return; }
    const own = o.owner === 'self' || o.owner === 'opponent' || o.owner === 'any' ? o.owner : owner;
    const lv = o.filter?.level;
    if (typeof lv === 'number') out.push({ owner: own, min: lv, max: lv });
    else if (lv) out.push({ owner: own, min: lv.min ?? 0, max: lv.max ?? 99 });
    Object.values(o).forEach(v => walk(v, own));
  };
  walk([e.cost, e.activeCondition, e.condition, e.action], 'self');
  rangeMemo.set(e, out);
  return out;
}

/** レベルが変わった場のシグニ（印刷のレベルと違うもの）。 */
function changedLevels(st: PlayerState, other: PlayerState, cards: Map<string, CardData>): { id: string; from: number; to: number }[] {
  return st.field.signi.flatMap(z => {
    const id = z?.at(-1);
    if (!id) return [];
    const card = cardOf(cards, id), printed = cards.get(getCardNum(id));
    if (!card || !printed || card.CardName !== printed.CardName) return [];   // 別のカードになった札は `lookaheadView` が数える
    const from = parseInt(printed.Level ?? '', 10), to = fieldLevelOf(id, st, other, cards);
    return Number.isFinite(from) && Number.isFinite(to) && from !== to ? [{ id, from, to }] : [];
  });
}

/** レベルの変化の点（CPU から見て）。`signiValue`＝場の1体の点。 */
export function levelChangeValue(
  cpu: PlayerState, opp: PlayerState, ctx: LookaheadCtx, signiValue: (st: PlayerState, zi: number) => number,
): number {
  const w = (ctx.policy ?? DEFAULT_CPU_POLICY).levelAware;
  if (w <= 0) return 0;
  const mine = changedLevels(cpu, opp, ctx.cardMap), theirs = changedLevels(opp, cpu, ctx.cardMap);
  const lrigChanged = (st: PlayerState) => {
    const id = st.field.lrig.at(-1);
    return !!id && (cardOf(ctx.cardMap, id)?.Level ?? '') !== (ctx.cardMap.get(getCardNum(id))?.Level ?? '');
  };
  let v = 0;
  // ① 上限（リミット・センタールリグのレベル）を超えたシグニは、ルール処理でトラッシュに置かれる。
  if (ctx.effectsMap) {
    const lost = (me: PlayerState, them: PlayerState, myTurn: boolean): number => {
      const plan = planLimitExcess({ owner: me, opponent: them, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap!, isOwnerTurn: myTurn });
      const pick = pickLimitExcessZone(plan);
      const zones = new Set([...plan.levelOverZones, ...(pick === null ? [] : [pick])]);
      return [...zones].filter(zi => zi < 3).reduce((n, zi) => n + Math.max(0, signiValue(me, zi)), 0);
    };
    const cpuTurn = ctx.isCpuTurn ?? true;
    if (mine.length > 0 || lrigChanged(cpu)) v -= lost(cpu, opp, cpuTurn);
    if (theirs.length > 0 || lrigChanged(opp)) v += lost(opp, cpu, !cpuTurn);
  }
  if (mine.length === 0 && theirs.length === 0) return v * w;
  // ② 空いたリミット＝このメインフェイズに、空きゾーンへ出せるシグニが手札にあるとき（実際に出す得は探索が数える）。
  if ((ctx.isCpuTurn ?? true) && ctx.turnPhase === 'MAIN' && cpu.field.signi.some(z => !z?.length)
    && cpu.hand.some(id => cardOf(ctx.cardMap, id)?.Type === 'シグニ')) {
    v += Math.max(0, Math.min(3, mine.reduce((n, c) => n + c.from - c.to, 0))) * 150;
  }
  // ③ 自分の札が「レベルNのシグニ」で選べる・数えるようになった（ならなくなった）分。相手の手札は見ない＝自分の札だけ。
  const known = [...new Set([...cpu.hand, ...cpu.lrig_deck, ...cpu.field.signi.map(z => z?.at(-1)), cpu.field.lrig.at(-1),
    ...(cpu.field.key_piece ? [cpu.field.key_piece] : []), ...(cpu.field.key_piece_extra ?? [])].filter((x): x is string => !!x))];
  const ranges = known.flatMap(id => ctx.effectsOf(id).filter(e => e.effectType !== 'LIFE_BURST').flatMap(levelRangesOf));
  const useful = (list: typeof mine, side: 'self' | 'opponent') => list.reduce((n, c) => {
    const hits = (lv: number) => Math.min(3, ranges.filter(r => (r.owner === side || r.owner === 'any') && lv >= r.min && lv <= r.max).length);
    return n + hits(c.to) - hits(c.from);
  }, 0);
  v += (useful(mine, 'self') + useful(theirs, 'opponent')) * 600;
  return v * w;
}
