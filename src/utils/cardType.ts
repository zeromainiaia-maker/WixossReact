import type { CardData } from '../types';

/**
 * カード種別（CSV の `Type`）の判定。
 * 🔴2026-12-14（見逃しの総点検）＝`Type === 'シグニ'` の完全一致があちこちにあり、**場のシグニなのにシグニと数えない**カードがあった。
 *   ①レゾナ（`'レゾナ'`）＝【常】側の絞り込みだけが無視していた ②クラフト（`'シグニ/クラフト'`・`'シグニ／クラフト'`・`'シグニ/レゾナクラフト'`）＝
 *   「シグニ１体を対象とし」でも選べなかった。⇒ 種別はここだけで決める。
 */
const partsOf = (type: string): string[] => type.split(/[/／]/).map(s => s.trim());

/** シグニか（レゾナ・クラフトのシグニを含む）。 */
export function isSigniType(type: string | undefined): boolean {
  return !!type && (type.includes('シグニ') || type.includes('レゾナ'));
}
export function isSigniCard<T extends Pick<CardData, 'Type'>>(card: T | null | undefined): card is T {
  return isSigniType(card?.Type);
}
/** ピースか（リレーピース・チームピース・クラフトのピースを含む）。 */
export function isPieceType(type: string | null | undefined): boolean {
  return !!type && type.includes('ピース');
}
/** レゾナか（クラフトのレゾナを含む）。 */
export function isResonaType(type: string | undefined): boolean {
  return !!type && type.includes('レゾナ');
}

/**
 * `TargetFilter.cardType` に一致するか（2つの `matchesFilter` が共用する）。
 * 「シグニ」はレゾナとクラフトを含む。「レゾナ」はレゾナだけ（クラフトのレゾナを含む）。「アーツ」「スペル」「ピース」はクラフトを含む。
 * 「ピース」はリレーピース・チームピース（2026-12-24）を含む＝どちらもピースの一種。
 */
export function cardTypeMatches(type: string | undefined, wanted: string | readonly string[]): boolean {
  if (!type) return false;
  const parts = partsOf(type);
  return (Array.isArray(wanted) ? wanted as readonly string[] : [wanted as string]).some(w =>
    w === type || parts.includes(w) || (w === 'シグニ' && isSigniType(type)) || (w === 'ピース' && isPieceType(type)) || (w === 'レゾナ' && isResonaType(type)));
}
