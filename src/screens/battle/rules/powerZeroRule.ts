// 🆕2026-12-23（§5.3 `O-612`・公式FAQ `WX07-006`）＝**パワー0以下のバニッシュ（ルール処理）は、残っている【自】より先**。
//   🔴旧＝スタックが空になるまで待っていた＝その間パワー0のシグニが場に残り、後の【自】の対象・数になった。
//   関所は体数・レベル・リミットの超過（`limitRuleBeforeStack`）と同じ＝スタックの次の1件を解決する前。
import type { BattleStateRow, CardData } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { isReadyToResolve } from '../../../engine/effectStack';
import { acceCardsAt } from '../../../utils/acce';
import { powerZeroBanishCandidates } from '../controller/resolveSigniBattle';

/**
 * 処理済みの盤面の指紋（同じ盤面を2回処理しない）。
 * 🆕§5.3 `O-558`＝「重なりの枚数・ダウン・アクセ」を含める＝離場置換で**場に残った**個体（下のカードを捨てた／アクセを除外した）は、
 *   パワー0のままなら次のルール処理でバニッシュされる（置換はもう使えない）。DB 伝播待ちの古い盤面は同じ指紋なので二重処理しない。
 * ⚠失った能力の数も入れる＝バニッシュ防止を使って場に残った個体は、次のルール処理でバニッシュされる（WX15-010 FAQ）。
 */
export function powerZeroFingerprint(bs: BattleStateRow, candidates: readonly string[]): string {
  return candidates.map(n => {
    for (const st of [bs.host_state, bs.guest_state]) {
      const zi = st.field.signi.findIndex(x => x?.at(-1) === n);
      if (zi >= 0) return `${n}:${st.field.signi[zi]?.length ?? 0}:${st.field.signi_down?.[zi] ? 1 : 0}:${acceCardsAt(st.field, zi).length}:${st.lost_ability_effect_ids_this_turn?.length ?? 0}`
        // 🔴2026-12-25＝置換の対価がほかの場所（別のシグニ・チャーム・手札・エナ・ライフ）でも、場に残った個体を次のルール処理で見直す。
        + `:${st.field.signi.map(x => x?.at(-1) ?? '-').join('/')}:${st.field.signi_charms?.[zi] ?? ''}:${[st.hand, st.energy, st.trash, st.life_cloth].map(x => x?.length ?? 0).join('/')}`;
    }
    return n;
  }).sort().join(',');
}

/**
 * スタックの次の1件を解決する前に、パワー0以下のシグニを片付ける必要があるか。
 * ⚠順番選びの途中・対話の途中・スペルやチェックゾーンの処理中は効果の途中なので待つ（`limitRuleBeforeStack` と同じ条件）。
 * ⚠指紋が前回と同じ＝もう処理して場に残ったシグニ＝待たせない（待つと対戦が止まる）。
 */
export function powerZeroBeforeStack(
  bs: BattleStateRow, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, lastKey: { current: string },
): boolean {
  const stack = bs.effect_stack;
  if (!stack || !isReadyToResolve(stack) || stack.queue.length === 0) return false;
  if (bs.global_phase !== 'PLAYING' || bs.pending_effect || bs.pending_spell || cardMap.size === 0) return false;
  if (bs.host_state.field?.check || bs.guest_state.field?.check) return false;
  if (bs.host_state.pending_banish_destination || bs.guest_state.pending_banish_destination) return true;   // 行き先の選択待ち（`O-607`）
  if (bs.host_state.pending_rule_leave_choice || bs.guest_state.pending_rule_leave_choice) return true;             // 離場置換の選択待ち（`O-617`）
  const candidates = powerZeroBanishCandidates(bs, bs.host_state, bs.guest_state, effectsMap, cardMap);
  if (candidates.length === 0) { lastKey.current = ''; return false; }   // 出直した個体を「処理済み」と見なさない
  return powerZeroFingerprint(bs, candidates) !== lastKey.current;
}
