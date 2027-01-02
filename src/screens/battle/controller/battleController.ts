// Stage3：純粋バトルコントローラ（reduceBattle）。
//
// 目的＝BattleScreen.tsx の各ハンドラにインラインされた「現在の bs から次に DB へ書く
// update（Partial<BattleStateRow>）を組み立てる計算」を、React/supabase から切り離した
// 純粋関数へ寄せていくための seam。
//
//   handler(React) → BattleAction を組む → reduceBattle(bs, action): Partial<BattleStateRow>
//                  → useBattlePersist().commit(patch) → supabase → realtime → setBs
//
// 永続化層（persist）は全行 I/O を集約済み。ここは「パッチ組み立て」を1ケースずつ純粋化していく。
// 複雑な遷移（トリガー収集・スタック整列を伴うもの）は engine 側が既に純粋（triggerCollect /
// boardDiff / effectStack）なので、計算済みの断片を action payload に載せ、パッチ組み立て（どの
// キーへ書くか・opp/スタック/pending を併せるか）を本 reducer に集約する。レシピは
// docs/guides/BATTLE_CONTROLLER.md。
import { expireSourceTurnSpans } from '../../../engine/sourceTurnSpan';
import type { BattleStateRow, PlayerState, EffectStack, PendingSpell, PendingEffect, StackEntry } from '../../../types';
import { initStack, isStackDone, pushToStack } from '../../../engine/effectStack';
import { resolvePendingExiles, sweepPuppets } from '../../../engine/execUtils';
import { closeSpellCheckZone, openSpellCheckZone, consumeCounterableSpellThisTurn } from '../phase/turnScopedState';
import { annotateLingeringNotes, type LingeringSource } from '../effects/lingeringEffects';
import { settleColorChangeSeq } from './colorChange';
import { resetUsageOfArrivals } from '../../../engine/usageKey';
import { wakeMainPhaseGrants } from '../attack/attackDuration';
import { settleLeftFieldMarks } from '../../../engine/leftFieldMarks';
import { settleTrapUnder } from '../../../engine/trapUnder';
import { clearLeavingCharms } from '../../../utils/acce';
import { releaseUsingCard } from '../../../engine/usingCards';

/** プレイヤー状態を書き込む先のカラム。 */
export type PlayerStateKey = 'host_state' | 'guest_state';

/**
 * バトル遷移アクション（discriminated union）。ハンドラを純粋化するたびにここへ追加していく。
 */
export type BattleAction =
  /** セットアップフェイズを進める（例：じゃんけん確定後 → MULLIGAN）。 */
  | { type: 'SET_SETUP_PHASE'; phase: BattleStateRow['setup_phase'] }
  /**
   * ターンフェイズを進める（ENERGY / MAIN / ATTACK_* / END 等）。
   * フェイズ移行と同時に発火するトリガー（ON_ATTACK_PHASE_START 等）を伴う場合は、任意で
   * 1プレイヤー状態（フラグクリア等）と effect_stack を併記できる（undefined＝不干渉・null＝明示クリア）。
   * `ADVANCE_TURN_WITH_STATE` との違い＝**プレイヤー状態の書き込みが任意**（フェイズだけ進める場合がある）。
   */
  | {
      type: 'SET_TURN_PHASE';
      phase: BattleStateRow['turn_phase'];
      /** 併せて書くプレイヤー状態（省略＝書かない）。 */
      state?: { key: PlayerStateKey; state: PlayerState };
      /** effect_stack を併せて書く場合（null 明示でクリア）。省略時は触らない。 */
      effectStack?: EffectStack | null;
    }
  /**
   * 🆕**「手を戻す」の申請スロットを書く**（2026-09-23）＝`null` で取り下げ/後片付け。
   * 🔑**盤面の列を1つも触らない**＝DB のトリガーは盤面が変わったときだけ `move_no` を進めるので、
   *   申請のやりとりでスナップショットの枠（400手）を食い潰さない。
   */
  | { type: 'SET_REWIND_REQUEST'; request: BattleStateRow['rewind_request'] }
  /** 決着確認（終了ダイアログ）を了承する。 */
  /**
   * 🆕2026-09-17＝`cpuBattle` のときは**CPU（guest）の分も同時に**押す＝CPU の確認を待たない。
   *   CPU の確認は決着の瞬間に1回だけ書かれ、その書き込みが失敗すると二度と押されず、人間が「終了待機中」のまま永久に待っていた（ユーザー報告）。
   */
  | { type: 'ACK_END'; isHost: boolean; cpuBattle?: boolean }
  /** じゃんけんの手を提出する。 */
  | { type: 'SUBMIT_JANKEN'; isHost: boolean; pick: string; /** CPU 戦＝人間の手と一緒に書く CPU の手（待たせない）。 */ cpuPick?: string }
  /**
   * じゃんけんを判定する。勝者が決まれば先攻を確定してルリグ選択へ進み、**あいこ（winnerId=null）は
   * 両者の手だけリセットして再戦**する（`setup_phase` を進めない）。
   */
  | { type: 'RESOLVE_JANKEN'; winnerId: string | null }
  /** センタールリグを選択し、初期プレイヤー状態を同時に書く。 */
  | {
      type: 'SELECT_LRIG';
      isHost: boolean;
      selectedCardNum: string;
      state: PlayerState;
    }
  /** マリガンを完了し、確定したプレイヤー状態を同時に書く。 */
  | { type: 'COMPLETE_MULLIGAN'; isHost: boolean; state: PlayerState }
  /** 両者のセットアップ完了後、対戦を開始する。 */
  | { type: 'START_PLAYING'; activeUserId: string }
  /**
   * プレイヤー状態を書き込む（＋任意で相手状態・effect_stack・pending_effect クリアを併記）。
   * 単一プレイヤー状態書き込みと、相手状態/スタックを併せる複合書き込みを1つに集約する。
   * 計算済みの PlayerState / EffectStack は payload で受け取り、パッチ組み立てのみ reducer が担う。
   */
  | {
      type: 'WRITE_STATE';
      myKey: PlayerStateKey;
      myState: PlayerState;
      /** 相手状態も同時に書く場合。 */
      opp?: { key: PlayerStateKey; state: PlayerState };
      /** effect_stack を併せて書く場合（null 明示でクリア）。省略時は触らない。 */
      effectStack?: EffectStack | null;
      /** pending_effect を null クリアする場合。 */
      clearPending?: boolean;
      /**
       * スペルへのカットイン応答（レゾナ出現）を完了として記録する場合。
       * **現盤面の `pending_spell` に `cutin_response_complete:true` を立てて書き戻す**（盤面依存ケース）。
       * 省略時は `pending_spell` を触らない。
       */
      markCutinResponseComplete?: boolean;
    }
  /**
   * プレイヤー状態を**0〜2件**書き込む（＋任意で effect_stack）。
   * `WRITE_STATE` との違い＝**どちらの状態も任意**。直前フラグ（`hand_discarded_just` /
   * `zone_moved_just` 等）の watcher が「どちら側を書くかが実行時に決まる」形＝
   * 旧コードの `const update: Record<string, unknown> = {}` へ条件付きでキーを足す命令的構築を、
   * キー集合を保ったまま純粋化するための形。
   */
  | {
      type: 'WRITE_STATES';
      /** 書き込む状態（省略キーは書かない）。 */
      states: Partial<Record<PlayerStateKey, PlayerState>>;
      /** effect_stack を併せて書く場合（null 明示でクリア）。省略時は触らない。 */
      effectStack?: EffectStack | null;
    }
  /** スペルのコスト支払い済み状態を書き、カットイン待ちへ進める。 */
  | {
      type: 'QUEUE_SPELL';
      casterKey: PlayerStateKey;
      casterState: PlayerState;
      spell: PendingSpell;
      /** 🆕`O-602`＝対象の宣言の対話（カットインの窓はこれが済むまで開かない）。省略＝宣言する対象が無い。 */
      pending?: PendingEffect | null;
      other?: { key: PlayerStateKey; state: PlayerState };
      /** 使用時の支払い（場のシグニをトラッシュ）で積んだ離場/トラッシュのトリガー（省略＝触らない）。 */
      effectStack?: EffectStack | null;
    }
  /**
   * スペル解決を完了し pending_spell / pending_effect をともにクリアする。
   * 打ち消し時は両者、効果なしスペル時は caster のみを書き込む。
   */
  | {
      type: 'FINISH_SPELL';
      casterKey: PlayerStateKey;
      casterState: PlayerState;
      other?: { key: PlayerStateKey; state: PlayerState };
    }
  /** 効果を持たないカットインを完了し pending_spell のみクリアする。 */
  | {
      type: 'FINISH_CUTIN';
      playerKey: PlayerStateKey;
      playerState: PlayerState;
      caster?: { key: PlayerStateKey; state: PlayerState };
      /** 使用時の支払い（ベットのコイン）で積んだトリガー（省略＝触らない）。 */
      effectStack?: EffectStack | null;
    }
  /**
   * プレイヤー状態を書き、指定したターンフェイズへ進める。
   * フェイズ開始時トリガー（ON_GROW_PHASE_START 等）を伴う場合は相手状態の usage 更新と
   * effect_stack も併せられる（`WRITE_STATE` と同じく undefined＝不干渉・null＝明示クリア）。
   */
  | {
      type: 'ADVANCE_TURN_WITH_STATE';
      playerKey: PlayerStateKey;
      playerState: PlayerState;
      phase: BattleStateRow['turn_phase'];
      opp?: { key: PlayerStateKey; state: PlayerState };
      effectStack?: EffectStack | null;
    }
  /**
   * ターンを終了し次ターンを開始する（`turn_phase:'UP'`＋ターンプレイヤー交代＋`turn_count` 加算）。
   * ターン終了処理を適用した最終盤面（自／任意で相手）も併せて書く。
   * `turn_count` は現在盤面から +1 する＝**盤面を読む初のケース**。
   */
  | {
      type: 'BEGIN_NEXT_TURN';
      /** 次ターンのターンプレイヤー。**省略＝据え置き**（追加ターン＝`active_user_id` を書かない）。 */
      activeUserId?: string;
      myKey: PlayerStateKey;
      myState: PlayerState;
      opp?: { key: PlayerStateKey; state: PlayerState };
    }
  /**
   * effect_stack のみを書き換える。`settle:true` なら「解決済みなら null にする」
   * （`isStackDone(stack) ? null : stack`）settle イディオムを reducer 側で適用する。
   */
  | { type: 'SET_STACK'; stack: EffectStack | null; settle?: boolean }
  /**
   * 効果解決の1ステップ結果を書き込む（対話の継続 or 完了）。
   * engine の `ExecResult` を受けた各 `resume*` ハンドラの共通形＝**両者の盤面＋ `pending_effect` の
   * 継続／完了**。`pending` 非null＝次の interaction を提示して待つ／null＝解決完了。
   */
  | {
      type: 'RESOLVE_EFFECT_STEP';
      hostState: PlayerState;
      guestState: PlayerState;
      /** 次の対話（非null）／解決完了（null）。 */
      pending: PendingEffect | null;
      /** スペル・カットイン解決経路は `pending_spell` も同時にクリアする。 */
      clearPendingSpell?: boolean;
      /** 解決中に積まれたトリガーでスタックを書き換える場合（省略＝触らない）。 */
      effectStack?: EffectStack | null;
      /** 完了時、**現在のスタックが解決済みなら** `effect_stack` も null にする（settle）。 */
      settleStackOnDone?: boolean;
      /**
       * FORCE_END_TURN（2回目のリフレッシュ等）＝解決結果を書くのと同時にターンを終了する場合。
       * `BEGIN_NEXT_TURN` と同じ「`turn_phase:'UP'`＋ターンプレイヤー交代＋`turn_count` 加算」を重ねる
       * （盤面と `pending_effect`/`effect_stack` は本 action 側で確定済みなので action を分けられない）。
       */
      beginNextTurn?: { activeUserId: string };
      /** 🆕発動中の効果欄の発動元（解決した効果。盤面から読めない経路＝スタック解決・カットイン）。 */
      lingeringSource?: LingeringSource;
      /** 🆕2026-12-08＝スペルの窓が開いたまま残るなら、使われたカットインを `pending_spell.cutins_used` へ記録する。 */
      cutinUsed?: { card_num: string; by: string };
      /** 🆕`O-602`＝スペルの対象の宣言で誘発した能力（「対象になったとき」）＝スペルの解決後に解決する預かりへ足す。 */
      spellTriggers?: StackEntry[];
    }
  /**
   * 決着：勝者を確定しゲームを終了する（global_phase='FINISHED'＋winner_id）。
   * 最終盤面の書き込み（my／任意で opp）も併せる。
   */
  | {
      type: 'END_GAME';
      winnerId: string;
      myKey: PlayerStateKey;
      myState: PlayerState;
      opp?: { key: PlayerStateKey; state: PlayerState };
    };

/**
 * 純粋遷移：現在の盤面とアクションから、DB へ書き込むパッチ（Partial<BattleStateRow>）を返す。
 * 副作用なし・同入力同出力。永続化は呼び出し側（useBattlePersist）が担う。
 */
/**
 * 🆕2026-10-20＝**解決するものが無いスタックは null として書く**（書き込みの1本道）。
 * 🔴`effect_stack` が残っていると `!!bs.effect_stack` が真のまま＝**ルール処理も CPU も「処理中」と見て誰も動かない**。
 *   自己対戦（生成デッキ）で2つの形を拾った：
 *   ①`initStack`／`pushToStack` がターン限定の効果（《相手ターン》の【自】など）を**ふるい落とした結果0件**のスタックを書いた
 *   ②対話を閉じるパッチがスタックに触れず、**順番確定済み・キュー空（`isStackDone`）のスタック**がそのまま残った
 *     （`pendingTurn` は履歴として残る＝生きているのは `queue` だけ）。
 * ⚠**対話待ち（`pending_effect`）がある間は残す**＝解決中の効果はキューから外れているので、そこで消すと後続の扱いが変わる。
 */
function settleDeadStack(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  // 🆕§5.3 `O-582`＝入れ子のスタック（`after`）＝**明示的に空にした書き込み**でも、戻すスタックがあれば戻す。
  if ('effect_stack' in patch && patch.effect_stack === null && bs.effect_stack?.after) {
    return settleDeadStack(bs, { ...patch, effect_stack: bs.effect_stack.after });
  }
  const st = 'effect_stack' in patch ? patch.effect_stack : bs.effect_stack;
  if (!st) return patch;
  const pending = 'pending_effect' in patch ? patch.pending_effect : bs.pending_effect;
  const none = (xs: unknown) => Array.isArray(xs) && xs.length === 0;
  const empty = none(st.pendingTurn) && none(st.pendingOpp) && none(st.queue);
  const done = st.orderTurnDone === true && st.orderOppDone === true && none(st.queue);
  if (empty || (done && !pending)) {
    // 🆕§5.3 `O-582`＝終わったスタックに戻すスタック（`after`）があればそれへ（それも終わっていれば更に先へ）。
    if (st.after) return settleDeadStack({ ...bs, effect_stack: null }, { ...patch, effect_stack: st.after });
    return { ...patch, effect_stack: null };
  }
  return patch;
}

/**
 * 🆕2026-12-21 §5.3 `O-602`（公式FAQ 05_09）＝**スペルの窓が閉じたら**（解決・カットインでの打ち消し・打ち消しの印のどれでも）、
 *   使用で誘発した能力の預かりを `effect_stack` へ移し、使い残した宣言（モード・対象）を消す。預かりを積むのはここだけ（経路ごとに書かない）。
 *   ⚠解決が対話で止まっている間は宣言を残す（後ろのモードがまだ使う＝`resumeChoose`）。
 */
function settleSpellUseTriggers(bs: BattleStateRow, patch: Partial<BattleStateRow>, action: BattleAction): Partial<BattleStateRow> {
  const ps = bs.pending_spell;
  if (!ps || ps.kind === 'piece') return patch;
  if (!('pending_spell' in patch)) {
    // 効果で使ったスペル＝応答者が集めた預かりと《ターン1回》の記録（`ensureSpellUseTriggers`）を、窓が開いたままの書き込みにも載せる（集め直さない）。
    if (!ps.effect_use || !ps.use_triggers) return patch;
    const ck = ps.caster_id === bs.host_id ? 'host_state' as const : 'guest_state' as const;
    return { ...patch, pending_spell: ps, [ck]: patch[ck] ?? bs[ck] };
  }
  if (patch.pending_spell !== null) return patch;
  const out = { ...patch };
  const key = ps.caster_id === bs.host_id ? 'host_state' as const : 'guest_state' as const;
  const caster = out[key] ?? bs[key];
  const paused = action.type === 'RESOLVE_EFFECT_STEP' && !!action.pending;
  if (!paused && caster && (caster.declared_spell_targets || caster.declared_mode_targets || caster.declared_modes)) {
    out[key] = { ...caster, declared_spell_targets: undefined, declared_mode_targets: undefined, declared_modes: undefined };
  }
  if (ps.use_triggers?.length) {
    const cur = ('effect_stack' in out ? out.effect_stack : bs.effect_stack) ?? null;
    out.effect_stack = cur ? pushToStack(cur, ps.use_triggers) : initStack(bs.active_user_id ?? ps.caster_id, ps.use_triggers);
  }
  return settleDeadStack(bs, out);
}

/** 🆕§5.3 `O-582`＝`stack` の最も奥の `after` に `tail` をつなぐ。 */
function appendAfterStack(stack: EffectStack, tail: EffectStack): EffectStack {
  return { ...stack, after: stack.after ? appendAfterStack(stack.after, tail) : tail };
}

/**
 * 🆕§5.3 `O-582`（2026-12-04）＝**効果で使ったスペルの窓が閉じたら、預けたスタックを戻す**。
 * 窓の間にできたスタック（カットインのレゾナの【出】・スペルの使用で誘発した能力）があれば、それが終わってから戻す（`after`）。
 */
function settleParkedStack(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  const parked = bs.pending_spell?.parked_stack;
  if (!parked) return patch;
  const pendingAfter = 'pending_spell' in patch ? patch.pending_spell : bs.pending_spell;
  if (pendingAfter) {
    // 窓を書き換える書き込み（応答の完了フラグ等）で預かりを落とさない。
    return pendingAfter.parked_stack ? patch
      : { ...patch, pending_spell: { ...pendingAfter, parked_stack: parked } };
  }
  const cur = 'effect_stack' in patch ? patch.effect_stack : bs.effect_stack;
  return { ...patch, effect_stack: cur ? appendAfterStack(cur, parked) : parked };
}

/**
 * 🆕2026-11-30＝**場を離れた「除外の印」付きカードを、盤面を書き込むたびに除外する**。
 * 「場を離れる場合、代わりにゲームから除外」（《UNKNOWN-CODE-RU-》＝`exile_on_leave_nums`）・
 * 「ターン終了時に、または場から離れる場合に除外」（`WX21-Re06` 等＝`pending_exile_nums`）。
 * 🔴旧＝印を処理するのは効果の解決（`stackResolve`／`effectInteraction`）とターン終了だけ＝**バトルでバニッシュされると
 *   エナゾーンに残り**、次に効果が解決されるかターン終了まで、エナとして払えた。書き込み経路は多い（バトルだけで約10箇所）ので、
 *   全部が通るここで処理する。⚠強制（ターン終了で場に居ても除外）はしない＝場に居る分は何もしない＝いつ呼んでも正しい。
 */
function settleLeftFieldExiles<T extends PlayerState | undefined>(state: T): T {
  const st = settleTrapUnder(state);   // 🆕2026-12-26（§5.3 `O-619`）＝場を離れた【トラップ】の下のカード
  if (!st || (!st.pending_exile_nums?.length && !st.exile_on_leave_nums?.length)) return st;
  return resolvePendingExiles(st) as T;
}

/**
 * 🆕§5.3 `O-558`（2026-12-02）＝**場を離れた傀儡を持ち主のトラッシュへ**（「傀儡状態のシグニが場を離れる場合、代わりに持ち主の
 * トラッシュに置かれる」＝`WDK17-007-E1` ほか）を、盤面を書き込むたびに行う。
 * 🔴旧＝回収（`sweepPuppets`）は効果の解決の最後でしか呼ばれず、**パワー0以下のルール処理やバトルでバニッシュされた傀儡は
 *   奪った側のエナに残った**（エナとして払えた）。⚠場に居る傀儡には何もしない＝いつ呼んでも正しい（`settleLeftFieldExiles` と同じ考え方）。
 * ⚠片側だけの書き込みでも、回収先（持ち主）はもう片側＝現在の盤面から取って両方を書く。
 */
export function settleLeftPuppets(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  if (!('host_state' in patch) && !('guest_state' in patch)) return patch;
  const host = ('host_state' in patch ? patch.host_state : bs.host_state) as PlayerState | undefined;
  const guest = ('guest_state' in patch ? patch.guest_state : bs.guest_state) as PlayerState | undefined;
  if (!host || !guest) return patch;
  if (!host.field?.puppet_signi?.length && !guest.field?.puppet_signi?.length && !host.borrowed_cards?.length && !guest.borrowed_cards?.length) return patch;
  const swept = sweepPuppets(host, guest);
  if (swept.a === host && swept.b === guest) return patch;
  return { ...patch, host_state: swept.a, guest_state: swept.b };
}

/**
 * 🆕§5.3 `O-552`（2026-12-01）＝**効果による敗北**（`PlayerState.defeated`）を、盤面を書き込むたびに決着へ変える。
 * engine は試合を終わらせる口を持たない（ライフ0でのダメージ・「ゲームに敗北する」）＝印を立てるだけ。
 * 書き込み経路は多いので、全部が通るここで1回だけ見る。⚠決着済み（`FINISHED`）なら何もしない。
 * ⚠両者が同時に敗北した場合は引き分けの口が無い＝ターンプレイヤーの敗北として扱う（実測 live で起きる形は無い）。
 */
export function settleEffectDefeat(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  if ((patch.global_phase ?? bs.global_phase) === 'FINISHED') return patch;
  const host = 'host_state' in patch ? patch.host_state : bs.host_state;
  const guest = 'guest_state' in patch ? patch.guest_state : bs.guest_state;
  const hostLost = !!host?.defeated;
  const guestLost = !!guest?.defeated;
  if (!hostLost && !guestLost) return patch;
  const loserIsHost = hostLost && guestLost ? bs.active_user_id === bs.host_id : hostLost;
  return { ...patch, global_phase: 'FINISHED', winner_id: loserIsHost ? bs.guest_id : bs.host_id };
}

export function reduceBattle(bs: BattleStateRow, action: BattleAction): Partial<BattleStateRow> {
  // 🆕2026-10-23＝**発動中の効果欄**の記録＝全部の書き込みが通るここで前後の状態を比べる（`lingeringEffects.ts`）。
  // 🆕2026-12-23＝色の変化が適用された順番の記録（`colorChange.ts`）も、全部の書き込みが通るここで振る。
  return annotateLingeringNotes(bs, settlePhaseWindowGrants(bs, settleArrivalUsage(bs, settleSourceTurnStart(bs, settleColorChangeSeq(bs, settleUsingCards(bs, settleQueuedEffectSpell(bs, settleParkedStack(bs, settleSpellUseTriggers(bs, settleUsePermits(bs, settleEffectDefeat(bs, settleLeftPuppets(bs, settleDeadStack(bs, settleLeavingCharms(bs, settleLeftMarks(bs, reduceBattleRaw(bs, action))))))), action)))))))),
    (action as { lingeringSource?: LingeringSource }).lingeringSource);
}

/**
 * 「このターン、それを使用してもよい」の許可（`trash_spells_usable_this_turn`・`opp_lrig_arts_usable_this_turn`）は、
 * 対象にしたカードがその領域を離れたら消える（使った・リフレッシュなど。戻ってきても別のカード）。使うのをやめただけなら残る。
 */
function settleUsePermits(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  let out = patch;
  for (const [key, oppKey] of [['host_state', 'guest_state'], ['guest_state', 'host_state']] as const) {
    const my = out[key] ?? bs[key];
    const op = out[oppKey] ?? bs[oppKey];
    const spells = my?.trash_spells_usable_this_turn;
    const arts = my?.opp_lrig_arts_usable_this_turn;
    if (!my || !op || (!spells?.length && !arts?.length)) continue;
    const spellsLeft = spells?.filter(e => (e.from === 'self' ? my : op).trash.includes(e.cardNum));
    const artsLeft = arts?.filter(e => op.lrig_trash.includes(e.cardNum));
    if (spellsLeft?.length === spells?.length && artsLeft?.length === arts?.length) continue;
    out = { ...out, [key]: { ...my, trash_spells_usable_this_turn: spellsLeft, opp_lrig_arts_usable_this_turn: artsLeft } };
  }
  return out;
}

/**
 * 使用中のアーツ・ピース（`using_cards`）を、処理が終わった書き込みで行き先へ置く。
 * 処理中＝そのカード（効果で使ったなら使わせた側のカードも）の効果がスタック・対話・応答窓のどれかに残っている間。
 */
function settleUsingCards(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  let host = patch.host_state ?? bs.host_state;
  let guest = patch.guest_state ?? bs.guest_state;
  if (!host?.using_cards?.length && !guest?.using_cards?.length) return patch;
  const spell = 'pending_spell' in patch ? patch.pending_spell : bs.pending_spell;
  const bursting = new Set<string>();
  const busy = new Set<string | undefined>([
    ('pending_effect' in patch ? patch.pending_effect : bs.pending_effect)?.sourceCardNum, spell?.card_num]);
  const scan = (st: EffectStack | null | undefined): void => {
    if (!st) return;
    for (const e of [...st.queue, ...(st.orderTurnDone ? [] : st.pendingTurn), ...(st.orderOppDone ? [] : st.pendingOpp)]) {
      busy.add(e.cardNum);
      if (e.effect.effectType === 'LIFE_BURST') bursting.add(e.cardNum);
    }
    scan(st.after);
  };
  scan('effect_stack' in patch ? patch.effect_stack : bs.effect_stack);
  scan(spell?.parked_stack);
  // ライフバースト＝待っている間は、そのカードのライフバーストが残っているか（同じカード番号で積まれた別の誘発は待たない）。
  const pendingSrc = ('pending_effect' in patch ? patch.pending_effect : bs.pending_effect)?.sourceCardNum;
  const isBusy = (c: { id: string; by?: string; burst?: true }) => c.burst ? bursting.has(c.id) || pendingSrc === c.id : busy.has(c.id) || (!!c.by && busy.has(c.by));
  let changed = false;
  for (const c of host?.using_cards ?? []) if (!isBusy(c)) { [host, guest] = releaseUsingCard(host, guest, c.id); changed = true; }
  for (const c of guest?.using_cards ?? []) if (!isBusy(c)) { [guest, host] = releaseUsingCard(guest, host, c.id); changed = true; }
  return changed ? { ...patch, host_state: host, guest_state: guest } : patch;
}

/** 🆕2026-12-26（§5.3 `O-620`）＝処理中の効果が無い盤面では、場を離れた【チャーム】はもうトラッシュにある（バトル・コスト・ルール処理で離れたぶん）。 */
function settleLeavingCharms(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  if ('pending_effect' in patch ? patch.pending_effect : bs.pending_effect) return patch;
  const out = { ...patch };
  for (const k of ['host_state', 'guest_state'] as const) {
    const st = k in patch ? patch[k] : bs[k];
    if (st?.charms_leaving_in_effect) out[k] = clearLeavingCharms(st);
  }
  return out;
}

/** 🆕2026-12-24＝メインフェイズ以降に入った盤面で、「メインフェイズとアタックフェイズの間」の付与を起こす（人間・CPU 共通の1か所）。 */
function settlePhaseWindowGrants(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  const phase = patch.turn_phase ?? bs.turn_phase;
  if (phase !== 'MAIN' && !phase?.startsWith('ATTACK')) return patch;
  let out = patch;
  for (const k of ['host_state', 'guest_state'] as const) {
    const st = patch[k] ?? bs[k]; if (!st) continue;
    const next = wakeMainPhaseGrants(st);
    if (next !== st) out = { ...out, [k]: next };
  }
  return out;
}

/** ターンが替わった書き込み＝「次のあなたのターンまで」で掛けられた制限を、掛けた側のターンが始まるときに消す（公式FAQ `WX13-005A`）。 */
function settleSourceTurnStart(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  if (patch.turn_count === undefined || patch.turn_count === bs.turn_count) return patch;
  const hostStarts = (patch.active_user_id ?? bs.active_user_id) === bs.host_id;
  let out = patch;
  for (const k of ['host_state', 'guest_state'] as const) {
    const st = patch[k] ?? bs[k]; if (!st) continue;
    const starts = (k === 'host_state') === hostStarts;
    let next = expireSourceTurnSpans(st, starts ? 'holder' : 'other');   // §5.3 `O-611`
    if (!starts && next.signi_attack_once_per_attack_step === 'until_source_turn') next = { ...next, signi_attack_once_per_attack_step: undefined };
    if (next !== st) out = { ...out, [k]: next };
  }
  return out;
}

/** 新しく場に出たシグニは新しいカード＝《ターン１回》等の回数を数え直す（`engine/usageKey.ts`）。 */
function settleArrivalUsage(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  let out = patch;
  for (const k of ['host_state', 'guest_state'] as const) {
    const st = patch[k]; if (!st) continue;
    const next = resetUsageOfArrivals(bs[k], st);
    if (next !== st) out = { ...out, [k]: next };
  }
  return out;
}

/**
 * 🆕§5.3 `O-582`（2026-12-04）＝**効果で使ったスペルをカットイン窓へ載せる**（全部の書き込みが通るここで1か所）。
 * engine（`queueEffectSpellUse`）が使用者の state に積んだ `queued_effect_spell` を、**窓（`pending_spell`）が空いている盤面**で
 * `pending_spell{effect_use}` へ載せ替え、スペルを使用者のチェックゾーンに置く（通常の使用 `QUEUE_SPELL` と同じ）。
 * ⚠窓が埋まっている間は state に残しておく＝窓が閉じる書き込み（`FINISH_SPELL` 等）で載る。
 */
function settleQueuedEffectSpell(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  const pendingAfter = 'pending_spell' in patch ? patch.pending_spell : bs.pending_spell;
  if (pendingAfter) return patch;
  // 🔴2026-12-21（`O-602`）＝**使用時の宣言（モード・対象）の対話が済むまで窓を開かない**。旧＝モードを選ぶ対話が出た時点で窓が開き、
  //   選んだモードを載せる先が無くなっていた（解決時にもう一度選ばせていた）。対話が済めば次の書き込みでここを通る。
  if ('pending_effect' in patch ? patch.pending_effect : bs.pending_effect) return patch;
  for (const key of ['host_state', 'guest_state'] as const) {
    const st = patch[key] ?? bs[key];
    const q = st?.queued_effect_spell;
    if (!st || !q) continue;
    const casterId = key === 'host_state' ? bs.host_id : bs.guest_id;
    // 🆕§5.3 `O-582`＝残っているスタックは窓に預ける＝スペル（とカットイン）の解決が終わってから続きを解決する。
    const stackNow = 'effect_stack' in patch ? patch.effect_stack : bs.effect_stack;
    return {
      ...patch,
      ...(stackNow ? { effect_stack: null } : {}),
      [key]: openSpellCheckZone({ ...st, queued_effect_spell: null }, q.card_num),
      pending_spell: {
        caster_id: casterId, card_num: q.card_num,
        effect_use: { owner: q.owner === 'opponent' ? 'other' : 'caster', ...(q.exile ? { exile: true } : {}) },
        // 支払いが無ければ空＝「支払ったエナ」は0枚（公式FAQ `WX04-063`）。
        paid_energy_colors: q.paid_energy_colors ?? [],
        ...(q.pre_use_virus_removed ? { pre_use_virus_removed: q.pre_use_virus_removed } : {}),
        ...(q.declared_modes ? { declared_modes: [...q.declared_modes] } : {}),
        ...(stackNow ? { parked_stack: stackNow } : {}),
      },
    };
  }
  return patch;
}

/** 場を離れたシグニの覚醒・得た能力などを落とす（`engine/leftFieldMarks.ts`）。 */
function settleLeftMarks(bs: BattleStateRow, patch: Partial<BattleStateRow>): Partial<BattleStateRow> {
  let out = patch;
  for (const k of ['host_state', 'guest_state'] as const) {
    const st = patch[k];
    if (!st) continue;
    const next = settleLeftFieldMarks(bs[k], st);
    if (next !== st) out = { ...out, [k]: next };
  }
  return out;
}

function reduceBattleRaw(bs: BattleStateRow, action: BattleAction): Partial<BattleStateRow> {
  // bs は「純粋遷移は現在盤面から次パッチを計算する」契約を表す引数。多くのケースは payload 完結で
  // 盤面参照が不要だが、盤面依存の遷移（BEGIN_NEXT_TURN の turn_count 加算など）はここから読む。
  switch (action.type) {
    case 'SET_SETUP_PHASE':
      return { setup_phase: action.phase };
    case 'SET_TURN_PHASE': {
      const patch: Partial<BattleStateRow> = { turn_phase: action.phase };
      if (action.state) patch[action.state.key] = action.state.state;
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      return patch;
    }
    case 'SET_REWIND_REQUEST':
      return { rewind_request: action.request };
    case 'ACK_END':
      if (action.cpuBattle) return { host_end_ack: true, guest_end_ack: true };
      return action.isHost ? { host_end_ack: true } : { guest_end_ack: true };
    case 'SUBMIT_JANKEN':
      if (action.cpuPick) return { host_janken: action.pick, guest_janken: action.cpuPick };
      return action.isHost ? { host_janken: action.pick } : { guest_janken: action.pick };
    case 'RESOLVE_JANKEN':
      return action.winnerId
        ? { first_player_id: action.winnerId, setup_phase: 'LRIG_SELECT', host_janken: null, guest_janken: null }
        : { host_janken: null, guest_janken: null };
    case 'SELECT_LRIG':
      return action.isHost
        ? { host_lrig_selected: action.selectedCardNum, host_state: action.state }
        : { guest_lrig_selected: action.selectedCardNum, guest_state: action.state };
    case 'COMPLETE_MULLIGAN':
      return action.isHost
        ? { host_state: action.state, host_mulligan_done: true }
        : { guest_state: action.state, guest_mulligan_done: true };
    case 'START_PLAYING':
      return { global_phase: 'PLAYING', setup_phase: null, active_user_id: action.activeUserId };
    case 'WRITE_STATE': {
      const patch: Partial<BattleStateRow> = { [action.myKey]: settleLeftFieldExiles(action.myState) };
      if (action.opp) patch[action.opp.key] = settleLeftFieldExiles(action.opp.state);
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      if (action.clearPending) patch.pending_effect = null;
      // カットイン応答の完了フラグは現盤面の pending_spell を土台に立てる（他キーは据え置き）。
      if (action.markCutinResponseComplete) {
        patch.pending_spell = { ...bs.pending_spell!, cutin_response_complete: true };
      }
      return patch;
    }
    case 'WRITE_STATES': {
      const patch: Partial<BattleStateRow> = {};
      if (action.states.host_state) patch.host_state = settleLeftFieldExiles(action.states.host_state);
      if (action.states.guest_state) patch.guest_state = settleLeftFieldExiles(action.states.guest_state);
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      return patch;
    }
    case 'QUEUE_SPELL': {
      // 🆕§5.3 `O-138`（2026-09-02）＝解決待ちのスペルは**使用者のチェックゾーンに置かれている**。
      //   これを書かないと「対戦相手のチェックゾーンにスペルがある場合」が永久に偽になり、
      //   スペルカットインで出るレゾナ3枚の【出】が無言 no-op に化ける（型コメント参照）。
      //   ⚠ピース（`kind:'piece'`）はスペルではないので置かない。
      const patch: Partial<BattleStateRow> = {
        [action.casterKey]: action.spell && action.spell.kind !== 'piece'
          ? openSpellCheckZone(action.casterState, action.spell.card_num)
          : action.casterState,
        ...(action.other ? { [action.other.key]: action.other.state } : {}),
        pending_spell: action.spell,
        ...(action.pending ? { pending_effect: action.pending } : {}),
      };
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      return patch;
    }
    case 'FINISH_SPELL': {
      const patch: Partial<BattleStateRow> = {
        // 🆕§5.3 `O-138`＝スペルがチェックゾーンを離れる（残すと幽霊のスペルで条件が常時成立する）。
        [action.casterKey]: closeSpellCheckZone(action.casterState),
        pending_spell: null,
        pending_effect: null,
      };
      if (action.other) patch[action.other.key] = action.other.state;
      return patch;
    }
    case 'FINISH_CUTIN': {
      const patch: Partial<BattleStateRow> = {
        [action.playerKey]: closeSpellCheckZone(action.playerState),
        pending_spell: null,
      };
      // 🆕§5.3 `O-138`＝窓が閉じたらチェックゾーンからも降ろす（使用者側／応答者側のどちらに載っていても）。
      if (action.caster) patch[action.caster.key] = closeSpellCheckZone(action.caster.state);
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      return patch;
    }
    case 'ADVANCE_TURN_WITH_STATE': {
      const patch: Partial<BattleStateRow> = { [action.playerKey]: action.playerState, turn_phase: action.phase };
      if (action.opp) patch[action.opp.key] = action.opp.state;
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      return patch;
    }
    case 'BEGIN_NEXT_TURN': {
      const patch: Partial<BattleStateRow> = { [action.myKey]: action.myState };
      if (action.opp) patch[action.opp.key] = action.opp.state;
      patch.turn_phase = 'UP';
      // 追加ターン（activeUserId 省略）は active_user_id キー自体を書かず据え置く。
      if (action.activeUserId !== undefined) patch.active_user_id = action.activeUserId;
      patch.turn_count = bs.turn_count + 1;
      return patch;
    }
    case 'SET_STACK':
      return { effect_stack: action.settle && action.stack ? (isStackDone(action.stack) ? null : action.stack) : action.stack };
    case 'RESOLVE_EFFECT_STEP': {
      const patch: Partial<BattleStateRow> = {
        host_state: action.hostState,
        guest_state: action.guestState,
      };
      if (action.clearPendingSpell) patch.pending_spell = null;
      // 🆕2026-12-04＝カットインの「選んだ肢」でスペルが打ち消された（`counterable_spell_this_turn.countered`）＝
      //   効果を解決し終えたら**スペルの窓を閉じる**（打ち消したスペルは置き場へ移し済み＝解決しない）。
      //   ⚠ここで1か所にまとめる＝打ち消しの肢は即時解決（`performCutinUse`）と対話の後の再開（汎用の効果解決）の両方から来る。
      if (action.pending === null && bs.pending_spell && !action.clearPendingSpell) {
        const casterIsHost = bs.pending_spell.caster_id === bs.host_id;
        const caster = casterIsHost ? action.hostState : action.guestState;
        const mark = caster.counterable_spell_this_turn;
        if (mark?.countered && mark.cardNum === bs.pending_spell.card_num) {
          patch.pending_spell = null;
          const cleared = closeSpellCheckZone(consumeCounterableSpellThisTurn(caster));
          if (casterIsHost) patch.host_state = cleared; else patch.guest_state = cleared;
        }
      }
      if (action.cutinUsed && bs.pending_spell && patch.pending_spell === undefined) {
        patch.pending_spell = { ...bs.pending_spell, cutins_used: [...(bs.pending_spell.cutins_used ?? []), action.cutinUsed] };
      }
      if (action.spellTriggers?.length && bs.pending_spell) {
        const ps = patch.pending_spell ?? bs.pending_spell;
        patch.pending_spell = { ...ps, use_triggers: [...(ps.use_triggers ?? []), ...action.spellTriggers] };
      }
      patch.pending_effect = action.pending;
      // 完了時のみ settle：スタックが解決済みなら併せてクリアする（未解決なら次エントリ処理へ残す）。
      if (action.pending === null && action.settleStackOnDone) {
        const stack = bs.effect_stack ?? null;
        if (stack && isStackDone(stack)) patch.effect_stack = null;
      }
      // ⚠ settle より後に適用する＝解決中に積まれたトリガーがあれば「解決済みなのでクリア」に勝つ
      //   （盤面差分で新しく発火した効果は、直前のスタックが解決済みでも新スタックとして残す）。
      if (action.effectStack !== undefined) patch.effect_stack = action.effectStack;
      // FORCE_END_TURN：解決結果の上にターン終了を重ねる（`BEGIN_NEXT_TURN` と同じ3キー）。
      if (action.beginNextTurn) {
        patch.turn_phase = 'UP';
        patch.active_user_id = action.beginNextTurn.activeUserId;
        patch.turn_count = bs.turn_count + 1;
      }
      return patch;
    }
    case 'END_GAME': {
      const patch: Partial<BattleStateRow> = {
        [action.myKey]: action.myState,
        global_phase: 'FINISHED',
        winner_id: action.winnerId,
      };
      if (action.opp) patch[action.opp.key] = action.opp.state;
      return patch;
    }
    default: {
      // 網羅性チェック：新しい action を足したら必ず case を追加させる。
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}
