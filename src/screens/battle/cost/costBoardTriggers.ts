import {
  countAcceToTrash, countCharmsToTrash, countLrigUnderMoved, detectBanishedSigni, detectDeckTrashed, detectEnergyAdded, detectLeftFieldSigni,
  detectLeftFieldSigniToTrash, detectMilledFromDeck, detectNewlyDowned, detectTrashedSigni, detectUnderSigniTrashed,
} from '../../../engine/boardDiff';
import { sweepFacedownAttached } from '../../../engine/execUtils';
import { settleSigniZones } from '../../../engine/resonaZone';
import {
  type TrigCtx, collectAcceToTrashTriggers, collectAnyZoneTrashSelfTriggers, collectBanishTriggers, collectCharmToTrashTriggers,
  collectDeckTrashSelfTriggers, collectLeaveFieldTriggers, collectLrigUnderMovedTriggers, collectMillTriggers, collectOppEnergyAddedTriggers,
  collectSigniDownUpTriggers, collectTrashTriggers, recordSigniDownedThisTurn,
} from '../../../engine/triggerCollect';
import type { PlayerState, StackEntry } from '../../../types';

/**
 * 🆕2026-12-26＝**コストの支払いで盤面が動いたことによる誘発**を、支払いの全部の入口で集める1本。
 *
 * - 場を離れた／場からトラッシュに置かれた／バニッシュされた（「〜をバニッシュする：」のコスト）
 * - ダウンした（【起】《ダウン》）／【チャーム】・【アクセ】・シグニの下のカードがトラッシュに置かれた
 * - エナゾーンに置かれた（対戦相手の「対戦相手のエナゾーンにカードが置かれたとき」）／デッキからトラッシュに置かれた／ルリグの下からカードが移動した（エクシード）
 *
 * 🔴旧＝アーツ・スペルの「場のシグニを置く」使用コストだけが集めていた＝【起】と【出】のコストで場を離れたシグニの
 *   「コストか効果によって場からトラッシュに置かれたとき」（`WX12-029`・《凶魔　センベロ》ほか）も、【起】《ダウン》での
 *   「シグニ１体がダウン状態になったとき」（`WXK11-015`・`WX05-042` の3回目）も一度も誘発しなかった。
 *
 * ⚠**コストは効果ではない**＝「効果によって」の限定がある【自】は誘発しない（原因の持ち主を渡さない）。
 * ⚠手札捨て・コイン・エクシードのコストの誘発は、それぞれの関数（`withCostDiscardTriggers`／`collectCoinPaidTriggers`／
 *   `collectExceedCostTriggers`）が集める＝ここでは扱わない。エナの支払いは「効果によって」の限定がある【自】しか無いので対象外。
 */
/**
 * 🆕2026-12-29＝**ルール処理・ターン終了時の予約で場を離れたことによる誘発**（報告 `63cc0fbd`・公式FAQ《ツクツク》系「エナフェイズにエナゾーンに送ったときも含む」）。
 * - `rule`＝エナチャージ・リムーブ・レベル／リミット超過（「コストか効果によって」「効果によって」は誘発しない）
 * - `effect`＝「ターン終了時、それを場からトラッシュに置く」などの予約（持ち主自身の効果）
 * 🔴旧＝エナチャージとターン終了時の予約は何も集めず、リムーブと超過は「トラッシュに置かれたとき」だけを集めていた。
 * ⚠どちらもバニッシュではない＝「バニッシュされたとき」は集めない。エナに置かれたことの誘発は `withEnergyAddedTriggers` が集める。
 */
export function withLeaveTriggers(trigCtx: TrigCtx, p: { before: PlayerState; after: PlayerState; opponent: PlayerState; ownerId: string; cause: 'rule' | 'effect' }): { me: PlayerState; opponent: PlayerState; entries: StackEntry[] } {
  const r = withCostBoardTriggers(trigCtx, { before: p.before, paid: p.after, opponent: p.opponent, actorId: p.ownerId, cause: p.cause });
  return { me: r.paid, opponent: r.opponent, entries: r.entries };
}

export function withCostBoardTriggers(trigCtx: TrigCtx, p: {
  /** 支払い前の自分の盤面。 */
  before: PlayerState;
  /** 支払い後の自分の盤面。 */
  paid: PlayerState;
  opponent: PlayerState;
  actorId: string;
  /** 【起】能力のコストか（「【起】能力のコストとして」の限定用）。 */
  activatedAbility?: boolean;
  /** 動いた原因（省略＝コスト）。コスト以外は `withLeaveTriggers` から渡す。 */
  cause?: 'cost' | 'rule' | 'effect';
}): { paid: PlayerState; opponent: PlayerState; entries: StackEntry[] } {
  const { before, actorId } = p;
  const cause = p.cause ?? 'cost';
  const isHost = actorId === trigCtx.hostId;
  const entries: StackEntry[] = [];
  // レゾナはルリグデッキへ戻してから集める（「トラッシュに置かれたとき」ではない）。
  let my = settleSigniZones(sweepFacedownAttached(p.paid), trigCtx.cardMap);
  let op = p.opponent;
  const use = (st: PlayerState, ids: string[]) => (ids.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...ids] } : st);
  const host = () => (isHost ? my : op);
  const guest = () => (isHost ? op : my);
  const take = (r: { entries: StackEntry[]; usedHostIds: string[]; usedGuestIds: string[] }, keep: (e: StackEntry) => boolean = () => true) => {
    entries.push(...r.entries.filter(keep));
    my = use(my, isHost ? r.usedHostIds : r.usedGuestIds);
    op = use(op, isHost ? r.usedGuestIds : r.usedHostIds);
  };
  const takeMine = (r: { entries: StackEntry[]; usedOncePerTurnIds: string[] }) => {
    entries.push(...r.entries);
    my = use(my, r.usedOncePerTurnIds);
  };
  const takeOpp = (r: { entries: StackEntry[]; usedOncePerTurnIds: string[] }) => {
    entries.push(...r.entries);
    op = use(op, r.usedOncePerTurnIds);
  };
  const opponentId = isHost ? trigCtx.guestId : trigCtx.hostId;

  const banished = cause === 'cost' ? detectBanishedSigni(before, my) : [];
  for (const n of banished) take(collectBanishTriggers(trigCtx, n, actorId, host(), guest(), before, undefined, undefined, banished));
  if (banished.length > 0) my = { ...my, signi_banished_this_turn: (my.signi_banished_this_turn ?? 0) + banished.length };

  for (const n of detectTrashedSigni(before, my)) {
    take(collectTrashTriggers(trigCtx, n, actorId, host(), guest(), false, cause !== 'rule', cause === 'effect', undefined, !!p.activatedAbility),
      e => !banished.includes(n) || !e.effect?.timing?.includes('ON_BANISH'));
  }
  for (const n of detectDeckTrashed(before, my)) entries.push(...collectDeckTrashSelfTriggers(trigCtx, n, actorId, false, undefined, false, op));
  for (const n of detectUnderSigniTrashed(before, my)) {
    entries.push(...collectAnyZoneTrashSelfTriggers(trigCtx, n, actorId, false, 'under_signi', undefined, false, my, op));
  }

  const left = detectLeftFieldSigni(before, my);
  const leftNums = left.map(x => x.cardNum);
  for (const { cardNum, under, zoneIdx } of left) {
    take(collectLeaveFieldTriggers(trigCtx, cardNum, under, actorId, host(), guest(), cause === 'effect' ? actorId : undefined, before, zoneIdx, leftNums, cause !== 'rule'));
  }
  if (left.length > 0 && (trigCtx.turnPhase ?? '').startsWith('ATTACK')) {
    const toTrash = detectLeftFieldSigniToTrash(before, my);
    my = {
      ...my,
      signi_left_field_this_attack_phase: [...(my.signi_left_field_this_attack_phase ?? []), ...leftNums],
      ...(toTrash.length > 0 ? { signi_left_field_to_trash_this_attack_phase: [...(my.signi_left_field_to_trash_this_attack_phase ?? []), ...toTrash] } : {}),
    };
  }

  const milled = detectMilledFromDeck(before, my);
  if (milled.length > 0) {
    // 直前の効果の発生源（`last_effect_mill_source`）は読ませない＝コストは「〜の効果によって」ではない。
    const view = { ...my, last_effect_mill_source: undefined };
    const opView = { ...op, last_effect_mill_source: undefined };
    takeMine(collectMillTriggers(trigCtx, actorId, view, opView, milled.length, 0, milled, []));
    takeOpp(collectMillTriggers(trigCtx, opponentId, opView, view, 0, milled.length, [], milled));
    my = {
      ...my,
      deck_to_trash_count_this_turn: (my.deck_to_trash_count_this_turn ?? 0) + milled.length,
      deck_to_trash_cards_this_turn: [...(my.deck_to_trash_cards_this_turn ?? []), ...milled],
    };
  }
  const charms = countCharmsToTrash(before, my);
  if (charms > 0) {
    takeMine(collectCharmToTrashTriggers(trigCtx, actorId, my, op, charms, 0));
    takeOpp(collectCharmToTrashTriggers(trigCtx, opponentId, op, my, 0, charms));
  }
  const acces = countAcceToTrash(before, my);
  if (acces > 0) {
    takeMine(collectAcceToTrashTriggers(trigCtx, actorId, my, op, acces, 0));
    takeOpp(collectAcceToTrashTriggers(trigCtx, opponentId, op, my, 0, acces));
  }
  const downed = detectNewlyDowned(before, my);
  if (downed.length > 0) {
    // ⚠「このターンで N 回目」の台帳は収集の前に積む（今回のダウンを含めて数える）。
    my = recordSigniDownedThisTurn(my, downed);
    take(collectSigniDownUpTriggers(trigCtx, 'ON_SIGNI_DOWN', [{ ownerId: actorId, nums: downed, byEffect: false }], host(), guest()));
  }
  const toEnergy = cause === 'cost' ? detectEnergyAdded(before, my) : [];
  if (toEnergy.length > 0) {
    take(collectOppEnergyAddedTriggers(trigCtx, [{ ownerId: actorId, nums: toEnergy }], host(), guest(), isHost ? before : p.opponent, isHost ? p.opponent : before));
  }
  if (countLrigUnderMoved(before, my) > 0) takeMine(collectLrigUnderMovedTriggers(trigCtx, actorId, my));
  return { paid: my, opponent: op, entries };
}
