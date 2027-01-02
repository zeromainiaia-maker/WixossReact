/* eslint-disable @typescript-eslint/no-explicit-any */
import { isReadyToResolve, confirmTurnOrder, confirmOppOrder } from '../../../engine/effectStack';
import type { BattleStateRow, CardData, PendingEffect, PlayerState } from '../../../types';
import { hasJustFlags, processSeatJustFlags } from './justFlags';
import { cpuPickBanishDestination } from '../attack/battleBanishDestination';
import { cpuPickRuleLeave, decideRuleLeave } from '../rules/ruleLeaveChoice';
import { initStack } from '../../../engine/effectStack';
import { collectEnergyPowerTriggers, type EnergyPowerSnapshot } from './energyPowerWatch';
import { CPU_PLAYER_ID } from '../battleUtils';
import { normalizeCpuDeckPlan, type CpuDeckPlan } from '../cpu/cpuDeckPlan';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from '../cpu/cpuPolicy';
import { cpuShouldAct, cpuWaitingForHuman } from '../cpu/cpuDriver';
import { decideCpuInteractionResponse, type CpuInteractionResponse } from '../cpu/cpuInteractionRespond';
import { createHeadlessIo } from './battleIo';
import { reduceBattle } from './battleController';
import { buildBaseEffectsMap, buildBattleMaterials } from './battleMaterials';
import { makeBoardDiffCollector } from './boardDiffTriggers';
import { cpuTurnAction, type CpuTurnActions, type CpuTurnDeps } from './cpuTurn';
import { handleCutinPass as handleCutinPassImpl } from './cutinPass';
import { resolvePendingPiece as resolvePendingPieceImpl } from './resolvePendingPiece';
import { makeEffectInteractionHandlers } from './effectInteraction';
import { makeTrigCtx } from './execCtxDeps';
import { settleSigniZonesPatch } from '../../../engine/resonaZone';
import { createMemoryPersist, type MemoryBattlePersist } from './memoryPersist';
import { performArts as performArtsImpl } from './performArts';
import { performAssistGrow as performAssistGrowImpl } from './performAssistGrow';
import type { PerformCtx } from './performCtx';
import { performGrow as performGrowImpl } from './performGrow';
import { performGuardResponse as performGuardResponseImpl } from './performGuardResponse';
import { performKeyPiece as performKeyPieceImpl } from './performKeyPiece';
import { performLifeBurstResponse as performLifeBurstResponseImpl } from './performLifeBurstResponse';
import { performLrigActivated as performLrigActivatedImpl } from './performLrigActivated';
import { performKeyActivated as performKeyActivatedImpl } from './performKeyActivated';
import { performLrigAttack as performLrigAttackImpl } from './performLrigAttack';
import { performSigniActivated as performSigniActivatedImpl } from './performSigniActivated';
import { performSigniAttack as performSigniAttackImpl } from './performSigniAttack';
import { performSpell as performSpellImpl } from './performSpell';
import { performSummonSigni as performSummonSigniImpl } from './performSummonSigni';
import { resolvePendingSigniBattleFor as resolvePendingSigniBattleForImpl } from './resolveSigniBattle';
import { makeRuleChecks, createRuleCheckMemo, type RuleCheckMemo } from './ruleChecks';
import { resolveStackStep, stackStepPatch } from './stackResolve';
import { consumeLifeCrashReplaceDecision } from '../attack/lifeCrashReplace';
import { acceExcessOf } from '../rules/acceExcess';
import { lrigTypeClashOf, pickLrigTypeClashSide } from '../attack/lrigTypeClash';
import { planLimitExcess, pickLimitExcessZone, limitExcessNeedsChoice, limitExcessReason, limitRuleBeforeStack } from '../rules/limitExcess';
import { powerZeroBeforeStack } from '../rules/powerZeroRule';

/**
 * 🆕**ヘッドレスの対戦ループ**（§5.7 `S-5d` 第3段・2026-09-19）＝**画面なしで CPU 同士を回す**。
 *
 * ■ **何が揃ったか**＝`S-5a`〜`S-5c` で engine 側（スタック解決・盤面差分・実行関数・`cpuTurnAction`）、
 *   第1段で**対話の解決**、第2段で**CPU の対話応答の振り分け**、この段で**材料**（`battleMaterials.ts`）と
 *   **ルール処理8本**（`ruleChecks.ts`）が `controller/` に出そろった。ここはそれらを**画面の `useEffect` と同じ順で回す**だけ。
 * ■ **画面との対応**＝1回の `step()` が、画面の「盤面が変わる → どれかの `useEffect` が1つ動く」1手に相当する。
 *   🔑**順番は画面の `useEffect` の並びと同じ**（対話 → 整列 → スタック → ルール処理 → CPU の1手）＝
 *   ここを並べ替えると人間の対戦と挙動が割れる。
 *
 * 🔴**席の鏡（`mirrorSeats`）が「人間側ターンの駆動」**＝`cpuTurnAction` は
 *   **`guest_state` ＝ `CPU_PLAYER_ID` を前提に書かれている**（40箇所）ので、host 席を CPU に指させるには
 *   **盤面を鏡にして渡し、書き戻しを鏡で戻す**。⚠鏡は**入れ替えを2回すると元に戻る**（involution）＝
 *   パッチ側も同じ関数で戻せる。ここに「host 用の CPU」を別に書かない（２つ目の CPU は必ずズレる）。
 *
 * ⚠**クライアントは常に host 席**＝実機の CPU 戦（人間＝host のクライアントが CPU 側も処理する）と同じ。
 *   ルール処理・対話の解決はこの視点で回す（鏡を使うのは `cpuTurnAction` の1本だけ）。
 * ⚠**待ち時間は持ち込まない**＝`setTimeout`／`CPU_ACTION_DELAY` はここには無い（自己対戦が実時間に縛られる）。
 */

/** `step()` が「何をしたか」。`idle` は**誰も動かなかった**＝呼び出し側が止め時を決める。 */
export type HeadlessStepKind = 'interaction' | 'order' | 'stack' | 'rule' | 'cpu' | 'idle' | 'finished';

export interface HeadlessMatch {
  persist: MemoryBattlePersist;
  row: () => BattleStateRow;
  /** これまでに積まれた対戦ログ（画面の `appendBattleLogs` に相当）。 */
  logs: string[];
  /** 1手だけ進める。 */
  step: () => Promise<HeadlessStepKind>;
  /**
   * 🆕2026-09-22＝**直前の `step()` で判断した CPU の席**（CPU の1手／対話の応答のとき。それ以外は `null`）。
   * 🔑**なぜ要るか（CPU観戦のバグ報告 `c8b44086`）**＝ログは**両席とも `[CPU]`** で出るので、
   *   観戦している人には**どちらの CPU の行動か読めない**（A のアーツを B の行動と読んだ）。観戦画面はこれで `[A]`/`[B]` に書き換える。
   */
  lastActor: () => 'host' | 'guest' | null;
  /**
   * 決着（`winner_id`）か手詰まり（`idle`）まで回す。
   * ⚠`cap` は**安全弁**＝自己対戦では必ず異常（無限ループの疑い）。
   */
  run: (maxSteps?: number) => Promise<{ steps: number; reason: 'finished' | 'idle' | 'cap' }>;
  /** いまの盤面で実行関数（`perform*`）を呼ぶための材料（検査用＝1手だけ自分で打って、続きを `step` で解決する）。 */
  ctxOf: (userId: string) => PerformCtx;
}

export interface HeadlessMatchDeps {
  /** 全カード（画面の props の `cards` に相当）。 */
  cards: CardData[];
  /** CPU デッキの作戦データ（§5.7 `S-2`）。省略時は既定。 */
  cpuPlan?: CpuDeckPlan;
  /**
   * 🆕§5.7 `S-23`＝**席ごとの作戦データ**（省略時は `cpuPlan`）。
   *
   * 🔴**これが無いと「本物のデッキ同士」を測れない**＝作戦データ（キーカード・優先札・コンボ）は
   *   **デッキごとに違う**ので、両席で1つを共有すると**相手のデッキのキーカードを自分の判断に使う**。
   * ⚠`policy` と同じ形（席のキー）で持つ＝A/B の席入れ替えは呼び出し側（`scripts/selfplay/headlessSelfPlay.ts`）の仕事。
   */
  cpuPlans?: { host: CpuDeckPlan; guest: CpuDeckPlan };
  /**
   * 🆕§5.7 `S-24`＝**対戦開始前に積まれたログ**（マリガン）＝`logs` の起点。
   * 🔑対戦開始（じゃんけん・マリガン・ルリグ配置）は**呼び出し側**が組む（`S-5` の但し書き）ので、
   *   その段のログをここから引き継がないと `census:play` の規則 `mulligan` が自己対戦で0件になる。
   */
  initialLogs?: readonly string[];
  /** ルール処理の二重処理防止の指紋（省略時は新規）。 */
  memo?: RuleCheckMemo;
  /**
   * 🆕§5.7 `S-9`＝**席ごとの CPU ポリシー**（省略時は両席とも既定）。
   *
   * 🔴**これが無いと勝率は「先攻有利と乱数」しか映さない**＝両席が同じ関数・同じ定数で打つので対称。
   * ⚠**席を入れ替えてもう1戦する**のは呼び出し側（`scripts/selfplay/headlessSelfPlay.ts` の A/B モード）の仕事＝
   *   ここは「どちらの席にどのポリシーを当てるか」だけを受ける。
   */
  policy?: { host: CpuPolicy; guest: CpuPolicy };
  /** 🆕§5.7 `S-15`＝候補列挙の観測フック（両席とも・計測専用＝`scripts/selfplay/headlessSelfPlay.ts --census-moves`）。 */
  observeMoves?: CpuTurnDeps['observeMoves'];
  observeChoice?: CpuTurnDeps['observeChoice'];
  /** 🆕2026-10-26＝探索の予想と実際のズレの計器（`scripts/selfplay/cpuSimDrift.ts`）。 */
  observeSearch?: CpuTurnDeps['observeSearch'];
  /** 🆕2026-12-07＝探索の結果をまるごと（`scripts/reports/replayCpuReport.ts`）。 */
  observeSearchResult?: CpuTurnDeps['observeSearchResult'];
  /** 🆕2026-12-25＝守りのアーツを選ぶ直前の盤面（`scripts/selfplay/selfPlayInvariants.ts --use-out`）。 */
  observeDefense?: CpuTurnDeps['observeDefense'];
  /** 🆕2026-12-26＝打つ手の指定（`scripts/selfplay/selfPlayInvariants.ts --target`）。 */
  pickMove?: CpuTurnDeps['pickMove'];
  /**
   * 🆕2026-10-21＝**対話の答えの差し替え**（検査専用＝`scripts/selfplay/selfPlayInvariants.ts --answer-fuzz`）。
   * 🔑CPU はいつも「得な答え」を選ぶので、断る・変わった対象を選ぶ・少なく選ぶ分岐を踏まない。ここで乱数の答えに差し替えると、その分岐も通る。
   * ⚠**合法な答えだけを返す**のは差し替える側の責任（不正な答えで壊れても、それはバグではない）。
   */
  reviseAnswer?: (pe: PendingEffect, res: CpuInteractionResponse) => CpuInteractionResponse;
}

/**
 * **席の鏡**＝host 席と guest 席を入れ替えた見え方を作る（`cpuTurnAction` に host 席を指させるため）。
 *
 * 🔑**2回かけると元に戻る**（involution）ので、`cpuTurnAction` が書いたパッチも同じ関数で実座標へ戻せる。
 * ⚠**ID は「完全一致する文字列」だけ入れ替える**＝部分一致で置換すると `#g` 付きの instance ID や
 *   ログの文面まで巻き込む。⚠盤面のキー（`granted_effects` の instance ID）は入れ替えない。
 */
export function mirrorSeats<T extends Record<string, any>>(obj: T, hostId: string, guestId: string): T {
  const swapStr = (v: string) => (v === hostId ? guestId : v === guestId ? hostId : v);
  const deep = (v: any): any => {
    if (typeof v === 'string') return swapStr(v);
    if (Array.isArray(v)) return v.map(deep);
    if (v && typeof v === 'object') {
      const out: Record<string, any> = {};
      for (const [k, val] of Object.entries(v)) out[k] = deep(val);
      return out;
    }
    return v;
  };
  const swapped = deep(obj) as Record<string, any>;
  // ⚠**対になっている列だけを入れ替える**（`host_*` ↔ `guest_*`）。片方しか無いパッチでも成立させる。
  const PAIRS: [string, string][] = [
    ['host_id', 'guest_id'], ['host_state', 'guest_state'],
    ['host_lrig_selected', 'guest_lrig_selected'], ['host_janken', 'guest_janken'],
    ['host_mulligan_done', 'guest_mulligan_done'], ['host_end_ack', 'guest_end_ack'],
  ];
  const out: Record<string, any> = { ...swapped };
  for (const [a, b] of PAIRS) {
    const hasA = a in swapped, hasB = b in swapped;
    if (!hasA && !hasB) continue;
    if (hasB) out[a] = swapped[b]; else delete out[a];
    if (hasA) out[b] = swapped[a]; else delete out[b];
  }
  return out as T;
}

export function createHeadlessMatch(initial: BattleStateRow, d: HeadlessMatchDeps): HeadlessMatch {
  // 🔴**guest 席は必ず `CPU_PLAYER_ID`**＝`cpuTurnAction` も `cpuDriver` もこの定数で「CPU の席」を見分ける
  //   （違う ID だと**どちらの席も動かず `idle` で止まる**＝黙って1手も進まないので、ここで落とす）。
  if (initial.guest_id !== CPU_PLAYER_ID) {
    throw new Error(`createHeadlessMatch: guest_id は CPU_PLAYER_ID である必要がある（${initial.guest_id}）`);
  }
  const memory = createMemoryPersist(initial);
  // 画面（`useBattleSync`）と同じく、書き込みは必ずレゾナの行き先の規則を通す。
  const persist: MemoryBattlePersist = { ...memory, commit: patch => memory.commit(settleSigniZonesPatch(patch, clientCtx().cardMap)) };
  const { io, logs } = createHeadlessIo(persist, d.initialLogs ?? [], initial.host_id);
  const row = () => persist.current()!;
  const cpuPlan = d.cpuPlan ?? normalizeCpuDeckPlan(undefined);
  /** 🆕§5.7 `S-23`＝その席の作戦データ（`cpuPlans` が無ければ従来どおり1つを共有）。 */
  const planFor = (seat: 'host' | 'guest') => d.cpuPlans?.[seat] ?? cpuPlan;
  const memo = d.memo ?? createRuleCheckMemo();
  // 🔑**静的な効果表は1回だけ組む**＝これを毎回作ると全カードの parse を1手に何度も払う（試運転で 120秒/1手）。
  const uniqCards = [...new Map(d.cards.map(c => [c.CardNum, c] as const)).values()];
  let baseEffectsMapCache: ReturnType<typeof buildBaseEffectsMap> | null = null;
  // 盤面（オブジェクト同一）と視点ごとの材料の使い回し＝1手の中で ctx を何度作っても組み直さない。
  const matCache = new WeakMap<BattleStateRow, Map<string, ReturnType<typeof buildBattleMaterials>>>();

  /** 1つの盤面から `PerformCtx` を作る（画面の `performCtx()` と同じ形）。 */
  const ctxOf = (bs: BattleStateRow, userId: string, writeIo = io): PerformCtx => {
    baseEffectsMapCache ??= buildBaseEffectsMap(uniqCards);
    let perSeat = matCache.get(bs);
    if (!perSeat) { perSeat = new Map(); matCache.set(bs, perSeat); }
    let m = perSeat.get(userId);
    if (!m) {
      m = buildBattleMaterials({ bs, cards: uniqCards, userId, baseEffectsMap: baseEffectsMapCache });
      perSeat.set(userId, m);
    }
    const isHost = userId === bs.host_id;
    const trigCtx = () => makeTrigCtx({
      bs, effectsMap: m.effectsMap, cardMap: m.cardMap, effectivePowers: m.effectivePowers, userId,
    });
    return {
      bs, cardMap: m.cardMap, effectsMap: m.effectsMap, baseEffectsMap: m.baseEffectsMap,
      cards: d.cards, userId, isHost, effectivePowers: m.effectivePowers, trigCtx,
      collectBoardDiff: (afterHost, afterGuest, meta) => makeBoardDiffCollector({
        bs, cardMap: m.cardMap, effectsMap: m.effectsMap, isHost, userId, trigCtx,
      })(afterHost, afterGuest, meta),
      io: writeIo,
    };
  };
  /** クライアント視点（実機の CPU 戦と同じ＝host 席のクライアントが両側を処理する）。 */
  const clientCtx = () => ctxOf(row(), row().host_id);

  /** CPU の「行動の口」＝人間と同じ実行関数に材料を足すだけ（画面のラッパと同じ形・UI コールバックは無い）。 */
  const actionsFor = (ctx: () => PerformCtx): CpuTurnActions => {
    const wrap = <F extends (...a: any[]) => any>(fn: F) =>
      ((...args: any[]) => fn(...args, ctx())) as any;
    return {
      performSummonSigni: wrap(performSummonSigniImpl),
      performGrow: wrap(performGrowImpl),
      performArts: wrap(performArtsImpl),
      performKeyPiece: wrap(performKeyPieceImpl),
      performAssistGrow: wrap(performAssistGrowImpl),
      performSpell: wrap(performSpellImpl),
      performSigniAttack: wrap(performSigniAttackImpl),
      performLrigAttack: wrap(performLrigAttackImpl),
      performGuardResponse: wrap(performGuardResponseImpl),
      performLifeBurstResponse: wrap(performLifeBurstResponseImpl),
      performSigniActivated: wrap(performSigniActivatedImpl),
      performLrigActivated: wrap(performLrigActivatedImpl),
      performKeyActivated: wrap(performKeyActivatedImpl),
      resolvePendingSigniBattleFor: wrap(resolvePendingSigniBattleForImpl),
      // 🆕§5.6 `C-12`（2026-09-22）＝**ピースのカットイン解決も共有の1本**（`controller/resolvePendingPiece.ts`）。
      //   🔴旧はここが no-op だったので、**ピース応答窓が開くと窓が閉じずに盤面が止まった**
      //   （`C-12` で CPU がこの窓に応答するようになり、止まる経路が実際に踏まれるようになった）。
      handleCutinPass: () => handleCutinPassImpl(ctx(), {
        closeCutin: () => {},
        resolvePendingPiece: () => resolvePendingPieceImpl(ctx()), loading: false,
      }),
    };
  };

  /** CPU の対話応答（どちらの席の CPU でも、その席の ID で決める）。 */
  const answerInteraction = async (bs: BattleStateRow, pe: PendingEffect): Promise<boolean> => {
    const ctx = clientCtx();
    const responderId = pe.respondPlayerId ?? pe.sourcePlayerId;
    const res0 = decideCpuInteractionResponse(pe, {
      cpuPlayerId: responderId, hostId: bs.host_id,
      hostState: bs.host_state, guestState: bs.guest_state,
      cards: d.cards, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
      // 🆕§5.7 `S-23`＝**答える席の作戦データ**で答える（対話は両席の CPU が答えるため）。
      cpuPlan: planFor(responderId === bs.host_id ? 'host' : 'guest'),
      // 🆕§5.7 `S-6` 第2段＝**答える席のポリシー**（強さ表の重み・【ガード】温存の点数）＝A/B が対象選択にも効く。
      policy: (responderId === bs.host_id ? d.policy?.host : d.policy?.guest) ?? DEFAULT_CPU_POLICY,
      activePlayerId: bs.active_user_id ?? undefined, turnPhase: bs.turn_phase, turnCount: bs.turn_count,
    });
    if (!res0) return false;
    const res = d.reviseAnswer ? d.reviseAnswer(pe, res0) : res0;
    actor = responderId === bs.host_id ? 'host' : 'guest';
    // 🆕2026-12-01＝並べ替えのトラッシュ／一番下の印も CPU の答えで渡す。
    const h = makeEffectInteractionHandlers(ctx, { loading: false,
      lookReorderTrash: res.kind === 'effect' ? new Set(res.reorderTrash ?? []) : undefined,
      lookReorderBottom: res.kind === 'effect' ? new Set(res.reorderBottom ?? []) : undefined });
    if (res.kind === 'rearrange') await h.handleRearrangeSigniConfirm(res.arrangement);
    else if (res.kind === 'allocate') await h.handleAllocatePowerConfirm(res.alloc);
    else if (res.kind === 'virusZone') await h.handleSelectVirusZoneForEffect(res.zone);
    else if (res.kind === 'signiZone') await h.handleSelectSigniZoneForEffect(res.zone);
    else if (res.kind === 'zone') await h.handleSelectZoneForEffect(res.zone);
    else {
      if (res.logs.length > 0) io.appendLogs(res.logs);
      await h.handleEffectInteraction(res.selected);
    }
    return true;
  };

  /** 効果スタックの整列（画面では CPU が自動確定・人間はモーダル）。ヘッドレスは**両席ともキュー順で確定**する。 */
  const confirmOrderIfNeeded = async (bs: BattleStateRow): Promise<boolean> => {
    const stack = bs.effect_stack;
    if (!stack) return false;
    const turnNeeds = !stack.orderTurnDone && stack.pendingTurn.length > 1;
    const oppNeeds = !stack.orderOppDone && stack.pendingOpp.length > 1;
    if (!turnNeeds && !oppNeeds) return false;
    const pending = turnNeeds ? stack.pendingTurn : stack.pendingOpp;
    const orderedIds = pending.map(e => e.id);
    const newStack = turnNeeds ? confirmTurnOrder(stack, orderedIds) : confirmOppOrder(stack, orderedIds);
    await persist.commit(reduceBattle(bs, { type: 'SET_STACK', stack: newStack, settle: true }));
    return true;
  };

  /** スタックの先頭1件を解決する（画面の `resolveStackNext` と同じ形＝本体は `resolveStackStep`）。 */
  const resolveStackOnce = async (bs: BattleStateRow): Promise<boolean> => {
    const stack = bs.effect_stack;
    if (!stack || !isReadyToResolve(stack) || stack.queue.length === 0) return false;
    const ctx = clientCtx();
    const stepDeps = {
      cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, userId: ctx.userId,
      isHost: ctx.isHost, effectivePowers: ctx.effectivePowers,
    };
    const step = resolveStackStep(bs, stepDeps);
    if (!step) return false;
    if (step.logs.length > 0) io.appendLogs(step.logs);
    await persist.commit(stackStepPatch(bs, step, stepDeps));
    return true;
  };

  /**
   * ルール処理8本（画面の `useEffect` の並び・**同じ発火条件**で回す）。
   * 🔑**条件も画面から写す**＝`active_user_id === user.id` 等を落とすと、実機では回らない場面で回って挙動が割れる。
   */
  const runRuleChecks = async (bs: BattleStateRow): Promise<boolean> => {
    const before = persist.commitCount();
    const rc = () => makeRuleChecks(clientCtx(), { loading: false, isCpuBattle: true, memo });
    const meIsHost = true;                                   // クライアントは host 席
    const me = meIsHost ? bs.host_state : bs.guest_state;
    const stackBusy = !!bs.effect_stack || !!bs.pending_effect;
    if (bs.global_phase !== 'PLAYING') return false;
    // 🆕2026-10-23＝**1つ書いたらそこで返す**（次の手で新しい盤面から回し直す＝画面の useEffect と同じ「盤面ごとに1回」）。
    //   🔴旧＝最初に読んだ `bs` のまま全部を順に回していた＝「リフレッシュ2回目でターン終了」を書いた直後に、
    //   **終わったターンのバトル解決を古い盤面で走らせ**、次の手番のアップ（ルリグ・シグニ）を上書きで消した
    //   （自己対戦で実測＝次のターンのルリグがダウンのまま＝勝てる場面でルリグアタックできなかった）。
    const wrote = () => persist.commitCount() > before;
    if (!stackBusy && !me.field?.check && (me.pending_crashed_cards?.length ?? 0) > 0) { await rc().triggerPendingCrash(); if (wrote()) return true; }
    // 🆕2026-10-24＝**パワー0のバニッシュ・【常】の自動適用は CPU（guest）の手番も見る**（画面と同じ＝CPU 戦では手番に関係なく回す）。
    //   🔴旧＝自分の手番だけ＝CPU の手番中はパワー0のシグニが残ったまま CPU が次の判断へ進み、席を入れ替えた試合と食い違った（`MIRROR`）。
    if (!stackBusy) { await rc().checkAndBanishPowerZero(); if (wrote()) return true; }
    if (!stackBusy && !bs.pending_spell && bs.turn_phase !== 'UP') { await rc().checkDeferredRefreshRule(); if (wrote()) return true; }
    // 🆕2026-10-23＝画面と同じく CPU（guest）の手番も見る。
    if (!stackBusy && !bs.pending_spell && bs.turn_phase !== 'UP') { await rc().checkRefreshForcedTurnEnd(); if (wrote()) return true; }
    if (!stackBusy && !bs.pending_spell) { await rc().checkAttackPhaseEnd(); if (wrote()) return true; }
    if (!stackBusy && !bs.pending_spell) { await rc().checkLimitExcessRule(); if (wrote()) return true; }
    if (!stackBusy) { await rc().checkAndApplyContMutations(); if (wrote()) return true; }
    // ⚠バトル解決は画面も「薄いラッパ」しか持っていない（本体は `resolveSigniBattle.ts`）＝同じ1本を直接呼ぶ。
    if (!stackBusy && me.pending_signi_battle) { await resolvePendingSigniBattleForImpl(
      me, bs.guest_state, 'host_state', bs.host_id, bs.guest_id, clientCtx()); if (wrote()) return true; }
    if (!stackBusy && me.pending_lrig_attack) await rc().resolvePendingLrigAttack();
    return wrote();
  };

  /**
   * CPU の1手（guest 席はそのまま／host 席は**席の鏡**を通して同じ関数に指させる）。
   *
   * 🔴**`PerformCtx.userId` は「CPU ではなく相手（クライアント）」**＝実機は人間の client が CPU を動かすので、
   *   `cpuTurnAction` の中の `user.id` は**相手の席**を指す（ターンの引き渡し先＝`cpuTurn.ts:1559`）。
   *   ⚠ここに `CPU_PLAYER_ID` を渡すと**CPU が自分自身にターンを渡し続ける**（試運転で実測＝
   *   host 席だけが T1・T2・T3 … と連続で打ち、相手は一度も動かなかった）。
   */
  const runCpuTurn = async (bs: BattleStateRow): Promise<boolean> => {
    // 🆕2026-10-20＝**両者のチェックゾーンが同時に埋まったら、ターンプレイヤーの席から処理する**。
    //   🔴`cpuShouldAct`／`cpuTurnAction` は「相手（＝人間）がバースト処理中なら待つ」＝両席が CPU だと互いに待ち合って止まった。
    const bothCheck = !!bs.host_state.field?.check && !!bs.guest_state.field?.check;
    const ownCheckFirst = bothCheck ? (bs.active_user_id === bs.guest_id ? 'guest' : 'host') : null;
    // 🔴**相手の応答待ちなら、その席へ譲る**（`cpuWaitingForHuman`＝ガード応答・カットイン・身代わり・ダメージ置換）＝
    //   実機ではここで人間が答える。譲らないと**攻撃側の CPU を呼び続けて盤面が1歩も動かない**
    //   （試運転で実測＝T2 の `ATTACK_LRIG` で無限に空回りした）。
    if (ownCheckFirst === 'guest' || (!ownCheckFirst && cpuShouldAct(bs) && !cpuWaitingForHuman(bs))) {
      actor = 'guest';
      await cpuTurnAction(ctxOf(bs, bs.host_id), {
        actions: actionsFor(() => ctxOf(row(), row().host_id)),
        allCards: d.cards, cpuPlan: planFor('guest'),
        // 🆕§5.7 `S-9`＝この枝は **guest 席**の CPU（鏡を通していない）。
        policy: d.policy?.guest ?? DEFAULT_CPU_POLICY,
        actionDelayMs: 0, observeMoves: d.observeMoves, observeChoice: d.observeChoice, observeSearch: d.observeSearch, observeSearchResult: d.observeSearchResult, observeDefense: d.observeDefense, pickMove: d.pickMove,
        checkPowerZeroBanish: () => makeRuleChecks(clientCtx(), { loading: false, isCpuBattle: true, memo }).checkAndBanishPowerZero(),
        // 🆕§5.6 `C-12`＝ピース応答窓の「最新盤面の読み直し」（ヘッドレスは書き込み済みの行をそのまま返す）。
        fetchLatest: async () => row(),
        ownCheckFirst: ownCheckFirst === 'guest',
      });
      return true;
    }
    // ── host 席（実機では人間）＝鏡に映してから同じ `cpuTurnAction` に指させる ──
    const hostId = bs.host_id, guestId = bs.guest_id;
    const mirrored = () => mirrorSeats(row(), hostId, guestId);
    const m0 = mirrored();
    if (ownCheckFirst !== 'host' && (!cpuShouldAct(m0) || cpuWaitingForHuman(m0))) return false;
    // 🔴書き戻しは鏡で戻す（`reduceBattle` が作るパッチは鏡座標なので、そのまま書くと席が入れ替わる）。
    const mirrorIo = {
      ...io,
      commit: (patch: Partial<BattleStateRow>) => persist.commit(mirrorSeats(patch, hostId, guestId)),
      // 🆕2026-12-16（CPU観戦の報告 `d89c5d5b`）＝**ログも鏡から戻す**＝鏡の中の [自分]／[相手] と行為者の ID は席が入れ替わっている
      //   （旧＝B が使ったスペルが「[A] 噴流する知識を使用」と出た）。
      appendLogs: (lines: string[], opts?: { defer?: boolean; actor?: string; perspective?: boolean }) => io.appendLogs(
        opts?.actor ? lines : lines.map(l => (l.startsWith('[自分]') ? `[相手]${l.slice(4)}` : l.startsWith('[相手]') ? `[自分]${l.slice(4)}` : l)),
        opts?.actor ? { ...opts, actor: opts.actor === hostId ? guestId! : opts.actor === guestId ? hostId : opts.actor } : opts),
    };
    const mirroredCtx = () => ctxOf(mirrored(), hostId, mirrorIo);
    actor = 'host';
    await cpuTurnAction(mirroredCtx(), {
      actions: actionsFor(mirroredCtx),
      allCards: d.cards, cpuPlan: planFor('host'),
      // 🆕§5.7 `S-9`＝この枝は **host 席**の CPU（鏡を通して同じ関数に指させている）。
      policy: d.policy?.host ?? DEFAULT_CPU_POLICY,
      actionDelayMs: 0, observeMoves: d.observeMoves, observeChoice: d.observeChoice, observeSearch: d.observeSearch, observeSearchResult: d.observeSearchResult, observeDefense: d.observeDefense, pickMove: d.pickMove,
      checkPowerZeroBanish: () => makeRuleChecks(clientCtx(), { loading: false, isCpuBattle: true, memo }).checkAndBanishPowerZero(),
      // 🆕§5.6 `C-12`＝🔴**鏡の席では鏡に映した行を返す**（そのまま返すと席が入れ替わった盤面で窓を閉じる）。
      fetchLatest: async () => mirrored(),
      ownCheckFirst: ownCheckFirst === 'host',
    });
    return true;
  };

  /**
   * 🆕2026-10-20＝**host 席へのダメージ置換の問い（`pending_life_crash_replace`）に答える**。
   * 🔑実機の CPU 戦では host 席＝人間なので、問いは人間の選択窓（`LifeCrashReplaceModal`）が受ける。
   *   ヘッドレス（自己対戦・**CPU観戦**）では host 席も CPU なのに**答える口が無く、対戦が止まった**（自己対戦の IDLE）。
   * ⚠答え方は**画面のハンドラ（`BattleScreen` の `handleLifeCrashReplaceChoice`）と同じ書き込み**＝
   *   ルリグアタックなら【ガードしない】の続きを呼び直し、シグニアタックなら書くだけ（攻撃側の解決が再入する）。
   * ⚠選ぶのは**最初の選択肢**＝CPU が防御側のときの既定（置換を自動適用）と同じ向き。
   */
  const answerHostLifeCrashReplace = async (bs: BattleStateRow): Promise<boolean> => {
    const host = bs.host_state;
    const pend = host.pending_life_crash_replace;
    if (!pend) return false;
    actor = 'host';
    const answered: typeof host = { ...consumeLifeCrashReplaceDecision(host), life_crash_replace_choice: { option: pend.options[0] ?? null } };
    if (host.field.lrig_attacked) {
      await performGuardResponseImpl(null, {
        responder: answered, attacker: bs.guest_state,
        responderId: bs.host_id, attackerId: bs.guest_id, responderKey: 'host_state',
      }, clientCtx());
    } else {
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: 'host_state', myState: answered }));
    }
    return true;
  };

  /**
   * 🆕2026-10-21＝**host 席のリミット超過（どれを落とすかを持ち主が選ぶ形）に答える**。
   * 🔑実機の CPU 戦では host 席＝人間なので、問いは人間の選択窓（`LimitExcessModal`）が受ける
   *   （`checkLimitExcessRule` が自動で解くのは CPU＝guest 席だけ）。ヘッドレス（自己対戦・**CPU観戦**）では
   *   host 席も CPU なのに**答える口が無く、host 席だけリミット超過のまま進んでいた**（席を入れ替えた自己対戦で発見）。
   * ⚠問う条件は画面の `limitExcessAsk` と同じ／書き込みは画面の `handleLimitExcessPick` と同じ／選び方は CPU 席と同じ `pickLimitExcessZone`。
   */
  const answerHostLimitExcess = async (bs: BattleStateRow): Promise<boolean> => {
    if (bs.global_phase !== 'PLAYING' || bs.pending_effect || bs.pending_spell) return false;
    if (bs.host_state.field?.check || bs.guest_state.field?.check) return false;
    const ctx = clientCtx();
    if (bs.effect_stack && !limitRuleBeforeStack(bs, ctx.cardMap, ctx.effectsMap, memo.settledLevelsRef.current)) return false;
    const plan = planLimitExcess({
      owner: bs.host_state, opponent: bs.guest_state, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap,
      isOwnerTurn: bs.active_user_id === bs.host_id, prevLevels: memo.settledLevelsRef.current.host_state,
    });
    if (!limitExcessNeedsChoice(plan)) {
      // 同じルリグタイプのアシストルリグが並んだ（画面では `LrigTypeClashModal` が持ち主に問う）。
      if (lrigTypeClashOf(bs.host_state, ctx.cardMap)?.choice.length) {
        actor = 'host';
        await makeRuleChecks(ctx, { loading: false, isCpuBattle: true, memo }).applyLrigTypeClashRule('host_state', [pickLrigTypeClashSide(bs.host_state, ctx.cardMap)]);
        return true;
      }
      // 付けられる枚数を超えた【アクセ】（画面では `AcceExcessModal` が持ち主に問う）。
      const acce = acceExcessOf({ owner: bs.host_state, opponent: bs.guest_state, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, isOwnerTurn: bs.active_user_id === bs.host_id });
      if (!acce) return false;
      actor = 'host';
      await makeRuleChecks(ctx, { loading: false, isCpuBattle: true, memo }).applyAcceExcessRule('host_state', bs.host_id, acce.zone, acce.cards[0]);
      return true;
    }
    const pick = pickLimitExcessZone(plan);
    if (pick === null) return false;
    actor = 'host';
    await makeRuleChecks(ctx, { loading: false, isCpuBattle: true, memo }).applyLimitExcessRule(bs.host_state, 'host_state', bs.host_id, [pick], limitExcessReason(plan));
    return true;
  };

  const settleLimitBeforeStack = async (bs: BattleStateRow): Promise<boolean> => {
    const ctx = clientCtx();
    if (!limitRuleBeforeStack(bs, ctx.cardMap, ctx.effectsMap, memo.settledLevelsRef.current)) return false;
    const before = persist.commitCount();
    await makeRuleChecks(ctx, { loading: false, isCpuBattle: true, memo }).checkLimitExcessRule();
    return persist.commitCount() > before || await answerHostLimitExcess(bs);
  };

  /**
   * 🆕2026-10-21＝**host 席への「身代わり（バニッシュの代わりに〜）」の問い（`pending_banish_substitute`）に答える**。
   * 🔑実機の CPU 戦では host 席＝人間なので、問いは人間の選択窓（`handleBanishSubstituteChoice`）が受ける。
   *   ヘッドレス（自己対戦・CPU観戦）には答える口が無く、**試合が止まった**（自己対戦の IDLE・`WD22U` 同士）。
   * ⚠書き込みは画面のハンドラと同じ／選ぶのは最初の選択肢（ダメージ置換の口と同じ向き）。
   */
  const answerHostBanishSubstitute = async (bs: BattleStateRow): Promise<boolean> => {
    const pend = bs.host_state.pending_banish_substitute;
    if (!pend) return false;
    actor = 'host';
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: 'host_state', myState: {
      ...bs.host_state, pending_banish_substitute: undefined,
      banish_substitute_choice: { victimNum: pend.victimNum, option: pend.options[0] ?? null },
    } }));
    return true;
  };

  /** 🆕2026-12-22（§5.3 `O-607`）＝host 席へのバニッシュの行き先の問い（置換が重なった）に答える（CPU と同じ選び方）。 */
  const answerHostBanishDestination = async (bs: BattleStateRow): Promise<boolean> => {
    const leave = bs.host_state.pending_rule_leave_choice;
    if (leave) {
      actor = 'host';
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: 'host_state', myState: decideRuleLeave(bs.host_state, cpuPickRuleLeave(leave.options)) }));
      return true;
    }
    const pend = bs.host_state.pending_banish_destination;
    if (!pend) return false;
    actor = 'host';
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: 'host_state', myState: {
      ...bs.host_state, pending_banish_destination: undefined,
      banish_destination_choice: { victimNum: pend.victimNum, dest: cpuPickBanishDestination(pend.options) },
      banish_destination_choices: { ...(bs.host_state.banish_destination_choices ?? {}), [pend.victimNum]: cpuPickBanishDestination(pend.options) },
    } }));
    return true;
  };

  /**
   * 🆕2026-10-21＝**「〜した直後」の印**（手札の公開・効果による手札捨て・ゾーン移動・ドライブ・【ビート】・ウィルスの増減・相手のスペルの使用）を
   * 両席とも処理する（`controller/justFlags.ts`）。
   * 🔑実機では画面（`BattleScreen`）の見張り（`useEffect`）が処理する＝ヘッドレス（自己対戦・CPU観戦）には**その見張りが無く、
   *   これらの【自】が一度も発動しなかった**。収集は画面と同じ engine の純関数。
   * ⚠画面と同じく、スタックも対話も無いときだけ動く。
   */
  const processBecameFlags = async (bs: BattleStateRow): Promise<boolean> => {
    if (bs.effect_stack || bs.pending_effect || bs.global_phase !== 'PLAYING') return false;
    if (!hasJustFlags(bs.host_state) && !hasJustFlags(bs.guest_state)) return false;
    const c = clientCtx();
    const trig = c.trigCtx();
    const h = processSeatJustFlags({ trig, st: bs.host_state, op: bs.guest_state, id: bs.host_id, opId: bs.guest_id, effectsMap: c.effectsMap, cardMap: c.cardMap });
    const g = processSeatJustFlags({ trig, st: bs.guest_state, op: bs.host_state, id: bs.guest_id, opId: bs.host_id, effectsMap: c.effectsMap, cardMap: c.cardMap });
    const addUsed = (st: PlayerState, ids: string[]): PlayerState => ids.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...ids] } : st;
    const entries = [...h.entries, ...g.entries];
    await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES',
      states: { host_state: addUsed(h.st, g.opUsedIds), guest_state: addUsed(g.st, h.opUsedIds) },
      ...(entries.length > 0 ? { effectStack: initStack(bs.active_user_id ?? bs.host_id, entries) } : {}) }));
    return true;
  };

  /** 直前の `step()` で判断した CPU の席（`lastActor`）。 */
  let actor: 'host' | 'guest' | null = null;
  /** 🆕2026-10-21＝エナチャージ・パワー閾値の見張りが比べる「前回の盤面」（画面の `prevEnergyRef`/`prevPowersRef` に相当）。 */
  let energyPowerPrev: EnergyPowerSnapshot | null = null;
  const step = async (): Promise<HeadlessStepKind> => {
    actor = null;
    const bs = row();
    if (bs.winner_id || bs.global_phase === 'FINISHED') return 'finished';
    // 🆕2026-10-21＝**「エナゾーンにカードが置かれたとき」「パワーがN以上になったとき」**（画面の見張りと同じ判定・同じ条件）。
    //   🔴旧＝ヘッドレスにはこの見張りが無く、自己対戦・CPU観戦ではこの2種類の【自】が一度も発動しなかった。
    //   ⚠画面と同じく、スタックか対話がある間は比べない（前回の盤面も更新しない）。
    if (!bs.effect_stack && !bs.pending_effect && bs.global_phase === 'PLAYING') {
      const c = clientCtx();
      const ep = collectEnergyPowerTriggers({ bs, prev: energyPowerPrev, effectsMap: c.effectsMap, cardMap: c.cardMap });
      energyPowerPrev = ep.current;
      if (ep.entries.length > 0) {
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATES', states: {
          ...(ep.autoUsedByKey.host.length > 0 ? { host_state: { ...bs.host_state, actions_done: [...(bs.host_state.actions_done ?? []), ...ep.autoUsedByKey.host] } } : {}),
          ...(ep.autoUsedByKey.guest.length > 0 ? { guest_state: { ...bs.guest_state, actions_done: [...(bs.guest_state.actions_done ?? []), ...ep.autoUsedByKey.guest] } } : {}),
        }, effectStack: initStack(bs.active_user_id ?? bs.host_id, ep.entries) }));
        return 'rule';
      }
    }
    if (bs.pending_effect) return (await answerInteraction(bs, bs.pending_effect)) ? 'interaction' : 'idle';
    if (await confirmOrderIfNeeded(bs)) return 'order';
    // 🆕2026-12-23＝次の誘発の前に、レベル・リミット・体数の超過を片付ける（画面と同じ `limitRuleBeforeStack`）。
    // 🆕同日（`O-612`）＝パワー0以下のバニッシュも（こちらが先）。行き先を問われたらここで答える。
    if (await answerHostBanishDestination(bs)) return 'interaction';
    if (powerZeroBeforeStack(bs, clientCtx().cardMap, clientCtx().effectsMap, memo.lastBanishedKeyRef)) {
      const before = persist.commitCount();
      await makeRuleChecks(clientCtx(), { loading: false, isCpuBattle: true, memo }).checkAndBanishPowerZero();
      if (persist.commitCount() > before) return 'rule';
    }
    if (await settleLimitBeforeStack(bs)) return 'rule';
    if (await resolveStackOnce(bs)) return 'stack';
    if (await runRuleChecks(bs)) return 'rule';
    if (await processBecameFlags(bs)) return 'rule';
    if (await answerHostLifeCrashReplace(bs)) return 'interaction';
    if (await answerHostLimitExcess(bs)) return 'rule';
    if (await answerHostBanishSubstitute(bs)) return 'interaction';
    if (await runCpuTurn(bs)) return 'cpu';
    return 'idle';
  };

  const run = async (maxSteps = 4000): Promise<{ steps: number; reason: 'finished' | 'idle' | 'cap' }> => {
    for (let i = 0; i < maxSteps; i++) {
      const kind = await step();
      if (kind === 'finished') return { steps: i, reason: 'finished' };
      if (kind === 'idle') return { steps: i, reason: 'idle' };
    }
    return { steps: maxSteps, reason: 'cap' };
  };

  return { persist, row, logs, step, run, lastActor: () => actor, ctxOf: (userId: string) => ctxOf(row(), userId) };
}
