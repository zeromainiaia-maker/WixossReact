import { quotedNames } from '../../../engine/movedNamesLog';
import type {PlayerState} from '../../../types';
import {cardOf} from '../../../engine/effectExecutor';
import {removeFromField} from '../../../engine/execUtils';
import {initStack, pushToStack} from '../../../engine/effectStack';
import {collectRuleHandDiscardTriggers as pureCollectRuleHandDiscardTriggers} from '../../../engine/triggerCollect';
import {resolveTurnEndLrigDeckReturn} from '../phase/turnEndLrigDeckReturn';
import {resolveTurnEndHandReturn} from '../phase/turnEndHandReturn';
import {resolveTurnEndEnergyTrash} from '../phase/turnEndEnergyTrash';
import {upPhasePatch, upPhaseRecipient} from '../phase/upPhase';
import {collectInfectedNoUpZones} from '../../../engine/effectEngine';
import {clearEndOfTurnDelayedTriggers} from '../effects/delayedTrigger';
import {resolveTurnEndForOtherPlayer} from '../phase/turnEndStepOne';
import {resolveTurnEndFacedownReturns} from '../../../engine/facedownSigni';
import {resolveTurnHandover} from '../phase/turnHandover';
import type {PerformCtx} from './performCtx';
import {reduceBattle} from './battleController';
import {clearTurnGrantedLrigAbilities} from '../effects/grantedAuto';
import {activateNextTurnDeployCountLimit} from '../gate/deployCountLimit';
import {activateNextTurnSigniZoneBlocks} from '../gate/signiZoneBlock';
import {clearNextTurnPlayerState} from '../phase/nextTurnPlayer';
import {clearEndingPlayerTurnState, clearTurnEndScopedState} from '../phase/turnScopedState';

/** 画面だけが持つ捨て札モーダルの状態。 */
export interface EndDiscardUi {
  /** 捨てる枚数（モーダルが閉じていれば `null`）。 */
  pendingEndDiscard: number | null;
  /** 選んだ手札の添字。 */
  selectedEndDiscard: Set<number>;
  closeEndDiscard: () => void;
  /** 画面の操作ロック。 */
  loading: boolean;
}

// 🆕§5.7 `S-5c` 第3段（2026-09-18）＝エンドフェイズの手札上限の捨て札（`confirmEndDiscard`・234行）を `BattleScreen` から**逐語で移設**。
export async function confirmEndDiscard(c: PerformCtx, ui: EndDiscardUi): Promise<void> {
  // ── 注入された材料を**画面と同じ名前**で取り出す（下の本体は画面から逐語で移設＝名前を変えない）──
  const { bs, cardMap: battleCardMap, effectsMap, isHost } = c;
  const user = { id: c.userId };
  const persist = { commit: c.io.commit };
  const appendBattleLogs = c.io.appendLogs;
  const setLoading = c.io.setLoading;
  const mkTrigCtx = c.trigCtx;
  const { pendingEndDiscard, selectedEndDiscard, closeEndDiscard, loading } = ui;
  const my = isHost ? bs.host_state : bs.guest_state;
  const op = isHost ? bs.guest_state : bs.host_state;
  // ── 画面にあった薄いラッパ（逐語）──

  if (pendingEndDiscard === null || !bs || loading) return;
  if (selectedEndDiscard.size !== pendingEndDiscard) return;
  setLoading(true);
  try {
    const stateKey = isHost ? 'host_state' : 'guest_state';
    // 通常は doPhaseAdvance が先に消費済み。直接この経路へ来ても両者の予約を落とさないため冪等に再適用する。
    const facedownMyEND = resolveTurnEndFacedownReturns(my);
    const facedownOpEND = resolveTurnEndFacedownReturns(op);
    const myEndState = facedownMyEND.state;
    const opEndState = facedownOpEND.state;

    // ビートゾーンをトラッシュへ（doPhaseAdvance と同じ処理）
    const myBeatEND = myEndState.field.beat_zone ?? [];
    let myTrashBeat = myEndState.trash;
    if (myBeatEND.length > 0) {
      myTrashBeat = [...myEndState.trash, ...myBeatEND];
      appendBattleLogs([`ビートゾーン（${myBeatEND.length}枚）をトラッシュへ：${quotedNames(myBeatEND, battleCardMap)}`]);
    }

    // 選択されたカードを捨てる
    const discardNums = [...selectedEndDiscard].map(i => myEndState.hand[i]);
    let myHandEND = myEndState.hand.filter((_, i) => !selectedEndDiscard.has(i));
    const myTrashEND = [...myTrashBeat, ...discardNums];
    appendBattleLogs([`手札上限超過（${myEndState.hand.length}枚→${myHandEND.length}枚）：${discardNums.map(n => battleCardMap.get(n)?.CardName ?? n).join('・')}を捨て`]);

    // 手札上限調整は「手札→トラッシュ」のルール処理。場起点専用の collectTrashTriggers ではなく、
    // fromZones:['hand'] を評価する既存 funnel を通す（効果／コスト起因ではないので byEffectCause=false）。
    // 🆕2026-12-06（§5.8 レベル3）＝手札上限の捨ても「手札を捨てた」＝場の ON_HAND_DISCARDED も誘発する（旧＝カード自身の ON_TRASH だけ）。
    const myAfterRuleDiscardBase: PlayerState = {
      ...myEndState,
      hand: myHandEND,
      trash: myTrashEND,
      field: { ...myEndState.field, beat_zone: [] },
    };
    const ruleDiscard = pureCollectRuleHandDiscardTriggers(mkTrigCtx(), discardNums, myAfterRuleDiscardBase, user.id,
      opEndState, isHost ? bs.guest_id : bs.host_id, false);
    const ruleDiscardEntries = ruleDiscard.entries;
    if (ruleDiscardEntries.length > 0) {
      const myAfterRuleDiscard: PlayerState = ruleDiscard.usedLimitIds.length > 0
        ? { ...myAfterRuleDiscardBase, actions_done: [...(myAfterRuleDiscardBase.actions_done ?? []), ...ruleDiscard.usedLimitIds] }
        : myAfterRuleDiscardBase;
      const ruleDiscardStack = bs.effect_stack
        ? pushToStack(bs.effect_stack, ruleDiscardEntries)
        : initStack(bs.active_user_id ?? user.id, ruleDiscardEntries);
      // BEGIN_NEXT_TURN より前に解決する。解決完了後は既存の END 自動進行が再開し、
      // end_turn_effects_resolved マーカーにより予約型効果を二重適用せずターン境界へ進む。
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: stateKey, myState: myAfterRuleDiscard,
        opp: { key: isHost ? 'guest_state' : 'host_state', state: opEndState },
        effectStack: ruleDiscardStack,
      }));
      closeEndDiscard();
      return;
    }

    // ターン終了時に効果（コイン/場トラッシュ/トラッシュ→手札/フリップ復元）。
    // doPhaseAdvance（ENDフェーズ①）で解決済み（end_turn_effects_resolved）の場合は再実行しない
    // ＝手札上限超過でここに来たケースは常に解決済み。未解決の防御として個別ガードを付ける。
    let myFieldAfterCoinCheck = { ...myEndState.field, beat_zone: [] as string[] };
    let myTrashAfterCoinCheck = myTrashEND;
    let myEnergyEND2 = myEndState.energy;
    let myLrigTrashTEFT: string[] | undefined;
    // COIN_SPEND_CONDITION: ターン終了時にコイン消費チェック
    if (!my.end_turn_effects_resolved && (my.coin_condition_signi_instances ?? []).length > 0) {
      const coinSpent = (my.actions_done ?? []).includes('COIN_SPENT');
      if (!coinSpent) {
        const newSigniField = [...myFieldAfterCoinCheck.signi] as (string[] | null)[];
        for (const instId of my.coin_condition_signi_instances ?? []) {
          for (let zi = 0; zi < 3; zi++) {
            if (newSigniField[zi]?.includes(instId)) {
              myTrashAfterCoinCheck = [...myTrashAfterCoinCheck, ...newSigniField[zi]!];
              newSigniField[zi] = null;
              appendBattleLogs([`コイン消費なし → ${battleCardMap.get(instId)?.CardName ?? instId}をトラッシュ`]);
            }
          }
        }
        myFieldAfterCoinCheck = { ...myFieldAfterCoinCheck, signi: newSigniField };
      }
    }
    let myLrigDeckReturned2: string[] = [];
    let myHandReturnedEND2: string[] = [];
    // turn_end_field_trash_targets
    if (!my.end_turn_effects_resolved && (my.turn_end_field_trash_targets ?? []).length > 0) {
      // 🆕2026-12-04＝**場を離れる処理は `removeFromField` を通す**（下のカード・【チャーム】・【アクセ】はトラッシュ、
      //   ソウルはルリグトラッシュ、裏向きで付けたカードは手札）。🔴旧＝ゾーンを丸ごと空にしていた＝下のカードや
      //   付いていたカードが**どこにも行かずに消えていた**。上にライズが重なっている（一番上が別のカード）なら何もしない（公式FAQ `WD17-008`）。
      let stTEFT: PlayerState = { ...myEndState, field: myFieldAfterCoinCheck, trash: myTrashAfterCoinCheck, hand: myHandEND };
      const trashedTEFT: string[] = [];
      for (const targetId of my.turn_end_field_trash_targets!) {
        if (!stTEFT.field.signi.some(stack => stack?.at(-1) === targetId)) continue;
        const removedTEFT = removeFromField(targetId, stTEFT);
        stTEFT = { ...removedTEFT, trash: [...removedTEFT.trash, targetId] };
        trashedTEFT.push(targetId);
      }
      if (trashedTEFT.length > 0) {
        myTrashAfterCoinCheck = stTEFT.trash;
        myFieldAfterCoinCheck = stTEFT.field as typeof myFieldAfterCoinCheck;
        myHandEND = stTEFT.hand;
        myLrigTrashTEFT = stTEFT.lrig_trash;
        appendBattleLogs([`ターン終了時：${trashedTEFT.map(n => battleCardMap.get(n)?.CardName ?? n).join('・')}をトラッシュへ`]);
      }
    }
    // turn_end_energy_trash_targets: ターン終了時にエナゾーンからトラッシュへ（§6.4 funnel・上と同じ関数）
    if (!my.end_turn_effects_resolved) {
      const et = resolveTurnEndEnergyTrash({ ...my, energy: myEnergyEND2, trash: myTrashAfterCoinCheck });
      if (et.trashed.length > 0) {
        myEnergyEND2 = et.state.energy;
        myTrashAfterCoinCheck = et.state.trash;
        appendBattleLogs([`ターン終了時：${et.trashed.map(n => cardOf(battleCardMap, n)?.CardName ?? n).join('・')}をエナゾーンからトラッシュへ`]);
      }
    }
    // turn_end_return_to_lrig_deck: 一時レゾナをルリグデッキへ戻す（§6.4 funnel・上と同じ関数）
    if (!my.end_turn_effects_resolved) {
      const ret = resolveTurnEndLrigDeckReturn({ ...my, field: myFieldAfterCoinCheck, trash: myTrashAfterCoinCheck });
      if (ret.returned.length > 0) {
        myFieldAfterCoinCheck = { ...ret.state.field, beat_zone: [] };
        myTrashAfterCoinCheck = ret.state.trash;
        myLrigDeckReturned2 = ret.returned;
        appendBattleLogs([`ターン終了時：${ret.returned.map(n => cardOf(battleCardMap, n)?.CardName ?? n).join('・')}をルリグデッキへ戻す`]);
      }
    }
    // turn_end_return_to_hand: 「ターン終了時、それを場から手札に戻す」（§6.4 O-10 続き509・上と同じ関数）
    if (!my.end_turn_effects_resolved) {
      const rh = resolveTurnEndHandReturn({ ...my, field: myFieldAfterCoinCheck, trash: myTrashAfterCoinCheck });
      if (rh.returned.length > 0) {
        myFieldAfterCoinCheck = { ...rh.state.field, beat_zone: [] };
        myTrashAfterCoinCheck = rh.state.trash;
        myHandReturnedEND2 = rh.returned;
        appendBattleLogs([`ターン終了時：${rh.returned.map(n => cardOf(battleCardMap, n)?.CardName ?? n).join('・')}を手札に戻す`]);
      }
    }
    // game_turn_end_trash_to_hand（「このゲーム」持続なのでフラグは消さない。マーカーで二重適用を防ぐ）
    if (!my.end_turn_effects_resolved && my.game_turn_end_trash_to_hand) {
      const { class: ttCls, count: ttCnt } = my.game_turn_end_trash_to_hand;
      const ttMatches = myTrashAfterCoinCheck.filter(cn => {
        const c = battleCardMap.get(cn);
        return c?.Type === 'シグニ' && (c.CardClass ?? '').includes(ttCls);
      });
      const ttToHand = ttMatches.slice(0, ttCnt);
      if (ttToHand.length > 0) {
        myTrashAfterCoinCheck = myTrashAfterCoinCheck.filter(cn => !ttToHand.includes(cn));
        myHandEND = [...myHandEND, ...ttToHand];
        appendBattleLogs([`ターン終了時：トラッシュ＜${ttCls}＞シグニ${ttToHand.length}枚を手札へ（このゲーム）`]);
      }
    }
    // ターン終了時に効果（ドロー等）は doPhaseAdvance（ENDフェーズ①）で解決・永続化済み。
    // ここではフラグのクリアと最終クリーンアップのみ行う。
    // ターン内一時状態をクリアして newMyState を確定
    let newMyState: typeof my = clearTurnEndScopedState(clearEndingPlayerTurnState(clearEndOfTurnDelayedTriggers({
      ...myEndState,
      hand: myHandEND,
      trash: myTrashAfterCoinCheck,
      field: myFieldAfterCoinCheck,
      energy: myEnergyEND2,
      turn_end_energy_trash_targets: undefined,
      ...(myLrigTrashTEFT ? { lrig_trash: myLrigTrashTEFT } : {}),
      ...(myLrigDeckReturned2.length > 0
        ? { lrig_deck: [...myEndState.lrig_deck, ...myLrigDeckReturned2] } : {}),
      // §6.4 O-10（続き509）＝手札へ戻す分は `myHandEND` の**後**に足す（上限チェックは既に済んでいる）。
      ...(myHandReturnedEND2.length > 0 ? { hand: [...myHandEND, ...myHandReturnedEND2] } : {}),
      turn_end_draw_count: undefined,
      end_turn_effects_resolved: undefined, // マーカーをクリア（次ターンの解決に持ち越さない）
      // abilities_removed / keyword_abilities_removed のクリアと「次のターン」予約の昇格は
      // clearTurnEndScopedState に集約した（§6.4 O-3）。ここで個別に空へ倒すと予約を握り潰す。
      actions_done: [],
      last_effect_draw_source: undefined, // 効果ドローの原因カードをリセット（drawBySourceStory）
      pending_crashed_cards: [], pending_crash_source_card_nums: [], crash_source_card_num: undefined, pending_crash_causes: [], crash_cause: undefined,
      prevent_next_damage: undefined, prevent_next_damage_reservations: undefined, damage_replace_mill: undefined, life_crash_replacements: undefined,
      // LIFE_BURST_DOUBLE の2キーは clearTurnEndScopedState へ集約（CPU／強制終了も同じ funnel）。
      lrig_granted_auto_effects: clearTurnGrantedLrigAbilities(my).lrig_granted_auto_effects, banish_redirect: undefined,
      banish_redirect_target_nums: undefined,
      banish_redirect_battle_target_nums: undefined,
      banish_redirect_power0_target_nums: undefined,
      banish_redirect_to_hand: undefined, banish_redirect_to_exile: undefined, power0_banish_to_trash: undefined, power0_banish_to_trash_opp_only: undefined,
      banish_redirect_by_source_nums: undefined,
      next_assist_grow_mods: undefined,                 // §5.3 `O-180`
      banish_redirect_by_source_effect_nums: undefined, // §5.3 `O-210`
      banish_redirect_once_source_nums: undefined,      // §5.3 `O-210`
      double_power_minus_sources: undefined,
      suppress_life_burst: undefined, suppress_life_burst_once_source: undefined, prevent_lrig_damage: undefined,
      prevent_defeat: undefined, prevent_defeat_signi_level_lte: undefined,
      declared_number: undefined,
      declared_class: undefined, hand_signi_guard_enabled: undefined,
      lrig_limit_mod: undefined, prevent_opp_guard: undefined,
      draw_limit: undefined, card_class_overrides: undefined,
      signi_color_overrides: undefined, signi_zone_blocks: undefined,
      attacked_signi_ids: undefined, signi_attack_once_limit: undefined, signi_attack_each_once_limit: undefined,
      signi_attack_cost: undefined,
      lrig_attack_remaining: undefined, suppress_center_on_play: undefined,
      crash_to_trash_instead: undefined, crash_to_trash_next_crash_only: undefined, negate_opp_attacks: undefined,
      all_cont_effects_negated: undefined, banish_to_trash_by_self: undefined,
      coin_condition_signi_instances: undefined,
      deck_signi_level_override: undefined,
      reduce_next_on_play_cost: undefined, optional_discard_guard_enabled: undefined,
      turn_end_field_trash_targets: undefined,
      turn_trigger_3rd_plant_down: undefined,
      turn_plant_down_count: undefined,
      turn_hand_discarded_count: undefined, turn_signi_returned_to_hand: undefined, turn_arts_used: undefined, turn_arts_used_names: undefined, turn_arts_used_colors: undefined, turn_pieces_used_names: undefined,
      is_betting_this_effect: undefined, is_boosting_this_effect: undefined, last_discarded_signi_power: undefined, last_discarded_signi_level: undefined,
      last_discarded_signi_class: undefined,      // §5.3 `O-328`: レベルと同じ寿命へ揃える
      cancel_current_signi_attack: undefined, signi_attack_cancelled_by_own: undefined, cancel_current_lrig_attack: undefined, no_damage_current_signi_attack: undefined,
    })));
    // 相手のアップ処理
    const opKey = isHost ? 'guest_state' : 'host_state';
    // 遅延自己除外は非ターンプレイヤー側にも適用（doPhaseAdvance 側と同じ。手札上限超過経由でも落とさない）
    const opTurnEnd = resolveTurnEndForOtherPlayer(opEndState, battleCardMap);
      if (opTurnEnd.logs.length > 0) appendBattleLogs(opTurnEnd.logs.map(l => `相手の${l}`));
      const opState = opTurnEnd.state;
    // §6.4 O-3: 交代判定は `doPhaseAdvance` 側と**同じ1関数**（軸を足すときもここではなく関数へ）。
    const handoverED = resolveTurnHandover(my, opState);
    // 🔴§5.6 `C-9`＝アップを受けるのは次にターンを行うプレイヤー（`doPhaseAdvance` 側と同じ規則）。
    const upOpponentED = upPhaseRecipient(handoverED.keepTurn) === 'opponent';
    const upPatchED: Partial<ReturnType<typeof upPhasePatch>> = upOpponentED ? upPhasePatch(opState, collectInfectedNoUpZones(opState, newMyState, effectsMap, battleCardMap)) : {};
    if (upPatchED.lrig_upkeep_condition) appendBattleLogs(['相手のセンタールリグにはアップ条件がある（支払わないかぎりアップしない）']);
    const opFinalState = handoverED.consumeOpponent(clearEndOfTurnDelayedTriggers(activateNextTurnSigniZoneBlocks(activateNextTurnDeployCountLimit(clearTurnEndScopedState({
      ...clearNextTurnPlayerState(opState), // 🆕2026-10-21＝相手側の後始末は3経路共通の1本（`nextTurnPlayer.ts`）
      ...upPatchED,
    }), !handoverED.keepTurn).state, !handoverED.keepTurn)));
    // 追加ターン / 相手のターンスキップ / ターンプレイヤー交代
    // ⚠ 交代しない場合は active_user_id を書かず据え置く（＝BEGIN_NEXT_TURN の activeUserId 省略）。
    let nextActiveUserId: string | undefined;
    if (handoverED.keepTurn) {
      newMyState = activateNextTurnSigniZoneBlocks(
        activateNextTurnDeployCountLimit(handoverED.consumeTurnEnder(newMyState)).state);
      // §5.6 `C-9`＝次のターンも自分＝**自分がアップフェイズを迎える**。
      newMyState = { ...newMyState, ...upPhasePatch(newMyState,
        collectInfectedNoUpZones(newMyState, opFinalState, effectsMap, battleCardMap)) };
      if (handoverED.log) appendBattleLogs([handoverED.log]);
    } else {
      nextActiveUserId = (isHost ? bs.guest_id : bs.host_id) as string;
      newMyState = handoverED.consumeTurnEnder(newMyState); // 🆕2026-12-24＝「次の対戦相手のターンの間」の予約を有効にする
    }

    await persist.commit(reduceBattle(bs, {
      type: 'BEGIN_NEXT_TURN', activeUserId: nextActiveUserId,
      myKey: stateKey, myState: newMyState,
      opp: { key: opKey, state: opFinalState },
    }));

    closeEndDiscard();
  } finally {
    setLoading(false);
  }
}
