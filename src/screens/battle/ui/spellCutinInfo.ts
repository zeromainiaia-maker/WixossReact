/**
 * 🆕2026-01-03（ユーザー報告）＝**カットインの窓に出す「相手が何をしようとしているか」**。
 * 🔴旧＝カード名と使用タイミングだけ＝使用時に宣言したモード・対象（`O-581`・`O-602`）が見えず、
 *   打ち消すかどうかを決められなかった。
 * React 非依存の純関数＝golden から直接呼べる。宣言した対象は公開領域のカードだけ（`isPublicPick`）＝名前を出してよい。
 */
import type { CardData, PendingSpell, PlayerState } from '../../../types';
import type { CardEffect, ChooseAction, StubAction } from '../../../types/effects';
import { cardOf } from '../../../engine/effectExecutor';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { modeChooseOf, spellResolveEffect } from './declaredModes';
import { abilityTextOf, choiceTextOf } from './effectSourceInfo';

export interface SpellCutinInfo {
  /** カードの効果の文面（ライフバーストは含めない）。 */
  effectText: string;
  /** 宣言したモードの文と、そのモードの対象。モードを選ばないスペルは空。 */
  modes: { text: string; targets: string[] }[];
  /** モードに属さない、使用時に宣言した対象。 */
  targets: string[];
  /** ベットしたコインの枚数（していなければ 0）。 */
  betCoins: number;
}

/** 対象の表示（見ている人から見た持ち主つき）。 */
function targetLabel(num: string, viewer: PlayerState, cardMap: Map<string, CardData>): string {
  const f = viewer.field;
  const mine = fieldSigniStacks(viewer).some(s => s?.includes(num))
    || [f.lrig, f.assist_lrig_l, f.assist_lrig_r, viewer.trash, viewer.energy, viewer.lrig_trash].some(z => z?.includes(num));
  return `${mine ? 'あなた' : '相手'}の《${cardOf(cardMap, num)?.CardName ?? num}》`;
}

export function spellCutinInfo(p: {
  spell: PendingSpell; caster: PlayerState; viewer: PlayerState;
  cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]>;
}): SpellCutinInfo {
  const { spell, caster, viewer, cardMap, effectsMap } = p;
  const effectText = abilityTextOf(cardOf(cardMap, spell.card_num), undefined);
  // ピースの窓は宣言を持たない＝使用者の state に残った別のスペルの宣言を読まない。
  if (spell.kind === 'piece') return { effectText, modes: [], targets: [], betCoins: 0 };
  const eff = spellResolveEffect(spell.card_num, effectsMap);
  // 使用コストで選ぶ数が決まるスペル（`WX16-048`）のモードは、カード側ではなく使用者の state に載る（`cutinPass` と同じ優先順）。
  const choose = modeChooseOf(eff)
    ?? (eff?.action.type === 'STUB' ? (eff.action as StubAction & { extraCostChoose?: ChooseAction }).extraCostChoose : undefined);
  const names = (nums: string[] | undefined) => (nums ?? []).map(n => targetLabel(n, viewer, cardMap));
  const modes = (spell.declared_modes ?? caster.declared_modes ?? [])
    .flatMap(id => choose?.choices.find(c => c.choiceId === id) ?? [])
    .map((c, i) => ({
      text: choiceTextOf(c, { cardNum: spell.card_num, effectId: eff?.effectId }, choose!.choices.length, cardMap).trim(),
      targets: names(caster.declared_mode_targets?.[String(i)]),
    }));
  return {
    effectText, modes,
    targets: names(caster.declared_spell_targets?.flatMap(a => a.picks)),
    betCoins: !spell.effect_use && caster.is_betting_this_effect ? caster.bet_coins_paid ?? 0 : 0,
  };
}
