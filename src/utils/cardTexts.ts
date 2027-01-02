/**
 * カードのフリガナとフレーバーテキスト（`public/data/CardDatas/_Texts.csv`・2026-12-21 ユーザー作成）。
 *
 * カード番号ごとに1行＝本体・トークン・再録／別絵柄のすべて（フレーバーは絵柄ごとに違う）。
 * ルールや効果には使わない＝カードのデータ（20列の CSV・`CardData`）には混ぜず、番号で引く。
 * 取り込みは `node scripts/cards/importCardTexts.mjs`。
 */
import { cardImageFileName } from './cardImageUrl';

export interface CardText { furigana: string; flavor: string }

let texts = new Map<string, CardText>();
/** 画像のファイル名 → 番号（いま出ている絵柄の文を引くため）。 */
let numByFile = new Map<string, string>();

export function setCardTexts(rows: readonly { CardNum: string; Furigana?: string; FlavorText?: string }[]): void {
  texts = new Map(rows.filter(r => r.CardNum).map(r => [r.CardNum, { furigana: r.Furigana ?? '', flavor: r.FlavorText ?? '' }]));
  numByFile = new Map([...texts.keys()].map(n => [cardImageFileName(n), n]));
}

export function furiganaOf(cardNum: string | undefined): string {
  if (!cardNum) return '';
  const h = cardNum.indexOf('#');
  return texts.get(h > 0 ? cardNum.slice(0, h) : cardNum)?.furigana ?? '';
}

/** いま表示している絵柄の文。絵柄は画像の URL で決まる（引けなければ本体の番号の文）。 */
export function shownCardText(card: { CardNum?: string; ImgURL?: string }): CardText | undefined {
  const file = card.ImgURL?.split('?')[0].split('/').pop() ?? '';
  return texts.get(numByFile.get(file) ?? '') ?? texts.get(card.CardNum ?? '');
}

/**
 * カード名の検索に使う正規化（2026-12-15）。
 * - NFKC＝全角英数・半角カナ・全角スペースを揃える
 * - ひらがな → カタカナ（「たまよりひめ」で「タマヨリヒメ」に当たる）
 * - 空白と中黒を落とす（「甲冑　ローメイル」を「甲冑ローメイル」で探せる）
 * - 英字は小文字に揃える
 */
export function normalizeCardNameQuery(s: string): string {
  return s.normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
    .replace(/[\s・]/g, '')
    .toLowerCase();
}

// 1文字打つたびに全カードを比べるので、正規化した名前は覚えておく。
const normalizedCache = new Map<string, string>();
function normalizedName(s: string): string {
  let n = normalizedCache.get(s);
  if (n === undefined) { n = normalizeCardNameQuery(s); normalizedCache.set(s, n); }
  return n;
}

/** カード名かフリガナに query が含まれるか（正規化して比べる。空の query は全件に当たる）。 */
export function cardNameMatchesQuery(name: string, query: string, cardNum?: string): boolean {
  const q = normalizeCardNameQuery(query);
  return q.length === 0 || normalizedName(name).includes(q) || normalizedName(furiganaOf(cardNum)).includes(q);
}
