import type { PlayerState } from '../../../types';
import { lrigZoneTops } from '../../../engine/execUtils';
import { withGrantedEffect } from '../../../engine/grantedStore';

/** 🆕`power`＝ダメージ源シグニの**実効パワー**（§5.3 `O-317`・`PREVENT_DAMAGE.sourcePowerGte` の判定に使う）。 */
export type DamageSourceContext = { type: 'lrig' | 'signi'; level?: number; power?: number };

export function consumeNextDamagePrevention(
  state: PlayerState,
  source?: DamageSourceContext,
): PlayerState | undefined {
  if ((state.prevent_next_damage ?? 0) > 0) {
    return { ...state, prevent_next_damage: state.prevent_next_damage! - 1 };
  }
  const reservations = state.prevent_next_damage_reservations ?? [];
  const index = reservations.findIndex(r =>
    (!r.damageSource || r.damageSource === source?.type)
    && (r.sourceLevelLt === undefined
      || (source?.type === 'signi' && source.level !== undefined && source.level < r.sourceLevelLt)));
  if (index < 0) return undefined;
  const hit = reservations[index];
  const next = reservations.flatMap((r, i) =>
    i !== index ? [r] : r.count > 1 ? [{ ...r, count: r.count - 1 }] : []);
  const used: PlayerState = { ...state, prevent_next_damage_reservations: next };
  // 🆕2026-12-22（§5.3 `O-605`・`WXDi-D07-007`）＝防ぐたびに**このルリグは**「【自】：ターン終了時、あなたのデッキの上からカードをN枚トラッシュに置く。」を**得る**
  //   （公式FAQ＝2回防げば2つ得て、順に発動する。途中でデッキが無くなればリフレッシュを挟む）。
  //   旧＝合計枚数をターン終了の処理で一度に落としていた（能力を失っても・リフレッシュを挟まず）。
  const lrig = hit.sourceCardNum;
  if (!hit.millAtTurnEndPerPrevented || !lrig || !lrigZoneTops(state.field).includes(lrig)) return used;
  const n = (state.granted_effects?.[lrig] ?? []).filter(e => e.effectId.includes('-DAMAGE-MILL-')).length;
  return withGrantedEffect(used, [lrig], {
    effectId: `${lrig.split('#')[0]}-DAMAGE-MILL-${n + 1}`, effectType: 'AUTO', timing: ['ON_TURN_END'], triggerScope: 'any',
    action: { type: 'MILL', owner: 'self', count: hit.millAtTurnEndPerPrevented },
    duration: 'INSTANT', mandatory: true, parseStatus: 'MANUAL',
    // engine の外で得るので時点をここで刻む（いままでの喪失より後・次の喪失より前）。
    grantedAt: (state.ability_clock ?? 0) + 0.5,
  });
}
