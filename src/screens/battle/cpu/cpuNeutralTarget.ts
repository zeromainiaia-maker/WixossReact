import type { CardData, PendingInteractionDef, PlayerState } from '../../../types';
import type { CardEffect, EffectAction, StubAction, TargetFilter } from '../../../types/effects';
import { cardOf, fieldLevelOf, matchesFilter } from '../../../engine/execUtils';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import type { DeclarationScalingCost } from './cpuDeclarationCost';

/**
 * 🆕2026-12-30（§5.3 `O-624`）＝**両方の場から1体を選び、得か損かが効果の種類だけでは決まらない対象**の選び方。
 *
 * 🔴旧＝向きが読めないので乱数（`pickCpuTargets`）。先読みで点が動く候補があればそちらを選ぶが、レベル・クラス・置き場所は
 *   盤面の点に出ないので、「〜してもよい」でも意味の無い対象を取っていた（`WXK07-032`・`WDK09-015` ほか）。
 * ■ 候補ごとに「CPU にとっての得」を数にして並べる。任意なら得のある候補だけ＝無ければ選ばない。
 * ⚠先読み（`pickCpuTargetsByLookahead`）はこの並びより良い候補があれば従来どおり差し替える。
 */

type SelectInter = Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>;
type Rec = Record<string, unknown>;

const REPOSITION_IDS = new Set(['SIGNI_REPOSITION', 'MOVE_TARGET_SIGNI_TO_OTHER_ZONE']);
const NEUTRAL_STUB_IDS = new Set([...REPOSITION_IDS, 'COPY_TARGET_POWER', 'COPY_CARD', 'INTERNAL_APPLY_CLASS_CHANGE', 'CLASS_CHANGE']);

function isNeutral(n: Rec): boolean {
  return n.type === 'SET_BASE_LEVEL' || n.type === 'POWER_SET' || (n.type === 'STUB' && NEUTRAL_STUB_IDS.has(String(n.id)));
}

/** 効果の木を前から順に歩く。 */
function* walk(node: unknown): Generator<Rec> {
  if (Array.isArray(node)) { for (const v of node) yield* walk(v); return; }
  if (!node || typeof node !== 'object') return;
  yield node as Rec;
  for (const v of Object.values(node)) if (v && typeof v === 'object') yield* walk(v);
}

/** 選んだ札に何をするか（この対話の処理 → 続き → 宣言した対象への処理の順）。読めなければ `null`。 */
export function neutralTargetAction(inter: Pick<SelectInter, 'thenAction' | 'continuation'>, stored?: DeclarationScalingCost['storedAction']): Rec | null {
  const then = inter.thenAction as unknown as Rec | undefined;
  if (then && isNeutral(then)) return then;
  for (const n of walk(inter.continuation)) if (isNeutral(n)) return n;
  return stored && isNeutral(stored as Rec) ? stored as Rec : null;
}

export interface NeutralTargetDeps {
  cpuState: PlayerState;
  oppState: PlayerState;
  cardMap: Map<string, CardData>;
  effectsOf?: (id: string) => readonly CardEffect[];
  /** いまのターンが CPU のターンか（省略＝CPU のターン）。 */
  isCpuTurn?: boolean;
  /** 札の価値（パワー＋効果）。 */
  value: (id: string) => number;
  /** 実効パワー。 */
  powerOf: (id: string) => number;
  isMine: (id: string) => boolean;
}

/** CPU がこれから使える札の効果（手札・場のシグニ・センターとアシストのルリグ・ルリグデッキ）。 */
function* myActions(d: NeutralTargetDeps): Generator<EffectAction> {
  const f = d.cpuState.field;
  const ids = [...d.cpuState.hand, ...fieldSigniStacks(d.cpuState).flatMap(s => s?.at(-1) ?? []),
    ...[f.lrig, f.assist_lrig_l, f.assist_lrig_r].flatMap(z => z?.at(-1) ?? []), ...d.cpuState.lrig_deck];
  for (const id of ids) for (const e of d.effectsOf?.(id) ?? []) if (e.action) yield e.action;
}

/** その札が、レベルが変わると CPU の効果の対象（相手のシグニを取る効果）に**新しく入る**か。 */
function entersMyReach(id: string, from: number, to: number, d: NeutralTargetDeps): boolean {
  const card = cardOf(d.cardMap, id);
  if (!card || from === to) return false;
  for (const a of myActions(d)) for (const n of walk(a)) {
    const t = (n.target ?? n.source ?? n.selectTarget) as { type?: string; owner?: string; filter?: TargetFilter } | undefined;
    if (t?.type !== 'SIGNI' || t.owner === 'self' || !t.filter?.level) continue;
    const hit = (lv: number) => matchesFilter({ ...card, Level: String(lv) }, t.filter, d.powerOf(id), undefined, undefined, lv);
    if (!hit(from) && hit(to)) return true;
  }
  return false;
}

/** CPU の札がそのクラスを条件・対象に使っているか（クラスを変える効果そのものは除く）。 */
function caresAboutClass(cls: string, d: NeutralTargetDeps): boolean {
  const f = d.cpuState.field;
  const ids = [...d.cpuState.hand, ...fieldSigniStacks(d.cpuState).flatMap(s => s?.at(-1) ?? []), ...(f.lrig.at(-1) ? [f.lrig.at(-1)!] : [])];
  return ids.some(id => (d.effectsOf?.(id) ?? []).some(e => {
    for (const n of walk(e)) if (n.type !== 'STUB' && [n.story, n.cardClass].flat().includes(cls)) return true;
    return false;
  }));
}

function hasClass(id: string, cls: string, d: NeutralTargetDeps): boolean {
  const over = d.cpuState.card_class_overrides?.[id] ?? d.oppState.card_class_overrides?.[id];
  return (over ?? cardOf(d.cardMap, id)?.CardClass ?? '').includes(cls);
}

function isDown(id: string, st: PlayerState): boolean {
  const zi = st.field.signi.findIndex(z => z?.at(-1) === id);
  return zi >= 0 && !!st.field.signi_down?.[zi];
}

/** 宣言する数字で基本パワーが決まるとき（`WXDi-P07-086`）の、宣言できる最小・最大のパワー。 */
function powerRangeOf(action: Rec, inter: Pick<SelectInter, 'continuation'>): [number, number] | null {
  if (typeof action.value === 'number') return [action.value, action.value];
  for (const n of walk(inter.continuation)) {
    const ns = (n as { numberChoices?: number[] }).numberChoices;
    if (ns?.length) { const m = Number(action.multiplier ?? 1); return [Math.min(...ns) * m, Math.max(...ns) * m]; }
  }
  return null;
}

/** 候補1枚を選んだときの、CPU にとっての得（正＝得・0＝何も変わらない・負＝損）。 */
function gainOf(id: string, action: Rec, inter: Pick<SelectInter, 'continuation'>, d: NeutralTargetDeps, cares: boolean, cls: string): number {
  const mine = d.isMine(id);
  if (action.type === 'SET_BASE_LEVEL') {
    const from = fieldLevelOf(id, d.cpuState, d.oppState, d.cardMap), to = Number(action.value);
    if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return 0;
    if (!mine && entersMyReach(id, from, to, d)) return 1 + d.value(id);
    // 必ず選ぶなら、相手のシグニより自分のシグニ（レベルを数える自分の効果を崩す）を後ろへ。
    return mine ? -2 : -1;
  }
  if (action.type === 'POWER_SET') {
    const range = powerRangeOf(action, inter);
    return !range ? 0 : mine ? range[1] - d.powerOf(id) : d.powerOf(id) - range[0];
  }
  switch (String(action.id)) {
    case 'COPY_TARGET_POWER': return d.powerOf(id);
    case 'COPY_CARD': return d.value(id);
    case 'INTERNAL_APPLY_CLASS_CHANGE': case 'CLASS_CHANGE': {
      if (hasClass(id, cls, d)) return 0;
      // そのクラスを使う札が自分にあれば、このターンにアタックできるシグニから（《ドーナ　ＦＯＵＲＴＨ＋＋＋》＝相手のターンは相手のシグニでも誘発する）。
      if (cares && mine === (d.isCpuTurn ?? true) && !isDown(id, mine ? d.cpuState : d.oppState)) return 3;
      return mine ? -1 : 1;   // 相手のシグニは元のクラスを失う／自分のシグニが失うのは損
    }
    default: return 0;   // 置き場所を変えるだけ＝得になる動かし方は先読みが見つける
  }
}

/** 並べた候補（任意なら得のあるものだけ）。向きが読めない効果は `null`＝呼び手の従来の選び方。 */
export function neutralTargetOrder(
  inter: SelectInter, candidates: readonly string[], stored: DeclarationScalingCost['storedAction'], d: NeutralTargetDeps,
): string[] | null {
  const action = neutralTargetAction(inter, stored);
  if (!action) return null;
  const cls = String((action as unknown as StubAction).classChange?.newClass ?? (action.type === 'STUB' ? action.value ?? '' : ''));
  const cares = !!cls && caresAboutClass(cls, d);
  const gain = new Map(candidates.map(id => [id, gainOf(id, action, inter, d, cares, cls)]));
  const list = inter.optional ? candidates.filter(id => gain.get(id)! > 0) : [...candidates];
  return list.sort((a, b) => (gain.get(b)! - gain.get(a)!) || (Number(d.isMine(a)) - Number(d.isMine(b))) || (d.value(b) - d.value(a)));
}
