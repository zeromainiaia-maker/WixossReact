import type { CardData, PendingInteractionDef, PlayerState } from '../../../types';
import type { CardEffect, EffectAction } from '../../../types/effects';
import { cardStrength, effectValueOf } from './cpuCardStrength';
import { pickTrapCards } from './cpuTrapValue';
import type { CpuSideTarget, CpuTargetMode, CpuTargetSide, CpuTargetSpec } from './cpuDeckPlan';
import { cpuAttackValueOf } from './cpuBoardEval';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { canAddToSelection, findValidConstrainedSelection, cardOf, selectOptionalCostEnergy } from '../../../engine/execUtils';
import { shuffle as rngShuffle } from '../../../engine/rng';
import { isZoneFrozen } from '../../../engine/cheerZoneView';
import { declareNameCandidates } from '../ui/declareNameCandidates';
import { isNameDeclareChoose, pickCpuDeclaredName } from './cpuDeclareName';
import { pickCpuGuess } from './cpuDeclareGuess';
import { cardHasAbilityIcon } from '../../../engine/effectEngine';
import type { CpuEnergyReserve } from './cpuActivate';
import { reserveKeptAfterPaying } from './cpuGrowReserve';
import { canAffordDeclarationCost, type DeclarationScalingCost } from './cpuDeclarationCost';
import { bestCrossZones } from './cpuCrossSlot';
import { neutralTargetAction, neutralTargetOrder } from './cpuNeutralTarget';
import { cpuCondKeep, cpuCrossKeep, cpuLevelKeep, cpuLrigLevelOf } from './cpuHandLimit';

/**
 * 🆕2026-09-26＝**作戦データの「エナの扱い」で並べ替えたエナ**を持つ盤面（`selectOptionalCostEnergy` は先頭から払う）。
 * ⚠並べ替えは安定＝順位が無ければ元の盤面そのもの（挙動不変）。返す instance ID は元と同じなので実行側は変わらない。
 */
const payOrderedState = (st: PlayerState, reserve: CpuEnergyReserve | undefined): PlayerState => {
  const rank = reserve?.payRank;
  return rank ? { ...st, energy: [...st.energy].sort((a, b) => rank(a) - rank(b)) } : st;
};

/**
 * 🆕**CPU の対話応答**（§5.6 `C-8`・2026-09-17）＝効果の途中で CPU に回ってくる選択（対象・選択肢・サーチ・
 * パワーの割り振り・ゾーン・配置し直し）に**何と答えるか**を決める純関数群。
 *
 * ■ なぜ要るか＝旧実装は `BattleScreen.tsx` の `useEffect` に直書きで、
 *   **選択肢はいつも「押せる先頭」**＝「支払う／支払わない」「AかB」の**分岐の片側しか踏まなかった**（CPU 戦で残り半分が一度も動かない）。
 *   対象は**完全ランダム**＝相手のエースを除去できる場面で弱いシグニを選び、自分のシグニを選べる効果なら自分を選ぶこともあった。
 *   golden から呼べない（React の中）ので固定もできなかった。
 *
 * ■ 方針＝**混合**（2026-09-17 ユーザー決定）
 *   - 効果の種類で損得が分かる選択は**得な方**（相手の強いシグニを除去／自分の強いシグニを強化／自分が失うなら弱い札から）。
 *   - 「してもよい」で断る肢（`declines`）がある選択は**する**（支払いがあれば、払えるときだけ払う）。
 *   - 損得が機械的に分からない選択（「AかB」）は**乱数**（`engine/rng` の seam＝seed で再現可）＝**両方の分岐を踏む**。
 *
 * ■ 規律（§5.6.3）＝ここは「通った候補から選ぶ」だけ。可否（`available`・候補集合・制約）は engine が決めた値をそのまま使い、
 *   実行は人間と同じハンドラ（`handleEffectInteraction` ほか）が行う。
 */
export interface CpuInteractionCtx {
  /** CPU 自身の盤面（支払いのエナを選ぶ・候補の持ち主を見分ける）。 */
  cpuState: PlayerState;
  /** 相手（人間）の盤面。 */
  oppState: PlayerState;
  /** カード番号（instance の `#…` を外した番号）→ カード。 */
  cardMap: Map<string, CardData>;
  /** 🆕§5.7 `S-1`＝instance ID → そのカードの効果（付与を含む）。あれば「パワー＋効果の強さ」で比べる。 */
  effectsOf?: (id: string) => readonly CardEffect[];
  /** 🆕§5.7 `S-2`＝CPU デッキの作戦データによる「手元に置く価値」の加点（キーカード・コンボのパーツ）。場のカードには足さない。 */
  planBonus?: (id: string) => number;
  /**
   * 🆕§5.7 `S-32`（2026-09-21 ユーザー要望）＝**効果の対象の狙い方**（デッキごとの指示）。
   * `mode`＝大まかな指示（強いもの／落とせるもの／弱いもの）・`targetBonus`＝固有のカード指定（狙う／狙わない）。
   * ⚠**省略できる**＝渡さなければ `strongest`＋加点0＝`S-22` のときの挙動。
   */
  targetMode?: CpuTargetMode;
  /**
   * 🆕2026-09-26 `S-36`＝**相手の札・自分の札で別々の狙い方**（`resolveCpuTargetSpec` が解決した値）。
   * 渡せば `targetMode` より優先する（`targetMode` は両側へ同じ狙い方を当てる旧い口）。
   */
  targetSpec?: CpuTargetSpec;
  /**
   * 🆕`S-36`＝**場のシグニの実効パワー**（engine の `calcFieldPowers`）＝「効果後に正面を上回る」で
   * **候補ではない正面のシグニ**のパワーを引くのに使う。⚠**遅延評価**（その狙い方のときだけ計算する）。
   */
  fieldPowers?: () => ReadonlyMap<string, number>;
  /** ⚠**実効パワーを渡す**（属性の「パワー◯以上」は印刷パワーでなく実効パワーで見る）。 */
  targetBonus?: (id: string, power?: number) => number;
  /** 🆕グロウ用エナの予約＝効果の任意コスト（エナ）を払うと次のグロウが払えなくなるなら払わない。 */
  energyReserve?: CpuEnergyReserve;
  /** 🆕2026-12-19（報告 3f2651cb）＝手札に加えると、いま出せるシグニの数が増える札か（サーチ・自分のメインフェイズだけ渡る）。 */
  deployGain?: (id: string) => boolean;
  /**
   * 🆕§5.7 `S-29`（2026-09-22）＝**この対象宣言の「帰結のコスト」**（「それのレベル１につき《無》を支払ってもよい」）。
   * 🔴**宣言の対話には後続ステップのコストが1文字も入っていない**ので、呼び出し元が効果の木から読んで渡す
   * （`declarationScalingCost`）。⚠**省略できる**＝渡さなければ `S-22`／`S-32` のときの挙動。
   */
  followUpCost?: DeclarationScalingCost;
  /** いまのターンが CPU のターンか（省略＝CPU のターン・`cpuNeutralTarget.ts`）。 */
  isCpuTurn?: boolean;
  /**
   * 🆕§5.7 `S-6` 第2段＝この CPU のポリシー（強さ表の重み・【ガード】温存の点数）。省略時は既定。
   * ⚠**席ごとに違うものが来る**（自己対戦の A/B）＝ここから先で `WEIGHTS`／`CPU_GUARD_KEEP_VALUE` を直接読まない。
   */
  policy?: CpuPolicy;
}

type Inter<T extends PendingInteractionDef['type']> = Extract<PendingInteractionDef, { type: T }>;

// ── 損得の見立て ─────────────────────────────────────────────

/** 対象に**害がある**アクション（相手に使えば得・自分に使うなら損）。live の対象付きアクション上位から（2026-09-17 実測）。 */
const HARMFUL_ACTIONS = new Set([
  'BANISH', 'TRASH', 'BOUNCE', 'FREEZE', 'DOWN', 'REMOVE_ABILITIES', 'SEND_TO_ENERGY', 'BLOCK_ACTION',
  'NEGATE_ATTACK', 'BANISH_REDIRECT', 'EXILE', 'DISCARD', 'TRASH_CARD',
]);
/** 対象に**得がある**アクション（自分に使えば得）。 */
const BENEFICIAL_ACTIONS = new Set(['GRANT_KEYWORD', 'GRANT_EFFECT', 'UP', 'GRANT_PROTECTION']);

/**
 * 🆕**選んだ札が自分の手元から出ていく型**（§5.7 `S-22`・2026-09-21）＝
 * **効果そのものは自分の得**だが、**どれを選ぶかは「何を手放すか」**＝価値の低い順に選ぶ
 * （`ADD_TO_LIFE{fromHand}`＝「手札を1枚ライフクロスに加える」／`ENERGY_CHARGE`＝「手札・トラッシュの1枚をエナに置く」）。
 * 🔴**`harm` と同じにできない**＝`harm` は `optional` のとき「自分に損な候補は選ばない」＝**0体で止まる**ので、
 *   「〜してもよい」の形が**断る**に化けて**得な効果ごと消える**。
 * ⚠**置き場が相手側なら別物**（`ADD_TO_LIFE{fromField, owner:opponent}`＝相手のシグニを自分のライフクロスへ＝`harm`）
 *   ＝振り分けは `targetIntentFor` が `targetScope` で行う。
 */
const SELF_COST_ACTIONS = new Set(['ADD_TO_LIFE', 'ENERGY_CHARGE']);

/**
 * `POWER_MODIFY_PER_*` 族（「〜1つにつきパワーを±N」）の**1単位あたりの増減**。
 * 🔑**符号だけを使う**（何単位になるかは盤面次第だが、向きは符号で決まる）。live で 110ノード（2026-09-21 実測）。
 */
const PER_UNIT_DELTA_KEYS = [
  'deltaPerUnit', 'deltaPerLevel', 'deltaPerCard', 'deltaPerColor', 'deltaPerCharm',
  'deltaPerLife', 'deltaPerVirus', 'deltaPerTrashedLevel',
] as const;

export type TargetIntent = 'harm' | 'benefit' | 'cost' | 'unknown';

/** 対象に対するアクションの損得（パワー修正は `delta` の符号）。分からなければ `unknown`＝乱数に回す。 */
export function targetIntentOf(action: { type: string; delta?: unknown } | undefined): TargetIntent {
  if (!action) return 'unknown';
  if (action.type === 'POWER_MODIFY' || action.type === 'LEVEL_MODIFY') {
    // 🆕2026-12-30（`O-624`）＝「＋「宣言した数字×1000」」は `{$ref, times}`＝倍率の符号で読む（`WX26-P2-027`）。
    const d = Number((action.delta as { times?: unknown } | undefined)?.times ?? action.delta);
    return Number.isFinite(d) && d !== 0 ? (d < 0 ? 'harm' : 'benefit') : 'unknown';
  }
  // 🆕§5.7 `S-22`＝`POWER_MODIFY_PER_*` 族は `delta` を持たず、**1単位あたりの増減**に符号がある。
  const rec = action as unknown as Record<string, unknown>;
  for (const k of PER_UNIT_DELTA_KEYS) {
    const d = Number(rec[k]);
    if (Number.isFinite(d) && d !== 0) return d < 0 ? 'harm' : 'benefit';
  }
  // 🆕2026-12-23＝「アタックできない。」を与えるのは害（両方の場から選べる `WXDi-P11-032` で自分のシグニに付けない）。
  if (action.type === 'GRANT_KEYWORD' && String(rec.keyword ?? '').startsWith('アタックできない')) return 'harm';
  // 🆕2026-12-24（CP-05）＝《自由自罪》（`WD21-007`）＝選んだ能力を対象に与える。⑤「アタックできない」だけが害。
  if (action.type === 'STUB' && rec.id === 'INTERNAL_WD007_APPLY') return rec.value === 'cant_attack' ? 'harm' : 'benefit';
  if (HARMFUL_ACTIONS.has(action.type)) return 'harm';
  if (BENEFICIAL_ACTIONS.has(action.type)) return 'benefit';
  return 'unknown';
}

/**
 * 🆕**この対話の損得**（§5.7 `S-22`・2026-09-21）＝`thenAction` から読めないときは **`targetScope`（置き場）で補う**。
 *
 * 🔴**なぜ要るか（実測＝本物のデッキ6つ × 1戦で CPU が答えた `SELECT_TARGET` 66件）**＝
 *   **32件（48%）が `thenAction` から損得を読めず乱数**だった（選ぶ余地があったのは22件）。最大の塊は**対象宣言**＝
 *   `STUB{SELECT_TARGET_ONLY}` は `thenAction` に `INTERNAL_NOOP` を置き、**帰結は宣言の後ろのステップに来る**ので
 *   **`thenAction` には何も書かれていない**（`WD15-018-E1`＝「パワー5000以下のシグニ1体を対象とし…それをバニッシュする」で
 *   相手の場の3体から乱数で選んでいた／`WD08-001-E1`＝「トラッシュのシグニ1枚の次の【起】コストを《黒×0》にする」で
 *   トラッシュ【起】を持たない `サーバント Ｔ` を選んだ＝バグ報告 `c32a37ce`）。
 * 🔑**置き場が答えを持っている**＝**相手の置き場を指す対話は相手に不利なことをするため**（`opp_*`＝`harm`）、
 *   **自分の置き場を指す対話は自分の札を活かすため**（`self_*`＝`benefit`）にある。
 * ⚠**両者を跨ぐ置き場（`both_*`）は分からない**＝乱数のまま（どちらを選ぶかで意味が反転する）。
 * ⚠**`targetScope` は効果の使用者から見た名前**＝応答者が対戦相手の形（「対戦相手は自分の手札を1枚捨てる」）では
 *   置き場が `opp_*` なのに候補は CPU の札になる。**向きの最終判定は候補の持ち主**（`favorable`）が行うので食い違わない。
 */
export function targetIntentFor(
  inter: Pick<Inter<'SELECT_TARGET'>, 'thenAction' | 'targetScope'>, policy?: CpuPolicy,
  /** 🆕2026-12-24（CP-05）＝宣言した対象に後で何をするか（`declarationScalingCost().storedAction`）。両方の場から選ぶ形だけで見る。 */
  storedAction?: { type: string; delta?: unknown },
): TargetIntent {
  const action = inter.thenAction as { type: string; delta?: unknown } | undefined;
  const base = targetIntentOf(action);
  if (base !== 'unknown') return base;
  // 🔴反転の口（`legacy-targetrandom`）＝0 なら置き場を見ずに乱数へ落とす（A/B の A 側）。
  if (policy && policy.targetIntentByScope === 0) return 'unknown';
  const scope = String(inter.targetScope);
  const isSelf = scope.startsWith('self_');
  if (isSelf && action && SELF_COST_ACTIONS.has(action.type)) return 'cost';
  if (scope.startsWith('opp_')) return 'harm';
  if (isSelf) return 'benefit';
  // 🆕2026-12-30（`O-624`）＝場のシグニを「デッキの一番下に置く」は除去（`WX26-P2-063`・`WXDi-P03-009`）。🔴旧＝乱数。
  return storedAction?.type === 'TRANSFER_TO_DECK' && scope === 'both_field' ? 'harm' : targetIntentOf(storedAction);
}

/** instance ID が CPU の盤面のどこかにあるか（無ければ相手側とみなす）。 */
function isCpuOwned(id: string, cpu: PlayerState): boolean {
  const f = cpu.field;
  const zones: (readonly (string | null | undefined)[] | undefined)[] = [
    cpu.hand, cpu.deck, cpu.energy, cpu.trash, cpu.life_cloth, cpu.lrig_deck, cpu.lrig_trash,
    f.lrig, f.assist_lrig_l, f.assist_lrig_r, f.free_zone, f.cheer ? [f.cheer] : [], f.cheer_under, f.signi_traps,
    ...f.signi.map(s => s ?? []),
  ];
  return zones.some(z => z?.includes(id));
}

/** 相手の盤面に見つからない＝CPU 側か、まだどこにも無い（サーチ中のデッキのカード等）。 */
function isCpuOwnedOrUnknown(id: string, ctx: CpuInteractionCtx): boolean {
  return isCpuOwned(id, ctx.cpuState) || !isCpuOwned(id, ctx.oppState);
}

/** 場のシグニ（どちらかの場のゾーンのトップ）か。 */
function isOnField(id: string, ctx: CpuInteractionCtx): boolean {
  return [ctx.cpuState, ctx.oppState].some(st => st.field.signi.some(stack => stack?.includes(id)));
}

/** 場のシグニに付いている札（チャーム・アクセ・ソウル）と下の札の枚数（`STRIP_ATTACHED_AND_UNDER` が剥がすもの）。 */
function strippableCount(id: string, ctx: CpuInteractionCtx): number {
  for (const { field: f } of [ctx.cpuState, ctx.oppState]) {
    const z = f.signi.findIndex(s => s?.at(-1) === id);
    if (z >= 0) return (f.signi[z]!.length - 1) + Number(!!f.signi_charms?.[z]) + (f.signi_acce?.[z]?.length ?? 0) + Number(!!f.signi_soul?.[z]);
  }
  return 0;
}

/**
 * 🆕**手札の【ガード】を手元に置く価値**（2026-09-17・ユーザー指摘「CPU がガードを持っているのに使っていない」）。
 * 🔴効果で手札を捨てるとき（`SELECT_TARGET` の害）、CPU は価値の低い札から捨てる＝パワーの低い【ガード】札（サーバント等）を真っ先に捨てていた。
 *   エナチャージ・手札上限・召喚は【ガード】を残す（`S-1`）のに、効果の捨て札だけ抜けていた。
 */
/** 🔴**実体は `cpuPolicy.DEFAULT_CPU_POLICY.guardKeepValue`**（§5.7 `S-6` 第2段）＝**値をここに書かない**。 */
export const CPU_GUARD_KEEP_VALUE = DEFAULT_CPU_POLICY.guardKeepValue;

/**
 * カードの価値＝**強さ（パワー＋効果の点数）**を主、レベルを従にした数（§5.7 `S-1`）。
 * 場のシグニは `field` 文脈（【出】は済んでいる）、手札・デッキ等は `deploy` 文脈で測る。
 * 効果の一覧が無ければパワーだけ（旧挙動）。
 */
function cardValue(
  id: string, ctx: CpuInteractionCtx, powers?: Record<string, number>,
  /**
   * 🆕§5.7 `S-32`＝**パワー換算の足し引き**（対象の狙い方の固有指定）。
   * 🔴**ここへ足す**＝戻り値は `強さ × 100 + レベル` なので、**外側で足すと桁が2つ足りず効かない**
   *   （実測＝`targetPrefer: 12000` を外側に足しても、パワー差 8000 は 800,000 なので1度も覆らなかった）。
   */
  extraStrength = 0,
): number {
  const card = cardOf(ctx.cardMap, id);
  const effects = ctx.effectsOf?.(id) ?? [];
  const onField = isOnField(id, ctx);
  const inCpuHand = ctx.cpuState.hand.includes(id);
  const strength = cardStrength(card, effects, onField ? 'field' : 'deploy', powers?.[id], ctx.policy)
    + (!onField && isCpuOwnedOrUnknown(id, ctx) ? (ctx.planBonus?.(id) ?? 0) : 0)
    + (inCpuHand && card?.Guard === '1' ? (ctx.policy?.guardKeepValue ?? CPU_GUARD_KEEP_VALUE) : 0)
    // 🆕2026-12-06（要望 26dfee4e）＝手札の、いまのルリグレベルと次のレベルのシグニは残す（効果で捨てる・エナへ置く札を選ぶとき）。
    + (inCpuHand ? cpuLevelKeep(id, ctx.cardMap, cpuLrigLevelOf(ctx.cpuState, ctx.cardMap), ctx.policy) : 0)
    // 🆕2026-12-14（報告 5af7b64c）＝クロスの相方が手札か場にあるシグニも残す。
    + (inCpuHand ? cpuCrossKeep(id, ctx.cpuState.hand, ctx.cardMap, cpuLrigLevelOf(ctx.cpuState, ctx.cardMap), ctx.policy, ctx.cpuState.field) : 0)
    + (inCpuHand ? cpuCondKeep(id, ctx.cpuState.hand, ctx.cardMap, ctx.effectsOf, cpuLrigLevelOf(ctx.cpuState, ctx.cardMap), ctx.policy, ctx.cpuState.field) : 0)
    + extraStrength;
  return strength * 100 + (parseInt(card?.Level ?? '', 10) || 0);
}

/** 選んだ札を手札に加える効果か（`SEQUENCE` は中を見る）。 */
function putsInHand(a: unknown): boolean {
  const o = a as { type?: string; steps?: unknown[] } | undefined;
  return o?.type === 'ADD_TO_HAND' || o?.type === 'TRANSFER_TO_HAND' || (o?.type === 'SEQUENCE' && !!o.steps?.some(putsInHand));
}

/**
 * 🆕2026-12-21（CPU観戦の報告 04001beb「こんな序盤にレベル5をサーチしても困る」）＝手札に加えても**次のルリグレベルでも出せない**シグニの減点
 * （`searchFarLevel`）。サーチと、トラッシュなどからの回収で使う。
 */
function farLevelCost(id: string, ctx: CpuInteractionCtx): number {
  const cost = (ctx.policy ?? DEFAULT_CPU_POLICY).searchFarLevel;
  const card = cardOf(ctx.cardMap, id);
  if (cost <= 0 || card?.Type !== 'シグニ' || ctx.cpuState.field.lrig.length === 0) return 0;
  return (parseInt(card.Level ?? '', 10) || 0) > Math.max(cpuLrigLevelOf(ctx.cpuState, ctx.cardMap), 1) + 1 ? cost : 0;
}

// ── 対象を選ぶ（SELECT_TARGET）────────────────────────────────

/**
 * 対象の選び方。
 * - 害（除去・ダウン・マイナス修正…）＝**相手の価値が高い順**、相手の候補が尽きたら**自分の価値が低い順**。
 * - 得（強化・付与・アップ…）＝**自分の価値が高い順**、尽きたら相手の価値が低い順。
 * - 🔑**任意（`optional`）なら損になる対象は選ばない**＝害を自分に／得を相手に与える候補しか無ければ0体で止める。
 * - 🆕**手放す型（`cost`）＝価値の低い順**（【ガード】は `cardValue` が手札ぶんを加点するので残る）。**任意でも選ぶ**。
 * - 🆕**`thenAction` から読めないときは置き場で決める**（§5.7 `S-22`＝`targetIntentFor`）。
 * - 置き場でも分からなければ（`both_*`）乱数（旧実装と同じ）。
 */
/**
 * 🆕**その効果で、その対象を場から離せるか**（§5.7 `S-32`・2026-09-21）。
 * 🔑**分かるのはパワーを下げる／固定する効果だけ**＝`POWER_MODIFY`（負）と `POWER_SET`。
 *   バニッシュ等の除去は**全部離せる**ので `null` を返し、狙い方 `killable` は `strongest` と同じになる
 *   （⚠「全部 true」にすると並べ替えが起きず、**効いているのか分からない**指示になる）。
 * ⚠**実効パワーは `inter.candidatePowers`（engine が算出した値）だけを使う**＝CPU 側で計算し直さない。
 */
export function targetKillableBy(
  action: { type?: string; delta?: unknown; value?: unknown } | undefined,
  id: string, powers: Record<string, number> | undefined,
): boolean | null {
  const p = powers?.[id];
  if (p === undefined) return null;
  if (action?.type === 'POWER_MODIFY') {
    const d = Number(action.delta);
    return Number.isFinite(d) && d < 0 ? p + d <= 0 : null;
  }
  if (action?.type === 'POWER_SET') {
    const v = Number(action.value);
    return Number.isFinite(v) ? v <= 0 : null;
  }
  return null;
}

/** 効果がパワーをどう変えるか（増減 `delta`／固定 `set`）。読めなければ `null`。 */
function powerChangeOf(action: { type?: string; delta?: unknown; value?: unknown } | undefined): ((p: number) => number) | null {
  if (action?.type === 'POWER_MODIFY') {
    const d = Number(action.delta);
    return Number.isFinite(d) && d !== 0 ? p => p + d : null;
  }
  if (action?.type === 'POWER_SET') {
    const v = Number(action.value);
    return Number.isFinite(v) ? () => v : null;
  }
  return null;
}

/** 場のシグニのゾーン（トップにいるときだけ）。 */
function fieldZoneOf(id: string, st: PlayerState): number {
  return st.field.signi.findIndex(stack => stack?.at(-1) === id);
}

/**
 * 🆕**アップ状態の場のシグニか**（2026-09-26 `S-36`）＝場のトップにいて `signi_down` が立っていない。
 * ⚠場にいない候補（手札・トラッシュ…）は `false`＝「アップ状態を優先」では後ろへ回る。
 */
export function targetIsUp(id: string, cpuState: PlayerState, oppState: PlayerState): boolean {
  for (const st of [cpuState, oppState]) {
    const zi = fieldZoneOf(id, st);
    if (zi >= 0) return !st.field.signi_down?.[zi];
  }
  return false;
}

/**
 * 🆕**効果の後、正面とのバトルに勝てるようになるか**（2026-09-26 `S-36` ユーザー要望
 * 「効果後正面のパワーを上回る場合を自分と相手それぞれ」）。
 * - 自分の札（`self`）＝効果後のパワーで**正面の相手シグニに勝てる**か（強化の狙い先）。
 * - 相手の札（`opp`）＝効果後のパワーに**正面の自分のシグニが勝てる**か（弱体化の狙い先）。
 * 🔑**勝ちは公式ルールどおり「パワー以上」**（`cpuAttackValueOf`＝アタック側が以上なら勝ち）。
 * @returns `2`＝**この効果で勝てるようになる**（効果前は負け）／`1`＝効果前から勝てる／`0`＝勝てない・正面が空／
 *   `null`＝分からない（パワーを変える効果でない・場にいない・パワーが読めない）。
 */
export function targetBeatsFrontBy(
  action: { type?: string; delta?: unknown; value?: unknown } | undefined,
  id: string, side: CpuTargetSide,
  board: { cpuState: PlayerState; oppState: PlayerState; powerOf: (id: string) => number | undefined },
): 0 | 1 | 2 | null {
  const change = powerChangeOf(action);
  if (!change) return null;
  const own = side === 'self' ? board.cpuState : board.oppState;
  const other = side === 'self' ? board.oppState : board.cpuState;
  const zi = fieldZoneOf(id, own);
  if (zi < 0) return null;
  const p = board.powerOf(id);
  if (p === undefined) return null;
  const front = other.field.signi[2 - zi]?.at(-1);
  if (!front) return 0;
  const fp = board.powerOf(front);
  if (fp === undefined) return null;
  const after = change(p);
  const wins = (mine: number, theirs: number) => cpuAttackValueOf(mine, theirs) === 'winBattle';
  const before = side === 'self' ? wins(p, fp) : wins(fp, p);
  const now = side === 'self' ? wins(after, fp) : wins(fp, after);
  return now ? (before ? 1 : 2) : 0;
}

/** 選んだ札を自分の【トラップ】にする選択か（このあとゾーンを選ぶ）。 */
function becomesTrap(inter: { thenAction?: unknown; continuation?: unknown }): boolean {
  const idOf = (a: unknown) => (a as { type?: string; id?: string } | undefined)?.id;
  return idOf(inter.thenAction) === 'INTERNAL_ASK_TRAP_ZONE' || idOf(inter.thenAction) === 'INTERNAL_PICK_TO_TRAP' || idOf(inter.continuation) === 'INTERNAL_PTFR_CHOOSE_ZONE';
}
/** 🆕2026-12-29（報告 ec2e1184）＝【トラップ】にする札は《トラップアイコン》の効果で選ぶ（`trapValue`）。旧＝乱数か、シグニとしての強さ順。 */
function pickCpuTrapCards(cands: readonly string[], max: number, upTo: boolean, ctx: CpuInteractionCtx): string[] | null {
  const policy = ctx.policy ?? DEFAULT_CPU_POLICY;
  if (policy.trapValue <= 0 || !ctx.effectsOf) return null;
  const fromHand = cands.length > 0 && cands.every(id => ctx.cpuState.hand.includes(id));
  return pickTrapCards(cands, max, upTo, ctx.cpuState, { effectsOf: ctx.effectsOf, cardMap: ctx.cardMap, policy },
    fromHand ? policy.boardWeights.hand : 0, id => cardValue(id, ctx));
}

/** 🆕2026-12-30（`O-624`）＝得損を候補ごとに数えて並べる（`cpuNeutralTarget.ts`）。読めない形・`legacy-neutraltarget` は `null`。 */
function neutralOrder(inter: Inter<'SELECT_TARGET'>, candidates: readonly string[], ctx: CpuInteractionCtx): string[] | null {
  if ((ctx.policy ?? DEFAULT_CPU_POLICY).neutralTarget <= 0) return null;
  let powers: ReadonlyMap<string, number> | undefined;
  return neutralTargetOrder(inter, candidates, ctx.followUpCost?.storedAction, {
    cpuState: ctx.cpuState, oppState: ctx.oppState, cardMap: ctx.cardMap, effectsOf: ctx.effectsOf, isCpuTurn: ctx.isCpuTurn,
    value: id => cardValue(id, ctx, inter.candidatePowers),
    powerOf: id => inter.candidatePowers?.[id] ?? (powers ??= ctx.fieldPowers?.() ?? new Map()).get(id) ?? (parseInt(cardOf(ctx.cardMap, id)?.Power ?? '', 10) || 0),
    isMine: id => isCpuOwned(id, ctx.cpuState),
  });
}

/** `pickCpuTargets` がこの対話を乱数で決めるか（`census:play` の `targetRandom`＝0 が正）。 */
export function picksTargetAtRandom(inter: Inter<'SELECT_TARGET'>, ctx: CpuInteractionCtx): boolean {
  const stored = ctx.followUpCost?.storedAction;
  return stored?.type !== 'STRIP_ATTACHED_AND_UNDER' && targetIntentFor(inter, ctx.policy, stored) === 'unknown'
    && !((ctx.policy ?? DEFAULT_CPU_POLICY).neutralTarget > 0 && neutralTargetAction(inter, stored));
}

export function pickCpuTargets(inter: Inter<'SELECT_TARGET'>, ctx: CpuInteractionCtx): string[] {
  const { cardMap, cpuState } = ctx;
  // 🆕**選んでも場に出せない候補は選ばない**（§5.3 `O-534`・`R-48`①）＝engine が `unplaceableCards` で印を付ける。
  //   ⚠**可否は engine が決めた値をそのまま使う**（§5.6.3 の規律）＝CPU 側でレベルを測らない。
  //   ⚠全部が印つきなら空を返す＝engine 側が「対象なし」として空振らせる（無理に選んで no-op を作らない）。
  const placeable0 = (inter.unplaceableCards ?? []).length > 0
    ? inter.candidates.filter(n => !inter.unplaceableCards!.includes(n))
    : inter.candidates;
  // 効果を受けない候補（`protectedCards`）は、ほかに選べるものがあれば選ばない。
  const affected = placeable0.filter(n => !(inter.protectedCards ?? []).includes(n));
  const placeable = affected.length > 0 ? affected : placeable0;
  // 🆕🔴**§5.7 `S-29`（2026-09-22）＝帰結のコストが「対象のレベル１につき」の形なら、払える対象だけを候補にする。**
  //   🔴旧＝`S-22` の「相手の一番強い札を選ぶ」が**レベルの高い札を選び**、支払いの段で払えずに
  //     **宣言だけして何も起きない**（`WXDi-P04-020-E1`＝「それのレベル１につき《無》を支払ってもよい。
  //     そうした場合、それをバニッシュする」でレベル5を選ぶと《無》×5）。
  //   ⚠**払える候補が1つも無ければ従来どおり**（絞らない）＝**悪化させない**（どう選んでも空振るなら同じ）。
  //   ⚠可否は**CPU の任意コスト支払いと同じ関数**（`selectOptionalCostEnergy` ＋ グロウ予約）。
  const affordable = ctx.followUpCost
    ? placeable.filter(id => canAffordDeclarationCost({
      candidate: id, cost: ctx.followUpCost!, cardMap, cpuState,
      canPayColors: colors => {
        const paid = selectOptionalCostEnergy(colors, payOrderedState(cpuState, ctx.energyReserve), cardMap);
        return !!paid && reserveKeptAfterPaying(ctx.energyReserve, cpuState.energy, paid);
      },
    }))
    : placeable;
  const candidates = affordable.length > 0 ? affordable : placeable;
  if (inter.totalPowerMax !== undefined) {
    // パワー合計上限つき＝パワーの小さい順に上限まで貪欲に（できるだけ多く）。
    const powers = inter.candidatePowers ?? {};
    const sorted = [...candidates].sort((a, b) => (powers[a] ?? 0) - (powers[b] ?? 0));
    const selected: string[] = [];
    let sum = 0;
    for (const n of sorted) {
      const p = powers[n] ?? 0;
      if (sum + p > inter.totalPowerMax) continue;
      sum += p;
      selected.push(n);
    }
    return selected;
  }
  const count = typeof inter.count === 'number' ? inter.count : 1;
  if (becomesTrap(inter)) {
    const traps = pickCpuTrapCards(candidates, count, !!inter.optional, ctx);
    if (traps) return traps;
  }
  // 🔴2026-12-26（`PR-K043-E1`「レベルの合計が７になるように好きな枚数捨ててもよい」）＝払うと決めたあとの「合計がちょうど」の選択はコスト扱い。
  //   旧＝「自分の札を失う」と見て1枚も選ばず、払うと言ったのに何も起きなかった。
  const payingExact = (inter.thenAction as { asCost?: boolean }).asCost === true && inter.selectionConstraint?.totalLevelExact !== undefined;
  const intent = payingExact ? 'cost' : targetIntentFor(inter, ctx.policy, ctx.followUpCost?.storedAction);
  let ordered: string[];
  if (ctx.followUpCost?.storedAction?.type === 'STRIP_ATTACHED_AND_UNDER') {
    // 🆕2026-12-25（CP-25）＝剥がせる枚数が多い相手のシグニから。自分のシグニは剥がす札が無いものだけが無害。🔴旧＝両方の場から乱数。
    const gain = (id: string) => (isCpuOwned(id, cpuState) ? -1 : 1) * strippableCount(id, ctx);
    ordered = [...candidates].sort((a, b) => (gain(b) - gain(a)) || (Number(isCpuOwned(a, cpuState)) - Number(isCpuOwned(b, cpuState))) || (cardValue(b, ctx, inter.candidatePowers) - cardValue(a, ctx, inter.candidatePowers)));
  } else if (intent === 'unknown') {
    ordered = neutralOrder(inter, candidates, ctx) ?? rngShuffle(candidates);
  } else if (intent === 'cost') {
    // 🆕§5.7 `S-22`＝手放す札は**価値の低い順**（持ち主で分けない＝候補は全部自分の置き場にある）。
    const value = (id: string) => cardValue(id, ctx, inter.candidatePowers);
    ordered = [...candidates].sort((a, b) => value(a) - value(b));
  } else {
    const favorable = (id: string) => (intent === 'harm') !== isCpuOwned(id, cpuState);
    const salvage = intent !== 'harm' && putsInHand(inter.thenAction);
    // 🆕§5.7 `S-32`＝**固有のカード指定**（狙う／狙わない）を価値に足し引きする。
    const value = (id: string) =>
      cardValue(id, ctx, inter.candidatePowers, (ctx.targetBonus?.(id, inter.candidatePowers?.[id]) ?? 0)
        - (salvage && isCpuOwned(id, cpuState) && !isOnField(id, ctx) ? farLevelCost(id, ctx) : 0));
    // 🆕§5.7 `S-32`＝**大まかな指示**。⚠**既定は `strongest`＝`S-22` のときと同じ並び**。
    // 🆕2026-09-26 `S-36`＝**得になる側の持ち主で狙い方を使い分ける**（害＝相手の札／得＝自分の札）。
    const side: CpuTargetSide = intent === 'harm' ? 'opp' : 'self';
    const sideTarget: CpuSideTarget = ctx.targetSpec?.[side] ?? { mode: ctx.targetMode ?? 'strongest' };
    const mode = sideTarget.mode;
    const action = inter.thenAction as { type?: string; delta?: unknown; value?: unknown };
    const kills = (id: string) => targetKillableBy(action, id, inter.candidatePowers) === true;
    let fieldPowers: ReadonlyMap<string, number> | undefined;
    const powerOf = (id: string) => inter.candidatePowers?.[id]
      ?? (fieldPowers ??= ctx.fieldPowers?.() ?? new Map()).get(id);
    const beats = (id: string) => targetBeatsFrontBy(action, id, side,
      { cpuState: ctx.cpuState, oppState: ctx.oppState, powerOf }) ?? 0;
    const up = (id: string) => Number(targetIsUp(id, ctx.cpuState, ctx.oppState));
    /**
     * 良い側の並び＝🆕「アップ状態を優先」が最初に効く → 狙い方
     * （`weakest` は価値の低い順／`killable` は**落とせるものを先に**／`beatsFront` は**勝てるようになるものを先に**・
     * どちらもその中は価値の高い順）。
     */
    const rankByMode = (a: string, b: string) => (mode === 'weakest' ? value(a) - value(b)
      : mode === 'killable' ? (Number(kills(b)) - Number(kills(a))) || (value(b) - value(a))
        : mode === 'beatsFront' ? (beats(b) - beats(a)) || (value(b) - value(a))
          : value(b) - value(a));
    const rankGood = (a: string, b: string) => (sideTarget.upFirst ? up(b) - up(a) : 0) || rankByMode(a, b);
    // 🆕2026-12-01（バグ報告 e309bd6b）＝「ダウンする」は**既にダウンしている札を後ろへ**（選んでも何も起きない）。
    //   🔴旧＝《アークゲイン》のバーストで、アップのセンタールリグではなくアタック済み（ダウン）のシグニをダウンした。
    //   🆕2026-12-14（CPU観戦の報告 2b45d1af）＝攻撃のキーワード（【ランサー】ほか）を**自分の**ダウンしている（アタック済みの）シグニへ渡しても
    //     このターンはもう使えない＝後ろへ。🔴旧＝《ヘブン》の【ランサー】をアタック済みの《幻獣　ウサ》に渡していた。
    const attackKw = action?.type === 'GRANT_KEYWORD'
      && /ランサー|アサシン|クラッシュ/.test(String((action as { keyword?: unknown }).keyword ?? ''));
    // 🆕2026-12-28（報告 5154e320）＝「アップする」は逆＝**既にアップしている札を後ろへ**（`upReuse`）。
    const upWaste = action?.type === 'UP' && (ctx.policy ?? DEFAULT_CPU_POLICY).upReuse > 0;
    const wasted = (id: string) => upWaste ? Number(!targetIsAlreadyDown(id, ctx.cpuState, ctx.oppState)) : Number((action?.type === 'DOWN' || (attackKw && isCpuOwned(id, cpuState)))
      && targetIsAlreadyDown(id, ctx.cpuState, ctx.oppState));
    // 🆕2026-12-14（ユーザー指摘）＝【アサシン】【ランサー】は**正面が埋まっている**シグニへ（空いていれば元から通る）・
    //   【ダブル／トリプルクラッシュ】は**正面が空いている**シグニへ渡すと割る枚数が増える。
    const laneMisfit = (id: string) => {
      if (!attackKw || !isCpuOwned(id, cpuState)) return 0;
      const zi = cpuState.field.signi.findIndex(z => z?.at(-1) === id);
      if (zi < 0) return 0;
      const blocked = !!ctx.oppState.field.signi[2 - zi]?.length;
      return Number(/クラッシュ/.test(String((action as { keyword?: unknown }).keyword)) ? blocked : !blocked);
    };
    const good = candidates.filter(favorable).sort((a, b) => (wasted(a) - wasted(b)) || (laneMisfit(a) - laneMisfit(b)) || rankGood(a, b));
    const bad = candidates.filter(id => !favorable(id)).sort((a, b) => value(a) - value(b));
    ordered = inter.optional ? good : [...good, ...bad];
  }
  const minCount = inter.optional ? 0 : count;
  if (inter.selectionConstraint?.totalLevelExact !== undefined) {
    const exact = findValidConstrainedSelection(ordered, minCount, count, inter.selectionConstraint, cardMap);
    if (exact) return exact;
  }
  const selected: string[] = [];
  for (const n of ordered) {
    if (selected.length >= count) break;
    if (canAddToSelection(selected, n, inter.selectionConstraint, cardMap)) selected.push(n);
  }
  return selected;
}

// ── 選択肢から選ぶ（CHOOSE）───────────────────────────────────

/**
 * 「断る」肢か。🔴**`declines` の印だけでは足りない**＝engine の「してもよい」系は大半が
 * **ID（`skip` 64箇所・`none`・`no`）とラベル（「〜しない」「支払わない」「スキップ」）**で断る側を表す（2026-09-17 実測）。
 * 印だけで見ると「支払う／支払わない」が「AかB」扱いになり、**乱数で半分は支払わない**（実機 6シナリオが FAIL した）。
 */
export function isDeclineOption(o: { id: string; label: string; declines?: boolean }): boolean {
  if (o.declines) return true;
  if (/^(skip|none|no|decline)$/.test(o.id)) return true;
  return /^スキップ$|(しない|支払わない|使わない|出さない|引かない|払わない)$/.test(o.label.trim());
}

/** 肢の効果そのものの点（盤面は見ない＝先読みで比べられないとき・同点のときの順番に使う）。 */
export function choiceActionValue(action: EffectAction | undefined, policy?: CpuPolicy): number {
  if (!action) return 0;
  return effectValueOf([{ effectId: '', effectType: 'ACTIVATED', action } as unknown as CardEffect], 'field', policy);
}

/**
 * 肢を選ぶときの答え（`[肢ID, ...支払うエナの instanceId]`）。払えない・グロウ用のエナを崩すなら `null`（＝その肢は選ばない）。
 * ⚠支払いのある肢は**肢IDだけでは払えない**（タスク12(cii)）＝支払うエナの instanceId を後ろに付ける。
 */
export function cpuPayForOption(
  opt: { id: string; costColors?: string[] }, ctx: Pick<CpuInteractionCtx, 'cpuState' | 'cardMap' | 'energyReserve'>,
): string[] | null {
  if (!opt.costColors?.length) return [opt.id];
  const paid = selectOptionalCostEnergy(opt.costColors, payOrderedState(ctx.cpuState, ctx.energyReserve), ctx.cardMap);
  if (paid && !reserveKeptAfterPaying(ctx.energyReserve, ctx.cpuState.energy, paid)) return null;
  return paid ? [opt.id, ...paid] : null;
}

/**
 * 選択肢の選び方。戻り値は `handleEffectInteraction` へそのまま渡す形
 * （支払いのある肢は `[肢ID, ...支払うエナの instanceId]`）。
 * - カード名の宣言（`namePool`・`nameDeclare`）＝🆕2026-12-15 効果の狙いで選ぶ（`cpuDeclareName.ts`）。
 *   読めない・点数が付かないときは従来どおり（全カードからは名前順の先頭・選択肢は乱数）。旧挙動＝`legacy-declarename`。
 * - 複数選択＝押せる肢から**効果の点の高い順に**（旧＝乱数・`choiceAll` 0）`count` 個（`allowRepeat` は巡回して埋める）。
 * - 断る肢（`isDeclineOption`）がある＝**する側**を選ぶ。支払いがあれば払えるときだけ（払えなければ断る）。
 * - それ以外（「AかB」）＝押せる肢から効果の点の高い順（旧＝**乱数**・`choiceAll` 0）。
 */
export function pickCpuChoice(inter: Inter<'CHOOSE'>, ctx: CpuInteractionCtx): string[] {
  // 🆕2026-12-29（CP-37 の残り・`choiceAll`）＝先読みで比べられなかったときも乱数にしない＝肢の効果の点の高い順
  //   （相手の効果を選ばされる形は、相手にとって低い順）。同点は先頭。
  const pol = ctx.policy ?? DEFAULT_CPU_POLICY;
  const ordered = <T extends { action?: EffectAction }>(xs: readonly T[]): T[] => {
    if (pol.choiceAll <= 0) return rngShuffle([...xs]);
    const sign = inter.opponentResponds ? -1 : 1;
    return xs.map((x, i) => ({ x, i, v: sign * choiceActionValue(x.action, pol) })).sort((a, b) => b.v - a.v || a.i - b.i).map(e => e.x);
  };
  if (isNameDeclareChoose(inter) && (ctx.policy ?? DEFAULT_CPU_POLICY).declareNameSmart > 0) {
    const named = pickCpuDeclaredName(inter, ctx);
    if (named) return [named];
  }
  if (inter.namePool) return declareNameCandidates(ctx.cardMap, inter.namePool, '', 1);
  // 🆕2026-12-22（報告 21005173）＝当て物の宣言は公開情報からの見込みで答える（`cpuDeclareGuess.ts`）。
  const guess = pickCpuGuess(inter, ctx);
  if (guess) return [guess];
  const avail = inter.options.filter(o => o.available);
  if (inter.multiSelect) {
    if (inter.allowRepeat && avail.length > 0) {
      // 「同じ選択肢を２回以上選んでもよい」（§6.4 O-29）＝肢の数より多く選べるので巡回して埋める（過少にしない）。
      const order = ordered(avail);
      return Array.from({ length: inter.count }, (_, i) => order[i % order.length].id);
    }
    return ordered(avail).slice(0, inter.count).map(o => o.id);
  }
  if (avail.length === 0) return inter.options[0] ? [inter.options[0].id] : [];
  const declineOpt = avail.find(isDeclineOption);
  const acceptOpts = avail.filter(o => !isDeclineOption(o));
  const payFor = (opt: typeof avail[number]): string[] | null => cpuPayForOption(opt, ctx);
  if (declineOpt && acceptOpts.length > 0) {
    for (const opt of ordered(acceptOpts)) {
      const answer = payFor(opt);
      if (answer) return answer;
    }
    return [declineOpt.id];
  }
  for (const opt of ordered(avail)) {
    const answer = payFor(opt);
    if (answer) return answer;
  }
  return [avail[0].id];
}

// ── サーチ（SEARCH）───────────────────────────────────────────

/** サーチ＝自分のデッキからなら**価値の高い順**（相手のデッキなら表示順）に `maxPick` 枚まで。制約は engine の判定を通す。 */
export function pickCpuSearch(inter: Inter<'SEARCH'>, ctx: CpuInteractionCtx): string[] {
  const count = inter.maxPick ?? 0;
  // 🆕`SELECT_TARGET` と同じ＝**場に出せない候補は選ばない**（`O-534`）。
  const visible = (inter.unplaceableCards ?? []).length > 0
    ? inter.visibleCards.filter(n => !inter.unplaceableCards!.includes(n))
    : inter.visibleCards;
  if (becomesTrap(inter)) {
    const traps = pickCpuTrapCards(visible, count, !!inter.optional || !inter.revealedMustPick, ctx);
    if (traps) return traps;
  }
  // 🆕2026-12-01（ユーザー指示⑥）＝**持ち主によらず価値の高い順**。
  //   🔴旧＝`deckOwner === 'opponent'` は並べずに先頭＝live の2効果（`WXEX2-29`・`WXK10-091`）はどちらも
  //   「**対戦相手は自分のデッキから**シグニを探して場に出す」（`opponentResponds`）で、CPU が答えるときは **CPU 自身のデッキ**だった。
  //   CPU が相手のデッキから選んで害を与える形でも「相手の一番良い札」を取るのが正しい。
  // 🆕2026-12-19（報告 3f2651cb）＝いま出せる札に加点する（`searchDeployNow`）。🔴旧＝空きゾーンがあるのに、レベル・リミットで出せない札を取った。
  const nowBonus = (ctx.policy ?? DEFAULT_CPU_POLICY).searchDeployNow;
  const bonusOf = new Map(nowBonus > 0 && ctx.deployGain
    ? [...new Set(visible)].map(id => [id, ctx.deployGain!(id) ? nowBonus : 0] as const) : []);
  const toHand = !inter.handOrField && putsInHand(inter.thenAction);
  // 🆕2026-12-24（CP-01）＝ライフが残り1枚以下で手札に【ガード】が無いなら、【ガード】を先に取る（守れないルリグアタックで負ける）。
  const wantGuard = toHand && (ctx.policy ?? DEFAULT_CPU_POLICY).guardLowLife > 0 && ctx.cpuState.life_cloth.length <= 1
    && !ctx.cpuState.hand.some(id => cardOf(ctx.cardMap, id)?.Guard === '1');
  const value = (id: string) => cardValue(id, ctx, undefined, (bonusOf.get(id) ?? 0) - (toHand ? farLevelCost(id, ctx) : 0)
    + (wantGuard && cardOf(ctx.cardMap, id)?.Guard === '1' ? 60000 : 0));
  const ordered = [...visible].sort((a, b) => value(b) - value(a));
  if (inter.selectionConstraint?.totalLevelExact !== undefined) {
    const exact = findValidConstrainedSelection(ordered, inter.optional ? 0 : count, count, inter.selectionConstraint, ctx.cardMap);
    if (exact) return exact;
  }
  const selected: string[] = [];
  for (const n of ordered) {
    if (selected.length >= count) break;
    if (canAddToSelection(selected, n, inter.selectionConstraint, ctx.cardMap)) selected.push(n);
  }
  return selected;
}

// ── パワーの割り振り（ALLOCATE_POWER）─────────────────────────

/**
 * パワーの割り振り＝`unit` 刻みで総量ちょうど。
 * - マイナス＝**相手のシグニを、落とせる（パワー0以下にできる）ものから**必要なぶんずつ。余りは相手の価値が高い順→自分。
 * - プラス＝**自分の価値が一番高いシグニ**へ全部（自分が居なければ先頭）。
 */
export function pickCpuAllocatePower(inter: Inter<'ALLOCATE_POWER'>, ctx: CpuInteractionCtx): Record<string, number> {
  const alloc: Record<string, number> = {};
  if (inter.targets.length === 0) return alloc;
  const unit = Math.max(1, Math.abs(inter.unit || 1000));
  const value = (id: string) => cardValue(id, ctx);
  const own = (id: string) => isCpuOwned(id, ctx.cpuState);
  if (inter.total >= 0) {
    const best = [...inter.targets].sort((a, b) => (Number(own(b)) - Number(own(a))) || (value(b) - value(a)))[0];
    alloc[best] = inter.total;
    return alloc;
  }
  let remaining = Math.abs(inter.total);
  // 🔴2026-12-29＝いまのパワーで割り振る（旧＝印刷されたパワー＝＋されたシグニに足りない量を振る・－されたシグニに余分に振る）。
  const now = ctx.fieldPowers?.();
  const printed = (id: string) => now?.get(id) ?? (parseInt(cardOf(ctx.cardMap, id)?.Power ?? '', 10) || 0);
  const opp = inter.targets.filter(id => !own(id)).sort((a, b) => printed(a) - printed(b));
  for (const id of opp) {
    const need = Math.ceil(printed(id) / unit) * unit;
    if (need <= 0 || need > remaining) continue;
    alloc[id] = -need;
    remaining -= need;
  }
  if (remaining > 0) {
    const rest = [...opp].sort((a, b) => value(b) - value(a))[0]
      ?? [...inter.targets].sort((a, b) => value(a) - value(b))[0];
    alloc[rest] = (alloc[rest] ?? 0) - remaining;
  }
  return alloc;
}

// ── ゾーン・配置し直し ────────────────────────────────────────

/**
 * ウィルスを置くゾーン。
 * 🆕2026-12-01（ユーザー指示④）＝**相手の場へ置くときはシグニの価値で選ぶ**（`ctx` を渡したとき）。
 *   - パワー修正つき＝**その修正でパワー0以下にできる**シグニ → 価値の高いシグニの順（ウィルス済みも可）。
 *   - 修正なし＝**ウィルスの無いゾーンのうち、価値の高いシグニがいるゾーン**（感染状態のシグニを狙う効果が多い）→ シグニのいない空きゾーン。
 *   🔴旧＝左から順に「シグニがいるゾーン」＝どの相手シグニを感染させるかを見ていなかった。
 *   **自分の場へ置くとき**は逆＝シグニのいないゾーン → 価値の低いシグニのゾーン。
 * `ctx` を渡さなければ従来どおり（パワー修正つきならシグニの居るゾーン優先、そうでなければウィルスの無いゾーン）。
 */
export function pickCpuVirusZone(
  inter: Inter<'SELECT_VIRUS_ZONE'>, target: PlayerState,
  ctx?: CpuInteractionCtx & { targetIsCpu: boolean; powers?: ReadonlyMap<string, number> },
): number | null {
  const virus = target.field.signi_virus ?? [0, 0, 0];
  const hasSigni = (zi: number) => (target.field.signi[zi]?.length ?? 0) > 0;
  const ok = (zi: number) => !inter.allowedZones || inter.allowedZones.includes(zi);
  if (ctx) {
    const top = (zi: number) => target.field.signi[zi]?.at(-1);
    const value = (zi: number) => { const t = top(zi); return t ? cardValue(t, ctx) : -Infinity; };
    const power = (zi: number) => { const t = top(zi); return t ? (ctx.powers?.get(t) ?? (parseInt(cardOf(ctx.cardMap, t)?.Power ?? '', 10) || 0)) : 0; };
    const delta = inter.powerDeltaOnZone;
    const zones = [0, 1, 2].filter(zi => ok(zi) && (delta !== undefined || (virus[zi] ?? 0) === 0));
    if (zones.length === 0) return null;
    if (ctx.targetIsCpu) {
      return [...zones].sort((a, b) => (Number(hasSigni(a)) - Number(hasSigni(b))) || (value(a) - value(b)))[0];
    }
    const kills = (zi: number) => Number(delta !== undefined && delta < 0 && hasSigni(zi) && power(zi) + delta <= 0);
    return [...zones].sort((a, b) => (kills(b) - kills(a)) || (Number(hasSigni(b)) - Number(hasSigni(a))) || (value(b) - value(a)))[0];
  }
  if (inter.powerDeltaOnZone !== undefined) {
    return [0, 1, 2].find(zi => ok(zi) && hasSigni(zi) && (virus[zi] ?? 0) === 0)
      ?? [0, 1, 2].find(zi => ok(zi) && hasSigni(zi))
      ?? [0, 1, 2].find(ok) ?? 0;
  }
  return [0, 1, 2].find(zi => ok(zi) && (virus[zi] ?? 0) === 0) ?? null;
}

/** 🆕2026-12-04＝【ライズ】の置き先＝候補のうち印刷パワーが一番低いシグニの上（強いシグニを場に残す）。 */
export function pickRiseOntoZone(zones: number[], target: PlayerState, cardMap: Map<string, CardData>): number {
  const power = (zi: number) => parseInt(cardOf(cardMap, target.field.signi[zi]?.at(-1) ?? '')?.Power ?? '0', 10) || 0;
  return [...zones].sort((a, b) => power(a) - power(b))[0];
}

/** シグニを置くゾーン＝最初の空きゾーン（無ければ null＝応答しない）。 */
export function pickCpuEmptySigniZone(
  target: PlayerState,
  /**
   * 🆕2026-12-01（バグ報告 f48fd6f1）＝正面の盤面（`target` の相手）と、いまがその相手のターンか。
   * 渡すと空きゾーンを選び分ける＝**相手のターン**は「まだアタックできる相手シグニ（アップ）の正面」を塞ぐ／
   * **自分のターン**は「正面が空いている」ゾーン（アタックがライフに通る）。渡さなければ従来どおり先頭の空き。
   * 🔴旧＝先頭の空き固定＝《ウィッシュ・クライシス》のバーストで、アタック済み（ダウン）の正面へ出して
   *   まだアタックしていないシグニの正面を空けたままにした。
   */
  facing?: {
    state: PlayerState; facingTurn: boolean;
    /**
     * 🆕2026-12-01（ユーザー指示②）＝**`target` が CPU の敵（相手の場へ出す）**＝`state` は CPU の盤面・`facingTurn` は CPU のターンか。
     * **CPU のターン**＝CPU のアタックするシグニ（アップ・凍結なし）の正面を塞がない／**相手のターン**＝置いたシグニのアタックがライフへ通らない（正面に CPU のシグニがいる）ゾーン。
     */
    hostile?: boolean;
  },
  /**
   * 🆕2026-12-20（ユーザー指摘）＝自分の場へ出す札（クロスできるゾーンを選ぶ＝`bestCrossZones`）。
   *   **相手のターン**は正面を塞ぐほうが先・クロスは同点のときだけ／それ以外はクロスが先。
   */
  placing?: { cardNum: string; cardMap: Map<string, CardData>; policy?: CpuPolicy },
  /** 🆕2026-12-29＝選べるゾーンが絞られている形（《ギロッポン》の正面・消されたゾーンがある場）。🔴旧＝絞られていると盤面を見ず左から選んでいた。 */
  allowed?: readonly number[],
): number | null {
  const all = [0, 1, 2].filter(zi => !(target.field.signi[zi]?.length) && (!allowed?.length || allowed.includes(zi)));
  if (all.length === 0) return null;
  const cross = placing && !facing?.hostile && (placing.policy ?? DEFAULT_CPU_POLICY).crossSlotValue > 0
    ? bestCrossZones(all, placing.cardNum, target, placing.cardMap) : all;
  // 並べ替えだけ（クロスできるゾーンを先頭へ）＝相手のターンは下の `find` が正面を塞ぐゾーンを優先する。
  const empties = facing?.facingTurn ? [...cross, ...all.filter(z => !cross.includes(z))] : cross;
  if (facing) {
    // ⚠盤面は左右反転＝ゾーン zi の正面は相手の 2 - zi。
    const front = (zi: number) => facing.state.field.signi[2 - zi]?.length ? 2 - zi : -1;
    const canAttack = (z: number) => z >= 0 && !facing.state.field.signi_down?.[z] && !isZoneFrozen(facing.state, z);
    const better = facing.hostile
      ? (facing.facingTurn ? empties.find(zi => !canAttack(front(zi))) : empties.find(zi => front(zi) >= 0))
      : facing.facingTurn
      ? empties.find(zi => canAttack(front(zi)))
      : empties.find(zi => front(zi) < 0);
    if (better !== undefined) return better;
  }
  return empties[0];
}

/**
 * 🆕2026-12-01（バグ報告 e309bd6b）＝**既にダウンしている札か**（場のシグニ・センタールリグ）。
 * 「ダウンする」の対象に選んでも何も起きない＝アップの候補があれば後ろへ回す。
 */
function targetIsAlreadyDown(id: string, cpuState: PlayerState, oppState: PlayerState): boolean {
  for (const st of [cpuState, oppState]) {
    const zi = fieldZoneOf(id, st);
    if (zi >= 0) return !!st.field.signi_down?.[zi];
    if (st.field.lrig.at(-1) === id) return !!st.field.lrig_down;
  }
  return false;
}

// ── デッキの上を見て並べ替える（LOOK_AND_REORDER）────────────────

/** 並べ替えの答え（`resumeLookAndReorder` の引数そのもの）。 */
export interface CpuLookReorder { order: string[]; trash: string[]; bottom: string[] }

/**
 * 🆕2026-12-01（ユーザー指示「CPU が何も考えずに処理しているもの」①）＝**デッキの上を見て並べ替える効果の答え方**。
 * 🔴旧＝見た順のまま戻し、トラッシュ0枚・下へ0枚（142効果すべて）＝「好きな順番で」「好きな枚数をトラッシュ」が無いのと同じ。
 *
 * - **戻す先が CPU のデッキ**＝引く価値の高い順に上から（グロウが追いつかないレベルのシグニは価値を半分に）。
 *   「好きな枚数をトラッシュ」は一番良い札の半分未満の札を捨てる／枚数指定ならその枚数を価値の低い順に。
 *   上と下に分けられる形は、同じ「半分未満」を下へ。
 * - **戻す先が相手のデッキ**＝逆（相手が引く札は弱い順に上から・強い札をトラッシュ／下へ）。
 * - **ライフクロス**＝クラッシュは末尾から＝CPU のライフはライフバーストを持つ札を末尾（先に割られる）へ、相手のライフは先頭へ。
 * ⚠`reorder:false`（順番は変えられない）でも、トラッシュ／上下の振り分けは選べる（engine が並びだけ無視する）。
 * @param destIsCpu 戻す先が CPU 自身の置き場か（`destOwner` は効果の持ち主から見た向きなので呼び出し側で解決する）。
 */
export function pickCpuLookReorder(inter: Inter<'LOOK_AND_REORDER'>, ctx: CpuInteractionCtx, destIsCpu: boolean): CpuLookReorder {
  const cards = [...inter.cards];
  if (inter.destLocation === 'life') {
    const burst = (id: string) => Number(!!cardOf(ctx.cardMap, id)?.LifeBurst?.trim() && cardOf(ctx.cardMap, id)?.LifeBurst !== '-');
    // 末尾ほど先にクラッシュされる。
    const order = [...cards].sort((a, b) => destIsCpu ? burst(a) - burst(b) : burst(b) - burst(a));
    return { order, trash: [], bottom: [] };
  }
  const lrigOf = (st: PlayerState) => parseInt(cardOf(ctx.cardMap, st.field.lrig.at(-1) ?? '')?.Level ?? '', 10) || 0;
  const ownerSt = destIsCpu ? ctx.cpuState : ctx.oppState;
  const lrigLevel = lrigOf(ownerSt);
  const drawValue = (id: string) => {
    const card = cardOf(ctx.cardMap, id);
    const v = Math.max(0, cardValue(id, ctx));
    const lv = parseInt(card?.Level ?? '', 10) || 0;
    return card?.Type === 'シグニ' && lv > lrigLevel + 1 ? v / 2 : v;
  };
  // 「戻す側の持ち主にとって良い順」＝CPU のデッキなら良い札が先、相手のデッキなら悪い札が先。
  const goodFirst = [...cards].sort((a, b) => destIsCpu ? drawValue(b) - drawValue(a) : drawValue(a) - drawValue(b));
  // 🆕2026-12-22（報告 d5275885）＝ホログラフの公開の置換＝相手の宣言は済んでいる＝宣言が外れる札を一番上へ。
  const declared = (inter.continuation as { id?: string; value?: unknown; deckTopIcon?: { icon: 'トラップ' | 'ライズ' | 'クロス' | 'アクセ' } } | undefined);
  if (declared?.id === 'INTERNAL_DECLARE_DECK_TOP_ICON' && declared.deckTopIcon) {
    const icon = declared.deckTopIcon.icon;
    const misses = (id: string) => { const c = cardOf(ctx.cardMap, id); return !!c && cardHasAbilityIcon(c, icon) !== (declared.value === 1); };
    return { order: [...goodFirst.filter(misses), ...goodFirst.filter(id => !misses(id))], trash: [], bottom: [] };
  }
  const best = Math.max(0, ...cards.map(drawValue));
  /** 戻す側の持ち主にとって要らない札（CPU のデッキ＝弱い札／相手のデッキ＝強い札）。 */
  const unwanted = (id: string) => destIsCpu ? drawValue(id) < best / 2 : drawValue(id) >= best / 2;
  let trash: string[] = [];
  if (inter.canTrash) {
    const worstFirst = [...goodFirst].reverse();
    if (inter.trashCount !== undefined && !inter.trashUpTo) {
      trash = worstFirst.slice(0, Math.min(inter.trashCount, cards.length));
    } else {
      trash = worstFirst.filter(unwanted).slice(0, inter.trashCount ?? cards.length);
    }
  }
  const rest = goodFirst.filter(n => !trash.includes(n));
  const bottom = inter.destPosition === 'split_top_bottom' ? rest.filter(unwanted) : [];
  return { order: [...trash, ...rest], trash, bottom };
}

/** 配置し直し＝任意なら現状維持（null）。交換が必須の形だけ先頭から必要数を選ぶ。 */
export function pickCpuRearrange(inter: Inter<'REARRANGE_SIGNI'>): string[] | null {
  if (inter.mode === 'swap_pair' && !inter.optional) return inter.signiNums.slice(0, 2);
  if (inter.mode === 'swap' && !inter.optional
    && (inter.swapSourceLocation === 'energy' || inter.swapSourceLocation === 'trash')) return inter.signiNums.slice(0, 1);
  return null;
}
