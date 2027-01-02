import type { BattleStateRow, CardData, PendingInteractionDef, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect, ChooseAction } from '../../../types/effects';
import { executeAction, getCardNum, leadChooseOf, type ExecCtx } from '../../../engine/effectExecutor';
import { effectProtectionCtxFields, effectProtectionMaterials } from '../controller/effectProtectionCtx';

/**
 * 🆕2026-12-05 §5.3 `O-581`（RULES `R-67`・公式FAQ `WX06-011`）＝**「以下のNつから選ぶ」のモードは使用宣言時に選ぶ**。
 *
 * 🔴旧＝スペルのモードを**解決時**に選ばせていた＝相手のカットイン（アーツで場が変わる）を見てからモードを変えられた／
 *   選んだモードが解決時に不発でも別のモードへ逃げられた。
 * ■ 使用時に選んだ id は `pending_spell.declared_modes` に載り、解決（`cutinPass`）で使用者の `declared_modes` へ移して
 *   効果の最初の `CHOOSE`（`execChoose`）がそれで固定する。
 * ⚠**選べる肢・数は解決時の `CHOOSE` と同じ関数で出す**（engine の `execChoose` をその場で走らせて提示を読む）＝
 *   別に書くと「宣言では選べたのに解決で id が無い」が割れる。
 * ⚠アーツは使った直後にその場で解決する（相手が応答する窓が無い）ので、宣言と解決のあいだに盤面が変わらない＝
 *   従来どおり解決時に選ぶ形のままで結果は同じ（RULES `R-67` に記載）。
 */

/** 効果の先頭のモード選択（コスト・注記だけの手順は読み飛ばす＝`WX15-034`・`WXK05-048`）。無ければ null。 */
export function modeChooseOf(effect: CardEffect | undefined): ChooseAction | null {
  return leadChooseOf(effect?.action);
}

/** スペルの解決で走る効果（`cutinPass` と同じ選び方＝最初の【起】）。 */
export function spellResolveEffect(cardNum: string, effectsMap: Map<string, CardEffect[]>): CardEffect | undefined {
  return (effectsMap.get(cardNum) ?? effectsMap.get(getCardNum(cardNum)) ?? []).find(e => e.effectType === 'ACTIVATED');
}

/**
 * 使用宣言で選ばせるモードの提示（解決時の `CHOOSE` と同じ形）。モード選択が無い・選ぶ余地が無いなら null。
 */
export function declareModeChoice(p: {
  cardNum: string;
  my: PlayerState; op: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  turnPhase: TurnPhase | null | undefined;
  isMyTurn: boolean;
  effectivePowers: Map<string, number>;
}): (PendingInteractionDef & { type: 'CHOOSE' }) | null {
  const ch = modeChooseOf(spellResolveEffect(p.cardNum, p.effectsMap));
  if (!ch) return null;
  const ctx: ExecCtx = {
    ownerState: { ...p.my, declared_modes: undefined }, otherState: p.op, cardMap: p.cardMap, logs: [],
    currentPhase: p.turnPhase ?? undefined, effectivePowers: p.effectivePowers, sourceCardNum: p.cardNum,
    effectsMap: p.effectsMap, isOwnerTurn: p.isMyTurn,
  };
  // 🆕2026-12-06＝解決時と同じ保護・耐性の材料を入れる（報告 `731eaa1a` の同型＝耐性を見ない ctx を洗った）。
  //   旧＝選べるモードの判定が「効果を受けない」シグニを対象に数えていた（対象がいないモードを選べた）。
  Object.assign(ctx, effectProtectionCtxFields(effectProtectionMaterials({
    ownerState: ctx.ownerState, otherState: p.op, isOwnerTurn: p.isMyTurn, cardMap: p.cardMap, effectsMap: p.effectsMap,
    turnPhase: p.turnPhase ?? 'MAIN', sourceCardNum: p.cardNum, effectType: 'ACTIVATED',
  })));
  const r = executeAction(ch, ctx);
  if (r.done || r.pending.type !== 'CHOOSE' || r.pending.namePool || r.pending.opponentResponds) return null;
  return r.pending as PendingInteractionDef & { type: 'CHOOSE' };
}

/** 宣言が提示どおりか（選べる肢だけ・数ちょうど／「まで」なら上限以下）。 */
export function declaredModesValid(choice: PendingInteractionDef & { type: 'CHOOSE' }, ids: readonly string[]): boolean {
  if (new Set(ids).size !== ids.length && !choice.allowRepeat) return false;
  if (!ids.every(id => choice.options.some(o => o.id === id && o.available))) return false;
  const upTo = !!(choice as { upTo?: boolean }).upTo;
  return upTo ? ids.length <= choice.count : ids.length === Math.min(choice.count, choice.options.filter(o => o.available).length);
}

/** 🆕2026-12-21 §5.3 `O-602`＝いまの対話が**使ったスペルの対象（モード）の宣言**か＝カットインの窓はまだ開かない（公式FAQ 06_02）。 */
export function isSpellTargetDeclaration(bs: Pick<BattleStateRow, 'pending_spell' | 'pending_effect'>): boolean {
  const pe = bs.pending_effect, ps = bs.pending_spell;
  return !!pe && !!ps && ps.kind !== 'piece' && pe.sourcePlayerId === ps.caster_id && pe.sourceCardNum === ps.card_num;
}
