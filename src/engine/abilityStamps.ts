/**
 * 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪⑫・ユーザー決定）＝**能力の喪失と付与の順番（タイムスタンプ）**。
 *
 * 原文が「能力を失う」だけ（「新たに得られない」が無い）なら、**失った後に得た能力は有効**（FAQ⑪）。
 * 後から適用された効果が前の効果を上書きする（FAQ⑫）。いつ適用されたかは：
 *   - 1回きりの効果（起動・自動・スペル・LB）＝**解決した時点**
 *   - 【常】＝その【常】を持つカードが**場に出た時点**
 * 「新たに得られない」付きの喪失は、後から得る能力も止める（従来どおり）。
 *
 * 🔑**仕組み**
 *   - 時計 `ability_clock`（両プレイヤーの状態に同じ値を持つ。大きい方を正とする）。
 *   - `executeAction`／`gateResume` の後で `stampAbilityRecords` が、**この呼び出しで新しく増えた**喪失・付与に
 *     その時点の値を刻む（書き手を1か所ずつ直さない＝engine の全経路に届く）。
 *   - 場に出た時点 `entered_at`＝時計を進めるたびに、まだ記録の無い場のシグニにその直前の値を振る。
 *     🔑**記録の無いシグニは「直近の刻みより後に場に出た」**（それより前に出ていれば刻みのときに記録された）＝
 *     読むときは `Infinity`（いちばん新しい）として扱えば順番は正しい。
 *   - 刻みの無い記録（この仕組みより前の盤面・engine の外で書かれた記録）は従来どおりに倒す
 *     ＝喪失は `Infinity`（後のどの付与より新しい＝付与は失う）、付与は `-Infinity`（失う）。
 */
import type { PlayerState, FieldGrant } from '../types';
import type { CardEffect } from '../types/effects';
import { fieldSigniStacks } from './cheerZoneView';

export interface LossStamp {
  /** 喪失が適用された時点。 */
  t: number;
  /** 「新たに得られない」＝後から得る能力も止める。 */
  ng: boolean;
  /**
   * 🆕2026-12-30（公式FAQ `WXEX1-02`・`WX25-P2-055`）＝「【常】能力を失う」「【常】能力と【自】能力を失う」＝失うのはこの種類だけ（省略＝すべて）。
   *   アイコンの付いていない付与（「【アサシン】を得る」）は【常】能力ではない＝残る（`keywordSurvives`）。
   */
  kinds?: readonly AbilityKind[];
}

export type AbilityKind = '常' | '自' | '起' | '出';

/** その効果の種類（アイコン）。ライフバーストなど、アイコンの無いものは undefined。 */
export function abilityKindOf(e: Pick<CardEffect, 'effectType' | 'onPlayIcon'>): AbilityKind | undefined {
  if (e.effectType === 'CONTINUOUS') return '常';
  if (e.effectType === 'ACTIVATED') return '起';
  if (e.effectType === 'AUTO') return e.onPlayIcon ? '出' : '自';
  return undefined;
}

/** 種類を絞った喪失が、その種類の能力に掛からないか。 */
const kindSpared = (loss: LossStamp, kind: AbilityKind | undefined): boolean => !!loss.kinds && (!kind || !loss.kinds.includes(kind));

/** 「【常】：〜」の形で得る語（これ以外の【　】のキーワードはアイコン無しで得る）。 */
const CONT_ICON_GRANTS: readonly string[] = ['アタックできない', 'バニッシュされない', '正面以外追加アタック'];

/** 付与キーワードが喪失の後も残るか（`grantSurvives`＋種類を絞った喪失）。 */
export function keywordSurvives(loss: LossStamp | undefined, grantT: number | undefined, kw: string): boolean {
  if (loss && kindSpared(loss, CONT_ICON_GRANTS.includes(kw.split(':')[0]) ? '常' : undefined)) return true;
  return grantSurvives(loss, grantT);
}

/** 2つの喪失を合わせる（新しいほうの時点・どちらかが「新たに得られない」なら止める）。 */
export function mergeLoss(a: LossStamp | undefined, b: LossStamp | undefined): LossStamp | undefined {
  if (!a) return b;
  if (!b) return a;
  const kinds = a.kinds && b.kinds ? [...new Set([...a.kinds, ...b.kinds])] : undefined;
  return { t: Math.max(a.t, b.t), ng: a.ng || b.ng, ...(kinds ? { kinds } : {}) };
}

/**
 * 🆕2026-12-22（ユーザー裁定・公式FAQ PR-289／WX11-038）＝**能力ではない付与**の印（付与の時点の代わりに刻む値）。
 *   「それは『【常】：アタックできない。』を**得る**」＝能力を得た／「このターン、それは**アタックできない**」＝能力ではない制限。
 *   読み手は同じ語（`keyword_grants`）を見るので、語は変えずに時点の側で区別する：
 *   能力の喪失で消えない・「新たに得られない」で止まらない・「能力を得た」に数えない。
 *   ⚠DB へ JSON で保存するので `Infinity` は使えない（実際の時点は 2 以上）。
 */
export const NON_ABILITY_STAMP = -1;

/** その付与（時点 `grantT`）が喪失の後も残るか。喪失が無ければ残る。 */
export function grantSurvives(loss: LossStamp | undefined, grantT: number | undefined): boolean {
  if (!loss) return true;
  if (grantT === NON_ABILITY_STAMP) return true;
  if (loss.ng) return false;
  return (grantT ?? -Infinity) > loss.t;
}

/** そのシグニが場に出た時点（記録が無ければ直近の刻みより後＝`Infinity`）。 */
export function enteredAt(state: Pick<PlayerState, 'entered_at'> | undefined, num: string): number {
  return state?.entered_at?.[num] ?? Infinity;
}

/** 1回きりの喪失（`abilities_removed`）の時点。失っていなければ undefined。 */
export function perCardLossOf(state: Pick<PlayerState, 'abilities_removed' | 'abilities_removed_info'> | undefined, num: string): LossStamp | undefined {
  if (!state?.abilities_removed) return undefined;
  const base = num.split('#')[0];
  const key = state.abilities_removed.includes(num) ? num : state.abilities_removed.includes(base) ? base : null;
  if (key === null) return undefined;
  const info = state.abilities_removed_info?.[key];
  return { t: info?.t ?? Infinity, ng: !!info?.ng, ...(info?.kinds ? { kinds: info.kinds } : {}) };
}

/** 付与された効果のうち、喪失の後も残るものだけ（印刷の効果＝`grantedAt` の無いもの は失う）。 */
export function effectsSurvivingLoss(effs: CardEffect[], loss: LossStamp | undefined): CardEffect[] {
  if (!loss) return effs;
  return effs.filter(e => kindSpared(loss, abilityKindOf(e)) || (e.grantedAt !== undefined && grantSurvives(loss, e.grantedAt)));
}

/** 印刷の能力をすべて失っているか（「【常】能力を失う」だけなら、ほかの種類の能力が印刷されていれば失い切っていない）。 */
export function losesEveryPrinted(loss: LossStamp | undefined, printed: CardEffect[] | undefined): boolean {
  return !!loss && !(loss.kinds && effectsSurvivingLoss(printed ?? [], loss).length > 0);
}

/** 付与キーワードの時点（`keyword_grants` / `keyword_grants_until_opp_turn`）。 */
export function keywordGrantAt(state: Pick<PlayerState, 'ability_stamps'> | undefined, store: string, num: string, kw: string): number | undefined {
  return state?.ability_stamps?.[`kw:${store}:${num}:${kw}`];
}

/** センタールリグの能力喪失の時点のキー（`ability_stamps`）。 */
const LRIG_LOSS_KEY = 'lrig_loss';
/** 🆕2026-12-26（公式FAQ `WXEX1-26`）＝「基本リミットはNになる」（`lrig_base_limit_override`）を適用した時点のキー。 */
export const BASE_LIMIT_KEY = 'lrig_base_limit';

/** ルリグの喪失（センタールリグの `lrig_abilities_disabled`・対戦相手の【常】による喪失＋その札の `abilities_removed`）。 */
export function lrigLossOf(
  state: Pick<PlayerState, 'field' | 'lrig_abilities_disabled' | 'lrig_abilities_lost_cont' | 'abilities_removed' | 'abilities_removed_info' | 'ability_stamps'>, num: string,
): LossStamp | undefined {
  const center = state.field?.lrig?.at(-1) === num ? centerLrigLoss(state) : undefined;
  return mergeLoss(center, perCardLossOf(state, num));
}

/**
 * 🆕2026-12-22（§5.3 `O-606`）＝センタールリグの喪失（1回きりの `lrig_abilities_disabled`＋対戦相手の【常】の写し `lrig_abilities_lost_cont`）。
 *   🔴**`lrig_abilities_disabled` を直接読まない**＝旧は【常】による喪失（`WXEX2-03`）がプレイヤー単位の付与・ルリグの宣言に届かなかった。
 */
export function centerLrigLoss(
  state: Pick<PlayerState, 'field' | 'lrig_abilities_disabled' | 'lrig_abilities_lost_cont' | 'ability_stamps'>,
): LossStamp | undefined {
  const once = state.lrig_abilities_disabled ? { t: state.ability_stamps?.[LRIG_LOSS_KEY] ?? Infinity, ng: false } : undefined;
  return mergeLoss(once, contLrigLossOf(state));
}

/** 対戦相手の【常】によるセンタールリグの喪失だけ（いまのセンタールリグに掛かっていれば）。 */
export function contLrigLossOf(state: Pick<PlayerState, 'field' | 'lrig_abilities_lost_cont'>): LossStamp | undefined {
  const c = state.lrig_abilities_lost_cont;
  return c && c.lrig === state.field?.lrig?.at(-1) ? { t: c.t, ng: c.ng } : undefined;
}

/** センタールリグが能力を失っているか（印刷された能力はどの喪失でも失う）。 */
export function centerLrigAbilitiesLost(state: Pick<PlayerState, 'field' | 'lrig_abilities_disabled' | 'lrig_abilities_lost_cont' | 'ability_stamps'>): boolean {
  return !!centerLrigLoss(state);
}

/** その札に付いている付与キーワードのうち、喪失の後も残るもの（両ストア）。 */
export function aliveGrantedKeywords(
  state: Pick<PlayerState, 'keyword_grants' | 'keyword_grants_until_opp_turn' | 'ability_stamps'>, num: string, loss: LossStamp | undefined,
): string[] {
  return KW_STORES.flatMap(store => (state[store]?.[num] ?? []).filter(kw => keywordSurvives(loss, keywordGrantAt(state, store, num, kw), kw)));
}

/** 能力ではない制限として付与キーワードを足す（`NON_ABILITY_STAMP`）。すでに同じ語を能力として得ていれば能力のまま。 */
export function withNonAbilityKeywords(
  state: PlayerState, num: string, kws: string[], store: 'keyword_grants' | 'keyword_grants_until_opp_turn' = 'keyword_grants',
): PlayerState {
  const cur = state[store]?.[num] ?? [];
  const added = kws.filter(kw => !cur.includes(kw));
  if (added.length === 0) return state;
  return {
    ...state,
    [store]: { ...(state[store] ?? {}), [num]: [...cur, ...added] },
    ability_stamps: { ...(state.ability_stamps ?? {}), ...Object.fromEntries(added.map(kw => [`kw:${store}:${num}:${kw}`, NON_ABILITY_STAMP])) },
  };
}

/** `before` から増えた付与（個体のキーワード・場レベルのキーワード）を「能力ではない」と印す（`notAbility` のアクションの出口）。 */
export function markNonAbilityGrants(before: PlayerState, after: PlayerState): PlayerState {
  let st = after;
  const stamps: Record<string, number> = { ...(st.ability_stamps ?? {}) };
  let changed = false;
  for (const store of KW_STORES) {
    for (const [num, kws] of Object.entries(st[store] ?? {})) {
      for (const kw of kws) if (!(before[store]?.[num] ?? []).includes(kw)) { stamps[`kw:${store}:${num}:${kw}`] = NON_ABILITY_STAMP; changed = true; }
    }
  }
  if (changed) st = { ...st, ability_stamps: stamps };
  for (const store of FIELD_GRANT_STORES) {
    const old = new Set(before[store] ?? []);
    if (!st[store]?.some(g => g.kind === 'keyword' && !old.has(g))) continue;
    st = { ...st, [store]: st[store]!.map(g => (g.kind === 'keyword' && !old.has(g) ? { ...g, notAbility: true } : g)) };
  }
  return st;
}

const KW_STORES = ['keyword_grants', 'keyword_grants_until_opp_turn'] as const;
const EFFECT_STORES = ['granted_effects', 'granted_effects_until_opp_turn'] as const;
/** 🆕2026-12-22（`O-606`）＝センタールリグがプレイヤー単位の表で得た能力（`GRANT_LRIG_ABILITY`）＝得た時点を刻む（失った後に得たものは残す）。 */
const LRIG_EFFECT_STORES = ['lrig_granted_auto_effects', 'lrig_granted_auto_effects_until_opp_turn'] as const;
const FIELD_GRANT_STORES = ['field_grants_active', 'field_grants_next_turn', 'field_grants_next_opp_turn', 'field_grants_after_next_turn'] as const;

/** 刻みが要る新しい記録があるか（1つでもあれば時計を進める）。 */
function needsStamp(before: PlayerState, after: PlayerState): boolean {
  if (after.lrig_abilities_disabled && (!before.lrig_abilities_disabled || after.ability_stamps?.[LRIG_LOSS_KEY] === undefined)) return true;
  if (after.lrig_base_limit_override !== undefined && (before.lrig_base_limit_override !== after.lrig_base_limit_override || after.ability_stamps?.[BASE_LIMIT_KEY] === undefined)) return true;
  for (const num of after.abilities_removed ?? []) {
    if (!(before.abilities_removed ?? []).includes(num) || after.abilities_removed_info?.[num]?.t === undefined) return true;
  }
  for (const store of KW_STORES) {
    for (const [num, kws] of Object.entries(after[store] ?? {})) {
      for (const kw of kws) {
        if (!(before[store]?.[num] ?? []).includes(kw) || keywordGrantAt(after, store, num, kw) === undefined) return true;
      }
    }
  }
  for (const store of EFFECT_STORES) {
    for (const effs of Object.values(after[store] ?? {})) if (effs.some(e => e.grantedAt === undefined)) return true;
  }
  for (const store of LRIG_EFFECT_STORES) {
    const old = new Set(before[store] ?? []);
    if ((after[store] ?? []).some(e => e.grantedAt === undefined && !old.has(e))) return true;
  }
  for (const store of FIELD_GRANT_STORES) {
    if ((after[store] ?? []).some(g => (g as { t?: number }).t === undefined)) return true;
  }
  return false;
}

function stampSide(before: PlayerState, after: PlayerState, t: number, enterT: number): PlayerState {
  let st: PlayerState = after;
  // 場に出た時点（記録の無い場のシグニ＝この刻みより前に出た）／場を離れた札の記録は消す。
  // ⚠センタールリグも数える（ルリグの【常】の時点＝グロウした時点）。
  const tops = new Set([
    ...fieldSigniStacks(st).flatMap(s => (s?.at(-1) ? [s.at(-1)!] : [])),
    ...(st.field.lrig.at(-1) ? [st.field.lrig.at(-1)!] : []),
  ]);
  const entered: Record<string, number> = {};
  for (const n of tops) entered[n] = st.entered_at?.[n] ?? enterT;
  st = { ...st, entered_at: entered, ability_clock: t };
  // 1回きりの喪失。
  if (st.abilities_removed?.length) {
    const info: NonNullable<PlayerState['abilities_removed_info']> = { ...(st.abilities_removed_info ?? {}) };
    for (const num of st.abilities_removed) {
      const wasLost = (before.abilities_removed ?? []).includes(num);
      const cur = info[num];
      if (!wasLost) {
        // 新しい喪失＝この時点を刻む（`ng` は書き手か予約が書いたもの。喪失が切れた札の記録はターン境界で消える＝`pruneAbilityStamps`）。
        info[num] = { t, ...(cur?.ng ? { ng: true } : {}), ...(cur?.kinds ? { kinds: cur.kinds } : {}) };
      } else if (cur?.t === undefined) {
        info[num] = { ...(cur ?? {}), t };
      }
    }
    st = { ...st, abilities_removed_info: info };
  }
  // 付与キーワード。
  const stamps: Record<string, number> = { ...(st.ability_stamps ?? {}) };
  for (const store of KW_STORES) {
    for (const [num, kws] of Object.entries(st[store] ?? {})) {
      for (const kw of kws) {
        const key = `kw:${store}:${num}:${kw}`;
        const isNew = !(before[store]?.[num] ?? []).includes(kw);
        // この呼び出しで「能力ではない」と印された付与はそのまま（前の付与の名残の印は `before` 側にもある＝上書きする）。
        if (isNew && stamps[key] === NON_ABILITY_STAMP && before.ability_stamps?.[key] !== NON_ABILITY_STAMP) continue;
        if (isNew || stamps[key] === undefined) stamps[key] = t;
      }
    }
  }
  if (st.lrig_abilities_disabled && (!before.lrig_abilities_disabled || stamps[LRIG_LOSS_KEY] === undefined)) stamps[LRIG_LOSS_KEY] = t;
  if (st.lrig_base_limit_override !== undefined && (before.lrig_base_limit_override !== st.lrig_base_limit_override || stamps[BASE_LIMIT_KEY] === undefined)) stamps[BASE_LIMIT_KEY] = t;
  st = { ...st, ability_stamps: stamps };
  // 付与された効果。
  for (const store of EFFECT_STORES) {
    const m = st[store];
    if (!m) continue;
    let changed = false;
    const next: Record<string, CardEffect[]> = {};
    for (const [num, effs] of Object.entries(m)) {
      next[num] = effs.map(e => {
        if (e.grantedAt !== undefined) return e;
        changed = true;
        return { ...e, grantedAt: t };
      });
    }
    if (changed) st = { ...st, [store]: next };
  }
  // ルリグがプレイヤー単位の表で得た能力（この呼び出しで増えたものだけ＝前からある刻みの無いものは「前から」のまま）。
  for (const store of LRIG_EFFECT_STORES) {
    const old = new Set(before[store] ?? []);
    const arr = st[store];
    if (!arr?.some(e => e.grantedAt === undefined && !old.has(e))) continue;
    st = { ...st, [store]: arr.map(e => (e.grantedAt === undefined && !old.has(e) ? { ...e, grantedAt: t } : e)) };
  }
  // 場レベルの付与・喪失。
  for (const store of FIELD_GRANT_STORES) {
    const arr = st[store];
    if (!arr?.some(g => (g as { t?: number }).t === undefined)) continue;
    st = { ...st, [store]: arr.map(g => ((g as { t?: number }).t === undefined ? { ...g, t } as FieldGrant : g)) };
  }
  return st;
}

/**
 * この呼び出しで新しく増えた喪失・付与に時点を刻む（両プレイヤー）。何も増えていなければ元のまま返す。
 * `before`／`after` は ownerState/otherState の組。
 */
export function stampAbilityRecords<T extends { ownerState: PlayerState; otherState: PlayerState }>(
  before: { ownerState: PlayerState; otherState: PlayerState },
  after: T,
): T {
  const ownerNew = needsStamp(before.ownerState, after.ownerState);
  const otherNew = needsStamp(before.otherState, after.otherState);
  if (!ownerNew && !otherNew) return after;
  const base = Math.max(after.ownerState.ability_clock ?? 0, after.otherState.ability_clock ?? 0);
  const enterT = base + 1;
  const t = base + 2;
  return {
    ...after,
    ownerState: stampSide(before.ownerState, after.ownerState, t, enterT),
    otherState: stampSide(before.otherState, after.otherState, t, enterT),
  };
}

/** 失っている札の集合＋それぞれの喪失の時点（`collectContinuousAbilitiesRemovedSigni` などが返す）。 */
export type RemovedSet = Set<string> & {
  lossOf?: Map<string, LossStamp>;
  /**
   * 🆕2026-12-26（§5.3 `O-622`・公式FAQ `WXEX2-04`・`WX11-038`）＝「効果を受けない」ので能力は失わないが、「新たに得られない」は受けているシグニ → その時点。
   *   ほかのカードから得続けている能力は失い、新たに能力を得られない（すでに与え終わった1回きりの付与は残る＝公式FAQ）。
   */
  gainBlocked?: Map<string, number>;
};

/** 能力は失わないが新たに得られないシグニを足す（早い時点を残す）。 */
export function addGainBlock(set: RemovedSet, num: string, t: number): void {
  const m = (set.gainBlocked ??= new Map());
  m.set(num, Math.min(m.get(num) ?? Infinity, t));
}

/** 集合に1枚足す（時点は合わせる）。 */
export function addLoss(set: RemovedSet, num: string, loss: LossStamp): void {
  set.add(num);
  const m = (set.lossOf ??= new Map());
  m.set(num, mergeLoss(m.get(num), loss)!);
}

/**
 * 失っている札なら、効果のうち**喪失の後に得たもの**だけを返す（印刷の効果は失う）。失っていなければそのまま。
 * 時点の分からない集合（素の `Set`）は従来どおり全部失う。
 */
export function survivingEffects(removed: ReadonlySet<string> | RemovedSet | undefined, num: string, effs: CardEffect[]): CardEffect[] {
  if (!removed) return effs;
  const base = num.split('#')[0];
  if (!removed.has(num) && !removed.has(base)) return effs;
  const m = (removed as RemovedSet).lossOf;
  const loss = m?.get(num) ?? m?.get(base) ?? { t: Infinity, ng: false };
  return effectsSurvivingLoss(effs, loss);
}

/** 失っている札の喪失の時点（集合に無ければ undefined・時点の分からない集合なら Infinity）。 */
export function lossOfRemoved(removed: ReadonlySet<string> | RemovedSet | undefined, num: string): LossStamp | undefined {
  if (!removed) return undefined;
  const base = num.split('#')[0];
  if (!removed.has(num) && !removed.has(base)) return undefined;
  const m = (removed as RemovedSet).lossOf;
  return m?.get(num) ?? m?.get(base) ?? { t: Infinity, ng: false };
}

/** 失っている集合を合わせる（時点も合わせる）。素の `Set` の札は時点 `Infinity`。 */
export function unionRemoved(...sets: (ReadonlySet<string> | RemovedSet | undefined)[]): RemovedSet {
  const out: RemovedSet = new Set<string>();
  for (const set of sets) {
    if (!set) continue;
    const m = (set as RemovedSet).lossOf;
    for (const n of set) addLoss(out, n, m?.get(n) ?? { t: Infinity, ng: false });
    for (const [n, t] of (set as RemovedSet).gainBlocked ?? []) addGainBlock(out, n, t);
  }
  return out;
}

/**
 * ターン境界・フェイズ境界で `abilities_removed` を作り直したあとに呼ぶ（`turnScopedState.ts`）。
 * ①昇格した喪失（予約から `abilities_removed` へ入った札）にこの時点を刻む（直前の付与より新しく、後の付与より古い）
 * ②もう喪失の記録のどこにも無い札の `abilities_removed_info` を消す（「新たに得られない」の名残を残さない）
 * ③無くなった付与キーワードの時点・場を離れた札の `entered_at` を消す。
 */
export function pruneAbilityStamps(before: PlayerState, after: PlayerState): PlayerState {
  const clock = after.ability_clock ?? 0;
  const live = new Set<string>([
    ...(after.abilities_removed ?? []),
    ...(after.abilities_removed_next_turn ?? []),
    ...Object.keys(after.abilities_removed_until_next_own_turn ?? {}),
    ...(after.abilities_removed_next_main_phase ?? []),
  ]);
  const prevActive = new Set(before.abilities_removed ?? []);
  const info: NonNullable<PlayerState['abilities_removed_info']> = {};
  for (const n of live) {
    const cur = after.abilities_removed_info?.[n];
    const active = (after.abilities_removed ?? []).includes(n);
    if (active && !prevActive.has(n)) info[n] = { t: clock + 0.5, ...(cur?.ng ? { ng: true } : {}) };
    else if (active || cur?.ng) info[n] = { ...(cur ?? {}), ...(active ? {} : { t: undefined }) };
  }
  const stamps: Record<string, number> = {};
  for (const store of KW_STORES) {
    for (const [num, kws] of Object.entries(after[store] ?? {})) {
      for (const kw of kws) {
        const key = `kw:${store}:${num}:${kw}`;
        if (after.ability_stamps?.[key] !== undefined) stamps[key] = after.ability_stamps[key];
      }
    }
  }
  if (after.lrig_abilities_disabled) {
    stamps[LRIG_LOSS_KEY] = (before.lrig_abilities_disabled ? after.ability_stamps?.[LRIG_LOSS_KEY] : undefined) ?? clock + 0.5;
  }
  if (after.lrig_base_limit_override !== undefined && after.ability_stamps?.[BASE_LIMIT_KEY] !== undefined) stamps[BASE_LIMIT_KEY] = after.ability_stamps[BASE_LIMIT_KEY];
  const hasInfo = Object.keys(info).length > 0;
  const hasStamps = Object.keys(stamps).length > 0;
  return {
    ...after,
    abilities_removed_info: hasInfo ? info : undefined,
    ability_stamps: hasStamps ? stamps : undefined,
  };
}

/** 状態に記録された1回きりの喪失（`abilities_removed`）を、時点つきの集合にする。 */
export function perCardRemoved(...states: (Pick<PlayerState, 'abilities_removed' | 'abilities_removed_info'> | undefined)[]): RemovedSet {
  const out: RemovedSet = new Set<string>();
  for (const st of states) for (const n of st?.abilities_removed ?? []) addLoss(out, n, perCardLossOf(st, n)!);
  return out;
}
