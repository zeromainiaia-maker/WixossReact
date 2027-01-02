// 【起】のコストのうち、ボタンや支払いの窓がまだ文字にしていないものを補う（2026-12-26・`census:useplay`）。
// 🔴コストの種類ごとに各所で書き足していたため、書き忘れた種類のコストは「コストなし」と表示されたまま支払われていた（約60効果）。
//   ⇒ 呼び出し側は「自分で文字にしたキー」を渡し、残りはここが出す。表に無いキーがデータに現れたら golden が落ちる。
import type { EffectCost } from '../../../types/effects';
import { beatSigniCostCount } from '../../../engine/execUtils';
import { fmtDiscardFilterLabel, fmtHandDiscardSigniLabel } from './costs';
import { constraintNote, signiNoun } from '../ui/filterText';
import { deckTrashLabel } from './deckTrashCost';
import { fmtLrigDownCostLabel } from './lrigDownCost';

type Fmt = (c: EffectCost) => string | null;
const signi = signiNoun;
const card = (f?: Parameters<typeof fmtDiscardFilterLabel>[0]) => fmtDiscardFilterLabel(f) || 'カード';

export const COST_LABELS: Partial<Record<keyof EffectCost, Fmt>> = {
  energy: c => { const n = (c.energy ?? []).reduce((s, e) => s + e.count, 0); return n ? `エナ${n}` : null; },
  coin: c => `コイン${c.coin}`,
  exceed: c => `エクシード${c.exceed}`,
  down_self: () => 'ダウン',
  discard: c => `手札${c.discardFilter ? `の${card(c.discardFilter)}` : ''}${c.discard}枚捨て`,
  discardGroups: c => `手札${c.discardGroups!.map(g => `${card(g.filter)}${g.count}枚`).join('と')}捨て`,
  discardVariable: c => `手札の${card(c.discardVariable!.filter)}${c.discardVariable!.min}枚以上捨て`,
  discardUpTo: c => `手札${c.discardUpTo}枚まで捨て`,
  discardAll: () => '手札すべて捨て',
  discardSelfFromHand: () => '手札からこのカードを捨て',
  handDiscardSigni: c => `手札の${fmtHandDiscardSigniLabel(c.handDiscardSigni!)}シグニ${c.handDiscardSigni!.count}枚捨て${constraintNote(c.handDiscardSigni!.selectionConstraint)}`,
  handToEnergy: c => `手札の${card(c.handToEnergy!.filter)}${c.handToEnergy!.count}枚をエナへ`,
  handToUnderSelf: c => `手札の${card(c.handToUnderSelf!.filter)}${c.handToUnderSelf!.count}枚をこのシグニの下へ${constraintNote(c.handToUnderSelf!.selectionConstraint)}`,
  handBottomDeck: c => `手札${c.handBottomDeck}枚をデッキの一番下へ`,
  handExileSelf: () => '手札のこのカードを除外',
  energyTrash: c => `エナの${card(c.energyTrash!.filter)}${c.energyTrash!.count}枚${c.energyTrash!.atLeast ? '以上' : ''}トラッシュ${constraintNote(c.energyTrash!.selectionConstraint)}`,
  energyTrashGroups: c => `エナの${c.energyTrashGroups!.map(g => `${card(g.filter)}${g.count}枚`).join('と')}トラッシュ`,
  energyTrashAll: () => 'エナすべてトラッシュ',
  energyTrashColorAll: c => `エナの${c.energyTrashColorAll}すべてトラッシュ`,
  energyTrashSelf: () => 'エナのこのカードをトラッシュ',
  fieldTrash: c => `場の${c.fieldTrash!.excludeSelf ? '他の' : ''}${signi(c.fieldTrash!.filter)}${c.fieldTrash!.count}体${c.fieldTrash!.upToCount ? 'まで' : ''}トラッシュ`,
  fieldTrashGroups: c => `場の${c.fieldTrashGroups!.map(g => `${signi(g.filter)}${g.count}体`).join('と')}トラッシュ`,
  fieldTrashAll: () => '場のシグニすべてトラッシュ',
  fieldBanish: c => `場の${c.fieldBanish!.excludeSelf ? '他の' : ''}${signi(c.fieldBanish!.filter)}${c.fieldBanish!.count}体バニッシュ`,
  fieldDown: c => `場の${c.fieldDown!.excludeSelf ? '他の' : ''}${signi({ ...c.fieldDown!.filter, isUp: undefined })}${c.fieldDown!.count}体ダウン`,
  fieldToDeckTop: c => `場の${c.fieldToDeckTop!.excludeSelf ? '他の' : ''}${signi(c.fieldToDeckTop!.filter)}${c.fieldToDeckTop!.count}体をデッキの一番上へ`,
  fieldToLrigTrash: c => `場の${signi(c.fieldToLrigTrash!.filter)}${c.fieldToLrigTrash!.count}体をルリグトラッシュ`,
  lrigDown: c => fmtLrigDownCostLabel(c.lrigDown!),
  lrigDownVariable: c => (c.lrigDownVariable!.min > 0 ? `ルリグ${c.lrigDownVariable!.min}体以上ダウン` : 'ルリグを好きな数ダウン'),
  underSelfTrash: c => `このシグニの下の${card(c.underSelfTrash!.filter)}${c.underSelfTrash!.count}枚トラッシュ${constraintNote(c.underSelfTrash!.selectionConstraint)}`,
  underAnySigniTrash: c => `シグニの下の${card(c.underAnySigniTrash!.filter)}${c.underAnySigniTrash!.count}枚トラッシュ`,
  attachedOrUnderTrash: c => `付いているカード/下のカード${c.attachedOrUnderTrash!.count}枚トラッシュ`,
  charmTrash: c => `${c.charmTrashSelf ? 'このシグニの' : ''}チャーム${c.charmTrash}枚トラッシュ`,
  charmTrashVariable: c => (c.charmTrashVariable!.min > 0 ? `チャーム${c.charmTrashVariable!.min}枚以上トラッシュ` : 'チャームを好きな枚数トラッシュ'),
  acceTrash: c => `アクセ${c.acceTrash}枚トラッシュ`,
  chargeCounterRemove: c => `このシグニの【貯菌】${c.chargeCounterRemove}つ除去`,
  removeOppVirus: c => `相手の【ウィルス】${c.removeOppVirus}つ除去`,
  trapToHand: c => `【トラップ】${c.trapToHand}つを手札へ`,
  trashExile: c => (c.trashExile!.self ? 'トラッシュのこのカードを除外' : `トラッシュの${card(c.trashExile!.filter)}${c.trashExile!.count ?? 1}枚を除外${constraintNote(c.trashExile!.selectionConstraint)}`),
  trashToDeckBottom: c => `トラッシュの${card(c.trashToDeckBottom!.filter)}${c.trashToDeckBottom!.count}枚をデッキの一番下へ`,
  multiZoneExile: c => `${c.multiZoneExile!.zones.map(z => ({ hand: '手札', energy: 'エナ', trash: 'トラッシュ' } as Record<string, string>)[z] ?? z).join('・')}の${card(c.multiZoneExile!.filter)}を${c.multiZoneExile!.count}枚ずつ除外`,
  beat_signi: c => {
    const s = typeof c.beat_signi === 'object' ? c.beat_signi as { includeSelf?: boolean; excludeSelf?: boolean; otherCount?: number; selfEligible?: boolean } : null;
    if (s?.includeSelf) return `このシグニ${s.otherCount ? `と他のシグニ${s.otherCount}体` : ''}を【ビート】に`;
    return `${s?.excludeSelf ? '同じ名前ではない' : s?.selfEligible ? '' : '他の'}シグニ${beatSigniCostCount(c.beat_signi)}体を【ビート】に`;
  },
  beat_signi_from_trash: c => `トラッシュの${card(c.beat_signi_from_trash!.filter)}${c.beat_signi_from_trash!.count}枚を【ビート】に`,
  lifeTrash: c => `ライフクロス${c.lifeTrash}枚トラッシュ`,
  life_crash: c => `ライフクロス${c.life_crash}枚クラッシュ`,
  lifeToHand: c => `ライフクロス${c.lifeToHand}枚を手札へ`,
  deckTrash: c => deckTrashLabel(c),
  trashArtsFromLrigDeck: c => `ルリグデッキの${c.trashArtsFromLrigDeck!.color ? `${c.trashArtsFromLrigDeck!.color}の` : ''}アーツ${c.trashArtsFromLrigDeck!.count}枚をルリグトラッシュ`,
  exileLrigFromLrigDeck: c => `ルリグデッキの${c.exileLrigFromLrigDeck!.story ? `＜${c.exileLrigFromLrigDeck!.story}＞` : ''}ルリグ${c.exileLrigFromLrigDeck!.count}枚を除外`,
  collab: c => `コラボ${c.collab}`,
  selfPowerDown: c => `このシグニのパワー－${c.selfPowerDown}`,
  trash_self: () => 'このシグニをトラッシュ',
  trash_key: () => 'このキーをルリグトラッシュ',
  bounceSelf: () => 'このシグニを手札へ',
  fieldExileSelf: () => 'このシグニを除外',
  selfToDeckBottom: () => 'このシグニをデッキの一番下へ',
};
/** 支払いの種類ではないキー（他のキーの但し書き・使うときの追加と軽減＝別の画面が扱う）。 */
export const NON_PAYMENT_COST_KEYS: ReadonlySet<string> = new Set(['none', 'discardFilter', 'exceedColors', 'exceedThisLrigOnly', 'charmTrashSelf', 'deckTrashFromBottom', 'colorlessPayableCenterColors', 'colorlessPayableColors', 'nonColorlessPayOnly', 'costSubstitute',
  'useTimeCost', 'betOptions', 'costReplacement', 'costScaling', 'additionalUseCost', 'encoreCost', 'conditionalEnergyReduction', 'optionalDiscardCost', 'boostCost']);

/** `shown`（呼び出し側が自分で文字にしたキー）以外のコストの文字。 */
export function restCostLabels(cost: EffectCost | undefined, shown: readonly (keyof EffectCost)[]): string[] {
  if (!cost) return [];
  return (Object.keys(cost) as (keyof EffectCost)[]).filter(k => cost[k] && !shown.includes(k)).map(k => COST_LABELS[k]?.(cost)).filter((x): x is string => !!x);
}
