import type { PlayerState } from '../types';
import { removeFromField } from './execUtils';

export interface FacedownSigniTarget {
  cardNum: string;
  zoneIndex: number;
}

export interface TurnEndFacedownResolution {
  state: PlayerState;
  flipped: string[];
  trashed: string[];
  facedown: string[];
}

/** 場のシグニを同じゾーンの裏向きカードへ移す。裏向き中はシグニとして扱わない。 */
export function moveFieldSigniFacedown(
  state: PlayerState,
  cardNum: string,
): { state: PlayerState; target?: FacedownSigniTarget } {
  const zoneIndex = state.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
  if (zoneIndex < 0) return { state };

  const facedown = [...(state.field.facedown_signi ?? [null, null, null])] as (string | null)[];
  // 1ゾーンに保持できる裏向きカードは1枚。既存の裏向きカードを失わないよう空振りにする。
  if (facedown[zoneIndex]) return { state };

  // 公式FAQ `WXDi-P05-037` ほか＝付いているカードはトラッシュ等へ置かれるが、**下にあるカードは裏向きのカードの下に残る**。
  const under = state.field.signi[zoneIndex]!.slice(0, -1);
  const lone = state.field.signi.map((s, zi) => (zi === zoneIndex ? [cardNum] : s));
  const removed = removeFromField(cardNum, under.length ? { ...state, field: { ...state.field, signi: lone } } : state);
  facedown[zoneIndex] = cardNum;
  const facedownUnder = under.length ? [...(state.field.facedown_under ?? [null, null, null])] : undefined;
  if (facedownUnder) facedownUnder[zoneIndex] = under;
  return {
    state: { ...removed, field: { ...removed.field, facedown_signi: facedown, ...(facedownUnder ? { facedown_under: facedownUnder } : {}) } },
    target: { cardNum, zoneIndex },
  };
}

/**
 * 裏向きのカードを表向きにした後始末。
 * - 下に残っていたカードは、表向きになったシグニの下に戻る。裏向きのカードがゾーンから離れていれば、下のカードはトラッシュへ（ルール処理）。
 * - 公式FAQ `WXDi-P07-050`＝「このターン、シグニを場に出せない」の間は、表向きになったシグニはルール処理でトラッシュに置かれる。
 */
export function settleFlippedSigni(state: PlayerState, flipped: readonly string[]): PlayerState {
  let s = state;
  const slots = s.field.facedown_under;
  if (slots?.some(v => v?.length)) {
    const next = [...slots];
    const signi = [...s.field.signi] as (string[] | null)[];
    const lost: string[] = [];
    slots.forEach((under, zi) => {
      if (!under?.length || s.field.facedown_signi?.[zi]) return;
      next[zi] = null;
      const top = signi[zi]?.at(-1);
      if (top && flipped.includes(top)) signi[zi] = [...under, ...signi[zi]!];
      else lost.push(...under);
    });
    s = { ...s, trash: lost.length ? [...s.trash, ...lost] : s.trash, field: { ...s.field, signi, facedown_under: next } };
  }
  const banned = (s.signi_deploy_bans ?? []).some(b => b.turnsRemaining > 0 && !b.fromNextTurn
    && !b.cardNames && !b.bySource && b.powerGte === undefined);
  if (banned) for (const n of flipped) {
    if (!s.field.signi.some(z => z?.at(-1) === n)) continue;
    const removed = removeFromField(n, s);
    s = { ...removed, trash: [...removed.trash, n] };
  }
  return s;
}

/** 「この方法で裏向きにした」対象だけを現在ターン終了時の復帰対象へ登録する。 */
export function scheduleTurnEndFacedownReturns(
  state: PlayerState,
  cardNums: readonly string[],
): PlayerState {
  const pending = [...(state.turn_end_facedown_signi_returns ?? [])];
  for (const cardNum of cardNums) {
    const zoneIndex = (state.field.facedown_signi ?? []).findIndex(n => n === cardNum);
    if (zoneIndex < 0 || pending.some(p => p.cardNum === cardNum && p.zoneIndex === zoneIndex)) continue;
    pending.push({ cardNum, zoneIndex, trashIfOccupied: false });
  }
  return pending.length === (state.turn_end_facedown_signi_returns ?? []).length
    ? state
    : { ...state, turn_end_facedown_signi_returns: pending };
}

/** 直前に登録した対象へ「同じ場所が埋まっていればトラッシュ」の後段を付ける。 */
export function markTurnEndFacedownTrashIfOccupied(
  state: PlayerState,
  cardNums: readonly string[],
): PlayerState {
  const targets = new Set(cardNums);
  let changed = false;
  const pending = (state.turn_end_facedown_signi_returns ?? []).map(p => {
    if (!targets.has(p.cardNum) || p.trashIfOccupied) return p;
    changed = true;
    return { ...p, trashIfOccupied: true };
  });
  return changed ? { ...state, turn_end_facedown_signi_returns: pending } : state;
}

/** ターン終了時、元ゾーンが空なら表向きにし、指定された効果だけは埋まっていればトラッシュへ置く。 */
export function resolveTurnEndFacedownReturns(state: PlayerState): TurnEndFacedownResolution {
  const pending = state.turn_end_facedown_signi_returns ?? [];
  const flipAll = state.turn_end_facedown_all ?? [];
  if (pending.length === 0 && flipAll.length === 0) return { state, flipped: [], trashed: [], facedown: [] };

  const signi = [...state.field.signi] as (string[] | null)[];
  const facedown = [...(state.field.facedown_signi ?? [null, null, null])] as (string | null)[];
  const trash = [...state.trash];
  const flipped: string[] = [];
  const trashed: string[] = [];
  const newlyFacedown: string[] = [];

  for (const target of pending) {
    if (facedown[target.zoneIndex] !== target.cardNum) continue;
    const occupied = !!signi[target.zoneIndex]?.length;
    if (!occupied) {
      signi[target.zoneIndex] = [target.cardNum];
      facedown[target.zoneIndex] = null;
      flipped.push(target.cardNum);
    } else if (target.trashIfOccupied) {
      facedown[target.zoneIndex] = null;
      trash.push(target.cardNum);
      trashed.push(target.cardNum);
    }
  }

  let nextState: PlayerState = {
      ...state,
      trash,
      field: { ...state.field, signi, facedown_signi: facedown },
      turn_end_facedown_signi_returns: undefined,
  };
  nextState = settleFlippedSigni(nextState, flipped);

  // 二重遅延の1段目：このターン終了時点で実在する自シグニをすべて裏向きにする。
  // 複数の同予約があっても、最初の予約が移した後は field.signi が空になるため同じカードを重複登録しない。
  const opponentAttackPending = [...(nextState.pending_opponent_attack_facedown_returns ?? [])];
  for (const request of flipAll) {
    const current = nextState.field.signi.map(stack => stack?.at(-1)).filter((cn): cn is string => !!cn);
    for (const cardNum of current) {
      const moved = moveFieldSigniFacedown(nextState, cardNum);
      nextState = moved.state;
      if (!moved.target) continue;
      newlyFacedown.push(cardNum);
      if (request.returnTiming === 'NEXT_OPP_ATTACK_PHASE_START') {
        opponentAttackPending.push({ ...moved.target, sourceCardNum: request.sourceCardNum });
      }
    }
  }
  nextState = {
    ...nextState,
    turn_end_facedown_all: undefined,
    pending_opponent_attack_facedown_returns: opponentAttackPending.length > 0 ? opponentAttackPending : undefined,
  };

  return {
    state: nextState,
    flipped,
    trashed,
    facedown: newlyFacedown,
  };
}

/**
 * 🆕**「次の次のあなたのメインフェイズ開始時」の裏向き復帰**（§5.3 `O-299` 第262バッチ・`WXDi-P00-038-E1`）。
 *
 * 自分のメインフェイズ開始を通るたびに呼ぶ。`mainPhasesRemaining` を1減らし、**0 になった予約だけ**を解決する。
 * 🔑**「同じシグニゾーンにシグニがない場合」だけ表向きになる**（埋まっていたら裏向きのまま据置＝原文どおり）。
 * ⚠**表向きになった分だけ**「対戦相手は手札をN枚捨てる」が起きる（`discard` に合計を返す）＝
 *   埋まっていて表向きにできなかった予約で捨てさせると過剰実行。
 */
export function resolveSecondMainFacedownReturns(
  state: PlayerState,
): { state: PlayerState; flipped: string[]; discard: number } {
  const pending = state.pending_second_main_facedown_returns ?? [];
  if (pending.length === 0) return { state, flipped: [], discard: 0 };
  const signi = [...state.field.signi] as (string[] | null)[];
  const facedown = [...(state.field.facedown_signi ?? [null, null, null])] as (string | null)[];
  const flipped: string[] = [];
  const rest: NonNullable<PlayerState['pending_second_main_facedown_returns']> = [];
  let discard = 0;
  for (const target of pending) {
    const remaining = target.mainPhasesRemaining - 1;
    if (remaining > 0) { rest.push({ ...target, mainPhasesRemaining: remaining }); continue; }
    // 予約が消えている（別経路で表向きになった／取り除かれた）ら黙って落とす。
    if (facedown[target.zoneIndex] !== target.cardNum) continue;
    if (signi[target.zoneIndex]?.length) continue;   // ゾーンが埋まっている＝原文の条件を満たさない
    signi[target.zoneIndex] = [target.cardNum];
    facedown[target.zoneIndex] = null;
    flipped.push(target.cardNum);
    discard += target.oppDiscard;
  }
  return {
    state: settleFlippedSigni({
      ...state,
      field: { ...state.field, signi, facedown_signi: facedown },
      pending_second_main_facedown_returns: rest.length > 0 ? rest : undefined,
    }, flipped),
    flipped,
    discard,
  };
}

/** 次の対戦相手アタックフェイズ開始時、元ゾーンが空の予約対象だけを表向きにする。 */
export function resolveOpponentAttackFacedownReturns(state: PlayerState): TurnEndFacedownResolution {
  const pending = state.pending_opponent_attack_facedown_returns ?? [];
  if (pending.length === 0) return { state, flipped: [], trashed: [], facedown: [] };
  const signi = [...state.field.signi] as (string[] | null)[];
  const facedown = [...(state.field.facedown_signi ?? [null, null, null])] as (string | null)[];
  const flipped: string[] = [];
  for (const target of pending) {
    if (facedown[target.zoneIndex] !== target.cardNum || signi[target.zoneIndex]?.length) continue;
    signi[target.zoneIndex] = [target.cardNum];
    facedown[target.zoneIndex] = null;
    flipped.push(target.cardNum);
  }
  return {
    state: settleFlippedSigni({
      ...state,
      field: { ...state.field, signi, facedown_signi: facedown },
      pending_opponent_attack_facedown_returns: undefined,
    }, flipped),
    flipped,
    trashed: [],
    facedown: [],
  };
}

/**
 * 裏向きカード1枚を、同じゾーンへ表向きで戻す（§6.4 O-9(b)）。
 * 「同じ場所にシグニがない場合」だけ成立する＝ゾーンが埋まっていれば裏向きのまま何もしない。
 */
export function flipFacedownSigniFaceUp(
  state: PlayerState,
  cardNum: string,
): { state: PlayerState; flipped: boolean } {
  const facedown = [...(state.field.facedown_signi ?? [null, null, null])] as (string | null)[];
  const zoneIndex = facedown.findIndex(n => n === cardNum);
  if (zoneIndex < 0) return { state, flipped: false };
  if (state.field.signi[zoneIndex]?.length) return { state, flipped: false };
  const signi = [...state.field.signi] as (string[] | null)[];
  signi[zoneIndex] = [cardNum];
  facedown[zoneIndex] = null;
  return {
    state: settleFlippedSigni({ ...state, field: { ...state.field, signi, facedown_signi: facedown } }, [cardNum]),
    flipped: true,
  };
}
