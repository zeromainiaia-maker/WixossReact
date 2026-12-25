// 画面の検査で共用する部品（`prompts.tsx`・`match.tsx`）。
/** 文字と背景の明るさの比（1＝同じ色で見えない）。背景は色の付いた一番近い親 */
export function contrast(el: HTMLElement): number {
  const rgb = (s: string) => (/rgba?\(([^)]+)\)/.exec(s)?.[1] ?? '0,0,0,0').split(',').map(Number);
  const lum = (c: number[]) => c.slice(0, 3).map(v => v / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  let bg = [0, 0, 0];
  for (let e: HTMLElement | null = el; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] ?? 1) > 0.5) { bg = c; break; } }
  const a = lum(rgb(getComputedStyle(el).color)), b = lum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
