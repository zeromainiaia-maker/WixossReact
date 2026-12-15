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
export interface MisprintCard {
  num: string; name: string; notice?: string;
  /** 公式の「修正前」（印刷されている表記）と「修正後」の全文（訂正された文1つ分）。繭の部屋で並べて見せる。 */
  before: string; after: string;
  fixes: MisprintFix[];
}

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

export type DiffSeg = { text: string; changed: boolean };

/**
 * 修正前と修正後の全文を文字単位で比べ、それぞれの「変わった部分」を印付きで返す（最長共通部分列）。
 * 繭の部屋で「どこが変わったか」を色で見せるためのもの（本文の赤字は `fixes` の位置で付ける）。
 */
export function misprintDiff(before: string, after: string): { before: DiffSeg[]; after: DiffSeg[] } {
  const a = [...before], b = [...after];
  const n = a.length, m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
    dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ka: boolean[] = new Array(n).fill(false), kb: boolean[] = new Array(m).fill(false);
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ka[i] = kb[j] = true; i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
    else j++;
  }
  const group = (chars: string[], kept: boolean[]): DiffSeg[] => {
    const out: DiffSeg[] = [];
    chars.forEach((ch, k) => {
      const changed = !kept[k];
      const last = out[out.length - 1];
      if (last && last.changed === changed) last.text += ch; else out.push({ text: ch, changed });
    });
    return out;
  };
  // 変わった部分に挟まれた1〜2文字の一致は、たまたま同じ字が合っただけのことが多い＝読みやすさのため変わった部分にまとめる。
  const tidy = (segs: DiffSeg[]): DiffSeg[] => {
    const out: DiffSeg[] = [];
    segs.forEach((seg, k) => {
      const between = !seg.changed && [...seg.text].length <= 2 && !!segs[k - 1]?.changed && !!segs[k + 1]?.changed;
      const s2 = between ? { text: seg.text, changed: true } : { ...seg };
      const last = out[out.length - 1];
      if (last && last.changed === s2.changed) last.text += s2.text; else out.push(s2);
    });
    return out;
  };
  return { before: tidy(group(a, ka)), after: tidy(group(b, kb)) };
}
