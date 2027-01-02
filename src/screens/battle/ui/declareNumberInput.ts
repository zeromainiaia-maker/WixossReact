// 🆕2026-12-16（ユーザー指示「レベル以外の数の宣言は数字の入力の形式にする」）＝数字の入力欄の読み取り（純関数＝golden から呼ぶ）。
// 画面（`DeclareNumberInput.tsx`）はこの結果で「決定」を出し分け、`numberInputChoiceId` の id を engine へ送る（`resumeChoose` が受ける）。

/** 入力欄の文字を数に読む（全角数字も可）。数字以外・範囲外は `error` を返す。 */
export function parseDeclaredNumberInput(text: string, min: number, max: number): { value: number } | { error: string } {
  const half = text.trim().replace(/[０-９]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0));
  if (half === '') return { error: '数字を入力してください' };
  if (!/^\d+$/.test(half)) return { error: '0 以上の整数を入力してください' };
  const value = parseInt(half, 10);
  if (value < min || value > max) return { error: `${min}〜${max} の数字を入力してください` };
  return { value };
}

/** engine へ送る選択肢の id（`resumeChoose` の `numberInput` 分岐が読む）。 */
export const numberInputChoiceId = (value: number): string => `numin_${value}`;
