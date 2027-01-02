/**
 * アタックの《無》×N コスト（「《無》を支払わないかぎりアタックできない」ほか）で払うエナ（2026-12-24）。
 * `picks`＝持ち主が選んだ札。枚数が合わない・エナに無い・省略（CPU）はエナの末尾から N 枚。
 */
export function attackEnergyPayment(energy: readonly string[], count: number, picks?: readonly string[]): string[] {
  if (count <= 0) return [];
  if (picks && picks.length === count && new Set(picks).size === count && picks.every(n => energy.includes(n))) return [...picks];
  return energy.slice(-count);
}
