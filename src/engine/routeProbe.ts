/**
 * routeProbe.ts — 効果の分かれ道を全部通す検査（`npm run census:routes`）のための覗き口。
 *
 * 検査は効果の部品へ番号（`__route`）を付けたコピーを実行する。番号の付いた条件は検査側が成否を決め、
 * 番号の付いた部品は「実行された」と記録する。**番号が無い部品（＝本番の効果データ）では何もしない。**
 */
export interface RouteProbe {
  /** 番号つきの条件の成否を決める（real＝本当の判定結果） */
  condition: (id: number, real: boolean) => boolean;
  /** 番号つきの部品が実行された */
  visit: (id: number) => void;
}

let probe: RouteProbe | null = null;
export function setRouteProbe(p: RouteProbe | null): void { probe = p; }

/** 通し対戦の記録用（`selfplay:inv --cov-out`）＝条件が本当の盤面で成立／不成立のどちらになったかを見るだけ。結果は変えない。 */
let watch: ((cond: object, real: boolean) => void) | null = null;
export function setConditionWatch(f: typeof watch): void { watch = f; }
export function watchCondition(cond: object, real: boolean): boolean {
  if (watch) watch(cond, real);
  return real;
}

/** 通し対戦の記録用（`selfplay:inv --target`）＝効果の実行が始まったことを知らせるだけ（CPU の先読みも通る＝見分けるのは受け手）。 */
let effectWatch: ((effectId: string, sourceCardNum: string | undefined) => void) | null = null;
export function setEffectWatch(f: typeof effectWatch): void { effectWatch = f; }
export function noteEffectRun(effectId: string, sourceCardNum: string | undefined): void { if (effectWatch) effectWatch(effectId, sourceCardNum); }

const idOf = (node: unknown): number | undefined => (node as { __route?: number } | undefined)?.__route;

export function probeCondition(cond: unknown, real: boolean): boolean {
  if (watch && cond) watch(cond as object, real);
  if (!probe) return real;
  const id = idOf(cond);
  return id === undefined ? real : probe.condition(id, real);
}
export function probeVisit(action: unknown): void {
  if (!probe) return;
  const id = idOf(action);
  if (id !== undefined) probe.visit(id);
}
