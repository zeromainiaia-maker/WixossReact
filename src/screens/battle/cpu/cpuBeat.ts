import type { CardData } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { checkBeatCondition } from '../../../engine/effectEngine';

/**
 * 🆕2026-12-27（CPU観戦の報告 c208935d「cpuがビートを集めない」）＝**《ビートアイコン》［…以上］の条件の達成度**（0〜1・満たしていれば 1）。
 * 【ビート】はそのターンの終わりにトラッシュへ行くので、呼び手は自分のターンのアタック前だけに使う。
 * 「N枚以下」「ちょうどN枚」は集める条件ではない＝`null`。
 */
export function beatProgress(condText: string, zone: readonly string[], cardMap: Map<string, CardData>): number | null {
  const t = condText.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  if (/枚以下$/.test(t) || /^\d+枚$/.test(t)) return null;
  if (checkBeatCondition([...zone], condText, cardMap)) return 1;
  const levels = zone.map(id => parseInt(cardMap.get(id)?.Level ?? '', 10)).filter(Number.isFinite);
  const count = (lv: number) => levels.filter(l => l === lv).length;
  const each = (lvs: number[], n: number) => lvs.reduce((sum, lv) => sum + Math.min(n, count(lv)), 0) / (lvs.length * n);
  let m = t.match(/^(\d+)枚以上$/);
  if (m) return Math.min(1, zone.length / +m[1]);
  m = t.match(/レベル(\d+)以上が(\d+)枚以上/);
  if (m) return Math.min(1, levels.filter(l => l >= +m![1]).length / +m[2]);
  m = t.match(/レベル(\d+)～(\d+)が各(\d+)枚以上/);
  if (m) return each(Array.from({ length: +m[2] - +m[1] + 1 }, (_, i) => +m![1] + i), +m[3]);
  m = t.match(/レベル([\d、,]+)が各(\d+)枚以上/);
  if (m) return each(m[1].split(/[、,]/).filter(Boolean).map(Number), +m[2]);
  m = t.match(/同じレベルが(\d+)枚以上/);
  if (m) return Math.min(1, Math.max(0, ...levels.map(count)) / +m[1]);
  return null;
}

/** 【ビート】の枚数を条件に、このターンのアタックフェイズ開始時／アタックしたときに働く能力の条件（それ以外は `undefined`）。 */
export function beatPayoffCond(e: CardEffect, timing: 'ON_ATTACK_PHASE_START' | 'ON_ATTACK_SIGNI'): string | undefined {
  const c = e.condition as { type?: string; condText?: string } | undefined;
  return e.effectType === 'AUTO' && !!e.timing?.includes(timing) && c?.type === 'BEAT_CONDITION' ? c.condText : undefined;
}
