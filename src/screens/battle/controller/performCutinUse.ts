import { withCostDiscardTriggers } from '../costDiscardTriggers';
import { withCostBoardTriggers } from '../costBoardTriggers';
import { abilitySourcePatch, lingeringSourceOf } from '../abilitySourceOf';
import type { BattleStateRow, EffectStack, PendingEffect, PlayerState, StackEntry } from '../../../types';
import { applyContinuousBaseLevelOverride, applyDeclaredZoneClassOverride, calcFieldPowers, collectAllColorSigniForField, collectDeckTrashLevel1Nums, collectFieldSigniExtraColors, collectOppTurnArtsCostReductions } from '../../../engine/effectEngine';
import { applyRefreshOnDone, executeEffect, getCardNum, cardOf, type ExecCtx } from '../../../engine/effectExecutor';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { applyExceedCostUsed, collectExceedCostTriggers, exceedPaidCardsOf } from '../exceedCostTriggers';
import { collectAbilityActivatedTriggers as pureCollectAbilityActivatedTriggers, collectCoinPaidTriggers as pureCollectCoinPaidTriggers } from '../../../engine/triggerCollect';
import { resolvePendingExiles, pendingRespondsOpponent } from '../../../engine/execUtils';
import { collectResolvedEffectTriggers } from './stackResolve';
import { makeBoardDiffCollector } from './boardDiffTriggers';
import { artsUseCollectedPatch, collectArtsUseForResolution, collectOppArtsUseForResolution, oppArtsAffectedSoFar } from './artsUseTriggers';
import { applyForcedTurnEnd, closeSpellCheckZone } from '../turnScopedState';
import { encoreCostOf, handDiscardHistoryRecord, paidEnergyColorsOf, parseGrowCost, remainingNextArtsReductions } from '../costs';
import { encorePayable, payEncoreZones } from '../encoreCost';
import { planEnergyPayment, type EnergyPayEntry } from '../energyPaySource';
import { payUnderSelfTrash } from '../underAnySigniCost';
import { removeKeyToLrigTrash } from '../keyZone';
import { recordActivatedUsage } from '../cutinCandidates';
import { markActivation } from '../activationGlow';
import { finalizeUsedCardPlacement } from '../spellPlacement';
import { holdUsingCard } from '../../../engine/usingCards';
import { isCraftNum } from '../../../engine/resonaZone';
import { effectiveCoinCost } from '../lrigActivateGate';
import { coinLedger } from '../../../engine/coinAbilityNegation';
import { completePieceCutinResponseAfterEffects } from '../pieceCutinCommit';
import { canUseArtsCondition, isPieceCardType } from '../battleUtils';
import { type PlayerStateKey, reduceBattle } from './battleController';
import { makeFillDeployCaps, makeTrigCtx } from './execCtxDeps';
import { ensureSpellUseTriggers } from './spellUse';
import { effectProtectionCtxFields, effectProtectionMaterials } from './effectProtectionCtx';
import type { PerformCtx } from './performCtx';
import type { CutinCandidate } from '../modals/types';

/**
 * 🆕**カットインの使用**（§5.6 `C-10` 第2段・2026-09-22）＝`BattleScreen.handleCutinUse`（242行）を
 * **逐語で移設**し、**応答者（actor）をパラメータ化**した（`performArts` / `performLrigActivated` と同じやり方＝DESIGN §4）。
 *
 * 🔴**なぜ要るか**＝旧は画面の「自分」（＝人間）で閉じており、**CPU はカットイン窓で常にパスするしかなかった**。
 *   📏母集団＝カットインできる札 **61カード**／**ユーザー作27デッキ中 7デッキ**（`WD13`・`ケトッシー軸` を含む）。
 *
 * ⚠**可否の判定はここに書かない**＝候補は `collectCutinCandidates`（人間の画面も CPU も同じ関数）。
 * ⚠**`ui` は画面だけが持つもの**（窓を閉じる・ピース応答の続き・最新行の取得）＝CPU は最小の実装を渡す。
 */
export interface PerformCutinUseUi {
  /** カットイン窓を閉じる（CPU は no-op）。 */
  closeCutin: () => void;
  /** 画面の操作ロック（実行中なら何もしない）。 */
  loading: boolean;
  /** 効果をスタックへ積む（画面の `queueCardEffects`）。 */
  queueCardEffects: (
    cardNum: string, types: readonly string[], timings: readonly string[],
    myState: PlayerState, opState: PlayerState,
  ) => Promise<void>;
  /** 最新の盤面行を取り直す（ピース応答窓だけが使う）。 */
  fetchLatest: () => Promise<{ data: BattleStateRow | null; error: { message: string } | null }>;
}

export interface PerformCutinUseActor {
  /** 応答する側（カットインを使う側）。 */
  actor: PlayerState;
  /** スペル／ピースを使った側。 */
  opponent: PlayerState;
  actorId: string;
  actorIsHost: boolean;
  /** 応答者のターンか（`canUseArtsCondition` に渡す）。 */
  isActorTurn: boolean;
  /** `buildEnergyPayPool(actor, ...)` の結果。 */
  energyPayPool: EnergyPayEntry[];
  enaAllMulti: boolean;
  enaMultiStripped: import('../../../engine/enaMulti').EnaMultiStrip;
}

/** ON_COIN_PAID の収集（画面の同名クロージャと同じ＝`trigCtx` を通す）。 */
const collectCoinPaidTriggersFor = (
  ctx: PerformCtx, payerId: string, afterPayerState: PlayerState, afterOpState: PlayerState,
): { entries: StackEntry[]; usedIds: string[] } =>
  pureCollectCoinPaidTriggers(ctx.trigCtx(), payerId, afterPayerState, afterOpState);

/** ON_COIN_PAID の usedIds（《ターン1回/2回》消化）を payer 状態の actions_done へ書き戻す。 */
const applyCoinPaidUsed = (st: PlayerState, coin: { usedIds: string[] }): PlayerState =>
  coin.usedIds.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...coin.usedIds] } : st;

export const performCutinUse = async (
  candidate: CutinCandidate,
  costIndices: Set<number>,
  underTrashKeys: Set<string> = new Set(),
  betCoins = 0,
  /** `exceed` コストで選んだルリグの下のカード（画面の `selectedCutinExceed`）。 */
  exceedIndices: Set<number> = new Set(),
  p: PerformCutinUseActor = null as never,
  ctx: PerformCtx = null as never,
  ui: PerformCutinUseUi = null as never,
  /** 🆕2026-12-15＝【アンコール】を宣言したか（ルリグデッキのアーツだけ）。エナは `costIndices` に含めて選ぶ。 */
  encore = false,
  /** アンコールで置くキー（場にキーが2枚以上あるとき画面で選ぶ）。 */
  encoreKeyId?: string,
) => {
  const fillDeployCaps = makeFillDeployCaps({ cardMap: ctx.cardMap, effectsMap: ctx.effectsMap });
    if (!ctx.bs.pending_spell || ui.loading) return;
    // 🆕`O-602`＝効果で使ったスペルの「使用したとき」を、打ち消す前に集める（応答者側の《ターン1回》の記録は支払う盤面にも写す）。
    ctx = ensureSpellUseTriggers(ctx);
    if (!ctx.bs.pending_spell) return;
    {
      const recorded = (p.actorIsHost ? ctx.bs.host_state : ctx.bs.guest_state).actions_done;
      if ((recorded?.length ?? 0) > (p.actor.actions_done?.length ?? 0)) p = { ...p, actor: { ...p.actor, actions_done: recorded } };
    }
    if (candidate.kind !== 'effect') return;
    if (!canUseArtsCondition(
      [candidate.effect], p.actor, p.opponent, ctx.cardMap, candidate.instanceId, ctx.bs.turn_phase, p.isActorTurn, ctx.effectivePowers)) return;
    ctx.io.setLoading(true);
    ui.closeCutin();
    try {
      const { card: cutinCard, instanceId: cutinInstanceId, source, handIdx } = candidate;
      // §6.4 O-10（続き518）＝ピース応答窓での使用。スペル打ち消しとは処理が別なので先に分岐する。
      // 🔑**ここでは窓を閉じない**＝カットインしたピースの効果を解決し、`cutin_response_complete` を立てて
      //   既存の「応答完了→元の処理を継続」useEffect に `resolvePendingPiece` を呼ばせる
      //   （選択肢②を選んだときは元のピースがそのまま解決する＝原文どおり）。
      if (ctx.bs.pending_spell.kind === 'piece') {
        const piecePay = planEnergyPayment(p.actor, p.energyPayPool, costIndices);
        const lrigIdxPC = p.actor.lrig_deck.findIndex(id => id === cutinInstanceId);
        const newLrigDeckPC = lrigIdxPC === -1 ? p.actor.lrig_deck
          : [...p.actor.lrig_deck.slice(0, lrigIdxPC), ...p.actor.lrig_deck.slice(lrigIdxPC + 1)];
        const [paidPC] = holdUsingCard(piecePay.applyTo({
          ...p.actor,
          lrig_deck: newLrigDeckPC,
          lrig_trash: [...p.actor.lrig_trash, cutinInstanceId],
          trash: [...p.actor.trash, ...piecePay.paidNums],
        }), p.opponent, cutinInstanceId, { craft: isCraftNum(cutinInstanceId, ctx.cardMap) });
        ctx.io.appendLogs([`[カットイン] ${cutinCard.CardName}を使用`]);
        const stateKeyPC: PlayerStateKey = p.actorIsHost ? 'host_state' : 'guest_state';
        const completed = await completePieceCutinResponseAfterEffects<BattleStateRow>({
          // 支払いは先に確定するが、この時点では応答完了を公開しない。
          commitPayment: async () => {
            await ctx.io.commit(reduceBattle(ctx.bs, {
              type: 'WRITE_STATE', myKey: stateKeyPC, myState: paidPC,
            }));
          },
          queueEffects: async () => {
            await ui.queueCardEffects(cutinInstanceId, ['ACTIVATED'], ['MAIN', 'ATTACK', 'SPELL_CUTIN'], paidPC, p.opponent);
          },
          // commit の完了と Realtime の React state 反映は別タイミングなので、古い closure の ctx.bs を使わない。
          fetchLatest: async () => {
            const { data, error } = await ui.fetchLatest();
            if (error) console.error('[handleCutinUse piece] 最新盤面の取得エラー:', error.message);
            return data;
          },
          markComplete: async latest => {
            const latestMyState = stateKeyPC === 'host_state' ? latest.host_state : latest.guest_state;
            await ctx.io.commit(reduceBattle(latest, {
              type: 'WRITE_STATE', myKey: stateKeyPC, myState: latestMyState,
              markCutinResponseComplete: true,
            }));
          },
        });
        if (!completed) console.error('[handleCutinUse piece] 応答完了フラグを書き込めませんでした');
        return;
      }
      const { caster_id, card_num, from_lrig_deck, effect_use } = ctx.bs.pending_spell;
      const casterIsHost = caster_id === ctx.bs.host_id;
      const casterState = casterIsHost ? ctx.bs.host_state : ctx.bs.guest_state;
      // スペルを処理（打ち消し）: フェゾーネマジック等はゲームから除外（`finalizeUsedCardPlacement`）、通常スペルはトラッシュへ
      // 🔴2026-12-16＝「対戦相手の効果によって打ち消されない」（WX04-008＝`next_spell_uncounterable`）なら打ち消さない
      //   （候補側 `collectCutinCandidates` も `countersSpell:false` にしているが、CPU・古い候補の経路でも必ず効くようにここでも見る）。
      const spellUncounterable = !!casterState.next_spell_uncounterable;
      const shouldCounterSpell = !spellUncounterable && (candidate.countersSpell ?? true);
      // 🆕§5.3 `O-582`＝効果で使ったスペルを打ち消したら**持ち主の置き場**へ（公式FAQ `WX07-014`＝最初に使用した側のトラッシュ）。
      //   持ち主が応答者（＝相手のスペルを使っていた）ならこの下の `cutinPaid` 側へ置く（`effectUseCounteredToResponder`）。
      const putEffectUse = (st: PlayerState): PlayerState => effect_use?.exile
        ? { ...st, excluded: [...(st.excluded ?? []), card_num] }
        : { ...st, trash: [...st.trash, card_num] };
      const effectUseCounteredToResponder = shouldCounterSpell && effect_use?.owner === 'other';
      let newCasterState: PlayerState = shouldCounterSpell && effect_use
        ? (effect_use.owner === 'other' ? casterState : putEffectUse(casterState))
        : shouldCounterSpell
        ? (from_lrig_deck
        ? finalizeUsedCardPlacement(casterState, card_num, 'lrig_trash', ctx.cardMap)
        : { ...casterState, trash: [...casterState.trash, card_num] })
        : casterState;
      // 🆕`O-602`＝打ち消したスペルの使用時の宣言（モード・対象）は使わない。
      // 🔴2026-12-25＝打ち消したスペルはチェックゾーンも離れる。
      if (shouldCounterSpell) newCasterState = { ...closeSpellCheckZone(newCasterState), declared_spell_targets: undefined, declared_mode_targets: undefined, declared_modes: undefined };
      // 🆕2026-12-04＝打ち消しが選択肢の中にだけある効果＝**打ち消しの肢を選んだときだけ**打ち消す。
      //   スペルを使った側に「打ち消せるスペル」の印を置き、`COUNTER_SPELL` がそれを見て置き場へ移す（`cutinPass` は解決しない）。
      if (candidate.kind === 'effect' && candidate.counterInChoice && !shouldCounterSpell && !spellUncounterable) {
        const csCard = cardOf(ctx.cardMap, card_num);
        newCasterState = { ...newCasterState, counterable_spell_this_turn: {
          cardNum: card_num,
          costTotal: parseGrowCost(csCard?.Cost ?? '').reduce((s, c) => s + c.count, 0),
          place: effect_use ? (effect_use.exile ? 'excluded' : effect_use.owner === 'other' ? 'responder_trash' : 'trash')
            : from_lrig_deck ? (isCraftNum(card_num, ctx.cardMap) ? 'excluded' : 'lrig_trash') : 'trash',
        } };
      }
      // コスト支払い（エナ支払い元は funnel 1本＝§6.4）。
      // ⚠この経路だけ `underSelfTrash`（シグニの下からのコスト）と同居しうる。両者が**同じスタック**を
      //   触ると index がずれるので、`UNDER_CARD_AS_ENERGY_COST` と `underSelfTrash` を同じカードが
      //   持たないことを goldenTest でロックしてある（現状 0件）。
      const cutinPay = planEnergyPayment(p.actor, p.energyPayPool, costIndices);
      const paidNums = cutinPay.paidNums;
      let cutinPaid: PlayerState;
      /** 手札から捨てて使ったこのカード（「手札からトラッシュに置かれたとき」ほかの誘発元）。 */
      let discardedSelf: string | null = null;
      // 🆕§5.3 `O-586`（2026-12-04）＝`PR-433` で借りた**相手のルリグトラッシュのアーツ**。持ち主は相手（＝スペルを使った側）
      //   ＝使ったら相手のルリグトラッシュの一番上へ（公式FAQ①）・自分のルリグデッキ／ルリグトラッシュは動かさない・許可は消す。
      const borrowedCutin = candidate.borrowedFromOppLrigTrash === true && newCasterState.lrig_trash.includes(cutinInstanceId);
      // 🆕2026-12-15＝この窓でも【アンコール】を宣言できる（`performArts` と同じ支払い＝`encoreCost.ts`）。
      //   🔴旧＝宣言する口が無く、スペルカットインで使うアンコール持ち（`WX13-015` ほか8枚）は必ずルリグトラッシュへ行っていた。
      const encSpecC = encore && source === 'lrig_deck' ? encoreCostOf(cutinCard.CardNum, ctx.effectsMap) : null;
      if (encSpecC && !encorePayable(p.actor, encSpecC, ctx.cardMap, betCoins)) return;
      const encCoinC = encSpecC?.coins ?? 0;
      if (borrowedCutin) {
        newCasterState = { ...newCasterState, lrig_trash: [...newCasterState.lrig_trash.filter(id => id !== cutinInstanceId), ...(encSpecC ? [] : [cutinInstanceId])],
          ...(encSpecC ? { lrig_deck: [cutinInstanceId, ...newCasterState.lrig_deck] } : {}) };
      }
      if (source === 'lrig_deck') {
        // ルリグデッキから使用: デッキから取り出してルリグトラッシュへ
        const lrigIdx = borrowedCutin ? -1 : p.actor.lrig_deck.findIndex(id => getCardNum(id) === cutinCard.CardNum);
        const actualId = lrigIdx >= 0 ? p.actor.lrig_deck[lrigIdx] : cutinCard.CardNum;
        const newLrigDeck = lrigIdx === -1 ? p.actor.lrig_deck
          : [...p.actor.lrig_deck.slice(0, lrigIdx), ...p.actor.lrig_deck.slice(lrigIdx + 1)];
        cutinPaid = cutinPay.applyTo({
          ...p.actor,
          lrig_deck: encSpecC && !borrowedCutin ? [actualId, ...newLrigDeck] : newLrigDeck,
          lrig_trash: borrowedCutin || encSpecC ? p.actor.lrig_trash : [...p.actor.lrig_trash, actualId],
          ...(borrowedCutin ? { opp_lrig_arts_usable_this_turn: (p.actor.opp_lrig_arts_usable_this_turn ?? []).filter(e => e.cardNum !== cutinInstanceId) } : {}),
          trash: [...p.actor.trash, ...paidNums],
          // 🆕2026-12-13＝**ピース（`WXDi-P02-006`）はアーツではない**＝アーツの使用記録（回数・名前・色・【チェイン】の消費）を積まない。
          //   🔴旧＝スペルカットインで使ったピースを「アーツを使用した」と数えていた（`WXK07-001` の「一度しかアーツを使用できない」や
          //   「このターンにアーツを使用していた場合」に入る）。ピースの記録は `performKeyPiece` と同じ `turn_pieces_used_names`。
          ...(isPieceCardType(cutinCard.Type)
            ? { turn_pieces_used_names: [...(p.actor.turn_pieces_used_names ?? []), cutinCard.CardName],
              game_pieces_used_nums: [...(p.actor.game_pieces_used_nums ?? []), cutinCard.CardNum] }
            : {
              turn_arts_used: true,
              turn_arts_used_names: [...(p.actor.turn_arts_used_names ?? []), cutinCard.CardName],
              turn_arts_used_colors: [...(p.actor.turn_arts_used_colors ?? []), ...((cutinCard.Color || '').match(/白|赤|青|緑|黒|無色/g) ?? [])],
              // 🔴2026-12-04＝通常のアーツ使用（`performArts`）と同じ記録。旧＝カットイン窓だけ書いていなかった＝
              //   ①「1ターンに1回」（`ARTS_LIMIT_1`）・「このターンにアーツを使用していた場合」が数えない
              //   ②支払ったエナの色で選ぶ効果（`colorMatchesCostTrashed`）が前の別の支払いを読む
              //   ③相手ターンの軽減（`WXK03-071-E1`「〜減り、この能力を失う」）がカットイン画面のコストに入るのに失効しない＝何度でも軽減。
              actions_done: [...(p.actor.actions_done ?? []), 'USE_ARTS'],
              // 🆕2026-12-04＝【チェイン】の予約は次に使うアーツで消費する（カットインで使ったアーツも「次のアーツ」・公式FAQ WX14-005）。
              next_arts_cost_reduction: remainingNextArtsReductions(p.actor.next_arts_cost_reduction, cutinCard.Color),
              // 「対戦相手のターンにアーツを使用する場合…この能力を失う」もアーツを使ったときだけ。
              ...cutinOppTurnArtsReductionLost(p.actor, casterState, ctx.bs.active_user_id === p.actorId, ctx.cardMap, ctx.effectsMap),
            }),
          last_cost_trashed_cards: [...paidNums],
        });
      } else if (source === 'hand') {
        // 手札から自分を捨てる（discardSelfFromHand）
        const idx = handIdx ?? p.actor.hand.indexOf(cutinInstanceId);
        // 🔴2026-12-23（公式FAQ `WX17-031`）＝旧はトラッシュに個体番号の無いカードを置き、捨てた記録も誘発も無かった。
        discardedSelf = cutinInstanceId;
        const newHand = idx >= 0
          ? [...p.actor.hand.slice(0, idx), ...p.actor.hand.slice(idx + 1)]
          : p.actor.hand;
        cutinPaid = cutinPay.applyTo({
          ...p.actor,
          hand: newHand,
          trash: [...p.actor.trash, cutinInstanceId, ...paidNums],
          ...handDiscardHistoryRecord(p.actor, [cutinInstanceId]),
        });
      } else {
        // lrig_field / signi_field: エナコスト + エクシードコスト（選択カードをlrig_trashへ）
        const exceedCostH = candidate.effect.cost?.exceed ?? 0;
        const exceedPoolH = [
          ...p.actor.field.lrig.slice(0, -1),
          ...(p.actor.field.assist_lrig_l?.slice(0, -1) ?? []),
          ...(p.actor.field.assist_lrig_r?.slice(0, -1) ?? []),
        ];
        const exceedCards = exceedCostH > 0
          ? new Set([...exceedIndices].map(i => exceedPoolH[i]).filter(Boolean))
          : new Set<string>();
        cutinPaid = cutinPay.applyTo({
          ...p.actor,
          trash: [...p.actor.trash, ...paidNums],
          lrig_trash: [...p.actor.lrig_trash, ...exceedCards],
          field: {
            ...p.actor.field,
            lrig: p.actor.field.lrig.filter(id => !exceedCards.has(id)),
            assist_lrig_l: p.actor.field.assist_lrig_l?.filter(id => !exceedCards.has(id)),
            assist_lrig_r: p.actor.field.assist_lrig_r?.filter(id => !exceedCards.has(id)),
          },
        });
        // 🆕2026-12-12＝「このキーを場からルリグトラッシュに置く」（`PR-K046-E2`・スペルカットイン）と《ターン１回／２回》《ゲーム１回》
        //   （`WX22-008-E2`）。旧＝この窓だけどちらも払わず・記録せず＝キーが場に残って何度でも、ターン２回の打ち消しも無制限に使えた
        //   （キーの【起】は `performKeyActivated`、ルリグの【起】は `performLrigActivated` が払っている）。
        if (candidate.effect.cost?.trash_key) {
          const keyRemoval = removeKeyToLrigTrash(cutinPaid.field, cutinPaid.lrig_trash, cutinInstanceId);
          if (!keyRemoval.removed) return;
          cutinPaid = { ...cutinPaid, field: keyRemoval.field, lrig_trash: keyRemoval.lrigTrash };
        }
        cutinPaid = recordActivatedUsage(cutinPaid, candidate.effect);
        if (source === 'signi_field' && candidate.effect.cost?.underSelfTrash) {
          const zoneIdx = candidate.zoneIdx ?? cutinPaid.field.signi.findIndex(stack => stack?.at(-1) === cutinInstanceId);
          const underPaid = payUnderSelfTrash(
            cutinPaid, zoneIdx, underTrashKeys, candidate.effect.cost.underSelfTrash.count, ctx.cardMap,
            candidate.effect.cost.underSelfTrash.filter, candidate.effect.cost.underSelfTrash.selectionConstraint,
          );
          if (!underPaid) return;
          cutinPaid = {
            ...underPaid.state,
            last_cost_trashed_cards: [...paidNums, ...underPaid.moved],
          };
        }
      }
      if (encSpecC) {
        const encPaid = payEncoreZones(cutinPaid, encSpecC, ctx.cardMap, undefined, encoreKeyId);
        if (!encPaid) return;
        cutinPaid = encPaid.state;
        if (encPaid.logs.length > 0) ctx.io.appendLogs(encPaid.logs);
        ctx.io.appendLogs([`アンコール：${cutinCard.CardName}を${borrowedCutin ? '持ち主の' : ''}ルリグデッキに戻す`]);
      }
      // §5.3 `O-117`＝**カットイン窓の支払いもエナの色を記録する**。
      // 🔴**実機（`b21end5colors`）で捕まえた片肺**＝`performArts`（通常のアーツ使用）にだけ記録を足したところ、
      //   カットイン窓は**別の支払いサイト**なので `WX05-016` が 5色払っても条件不成立のままだった。
      //   `WX05-016` は **Timing がスペルカットインだけ**＝**この経路が本番**である。
      // ⚠3つの source 分岐（lrig_deck / hand / lrig_field・signi_field）の**後**で1回だけ当てる
      //   （分岐ごとに書くと必ずどれかが漏れる）。式は `paidEnergyColorsOf` の1本。
      cutinPaid = {
        ...cutinPaid,
        last_paid_energy_colors: paidEnergyColorsOf(
          paidNums, ctx.cards, p.actor.keyword_grants, p.enaAllMulti, p.enaMultiStripped, ctx.cardMap),
      };
      // ベット宣言（タスク12(lxxxiv)）: カットイン窓でもアーツ経路と同じくコインを支払える。
      // UI 側でガード済みだが所持枚数を超えないよう丸め、is_betting_this_effect は
      // 非宣言時に明示クリアする（前回ベットの持ち越し防止＝executeArts / castSpell と同型）。
      const betCost = Math.min(Math.max(0, betCoins), p.actor.coins);
      // 🆕2026-12-12＝【起】の《コインアイコン》（`WXEX1-12-E3`「《スペルカットインアイコン》《コインアイコン》：…打ち消す」）。
      //   旧＝候補から外していた（一度も使えなかった）。支払いと台帳は `performLrigActivated` と同じ。
      const abilityCoin = source === 'lrig_field' || source === 'signi_field' ? effectiveCoinCost(candidate.effect, p.actor) : 0;
      if (abilityCoin > (cutinPaid.coins ?? 0)) return;
      if (abilityCoin > 0) {
        cutinPaid = {
          ...cutinPaid,
          coins: Math.max(0, (cutinPaid.coins ?? 0) - abilityCoin),
          coins_paid_this_turn: (cutinPaid.coins_paid_this_turn ?? 0) + abilityCoin,
          coin_abilities_used_this_turn: [...(cutinPaid.coin_abilities_used_this_turn ?? []), ...coinLedger(candidate.effect)],
          actions_done: [...(cutinPaid.actions_done ?? []), 'COIN_SPENT'],
          next_coin_ability_cost_reduction: undefined,
        };
        ctx.io.appendLogs([`コイン${abilityCoin}枚消費`]);
      }
      cutinPaid = {
        ...cutinPaid,
        coins: Math.max(0, cutinPaid.coins - betCost - encCoinC),
        coins_paid_this_turn: (cutinPaid.coins_paid_this_turn ?? 0) + betCost + encCoinC, // COINS_PAID_THIS_TURN
        ...(betCost + encCoinC > 0 ? { actions_done: [...(cutinPaid.actions_done ?? []), 'COIN_SPENT'] } : {}),
        is_betting_this_effect: betCost > 0 ? true : undefined,
        bet_coins_paid: betCost > 0 ? betCost : undefined,
      };
      if (betCost > 0) ctx.io.appendLogs([`ベット：コイン${betCost}枚消費`]);
      // ON_COIN_PAID（C1 配線・カットインのベット）: 支払い後の盤面で反応【自】を収集しスタックへ積む。
      const cutinCoin = betCost + abilityCoin + encCoinC > 0
        ? collectCoinPaidTriggersFor(ctx, p.actorId, cutinPaid, newCasterState)
        : { entries: [] as StackEntry[], usedIds: [] as string[] };
      cutinPaid = applyCoinPaidUsed(cutinPaid, cutinCoin); // 《ターン1回/2回》消化を永続化
      // 🆕2026-12-12＝エクシードのコストで誘発する【自】（`exceedCostTriggers.ts`）。旧＝この窓（アタックフェイズ・
      //   対戦相手のターンに使うルリグ／シグニの【起】）で払ったエクシードは何も誘発しなかった（`WXK03-005-E2` ほか14効果）。
      const cutinExceedTrig = collectExceedCostTriggers({ effectsMap: ctx.effectsMap, cardMap: ctx.cardMap },
        p.actorId, ctx.bs.active_user_id === p.actorId, exceedPaidCardsOf(p.actor, cutinPaid), cutinPaid, newCasterState);
      cutinPaid = applyExceedCostUsed(cutinPaid, cutinExceedTrig);
      cutinCoin.entries.push(...cutinExceedTrig.entries);
      // コストで場を離れた・ダウンした等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。
      const cutinBoard = withCostBoardTriggers(ctx.trigCtx(), { before: p.actor, paid: cutinPaid, opponent: newCasterState,
        actorId: p.actorId, activatedAbility: source !== 'lrig_deck' });
      cutinPaid = cutinBoard.paid;
      newCasterState = cutinBoard.opponent;
      cutinCoin.entries.push(...cutinBoard.entries);
      // コストで捨てた誘発＝打ち消したならこのカットインの後、打ち消していないなら**スペルを処理した後**（公式FAQ `WX17-031`＝`use_triggers` に預ける）。
      let afterSpellTriggers: StackEntry[] = [];
      if (discardedSelf) {
        const hd = withCostDiscardTriggers(ctx.trigCtx(), { discarded: [discardedSelf], paid: cutinPaid,
          actorId: p.actorId, opponent: newCasterState, opponentId: caster_id, sourceCardNum: discardedSelf });
        cutinPaid = hd.paid;
        if (shouldCounterSpell) cutinCoin.entries.push(...hd.entries); else afterSpellTriggers = hd.entries;
      }
      // カットイン効果は inline 解決＝スタックを経由しないため、コイン反応は別途スタックへ積む
      // （アーツ経路は ui.queueCardEffects の extraEntries が同じ役割を担う）。
      const cutinCoinStack = cutinCoin.entries.length > 0
        ? (ctx.bs.effect_stack ? pushToStack(ctx.bs.effect_stack, cutinCoin.entries)
          : initStack(ctx.bs.active_user_id ?? p.actorId, cutinCoin.entries))
        : undefined;
      if (effectUseCounteredToResponder) cutinPaid = putEffectUse(cutinPaid);
      // ルリグデッキのアーツ・ピースは、処理が終わるまでチェックゾーンに置く。
      if (source === 'lrig_deck') [cutinPaid, newCasterState] = holdUsingCard(cutinPaid, newCasterState, cutinInstanceId, { craft: isCraftNum(cutinInstanceId, ctx.cardMap) });
      // カットイン使用・スペル打ち消しログ（打ち消すのは `shouldCounterSpell` のときだけ）
      const counterSpellName = ctx.cardMap.get(card_num)?.CardName ?? card_num;
      // 🔴2026-12-22＝旧は「[自分]」固定＝CPU のカットインが画面に「[自分]」と出ていた。
      ctx.io.appendLogs([`[${p.actorId === ctx.userId ? '自分' : '相手'}] ${cutinCard.CardName}を使用（カットイン）`], { actor: p.actorId });
      if (shouldCounterSpell) ctx.io.appendLogs([`${cutinCard.CardName}：「${counterSpellName}」を打ち消した`]);
      // カットイン効果発火: lrig_deckはACTIVATED、field/handはSPELL_CUTINタイミングのACTIVATEDを優先
      const effects = ctx.effectsMap.get(cutinInstanceId) ?? ctx.effectsMap.get(getCardNum(cutinInstanceId)) ?? [];
      const cutinEff = candidate.effect ?? (source === 'lrig_deck'
        ? effects.find(e => e.effectType === 'ACTIVATED')
        : effects.find(e => e.effectType === 'ACTIVATED' && e.timing?.includes('SPELL_CUTIN')));
      if (!cutinEff) {
        const myKey = p.actorIsHost ? 'host_state' : 'guest_state';
        const casterKey = casterIsHost ? 'host_state' : 'guest_state';
        if (myKey === casterKey) {
          await ctx.io.commit(reduceBattle(ctx.bs, {
            type: 'FINISH_CUTIN', playerKey: myKey, playerState: cutinPaid,
            ...(cutinCoinStack ? { effectStack: cutinCoinStack } : {}),
          }));
        } else {
          await ctx.io.commit(reduceBattle(ctx.bs, {
            type: 'FINISH_CUTIN', playerKey: myKey, playerState: cutinPaid,
            caster: { key: casterKey, state: newCasterState },
            ...(cutinCoinStack ? { effectStack: cutinCoinStack } : {}),
          }));
        }
        return;
      }
      // ownerState=cutinPaid(me), otherState=newCasterState
      const cutinPowers = calcFieldPowers(cutinPaid, newCasterState, ctx.bs.active_user_id === p.actorId, ctx.effectsMap, ctx.cardMap, ctx.bs.turn_phase);
      const cutinIsOwnerTurn = ctx.bs.active_user_id === p.actorId;
      const cutinAllColorSigniNums = new Set([...collectAllColorSigniForField(cutinPaid, ctx.cardMap, ctx.effectsMap, newCasterState, cutinIsOwnerTurn), ...collectAllColorSigniForField(newCasterState, ctx.cardMap, ctx.effectsMap, cutinPaid, !cutinIsOwnerTurn)]);
      const cutinExtraColors = new Map([...collectFieldSigniExtraColors(cutinPaid, ctx.cardMap, ctx.effectsMap, newCasterState, cutinIsOwnerTurn), ...collectFieldSigniExtraColors(newCasterState, ctx.cardMap, ctx.effectsMap, cutinPaid, !cutinIsOwnerTurn)]);
      const cutinDeckTrashLevel1Nums = collectDeckTrashLevel1Nums(cutinPaid, newCasterState, ctx.effectsMap, ctx.cardMap);
      const cutinDeclaredCardMap = applyContinuousBaseLevelOverride(applyDeclaredZoneClassOverride(ctx.cardMap, cutinPaid, newCasterState), cutinPaid, newCasterState, ctx.effectsMap, cutinIsOwnerTurn);
      // 🆕§5.0 実装キュー「系統」（`WX07-014-E1`）＝「それ（打ち消したスペル）をトラッシュから…使用してもよい」
      //   （`SEQUENCE[COUNTER_SPELL, STUB{PLAY_FREE}]`）が `card_num` を一度も渡していなかった＝
      //   `STUB{PLAY_FREE}` は `ctx.lastProcessedCards?.[0] ?? ctx.sourceCardNum` で「それ」を決めるが
      //   `sourceCardNum` はカットインしたこのカード自身＝**打ち消したはずのスペルではなくカットイン札を
      //   もう一度使おうとする恒久 no-p.opponent**だった。⚠**打ち消しを行ったときだけ**渡す（`countersSpell:false` の
      //   ピース等では「それ」が指すものが無い）。
      const execCtx: ExecCtx = { ownerState: cutinPaid, otherState: newCasterState, cardMap: cutinDeclaredCardMap, logs: [], currentPhase: ctx.bs.turn_phase ?? undefined, effectivePowers: cutinPowers, sourceCardNum: cutinInstanceId, allColorSigniNums: cutinAllColorSigniNums, fieldSigniExtraColors: cutinExtraColors, deckTrashLevel1Nums: cutinDeckTrashLevel1Nums, ...(shouldCounterSpell ? { lastProcessedCards: [card_num] } : {}) };
      // 🔴2026-12-04＝スタック解決（`stackResolve`）と同じ保護・常時効果の材料を入れる。
      //   旧＝カットインのその場解決だけ入れておらず、「アーツの効果を受けない」（公式FAQ `WX06-002`〜`006`）・
      //   バニッシュ耐性・ダウン耐性などがカットインで使ったアーツにだけ効かなかった。
      Object.assign(execCtx, effectProtectionCtxFields(effectProtectionMaterials({
        ownerState: cutinPaid, otherState: newCasterState, isOwnerTurn: cutinIsOwnerTurn, cardMap: ctx.cardMap,
        effectsMap: ctx.effectsMap, turnPhase: ctx.bs.turn_phase, sourceCardNum: cutinInstanceId, effectType: cutinEff.effectType,
      })), { effectsMap: ctx.effectsMap },
        // この経路が自前で計算した盤面の値（色・パワー・カード表）はそのまま使う＝足すのは保護の材料だけ。
        { ownerState: cutinPaid, cardMap: cutinDeclaredCardMap, effectivePowers: cutinPowers, allColorSigniNums: cutinAllColorSigniNums, fieldSigniExtraColors: cutinExtraColors, deckTrashLevel1Nums: cutinDeckTrashLevel1Nums });
      fillDeployCaps(execCtx); // 配置数制限（CONT版）をctxへ
      execCtx.isOwnerTurn = cutinIsOwnerTurn;
      let result = executeEffect(cutinEff, execCtx);
      result = applyRefreshOnDone(result, ctx.cardMap); // デッキ0枚→リフレッシュ（効果1つの解決後）
      if (result.logs.length > 0) ctx.io.appendLogs(result.logs);
      // myがhost/guestに応じてマッピング
      let hostState  = p.actorIsHost ? result.ownerState : result.otherState;
      let guestState = p.actorIsHost ? result.otherState : result.ownerState;
      // 🆕2026-12-05 §5.3 `O-579`＝**スタック解決と同じ誘発を集める**（旧＝その場で解決するこの経路は、選択なしで
      //   解決し終わると「バニッシュされたとき」「アーツを使用したとき」等を1つも集めなかった＝止まるかどうかで誘発が変わった）。
      //   差分の before は**支払い後**の盤面（支払いは効果ではない＝選択で止まった後の再開側と同じ）。
      const cutinPaidBs: BattleStateRow = {
        ...ctx.bs,
        host_state: p.actorIsHost ? cutinPaid : newCasterState,
        guest_state: p.actorIsHost ? newCasterState : cutinPaid,
      };
      const cutinTrigCtx = () => makeTrigCtx({ bs: cutinPaidBs, effectsMap: ctx.effectsMap, cardMap: ctx.cardMap,
        effectivePowers: cutinPowers, userId: ctx.userId });
      // 「能力が発動したとき」＝スタック解決では取り出した瞬間に集める（`resolveStackStep`）。
      const activatedInfo = { ownerId: p.actorId, effect: cutinEff, cardNum: cutinInstanceId, ownerState: cutinPaid };
      const aaHost = pureCollectAbilityActivatedTriggers(cutinTrigCtx(), cutinPaidBs.host_id, cutinPaidBs.host_state, cutinPaidBs.guest_state, activatedInfo);
      const aaGuest = pureCollectAbilityActivatedTriggers(cutinTrigCtx(), cutinPaidBs.guest_id, cutinPaidBs.guest_state, cutinPaidBs.host_state, activatedInfo);
      if (aaHost.usedOncePerTurnIds.length > 0) hostState = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...aaHost.usedOncePerTurnIds] };
      if (aaGuest.usedOncePerTurnIds.length > 0) guestState = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...aaGuest.usedOncePerTurnIds] };
      const turnPlayerIdC = (ctx.bs.active_user_id ?? p.actorId) as string;
      let cutinStack: EffectStack | null = cutinCoinStack ?? ctx.bs.effect_stack ?? null;
      const aaEntries = [...aaHost.entries, ...aaGuest.entries];
      if (aaEntries.length > 0) cutinStack = cutinStack ? pushToStack(cutinStack, aaEntries) : initStack(turnPlayerIdC, aaEntries);
      if (result.done) {
        const artsDeps = { bs: cutinPaidBs, cardMap: ctx.cardMap, userId: ctx.userId, isHost: ctx.isHost, trigCtx: cutinTrigCtx };
        const collected = collectResolvedEffectTriggers(cutinPaidBs, {
          trigCtx: cutinTrigCtx,
          collectBoardDiffTriggers: makeBoardDiffCollector({
            bs: cutinPaidBs, cardMap: ctx.cardMap, effectsMap: ctx.effectsMap, isHost: ctx.isHost, userId: ctx.userId, trigCtx: cutinTrigCtx,
          }),
          collectArtsUseForResolution: q => collectArtsUseForResolution(artsDeps, q),
          collectOppArtsUseForResolution: q => collectOppArtsUseForResolution(artsDeps, q),
        }, {
          entry: { playerId: p.actorId, cardNum: cutinInstanceId, effectId: cutinEff.effectId, effect: cutinEff },
          result, hostState: resolvePendingExiles(hostState), guestState: resolvePendingExiles(guestState),
          hostAcc: resolvePendingExiles(hostState), guestAcc: resolvePendingExiles(guestState),
          stackAcc: cutinStack, stack: { turnPlayerId: turnPlayerIdC },
        });
        hostState = collected.hostAcc; guestState = collected.guestAcc; cutinStack = collected.stackAcc;
      }
      // 🔴§5.3 `O-117`＝**この経路は `result.forceEndTurn` を一度も読んでいなかった**。
      //   `WX05-016`（エンドホール）は Timing が**スペルカットインだけ**＝ここが唯一の実行路なので、
      //   条件を正しくしても**ターンは一度も終わらなかった**（実機 `b21end5colors` で発見）。
      //   盤面処理はスタック解決経路と**同じ `applyForcedTurnEnd`**（判定を割らない）。
      let cutinBeginNextTurn: { activeUserId: string } | undefined;
      if (result.done && result.forceEndTurn) {
        const activeIsHostFE = ctx.bs.active_user_id === ctx.bs.host_id;
        const forcedFE = applyForcedTurnEnd(
          activeIsHostFE ? hostState : guestState,
          activeIsHostFE ? guestState : hostState,
          { effectsMap: ctx.effectsMap, cardMap: ctx.cardMap },
        );
        if (activeIsHostFE) { hostState = forcedFE.activeAfter; guestState = forcedFE.nextAfter; }
        else { guestState = forcedFE.activeAfter; hostState = forcedFE.nextAfter; }
        cutinBeginNextTurn = {
          activeUserId: (forcedFE.keepTurn ? ctx.bs.active_user_id : (activeIsHostFE ? ctx.bs.guest_id : ctx.bs.host_id)) as string,
        };
        ctx.io.appendLogs(['ターンが強制終了されました', ...(forcedFE.log ? [forcedFE.log] : [])]);
        cutinStack = null; // スタック解決の強制終了と同じ＝残りの誘発は捨てる
      }
      // 🆕2026-12-27＝カットインで使った【起】も光らせる（アーツ・スペル・ピースは対象外）。
      if (!/アーツ|スペル|ピース/.test(cutinCard.Type)) [hostState, guestState] = markActivation(hostState, guestState, p.actorId === ctx.bs.host_id, { cardNum: cutinInstanceId, effect: cutinEff }, { host: cutinPaidBs.host_state, guest: cutinPaidBs.guest_state });
      const cutinStackChanged = cutinStack !== (ctx.bs.effect_stack ?? null);
      await ctx.io.commit(reduceBattle(ctx.bs, {
        // 🔴2026-12-04＝打ち消さないカットイン（打ち消しを持たないアーツ）はスペルを残す＝応答側のパスで解決される。
        //   旧＝常に消していた＝打ち消していないスペルがどこにも置かれず消えた（`countersSpell:false` の候補はピース窓だけだった）。
        type: 'RESOLVE_EFFECT_STEP', hostState, guestState, clearPendingSpell: shouldCounterSpell,
        ...(afterSpellTriggers.length > 0 ? { spellTriggers: afterSpellTriggers } : {}),
        // 🆕2026-12-05＝相手が答える対話は答える人を相手に（`cutinPass`・`stackResolve` と同じ）。
        pending: result.done ? null : ({ sourcePlayerId: p.actorId, sourceCardNum: cutinInstanceId, effectId: cutinEff.effectId, interaction: result.pending, ...abilitySourcePatch(result),
          ...(pendingRespondsOpponent(result.pending) ? { respondPlayerId: p.actorId === ctx.bs.host_id ? ctx.bs.guest_id : ctx.bs.host_id } : {}), ...(result.storedTargetCards ? { storedTargetCards: result.storedTargetCards } : {}),
          // 🆕2026-12-06（§5.8 `WX05-020-E2`）＝止まるまでに相手のアーツの効果を受けた反応側のシグニを持ち越す（完了は対話の続きの側）。
          ...(() => {
            const deps = { bs: cutinPaidBs, cardMap: ctx.cardMap, userId: ctx.userId, isHost: ctx.isHost, trigCtx: cutinTrigCtx };
            const used = { artsOwnerId: p.actorId, artsCardNum: cutinInstanceId, effectId: cutinEff.effectId, beforeHost: cutinPaidBs.host_state, beforeGuest: cutinPaidBs.guest_state };
            const a = oppArtsAffectedSoFar(deps, { ...used, afterHost: hostState, afterGuest: guestState });
            return { ...(a ? { oppArtsAffectedSigni: a } : {}), ...artsUseCollectedPatch(deps, used) };
          })() } satisfies PendingEffect),
        ...(cutinStackChanged ? { effectStack: cutinStack } : {}),
        ...(cutinBeginNextTurn ? { beginNextTurn: cutinBeginNextTurn } : {}),
        // 🆕発動中の効果欄＝盤面の `pending_spell` は相手のスペル＝発動元はこのカットイン。
        lingeringSource: lingeringSourceOf(p.actorId, cutinInstanceId, cutinEff.effectId, result),
        // 🆕2026-12-08（バグ報告 `8c33e3e3`）＝スペルを使った側に「相手が何を使ったか」を見せる。
        cutinUsed: { card_num: cutinInstanceId, by: p.actorId },
      }));
    } finally {
      ctx.io.setLoading(false);
    }
};

/**
 * 🆕2026-12-04＝カットイン窓でアーツを使ったときに失効させる「相手ターンのアーツ軽減」（`WXK03-071-E1`）。
 * ⚠コストの計算（`CutinModal` の `myArtsThresholdReductions`）と**同じ収集関数**で数える（`performArts` と同じ規約）。
 */
export function cutinOppTurnArtsReductionLost(
  actor: PlayerState, caster: PlayerState, isActorTurn: boolean,
  cardMap: Parameters<typeof collectOppTurnArtsCostReductions>[3], effectsMap: Parameters<typeof collectOppTurnArtsCostReductions>[4],
): Partial<PlayerState> {
  const ids = collectOppTurnArtsCostReductions(actor, caster, isActorTurn, cardMap, effectsMap).map(r => r.effectId);
  return ids.length > 0 ? { lost_ability_effect_ids_this_turn: [...(actor.lost_ability_effect_ids_this_turn ?? []), ...ids] } : {};
}
