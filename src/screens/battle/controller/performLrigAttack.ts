import { attackEnergyPayment } from '../cost/attackEnergyPayment';
import { centerLrigAbilitiesLost } from '../../../engine/abilityStamps';
import { usageIdOf } from '../../../engine/usageKey';
import { moveLrigAttackNegateImmuneToAttack } from '../phase/turnScopedState';
import { collectCopiedLrigAutoEffects, collectLrigGrantedEffects, collectOppLrigAttackExtraCost } from '../../../engine/effectEngine';
import { initStack, pushToStack } from '../../../engine/effectStack';
import { attackingLrigPrintedEffects, collectAllyLrigAttackTriggers as pureCollectAllyLrigAttackTriggers, collectLrigAttackDefenderTriggers as pureCollectLrigAttackDefenderTriggers } from '../../../engine/triggerCollect';
import { type PlayerState, type StackEntry } from '../../../types';
import { type LrigAttackSlot, assistLrigAttackableSlots, lrigSlotTop, markLrigSlotDown } from '../attack/assistLrigAttack';
import { canPayLrigAttackFieldTrashCost, deterministicLrigAttackFieldTrashZones, payLrigAttackFieldTrashCost } from '../cost/attackFieldTrashCost';
import { type NegateEscapeChoice, resolveDeclaredAttackNegation } from '../attack/attackNegation';
import { generateUUID } from '../battleUtils';
import { reduceBattle } from './battleController';
import { isEnergyPayBlocked } from '../cost/energyPaySource';
import { collectAttackingLrigGrantedAutos, consumeTriggeredGrantedAutos } from '../effects/grantedAuto';
import { centerLrigAttackBlock, isLrigGrantedCannotAttack } from '../gate/lrigAttackGate';
import { lrigAttackBanCost } from '../gate/signiAttackBan';
import type { PerformCtx } from './performCtx';

/**
 * ルリグアタックの実行（人間・CPU 共通）。
 * 🆕§5.7 `S-5c` 第2段（2026-09-18）＝`BattleScreen` から**逐語で移設**し、I/O（`commit`／`appendLogs`／`setLoading`）と
 *   材料（`PerformCtx`）を注入にした。⚠**可否の判定はここに書かない**（`centerLrigAttackBlock`／`lrigAttackCostInfo`）。
 */
const lrigAttackCostInfo = (ctx: PerformCtx) => (
  my: PlayerState, op: PlayerState, lrigNum: string | null | undefined,
): { blocked: boolean; colorless: number; fieldTrash: number } => {
  const banCost = lrigAttackBanCost(my, lrigNum, ctx.cardMap, { defender: op, effectsMap: ctx.effectsMap });
  // 解除できない ban（「アタックできない」だけ）が掛かっている＝どれだけ払っても不可。
  if (banCost === null) return { blocked: true, colorless: 0, fieldTrash: 0 };
  const colorless = collectOppLrigAttackExtraCost(op, my, ctx.cardMap, ctx.effectsMap, false) + banCost.colorless;
  // 🆕**「あなたのシグニN体を場からトラッシュに置かないかぎり」**（§5.3 `O-222`・`WX24-P3-049-E1`）。
  // ⚠**払えるかどうかも同じ関数で見る**＝盤面にシグニが足りなければアタック不可
  //   （押せるのに無反応＝§6.4 `O-18` にしない）。
  const fieldTrash = banCost.fieldTrash;
  // 「手札をN枚捨てないかぎり」のルリグ版は**母集団0**（原文はいずれもシグニ）。
  // 万一生えたら支払いUIが無いので過少側（アタック不可）に倒す＝無言で無視しない。
  // §5.3 `O-371`＝《無》の前払いは `buildEnergyPayPool` を通らない＝「1以上のエナコストを支払えない」はここで見る。
  const blocked = banCost.handDiscard > 0
    || my.energy.length < colorless
    || (colorless > 0 && isEnergyPayBlocked(my, ctx.bs?.turn_phase ?? 'ATTACK_LRIG'))
    || !canPayLrigAttackFieldTrashCost(my, fieldTrash, ctx.cardMap);
  return { blocked, colorless, fieldTrash };
};

// ルリグアタックの実行（人間・CPU共通）: アタッカーのルリグをダウンし防御側にガード応答を要求。
// アタック不可（ドライブ状態・無効化等）の場合は状態を変えずに false を返す
export const performLrigAttack = async (p: {
  attacker: PlayerState; defender: PlayerState;
  attackerId: string;
  attackerKey: 'host_state' | 'guest_state';
  /**
   * アタック元のルリグ枠（省略＝センター）。`assist_l`/`assist_r` は `ASSIST_LRIG_ATTACK_THIS_TURN`
   * が立っているターンだけ到達する（§6.4 A群・続き427）。
   * ⚠**センター専用の判定・収集はアシストでは飛ばす**＝`lrig_has_attacked`（センターの1回制限）、
   *   ドライブ状態（ルリグに乗っているシグニ）、センタールリグ付与ストア由来の ON_ATTACK_LRIG。
   *   ここを共有すると「アシストがアタックしたらセンターも撃てなくなる」等の別バグになる。
   */
  slot?: LrigAttackSlot;
  /**
   * 🆕**「シグニN体を場からトラッシュに置かないかぎりアタックできない」の支払い**（§5.3 `O-222`）。
   * 人間はモーダルで選んだゾーン、CPU は `deterministicLrigAttackFieldTrashZones` が決める。
   * ⚠**未指定なら CPU 規約（盤面左から）で自動選択する**＝ここを素通りさせると
   *   「払わずにアタックできる」無言の過少コストになる。
   */
  attackFieldTrashZones?: number[];
  /**
   * 🆕§5.7 `S-5c` 第2段＝**無効化の回避UI（手札を捨てて逃げる）を開く**。
   * ⚠**画面だけが渡す**＝CPU・ヘッドレスは渡さない（元々 `attackerId === userId` のときしか開かないので挙動は同じ）。
   */
  openNegateEscape?: (a: { zoneIndex: number; cardNum: string; count: number; attackEnergyPicks?: string[] }) => void;
  /** 🆕2026-12-24＝《無》のアタックコストを払うエナ（人間の選択・省略＝エナの末尾から）。 */
  attackEnergyPicks?: string[];
  /** 払うエナを選ぶ画面を開く（画面だけが渡す。エナが必要数より多いときに呼び、アタックはやり直す）。 */
  openAttackEnergyPayment?: (a: { cardNum: string; count: number }) => void;
  /** 上の選択の結果（再入時に渡す）。 */
  negateEscape?: NegateEscapeChoice;
}, ctx: PerformCtx): Promise<boolean> => {
  const { attacker: declaredMy, defender: declaredOp, attackerId } = p;
  let my = declaredMy;
  const slot: LrigAttackSlot = p.slot ?? 'center';
  const isCenterAttack = slot === 'center';
  // 🆕**§5.3 `O-366`（2026-09-14）＝センターのアタック可否は `centerLrigAttackBlock` の1本に寄せた。**
  //   🔴従来ここには `if (my.lrig_has_attacked) return false;` が在り、
  //     **効果でアップされても再アタックできない**＝再アタック系 live 20効果が真 no-op だった。
  //   ⚠**アクション一覧（下の `getLrigActions`）と必ず同じ関数を通す**＝
  //     片方だけ塞がっていたせいで「ボタンは出るが押しても無反応」（§6.4 `O-18`）になっていた。
  if (isCenterAttack && centerLrigAttackBlock(my) !== null) return false;
  if (!isCenterAttack && !assistLrigAttackableSlots(my, ctx.cardMap).includes(slot)) return false;
  if (declaredOp.field.lrig_attacked) return false; // ガード応答待ち中
  const myLrigNumLA = lrigSlotTop(my, slot);
  const allowDriveAttack = !!(myLrigNumLA && (ctx.effectsMap.get(myLrigNumLA) ?? []).some(e =>
    e.effectType === 'CONTINUOUS' &&
    (e.action as import('../../../types/effects').StubAction).type === 'STUB' &&
    (e.action as import('../../../types/effects').StubAction).id === 'ALLOW_ATTACK_WHILE_DRIVE',
  ));
  if (isCenterAttack && (my.lrig_riding_signi?.length ?? 0) > 0 && !allowDriveAttack) return false; // ドライブ状態：ルリグはアタックできない
  // keyword_grants で「アタックできない」が付与されている場合アタック不可
  if (myLrigNumLA && isLrigGrantedCannotAttack(my, myLrigNumLA)) return false;
  // 《無》×N の前払い（§6.4 O-28）＝払えないならアタックそのものが成立しない。
  const lrigCostLA = lrigAttackCostInfo(ctx)(my, declaredOp, myLrigNumLA);
  if (lrigCostLA.blocked) return false;
  // 🔴2026-12-24＝《無》のコストをどのエナで払うかは持ち主が選ぶ（旧＝エナの末尾から自動）。
  if (p.openAttackEnergyPayment && !p.attackEnergyPicks && attackerId === ctx.userId
    && lrigCostLA.colorless > 0 && my.energy.length > lrigCostLA.colorless) {
    p.openAttackEnergyPayment({ cardNum: myLrigNumLA ?? '', count: lrigCostLA.colorless });
    return false;
  }
  // 🆕2026-12-21＝前もって登録された無効化は**宣言を止めない**＝アタック時の能力を発動させてから
  //   `resolveLrigAttackContinuation` が止める（ガードステップもダメージも無い）。説明は `resolveDeclaredAttackNegation`。
  // ⚠回避モーダルを開けるのは自分のアタックのときだけ。CPU/リモート側のアタックは払わず無効化を受け入れる。
  const negation = resolveDeclaredAttackNegation(declaredMy, declaredOp, {
    cardNum: myLrigNumLA ?? '', kind: isCenterAttack ? 'lrig' : 'assist', escape: p.negateEscape,
  });
  if (negation.escapeDiscard && declaredMy.hand.length >= negation.escapeDiscard && attackerId === ctx.userId && p.openNegateEscape) {
    p.openNegateEscape({ zoneIndex: -1, cardNum: myLrigNumLA!, count: negation.escapeDiscard, attackEnergyPicks: p.attackEnergyPicks });
    return false;
  }
  my = negation.attacker;
  const op = negation.defender;
  ctx.io.setLoading(true);
  try {
    const myKey = p.attackerKey;
    const lrigNum = myLrigNumLA ?? '';
    const lrigName = ctx.cardMap.get(lrigNum)?.CardName ?? 'ルリグ';
    // 《無》の前払い（OPP_LRIG_ATTACK_COST＋付与された ban）＝可否は上の `lrigAttackCostInfo` で判定済み。
    // ⚠ここは引き落としだけ（続き490 の「判定と引き落としを別軸にしない」と同じ規約）。
    const lrigAttackExtraCost = lrigCostLA.colorless;
    let myEnergyAfterAttack = my.energy;
    // 🔴2026-10-24＝**払ったエナはトラッシュへ**。旧＝エナから外すだけで置き場が無く、カードが消えていた
    //   （ディーバの CPU デッキ総当たりの消滅（VANISH）＝スフィンクス2体の「《無》を支払わないかぎりアタックできない」を払った2枚）。
    let lrigAttackPaidEnergy: string[] = [];
    if (lrigAttackExtraCost > 0) {
      const removed = attackEnergyPayment(my.energy, lrigAttackExtraCost, p.attackEnergyPicks);
      lrigAttackPaidEnergy = removed;
      myEnergyAfterAttack = my.energy.filter(n => !removed.includes(n));
      ctx.io.appendLogs([`ルリグアタック追加コスト（《無》×${lrigAttackExtraCost}）消費：${removed.map(n=>ctx.cardMap.get(n)?.CardName??n).join('、')}`]);
    }
    // 🆕**場のシグニN体を場からトラッシュに置く解除コスト**（§5.3 `O-222`・`WX24-P3-049-E1`）。
    // ⚠**引き落としだけ**＝可否は上の `lrigAttackCostInfo` が判定済み（判定と引き落としを別軸にしない）。
    // ⚠**払えなければアタックを成立させない**（`null` は fail-closed）。
    let myAfterFieldTrash = my;
    if (lrigCostLA.fieldTrash > 0) {
      const zonesLA = p.attackFieldTrashZones
        ?? deterministicLrigAttackFieldTrashZones(my, lrigCostLA.fieldTrash, ctx.cardMap);
      const paid = payLrigAttackFieldTrashCost(my, lrigCostLA.fieldTrash, zonesLA, ctx.cardMap);
      if (!paid) return false;
      myAfterFieldTrash = paid.state;
      ctx.io.appendLogs([`ルリグアタック解除コスト（シグニ${lrigCostLA.fieldTrash}体）トラッシュ：${paid.trashedSigniNums.map(n=>ctx.cardMap.get(n)?.CardName??n).join('、')}`]);
    }
    ctx.io.appendLogs([`${lrigName}がアタック`]);
    let attackedMyState: PlayerState = {
      ...myAfterFieldTrash, energy: myEnergyAfterAttack,
      ...(lrigAttackPaidEnergy.length > 0 ? { trash: [...myAfterFieldTrash.trash, ...lrigAttackPaidEnergy] } : {}),
      ...(isCenterAttack ? { lrig_has_attacked: true } : {}),
      // 🆕§5.3 `O-236`＝上限つきのときは回数も数える（上限が無い日は書かない＝既存の挙動を汚さない）。
      ...(isCenterAttack && my.lrig_attack_limit_this_turn !== undefined
        ? { lrig_attack_count_this_turn: (my.lrig_attack_count_this_turn ?? 0) + 1 } : {}),
      field: markLrigSlotDown(myAfterFieldTrash, slot),
    };
    // 🆕§5.3 `O-555`(l)＝「次にこのルリグがアタックしたとき、そのアタックは無効にならず」＝予約をこのアタックの印へ移す
    //   （次の宣言で上書き＝1回だけ）。旧＝ターン中ずっと無効にならなかった。
    if (isCenterAttack) attackedMyState = moveLrigAttackNegateImmuneToAttack(attackedMyState);
    // pending_lrig_attack: true でON_ATTACK_LRIG解決後にガード応答（lrig_attacked）をセット
    // ⚠攻撃元カードも一緒に運ぶ＝ダメージ解決（ダブル/トリプルクラッシュ判定）が
    //   「攻撃側＝センタールリグ」と決め打てなくなったため（アシストのアタック・続き427）。
    let newMyState: PlayerState = { ...attackedMyState, pending_lrig_attack: true, pending_lrig_attack_num: lrigNum,
      ...(negation.negated ? { cancel_current_lrig_attack: true } : {}) };
    // lrig_attacked は ON_ATTACK_LRIG 解決後にセット（スタック解決後の useEffect で対応）

    // ON_ATTACK_LRIG AUTO トリガー収集（ルリグカード自身の効果 + スペル付与の能力 + COPY_LRIG_NAME_ABILITYコピー効果）
    const lrigCardEffects = attackingLrigPrintedEffects(ctx.trigCtx(), newMyState, lrigNum);
    // 🆕2026-10-24（第579）＝《ターン1回／2回》の消費を書く（シグニのアタックと同じ＝`attackerSelfUsedIds`）。
    const lrigSelfUsed = lrigCardEffects.filter(e => e.usageLimit === 'once_per_turn' || e.usageLimit === 'twice_per_turn').map(usageIdOf);
    if (lrigSelfUsed.length > 0) newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...lrigSelfUsed] };
    // ⚠**付与ストア／コピー／CONTINUOUS 付与はいずれも「センタールリグの能力」**なので、
    //   アシストルリグのアタックでは収集しない（収集すると同じ能力がアシストのアタックでも
    //   撃てる過剰実行になる）。アシストは**そのカード自身の** ON_ATTACK_LRIG だけが発火する。
    const grantedAttack = isCenterAttack
      ? collectAttackingLrigGrantedAutos(newMyState, attackerId, lrigNum, generateUUID)
      : { entries: [] as StackEntry[], triggered: [], usedIds: [] as string[] };
    newMyState = consumeTriggeredGrantedAutos(newMyState, grantedAttack.triggered);
    if (grantedAttack.usedIds.length > 0) {
      newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...grantedAttack.usedIds] };
    }
    const copiedAutoEffects = (isCenterAttack ? collectCopiedLrigAutoEffects(my, ctx.cardMap, ctx.effectsMap, op, true) : [])
      .filter(e => e.timing?.includes('ON_ATTACK_LRIG') && e.triggerScope !== 'any_opp');
    // CONTINUOUS GRANT_LRIG_ABILITY（場のシグニ/キーが「あなたのセンタールリグは『【自】…』を得る」を宣言）由来の
    // ON_ATTACK_LRIG 付与能力（WXDi-P05-032 等）。lrig_granted_auto_effects（実行時付与）とは別ソース。
    // ⚠triggerScope:'any_opp'（「**対戦相手の**センタールリグがアタックしたとき」）は防御側の能力なので
    //   アタック側では拾わない（下の collectLrigAttackDefenderTriggers が担当。タスク12(l)＝WDK04-006）。
    // 🔴2026-12-27＝能力を失っているルリグは持たない（旧＝ここだけ見ておらず、能力を失わせても発動した）。
    const contGrantedLrigEffects = (isCenterAttack && !centerLrigAbilitiesLost(my) ? collectLrigGrantedEffects(my, op, true, ctx.effectsMap, ctx.cardMap) : [])
      .filter(e => e.effectType === 'AUTO' && e.timing?.includes('ON_ATTACK_LRIG')
        && (e.triggerScope ?? 'self') !== 'any_opp');
    const otherAttackEffects = [...copiedAutoEffects, ...contGrantedLrigEffects];
    // 防御側の付与AUTO（「対戦相手のルリグがアタックしたとき」＝any_opp/any scope・タスク12(xlvii)）。
    // アタック側とは playerId も usageLimit の書き戻し先も異なるため、別の entries として結合する。
    const defenderKey: 'host_state' | 'guest_state' = myKey === 'host_state' ? 'guest_state' : 'host_state';
    const defenderId = attackerId === ctx.bs.host_id ? ctx.bs.guest_id : ctx.bs.host_id;
    const defRes = pureCollectLrigAttackDefenderTriggers(ctx.trigCtx(), op, defenderId,
      centerLrigAbilitiesLost(op) ? [] : collectLrigGrantedEffects(op, my, false, ctx.effectsMap, ctx.cardMap), lrigNum);
    // ⚠無効化の窓を数えた（`op !== declaredOp`）ときも防御側を書く。
    const defenderUsed = defRes.usedIds.length > 0
      ? { key: defenderKey, state: { ...op, actions_done: [...(op.actions_done ?? []), ...defRes.usedIds] } }
      : op !== declaredOp ? { key: defenderKey, state: op } : undefined;
    const attackerEntries: StackEntry[] = [...lrigCardEffects.map(e => ({
      id: generateUUID(),
      playerId: attackerId,
      cardNum: lrigNum,
      effectId: e.effectId,
      label: `${lrigName} の【自】効果（アタック時）`,
      effect: e,
      triggeringCardNum: lrigNum,
    } satisfies StackEntry)), ...grantedAttack.entries, ...otherAttackEffects.map(e => ({
      id: generateUUID(),
      playerId: attackerId,
      cardNum: lrigNum,
      effectId: e.effectId,
      label: `${lrigName} の【自】効果（アタック時）`,
      effect: e,
    } satisfies StackEntry))];
    // アタック側の**味方カード**（場のシグニ／アシストルリグ）が持つ「あなたのルリグがアタックしたとき」
    // ＝§3 (cxxviii)・続き475d で新設。上の4本はいずれも「ルリグ自身の能力」しか見ないので、
    // この経路が無いと 18効果（17枚がシグニ）が丸ごと拾われない。
    const allyRes = pureCollectAllyLrigAttackTriggers(ctx.trigCtx(), newMyState, attackerId, lrigNum, op);
    if (allyRes.usedIds.length > 0) {
      newMyState = { ...newMyState, actions_done: [...(newMyState.actions_done ?? []), ...allyRes.usedIds] };
    }
    const entries: StackEntry[] = [...attackerEntries, ...allyRes.entries, ...defRes.entries];
    const existingStackLA = ctx.bs.effect_stack ?? null;
    await ctx.io.commit(reduceBattle(ctx.bs, {
      type: 'WRITE_STATE', myKey, myState: newMyState, opp: defenderUsed,
      effectStack: entries.length > 0
        ? (existingStackLA ? pushToStack(existingStackLA, entries) : initStack(ctx.bs.active_user_id ?? attackerId, entries))
        : undefined,
    }));
    return true;
  } finally {
    ctx.io.setLoading(false);
  }
};
