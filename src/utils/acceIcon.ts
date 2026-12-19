import type { CardData } from '../types';

/**
 * 《アクセアイコン》を持つカードか＝**自分が【アクセ】として付いているときに働く能力**（「これにアクセされている〜」
 * 「このカードが【アクセ】として〜に付いたとき」）を持つカード。CSV の本文にはアイコンそのものは書かれていない。
 * 🔴2026-12-20（ユーザー提供の一覧37枚）＝旧は「【アクセ】の語を含む」だったので、【アクセ】に触れているだけの
 *   ルリグ・アーツ・シグニまで数え、語を書いていない2枚（`WXK04-050`・`WDK07-E14`）を落としていた。
 * 一覧との完全一致は golden が検査する。
 */
export function hasAcceIcon(card: Pick<CardData, 'EffectText'> | undefined): boolean {
  return /これにアクセされている|このカードが【アクセ】として/.test(card?.EffectText ?? '');
}
