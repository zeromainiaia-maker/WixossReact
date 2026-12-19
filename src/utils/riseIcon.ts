import type { CardData } from '../types';

/**
 * 《ライズアイコン》を持つカードか＝**効果テキストが【ライズ】で始まる**シグニ。
 * 🔴2026-12-19（報告 `fe6499fc`）＝旧は「【ライズ】の語を含む」だったので、説明文で触れているだけの4枚
 *   （`WXK02-051`・`WXK08-003`・`WXK03-033`・`WXDi-P07-041`）もライズ持ちに数えていた。
 */
export function hasRiseIcon(card: Pick<CardData, 'EffectText'> | undefined): boolean {
  return !!card?.EffectText?.startsWith('【ライズ】');
}
