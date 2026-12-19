/**
 * 「それぞれ共通する色を持たない」＝**どの2枚をとっても**同じ色が無い。
 * 🔴2026-12-19（報告 `01540850`）＝旧は「全員に共通する色が無い」で、緑・白・白でも成立していた。
 */
export function noPairSharesColor(colorLists: readonly (readonly string[])[]): boolean {
  const seen = new Set<string>();
  for (const colors of colorLists) {
    const own = new Set(colors);
    for (const c of own) if (seen.has(c)) return false;
    for (const c of own) seen.add(c);
  }
  return true;
}
