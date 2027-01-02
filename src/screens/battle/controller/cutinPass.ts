import { abilitySourcePatch, lingeringSourceOf } from '../effects/abilitySourceOf';
import type {PlayerState, PendingEffect, StackEntry} from '../../../types';
import {executeEffect, applyRefreshOnDone, withDeclaredSpellTargets} from '../../../engine/effectExecutor';
import {initStack, pushToStack} from '../../../engine/effectStack';
import {pendingRespondsOpponent} from '../../../engine/execUtils';
import {buildSpellExecCtx, ensureSpellUseTriggers} from './spellUse';
import {parseGrowCost} from '../cost/costs';
import type {PerformCtx} from './performCtx';
import {fieldPlacementOnPlayOpts} from './stackResolve';
import {reduceBattle} from './battleController';
import { holdUsingCard, releaseUsingCard } from '../../../engine/usingCards';
import {finalizeUsedCardPlacement, type UsedCardPlacement} from '../play/spellPlacement';
import {closeSpellCheckZone, consumeSpellNegationThisTurn, consumeCounterableSpellThisTurn} from '../phase/turnScopedState';


/** 画面だけが持つもの（カットインの UI・グロウのモーダル・ピースの解決）。 */
export interface CutinPassUi {
  closeCutin: () => void;
  /** カットイン待ちのピースを解決する（画面の `resolvePendingPiece`）。 */
  resolvePendingPiece: () => Promise<void>;
  /** 画面の操作ロック。 */
  loading: boolean;
}

// 🆕§5.7 `S-5c` 第3段（2026-09-18）＝相手のスペル／ピースへのカットインを見送る（`handleCutinPass`・194行）を `BattleScreen` から**逐語で移設**。
export async function handleCutinPass(c: PerformCtx, ui: CutinPassUi): Promise<void> {
  // ── 注入された材料を**画面と同じ名前**で取り出す（下の本体は画面から逐語で移設＝名前を変えない）──
  // 効果で使ったスペルの「使用したとき」は窓が開いた後の最初の処理で集める（`ensureSpellUseTriggers`）。
  c = ensureSpellUseTriggers(c);
  const { bs, cardMap: battleCardMap, effectsMap } = c;
  const user = { id: c.userId };
  const persist = { commit: c.io.commit };
  const appendBattleLogs = c.io.appendLogs;
  const setLoading = c.io.setLoading;
  const collectBoardDiffTriggers = c.collectBoardDiff;
  const { closeCutin, resolvePendingPiece, loading } = ui;

  if (!bs.pending_spell || loading) return;
  setLoading(true);
  closeCutin();
  try {
    // §6.4 O-10（続き518）＝ピース応答窓のパス＝**使われたピースをそのまま解決する**
    // （スペルの解決経路 `executeEffect`＋`FINISH_SPELL` とは別物なので先に分岐する）。
    if (bs.pending_spell.kind === 'piece') { await resolvePendingPiece(); return; }
    const { caster_id, card_num, from_lrig_deck, effect_use } = bs.pending_spell;
    const casterIsHost = caster_id === bs.host_id;
    let casterState = casterIsHost ? bs.host_state : bs.guest_state;
    let nonCasterState = casterIsHost ? bs.guest_state : bs.host_state;
    // 🆕2026-12-04＝カットインの「選んだ肢」で打ち消されたスペル（`counterable_spell_this_turn`）＝**解決しない**。
    //   置き場へは打ち消した時点で移してある（`COUNTER_SPELL`）。打ち消されなかったら印を消して普通に解決する。
    const csMark = casterState.counterable_spell_this_turn;
    if (csMark) {
      casterState = consumeCounterableSpellThisTurn(casterState);
      if (csMark.countered && csMark.cardNum === card_num) {
        await persist.commit(reduceBattle(bs, {
          type: 'FINISH_SPELL',
          casterKey: casterIsHost ? 'host_state' : 'guest_state',
          casterState,
          other: { key: casterIsHost ? 'guest_state' : 'host_state', state: nonCasterState },
        }));
        return;
      }
    }
    // 🆕§5.3 `O-582`＝**効果で使ったスペル**の行き先を決める（札は処理が終わるまでチェックゾーンに置く＝`holdUsingCard`）。
    //   持ち主＝`effect_use.owner`（相手のスペルを使ったなら相手のトラッシュ）／`exile`＝ゲームから除外。
    if (effect_use) {
      const put = (st: PlayerState): PlayerState => effect_use.exile
        ? { ...st, excluded: [...(st.excluded ?? []), card_num] }
        : { ...st, trash: [...st.trash, card_num] };
      if (effect_use.owner === 'other') nonCasterState = put(nonCasterState);
      else casterState = put(casterState);
      [casterState, nonCasterState] = holdUsingCard(closeSpellCheckZone(casterState), nonCasterState, card_num, { marked: true });
    }
    // 使用後の置き場所: フェゾーネマジック等（ルリグデッキ由来）はゲームから除外、通常スペルはトラッシュへ
    const spellPlacement: UsedCardPlacement | undefined = effect_use ? undefined : from_lrig_deck ? 'lrig_trash' : 'trash';
    // 🔴2026-12-24＝打ち消されたときもクラフトは除外（`finalizeUsedCardPlacement`）。旧＝ルリグトラッシュに置いたまま残った。
    const placeUsedSpell = (s: PlayerState): PlayerState => finalizeUsedCardPlacement(s, card_num, spellPlacement, battleCardMap);
    // NEGATE_SPELL: casterStateにspell_negated_this_turnがあればコスト合計5以下のスペルを打ち消す
    // ただし next_spell_uncounterable（WX04-008）があれば打ち消されない
    if (casterState.spell_negated_this_turn && !casterState.next_spell_uncounterable) {
      const spellCard = battleCardMap.get(card_num);
      const spellTotalCostNS = parseGrowCost(spellCard?.Cost ?? '').reduce((s, c) => s + c.count, 0);
      if (spellTotalCostNS <= 5) {
        const spellNameNS = spellCard?.CardName ?? card_num;
        const negatedCasterState = consumeSpellNegationThisTurn(placeUsedSpell(casterState));
        appendBattleLogs([`[スペル打ち消し] ${spellNameNS}（コスト${spellTotalCostNS}）が打ち消された`]);
        await persist.commit(reduceBattle(bs, {
          type: 'FINISH_SPELL',
          casterKey: casterIsHost ? 'host_state' : 'guest_state',
          casterState: negatedCasterState,
          other: { key: casterIsHost ? 'guest_state' : 'host_state', state: nonCasterState },
        }));
        return;
      }
    }

    // 保護スペル（next_spell_uncounterable）はこの解決で消費＝フラグをクリア
    // 🆕2026-12-05 §5.3 `O-581`＝使用宣言時に選んだモードを解決へ渡す（最初の `CHOOSE` が使い切る）。
    // 🆕2026-12-16＝打ち消されなかった打ち消しの印（`NEGATE_SPELL`）もここで使い切る（残すと次のスペルが打ち消される）。
    const resolved: PlayerState = { ...(casterState.spell_negated_this_turn ? consumeSpellNegationThisTurn(casterState) : casterState), next_spell_uncounterable: undefined,
      declared_modes: bs.pending_spell.declared_modes ? [...bs.pending_spell.declared_modes] : casterState.declared_modes };

    // スペル効果を発火（casterがowner）
    const effects = effectsMap.get(card_num) ?? [];
    const spellEff = effects.find(e => e.effectType === 'ACTIVATED');
    if (!spellEff) {
      await persist.commit(reduceBattle(bs, {
        type: 'FINISH_SPELL',
        casterKey: casterIsHost ? 'host_state' : 'guest_state',
        casterState: finalizeUsedCardPlacement(resolved, card_num, spellPlacement, battleCardMap),
        // 🆕§5.3 `O-582`＝相手のスペルを使った場合、持ち主（相手）のトラッシュへ置いた盤面も書く。
        ...(effect_use?.owner === 'other' ? { other: { key: casterIsHost ? 'guest_state' as const : 'host_state' as const, state: nonCasterState } } : {}),
      }));
      return;
    }

    const spellWho = caster_id === user.id ? '自分' : '相手';
    const spellName = battleCardMap.get(card_num)?.CardName ?? card_num;
    // 🆕2026-12-16（WX03-030 の報告）＝行為者はスペルの使用者（CPU が見送ると旧＝CPU の行になっていた）。
    appendBattleLogs([`[${spellWho}] ${spellName}を使用`], { actor: caster_id });
    // 🆕2026-12-21 §5.3 `O-602`＝ctx の組み立ては使用時の対象の宣言（`performSpell`）と同じ関数。
    // 使用時に宣言した対象は、ここで取り出して効果に渡す（盤面には残さない）。
    const { declared_spell_targets: declaredTargets, ...resolvedRest } = resolved;
    const ctx = buildSpellExecCtx(c, bs.pending_spell, spellEff, resolvedRest, nonCasterState);
    let result = executeEffect(withDeclaredSpellTargets(spellEff, declaredTargets), ctx);
    // 宣言は解決のあいだだけ（使われなかった宣言を盤面に残さない）。⚠対話で止まった場合は最初の `CHOOSE` で使い切っている。
    result = { ...result, ownerState: { ...result.ownerState, declared_modes: undefined, ...(result.done ? { declared_mode_targets: undefined } : {}) } };
    // 🔴2026-12-08（リフレッシュの確認）＝**スペルをトラッシュに置いてからリフレッシュ**（公式FAQ＝「デッキ0枚のまま可能な限り
    //   解決し、スペルをトラッシュに置いてからリフレッシュ」＝スペルとコストは新しいデッキに入る）。旧＝リフレッシュの後に置いていた
    //   （スペルだけ新しいデッキに入らずトラッシュに残る・トラッシュ0枚のときは保留になる）。
    if (result.done) result = { ...result, ownerState: finalizeUsedCardPlacement(result.ownerState, card_num, spellPlacement, battleCardMap) };
    if (result.done && effect_use) {
      const [ownerState, otherState] = releaseUsingCard(result.ownerState, result.otherState, card_num);
      result = { ...result, ownerState, otherState };
    }
    result = applyRefreshOnDone(result, battleCardMap); // デッキ0枚→リフレッシュ（効果1つの解決後）
    // 🔴engine の本文は使用者の視点＝見送った側（相手・CPU を動かす人間）が書くときは入れ替えて保存する（`toWriterPerspective`）。
    if (result.logs.length > 0) appendBattleLogs(result.logs, { actor: caster_id, perspective: true });
    const casterAfter = result.ownerState;
    // 🆕2026-12-21（公式FAQ 05_09）＝「スペルを使用したとき」は**使用時に誘発済み**（`use_triggers`）＝預かりは窓が閉じる書き込みで `reduceBattle` が積む。
    //   🔴旧＝解決したあとに集めていた＝打ち消されたスペルでは誘発せず、スペルの解決で場に出たシグニの能力まで誘発した。
    const spellUseEntries: StackEntry[] = [];
    let hostState  = casterIsHost ? casterAfter : result.otherState;
    let guestState = casterIsHost ? result.otherState : casterAfter;
    // === 盤面差分トリガーの統合収集（§5.3 `O-135`・2026-08-29）===
    // 🔴**旧実装はここで ON_PLAY／ON_BLOOM／ON_DECK_SHUFFLED／ON_REFRESH の4族だけを手書きで収集していた。**
    //   スペル解決経路は `resolveStackNext` の中央 diff を1度も通らないので、**それ以外の全族**
    //   （ON_BANISH 166効果／ON_TRASH 105／ON_LEAVE_FIELD 71／ON_ZONE_MOVED 21／ミル 17／ドロー 13／
    //   ON_ENERGY_CHARGE 12／ON_HAND_ADDED 9／ダウン・凍結・エナ・ライフ・パワー減少…）は
    //   **スペルがその変化を起こしても watcher が1件も誘発しなかった**（golden も census も緑のまま）。
    //   実測＝スペル391カードのうち BANISH 130／TRASH 105／DRAW 72／BOUNCE 29 が該当する。
    // 🔑**中央 diff へ一本化できたのは、手書きの4族が中央 diff の同名ブロックと同一コードだったから**＝
    //   ON_PLAY 自身分は `collectPlacedSelfOnPlay`／`suppressOnPlay` の opt-in で同じく制御され、
    //   `placeSourceIsSigni` も `causeSourceCardNum`（＝`card_num`）から同じ式で決まる。
    //   ⇒ **二重 collection は起きない**（登録票が懸念していた点は、実装を読むと既に解けていた）。
    // ⚠**`result.done` で分岐しない**＝`!done`（対話待ち）でこの段が確定させた盤面変化も収集する。
    //   resume 経路が同じ理由で `midBd` を持っているのと同型で、こちらだけ落としていた
    //   （resume 側の before は**ここで commit した state**なので、拾い直す機会は二度と来ない）。
    {
      const bdSpell = collectBoardDiffTriggers(hostState, guestState, {
        causeOwnerId: caster_id,
        causeSourceCardNum: card_num,
        fieldTrashCostCards: result.fieldTrashCostCards,
        ...fieldPlacementOnPlayOpts(spellEff),
      });
      spellUseEntries.push(...bdSpell.entries);
      hostState = bdSpell.hostState;
      guestState = bdSpell.guestState;
    }
    const existingStackSU = bs.effect_stack ?? null;
    await persist.commit(reduceBattle(bs, {
      type: 'RESOLVE_EFFECT_STEP', lingeringSource: lingeringSourceOf(caster_id, card_num, spellEff.effectId, result), hostState, guestState, clearPendingSpell: true,
      effectStack: spellUseEntries.length > 0
        ? (existingStackSU ? pushToStack(existingStackSU, spellUseEntries) : initStack(bs.active_user_id ?? user.id, spellUseEntries))
        : undefined,
      // 🆕2026-12-05（`V-321` の実機で発見）＝「対戦相手は手札を２枚捨てる」のような**相手が答える対話**は答える人を相手にする
      //   （`stackResolve` と同じ `pendingRespondsOpponent`）。🔴旧＝入れていなかった＝使った側の画面に相手の手札の選択が出て、CPU は答えずに止まった。
      pending: result.done ? null : ({ sourcePlayerId: caster_id, sourceCardNum: card_num, effectId: spellEff.effectId, interaction: result.pending, ...abilitySourcePatch(result), spellPlacement,
        ...(pendingRespondsOpponent(result.pending) ? { respondPlayerId: caster_id === bs.host_id ? bs.guest_id : bs.host_id } : {}), ...(result.storedTargetCards ? { storedTargetCards: result.storedTargetCards } : {}) } satisfies PendingEffect),
    }));
  } finally {
    setLoading(false);
  }
}
