/**
 * カード一覧の並び順（`public/data/CardDatas/listOrder.txt`・2026-12-03 ユーザー要望＝手で並べ替える）。
 * 🔑読み方＝**行頭のカード番号を上から順に読むだけ**（`== パック ==` と `#` の行は読み飛ばす）。
 *   作り直し・新しいカードの追記は `node scripts/cards/genListOrder.mjs`（同じ読み方）。
 * ⚠表示順だけ＝CSV・index.json（データの並びの正本）は変えない。ファイルに無いカードは最後に元の順で出る。
 */
import type { CardData } from '../types';
import artRepresentatives from './artRepresentatives.json';

// 代表絵柄のあるカードはファイルに**代表の番号**で書く（画面で本体として出す番号）＝読むときに中の本体の番号へ戻す。
const BODY_OF = new Map(Object.entries(artRepresentatives as Record<string, string>).map(([b, r]) => [r, b]));

export function parseListOrder(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith('#') || t.startsWith('==')) continue;
    const n = t.split(/\s+/)[0];
    out.push(BODY_OF.get(n) ?? n);
  }
  return out;
}

/** order に載っている順 → 載っていないカードは元の順で後ろへ。order が空なら元のまま。 */
export function sortByListOrder<T extends Pick<CardData, 'CardNum'>>(cards: T[], order: string[]): T[] {
  if (!order.length) return cards;
  const rank = new Map<string, number>();
  order.forEach((n, i) => { if (!rank.has(n)) rank.set(n, i); });
  const idx = new Map(cards.map((c, i) => [c, i]));
  const big = order.length;
  return [...cards].sort((a, b) => ((rank.get(a.CardNum) ?? big + idx.get(a)!) - (rank.get(b.CardNum) ?? big + idx.get(b)!)));
}

let cache: Promise<string[]> | null = null;
export function fetchListOrder(): Promise<string[]> {
  cache ??= fetch('/data/CardDatas/listOrder.txt', { cache: 'no-cache' })
    .then(r => (r.ok ? r.text() : ''))
    .then(parseListOrder)
    .catch(() => []);
  return cache;
}
