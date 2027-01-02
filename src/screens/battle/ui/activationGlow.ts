import type { BattleStateRow, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { getCardNum } from '../../../engine/effectExecutor';

/**
 * **発動中の効果のカードを金色に光らせる**ための印（2026-12-27・ユーザー要望）。
 * 【出】【自】【起】を解決し始めた書き込みで、持ち主の `last_activation` を進める（通し番号は両者で共通）。
 * アーツ・スペル・ピース・ライフバーストは対象外。
 */
export function markActivation(
  host: PlayerState, guest: PlayerState, ownerIsHost: boolean, src: { cardNum: string; effect: CardEffect },
  /** 解決する直前の盤面（発動した場所はここで見る）。 */
  before: { host: PlayerState; guest: PlayerState },
): [PlayerState, PlayerState] {
  const owner = ownerIsHost ? host : guest;
  const usingAsCard = owner.spell_in_check_zone === src.cardNum || !!owner.using_cards?.some(c => c.id === src.cardNum);
  if ((src.effect.effectType !== 'AUTO' && src.effect.effectType !== 'ACTIVATED') || usingAsCard) return [host, guest];
  // 相手のトラッシュのスペルを使うための内部の手続き（スペルの使用＝対象外）。
  if (src.effect.effectId.startsWith('O185-USE-')) return [host, guest];
  const at = startPlaceOf(ownerIsHost ? before.host : before.guest, ownerIsHost ? before.guest : before.host, ownerIsHost, src);
  if (!at) return [host, guest];   // 光らせるカードが無い（配置数の制限などのルール処理）
  const last_activation = { id: src.cardNum, effectId: src.effect.effectId, n: Math.max(host.last_activation?.n ?? 0, guest.last_activation?.n ?? 0) + 1, at };
  return ownerIsHost ? [{ ...host, last_activation }, guest] : [host, { ...guest, last_activation }];
}

/** 光らせるカードと場所。 */
export interface GlowPlace { id: string; onHost: boolean; spot: GlowSpot }

function startPlaceOf(own: PlayerState, other: PlayerState, ownerIsHost: boolean, src: { cardNum: string; effect: CardEffect }): GlowPlace | null {
  // 「あなたは以下の能力を得る」（プレイヤーが得た能力）はカードが無く、効果番号で積まれる＝そのプレイヤーのセンタールリグを光らせる。
  const cardNum = src.cardNum === src.effect.effectId ? own.field.lrig.at(-1) ?? '' : src.cardNum;
  for (const s of [own, other]) {
    const spot = glowSpotOf(s, cardNum);
    if (spot) return { id: glowInstanceOf(s, cardNum), onHost: s === own ? ownerIsHost : !ownerIsHost, spot };
  }
  // コストで自分自身をゲームから除外した【起】は、発動した場所。
  const cost = src.effect.cost;
  const spot = cost?.trashExile?.self ? 'trash' : cost?.handExileSelf ? 'hand' : null;
  return spot && { id: cardNum, onHost: ownerIsHost, spot };
}

export interface ActivationNow { n: number; id: string; ownerIsHost: boolean; /** その効果が選択・応答待ちで止まっている */ held: boolean; at?: GlowPlace }

/** 一番新しい発動の印（まだ無ければ null）。 */
export function latestActivation(bs: Pick<BattleStateRow, 'host_state' | 'guest_state' | 'pending_effect'> | null | undefined): ActivationNow | null {
  const h = bs?.host_state?.last_activation, g = bs?.guest_state?.last_activation;
  const ownerIsHost = (h?.n ?? 0) >= (g?.n ?? 0);
  const m = ownerIsHost ? h : g;
  if (!m) return null;
  const pe = bs?.pending_effect;
  return { n: m.n, id: m.id, ownerIsHost, at: m.at, held: !!pe && pe.sourceCardNum === m.id && pe.effectId === m.effectId };
}

/**
 * 個体番号の無い番号（グロウしたルリグの【出】は番号だけで積まれる）を、盤面にある1枚へ直す。
 * ⚠個体番号があるものは直さない（同名の別の1枚を光らせない）。場の一番上のカードを先に探す。
 */
function glowInstanceOf(s: PlayerState, id: string): string {
  if (!id || id.includes('#')) return id;
  const f = s.field, tops = [f.lrig, f.assist_lrig_l, f.assist_lrig_r, ...(f.signi ?? [])].map(z => z?.at(-1));
  const all = [...tops, f.key_piece, ...(f.key_piece_extra ?? []), f.cheer, ...(f.free_zone ?? []), ...(f.lrig ?? []), ...(f.signi ?? []).flatMap(z => z ?? []),
    ...s.hand, ...s.energy, ...s.trash, ...s.lrig_trash, ...s.lrig_deck];
  return all.find(n => !!n && getCardNum(n) === id) ?? id;
}

/** 光らせる場所（場の枠／手札はそのカード／エナ・トラッシュなどは枚数の欄）。 */
export type GlowSpot = 'signi0' | 'signi1' | 'signi2' | 'center' | 'assist-l' | 'assist-r' | 'key' | 'check' | 'free'
  | 'hand' | 'deck' | 'lrig_deck' | 'life' | 'energy' | 'trash' | 'lrig_trash';

export function glowSpotOf(s: PlayerState, rawId: string): GlowSpot | null {
  const id = glowInstanceOf(s, rawId);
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

/** 枚数の欄を光らせる場所＝ここで発動したら、処理中にカードが動いても光る場所は変えない（トラッシュから場に出る【起】など）。 */
const COUNT_SPOTS: readonly GlowSpot[] = ['energy', 'trash', 'lrig_trash', 'lrig_deck', 'deck', 'life'];

/** いま光らせる場所。場・手札で発動したカードが動いたら、今ある場所（どこにも無ければ null）。 */
export function activationGlowPlace(bs: Pick<BattleStateRow, 'host_state' | 'guest_state'>, a: ActivationNow): GlowPlace | null {
  if (!a.at) return null;
  if (COUNT_SPOTS.includes(a.at.spot)) return a.at;
  for (const onHost of [a.at.onHost, !a.at.onHost]) {
    const spot = glowSpotOf(onHost ? bs.host_state : bs.guest_state, a.at.id);
    if (spot) return { id: a.at.id, onHost, spot };
  }
  return a.at.spot === 'hand' ? a.at : null;
}
