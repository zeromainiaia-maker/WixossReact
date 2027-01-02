import { usedCount } from '../../../engine/usageKey';
import { perCardLossOf, perCardRemoved, survivingEffects } from '../../../engine/abilityStamps';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import type { CardData, PlayerState, TurnPhase } from '../../../types';
import type { AttachAcceAction, CardEffect, EffectTiming, StubAction } from '../../../types/effects';
import { evalUseCondition } from '../../../engine/effectExecutor';
import { isTrashImmuneByOpponent, matchesFilter } from '../../../engine/execUtils';
import { checkActiveCondition, collectMultiAcceLimits, signiActivateBlockedByOpponent } from '../../../engine/effectEngine';
import { isSigniCard } from '../../../utils/cardType';
import { acceCardsAt } from '../../../utils/acce';
import type { EnergyPayEntry } from '../cost/energyPaySource';
import { canOfferHandActivate } from '../cost/handActivateCost';
import { canOfferTrashActivate } from '../cost/trashActivateCost';
import { applyActivateCostZero } from '../cost/activateCostZero';
import { acAll, condAll } from '../../../engine/effectConditions';

/**
 * 🆕**場以外の【起】の提示判定**（§5.7 `S-7`・2026-09-17）＝トラッシュ／エナゾーン／手札にあるカードの【起】を
 * **いま使えるか**を決める1本。人間のカードアクション（`getMyTrashCardActions`／`getMyEnergyCardActions`／
 * `getMyHandCardActions`）と CPU（`cpuOffFieldActivate.ts`）が**同じ関数**を呼ぶ（§5.6.3＝可否の判定を写経しない）。
 *
 * ■ 窓
 *   - どのゾーンも＝自分のターンの MAIN（《メインフェイズアイコン》）と ATTACK_ARTS（《アタックフェイズアイコン》）、
 *     **相手ターンの相手のアーツステップ `ATTACK_ARTS_OP`**（タイミング照合は ATTACK_ARTS）。
 *   🆕2026-09-26（ルール＝ユーザー確認「使用タイミングにアタックフェイズがあるものは、相手ターンの相手アーツステップで起動できる」）＝
 *     旧はトラッシュ／エナを自分のターンだけにしていた（手札だけが相手のアーツステップを開いていた）。
 */
export type OffFieldZone = 'trash' | 'energy' | 'hand';

/**
 * 🆕**エナゾーンにある「このカード」を【アクセ】にする【起】**（2026-09-22・§5.7 `S-33`・バグ報告 `a4d1cc1b`）。
 * 🔴**`energyActivated` が立っていない**（live 28効果・《コードイート　マヨ／ケチャ》ほか）＝旧はこのゲートに1件も出ず、
 *   人間は `BattleScreen` の専用ボタンでだけ使え、**CPU は一度も使わなかった**。
 * ⚠「エナから**選んで**」（`fromEnergy`）・手札・ルリグデッキからの形はここに入れない＝効果元は別のカード。
 */
export function isEnergyAcceActivated(eff: CardEffect): boolean {
  if (eff.effectType !== 'ACTIVATED' || eff.action?.type !== 'ATTACH_ACCE') return false;
  const a = eff.action as AttachAcceAction;
  return !a.fromHand && !a.fromEnergy && !a.fromLrigDeck && !a.targetsLastProcessed
    && a.sourceOwner !== 'opponent' && a.targetSigniOwner !== 'opponent';
}

/** 🆕【アクセ】を付けられる自分のシグニ（engine の `canAttachAcceToHost` と同じ上限＝`collectMultiAcceLimits`）。 */
function acceHosts(
  eff: CardEffect, my: PlayerState, op: PlayerState, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
): string[] {
  const filter = (eff.action as AttachAcceAction).targetFilter;
  const limits = collectMultiAcceLimits(my, effectsMap, cardMap, op, true);
  // 🆕§5.3 `O-540`＝チアゾーンのシグニも付け先（添字3）。engine の候補（`fieldSigniStacks`）と同じ集合。
  return fieldSigniStacks(my).flatMap((stack, zi) => {
    const top = stack?.at(-1);
    if (!top || (filter && !matchesFilter(cardMap.get(top), filter))) return [];
    return acceCardsAt(my.field, zi).length < (limits.get(top) ?? 1) ? [top] : [];
  });
}

/** 「**このシグニに**アクセするための、エナゾーンにあるシグニの【起】能力の使用コストは《緑×1》減る」（`WX16-044`）を持つ場のシグニ。 */
export function acceCostReducers(my: PlayerState, effectsMap: Map<string, CardEffect[]>): string[] {
  return fieldSigniStacks(my).map(s => s?.at(-1)).filter((n): n is string => !!n && !perCardLossOf(my, n)
    && (effectsMap.get(n) ?? []).some(e => e.effectType === 'CONTINUOUS' && e.action.type === 'STUB' && (e.action as StubAction).id === 'ACCE_COST_REDUCTION'));
}

export const hasGreenCost = (eff: CardEffect): boolean => !!eff.cost?.energy?.some(c => c.color === '緑' && c.count > 0);

/**
 * エナゾーンの【アクセ】の【起】を、付け先ごとのコストに分ける（付け先が無ければ空＝コストだけ払って何も起きないので出さない）。
 * 🔴2026-12-28＝軽減は「このシグニにアクセする」ときだけ（公式FAQ `WX16-044`）。旧＝《ダイフク》が場にいるだけで、
 *   ほかのシグニに付けるときも安かった。払う前に付け先が決まるので、`_hostNums` に控える。
 */
export function energyAcceVariants(
  eff: CardEffect, my: PlayerState, op: PlayerState, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
): CardEffect[] {
  const hosts = acceHosts(eff, my, op, cardMap, effectsMap);
  if (hosts.length === 0) return [];
  const reducers = acceCostReducers(my, effectsMap).filter(n => hosts.includes(n));
  if (reducers.length === 0 || !hasGreenCost(eff)) return [eff];
  const rest = hosts.filter(n => !reducers.includes(n));
  const at = eff.cost!.energy!.findIndex(c => c.color === '緑' && c.count > 0);
  const energy = eff.cost!.energy!.map((c, i) => (i === at ? { ...c, count: c.count - 1 } : c));
  const to = (e: CardEffect, _hostNums: string[]): CardEffect => ({ ...e, action: { ...(e.action as AttachAcceAction), _hostNums } });
  return [to({ ...eff, cost: { ...eff.cost, energy } }, reducers), ...(rest.length > 0 ? [to(eff, rest)] : [])];
}

/** そのゾーンの【起】を使う窓のタイミング（窓でなければ null）。 */
export function offFieldActivateTiming(_zone: OffFieldZone, turnPhase: TurnPhase | string | null | undefined, isMyTurn: boolean): EffectTiming | null {
  if (turnPhase === 'MAIN' || turnPhase === 'ATTACK_ARTS') return isMyTurn ? turnPhase : null;
  return turnPhase === 'ATTACK_ARTS_OP' && !isMyTurn ? 'ATTACK_ARTS' : null;
}

/**
 * `cardNum`（そのゾーンにある instance ID）の【起】のうち、**いま使えるもの**。
 * ⚠エナの色充足は見ない（枚数まで）＝色は支払いモーダル／CPU の `selectEnergyIndicesForCost` が権威関数で決める。
 */
export function listOffFieldActivatableEffects(p: {
  zone: OffFieldZone;
  cardNum: string;
  my: PlayerState;
  op: PlayerState;
  turnPhase: TurnPhase | string | null | undefined;
  isMyTurn: boolean;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  effectivePowers?: Map<string, number>;
  /** `buildEnergyPayPool(my, ...)`（トラッシュ／エナの在庫判定）。省略時はエナゾーンだけ。 */
  energyPool?: readonly EnergyPayEntry[];
}): CardEffect[] {
  const { zone, cardNum, my, op, cardMap, effectsMap } = p;
  const timing = offFieldActivateTiming(zone, p.turnPhase, p.isMyTurn);
  if (!timing) return [];
  // 🔴2026-12-28＝【起】の封じ。旧＝場以外の【起】だけ見ていなかった（《キングゲーム》は「すべての領域にあるシグニの【起】」）。
  const blocked = my.blocked_actions ?? [];
  if (blocked.includes('USE_ACT')) return [];
  if (isSigniCard(cardMap.get(cardNum)) && (blocked.includes('USE_SIGNI_ACT') || signiActivateBlockedByOpponent(my, op, p.isMyTurn, effectsMap, cardMap))) return [];
  if (zone !== 'hand') {
    // §6.4 O-17＝領域を跨いだ能力喪失はトラッシュ／エナのカードにも `abilities_removed` を積む。
    // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っていても、失った後に得た能力は残す。（下の走査が `survivingEffects` で絞る）
    // §6.4 O-10＝「対戦相手のトラッシュ…にあるカードは能力を失い」（`WX12-023`）。
    if (zone === 'trash' && isTrashImmuneByOpponent(op, cardMap, effectsMap)) return [];
  }
  const out: CardEffect[] = [];
  for (const eff of (zone === 'hand' ? effectsMap.get(cardNum) ?? [] : survivingEffects(perCardRemoved(my), cardNum, effectsMap.get(cardNum) ?? []))) {
    if (eff.effectType !== 'ACTIVATED') continue;
    const energyAcce = zone === 'energy' && isEnergyAcceActivated(eff);
    if (zone === 'trash' ? !eff.trashActivated : zone === 'energy' ? !(eff.energyActivated || energyAcce) : !eff.handActivated) continue;
    // `costUnparsed`＝原文のコストを表現できなかった印。提示すると踏み倒しになる（§6.4 O-11）。
    if (eff.costUnparsed) continue;
    if (!eff.timing?.includes(timing)) continue;
    // 回数制限は場のシグニ【起】（`signiActivateGate`）と同じ形で見る。
    // 🔴2026-09-17 までは `actions_done` に effectId があるだけで弾いていた＝**回数制限の無い【起】も1ターン1回**になり、
    //   トラッシュに同名が2枚あっても2枚目を使えなかった（`WX22-Re17-E2` ほか。場以外の【起】49効果の原文に《ターン１回》は無い）。
    if (eff.usageLimit === 'once_per_turn' && usedCount(my.actions_done, eff) > 0) continue;
    if (eff.usageLimit === 'twice_per_turn' && usedCount(my.actions_done, eff) >= 2) continue;
    if (eff.usageLimit === 'once_per_game' && usedCount(my.game_actions_done, eff) > 0) continue;
    // 🔴2026-12-29＝「【起】英知＝４」（`WX19-041`）の条件。旧＝見ておらず、合計が合わなくてもトラッシュから場に出せた。
    if (acAll(eff) && !checkActiveCondition(acAll(eff)!, my, op, p.isMyTurn, cardMap, cardNum, p.effectivePowers, undefined, p.turnPhase as TurnPhase)) continue;
    if (condAll(eff) && !evalUseCondition(condAll(eff)!, my, op, cardMap, cardNum, p.turnPhase as TurnPhase, p.effectivePowers)) continue;
    if (zone === 'hand') {
      // 払えるコストの形（エナ・自分を捨てる・相手のウィルス・場のシグニのトラッシュ）と、ウィルス／場のシグニの在庫。
      // 🔴2026-09-17 まで判定が無く `WX18-036-E3` が場のシグニを払わず撃てた（§5.3 `O-533` で支払いを実装）。
      if (!canOfferHandActivate(eff, my, op, cardMap)) continue;
    } else if (energyAcce) {
      // 🔴2026-12-28＝アクセにするこのカード自身は支払いに使えない（支払い画面・CPU の選び方と同じ）。旧＝数えていて、払えないのに押せた。
      const rest = { ...my, energy: my.energy.filter(n => n !== cardNum) };
      out.push(...energyAcceVariants(eff, my, op, cardMap, effectsMap).filter(v => canOfferTrashActivate(v, rest, op, cardMap, p.energyPool?.filter(e => e.cardNum !== cardNum))));
      continue;
    // 🆕§5.6 `C-0`＝《黒×0》（`ACTIVATE_COST_ZERO_BLACK`）を**提示ゲートにも効かせる**。
    //   🔴旧はここが満額のエナ枚数を要求しており、**ウムル＝フィーラの【出】を撃ってもトラッシュ【起】が安くならなかった**
    //     （`activateCostZero.ts` の冒頭に実測）。
    } else if (!canOfferTrashActivate(applyActivateCostZero(eff, my, cardNum), my, op, cardMap, p.energyPool)) continue;
    out.push(eff);
  }
  return out;
}
