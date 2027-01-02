import { isSigniCard } from '../../../utils/cardType';
import { usageIdOf, usedCount } from '../../../engine/usageKey';
import type { CardData, PendingSpell, PlayerState, TurnPhase } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { getCardNum, cardOf } from '../../../engine/effectExecutor';
import { evalUseCondition } from '../../../engine/effectExecutor';
import { canUseArtsCondition, isPieceCardType } from '../battleUtils';
import { pieceLrigCountOk } from '../gate/keyPieceUseGate';
import { findCounterSpellMaxCost, parseGrowCost } from '../cost/costs';
import { meetsRestriction } from './growLogic';
import { hasIgnoreLrigRestriction, isArtsUseBlockedFor, listBorrowedArts } from '../gate/artsUseGate';
import { calcContinuousBlockedActions } from '../../../engine/effectEngine';
import { cardNameUseBlocked } from '../gate/cardNameUseBlock';
import { collectPieceCutinCandidates } from './pieceCutin';
import { canPayUnderSelfTrash } from '../cost/underAnySigniCost';
import { collectGrantedLrigEffects, effectiveCoinCost } from '../gate/lrigActivateGate';
import { getSpellCutinResonaCandidates } from './resonaSummon';
import type { CutinCandidate } from '../modals/types';
import { choiceTextOf } from '../ui/effectSourceInfo';
import { condAll } from '../../../engine/effectConditions';

/**
 * 🆕**スペル／ピースのカットイン候補**（§5.6 `C-10`・2026-09-22）＝
 * `BattleScreen.tsx` の `cutinCandidates`（149行の `useMemo`）を**逐語で移設**し、
 * **応答者をパラメータ化**した（`performArts` / `performSigniActivated` と同じやり方＝DESIGN §4）。
 *
 * 🔴**なぜ要るか**＝旧はこの式が**画面の「自分」（＝人間）専用**だったので、
 *   **CPU はカットイン窓で常にパスするしかなかった**（`cpuTurn.ts` の「人間のスペルに対してCPUは常にパス」）。
 *   📏実測（2026-09-22）＝カットインできる札は **61カード**、**ユーザー作27デッキ中7デッキ**が持つ
 *   （A/B に入る `WD13`・`ケトッシー軸` を含む）＝**測れる穴**。
 *
 * ⚠**判定はここに集約する**（人間の画面も CPU も同じ関数を呼ぶ）＝
 *   写経すると「人間には出るのに CPU には出ない」型の無言のズレになる。
 */
export interface CutinCandidateInput {
  /** 応答する側（＝カットインを使うかもしれないプレイヤー）。 */
  my: PlayerState;
  /** スペル／ピースを使った側。 */
  op: PlayerState;
  /** 応答者の user id（`pendingSpell.caster_id` と比べる）。 */
  responderId: string;
  pendingSpell: PendingSpell | null | undefined;
  hostState: PlayerState;
  guestState: PlayerState;
  hostId: string;
  turnPhase: TurnPhase | string | null | undefined;
  isMyTurn: boolean;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
  effectivePowers?: Map<string, number>;
  /** 応答者のルリグクラス（`meetsRestriction` に渡す）。 */
  lrigClass: string;
}

/**
 * 🆕2026-12-12＝カットイン窓で使う【起】の《ターン１回／２回》《ゲーム１回》。
 *   旧＝この窓は回数を見ず・記録もしなかった（`WX22-008-E2`《ターン２回》の打ち消しが無制限）。
 *   判定と記録はキー／ルリグ／シグニの【起】の提示ゲートと同じ台帳（`actions_done`／`game_actions_done`）。
 */
export function activatedUsageExhausted(eff: CardEffect, my: PlayerState): boolean {
  if (eff.usageLimit === 'once_per_turn') return usedCount(my.actions_done, eff) > 0;
  if (eff.usageLimit === 'twice_per_turn') return usedCount(my.actions_done, eff) >= 2;
  if (eff.usageLimit === 'once_per_game') return usedCount(my.game_actions_done, eff) > 0;
  return false;
}

export function recordActivatedUsage(st: PlayerState, eff: CardEffect): PlayerState {
  if (eff.usageLimit === 'once_per_turn' || eff.usageLimit === 'twice_per_turn')
    return { ...st, actions_done: [...(st.actions_done ?? []), usageIdOf(eff)] };
  if (eff.usageLimit === 'once_per_game')
    return { ...st, game_actions_done: [...(st.game_actions_done ?? []), usageIdOf(eff)] };
  return st;
}

export function collectCutinCandidates(p: CutinCandidateInput): CutinCandidate[] {
  if (!p.pendingSpell || p.pendingSpell.caster_id === p.responderId) return [];
  // §6.4 O-10（続き518）＝ピース応答窓。スペル窓とは**候補の出所も打ち消しの意味も違う**ので早期に分岐する。
  if (p.pendingSpell.kind === 'piece') {
    const usedPieceCard = cardOf(p.cardMap, p.pendingSpell.card_num);
    return collectPieceCutinCandidates({
      responder: p.my, caster: p.op, usedPieceCard,
      cardMap: p.cardMap, effectsMap: p.effectsMap, turnPhase: p.turnPhase ?? undefined,
    }).map(c => ({
      kind: 'effect' as const, card: c.card, instanceId: c.instanceId,
      source: 'lrig_deck' as const, effect: c.effect,
      // ⚠打ち消しは**選択肢①を選んだときだけ**なので、窓を閉じる既定挙動としては打ち消さない。
      countersSpell: false,
    }));
  }
  // GRANT_NEXT_SPELL_UNCOUNTERABLE（WX04-008「対戦相手の効果によって打ち消されない」）。
  // 🔴2026-12-16（ユーザー報告）＝**スペルカットインはできる・打ち消しだけが効かない**。旧＝候補を5か所で丸ごと消していた
  //   ＝打ち消しを持たないアーツ（パワー修正など）までカットインで使えなかった。⇒ 候補は残し、最後に全部「打ち消さない」にする
  //   （`performCutinUse` は `countersSpell:false` ならスペルを残す＝パスで解決される）。
  const cutinCasterState = p.pendingSpell.caster_id === p.hostId ? p.hostState : p.guestState;
  const spellUncounterable = !!cutinCasterState.next_spell_uncounterable;
  const pendingSpellCard = p.cardMap.get(p.pendingSpell.card_num);
  const pendingSpellCostTotal = pendingSpellCard
    ? parseGrowCost(pendingSpellCard.Cost).reduce((s, c) => s + c.count, 0)
    : 0;
  const result: CutinCandidate[] = [];

  // 🔴2026-12-04＝アーツの使用封じ（「アーツを使用できない」・1ターンに1回・色限定）とカード名の使用封じ。
  //   旧＝カットイン窓のアーツだけ `checkArtsUse` を通らず、封じられていても使えた（通常の使用と同じ判定を見る）。
  const artsBlockedSelf = calcContinuousBlockedActions(p.my, p.op, p.isMyTurn, p.effectsMap, p.cardMap, p.effectivePowers).forSelf;
  // 🆕2026-12-12＝【起】の封じ（「【起】能力を使用できない」＝`USE_ACT`・「ルリグの【起】能力を…」＝`USE_LRIG_ACT`・
  //   効果1つの封じ）。旧＝カットイン窓の【起】だけ見ていなかった（通常の提示ゲート `canActivateLrigEffect` 等と同じ判定）。
  const actBlocked = (id: string) => (p.my.blocked_actions ?? []).includes(id) || artsBlockedSelf.has(id);
  const activatedBlocked = (eff: CardEffect, lrigAct: boolean, signiAct = false) =>
    actBlocked('USE_ACT') || (signiAct && actBlocked('USE_SIGNI_ACT')) || (lrigAct && actBlocked('USE_LRIG_ACT')) || (p.my.blocked_actions ?? []).includes(eff.effectId);
  // 1. lrig_deck: CSV Timing列に「スペルカットイン」を含むカード
  // 🆕§5.3 `O-586`＝`PR-433` で借りた相手のアーツも「ルリグデッキにあるかのように」候補にする（使用タイミング等は同じ判定）。
  const borrowedCutin = new Map(listBorrowedArts(p.my, p.op, p.cardMap).map(b => [b.instanceId, b.ignoreCostColors]));
  const borrowMark = (id: string) => (borrowedCutin.has(id)
    ? { borrowedFromOppLrigTrash: true, ...(borrowedCutin.get(id) ? { borrowedIgnoreCostColors: true } : {}) } : {});
  [...p.my.lrig_deck.filter((id, i, arr) => arr.indexOf(id) === i), ...borrowedCutin.keys()]
    .forEach(instanceId => {
      const cardNum = getCardNum(instanceId);
      const card = p.cardMap.get(cardNum);
      if (!card || !card.Timing.includes('スペルカットイン')) return;
      // 🆕2026-12-13＝**ピース（`WXDi-P02-006`）はアーツの封じを受けない**（「アーツを使用できない」「一度しかアーツを使用できない」）。
      //   代わりにピースの使用条件（場にルリグが3体）を見る＝通常の使用（`keyPieceUseGate`）と同じ関数。
      const isPieceCut = isPieceCardType(card.Type);
      if (isPieceCut ? !pieceLrigCountOk(card, p.my, p.effectsMap) : isArtsUseBlockedFor(p.my, artsBlockedSelf, card)) return;
      if (cardNameUseBlocked(p.my, card.CardName, card.Type)) return;
      if (!meetsRestriction(card.Restriction, p.lrigClass,
        hasIgnoreLrigRestriction(p.my, p.effectsMap, 'arts', card))) return;
      const effs = p.effectsMap.get(instanceId) ?? p.effectsMap.get(cardNum) ?? [];
      const eff = effs.find(e => e.effectType === 'ACTIVATED');
      if (!canUseArtsCondition(effs, p.my, p.op, p.cardMap, instanceId, p.turnPhase as TurnPhase, p.isMyTurn, p.effectivePowers)) return;
      const dummyEff: import('../../../types/effects').CardEffect = eff ?? {
        effectId: cardNum + '-cutin-dummy',
        effectType: 'ACTIVATED',
        timing: ['SPELL_CUTIN'],
        action: { type: 'COUNTER_SPELL' },
        duration: 'INSTANT',
        mandatory: false,
        parseStatus: 'MANUAL',
      };
      // アンチ・スペル・バツの②は、任意支払いを「このカットインを使う」
      // 選択そのものとして扱う。通常のアーツ使用時は manualEffects の CHOOSE を使う。
      if (cardNum === 'WX24-P3-036' && eff?.action.type === 'CHOOSE') {
        const choiceCount = eff.action.choices.length;
        const counterChoice = eff.action.choices.find(c => c.action.type === 'SEQUENCE'
          && c.action.steps.some(s => s.type === 'COUNTER_SPELL'));
        const modeText = (c: { label: string; action: { type: string } }) => choiceTextOf(c, { cardNum, effectId: eff.effectId }, choiceCount, p.cardMap);
        if (counterChoice) {
          result.push({
            kind: 'effect',
            card, instanceId, source: 'lrig_deck', ...borrowMark(instanceId),
            effect: { ...eff, effectId: `${eff.effectId}-cutin-counter`, action: counterChoice.action },
            additionalColorlessCost: pendingSpellCostTotal,
            countersSpell: true, choiceLabel: modeText(counterChoice),
          });
          // 🆕2026-12-24（アーツの照合）＝①「シグニ１体をダウンする」もスペルカットインで選べる（旧＝②しか出していなかった）。スペルは打ち消さない。
          for (const c of eff.action.choices) {
            if (c === counterChoice) continue;
            result.push({ kind: 'effect', card, instanceId, source: 'lrig_deck', ...borrowMark(instanceId),
              effect: { ...eff, effectId: `${eff.effectId}-cutin-${c.choiceId}`, action: c.action }, countersSpell: false, choiceLabel: modeText(c) });
          }
        }
        return;
      }
      result.push({ kind: 'effect', card, instanceId, source: 'lrig_deck', effect: dummyEff, ...borrowMark(instanceId) });
    });

  // 2. lrig_field + key_piece: ACTIVATED効果にSPELL_CUTINタイミングを持つルリグ/キー
  const lrigAndKeyIds = [
    // 🔴2026-12-26＝一番上のルリグだけ（旧＝下に重なっているルリグの【起】までカットインで使えた）。
    ...(p.my.field.lrig.at(-1) ? [p.my.field.lrig.at(-1)!] : []),
    ...(p.my.field.key_piece ? [p.my.field.key_piece] : []),
    ...(p.my.field.key_piece_extra ?? []),
  ];
  lrigAndKeyIds.forEach(instanceId => {
    const cardNum = getCardNum(instanceId);
    const card = p.cardMap.get(cardNum);
    if (!card) return;
    const effs = p.effectsMap.get(instanceId) ?? p.effectsMap.get(cardNum) ?? [];
    const eff = effs.find(e => e.effectType === 'ACTIVATED' && e.timing?.includes('SPELL_CUTIN'));
    if (!eff) return;
    if (activatedUsageExhausted(eff, p.my)) return;
    if (activatedBlocked(eff, card.Type === 'ルリグ', isSigniCard(card))) return;
    if (eff.cost?.underSelfTrash) return;
    // 《コインアイコン》＝所持枚数で判定（`WXEX1-12-E3`）。旧＝コインのコストを持つだけで外していた＝一度も使えなかった。
    if (effectiveCoinCost(eff, p.my) > (p.my.coins ?? 0)) return;
    // 使用条件（「あなたの場に＜凶蟲＞のシグニがある場合」等）を満たさないカットインは候補から除外
    if (condAll(eff) && !evalUseCondition(condAll(eff)!, p.my, p.op, p.cardMap, instanceId, p.turnPhase as TurnPhase, p.effectivePowers)) return;
    result.push({ kind: 'effect', card, instanceId, source: 'lrig_field', effect: eff });
  });

  // 2b. センタールリグへ**付与**された SPELL_CUTIN の【起】（タスク12(l)）。
  // キーの「あなたのセンタールリグは以下の能力を得る。【起】《スペルカットインアイコン》エクシード１：…」を
  // GRANT_LRIG_ABILITY.abilities へ入れ子にしたため、キーカード自身の effects を走査する 2. では拾えない。
  // 2. と同じガード（underSelfTrash / coin / maxCost / condition）を通す。
  {
    const cutinLrigId = p.my.field.lrig.at(-1);
    const cutinLrigCard = cutinLrigId ? cardOf(p.cardMap, cutinLrigId) : undefined;
    if (cutinLrigId && cutinLrigCard) {
      // ⚠**収集は `lrigActivateGate.collectGrantedLrigEffects` 1本**（画面の `grantedMyLrigEffects` と同じ関数）＝
      //   ここで写経すると「人間には出るのに CPU には出ない」型の無言のズレになる。
      for (const eff of collectGrantedLrigEffects(p.my, p.op, p.isMyTurn, p.effectsMap, p.cardMap)) {
        if (eff.effectType !== 'ACTIVATED' || !eff.timing?.includes('SPELL_CUTIN')) continue;
        if (activatedUsageExhausted(eff, p.my)) continue;
        if (activatedBlocked(eff, true)) continue;
        if (eff.cost?.underSelfTrash) continue;
        if (effectiveCoinCost(eff, p.my) > (p.my.coins ?? 0)) continue;
        if (condAll(eff) && !evalUseCondition(condAll(eff)!, p.my, p.op, p.cardMap, cutinLrigId, p.turnPhase as TurnPhase, p.effectivePowers)) continue;
        result.push({ kind: 'effect', card: cutinLrigCard, instanceId: cutinLrigId, source: 'lrig_field', effect: eff });
      }
    }
  }

  // 3. signi_field: ACTIVATED効果にSPELL_CUTINタイミングを持つシグニ
  p.my.field.signi.forEach((zone, zoneIdx) => {
    const topId = zone?.at(-1);
    if (!topId) return;
    const cardNum = getCardNum(topId);
    const card = p.cardMap.get(cardNum);
    if (!card) return;
    const effs = p.effectsMap.get(topId) ?? p.effectsMap.get(cardNum) ?? [];
    const eff = effs.find(e => e.effectType === 'ACTIVATED' && e.timing?.includes('SPELL_CUTIN'));
    if (!eff) return;
    if (activatedUsageExhausted(eff, p.my)) return;
    if (activatedBlocked(eff, false)) return;
    if (effectiveCoinCost(eff, p.my) > (p.my.coins ?? 0)) return;
    if (eff.cost?.underSelfTrash && !canPayUnderSelfTrash(
      p.my, zoneIdx, eff.cost.underSelfTrash.count, p.cardMap,
      eff.cost.underSelfTrash.filter, eff.cost.underSelfTrash.selectionConstraint,
    )) return;
    if (condAll(eff) && !evalUseCondition(condAll(eff)!, p.my, p.op, p.cardMap, topId, p.turnPhase as TurnPhase, p.effectivePowers)) return;
    result.push({ kind: 'effect', card, instanceId: topId, source: 'signi_field', effect: eff, zoneIdx });
  });

  // 4. hand: ACTIVATED効果にSPELL_CUTINタイミングを持つ手札カード
  p.my.hand.forEach((cardNum, handIdx) => {
    const card = p.cardMap.get(cardNum);
    if (!card) return;
    const effs = p.effectsMap.get(cardNum) ?? [];
    const eff = effs.find(e => e.effectType === 'ACTIVATED' && e.timing?.includes('SPELL_CUTIN'));
    if (!eff) return;
    if (condAll(eff) && !evalUseCondition(condAll(eff)!, p.my, p.op, p.cardMap, cardNum, p.turnPhase as TurnPhase, p.effectivePowers)) return;
    result.push({ kind: 'effect', card, instanceId: cardNum, source: 'hand', effect: eff, handIdx });
  });

  for (const resona of getSpellCutinResonaCandidates(p.my, p.cardMap, p.effectsMap)) {
    const card = cardOf(p.cardMap, resona.cardNum);
    if (card) result.push({ kind: 'resona', card, instanceId: resona.cardNum, source: 'lrig_deck', resona });
  }

  // 🔴2026-12-04＝**効果に打ち消しが無いカットインは、スペルを打ち消さない**。
  //   旧＝`countersSpell` を書かない候補は `performCutinUse` が「打ち消す」と読む（`?? true`）ので、
  //   《大盤振舞》（`WX17-021`・パワーを合わせて＋20000）のような**打ち消しを持たないアーツ**をスペルカットインで使うと、
  //   相手のスペルが黙って打ち消されていた（スペルカットインのアーツ 41枚）。
  //   ⚠打ち消さないカットインは `pending_spell` を残す＝応答側が後でパスするとスペルが解決される（レゾナのカットインと同じ形）。
  //   🆕同日＝**選択肢の中にだけ打ち消しがあるもの（`WD23-012-A`・`WX11-017` ほか7効果）も使った時点では打ち消さない**＝
  //     打ち消すのは打ち消しの肢を選んだときだけ（`COUNTER_SPELL` が `counterable_spell_this_turn` を見て打ち消す）。
  //     旧＝「打ち消す」扱いで、①（凍結など）を選んでもスペルが消えていた。上限コストを超えるスペルでも他の肢は使える。
  if (spellUncounterable) return result.map(c => (c.kind === 'effect' ? { ...c, countersSpell: false, counterInChoice: false } : c));
  // 🔴2026-12-23（公式FAQ `WX17-031`）＝**上限コストを超えるスペルにも使える**（コストは払うが打ち消せない）。「〜がある場合、打ち消す」も条件を満たさなければ打ち消さない。
  //   旧＝①上限を超えると候補に出ない ②`CONDITIONAL` の中の上限と条件を読まず、《大幻蟲　§ヤシガニラ§》は何コストでも・＜凶蟲＞がいなくても打ち消した。
  const counterFails = (a: CardEffect['action'], src: string): boolean => {
    if (counterOnlyInChoice(a) || !actionCountersSpell(a)) return false;
    const max = findCounterSpellMaxCost(a);
    if (max !== undefined && pendingSpellCostTotal > max) return true;
    const gated = (x: CardEffect['action']): boolean => {
      if (x.type === 'SEQUENCE') return (x as import('../../../types/effects').SequenceAction).steps.some(gated);
      if (x.type !== 'CONDITIONAL') return false;
      const c = x as import('../../../types/effects').ConditionalAction;
      // `IS_MY_TURN` は「そうした場合」の慣例エンコード＝盤面の条件ではない。
      return actionCountersSpell(c.then) && c.condition.type !== 'IS_MY_TURN'
        && !evalUseCondition(c.condition, p.my, p.op, p.cardMap, src, p.turnPhase as TurnPhase, p.effectivePowers);
    };
    return gated(a);
  };
  for (const c of result) {
    if (c.kind === 'effect' && c.countersSpell === undefined && counterFails(c.effect.action, c.instanceId)) { c.countersSpell = false; c.counterFails = true; }
  }
  return result.map(c => c.kind === 'effect' && c.countersSpell === undefined && counterOnlyInChoice(c.effect.action)
    ? { ...c, countersSpell: false, counterInChoice: true }
    : c.kind === 'effect' && c.countersSpell === undefined && !actionCountersSpell(c.effect.action)
    ? { ...c, countersSpell: false } : c);
}

/** 🆕2026-12-04＝打ち消し（`COUNTER_SPELL`）が**選択肢（`CHOOSE`）の中にだけ**ある＝選んだときだけ打ち消す。 */
export function counterOnlyInChoice(action: CardEffect['action'] | undefined): boolean {
  if (!action) return false;
  let inChoice = false; let outside = false;
  const walk = (x: unknown, ch: boolean): void => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y, ch); return; }
    const o = x as { type?: string };
    if (o.type === 'COUNTER_SPELL') { if (ch) inChoice = true; else outside = true; }
    for (const v of Object.values(o)) walk(v, ch || o.type === 'CHOOSE');
  };
  walk(action, false);
  return inChoice && !outside;
}

/** 効果のどこかに `COUNTER_SPELL`（「スペル１つを対象とし、それの効果を打ち消す」）があるか。 */
export function actionCountersSpell(action: CardEffect['action'] | undefined): boolean {
  return !!action && JSON.stringify(action).includes('"COUNTER_SPELL"');
}
