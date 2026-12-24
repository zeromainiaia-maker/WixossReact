/**
 * 2026-12-24（ユーザー決定）＝【使用条件】を持つピース80枚の `EffectText` は、公式ページの改行の位置に**半角スペース**を入れてある
 *   （それまで「…ルリグがいるあなたのライフクロスが…」と条件と効果がつながって見えていた）。
 * 読みやすさのための印なので、効果を読む側（parser・engine が原文を引く入口）はこれを外してから読む。
 */
export function withoutPrintedLineBreaks<T extends string | undefined>(text: T): T {
  return (text && text.includes('【使用条件】') ? text.replace(/ /g, '') : text) as T;
}
