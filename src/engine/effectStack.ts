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
  // 🔴2026-12-30（公式FAQ「起動能力のコストを支払うことで自動能力もトリガーしますが、発動するのは起動能力の効果を全て処理した後」）
  //   ＝使ったアーツ・【起】と、そのコストで誘発した【自】を一緒に積んだとき。旧＝並べ替えの対象に【起】そのものも入り、
  //   コストの【自】を先に発動できた（相手のターンに使うと、ターンプレイヤーの【自】が必ず先になっていた）。
  const uses = entries.filter(isUse), rest = entries.filter(e => !isUse(e));
  if (uses.length > 0 && rest.length > 0) {
    const turn = rest.filter(e => e.playerId === turnPlayerId), opp = rest.filter(e => e.playerId !== turnPlayerId);
    return { turnPlayerId, pendingTurn: [], pendingOpp: [],
      orderTurnDone: true, orderOppDone: true, queue: [...uses, ...turn, ...opp], regroup: { turn: turn.length > 0, opp: opp.length > 0 } };
  }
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
  return keepAfter([...turn, ...opp]);
}

/** コストで誘発した【自】（`afterEntryId`）を、その能力より後に置く（ほかの順番は変えない）。並べ替えの画面でも同じ関数で並びを直す。 */
export function keepAfter(entries: StackEntry[]): StackEntry[] {
  const ids = new Set(entries.map(e => e.id));
  const held = entries.filter(e => e.afterEntryId && ids.has(e.afterEntryId)
    && entries.findIndex(x => x.id === e.afterEntryId) > entries.indexOf(e));
  if (held.length === 0) return entries;
  return entries.filter(e => !held.includes(e)).flatMap(e => [e, ...held.filter(h => h.afterEntryId === e.id)]);
}

function reorder(entries: StackEntry[], orderedIds: string[]): StackEntry[] {
  const map = new Map(entries.map(e => [e.id, e]));
  const ordered = orderedIds.map(id => map.get(id)).filter((e): e is StackEntry => !!e);
  // orderedIds に含まれていないものを末尾に追加（安全策）
  const seen = new Set(orderedIds);
  const rest = entries.filter(e => !seen.has(e.id));
  return [...ordered, ...rest];
}

/** 誘発ではなく、使った効果そのもの（アーツ・スペル・ピース・【起】）。 */
const isUse = (e: StackEntry): boolean => e.effect?.effectType === 'ACTIVATED';

/** まだ発動していない効果を並べ直す（新しく誘発した側は、待っている分も含めて順番を選び直す・足されていない側は決めた順のまま）。 */
function regroup(stack: EffectStack, waiting: StackEntry[], touched: { turn: boolean; opp: boolean }): EffectStack {
  const pendingTurn = waiting.filter(e => e.playerId === stack.turnPlayerId);
  const pendingOpp = waiting.filter(e => e.playerId !== stack.turnPlayerId);
  return maybeFinalize({
    ...stack, pendingTurn, pendingOpp, regroup: undefined, queue: [],
    orderTurnDone: !touched.turn || pendingTurn.length <= 1, orderOppDone: !touched.opp || pendingOpp.length <= 1,
  });
}

/** キュー先頭を取り出す */
export function shiftQueue(stack: EffectStack): { entry: StackEntry | null; newStack: EffectStack } {
  if (stack.queue.length === 0) return { entry: null, newStack: stack };
  const [entry, ...queue] = stack.queue;
  const next: EffectStack = { ...stack, queue, gathering: undefined };
  return { entry, newStack: stack.regroup && !queue.some(isUse) ? regroup(next, queue, stack.regroup) : next };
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
 * 解決の途中で足す分は、まだ発動していない効果に**合流して並べ直す**（`regroup`）。
 */
export function pushToStack(stack: EffectStack, entriesIn: StackEntry[]): EffectStack {
  const entries = entriesIn.filter(e => turnGateOk(e, stack.turnPlayerId));
  // 🔴2026-12-23（`WD02-007`）＝**空になったスタックへ足すのは新しい回**＝同時に誘発した【自】の順番は持ち主が選ぶ（公式英語FAQ v2）。
  //   旧＝選択を挟んだ効果（空のスタックが残る）の後だけ、整列なしでキューに直結していた。
  if (entries.length > 0 && (stack.gathering || isStackDone(stack))) {
    const waiting = !stack.gathering ? [] : isReadyToResolve(stack) ? stack.queue : [...stack.pendingTurn, ...stack.pendingOpp];
    return { ...stack, ...initStack(stack.turnPlayerId, [...waiting, ...entries]), gathering: true };
  }
  const addTurn = entries.filter(e => e.playerId === stack.turnPlayerId);
  const addOpp  = entries.filter(e => e.playerId !== stack.turnPlayerId);

  // 両者確定済み（解決中に新トリガー発生）＝待っている分に合流させる。
  // 🔴2026-12-27＝旧は**待ち行列の末尾に足していた**（非ターンプレイヤーの分が先に待っていると、後から誘発したターンプレイヤーの効果が後回しになった）。
  //   公式FAQ `WX05-020`＝「1つ目の発動が終わると…トリガーしている状態となり、この場合は**ターンプレイヤーから先に**発動する」／
  //   `WX15-036`＝Aの【出】がトリガーした後でも、先にトリガーしていたBの【自】と好きな順番で発動できる。
  if (stack.orderTurnDone && stack.orderOppDone) {
    if (entries.length === 0) return stack;
    const touched = { turn: addTurn.length > 0 || !!stack.regroup?.turn, opp: addOpp.length > 0 || !!stack.regroup?.opp };
    // 使ったアーツ・スペル・【起】そのものが待っている間は、それより先に誘発を発動しない＝それが済んでから並べ直す。
    return stack.queue.some(isUse)
      ? { ...stack, queue: [...stack.queue, ...entries], regroup: touched }
      : regroup(stack, [...stack.queue, ...entries], touched);
  }

  const pendingTurn = [...stack.pendingTurn, ...addTurn];
  const pendingOpp  = [...stack.pendingOpp,  ...addOpp];
  // 追加があったプレイヤーの確定をリセット
  const orderTurnDone = addTurn.length === 0 ? stack.orderTurnDone : pendingTurn.length <= 1;
  const orderOppDone  = addOpp.length  === 0 ? stack.orderOppDone  : pendingOpp.length  <= 1;
  const next: EffectStack = { ...stack, pendingTurn, pendingOpp, orderTurnDone, orderOppDone, queue: [] };
  return maybeFinalize(next);
}
