import { usedCount } from '../../../engine/usageKey';
import { expandCostSubstituteVariants } from '../cost/costSubstituteVariants';
import { perCardRemoved, survivingEffects } from '../../../engine/abilityStamps';
import type { CardData, PlayerState } from '../../../types';
import { fieldSigniStacks } from '../../../engine/cheerZoneView';
import { signiStackAt, isZoneDown } from '../../../engine/cheerZone';
import type { CardEffect, StubAction } from '../../../types/effects';
import { calcContinuousBlockedActions, calcFieldPowers, checkActiveCondition, collectInfectedActivateBlockedSigni, isKizunaActive } from '../../../engine/effectEngine';
import { analyzeBeatSigniCost, beatSigniCostCount, evalUseCondition, getCardNum, cardOf, matchesFilter, isHandGainBlockedForCost } from '../../../engine/effectExecutor';
import { countAcce } from '../../../utils/acce';
import { isSelfTrashBanned } from '../../../engine/zoneColors';
import { fieldTrashGroupsAffordable, fieldTrashSelectableZones } from './fieldLimit';
import { payLrigDownCost } from '../cost/lrigDownCost';
import { canPayUnderAnySigniTrash, canPayUnderSelfTrash } from '../cost/underAnySigniCost';
import { canPayFieldDownCost } from '../cost/fieldDownCost';
import { canPayAttachedOrUnderTrash } from '../cost/attachedOrUnderCost';
import { canPayExceed, charmTrashAffordable, discardGroupsAffordable, energyTrashCostSatisfied, handDiscardSigniAffordable, removeOppVirusAffordable, trashExileAffordable } from '../cost/costs';
import { deckTrashAffordable } from '../cost/deckTrashCost';
import { multiZoneExileAffordable } from '../cost/multiZoneExileCost';
import { blockedByNoEmptySigniZone } from './emptyZoneGate';
// 🆕§5.3 `O-218`（2026-09-04）＝【シード】の【起】は「場に居ないカードのコスト判定」なので
//   トラッシュ【起】と同じ funnel を使う（写経しない）。
import { canOfferTrashActivate } from '../cost/trashActivateCost';
import { isEnergyAcceActivated } from './offFieldActivateGate';
import type { EnergyPayEntry } from '../cost/energyPaySource';
import type { TurnPhase } from '../../../types';
import { acAll, condAll } from '../../../engine/effectConditions';

/**
 * 場のシグニ【起】が**いま撃てるか**（提示の可否）を1か所で判定する純関数。
 *
 * ⚠**必ず人間のボタン生成と CPU の候補フィルタの両方から同じ関数を呼ぶこと**。
 * `signiAttackGate.ts` と同じ理由＝軸を写経すると「人間には見えないのに CPU は撃てる」
 * （またはその逆）という食い違いになり、ゲートにも census にも一切映らない。
 *
 * ⚠**「処理中」「自分のターンか」等の一過性UI条件はここに入れない**（呼び出し元の責務）。
 * ⚠**ここは「提示」の判定であって「支払い」ではない**（PLAN §3・続き546 教訓 (d)＝
 * 支払い地点と提示地点は別々に数える）。エナ等の実際の支払い可否は実行経路が見る。
 */
export interface SigniActivateGateInput {
  /** 【起】を撃つ側（＝シグニの持ち主）。 */
  my: PlayerState;
  /** その対戦相手。 */
  op: PlayerState;
  /** 判定するシグニのゾーン index（`my.field.signi` の添字・🆕`CHEER_ZONE`＝チアゾーン）。 */
  zoneIndex: number;
  /**
   * 判定するフェイズ。`'MAIN'`＝無印【起】、`'ATTACK_ARTS'`＝《アタックフェイズアイコン》付き【起】。
   * それ以外のフェイズでは【起】自体が撃てないので呼ばない。
   */
  phase: 'MAIN' | 'ATTACK_ARTS';
  /** `my` がターンプレイヤーか（`activeCondition` の評価に渡す）。 */
  isMyTurn: boolean;
  effectsMap: Map<string, CardEffect[]>;
  cardMap: Map<string, CardData>;
  /** 事前計算済みなら渡す（UI のメモ）。無ければ `my` 視点で計算する。 */
  effectivePowers?: Map<string, number>;
  /** 事前計算済みなら渡す（`calcContinuousBlockedActions(...).forSelf`）。無ければ `my` 視点で計算する。 */
  contBlockedSelf?: Set<string>;
}

/** ルリグデッキ除外コスト（`exileLrigFromLrigDeck`）を払えるか（§6.4 O-11・`PR-469`）。 */
function canPayExileLrigFromLrigDeck(eff: CardEffect, my: PlayerState, cardMap: Map<string, CardData>): boolean {
  const c = eff.cost?.exileLrigFromLrigDeck;
  if (!c) return true;
  const n = my.lrig_deck.filter(num => {
    const card = cardOf(cardMap, num);
    if (!card) return false;
    if (!c.story) return true;
    return (card.CardClass ?? '').split(/[/／]/).map(x => x.trim()).includes(c.story);
  }).length;
  return n >= c.count;
}

/**
 * 🆕**§5.3 `O-218`（2026-09-04）＝【シード】として置いたカードの【起】能力の一覧。**
 *
 * 🔴**engine 側は完成していた**（`SEED_BLOOM{seedTargetSelf}` は `field.signi_seeds` を見て
 *   効果元のシードだけを開花する）。欠けていたのは**入口**＝`field.signi_seeds` を読むのは
 *   `BattleScreen.tsx` の cardMap ロード1箇所だけで、シードの能力を surface するコードが無かった
 *   （`WXK04-060-E2`「【起】【シード】であるこのカードを公開し、エナゾーンから＜植物＞のシグニ2枚を
 *    トラッシュに置く：この【シード】を開花する」が**一度も提示されない**）。
 * ⚠**シグニ版（下）と同じ関数にはできない**＝あちらは `field.signi[zi]` のトップを見る。
 *   ⇒ シグニ版と**同じ順序で同じ種類の gate を並べる**（timing／`costUnparsed`／使用回数／
 *   `blocked_actions`／`USE_ACT` ブロック）。コストの支払い可否は**トラッシュ【起】と同じ funnel**
 *   （`canOfferTrashActivate`）へ寄せる＝場に居ないカードのコスト判定は既にあちらが持っている。
 */
export function listActivatableSeedEffects(p: {
  my: PlayerState; op: PlayerState; zoneIndex: number;
  phase: TurnPhase; isMyTurn: boolean;
  effectsMap: Map<string, CardEffect[]>; cardMap: Map<string, CardData>;
  energyPool?: readonly EnergyPayEntry[];
  effectivePowers?: Map<string, number>;
  contBlockedSelf?: Set<string>;
}): CardEffect[] {
  const { my, op, zoneIndex, phase, isMyTurn, effectsMap, cardMap } = p;
  // 🆕2026-09-26＝相手ターンは相手のアーツステップ（呼び出し元が `phase: 'ATTACK_ARTS'` で渡す）だけ開く。
  if (!isMyTurn && phase !== 'ATTACK_ARTS') return [];
  const seedNum = my.field.signi_seeds?.[zoneIndex] ?? null;
  if (!seedNum) return [];
  const blockedSelf = p.contBlockedSelf
    ?? calcContinuousBlockedActions(my, op, isMyTurn, effectsMap, cardMap,
      p.effectivePowers ?? calcFieldPowers(my, op, isMyTurn, effectsMap, cardMap, phase)).forSelf;
  if (['USE_ACT', 'USE_SIGNI_ACT'].some(id => my.blocked_actions?.includes(id) || blockedSelf.has(id))) return [];
  // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っていても、失った後に得た能力は残す。
  return survivingEffects(perCardRemoved(my), seedNum, effectsMap.get(getCardNum(seedNum)) ?? []).filter(e =>
    e.effectType === 'ACTIVATED'
    && (phase === 'MAIN'
      ? (e.timing === undefined || e.timing.includes('MAIN'))
      : !!e.timing?.includes('ATTACK_ARTS'))
    // 🔴`costUnparsed`＝原文のコストを表現できなかった印＝提示すると**踏み倒して撃てる**。
    && !e.costUnparsed
    && !(e.usageLimit === 'once_per_turn' && usedCount(my.actions_done, e) > 0)
    && !(e.usageLimit === 'twice_per_turn' && usedCount(my.actions_done, e) >= 2)
    && !(e.usageLimit === 'once_per_game' && usedCount(my.game_actions_done, e) > 0)
    && !(my.blocked_actions ?? []).includes(e.effectId)
    // ⚠**`canOfferTrashActivate` の対応コスト表に `energyTrash` は入っていない**
    //   （トラッシュ【起】の支払いUIが持っていないため）。シードは `SigniActivatedModal` で払うので
    //   **そちらは持っている**＝ここだけ別に見る。⚠支払いUIと同じ関数（`energyTrashAffordableFor`）を通す。
    && canOfferTrashActivate({ ...e, cost: e.cost ? { ...e.cost, energyTrash: undefined } : e.cost }, my, op, cardMap, p.energyPool)
    && energyTrashAffordableFor(e, my, cardMap),
  );
}

/**
 * `cost.energyTrash`（エナゾーンから条件つきでN枚トラッシュ）を**いま払えるか**。
 * ⚠支払いUI（`SigniActivatedModal`）は `energyTrashCostSatisfied` で可否を出すので、
 *   提示側もその関数を通す（写経すると「提示されるのに払えない」／その逆になる）。
 */
function energyTrashAffordableFor(e: CardEffect, my: PlayerState, cardMap: Map<string, CardData>): boolean {
  const spec = e.cost?.energyTrash;
  if (!spec) return true;
  const idx = my.energy
    .map((num, i) => ({ num, i }))
    .filter(x => matchesFilter(cardOf(cardMap, x.num), spec.filter))
    .slice(0, spec.count)
    .map(x => x.i);
  return energyTrashCostSatisfied(my.energy, new Set(idx), spec, cardMap);
}

/**
 * 指定ゾーンのシグニが**いま発動できる**【起】能力の一覧（空配列＝1つも撃てない）。
 * 効果の並びは `effectsMap` の定義順そのまま（呼び出し元が優先度を決める）。
 */
export function listActivatableSigniEffects(p: SigniActivateGateInput): CardEffect[] {
  const { my, op, zoneIndex, phase, isMyTurn, effectsMap, cardMap } = p;
  const stack = signiStackAt(my, zoneIndex);
  if (!stack || stack.length === 0) return [];
  const topNum = stack[stack.length - 1];
  // REMOVE_ABILITIES で能力を失っているシグニは【起】を発動できない（G085-E2 等）
  // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っていても、失った後に得た能力は残す。
  // 🆕2026-12-06（§5.8 `WX07-027`）＝「《青》を支払う際、代わりに手札から＜原子＞を捨ててもよい」は代えた数ごとの【起】として出す。
  const effects = expandCostSubstituteVariants(survivingEffects(perCardRemoved(my), topNum, effectsMap.get(topNum) ?? []));
  if (!effects.some(e => e.effectType === 'ACTIVATED')) return [];

  let powersCache = p.effectivePowers;
  const getPowers = () =>
    (powersCache ??= calcFieldPowers(my, op, isMyTurn, effectsMap, cardMap, phase));
  let blockedCache = p.contBlockedSelf;
  const getBlockedSelf = () =>
    (blockedCache ??= calcContinuousBlockedActions(my, op, isMyTurn, effectsMap, cardMap, getPowers()).forSelf);
  const isActionBlocked = (actionId: string) =>
    (my.blocked_actions?.some(a => a === actionId) ?? false) || getBlockedSelf().has(actionId);

  // PREVENT_INFECTED_SIGNI_ACTIVATE: 感染状態のシグニの起動能力をブロック
  const infectedBlocked = collectInfectedActivateBlockedSigni(my, op, cardMap, effectsMap, true);
  const isInfectedBlocked = infectedBlocked.includes(topNum);
  // RESTRICT_CHARMED_SIGNI_ACTIVATED: 相手フィールドにあれば、チャーム付きシグニの【起】能力を封じる
  const hasCharmInZone = (my.field.signi_charms?.[zoneIndex] ?? null) !== null;
  const isCharmActivateBlocked = hasCharmInZone && fieldSigniStacks(op).some(s => {
    const top = s?.at(-1);
    // 🆕2026-12-05（レガシーのレゾナ確認・`WX08-006-E1`）＝**能力を失った**《アラクネ・パイダ》の【常】は効かない（旧＝封じが残った）。
    return !!top && survivingEffects(perCardRemoved(op), top, effectsMap.get(top) ?? effectsMap.get(top.split('#')[0]) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as StubAction).type === 'STUB' &&
      (eff.action as StubAction).id === 'RESTRICT_CHARMED_SIGNI_ACTIVATED'
    );
  });
  // down_self コストは、このシグニが既にダウンしていると支払えない
  const isAlreadyDown = isZoneDown(my, zoneIndex);
  // discard コストは手札の枚数が足りないと支払えない
  const handCount = my.hand.length;
  // acceTrash コストは【アクセ】枚数が足りないと支払えない
  const acceCount = countAcce(my.field);
  // 【絆起】は発生源カード名との絆を獲得していなければ発動できない
  const kizunaOkHere = isKizunaActive(my, topNum, cardMap);

  return effects.filter(e =>
    e.effectType === 'ACTIVATED' &&
    (!e.kizunaIcon || kizunaOkHere) &&
    // メイン: timing未指定 or MAIN を含む。アタックフェイズ: ATTACK_ARTS を含む（《アタックフェイズアイコン》）。
    (phase === 'MAIN'
      ? (e.timing === undefined || e.timing.includes('MAIN'))
      : !!e.timing?.includes('ATTACK_ARTS')) &&
    !(e.cost?.acceTrash && acceCount < e.cost.acceTrash) &&
    // 🆕🔴**§5.3 `O-262`（2026-09-06 第184バッチ）＝入口が場ではない【起】をここで出さない。**
    //   `trashActivated`／`energyActivated`／`handActivated`（`cost.discardSelfFromHand`）は
    //   **その札がトラッシュ／エナゾーン／手札に在ること**を前提にした能力で、専用の入口
    //   （`getMyTrashCardActions` / `getMyEnergyCardActions` / 手札アクション）から出す。
    // 🔴旧はここに何の判定も無かったので、**同じ効果が場のシグニの【起】としても提示され**、
    //   しかも `trashExile.self` の支払いは `trash.filter(cn => cn !== cardNum)`＝
    //   **場に在る札はトラッシュに無いので1枚も減らず、コストを踏み倒して撃てた**。
    !e.trashActivated && !e.energyActivated && !e.handActivated && !e.cost?.discardSelfFromHand &&
    // 🆕🔴**§5.7 `S-31` ② 第5段（2026-09-22）＝コストが「その札が手札／エナに在ること」を前提にする形**も
    //   ここで落とす（`O-262` と同じ家族）。⚠**parser が `handActivated`／`energyActivated` を立てていない**
    //   2効果（`WX14-028-E2`「手札にあるこのカードをゲームから除外する：」／
    //   `WXDi-P10-066-E2`「エナゾーンからこのカードをトラッシュに置く：」）が**場のシグニの【起】として提示され、
    //   支払いがどこにも無いので完全に踏み倒して撃てた**。
    // ⚠**これで撃てなくなる**（正しい入口＝手札／エナの【起】はまだ surface していない）＝
    //   **踏み倒しのまま撃てるより安全側**。入口を作るのは §5.7 `S-31` の残り作業。
    !e.cost?.handExileSelf && !e.cost?.energyTrashSelf &&
    // 🆕🔴2026-10-21＝**「このカードをエナゾーンから【アクセ】にする」【起】**（`isEnergyAcceActivated`・live 20効果）も同じ家族。
    //   `energyActivated` が立っていないのでここを素通りし、**場にいる同じカードで撃てた**＝コストを払って
    //   「エナ/手札/ルリグデッキにない」で空振りした（自己対戦のログで発見・《コードイート　メダマヤキ》）。正しい入口はエナゾーン（`offFieldActivateGate`）。
    !isEnergyAcceActivated(e) &&
    // 🔴`costUnparsed`＝**原文のコストを表現できなかった**印（§6.4 O-11・続き532）。
    //   提示すると**コストを踏み倒して撃てる**ので、トリガー収集（`triggerCollect`）と同じく提示しない。
    !e.costUnparsed &&
    // 🆕2026-12-06（§5.8 `WX05-022`）＝「このシグニを手札に戻す」コストは手札に加えられない間は払えない。
    !(e.cost?.bounceSelf && isHandGainBlockedForCost({ my, op, isMyTurn, phase, cardMap, effectsMap })) &&
    // 🆕2026-12-06（§5.8 `WX13-029`②）＝「このターン、あなたのシグニは場から手札に戻らない」間も払えない。
    !(e.cost?.bounceSelf && my.signi_bounce_blocked_this_turn) &&
    canPayExileLrigFromLrigDeck(e, my, cardMap) &&
    !(e.usageLimit === 'once_per_turn' && usedCount(my.actions_done, e) > 0) &&
    !(e.usageLimit === 'twice_per_turn' && usedCount(my.actions_done, e) >= 2) &&
    !(my.blocked_actions?.includes(e.effectId)) &&
    !(e.usageLimit === 'once_per_game' && usedCount(my.game_actions_done, e) > 0) &&
    !isActionBlocked('USE_ACT') && !isActionBlocked('USE_SIGNI_ACT') &&
    !isInfectedBlocked &&
    !isCharmActivateBlocked &&
    !(e.cost?.down_self && isAlreadyDown) &&
    // 🔴2026-12-21（公式FAQ `WX13-036`）＝パワーは0未満まで減らせない＝**いまのパワーが足りなければ払えない**（12000 で「20000減らす」は不可）。
    !(e.cost?.selfPowerDown && (getPowers().get(topNum) ?? 0) < e.cost.selfPowerDown) &&
    !(e.cost?.discard && handCount < e.cost.discard) &&
    // 🆕`handDiscardSigni`＝**中身の条件つき**手札捨てコスト（§5.3 `O-46`）。枚数だけでなく
    //   **色／＜クラス＞／レベルに合致する札**が必要数なければ支払えない（`WX21-043-E2` の＜毒牙＞等）。
    //   ⚠支払いUI（`SigniActivatedModal`）と**同じ判定関数**を使う＝写経すると片側だけ穴が空く。
    // 🆕§5.3 `O-108`＝「それぞれ名前の異なる」まで見る判定へ寄せた（`handDiscardSigniAffordable` の1本）。
    //   旧＝素の枚数比較だったので**同名4枚しか無くても提示**され、支払いも通っていた。
    !(e.cost?.handDiscardSigni && !handDiscardSigniAffordable(my.hand, e.cost.handDiscardSigni, cardMap)) &&
    // 🆕§5.3 `O-206`＝`trashExile` も**集合制約**（「それぞれ名前の異なるスペル3枚」）まで見る。
    //   旧＝トラッシュ枚数すら見ておらず、**同名3枚しか無くても提示され支払いも通っていた**。
    //   ⚠支払いUI（`SigniActivatedModal` / `LrigGrantedModal`）と**同じ判定関数群**を通す。
    !(e.cost?.trashExile && !trashExileAffordable(my.trash, e.cost.trashExile, cardMap)) &&
    // 🆕`multiZoneExile`＝「手札とエナゾーンとトラッシュにある《X》を1枚**ずつ**除外する」（意味照合 段2）。
    //   🔴旧は `trashExile` 1領域ぶんしか無く、手札とエナの2枚を**踏み倒して撃てた**。
    multiZoneExileAffordable(my, e.cost?.multiZoneExile, cardMap) &&
    !(e.cost?.underSelfTrash && !canPayUnderSelfTrash(
      my, zoneIndex, e.cost.underSelfTrash.count, cardMap,
      e.cost.underSelfTrash.filter, e.cost.underSelfTrash.selectionConstraint,
    )) &&
    // 🆕§5.3 `O-313`（2026-09-12）＝「シグニに**付いている**カード1枚か**下にある**カード1枚をトラッシュ」。
    //   ⚠支払いUI・引き落としと**同じ関数**（`canPayAttachedOrUnderTrash` / `payAttachedOrUnderTrash`）を通す。
    !(e.cost?.attachedOrUnderTrash
      && !canPayAttachedOrUnderTrash(my, e.cost.attachedOrUnderTrash.count)) &&
    // 🆕**discardGroups**（§5.7 `S-31` ② 第6段）＝「手札から**青の＜電機＞1枚と黒の＜電機＞1枚**を捨てる」型。
    //   🔴**ここに検算が1行も無かった**＝**条件に合う手札が無くても提示**され、支払いUIの「発動」が
    //     永久に押せない窓になっていた（CPU から撃てば無限ループの形）。
    //   ⚠判定は支払いUIと**同じ関数**（`canSatisfyDiscardGroups`）＝組み合わせの割り当てまで見る。
    !(e.cost?.discardGroups && !discardGroupsAffordable(my.hand, e.cost.discardGroups, cardMap)) &&
    // 🆕**discardVariable**（「＜宇宙＞のシグニを1枚以上捨てる」）＝最低枚数を満たす手札が要る。
    !(e.cost?.discardVariable && my.hand.filter(n =>
      !e.cost!.discardVariable!.filter || matchesFilter(cardOf(cardMap, n), e.cost!.discardVariable!.filter),
    ).length < (e.cost.discardVariable.min ?? 1)) &&
    // 🆕**charmTrashVariable**（「チャームを1枚以上トラッシュ」）＝最低枚数のチャームが要る。
    !(e.cost?.charmTrashVariable
      && (my.field.signi_charms ?? []).filter(Boolean).length < (e.cost.charmTrashVariable.min ?? 0)) &&
    // 🆕**handBottomDeck**（「手札を1枚デッキの一番下に置く」）＝枚数が要る（`discard` と同じ軸・行き先だけ違う）。
    !(e.cost?.handBottomDeck && handCount < e.cost.handBottomDeck) &&
    // 🆕**underAnySigniTrash**（§5.7 `S-31` ② 第5段）＝「**あなたのシグニの下から**カードN枚」。
    //   🔴検算も支払いも無く踏み倒せた。⚠候補は 【出】経路と同じ関数（全ゾーンの下＝最上段を除く）。
    !(e.cost?.underAnySigniTrash
      && !canPayUnderAnySigniTrash(my, e.cost.underAnySigniTrash.count)) &&
    // 🆕**exceed**（§5.7 `S-31` ② 第5段）＝シグニの【起】にもエクシードのコストが在る。
    //   ⚠可否はルリグ【起】と同じ関数（色指定込み）。
    !(e.cost?.exceed && !canPayExceed(my, e.cost.exceed, e.cost.exceedColors, cardMap)) &&
    // 🆕**fieldDown**＝支払い funnel と**同じ軸**で見る（旧はこのファイルに同じ規則が手書きされていた）。
    // 🔴2026-12-25＝《ダウン》も一緒に払う効果（`WX10-043-E1` ほか）では、このシグニ自身は先にダウンしている＝数えない（旧＝自分だけでも「使える」と出て、押しても何も起きなかった）。
    canPayFieldDownCost(my, e.cost?.fieldDown && e.cost.down_self ? { ...e.cost.fieldDown, excludeSelf: true } : e.cost?.fieldDown, cardMap, topNum) &&
    // 🆕**chargeCounterRemove**（§5.7 `S-31` ② 第4段・`WX17-034`＝【貯菌】）＝
    //   🔴**提示の検算も支払いも無く、カウンター0個でも撃てた**（「相手のシグニ1体をトラッシュ」が
    //   コストなしで何度でも通っていた）。⚠支払い（`performSigniActivated`）と**同じ軸**＝効果元のゾーンの数。
    !(e.cost?.chargeCounterRemove
      && (my.field.signi_chokkin?.[zoneIndex] ?? 0) < e.cost.chargeCounterRemove) &&
    // 🆕**charmTrash / removeOppVirus**（§5.7 `S-31` ② 第3段）＝**ここに1行も無かった**。
    //   🔴`performSigniActivated` は枚数が足りないと**何も書かずに return** するので、
    //     提示だけ通ると「撃てると言われたのに盤面が動かない」＝CPU が選び直して**無限ループ**になる
    //     （`cpuActivate.ts` の allowlist にこの2キーを載せられなかった理由がこれ）。
    //   ⚠支払い側と**同じ軸**の関数を通す（`costs.ts` の1本）。
    charmTrashAffordable(my, e.cost?.charmTrash, e.cost?.charmTrashSelf ? topNum : undefined) &&
    deckTrashAffordable(my, e.cost) &&
    removeOppVirusAffordable(op, e.cost?.removeOppVirus) &&
    // fieldTrash: 場からトラッシュ可能なシグニ（excludeSelf=自身を除く）が必要数いないと支払えない
    !(e.cost?.fieldTrash && !e.cost.fieldTrash.upToCount
      && fieldTrashSelectableZones(e.cost.fieldTrash, my, cardMap, zoneIndex).length < e.cost.fieldTrash.count) &&
    // 🔴2026-12-26（公式FAQ `WX04-046`・`WX07-033`）＝「このシグニを場からトラッシュに置く：」も、自分で置けない間は払えない。
    !(e.cost?.trash_self && isSelfTrashBanned(cardMap, topNum)) &&
    // fieldBanish: バニッシュできるシグニ（excludeSelf=自身を除く）が必要数いないと支払えない（§5.3 `O-67`）。
    // ⚠行き先はエナゾーンだが**可否の軸は fieldTrash と同じ**（候補が必要数いるか）。
    !(e.cost?.fieldBanish && fieldTrashSelectableZones(e.cost.fieldBanish, my, cardMap, zoneIndex, true).length < e.cost.fieldBanish.count) &&
    // 🆕fieldToDeckTop: デッキの一番上へ置けるシグニが必要数いないと支払えない（§5.3 `O-256`）。
    //   ⚠行き先はデッキの上だが**可否の軸は fieldTrash と同じ**（候補が必要数いるか）。
    !(e.cost?.fieldToDeckTop && fieldTrashSelectableZones(e.cost.fieldToDeckTop, my, cardMap, zoneIndex, true).length < e.cost.fieldToDeckTop.count) &&
    // fieldTrashGroups: 各グループ（異クラス）を満たすシグニ構成が場にないと支払えない
    !(e.cost?.fieldTrashGroups && !fieldTrashGroupsAffordable(e.cost.fieldTrashGroups, my.field.signi, cardMap)) &&
    // beat_signi: 【ビート】にできるシグニが必要数いないと払えない。
    // 🆕§5.7 `S-31` ② 第6段＝**支払い（`payBeatSigniCost`）と同じ解析**（`analyzeBeatSigniCost`）で見る。
    //   🔴旧は「場にシグニが1体でも居れば提示」＝**「他のシグニ1体」なのに自分しか居ない盤面でも提示**され、
    //     支払い時に黙って return していた（CPU から撃つと無限ループの形）。
    !(beatSigniCostCount(e.cost?.beat_signi) > 0 && (() => {
      const a = analyzeBeatSigniCost(my, topNum, cardMap, e.cost!.beat_signi!);
      return (a.includeSelf && a.selfZone < 0) || a.eligibleOtherZones.length < a.otherPart;
    })()) &&

    // lrigDown: アップ状態のルリグ（centerOnly / level 条件つき）が必要数いないと支払えない（タスク12(cviii)）
    !(e.cost?.lrigDown && payLrigDownCost(my, e.cost.lrigDown, cardMap) === null) &&
    (!acAll(e) || checkActiveCondition(acAll(e)!, my, op, isMyTurn, cardMap, topNum, getPowers())) &&
    // 🆕**「場に出す」だけの【起】は置き場が無ければ提示しない**（§5.6 `C-0`・バグ報告 `c32a37ce`）＝
    //   ルリグ【起】と**同じ関数**を通す（写経すると片側だけ穴が空く）。
    !blockedByNoEmptySigniZone(e, my, op) &&
    (!condAll(e) || evalUseCondition(condAll(e)!, my, op, cardMap, topNum, phase, getPowers())),
  );
}
