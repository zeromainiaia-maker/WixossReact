import { usefulCoins } from './cpuCoins';
import { centerLrigAttackBlock } from '../gate/lrigAttackGate';
import { usageIdOf, usedCount } from '../../../engine/usageKey';
import { isZoneFrozen } from '../../../engine/cheerZoneView';
import { signiStackAt } from '../../../engine/cheerZone';
import { battleOutcome } from '../attack/battleOutcome';
import type { CardData, PendingInteractionDef, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import {
  executeEffect, resumeAllocatePower, resumeChoose, resumeLookAndReorder, resumeOpponentPayOptional, resumeOptionalCost,
  resumeRearrangeSigni, resumeRevealCards, resumeSearch, resumeSelectSigniZone, resumeSelectTarget, resumeSelectTargetPreview, resumeSelectVirusZone,
  resumeSelectZone, applyRefreshOnDone, refreshLifePrevented, type ExecCtx,
} from '../../../engine/effectExecutor';
import { consumeOnceDelayedTriggers } from '../effects/delayedTrigger';
import { refreshCostsLife } from '../../../engine/refresh';
import { refreshForcesTurnEnd } from '../phase/refreshTurnEnd';
import type { ExecResult } from '../../../engine/execUtils';
import { banishDestination, cardOf, matchesFilter, removeFromField, satisfiesSelectionConstraint } from '../../../engine/execUtils';
import { grantedEffectsOf, lrigStoreEffects } from '../../../engine/grantedStore';
import { crossSlotScore } from './cpuCrossSlot';
import { calcFieldPowers, isBattleBanishImmune, calcContinuousBlockedActions, checkActiveCondition, collectCrossGroups, collectCrossStates, collectHandGuardIconClasses, collectHandLimits, filterIconGated } from '../../../engine/effectEngine';
import { collectPlacedSelfOnPlayTriggers, collectRefreshTriggers, collectZoneMovedTriggers, onPlayOriginMatches } from '../../../engine/triggerCollect';
import { currentRng, mulberry32, setRng, shuffle } from '../../../engine/rng';
import { effectProtectionCtxFields, effectProtectionMaterials } from '../controller/effectProtectionCtx';
import { makeFillDeployCaps } from '../controller/execCtxDeps';
import { effectValueOf } from './cpuCardStrength';
import { boardTrapValue } from './cpuTrapValue';
import { attackWillBeNegated, signiAttackSkipped, unseenValue } from './cpuUnseenValue';
import { conditionAdjust } from './cpuCondition';
import { beatPayoffCond, beatProgress } from './cpuBeat';
import { cpuAttackValueOf, heavenKeywordGrant } from './cpuBoardEval';
import { getSigniAttackKeywordState } from '../attack/signiAttackKeywords';
import { attackBannedSignis, crashesAreLethal, crashLanesOf, lrigCrashCount, signiAttacksLeft, survivesBattle, zoneCanStillAttack, type CrashLane, type CrashLaneCtx } from '../attack/crashLanes';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { withPendingSelfLoss } from './cpuPendingLoss';
import { levelChangeValue, lookaheadView } from './cpuBoardView';
import { quietGainOf, withQuietGain } from './cpuQuietGain';
import { guessSpecOf } from './cpuDeclareGuess';
import { guardableHandIndices } from '../attack/guard';
import { buildRearrangeSigniArrangement } from '../ui/rearrangeSigniUi';
import { fieldDownCandidates, payFieldDownCost } from '../cost/fieldDownCost';
import {
  choiceActionValue, cpuPayForOption, isDeclineOption, pickCpuAllocatePower, pickCpuChoice, pickCpuEmptySigniZone, pickRiseOntoZone, pickCpuLookReorder, pickCpuRearrange, pickCpuSearch, pickCpuTargets, pickCpuVirusZone,
  type CpuInteractionCtx,
} from './cpuInteraction';
import { REMOVAL_TYPES, removalTargetExists } from './cpuArts';
import { declarationScalingCost, type DeclarationScalingCost } from './cpuDeclarationCost';
import { cardUseEffects } from '../play/cardUseEffects';
import { parseGrowCost } from '../cost/costs';
import { listGrowCandidates } from '../play/growLogic';
import { autoConditionWeight, unmetAutoValue, type AutoCondEnv } from './cpuAutoCondition';
import { isEichiGated, withAttackPhaseEichi } from './cpuEichi';
import { clearTurnEndScopedState } from '../phase/turnScopedState';
import { acAll } from '../../../engine/effectConditions';

/**
 * 🆕**浅い先読み**（§5.7 `S-4`・案A・2026-09-17）＝盤面をコピーして **engine だけで効果を解決**し、結果の盤面を採点する。
 *
 * ■ なぜ要るか＝`S-1` の強さ表は「除去1体＝パワー6000相当」のような**盤面を見ない静的な点数**。
 *   相手の場が空なのに【出】の除去を高く見る／ドローで手札上限を超えるのを見ない、といった場面で外す。
 *   ⇒ **この盤面で実際に解決した結果**で比べる。
 *
 * ■ 範囲（案A の限界）＝効果1つ（とその途中の選択）だけを解決する。**誘発の連鎖・スタック・相手の応答（ガード・ライフバースト）は見ない**
 *   （それは `S-5` の対戦丸ごとのシミュレータの仕事）。解決できない形（未対応の対話・例外・手数超過）は `null`＝呼び出し側は先読み無しの判断に戻す。
 *
 * ■ 規律（§5.6.3）＝判断の材料を作るだけで、**本番の盤面には書かない**。途中の選択は CPU と同じ `cpuInteraction.ts` で答える
 *   （相手が選ぶ対話は、相手の立場で同じ関数に答えさせる）。
 * ⚠**本番の乱数列を消費しない**＝シミュレーション中だけ固定 seed の列に差し替えて戻す。
 */
export interface LookaheadCtx {
  /** 🆕2026-12-29（報告 2f19a33f）＝この盤面から「このターンに勝てる」なら足す点（`cpuLethal.ts`）。渡すと対象・選択肢を先読みの中でも比べる。 */
  goal?: (cpu: PlayerState, opp: PlayerState) => number;
  /** 🆕2026-12-29＝この先読みの対話に出た札（中身が見えた札・`cpuQuietGain.ts`）。 */
  seenRefs?: string;
  /** 🆕2026-12-29＝グロウ用に残すエナ（任意のコスト・支払いのある肢で払うエナの選び方を本番と揃える）。 */
  energyReserve?: CpuInteractionCtx['energyReserve'];
  /** 🆕2027-01-02＝その盤面でグロウ用に残すエナ（`energyReserve` が無いときに引く・`payReserveSim`）。 */
  reserveFor?: (actor: PlayerState) => CpuInteractionCtx['energyReserve'];
  /** 🆕2026-12-28＝伏せた山の並びの何通り目か（「引いて残りは捨てる」手の比較用・省略＝0）。 */
  drawSample?: number;
  /** カード番号 → カード（instance ID でも引ける `InstanceMap` を渡す）。 */
  cardMap: Map<string, CardData>;
  /** instance ID → そのカードの効果（付与を含む）。 */
  effectsOf: (id: string) => readonly CardEffect[];
  /** 場のパワーの計算（`calcFieldPowers`）。省略時は印刷パワー。 */
  powersOf?: (cpu: PlayerState, opp: PlayerState) => Map<string, number>;
  /** 作戦データの「手元に置く価値」（`S-2`）。盤面の採点には使わない。 */
  planBonus?: (id: string) => number;
  turnPhase?: TurnPhase;
  /** 🆕§5.7 `S-7`＝CPU のターンか（省略時 true）。相手ターンの応答（`ATTACK_ARTS_OP`）を先読みするときは false＝engine の「あなたのターンの間」が正しく外れる。 */
  isCpuTurn?: boolean;
  /**
   * 🆕§5.7 `S-9`＝この CPU のポリシー（盤面の重み・閾値）。省略時は `DEFAULT_CPU_POLICY`。
   * ⚠**席ごとに違うものが来る**（自己対戦の A/B）＝ここから先で `BOARD_WEIGHTS` を直接読まない。
   */
  policy?: CpuPolicy;
  /** 🆕2026-10-25＝場を離れたときの【自】を解決している最中（`applyLeaveTriggersSim` の入れ子を1段に止める）。 */
  inLeaveTrigger?: boolean;
  /**
   * 🆕§5.7 `S-18`＝**その盤面で次のグロウのコストを払えるか**（`cpuGrowReserve` の予約＝人間と同じ支払い判定）。
   * ⚠**渡さなければこの項は 0**（採点は従来どおり）＝`cpuTurnAction` が渡す。
   * 🔑**「グロウ先が無い」と「払えない」を分ける**＝前者は `undefined` を返す（加点も減点もしない）。
   */
  canPayNextGrow?: (st: PlayerState) => boolean | undefined;
  /**
   * 🆕2026-10-26＝カード番号 → 効果（実戦の `effectsMap`）。渡すと先読みの効果解決にも保護・常時効果（「対戦相手の効果を受けない」等）を入れる
   *   （`simProtection`・材料は実戦のスタック解決と同じ `effectProtectionMaterials`）。
   */
  effectsMap?: Map<string, CardEffect[]>;
  /**
   * 🆕2026-12-06（CPU観戦の報告 `f5be9bb8`＝相手のアタックフェイズに意味のない《ドーピング》）＝
   *   **「ターン終了時まで」のパワー修正はこのターンのバトルにしか効かない**として採点する（相手ターンの応答窓の先読み）。
   *   🔴旧＝+3000 を永続の強さとして数え、**ダウンしていて殴ってこない**シグニとの正面の勝ち負け（`laneWin`）が
   *     ひっくり返っただけで「得」に見えた。
   *   ⇒ 場の点数・レーンの勝ち負けは `temp_power_mods` を外したパワーで数え、代わりに
   *     **このターンにアタックできる相手のシグニとのバトルで、自分のシグニがバニッシュされるか**をいまのパワーで数える（`thisTurnBattle`）。
   *   ⚠パワー0以下になったシグニ（ルール処理で場から消える）は**いまのパワー**で判定する＝マイナス修正の価値は残る。
   */
  expireTurnPowerMods?: boolean;
  /**
   * 🆕2026-12-19（CPU観戦の報告 383b8db0／b59458ce）＝**このターンはアタックフェイズが無い**（先攻の1ターン目・アタックフェイズのスキップ）。
   *   立っていれば「このターンに殴れる」ことの点（`turnDamage`・`battleDoomedOpp`・`lethalValue`）を数えない。
   *   🔴旧＝先攻1ターン目に《ダウン》の【起】を「アタック1回ぶんの損」と数えて使わなかった。
   */
  noAttackPhase?: boolean;
  /** 🆕2026-12-28＝進行中のアタックを済ませた盤面を作っている最中（入れ子にしない）。 */
  inPendingAttack?: boolean;
  /** 🆕2026-12-19＝自分のカードのうちトラッシュを使う効果を持つ割合（0〜1・`trashFuelOf`）。`trashFuelValue` に掛ける。 */
  trashFuel?: number;
  /** 🆕2026-12-19（報告 9787360a）＝その盤面から浅く探索を続けたときの最善の点（`optionalCostSearch`）。渡さなければ直後の盤面だけで比べる。 */
  extend?: (cpu: PlayerState, opp: PlayerState) => number;
}

/** トラッシュを使う効果（回収・蘇生・トラッシュの枚数を条件や量に使う）を持つか。 */
const TRASH_FUEL_RE = /"TRASH_CARD"[^}]*"owner":"self"|"type":"TRASH_(?:HAS|COUNT|CARD)[A-Z_]*"[^}]*"owner":"self"|"location":"trash"[^}]*"owner":"self"/;
/**
 * 🆕2026-12-19（CPU観戦の報告 6e91cc5d＝《グレイブ・メイカー》を使わない）＝**自分のカードのうちトラッシュを使う札の割合**（0〜1）。
 * 🔑見るのは自分のデッキの中身（集合）＝順序は見ない。4枚に1枚以上がトラッシュを使うなら 1。
 */
export function trashFuelOf(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[], charmNotFuel = true): number {
  // 🆕2026-12-29（報告 dff28b9a「トラッシュ活用の少ないデッキなので無駄」）＝【チャーム】にする札は1枚あれば足りる＝枚数が増えても得をしない。
  const textOf = (e: CardEffect) => JSON.stringify(e, charmNotFuel ? (k, v) => (k === 'charm' ? undefined : v) : undefined);
  const ids = [...st.deck, ...st.hand, ...st.trash, ...st.energy, ...st.lrig_deck, ...st.field.lrig, ...st.field.signi.flatMap(z => z ?? [])];
  if (ids.length === 0) return 0;
  const memo = new Map<readonly CardEffect[], boolean>();
  const uses = ids.filter(id => {
    const effs = effectsOf(id);
    let v = memo.get(effs);
    if (v === undefined) { v = effs.some(e => e.effectType !== 'LIFE_BURST' && TRASH_FUEL_RE.test(textOf(e))); memo.set(effs, v); }
    return v;
  }).length;
  return Math.min(1, (uses / ids.length) * 4);
}

/** 同じ【常】が2つ働いても結果が変わらないもの。 */
const NON_STACKING = new Set<string>(['BLOCK_ACTION', 'BANISH_REDIRECT']);

/** アタック時の【自】が要求する「このターンのスペル使用回数」（無ければ 0）。 */
const spellCountMemo = new WeakMap<CardEffect, number>();
function attackSpellCountOf(e: CardEffect): number {
  let v = spellCountMemo.get(e);
  if (v === undefined) {
    v = 0;
    if (e.effectType === 'AUTO' && e.timing?.includes('ON_ATTACK_SIGNI')) {
      const m = JSON.stringify(e).match(/\{"type":"SPELL_USED_THIS_TURN"[^}]*\}/);
      const c = m ? JSON.parse(m[0]) as { owner?: string; minCount?: number } : null;
      if (c && c.owner === 'self') v = c.minCount ?? 1;
    }
    spellCountMemo.set(e, v);
  }
  return v;
}

/**
 * 🆕2026-12-28（報告 c14bea4c）＝**場のシグニが「あなたのセンタールリグがアタックしたとき、そのルリグをアップする」を持つ数**
 *   （《大盾　アキレウス》＝自分をトラッシュに置く・《極盾　アイアース》＝支払いなし）＝1体につきルリグのアタックが1回増える。
 */
function signiLrigReattacks(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[]): number {
  const upsLrig = (a: unknown): boolean => {
    const n = a as { type?: string; target?: { type?: string; owner?: string }; steps?: { type?: string; id?: string; then?: unknown }[] };
    if (n?.type === 'UP') return n.target?.type === 'LRIG' && n.target.owner === 'self';
    return n?.type === 'SEQUENCE' && n.steps?.length === 2 && n.steps[0].type === 'STUB' && n.steps[0].id === 'OPTIONAL_TRASH_SELF'
      && n.steps[1].type === 'CONDITIONAL' && upsLrig(n.steps[1].then);
  };
  return st.field.signi.reduce((sum, z) => {
    const top = z?.at(-1);
    return sum + (top && effectsOf(top).some(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_ATTACK_LRIG')
      && e.triggerScope === 'any_ally' && !acAll(e) && !e.cost && upsLrig(e.action) && usedCount(st.actions_done, e) === 0) ? 1 : 0);
  }, 0);
}

/**
 * 🆕2026-12-29＝**このシグニが「アタックしたとき、あなたのシグニをアップする」（支払い・選択なし）でアップできる仲間の数**
 *   （《ウィグナー》英知＝１１＝《シュレデ》をすべて）。`works` は条件を満たすかの判定。先にアタックした仲間がもう1回アタックできる。
 */
function allyUpCount(
  st: PlayerState, zi: number, effs: readonly CardEffect[], cardMap: Map<string, CardData>, works: (e: CardEffect) => boolean,
): number {
  let best = 0;
  for (const e of effs) {
    if (e.effectType !== 'AUTO' || !e.timing?.includes('ON_ATTACK_SIGNI') || (e.triggerScope ?? 'self') !== 'self' || e.cost) continue;
    if (e.action.type !== 'UP' || usedCount(st.actions_done, e) > 0 || !works(e)) continue;
    const t = (e.action as { target?: { type?: string; owner?: string; count?: number | 'ALL'; filter?: Parameters<typeof matchesFilter>[1] } }).target;
    if (t?.type !== 'SIGNI' || t.owner !== 'self') continue;
    const { excludeSelf: _self, ...rest } = (t.filter ?? {}) as { excludeSelf?: boolean } & Record<string, unknown>;
    const allies = st.field.signi.filter((z, i) => i !== zi && z?.length && matchesFilter(cardOf(cardMap, z.at(-1)!), rest as Parameters<typeof matchesFilter>[1])).length;
    best = Math.max(best, t.count === 'ALL' ? allies : Math.min(allies, t.count ?? 1));
  }
  return best;
}

/** センタールリグが「アタックしたとき、このルリグをアップする」（支払い・条件なし）を持つか。 */
function lrigReattacks(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[]): boolean {
  const top = st.field.lrig.at(-1);
  if (!top) return false;
  const effs = [...effectsOf(top), ...lrigStoreEffects(st)];
  return effs.some(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_ATTACK_LRIG') && !acAll(e)
    && e.action.type === 'UP' && (e.action as { target?: { type?: string; owner?: string } }).target?.type === 'LRIG'
    && (e.action as { target?: { owner?: string } }).target?.owner === 'self'
    && usedCount(st.actions_done, e) === 0);
}

/**
 * 🆕2027-01-02（CP-08）＝**シグニをトラッシュに置いてルリグをアップする能力**（《アーク・オーラ》《ＰＲ-461》＝1体・`WXK11-052`＝2体）で、あと何回アタックできるか。
 * 🔴旧＝1回としか数えず、アークオーラ軸が《アーク・オーラ》を一度も使わなかった。トラッシュに置くシグニは先にアタックできる（ルリグのアタックはそのあと）。
 */
function lrigReattacksBySacrifice(st: PlayerState, effectsOf: (id: string) => readonly CardEffect[]): number {
  const top = st.field.lrig.at(-1);
  if (!top) return 0;
  type Step = { type?: string; target?: { type?: string; owner?: string; count?: unknown } };
  let best = 0;
  for (const e of [...effectsOf(top), ...lrigStoreEffects(st)]) {
    if (e.effectType !== 'AUTO' || !e.timing?.includes('ON_ATTACK_LRIG') || (e.triggerScope ?? 'self') !== 'self' || acAll(e) || e.cost) continue;
    if (e.action.type !== 'CHOOSE') continue;
    for (const c of (e.action as unknown as { choices: { action?: { type?: string; steps?: Step[] } }[] }).choices) {
      const [cost, up] = c.action?.type === 'SEQUENCE' && c.action.steps?.length === 2 ? c.action.steps : [];
      if (cost?.type !== 'TRASH' || cost.target?.type !== 'SIGNI' || cost.target.owner !== 'self' || typeof cost.target.count !== 'number') continue;
      if (up?.type !== 'UP' || up.target?.type !== 'LRIG' || up.target.owner !== 'self') continue;
      const bodies = st.field.signi.filter(z => z?.length).length;
      best = Math.max(best, e.usageLimit === 'once_per_turn' ? Math.min(1, Math.floor(bodies / cost.target.count)) : Math.floor(bodies / cost.target.count));
    }
  }
  return best;
}

const STEP_CAP = 40;

/**
 * 盤面の採点の重み（パワー換算）。`S-6` の自己対戦で調整する対象。
 * 🔴**実体は `cpuPolicy.DEFAULT_CPU_POLICY.boardWeights`**（§5.7 `S-9`）＝**値をここに書かない**。
 * ⚠`evaluateBoard` は**ポリシーが来ればそちらを使う**ので、この定数は「既定値の別名」でしかない。
 */
export const BOARD_WEIGHTS = DEFAULT_CPU_POLICY.boardWeights;

const clone = <T>(v: T): T => structuredClone(v);

/**
 * 🆕🔴**先読みのカンニングを塞ぐ**（§5.7 `S-16` の前提・2026-09-20）。
 *
 * ■ 何が漏れていたか＝`simulateEffect` は実 state を `structuredClone` して engine に渡すので、
 *   `execDraw`（`effectExecutor.ts`）が **`state.deck.slice(0, n)`＝本物の山の一番上**を引く。
 *   ⇒ CPU は「ドローの結果」を**正解で**先読みし、それを選択の点数に使っていた（相手の山も同じ＝ミル・デッキ公開）。
 * ■ 線引き（PLAN §5.7.0 ユーザー決定）＝**山の中身（集合）は知ってよい／山の順序は見てはいけない。**
 *   ⇒ **先読み用のコピーだけ山を混ぜる**（集合はそのまま＝サーチの価値は変わらない）。
 * 🔴**決定論は保つ**＝seed は**盤面から決める**（`boardSeed`）＝同じ盤面なら必ず同じ混ぜ方＝同じ手を選ぶ
 *   （`S-9` の A/B と実機シナリオの再現性の前提）。⚠`Math.random` で混ぜない。
 * ⚠**seed は「見てよい情報」だけから作る**（山の順序を入れると、順序が変われば手が変わる＝別の形の漏れ）。
 * ⚠**ライフクロスは混ぜない**＝順序は誰も選べず、クラッシュは engine が末尾から取る（先読みで有利にならない）。
 */
function boardSeed(cpu: PlayerState, opp: PlayerState, turnPhase: string): number {
  // FNV-1a（見えている情報だけ＝手札・場・エナ・トラッシュの枚数と並び、山は**枚数だけ**）。
  const parts = [
    turnPhase, cpu.hand.join(','), opp.hand.length, cpu.energy.join(','), opp.energy.join(','),
    cpu.field.signi.map(z => z?.at(-1) ?? '-').join(','), opp.field.signi.map(z => z?.at(-1) ?? '-').join(','),
    cpu.field.lrig.at(-1) ?? '-', opp.field.lrig.at(-1) ?? '-',
    cpu.deck.length, opp.deck.length, cpu.life_cloth?.length ?? 0, opp.life_cloth?.length ?? 0,
    cpu.trash.length, opp.trash.length,
  ].join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < parts.length; i++) {
    h ^= parts.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * 山の順序を伏せたコピー（**集合は変えない**）。
 * 🔑**正準順（instance ID の昇順）に並べ直してから混ぜる**＝結果が**山の中身だけ**の関数になる
 *   （並べ直さないと、混ぜた結果が本物の並びに依存する＝順序が判断にわずかに残る）。
 * ⚠**先読み用のコピーにだけ使う**（本番の山は触らない）。
 */
export function hideDeckOrder(state: PlayerState, seed: number): PlayerState {
  if (state.deck.length <= 1 && (state.life_cloth?.length ?? 0) <= 1) return state;
  const prev = currentRng();
  setRng(mulberry32(seed));
  try {
    const deck = shuffle([...state.deck].sort());
    // 🆕2026-12-22＝自分のライフクロスも裏向き＝並びは見ない（中身の集合は変えない）。
    return { ...state, deck, life_cloth: shuffle([...(state.life_cloth ?? [])].sort()) };
  } finally {
    setRng(prev);
  }
}

/**
 * 🆕2026-12-22（報告 21005173「CPU の宣言が当たりすぎる」と同じ原因）＝**相手の非公開の札を伏せたコピー**（先読み用）。
 * 🔴旧＝相手側も山の順序だけを混ぜていた＝**相手の手札とライフクロスは実物のまま**＝「手札を1枚捨てさせ、それがシグニなら〜」を
 *   相手の本当の手札で解いて、得かどうかを正解つきで決めていた。
 * 🔑手札・山・ライフクロスの札を1つに合わせて配り直す（枚数は変えない）。`refs`＝対話が候補として挙げている札などの文字列＝
 *   そこに出てくる札は CPU に見えているので動かさない（動かすと答えた札が元の場所に無く、解決もできない）。
 */
export function hideOpponentCards(state: PlayerState, seed: number, refs = ''): PlayerState {
  const known = (id: string) => {
    const at = refs.indexOf(id);
    return at >= 0 && !/\d/.test(refs[at + id.length] ?? '');
  };
  const life = state.life_cloth ?? [];
  const pool = [...state.hand, ...state.deck, ...life].filter(id => !known(id)).sort();
  const prev = currentRng();
  setRng(mulberry32(seed));
  try {
    const mixed = shuffle(pool);
    let i = 0;
    const deal = (zone: readonly string[]) => zone.map(id => (known(id) ? id : mixed[i++]));
    const hand = deal(state.hand);
    const life_cloth = deal(life);
    return { ...state, hand, life_cloth, deck: shuffle(deal(state.deck)) };
  } finally {
    setRng(prev);
  }
}

/** 対話の先読みで「CPU に見えている札」を拾う材料（`hideOpponentCards` の `refs`）。 */
function visibleRefs(pending: PendingInteractionDef, ctx: ExecCtx): string {
  return JSON.stringify([pending, ctx.lastProcessedCards ?? [], ctx.storedTargetCards ?? []]);
}

/**
 * 場のシグニの実効パワー（採点用）。⚠**`Infinity` を上限値へ丸める**＝丸めないと
 * `fieldValue(cpu) - fieldValue(opp)` が両側 `∞` のときに **`NaN`** になり、
 * 比較が全部 false に化けて**候補が1つも選ばれない**（例外も出ない）。
 * 🔑`cardStrength` が印字 `∞` に使っている `1e6` と同じ値に揃える。
 * ⚠**名前に固有の接頭辞を付ける**＝`POWER_CAP` だと **STUB id（`WX22-022` の `POWER_CAP`）と衝突して**
 *   `npm run census:stubs` がこの行を「その STUB の消費地点」として誤って数える（2026-09-20 実測。`O-147` と同型の罠）。
 *   ⚠**接頭辞を足すだけでは逃げられない**（照合は部分一致＝`SCORING_POWER_CAP` でも当たった）⇒ **camelCase にして大文字の STUB id 空間から出す。**
 */
const scoringPowerCap = 1e6;
function scoringPowerOf(top: string, ctx: LookaheadCtx, powers?: Map<string, number>): number {
  const fromMap = powers?.get(top);
  if (fromMap !== undefined) return Number.isFinite(fromMap) ? fromMap : scoringPowerCap;
  const raw = (cardOf(ctx.cardMap, top) ?? ctx.cardMap.get(top))?.Power ?? '';
  return raw === '∞' ? scoringPowerCap : (parseInt(raw, 10) || 0);
}

/** 割る枚数の見積もり（`crashLanesOf`）の材料を先読みの文脈から作る。 */
export function crashCtxOf(ctx: LookaheadCtx, powers: Map<string, number> | undefined): CrashLaneCtx {
  return {
    cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, effectsOf: ctx.effectsOf, powers,
    attackBans: (ctx.policy ?? DEFAULT_CPU_POLICY).attackLimitAware > 0,
    sideAttacks: (ctx.policy ?? DEFAULT_CPU_POLICY).extraAttackPaths > 0,
    powerOf: id => scoringPowerOf(id, ctx, powers),
  };
}

/** エナ `n` 枚の数え方＝`energyPlentyAt` 枚まで満額・超えた分は `energyPlentyScale` 倍（余ったエナは使い切れない）。 */
export function energyUnits(n: number, pol: Pick<CpuPolicy, 'energyPlentyAt' | 'energyPlentyScale'>): number {
  const at = pol.energyPlentyAt;
  return at > 0 && n > at ? at + (n - at) * pol.energyPlentyScale : n;
}

/** 手札の【ガード】の値段の倍率（`guardLowLife`）＝ライフ0なら守れないルリグアタックで負ける。 */
export const guardLifeScale = (life: number): number => (life <= 0 ? 8 : life === 1 ? 3 : 1);

/**
 * 🆕2026-12-28（CPU観戦の報告 575a8608＝《コードメイズ　テッサク》で空いた正面を塞がない）＝
 * **アタックを宣言した相手のシグニとのバトルを済ませた盤面**（宣言していなければそのまま）。
 * 🔴旧＝宣言した相手はもうダウンしている＝「殴ってこないシグニ」としか見えず、アタックを受け止める・無効にする得が0点だった。
 * ■ 効果で移動した印（`zone_moved_just`）の自分の【自】はバトルの前に解く（実戦と同じ順）。
 * 割る枚数（【ダブルクラッシュ】【アサシン】【ランサー】・アタックできない等）は採点と同じ `crashLanesOf`。⚠ライフバースト・バニッシュ時の【自】は解かない。
 */
function afterPendingAttack(cpu0: PlayerState, opp0: PlayerState, ctx: LookaheadCtx): [PlayerState, PlayerState] {
  const pend = opp0.pending_signi_battle;
  if (!pend || (ctx.isCpuTurn ?? true) || ctx.inPendingAttack || (ctx.policy ?? DEFAULT_CPU_POLICY).pendingAttackAware <= 0) return [cpu0, opp0];
  let cpu = cpu0;
  let opp: PlayerState = { ...opp0, pending_signi_battle: undefined };
  const attacker = signiStackAt(opp, pend.zoneIndex)?.at(-1);
  if (!attacker || opp0.cancel_current_signi_attack) return [cpu, opp];
  for (const moved of ctx.effectsMap ? cpu.zone_moved_just ?? [] : []) {
    const { entries } = collectZoneMovedTriggers({
      hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: 'opp', turnPhase: ctx.turnPhase ?? 'ATTACK_SIGNI',
      effectsMap: ctx.effectsMap!, cardMap: ctx.cardMap, genId: () => 'sim',
    }, moved, cpu, opp, 'cpu', 'opp');
    for (const e of entries) {
      const r = e.playerId === 'cpu' && e.effect && simulateEffect(e.effect, e.cardNum, cpu, opp, { ...ctx, inLeaveTrigger: true, inPendingAttack: true });
      if (r) { cpu = r.cpu; opp = r.opp; }
    }
  }
  cpu = { ...cpu, zone_moved_just: null };
  const powers = ctx.powersOf?.(cpu, opp);
  if (scoringPowerOf(attacker, ctx, powers) <= 0) return [cpu, opp];
  const lane = pend.targetOpZone === undefined ? crashLanesOf(opp, cpu, crashCtxOf(ctx, powers))[pend.zoneIndex] : undefined;
  const facing = lane?.via === 'assassin' ? undefined : cpu.field.signi[pend.targetOpZone ?? 2 - pend.zoneIndex]?.at(-1);
  if (facing && battleOutcome(scoringPowerOf(attacker, ctx, powers), scoringPowerOf(facing, ctx, powers)).banishDefender
    && !(ctx.effectsMap && isBattleBanishImmune(facing, cpu, opp, false, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI'))) {
    cpu = banishDestination(removeFromField(facing, cpu), opp, facing, { cardMap: ctx.cardMap }).state;
  }
  const n = opp0.no_damage_current_signi_attack || lane?.via === 'side' ? 0 : lane?.count ?? 0;
  if (n > 0) {
    const crashed = cpu.life_cloth.slice(-n);
    cpu = { ...cpu, life_cloth: cpu.life_cloth.slice(0, cpu.life_cloth.length - crashed.length), energy: [...cpu.energy, ...crashed] };
  }
  return [cpu, opp];
}

/**
 * 盤面の採点＝**CPU から見た有利さ**（パワー換算）。
 * 場のシグニの強さ（効果の点数＋パワーの一部）の差＋ライフ・手札・エナの枚数差
 * ＋**正面が空いているシグニの数の差**（正面が空いていればライフへアタックが通る）
 * ＋🆕**バトルに勝てているレーンの数の差**。
 * ⚠盤面は左右反転＝ゾーン `zi` の正面は相手の `2 - zi`（engine 共通規約・`facingSigniPower` と同じ）。
 *
 * 🆕🔴**§5.7 `S-10`（2026-09-20）＝パワーを「線形」から「閾値」へ移した。**
 *
 * ■ 何が壊れていたか（ユーザー指摘「パワーを上げる効果を過剰に使う」）＝同じ「+3000」を2つの層が**4倍違う値**で数えていた。
 *   **使う前**＝`cpuCardStrength.WEIGHTS.powerUp = 0.25` ⇒ 750点／**使った後**＝ここが実効パワーを**係数1.0**で加算 ⇒ 3000点。
 *   `scoreEffectGain`／`scoreCardUseGain` は「使った後 − 使う前」なので、**パワーを上げる効果は必ず満額の得**に見えていた
 *   （+3000 が `openLane`(3000) と同値・ライフ 0.43枚ぶん）。
 * 🔴**係数を下げるだけでは直らない**＝線形であるかぎり「十分大きいバフは常に得」が残る。
 *   **パワーの価値は本来 閾値関数**＝バトルの勝敗が反転しなければ（除去圏を跨がなければ）**ほぼ 0**。
 * ⇒ ①生パワーは `fieldPowerScale`（既定 0.25＝`cardStrength` 側と揃えた）まで落とし、
 *    ②**離散の項** `laneWin`（正面とのバトルに勝てているレーン数の差）を置く。
 * 🔑**これは「一時バフと永続バフが同点」という第3の歪みも同時に薄める**＝勝敗が反転しないバフは 0 点になる。
 * ⚠**除去圏（「パワー○以下」593効果）の閾値跨ぎは第2段**（未実装＝`S-10` の登録票③）。
 * ⚠**旧挙動は `CPU_POLICIES['legacy-power']` で再現できる**（A/B の A 側）。
 */
/** 効果による敗北（勝利）の点。ほかのどの得損よりも大きい。 */
const DEFEAT_SCORE = 1e9;

/**
 * 🆕2027-01-02＝**相手のアーツステップで使う採点の材料**。相手の番なので「このあと殴られて通るダメージ」をライフ1枚と同じ重みで数え、
 *   ターン終了時に消える修正は消して見る。🔑アーツを使うかどうか（`cpuArts.defenseArtsGain`）と、使ったあとの選択・支払い
 *   （`cpuInteractionRespond`）が**同じ1本**を使う＝🔴旧＝後者だけ普段の採点で、使うと決めたアーツの支払いを断って無駄にしていた。
 */
export function defenseScoringCtx(look: LookaheadCtx): LookaheadCtx {
  const policy = look.policy ?? DEFAULT_CPU_POLICY;
  return { ...look, isCpuTurn: false, expireTurnPowerMods: true, policy: { ...policy, boardWeights: { ...policy.boardWeights, turnDamage: policy.boardWeights.life } } };
}

export function evaluateBoard(cpu0: PlayerState, opp0: PlayerState, ctx0: LookaheadCtx): number {
  // 🆕2027-01-02＝効果で敗北した盤面は、ほかの得があっても負け。🔴旧＝印を見ず、ライフ0で《幻竜　ダハーカ》を出して自分で負けていた。
  if ((cpu0.defeated || opp0.defeated) && (ctx0.policy ?? DEFAULT_CPU_POLICY).defeatAware > 0) return cpu0.defeated ? -DEFEAT_SCORE : DEFEAT_SCORE;
  if (ctx0.goal) return ctx0.goal(cpu0, opp0) + evaluateBoard(cpu0, opp0, { ...ctx0, goal: undefined });
  // 🆕2026-12-29＝解決の途中で変わったレベル・カードを当てて採点する（`levelAware`）。
  const ctx = lookaheadView(ctx0, cpu0, opp0);
  // 🆕2026-12-28（報告 c72bd49a）＝このターン中に必ず失う手札・エナ・ライフは、もう無いものとして数える（`pendingSelfLoss`）。
  const settle = (st: PlayerState) => (ctx.policy ?? DEFAULT_CPU_POLICY).pendingSelfLoss > 0
    ? withPendingSelfLoss(st, id => (cardOf(ctx.cardMap, id) ?? ctx.cardMap.get(id))?.Guard === '1') : st;
  // 🆕2026-12-28（報告 575a8608）＝進行中の相手のシグニのアタックは、このあとのバトルまで済んだ盤面で採点する（`pendingAttackAware`）。
  const [cpuB, oppB] = afterPendingAttack(cpu0, opp0, ctx);
  // 🆕2026-12-29＝「アタックフェイズの間、このシグニのレベルは１～９として扱う」を、場に出す時点の採点から見る（`eichiAware`）。
  const eichiOn = (ctx.policy ?? DEFAULT_CPU_POLICY).eichiAware > 0;
  const eichi = (st: PlayerState) => (eichiOn ? withAttackPhaseEichi(st, ctx.cardMap) : st);
  const cpu = eichi(settle(cpuB)), opp = eichi(settle(oppB));
  // 🆕§5.7 `S-9`＝席ごとのポリシー（無ければ既定）。⚠`BOARD_WEIGHTS` を直接読むと A/B が効かない。
  const W = ctx.policy?.boardWeights ?? BOARD_WEIGHTS;
  const powersNow = ctx.powersOf?.(cpu, opp);
  // 🆕2026-12-06＝`expireTurnPowerMods`＝**ターン終了時に消えるものを消した盤面**のパワー（場の点数・レーンの勝ち負け用）。
  //   🔑消し方は実戦のターン終了と同じ1本（`clearTurnEndScopedState`）＝ここで手書きしない。
  //   🆕2026-12-25（CP-18）＝自分のターンも同じ（`tempPowerExpire`）。🔴旧＝もう勝てるバトルしか無いのに「ターン終了時まで＋2000」のためにスペルを使った。
  const powers = (ctx.expireTurnPowerMods || ((ctx.policy ?? DEFAULT_CPU_POLICY).tempPowerExpire > 0 && (ctx.isCpuTurn ?? true))) && (cpu.temp_power_mods?.length || opp.temp_power_mods?.length)
    ? ctx.powersOf?.(clearTurnEndScopedState(cpu), clearTurnEndScopedState(opp)) : powersNow;
  /**
   * そのゾーンに**生きている**シグニ（無ければ `undefined`）。
   * 🆕🔴**パワー0以下は「居ない」として数える**（§5.7 `S-10`・2026-09-20）＝
   *   公式ルールのルール処理でバニッシュされる（`powerZeroBanishCandidates`＝`resolveSigniBattle.ts:1840`＝`power > 0` なら対象外）。
   *   🔑**パワーマイナスの価値の本体はここ**＝`fieldPowerScale` を 0.25 に落としたぶん、
   *   「0 まで落として消す」が安く見えてしまうのを、**0 を跨いだ瞬間に満額（場から消える＋正面が空く）**にして取り戻す。
   *   ⚠`evaluateBoard` は**ルール処理を回した後の盤面を見ているわけではない**（`simulateEffect` は効果1つだけ）ので、
   *   ここで先回りして数えないと**「0 以下にした」ことが1点も評価されない**。
   */
  const topOf = (st: PlayerState, zi: number) => {
    const top = st.field.signi[zi]?.at(-1);
    if (!top) return undefined;
    return scoringPowerOf(top, ctx, powersNow) > 0 ? top : undefined;
  };
  /** 場の1体の点数＝**効果の点数は満額・生パワーは `fieldPowerScale` 倍**（`S-10`）。 */
  // 🆕2026-12-14（バグ報告 c888a4a5）＝**ターン終了時にトラッシュする予定のシグニ**（`turn_end_field_trash_targets`）は
  //   場に残らない＝パワーの分を数えず、効果の点数（このターンに使える【起】など）だけ（`turnEndTrashValue`）。
  //   🔴旧＝《ドライ＝アリサエマ》の【出】で「トラッシュから出してターン終了時にトラッシュ」のシグニを選ぶとき、
  //     パワーの大きいツヴァイ＝ラボナ（相手に対象がいない【出】）を選び、自分をトラッシュに置いて－する【起】の札を選ばなかった。
  const turnEndTrashOn = (ctx.policy ?? DEFAULT_CPU_POLICY).turnEndTrashValue > 0;
  // 🆕2026-12-14（バグ報告 5af7b64c）＝クロスしていないシグニの【クロス〜】は働かない＝点数に数えない（`crossAwareEval`）。
  //   🔴旧＝常に数えた＝クロスして並べても並べなくても同じ点＝並べる得が見えなかった。
  const crossAware = (ctx.policy ?? DEFAULT_CPU_POLICY).crossAwareEval > 0;
  const condAware = (ctx.policy ?? DEFAULT_CPU_POLICY).condAwareEval > 0;
  const condProgressW = (ctx.policy ?? DEFAULT_CPU_POLICY).conditionProgressValue;
  const signiValue = (st: PlayerState, zi: number) => {
    const top = topOf(st, zi);
    if (!top) return 0;
    const effs = ctx.effectsOf(top);
    const crossOk = crossAware && effs.some(e => e.crossOnly) && !collectCrossStates(st, ctx.cardMap)[zi]
      ? effs.filter(e => !e.crossOnly) : effs;
    // 🆕2026-12-19（報告 a9e346bd）＝条件つきの【常】は、どちらのターンでも条件を満たさないなら働かない（`condAwareEval`）。
    //   🔴旧＝「場に《原槍　エナジェ》があるかぎり」を相方がいなくても満額で数えた＝相方と並べる得が見えなかった。
    const them = st === cpu ? opp : cpu;
    // 🆕2026-12-19（報告 a9e346bd）＝「相手は〜できない」「バニッシュされる場合〜」の【常】は2体目の同じ札では増えない＝1体ぶんだけ数える。
    const dup = condAware && [0, 1, 2].some(z => z < zi && topOf(st, z) !== undefined && ctx.effectsOf(topOf(st, z)!) === effs);
    const noStack = dup ? crossOk.filter(e => e.effectType !== 'CONTINUOUS' || !NON_STACKING.has(e.action.type)) : crossOk;
    // 🆕2026-12-29＝「英知＝N」は【自】【起】も、いまの場の合計が合わなければ働かない（`eichiAware`）。
    //   🔴旧＝「英知＝１１：アタックしたとき」を合計に関わらず満額で数えた＝合計を合わせて並べる得が見えなかった。
    const conditional = (e: CardEffect) => (e.effectType === 'CONTINUOUS' || (eichiOn && isEichiGated(e))) && !!acAll(e);
    const working = condAware && noStack.some(conditional)
      ? noStack.filter(e => !conditional(e)
        || checkActiveCondition(acAll(e)!, st, them, true, ctx.cardMap, top, powersNow)
        || checkActiveCondition(acAll(e)!, st, them, false, ctx.cardMap, top, powersNow))
      : noStack;
    // 🆕2026-12-20（CPU観戦の報告 03e1dc29）＝「正面のシグニがアタックしたとき」は正面にシグニがいなければ働かない（壁に置く得）。
    const facing = !condAware || topOf(them, 2 - zi) !== undefined ? working
      : working.filter(e => !(e.effectType === 'AUTO' && e.timing?.length && e.timing.every(t => t === 'ON_FRONT_SIGNI_ATTACK')));
    // 🆕2026-12-29＝条件つきの【自】は、合っていない分を引く（`autoCondAware`）。
    const autoEnv: AutoCondEnv | undefined = (ctx.policy ?? DEFAULT_CPU_POLICY).autoCondAware > 0
      ? { me: st, them, cardMap: ctx.cardMap, id: top, powers: powersNow, effectsMap: ctx.effectsMap } : undefined;
    const effectPart = effectValueOf(facing, 'field', ctx.policy) - (autoEnv ? unmetAutoValue(facing, autoEnv, ctx.policy) : 0)
      // 🆕2026-12-25（CP-16）＝枚数の条件は達成度で数える（`conditionProgressValue`）。⚠外した【常】も見る＝`noStack` から。
      + (condProgressW > 0 && st === cpu ? conditionAdjust(noStack, st, ctx.cardMap, ctx.policy,
        c => checkActiveCondition(c as NonNullable<CardEffect['activeCondition']>, st, them, true, ctx.cardMap, top, powersNow)
          || checkActiveCondition(c as NonNullable<CardEffect['activeCondition']>, st, them, false, ctx.cardMap, top, powersNow)) * condProgressW : 0);
    const allyUpW = (ctx.policy ?? DEFAULT_CPU_POLICY).allyUpValue;
    const allyUp = allyUpW > 0 ? allyUpW * allyUpCount(st, zi, facing, ctx.cardMap,
      e => (!acAll(e) || checkActiveCondition(acAll(e)!, st, them, true, ctx.cardMap, top, powersNow, undefined, 'ATTACK_SIGNI'))
        && (!autoEnv || autoConditionWeight(e, autoEnv) >= 1)) : 0;
    if (turnEndTrashOn && (st.turn_end_field_trash_targets ?? []).includes(top)) return effectPart + allyUp;
    return scoringPowerOf(top, ctx, powers) * W.fieldPowerScale + effectPart + allyUp;
  };
  // 🆕2026-10-26＝チアゾーンのシグニ（チアガール）は能力が働く＝効果の点数だけ数える（パワー・レーンは無い）。`cheerValue`。
  const cheerOn = (ctx.policy ?? DEFAULT_CPU_POLICY).cheerValue > 0;
  const cheerValue = (st: PlayerState) => cheerOn && st.field.cheer ? effectValueOf(ctx.effectsOf(st.field.cheer), 'field', ctx.policy) : 0;
  const fieldValue = (st: PlayerState) => [0, 1, 2].reduce((sum, zi) => sum + signiValue(st, zi), 0) + cheerValue(st);
  // ⚠**空き判定も `topOf` を通す**＝パワー0以下のシグニが正面に残っていると「塞がっている」と誤読する。
  /**
   * 🆕§5.7 `S-18`＝**次のターンの制約**。①次のグロウが払えるか ②手札が0（③【ガード】の温存は下の自分側だけの項）。
   * 🔑**1ply 伸ばして相手のターンを読むより安くて外しにくい**（相手の手札は非公開＝どのみち近似になる）。
   * 🔴**左右対称に数える**（差で見る）＝片側だけに掛けると**鏡合わせの盤面で点差が付く**（golden `§5.7 S-10` が検出）。
   * ⚠見ているのは**公開情報だけ**（手札の**枚数**・エナ・ルリグ）。
   */
  const nextTurnValue = (st: PlayerState) => {
    let v = 0;
    // 🔴**この項の意味は「今ターンのグロウを確保できているか」**（`cpuGrowReserve` と同じ狙い）＝
    //   **すでにグロウしたなら「確保済み」として満額**を与える。
    //   ⚠**グロウ直後を 0 にすると、グロウそのものが「損」に見えて探索がグロウを選ばなくなる**（2026-09-20 実測）。
    const grown = st.actions_done?.includes('GROW') ?? false;
    const growOk = grown ? true : ctx.canPayNextGrow?.(st);
    if (growOk === true) v += W.growReady;
    if (st.hand.length === 0) v += W.handEmpty;
    return v;
  };
  /**
   * 🆕§5.7 `S-18`＝**手札の【ガード】の温存**（`keepGuards` 枚まで）。
   * ⚠**自分側だけ**＝相手の手札の中身は**非公開**（枚数しか見てよくない）＝相手側で数えるとカンニングになる。
   */
  const guardValue = (st: PlayerState) => {
    const guards = st.hand.filter(id => (cardOf(ctx.cardMap, id) ?? ctx.cardMap.get(id))?.Guard === '1').length;
    return Math.min(guards, ctx.policy?.keepGuards ?? DEFAULT_CPU_POLICY.keepGuards) * W.guardKept
      * ((ctx.policy ?? DEFAULT_CPU_POLICY).guardLowLife > 0 ? guardLifeScale(st.life_cloth.length) : 1);
  };
  /**
   * 🆕2026-09-22＝**ルリグデッキに残っているアーツの価値**（`artsKept`・自分側だけ）。
   * 🔴これが無いとアーツを使うことが**タダ**に見え、探索が「少しでも点が上がるアーツ」を撃ち尽くす（バグ報告 `aa903772`）。
   */
  //   🆕2026-09-28＝**アシストルリグも同じ値段**（ユーザー指示「アシストグロウは実質アーツ」）。
  //   🔴無いとアシストグロウがタダに見え、探索が「1枚引いて1枚捨てる」程度の得でも使い切る（実機で観測＝除去の対象がいないのにハウリング）。
  //   ⚠旧挙動（`legacy-assistgrow`）では数えない（探索に入らないので値段も要らない）。
  const assistAsArts = (ctx.policy ?? DEFAULT_CPU_POLICY).assistGrowAsArts > 0;
  //   🆕2026-12-25（CP-08）＝**メインフェイズにしか使えないアーツは、ライフが減るほど温存の値段を下げる**（`mainArtsLate`）。
  //   相手のターンに身を守れないので、使わずに負ければ0になる。🔴旧＝《グレイブ・ナイト》ほかを抱えたまま負けていた。
  const mainArtsLate = (ctx.policy ?? DEFAULT_CPU_POLICY).mainArtsLate;
  //   🆕2026-12-25（CP-12）＝ライフに関わらず、守りに使えるアーツより安く見る（`mainArtsScale`）。🔴旧＝同じ値段なので、《ゴルスペ》の
  //   「黒のアーツ1枚をルリグトラッシュに置く：トラッシュからシグニを場に出す」を、余った《グレイブ・ナイト》があっても毎回断っていた。
  const mainArtsScale = (ctx.policy ?? DEFAULT_CPU_POLICY).mainArtsScale;
  const artsValue = (st: PlayerState) => st.lrig_deck.reduce((n, id) => {
    const c = cardOf(ctx.cardMap, id) ?? ctx.cardMap.get(id);
    if (c?.Type !== 'アーツ' && !(assistAsArts && c?.Type === 'アシストルリグ')) return n;
    const mainOnly = c.Type === 'アーツ' && !/アタックフェイズ|カットイン/.test(c.Timing ?? '');
    return n + (mainOnly ? mainArtsScale * (mainArtsLate > 0 ? Math.min(1, st.life_cloth.length / mainArtsLate) : 1) : 1);
  }, 0) * (W.artsKept ?? 0);
  /** センタールリグのレベル（🆕§5.7 `S-18`＝グロウの価値）。 */
  const lrigLevelOf = (st: PlayerState) => {
    const top = st.field.lrig.at(-1);
    if (!top) return 0;
    const c = cardOf(ctx.cardMap, top) ?? ctx.cardMap.get(top);
    return parseInt(c?.Level ?? '0', 10) || 0;
  };
  // 🆕2026-12-27（CP-31）＝場の【常】で「アタックできない」シグニは、どのレーンでも殴り手に数えない（`attackLimitAware`）。
  const banCtx = crashCtxOf(ctx, powersNow);
  const cpuBanned = attackBannedSignis(cpu, opp, banCtx), oppBanned = attackBannedSignis(opp, cpu, banCtx);
  const attackerOf = (st: PlayerState, zi: number) => {
    const top = topOf(st, zi);
    return top !== undefined && !(st === cpu ? cpuBanned : oppBanned).has(top) ? top : undefined;
  };
  const openLanes = (me: PlayerState, them: PlayerState) =>
    [0, 1, 2].filter(zi => attackerOf(me, zi) !== undefined && topOf(them, 2 - zi) === undefined).length;
  /**
   * 🆕`me` のシグニが**正面とのバトルに勝てている**レーン数（`S-10` の閾値項）。
   * 🔑判定は `cpuAttackValueOf` を再利用する＝**公式ルール（アタック側のパワー「以上」で勝ち）を2か所に書かない**。
   * ⚠同値は**両者とも勝ち**になる（＝殴ったほうが勝つ）＝差し引き 0 になり、実際の有利不利と一致する。
   */
  const wonLanes = (me: PlayerState, them: PlayerState) =>
    [0, 1, 2].filter(zi => {
      const mine = attackerOf(me, zi), theirs = topOf(them, 2 - zi);
      if (!mine || !theirs) return false;
      return cpuAttackValueOf(scoringPowerOf(mine, ctx, powers), scoringPowerOf(theirs, ctx, powers)) === 'winBattle';
    }).length;
  /**
   * 🆕§5.7 `S-21`＝**このターンに実際に殴れるレーン**（既定 `turnDamage: 0`＝この項は無い）。
   * 🔑**`openLanes` とは2点違う**＝
   *   ①**手番側だけ**に上乗せする（ターンは対称ではない＝いまアタックするのは一方だけ）。
   *   ②🔴**ダウン・凍結しているシグニは数えない**（殴れない）。
   *     🔑**これが《ダウン》コストの値段**＝`evaluateBoard` は `signi_down` をどこでも見ていなかったので、
   *     【起】の《ダウン》（live 284効果）は**払っても 1点も減らない**＝タダのコストに見えていた。
   * 🔑**終端を「アタック後」へ寄せる安い近似**＝これが無いと盤面へ出す価値が手札1枚より安く見える。
   * ⚠**アタック制限の効果までは見ていない**（「アタックできない」の付与）＝そこまで見るのは `S-17`。
   */
  const attackLanes = (me: PlayerState, them: PlayerState) =>
    [0, 1, 2].filter(zi => attackerOf(me, zi) !== undefined && topOf(them, 2 - zi) === undefined
      && !me.field.signi_down?.[zi] && !isZoneFrozen(me, zi)).length;
  // 🆕2026-12-14（ユーザー指摘「【アサシン】や【ダブルクラッシュ】の有用性を理解していない」）＝**割る枚数を数える**（`crashLanesOf`）。
  //   🔴旧＝「正面が空いているレーン」を1つ1枚で数えるだけ＝【アサシン】は塞がれているのと同じ0点・【ダブルクラッシュ】は1枚ぶん。
  //   ⇒ ①このターンの分（`turnDamage`）は割る枚数をそのまま ②レーンの価値（`openLane`）には**キーワードで増える枚数**を足す。
  //   ⚠手番の側はまだアタックできるシグニだけ（アタック済みのシグニに渡しても0点）・手番でない側は次のターンのぶん（凍結だけ除く）。
  //   相手側にも同じに数える＝相手の【アサシン】持ちを除去する価値が上がる。
  const crashKw = (ctx.policy ?? DEFAULT_CPU_POLICY).crashKeywordValue;
  const cctx = crashCtxOf(ctx, powersNow);
  // 🆕2026-12-25（CP-08）＝アタック禁止・支払い・「バニッシュされない」・渡した能力も見る（`grantAwareEval`）。
  const grantAware = (ctx.policy ?? DEFAULT_CPU_POLICY).grantAwareEval > 0;
  // 🆕2026-12-29＝アタックが無効にされるシグニ・アタックステップをとばす側も殴れないと数える（`unseenValue`）。
  const unseenOn = (ctx.policy ?? DEFAULT_CPU_POLICY).unseenValue > 0;
  const canAttackAlone = (st: PlayerState, zi: number) =>
    !(unseenOn && (signiAttackSkipped(st) || attackWillBeNegated(st, st.field.signi[zi]?.at(-1) ?? '')))
    && !(st.field.signi[zi]?.length && attackerOf(st, zi) === undefined && topOf(st, zi) !== undefined) && zoneCanStillAttack(st, zi, grantAware ? { defender: st === cpu ? opp : cpu, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap } : undefined);
  const survives = (id: string, owner: PlayerState) => grantAware && survivesBattle(id, owner, owner === cpu ? opp : cpu, ctx, ctx.turnPhase);
  const cpuLanes = crashKw > 0 ? crashLanesOf(cpu, opp, cctx) : null;
  const oppLanes = crashKw > 0 ? crashLanesOf(opp, cpu, cctx) : null;
  // 🆕2026-12-27（CP-31）＝「シグニで合計一度しかアタックできない」＝殴れるのは一番得な1体だけ（割る枚数 → 勝てるバトル）。
  //   🔴旧＝3体とも殴れる前提で採点し、1回きりのアタックで割れる盤面を「決着できる」と読んだ。
  const limitedZoneOf = (st: PlayerState): number | null | undefined => {   // undefined＝制限なし／null＝もう殴れない
    const left = (ctx.policy ?? DEFAULT_CPU_POLICY).attackLimitAware > 0 ? signiAttacksLeft(st) : Infinity;
    if (left === Infinity) return undefined;
    if (left <= 0) return null;
    const them = st === cpu ? opp : cpu, lanes = st === cpu ? cpuLanes : oppLanes;
    const worth = (zi: number) => {
      const mine = topOf(st, zi), front = topOf(them, 2 - zi);
      if (!mine || !canAttackAlone(st, zi)) return -1;
      const crash = lanes ? lanes[zi].count : front ? 0 : 1;
      return crash > 0 ? 10 + crash
        : front && cpuAttackValueOf(scoringPowerOf(mine, ctx, powersNow), scoringPowerOf(front, ctx, powersNow)) === 'winBattle' ? 1 : 0;
    };
    const best = [0, 1, 2].reduce((a, b) => (worth(b) > worth(a) ? b : a));
    return worth(best) >= 0 ? best : null;
  };
  const cpuLimited = limitedZoneOf(cpu), oppLimited = limitedZoneOf(opp);
  const canAttack = (st: PlayerState, zi: number) => {
    const limited = st === cpu ? cpuLimited : oppLimited;
    return (limited === undefined || limited === zi) && canAttackAlone(st, zi);
  };
  const crashesNow = (lanes: CrashLane[], st: PlayerState) => lanes.reduce((n, l, zi) => canAttack(st, zi) ? n + l.count : n, 0);
  const keywordCrashes = (lanes: CrashLane[], me: PlayerState, them: PlayerState, active: boolean) =>
    lanes.reduce((n, l, zi) => (active ? canAttack(me, zi) : !isZoneFrozen(me, zi)) ? n + l.count - (l.via === 'open' ? 1 : 0) : n, 0)
    // ルリグのアタックは【ガード】されうる＝増える枚数の半分。
    + Math.max(0, lrigCrashCount(me, them, cctx, !active) - 1) * 0.5;
  const cpuActive = ctx.isCpuTurn ?? true;
  const keywordLanes = cpuLanes && oppLanes
    ? (keywordCrashes(cpuLanes, cpu, opp, cpuActive) - keywordCrashes(oppLanes, opp, cpu, !cpuActive)) * crashKw : 0;
  // 🆕2026-12-19＝このターンにアタックフェイズが無いなら「このターンに殴れる」点は無い（`noAttackPhase`）。
  //   🆕2027-01-02＝ターンプレイヤーの2回目のリフレッシュでもターンが終わる（RULES R-28）＝残りのアタックは無い。
  const refreshAware = (ctx.policy ?? DEFAULT_CPU_POLICY).refreshAware > 0;
  const noAttack = cpuActive && (ctx.noAttackPhase === true || (refreshAware && refreshForcesTurnEnd(cpu)));
  const oppTurnOver = !cpuActive && refreshAware && refreshForcesTurnEnd(opp);
  const attackerOpenLanes = noAttack || oppTurnOver ? 0 : cpuLanes && oppLanes
    ? (cpuActive ? crashesNow(cpuLanes, cpu) : -crashesNow(oppLanes, opp))
    : cpuActive ? attackLanes(cpu, opp) : -attackLanes(opp, cpu);
  /**
   * 🆕2026-12-14（バグ報告 7d618cff／2b45d1af）＝**このターンに割れるライフの見積もり**（`lethalValue`）。
   *   正面が空・【アサシン】・正面に勝てる【ランサー】で割る枚数（ダブル／トリプルクラッシュは2／3）＋ルリグのアタック1。
   *   🔑**相手のライフの枚数を超えれば決着**（ライフ0のときに割れれば勝ち）＝`lethalValue`（相手の手札があればガードを見て半分）。
   *   🔑【ランサー】で勝てるレーンは `turnDamage` にも数える（旧＝正面が空のレーンだけ＝《爆打》の【ランサー】が1点も入らなかった）。
   *   🔴旧＝とどめを読まない＝《羅原姫　Ｎｅ》の【起】で殴り手2体をダウンして正面を除去し、残りのアタックではライフ0止まり。
   *   ⚠手番の側（CPU のターン）の MAIN・アーツステップの判断だけ。ダウン・凍結しているシグニ・ルリグは数えない。
   */
  const riding = (st: PlayerState) => (st.lrig_riding_signi?.length ?? 0) > 0;
  const lethalOn = (ctx.policy ?? DEFAULT_CPU_POLICY).lethalValue > 0 && (ctx.isCpuTurn ?? true) && !noAttack
    && (ctx.turnPhase === undefined || ctx.turnPhase === 'MAIN' || ctx.turnPhase === 'ATTACK_ARTS');
  const crashesThisTurn = (me: PlayerState, them: PlayerState): { lancerLanes: number; total: number; crashes: number[]; signiCrashes: number } => {
    let lancerLanes = 0, total = 0;
    const crashes: number[] = [];
    const pw = powersNow ?? new Map<string, number>();
    if (cpuLanes) {
      // ⚠【ランサー】のレーンは `attackerOpenLanes` がもう数えている（ここの `lancerLanes` は《ヘブン》で渡る分だけ）。
      for (const zi of [0, 1, 2]) if (canAttack(me, zi) && cpuLanes[zi].count > 0) crashes.push(cpuLanes[zi].count);
    } else for (const zi of [0, 1, 2]) {
      const mine = topOf(me, zi);
      if (!mine || me.field.signi_down?.[zi] || isZoneFrozen(me, zi)) continue;
      const front = topOf(them, 2 - zi);
      const kw = getSigniAttackKeywordState(mine, me, them, ctx.cardMap, pw, [], front ?? null,
        ctx.effectsMap ? { effectsMap: ctx.effectsMap, isAttackerTurn: true } : undefined);
      const n = kw.isTripleCrush ? 3 : kw.isDoubleCrush ? 2 : 1;
      if (!front || kw.isAssassin) { total += n; continue; }
      if ((kw.isLancer || kw.isSLancer) && scoringPowerOf(mine, ctx, powersNow) >= scoringPowerOf(front, ctx, powersNow)) {
        lancerLanes++; total += n;
      }
    }
    // 🆕2026-12-25（CP-25）＝《ヘブン》を実際に解決して増える分（除去・アップ・キーワード）。読めないときだけ下の【ランサー】の見込み。
    const forecast = cpuLanes ? heavenForecast(me, them, ctx) : null;
    if (forecast) {
      lancerLanes += forecast.extra; total += forecast.extra;
      for (let i = 0; i < forecast.extra; i++) crashes.push(1);
    }
    // 🆕《ヘブン》で【ランサー】が渡る＝クロスしていない・正面に勝てる・まだ割れないシグニ1体ぶん（報告 2b45d1af）。
    const heaven = ctx.effectsMap && !forecast?.extra ? heavenKeywordGrant(me, ctx.cardMap, ctx.effectsOf) : null;
    if (heaven) {
      const crossed = heaven.crossed;
      const gains = [0, 1, 2].some(zi => {
        const mine = topOf(me, zi), front = topOf(them, 2 - zi);
        if (!mine || !front || crossed[zi] || me.field.signi_down?.[zi] || isZoneFrozen(me, zi)) return false;
        const kw = getSigniAttackKeywordState(mine, me, them, ctx.cardMap, pw, [], front, { effectsMap: ctx.effectsMap!, isAttackerTurn: true });
        return !kw.isLancer && !kw.isSLancer && !kw.isAssassin && scoringPowerOf(mine, ctx, powersNow) >= scoringPowerOf(front, ctx, powersNow);
      });
      if (gains) { lancerLanes++; total += 1; crashes.push(1); }
    }
    const signiCrashes = crashes.length;
    // 🆕2026-12-19＝ドライブ状態のルリグはアタックできない（`performLrigAttack`）。
    if (me.field.lrig.length > 0 && !me.field.lrig_down && !me.field.lrig_frozen && !riding(me)) {
      const n = cpuLanes ? lrigCrashCount(me, them, cctx) : 1;
      // 🆕2026-12-19（報告 e8e0792d）＝アタック時に自分をアップするルリグは2回殴れる（`lrigReattack`）。
      const times = (ctx.policy ?? DEFAULT_CPU_POLICY).lrigReattack > 0
        ? 1 + Number(lrigReattacks(me, ctx.effectsOf)) + ((ctx.policy ?? DEFAULT_CPU_POLICY).lrigUpValue > 0 ? signiLrigReattacks(me, ctx.effectsOf) : 0)
          + ((ctx.policy ?? DEFAULT_CPU_POLICY).extraAttackPaths > 0 ? lrigReattacksBySacrifice(me, ctx.effectsOf) : 0) : 1;
      for (let i = 0; i < times; i++) { total += 1; crashes.push(n); }
    }
    return { lancerLanes, total, crashes, signiCrashes };
  };
  const crashNow = lethalOn ? crashesThisTurn(cpu, opp) : { lancerLanes: 0, total: 0, crashes: [], signiCrashes: 0 };
  // 🔴2026-12-14＝ライフを超えるダメージはあるだけ割るだけ（RULES `R-06`）＝ライフ1枚に【ダブルクラッシュ】1回では勝てない（`crashesAreLethal`）。
  const reachesLethal = cpuLanes ? crashesAreLethal(crashNow.crashes, opp.life_cloth.length) : crashNow.total > opp.life_cloth.length;
  // 🆕2026-12-27（CP-31）＝**シグニのアタックだけで決着できるなら【ガード】では止まらない**＝半分にしない。
  //   🔴旧＝相手の手札が1枚でもあれば一律に半分＝ライフ0の相手の空いた正面に置く手が、ルリグのアタック頼みと同じ点になり、
  //     《魔界の鬼神　ヤクシニー》を相手のシグニの正面に出した（ピルルク・アナスタシア軸の13ターン目）。
  const unguardable = (ctx.policy ?? DEFAULT_CPU_POLICY).attackLimitAware > 0 && !!cpuLanes
    && crashesAreLethal(crashNow.crashes.slice(0, crashNow.signiCrashes), opp.life_cloth.length);
  const guardRisk = opp.hand.length > 0 && !unguardable;
  const lethal = lethalOn && reachesLethal
    ? (ctx.policy ?? DEFAULT_CPU_POLICY).lethalValue * (guardRisk ? 0.5 : 1) : 0;
  // 🆕2026-12-24（CP-02）＝**守り側の致死**＝相手のアーツステップで、残りのアタックだけで負ける盤面を大きく引く（`defenseLethal`）。
  //   ルリグのアタックは、自分の手札で【ガード】できるなら通らないと数える（自分の手札だけ＝相手の手札は見ない）。
  const defenseLethal = (ctx.policy ?? DEFAULT_CPU_POLICY).defenseLethal;
  const oppLethal = defenseLethal > 0 && !cpuActive && !oppTurnOver && oppLanes && ctx.turnPhase === 'ATTACK_ARTS_OP' ? (() => {
    const crashes = oppLanes.filter((_, zi) => canAttack(opp, zi)).map(l => l.count);
    // 判定は実戦と同じ `guardableHandIndices`（追加で1枚捨てる・レベル限定の禁止なども見る）。
    const canGuard = ctx.effectsMap ? guardableHandIndices({
      responder: cpu, attacker: opp, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
      contBlockedForSelf: calcContinuousBlockedActions(cpu, opp, false, ctx.effectsMap, ctx.cardMap).forSelf,
      handGuardClasses: collectHandGuardIconClasses(cpu, ctx.cardMap, ctx.effectsMap, opp, false),
    }).length > 0 : cpu.hand.some(id => cardOf(ctx.cardMap, id)?.Guard === '1');
    if (!canGuard && !riding(opp)) crashes.push(lrigCrashCount(opp, cpu, cctx));
    return crashesAreLethal(crashes, cpu.life_cloth.length) ? -defenseLethal : 0;
  })() : 0;
  // 🆕2026-10-23＝**次の相手ターンに殴られるレーン**（`nextThreat`）＝手番でない側のうち、凍結していない・正面が空いているシグニ。
  const threatLanes = (me: PlayerState, them: PlayerState) =>
    [0, 1, 2].filter(zi => attackerOf(me, zi) !== undefined && topOf(them, 2 - zi) === undefined && !isZoneFrozen(me, zi)).length;
  const nextThreatLanes = (ctx.isCpuTurn ?? true) ? -threatLanes(opp, cpu) : threatLanes(cpu, opp);
  // 🆕2026-10-25＝**次の相手ターンにバトルで落とされる見込みのシグニ**の場の価値（`nextTurnLoss`）＝手番側のシグニのうち、
  //   正面の相手シグニ（凍結していない）のほうがパワーが上のもの。
  //   🆕2026-12-25（CP-14）＝そのバトルは相手のターンに起きる＝「～のターンの間」の修正は相手のターンで読む（`oppTurnPower`）。
  //   🔴旧＝自分のターンのパワーで比べ、《極盾　イギス》（相手のターンの間 18000）を落とされるシグニ、《甲冑　ローメイル》の +1000 を無いものと数えた。
  const nextPowers = (ctx.policy ?? DEFAULT_CPU_POLICY).oppTurnPower > 0 && ctx.effectsMap
    && [0, 1, 2].some(zi => [cpu, opp].some(s => { const t = s.field.signi[zi]?.at(-1); return !!t && ctx.effectsOf(t).some(turnBoundPower); })
      || [cpu, opp].some(s => { const l = s.field.lrig.at(-1); return !!l && ctx.effectsOf(l).some(turnBoundPower); }))
    ? new Map([...calcFieldPowers(opp, cpu, ctx.isCpuTurn ?? true, ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI'),
      ...calcFieldPowers(cpu, opp, !(ctx.isCpuTurn ?? true), ctx.effectsMap, ctx.cardMap, 'ATTACK_SIGNI')]) : powers;
  const doomedValue = (me: PlayerState, them: PlayerState) =>
    [0, 1, 2].reduce((sum, zi) => {
      const mine = topOf(me, zi), theirs = topOf(them, 2 - zi);
      if (!mine || !theirs || isZoneFrozen(them, 2 - zi) || attackerOf(them, 2 - zi) === undefined) return sum;
      return scoringPowerOf(theirs, ctx, nextPowers) > scoringPowerOf(mine, ctx, nextPowers) ? sum + signiValue(me, zi) : sum;
    }, 0);
  // 🆕2026-10-26＝パワー0以下のシグニ（`topOf` が居ないと数える）はルール処理でバニッシュ＝持ち主のエナ+1（`zeroPowerEnergy`）。
  const zeroPowerCount = (st: PlayerState) =>
    [0, 1, 2].filter(zi => st.field.signi[zi]?.at(-1) !== undefined && topOf(st, zi) === undefined).length;
  const zeroPowerEnergy = (ctx.policy ?? DEFAULT_CPU_POLICY).zeroPowerEnergy > 0
    ? (zeroPowerCount(cpu) - zeroPowerCount(opp)) * W.energy : 0;
  const nextTurnLoss = W.nextTurnLoss ? ((ctx.isCpuTurn ?? true) ? -doomedValue(cpu, opp) : doomedValue(opp, cpu)) * W.nextTurnLoss : 0;
  // 🆕2026-12-06＝`expireTurnPowerMods` のときだけ＝**このターンのバトルで落とされる自分のシグニ**（相手の手番・いまのパワー）。
  //   アタックしたシグニのパワーが正面以上なら正面がバニッシュされる（`cpuAttackValueOf` と同じ「以上」）。ダウン・凍結は殴れない。
  const thisTurnBattle = ctx.expireTurnPowerMods && !(ctx.isCpuTurn ?? true)
    ? -[0, 1, 2].reduce((sum, zi) => {
      const attacker = topOf(opp, zi), blocker = topOf(cpu, 2 - zi);
      if (!attacker || !blocker || opp.field.signi_down?.[zi] || isZoneFrozen(opp, zi)) return sum;
      if (grantAware && !canAttack(opp, zi)) return sum;
      if (oppLanes?.[zi].via === 'assassin') return sum;   // 【アサシン】は正面とバトルしない
      return cpuAttackValueOf(scoringPowerOf(attacker, ctx, powersNow), scoringPowerOf(blocker, ctx, powersNow)) === 'winBattle'
        && !survives(blocker, cpu) ? sum + signiValue(cpu, 2 - zi) : sum;
    }, 0)
    : 0;
  // 🆕2026-12-15（バグ報告 4d68a928）＝**このターンのバトルで落とせる相手のシグニ**（`battleDoomedOpp`）＝CPU の手番の MAIN・アーツステップ。
  //   正面の自分のシグニ（まだ殴れる・【アサシン】でない）のパワーが「以上」なら、アタックで落ちる＝場の価値を数えない
  //   （相手の手札が残っていれば【ガード】で残りうる＝半分）。`thisTurnBattle`（相手の手番）と対になる。
  //   🔴旧＝バトルで落とせるシグニも残る価値で数えた＝《弩砲　カノン》の【起】（《赤》《ダウン》）でアタックでも倒せる
  //   《小盾　ラウンド》を除き、エナ1枚とカノンのアタックを無駄にした。
  //   ⚠場面を明示した評価だけ（探索は必ず `turnPhase` を渡す）＝場面なしの静的な採点（左右対称が前提）は変えない。
  const doomedOn = (ctx.policy ?? DEFAULT_CPU_POLICY).battleDoomedOpp > 0 && (ctx.isCpuTurn ?? true) && !noAttack
    && (ctx.turnPhase === 'MAIN' || ctx.turnPhase === 'ATTACK_ARTS');
  const battleDoomedOpp = doomedOn
    ? [0, 1, 2].reduce((sum, zi) => {
      const mine = topOf(cpu, zi), theirs = topOf(opp, 2 - zi);
      if (!mine || !theirs || !canAttack(cpu, zi)) return sum;
      if (cpuLanes?.[zi].via === 'assassin') return sum;   // 【アサシン】は正面とバトルしない
      return cpuAttackValueOf(scoringPowerOf(mine, ctx, powersNow), scoringPowerOf(theirs, ctx, powersNow)) === 'winBattle' && !survives(theirs, opp)
        // 落ちたあとの形で数える＝場の価値なし・そのレーンは空く（`openLane`）・勝っているレーンの加点は消える（`laneWin`）・
        //   バニッシュされた札は相手のエナへ（`energy`）。⇒ 効果で先に除いた盤面と、何もせずに殴る盤面が同じ点になる。
        // 🔴2026-12-19（報告 9c0010f5）＝`laneWin` は「自分だけ勝っている」レーンの加点だけを消す。同値は両者とも勝ち＝差し引き0で、
        //   もともと加点が無い（旧＝無い加点まで引き、同値の正面へ出すのを損と数えた）。
        ? sum + signiValue(opp, 2 - zi) + W.openLane - W.energy
          - (scoringPowerOf(theirs, ctx, powers) >= scoringPowerOf(mine, ctx, powers) ? 0 : W.laneWin)
          // 🆕2026-12-20（CPU観戦の報告 ed96b0ea）＝凍結の得（`oppFrozen`）も一緒に消える＝凍結していないシグニを落とすほうが得。
          - (isZoneFrozen(opp, 2 - zi) ? W.oppFrozen : 0) : sum;
    }, 0) * (opp.hand.length > 0 ? 0.5 : 1) * (ctx.policy ?? DEFAULT_CPU_POLICY).battleDoomedOpp
    : 0;
  // 🆕2026-12-25（CP-13）＝**このまま相手にターンを渡すと負ける盤面**の減点（`nextTurnLethal`）。
  //   殴ってくるのは、凍結しておらず、このターンの自分のアタックで落ちない相手のシグニ。ルリグのアタックは手札に【ガード】があれば通らないと数える。
  //   🔴旧＝自分のターンの採点に「次の相手ターンで負けるか」が無く、ライフ2・空きゾーン2でも塞がずに負けた（ヴェルサ軸 s2 の11ターン目）。
  const nextLethalW = (ctx.policy ?? DEFAULT_CPU_POLICY).nextTurnLethal;
  const nextLethal = nextLethalW > 0 && cpuActive && (ctx.turnPhase === 'MAIN' || ctx.turnPhase === 'ATTACK_ARTS') && cpu.life_cloth.length <= 4 ? (() => {
    const lanes = oppLanes ?? crashLanesOf(opp, cpu, cctx);
    const falls = (oz: number) => {   // 自分のこのターンのアタックで落ちる相手のシグニ
      const mine = topOf(cpu, 2 - oz), theirs = topOf(opp, oz);
      return !!mine && !!theirs && !noAttack && canAttack(cpu, 2 - oz)
        && cpuAttackValueOf(scoringPowerOf(mine, ctx, powersNow), scoringPowerOf(theirs, ctx, powersNow)) === 'winBattle' && !survives(theirs, opp);
    };
    const now: number[] = [], later: number[] = [];
    for (const oz of [0, 1, 2]) {
      if (topOf(opp, oz) !== undefined && !isZoneFrozen(opp, oz) && !falls(oz)) { if (lanes[oz].count > 0) now.push(lanes[oz].count); }
      else if (topOf(cpu, 2 - oz) === undefined && !isZoneFrozen(opp, oz)) later.push(1);   // これから出すシグニが殴れる空き
    }
    if (!cpu.hand.some(id => cardOf(ctx.cardMap, id)?.Guard === '1') && !riding(opp)) now.push(lrigCrashCount(opp, cpu, cctx, true));
    const life = cpu.life_cloth.length;
    // 🆕2026-12-26＝**このターンに倒しきれるなら次のターンは来ない**（相手の手札があれば【ガード】を見て半分）。
    // 🆕同＝**相手のターンに使える守りのアーツと、払えるエナが残っていれば半分**（止める場面は相手のアーツステップで改めて選ぶ）。
    //   🔴旧＝どちらも数えず、勝てるターンに守りへ回る・守りのアーツを自分のターンに先に使う方へ傾いた。
    const winning = reachesLethal ? (guardRisk ? 0.5 : 0) : 1;
    const canDefend = cpu.lrig_deck.some(id => {
      const c = cardOf(ctx.cardMap, id) ?? ctx.cardMap.get(id);
      return c?.Type === 'アーツ' && /アタックフェイズ/.test(c.Timing ?? '')
        && parseGrowCost(c.Cost ?? '').reduce((n, it) => n + it.count, 0) <= cpu.energy.length;
    });
    const w = nextLethalW * winning * (canDefend ? 0.5 : 1);
    if (crashesAreLethal(now, life)) return -w;
    return crashesAreLethal([...now, ...later.slice(0, opp.hand.length + 1)], life) ? -w * 0.4 : 0;
  })() : 0;
  // 🆕2026-12-14（バグ報告 929d142b）＝**手番の側の手札は上限まで**（`handLimitCap`）＝ターン終了時に捨てる札は値を持たない。
  //   ⚠上限は実戦と同じ `collectHandLimits`（`effectsMap` が無い文脈では 6）。手番でない側は捨てないので数えるまま。
  const capHand = (ctx.policy ?? DEFAULT_CPU_POLICY).handLimitCap > 0;
  const handLimitOf = (me: PlayerState, them: PlayerState) =>
    ctx.effectsMap ? collectHandLimits(me, them, ctx.cardMap, ctx.effectsMap) : 6;
  const cpuTurnNow = ctx.isCpuTurn ?? true;
  const handCount = (me: PlayerState, them: PlayerState, active: boolean) =>
    capHand && active ? Math.min(me.hand.length, handLimitOf(me, them)) : me.hand.length;
  const pol = ctx.policy ?? DEFAULT_CPU_POLICY;
  const guardedHalf = opp.hand.length > 0 ? 0.5 : 1;
  // 🆕2026-12-19（報告 041e3b53／8af29e90）＝「このターンにスペルを N 回以上」のアタック時【自】を持つシグニが殴れるなら、回数の進みに点。
  const preAttackNow = cpuActive && !noAttack && (ctx.turnPhase === 'MAIN' || ctx.turnPhase === 'ATTACK_ARTS');
  const spellCount = pol.spellCountValue > 0 && preAttackNow && [0, 1, 2].some(zi => topOf(opp, zi) !== undefined)
    ? [0, 1, 2].reduce((sum, zi) => {
      const top = topOf(cpu, zi);
      if (!top || !canAttack(cpu, zi)) return sum;
      const need = Math.max(0, ...ctx.effectsOf(top).map(attackSpellCountOf));
      if (need === 0) return sum;
      const used = (cpu.actions_done ?? []).filter(a => a === 'USE_SPELL').length;
      return sum + pol.spellCountValue * Math.min(1, used / need);
    }, 0) : 0;
  // 🆕2026-12-25（CP-08）＝**このターンに渡した「アタックしたとき」の能力**（先読みの盤面にだけある＝`effectsOf` に出ない分）の点。
  //   🔴旧＝《千軍万馬》（＜調理＞全員が「アタックしたとき、自身よりパワーの低いシグニをバニッシュ」を得る）が0点だった。
  //   除去は、対象になる相手のシグニがいるぶんだけ数える。
  const grantedAttack = grantAware && preAttackNow ? (() => {
    let targets = [0, 1, 2].filter(zi => topOf(opp, zi) !== undefined).length;
    return [0, 1, 2].reduce((sum, zi) => {
      const top = topOf(cpu, zi);
      if (!top || !canAttack(cpu, zi)) return sum;
      const known = new Set(ctx.effectsOf(top).map(e => e.effectId));
      const mine = grantedEffectsOf(cpu, top).filter(e => e.effectType === 'AUTO' && !!e.timing?.includes('ON_ATTACK_SIGNI') && !known.has(e.effectId));
      return mine.reduce((n, e) => {
        const tgt = (e.action as { target?: { owner?: string; type?: string; filter?: { powerLtSelf?: boolean } } }).target;
        if (tgt?.owner === 'opponent' && tgt.type === 'SIGNI') {
          const my = scoringPowerOf(top, ctx, powersNow);
          const hit = targets > 0 && [0, 1, 2].some(z => { const o = topOf(opp, z); return !!o && (!tgt.filter?.powerLtSelf || scoringPowerOf(o, ctx, powersNow) < my); });
          if (!hit) return n;
          targets--;
        }
        return n + effectValueOf([e], 'field', ctx.policy);
      }, sum);
    }, 0);
  })() : 0;
  // 🆕2026-12-27（報告 c208935d）＝【ビート】の枚数が条件の能力は、このターンの達成度で点を足す（`beatValue`）。
  //   相手のシグニを対象に取る能力は、相手のシグニがいるときだけ。
  const beat = pol.beatValue > 0 && preAttackNow ? (() => {
    const zone = cpu.field.beat_zone ?? [];
    const oppHasSigni = [0, 1, 2].some(zi => topOf(opp, zi) !== undefined);
    const of = (id: string, timing: 'ON_ATTACK_PHASE_START' | 'ON_ATTACK_SIGNI') => ctx.effectsOf(id).reduce((sum, e) => {
      const cond = beatPayoffCond(e, timing);
      const tgt = (e.action as { target?: { owner?: string; type?: string } }).target;
      if (!cond || (tgt?.owner === 'opponent' && tgt.type === 'SIGNI' && !oppHasSigni)) return sum;
      const p = beatProgress(cond, zone, ctx.cardMap) ?? 0;
      return sum + Math.max(0, effectValueOf([e], 'field', ctx.policy)) * p * p;
    }, 0);
    const lrig = cpu.field.lrig.at(-1);
    let sum = ctx.turnPhase === 'MAIN' && lrig ? of(lrig, 'ON_ATTACK_PHASE_START') : 0;
    for (const zi of [0, 1, 2]) {
      const top = topOf(cpu, zi);
      if (!top) continue;
      if (ctx.turnPhase === 'MAIN') sum += of(top, 'ON_ATTACK_PHASE_START');
      if (canAttack(cpu, zi)) sum += of(top, 'ON_ATTACK_SIGNI');
    }
    return sum * pol.beatValue;
  })() : 0;
  // 🆕2026-12-19（報告 6e91cc5d）＝トラッシュを使うデッキはトラッシュが増えるほど良い（25枚まで・山が残り少ないときは数えない）。
  //   🆕2026-12-25（CP-09）＝山が8枚を切ったら**山の枚数に比例して**下げる（`trashFuelTaper`）。🔴旧＝9枚から6枚になった瞬間に全額（最大1万点）が消え、
  //   山を削る【出】を持つシグニ（《堕落の砲女　サキュ》）を、空いたゾーンがあっても出さなかった。
  const fuelScale = cpu.deck.length >= 8 ? 1 : pol.trashFuelTaper > 0 ? cpu.deck.length / 8 : 0;
  const trashFuel = pol.trashFuelValue > 0 && ctx.trashFuel
    ? Math.min(cpu.trash.length, 25) * pol.trashFuelValue * ctx.trashFuel * fuelScale : 0;
  // 🆕2026-12-19（報告 cf92d815）＝ドライブ状態のルリグはアタックできない＝このターンのルリグのアタック1回ぶんを引く。
  // 🆕2026-12-25（CP-20）＝自分のコイン（デッキ全体で「使う枚数 − これから得る枚数」まで＝余る分は0点）。
  const coins = pol.coinValue > 0 ? usefulCoins(cpu, ctx.effectsOf, ctx.cardMap, pol.coinKeyCost > 0) * pol.coinValue : 0;
  // 🆕2026-12-25（CP-19）＝ルリグがまだアタックできる（可否は人間のボタンと同じ `centerLrigAttackBlock`）。ドライブ状態は殴れない＝下の `rideLoss` と二重に引かない。
  const lrigReady = pol.lrigAttackReady > 0 && preAttackNow && cpu.field.lrig.length > 0 && !riding(cpu) && opp.life_cloth.length > 0
    && centerLrigAttackBlock(cpu) === null
    ? pol.lrigAttackReady * (opp.hand.length > 0 ? 0.5 * (W.life - W.energy) + 0.5 * W.hand : W.life - W.energy)
    : 0;
  // 🆕2026-12-28（報告 c14bea4c の隣）＝**ルリグアタックステップでもルリグがアップしていればもう1回殴れる**（`lrigUpValue`）。
  //   🔴旧＝アタック前の場面でしか数えず、「アタックしたとき〜してもよい。そうした場合、ルリグをアップする」（《大盾　アキレウス》ほか）を
  //     コストを払う損だけと見て必ず断っていた。
  // 🆕2027-01-02（CP-08）＝**いま解決中のアタック＋もう1回＋シグニをトラッシュして続けるぶん**で決着できるなら、ライフが残っていても決着と同じに数える。
  //   🔴旧＝ライフ3の相手に《アーク・オーラ》を使い、シグニ3体で4回殴れるのに「1体をトラッシュしてアップ」を毎回断った。
  const chainLethal = pol.extraAttackPaths > 0 && cpuActive && ctx.turnPhase === 'ATTACK_LRIG' && lrigReattacksBySacrifice(cpu, ctx.effectsOf) > 0
    && crashesAreLethal(Array.from({ length: Number(!!cpu.pending_lrig_attack) + 1 + lrigReattacksBySacrifice(cpu, ctx.effectsOf) }, () => lrigCrashCount(cpu, opp, cctx)), opp.life_cloth.length);
  const lrigAgain = pol.lrigUpValue > 0 && cpuActive && !noAttack && ctx.turnPhase === 'ATTACK_LRIG' && cpu.field.lrig.length > 0 && !riding(cpu)
    && centerLrigAttackBlock(cpu) === null
    ? pol.lrigUpValue * (opp.life_cloth.length === 0 || chainLethal ? pol.lethalValue * guardedHalf
      : opp.hand.length > 0 ? 0.5 * (W.life - W.energy) + 0.5 * W.hand : W.life - W.energy)
    : 0;
  const rideLoss = pol.lrigAttackReady <= 0 && pol.driveTriggers > 0 && preAttackNow && riding(cpu) && !cpu.field.lrig_down && !cpu.field.lrig_frozen
    ? -W.turnDamage * guardedHalf : 0;
  // 🆕2026-12-20（ユーザー指摘）＝クロスのシグニをクロスできないゾーンに置かない（手札の相方を見るのは自分の側だけ）。
  const crossSlot = pol.crossSlotValue > 0
    ? (crossSlotScore(cpu, ctx.cardMap, cpu.hand) - crossSlotScore(opp, ctx.cardMap)) * pol.crossSlotValue : 0;
  // 🆕2026-12-29（報告 cba1c0ec・ec2e1184）＝設置してある【トラップ】（相手のものは裏向き＝一定の点）。
  const traps = boardTrapValue(cpu, opp, true, ctx) - boardTrapValue(opp, cpu, false, ctx);
  // 🆕2026-12-29＝ここまでのどの項にも出てこない変化（ウィルス・チャーム・シード・あとで発動する約束・ダメージを防ぐもの・封じた行動…）。
  const unseen = pol.unseenValue > 0 ? unseenValue(cpu, opp, {
    cardMap: ctx.cardMap, effectsOf: ctx.effectsOf, policy: ctx.policy, turnPhase: ctx.turnPhase, isCpuTurn: cpuActive, noAttack,
    crash: cctx, cpuLanes, oppLanes, canAttack, guardCost: W.hand + W.guardKept,
  }) : 0;
  /**
   * 🆕2026-12-29（`cheerAttack`）＝**チアゾーンのシグニのアタックで倒せる相手のシグニ**（相手のシグニゾーンを1つ選んでアタックする・ライフは割らない・
   *   アタックした側は落ちない）。このターンにまだアタックできるなら `battleDoomedOpp` と同じ数え方、そうでなければ次のターンの見込み（`nextTurnLoss`）。
   *   🔴旧＝チアゾーンのシグニは効果の点だけ＝パワーの高いシグニを置く得も、除去される損も見ていなかった。
   */
  const cheerAttackOf = (me: PlayerState, them: PlayerState): number => {
    const id = me.field.cheer;
    if (!id || isZoneFrozen(me, 3) || (me === cpu ? cpuBanned : oppBanned).has(id) || signiAttacksLeft(me) !== Infinity) return 0;
    const now = (me === cpu) === cpuActive;
    const phaseNow = ctx.turnPhase === 'MAIN' || ctx.turnPhase === 'ATTACK_ARTS' || ctx.turnPhase === 'ATTACK_SIGNI' || (me === opp && ctx.turnPhase === 'ATTACK_ARTS_OP');
    if (now && (noAttack || (phaseNow && me.field.cheer_down))) return 0;
    const power = scoringPowerOf(id, ctx, powersNow);
    const best = [0, 1, 2].reduce((max, zi) => {
      const target = topOf(them, zi), front = topOf(me, 2 - zi);
      if (!target || cpuAttackValueOf(power, scoringPowerOf(target, ctx, powersNow)) !== 'winBattle' || survives(target, them)) return max;
      // 正面の自分のシグニがもう倒せるなら、そちらで数えている。
      if (now && phaseNow && front && canAttack(me, 2 - zi) && cpuAttackValueOf(scoringPowerOf(front, ctx, powersNow), scoringPowerOf(target, ctx, powersNow)) === 'winBattle') return max;
      return Math.max(max, signiValue(them, zi) + W.openLane - W.energy);
    }, 0);
    return best * (now && phaseNow ? guardedHalf : (W.nextTurnLoss ?? 0) * 0.5);
  };
  const cheerAttack = pol.cheerAttack > 0 && (cpu.field.cheer || opp.field.cheer) ? (cheerAttackOf(cpu, opp) - cheerAttackOf(opp, cpu)) * pol.cheerAttack : 0;
  /**
   * 🆕2027-01-02（CP-08）＝**近づいているリフレッシュでライフを1枚失う見込み**（点数）。
   *   毎ターン2枚引くので、残り2枚以下なら次のドローで切れる＝`refreshSoonValue`、1ターン遠いごとに0.7倍。
   *   ⚠自分の山は半分で見る＝同じ重さだと、山6枚で3枚引けるのを断った（報告 7e2d30fa の golden）。実際に切れたときの損は満額で数える。
   */
  const refreshLoss = (st: PlayerState, share: number) => {
    const w = refreshAware ? pol.refreshSoonValue : 0;
    if (w <= 0 || !refreshCostsLife(st) || refreshLifePrevented(st, ctx.cardMap)) return 0;
    // 10ターンほど先（山20枚以上）は0点。
    return Math.round(w * share * W.life * Math.max(0, 0.7 ** Math.max(0, Math.ceil(st.deck.length / 2) - 1) - 0.05));
  };
  return fieldValue(cpu) - fieldValue(opp)
    + traps + unseen + cheerAttack
    + levelChangeValue(cpu, opp, ctx, signiValue)
    + (quietGainOf(cpu) - quietGainOf(opp))
    + spellCount + grantedAttack + beat + trashFuel + coins + lrigReady + lrigAgain + rideLoss + crossSlot
    + (openLanes(cpu, opp) - openLanes(opp, cpu) + keywordLanes) * W.openLane
    + (attackerOpenLanes + crashNow.lancerLanes) * W.turnDamage
    + lethal
    + oppLethal
    + nextThreatLanes * (W.nextThreat ?? 0)
    + nextTurnLoss
    + nextLethal
    + thisTurnBattle
    + battleDoomedOpp
    + (wonLanes(cpu, opp) - wonLanes(opp, cpu)) * W.laneWin
    + [0, 1, 2].filter(zi => topOf(opp, zi) !== undefined && isZoneFrozen(opp, zi)).length * W.oppFrozen
    + (cpu.life_cloth.length - opp.life_cloth.length) * W.life
    + refreshLoss(opp, 1) - refreshLoss(cpu, 0.5)
    + (handCount(cpu, opp, cpuTurnNow) - handCount(opp, cpu, !cpuTurnNow)) * W.hand
    + (energyUnits(cpu.energy.length, pol) - energyUnits(opp.energy.length, pol)) * W.energy
    + zeroPowerEnergy
    // 🆕§5.7 `S-18`＝**ルリグのレベル差**（グロウの価値＝リミットと出せるシグニの上限）。
    + (lrigLevelOf(cpu) - lrigLevelOf(opp)) * W.lrigLevel
    // 🆕§5.7 `S-18`＝次のターンの制約（左右対称）＋【ガード】の温存（自分側だけ＝相手の手札は非公開）。
    + (nextTurnValue(cpu) - nextTurnValue(opp))
    + guardValue(cpu)
    + artsValue(cpu);
}

/** 「～のターンの間」でパワーが変わる【常】か。 */
const turnBoundMemo = new WeakMap<CardEffect, boolean>();
function turnBoundPower(e: CardEffect): boolean {
  let v = turnBoundMemo.get(e);
  if (v === undefined) {
    v = e.effectType === 'CONTINUOUS' && /"type":"(?:TURN_OWNER|IS_MY_TURN|IS_OPPONENT_TURN)"/.test(JSON.stringify(e)) && /POWER/.test(JSON.stringify(e.action));
    turnBoundMemo.set(e, v);
  }
  return v;
}

/**
 * 🆕2026-12-25（CP-14）＝**アタック時の【自】の固定の点数と、この盤面で実際に解いたときの得の差**（まだアタックできる自分のシグニの合計）。
 * 🔴旧＝「バニッシュする」は対象がいてもいなくても同じ点＝どの場面でどれを出すかの違いが採点に出なかった。
 * 🔑渡した側の盤面は直前のシグニが解いた後＝先のシグニが除いた相手を、後のシグニがもう一度数えない。
 */
export function attackTriggerGap(cpu: PlayerState, opp: PlayerState, ctx0: LookaheadCtx): number {
  const ctx = lookaheadView(ctx0, cpu, opp);
  if (ctx.noAttackPhase) return 0;
  const lctx: LookaheadCtx = { ...ctx, turnPhase: 'ATTACK_SIGNI' };
  let c = cpu, o = opp, gap = 0;
  for (const zi of [0, 1, 2]) {
    const id = cpu.field.signi[zi]?.at(-1);
    if (!id || c.field.signi[zi]?.at(-1) !== id || !zoneCanStillAttack(c, zi)) continue;
    const effs = cpuAttackTriggerEffectsOf(id, 'ON_ATTACK_SIGNI', c, o, lctx);
    if (effs.length === 0) continue;
    const before = evaluateBoard(c, o, ctx);
    for (const e of effs) {
      const after = simulateEffect(e, id, c, o, lctx);
      if (after) { c = after.cpu; o = after.opp; }
    }
    gap += evaluateBoard(c, o, ctx) - before - effectValueOf(effs, 'field', ctx.policy)
      - conditionAdjust(effs, cpu, ctx.cardMap, ctx.policy) * (ctx.policy ?? DEFAULT_CPU_POLICY).conditionProgressValue;
  }
  // 🆕2026-12-29（`cheerAttack`）＝チアゾーンのシグニもアタックする（シグニゾーンのシグニの後）＝アタック時の【自】も解く。
  const cheer = c.field.cheer;
  if ((ctx.policy ?? DEFAULT_CPU_POLICY).cheerAttack > 0 && cheer && !c.field.cheer_down && !isZoneFrozen(c, 3) && signiAttacksLeft(c) > 0) {
    const effs = cpuAttackTriggerEffectsOf(cheer, 'ON_ATTACK_SIGNI', c, o, lctx);
    if (effs.length > 0) {
      const before = evaluateBoard(c, o, ctx);
      for (const e of effs) {
        const after = simulateEffect(e, cheer, c, o, lctx);
        if (after) { c = after.cpu; o = after.opp; }
      }
      gap += evaluateBoard(c, o, ctx) - before - effectValueOf(effs, 'field', ctx.policy);
    }
  }
  return gap;
}

/** 対話に答えて resume する（1手）。答えられない形は null。 */
function answer(pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx,
  // 🆕§5.7 `S-29`（2026-09-22）＝**いま先読みしている効果の「帰結のコスト」**（対象宣言の後ろに来る任意コスト）。
  //   ⚠**本番の応答（`cpuInteractionRespond`）と同じものを渡す**＝渡さないと探索だけが別の対象を選ぶ。
  followUpCost?: DeclarationScalingCost,
  /** 🆕2026-09-27＝いま何段目の選択肢の先読みの中か（`bestChoiceByLookahead` の入れ子の上限）。 */
  choiceDepth = 0,
): ExecResult | null {
  // 相手が選ぶ対話は、相手の立場（cpu と opp を入れ替え）で答える。
  const opponentChooses = 'opponentResponds' in pending && pending.opponentResponds === true;
  const me = opponentChooses ? ctx.otherState : ctx.ownerState;
  const them = opponentChooses ? ctx.ownerState : ctx.otherState;
  const ictx: CpuInteractionCtx = { cpuState: me, oppState: them, cardMap: lctx.cardMap, effectsOf: lctx.effectsOf, isCpuTurn: opponentChooses ? lctx.isCpuTurn === false : lctx.isCpuTurn, followUpCost, policy: lctx.policy,
    // 支払いが絡む対話だけ（予約の計算は盤面ごとに重い）。
    energyReserve: !opponentChooses && (followUpCost || (pending.type === 'CHOOSE' && pending.options.some(o => o.costColors?.length))) ? simReserveOf(lctx, me) : undefined };
  switch (pending.type) {
    case 'SELECT_TARGET': {
      const heuristic = pickCpuTargets(pending, ictx);
      // 🆕2026-10-26＝`targetLookahead >= 2`＝探索の中でも対象を候補ごとに解決して比べる（相手が選ぶ対話は従来どおり）。
      // 🆕2026-12-20＝2体以上を場に出す形だけは既定でも比べる（どの組を出せるかで、先に撃つか後に撃つかの比較が変わる）。
      const fieldSet = typeof pending.count === 'number' && pending.count >= 2 && pending.thenAction?.type === 'ADD_TO_FIELD';
      // 🆕2026-12-26（CP-12）＝相手のアーツステップでも比べる（`defenseTargetSearch`）＝使うかどうかの見積もりを、実際の対象選びと揃える。
      const defending = lctx.isCpuTurn === false && lctx.turnPhase === 'ATTACK_ARTS_OP' && (lctx.policy ?? DEFAULT_CPU_POLICY).defenseTargetSearch > 0;
      const best = !opponentChooses && ((lctx.policy ?? DEFAULT_CPU_POLICY).targetLookahead >= 2 || !!lctx.goal || defending || fieldSet || isFreeDiscardCount(pending, me, lctx))
        ? bestTargetByLookahead(pending, ctx, lctx, heuristic, followUpCost, choiceDepth)
        : null;
      return resumeSelectTarget(best ?? heuristic, pending, ctx);
    }
    case 'SEARCH': {
      const picked = pickCpuSearch(pending, ictx);
      return resumeSearch((lctx.goal && !opponentChooses && choiceDepth < CHOICE_DEPTH && searchNoneByGoal(pending, picked, ctx, lctx, followUpCost, choiceDepth)) || picked, pending, ctx);
    }
    case 'CHOOSE': {
      // 🆕2026-09-27＝「AかB」は各肢を解決して比べる（比べられなければ従来の選び方）。
      const best = bestChoiceByLookahead(pending, ctx, lctx, followUpCost, choiceDepth);
      if (best) {
        const done1 = resolveChoice(best, pending, ctx, lctx);
        if (done1) return done1;
      }
      // 🆕2026-10-26＝「４つから２つまで選ぶ」は組み合わせを解決して比べる（`multiChoiceLookahead`）。
      const bestMulti = opponentChooses ? null : bestMultiChoiceByLookahead(pending, ctx, lctx, followUpCost, choiceDepth);
      if (bestMulti) return resumeChoose(bestMulti, pending, ctx);
      // 🆕2026-12-29＝「する」側が2つ以上あるときは、どれをするかを先に比べる（支払いのある肢も・`choiceAll`）。
      const accept = choiceAllOn(lctx) && !opponentChooses && !pending.multiSelect ? bestAcceptByLookahead(pending, ctx, lctx, followUpCost, choiceDepth) : null;
      const picked = (accept && cpuPayForOption(pending.options.find(o => o.id === accept)!, ictx)) || pickCpuChoice(pending, ictx);
      const id = picked[0] ?? '';
      const opt = pending.options.find(o => o.id === id);
      if (pending.leaveSubstituteAsk || pending.costlessOpponentChoice) return resumeChoose(id, pending, ctx);
      if (pending.opponentResponds) return resumeOpponentPayOptional(id, picked.slice(1), pending, ctx);
      // 🆕2026-12-19＝本番の応答が「しない」を選べるようになったので、先読みの中でも同じに比べる（`optionalCostLookahead` 2）。
      const declined = opt && choiceDepth < CHOICE_DEPTH && (lctx.policy ?? DEFAULT_CPU_POLICY).optionalCostLookahead >= 2
        ? declineIfBetter(pending, opt.id, picked, ctx, lctx, followUpCost, choiceDepth) : null;
      if (declined) return resumeChoose(declined, pending, ctx);
      if (opt?.costColors?.length || opt?.coinCost) return resumeOptionalCost(id, picked.slice(1), pending, ctx);
      return resumeChoose(pending.multiSelect ? picked : id, pending, ctx);
    }
    case 'LOOK_AND_REORDER': {
      // 🆕2026-12-01＝本番の応答（`cpuInteractionRespond`）と同じ並べ方（先読みだけ別の答えにしない）。
      const r = pickCpuLookReorder(pending, ictx, pending.destOwner === 'self');
      return resumeLookAndReorder(r.order, r.trash, pending, ctx, r.bottom);
    }
    case 'SELECT_ZONE': {
      const z = pickCpuEmptySigniZone(pending.owner === 'self' ? ctx.ownerState : ctx.otherState, pending.owner === 'self' ? { state: ctx.otherState, facingTurn: !(lctx.isCpuTurn ?? true) } : { state: ctx.ownerState, facingTurn: lctx.isCpuTurn ?? true, hostile: true },
        { cardNum: pending.cardNum, cardMap: ctx.cardMap, policy: lctx.policy }, pending.allowedZones);
      return z === null ? null : resumeSelectZone(z, pending, ctx);
    }
    case 'SELECT_SIGNI_ZONE': {
      if (pending.riseOnto) {
        return pending.riseOnto.length
          ? resumeSelectSigniZone(pickRiseOntoZone(pending.riseOnto, pending.owner === 'self' ? ctx.ownerState : ctx.otherState, ctx.cardMap), pending, ctx)
          : null;
      }
      const z = pickCpuEmptySigniZone(pending.owner === 'self' ? ctx.ownerState : ctx.otherState, pending.owner === 'self' ? { state: ctx.otherState, facingTurn: !(lctx.isCpuTurn ?? true) } : { state: ctx.ownerState, facingTurn: lctx.isCpuTurn ?? true, hostile: true },
        { cardNum: pending.cardNum, cardMap: ctx.cardMap, policy: lctx.policy }, pending.allowedZones);
      return z === null ? null : resumeSelectSigniZone(z, pending, ctx);
    }
    case 'SELECT_VIRUS_ZONE':
      return resumeSelectVirusZone(pickCpuVirusZone(pending, pending.owner === 'self' ? ctx.ownerState : ctx.otherState, { ...ictx, targetIsCpu: pending.owner === 'self' }), pending, ctx);
    case 'ALLOCATE_POWER': return resumeAllocatePower(pickCpuAllocatePower(pending, { ...ictx, fieldPowers: () => lctx.powersOf?.(ctx.ownerState, ctx.otherState) ?? new Map() }), pending, ctx);
    case 'REARRANGE_SIGNI': {
      if ((lctx.policy ?? DEFAULT_CPU_POLICY).rearrangeSim <= 0) {
        const choice = pickCpuRearrange(pending);
        return choice ? resumeRearrangeSigni(choice, pending, ctx) : null;
      }
      // 🆕2026-12-29（CP-37 の残り）＝途中に配置し直しがある効果も最後まで解く（旧＝「しない」を選んだ時点で解けない扱い＝
      //   その効果は探索に入らず、対象も選択肢も比べられなかった）。
      const best = choiceDepth < CHOICE_DEPTH ? bestRearrange(pending, ctx, lctx, withTurnDamage(lctx), followUpCost, choiceDepth + 1) : undefined;
      const side = pending.owner === 'self' ? ctx.ownerState : ctx.otherState;
      const arr = best === undefined ? pickCpuRearrange(pending) : best;
      return resumeRearrangeSigni(buildRearrangeSigniArrangement(arr, pending.mode, side.field.signi, side.field.signi_traps), pending, ctx);
    }
    case 'REVEAL_CARDS': return resumeRevealCards(pending, ctx);
    default: return null;
  }
}

/**
 * 🆕2026-12-29（報告 2f19a33f）＝「N枚まで探す」で、1枚も取らないほうが勝てるなら空の選択を返す（`goal` があるときだけ）。
 * 例＝エナの合計が7枚以下なら勝てる場面の《奮闘努力》（2枚までエナに置く）。
 */
function searchNoneByGoal(
  pending: Extract<PendingInteractionDef, { type: 'SEARCH' }>, picked: string[], ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string[] | null {
  if (!lctx.goal || picked.length === 0 || pending.revealedMustPick) return null;
  const goalAt = (sel: string[]) => {
    const end = runToDone(resumeSearch(sel, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
    return end ? lctx.goal!(end.cpu, end.opp) : 0;
  };
  return goalAt(picked) <= 0 && goalAt([]) > 0 ? [] : null;
}

/** 本番の応答用（`cpuInteractionRespond`）。 */
export function pickCpuSearchNoneByGoal(pending: PendingInteractionDef, picked: string[], ctx: ExecCtx, lctx: LookaheadCtx): string[] | null {
  if (pending.type !== 'SEARCH' || !lctx.goal) return null;
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    return searchNoneByGoal(pending, picked, { ...ctx, logs: [], ownerState: clone(ctx.ownerState),
      otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)) }, lctx, undefined, 0);
  } catch { return null; } finally { setRng(prevRng); }
}

/** 🆕2026-12-19＝「してもよい」を、する／しないの両方を解決して比べ、しないほうが真に高いときだけ断る肢の id を返す（先読みの中用）。 */
function declineIfBetter(
  pending: PendingInteractionDef, optId: string, picked: string[], ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string | null {
  if (pending.type !== 'CHOOSE' || pending.multiSelect || pending.namePool || pending.nameDeclare) return null;
  const opt = pending.options.find(o => o.id === optId);
  const decline = pending.options.find(o => o.available && isDeclineOption(o));
  if (!opt || !decline || isDeclineOption(opt)) return null;
  const first = opt.costColors?.length || opt.coinCost
    ? resumeOptionalCost(optId, picked.slice(1), pending, ctx) : resumeChoose(optId, pending, ctx);
  const pay = runToDone(first, ctx, lctx, followUpCost, choiceDepth + 1);
  const dec = runToDone(resumeChoose(decline.id, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
  if (!pay || !dec) return null;
  return evaluateBoard(dec.cpu, dec.opp, lctx) > evaluateBoard(pay.cpu, pay.opp, lctx) ? decline.id : null;
}

/** 対話に答え続けて効果を最後まで解決する（CPU が効果の持ち主）。解決しきれなければ null。 */
function runToDone(
  first: ExecResult, base: ExecCtx, lctx: LookaheadCtx, followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): { cpu: PlayerState; opp: PlayerState } | null {
  let result = first;
  const quiet = (lctx.policy ?? DEFAULT_CPU_POLICY).peekSwap > 0;
  let seen = lctx.seenRefs ?? '';
  for (let step = 0; !result.done; step++) {
    if (step >= STEP_CAP) return null;
    if (quiet) seen += JSON.stringify(result.pending);
    const next = answer(result.pending, { ...base, ownerState: result.ownerState, otherState: result.otherState, logs: result.logs }, quiet ? { ...lctx, seenRefs: seen } : lctx,
      followUpCost, choiceDepth);
    if (!next) return null;
    result = next;
  }
  // 🆕2027-01-02（CP-08）＝**デッキが0枚になったらリフレッシュ**（ライフ1枚がトラッシュへ）＝実戦と同じ `applyRefreshOnDone`。
  //   🔴旧＝デッキ0枚・ライフそのままで点を付けていた＝相手の山を切らせる得（《グレイブ・カース》）も、自分の山を切らす損も0点。
  const refreshes = (lctx.policy ?? DEFAULT_CPU_POLICY).refreshAware > 0;
  if (refreshes) result = applyRefreshOnDone(result, lctx.cardMap);
  let end = { cpu: result.ownerState, opp: result.otherState };
  if (refreshes && !lctx.inLeaveTrigger) end = applyRefreshTriggersSim(base, end, lctx);
  // 🆕2026-12-29＝枚数が変わらない入れ替え（相手の手札・ライフクロス・引いて捨てる）の点（`peekSwap`）。
  if (quiet) {
    end = withQuietGain({ cpu: base.ownerState, opp: base.otherState }, end, { cardMap: lctx.cardMap, effectsOf: lctx.effectsOf, policy: lctx.policy, seen });
  }
  // 🆕2026-12-27（報告 c208935d）＝この効果で【ビート】になったカードの【自】も解決する（`beatValue`）。
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).beatValue > 0 && !lctx.inLeaveTrigger && end.cpu.beat_became_just?.length) end = applyBeatTriggersSim(base.ownerState, end, lctx);
  // 🆕2026-12-28（報告 a1442961）＝この効果で場に出たシグニの【出】も解決する（`placedTriggers`）。
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).placedTriggers > 0 && !lctx.inLeaveTrigger) end = applyPlacedTriggersSim(base, end, lctx);
  // 🆕2026-12-19（報告 cf92d815）＝この効果でドライブ状態になったシグニの【自】も解決する（`driveTriggers`）。
  return (lctx.policy ?? DEFAULT_CPU_POLICY).driveTriggers > 0 && !lctx.inLeaveTrigger && end.cpu.drive_became_just?.length
    ? applyDriveTriggersSim(base.ownerState, end, lctx) : end;
}

/**
 * 🆕2027-01-02（CP-08）＝**この効果でリフレッシュしたときの【自】を先読みに入れる**（両者・1段まで・規則は実戦と同じ `collectRefreshTriggers`）。
 *   例＝《簒奪の花嫁　アルフォウ》「あなたがリフレッシュしたとき、最初のリフレッシュなら対戦相手のシグニ1体をバニッシュ」。
 */
function applyRefreshTriggersSim(base: ExecCtx, after: { cpu: PlayerState; opp: PlayerState }, lctx: LookaheadCtx): { cpu: PlayerState; opp: PlayerState } {
  const times = (b: PlayerState, a: PlayerState) => Math.max(0, (a.refresh_count_this_turn ?? 0) - (b.refresh_count_this_turn ?? 0));
  const mine = times(base.ownerState, after.cpu), theirs = times(base.otherState, after.opp);
  if (mine + theirs === 0 || !lctx.effectsMap) return after;
  const cpuTurn = lctx.isCpuTurn ?? true;
  const tctx = {
    hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: cpuTurn ? 'cpu' : 'opp', turnPhase: lctx.turnPhase ?? 'MAIN',
    effectsMap: lctx.effectsMap, cardMap: lctx.cardMap, genId: () => 'sim',
  };
  let { cpu, opp } = after;
  // ターンプレイヤーの【自】が先。
  for (const side of cpuTurn ? ['cpu', 'opp'] as const : ['opp', 'cpu'] as const) {
    const own = side === 'cpu';
    const got = collectRefreshTriggers(tctx, side, own ? cpu : opp, own ? opp : cpu, own ? mine : theirs, own ? theirs : mine);
    if (got.entries.length === 0) continue;
    let me = own ? cpu : opp, them = own ? opp : cpu;
    if (got.usedOncePerTurnIds.length) me = { ...me, actions_done: [...(me.actions_done ?? []), ...got.usedOncePerTurnIds] };
    if (got.firedOnceDelayed) me = consumeOnceDelayedTriggers(me, 'ON_REFRESH');
    for (const { effect, cardNum } of got.entries) {
      const r = effect && simulateEffect(effect, cardNum, me, them, { ...lctx, isCpuTurn: own ? cpuTurn : !cpuTurn, inLeaveTrigger: true });
      if (r) { me = r.cpu; them = r.opp; }
    }
    if (own) { cpu = me; opp = them; } else { opp = me; cpu = them; }
  }
  return { cpu, opp };
}

/** 🆕2026-09-27＝選択肢の先読みの入れ子の上限（肢の中でまた「AかB」が出たら、そこから先は従来の選び方）。 */
const CHOICE_DEPTH = 2;

const choiceAllOn = (lctx: LookaheadCtx) => (lctx.policy ?? DEFAULT_CPU_POLICY).choiceAll > 0;

/**
 * 🆕2027-01-02＝先読みの中で任意の支払いをするときに残すエナ（本番の応答 `cpuInteractionRespond` と同じ予約）。
 * 🔴旧＝アーツを使うかの先読みだけ予約を知らず「払える」と読んで《停空飛翔》《イレイザー・スマッシュ》を使い、本番では予約のため断っていた。
 */
const simReserveOf = (lctx: LookaheadCtx, me: PlayerState): CpuInteractionCtx['energyReserve'] =>
  lctx.energyReserve ?? ((lctx.policy ?? DEFAULT_CPU_POLICY).payReserveSim > 0 ? lctx.reserveFor?.(me) : undefined);

/** 肢を1つ選んで解決する（支払いのある肢は本番と同じ選び方で払う・相手が選ぶ形は相手が払う）。払えなければ `null`。 */
function resolveChoice(id: string, pending: Extract<PendingInteractionDef, { type: 'CHOOSE' }>, ctx: ExecCtx, lctx: LookaheadCtx): ExecResult | null {
  const opt = pending.options.find(o => o.id === id);
  if (!opt) return null;
  if (pending.leaveSubstituteAsk || pending.costlessOpponentChoice) return resumeChoose(id, pending, ctx);
  const paid = cpuPayForOption(opt, pending.opponentResponds
    ? { cpuState: ctx.otherState, cardMap: lctx.cardMap } : { cpuState: ctx.ownerState, cardMap: lctx.cardMap, energyReserve: opt.costColors?.length ? simReserveOf(lctx, ctx.ownerState) : undefined });
  if (!paid) return null;
  if (pending.opponentResponds) return resumeOpponentPayOptional(id, paid.slice(1), pending, ctx);
  return opt.costColors?.length || opt.coinCost ? resumeOptionalCost(id, paid.slice(1), pending, ctx) : resumeChoose(id, pending, ctx);
}

/** 「する」側の肢が2つ以上ある「してもよい」で、どれをするか（する／しないは呼び出し側が比べる）。 */
function bestAcceptByLookahead(
  pending: Extract<PendingInteractionDef, { type: 'CHOOSE' }>, ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string | null {
  const avail = pending.options.filter(o => o.available);
  const accepts = avail.filter(o => !isDeclineOption(o));
  if (accepts.length < 2 || accepts.length === avail.length) return null;
  return bestChoiceByLookahead({ ...pending, options: accepts }, ctx, lctx, followUpCost, choiceDepth);
}

/**
 * 🆕2026-09-27（ユーザー指摘「WDA3 のディノスを CPU が弱く使っている」）＝**「AかB」の選択肢を、各肢を解決した盤面で比べる**。
 * 🔴**なぜ要るか**＝`pickCpuChoice` は「AかB」を**押せる肢から乱数で**選んでいた＝ディノスの【出】
 *   （「赤と緑の＜龍獣＞を公開する」か「このシグニを場からトラッシュに置く」）で、公開できるのに半分は自分をトラッシュしていた。
 * ■ 比べるのは**支払いの無い「AかB」だけ**＝断る肢がある形（「する」側を選ぶ）・支払いのある肢・複数選択・カード名の宣言・
 *   相手が選ぶ形は従来どおり（`null` を返す）。
 * ■ 各肢は**最後まで解決して** `evaluateBoard`（CPU＝`ctx.ownerState` の目線）で採点し、**一番高い肢が1つに決まるときだけ**返す
 *   （全部同点・解決しきれない肢しか無いなら `null`＝従来の選び方。一番良い肢が複数で悪い肢もあるなら、良いほうの先頭）。
 */
function bestChoiceByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string | null {
  if (pending.type !== 'CHOOSE' || choiceDepth >= CHOICE_DEPTH) return null;
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).choiceLookahead <= 0) return null;   // 旧挙動（`legacy-choice`）
  // 🆕2026-12-15＝カード名の宣言（`nameDeclare`）も比べない＝先読みは相手のデッキの並びまで知って解決する（当て物が当たり放題になる）。
  //   宣言は `cpuDeclareName.ts` が公開情報だけで決める。
  if (pending.multiSelect || pending.namePool || pending.nameDeclare) return null;
  // 🆕2026-12-29（`choiceAll`）＝先読みの中で**相手が選ぶ**形は、相手が自分に一番都合のよい肢を選ぶと読む（旧＝乱数）。
  const all = choiceAllOn(lctx);
  const byOpponent = !!pending.opponentResponds;
  if (!all && (byOpponent || pending.leaveSubstituteAsk || pending.costlessOpponentChoice)) return null;
  // 🔴2026-12-22（報告 21005173）＝当て物の宣言（色・種類・レベル・アイコン）も比べない＝手札や山の実物で解決して当たり放題だった。
  if (guessSpecOf(pending)) return null;
  const avail = pending.options.filter(o => o.available);
  if (avail.some(isDeclineOption) && !(all && byOpponent)) return null;
  if (!all && avail.some(o => o.costColors?.length || o.coinCost)) return null;
  if (avail.length < 2) return null;
  let best: { id: string; v: number } | null = null;
  let tied = false, worse = false;
  // 同点なら効果そのものの点が高い肢（それも同じなら先頭）。
  const order = !all ? avail : avail.map((o, i) => ({ o, i, s: choiceActionValue(o.action, lctx.policy) * (byOpponent ? -1 : 1) }))
    .sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.o);
  for (const o of order) {
    const first = resolveChoice(o.id, pending, ctx, lctx);
    const end = first && runToDone(first, ctx, lctx, followUpCost, choiceDepth + 1);
    if (!end) continue;
    const v = evaluateBoard(end.cpu, end.opp, lctx) * (byOpponent ? -1 : 1);
    if (!best || v > best.v) { worse ||= !!best; best = { id: o.id, v }; tied = false; } else if (v === best.v) tied = true; else worse = true;
  }
  // 🔴2026-12-29（報告 cba1c0ec）＝一番良い肢が2つあっても、それより悪い肢があるなら良いほうの先頭を取る。旧＝全部の肢から乱数＝悪い肢も選んだ。
  return best && (all || !tied || worse) ? best.id : null;
}

/**
 * 🆕2026-12-01（ユーザー指示「CPU が何も考えずに処理しているもの」③）＝**相手の効果で CPU が「AかB」を選ぶ形も、各肢を解決した盤面で比べる**。
 * 🔴旧＝`bestChoiceByLookahead` は「相手が選ぶ形」（`opponentResponds`）を除外し、`pickCpuChoice` の**乱数**に落ちていた
 *   ＝「対戦相手は〜か〜を選ぶ」で CPU は損な肢を半分の確率で選んでいた。
 * ■ `ctx` は**効果の持ち主**（相手）を `ownerState` に持つ＝engine は持ち主の目線で解決する。採点だけ CPU（`otherState`）の目線。
 * ■ 支払いのある肢は比べない（従来どおり）。断る肢も比べる（応答者にとっては本物の選択）。同点なら `null`＝従来の選び方。
 */
export function pickCpuResponderChoiceByLookahead(pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx): string | null {
  // 🆕2026-12-29（`choiceAll`）＝CPU が払う肢（「《無》を支払ってもよい」）も、払った盤面と払わない盤面で比べる（旧＝払えるなら必ず払う）。
  const all = choiceAllOn(lctx);
  if (pending.type !== 'CHOOSE' || pending.multiSelect || pending.namePool || pending.nameDeclare || guessSpecOf(pending)) return null;
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).choiceLookahead <= 0) return null;
  const avail = pending.options.filter(o => o.available);
  if (avail.length < 2 || (!all && avail.some(o => o.costColors?.length || o.coinCost))) return null;
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.otherState, ctx.ownerState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideOpponentCards(clone(ctx.ownerState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)), otherState: hideDeckOrder(clone(ctx.otherState), seed),
    };
    // 途中の選択は効果の持ち主の目線で答える（持ち主のターンかは CPU のターンの逆）。
    const ownerLctx: LookaheadCtx = { ...lctx, isCpuTurn: !(lctx.isCpuTurn ?? true) };
    let best: { id: string; v: number } | null = null;
    let tied = false, worse = false;
    for (const o of avail) {
      const paid = all && pending.opponentResponds && !pending.leaveSubstituteAsk && !pending.costlessOpponentChoice
        ? cpuPayForOption(o, { cpuState: hidden.otherState, cardMap: lctx.cardMap, energyReserve: lctx.energyReserve }) : [o.id];
      if (!paid) continue;
      const end = runToDone(paid.length > 1 || (all && pending.opponentResponds && !pending.leaveSubstituteAsk && !pending.costlessOpponentChoice)
        ? resumeOpponentPayOptional(o.id, paid.slice(1), pending, hidden) : resumeChoose(o.id, pending, hidden), hidden, ownerLctx, undefined, 1);
      if (!end) continue;
      const v = evaluateBoard(end.opp, end.cpu, lctx);   // end.cpu＝持ち主（相手）・end.opp＝CPU
      if (!best || v > best.v) { worse ||= !!best; best = { id: o.id, v }; tied = false; } else if (v === best.v) tied = true; else worse = true;
    }
    return best && (all || !tied || worse) ? best.id : null;
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/** 全部の組を試す上限（1組＝効果1つを最後まで解決する）。 */
const MULTI_COMBO_CAP = 40;
/** 大きさ `k` の組の数（重複を許すかどうか）。 */
function multiComboCount(n: number, k: number, repeat: boolean): number {
  let c = 1;
  for (let i = 1; i <= k; i++) c = c * ((repeat ? n + k : n + 1) - i) / i;
  return c;
}

/**
 * 🆕2026-10-26（`scripts/selfplay/cpuSimDrift.ts` で見つけた）＝**「以下の４つから２つまで選ぶ」の組み合わせを、各組を解決した盤面で比べる**。
 * 🔴**なぜ要るか**＝複数選択は `pickCpuChoice` が**押せる肢から乱数で**選んでいた＝《炎竜毒蛇》《紅蓮乙女　遊月》型のアーツで、
 *   盤面を空にできるのに「トラッシュから回収」と「パワーマイナス」を選ぶ、といったことが起きていた（計器で採点のズレが −10,000 前後）。
 * ■ 比べるのは**支払いの無い肢だけの複数選択**（同じ肢を2回選べる形・カード名の宣言・相手が選ぶ形は従来どおり）。
 *   「まで」（`upTo`）なら1つ〜count 個、そうでなければちょうど count 個の組を全部（多い組から）解決して、一番高い組を返す。
 */
function bestMultiChoiceByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string[] | null {
  if (pending.type !== 'CHOOSE' || choiceDepth >= CHOICE_DEPTH || !pending.multiSelect) return null;
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).multiChoiceLookahead <= 0) return null;
  const all = choiceAllOn(lctx);
  const repeat = !!pending.allowRepeat;
  if (pending.namePool || (repeat && !all) || pending.opponentResponds || pending.leaveSubstituteAsk || pending.costlessOpponentChoice) return null;
  const avail = pending.options.filter(o => o.available);
  if (avail.some(o => o.costColors?.length || o.coinCost)) return null;
  const ids = avail.filter(o => !isDeclineOption(o)).map(o => o.id);
  const max = repeat ? (ids.length > 0 ? pending.count : 0) : Math.min(pending.count, ids.length);
  // 🆕2026-12-29＝「まで」なら1つも選ばないのも比べる（どれも損な盤面・`choiceAll`）。
  const min = pending.upTo ? (all ? 0 : 1) : max;
  if (max < 1 || (ids.length > 6 && !all)) return null;
  const combos: string[][] = [];
  const walk = (start: number, cur: string[], size: number) => {
    if (cur.length === size) { combos.push([...cur]); return; }
    for (let i = start; i < ids.length; i++) walk(repeat ? i : i + 1, [...cur, ids[i]], size);
  };
  const craftGain = craftUseGains(avail, ctx, lctx);
  const scoreOf = (sel: string[]): number | null => {
    const end = runToDone(resumeChoose(sel, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
    return end ? evaluateBoard(end.cpu, end.opp, lctx) + sel.reduce((n, id) => n + (craftGain.get(id) ?? 0), 0) : null;
  };
  // 肢が多くて全部の組を試せないときは、一番良い肢を1つずつ足す（足しても良くならなければ止める）。
  if (ids.length > 6 || multiComboCount(ids.length, max, repeat) > MULTI_COMBO_CAP) {
    let cur: string[] = [], curV = min === 0 ? scoreOf([]) : null;
    while (cur.length < max) {
      let step: { sel: string[]; v: number } | null = null;
      for (const id of ids) {
        if (!repeat && cur.includes(id)) continue;
        const sel = [...cur, id].sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
        const v = scoreOf(sel);
        if (v !== null && (!step || v > step.v)) step = { sel, v };
      }
      if (!step || (cur.length >= min && curV !== null && step.v <= curV)) break;
      cur = step.sel; curV = step.v;
    }
    return curV === null || cur.length < min ? null : cur;
  }
  for (let size = max; size >= min; size--) walk(0, [], size);
  if (combos.length < 2) return null;
  let best: { sel: string[]; v: number } | null = null;
  for (const sel of combos) {
    const v = scoreOf(sel);
    if (v !== null && (!best || v > best.v)) best = { sel, v };
  }
  return best?.sel ?? null;
}

/**
 * 🆕2026-12-24 §5.3 `O-615`＝**「〜のクラフトからN種類をルリグデッキに加える」の肢ごとの、いま使ったときの得**（使えない・損なら 0）。
 * 🔴これが無いと、加えただけの盤面はどの組も同点＝いつも先頭の2種類を選んでいた（トラッシュに【ガード】が無いのにホワイトを取る）。
 */
function craftUseGains(
  options: Extract<PendingInteractionDef, { type: 'CHOOSE' }>['options'], ctx: ExecCtx, lctx: LookaheadCtx,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const o of options) {
    const a = o.action as { type: string; id?: string; value?: unknown };
    if (a.type !== 'STUB' || a.id !== 'INTERNAL_GEN_TOKEN_TO_LRIG_DECK' || typeof a.value !== 'string') continue;
    const cost = parseGrowCost(cardOf(lctx.cardMap, a.value)?.Cost ?? '').reduce((n, c) => n + c.count, 0);
    if (cost > ctx.ownerState.energy.length) continue;
    out.set(o.id, Math.max(0, scoreCardUseGain(a.value, cost, ctx.ownerState, ctx.otherState, lctx, 'lrig_deck') ?? 0));
  }
  return out;
}

/**
 * 🆕2027-01-02＝**次にグロウするルリグの【出】を発動したときの得**（グロウ先が無い・【出】が無ければ null）。
 * 解決しきれない【出】は 0＝「止める理由は無い」と数える。
 */
function nextGrowOnPlayGain(cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number | null {
  const effectsMap = { get: (id: string) => [...lctx.effectsOf(id)] } as unknown as Map<string, CardEffect[]>;
  const growCostOf = (cost: string) => parseGrowCost(cost).reduce((n, x) => n + x.count, 0);
  const next = listGrowCandidates({ my: cpu, cardMap: lctx.cardMap, effectsMap })
    .find(c => growCostOf(c.GrowCost) <= cpu.energy.length);
  const id = next && cpu.lrig_deck.find(x => cardOf(lctx.cardMap, x)?.CardNum === next.CardNum);
  if (!next || !id) return null;
  const grown: PlayerState = { ...cpu, energy: cpu.energy.slice(growCostOf(next.GrowCost)), lrig_deck: cpu.lrig_deck.filter(x => x !== id), field: { ...cpu.field, lrig: [...cpu.field.lrig, id] } };
  const own = lctx.effectsOf(id).filter(e => e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY') && (e.triggerScope ?? 'self') === 'self');
  return own.length === 0 ? null : own.reduce((sum, e) => sum + (scoreEffectGain(e, id, grown, opp, lctx) ?? 0), 0);
}

/**
 * 🆕2026-10-26＝**任意のコスト（「《白》を支払ってもよい」）を、払った盤面と断った盤面で比べる**（`optionalCostLookahead`）。
 * 🔴なぜ要るか（`scripts/selfplay/cpuSimDrift.ts`）＝従来は払えるなら必ず払う＝《羅星姫　ペルセデス》の【出】《白》を
 *   **チアゾーンが埋まっていて何も起きないのに払っていた**（エナ1枚の損）。
 * 断るほうが**真に高いとき**だけ断る肢の id を返す（それ以外は `null`＝従来どおり払う）。`picked` は従来の選び方（`[肢, 払うエナ…]`）。
 */
export function pickCpuOptionalCostByLookahead(pending: PendingInteractionDef, picked: string[], ctx: ExecCtx, lctx: LookaheadCtx): string | null {
  // 🆕2026-12-19（報告 b8ea5823／93ec9b78／29161d39）＝`optionalCostLookahead` 2＝**手札を捨てる・自分のシグニをトラッシュに置く**などの
  //   エナ・コイン以外の任意のコスト（肢に支払いの欄が無い形）も比べる。🔴旧＝その形は必ず「する」を選んだ。
  const level = (lctx.policy ?? DEFAULT_CPU_POLICY).optionalCostLookahead;
  if (level <= 0) return null;
  if (pending.type !== 'CHOOSE' || pending.multiSelect || pending.opponentResponds || pending.leaveSubstituteAsk || pending.costlessOpponentChoice) return null;
  const opt = pending.options.find(o => o.id === picked[0]);
  const hasPay = !!(opt?.costColors?.length || opt?.coinCost);
  if (!opt || isDeclineOption(opt) || (!hasPay && level < 2) || pending.namePool || pending.nameDeclare) return null;
  const decline = pending.options.find(o => o.available && isDeclineOption(o));
  if (!decline) return null;
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
    };
    let first = hasPay ? resumeOptionalCost(opt.id, picked.slice(1), pending, hidden) : resumeChoose(opt.id, pending, hidden);
    // 🆕2026-12-28（報告 58b88148）＝コストで捨てる手札は、続きの配置まで読んで選ぶ（本番の選び方と揃える・`handPickSearch`）。
    if (lctx.extend && !first.done && first.pending.type === 'SELECT_TARGET' && isHandPick(first.pending, first.ownerState, lctx.policy)) {
      const at: ExecCtx = { ...hidden, ownerState: first.ownerState, otherState: first.otherState, logs: first.logs };
      const base = pickCpuTargets(first.pending, { cpuState: at.ownerState, oppState: at.otherState, cardMap: lctx.cardMap, effectsOf: lctx.effectsOf });
      first = resumeSelectTarget(bestTargetByLookahead(first.pending, at, lctx, base, undefined, 0, lctx.extend) ?? base, first.pending, at);
    }
    const pay = runToDone(first, hidden, lctx, undefined, 1);
    const dec = runToDone(resumeChoose(decline.id, pending, hidden), hidden, lctx, undefined, 1);
    if (!pay || !dec) return null;
    // 🔴2027-01-02＝「このターン、センタールリグの【出】能力は発動しない」は盤面が変わらず同点＝いつも使い、得になる【出】まで止めていた
    //   （《花咲乱　遊月・参》→《遊月・四篝》）。次のグロウ先の【出】が損になるときだけ使う。
    if ((lctx.policy ?? DEFAULT_CPU_POLICY).growOnPlayAware > 0 && pay.cpu.suppress_center_on_play && !dec.cpu.suppress_center_on_play) {
      const gain = nextGrowOnPlayGain(dec.cpu, dec.opp, lctx);
      if (gain !== null) return gain >= 0 ? decline.id : null;
    }
    // 🆕2026-12-19（報告 9787360a）＝続きを浅く探索した点で比べる（`extend`・メインフェイズだけ渡る）。
    const score = (b: { cpu: PlayerState; opp: PlayerState }) => lctx.extend?.(b.cpu, b.opp) ?? evaluateBoard(b.cpu, b.opp, lctx);
    // 🆕2026-12-27（報告 2399a90a）＝払って得るコインは、使い道のある分だけ高く見る（`coinGainValue`）。
    const pol = lctx.policy ?? DEFAULT_CPU_POLICY;
    const useful = (st: PlayerState) => usefulCoins(st, lctx.effectsOf, lctx.cardMap, pol.coinKeyCost > 0);
    const coinGain = pol.coinGainValue > 0 && (pay.cpu.coins ?? 0) > (dec.cpu.coins ?? 0)
      ? Math.max(0, useful(pay.cpu) - useful(dec.cpu)) * pol.coinGainValue : 0;
    return score(dec) > score(pay) + coinGain ? decline.id : null;
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/** 🆕2026-10-26＝**本番の応答で「４つから２つまで選ぶ」を先読みで選ぶ**（`cpuInteractionRespond`）。規律は `pickCpuChoiceByLookahead` と同じ。 */
export function pickCpuMultiChoiceByLookahead(pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx): string[] | null {
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
    };
    return bestMultiChoiceByLookahead(pending, hidden, lctx, undefined, 0);
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-10-26（ユーザー「効果の対象選びが強い手になると強くなる」）＝**効果の対象を、候補ごとに最後まで解決した盤面で比べる**。
 * 🔴**なぜ要るか**＝`pickCpuTargets` は「相手の一番強い札」の並びだけで選ぶ＝**パワーを下げる効果で落とせない大物を狙う**、
 *   **バニッシュしても次のアタックが通らない札を選ぶ**、といった「盤面で見れば明らかな損」を見ない。
 * ■ 比べるのは**1体を選ぶ形だけ**（パワー合計の上限・レベル合計の制約・相手が選ぶ形は従来どおり＝`null`）。
 *   任意（`optional`）なら「選ばない」も1つの候補として比べる。
 * ■ 🔑**従来の選び方（`heuristic`）より点数が真に高いときだけ**差し替える＝同点なら従来どおり（挙動を無駄に揺らさない）。
 */
function bestTargetByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx, heuristic: string[],
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
  /** 🆕2026-12-27＝続きまで読んだ点（レベルを変える効果だけ・`levelTargetSearch`）。 */
  extend?: (cpu: PlayerState, opp: PlayerState) => number,
): string[] | null {
  if (pending.type !== 'SELECT_TARGET' || choiceDepth >= CHOICE_DEPTH) return null;
  // 🆕2026-12-27＝「それぞれレベルの異なる」（`distinct` だけ）は、守る組の中で入れ替えて比べる（【ビート】にするレベルの組など）。
  const constraint = pending.selectionConstraint;
  if (pending.totalPowerMax !== undefined || (constraint && Object.keys(constraint).some(k => k !== 'distinct'))) return null;
  const want = typeof pending.count === 'number' ? pending.count : 1;
  if (want !== 1) return bestTargetSetByLookahead(pending, want, ctx, lctx, heuristic, followUpCost, choiceDepth);
  const unplaceable = new Set(pending.unplaceableCards ?? []);
  const options: string[][] = pending.candidates.filter(c => !unplaceable.has(c)).slice(0, TARGET_CANDIDATE_CAP).map(c => [c]);
  if (pending.optional) options.push([]);
  if (options.length < 2) return null;
  const score = (sel: string[]): number | null => {
    const end = runToDone(resumeSelectTargetPreview(sel, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
    return end ? extend?.(end.cpu, end.opp) ?? evaluateBoard(end.cpu, end.opp, lctx) : null;
  };
  const base = score(heuristic);
  if (base === null) return null;
  let best: { sel: string[]; v: number } | null = null;
  for (const sel of options) {
    if (sel.length === heuristic.length && sel.every((c, i) => c === heuristic[i])) continue;
    const v = score(sel);
    if (v !== null && v > base && (!best || v > best.v)) best = { sel, v };
  }
  return best?.sel ?? null;
}

/**
 * 🆕2026-12-20（報告 4a9e71fa）＝**2体以上を選ぶ対象**を、従来の選び方から**1体ずつ入れ替えて**比べる（`multiTargetLookahead`）。
 * 🔴旧＝並び順（強い順）だけ＝《グレイブ・ガット》で蘇生する2体の組を、残りの場・リミットと合わせて見ていなかった。
 * ■ 全部の組は調べない（候補10枚から2枚でも45通り）＝席ごとに一番良い札へ替えるだけ＝解決の回数は「枚数 × 候補の上限」まで。
 * ■ 場以外の候補は同じカードの2枚目を別の候補として比べない（結果が同じ）。
 */
function bestTargetSetByLookahead(
  pending: Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>, want: number, ctx: ExecCtx, lctx: LookaheadCtx,
  heuristic: string[], followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string[] | null {
  if (isFreeDiscardCount(pending, ctx.ownerState, lctx)) return bestDiscardCountByLookahead(pending, want, ctx, lctx, followUpCost, choiceDepth);
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).multiTargetLookahead <= 0 || want < 2 || want > 3) return null;
  const unplaceable = new Set(pending.unplaceableCards ?? []);
  const usable = pending.candidates.filter(c => !unplaceable.has(c));
  if (usable.length <= want && !pending.optional) return null;
  const onField = new Set([...ctx.ownerState.field.signi, ...ctx.otherState.field.signi].flatMap(z => z ?? []));
  const score = (sel: string[]): number | null => {
    const end = runToDone(resumeSelectTargetPreview(sel, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
    return end ? evaluateBoard(end.cpu, end.opp, lctx) : null;
  };
  const base = score(heuristic);
  if (base === null) return null;
  let cur = [...heuristic], curV = base;
  for (let i = 0; i < want; i++) {
    const seen = new Set<string>(cur[i] && !onField.has(cur[i]) ? [cur[i].split('#')[0]] : []);
    const cands = usable.filter(c => {
      if (cur.includes(c)) return false;
      if (onField.has(c)) return true;
      const num = c.split('#')[0];
      return seen.has(num) ? false : !!seen.add(num);
    }).slice(0, TARGET_CANDIDATE_CAP);
    let best: { sel: string[]; v: number } | null = null;
    for (const c of cands) {
      const sel = i < cur.length ? cur.map((x, k) => (k === i ? c : x)) : [...cur, c];
      if (pending.selectionConstraint && !satisfiesSelectionConstraint(sel, pending.selectionConstraint, lctx.cardMap)) continue;
      const v = score(sel);
      if (v !== null && v > curV && (!best || v > best.v)) best = { sel, v };
    }
    if (best) { cur = best.sel; curV = best.v; }
  }
  return curV > base ? cur : null;
}

/** 🆕2026-12-21＝「手札（エナ）を好きな枚数／N枚まで捨てる」の選択か（全部自分の手札かエナ・0枚でもよい・`discardCountLookahead`）。 */
function isFreeDiscardCount(pending: Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>, me: PlayerState, lctx: LookaheadCtx): boolean {
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).discardCountLookahead <= 0) return false;
  return !!pending.optional && typeof pending.count === 'number' && pending.count >= 2 && pending.candidates.length > 0
    && pending.thenAction?.type === 'TRASH' && !pending.selectionConstraint
    && pending.candidates.every(c => me.hand.includes(c) || me.energy.includes(c));
}

/**
 * 🆕2026-12-21（CPU観戦の報告 002e0a1c「ダイオウイカのアタック効果をうまく使って欲しい」）＝
 * **捨てる枚数を 0・1・2…と増やして、続き（「1枚につき－6000」など）まで解決した盤面で比べる**。捨てる札は手放してよい順。
 * 🔴旧＝自分の札を捨てるのは損とだけ見て、いつも0枚を選んでいた。
 */
function bestDiscardCountByLookahead(
  pending: Extract<PendingInteractionDef, { type: 'SELECT_TARGET' }>, want: number, ctx: ExecCtx, lctx: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string[] | null {
  const order = pickCpuTargets({ ...pending, optional: false }, {
    cpuState: ctx.ownerState, oppState: ctx.otherState, cardMap: lctx.cardMap, effectsOf: lctx.effectsOf, policy: lctx.policy,
  });
  let best: { sel: string[]; v: number } | null = null;
  for (let k = 0; k <= Math.min(want, order.length, TARGET_CANDIDATE_CAP); k++) {
    const sel = order.slice(0, k);
    const end = runToDone(resumeSelectTargetPreview(sel, pending, ctx), ctx, lctx, followUpCost, choiceDepth + 1);
    const v = end ? evaluateBoard(end.cpu, end.opp, lctx) : null;
    if (v !== null && (!best || v > best.v)) best = { sel, v };
  }
  return best?.sel ?? null;
}

/** 🆕2026-10-26＝対象の先読みで比べる候補の上限（1候補＝効果1つを最後まで解決する）。 */
const TARGET_CANDIDATE_CAP = 10;

/**
 * 🆕2026-12-01（バグ報告 e605399b）＝自分のターンのアタック前は「このターンにアタックできるシグニの正面が空く」に点を乗せた採点（`targetTurnDamage`）。
 * 対象の先読みと配置し直しの先読みで共有する。
 */
function withTurnDamage(lctx: LookaheadCtx): LookaheadCtx {
  const policy = lctx.policy ?? DEFAULT_CPU_POLICY;
  const preAttack = (lctx.isCpuTurn ?? true) && (lctx.turnPhase === undefined || lctx.turnPhase === 'MAIN' || lctx.turnPhase === 'ATTACK_ARTS');
  return preAttack && policy.targetTurnDamage > policy.boardWeights.turnDamage
    ? { ...lctx, policy: { ...policy, boardWeights: { ...policy.boardWeights, turnDamage: policy.targetTurnDamage } } }
    : lctx;
}

/**
 * 🆕2026-12-01（ユーザー指示「CPU が何も考えずに処理しているもの」⑤）＝**シグニの配置し直し・入れ替えを、候補の配置ごとに解決した盤面で比べる**。
 * 🔴旧＝「配置し直してもよい」は一度もしない／入れ替えが必須の形は先頭の2体（`pickCpuRearrange`）＝アタックの通り道も正面の相性も見ていなかった。
 * ■ 候補＝配置し直し（`rearrange`）は動かせるシグニを空きゾーンへ並べる全通り／`swap_pair` は2体の組全部／`swap` は入れ替え先全部。
 * ■ 任意なら「何もしない」より点が高いときだけ返す（`null`＝何もしない）。比べられない形（トラップ・解決しきれない）は `undefined`＝従来の選び方。
 * ⚠`ctx` は CPU が効果の持ち主の形（`ownerState`＝CPU）。
 */
export function pickCpuRearrangeByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx,
): string[] | null | undefined {
  if (pending.type !== 'REARRANGE_SIGNI') return undefined;
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
    };
    return bestRearrange(pending, hidden, lctx, withTurnDamage(lctx), undefined, 0);
  } catch {
    return undefined;
  } finally {
    setRng(prevRng);
  }
}

/** 配置し直しの候補の配置を全部（`null`＝比べない形）。 */
function rearrangeCandidates(pending: Extract<PendingInteractionDef, { type: 'REARRANGE_SIGNI' }>, ctx: ExecCtx): string[][] {
  const st = pending.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const ids = pending.signiNums;
  // 【トラップ】の並べ替えは、シグニではなく【トラップ】の置き場所を動かす。
  const tops = [0, 1, 2].map(zi => (pending.mode === 'traps' ? st.field.signi_traps?.[zi] : st.field.signi[zi]?.at(-1)) ?? '');
  const cands: string[][] = [];
  if (pending.mode === 'swap_pair') {
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) cands.push([ids[i], ids[j]]);
  } else if (pending.mode === 'swap') {
    for (const id of ids) cands.push([id]);
  } else {
    // 動かせないシグニ（`signiNums` に無い）は元のゾーンに固定。
    const free = [0, 1, 2].filter(zi => !tops[zi] || ids.includes(tops[zi]));
    const place = (rest: string[], slots: number[], cur: string[]) => {
      if (rest.length === 0) { cands.push([...cur]); return; }
      const [head, ...tail] = rest;
      for (const zi of slots) { const next = [...cur]; next[zi] = head; place(tail, slots.filter(z => z !== zi), next); }
    };
    place(ids.filter(id => tops.includes(id)), free, tops.map(t => (t && !ids.includes(t) ? t : '')));
  }
  return cands;
}

/**
 * 候補の配置ごとに最後まで解決して一番良いものを返す（`null`＝何もしないほうが良い・`undefined`＝比べられない）。
 * 本番の応答と、効果の途中で配置し直しが出る先読みの両方が使う。
 */
function bestRearrange(
  pending: Extract<PendingInteractionDef, { type: 'REARRANGE_SIGNI' }>, ctx: ExecCtx, lctx: LookaheadCtx, scored: LookaheadCtx,
  followUpCost: DeclarationScalingCost | undefined, choiceDepth: number,
): string[] | null | undefined {
  const policy = lctx.policy ?? DEFAULT_CPU_POLICY;
  if (pending.mode === 'traps' && policy.trapValue <= 0) return undefined;
  const cands = rearrangeCandidates(pending, ctx);
  if (cands.length === 0) return undefined;
  const score = (arr: string[]) => {
    const end = runToDone(resumeRearrangeSigni(arr, pending, ctx), ctx, lctx, followUpCost, choiceDepth);
    return end ? evaluateBoard(end.cpu, end.opp, scored) : null;
  };
  let best: { arr: string[]; v: number } | null = null;
  for (const arr of cands) {
    const v = score(arr);
    if (v !== null && (!best || v > best.v)) best = { arr, v };
  }
  if (!best) return undefined;
  if (!pending.optional) return best.arr;
  // 任意＝何もしない盤面（配置し直しは今の並び・入れ替えは選ばない）より良いときだけ。
  // 🔴2026-12-29＝続きがある効果（「配置し直してもよい。カードを1枚引く」）は、何もしないほうも続きまで解いて比べる
  //   （旧＝続きの得まで配置し直しの得に数え、並びを悪くしてでも配置し直した）。
  const side = pending.owner === 'self' ? ctx.ownerState : ctx.otherState;
  const stay = (policy.rearrangeSim > 0
    ? score(buildRearrangeSigniArrangement(null, pending.mode, side.field.signi, side.field.signi_traps)) : null)
    ?? evaluateBoard(ctx.ownerState, ctx.otherState, scored);
  return best.v > stay ? best.arr : null;
}

/**
 * 🆕2026-10-26＝**本番の応答で効果の対象を先読みで選ぶ**（`cpuInteractionRespond`・`targetLookahead >= 1`）。
 * 比べられない形・従来の選び方より良い候補が無いときは `null`＝従来の選び方。規律は `pickCpuChoiceByLookahead` と同じ。
 */
export function pickCpuTargetsByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx, heuristic: string[],
  extend?: (cpu: PlayerState, opp: PlayerState) => number,
): string[] | null {
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).targetLookahead <= 0) return null;
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
    };
    // 🆕2026-12-01（バグ報告 e605399b）＝自分のターンのアタック前は「このターンにアタックできるシグニの正面が空く」に点を乗せる
    //   （`targetTurnDamage`）＝《ダウン》で撃った自分の正面ではなく、これからアタックするシグニの正面を空ける。
    return bestTargetByLookahead(pending, hidden, withTurnDamage(lctx), heuristic, undefined, 0, extend);
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-12-28（報告 aa252225）＝**アタックフェイズと相手のターンに、公開した札・デッキから「1体を場に出す」札を、出した盤面で比べて選ぶ**（`fieldSearchLookahead`）。
 * 🔴旧＝札の価値だけで選び、《大盾　スパルタン》がバニッシュされたとき、パワー8000の《アキレウス》でなく
 *   もう使えないメインフェイズの【起】の点が高い《サンジュー》（3000）を出して、次のアタックでそのまま失った。
 * ⚠自分のメインフェイズまでは従来どおり（【出】・【起】をこれから使える＝続きまで読まないと比べられない）。【出】を持つ札から持たない札へは替えない。
 */
export function pickCpuFieldSearchByLookahead(
  pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx, heuristic: string[],
): string[] | null {
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).fieldSearchLookahead <= 0) return null;
  if (lctx.isCpuTurn !== false && !lctx.turnPhase?.startsWith('ATTACK')) return null;
  if (pending.type !== 'SEARCH' || pending.thenAction?.type !== 'ADD_TO_FIELD' || pending.maxPick !== 1 || heuristic.length !== 1
    || pending.handOrField || pending.handOrEnergy || pending.opponentResponds || pending.selectionConstraint) return null;
  const blocked = new Set(pending.unplaceableCards ?? []);
  const hasOnPlay = (id: string) => lctx.effectsOf(id).some(e => !!e.timing?.includes('ON_PLAY') && e.effectType === 'AUTO');
  const seen = new Set([heuristic[0].split('#')[0]]);
  const others = pending.visibleCards.filter(id => {
    const num = id.split('#')[0];
    return blocked.has(id) || seen.has(num) || (hasOnPlay(heuristic[0]) && !hasOnPlay(id)) ? false : !!seen.add(num);
  }).slice(0, TARGET_CANDIDATE_CAP);
  if (others.length === 0) return null;
  const prevRng = currentRng();
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const score = (id: string): number | null => {
      setRng(mulberry32(0x5eed));
      const hidden: ExecCtx = {
        ...ctx, logs: [],
        ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
      };
      const end = runToDone(resumeSearch([id], pending, hidden), hidden, lctx, undefined, 1);
      return end ? evaluateBoard(end.cpu, end.opp, lctx) : null;
    };
    const base = score(heuristic[0]);
    if (base === null) return null;
    let best: { id: string; v: number } | null = null;
    for (const id of others) {
      const v = score(id);
      if (v !== null && v > base && (!best || v > best.v)) best = { id, v };
    }
    return best ? [best.id] : null;
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-09-27＝**本番の応答で「AかB」を先読みで選ぶ**（`cpuInteractionRespond`）。比べられなければ `null`＝従来の選び方。
 * ⚠**本番の盤面は書き換えない・本番の乱数列を消費しない・山の順序を見ない**（`simulateEffect` と同じ規律）。
 */
export function pickCpuChoiceByLookahead(pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx): string | null {
  const prevRng = currentRng();
  setRng(mulberry32(0x5eed));
  try {
    const seed = boardSeed(ctx.ownerState, ctx.otherState, lctx.turnPhase ?? 'MAIN');
    const hidden: ExecCtx = {
      ...ctx, logs: [],
      ownerState: hideDeckOrder(clone(ctx.ownerState), seed), otherState: hideOpponentCards(clone(ctx.otherState), seed ^ 0x9e3779b9, visibleRefs(pending, ctx)),
    };
    return bestChoiceByLookahead(pending, hidden, lctx, undefined, 0);
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-12-28（報告 575a8608）＝**「してもよい」の する側が2つ以上あるとき（どのゾーンへ動かすか等）、どれをするかを解決した盤面で比べる**。
 * 🔴旧＝する側から乱数で1つ選び、それと「しない」だけを比べていた＝たまたま悪い肢を引くと断っていた。
 * する／しないの比較は `pickCpuOptionalCostByLookahead`（ここは する側の中だけ）。支払いのある肢が混ざる形は `null`＝従来どおり。
 */
export function pickCpuAcceptByLookahead(pending: PendingInteractionDef, ctx: ExecCtx, lctx: LookaheadCtx): string | null {
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).acceptLookahead <= 0) return null;
  if (pending.type !== 'CHOOSE' || pending.multiSelect || pending.namePool || pending.nameDeclare || pending.opponentResponds
    || pending.leaveSubstituteAsk || pending.costlessOpponentChoice || guessSpecOf(pending)) return null;
  const avail = pending.options.filter(o => o.available);
  const accepts = avail.filter(o => !isDeclineOption(o));
  if (accepts.length < 2 || accepts.length === avail.length || (!choiceAllOn(lctx) && accepts.some(o => o.costColors?.length || o.coinCost))) return null;
  return pickCpuChoiceByLookahead({ ...pending, options: accepts }, ctx, lctx);
}

/**
 * 🆕2026-12-28（報告 d7773d02＝《フィア＝カリ》を先にアタックさせない）＝**アタックしたときの【自】を実際に解決すると、相手のシグニが減るか**
 *   （パワー0以下になる・場を離れる）。効果の種類ではなく結果で見る＝「パワーが20000以上の場合、－10000」のような条件もいまの盤面で決まる。
 */
export function attackOpensLane(id: string | undefined, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): boolean {
  if (!id) return false;
  const alive = (c: PlayerState, o: PlayerState) => {
    const powers = lctx.powersOf?.(c, o);
    return o.field.signi.filter(z => z?.length && scoringPowerOf(z.at(-1)!, lctx, powers) > 0).length;
  };
  let c = cpu, o = opp;
  for (const e of cpuAttackTriggerEffectsOf(id, 'ON_ATTACK_SIGNI', cpu, opp, lctx)) {
    const r = simulateEffect(e, id, c, o, lctx);
    if (r) { c = r.cpu; o = r.opp; }
  }
  return alive(c, o) < alive(cpu, opp);
}

/**
 * 効果を1つ解決した盤面（CPU が効果の持ち主）。解決しきれなければ null。
 * ⚠渡した盤面は書き換えない（コピーで解決する）。
 */
export function simulateEffect(
  effect: CardEffect, sourceId: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx,
): { cpu: PlayerState; opp: PlayerState } | null {
  // 🔴山の順序は見てはいけない（`hideDeckOrder`）＝seed は見えている情報だけから作る。
  const seed = (boardSeed(cpu, opp, lctx.turnPhase ?? 'MAIN') + Math.imul(lctx.drawSample ?? 0, 0x632be5ab)) >>> 0;
  const first = simulateEffectOnce(effect, sourceId, cpu, opp, lctx, seed, 0x5eed);
  /**
   * 🆕2026-10-26＝**山札の並び・相手の手札の中身で結果が変わる効果は N 通り試して、点数が真ん中の結果を使う**（`deckSamples`）。
   * 🔴なぜ要るか（`scripts/selfplay/cpuSimDrift.ts`）＝「デッキの一番上を公開し、それが○○なら場に出す」（PR-372 ほか）を
   *   伏せた山の1通りだけで読むと、たまたま当たった並びで「得」と判断して撃つ（実際は外れて損）。
   * ⚠試すのは**山札・公開・ドロー・ランダムに触れる効果か、山札か相手の手札の枚数が変わった効果だけ**（それ以外は並びに依らない＝1通りで足りる）。
   *   🔑「一番上を公開する」は山の枚数が変わらない（外れたら戻るだけ）ので、枚数だけでは見落とす＝効果の中身でも判定する。
   * ⚠決定論は保つ＝2通り目以降の seed も盤面から決める。
   */
  // 🆕2026-12-20（CPU観戦の報告 4b0d49cb）＝**アタックフェイズの無いターンに《ダウン》だけで使える【起】**は外れても失うものが無い
  //   ⇒ 山の並びを何通りか試し、**一番良い結果**で読む（旧＝1通りの伏せた山で外れると +0 になり「デッキの一番上を公開」を使わなかった）。
  const free = lctx.noAttackPhase === true && (lctx.policy ?? DEFAULT_CPU_POLICY).condAwareEval > 0 && isDownOnlyActivated(effect);
  const n = free ? 6 : Math.max(1, Math.floor((lctx.policy ?? DEFAULT_CPU_POLICY).deckSamples));
  if (!first || n <= 1 || lctx.inLeaveTrigger) return first;
  const touched = deckDependent(effect)
    || first.cpu.deck.length !== cpu.deck.length || first.opp.deck.length !== opp.deck.length || first.opp.hand.length !== opp.hand.length;
  if (!touched) return first;
  const samples = [first];
  for (let i = 1; i < n; i++) {
    const r = simulateEffectOnce(effect, sourceId, cpu, opp, lctx, (seed + Math.imul(i, 0x632be5ab)) >>> 0, (0x5eed + i * 0x9e37) >>> 0);
    if (r) samples.push(r);
  }
  const scored = samples.map(r => ({ r, v: evaluateBoard(r.cpu, r.opp, lctx) })).sort((x, y) => x.v - y.v);
  if (free) return scored[scored.length - 1].r;
  // 偶数なら下側の真ん中（楽観しない）。
  return scored[Math.floor((scored.length - 1) / 2)].r;
}

/** 払うものが《ダウン》だけの【起】か。 */
function isDownOnlyActivated(e: CardEffect): boolean {
  const keys = Object.entries(e.cost ?? {}).filter(([, v]) => v !== undefined && v !== false && !(Array.isArray(v) && v.length === 0)).map(([k]) => k);
  return e.effectType === 'ACTIVATED' && keys.length === 1 && keys[0] === 'down_self';
}

/** 🆕2026-10-26＝山札の並び・乱数に結果が依る効果か（効果の中身の語で判定・効果ごとに覚える）。 */
const deckDependentMemo = new WeakMap<CardEffect, boolean>();
function deckDependent(e: CardEffect): boolean {
  let v = deckDependentMemo.get(e);
  if (v === undefined) {
    v = /REVEAL|DECK|LOOK|DRAW|MILL|RANDOM/i.test(JSON.stringify(e.action ?? null));
    deckDependentMemo.set(e, v);
  }
  return v;
}

/** 効果を1通りの山の並び（`seed`）・乱数（`rngSeed`）で解決した盤面。 */
function simulateEffectOnce(
  effect: CardEffect, sourceId: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx, seed: number, rngSeed: number,
): { cpu: PlayerState; opp: PlayerState } | null {
  const prevRng = currentRng();
  setRng(mulberry32(rngSeed));
  try {
    // 🔴山の順序は見てはいけない（`hideDeckOrder`）＝**先読み用のコピーだけ**混ぜる。本番の盤面は触らない。
    const base: ExecCtx = {
      ownerState: hideDeckOrder(clone(cpu), seed), otherState: hideOpponentCards(clone(opp), seed ^ 0x9e3779b9), cardMap: lctx.cardMap, logs: [],
      sourceCardNum: sourceId, triggeringCardNum: sourceId, currentPhase: lctx.turnPhase ?? 'MAIN', isOwnerTurn: lctx.isCpuTurn ?? true,
    } as ExecCtx;
    // 🆕2026-10-26＝実戦のスタック解決と同じ保護・常時効果を入れる（`simProtection`・`scripts/selfplay/cpuSimDrift.ts` の所見）。
    if (lctx.effectsMap && (lctx.policy ?? DEFAULT_CPU_POLICY).simProtection > 0) {
      Object.assign(base, effectProtectionCtxFields(effectProtectionMaterials({
        ownerState: base.ownerState, otherState: base.otherState, isOwnerTurn: lctx.isCpuTurn ?? true, cardMap: lctx.cardMap,
        effectsMap: lctx.effectsMap, turnPhase: lctx.turnPhase ?? 'MAIN', sourceCardNum: sourceId, effectType: effect.effectType,
      })));
      base.effectsMap = lctx.effectsMap;
    }
    // 🔴2026-12-19（報告 2094113f／b59458ce）＝**場に出すときの上限（リミット・体数）**を先読みにも渡す＝旧は渡しておらず、
    //   リミットを超えて実戦では1枚も出せない「手札から好きな枚数場に出す」「トラッシュから場に出す」を得と読んで撃っていた。
    if (lctx.effectsMap) {
      makeFillDeployCaps({ cardMap: lctx.cardMap, effectsMap: lctx.effectsMap })(base);
      base.deferEffectSpellUse = undefined;   // 効果で使うスペルは先読みではその場で解決する（従来どおり）
    }
    // 🆕§5.7 `S-29`＝この効果の対象宣言に「レベル１につき」のコストが続くなら、対象選択に渡す。
    const followUpCost = declarationScalingCost(effect) ?? undefined;
    const res = runToDone(executeEffect(effect, base), base, lctx, followUpCost, 0);
    // 🆕2026-10-25＝場を離れたシグニの【自】（バニッシュされたとき・場を離れたとき 等）も解決する（`leaveTriggers`）。
    return res && (lctx.policy?.leaveTriggers ?? 0) > 0 && !lctx.inLeaveTrigger ? applyLeaveTriggersSim(cpu, opp, res, lctx) : res;
  } catch {
    return null;
  } finally {
    setRng(prevRng);
  }
}

/**
 * 🆕2026-12-19（CPU観戦の報告 cf92d815「ライド忘れ」）＝**自分のシグニがドライブ状態になったときの【自】を先読みに入れる**（自分の場の札だけ・1段まで）。
 * 🔴旧＝ライドは盤面を1点も動かさない手に見え、「ドライブ状態になったとき、相手のシグニをバニッシュする」があっても使わなかった。
 */
function applyDriveTriggersSim(cpu0: PlayerState, after: { cpu: PlayerState; opp: PlayerState }, lctx: LookaheadCtx): { cpu: PlayerState; opp: PlayerState } {
  let { cpu, opp } = after;
  const became = (cpu.drive_became_just ?? []).slice((cpu0.drive_became_just ?? []).length);
  for (const id of became) {
    for (const src of cpu.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x)) {
      for (const e of lctx.effectsOf(src)) {
        if (e.effectType !== 'AUTO' || !e.timing?.includes('ON_SIGNI_BECOMES_DRIVE')) continue;
        if ((e.triggerScope ?? 'self') === 'self' ? src !== id : e.triggerScope !== 'any_ally' && e.triggerScope !== 'any') continue;
        if (acAll(e) && !checkActiveCondition(acAll(e)!, cpu, opp, lctx.isCpuTurn ?? true, lctx.cardMap, src)) continue;
        const r = simulateEffect(e, src, cpu, opp, { ...lctx, inLeaveTrigger: true });
        if (r) { cpu = r.cpu; opp = r.opp; }
      }
    }
  }
  return { cpu, opp };
}

/**
 * 🆕2026-12-27（CPU観戦の報告 c208935d）＝**カードが【ビート】になったときの【自】を先読みに入れる**（1段まで・規則は `collectBeatBecameTriggers` と同じ）。
 * 🔴旧＝《炎魔の孔雀　カイム》の【出】（他のシグニ1体を【ビート】に：1枚引く）を、自分の「他のカードが【ビート】になったとき、《赤》《赤》で
 *   パワー12000以下をバニッシュ」を数えずに断っていた。
 */
function applyBeatTriggersSim(cpu0: PlayerState, after: { cpu: PlayerState; opp: PlayerState }, lctx: LookaheadCtx): { cpu: PlayerState; opp: PlayerState } {
  let { cpu, opp } = after;
  const became = (cpu.beat_became_just ?? []).slice((cpu0.beat_became_just ?? []).length);
  const used: string[] = [];
  for (const id of became) {
    const own = cpu.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x && x !== id);
    for (const src of [id, ...own]) {
      for (const e of lctx.effectsOf(src)) {
        if (e.effectType !== 'AUTO' || !e.timing?.includes('ON_BECOME_BEAT')) continue;
        const scope = e.triggerScope ?? 'self';
        if (src === id ? scope !== 'self' : scope !== 'any_ally' && scope !== 'any') continue;
        const { excludeSelf: _x, ...filter } = e.triggerFilter ?? {};
        if (src !== id && Object.keys(filter).length > 0 && !matchesFilter(cardOf(lctx.cardMap, id), filter)) continue;
        if (e.usageLimit === 'once_per_turn' || e.usageLimit === 'twice_per_turn') {
          if (usedCount(cpu.actions_done, e) + usedCount(used, e) >= (e.usageLimit === 'once_per_turn' ? 1 : 2)) continue;
          used.push(usageIdOf(e));
        }
        const r = simulateEffect(e, src, cpu, opp, { ...lctx, inLeaveTrigger: true });
        if (r) { cpu = r.cpu; opp = r.opp; }
      }
    }
  }
  return { cpu, opp };
}

/**
 * 🆕2026-12-28（CPU観戦の報告 a1442961）＝**効果で場に出した自分のシグニの【出】を先読みに入れる**（1段まで）。
 *   発動するかの規則は実戦と同じ `collectPlacedSelfOnPlayTriggers`（任意の【出】は「払いますか？」に包まれて返る）。
 * ⚠「【出】能力は発動しない」を含む効果は、どの札に掛かるかを読まず全部数えない。
 */
function applyPlacedTriggersSim(base: ExecCtx, after: { cpu: PlayerState; opp: PlayerState }, lctx: LookaheadCtx): { cpu: PlayerState; opp: PlayerState } {
  const before = base.ownerState;
  const had = new Set(before.field.signi.flatMap(z => z ?? []));
  const placed = after.cpu.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x && !had.has(x));
  if (placed.length === 0 || !lctx.effectsMap) return after;
  if (base.sourceCardNum && lctx.effectsOf(base.sourceCardNum).some(e => JSON.stringify(e.action).includes('"suppressOnPlay":true'))) return after;
  const turnPhase = lctx.turnPhase ?? 'MAIN';
  const tctx = {
    hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: lctx.isCpuTurn ?? true ? 'cpu' : 'opp', turnPhase,
    effectsMap: lctx.effectsMap, cardMap: lctx.cardMap, genId: () => 'sim',
  };
  const sourceIsSigni = !!base.sourceCardNum && cardOf(lctx.cardMap, base.sourceCardNum)?.Type === 'シグニ';
  let { cpu, opp } = after;
  for (const id of placed) {
    if (cpu.field.signi.every(z => z?.at(-1) !== id)) continue;
    const from = before.hand.includes(id) ? 'hand' : before.trash.includes(id) ? 'trash' : before.energy.includes(id) ? 'energy' : before.deck.includes(id) ? 'deck' : undefined;
    const { entries, usedGuestIds } = collectPlacedSelfOnPlayTriggers(tctx, id, cpu, opp, 'cpu', { placedByEffect: true, sourceIsSigni, placedFromZone: from });
    if (usedGuestIds.length) cpu = { ...cpu, actions_done: [...(cpu.actions_done ?? []), ...usedGuestIds] };
    for (const { effect } of entries) {
      const r = effect && simulateEffect(effect, id, cpu, opp, { ...lctx, inLeaveTrigger: true });
      if (r) { cpu = r.cpu; opp = r.opp; }
    }
  }
  return { cpu, opp };
}

/** 🆕2026-10-25＝`applyLeaveTriggersSim` が数える条件キー（これ以外の条件が付いた【自】は数えない＝安全側）。 */
const LEAVE_TRIGGER_COND_KEYS = new Set(['turnOwner', 'outsideMainPhase', 'duringAttackPhase', 'byOpponentEffect', 'byEffect', 'fromZones', 'fromFieldByCostOrEffect']);

/**
 * 🆕2026-10-25＝**効果で場を離れたシグニの【自】を先読みに入れる**（ユーザー要望「相手の盤面の自動効果などを確認し最適なカードを選ぶ」）。
 *
 * ■ なぜ要るか＝`simulateEffect` は効果1つを解決するだけで、その結果として誘発する【自】を解決しない＝
 *   **「バニッシュされたとき、カードを1枚引く／相手のシグニをバニッシュする」を持つ相手のシグニも、持たないシグニも同じに見える**
 *   （母集団＝ON_BANISH 110・ON_LEAVE_FIELD 39 ほか）。自分のシグニの「バニッシュされたとき」の得も数えていなかった。
 * ■ やること＝解決の前後で**場の一番上から消えたシグニ**を探し、行き先で timing を決めて（エナ＝バニッシュ／トラッシュ／それ以外＝場を離れた）、
 *   その札の【自】を**持ち主の立場で**解決する（相手の札なら相手にとって良い選び方＝こちらには最悪の見積り）。
 * ⚠**1段まで**（誘発した【自】がさらに誘発するものは数えない）。⚠知らない条件が付いた【自】は数えない。
 * ⚠バトルでのバニッシュ（アタックの先読み）はここを通らない＝効果による退場だけ。
 */
export function applyLeaveTriggersSim(
  cpu0: PlayerState, opp0: PlayerState, after: { cpu: PlayerState; opp: PlayerState }, lctx: LookaheadCtx,
): { cpu: PlayerState; opp: PlayerState } {
  let cpu = after.cpu, opp = after.opp;
  const phase = lctx.turnPhase ?? 'MAIN';
  const cpuTurn = lctx.isCpuTurn ?? true;
  for (const side of ['opp', 'cpu'] as const) {
    const before = side === 'cpu' ? cpu0 : opp0;
    for (let zi = 0; zi < 3; zi++) {
      const id = before.field.signi[zi]?.at(-1);
      if (!id) continue;
      const now = side === 'cpu' ? cpu : opp;
      if (now.field.signi.some(stk => stk?.includes(id))) continue;
      const timings = now.energy.includes(id) ? ['ON_BANISH', 'ON_LEAVE_FIELD']
        // リフレッシュでデッキへ戻った札も「トラッシュに置かれた」（`refresh_swept_just`・RULES R-477）。
        : now.trash.includes(id) || (now.refresh_swept_just !== before.refresh_swept_just && now.refresh_swept_just?.trash.includes(id)) ? ['ON_TRASH', 'ON_LEAVE_FIELD'] : ['ON_LEAVE_FIELD'];
      const ownerTurn = side === 'cpu' ? cpuTurn : !cpuTurn;
      for (const e of lctx.effectsOf(id)) {
        if (e.effectType !== 'AUTO' || !(e.timing ?? []).some(t => timings.includes(t))) continue;
        if (e.triggerScope !== undefined && e.triggerScope !== 'self') continue;
        const c = (e.triggerCondition ?? {}) as Record<string, unknown>;
        if (Object.keys(c).some(k => !LEAVE_TRIGGER_COND_KEYS.has(k))) continue;
        if (c.turnOwner === 'self' && !ownerTurn) continue;
        if (c.turnOwner === 'opponent' && ownerTurn) continue;
        if (c.outsideMainPhase && phase === 'MAIN') continue;
        if (c.duringAttackPhase && !String(phase).startsWith('ATTACK')) continue;
        // 効果の持ち主は CPU（`simulateEffect` の規約）＝相手の札にとっては「相手の効果」。
        if (c.byOpponentEffect && side === 'cpu') continue;
        if (Array.isArray(c.fromZones) && !(c.fromZones as string[]).includes('field')) continue;
        if ((e.timing ?? []).includes('ON_TRASH') && !(e.timing ?? []).some(t => t !== 'ON_TRASH' && timings.includes(t)) && !Array.isArray(c.fromZones) && !c.fromFieldByCostOrEffect && !c.byEffect) continue;
        const owner = side === 'cpu' ? cpu : opp, other = side === 'cpu' ? opp : cpu;
        if (acAll(e) && !checkActiveCondition(acAll(e)!, owner, other, ownerTurn, lctx.cardMap, id)) continue;
        const res = simulateEffect(e, id, owner, other, { ...lctx, isCpuTurn: ownerTurn, inLeaveTrigger: true });
        if (!res) continue;
        if (side === 'cpu') { cpu = res.cpu; opp = res.opp; } else { opp = res.cpu; cpu = res.opp; }
      }
    }
  }
  return { cpu, opp };
}

export interface HeavenForecast { order: 'crossFirst' | 'crossLast' | null; cross: boolean[]; extra: number;
  /** 🆕2026-12-29（報告 783962a3）＝組の中で殴る順番（ゾーン・順番で割る枚数が変わるときだけ）。例＝ヘブンで自分に【アサシン】を付ける札を最後に。 */
  seq?: number[] }
const heavenMemo = new WeakMap<Map<string, CardEffect[]>, { policy: CpuPolicy; byBoard: Map<string, HeavenForecast | null> }>();

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-25）＝**「アップ状態のシグニをダウンする」コストで、どのシグニをダウンするか**を、
 *   組み合わせごとに払って効果まで解決した盤面で比べる（多くて3通り）。先読みと実行の両方がこれを呼ぶ＝同じ盤面なら同じ答え。
 * 🔴旧＝左から順＝正面が空いていてライフを割れるシグニを寝かせていた。「ダウンしたシグニのパワー」を使う効果（《幻獣神　グリズリ》）も弱いほうを払った。
 * 選ぶ余地が無い・解決できないなら `undefined`（＝左から）。同点は左から。
 */
export function cpuFieldDownPicks(
  effect: CardEffect, sourceId: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx,
): string[] | undefined {
  const cost = effect.cost?.fieldDown;
  if (!cost || (lctx.policy ?? DEFAULT_CPU_POLICY).fieldDownChoice <= 0) return undefined;
  const zone = cpu.field.signi.findIndex(z => z?.at(-1) === sourceId);
  // 《ダウン》も払う効果は、先に自分がダウンしている（`performSigniActivated` と同じ順）。
  const base: PlayerState = effect.cost?.down_self && zone >= 0
    ? { ...cpu, field: { ...cpu.field, signi_down: [0, 1, 2].map(z => z === zone || !!cpu.field.signi_down?.[z]) } } : cpu;
  const cands = fieldDownCandidates(base, cost, lctx.cardMap, zone >= 0 ? sourceId : undefined);
  if (cands.length <= cost.count) return undefined;
  const combos = cost.count === 1 ? cands.map(c => [c])
    : cost.count === 2 ? cands.flatMap((a, i) => cands.slice(i + 1).map(b => [a, b])) : [];
  let best: { picks: string[]; v: number } | undefined;
  for (const picks of combos) {
    const paid = payFieldDownCost(base, cost, lctx.cardMap, zone >= 0 ? sourceId : undefined, picks);
    const after = paid && simulateEffect(effect, sourceId, paid, opp, lctx);
    if (!after) continue;
    const v = evaluateBoard(after.cpu, after.opp, lctx);
    if (!best || v > best.v) best = { picks, v };
  }
  return best?.picks;
}

/** ヘブンの【自】が割る枚数に関わるか（`lane`＝正面をどかす・弱める／`reuse`＝アップ・攻撃のキーワード）。中身の語で判定・効果ごとに覚える。 */
const heavenKindMemo = new WeakMap<CardEffect, { lane: boolean; reuse: boolean }>();
function heavenKindOf(e: CardEffect): { lane: boolean; reuse: boolean } {
  let v = heavenKindMemo.get(e);
  if (!v) {
    const j = JSON.stringify(e.action ?? null);
    // `STUB`・`CHOOSE` は中身が語に出ないことがある＝読む側に倒す。
    v = { lane: /"type":"(BANISH|BOUNCE|EXILE|TRASH|POWER_[A-Z_]+|TRANSFER_TO_[A-Z_]+|CHOOSE|REMOVE_ABILITIES|STUB)"/.test(j) && j.includes('"opponent"') || /"type":"CHOOSE"|POWER_/.test(j),
      reuse: /"type":"(UP|GRANT_[A-Z_]+)"/.test(j) };
    heavenKindMemo.set(e, v);
  }
  return v;
}

/**
 * 🆕2026-12-25（`docs/cpu/CPU_PLAN.md` CP-25）＝**《ヘブン》を実際に解決して、クロスの組を先に殴るか後に殴るかを比べる**（`heavenForecast`）。
 * 🔴旧＝「ヘブンで【ランサー】が渡る」形だけ見ていた＝《ヨグソトス》《シュブニグラ》のヘブンで相手の場を一掃できるのに、
 *   クロスしていないシグニが先に1体ずつバトルし、割れたはずのライフを残した。
 * ■ 組が先／組が後 の2通りで全員のアタック（アタック時の【自】・バトル・ヘブンの【自】・アップしたシグニの2回目）を進め、割る枚数（同じなら残る相手のシグニ）を数える。
 * ■ `order`＝先に殴る側（差が無ければ `null`＝従来の順番）・`extra`＝良いほうの順番で、いまの盤面の見積もりより多く割れる枚数。
 * ⚠ガード・ライフバーストは見ない。ヘブンする組が無い・`ON_HEAVEN` を持つ札が無いなら `null`（採点のたびに呼ばれるので先に抜ける）。
 */
export function heavenForecast(
  cpu0: PlayerState, opp0: PlayerState, lctx: LookaheadCtx,
): HeavenForecast | null {
  const pol = lctx.policy ?? DEFAULT_CPU_POLICY;
  if (pol.heavenForecast <= 0 || !lctx.effectsMap || lctx.inLeaveTrigger) return null;
  const groups = collectCrossGroups(cpu0, lctx.cardMap);
  if (groups.length === 0) return null;
  const isHeaven = (e: CardEffect) => e.effectType === 'AUTO' && !!e.timing?.includes('ON_HEAVEN');
  const fieldIds = (st: PlayerState) => [...st.field.signi.map(z => z?.at(-1)), st.field.lrig.at(-1)].filter((x): x is string => !!x);
  // 割る枚数を変えられるヘブンだけ（ドロー・エナチャージだけの形は解決しても順番に関係しない）。
  const kinds = fieldIds(cpu0).flatMap(id => lctx.effectsOf(id).filter(isHeaven).map(heavenKindOf));
  if (!kinds.some(k => k.lane || k.reuse)) return null;
  const effectsMap = lctx.effectsMap;
  // 入れ子（対象の先読み・採点）で、もう一度ここへ来ないようにする。
  const ctx: LookaheadCtx = {
    ...lctx, turnPhase: 'ATTACK_SIGNI', isCpuTurn: true, inLeaveTrigger: true,
    powersOf: (c, o) => new Map([...calcFieldPowers(o, c, false, effectsMap, lctx.cardMap, 'ATTACK_SIGNI'), ...calcFieldPowers(c, o, true, effectsMap, lctx.cardMap, 'ATTACK_SIGNI')]),
  };
  const ready = (c: PlayerState, o: PlayerState) =>
    [0, 1, 2].filter(z => !!c.field.signi[z]?.length && zoneCanStillAttack(c, z, { defender: o, cardMap: ctx.cardMap, effectsMap }));
  const start = ready(cpu0, opp0);
  if (!groups.some(g => g.some(z => start.includes(z)))) return null;
  // 同じ盤面の答えを使い回す（採点は1回の判断で同じ場を何十回も見る）。鍵は両者の状態の丸ごと＝山だけ枚数にする（順序は見ない）。
  const keyOf = (st: PlayerState) => JSON.stringify({ ...st, deck: st.deck.length });
  const key = `${keyOf(cpu0)}|${keyOf(opp0)}`;
  let memo = heavenMemo.get(effectsMap);
  if (!memo || memo.policy !== pol || memo.byBoard.size > 400) heavenMemo.set(effectsMap, memo = { policy: pol, byBoard: new Map() });
  if (memo.byBoard.has(key)) return memo.byBoard.get(key)!;
  const answer = heavenForecastUncached();
  memo.byBoard.set(key, answer);
  return answer;

  function heavenForecastUncached(): HeavenForecast | null {
  const group = groups.find(g => g.some(z => start.includes(z)) && g.every(z => start.includes(z) || !!cpu0.field.signi_down?.[z]));
  if (!group) return null;
  const lanesOf = (c: PlayerState, o: PlayerState) => crashLanesOf(c, o, crashCtxOf(ctx, ctx.powersOf!(c, o)));
  const inGroup = start.filter(z => group.includes(z)), outside = start.filter(z => !group.includes(z));
  // アップも攻撃のキーワードも無く、殴れるシグニの正面がもう空いているなら、どの順番でも同じ。
  if (!kinds.some(k => k.reuse) && start.every(z => !opp0.field.signi[2 - z]?.length)) return null;

  const run = (first: readonly number[]): { crashes: number; left: number } => {
    let cpu = cpu0, opp = opp0, crashes = 0;
    const step = (e: CardEffect, id: string) => {
      const r = simulateEffect(e, id, cpu, opp, ctx);
      if (r) { cpu = r.cpu; opp = r.opp; }
    };
    const heaven = (zones: readonly number[]) => {
      const crossIds = zones.map(x => cpu.field.signi[x]!.at(-1)!);
      const at = cpu;
      for (const src of [...crossIds, ...fieldIds(at)].map((id, i) => ({ id, self: i < crossIds.length }))) {
        for (const e of filterIconGated(ctx.effectsOf(src.id), at, src.id, ctx.cardMap)) {
          if (!isHeaven(e)) continue;
          const scope = e.triggerScope ?? 'self';
          if (src.self ? scope !== 'self' : scope !== 'any_ally' && scope !== 'any') continue;
          if (e.triggerFilter) {
            const { excludeSelf, ...rest } = e.triggerFilter;
            if (excludeSelf && crossIds.every(n => n === src.id)) continue;
            if (Object.keys(rest).length > 0 && !crossIds.some(n => matchesFilter(cardOf(ctx.cardMap, n), rest))) continue;
          }
          if (acAll(e) && !checkActiveCondition(acAll(e)!, at, opp, true, ctx.cardMap, src.id)) continue;
          const max = e.usageLimit === 'once_per_turn' ? 1 : e.usageLimit === 'twice_per_turn' ? 2 : Infinity;
          if (usedCount(cpu.actions_done, e) >= max) continue;
          if (max !== Infinity) cpu = { ...cpu, actions_done: [...(cpu.actions_done ?? []), usageIdOf(e)] };
          step(e, src.id);
        }
      }
    };
    const attack = (z: number) => {
      const id = cpu.field.signi[z]?.at(-1);
      if (!id) return;
      const down = [...(cpu.field.signi_down ?? [false, false, false])];
      down[z] = true;
      cpu = { ...cpu, field: { ...cpu.field, signi_down: down } };
      for (const e of cpuAttackTriggerEffectsOf(id, 'ON_ATTACK_SIGNI', cpu, opp, ctx)) step(e, id);
      // 《ヘブン》＝アタックしたシグニとクロスしている組が全部ダウンした（`heavenTriggers.ts` と同じ組の見方）。🔴2026-12-29＝割る枚数を数える**前に**解決する（公式FAQ `WX08-024`）。
      const zones = [...new Set(collectCrossGroups(cpu, ctx.cardMap)
        .filter(g => g.includes(z) && g.every(x => cpu.field.signi_down?.[x])).flat())].sort();
      if (zones.length >= 2) heaven(zones);
      if (!cpu.field.signi[z]?.length) return;
      crashes += lanesOf(cpu, opp)[z].count;
      const front = opp.field.signi[2 - z]?.at(-1);
      if (front) {
        const powers = ctx.powersOf!(cpu, opp);
        if (scoringPowerOf(id, ctx, powers) >= scoringPowerOf(front, ctx, powers) && !survivesBattle(front, opp, cpu, ctx, 'ATTACK_SIGNI')) {
          opp = banishDestination(removeFromField(front, opp), cpu, front, { cardMap: ctx.cardMap }).state;
        }
      }
    };
    const order = [...first, ...start.filter(z => !first.includes(z))];
    for (const z of order) attack(z);
    // ヘブンなどでアップしたシグニの2回目（1周だけ）。
    for (const z of order.filter(x => ready(cpu, opp).includes(x))) attack(z);
    const powers = ctx.powersOf!(cpu, opp);
    return { crashes, left: opp.field.signi.filter(z => !!z?.length && scoringPowerOf(z.at(-1)!, ctx, powers) > 0).length };
  };
  // 割る枚数が多いほう → 同じなら相手のシグニが少なく残るほう。
  type Run = ReturnType<typeof run> & { seq: number[] };
  const cmp = (a: Run, b: Run) => (a.crashes - b.crashes) || (b.left - a.left);
  // 組の中の順番も比べる（最後に殴るシグニだけが、ヘブンで得た能力を自分のアタックに使える）。先頭が左から順＝同点ならそれを選ぶ。
  const seqs = inGroup.length > 1 ? inGroup.map(last => [...inGroup.filter(z => z !== last), last]).reverse() : [inGroup];
  const bestOf = (order: (seq: number[]) => number[]) =>
    seqs.map(seq => ({ ...run(order(seq)), seq })).reduce((a, b) => (cmp(b, a) > 0 ? b : a));
  const crossFirst = bestOf(seq => [...seq, ...outside]);
  const crossLast = outside.length > 0 ? bestOf(seq => [...outside, ...seq]) : crossFirst;
  const better = cmp(crossFirst, crossLast);
  const winner = better >= 0 ? crossFirst : crossLast;
  const now = lanesOf(cpu0, opp0);
  return {
    order: better === 0 ? null : better > 0 ? 'crossFirst' : 'crossLast',
    cross: [0, 1, 2].map(z => group.includes(z)),
    ...(winner.seq !== seqs[0] ? { seq: winner.seq } : {}),
    extra: Math.max(0, Math.max(crossFirst.crashes, crossLast.crashes) - start.reduce((n, z) => n + now[z].count, 0)),
  };
}
}

/**
 * CPU がシグニを手札から場に出したときに**必ず発動する【出】**（CPU の通常召喚と同じ絞り込み）。
 * コスト付きの任意【出】は CPU が発動しない（`mandatory:false` を除く）。
 */
/**
 * 🆕§5.7 `S-17` 第2段＝**アタックしたときに必ず誘発する【自】**（`ON_ATTACK_SIGNI` / `ON_ATTACK_LRIG`）。
 *
 * 🔑**アタック順が意味を持つのはここ**＝母集団は `ON_ATTACK_SIGNI` **684効果 / 667枚**（2026-09-20 実測）。
 * ⚠**絞り込みは `cpuOnPlayEffectsOf` と同じ**（自分を発生源とする・任意でない・効果による誘発ではない・
 *   `activeCondition` を満たす）＝**同じ規律で同じ穴を避ける**（任意の【自】を CPU が勝手に撃たない）。
 * ⚠**`onPlayOriginMatches` は見ない**（出どころの条件は【出】固有）。
 */
export function cpuAttackTriggerEffectsOf(
  id: string, timing: 'ON_ATTACK_SIGNI' | 'ON_ATTACK_LRIG',
  cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx,
): CardEffect[] {
  return filterIconGated(lctx.effectsOf(id), cpu, id, lctx.cardMap).filter(e =>
    e.effectType === 'AUTO'
    && (e.timing?.includes(timing) ?? false)
    && (e.triggerScope === undefined || e.triggerScope === 'self')
    && e.mandatory !== false
    && !e.triggerCondition?.byEffect && !e.triggerCondition?.bySigniEffect
    // 🆕2026-12-29＝アタックフェイズだけのレベルの読み替え（《エディソン》）を見る。🔴旧＝フェイズを渡さず、読み替えが無いものとして外していた。
    && (!acAll(e) || checkActiveCondition(acAll(e)!, cpu, opp, true, lctx.cardMap, id, undefined, undefined,
      (lctx.policy ?? DEFAULT_CPU_POLICY).eichiAware > 0 ? (timing === 'ON_ATTACK_SIGNI' ? 'ATTACK_SIGNI' : 'ATTACK_LRIG') : undefined)));
}

export function cpuOnPlayEffectsOf(id: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): CardEffect[] {
  return filterIconGated(lctx.effectsOf(id), cpu, id, lctx.cardMap).filter(e =>
    e.effectType === 'AUTO'
    && (e.timing?.includes('ON_PLAY') ?? false)
    && (e.triggerScope === undefined || e.triggerScope === 'self' || e.triggerScope === 'any')
    && e.mandatory !== false
    && !e.triggerCondition?.byEffect && !e.triggerCondition?.bySigniEffect
    && onPlayOriginMatches(e, 'hand')
    && (!acAll(e) || checkActiveCondition(acAll(e)!, cpu, opp, true, lctx.cardMap, id)));
}

/**
 * 手札のシグニ `id` をゾーン `zone` に出して【出】を解決した盤面の点数（先読み）。
 * 【出】の途中で解決できなかったら、置いただけの盤面で採点する（効果の分は見ない）。
 */
export function scoreDeploy(id: string, zone: number, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number {
  const signi = [...cpu.field.signi] as (string[] | null)[];
  signi[zone] = [id];
  let placedCpu: PlayerState = { ...cpu, hand: cpu.hand.filter(h => h !== id), field: { ...cpu.field, signi } };
  let placedOpp = opp;
  for (const e of cpuOnPlayEffectsOf(id, placedCpu, placedOpp, lctx)) {
    const after = simulateEffect(e, id, placedCpu, placedOpp, lctx);
    if (!after) continue;
    placedCpu = after.cpu;
    placedOpp = after.opp;
  }
  ({ cpu: placedCpu, opp: placedOpp } = simPaidOnPlay(id, placedCpu, placedOpp, lctx));
  return evaluateBoard(placedCpu, placedOpp, lctx);
}

/**
 * 🆕2026-12-28（CPU観戦の報告 20973864）＝**手札から普通に出したシグニの、任意の【出】（「《白》：…」など）を先読みで解決する**。
 *   包み方（「支払いますか？」）・払える/払わないの判断は、効果で出したとき（`applyPlacedTriggersSim`）と同じ。
 */
export function simPaidOnPlay(id: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): { cpu: PlayerState; opp: PlayerState } {
  if ((lctx.policy ?? DEFAULT_CPU_POLICY).paidOnPlaySim <= 0 || !lctx.effectsMap) return { cpu, opp };
  const optional = new Set(lctx.effectsOf(id).filter(e => e.effectType === 'AUTO' && e.timing?.includes('ON_PLAY') && e.mandatory === false).map(e => e.effectId));
  if (optional.size === 0) return { cpu, opp };
  const tctx = {
    hostId: 'opp', guestId: 'cpu', meId: 'cpu', activeUserId: lctx.isCpuTurn ?? true ? 'cpu' : 'opp', turnPhase: lctx.turnPhase ?? 'MAIN',
    effectsMap: lctx.effectsMap, cardMap: lctx.cardMap, genId: () => 'sim',
  };
  const { entries } = collectPlacedSelfOnPlayTriggers(tctx, id, cpu, opp, 'cpu', { placedByEffect: false, sourceIsSigni: false, placedFromZone: 'hand' });
  for (const { effect, effectId } of entries) {
    if (!effect || !effectId || !optional.has(effectId) || !cpu.field.signi.some(z => z?.at(-1) === id)) continue;
    const r = simulateEffect(effect, id, cpu, opp, lctx);
    if (r) { cpu = r.cpu; opp = r.opp; }
  }
  return { cpu, opp };
}

/** 手札から1枚を選ぶ対話か（捨てる・場に出す…）。続きの配置まで読む対象（`handPickSearch`）。 */
export function isHandPick(pending: PendingInteractionDef, me: PlayerState, policy?: CpuPolicy): boolean {
  return (policy ?? DEFAULT_CPU_POLICY).handPickSearch > 0 && pending.type === 'SELECT_TARGET' && pending.count === 1
    && !pending.opponentResponds && pending.candidates.length > 1 - Number(!!pending.optional) && pending.candidates.every(c => me.hand.includes(c));
}

/**
 * 効果（スペル・アーツ・【起】）を使った盤面の点数の**増分**（使う前との差）。解決しきれなければ null。
 * ⚠コスト（エナ）の支払いは呼び出し側が済ませた盤面を渡す（ここはコストを払わない）。
 */
export function scoreEffectGain(effect: CardEffect, sourceId: string, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number | null {
  const after = simulateEffect(effect, sourceId, cpu, opp, lctx);
  if (!after) return null;
  return evaluateBoard(after.cpu, after.opp, lctx) - evaluateBoard(cpu, opp, lctx);
}

/**
 * 手札・ルリグデッキのカード（スペル・アーツ）を使ったときの点数の増分（§5.7 `S-4c`）。
 * コストのエナ `costCount` 枚を払い、カードを手札から出した盤面から `ACTIVATED` の効果を順に解決して、使う前と比べる。
 * どれか1つでも解決しきれなければ null（＝先読みでは判断しない）。
 */
export function scoreCardUseGain(
  cardId: string, costCount: number, cpu: PlayerState, opp: PlayerState, lctx: LookaheadCtx, from: 'hand' | 'lrig_deck',
  /** 🆕2026-12-14＝使用時の任意支払い（手札を捨てる・シグニをダウンするなど）を盤面へ写す（`withCpuUseTimePay`）。 */
  payExtra?: (st: PlayerState) => PlayerState,
  /** 🆕2026-12-15＝【アンコール】を宣言した＝使ったアーツはルリグデッキに残る。 */
  encore = false,
): number | null {
  const before = evaluateBoard(cpu, opp, lctx);
  const paid = payExtra ? payExtra(cpu) : cpu;
  let actor: PlayerState = {
    ...paid,
    energy: paid.energy.slice(0, Math.max(0, paid.energy.length - costCount)),
    ...(from === 'hand' ? { hand: paid.hand.filter(h => h !== cardId) } : encore ? {} : { lrig_deck: paid.lrig_deck.filter(h => h !== cardId) }),
  };
  let other = opp;
  const acts = cardUseEffects(lctx.effectsOf(cardId));
  if (acts.length === 0) return null;
  for (const e of acts) {
    const after = simulateEffect(e, cardId, actor, other, lctx);
    if (!after) return null;
    actor = after.cpu;
    other = after.opp;
  }
  const start = { cpu: { ...paid, energy: paid.energy.slice(0, Math.max(0, paid.energy.length - costCount)), hand: paid.hand.filter(h => h !== cardId) }, opp };
  const waste = from === 'lrig_deck' && (lctx.isCpuTurn ?? true)
    ? weakTargetArtsPenalty(cpu, opp, actor, other, lctx) + oneShotWhiffPenalty(acts, cpu, opp, lctx)
      + surplusHandPenalty(surplusHandGain(cpu, actor, lctx), actor, lctx)
    // 🆕2026-12-29（報告 5d46dbb1・975a4a7d）＝相手のターンも、レベル1のシグニを倒すだけのアーツは惜しむ（ライフが減れば使う）。
    : from === 'lrig_deck' ? weakTargetArtsPenalty(cpu, opp, actor, other, lctx) * (lctx.policy ?? DEFAULT_CPU_POLICY).weakTargetDefense * oneShotWaitScale(cpu, lctx) : 0;
  const handLoss = Math.max(from === 'lrig_deck' ? artsHandLossPenalty(cpu, actor, lctx) : 0, pinchWaitPenalty(acts, cardId, start.cpu, start.opp, lctx));
  return evaluateBoard(actor, other, lctx) - before - waste - handLoss;
}

/** 1回きりの札を抱えたまま負けないように、ライフが減るほど「待つ」減点を軽くする（`mainArtsLate` と同じ線）。 */
const oneShotWaitScale = (me: PlayerState, lctx: LookaheadCtx): number => {
  const late = (lctx.policy ?? DEFAULT_CPU_POLICY).mainArtsLate;
  return late > 0 ? Math.min(1, me.life_cloth.length / late) : 1;
};

/**
 * 🆕2026-12-29（報告 5d46dbb1「もっと手札の少ない時に発動すると得」）＝アーツで減った手札1枚ごとの減点（`artsHandLossCost`）。
 * 「手札を２枚捨てる。（１枚以下ならすべて捨てる）」のような札は、手札が少ないときほど安い＝待つ価値がある。
 */
export function artsHandLossPenalty(before: PlayerState, after: PlayerState, lctx: LookaheadCtx): number {
  const cost = (lctx.policy ?? DEFAULT_CPU_POLICY).artsHandLossCost;
  return cost > 0 ? Math.max(0, before.hand.length - after.hand.length) * cost * oneShotWaitScale(before, lctx) : 0;
}

/** 札の枚数で見た有利不利（自分の手札・場・ライフ・エナ − 相手の同じもの。エナは半分）。盤面の良し悪しで重みが変わらない。 */
const resourceUnits = (me: PlayerState, opp: PlayerState): number => {
  const of = (s: PlayerState) => s.hand.length + s.field.signi.filter(z => z?.length).length + s.life_cloth.length + s.energy.length / 2;
  return of(me) - of(opp);
};

/** 自分のライフが N 枚以下なら強くなる札の N（いちばん大きいもの・無ければ -1）。 */
function lowLifeBonusAt(effects: readonly CardEffect[]): number {
  let best = -1;
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object') return;
    const o = n as { type?: string; owner?: string; operator?: string; value?: number };
    if (o.type === 'LIFE_COUNT' && o.owner === 'self' && typeof o.value === 'number' && (o.operator === 'lte' || o.operator === 'lt')) {
      best = Math.max(best, o.operator === 'lt' ? o.value - 1 : o.value);
    }
    Object.values(n).forEach(walk);
  };
  effects.forEach(e => walk(e.action));
  return best;
}

/**
 * 🆕2026-12-29（報告 661f7af1《歳月不待》「もっとピンチな時に使うカード」・ユーザー指示「良い盤面の時に使うと損になるカードをわかるように」）＝
 * **同じ札を「いまの盤面」と「手札・場・エナ・ライフのどれか（または全部）が少ない盤面」で使い比べ、少ないときのほうが得をする枚数**。
 * 🔑カードの文型では見分けない＝全部失う札も、一部だけ捨てる札も、少ないほど多く引ける札も、同じ比べ方で出る。
 * 渡すのは**コストを払い、使う札を手札・ルリグデッキから出したあと**の自分の盤面。
 */
export function pinchWaitUnits(effects: readonly CardEffect[], cardId: string, me: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number {
  const gainOf = (st: PlayerState): number | null => {
    let a = st, b = opp;
    for (const e of effects) {
      const r = simulateEffect(e, cardId, a, b, lctx);
      if (!r) return null;
      a = r.cpu; b = r.opp;
    }
    return resourceUnits(a, b) - resourceUnits(st, opp);
  };
  const lowLife = lowLifeBonusAt(effects);
  const byText = lowLife >= 0 && me.life_cloth.length > lowLife ? 1 : 0;
  const now = gainOf(me);
  if (now === null) return byText;
  const noHand = { hand: [] as string[] };
  const noField = { field: { ...me.field, signi: me.field.signi.map(() => null) } };
  const noEnergy = { energy: [] as string[] };
  const lifeLow = { life_cloth: me.life_cloth.slice(0, 2) };
  const pinches: PlayerState[] = [];
  if (me.hand.length > 0) pinches.push({ ...me, ...noHand });
  if (me.field.signi.some(z => z?.length)) pinches.push({ ...me, ...noField });
  if (me.energy.length > 0) pinches.push({ ...me, ...noEnergy });
  if (me.life_cloth.length > 2) pinches.push({ ...me, ...lifeLow });
  if (pinches.length > 1) pinches.push({ ...me, ...noHand, ...noField, ...noEnergy, ...lifeLow });
  // ⚠少ない盤面で**得をする**ときだけ数える＝「手札を３枚捨てる。そうした場合」のように、払えず何も起きないだけなら待つ理由にならない。
  return pinches.reduce((best, st) => { const g = gainOf(st); return g !== null && g > 0 ? Math.max(best, g - now) : best; }, byText);
}

/** `pinchWaitUnits` 1枚ごとの減点（`pinchWaitCost`・ライフが減るほど軽い＝抱えたまま負けない）。 */
export function pinchWaitPenalty(effects: readonly CardEffect[], cardId: string, me: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number {
  const cost = (lctx.policy ?? DEFAULT_CPU_POLICY).pinchWaitCost * oneShotWaitScale(me, lctx);
  return cost > 0 ? pinchWaitUnits(effects, cardId, me, opp, lctx) * cost : 0;
}

/**
 * 🆕2026-12-29（報告 dff28b9a）＝**エクシードを払う【起】で、除く相手のシグニが1体もいない**ときの減点。
 * ルリグの下の札は戻らない。「〜した場合、パワーを－N」のように条件の中にある除去も見る。
 */
export function exceedWhiffPenalty(effect: CardEffect, opp: PlayerState, lctx: LookaheadCtx): number {
  const pol = lctx.policy ?? DEFAULT_CPU_POLICY;
  if (pol.exceedWhiff <= 0 || !effect.cost?.exceed || opp.field.signi.some(z => z?.length)) return 0;
  const hitsOpp = (n: unknown): boolean => {
    const o = n as { type?: string; steps?: unknown[]; then?: unknown; target?: { type?: string; owner?: string } } | undefined;
    if (!o) return false;
    if (o.type === 'SEQUENCE') return (o.steps ?? []).some(hitsOpp);
    if (o.type === 'CONDITIONAL') return hitsOpp(o.then);
    return (REMOVAL_TYPES.has(o.type ?? '') || o.type === 'POWER_MODIFY') && o.target?.type === 'SIGNI' && o.target.owner === 'opponent';
  };
  return hitsOpp(effect.action) ? pol.oneShotWhiffCost : 0;
}

/** 🆕2026-12-27（報告 26dac03b）＝1回きりの札で、手札が `oneShotHandKeep` 枚を超えて増えた枚数。 */
export function surplusHandGain(before: PlayerState, after: PlayerState, lctx: LookaheadCtx): number {
  const keep = (lctx.policy ?? DEFAULT_CPU_POLICY).oneShotHandKeep;
  return keep > 0 ? Math.max(0, after.hand.length - Math.max(keep, before.hand.length)) : 0;
}

/**
 * 増えた分（`gained`＝`surplusHandGain` の合計）のうち、`me` の手札に**まだ余って残っている**ぶんの減点＝手札1枚の点を打ち消す。
 * 引いたあとに場へ出せたなら余っていない。手札の上限を超えた分は `evaluateBoard` が数えていないので引かない。
 */
export function surplusHandPenalty(gained: number, me: PlayerState, lctx: LookaheadCtx): number {
  if (gained <= 0) return 0;
  const pol = lctx.policy ?? DEFAULT_CPU_POLICY;
  const over = Math.min(me.hand.length, pol.handLimitCap > 0 ? 6 : Infinity) - pol.oneShotHandKeep;
  return Math.max(0, Math.min(gained, over)) * pol.boardWeights.hand * oneShotWaitScale(me, lctx);
}

/**
 * 🆕2026-12-27（報告 c9c91231）＝1回きりの札の「相手のシグニを除く」部分に、対象が1体もいないときの減点。
 * 見るのは必ず行う手順だけ（選択肢・条件つきの中は、別の使い道を選べるので数えない）。
 */
export function oneShotWhiffPenalty(effects: readonly CardEffect[], me: PlayerState, opp: PlayerState, lctx: LookaheadCtx): number {
  const cost = (lctx.policy ?? DEFAULT_CPU_POLICY).oneShotWhiffCost;
  if (cost <= 0) return 0;
  const removals = effects.flatMap(e => (e.action.type === 'SEQUENCE' ? e.action.steps : [e.action])).filter(a => {
    const target = (a as { target?: { type?: string; owner?: string } }).target;
    return REMOVAL_TYPES.has(a.type) && target?.type === 'SIGNI' && target.owner === 'opponent';
  });
  if (removals.length === 0) return 0;
  const powers = lctx.powersOf?.(me, opp);
  return removals.some(a => removalTargetExists(a, opp, lctx.cardMap, powers)) ? 0 : cost * oneShotWaitScale(me, lctx);
}

/**
 * 🆕2026-12-21（CPU観戦の報告 b0888063「序盤のレベル1を倒すのにアーツとコストと手札を使ってはいけない」）＝
 * **自分のターンのアーツで場から消えた相手のシグニが、レベル1以下だけのときの減点**（`weakTargetArtsCost`）。
 * パワー0以下になったシグニも消えたと数える。1体も消していないアーツ（ドロー・強化など）は対象外。
 */
export function weakTargetArtsPenalty(cpu0: PlayerState, opp0: PlayerState, cpu1: PlayerState, opp1: PlayerState, lctx: LookaheadCtx): number {
  const cost = (lctx.policy ?? DEFAULT_CPU_POLICY).weakTargetArtsCost;
  if (cost <= 0) return 0;
  const alive = (c: PlayerState, o: PlayerState) => {
    const powers = lctx.powersOf?.(c, o);
    return o.field.signi.map(z => z?.at(-1)).filter((x): x is string => !!x && scoringPowerOf(x, lctx, powers) > 0);
  };
  const left = new Set(alive(cpu1, opp1));
  const gone = alive(cpu0, opp0).filter(id => !left.has(id));
  return gone.length > 0 && gone.every(id => (parseInt(cardOf(lctx.cardMap, id)?.Level ?? '', 10) || 0) <= 1) ? cost : 0;
}

/**
 * スペルを使う価値があるとみなす増分の下限（カード1枚＋エナを使うぶんより得か）。
 * 🔴**実体は `cpuPolicy.DEFAULT_CPU_POLICY.spellGainMin`**（§5.7 `S-9`）＝**値をここに書かない**。
 */
export const SPELL_GAIN_MIN = DEFAULT_CPU_POLICY.spellGainMin;
