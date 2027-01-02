import type { AttackNegationWindow, PlayerState } from '../../../types';

/** `assist`＝アシストルリグのアタック（「センタールリグ」と書く無効化は対象外）。 */
export type AttackKind = 'signi' | 'lrig' | 'assist';
export type NegateEscapeChoice = 'accept' | 'discard';

/**
 * 🆕§5.3 `O-555`(l)＝センタールリグの「（次の）アタックは対戦相手の効果によって無効にならない」か。
 * 宣言前は予約（`lrig_attack_negate_immune_this_turn`）、宣言後はそのアタックの印（`lrig_attack_negate_immune_attack`）。
 */
export function isLrigAttackNegateImmune(state: PlayerState, cardNum: string | undefined): boolean {
  if (!cardNum || state.field.lrig.at(-1) !== cardNum) return false;
  return !!state.lrig_attack_negate_immune_this_turn || !!state.lrig_attack_negate_immune_attack;
}
/** このターンのアタックで、対象に登録された無効化（「次に」「毎回」「手札をN枚捨てないかぎり」）を読む。耐性は見ない。 */
function registeredNegation(attackerState: PlayerState, cardNum: string | undefined): { negated: boolean; escapeDiscard?: number } {
  if (!cardNum) return { negated: false };
  if ((attackerState.negated_attacks ?? []).includes(cardNum) || (attackerState.negated_attacks_every ?? []).includes(cardNum)) return { negated: true };
  const escapeDiscard = attackerState.negated_attacks_escape?.[cardNum];
  return escapeDiscard ? { negated: true, escapeDiscard } : { negated: false };
}

/**
 * 指定アタッカーに登録された NEGATE_ATTACK と手札捨て回避枚数を共通取得する。
 * ⚠`negated_attacks` は「アタックできなくなるカードの持ち主の state」に積む規約なので、
 * 渡すのは**アタッカー自身の state**（防御側の state ではない）。
 */
export function getTargetedAttackNegation(
  attackerState: PlayerState,
  attackerCardNum: string | undefined,
): { negated: boolean; escapeDiscard?: number } {
  // 🆕§5.3 `O-543`（`WX26-P1-022-E2`）＝センタールリグのアタックは対戦相手の効果によって無効にならない。
  if (isLrigAttackNegateImmune(attackerState, attackerCardNum)) return { negated: false };
  return registeredNegation(attackerState, attackerCardNum);
}

/** 条件に合う窓を**全部**1回ずつ数える（別々の効果はどれもこのアタックで誘発する）。 */
function consumeWindows(state: PlayerState, hit: (w: AttackNegationWindow) => boolean): { negated: boolean; state: PlayerState; remaining: number } {
  // ⚠旧形式（1つのオブジェクト）で保存された対戦中の盤面も読む。
  const raw = state.negate_opp_attacks as AttackNegationWindow[] | AttackNegationWindow | undefined;
  const windows = !raw ? [] : Array.isArray(raw) ? raw : [raw];
  const left = (w: AttackNegationWindow) => w.remaining === 'ALL' ? Infinity : w.remaining;
  const negated = windows.some(w => left(w) > 0 && hit(w));
  if (!negated) return { negated, state, remaining: Math.max(0, ...windows.map(left)) };
  const next = windows
    .map(w => hit(w) && w.remaining !== 'ALL' ? { ...w, remaining: w.remaining - 1 } : w)
    .filter(w => left(w) > 0);
  return { negated, state: { ...state, negate_opp_attacks: next.length > 0 ? next : undefined }, remaining: Math.max(0, ...next.map(left)) };
}
/**
 * 🆕2026-12-29（CPU観戦の報告 773e732b）＝シグニのアタックがあと何回無効になるか（「一度目か二度目のアタックを無効にする」の残り）。
 * `lrig`＝その回数をルリグのアタックとも共有する。回数の限定が無いもの（`ALL`）は順番を変えても通らないので数えない。
 */
export function pendingSigniAttackNegations(attacker: PlayerState, defender: PlayerState): { count: number; lrig: boolean } {
  const windows = [
    ...(defender.own_effects_cannot_negate_signi_attack_this_turn ? [] : [defender.negate_opp_attacks ?? []].flat()),
    ...[attacker.negate_opp_attacks ?? []].flat().filter(w => w.anyPlayer),
  ].filter(w => w.signi);
  if (windows.some(w => w.remaining === 'ALL')) return { count: 0, lrig: false };
  const count = Math.max(0, ...windows.map(w => Number(w.remaining)));
  return { count, lrig: windows.some(w => w.lrig && w.remaining === count) };
}

const windowCovers = (w: AttackNegationWindow, kind: AttackKind) => kind === 'signi' ? w.signi : kind === 'lrig' ? w.lrig : !!w.assist;

/**
 * NEGATE_NTH_ATTACK の窓を消費する。対象外の攻撃種別では減らさない。
 */
export function consumeNthAttackNegation(
  defender: PlayerState,
  kind: AttackKind,
): { negated: boolean; defender: PlayerState; remaining: number } {
  const r = consumeWindows(defender, w => windowCovers(w, kind));
  return { negated: r.negated, defender: r.state, remaining: r.remaining };
}

/**
 * 🆕2026-12-06（§5.8 `WX05-025` LB・公式FAQ④）＝「このターン、次にセンタールリグかシグニがアタックしたとき」は
 * **「対戦相手の」が無い＝自分のアタックも無効にする**。窓は効果の持ち主の state にある（`anyPlayer`）＝
 * 持ち主自身がアタックしたときは、アタッカーの state の窓を消費する。
 */
export function consumeOwnAnyPlayerAttackNegation(
  attacker: PlayerState,
  kind: AttackKind,
): { negated: boolean; attacker: PlayerState; remaining: number } {
  const r = consumeWindows(attacker, w => !!w.anyPlayer && windowCovers(w, kind));
  return { negated: r.negated, attacker: r.state, remaining: r.remaining };
}

/**
 * 🆕2026-12-21＝**アタック宣言のときに、前もって登録された無効化をまとめて判定する**（シグニ・ルリグ共通）。
 *
 * 🔴公式FAQ（`WXDi-P01-020`／`WXDi-D06-010`／`WX10-018`／`WXK01-028`）＝無効にされるアタックでも
 *   「アタックしたとき」の能力は**発動する**（無効化も同じ「アタックしたとき」のトリガーで、ターンプレイヤー側が先に解決する）。
 *   旧実装は宣言した時点で処理を打ち切り、アタック時の能力が1つも発動しなかった。
 *   ⇒ ここは「無効になる」と決めるだけ。呼び手は宣言を最後まで進め、`cancel_current_signi_attack`／`cancel_current_lrig_attack` を立てて
 *     解決時にバトル・ダメージ（ルリグはガードステップも）を止める。
 * ⚠該当する無効化は**全部**消費する（`WXDi-P04-031` FAQ＝両方とも次のアタックで発動してしまう）。
 * @returns `escapeDiscard`＝手札をN枚捨てれば通せる（ほかに無効化が無いときだけ）。`escape` を渡して呼び直すと確定する。
 */
export function resolveDeclaredAttackNegation(
  attacker: PlayerState,
  defender: PlayerState,
  o: { cardNum: string; kind: AttackKind; protectedFromOpponent?: boolean; escape?: NegateEscapeChoice },
): { attacker: PlayerState; defender: PlayerState; negated: boolean; byOwnEffectOnly: boolean; escapeDiscard?: number } {
  const nth = consumeNthAttackNegation(defender, o.kind);
  const own = consumeOwnAnyPlayerAttackNegation(attacker, o.kind);
  const registered = registeredNegation(attacker, o.cardNum);
  // 「次に（このルリグが）アタックしたとき、そのアタックは無効にならない」の予約（宣言前の印だけを見る＝前回のアタックの印は読まない）
  const lrigImmune = o.kind === 'lrig' && !!attacker.lrig_attack_negate_immune_this_turn;
  const oppBlocked = lrigImmune || !!o.protectedFromOpponent
    || (o.kind === 'signi' && !!defender.own_effects_cannot_negate_signi_attack_this_turn);
  const ownNegated = own.negated && !lrigImmune
    && !(o.kind === 'signi' && attacker.own_effects_cannot_negate_signi_attack_this_turn);
  const oppNegated = !oppBlocked && (nth.negated || (registered.negated && registered.escapeDiscard === undefined));
  const escapeDiscard = !oppBlocked && !oppNegated && !ownNegated ? registered.escapeDiscard : undefined;
  const escapeFailed = escapeDiscard !== undefined && o.escape !== 'discard';
  const rest = (own.attacker.negated_attacks ?? []).filter(n => n !== o.cardNum);
  return {
    attacker: own.attacker.negated_attacks ? { ...own.attacker, negated_attacks: rest.length > 0 ? rest : undefined } : own.attacker,
    defender: nth.defender,
    negated: oppNegated || ownNegated || escapeFailed,
    byOwnEffectOnly: ownNegated && !oppNegated,
    ...(escapeDiscard !== undefined && o.escape === undefined ? { escapeDiscard } : {}),
  };
}

/** アタックのために手札を捨てる（捨てた記録つき＝「手札を捨てたとき」の【自】が拾う）。 */
export function discardHandForAttack(state: PlayerState, handIndices: ReadonlySet<number>): PlayerState {
  const discarded = state.hand.filter((_, i) => handIndices.has(i));
  if (discarded.length === 0) return state;
  return {
    ...state,
    hand: state.hand.filter((_, i) => !handIndices.has(i)),
    trash: [...state.trash, ...discarded],
    hand_discarded_just: [...(state.hand_discarded_just ?? []), ...discarded],
    turn_hand_discarded_count: (state.turn_hand_discarded_count ?? 0) + discarded.length,
    turn_hand_discarded_cards: [...(state.turn_hand_discarded_cards ?? []), ...discarded],
  };
}

/**
 * 🆕**`ON_ATTACK_LRIG` の解決後にルリグアタックを続けるか／無効化して終わるか**
 * （2026-09-07・意味照合 段2・`WXDi-P09-036-E1`）。
 *
 * 🔴**`negated_attacks`（＝`getTargetedAttackNegation`）では止まらない**＝あちらは**アタック宣言時**に
 *   見る事前登録なので、`ON_ATTACK_LRIG` から無効化しても**もう宣言は済んでいる**。
 *   シグニ側の `cancel_current_signi_attack` と同じ軸で、**アタッカー側**の
 *   `cancel_current_lrig_attack` を見る。
 *
 * ⚠**人間経路（`resolvePendingLrigAttack`）と CPU 経路が同じこの関数を通す**＝
 *   片方だけに足すと「人間だけ無効化される」型の無言のズレになる（§4.2 の3地点セットと同じ規律）。
 * ⚠無効化した場合は**防御側に `lrig_attacked` を立てない**＝ガード応答もダメージも起きない。
 */
export function resolveLrigAttackContinuation(
  attacker: PlayerState,
  defender: PlayerState,
): { cancelled: boolean; attacker: PlayerState; defender: PlayerState } {
  const clearedAttacker: PlayerState = {
    ...attacker,
    pending_lrig_attack: undefined,
    pending_lrig_attack_num: undefined,
    cancel_current_lrig_attack: undefined,
  };
  if (attacker.cancel_current_lrig_attack) {
    return { cancelled: true, attacker: clearedAttacker, defender };
  }
  return {
    cancelled: false,
    attacker: clearedAttacker,
    defender: {
      ...defender,
      field: { ...defender.field, lrig_attacked: true },
      lrig_attacked_by_num: attacker.pending_lrig_attack_num,
    },
  };
}
