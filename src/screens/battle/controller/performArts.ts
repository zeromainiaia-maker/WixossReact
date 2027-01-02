import { withCostDiscardTriggers } from '../cost/costDiscardTriggers';
import { withCostBoardTriggers } from '../cost/costBoardTriggers';
import { payEncoreZones } from '../cost/encoreCost';
import { quotedNames } from '../../../engine/movedNamesLog';
import { collectOppTurnArtsCostReductions } from '../../../engine/effectEngine';
import { getCardNum } from '../../../engine/effectExecutor';
import { collectCoinPaidTriggers as pureCollectCoinPaidTriggers, collectMaterialUsedByPlayerTriggers as pureCollectMaterialUsedByPlayerTriggers } from '../../../engine/triggerCollect';
import { type CardData, type PlayerState, type StackEntry } from '../../../types';
import { isArtsUseBlockedFor, listBorrowedArts } from '../gate/artsUseGate';
import { canUseArtsCondition, CPU_PLAYER_ID } from '../battleUtils';
import { cardNameUseBlocked } from '../gate/cardNameUseBlock';
import { reduceBattle } from './battleController';
import { queueCardEffects as queueCardEffectsImpl } from './queueCardEffects';
import { encoreCostOf, paidEnergyColorsOf, handDiscardHistoryRecord, remainingNextArtsReductions } from '../cost/costs';
import { type EnergyPayEntry, planEnergyPayment } from '../cost/energyPaySource';
import { removeKeyToLrigTrash } from '../rules/keyZone';
import { payUseTimeCost, resolveUseTimeCost } from '../cost/useTimeCost';
import { holdUsingCard } from '../../../engine/usingCards';
import { isExiledAfterUse } from '../../../engine/resonaZone';
import type { PerformCtx } from './performCtx';

/**
 * 🆕§5.7 `S-5c` 第2段（2026-09-18）＝`BattleScreen` から**逐語で移設**し、I/O と材料（`PerformCtx`）を注入にした。
 * ⚠可否の判定はここに書かない（`*Gate.ts`）。
 */
/** ON_COIN_PAID の usedIds（《ターン1回/2回》消化）を payer 状態の actions_done へ書き戻す（旧 `BattleScreen` の1行ヘルパ）。 */
const applyCoinPaidUsed = (st: PlayerState, coin: { usedIds: string[] }): PlayerState =>
  coin.usedIds.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...coin.usedIds] } : st;

/**
 * アーツ使用の実行（人間・CPU 共通）。DESIGN §4「CPU は対人戦と同じ処理を使う」の抽出形＝
 * `performSigniActivated` / `performSigniAttack` と同じく **owner をパラメータ化**し、
 * 人間用 `executeArts` は薄いラッパーにする（§8 `O-1`）。
 *
 * ⚠**「いま使えるか」の判定はここではなく `artsUseGate.checkArtsUse`**（提示と支払いは別の地点）。
 * ここに残す3ゲートは**実行入口の再検算**＝UI を迂回する経路（カットイン等）から素通りさせないため。
 */
export const performArts = async (
  card: CardData,
  sel: {
    costIndices: Set<number>;
    betCoins?: number;
    encore?: boolean;
    discardIndices?: Set<number>;
    useKeySub?: boolean;
    boosting?: boolean;
    useCostPayKeys?: Set<string>;
    /**
     * 🆕§5.3 `O-251`＝「以下のNつから」いくつ選ぶと**宣言**したか。
     * 🔴コストがこの数に比例して増えるので、支払い state に載せて `CHOOSE` を宣言数に固定する。
     * ⚠**未指定（CPU 経路）は従来どおり**＝増額もせず選択数も固定しない近似。
     */
    declaredChooseCount?: number;
    /** 🆕2026-12-07＝アンコールの「センタールリグの下から」で選んだカード（`centerLrigUnderPoolOf` の添字）。未指定は古い側から。 */
    encoreUnderIndices?: Set<number>;
    /** アンコールで置くキー（場にキーが2枚以上あるとき画面で選ぶ）。 */
    encoreKeyId?: string;
    /**
     * 🆕§5.3 `O-586`＝**借りた相手のアーツ**（`PR-433`「あなたのルリグデッキにあるかのように」）の個体番号。
     * 人間の画面は相手のルリグトラッシュから開いたときに渡す。⚠未指定でも、ルリグデッキに無く許可があれば借りたものとみなす（CPU）。
     */
    fromOppLrigTrash?: string;
  },
  p: {
    actor: PlayerState; opponent: PlayerState;
    actorId: string;
    actorKey: 'host_state' | 'guest_state';
    /** `actor` がターンプレイヤーか（相手ターンのアーツ軽減の消費判定に要る）。 */
    isActorTurn: boolean;
    /** `buildEnergyPayPool(actor, ...)` の結果（エナ支払い元 funnel）。 */
    energyPayPool: EnergyPayEntry[];
    /** `collectEnergyTrashSubstituteInfo(actor, ...)` の結果（キー代替払い）。 */
    energyTrashSubInfo: { wildcardInstIds: Set<string>; colorOverrideMap: Map<string, string>; keySubInstId: string | null };
    /** `calcContinuousBlockedActions(actor, ...).forSelf`。 */
    blockedSelf: Set<string>;
    /** §5.3 `O-117`＝支払ったエナの色記録（`paidEnergyColorsOf`）に要る。スペル経路の `p` と同じ2値。 */
    enaAllMulti: boolean;
    enaMultiStripped: import('../../../engine/enaMulti').EnaMultiStrip;
    /** 🆕§5.7 `S-5c` 第2段＝ゾーンモーダルを閉じる合図（画面のみ）。 */
    closeZoneModal?: () => void;
    effectivePowers?: Map<string, number>;
  },
  ctx: PerformCtx,
) => {
  const my = p.actor;
  const op = p.opponent;
  const actorIsHost = p.actorKey === 'host_state';
  const costIndices = sel.costIndices;
  const betCoins = sel.betCoins ?? 0;
  const encore = sel.encore ?? false;
  const discardIndices = sel.discardIndices ?? new Set<number>();
  const useKeySub = sel.useKeySub ?? false;
  const boosting = sel.boosting ?? false;
  const useCostPayKeys = sel.useCostPayKeys ?? new Set<string>();
  // 🆕`card` を渡す（§5.3 `O-349`）＝色限定つきの使用封じは**そのカードの色**で決まるので、
  //   実行入口でも同じ引数で判定する（UI だけで弾くとカットイン等の別経路から素通りする）。
  if (isArtsUseBlockedFor(my, p.blockedSelf, card)) return;
  // ⚠実行入口にも同じゲートを置く（UI 側だけだと別経路＝カットイン等から素通りする・§6.4 O-3）
  if (cardNameUseBlocked(my, card.CardName, card.Type)) return;
  if (!canUseArtsCondition(
    ctx.effectsMap.get(card.CardNum) ?? [], my, op, ctx.cardMap, card.CardNum, ctx.bs.turn_phase, ctx.bs.active_user_id === ctx.userId, p.effectivePowers)) return;
  ctx.io.setLoading(true);
  try {
    const cardNum = card.CardNum;
    // 🆕§5.3 `O-586`（2026-12-04）＝借りた相手のアーツ。**持ち主は相手**＝使ったら相手のルリグトラッシュの一番上へ、
    //   アンコールなら相手のルリグデッキへ戻る（公式FAQ①②）。⚠使ったら許可を消す（移動したカードは別のカード）。
    const borrowedInst = (sel.fromOppLrigTrash && op.lrig_trash.includes(sel.fromOppLrigTrash))
      ? sel.fromOppLrigTrash
      : (!my.lrig_deck.some(id => getCardNum(id) === cardNum)
        ? listBorrowedArts(my, op, ctx.cardMap).find(b => b.card.CardNum === cardNum)?.instanceId : undefined);
    const idx = borrowedInst ? -1 : my.lrig_deck.findIndex(id => getCardNum(id) === cardNum);
    const instanceId = borrowedInst ?? (idx >= 0 ? my.lrig_deck[idx] : cardNum);
    const newLrigDeck = idx === -1 ? my.lrig_deck
      : [...my.lrig_deck.slice(0, idx), ...my.lrig_deck.slice(idx + 1)];
    let opAfterUse: PlayerState = borrowedInst
      ? {
          ...op,
          lrig_trash: encore ? op.lrig_trash.filter(id => id !== borrowedInst)
            : [...op.lrig_trash.filter(id => id !== borrowedInst), borrowedInst],
          lrig_deck: encore ? [borrowedInst, ...op.lrig_deck] : op.lrig_deck,
        }
      : op;
    const opKey: 'host_state' | 'guest_state' = actorIsHost ? 'guest_state' : 'host_state';
    const artsPay = planEnergyPayment(my, p.energyPayPool, costIndices);
    const paidNums = artsPay.paidNums;
    // §5.3 `O-117`＝**アーツ経路は支払ったエナの色を1つも記録していなかった**（スペル経路だけが
    // 記録していた）＝`WX05-016`「このアーツの使用コストで《白》《赤》《青》《緑》《黒》すべてが
    // 支払われている場合」の**判定材料そのものが存在しなかった**。
    // ⚠式は `paidEnergyColorsOf` の1本（スペル側と同じ関数）。
    const artsPaidEnergyColors = paidEnergyColorsOf(
      paidNums, ctx.cards, my.keyword_grants, p.enaAllMulti, p.enaMultiStripped, ctx.cardMap);
    // §6.4 O-10（続き510）＝いま軽減に使った「1回きり」の宣言（`WXK03-071-E1`）を後で失効させる。
    // ⚠**コスト計算と同じ収集関数**を使う（別の条件で数え直すと「軽減はされたのに能力は残る」ズレになる）。
    const oppTurnArtsReductionIds = collectOppTurnArtsCostReductions(
      my, op, p.isActorTurn, ctx.cardMap, ctx.effectsMap).map(r => r.effectId);
    // 使用時の任意支払いによるコスト軽減（タスク12(lxxxv)）＝支払い元が手札なら
    // 既存の discard と**同じ index 空間**でまとめて消す（別々に消すと index がずれる）。
    const useCostSpec = resolveUseTimeCost(card.CardNum, ctx.effectsMap);
    const useCostHandIdx = useCostSpec?.source === 'hand'
      ? [...useCostPayKeys].filter(k => k.startsWith('h:')).map(k => parseInt(k.slice(2))) : [];
    const discardIdxAll = new Set([...discardIndices, ...useCostHandIdx]);
    const discardNums = [...discardIdxAll].map(i => my.hand[i]).filter(Boolean);
    const newHand = my.hand.filter((_, i) => !discardIdxAll.has(i));
    // ベット消費コインは UI で選んだ枚数（betCoins）。アンコールとの合算可否は UI でガード済み
    const betCost = Math.max(0, betCoins);
    const encoreCoinCost = encore ? (encoreCostOf(card.CardNum, ctx.effectsMap)?.coins ?? 0) : 0;
    // キーピース代替（ENERGY_SUBSTITUTE_TRASH_KEY）
    // 🔴§5.6 `C-9` `R-46`＝**どの枠のキーかを見分ける**（`keyZone.ts` の1本）。旧実装は `key_piece` を
    //   無条件に `null` にしており、増設枠のキーを代替に使うとメイン枠のキーが消滅していた。
    const keySub = useKeySub && p.energyTrashSubInfo.keySubInstId;
    const lrigTrashBase = (encore || borrowedInst) ? my.lrig_trash : [...my.lrig_trash, instanceId];
    const keySubRemoval = keySub
      ? removeKeyToLrigTrash(my.field, lrigTrashBase, p.energyTrashSubInfo.keySubInstId!) : null;
    const paid: PlayerState = artsPay.applyTo({
      ...my,
      lrig_deck: encore && !borrowedInst
        ? [instanceId, ...newLrigDeck]    // アンコール：ルリグデッキ先頭に戻す（借りたアーツは持ち主のルリグデッキへ＝`opAfterUse`）
        : newLrigDeck,
      ...(borrowedInst ? { opp_lrig_arts_usable_this_turn: (my.opp_lrig_arts_usable_this_turn ?? []).filter(e => e.cardNum !== borrowedInst) } : {}),
      hand: newHand,
      lrig_trash: keySubRemoval ? keySubRemoval.lrigTrash : lrigTrashBase,
      trash: [...my.trash, ...paidNums, ...discardNums],
      coins: Math.max(0, my.coins - betCost - encoreCoinCost),
      coins_paid_this_turn: (my.coins_paid_this_turn ?? 0) + betCost + encoreCoinCost, // COINS_PAID_THIS_TURN
      field: keySubRemoval ? keySubRemoval.field : my.field,
      ...handDiscardHistoryRecord(my, discardNums),
      actions_done: [...(my.actions_done ?? []), 'USE_ARTS', ...((betCost > 0 || encoreCoinCost > 0) ? ['COIN_SPENT'] : [])],
      // 【チェイン】の「次に使用するアーツ」軽減を消費（タスク12(xciii)。スペル版と同型）。
      // ⚠このアーツ自身が新しい【チェイン】を宣言する場合は効果解決（COST_REDUCTION）が
      //   このあと走って積み直すので、ここで消しても次の1枚ぶんは残る。
      next_arts_cost_reduction: remainingNextArtsReductions(my.next_arts_cost_reduction, card.Color),
      // §6.4 O-10（続き510）＝「対戦相手のターンにアーツを使用する場合…減り、ターン終了時まで、この能力を失う」
      // （`WXK03-071-E1`）の消費。⚠刻まないと**同じターンに何度でも軽減される**（軽減は回数無制限になる）。
      ...(oppTurnArtsReductionIds.length > 0
        ? { lost_ability_effect_ids_this_turn: [...(my.lost_ability_effect_ids_this_turn ?? []), ...oppTurnArtsReductionIds] }
        : {}),
      // このターンにアーツを使用したフラグ（ARTS_USED_THIS_TURN 条件。WX25-P1-106。ターン境界でリセット）
      turn_arts_used: true,
      turn_arts_used_names: [...(my.turn_arts_used_names ?? []), card.CardName],
      // 使用したアーツの色（色別 ARTS_USED_THIS_TURN。WX24-D1-11〜D4-11。ターン境界でリセット）
      turn_arts_used_colors: [...(my.turn_arts_used_colors ?? []), ...((card.Color || '').match(/白|赤|青|緑|黒|無色/g) ?? [])],
      // §5.3 `O-117`＝この使用で支払ったエナの色（`PAID_COLORS_INCLUDE_ALL` が読む）。
      // ⚠支払いのたびに**上書き**する（前の使用の色を持ち越さない＝`last_cost_trashed_cards` と同じ規約）。
      last_paid_energy_colors: artsPaidEnergyColors,
      // 🔴2026-12-04＝この使用で支払ったエナ（「このアーツの使用コストで支払ったエナと共通する色」＝`colorMatchesCostTrashed`・`PR-380`）。
      //   旧＝アーツ経路だけが書いておらず（カットイン・【起】・【出】は書く）、前の別の支払いの札の色か「記録無し＝空ヒット」で対象を選んでいた。
      //   ⚠上書きする（前の使用の札を持ち越さない）。
      last_cost_trashed_cards: [...paidNums],
      // BET_CONDITION: ベット宣言フラグ（execStub内でBET_CONDITIONが参照）
      // §5.3 `O-251`＝宣言した選択数。`execChoose` が読んで選択数を固定し、読んだら `undefined` へ戻す。
      declared_choose_count: sel.declaredChooseCount,
      is_betting_this_effect: betCost > 0 ? true : undefined,
      is_boosting_this_effect: boosting ? true : undefined,
      bet_coins_paid: betCost > 0 ? betCost : undefined,
    });
    // 🆕2026-12-22＝人間が使ったことが分かる行（CPU は `[CPU] アーツを使用: …`・借りたアーツは下の行）。旧＝「〇〇 の【起】効果」しか出なかった。
    if (p.actorId !== CPU_PLAYER_ID && !borrowedInst) ctx.io.appendLogs([`${card.CardName}を使用`], { actor: p.actorId });
    if (betCost > 0) ctx.io.appendLogs([`ベット：コイン${betCost}枚消費`]);
    if (boosting) ctx.io.appendLogs([`ブースト：追加エナコストを支払い`]);
    const otherDiscardNums = [...discardIndices].map(i => my.hand[i]).filter(Boolean);
    if (otherDiscardNums.length > 0) ctx.io.appendLogs([`コストで手札を捨てた：${quotedNames(otherDiscardNums, ctx.cardMap)}`]);
    if (useCostHandIdx.length > 0) {
      ctx.io.appendLogs([`使用時の任意支払い：手札${useCostHandIdx.length}枚を捨てて使用コストを軽減：${quotedNames(useCostHandIdx.map(i => my.hand[i]), ctx.cardMap)}`]);
    }
    // 手札以外の支払い元（場のシグニをダウン/トラッシュ／ルリグデッキのアーツ／ライフクロス／キー）は
    // 手札 index と衝突しないので支払い済み状態へ重ねる。
    let paidWithUseCost = paid;
    if (useCostSpec && useCostSpec.source !== 'hand' && useCostPayKeys.size > 0) {
      const up = payUseTimeCost(paid, useCostSpec, useCostPayKeys, ctx.cardMap);
      paidWithUseCost = up.state;
      if (up.label) ctx.io.appendLogs([up.label]);
    }
    // ON_LEAVE_FIELD / ON_TRASH（タスク12(lxxxix)）＝支払いで自分のシグニが場を離れた場合。
    // `fieldTrashCostCards` に載せる＝コスト支払いなので byEffectCause=false。
    // 収集したエントリはアーツ効果と同じスタックへ（queueCardEffects の extraEntries）。
    // 🆕§5.3 `O-199`（2026-09-02）＝アンコールの**テキスト形コスト**（アイコンではない支払い）。
    // 🔴これが無いあいだ payload は null になり、5枚は**アンコールの選択肢すら出なかった**。
    // ⚠手札捨て（`handDiscardSigni`）は上の `discardIndices` 経路で既に払われている＝ここでは扱わない。
    if (encore) {
      const encSpec = encoreCostOf(card.CardNum, ctx.effectsMap);
      if (encSpec) {
        // ⚠原文は「あなたの**センタールリグの**下から」＝アシストの下は使えない。人間は画面で選ぶ（`sel.encoreUnderIndices`）・CPU は古い側から。
        const encPaid = payEncoreZones(paidWithUseCost, encSpec, ctx.cardMap, sel.encoreUnderIndices, sel.encoreKeyId);
        if (!encPaid) return;   // 支払い不能（UI 側でも無効化済み・`finally` が loading を戻す）
        paidWithUseCost = encPaid.state;
        if (encPaid.logs.length > 0) ctx.io.appendLogs(encPaid.logs);
      }
    }
    // コストで場を離れた・ダウンした・ルリグの下から動いた等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。アーツ効果と同じスタックへ積む。
    const useCostBoard = withCostBoardTriggers(ctx.trigCtx(), { before: my, paid: paidWithUseCost, opponent: opAfterUse, actorId: p.actorId });
    paidWithUseCost = useCostBoard.paid;
    opAfterUse = useCostBoard.opponent;
    const useCostLeaveEntries = useCostBoard.entries;
    if (encore) ctx.io.appendLogs([`アンコール：${card.CardName}を${borrowedInst ? '持ち主の' : ''}ルリグデッキに戻す`]);
    if (borrowedInst) ctx.io.appendLogs([`対戦相手のルリグトラッシュの${card.CardName}を使用`]);
    // ON_COIN_PAID（C1 配線・アーツのベット/アンコールのコイン支払）: extraEntries 経由で反応【自】を積む。
    const artsCoin = (betCost + encoreCoinCost) > 0 ? pureCollectCoinPaidTriggers(ctx.trigCtx(), p.actorId, paidWithUseCost, opAfterUse) : { entries: [] as StackEntry[], usedIds: [] as string[] };
    const artsCoinPaidEntries = artsCoin.entries;
    // ON_MATERIAL_USED（改造素材機構 Step3a）: 《改造素材》使用時に「あなたが使用したとき」(materialUsedByPlayer)変種を発火。
    // ⚠「このシグニに/他の味方に使用されたとき」(self/any_ally・対象シグニ依存)は Step2（トークン3択の対象捕捉）が前提＝別途。
    let materialUsedEntries: StackEntry[] = [];
    let paidAfterMaterial = applyCoinPaidUsed(paidWithUseCost, artsCoin); // ON_COIN_PAID の《ターン1回/2回》消化を永続化（続き106）
    if (card.CardName === '改造素材') {
      const mu = pureCollectMaterialUsedByPlayerTriggers(ctx.trigCtx(), p.actorId, paidAfterMaterial);
      materialUsedEntries = mu.entries;
      if (mu.usedOncePerTurnIds.length > 0) {
        paidAfterMaterial = { ...paidAfterMaterial, actions_done: [...(paidAfterMaterial.actions_done ?? []), ...mu.usedOncePerTurnIds] };
      }
    }
    const artsDiscard = withCostDiscardTriggers(ctx.trigCtx(), { discarded: discardNums, paid: paidAfterMaterial,
      actorId: p.actorId, opponent: opAfterUse, opponentId: ctx.bs.host_id === p.actorId ? ctx.bs.guest_id : ctx.bs.host_id, sourceCardNum: instanceId });
    paidAfterMaterial = artsDiscard.paid;
    // 処理が終わるまでチェックゾーンに置く（行き先＝上で決めた置き場へは `settleUsingCards` が移す）。
    [paidAfterMaterial, opAfterUse] = holdUsingCard(paidAfterMaterial, opAfterUse, instanceId, { exile: isExiledAfterUse(instanceId, ctx.cardMap) });
    // アーツ効果を発火
    const fired = await queueCardEffectsImpl(instanceId, ['ACTIVATED'], [], paidAfterMaterial, opAfterUse,
      opAfterUse !== op ? { key: opKey, state: opAfterUse } : undefined, 1,
      [...artsCoinPaidEntries, ...materialUsedEntries, ...useCostLeaveEntries, ...artsDiscard.entries],
      { id: p.actorId, key: p.actorKey }, ctx);
    if (!fired) {
      await ctx.io.commit(reduceBattle(ctx.bs, { type: 'WRITE_STATE', myKey: p.actorKey, myState: paidAfterMaterial,
        ...(opAfterUse !== op ? { opp: { key: opKey, state: opAfterUse } } : {}) }));
    }
    p.closeZoneModal?.();
  } finally {
    ctx.io.setLoading(false);
  }
};
