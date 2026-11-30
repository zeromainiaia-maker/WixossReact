/**
 * 🆕2026-11-30（ユーザー依頼）＝**カードのお気に入り（★／♡）**。2種類のマークを別々に付け外しする。
 * 保存先は DB の `card_favorites`（`docs/sql/2026-11-30_card_favorites.sql`・本人の行だけ）。
 * キーは本体のカード番号（デッキに入る番号）。
 */
export type FavoriteMark = 'star' | 'heart';

export const FAVORITE_MARKS: readonly FavoriteMark[] = ['star', 'heart'];

/** 付いているときの記号／付いていないときの記号。 */
export const FAVORITE_MARK_ON: Record<FavoriteMark, string> = { star: '★', heart: '♥' };
export const FAVORITE_MARK_OFF: Record<FavoriteMark, string> = { star: '☆', heart: '♡' };
export const FAVORITE_MARK_COLOR: Record<FavoriteMark, string> = { star: '#e0a800', heart: '#e0457b' };

export type CardFavorites = Record<FavoriteMark, ReadonlySet<string>>;

export const emptyFavorites = (): CardFavorites => ({ star: new Set(), heart: new Set() });

export const hasFavorite = (favs: CardFavorites, cardNum: string, mark: FavoriteMark) => favs[mark].has(cardNum);

/** マークを付ける／外した後の値（元の値は変えない）。 */
export function withFavorite(favs: CardFavorites, cardNum: string, mark: FavoriteMark, on: boolean): CardFavorites {
  const next = new Set(favs[mark]);
  if (on) next.add(cardNum); else next.delete(cardNum);
  return { ...favs, [mark]: next };
}

/** DB の行から組み立てる。 */
export function favoritesFromRows(rows: { card_num: string; mark: string }[]): CardFavorites {
  const out = { star: new Set<string>(), heart: new Set<string>() };
  for (const r of rows) if (r.mark === 'star' || r.mark === 'heart') out[r.mark].add(r.card_num);
  return out;
}

/**
 * 絞り込み＝選んだマークの**どれか1つ**が付いているカードだけ（★と♡の両方を選べば、どちらかが付いているもの）。
 * 何も選んでいなければ全部通す。
 */
export function matchesFavoriteFilter(favs: CardFavorites, cardNum: string, selected: ReadonlySet<FavoriteMark>): boolean {
  if (selected.size === 0) return true;
  for (const m of selected) if (favs[m].has(cardNum)) return true;
  return false;
}
