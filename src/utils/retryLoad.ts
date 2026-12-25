/**
 * 1回の失敗であきらめない読み込み＝`load` が値を返すまで `waitMs` おきにやり直す（`isCancelled` で打ち切り）。
 * 🔴なぜ要るか＝対戦開始時のデッキの読み込みが1回失敗すると、CPU（または自分）がルリグを置けず、
 *   「相手の準備を待っています」のまま永久に止まる（2026-12-25・実機の通し対戦で観測）。
 */
export async function retryLoad<T>(
  load: () => Promise<T | null | undefined>,
  o: { tries?: number; waitMs?: number; isCancelled?: () => boolean } = {},
): Promise<T | null> {
  const { tries = 8, waitMs = 1500, isCancelled } = o;
  for (let i = 0; i < tries; i++) {
    if (isCancelled?.()) return null;
    try {
      const v = await load();
      if (v !== null && v !== undefined) return isCancelled?.() ? null : v;
    } catch { /* 通信の失敗＝下で待ってやり直す */ }
    if (i < tries - 1) await new Promise(r => setTimeout(r, waitMs));
  }
  return null;
}
