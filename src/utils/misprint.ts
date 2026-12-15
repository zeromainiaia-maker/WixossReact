import misprintCards from '../data/misprintCards.json';
import { cardImageFileName } from './cardImageUrl';

/**
 * 🆕2026-12-16（ユーザー決定）＝**誤表記カード**＝公式の「カード誤表記」で表記の誤りが告知された印刷。
 * 正本は `src/data/misprintCards.json`（番号は**印刷の番号**＝絵柄違いの番号のこともある）。
 * - デッキには入れられる（エラッタカードと違い、正しい表記として扱う）。カードデータの本文は**正しい表記**。
 * - 画面では、その印刷の絵柄を表示しているとき右上に「誤」の印を常に出し（`MisprintBadge`）、
 *   本文の訂正された箇所を赤字にする（`fixes`）。
 * 🔑**判定は表示している絵柄（画像の URL のファイル名）で行う**＝デッキで絵柄を変えると `ImgURL` が差し替わる
 *   （`withArt`）ので、本体の番号では誤表記の印刷を表示しているかが分からない。
 */
export interface MisprintFix {
  field: 'EffectText' | 'BurstText';
  /** 本文の中でこの訂正を探す手がかり（`highlight` を含む）。 */
  context: string;
  /** 赤字にする部分＝訂正後の表記。 */
  highlight: string;
  /** 印刷されている（誤った）表記。 */
  printed: string;
}
export interface MisprintCard { num: string; name: string; notice?: string; fixes: MisprintFix[] }

export const MISPRINT_CARDS: readonly MisprintCard[] = misprintCards as MisprintCard[];

const BY_NUM = new Map(MISPRINT_CARDS.map(c => [c.num, c] as const));
const BY_FILE = new Map(MISPRINT_CARDS.map(c => [cardImageFileName(c.num), c] as const));

/** 画像の URL（ImageKit の変換つきでもよい）から誤表記の印刷を引く。 */
export function misprintOfImgUrl(url: string | null | undefined): MisprintCard | undefined {
  if (!url) return undefined;
  const file = url.split('?')[0].split('/').pop() ?? '';
  return BY_FILE.get(file);
}

/** 表示しているカード（`ImgURL` が絵柄）が誤表記の印刷か。画像が無ければ番号で見る。 */
export function misprintOfCard(card: { ImgURL?: string; CardNum?: string } | null | undefined): MisprintCard | undefined {
  if (!card) return undefined;
  return card.ImgURL ? misprintOfImgUrl(card.ImgURL) : (card.CardNum ? BY_NUM.get(card.CardNum) : undefined);
}

export function misprintOfNum(num: string): MisprintCard | undefined {
  return BY_NUM.get(num);
}

/** 本文を「赤字にする部分」と「そのままの部分」に分ける（誤表記でなければ1つだけ）。 */
export function misprintSegments(text: string, misprint: MisprintCard | undefined, field: MisprintFix['field']): { text: string; fixed: boolean }[] {
  if (!misprint) return [{ text, fixed: false }];
  const ranges: [number, number][] = [];
  for (const f of misprint.fixes) {
    if (f.field !== field) continue;
    const at = text.indexOf(f.context);
    if (at < 0) continue;
    const off = f.context.indexOf(f.highlight);
    if (off < 0) continue;
    ranges.push([at + off, at + off + f.highlight.length]);
  }
  if (ranges.length === 0) return [{ text, fixed: false }];
  ranges.sort((a, b) => a[0] - b[0]);
  const out: { text: string; fixed: boolean }[] = [];
  let pos = 0;
  for (const [s, e] of ranges) {
    if (s < pos) continue;
    if (s > pos) out.push({ text: text.slice(pos, s), fixed: false });
    out.push({ text: text.slice(s, e), fixed: true });
    pos = e;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), fixed: false });
  return out;
}
