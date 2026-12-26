import type { PlayerState } from '../types';

type Field = PlayerState['field'];

/**
 * 🔴**旧形式（配列化する前の素の string）を配列へ正規化する**（タスク12(cxxxiv)）。
 * 途中局面ロードなどで `signi_acce[zone]` に `'WD18-013#8202'` がそのまま残っていると、
 * ①`.length` で数える側が**文字列長**を見て「13枚付いている」と誤判定し（`THIS_CARD_IS_ACCED`）、
 * ②`[...cards]` で複製する側が**1文字ずつの配列**へ展開して**ゾーンのデータを破壊する**
 * （実機で `hTrash=["W","D","1","8",…]` を観測）。⇒ 読み出しの入口で必ずここを通す。
 */
export function normalizeAcceSlot(cards: string[] | string | null | undefined): string[] | null {
  if (cards == null) return null;
  return typeof cards === 'string' ? [cards] : cards;
}

/** `signi_acce` 配列そのものの正規化（未設定は undefined のまま返す＝呼び出し側の既定値を壊さない）。 */
export function normalizeAcceSlots(slots: Field['signi_acce']): Field['signi_acce'] {
  if (!slots) return slots;
  return slots.some(cards => typeof cards === 'string') ? slots.map(normalizeAcceSlot) : slots;
}

/** A zone's complete, ordered 【アクセ】 list. Empty and missing slots are both no attachments. */
export function acceCardsAt(field: Field, zoneIdx: number): string[] {
  return normalizeAcceSlot(field.signi_acce?.[zoneIdx]) ?? [];
}

/**
 * 🆕2026-12-13（§5.8 キーフォーマットのレベル4・公式FAQ `WXK11-017`）＝**「あなたのシグニゾーンにあるカード」**の全部。
 * 場のシグニとその下のカード、付いている【アクセ】【チャーム】【ソウル】と裏向きのカード、シグニゾーンに置かれた【トラップ】【シード】【マジックボックス】・裏向きになったシグニとその下のカード。
 * 【ウィルス】と【ゲート】はカードではないので数えない。
 * 🔴旧＝スタックだけ数えていた（`signi_zone_all`）／【トラップ】【シード】を数えていなかった（`FIELD_ATTACHED_COUNT` の `zone`）。
 */
export function signiZoneCards(field: Field): string[] {
  const out: string[] = [];
  for (let zi = 0; zi < 3; zi++) {
    out.push(...(field.signi[zi] ?? []));
    const charm = field.signi_charms?.[zi]; if (charm) out.push(charm);
    out.push(...acceCardsAt(field, zi));
    const soul = field.signi_soul?.[zi]; if (soul) out.push(soul);
    out.push(...(field.signi_facedown_attached?.[zi] ?? []));
    const trap = field.signi_traps?.[zi]; if (trap) out.push(trap, ...(field.trap_under?.[trap] ?? []));
    const seed = field.signi_seeds?.[zi]; if (seed) out.push(seed);
    const box = field.signi_magic_boxes?.[zi]; if (box) out.push(box);
    const fd = field.facedown_signi?.[zi]; if (fd) out.push(fd);
    out.push(...(field.facedown_under?.[zi] ?? []));
  }
  return out;
}

/**
 * 🆕2026-12-26（§5.3 `O-620`・公式FAQ `WX11-034`）＝**いま場にある【チャーム】**。
 * 付いているシグニが効果で場を離れても、【チャーム】がトラッシュに置かれるのはルール処理＝その効果の処理が終わるまでは場にある。
 */
export function charmsOnField(state: PlayerState): string[] {
  return [...(state.field.signi_charms ?? []).filter((n): n is string => !!n), ...(state.charms_leaving_in_effect ?? [])];
}

/** 「場に【チャーム】がある」（`HAS_CARD_IN_FIELD{hasCharm}` だけの形）で、処理中に離れたぶんを足す枚数。 */
export function leavingCharmHits(state: PlayerState, filter: object | undefined): number {
  if (!state.charms_leaving_in_effect?.length || !filter || !('hasCharm' in filter) || filter.hasCharm !== true) return 0;
  return Object.keys(filter).every(k => k === 'hasCharm' || k === 'cardType') ? state.charms_leaving_in_effect.length : 0;
}

/** 効果の処理が終わった＝離れたぶんを数えるのをやめる。 */
export function clearLeavingCharms<T extends PlayerState | undefined>(state: T): T {
  if (!state?.charms_leaving_in_effect) return state;
  const { charms_leaving_in_effect: _c, ...rest } = state;
  return rest as T;
}

/**
 * 🆕2026-12-26（公式FAQ `WXDi-P02-070`）＝「シグニゾーンにある**裏向きのカード**」の枚数。
 * 裏向きになったシグニ・【トラップ】・【シード】・【チャーム】・【マジックボックス】・裏向きで付けたカード。
 */
export function facedownCardCount(field: Field): number {
  let n = 0;
  for (let zi = 0; zi < 3; zi++) {
    for (const slot of [field.facedown_signi, field.signi_traps, field.signi_seeds, field.signi_charms, field.signi_magic_boxes]) if (slot?.[zi]) n++;
    n += field.signi_facedown_attached?.[zi]?.length ?? 0;
  }
  return n;
}

export function hasAcceAt(field: Field, zoneIdx: number): boolean {
  return acceCardsAt(field, zoneIdx).length > 0;
}

export function allAcceCards(field: Field): string[] {
  return (field.signi_acce ?? []).flatMap(cards => normalizeAcceSlot(cards) ?? []);
}

export function countAcce(field: Field): number {
  return allAcceCards(field).length;
}

export function findAcceZone(field: Field, cardNum: string | undefined): number {
  return cardNum ? (field.signi_acce ?? []).findIndex(cards => normalizeAcceSlot(cards)?.includes(cardNum)) : -1;
}

export function cloneAcceSlots(field: Field): (string[] | null)[] {
  return (field.signi_acce ?? [null, null, null]).map(cards => {
    const list = normalizeAcceSlot(cards);
    return list ? [...list] : null;
  });
}
