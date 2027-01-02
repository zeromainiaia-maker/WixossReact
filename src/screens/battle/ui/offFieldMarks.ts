import type { CardData, PlayerState } from '../../../types';
import type { CardEffect, StubAction } from '../../../types/effects';
import { collectContinuousLossOutsideSigni, signiActivateBlockedByOpponent } from '../../../engine/effectEngine';
import { grantSurvives, perCardLossOf } from '../../../engine/abilityStamps';
import { allZoneTrapGrantOf, isTrashImmuneByOpponent, matchesFilter } from '../../../engine/execUtils';
import { cardClassMatches } from '../../../engine/cardClasses';
import { refreshDeckLevels } from '../../../engine/deckLevels';
import { isSigniCard } from '../../../utils/cardType';
import { activateCostZeroApplies } from '../cost/activateCostZero';
import { acceCostReducers, hasGreenCost, isEnergyAcceActivated } from '../gate/offFieldActivateGate';
import type { AbilityMark } from './fieldMarks';

/** 「能力消去」「能力取得」以外の印（文字と、押さえたときの説明）。 */
export interface OffFieldLabel { text: string; title: string; tone: 'change' | 'block' | 'cost' }

const COLORS = ['白', '赤', '青', '緑', '黒'];
const colorsOf = (color: string | undefined): string => COLORS.filter(c => color?.includes(c)).join('');
const classOf = (cls: string | undefined): string => (cls && cls !== '-' ? cls : '');

/**
 * 🆕2026-12-28（ユーザー要望）＝**エナゾーン・トラッシュ・ルリグトラッシュのカードに掛かっている効果の印**（掛かっているカードだけ）。
 * - 能力取得＝【マルチエナ】／《黒×0》になる【起】（`WD08-001`）／すべての領域への【ライフバースト】《トラップアイコン》
 * - 能力消去＝能力を失っている（`SPDi47-01`・`WX24-P4-013`・`WXEX2-03`・`WX12-023`・`WXK10-008`）／【マルチエナ】を失っている（`WXK03-002` ほか）
 * - 起動不可＝シグニの【起】を使えない（`WXEX2-54`）／コスト減＝アクセの【起】が安くなる付け先がある（`WX16-044`）
 * - 色・クラス・レベル＝印刷と違うとき。「可」は、持ち主の効果が読むときだけそのレベルとして扱ってよいもの（`WXDi-P05-004` ほか）。
 * 🔑値は盤面のカード表（`cardMap`）と engine の判定から読む＝カード番号では決めない。
 * ⚠「効果を受けない」「移動しない」などの守りと、カード自身が持つレベルの読み替え（`WX17-059` ほか）は出さない。
 */
export function collectOffFieldMarks(
  owner: PlayerState, other: PlayerState, ownerTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, baseEffectsMap: Map<string, CardEffect[]>,
): Record<string, AbilityMark> {
  const out: Record<string, AbilityMark> = {};
  if (owner.energy.length + owner.trash.length + owner.lrig_trash.length === 0) return out;
  const trashLost = isTrashImmuneByOpponent(other, cardMap, effectsMap);
  const contLost = new Set(collectContinuousLossOutsideSigni(owner, other, ownerTurn, baseEffectsMap, cardMap).trash);
  const trap = allZoneTrapGrantOf(owner, effectsMap);
  const activateBlocked = signiActivateBlockedByOpponent(owner, other, ownerTurn, effectsMap, cardMap);
  const acceReduced = acceCostReducers(owner, effectsMap).length > 0;
  const levels = levelMapFor(owner, other, ownerTurn, cardMap, effectsMap);

  const visit = (num: string, zone: 'energy' | 'trash' | 'lrig_trash') => {
    const card = cardMap.get(num);
    if (!card) return;
    const energyLost = zone === 'energy' && !!owner.energy_colorless_ability_loss_this_turn;
    const wide = energyLost || (zone !== 'energy' && trashLost) || (zone === 'trash' && contLost.has(num));   // いま続いている喪失
    const loss = perCardLossOf(owner, num);
    const lostAll = wide || !!loss;
    const burstAt = card.gainedLifeBurstAt, effs = effectsMap.get(num) ?? [];
    const gained = !wide && (card.multiEna === true
      || (zone === 'trash' && !loss && activateCostZeroApplies(owner, num))
      || (burstAt !== undefined && grantSurvives(loss, burstAt))
      || (!!trap && !loss && !effs.some(e => e.effectType === 'TRAP_ICON') && (!trap.trapGrantFilter || matchesFilter(card, trap.trapGrantFilter))));

    const labels: OffFieldLabel[] = [];
    if (activateBlocked && !lostAll && isSigniCard(card) && effs.some(e => e.effectType === 'ACTIVATED')) {
      labels.push({ text: '起動不可', title: 'シグニの【起】能力を使用できない', tone: 'block' });
    }
    if (acceReduced && zone === 'energy' && !lostAll && effs.some(e => isEnergyAcceActivated(e) && hasGreenCost(e))) {
      labels.push({ text: 'コスト減', title: '付け先によって、アクセの使用コストが《緑×1》減る', tone: 'cost' });
    }
    // 印刷のカード＝番号だけの行（別のカードになっているときは、変わった後のカード）。
    const printed = cardMap.get(card.CardNum);
    if (printed) {
      const color = energyLost ? '' : colorsOf(card.Color), was = colorsOf(printed.Color);
      if (color !== was) labels.push({ text: color === '' ? '色なし' : color.length === COLORS.length ? '全色' : `色：${color}`, title: `色が変わっている（元：${was || '無色'}）`, tone: 'change' });
      const cls = classOf(card.CardClass), wasCls = classOf(printed.CardClass);
      if (cls !== wasCls) labels.push({ text: cls ? `クラス：${cls}` : 'クラスなし', title: `クラスが変わっている（元：${wasCls || 'なし'}）`, tone: 'change' });
      if (card.Level !== printed.Level) labels.push({ text: `Lv${card.Level}`, title: `レベルが変わっている（元：${printed.Level}）`, tone: 'change' });
    }
    const alias = [...(levels.get(num)?.levelAliases ?? [])].sort((a, b) => a - b);
    if (alias.length > 0) {
      const text = alias.length === 1 ? `Lv${alias[0]}可` : `Lv${alias[0]}〜${alias.at(-1)}可`;
      labels.push({ text, title: 'あなたの能力や効果では、このレベルとして扱ってもよい', tone: 'change' });
    }
    const lost = lostAll || card.multiEna === false;
    if (lost || gained || labels.length > 0) out[num] = { lost, gained, keywords: [], labels };
  };
  for (const n of owner.energy) visit(n, 'energy');
  for (const n of owner.trash) visit(n, 'trash');
  for (const n of owner.lrig_trash) visit(n, 'lrig_trash');
  return out;
}

/** 「レベルNとして扱ってもよい」まで載せたカード表（読んでよいのは持ち主の効果だけ＝画面のカード表には載っていない）。 */
function levelMapFor(
  owner: PlayerState, other: PlayerState, ownerTurn: boolean, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
): Map<string, CardData> {
  // `WX26-P2-019`＝「あなたの＜宇宙＞のシグニの能力や効果が読むとき」だけ＝そのクラスのシグニを読み手に立てる。
  const lrig = owner.field.lrig.at(-1);
  const story = lrig && (effectsMap.get(lrig) ?? []).map(e => (e.action as StubAction).classEffectLevelAs?.story).find(Boolean);
  const reader = story ? [...owner.energy, ...owner.trash].find(n => isSigniCard(cardMap.get(n)) && cardClassMatches(cardMap.get(n)?.CardClass, story)) : undefined;
  return refreshDeckLevels({ ownerState: owner, otherState: other, cardMap, effectsMap, isOwnerTurn: ownerTurn, sourceCardNum: reader }).cardMap;
}
