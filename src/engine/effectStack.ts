import type { StackEntry, EffectStack } from '../types';

/**
 * 《自分ターン》/《相手ターン》ゲート: triggerCondition.turnOwner があれば現ターンと照合し、
 * 合わないAUTOトリガーをスタック投入前に弾く（self=効果オーナーのターン / opponent=相手のターン）。
 * turnOwner 無しのエントリ（通常のAUTO/ACTIVATED/LB等）は常に通す。
 */
function turnGateOk(entry: StackEntry, turnPlayerId: string): boolean {
  const to = entry.effect?.triggerCondition?.turnOwner;
  if (!to) return true;
  const isControllerTurn = entry.playerId === turnPlayerId;
  return to === 'self' ? isControllerTurn : !isControllerTurn;
}

/**
 * スタックを生成する。
 * 1つ以下の効果しか持たないプレイヤーは自動的に順序確定済みとなる。
 */
export function initStack(turnPlayerId: string, entriesIn: StackEntry[]): EffectStack {
  const entries = entriesIn.filter(e => turnGateOk(e, turnPlayerId));
  const pendingTurn = entries.filter(e => e.playerId === turnPlayerId);
  const pendingOpp  = entries.filter(e => e.playerId !== turnPlayerId);
  const orderTurnDone = pendingTurn.length <= 1;
  const orderOppDone  = pendingOpp.length  <= 1;
  const queue = (orderTurnDone && orderOppDone)
    ? buildQueue(pendingTurn, pendingOpp)
    : [];
  return { turnPlayerId, pendingTurn, pendingOpp, orderTurnDone, orderOppDone, queue };
}

/**
 * ターンプレイヤーが自分の効果の順序を確定する。
 * orderedIds: pendingTurn の id を希望する発動順に並べたもの。
 */
export function confirmTurnOrder(stack: EffectStack, orderedIds: string[]): EffectStack {
  const pendingTurn = reorder(stack.pendingTurn, orderedIds);
  const next = { ...stack, pendingTurn, orderTurnDone: true };
  return maybeFinalize(next);
}

/**
 * 相手プレイヤーが自分の効果の順序を確定する。
 */
export function confirmOppOrder(stack: EffectStack, orderedIds: string[]): EffectStack {
  const pendingOpp = reorder(stack.pendingOpp, orderedIds);
  const next = { ...stack, pendingOpp, orderOppDone: true };
  return maybeFinalize(next);
}

/** 両者確定済みならキューを構築（ターンプレイヤーの効果→相手の効果の順） */
function maybeFinalize(stack: EffectStack): EffectStack {
  if (!stack.orderTurnDone || !stack.orderOppDone) return stack;
  return { ...stack, queue: buildQueue(stack.pendingTurn, stack.pendingOpp) };
}

function buildQueue(turn: StackEntry[], opp: StackEntry[]): StackEntry[] {
  // `resolveLast`＝ライフバーストの解決後（カードがエナゾーンに置かれたあと）に誘発する【自】（公式FAQ `WDA-F03-13`）。
  const all = [...turn, ...opp];
  return [...all.filter(e => !e.resolveLast), ...all.filter(e => e.resolveLast)];
}

function reorder(entries: StackEntry[], orderedIds: string[]): StackEntry[] {
  const map = new Map(entries.map(e => [e.id, e]));
  const ordered = orderedIds.map(id => map.get(id)).filter((e): e is StackEntry => !!e);
  // orderedIds に含まれていないものを末尾に追加（安全策）
  const seen = new Set(orderedIds);
  const rest = entries.filter(e => !seen.has(e.id));
  return [...ordered, ...rest];
}

/** キュー先頭を取り出す */
export function shiftQueue(stack: EffectStack): { entry: StackEntry | null; newStack: EffectStack } {
  if (stack.queue.length === 0) return { entry: null, newStack: stack };
  const [entry, ...queue] = stack.queue;
  return { entry, newStack: { ...stack, queue, gathering: undefined } };
}

/** 整列が完了してキューが準備済みかどうか */
export function isReadyToResolve(stack: EffectStack): boolean {
  return stack.orderTurnDone && stack.orderOppDone;
}

/** スタックが完全に空（解決すべき効果なし）かどうか */
export function isStackDone(stack: EffectStack): boolean {
  return isReadyToResolve(stack) && stack.queue.length === 0;
}

/**
 * 既存スタックに新しいエントリを追加する。
 * 追加後は順序が未確定に戻る（両プレイヤーが再度整列の機会を得る）。
 *
 * 両プレイヤーが既に順序確定済みの場合（解決中に新トリガーが発生した場合）は、
 * 解決済みエントリの二重発動を防ぐためキューに直接追記する。
 */
export function pushToStack(stack: EffectStack, entriesIn: StackEntry[]): EffectStack {
  const entries = entriesIn.filter(e => turnGateOk(e, stack.turnPlayerId));
  // 🔴2026-12-23（`WD02-007`）＝**空になったスタックへ足すのは新しい回**＝同時に誘発した【自】の順番は持ち主が選ぶ（公式英語FAQ v2）。
  //   旧＝選択を挟んだ効果（空のスタックが残る）の後だけ、整列なしでキューに直結していた。
  if (entries.length > 0 && (stack.gathering || isStackDone(stack))) {
    const waiting = stack.gathering ? [...stack.pendingTurn, ...stack.pendingOpp] : [];
    return { ...stack, ...initStack(stack.turnPlayerId, [...waiting, ...entries]), gathering: true };
  }
  const addTurn = entries.filter(e => e.playerId === stack.turnPlayerId);
  const addOpp  = entries.filter(e => e.playerId !== stack.turnPlayerId);

  // 両者確定済み（解決中に新トリガー発生）→ キューに直接追加
  // 🔴**§5.6 `C-9` `R-52`（2026-09-17）＝追記もターンプレイヤー優先**（EN Triggered ability＝
  //   「同時に発動したトリガーはターンプレイヤーの分を全部処理してから非ターンプレイヤー」）。
  //   旧は `...entries`（**呼び出し側が渡した配列の順**）をそのまま繋いでいたので、両者のトリガーが
  //   1回のバッチで来ると**非ターンプレイヤーの効果が先に解決しうる**（実例＝ライフバースト解決で
  //   `[被クラッシュ側（＝非ターンプレイヤー）のトリガー, クラッシュした側（＝ターンプレイヤー）のトリガー]`
  //   の順に渡していた）。⚠並べ替えるのは**今回足す分だけ**＝既存 `queue` は解決順が確定済みなので触らない。
  if (stack.orderTurnDone && stack.orderOppDone) {
    return {
      ...stack,
      pendingTurn: [...stack.pendingTurn, ...addTurn],
      pendingOpp:  [...stack.pendingOpp,  ...addOpp],
      queue: [...stack.queue, ...buildQueue(addTurn, addOpp)],
    };
  }

  const pendingTurn = [...stack.pendingTurn, ...addTurn];
  const pendingOpp  = [...stack.pendingOpp,  ...addOpp];
  // 追加があったプレイヤーの確定をリセット
  const orderTurnDone = addTurn.length === 0 ? stack.orderTurnDone : pendingTurn.length <= 1;
  const orderOppDone  = addOpp.length  === 0 ? stack.orderOppDone  : pendingOpp.length  <= 1;
  const next: EffectStack = { ...stack, pendingTurn, pendingOpp, orderTurnDone, orderOppDone, queue: [] };
  return maybeFinalize(next);
}
