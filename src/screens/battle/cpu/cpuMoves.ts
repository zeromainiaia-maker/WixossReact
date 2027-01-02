import { cpuTrapToHandPicks } from './cpuTrapValue';
import { payTrapToHandCost } from '../cost/trapToHandCost';
import type { CardData, PlayerState, TurnPhase } from '../../../types';
import { useCostOf } from '../cost/useCost';
import { isResonaType } from '../../../utils/cardType';
import { CHEER_ZONE } from '../../../engine/cheerZone';
import { effectivePowerOf } from './cpuBoardEval';
import { pickCpuAttackGeometry } from '../attack/nonFrontAttack';
import type { CardEffect, EffectCost } from '../../../types/effects';
import {
  calcContinuousBlockedActions, calcFieldPowers, collectContinuousGrantedKeywords, isBattleBanishImmune, collectForcePlaceFrontZones,
  collectGrowCostReductions, collectGrowPayOptions, growPayCandidateHandIndices,
} from '../../../engine/effectEngine';
import { addVirusJust, banishDestination, beatSigniCostCount, getCardNum, cardOf, getRiseRequirement, payBeatSigniCost, removeFromField } from '../../../engine/execUtils';
import { activateCostZeroApplies } from '../cost/activateCostZero';
import { applyCoinGain } from '../../../engine/coinGain';
import {
  collectAssistOnPlayTriggers, collectDrawTriggers, collectEffectSpellUseTriggers, collectOppLifeCrashedTriggers, collectSigniBanishOppByEffectTriggers,
} from '../../../engine/triggerCollect';
import { deployLimitBlockReason, deployCountCap } from '../../../engine/deployLimit';
import { isHandSigniPlayBlockedByPower } from '../../../engine/blockAction';
import { artsSetCostOf, buildArtsPayerCtx, hasIgnoreLrigRestriction, payerAffordFields, payerExtraColorOf, payerForGrow, type ArtsPayerCtx } from '../gate/artsUseGate';
import { listAssistGrowCandidates } from '../play/assistGrow';
import { isPhaseSkipped } from '../attack/attackStepPhase';
import { canSigniAttack, collectForcedAttackZones } from '../gate/signiAttackGate';
import { centerLrigAttackBlock } from '../gate/lrigAttackGate';
import { battleOutcome } from '../attack/battleOutcome';
import { payDeckTrashCost } from '../cost/deckTrashCost';
import { payUnderAnySigniTrash, payUnderSelfTrash } from '../cost/underAnySigniCost';
import {
  applyGrowCostReduction, colorlessPayableColorsOf, isEnergyPaymentSelectionValid,
  autoExceedIndices, parseCoinCost, parseGrowCost, paySelectedExceed,
  activatedDiscardCostRecord, handDiscardHistoryRecord, payAcceTrash, payCharmTrash, payRemoveOppVirus,
} from '../cost/costs';
import { attachedOrUnderCostCandidates, payAttachedOrUnderTrash } from '../cost/attachedOrUnderCost';
import { exileLrigFromLrigDeckCandidates } from '../cost/artsTrashCost';
import { payFieldBanishCost } from '../cost/fieldBanishCost';
import { payFieldToDeckTopCost } from '../cost/fieldToDeckTopCost';
import { payFieldTrashCost } from '../cost/fieldTrashCost';
import { payLifeOnPlayCost } from '../cost/lifeCost';
import { payMultiZoneExileCost } from '../cost/multiZoneExileCost';
import { effectiveCoinCost } from '../gate/lrigActivateGate';
import { listCpuKeyActivated, type CpuKeyActivatedChoice } from './cpuKeyActivate';
import { cpuHandDiscardOrder, cpuLrigLevelOf } from './cpuHandLimit';
import { withCpuBet } from './cpuBet';
import { cardUseEffects } from '../play/cardUseEffects';
import { withCpuArtsDeclare, type CpuArtsDeclare } from './cpuArtsDeclare';
import { withCpuUseTimePay } from './cpuUseTimeCost';
import { discardLevelSumOf, listCpuSigniActivated, selectEnergyIndicesForCost, type CpuActivatedChoice, type CpuEnergyReserve, type CpuSigniActivatedPickInput } from './cpuActivate';
import { listCpuArts, type CpuArtsCandidate, type CpuArtsPickInput } from './cpuArts';
import type { CpuResonaBudget } from './cpuCutin';
import { keyOnPlayEffects, listCpuKeyPieces, simulateKeyPlaced, type CpuKeyPieceChoice, type CpuKeyPiecePickInput } from './cpuKeyPiece';
import { lifeCrushRisk, lrigAttackRisk } from './cpuAttackRisk';
import { crashLanesOf } from '../attack/crashLanes';
import { crashCtxOf, cpuAttackTriggerEffectsOf, cpuFieldDownPicks, cpuOnPlayEffectsOf, simPaidOnPlay, simulateEffect, type LookaheadCtx } from './cpuLookahead';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { planCardUse, planEnaPayRank, planHasEnaUse, type CpuComboUse, type CpuDeckPlan, type CpuPlanDeployRoom } from './cpuDeckPlan';
import { listCpuLrigActivated, type CpuLrigActivatedChoice, type CpuLrigActivatedPickInput } from './cpuLrigActivate';
import { cpuOffFieldLedgerKey, listCpuOffFieldActivated, paidBoard, type CpuOffFieldChoice, type CpuOffFieldPickInput } from './cpuOffFieldActivate';
import { listCpuMainSpells, paySpellExtras, type CpuMainSpellPickInput, type CpuSpellChoice } from './cpuSpell';
import { paidFieldLevels, pickCpuResonaSelection, pickCpuResonaZone } from './cpuSummon';
import { buildEnergyPayPool, energyPoolCardNums, planEnergyPayment, type EnergyPayEntry } from '../cost/energyPaySource';
import { computeFieldSigniLimit } from '../gate/fieldLimit';
import { payLrigDownCost, payLrigDownSelfCost } from '../cost/lrigDownCost';
import { payFieldDownCost } from '../cost/fieldDownCost';
import { removeKeyToLrigTrash } from '../rules/keyZone';
import { cardLimitCost, fieldLimitCost, signiLimitCost } from '../../../engine/signiLimitCost';
import { canGrowNow, declaredSigniOverride, effectiveLrigClass, listGrowCandidates, meetsRestriction } from '../play/growLogic';
import { computeEffectiveLrigLimit } from '../rules/lrigLimit';
import { isSelfTrashBanned } from '../../../engine/zoneColors';
import { getResonaSummonCandidate, payResonaAppearanceAndPlace, type ResonaPaymentSelection, type ResonaSummonCandidate } from '../play/resonaSummon';
import { placeRiseComplex } from '../../../engine/riseEffectPlace';
import { listRiseSummonPlans, payRiseMaterials, type RiseSelection, riseConsumedZones } from '../play/riseSummon';
import { resolveSigniZonePlacement } from '../gate/signiZoneBlock';
import { summonZoneBlock } from '../gate/summonZoneGate';
import { clearZoneOnSigniLeave } from '../rules/leaveFieldZone';

/**
 * 🆕§5.7 `S-15`＝**CPU の候補列挙器**（2026-09-20）。
 *
 * ■ なぜ要るか＝探索（`S-16`／`S-17`）は「その盤面で取れる手を全部並べる」関数が無いと書けない。
 *   旧は各 `pickCpu*` が「自分の担当から1つ選ぶ」形で、列挙は各関数の内部に閉じていた。
 *   ⇒ **「列挙」（ここ・各 `listCpu*`）と「選ぶ」（各 `pickCpu*`／`cpuTurnAction` の優先順）を割った。**
 *
 * ■ 規律
 *   - 🔴**可否の判定は書かない**（§5.6.3）＝既存の gate（`listGrowCandidates`／`deployLimitBlockReason`／
 *     `signiActivateGate`／`spellUseGate`／`artsUseGate`／`offFieldActivateGate`／`keyPieceUseGate`）を呼ぶだけ。
 *   - 🔴**列挙の道は1本**＝`cpuTurnAction` の `tryCpu*` も**この関数群が組み立てた入力で**選ぶ
 *     （2本に割ると「探索では出たのに本番では出ない手」が生まれ、どの計器にも映らない）。
 *   - **列挙に出た手はそのまま実行できる**＝支払いの内訳（エナ index など）まで決めた形で出す。
 *     CPU が内訳を決められないコスト（allowlist 外）・未対応アクションの札は出さない（既存の安全弁のまま）。
 *   - **分類・閾値・盤面評価では絞らない**＝除去だけ／利得 `SPELL_GAIN_MIN` 以上／【ガード】の温存などは「選ぶ」側。
 *   - ⚠CPU は常に guest（`cpuTurnAction` と同じ前提）。`actor` は CPU、`opponent` は人間の盤面。
 */

export interface CpuMoveCtx {
  actor: PlayerState;
  opponent: PlayerState;
  /** 全カード（画面の props＝`cpuTurnAction` の `cards`）。エナの色の読み取りに使う。 */
  allCards: CardData[];
  /** 対戦に出ているカード（`PerformCtx.cards`）。アーツ／スペル／ピースの gate に渡す。 */
  battleCards: CardData[];
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  /** 盤面の先読み（`S-4`）。選ぶ側だけが使う（列挙は先読みしない）。 */
  lookahead: LookaheadCtx;
  /** グロウ用エナの予約（`cpuGrowReserve.ts`）。 */
  reserveFor: (actor: PlayerState) => CpuEnergyReserve | undefined;
  /** 🆕§5.7 `S-31` ②＝捨てる順の重み（席ごとのポリシー）。省略時は既定。 */
  policy?: CpuPolicy;
  /**
   * 🆕§5.7 `S-31` ③＝デッキの作戦データ（**札ごとの使いどころ**）。
   * 🔑**入力を組む場所（この下の `cpu*Input`）が唯一の配り口**＝探索（`listCpuMoves`）と
   *   本番の貪欲な経路（`cpuTurn.ts` が `pickCpu*` を直接呼ぶ側）の**両方が同じ入力を通る**。
   */
  plan?: CpuDeckPlan;
}

/** CPU の1手。探索（`S-16`）はこれを適用して次の盤面を作る。 */
/** レゾナを出す窓（自分のメイン／自分のアーツステップ／相手のアーツステップ）。 */
export type CpuResonaPhase = 'MAIN' | 'ATTACK_ARTS' | 'ATTACK_ARTS_OP';

export type CpuMove =
  /**
   * エナチャージ。🆕§5.7 `S-28`（2026-09-21）＝**場のシグニからも置ける**（人間は前から出来た）。
   * ⚠`handIndex` は `from:'hand'` のときだけ意味を持つ（`from:'field'` は `zone`）。
   */
  | { kind: 'energy'; from: 'hand'; handIndex: number; id: string }
  | { kind: 'energy'; from: 'field'; zone: number; id: string }
  /** 🆕2026-12-24＝`payDiscard`＝「手札から〜を捨ててもよい。そうした場合、コストは…」（WX21-017／018）で捨てる手札の添字。 */
  | { kind: 'grow'; card: CardData; costIndices: Set<number>; pool: EnergyPayEntry[]; payDiscard?: number[] }
  | { kind: 'deploy'; handIndex: number; id: string; zone: number }
  /** 🆕2026-10-25＝リムーブ（メインフェイズに自分のシグニを場からトラッシュへ＝ルール処理）。ポリシー `removeMoves` が 1 のときだけ列挙する。 */
  | { kind: 'remove'; zone: number; id: string }
  | { kind: 'assistGrow'; card: CardData; side: 'l' | 'r'; costIndices: Set<number>; pool: EnergyPayEntry[] }
  | { kind: 'resona'; card: CardData; candidate: ResonaSummonCandidate; selection: ResonaPaymentSelection; zone: number; phase: CpuResonaPhase }
  | { kind: 'rise'; card: CardData; handIndex: number; zone: number; selection: RiseSelection }
  | { kind: 'piece'; choice: CpuKeyPieceChoice; pool: EnergyPayEntry[] }
  // ⚠`pool` は支払いの内訳（`costIndices`）を実際のエナへ写すのに要る（`S-16` の `applyCpuMoveSim`）＝
  //   手が自分で持つ＝適用側が入力を組み直さない（組み直すと「列挙したときと違う pool で払う」ズレが出る）。
  | { kind: 'activate'; choice: CpuActivatedChoice; pool: EnergyPayEntry[]; phase: 'MAIN' | 'ATTACK_ARTS' }
  | { kind: 'lrigActivate'; choice: CpuLrigActivatedChoice; pool: EnergyPayEntry[]; phase: 'MAIN' | 'ATTACK_ARTS' }
  /** 🆕2026-12-29（CP-37 の残り）＝キーの【起】も1手として比べる（旧＝撃てるものを決まった順で必ず撃つ）。 */
  | { kind: 'keyActivate'; choice: CpuKeyActivatedChoice; pool: EnergyPayEntry[]; phase: 'MAIN' | 'ATTACK_ARTS' }
  | { kind: 'offFieldActivate'; choice: CpuOffFieldChoice; pool: EnergyPayEntry[]; phase: 'MAIN' | 'ATTACK_ARTS' }
  | { kind: 'arts'; choice: CpuArtsCandidate; pool: EnergyPayEntry[]; turnPhase: TurnPhase }
  | { kind: 'spell'; choice: CpuSpellChoice; pool: EnergyPayEntry[] }
  // 🆕§5.7 `S-17` 第1段＝**アタックも1手として並べる**（順序と「撃たない」を探索で決めるための前提）。
  //   ⚠可否は `signiAttackGate` / `lrigAttackGate`（列挙はゲートを呼ぶだけ＝§5.6.3）。
  //   `forced`＝「可能ならばアタックしなければならない」対象（§6.4 `O-8`(a)）＝**選ぶ側はこれを最優先にする**。
  | { kind: 'signiAttack'; zone: number; id: string; forced: boolean }
  | { kind: 'lrigAttack' };

export type CpuMoveKind = CpuMove['kind'];

const usedThisTurn = (s: PlayerState, cardNum: string) => (s.cpu_used_card_nums_this_turn ?? []).includes(cardNum);
const centerClassOf = (ctx: CpuMoveCtx, s: PlayerState) =>
  effectiveLrigClass(s, cardOf(ctx.cardMap, s.field.lrig.at(-1) ?? '')?.CardClass);

/** エナ支払いの権威（人間の支払いモーダルと同じ `isEnergyPaymentSelectionValid`）＝グロウ／【起】／アシストグロウの形。 */
/**
 * 🆕2026-12-06（CPU観戦の報告 `3ff05c4f`）＝材料は人間の支払いモーダルと同じ `buildArtsPayerCtx` → `payerAffordFields`。
 * 🔴旧＝マルチエナの剥奪と一括代替しか渡しておらず、**エナのカードを別の色として払える常在**（《美しき弦奏　コントラ》＝《白》・
 *   黒エナ＝何色でも）・全エナのマルチ化・色の読み替え・無色化を**CPU だけ見ていなかった**＝人間なら払えるグロウを CPU が見送った。
 */
function basicAffordable(ctx: CpuMoveCtx, s: PlayerState, isActorTurn = true, turnPhase: TurnPhase = 'MAIN', growCardNum?: string) {
  const base = buildArtsPayerCtx({ actor: s, opponent: ctx.opponent, isActorTurn, turnPhase, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap });
  const payer = growCardNum ? payerForGrow(base, s, growCardNum, ctx.cardMap, ctx.effectsMap) : base;
  const fields = payerAffordFields(payer, s);
  return {
    wholeSubstitutes: fields.wholeSubstitutes,
    extraColorOf: payerExtraColorOf(payer),
    isAffordable: (selectedNums: string[], costStr: string, nonColorlessOnly?: boolean) => isEnergyPaymentSelectionValid({
      selectedEnergyNums: selectedNums, cards: ctx.allCards, baseCost: costStr, ...fields,
      ...(nonColorlessOnly ? { banColorlessPay: true } : {}),
    }),
  };
}

// ─── エナチャージ ───────────────────────────────────────────────

/**
 * エナフェイズに置けるもの（**手札の全部 ＋ 場のシグニの最上層の全部**）。
 * 🆕🔴§5.7 `S-28`（2026-09-21・ユーザー指摘）＝**人間は場のシグニもエナへ置けるのに、CPU は手札しか見ていなかった**
 *   （一度も踏んだことが無い機構）。🔑**良い手になる場面**＝**正面に格上がいて場に残しても邪魔なシグニ**を置けば、
 *   **手札を減らさずにレーンを空けられる**（ENERGY → MAIN の順なので同じターンに強い札で埋め直せる）。
 * ⚠**ここは絞らない**（`cpuMoves.ts` の規律＝分類・閾値・盤面評価は「選ぶ側」の仕事＝`cpuEnergyCharge.ts`）。
 * ⚠1ターン1回・封じ／スキップは `listCpuMoves` 側で見る。
 */
export function listCpuEnergyCharges(s: PlayerState): CpuMove[] {
  return [
    ...s.hand.map((id, handIndex) => ({ kind: 'energy' as const, from: 'hand' as const, handIndex, id })),
    ...s.field.signi.flatMap((stack, zone) => {
      const top = (stack ?? []).at(-1);
      return top ? [{ kind: 'energy' as const, from: 'field' as const, zone, id: top }] : [];
    }),
  ];
}

// ─── グロウ ───────────────────────────────────────────────────

/** いま払えるグロウ先を全部（`listGrowCandidates` の順）。⚠`canGrowNow` は `listCpuMoves` 側で見る。 */
/** 🆕2026-09-26＝作戦データの「エナゾーンにある札の扱い」の払う順位（指定が無ければ `undefined`＝旧挙動）。 */
function enaPayRankOf(ctx: CpuMoveCtx): ((num: string) => number) | undefined {
  return planHasEnaUse(ctx.plan) ? num => planEnaPayRank(ctx.plan, num) : undefined;
}

/**
 * 🆕2026-10-21＝`opts`＝**効果によるグロウの予約**（`pending_effect_grow`）を CPU が消費するときの絞り込み
 * （人間の `openFreeGrow(filter, names)` と同じ2軸）。`free`＝「グロウコストを支払わずに」＝支払いなし（`costIndices` 空）。
 * ⚠省略時は従来どおり（通常のグロウ）。
 */
export function listCpuGrows(ctx: CpuMoveCtx, opts: { restrictNames?: string[] | null; free?: boolean; sameLevel?: boolean } = {}): Extract<CpuMove, { kind: 'grow' }>[] {
  const s = ctx.actor;
  const pool = buildEnergyPayPool(s, { turnPhase: 'GROW', isMyTurn: true, effectsMap: ctx.effectsMap });
  const poolNums = energyPoolCardNums(pool);
  const out: Extract<CpuMove, { kind: 'grow' }>[] = [];
  for (const card of listGrowCandidates({ my: s, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, restrictNames: opts.restrictNames ?? null, freeGrowFilter: opts.sameLevel ? 'same' : null })) {
    if (opts.free) { out.push({ kind: 'grow', card, costIndices: new Set<number>(), pool }); continue; }
    // 🆕**§5.3 `O-219`**＝グロウ先ごとに軽減が変わる（人間UIと同じ関数・同じ引数で読む）。
    const red = collectGrowCostReductions(s, ctx.opponent, true, ctx.effectsMap, ctx.cardMap, card.CardNum);
    const costStr = applyGrowCostReduction(card.GrowCost, red);
    const coinNeed = parseCoinCost(card.GrowCost);
    if (coinNeed > 0 && (s.coins ?? 0) < coinNeed) continue;
    const { isAffordable, wholeSubstitutes, extraColorOf } = basicAffordable(ctx, s, true, 'GROW', card.CardNum);
    // 🆕2026-09-26＝作戦データの「エナの扱い」で払う順を決める（⚠グロウは予約で縛らない＝順位だけ）。
    const pay = (cost: string) => selectEnergyIndicesForCost({ poolNums, cards: ctx.allCards, costStr: cost, isAffordable, wholeSubstitutes, payRank: enaPayRankOf(ctx), extraColorOf });
    const costIndices = pay(costStr);
    if (!costIndices) {
      // 🆕2026-12-24＝エナで払えないときだけ、グロウ先自身の「手札を捨ててもよい」で安くして払う（人間の画面と同じ `collectGrowPayOptions`）。
      for (const opt of collectGrowPayOptions(card.CardNum, ctx.effectsMap, ctx.cardMap)) {
        const cands = new Set(growPayCandidateHandIndices(s, opt, ctx.cardMap));
        const payDiscard = cpuHandDiscardOrder(s.hand, ctx.cardMap, id => ctx.effectsMap.get(getCardNum(id)) ?? [], undefined, ctx.policy,
          cpuLrigLevelOf(s, ctx.cardMap), s.field).filter(i => cands.has(i)).slice(0, opt.handDiscard.count);
        const paid = payDiscard.length === opt.handDiscard.count ? pay(applyGrowCostReduction(card.GrowCost, [...red, ...opt.reduction])) : null;
        if (paid) { out.push({ kind: 'grow', card, costIndices: paid, pool, payDiscard }); break; }
      }
      continue;
    }
    out.push({ kind: 'grow', card, costIndices, pool });
  }
  return out;
}

// ─── 召喚（手札から空きゾーンへ） ─────────────────────────────────

export interface CpuHandSigni { id: string; idx: number; card: CardData }

/** 手札のシグニ（手札順）。 */
export function cpuHandSignis(ctx: CpuMoveCtx, s: PlayerState): CpuHandSigni[] {
  return s.hand
    .map((id, idx) => ({ id, idx, card: ctx.allCards.find(c => c.CardNum === getCardNum(id)) }))
    .filter((h): h is CpuHandSigni => !!h.card && h.card.Type === 'シグニ');
}

/**
 * 手札のシグニを出すときのレベル＝「宣言したシグニ」はレベル0（`declaredSigniOverride`）。
 * 人間の「召喚」ボタン（`cardActions.ts`）・ライズ（`listCpuRises`）と同じ数え方。
 */
export function cpuHandSigniLevel(s: PlayerState, card: CardData): number {
  return declaredSigniOverride(s, card.CardName).levelZero ? 0 : (parseInt(card.Level) || 0);
}

/**
 * 召喚の枠＝センタールリグのレベル・リミットと、場のシグニの合計レベル。
 * 🔴2026-10-24＝**材料は `cpuSummonBudget` の1本**＝旧実装はリミットを印刷値で、場の合計を素のレベルで数えており、
 *   人間の「召喚」ボタン（効果で増減したリミット・宣言でレベル0のシグニ）と食い違っていた。
 */
export function cpuDeployBudget(ctx: CpuMoveCtx, s: PlayerState): { lrigLevel: number; limit: number; fieldTotal: number } {
  const sc = cpuSummonBudget(ctx, s);
  return { lrigLevel: sc.lrigLevel, limit: sc.lrigLimit, fieldTotal: sc.fieldSigniTotal };
}

/**
 * 🆕2026-09-27＝**作戦のコンボ用の召喚の残り枠**（`planUseBonus` の `deployRoom`）＝レベル・リミットの残り・あと何体。
 * ⚠**ゾーンの個別の制限（正面強制・配置禁止）は見ない**＝空きゾーンの数と体数上限だけの近似。
 */
export function cpuPlanDeployRoom(ctx: CpuMoveCtx, s: PlayerState): CpuPlanDeployRoom {
  const { lrigLevel, limit, fieldTotal } = cpuDeployBudget(ctx, s);
  const placed = s.field.signi.filter(stk => (stk ?? []).length > 0).length;
  const empty = s.field.signi.length - placed;
  return {
    lrigLevel,
    limitLeft: limit - fieldTotal,
    zonesLeft: Math.max(0, Math.min(empty, cpuFieldSigniCap(ctx, s) - placed)),
    levelOf: num => parseInt(cardOf(ctx.cardMap, num)?.Level ?? '0') || 0,
    limitCostOf: num => cardLimitCost(s, cardOf(ctx.cardMap, num)),
  };
}

/** 場に出せるシグニの体数の上限（`LIMIT_ALL_FIELD_N` と `DEPLOY_RESTRICT` の小さい方）。 */
export function cpuFieldSigniCap(ctx: CpuMoveCtx, s: PlayerState): number {
  const base = computeFieldSigniLimit(s, ctx.opponent, ctx.effectsMap, getCardNum);
  const cap = deployCountCap({
    placingState: s, opponentState: ctx.opponent, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, isPlacingOwnerTurn: true,
  });
  return cap !== undefined ? Math.min(base, cap) : base;
}

/** このゾーンへいま置けるか（空き・体数上限・正面強制・配置禁止）。 */
export function cpuDeployZoneOpen(ctx: CpuMoveCtx, s: PlayerState, zone: number, fieldSigniCap: number): boolean {
  if ((s.field.signi[zone] ?? []).length > 0) return false;
  if (s.field.signi.filter(stk => (stk ?? []).length > 0).length >= fieldSigniCap) return false;
  // FORCE_PLACE_FRONT: 人間（host）の該当シグニの正面ゾーンが空いている場合、そのゾーンにしか配置できない
  const forced = collectForcePlaceFrontZones(ctx.opponent, s, ctx.cardMap, ctx.effectsMap, false);
  if (forced.size > 0 && !forced.has(zone)) return false;
  // BLOCK_OPP_ZONE_PLACEMENT / REMOVE_SIGNI_ZONE＝配置禁止ゾーンは飛ばす（《無》回避つきは払えるときだけ）。
  return resolveSigniZonePlacement(s, zone, ctx.cardMap).allowed;
}

/**
 * このゾーンに置ける手札のシグニ（リミット内・シグニLv ≤ ルリグLv・配置制限）。
 * ⚠【ライズ】は外す（`listCpuRises` が扱う＝§5.3 `O-147`）。⚠コストの支払いは `cpuPaySigniCostEnergy`。
 */
export function cpuDeployPlaceable(
  ctx: CpuMoveCtx, s: PlayerState, zone: number, handSignis: readonly CpuHandSigni[],
  budget: { lrigLevel: number; limit: number; fieldTotal: number },
): CpuHandSigni[] {
  const centerClass = centerClassOf(ctx, s);
  return handSignis.filter(({ id, card }) => {
    if (getRiseRequirement(card.EffectText ?? '')) return false;
    const lv = cpuHandSigniLevel(s, card);
    if (lv > budget.lrigLevel || budget.fieldTotal + cardLimitCost(s, card) > budget.limit) return false;
    // 🔴2026-10-24＝**限定条件**（人間の「召喚」ボタンと同じ式）。旧実装は見ておらず、違うルリグでも「○○限定」を出せた。
    if (!meetsRestriction(card.Restriction, centerClass,
      hasIgnoreLrigRestriction(s, ctx.effectsMap, 'signi', card) || declaredSigniOverride(s, card.CardName).ignoreRestriction)) return false;
    const power = card.Power === '∞' ? Infinity : parseInt(card.Power ?? '', 10);
    if (isHandSigniPlayBlockedByPower(s, power)) return false;
    return deployLimitBlockReason({
      placingState: s, opponentState: ctx.opponent, cardNum: id,
      cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, isPlacingOwnerTurn: true,
      placementSource: 'normal_summon',
      // §5.3 `O-94`②＝CPU 召喚もゾーン制限を見る。
      zoneIndex: zone,
    }) === null;
  });
}

/**
 * シグニのエナコストを払った後のエナ（払えない／払うとグロウ用の予約を割るなら null）。コストが無ければ今のエナ。
 * ⚠`performSummonSigni` はシグニのコストを払わない＝CPU は召喚ループで先に払う（色の一致だけで先頭から）。
 */
export function cpuPaySigniCostEnergy(ctx: CpuMoveCtx, s: PlayerState, card: CardData): string[] | null {
  const signiCosts = parseGrowCost(card.Cost);
  if (signiCosts.length === 0) return s.energy;
  // 🆕2026-09-26＝作戦データの「エナの扱い」の順に払う（順位が無ければエナの並び順＝旧挙動）。
  //   ⚠添字で持つ（テストの盤面には instance ID の無い同じ番号が並ぶことがある）。
  const rank = enaPayRankOf(ctx);
  const payOrder = s.energy.map((_, i) => i);
  if (rank) payOrder.sort((a, b) => rank(s.energy[a]) - rank(s.energy[b]) || a - b);
  const paidIdx = new Set<number>();
  for (const { color, count } of signiCosts) {
    let paid = 0;
    for (const i of payOrder) {
      if (paid >= count) break;
      if (paidIdx.has(i)) continue;
      const eColor = ctx.cardMap.get(s.energy[i])?.Color ?? '';
      if (color === '無' || eColor.includes(color)) { paid++; paidIdx.add(i); }
    }
    if (paid < count) return null;
  }
  const newEnergy = s.energy.filter((_, i) => !paidIdx.has(i));
  // 🆕グロウ用エナの予約＝払った残りで次のグロウが払えないなら、この札は出さない。
  const reserve = ctx.reserveFor(s);
  if (reserve && !reserve.keepsAfter(newEnergy)) return null;
  return newEnergy;
}

/** いま出せる（手札のシグニ × 空きゾーン）を全部＝ゾーン順→手札順。 */
export function listCpuDeploys(ctx: CpuMoveCtx): Extract<CpuMove, { kind: 'deploy' }>[] {
  const s = ctx.actor;
  const handSignis = cpuHandSignis(ctx, s);
  if (handSignis.length === 0) return [];
  const budget = cpuDeployBudget(ctx, s);
  const cap = cpuFieldSigniCap(ctx, s);
  const out: Extract<CpuMove, { kind: 'deploy' }>[] = [];
  for (let zone = 0; zone < 3; zone++) {
    if (!cpuDeployZoneOpen(ctx, s, zone, cap)) continue;
    for (const h of cpuDeployPlaceable(ctx, s, zone, handSignis, budget)) {
      const energy = cpuPaySigniCostEnergy(ctx, s, h.card);
      if (!energy) continue;
      if (!resolveSigniZonePlacement({ ...s, energy }, zone, ctx.cardMap).allowed) continue;
      out.push({ kind: 'deploy', handIndex: h.idx, id: h.id, zone });
    }
  }
  return out;
}

/**
 * 🆕2026-12-19＝**レベル・リミットの残り・空きゾーンの中で出せるシグニの最大の数**（レベルの低い順に詰める＝数は最大になる）。
 */
export function maxDeployCount(levels: readonly number[], limitLeft: number, zonesLeft: number): number {
  let left = limitLeft, n = 0;
  for (const lv of [...levels].sort((a, b) => a - b)) {
    if (n >= zonesLeft || lv > left) break;
    left -= lv; n++;
  }
  return n;
}

/** その盤面で、手札のどれが場に出せるか（限定・レベル・リミット・配置制限は召喚と同じ `listCpuDeploys`）と、残りの枠。 */
function deployRoomOf(ctx: CpuMoveCtx, s: PlayerState) {
  const c = { ...ctx, actor: s };
  const room = cpuPlanDeployRoom(c, s);
  const placeable = new Set(listCpuDeploys(c).map(m => m.id));
  const costOf = (id: string) => { const card = cardOf(ctx.cardMap, id); return card ? cardLimitCost(s, card) : 0; };
  return { room, placeable, costOf };
}

/**
 * 🆕2026-12-19（CPU観戦の報告 761c08af／6f8a8605）＝**エナチャージで残す札・先に置く札**。
 * - `needed`＝エナに置くと**このターンに出せるシグニの数が減る**札（例＝リミット5・手札 Lv2,2,2,4,1 → Lv1 を置くと3体目が出せない）。
 * - `useless`＝限定条件が合わず場に出せないシグニ。
 * 🔑エナフェイズはグロウより前＝`lrigLevel`（`mainPhaseLrigLevel`）が今より高ければ、**グロウした後の盤面**で数える。
 */
export function cpuChargeDeployInfo(ctx: CpuMoveCtx, lrigLevel: number): { needed: Set<string>; useless: Set<string> } {
  const { actor } = ctx;
  const lvOf = (id: string | undefined) => parseInt(cardOf(ctx.cardMap, id ?? '')?.Level ?? '', 10) || 0;
  const next = lvOf(actor.field.lrig.at(-1)) < lrigLevel
    ? actor.lrig_deck.find(id => cardOf(ctx.cardMap, id)?.Type === 'ルリグ' && lvOf(id) === lrigLevel) : undefined;
  const s: PlayerState = next ? { ...actor, field: { ...actor.field, lrig: [...actor.field.lrig, next] } } : actor;
  const { room, placeable, costOf } = deployRoomOf(ctx, s);
  const ids = s.hand.filter(id => placeable.has(id));
  const count = (list: string[]) => maxDeployCount(list.map(costOf), room.limitLeft, room.zonesLeft);
  const neededIn = (list: string[]) => {
    const full = count(list);
    return list.filter((_, i) => count(list.filter((__, j) => j !== i)) < full);
  };
  // 🆕2026-12-22（ユーザー指摘）＝【ガード】持ちは手札に残したい札＝それを出して埋める前提で「数は減らない」と数えない。
  //   🔴旧＝ルリグ Lv1→2 のターンに Lv1 をエナへ置き、代わりにサーバントを場に出していた（`chargeGuardFree`）。
  const noGuard = policyOf(ctx).chargeGuardFree > 0 ? ids.filter(id => cardOf(ctx.cardMap, id)?.Guard !== '1') : [];
  const needed = new Set([...neededIn(ids), ...neededIn(noGuard)]);
  const centerClass = centerClassOf(ctx, s);
  const useless = new Set(cpuHandSignis(ctx, s).filter(({ card }) => !meetsRestriction(card.Restriction, centerClass,
    hasIgnoreLrigRestriction(s, ctx.effectsMap, 'signi', card) || declaredSigniOverride(s, card.CardName).ignoreRestriction)).map(h => h.id));
  return { needed, useless };
}

/** 🆕2026-12-19（報告 3f2651cb）＝手札に加えると、いま出せるシグニの数が増えるか（サーチで選ぶ札の判断）。 */
export function cpuDeployGain(ctx: CpuMoveCtx, id: string): boolean {
  const { actor } = ctx;
  const s: PlayerState = { ...actor, hand: [...actor.hand.filter(h => h !== id), id] };
  const { room, placeable, costOf } = deployRoomOf(ctx, s);
  if (!placeable.has(id)) return false;
  const others = s.hand.filter(h => h !== id && placeable.has(h)).map(costOf);
  return maxDeployCount([...others, costOf(id)], room.limitLeft, room.zonesLeft) > maxDeployCount(others, room.limitLeft, room.zonesLeft);
}

/**
 * 🆕2026-10-25＝**リムーブの候補**（ユーザー要望「リムーブをしてさらに強い盤面にする判断」）。
 * ■ 候補に出すのは**リムーブすると新しく出せるシグニがある**ゾーンだけ（そのゾーンへ出せる／リミットが空いて別のゾーンへ出せる札が増える）＝
 *   探索の枝を無駄に増やさない。リムーブしてから何を出すかは探索（深さ4）が比べる。
 * ⚠`SELF_SIGNI_TRASH`（リムーブ封じ）は人間と同じく見る（`blocked_actions` と【常】）。
 */
export function listCpuRemoves(ctx: CpuMoveCtx, blockedSelf: ReadonlySet<string>): Extract<CpuMove, { kind: 'remove' }>[] {
  const s = ctx.actor;
  if ((ctx.policy?.removeMoves ?? 0) <= 0) return [];
  if (s.blocked_actions?.includes('SELF_SIGNI_TRASH') || blockedSelf.has('SELF_SIGNI_TRASH')) return [];
  if (cpuHandSignis(ctx, s).length === 0) return [];
  const before = new Set(listCpuDeploys(ctx).map(m => `${m.id}@${m.zone}`));
  const out: Extract<CpuMove, { kind: 'remove' }>[] = [];
  for (let zone = 0; zone < 3; zone++) {
    const top = s.field.signi[zone]?.at(-1);
    if (!top || isSelfTrashBanned(ctx.cardMap, top)) continue;
    const after = removeSigniSim(s, zone);
    const enabled = listCpuDeploys({ ...ctx, actor: after }).some(m => !before.has(`${m.id}@${m.zone}`));
    if (enabled) out.push({ kind: 'remove', zone, id: top });
  }
  return out;
}

/** リムーブを盤面へ写す（探索用＝誘発は数えない。ゾーンの後始末は人間と同じ `clearZoneOnSigniLeave`）。 */
export function removeSigniSim(s: PlayerState, zone: number): PlayerState {
  const stack = s.field.signi[zone] ?? [];
  const cleaned = clearZoneOnSigniLeave(s.field, zone);
  const signi = [...cleaned.field.signi] as (string[] | null)[];
  signi[zone] = null;
  return {
    ...s,
    field: { ...cleaned.field, signi },
    trash: [...s.trash, ...stack, ...cleaned.trash],
    lrig_trash: [...s.lrig_trash, ...cleaned.lrigTrash],
    actions_done: [...(s.actions_done ?? []), 'REMOVE'],
  };
}

// ─── アシストグロウ・レゾナ・ライズ（§5.6 `C-5`/`C-6`） ─────────────────

/**
 * いまできるアシストグロウを全部（左→右・候補順）。**使う価値で絞らない**（アーツの `listCpuArts` と同じ）。
 * 🆕2026-09-28（ユーザー指示「アシストグロウは実質アーツ＝扱いをアーツと同じに」）＝
 *   **使うかどうかはアーツと同じ規則で選ぶ側が決める**＝メインフェイズは探索（`applyCpuMoveSim` が【出】まで解く）、
 *   探索の外（アタックフェイズの窓・相手のアーツステップ・探索なし）は `cpuAssistGrow.ts`。
 *   旧（`S-37`）＝**候補の先頭を必ず使っていた**（メインでは作戦の指定が無ければ無条件）。
 */
export function listCpuAssistGrows(
  ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS' | 'ATTACK_ARTS_OP' = 'MAIN',
): Extract<CpuMove, { kind: 'assistGrow' }>[] {
  const s = ctx.actor;
  const isOwnerTurn = phase !== 'ATTACK_ARTS_OP';
  const pool = buildEnergyPayPool(s, { turnPhase: phase, isMyTurn: isOwnerTurn, effectsMap: ctx.effectsMap });
  const { isAffordable, wholeSubstitutes, extraColorOf } = basicAffordable(ctx, s, isOwnerTurn, phase);
  const out: Extract<CpuMove, { kind: 'assistGrow' }>[] = [];
  for (const side of ['l', 'r'] as const) {
    for (const card of listAssistGrowCandidates({ state: s, side, phase, isOwnerTurn, cardMap: ctx.cardMap })) {
      if (usedThisTurn(s, card.CardNum)) continue;
      // 🆕2026-09-28＝**作戦データの「使いどころ」はアーツと同じ読み方**（`listCpuArts`）＝
      //   `never` はどの窓にも出さない／`offense` は自分のターン（メイン＋アタック）だけ／`defense` は相手のターンだけ。
      //   ⚠「その窓で使う価値があるか」は列挙では決めない＝探索（メイン）か `cpuAssistGrow.ts` の選ぶ側が決める。
      const use = planCardUse(ctx.plan, card.CardNum);
      if (use === 'never') continue;
      if ((use === 'defense' && isOwnerTurn) || (use === 'offense' && !isOwnerTurn)) continue;
      // ⚠コインは `performAssistGrow` が払わない＝コインを要する札は選ばない（踏み倒さない）。
      if (parseCoinCost(card.GrowCost) > 0) continue;
      const costStr = applyGrowCostReduction(card.GrowCost,
        collectGrowCostReductions(s, ctx.opponent, isOwnerTurn, ctx.effectsMap, ctx.cardMap, card.CardNum));
      const costIndices = selectEnergyIndicesForCost({
        poolNums: energyPoolCardNums(pool), cards: ctx.allCards, costStr, isAffordable, wholeSubstitutes, extraColorOf,
        // アシストグロウはアーツと同じ扱い（ユーザー指示）＝センターの次のグロウ用エナを残す。
        reserve: ctx.reserveFor(s),
      });
      if (!costIndices) continue;
      out.push({ kind: 'assistGrow', card, side, costIndices, pool });
    }
  }
  return out;
}

/** CPU の召喚文脈の材料（人間の `handleSummonSigni` が memo 値で渡すものを、CPU の盤面から同じ式で作る）。 */
export function cpuSummonBudget(ctx: CpuMoveCtx, s: PlayerState, isActorTurn = true) {
  const centerCard = cardOf(ctx.cardMap, s.field.lrig.at(-1) ?? '');
  const fieldTotal = fieldLimitCost(s, ctx.cardMap);
  const blockedSelf = calcContinuousBlockedActions(s, ctx.opponent, isActorTurn, ctx.effectsMap, ctx.cardMap).forSelf;
  return {
    lrigLevel: parseInt(centerCard?.Level ?? '0') || 0,
    lrigLimit: computeEffectiveLrigLimit(s, ctx.opponent, ctx.cardMap, ctx.effectsMap, isActorTurn),
    fieldSigniTotal: fieldTotal,
    playColorlessBlocked: (s.blocked_actions ?? []).includes('PLAY_COLORLESS') || blockedSelf.has('PLAY_COLORLESS'),
  };
}

/**
 * いま出せるレゾナを全部（ルリグデッキ順）。⚠スペル解決待ち（`pending_spell`）は `listCpuMoves` 側で見る。
 * 🆕2027-01-02（`O-631`）＝**アタックフェイズの窓**（自分／相手のアーツステップ）でも出せる＝人間の `cardActions.ts` と同じ出現条件の時期。
 *   🔴旧＝`MAIN` 固定＝《アタックフェイズアイコン》だけのレゾナ（スプライド・プルートほか5枚）を CPU は一度も出せなかった。
 *   アタックフェイズでは**どの正面に立てるか**で得が変わる＝空いているゾーンを全部候補にする（選ぶのは先読み）。
 */
export function listCpuResonas(ctx: CpuMoveCtx, phase: CpuResonaPhase = 'MAIN'): Extract<CpuMove, { kind: 'resona' }>[] {
  const s = ctx.actor;
  const isActorTurn = phase !== 'ATTACK_ARTS_OP';
  const sc = cpuSummonBudget(ctx, s, isActorTurn);
  const centerClass = centerClassOf(ctx, s);
  const out: Extract<CpuMove, { kind: 'resona' }>[] = [];
  for (const id of s.lrig_deck) {
    const card = cardOf(ctx.cardMap, id);
    if (!card || !isResonaType(card.Type) || usedThisTurn(s, card.CardNum)) continue;
    // 限定条件＝人間のルリグデッキのカードアクションと同じ（レゾナは無視の宣言を見ない）。
    if (!meetsRestriction(card.Restriction, centerClass, false)) continue;
    const candidate = getResonaSummonCandidate(id, s, ctx.cardMap, ctx.effectsMap, phase === 'MAIN' ? 'MAIN' : 'ATTACK');
    if (!candidate) continue;
    const level = parseInt(card.Level ?? '0', 10) || 0;
    if (level > sc.lrigLevel) continue;
    const selection = pickCpuResonaSelection(s, candidate.payment, ctx.cardMap);
    if (!selection) continue;
    if (sc.fieldSigniTotal - paidFieldLevels(s, selection, ctx.cardMap) + signiLimitCost(card, level) > sc.lrigLimit) continue;
    // 支払いで空くゾーンを優先し、置けない理由があれば別の空きゾーンへ。
    const paidFieldCount = (selection.items ?? []).filter(i => i.zone === 'field' && i.index < 3).length;
    const zones = [...new Set([pickCpuResonaZone(s, selection), ...[0, 1, 2].filter(z => !(s.field.signi[z] ?? []).length)])]
      .filter((z): z is number => z !== null && !summonZoneBlock({ my: s, op: ctx.opponent, cardNum: id, zoneIndex: z, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, isActorTurn, paidFieldCount }));
    for (const zone of phase === 'MAIN' ? zones.slice(0, 1) : zones) out.push({ kind: 'resona', card, candidate, selection, zone, phase });
  }
  return out;
}

/** いまできるライズを全部（手札順・その中は配置先のゾーン順）。 */
export function listCpuRises(ctx: CpuMoveCtx): Extract<CpuMove, { kind: 'rise' }>[] {
  const s = ctx.actor;
  const sc = cpuSummonBudget(ctx, s);
  const centerClass = centerClassOf(ctx, s);
  const countLimit = computeFieldSigniLimit(s, ctx.opponent, ctx.effectsMap, getCardNum);
  const out: Extract<CpuMove, { kind: 'rise' }>[] = [];
  for (let handIndex = 0; handIndex < s.hand.length; handIndex++) {
    const card = cardOf(ctx.cardMap, s.hand[handIndex]);
    if (card?.Type !== 'シグニ' || usedThisTurn(s, card.CardNum)) continue;
    const req = getRiseRequirement(card.EffectText ?? '');
    if (!req) continue;
    // ⚠シグニのエナコストは `performSummonSigni` が払わない（人間 UI も払わない）＝コストのある札は選ばない。
    if (parseGrowCost(card.Cost).length > 0) continue;
    // 手札の「召喚」ボタンと同じ軸（レベル・限定条件・パワー封じ）→ 置き方は `planRiseSummon`。
    const override = declaredSigniOverride(s, card.CardName);
    const level = override.levelZero ? 0 : (parseInt(card.Level) || 0);
    if (level > sc.lrigLevel) continue;
    if (!meetsRestriction(card.Restriction, centerClass,
      hasIgnoreLrigRestriction(s, ctx.effectsMap, 'signi', card) || override.ignoreRestriction)) continue;
    const power = card.Power === '∞' ? Infinity : parseInt(card.Power ?? '', 10);
    if (isHandSigniPlayBlockedByPower(s, power)) continue;
    const plans = listRiseSummonPlans({
      my: s, req, limitCost: cardLimitCost(s, card), fieldSigniTotal: sc.fieldSigniTotal,
      lrigLimit: sc.lrigLimit, fieldSigniCountLimit: countLimit, cardMap: ctx.cardMap,
    });
    for (const plan of plans) if (!summonZoneBlock({ my: s, op: ctx.opponent, cardNum: s.hand[handIndex], zoneIndex: plan.zoneIndex, cardMap: ctx.cardMap,
      effectsMap: ctx.effectsMap, isActorTurn: true, isRise: true, riseOnField: req.base.kind === 'field' })) out.push({ kind: 'rise', card, handIndex, zone: plan.zoneIndex, selection: plan.selection });
  }
  return out;
}

// ─── 【起】・ピース・アーツ・スペル（各 picker の入力を1か所で組む） ───────────────

/** 場のシグニ【起】の入力（`pickCpuSigniActivated`／`listCpuSigniActivated` 共用）。 */
export function cpuSigniActivatedInput(
  ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS',
  /** 🆕2026-09-26＝`false`＝相手ターンの相手のアーツステップ（`phase` は `'ATTACK_ARTS'`）。 */
  isMyTurn = true,
): CpuSigniActivatedPickInput & { pool: EnergyPayEntry[] } {
  const s = ctx.actor;
  const pool = buildEnergyPayPool(s, { turnPhase: isMyTurn ? phase : 'ATTACK_ARTS_OP', isMyTurn, effectsMap: ctx.effectsMap });
  const { isAffordable, wholeSubstitutes } = basicAffordable(ctx, s, isMyTurn, isMyTurn ? phase : 'ATTACK_ARTS_OP');
  return {
    actor: s, opponent: ctx.opponent, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, cards: ctx.allCards,
    phase, isMyTurn, energyPoolNums: energyPoolCardNums(pool),
    energyReserve: ctx.reserveFor(s),
    alreadyActivated: s.cpu_activated_effect_ids_this_turn ?? [],
    effectivePowers: calcFieldPowers(s, ctx.opponent, isMyTurn, ctx.effectsMap, ctx.cardMap, phase),
    // 可否の権威は人間の支払いモーダルと同じ `canAffordGrowCost`。
    isAffordable, wholeSubstitutes, pool,
    // 🆕§5.7 `S-31` ②＝手札を捨てるコストの「どれを捨てるか」に効く（弱い札から・【ガード】と作戦の札は最後）。
    policy: ctx.policy,
    // 🆕§5.7 `S-31` ③＝「使わない」の指定。
    plan: ctx.plan,
  };
}

/** センタールリグ【起】の入力。 */
export function cpuLrigActivatedInput(
  ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS',
  /** 🆕2026-09-26＝`false`＝相手ターンの相手のアーツステップ（`phase` は `'ATTACK_ARTS'`）。 */
  isMyTurn = true,
): CpuLrigActivatedPickInput & { pool: EnergyPayEntry[] } {
  const s = ctx.actor;
  const pool = buildEnergyPayPool(s, { turnPhase: isMyTurn ? phase : 'ATTACK_ARTS_OP', isMyTurn, effectsMap: ctx.effectsMap });
  const powers = calcFieldPowers(s, ctx.opponent, isMyTurn, ctx.effectsMap, ctx.cardMap, phase);
  const { isAffordable, wholeSubstitutes } = basicAffordable(ctx, s, isMyTurn, isMyTurn ? phase : 'ATTACK_ARTS_OP');
  const blockedSelf = calcContinuousBlockedActions(s, ctx.opponent, isMyTurn, ctx.effectsMap, ctx.cardMap, powers).forSelf;
  return {
    actor: s, opponent: ctx.opponent, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, cards: ctx.allCards,
    phase, isMyTurn, energyPoolNums: energyPoolCardNums(pool), blockedSelf,
    energyReserve: ctx.reserveFor(s),
    alreadyActivated: s.cpu_activated_effect_ids_this_turn ?? [],
    effectivePowers: powers,
    isAffordable, wholeSubstitutes, pool,
    // 🆕§5.7 `S-31` ② 第2段＝手札を捨てる／エナから落とすコストの選び方に効く。
    policy: ctx.policy,
    // 🆕§5.7 `S-31` ③＝「使わない」の指定。
    plan: ctx.plan,
  };
}

/** キー／ピースの入力。 */
export function cpuKeyPieceInput(ctx: CpuMoveCtx, turnPhase: 'MAIN' | 'ATTACK_ARTS' | 'ATTACK_ARTS_OP'): CpuKeyPiecePickInput {
  const s = ctx.actor;
  const payer = buildArtsPayerCtx({
    // 🆕2026-09-26＝`ATTACK_ARTS_OP`＝相手ターンの相手のアーツステップ（ピースだけ）。
    actor: s, opponent: ctx.opponent, isActorTurn: turnPhase !== 'ATTACK_ARTS_OP',
    turnPhase, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
  });
  return {
    actor: s, opponent: ctx.opponent, cards: ctx.battleCards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
    payer, turnPhase, alreadyUsedNums: s.cpu_used_card_nums_this_turn ?? [],
    energyReserve: ctx.reserveFor(s),
    // 🆕§5.7 `S-31` ③＝「使わない」の指定。
    plan: ctx.plan,
    lookahead: ctx.lookahead,
    // 可否の権威は人間の `KeyUseModal` と同じ `isEnergyPaymentSelectionValid`（《無》の許可色を含む）。
    isAffordable: (selectedNums, costStr, card) => isEnergyPaymentSelectionValid({
      selectedEnergyNums: selectedNums, cards: ctx.battleCards, baseCost: costStr, ...payerAffordFields(payer, s),
      colorlessPayableColors: colorlessPayableColorsOf(card.CardNum, ctx.effectsMap),
    }),
  };
}

/** 場以外（トラッシュ／手札／エナ）の【起】の入力。`ATTACK_ARTS_OP`＝人間のターンの応答窓。 */
/**
 * 🆕**カットイン窓の材料**（§5.6 `C-10` 第2段・2026-09-22）＝**人間のスペル／ピースへの応答**。
 *
 * ⚠**窓は相手のターン**（`isMyTurn:false`）＝エナ支払い元 pool もその前提で組む。
 * 🔑**支払いの権威は `basicAffordable` の1本**（グロウ／【起】と同じ）＝
 *   ここで2つ目の支払い判定を書かない（golden `§5.3 O-342` がその口の数を見張っている）。
 */
export function cpuCutinInput(ctx: CpuMoveCtx, turnPhase: TurnPhase): {
  pool: EnergyPayEntry[];
  energyPoolNums: string[];
  cards: CardData[];
  isAffordable: (selectedNums: string[], costStr: string, card?: CardData) => boolean;
  energyReserve: CpuEnergyReserve | undefined;
  effectivePowers: Map<string, number>;
  lrigClass: string;
  /** 🆕§5.6 `C-13`＝レゾナのカットインを出せるかの枠（**`cpuSummonBudget` の1本**＝`listCpuResonas` と同じ数字）。 */
  resonaBudget: CpuResonaBudget;
  /** 🆕2026-12-04＝ルリグデッキのアーツの実効コスト（人間の `CutinModal` と同じ式）。 */
  artsCostOf: (card: CardData, extraColorless: number) => string;
} {
  const s = ctx.actor;
  const pool = buildEnergyPayPool(s, { turnPhase, isMyTurn: false, effectsMap: ctx.effectsMap });
  const { isAffordable: basicIsAffordable } = basicAffordable(ctx, s, false, turnPhase);
  const payerCIFields = payerAffordFields(buildArtsPayerCtx({ actor: s, opponent: ctx.opponent, isActorTurn: false, turnPhase, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap }), s);
  // 🆕2026-12-04＝札に《無》の許可色があれば人間の `CutinModal` と同じく見る（`WX16-006`）。
  const isAffordable = (selectedNums: string[], costStr: string, card?: CardData) => {
    const colorlessPayableColors = card ? colorlessPayableColorsOf(card.CardNum, ctx.effectsMap, cardOf(ctx.cardMap, s.field.lrig.at(-1) ?? '')?.Color) : undefined;
    if (colorlessPayableColors === undefined) return basicIsAffordable(selectedNums, costStr);
    return isEnergyPaymentSelectionValid({
      selectedEnergyNums: selectedNums, cards: ctx.allCards, baseCost: costStr, ...payerCIFields, colorlessPayableColors,
    });
  };
  const budget = cpuSummonBudget(ctx, s);
  const payerCI = buildArtsPayerCtx({ actor: s, opponent: ctx.opponent, isActorTurn: false, turnPhase, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap });
  return {
    artsCostOf: (card: CardData, extraColorless: number) => useCostOf({
      card, my: s, op: ctx.opponent, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, payer: payerCI,
      setCost: artsSetCostOf(card.CardNum, ctx.effectsMap, false), extraIncreases: extraColorless ? [{ color: '無', count: extraColorless }] : [],
    }),
    pool, energyPoolNums: energyPoolCardNums(pool), cards: ctx.allCards, isAffordable,
    energyReserve: ctx.reserveFor(s),
    effectivePowers: calcFieldPowers(s, ctx.opponent, false, ctx.effectsMap, ctx.cardMap, turnPhase),
    lrigClass: centerClassOf(ctx, s),
    resonaBudget: { lrigLevel: budget.lrigLevel, lrigLimit: budget.lrigLimit, fieldSigniTotal: budget.fieldSigniTotal },
  };
}

export function cpuOffFieldInput(ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS' | 'ATTACK_ARTS_OP'): CpuOffFieldPickInput & { pool: EnergyPayEntry[] } {
  const s = ctx.actor;
  const isCpuTurn = phase !== 'ATTACK_ARTS_OP';
  const pool = buildEnergyPayPool(s, { turnPhase: phase, isMyTurn: isCpuTurn, effectsMap: ctx.effectsMap });
  const { isAffordable, wholeSubstitutes } = basicAffordable(ctx, s, isCpuTurn, phase);
  return {
    actor: s, opponent: ctx.opponent, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, cards: ctx.allCards,
    phase, energyPool: pool,
    alreadyActivated: s.cpu_activated_effect_ids_this_turn ?? [],
    effectivePowers: calcFieldPowers(s, ctx.opponent, isCpuTurn, ctx.effectsMap, ctx.cardMap, phase),
    energyReserve: ctx.reserveFor(s),
    isAffordable, wholeSubstitutes,
    lookahead: isCpuTurn
      ? { ...ctx.lookahead, turnPhase: phase }
      : { ...ctx.lookahead, turnPhase: phase, isCpuTurn: false,
        powersOf: (c, o) => calcFieldPowers(c, o, false, ctx.effectsMap, ctx.cardMap, phase) },
    pool,
    // 🆕§5.7 `S-31` ③＝「使わない」の指定。
    plan: ctx.plan,
  };
}

/** アーツの入力（応答窓 `ATTACK_ARTS_OP` を含む）。 */
export function cpuArtsInput(ctx: CpuMoveCtx, turnPhase: TurnPhase): CpuArtsPickInput & { payer: ArtsPayerCtx } {
  const s = ctx.actor;
  const isActorTurn = turnPhase !== 'ATTACK_ARTS_OP';
  const payer = buildArtsPayerCtx({
    actor: s, opponent: ctx.opponent, isActorTurn,
    turnPhase, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
  });
  return {
    actor: s, opponent: ctx.opponent, cards: ctx.battleCards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
    payer, turnPhase, alreadyUsedNums: s.cpu_used_card_nums_this_turn ?? [],
    lookahead: isActorTurn ? { ...ctx.lookahead, turnPhase } : undefined,
    // 🆕2026-10-26＝相手ターンの応答窓の先読み（`defenseArtsLookahead`・既定0＝使わない）。
    defenseLookahead: isActorTurn ? undefined : { ...ctx.lookahead, turnPhase, isCpuTurn: false },
    energyReserve: ctx.reserveFor(s),
    // 🆕§5.7 `S-31` ③＝**札ごとの使いどころ**（守り／攻め／使わない）。⚠アーツだけが窓を2つ持つ。
    plan: ctx.plan,
    // 可否の権威は人間の支払いUIと同じ `canAffordWithExtraCost`。
    isAffordable: (selectedNums, costStr, card) => isEnergyPaymentSelectionValid({
      selectedEnergyNums: selectedNums, cards: ctx.battleCards, baseCost: costStr, ...payerAffordFields(payer, s),
      // 🆕2026-12-04＝《無》の許可色（人間の `ArtsModal` と同じ）。旧＝CPU だけ見ていなかった（`WX19-004`・`WX16-006`）。
      colorlessPayableColors: card ? colorlessPayableColorsOf(card.CardNum, ctx.effectsMap, cardOf(ctx.cardMap, s.field.lrig.at(-1) ?? '')?.Color) : undefined,
      wholeSubstitutes: payer.wholeEnergySubstitutes,
    }),
  };
}

/** メインフェイズのスペルの入力。 */
export function cpuSpellInput(ctx: CpuMoveCtx, pendingSpell: boolean): CpuMainSpellPickInput & { payer: ArtsPayerCtx } {
  const s = ctx.actor;
  const payer = buildArtsPayerCtx({
    actor: s, opponent: ctx.opponent, isActorTurn: true,
    turnPhase: 'MAIN', cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
  });
  return {
    actor: s, opponent: ctx.opponent, cards: ctx.battleCards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
    payer, turnPhase: 'MAIN', pendingSpell,
    alreadyUsedNums: s.cpu_used_card_nums_this_turn ?? [],
    lookahead: ctx.lookahead,
    energyReserve: ctx.reserveFor(s),
    // 🆕§5.7 `S-31` ③＝「使わない」の指定。
    plan: ctx.plan,
    isAffordable: (selectedNums, costStr) => isEnergyPaymentSelectionValid({
      selectedEnergyNums: selectedNums, cards: ctx.battleCards, baseCost: costStr, ...payerAffordFields(payer, s),
    }),
  };
}

/** 【起】3種（場のシグニ／センタールリグ／場以外）をまとめて列挙する（窓は `MAIN` と `ATTACK_ARTS`）。 */
export function listCpuActivateMoves(ctx: CpuMoveCtx, phase: 'MAIN' | 'ATTACK_ARTS'): CpuMove[] {
  const signiIn = cpuSigniActivatedInput(ctx, phase);
  const lrigIn = cpuLrigActivatedInput(ctx, phase);
  const offIn = cpuOffFieldInput(ctx, phase);
  return [
    ...listCpuSigniActivated(signiIn).map(choice => ({ kind: 'activate' as const, choice, pool: signiIn.pool, phase })),
    ...listCpuLrigActivated(lrigIn).map(choice => ({ kind: 'lrigActivate' as const, choice, pool: lrigIn.pool, phase })),
    ...(policyOf(ctx).costSim > 0 ? listCpuKeyActivated({ ...lrigIn, turnPhase: phase }).map(choice => ({ kind: 'keyActivate' as const, choice, pool: lrigIn.pool, phase })) : []),
    ...listCpuOffFieldActivated(offIn).map(choice => ({ kind: 'offFieldActivate' as const, choice, pool: offIn.pool, phase })),
  ];
}

// ─── 全体 ─────────────────────────────────────────────────────

/**
 * **その盤面・そのフェイズで CPU が取れる手を全部**並べる（CPU 自身のターンの `ENERGY`／`GROW`／`MAIN`／`ATTACK_ARTS`）。
 *
 * 並びは `cpuTurnAction` の優先順（`CPU_MOVE_PRIORITY`）＝種類の中は各列挙の順。
 * ⚠**アタック（`ATTACK_SIGNI`／`ATTACK_LRIG`）は含めない**＝`S-17` の範囲。
 * ⚠`MAIN` は `cpuTurnAction` と同じく、スペル解決待ち（`pendingSpell`）の間はレゾナ・ピース・スペルを出さない。
 */
/**
 * 🆕§5.7 `S-17` 第1段＝**この盤面でアタックできるシグニ**（ゾーン昇順）。
 *
 * 🔴**可否は `canSigniAttack` の1本だけ**＝アタック禁止・コスト不足・パワー上限・ダウン・
 *   **強制アタックの順序規則**（`FORCED_ATTACK_ORDER`）が全部ここで効く。**列挙側で足さない。**
 * ⚠**「撃たない」は列挙では表さない**（手が無い＝空配列）＝撃つ／撃たないの判断は「選ぶ」側（`S-17` 第2段）。
 */
function listCpuSigniAttacks(ctx: CpuMoveCtx, turnPhase: TurnPhase): CpuMove[] {
  const gateBase = {
    attacker: ctx.actor, defender: ctx.opponent,
    effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, turnPhase,
  };
  const forced = collectForcedAttackZones(gateBase);
  return ctx.actor.field.signi.flatMap((stack, zone) => {
    const id = (stack ?? []).at(-1);
    if (!id) return [];
    if (!canSigniAttack({ ...gateBase, attackerNum: id })) return [];
    return [{ kind: 'signiAttack' as const, zone, id, forced: forced.includes(zone) }];
  });
}

export function listCpuMoves(ctx: CpuMoveCtx, phase: TurnPhase, opts: { pendingSpell: boolean }): CpuMove[] {
  const s = ctx.actor;
  const blockedSelf = calcContinuousBlockedActions(s, ctx.opponent, true, ctx.effectsMap, ctx.cardMap).forSelf;
  if (phase === 'ENERGY') {
    const used = s.actions_done?.includes('ENERGY') ?? false;
    const blocked = (s.blocked_actions?.includes('ENERGY') ?? false) || isPhaseSkipped('ENERGY', s, blockedSelf);
    return used || blocked ? [] : listCpuEnergyCharges(s);
  }
  if (phase === 'GROW') return canGrowNow(s, blockedSelf) ? listCpuGrows(ctx) : [];
  if (phase === 'MAIN') {
    if (isPhaseSkipped('MAIN', s, blockedSelf)) return [];
    const spellIn = cpuSpellInput(ctx, opts.pendingSpell);
    const artsIn = cpuArtsInput(ctx, 'MAIN');
    const pieceIn = cpuKeyPieceInput(ctx, 'MAIN');
    return [
      ...listCpuDeploys(ctx),
      ...listCpuRemoves(ctx, blockedSelf),
      ...listCpuAssistGrows(ctx),
      ...(opts.pendingSpell ? [] : listCpuResonas(ctx)),
      ...listCpuRises(ctx),
      ...(opts.pendingSpell ? [] : listCpuKeyPieces(pieceIn).map(choice => ({ kind: 'piece' as const, choice, pool: pieceIn.payer.energyPayPool }))),
      ...listCpuActivateMoves(ctx, 'MAIN'),
      ...listCpuArts(artsIn, true).map(choice => ({ kind: 'arts' as const, choice, pool: artsIn.payer.energyPayPool, turnPhase: 'MAIN' as TurnPhase })),
      ...listCpuMainSpells(spellIn).map(choice => ({ kind: 'spell' as const, choice, pool: spellIn.payer.energyPayPool })),
    ];
  }
  // 🆕§5.7 `S-17` 第1段＝**アタックの列挙**。
  //   ⚠`ATTACK_SIGNI` の順序規則（強制対象が先）は **`canSigniAttack` の中**で効く（ここに写経しない）＝
  //     強制対象が残っている間、他のゾーンは `FORCED_ATTACK_ORDER` で**そもそも候補に出ない**。
  if (phase === 'ATTACK_SIGNI') return listCpuSigniAttacks(ctx, phase);
  if (phase === 'ATTACK_LRIG') return centerLrigAttackBlock(s) === null ? [{ kind: 'lrigAttack' }] : [];
  if (phase === 'ATTACK_ARTS') {
    const artsIn = cpuArtsInput(ctx, 'ATTACK_ARTS');
    const pieceIn = cpuKeyPieceInput(ctx, 'ATTACK_ARTS');
    return [
      ...listCpuArts(artsIn, true).map(choice => ({ kind: 'arts' as const, choice, pool: artsIn.payer.energyPayPool, turnPhase: 'ATTACK_ARTS' as TurnPhase })),
      ...(opts.pendingSpell ? [] : listCpuKeyPieces(pieceIn).map(choice => ({ kind: 'piece' as const, choice, pool: pieceIn.payer.energyPayPool }))),
      ...listCpuActivateMoves(ctx, 'ATTACK_ARTS'),
      ...(opts.pendingSpell ? [] : listCpuResonas(ctx, 'ATTACK_ARTS')),
    ];
  }
  return [];
}

/** `cpuTurnAction` の優先順（フェイズごと）。探索が並べ替えを検討する前の「いまの順」。 */
export const CPU_MOVE_PRIORITY: Readonly<Partial<Record<TurnPhase, readonly CpuMoveKind[]>>> = {
  ENERGY: ['energy'],
  GROW: ['grow'],
  MAIN: ['deploy', 'remove', 'assistGrow', 'resona', 'rise', 'piece', 'activate', 'lrigActivate', 'keyActivate', 'offFieldActivate', 'arts', 'spell'],
  ATTACK_ARTS: ['arts', 'piece', 'activate', 'lrigActivate', 'keyActivate', 'offFieldActivate', 'resona'],
  ATTACK_SIGNI: ['signiAttack'],
  ATTACK_LRIG: ['lrigAttack'],
};

// ─── 探索用の1手適用（§5.7 `S-16`）────────────────────────────────

/** 1手を適用した結果の盤面（探索用＝**engine だけ**・本番の `perform*` は通らない）。 */
export interface CpuSimBoard {
  cpu: PlayerState;
  opp: PlayerState;
  /**
   * 🆕§5.7 `S-17` 第3段＝**この1手で背負った期待損**（パワー換算・省略＝0）。
   *
   * 🔑**なぜ盤面ではなく別の口なのか**＝ライフバースト・ガードは**確率**で効くので、
   *   盤面（ライフ何枚・手札何枚）という**離散の形では表せない**（「0.49枚割れた」は書けない）。
   *   ⇒ **点数から引く期待値のチャンネル**を1本だけ足した（`cpuSearch` が `evaluateBoard` から差し引く）。
   * ⚠**増分**＝手順に沿って累積するのは `cpuSearch` 側（ここは「その1手ぶん」だけ返す）。
   * ⚠**`evaluateBoard` と同じ尺度**（パワー換算）＝別の単位を混ぜない。
   */
  risk?: number;
  /** 🆕2026-12-29＝このアタックが、ライフ0の相手に通った（＝勝ち・`cpuLethal.ts`）。 */
  won?: boolean;
}

/**
 * 🆕§5.7 `S-16`＝**探索用の1手適用**（`applyCpuMove` の探索側の実装）。
 *
 * 🔴**本番用（`cpuTurnAction` の `perform*`）とは別実装**＝**列挙は1本のまま**（`listCpuMoves`）で、
 *   ここは「engine だけで**近似的に**進めて、次の候補を出し直せる盤面を作る」ことだけを担う。
 * ■ できること＝支払い（エナ・シグニのコスト）を写し、**使用済みの印**（`cpu_used_card_nums_this_turn` /
 *   `cpu_activated_effect_ids_this_turn`）を刻み、効果を `simulateEffect` で解決する。
 *   ⇒ **同じ手を2回選ばない**・**ドローで増えた選択肢が次の列挙に入る**（`S-16` のビーム探索の前提）。
 * ■ 🔴**近似（`S-4` から引き継ぐ限界）**＝誘発の連鎖・スタック・相手の応答は解かない。
 *   ⇒ 探索の評価は**近似**で、実際に打つのは本番の `perform*`（そちらが正）。
 * ■ 🔴**まだ適用できない手は `null` を返す**（`piece`）＝
 *   engine だけで置き換えるには実行関数（`performAssistGrow`／`performSummonSigni`／`performKeyPiece`）の
 *   盤面操作を写す必要があり、**写経すると本番とズレる**（§5.6.3）。**探索はこれらを候補から外し、従来の優先順に委ねる。**
 *   ⚠**「適用できない」を「弱い手」と混同しない**＝点数0で並べるのではなく、探索の外に置く。
 */
/**
 * 🆕§5.7 `S-21`＝**探索用の「エナ以外の宣言コスト」の支払い**（2026-09-20）。
 *
 * 🔴**何が壊れていたか**＝`applyCpuMoveSim` の【起】は**エナしか払っていなかった**。
 *   実測（live JSON 全数）＝`ACTIVATED` 2,632効果のうち **569効果がエナ以外のコストを持つ**
 *   （`down_self` 284 / `coin` 130 / `trash_self` 74 / `trash_key` 46 / `fieldDown` 15 / `lrigDown` 13 /
 *     `discardAll` 6 / `energyTrashAll` 5 / `acceTrash` 3 / `bounceSelf` 1 / `fieldExileSelf` 1）。
 *   ⇒ **探索はそれらを「タダ」と見ていた**＝`trash_self` なら**シグニを残したまま効果だけ得る**、
 *   `discardAll` なら**手札を捨てずに効果だけ得る**と採点していた。
 * 🔑**これが `S-21`（行動する／しない）の半分**＝**コストを数えない目的関数は「行動は安い」と言い続ける**。
 * 🔴**実行関数の写経ではない**（§5.6.3）＝ルリグのダウンは既存の純関数
 *   （`payLrigDownCost` / `payLrigDownSelfCost`＝人間の支払いと同じ本体）を呼ぶ。
 * ⚠**allowlist＝払い方を知らないキーが1つでもあれば `null`**（＝探索の外へ出す）。
 *   **denylist にしない**＝してしまうと新しいコスト語彙が増えたときに**黙って踏み倒す**側へ倒れる。
 * ⚠ここは**探索の近似のみ**＝本番の支払いは `perform*`（そちらが正）。離場の誘発は解かない。
 */
/**
 * 🆕2026-12-14＝**この手は探索の先読みで解けない**（`applyCpuMoveSim` が null）。探索が比べたあと、貪欲な経路が
 *   「探索の外の手」だけを使うための判定（実行は人間と同じ `perform*`＝この関数の盤面は捨てる）。
 */
export function cpuMoveUnsearchable(ctx: CpuMoveCtx, move: CpuMove): boolean {
  return applyCpuMoveSim(ctx, move) === null;
}

export const CPU_SIM_PAYABLE_COST_KEYS: ReadonlySet<string> = new Set([
  // エナ側＝呼び出し元が `payEnergy` で既に払っている（ここでは何もしない）。
  'energy', 'none', 'costScaling', 'costReplacement',
  // 盤面側＝下の `payCpuSelfCostSim` が写す。
  'coin', 'down_self', 'lrigDown', 'fieldDown', 'trash_self', 'trash_key', 'discardAll', 'energyTrashAll',
  // 🆕§5.7 `S-31` ②＝手札を捨てるコスト。🔴**探索にも同じ札を払わせる**
  //   （払わないと探索には「タダで撃てる【起】」に見えて過大評価になる＝`S-21` で踏んだ穴と同型）。
  'discard', 'discardFilter', 'handDiscardSigni',
  // 🆕§5.7 `S-31` ② 第2段＝エナ・場から払うコスト（🔴払わせないと探索には「タダ」に見える）。
  'energyTrash', 'fieldTrash',
  // 🆕§5.7 `S-31` ② 第3段＝自分の盤面・デッキから払うコスト。
  //   🔑「払い方を知らないなら探索に入れない」＝タダで撃てると誤って採点するより安全側（残りのキーは下の `CPU_SIM_EXTRA_COST_KEYS`）。
  'underSelfTrash', 'charmTrash', 'selfPowerDown', 'deckTrash',
  // 🆕§5.7 `S-31` ② 第4段＝この回に支払いを新設したキー（下の `payCpuSelfCostSim` が写す）。
  'selfToDeckBottom', 'chargeCounterRemove', 'trashArtsFromLrigDeck',
  // 🆕§5.7 `S-31` ② 第6段＝手札から払う残りのキー（**支払いの形は `discard` と同じ**＝本番が選んだ index を落とす）。
  //   ⚠**`handBottomDeck` は行き先がデッキの一番下**だが、探索の採点は「手札から減った」ことだけを見るので
  //     同じ扱いで足りる（デッキの順序は近似の外）。
  'discardGroups', 'discardVariable', 'discardUpTo', 'handBottomDeck',
  // 🆕2026-12-14（バグ報告 96576c82／fcfe38b9）＝エクシード（ルリグの下のカードをルリグトラッシュへ）。
  //   🔴旧＝載せていなかったので `WX13-002`（ハナレ）の【起】が探索の外＝場が埋まっていても貪欲に撃っていた。
  //   支払いはシグニの【起】の CPU 経路と同じ `autoExceedIndices`（色指定 → 下から）＋`paySelectedExceed`。
  'exceed', 'exceedColors', 'exceedThisLrigOnly',
  // 🆕2026-12-29（報告 cba1c0ec の隣）＝【トラップ】を手札に加えるコスト（`WX21-003`）。場の【トラップ】に点が付いた＝払う損も数えられる。
  'trapToHand',
]);

/**
 * 🆕2026-12-29（CP-37 の残り）＝**残りのコストも本番と同じ支払い関数で払って先読みする**（`costSim`・0＝従来＝探索の外）。
 * 🔴旧＝相手の【ウィルス】を取り除く・トラッシュから除外する・【アクセ】を外すなど約30効果は撃つ前後を比べず、
 *   メインフェイズでは探索がある限り一度も撃たない／アタックフェイズでは決まった順で必ず撃つ、のどちらかだった。
 * ⚠`costSubstitute`・`nonColorlessPayOnly` はエナの払い方の宣言＝CPU は素のコストを払う（ここでは何もしない）。
 */
export const CPU_SIM_EXTRA_COST_KEYS: ReadonlySet<string> = new Set([
  'removeOppVirus', 'trashExile', 'acceTrash', 'underAnySigniTrash', 'beat_signi', 'fieldTrashGroups', 'fieldToLrigTrash',
  'fieldBanish', 'fieldToDeckTop', 'bounceSelf', 'fieldExileSelf', 'multiZoneExile', 'charmTrashVariable', 'charmTrashSelf',
  'deckTrashFromBottom', 'collab', 'exileLrigFromLrigDeck', 'energyTrashColorAll', 'life_crash', 'lifeTrash', 'attachedOrUnderTrash',
  'costSubstitute', 'nonColorlessPayOnly',
]);

/** `payCpuSelfCostSim` に渡す、エナの支払いと相手の盤面（`opp` は支払いで書き換わる）。渡さない＝従来の近似。 */
interface CostSimExt {
  opp: PlayerState;
  effect: CardEffect;
  pool: readonly EnergyPayEntry[];
  costIndices: ReadonlySet<number>;
  coinCost: number;
  turnPhase: TurnPhase;
  powers?: Map<string, number>;
  trashExileIndices?: ReadonlySet<number>;
  charmTrashVarCount?: number;
}

/**
 * 【起】の「エナ以外」を探索用の盤面へ写す（払えなければ `null`）。
 * @param zoneIndex 場のシグニの【起】ならそのゾーン、ルリグの【起】なら `null`。
 */
function payCpuSelfCostSim(
  cost: CardEffect['cost'], s: PlayerState, zoneIndex: number | null, cardMap: Map<string, CardData>,
  sourceCardNum: string,
  /** 🆕§5.7 `S-31` ②＝手札を捨てるコストで実際に払う index（本番と同じ選択を渡す）。 */
  handDiscardIndices?: Set<number>,
  /** 🆕§5.7 `S-31` ② 第2段＝エナから落とす index／場からトラッシュするゾーン（本番と同じ選択）。 */
  energyTrashIndices?: Set<number>,
  fieldTrashZones?: Set<number>,
  /** 🆕§5.7 `S-31` ② 第3段＝効果元の下から落とすカード（本番と同じ選択）。 */
  underTrashKeys?: Set<string>,
  /** 🆕§5.7 `S-31` ② 第4段＝ルリグデッキから徴収するアーツ（本番と同じ選択）。 */
  trashArtsNums?: string[],
  /** 🆕2026-12-24＝発生源のルリグの個体（アシストルリグの【起】《ダウン》はそのアシストをダウンする）。 */
  lrigSource?: string,
  /** 🆕2026-12-25＝`fieldDown` でダウンするシグニ（`cpuFieldDownPicks`＝本番と同じ選択）。 */
  fieldDownPicks?: readonly string[],
  /** 🆕2026-12-29＝`trapToHand` で戻す【トラップ】（`cpuTrapToHandPicks`＝本番と同じ選択）。 */
  trapPicks?: readonly string[],
  /** 🆕2026-12-29＝エナの支払い・相手の盤面・残りのコスト（`costSim`）。渡すとエナもここで払う（呼び出し元は払わない）。 */
  ext?: CostSimExt,
): PlayerState | null {
  if (!cost) {
    if (!ext) return s;
    const plain = planEnergyPayment(s, ext.pool, ext.costIndices);
    return plain.applyTo({ ...s, trash: [...s.trash, ...plain.paidNums] });
  }
  for (const k of Object.keys(cost)) {
    if ((cost as Record<string, unknown>)[k] === undefined) continue;
    if (!CPU_SIM_PAYABLE_COST_KEYS.has(k) && !(ext && CPU_SIM_EXTRA_COST_KEYS.has(k))) return null;   // ⚠allowlist＝知らないコストは探索の外へ
  }
  let out = s;
  /** コストでトラッシュへ送った札（`last_cost_trashed_cards`＝「この方法で〜をトラッシュに置いた場合」）。 */
  const costTrashed: string[] = [];
  if (ext) {
    // トラッシュの添字は支払う前のもの＝最初に除外する。
    if (cost.trashExile?.self) out = { ...out, trash: out.trash.filter(n => n !== sourceCardNum), excluded: [...(out.excluded ?? []), sourceCardNum] };
    else if (cost.trashExile) {
      const ex = ext.trashExileIndices ?? new Set<number>();
      if (ex.size < (cost.trashExile.count ?? 1)) return null;
      out = { ...out, trash: out.trash.filter((_, i) => !ex.has(i)), excluded: [...(out.excluded ?? []), ...[...ex].map(i => s.trash[i])] };
    }
    // エナは添字がずれないよう、色のコストと「エナゾーンから〜をトラッシュ」を一度に払う（本番と同じ）。
    if (cost.energyTrash && (energyTrashIndices?.size ?? 0) < (cost.energyTrash.count ?? 0)) return null;
    const plan = planEnergyPayment(out, ext.pool, ext.costIndices, energyTrashIndices);
    const paidEnergy = [...plan.paidNums, ...plan.extraEnergyNums];
    out = plan.applyTo({ ...out, trash: [...out.trash, ...paidEnergy], last_cost_energy_trash_count: energyTrashIndices?.size ?? 0 });
    costTrashed.push(...paidEnergy);
    if (cost.energyTrashColorAll) {
      const color = cost.energyTrashColorAll;
      const gone = out.energy.filter(n => cardOf(cardMap, n)?.Color?.includes(color));
      out = { ...out, energy: out.energy.filter(n => !gone.includes(n)), trash: [...out.trash, ...gone], last_energy_trash_color_count: gone.length };
      costTrashed.push(...gone);
    }
  }
  // 🆕§5.7 `S-31` ②＝手札を捨てるコスト（**本番が選んだ index をそのまま払う**）。
  if (cost.discard !== undefined || cost.handDiscardSigni !== undefined
    || cost.discardGroups !== undefined || cost.discardVariable !== undefined
    || cost.discardUpTo !== undefined || cost.handBottomDeck !== undefined) {
    // 🆕§5.7 `S-31` ② 第6段＝**本番が選んだ枚数をそのまま払う**（可変枚数・グループ指定・デッキの下送りも同じ）。
    const need = (cost.discard ?? 0) + (cost.handDiscardSigni?.count ?? 0)
      + (cost.handBottomDeck ?? 0) + (cost.discardVariable?.min ?? 0)
      + (cost.discardGroups?.reduce((sum, g) => sum + g.count, 0) ?? 0);
    const idx = [...(handDiscardIndices ?? [])];
    if (idx.length < need) return null;   // ⚠選べていないなら探索の外（タダで撃たせない）
    const drop = new Set(idx);
    const gone = idx.map(i => out.hand[i]).filter((n): n is string => !!n);
    const toBottom = !!ext && cost.handBottomDeck !== undefined;
    if (!toBottom) costTrashed.push(...gone);
    const first = ext && !toBottom && gone[0] ? cardOf(cardMap, gone[0]) : undefined;
    const firstLv = parseInt(first?.Level ?? '', 10);
    out = {
      ...out,
      hand: out.hand.filter((_, i) => !drop.has(i)),
      ...(toBottom ? { deck: [...out.deck, ...gone] } : { trash: [...out.trash, ...gone] }),
      ...(ext && !toBottom ? handDiscardHistoryRecord(out, gone) : {}),
      ...(first ? { last_discarded_signi_power: parseInt(first.Power ?? '0', 10) || undefined,
        ...(isNaN(firstLv) ? {} : { last_discarded_signi_level: firstLv }), last_discarded_signi_class: first.CardClass ?? out.last_discarded_signi_class } : {}),
      // 🔴2026-12-27＝捨てた枚数とレベルの合計も本番（`performSigniActivated`）と同じに書く＝旧は書かず、
      //   「捨てたシグニのレベルの合計と同じレベルの相手のシグニ」を対象に取る【起】（`WDK13-011`）がいつも空振りに見えていた。
      ...(cost.handBottomDeck === undefined && idx.length > 0
        ? { ...activatedDiscardCostRecord(idx.length, 0, 0, 0), last_activated_discard_level_sum: discardLevelSumOf(out.hand, idx, cardMap) } : {}),
    };
  }
  if (cost.trapToHand !== undefined) {
    const trapPaid = payTrapToHandCost(out, cost.trapToHand, trapPicks);
    if (!trapPaid) return null;
    out = trapPaid.state;
  }
  // 🆕2026-12-14＝エクシード（色指定 → 下から＝本番の CPU 経路と同じ選び方）。
  if (cost.exceed !== undefined && cost.exceed > 0) {
    const idx = autoExceedIndices(out, cost.exceed, cost.exceedColors, cardMap, cost.exceedThisLrigOnly);
    const exPaid = idx ? paySelectedExceed(out, cost.exceed, idx, cost.exceedColors, cardMap, cost.exceedThisLrigOnly) : null;
    if (!exPaid) return null;
    out = exPaid;
  }
  // 🆕§5.7 `S-31` ② 第2段＝エナから落とすコスト（**本番が選んだ index をそのまま払う**）。
  if (cost.energyTrash !== undefined && !ext) {
    const idx = [...(energyTrashIndices ?? [])];
    if (idx.length < (cost.energyTrash.count ?? 0)) return null;
    const drop = new Set(idx);
    out = {
      ...out,
      energy: out.energy.filter((_, i) => !drop.has(i)),
      trash: [...out.trash, ...idx.map(i => out.energy[i]).filter((n): n is string => !!n)],
    };
  }
  // 🆕§5.7 `S-31` ② 第2段＝場からトラッシュするコスト。
  if (ext && (cost.fieldTrash || cost.fieldTrashGroups || cost.fieldToLrigTrash)) {
    const zones = [...(fieldTrashZones ?? [])];
    const need = cost.fieldTrashGroups?.reduce((n, g) => n + g.count, 0) ?? cost.fieldToLrigTrash?.count
      ?? (cost.fieldTrash?.upToCount ? 0 : cost.fieldTrash?.count ?? 0);
    if (zones.length < need || zones.some(zi => !out.field.signi[zi]?.length)) return null;
    const before = out.last_cost_trashed_cards;
    out = payFieldTrashCost({ state: out, zones, cost, cardMap, effectivePowers: ext.powers }).state;
    if (out.last_cost_trashed_cards !== before) costTrashed.push(...(out.last_cost_trashed_cards ?? []).filter(n => !(before ?? []).includes(n)));
  } else if (cost.fieldTrash !== undefined) {
    const zones = [...(fieldTrashZones ?? [])];
    if (zones.length < (cost.fieldTrash.upToCount ? 0 : (cost.fieldTrash.count ?? 0))) return null;
    let cur = out;
    for (const zi of zones) {
      const top = cur.field.signi[zi]?.at(-1);
      if (!top) return null;
      cur = removeFromField(top, cur);
      cur = { ...cur, trash: [...cur.trash, top] };
    }
    out = cur;
  }
  // 🆕§5.7 `S-31` ② 第3段＝効果元の下から落とすコスト（**本番が選んだキーをそのまま払う**）。
  //   ⚠支払いは人間・CPU と同じ `payUnderSelfTrash`（写経しない）＝ゾーンは効果元のスタック。
  if (cost.underSelfTrash !== undefined) {
    if (zoneIndex === null) return null;
    const paidUnder = payUnderSelfTrash(
      out, zoneIndex, underTrashKeys ?? new Set(), cost.underSelfTrash.count, cardMap,
      cost.underSelfTrash.filter, cost.underSelfTrash.selectionConstraint);
    if (!paidUnder) return null;
    out = paidUnder.state;
    costTrashed.push(...paidUnder.moved);
  }
  // 🆕§5.7 `S-31` ② 第3段＝チャームをトラッシュするコスト（**支払い側と同じ軸**＝先頭ゾーンから自動）。
  if (cost.charmTrash !== undefined && cost.charmTrash > 0) {
    const charms = [...(out.field.signi_charms ?? [null, null, null])];
    const moved: string[] = [];
    for (let zi = 0; zi < charms.length && moved.length < cost.charmTrash; zi++) {
      if (charms[zi] && (!cost.charmTrashSelf || out.field.signi[zi]?.at(-1) === sourceCardNum)) { moved.push(charms[zi]!); charms[zi] = null; }
    }
    if (moved.length < cost.charmTrash) return null;
    out = { ...out, field: { ...out.field, signi_charms: charms }, trash: [...out.trash, ...moved] };
  }
  // 🆕§5.7 `S-31` ② 第3段＝効果元のパワーを下げる自傷コスト（ターン終了時まで）。
  if (cost.selfPowerDown !== undefined) {
    out = { ...out, temp_power_mods: [...(out.temp_power_mods ?? []),
      { cardNum: sourceCardNum, delta: -cost.selfPowerDown, srcCardNum: sourceCardNum }] };
  }
  // 🆕§5.7 `S-31` ② 第3段＝デッキの上から落とすコスト（**支払いは本番と同じ funnel**）。
  if (cost.deckTrash !== undefined) {
    const deckPay = payDeckTrashCost(out, cost.deckTrash, cost.deckTrashFromBottom);
    if (!deckPay) return null;
    out = deckPay.state;
  }
  // 🆕§5.7 `S-31` ② 第4段＝効果元を場からデッキの一番下へ（`trash_self` と行き先だけが違う）。
  if (cost.selfToDeckBottom) {
    if (!out.field.signi.some(stack => stack?.at(-1) === sourceCardNum)) return null;
    const afterD = removeFromField(sourceCardNum, out);
    out = { ...afterD, deck: [...afterD.deck, sourceCardNum] };
  }
  // 🆕§5.7 `S-31` ② 第4段＝効果元の上のカウンター（【貯菌】）をN個取り除く。
  if (cost.chargeCounterRemove !== undefined) {
    if (zoneIndex === null) return null;
    const chokkinSim = [...(out.field.signi_chokkin ?? [0, 0, 0])];
    if ((chokkinSim[zoneIndex] ?? 0) < cost.chargeCounterRemove) return null;
    chokkinSim[zoneIndex] -= cost.chargeCounterRemove;
    out = { ...out, field: { ...out.field, signi_chokkin: chokkinSim } };
  }
  // 🆕§5.7 `S-31` ② 第4段＝ルリグデッキのアーツ徴収（**本番が選んだ札をそのまま払う**）。
  if (cost.trashArtsFromLrigDeck !== undefined) {
    const nums = (trashArtsNums ?? []).filter(n => out.lrig_deck.includes(n));
    if (nums.length < cost.trashArtsFromLrigDeck.count) return null;
    out = {
      ...out,
      lrig_deck: out.lrig_deck.filter(n => !nums.includes(n)),
      lrig_trash: [...out.lrig_trash, ...nums],
    };
  }
  const coin = ext?.coinCost ?? cost.coin;
  if (coin !== undefined && coin > 0) {
    if ((out.coins ?? 0) < coin) return null;
    // ⚠**`coins_paid_this_turn` も必ず加算する**＝`COINS_PAID_THIS_TURN` 条件がこれを読む
    //   （golden `task12(cxvi)` が「払ったのに累計へ加算しない経路」を全数で見張っている）。
    out = { ...out, coins: (out.coins ?? 0) - coin, coins_paid_this_turn: (out.coins_paid_this_turn ?? 0) + coin };
  }
  if (cost.down_self) {
    if (zoneIndex === null) {
      const paid = payLrigDownSelfCost(out, lrigSource);
      if (!paid) return null;
      out = paid;
    } else if (zoneIndex === CHEER_ZONE) {
      // 🆕§5.3 `O-538`＝チアゾーンのシグニの down_self。
      if (out.field.cheer_down) return null;
      out = { ...out, field: { ...out.field, cheer_down: true } };
    } else {
      // ⚠既にダウンしていれば払えない（`performSigniActivated` と同じ多重発動防止）。
      if (out.field.signi_down?.[zoneIndex]) return null;
      const down = [...(out.field.signi_down ?? [false, false, false])];
      down[zoneIndex] = true;
      out = { ...out, field: { ...out.field, signi_down: down } };
    }
  }
  if (cost.lrigDown) {
    const paid = payLrigDownCost(out, cost.lrigDown, cardMap);
    if (!paid) return null;
    out = paid.state;
  }
  if (cost.fieldDown) {
    // 2026-12-25＝本番と同じ支払い（旧＝絞り込みを見ない近似）。
    const fdPaid = payFieldDownCost(out, cost.fieldDown, cardMap, zoneIndex === null ? undefined : out.field.signi[zoneIndex]?.at(-1), fieldDownPicks);
    if (!fdPaid) return null;
    out = fdPaid;
  }
  if (cost.trash_self) {
    if (zoneIndex === null) return null;
    const stack = out.field.signi[zoneIndex] ?? [];
    if (stack.length === 0) return null;
    const signi = [...out.field.signi] as (string[] | null)[];
    signi[zoneIndex] = null;
    const down = [...(out.field.signi_down ?? [false, false, false])];
    down[zoneIndex] = false;
    // 🆕2026-12-29＝離れるときの後始末（下のカード・【チャーム】・【アクセ】）は本番と同じ `removeFromField`。
    if (ext) {
      const selfLv = parseInt(cardOf(cardMap, sourceCardNum)?.Level ?? '', 10);
      const left = removeFromField(sourceCardNum, out);
      out = { ...left, trash: [...left.trash, sourceCardNum], last_field_trash_level: isNaN(selfLv) ? out.last_field_trash_level : selfLv };
      costTrashed.push(sourceCardNum);
    } else out = { ...out, trash: [...out.trash, ...stack], field: { ...out.field, signi, signi_down: down } };
  }
  if (cost.trash_key) {
    // 🔴**果を見分けるのは共有の純関数**（`removeKeyToLrigTrash`）＝`key_piece` を無条件に `null` にすると
    //   増設枠のキーを払ったときに**メイン枠のキーが消滅**する（§5.6 `C-9` `R-46` の旧実装の穴）。
    const k = removeKeyToLrigTrash(out.field, [...out.lrig_trash], sourceCardNum);
    if (!k.removed) return null;   // ⚠見つからなければ探索の外へ（fail-closed）
    out = { ...out, field: k.field, lrig_trash: k.lrigTrash };
  }
  const allHand = cost.discardAll ? out.hand : [], allEnergy = cost.energyTrashAll ? out.energy : [];
  costTrashed.push(...allHand, ...allEnergy);
  if (cost.discardAll) out = { ...out, hand: [], trash: [...out.trash, ...out.hand], ...(ext ? handDiscardHistoryRecord(out, allHand) : {}) };
  if (cost.energyTrashAll) out = { ...out, energy: [], trash: [...out.trash, ...out.energy] };
  if (!ext) return out;
  if (cost.discardAll || cost.energyTrashAll) out = { ...out, ...activatedDiscardCostRecord(handDiscardIndices?.size ?? 0, allHand.length, allEnergy.length, 0) };
  const paid = payCpuExtraCostSim(cost, out, zoneIndex, cardMap, sourceCardNum, ext, costTrashed, fieldTrashZones, underTrashKeys, lrigSource);
  return paid && { ...paid, last_cost_trashed_cards: costTrashed };
}

/** `CPU_SIM_EXTRA_COST_KEYS` の支払い（すべて本番の `perform*Activated` と同じ支払い関数・自動の選び方も同じ）。 */
function payCpuExtraCostSim(
  cost: EffectCost, s: PlayerState, zoneIndex: number | null, cardMap: Map<string, CardData>, sourceCardNum: string,
  ext: CostSimExt, costTrashed: string[], fieldZones?: ReadonlySet<number>, underKeys?: ReadonlySet<string>, lrigSource?: string,
): PlayerState | null {
  let out = s;
  if (cost.removeOppVirus) {
    const op = payRemoveOppVirus(ext.opp, cost.removeOppVirus);
    if (!op) return null;
    ext.opp = op;
    out = { ...out, opp_virus_removed_just: addVirusJust(out.opp_virus_removed_just, cost.removeOppVirus) };
  }
  if (cost.acceTrash) {
    const r = payAcceTrash(out, cost.acceTrash);
    if (!r) return null;
    out = r.state;
  }
  if (cost.charmTrashVariable) {
    const n = ext.charmTrashVarCount ?? 0;
    if (n < cost.charmTrashVariable.min) return null;
    const r = n > 0 ? payCharmTrash(out, n) : { state: out };
    if (!r) return null;
    out = { ...r.state, last_charm_trash_count: n };
  }
  if (cost.underAnySigniTrash) {
    const r = payUnderAnySigniTrash(out, underKeys ?? new Set(), cost.underAnySigniTrash.count);
    if (!r) return null;
    out = r.state;
    costTrashed.push(...r.moved);
  }
  if (cost.attachedOrUnderTrash) {
    const n = cost.attachedOrUnderTrash.count;
    const r = payAttachedOrUnderTrash(out, new Set(attachedOrUnderCostCandidates(out).slice(0, n)), n);
    if (!r) return null;
    out = r.state;
    costTrashed.push(...r.moved);
  }
  if (cost.multiZoneExile) {
    const r = payMultiZoneExileCost(out, cost.multiZoneExile, cardMap);
    if (!r) return null;
    out = r.state;
  }
  if (cost.fieldBanish) {
    const r = payFieldBanishCost({ my: out, op: ext.opp, zones: fieldZones ?? [], cost: cost.fieldBanish, cardMap, turnPhase: ext.turnPhase });
    if (!r) return null;
    out = r.state;
  }
  if (cost.fieldToDeckTop) {
    const r = payFieldToDeckTopCost({ my: out, zones: fieldZones ?? [], cost: cost.fieldToDeckTop, cardMap });
    if (!r) return null;
    out = r.state;
  }
  if (beatSigniCostCount(cost.beat_signi) > 0) {
    const r = payBeatSigniCost(out, lrigSource ?? sourceCardNum, cardMap, cost.beat_signi!);
    if (!r.ok) return null;
    out = r.state;
  }
  if (cost.collab) {
    if ((out.liver_tokens ?? 0) < cost.collab) return null;
    out = { ...out, liver_tokens: (out.liver_tokens ?? 0) - cost.collab };
  }
  if (cost.exileLrigFromLrigDeck) {
    const picks = exileLrigFromLrigDeckCandidates(out, cost.exileLrigFromLrigDeck, cardMap).slice(0, cost.exileLrigFromLrigDeck.count);
    if (picks.length < cost.exileLrigFromLrigDeck.count) return null;
    out = { ...out, lrig_deck: out.lrig_deck.filter(n => !picks.includes(n)), excluded: [...(out.excluded ?? []), ...picks] };
  }
  if (cost.life_crash || cost.lifeTrash) {
    const r = payLifeOnPlayCost(out, { life_crash: cost.life_crash, lifeTrash: cost.lifeTrash });
    if (!r) return null;
    // クラッシュした札はチェックゾーンを通ってエナゾーンへ行く（先読みではバーストを解かずに直行＝`crashLifeSim` と同じ近似）。
    const crashed = cost.life_crash ? out.life_cloth.slice(out.life_cloth.length - cost.life_crash) : [];
    out = cost.life_crash
      ? { ...out, life_cloth: r.state.life_cloth, trash: r.state.trash, energy: [...out.energy, ...crashed] } : r.state;
  }
  // 効果元が場を離れるコストは最後（ゾーンの番号・下のカードを使うコストより後）。
  if (cost.bounceSelf || cost.fieldExileSelf) {
    if (zoneIndex === null) return null;
    const left = removeFromField(sourceCardNum, out);
    out = cost.bounceSelf ? { ...left, hand: [...left.hand, sourceCardNum] } : { ...left, excluded: [...(left.excluded ?? []), sourceCardNum] };
  }
  return out;
}

/**
 * 🆕§5.7 `S-17` 第2段＝**ライフクロスを1枚クラッシュした盤面**（近似）。
 *
 * 🔴**近似（正直に）**＝本番（`resolveSigniBattle`）はチェックゾーンへ置き → **ライフバースト**の応答 →
 *   エナゾーンへ、と進む。ここは**バーストを解かず**にエナへ直行する（＝**盤面としては常に「無い」と読む**）。
 * 🆕§5.7 `S-17` 第3段（2026-09-21）＝**上振れ分は `risk`（期待損）で引く**（`cpuAttackRisk.lifeCrushRisk`）＝
 *   盤面は楽観のまま・点数だけ確率で割り引く。⚠**既定は `lifeBurstCost: 0`＝第2段と同じ楽観**。
 *   🔴**どのライフクロスが来るかは見ない**（伏せ札＝カンニング）＝公開ゾーンから出した事前確率だけを使う。
 * ⚠ライフが0枚なら何も起きない（本番はここで勝敗判定＝探索では見ない）。
 */
/** 探索が使うポリシー（席ごとに違う＝`DEFAULT_CPU_POLICY` を直接読まない＝A/B が効かなくなる）。 */
const policyOf = (ctx: CpuMoveCtx): CpuPolicy => ctx.lookahead.policy ?? DEFAULT_CPU_POLICY;

function simCrushLife(defender: PlayerState): PlayerState {
  const crashed = defender.life_cloth.at(-1);
  if (!crashed) return defender;
  return {
    ...defender,
    life_cloth: defender.life_cloth.slice(0, -1),
    energy: [...defender.energy, crashed],
    life_crashed_this_turn: (defender.life_crashed_this_turn ?? 0) + 1,
  };
}

/** アタックしたシグニをダウンさせる（本番の `performSigniAttack` と同じ印＝同じ手を2回選ばない）。 */
function simDownAttacker(attacker: PlayerState, zone: number, id: string): PlayerState {
  const down = [...(attacker.field.signi_down ?? [false, false, false])];
  down[zone] = true;
  return {
    ...attacker,
    field: { ...attacker.field, signi_down: down },
    attacked_signi_ids: [...(attacker.attacked_signi_ids ?? []), id],
  };
}

/**
 * 🆕§5.7 `S-17` 第2段＝**シグニ1体のアタックを近似で適用する**。
 *
 * ■ 進める順（本番と同じ並び）＝①アタック宣言でダウン ②**`ON_ATTACK_SIGNI` の【自】**（順序が意味を持つ本体）
 *   ③正面が居ればバトル（`battleOutcome`＝**規則は純関数1本**）→ バニッシュの行き先は engine の `banishDestination`
 *   ④正面が空ならライフクラッシュ（`simCrushLife`）。
 * ■ 🔴**解かないもの**＝ライフバースト・ガード・防御アーツ・バニッシュ時の誘発（`ON_BANISH`／`ON_LEAVE_FIELD`）・
 *   アタック時のコスト（《無》の前払い・場のシグニをトラッシュする条件）。**本番の `perform*` が正**。
 * ■ ⚠**アタックのコストを払っていない**＝`signiAttackGate` は「払えるか」を見て候補に出すので、
 *   **探索の中ではコスト分だけ得に見える**（第1段の実測＝その形の札は live で少数）。第3段で詰める。
 */
function simAttack(ctx: CpuMoveCtx, zone: number, id: string): CpuSimBoard | null {
  let cpu = simDownAttacker(ctx.actor, zone, id);
  let opp = ctx.opponent;
  const lctx: LookaheadCtx = { ...ctx.lookahead, turnPhase: 'ATTACK_SIGNI' };
  for (const e of cpuAttackTriggerEffectsOf(id, 'ON_ATTACK_SIGNI', cpu, opp, lctx)) {
    const after = simulateEffect(e, id, cpu, opp, lctx);
    // ⚠解けない【自】は**飛ばす**（`scoreDeploy` と同じ扱い＝効果の分は見ないが盤面は進める）。
    if (!after) continue;
    cpu = after.cpu; opp = after.opp;
  }
  // ⚠**誘発で盤面が動いたあとの正面**を見る（先に決め打つと「自分で退けた相手」と殴り合う）。
  // 正面で割れないとき、正面以外を選べるシグニは勝てる相手へ向かう（本番 `cpuTurn.ts` と同じ `pickCpuAttackGeometry`・【常】の付与は見ない）。
  const front = opp.field.signi[2 - zone]?.at(-1);
  const attackPow = front ? calcFieldPowers(cpu, opp, true, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI') : undefined;
  const defendPow = front ? calcFieldPowers(opp, cpu, false, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI') : undefined;
  const target = !attackPow || !defendPow ? undefined : pickCpuAttackGeometry(zone, id, {
    my: cpu, op: opp, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, crashes: 0,
    ...(cpu.side_attack_empty_zone_damage_class !== undefined
      ? { grantedKeywords: collectContinuousGrantedKeywords(cpu, opp, true, ctx.effectsMap, ctx.cardMap, attackPow)[id] } : {}),
    attackerPower: effectivePowerOf(id, attackPow, ctx.cardMap), powerOf: n => effectivePowerOf(n, defendPow, ctx.cardMap),
  }).targetOpZone;
  const facing = target === undefined ? front : opp.field.signi[target]?.at(-1);
  const keywordCrash = policyOf(ctx).winSearch > 0
    ? crashLanesOf(cpu, opp, crashCtxOf(lctx, new Map([...calcFieldPowers(opp, cpu, false, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI'), ...calcFieldPowers(cpu, opp, true, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI')])))[zone] : undefined;
  // 🆕§5.7 `S-17` 第3段＝ライフを割るなら**バーストの期待損**を背負う（既定 0＝見ない）。
  // 🔴**割るライフが無ければ期待損も無い**＝`simCrushLife` は何もしない（得も損も出ない）＝
  //   ここを分けないと**盤面は動かないのに点数だけ下がる**＝探索が「撃たない」へ倒れる。
  if (!facing) {
    const crushes = opp.life_cloth.length > 0;
    let hit = simCrushLife(opp);
    if (keywordCrash) for (let i = 1; i < keywordCrash.count; i++) hit = simCrushLife(hit);
    return { cpu, opp: hit, risk: crushes ? lifeCrushRisk(opp, ctx.cardMap, policyOf(ctx)) : 0, won: !crushes };
  }
  // 正面にシグニがいても割れる（【アサシン】・勝てる【ランサー】）＝実戦と同じ `crashLanesOf`。
  if (keywordCrash && keywordCrash.count > 0 && (target === undefined || keywordCrash.via === 'side')) {
    const crushes = opp.life_cloth.length > 0;
    let hit = keywordCrash.via === 'lancer' ? banishDestination(removeFromField(facing, opp), cpu, facing, { cardMap: ctx.cardMap }).state : opp;
    for (let i = 0; i < keywordCrash.count; i++) hit = simCrushLife(hit);
    return { cpu, opp: hit, risk: crushes ? lifeCrushRisk(opp, ctx.cardMap, policyOf(ctx)) : 0, won: !crushes };
  }
  const myPowers = calcFieldPowers(cpu, opp, true, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI');
  const opPowers = calcFieldPowers(opp, cpu, false, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI');
  // ⚠**実効パワー（`calcFieldPowers`）が無い札は CSV の素のパワー**（`∞` は engine 側が数値化済み）。
  const powerOf = (num: string, powers: Map<string, number>): number =>
    powers.get(num) ?? (parseInt(cardOf(ctx.cardMap, num)?.Power ?? '0', 10) || 0);
  const outcome = battleOutcome(powerOf(id, myPowers), powerOf(facing, opPowers));
  if (!outcome.banishDefender) return { cpu, opp };
  // 🆕§5.3 `O-574`＝「バニッシュされない」は実機と同じ判定で残す（`resolveSigniBattle` と同じ1本）。
  if (isBattleBanishImmune(facing, opp, cpu, false, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI')) return { cpu, opp };
  // バニッシュ＝**行き先は engine の1本**（レゾナ・クラフト・置換で変わる）。⚠誘発（`ON_BANISH`）は解かない。
  const removed = removeFromField(facing, opp);
  return { cpu, opp: banishDestination(removed, cpu, facing, { cardMap: ctx.cardMap }).state };
}

/**
 * 🆕§5.7 `S-17` 第2段＝**センタールリグのアタック**（近似）。
 * 🔴**ガードを解かない**＝相手の手札の【ガード】は非公開（枚数だけが公開情報）＝盤面は「通る」前提＝**楽観**。
 * 🆕§5.7 `S-17` 第3段（2026-09-21）＝**その上振れ分を `risk` で引く**（`cpuAttackRisk.lrigAttackRisk`）＝
 *   **ガードされる確率は相手の手札の「枚数」だけ**から出す（中身は読まない）。⚠既定 `guardDeckCount: 0` ＝見ない。
 */
function simLrigAttack(ctx: CpuMoveCtx): CpuSimBoard | null {
  let cpu: PlayerState = { ...ctx.actor, field: { ...ctx.actor.field, lrig_down: true } };
  let opp = ctx.opponent;
  const lrig = ctx.actor.field.lrig.at(-1);
  if (lrig) {
    const lctx: LookaheadCtx = { ...ctx.lookahead, turnPhase: 'ATTACK_LRIG' };
    for (const e of cpuAttackTriggerEffectsOf(lrig, 'ON_ATTACK_LRIG', cpu, opp, lctx)) {
      const after = simulateEffect(e, lrig, cpu, opp, lctx);
      if (!after) continue;
      cpu = after.cpu; opp = after.opp;
    }
  }
  const policy = policyOf(ctx);
  // ⚠**誘発で盤面が動いたあと**の相手を見る（`simAttack` と同じ＝先に決め打つと自分で減らした手札を数える）。
  // 🔴**割るライフが無ければ期待損も無い**（`simAttack` と同じ理由）。
  const risk = opp.life_cloth.length > 0 ? lrigAttackRisk(opp, ctx.cardMap, policy, policy.boardWeights) : 0;
  return { cpu, opp: simCrushLife(opp), risk };
}

/**
 * 🆕2026-09-28＝**アシストグロウの近似適用**（ユーザー指示「アシストグロウは実質アーツ」）。
 * 🔑盤面の操作は `performAssistGrow` と同じ4つ＝エナを払う／ルリグデッキからアシストゾーンへ重ねる／印刷コインを得る／
 *   「次のアシストグロウ」の修正を消す。そのあと**本番と同じ collector（`collectAssistOnPlayTriggers`）が積む【出】**を解く
 *   ＝任意（コスト付き）の【出】も本番と同じ「支払いますか？」の包みで解く（CPU の応答と同じ選び方）。
 * ⚠**【出】が1つでも解けなければ `null`**（アーツと同じ＝先読みでは判断しない）。
 * ⚠近似＝コイン獲得の誘発（`ON_COIN_GAINED`）は解かない。
 */
export function simAssistGrow(
  ctx: CpuMoveCtx, move: Extract<CpuMove, { kind: 'assistGrow' }>, turnPhase: TurnPhase,
): CpuSimBoard | null {
  const { actor, opponent } = ctx;
  const inst = actor.lrig_deck.find(id => getCardNum(id) === move.card.CardNum);
  if (!inst) return null;
  const sideKey = move.side === 'l' ? 'assist_lrig_l' : 'assist_lrig_r';
  const paid = planEnergyPayment(actor, move.pool, move.costIndices).applyTo(actor);
  const coins = applyCoinGain(paid, parseInt(move.card.Coin) || 0).state;
  let cpu: PlayerState = {
    ...paid,
    lrig_deck: paid.lrig_deck.filter(id => id !== inst),
    field: { ...paid.field, [sideKey]: [...(paid.field[sideKey] ?? []), inst] },
    coins: coins.coins ?? 0,
    coins_gained_this_game: coins.coins_gained_this_game,
    next_assist_grow_mods: undefined,
    next_grow_cost_reduction: undefined,
    cpu_used_card_nums_this_turn: [...(paid.cpu_used_card_nums_this_turn ?? []), move.card.CardNum],
  };
  let opp = opponent;
  const lctx: LookaheadCtx = { ...ctx.lookahead, turnPhase };
  const cpuTurn = lctx.isCpuTurn ?? true;
  const { entries } = collectAssistOnPlayTriggers({
    hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: cpuTurn ? 'cpu' : 'opp', turnPhase,
    effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, genId: () => 'sim',
  }, inst, cpu, opp, 'cpu');
  for (const e of entries) {
    if (!e.effect) continue;
    const after = simulateEffect(e.effect, inst, cpu, opp, lctx);
    if (!after) return null;
    cpu = after.cpu; opp = after.opp;
  }
  return { cpu, opp };
}

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-17・ユーザー要望「何かをするたびに強くなるカード」）＝1手を適用し、**その手で起きたことに誘発する自分の【自】**まで解く。
 * 🔴旧＝手の効果だけを解いていた＝「スペルを使用したとき、あなたのすべてのシグニのパワーを＋2000」があっても、先にスペルを使う得が見えなかった。
 * 🔑誘発するかは本番と同じ収集関数が決める（条件をここに書き写さない）。《ターン1回》は使用済みの印を付けて2度数えない。
 * ⚠1段まで（誘発した【自】がさらに誘発するものは数えない）。⚠スペル使用時の【自】は本番ではスペルより後に解決する＝ここも手の後。
 */
export function applyCpuMoveSim(ctx: CpuMoveCtx, move: CpuMove): CpuSimBoard | null {
  const after = applyCpuMoveOnly(ctx, move);
  if (!after || policyOf(ctx).watchTriggers <= 0 || move.kind === 'energy') return after;
  const turnPhase: TurnPhase = move.kind === 'signiAttack' ? 'ATTACK_SIGNI' : move.kind === 'lrigAttack' ? 'ATTACK_LRIG'
    : move.kind === 'arts' ? move.turnPhase : 'phase' in move ? move.phase : 'MAIN';
  const lctx: LookaheadCtx = { ...ctx.lookahead, turnPhase };
  const tctx = {
    hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: lctx.isCpuTurn ?? true ? 'cpu' : 'opp', turnPhase,
    effectsMap: ctx.effectsMap, cardMap: ctx.cardMap, genId: () => 'sim',
  };
  let { cpu, opp } = after;
  const fire = (r: { entries: { cardNum: string; playerId: string; effect?: CardEffect }[]; used: string[] }) => {
    if (r.used.length) cpu = { ...cpu, actions_done: [...(cpu.actions_done ?? []), ...r.used] };
    for (const e of r.entries) {
      if (!e.effect || e.playerId !== 'cpu') continue;
      const next = simulateEffect(e.effect, e.cardNum, cpu, opp, lctx);
      if (next) { cpu = next.cpu; opp = next.opp; }
    }
  };
  const drawn = (cpu.cards_drawn_by_effect_this_turn ?? 0) - (ctx.actor.cards_drawn_by_effect_this_turn ?? 0);
  const crashed = Math.max(0, ctx.opponent.life_cloth.length - opp.life_cloth.length);
  if (move.kind === 'spell') {
    const r = collectEffectSpellUseTriggers(tctx, move.choice.card.CardNum, false, cpu, opp, 'cpu', 'opp');
    fire({ entries: r.entries, used: r.usedIds });
  }
  if (drawn > 0) {
    const r = collectDrawTriggers(tctx, 'cpu', cpu, opp, false, drawn);
    fire({ entries: r.entries, used: r.usedOncePerTurnIds });
  }
  const source = move.kind === 'signiAttack' || move.kind === 'deploy' ? move.id : move.kind === 'activate' ? move.choice.cardNum
    : move.kind === 'lrigAttack' ? cpu.field.lrig.at(-1) : undefined;
  if (crashed > 0) {
    const r = collectOppLifeCrashedTriggers(tctx, cpu, 'cpu', source, undefined, opp, crashed);
    fire({ entries: r.entries, used: r.usedLimitIds });
  }
  if (source && (move.kind === 'deploy' || move.kind === 'activate')) {
    const topsS = cpu.field.signi.map(z => z?.at(-1));
    const inst = topsS.find(id => id === source) ?? topsS.find(id => !!id && getCardNum(id) === getCardNum(source));
    const banished = ctx.opponent.field.signi.flatMap(z => z?.at(-1) ?? [])
      .filter(id => !opp.field.signi.some(z => z?.includes(id)) && opp.energy.includes(id));
    if (inst && banished.length > 0) {
      const r = collectSigniBanishOppByEffectTriggers(tctx, inst, 'cpu', cpu, ctx.opponent, opp, banished);
      fire({ entries: r.entries, used: r.usedOncePerTurnIds });
    }
  }
  return { ...after, cpu, opp };
}

function applyCpuMoveOnly(ctx: CpuMoveCtx, move: CpuMove): CpuSimBoard | null {
  const { actor, opponent } = ctx;
  /** エナの支払いを写す（人間の支払いと同じ `planEnergyPayment`＝下敷き払いも含む）。 */
  const payEnergy = (s: PlayerState, pool: readonly EnergyPayEntry[], costIndices: ReadonlySet<number>): PlayerState =>
    planEnergyPayment(s, pool, costIndices).applyTo(s);
  const markUsed = (s: PlayerState, cardNum: string): PlayerState =>
    ({ ...s, cpu_used_card_nums_this_turn: [...(s.cpu_used_card_nums_this_turn ?? []), cardNum] });
  const markActivated = (s: PlayerState, key: string): PlayerState =>
    ({ ...s, cpu_activated_effect_ids_this_turn: [...(s.cpu_activated_effect_ids_this_turn ?? []), key] });
  const lctxOf = (turnPhase: TurnPhase): LookaheadCtx => ({ ...ctx.lookahead, turnPhase });
  /** 【起】の支払いを本番と同じ関数で全部払う材料（`costSim` 0＝渡さない＝従来の近似）。 */
  const costExt = (mv: Extract<CpuMove, { kind: 'activate' | 'lrigActivate' | 'keyActivate' }>, coinCost: number): CostSimExt | undefined => policyOf(ctx).costSim <= 0 ? undefined : {
    opp: opponent, effect: mv.choice.effect, pool: mv.pool, costIndices: mv.choice.costIndices, coinCost, turnPhase: mv.phase,
    powers: ctx.lookahead.powersOf?.(actor, opponent),
    trashExileIndices: 'trashExileIndices' in mv.choice ? mv.choice.trashExileIndices : undefined,
    charmTrashVarCount: 'charmTrashVarCount' in mv.choice ? mv.choice.charmTrashVarCount : undefined,
  };
  /** カードの `ACTIVATED` を順に解決する（1つでも解けなければ null＝先読みで判断しない）。 */
  const resolveActivated = (id: string, cpu: PlayerState, opp: PlayerState, turnPhase: TurnPhase): CpuSimBoard | null => {
    const acts = cardUseEffects(ctx.lookahead.effectsOf(id));
    if (acts.length === 0) return null;
    let a = cpu, b = opp;
    for (const e of acts) {
      const after = simulateEffect(e, id, a, b, lctxOf(turnPhase));
      if (!after) return null;
      a = after.cpu; b = after.opp;
    }
    return { cpu: a, opp: b };
  };

  switch (move.kind) {
    case 'energy': {
      // ⚠1ターン1回＝`actions_done` に刻む（刻まないと探索が何枚でもエナに置ける）。
      // 🆕§5.7 `S-28`＝場から置く場合はそのゾーンの最上層を外す。
      // ⚠**近似**＝相手の「エナチャージの色制限」（トラッシュ送り）は解かない（本番は `performEnergyCharge` が正）。
      const base: PlayerState = move.from === 'hand'
        ? { ...actor, hand: actor.hand.filter((_, i) => i !== move.handIndex) }
        : (() => {
          const signi = [...actor.field.signi] as (string[] | null)[];
          const rest = (signi[move.zone] ?? []).slice(0, -1);
          signi[move.zone] = rest.length > 0 ? rest : null;
          return { ...actor, field: { ...actor.field, signi } };
        })();
      const cpu: PlayerState = {
        ...base,
        energy: [...base.energy, move.id],
        actions_done: [...(base.actions_done ?? []), 'ENERGY'],
      };
      return { cpu, opp: opponent };
    }
    case 'grow': {
      const inst = actor.lrig_deck.find(id => getCardNum(id) === move.card.CardNum);
      if (!inst) return null;
      const drop = new Set(move.payDiscard ?? []);
      const ena = payEnergy(actor, move.pool, move.costIndices);
      const paid = drop.size === 0 ? ena
        : { ...ena, hand: ena.hand.filter((_, i) => !drop.has(i)), trash: [...ena.trash, ...ena.hand.filter((_, i) => drop.has(i))] };
      // ⚠近似＝グロウ時の誘発（`ON_GROW`）・コイン・アシストの起き直しは解かない（本番の `performGrow` が正）。
      // ⚠**`actions_done` に `'GROW'` を刻む**（`performGrow` と同じ）＝刻まないと探索が同じターンに何回でもグロウする。
      return {
        cpu: {
          ...paid,
          actions_done: [...(paid.actions_done ?? []), 'GROW'],
          next_grow_cost_reduction: undefined,
          field: { ...paid.field, lrig: [...paid.field.lrig, inst] },
          lrig_deck: paid.lrig_deck.filter(id => id !== inst),
        },
        opp: opponent,
      };
    }
    case 'remove': return { cpu: removeSigniSim(actor, move.zone), opp: opponent };
    case 'deploy': {
      const card = cardOf(ctx.cardMap, move.id);
      if (!card) return null;
      const energy = cpuPaySigniCostEnergy(ctx, actor, card);
      if (!energy) return null;
      const signi = [...actor.field.signi] as (string[] | null)[];
      signi[move.zone] = [move.id];
      let cpu: PlayerState = {
        ...actor, energy,
        hand: actor.hand.filter(h => h !== move.id),
        field: { ...actor.field, signi },
      };
      let opp = opponent;
      // 【出】＝CPU の通常召喚と同じ絞り込み（`cpuOnPlayEffectsOf`）。解けないものは飛ばす（`scoreDeploy` と同じ扱い）。
      for (const e of cpuOnPlayEffectsOf(move.id, cpu, opp, ctx.lookahead)) {
        const after = simulateEffect(e, move.id, cpu, opp, lctxOf('MAIN'));
        if (!after) continue;
        cpu = after.cpu; opp = after.opp;
      }
      return simPaidOnPlay(move.id, cpu, opp, lctxOf('MAIN'));
    }
    case 'activate': {
      // 🆕§5.7 `S-21`＝**エナ以外の宣言コストも払う**（【起】の 569効果）。
      //   🔴旧はエナしか払わず、**《ダウン》も「自分をトラッシュ」もタダに見えていた**。
      const ext = costExt(move, activateCostZeroApplies(actor, move.choice.cardNum) ? 0 : (move.choice.effect.cost?.coin ?? 0));
      const selfPaid = payCpuSelfCostSim(move.choice.effect.cost, actor, move.choice.zoneIndex, ctx.cardMap, move.choice.cardNum, move.choice.discardIndices, move.choice.energyTrashIndices, move.choice.fieldTrashZones, move.choice.underTrashKeys, undefined, undefined,
        cpuFieldDownPicks(move.choice.effect, move.choice.cardNum, actor, opponent, lctxOf(move.phase)), undefined, ext);
      if (!selfPaid) return null;
      const paid = markActivated(ext ? selfPaid : payEnergy(selfPaid, move.pool, move.choice.costIndices), move.choice.effect.effectId);
      return simulateEffect(move.choice.effect, move.choice.cardNum, paid, ext?.opp ?? opponent, lctxOf(move.phase));
    }
    case 'lrigActivate': {
      // 🆕2026-09-28＝アシストルリグの【起】は発生源がそのアシストルリグ（`sourceCardNum`）。
      const src = move.choice.sourceCardNum ?? actor.field.lrig.at(-1);
      if (!src) return null;
      // 🆕§5.7 `S-21`＝ルリグの【起】は `zoneIndex: null`（`down_self` は**ルリグ自身**をダウン）。
      const ext = costExt(move, effectiveCoinCost(move.choice.effect, actor));
      const selfPaid = payCpuSelfCostSim(move.choice.effect.cost, actor, null, ctx.cardMap, getCardNum(src), move.choice.handDiscardIndices, move.choice.energyTrashIndices, move.choice.fieldBanishZones, undefined, move.choice.trashArtsNums, src,
        cpuFieldDownPicks(move.choice.effect, src, actor, opponent, lctxOf(move.phase)),
        cpuTrapToHandPicks(actor, move.choice.effect.cost?.trapToHand, ctx.lookahead), ext);
      if (!selfPaid) return null;
      const paid = markActivated(ext ? selfPaid : payEnergy(selfPaid, move.pool, move.choice.costIndices), move.choice.effect.effectId);
      return simulateEffect(move.choice.effect, src, paid, ext?.opp ?? opponent, lctxOf(move.phase));
    }
    case 'keyActivate': {
      const { keyNum, effect } = move.choice;
      const ext = costExt(move, effectiveCoinCost(effect, actor));
      if (!ext) return null;
      const selfPaid = payCpuSelfCostSim(effect.cost, actor, null, ctx.cardMap, keyNum, move.choice.discardIndices, undefined, undefined, undefined,
        move.choice.artsNums, undefined, undefined, undefined, ext);
      if (!selfPaid) return null;
      return simulateEffect(effect, keyNum, markActivated(selfPaid, effect.effectId), ext.opp, lctxOf(move.phase));
    }
    case 'offFieldActivate': {
      // 支払いは `cpuOffFieldActivate` の `paidBoard`（トラッシュ／手札それぞれ本番と同じ支払い関数）。
      const paid = paidBoard(move.choice, actor, opponent, ctx.cardMap, move.pool);
      if (!paid) return null;
      const marked = markActivated(paid.cpu, cpuOffFieldLedgerKey(move.choice.effect.effectId, move.choice.cardNum));
      return simulateEffect(move.choice.effect, move.choice.cardNum, marked, paid.opp, lctxOf(move.phase));
    }
    case 'arts': {
      // 🆕§5.3 `O-586`＝借りた相手のアーツは相手のルリグトラッシュの一番上へ（`performArts` と同じ）・許可を消す。
      const borrowed = move.choice.borrowedInst;
      const inst = borrowed ?? actor.lrig_deck.find(id => getCardNum(id) === move.choice.card.CardNum) ?? move.choice.card.CardNum;
      // 🆕ベットする手は「ベットした盤面」で解く（`withCpuBet`＝`performArts` と同じ3キー）。
      const paid = withCpuArtsDeclare(withCpuUseTimePay(
        withCpuBet(markUsed(payEnergy(actor, move.pool, move.choice.costIndices), move.choice.card.CardNum), move.choice.betCoins),
        move.choice.card.CardNum, move.choice.useCostPayKeys, ctx.cardMap, ctx.effectsMap),
        move.choice.card.CardNum, move.choice.declare, ctx.cardMap, ctx.effectsMap);
      const used: PlayerState = borrowed
        ? { ...paid, opp_lrig_arts_usable_this_turn: (paid.opp_lrig_arts_usable_this_turn ?? []).filter(e => e.cardNum !== borrowed) }
        // アンコールを宣言したアーツはルリグデッキに残る（`performArts` と同じ）。
        : move.choice.declare?.encore ? paid : { ...paid, lrig_deck: paid.lrig_deck.filter(id => id !== inst) };
      const oppUsed: PlayerState = borrowed
        ? { ...opponent, lrig_trash: [...opponent.lrig_trash.filter(id => id !== borrowed), borrowed] }
        : opponent;
      return resolveActivated(inst, used, oppUsed, move.turnPhase);
    }
    case 'spell': {
      const inst = move.choice.instId;
      const craft = !!move.choice.fromLrigDeck;
      const grantedFrom = move.choice.granted?.from;
      if (!(grantedFrom === 'opponent' ? opponent.trash : grantedFrom ? actor.trash : craft ? actor.lrig_deck : actor.hand).includes(inst)) return null;
      const paid = paySpellExtras(
        withCpuBet(markUsed(payEnergy(actor, move.pool, move.choice.costIndices), inst), move.choice.betCoins ?? 0),
        move.choice, ctx.cardMap, ctx.effectsMap);
      // ⚠近似＝スペルは解決後にトラッシュへ置かれる（カットイン窓・置換は解かない）。
      const used: PlayerState = {
        ...paid,
        // 許可されたトラッシュのスペルは、使ったあとも持ち主のトラッシュにある。
        ...(move.choice.granted ? {}
        // 🆕`O-615`＝クラフトのスペルはルリグデッキから使い、使用後はゲームから除外される。
          : craft ? { lrig_deck: paid.lrig_deck.filter(id => id !== inst), excluded: [...(paid.excluded ?? []), inst] }
          : { hand: paid.hand.filter(id => id !== inst), trash: [...paid.trash, inst] }),
        // 🆕2026-12-19＝使用回数（「このターンにスペルを N 回以上」「次に使うスペル」）を本番と同じ印で数える（`performSpell`）。
        actions_done: [...(paid.actions_done ?? []), 'USE_SPELL'],
        ...(grantedFrom ? { trash_spells_usable_this_turn: paid.trash_spells_usable_this_turn?.filter(e => e.cardNum !== inst) } : {}),
      };
      return resolveActivated(inst, used, opponent, 'MAIN');
    }
    // 🆕2026-09-28＝アシストグロウはアーツと同じく探索に入る（`simAssistGrow`）。
    //   ⚠旧挙動（`legacy-assistgrow`）は探索に入れない＝`null`（従来の経路が先頭を必ず使う）。
    case 'assistGrow': return policyOf(ctx).assistGrowAsArts <= 0 ? null : simAssistGrow(ctx, move, ctx.lookahead.turnPhase ?? 'MAIN');
    // 🆕2026-12-14（バグ報告 77503cdd／4b442442）＝レゾナも探索に入る（`resonaSearch`）。
    //   🔑支払いと配置は本番（`performSummonSigni`）と同じ `payResonaAppearanceAndPlace`＝写経しない。【出】は召喚と同じ絞り込み。
    //   🔴旧＝探索の外＝スペル・リムーブを先に打ってから貪欲にレゾナを出していた（リムーブしなくても出せた）。
    case 'resona': {
      if (policyOf(ctx).resonaSearch <= 0) return null;
      const paidR = payResonaAppearanceAndPlace(actor, move.candidate.cardNum, move.candidate.payment, move.selection, move.zone, ctx.cardMap);
      if (!paidR) return null;
      let cpu: PlayerState = { ...paidR.state, cpu_used_card_nums_this_turn: [...(paidR.state.cpu_used_card_nums_this_turn ?? []), move.card.CardNum] };
      let opp = opponent;
      const placed = move.candidate.cardNum;
      for (const e of cpuOnPlayEffectsOf(placed, cpu, opp, ctx.lookahead)) {
        const after = simulateEffect(e, placed, cpu, opp, lctxOf(move.phase));
        if (!after) continue;
        cpu = after.cpu; opp = after.opp;
      }
      return simPaidOnPlay(placed, cpu, opp, lctxOf(move.phase));
    }
    // 🆕2026-12-25（CP-25）＝**【出】を持つキー**は探索に入る＝相手の場を空にする前に出すか・除去を温存するかを比べる。
    //   🔴ピースと、【出】の無いキー（置いたときの得を盤面の点数で測れない）は扱わない＝従来の経路が使う。
    case 'piece': {
      if (policyOf(ctx).keyHold <= 0 || move.choice.check.isPiece) return null;
      const inst = actor.lrig_deck.find(id => getCardNum(id) === move.choice.card.CardNum);
      if (!inst || keyOnPlayEffects(inst, ctx.effectsMap).length === 0) return null;
      const coin = move.choice.check.coinNeeded;
      const ena = markUsed(payEnergy(actor, move.pool, move.choice.costIndices), move.choice.card.CardNum);
      const paid: PlayerState = { ...ena, coins: Math.max(0, ena.coins - coin), coins_paid_this_turn: (ena.coins_paid_this_turn ?? 0) + coin };
      const sim = simulateKeyPlaced(inst, paid, opponent, ctx.effectsMap, lctxOf(ctx.lookahead.turnPhase ?? 'MAIN'));
      return sim && { cpu: sim.cpu, opp: sim.opp };
    }
    // 🆕2026-12-21（報告 949ce279）＝ライズも探索に入る（`riseSearch`）。積み方は効果でのライズと同じ `placeRiseComplex`
    //   （手札からのライズ `performSummonSigni` と同じ積み方・材料の支払いは同じ `payRiseMaterials`）。【出】は召喚と同じ絞り込み。
    //   ⚠近似＝下敷きになったシグニの「ライズされたとき」は解かない。
    case 'rise': {
      if (policyOf(ctx).riseSearch <= 0) return null;
      const riser = actor.hand[move.handIndex];
      const req = getRiseRequirement(move.card.EffectText ?? '');
      if (!riser || !req) return null;
      const stacked = payRiseMaterials(actor, req, move.selection.materials).stacked;
      const consumed = riseConsumedZones(req, move.selection, move.zone);
      let cpu = markUsed(placeRiseComplex(
        { ...actor, hand: actor.hand.filter((_, i) => i !== move.handIndex) }, move.zone, riser, consumed, stacked), move.card.CardNum);
      let opp = opponent;
      for (const e of cpuOnPlayEffectsOf(riser, cpu, opp, ctx.lookahead)) {
        const after = simulateEffect(e, riser, cpu, opp, lctxOf('MAIN'));
        if (!after) continue;
        cpu = after.cpu; opp = after.opp;
      }
      return simPaidOnPlay(riser, cpu, opp, lctxOf('MAIN'));
    }
    // 🆕§5.7 `S-17` 第2段＝**アタックの近似適用**（下の `simAttack` が本体・限界もそこに書いてある）。
    case 'signiAttack': return simAttack(ctx, move.zone, move.id);
    case 'lrigAttack': return simLrigAttack(ctx);
  }
}

/** 探索用の適用ができる手の種類（できないものは従来の優先順に委ねる＝上の `applyCpuMoveSim`）。 */
export const CPU_SIM_APPLICABLE_KINDS: ReadonlySet<CpuMoveKind> =
  new Set<CpuMoveKind>(['energy', 'grow', 'deploy', 'remove', 'assistGrow', 'resona', 'rise', 'piece', 'activate', 'lrigActivate', 'keyActivate', 'offFieldActivate', 'arts', 'spell', 'signiAttack', 'lrigAttack']);

/**
 * 🆕**その手が作戦データ（`S-2`）のどの「手」に当たるか**（§5.7 `S-14`・2026-09-21）。
 * 🔑**コンボの「使い方」と突き合わせる唯一の場所**＝`planUseBonus` はここが返した `{num, use}` だけを見る。
 * ⚠**ルリグの【起】は `choice` に札を持たない**＝センタールリグの一番上で代用する
 *   （付与・継承された【起】は当たらない＝**加点0**＝安全側に外す）。
 *   🔴**`effectId` からカード番号を正規表現で削り出さない**（接尾辞が開いた集合＝実測で95件外れる）。
 * ⚠`resona`／`rise` は**まだ探索に入らない**（`CPU_SIM_APPLICABLE_KINDS` の外）＝いまは加点が届かないが、
 *   入ったときに黙って落ちないよう対応づけだけ書いてある。
 */
export function cpuPlanMoveStep(m: CpuMove, st: PlayerState): { num: string; use: CpuComboUse; effectId?: string } | null {
  switch (m.kind) {
    case 'deploy': return { num: getCardNum(m.id), use: 'deploy' };
    case 'resona': case 'rise': return { num: m.card.CardNum, use: 'deploy' };
    // 🆕2026-09-25＝**どの【起】か**（`effectId`）も返す＝コンボの手が効果を名指ししたときに別の【起】へ加点しない。
    case 'activate': case 'offFieldActivate': return { num: getCardNum(m.choice.cardNum), use: 'activate', effectId: m.choice.effect?.effectId };
    case 'keyActivate': return { num: getCardNum(m.choice.keyNum), use: 'activate', effectId: m.choice.effect.effectId };
    case 'lrigActivate': {
      const top = m.choice.sourceCardNum ?? st.field.lrig.at(-1);
      return top ? { num: getCardNum(top), use: 'activate', effectId: m.choice.effect?.effectId } : null;
    }
    case 'arts': return { num: m.choice.card.CardNum, use: 'arts' };
    case 'spell': return { num: m.choice.card.CardNum, use: 'spell' };
    default: return null;
  }
}

/** 使用時の任意支払いをした枚数（払わない手は空＝従来の文言のまま）。 */
const payLabel = (paid: ReadonlySet<unknown> | undefined): string => paid?.size ? `+pay${paid.size}` : '';

/** 使用時の宣言（アンコール・ブースト・選ぶ数）。 */
const declareLabel = (d: CpuArtsDeclare | undefined): string => !d ? ''
  : `${d.encore ? '+encore' : ''}${d.boosting ? '+boost' : ''}${d.declaredChooseCount !== undefined ? `+choose${d.declaredChooseCount}` : ''}`;

/** 手の短い表示（ログ・計測用）。 */
export function describeCpuMove(m: CpuMove): string {
  switch (m.kind) {
    // ⚠**手札側の文言は据え置き**（`S-15` の照合と `S-6` の分岐スクリーニングの基準を動かさない）。
    case 'energy': return m.from === 'field' ? `energy:field:${m.id}@${m.zone}` : `energy:${m.id}`;
    case 'grow': return `grow:${m.card.CardNum}`;
    case 'deploy': return `deploy:${m.id}@${m.zone}`;
    case 'remove': return `remove:${m.id}@${m.zone}`;
    case 'assistGrow': return `assistGrow:${m.card.CardNum}@${m.side}`;
    case 'resona': return `resona:${m.card.CardNum}@${m.zone}`;
    case 'rise': return `rise:${m.card.CardNum}@${m.zone}`;
    case 'piece': return `piece:${m.choice.card.CardNum}`;
    case 'activate': return `activate:${m.choice.effect.effectId}@${m.choice.zoneIndex}${m.choice.discardLevelSum !== undefined ? `+lv${m.choice.discardLevelSum}` : ''}${m.choice.charmTrashVarCount !== undefined ? `+charm${m.choice.charmTrashVarCount}` : ''}`;
    case 'keyActivate': return `keyActivate:${m.choice.effect.effectId}`;
    case 'lrigActivate': return `lrigActivate:${m.choice.effect.effectId}`;
    case 'offFieldActivate': return `offFieldActivate:${m.choice.effect.effectId}@${m.choice.zone}`;
    case 'arts': return `arts:${m.choice.card.CardNum}${payLabel(m.choice.useCostPayKeys)}${declareLabel(m.choice.declare)}`;
    case 'spell': return `spell:${m.choice.card.CardNum}${m.choice.granted ? `@trash:${m.choice.granted.from}` : ''}${payLabel(m.choice.useCostPayKeys ?? m.choice.discardIndices)}`;
    case 'signiAttack': return `signiAttack:${m.id}@${m.zone}${m.forced ? '!' : ''}`;
    case 'lrigAttack': return 'lrigAttack';
  }
}
