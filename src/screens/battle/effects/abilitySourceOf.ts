/**
 * 🆕2026-12-22＝**いま解決している能力の持ち主**の受け渡し（型は `types/index.ts` の `AbilitySource`）。
 *
 * 🔴旧＝対話の見出しも発動中の効果欄も「スタックのエントリのカード」だけを見ていた＝
 *   《超罠　ハニトラ》のアタックで下の【トラップ】《中罠　ハニーガール》を発動すると、見出しは「ハニトラの効果」、
 *   発動中の効果欄は「ハニトラ → ハニトラ」になっていた（報告 196102af・9b42d68a・4cd3d901）。
 * 🔑対話を保存する・再開する・結果を書く、の3か所がここを通る。
 */
import type { AbilitySource, PendingEffect } from '../../../types';
import type { ExecCtx, ExecResult } from '../../../engine/execUtils';
import type { LingeringSource } from './lingeringEffects';

/**
 * 🆕2026-12-26＝選択をまたいで持ち越す、効果の途中経過（直前に処理したカード・記録した対象・きっかけのカード）。
 * 🔴旧＝直前に処理したカードを持ち越していなかった＝「この方法で〜したカード」の前に別の選択（並べ替え・支払い・モード選択）が
 *   挟まると 0枚扱いになっていた（`SPDi43-24-E1` は2体ダウンしても0枚ドロー・`WXDi-P11-033-E1` はバニッシュしない ほか計10効果）。
 *   golden は持ち越して回していたので緑のままだった（検査＝`behaviorAudit.ts --resume-carry strip`）。
 */
type PeProgress = Pick<PendingEffect, 'lastProcessedCards' | 'lastProcessedCount' | 'lastLookTrashedCards'
  | 'storedTargetCards' | 'triggeringCardNum' | 'triggeringKeyword' | 'leftFieldUnderCards' | 'sourceLeftZoneIdx'>;
const PROGRESS_KEYS = ['lastProcessedCards', 'lastProcessedCount', 'lastLookTrashedCards',
  'storedTargetCards', 'triggeringCardNum', 'triggeringKeyword', 'leftFieldUnderCards', 'sourceLeftZoneIdx'] as const;

type PeSource = Pick<PendingEffect, 'sourceCardNum' | 'effectId' | 'abilitySource'> & PeProgress;

/** 対話を再開するときの ctx の発動元。「このカード」が別カードを指す能力の途中なら、そのカードで再開する。 */
export function resumeSourceCtx(pe: PeSource): Pick<ExecCtx, 'sourceCardNum' | 'sourceEffectId' | 'abilitySource' | keyof PeProgress> {
  const a = pe.abilitySource;
  return {
    sourceCardNum: a?.asSource ? a.cardNum : pe.sourceCardNum,
    sourceEffectId: a?.asSource ? (a.effectId ?? pe.effectId) : pe.effectId,
    ...(a ? { abilitySource: a } : {}),
    ...Object.fromEntries(PROGRESS_KEYS.filter(k => pe[k] !== undefined).map(k => [k, pe[k]])),
  };
}

/** 次の対話へ持ち越す発動元と途中経過（⚠別カードの能力が終わっていれば消す＝必ず上書きする）。 */
export function abilitySourcePatch(result: ExecResult): { abilitySource?: AbilitySource }
  & Pick<PendingEffect, 'lastProcessedCards' | 'lastProcessedCount' | 'lastLookTrashedCards' | 'storedTargetCards'> {
  if (result.done) return { abilitySource: undefined };
  return {
    abilitySource: result.abilitySource,
    lastProcessedCards: result.lastProcessedCards, lastProcessedCount: result.lastProcessedCount,
    lastLookTrashedCards: result.lastLookTrashedCards,
    ...(result.storedTargetCards ? { storedTargetCards: result.storedTargetCards } : {}),
  };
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
