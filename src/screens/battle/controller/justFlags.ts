import type { CardData, PlayerState, StackEntry } from '../../../types';
import { virusJustCount } from '../../../engine/execUtils';
import type { CardEffect } from '../../../types/effects';
import {
  collectRevealedFromHandTriggers, collectMarkedHandDiscardTriggers, collectZoneMovedTriggers, collectDriveBecameTriggers,
  collectBeatBecameTriggers, collectSelfEventTriggers, collectSelfRevealFromHandTriggers, collectEffectSpellUseTriggers, type TrigCtx,
} from '../../../engine/triggerCollect';

/**
 * 🆕2026-12-06（§5.8 `WX21-030` ペズト）＝「【ウィルス】１つが〜とき」は**1つごとに**誘発する
 * （公式FAQ `WX21-068`「3つ同時に取り除かれた＝1回ずつ合計3回」・`WX19-079`「2ゾーンに1つずつ＝2回」・
 * `WX21-030`「コストで1つ取り除き効果で1つ置いた＝合計2回」）。旧＝印が真偽だけで何個動いても1回だった。
 * ⚠《ターン１回》の能力（`WD19-009`・`WX21-045`「１つ以上」）は1回だけ＝増やさない。
 * 増やした写しは `id` を付け直す（スタックの並び替えキー）。
 */
export function repeatPerVirus(entries: StackEntry[], n: number): StackEntry[] {
  if (n <= 1) return entries;
  const out: StackEntry[] = [];
  for (const e of entries) {
    out.push(e);
    if (e.effect.usageLimit) continue;
    for (let k = 1; k < n; k++) out.push({ ...e, id: `${e.id}~v${k}` });
  }
  return out;
}

/** 「〜した直後」の印（その印を持つ席の state に engine が積む）。 */
export const JUST_FLAG_KEYS = [
  'hand_revealed_just', 'hand_discarded_just', 'zone_moved_just', 'drive_became_just', 'beat_became_just',
  'opp_virus_placed_just', 'opp_virus_removed_just', 'opp_spell_used_just', 'effect_spell_used_just',
] as const;

export function hasJustFlags(st: PlayerState): boolean {
  return JUST_FLAG_KEYS.some(k => { const v = st[k] as unknown; return Array.isArray(v) ? v.length > 0 : !!v; });
}

/**
 * 🆕2026-12-28（報告 cad2d72d＝《コードメイズ　テッサク》の移動時の【自】がバトルの後に発動した）＝
 * **宣言済みのアタックの解決（シグニのバトル・ルリグのガード応答）を待つか**＝先に解決すべき【自】の印が残っている。
 * ⚠アクセの印（`acce_just_done`）は手番の側（＝アタックしている側）しか処理しない＝相手側の印は待たない（待つと止まる）。
 */
export function attackWaitsForTriggers(attacker: PlayerState, defender: PlayerState): boolean {
  return hasJustFlags(attacker) || hasJustFlags(defender) || !!attacker.acce_just_done;
}

/**
 * 🆕2026-10-21＝**1つの席の「〜した直後」の印をすべて処理する**（手札の公開・効果による手札捨て・ゾーン移動・ドライブ・【ビート】・
 * 相手の場のウィルスの増減・相手のスペルの使用）。収集は画面（`BattleScreen` の各 useEffect）と同じ engine の純関数。
 * 🔴なぜ要るか＝ヘッドレス（自己対戦・CPU観戦）には画面の見張りが無く、これらの【自】が一度も発動しなかった。
 * @returns 積む項目・その席の新しい state（印を消し《ターン1回》を記録）・相手の席に記録する《ターン1回》
 */
export function processSeatJustFlags(p: {
  trig: TrigCtx; st: PlayerState; op: PlayerState; id: string; opId: string;
  effectsMap: Map<string, CardEffect[]>; cardMap: Map<string, CardData>;
}): { entries: StackEntry[]; st: PlayerState; opUsedIds: string[] } {
  const { trig, st, op, id, opId } = p;
  const entries: StackEntry[] = [];
  const used: string[] = [];
  const opUsed: string[] = [];
  const revealed = st.hand_revealed_just ?? [];
  if (revealed.length > 0) {
    entries.push(...collectRevealedFromHandTriggers(trig, revealed, st, id, st.hand_revealed_just_source_card_num ?? undefined));
    // ON_SELF_REVEAL_FROM_HAND＝自分の効果で手札から公開したとき、場のシグニ自身の【自】（画面の見張りと同じ）
    const sr = collectSelfRevealFromHandTriggers(trig, st, id);
    entries.push(...sr.entries); used.push(...sr.usedOncePerTurnIds);
  }
  const afterDiscard = st.hand_discarded_just?.length ? collectMarkedHandDiscardTriggers(trig, st, id, op, opId) : null;
  if (afterDiscard) entries.push(...afterDiscard.entries);
  for (const n of st.zone_moved_just ?? []) {
    const r = collectZoneMovedTriggers(trig, n, st, op, id, opId);
    entries.push(...r.entries); used.push(...r.moverUsedIds); opUsed.push(...r.otherUsedIds);
  }
  for (const n of st.drive_became_just ?? []) {
    const r = collectDriveBecameTriggers(trig, n, st, op, id, opId);
    entries.push(...r.entries); used.push(...r.driverUsedIds); opUsed.push(...r.otherUsedIds);
  }
  for (const n of st.beat_became_just ?? []) {
    const r = collectBeatBecameTriggers(trig, n, st, id);
    entries.push(...r.entries); used.push(...r.usedIds);
  }
  const placed = virusJustCount(st.opp_virus_placed_just), removed = virusJustCount(st.opp_virus_removed_just);
  if (placed) { const r = collectSelfEventTriggers(trig, 'ON_OPP_VIRUS_PLACED', st, op, 'ウィルス配置時', id); entries.push(...repeatPerVirus(r.entries, placed)); used.push(...r.usedOncePerTurnIds); }
  if (removed) { const r = collectSelfEventTriggers(trig, 'ON_OPP_VIRUS_REMOVED', st, op, 'ウィルス除去時', id); entries.push(...repeatPerVirus(r.entries, removed)); used.push(...r.usedOncePerTurnIds); }
  if (placed || removed) { const r = collectSelfEventTriggers(trig, 'ON_OPP_VIRUS_CHANGED', st, op, 'ウィルス増減時', id); entries.push(...repeatPerVirus(r.entries, placed + removed)); used.push(...r.usedOncePerTurnIds); }
  for (const [n, oppOwned] of [
    ...(st.opp_spell_used_just ?? []).map(n => [n, true] as const),
    ...(st.effect_spell_used_just ?? []).map(n => [n, false] as const),
  ]) {
    const r = collectEffectSpellUseTriggers(trig, n, oppOwned, st, op, id, opId);
    entries.push(...r.entries); used.push(...r.usedIds); opUsed.push(...r.otherUsedIds);
  }
  const next: PlayerState = {
    ...(afterDiscard?.st ?? st),
    hand_revealed_just: null, hand_revealed_just_source_card_num: null,
    hand_discarded_just: null, hand_discarded_just_boards: null, hand_discarded_just_by_opp: null, self_moved_just: null,
    hand_discarded_just_cause_owner_id: null, hand_discarded_just_cause_card_num: null,
    zone_moved_just: null, drive_became_just: null, beat_became_just: null,
    opp_virus_placed_just: null, opp_virus_removed_just: null, opp_spell_used_just: null, effect_spell_used_just: null,
    ...(used.length > 0 ? { actions_done: [...((afterDiscard?.st ?? st).actions_done ?? []), ...used] } : {}),
  };
  return { entries, st: next, opUsedIds: opUsed };
}
