import { pendingSourceEffect } from '../effects/pendingSourceEffect';
import { resumeSourceCtx } from '../effects/abilitySourceOf';
import { InstanceMap } from '../battleUtils';
import { getCardNum } from '../../../engine/execUtils';
import { choiceTextOf } from '../ui/effectSourceInfo';
import { displaySourceOf } from '../effects/abilitySourceOf';
import type { CardData, PendingEffect, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect, SetBaseLevelAction } from '../../../types/effects';
import { buildCpuGrowReserve, withEnaPayRank } from './cpuGrowReserve';
import { planEffectPick, planTargetBonus, resolveCpuTargetSpec, PLAN_WEIGHTS, type CpuDeckPlan } from './cpuDeckPlan';
import { calcFieldPowers } from '../../../engine/effectEngine';
import { DEFAULT_CPU_POLICY, type CpuPolicy } from './cpuPolicy';
import { cpuDeployGain, type CpuMoveCtx } from './cpuMoves';
import { searchCpuMove, withBoard } from './cpuSearch';
import {
  cpuPayForOption, isDeclineOption, pickCpuAllocatePower, pickCpuChoice, pickCpuEmptySigniZone, pickRiseOntoZone, pickCpuLookReorder, pickCpuRearrange,
  pickCpuSearch, pickCpuTargets, pickCpuVirusZone, picksTargetAtRandom, type CpuInteractionCtx,
} from './cpuInteraction';
import { declarationScalingCost } from './cpuDeclarationCost';
import { defenseScoringCtx, isHandPick, pickCpuAcceptByLookahead, pickCpuChoiceByLookahead, pickCpuMultiChoiceByLookahead, pickCpuRearrangeByLookahead, pickCpuResponderChoiceByLookahead, pickCpuOptionalCostByLookahead, pickCpuTargetsByLookahead, pickCpuFieldSearchByLookahead, pickCpuSearchNoneByGoal, type LookaheadCtx } from './cpuLookahead';
import { pickPowerDownTarget } from './cpuPowerDownPlan';
import { cpuAttackWinGoal, cpuWinGoal } from './cpuLethal';
import type { ExecCtx } from '../../../engine/effectExecutor';
import { effectProtectionCtxFields, effectProtectionMaterials, lookingDeckCards } from '../controller/effectProtectionCtx';
import { makeFillDeployCaps } from '../controller/execCtxDeps';

/**
 * 🆕**CPU の対話応答の「宛先」を決める純関数**（§5.7 `S-5d` 第2段・2026-09-19）。
 *
 * ■ **なぜ要るか**＝`cpuInteraction.ts`（何と答えるか）は 2026-09-17 に純関数化したのに、
 *   **「どのハンドラへ渡すか」の振り分けは `BattleScreen` の `useEffect` に残っていた**＝
 *   ヘッドレス（`S-5`）は**CPU の対話に答えられない**（`S-5d` 第1段で「答える7本」は移したので、残りはここだけ）。
 * ■ **ここは振り分けだけ**＝実際に答えるのは人間と同じ7本（`controller/effectInteraction.ts`）。
 *   🔑**待ち時間（`CPU_ACTION_DELAY`）と `setTimeout` は呼び出し側の仕事**＝画面は「人が見て分かる速さ」で遅らせ、
 *   ヘッドレスは**待たずに**同じ結果を使う。ここに時間を持ち込むと自己対戦が実時間に縛られる。
 *
 * ⚠**`null` は「CPU は答えない」**＝①応答者が CPU でない ②空きゾーンが無くて選べない。
 *   どちらも**画面側で何もしない**のが従来挙動（`useEffect` が `return` していた）。
 */
export type CpuInteractionResponse =
  | { kind: 'rearrange'; arrangement: string[] | null }
  | { kind: 'allocate'; alloc: Record<string, number> }
  | { kind: 'virusZone'; zone: number | null }
  | { kind: 'signiZone'; zone: number }
  | { kind: 'zone'; zone: number }
  /** `SELECT_TARGET` / `CHOOSE` / `SEARCH` / `LOOK_AND_REORDER`＝`handleEffectInteraction(selected)` へ。 */
  | { kind: 'effect'; selected: string[]; logs: string[];
      /** 🆕2026-12-01＝`LOOK_AND_REORDER` でトラッシュへ／デッキの一番下へ送る札（画面のモーダルの印と同じ意味）。 */
      reorderTrash?: string[]; reorderBottom?: string[] };

export interface CpuInteractionRespondDeps {
  /** CPU のプレイヤーID（`CPU_PLAYER_ID`）。 */
  cpuPlayerId: string;
  hostId: string;
  hostState: PlayerState;
  guestState: PlayerState;
  /** 画面の props の全カード（⚠場で使う `battleCards` とは別物＝`cardMap` とも別に要る）。 */
  cards: CardData[];
  /** 場のカード表（`battleCardMap`）。 */
  cardMap: Map<string, CardData>;
  /** 付与を含む効果の一覧（`S-1` の「パワー＋効果の強さ」に要る）。 */
  effectsMap: Map<string, CardEffect[]>;
  /** CPU デッキの作戦データ（`S-2`）。 */
  cpuPlan: CpuDeckPlan;
  /** 🆕§5.7 `S-6` 第2段＝この席の CPU のポリシー（省略時は既定＝画面は渡さない）。 */
  policy?: CpuPolicy;
  /** 🆕2026-09-26 `S-36`＝手番のプレイヤー（実効パワーの計算＝「自分のターン中」の【常】に要る）。 */
  activePlayerId?: string;
  /** 🆕`S-36`＝いまのフェイズ（実効パワーの計算に要る）。 */
  turnPhase?: TurnPhase;
  /** 🆕2026-12-19＝いまのターン数（1＝先攻の1ターン目＝アタックフェイズが無い）。 */
  turnCount?: number;
}

export function decideCpuInteractionResponse(
  pe: PendingEffect, d: CpuInteractionRespondDeps,
): CpuInteractionResponse | null {
  const inter = pe.interaction;
  // 🆕§5.6 `C-8`（2026-09-17）＝**何と答えるかは `cpuInteraction.ts` の純関数**（golden で固定）。ここは呼んで実行するだけ。
  //   旧＝この effect に直書きで、選択肢は「押せる先頭」固定（分岐の片側しか踏まない）・対象は完全ランダムだった。
  if ((pe.respondPlayerId ?? pe.sourcePlayerId) !== d.cpuPlayerId) return null;
  const cpuIsHost = d.hostId === d.cpuPlayerId;
  // 🆕2026-09-25＝**この効果に当たるコンボの手の「選び方」**（効果単位＝`pe.effectId` で E1/E2/BURST を区別する）。
  const pick = planEffectPick(d.cpuPlan, pe.sourceCardNum, pe.effectId);
  const pickBonus = (id: string) => (pick?.cards?.includes(getCardNum(id)) ? (d.policy?.planWeights ?? PLAN_WEIGHTS).targetPrefer : 0);
  // 🆕2026-09-26＝実効パワー（engine の `calcFieldPowers`）は**1回だけ・要るときだけ**計算する
  //   （「効果後に正面を上回る」と、使うタイミングの「場のパワー〇以上のシグニが n 体」の両方が引く）。
  let fieldPowersCache: ReadonlyMap<string, number> | undefined;
  const fieldPowers = () => (fieldPowersCache ??= calcFieldPowers(
    cpuIsHost ? d.hostState : d.guestState, cpuIsHost ? d.guestState : d.hostState,
    d.activePlayerId === d.cpuPlayerId, d.effectsMap, d.cardMap, d.turnPhase));
  const cpuCtx: CpuInteractionCtx = {
    cpuState: cpuIsHost ? d.hostState : d.guestState,
    oppState: cpuIsHost ? d.guestState : d.hostState,
    // ⚠instance ID（`#…`）で引く補助関数（支払うエナの選出）があるので InstanceMap を渡す。
    cardMap: new InstanceMap(d.cards.map(c => [c.CardNum, c] as [string, CardData])),
    // §5.7 `S-1`＝「パワー＋効果の強さ」で比べるための効果の一覧（付与を含む）。
    effectsOf: id => d.effectsMap.get(id) ?? [],
    // 🆕2026-09-25＝コンボの手が名指しした札（サーチ・公開から選ぶ先）もここで優先する。
    planBonus: id => pickBonus(id),
    // 🆕§5.7 `S-32`＝対象の狙い方（デッキごと・既定は `strongest`＋加点0＝挙動不変）。
    // 🆕§5.7 `S-32` ②③＝**狙い方はここで解決する**（効果ごと・盤面の条件つきの規則を上から見る）。
    // 🆕2026-09-26 `S-36`＝**相手の札・自分の札で別々の狙い方**。
    targetSpec: resolveCpuTargetSpec(d.cpuPlan, {
      sourceCardNum: pe.sourceCardNum, effectId: pe.effectId, me: cpuIsHost ? d.hostState : d.guestState, opp: cpuIsHost ? d.guestState : d.hostState,
      // 🆕2026-09-26＝使うタイミングの「キーワード能力の枚数」を数える。
      cardMap: d.cardMap,
      fieldPowers,
    }),
    // 🆕`S-36`＝「効果後に正面を上回る」が正面のシグニのパワーを引く（engine の実効パワー・その狙い方のときだけ計算）。
    fieldPowers,
    // 🆕2026-09-25＝属性での指定は削った。コンボの手が名指しした札（その効果の選ぶ先）を優先する。
    targetBonus: id => planTargetBonus(id, d.policy, pick),
    policy: d.policy,
    isCpuTurn: d.activePlayerId === d.cpuPlayerId,
    // 🆕§5.7 `S-29`（2026-09-22）＝**この宣言の帰結のコスト**（「それのレベル１につき〈コスト〉」）を
    //   効果の木から読んで渡す（対話そのものには入っていない）。⚠見つからなければ `undefined`＝挙動不変。
    followUpCost: declarationScalingCost(
      pendingSourceEffect(d.effectsMap, pe),
    ) ?? undefined,
  };
  // 🆕グロウ用エナの予約（ユーザー指示「エナを使ってグロウできなくなることは必ず避ける」）。
  //   🆕2026-09-26＝作戦データの「エナゾーンにある札の扱い」（積極的に払う／温存）も載せる。
  cpuCtx.energyReserve = withEnaPayRank(
    buildCpuGrowReserve({ actor: cpuCtx.cpuState, opponent: cpuCtx.oppState, cardMap: d.cardMap, effectsMap: d.effectsMap, cards: d.cards }),
    d.cpuPlan);
  // REARRANGE_SIGNI は効果オーナーが応答する。
  // 🆕2026-12-01（ユーザー指示⑤）＝CPU の効果なら候補の配置ごとに解決した盤面で比べる（`pickCpuRearrangeByLookahead`）。
  //   🔴旧＝任意なら現状維持・必須なら先頭の2体（アタックの通り道も正面の相性も見ていなかった）。比べられない形は従来どおり。
  if (inter.type === 'REARRANGE_SIGNI') {
    if (pe.sourcePlayerId === d.cpuPlayerId) {
      const cpuTurnR = d.activePlayerId === d.cpuPlayerId;
      const looked = pickCpuRearrangeByLookahead(inter, {
        ownerState: cpuCtx.cpuState, otherState: cpuCtx.oppState, cardMap: d.cardMap, effectsMap: d.effectsMap, logs: [],
        currentPhase: d.turnPhase ?? undefined, isOwnerTurn: cpuTurnR,
        ...resumeSourceCtx(pe), triggeringCardNum: pe.triggeringCardNum,
        storedTargetCards: pe.storedTargetCards,
      } as ExecCtx, {
        cardMap: d.cardMap, effectsOf: id => d.effectsMap.get(id) ?? [], effectsMap: d.effectsMap,
        powersOf: (c, o) => calcFieldPowers(c, o, cpuTurnR, d.effectsMap, d.cardMap, d.turnPhase ?? 'MAIN'),
        turnPhase: d.turnPhase ?? 'MAIN', isCpuTurn: cpuTurnR, policy: d.policy,
      });
      if (looked !== undefined) return { kind: 'rearrange', arrangement: looked };
    }
    return { kind: 'rearrange', arrangement: pickCpuRearrange(inter) };
  }
  // `ALLOCATE_POWER`（§5.3 `O-140`）＝効果オーナーが割り振る（検算は `resumeAllocatePower`）。
  if (inter.type === 'ALLOCATE_POWER') {
    return { kind: 'allocate', alloc: pickCpuAllocatePower(inter, cpuCtx) };
  }
  // SELECT_VIRUS_ZONE / SELECT_ZONE / SELECT_SIGNI_ZONE は効果オーナーが応答する（CPUの効果ならCPUがゾーンを自動選択）
  if (inter.type === 'SELECT_VIRUS_ZONE' || inter.type === 'SELECT_ZONE' || inter.type === 'SELECT_SIGNI_ZONE') {
    const ownerIsHost = pe.sourcePlayerId === d.hostId;
    const tgtIsHost = inter.owner === 'self' ? ownerIsHost : !ownerIsHost;
    const tgtState = tgtIsHost ? d.hostState : d.guestState;
    if (inter.type === 'SELECT_VIRUS_ZONE') {
      // 🆕2026-12-01（ユーザー指示④）＝相手のシグニの価値・落とせるかで選ぶ。
      return { kind: 'virusZone', zone: pickCpuVirusZone(inter, tgtState, { ...cpuCtx, targetIsCpu: tgtIsHost === cpuIsHost, powers: fieldPowers() }) };
    }
    // 🆕2026-12-01（バグ報告 f48fd6f1）＝CPU 自身の場へ出すときは正面の盤面を見て選ぶ（相手の場へ出すときは従来どおり）。
    const tgtIsCpu = tgtIsHost === (d.hostId === d.cpuPlayerId);
    // 🆕2026-12-01（ユーザー指示②）＝相手の場へ出すときも、CPU の盤面を見て選ぶ（`hostile`）。
    const cpuSt = cpuIsHost ? d.hostState : d.guestState;
    const cpuTurnNow = d.activePlayerId === d.cpuPlayerId;
    // 🆕2026-12-04＝【ライズ】の置き先（`riseOnto`）＝候補の中で一番パワーの低いシグニの上（強い札を残す）。
    if (inter.type === 'SELECT_SIGNI_ZONE' && inter.riseOnto) {
      return inter.riseOnto.length ? { kind: 'signiZone', zone: pickRiseOntoZone(inter.riseOnto, tgtState, d.cardMap) } : null;
    }
    const emptyZone = pickCpuEmptySigniZone(tgtState, tgtIsCpu
      ? { state: tgtIsHost ? d.guestState : d.hostState, facingTurn: d.activePlayerId !== undefined && !cpuTurnNow }
      : { state: cpuSt, facingTurn: cpuTurnNow, hostile: true },
    { cardNum: inter.cardNum, cardMap: d.cardMap, policy: cpuCtx.policy }, inter.allowedZones);
    // ⚠**空きが無ければ答えない**（従来も `return` して何もしなかった）。
    if (emptyZone === null) return null;
    return inter.type === 'SELECT_SIGNI_ZONE'
      ? { kind: 'signiZone', zone: emptyZone }
      : { kind: 'zone', zone: emptyZone };
  }
  // 応答者がCPUの場合（respondPlayerId指定、または無指定で効果オーナーがCPU）は自動応答する
  // （CPU所有効果のSELECT_TARGET等はUIに表示されないため、ここで応答しないと固まる）
  let selected: string[] = [];
  const logs: string[] = [];
  const cpuTurn = d.activePlayerId === d.cpuPlayerId;
  // 🔴2026-12-19＝場に出すときの上限（リミット・体数）も渡す（`cpuLookahead.simulateEffect` と同じ）。
  const withDeployCaps = (c: ExecCtx): ExecCtx =>
    ({ ...makeFillDeployCaps({ cardMap: d.cardMap, effectsMap: d.effectsMap })(c), deferEffectSpellUse: undefined });
  // 🆕2026-10-26＝先読みに渡す盤面（CPU が効果の持ち主のときだけ使う）。
  // 🆕2026-12-06（報告 `731eaa1a`）＝先読みの解決にも実戦と同じ保護・耐性を渡す（対話のあとの続きと同じ材料）。
  //   旧＝耐性を持たない ctx で先読みし、「対戦相手のシグニの効果を受けない」シグニも対象にできる前提で答えていた。
  const lookCtx = (): ExecCtx => withDeployCaps(Object.assign({
    ownerState: cpuCtx.cpuState, otherState: cpuCtx.oppState, cardMap: d.cardMap, logs: [],
    currentPhase: d.turnPhase ?? undefined, isOwnerTurn: cpuTurn,
    ...resumeSourceCtx(pe), triggeringCardNum: pe.triggeringCardNum,
    storedTargetCards: pe.storedTargetCards,
  } as ExecCtx, effectProtectionCtxFields(effectProtectionMaterials({
    ownerState: cpuCtx.cpuState, otherState: cpuCtx.oppState, isOwnerTurn: cpuTurn, cardMap: d.cardMap, effectsMap: d.effectsMap,
    turnPhase: d.turnPhase ?? 'MAIN', sourceCardNum: pe.sourceCardNum ?? '', lookingCards: lookingDeckCards(pe),
    effectType: pendingSourceEffect(d.effectsMap, pe)?.effectType ?? 'AUTO',
  }))));
  let goalMemo: LookaheadCtx['goal'], goalDone = false;
  const winGoal = (): LookaheadCtx['goal'] => {
    if (!goalDone) { goalDone = true; goalMemo = d.turnPhase === 'ATTACK_SIGNI' ? cpuAttackWinGoal(moveCtx(), pe.sourceCardNum) : cpuWinGoal(moveCtx()); }   // 先に印＝`moveCtx` が `lookLctx` を呼び直しても回らない
    return goalMemo;
  };
  const baseLctx = (): LookaheadCtx => ({
    cardMap: d.cardMap, effectsOf: id => d.effectsMap.get(id) ?? [], effectsMap: d.effectsMap,
    powersOf: (c, o) => calcFieldPowers(c, o, cpuTurn, d.effectsMap, d.cardMap, d.turnPhase ?? 'MAIN'),
    turnPhase: d.turnPhase ?? 'MAIN', isCpuTurn: cpuTurn, policy: d.policy,
    noAttackPhase: cpuTurn && d.turnCount === 1, energyReserve: cpuCtx.energyReserve,
    // この対話で CPU に見えている札（中身を評価してよい札・`cpuQuietGain.ts`）。
    // 自分のアーツステップの効果は「このターンに勝てるか」も見て選ぶ（`cpuLethal.ts`）。
    goal: cpuTurn && (d.turnPhase === 'ATTACK_ARTS' || d.turnPhase === 'ATTACK_SIGNI') && pe.sourcePlayerId === d.cpuPlayerId ? winGoal() : undefined,
    seenRefs: JSON.stringify([inter, resumeSourceCtx(pe).lastProcessedCards ?? [], pe.storedTargetCards ?? []]),
  });
  // 🆕2027-01-02＝相手のアーツステップで使った CPU の効果は、使うと決めたときと同じ採点で答える（`defenseChoiceSame`）。
  const defending = !cpuTurn && d.turnPhase === 'ATTACK_ARTS_OP' && pe.sourcePlayerId === d.cpuPlayerId && (d.policy ?? DEFAULT_CPU_POLICY).defenseChoiceSame > 0;
  const lookLctx = (): LookaheadCtx => (defending ? defenseScoringCtx(baseLctx()) : baseLctx());
  // 🆕2026-12-19＝自分のメインフェイズの続きを読むための材料（召喚・【起】などの列挙は本番と同じ `cpuMoves`）。
  // 🆕2026-12-28（報告 7e2d30fa）＝グロウフェイズも（このあとメインフェイズがある）。🔴旧＝《コードピルルク・E》の【出】で3枚引けるのに、
  //   「手札が上限を超える」とだけ見て断っていた（場が空で、引いた札をこのあと出せる）。
  const inMyMain = cpuTurn && pe.sourcePlayerId === d.cpuPlayerId
    && (d.turnPhase === 'MAIN' || (d.turnPhase === 'GROW' && (d.policy ?? DEFAULT_CPU_POLICY).growPhaseSearch > 0));
  const inMyTurnMainOrArts = cpuTurn && pe.sourcePlayerId === d.cpuPlayerId && (d.turnPhase === 'MAIN' || d.turnPhase === 'ATTACK_ARTS');
  const moveCtx = (): CpuMoveCtx => ({
    actor: cpuCtx.cpuState, opponent: cpuCtx.oppState, allCards: d.cards, battleCards: [...new Set(d.cardMap.values())],
    cardMap: d.cardMap, effectsMap: d.effectsMap, lookahead: lookLctx(), policy: d.policy, plan: d.cpuPlan,
    reserveFor: s => withEnaPayRank(
      buildCpuGrowReserve({ actor: s, opponent: cpuCtx.oppState, cardMap: d.cardMap, effectsMap: d.effectsMap, cards: d.cards }), d.cpuPlan),
  });
  /** 自分のメインフェイズの続きを浅く探索した点。 */
  const searchOn = (c: PlayerState, o: PlayerState): number =>
    searchCpuMove(withBoard(moveCtx(), c, o), 'MAIN', { width: 2, depth: 2, pendingSpell: false }).score;
  /** 次の自分のメインフェイズだと思って読んだ点（いまの手札とエナのまま＝候補どうしを比べるためだけに使う）。 */
  const searchNextMain = (c: PlayerState, o: PlayerState): number => {
    const m = moveCtx();
    return searchCpuMove(withBoard({ ...m, lookahead: { ...m.lookahead, turnPhase: 'MAIN', isCpuTurn: true, noAttackPhase: false, goal: undefined } }, c, o),
      'MAIN', { width: 2, depth: 2, pendingSpell: false }).score;
  };
  if (inter.type === 'SELECT_TARGET') {
    selected = pickCpuTargets(inter, cpuCtx);
    // 🆕2026-12-30（`O-624`）＝基本レベルを変える効果も、下げたシグニを続きの【起】・スペルで取れるか・リミットが空くかを読む。
    //   「次のあなたのターンのターン終了時まで」（`WXK07-032`）は、自分のメインフェイズの外でも次のメインフェイズとして読む。
    const setsBaseLevel = inter.thenAction?.type === 'SET_BASE_LEVEL' && (d.policy ?? DEFAULT_CPU_POLICY).neutralTarget > 0;
    const levelLasts = setsBaseLevel && !inMyMain && (inter.thenAction as SetBaseLevelAction).until === 'UNTIL_NEXT_OWN_TURN_END';
    // 🆕2026-10-26＝**候補ごとに効果を解決した盤面で比べ、従来の選び方より良ければ差し替える**（`targetLookahead`）。
    //   ⚠CPU の効果のときだけ（相手の効果で CPU が選ぶ形は、効果の持ち主の目線で解決するので採点が逆になる）。
    const looked = pe.sourcePlayerId === d.cpuPlayerId && !('opponentResponds' in inter && inter.opponentResponds)
      ? pickCpuTargetsByLookahead(inter, lookCtx(), lookLctx(), selected,
        // 🆕2026-12-27（報告 bf6fe6ff）＝レベルを変える効果は、リミットの空きで次のシグニが出せるかまで読む（`levelTargetSearch`）。
        inMyMain && (d.policy ?? DEFAULT_CPU_POLICY).levelTargetSearch > 0 && (inter.thenAction?.type === 'LEVEL_MODIFY' || setsBaseLevel)
          || d.turnPhase === 'GROW' && inMyMain
          // 🆕2026-12-28（報告 dce8a5bd）＝手札から1枚選ぶ（捨てる・場に出してもよい）は、このあとの配置まで読む（`handPickSearch`）。
          || inMyMain && isHandPick(inter, cpuCtx.cpuState, d.policy) ? searchOn : levelLasts ? searchNextMain : undefined)
      : null;
    // ⚠先読みで選んだことはログに出さない（2026-12-01 ユーザー指示＝対戦ログに流す必要はない）。
    if (looked) selected = looked;
    // 🆕2026-12-29（報告 e9fee14a）＝パワーマイナスは、このターンに残っているぶんと合わせて倒せる数が増える相手へ（`cpuPowerDownPlan.ts`）。
    if (inMyTurnMainOrArts && inter.count === 1 && selected.length === 1) {
      const planned = pickPowerDownTarget(moveCtx(), d.turnPhase === 'ATTACK_ARTS' ? 'ATTACK_ARTS' : 'MAIN', inter.candidates, inter.thenAction, selected[0]);
      if (planned) selected = [planned];
    }
    // 🆕🔴§5.7 `S-22`（2026-09-21）＝**効果の意味も置き場も読めず乱数で決めた対象選択**の回数＝**0 が正**
    //   （`census:play` の規則 `targetRandom`）。🔑**この失敗はどの計器にも映っていなかった**＝
    //   盤面も勝敗も静かに悪くなるだけで、golden も smoke も緑のまま通る。
    //   ⚠**選ぶ余地が無い形（候補 ≦ 必要数）は数えない**＝どう選んでも同じ。⚠文言は `playCensus.ts` の契約。
    // 🔴2026-12-27＝先読みで選べたとき（`looked`）は乱数ではない＝数えない。
    if (!looked && inter.candidates.length > (typeof inter.count === 'number' ? inter.count : 1)
      && picksTargetAtRandom(inter, cpuCtx)) {
      logs.push(`[CPU] 対象を乱数で選んだ: ${(inter.thenAction as { type?: string } | undefined)?.type ?? '?'}/${inter.targetScope}`);
    }
  } else if (inter.type === 'CHOOSE') {
    // 🆕2026-09-27（ユーザー指摘「WDA3 のディノスを CPU が弱く使っている」）＝**「AかB」は各肢を解決した盤面で比べる**
    //   （`cpuLookahead.pickCpuChoiceByLookahead`）。比べられない形（断る肢・支払い・複数選択・相手が選ぶ・CPU の効果でない）は従来の選び方。
    //   🔴旧＝押せる肢から**乱数**＝ディノスの【出】で、公開できるのに半分は自分をトラッシュしていた。
    // 🆕2026-12-01（ユーザー指示③）＝相手の効果で CPU が選ぶ「AかB」も先読みで比べる（効果の持ち主＝相手の目線で解決し、CPU の目線で採点）。
    const responderCtx = (): ExecCtx => ({ ...lookCtx(), ownerState: cpuCtx.oppState, otherState: cpuCtx.cpuState, isOwnerTurn: !cpuTurn } as ExecCtx);
    const looked = pe.sourcePlayerId === d.cpuPlayerId ? pickCpuChoiceByLookahead(inter, lookCtx(), lookLctx())
      : pickCpuResponderChoiceByLookahead(inter, responderCtx(), lookLctx());
    // 🆕2026-10-26＝「４つから２つまで選ぶ」も組み合わせを先読みで比べる（`multiChoiceLookahead`）。
    const lookedMulti = !looked && inter.multiSelect && pe.sourcePlayerId === d.cpuPlayerId
      ? pickCpuMultiChoiceByLookahead(inter, lookCtx(), lookLctx()) : null;
    // 🆕2026-12-28（報告 575a8608）＝「してもよい」の する側が2つ以上あるなら、どれをするかを先読みで決める（する／しないは下で比べる）。
    const accepted = !looked && !lookedMulti && pe.sourcePlayerId === d.cpuPlayerId ? pickCpuAcceptByLookahead(inter, lookCtx(), lookLctx()) : null;
    // 支払いのある肢は、払うエナも付けて答える。
    const withPay = (id: string): string[] => { const o = inter.options.find(x => x.id === id); return (o && cpuPayForOption(o, cpuCtx)) ?? [id]; };
    selected = looked ? withPay(looked) : lookedMulti ?? (accepted ? withPay(accepted) : pickCpuChoice(inter, cpuCtx));
    // 🆕2026-10-26＝任意のコストは払った盤面と断った盤面を比べ、断るほうが高ければ断る（`optionalCostLookahead`）。
    const declined = !looked && !lookedMulti && pe.sourcePlayerId === d.cpuPlayerId
      ? pickCpuOptionalCostByLookahead(inter, selected, lookCtx(), {
        ...lookLctx(),
        // 🆕2026-12-19（報告 9787360a）＝メインフェイズなら続きを浅く探索して比べる（`optionalCostSearch`）。
        ...(inMyMain && (d.policy ?? DEFAULT_CPU_POLICY).optionalCostSearch > 0 ? {
          extend: searchOn,
        } : {}),
      }) : null;
    if (declined) selected = [declined];
    // 🆕2026-12-28（報告 cc3bf478）＝ログの選択肢も、選択画面と同じ「①〜の文」で出す（旧＝「選択肢2」のままの効果が混ざっていた）。
    const src = displaySourceOf(pe);
    const labelOf = (o: { label: string; action?: { type: string } }) => choiceTextOf(o, src, inter.options.length, d.cardMap).trim();
    if (selected.length > 1 && inter.multiSelect) {
      logs.push(`[CPU] 選択: ${selected.map(id => { const o = inter.options.find(x => x.id === id); return o ? labelOf(o) : id; }).join('／')}`);
    }
    const chosen = inter.options.find(o => o.id === selected[0]);
    // §5.6 `C-3` の計器が「分岐の両側を踏んだか」を数えるための行（文言は playCensus.ts の anchor）。
    // ⚠先読みで選んだかはログに出さない（2026-12-01 ユーザー指示）。
    if (chosen && !(selected.length > 1 && inter.multiSelect)) logs.push(`[CPU] 選択: ${labelOf(chosen)}${isDeclineOption(chosen) ? '（断る）' : ''}`);
  } else if (inter.type === 'SEARCH') {
    if (inMyMain && (d.policy ?? DEFAULT_CPU_POLICY).searchDeployNow > 0) cpuCtx.deployGain = id => cpuDeployGain(moveCtx(), id);
    selected = pickCpuSearch(inter, cpuCtx);
    // 🆕2026-12-28（報告 aa252225）＝アタックフェイズ・相手のターンに場へ出す1体は、出した盤面で比べる（`fieldSearchLookahead`）。
    if (pe.sourcePlayerId === d.cpuPlayerId) selected = pickCpuFieldSearchByLookahead(inter, lookCtx(), lookLctx(), selected) ?? pickCpuSearchNoneByGoal(inter, selected, lookCtx(), lookLctx()) ?? selected;
  } else if (inter.type === 'LOOK_AND_REORDER') {
    // 🆕2026-12-01＝見た順のまま戻すのをやめ、良い札を上へ・要らない札をトラッシュ／下へ（`pickCpuLookReorder`）。
    //   戻す先の向き（`destOwner`）は効果の持ち主から見た向き＝CPU の置き場かどうかをここで解決する。
    const destIsCpu = (inter.destOwner === 'self') === (pe.sourcePlayerId === d.cpuPlayerId);
    const r = pickCpuLookReorder(inter, cpuCtx, destIsCpu);
    return { kind: 'effect', selected: r.order, logs, reorderTrash: r.trash, reorderBottom: r.bottom };
  }
  return { kind: 'effect', selected, logs };
}
