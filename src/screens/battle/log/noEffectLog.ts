import type { PendingInteractionDef } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import type { ExecResult } from '../../../engine/effectExecutor';

/*
 * 🆕2026-12-27（報告 `90fe25c3`・`1226a8d6`）＝効果が何も起こさずに終わったことをログに1行残す。
 * 旧＝「〇〇 の【ライフバースト】効果」だけが出て、対象がいなかったのか、断ったのか、壊れているのかが分からなかった。
 */

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** 解決し終わった効果が、盤面もログも動かさなかったときの行（動いていれば `null`）。 */
export function noEffectLogOf(effect: CardEffect, result: ExecResult, before: { owner: unknown; other: unknown }): string | null {
  if (!result.done || result.logs.length > 0) return null;
  if (!same(result.ownerState, before.owner) || !same(result.otherState, before.other)) return null;
  const { target, source } = (effect.action ?? {}) as { target?: { type?: string }; source?: { type?: string; filter?: { cardType?: unknown } } };
  // 🆕2027-01-01（報告 ed032dbd）＝トラッシュから回収する効果は、何が無かったのかまで書く。
  if (source?.type === 'TRASH_CARD') return `トラッシュに対象にできる${source.filter?.cardType === 'シグニ' ? 'シグニ' : 'カード'}が無いため、何も起きなかった`;
  return target?.type ? '対象がいないため、何も起きなかった' : '何も起きなかった（対象がいないか、条件を満たしていない）';
}

/** 断った・何も選ばなかった答えの行（ログに何か出ていれば `null`）。⚠選択肢の文はカード名を含みうるので、断る選択肢のときだけ出す。 */
export function declinedLogOf(inter: PendingInteractionDef, selected: readonly string[], logs: readonly string[]): string | null {
  if (logs.length > 0) return null;
  if ((inter.type === 'SELECT_TARGET' || inter.type === 'SEARCH') && selected.length === 0) return '何も選ばなかった';
  if (inter.type !== 'CHOOSE') return null;
  const label = inter.options.find(o => o.id === selected[0])?.label ?? '';
  return selected.length === 0 || /(しない|ない|いいえ|スキップ|やめる)$/.test(label) ? '使わなかった' : null;
}
