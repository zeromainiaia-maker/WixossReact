import type { CardEffect } from '../../../types/effects';

/**
 * 🆕2026-12-15＝**カードを「使用」したときに解決する効果**（アーツ・スペル）。
 * 🔴なぜ要るか＝スペルが別に持つ【起】（「この能力はこのスペルがトラッシュにある場合にしか使用できない」＝`WX10-096`・`WX17-044`、
 *   エナゾーンから使う `WXDi-P06-077`）も `effectType: 'ACTIVATED'` なので、CPU は**唱えたときにそれも一緒に解決する**と採点し、
 *   そのコスト（【チャーム】・除外）まで「スペルのコスト」と数えて2枚を一度も使えなかった。
 *   実際に解決するのは本体だけ（`spellResolveEffect`）。
 */
export const cardUseEffects = <T extends CardEffect>(effects: readonly T[]): T[] =>
  effects.filter(e => e.effectType === 'ACTIVATED' && !e.trashActivated && !e.handActivated && !e.energyActivated);
