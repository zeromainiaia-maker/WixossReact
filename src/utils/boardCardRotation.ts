import type { CardData } from '../types';
import { getCrossConditionText } from '../engine/effectEngine';

/** ダウンで左へ倒さないクロスのシグニ（ユーザー指定 2026-12-21）。《弩中砲　グスタフト》《轟中砲　ヘッケラ》＝右にも左にもクロスする真ん中の札。 */
const DOWN_RIGHT_ANYWAY = new Set(['WX13-031', 'WX25-P1-054']);

/** クロス条件が「《X》の右」のシグニ＝ダウンするとき左へ90度倒す（2026-12-21 ユーザー要望。ほかは右へ90度）。 */
export function downsToLeft(card: CardData | undefined): boolean {
  if (!card || DOWN_RIGHT_ANYWAY.has(card.CardNum)) return false;
  return /》の右/.test(getCrossConditionText(card)?.replace(/（[^）]*）/g, '') ?? '');
}

/** 盤面のカード画像の回転。相手側の反転（180度）はダウンの向きに足す＝向かい合って見た向き。 */
export function boardCardTransform({ down, flipped, card }: { down: boolean; flipped: boolean; card?: CardData }): string | undefined {
  const deg = (down ? (downsToLeft(card) ? -90 : 90) : 0) + (flipped ? 180 : 0);
  return deg ? `rotate(${deg}deg)` : undefined;
}
