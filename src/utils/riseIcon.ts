import type { CardData } from '../types';

/**
 * 《ライズアイコン》を持つカードか＝**効果テキストが【ライズ】で始まる**シグニ。
 * 🔴2026-12-19（報告 `fe6499fc`）＝旧は「【ライズ】の語を含む」だったので、説明文で触れているだけの4枚
 *   （`WXK02-051`・`WXK08-003`・`WXK03-033`・`WXDi-P07-041`）もライズ持ちに数えていた。
 * 🆕2026-12-20＝先頭の「（このシグニのリミットは４消費する）」は飛ばして見る（`WXK09-060`）。
 */
export function hasRiseIcon(card: Pick<CardData, 'EffectText'> | undefined): boolean {
  return /^(?:（このシグニのリミットは[０-９\d]+消費する）)?【ライズ】/.test(card?.EffectText ?? '');
}

/** 《ハーモニーアイコン》を持つカードか＝**効果テキストが【ハーモニー】で始まる**シグニ（ユーザー提供の一覧12枚と golden で突き合わせる）。 */
export function hasHarmonyIcon(card: Pick<CardData, 'EffectText'> | undefined): boolean {
  return /^【ハーモニー】/.test(card?.EffectText ?? '');
}

/**
 * `WXDi-P07-041` の「【　　】アイコンを持たないシグニ」の【　　】＝**ライズ・ハーモニー・【出現条件】を持つレゾナ（トークンのレゾナも）**
 * （2026-12-22 ユーザー確認）。レゾナのうち `PR-470B` だけは【出現条件】が無い＝アイコンを持たない＝選べる。
 * 🔴旧は「【ライズ】【ハーモニー】の語を含む」で見ていた＝説明文で触れているだけの `WXK03-033` などを対象に選べなかった。
 */
export function hasFrameIcon(card: Pick<CardData, 'EffectText' | 'Type'> | undefined): boolean {
  return hasRiseIcon(card) || hasHarmonyIcon(card)
    || (!!card?.Type?.includes('レゾナ') && (card.EffectText ?? '').includes('【出現条件】'));
}
