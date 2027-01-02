import type { TrigCtx } from '../../../engine/triggerCollect';
import type { StackEntry } from '../../../types';
import { withLeaveTriggers } from '../cost/costBoardTriggers';
import { settleSigniZones } from '../../../engine/resonaZone';
import { quotedNames } from '../../../engine/movedNamesLog';
import type { CardData, PlayerState } from '../../../types';
import { cardOf } from '../../../engine/effectExecutor';
import { removeFromField, resolvePendingExiles } from '../../../engine/execUtils';
import { resolveTurnEndLrigDeckReturn } from './turnEndLrigDeckReturn';
import { resolveTurnEndHandReturn } from './turnEndHandReturn';
import { resolveTurnEndEnergyTrash } from './turnEndEnergyTrash';

/**
 * 🆕2026-10-21＝**エンドフェイズ①「ターン終了時に」の予約をすべて解決する**（ターンを終えるプレイヤーの state だけ）。
 * 人間の `phaseAdvance`（END 分岐）と CPU の `cpuTurn`（END 分岐）が**同じ1本**を呼ぶ。
 *
 * 🔴旧＝この処理は `phaseAdvance` にだけ書かれており、**CPU のターン終了はドローとエナのトラッシュしか処理していなかった**
 *   ＝CPU のターンでは、ビートゾーンが残る・ターン終了時のミル（デウスシールド）・「コインを使わなければトラッシュ」・
 *   **「ターン終了時、このシグニをトラッシュに置く」・一時レゾナのルリグデッキへの返却・「ターン終了時、手札に戻す」**・
 *   「このゲームの間、ターン終了時にトラッシュから手札へ」が**全部起きなかった**（予約は後片付けで空にされて消えた）。
 *
 * ⚠順序は公式ルールの①（ここ）→②手札上限→③ターン終了。手札を増やす効果は②より前に解決する。
 * ⚠`end_turn_effects_resolved` が立っていれば①は解決済み（手札上限の捨て札で誘発を解決して戻ってきた回）＝二重適用しない。
 * ⚠ログの文言は旧 `phaseAdvance` と同じ。
 */
export function resolveTurnEndStepOne(endState: PlayerState, cardMap: Map<string, CardData>): {
  state: PlayerState; lrigDeckReturned: string[]; logs: string[];
} {
  const logs: string[] = [];
  const nameOf = (n: string) => cardOf(cardMap, n)?.CardName ?? n;
  const resolved = !!endState.end_turn_effects_resolved;
  // ENDフェーズ：ビートゾーン全カードをトラッシュへ（手札上限処理と同タイミング）
  let beat = endState.field.beat_zone ?? [];
  let trash = endState.trash;
  if (beat.length > 0) {
    trash = [...trash, ...beat];
    logs.push(`ビートゾーン（${beat.length}枚）をトラッシュへ：${quotedNames(beat, cardMap)}`);
    beat = [];
  }
  let hand = endState.hand;
  let deck = endState.deck;
  let field = { ...endState.field, beat_zone: beat };
  let energy = endState.energy;
  let lrigDeckReturned: string[] = [];
  let handReturned: string[] = [];
  /** 場を離れたシグニの【ソウル】の行き先（ルリグトラッシュ）。 */
  let lrigTrashExtra: string[] | null = null;
  // DRAW_AT_TURN_END: このターン終了時に引く（このシグニが場を離れていても引く）
  if (!resolved && (endState.turn_end_draw_count ?? 0) > 0) {
    const n = endState.turn_end_draw_count!;
    const drawn = deck.slice(0, n);
    deck = deck.slice(n);
    hand = [...hand, ...drawn];
    logs.push(`ターン終了時：カードを${drawn.length}枚引く`);
  }
  // COIN_SPEND_CONDITION: コインを使わなかったら対象のシグニをトラッシュ
  // turn_end_field_trash_targets: ターン終了時にフィールドのシグニをトラッシュへ（TRASH_AT_TURN_END）
  // 🔴2026-10-21＝どちらも**場を離れる処理の共通の1本（`removeFromField`）を通す**＝下に重なっていたカード・【チャーム】【アクセ】はトラッシュ・
  //   【ソウル】はルリグトラッシュ。旧＝「このシグニをトラッシュ」は一番上だけトラッシュへ置き下のカードが消えた／コイン条件は付いていた札が浮いて残った。
  const coinTargets = !resolved && (endState.coin_condition_signi_instances ?? []).length > 0 && !(endState.actions_done ?? []).includes('COIN_SPENT')
    ? endState.coin_condition_signi_instances ?? [] : [];
  const fieldTargets = !resolved ? endState.turn_end_field_trash_targets ?? [] : [];
  if (coinTargets.length > 0 || fieldTargets.length > 0) {
    let tmp: PlayerState = { ...endState, hand, deck, trash, field, energy };
    const leave = (top: string) => { tmp = removeFromField(top, tmp); tmp = { ...tmp, trash: [...tmp.trash, top] }; };
    for (const instId of coinTargets) {
      const top = tmp.field.signi.find(st => st?.includes(instId))?.at(-1);
      if (!top) continue;
      leave(top);
      logs.push(`コイン消費なし → ${nameOf(instId)}をトラッシュ`);
    }
    const trashed: string[] = [];
    for (const targetId of fieldTargets) {
      if (!tmp.field.signi.some(st => st?.at(-1) === targetId)) continue;
      leave(targetId);
      trashed.push(targetId);
    }
    if (trashed.length > 0) logs.push(`ターン終了時：${trashed.map(nameOf).join('・')}をトラッシュへ`);
    hand = tmp.hand; trash = tmp.trash; field = { ...tmp.field, beat_zone: beat };
    lrigTrashExtra = tmp.lrig_trash;
  }
  // turn_end_energy_trash_targets: ターン終了時にエナゾーンからトラッシュへ（TRASH_ENERGY_AT_TURN_END）
  if (!resolved) {
    const et = resolveTurnEndEnergyTrash({ ...endState, energy, trash });
    if (et.trashed.length > 0) {
      energy = et.state.energy; trash = et.state.trash;
      logs.push(`ターン終了時：${et.trashed.map(nameOf).join('・')}をエナゾーンからトラッシュへ`);
    }
  }
  // turn_end_return_to_lrig_deck: 一時レゾナをルリグデッキへ戻す
  if (!resolved) {
    // 🔴2026-12-30＝場を離れた結果を丸ごと受け取る（旧＝`field.signi` だけ写し、下のカード・【チャーム】【アクセ】が空のゾーンに残るか消えていた）。
    const ret = resolveTurnEndLrigDeckReturn({ ...endState, hand, deck, trash, field, energy, lrig_trash: lrigTrashExtra ?? endState.lrig_trash });
    if (ret.returned.length > 0) {
      ({ hand, trash } = ret.state);
      field = { ...ret.state.field, beat_zone: beat };
      lrigTrashExtra = ret.state.lrig_trash;
      lrigDeckReturned = ret.returned;
      logs.push(`ターン終了時：${ret.returned.map(nameOf).join('・')}をルリグデッキへ戻す`);
    }
  }
  // turn_end_return_to_hand: 「ターン終了時、それを場から手札に戻す」（手札上限チェックより前に手札へ）
  if (!resolved) {
    const rh = resolveTurnEndHandReturn({ ...endState, hand, deck, trash, field, energy, lrig_trash: lrigTrashExtra ?? endState.lrig_trash });
    if (rh.returned.length > 0) {
      ({ hand, trash } = rh.state);
      field = { ...rh.state.field, beat_zone: beat };
      lrigTrashExtra = rh.state.lrig_trash;
      handReturned = rh.returned;
      logs.push(`ターン終了時：${rh.returned.map(nameOf).join('・')}を手札に戻す`);
    }
  }
  // game_turn_end_trash_to_hand: ターン終了時、トラッシュから特定クラスシグニを手札へ（GAIN_ABILITY_THIS_GAME）
  if (!resolved && endState.game_turn_end_trash_to_hand) {
    const { class: cls, count } = endState.game_turn_end_trash_to_hand;
    const toHand = trash.filter(cn => {
      const c = cardMap.get(cn) ?? cardOf(cardMap, cn);
      return c?.Type === 'シグニ' && (c.CardClass ?? '').includes(cls);
    }).slice(0, count);
    if (toHand.length > 0) {
      trash = trash.filter(cn => !toHand.includes(cn));
      hand = [...hand, ...toHand];
      logs.push(`ターン終了時：トラッシュ＜${cls}＞シグニ${toHand.length}枚を手札へ（このゲーム）`);
    }
  }
  // 遅延自己除外：場に残っていてもターン終了時には除外する。
  const ex = resolvePendingExiles({ ...endState, hand, deck, trash, field }, true);
  return {
    state: settleSigniZones({
      ...endState,
      hand: ex.hand, deck: ex.deck, trash: ex.trash,
      field: { ...ex.field, beat_zone: ex.field.beat_zone ?? [] },
      excluded: ex.excluded, energy,
      ...(lrigTrashExtra ? { lrig_trash: lrigTrashExtra } : {}),
      ...(lrigDeckReturned.length > 0
        ? { lrig_deck: [...endState.lrig_deck, ...lrigDeckReturned], turn_end_return_to_lrig_deck: undefined, last_summoned_resonas: undefined }
        : {}),
      pending_exile_nums: undefined,
      // 果たした予約だけを外す（誘発の解決中に同じカードが場に戻っても、二度は戻さない）。残りの失効は turn-scoped レジストリ。
      ...(handReturned.length > 0 ? { turn_end_return_to_hand: endState.turn_end_return_to_hand?.filter(n => !handReturned.includes(n)) } : {}),
      turn_end_draw_count: undefined,
      coin_condition_signi_instances: undefined, turn_end_field_trash_targets: undefined, turn_end_energy_trash_targets: undefined,
      end_turn_effects_resolved: true,
    }, cardMap),
    lrigDeckReturned,
    logs,
  };
}

/**
 * 🆕2026-12-22＝**ターンを終えない側（相手）が、このターンに予約した「ターン終了時」を解決する**（3つのターン終了経路の共通部分）。
 * 🔴旧＝①は**ターンを終えるプレイヤーの state しか見ていなかった**＝相手のアタックフェイズに使ったアーツ（`WX02-005`・`WX16-Re18`・
 *   `WX20-Re20`「ターン終了時、それらを場からトラッシュに置く／ルリグデッキに戻す」）の予約が残り、**次の自分のターンの終わりまで場に居続けた**。
 *   遅延除外（`pending_exile_nums`）だけは人間の2経路が処理していたが、CPU のターン終了では人間側のぶんが漏れていた。
 * ⚠自分のターンの終わりにだけ起きるもの（ビートゾーン・「このゲームの間、（あなたの）ターン終了時」）は触らない。
 */
export function resolveTurnEndForOtherPlayer(state: PlayerState, cardMap: Map<string, CardData>): { state: PlayerState; logs: string[] } {
  const beat = state.field.beat_zone;
  const r = resolveTurnEndStepOne({
    ...state, end_turn_effects_resolved: undefined, game_turn_end_trash_to_hand: undefined, field: { ...state.field, beat_zone: [] },
  }, cardMap);
  return {
    state: {
      ...r.state, end_turn_effects_resolved: state.end_turn_effects_resolved, game_turn_end_trash_to_hand: state.game_turn_end_trash_to_hand,
      field: { ...r.state.field, beat_zone: beat },
    },
    logs: r.logs,
  };
}

/**
 * 🆕2026-12-29＝**①の予約で場を離れたシグニの誘発**（ターンを終える側・相手側の両方）。人間（`phaseAdvance`）と CPU（`cpuTurn`）が同じ1本を呼ぶ。
 * 🔴旧＝「ターン終了時、それを場からトラッシュに置く／手札に戻す／ルリグデッキに戻す／除外する」では「場を離れたとき」も「トラッシュに置かれたとき」も誘発しなかった。
 */
export function turnEndLeaveTriggers(
  trigCtx: TrigCtx,
  ender: { before: PlayerState; after: PlayerState; id: string }, other: { before: PlayerState; after: PlayerState; id: string },
): { ender: PlayerState; other: PlayerState; entries: StackEntry[] } {
  const a = withLeaveTriggers(trigCtx, { before: ender.before, after: ender.after, opponent: other.after, ownerId: ender.id, cause: 'effect' });
  const b = withLeaveTriggers(trigCtx, { before: other.before, after: a.opponent, opponent: a.me, ownerId: other.id, cause: 'effect' });
  return { ender: b.opponent, other: b.me, entries: [...a.entries, ...b.entries] };
}
