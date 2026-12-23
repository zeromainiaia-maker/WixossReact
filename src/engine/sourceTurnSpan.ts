// 🆕2026-12-23（§5.3 `O-611`・公式FAQ `WX13-005A`）＝**「次のあなたのターンまで」**（あなた＝効果の持ち主）の期間。
//   掛けた側のターンが始まるまで続く＝対戦相手が追加ターンを得たら、その追加ターンの間も続く。
//   🔴旧＝「次の対戦相手のターン終了時まで」と同じ置き場にそのまま積んでいた＝追加ターンの前に消えた。
// 🔑置き場は読み手の多い既存の表（`*_until_opp_turn`・`blocked_actions`・`field_grants_active`）のまま、**期限の印だけ**を足す。
//   付ける＝`runWithSourceTurnSpan`（`executeAction` と選択後の適用の入口）／ターンの終わりに残す＝`keepSourceTurn*`／
//   消す＝`expireSourceTurnSpans`（`reduceBattle` がターンの替わる書き込みで1回だけ呼ぶ）。
import type { PlayerState } from '../types';
import type { EffectAction } from '../types/effects';
import type { ExecCtx, ExecResult } from './execUtils';

/** どちらのターンが始まったら消えるか（その記録を持つ PlayerState の持ち主から見て）。 */
export type SourceTurnOf = 'holder' | 'other';

const SPAN = 'UNTIL_NEXT_OWN_TURN';

type Spanned = { duration?: string; until?: string };

export function hasSourceTurnSpan(action: EffectAction): boolean {
  const a = action as Spanned;
  return a.duration === SPAN || a.until === SPAN;
}

/** 実際に積むときの期間（行動の封じは「このターン」の表、それ以外は「次の相手ターン終了時まで」の表）。 */
function storedForm(action: EffectAction): EffectAction {
  const a = action as Spanned;
  if (action.type === 'BLOCK_ACTION') return { ...action, until: 'END_OF_TURN' } as EffectAction;
  return { ...action, ...(a.duration === SPAN ? { duration: 'UNTIL_OPP_TURN_END' } : {}), ...(a.until === SPAN ? { until: 'UNTIL_OPP_TURN_END' } : {}) } as EffectAction;
}

const removeOnce = (list: readonly string[], gone: readonly string[]): string[] => {
  const left = [...gone];
  return list.filter(x => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false; });
};

/** `before` から増えた記録に期限の印を付ける。 */
function markSourceTurn(before: PlayerState, after: PlayerState, until: SourceTurnOf): PlayerState {
  if (before === after) return after;
  let st = after;
  const mark = <T extends object>(list: T[], old: readonly T[] | undefined): T[] =>
    list.map(x => (old?.includes(x) ? x : { ...x, untilTurnOf: until }));
  if (after.power_mods_until_opp_turn !== before.power_mods_until_opp_turn && after.power_mods_until_opp_turn) {
    st = { ...st, power_mods_until_opp_turn: mark(after.power_mods_until_opp_turn, before.power_mods_until_opp_turn) };
  }
  if (after.granted_effects_until_opp_turn !== before.granted_effects_until_opp_turn && after.granted_effects_until_opp_turn) {
    st = { ...st, granted_effects_until_opp_turn: Object.fromEntries(Object.entries(after.granted_effects_until_opp_turn)
      .map(([n, effs]) => [n, mark(effs, before.granted_effects_until_opp_turn?.[n])])) };
  }
  if (after.lrig_granted_auto_effects_until_opp_turn !== before.lrig_granted_auto_effects_until_opp_turn && after.lrig_granted_auto_effects_until_opp_turn) {
    st = { ...st, lrig_granted_auto_effects_until_opp_turn: mark(after.lrig_granted_auto_effects_until_opp_turn, before.lrig_granted_auto_effects_until_opp_turn) };
  }
  if (after.field_grants_active !== before.field_grants_active && after.field_grants_active) {
    st = { ...st, field_grants_active: mark(after.field_grants_active, before.field_grants_active) };
  }
  if (after.keyword_grants_until_opp_turn !== before.keyword_grants_until_opp_turn) {
    const added = Object.entries(after.keyword_grants_until_opp_turn ?? {}).flatMap(([cardNum, kws]) =>
      removeOnce(kws, before.keyword_grants_until_opp_turn?.[cardNum] ?? []).map(keyword => ({ cardNum, keyword, untilTurnOf: until })));
    if (added.length > 0) st = { ...st, keyword_grants_until_turn_of: [...(st.keyword_grants_until_turn_of ?? []), ...added] };
  }
  if (after.blocked_actions !== before.blocked_actions) {
    const added = removeOnce(after.blocked_actions ?? [], before.blocked_actions ?? []).map(id => ({ id, untilTurnOf: until }));
    if (added.length > 0) st = { ...st, blocked_actions_until_turn_of: [...(st.blocked_actions_until_turn_of ?? []), ...added] };
  }
  return st;
}

/** 「次のあなたのターンまで」の action を実行し、増えた記録に印を付ける。対象の選択を挟むときは、選んだ後の action にも期間を戻す。 */
export function runWithSourceTurnSpan(action: EffectAction, ctx: ExecCtx, run: (a: EffectAction) => ExecResult): ExecResult {
  const r = run(storedForm(action));
  const marked = { ...r,
    ownerState: markSourceTurn(ctx.ownerState, r.ownerState, 'holder'),
    otherState: markSourceTurn(ctx.otherState, r.otherState, 'other') } as ExecResult;
  if (marked.done) return marked;
  const p = marked.pending as { thenAction?: EffectAction };
  if (!p.thenAction || p.thenAction.type !== action.type) return marked;
  const orig = action as Spanned;
  return { ...marked, pending: { ...marked.pending, thenAction: { ...p.thenAction,
    ...(orig.duration ? { duration: orig.duration } : {}), ...(orig.until ? { until: orig.until } : {}) } } } as ExecResult;
}

type LongStores = Pick<PlayerState, 'keyword_grants_until_opp_turn' | 'granted_effects_until_opp_turn' | 'power_mods_until_opp_turn' | 'lrig_granted_auto_effects_until_opp_turn'>;

const some = <T>(list: T[] | undefined): T[] | undefined => (list?.length ? list : undefined);
const someRec = <V>(r: Record<string, V>): Record<string, V> | undefined => (Object.keys(r).length > 0 ? r : undefined);

/** 「次の対戦相手のターン終了時まで」の表を消すときに残すぶん（印の付いた記録）。 */
export function keepSourceTurnLongGrants(state: PlayerState): LongStores {
  const kws: Record<string, string[]> = {};
  for (const { cardNum, keyword } of state.keyword_grants_until_turn_of ?? []) {
    // 途中で失ったキーワードは戻さない
    if (state.keyword_grants_until_opp_turn?.[cardNum]?.includes(keyword)) kws[cardNum] = [...(kws[cardNum] ?? []), keyword];
  }
  return {
    keyword_grants_until_opp_turn: someRec(kws),
    granted_effects_until_opp_turn: someRec(Object.fromEntries(Object.entries(state.granted_effects_until_opp_turn ?? {})
      .map(([n, effs]) => [n, effs.filter(e => e.untilTurnOf)] as const).filter(([, effs]) => effs.length > 0))),
    power_mods_until_opp_turn: some(state.power_mods_until_opp_turn?.filter(m => m.untilTurnOf)),
    lrig_granted_auto_effects_until_opp_turn: some(state.lrig_granted_auto_effects_until_opp_turn?.filter(e => e.untilTurnOf)),
  };
}

/** ターン終了時に残す行動の封じ（接尾辞なしの分は毎ターン落ちるので、台帳から戻す）。 */
export const keepSourceTurnBlocks = (state: PlayerState): string[] => (state.blocked_actions_until_turn_of ?? []).map(b => b.id);

/** ターン終了時に残す場レベルの付与。 */
export function keepSourceTurnFieldGrants(state: PlayerState): NonNullable<PlayerState['field_grants_active']> {
  const grants = state.field_grants_active;
  return Array.isArray(grants) ? grants.filter(g => g.untilTurnOf) : [];
}

/** `who` のターンが始まった＝そこまでの記録を消す。変わらなければ同じ参照を返す。 */
export function expireSourceTurnSpans(state: PlayerState, who: SourceTurnOf): PlayerState {
  const over = (x: { untilTurnOf?: SourceTurnOf }) => x.untilTurnOf === who;
  let st = state;
  if (st.power_mods_until_opp_turn?.some(over)) st = { ...st, power_mods_until_opp_turn: some(st.power_mods_until_opp_turn.filter(m => !over(m))) };
  if (Object.values(st.granted_effects_until_opp_turn ?? {}).some(effs => effs.some(over))) {
    st = { ...st, granted_effects_until_opp_turn: someRec(Object.fromEntries(Object.entries(st.granted_effects_until_opp_turn!)
      .map(([n, effs]) => [n, effs.filter(e => !over(e))] as const).filter(([, effs]) => effs.length > 0))) };
  }
  if (st.lrig_granted_auto_effects_until_opp_turn?.some(over)) {
    st = { ...st, lrig_granted_auto_effects_until_opp_turn: some(st.lrig_granted_auto_effects_until_opp_turn.filter(e => !over(e))) };
  }
  if (st.field_grants_active?.some(over)) st = { ...st, field_grants_active: some(st.field_grants_active.filter(g => !over(g))) };
  const kws = st.keyword_grants_until_turn_of;
  if (kws?.some(over)) {
    const gone = kws.filter(over);
    st = { ...st, keyword_grants_until_turn_of: some(kws.filter(k => !over(k))),
      keyword_grants_until_opp_turn: someRec(Object.fromEntries(Object.entries(st.keyword_grants_until_opp_turn ?? {})
        .map(([n, list]) => [n, removeOnce(list, gone.filter(g => g.cardNum === n).map(g => g.keyword))] as const).filter(([, list]) => list.length > 0))) };
  }
  const blocks = st.blocked_actions_until_turn_of;
  if (blocks?.some(over)) {
    st = { ...st, blocked_actions_until_turn_of: some(blocks.filter(b => !over(b))),
      blocked_actions: removeOnce(st.blocked_actions ?? [], blocks.filter(over).map(b => b.id)) };
  }
  return st;
}
