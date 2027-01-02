import type { CardData, PlayerState } from '../../../types';
import { cardOf } from '../../../engine/execUtils';
import { collectCrossStates, crossPartnerSlots, matchesCrossPartnerName } from '../../../engine/effectEngine';

/**
 * 🆕2026-12-20（ユーザー指摘「CPU がクロスのことを考えず、右側のシグニを左端のゾーンに置く」）＝**クロスの置き場所の点数**。
 *
 * 🔴旧＝採点は「いまクロスしているか」（`crossAwareEval`）しか見ない＝相方が来てもクロスできない端のゾーンに置いても減点が無く、
 *   3つのゾーンが同点なら列挙の先頭＝左端を選んでいた。
 *
 * 場のクロスのシグニ1体ごとに（単位＝`crossSlotValue` に掛ける割合）：
 *   クロスしている＝+0.25 ／ 相方を置くゾーンが空いている＝0 ／
 *   もうクロスできない＝相方が手札か場（まだ組んでいない）にいるなら -1・いなければ端に置いた -0.5、相方の場所が別のシグニで埋まっている -0.2。
 * ⚠相方の手札は自分の側だけ（`hand` を渡さなければ見ない＝相手の手札は非公開）。
 */
export function crossSlotScore(st: PlayerState, cardMap: Map<string, CardData>, hand: readonly string[] = []): number {
  const tops = [0, 1, 2].map(z => st.field.signi[z]?.at(-1));
  let crossed: boolean[] | null = null;
  let score = 0;
  for (const z of [0, 1, 2]) {
    const top = tops[z];
    if (!top) continue;
    const options = crossPartnerSlots(cardOf(cardMap, top));
    if (options.length === 0) continue;
    crossed ??= collectCrossStates(st, cardMap);
    if (crossed[z]) { score += 0.25; continue; }
    const inRange = options.filter(o => o.every(s => z + s.offset >= 0 && z + s.offset <= 2));
    const reachable = inRange.some(o => o.every(s => {
      const there = tops[z + s.offset];
      return !there || matchesCrossPartnerName(cardOf(cardMap, there), s.names);
    }));
    if (reachable) continue;
    const names = options.flat().flatMap(s => s.names);
    const isPartner = (id: string | undefined) => !!id && id !== top && matchesCrossPartnerName(cardOf(cardMap, id), names);
    const partner = hand.some(isPartner) || tops.some((id, i) => !crossed![i] && isPartner(id));
    // 🔴2026-12-27（CP-32）＝相方が**もう別の1体とクロスしている**＝余ったもう1体は、どこに置いてもクロスを逃さない＝減点しない。
    //   旧＝減点して、空いた正面があるのに場に出さなかった（《爆砲　ファイバル》＋《爆砲　フウバ》の隣に2枚目のファイバル）。
    if (!partner && tops.some((id, i) => crossed![i] && isPartner(id))) continue;
    score -= partner ? 1 : inRange.length === 0 ? 0.5 : 0.2;
  }
  return score;
}

/** 空きゾーンのうち、`cardNum` を置いたあとのクロスの点数が一番高いもの（同点は全部・並びは保つ）。 */
export function bestCrossZones(
  zones: readonly number[], cardNum: string, st: PlayerState, cardMap: Map<string, CardData>,
): number[] {
  const hand = st.hand.filter(id => id !== cardNum);
  const scored = zones.map(zone => {
    const signi = [...st.field.signi];
    signi[zone] = [cardNum];
    return { zone, v: crossSlotScore({ ...st, field: { ...st.field, signi } }, cardMap, hand) };
  });
  const best = Math.max(...scored.map(s => s.v));
  return scored.filter(s => s.v === best).map(s => s.zone);
}
