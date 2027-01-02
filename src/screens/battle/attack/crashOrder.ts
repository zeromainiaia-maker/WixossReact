/**
 * 🆕2026-12-30（公式FAQ `WDA-F03-13`）＝**同時にクラッシュされたカードを片付ける順番**。
 * ライフバーストが発動しないカードは、ほかのカードのライフバーストより先にエナゾーンに置かれる（それで誘発した【自】も先）。
 * ライフバーストを持つカードどうしは、クラッシュされた側が好きな順で選ぶ。
 * @returns 先に片付けなければならないカード（無ければ `undefined`＝どれからでもよい）
 */
export function crashedCardThatGoesFirst(crashed: readonly string[], burstFires: (cardNum: string) => boolean): string | undefined {
  if (crashed.length < 2 || !crashed.some(burstFires)) return undefined;
  return crashed.find(n => !burstFires(n));
}
