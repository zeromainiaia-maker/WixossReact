import { usageIdOf } from '../../../engine/usageKey';
import { withCostBoardTriggers } from '../cost/costBoardTriggers';
import { costLogLines } from '../../../engine/movedNamesLog';
import { coinLedger } from '../../../engine/coinAbilityNegation';
import { addVirusJust } from '../../../engine/execUtils';
import { beatSigniCostCount, cardOf, payBeatSigniCost, removeFromField } from '../../../engine/effectExecutor';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { applyExceedCostUsed, collectExceedCostTriggers, exceedPaidCardsOf } from '../cost/exceedCostTriggers';
import { collectCoinPaidTriggers as pureCollectCoinPaidTriggers, collectHandDiscardTriggers as pureCollectHandDiscardTriggers } from '../../../engine/triggerCollect';
import { type PlayerState, type StackEntry } from '../../../types';
import { payAttachedOrUnderTrash } from '../cost/attachedOrUnderCost';
import { activateCostZeroApplies } from '../cost/activateCostZero';
import { consumeActivateCostZero } from '../phase/turnScopedState';
import { generateUUID } from '../battleUtils';
import { reduceBattle } from './battleController';
import { activatedEnergyTrashPaidCount, activatedDiscardCostRecord, handDiscardHistoryRecord, paySelectedExceed, autoExceedIndices, exceedIndicesOfPicks, payRemoveOppVirus, payCharmTrash, payAcceTrash } from '../cost/costs';
import { type EnergyPayEntry, planEnergyPayment } from '../cost/energyPaySource';
import { payFieldBanishCost } from '../cost/fieldBanishCost';
import { payFieldToDeckTopCost } from '../cost/fieldToDeckTopCost';
import { payDeckTrashCost } from '../cost/deckTrashCost';
import { payFieldTrashCost } from '../cost/fieldTrashCost';
import { removeKeyToLrigTrash } from '../rules/keyZone';
import { payFieldDownCost } from '../cost/fieldDownCost';
import { payLrigDownCost } from '../cost/lrigDownCost';
import { payUnderAnySigniTrash, payUnderSelfTrash } from '../cost/underAnySigniCost';
import { payMultiZoneExileCost } from '../cost/multiZoneExileCost';
import { payHandBottomDeckCost } from '../cost/handBottomDeckCost';
import type { PerformCtx } from './performCtx';

/**
 * 🆕§5.7 `S-5c` 第2段（2026-09-18）＝`BattleScreen` から**逐語で移設**し、I/O と材料（`PerformCtx`）を注入にした。
 * ⚠可否の判定はここに書かない（`*Gate.ts`）。
 */
/** ON_COIN_PAID の usedIds（《ターン1回/2回》消化）を payer 状態の actions_done へ書き戻す（旧 `BattleScreen` の1行ヘルパ）。 */
const applyCoinPaidUsed = (st: PlayerState, coin: { usedIds: string[] }): PlayerState =>
  coin.usedIds.length > 0 ? { ...st, actions_done: [...(st.actions_done ?? []), ...coin.usedIds] } : st;

// シグニ起動効果を実行（コスト支払い後）
/**
 * 場のシグニ【起】の実行（人間・CPU 共通）。DESIGN §4「CPU は対人戦と同じ処理を使う」の抽出形＝
 * `performSigniAttack` / `performGuardResponse` と同じく **owner をパラメータ化**し、
 * 人間用 `executeSigniActivated` は薄いラッパーにする。
 *
 * ⚠**「いま撃てるか」の判定はここではなく `signiActivateGate`**（提示と支払いは別の地点＝続き546 教訓 (d)）。
 * ⚠`sel` は**UIで選んだ支払い内訳**＝CPU から呼ぶときは自動選択した index を入れる（空 Set＝選択なし）。
 */
export const performSigniActivated = async (
  cardNum: string,
  effect: import('../../../types/effects').CardEffect,
  sel: {
    costIndices: Set<number>;
    discardCostIndices: Set<number>;
    useKeySub?: boolean;
    discardVarIndices?: Set<number>;
    energyTrashIndices?: Set<number>;
    trashExileIndices?: Set<number>;
    fieldTrashZones?: Set<number>;
    beatZones?: Set<number>;
    underTrashKeys?: Set<string>;
    /** `charmTrashVariable` で選んだ枚数（人間はUIの state、CPU は 0）。 */
    charmTrashVarCount?: number;
    /** 🆕`removeOppVirus` で取り除く【ウィルス】のゾーン（人間が選んだ列・CPU は省略＝左から）。 */
    virusZones?: number[];
    /** 🆕`charmTrash`／`acceTrash` で置く札（人間が選んだ cardNum・CPU は省略＝左から）。 */
    charmPicks?: string[];
    /** 🆕2026-12-24＝`lrigDown` でダウンするルリグ（人間の選択・省略＝センターから順）。 */
    lrigDownPicks?: string[];
    /** 🆕2026-12-25＝`fieldDown` でダウンするシグニ（人間の選択・省略＝左から順）。 */
    fieldDownPicks?: string[];
    accePicks?: string[];
    /** 🆕2026-12-13＝エクシードで置くルリグの下のカード（人間が選んだ cardNum・省略＝色指定を満たして下から）。 */
    exceedPicks?: string[];
  },
  p: {
    actor: PlayerState; opponent: PlayerState;
    actorId: string; opponentId: string;
    actorKey: 'host_state' | 'guest_state';
    /** `buildEnergyPayPool(actor, ...)` の結果（エナ支払い元 funnel）。 */
    energyPayPool: EnergyPayEntry[];
    /** `collectEnergyTrashSubstituteInfo(actor, ...)` の結果（キー代替払い）。 */
    energyTrashSubInfo: { wildcardInstIds: Set<string>; colorOverrideMap: Map<string, string>; keySubInstId: string | null };
  },
  ctx: PerformCtx,
) => {
  const my = p.actor;
  const op = p.opponent;
  const { costIndices, discardCostIndices, discardVarIndices } = sel;
  const underTrashKeys = sel.underTrashKeys ?? new Set<string>();
  const useKeySub = sel.useKeySub ?? false;
  const energyTrashIndices = sel.energyTrashIndices ?? new Set<number>();
  const trashExileIndices = sel.trashExileIndices ?? new Set<number>();
  const fieldTrashZones = sel.fieldTrashZones ?? new Set<number>();
  const beatZones = sel.beatZones ?? new Set<number>();
  const charmTrashVarCount = sel.charmTrashVarCount ?? 0;
  // down_self コストは、対象シグニが既にダウンしていると支払えない（多重発動防止）
  if (effect.cost?.down_self) {
    const dzi = my.field.signi.findIndex(s => s?.at(-1) === cardNum);
    if (dzi >= 0 && (my.field.signi_down?.[dzi] ?? false)) return;
    if (my.field.cheer === cardNum && my.field.cheer_down) return;   // 🆕§5.3 `O-538` チアゾーン
  }
  ctx.io.setLoading(true);
  try {
    const costLogs: string[] = [];
    // エナコストを支払う（色コスト + energyTrash指定コスト）＝支払い元は funnel 1本（§6.4）。
    // ⚠energyTrash 系は**エナゾーン専用**のコストなので pool ではなく my.energy の index を渡す。
    const signiActPay = planEnergyPayment(my, p.energyPayPool, costIndices, energyTrashIndices);
    const paidNums = signiActPay.paidNums;
    const energyTrashCards = signiActPay.extraEnergyNums;
    // energyTrashAll: エナゾーンのカードをすべてトラッシュ（選択不要、自動）
    const energyTrashAllCards = effect.cost?.energyTrashAll ? [...signiActPay.energyAfter] : [];
    // 手札捨てコストを支払う
    // 🆕§5.7 `S-31` ② 第6段＝**`handBottomDeck` は「捨てた」ではない**（行き先はデッキの一番下）＝
    //   選択 state を共用しているので、ここで台帳・トラッシュ送りから外す（写経すると二重に動く）。
    const discardedCards = effect.cost?.handBottomDeck ? [] : [...discardCostIndices].map(i => my.hand[i]);
    const discardVarCards = discardVarIndices ? [...discardVarIndices].map(i => my.hand[i]) : [];
    const discardVarLevelSum = discardVarCards.reduce((s, cn) => {
      const lv = parseInt(ctx.cardMap.get(cn)?.Level ?? '0', 10) || 0;
      return s + lv;
    }, 0);
    const fixedDiscardLevelSum = discardedCards.reduce((s, cn) => {
      const lv = parseInt((ctx.cardMap.get(cn) ?? cardOf(ctx.cardMap, cn))?.Level ?? '0', 10) || 0;
      return s + lv;
    }, 0);
    // 🔴2026-10-24＝**`handBottomDeck` の選択はここで手札から抜かない**（抜くのは下の `payHandBottomDeckCost`）。
    //   旧＝ここで抜いた後、支払いが**ずれた後の手札**から同じ添字をもう一度抜いていた＝選んだ札が消え（トラッシュにも行かない）、
    //   選んでいない札がデッキの一番下へ行った（自己対戦の `VANISH`＝《走英の空力　スリスト》の【起】）。
    const baseNewHand = my.hand.filter((_, i) => (effect.cost?.handBottomDeck || !discardCostIndices.has(i)) && !(discardVarIndices?.has(i)));
    // discardAll: 手札をすべて捨てる（選択不要、自動）
    const discardAllCards = effect.cost?.discardAll ? [...baseNewHand] : [];
    const newHand = effect.cost?.discardAll ? [] : baseNewHand;
    // down_self コストの場合はそのゾーンをダウン
    const newSigniDown = [...(my.field.signi_down ?? [false, false, false])];
    if (effect.cost?.down_self) {
      const zoneIdx = my.field.signi.findIndex(s => s?.at(-1) === cardNum);
      if (zoneIdx >= 0) newSigniDown[zoneIdx] = true;
    }
    // fieldDown コスト: アップ状態の該当シグニN体をダウン（自動支払い）。
    // 🆕§5.7 `S-31` ② 第5段＝**支払いは `fieldDownCost.ts` の1本**（ルリグ【起】にも同じ関数を配線した＝
    //   あちらは支払いが無く踏み倒せた）。⚠`down_self` 等で既にダウンさせた分を踏まえるため、
    //   ここまでの `newSigniDown` を積んだ状態を渡す。
    let downedSigni: string[] | undefined;
    if (effect.cost?.fieldDown) {
      const fdState = payFieldDownCost(
        { ...my, field: { ...my.field, signi_down: newSigniDown } },
        effect.cost.fieldDown, ctx.cardMap, cardNum, sel.fieldDownPicks,
      );
      if (!fdState) { ctx.io.setLoading(false); return; }   // 払えない（提示ゲートでも弾いている）
      downedSigni = fdState.last_cost_downed_signi;
      const paidDown = fdState.field.signi_down ?? newSigniDown;
      for (let zi = 0; zi < newSigniDown.length; zi++) newSigniDown[zi] = paidDown[zi] ?? newSigniDown[zi];
    }
    // キーピース代替（ENERGY_SUBSTITUTE_TRASH_KEY）: キーをルリグトラッシュへ
    // 🔴§5.6 `C-9` `R-46`＝旧実装は **`key_piece_extra: []` と全消し**しており、増設枠のキーが
    //   ルリグトラッシュにも行かずに**消滅**していた（枠を見分ける1本＝`keyZone.ts` へ）。
    const keySub = useKeySub && p.energyTrashSubInfo.keySubInstId;
    const keySubRemovalAct = keySub
      ? removeKeyToLrigTrash(my.field, my.lrig_trash, p.energyTrashSubInfo.keySubInstId!) : null;
    // 🆕§5.3 `O-538`＝チアゾーンのシグニの down_self はチアゾーンのダウン状態へ。
    const cheerDownPaid = effect.cost?.down_self && my.field.cheer === cardNum ? { cheer_down: true } : {};
    const newField = keySubRemovalAct
      ? { ...keySubRemovalAct.field, signi_down: newSigniDown, ...cheerDownPaid }
      : { ...my.field, signi_down: newSigniDown, ...cheerDownPaid };
    const newLrigTrash = keySubRemovalAct ? keySubRemovalAct.lrigTrash : my.lrig_trash;
    // 《コインアイコン》コスト（【起】コイン。activate_cost_zero時は免除）
    const coinCostAct = activateCostZeroApplies(my, cardNum) ? 0 : (effect.cost?.coin ?? 0);
    if (coinCostAct > 0 && (my.coins ?? 0) < coinCostAct) return; // 支払い不能（UI側でも無効化済み）
    // removeOppVirus: 相手の場のウィルスN個を取り除く
    const removeVirusNAct = effect.cost?.removeOppVirus ?? 0;
    let newOpVirusState: typeof op | null = null;
    if (removeVirusNAct > 0) {
      // 🆕2026-09-29＝どのゾーンから取り除くかはプレイヤーの選択（`sel.virusZones`）。CPU は左から（`payRemoveOppVirus`）。
      newOpVirusState = payRemoveOppVirus(op, removeVirusNAct, sel.virusZones);
      if (!newOpVirusState) return; // 支払い不能
    }
    const isGameOnceAct = effect.usageLimit === 'once_per_game';
    // 🆕§5.6 `C-0`＝《黒×0》は「**次に**それの【起】能力を使用する場合」＝一発なので、
    //   **基底の state に対して**消費する（下の各キーを上書きしないよう必ずここで畳む）。
    let paid: PlayerState = signiActPay.applyTo({
      ...consumeActivateCostZero(my, cardNum),
      hand: newHand,
      coins: coinCostAct > 0 ? Math.max(0, (my.coins ?? 0) - coinCostAct) : my.coins,
      coins_paid_this_turn: coinCostAct > 0 ? (my.coins_paid_this_turn ?? 0) + coinCostAct : my.coins_paid_this_turn, // COINS_PAID_THIS_TURN
      // 🆕§5.3 `O-317`/`O-333`＝コイン技（《コイン》を払う能力）の発動台帳。ベット／アンコール／グロウは含めない。
      //   ⚠**`effectId` を積む**＝無効化する側が宣言を引き直して引き算するため（boolean では足りない）。
      coin_abilities_used_this_turn: coinCostAct > 0
        ? [...(my.coin_abilities_used_this_turn ?? []), ...coinLedger(effect)]
        : my.coin_abilities_used_this_turn,
      trash: [...my.trash, ...paidNums, ...energyTrashCards, ...discardedCards, ...discardAllCards, ...energyTrashAllCards, ...discardVarCards],
      // ⚠エナ由来（`energyTrash*`）は台帳に載せない（手札から捨てた分だけ）。
      ...handDiscardHistoryRecord(my, [...discardedCards, ...discardAllCards, ...discardVarCards]),
      lrig_trash: newLrigTrash,
      field: newField,
      actions_done: (effect.usageLimit === 'once_per_turn' || effect.usageLimit === 'twice_per_turn')
        ? [...(my.actions_done ?? []), usageIdOf(effect)] : (my.actions_done ?? []),
      game_actions_done: isGameOnceAct ? [...(my.game_actions_done ?? []), usageIdOf(effect)] : my.game_actions_done,
      ...activatedDiscardCostRecord(
        discardedCards.length, discardAllCards.length, energyTrashAllCards.length, discardVarCards.length,
      ),
      last_activated_discard_level_sum: discardVarCards.length > 0
        ? discardVarLevelSum
        : discardedCards.length > 0 ? fixedDiscardLevelSum : my.last_activated_discard_level_sum,
      last_cost_trashed_cards: [
        ...paidNums,
        ...discardedCards, ...discardAllCards, ...discardVarCards,
        ...energyTrashCards, ...energyTrashAllCards,
      ],
      last_cost_downed_signi: downedSigni,
      last_cost_energy_trash_count: activatedEnergyTrashPaidCount(energyTrashIndices),
      // DISCARD_BY_POWER_MATCH: handDiscardSigniコストで捨てたシグニのパワーを記録
      last_discarded_signi_power: discardedCards.length > 0
        ? (parseInt(ctx.cardMap.get(discardedCards[0])?.Power ?? '0', 10) || undefined)
        : my.last_discarded_signi_power,
      // levelLteDiscardSigni: handDiscardSigniコストで捨てたシグニのレベルを記録
      last_discarded_signi_level: discardedCards.length > 0
        ? (() => { const lv = parseInt(ctx.cardMap.get(discardedCards[0])?.Level ?? '', 10); return isNaN(lv) ? my.last_discarded_signi_level : lv; })()
        : my.last_discarded_signi_level,
      // classMatchesDiscardSigni: 捨てたシグニのCardClassを記録（「それと共通するクラスを持つ」WXK10-033）
      last_discarded_signi_class: discardedCards.length > 0
        ? (ctx.cardMap.get(discardedCards[0])?.CardClass ?? my.last_discarded_signi_class)
        : my.last_discarded_signi_class,
      // 🆕**`selfPowerDown`＝「ターン終了時まで、このシグニのパワーを－N する」コスト**
      //   （2026-09-05・§5.3 `O-255`・live 3効果）。
      // 🔴**parser も逆翻訳も対応済みなのに engine/UI のどこにも消費が無く、自傷ぶんが
      //   一度も起きていなかった**＝コストが原文より安い（過剰実行）。
      // ⚠**期間はターン終了時まで**なので `temp_power_mods`（ターン境界でクリア）へ積む
      //   ＝`field_power_mods`（クリアしない）に積むと永久に下がる。
      ...(effect.cost?.selfPowerDown
        ? { temp_power_mods: [...(my.temp_power_mods ?? []),
            { cardNum, delta: -effect.cost.selfPowerDown, srcCardNum: cardNum }] }
        : {}),
    });
    // energyTrashAll: エナゾーンを空にする（funnel の index 控除のあとに当てる）
    if (effect.cost?.energyTrashAll) paid = { ...paid, energy: [] };
    // underSelfTrash: 効果元シグニの下から、UIで選んだカードだけをトラッシュへ置く。
    if (effect.cost?.underSelfTrash) {
      const zoneIdx = paid.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
      if (zoneIdx < 0) return;
      const underPaid = payUnderSelfTrash(
        paid, zoneIdx, underTrashKeys, effect.cost.underSelfTrash.count, ctx.cardMap,
        effect.cost.underSelfTrash.filter, effect.cost.underSelfTrash.selectionConstraint,
      );
      if (!underPaid) return;
      paid = {
        ...underPaid.state,
        last_cost_trashed_cards: [...(paid.last_cost_trashed_cards ?? []), ...underPaid.moved],
      };
    }
    // 🆕§5.3 `O-313`（2026-09-12・`WXK10-018-E2`）＝「シグニに**付いている**カード1枚か
    //   **下にある**カード1枚をトラッシュに置く」。
    // ⚠**提示ゲート（`signiActivateGate`）と支払いUI（`SigniActivatedModal`）と同じ関数**を通す。
    // ⚠選択 state は `underTrashKeys` を共用するが、**中身はカードの instanceId**
    //   （`underSelfTrash` の `"<zone>:<index>"` キーとは別物）。
    if (effect.cost?.attachedOrUnderTrash) {
      const attachedPaid = payAttachedOrUnderTrash(paid, underTrashKeys, effect.cost.attachedOrUnderTrash.count);
      if (!attachedPaid) return;
      paid = {
        ...attachedPaid.state,
        last_cost_trashed_cards: [...(paid.last_cost_trashed_cards ?? []), ...attachedPaid.moved],
      };
    }
    // trashExile: トラッシュからカードをゲームから除外（2026-10-20＝行き先は `excluded`。旧＝`lrig_trash` で近似し、除外したシグニがルリグトラッシュに入っていた）
    if (effect.cost?.trashExile?.self) {
      paid = { ...paid, trash: paid.trash.filter(cn => cn !== cardNum), excluded: [...(paid.excluded ?? []), cardNum] };
    } else if (trashExileIndices.size > 0) {
      const exiledNums = [...trashExileIndices].map(i => my.trash[i]);
      paid = { ...paid, trash: paid.trash.filter((_, i) => !trashExileIndices.has(i)), excluded: [...(paid.excluded ?? []), ...exiledNums] };
    }
    // trash_self: このシグニを場からトラッシュに置く（起動コスト）
    if (effect.cost?.trash_self) {
      const selfLevel = parseInt((ctx.cardMap.get(cardNum) ?? cardOf(ctx.cardMap, cardNum))?.Level ?? '', 10);
      const afterRemove = removeFromField(cardNum, paid);
      paid = {
        ...afterRemove,
        trash: [...afterRemove.trash, cardNum],
        last_field_trash_level: isNaN(selfLevel) ? paid.last_field_trash_level : selfLevel,
        last_cost_trashed_cards: [...(paid.last_cost_trashed_cards ?? []), cardNum],
      };
    }
    // 🆕bounceSelf: このシグニを場から手札に戻す起動コスト（§5.3 `O-167`）。
    // ⚠**`trash_self` と行き先だけが違う**＝離場処理は同じ `removeFromField` を通し、
    //   行き先だけ `hand` にする（写経すると下敷き・チャームの後始末が片方だけ落ちる）。
    if (effect.cost?.bounceSelf) {
      const afterRemoveB = removeFromField(cardNum, paid);
      paid = { ...afterRemoveB, hand: [...afterRemoveB.hand, cardNum] };
    }
    // fieldExileSelf: このシグニ自身を場からゲームから除外する起動コスト。
    // removeFromField で下敷き・チャーム・アクセの離場処理を共通化し、効果元本体だけ excluded へ置く。
    if (effect.cost?.fieldExileSelf) {
      const afterRemove = removeFromField(cardNum, paid);
      paid = {
        ...afterRemove,
        excluded: [...(afterRemove.excluded ?? []), cardNum],
      };
    }
    // charmTrash: 自分の場のチャームN枚をトラッシュ（🆕2026-09-29 どれを置くかはプレイヤーの選択＝`sel.charmPicks`）
    const charmTrashNAct2 = effect.cost?.charmTrash ?? 0;
    if (charmTrashNAct2 > 0) {
      const charmPaid = payCharmTrash(paid, charmTrashNAct2, sel.charmPicks, effect.cost?.charmTrashSelf ? cardNum : undefined);
      if (!charmPaid) return; // 支払い不能
      paid = charmPaid.state;
    }
    // 🆕**handBottomDeck**（§5.7 `S-31` ② 第6段・`WXK10-072-E2`）＝「手札を１枚**デッキの一番下**に置く：」。
    //   🔴**支払いも提示の検算も無く、手札を1枚も失わずに撃てた**。
    //   ⚠**捨てる（`discard`）とは行き先が違う**（トラッシュではなくデッキの一番下）＝
    //     選択 state は `discardCostIndices` を共用するが、**支払いは別の funnel**。
    if (effect.cost?.handBottomDeck) {
      const hbPaid = payHandBottomDeckCost(paid, discardCostIndices, effect.cost.handBottomDeck);
      if (!hbPaid) { ctx.io.setLoading(false); return; }
      paid = hbPaid.state;
      costLogs.push(`手札${hbPaid.moved.length}枚をデッキの一番下に置いた（コスト）`);
    }
    // 🆕**underAnySigniTrash**（§5.7 `S-31` ② 第5段・`WXEX1-61-E2`／`WXK10-054-E2`）＝
    //   「**あなたのシグニの下から**カードN枚をトラッシュに置く：」。🔴**支払いも提示の検算も無かった**
    //   （`underSelfTrash`＝「**この**シグニの下から」だけが実装済みで、全シグニ版は素通りしていた）。
    //   ⚠支払いは 【出】経路と同じ `payUnderAnySigniTrash`（キーの形も同じ `"<ゾーン>:<添字>"`）。
    if (effect.cost?.underAnySigniTrash) {
      const anyPaid = payUnderAnySigniTrash(paid, underTrashKeys, effect.cost.underAnySigniTrash.count);
      if (!anyPaid) { ctx.io.setLoading(false); return; }
      paid = {
        ...anyPaid.state,
        last_cost_trashed_cards: [...(paid.last_cost_trashed_cards ?? []), ...anyPaid.moved],
      };
    }
    // 🆕**exceed**（§5.7 `S-31` ② 第5段・`WXDi-P07-050-E3`「【起】エクシード４：」ほか）＝
    //   🔴**シグニの【起】にもエクシードのコストが在る**（ルリグ専用ではない）のに、この経路には
    //   支払いが1行も無く**ルリグの下を1枚も失わずに撃てた**。
    //   ⚠支払いは**ルリグ【起】と同じ関数**（`paySelectedExceed`＝色指定もここで検算される）。
    //   🆕2026-12-13＝**画面で選んだカードを置く**（`SigniActivatedModal`）。選ばなかったとき・CPU は
    //   色指定を満たして下から（`autoExceedIndices`＝ルリグ【起】の既定と同じ）。
    //   🔴旧＝選択UIが無く常に下から n 枚＝**色指定があると下の色が合わないだけで黙って撃てなかった**。
    let exceedPaidCardsAct: string[] = [];
    if (effect.cost?.exceed) {
      const exceedPaid = paySelectedExceed(
        paid, effect.cost.exceed,
        exceedIndicesOfPicks(paid, sel.exceedPicks, effect.cost.exceed)
          ?? autoExceedIndices(paid, effect.cost.exceed, effect.cost.exceedColors, ctx.cardMap)
          ?? new Set<number>(),
        effect.cost.exceedColors, ctx.cardMap,
      );
      if (!exceedPaid) { ctx.io.setLoading(false); return; }
      exceedPaidCardsAct = exceedPaidCardsOf(paid, exceedPaid);
      paid = exceedPaid;
    }
    // 🆕**multiZoneExile**（§5.7 `S-31` ② 第5段・`WXDi-P13-089-E3`）＝「手札とエナゾーンとトラッシュにある
    //   《X》を１枚**ずつ**ゲームから除外する：」。🔴**提示ゲートだけが在って支払いが無かった**
    //   （§5.3 の `multiZoneExileAffordable` は入れたのに、支払い地点を付け忘れていた）。
    if (effect.cost?.multiZoneExile) {
      const mzPaid = payMultiZoneExileCost(paid, effect.cost.multiZoneExile, ctx.cardMap);
      if (!mzPaid) { ctx.io.setLoading(false); return; }
      paid = mzPaid.state;
    }
    // 🆕**selfToDeckBottom**（§5.7 `S-31` ② 第4段・`WXK10-043-E2`／`WXDi-P08-062-E2`）＝
    //   「このシグニを場から**デッキの一番下**に置く：」。🔴**この経路に支払いが1行も無く踏み倒せた**
    //   （`trash_self`／`bounceSelf`／`fieldExileSelf` と**行き先だけが違う**兄弟なのに、ここだけ抜けていた）。
    //   ⚠離場処理は同じ `removeFromField`（下敷き・チャーム・アクセの後始末を落とさない）。
    if (effect.cost?.selfToDeckBottom) {
      const afterRemoveD = removeFromField(cardNum, paid);
      paid = { ...afterRemoveD, deck: [...afterRemoveD.deck, cardNum] };
    }
    // 🆕**chargeCounterRemove**（§5.7 `S-31` ② 第4段・`WX17-034`＝【貯菌】）＝
    //   「この上から【貯菌】N つを取り除く：」。🔴**支払いも提示の検算も無かった**＝
    //   **カウンターが0個でも撃てた**（＝「相手のシグニ1体をトラッシュ」がコストなしで無限に撃てる）。
    if (effect.cost?.chargeCounterRemove) {
      const zoneIdxC = paid.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
      const chokkin = [...(paid.field.signi_chokkin ?? [0, 0, 0])];
      if (zoneIdxC < 0 || (chokkin[zoneIdxC] ?? 0) < effect.cost.chargeCounterRemove) { ctx.io.setLoading(false); return; }
      chokkin[zoneIdxC] -= effect.cost.chargeCounterRemove;
      paid = { ...paid, field: { ...paid.field, signi_chokkin: chokkin } };
    }
    // 🆕**deckTrash**（§5.7 `S-31` ② 第3段・`SPK01-06-E1` ほか live 9効果）＝
    //   🔴**この経路にも支払いが1行も無かった**＝人間も CPU も踏み倒して撃てていた。
    //   ⚠支払いは `payDeckTrashCost` 1本（ルリグ【起】と同じ関数＝写経しない）。
    if (effect.cost?.deckTrash) {
      const dtPaid = payDeckTrashCost(paid, effect.cost.deckTrash, effect.cost.deckTrashFromBottom);
      if (!dtPaid) return;
      paid = dtPaid.state;
      if (dtPaid.log) costLogs.push(dtPaid.log);
    }
    // charmTrashVariable: チャームを可変枚数トラッシュ（プレイヤーが選択した枚数）
    const charmVarActCost = effect.cost?.charmTrashVariable;
    if (charmVarActCost) {
      const n = charmTrashVarCount;
      if (n < charmVarActCost.min) return;
      if (n > 0) {
        // 🆕2026-12-13（§5.8 `WXK10-082`）＝どれを置くかはプレイヤーの選択（`sel.charmPicks`・【出】の経路と同じ `payCharmTrash`）。
        //   旧は左のゾーンから順に置いていた（どのシグニの【チャーム】を外すかを選べない）。
        const charmPaidV = payCharmTrash(paid, n, sel.charmPicks);
        if (!charmPaidV) return;
        paid = { ...charmPaidV.state, last_charm_trash_count: n };
      } else {
        paid = { ...paid, last_charm_trash_count: 0 };
      }
    }
    // acceTrash: あなたの【アクセ】N枚をトラッシュ（🆕2026-09-29 どれを置くかはプレイヤーの選択＝`sel.accePicks`）
    const acceTrashNAct = effect.cost?.acceTrash ?? 0;
    if (acceTrashNAct > 0) {
      const accePaid = payAcceTrash(paid, acceTrashNAct, sel.accePicks);
      if (!accePaid) return; // 支払い不能
      paid = accePaid.state;
    }
    // fieldBanish: 場のシグニをコストで**バニッシュ**（§5.3 `O-67`・`WX05-044-E1`）。
    // 🔴**行き先はエナゾーン**＝下の `fieldTrash` ブロック（トラッシュ送り）へ落とすと資源を失う。
    // ⚠ゾーン選択 state は `fieldTrashZones` を共用する（parser は両キーを同時に立てない）。
    // ⚠支払ったカードは `last_cost_trashed_cards` に載せない（トラッシュ由来として観測されるため）。
    const fieldBanishCostAct = effect.cost?.fieldBanish;
    if (fieldBanishCostAct) {
      const fbPaidAct = payFieldBanishCost({
        my: paid, op, zones: fieldTrashZones, cost: fieldBanishCostAct,
        cardMap: ctx.cardMap, turnPhase: ctx.bs.turn_phase as import('../../../types').TurnPhase,
      });
      if (!fbPaidAct) { ctx.io.setLoading(false); return; } // 支払い不能（UI側でも無効化済み）
      paid = fbPaidAct.state;
    }
    // 🆕fieldToDeckTop: 場のシグニをコストで**デッキの一番上**へ（§5.3 `O-256`・`WXK10-057-E2`）。
    // 🔴**行き先が違う**＝下の `fieldTrash` ブロック（トラッシュ送り）へ落とすと資源を失う。
    // ⚠ゾーン選択 state は `fieldTrashZones` を共用する（parser は3キーを同時に立てない）。
    const fieldToDeckTopCostAct = effect.cost?.fieldToDeckTop;
    if (fieldToDeckTopCostAct) {
      const ftdPaidAct = payFieldToDeckTopCost({
        my: paid, zones: fieldTrashZones, cost: fieldToDeckTopCostAct, cardMap: ctx.cardMap,
      });
      if (!ftdPaidAct) { ctx.io.setLoading(false); return; } // 支払い不能（UI側でも無効化済み）
      paid = ftdPaidAct.state;
      costLogs.push(...ftdPaidAct.logs);
    }
    // fieldTrash: 場のシグニをコストでトラッシュ（チャーム/アクセも一緒に。WX03-035「他の＜古代兵器＞のシグニ1体を場からトラッシュ」等）
    // ⚠支払いは `payFieldTrashCost` 1本（§5.3 `O-271` で funnel 化）＝写経すると軸が割れる。
    if (!fieldBanishCostAct && !fieldToDeckTopCostAct && fieldTrashZones.size > 0) {
      paid = payFieldTrashCost({ state: paid, zones: fieldTrashZones, cost: effect.cost, cardMap: ctx.cardMap, effectivePowers: ctx.effectivePowers }).state;
    }
    // beat_signi: シグニを【ビート】にするコスト（自動選択・近似。beat_zone へ移し ON_BECOME_BEAT 用フラグを積む）
    if (beatSigniCostCount(effect.cost?.beat_signi) > 0) {
      const beatPayA = payBeatSigniCost(paid, cardNum, ctx.cardMap, effect.cost!.beat_signi!, [...beatZones]);
      if (!beatPayA.ok) { ctx.io.setLoading(false); return; } // 支払い不能（対象不足）
      paid = beatPayA.state;
    }
    // lrigDown: アップ状態のルリグをダウン（センター→アシストL→Rの順で自動支払い）。
    // 【出】経路（executeSigniOnPlayCost:11298）と同型。⚠ここが無いと【起】の
    // 《アップ状態の〜ルリグN体をダウンする》コストが丸ごと素通りする（タスク12(cviii)）。
    const lrigDownCostAct = effect.cost?.lrigDown;
    if (lrigDownCostAct) {
      const lrigPaidAct = payLrigDownCost(paid, lrigDownCostAct, ctx.cardMap, sel.lrigDownPicks);
      if (!lrigPaidAct) return; // 支払い不能（UI側でも無効化済み）
      paid = lrigPaidAct.state;
    }
    // GRANT_TURN_TRIGGER_3RD_DOWN: 植物シグニがdown_selfコストでダウンした回数を追跡
    let plant3rdDownTriggerEntry: StackEntry | null = null;
    if (effect.cost?.down_self && my.turn_trigger_3rd_plant_down) {
      const signiCard3D = ctx.cardMap.get(cardNum);
      if (signiCard3D?.CardClass?.includes('植物')) {
        const newPlantDownCount = (my.turn_plant_down_count ?? 0) + 1;
        paid = { ...paid, turn_plant_down_count: newPlantDownCount };
        if (newPlantDownCount === 3) {
          const banishEff3D: import('../../../types/effects').CardEffect = {
            effectId: `plant_3rd_down_${generateUUID()}`,
            effectType: 'ACTIVATED',
            duration: 'INSTANT',
            action: {
              type: 'SEQUENCE',
              steps: [
                { type: 'BANISH', target: { type: 'SIGNI', owner: 'opponent', count: 1 } } as import('../../../types/effects').BanishAction,
                { type: 'TRANSFER_TO_HAND', source: { type: 'ENERGY_CARD', owner: 'self', count: 1 } } as import('../../../types/effects').TransferToHandAction,
                { type: 'DRAW', owner: 'self', count: 1 } as import('../../../types/effects').DrawAction,
              ],
            } as import('../../../types/effects').SequenceAction,
          };
          plant3rdDownTriggerEntry = {
            id: generateUUID(),
            playerId: p.actorId,
            cardNum,
            effectId: banishEff3D.effectId,
            label: `${ctx.cardMap.get(cardNum)?.CardName ?? cardNum} 植物3回目ダウン：相手シグニ1体バニッシュ`,
            effect: banishEff3D,
          };
        }
      }
    }
    // 効果をスタックに積む
    const cardName = ctx.cardMap.get(cardNum)?.CardName ?? cardNum;
    const entry: StackEntry = {
      id: generateUUID(),
      playerId: p.actorId,
      cardNum,
      effectId: effect.effectId,
      label: `${cardName} の【起】効果`,
      effect,
    };
    const stackEntries: StackEntry[] = plant3rdDownTriggerEntry
      ? [entry, plant3rdDownTriggerEntry]
      : [entry];
    // ON_DISCARDED_AS_COST / ON_HAND_DISCARDED: 【起】コストで手札を捨てた場合のトリガー
    const allDiscardedForTrigger = [...discardedCards, ...discardAllCards, ...discardVarCards];
    if (allDiscardedForTrigger.length > 0) {
      const { entries: hdEntries, usedLimitIds } = pureCollectHandDiscardTriggers(ctx.trigCtx(), 
        allDiscardedForTrigger, paid, p.actorId, true,
        op, p.opponentId, cardNum, undefined, undefined);
      stackEntries.push(...hdEntries);
      if (usedLimitIds.length > 0) {
        paid = { ...paid, actions_done: [...(paid.actions_done ?? []), ...usedLimitIds] };
      }
    }
    // ON_COIN_PAID（C1 配線・シグニ【起】《コイン》）: コインを支払った場合に反応【自】を積む。
    if (coinCostAct > 0) {
      const actCoin = pureCollectCoinPaidTriggers(ctx.trigCtx(), p.actorId, paid, op);
      stackEntries.push(...actCoin.entries);
      paid = applyCoinPaidUsed(paid, actCoin); // 《ターン1回/2回》消化を永続化（続き106）
    }
    // ON_EXCEED_COST＝エクシードのコストで誘発する【自】（`exceedCostTriggers.ts`＝全入口で同じ関数）。
    const exceedTrigAct = collectExceedCostTriggers({ effectsMap: ctx.effectsMap, cardMap: ctx.cardMap },
      p.actorId, p.actorId === ctx.bs.active_user_id, exceedPaidCardsAct, paid, op);
    stackEntries.push(...exceedTrigAct.entries);
    paid = applyExceedCostUsed(paid, exceedTrigAct);
    // コストで場を離れた・ダウンした等の誘発（`costBoardTriggers.ts`＝全入口で同じ関数）。
    const costBoard = withCostBoardTriggers(ctx.trigCtx(), { before: my, paid, opponent: newOpVirusState ?? op, actorId: p.actorId, activatedAbility: true });
    paid = costBoard.paid;
    stackEntries.push(...costBoard.entries);
    const oppAfterCost = newOpVirusState || costBoard.opponent !== op ? costBoard.opponent : undefined;
    const turnPlayerId = ctx.bs.active_user_id ?? p.actorId;
    const existingStack = ctx.bs?.effect_stack ?? null;
    const newStack = existingStack
      ? pushToStack(existingStack, stackEntries)
      : initStack(turnPlayerId, stackEntries);
    const stateKey = p.actorKey;
    const oppStateKey: 'host_state' | 'guest_state' = p.actorKey === 'host_state' ? 'guest_state' : 'host_state';
    // ウィルス除去が起きた場合のみ自状態にマーカーを立てる（旧：payload を後から差し替えていた）
    if (newOpVirusState) paid = { ...paid, opp_virus_removed_just: addVirusJust(paid.opp_virus_removed_just, removeVirusNAct) };
    // 🆕2026-12-15＝コストでトラッシュに置いた札の名前もログに出す。
    const namedCostLogs = costLogLines(my, paid, costLogs, ctx.cardMap);
    if (namedCostLogs.length > 0) ctx.io.appendLogs(namedCostLogs);
    await ctx.io.commit(reduceBattle(ctx.bs, {
      type: 'WRITE_STATE', myKey: stateKey, myState: paid, effectStack: newStack, clearPending: true,
      opp: oppAfterCost ? { key: oppStateKey, state: oppAfterCost } : undefined,
    }));
  } finally {
    ctx.io.setLoading(false);
  }
};
