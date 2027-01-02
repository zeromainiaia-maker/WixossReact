import type { CardData, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { collectMultiAcceLimits } from '../../../engine/effectEngine';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { acceCardsAt, cloneAcceSlots } from '../../../utils/acce';

/** 【アクセ】が付けられる枚数を超えている場所（添字3＝チアゾーン）と、付いているカード。 */
export interface AcceExcess { zone: number; host: string; cards: string[]; limit: number }

/**
 * 🆕2026-12-26（公式FAQ `WX16-031`・`WXK11-037`）＝「【アクセ】を2枚まで付けられる」シグニがその能力を失ったら、
 * ルール処理で上限（ふつう1枚）になるまで、持ち主が選んで1枚ずつトラッシュに置く。
 * ⚠`effectsMap` は能力の喪失を反映した表（`battleMaterials.ts`）を渡す。
 */
export function acceExcessOf(p: {
  owner: PlayerState; opponent: PlayerState; cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]>; isOwnerTurn: boolean;
}): AcceExcess | null {
  if (!p.owner.field?.signi_acce?.some((_, zi) => acceCardsAt(p.owner.field, zi).length > 1)) return null;
  const limits = collectMultiAcceLimits(p.owner, p.effectsMap, p.cardMap, p.opponent, p.isOwnerTurn);
  const stacks = fieldSigniStacks(p.owner);
  for (let zone = 0; zone < stacks.length; zone++) {
    const host = stacks[zone]?.at(-1);
    const cards = acceCardsAt(p.owner.field, zone);
    const limit = host ? limits.get(host) ?? 1 : 1;
    if (host && cards.length > limit) return { zone, host, cards, limit };
  }
  return null;
}

/** 選んだ【アクセ】1枚をトラッシュに置く。 */
export function trashExcessAcce(owner: PlayerState, zone: number, card: string): PlayerState {
  const slots = cloneAcceSlots(owner.field);
  const left = (slots[zone] ?? []).filter(n => n !== card);
  if (left.length === (slots[zone] ?? []).length) return owner;
  slots[zone] = left.length > 0 ? left : null;
  return { ...owner, trash: [...owner.trash, card], field: { ...owner.field, signi_acce: slots } };
}
