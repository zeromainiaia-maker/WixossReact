import type { CardData, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';
import { calcSigniLevels } from '../../engine/effectEngine';
import { computeEffectiveLrigLimit } from './lrigLimit';

/** 盤面のカードに重ねる「変動」の印の材料（印字と違うときだけ値が入る）。 */
export interface FieldMarks {
  /** 印字と違うレベルになっているシグニ（instance → 今のレベルと上がったか）。 */
  levels: Record<string, { now: number; up: boolean }>;
  /** センタールリグの今のレベル／リミットが印字と違うとき。 */
  lrigLevel?: { now: number; up: boolean };
  limit?: { now: number; up: boolean };
}

const numOf = (v: string | undefined): number => v === '∞' ? Infinity : parseInt(v ?? '', 10);
const changed = (now: number, printed: number): { now: number; up: boolean } | undefined =>
  Number.isNaN(now) || Number.isNaN(printed) || now === printed ? undefined : { now, up: now > printed };

/**
 * 🆕2026-12-19（報告 `8ecac206`）＝レベル・リミットが印字から変わっている札を出す。
 * ⚠印字は `printed`（素のカード表）から読む＝`cardMap` は期間つきのレベル上書きが載っている。
 */
export function collectFieldMarks(
  owner: PlayerState, other: PlayerState, ownerTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, printed: (num: string) => CardData | undefined,
): FieldMarks {
  const levels: FieldMarks['levels'] = {};
  const now = calcSigniLevels(owner, other, effectsMap, cardMap);
  for (const stack of owner.field.signi) {
    const top = stack?.at(-1);
    const lv = top ? now.get(top) : undefined;
    if (!top || lv === undefined) continue;
    // ⚠`calcSigniLevels` は【常】だけ＝「ターン終了時まで」の増減（`temp_level_mods`）はここで足す。
    const temp = (owner.temp_level_mods ?? []).filter(m => m.cardNum === top).reduce((n, m) => n + m.delta, 0);
    const c = changed(Math.max(0, lv + temp), numOf(printed(top)?.Level));
    if (c) levels[top] = c;
  }
  const lrig = owner.field.lrig.at(-1);
  if (!lrig) return { levels };
  const lrigLevel = changed(numOf(cardMap.get(lrig)?.Level), numOf(printed(lrig)?.Level));
  const limit = changed(computeEffectiveLrigLimit(owner, other, cardMap, effectsMap, ownerTurn), numOf(printed(lrig)?.Limit));
  return { levels, ...(lrigLevel ? { lrigLevel } : {}), ...(limit ? { limit } : {}) };
}
