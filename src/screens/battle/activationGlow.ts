import type { BattleStateRow, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';

/**
 * **発動中の効果のカードを金色に光らせる**ための印（2026-12-27・ユーザー要望）。
 * 【出】【自】【起】を解決し始めた書き込みで、持ち主の `last_activation` を進める（通し番号は両者で共通）。
 * アーツ・スペル・ピース・ライフバーストは対象外。
 */
export function markActivation(
  host: PlayerState, guest: PlayerState, ownerIsHost: boolean, src: { cardNum: string; effect: CardEffect },
): [PlayerState, PlayerState] {
  const owner = ownerIsHost ? host : guest;
  const usingAsCard = owner.spell_in_check_zone === src.cardNum || !!owner.using_cards?.some(c => c.id === src.cardNum);
  if ((src.effect.effectType !== 'AUTO' && src.effect.effectType !== 'ACTIVATED') || usingAsCard) return [host, guest];
  const last_activation = { id: src.cardNum, effectId: src.effect.effectId, n: Math.max(host.last_activation?.n ?? 0, guest.last_activation?.n ?? 0) + 1 };
  return ownerIsHost ? [{ ...host, last_activation }, guest] : [host, { ...guest, last_activation }];
}

export interface ActivationNow { n: number; id: string; ownerIsHost: boolean; /** その効果が選択・応答待ちで止まっている */ held: boolean }

/** 一番新しい発動の印（まだ無ければ null）。 */
export function latestActivation(bs: Pick<BattleStateRow, 'host_state' | 'guest_state' | 'pending_effect'> | null | undefined): ActivationNow | null {
  const h = bs?.host_state?.last_activation, g = bs?.guest_state?.last_activation;
  const ownerIsHost = (h?.n ?? 0) >= (g?.n ?? 0);
  const m = ownerIsHost ? h : g;
  if (!m) return null;
  const pe = bs?.pending_effect;
  return { n: m.n, id: m.id, ownerIsHost, held: !!pe && pe.sourceCardNum === m.id && pe.effectId === m.effectId };
}

/** 光らせる場所（場の枠／手札・エナ・トラッシュなどは枚数の欄）。発動したあとに動いたカードは今ある場所。 */
export type GlowSpot = 'signi0' | 'signi1' | 'signi2' | 'center' | 'assist-l' | 'assist-r' | 'key' | 'check' | 'free'
  | 'hand' | 'deck' | 'lrig_deck' | 'life' | 'energy' | 'trash' | 'lrig_trash';

export function glowSpotOf(s: PlayerState, id: string): GlowSpot | null {
  const f = s.field, has = (xs: readonly (string | null | undefined)[] | null | undefined) => !!xs?.includes(id);
  for (const i of [0, 1, 2] as const) {
    if (has(f.signi?.[i]) || has(f.signi_acce?.[i]) || has(f.signi_facedown_attached?.[i])
      || [f.signi_charms, f.signi_soul, f.signi_traps, f.signi_seeds, f.signi_magic_boxes, f.facedown_signi].some(xs => xs?.[i] === id)) return `signi${i}`;
  }
  if (has(f.lrig)) return 'center';
  if (has(f.assist_lrig_l)) return 'assist-l';
  if (has(f.assist_lrig_r)) return 'assist-r';
  if (f.key_piece === id || has(f.key_piece_extra)) return 'key';
  if (f.check === id || has(f.check_rest)) return 'check';
  if (f.cheer === id || has(f.cheer_under) || has(f.free_zone) || has(f.beat_zone) || f.signi_charms?.[3] === id || has(f.signi_acce?.[3])) return 'free';
  if (has(s.hand)) return 'hand';
  if (has(s.energy)) return 'energy';
  if (has(s.trash)) return 'trash';
  if (has(s.lrig_trash)) return 'lrig_trash';
  if (has(s.lrig_deck)) return 'lrig_deck';
  if (has(s.life_cloth)) return 'life';
  return has(s.deck) ? 'deck' : null;
}

/** 光らせるカードと、それがどちらの盤面にあるか（相手の場へ移ったカードは相手側）。 */
export function activationGlowSide(bs: Pick<BattleStateRow, 'host_state' | 'guest_state'>, a: ActivationNow): { id: string; onHost: boolean } {
  const own = a.ownerIsHost ? bs.host_state : bs.guest_state, other = a.ownerIsHost ? bs.guest_state : bs.host_state;
  const moved = !glowSpotOf(own, a.id) && !!glowSpotOf(other, a.id);
  return { id: a.id, onHost: moved ? !a.ownerIsHost : a.ownerIsHost };
}
