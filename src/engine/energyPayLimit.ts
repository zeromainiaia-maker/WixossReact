import type { CardData, PlayerState, TurnPhase } from '../types';

/**
 * 「このターン、あなたは１以上のエナコストを支払えない」（`SPK01-10-E1`）の `blocked_actions` id。
 * 《色×0》（エナ0枚）は止めない＝払えるエナが1枚も無いのと同じに扱う。
 */
export const ENERGY_PAY_BLOCK_ACTION_ID = 'PAY_ENERGY_COST';
/** 「相手ターンのシグニアタックステップの間」だけの同じ禁止（WX25-P2-004）。 */
export const SIGNI_ATTACK_ENERGY_PAY_BLOCK_ACTION_ID = 'PAY_ENERGY_COST_SIGNI_ATTACK_STEP';

/** このプレイヤーがいまエナコストを支払えない状態か。 */
export function isEnergyPayBlocked(my: PlayerState, turnPhase?: TurnPhase | string): boolean {
  const blocked = my.blocked_actions ?? [];
  return blocked.includes(ENERGY_PAY_BLOCK_ACTION_ID)
    || (turnPhase === 'ATTACK_SIGNI' && blocked.includes(SIGNI_ATTACK_ENERGY_PAY_BLOCK_ACTION_ID));
}

/** 「無色のカードでエナコストを支払えない」（`WXK07-001`）に掛かるカードか。【マルチエナ】でも無色なら払えない（公式FAQ `WXK07-001`）。 */
export function isColorlessPayBanned(my: PlayerState, card: Pick<CardData, 'Color'> | undefined): boolean {
  if (!my.cannot_pay_colorless_this_attack_phase) return false;
  const color = card?.Color ?? '';
  return color === '' || color === '無' || color === '無色';
}

/**
 * いまエナコストの支払いに使えるエナ（並びはエナゾーンのまま）。
 * 🔑効果の途中の支払い（任意コスト・「〜を支払わないかぎり」）とガードの追加コストは、`state.energy` ではなく必ずこれを見る。
 * ⚠「エナゾーンからトラッシュに置く」はエナコストではない＝こちらを使わない。
 */
export function payableEnergy(my: PlayerState, cardMap: Map<string, CardData>, turnPhase?: TurnPhase | string): string[] {
  if (isEnergyPayBlocked(my, turnPhase)) return [];
  if (!my.cannot_pay_colorless_this_attack_phase) return my.energy;
  return my.energy.filter(n => !isColorlessPayBanned(my, cardMap.get(n) ?? cardMap.get(n.split('#')[0])));
}
