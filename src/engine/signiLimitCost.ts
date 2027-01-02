import type { CardData, PlayerState } from '../types';
import { cardOf } from './execUtils';
import { declaredSigniOverride } from '../screens/battle/play/growLogic';

/**
 * **シグニがリミットをいくつ消費するか**（2026-12-20・ユーザー指摘 `WXEX1-33`／[RULES.md](../../docs/RULES.md) `R-91`）。
 *
 * 🔑ふつうは**レベルと同じ**。カードに「（このシグニのリミットは３消費する）」と書いてあるシグニだけ、**その数**で数える
 *   （CSV の `Limit` 列＝公式カードリストの「リミット」欄・6枚＝`WXEX1-33`／`WXEX1-49`／`WXK09-060`／`SPK01-09`／`WX22-025`／`WXDi-P07-050`）。
 *   公式FAQ（`WX22-025`）＝「レベルは５ですが、…リミットは１０として扱われます」。
 * ⚠**レベルそのものは変わらない**（センタールリグのレベルとの比較・レベルを見る効果は印刷どおり）。
 * ⚠書いてある数は**レベルが増減しても変わらない**（レベルの合計ではなくカードの注記で決まる）。
 * 🔴リミットを数える所は必ずここを通す＝旧実装は9か所がそれぞれレベルを足しており、`Limit` 列を誰も読んでいなかった。
 *
 * @param level 注記が無いときに数えるレベル（実効レベル・宣言でレベル0 など、呼び出し側の数え方）。
 */
export function signiLimitCost(card: Pick<CardData, 'Type' | 'Limit'> | null | undefined, level: number): number {
  return printedLimitCost(card) ?? level;
}

/** カードに書いてあるリミット消費（書いていなければ `undefined`）。ルリグの `Limit`（＝上限）は対象外。 */
export function printedLimitCost(card: Pick<CardData, 'Type' | 'Limit'> | null | undefined): number | undefined {
  if (!card || !/シグニ|レゾナ/.test(card.Type ?? '')) return undefined;
  return /^\d+$/.test(card.Limit ?? '') ? parseInt(card.Limit, 10) : undefined;
}

/** 手札・場のシグニ1枚のリミット消費＝宣言でレベル0（`declaredSigniOverride`）も見る。 */
export function cardLimitCost(st: PlayerState, card: CardData | null | undefined): number {
  return signiLimitCost(card, declaredSigniOverride(st, card?.CardName).levelZero ? 0 : (parseInt(card?.Level ?? '0', 10) || 0));
}

/** そのシグニゾーンの消費（空・チアゾーン＝0＝チアゾーンのシグニはリミットを消費しない）。 */
export function zoneLimitCost(st: PlayerState, zone: number, cardMap: Map<string, CardData>): number {
  const top = st.field.signi[zone]?.at(-1);
  const card = top ? cardMap.get(top) ?? cardOf(cardMap, top) : undefined;
  if (!top || !card) return 0;
  // 「ターン終了時まで、レベルを±N」も数える（ルール処理＝`calcSigniLevels` と同じ数え方にそろえる）。
  const delta = (st.temp_level_mods ?? []).filter(m => m.cardNum === top).reduce((s, m) => s + m.delta, 0);
  return cardLimitCost(st, delta === 0 ? card : { ...card, Level: String(Math.max(0, (parseInt(card.Level ?? '0', 10) || 0) + delta)) });
}

/** 場のシグニのリミット消費の合計。 */
export function fieldLimitCost(st: PlayerState, cardMap: Map<string, CardData>): number {
  return [0, 1, 2].reduce((sum, zi) => sum + zoneLimitCost(st, zi, cardMap), 0);
}
