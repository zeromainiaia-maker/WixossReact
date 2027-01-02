/**
 * 🆕2026-12-15（ユーザー要望）＝**絆とコラボライバーをフリーゾーンのトークンとして見せる**（表示だけ）。
 *
 * - 「〈生徒〉との絆を獲得する」＝その生徒のトークン（`WX25-CP1-TKR*`／`WXDi-CP02-TKR*`）を1枚。
 * - 「コラボライバーN人を呼ぶ」＝コラボライバーのトークン（`WXDi-CP01-TK01`〜`06`）を N 枚。
 *
 * 🔑盤面のデータは変えない（絆は `PlayerState.bonds` の名前・ライバーは `liver_tokens` の数のまま）＝
 *   ここは**その2つから見せるカードを決めるだけ**の純関数。操作の対象にはならない。
 * ⚠絆の名前は**カード名の完全一致**（羽川ハスミ と 羽川ハスミ(体操服) は別の生徒）。ただしルリグの生徒は
 *   「白洲アズサ[intulit mortem]」のように副題つきで絆に入る＝トークンは副題を外した名前で引く。
 *   トークンが無い生徒（2026-12-15 時点で該当0）は、その生徒のカード自身を出す。
 */
import type { CardData, PlayerState } from '../../../types';
import { artImageUrl } from '../../../utils/cardArtVariants';

/** コラボライバーのトークンの絵（本体＝TK01・TK02〜06 は `_Variants.csv` の絵柄違い）。 */
const LIVER_TOKEN_NUM = 'WXDi-CP01-TK01';
const LIVER_ART_NUMS = ['WXDi-CP01-TK02', 'WXDi-CP01-TK03', 'WXDi-CP01-TK04', 'WXDi-CP01-TK05', 'WXDi-CP01-TK06'];

/**
 * 対戦のカード一覧にライバーの絵柄違いを足す（対戦画面は絵柄違いを持たない＝本体の写しを番号と画像だけ替えて足す）。
 * 本体が無ければ何もしない。
 */
export function withLiverArtVariants(cards: CardData[]): CardData[] {
  const body = cards.find(c => c.CardNum === LIVER_TOKEN_NUM);
  if (!body) return cards;
  const have = new Set(cards.map(c => c.CardNum));
  const extra = LIVER_ART_NUMS.filter(n => !have.has(n)).map(n => ({ ...body, CardNum: n, ImgURL: artImageUrl(body.ImgURL, n) }));
  return extra.length ? [...cards, ...extra] : cards;
}

/** 絆の名前からトークンの名前（ルリグの副題「[…]」を外す）。 */
export function bondTokenName(bond: string): string {
  return bond.replace(/\[[^\]]*\]\s*$/, '').trim();
}

interface TokenIndex { tokenByName: Map<string, string>; cardByName: Map<string, string>; livers: string[] }
const indexCache = new WeakMap<readonly CardData[], TokenIndex>();

function indexOf(cards: readonly CardData[]): TokenIndex {
  const hit = indexCache.get(cards);
  if (hit) return hit;
  const tokenByName = new Map<string, string>();
  const cardByName = new Map<string, string>();
  const livers: string[] = [];
  for (const c of cards) {
    if (!c?.CardName) continue;
    if (c.Type === 'トークン') {
      if (c.CardName === 'コラボライバー') livers.push(c.CardNum);
      else if (!tokenByName.has(c.CardName)) tokenByName.set(c.CardName, c.CardNum);
    } else if (!cardByName.has(c.CardName)) {
      cardByName.set(c.CardName, c.CardNum);
    }
  }
  livers.sort();
  const built = { tokenByName, cardByName, livers };
  indexCache.set(cards, built);
  return built;
}

/** 絆1つに見せるカード番号（トークン → 生徒のカード自身 → 無し）。 */
export function bondTokenCardNum(bond: string, cards: readonly CardData[]): string | undefined {
  const idx = indexOf(cards);
  return idx.tokenByName.get(bondTokenName(bond)) ?? idx.tokenByName.get(bond) ?? idx.cardByName.get(bond);
}

/** フリーゾーンに見せるトークン（絆の順 → ライバーの数だけ。ライバーの絵は TK01〜06 を順に使う）。 */
export function freeZoneTokenNums(
  state: Pick<PlayerState, 'bonds' | 'liver_tokens' | 'mikomiko_guards'>, cards: readonly CardData[],
): string[] {
  const out: string[] = [];
  for (const bond of state.bonds ?? []) {
    const n = bondTokenCardNum(bond, cards);
    if (n) out.push(n);
  }
  const livers = indexOf(cards).livers;
  const count = Math.max(0, state.liver_tokens ?? 0);
  if (livers.length > 0) for (let i = 0; i < count; i++) out.push(livers[i % livers.length]);
  // 【みこみこ親衛隊】＝得た数だけ（公式FAQ＝得ていることが分かるように置く）。
  const mikomiko = cards.find(c => c.CardNum === 'WX25-P3-TK03');
  if (mikomiko) for (let i = 0; i < (state.mikomiko_guards ?? 0); i++) out.push(mikomiko.CardNum);
  return out;
}
