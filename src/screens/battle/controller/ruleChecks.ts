import { powerZeroBeforeStack, powerZeroFingerprint } from '../rules/powerZeroRule';
import { powerZeroBanishCandidates } from './resolveSigniBattle';
import { energyAddedIo } from './energyAddedCommit';
import { isZoneFrozen } from '../../../engine/cheerZoneView';
import { aliveKeywordGrants, gainsEnergyToDeckBottom, collectBanishPreventShield, consumeBanishPreventShield, banishShieldContenders, BANISH_SHIELD_PICK, calcFieldPowers, calcContinuousSigniMutations, settleContinuousLrigLoss, collectBanishEffectProtectedSigni, banishRedirectAppliesFrom, banishRedirectFrontMatches, banishRedirectHolders, checkActiveCondition , divertRestrictedEnergyPlacements} from '../../../engine/effectEngine';
import { cardOf, removeFromField, refreshPlayersIfDeckEmpty, applyRuleBanishLeaveSubstitute } from '../../../engine/effectExecutor';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { collectSigniDownUpTriggers as pureCollectSigniDownUpTriggers, recordSigniDownedThisTurn, collectBanishTriggers as pureCollectBanishTriggers, collectLeaveFieldTriggers as pureCollectLeaveFieldTriggers, collectPowerZeroTriggers as pureCollectPowerZeroTriggers, collectRefreshTriggers as pureCollectRefreshTriggers, collectTrashTriggers as pureCollectTrashTriggers, collectAnyZoneTrashSelfTriggers as pureCollectAnyZoneTrashSelfTriggers } from '../../../engine/triggerCollect';
import type { BanishDestination, EffectStack, PlayerState, RuleLeaveOption, StackEntry } from '../../../types';
import { detectNewlyDowned } from '../../../engine/boardDiff';
import { recordEnergyPlacements } from '../../../engine/energyPlacement';
import { enforceResonaZoneRule, resonaLeaveDestination } from '../../../engine/resonaZone';
import { hasBanishResist } from '../../../utils/keywords';
import { consumeOnceDelayedTriggers } from '../effects/delayedTrigger';
import { refreshForcesTurnEnd, refreshTurnEndDiscardCount } from '../phase/refreshTurnEnd';
import { attackPhaseEndStep } from '../attack/attackPhaseEnd';
import { cpuLrigLevelOf, pickCpuHandLimitDiscards } from '../cpu/cpuHandLimit';
import { applyForcedTurnEnd } from '../phase/turnScopedState';
import { isSelectedPowerZeroBanishRedirect } from '../battleUtils';
import { withLeaveTriggers } from '../cost/costBoardTriggers';
import { applyLimitExcessTrash, planLimitExcess, pickLimitExcessZone, planRestrictionLoss, limitExcessReason, isLimitSettled, settledLevelsOf, limitRuleBeforeStack } from '../rules/limitExcess';
import { acceExcessOf, trashExcessAcce } from '../rules/acceExcess';
import { lrigTypeClashOf, pickLrigTypeClashSide, trashAssistLrigs, type AssistSide } from '../attack/lrigTypeClash';
import { resolveLrigAttackContinuation } from '../attack/attackNegation';
import { CPU_PLAYER_ID } from '../battleUtils';
import { reduceBattle, type PlayerStateKey } from './battleController';
import { BANISH_DESTINATION_SHORT, battleBanishDestinationOptions, cpuPickBanishDestination } from '../attack/battleBanishDestination';
import { cpuPickRuleLeave } from '../rules/ruleLeaveChoice';
import type { PerformCtx } from './performCtx';
import { attackWaitsForTriggers } from './justFlags';
import { acAll } from '../../../engine/effectConditions';
import { withLogActor } from '../log/logPerspective';

/**
 * 🆕**盤面が動くたびに回る「ルール処理」8本**（§5.7 `S-5d` 第3段・2026-09-19）。
 *
 * ■ **なぜここへ出すか**＝この8本は `BattleScreen` の `useEffect` から回っており、
 *   **人間も CPU も区別せず盤面全体にかかる**（パワー0以下のバニッシュ・リミット超過・リフレッシュ …）。
 *   ヘッドレスの対戦ループ（`headlessMatch.ts`）は**この8本を回さないと盤面が止まる**ので、
 *   画面の `useEffect` に残したままでは CPU 同士の自己対戦が1ターンも回らない。
 * ■ **中身は逐語移設**＝読み替えているのは**材料の取り出し方だけ**で、
 *   `bs` / `my` / `op` / `persist` / `appendBattleLogs` … は**画面と同じ名前**に束ね直してある。
 *
 * ⚠**二重処理を止める指紋（`last*KeyRef`）は呼び出し側が持つ**＝画面は `useRef`、
 *   ヘッドレスはただのオブジェクト（`createRuleCheckMemo()`）。
 *   🔴**毎回新しく作らない**＝指紋が毎回空になると同じルール処理を何度も書き込む（盤面が壊れる）。
 */

/** 二重処理防止の指紋置き場（画面の `useRef` 群と同じ形）。 */
export interface RuleCheckMemo {
  lastBanishedKeyRef: { current: string };
  lastContMutationKeyRef: { current: string };
  lastRefreshTurnEndKeyRef: { current: string };
  lastDeferredRefreshKeyRef: { current: string };
  lastLimitExcessKeyRef: { current: string };
  /**
   * 🆕§5.3 `O-539`＝**前回のルール処理での限定条件の満たし具合**（持ち主の state キー → シグニ → 満たしていたか）。
   * 「変動したときだけ落とす」（`planRestrictionLoss`）の前回値。⚠DB には書かない＝読み込み直し・手を戻すと空＝落とさない側。
   */
  restrictionMatchedRef: { current: Partial<Record<string, Map<string, boolean>>> };
  /** リミットを超えていなかった最後のチェックでのシグニのレベル（持ち主の state キーごと・`planLimitExcess` の `prevLevels`）。 */
  settledLevelsRef: { current: Partial<Record<string, Map<string, number>>> };
}

/** ルール処理で場を離れた1体（誘発は全部を離してから集める）。 */
type LeftByRule = { num: string; ownerId: string; ownerIsHost: boolean; prev: PlayerState; zoneIdx: number; under: string[];
  /** パワーが0以下になったシグニ自身ではない（身代わりにバニッシュされた）。 */ notZeroed?: boolean };

export function createRuleCheckMemo(): RuleCheckMemo {
  return {
    lastBanishedKeyRef: { current: '' }, lastContMutationKeyRef: { current: '' },
    lastRefreshTurnEndKeyRef: { current: '' }, lastDeferredRefreshKeyRef: { current: '' },
    lastLimitExcessKeyRef: { current: '' },
    restrictionMatchedRef: { current: {} }, settledLevelsRef: { current: {} },
  };
}

/** メモの写し（対戦を途中から枝分かれさせる計測用）。🔴項目を1つずつ書き写さない＝項目が増えたとき、写し漏れで枝の側だけ例外になる。 */
export const cloneRuleCheckMemo = (m: RuleCheckMemo): RuleCheckMemo => structuredClone(m);

/** 画面だけが持つもの（ヘッドレスは `loading:false` と自分の memo を渡す）。 */
export interface RuleChecksUi {
  /** 画面の操作ロック（多重クリック防止）。ヘッドレスは `false`。 */
  loading: boolean;
  /** CPU 対戦か（ログの主語と、CPU の盤面を自動で解くかの分岐）。 */
  isCpuBattle: boolean;
  memo: RuleCheckMemo;
  /**
   * 🆕2026-10-23＝2回目のリフレッシュでターンを終える前の手札調整を**自分で選ぶ**画面の口（捨てる枚数）。
   * 無ければ（ヘッドレス）CPU の捨て順で自動。
   */
  openRefreshEndDiscard?: (count: number) => void;
  /** 2027-01-03＝自分のターンのフェイズを進める（「このアタックフェイズを終了する」）。ヘッドレスは渡さない（`cpuTurn` が進む）。 */
  advancePhase?: () => Promise<void>;
}

export function makeRuleChecks(c: PerformCtx, p: RuleChecksUi) {
  // ── 注入された材料を**画面と同じ名前**で取り出す（下の本体は画面から逐語で移設＝名前を変えない）──
  const bs = c.bs;
  const loading = p.loading;
  const setLoading = c.io.setLoading;
  const persist = { commit: energyAddedIo(c.io, c.bs, c.trigCtx).commit };
  const appendBattleLogs = c.io.appendLogs;
  const flushBattleLogs = c.io.flushLogs;
  const user = { id: c.userId };
  const isHost = c.isHost;
  const effectsMap = c.effectsMap;
  const battleCardMap = c.cardMap;
  const battleCards = c.cards;
  const mkTrigCtx = c.trigCtx;
  const isCpuBattle = p.isCpuBattle;
  const my = isHost ? bs.host_state : bs.guest_state;
  const op = isHost ? bs.guest_state : bs.host_state;
  const isMyTurn = bs.active_user_id === user.id;
  const { lastBanishedKeyRef, lastContMutationKeyRef, lastRefreshTurnEndKeyRef,
    lastDeferredRefreshKeyRef, lastLimitExcessKeyRef, restrictionMatchedRef, settledLevelsRef } = p.memo;
  // ── 画面にあった薄いラッパ（逐語）──
  const collectTrashTriggers = (
    trashedCardNum: string,
    trashedPlayerId: string,
    afterHostState: PlayerState,
    afterGuestState: PlayerState,
    causeByOpponent = false,
    byCostOrEffect = true,
    byEffectCause = true,
    resonaConditionCardNum?: string,
  ): { entries: StackEntry[]; usedHostIds: string[]; usedGuestIds: string[] } =>
    pureCollectTrashTriggers(mkTrigCtx(), trashedCardNum, trashedPlayerId, afterHostState, afterGuestState, causeByOpponent, byCostOrEffect, byEffectCause, resonaConditionCardNum);
  const collectBanishTriggers = (
    banishedCardNum: string,
    banishedPlayerId: string,
    afterHostState: PlayerState,
    afterGuestState: PlayerState,
    prevOwnerState?: PlayerState,
    cause?: { ownerId: string; sourceCardNum?: string },
    battleAttackerNum?: string,
    simultaneous?: readonly string[],
  ): { entries: StackEntry[]; usedHostIds: string[]; usedGuestIds: string[] } =>
    pureCollectBanishTriggers(mkTrigCtx(), banishedCardNum, banishedPlayerId, afterHostState, afterGuestState, prevOwnerState, cause, battleAttackerNum, simultaneous);
  // 🆕2026-12-06（§5.8 `WD14-011`／`WXEX2-51`）＝ルール処理で場を離れたときの【自】（「このシグニが場を離れたとき」ほか）。
  //   🔴旧＝ルール処理（パワー0以下・【常】のバニッシュ）は ON_BANISH しか集めず、**「場を離れたとき」は一度も誘発しなかった**。
  const collectLeaveFieldTriggers = (
    leftCardNum: string, leftUnder: string[], leftPlayerId: string, afterHostState: PlayerState, afterGuestState: PlayerState,
    causeOwnerId: string | undefined, leftBeforeState: PlayerState, leftZoneIdx: number, leftWatchers: readonly string[], byCostOrEffect?: boolean,
  ): { entries: StackEntry[]; usedHostIds: string[]; usedGuestIds: string[] } =>
    pureCollectLeaveFieldTriggers(mkTrigCtx(), leftCardNum, leftUnder, leftPlayerId, afterHostState, afterGuestState, causeOwnerId, leftBeforeState, leftZoneIdx, leftWatchers, byCostOrEffect);
  const collectPowerZeroTriggers = (zeroedCardNum: string, zeroedOwnerId: string, afterHostState: PlayerState, afterGuestState: PlayerState): { entries: StackEntry[]; usedHostIds: string[]; usedGuestIds: string[] } =>
    pureCollectPowerZeroTriggers(mkTrigCtx(), zeroedCardNum, zeroedOwnerId, afterHostState, afterGuestState);
  const collectRefreshTriggers = (
    controllerId: string,
    controllerState: PlayerState,
    otherState: PlayerState,
    refreshedByController: number,
    refreshedByOpp: number,
  ): { entries: StackEntry[]; usedOncePerTurnIds: string[]; firedOnceDelayed: boolean } =>
    pureCollectRefreshTriggers(mkTrigCtx(), controllerId, controllerState, otherState, refreshedByController, refreshedByOpp);

  // ON_ATTACK_LRIG解決後にガード応答をセット（pending_lrig_attackフラグをクリアしてlrig_attackedをセット）
  const resolvePendingLrigAttack = async () => {
    if (!my.pending_lrig_attack) return;
    if (attackWaitsForTriggers(my, op)) return;   // シグニのバトルと同じ＝誘発する【自】が先（報告 cad2d72d）
    if (loading) return;
    const myKey = isHost ? 'host_state' : 'guest_state';
    const opKey = isHost ? 'guest_state' : 'host_state';
    setLoading(true);
    try {
      // 🆕**進行中のルリグアタックの無効化**（意味照合 段2・`WXDi-P09-036-E1`）＝
      //   `ON_ATTACK_LRIG` で立った `cancel_current_lrig_attack` はここが唯一の消費地点。
      const contLA = resolveLrigAttackContinuation(my, op);
      if (contLA.cancelled) {
        appendBattleLogs([`${cardOf(battleCardMap, my.pending_lrig_attack_num ?? my.field.lrig.at(-1) ?? '')?.CardName ?? 'ルリグ'}のアタックは無効化された`]);
      }
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: myKey, myState: contLA.attacker, opp: { key: opKey, state: contLA.defender } }));
    } finally {
      setLoading(false);
    }
  };
  // ダブルクラッシュ等による追加ライフクラッシュ（バースト後に自動発動）
  // 同時クラッシュで先にライフから取り出したカードを check にセットして処理する
  const triggerPendingCrash = async () => {
    const pendingCards = my.pending_crashed_cards ?? [];
    if (!pendingCards.length || my.field.check || loading) return;
    setLoading(true);
    try {
      const stateKey = isHost ? 'host_state' : 'guest_state';
      const [nextCard, ...remaining] = pendingCards;
      const [nextSource, ...remainingSources] = my.pending_crash_source_card_nums ?? [];
      const newMyState: PlayerState = {
        ...my,
        pending_crashed_cards: remaining,
        pending_crash_source_card_nums: remainingSources,
        crash_source_card_num: nextSource ?? undefined,
        field: { ...my.field, check: nextCard },
      };
      const crashedName = battleCardMap.get(nextCard)?.CardName ?? nextCard;
      appendBattleLogs([`ダブルクラッシュ：ライフクロスをクラッシュ（${crashedName}）`]);
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: stateKey, myState: newMyState }));
    } finally {
      setLoading(false);
    }
  };

  /** 🆕2026-12-26（§5.3 `O-621`）＝同時にバニッシュされるシグニのうち守る1体の選択肢（選ぶ必要が無い・もう選んだ・CPU＝`null`）。 */
  const shieldPickAsk = (owner: PlayerState, other: PlayerState, isOwnerTurn: boolean, victims: readonly string[], isCpu: boolean): RuleLeaveOption[] | null => {
    if (isCpu) return null;   // CPU は並びの最初の1体を守る
    const group = banishShieldContenders(owner, other, isOwnerTurn, battleCardMap, effectsMap, victims);
    const picked = owner.leave_substitute_choices?.[BANISH_SHIELD_PICK];
    if (!group || (picked !== undefined && group.includes(picked))) return null;
    return group.map(n => ({ key: n, label: `${battleCardMap.get(n)?.CardName ?? n}（${['左', '中央', '右'][owner.field.signi.findIndex(s => s?.at(-1) === n)] ?? 'チアゾーン'}）を守る`, stays: true, mandatory: true }));
  };

  // パワー0以下シグニの自動バニッシュ処理
  const checkAndBanishPowerZero = async () => {
    if (!bs || loading || bs.global_phase !== 'PLAYING') return;
    // カードマスタ（cards）が未ロードだと battleCardMap が空になり、全シグニのパワーが
    // 取得できず parseInt('0')=0 と誤判定され、盤面全体を誤バニッシュしてDBに書き込んでしまう。
    // リロード直後にカードデータfetchが未完了のまま battle_state を購読すると発生するため、
    // カードデータが揃うまでルール処理（破壊的書き込み）を一切行わない。
    if (battleCardMap.size === 0) return;
    if (bs.pending_effect) return;
    // 🆕2026-12-23（§5.3 `O-612`）＝スタックが残っていても、次の誘発の前に片付ける。
    if (bs.effect_stack && !powerZeroBeforeStack(bs, battleCardMap, effectsMap, lastBanishedKeyRef)) return;

    const isMyTurnLocal = bs.active_user_id === bs.host_id;
    const powers = calcFieldPowers(bs.host_state, bs.guest_state, isMyTurnLocal, effectsMap, battleCardMap, bs.turn_phase);

    // バニッシュ候補を先に収集して指紋で二重処理を防ぐ（画面・CPU と同じ候補関数）
    const candidates = powerZeroBanishCandidates(bs, bs.host_state, bs.guest_state, effectsMap, battleCardMap);
    // 🔴2026-10-20＝**候補が0件になったら指紋を消す**。旧＝指紋を対戦中ずっと持ち続けたため、
    //   一度パワー0でバニッシュされた個体（同じ instance ID）が後で場に戻り、再びパワー0になると
    //   「処理済み」と見なされて**二度とバニッシュされなかった**（CPU 側は毎回ここを呼んで戻る＝自己対戦で STALL）。
    //   ⚠`updated_at` を指紋に入れる形にはしない＝置換で場に残る個体を毎回処理し直して無限ループになりうる。
    if (candidates.length === 0) { lastBanishedKeyRef.current = ''; return; }

    const candidateKey = powerZeroFingerprint(bs, candidates);
    if (candidateKey === lastBanishedKeyRef.current) return; // DB伝播待ち中の二重処理をスキップ
    lastBanishedKeyRef.current = candidateKey;

    let hostState  = bs.host_state;
    let guestState = bs.guest_state;
    const allTriggers: StackEntry[] = [];
    // 🆕2026-12-06＝ルール処理のバニッシュは**同時**＝誘発は全部を場から離してから集める（同時に離れた見張り役も誘発する）。
    const leftP0: LeftByRule[] = [];
    // 🆕2026-12-22（§5.3 `O-607`）＝持ち主に行き先を問うなら、このパスは何も書かない（ログも出さない）＝ログはまとめて出す。
    const logsP0: string[] = [];
    let askP0: { ownerIsHost: boolean; victimNum: string; options: BanishDestination[] } | null = null;
    let askLeave: { ownerIsHost: boolean; victimNum: string; options: RuleLeaveOption[] } | null = null;

    ownersP0: for (const ownerIsHost of [true, false]) {
      const ownerId = ownerIsHost ? bs.host_id : bs.guest_id;
      const ownerState = ownerIsHost ? hostState : guestState;
      const opStateP02 = ownerIsHost ? guestState : hostState;
      const isOwnerTurnP02 = ownerIsHost ? isMyTurnLocal : !isMyTurnLocal;
      const { grants, lost } = aliveKeywordGrants(ownerState, opStateP02, isOwnerTurnP02, effectsMap, battleCardMap);
      const banishProtected2 = collectBanishEffectProtectedSigni(ownerState, opStateP02, isOwnerTurnP02, effectsMap, battleCardMap, undefined, 'rule', bs.turn_phase);

      const victimsP0 = ownerState.field.signi.flatMap(stack => {
        const top = stack?.at(-1);
        if (!top) return [];
        const rawPower = battleCardMap.get(top)?.Power;
        const power = powers.get(top) ?? (rawPower === '∞' ? Infinity : parseInt(rawPower ?? '0', 10));
        // NaN（Power「-」等の非数値）はバニッシュ対象にしない
        return isNaN(power) || power > 0 || banishProtected2.has(top) || hasBanishResist(top, battleCardMap, grants, undefined, lost(top)) ? [] : [top];
      });
      // 🔴2026-12-26（§5.3 `O-621`・公式FAQ `WX16-001`）＝1体だけ守る盾に同時に2体以上が掛かる＝守る1体を持ち主が選ぶ。
      const shieldAskP0 = shieldPickAsk(ownerState, opStateP02, isOwnerTurnP02, victimsP0, isCpuBattle && ownerId === CPU_PLAYER_ID);
      if (shieldAskP0) { askLeave = { ownerIsHost, victimNum: BANISH_SHIELD_PICK, options: shieldAskP0 }; break; }

      for (const topNum of victimsP0) {
        let currentOwner = ownerIsHost ? hostState : guestState;
        // 🆕2026-12-04＝「（このシグニが）次に／バニッシュされる場合、代わりにバニッシュされない」はルール処理のバニッシュにも効く
        //   （公式FAQ WX15-010＝パワー0以下のバニッシュを1回防ぐ。パワーは戻らないので次のルール処理で改めてバニッシュされる）。
        //   🔴旧＝バトルと効果のバニッシュでしか見ていなかった。
        {
          const shieldP0 = collectBanishPreventShield(currentOwner, ownerIsHost ? guestState : hostState,
            ownerIsHost ? isMyTurnLocal : !isMyTurnLocal, battleCardMap, effectsMap, topNum);
          if (shieldP0) {
            const shielded = consumeBanishPreventShield(currentOwner, shieldP0);
            if (ownerIsHost) hostState = shielded; else guestState = shielded;
            logsP0.push(withLogActor(`${battleCardMap.get(topNum)?.CardName ?? topNum}はパワー0以下だがバニッシュされず、${battleCardMap.get(shieldP0.src)?.CardName ?? shieldP0.src}はこの能力を失う`, ownerIsHost ? 'host' : 'guest'));
            continue;
          }
        }
        // 🆕§5.3 `O-558`（2026-12-02）＝原因を限定しない離場置換（「このシグニが場を離れる場合、代わりに〜」
        //   「対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」）はルール処理のバニッシュにも効く。
        //   ⚠レゾナの行き先（`R-45`）はルールなので置換より先＝レゾナには当てない。
        // 🔴**§5.6 `C-9` `R-45`＝レゾナの行き先はルール処理**（ここはパワー0以下のルール処理経路＝3つ目の写経）。
        //   規則は**他のどの置換よりも優先する**ので ladder の先頭に置く。
        const resonaDestP0 = resonaLeaveDestination(topNum, battleCardMap, effectsMap, { banish: true, abilitiesRemoved: currentOwner.abilities_removed });
        if (!resonaDestP0) {
          const applyLeave = (owner: PlayerState) => applyRuleBanishLeaveSubstitute(topNum, owner, ownerIsHost ? guestState : hostState,
            ownerIsHost ? !isMyTurnLocal : isMyTurnLocal, battleCardMap, effectsMap, bs.turn_phase ?? undefined);
          const subBefore = currentOwner;
          let subP0 = applyLeave(currentOwner);
          if (subP0.ask) {
            // 🔴2026-12-25（§5.3 `O-617`）＝「代わりに〜してもよい」は持ち主が選ぶ（CPU はその場で決める）。
            if (!(isCpuBattle && ownerId === CPU_PLAYER_ID)) { askLeave = { ownerIsHost, victimNum: topNum, options: subP0.ask }; break ownersP0; }
            subP0 = applyLeave({ ...currentOwner, leave_substitute_choices: { ...(currentOwner.leave_substitute_choices ?? {}), [topNum]: cpuPickRuleLeave(subP0.ask) } });
          }
          // 置換しなかったときも決定の消費を反映する。
          if (ownerIsHost) { hostState = subP0.victimState; guestState = subP0.victimOppState; }
          else { guestState = subP0.victimState; hostState = subP0.victimOppState; }
          currentOwner = subP0.victimState;
          if (subP0.replaced) {
            logsP0.push(...(subP0.logs.length ? subP0.logs : [`${battleCardMap.get(topNum)?.CardName ?? topNum}はパワー0以下だが、場を離れる代わりの処理を行った`]).map(l => withLogActor(l, ownerIsHost ? 'host' : 'guest')));
            // 🔴2026-12-26＝「場を離れる代わりにトラッシュ／デッキの一番下／除外」はバニッシュはされた上で行き先だけが変わる（公式FAQ `WXK05-024`）＝
            //   「バニッシュされたとき」「場を離れたとき」は誘発する。身代わりにバニッシュされたシグニも同じ。旧＝どちらも誘発しなかった。
            {
              const before = subBefore.field.signi, after = subP0.victimState.field;
              for (const [zi, st] of before.entries()) {
                const top = st?.at(-1);
                if (!top || after.signi.some(x => x?.includes(top)) || (after.facedown_signi ?? []).includes(top)) continue;
                leftP0.push({ num: top, ownerId, ownerIsHost, prev: subBefore, zoneIdx: zi, under: (st ?? []).slice(0, -1), ...(top !== topNum ? { notZeroed: true } : {}) });
              }
            }
            continue;
          }
        }
        const removed = removeFromField(topNum, currentOwner);
        const opState = ownerIsHost ? guestState : hostState;
        const opIsOwnerTurnP0 = ownerIsHost ? !isMyTurnLocal : isMyTurnLocal;
        // 🔴2026-12-22（§5.3 `O-607` の作業中に発見）＝旧は「相手の同じ列のシグニが【シュート】を持つ」だけでパワー0のバニッシュもトラッシュへ送っていた。
        //   【シュート】は「【シュート】を持つシグニとの**バトルによって**バニッシュされる場合」＝ルール処理のバニッシュには掛からない。
        const dieZoneP0 = currentOwner.field.signi.findIndex(s => s?.at(-1) === topNum);
        const redirectBanishP0 =
          opState.banish_redirect === true ||
          // パワー0以下のシグニ→トラッシュ（所有者問わず。WX04-038-E1。どちらかのプレイヤーが設定）
          hostState.power0_banish_to_trash === true ||
          guestState.power0_banish_to_trash === true ||
          // 「対戦相手の」限定版（BANISH_REDIRECT whenPowerZero・続き218）＝設定した側の対戦相手のシグニだけ。
          // opState は消滅するシグニの持ち主から見た対戦相手＝そこに立っていれば消滅側が「対戦相手」に当たる。
          opState.power0_banish_to_trash_opp_only === true ||
          // 単体選択×パワー0限定版（WX25-P3-104-E1）。通常のバトル／効果バニッシュ経路には配線しない。
          isSelectedPowerZeroBanishRedirect(opState, topNum) ||
          banishRedirectHolders(opState).some(({ num: n, zi }) => {
            // ルリグの【常】も持ち主候補（banishRedirectHolders・2026-10-01）
            // パワー0以下による消滅はバトル経路ではない＝bySource 付き（このシグニとの/による）は適用しない。
            // 被バニッシュ＝topNum（currentOwner の dieZoneP0）。target.filter で絞る（タスク12(xliv)(a)）。
            const base = parseInt(battleCardMap.get(topNum)?.Level ?? '', 10);
            const p0Attrs = {
              zoneIdx: dieZoneP0 >= 0 ? dieZoneP0 : undefined,
              level: isNaN(base) ? undefined
                : base + (currentOwner.temp_level_mods ?? []).filter(m => m.cardNum === topNum).reduce((sum, m) => sum + m.delta, 0),
              frozen: (isZoneFrozen(currentOwner, dieZoneP0)),
              hasCharm: (currentOwner.field.signi_charms?.[dieZoneP0] ?? null) !== null,
              infected: (currentOwner.field.signi_virus?.[dieZoneP0] ?? 0) > 0,
            };
            return n && (effectsMap.get(n) ?? []).some(e =>
              e.effectType === 'CONTINUOUS' &&
              banishRedirectAppliesFrom(e.action, n, null, p0Attrs) &&
              banishRedirectFrontMatches(e.action, zi, p0Attrs) &&
              checkActiveCondition(acAll(e)!, opState, currentOwner, opIsOwnerTurnP0, battleCardMap, n),
            );
          });
        const redirectBanishToHandP0 = opState.banish_redirect_to_hand === true;
        // BANISH_REDIRECT redirectTo:'exile'（SPDi47-05）: エナの代わりにゲームから除外（除外の置き場へ）
        const redirectBanishToExileP0 = !redirectBanishP0 && !redirectBanishToHandP0 && opState.banish_redirect_to_exile === true;
        // OPP_SIGNI_ENERGY_TO_DECK_BOTTOM (WX25-CP1-003): エナの代わりにデッキの一番下へ
        const energyToBottomP0 = !redirectBanishP0 && !redirectBanishToHandP0 && !redirectBanishToExileP0
          && gainsEnergyToDeckBottom(currentOwner, opState, !opIsOwnerTurnP0, topNum, battleCardMap, effectsMap);
        // 🆕2026-12-22（§5.3 `O-607`）＝行き先の置換が2つ以上重なったら持ち主が選ぶ（CPU は自分に得なほう）。
        const destOptsP0 = resonaDestP0 ? [] : battleBanishDestinationOptions({
          trash: redirectBanishP0, hand: redirectBanishToHandP0, exile: opState.banish_redirect_to_exile === true,
          deck_bottom: gainsEnergyToDeckBottom(currentOwner, opState, !opIsOwnerTurnP0, topNum, battleCardMap, effectsMap),
        });
        let destP0: BanishDestination | null = null;
        if (destOptsP0.length > 1) {
          const decidedP0 = currentOwner.banish_destination_choices?.[topNum];
          if (decidedP0 && destOptsP0.includes(decidedP0)) destP0 = decidedP0;
          else if (isCpuBattle && ownerId === CPU_PLAYER_ID) destP0 = cpuPickBanishDestination(destOptsP0);
          else { askP0 = { ownerIsHost, victimNum: topNum, options: destOptsP0 }; break ownersP0; }
        }
        const withBanished: PlayerState = destP0
          ? (destP0 === 'trash' ? { ...removed, trash: [...removed.trash, topNum] }
            : destP0 === 'hand' ? { ...removed, hand: [...removed.hand, topNum] }
            : destP0 === 'exile' ? { ...removed, excluded: [...(removed.excluded ?? []), topNum] }
            : { ...removed, deck: [...removed.deck, topNum] })
          : resonaDestP0 === 'lrig_deck'
          ? { ...removed, lrig_deck: [...removed.lrig_deck, topNum] }
          : resonaDestP0 === 'exile'
          ? { ...removed, excluded: [...(removed.excluded ?? []), topNum] }   // `R-45b`＝クラフトは除外
          : resonaDestP0 === 'lrig_trash'
          ? { ...removed, lrig_trash: [...removed.lrig_trash, topNum] }
          : redirectBanishP0
          ? { ...removed, trash: [...removed.trash, topNum] }
          : redirectBanishToHandP0
            ? { ...removed, hand: [...removed.hand, topNum] }
            : redirectBanishToExileP0
              ? { ...removed, excluded: [...(removed.excluded ?? []), topNum] }   // 🔴2026-12-14＝旧はどこにも置かず消えていた
              : energyToBottomP0
                ? { ...removed, deck: [...removed.deck, topNum] }
                // 🆕§5.3 `O-321` 第275＝エナへ行った分だけ台帳へ（`cause:'rule'`＝ルール処理のバニッシュ）。
                //   ⚠**置き換え先が別ゾーンの分岐（トラッシュ／手札／除外／デッキ下）では記録しない**。
                // 🆕2026-12-14（`WXK09-037-E3`）＝相手の場の宣言色の制限で「代わりにトラッシュ」。
                : divertRestrictedEnergyPlacements(removed, recordEnergyPlacements({ ...removed, energy: [...removed.energy, topNum] }, [topNum], 'rule'), opState, effectsMap, battleCardMap).state;
        if (ownerIsHost) hostState = withBanished; else guestState = withBanished;
        const banishedName = battleCardMap.get(topNum)?.CardName ?? topNum;
        logsP0.push(withLogActor(`${banishedName}はパワー0以下のためバニッシュ${resonaDestP0 === 'lrig_deck' ? '（レゾナ→ルリグデッキへ）' : resonaDestP0 === 'exile' ? '（クラフト→ゲームから除外）' : resonaDestP0 === 'lrig_trash' ? '（ルリグトラッシュへ）' : destP0 ? `（${BANISH_DESTINATION_SHORT[destP0]}・持ち主が選択）` : redirectBanishP0 ? '（トラッシュへ）' : redirectBanishToHandP0 ? '（手札へ）' : redirectBanishToExileP0 ? '（ゲームから除外）' : energyToBottomP0 ? '（エナ代替→デッキ下）' : ''}`, ownerIsHost ? 'host' : 'guest'));

        leftP0.push({ num: topNum, ownerId, ownerIsHost, prev: currentOwner, zoneIdx: dieZoneP0, under: (currentOwner.field.signi[dieZoneP0] ?? []).slice(0, -1) });
      }
    }
    // usageLimit 消費は収集ごとに actions_done へ畳み込む（同一パスで複数シグニが0化しても《ターン1回》は1度だけ）。
    // ⚠ループ内で外の let を書き換える関数（旧 `usePZ`）を呼ぶ形は ESLint の解析が終わらなくなる（2026-12-06 実測）＝書き下す。
    for (const l of leftP0) {
      const sim = leftP0.filter(x => x.ownerIsHost === l.ownerIsHost).map(x => x.num);
      const bt = collectBanishTriggers(l.num, l.ownerId, hostState, guestState, l.prev, undefined, undefined, sim);
      const lf = collectLeaveFieldTriggers(l.num, l.under, l.ownerId, hostState, guestState, undefined, l.prev, l.zoneIdx, sim);
      const usedH = [...bt.usedHostIds, ...lf.usedHostIds];
      const usedG = [...bt.usedGuestIds, ...lf.usedGuestIds];
      if (usedH.length > 0) hostState = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...usedH] };
      if (usedG.length > 0) guestState = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...usedG] };
      // パワー0以下になったとき（ON_SIGNI_POWER_ZERO_OR_LESS）を監視するシグニのトリガーも収集。
      // 🔁2026-12-23＝番号での重複よけは外した（回数は下の `actions_done` が数える）＝旧は同名の2体目・《ターン２回》の2回目まで落としていた。
      const pz = l.notZeroed ? { entries: [], usedHostIds: [], usedGuestIds: [] } : collectPowerZeroTriggers(l.num, l.ownerId, hostState, guestState);
      allTriggers.push(...bt.entries, ...lf.entries, ...pz.entries);
      if (pz.usedHostIds.length > 0) hostState = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...pz.usedHostIds] };
      if (pz.usedGuestIds.length > 0) guestState = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...pz.usedGuestIds] };
    }

    const changed = candidates.length > 0;
    if (!changed) return;
    if (askLeave) {
      lastBanishedKeyRef.current = '';
      const key = askLeave.ownerIsHost ? 'host_state' : 'guest_state';
      const ownerSt = askLeave.ownerIsHost ? bs.host_state : bs.guest_state;
      if (ownerSt.pending_rule_leave_choice) return;
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: key, myState: { ...ownerSt, pending_rule_leave_choice: { victimNum: askLeave.victimNum, options: askLeave.options } } }));
      appendBattleLogs([askLeave.victimNum === BANISH_SHIELD_PICK ? 'バニッシュされないシグニ１体の選択を待っています'
        : `${battleCardMap.get(askLeave.victimNum)?.CardName ?? askLeave.victimNum}がバニッシュされる代わりの処理を使うかの選択を待っています`]);
      return;
    }
    if (askP0) {
      // 持ち主の選択を待つ（決まれば盤面が変わり、このルール処理がもう一度回る）。
      lastBanishedKeyRef.current = '';
      const key = askP0.ownerIsHost ? 'host_state' : 'guest_state';
      const ownerSt = askP0.ownerIsHost ? bs.host_state : bs.guest_state;
      if (ownerSt.pending_banish_destination) return;
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: key, myState: { ...ownerSt, pending_banish_destination: { victimNum: askP0.victimNum, options: askP0.options } } }));
      appendBattleLogs([`${battleCardMap.get(askP0.victimNum)?.CardName ?? askP0.victimNum}のバニッシュの行き先の選択を待っています`]);
      return;
    }
    if (logsP0.length > 0) appendBattleLogs(logsP0);
    setLoading(true);
    try {
      let newStack = bs.effect_stack as EffectStack | null;
      if (allTriggers.length > 0) {
        newStack = newStack ? pushToStack(newStack, allTriggers) : initStack(bs.active_user_id!, allTriggers);
      }
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: enforceResonaZoneRule(hostState, battleCardMap, effectsMap),
        opp: { key: 'guest_state', state: enforceResonaZoneRule(guestState, battleCardMap, effectsMap) },
        // 変化が無ければ effect_stack キー自体を書かない（旧 spread と同一パッチ）
        effectStack: newStack !== bs.effect_stack ? newStack : undefined,
      }));
    } finally {
      setLoading(false);
    }
  };

  // CONTINUOUS BANISH / FREEZE / DOWN の自動適用（mandatory 効果のみ）
  const checkAndApplyContMutations = async () => {
    if (!bs || loading || bs.global_phase !== 'PLAYING') return;
    if (bs.effect_stack || bs.pending_effect) return;
    const hostIsActive = bs.active_user_id === bs.host_id;
    // 🆕2026-12-22（§5.3 `O-606`）＝対戦相手の【常】によるセンタールリグの喪失を盤面へ写す（変わったときだけ書く＝書いたら次の盤面で続きを見る）。
    if (battleCardMap.size > 0) {
      const lossCL = settleContinuousLrigLoss(bs.host_state, bs.guest_state, hostIsActive, effectsMap, battleCardMap);
      if (lossCL.changed) {
        await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: 'host_state', myState: lossCL.host, opp: { key: 'guest_state', state: lossCL.guest } }));
        return;
      }
    }
    const mutations = calcContinuousSigniMutations(
      bs.host_state, bs.guest_state, hostIsActive, effectsMap, battleCardMap,
    );
    if (mutations.length === 0) return;
    if (bs.host_state.pending_rule_leave_choice || bs.guest_state.pending_rule_leave_choice) return;
    // 🔴2026-12-26（§5.3 `O-621`）＝【常】のバニッシュも同時に2体以上なら守る1体を持ち主が選ぶ。
    for (const key of ['host_state', 'guest_state'] as const) {
      const isHostCM = key === 'host_state';
      const victims = [...new Set(mutations.filter(m => m.type === 'BANISH' && m.targetIsHost === isHostCM).flatMap(m => m.targetNums))];
      const ask = shieldPickAsk(bs[key], isHostCM ? bs.guest_state : bs.host_state, isHostCM === hostIsActive, victims, isCpuBattle && !isHostCM);
      if (!ask) continue;
      await persist.commit(reduceBattle(bs, { type: 'WRITE_STATE', myKey: key, myState: { ...bs[key], pending_rule_leave_choice: { victimNum: BANISH_SHIELD_PICK, options: ask } } }));
      appendBattleLogs(['バニッシュされないシグニ１体の選択を待っています']);
      return;
    }
    const mutKey = mutations.map(m => `${m.effectId}:${m.targetNums.sort().join(',')}`).sort().join('|');
    if (mutKey === lastContMutationKeyRef.current) return;
    lastContMutationKeyRef.current = mutKey;

    let hostState  = bs.host_state;
    let guestState = bs.guest_state;
    const allTriggers: import('../../../types').StackEntry[] = [];
    const leftCM: Array<LeftByRule & { cause: { ownerId: string; sourceCardNum?: string } }> = [];

    for (const mut of mutations) {
      for (const num of mut.targetNums) {
        const targetState = mut.targetIsHost ? hostState : guestState;
        const cardName = battleCardMap.get(num)?.CardName ?? num;

        if (mut.type === 'BANISH') {
          // 🆕2026-12-04＝バニッシュ防止（「次にバニッシュされる場合、バニッシュされない」ほか）は【常】効果のバニッシュにも効く。
          const shieldCM = collectBanishPreventShield(targetState, mut.targetIsHost ? guestState : hostState,
            mut.targetIsHost === hostIsActive, battleCardMap, effectsMap, num);
          if (shieldCM) {
            const shielded = consumeBanishPreventShield(targetState, shieldCM);
            if (mut.targetIsHost) hostState = shielded; else guestState = shielded;
            appendBattleLogs([withLogActor(`${cardName}はバニッシュされず、${battleCardMap.get(shieldCM.src)?.CardName ?? shieldCM.src}はこの能力を失う`, mut.sourceIsHost ? 'host' : 'guest')]);
            continue;
          }
          const zoneCM = targetState.field.signi.findIndex(s => s?.at(-1) === num);
          const removed = removeFromField(num, targetState);
          // OPP_SIGNI_ENERGY_TO_DECK_BOTTOM (WX25-CP1-003): エナの代わりにデッキの一番下へ
          // 🆕§5.3 `O-321` 第275＝【常】効果によるバニッシュ＝`cause:'effect'`。
          const withBanished: import('../../../types').PlayerState = gainsEnergyToDeckBottom(
            targetState, mut.targetIsHost ? guestState : hostState, mut.targetIsHost === hostIsActive, num, battleCardMap, effectsMap)
            ? { ...removed, deck: [...removed.deck, num] }
            // 🆕2026-12-14（`WXK09-037-E3`）＝相手の場の宣言色の制限で「代わりにトラッシュ」。
            : divertRestrictedEnergyPlacements(removed, recordEnergyPlacements({ ...removed, energy: [...removed.energy, num] }, [num], 'effect'),
                mut.targetIsHost ? guestState : hostState, effectsMap, battleCardMap).state;
          if (mut.targetIsHost) hostState = withBanished; else guestState = withBanished;
          appendBattleLogs([withLogActor(`${cardName}をバニッシュ（常時効果）`, mut.sourceIsHost ? 'host' : 'guest')]);
          const ownerId = mut.targetIsHost ? bs.host_id : bs.guest_id;
          // cause＝CONT効果の発生源（「あなたの効果によって…バニッシュされたとき」banishedByOwnEffect/banishedSourceStory の CONT 経路。G072群C の保守的非発火を解消）
          // 誘発は全部を離してから集める（同時に離れた見張り役も誘発する）＝下のループ。
          leftCM.push({ num, ownerId, ownerIsHost: mut.targetIsHost, prev: targetState, zoneIdx: zoneCM, under: (targetState.field.signi[zoneCM] ?? []).slice(0, -1),
            cause: { ownerId: mut.sourceIsHost ? bs.host_id : bs.guest_id, sourceCardNum: mut.sourceCardNum } });
        } else if (mut.type === 'FREEZE') {
          const zoneIdx = targetState.field.signi.findIndex(s => s?.at(-1) === num);
          if (zoneIdx < 0) continue;
          const newFrozen = [...(targetState.field.signi_frozen ?? [false, false, false])] as boolean[];
          const newDown   = [...(targetState.field.signi_down   ?? [false, false, false])] as boolean[];
          newFrozen[zoneIdx] = true;
          newDown[zoneIdx]   = true;
          const updated: import('../../../types').PlayerState = { ...targetState, field: { ...targetState.field, signi_frozen: newFrozen, signi_down: newDown } };
          if (mut.targetIsHost) hostState = updated; else guestState = updated;
          appendBattleLogs([withLogActor(`${cardName}をフリーズ（常時効果）`, mut.sourceIsHost ? 'host' : 'guest')]);
        } else if (mut.type === 'DOWN') {
          const zoneIdx = targetState.field.signi.findIndex(s => s?.at(-1) === num);
          if (zoneIdx < 0) continue;
          const newDown = [...(targetState.field.signi_down ?? [false, false, false])] as boolean[];
          newDown[zoneIdx] = true;
          const updated: import('../../../types').PlayerState = { ...targetState, field: { ...targetState.field, signi_down: newDown } };
          if (mut.targetIsHost) hostState = updated; else guestState = updated;
          appendBattleLogs([withLogActor(`${cardName}をダウン（常時効果）`, mut.sourceIsHost ? 'host' : 'guest')]);
        }
      }
    }
    for (const l of leftCM) {
      const sim = leftCM.filter(x => x.ownerIsHost === l.ownerIsHost).map(x => x.num);
      const bt = collectBanishTriggers(l.num, l.ownerId, hostState, guestState, l.prev, l.cause, undefined, sim);
      const lf = collectLeaveFieldTriggers(l.num, l.under, l.ownerId, hostState, guestState, l.cause.ownerId, l.prev, l.zoneIdx, sim, true);
      for (const r of [bt, lf]) {
        allTriggers.push(...r.entries);
        // usageLimit 消費を actions_done へ畳み込む（同一パスで複数体バニッシュしても《ターン1回》は1度だけ）
        if (r.usedHostIds.length > 0) hostState = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...r.usedHostIds] };
        if (r.usedGuestIds.length > 0) guestState = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...r.usedGuestIds] };
      }
    }

    // ON_SIGNI_DOWN（常時効果によるダウン/フリーズ＝byEffect:true・タスク16[C]機構①）
    {
      const downHost  = detectNewlyDowned(bs.host_state, hostState);
      const downGuest = detectNewlyDowned(bs.guest_state, guestState);
      if (downHost.length > 0 || downGuest.length > 0) {
        // 🔴台帳は**収集の前に**積む（`fireCondition` が今回のダウンを含めて数えるため）。
        hostState = recordSigniDownedThisTurn(hostState, downHost);
        guestState = recordSigniDownedThisTurn(guestState, downGuest);
        const dn = pureCollectSigniDownUpTriggers(mkTrigCtx(), 'ON_SIGNI_DOWN',
          [{ ownerId: bs.host_id, nums: downHost, byEffect: true }, { ownerId: bs.guest_id, nums: downGuest, byEffect: true }], hostState, guestState);
        allTriggers.push(...dn.entries);
        if (dn.usedHostIds.length > 0) hostState = { ...hostState, actions_done: [...(hostState.actions_done ?? []), ...dn.usedHostIds] };
        if (dn.usedGuestIds.length > 0) guestState = { ...guestState, actions_done: [...(guestState.actions_done ?? []), ...dn.usedGuestIds] };
      }
    }

    setLoading(true);
    try {
      let newStack = bs.effect_stack as import('../../../types').EffectStack | null;
      if (allTriggers.length > 0) {
        newStack = initStack(bs.active_user_id!, allTriggers);
      }
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: enforceResonaZoneRule(hostState, battleCardMap, effectsMap),
        opp: { key: 'guest_state', state: enforceResonaZoneRule(guestState, battleCardMap, effectsMap) },
        // 変化が無ければ effect_stack キー自体を書かない（旧 spread と同一パッチ）
        effectStack: newStack !== bs.effect_stack ? newStack : undefined,
      }));
    } finally {
      setLoading(false);
    }
  };

  /**
   * 🆕**保留になっていたリフレッシュのルール処理**（2026-09-18・公式ルール「トラッシュにカードが無い場合はリフレッシュは
   *   行われない。その場合、トラッシュにカードが置かれたら（効果の解決中であればその効果の解決後に）リフレッシュが行われる」）。
   * 効果スタック・対話・スペル・クラッシュ解決がすべて空のときに、デッキ0枚（トラッシュあり）のプレイヤーをリフレッシュし、
   * `ON_REFRESH` を積む。2回目のリフレッシュでのターン終了は `checkRefreshForcedTurnEnd` が見る。
   */
  const checkDeferredRefreshRule = async () => {
    if (!bs || loading || bs.global_phase !== 'PLAYING') return;
    if (bs.turn_phase === 'UP') return;
    if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    if (bs.host_state.field?.check || bs.guest_state.field?.check) return;
    if ((bs.host_state.pending_crashed_cards?.length ?? 0) > 0) return;
    if ((bs.guest_state.pending_crashed_cards?.length ?? 0) > 0) return;
    const needs = (st: PlayerState) => st.deck.length === 0 && st.trash.length > 0;
    if (!needs(bs.host_state) && !needs(bs.guest_state)) return;
    const r = refreshPlayersIfDeckEmpty(bs.host_state, bs.guest_state, battleCardMap);
    if (!r.aRefreshed && !r.bRefreshed) return;
    const fingerprint = `${bs.turn_count}:${bs.host_state.trash.length}/${bs.host_state.refresh_count_this_turn ?? 0}:${bs.guest_state.trash.length}/${bs.guest_state.refresh_count_this_turn ?? 0}`;
    if (lastDeferredRefreshKeyRef.current === fingerprint) return;
    lastDeferredRefreshKeyRef.current = fingerprint;
    setLoading(true);
    try {
      const who = (id: string) => isCpuBattle && id === CPU_PLAYER_ID ? '[CPU] ' : id === user.id ? '' : '相手';
      appendBattleLogs([
        ...(r.aRefreshed ? [withLogActor(`${who(bs.host_id)}リフレッシュ（デッキを再構築）`, 'host')] : []),
        ...(r.bRefreshed ? [withLogActor(`${who(bs.guest_id as string)}リフレッシュ（デッキを再構築）`, 'guest')] : []),
      ]);
      let h = r.a, g = r.b;
      const refreshHost = r.aRefreshed ? 1 : 0, refreshGuest = r.bRefreshed ? 1 : 0;
      const rfH = collectRefreshTriggers(bs.host_id, h, g, refreshHost, refreshGuest);
      const rfG = collectRefreshTriggers(bs.guest_id as string, g, h, refreshGuest, refreshHost);
      if (rfH.usedOncePerTurnIds.length > 0) h = { ...h, actions_done: [...(h.actions_done ?? []), ...rfH.usedOncePerTurnIds] };
      if (rfG.usedOncePerTurnIds.length > 0) g = { ...g, actions_done: [...(g.actions_done ?? []), ...rfG.usedOncePerTurnIds] };
      if (rfH.firedOnceDelayed) h = consumeOnceDelayedTriggers(h, 'ON_REFRESH');
      if (rfG.firedOnceDelayed) g = consumeOnceDelayedTriggers(g, 'ON_REFRESH');
      const entries = [...rfH.entries, ...rfG.entries];
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: h,
        opp: { key: 'guest_state', state: g },
        effectStack: entries.length > 0 ? initStack(bs.active_user_id ?? bs.host_id, entries) : undefined,
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /**
   * 🆕**§5.6 `C-9` `R-28`（2026-09-17）＝ターンプレイヤーのこのターン2回目のリフレッシュでターンを終了する。**
   *
   * 🔴**規則は `refreshTurnEnd.ts` の述語1本**（効果スタック解決経路と同じ判定）。ここは**残り全経路の受け皿**＝
   *   `applyRefreshOnDone` の8経路（選択の再開・スペル解決・スペルカットイン解決）とドローフェイズの
   *   リフレッシュは `result.forceEndTurn` を読まないので、規則がそこだけ効かなかった。
   * ⚠**盤面処理はスタック解決経路と同じ `applyForcedTurnEnd`**（`O-117` の規約＝判定も盤面処理も割らない）。
   * ⚠**同じターンで2回撃たない**＝`turn_count:ターンプレイヤー` を指紋にする（DB 伝播待ちの二重処理防止）。
   */
  const checkRefreshForcedTurnEnd = async () => {
    if (!bs || loading || bs.global_phase !== 'PLAYING') return;
    if (bs.turn_phase === 'UP') return;
    if (bs.effect_stack || bs.pending_effect || bs.pending_spell) return;
    // ⚠クラッシュ解決（チェックゾーン）の途中では終わらせない＝ライフバーストの応答が消える。
    if (bs.host_state.field?.check || bs.guest_state.field?.check) return;
    if ((bs.host_state.pending_crashed_cards?.length ?? 0) > 0) return;
    if ((bs.guest_state.pending_crashed_cards?.length ?? 0) > 0) return;
    const activeIsHost = bs.active_user_id === bs.host_id;
    const activeState = activeIsHost ? bs.host_state : bs.guest_state;
    if (!refreshForcesTurnEnd(activeState)) return;
    const fingerprint = `${bs.turn_count}:${bs.active_user_id}`;
    if (lastRefreshTurnEndKeyRef.current === fingerprint) return;
    // 🆕2026-10-23（ユーザー裁定）＝**終える前に手札調整**（エンドフェイズと同じ上限まで捨てる）。
    //   自分の手番は捨て札モーダルで選ぶ（`confirmRefreshEndDiscard`）／それ以外（CPU・ヘッドレス）は CPU の捨て順で自動。
    const discardCount = refreshTurnEndDiscardCount(activeState, activeIsHost ? bs.guest_state : bs.host_state, battleCardMap, effectsMap);
    if (discardCount > 0) {
      if (p.openRefreshEndDiscard && bs.active_user_id === user.id) { p.openRefreshEndDiscard(discardCount); return; }
      const discardKey = `${fingerprint}:discard:${activeState.hand.join(',')}`;
      if (lastRefreshTurnEndKeyRef.current === discardKey) return;
      lastRefreshTurnEndKeyRef.current = discardKey;
      await confirmRefreshEndDiscard(pickCpuHandLimitDiscards(
        activeState.hand, discardCount, battleCardMap, id => effectsMap.get(id) ?? [], undefined, undefined, cpuLrigLevelOf(activeState, battleCardMap), activeState.field));
      return;
    }
    lastRefreshTurnEndKeyRef.current = fingerprint;
    setLoading(true);
    try {
      const forced = applyForcedTurnEnd(activeState, activeIsHost ? bs.guest_state : bs.host_state,
        { effectsMap, cardMap: battleCardMap });
      appendBattleLogs([
        `このターン${activeState.refresh_count_this_turn}回目のリフレッシュ（ターンプレイヤー）→ ターンを終了`,
        ...(forced.log ? [forced.log] : []),
      ]);
      await persist.commit(reduceBattle(bs, {
        type: 'RESOLVE_EFFECT_STEP',
        hostState: activeIsHost ? forced.activeAfter : forced.nextAfter,
        guestState: activeIsHost ? forced.nextAfter : forced.activeAfter,
        pending: null, effectStack: null,
        // 🆕`R-27`＝追加ターンの予約は強制終了でも効く（交代判定は `applyForcedTurnEnd` の1本）。
        beginNextTurn: {
          activeUserId: (forced.keepTurn ? bs.active_user_id : (activeIsHost ? bs.guest_id : bs.host_id)) as string,
        },
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /** 2027-01-03＝「このアタックフェイズを終了する」（`WX10-026`③）＝残りのステップを飛ばして出る（規則は `attackPhaseEnd.ts`）。 */
  const checkAttackPhaseEnd = async () => {
    if (!bs || loading) return;
    const step = attackPhaseEndStep(bs);
    if (step === 'advance') { if (bs.active_user_id === user.id) await p.advancePhase?.(); return; }
    if (step !== 'toLastStep') return;
    setLoading(true);
    try {
      await persist.commit(reduceBattle(bs, { type: 'SET_TURN_PHASE', phase: 'ATTACK_LRIG' }));
    } finally {
      setLoading(false);
    }
  };

  /**
   * 🆕2026-10-23＝**2回目のリフレッシュでのターン終了の手札調整**（選んだ手札の添字を捨てる）。
   * 規則は通常のエンドフェイズの捨て札（`confirmEndDiscard`／CPU の `cpuTurn`）と同じ＝捨てた札の
   * 「手札からトラッシュに置かれたとき」を収集する（ルール処理＝効果起因ではない）。
   * 🔑**ターンを終えるのはここではない**＝捨てたあと `checkRefreshForcedTurnEnd` が上限内の手札を見て終える
   *   （誘発があればそれを先に解決してから）。
   */
  const confirmRefreshEndDiscard = async (discardIdx: number[]) => {
    if (!bs || bs.global_phase !== 'PLAYING') return;
    const activeIsHost = bs.active_user_id === bs.host_id;
    const activeKey: PlayerStateKey = activeIsHost ? 'host_state' : 'guest_state';
    const activeState = activeIsHost ? bs.host_state : bs.guest_state;
    const otherState = activeIsHost ? bs.guest_state : bs.host_state;
    const activeId = bs.active_user_id as string;
    const discardNums = discardIdx.map(i => activeState.hand[i]).filter((n): n is string => !!n);
    if (discardNums.length === 0) return;
    setLoading(true);
    try {
      const hand = activeState.hand.filter((_, i) => !discardIdx.includes(i));
      appendBattleLogs([`${activeId === CPU_PLAYER_ID ? '[CPU] 手札上限' : '手札上限超過'}（${activeState.hand.length}枚→${hand.length}枚）：${discardNums.map(n => battleCardMap.get(n)?.CardName ?? n).join('・')}を捨て`]);
      const entries = discardNums.flatMap(cn =>
        pureCollectAnyZoneTrashSelfTriggers(mkTrigCtx(), cn, activeId, false, 'hand', undefined, false));
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: activeKey,
        myState: { ...activeState, hand, trash: [...activeState.trash, ...discardNums] },
        opp: { key: activeIsHost ? 'guest_state' : 'host_state', state: otherState },
        effectStack: entries.length > 0 ? initStack(activeId, entries) : undefined,
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /**
   * 🆕**§5.3 `O-532`（2026-09-17）＝レベル超過／リミット超過のルール処理**（RULES.md `R-44`／`R-48`）。
   *
   * 規則の判定は `limitExcess.ts` の純関数1本（`planLimitExcess`）。ここは**盤面が動くたび回す受け皿**で、
   * ①**A＝センタールリグのレベルを超えるシグニ**は選択の余地が無いので自動でトラッシュ
   * ②**B/C＝リミット超過**は持ち主が1体ずつ選ぶ＝人間は `LimitExcessModal`、**CPU は選ばせられないので**
   *   `pickLimitExcessZone`（失うカードが最小＝実効レベルが一番高いゾーン）で自動。
   * ⚠**行き先は `applyLimitExcessTrash` 1本**＝レゾナはルリグデッキへ（`R-45`）、
   *   【チャーム】【アクセ】【ソウル】の後始末は `clearZoneOnSigniLeave`（`R-41`）。
   * ⚠**ルール処理なので「バニッシュされたとき」は誘発しない**（リムーブと同じ＝`byCostOrEffect`/`byEffectCause` は false）。
   */
  const applyLimitExcessRule = async (
    owner: PlayerState, ownerKey: PlayerStateKey, ownerId: string, zones: number[], reason: string,
  ) => {
    const fingerprint = `${ownerKey}:${zones.join(',')}:${owner.field.signi.map(z => z?.at(-1) ?? '-').join('|')}`;
    if (lastLimitExcessKeyRef.current === fingerprint) return;
    lastLimitExcessKeyRef.current = fingerprint;
    setLoading(true);
    try {
      const { state: after, trashedTops } = applyLimitExcessTrash(owner, zones, battleCardMap, effectsMap);
      appendBattleLogs(trashedTops.map(n =>
        withLogActor(`${reason}：${battleCardMap.get(n)?.CardName ?? n}をトラッシュに置く（ルール処理）`, ownerKey === 'host_state' ? 'host' : 'guest')));
      const ownerIsHost = ownerKey === 'host_state';
      const left = withLeaveTriggers(mkTrigCtx(), { before: owner, after, opponent: ownerIsHost ? bs.guest_state : bs.host_state, ownerId, cause: 'rule' });
      const hostAfter = ownerIsHost ? left.me : left.opponent;
      const guestAfter = ownerIsHost ? left.opponent : left.me;
      const entries = left.entries;
      const existing = bs.effect_stack ?? null;
      const stack = entries.length > 0
        ? (existing ? pushToStack(existing, entries) : initStack(bs.active_user_id ?? ownerId, entries))
        : undefined;
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: hostAfter,
        opp: { key: 'guest_state', state: guestAfter },
        effectStack: stack,
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /** 🆕2026-12-26（公式FAQ `WX16-031`）＝付けられる枚数を超えた【アクセ】1枚をトラッシュに置く（ルール処理）。 */
  const applyAcceExcessRule = async (ownerKey: PlayerStateKey, ownerId: string, zone: number, card: string) => {
    const owner = ownerKey === 'host_state' ? bs.host_state : bs.guest_state;
    const fingerprint = `acce:${ownerKey}:${zone}:${card}`;
    if (lastLimitExcessKeyRef.current === fingerprint) return;
    const after = trashExcessAcce(owner, zone, card);
    if (after === owner) return;
    lastLimitExcessKeyRef.current = fingerprint;
    setLoading(true);
    try {
      appendBattleLogs([withLogActor(`【アクセ】の枚数超過：${battleCardMap.get(card)?.CardName ?? card}をトラッシュに置く（ルール処理）`, ownerKey === 'host_state' ? 'host' : 'guest')]);
      const hostAfter = ownerKey === 'host_state' ? after : bs.host_state, guestAfter = ownerKey === 'host_state' ? bs.guest_state : after;
      const { entries } = collectTrashTriggers(card, ownerId, hostAfter, guestAfter, false, false, false);
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: hostAfter, opp: { key: 'guest_state', state: guestAfter },
        effectStack: entries.length > 0 ? (bs.effect_stack ? pushToStack(bs.effect_stack, entries) : initStack(bs.active_user_id ?? ownerId, entries)) : undefined,
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /** 🆕2026-12-26（§5.3 `O-618`・公式FAQ `WX24-P2-043`）＝同じルリグタイプのルリグが並んだとき、アシストルリグを下のカードごとルリグトラッシュに置く（ルール処理）。 */
  const applyLrigTypeClashRule = async (ownerKey: PlayerStateKey, sides: readonly AssistSide[]) => {
    const owner = ownerKey === 'host_state' ? bs.host_state : bs.guest_state;
    const fingerprint = `lrigType:${ownerKey}:${sides.map(s => (s === 'l' ? owner.field.assist_lrig_l : owner.field.assist_lrig_r)?.join('+')).join(',')}`;
    if (lastLimitExcessKeyRef.current === fingerprint) return;
    const after = trashAssistLrigs(owner, sides);
    if (after === owner) return;
    lastLimitExcessKeyRef.current = fingerprint;
    setLoading(true);
    try {
      const names = sides.map(s => (s === 'l' ? owner.field.assist_lrig_l : owner.field.assist_lrig_r)?.at(-1)).map(n => n && (battleCardMap.get(n)?.CardName ?? n)).join('・');
      appendBattleLogs([withLogActor(`ルリグタイプの重複：${names}を下のカードごとルリグトラッシュに置く（ルール処理）`, ownerKey === 'host_state' ? 'host' : 'guest')]);
      await persist.commit(reduceBattle(bs, {
        type: 'WRITE_STATE', myKey: 'host_state', myState: ownerKey === 'host_state' ? after : bs.host_state,
        opp: { key: 'guest_state', state: ownerKey === 'host_state' ? bs.guest_state : after },
      }));
      await flushBattleLogs();
    } finally {
      setLoading(false);
    }
  };

  /** 🆕§5.3 `O-539`＝前回値と比べて「限定条件を満たさなくなった」ゾーン（前回値はここで更新する）。 */
  const restrictionLossOf = (owner: PlayerState, ownerKey: PlayerStateKey, levels: ReadonlyMap<number, number>): number[] => {
    const plan = planRestrictionLoss(owner, battleCardMap, effectsMap, restrictionMatchedRef.current[ownerKey], levels);
    restrictionMatchedRef.current[ownerKey] = plan.now;
    return plan.zones;
  };

  /** ルール処理 funnel の本体（`checkAndBanishPowerZero` と同じ形）。 */
  const checkLimitExcessRule = async () => {
    if (!bs || loading || bs.global_phase !== 'PLAYING') return;
    // 🆕2026-12-23＝スタックが残っていても、次の誘発の前に超過を片付ける（`limitRuleBeforeStack`）。
    if (bs.effect_stack && !limitRuleBeforeStack(bs, battleCardMap, effectsMap, settledLevelsRef.current)) return;
    if (bs.pending_effect || bs.pending_spell) return;
    if (bs.host_state.field?.check || bs.guest_state.field?.check) return;
    if (powerZeroBeforeStack(bs, battleCardMap, effectsMap, lastBanishedKeyRef)) return;   // パワー0のバニッシュが先（減ってから数える）
    // ⚠**カードマスタ未ロードで判定しない**＝全シグニのレベルが0に見えて盤面を誤って減らす（power0 と同じ規約）。
    if (battleCards.length === 0) return;
    // ① **レベルが変動して超過したシグニ**は選択の余地なくトラッシュ（`R-48`・2026-09-17 ユーザー裁定）。
    //   ⚠印字レベルのまま超過している盤面は対象外＝そこは**配置制限**が止める（`planLimitExcess` の 🔑）。
    const myKey: PlayerStateKey = isHost ? 'host_state' : 'guest_state';
    const myPlan = planLimitExcess({ owner: my, opponent: op, cardMap: battleCardMap, effectsMap, isOwnerTurn: isMyTurn, prevLevels: settledLevelsRef.current[myKey] });
    // 🆕2026-10-23＝**超過が無い盤面を見たら指紋を消す**（`applyLimitExcessRule` の二重処理防止）。
    //   🔴旧＝指紋は消えなかった＝「落とした札を手札に戻して同じゾーンへ出し直す」と**前回と同じ盤面**になり、
    //   超過を二度と処理せず永久に止まった（自己対戦＝《舞踏の童話　タウベズ》が傀儡を出すたびに超過→《デス・ブロッサム》で回収→出し直し）。
    //   ⚠二重処理の防止は「書き込みが届く前の古い盤面（まだ超過あり）」に効けばよい＝合法な盤面で消しても失わない。
    const settled = isLimitSettled;
    if (settled(myPlan)) settledLevelsRef.current[myKey] = settledLevelsOf(myPlan, my);
    if (settled(myPlan) && !(isCpuBattle && isHost)) lastLimitExcessKeyRef.current = '';
    if (myPlan.levelOverZones.length > 0) {
      await applyLimitExcessRule(my, myKey, user.id, myPlan.levelOverZones, 'レベル超過');
      return;
    }
    // 🆕2026-12-05＝場に居られなくなったシグニ（「無色のシグニを場に出せない」の下の無色のシグニ＝`WX14-017-E2`）も選択の余地なくトラッシュ。
    if (myPlan.forbiddenZones.length > 0) {
      await applyLimitExcessRule(my, myKey, user.id, myPlan.forbiddenZones, '無色のシグニは場に出せない');
      return;
    }
    // 🆕①' **限定条件が合わなくなったシグニ**も選択の余地なくトラッシュ（`O-539`・2026-10-01 ユーザー裁定＝変動したときだけ）。
    const myLoss = restrictionLossOf(my, myKey, myPlan.levels);
    if (myLoss.length > 0) {
      await applyLimitExcessRule(my, myKey, user.id, myLoss, '限定条件');
      return;
    }
    // 🆕2026-12-26（`O-618`）＝センタールリグと同じルリグタイプのアシストルリグは自動でルリグトラッシュへ（アシストどうしは持ち主が選ぶ＝`LrigTypeClashModal`）。
    const myClash = lrigTypeClashOf(my, battleCardMap);
    if (myClash?.forced.length) {
      await applyLrigTypeClashRule(myKey, myClash.forced);
      return;
    }
    // ② **リミット超過**は持ち主が1体ずつ選ぶ＝自分の盤面は `LimitExcessModal` が受ける（ここでは何もしない）。
    // ③ CPU の盤面＝問う相手が居ないので①②とも自動で解く（ホスト側のクライアントが回す）。
    if (isCpuBattle && isHost) {
      const cpuSt = bs.guest_state;
      const cpuPlan = planLimitExcess({
        owner: cpuSt, opponent: bs.host_state, cardMap: battleCardMap, effectsMap,
        isOwnerTurn: bs.active_user_id === CPU_PLAYER_ID, prevLevels: settledLevelsRef.current.guest_state,
      });
      if (settled(cpuPlan)) settledLevelsRef.current.guest_state = settledLevelsOf(cpuPlan, cpuSt);
      if (settled(myPlan) && settled(cpuPlan)) lastLimitExcessKeyRef.current = '';
      if (cpuPlan.levelOverZones.length > 0) {
        await applyLimitExcessRule(cpuSt, 'guest_state', CPU_PLAYER_ID, cpuPlan.levelOverZones, '[CPU] レベル超過');
        return;
      }
      if (cpuPlan.forbiddenZones.length > 0) {
        await applyLimitExcessRule(cpuSt, 'guest_state', CPU_PLAYER_ID, cpuPlan.forbiddenZones, '[CPU] 無色のシグニは場に出せない');
        return;
      }
      const cpuLoss = restrictionLossOf(cpuSt, 'guest_state', cpuPlan.levels);
      if (cpuLoss.length > 0) {
        await applyLimitExcessRule(cpuSt, 'guest_state', CPU_PLAYER_ID, cpuLoss, '[CPU] 限定条件');
        return;
      }
      const cpuClash = lrigTypeClashOf(cpuSt, battleCardMap);
      if (cpuClash) {
        await applyLrigTypeClashRule('guest_state', cpuClash.forced.length ? cpuClash.forced : [pickLrigTypeClashSide(cpuSt, battleCardMap)]);
        return;
      }
      const pick = pickLimitExcessZone(cpuPlan);
      if (pick !== null) {
        // 🆕2026-12-05＝体数の上限（《白羅星　サタン》ほか）で落とすときは、その理由をログに出す（旧＝常に「リミット超過」）。
        await applyLimitExcessRule(cpuSt, 'guest_state', CPU_PLAYER_ID, [pick], `[CPU] ${limitExcessReason(cpuPlan)}`);
        return;
      }
      const cpuAcce = acceExcessOf({ owner: cpuSt, opponent: bs.host_state, cardMap: battleCardMap, effectsMap, isOwnerTurn: bs.active_user_id === CPU_PLAYER_ID });
      if (cpuAcce) await applyAcceExcessRule('guest_state', CPU_PLAYER_ID, cpuAcce.zone, cpuAcce.cards[0]);
    }
  };

  return {
    resolvePendingLrigAttack, triggerPendingCrash, checkAndBanishPowerZero, checkAndApplyContMutations,
    checkDeferredRefreshRule, checkRefreshForcedTurnEnd, checkAttackPhaseEnd, confirmRefreshEndDiscard, applyLimitExcessRule, checkLimitExcessRule, applyAcceExcessRule, applyLrigTypeClashRule,
  };
}
