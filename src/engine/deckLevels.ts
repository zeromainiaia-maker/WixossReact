// 🆕2026-12-28＝**場以外の領域でレベルが変わる・読み替えられるカードを、1か所で反映する。**
//
// 規則は2種類（公式FAQ `WXK07-034`・`WXK07-056`・`WXDi-P01-039`・`WXDi-P05-004`・`WX18-065`・`WX17-059`・`WD21-012`・`WX26-P2-019`）：
//   ・**「レベルは N になる」**＝`Level` そのものを書き換える（元の値は `levelOutsideDeck`）。どちらの効果から見ても同じ。
//   ・**「レベル N として扱ってもよい」**＝`Level` は元のまま、読んでよい値を `levelAliases` に足す。**効果の持ち主のカードだけ**。
//     スペルを「レベル１のシグニとして扱ってもよい」（《ムーン・バイツ》《暗躍の喫茶》）は、シグニとしての姿を `treatAs` に持つ。
//
// 🔴旧＝読む場所ごとに対応しており、「探す」「めくれるまで公開」しか見ていなかった（報告 7b493cf7＝《羅星　モンキーネ》、`WXDi-P01-039` のトラッシュ回収ほか）。
// ⇒ 処理の1段ごと（`executeAction` の入口）に、いまの領域で作り直す。動いたカードを「それ」「この方法で〜したカード」と読むときは
//   公式FAQ `WX14-032` の基準＝公開領域（トラッシュ）から動いたなら動く前・非公開領域からなら動いた後（`moved_card_refs`）。
import type { CardData, PlayerState } from '../types';
import type { CardEffect, StubAction, TargetFilter } from '../types/effects';
import { fieldSigniStacks } from './cheerZoneView';
import { isSigniCard } from '../utils/cardType';
import { cardClassMatches } from './cardClasses';
import { checkActiveCondition, deckSigniOverrideLevel } from './effectEngine';
import { cardOf, matchesFilter } from './execUtils';

type Zone = 'deck' | 'hand' | 'trash' | 'energy' | 'field';
/** カード自身が宣言する読み替え（「このカードがデッキか手札かトラッシュにあるかぎり」）。盤面が変わっても残し、領域は毎回見る。 */
export interface OwnLevelSpec { levels: number[]; zones: Zone[]; asSigni?: boolean }
type Card = CardData & { levelOutsideDeck?: string; ownLevelSpecs?: OwnLevelSpec[]; levelPinned?: boolean };
interface Rule { side: 'self' | 'other'; zones: Zone[]; levels: number[]; forced: boolean; match: (c: CardData) => boolean }
type LevelCtx = {
  ownerState: PlayerState; otherState: PlayerState; cardMap: Map<string, CardData>;
  effectsMap?: Map<string, CardEffect[]>; isOwnerTurn?: boolean; sourceCardNum?: string;
};
type MarkedMap = Map<string, CardData> & { offFieldLevels?: ReadonlySet<string> };

const range = (min: number, max: number): number[] => Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => min + i);

/** カードの効果（毎回通る入口なので、原文の解析はしない）。 */
const effectsOfCard = (ctx: LevelCtx, id: string): readonly CardEffect[] =>
  ctx.effectsMap?.get(id) ?? ctx.effectsMap?.get(id.split('#')[0]) ?? cardOf(ctx.cardMap, id)?.effects ?? [];

function rulesOf(ctx: LevelCtx, forcedOnly: boolean): Rule[] {
  const rules: Rule[] = [];
  for (const [side, st, opp] of [['self', ctx.ownerState, ctx.otherState], ['other', ctx.otherState, ctx.ownerState]] as const) {
    if (!st?.field) continue;
    const add = (r: Omit<Rule, 'side'>) => { if (r.forced || (!forcedOnly && side === 'self')) rules.push({ side, ...r }); };
    const myTurn = side === 'self' ? ctx.isOwnerTurn ?? true : !(ctx.isOwnerTurn ?? true);
    const declare = (e: CardEffect, holder?: string) => {
      if (e.effectType !== 'CONTINUOUS' || e.action?.type !== 'STUB') return;
      const act = e.action as StubAction;
      const filter: TargetFilter | undefined = act.id === 'TREAT_AS_LEVEL1_IN_DECK_TRASH' ? act.deckTrashLevel1Filter
        : act.id === 'LEVEL_REFERENCE_OVERRIDE' ? act.levelReferenceFilter : undefined;
      if (!filter || (holder && !checkActiveCondition(e.activeCondition, st, opp, myTurn, ctx.cardMap, holder))) return;
      const match = (c: CardData) => matchesFilter(c, filter);
      if (act.id === 'TREAT_AS_LEVEL1_IN_DECK_TRASH') add({ zones: ['deck', 'trash'], levels: [1], forced: !act.deckTrashLevelOptional, match });
      else if (act.levelReferenceOverride) add({ zones: ['deck', 'hand', 'trash'], levels: range(act.levelReferenceOverride.min, act.levelReferenceOverride.max), forced: false, match });
    };
    for (const stack of fieldSigniStacks(st)) {
      const top = stack?.at(-1);
      if (!top || st.abilities_removed?.includes(top)) continue;
      for (const e of effectsOfCard(ctx, top)) declare(e, top);
    }
    for (const e of st.game_granted_effects ?? []) declare(e);
    const ov = st.deck_signi_level_override;
    if (ov) add({ zones: ['deck'], levels: [ov.level], forced: !ov.optional, match: c => deckSigniOverrideLevel(st, c) !== undefined });
  }
  // 「あなたの＜宇宙＞のシグニの能力か効果が、あなたのいずれかの領域にある＜宇宙＞のシグニのレベルを参照する場合」（`WX26-P2-019-E1`）。
  const src = !forcedOnly && ctx.sourceCardNum ? cardOf(ctx.cardMap, ctx.sourceCardNum) : undefined;
  const lrig = ctx.ownerState?.field?.lrig.at(-1);
  if (src && lrig && isSigniCard(src)) {
    for (const e of effectsOfCard(ctx, lrig)) {
      const spec = e.effectType === 'CONTINUOUS' && e.action?.type === 'STUB' && (e.action as StubAction).id === 'CLASS_EFFECT_LEVEL_AS'
        ? (e.action as StubAction).classEffectLevelAs : undefined;
      if (!spec || !cardClassMatches(src.CardClass, spec.story)) continue;
      if (!checkActiveCondition(e.activeCondition, ctx.ownerState, ctx.otherState, ctx.isOwnerTurn ?? true, ctx.cardMap, lrig)) continue;
      rules.push({ side: 'self', zones: ['deck', 'hand', 'trash', 'energy', 'field'], levels: [spec.level], forced: false,
        match: c => isSigniCard(c) && cardClassMatches(c.CardClass, spec.story) });
    }
  }
  return rules;
}

function zonesOf(ctx: LevelCtx, looking: readonly string[]): Map<string, { side: 'self' | 'other'; zone: Zone }> {
  const out = new Map<string, { side: 'self' | 'other'; zone: Zone }>();
  for (const [side, st] of [['self', ctx.ownerState], ['other', ctx.otherState]] as const) {
    if (!st?.field) continue;
    for (const zone of ['deck', 'hand', 'trash', 'energy'] as const) for (const id of st[zone] ?? []) out.set(id, { side, zone });
    for (const stack of fieldSigniStacks(st)) for (const id of stack ?? []) out.set(id, { side, zone: 'field' });
  }
  for (const id of looking) if (!out.has(id)) out.set(id, { side: 'self', zone: 'deck' });
  return out;
}

const sameLevels = (a: number[] | undefined, b: number[] | undefined): boolean => (a ?? []).join() === (b ?? []).join();

/**
 * いまの領域に合わせて、場以外のカードのレベル・読み替えを作り直す（関係するカードが無い盤面では何もしない）。
 * @param o.forcedOnly 「になる」だけを当てる（両者が見る画面のカード表用）。
 * @param o.looking 公開中・見ている最中で、デッキから抜けている自分のカード。
 */
export function refreshDeckLevels<T extends LevelCtx>(ctx: T, o: { forcedOnly?: boolean; looking?: readonly string[] } = {}): T {
  const rules = rulesOf(ctx, !!o.forcedOnly);
  const marked = (ctx.cardMap as MarkedMap).offFieldLevels;
  if (rules.length === 0 && !marked?.size) return ctx;
  const where = zonesOf(ctx, o.looking ?? []);
  const changes = new Map<string, CardData>();
  const nextMarked = new Set<string>();
  for (const id of new Set([...(marked ?? []), ...(rules.length ? where.keys() : [])])) {
    const cur = cardOf(ctx.cardMap, id) as Card | undefined;
    if (!cur) continue;
    const at = where.get(id);
    if (cur.levelPinned || !at) { if (marked?.has(id)) nextMarked.add(id); continue; }
    const { levelOutsideDeck, levelAliases: _a, treatAs: _t, levelAliasesOnField: _f, ...rest } = cur;
    const printed: Card = { ...rest, Level: levelOutsideDeck ?? cur.Level };
    const hits = rules.filter(r => r.side === at.side && r.zones.includes(at.zone) && r.match(printed));
    const forced = hits.filter(r => r.forced).at(-1)?.levels[0];
    const level = forced !== undefined ? String(forced) : printed.Level;
    const own = (cur.ownLevelSpecs ?? []).filter(s => !o.forcedOnly && at.side === 'self' && s.zones.includes(at.zone));
    const aliases = [...new Set([...own.filter(s => !s.asSigni || isSigniCard(cur)).flatMap(s => s.levels), ...hits.filter(r => !r.forced).flatMap(r => r.levels)])]
      .filter(v => String(v) !== level);
    const asSigni = !isSigniCard(cur) && own.find(s => s.asSigni);
    if (forced !== undefined || aliases.length > 0 || asSigni || cur.ownLevelSpecs) nextMarked.add(id);
    const outside = forced !== undefined ? printed.Level : undefined;
    if (cur.Level === level && levelOutsideDeck === outside && sameLevels(cur.levelAliases, aliases) && !!cur.treatAs === !!asSigni) continue;
    changes.set(id, {
      ...printed, Level: level, ...(outside !== undefined ? { levelOutsideDeck: outside } : {}),
      ...(aliases.length > 0 ? { levelAliases: aliases } : {}), ...(aliases.length > 0 && at.zone === 'field' ? { levelAliasesOnField: true } : {}),
      // 公式FAQ＝「レベル１のシグニである以外はカードに記載の情報に従う」＝クラスやパワーは持たない。
      ...(asSigni ? { treatAs: { ...printed, Type: 'シグニ', Level: String(asSigni.levels[0]), CardClass: '', Power: '-' } } : {}),
    } as Card);
  }
  if (changes.size === 0 && (marked?.size ?? 0) === nextMarked.size) return ctx;
  const next = new (ctx.cardMap.constructor as new (src: Map<string, CardData>) => MarkedMap)(ctx.cardMap);
  for (const [id, c] of changes) next.set(id, c);
  next.offFieldLevels = nextMarked;
  return { ...ctx, cardMap: next };
}

/** カード自身が宣言する読み替えを、効果の持ち主のカードに載せる（解決を始めるときに1回）。 */
export function withOwnLevelSpecs(cardMap: Map<string, CardData>, ids: readonly string[], effectsOf: (id: string) => readonly CardEffect[]): Map<string, CardData> {
  let next: MarkedMap | null = null;
  const marks = new Set((cardMap as MarkedMap).offFieldLevels ?? []);
  for (const id of ids) {
    const specs: OwnLevelSpec[] = [];
    for (const e of effectsOf(id)) {
      if (e.effectType !== 'CONTINUOUS' || e.action?.type !== 'STUB') continue;
      const act = e.action as StubAction;
      if (act.id === 'LEVEL_REFERENCE_OVERRIDE' && act.levelReferenceOverride && !act.levelReferenceFilter) {
        specs.push({ levels: range(act.levelReferenceOverride.min, act.levelReferenceOverride.max), zones: ['deck', 'hand', 'trash'] });
      } else if (act.id === 'LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT') specs.push({ levels: [4], zones: ['deck', 'hand', 'trash'] });
      else if (act.id === 'TREAT_AS_LEVEL1_IN_DECK_TRASH' && !act.deckTrashLevel1Filter) specs.push({ levels: [1], zones: ['deck', 'trash'], asSigni: true });
    }
    const card = specs.length > 0 ? cardOf(cardMap, id) : undefined;
    if (!card) continue;
    next ??= new (cardMap.constructor as new (src: Map<string, CardData>) => MarkedMap)(cardMap);
    next.set(id, { ...card, ownLevelSpecs: specs } as Card);
    marks.add(id);
  }
  if (!next) return cardMap;
  next.offFieldLevels = marks;
  return next;
}

const levelRef = (c: CardData, level: string, aliases: number[] | undefined) =>
  ({ Color: c.Color, CardClass: c.CardClass, Level: level, levelAliases: aliases });

/** デッキから公開した札の、公開したときのレベルを残す（`before`＝まだデッキにあったときの持ち主・`after`＝動かしたあと）。 */
export function recordRevealedLevels(before: PlayerState, after: PlayerState, revealed: readonly string[], cardMap: Map<string, CardData>): PlayerState {
  const refs = { ...(after.moved_card_refs ?? {}) };
  let changed = false;
  for (const id of revealed) {
    const c = cardOf(cardMap, id) as Card | undefined;
    if (!c) continue;
    const forced = c.levelOutsideDeck !== undefined ? c.Level : before.deck_signi_level_override?.optional ? undefined : deckSigniOverrideLevel(before, c);
    if (forced === undefined && !c.levelAliases?.length) continue;
    refs[id] = levelRef(c, String(forced ?? c.Level), c.levelAliases);
    changed = true;
  }
  return changed ? { ...after, moved_card_refs: refs } : after;
}

/** トラッシュ（公開領域）から動いたカードの、動く前のレベル・読み替えを残す（場に出たカードは場のレベルで読むので残さない）。 */
export function recordMovedLevels(before: PlayerState, after: PlayerState, cardMap: Map<string, CardData>): PlayerState {
  const marked = (cardMap as MarkedMap).offFieldLevels;
  if (!marked?.size || before.trash === after.trash) return after;
  const still = new Set(after.trash);
  const onField = new Set(fieldSigniStacks(after).flatMap(s => s ?? []));
  const refs = { ...(after.moved_card_refs ?? {}) };
  let changed = false;
  for (const id of before.trash) {
    if (!marked.has(id) || still.has(id) || onField.has(id)) continue;
    const c = cardOf(cardMap, id) as Card | undefined;
    if (!c || (c.levelOutsideDeck === undefined && !c.levelAliases?.length)) continue;
    refs[id] = levelRef(c, c.Level, c.levelAliases);
    changed = true;
  }
  return changed ? { ...after, moved_card_refs: refs } : after;
}

/** 選んだレベルで読むことに決めた札（「どのレベルとして扱うか」の答え）。続きの選択をはさんでも残る。 */
export function pinProcessedLevel(st: PlayerState, id: string, level: number, card: CardData): PlayerState {
  return { ...st, moved_card_refs: { ...(st.moved_card_refs ?? {}), [id]: levelRef(card, String(level), undefined) } };
}

/** 前の効果で動かした札のレベルを持ち込まない（色とクラスの記録はコストで払った札が使うので残す）。 */
export function clearRevealedLevels(st: PlayerState): PlayerState {
  const refs = st?.moved_card_refs;
  if (!refs || !Object.values(refs).some(r => r.Level !== undefined)) return st;
  return { ...st, moved_card_refs: Object.fromEntries(Object.entries(refs).map(([k, r]) => [k, { Color: r.Color, CardClass: r.CardClass }])) };
}
