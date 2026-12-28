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
/** ピースか（チームピース・クラフトのピースを含む）。 */
export function isPieceType(type: string | null | undefined): boolean {
  return !!type && type.includes('ピース');
}
/**
 * 🆕2026-12-28（ユーザー指示）＝ゲームから除外されたカードを、どちらの一覧の下に並べるか。
 * シグニ（レゾナ・クラフトを含む）とスペルは「トラッシュ」、それ以外（ルリグ・アーツ・ピース・キーなど）は「ルリグトラッシュ」。
 */
export function exclusionPileOf(type: string | undefined): 'trash' | 'lrig_trash' {
  return !type || isSigniType(type) || type.includes('スペル') ? 'trash' : 'lrig_trash';
}
/** レゾナか（クラフトのレゾナを含む）。 */
export function isResonaType(type: string | undefined): boolean {
  return !!type && type.includes('レゾナ');
}

/**
 * `TargetFilter.cardType` に一致するか（2つの `matchesFilter` が共用する）。
 * 「シグニ」はレゾナとクラフトを含む。「レゾナ」はレゾナだけ（クラフトのレゾナを含む）。「アーツ」「スペル」「ピース」はクラフトを含む。
 * 「ピース」はチームピース（2026-12-24）を含む。
 */
export function cardTypeMatches(type: string | undefined, wanted: string | readonly string[]): boolean {
  if (!type) return false;
  const parts = partsOf(type);
  return (Array.isArray(wanted) ? wanted as readonly string[] : [wanted as string]).some(w =>
    w === type || parts.includes(w) || (w === 'シグニ' && isSigniType(type)) || (w === 'ピース' && isPieceType(type)) || (w === 'レゾナ' && isResonaType(type)));
}

/**
 * カード名が同じか（名前の完全一致）。全角・半角の違いと、前後の空白を無視する。
 * 🔴2026-12-27＝カードデータには末尾に全角スペースが付いた名前がある（「世怜音女学院　After　School　」ほか20枚）＝
 *   効果の文から取った《世怜音女学院　After　School》と一致しなかった。
 */
export function sameCardName(a: string | undefined, b: string | undefined): boolean {
  const norm = (s: string | undefined) => (s ?? '').normalize('NFKC').trim();
  return norm(a) === norm(b);
}
