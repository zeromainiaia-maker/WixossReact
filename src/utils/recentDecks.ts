/**
 * 最近対戦で使用したデッキ（2026-12-27 ユーザー要望・使用デッキの選択でフォルダの上に並べる）。
 * 記録するのは**自分が使ったデッキだけ**（CPU対戦・オープンマッチ・プライベートマッチの、CPU や相手の側のデッキは入れない）。
 * 新しい順のデッキ ID を、アカウントごとにこの端末の localStorage へ置く（対戦の部屋は終わると消えるので DB からは分からない）。
 */
const KEY = 'recentDecks';
/** 覚えておく数＝並べる数の上限（10）より多い（消したデッキ・部屋のフォーマットで使えないデッキを飛ばしても足りるように）。 */
export const RECENT_DECKS_KEEP = 30;

export function parseRecentDeckIds(raw: string | null): string[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x !== ''))] : [];
  } catch { return []; }
}

/** 使ったデッキを先頭へ（前に使った分は1つにまとめる）。 */
export const withRecentDeck = (ids: readonly string[], deckId: string): string[] =>
  deckId ? [deckId, ...ids.filter(x => x !== deckId)].slice(0, RECENT_DECKS_KEEP) : [...ids];

/** 履歴の順に、いま選べるデッキだけ。 */
export function recentDecksOf<T extends { id: string }>(ids: readonly string[], decks: readonly T[]): T[] {
  return ids.map(id => decks.find(d => d.id === id)).filter((d): d is T => !!d);
}

export function readRecentDeckIds(userId: string): string[] {
  try { return parseRecentDeckIds(localStorage.getItem(`${KEY}:${userId}`)); } catch { return []; }
}

export function recordRecentDeck(userId: string, deckId: string): void {
  try { localStorage.setItem(`${KEY}:${userId}`, JSON.stringify(withRecentDeck(readRecentDeckIds(userId), deckId))); } catch { /* 保存できない端末では履歴なし */ }
}
