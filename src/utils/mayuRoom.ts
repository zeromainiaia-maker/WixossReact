import type { CardData } from '../types';
import notImplementedCards from '../data/notImplementedCards.json';
import deferredLowResCards from '../data/deferredLowResCards.json';
import erratumArtCards from '../data/erratumArtCards.json';

/**
 * 🆕2026-11-30（ユーザー指示）＝**「繭の部屋」**＝WIXOSS の禁止・制限カードの一覧。
 * - **禁止**＝デッキに入れられない。
 * - **制限**＝デッキに N 枚まで。
 * - **同時使用不可**＝左の札と右の札を同じデッキに入れられない（`right` が無ければ `left` のどの2枚も不可）。
 *
 * 🔑**カード番号は本体の番号で持ち、判定はカード名で突き合わせる**＝デッキに入るのは本体の番号だが、
 *   名前で見れば再録・別番号が混ざっても漏れない（名前の表記は CSV の本体名に揃えてある）。
 * ⚠**フォーマットを問わず全デッキに掛ける**（ユーザーの指示に区別が無いため）。
 * ⚠リストを変えたら golden「繭の部屋」が全番号の実在を確かめる。
 */
export interface MayuRoomLimit { num: string; max: number }
export interface MayuRoomExclusive { left: string[]; right?: string[] }

export const MAYU_ROOM_BANNED: readonly string[] = [
  'WX10-037',  // 破戒の轟牙　シヴァ
  'WX20-043',  // 幻水　ヒナニギス
  'WD06-009',  // 幻水　シィラ
  'WX14-034',  // 水流の打落　*マーライ*
  'WX16-075',  // 復活
  'WD21-011',  // 羅星　≡テンドウ≡
  'WX21-Re20', // ＤＹＮＡＭＩＴＥ
  'WX01-034',  // 修復
  'WX09-028',  // コードアート　Ｃ・Ｌ
  'WX05-066',  // ＲＡＩＮＹ
  'SP10-001',  // 四面楚火
  'WX11-052',  // サーバント　Ｚ
  'WX01-023',  // 大器晩成
  'WX04-064',  // ノー・ゲイン
];

export const MAYU_ROOM_LIMITED: readonly MayuRoomLimit[] = [
  { num: 'WX24-P2-052', max: 2 }, // 参ノ遊姫　ボールペンマワシ
  { num: 'WX24-P2-054', max: 2 }, // 羅植姫　ジャックビーンズ
];

export const MAYU_ROOM_EXCLUSIVE: readonly MayuRoomExclusive[] = [
  // 《メル＝マティーニ》《真情の記憶　リル》はそれぞれ《創鍵の巫女　マユ》と同時に使用できない
  //   （「リル × 創鍵マユ」の単独の告知もこれに含まれる）。
  { left: ['WX15-003', 'WXK02-002'], right: ['SP38-006'] },
  { left: ['WXK02-029', 'WXK11-002'], right: ['WXK09-002'] }, // ビカム・ユー／四炎楚歌 × ホーリー・グランドスラム
  { left: ['WXK09-001'], right: ['WXK06-053'] },              // 糾う者 × 幻竜　エキドーナ
  { left: ['SP27-015'], right: ['WXK01-043'] },               // コードイート　トンカツ × 幻怪姫　ユニカーン
  { left: ['WX05-001', 'WXEX2-84', 'WXK05-001'] },            // 創世／真名／再会の巫女　マユ（どの2枚も不可）
  { left: ['WX12-Re16'], right: ['WX11-029'] },               // ＣＲＹＳＴＡＬ　ＳＥＡＬ × コードハート　Ｍ・Ｐ・Ｐ
  { left: ['WX07-017'], right: ['WX12-023'] },                // 台風一過 × コードアンシエンツ　ヘルボロス
  { left: ['WX09-Re12', 'WD13-009'], right: ['WX09-Re05'] },  // 烈情の割裂／スピリット・サルベージ × ロック・ユー
  { left: ['WX06-030'], right: ['WX16-Re03'] },               // 羅原　Ａｒ × ＭＡＧＩＣ　ＨＡＮＤ
  { left: ['WX16-Re18', 'WX10-040'], right: ['WX09-012'] },   // レゾナンス・マーチ／レゾナンス × ブルーコードハート　Ｖ・＠・Ｃ
];

/**
 * 🆕2026-11-30（ユーザー決定）＝**実装しないカード**＝カードデータ（`public/data/CardDatas/`）には入れない。
 * 繭の部屋の一番下に画像だけ並べる（画像は ImageKit に送ってある）。正本は `src/data/notImplementedCards.json`
 * （抜けている番号の調査もこれを読んで除外する）。⚠golden がカードデータに入っていないことを確かめる。
 */
export const MAYU_ROOM_NOT_IMPLEMENTED: readonly { num: string; name: string; type: string }[] = notImplementedCards;

/**
 * 🆕2026-12-02（ユーザー決定）＝**見送り（画像の大きさの問題）**＝公式サイトの元画像が 250px しかない印刷（90枚）。
 * 実装しないカードと同じくカードデータには入れないが、**理由が違うので分けて並べる**（高画質の画像が手に入れば戻せる）。
 * 正本は `src/data/deferredLowResCards.json`。
 */
export const MAYU_ROOM_DEFERRED_LOW_RES: readonly { num: string; name: string; type: string }[] = deferredLowResCards;

/**
 * 🆕2026-12-16（ユーザー決定）＝**エラッタカード**＝テキストが変更される前に印刷された絵柄。
 * 同じカードの別の印刷（`replacedBy`）を本体にし、この番号はカードデータから外した（絵柄違いとしても選べない）。
 * 繭の部屋では「実装しないカード」の上に画像だけ並べる。保存済みのデッキにこの番号があれば、読み込むときに
 * `replacedBy` へ付け替える（`mergedCardNums.ts`）。正本は `src/data/erratumArtCards.json`。
 */
export const MAYU_ROOM_ERRATUM_ART: readonly { num: string; name: string; type: string; replacedBy: string }[] = erratumArtCards;

/** 規則に出てくる全カード番号（golden の実在確認・一覧画面の画像の読み込みに使う）。 */
export const MAYU_ROOM_ALL_NUMS: readonly string[] = [...new Set([
  ...MAYU_ROOM_BANNED,
  ...MAYU_ROOM_LIMITED.map(l => l.num),
  ...MAYU_ROOM_EXCLUSIVE.flatMap(e => [...e.left, ...(e.right ?? [])]),
])];

const nameOf = (num: string, cardMap: Map<string, CardData>) => cardMap.get(num)?.CardName;

/** この札と同時に使えない札の名前（規則ごとの相手側）。 */
function exclusivePartnerNames(cardName: string, cardMap: Map<string, CardData>): string[] {
  const out: string[] = [];
  for (const rule of MAYU_ROOM_EXCLUSIVE) {
    const left = rule.left.map(n => nameOf(n, cardMap)).filter((s): s is string => !!s);
    const right = (rule.right ?? []).map(n => nameOf(n, cardMap)).filter((s): s is string => !!s);
    if (!rule.right) {
      if (left.includes(cardName)) out.push(...left.filter(n => n !== cardName));
    } else {
      if (left.includes(cardName)) out.push(...right);
      if (right.includes(cardName)) out.push(...left);
    }
  }
  return out;
}

export type MayuRoomBlock =
  | { kind: 'BANNED' }
  | { kind: 'LIMITED'; max: number }
  | { kind: 'EXCLUSIVE'; withName: string };

/** この札をデッキ（メイン＋ルリグ）に1枚足せるか。`null` なら繭の部屋の上では足せる。 */
export function mayuRoomBlock(
  card: Pick<CardData, 'CardName'>,
  deckNums: readonly string[],
  cardMap: Map<string, CardData>,
): MayuRoomBlock | null {
  if (MAYU_ROOM_BANNED.some(n => nameOf(n, cardMap) === card.CardName)) return { kind: 'BANNED' };
  const limit = MAYU_ROOM_LIMITED.find(l => nameOf(l.num, cardMap) === card.CardName);
  if (limit && deckNums.filter(n => cardMap.get(n)?.CardName === card.CardName).length >= limit.max) {
    return { kind: 'LIMITED', max: limit.max };
  }
  const partners = exclusivePartnerNames(card.CardName, cardMap);
  const deckNames = new Set(deckNums.map(n => cardMap.get(n)?.CardName));
  const hit = partners.find(p => deckNames.has(p));
  if (hit) return { kind: 'EXCLUSIVE', withName: hit };
  return null;
}

/** デッキの中の違反を文章で返す（既に入っているデッキの警告用）。空なら違反なし。 */
export function mayuRoomViolations(deckNums: readonly string[], cardMap: Map<string, CardData>): string[] {
  const out: string[] = [];
  const count = new Map<string, number>();
  for (const n of deckNums) {
    const name = cardMap.get(n)?.CardName;
    if (name) count.set(name, (count.get(name) ?? 0) + 1);
  }
  for (const num of MAYU_ROOM_BANNED) {
    const name = nameOf(num, cardMap);
    if (name && count.has(name)) out.push(`《${name}》は禁止カード`);
  }
  for (const { num, max } of MAYU_ROOM_LIMITED) {
    const name = nameOf(num, cardMap);
    if (name && (count.get(name) ?? 0) > max) out.push(`《${name}》は${max}枚まで`);
  }
  for (const rule of MAYU_ROOM_EXCLUSIVE) {
    const left = rule.left.map(n => nameOf(n, cardMap)).filter((s): s is string => !!s && count.has(s));
    if (!rule.right) {
      if (left.length >= 2) out.push(`${left.map(n => `《${n}》`).join('と')}は同時に使えない`);
      continue;
    }
    const right = rule.right.map(n => nameOf(n, cardMap)).filter((s): s is string => !!s && count.has(s));
    if (left.length && right.length) out.push(`${left.map(n => `《${n}》`).join('')}と${right.map(n => `《${n}》`).join('')}は同時に使えない`);
  }
  return out;
}
