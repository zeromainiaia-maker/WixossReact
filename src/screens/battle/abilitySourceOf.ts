/**
 * 🆕2026-12-22＝**いま解決している能力の持ち主**の受け渡し（型は `types/index.ts` の `AbilitySource`）。
 *
 * 🔴旧＝対話の見出しも発動中の効果欄も「スタックのエントリのカード」だけを見ていた＝
 *   《超罠　ハニトラ》のアタックで下の【トラップ】《中罠　ハニーガール》を発動すると、見出しは「ハニトラの効果」、
 *   発動中の効果欄は「ハニトラ → ハニトラ」になっていた（報告 196102af・9b42d68a・4cd3d901）。
 * 🔑対話を保存する・再開する・結果を書く、の3か所がここを通る。
 */
import type { AbilitySource, PendingEffect } from '../../types';
import type { ExecCtx, ExecResult } from '../../engine/execUtils';
import type { LingeringSource } from './lingeringEffects';

type PeSource = Pick<PendingEffect, 'sourceCardNum' | 'effectId' | 'abilitySource'>;

/** 対話を再開するときの ctx の発動元。「このカード」が別カードを指す能力の途中なら、そのカードで再開する。 */
export function resumeSourceCtx(pe: PeSource): Pick<ExecCtx, 'sourceCardNum' | 'sourceEffectId' | 'abilitySource'> {
  const a = pe.abilitySource;
  return {
    sourceCardNum: a?.asSource ? a.cardNum : pe.sourceCardNum,
    sourceEffectId: a?.asSource ? (a.effectId ?? pe.effectId) : pe.effectId,
    ...(a ? { abilitySource: a } : {}),
  };
}

/** 次の対話へ持ち越す発動元（⚠別カードの能力が終わっていれば消す＝必ず上書きする）。 */
export function abilitySourcePatch(result: ExecResult): { abilitySource?: AbilitySource } {
  return { abilitySource: result.done ? undefined : result.abilitySource };
}

/** 発動中の効果欄に記録する発動元。 */
export function lingeringSourceOf(playerId: string, cardNum: string, effectId: string | undefined, result: ExecResult): LingeringSource {
  const a = result.abilitySource ?? result.lastAbilitySource;
  return a ? { playerId, cardNum: a.cardNum, effectId: a.effectId } : { playerId, cardNum, effectId };
}

/** 表示する発動元（カードと能力）。 */
export function displaySourceOf(pe: PeSource): { cardNum: string; effectId?: string } {
  return pe.abilitySource ?? { cardNum: pe.sourceCardNum, effectId: pe.effectId };
}
