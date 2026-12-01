/**
 * カード画像（ImageKit）の URL。
 * 🔑ImageKit はアップロード時にファイル名の英数字・`-`・`_`・`.` 以外を `_` に置き換えて保存する
 *   （実測 2026-12-02＝`WXDi-P14-075P'` は `WXDi-P14-075P_.webp` で入っている）。
 *   番号をそのまま URL にすると、その3枚（`'` 付きの絵柄違い）が 404 になっていた。
 */
export function cardImageFileName(cardNum: string): string {
  return `${cardNum.replace(/[^A-Za-z0-9._-]/g, '_')}.webp`;
}

export function cardImageUrl(base: string, cardNum: string): string {
  return `${base}/${cardImageFileName(cardNum)}`;
}
