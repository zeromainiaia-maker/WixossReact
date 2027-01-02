import { usedCount } from '../../../engine/usageKey';
import type { CardData, PlayerState } from '../../../types';
import { isCoinAbility } from '../../../engine/coinAbilityNegation';
import type { CardEffect, StubAction } from '../../../types/effects';
import { collectLrigGrantedEffects, isKizunaActive } from '../../../engine/effectEngine';
import { analyzeBeatSigniCost, beatSigniCostCount, evalUseCondition, getCardNum, cardOf, isHandGainBlockedForCost } from '../../../engine/effectExecutor';
import { isTrashImmuneByOpponent } from '../../../engine/execUtils';
import { lrigStoreEffects } from '../../../engine/grantedStore';
import { collectCenterLrigActivatedEffects, keyActivatedTimingMatchesPhase } from '../battleUtils';
import { fieldTrashSelectableZones } from './fieldLimit';
import { exileLrigFromLrigDeckCandidates, trashArtsFromLrigDeckCandidates } from '../cost/artsTrashCost';
import { canPayFieldDownCost } from '../cost/fieldDownCost';
import { canPayTrapToHandCost } from '../cost/trapToHandCost';
import { discardGroupsAffordable, lrigDiscardGroups, trashExileAffordable } from '../cost/costs';
import { deckTrashAffordable } from '../cost/deckTrashCost';
import { isImmovableArtsFromLrigDeck } from '../../../engine/execUtils';
import { charmTrashAffordable, exceedColorsSatisfied, exceedPoolOf, removeOppVirusAffordable } from '../cost/costs';
import { blockedByNoEmptySigniZone } from './emptyZoneGate';
import { payLrigDownCost, payLrigDownSelfCost } from '../cost/lrigDownCost';
import { condAll } from '../../../engine/effectConditions';

/**
 * センタールリグの【起】が**いま撃てるか**（提示の可否）を1か所で判定する純関数（§8／§6.4 `O-1` (c)）。
 *
 * ⚠**必ず人間のボタン生成と CPU の候補フィルタの両方から同じ関数を呼ぶこと**
 * （`signiActivateGate.ts` / `artsUseGate.ts` と同じ規律）。
 *
 * ⚠**収集源は3つある**（＝「撃てるか」の軸は共通だが「どこから集めるか」が違う）。
 * それぞれ専用の list 関数を用意してあり、**可否判定はどれも `canActivateLrigEffect` 1本**を通る：
 *   ①センタールリグ本来の【起】＝`listActivatableLrigEffects`
 *   ②付与された【起】（`GRANT_LRIG_ABILITY`）＝`listActivatableGrantedLrigEffects`
 *   ③ルリグトラッシュからの継承（`INHERIT_LRIG_TRASH_ABILITIES`）＝`listActivatableInheritedLrigEffects`
 * 🆕**②③も 2026-08-18（§6.4 O-1 (f)）でこの funnel へ寄せた**＝従来は BattleScreen 側に
 * **手書きの部分再実装**が2本あり、①と軸が食い違っていた（②はコイン／エクシード／`lrigDown`／
 * 【絆起】／【歌のカケラ】を見ておらず、③は**何も見ていなかった**＝コスト踏み倒しで撃てた）。
 *
 * 🔴**統合で塞いだ穴（続き552c）**＝従来 MAIN 窓と ATTACK_ARTS 窓でゲートの軸が食い違っていた。
 *   ①**MAIN 窓は `condition`（使用条件）を1度も見ていなかった**（付与【起】側だけが見ていた）
 *   ②**ATTACK_ARTS 窓は【絆起】・【歌のカケラ】・`lrigDown` の支払い可否を見ていなかった**
 *   ③**どちらの窓も《コインアイコン》の所持枚数を見ていなかった**（実行側もコインを減らしていなかった＝
 *     `performLrigActivated` 側で是正済み）。
 */
export interface LrigActivateGateInput {
  /** 【起】を撃つ側。 */
  my: PlayerState;
  /** その対戦相手。 */
  op: PlayerState;
  /** `'MAIN'`＝メインフェイズの【起】／`'ATTACK_ARTS'`＝《アタックフェイズアイコン》付き【起】。 */
  phase: 'MAIN' | 'ATTACK_ARTS';
  effectsMap: Map<string, CardEffect[]>;
  cardMap: Map<string, CardData>;
  /** `calcContinuousBlockedActions(my, ...).forSelf`。 */
  blockedSelf: Set<string>;
  effectivePowers?: Map<string, number>;
}

/**
 * 🆕**コイン技の実効コイン数**（2026-09-06・§5.3 `O-259` 第10バッチ・`SPK06-01-E1`）＝
 * 「あなたが次に使用するコイン技の使用コストは《コイン×1》減る」を差し引いた枚数。
 *
 * ⚠**提示ゲート（`canActivateLrigEffect`）と支払い（`performLrigActivated`）が同じこの関数を通す**＝
 *   写経すると「提示は安いのに請求は満額」の片肺になる（§4.2 の3地点セット）。
 * ⚠**0未満にはしない**。
 */
export function effectiveCoinCost(eff: CardEffect, my: PlayerState): number {
  // ⚠**「コイン技」の判定は `isCoinAbility` 1本**（2026-09-12・§5.3 `O-333`）＝
  //   同じ定義を3箇所に写経していた（ここ／`gameUseAllowance`／台帳の記録）。
  const base = isCoinAbility(eff) ? (eff.cost?.coin ?? 0) : 0;
  if (base === 0) return 0;
  return Math.max(0, base - (my.next_coin_ability_cost_reduction ?? 0));
}

/**
 * 🆕**《ゲーム１回》の許容回数**（2026-09-06・§5.3 `O-259` 第10バッチ）＝既定 1。
 * 「このゲームの間、あなたの＜レイラ＞が持つ**コイン技**の《ゲーム１回》を《ゲーム２回》にする」
 * （`SPK06-01-E1`）が立っているあいだ、**コイン技に限り** 2 になる。
 *
 * ⚠**コイン技＝`cost.coin` を持つ能力**（原文の「コイン技」の定義）＝コインを払わない【起】は増えない。
 * ⚠**発生源のルリグのクラス**（`CardClass`）で絞る＝全ルリグに広げると過剰実行。
 */
export function gameUseAllowance(
  eff: CardEffect, my: PlayerState, sourceCardNum: string, cardMap: Map<string, CardData>,
): number {
  const stories = my.coin_ability_extra_game_uses ?? [];
  if (stories.length === 0) return 1;
  if (!isCoinAbility(eff)) return 1;   // ⚠判定は `isCoinAbility` 1本（§5.3 `O-333`）
  const cls = cardOf(cardMap, sourceCardNum)?.CardClass ?? '';
  return stories.some(st => cls.includes(st)) ? 2 : 1;
}

/** ルリグデッキ除外コスト（`exileLrigFromLrigDeck`）を払えるか（§6.4 O-11・`PR-469`）。 */
function canPayExileLrigFromLrigDeck(eff: CardEffect, my: PlayerState, cardMap: Map<string, CardData>): boolean {
  const c = eff.cost?.exileLrigFromLrigDeck;
  if (!c) return true;
  return exileLrigFromLrigDeckCandidates(my, c, cardMap).length >= c.count;
}

/**
 * エクシードコストとして**ルリグトラッシュへ送れる枚数**（センター＋アシストの「一番上を残した」下札）。
 *
 * ⚠**提示側にこの検算が無いと、足りないのに撃てて実質コストが軽くなる**＝
 * `performLrigActivated` の支払いは `Math.min(remaining, stack.length - 1)` で**払える分だけ**払うので、
 * 不足を検出せずに素通りする（続き552c に発見）。
 */
export function exceedPayableCount(my: PlayerState, thisLrigOnly = false): number {
  if (thisLrigOnly) return exceedPoolOf(my, true).length;
  const under = (stack: readonly string[] | undefined) => Math.max(0, (stack?.length ?? 0) - 1);
  return under(my.field.lrig) + under(my.field.assist_lrig_l) + under(my.field.assist_lrig_r);
}

/**
 * ルリグの【起】が**いま撃てるか**（1効果ぶん）。センター本来／付与／継承のどれでも同じ軸で見る。
 * `sourceCardNum` は使用条件の評価に渡す発生源（＝センタールリグ）。
 */
export function canActivateLrigEffect(
  eff: CardEffect, p: LrigActivateGateInput, sourceCardNum: string,
): boolean {
  const { my, op, phase, cardMap } = p;
  const isActionBlocked = (id: string) =>
    (my.blocked_actions?.some(a => a === id) ?? false) || p.blockedSelf.has(id);
  // 「対戦相手はルリグの【起】能力を使用できない」（`USE_LRIG_ACT`）＋全【起】封じ（`USE_ACT`）。
  if (isActionBlocked('USE_ACT') || (isActionBlocked('USE_LRIG_ACT') && !isPlayerGrantedEffect(my, eff))) return false;
  // 【絆起】は発生源カード名との絆を獲得していなければ発動できない。
  if (eff.kizunaIcon && !isKizunaActive(my, sourceCardNum, cardMap)) return false;
  // 🔴`costUnparsed`＝原文のコストを表現できなかった印。提示すると踏み倒しになる（§6.4 O-11）。
  if (eff.costUnparsed) return false;
  if (!canPayExileLrigFromLrigDeck(eff, my, cardMap)) return false;
  if (eff.usageLimit === 'once_per_turn' && usedCount(my.actions_done, eff) > 0) return false;
  if (eff.usageLimit === 'twice_per_turn' && usedCount(my.actions_done, eff) >= 2) return false;
  // 🆕§5.3 `O-259` 第10バッチ＝《ゲーム１回》の許容回数は 1 とは限らない（＜レイラ＞のコイン技は2回）。
  //   ⚠**`includes` ではなく回数で数える**＝記録側（`performLrigActivated`）は毎回 push するので
  //     2回目の使用も台帳に残り、3回目からきちんと止まる。
  if (eff.usageLimit === 'once_per_game'
    && usedCount(my.game_actions_done, eff)
      >= gameUseAllowance(eff, my, sourceCardNum, cardMap)) return false;
  if (my.blocked_actions?.includes(eff.effectId)) return false;
  // 《コインアイコン》＝所持枚数が足りないと払えない（実行側もここと対で deduct する）。
  if (effectiveCoinCost(eff, my) > (my.coins ?? 0)) return false;
  // 🆕§5.3 `O-292`＝「コラボライバーN人とコラボする」＝ライバートークンN個（`performLrigActivated` が deduct）。
  //   🔴旧＝parser が `cost.none` に倒しており、トークンが無くても撃てた。
  if ((eff.cost?.collab ?? 0) > (my.liver_tokens ?? 0)) return false;
  // エクシード＝ルリグトラッシュへ送れる下札が足りないと払えない。
  if ((eff.cost?.exceed ?? 0) > exceedPayableCount(my, eff.cost?.exceedThisLrigOnly)) return false;
  // 🆕**色指定**（`WX10-001`「エクシード１（白のカード）」）＝その色の下札が無ければ提示しない。
  //   ⚠ラベル・可否ゲート・支払い実行の3地点セット（§4.2）。ここだけだと UI 迂回で踏み倒せる。
  if (eff.cost?.exceedColors && !exceedColorsSatisfied(exceedPoolOf(my), eff.cost.exceedColors, cardMap)) return false;
  // lrigDown: アップ状態のルリグ（level 条件つき）が必要数いないと払えない（タスク12(cviii)）。
  if (eff.cost?.lrigDown && payLrigDownCost(my, eff.cost.lrigDown, cardMap) === null) return false;
  // 【起】《ダウン》＝このルリグが既にダウンしていると払えない（タスク12(cxxxi)）。
  if (eff.cost?.down_self && payLrigDownSelfCost(my, sourceCardNum) === null) return false;
  // 🆕**charmTrash / removeOppVirus**（§5.7 `S-31` ② 第3段）＝**ここにも1行も無かった**。
  //   🔴`charmTrash` は CPU の allowlist に載っているのに検算が無く、**枚数が足りないと
  //     `performLrigActivated` が黙って return** する＝CPU が同じ【起】を選び直す形だった。
  //   ⚠場のシグニ【起】と**同じ関数**（`costs.ts`）を通す。
  if (!charmTrashAffordable(my, eff.cost?.charmTrash)) return false;
  if (!removeOppVirusAffordable(op, eff.cost?.removeOppVirus)) return false;
  // fieldBanish: コストでバニッシュできる自分のシグニが必要数いないと払えない（§5.3 `O-67`）。
  // ⚠発生源はルリグなので `excludeSelf`（＝効果元シグニを除く）は効かない＝sourceZone は渡さない。
  if (eff.cost?.fieldBanish
    && fieldTrashSelectableZones(eff.cost.fieldBanish, my, cardMap, undefined, true).length < eff.cost.fieldBanish.count) return false;
  // 🆕**fieldTrash**（§5.3 `O-271`）＝ルリグ【起】にはこの検算も支払いも1行も無く、**踏み倒して撃てた**。
  // ⚠**`upToCount`（「N体まで」）は0体でも成立する**ので候補数で止めない＝止めると原文より狭くなる。
  if (eff.cost?.fieldTrash && !eff.cost.fieldTrash.upToCount
    && fieldTrashSelectableZones(eff.cost.fieldTrash, my, cardMap).length < eff.cost.fieldTrash.count) return false;
  // 🆕**discardGroups / trashExile / beat_signi / trapToHand**（§5.7 `S-31` ② 第6段）＝
  //   🔴**ルリグ【起】にはこの4つの検算が1つも無かった**（`trashExile` は支払いだけ index 経由で通っていた）。
  //   ⚠どれも**場のシグニ【起】と同じ関数**を通す（写経しない）。
  if (!discardGroupsAffordable(my.hand, lrigDiscardGroups(eff.cost), cardMap)) return false;
  if (!deckTrashAffordable(my, eff.cost)) return false;
  if (eff.cost?.trashExile && !trashExileAffordable(my.trash, eff.cost.trashExile, cardMap)) return false;
  if (beatSigniCostCount(eff.cost?.beat_signi) > 0) {
    // ⚠効果元はルリグ＝`selfEligible` の判定にセンタールリグを渡す（場のシグニではない）。
    const beatA = analyzeBeatSigniCost(my, my.field.lrig.at(-1) ?? '', cardMap, eff.cost!.beat_signi!);
    if ((beatA.includeSelf && beatA.selfZone < 0) || beatA.eligibleOtherZones.length < beatA.otherPart) return false;
  }
  if (!canPayTrapToHandCost(my, eff.cost?.trapToHand)) return false;
  // 🆕2026-12-06（§5.8 `WX05-022`）＝手札に加えられない間は「【トラップ】を手札に加える」コストを払えない。
  //   ⚠ターンは `phase` で決める＝メインフェイズの【起】は必ず自分のターン（アタックフェイズの【起】は誰のターンか分からない＝止めない）。
  if ((eff.cost?.trapToHand ?? 0) > 0 && isHandGainBlockedForCost({ my, op, isMyTurn: phase === 'MAIN' ? true : undefined,
    phase: phase === 'MAIN' ? 'MAIN' : 'ATTACK', cardMap, effectsMap: p.effectsMap })) return false;
  // 🆕**fieldDown**（§5.7 `S-31` ② 第5段・`WXDi-P15-010-E2`）＝**検算も支払いも無く踏み倒せた**。
  //   ⚠**場のシグニ【起】と同じ funnel**（発生源はルリグなので `excludeSelf` は渡さない）。
  if (!canPayFieldDownCost(my, eff.cost?.fieldDown, cardMap)) return false;
  // 🆕**life_crash**（§5.7 `S-31` ② 第5段・`WXDi-P10-006-E2`「ライフクロス１枚をクラッシュする：」）＝
  //   ライフが足りなければ撃てない（支払いは `payLifeOnPlayCost`）。
  if (eff.cost?.life_crash && my.life_cloth.length < eff.cost.life_crash) return false;
  // 🆕**fieldToLrigTrash**（§5.7 `S-31` ② 第4段・`WX07-001-E2`「レゾナ1体を場からルリグトラッシュに置く」）＝
  //   🔴**検算も支払いも無く踏み倒せた**。⚠**候補の軸は `fieldTrash` と同じ**（行き先だけが違う）。
  if (eff.cost?.fieldToLrigTrash
    && fieldTrashSelectableZones(eff.cost.fieldToLrigTrash, my, cardMap, undefined, true).length < eff.cost.fieldToLrigTrash.count) return false;
  // 🆕**trashArtsFromLrigDeck**（§5.7 `S-31` ② 第4段・live 5効果）＝徴収できるアーツが足りなければ撃てない。
  //   ⚠候補は **engine・UI・CPU と同じ funnel**（`trashArtsFromLrigDeckCandidates`）。
  if (eff.cost?.trashArtsFromLrigDeck
    && trashArtsFromLrigDeckCandidates(my, eff.cost.trashArtsFromLrigDeck, cardMap, isImmovableArtsFromLrigDeck).length
      < eff.cost.trashArtsFromLrigDeck.count) return false;
  // SONG_FRAGMENT: エナゾーンに【歌のカケラ】がある場合のみ撃てる。
  const act = eff.action as StubAction;
  if (act?.type === 'STUB' && act.id === 'SONG_FRAGMENT'
    && !my.energy.some(cn => cardOf(cardMap, cn)?.EffectText?.includes('【歌のカケラ】'))) return false;
  if (condAll(eff) && !evalUseCondition(condAll(eff)!, my, op, cardMap, sourceCardNum, phase, p.effectivePowers)) return false;
  // 🆕**「場に出す」だけの【起】は置き場が無ければ撃たせない**（§5.6 `C-0`・バグ報告 `c32a37ce`）＝
  //   旧は満杯でも撃てて、**《ダウン》を払っただけで盤面が動かなかった**（`WD08-001-E3`）。
  if (blockedByNoEmptySigniZone(eff, my, op)) return false;
  return true;
}

/**
 * 自分のセンタールリグへ**付与されている**効果を全部集める（§6.4 O-1 (f)）。
 *
 * 🔑**収集源が3つある**＝①場のシグニ／キーピースの `GRANT_LRIG_ABILITY`（`collectLrigGrantedEffects`）
 * ②`lrig_granted_auto_effects`（恒久）③`lrig_granted_auto_effects_until_opp_turn`（相手ターンまで）。
 * ⚠**人間（`grantedMyLrigEffects` の useMemo）と CPU（`tryCpuLrigActivated`）が同じ関数を呼ぶ**＝
 *   ②③を片方だけに足すと「人間には出るが CPU は撃てない」型の無言のズレになる。
 */
export function collectGrantedLrigEffects(
  my: PlayerState, op: PlayerState, isMyTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): CardEffect[] {
  return [
    ...collectLrigGrantedEffects(my, op, isMyTurn, effectsMap, cardMap),
    ...lrigStoreEffects(my),
    // 🆕2026-12-24（アーツの照合・`WX25-P2-003`・`WX26-P2-049`）＝「このゲームの間、**あなたは**以下の能力を得る。『【起】…』」＝
    //   プレイヤーの能力＝センタールリグが能力を失っても残る（旧＝ルリグの能力として持たせていたので一緒に失っていた）。
    ...(my.game_granted_effects ?? []).filter(e => e.effectType === 'ACTIVATED'),
  ];
}

/** その効果が「あなたは以下の能力を得る」で**プレイヤーが得た**ものか（ルリグの能力ではない）。 */
export function isPlayerGrantedEffect(my: PlayerState, eff: CardEffect): boolean {
  return !!my.game_granted_effects?.some(e => e.effectId === eff.effectId);
}

/**
 * **付与された**【起】のうち、いま撃てるもの（§6.4 O-1 (f)）。
 *
 * `granted` は BattleScreen の `grantedMyLrigEffects`（`collectGrantedFromLayer` の結果）を渡す＝
 * **収集そのものは呼び出し元の責務**（付与ストアは effectsMap の外にあり、ここからは見えない）。
 *
 * ⚠timing 照合は**窓ごとに綴りが違う**（既存挙動をそのまま funnel へ移した）＝
 *   MAIN 窓は `keyActivatedTimingMatchesPhase`（timing 未設定＝許容・`SPELL_CUTIN` は常に許容）、
 *   ATTACK_ARTS 窓は `timing.includes('ATTACK_ARTS')` の厳密一致。
 */
export function listActivatableGrantedLrigEffects(
  p: LrigActivateGateInput, granted: readonly CardEffect[],
): CardEffect[] {
  const lrigTop = p.my.field.lrig.at(-1);
  if (!lrigTop) return [];
  return granted.filter(eff =>
    eff.effectType === 'ACTIVATED'
    && (p.phase === 'MAIN'
      ? keyActivatedTimingMatchesPhase(eff.timing, 'MAIN')
      : !!eff.timing?.includes('ATTACK_ARTS'))
    && canActivateLrigEffect(eff, p, lrigTop));
}

/**
 * **ルリグトラッシュから継承した**【起】のうち、いま撃てるもの（§6.4 O-1 (f)）。
 *
 * 戻り値は**継承用に id を書き換えた複製**（`inherited_<継承元カード番号>_<元 effectId>`）＝
 * 人間の実行（`openLrigGranted`）も CPU の実行（`performLrigActivated`）も**この複製をそのまま渡す**。
 * `performLrigActivated` が `effect.effectId` を `actions_done` へ書くので、
 * この id が**そのまま「もう使った」印**になる。
 *
 * ⚠**継承は「同じ継承元の同じ能力を1ターンに1回」まで**（`usageLimit` の有無に依らない既存の近似）。
 *   センター本来の【起】は `usageLimit` が無ければ何度でも撃てるので、そこだけ軸が違う。
 * ⚠**継承元が能力を失っていれば継承自体が成立しない**（§6.4 O-10・`WX12-023`
 *   「対戦相手の…ルリグトラッシュにあるカードは能力を失い」）。
 */
export function listActivatableInheritedLrigEffects(p: LrigActivateGateInput): CardEffect[] {
  const lrigTop = p.my.field.lrig.at(-1);
  if (!lrigTop) return [];
  if (isTrashImmuneByOpponent(p.op, p.cardMap, p.effectsMap)) return [];
  const hasInherit = (p.effectsMap.get(lrigTop) ?? []).some(eff =>
    eff.effectType === 'CONTINUOUS'
    && ((eff.action as StubAction)?.id === 'INHERIT_LRIG_TRASH_ABILITIES'
      || (eff.action as StubAction)?.id === 'COPY_LRIG_TRASH_ACTIVATED'));
  if (!hasInherit) return [];
  const out: CardEffect[] = [];
  for (const trashLrigCn of p.my.lrig_trash) {
    if ((p.cardMap.get(trashLrigCn)?.Type ?? '') !== 'ルリグ') continue;
    for (const eff of (p.effectsMap.get(trashLrigCn) ?? [])) {
      if (eff.effectType !== 'ACTIVATED') continue;
      if (!eff.timing?.includes(p.phase)) continue;
      // ⚠旧実装は複製に `sourceCardNum` も足していたが、`CardEffect` に**そのキーは無い**（型外＝誰も読まない
      //   死にフィールドだった）。発生源は `openLrigGranted({ sourceCardNum, effect })` の外側で渡す。
      const inherited: CardEffect = { ...eff, effectId: `inherited_${trashLrigCn}_${eff.effectId}` };
      if (usedCount(p.my.actions_done, inherited) > 0) continue;
      if (!canActivateLrigEffect(inherited, p, lrigTop)) continue;
      out.push(inherited);
    }
  }
  return out;
}

/** センタールリグ本来の【起】のうち、**いま撃てる**もの（効果の並びは定義順）。 */
export function listActivatableLrigEffects(p: LrigActivateGateInput): CardEffect[] {
  const lrigTop = p.my.field.lrig.at(-1);
  if (!lrigTop) return [];
  return collectCenterLrigActivatedEffects(p.my, p.effectsMap, p.phase)
    .filter(eff => canActivateLrigEffect(eff, p, lrigTop));
}

/**
 * 🆕2026-09-28＝**アシストルリグの【起】**のうち、いま撃てるもの（ユーザー指示「アシストルリグの【起】も整備」）。
 *
 * 🔴旧＝判定が `BattleScreen.getAssistActions` の手書きの filter にあり、CPU は一度も撃たなかった。しかもその filter は
 *   ①**《ゲーム１回》を見ていなかった**（live 3効果が何度でも撃てた）②**timing を見ずにアタックフェイズでも提示していた**
 *   （4効果とも MAIN だけ）③コイン・エクシード等の支払い可否を見ていなかった。
 * ⇒ **判定はセンタールリグと同じ `canActivateLrigEffect` 1本**（発生源＝そのアシストルリグ）。
 * 🆕2026-12-24＝《ダウン》は発生源のアシストルリグ自身をダウンして払う（`payLrigDownSelfCost` に発生源を渡す）。
 */
export function listActivatableAssistLrigEffects(p: LrigActivateGateInput, side: 'l' | 'r'): CardEffect[] {
  const top = (side === 'l' ? p.my.field.assist_lrig_l : p.my.field.assist_lrig_r)?.at(-1);
  if (!top) return [];
  return (p.effectsMap.get(top) ?? p.effectsMap.get(getCardNum(top)) ?? []).filter(eff =>
    eff.effectType === 'ACTIVATED'
    && !!eff.timing?.includes(p.phase)
    && canActivateLrigEffect(eff, p, top));
}
