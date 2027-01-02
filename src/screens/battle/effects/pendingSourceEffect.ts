import type { CardEffect } from '../../../types/effects';
import { getCardNum } from '../../../engine/execUtils';

/**
 * 🆕2026-12-28＝対話の途中の効果（`pending_effect`）を効果表から引く唯一の口。
 * 🔴旧＝個体番号の行が**あれば**その中だけを探していた（`get(個体) ?? get(番号)`）＝解決の途中で効果元が別の面・別のカードになった
 *   （ピース《UNKNOWN》が裏返って《UNKNOWN-CODE-RU-》になる）ときや能力を失ったときに見つからず、
 *   「この効果で場に出たシグニの【出】を集める」ごと飛ばしていた（《UNKNOWN-CODE-RU-》の【出】が1度も発動しなかった）。
 */
export function pendingSourceEffect(
  effectsMap: Map<string, CardEffect[]>, pe: { sourceCardNum?: string; effectId?: string },
): CardEffect | undefined {
  const src = pe.sourceCardNum ?? '';
  const find = (id: string) => (effectsMap.get(id) ?? []).find(e => e.effectId === pe.effectId);
  return find(src) ?? find(getCardNum(src));
}
