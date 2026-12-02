import type { PlayerState } from '../../types';

/**
 * 🆕§5.3 `O-570`（2026-12-03）＝**効果でチェックゾーンに置いたカード**の後始末。
 *
 * 対象＝「〜をチェックゾーンに置き、そのライフバーストを発動する」（`WX13-032-E2`／`WXEX1-11-E2`／`WXEX2-13-E1`）。
 * 🔴旧実装は STUB `TRIGGER_LIFE_BURST` が `field.check` に置くだけで、その後は**ライフクラッシュと同じ処理**に入っていた
 *   ＝クラッシュではないのに「ライフクロスがクラッシュされたとき」の【自】・クラッシュ先の置換・カウンタークラッシュが動き、
 *   相手のライフから置いた札（`WXEX1-11-E2`）も**自分のエナ**へ入っていた（原文は「そのカードをトラッシュに置き」＝持ち主のトラッシュ）。
 * ⇒ STUB が `check_by_effect` に印を付け、`performLifeBurstResponse` がこの関数で行き先を決め、クラッシュの処理を飛ばす。
 *
 * @returns `null`＝ライフクラッシュ（従来どおり）。`'energy'`＝自分のカード（「その後、エナゾーンに置かれる」）。
 *   `'owner_trash'`＝対戦相手のカード＝持ち主（対戦相手）のトラッシュへ。
 */
export function effectCheckDestination(my: Pick<PlayerState, 'check_by_effect' | 'field'>, cardNum: string): 'energy' | 'owner_trash' | null {
  const mark = my.check_by_effect;
  if (!mark || mark.cardNum !== cardNum || my.field.check !== cardNum) return null;
  return mark.cardOwner === 'opponent' ? 'owner_trash' : 'energy';
}
