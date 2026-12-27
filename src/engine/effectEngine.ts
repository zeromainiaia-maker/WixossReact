import { watchCondition } from './routeProbe';
import type { ZoneColoredMap } from './zoneColors';
import { hasAcceIcon } from '../utils/acceIcon';
import { hasFrameIcon, hasRiseIcon } from '../utils/riseIcon';
import { noPairSharesColor } from '../utils/pairwiseColors';
import { cardTypeMatches, isSigniCard, isSigniType, sameCardName } from '../utils/cardType';
import { addGainBlock, addLoss, aliveGrantedKeywords, centerLrigAbilitiesLost, effectsSurvivingLoss, enteredAt, grantSurvives, lossOfRemoved, lrigLossOf, mergeLoss, type LossStamp, perCardLossOf, perCardRemoved, survivingEffects, type RemovedSet } from './abilityStamps';
import type { PlayerState, CardData, TurnPhase, FieldGrant } from '../types';
import { cardClassMatches, signiClassesOf } from './cardClasses';
import { lrigDeckCardsOf } from './resonaZone';
import { fieldSigniStacks, isZoneFrozen, isZoneDownView } from './cheerZoneView';
import { effectiveIdentityOverrides } from './nameIdentityRules';
import { nameRuleImmuneFn } from './nameRuleImmunity';
import type {
  CardEffect,
  ActiveCondition,
  CompareOp,
  EffectAction,
  PowerModifyAction,
  PowerModifyPerStackAction,
  PowerModifyPerFieldAction,
  PowerModifyPerLevelSumAction,
  PowerModifyPerLrigLevelAction,
  PowerModifyBySourceAction,
  PowerModifyPerHandCountAction,
  PowerModifyPerTrashCountAction,
  PowerModifyPerLifeCountAction,
  PowerModifyPerDeckCountAction,
  PowerModifyPerVirusCountAction,
  PowerModifyPerEnergyColorAction,
  PowerModifyPerOwnColorAction,
  PowerModifyPerEnergyAction,
  PowerModifyPerCharmAction,
  PowerSetAction,
  CostIncreaseAction,
  CostReductionAction,
  BlockActionAction,
  TargetFilter,
  EnergyCost,
  GrantLrigAbilityAction,
  GrantSigniAboveAbilityAction,
  ConditionalAction,
  Condition,
  GrantProtectionAction,
  BanishAction,
  FreezeAction,
  DownAction,
  PowerFlipAction,
} from '../types/effects';
import { hasKeyword, isKeywordAbilityRemoved } from '../utils/keywords';
import { acceCardsAt, allAcceCards, charmsOnField, leavingCharmHits, facedownCardCount, hasAcceAt, signiZoneCards } from '../utils/acce';
import { normalizeFieldGrants } from '../utils/fieldGrants';
import { abilityBlockTextOf } from '../data/effectParser';
// ルリグタイプの「印刷＋追加で得た分」は growLogic 側に funnel がある（グロウ互換／使用制限と同じ1本）。
import { activeGainedLrigTypes } from '../screens/battle/growLogic';
import { findSigniZoneBlock } from '../screens/battle/signiZoneBlock';
// 付与ストアの読みは1本に集約する（`granted_abilities_removed`＝「効果によって得ている能力を失う」の消費地点・§5.3 `O-130`）。
import { distinctGrants, hasGainedAbility, grantedEffectsOf, lrigStoreEffects } from './grantedStore';

const splitFieldColors = (color: string | undefined): string[] => color ? [...color].filter(c => '白赤青緑黒'.includes(c)) : [];
// 🆕2026-10-23＝クラスの分け方は `cardClasses.ts` の1本（旧＝`・/` で分けて `：` を残していた＝全角 `／` も分けなかった）。
const splitFieldClasses = (cardClass: string | undefined): string[] => signiClassesOf(cardClass);
function fieldLrigsShareColor(state: PlayerState, minCount: number, cardMap: Map<string, CardData>): boolean {
  const nums = [state.field.lrig.at(-1), state.field.assist_lrig_l?.at(-1), state.field.assist_lrig_r?.at(-1)]
    .filter((n): n is string => !!n);
  const sets = nums.map(n => new Set(splitFieldColors(cardMap.get(n)?.Color)));
  const choose = (start: number, picked: Set<string>[]): boolean => {
    if (picked.length === minCount) {
      const common = new Set(picked[0] ?? []);
      for (const colors of picked.slice(1)) for (const c of common) if (!colors.has(c)) common.delete(c);
      return common.size > 0;
    }
    for (let i = start; i < sets.length; i++) if (choose(i + 1, [...picked, sets[i]])) return true;
    return false;
  };
  return minCount > 0 && sets.length >= minCount && choose(0, []);
}

// ===== activeCondition 判定 =====

export function checkActiveCondition(...args: Parameters<typeof checkActiveConditionBase>): boolean {
  const real = checkActiveConditionBase(...args);
  return args[0] ? watchCondition(args[0], real) : real;
}
function checkActiveConditionBase(
  cond: ActiveCondition | undefined,
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
  effectivePowers?: Map<string, number>,
  oppTrashColorLoss?: boolean,
  turnPhase?: TurnPhase,
  // 実効レベル（`calcSigniLevels`）。`effectivePowers` と同じ扱いで、**渡さないと表記レベルへ
  // フォールバック**する（動的レベル札は一生 false＝過小実行。タスク12(cxii) と同じ罠）。
  effectiveLevels?: Map<string, number>,
): boolean {
  if (!cond) return true;
  const compare = (a: number, op: CompareOp, b: number): boolean => {
    switch (op) {
      case 'gte': return a >= b; case 'lte': return a <= b;
      case 'gt': return a > b; case 'lt': return a < b;
      case 'eq': return a === b; case 'neq': return a !== b;
    }
    return false;
  };
  switch (cond.type) {
    case 'OR':
      return cond.conditions.some(c => checkActiveCondition(c, ownerState, otherState, isOwnerTurn, cardMap, sourceCardNum, effectivePowers, oppTrashColorLoss, turnPhase, effectiveLevels));
    case 'TURN_OWNER':
      return cond.owner === 'self' ? isOwnerTurn : !isOwnerTurn;

    // §6.3「正面」サブ機構(d): 効果元シグニの正面（相手ゾーン 2-zi）を条件にする。
    // ⚠facing は engine 共通規約の **2 - zi**（`resolveFrontOfSelfCardNum`／バトルの `opZone = 2 - attackZone` と同じ）。
    case 'FRONT_SIGNI': {
      if (!sourceCardNum) return false;
      const ziF = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      if (ziF < 0) return false;
      const frontZi = 2 - ziF;
      const frontNum = otherState.field.signi[frontZi]?.at(-1);
      if (!frontNum) return false; // 正面が空＝条件不成立（no-op）
      const baseF = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
      const frontCard = cardMap.get(baseF(frontNum));
      if (cond.filter && (!matchesFilter(frontCard, cond.filter) || !matchesStateFilter(otherState, frontZi, cond.filter, cardMap))) return false;
      if (cond.compareToSelf) {
        const selfCard = cardMap.get(baseF(sourceCardNum));
        const valOf = (num: string, card: CardData | undefined): number => cond.compareToSelf!.key === 'level'
          ? (parseInt(card?.Level ?? '', 10) || 0)
          : (effectivePowers?.get(num) ?? (parseInt((card?.Power ?? '').replace(/[^0-9]/g, ''), 10) || 0));
        const lhs = valOf(frontNum, frontCard);   // 正面シグニ側
        const rhs = valOf(sourceCardNum, selfCard); // 効果元（このシグニ）側
        const op = cond.compareToSelf.operator;
        if (!(op === 'gt' ? lhs > rhs : op === 'gte' ? lhs >= rhs
          : op === 'lt' ? lhs < rhs : op === 'lte' ? lhs <= rhs : lhs === rhs)) return false;
      }
      return true;
    }
    case 'NO_COMMON_COLOR_AMONG_FIELD_SIGNI': {
      const signi = ownerState.field.signi
        .map(stack => stack?.at(-1))
        .filter((cardNum): cardNum is string => !!cardNum);
      if (signi.length === 0) return false;
      if (cond.count !== undefined && signi.length !== cond.count) return false;
      return noPairSharesColor(signi.map(cardNum => splitFieldColors(cardMap.get(cardNum)?.Color)));
    }
    case 'FIELD_LRIGS_SHARE_COLOR':
      return fieldLrigsShareColor(cond.owner === 'opponent' ? otherState : ownerState, cond.minCount, cardMap);

    // 🆕**2026-08-31 続き752**＝`evalCondition`（`execUtils.ts:2709`）と同形を ActiveCondition 側にも置く。
    //   🔴無いと `checkActiveCondition` の default が **`return true`＝無条件成立**へ落ちる（§5-2‴）。
    //   クラスは `／` 区切りの複数持ち（「精武：アーム」等）を全トークンで突き合わせる。
    case 'FIELD_SIGNI_ALL_DISTINCT_CLASS': {
      const dcState = cond.owner === 'opponent' ? otherState : ownerState;
      const dcSets = dcState.field.signi
        .map(stack => stack?.at(-1))
        .filter((n): n is string => !!n)
        .map(n => new Set(signiClassesOf(cardMap.get(n)?.CardClass)));
      if (dcSets.length === 0) return false;   // 公式FAQ `WX25-P1-026`
      for (let i = 0; i < dcSets.length; i++) {
        for (let j = i + 1; j < dcSets.length; j++) {
          for (const cl of dcSets[i]) if (dcSets[j].has(cl)) return false;
        }
      }
      return true;
    }

    // Condition 側（`evalCondition`）と同形。ActiveCondition の union には昔からあったが
    // ここに case が無く**無条件 true へフォールスルー**していた（live 使用0件の潜在穴・タスク12(cxv)）。
    case 'FIELD_LRIGS_HAVE_COLORS': {
      const flf = (cond.owner === 'opponent' ? otherState : ownerState).field;
      const flNums = [flf.lrig.at(-1), flf.assist_lrig_l?.at(-1), flf.assist_lrig_r?.at(-1)]
        .filter((n): n is string => !!n);
      if (flNums.length < (cond.minLrigs ?? 0)) return false;
      return cond.colors.every(color =>
        flNums.some(n => splitFieldColors(cardMap.get(n)?.Color).includes(color)));
    }

    case 'DURING_ATTACK_PHASE': {
      // 「[あなたの/対戦相手の]アタックフェイズの間、」有効な常在効果。turnPhase を渡さない呼び出し元では
      // 従来どおり true（過小実行を避ける＝主用途 calcFieldPowers 以外は phase を持たない）。
      if (turnPhase === undefined) return true;
      const inAttack = turnPhase === 'ATTACK_ARTS' || turnPhase === 'ATTACK_ARTS_OP'
        || turnPhase === 'ATTACK_SIGNI' || turnPhase === 'ATTACK_LRIG';
      if (!inAttack) return false;
      if (cond.owner === 'self') return isOwnerTurn;      // あなたのアタックフェイズ＝効果所有者のターン
      if (cond.owner === 'opponent') return !isOwnerTurn; // 対戦相手のアタックフェイズ
      return true;                                        // owner 省略＝どちらのアタックフェイズでも
    }

    case 'DURING_MAIN_PHASE': {
      // 🆕**§5.3 `O-65`＝「[あなたの/対戦相手の]メインフェイズの間、」有効な常在効果。**
      // `DURING_ATTACK_PHASE` の対。⚠**`turnPhase` を渡さない呼び出し元では true**（過小実行を避ける）＝
      //   受け皿を足すだけでは効かないので、消費地点が `turnPhase` を渡していることを必ず確認する
      //   （`O-64` で踏んだ「委ね先がそのフィールドを読んでいない」型と同じ）。
      if (turnPhase === undefined) return true;
      if (turnPhase !== 'MAIN') return false;
      if (cond.owner === 'self') return isOwnerTurn;       // あなたのメインフェイズ＝効果所有者のターン
      if (cond.owner === 'opponent') return !isOwnerTurn;  // 対戦相手のメインフェイズ
      return true;                                          // owner 省略＝どちらのメインフェイズでも
    }

    case 'BEAT_CONDITION':
      // 《ビートアイコン》[条件]：自分の【ビート】が条件を満たすかぎり有効（CONTINUOUS常時能力のゲート）
      return checkBeatCondition(ownerState.field.beat_zone ?? [], cond.condText, cardMap);

    case 'HAS_CARD_IN_FIELD': {
      const states = cond.owner === 'any'
        ? [ownerState, otherState]
        : [cond.owner === 'self' ? ownerState : otherState];
      // 状態フィルタ（isFrozen / isDown 等）も評価するためゾーンindex付きで走査する
      let matched = 0;
      const distinctNameSet = cond.distinctNames ? new Set<string>() : null;
      const distinctColorSet = cond.distinctColors ? new Set<string>() : null;
      const distinctLevelSet = cond.distinctLevels ? new Set<string>() : null;
      const distinctClassSet = cond.distinctClasses ? new Set<string>() : null;
      const record = (num: string, c: CardData | undefined) => {
        if (distinctColorSet) splitFieldColors(c?.Color).forEach(color => distinctColorSet.add(color));
        else if (distinctNameSet) distinctNameSet.add(c?.CardName ?? num);
        else if (distinctLevelSet) distinctLevelSet.add(c?.Level ?? '');
        else if (distinctClassSet) splitFieldClasses(c?.CardClass)
          .filter(cls => !(cond.excludeClasses ?? []).includes(cls))
          .forEach(cls => distinctClassSet.add(cls));
        else matched++;
      };
      for (const state of states) {
        // 🆕§5.3 `O-538` 段階5＝「場に〜がいる」はチアゾーンも数える（添字3）。
        fieldSigniStacks(state).forEach((stack, zi) => {
          const top = stack?.at(-1);
          if (!top) return;
          if (cond.excludeSelf && sourceCardNum && top === sourceCardNum) return;
          const c = cardMap.get(top);
          if (!matchesFilter(c, cond.filter)) return;
          if (!matchesStateFilter(state, zi, cond.filter, cardMap)) return;
          // 🆕§5.3 `O-308`②＝`adjacentToSelf`（「このシグニの左か右に」）。`evalCondition` 側と同じ式＝効果元が同じ側の場に居なければ不成立。
          if (cond.filter?.adjacentToSelf) {
            const srcZiAdj = sourceCardNum ? state.field.signi.findIndex(z => z?.at(-1) === sourceCardNum) : -1;
            // ⚠チアゾーン（添字3）は隣接しない＝ゾーン2との差が1でも「左か右」ではない。
            if (srcZiAdj < 0 || zi === 3 || Math.abs(zi - srcZiAdj) !== 1) return;
          }
          record(top, c);
        });
        matched += leavingCharmHits(state, cond.filter);   // 公式FAQ `WX11-034`
      // ルリグゾーン走査：「場に《X》がいる」で X がルリグ名の場合（crossState/isFrozen/isAwakened/isPuppet はシグニ専用）
      // ⚠**isPuppet が抜けていた**（2026-08-18 実測）＝execUtils.evalCondition（:1752）は4つとも除外しているのに
      //   こちらは3つで、matchesFilter は isPuppet を見ないため**ルリグが「傀儡状態のシグニ」として数えられる**。
      //   判定器が2つある語彙は片方だけ穴が空く（続き378 の教訓）＝両方を必ず揃える。
      // 🆕`includeLrigs`＝**ゾーン状態つきでもルリグを数える**（2026-09-11・§5.3 `O-319`・
      //   `WXDi-P14-040-E1`「凍結状態のルリグとシグニが合計3体以上」）。状態は `matchesLrigStateFilter` が見る。
        if (cond.includeLrigs
          || (!cond.filter?.crossState && !cond.filter?.isFrozen && !cond.filter?.isAwakened && !cond.filter?.isPuppet && !cond.filter?.adjacentToSelf)) {
          lrigZoneTops(state.field).forEach((ln, li) => {
            const c = ln ? cardMap.get(ln) : undefined;
            if (!ln || !matchesFilter(c, cond.filter)) return;
            if (cond.includeLrigs && !matchesLrigStateFilter(state, li, cond.filter)) return;
            record(ln, c);
          });
          // 🆕2026-12-05＝キーゾーンも（`evalCondition` と揃える・`WX22-014`）。
          if (!cond.includeLrigs && cond.filter?.cardName) {
            for (const key of keyZoneCards(state.field)) {
              const kc = cardMap.get(key);
              if (!(cond.excludeSelf && sourceCardNum && key === sourceCardNum) && matchesFilter(kc, cond.filter)) record(key, kc);
            }
          }
        }
      }
      const count = distinctColorSet?.size ?? distinctNameSet?.size ?? distinctLevelSet?.size ?? distinctClassSet?.size ?? matched;
      // 🆕**§5.3 `O-238`（2026-09-05）＝`negate` を実装した。**
      //   🔴型（`ActiveCondition` の `HAS_CARD_IN_FIELD`）には前から `negate?: boolean` が在ったのに、
      //     **どの評価器も読んでいなかった**（live に1件も無かったので誰も踏んでいない＝宣言だけの死角）。
      //     `evalConditionForContinuous` 側にも同じ実装を入れてある（判定器が2つある語彙は必ず両方揃える）。
      const hcifHit = count >= (cond.minCount ?? 1);
      return cond.negate ? !hcifHit : hcifHit;
    }
    case 'HAS_TRAP_IN_FIELD': {
      // 🆕minCount（2026-08-31）＝`execUtils.evalCondition` と同じ意味で揃える（§4.2 の両評価器規約）。
      const states = cond.owner === 'any'
        ? [ownerState, otherState]
        : [cond.owner === 'self' ? ownerState : otherState];
      const need = cond.minCount ?? 1;
      const hasTrap = states.some(state => (cond.anyFacedown ? facedownCardCount(state.field) : (state.field.signi_traps ?? []).filter(Boolean).length) >= need);
      return cond.negate ? !hasTrap : hasTrap;
    }
    case 'HAS_KEY_IN_FIELD': {
      const f = (cond.owner === 'self' ? ownerState : otherState).field;
      const count = (f.key_piece != null ? 1 : 0) + (f.key_piece_extra?.length ?? 0);
      return cond.operator && cond.value !== undefined ? compare(count, cond.operator, cond.value) : count > 0;
    }
    case 'FIELD_LEVEL_SUM': {
      const sum = (state: PlayerState): number => {
        const nums = cond.target === 'signi'
          ? fieldSigniStacks(state).map(stack => stack?.at(-1)).filter((n): n is string => !!n)
            // 🆕§5.3 `O-308`④＝合計に数えるシグニを filter で絞る（`evalCondition` 側と同じ式）。
            .filter(n => !cond.filter || matchesFilter(cardMap.get(n), cond.filter))
          : cond.lrigRole === 'assist'
            ? [state.field.assist_lrig_l?.at(-1), state.field.assist_lrig_r?.at(-1)].filter((n): n is string => !!n)
            : cond.lrigRole === 'center'
              ? [state.field.lrig.at(-1)].filter((n): n is string => !!n)
              : lrigZoneTops(state.field).filter((n): n is string => !!n);
        if (cond.metric === 'power') {
          return nums.reduce((total, n) => total + (effectivePowers?.get(n)
            ?? (parseInt((cardMap.get(n)?.Power ?? '').replace(/[^0-9]/g, ''), 10) || 0)), 0);
        }
        return nums.reduce((total, n) => total + (cond.target === 'signi' && effectiveLevels?.has(n)
          ? effectiveLevels.get(n)!
          : (parseInt(cardMap.get(n)?.Level ?? '0', 10) || 0)), 0);
      };
      const lhsState = cond.owner === 'self' ? ownerState : otherState;
      const lhs = sum(lhsState);
      if (cond.parity) return Math.abs(lhs % 2) === (cond.parity === 'odd' ? 1 : 0);
      const rhs = cond.compareTo === 'opponent'
        ? sum(cond.owner === 'self' ? otherState : ownerState)
        : cond.value;
      return cond.operator !== undefined && rhs !== undefined && compare(lhs, cond.operator, rhs);
    }
    case 'LRIG_TEAM_COUNT': {
      const field = (cond.owner === 'self' ? ownerState : otherState).field;
      const count = lrigZoneTops(field).filter((n): n is string => !!n)
        .filter(n => lrigTeamMatches(cardMap.get(n)?.Team, cond.team)).length;
      return compare(count, cond.operator, cond.value);
    }
    // 「あなたの場にあるすべてのシグニが〈色〉/＜C＞/《X》であるかぎり、」（§6.4 O-35）。
    // `Condition` 側（evalConditionForContinuous:998／execUtils:1672）と**同じ式**＝各スタック頂点が
    // 全て filter 一致・空盤面 false（1体以上必須＝軍勢が居ないのに空振りで効かない）。
    case 'ALL_FIELD_SIGNI_MATCH': {
      const tops = fieldSigniStacks(cond.owner === 'self' ? ownerState : otherState)   // 🆕§5.3 `O-538` 段階5＝チアゾーンも「場」
        .map(stack => (stack && stack.length ? stack[stack.length - 1] : null))
        .filter((n): n is string => n !== null);
      return tops.length > 0 && tops.every(top => matchesFilter(cardMap.get(top), cond.filter));
    }

    case 'COUNT_THRESHOLD': {
      const state = cond.owner === 'self' ? ownerState : otherState;
      const count = cond.color
        ? getLocationCards(state, cond.location).filter(cn => cardMap.get(cn)?.Color?.includes(cond.color!)).length
        : getLocationCount(state, cond.location);
      switch (cond.operator) {
        case 'gte': return count >= cond.value;
        case 'lte': return count <= cond.value;
        case 'gt':  return count >  cond.value;
        case 'lt':  return count <  cond.value;
        case 'eq':  return count === cond.value;
        case 'neq': return count !== cond.value;
      }
      // 内側の operator switch は CompareOp を網羅済み（到達しない）。`break` だと外側 switch を抜けて
      // 末尾の `return true`＝無条件成立に落ちるので、**保守側（不成立）で閉じる**（タスク12(cxv) の網羅性ガード）。
      return false;
    }

    case 'FIELD_SIGNI_POWER_COUNT': {
      // 場のシグニのうち実効パワーが minPower 以上のものの数を operator/value で判定
      const state = cond.owner === 'self' ? ownerState : otherState;
      const cnt = fieldSigniStacks(state).reduce((n, stack) => {
        const top = stack?.at(-1);
        if (!top) return n;
        const pw = effectivePowers?.get(top) ?? parseInt(cardMap.get(top)?.Power ?? '0', 10);
        return pw >= cond.minPower ? n + 1 : n;
      }, 0);
      switch (cond.operator) {
        case 'gte': return cnt >= cond.value;
        case 'lte': return cnt <= cond.value;
        case 'gt':  return cnt >  cond.value;
        case 'lt':  return cnt <  cond.value;
        case 'eq':  return cnt === cond.value;
        case 'neq': return cnt !== cond.value;
      }
      return false;
    }

    case 'SELF_POWER_THRESHOLD': {
      // effectivePowers がある場合はそちらを参照、なければカードの基本パワーを使用
      const selfPower = sourceCardNum
        ? (effectivePowers?.get(sourceCardNum) ?? parseInt(cardMap.get(sourceCardNum)?.Power ?? '0'))
        : 0;
      switch (cond.operator) {
        case 'gte': return selfPower >= cond.value;
        case 'lte': return selfPower <= cond.value;
        case 'gt':  return selfPower >  cond.value;
        case 'lt':  return selfPower <  cond.value;
        case 'eq':  return selfPower === cond.value;
        case 'neq': return selfPower !== cond.value;
      }
      return true;
    }

    // タスク12(cxvii)：このシグニ自身の**実効レベル**（`DYNAMIC_LEVEL_BY_ENERGY` 等の動的修正込み）。
    // `WX20-Re18`＝表記レベル2／エナ5枚につき＋1＝レベル4・5の閾値は**動的にしか届かない**ので、
    // 呼び出し元が `effectiveLevels`（`calcSigniLevels`）を渡さないと一生 false になる。
    case 'SELF_LEVEL_THRESHOLD': {
      if (!sourceCardNum) return false;
      const selfLevel = effectiveLevels?.get(sourceCardNum)
        ?? parseInt(cardMap.get(sourceCardNum)?.Level ?? '', 10);
      if (isNaN(selfLevel)) return false;   // レベルを持たないカード（ルリグ等）＝不成立
      switch (cond.operator) {
        case 'gte': return selfLevel >= cond.value;
        case 'lte': return selfLevel <= cond.value;
        case 'gt':  return selfLevel >  cond.value;
        case 'lt':  return selfLevel <  cond.value;
        case 'eq':  return selfLevel === cond.value;
        case 'neq': return selfLevel !== cond.value;
      }
      return false;
    }

    case 'FRONT_SIGNI_POWER': {
      // このシグニの正面（相手ゾーン 2-zi）のシグニの実効パワーを判定。正面が空なら不成立。
      if (!sourceCardNum) return false;
      const zi = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      if (zi < 0) return false; // 効果元がシグニでない（ルリグ等）＝正面なし
      const frontNum = otherState.field.signi[2 - zi]?.at(-1);
      if (!frontNum) return false;
      const frontPower = effectivePowers?.get(frontNum) ?? parseInt(cardMap.get(frontNum)?.Power ?? '0', 10);
      switch (cond.operator) {
        case 'gte': return frontPower >= cond.value;
        case 'lte': return frontPower <= cond.value;
        case 'gt':  return frontPower >  cond.value;
        case 'lt':  return frontPower <  cond.value;
        case 'eq':  return frontPower === cond.value;
        case 'neq': return frontPower !== cond.value;
      }
      return false;
    }

    case 'HAND_DIFF': {
      const diff = ownerState.hand.length - otherState.hand.length;
      switch (cond.operator) {
        case 'gte': return diff >= cond.value;
        case 'lte': return diff <= cond.value;
        case 'gt':  return diff >  cond.value;
        case 'lt':  return diff <  cond.value;
        case 'eq':  return diff === cond.value;
        case 'neq': return diff !== cond.value;
      }
      // 内側の operator switch は CompareOp を網羅済み（到達しない）。`break` だと外側 switch を抜けて
      // 末尾の `return true`＝無条件成立に落ちるので、**保守側（不成立）で閉じる**（タスク12(cxv) の網羅性ガード）。
      return false;
    }

    // 🆕**ライフクロス枚数の【常】版**（§5.3 `O-84`）。⚠`Condition` 側（`evalCondition`）と**同じ意味**にする。
    case 'LIFE_COUNT': {
      const lcState = cond.owner === 'opponent' ? otherState : ownerState;
      const lcCount = lcState.life_cloth.length;
      switch (cond.operator) {
        case 'gte': return lcCount >= cond.value;
        case 'lte': return lcCount <= cond.value;
        case 'gt':  return lcCount >  cond.value;
        case 'lt':  return lcCount <  cond.value;
        case 'eq':  return lcCount === cond.value;
        case 'neq': return lcCount !== cond.value;
      }
      return false;
    }

    case 'LIFE_COMPARE_OPP': {
      const diff = ownerState.life_cloth.length - otherState.life_cloth.length;
      const value = cond.value ?? 0;
      switch (cond.operator) {
        case 'gte': return diff >= value;
        case 'lte': return diff <= value;
        case 'gt':  return diff >  value;
        case 'lt':  return diff <  value;
        case 'eq':  return diff === value;
        case 'neq': return diff !== value;
      }
      return false;
    }

    case 'ENA_DIFF': {
      const enaDiff = ownerState.energy.length - otherState.energy.length;
      switch (cond.operator) {
        case 'gte': return enaDiff >= cond.value;
        case 'lte': return enaDiff <= cond.value;
        case 'gt':  return enaDiff >  cond.value;
        case 'lt':  return enaDiff <  cond.value;
        case 'eq':  return enaDiff === cond.value;
        case 'neq': return enaDiff !== cond.value;
      }
      // 内側の operator switch は CompareOp を網羅済み（到達しない）。`break` だと外側 switch を抜けて
      // 末尾の `return true`＝無条件成立に落ちるので、**保守側（不成立）で閉じる**（タスク12(cxv) の網羅性ガード）。
      return false;
    }

    case 'ENERGY_COLOR_TYPES': {
      // エナゾーンのカードが持つ色の種類数（マルチエナ等の複数色カードは各色を別々に数える。無色はカウントしない）
      const enaState = cond.owner === 'self' ? ownerState : otherState;
      const colorSet = new Set<string>();
      for (const cn of enaState.energy) {
        const colorStr = cardMap.get(cn)?.Color ?? '';
        for (const col of ['白', '赤', '青', '緑', '黒']) {
          if (colorStr.includes(col)) colorSet.add(col);
        }
      }
      const typeCount = colorSet.size;
      switch (cond.operator) {
        case 'gte': return typeCount >= cond.value;
        case 'lte': return typeCount <= cond.value;
        case 'gt':  return typeCount >  cond.value;
        case 'lt':  return typeCount <  cond.value;
        case 'eq':  return typeCount === cond.value;
        case 'neq': return typeCount !== cond.value;
      }
      // 内側の operator switch は CompareOp を網羅済み（到達しない）。`break` だと外側 switch を抜けて
      // 末尾の `return true`＝無条件成立に落ちるので、**保守側（不成立）で閉じる**（タスク12(cxv) の網羅性ガード）。
      return false;
    }

    case 'LRIG_LEVEL': {
      // 🆕2026-11-27＝実行時の比較値（`valueRef`）はここでは解けない＝不成立（fail-closed）。
      if ('valueRef' in cond && cond.valueRef !== undefined) return false;
      const lrigState = cond.owner === 'self' ? ownerState : otherState;
      const tops = cond.allFieldLrigs
        ? lrigZoneTops(lrigState.field).filter((n): n is string => !!n)
        : [lrigState.field.lrig.at(-1)].filter((n): n is string => !!n);
      if (tops.length === 0) return false;
      const compareLevel = (lv: number): boolean => {
        switch (cond.operator) {
          case 'gte': return lv >= cond.value;
          case 'lte': return lv <= cond.value;
          case 'gt':  return lv >  cond.value;
          case 'lt':  return lv <  cond.value;
          case 'eq':  return lv === cond.value;
          case 'neq': return lv !== cond.value;
        }
      };
      return tops.every(n => compareLevel(parseInt(cardMap.get(n.includes('#') ? n.slice(0, n.indexOf('#')) : n)?.Level ?? '-1', 10)));
      // 内側の operator switch は CompareOp を網羅済み（到達しない）。`break` だと外側 switch を抜けて
      // 末尾の `return true`＝無条件成立に落ちるので、**保守側（不成立）で閉じる**（タスク12(cxv) の網羅性ガード）。
      return false;
    }

    case 'EICHI_LEVEL_SUM': {
      // 🆕§5.3 `O-568`（2026-12-03）＝`WXEX1-18-E3`「このターンのアタックフェイズの間、あなたの【英知】能力は有効になる」。
      //   ⚠アタックフェイズの判定は `turnPhase` を渡す呼び出し元でだけ効く（渡さない経路は従来どおりレベル合計で判定）。
      if (ownerState.eichi_enabled_attack_phase_this_turn && (turnPhase === 'ATTACK_ARTS' || turnPhase === 'ATTACK_ARTS_OP'
        || turnPhase === 'ATTACK_SIGNI' || turnPhase === 'ATTACK_LRIG')) return true;
      // 英知=N: 自分のフィールドの＜英知＞シグニのレベル合計が**ちょうど N**（カードのルール補足
      // 「レベルの合計がちょうどNであるかぎり有効になる」）。
      // ⚠ 合計は単一値ではなく**取りうる値の集合**になりうる＝「このシグニのレベルは１であり２であり
      //   ３であるとして扱う」札があると、1体で3通りの合計が同時に成立する（WX20-044-CB のルール補足
      //   「【英知＝６】と【英知＝７】と【英知＝８】はすべてその条件を満たす」）。
      const eichiLevelOverrides = ownerState.attack_phase_level_overrides ?? {};
      const eichiOptions = ownerState.eichi_level_options ?? {};
      let eichiSums = new Set<number>([0]);
      for (const stack of fieldSigniStacks(ownerState)) {
        const top = stack?.at(-1);
        if (!top) continue;
        const card = cardMap.get(top);
        if (!card?.CardClass?.includes('英知')) continue;
        const opts = eichiOptions[top] ?? [eichiLevelOverrides[top] ?? (parseInt(card.Level ?? '0') || 0)];
        const next = new Set<number>();
        for (const base of eichiSums) for (const o of opts) next.add(base + o);
        eichiSums = next;
      }
      const eichiSum = Math.max(...eichiSums);
      const eichiMin = Math.min(...eichiSums);
      switch (cond.operator) {
        // eq は集合への所属。それ以外は「満たしうるか」＝集合の最大/最小で判定する
        // （現データの英知条件はすべて eq。他の演算子は将来用の素直な拡張）。
        case 'eq':  return eichiSums.has(cond.value);
        case 'neq': return eichiSums.size > 1 || !eichiSums.has(cond.value);
        case 'gte': return eichiSum >= cond.value;
        case 'gt':  return eichiSum >  cond.value;
        case 'lte': return eichiMin <= cond.value;
        case 'lt':  return eichiMin <  cond.value;
      }
      return false;
    }

    case 'IS_SELF_ARMORED': {
      if (!sourceCardNum) return false;
      const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      if (zoneIdx < 0) return false;
      return ownerState.field.signi_armor?.[zoneIdx] ?? false;
    }

    case 'IS_SELF_ACCED': {
      // このシグニにアクセが付いているかぎり（フィールドのシグニに signi_acce が設定されている）
      if (!sourceCardNum) return false;
      const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      if (zoneIdx < 0) return false;
      if (!cond.cardName) return hasAcceAt(ownerState.field, zoneIdx);
      return acceCardsAt(ownerState.field, zoneIdx).some(num => cardOf(cardMap, num)?.CardName === cond.cardName);
    }

    case 'IS_SELF_SOUL_ATTACHED': {
      if (!sourceCardNum) return false;
      const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      return zoneIdx >= 0 && (ownerState.field.signi_soul?.[zoneIdx] ?? null) !== null;
    }

    case 'IS_SELF_ACCE_CARD': {
      // このカードがアクセスロットに装着されているかぎり
      if (!sourceCardNum) return false;
      return allAcceCards(ownerState.field).includes(sourceCardNum);
    }

    case 'IS_SELF_CHARMED': {
      // このシグニに【チャーム】が付いているかぎり（フィールドのシグニに signi_charms が設定されている）
      if (!sourceCardNum) return false;
      const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      if (zoneIdx < 0) return false;
      return (ownerState.field.signi_charms?.[zoneIdx] ?? null) !== null;
    }

    case 'IS_DRIVE_STATE':
      // このシグニがドライブ状態（LRIGが乗っている）であるかぎり
      if (!sourceCardNum) return false;
      return ownerState.lrig_riding_signi?.includes(sourceCardNum) ?? false;

    case 'LRIG_IS_DRIVE_STATE':
      // このルリグがドライブ状態であるかぎり（＝自分のルリグが乗機シグニに乗っている）。
      // ⚠`IS_DRIVE_STATE`（シグニ側）は sourceCardNum が `lrig_riding_signi` に載っているかを見るので
      //   ルリグ本体では常に false になる＝ルリグ用はこちら（`WXEX2-11-E2`・§3 (cxxxv) と同時に新設）。
      return (ownerState.lrig_riding_signi?.length ?? 0) > 0;

    case 'IS_SELF_AWAKENED':
      // このシグニが覚醒状態であるかぎり
      if (!sourceCardNum) return false;
      return ownerState.awakened_signi?.includes(sourceCardNum) ?? false;

    case 'IS_SELF_DOWN': {
      if (!sourceCardNum) return false;
      const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      return zoneIdx >= 0 && (ownerState.field.signi_down?.[zoneIdx] ?? false);
    }

    // 「このシグニがアップ状態であるかぎり」（`WXDi-P04-050-E1/E2`・2026-08-18）。
    // ⚠**場に居ないときは false**（`IS_SELF_DOWN` と同じ＝「ダウンしていない」を素直に反転すると
    //   場を離れた効果元まで真になる）。ゾーンが見つかったうえで `signi_down` が false のときだけ真。
    case 'IS_SELF_UP': {
      if (!sourceCardNum) return false;
      const upZoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === sourceCardNum);
      return upZoneIdx >= 0 && !(ownerState.field.signi_down?.[upZoneIdx] ?? false);
    }

    case 'IS_SELF_IN_CENTER_ZONE':
      // このシグニが中央のシグニゾーン（index 1）にあるかぎり
      if (!sourceCardNum) return false;
      return ownerState.field.signi[1]?.includes(sourceCardNum) ?? false;

    case 'IS_SELF_IN_SIDE_ZONE': {
      // このシグニが左（index 0）／右（index 2）／左か右（中央以外）のシグニゾーンにあるかぎり
      if (!sourceCardNum) return false;
      const zi = ownerState.field.signi.findIndex(s => s?.includes(sourceCardNum));
      if (zi < 0) return false;
      return cond.side === 'either' ? zi !== 1 : zi === (cond.side === 'left' ? 0 : 2);
    }

    case 'TURN_HAND_DISCARD_GTE':
      // このターンに owner（省略=self）が手札をN枚以上捨てている場合。
      // `Condition` 側（execUtils の evalCondition）と**同じ式**＝両方揃えて更新すること。
      return ((cond.owner === 'opponent' ? otherState : ownerState).turn_hand_discarded_count ?? 0) >= cond.value;

    case 'THIS_CARD_HAS_UNDER': {
      // このシグニの下にカードがあるかぎり（filter 指定時は下カードのいずれかがフィルタ一致
      // ＝「下にレベルNのシグニがあるかぎり」等。WX24-P1-043）
      if (cond.subject === 'center_lrig') return Math.max(0, ownerState.field.lrig.length - 1) >= (cond.minCount ?? 1);
      if (!sourceCardNum) return false;
      // subject:'lrig'＝**このルリグの下**＝グロウで積んだルリグスタック（`Condition` 側と同実装）。
      const stack = cond.subject === 'lrig'
        ? [ownerState.field.lrig, ownerState.field.assist_lrig_l, ownerState.field.assist_lrig_r]
            .find(z => z?.at(-1) === sourceCardNum)
        : fieldSigniStacks(ownerState).find(s => s?.at(-1) === sourceCardNum);
      if (!stack || stack.length <= 1) return false;
      const under = stack.slice(0, -1);
      const matched = !cond.filter ? under : under.filter(cn => {
        return matchesFilter(cardOf(cardMap, cn), cond.filter);
      });
      return matched.length >= (cond.minCount ?? 1) && matched.length <= (cond.maxCount ?? Infinity);
    }

    case 'SELF_HAS_KEYWORD': {
      // 自身またはセンタールリグが【keyword】を持っているかぎり（印字・解決済み付与の両方）。
      const subjectNum = cond.subject === 'center_lrig' ? ownerState.field.lrig.at(-1) : sourceCardNum;
      if (!subjectNum) return false;
      return hasKeyword(subjectNum, cond.keyword, cardMap,
        ownerState.keyword_grants, undefined,
        ownerState.keyword_grants_until_opp_turn,
        cond.subject === 'center_lrig' ? undefined : activeFieldGrantKeywordsForSigni(ownerState, otherState, subjectNum, cardMap),
        ownerState.abilities_removed, ownerState.keyword_abilities_removed,
        { state: ownerState, loss: perCardLossOf(ownerState, subjectNum) });
    }

    case 'HAS_BOND': {
      const name = cond.cardName ?? (sourceCardNum ? cardMap.get(sourceCardNum)?.CardName : undefined);
      if (!name) return false;
      return ownerState.bonds?.includes(name) ?? false;
    }

    case 'SUBSCRIBER_COUNT': {
      const cnt = ownerState.subscriber_count ?? 0;
      switch (cond.operator) {
        case 'gte': return cnt >= cond.value;
        case 'lte': return cnt <= cond.value;
        case 'eq':  return cnt === cond.value;
        case 'gt':  return cnt > cond.value;
        case 'lt':  return cnt < cond.value;
        default:    return false;
      }
    }

    case 'VIRUS_COUNT': {
      const state = cond.owner === 'self' ? ownerState : otherState;
      const virusCnt = (state.field.signi_virus ?? []).reduce((s, v) => s + v, 0);
      switch (cond.operator) {
        case 'gte': return virusCnt >= cond.value;
        case 'lte': return virusCnt <= cond.value;
        case 'eq':  return virusCnt === cond.value;
        case 'neq': return virusCnt !== cond.value;
        case 'gt':  return virusCnt > cond.value;
        case 'lt':  return virusCnt < cond.value;
        default:    return false;
      }
    }

    case 'LRIG_COLOR': {
      const lrigState = cond.owner === 'self' ? ownerState : otherState;
      const top = lrigState.field.lrig.at(-1);
      if (!top) return false;
      return cardMap.get(top)?.Color?.includes(cond.color) ?? false;
    }

    // 「あなたの場にカード名に《X》を含むセンタールリグがいるかぎり」（段2 第45バッチ）。
    // ⚠`Condition` 側（`execUtils` / `evalConditionForContinuous`）と**同じ読み**にする
    //   ＝センター（`field.lrig` の最前面）だけを見る。ルリグ不在は false（過剰実行しない側）。
    case 'LRIG_NAME_CONTAINS': {
      const nameState = cond.owner === 'self' ? ownerState : otherState;
      const nameTop = nameState.field.lrig.at(-1);
      if (!nameTop) return false;
      return cardMap.get(nameTop)?.CardName?.includes(cond.name) ?? false;
    }

    case 'SAME_ZONE_HAS_GATE': {
      // このシグニ（sourceCardNum）と同じシグニゾーンに THE DOOR【ゲート】があるかぎり
      if (!sourceCardNum) return false;
      const zi = ownerState.field.signi.findIndex(z => z?.at(-1) === sourceCardNum);
      if (zi < 0) return false;
      return (ownerState.own_gate_zones ?? []).includes(zi);
    }

    case 'SAME_ZONE_HAS_SEED': {
      // 期間つき付与の activeCondition でも、付与元シグニの現在ゾーンにある【シード】を毎回見る。
      if (!sourceCardNum) return false;
      const zi = ownerState.field.signi.findIndex(z => z?.at(-1) === sourceCardNum);
      if (zi < 0) return false;
      return (ownerState.field.signi_seeds?.[zi] ?? null) !== null;
    }

    case 'SAME_ZONE_HAS_TRAP': {
      // 🆕§5.3 `O-194`＝このシグニ（sourceCardNum）と同じシグニゾーンに【トラップ】があるかぎり（`WD23-039-A-E1`）。
      // ⚠**場全体を見る `HAS_TRAP_IN_FIELD` とは別軸**＝あちらで代用すると隣のゾーンのトラップでも成立する。
      if (!sourceCardNum) return false;
      const ziTrap = ownerState.field.signi.findIndex(z => z?.at(-1) === sourceCardNum);
      if (ziTrap < 0) return false;
      return (ownerState.field.signi_traps?.[ziTrap] ?? null) != null;
    }

    case 'SAME_ZONE_HAS_MAGIC_BOX': {
      // 🆕§5.3 `O-308`⑤＝このシグニと同じシグニゾーンに【マジックボックス】があるかぎり（`evalCondition` 側と同じ式）。
      if (!sourceCardNum) return false;
      const ziMB = ownerState.field.signi.findIndex(z => z?.at(-1) === sourceCardNum);
      if (ziMB < 0) return false;
      return (ownerState.field.signi_magic_boxes?.[ziMB] ?? null) != null;
    }

    case 'LRIG_TYPE_COUNT': {
      // 🆕§5.3 `O-194`＝センタールリグのルリグタイプ数（`CardClass` の `/` 区切り）。
      // ⚠**fail-closed**＝ルリグ不在／`CardClass` 空は 0（＝閾値 gte は成立しない）。
      const lrigTypeState = cond.owner === 'self' ? ownerState : otherState;
      return compare(countCenterLrigTypes(lrigTypeState, cardMap), cond.operator, cond.value);
    }

    case 'FIELD_HAS_GATE': {
      const gateState = cond.owner === 'self' ? ownerState : otherState;
      return (gateState.own_gate_zones ?? []).length > 0;
    }

    case 'ENERGY_HAS_CARD': {
      const enaState = cond.owner === 'self' ? ownerState : otherState;
      const matched = enaState.energy.filter(cn => matchesFilter(cardMap.get(cn), cond.filter)).length;
      return matched >= (cond.minCount ?? 1);
    }

    case 'ENERGY_EACH_LEVEL_FILTER_GTE': {
      const enaState = cond.owner === 'self' ? ownerState : otherState;
      const matched = enaState.energy.filter(cn => {
        const bare = cn.includes('#') ? cn.slice(0, cn.indexOf('#')) : cn;
        return matchesFilter(cardMap.get(cn) ?? cardMap.get(bare), cond.filter);
      });
      return cond.levels.every(level => matched.filter(cn => {
        const bare = cn.includes('#') ? cn.slice(0, cn.indexOf('#')) : cn;
        return Number((cardMap.get(cn) ?? cardMap.get(bare))?.Level) === level;
      }).length >= cond.minEach);
    }

    // 🆕`Condition` 側（`execUtils.ts` の `ZONE_SUM_COUNT`）と**同型・同判定**（2026-08-31 続き747）。
    //   ⚠effectEngine は execUtils を import できない（循環）ので数え方をここに写している。
    //   対応ゾーンは `energy` / `trash` / `hand` / `deck` / `lrig_trash` / `field`（シグニ頂点）＝
    //   **知らないゾーンは 0 へ fail-closed**（`under` などは効果元が要るので `Condition` 側だけで使う）。
    case 'ZONE_SUM_COUNT': {
      const zoneCards = (z: { zone: string; owner: 'self' | 'opponent' | 'any' }): string[] => {
        const st2 = z.owner === 'self' ? ownerState : otherState;
        switch (z.zone) {
          case 'energy': return st2.energy;
          case 'trash': return st2.trash;
          case 'hand': return st2.hand;
          case 'deck': return st2.deck;
          case 'lrig_trash': return st2.lrig_trash;
          case 'field': return fieldSigniStacks(st2).map(stack => stack?.at(-1)).filter((n): n is string => !!n);
          default: return [];
        }
      };
      // 🆕§5.3 `O-214`＝`distinctAcrossZones` は**全ゾーンを合流させてから1度だけ distinct する**
      //   （ゾーンごとに数えて足すと、同名が場とエナに1枚ずつで 2 種類に化ける）。
      if (cond.distinctAcrossZones) {
        const key = cond.distinctAcrossZones;
        const keys = new Set<string>();
        for (const z of cond.zones) {
          for (const cn of zoneCards(z)) {
            const card = cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]);
            if (!card || !matchesFilter(card, z.filter)) continue;
            const value = key === 'name' ? (card.CardName ?? '') : (card.Level ?? '');
            if (value !== '') keys.add(value);
          }
        }
        return compare(keys.size, cond.operator, cond.value);
      }
      const total = cond.zones.reduce((n, z) => {
        const cards = zoneCards(z)
          .map(cn => cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]))
          .filter((c): c is CardData => !!c && matchesFilter(c, z.filter));
        if (z.distinctBy === 'name') return n + new Set(cards.map(c => c.CardName)).size;
        if (z.distinctBy === 'level') return n + new Set(cards.map(c => c.Level ?? '').filter(l => l !== '')).size;
        return n + cards.length;
      }, 0);
      return compare(total, cond.operator, cond.value);
    }

    case 'ENERGY_COUNT_FILTER': {
      const states = cond.owner === 'any'
        ? [ownerState, otherState]
        : [cond.owner === 'self' ? ownerState : otherState];
      const cards = states.flatMap(state => state.energy)
        .map(cn => cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]))
        .filter((c): c is CardData => !!c && matchesFilter(c, cond.filter));
      // 🆕§5.3 `O-480`（2026-09-16）＝「**共通するクラスを持つ**シグニがN種類」＝クラスごとに名前の種類数を数えた最大値
      //   （`distinctClasses`＝「異なるクラスがN種類」とは別の軸）。
      const sharedClassNamesAE = (): number => {
        const byClass = new Map<string, Set<string>>();
        for (const c of cards) for (const cls of splitFieldClasses(c.CardClass)) {
          if (!byClass.has(cls)) byClass.set(cls, new Set());
          byClass.get(cls)!.add(c.CardName);
        }
        return Math.max(0, ...[...byClass.values()].map(s => s.size));
      };
      const count = cond.sharedClassDistinctNames ? sharedClassNamesAE()
        : cond.distinctName ? new Set(cards.map(c => c.CardName)).size
        : cond.distinctColor ? new Set(cards.flatMap(c => splitFieldColors(c.Color))).size
        : cond.distinctClasses ? new Set(cards.flatMap(c => splitFieldClasses(c.CardClass)
          .filter(cls => !(cond.excludeClasses ?? []).includes(cls)))).size
        : cards.length;
      return compare(count, cond.operator, cond.value);
    }

    case 'TRASH_HAS_CARD': {
      const states = cond.owner === 'any'
        ? [ownerState, otherState]
        : [cond.owner === 'self' ? ownerState : otherState];
      const cards = states.flatMap(state => state.trash)
        .map(cn => cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]))
        .filter((c): c is CardData => !!c && matchesFilter(c, cond.filter));
      const count = cond.distinctName ? new Set(cards.map(c => c.CardName)).size
        : cond.distinctClasses ? new Set(cards.flatMap(c => splitFieldClasses(c.CardClass)
          .filter(cls => !(cond.excludeClasses ?? []).includes(cls)))).size
        : cards.length;
      return count >= (cond.minCount ?? 1);
    }

    case 'LRIG_TRASH_COUNT': {
      // ルリグトラッシュの（cardType/filter一致）枚数（「ルリグトラッシュにアーツがあるかぎり」。G185）。
      // evalConditionForContinuous の同名ケースと同実装。
      const types = cond.cardType
        ? (Array.isArray(cond.cardType) ? cond.cardType : [cond.cardType])
        : null;
      const cnt = ownerState.lrig_trash.filter(n => {
        if (cond.excludeSource && n === sourceCardNum) return false;
        const c = cardMap.get(n);
        if (!c) return false;
        if (types && !types.includes(c.Type as typeof types[number])) return false;
        return !cond.filter || matchesFilter(c, cond.filter);
      }).length;
      switch (cond.operator) {
        case 'gte': return cnt >= cond.value;
        case 'lte': return cnt <= cond.value;
        case 'gt':  return cnt >  cond.value;
        case 'lt':  return cnt <  cond.value;
        case 'eq':  return cnt === cond.value;
        case 'neq': return cnt !== cond.value;
        default:    return false;
      }
    }

    case 'LRIG_DECK_COUNT': {
      const state = cond.owner === 'self' ? ownerState : otherState;
      const count = lrigDeckCardsOf(state, cardMap).length;   // クラフトは「カード」に数えない
      switch (cond.operator) {
        case 'gte': return count >= cond.value;
        case 'lte': return count <= cond.value;
        case 'gt': return count > cond.value;
        case 'lt': return count < cond.value;
        case 'eq': return count === cond.value;
        case 'neq': return count !== cond.value;
      }
      return false;
    }

    case 'SIGNI_RETURNED_TO_HAND_THIS_TURN': {
      // `Condition` 側（execUtils の evalCondition）と**同じ式**＝両方揃えて更新すること。
      // owner:'any'＝両者合算。minCount 省略（1体以上）は既存 boolean フラグも見る。
      const rthStates = cond.owner === 'any' ? [ownerState, otherState]
        : [cond.owner === 'opponent' ? otherState : ownerState];
      const rthMin = cond.minCount ?? 1;
      const rthCount = rthStates.reduce((n, st) => n + (st.signi_returned_to_hand_count_this_turn ?? 0), 0);
      if (rthMin <= 1) return rthStates.some(st => st.turn_signi_returned_to_hand === true) || rthCount >= 1;
      return rthCount >= rthMin;
    }

    case 'SIGNI_BANISHED_THIS_TURN':
      // `Condition` 側と同じ式。⚠`signi_banished_this_turn` は**バニッシュされた側**の state に積まれる。
      return ((cond.owner === 'opponent' ? otherState : ownerState).signi_banished_this_turn ?? 0) >= (cond.minCount ?? 1);

    // §5.3 O-121: `Condition` 側（`execUtils`）と**同じ式**。
    // ⚠台帳 `opp_signi_banished_this_turn` は**バニッシュした側**に積まれる（上の別軸と取り違えない）。
    case 'OPP_SIGNI_BANISHED_COUNT_THIS_TURN': {
      const obLedA = (cond.owner === 'opponent' ? otherState : ownerState).opp_signi_banished_this_turn ?? [];
      const obNA = obLedA.filter(r => {
        if (cond.byEffect && !r.byEffect) return false;
        if (!cond.filter) return true;
        // ⚠ローカル縮小版 `matchesFilter`（`:804`）＝未対応フィルタは黙って素通りする。語彙を増やすときは両方見る。
        return !!r.by && matchesFilter(cardMap.get(r.by) ?? cardMap.get(r.by.split('#')[0]), cond.filter);
      }).length;
      return compare(obNA, cond.operator, cond.value);
    }


    // §5.3 O-122: `Condition` 側（`execUtils`）と同じ式。
    case 'APPEARANCE_COST_SAME_NAME': {
      const paidA = ownerState.last_appearance_cost_cards ?? [];
      const tallyA = new Map<string, number>();
      for (const num of paidA) {
        const nm = cardOf(cardMap, num)?.CardName;
        if (!nm) continue;
        tallyA.set(nm, (tallyA.get(nm) ?? 0) + 1);
      }
      return [...tallyA.values()].some(n => n >= cond.count);
    }
    // §5.3 O-117: この効果の使用コストで、指定色が**すべて**支払われているか。
    // 🔴**1枚のエナは1色にしか数えない**＝色集合の二部マッチング（`COST_COLOR_SELECT` と同じ考え方）。
    //   単純な「union に全色が含まれる」判定だと、**マルチエナ1枚で5色すべて成立**してしまう。
    // 🔴**記録が無いときは false（fail-closed）**＝推定で倒すと過剰実行になる（`COST_COLOR_SELECT` の
    //   フォールバック推定はここでは使わない）。
    case 'PAID_COLORS_INCLUDE_ALL': {
      const need = cond.colors;
      const sets = (ownerState.last_paid_energy_colors ?? []).map(cs => cs.filter(c => need.includes(c)));
      if (sets.length === 0) return false;
      const matchByColor: Record<string, number> = {};
      const tryAssign = (ei: number, seen: Set<string>): boolean => {
        for (const col of sets[ei]) {
          if (seen.has(col)) continue;
          seen.add(col);
          if (matchByColor[col] === undefined || tryAssign(matchByColor[col], seen)) { matchByColor[col] = ei; return true; }
        }
        return false;
      };
      for (let ei = 0; ei < sets.length; ei++) tryAssign(ei, new Set());
      return need.every(c => matchByColor[c] !== undefined);
    }
    case 'SELF_DECK_TO_TRASH_THIS_TURN': {
      // `Condition` 側と同じ式。🆕`filter` 指定時は実体（`deck_to_trash_cards_this_turn`）を絞って数える。
      const stDT = cond.owner === 'opponent' ? otherState : ownerState;
      const nDT = cond.filter
        ? (stDT.deck_to_trash_cards_this_turn ?? []).filter(cn => matchesFilter(cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]), cond.filter)).length
        : (stDT.deck_to_trash_count_this_turn ?? 0);
      return nDT >= (cond.minCount ?? 1);
    }
    case 'HAND_DISCARDED_THIS_TURN': {
      // 🆕「このターンに owner が手札から〈filter〉のカードをN枚以上捨てていた場合」（2026-08-31 続き748）。
      //   ⚠実体（`turn_hand_discarded_cards`）を絞って数える＝**枚数カウンタでは filter を表せない**。
      //   ⚠`getCardNum` はこのファイルに import が無いのでインスタンス ID の `#N` はここで落とす。
      const discardedHD = (cond.owner === 'opponent' ? otherState : ownerState).turn_hand_discarded_cards ?? [];
      const nHD = cond.filter
        ? discardedHD.filter(cn => matchesFilter(cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]), cond.filter)).length
        : discardedHD.length;
      return nHD >= (cond.minCount ?? 1);
    }

    case 'ARTS_USED_THIS_TURN': {
      const artsState = cond.owner === 'self' ? ownerState : otherState;
      const usedNames = artsState.turn_arts_used_names ?? [];
      const filteredNames = cond.filter
        ? usedNames.filter(name => [...cardMap.values()].some(card => card.CardName === name && matchesFilter(card, cond.filter)))
        : usedNames;
      // exactCount＝ちょうどN枚目（`Condition` 側と同じ式＝両方揃えて更新すること）。
      if (cond.exactCount !== undefined) return filteredNames.length === cond.exactCount;
      if (cond.minCount !== undefined) return filteredNames.length >= cond.minCount;
      if (cond.color) return (artsState.turn_arts_used_colors ?? []).includes(cond.color);
      if (cond.filter) return filteredNames.length > 0;
      return artsState.turn_arts_used === true;
    }

    // 🆕§5.3 `O-259` 第12バッチ＝センタールリグのレベル比較（`Condition` 側の同名型と同じ判定式）。
    // ⚠**どちらかが読めなければ false**（fail-closed）＝レベル不明で「低い」に倒すと常時成立する。
    case 'LRIG_LEVEL_CMP_OPP': {
      const baseNumLC = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
      const myLrigLC = ownerState.field.lrig.at(-1);
      const opLrigLC = otherState.field.lrig.at(-1);
      if (!myLrigLC || !opLrigLC) return false;
      const myLvLC = parseInt((cardMap.get(myLrigLC) ?? cardMap.get(baseNumLC(myLrigLC)))?.Level ?? '', 10);
      const opLvLC = parseInt((cardMap.get(opLrigLC) ?? cardMap.get(baseNumLC(opLrigLC)))?.Level ?? '', 10);
      if (isNaN(myLvLC) || isNaN(opLvLC)) return false;
      return compare(myLvLC, cond.operator, opLvLC);
    }

    case 'AND':
      return cond.conditions.every(c => checkActiveCondition(c, ownerState, otherState, isOwnerTurn, cardMap, sourceCardNum, effectivePowers, oppTrashColorLoss, turnPhase, effectiveLevels));
  }
  // ⚠**網羅性ガード（タスク12(cxv)）**＝この switch を抜ける＝未実装の ActiveCondition 型がある、ということ。
  // 抜けた先は `return true`（＝無条件成立）なので、**未実装型を JSON に書くと過剰実行になるのに
  // 全ゲート緑のまま素通りする**（`activeCondition` に Condition 型を流用した3効果が実際にそうなっていた：
  // `WX05-021-E4`／`WXDi-P07-060-E3`／`PR-426-E3`）。`ActiveCondition` に型を足したら**必ずここに case を足す**
  // ＝足し忘れは下の `never` 代入が typecheck を落として教える。
  const _acExhaustive: never = cond;
  void _acExhaustive;
  return true;
}

function getLocationCount(state: PlayerState, location: string): number {
  switch (location) {
    case 'hand':     return state.hand.length;
    case 'trash':    return state.trash.length;
    case 'energy':   return state.energy.length;
    case 'deck':     return state.deck.length;
    case 'life_cloth': return state.life_cloth.length;
    case 'lrig_deck': return (state.lrig_deck ?? []).length;
    case 'lrig_trash': return (state.lrig_trash ?? []).length;
    // 🆕チェックゾーン（§5.3 `O-143`）＝`getLocationCards` と同じ定義で数える。
    case 'check':    return (state.field.check ? 1 : 0) + (state.field.check_rest ?? []).length
      + (state.spell_in_check_zone ? 1 : 0);
    default:         return 0;
  }
}

// 指定ロケーションのカード番号一覧（色フィルタ付きCOUNT_THRESHOLD等で使用）
function getLocationCards(state: PlayerState, location: string): string[] {
  switch (location) {
    case 'hand':       return state.hand;
    case 'trash':      return state.trash;
    case 'energy':     return state.energy;
    case 'deck':       return state.deck;
    case 'life_cloth': return state.life_cloth;
    case 'lrig_deck':  return state.lrig_deck ?? [];
    case 'lrig_trash': return state.lrig_trash ?? [];
    // 🆕チェックゾーン（§5.3 `O-143`）＝バースト確認中の1枚（`check`）＋留まっている分（`check_rest`）。
    // 🆕§5.3 `O-138`＝解決待ちのスペル（`spell_in_check_zone`）も含める（`checkZoneCards` と同じ定義）。
    case 'check':      return [...(state.field.check ? [state.field.check] : []), ...(state.field.check_rest ?? []),
      ...(state.spell_in_check_zone ? [state.spell_in_check_zone] : [])];
    default:           return [];
  }
}

// ===== フィルタ判定 =====

function matchesFilter(cardData: CardData | undefined, filter: TargetFilter | undefined): boolean {
  if (!filter || !cardData) return true;
  // OR filter: 下位フィルタのいずれかに一致し、同階層の他条件とはAND。
  // execUtils.matchesFilter と同じ意味に揃え、CONTINUOUS 計算でも和集合を扱う。
  if (filter.anyOf && !filter.anyOf.some(sub => matchesFilter(cardData, sub))) return false;
  // 🔴2026-10-24＝カード名は全角・半角を揃えて比べる（execUtils.matchesFilter と同じ。原文由来の全角名 × 半角に揃った本体）。
  if (filter.cardName && !(cardData.CardName ?? '').normalize('NFKC').includes(filter.cardName.normalize('NFKC'))) return false;
  if (filter.cardNames && !filter.cardNames.some(n => sameCardName(n, cardData.CardName))) return false;
  if (filter.cardNum  && cardData.CardNum  !== filter.cardNum)  return false;
  if (filter.cardType) {
    // 🔴2026-12-14＝種別は execUtils 版と同じ `cardTypeMatches`（旧＝完全一致＝レゾナとクラフトが「シグニ」に入らず、【常】の＋も条件も効かなかった）。
    if (!cardTypeMatches(cardData.Type, filter.cardType)) return false;
  }
  if (filter.color) {
    const colors = Array.isArray(filter.color) ? filter.color : [filter.color];
    if (!colors.some(c => cardData.Color?.includes(c))) return false;
  }
  if (filter.level !== undefined) {
    const lvNum = parseInt(cardData.Level ?? '', 10);
    if (typeof filter.level === 'number') {
      if (lvNum !== filter.level) return false;
    } else {
      if (filter.level.min !== undefined && lvNum < filter.level.min) return false;
      if (filter.level.max !== undefined && lvNum > filter.level.max) return false;
    }
  }
  if (filter.powerRange) {
    // Power「∞」はInfinity扱い（parseIntだとNaNになり「パワーX以下」フィルタを誤って通過してしまう）
    const pw = cardData.Power === '∞' ? Infinity : parseInt(cardData.Power ?? '', 10);
    if (isNaN(pw)) return false; // Power「-」等の非数値はパワー条件を満たさない
    if (filter.powerRange.min !== undefined && pw < filter.powerRange.min) return false;
    if (filter.powerRange.max !== undefined && pw > filter.powerRange.max) return false;
  }
  if (filter.levelRange) {
    const lv = parseInt(cardData.Level ?? '', 10);
    if (filter.levelRange.min !== undefined && lv < filter.levelRange.min) return false;
    if (filter.levelRange.max !== undefined && lv > filter.levelRange.max) return false;
  }
  if (filter.hasGuard !== undefined) {
    // Guard列は '1'/'0' 形式（空文字判定だと全カードがガード持ち扱いになる）
    const hasGuard = cardData.Guard === '1';
    if (filter.hasGuard !== hasGuard) return false;
  }
  if (filter.noGuard && cardData.Guard === '1') return false;
  if (filter.nonColorless) {
    const col = cardData.Color ?? '';
    if (col === '' || col === '無' || col === '無色') return false;
  }
  if (filter.story) {
    const stories = Array.isArray(filter.story) ? filter.story : [filter.story];
    if (!stories.some(s => cardClassMatches(cardData.CardClass, s))) return false;
  }
  // cardClass / cardClassExclude（execUtils 版 matchesFilter と挙動を揃える。CONTINUOUS power 計算等で使用）
  if (filter.cardClass) {
    const classes = Array.isArray(filter.cardClass) ? filter.cardClass : [filter.cardClass];
    if (!classes.some(c => cardClassMatches(cardData.CardClass, c))) return false;
  }
  if (filter.cardClassExclude) {
    const exClasses = Array.isArray(filter.cardClassExclude) ? filter.cardClassExclude : [filter.cardClassExclude];
    if (exClasses.some(c => cardData.CardClass?.includes(c))) return false;
  }
  if (filter.excludeCardName && sameCardName(filter.excludeCardName, cardData.CardName)) return false;
  // ⚠**execUtils 版とのパリティ欠落**（§5d パターンA・続き372 で発見）。この3つは execUtils の matchesFilter に
  //   あるのにこちらに無く、CONTINUOUS のパワー計算・activeCondition・HAS_CARD_IN_FIELD の評価では
  //   **黙って無視されていた**（＝絞り込みが効かない過剰判定）。live JSON の使用数は
  //   colorExclude 3／excludeResona 33／noAbilities 11。いずれも cardData だけで判定でき state を要さない。
  if (filter.colorExclude) {
    const excl = Array.isArray(filter.colorExclude) ? filter.colorExclude : [filter.colorExclude];
    if (excl.some(c => cardData.Color?.includes(c))) return false;
  }
  if (filter.excludeResona && cardData.Type?.includes('レゾナ')) return false;
  if (filter.isDisona && (cardData.Story ?? '') !== 'Dissona') return false;
  if (filter.noAbilities !== undefined) {
    // execUtils 版と同基準＝①解析済み効果が1件でもあれば能力あり ②0件は根拠にならず原文で判定
    //（CSV は素のシグニを `-` で持つ）。場の `abilities_removed` は state が要るので fieldCandidates 側の担当。
    const blankTxt = (s?: string) => { const t = (s ?? '').trim(); return t === '' || t === '-'; };
    const noAb = (cardData.effects?.length ?? 0) === 0 && blankTxt(cardData.EffectText) && blankTxt(cardData.BurstText) && cardData.gainedLifeBurstAt === undefined;
    if (filter.noAbilities !== noAb) return false;
  }
  if (filter.levelParity !== undefined) {
    const lv = parseInt(cardData.Level ?? '', 10);
    if (filter.levelParity === 'even' && lv % 2 !== 0) return false;
    if (filter.levelParity === 'odd'  && lv % 2 !== 1) return false;
  }
  // 《クロスアイコン》/《ライズアイコン》の有無（execUtils 版と同基準・GRANT_PROTECTION subjectFilter 等で使用）
  if (filter.hasCrossIcon && !(cardData.EffectText?.startsWith('《クロスアイコン》'))) return false;
  if (filter.hasRiseIcon && !hasRiseIcon(cardData)) return false;
  if (filter.noRiseIcon && hasRiseIcon(cardData)) return false;
  if (filter.noDeployConditionIcon && hasFrameIcon(cardData)) return false;
  // 🆕《リコレクトアイコン》を持たない（`noRiseIcon` と同じ印字判定の近似）。
  if (filter.noRecollectIcon && (cardData.EffectText?.includes('《リコレクトアイコン》'))) return false;
  // 🔴2026-12-14（CPU観戦の報告 426b013c）＝`hasIcon` をここだけ読んでおらず、「《クロスアイコン》を持つシグニのパワーを＋1000」
  //   （`WX08-012` ほか【常】7効果）が全部のシグニに乗っていた。判定は execUtils 版と同じ `cardHasAbilityIcon`。
  if (filter.hasIcon !== undefined && !cardHasAbilityIcon(cardData, filter.hasIcon)) return false;
  if (filter.hasLifeBurst !== undefined) {
    const hasLB = cardData.LifeBurst === '1' || cardData.gainedLifeBurstAt !== undefined;   // 効果で得た【ライフバースト】も「持つ」
    if (filter.hasLifeBurst !== hasLB) return false;
  }
  // 使用コストの合計（《色×N》の合計、コインは除く。「対戦相手のコストの合計が５以上の…効果を受けない」WX15-031）
  if (filter.costMax !== undefined || filter.costMin !== undefined) {
    let total = 0;
    for (const m of (cardData.Cost ?? '').matchAll(/《([^》]+)》×([０-９\d]+)/g)) {
      if (m[1] === 'コイン') continue;
      const n = parseInt(m[2].replace(/[０-９]/g, d => String('０１２３４５６７８９'.indexOf(d))), 10);
      if (!isNaN(n)) total += n;
    }
    if (filter.costMax !== undefined && total > filter.costMax) return false;
    if (filter.costMin !== undefined && total < filter.costMin) return false;
  }
  return true;
}

// センタールリグ＋左右アシストルリグの各グロウスタック頂点（execUtils.lrigZoneTops と同義）
function lrigZoneTops(field: PlayerState['field']): (string | undefined)[] {
  return [field.lrig?.at(-1), field.assist_lrig_l?.at(-1), field.assist_lrig_r?.at(-1)];
}

// 場のキー（execUtils.keyZoneCards と同義＝双子）。
function keyZoneCards(field: PlayerState['field']): string[] {
  return [field.key_piece, ...(field.key_piece_extra ?? [])].filter((x): x is string => !!x);
}

// 🆕§5.3 `O-194`＝センタールリグのルリグタイプ数（`execUtils.countCenterLrigTypes` と**同じ式**）。
// このファイルは循環参照を避けて `execUtils` を import しないので、`lrigZoneTops` と同じく双子で置く。
// ⚠**片方だけ直すと `LRIG_TYPE_COUNT` が評価器ごとに違う答えを返す**（§4.2 の両評価器規約）。
function countCenterLrigTypes(state: PlayerState, cardMap: Map<string, CardData>): number {
  const top = state.field.lrig?.at(-1);
  const cls = top ? cardMap.get(top.replace(/#\d+$/, ''))?.CardClass : undefined;
  return cls ? cls.split(/[/／]/).map(v => v.trim()).filter(Boolean).length : 0;
}

// ===== ゾーン状態フィルタ判定（zoneIdx ベース） =====

export function matchesStateFilter(
  state: PlayerState, zoneIdx: number, filter: TargetFilter | undefined,
  /**
   * 🆕2026-12-14（CPU観戦の報告 2b45d1af）＝クロス状態（`crossState`）を盤面から判定する材料（`collectCrossStates`）。
   *   🔴旧＝`field.cross_state` を読んでいたが、**対戦の流れでこのキーを書く場所が無い**＝「クロス状態のシグニ」は常に偽
   *   （《爆打》の【ランサー】ほか live 30効果が恒久に不成立）。⚠省略＝従来どおり `field.cross_state`。
   */
  cardMap?: Map<string, CardData>,
): boolean {
  if (!filter) return true;
  if (filter.isArmored !== undefined) {
    const v = state.field.signi_armor?.[zoneIdx] ?? false;
    if (filter.isArmored !== v) return false;
  }
  // 🆕クロス状態（2026-08-28 Sheet1 バッチ）＝`WX08-025-E2`「あなたの**クロス状態の**シグニ1体が
  //   場を離れたとき」の `triggerCondition.leftStateFilter` 評価に要る。
  //   ⚠`execUtils` の候補列挙側（:1422）には既にあったが、この状態フィルタ評価器には無く、
  //     **キーを書いても素通り＝無条件成立**していた（過剰発火）。
  if (filter.crossState !== undefined) {
    const v = isCrossZone(state, zoneIdx, cardMap);
    if (filter.crossState !== v) return false;
  }
  // 🆕「**アタックしている**シグニ」＝いま宣言中のアタッカー（`pending_signi_battle` のゾーン）。
  // ⚠CONTINUOUS の `POWER_MODIFY{count:'ALL'}` はここ（`applyDeltaToState`）でしか状態を見られない。
  if (filter.isAttacking !== undefined) {
    const v = state.pending_signi_battle?.zoneIndex === zoneIdx;
    if (filter.isAttacking !== v) return false;
  }
  if (filter.hasCharm !== undefined) {
    const v = (state.field.signi_charms?.[zoneIdx] ?? null) !== null;
    if (filter.hasCharm !== v) return false;
  }
  if (filter.hasAcce !== undefined) {
    const v = hasAcceAt(state.field, zoneIdx);
    if (filter.hasAcce !== v) return false;
  }
  // 🆕【ソウル】の有無（2026-08-31 続き747）。`hasAcce` と同じゾーン状態フィルタ。
  if (filter.hasSoul !== undefined) {
    const v = (state.field.signi_soul?.[zoneIdx] ?? null) !== null;
    if (filter.hasSoul !== v) return false;
  }
  // 🆕下にカードがある（2026-08-31 §5.2）＝スタックの高さで判定（`THIS_CARD_HAS_UNDER` と同じ式）。
  if (filter.hasUnderCards !== undefined) {
    const v = (state.field.signi?.[zoneIdx]?.length ?? 0) > 1;
    if (filter.hasUnderCards !== v) return false;
  }
  // 🆕「カードが付いているか下にカードがある」＝charm/acce/soul/下カードの OR（2026-08-31 §5.2）。
  if (filter.hasAttachedOrUnder !== undefined) {
    const v = (state.field.signi_charms?.[zoneIdx] ?? null) !== null
      || hasAcceAt(state.field, zoneIdx)
      || (state.field.signi_soul?.[zoneIdx] ?? null) !== null
      || (state.field.signi?.[zoneIdx]?.length ?? 0) > 1;
    if (filter.hasAttachedOrUnder !== v) return false;
  }
  if (filter.infected !== undefined) {
    const v = (state.field.signi_virus?.[zoneIdx] ?? 0) > 0;
    if (filter.infected !== v) return false;
  }
  if (filter.isDown !== undefined) {
    const v = isZoneDownView(state, zoneIdx);   // 🆕§5.3 `O-538` 段階5＝添字3はチアゾーンのダウン
    if (filter.isDown !== v) return false;
  }
  if (filter.isFrozen !== undefined) {
    const v = isZoneFrozen(state, zoneIdx);
    if (filter.isFrozen !== v) return false;
  }
  if (filter.isAwakened !== undefined) {
    const top = state.field.signi[zoneIdx]?.at(-1);
    const v = top ? (state.awakened_signi ?? []).includes(top) : false;
    if (filter.isAwakened !== v) return false;
  }
  if (filter.isPuppet !== undefined) {
    const top = state.field.signi[zoneIdx]?.at(-1);
    const v = top ? (state.field.puppet_signi ?? []).includes(top) : false;
    if (filter.isPuppet !== v) return false;
  }
  if (filter.isUp !== undefined) {
    const v = !isZoneDownView(state, zoneIdx);
    if (filter.isUp !== v) return false;
  }
  if (filter.isDrive !== undefined) {
    // ドライブ状態＝ルリグに乗られている乗機シグニ（lrig_riding_signi）
    const top = state.field.signi[zoneIdx]?.at(-1);
    const v = top ? (state.lrig_riding_signi ?? []).includes(top) : false;
    if (filter.isDrive !== v) return false;
  }
  if (filter.inGateZone !== undefined) {
    const v = (state.own_gate_zones ?? []).includes(zoneIdx);
    if (filter.inGateZone !== v) return false;
  }
  if (filter.inPlacedGateZone !== undefined) {
    if (filter.inPlacedGateZone !== (state.signi_gate_zones ?? []).includes(zoneIdx)) return false;
  }
  if (filter.centerZoneOnly !== undefined) {
    if (filter.centerZoneOnly !== (zoneIdx === 1)) return false;
  }
  // 左／右のシグニゾーン限定（所有者から見た表示順＝left=0 / right=2）
  if (filter.zoneSide !== undefined) {
    if (zoneIdx !== (filter.zoneSide === 'left' ? 0 : 2)) return false;
  }
  return true;
}

/**
 * ルリグ枠（center=0 / assist_l=1 / assist_r=2＝`lrigZoneTops` の並び）の**状態**フィルタ評価。
 * `matchesStateFilter` のルリグ版で、`HAS_CARD_IN_FIELD.includeLrigs` からだけ呼ぶ。
 *
 * 🔴**なぜ要るか**（2026-09-11・§5.3 `O-319`）＝`HAS_CARD_IN_FIELD` のルリグゾーン走査は
 * `isFrozen`/`crossState`/`isAwakened`/`isPuppet` が付いていると**まるごとスキップ**する。
 * ゾーン状態が `field.signi_frozen[zi]` などシグニ配列にしか無かったためで、正しい防御だった。
 * だが凍結は**ルリグにも起きる**（`field.lrig_frozen` / `assist_lrig_{l,r}_frozen`＝
 * `FREEZE{target:'LRIG'}` が書く）ので、「凍結状態の**ルリグとシグニ**が合計3体以上」
 * （`WXDi-P14-040-E1`）は**どちらの走査にも乗らず条件が丸ごと落ちていた**＝無条件発火。
 *
 * ⚠**シグニ専用の状態キーが1つでも付いていたら `false`（fail-closed）**＝ルリグには意味が無いので
 * 「素通り＝無条件成立」に倒さない（PLAN §4.2 の穴）。
 */
export function matchesLrigStateFilter(state: PlayerState, lrigIdx: number, filter: TargetFilter | undefined): boolean {
  if (!filter) return true;
  // ルリグ枠に存在しない概念のゾーン状態＝この枠は該当しない（過剰成立を作らない）。
  if (filter.crossState !== undefined || filter.isAwakened !== undefined || filter.isPuppet !== undefined
    || filter.isArmored !== undefined || filter.hasCharm !== undefined || filter.hasAcce !== undefined
    || filter.hasSoul !== undefined || filter.hasUnderCards !== undefined || filter.hasAttachedOrUnder !== undefined
    || filter.infected !== undefined || filter.isDrive !== undefined || filter.inGateZone !== undefined || filter.inPlacedGateZone !== undefined
    || filter.isAttacking !== undefined || filter.adjacentToSelf !== undefined
    || filter.centerZoneOnly !== undefined || filter.zoneSide !== undefined) return false;
  const frozen = lrigIdx === 0 ? (state.field.lrig_frozen ?? false)
    : lrigIdx === 1 ? (state.field.assist_lrig_l_frozen ?? false)
    : (state.field.assist_lrig_r_frozen ?? false);
  if (filter.isFrozen !== undefined && filter.isFrozen !== frozen) return false;
  const down = lrigIdx === 0 ? (state.field.lrig_down ?? false)
    : lrigIdx === 1 ? (state.field.assist_lrig_l_down ?? false)
    : (state.field.assist_lrig_r_down ?? false);
  if (filter.isDown !== undefined && filter.isDown !== down) return false;
  if (filter.isUp !== undefined && filter.isUp !== !down) return false;
  return true;
}

/** active な場レベル grant のうち、現在そのシグニへ適用されるものを返す。filter/zone/condition は毎回評価する。 */
export function activeFieldGrantsForSigni(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardNum: string,
  cardMap: Map<string, CardData>,
): FieldGrant[] {
  const zoneIdx = ownerState.field.signi.findIndex(stack => stack?.at(-1) === cardNum);
  if (zoneIdx < 0) return [];
  const card = cardOf(cardMap, cardNum);
  return normalizeFieldGrants(ownerState.field_grants_active, ownerState.field_keyword_grants_active)
    .filter(grant => {
      if (grant.fromMainPhase) return false;   // まだメインフェイズに入っていない（`wakeMainPhaseGrants` が外す）
      if (grant.zone !== undefined && grant.zone !== zoneIdx) return false;
      if (!matchesFilter(card, grant.filter) || !matchesStateFilter(ownerState, zoneIdx, grant.filter, cardMap)) return false;
      if (grant.condition?.type === 'FRONT_SIGNI_HAS_CHARM') {
        const frontZone = 2 - zoneIdx;
        if (!otherState.field.signi[frontZone]?.at(-1)) return false;
        if ((otherState.field.signi_charms?.[frontZone] ?? null) === null) return false;
      }
      // 🆕「その正面のシグニのパワーがN以上であるかぎり」（2026-08-31 続き749・`WD15-007-E1`）。
      // ⚠正面が空なら**不成立**（「正面のシグニのパワー」が存在しない）。実効パワーは持ち回れないので
      //   印刷値で判定する（`FRONT_SIGNI_POWER`（ActiveCondition）と同じ近似）。
      if (grant.condition?.type === 'FRONT_SIGNI_POWER_GTE') {
        const frontNumFP = otherState.field.signi[2 - zoneIdx]?.at(-1);
        if (!frontNumFP) return false;
        const fpBase = frontNumFP.includes('#') ? frontNumFP.slice(0, frontNumFP.indexOf('#')) : frontNumFP;
        const fp = cardMap.get(fpBase)?.Power === '∞' ? Infinity : parseInt(cardMap.get(fpBase)?.Power ?? '', 10);
        if (!(Number.isFinite(fp) || fp === Infinity) || fp < grant.condition.value) return false;
      }
      return true;
    });
}

export function activeFieldGrantKeywordsForSigni(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardNum: string,
  cardMap: Map<string, CardData>,
  /** 呼び出し側が数えた喪失（「効果を受けない」で失っていないシグニを見分けられる）。省略＝場の付与だけから数える。 */
  removedSet?: RemovedSet,
): string[] {
  // 🆕2026-12-06（§5.8 `WX05-019`・公式FAQ⑪）＝能力を失ったシグニには、失った**後に**適用された付与だけが残る。
  const grants = activeFieldGrantsForSigni(ownerState, otherState, cardNum, cardMap);
  let loss = perCardLossOf(ownerState, cardNum);
  if (removedSet) loss = removedSet.has(cardNum) ? mergeLoss(loss, lossOfRemoved(removedSet, cardNum)) : loss;
  else for (const g of grants) if (g.kind === 'abilityLoss') loss = mergeLoss(loss, { t: g.t ?? Infinity, ng: !!g.noNewGain });
  const blockedAt = removedSet ? removedSet.gainBlocked?.get(cardNum) : ownerState.abilities_gain_blocked?.[cardNum];
  return grants.flatMap(grant => grant.kind === 'keyword' && (grant.notAbility
    || (grantSurvives(loss, grant.t) && !(blockedAt !== undefined && (grant.t ?? 0) > blockedAt))) ? [grant.keyword] : []);
}

/** 場レベルの付与のうち、能力ではない制限だけで付いている語（「能力を得た」に数えない）。 */
export function nonAbilityFieldKeywords(ownerState: PlayerState, otherState: PlayerState, cardNum: string, cardMap: Map<string, CardData>): Set<string> {
  const kws = activeFieldGrantsForSigni(ownerState, otherState, cardNum, cardMap).flatMap(g => g.kind === 'keyword' ? [g] : []);
  const ability = new Set(kws.filter(g => !g.notAbility).map(g => g.keyword));
  return new Set(kws.filter(g => g.notAbility && !ability.has(g.keyword)).map(g => g.keyword));
}

/**
 * 🆕2026-12-22（§5.3 `O-605`・公式FAQ `PR-289`）＝【常】（自身・味方・ルリグ・場への付与）で**キーワード能力**を得ているか。
 *   「能力を持たない」の判定で `hasNoAbility`（印刷の能力＋個体に付いた付与）と必ず組にして使う。能力ではない制限（印つき）は数えない。
 */
export function gainsKeywordAbilityContinuously(
  state: PlayerState, other: PlayerState, isOwnerTurn: boolean, num: string,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>, effectivePowers?: Map<string, number>,
): boolean {
  const kws = collectContinuousGrantedKeywords(state, other, isOwnerTurn, effectsMap, cardMap, effectivePowers)[num] ?? [];
  if (kws.length === 0) return false;
  const notAb = nonAbilityFieldKeywords(state, other, num, cardMap);
  return kws.some(kw => !kw.startsWith('__') && !notAb.has(kw));
}

/** 個体の喪失＋場（ゾーン）の喪失。⚠【常】による喪失は見ない＝それを集める `collectContinuousAbilitiesRemovedSigni` の中からも呼ばれる経路用。 */
function directLossOf(state: PlayerState, otherState: PlayerState, num: string, cardMap: Map<string, CardData>): LossStamp | undefined {
  let loss = lrigLossOf(state, num);
  for (const g of activeFieldGrantsForSigni(state, otherState, num, cardMap)) {
    if (g.kind === 'abilityLoss') loss = mergeLoss(loss, { t: g.t ?? Infinity, ng: !!g.noNewGain });
  }
  return loss;
}

/**
 * `state` の場のシグニに付いている付与キーワード（両ストア）のうち、能力を失った札では残るものだけ。
 * `lost(num)`＝印刷の能力を失っているか（`hasBanishResist` に渡す）。
 * 🔴2026-12-22（`O-604`）＝旧は読み手（バニッシュ・バウンス・ダウンの耐性、パワー0のルール処理）が付与の表をそのまま読み、
 *   能力を失っても「【常】：バニッシュされない。」などが残っていた（公式FAQ WX11-038＝付与された能力も失う）。
 */
export function aliveKeywordGrants(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean, effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { grants: Record<string, string[]>; lost: (num: string) => boolean } {
  const removed = collectContinuousAbilitiesRemovedSigni(state, otherState, isOwnerTurn, effectsMap, cardMap);
  const grants: Record<string, string[]> = {};
  for (const num of new Set([...Object.keys(state.keyword_grants ?? {}), ...Object.keys(state.keyword_grants_until_opp_turn ?? {})])) {
    const alive = aliveGrantedKeywords(state, num, mergeLoss(lossOfRemoved(removed, num), lrigLossOf(state, num)));
    if (alive.length > 0) grants[num] = alive;
  }
  return { grants, lost: num => !!lossOfRemoved(removed, num) };
}

/** 付与の表（`granted_effects*`）に積む【常】の宣言（STUB）。 */
export function gainedStub(effectId: string, action: import('../types/effects').StubAction, turns?: number): CardEffect {
  return { effectId, effectType: 'CONTINUOUS', action, duration: 'PERMANENT', mandatory: true, parseStatus: 'MANUAL',
    ...(turns && turns > 1 ? { grantedTurns: turns } : {}) };
}

/**
 * 🆕2026-12-22（§5.3 `O-605`）＝そのカード（シグニ・ルリグ）が**効果で得て、いまも持っている**【常】の宣言（STUB）。
 *   個体・ゾーン・【常】・ルリグの能力喪失で失ったものは返さない。`effectsMap` が無い呼び出しは【常】による喪失だけ見ない。
 */
export function gainedStubsOf(
  state: PlayerState, otherState: PlayerState | undefined, isOwnerTurn: boolean, num: string, stubId: string,
  cardMap: Map<string, CardData>, effectsMap?: Map<string, CardEffect[]>,
): import('../types/effects').StubAction[] {
  let effs = grantedEffectsOf(state, num).filter(e => e.effectType === 'CONTINUOUS' && e.action.type === 'STUB' && e.action.id === stubId);
  if (effs.length === 0) return [];
  let loss = otherState ? directLossOf(state, otherState, num, cardMap) : lrigLossOf(state, num);
  if (otherState && effectsMap) {
    loss = mergeLoss(loss, lossOfRemoved(collectContinuousAbilitiesRemovedSigni(state, otherState, isOwnerTurn, effectsMap, cardMap, '常'), num));
  }
  effs = effectsSurvivingLoss(effs, loss);
  return effs.map(e => e.action as import('../types/effects').StubAction);
}

/** そのシグニが「【常】：このシグニがエナゾーンに置かれる場合、代わりにデッキの一番下に置かれる。」を得ているか（`WX25-CP1-003-E1`・場にいる間に調べる）。 */
export function gainsEnergyToDeckBottom(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean, num: string,
  cardMap: Map<string, CardData>, effectsMap?: Map<string, CardEffect[]>,
): boolean {
  return gainedStubsOf(state, otherState, isOwnerTurn, num, 'SELF_ENERGY_TO_DECK_BOTTOM', cardMap, effectsMap).length > 0;
}

/** 場のルリグ（センター・アシスト）が得ている【常】の宣言（STUB）を全部集める。 */
export function gainedStubsOfLrigs(
  state: PlayerState, otherState: PlayerState | undefined, isOwnerTurn: boolean, stubId: string, cardMap: Map<string, CardData>,
): import('../types/effects').StubAction[] {
  return lrigZoneTops(state.field).flatMap(n => (n ? gainedStubsOf(state, otherState, isOwnerTurn, n, stubId, cardMap) : []));
}

/**
 * そのシグニが**場レベルの能力喪失**（`FieldGrant{kind:'abilityLoss'}`）の下にあるか（§6.4 O-16）。
 * ⚠per-card の `abilities_removed` と違い、**ゾーンに紐づく**ので後からそこへ出たシグニにも効く
 *   （「（指定した）シグニゾーンにあるシグニは能力を失い、新たに得られない」の忠実表現）。
 */
export function fieldGrantRemovesAbilities(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardNum: string,
  cardMap: Map<string, CardData>,
): boolean {
  return activeFieldGrantsForSigni(ownerState, otherState, cardNum, cardMap)
    .some(grant => grant.kind === 'abilityLoss');
}

/**
 * キーを**能力の発生源として**列挙する唯一の funnel（§6.4 O-16(b)）。
 *
 * `keys_abilities_disabled`（「（この）ターン、そのプレイヤーのすべてのキーは能力を失い、新たに得られない」）が
 * 立っているあいだは空を返す＝CONT 収集・AUTO トリガー収集・【起】候補のどこから見てもキーの能力が消える。
 * ⚠従来このフラグは `effectEngine` の CONT 収集8箇所でしか見られておらず、**`triggerCollect` の AUTO と
 *   `key_piece_extra` は素通り**していた（＝「すべてのキーが能力を失う」が半分しか効いていない）。
 * ⚠**「キーが場にあるか」の判定には使わない**＝色・枚数・配置可否・トラッシュ移動は能力喪失と無関係。
 */
export function activeKeyAbilitySources(state: PlayerState): string[] {
  if (state.keys_abilities_disabled) return [];
  // 1枚単位の喪失（「対戦相手の**キー１枚**を対象とし、ターン終了時まで、それは能力を失う」＝§6.4 O-17）は
  // シグニと同じ `abilities_removed`（cardNum のリスト）に載る。全キーのフラグとは別軸なので両方見る。
  const removed = new Set(state.abilities_removed ?? []);
  return keySlotCardNums(state).filter(n => !removed.has(n));
}

/** 場のキー枠（`key_piece` ＋ `key_piece_extra`）の実体。**能力喪失を考慮しない**＝選択候補の母集団。 */
export function keySlotCardNums(state: PlayerState): string[] {
  return [state.field.key_piece, ...(state.field.key_piece_extra ?? [])]
    .filter((n): n is string => !!n);
}

// ===== CONTINUOUS BANISH / FREEZE / DOWN 状態変更計算 =====

export interface ContSigniMutation {
  effectId: string;
  type: 'BANISH' | 'FREEZE' | 'DOWN';
  targetIsHost: boolean;
  targetNums: string[];
  sourceCardNum: string;  // CONT効果の発生源シグニ（「あなたの効果によって…バニッシュされたとき」の cause 判定用＝G072群C の CONT 経路解消）
  sourceIsHost: boolean;  // 発生源の所有者（cause.ownerId の解決用）
}

/**
 * フィールド上の CONTINUOUS BANISH/FREEZE/DOWN 効果（mandatory のみ）を評価し、
 * 適用すべきシグニ変更のリストを返す。
 * BattleScreen が useEffect 内で呼び出し、返値をゲーム状態に反映する。
 */
export function calcContinuousSigniMutations(
  hostState: PlayerState,
  guestState: PlayerState,
  hostIsActive: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): ContSigniMutation[] {
  const result: ContSigniMutation[] = [];

  const scanOwner = (
    ownerState: PlayerState,
    otherState: PlayerState,
    isOwnerTurn: boolean,
    ownerIsHost: boolean,
  ) => {
    if (ownerState.all_cont_effects_negated) return;
    for (const sourceStack of fieldSigniStacks(ownerState)) {
      if (!sourceStack?.length) continue;
      const sourceNum = sourceStack[sourceStack.length - 1];
      for (const eff of (effectsMap.get(sourceNum) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (!eff.mandatory) continue;
        if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        const act = eff.action as BanishAction | FreezeAction | DownAction;
        if (act.type !== 'BANISH' && act.type !== 'FREEZE' && act.type !== 'DOWN') continue;
        // 身代わりバニッシュ等の任意（してもよい）効果は自動適用しない（WX20-055/WX25-P1-056等）
        if ((act as BanishAction).optional) continue;
        const target = act.target;
        if (target.type !== 'SIGNI') continue;
        const tgtState = target.owner === 'opponent' ? otherState : ownerState;
        const targetIsHost = target.owner === 'opponent' ? !ownerIsHost : ownerIsHost;
        const candidates: string[] = [];
        for (let zi = 0; zi < fieldSigniStacks(tgtState).length; zi++) {
          const stack = fieldSigniStacks(tgtState)[zi];
          if (!stack?.length) continue;
          const num = stack[stack.length - 1];
          if (!matchesFilter(cardMap.get(num), target.filter)) continue;
          if (!matchesStateFilter(tgtState, zi, target.filter, cardMap)) continue;
          if (act.type === 'FREEZE' && (isZoneFrozen(tgtState, zi))) continue;
          if (act.type === 'DOWN'   && (tgtState.field.signi_down?.[zi] ?? false)) continue;
          candidates.push(num);
        }
        if (candidates.length === 0) continue;
        const targetNums = target.count === 'ALL' ? candidates : candidates.slice(0, 1);
        result.push({ effectId: eff.effectId, type: act.type, targetIsHost, targetNums, sourceCardNum: sourceNum, sourceIsHost: ownerIsHost });
      }
    }
  };

  scanOwner(hostState, guestState, hostIsActive, true);
  scanOwner(guestState, hostState, !hostIsActive, false);
  return result;
}

// ===== POWER_MODIFY アクション抽出 =====

function extractPowerModifies(action: EffectAction): PowerModifyAction[] {
  if (action.type === 'POWER_MODIFY') return [action];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifies(s));
  }
  // CONDITIONAL は evalConditionForContinuous で別途条件評価するため再帰しない
  return [];
}

/** CONTINUOUS の複合能力に含まれる宣言型 STUB を収集する。 */
function extractContinuousStubs(action: EffectAction): import('../types/effects').StubAction[] {
  if (action.type === 'STUB') return [action];
  if (action.type === 'SEQUENCE') return action.steps.flatMap(extractContinuousStubs);
  return [];
}

/**
 * 🆕**CONTINUOUS の `POWER_MODIFY` で `deltaFromZone` を解く**（§5.3 `O-60` 第50バッチ・2026-09-03）。
 *
 * 🔴**それまで CONTINUOUS 側は `typeof mod.delta === 'number' ? mod.delta : 0` で、
 *   `deltaFromZone` を書いた【常】効果は無言で ±0 になっていた**（＝`O-128` 第4バッチ・第30バッチと
 *   同じ「収集契約」の罠＝逆翻訳も census も golden も緑のまま盤面が1ビットも動かない）。
 *   実行経路（`effectExecutor`）だけが `resolveCountRef` で解いていた。
 *
 * ⚠**知らないゾーンは 0 へ fail-closed**（従来と同じ＝退化しない）。
 * ⚠`filter` はカード属性（`matchesFilter`）＋盤面状態（`matchesStateFilter`・`field` のみ）で評価する。
 */
function continuousPowerDelta(
  mod: PowerModifyAction,
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
): number {
  if (!mod.deltaFromZone) return typeof mod.delta === 'number' ? mod.delta : 0;
  return countZoneUnitsForContinuous(mod.deltaFromZone, ownerState, otherState, cardMap);
}

// CONTINUOUS効果向け条件評価（ExecCtx 不要、PlayerState + cardMap のみ使用）
export function evalConditionForContinuous(
  cond: Condition,
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
  oppTrashColorLoss?: boolean,
): boolean {
  function st(owner: 'self' | 'opponent' | 'any') { return owner === 'opponent' ? otherState : ownerState; }
  function cmp(a: number, op: string, b: number) {
    switch (op) {
      case 'gte': return a >= b; case 'lte': return a <= b;
      case 'gt':  return a > b;  case 'lt':  return a < b;
      case 'eq':  return a === b; case 'neq': return a !== b;
      default: return true;
    }
  }
  switch (cond.type) {
    // ⚠この評価器の `default` は **true（permissive）** ＝未対応の条件は「制限なし」に倒れる。
    //   出撃制限（SELF_PLAY_RESTRICT）の条件をここへ足し忘れると**恒久 no-op** になり、
    //   census も golden も緑のまま素通りする（§5-2‴）。他2評価器と同じ式を必ず並べること。
    case 'TURN_HAND_DISCARD_GTE':
      return (st(cond.owner ?? 'self').turn_hand_discarded_count ?? 0) >= cond.value;
    case 'VIRUS_COUNT':
      return cmp((st(cond.owner).field.signi_virus ?? []).reduce((sum, count) => sum + count, 0), cond.operator, cond.value);
    // 🆕`FIELD_ATTACHED_COUNT`（2026-08-31 続き747・`WX18-075-E1`「このシグニはあなたのシグニに付いている
    //   **【アクセ】が合計２枚以上ある場合にしか**新たに場に出すことができない」）。
    // 🔴この評価器へ足し忘れると `default: true`＝**出撃制限が丸ごと無い**（型も golden も緑のまま）＝
    //   この switch 冒頭のコメントが警告している穴そのもの。`execUtils` 側と**同じ式**を並べる。
    case 'FIELD_ATTACHED_COUNT': {
      const kindFAC = cond.include ?? 'both';
      const countInFAC = (ps: PlayerState): number => {
        const f = ps.field;
        if (kindFAC === 'zone' && !cond.filter) return signiZoneCards(f).length;   // 🆕2026-12-13 公式FAQ `WXK11-017`
        let n = 0;
        for (let zi = 0; zi < 3; zi++) {
          if (kindFAC === 'soul') { n += f.signi_soul?.[zi] ? 1 : 0; continue; }
          if (kindFAC === 'acce') { n += acceCardsAt(f, zi).length; continue; }
          if (kindFAC !== 'under') {
            n += (f.signi_charms?.[zi] ? 1 : 0)
              + acceCardsAt(f, zi).length
              + (f.signi_soul?.[zi] ? 1 : 0)
              + (f.signi_facedown_attached?.[zi]?.length ?? 0);
          }
          if (kindFAC !== 'attached') n += Math.max(0, (f.signi[zi]?.length ?? 0) - (kindFAC === 'zone' ? 0 : 1));
        }
        return n;
      };
      const totalFAC = cond.owner === 'any'
        ? countInFAC(ownerState) + countInFAC(otherState)
        : countInFAC(st(cond.owner));
      return cmp(totalFAC, cond.operator, cond.value);
    }
    case 'SIGNI_BANISHED_THIS_TURN':
      return (st(cond.owner).signi_banished_this_turn ?? 0) >= (cond.minCount ?? 1);
    // §5.3 O-121: Condition 側（`execUtils`）と**同じ式**を並べる。
    // 🔴片側だけだと `checkActiveCondition` が case 無しで `return true`＝**無条件成立**へ落ちる（§5-2‴）。
    case 'OPP_SIGNI_BANISHED_COUNT_THIS_TURN': {
      const obLed = st(cond.owner).opp_signi_banished_this_turn ?? [];
      const obN = obLed.filter(r => {
        if (cond.byEffect && !r.byEffect) return false;
        if (!cond.filter) return true;
        // ⚠このファイルの `matchesFilter` は **execUtils とは別のローカル縮小版**（`:804`）＝未対応フィルタは
        //   黙って素通りする。ここで使うのは cardClass / color 程度なので実害は無いが、語彙を増やすときは両方見る。
        // ⚠`getCardNum` はこのファイルに import が無いので、インスタンス ID の `#N` はここで落とす。
        return !!r.by && matchesFilter(cardMap.get(r.by) ?? cardMap.get(r.by.split('#')[0]), cond.filter);
      }).length;
      return cmp(obN, cond.operator, cond.value);
    }
    case 'SELF_DECK_TO_TRASH_THIS_TURN': {
      const stDT = st(cond.owner);
      const nDT = cond.filter
        ? (stDT.deck_to_trash_cards_this_turn ?? []).filter(cn => matchesFilter(cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]), cond.filter)).length
        : (stDT.deck_to_trash_count_this_turn ?? 0);
      return nDT >= (cond.minCount ?? 1);
    }
    case 'HAND_DISCARDED_THIS_TURN': {
      // 🆕「このターンに owner が手札から〈filter〉のカードをN枚以上捨てていた場合」（2026-08-31 続き748）。
      //   ⚠実体（`turn_hand_discarded_cards`）を絞って数える＝**枚数カウンタでは filter を表せない**。
      //   ⚠`getCardNum` はこのファイルに import が無いのでインスタンス ID の `#N` はここで落とす。
      const discardedHD = st(cond.owner).turn_hand_discarded_cards ?? [];
      const nHD = cond.filter
        ? discardedHD.filter(cn => matchesFilter(cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]), cond.filter)).length
        : discardedHD.length;
      return nHD >= (cond.minCount ?? 1);
    }
    case 'SIGNI_RETURNED_TO_HAND_THIS_TURN': {
      const rthStates = cond.owner === 'any' ? [ownerState, otherState] : [st(cond.owner)];
      const rthMin = cond.minCount ?? 1;
      const rthCount = rthStates.reduce((n, s2) => n + (s2.signi_returned_to_hand_count_this_turn ?? 0), 0);
      if (rthMin <= 1) return rthStates.some(s2 => s2.turn_signi_returned_to_hand === true) || rthCount >= 1;
      return rthCount >= rthMin;
    }
    case 'FIELD_LRIGS_SHARE_COLOR':
      return fieldLrigsShareColor(st(cond.owner), cond.minCount, cardMap);
    case 'FIELD_COUNT': {
      const count = fieldSigniStacks(st(cond.owner)).filter(s => s && s.length > 0).length;
      return cmp(count, cond.operator, typeof cond.value === 'number' ? cond.value : 0);
    }
    case 'HAND_COUNT': {
      const count = st(cond.owner).hand.length;
      return cmp(count, cond.operator, typeof cond.value === 'number' ? cond.value : 0);
    }
    case 'LIFE_COUNT': {
      const count = st(cond.owner).life_cloth.length;
      return cmp(count, cond.operator, typeof cond.value === 'number' ? cond.value : 0);
    }
    case 'LIFE_COMPARE_OPP':
      return cmp(ownerState.life_cloth.length - otherState.life_cloth.length, cond.operator, cond.value ?? 0);
    case 'ENERGY_COUNT': {
      const count = st(cond.owner).energy.length;
      return cmp(count, cond.operator, typeof cond.value === 'number' ? cond.value : 0);
    }
    case 'ENERGY_COUNT_FILTER': {
      const states = cond.owner === 'any' ? [ownerState, otherState] : [st(cond.owner)];
      const cards = states.flatMap(state => state.energy)
        .map(n => cardMap.get(n) ?? cardMap.get(n.split('#')[0]))
        .filter((c): c is CardData => !!c && matchesFilter(c, cond.filter));
      // 🆕§5.3 `O-480`＝「共通するクラスを持つシグニがN種類」（上の ActiveCondition 側と同じ式）。
      const sharedClassNamesUC = (): number => {
        const byClass = new Map<string, Set<string>>();
        for (const c of cards) for (const cls of splitFieldClasses(c.CardClass)) {
          if (!byClass.has(cls)) byClass.set(cls, new Set());
          byClass.get(cls)!.add(c.CardName);
        }
        return Math.max(0, ...[...byClass.values()].map(s => s.size));
      };
      const count = cond.sharedClassDistinctNames ? sharedClassNamesUC()
        : cond.distinctName ? new Set(cards.map(c => c.CardName)).size
        : cond.distinctColor ? new Set(cards.flatMap(c => splitFieldColors(c.Color))).size
        : cond.distinctClasses ? new Set(cards.flatMap(c => splitFieldClasses(c.CardClass)
          .filter(cls => !(cond.excludeClasses ?? []).includes(cls)))).size
        : cards.length;
      return cmp(count, cond.operator, typeof cond.value === 'number' ? cond.value : 0);
    }
    case 'ENERGY_HAS_COLOR': {
      const ez = st(cond.owner).energy;
      return cond.colors.every(color => ez.some(n => cardMap.get(n)?.Color?.includes(color)));
    }
    case 'HAS_CARD_IN_FIELD': {
      // 🆕**§5.3 `O-238`（2026-09-05）**＝`negate` は本体を1つの関数に畳んで最後に反転する
      //   （`checkActiveCondition` 側と同じ意味。distinct 系・ルリグゾーン走査の全分岐に効かせるため）。
      const hcifPositive = (): boolean => {
      const hcifStates = cond.owner === 'any' ? [ownerState, otherState] : [st(cond.owner)];
      const matchedNums: string[] = [];
      // 状態フィルタ（isFrozen / isDown 等）も評価するためゾーンindex付きで走査する
      for (const hcifState of hcifStates) {
        fieldSigniStacks(hcifState).forEach((stack, zi) => {   // 🆕§5.3 `O-538` 段階5＝チアゾーンも「場」
          if (!stack?.length) return false;
          const top = stack[stack.length - 1];
          if (cond.excludeSelf && sourceCardNum && top === sourceCardNum) return false;
          if (!matchesFilter(cardMap.get(top), cond.filter) || !matchesStateFilter(hcifState, zi, cond.filter, cardMap)) return false;
          // 🆕§5.3 `O-308`②＝`adjacentToSelf`（他の2評価器と同じ式）。
          if (cond.filter?.adjacentToSelf) {
            const srcZiAdj = sourceCardNum ? hcifState.field.signi.findIndex(z => z?.at(-1) === sourceCardNum) : -1;
            if (srcZiAdj < 0 || zi === 3 || Math.abs(zi - srcZiAdj) !== 1) return false;   // チアゾーンは隣接しない
          }
          matchedNums.push(top);
        });
      }
      if (cond.distinctColors) return new Set(matchedNums.flatMap(n => splitFieldColors(cardMap.get(n)?.Color))).size >= (cond.minCount ?? 1);
      if (cond.distinctNames) return new Set(matchedNums.map(n => cardMap.get(n)?.CardName ?? n)).size >= (cond.minCount ?? 1);
      if (cond.distinctLevels) return new Set(matchedNums.map(n => cardMap.get(n)?.Level ?? '')).size >= (cond.minCount ?? 1);
      if (cond.distinctClasses) return new Set(matchedNums.flatMap(n => splitFieldClasses(cardMap.get(n)?.CardClass)
        .filter(cls => !(cond.excludeClasses ?? []).includes(cls)))).size >= (cond.minCount ?? 1);
      if (matchedNums.length >= (cond.minCount ?? 1)) return true;
      // ルリグゾーン走査：「場に《X》がいる」で X がルリグ名の場合（crossState/isFrozen/isAwakened/isPuppet はシグニ専用）
      // ⚠**isPuppet が抜けていた**（2026-08-18 実測）＝execUtils.evalCondition（:1752）は4つとも除外しているのに
      //   こちらは3つで、matchesFilter は isPuppet を見ないため**ルリグが「傀儡状態のシグニ」として数えられる**。
      //   判定器が2つある語彙は片方だけ穴が空く（続き378 の教訓）＝両方を必ず揃える。
      // 🆕`includeLrigs`（§5.3 `O-319`）＝**シグニとルリグを合算して minCount と比べる**。
      //   ⚠既定のルリグ走査は「1体でも居れば true」の早期 return だが、合算では**件数を足してから**比べる。
      if (cond.includeLrigs) {
        let lrigHits = 0;
        for (const state of hcifStates) {
          lrigZoneTops(state.field).forEach((ln, li) => {
            if (!ln || !matchesFilter(cardMap.get(ln), cond.filter)) return;
            if (!matchesLrigStateFilter(state, li, cond.filter)) return;
            lrigHits++;
          });
        }
        return matchedNums.length + lrigHits >= (cond.minCount ?? 1);
      }
      if (!cond.filter?.crossState && !cond.filter?.isFrozen && !cond.filter?.isAwakened && !cond.filter?.isPuppet && !cond.filter?.adjacentToSelf) {
        // 🆕2026-12-05＝キーゾーンも（`WX22-014`）。
        return hcifStates.some(state => lrigZoneTops(state.field).some(ln => ln && matchesFilter(cardMap.get(ln), cond.filter))
          || (!!cond.filter?.cardName && keyZoneCards(state.field).some(k => !(cond.excludeSelf && sourceCardNum && k === sourceCardNum) && matchesFilter(cardMap.get(k), cond.filter))));
      }
      return false;
      };
      return cond.negate ? !hcifPositive() : hcifPositive();
    }
    case 'HAS_KEY_IN_FIELD': {
      const f = st(cond.owner).field;
      return f.key_piece != null || (f.key_piece_extra?.length ?? 0) > 0;
    }
    case 'ALL_FIELD_SIGNI_MATCH': {
      // 「場のすべてのシグニが＜C＞/《X》」＝各スタック頂点が全て filter 一致（1体以上必須）。CONT ゲート用（execUtils と同実装）。
      const afTops = fieldSigniStacks(st(cond.owner))
        .map(stack => (stack && stack.length ? stack[stack.length - 1] : null))
        .filter((n): n is string => n !== null);
      return afTops.length > 0 && afTops.every(top => matchesFilter(cardMap.get(top), cond.filter));
    }
    case 'TRASH_HAS_CARD': {
      const stripCC = oppTrashColorLoss && cond.owner === 'self';
      const states = cond.owner === 'any' ? [ownerState, otherState] : [st(cond.owner)];
      const cards = states.flatMap(state => state.trash).map(n => cardMap.get(n) ?? cardMap.get(n.split('#')[0]))
        .filter((c): c is CardData => !!c)
        .map(c => stripCC ? { ...c, Color: '', CardClass: '' } : c)
        .filter(c => matchesFilter(c, cond.filter));
      const count = cond.distinctName ? new Set(cards.map(c => c.CardName)).size
        : cond.distinctClasses ? new Set(cards.flatMap(c => splitFieldClasses(c.CardClass)
          .filter(cls => !(cond.excludeClasses ?? []).includes(cls)))).size
        : cards.length;
      return count >= (cond.minCount ?? 1);
    }
    case 'LRIG_LEVEL': {
      // 🆕2026-11-27＝実行時の比較値（`valueRef`）はここでは解けない＝不成立（fail-closed）。
      if ('valueRef' in cond && cond.valueRef !== undefined) return false;
      const field = st(cond.owner).field;
      const tops = cond.allFieldLrigs
        ? lrigZoneTops(field).filter((n): n is string => !!n)
        : [field.lrig.at(-1)].filter((n): n is string => !!n);
      if (tops.length === 0) return false;
      return tops.every(n => {
        return cmp(parseInt(cardOf(cardMap, n)?.Level ?? '-1', 10), cond.operator, cond.value);
      });
    }
    case 'LRIG_STORY': {
      const lrig = st(cond.owner).field.lrig;
      const top = lrig[lrig.length - 1];
      if (!top) return false;   // ⚠ルリグ不在は negate でも false（execUtils と同扱い）
      // 🔴2026-10-24＝全角・半角を揃えて比べる（条件は全角「ＬｏＶ」・ルリグのクラスは半角「LoV」＝成立しなかった）。execUtils と同じ。
      const isStory = cardMap.get(top)?.CardClass?.normalize('NFKC').includes(cond.story.normalize('NFKC')) ?? false;
      return cond.negate ? !isStory : isStory;
    }
    case 'HAS_BOND': {
      const name = cond.cardName ?? (sourceCardNum ? cardMap.get(sourceCardNum)?.CardName : undefined);
      if (!name) return false;
      return ownerState.bonds?.includes(name) ?? false;
    }
    case 'LRIG_TRASH_COUNT': {
      const types = cond.cardType
        ? (Array.isArray(cond.cardType) ? cond.cardType : [cond.cardType])
        : null;
      const cnt = ownerState.lrig_trash.filter(n => {
        if (cond.excludeSource && n === sourceCardNum) return false;
        const c = cardMap.get(n);
        if (!c) return false;
        if (types && !types.includes(c.Type as typeof types[number])) return false;
        return !cond.filter || matchesFilter(c, cond.filter);
      }).length;
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'FIELD_CLASS_COUNT': {
      // 場のシグニのうち CardClass が story を含むものの数（execUtils.evalCondition と同実装）
      const cnt = fieldSigniStacks(st(cond.owner)).reduce((n, stack) => {
        const top = stack?.at(-1);
        if (!top) return n;
        return cardMap.get(top)?.CardClass?.includes(cond.story) ? n + 1 : n;
      }, 0);
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'FIELD_SIGNI_POWER_COUNT': {
      // 場のシグニのうちパワーが minPower 以上のものの数。CONTINUOUS 評価では effectivePowers を持たないため
      // ベースパワー（cardMap の Power）で近似する（出撃制限ゲート用途では十分な保守的近似）。
      const cnt = fieldSigniStacks(st(cond.owner)).reduce((n, stack) => {
        const top = stack?.at(-1);
        if (!top) return n;
        const pw = parseInt(cardMap.get(top)?.Power ?? '0', 10) || 0;
        return pw >= cond.minPower ? n + 1 : n;
      }, 0);
      return cmp(cnt, cond.operator, cond.value);
    }
    case 'LRIG_NAME_CONTAINS': {
      const lrig = st(cond.owner).field.lrig;
      const top = lrig[lrig.length - 1];
      if (!top) return false;
      return cardMap.get(top)?.CardName?.includes(cond.name) ?? false;
    }
    case 'AND':
      return cond.conditions.every(c => evalConditionForContinuous(c, ownerState, otherState, cardMap, sourceCardNum, oppTrashColorLoss));
    case 'OR':
      return cond.conditions.some(c => evalConditionForContinuous(c, ownerState, otherState, cardMap, sourceCardNum, oppTrashColorLoss));
    default:
      return true;
  }
}

/**
 * 自身出撃制限（SELF_PLAY_RESTRICT・Opusタスク12(xlix)）：cardNum を **通常召喚**（handleSummonSigni）で
 * 場に出せるかを評価する。制限が無ければ true。
 *  - never=true：常に false（効果でのみ配置可能）。
 *  - condition あり：evalConditionForContinuous で評価し、満たさないとき false（配置不可）。
 *    ownerState＝召喚するプレイヤー（この時点で当該カードはまだ手札にあり場に含まれない）／otherState＝相手。
 *  - 未対応語彙で condition を付けられなかったカードは condition 省略＝permissive（true・従来の inert no-op と同値）。
 * evalConditionForContinuous の default は true（＝評価不能な条件は許可）なので、過剰制限（正当な召喚を弾く退化）を避ける。
 */
export function canSelfPlay(
  effects: CardEffect[] | undefined,
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  sourceCardNum?: string,
): boolean {
  if (!effects) return true;
  for (const eff of effects) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const a = eff.action;
    if (!a || a.type !== 'SELF_PLAY_RESTRICT') continue;
    if (a.never) return false;
    if (a.condition && !evalConditionForContinuous(a.condition, ownerState, otherState, cardMap, sourceCardNum)) return false;
  }
  return true;
}

function extractPowerSets(action: EffectAction): PowerSetAction[] {
  if (action.type === 'POWER_SET') return [action as PowerSetAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerSets(s));
  }
  return [];
}

function extractPowerModifiesPerStack(action: EffectAction): PowerModifyPerStackAction[] {
  if (action.type === 'POWER_MODIFY_PER_STACK') return [action as PowerModifyPerStackAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerStack(s));
  }
  return [];
}

function extractPowerModifiesPerField(action: EffectAction): PowerModifyPerFieldAction[] {
  if (action.type === 'POWER_MODIFY_PER_FIELD') return [action as PowerModifyPerFieldAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerField(s));
  }
  return [];
}

function extractPowerModifiesPerLevelSum(action: EffectAction): PowerModifyPerLevelSumAction[] {
  if (action.type === 'POWER_MODIFY_PER_LEVEL_SUM') return [action as PowerModifyPerLevelSumAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerLevelSum(s));
  }
  return [];
}

function extractPowerModifiesPerLrigLevel(action: EffectAction): PowerModifyPerLrigLevelAction[] {
  if (action.type === 'POWER_MODIFY_PER_LRIG_LEVEL') return [action as PowerModifyPerLrigLevelAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerLrigLevel(s));
  }
  return [];
}

function extractPowerModifiesBySource(action: EffectAction): PowerModifyBySourceAction[] {
  if (action.type === 'POWER_MODIFY_BY_SOURCE') return [action as PowerModifyBySourceAction];
  if (action.type === 'SEQUENCE') return action.steps.flatMap(extractPowerModifiesBySource);
  return [];
}

function extractPowerModifiesPerHandCount(action: EffectAction): PowerModifyPerHandCountAction[] {
  if (action.type === 'POWER_MODIFY_PER_HAND_COUNT') return [action as PowerModifyPerHandCountAction];
  if (action.type === 'SEQUENCE') return action.steps.flatMap(extractPowerModifiesPerHandCount);
  return [];
}

function extractPowerModifiesPerTrashCount(action: EffectAction): PowerModifyPerTrashCountAction[] {
  if (action.type === 'POWER_MODIFY_PER_TRASH_COUNT') {
    const a = action as PowerModifyPerTrashCountAction;
    if (!a.until) return [a]; // until あり = ACTIVATED（executor処理）、なし = CONTINUOUS
  }
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerTrashCount(s));
  }
  return [];
}

function extractPowerModifiesPerLifeCount(action: EffectAction): PowerModifyPerLifeCountAction[] {
  if (action.type === 'POWER_MODIFY_PER_LIFE_COUNT') return [action as PowerModifyPerLifeCountAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerLifeCount(s));
  }
  return [];
}

// デッキ枚数 N 枚につきパワー±M（PR-442「デッキの枚数10枚につき＋4000」）。この型だけ CONTINUOUS 計算層に
// 実装が無く、effectExecutor 側の「（effectEngine処理）」というコメントが虚偽で常に無効化されていた（続き84・タスク12(vi)）。
function extractPowerModifiesPerDeckCount(action: EffectAction): PowerModifyPerDeckCountAction[] {
  if (action.type === 'POWER_MODIFY_PER_DECK_COUNT') return [action as PowerModifyPerDeckCountAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerDeckCount(s));
  }
  return [];
}

function extractPowerModifiesPerVirusCount(action: EffectAction): PowerModifyPerVirusCountAction[] {
  if (action.type === 'POWER_MODIFY_PER_VIRUS_COUNT') return [action as PowerModifyPerVirusCountAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerVirusCount(s));
  }
  return [];
}

function extractPowerModifiesPerEnergyColor(action: EffectAction): PowerModifyPerEnergyColorAction[] {
  if (action.type === 'POWER_MODIFY_PER_ENERGY_COLOR') return [action as PowerModifyPerEnergyColorAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerEnergyColor(s));
  }
  return [];
}

/** 自身の色の種類比例（`POWER_MODIFY_PER_OWN_COLOR`）を SEQUENCE の中まで拾う。 */
function extractPowerModifiesPerOwnColor(action: EffectAction): PowerModifyPerOwnColorAction[] {
  if (action.type === 'POWER_MODIFY_PER_OWN_COLOR') return [action as PowerModifyPerOwnColorAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerOwnColor(s));
  }
  return [];
}

function extractPowerModifiesPerEnergy(action: EffectAction): PowerModifyPerEnergyAction[] {
  if (action.type === 'POWER_MODIFY_PER_ENERGY') return [action as PowerModifyPerEnergyAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerEnergy(s));
  }
  return [];
}

function extractPowerModifiesPerCharm(action: EffectAction): PowerModifyPerCharmAction[] {
  if (action.type === 'POWER_MODIFY_PER_CHARM') {
    const a = action as PowerModifyPerCharmAction;
    if (!a.until) return [a]; // until なし = CONTINUOUS（until あり = ACTIVATED は executor 処理）
  }
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractPowerModifiesPerCharm(s));
  }
  return [];
}

/**
 * ACTIVATED 効果の POWER_MODIFY_PER_LRIG_LEVEL を解決して temp_power_mods 相当の delta を計算する。
 * @returns [cardNum, delta] ペア配列（BattleScreenで temp_power_mods に追加する）
 */
export function resolvePowerModifyPerLrigLevel(
  action: PowerModifyPerLrigLevelAction,
  _targetCardNum: string,
  ownerState: PlayerState,
  opState: PlayerState,
  cardMap: Map<string, CardData>,
): number {
  const lrigState = action.lrigOwner === 'self' ? ownerState : opState;
  const lrigNum = lrigState.field.lrig.at(-1);
  const lv = parseInt(cardMap.get(lrigNum ?? '')?.Level ?? '0', 10);
  return isNaN(lv) ? 0 : action.deltaPerLevel * lv;
}

function extractCostIncreases(action: EffectAction): CostIncreaseAction[] {
  if (action.type === 'COST_INCREASE') return [action as CostIncreaseAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractCostIncreases(s));
  }
  return [];
}

function extractCostReductions(action: EffectAction): CostReductionAction[] {
  if (action.type === 'COST_REDUCTION') return [action as CostReductionAction];
  if (action.type === 'SEQUENCE') {
    return action.steps.flatMap(s => extractCostReductions(s));
  }
  return [];
}

/** SEQUENCE ステップ内を再帰的に探索し BANISH_REDIRECT アクションを収集する。 */
export function collectBanishRedirectActions(action: EffectAction): import('../types/effects').BanishRedirectAction[] {
  if (action.type === 'BANISH_REDIRECT') return [action as import('../types/effects').BanishRedirectAction];
  if (action.type === 'SEQUENCE') {
    return (action as import('../types/effects').SequenceAction).steps.flatMap(s => collectBanishRedirectActions(s));
  }
  return [];
}

/** SEQUENCE ステップ内を再帰的に探索し BANISH_REDIRECT が含まれるか判定する。 */
export function hasBanishRedirectInAction(action: EffectAction): boolean {
  return collectBanishRedirectActions(action).length > 0;
}

/**
 * CONTINUOUS BANISH_REDIRECT を持つシグニ `holderNum` が、いま起きているバニッシュに対して
 * 置換を適用できるか（2026-07-19 続き217）。
 * @param battlingNum バトル中のそのプレイヤー側のシグニ。バトル以外の経路（パワー0以下での消滅等）は null。
 *
 * `bySource` 無し＝無条件（従来どおり場にあるだけで適用）。
 * `bySource` 有り＝「このシグニとの/による」バニッシュに限るので、能力の持ち主自身がバトル当事者の
 * ときだけ適用する。バトル経路でない（battlingNum=null）なら適用しない。
 *
 * `banished`（タスク12(xliv)(a)）＝被バニッシュシグニの属性。渡すと target.filter の属性限定
 * （レベル/凍結/感染/チャーム）を評価して一致しないバニッシュには適用しない。未指定＝限定を評価しない
 * （後方互換。効果経路など属性が取れない呼び出しは従来どおり）。
 */
export interface BanishedCardAttrs {
  zoneIdx?: number; // 除去前の signi ゾーン位置。場外/不明は undefined
  level?: number;    // 実効レベル（printed + temp_level_mods）。未取得は undefined
  frozen: boolean;   // 凍結中（signi_frozen[zone]）
  hasCharm: boolean; // 【チャーム】が付いている（signi_charms[zone]）
  infected: boolean; // 感染状態（signi_virus[zone] > 0）
}

/** BANISH_REDIRECT の target.filter の属性限定が被バニッシュシグニに一致するか。
 *  制限フィールド（level/isFrozen/hasCharm/infected）が無ければ true（無条件）。
 *  cardType 等の非制限フィールドは無視（対象は常にシグニ）。 */
function banishRedirectFilterMatches(a: import('../types/effects').BanishRedirectAction, b: BanishedCardAttrs): boolean {
  const f = a.target?.filter;
  if (!f) return true;
  if (f.level !== undefined) {
    if (b.level === undefined) return false;
    if (typeof f.level === 'number') { if (b.level !== f.level) return false; }
    else {
      if (f.level.min !== undefined && b.level < f.level.min) return false;
      if (f.level.max !== undefined && b.level > f.level.max) return false;
    }
  }
  if (f.isFrozen === true && !b.frozen) return false;
  if (f.hasCharm === true && !b.hasCharm) return false;
  if (f.infected === true && !b.infected) return false;
  return true;
}

export function banishRedirectAppliesFrom(
  action: EffectAction,
  holderNum: string,
  battlingNum: string | null,
  banished?: BanishedCardAttrs,
  opts?: { excludeWhenPowerZero?: boolean; effectSourceNum?: string },
): boolean {
  const acts = collectBanishRedirectActions(action);
  if (acts.length === 0) return false;
  return acts.some(a => {
    if (a.bySource === 'battle_with_this' && !(battlingNum !== null && holderNum === battlingNum)) return false;
    if (a.bySource === 'by_this'
        && !((battlingNum !== null && holderNum === battlingNum)
          || (opts?.effectSourceNum !== undefined && holderNum === opts.effectSourceNum))) return false;
    if (a.bySource !== undefined && a.bySource !== 'battle_with_this' && a.bySource !== 'by_this'
        && !(battlingNum !== null && holderNum === battlingNum)) return false;
    // 効果経路（バトルでもパワー0消滅でもない）は whenPowerZero 限定を弾く（パワー0経路専用の置換を効果バニッシュに掛けない）
    if (opts?.excludeWhenPowerZero && a.whenPowerZero === true) return false;
    if (banished !== undefined && !banishRedirectFilterMatches(a, banished)) return false;
    return true;
  });
}

/**
 * 🆕**【常】BANISH_REDIRECT の持ち主候補**（2026-10-01・バグ報告 89430a18）＝場のシグニ（`zi` つき）＋**センタールリグ**（`zi:-1`）。
 * 🔴旧＝4つの走査（効果経路／パワー0／バトル×2）が**場のシグニだけ**を見ており、ルリグの【常】
 *   （`WX21-005` ナナシ　其ノ後「対戦相手の感染状態のシグニがバニッシュされる場合、エナゾーンに置かれる代わりにトラッシュに置かれる」）が
 *   **どの経路でも一度も効いていなかった**。⚠`zi:-1` は `frontOnly`（正面限定）に決して当たらない＝ルリグに正面は無い。
 */
export function banishRedirectHolders(holder: PlayerState): { num: string; zi: number }[] {
  const out: { num: string; zi: number }[] = [];
  // 🆕2026-12-06（§5.8 `WX05-018` の照合）＝**能力を失ったシグニは持ち主にしない**（ルリグと同じ）。旧＝シグニだけ見ておらず、
  //   能力を失ったアークエナジェでも「エナの代わりにトラッシュ」が効いていた（4経路＝効果／パワー0／バトル×2 がここを通る）。
  const lost = new Set(holder.abilities_removed ?? []);
  fieldSigniStacks(holder).forEach((stack, zi) => { const n = stack?.at(-1); if (n && !lost.has(n)) out.push({ num: n, zi }); });
  const lrig = holder.field.lrig.at(-1);
  if (lrig && !centerLrigAbilitiesLost(holder) && !(holder.abilities_removed ?? []).includes(lrig)) out.push({ num: lrig, zi: -1 });
  return out;
}

/** frontOnly の位置限定を、能力保持側 zi と除去前の被バニッシュ側 zoneIdx で評価する。 */
export function banishRedirectFrontMatches(
  action: EffectAction,
  holderZoneIdx: number,
  banished?: BanishedCardAttrs,
): boolean {
  const acts = collectBanishRedirectActions(action);
  return acts.some(a => a.frontOnly !== true || banished?.zoneIdx === 2 - holderZoneIdx);
}

/**
 * 場のシグニ1体の**実効レベル**（表記レベル＋`temp_level_mods`）。レベル不明・場に居ないは 0。
 * ⚠`calcSigniLevels` は【常】の動的レベル（`LEVEL_MOD_PER_COUNT` 等）まで見る重い版で、
 *   `calcFieldPowers` の中から呼ぶと計算順が絡む。パワー計算中の倍率にはこちらの軽い版を使う
 *   （`computeBanishedAttrs` の level と同じ取り方＝engine 内で同一の意味になる）。
 */
export function effectiveSigniLevel(
  state: PlayerState,
  num: string,
  cardMap: Map<string, CardData>,
): number {
  const base = parseInt(cardOf(cardMap, num)?.Level ?? '', 10);
  if (isNaN(base)) return 0;
  return base + (state.temp_level_mods ?? []).filter(m => m.cardNum === num).reduce((s, m) => s + m.delta, 0);
}

/**
 * 被バニッシュシグニの属性（レベル/凍結/チャーム/感染）を除去前の盤面から取得する（タスク12(xliv)）。
 * `banishRedirectFilterMatches` の target.filter 属性限定を評価するのに使う。
 * removeFromField 前の state と対象 num を渡すこと（除去後はゾーン添字状態が失われる）。
 * 対象が場に居ない/レベル不明なら level は undefined（level フィルタは不成立扱い）。
 */
export function computeBanishedAttrs(
  state: PlayerState,
  num: string,
  cardMap: Map<string, CardData>,
): BanishedCardAttrs | undefined {
  const zi = state.field.signi.findIndex(s => s?.at(-1) === num);
  if (zi < 0) return undefined;
  const base = parseInt(cardMap.get(num)?.Level ?? '', 10);
  const level = isNaN(base)
    ? undefined
    : base + (state.temp_level_mods ?? []).filter(m => m.cardNum === num).reduce((s, m) => s + m.delta, 0);
  return {
    zoneIdx: zi,
    level,
    frozen: (isZoneFrozen(state, zi)),
    hasCharm: (state.field.signi_charms?.[zi] ?? null) !== null,
    infected: (state.field.signi_virus?.[zi] ?? 0) > 0,
  };
}

/**
 * 効果経路（バトル/パワー0以外）のバニッシュに対し、置換能力の持ち主 `holder` の場にある
 * 【常】 BANISH_REDIRECT（redirectTo:'trash'）が適用されるかを、on-the-fly で走査する（タスク12(xliv)(a2)）。
 *
 * BattleScreen のバトル・パワー0経路と同じく `banishRedirectAppliesFrom` で判定するが、効果経路なので
 * `battlingNum=null`（`bySource:'battle_with_this'`＝「このシグニとのバトルによる」は不適用。
 * `bySource:'by_this'`＝「このシグニによる」は `effectSourceNum` が holder 自身のときだけ適用＝タスク12(xliv)(a3)）
 * ＋`excludeWhenPowerZero`
 * （パワー0専用の置換は不適用）で絞る。`banished` 属性で target.filter（レベル/凍結/感染/チャーム）も評価する。
 *
 * activeCondition は holder 視点で評価する。`DURING_ATTACK_PHASE` 限定の置換は turnPhase が判らない効果経路
 * では発火経路（アタックフェイズか）を確定できないため保守的にスキップする（過剰発火を避ける＝軽微な過小実行）。
 * turnPhase が渡されればそれで正しく評価する。
 */
export function fieldEffectBanishRedirectToTrash(
  holder: PlayerState,
  victim: PlayerState,
  cardMap: Map<string, CardData>,
  banished?: BanishedCardAttrs,
  turnPhase?: TurnPhase,
  effectivePowers?: Map<string, number>,
  effectSourceNum?: string,
): boolean {
  for (const { num: n, zi } of banishRedirectHolders(holder)) {
    for (const e of filterIconGated(cardMap.get(n)?.effects ?? [], holder, n, cardMap)) {
      if (e.effectType !== 'CONTINUOUS') continue;
      if (!banishRedirectAppliesFrom(e.action, n, null, banished, { excludeWhenPowerZero: true, effectSourceNum })) continue;
      // frontOnly は能力保持側の zi が必要なので、この場効果走査でだけ位置を突き合わせる。
      // 被バニッシュ位置が不明なら過剰 redirect を避けて不適用。
      if (!banishRedirectFrontMatches(e.action, zi, banished)) continue;
      // フェイズ限定の置換は効果経路で phase が不明なら保守的にスキップ（過剰発火を避ける）
      if (e.activeCondition?.type === 'DURING_ATTACK_PHASE' && turnPhase === undefined) continue;
      // isOwnerTurn は turnPhase 未指定時の DURING_ATTACK_PHASE では使われず、他の condition（HAS_CARD_IN_FIELD 等）は
      // ターン非依存なので true 固定でよい
      if (!checkActiveCondition(e.activeCondition, holder, victim, true, cardMap, n, effectivePowers, undefined, turnPhase)) continue;
      return true;
    }
  }
  return false;
}

// ===== フィールドシグニの有効パワー計算 =====

/**
/**
 * LEVEL_MOD_PER_COUNT CONTINUOUS効果によるシグニのレベル修正マップを構築する。
 * ownerState のシグニが対象。otherState の盤面状況（チャーム数等）を参照する。
 */
function buildLevelMods(
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): Map<string, number> {
  const levelMods = new Map<string, number>();
  const toHW = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack || stack.length === 0) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      const card = cardMap.get(topNum);
      const txt = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
      const baseLv = parseInt(card?.Level ?? '', 10);
      if (isNaN(baseLv)) continue;
      if (act.id === 'LEVEL_MOD_PER_COUNT') {
        // "対戦相手の場にある【チャーム】N枚につきN減る"
        const m = txt.match(/対戦相手の場にある【チャーム】([０-９\d]*)枚?につき([０-９\d]+)減る/);
        if (m) {
          const divisor = parseInt(toHW(m[1] || '1')) || 1;
          const delta = parseInt(toHW(m[2])) || 1;
          const charmCount = charmsOnField(otherState).length;
          levelMods.set(topNum, Math.max(0, baseLv - Math.floor(charmCount / divisor) * delta));
        }
      } else if (act.id === 'DYNAMIC_LEVEL_BY_ENERGY') {
        // "エナゾーンにある(カード|シグニ|スペル)N枚につき＋M"（N枚=除数。省略時1）
        const m = txt.match(/エナゾーンにある(カード|シグニ|スペル)([０-９\d]*)枚?につき[＋+]([０-９\d]+)/);
        const typeStr = m?.[1] ?? 'カード';
        const divisor = m ? (parseInt(toHW(m[2] || '1')) || 1) : 1;
        const delta = m ? (parseInt(toHW(m[3])) || 1) : 1;
        const energyCount = ownerState.energy.filter(cn => {
          if (typeStr === 'カード') return true;
          return cardMap.get(cn)?.Type === typeStr;
        }).length;
        levelMods.set(topNum, baseLv + Math.floor(energyCount / divisor) * delta);
      }
    }
  }
  // 🆕**スタック下カードの CONTINUOUS `LEVEL_MODIFY{aboveSelf}` をホストへ適用**
  //   （2026-09-01 続き760・`WX25-CP1-TK2A-E1`「これの上にある《鰐渕アカリ（正月）》の**レベルを＋１**し」）。
  //   🔴上のループは各ゾーンの**最前面だけ**を効果元にするので、クラフト（下段）の能力は1つも拾われない
  //     ＝**書いても恒久 no-op**。パワー側は `calcFieldPowers` の aboveSelf ループが既に同じことをしている。
  //   ⚠`activeCondition` 付きは評価器を通していないので適用しない（過剰実行を作らない側へ倒す）。
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack || stack.length < 2) continue;
    const hostNum = stack[stack.length - 1];
    const host = cardOf(cardMap, hostNum);
    const hostLv = levelMods.get(hostNum) ?? parseInt(host?.Level ?? '', 10);
    if (isNaN(hostLv)) continue;
    let delta = 0;
    for (const underNum of stack.slice(0, -1)) {
      for (const eff of (effectsMap.get(underNum) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS' || eff.activeCondition) continue;
        if (eff.action.type !== 'LEVEL_MODIFY') continue;
        const lm = eff.action as import('../types/effects').LevelModifyAction;
        if (!lm.target?.filter?.aboveSelf || typeof lm.delta !== 'number') continue;
        const rest = { ...lm.target.filter }; delete rest.aboveSelf;
        if (Object.keys(rest).length > 0 && !matchesFilter(host, rest)) continue;
        delta += lm.delta;
      }
    }
    if (delta !== 0) levelMods.set(hostNum, Math.max(0, hostLv + delta));
  }
  return levelMods;
}

/**
 * フィールド上シグニの実効レベルを計算して返す（LEVEL_MOD_PER_COUNT等を適用済み）。
 * BattleScreen でのレベル表示や条件チェックに使用する。
 */
export function calcSigniLevels(
  myState: PlayerState,
  opState: PlayerState,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): Map<string, number> {
  const levels = new Map<string, number>();
  for (const state of [myState, opState]) {
    for (const stack of fieldSigniStacks(state)) {
      if (!stack || stack.length === 0) continue;
      const topNum = stack[stack.length - 1];
      const baseLv = parseInt(cardMap.get(topNum)?.Level ?? '', 10);
      if (!isNaN(baseLv)) levels.set(topNum, baseLv);
    }
  }
  const modsMe = buildLevelMods(myState, opState, effectsMap, cardMap);
  const modsOp = buildLevelMods(opState, myState, effectsMap, cardMap);
  for (const [k, v] of modsMe) levels.set(k, v);
  for (const [k, v] of modsOp) levels.set(k, v);
  // 🔴2026-12-23（公式FAQ `WX14-003`）＝**「ターン終了時まで、レベルを±N」（`temp_level_mods`）もここで足す**。
  //   旧＝【常】だけ＝「レベルN以上であるかぎり」の判定と、リミット超過・レベル超過・限定条件のルール処理が一時的な増減を見ていなかった
  //   （盤面の印と【シャドウ】だけが呼び出し側で足していた）。
  for (const state of [myState, opState]) {
    for (const m of state.temp_level_mods ?? []) {
      const now = levels.get(m.cardNum);
      if (now !== undefined) levels.set(m.cardNum, now + m.delta);
    }
  }
  for (const [k, v] of levels) if (v < 0) levels.set(k, 0);
  return levels;
}

/**
 * フィールド上のシグニ全体の有効パワーを計算する。
 * @param myState  - ローカルプレイヤーの状態
 * @param opState  - 相手プレイヤーの状態
 * @param isMyTurn - ローカルプレイヤーのターンかどうか
 * @param effectsMap - CardNum → CardEffect[] のマップ
 * @param cardMap    - CardNum → CardData のマップ
 * @returns CardNum → 有効パワー（数値）のマップ。フィールドにいないカードは含まれない
 */
/** 「このターン、〜２倍－される」の回数（`true`＝1回・数＝重複した回数）。 */
const stackCount = (v: boolean | number | undefined): number => (v === true ? 1 : v || 0);
export const bumpStack = (v: boolean | number | undefined): boolean | number => (v ? stackCount(v) + 1 : true);

/**
 * 🆕2026-12-21＝**「パワーが－される場合、代わりに２倍－される」（このターンの分）の倍率**＝読み手はここ1本。
 * 🔴公式FAQ `WX04-038`＝**重複する**（2枚使えば4倍）。旧＝3か所が別々に「2倍が1つでもあれば2倍」で数え、【常】の－には発生源指定と3倍が乗らなかった。
 * `victim`＝修正を受けるシグニの持ち主／`attacker`＝その対戦相手。発生源の種別が不明（`srcType` なし）＝シグニとして扱う。
 */
export function powerMinusMultiplier(
  victim: PlayerState, attacker: PlayerState, cardNum: string, src: { srcType?: string; srcCardNum?: string },
): number {
  const fromSigni = src.srcType === undefined || src.srcType.includes('シグニ') || src.srcType.includes('レゾナ');
  const times = (list: string[] | undefined, n: string | undefined) => (n ? (list ?? []).filter(x => x === n).length : 0);
  const infected = attacker.double_power_minus_infected_this_turn
    && victim.field.signi.some((st, zi) => st?.at(-1) === cardNum && (victim.field.signi_virus?.[zi] ?? 0) > 0);
  // 「**あなたの**（シグニの）効果によって」＝受ける側が自分で払ったコスト・自分の効果（自傷）には掛からない。
  const bySelf = src.srcCardNum != null
    && (victim.field.lrig.includes(src.srcCardNum) || fieldSigniStacks(victim).some(st => st?.includes(src.srcCardNum!)));
  const doubles = (bySelf ? 0 : (fromSigni ? stackCount(attacker.double_power_minus_this_turn) : 0)
    + stackCount(attacker.double_power_minus_any_this_turn)
    + (infected ? stackCount(attacker.double_power_minus_infected_this_turn) : 0))
    + times(victim.double_power_minus_targets_this_turn, cardNum)
    + times(attacker.double_power_minus_sources, src.srcCardNum);
  return 2 ** doubles * ((victim.power_minus_multipliers_this_turn ?? {})[cardNum] ?? 1);
}

export function calcFieldPowers(
  myState: PlayerState,
  opState: PlayerState,
  isMyTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  turnPhase?: TurnPhase,
): Map<string, number> {
  const savedOuter = outerMinusMult;
  outerMinusMult = collectOuterMinusMultipliers(myState, opState, isMyTurn, effectsMap, cardMap);
  try {
    return calcFieldPowersInner(myState, opState, isMyTurn, effectsMap, cardMap, turnPhase);
  } finally {
    outerMinusMult = savedOuter;
  }
}

/**
 * 🆕2026-12-06（§5.8 `WX22-023` フンフ＝ヨルムガン）＝「【常】：対戦相手のシグニのパワーが－される場合、代わりに２倍－される」。
 * 🔑公式FAQ＝**発生源を問わない**（自身の【自】の－2000 も－4000／相手が自分のシグニに掛けたマイナスも倍）・**2体なら4倍**（重複する）・
 *   《フィア＝ヴィックス》で＋が－に置き換わったあとに倍。
 * 旧＝「自分のシグニの【常】によるマイナス」だけを2倍にしていた（一時的な修正・ルリグ・アーツ・相手自身の効果は等倍／2体でも2倍）。
 * ⇒ シグニ（の CardNum）ごとの倍率 2^k を計算の入口で1回だけ決め、マイナスを足し込む全経路（`applyDeltaToCard`・
 *   `applyDeltaToState`・一時修正・場の付与・永続修正）が最後に掛ける。能力を失ったヨルムガンは数えない。
 */
let outerMinusMult: Map<string, number> | null = null;
function outerMinus(cardNum: string, delta: number): number {
  return delta < 0 ? delta * (outerMinusMult?.get(cardNum) ?? 1) : delta;
}
function collectOuterMinusMultipliers(
  myState: PlayerState, opState: PlayerState, isMyTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): Map<string, number> | null {
  let out: Map<string, number> | null = null;
  for (const [owner, other, ownerTurn] of [[myState, opState, isMyTurn], [opState, myState, !isMyTurn]] as const) {
    if (owner.all_cont_effects_negated) continue;
    let k = 0;
    let lost: Set<string> | null = null;
    for (const stack of fieldSigniStacks(owner)) {
      const top = stack?.at(-1);
      if (!top) continue;
      const has = (effectsMap.get(top) ?? []).some(eff => eff.effectType === 'CONTINUOUS'
        && (eff.action as import('../types/effects').StubAction).type === 'STUB'
        && (eff.action as import('../types/effects').StubAction).id === 'DOUBLE_POWER_MINUS'
        && (eff.action as import('../types/effects').StubAction).doublePowerMinus?.duration === 'continuous'
        && checkActiveCondition(eff.activeCondition, owner, other, ownerTurn, cardMap, top));
      if (!has) continue;
      lost ??= collectContinuousAbilitiesRemovedSigni(owner, other, ownerTurn, effectsMap, cardMap, '常');
      if (lost.has(top)) continue;
      k++;
    }
    if (k === 0) continue;
    out ??= new Map();
    for (const stack of fieldSigniStacks(other)) { const t = stack?.at(-1); if (t) out.set(t, (out.get(t) ?? 1) * 2 ** k); }
  }
  // 🆕2026-12-22（§5.3 `O-605`・`WXK08-049-E2`）＝シグニ自身が得た「【常】：このシグニのパワーが－される場合、代わりに２倍－される。」
  for (const [owner, other, ownerTurn] of [[myState, opState, isMyTurn], [opState, myState, !isMyTurn]] as const) {
    if (owner.all_cont_effects_negated) continue;
    for (const stack of fieldSigniStacks(owner)) {
      const t = stack?.at(-1);
      const n = t ? gainedStubsOf(owner, other, ownerTurn, t, 'SELF_POWER_MINUS_DOUBLED', cardMap, effectsMap).length : 0;
      if (t && n > 0) { out ??= new Map(); out.set(t, (out.get(t) ?? 1) * 2 ** n); }
    }
  }
  return out;
}

/** CONTINUOUS の木に `GRANT_PROTECTION` があるか（SEQUENCE の中も）。 */
function hasGrantProtection(a: EffectAction): boolean {
  return a.type === 'GRANT_PROTECTION' || (a.type === 'SEQUENCE' && a.steps.some(hasGrantProtection));
}

/**
 * `ownerState` が支配する効果によるパワーの増減を止める保護（「対戦相手の効果によって－されない」）の対象シグニ。
 * 読み手は2つ＝パワー計算と、修正を付けた時点での判定（`oppPowerGuardDirections`）。
 */
function buildPowerProtections(
  ownerState: PlayerState, otherState: PlayerState, isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { ownerProt: PowerDeltaProtection; otherProt: PowerDeltaProtection } {
  // 相手効果によるパワー修正を無効化するシグニ。保護能力は otherState 側から見て
  // subjectOwner:self=otherState、opponent=ownerState。裸の「シグニ」は any で両盤面を守る。
  const ownerPowerProtection: PowerDeltaProtection = { minus: new Set(), plus: new Set() };
  const otherPowerProtection: PowerDeltaProtection = { minus: new Set(), plus: new Set() };
  const otherPowerProtected = otherPowerProtection.minus!; // 既存 minus STUB 用の別名
  const allOtherSigniProtectionSources = new Set<string>();
  const protectionHosts = fieldSigniStacks(otherState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []);
  const lrig = otherState.field.lrig.at(-1); if (lrig) protectionHosts.push(lrig);
  const assistL = otherState.field.assist_lrig_l?.at(-1); if (assistL) protectionHosts.push(assistL);
  const assistR = otherState.field.assist_lrig_r?.at(-1); if (assistR) protectionHosts.push(assistR);
  protectionHosts.push(...activeKeyAbilitySources(otherState));
  // 🆕**§5.3 `O-60` 第64バッチ（2026-09-04）＝`exclude`（`excludeSelf` の解決結果）を受ける。**
  //   ⚠`matchesFilter` は `excludeSelf` を見ないので、宣言元を渡して明示的に外す
  //   （`WX22-Re04-E2`①「あなたの**他の**＜英知＞のシグニのパワーは…減少しない」）。
  const addMatching = (state: PlayerState, set: Set<string>, filter?: TargetFilter, only?: string, exclude?: string) => {
    for (let zi = 0; zi < fieldSigniStacks(state).length; zi++) {
      const top = fieldSigniStacks(state)[zi]?.at(-1);
      if (!top || (only && top !== only)) continue;
      if (exclude && top === exclude) continue;
      if (!matchesStateFilter(state, zi, filter, cardMap)) continue;
      if (!matchesFilter(cardMap.get(top.includes('#') ? top.slice(0, top.indexOf('#')) : top), filter)) continue;
      set.add(top);
    }
  };
  for (const topNum of protectionHosts) {
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap, topNum)) continue;
      for (const act of extractContinuousStubs(eff.action)) {
        if (act.id === 'PREVENT_POWER_MINUS_BY_OPP') otherPowerProtected.add(topNum);
        if (act.id === 'PREVENT_ALL_SIGNI_POWER_MINUS_BY_OPP') allOtherSigniProtectionSources.add(topNum);
        const p = act.powerModifyProtection;
        if (!p) continue;
        const targets: Array<[PlayerState, PowerDeltaProtection]> = [];
        if (p.subjectOwner === 'self' || p.subjectOwner === 'any') targets.push([otherState, otherPowerProtection]);
        if (p.subjectOwner === 'opponent' || p.subjectOwner === 'any') targets.push([ownerState, ownerPowerProtection]);
        for (const [state, protection] of targets) {
          const only = p.thisCardOnly && state === otherState ? topNum : undefined;
          if (p.thisCardOnly && state !== otherState) continue;
          const excludeSelfNum = p.subjectFilter?.excludeSelf && state === otherState ? topNum : undefined;
          for (const direction of p.directions) addMatching(state, protection[direction]!, p.subjectFilter, only, excludeSelfNum);
        }
      }
    }
  }
  // PREVENT_ALL_SIGNI_POWER_MINUS_BY_OPP: フィールド全シグニをprotectedセットに追加
  // ⚠発生源ごとに「自分以外」を足す（兄弟実装 PREVENT_SIGNI_DOWN_BY_OPP_ALL と同じ形）。
  // 発生源をまとめて除外すると、同じ能力を持つシグニが2体並んだとき互いに保護し合えなくなる。
  for (const protectionSource of allOtherSigniProtectionSources) {
    for (const stack of fieldSigniStacks(otherState)) {
      const top = stack?.at(-1);
      if (top && top !== protectionSource) otherPowerProtected.add(top);
    }
  }
  return { ownerProt: ownerPowerProtection, otherProt: otherPowerProtection };
}

/**
 * 🆕2026-12-26（公式FAQ `WXK06-024`）＝**修正を付けた時点で**、対戦相手の効果によるパワーの増減から守られているシグニ。
 * 一度だけ付ける修正は、その時点で守られていれば付かない（あとで守りが場を離れても、さかのぼって付かない）／
 *   守りがあとから場に出ても、もう付いている修正は消えない。
 * `victim`＝修正を受ける側・`attacker`＝効果を使った側。
 */
export function oppPowerGuardedNums(
  victim: PlayerState, attacker: PlayerState, isVictimTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { minus: Set<string>; plus: Set<string> } {
  const { otherProt } = buildPowerProtections(attacker, victim, !isVictimTurn, effectsMap, cardMap);
  return { minus: otherProt.minus ?? new Set(), plus: otherProt.plus ?? new Set() };
}

function calcFieldPowersInner(
  myState: PlayerState,
  opState: PlayerState,
  isMyTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  turnPhase?: TurnPhase,
): Map<string, number> {
  // ベースパワーを収集（フィールドの最前面シグニ）
  const powers = new Map<string, number>();
  /**
   * 「基本パワーは N になる」＝**基本パワーだけ**を置き換え、既に足し込んだ＋／－は残す。
   * 🔴2026-12-27＝旧は `powers` を N で上書きした＝先に計算した側の＋／－が消えた。計算は「自分の側 → 相手の側」の順なので、
   *   同じ盤面のパワーが**見る側によって違った**（《中盾　スクエア》にチャームの－5000：片方は3000・もう片方は－2000＝
   *   CPU だけが「パワー0以下がいる」と見てルール処理を待ち続け、ターンが止まった）。
   */
  const baseNow = new Map<string, number>();
  const setBasePower = (num: string, value: number) => {
    const prevBase = baseNow.get(num) ?? 0;
    const cur = powers.get(num) ?? prevBase;
    // ∞ からは差を取り出せない＝N から数え直す。
    powers.set(num, Number.isFinite(prevBase) && Number.isFinite(cur) ? cur - prevBase + value : value);
    baseNow.set(num, value);
  };
  // 🆕2026-12-06（§5.8 `WX02-021`）＝対戦相手の効果が積んだ場レベルの修正に「効果を受けない」を当てる（効果元ごとに1回）。
  //   ⚠耐性の判定はパワー計算を呼びうる＝再入中は見ない（`removedImmuneGuard` と同じ印）。
  const grantImmuneCache = new Map<string, Set<string>>();
  const grantImmuneTo = (st: PlayerState, other: PlayerState, stTurn: boolean, target: string, src: string, srcType?: string): boolean => {
    if (removedImmuneGuard) return false;
    const key = (st === myState ? 'm|' : 'o|') + src;
    let set = grantImmuneCache.get(key);
    if (!set) {
      removedImmuneGuard = true;
      try { set = collectEffectImmuneSigni(st, other, cardMap, effectsMap, stTurn, srcType ?? cardMap.get(src.split('#')[0])?.Type ?? '', src); }
      finally { removedImmuneGuard = false; }
      grantImmuneCache.set(key, set);
    }
    return set.has(target);
  };

  // LEVEL_MOD_PER_COUNT 実効レベルマップ（POWER_MODIFY_PER_LEVEL_SUM等で使用）
  const levelMods = new Map<string, number>();
  for (const [k, v] of buildLevelMods(myState, opState, effectsMap, cardMap)) levelMods.set(k, v);
  for (const [k, v] of buildLevelMods(opState, myState, effectsMap, cardMap)) levelMods.set(k, v);

  const collectBase = (state: PlayerState) => {
    // 🆕§5.3 `O-306`＝宣言名の変身規則も合成する（変身後のパワーは変身先カードの印刷値）。
    const identityOverrides = effectiveIdentityOverrides(state, cardMap, nameRuleImmuneFn({
      state, opponent: state === myState ? opState : myState, isOwnerTurn: state === myState ? isMyTurn : !isMyTurn, cardMap, effectsMap,
    }));
    for (const stack of fieldSigniStacks(state)) {
      if (!stack || stack.length === 0) continue;
      const topNum = stack[stack.length - 1];
      // COPY_SIGNI: card_identity_overrides でコピー元カードのパワーを使用
      const resolvedNum = identityOverrides[topNum] ?? topNum;
      const card = cardMap.get(resolvedNum);
      // Power「∞」はInfinityとして集計（パワー0バニッシュ判定やpowerRangeフィルタが自然に成立する）
      const base = card?.Power === '∞' ? Infinity : parseInt(card?.Power ?? '', 10);
      if (!isNaN(base)) { powers.set(topNum, base); baseNow.set(topNum, base); }
    }
  };
  collectBase(myState);
  collectBase(opState);

  // 🆕🔴**§5.3 `O-247`（2026-09-04）＝「パワーは対戦相手の効果によって減少しない」を一時修整にも効かせる。**
  //   保護集合は CONTINUOUS 計算（`applyEffects`）のローカル変数でしか組み立てていなかったので、
  //   【出】【自】【起】が書く `temp_power_mods` / `power_mods_until_*` は**保護を1本も通らず素通し**だった。
  //   実測母集団＝保護を宣言する効果は **9効果 / 9カード**で、**9件すべてが原文「対戦相手の効果によって」**
  //   （＝CONTINUOUS 限定ではない）＝この穴は9件全部に効いていた。
  //   ⚠**スナップショットは `powerModifyProtection` を積み終えた直後に取る**＝その下で足す
  //     `PREVENT_OPP_POWER_PLUS` は原文が「対戦相手の**【常】能力の**効果によって」なので一時修整には効かない。
  //   🔑`applyEffects(A, B)` が作る2集合は**どちらも「A が支配する効果」を止める**（保護の宣言元は B 側）。
  const tempModProtections: Array<{
    source: PlayerState;      // この保護が止める効果の支配者（＝applyEffects の ownerState）
    ownerSide: PlayerState; ownerProt: PowerDeltaProtection;
    otherSide: PlayerState; otherProt: PowerDeltaProtection;
  }> = [];

  // フィールド上のすべてのカードの CONTINUOUS POWER_MODIFY を適用
  const applyEffects = (ownerState: PlayerState, otherState: PlayerState, isOwnerTurn: boolean) => {
    // NEGATE_ALL_OPP_EFFECTS: all_cont_effects_negated フラグがあれば全CONT効果をスキップ
    if (ownerState.all_cont_effects_negated) return;
    // OPP_TRASH_LOSE_COLOR_AND_CLASS: 相手が自ターン中にこの効果を持つ場合、ownerState のトラッシュが色/クラスを失う
    const oppTrashColorLoss = collectOppTrashLoseColorClass(otherState, ownerState, effectsMap, cardMap, !isOwnerTurn);

    const { ownerProt: ownerPowerProtection, otherProt: otherPowerProtection } = buildPowerProtections(ownerState, otherState, isOwnerTurn, effectsMap, cardMap);
    // 🆕**§5.3 `O-247`**＝ここまでが「対戦相手の効果によって」型の保護（＝一時修整にも効く）。
    //   これより下（`PREVENT_OPP_POWER_PLUS`）は【常】能力限定なので**必ずこの位置でコピーを取る**。
    tempModProtections.push({
      source: ownerState,
      ownerSide: ownerState,
      ownerProt: { minus: new Set(ownerPowerProtection.minus!), plus: new Set(ownerPowerProtection.plus!) },
      otherSide: otherState,
      otherProt: { minus: new Set(otherPowerProtection.minus!), plus: new Set(otherPowerProtection.plus!) },
    });

    // PREVENT_OPP_POWER_PLUS: 相手（ownerState）のCONT効果による正パワー修正を、otherState側がブロック
    // otherStateのシグニがPREVENT_OPP_POWER_PLUSを持つ場合、ownerState由来の正デルタをブロック
    let blockOwnerPosDelta = false;
    for (const stack of fieldSigniStacks(otherState)) {
      const top = stack?.at(-1);
      if (!top) continue;
      for (const eff of (effectsMap.get(top) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (!checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap, top)) continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type === 'STUB' && act.id === 'PREVENT_OPP_POWER_PLUS') { blockOwnerPosDelta = true; break; }
      }
      if (blockOwnerPosDelta) break;
    }
    if (blockOwnerPosDelta) {
      // PREVENT_OPP_POWER_PLUS（WXDi-P14-048「対戦相手の【常】能力の効果によって、シグニのパワーは＋されない」）は
      // 「シグニ」＝両盤面の全シグニを対象とする。owner の正 CONT デルタを owner 側だけでなく other 側シグニにも
      // ブロックする（旧 blockOwnerPosDelta の effectiveDelta=0 が両ターゲット経路に効いていた挙動を厳密に保つ）。
      ownerPowerProtection.plus = allFieldSigniNums(ownerState);
      for (const n of allFieldSigniNums(otherState)) otherPowerProtection.plus!.add(n);
    }

    // POWER_FLIP: otherState のシグニが POWER_FLIP CONT を持ち、ownerState（対戦相手）の自己バフを反転
    // 「対戦相手のシグニのパワーが対戦相手の効果によって＋される場合、代わりに－される」
    let flipOwnerPosDelta = false;
    for (const stack of fieldSigniStacks(otherState)) {
      const top = stack?.at(-1);
      if (!top) continue;
      for (const eff of (effectsMap.get(top) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (!checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap, top)) continue;
        if (eff.action.type !== 'POWER_FLIP') continue;
        const flipAct = eff.action as PowerFlipAction;
        if (flipAct.target.owner === 'opponent' || flipAct.target.owner === 'any') {
          flipOwnerPosDelta = true;
        }
      }
      if (flipOwnerPosDelta) break;
    }

    // DRIVE_SIGNI_POWER_DOUBLE_CRASH: ルリグがこのCONTを持つ場合、ドライブ状態シグニに+3000
    // ダブルクラッシュ付与はBattleScreen側で処理
    const lrigTop = ownerState.field.lrig.at(-1);
    if (lrigTop) {
      const hasDrivePowerBonus = (effectsMap.get(lrigTop) ?? []).some(eff =>
        eff.effectType === 'CONTINUOUS' &&
        checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, lrigTop) &&
        (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
        (eff.action as import('../types/effects').StubAction).id === 'DRIVE_SIGNI_POWER_DOUBLE_CRASH',
      );
      if (hasDrivePowerBonus) {
        const driveNums = ownerState.lrig_riding_signi ?? [];
        for (const driveNum of driveNums) {
          if (powers.has(driveNum)) {
            applyDeltaToCard(driveNum, 3000, powers, ownerPowerProtection);
          }
        }
      }
    }

    // SELF_BUFF_BY_UNDER_CARDS: 下にLv4シグニが3枚あれば+2000（WXK05-035 CONT）
    for (const stack of fieldSigniStacks(ownerState)) {
      const topNum = stack?.at(-1);
      if (!topNum || !stack || stack.length <= 1) continue;
      const hasSBUC = (effectsMap.get(topNum) ?? []).some(eff =>
        eff.effectType === 'CONTINUOUS' &&
        checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, topNum) &&
        (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
        (eff.action as import('../types/effects').StubAction).id === 'SELF_BUFF_BY_UNDER_CARDS',
      );
      if (hasSBUC && powers.has(topNum)) {
        const underCards = stack.slice(0, -1);
        const lv4Count = underCards.filter(cn => {
          const level = parseInt(cardMap.get(cn)?.Level ?? '0', 10);
          return level === 4;
        }).length;
        if (lv4Count >= 3) applyDeltaToCard(topNum, 2000, powers, ownerPowerProtection);
      }
    }


    // 効果を持ちうるフィールド上カードを列挙
    const candidates: string[] = [];
    // シグニ（各ゾーン最前面）
    for (const stack of fieldSigniStacks(ownerState)) {
      if (stack && stack.length > 0) candidates.push(stack[stack.length - 1]);
    }
    // センタールリグ・アシストルリグ（それぞれ最前面）。能力を失ったルリグは、失った後に得た【常】だけ（下の `effects` で絞る）。
    const lrigTops = lrigZoneTops(ownerState.field).filter((n): n is string => !!n);
    candidates.push(...lrigTops);
    // キーピース
    candidates.push(...activeKeyAbilitySources(ownerState));

    // アクセカードのCONTINUOUS効果（パワー修正のみ）をホストシグニに適用
    // 例: 「これにアクセされているシグニはパワー+3000を得る」
    // キーワード付与（ランサー等）はBattleScreen側で collectAcceCardKeywords で処理
    for (let zi = 0; zi < 3; zi++) {
      const acceNums = acceCardsAt(ownerState.field, zi);
      if (acceNums.length === 0) continue;
      const hostStack = ownerState.field.signi[zi];
      if (!hostStack || hostStack.length === 0) continue;
      const hostNum = hostStack[hostStack.length - 1];
      if (!powers.has(hostNum)) continue;
      for (const acceNum of acceNums) for (const eff of (effectsMap.get(acceNum) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (eff.activeCondition && eff.activeCondition.type !== 'IS_SELF_ACCE_CARD') continue;
        const act = eff.action;
        if (act.type === 'POWER_MODIFY') {
          const pmAct = act as import('../types/effects').PowerModifyAction;
          if (typeof pmAct.delta === 'number') {
            // ＜クラス＞／《カード名》限定のホスト宛バフは、ホストが条件を満たすときのみ加算する。
            // acceHost は「装着先ホスト」を表す関係フィルタなので、判定からは除外する（WD18-013 ケチャ
            // ＝＜調理＞限定、WX20-072 チョコプレート＝《コードオーダー　ウェディング》限定 等）。
            const f = pmAct.target?.filter;
            if (f) {
              const rest = { ...f }; delete rest.acceHost;
              if (Object.keys(rest).length > 0) {
                const hostBase = hostNum.includes('#') ? hostNum.slice(0, hostNum.indexOf('#')) : hostNum;
                if (!matchesFilter(cardMap.get(hostBase), rest)) continue;
              }
            }
            applyDeltaToCard(hostNum, pmAct.delta, powers, ownerPowerProtection);
          }
        }
      }
    }

    // スタック下カードの CONTINUOUS「このカードの上にあるシグニのパワーを＋N」をホストへ適用（aboveSelf）。
    // 上の candidates は各ゾーンの**最前面だけ**を効果元として走査するため、下に置かれたカードの能力は
    // 一切拾われない。ここは aboveSelf を持つ POWER_MODIFY に限って下カードを見に行く（signi_acce ループの
    // スタック版。＜クラス＞/《名前》/色 限定はホスト側を matchesFilter で判定）。
    // ⚠activeCondition 付きは評価器を通していないので適用しない（過剰実行を作らない側へ倒す）。
    for (const stack of fieldSigniStacks(ownerState)) {
      if (!stack || stack.length < 2) continue;
      const hostNumAS = stack[stack.length - 1];
      if (!powers.has(hostNumAS)) continue;
      for (const underNum of stack.slice(0, -1)) {
        for (const eff of (effectsMap.get(underNum) ?? [])) {
          if (eff.effectType !== 'CONTINUOUS' || eff.activeCondition) continue;
          const actAS = eff.action;
          if (actAS.type !== 'POWER_MODIFY') continue;
          const pmAS = actAS as import('../types/effects').PowerModifyAction;
          if (!pmAS.target?.filter?.aboveSelf || typeof pmAS.delta !== 'number') continue;
          const restAS = { ...pmAS.target.filter }; delete restAS.aboveSelf;
          if (Object.keys(restAS).length > 0) {
            const hostBaseAS = hostNumAS.includes('#') ? hostNumAS.slice(0, hostNumAS.indexOf('#')) : hostNumAS;
            if (!matchesFilter(cardMap.get(hostBaseAS), restAS)) continue;
          }
          applyDeltaToCard(hostNumAS, pmAS.delta, powers, ownerPowerProtection);
        }
      }
    }

    // FROZEN_LOSES_ABILITIES: otherState の LRIG にこの CONT があれば ownerState の凍結シグニをスキップ
    const frozenLosesAbilities = otherState.field.lrig.some(lrigNum => {
      return (effectsMap.get(lrigNum) ?? []).some(eff =>
        eff.effectType === 'CONTINUOUS' &&
        (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
        (eff.action as import('../types/effects').StubAction).id === 'FROZEN_LOSES_ABILITIES' &&
        checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
      );
    });

    // REMOVE_ABILITIES: 能力を失っているシグニ（CONTINUOUS REMOVE_ABILITIES＋一過性 abilities_removed）の
    // CONTINUOUS効果（自己パワー増減・キーワード付与等）は発生させない。
    const abilitiesRemovedCont = collectContinuousAbilitiesRemovedSigni(ownerState, otherState, isOwnerTurn, effectsMap, cardMap, '常');

    // 🆕`POWER_MODIFY_PER_OWN_COLOR`（`WX11-032`）用＝**そのシグニの実効色**（印刷色＋追加色）。
    //   `collectFieldSigniExtraColors` は `COLOR_INHERIT` / 下カードの色継承 / 強制色付与を全部たたむ
    //   唯一の実装なので、ここで数え直さずそれを引く（§4.2「同義の別キーを探す」）。
    //   ⚠**遅延評価**＝この型を持つ効果が1つも無い盤面では走らせない（全盤面で毎回呼ぶと重い）。
    let _ownerExtraColors: Map<string, string[]> | undefined;
    const ownerExtraColors = {
      get: (num: string): string[] =>
        (_ownerExtraColors ??= collectFieldSigniExtraColors(ownerState, cardMap, effectsMap, otherState, isOwnerTurn)).get(num) ?? [],
    };

    // 同一CardNumが複数ゾーンに存在する場合、効果元として重複処理しない
    const seenSources = new Set<string>();
    // 相手の場に「効果を受けない」の【常】があるか（無ければ耐性の計算を省く）。
    const otherHasImmunity = [...fieldSigniStacks(otherState).map(z => z?.at(-1)), otherState.field.lrig.at(-1)].some(n => !!n
      && (effectsMap.get(n) ?? []).some(e => e.effectType === 'CONTINUOUS' && hasGrantProtection(e.action)));
    for (const topNum of candidates) {
      if (seenSources.has(topNum)) continue;
      seenSources.add(topNum);
      // REMOVE_ABILITIES: 能力喪失シグニのCONTINUOUS効果をスキップ
      if (abilitiesRemovedCont.has(topNum)) continue;
      // FROZEN_LOSES_ABILITIES: 凍結中の自シグニのCONTINUOUS効果をスキップ
      if (frozenLosesAbilities) {
        const zi = ownerState.field.signi.findIndex(s => s?.at(-1) === topNum);
        if (zi >= 0 && (isZoneFrozen(ownerState, zi))) continue;
      }
      // 能力を失ったルリグは、失った後に得た能力だけ（シグニは合成表が外している）。
      const effects = lrigTops.includes(topNum) ? effectsSurvivingLoss(effectsMap.get(topNum) ?? [], lrigLossOf(ownerState, topNum)) : effectsMap.get(topNum);
      if (!effects) continue;
      // 🆕2026-12-06（§5.8 `WX02-021`・公式FAQ④）＝「対戦相手の〜の効果を受けない」は**数値の変化も受けない**＝
      //   この効果元に対して耐性を持つ相手のシグニは、ここで当てる増減を受けない（旧＝完全耐性を見ず、相手の【常】の±が効いた）。
      const immuneFromSrc = otherHasImmunity
        ? collectEffectImmuneSigni(otherState, ownerState, cardMap, effectsMap, !isOwnerTurn, cardMap.get(topNum.split('#')[0])?.Type ?? '', topNum, 'CONTINUOUS', powers)
        : undefined;
      const otherProtSrc: PowerDeltaProtection = immuneFromSrc?.size
        ? { minus: new Set([...(otherPowerProtection.minus ?? []), ...immuneFromSrc]), plus: new Set([...(otherPowerProtection.plus ?? []), ...immuneFromSrc]) }
        : otherPowerProtection;
      // 「代わりに２倍－される」（このターンの分）＝`powerMinusMultiplier` の1本。場の【常】（`WX22-023`）は `outerMinus` が全経路で掛ける。
      const srcDbl = { srcType: cardMap.get(topNum)?.Type ?? '', srcCardNum: topNum };
      const dblOtherMult: NegMultiplier = (zi: number) =>
        powerMinusMultiplier(otherState, ownerState, otherState.field.signi[zi]?.at(-1) ?? '', srcDbl);

      // クロス状態を一度だけ計算（crossOnly効果の判定用）
      let crossStatesCache: boolean[] | null = null;
      const getCrossStates = () => {
        if (!crossStatesCache) crossStatesCache = collectCrossStates(ownerState, cardMap);
        return crossStatesCache;
      };

      for (const effect of effects) {
        if (effect.effectType !== 'CONTINUOUS') continue;
        if (!checkActiveCondition(effect.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, topNum, powers, oppTrashColorLoss, turnPhase)) continue;
        // クロスのみ有効な効果: このシグニのゾーンがクロス状態でなければスキップ
        if (effect.crossOnly) {
          const zoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === topNum || s?.includes(topNum));
          if (zoneIdx === -1 || !getCrossStates()[zoneIdx]) continue;
        }
        // 絆アイコン効果: このカード名との絆を獲得していなければスキップ
        if (effect.kizunaIcon) {
          const cardName = cardMap.get(topNum)?.CardName;
          if (!cardName || !(ownerState.bonds?.includes(cardName))) continue;
        }

        // POWER_SET: 基本パワーを指定値に変更（POWER_MODIFYより先に適用）
        const sets = extractPowerSets(effect.action);
        for (const s of sets) {
          const value = typeof s.value === 'number' ? s.value : 0;
          // 🆕**`frontOfSelf`＝「このシグニの正面のシグニの基本パワーは0になる」**（2026-09-09・第239バッチ・
          //   `WX24-P3-058-E1` が `GRANT_EFFECT` で自分へ載せる CONTINUOUS）。
          // 🔴**下の `count !== 'ALL'` 分岐は `owner:'self'|'any'` しか見ない**ので、
          //   `owner:'opponent'` の正面指定は**どの枝にも入らず無言 no-op** だった
          //   （`POWER_MODIFY` 側には同じ分岐が `:2526` に既にある＝**片方だけ実装されていた**）。
          // ⚠正面の解決は engine 共通規約の **2 - zi**（`resolveFrontOfSelfCardNum` と同じ）。
          //   ⚠**効果元が場に居ないときは何もしない**（fail-closed）。
          if (s.target.count !== 'ALL' && s.target.filter?.frontOfSelf) {
            const ziHostPS = ownerState.field.signi.findIndex(st => st?.at(-1) === topNum);
            const frontNumPS = ziHostPS >= 0 ? otherState.field.signi[2 - ziHostPS]?.at(-1) : undefined;
            if (frontNumPS && powers.has(frontNumPS) && (s.target.owner === 'opponent' || s.target.owner === 'any')) {
              const { frontOfSelf: _fps, ...restFilterPS } = s.target.filter;
              const frontBasePS = frontNumPS.includes('#') ? frontNumPS.slice(0, frontNumPS.indexOf('#')) : frontNumPS;
              if (matchesFilter(cardMap.get(frontBasePS), restFilterPS)) setBasePower(frontNumPS, value);
            }
            continue;
          }
          if (s.target.count !== 'ALL') {
            // count !== 'ALL' = このシグニのみ
            const card = cardMap.get(topNum);
            if ((s.target.owner === 'self' || s.target.owner === 'any') &&
                matchesFilter(card, s.target.filter) &&
                powers.has(topNum)) {
              setBasePower(topNum, value);
            }
          } else {
            if (s.target.owner === 'self' || s.target.owner === 'any') {
              for (let zi = 0; zi < fieldSigniStacks(ownerState).length; zi++) {
                const stack = fieldSigniStacks(ownerState)[zi];
                if (!stack || stack.length === 0) continue;
                const num = stack[stack.length - 1];
                if (!powers.has(num)) continue;
                if (!matchesFilter(cardMap.get(num), s.target.filter)) continue;
                if (!matchesStateFilter(ownerState, zi, s.target.filter, cardMap)) continue;
                setBasePower(num, value);
              }
            }
            if (s.target.owner === 'opponent' || s.target.owner === 'any') {
              for (let zi = 0; zi < fieldSigniStacks(otherState).length; zi++) {
                const stack = fieldSigniStacks(otherState)[zi];
                if (!stack || stack.length === 0) continue;
                const num = stack[stack.length - 1];
                if (!powers.has(num)) continue;
                if (!matchesFilter(cardMap.get(num), s.target.filter)) continue;
                if (!matchesStateFilter(otherState, zi, s.target.filter, cardMap)) continue;
                setBasePower(num, value);
              }
            }
          }
        }

        const mods = extractPowerModifies(effect.action);
        for (const mod of mods) {
          const delta = continuousPowerDelta(mod, ownerState, otherState, cardMap);
          const target = mod.target;
          const isSelfOnly = target.count !== 'ALL';

          // count !== 'ALL' はCONTINUOUSにおける「このシグニ」= 効果元カードのみ対象
          if (isSelfOnly) {
            if (target.filter?.frontOfSelf) {
              const ziHost = ownerState.field.signi.findIndex(s => s?.at(-1) === topNum);
              const frontNum = ziHost >= 0 ? otherState.field.signi[2 - ziHost]?.at(-1) : undefined;
              if (frontNum && powers.has(frontNum)) {
                const { frontOfSelf: _f, ...restFilter } = target.filter;
                const frontBase = frontNum.includes('#') ? frontNum.slice(0, frontNum.indexOf('#')) : frontNum;
                if (matchesFilter(cardMap.get(frontBase), restFilter)) {
                  // 🆕「**そのシグニの**レベル1につき±N」（§5.3 `O-60` 第32バッチ・2026-09-03）＝
                  //   倍率は**正面のシグニ自身**の実効レベル（`applyDeltaToState` の `perTargetLevel` と同じ規約）。
                  const frontDelta = mod.deltaPerTargetLevel === true
                    ? delta * effectiveSigniLevel(otherState, frontNum, cardMap)
                    : delta;
                  if (frontDelta !== 0) applyDeltaToCard(frontNum, frontDelta, powers, otherProtSrc);
                }
              }
              continue;
            }
            // acceHost:「これにアクセされているシグニ」＝このカードのアクセ装着先ホスト宛。
            // 効果元（このカード）が場のシグニのときは自己適用しない。実際のホスト加算は
            // 下の signi_acce ループ（このカードがアクセとして付いている場合）が行う。
            if (target.filter?.acceHost) continue;
            // aboveSelf:「このカードの上にあるシグニ」＝このカードがスタック下に置かれているときのホスト宛。
            // 効果元（このカード）が最前面にいる間は「上にあるシグニ」が存在しない＝自己適用しない。
            // 実際のホスト加算は下のスタック下カードループが行う。
            if (target.filter?.aboveSelf) continue;
            const card = cardMap.get(topNum);
            if ((target.owner === 'self' || target.owner === 'any') &&
                matchesFilter(card, target.filter) &&
                powers.has(topNum)) {
              // POWER_FLIP: ownerState の自己バフを反転（正デルタ → 負デルタ）
              const selfDelta = flipOwnerPosDelta && delta > 0 ? -delta : delta;
              applyDeltaToCard(topNum, selfDelta, powers, ownerPowerProtection);
            }
            continue;
          }

          // 🆕`frontOfAllyWithSoul`（2026-08-31 続き749・`WXDi-P04-013-E1`）＝**【ソウル】が付いている
          //   自分のシグニの正面**にいる相手シグニ。⚠ゾーン対応（my zi ↔ opp 2-zi）なので
          //   `matchesFilter`（CardData 単体）では表せず、ここで per-zone に解く。
          if (target.filter?.frontOfAllyWithSoul) {
            const { frontOfAllyWithSoul: _fs, ...restSoul } = target.filter;
            for (let zi = 0; zi < 3; zi++) {
              if (!(ownerState.field.signi_soul?.[zi] ?? null)) continue;
              if (!ownerState.field.signi[zi]?.at(-1)) continue;      // ソウルだけ残る盤面は対象外
              const frontNum = otherState.field.signi[2 - zi]?.at(-1);
              if (!frontNum || !powers.has(frontNum)) continue;
              const fBase = frontNum.includes('#') ? frontNum.slice(0, frontNum.indexOf('#')) : frontNum;
              if (!matchesFilter(cardMap.get(fBase), restSoul)) continue;
              applyDeltaToCard(frontNum, delta, powers, otherProtSrc);
            }
            continue;
          }

          // count === 'ALL': 対象オーナーのシグニ全体に適用
          const targetIsOwner = target.owner === 'self' || target.owner === 'any';
          const targetIsOther  = target.owner === 'opponent' || target.owner === 'any';

          // 🆕`adjacentToSelf`＝「このシグニの**隣にある**あなたのシグニ」（`WXDi-P04-050-E2`／`WXDi-P00-053-E1`）。
          // 🔴2026-08-19 続き570 まで機構が無く、`owner:'self'/count:'ALL'` へ潰れて**自分の全シグニ（自分自身を含む）**
          //   に効いていた（§3 (cxxxvii)・`V-73` 実機検証で発見＝単独配置でも自分に＋3000 が乗る）。
          // ⚠**効果元自身は「隣」ではない**＝`ziHost` は含めない。効果元が場のシグニでなければ候補ゼロ＝no-op。
          // ⚠「あなたのシグニ」限定の語彙なので**相手側には適用しない**（`targetIsOther` 側は素通し禁止）。
          let adjacentZones: Set<number> | undefined;
          if (target.filter?.adjacentToSelf) {
            const ziHost = ownerState.field.signi.findIndex(st => st?.at(-1) === topNum);
            if (ziHost < 0) continue;
            adjacentZones = new Set([ziHost - 1, ziHost + 1]
              .filter(z => z >= 0 && z < ownerState.field.signi.length));
          }

          // PREVENT_OPP_POWER_PLUS: otherState（相手）のCONTによる正デルタをブロック
          const effectiveDelta = delta;
          // levelLtSelf/levelGtSelf（このシグニ/このルリグより低い/高いレベル）を効果元(topNum)基準で解決
          const contFilter = resolveContSelfLevel(target.filter, topNum, cardMap);
          if (effectiveDelta === 0 && delta !== 0) { /* ブロックされた正デルタ */ }
          else {
            // 🆕「そのシグニのレベル１につき±N」（§5.3 `O-60` 第25バッチ）＝倍率は適用地点で掛ける。
            const perLvlMod = mod.deltaPerTargetLevel === true;
            if (targetIsOwner) {
              // POWER_FLIP: ownerState の自己バフを反転（正デルタ → 負デルタ）
              const ownerDelta = flipOwnerPosDelta && effectiveDelta > 0 ? -effectiveDelta : effectiveDelta;
              // 🔴2026-12-27＝「**このシグニと**《X》のパワーを＋N」（`anyOf` の中の `thisCardOnly`・`WXDi-P11-051-E1`）。
              //   `matchesFilter` は `thisCardOnly` を無視する＝旧は自分のシグニ全部が当たっていた。効果元は別に1回だけ足す。
              const withSelf = contFilter?.anyOf?.some(f => f.thisCardOnly) === true;
              const ownerFilter = withSelf ? { ...contFilter, anyOf: contFilter!.anyOf!.filter(f => !f.thisCardOnly) } : contFilter;
              if (withSelf && powers.has(topNum)) applyDeltaToCard(topNum, ownerDelta, powers, ownerPowerProtection);
              applyDeltaToState(ownerState, ownerDelta, ownerFilter, cardMap, powers,
                ownerPowerProtection, undefined, (withSelf || mod.excludeSelf || target.filter?.excludeSelf) ? topNum : undefined,
                adjacentZones, perLvlMod);
            }
            if (targetIsOther && !adjacentZones) {
              applyDeltaToState(otherState, effectiveDelta, contFilter, cardMap, powers, otherProtSrc, dblOtherMult,
                undefined, undefined, perLvlMod);
            }
          }
        }

        // CONDITIONAL + POWER_MODIFY: 条件付きパワー修正（条件を評価して適用）
        if (effect.action.type === 'CONDITIONAL') {
          const condAct = effect.action as ConditionalAction;
          const condMet = evalConditionForContinuous(condAct.condition, ownerState, otherState, cardMap, topNum, oppTrashColorLoss);
          const branch = condMet ? condAct.then : condAct.else;
          if (branch) {
            for (const mod of extractPowerModifies(branch)) {
              const delta = continuousPowerDelta(mod, ownerState, otherState, cardMap);
              if (delta === 0) continue;
              const target = mod.target;
              if (target.count !== 'ALL') {
                if ((target.owner === 'self' || target.owner === 'any') && powers.has(topNum)) {
                  applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
                }
              } else {
                if (target.owner === 'self' || target.owner === 'any')
                  applyDeltaToState(ownerState, delta, target.filter, cardMap, powers, ownerPowerProtection);
                if (target.owner === 'opponent' || target.owner === 'any')
                  applyDeltaToState(otherState, delta, target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
              }
            }
          }
        }

        // POWER_MODIFY_PER_STACK: このカードのスタック枚数に比例したパワー増減
        const perStackMods = extractPowerModifiesPerStack(effect.action);
        for (const mod of perStackMods) {
          const stack = fieldSigniStacks(ownerState).find(s => s?.at(-1) === topNum);
          const stackBelow = stack ? stack.length - 1 : 0;
          if (stackBelow <= 0) continue;
          const stackDelta = mod.deltaPerCard * stackBelow;
          // 🔴2026-12-27＝1体指定は「このシグニのパワー」＝効果元だけ（旧＝自分のシグニ全部に掛かっていた・`WX17-026-E1` ほか6枚）。
          if (mod.target.count !== 'ALL') {
            if (powers.has(topNum)) applyDeltaToCard(topNum, stackDelta, powers, ownerPowerProtection);
          } else applyDeltaToState(ownerState, stackDelta, mod.target.filter, cardMap, powers, ownerPowerProtection);
        }

        // POWER_MODIFY_PER_LEVEL_SUM: 場の他シグニのレベル合計に比例したパワー増減
        const perLevelSumMods = extractPowerModifiesPerLevelSum(effect.action);
        for (const mod of perLevelSumMods) {
          const countState = mod.countOwner === 'self' ? ownerState : otherState;
          let levelSum = 0;
          for (const s of fieldSigniStacks(countState)) {
            if (!s || s.length === 0) continue;
            const sNum = s[s.length - 1];
            if (mod.excludeSelf && sNum === topNum) continue;
            const sCard = cardMap.get(sNum);
            if (!matchesFilter(sCard, mod.countFilter)) continue;
            // 実効レベルを使用（LEVEL_MOD_PER_COUNT適用済み）
            const lv = levelMods.has(sNum) ? levelMods.get(sNum)! : parseInt(sCard?.Level ?? '', 10);
            if (!isNaN(lv)) levelSum += lv;
          }
          const delta = mod.deltaPerLevel * levelSum;
          if (delta !== 0 && powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_PER_FIELD: 場のフィルタ一致カード数に比例したパワー増減
        const perFieldMods = extractPowerModifiesPerField(effect.action);
        for (const mod of perFieldMods) {
          const countStates = mod.countOwner === 'self' ? [ownerState]
            : mod.countOwner === 'opponent' ? [otherState]
            : [ownerState, otherState];
          const countTypes = mod.countFilter.cardType === undefined ? []
            : Array.isArray(mod.countFilter.cardType) ? mod.countFilter.cardType
            : [mod.countFilter.cardType];
          const countsLrig = countTypes.includes('ルリグ') || countTypes.includes('アシストルリグ');
          let count = 0;
          for (const countState of countStates) {
            for (const [zi, stack] of countState.field.signi.entries()) {
              const countNum = stack?.at(-1);
              if (!countNum || (mod.excludeSelf && countNum === topNum)) continue;
              // 🆕ゾーン状態フィルタ（`hasUnderCards` 等）は `matchesFilter` を素通りする＝別評価する
              //   （`execPowerModifyPerField` と**同じ式**＝片方だけ直すと経路で挙動が割れる）。
              if (!matchesStateFilter(countState, zi, mod.countFilter, cardMap)) continue;
              if (matchesFilter(cardMap.get(countNum), mod.countFilter)) count++;
            }
            if (countsLrig) {
              for (const countNum of lrigZoneTops(countState.field)) {
                if (!countNum || (mod.excludeSelf && countNum === topNum)) continue;
                if (matchesFilter(cardMap.get(countNum), mod.countFilter)) count++;
              }
            }
          }
          const delta = mod.deltaPerUnit * count;
          if (delta === 0) continue;
          if (mod.target.count !== 'ALL') {
            if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
              applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
            }
          } else {
            if (mod.target.owner === 'self' || mod.target.owner === 'any') {
              applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
            }
            if (mod.target.owner === 'opponent' || mod.target.owner === 'any') {
              applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // POWER_MODIFY_PER_LRIG_LEVEL: センタールリグのレベルに比例したパワー増減（常時）
        const perLrigLevelMods = extractPowerModifiesPerLrigLevel(effect.action);
        for (const mod of perLrigLevelMods) {
          const lrigState = mod.lrigOwner === 'self' ? ownerState : otherState;
          const lv = mod.sumFieldLrigLevels
            ? lrigZoneTops(lrigState.field).reduce((sum, n) => {
                const level = parseInt(cardMap.get(n ?? '')?.Level ?? '0', 10);
                return sum + (Number.isFinite(level) ? level : 0);
              }, 0)
            : parseInt(cardMap.get(lrigState.field.lrig.at(-1) ?? '')?.Level ?? '0', 10);
          if (isNaN(lv) || lv === 0) continue;
          const delta = mod.deltaPerLevel * lv;
          if (mod.target.count === 'ALL') {
            const tgtState = mod.target.owner === 'self' ? ownerState
              : mod.target.owner === 'opponent' ? otherState : ownerState;
            const prot = tgtState === otherState ? otherProtSrc : ownerPowerProtection;
            const mult = tgtState === otherState ? dblOtherMult : 1;
            applyDeltaToState(tgtState, delta, mod.target.filter, cardMap, powers, prot, mult);
          } else if (powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_BY_SOURCE: 効果元自身の実効レベルに比例（CONTINUOUS は level 基準だけ循環なく評価可能）。
        const bySourceMods = extractPowerModifiesBySource(effect.action);
        for (const mod of bySourceMods) {
          if (mod.basis !== 'level') continue;
          const printedLevel = parseInt(cardMap.get(topNum)?.Level ?? '0', 10) || 0;
          const tempDelta = (ownerState.temp_level_mods ?? [])
            .filter(modifier => modifier.cardNum === topNum)
            .reduce((sum, modifier) => sum + modifier.delta, 0);
          const level = levelMods.get(topNum) ?? Math.max(0, printedLevel + tempDelta);
          const delta = level * mod.multiplier;
          if (delta === 0) continue;
          if (mod.target.count !== 'ALL') {
            if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
              applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
            }
          } else {
            if (mod.target.owner === 'self' || mod.target.owner === 'any') {
              applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
            }
            if (mod.target.owner === 'opponent' || mod.target.owner === 'any') {
              applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // POWER_MODIFY_PER_HAND_COUNT: 手札N枚単位／両者の差を盤面更新のたびに再評価する常時修正。
        const perHandMods = extractPowerModifiesPerHandCount(effect.action);
        for (const mod of perHandMods) {
          const handState = mod.handOwner === 'self' ? ownerState : otherState;
          const subtractState = mod.subtractHandOwner === undefined ? undefined
            : mod.subtractHandOwner === 'self' ? ownerState : otherState;
          const rawCount = Math.max(0, handState.hand.length - (subtractState?.hand.length ?? 0));
          const units = Math.floor(rawCount / Math.max(1, mod.unitSize ?? 1));
          const delta = mod.deltaPerCard * units;
          if (delta === 0) continue;
          if (mod.target.count !== 'ALL') {
            if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
              applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
            }
          } else {
            if (mod.target.owner === 'self' || mod.target.owner === 'any') {
              applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
            }
            if (mod.target.owner === 'opponent' || mod.target.owner === 'any') {
              applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // POWER_MODIFY_PER_TRASH_COUNT: トラッシュ枚数に比例したパワー増減（常時）
        const perTrashMods = extractPowerModifiesPerTrashCount(effect.action);
        for (const mod of perTrashMods) {
          const countTrash = (st: PlayerState, stripCC: boolean) => {
            const cards = st.trash;
            const getCard = (n: string) => {
              const c = cardMap.get(n);
              return (c && stripCC) ? { ...c, Color: '', CardClass: '' } : c;
            };
            if (mod.countByVariety) {
              // 「N種類につき」= カード名の異なる枚数（CardClassは空のカードがあり種類判定に使えない）
              const names = new Set(cards
                .filter(n => !mod.countFilter || matchesFilter(getCard(n), mod.countFilter))
                .map(n => getCard(n)?.CardName ?? n));
              return names.size;
            }
            return cards.filter(n => !mod.countFilter || matchesFilter(getCard(n), mod.countFilter)).length;
          };
          const count = mod.trashOwner === 'both'
            ? countTrash(ownerState, oppTrashColorLoss) + countTrash(otherState, false)
            : countTrash(
                mod.trashOwner === 'self' ? ownerState : otherState,
                mod.trashOwner === 'self' ? oppTrashColorLoss : false,
              );
          // 🆕**「この効果はN枚までしか適用されない」**（§5.3 `O-60` 第52バッチ・2026-09-03）。
          // 🔴**ここが本当の穴だった**＝旧実装の `STUB{EFFECT_LIMIT}` は `temp_power_mods` の最後の
          //   エントリをキャップする実装で、**この CONTINUOUS 計算は `temp_power_mods` を通らない**ため
          //   `WX13-053`（【常】）では**上限が1ビットも効いていなかった**（トラッシュ20枚で＋20000）。
          const cappedCount = mod.maxUnits !== undefined
            ? Math.min(count, mod.maxUnits * mod.unitSize) : count;
          const delta = Math.floor(cappedCount / mod.unitSize) * mod.deltaPerUnit;
          if (delta !== 0 && powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_PER_LIFE_COUNT: ライフクロス枚数に比例したパワー増減（常時）
        const perLifeMods = extractPowerModifiesPerLifeCount(effect.action);
        for (const mod of perLifeMods) {
          const lifeState = mod.lifeOwner === 'self' ? ownerState : otherState;
          const count = lifeState.life_cloth.length;
          const delta = mod.deltaPerLife * count;
          if (delta !== 0 && powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_PER_DECK_COUNT: デッキ枚数 unitSize 枚ごとにパワー増減（常時・PR-442「10枚につき＋4000」）
        const perDeckMods = extractPowerModifiesPerDeckCount(effect.action);
        for (const mod of perDeckMods) {
          const deckState = mod.deckOwner === 'self' ? ownerState : otherState;
          const unit = mod.unitSize > 0 ? mod.unitSize : 1;
          const delta = mod.deltaPerUnit * Math.floor(deckState.deck.length / unit);
          if (delta !== 0 && powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_PER_VIRUS_COUNT: 場のウィルス数に比例したパワー増減（常時）
        const perVirusMods = extractPowerModifiesPerVirusCount(effect.action);
        for (const mod of perVirusMods) {
          const vState = mod.virusOwner === 'self' ? ownerState : otherState;
          const virusCount = (vState.field.signi_virus ?? []).reduce((s, v) => s + (v ?? 0), 0);
          const delta = mod.deltaPerVirus * virusCount;
          if (delta !== 0 && powers.has(topNum)) {
            applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
          }
        }

        // POWER_MODIFY_PER_ENERGY_COLOR: エナゾーンのカードが持つ色の種類数に比例したパワー増減（常時）
        // 「このシグニのパワーはあなたのエナゾーンにあるカードが持つ色の種類1つにつき＋N」(G074=WX14-063等)。
        // 色種類=白赤青緑黒の個別カウント（マルチエナは各色別／無色は不算入）。target.count!=='ALL'=このシグニ自身。
        const perEnergyColorMods = extractPowerModifiesPerEnergyColor(effect.action);
        for (const mod of perEnergyColorMods) {
          const enaState = mod.energyOwner === 'self' ? ownerState : otherState;
          const colorSet = new Set<string>();
          // 🆕`colors` があれば**その色だけ**を数える（§5.3 `O-60` 第30バッチ＝`WXK11-063` は青を数えない）。
          const countedColors = mod.colors ?? ['白', '赤', '青', '緑', '黒'];
          for (const cn of enaState.energy) {
            const colorStr = cardMap.get(cn)?.Color ?? '';
            for (const col of countedColors) {
              if (colorStr.includes(col)) colorSet.add(col);
            }
          }
          const delta = mod.deltaPerColor * colorSet.size;
          if (delta !== 0) {
            if (mod.target.count !== 'ALL') {
              if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
                applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
              }
            } else {
              const tgtIsOwner = mod.target.owner === 'self' || mod.target.owner === 'any';
              const tgtIsOther = mod.target.owner === 'opponent' || mod.target.owner === 'any';
              if (tgtIsOwner) applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
              if (tgtIsOther) applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // POWER_MODIFY_PER_OWN_COLOR: **そのシグニ自身が持つ色の種類**に比例したパワー増減（常時）。
        // 「このシグニのパワーは自身が持つ色の種類１つにつき＋4000される」（`WX11-032`）。
        // ⚠**実効色**で数える＝印刷色 ＋ `collectFieldSigniExtraColors`（`COLOR_INHERIT` 等）の追加色。
        //   印刷色だけで数えると `WX11-032`（緑・表記パワー0）は常に 1色＝＋4000 に固定され、
        //   エナから色を継ぐという**カードの本体**が消える。
        const perOwnColorMods = extractPowerModifiesPerOwnColor(effect.action);
        if (perOwnColorMods.length > 0) {
          const colorSet = new Set<string>();
          const printed = cardMap.get(topNum)?.Color ?? '';
          for (const col of ['白', '赤', '青', '緑', '黒']) if (printed.includes(col)) colorSet.add(col);
          for (const col of (ownerExtraColors.get(topNum) ?? [])) colorSet.add(col);
          for (const mod of perOwnColorMods) {
            const delta = mod.deltaPerColor * colorSet.size;
            if (delta !== 0 && powers.has(topNum)) {
              applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
            }
          }
        }

        // POWER_MODIFY_PER_ENERGY: エナゾーンのカード枚数に比例したパワー増減（常時）
        // 「このシグニのパワーはあなたのエナゾーンにあるカード1枚につき＋N」(WX09-019)。target.count!=='ALL'=このシグニ自身。
        const perEnergyMods = extractPowerModifiesPerEnergy(effect.action);
        for (const mod of perEnergyMods) {
          const enaState = mod.energyOwner === 'self' ? ownerState : otherState;
          const delta = mod.deltaPerCard * enaState.energy.length;
          if (delta !== 0) {
            if (mod.target.count !== 'ALL') {
              if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
                applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
              }
            } else {
              const tgtIsOwner = mod.target.owner === 'self' || mod.target.owner === 'any';
              const tgtIsOther = mod.target.owner === 'opponent' || mod.target.owner === 'any';
              if (tgtIsOwner) applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
              if (tgtIsOther) applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // POWER_MODIFY_PER_CHARM: フィールドのチャーム枚数に比例したパワー増減（常時）
        const perCharmMods = extractPowerModifiesPerCharm(effect.action);
        for (const mod of perCharmMods) {
          const countCharms = (st: PlayerState) => charmsOnField(st).length;
          const charmCount = mod.sourceOwner === 'self' ? countCharms(ownerState)
            : mod.sourceOwner === 'opponent' ? countCharms(otherState)
            : countCharms(ownerState) + countCharms(otherState);
          const delta = mod.deltaPerCharm * charmCount;
          if (delta !== 0) {
            if (mod.target.count !== 'ALL') {
              if ((mod.target.owner === 'self' || mod.target.owner === 'any') && powers.has(topNum)) {
                applyDeltaToCard(topNum, delta, powers, ownerPowerProtection);
              }
            } else {
              const tgtIsOwner = mod.target.owner === 'self' || mod.target.owner === 'any';
              const tgtIsOther = mod.target.owner === 'opponent' || mod.target.owner === 'any';
              if (tgtIsOwner) applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
              if (tgtIsOther) applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherProtSrc, dblOtherMult);
            }
          }
        }

        // STUBベースの CONT パワー修正
        if (effect.action.type === 'STUB') {
          const stub = effect.action as import('../types/effects').StubAction;
          const card = cardMap.get(topNum);
          const txt = card?.EffectText ?? '';
          const toHW = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
          const parseN = (s: string) => parseInt(toHW(s), 10);


          // DYNAMIC_LEVEL_BY_ENERGY: 「パワーはこのシグニのレベル１につき＋N」= 実効レベル×N
          if (stub.id === 'DYNAMIC_LEVEL_BY_ENERGY') {
            const m = txt.match(/パワーは.*?レベル１につき[＋+]([０-９\d]+)/);
            if (m && powers.has(topNum)) {
              const effLv = levelMods.get(topNum) ?? (parseInt(card?.Level ?? '0', 10) || 0);
              applyDeltaToCard(topNum, effLv * parseN(m[1]), powers, ownerPowerProtection);
            }
          }

          // POWER_BY_RISE_SIGNI_COUNT: ライズ状態のシグニ（スタック2枚以上）数×値
          if (stub.id === 'POWER_BY_RISE_SIGNI_COUNT') {
            const riseCount = fieldSigniStacks(ownerState).filter(s => (s?.length ?? 0) >= 2).length;
            const m = txt.match(/《ライズアイコン》.*シグニ１体につき[＋+]([０-９\d]+)/);
            if (m && riseCount > 0 && powers.has(topNum)) {
              applyDeltaToCard(topNum, riseCount * parseN(m[1]), powers, ownerPowerProtection);
            }
          }

          // POWER_BY_CHARM_COUNT: 場のチャーム枚数×値（自分の場のみ）
          if (stub.id === 'POWER_BY_CHARM_COUNT') {
            const charmCount = charmsOnField(ownerState).length;
            const m = txt.match(/【チャーム】１枚につき[＋+]([０-９\d]+)/);
            if (m && charmCount > 0 && powers.has(topNum)) {
              applyDeltaToCard(topNum, charmCount * parseN(m[1]), powers, ownerPowerProtection);
            }
          }

          // POWER_BY_ENERGY_COLOR_VARIETY: エナの色種類数（白赤緑黒）×値
          if (stub.id === 'POWER_BY_ENERGY_COLOR_VARIETY') {
            const TARGET_COLORS = ['白', '赤', '緑', '黒'];
            const colorSet = new Set<string>();
            for (const instId of ownerState.energy) {
              const baseNum = instId.includes('#') ? instId.slice(0, instId.indexOf('#')) : instId;
              for (const col of TARGET_COLORS) {
                if ((cardMap.get(instId) ?? cardMap.get(baseNum))?.Color?.includes(col)) colorSet.add(col);
              }
            }
            const m = txt.match(/色１種類につき[＋+]([０-９\d]+)/);
            if (m && colorSet.size > 0 && powers.has(topNum)) {
              applyDeltaToCard(topNum, colorSet.size * parseN(m[1]), powers, ownerPowerProtection);
            }
          }



          // POWER_MOD_BY_FRONT_LEVEL: 正面の相手シグニのレベル×値だけその相手シグニのパワーを下げる
          if (stub.id === 'POWER_MOD_BY_FRONT_LEVEL') {
            const myZoneIdx = ownerState.field.signi.findIndex(s => s?.at(-1) === topNum);
            if (myZoneIdx !== -1) {
              const oppFrontNum = otherState.field.signi[myZoneIdx]?.at(-1);
              if (oppFrontNum && powers.has(oppFrontNum)) {
                const oppLevel = parseInt(cardMap.get(oppFrontNum)?.Level ?? '0', 10);
                const m = txt.match(/レベル１につき[－-]([０-９\d]+)/);
                if (m && oppLevel > 0) {
                  powers.set(oppFrontNum, (powers.get(oppFrontNum) ?? 0) + outerMinus(oppFrontNum, -oppLevel * parseN(m[1]) * powerMinusMultiplier(otherState, ownerState, oppFrontNum, srcDbl)));
                }
              }
            }
          }
        }
      }
    }

    // プレイヤー自身がゲーム中得たCONTINUOUS能力。場のカードを効果元に持たないため、
    // count:'ALL' の対象指定だけをプレイヤー視点で適用する。
    for (const effect of (ownerState.game_granted_effects ?? [])) {
      if (effect.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(effect.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, '', powers, oppTrashColorLoss, turnPhase)) continue;
      for (const mod of extractPowerModifies(effect.action)) {
        if (mod.target.count !== 'ALL') continue;
        const delta = continuousPowerDelta(mod, ownerState, otherState, cardMap);
        if (mod.target.owner === 'self' || mod.target.owner === 'any') {
          applyDeltaToState(ownerState, delta, mod.target.filter, cardMap, powers, ownerPowerProtection);
        }
        if (mod.target.owner === 'opponent' || mod.target.owner === 'any') {
          applyDeltaToState(otherState, delta, mod.target.filter, cardMap, powers, otherPowerProtection);
        }
      }
    }
  };

  applyEffects(myState, opState, isMyTurn);
  applyEffects(opState, myState, !isMyTurn);

  // 🆕**§5.3 `O-247`**＝一時修整の**発生元がどちらのプレイヤーの支配下か**を、いま盤面が持っている
  //   実 id で決める。⚠**両方に居る／どちらにも居ない ときは判定しない（＝保護しない）**＝
  //   `instanceId` は1プレイヤー内でしか一意でないので、ミラー戦で取り違えて**自分の効果で下げた分まで
  //   消す**（過剰保護＝新しい嘘）より、素通し（現状維持）へ倒す。**判定できたときだけ止める。**
  const cardIdsOf = (s: PlayerState): Set<string> => {
    const out = new Set<string>();
    const push = (arr?: readonly (string | null | undefined)[]) => { for (const v of arr ?? []) if (v) out.add(v); };
    push(s.deck); push(s.lrig_deck); push(s.hand); push(s.life_cloth); push(s.trash); push(s.lrig_trash);
    push(s.excluded); push(s.energy); push(s.field.lrig); push(s.field.assist_lrig_l); push(s.field.assist_lrig_r);
    push(s.field.key_piece_extra); push([s.field.key_piece]); push([s.field.check]); push(s.field.check_rest);
    for (const stack of fieldSigniStacks(s)) push(stack ?? []);
    return out;
  };
  const myCardIds = cardIdsOf(myState);
  const opCardIds = cardIdsOf(opState);
  const sourceOwnerOf = (srcCardNum?: string): PlayerState | undefined => {
    if (!srcCardNum) return undefined;
    const inMy = myCardIds.has(srcCardNum);
    const inOp = opCardIds.has(srcCardNum);
    return inMy && !inOp ? myState : inOp && !inMy ? opState : undefined;
  };
  // 対象カード `cardNum`（`state` 側のシグニ）への delta が、`srcCardNum` の支配者の効果に対する
  // 保護で止まるか。止まるなら true。
  const tempModBlocked = (state: PlayerState, cardNum: string, delta: number, srcCardNum?: string, byOpponent?: boolean): boolean => {
    const srcOwner = byOpponent !== undefined ? (byOpponent === (state === myState) ? opState : myState) : sourceOwnerOf(srcCardNum);
    if (!srcOwner) return false;
    const entry = tempModProtections.find(p => p.source === srcOwner);
    if (!entry) return false;
    const prot = state === entry.ownerSide ? entry.ownerProt : state === entry.otherSide ? entry.otherProt : undefined;
    if (!prot) return false;
    if (delta < 0) return !!prot.minus?.has(cardNum);
    if (delta > 0) return !!prot.plus?.has(cardNum);
    return false;
  };

  // temp_power_mods（起動・自動効果によるターン内一時パワー修正）を適用
  // negatePositiveFor: このセットにあるシグニへの正デルタを負に置換（REPLACE_PLUS_N）
  // 「２倍－される」（このターンの分）は `powerMinusMultiplier`。
  const applyTempMods = (state: PlayerState, attacker: PlayerState, negatePositiveFor?: Set<string>) => {
    // 🆕**`UNTIL_NEXT_OWN_TURN_END` の分も足す**（§5.3 `O-186`）＝ここへ足さないと JSON に載るだけの死フラグ。
    for (const mod of [
      ...(state.temp_power_mods ?? []),
      ...(state.power_mods_until_opp_turn ?? []),
      ...(state.power_mods_until_next_own_turn ?? []),
    ] as Array<{ cardNum: string; delta: number; srcType?: string; srcCardNum?: string; byOpponent?: boolean; baseSet?: boolean; guarded?: ('minus' | 'plus')[] }>) {
      if (powers.has(mod.cardNum)) {
        // 「基本パワーは N になる」は＋／－の修正ではない＝増減しない保護・２倍・＋－の置き換えのどれも掛からない（公式FAQ `WX05-024`）。
        if (mod.baseSet) { powers.set(mod.cardNum, (powers.get(mod.cardNum) ?? 0) + mod.delta); continue; }
        const mult = powerMinusMultiplier(state, attacker, mod.cardNum, mod);
        let delta = mod.delta < 0 && mult > 1 ? mod.delta * mult : mod.delta;
        // REPLACE_PLUS_N: 対象シグニへの正デルタを負に置換
        if (negatePositiveFor?.has(mod.cardNum) && delta > 0) delta = -delta;
        // 場の【常】の倍（`WX22-023`）は置き換えのあと（公式FAQ＝《フィア＝ヴィックス》で－になった分も倍）。
        delta = outerMinus(mod.cardNum, delta);
        // 🆕**§5.3 `O-247`**＝「対戦相手の効果によって増減しない」保護。**倍率を掛けたあとの実デルタの向き**で
        //   判定する（`REPLACE_PLUS_N` で正が負へ反転した分も「減少」として止まる）。落とすので適用順は無関係。
        // 付けた時点の判定（`guarded`）があればそれで決める（公式FAQ `WXK06-024`）。無い記録はいまの盤面で見る。
        if (mod.guarded ? mod.guarded.includes(delta < 0 ? 'minus' : 'plus') : tempModBlocked(state, mod.cardNum, delta, mod.srcCardNum, mod.byOpponent)) continue;
        powers.set(mod.cardNum, (powers.get(mod.cardNum) ?? 0) + delta);
      }
    }
  };
  // myState.replace_opp_power_plus が true の場合、相手シグニへの正デルタを負に置換
  const opSigniNums = new Set<string>();
  for (const stack of fieldSigniStacks(opState)) { const top = stack?.at(-1); if (top) opSigniNums.add(top); }
  const negateForOp = myState.replace_opp_power_plus ? opSigniNums : undefined;
  // 各プレイヤーのシグニへの負デルタは、その対戦相手が「このターン2倍－」を持つ場合に倍化する
  applyTempMods(myState, opState, negateForOp);
  applyTempMods(opState, myState, myState.replace_opp_power_plus ? opSigniNums : undefined);

  // 場レベル power grant は active 中の盤面へ毎回適用する。cardNum スナップショットではないため、
  // 予約後に場へ出たシグニも filter/zone/condition が一致すれば対象になる。
  const applyActiveFieldPowerGrants = (state: PlayerState, otherState: PlayerState, negatePositive = false) => {
    for (const stack of fieldSigniStacks(state)) {
      const cardNum = stack?.at(-1);
      if (!cardNum || !powers.has(cardNum)) continue;
      for (const grant of activeFieldGrantsForSigni(state, otherState, cardNum, cardMap)) {
        if (grant.kind !== 'power') continue;
        // 🆕2026-12-06（§5.8 `WX02-021`）＝対戦相手の効果が積んだ場レベルの修正は、効果を受けないシグニに効かない。
        if (grant.byOpponent && grant.srcCardNum && grantImmuneTo(state, otherState, state === myState ? isMyTurn : !isMyTurn, cardNum, grant.srcCardNum, grant.srcType)) continue;
        // 動的 delta（§6.4 O-16(a)）＝「そのシグニのレベル１につき±N」。倍率は**今そのゾーンにいる
        // シグニ自身**の実効レベルなので、grant を積んだ時点ではなく**適用のたびに**掛ける。
        // レベルの取り方は `computeBanishedAttrs` と同じ（表記レベル＋temp_level_mods）。
        const scaledDelta = grant.perTargetLevel
          ? grant.delta * effectiveSigniLevel(state, cardNum, cardMap)
          : grant.delta;
        if (scaledDelta === 0) continue;
        const mult = scaledDelta < 0 ? powerMinusMultiplier(state, otherState, cardNum, grant) : 1;
        const rawDelta = mult > 1 ? scaledDelta * mult : scaledDelta;
        const delta = outerMinus(cardNum, negatePositive && rawDelta > 0 ? -rawDelta : rawDelta);
        // 🆕2026-12-26＝「対戦相手の効果によって－されない」はゾーン指定・場全体の修正にも効く（旧＝素通り＝`WX24-P2-039`）。
        if (tempModBlocked(state, cardNum, delta, grant.srcCardNum, grant.byOpponent === true ? true : undefined)) continue;
        powers.set(cardNum, (powers.get(cardNum) ?? 0) + delta);
      }
    }
  };
  applyActiveFieldPowerGrants(myState, opState, opState.replace_opp_power_plus === true);
  applyActiveFieldPowerGrants(opState, myState, myState.replace_opp_power_plus === true);

  // field_power_mods（「そのシグニが場にあるかぎり＋N」の永続パワー修正・WXDi-P10-034 表向き +5000）。
  //   temp_power_mods と異なりターン境界でクリアしない。場に居る cardNum にのみ適用（powers.has で守る＝場を離れれば失効）。
  const applyFieldMods = (state: PlayerState) => {
    for (const mod of state.field_power_mods ?? []) {
      if (powers.has(mod.cardNum)) powers.set(mod.cardNum, (powers.get(mod.cardNum) ?? 0) + outerMinus(mod.cardNum, mod.delta));
    }
  };
  applyFieldMods(myState);
  applyFieldMods(opState);

  // POWER_CAP: パワー上限の適用（全パワー修正後に上限を適用）
  // 🆕**§5.3 `O-60` 第33バッチ（2026-09-03）＝上限値は payload（`powerCap.max`）で受け取る。**
  //   旧実装は `cardMap.get(topNum)?.EffectText` を regex で読んでいた（＝効果元自身の全文）。
  // ⚠**payload が無い宣言は上限を掛けない**（fail-closed）。
  const applyCaps = (state: PlayerState) => {
    for (const stack of fieldSigniStacks(state)) {
      const topNum = stack?.at(-1);
      if (!topNum || !powers.has(topNum)) continue;
      for (const eff of (effectsMap.get(topNum) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'POWER_CAP') continue;
        const cap = act.powerCap?.max;
        if (cap !== undefined && (powers.get(topNum) ?? 0) > cap) powers.set(topNum, cap);
      }
    }
  };
  applyCaps(myState);
  applyCaps(opState);

  return powers;
}

// CONT POWER_MODIFY の「このシグニ/このルリグより低い/高いレベル」（levelLtSelf/levelGtSelf）を
// 効果元カード（hostNum＝CONT を持つシグニ/ルリグ）のレベル基準で level 制約へ解決する。
// applyDeltaToState は matchesFilter に生フィルタを渡し動的マーカーを無視するため、ここで解決しておく。
// 参照不能（レベル非数値）ならレベル制限なしへフォールバック（動的フィルタの既存慣例）。WXEX2-25-E3。
function resolveContSelfLevel(
  filter: TargetFilter | undefined,
  hostNum: string,
  cardMap: Map<string, CardData>,
): TargetFilter | undefined {
  if (!filter || (!filter.levelLtSelf && !filter.levelGtSelf)) return filter;
  const { levelLtSelf, levelGtSelf, ...rest } = filter;
  const hostLv = parseInt(cardMap.get(hostNum)?.Level ?? '', 10);
  if (isNaN(hostLv)) return rest;
  if (levelLtSelf) return { ...rest, level: { max: hostLv - 1 } };
  if (levelGtSelf) return { ...rest, level: { min: hostLv + 1 } };
  return rest;
}

interface PowerDeltaProtection {
  minus?: Set<string>;
  plus?: Set<string>;
}

function allFieldSigniNums(state: PlayerState): Set<string> {
  return new Set(fieldSigniStacks(state).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []));
}

function applyDeltaToCard(
  cardNum: string,
  delta: number,
  powers: Map<string, number>,
  protection?: PowerDeltaProtection | Set<string>,
) {
  const p = protection instanceof Set ? { minus: protection } : protection;
  if (delta < 0 && p?.minus?.has(cardNum)) return;
  if (delta > 0 && p?.plus?.has(cardNum)) return;
  powers.set(cardNum, (powers.get(cardNum) ?? 0) + outerMinus(cardNum, delta));
}

/** 負のデルタに掛ける倍率。関数ならシグニゾーンの添字ごとに決める（§5.3 `O-543`＝感染状態だけ2倍）。 */
type NegMultiplier = number | ((zoneIdx: number) => number);

function applyDeltaToState(
  state: PlayerState,
  delta: number,
  filter: TargetFilter | undefined,
  cardMap: Map<string, CardData>,
  powers: Map<string, number>,
  powerProtection?: PowerDeltaProtection | Set<string>,
  negMultiplier?: NegMultiplier,
  excludeNum?: string, // excludeSelf: 効果元カード自身を除外
  /**
   * 適用先のシグニゾーンを限定する（省略＝全ゾーン）。`adjacentToSelf`（「このシグニの隣にある」）専用。
   * ⚠**ゾーン集合はここでしか作れない**（`matchesStateFilter` は効果元のゾーンを知らない）。
   */
  onlyZones?: ReadonlySet<number>,
  /**
   * 🆕「**そのシグニのレベル１につき**±N」＝`delta` を**対象シグニ自身の実効レベル**倍する
   * （§5.3 `O-60` 第25バッチ・2026-09-03＝`PowerModifyAction.deltaPerTargetLevel` の CONTINUOUS 経路）。
   * ⚠倍率は**適用のたびに**掛ける（レベルは `temp_level_mods` で動く）＝
   *   `activeFieldGrantsForSigni` 側の `perTargetLevel` と同じ規約・同じ `effectiveSigniLevel` を使う。
   */
  perTargetLevel?: boolean,
) {
  // 同一CardNumが複数ゾーンにある場合、同じpowersエントリに重複適用しない
  const seen = new Set<string>();
  for (let zoneIdx = 0; zoneIdx < state.field.signi.length; zoneIdx++) {
    const stack = state.field.signi[zoneIdx];
    if (!stack || stack.length === 0) continue;
    const mult = typeof negMultiplier === 'function' ? negMultiplier(zoneIdx) : negMultiplier;
    const effectiveDelta = (mult !== undefined && delta < 0) ? delta * mult : delta;
    if (onlyZones && !onlyZones.has(zoneIdx)) continue;
    const topNum = stack[stack.length - 1];
    if (seen.has(topNum)) continue;
    seen.add(topNum);
    if (topNum === excludeNum) continue;
    if (!powers.has(topNum)) continue;
    const protection = powerProtection instanceof Set ? { minus: powerProtection } : powerProtection;
    if (effectiveDelta < 0 && protection?.minus?.has(topNum)) continue;
    if (effectiveDelta > 0 && protection?.plus?.has(topNum)) continue;
    // ゾーン状態フィルタ（isArmored / hasCharm / hasAcce / infected / isDown / isFrozen / isUp）
    if (!matchesStateFilter(state, zoneIdx, filter, cardMap)) continue;
    const card = cardMap.get(topNum);
    if (!matchesFilter(card, filter)) continue;
    const scaled = perTargetLevel ? effectiveDelta * effectiveSigniLevel(state, topNum, cardMap) : effectiveDelta;
    if (scaled === 0) continue;
    powers.set(topNum, (powers.get(topNum) ?? 0) + outerMinus(topNum, scaled));
  }
}

// ===== アクティブなコスト修正を計算 =====

export interface ActiveCostMod {
  direction: 'increase' | 'decrease';
  targetCardType: string;
  amount: EnergyCost[];
  /** 🆕2026-12-26＝decrease用: 増えた「使用コスト」は減らせない（`CostReductionAction.printedCostOnly`）。 */
  printedCostOnly?: boolean;
  cardColor?: string; // decrease用: 対象カードの色制限（「青のスペル」等。複数色は「青と黒」のように含む）
  /** 🆕2026-11-27（`O-548`）＝increase用: このカード名だけ（「宣言されたスペルの使用コストは《無×2》増える」）。 */
  cardName?: string;
}

/**
 * フィールドの CONTINUOUS CostIncrease/CostReduction 効果を収集する。
 * - self側の修正 = 自分のフィールドカードによるもの（自分のコストへ影響する場合と相手へ影響する場合）
 * - BattleScreen でスペル/アーツ使用コスト計算時に呼び出す
 */
/**
 * CONTINUOUS 側の `CountFromZone` 解決器（`COST_INCREASE.amountFromZone`／`POWER_MODIFY.deltaFromZone`）。
 * ⚠effectEngine は `execUtils` を import できない（循環）ので、`countFromZone` の**必要な部分だけ**を写している。
 *   **知らないゾーンは 0 へ fail-closed**（＝実行経路の `countFromZone` より対応ゾーンが少ない）。
 * ⚠`field` は**シグニ頂点**を見る（ゾーン状態フィルタ＝凍結/ダウン等も評価する）。
 * 🆕2026-08-31 続き749 で `COST_INCREASE` 用に新設 → §5.3 `O-60` 第50バッチ（2026-09-03）で
 *   `POWER_MODIFY` と共用にし、`lrig_trash` / `acce` / `signi_zone_all` / `center_lrig_types` を足した。
 *   ⚠**2本目の写しを作らない**（写しが増えると実行経路とのズレが2箇所に散る）。
 */
function countZoneUnitsForContinuous(
  spec: import('../types/effects').CountFromZone,
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
): number {
  const st = spec.owner === 'opponent' ? otherState : ownerState;
  let n = 0;
  if (spec.zone === 'field') {
    for (let zi = 0; zi < 3; zi++) {
      const top = st.field.signi[zi]?.at(-1);
      if (!top) continue;
      if (!matchesFilter(cardOf(cardMap, top), spec.filter)) continue;
      if (!matchesStateFilter(st, zi, spec.filter, cardMap)) continue;
      n += 1;
    }
  } else if (spec.zone === 'center_lrig_types') {
    // 🆕カードを数えるゾーンではない＝センタールリグのルリグタイプ数（`CardClass` の `/` 区切り）。
    //   `$ref:'self_center_lrig_type_count'`（`execUtils.resolveCountRef`）と同じ数え方に合わせる。
    const center = st.field.lrig.at(-1);
    n = center
      ? (cardMap.get(center.includes('#') ? center.slice(0, center.indexOf('#')) : center)?.CardClass ?? '')
        .split('/').map(x => x.trim()).filter(Boolean).length
      : 0;
  } else {
    const zoneCards =
      spec.zone === 'energy' ? st.energy
      : spec.zone === 'trash' ? st.trash
      : spec.zone === 'hand' ? st.hand
      : spec.zone === 'lrig_trash' ? (st.lrig_trash ?? [])
      : spec.zone === 'acce' ? (st.field.signi_acce ?? []).flatMap(slot => slot ?? [])
      // 🆕`signi_zone_all`＝スタックの**全カード**（下段も含む・ルリグは含まない）。`field` と取り違えない。
      : spec.zone === 'signi_zone_all' ? signiZoneCards(st.field)
      : [];
    n = zoneCards.filter(cn => matchesFilter(cardMap.get(cn) ?? cardMap.get(cn.split('#')[0]), spec.filter)).length;
  }
  const capped = spec.maxCount === undefined ? n : Math.min(n, Math.max(0, spec.maxCount));
  const unit = spec.unitSize ?? 1;
  return unit > 0 ? Math.floor(capped / unit) * (spec.per ?? 1) : 0;
}

/**
 * 🆕§5.3 `O-573`（2026-12-03）＝「対戦相手の**ルリグの【起】能力**の使用コストは《無×1》増える」（`PR-046-E1`／`WXEX2-02-E1`）。
 * 🔴`COST_INCREASE{targetCardType:'ルリグ'}` は `calcActiveCostMods` が集めていたのに、**ルリグの【起】の支払いが
 *   一度も読んでいなかった**（読み手はアーツ・スペル・キー・ピースだけ）＝無言 no-op。⇒ 増える《無》の個数を返す。
 */
export function lrigActCostIncreaseOf(mods: readonly ActiveCostMod[]): number {
  let n = 0;
  for (const m of mods) {
    if (m.direction !== 'increase' || m.targetCardType !== 'ルリグ') continue;
    for (const a of m.amount) n += a.count;
  }
  return n;
}

export function calcActiveCostMods(
  myState: PlayerState,
  opState: PlayerState,
  isMyTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  _cardMap: Map<string, CardData>,
): { forMy: ActiveCostMod[]; forOp: ActiveCostMod[] } {
  const forMy: ActiveCostMod[] = [];
  const forOp: ActiveCostMod[] = [];

  const scanOwner = (ownerState: PlayerState, otherState: PlayerState, isOwnerTurn: boolean) => {
    const candidates: string[] = [];
    for (const stack of fieldSigniStacks(ownerState)) {
      if (stack && stack.length > 0) candidates.push(stack[stack.length - 1]);
    }
    if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig[ownerState.field.lrig.length - 1]);

    for (const topNum of candidates) {
      const effects = effectsMap.get(topNum);
      if (!effects) continue;
      for (const effect of effects) {
        if (effect.effectType !== 'CONTINUOUS') continue;
        if (!checkActiveCondition(effect.activeCondition, ownerState, otherState, isOwnerTurn, _cardMap, topNum)) continue;
        // CostIncrease: targetOwner が 'opponent' なら相手のコストを増やす
        const increases = extractCostIncreases(effect.action);
        for (const inc of increases) {
          // 🔴§5.3 `O-573`（2026-12-03）＝振り分けは**効果の持ち主から見た**相手／自分。旧実装は持ち主を見ずに
          //   `'opponent' → forOp` と決めていたので、**相手の場の「対戦相手の〜のコストは増える」が相手自身に積まれ、
          //   こちらのコストは1度も増えていなかった**（`calcActiveCostMods` の呼び出し元は2つとも my/op の順で渡す）。
          const ownerIsMyCI = ownerState === myState;
          const target = (inc.targetOwner === 'opponent') === ownerIsMyCI ? forOp : forMy;
          // 🆕比例（2026-08-31 続き749）＝「〈ゾーン〉の〈filter〉1体につき《無×1》増える」。
          //   ⚠0枚なら**増加なし**（`amount` をそのまま積むと固定値の増加に化ける）。
          let amount = inc.amount;
          if (inc.amountFromZone) {
            const units = countZoneUnitsForContinuous(inc.amountFromZone, ownerState, otherState, _cardMap);
            if (units <= 0) continue;
            amount = inc.amount.map(e => ({ ...e, count: e.count * units }));
          }
          target.push({ direction: 'increase', targetCardType: inc.targetCardType, amount });
        }
        // CostReduction: 「あなたが使用する〜のコストは…減る」（常に効果オーナー自身のコストを減らす）
        const ownBucket = ownerState === myState ? forMy : forOp;
        const reductions = extractCostReductions(effect.action);
        for (const red of reductions) {
          if (red.isGrowCost) continue; // グロウコスト軽減は別経路（GROW_COST_REDUCTION）
          ownBucket.push({ direction: 'decrease', targetCardType: red.targetCardType, amount: red.reduction, cardColor: red.color, ...(red.printedCostOnly ? { printedCostOnly: true } : {}) });
        }
      }
    }
  };

  const myIsOwner = true;
  scanOwner(myState, opState, isMyTurn && myIsOwner);
  scanOwner(opState, myState, !isMyTurn);

  // 🔴**ストア済みのコスト修正**（`execCostIncrease` が `PlayerState.cost_modifiers` へ積む
  // ACTIVATED/AUTO 由来の増加）。**ここに足すまで書かれるだけで誰も読まない死にストアだった**
  // （§5.3 `O-126`・実測 `WX09-Re05`「このターン、対戦相手のスペルの使用コストは《無×3》増える」と
  //  `WXK11-003` の2枚が**完全な no-op**）。CONTINUOUS 由来（上の scanOwner）は盤面から毎回読むので
  // ストアに載らない＝この2経路は排他。
  // ⚠**収集をこの関数1本に寄せる**のが要点＝人間UI（`BattleScreen` の `activeCostMods` useMemo）と
  //   CPU（`artsUseGate.buildArtsPayerCtx`）が**同じ式**を見る（両方に写経すると片方だけ直る）。
  // ⚠`cost_modifiers` は「**その PlayerState 自身のコスト**への修正」＝`execCostIncrease` は
  //   `targetOwner` 側の state へ積む。よって myState 側は forMy、opState 側は forOp。
  const storedMods = (s: PlayerState): ActiveCostMod[] =>
    (s.cost_modifiers ?? []).map(m => ({
      direction: m.direction, targetCardType: m.targetCardType, amount: m.amount as EnergyCost[],
    }));
  forMy.push(...storedMods(myState));
  forOp.push(...storedMods(opState));

  return { forMy, forOp };
}

/**
 * collectGrowCostReductions: 自分の場のシグニ／センタールリグが持つ CONTINUOUS な
 * GROW_COST_REDUCTION（および COST_REDUCTION isGrowCost）を集め、色ごとの減少量を返す。
 * calcActiveCostMods が `isGrowCost` をスキップして残した「別経路」（effectEngine.ts:1655 の想定）を埋める。
 */
export function collectGrowCostReductions(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  /**
   * 🆕**§5.3 `O-219`（2026-09-04）＝いまグロウしようとしている先のカード**（ルリグデッキの中）。
   * 「**この**カードにグロウするためのコストは〜減る」（`forSelfGrowOnly`）は**このカードからしか拾わない**。
   * ⚠**省略すると `forSelfGrowOnly` は1件も拾われない**（＝従来どおり）。グロウ候補を列挙する側は必ず渡す。
   */
  growTargetCardNum?: string,
): { color: string; count: number }[] {
  const totals = new Map<string, number>();
  const add = (color: string, count: number) => { if (count > 0) totals.set(color, (totals.get(color) ?? 0) + count); };
  const baseNumG = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  // selfGrow=true のときは `forSelfGrowOnly` の宣言だけを拾い、false のときは逆にそれを捨てる。
  let selfGrowScan = false;
  // 🆕**相手の場を走査しているあいだだけ true**（§5.3 `O-259` 第9バッチ）＝
  //   そのときは `allPlayers` を立てた宣言だけを拾う（既定は自分の場だけが効く）。
  let oppSideScan = false;
  // 🆕**グロウ先が無色か**（`targetNonColorlessLrig` の判定源）。⚠読めないときは**適用しない**（安いほうへ倒さない）。
  const growTargetColor = growTargetCardNum
    ? (cardMap.get(baseNumG(growTargetCardNum))?.Color ?? '') : '';
  const growTargetIsColorless = growTargetColor === '' || growTargetColor === '無';
  const scan = (action: EffectAction) => {
    if (action.type === 'GROW_COST_REDUCTION') {
      const gcr = action as import('../types/effects').GrowCostReductionAction;
      if (!!gcr.forSelfGrowOnly !== selfGrowScan) return;
      // 🆕相手の場から拾えるのは「すべてのプレイヤーに影響する」宣言だけ。
      if (oppSideScan && !gcr.allPlayers) return;
      // 🆕「無色ではないルリグにグロウするための」＝グロウ先が無色／不明なら効かない。
      if (gcr.targetNonColorlessLrig && growTargetIsColorless) return;
      // per-count scaling:「トラッシュの<filter>N枚につき」＝一致枚数を数えて floor(match/N) 倍する
      // （一致 N 未満なら 0＝減額なし）。perCount 無しは従来どおり固定減額。
      let mult = 1;
      if (gcr.perCount) {
        const matchCount = state.trash.filter(n => matchesFilter(cardMap.get(baseNumG(n)), gcr.perCount!.filter)).length;
        mult = Math.floor(matchCount / gcr.perCount.count);
      }
      if (mult > 0) for (const r of gcr.reduction) add(r.color, r.count * mult);
      // 🆕**§5.3 `O-219`**＝「《赤×0》に**なる**」＝その色を全額落とす。`removeNColorFromCost` は
      //   0未満をクランプするので、印字コストの上限（実測3）を超える値を1つ積めば「0になる」を表せる。
      for (const color of gcr.zeroColors ?? []) add(color, 99);
    } else if (action.type === 'COST_REDUCTION' && (action as CostReductionAction).isGrowCost) {
      for (const r of (action as CostReductionAction).reduction) add(r.color, r.count);
    } else if (action.type === 'SEQUENCE') {
      for (const s of (action as import('../types/effects').SequenceAction).steps) scan(s);
    } else if (action.type === 'CONDITIONAL') {
      // 🆕**§5.3 `O-219`**＝ここで評価できる条件だけを通す。⚠**未知の条件を「真」に倒さない**
      //   （倒すと `WX21-017` の「手札から＜天使＞を2枚捨ててもよい」が**捨てずに**タダになる過小コスト）。
      const cnd = (action as import('../types/effects').ConditionalAction).condition;
      if (evalGrowScanCondition(cnd)) scan((action as import('../types/effects').ConditionalAction).then);
    }
  };
  /**
   * 🔴**許可リスト方式**＝ここで解ける条件だけ true を返し、**知らない型は必ず false**（未知を真に倒さない）。
   * 🆕**§5.3 `O-248`（2026-09-05）＝`HAND_COUNT_FILTER` と `AND` を追加した。**
   *   「このカードにグロウする際、手札から〜を**公開する**」（`WD13-002` / `WD13-003`）は
   *   **公開しても手札を失わない＝常に得**なので、支払い UI を挟まず「手札に持っているか」で自動適用する。
   *   ⚠**「捨てる」はここに来てはいけない**（＝`collectGrowPayOptions` 側）。捨てる形は
   *     `CONDITIONAL{IS_MY_TURN}`（「そうした場合」の慣例エンコード）で包まれており、この関数は false を返す。
   */
  function evalGrowScanCondition(cnd: import('../types/effects').Condition | undefined): boolean {
    if (!cnd) return false;
    if (cnd.type === 'AND') return cnd.conditions.every(evalGrowScanCondition);
    if (cnd.type === 'LIFE_COUNT') {
      const n = (cnd.owner === 'opponent' ? otherState : state).life_cloth.length;
      const v = typeof cnd.value === 'number' ? cnd.value : 0;
      return cnd.operator === 'lte' ? n <= v : cnd.operator === 'gte' ? n >= v
        : cnd.operator === 'lt' ? n < v : cnd.operator === 'gt' ? n > v : n === v;
    }
    if (cnd.type === 'HAND_COUNT_FILTER') {
      const src = cnd.owner === 'opponent' ? otherState : state;
      const matched = src.hand.filter(n => matchesFilter(cardMap.get(baseNumG(n)), cnd.filter));
      const n = cnd.distinctName
        ? new Set(matched.map(cn => cardMap.get(baseNumG(cn))?.CardName ?? cn)).size
        : matched.length;
      const v = typeof cnd.value === 'number' ? cnd.value : 0;
      return cnd.operator === 'lte' ? n <= v : cnd.operator === 'gte' ? n >= v
        : cnd.operator === 'lt' ? n < v : cnd.operator === 'gt' ? n > v : n === v;
    }
    return false;
  }
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) if (stack?.length) candidates.push(stack[stack.length - 1]);
  if (state.field.lrig.length) candidates.push(state.field.lrig[state.field.lrig.length - 1]);
  // 🆕**キー枠も走査する**（§5.3 `O-259` 第9バッチ・`WXK11-014-E1`）＝旧実装は場のシグニとセンタールリグ
  //   しか見ておらず、**キーが宣言するグロウコスト軽減は恒久 no-op** だった。
  //   ⚠現データでキーの `GROW_COST_REDUCTION` は `WXK11-014` の1枚だけ（全数実測）＝既存の挙動は変わらない。
  candidates.push(...keySlotCardNums(state));
  for (const num of candidates) {
    for (const eff of (effectsMap.get(num) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, num)) continue;
      scan(eff.action);
    }
  }
  // 🆕**「（すべてのプレイヤーに影響する）」＝対戦相手の場からも拾う**（§5.3 `O-259` 第9バッチ）。
  //   ⚠`checkActiveCondition` は**その宣言を持つ側の視点**で評価する（自他とターン所有を入れ替える）。
  //   ⚠`allPlayers` を立てていない宣言はここで捨てる（`oppSideScan`）＝既存の全宣言は素通り。
  oppSideScan = true;
  const oppCandidates: string[] = [];
  for (const stack of fieldSigniStacks(otherState)) if (stack?.length) oppCandidates.push(stack[stack.length - 1]);
  if (otherState.field.lrig.length) oppCandidates.push(otherState.field.lrig[otherState.field.lrig.length - 1]);
  oppCandidates.push(...keySlotCardNums(otherState));
  for (const num of oppCandidates) {
    for (const eff of (effectsMap.get(baseNumG(num)) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, num)) continue;
      scan(eff.action);
    }
  }
  oppSideScan = false;
  // 🆕**§5.3 `O-219`**＝グロウ先カード自身の「このカードにグロウするためのコストは〜」を拾う。
  //   ⚠**場の候補とは別ループ**＝同じカードが**場にもグロウ先にも**現れることは無い（ルリグデッキの中）ので
  //     二重加算にはならないが、`selfGrowScan` の向きを取り違えると片方が丸ごと消えるので分けてある。
  if (growTargetCardNum) {
    selfGrowScan = true;
    for (const eff of (effectsMap.get(baseNumG(growTargetCardNum)) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, growTargetCardNum)) continue;
      scan(eff.action);
    }
    selfGrowScan = false;
  }
  // 🆕2026-12-24＝「次にルリグをグロウする場合、コストは〜減る」（`WXDi-P09-001`）＝センター・アシストの両方に効く。
  for (const r of state.next_grow_cost_reduction ?? []) add(r.color, r.count);
  return [...totals.entries()].map(([color, count]) => ({ color, count }));
}

/**
 * 🆕**§5.3 `O-248`（2026-09-05）＝グロウ先カード自身の「支払えば安くなる」任意コストの提示。**
 *
 * 原文「【常】：**この**カードにグロウする際、手札から＜天使＞のシグニを２枚**捨ててもよい**。
 * そうした場合、このカードにグロウするためのコストは《青×0》になる」（`WX21-017` / `WX21-018`）。
 *
 * 🔴**`collectGrowCostReductions` はこれを拾ってはいけない**＝拾うと**捨てずにタダになる過小コスト**。
 *   （`scan` が `CONDITIONAL` を `LIFE_COUNT` 以外で覗かないのは、そのための意図的な穴。）
 *   ⇒ 支払いを**UI が実際に取ってから**軽減を足す、という別経路がここ。
 * ⚠**「公開する」は任意コストではない**＝失うものが無いので選択させる意味がなく、`HAND_COUNT_FILTER` の
 *   条件として `collectGrowCostReductions` 側で自動適用する（`WD13-002` / `WD13-003`）。
 *   **「捨てる」だけがここに来る。**
 */
export interface GrowPayOption {
  effectId: string;
  /** 手札から捨てる枚数と対象（`STUB{OPTIONAL_COST}.handDiscard`）。 */
  handDiscard: { count: number; filter?: import('../types/effects').TargetFilter };
  /** 支払ったときに足す軽減（`zeroColors` は `collectGrowCostReductions` と同じ 99 の慣例で表す）。 */
  reduction: { color: string; count: number }[];
  /** UI 表示用の日本語（「手札から＜天使＞のシグニを2枚捨てる」）。 */
  labelJa: string;
}

/** `GROW_COST_REDUCTION` を `{color,count}` の並びへ潰す（`zeroColors` は 99＝全額）。 */
function growReductionEntries(gcr: import('../types/effects').GrowCostReductionAction): { color: string; count: number }[] {
  const out: { color: string; count: number }[] = [...(gcr.reduction ?? [])];
  for (const color of gcr.zeroColors ?? []) out.push({ color, count: 99 });
  return out;
}

export function collectGrowPayOptions(
  growTargetCardNum: string,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): GrowPayOption[] {
  const baseNum = growTargetCardNum.includes('#') ? growTargetCardNum.slice(0, growTargetCardNum.indexOf('#')) : growTargetCardNum;
  const out: GrowPayOption[] = [];
  for (const eff of (effectsMap.get(baseNum) ?? [])) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    if (eff.action.type !== 'SEQUENCE') continue;
    const steps = (eff.action as import('../types/effects').SequenceAction).steps;
    // 「任意コスト → そうした場合（`CONDITIONAL{IS_MY_TURN}` の慣例エンコード）→ 軽減」の3点セットだけを見る。
    const costStep = steps[0] as import('../types/effects').StubAction | undefined;
    const gateStep = steps[1] as import('../types/effects').ConditionalAction | undefined;
    if (costStep?.type !== 'STUB' || costStep.id !== 'OPTIONAL_COST') continue;
    const hd = costStep.handDiscard;
    if (!hd || hd.count === 'ALL') continue;
    if (gateStep?.type !== 'CONDITIONAL' || gateStep.condition?.type !== 'IS_MY_TURN') continue;
    const then = gateStep.then as import('../types/effects').GrowCostReductionAction;
    if (then?.type !== 'GROW_COST_REDUCTION' || !then.forSelfGrowOnly) continue;
    const reduction = growReductionEntries(then);
    if (reduction.length === 0) continue;
    const cls = hd.filter?.story ? `＜${hd.filter.story}＞の` : '';
    const kind = hd.filter?.cardType ?? 'カード';
    out.push({
      effectId: eff.effectId,
      handDiscard: { count: hd.count, filter: hd.filter },
      reduction,
      labelJa: `手札から${cls}${kind}を${hd.count}枚捨てる`,
    });
  }
  void cardMap;
  return out;
}

/** 手札のうち、この任意コストで捨てられるカードの index 一覧。 */
export function growPayCandidateHandIndices(
  state: PlayerState,
  option: GrowPayOption,
  cardMap: Map<string, CardData>,
): number[] {
  const baseNum = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  return state.hand
    .map((n, i) => ({ n, i }))
    .filter(({ n }) => matchesFilter(cardMap.get(n) ?? cardMap.get(baseNum(n)), option.handDiscard.filter))
    .map(({ i }) => i);
}

// ===== GRANT_LRIG_ABILITY 収集 =====

/**
 * フィールド上のシグニ・キーピースが持つ CONTINUOUS GRANT_LRIG_ABILITY 効果を収集し、
 * センタールリグが付与された CardEffect[] を返す。
 */
export function collectLrigGrantedEffects(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): CardEffect[] {
  const granted: CardEffect[] = [];

  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    if (stack && stack.length > 0) candidates.push(stack[stack.length - 1]);
  }
  candidates.push(...activeKeyAbilitySources(ownerState));

  for (const cardNum of candidates) {
    const effects = effectsMap.get(cardNum) ?? [];
    for (const effect of effects) {
      if (effect.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(effect.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cardNum)) continue;
      if (effect.action.type === 'GRANT_LRIG_ABILITY') {
        const gla = effect.action as GrantLrigAbilityAction;
        granted.push(...distinctGrants(granted, gla.abilities));
      }
    }
  }

  // GRANT_UNDER_LRIG_ACTIVATE_ABILITY / GRANT_UNDER_LRIG_AUTO_ABILITY:
  // センタールリグのスタック下カードの能力をトップルリグに付与する
  const lrigStack = ownerState.field.lrig;
  if (lrigStack.length >= 2) {
    const topLrigNum = lrigStack[lrigStack.length - 1];
    const underLrigs = lrigStack.slice(0, -1);
    for (const eff of (effectsMap.get(topLrigNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, topLrigNum)) continue;
      if (eff.action.type !== 'STUB') continue;
      const stub = eff.action as import('../types/effects').StubAction;
      if (stub.id === 'GRANT_UNDER_LRIG_ACTIVATE_ABILITY') {
        for (const un of underLrigs) {
          granted.push(...(effectsMap.get(un) ?? []).filter(e => e.effectType === 'ACTIVATED'));
        }
      }
      // 🆕2026-12-05＝`GRANT_UNDER_LRIG_AUTO_ABILITY`（下のルリグの【自】）はここでは返さない＝
      //   `triggerCollect.effsOf` が全タイミングで付け足す（`TrigCtx.underLrigAutoGrants`）。ここでも返すとアタック時に二重に誘発する。
    }
  }

  // GRANT_LRIG_TRASH_ACTIVATE_ABILITY:
  // ルリグトラッシュにある名前一致ルリグのACTIVATED能力をトップルリグに付与する
  const topLrig = lrigStack.at(-1);
  if (topLrig) {
    for (const eff of (effectsMap.get(topLrig) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, topLrig)) continue;
      if (eff.action.type !== 'STUB') continue;
      const stub2 = eff.action as import('../types/effects').StubAction;
      if (stub2.id === 'GRANT_LRIG_TRASH_ACTIVATE_ABILITY') {
        const topCard = cardMap.get(topLrig);
        const txt = topCard?.EffectText ?? '';
        const nameM = txt.match(/カード名に《([^》]+)》を含む/);
        const reqName = nameM?.[1];
        for (const trashNum of (ownerState.lrig_trash ?? [])) {
          const trashCard = cardMap.get(trashNum);
          if (!trashCard) continue;
          if (reqName && !(trashCard.CardName ?? '').includes(reqName)) continue;
          granted.push(...(effectsMap.get(trashNum) ?? []).filter(e => e.effectType === 'ACTIVATED'));
        }
      }
    }
  }

  return granted;
}

export function getEffectivePower(
  cardNum: string,
  powers: Map<string, number>,
  cardMap: Map<string, CardData>,
): number {
  if (powers.has(cardNum)) return powers.get(cardNum)!;
  const card = cardMap.get(cardNum);
  // Power「∞」はInfinity扱い（parseIntだとNaN→0になり∞シグニがパワー0として扱われてしまう）
  return card?.Power === '∞' ? Infinity : (parseInt(card?.Power ?? '', 10) || 0);
}

// ===== CONTINUOUS BLOCK_ACTION 計算 =====

export interface ContinuousBlockResult {
  forSelf: Set<string>;           // ownerState に対してブロックされるアクションID
  forOther: Set<string>;          // otherState に対してブロックされるアクションID
  cannotAttackSigni: Set<string>; // ownerState のフィールド上で攻撃不可のCardNum
  /**
   * 「〈コスト〉を**支払わないかぎり**アタックできない」＝**払えば通る**シグニ（CardNum → 《無》の枚数）。
   * ⚠`cannotAttackSigni`（無条件禁止）とは**別の集合**にする（§6.4 O-31）。同じ集合に入れると
   *   「払えば通る」が「絶対に通らない」に化ける＝過剰実行。判定と引き落としは
   *   `signiAttackBanCost`／`signiAttackBlockReason` の1本にまとめて合算する。
   */
  cannotAttackSigniUnlessPayColorless: Map<string, number>;
}

/**
 * `EffectAction` の木から `BLOCK_ACTION` を取り出す（`SEQUENCE` は再帰）。
 * `calcContinuousBlockedActions` の内部走査と、`effectExecutor` 側の**単発の宣言照会**
 * （`hasContinuousBlockOnOpponent`）で共有する。
 */
export function extractBlockActions(action: EffectAction): BlockActionAction[] {
  if (action.type === 'BLOCK_ACTION') return [action as BlockActionAction];
  if (action.type === 'SEQUENCE') {
    return (action as import('../types/effects').SequenceAction).steps.flatMap(s => extractBlockActions(s));
  }
  return [];
}

/**
 * フィールド上の CONTINUOUS BLOCK_ACTION 効果を収集する。
 * ownerState 視点：forSelf = 自分がブロックされるアクション、forOther = 相手がブロックされるアクション。
 */
/**
 * 「【常】：レベルが奇数の対戦相手のシグニは「【常】：アタックできない。」を**得る**」（`WXK03-028-E1`）で、いまその能力を得ている `state` のシグニ。
 * 🆕2026-12-22（§5.3 `O-605`）＝能力として得る＝失った後に得た分（宣言したシグニが場に出た時点）だけ残り、「新たに得られない」シグニは得ない。
 *   読み手＝アタックの封じ（`calcContinuousBlockedActions`）と、得ているキーワードの集計（「能力を持つ」・印）。
 */
export function collectOddLevelAttackBanned(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean, effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): Set<string> {
  const out = new Set<string>();
  const sources = fieldSigniStacks(otherState).flatMap(stack => {
    const top = stack?.at(-1);
    return top && (effectsMap.get(top) ?? []).some(eff => eff.effectType === 'CONTINUOUS'
      && eff.action.type === 'STUB' && eff.action.id === 'ODD_LEVEL_SIGNI_CANT_ATTACK'
      && checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, top)) ? [top] : [];
  });
  if (sources.length === 0) return out;
  if (isAllSigniAbilityGainBlocked(state, otherState, false, isOwnerTurn, cardMap, effectsMap)) return out;
  const protectedNums = new Set(collectAbilityGainProtectedSigni(state, otherState, cardMap, effectsMap, isOwnerTurn));
  const levels = buildLevelMods(state, otherState, effectsMap, cardMap);
  const lost = collectContinuousAbilitiesRemovedSigni(state, otherState, isOwnerTurn, effectsMap, cardMap, '常');
  const gainedAt = Math.max(...sources.map(n => enteredAt(otherState, n)));
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top || protectedNums.has(top)) continue;
    const level = levels.get(top) ?? parseInt(cardMap.get(top)?.Level ?? '', 10);
    if (Number.isNaN(level) || level % 2 !== 1) continue;
    if (grantSurvives(lossOfRemoved(lost, top), gainedAt)) out.add(top);
  }
  return out;
}

/**
 * 🆕2026-12-05（レガシーのレゾナ確認・`WX14-017-E2`）＝**能力を失った個体**（`abilities_removed`）には効果を返さない効果表。
 * 🔴旧＝`calcContinuousBlockedActions` の走査（シグニ・ルリグ・各種 STUB）がどれも能力喪失を見ておらず、
 *   能力を失ったシグニの封じ（「対戦相手はアーツを使用できない」「無色のシグニを場に出せない」…）が効き続けていた。
 */
export class AbilityAwareEffects extends Map<string, CardEffect[]> {
  private readonly base: Map<string, CardEffect[]>;
  private readonly lost: ReadonlySet<string>;
  constructor(base: Map<string, CardEffect[]>, lost: ReadonlySet<string>) { super(); this.base = base; this.lost = lost; }
  // 🆕2026-12-06（§5.8 `WX05-019`）＝失った後に得た能力は残す。
  override get(id: string): CardEffect[] | undefined { const b = this.base.get(id); return b && this.lost.has(id) ? survivingEffects(this.lost, id, b) : b; }
  override has(id: string): boolean { return this.base.has(id); }
}

export function calcContinuousBlockedActions(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMapIn: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  /**
   * `ATTACK_COUNT_BY_POWER`（「自身のパワー10000につき一度までしかアタックできない」）の**実効**パワー。
   * 省略すると印刷パワーへフォールバックする（§6.4 O-10・続き507）。
   * ⚠**呼び出し元で渡し忘れると回数が過少になる**＝`WX22-022` は印刷15000で「1回」に固定され、
   *   パワー＋5000 を受けても2回目が撃てない（＝同居する「ダウン状態でもアタックできる」が死ぬ）。
   */
  effectivePowers?: Map<string, number>,
): ContinuousBlockResult {
  // 🆕2026-12-06（§5.8 `WX05-019`）＝喪失の時点つき＝失った後に得た【常】の封じは効く。
  const lostAbilities: RemovedSet = new Set<string>();
  for (const st of [ownerState, otherState]) for (const n of st.abilities_removed ?? []) addLoss(lostAbilities, n, perCardLossOf(st, n)!);
  const effectsMap: Map<string, CardEffect[]> = lostAbilities.size > 0 ? new AbilityAwareEffects(effectsMapIn, lostAbilities) : effectsMapIn;
  const forSelf = new Set<string>();
  const forOther = new Set<string>();
  const cannotAttackSigni = new Set<string>();
  const cannotAttackSigniUnlessPayColorless = new Map<string, number>();

  function scanField(fieldOwner: PlayerState, fieldOther: PlayerState, isFieldOwnerTurn: boolean, isMe: boolean) {
    for (const stack of fieldSigniStacks(fieldOwner)) {
      if (!stack || stack.length === 0) continue;
      const topNum = stack[stack.length - 1];
      const effects = effectsMap.get(topNum) ?? [];
      for (const effect of effects) {
        if (effect.effectType !== 'CONTINUOUS') continue;
        // 🆕§5.3 `O-194`＝**`sourceCardNum` を渡す**（従来は未指定）。渡さないと `IS_SELF_*` /
        // `SAME_ZONE_HAS_*` / `THIS_CARD_HAS_UNDER` など**効果元自身を見る条件が常に false** に落ち、
        // その BLOCK_ACTION が恒久 no-op になる（＝過小実行）。⚠実測では live 母集団0（`WXEX2-11-E2` の
        // `LRIG_IS_DRIVE_STATE` はルリグ札で `scanLrigBlocks` 側を通る）なので**この時点の挙動差は0**。
        if (!checkActiveCondition(effect.activeCondition, fieldOwner, fieldOther, isFieldOwnerTurn, cardMap, topNum)) continue;
        for (const b of extractBlockActions(effect.action)) {
          // 「このシグニはアタックできない」＝自己アタック封じ。parser が2形（ATTACK_SIGNI_SELF(PLAYER) と
          // ATTACK(SIGNI,owner:self)）を出し、実データは後者だが従来ここで拾われず無効化されていた（続き106・
          // WX05-023/WX13-043/WXK05-047/WX17-034/PR-402）。両形を受けて能力保持シグニ自身をアタック不可にする。
          if ((b.actionId === 'ATTACK_SIGNI_SELF'
               || (b.actionId === 'ATTACK' && b.target.type === 'SIGNI' && b.target.owner === 'self')) && isMe) {
            cannotAttackSigni.add(topNum);
          } else if (b.target.owner === 'opponent') {
            // 🆕2026-12-14（`WXK09-037-E2`）＝「このシグニの【出】能力で宣言された色を持たず無色ではない、アーツとスペル」＝
            //   宣言色はこのシグニごと（`opp_declared_color_by_source`）＝`<actionId>:<色>` で渡す（未宣言なら封じない）。
            //   🔴旧＝封じる側の共通の `declared_color` を読んでいた（相手が自分の効果で宣言すると色が変わった）。
            const declaredOf = b.actionId === 'USE_ARTS_UNLESS_COLOR_DECLARED' || b.actionId === 'USE_SPELL_UNLESS_COLOR_DECLARED';
            const id = declaredOf
              ? (() => { const c = fieldOwner.opp_declared_color_by_source?.[topNum] ?? fieldOwner.opp_declared_color_by_source?.[topNum.split('#')[0]]; return c ? `${b.actionId}:${c}` : undefined; })()
              : b.actionId;
            if (!id) continue;
            // この効果が ME のフィールドカードなら相手(forOther)を、相手フィールドなら自分(forSelf)をブロック
            if (isMe) forOther.add(id);
            else forSelf.add(id);
          }
        }
      }
    }
  }

  scanField(ownerState, otherState, isOwnerTurn, true);
  scanField(otherState, ownerState, !isOwnerTurn, false);

  // センタールリグの CONTINUOUS BLOCK_ACTION を拾う。scanField はシグニゾーンしか見ないので、
  // ルリグ本体が課す制約はここで補完する。**self / opponent の両向きを見る**：
  //  - `self`     ＝ルリグが自分自身へ課す制約（「あなたのグロウフェイズをスキップする」= GROW など）
  //  - `opponent` ＝ルリグが**対戦相手へ**課す制約（「対戦相手は各ターンに一度しかアーツを使用できない」など）
  // 🔴**opponent 側は 2026-08-19 続き567 まで経路が無く恒久 no-op だった**（§3 (cxxxv)・`V-75`(C)-2 で発見）＝
  //   シグニなら scanField の `else` 分岐で拾えるのに、ルリグにはその対の分岐が無かった。live 母集団5枚
  //   （`WX04-005` DRAW_LIMIT_1／`WX05-011` USE_SPELL／`WX13-007` ARTS_LIMIT_1／`WXEX2-11`・`WD14-001` GUARD）。
  // ⚠向きは**カードの持ち主から見て**決める＝ME のルリグが `opponent` を指すなら forOther、相手のルリグなら forSelf。
  const scanLrigBlocks = (fieldOwner: PlayerState, fieldOther: PlayerState, isFieldOwnerTurn: boolean, isMe: boolean) => {
    if (centerLrigAbilitiesLost(fieldOwner)) return;
    const lrigTop = fieldOwner.field.lrig.at(-1);
    if (!lrigTop) return;
    for (const effect of (effectsMap.get(lrigTop) ?? [])) {
      if (effect.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(effect.activeCondition, fieldOwner, fieldOther, isFieldOwnerTurn, cardMap, lrigTop)) continue;
      for (const b of extractBlockActions(effect.action)) {
        if (b.target.owner === 'self') (isMe ? forSelf : forOther).add(b.actionId);
        else if (b.target.owner === 'opponent') (isMe ? forOther : forSelf).add(b.actionId);
      }
    }
  };
  scanLrigBlocks(ownerState, otherState, isOwnerTurn, true);
  scanLrigBlocks(otherState, ownerState, !isOwnerTurn, false);

  // ONE_ATTACK_PER_TURN: このシグニ自身にこの常在効果があり、すでにアタック済みならアタック不可
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasOneAtk = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'ONE_ATTACK_PER_TURN' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (hasOneAtk && (ownerState.attacked_signi_ids ?? []).includes(topNum)) {
      cannotAttackSigni.add(topNum);
    }
  }

  // ODD_LEVEL_SIGNI_CANT_ATTACK（`WXK03-028-E1`）
  for (const num of collectOddLevelAttackBanned(ownerState, otherState, isOwnerTurn, effectsMap, cardMap)) cannotAttackSigni.add(num);

  // BLOCK_FRONT_SIGNI_ATTACK: 相手フィールドにこの効果があれば、正面の自分のシグニはアタック不可
  for (let zi = 0; zi < otherState.field.signi.length; zi++) {
    const oppStack = otherState.field.signi[zi];
    if (!oppStack?.length) continue;
    const oppTop = oppStack[oppStack.length - 1];
    const hasEffect = (effectsMap.get(oppTop) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_FRONT_SIGNI_ATTACK' &&
      checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
    );
    if (!hasEffect) continue;
    // 🔴2026-12-27＝正面は `2 - ゾーン`（旧＝同じ番号＝左右のゾーンで反対側のシグニを止めていた・`WXDi-P16-047-E1`）。
    const myFrontTop = ownerState.field.signi[2 - zi]?.at(-1);
    if (!myFrontTop) continue;
    // 「《無》×Nを支払わないかぎり」形は**払えば通る**＝別の集合へ（§6.4 O-31）。
    // 枚数は parser が焼き込んだ `value` から読む（カード全文 regex を実行時に読まない）。
    const payFSA = (effectsMap.get(oppTop) ?? []).reduce((acc, eff) => {
      const act = eff.action as import('../types/effects').StubAction;
      if (eff.effectType !== 'CONTINUOUS' || act.type !== 'STUB' || act.id !== 'BLOCK_FRONT_SIGNI_ATTACK') return acc;
      return Math.max(acc, typeof act.value === 'number' ? act.value : 0);
    }, 0);
    if (payFSA > 0) {
      cannotAttackSigniUnlessPayColorless.set(myFrontTop,
        Math.max(cannotAttackSigniUnlessPayColorless.get(myFrontTop) ?? 0, payFSA));
    } else {
      cannotAttackSigni.add(myFrontTop);
    }
  }

  // BLOCK_OPP_ENCORE_AND_BET: 自フィールドにあれば相手のアンコール/ベットを封じる
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_ENCORE_AND_BET' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (hasBlock) { forOther.add('ENCORE'); forOther.add('BET'); }
  }
  // 相手フィールドにあれば自分のアンコール/ベットを封じる
  for (const stack of fieldSigniStacks(otherState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_ENCORE_AND_BET' &&
      checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
    );
    if (hasBlock) { forSelf.add('ENCORE'); forSelf.add('BET'); }
  }

  // BLOCK_OPP_DECK_TO_ENERGY: 自フィールドにあれば相手のデッキ→エナ効果を封じる
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_DECK_TO_ENERGY' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (hasBlock) forOther.add('DECK_TO_ENERGY');
  }
  for (const stack of fieldSigniStacks(otherState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_DECK_TO_ENERGY' &&
      checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
    );
    if (hasBlock) forSelf.add('DECK_TO_ENERGY');
  }

  // BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT: 自フィールドにあれば相手はシグニ効果でシグニを出せない
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (hasBlock) forOther.add('SIGNI_FIELD_PLACE_BY_EFFECT');
  }
  for (const stack of fieldSigniStacks(otherState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasBlock = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_OPP_SIGNI_FIELD_PLACE_BY_SIGNI_EFFECT' &&
      checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
    );
    if (hasBlock) forSelf.add('SIGNI_FIELD_PLACE_BY_EFFECT');
  }

  // ATTACK_COUNT_BY_POWER: 自シグニのパワー10000につき1回アタック制限
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const hasATK = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'ATTACK_COUNT_BY_POWER' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (!hasATK) continue;
    // ⚠原文は「**自身のパワー**10000につき」＝いまのパワー（修正込み）。印刷パワーで数えると
    //   バフを受けても回数が増えない（§6.4 O-10・続き507）。
    const power = effectivePowers?.get(topNum) ?? (parseInt(cardMap.get(topNum)?.Power ?? '0') || 0);
    const maxAttacks = Math.floor(power / 10000);
    const attackCount = (ownerState.attacked_signi_ids ?? []).filter(id => id === topNum).length;
    if (attackCount >= maxAttacks) cannotAttackSigni.add(topNum);
  }

  // BLOCK_ALL_OPP_ACTIVATE_ABILITY: 相手フィールドにありアクティブ条件(自ターン)が満たされていれば自分のUSE_ACTをブロック
  for (const stack of fieldSigniStacks(otherState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const has = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_ALL_OPP_ACTIVATE_ABILITY' &&
      checkActiveCondition(eff.activeCondition, otherState, ownerState, !isOwnerTurn, cardMap),
    );
    if (has) forSelf.add('USE_ACT');
  }

  // BLOCK_COLORLESS_PLAY: 自フィールドにあれば自分が無色シグニ/スペルをプレイ不可
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const has = (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_COLORLESS_PLAY' &&
      checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap),
    );
    if (has) forSelf.add('PLAY_COLORLESS');
  }

  // keyword_grants で付与された「アタックできない」のシグニをアタック不可に追加
  // ownerState（自分）と otherState（相手）の両方を確認する。
  // 相手が付与した「アタックできない」は相手側の keyword_grants に格納されるため。
  // 🔴2026-12-22（`O-604`）＝能力を失ったシグニは、得ていた「【常】：アタックできない。」も失う（公式FAQ WX11-038）。旧＝残っていた。
  //   能力ではない制限（「このターン、それはアタックできない」）は喪失の後も残る（`NON_ABILITY_STAMP`）。
  let removedCA: RemovedSet | undefined;
  for (const stack of fieldSigniStacks(ownerState)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    if ([ownerState, otherState].some(st => aliveGrantedKeywords(st, topNum, undefined).includes('アタックできない'))) {
      removedCA ??= collectContinuousAbilitiesRemovedSigni(ownerState, otherState, isOwnerTurn, effectsMapIn, cardMap);
      const lossCA = lossOfRemoved(removedCA, topNum);
      if ([ownerState, otherState].some(st => aliveGrantedKeywords(st, topNum, lossCA).includes('アタックできない'))) cannotAttackSigni.add(topNum);
    }
    // 場／ゾーンレベルのアタック禁止（§6.4 O-16）。**ゾーンに紐づく**ので、そのゾーンへ後から
    // 出たシグニも毎回ここで拾われる（per-signi 付与では表せない部分）。
    if (activeFieldGrantsForSigni(ownerState, otherState, topNum, cardMap)
      .some(grant => grant.kind === 'blockAction' && grant.actionId === 'ATTACK')) {
      cannotAttackSigni.add(topNum);
    }
  }

  // BLOCK_NON_WHITE_SPELL: どちらかのフィールドにあれば両者の白以外スペル使用を封じる
  const hasNonWhiteSpellBlock = [...ownerState.field.signi, ...otherState.field.signi].some(stack => {
    if (!stack?.length) return false;
    const topNum = stack[stack.length - 1];
    return (effectsMap.get(topNum) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'BLOCK_NON_WHITE_SPELL',
    );
  });
  if (hasNonWhiteSpellBlock) { forSelf.add('BLOCK_NON_WHITE_SPELL'); forOther.add('BLOCK_NON_WHITE_SPELL'); }

  return { forSelf, forOther, cannotAttackSigni, cannotAttackSigniUnlessPayColorless };
}

/**
 * BLOCK_LOW_COST_SPELL_BY_CHARM_COUNT: ownerState のフィールドに
 * 「対戦相手はコストの合計が【チャーム】数以下のスペルを使用できない」CONTINUOUS効果があれば
 * チャーム数（= ブロックされるコスト上限）を返す。0 なら制限なし。
 */
export function collectBlockLowCostSpellCount(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): number {
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig.at(-1)!);
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'BLOCK_LOW_COST_SPELL_BY_CHARM_COUNT') continue;
      const charmCount = (ownerState.field.signi_charms ?? []).filter(c => c !== null).length;
      if (charmCount > 0) return charmCount;
    }
  }
  void cardMap;
  return 0;
}

/**
 * LOSE_COLOR_ALL_ZONES: フィールドのシグニが「チームルリグ3体未満→全ゾーンで色喪失」条件を満たすか判定し、
 * 色を失うカードのCardNumセットを返す。
 * ownerState/otherState 両方のフィールドを走査して、それぞれのプレイヤー視点で返す。
 */
/**
 * 🆕**`LRIG_TEAM_COUNT` のチーム名照合（2026-09-14・§5.3 `O-344`）＝両評価器の唯一の式。**
 *
 * 🔴**2つの評価器が食い違っていた**＝`checkActiveCondition`（`effectEngine`）は
 *   `Team.split('・').includes(team)`、`evalCondition`（`execUtils`）は `Team.includes(team)` だった。
 *   ⇒ **チーム名そのものが `・` を含む2件**（`アンシエント・サプライズ` / `デウス・エクス・マキナ`）は
 *   前者で**必ず不一致**になり、条件が永久に成立しなかった。
 * 🔑**実測（2026-09-14）＝`Team` 列の値は9種すべて単一のチーム名**で、`・` 区切りのリストは1件も無い。
 *   それでも将来の複数所属に備えて「完全一致 **または** `・` 区切りの1要素」を許す。
 * ⚠`includes` には戻さない（`サプライズ` が `アンシエント・サプライズ` に当たる＝過剰）。
 */
export function lrigTeamMatches(rawTeam: string | undefined, team: string): boolean {
  const full = (rawTeam ?? '').replace(/･/g, '・').trim();
  if (!full || !team) return false;
  return full === team || full.split('・').includes(team);
}

export function collectColorlessOverrides(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap?: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn = true,
): { ownerColorless: string[]; otherColorless: string[] } {
  // 🆕🏁**§5.3 `O-344`（2026-09-14・第317バッチ）＝宣言も条件も JSON から読む。**
  // 🔴**旧実装は live JSON を1バイトも見ていなかった**＝
  //   ①宣言の検出が `txt.includes('すべての領域で色を失う')`（原文そのもの）
  //   ②条件が `/あなたの場に＜([^＞]+)＞のルリグが３体いない/` の原文 regex で、**「３体」が焼き込み**
  //   ⇒ regex が外れると `result.push(topNum)`＝**無条件で色を失う**（過剰実行）に倒れ、
  //     しかも `activeCondition` が live に無いので**逆翻訳にも条件が出ない**（原文照合が効かない）。
  // ⇒ 宣言は `STUB{LOSE_COLOR_ALL_ZONES}`、条件は `activeCondition`（`LRIG_TEAM_COUNT`）で読む。
  // ⚠**`effectsMap` が無い呼び出し（旧シグネチャ）では何も落とさない**＝
  //   「原文 regex へフォールバック」はしない（それをやると穴が残り続ける）。
  function getColorlessForPlayer(ps: PlayerState, opp: PlayerState, myTurn: boolean): string[] {
    const result: string[] = ps.energy_colorless_ability_loss_this_turn ? [...ps.energy] : [];
    // 🔴2026-12-23＝**別のカードになって無色になったエナ**（宣言された名前のカードが《サーバント　ＺＥＲＯ》になる＝`WXEX2-10`）。
    //   支払いは印刷のカード（番号）で色を引くので、ここで無色として渡さないと元の色で払えてしまう。
    for (const n of ps.energy) {
      const now = cardMap.get(n);
      if (now && now.CardNum !== n.split('#')[0] && !/[白赤青緑黒]/.test(now.Color ?? '')) result.push(n);
    }
    if (!effectsMap) return result;
    // 🔴🆕**「すべての領域で」はエナゾーンも走査する**（2026-09-14・§5.3 `O-344` 第317バッチ）。
    //   **旧実装は場のシグニだけを見ていた**が、`colorlessOverrides` の**唯一の消費地点は
    //   `costs.ts` のエナ色判定**（`isColorless`）＝**場のカード番号を返しても誰も使わない**。
    //   ⇒ 原文「このカードはすべての領域で色を失う」が**エナに1度も届いていなかった**（恒久 no-op）。
    //   実機 `V-217` で発覚（条件を直しても支払い可否が反転しなかった）。
    // ⚠**場も引き続き走査する**＝場のシグニ自身を無色として読む消費地点が将来増えても壊さない。
    const zones: string[] = [
      ...fieldSigniStacks(ps).flatMap(stack => (stack && stack.length > 0 ? [stack[stack.length - 1]] : [])),
      ...ps.energy,
    ];
    for (const cardNum of zones) {
      // ⚠**インスタンス id と素のカード番号の両方で引く**＝`effectsMap` は経路によって
      //   `InstanceMap`（インスタンス解決あり）だったり素の `Map`（カード番号キー）だったりする。
      //   片方だけだと「実機では効くのに golden では効かない」型の無言のズレになる。
      for (const eff of effectsMap.get(cardNum) ?? effectsMap.get(cardNum.split('#')[0]) ?? []) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'LOSE_COLOR_ALL_ZONES') continue;
        // ⚠条件の評価は**その宣言を持つプレイヤー視点**（相手側を数えるときは自他を入れ替える）。
        if (!checkActiveCondition(eff.activeCondition, ps, opp, myTurn, cardMap, cardNum)) continue;
        if (!result.includes(cardNum)) result.push(cardNum);
        break;
      }
    }
    return result;
  }
  return {
    ownerColorless: getColorlessForPlayer(ownerState, otherState, isOwnerTurn),
    otherColorless: getColorlessForPlayer(otherState, ownerState, !isOwnerTurn),
  };
}

/**
 * 英知CONTINUOUS STUB効果を収集する。英知=N条件を満たすシグニのSTUB IDリストを返す。
 * 主に SUPPRESS_LIFE_BURST_ON_CRASH, ADJACENT_ZONE_ATTACK などを BattleScreen で動的チェックするために使用。
 */
export function collectEichiStubEffects(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  const result: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!eff.activeCondition || eff.activeCondition.type !== 'EICHI_LEVEL_SUM') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, top)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB') result.push(act.id);
    }
  }
  return result;
}

/**
 * センタールリグへ実行時付与されたCONTINUOUSのドローフェイズ置換を適用する。
 * 🔴2026-12-14（`WXK03-001` の公式 FAQ）＝**「カードを2枚引く」は1枚引くことを2回行う**＝「1枚引く場合、代わりに2枚」は
 *   通常の2枚ドローにも1枚ずつ効く（2枚→4枚・カタルシスを2回なら8枚）。旧＝「通常2枚のターンには影響しない」としていた。
 *   ⚠1枚以外の置換（`fromCount` が2以上）は枚数の一致で読む（いまは live に無い）。
 */
export function applyLrigDrawPhaseReplacement(state: PlayerState, drawCount: number): number {
  let result = drawCount;
  const apply = (fromCount: number, toCount: number) => {
    if (fromCount === 1) result = result * toCount;
    else if (result === fromCount) result = toCount;
  };
  // 「あなたが次のあなたのドローフェイズにカードを N 枚引く場合、代わりに M 枚引く」（`WXK01-002-E2`）＝
  // 付与された【常】能力ではなく**自己予約**の形（§6.4 O-3 続き492）。読みはこの1関数に集約する。
  const reserved = state.draw_phase_replacement;
  if (reserved) apply(reserved.fromCount, reserved.toCount);
  for (const eff of lrigStoreEffects(state)) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'DRAW_PHASE_REPLACEMENT') continue;
    const rep = eff.action as import('../types/effects').DrawPhaseReplacementAction;
    apply(rep.fromCount, rep.toCount);
  }
  return result;
}

/**
 * CONTINUOUS `BLOCK_ACTION{DRAW_LIMIT_<n>}` が課すドローフェイズの上限枚数（無ければ `undefined`）。
 *
 * 🔴**2026-08-19 続き567 まで消費地点が無く恒久 no-op だった**（§3 (cxxxv) と同じクラス＝
 * parser は `DRAW_LIMIT_1` を生成するのに engine/UI の誰も読んでいなかった）。live 母集団は
 * `WX04-005-E2`（「すべてのプレイヤーはドローフェイズにカードを１枚しか引くことができない」＝
 * self と opponent の2本を SEQUENCE で出す）だけ。
 *
 * ⚠**人間と CPU の両方のドロー地点で使う**（片方だけだと「CPU だけ2枚引く」非対称になる）。
 */
export function drawPhaseLimitFromBlocked(blocked: Set<string> | undefined): number | undefined {
  if (!blocked) return undefined;
  let limit: number | undefined;
  for (const id of blocked) {
    const m = /^DRAW_LIMIT_(\d+)$/.exec(id);
    if (!m) continue;
    const n = parseInt(m[1], 10);
    if (!Number.isNaN(n)) limit = limit === undefined ? n : Math.min(limit, n);
  }
  return limit;
}

/**
 * LIMIT_OPP_DRAW_COUNT (CONTINUOUS): 相手がドローフェイズに引けるカードを合計1枚に制限。
 * センタールリグレベル≥3などの条件付きCONT効果を動的検査して返す。
 */
export function collectDrawLimits(
  opponentState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  isMyTurn: boolean,
  myState?: PlayerState,
): number | undefined {
  // opponentState のフィールドシグニ・ルリグを走査してCONT LIMIT_OPP_DRAW_COUNT を検出
  // 🆕2026-12-12＝「**すべてのプレイヤー**は…」（`allPlayers`・`WXK06-004-E3`）は引く側の自分の場の宣言も読む。
  //   🔴旧＝相手の場しか見ず、持ち主は自分のドローフェイズに2枚引けた。⚠条件の評価は宣言の持ち主の視点
  //   （ドローフェイズは引く側のターン＝相手の宣言なら持ち主のターンではない）。
  const sideCands = (st: PlayerState): string[] => [
    ...fieldSigniStacks(st).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    ...st.field.lrig.slice(-1),
    ...activeKeyAbilitySources(st),
  ];
  const sides: { owner: PlayerState; other: PlayerState; ownerTurn: boolean; own: boolean }[] = [
    { owner: opponentState, other: myState ?? opponentState, ownerTurn: !isMyTurn, own: false },
    ...(myState ? [{ owner: myState, other: opponentState, ownerTurn: isMyTurn, own: true }] : []),
  ];
  for (const side of sides) {
    for (const cn of sideCands(side.owner)) {
      for (const eff of effectsMap.get(cn) ?? []) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || (act.id !== 'LIMIT_OPP_DRAW_COUNT' && act.id !== 'OPP_DRAW_LIMIT_PER_TURN')) continue;
        if (side.own && !act.allPlayers) continue;
        // activeCondition チェック (レベル≥3 等)
        if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, side.owner, side.other, side.ownerTurn, cardMap, cn)) continue;
        // 引けるカード上限＝payload（`drawLimit`）。無い宣言（`OPP_DRAW_LIMIT_PER_TURN`）は原文どおり1枚。
        return typeof act.drawLimit === 'number' ? act.drawLimit : 1;
      }
    }
  }
  return undefined;
}

/**
 * PREVENT_ZONE_MOVE_BY_OPP: フィールドのシグニがCONTINUOUS保護効果を持つ場合、
 * 保護されているゾーン（'hand' | 'energy'）を動的に返す。
 * state のフィールド上シグニとキーピースを走査する。
 */
function moveImmunityRuleApplies(
  rule: import('../types/effects').OppMoveImmunityRule,
  currentPhase?: TurnPhase,
  destination?: import('../types/effects').OppMoveDestination,
): boolean {
  if (rule.exceptPhases?.length) {
    if (!currentPhase || rule.exceptPhases.includes(currentPhase)) return false;
  }
  return !destination || !rule.destinations?.length || rule.destinations.includes(destination);
}

/** §5.3 O-341: 移動先・位相を潰さずに【常】宣言と期間つき予約を集める。 */
export function collectProtectedZoneRules(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  currentPhase?: TurnPhase,
): import('../types/effects').OppMoveImmunityRule[] {
  const result: import('../types/effects').OppMoveImmunityRule[] = [];
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  candidates.push(...activeKeyAbilitySources(state));
  // ルリグフィールドも対象（WXEX2-22等のルリグ常時効果）
  if (state.field.lrig.length) candidates.push(state.field.lrig[state.field.lrig.length - 1]);
  for (const cn of candidates) {
    const effs = effectsMap.get(cn) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      if (act.id === 'PREVENT_ZONE_MOVE_BY_OPP') {
        // §6.4 O-20: カード全文だと**別能力**の保護ゾーンまで拾う
        // （`WXK10-083-E1` はエナ限定なのに E2 の「手札」を拾って手札まで保護していた）。
        // ここは ctx を持たない走査側なので、効果ごとにその効果を生んだブロックだけを読む。
        let rule = act.zoneMoveImmunity;
        if (!rule) {
          const card = cardMap.get(cn);
          const txt = card ? abilityBlockTextOf(card, eff.effectId) : '';
          const zones: import('../types/effects').OppMoveImmunityZone[] = [];
          if (txt.includes('エナゾーン') && txt.includes('トラッシュに移動しない')) zones.push('energy');
          if (txt.includes('手札') && txt.includes('トラッシュに移動しない')) zones.push('hand');
          // 旧 payload 無し宣言は、従来どおり全方向・全位相として扱う。
          rule = { zones };
        }
        if (rule.zones.length && moveImmunityRuleApplies(rule, currentPhase)) result.push(rule);
      }
      // PREVENT_NON_FIELD_MOVE_BY_OPP: 「場以外のあなたの領域」＝手札・エナ・デッキ・トラッシュ・ライフ。
      // 🔴**2026-09-07 まで hand/energy の2つしか足しておらず、デッキ・トラッシュ・ライフは
      //   まったく保護されていなかった**（意味照合 段2・`WXK10-004-E1` と同じ穴）。
      // ⚠クラッシュの扱いは**payload**（`zoneMoveImmunity.excludeCrash`）で持つ＝原文 regex を engine で読まない
      //   （`census:enginetext` A群を増やさない）。payload が無い旧 live は安全側＝クラッシュも止める。
      if (act.id === 'PREVENT_NON_FIELD_MOVE_BY_OPP') {
        const rule = act.zoneMoveImmunity ?? { zones: ['hand', 'energy', 'deck', 'trash', 'life'] };
        if (moveImmunityRuleApplies(rule, currentPhase)) result.push(rule);
      }
    }
  }
  // 期間つき予約（`ZONE_MOVE_IMMUNITY`＝アーツ/【出】で張るぶん）も同じ集合に合流させる。
  for (const entry of state.opp_move_immunity ?? []) {
    if (entry.turnsRemaining > 0 && moveImmunityRuleApplies(entry, currentPhase)) result.push(entry);
  }
  return result;
}

export function collectProtectedZones(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  currentPhase?: TurnPhase,
  destination?: import('../types/effects').OppMoveDestination,
): import('../types/effects').OppMoveImmunityZone[] {
  const result = new Set<import('../types/effects').OppMoveImmunityZone>();
  for (const rule of collectProtectedZoneRules(state, cardMap, effectsMap, currentPhase)) {
    if (!moveImmunityRuleApplies(rule, currentPhase, destination)) continue;
    for (const zone of rule.zones) result.add(zone);
  }
  return [...result];
}

/**
 * 期間つき「対戦相手の効果によって〈ゾーン〉のカードは移動しない」（`opp_move_immunity`）の
 * **いま有効なゾーン**（§6.4 O-3 続き493）。
 *
 * 🔑**`ExecCtx.otherProtectedZones` が未設定の経路でも効くように、state だけで読めるようにする**＝
 * 消費側は「ctx 側の集合 ∪ この関数」で判定する（ctx を組み立てない経路が実在するため）。
 */
export function activeOppMoveImmunityZones(
  state: PlayerState,
  currentPhase?: TurnPhase,
  destination?: import('../types/effects').OppMoveDestination,
): import('../types/effects').OppMoveImmunityZone[] {
  const out = new Set<import('../types/effects').OppMoveImmunityZone>();
  for (const entry of state.opp_move_immunity ?? []) {
    if (entry.turnsRemaining <= 0) continue;
    if (!moveImmunityRuleApplies(entry, currentPhase, destination)) continue;
    for (const z of entry.zones) out.add(z);
  }
  return [...out];
}

/**
 * 🆕**効果によるライフクロスのクラッシュまで止まるか**（2026-09-07・意味照合 段2）。
 * 「**クラッシュ以外の**対戦相手の効果によって」（`WXEX2-22-E1`）＝`excludeCrash` が立つ札は素通しする。
 * ⚠**ダメージによるクラッシュはここを通らない**（`execLifeCrash` は効果経路だけ）＝ルール処理は常に通る。
 */
export function oppMoveImmunityBlocksCrash(state: PlayerState): boolean {
  for (const entry of state.opp_move_immunity ?? []) {
    if (entry.turnsRemaining <= 0) continue;
    if (entry.excludeCrash) continue;
    if (entry.zones.includes('life')) return true;
  }
  return false;
}

/**
 * 🆕**「あなたは対戦相手の効果によってダメージを受けない」の唯一の判定点**
 * （§5.3 `O-295` 第259バッチ・2026-09-11）。
 *
 * 🔴**旧実装は `PlayerState.prevent_lrig_damage` を立てていた**（`execStubPart2.ts`）が、これは
 *   **軸も回数も違った**＝①消費地点は `BattleScreen` の**ルリグアタックのダメージ**
 *   （`src/screens/BattleScreen.tsx`）で、**ルリグアタックは「効果」ではない**（過剰実行）
 *   ②その分岐が消費時に `undefined` へ戻すので**1回で終わる**のに、原文は【常】＝回数無制限（過小実行）。
 *
 * 🔑**正しい funnel は `execLifeCrash`**＝engine の「**効果による**ライフクロスのクラッシュ」経路で、
 *   ルール処理（アタックのダメージ）は BattleScreen 側を通るのでここには落ちてこない
 *   （すぐ上の `oppMoveImmunityBlocksCrash` と同じ切り分け）。
 *
 * ⚠🔴**印刷能力だけを走査すると付与された【常】が恒久 no-op になる**
 *   （`SPDi44-04-E2-GRANT` / `WX25-P1-026-E2-GRANT` は `GRANT_LRIG_ABILITY` 由来で
 *   **`effectsMap` に載らない**）＝`lrigDamageShield.ts` の `shieldCandidates` と同じ対で書く。
 */
export function isEffectDamagePreventedByOpp(args: {
  /** ダメージ（＝効果によるライフクラッシュ）を受ける側。 */
  defender: PlayerState;
  /** 効果のコントローラー。`activeCondition` の相手視点に使う。 */
  attacker: PlayerState;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, import('../types/effects').CardEffect[]>;
  /** 防御側が現在のターンプレイヤーかどうか（`activeCondition` 用）。 */
  isDefenderTurn?: boolean;
  /**
   * 🆕2026-12-21（RULES `R-71`・公式FAQ `WXK03-011`／`SPK01-13`）＝**ダメージではないクラッシュ**（「ライフクロスをクラッシュする」）＝
   * 「ダメージを受けない」では止まらない。止めるのは「ライフクロスは他の領域に移動しない」も書く宣言だけ。
   */
  crashOnly?: boolean;
}): boolean {
  const { defender, attacker, cardMap, effectsMap, isDefenderTurn } = args;
  const printed: string[] = [
    ...fieldSigniStacks(defender).flatMap(stack => (stack?.at(-1) ? [stack.at(-1)!] : [])),
    ...(defender.field.lrig.at(-1) ? [defender.field.lrig.at(-1)!] : []),
    ...(defender.field.assist_lrig_l?.at(-1) ? [defender.field.assist_lrig_l.at(-1)!] : []),
    ...(defender.field.assist_lrig_r?.at(-1) ? [defender.field.assist_lrig_r.at(-1)!] : []),
    ...activeKeyAbilitySources(defender),
  ];
  const candidates: Array<[string, import('../types/effects').CardEffect]> = [];
  for (const num of printed) {
    for (const eff of (effectsMap.get(num) ?? effectsMap.get(num.split('#')[0]) ?? [])) candidates.push([num, eff]);
  }
  const lrigTop = defender.field.lrig.at(-1) ?? '';
  for (const eff of lrigStoreEffects(defender)) candidates.push([lrigTop, eff]);
  for (const eff of defender.game_granted_effects ?? []) candidates.push([lrigTop, eff]);

  for (const [num, eff] of candidates) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB') continue;
    if (act.id !== 'PREVENT_DAMAGE_AND_LIFE_MOVE_BY_OPP' && (args.crashOnly || act.id !== 'PREVENT_DAMAGE_FROM_OPP_EFFECTS')) continue;
    if (!checkActiveCondition(eff.activeCondition, defender, attacker, isDefenderTurn ?? false, cardMap, num)) continue;
    return true;
  }
  return false;
}

/**
 * ATTACK_PHASE_LEVEL_OVERRIDE: 【英知】条件の判定でだけレベルを読み替えるシグニを収集する。
 * CardNum → **取りうるレベル群**（`number[]`）を返す。
 *
 * ⚠ 原文は「このシグニのレベルは１～９であるとして扱う」＝**そのどれでもよい**（合計は集合になる）。
 *   旧実装は範囲の**最大値1つ**へ潰しており、`WX21-029` 自身の【出】英知＝８が
 *   （単独設置時の合計が常に9になるため）**永久に成立しない**状態だった。
 * ⚠ 位相（アタックフェイズ限定かどうか）も原文から読む＝「アタックフェイズの間」を書いていない
 *   `WX20-044-CB` は常時有効。呼び出し側は位相を渡すだけでよい。
 */
export function collectAttackPhaseLevelOverrides(
  state: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  turnPhase?: string,
): Record<string, number[]> {
  const overrides: Record<string, number[]> = {};
  const toHW = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const inAttackPhase = ['ATTACK_ARTS', 'ATTACK_ARTS_OP', 'ATTACK_SIGNI', 'ATTACK_LRIG'].includes(turnPhase ?? '');
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of effectsMap.get(top) ?? []) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'ATTACK_PHASE_LEVEL_OVERRIDE') continue;
      const txt = (cardMap.get(top)?.EffectText ?? '') + ' ' + (cardMap.get(top)?.BurstText ?? '');
      // 「アタックフェイズの間」を明記している札はその位相でだけ有効
      if (/アタックフェイズの間/.test(txt) && !inAttackPhase) continue;
      // 形1: 「レベルはN～Mであるとして扱う」＝N..M のどれでも
      const range = txt.match(/レベルは([０-９\d]+)～([０-９\d]+)であるとして扱う/);
      if (range) {
        const lo = parseInt(toHW(range[1])), hi = parseInt(toHW(range[2]));
        if (!isNaN(lo) && !isNaN(hi) && hi >= lo) {
          overrides[top] = Array.from({ length: hi - lo + 1 }, (_v, i) => lo + i);
        }
        continue;
      }
      // 形2: 「レベルはAでありBでありCであるとして扱う」＝列挙（WX20-044-CB）
      const enumM = txt.match(/レベルは((?:[０-９\d]+であり)+[０-９\d]+)であるとして扱う/);
      if (enumM) {
        const vals = [...enumM[1].matchAll(/[０-９\d]+/g)].map(x => parseInt(toHW(x[0]))).filter(n => !isNaN(n));
        if (vals.length > 0) overrides[top] = [...new Set(vals)];
      }
    }
  }
  return overrides;
}

/**
 * ENERGY_COLOR_SUBSTITUTE: フィールドのキーピース等がCONTINUOUSで色代替を持つ場合、
 * その代替ルール { from: string[], to: string }[] を動的に返す。
 */
export function collectEnergyColorSubs(
  state: PlayerState,
  _cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { from: string[]; to: string }[] {
  const result: { from: string[]; to: string }[] = [];
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  candidates.push(...activeKeyAbilitySources(state));
  if (state.field.lrig.length > 0) candidates.push(state.field.lrig.at(-1)!);
  for (const cn of candidates) {
    const effs = effectsMap.get(cn) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      if (act.id === 'ENERGY_COLOR_SUBSTITUTE_赤_OR_青_TO_白') {
        result.push({ from: ['赤', '青'], to: '白' });
      }
    }
  }
  return result;
}

/**
 * エナ代替トラッシュ系CONTINUOUS効果（ENERGY_*_TRASH_*）を収集する。
 * - ENERGY_COLOR_SUBSTITUTE_TRASH: ルリグ効果→黒エナ→任意色ワイルド
 * - ENERGY_SUBSTITUTE_TRASH_SIGNI: エナゾーンの当該シグニ→センタールリグ色
 * - ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI: フィールドシグニ効果→美巧エナ→白
 * - ENERGY_SUBSTITUTE_TRASH_KEY: キーピース→エナ2枚任意色代替
 */
export function collectEnergyTrashSubstituteInfo(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): {
  wildcardInstIds: Set<string>;          // 任意色として使えるエナinstId
  colorOverrideMap: Map<string, string>; // 特定色として使えるエナinstId→色
  keySubInstId: string | null;           // キーピースinstId（エナ2任意色）
} {
  const wildcardInstIds = new Set<string>();
  const colorOverrideMap = new Map<string, string>();
  let keySubInstId: string | null = null;

  function baseNum(id: string): string {
    const h = id.indexOf('#');
    return h > 0 ? id.slice(0, h) : id;
  }

  // センタールリグのCONTINUOUS効果チェック（ENERGY_COLOR_SUBSTITUTE_TRASH）
  let hasColorSubTrash = false;
  let centerLrigColor = '';
  const centerLrigInstId = state.field.lrig.at(-1);
  if (centerLrigInstId) {
    const lrigCard = cardMap.get(centerLrigInstId) ?? cardMap.get(baseNum(centerLrigInstId));
    centerLrigColor = lrigCard?.Color ?? '';
    const effs = effectsMap.get(centerLrigInstId) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ENERGY_COLOR_SUBSTITUTE_TRASH') {
        hasColorSubTrash = true;
      }
    }
  }

  // 🔴2026-12-23＝《黒鍵の巫女　タマヨリヒメ》（WXK07-005）は**キー**＝センタールリグだけを見ていて一度も効いていなかった。
  if (activeKeyAbilitySources(state).some(k => (effectsMap.get(k) ?? []).some(e => e.effectType === 'CONTINUOUS'
    && e.action.type === 'STUB' && (e.action as import('../types/effects').StubAction).id === 'ENERGY_COLOR_SUBSTITUTE_TRASH'))) hasColorSubTrash = true;

  // フィールドシグニのCONTINUOUS効果チェック（ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI）
  let hasWhiteSubTrashSigni = false;
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    const effs = effectsMap.get(top) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI') {
        hasWhiteSubTrashSigni = true;
      }
    }
  }

  // キーピースのCONTINUOUS効果チェック（ENERGY_SUBSTITUTE_TRASH_KEY）
  for (const keyPiece of activeKeyAbilitySources(state)) {
    const effs = effectsMap.get(keyPiece) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ENERGY_SUBSTITUTE_TRASH_KEY') {
        keySubInstId = keyPiece;
        break;
      }
    }
    if (keySubInstId) break;
  }

  // エナゾーンの各カードを判定
  for (const instId of state.energy) {
    const bn = baseNum(instId);
    const card = cardMap.get(instId) ?? cardMap.get(bn);
    if (!card) continue;

    // ENERGY_COLOR_SUBSTITUTE_TRASH: 黒エナ→ワイルド
    if (hasColorSubTrash && (card.Color ?? '').includes('黒')) {
      wildcardInstIds.add(instId);
      continue;
    }

    // ENERGY_SUBSTITUTE_TRASH_SIGNI: このシグニ自身がエナにある→センタールリグ色
    const selfEffs = effectsMap.get(instId) ?? [];
    const hasSelfEffect = selfEffs.some(eff =>
      eff.effectType === 'CONTINUOUS' &&
      (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
      (eff.action as import('../types/effects').StubAction).id === 'ENERGY_SUBSTITUTE_TRASH_SIGNI',
    );
    if (hasSelfEffect && centerLrigColor) {
      colorOverrideMap.set(instId, centerLrigColor);
      continue;
    }

    // COST_SUBSTITUTE（substituteCost.banish_self）: 「あなたが《X》を支払う際、代わりにあなたのエナゾーンから
    // このシグニをトラッシュに置いてもよい」＝エナゾーンにあるこのカード1枚が色Xとして支払える、と等価。
    // （エナコストの支払い自体がエナゾーンからのトラッシュなので、色オーバーライドで完全に表現できる）
    // count>1（1枚で複数コストを賄う）は色オーバーライドでは表せないため対象外にする。
    const costSubEff = selfEffs.find(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      const act = eff.action as import('../types/effects').CostSubstituteAction;
      return act.type === 'COST_SUBSTITUTE' && !!(act.substituteCost as { banish_self?: boolean })?.banish_self;
    });
    if (costSubEff) {
      const origCS = (costSubEff.action as import('../types/effects').CostSubstituteAction).originalCost ?? [];
      if (origCS.length === 1 && (origCS[0].count ?? 1) <= 1 && origCS[0].color) {
        colorOverrideMap.set(instId, origCS[0].color);
        continue;
      }
    }

    // ENERGY_SUBSTITUTE_WHITE_TRASH_SIGNI: 美巧シグニ→白
    if (hasWhiteSubTrashSigni && isSigniCard(card) && (card.CardClass ?? '').includes('美巧')) {
      colorOverrideMap.set(instId, '白');
    }
  }

  // ENERGY_NON_COLORLESS_ALL_COLORS: 自フィールドシグニにこのSTUBが有効なら非無色エナをワイルド化
  // 🆕2026-12-05（レガシーのレゾナ確認・`WX14-017-E1`）＝チアゾーンのシグニも見る（`fieldSigniStacks`）・**能力を失った**ユグドラは効かない。
  const hasNonColorlessAllColors = [...fieldSigniStacks(state), ...keySlotCardNums(state).map(k => [k])]   // 🔴2026-12-12＝増設枠のキーも
    .some(stack => {
      const top = Array.isArray(stack) ? stack.at(-1) : stack;
      if (!top) return false;
      return survivingEffects(perCardRemoved(state), top, effectsMap.get(top) ?? effectsMap.get(baseNum(top)) ?? []).some(eff =>
        eff.effectType === 'CONTINUOUS' &&
        (eff.action as import('../types/effects').StubAction).type === 'STUB' &&
        (eff.action as import('../types/effects').StubAction).id === 'ENERGY_NON_COLORLESS_ALL_COLORS',
      );
    });
  if (hasNonColorlessAllColors) {
    for (const instId of state.energy) {
      const bn = baseNum(instId);
      const c = cardMap.get(instId) ?? cardMap.get(bn);
      if (c && (c.Color ?? '無') !== '無') wildcardInstIds.add(instId);
    }
  }

  return { wildcardInstIds, colorOverrideMap, keySubInstId };
}

/**
 * FORCE_TARGET_SELF: フィールドのシグニが「相手ターンに可能ならば自分を対象にさせる」CONTINUOUS効果を持つ場合、
 * そのシグニのCardNumセットを返す（相手ターン中にアクティブなもの）。
 * isOwnerTurn = state（カード所有者）のターンかどうか。呼び出し元は !executor_isOwnerTurn を渡す。
 */
export function collectForcedTargets(
  state: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
  effectSourceCardType?: string,
): string[] {
  const result: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    if (!stack || stack.length === 0) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'FORCE_TARGET_SELF') {
        if (act.forceTargetSourceCardTypes
            && (!effectSourceCardType || !act.forceTargetSourceCardTypes.includes(effectSourceCardType as import('../types/effects').CardTypeFilter))) continue;
        result.push(topNum);
        break;
      }
    }
  }
  return result;
}

/**
 * OPP_GUARD_COST_COLORLESS: 自分のフィールド（ルリグ含む）に
 * 「対戦相手は追加で《無》を支払わないかぎりガードができない」CONTINUOUS効果が
 * アクティブな追加《無》の合計枚数を返す。STUB の count 省略時は従来どおり1枚。
 */
export function collectOppGuardExtraColorlessCost(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): number {
  const guardCostInAction = (action: import('../types/effects').EffectAction): number => {
    if (action.type === 'STUB') {
      return action.id === 'OPP_GUARD_COST_COLORLESS' || action.id === 'GUARD_EXTRA_COST_BY_OPP'
        ? (action.count ?? 1)
        : 0;
    }
    if (action.type === 'SEQUENCE') return action.steps.reduce((sum, step) => sum + guardCostInAction(step), 0);
    return 0;
  };
  // シグニゾーン走査
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  // ルリグゾーン（センタールリグ）
  if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig.at(-1)!);

  let total = 0;
  for (const cn of candidates) {
    // 🆕**§5.3 `O-465`（2026-09-16）＝付与ストア（`granted_effects`）も走査軸に入れる。**
    //   🔴これが無いと、「あなたのルリグ１体を対象とし、それは『【常】対戦相手は追加で
    //     《無》を支払わないかぎり【ガード】ができない。』を得る」を**対象指定つきで付与すると
    //     ガード税が一切効かなくなる**（`lrig_granted_auto_effects`＝プレイヤー単位のストアしか見ていなかった）。
    const effs = [
      ...(effectsMap.get(cn) ?? []),
      ...grantedEffectsOf(ownerState, cn),   // 🆕2026-10-24＝付与ぶんは `grantedEffectsOf` で読む（「能力を失う」「効果で得た能力を失う」を反映する唯一の入口）
    ];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const count = guardCostInAction(eff.action);
      if (count === 0) continue;
      // activeConditionがある場合はチェック
      if (eff.activeCondition) {
        if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cn)) continue;
      } else {
        // activeConditionなし = テキスト解析で条件チェック
        const card = cardMap.get(cn);
        const txt = card?.EffectText ?? '';
        // 「レベル３の覚醒状態のシグニがあるかぎり」
        if (txt.includes('覚醒状態のシグニがあるかぎり')) {
          const lv3AwakNum = txt.match(/レベル([１-９\d]+)の覚醒状態/)?.[1];
          const lv3 = lv3AwakNum ? parseInt(lv3AwakNum.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))) : 3;
          const hasAwakened = fieldSigniStacks(ownerState).some(stack => {
            const top = stack?.at(-1);
            if (!top) return false;
            if (!(ownerState.awakened_signi ?? []).includes(top)) return false;
            return (cardMap.get(top)?.Level ?? 0) === lv3;
          });
          if (!hasAwakened) continue;
        }
        // 「すべてのシグニが《ディソナアイコン》」などの未パース条件はスキップ（不確か）
        else if (txt.includes('すべてのシグニが《ディソナアイコン》')) {
          continue; // 複雑条件のため安全のためスキップ
        }
      }
      total += count;
    }
  }
  for (const eff of lrigStoreEffects(ownerState)) {
    if (eff.effectType === 'CONTINUOUS') total += guardCostInAction(eff.action);
  }
  // AUTO/ACTIVATED の実行で設定された「このターン」の追加コスト。
  total += ownerState.opp_guard_extra_colorless_this_turn ?? 0;
  // game_opp_guard_extra_colorless: GAIN_ABILITY_THIS_GAME で付与された永続コスト（WX25-P2-001）
  if (ownerState.game_opp_guard_extra_colorless) total += 1;
  return total;
}

/**
 * OPP_ENERGY_COLOR_CONDITION_TRASH: `restrictOwnerState` の場に
 * 「対戦相手のエナゾーンに**この能力で宣言された色を持たず無色ではない**カードが置かれる場合、
 * 代わりにトラッシュに置かれる」CONTINUOUS 効果があれば、その**宣言された色**を返す。
 *
 * 🔴**2026-09-03（§5.3 `O-60` 第41バッチ）にカード全文 regex を撤去した。**
 *   旧実装は効果元カードの `EffectText`＋`BurstText` に `/(赤|青|緑|白|黒)/` を当てて色を決めていたが、
 *   原文（`WXK09-037`）は「**対戦相手が宣言した色**」であって**カードに色名は1文字も書かれていない**＝
 *   常に `null`＝**この【常】は丸ごと無効**だった（同じカードの別の能力に色名があれば逆に嘘の色で効く形）。
 * ⇒ 宣言の結果が入る `PlayerState.declared_color`（`OPP_DECLARE_COLOR` が刻む）から読む。
 * ⚠**宣言前は `null`**＝制限を張らない（fail-closed。旧挙動も無効だったので退化しない）。
 * ⚠**無色のカードは対象外**（原文「無色ではない」）＝判定は呼び出し側（`Color` が空／「無」のカードは通す）。
 */
export function collectOppEnergyColorRestriction(
  restrictOwnerState: PlayerState,
  _chargingPlayerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): string | null {
  return collectOppEnergyColorRestrictions(restrictOwnerState, effectsMap)[0] ?? null;
}

/**
 * 🆕2026-12-14（§5.8 キーフォーマットの残り・`WXK09-037-E3`）＝**効果元ごとの宣言色**を全部返す。
 * 🔴旧＝相手の state の共通の `declared_color` を読んでいた＝①相手が**自分の効果で**色を宣言すると上書きされた
 *   （`DECLARE_COLOR` ほか3経路が同じ欄へ書く）②原文「**このシグニの【出】能力で**宣言された色」なのに、
 *   別の効果の宣言でも効いた。⇒ 宣言はこのシグニの持ち主の `opp_declared_color_by_source`（効果元のカードごと）へ書く。
 * ⚠**能力を失ったシグニ・【常】の条件**は見る（`AbilityAwareEffects` を通した effectsMap を渡すのは呼び手）。
 * ⚠2体いれば2色＝**どちらの制限も**掛かる（宣言色を両方持つか無色でなければトラッシュ）。
 */
export function collectOppEnergyColorRestrictions(
  restrictOwnerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): string[] {
  const byStack = restrictOwnerState.opp_declared_color_by_source ?? {};
  const colors: string[] = [];
  for (const stack of fieldSigniStacks(restrictOwnerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    const declared = byStack[top] ?? byStack[top.split('#')[0]];
    if (!declared) continue;
    if ((restrictOwnerState.abilities_removed ?? []).some(n => n === top || n === top.split('#')[0])) continue;
    for (const eff of effectsMap.get(top) ?? effectsMap.get(top.split('#')[0]) ?? []) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'OPP_ENERGY_COLOR_CONDITION_TRASH') { colors.push(declared); break; }
    }
  }
  return colors;
}

/** 無色か（`blockAction.ts` の `isColorlessCard` と同じ判定）。 */
function isColorlessForEnergyRestrict(color: string | undefined): boolean {
  const col = color ?? '';
  return col === '' || col === '無' || col === '無色';
}

/** このカードは宣言色の制限で「代わりにトラッシュ」になるか（色の制限が1つでも外れれば true）。 */
export function energyColorRestrictionBlocks(colors: readonly string[], cardColor: string | undefined): boolean {
  if (colors.length === 0 || isColorlessForEnergyRestrict(cardColor)) return false;
  return colors.some(c => !(cardColor ?? '').includes(c));
}

/**
 * 🆕2026-12-14（`WXK09-037-E3`）＝「対戦相手のエナゾーンに〈宣言された色を持たず無色ではない〉カードが置かれる場合、
 * 代わりにトラッシュに置かれる」を、**エナへ置く経路の出口**で掛ける（`before` に無く `after` のエナに在るカード）。
 * 🔴旧＝エナフェイズのチャージ（`performEnergyCharge`）だけ＝バニッシュ・効果・グロウ・コストでエナへ行く札は素通りしていた。
 * 呼ぶ場所＝盤面差分の収集器（効果の解決すべて）・バトル・ルール処理・エナフェイズ・グロウ・コストの支払い。
 * ⚠**変化が無ければ同じ参照**を返す。エナの台帳（`energy_placed_this_turn`）からも外す（置かれていない）。
 */
export function divertRestrictedEnergyPlacements(
  before: PlayerState,
  after: PlayerState,
  restrictOwnerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): { state: PlayerState; diverted: string[] } {
  if (before.energy === after.energy) return { state: after, diverted: [] };
  // 🆕2026-12-22（§5.3 `O-605`・`WX25-CP1-003-E1`）＝場のシグニ自身が得た「エナゾーンに置かれる場合、代わりにデッキの一番下」。
  //   ⚠`before` は**場を離れる前**の状態を渡すこと。ターンの向きは「【常】による喪失」の条件にしか使わない。
  const toBottom = after.energy.filter(n => !before.energy.includes(n) && fieldSigniStacks(before).some(st => st?.at(-1) === n)
    && gainsEnergyToDeckBottom(before, restrictOwnerState, true, n, cardMap, effectsMap));
  if (toBottom.length > 0) {
    const goneB = new Set(toBottom);
    const rest = divertRestrictedEnergyPlacements(before, {
      ...after, energy: after.energy.filter(n => !goneB.has(n)), deck: [...after.deck, ...toBottom],
      ...(after.energy_placed_this_turn ? { energy_placed_this_turn: after.energy_placed_this_turn.filter(e => !goneB.has(e.slice(0, e.lastIndexOf(':')))) } : {}),
    }, restrictOwnerState, effectsMap, cardMap);
    return { state: rest.state, diverted: [...toBottom, ...rest.diverted] };
  }
  const colors = collectOppEnergyColorRestrictions(restrictOwnerState, effectsMap);
  if (colors.length === 0) return { state: after, diverted: [] };
  const had = new Set(before.energy);
  const diverted = after.energy.filter(n => !had.has(n)
    // 🔴2026-12-23 ユーザー裁定（`O-609`・RULES `R-116`）＝色は**置く前**の領域のもの。旧＝番号で引いて印刷の色で見ていた。
    //   `cardMap` は動く前の盤面の表。効果の途中で色が変わってから動いたものは `moved_card_refs`（動く直前の色）が持つ。
    && energyColorRestrictionBlocks(colors, after.moved_card_refs?.[n]?.Color ?? cardOf(cardMap, n)?.Color));
  if (diverted.length === 0) return { state: after, diverted: [] };
  const gone = new Set(diverted);
  const ledger = after.energy_placed_this_turn;
  return {
    state: {
      ...after,
      energy: after.energy.filter(n => !gone.has(n)),
      trash: [...after.trash, ...diverted],
      ...(ledger ? { energy_placed_this_turn: ledger.filter(e => !gone.has(e.slice(0, e.lastIndexOf(':')))) } : {}),
    },
    diverted,
  };
}

/**
 * EXTRA_GUARD_COST_FROM_HAND: ownerState のフィールドに
 * 「手札からガードアイコンカードを追加で捨てないとガードできない」CONTINUOUS効果があれば true を返す。
 */
export function collectOppExtraGuardFromHand(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): boolean {
  // 🆕2026-12-14＝【自】で「このターン、」課した形（`WDK04-001-E1`）。旧＝STUB がログだけで何も起きなかった。
  if (ownerState.opp_extra_guard_from_hand_this_turn) return true;
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig.at(-1)!);
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'EXTRA_GUARD_COST_FROM_HAND') return true;
    }
  }
  void cardMap;
  return false;
}

/**
 * HAND_SIZE_INCREASE / REDUCE_OPP_HAND_LIMIT:
 * ownerState のターン終了時に適用される実効手札上限を返す。
 * - ownerState のフィールドにある HAND_SIZE_INCREASE 効果で上限を増加
 * - opponentState のフィールドにある REDUCE_OPP_HAND_LIMIT 効果で上限を減少
 *
 * 🆕**§5.3 `O-60` 第19バッチ（2026-09-03）＝増減量は payload（`handLimitDelta`・符号つき）で受け取る。**
 * 🔴旧実装は候補カードの `EffectText + BurstText` を regex で読んでおり、
 *   ①「（６枚から８枚になる）」という**リマインダ文**を最優先で読んで上限を**絶対値へ代入**していた
 *     ＝同種の効果が2枚並ぶと**後から読んだ1枚の値に潰れる**（加算にならない）
 *   ②`REDUCE_OPP_HAND_LIMIT` 側は regex が外れても **-1 を掛けていた**（原文を読まずに減らす過剰実行）。
 * ⚠**payload が無い宣言は上限を動かさない**（fail-closed）。
 */
export function collectHandLimits(
  ownerState: PlayerState,
  opponentState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): number {
  void cardMap;
  let limit = 6;

  const scanForStub = (state: PlayerState, stubId: string) => {
    const candidates: string[] = [];
    for (const stack of fieldSigniStacks(state)) {
      const top = stack?.at(-1);
      if (top) candidates.push(top);
    }
    if (state.field.lrig.length > 0) candidates.push(state.field.lrig.at(-1)!);
    for (const cn of candidates) {
      for (const eff of (effectsMap.get(cn) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== stubId) continue;
        if (typeof act.handLimitDelta === 'number') limit += act.handLimitDelta;
      }
    }
  };

  scanForStub(ownerState, 'HAND_SIZE_INCREASE');
  scanForStub(opponentState, 'REDUCE_OPP_HAND_LIMIT');

  // game_hand_size_bonus: GAIN_ABILITY_THIS_GAME で付与された手札上限増加
  limit += ownerState.game_hand_size_bonus ?? 0;

  return Math.max(0, limit);
}

/**
 * PREVENT_SIGNI_ABILITY_LOSS_BY_OPP: 対戦相手の効果による能力消失を防ぐシグニを返す。
 * state のフィールド上に PREVENT_SIGNI_ABILITY_LOSS_BY_OPP CONT 効果があれば、
 * 保護対象の他シグニ（同色）の CardNum セットを返す。
 */
export function collectAbilityProtectedSigni(
  state: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): string[] {
  return [...abilityLossProtectors(state, otherState, cardMap, effectsMap, isOwnerTurn).keys()];
}

/**
 * 「対戦相手の効果によって能力を失わない」シグニ → それを守っているシグニ（複数なら全部）。
 * 🔑守っている側も要る＝【常】の喪失（「正面のシグニは能力を失う」）は、守っている側が先に能力を失うと守れなくなる
 *   （公式FAQ `WX25-P2-053`＝オーズ自身は失い、他の白のシグニは失わない）。
 * ⚠「シグニの効果を受けない」等の耐性はここに入れない（発生源の種類で変わる＝`collectEffectImmuneSigni` が受け持つ）。
 */
function abilityLossProtectors(
  state: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const tops = fieldSigniStacks(state).map(s => s?.at(-1)).filter((n): n is string => !!n);
  for (const topNum of tops) {
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      const act = eff.action as import('../types/effects').StubAction;
      if (eff.effectType !== 'CONTINUOUS' || act.type !== 'STUB') continue;
      const covers = act.id === 'PREVENT_SIGNI_ABILITY_LOSS_BY_OPP'
        // 🆕§5.3 `O-356`＝保護対象の色は payload（`protectColor`）から読む（旧はカード原文を regex で読んでいた）。
        ? (n: string) => n !== topNum && (!act.protectColor || !!cardMap.get(n)?.Color?.includes(act.protectColor))
        // WHITE_SIGNI_ABILITY_PROTECT: 対戦相手ターン中に白シグニを保護
        : act.id === 'WHITE_SIGNI_ABILITY_PROTECT' ? (n: string) => !isOwnerTurn && !!cardMap.get(n)?.Color?.includes('白')
        // 🔴2026-12-26（`WXEX2-49`）＝「能力を失わず新たに能力を得られない」の前半は、どこからも読まれていなかった。
        : act.id === 'PREVENT_ABILITY_CHANGE_BY_OPP' ? (n: string) => matchesFilter(cardMap.get(n), act.moveProtectFilter)
        : undefined;
      if (!covers) continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      for (const n of tops) if (covers(n)) out.set(n, [...(out.get(n) ?? []), topNum]);
    }
  }
  return out;
}

/**
 * `PREVENT_ATTACK_NEGATION_BY_OPP`：対戦相手の効果でアタックを無効にされないシグニを返す。
 * 保護対象側の場の【常】を走査し、activeCondition 成立中の発生源自身だけを集める。
 */
export function collectAttackNegationProtectedSigni(
  state: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): Set<string> {
  const protectedNums = new Set<string>();
  for (const stack of fieldSigniStacks(state)) {
    const sourceNum = stack?.at(-1);
    if (!sourceNum) continue;
    const base = sourceNum.includes('#') ? sourceNum.slice(0, sourceNum.indexOf('#')) : sourceNum;
    for (const eff of (effectsMap.get(sourceNum) ?? effectsMap.get(base) ?? [])) {
      const act = eff.action as import('../types/effects').StubAction;
      if (eff.effectType !== 'CONTINUOUS' || act.type !== 'STUB' || act.id !== 'PREVENT_ATTACK_NEGATION_BY_OPP') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
      protectedNums.add(sourceNum);
    }
  }
  return protectedNums;
}

/**
 * SPECIFIC_CARD_COST_REDUCE: 特定カード名のコストを《無×N》減らすCONT効果を収集する。
 * state のフィールド上のシグニ・ルリグを走査して、{targetCardName, colorlessReduction} のリストを返す。
 */
export function collectSpecificCardCostReductions(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { targetCardName: string; colorlessReduction: number; color?: string }[] {
  const reductions: { targetCardName: string; colorlessReduction: number; color?: string }[] = [];
  const toHW = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const baseNumSCCR = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (state.field.lrig.length > 0) candidates.push(state.field.lrig.at(-1)!);
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'SPECIFIC_CARD_COST_REDUCE') continue;
      const card = cardMap.get(cn);
      const txt = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
      // 《カード名》の使用コストは《無×N》減る
      const m = txt.match(/《([^》]+)》の使用コストは《無×([０-９\d]+)》減る/);
      if (m) {
        const colorlessReduction = parseInt(toHW(m[2]));
        if (!isNaN(colorlessReduction) && colorlessReduction > 0) {
          reductions.push({ targetCardName: m[1], colorlessReduction });
        }
      }
    }
  }
  // 🆕**このターンだけの予約分を合流させる**（2026-09-05・§5.3 `O-259` 第2バッチ）＝
  //   `TURN_CARD_COST_REDUCE`（`WXDi-P16-009/010/011-E3` の「そのピース」）が積む。
  // 🔑**読み口を1本にする**＝アーツ／ピース／キーの支払いが同じ配列を見るので、
  //   「アーツでは効くのにピースでは効かない」という片肺が構造的に起きない。
  // 🆕**ターン限定の予約はここで具体値へ解決する**（2026-09-06・§5.3 `O-259` 第6バッチ）＝
  //   「センタールリグのレベル1につき《青×1》」は**支払う瞬間の**レベルで決まるので、
  //   予約時ではなくこの読み口で数える（UI 5経路は確定値だけを見る＝片肺が起きない）。
  const centerLrigLevelSCCR = state.field.lrig.length
    ? parseInt((cardMap.get(state.field.lrig.at(-1)!) ?? cardMap.get(baseNumSCCR(state.field.lrig.at(-1)!)))?.Level ?? '0') || 0
    : 0;
  for (const r of state.turn_specific_cost_reductions ?? []) {
    const amount = r.perCenterLrigLevel !== undefined
      ? r.perCenterLrigLevel * centerLrigLevelSCCR
      : (r.colorlessReduction ?? 0);
    if (amount <= 0) continue;                       // レベル0（ルリグ不在）＝軽減なし
    reductions.push({ targetCardName: r.targetCardName, colorlessReduction: amount, ...(r.color ? { color: r.color } : {}) });
  }
  return reductions;
}

// ===== ビート条件評価 =====

export function checkBeatCondition(beatZone: string[], condText: string, cardMap: Map<string, CardData>): boolean {
  const n = (s: string) => parseInt(s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 0x30)), 10);

  // 枚数条件: N枚以下 / N枚以上
  let m = condText.match(/^([０-９\d]+)枚以下$/);
  if (m) return beatZone.length <= n(m[1]);
  m = condText.match(/^([０-９\d]+)枚以上$/);
  if (m) return beatZone.length >= n(m[1]);
  m = condText.match(/^([０-９\d]+)枚$/);
  if (m) return beatZone.length === n(m[1]);

  // レベルN以上がN枚以上: "レベル3以上が4枚以上"
  m = condText.match(/レベル([０-９\d]+)以上が([０-９\d]+)枚以上/);
  if (m) {
    const minLv = n(m[1]), minCount = n(m[2]);
    const count = beatZone.filter(num => {
      const lv = parseInt(cardMap.get(num)?.Level ?? '0', 10);
      return !isNaN(lv) && lv >= minLv;
    }).length;
    return count >= minCount;
  }

  // レベルN～Mが各1枚以上: "レベル1～4が各1枚以上"
  m = condText.match(/レベル([０-９\d]+)～([０-９\d]+)が各([０-９\d]+)枚以上/);
  if (m) {
    const from = n(m[1]), to = n(m[2]), each = n(m[3]);
    for (let lv = from; lv <= to; lv++) {
      const cnt = beatZone.filter(num => parseInt(cardMap.get(num)?.Level ?? '-1', 10) === lv).length;
      if (cnt < each) return false;
    }
    return true;
  }

  // レベルN、Mが各1枚以上: "レベル1、2が各1枚以上"
  m = condText.match(/レベル((?:[０-９\d]+[、,]?)+)が各([０-９\d]+)枚以上/);
  if (m) {
    const levels = m[1].split(/[、,]/).map(s => n(s.trim())).filter(v => !isNaN(v));
    const each = n(m[2]);
    return levels.every(lv => beatZone.filter(num => parseInt(cardMap.get(num)?.Level ?? '-1', 10) === lv).length >= each);
  }

  // 同じレベルがN枚以上: "同じレベルが4枚以上"（あるレベル値の枚数が閾値に達するか）
  m = condText.match(/同じレベルが([０-９\d]+)枚以上/);
  if (m) {
    const need = n(m[1]);
    const byLevel = new Map<number, number>();
    for (const num of beatZone) {
      const lv = parseInt(cardMap.get(num)?.Level ?? '-1', 10);
      if (isNaN(lv) || lv < 0) continue;
      byLevel.set(lv, (byLevel.get(lv) ?? 0) + 1);
    }
    return [...byLevel.values()].some(c => c >= need);
  }

  return false;
}

// ===== クロスシグニ状態計算 =====

/** 個体で先に引く（別のカードになったシグニは、変わった後のカード）。 */
const cardOf = (cardMap: Map<string, CardData>, id: string): CardData | undefined => cardMap.get(id) ?? cardMap.get(id.split('#')[0]);
function getZoneTopCardName(state: PlayerState, zoneIndex: number, cardMap: Map<string, CardData>): string | null {
  const stack = state.field.signi[zoneIndex];
  if (!stack || stack.length === 0) return null;
  return cardMap.get(stack[stack.length - 1])?.CardName ?? null;
}

/**
 * クロス相方のカード名照合用の正規化（2026-08-28 Sheet1 バッチ）。
 *
 * 🔴**素の `===` 比較は7枚のクロスペアを全部落としていた**（全 CSV を実測＝一致78／不一致7）。
 *   クロス条件文とカード名で表記が揺れており、**相方が永久に見つからない＝そのカードの
 *   【クロス常】【クロス出】【クロス自】【クロス起】が1つも働かない**（`collectCrossStates` が
 *   常に false を返すので、ヘブンヘブンの判定にも一度も乗らない）。
 *   ⚠この壊れ方は **JSON にも census にも golden にも映らない**（データ側の表記揺れなので
 *   逆翻訳は正しく「《羅原　O》の左」と描く）＝実機でしか見つからない層。
 *
 * 内訳：
 *   ① **全角/半角の英字**（4枚）＝`WX07-027`「《羅原　O》の左」 vs カード名「羅原　Ｏ」
 *      （`WX07-040` / `WX07-041` / `WX07-063` も同型）。
 *   ② **区切りの全角スペース欠落**（2枚）＝`WX25-P1-072` / `WX25-P1-075` の
 *      「《小右砲　エペナナ》」 vs カード名「小右砲　エペナナ」。
 *   ③ **原文の誤字**（1枚）＝`WX09-020` の「《混沌の豊穣　シュ**プ**ニグラ》」 vs
 *      実在カード名「混沌の豊穣　シュ**ブ**ニグラ」（`WX09-016`）。正規化では吸収できないので
 *      下の `CROSS_NAME_ALIASES` に**この1件だけ**を明示する。
 */
const CROSS_NAME_ALIASES: Record<string, string> = {
  // ③ 誤字（半濁点→濁点）。⚠一般規則へ広げない＝別カードを誤って相方にしうる。
  '混沌の豊穣シュプニグラ': '混沌の豊穣シュブニグラ',
};
function normalizeCrossName(name: string | null | undefined): string {
  if (!name) return '';
  const folded = name
    .replace(/[\s　]+/g, '')                                                    // ② 空白を落とす
    .replace(/[Ａ-Ｚａ-ｚ０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)); // ① 全角英数→半角
  return CROSS_NAME_ALIASES[folded] ?? folded;
}

/**
 * カードが《クロスアイコン》を持つクロスシグニか（EffectText 先頭で判定）。
 * 実行時の CardData は parseCardEffects を通らず card.hasCrossIcon が未設定のため、
 * フラグに依存せず EffectText から直接導出する（App.tsx は effects を JSON から付与する）。
 */
export function cardHasCrossIcon(card: CardData | undefined): boolean {
  // 🆕2026-12-20＝スペル《クロス・バウンス》は「《クロスアイコン》を持つ対戦相手のシグニ…」で始まる＝持っているのではない。
  return /^《クロスアイコン》(?!を持つ)/.test(card?.EffectText ?? '');
}

/**
 * 《Xアイコン》を持つカードか（`TargetFilter.hasIcon`）。カード自身のテキストにキーワード能力があるかの近似。
 * ⚠`matchesFilter` は effectEngine 版（【常】）と execUtils 版（解決時）の2つがある＝**両方ともここを読む**。
 */
export function cardHasAbilityIcon(card: CardData, icon: NonNullable<TargetFilter['hasIcon']>): boolean {
  const txt = card.EffectText ?? '';
  switch (icon) {
    case 'クロス': return txt.includes('【クロス');
    case 'ライズ': return hasRiseIcon(card);
    // 🆕2026-12-05＝CSV の表記は**2通り**（`《トラップアイコン》：` は WX16 の6枚だけ・残り21枚は `【トラップアイコン】：`）。
    // 🆕2026-12-22＝`【トラップアイコン】` の後ろにコロンが無い3枚（WX20-062・WX21-025・WX21-036）も持っている（この綴りは見出しにしか使わない）。
    case 'トラップ': return txt.includes('《トラップアイコン》：') || txt.includes('【トラップアイコン】');
    case 'アクセ': return hasAcceIcon(card);
    // 🔴2026-12-22＝旧は枝が無く常に不成立＝`WXDi-P04-033-E2` の【出】コスト（《ガードアイコン》を持つシグニを捨てる）が払えなかった。
    case 'ガード': return card.Guard === '1';
    // 🆕2026-12-20＝「【レイヤー】を持つシグニを探す」と書いてあるだけのカード（`WX18-060`）は数えない。
    case 'レイヤー': return /【レイヤー】(?!を持つ)/.test(txt);
    default: return false;
  }
}

/**
 * 🆕2026-12-14（CPU観戦の報告 5af7b64c）＝**そのカードがクロスする相手になりうるか**（場の位置は見ない・名前だけ）。
 *   `card` のクロス条件文（「《X》の左」ほか）が `partner` の名前を指しているか。CPU が手札に相方を残す判断に使う。
 */
export function namesAsCrossPartner(card: CardData | undefined, partner: CardData | undefined): boolean {
  const text = getCrossConditionText(card);
  if (!text || !partner) return false;
  const name = normalizeCrossName(partner.CardName);
  return [...text.matchAll(/《([^》]+)》/g)].some(m => normalizeCrossName(m[1]) === name);
}

/** 《クロスアイコン》直後のクロス条件文（「《X》の左」等）。クロスシグニでなければ null。 */
export function getCrossConditionText(card: CardData | undefined): string | null {
  const m = card?.EffectText?.match(/^《クロスアイコン》([^【]+)/);
  return m ? m[1].trim() : null;
}

/**
 * 🆕2026-12-14（CPU観戦の報告 2b45d1af）＝**そのゾーンのシグニがクロス状態か**（「クロス状態のシグニ」の判定の1本）。
 *   盤面から判定する（`collectCrossStates`）。`field.cross_state` は**対戦の流れで書かれない**（リセットだけ）＝
 *   旧はこれだけを読んで「クロス状態のシグニ」が常に偽だった（live 30効果）。⚠`cross_state` は明示の印として OR で残す
 *   （盤面を組まずにクロス状態を表す golden がある）。`cardMap` 省略＝印だけ。
 */
export function isCrossZone(state: PlayerState, zoneIdx: number, cardMap?: Map<string, CardData>): boolean {
  if (state.field.cross_state?.[zoneIdx]) return true;
  return cardMap ? (collectCrossStates(state, cardMap)[zoneIdx] ?? false) : false;
}

/**
 * 🆕2026-12-20（ユーザー指摘「CPU が右側のシグニを左端のゾーンに置く」）＝**クロス条件文を位置の条件に読んだもの**。
 *   外側＝どれか1つを満たせばよい／内側＝全部満たす。`offset`＝相方がいるゾーンの差（「の左」＝+1／「の右」＝-1）。
 *   ⚠クロスしているかの判定は `collectCrossStates`＝こちらは「まだクロスできるか」を数える側（CPU の置き場所）だけが使う。
 */
export function crossPartnerSlots(card: CardData | undefined): { offset: 1 | -1; names: string[] }[][] {
  const text = getCrossConditionText(card)?.replace(/（[^）]*）/g, '');
  if (!text) return [];
  const slots = [...text.matchAll(/((?:《[^》]+》か?)+)の([左右])/g)].map(m => ({
    offset: (m[2] === '左' ? 1 : -1) as 1 | -1,
    names: [...m[1].matchAll(/《([^》]+)》/g)].map(n => normalizeCrossName(n[1])),
  }));
  return text.includes('かつ') ? [slots] : slots.map(s => [s]);
}

/** カード名がクロス条件文の相方の名前のどれかか（表記揺れは `normalizeCrossName`）。 */
export function matchesCrossPartnerName(card: CardData | undefined, names: readonly string[]): boolean {
  return !!card && names.includes(normalizeCrossName(card.CardName));
}

/**
 * 🆕2026-12-21（公式FAQ `WX13-031`／`WX13-045`／`WX25-P1-054`）＝**クロスしているシグニの組**（ゾーン番号・重複なし）。
 *   クロス条件を満たしたシグニと、その条件が指す相方が1組＝**相方もクロス状態になる**
 *   （《弩中砲　グスタフト》が中央で条件を満たせば《轟左砲　ドーラ》《轟右砲　ドスラフ》も）。
 *   「《A》の右か《B》の左」を両方満たすなら**別々の2組**／「かつ」は3体で1組。《ヘブン》は組ごとに判定する。
 *   ⚠能力を失っているシグニのクロス条件は数えない（相方の条件でクロス状態にはなる）。
 */
export function collectCrossGroups(playerState: PlayerState, cardMap: Map<string, CardData>): number[][] {
  const out = new Map<string, number[]>();
  for (let z = 0; z < 3; z++) {
    const top = playerState.field.signi[z]?.at(-1);
    if (!top || playerState.abilities_removed?.includes(top)) continue;
    for (const clause of crossPartnerSlots(cardMap.get(top))) {
      const zones = clause.map(slot => z + slot.offset);
      const ok = clause.length > 0 && clause.every((slot, i) => zones[i] >= 0 && zones[i] <= 2
        && slot.names.includes(normalizeCrossName(getZoneTopCardName(playerState, zones[i], cardMap))));
      if (!ok) continue;
      const group = [...new Set([z, ...zones])].sort();
      out.set(group.join(), group);
    }
  }
  return [...out.values()];
}

export function collectCrossStates(playerState: PlayerState, cardMap: Map<string, CardData>): boolean[] {
  const groups = collectCrossGroups(playerState, cardMap);
  return [0, 1, 2].map(z => groups.some(g => g.includes(z)));
}

/**
 * crossOnly 効果（【クロス出】【クロス自】等）のゲート判定。
 * cardNum のシグニが現在クロス状態のゾーンにあるかを返す。場にいなければ false。
 * 【クロス常】は effectEngine 内の CONTINUOUS ループで別途判定済み。本関数は
 * BattleScreen の ON_PLAY / ON_ATTACK_SIGNI 等のトリガー収集側で使う。
 */
export function isCrossZoneActive(playerState: PlayerState, cardNum: string, cardMap: Map<string, CardData>): boolean {
  const zoneIdx = playerState.field.signi.findIndex(s => s?.at(-1) === cardNum || s?.includes(cardNum));
  if (zoneIdx < 0) return false;
  return collectCrossStates(playerState, cardMap)[zoneIdx] ?? false;
}

/**
 * kizunaIcon 効果（【絆出】【絆自】【絆起】）のゲート判定。
 * 発生源カード名との絆を、その効果を持つ側のプレイヤーが獲得しているかを返す。
 * 【絆常】は effectEngine 内の CONTINUOUS ループ（および keywords.ts の hasKeyword /
 * getShadowScopes）で別途判定済み。本関数は AUTO/ACTIVATED を扱うトリガー収集・起動可否側で使う。
 */
export function isKizunaActive(playerState: PlayerState, cardNum: string, cardMap: Map<string, CardData>): boolean {
  const h = cardNum.indexOf('#'); // instanceId（"CardNum#n"）を素の CardNum へ落とす
  const bare = h > 0 ? cardNum.slice(0, h) : cardNum;
  const name = cardMap.get(cardNum)?.CardName ?? cardMap.get(bare)?.CardName;
  return !!name && !!playerState.bonds?.includes(name);
}

/**
 * 🔴2026-12-14（CPU観戦の報告 426b013c の試合）＝**【クロス出】【絆出】ほか、アイコンつき能力の条件を満たすものだけ**を残す
 *   （クロス状態でなければ `crossOnly`・絆を獲得していなければ `kizunaIcon` を落とす）。
 *   旧＝このゲートは `queueCardEffects` とアタック時の収集にしか無く、**手札からの召喚（人間・CPU）・効果で場に出す・アシストグロウの
 *   4経路**で【クロス出】14効果・【絆出】31効果が条件なしに発動していた。⇒ 場に出たときの収集は必ずここを通す。
 */
export function filterIconGated<T extends CardEffect>(
  effects: readonly T[], playerState: PlayerState, cardNum: string, cardMap: Map<string, CardData>,
): T[] {
  if (!effects.some(e => e.crossOnly || e.kizunaIcon)) return [...effects];
  const crossOk = isCrossZoneActive(playerState, cardNum, cardMap);
  const kizunaOk = isKizunaActive(playerState, cardNum, cardMap);
  return effects.filter(e => (!e.crossOnly || crossOk) && (!e.kizunaIcon || kizunaOk));
}

/**
 * 動的キーワード付与の収集（バッジ表示用）。
 * CONTINUOUS GRANT_KEYWORD で activeCondition が現在満たされている付与を、各シグニ／センタールリグ instanceId 単位で集める。
 * - 「このシグニは【ランサー】を得る」型（count:1, owner:self, source=シグニ自身）＝ WD04-010 等の動的キーワード
 * - 「あなたの＜X＞のシグニはランサーを得る」型（count:ALL, owner:self/any/all, filter一致）＝ 場全体付与
 * keyword_grants（解決済み付与）とは別に、毎フレーム条件評価で変動する付与を表示するためのもの。
 * 戻り値: { [signiInstanceId]: keyword[] }。
 */
export function collectContinuousGrantedKeywords(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  effectivePowers?: Map<string, number>,
): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  let signiGainBlocked: boolean | undefined;
  // effectivePowers 未指定なら**渡された state から計算**する（タスク12(cxii)）。
  // 省略すると SELF_POWER_THRESHOLD 等が表記パワーへフォールバックし「バフしてもキーワードが付かない」過小実行になる。
  let _powers = effectivePowers;
  const powersOf = (): Map<string, number> =>
    (_powers ??= calcFieldPowers(ownerState, otherState, isOwnerTurn, effectsMap, cardMap));
  // パワーと同じ理由で実効レベルも渡す（`SELF_LEVEL_THRESHOLD` つきキーワード付与が
  // 表記レベルへ落ちないように。タスク12(cxvii)。live 実データは今は無いが同じ穴を残さない）。
  let _levels: Map<string, number> | undefined;
  const levelsOf = (): Map<string, number> =>
    (_levels ??= calcSigniLevels(ownerState, otherState, effectsMap, cardMap));
  const add = (num: string, kw: string) => {
    if (isKeywordAbilityRemoved(num, kw, ownerState.keyword_abilities_removed)) return;
    (result[num] ??= []);
    if (!result[num].includes(kw)) result[num].push(kw);
  };
  const signiTops: string[] = fieldSigniStacks(ownerState).flatMap(s => (s?.at(-1) ? [s.at(-1)!] : []));
  const signiSet = new Set(signiTops);
  // REMOVE_ABILITIES: 能力を失っているシグニは付与を発生させず（発生源）、新たに得もしない（対象）。
  const abilitiesRemoved = collectContinuousAbilitiesRemovedSigni(ownerState, otherState, isOwnerTurn, effectsMap, cardMap, '常');
  // 発生源: 自分の場のシグニ＋センタールリグ
  const sources: string[] = [...signiTops];
  // 予約から昇格した場レベル付与。UI・アタック判定が共用する result へ合流させる。
  for (const num of signiTops) {
    for (const keyword of activeFieldGrantKeywordsForSigni(ownerState, otherState, num, cardMap, abilitiesRemoved)) add(num, keyword);
  }
  for (const num of collectOddLevelAttackBanned(ownerState, otherState, isOwnerTurn, effectsMap, cardMap)) add(num, 'アタックできない');
  // 🔴2026-12-22（§5.3 `O-605`・`WXDi-P11-038-E2`）＝アシストルリグの【常】（得た能力も）も付与元（旧＝センターだけ＝【シャドウ】が付かなかった）。
  const lrigTops = lrigZoneTops(ownerState.field).filter((n): n is string => !!n);
  sources.push(...lrigTops);
  // 🔴2026-12-14＝「【ランサー】を持つあなたの〜シグニは【Ｓランサー】を得る」（`WXK10-027-E1`）＝`filter.keyword` は
  //   ほかの付与が全部そろってから見る（この収集器の `matchesFilter` は `keyword` を読まない＝旧は条件なしで付いた）。
  const deferredByKeyword: { num: string; wanted: string[]; keyword: string }[] = [];
  for (const srcNum of sources) {
    // 能力喪失シグニはキーワードを付与しない（🆕2026-12-06＝失った後に得た【常】は付与する）。
    // 実行時 GRANT_EFFECT の CONTINUOUS も同じ収集器で読む。短期／次の相手ターン終了時までの
    // ストアを落とすと、JSON に能力を積んでも activeCondition を評価する経路がなく恒久 no-op になる。
    const sourceEffects = survivingEffects(abilitiesRemoved, srcNum, [
      // 🔴2026-12-19（ユーザー指摘）＝【絆常】【クロス常】は条件を満たすときだけ（旧＝絆が無くてもシャドウの印が出ていた）。
      ...filterIconGated(effectsMap.get(srcNum) ?? [], ownerState, srcNum, cardMap),
      ...grantedEffectsOf(ownerState, srcNum),
    ]);
    for (const eff of sourceEffects) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      // 「パワーを＋Nし、それらは【K】を得る」の CONTINUOUS は SEQUENCE 直下に両 leaf を置く。
      // calcFieldPowers と同じく、分岐評価を要しない SEQUENCE だけを展開する。
      // 🔴2026-12-21（§5.3 `O-603`）＝入れ子も展開する（「パワーは＋1000され、【ランサー】と【シャドウ】を得る」＝`WXDi-P05-041`＝旧は1段だけ）。
      const flatten = (a: EffectAction): EffectAction[] => a.type === 'SEQUENCE' ? a.steps.flatMap(flatten) : [a];
      const actions = flatten(eff.action);
      for (const action of actions) {
        if (action.type !== 'GRANT_KEYWORD') continue;
        const gk = action as import('../types/effects').GrantKeywordAction;
        // 自分のシグニへの付与のみ（owner:opponent のデバフ系キーワードはバッジ対象外）。
        // 場全体付与は target.count === 'ALL' で表現されるため owner は self/any のみ対象（Owner型に 'all' は無い）。
        if (gk.target.owner !== 'self' && gk.target.owner !== 'any') continue;
        // 🆕2026-12-06（§5.8 `WX14-023-E2`・`WX13-029-E1`③）＝自分の効果でシグニが能力を得られない間は付けない（ルリグは対象外）
        if (gk.target.type !== 'LRIG' && !gk.notAbility
          && (signiGainBlocked ??= isAllSigniAbilityGainBlocked(ownerState, otherState, true, isOwnerTurn, cardMap, effectsMap))) continue;
        if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, srcNum, powersOf(), undefined, undefined, levelsOf())) continue;
        // 「このルリグは【X】を得る」型。発生源自身＝自分のセンタールリグへ動的付与する。
        if (gk.target.type === 'LRIG') {
          if (lrigTops.includes(srcNum)) add(srcNum, gk.keyword);
          continue;
        }
        const targetsAll = gk.target.count === 'ALL';
        for (let zoneIdx = 0; zoneIdx < ownerState.field.signi.length; zoneIdx++) {
          const num = ownerState.field.signi[zoneIdx]?.at(-1);
          if (!num) continue;
          // 能力喪失シグニは、失う前から在った【常】のキーワードを得ない（🆕2026-12-06＝【常】の時点＝付与元が場に出た時点か、その【常】を得た時点）。
          if (!grantSurvives(lossOfRemoved(abilitiesRemoved, num), eff.grantedAt ?? enteredAt(ownerState, srcNum))) continue;
          // 🔴2026-12-14＝「パワーN以上の」は表記ではなく実効パワーで見る（`WXK10-027-E1`）。
          const cardForFilter = cardMap.get(num);
          if (gk.target.filter && !matchesFilter(
            cardForFilter && gk.target.filter.powerRange
              ? { ...cardForFilter, Power: ((p: number | undefined) => p === undefined ? cardForFilter.Power : p === Infinity ? '∞' : String(p))(powersOf().get(num)) }
              : cardForFilter, gk.target.filter)) continue;
          // isDrive 等のゾーン状態語は cardData だけでは判定できないため、POWER_MODIFY と同じ funnel を通す。
          if (!matchesStateFilter(ownerState, zoneIdx, gk.target.filter, cardMap)) continue;
          // 🔴2026-12-14＝「あなたの**他の**シグニは【X】を得る」（`WXDi-P11-TK02-E1`）＝付与元は得ない（旧＝`excludeSelf` を読まず自分にも付いた）。
          if (gk.target.filter?.excludeSelf && num === srcNum) continue;
          // 🆕2026-12-26（公式FAQ `WX18-042`）＝「新たに得られない」シグニは、ほかのカードの【常】から得続けている能力も失う。
          if (num !== srcNum && !gk.notAbility && abilitiesRemoved.gainBlocked?.has(num)) continue;
          // count:1（「このシグニ」想定）は発生源シグニ自身のみ。count:ALL は条件一致の全シグニ。
          if (!targetsAll && !(signiSet.has(srcNum) && num === srcNum)) continue;
          if (gk.target.filter?.keyword) {
            deferredByKeyword.push({ num, wanted: [gk.target.filter.keyword].flat(), keyword: gk.keyword });
            continue;
          }
          add(num, gk.keyword);
        }
      }
    }
  }
  for (const d of deferredByKeyword) {
    const loss = lossOfRemoved(abilitiesRemoved, d.num);
    const owned = d.wanted.some(kw => hasKeyword(d.num, kw, cardMap, ownerState.keyword_grants, ownerState.bonds,
      ownerState.keyword_grants_until_opp_turn, result[d.num], loss ? [d.num] : ownerState.abilities_removed,
      ownerState.keyword_abilities_removed, { state: ownerState, loss }));
    if (owned) add(d.num, d.keyword);
  }
  return result;
}

/**
 * COPY_LRIG_NAME_ABILITY (CONT): センタールリグに「ルリグトラッシュのルリグと同じカード名として扱う」
 * CONTINUOUS効果があれば、そのエイリアスカード名のリストを返す。
 * NOTE: 同ルリグの【自】能力コピーは collectCopiedLrigAutoEffects、【常】能力コピーは
 * collectCopiedLrigContinuousEffects で対応（本関数は名前エイリアスのみ担当）。
 */
/** すべてのルリグ名を持つことを示すセンチネル（LRIG_ALL_NAMES CONTINUOUS効果） */
export const LRIG_ALL_NAMES_SENTINEL = '__ALL_LRIG_NAMES__';

/**
 * `COPY_LRIG_NAME_ABILITY` の payload（§5.3 `O-60` 第3バッチ）からルリグトラッシュの対象を1枚探す。
 *
 * 🔴**従来は消費地点4つがそれぞれ `EffectText` を regex で読んでいた**（同じ正規表現の4重コピー）。
 *   payload に一本化したので、**parser を直せば4地点すべてに届く**。
 * ⚠**payload が無ければ `null`**（fail-closed）＝名前も能力も得ない。落ちても「効かない」で済む。
 */
function findLrigNameCopyTarget(
  spec: NonNullable<import('../types/effects').StubAction['lrigNameCopy']> | undefined,
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
): string | null {
  if (!spec) return null;
  return ownerState.lrig_trash.find(cn => {
    const c = cardMap.get(cn);
    if (!c) return false;
    if (spec.level !== undefined && parseInt(c.Level ?? '0') !== spec.level) return false;
    return c.CardClass?.includes(spec.story) || c.Story?.includes(spec.story) || c.CardName?.includes(spec.story);
  }) ?? null;
}

export function collectLrigNameAliases(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState?: PlayerState,
): string[] {
  const aliases: string[] = [];
  const lrigTop = ownerState.field.lrig.at(-1);
  if (!lrigTop) return aliases;

  const lrigCard = cardMap.get(lrigTop);

  for (const eff of (effectsMap.get(lrigTop) ?? [])) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB') continue;

    // LRIG_ALL_NAMES: 場にあるこのルリグはすべてのルリグのカード名を得る
    if (act.id === 'LRIG_ALL_NAMES') {
      if (!aliases.includes(LRIG_ALL_NAMES_SENTINEL)) aliases.push(LRIG_ALL_NAMES_SENTINEL);
      continue;
    }

    // INHERIT_OPP_LRIG_TYPE: 対戦相手のセンタールリグのタイプを追加で得る
    if (act.id === 'INHERIT_OPP_LRIG_TYPE' && otherState) {
      const oppLrigTop = otherState.field.lrig.at(-1);
      if (oppLrigTop) {
        const oppClass = cardMap.get(oppLrigTop)?.CardClass ?? '';
        for (const cls of oppClass.split(/[/／]/).map(c => c.trim()).filter(Boolean)) {
          if (!aliases.includes(cls)) aliases.push(cls);
        }
        // CardName にも追加（名前条件チェック用）
        const oppName = cardMap.get(oppLrigTop)?.CardName ?? '';
        if (oppName && !aliases.includes(oppName)) aliases.push(oppName);
      }
      continue;
    }

    // LRIG_LIMIT_UP_AND_COLOR_GAIN: 追加タイプは parser が刻んだ payload だけから得る。
    if (act.id === 'LRIG_LIMIT_UP_AND_COLOR_GAIN') {
      for (const t of act.lrigTypeGain?.types ?? []) {
        if (t && !aliases.includes(t)) aliases.push(t);
      }
      continue;
    }

    if (act.id !== 'COPY_LRIG_NAME_ABILITY') continue;

    // §5.3 `O-60` 第3バッチ＝**payload だけを読む**（旧実装はここで `EffectText` を regex で読んでいた）。
    const targetLrig = findLrigNameCopyTarget(act.lrigNameCopy, ownerState, cardMap);

    if (targetLrig) {
      const aliasName = cardMap.get(targetLrig)?.CardName;
      if (aliasName && !aliases.includes(aliasName)) aliases.push(aliasName);
    }
  }

  // key_piece の GAIN_ADDITIONAL_LRIG_TYPE: キー効果でルリグがタイプを得る
  for (const keyPiece of activeKeyAbilitySources(ownerState)) {
    for (const eff of (effectsMap.get(keyPiece) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'GAIN_ADDITIONAL_LRIG_TYPE') continue;
      const keyCard = cardMap.get(keyPiece);
      const txt = keyCard?.EffectText ?? '';
      // "センタールリグが＜タウィル＞か＜ウムル＞であるかぎり、それは追加で＜タウィル/ウムル＞を得る"
      const condM = [...txt.matchAll(/＜([^＞]+)＞/g)].map(m => m[1]);
      // 条件クラス（最初のN個）と得るタイプ（最後の1個）を分離
      const gainM = txt.match(/追加で＜([^＞]+)＞を得る/);
      if (gainM) {
        const gainType = gainM[1];
        const condClasses = condM.filter(c => c !== gainType);
        const lrigClass = lrigCard?.CardClass ?? '';
        const lrigName = lrigCard?.CardName ?? '';
        const condMet = condClasses.length === 0 ||
          condClasses.some(c => lrigClass.includes(c) || lrigName.includes(c) || aliases.includes(c));
        if (condMet && !aliases.includes(gainType)) aliases.push(gainType);
      }
    }
  }

  // シグニフィールドのキー/ピース（key_piece 以外の場所に置かれている場合）
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'GAIN_ADDITIONAL_LRIG_TYPE') continue;
      const txt = cardMap.get(top)?.EffectText ?? '';
      const gainM = txt.match(/追加で＜([^＞]+)＞を得る/);
      if (gainM && !aliases.includes(gainM[1])) aliases.push(gainM[1]);
    }
  }

  // ALL_CENTER_LRIG_GAIN_TYPE_GAME_WIDE（恒久）／GAIN_LRIG_TYPE（期間つき・§6.4 O-3）で得たタイプ。
  // ⚠2軸を別々に読まない＝`activeGainedLrigTypes` の1本にまとめてある。
  for (const t of activeGainedLrigTypes(ownerState)) {
    if (!aliases.includes(t)) aliases.push(t);
  }

  return aliases;
}

/**
 * COPY_LRIG_NAME_ABILITY (CONT) 【自】能力コピー:
 * センタールリグの COPY_LRIG_NAME_ABILITY 効果が有効なとき、
 * ルリグトラッシュの該当ルリグの AUTO 効果を返す（ON_ATTACK_LRIG 等のトリガーに使用）。
 * effectId に "{centerTop}-COPY-" プレフィックスを付けて重複を防ぐ。
 */
export function collectCopiedLrigAutoEffects(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): import('../types/effects').CardEffect[] {
  const result: import('../types/effects').CardEffect[] = [];
  const centerTop = ownerState.field.lrig.at(-1);
  if (!centerTop) return result;

  for (const eff of (effectsMap.get(centerTop) ?? [])) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB' || act.id !== 'COPY_LRIG_NAME_ABILITY') continue;
    if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, centerTop)) continue;

    // 🔴§5.3 `O-60` 第3バッチ＝**得る能力の種別を payload から見る**。
    //   旧実装は種別を1文字も見ておらず、「そのルリグの**【常】**能力を得る」としか書いていない
    //   `WX24-P4-021-E1` でも **AUTO 能力まで得ていた**（過剰実行）。
    if (!(act.lrigNameCopy?.kinds ?? []).includes('AUTO')) continue;
    const targetLrig = findLrigNameCopyTarget(act.lrigNameCopy, ownerState, cardMap);
    if (!targetLrig) continue;

    for (const trashEff of (effectsMap.get(targetLrig) ?? [])) {
      if (trashEff.effectType !== 'AUTO') continue;
      result.push({ ...trashEff, effectId: `${centerTop}-COPY-${trashEff.effectId}`, copiedFromCardNum: cardMap.get(targetLrig)?.CardNum ?? targetLrig });
    }
  }
  return result;
}

/**
 * COPY_LRIG_NAME_ABILITY (CONT) 【常】能力コピー:
 * センタールリグが「…と同じカード名としても扱い、そのルリグの【常】能力を得る」場合、
 * ルリグトラッシュの該当ルリグの CONTINUOUS 効果をセンタールリグの効果として返す。
 * effectId に "{centerTop}-COPYC-" プレフィックスを付けて重複を防ぐ。
 * 「【自】能力を得る」カードは collectCopiedLrigAutoEffects 側で扱うため、ここでは【常】指定のみ対象。
 */
export function collectCopiedLrigContinuousEffects(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): import('../types/effects').CardEffect[] {
  const result: import('../types/effects').CardEffect[] = [];
  const centerTop = ownerState.field.lrig.at(-1);
  if (!centerTop) return result;

  for (const eff of (effectsMap.get(centerTop) ?? [])) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB' || act.id !== 'COPY_LRIG_NAME_ABILITY') continue;
    if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, centerTop)) continue;

    // 「そのルリグの【常】能力を得る」のみ対象（【自】は AUTO コピー側で処理）＝payload から見る。
    if (!(act.lrigNameCopy?.kinds ?? []).includes('CONTINUOUS')) continue;
    const targetLrig = findLrigNameCopyTarget(act.lrigNameCopy, ownerState, cardMap);
    if (!targetLrig) continue;

    for (const trashEff of (effectsMap.get(targetLrig) ?? [])) {
      if (trashEff.effectType !== 'CONTINUOUS') continue;
      result.push({ ...trashEff, effectId: `${centerTop}-COPYC-${trashEff.effectId}`, copiedFromCardNum: cardMap.get(targetLrig)?.CardNum ?? targetLrig });
    }
  }
  return result;
}

/**
 * FIELD_ENERGY_SIGNI_GAIN_COLOR: フィールド上に「場とエナゾーンにあるシグニが追加で色を得る」
 * CONTINUOUS効果があれば、その色を得るシグニのインスタンスIDセットと得る色を返す。
 * フィルター付き（《ディソナアイコン》等）は識別子なしのためスキップ。
 */
export function collectFieldEnergySigniColorGains(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { gainColor: string; instIds: string[] }[] {
  const results: { gainColor: string; instIds: string[] }[] = [];
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig.at(-1)!);

  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'FIELD_ENERGY_SIGNI_GAIN_COLOR') continue;

      // 🆕§5.3 `O-356`＝得る色と絞り込みは payload から読む（旧はカード原文を regex で読んでいた）。
      const gainColor = act.gainColor;
      if (!gainColor) continue;
      const isDisonaFilter = !!act.gainColorDissonaOnly;
      // その他の特殊アイコンフィルターは未対応のためスキップ
      if (act.gainColorUnsupportedFilter) continue;

      const instIds: string[] = [];
      for (const stack of fieldSigniStacks(ownerState)) {
        const top = stack?.at(-1);
        if (!top) continue;
        if (isDisonaFilter && (cardMap.get(top)?.Story ?? '') !== 'Dissona') continue;
        instIds.push(top);
      }
      for (const instId of ownerState.energy) {
        const baseNum = instId.includes('#') ? instId.slice(0, instId.indexOf('#')) : instId;
        const signiCard = cardMap.get(instId) ?? cardMap.get(baseNum);
        if (!isSigniCard(signiCard)) continue;
        if (isDisonaFilter && (signiCard.Story ?? '') !== 'Dissona') continue;
        instIds.push(instId);
      }
      results.push({ gainColor, instIds });
    }
  }
  return results;
}

/**
 * 【コンバート《色》】（`CONVERT_ENERGY_COLOR`・§6.4 O-10・続き508）＝
 * 「エナコストを支払う際、**このカードは**《色》として支払える」。
 *
 * 🔑**カード自身の宣言**（`FIELD_ENERGY_SIGNI_GAIN_COLOR` が「場のシグニが**他のカードに**色を足す」のと逆）
 * なので、走査するのは**エナゾーンだけ**＝場に出ていても意味は無い。
 * ⚠色は原文を再パースせず**ペイロード（`value`）から読む**（parser が落としていたら足さない＝過少側）。
 * ⚠戻り値は `extraColorMap`（instId → 追加色）＝支払い判定の唯一の funnel（`canAffordGrowCost` /
 *   `canAffordWithExtraCost` の `extraColorMap` 引数）。**判定サイトへ渡し忘れるとその経路だけ効かない。**
 */
export function collectConvertEnergyColors(
  ownerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const instId of ownerState.energy) {
    const baseNum = instId.includes('#') ? instId.slice(0, instId.indexOf('#')) : instId;
    for (const eff of (effectsMap.get(instId) ?? effectsMap.get(baseNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'CONVERT_ENERGY_COLOR') continue;
      if (typeof act.value !== 'string' || !act.value) continue;
      out.set(instId, act.value);
      break;
    }
  }
  return out;
}

/**
 * HAND_SIGNI_HAS_GUARD_ICON: フィールドに「手札の特定シグニが【ガードアイコン】を持つ」
 * CONTINUOUS効果があれば、ガードに使えるシグニのクラスフィルター（nullは全シグニ）を返す。
 */
export function collectHandGuardIconClasses(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  const classes: string[] = [];
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  candidates.push(...activeKeyAbilitySources(state));

  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'HAND_SIGNI_HAS_GUARD_ICON') continue;
      const txt = cardMap.get(cn)?.EffectText ?? '';
      // "手札にある＜クラス＞のシグニは《ガードアイコン》を持つ"
      const m = txt.match(/手札にある＜([^＞]+)＞のシグニは《ガードアイコン》を持つ/);
      if (m) classes.push(m[1]);
    }
  }
  return classes;
}

/**
 * ARTS_COST_REDUCTION_BY_COST_THRESHOLD: フィールドに「コストの合計がN以上のアーツを使用する場合
 * 使用コストが《色×M》減る」CONTINUOUS効果があれば、その条件と軽減量を返す。
 */
export function collectArtsThresholdCostReductions(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { minTotalCost: number; color: string; reduction: number }[] {
  const toHW = (s: string) => s.replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const results: { minTotalCost: number; color: string; reduction: number }[] = [];
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (state.field.lrig.length > 0) candidates.push(state.field.lrig.at(-1)!);
  candidates.push(...activeKeyAbilitySources(state));

  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'ARTS_COST_REDUCTION_BY_COST_THRESHOLD') continue;
      const txt = cardMap.get(cn)?.EffectText ?? '';
      // "コストの合計がN以上のアーツを使用する場合、使用コストは《色×M》減る"
      const m = txt.match(/コストの合計が([０-９\d]+)以上のアーツ.*?使用コストは《([白赤青緑黒無])×?([０-９\d]*)》?[１-９一]?つ?減る/);
      if (m) {
        const minTotal = parseInt(toHW(m[1]));
        const color = m[2];
        const reduction = m[3] ? parseInt(toHW(m[3])) : 1;
        if (!isNaN(minTotal) && !isNaN(reduction)) results.push({ minTotalCost: minTotal, color, reduction });
      }
    }
  }
  return results;
}

/**
 * `OPP_TURN_ARTS_COST_REDUCTION_ONCE`（§6.4 O-10・続き510・`WXK03-071-E1`）＝
 * 「【常】：このシグニが中央のシグニゾーンにあるかぎり、あなたが**対戦相手のターンに**アーツを使用する場合、
 * そのアーツの使用コストは《無×2》減り、ターン終了時まで、この能力を失う。」
 *
 * 🔑**軽減の funnel は `computeArtsEffectiveCost` の `artsThresholdReductions`**（3入口＝ArtsModal／
 * CutinModal／BattleScreen が同じ関数を通る）なので、`minTotalCost:0`＝無条件の項として合流させる。
 * ⚠**1回使ったら「この能力を失う」**＝`lost_ability_effect_ids_this_turn`（§6.4 O-10 続き507）で落とす。
 *   落とし忘れると同じターンに何度でも軽減される。返す `effectId` はアーツ使用の確定地点で刻むためのもの。
 * ⚠`isOwnerTurn` が true（自分のターン）のときは**空**＝原文の「対戦相手のターンに」を落とすと常時軽減になる。
 */
export function collectOppTurnArtsCostReductions(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { effectId: string; color: string; reduction: number }[] {
  if (isOwnerTurn) return [];
  const lost = ownerState.lost_ability_effect_ids_this_turn ?? [];
  const out: { effectId: string; color: string; reduction: number }[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'OPP_TURN_ARTS_COST_REDUCTION_ONCE') continue;
      if (lost.includes(eff.effectId)) continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, top)) continue;
      const color = typeof act.value === 'string' ? act.value : '無';
      const reduction = typeof act.count === 'number' ? act.count : 1;
      out.push({ effectId: eff.effectId, color, reduction });
    }
  }
  return out;
}

/**
 * OPP_LRIG_ATTACK_COST: フィールドに「相手ターン中、条件を満たす場合、対戦相手は《無》を支払わないかぎりルリグでアタックできない」
 * CONTINUOUS効果があれば、追加エナ枚数を返す。
 */
export function collectOppLrigAttackExtraCost(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): number {
  let extraCost = 0;
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  if (ownerState.field.lrig.length > 0) candidates.push(ownerState.field.lrig.at(-1)!);

  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'OPP_LRIG_ATTACK_COST') continue;
      const txt = cardMap.get(cn)?.EffectText ?? '';
      // "《無》《無》を支払わないかぎりルリグでアタックできない" → 2枚
      // "《無》を支払わないかぎりルリグでアタックできない" → 1枚
      const costM = (txt.match(/《無》/g) ?? []).length;
      if (costM > 0) extraCost = Math.max(extraCost, costM);
    }
  }
  return extraCost;
}

/**
 * CENTER_LRIG_COLOR_CHANGE_BLACK / LRIG_LIMIT_UP_AND_COLOR_GAIN / GAIN_LRIG_COLOR / LRIG_LIMIT_MODIFY:
 * フィールドにある常在効果によるルリグ色・リミット変更を収集する。
 * 返値: { extraColors: string[]; limitDelta: number }
 */
export function collectLrigColorAndLimitMods(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): { extraColors: string[]; limitDelta: number } {
  const extraColors = new Set<string>();
  let limitDelta = 0;
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top) candidates.push(top);
  }
  candidates.push(...activeKeyAbilitySources(state));
  // LRIG_LIMIT_UP_AND_COLOR_GAIN はセンタールリグ自身が持つ常在能力。
  const centerLrig = state.field.lrig.at(-1);
  if (centerLrig && !candidates.includes(centerLrig)) candidates.push(centerLrig);

  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, cn)) continue;

      // 直接型: LRIG_LIMIT_MODIFY で自分のリミットを変更
      if (eff.action.type === 'LRIG_LIMIT_MODIFY') {
        const lma = eff.action as import('../types/effects').LrigLimitModifyAction;
        // 🆕`owner:'any'`＝「（お互いのセンタールリグに影響する）」＝自分側にも掛かる（`WXK11-013-E3`）。
        if (lma.owner === 'self' || lma.owner === 'any') limitDelta += lma.delta;
        continue;
      }

      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;

      if (act.id === 'CENTER_LRIG_COLOR_CHANGE_BLACK') {
        extraColors.add('黒');
      }

      if (act.id === 'LRIG_LIMIT_UP_AND_COLOR_GAIN') {
        const spec = act.lrigTypeGain;
        if (!spec) continue; // payload 欠落時は原文や既定値へ倒さない
        limitDelta += spec.limitDelta ?? 0;
        for (const col of spec.colors ?? []) extraColors.add(col);
      }
    }
  }

  // 相手フィールドに CONTINUOUS LRIG_LIMIT_MODIFY owner:'opponent' があれば自分のリミットを修正
  const otherCandidates: string[] = [];
  for (const stack of fieldSigniStacks(otherState)) {
    const top = stack?.at(-1);
    if (top) otherCandidates.push(top);
  }
  // 自分側と同じく、相手のルリグ／有効なキーも常在能力の発生源になる。
  otherCandidates.push(...activeKeyAbilitySources(otherState).filter(cn => !otherCandidates.includes(cn)));
  const otherCenterLrig = otherState.field.lrig.at(-1);
  if (otherCenterLrig && !otherCandidates.includes(otherCenterLrig)) otherCandidates.push(otherCenterLrig);
  for (const cn of otherCandidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action.type !== 'LRIG_LIMIT_MODIFY') continue;
      const lma = eff.action as import('../types/effects').LrigLimitModifyAction;
      // 🆕`'any'`＝お互いに掛かる宣言（対面から見た「相手側」もここで拾う）。
      if (lma.owner !== 'opponent' && lma.owner !== 'any') continue;
      if (!checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, cn)) continue;
      limitDelta += lma.delta;
    }
  }

  return { extraColors: [...extraColors], limitDelta };
}

/**
 * GAIN_LRIG_COLOR: フィールド上の「ルリグが持つ色を得る」CONT効果のシグニCardNumを返す。
 */
export function collectLrigColorInheritSigni(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  const result: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    if (!stack || stack.length === 0) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'GAIN_LRIG_COLOR') result.push(topNum);
    }
  }
  return result;
}

/** MULTI_ACCE_LIMIT のホスト別上限。value:'ALL' は Infinity、旧liveの値なしは印刷本文どおり2。 */
export function collectMultiAcceLimits(
  state: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const stack of fieldSigniStacks(state)) {
    if (!stack || stack.length === 0) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'MULTI_ACCE_LIMIT') {
        const limit = act.value === 'ALL' ? Infinity : (typeof act.value === 'number' ? act.value : 2);
        result.set(topNum, Math.max(result.get(topNum) ?? 1, limit));
      }
    }
    // 🆕2026-12-13（`WXK04-053`・公式FAQ）＝効果で得た「好きな枚数の【アクセ】」。場を離れて戻った札（得た後に場に出た）・
    //   得た後に能力を失った札には効かない。
    const grantT = state.multi_acce_unlimited_while_on_field?.[topNum];
    if (grantT !== undefined && enteredAt(state, topNum) <= grantT && grantSurvives(perCardLossOf(state, topNum), grantT)) {
      result.set(topNum, Infinity);
    }
  }
  return result;
}

/** 後方互換の「複数アクセ可ホスト」一覧。上限の強制には collectMultiAcceLimits を使う。 */
export function collectMultiAcceSigni(
  state: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  return [...collectMultiAcceLimits(state, effectsMap, cardMap, otherState, isOwnerTurn).keys()];
}

/**
 * PREVENT_SELF_DOWN_BY_OPP / PREVENT_SIGNI_DOWN_BY_OPP_ALL / PREVENT_BOUNCE_AND_DOWN_BY_OPP:
 * 対戦相手の効果によるダウンから保護されているシグニのCardNum一覧を返す。
 */
export function collectDownProtectedSigni(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  const protected_ = new Set<string>();

  // ソース候補: フィールド上のシグニ + センタールリグ
  const sourceCandidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    if (stack?.length) sourceCandidates.push(stack[stack.length - 1]);
  }
  if (state.field.lrig.length) sourceCandidates.push(state.field.lrig[state.field.lrig.length - 1]);

  for (const sourceNum of sourceCandidates) {
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;

      // 実アクション: GRANT_PROTECTION with from: ['DOWN'] or ['any']
      if (eff.action.type === 'GRANT_PROTECTION') {
        const gp = eff.action as GrantProtectionAction;
        if (!gp.from?.includes('DOWN') && !gp.from?.includes('any')) continue;
        if (gp.subjectFilter) {
          // subjectFilter に一致する全シグニを保護
          for (const stack of fieldSigniStacks(state)) {
            if (!stack?.length) continue;
            const top = stack[stack.length - 1];
            if (matchesFilter(cardMap.get(top), gp.subjectFilter)) protected_.add(top);
          }
        } else if (gp.target) {
          // target: self count:1 → ソースシグニ自身を保護
          if ((gp.target.owner === 'self' || gp.target.owner === 'any') && gp.target.count === 1) {
            protected_.add(sourceNum);
          }
        }
        continue;
      }

      // 従来 STUB ベースの保護
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;

      if (act.id === 'PREVENT_SELF_DOWN_BY_OPP') {
        protected_.add(sourceNum);
      }

      if (act.id === 'PREVENT_SIGNI_DOWN_BY_OPP_ALL') {
        for (const stack of fieldSigniStacks(state)) {
          if (!stack || stack.length === 0) continue;
          const top = stack[stack.length - 1];
          if (top !== sourceNum) protected_.add(top);
        }
      }

      // WEAPON_SIGNI_PREVENT_DOWN: ウェポンシグニはダウンしない（全ウェポンを保護）
      if (act.id === 'WEAPON_SIGNI_PREVENT_DOWN') {
        for (const stack of fieldSigniStacks(state)) {
          if (!stack?.length) continue;
          const top = stack[stack.length - 1];
          if ((cardMap.get(top)?.CardClass ?? '').includes('ウェポン')) protected_.add(top);
        }
      }

      if (act.id === 'PREVENT_BOUNCE_AND_DOWN_BY_OPP') {
        const card = cardMap.get(sourceNum);
        const txt = card?.EffectText ?? '';
        const storyM = txt.match(/場に他の＜([^＞]+)＞のシグニがあるかぎり/);
        if (storyM) {
          const requiredStory = storyM[1];
          const hasOther = fieldSigniStacks(state).some(s => {
            const top = s?.at(-1);
            if (!top || top === sourceNum) return false;
            return cardMap.get(top)?.CardClass?.includes(requiredStory);
          });
          if (hasOther) protected_.add(sourceNum);
        } else {
          protected_.add(sourceNum);
        }
      }
      // CONTINUOUS GRANT_ABILITY_INNER_TEXT: 「対戦相手の効果によってダウンしない」テキスト検出
      if (act.id === 'GRANT_ABILITY_INNER_TEXT') {
        const card = cardMap.get(sourceNum);
        const txt = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
        const qm = txt.match(/「([^」]+)」(?:の能力)?(?:を得る|として扱う)/);
        if (qm?.[1]?.match(/対戦相手の効果によってダウンしない/)) protected_.add(sourceNum);
      }
    }
  }
  // keyword_grants 経由のダウン保護（AUTO/ACTIVATED で付与）
  for (const stack of fieldSigniStacks(state)) {
    if (!stack?.length) continue;
    const top = stack[stack.length - 1];
    if (state.keyword_grants?.[top]?.includes('__down_protect__')) protected_.add(top);
    // 🆕2026-12-06（§5.8 `WX13-029-E1`④）＝「このターン、あなたのシグニは対戦相手の効果によってダウンしない」
    if (state.signi_down_by_opp_blocked_this_turn) protected_.add(top);
  }
  return [...protected_];
}

/**
 * CONTINUOUS CHARM_PROTECTION（「あなたの＜悪魔＞のシグニがバニッシュされる場合、代わりにそのシグニの【チャーム】1枚をトラッシュに置いてもよい」WX04-052-E1）:
 * state（保護される側）のシグニのうち、(1) signiFilter に一致し、(2) チャームが付いている ものを「チャーム盾」対象として返す。
 * 呼び出し側（バニッシュ各経路）は、これらのシグニがバニッシュされる際にチャーム1枚をトラッシュして場に残す。
 */
export function collectCharmShieldSigni(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): Set<string> {
  // この state にチャーム盾の CONTINUOUS 効果があるか（signiFilter を集める）
  const filters: (import('../types/effects').TargetFilter | undefined)[] = [];
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action?.type !== 'CHARM_PROTECTION') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, top)) continue;
      filters.push((eff.action as import('../types/effects').CharmProtectionAction).signiFilter);
    }
  }
  const shielded = new Set<string>();
  if (filters.length === 0) return shielded;
  state.field.signi.forEach((stack, zi) => {
    const top = stack?.at(-1);
    if (!top) return;
    const hasCharm = (state.field.signi_charms?.[zi] ?? null) !== null;
    if (!hasCharm) return; // チャームがなければ盾にできない
    if (filters.some(f => matchesFilter(cardMap.get(top), f))) shielded.add(top);
  });
  return shielded;
}

/**
 * CONTINUOUS BATTLE_BANISH_PREVENT_LOSE_ABILITY（§3タスク6 D・置換ルール）:
 * 「（このシグニ／あなたの＜C＞のシグニ1体）がバニッシュされる場合、代わりにバニッシュされず、ターン終了時まで、この能力を失う」。
 * state（守られる側＝防御プレイヤー）の場に、victimNum のバニッシュを肩代わりできる source（この能力を失う側）があれば
 * その source instance を返す（無ければ null）。source が既に abilities_removed（能力喪失済み＝同ターン再発動不可）なら対象外。
 * banishPrevent.thisCardOnly＝source 自身のみ守る／banishPrevent.story＝当該クラスの自シグニを守る（source は別カードでも可）。
 * isOwnerTurn＝victim オーナーのターンか（バトルでは常に false＝相手ターン）。呼び出し側は victim を場に残し source を abilities_removed へ積む。
 */
export function collectBanishPreventLoseAbility(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  victimNum: string,
): string | null {
  return collectBanishPreventShield(state, otherState, isOwnerTurn, cardMap, effectsMap, victimNum)?.src ?? null;
}

/** 🆕2026-12-04＝「この能力を失う」は**その能力1つ**（個体×効果）＝`lost_ability_effect_ids_this_turn` に刻むキー。 */
export const banishPreventLostKey = (src: string, effectId: string): string => `${src}::${effectId}`;

/**
 * 🆕2026-12-04＝防いだあと失わせる能力まで返す版。🔴旧＝失うのを `abilities_removed`（そのシグニの**全能力**）で表していた＝
 *   `WX15-010` で得た「次にバニッシュされない」を使うと**印刷の能力まで**ターン終了時まで失っていた（原文は能力を失う記述も無い）、
 *   `WXK04-068` はパワー修正の【常】まで道連れになっていた。
 */
export function collectBanishPreventShield(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  victimNum: string,
): { src: string; effectId: string } | null {
  const lostOne = new Set(state.lost_ability_effect_ids_this_turn ?? []);
  const baseNum = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const victimClass = cardOf(cardMap, victimNum)?.CardClass ?? '';
  const removed = new Set(state.abilities_removed ?? []);
  // 🔴2026-12-26（公式FAQ `WX16-001`）＝**ルリグが持つ盾**も見る（旧＝シグニだけ＝《ドーナＦＯＵＲＴＨ》の【常】が一度も働かなかった）。
  const lrigSources = [state.lrig_abilities_disabled ? undefined : state.field.lrig.at(-1), state.field.assist_lrig_l?.at(-1), state.field.assist_lrig_r?.at(-1)];
  // 同時に何体もバニッシュされるときに守る1体（持ち主が選んだもの）。
  const picked = state.leave_substitute_choices?.[BANISH_SHIELD_PICK];
  for (const src of [...fieldSigniStacks(state).map(stack => stack?.at(-1)), ...lrigSources]) {
    if (!src || removed.has(src)) continue; // 能力喪失済みは再発動不可
    // 🆕**付与された能力も見る**（2026-08-31 続き749・`WX15-010-E1`「あなたのすべての＜武勇＞のシグニは
    //   『【常】：このシグニが**次に**バニッシュされる場合、バニッシュされない。』を得る」）。
    //   🔴印刷カードの `effectsMap` しか見ていなかったので、付与形は**恒久 no-op** だった。
    const grantedBP = [
      ...grantedEffectsOf(state, src),
    ];
    for (const eff of [...(effectsMap.get(src) ?? effectsMap.get(baseNum(src)) ?? []), ...grantedBP.filter(g => !effectsMap.get(src)?.some(x => x.effectId === g.effectId))]) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'BATTLE_BANISH_PREVENT_LOSE_ABILITY' || !act.banishPrevent) continue;
      const bp = act.banishPrevent;
      if (bp.oppTurnOnly && isOwnerTurn) continue; // 「対戦相手のターンの間」＝victim オーナーのターンでは無効
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, src)) continue;
      if (bp.thisCardOnly && src !== victimNum) continue;
      if (bp.story && !victimClass.includes(bp.story)) continue;
      if (!bp.thisCardOnly && picked !== undefined && picked !== victimNum) continue;
      if (lostOne.has(banishPreventLostKey(src, eff.effectId))) continue;
      return { src, effectId: eff.effectId };
    }
  }
  return null;
}

/** 同時に何体もバニッシュされるときに、1体だけ守る盾で守るシグニ（`leave_substitute_choices` のキー）。 */
export const BANISH_SHIELD_PICK = '@banishShield';

/** 同時にバニッシュされる `victims` のうち、1体だけ守る同じ盾が2体以上に掛かっている組（持ち主が1体を選ぶ）。選ぶ必要が無ければ `null`。 */
export function banishShieldContenders(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean, cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>, victims: readonly string[],
): string[] | null {
  if (victims.length < 2) return null;
  const { [BANISH_SHIELD_PICK]: _p, ...rest } = state.leave_substitute_choices ?? {};
  const unpicked = _p === undefined ? state : { ...state, leave_substitute_choices: rest };
  const bySource = new Map<string, string[]>();
  for (const n of victims) {
    const s = collectBanishPreventShield(unpicked, otherState, isOwnerTurn, cardMap, effectsMap, n);
    if (s && s.src !== n) bySource.set(s.src, [...(bySource.get(s.src) ?? []), n]);
  }
  return [...bySource.values()].find(g => g.length > 1) ?? null;
}

/** 防いだ能力を失わせた state（`collectBanishPreventShield` の結果を渡す）。 */
export function consumeBanishPreventShield(state: PlayerState, shield: { src: string; effectId: string }): PlayerState {
  const { [BANISH_SHIELD_PICK]: _picked, ...restChoices } = state.leave_substitute_choices ?? {};
  return { ...state, ...(_picked !== undefined ? { leave_substitute_choices: restChoices } : {}), lost_ability_effect_ids_this_turn: [...(state.lost_ability_effect_ids_this_turn ?? []), banishPreventLostKey(shield.src, shield.effectId)] };
}

/**
 * 🆕§5.3 `O-574`（2026-12-03）＝バトルでバニッシュされないか（「【常】：バニッシュされない」）。
 * 🔴旧実装はバトルの解決（`resolveSigniBattle`）が**この判定を1度もしていなかった**＝印刷・付与を問わず
 *   「バニッシュされない」シグニがバトルで普通にバニッシュされていた（実測・`tmp_battle_immune.ts`）。
 * ⚠受理するのは発生源を問わない保護だけ＝「対戦相手の効果によってバニッシュされない」はバトルを防がない（バトルは効果ではない）。
 * 見る場所は3つ＝①【常】の `GRANT_PROTECTION`（`collectBanishEffectProtectedSigni(..., 'battle')`）
 *   ②期間付与の個体キーワード（`keyword_grants`／`keyword_grants_until_opp_turn` の `バニッシュされない`／`PROTECTION:BANISH:any`）
 *   ③【常】で得ているキーワード（`collectContinuousGrantedKeywords`）。
 */
export function isBattleBanishImmune(
  defNum: string,
  defState: PlayerState,
  atkState: PlayerState,
  isDefTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  turnPhase?: TurnPhase,
): boolean {
  // 🆕2026-12-06（§5.8 `WX05-019`）＝能力を失っていても、失った後に得た「バニッシュされない」は効く。
  const lostDef = (defState.abilities_removed ?? []).includes(defNum);
  const lossDef = directLossOf(defState, atkState, defNum, cardMap);
  const kwBlocks = (kw: string): boolean => {
    if (kw === 'バニッシュされない') return true;
    if (!kw.startsWith('PROTECTION:')) return false;
    const [, fromRaw = '', owner = ''] = kw.split(':');
    const from = fromRaw.split(',').filter(Boolean);
    return (from.includes('BANISH') || from.includes('any')) && (owner === 'any' || owner === '');
  };
  if (aliveGrantedKeywords(defState, defNum, lossDef).some(kwBlocks)) return true;
  if ((collectContinuousGrantedKeywords(defState, atkState, isDefTurn, effectsMap, cardMap)[defNum] ?? []).some(kwBlocks)) return true;
  if (lostDef) return false;
  return collectBanishEffectProtectedSigni(defState, atkState, isDefTurn, effectsMap, cardMap, undefined, 'battle', turnPhase).has(defNum);
}

/**
 * CONTINUOUS GRANT_PROTECTION from=['BANISH'|'any'|'シグニ'|'ルリグ']: 対戦相手の効果バニッシュから保護されているシグニ番号を返す。
 * hasBanishResist の EffectText フォールバックは activeCondition を無視するため、effects.json 登録済みカードはここで評価する。
 */
export function collectBanishEffectProtectedSigni(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  effectivePowers?: Map<string, number>,
  // 🆕§5.3 `O-574`（2026-12-03）＝`'battle'`＝バトルによるバニッシュ。効果ではないので、発生源を問わない保護
  //   （`sourceOwner` が `any`／省略＝「バニッシュされない」）だけを受理する（「対戦相手の効果によって〜」は防がない）。
  effectSourceOwner: 'self' | 'opponent' | 'rule' | 'battle' = 'opponent',
  // 🆕**§5.3 `O-65`＝`activeCondition` のフェイズ限定（`DURING_MAIN_PHASE`／`DURING_ATTACK_PHASE`）を
  // 効かせるために必要**。⚠**渡さないと `checkActiveCondition` が `true` を返す**（過小実行回避の既定）＝
  // 受け皿を JSON に足しても**恒久 no-op** になる（`O-64` で踏んだ「委ね先が読んでいない」型）。
  turnPhase?: TurnPhase,
): Set<string> {
  // activeCondition に実効パワー参照（SELF_POWER_THRESHOLD 等）があると、渡さない限り**表記パワーへ
  // フォールバック**して「バフしても条件が真にならない」過小実行になる（タスク12(cxii)）。
  // 呼び出し元は解決途中のローカル state を渡すので、外から貰えないときは**その state から計算**する
  // （component の memo を使うと1手前の盤面になる）。activeCondition が1つも無ければ計算しない。
  let _powers = effectivePowers;
  const powersOf = (): Map<string, number> =>
    (_powers ??= calcFieldPowers(state, otherState, isOwnerTurn, effectsMap, cardMap));
  const protected_ = new Set<string>();
  // BANISH耐性の宣言元はシグニに限らない（WXEX1-01-E2 はセンタールリグ）。
  const sourceNums = [
    ...fieldSigniStacks(state).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []),
    ...(state.field.lrig.at(-1) ? [state.field.lrig.at(-1)!] : []),
  ];
  for (const sourceNum of sourceNums) {
    // 印刷能力に加え、GRANT_EFFECT でそのシグニへ付与された CONTINUOUS 能力も同じ層で評価する。
    // activeCondition の source は付与元ではなく holder（sourceNum）なので、SELF_POWER_THRESHOLD は
    // 「付与されたこのシグニ」の実効パワーを見る。
    const baseSourceNum = sourceNum.includes('#') ? sourceNum.slice(0, sourceNum.indexOf('#')) : sourceNum;
    const sourceEffects = [
      ...(effectsMap.get(sourceNum) ?? effectsMap.get(baseSourceNum) ?? []),
      ...grantedEffectsOf(state, sourceNum),
    ];
    for (const eff of sourceEffects) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum, powersOf(), undefined, turnPhase)) continue;
      // 「基本パワーはNになり、このシグニはバニッシュされない」は
      // SEQUENCE[POWER_SET, GRANT_PROTECTION]。SEQUENCE は分岐を持たない＝各 step が同時に効いている。
      // 🔴2026-12-21（§5.3 `O-603`）＝旧は `POWER_SET` を含む形だけ＝「【ダブルクラッシュ】と「バニッシュされない」を得る」（`WXEX2-07-E1`）が効いていなかった。
      const protectionActions = eff.action.type === 'SEQUENCE'
        ? eff.action.steps.filter((step): step is GrantProtectionAction => step.type === 'GRANT_PROTECTION')
        : eff.action.type === 'GRANT_PROTECTION' ? [eff.action as GrantProtectionAction] : [];
      for (const gp of protectionActions) {
      // 🔴2026-12-06（§5.8 `WX13-029`）＝ルール処理（power<=0）は**発生源を問わない「バニッシュされない」でも防ぐ**（公式FAQ＝
      //   `WD20-011`・`WXEX2-07`・`WX12-037`「パワー0以下になってもルール処理でバニッシュされず場に残る」）。
      //   旧＝opponent 指定だけを受理し any を弾いていた（向きが逆）。⚠opponent 指定は従来どおり受理（公式の記述が未確認＝変えない）。
      // 効果解決では any または実際の効果オーナーに一致する保護だけを受理する。
      if (effectSourceOwner === 'battle'
        ? (gp.sourceOwner !== undefined && gp.sourceOwner !== 'any')
        : effectSourceOwner === 'rule'
        ? gp.sourceOwner === 'self'
        : gp.sourceOwner !== 'any' && gp.sourceOwner !== effectSourceOwner) continue;
      // bySourceType/bySourceLevel（「レベル2以下のルリグとシグニの効果によって…」等）は
      // 発生源カードを知る効果解決文脈でのみ
      // 評価する（collectBanishBySourceProtectedSigni）。バトル・他コンテキストの本コレクタでは適用しない。
      if (gp.bySourceType || gp.bySourceLevel !== undefined) continue;
      if (!gp.from?.includes('BANISH') && !gp.from?.includes('any')) continue;
      if (gp.subjectFilter) {
        for (const s2 of fieldSigniStacks(state)) {
          const top2 = s2?.at(-1);
          if (top2 && (!gp.subjectFilter.excludeSelf || top2 !== sourceNum)
              && matchesFilter(cardMap.get(top2), gp.subjectFilter)) protected_.add(top2);
        }
      } else if (gp.target?.owner === 'self' && gp.target?.count === 1) {
        protected_.add(sourceNum);
      } else if (gp.target?.owner === 'self' && gp.target?.count === 'ALL') {
        for (const s2 of fieldSigniStacks(state)) {
          const top2 = s2?.at(-1);
          // 🔴2026-12-21＝「あなたの＜宝石＞のシグニは」の絞り込みも見る（`WXEX2-07-E1`）。
          if (top2 && (!gp.target.filter || matchesFilter(cardMap.get(top2), gp.target.filter))) protected_.add(top2);
        }
      } else if (gp.target?.owner === 'any' && gp.target?.count === 'ALL') {
        // 🆕**§5.3 `O-66`②：「シグニは〜されない」＝両プレイヤーのシグニ**（`WXEX2-44-E1`）。
        // 自分側の宣言なので、ここでは自分側の全シグニを守る（相手側は下の第2ループが守る）。
        for (const s2 of fieldSigniStacks(state)) {
          const top2 = s2?.at(-1);
          if (top2) protected_.add(top2);
        }
      }
      }
    }
  }
  // 🆕**§5.3 `O-66`②：宣言元が**相手側**にある「両プレイヤーのシグニ」保護**（`WXEX2-44-E1`）。
  // ⚠この関数は本来「`state` 側の宣言が `state` 側のシグニを守る」形しか見ないので、
  //   相手の盤面に立っている宣言は**永久に届かなかった**（`count:1` 潰れと合わせて原文の 1/6 に縮んでいた）。
  // ⚠`activeCondition` は**宣言元の側から**評価する＝`state`/`otherState` と `isOwnerTurn` を入れ替える
  //   （`DURING_MAIN_PHASE {owner:'opponent'}` は宣言元コントローラーから見た「対戦相手の」なので、
  //   入れ替えを忘れると条件が反転して「守るべきでないときに守る」）。
  {
    const otherSourceNums = [
      ...fieldSigniStacks(otherState).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []),
      ...(otherState.field.lrig.at(-1) ? [otherState.field.lrig.at(-1)!] : []),
    ];
    let _otherPowers: Map<string, number> | undefined;
    const otherPowersOf = (): Map<string, number> =>
      (_otherPowers ??= calcFieldPowers(otherState, state, !isOwnerTurn, effectsMap, cardMap));
    for (const sourceNum of otherSourceNums) {
      for (const eff of (effectsMap.get(sourceNum) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const gp = eff.action.type === 'GRANT_PROTECTION' ? eff.action as GrantProtectionAction : undefined;
        if (!gp) continue;
        if (gp.target?.owner !== 'any' || gp.target?.count !== 'ALL') continue;
        if (effectSourceOwner === 'battle'
          ? (gp.sourceOwner !== undefined && gp.sourceOwner !== 'any')
          : effectSourceOwner === 'rule'
          ? gp.sourceOwner === 'self'
          : gp.sourceOwner !== 'any' && gp.sourceOwner !== effectSourceOwner) continue;
        if (gp.bySourceType || gp.bySourceLevel !== undefined) continue;
        if (!gp.from?.includes('BANISH') && !gp.from?.includes('any')) continue;
        if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, sourceNum, otherPowersOf(), undefined, turnPhase)) continue;
        for (const s2 of fieldSigniStacks(state)) {
          const top2 = s2?.at(-1);
          if (top2) protected_.add(top2);
        }
      }
    }
  }
  // AUTO/ACTIVATED の集合耐性は field_grants_active に保護キーワードとして保持される。
  // filter は activeFieldGrantKeywordsForSigni が毎回評価するため、付与後に場へ出たシグニも対象になる。
  const fieldKeywordBlocks = (keyword: string): boolean => {
    // 🆕2026-12-06（§5.8 `WX13-029-E1`①）＝「このターン、あなたのシグニはバニッシュされない」＝場レベルの素の「バニッシュされない」は
    //   発生源を問わない（バトル・ルール処理も含む＝個体付与の `hasBanishResist` と同じ扱い）。
    if (keyword === 'バニッシュされない') return true;
    if (!keyword.startsWith('PROTECTION:')) return false;
    const [, fromRaw = '', owner = ''] = keyword.split(':');
    const from = fromRaw.split(',').filter(Boolean);
    if (!from.includes('BANISH') && !from.includes('any')) return false;
    return effectSourceOwner === 'battle'
      ? owner === 'any' || owner === ''
      : effectSourceOwner === 'rule'
      ? owner !== 'self'
      : owner === 'any' || owner === effectSourceOwner;
  };
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top && activeFieldGrantKeywordsForSigni(state, otherState, top, cardMap).some(fieldKeywordBlocks)) {
      protected_.add(top);
    }
  }
  // PREVENT_SELF_MOVE_BY_OPP: バニッシュも含む場移動禁止（STUB）
  for (const stack of fieldSigniStacks(state)) {
    if (!stack?.length) continue;
    const sn = stack[stack.length - 1];
    for (const eff of (effectsMap.get(sn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sn, powersOf(), undefined, turnPhase)) continue;
      const a = eff.action as import('../types/effects').StubAction;
      if (a.type === 'STUB' && a.id === 'PREVENT_SELF_MOVE_BY_OPP') protected_.add(sn);
    }
  }
  return protected_;
}

/**
 * collectBanishBySourceProtectedSigni: GRANT_PROTECTION で from に 'BANISH' を持ち、bySourceType（発生源カード種別）
 * または bySourceLevel（発生源カードの表記レベル）が指定されたシグニのうち、いま解決中の効果ソースが
 * 両方の制約に一致する場合のみ、バニッシュ保護される
 * シグニ番号を返す（「対戦相手のシグニの効果によってバニッシュされない」WXK04-064 等）。
 * バトルやルール処理（power≤0）はソース種別を持たないため発火しない＝原文の「シグニとのバトル…はバニッシュされる」と整合。
 * 呼び出し側で otherBanishProtectedNums に union する（バニッシュ軸のみ。バウンス/ダウン等は保護しない）。
 */
export function collectBanishBySourceProtectedSigni(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  sourceCardType: string,
  sourceCardNum?: string,
): Set<string> {
  const protected_ = new Set<string>();
  const srcType = sourceCardType ?? '';
  const baseSourceNum = sourceCardNum?.includes('#')
    ? sourceCardNum.slice(0, sourceCardNum.indexOf('#'))
    : sourceCardNum;
  const sourceCard = baseSourceNum ? cardMap.get(baseSourceNum) : undefined;
  const sourceLevel = Number.parseInt(sourceCard?.Level ?? '', 10);
  const srcIsSigni = srcType.includes('シグニ') || srcType.includes('レゾナ');
  const srcIsLrig = srcType.includes('ルリグ');
  const srcIsSpell = srcType.includes('スペル');
  // 🔴2026-12-06（§5.8 `WX12-018`）＝**ピース・キーはアーツではない**（別のカード種別）。原文も「キーとアーツの効果を受けない」
  //   （`WXEX1-37`）と書き分けている。旧＝アーツに含めていた＝「アーツ以外の効果を受けない」がピース・キーの効果を通し、
  //   「アーツの効果を受けない」がピース・キーの効果まで遮っていた。
  const srcIsArts = srcType.includes('アーツ');
  const srcIsPiece = srcType.includes('ピース');
  const srcIsKey = srcType.includes('キー');
  const matchesSource = (types: GrantProtectionAction['bySourceType']): boolean => {
    if (!types) return true;
    const list = Array.isArray(types) ? types : [types];
    return list.some(t => (t === 'シグニ' && srcIsSigni) || (t === 'ルリグ' && srcIsLrig)
      || (t === 'スペル' && srcIsSpell) || (t === 'アーツ' && srcIsArts)
      || (t === 'ピース' && srcIsPiece) || (t === 'キー' && srcIsKey));
  };
  const matchesSourceLevel = (level: GrantProtectionAction['bySourceLevel']): boolean => {
    if (level === undefined) return true;
    // Level 未定義・非数値のカードは、レベル制限つき保護へ誤って入れない（fail closed）。
    if (!Number.isFinite(sourceLevel)) return false;
    if (typeof level === 'number') return sourceLevel === level;
    if (level.min !== undefined && sourceLevel < level.min) return false;
    if (level.max !== undefined && sourceLevel > level.max) return false;
    return true;
  };
  const sourceConstraintsMatch = (
    bySourceType: GrantProtectionAction['bySourceType'],
    bySourceLevel: GrantProtectionAction['bySourceLevel'],
  ): boolean => matchesSource(bySourceType) && matchesSourceLevel(bySourceLevel);
  const sourceNums = [
    ...fieldSigniStacks(state).flatMap(stack => stack?.at(-1) ? [stack.at(-1)!] : []),
    ...(state.field.lrig.at(-1) ? [state.field.lrig.at(-1)!] : []),
  ];
  for (const sourceNum of sourceNums) {
    if (!sourceNum) continue;
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action.type !== 'GRANT_PROTECTION') continue;
      const gp = eff.action as import('../types/effects').GrantProtectionAction;
      if ((!gp.bySourceType && gp.bySourceLevel === undefined) || !gp.from?.includes('BANISH')) continue;
      if (gp.sourceOwner && gp.sourceOwner !== 'opponent' && gp.sourceOwner !== 'any') continue;
      if (!sourceConstraintsMatch(gp.bySourceType, gp.bySourceLevel)) continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
      if (gp.subjectFilter) {
        for (const s2 of fieldSigniStacks(state)) {
          const top2 = s2?.at(-1);
          if (top2 && (!gp.subjectFilter.excludeSelf || top2 !== sourceNum)
              && matchesFilter(cardMap.get(top2), gp.subjectFilter)) protected_.add(top2);
        }
      } else if (gp.target?.count === 'ALL') {
        for (const s2 of fieldSigniStacks(state)) { const top2 = s2?.at(-1); if (top2) protected_.add(top2); }
      } else {
        protected_.add(sourceNum); // target self count:1 → このシグニ
      }
    }
  }

  // AUTO/ACTIVATED で付与された同じ保護語彙。execGrantProtection が制約を専用キーワードへ
  // JSON保存するため、通常の PROTECTION:BANISH（全発生源）経路へは流さずここで同じ判定を行う。
  const grantedMatches = (keyword: string): boolean => {
    const prefix = 'PROTECTION_BY_SOURCE:';
    if (!keyword.startsWith(prefix)) return false;
    try {
      const grant = JSON.parse(keyword.slice(prefix.length)) as Pick<GrantProtectionAction,
        'from' | 'sourceOwner' | 'bySourceType' | 'bySourceLevel'>;
      if (!grant.from?.includes('BANISH')) return false;
      if (grant.sourceOwner && grant.sourceOwner !== 'opponent' && grant.sourceOwner !== 'any') return false;
      return sourceConstraintsMatch(grant.bySourceType, grant.bySourceLevel);
    } catch {
      return false;
    }
  };
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top && aliveGrantedKeywords(state, top, directLossOf(state, otherState, top, cardMap)).some(grantedMatches)) protected_.add(top);
  }
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top && activeFieldGrantKeywordsForSigni(state, otherState, top, cardMap).some(grantedMatches)) protected_.add(top);
  }
  return protected_;
}

/**
 * collectForcedFrontAttackZones: 「この正面のシグニは可能ならばアタックしなければならない」（FORCE_FRONT_SIGNI_ATTACK）。
 * viewerState（いまアタックフェイズのプレイヤー）の各シグニゾーンのうち、対戦相手 ownerState の正面シグニが
 * この CONTINUOUS 効果を持つために強制アタック対象となるゾーン番号の集合を返す。
 * 盤面は左右反転するため、ownerState のゾーン zi の正面は viewerState のゾーン (2 - zi)。
 */
export function collectForcedFrontAttackZones(
  viewerState: PlayerState,
  ownerState: PlayerState,
  isViewerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): Set<number> {
  const zones = new Set<number>();
  for (let zi = 0; zi < ownerState.field.signi.length; zi++) {
    const hostTop = ownerState.field.signi[zi]?.at(-1);
    if (!hostTop) continue;
    const frontZi = 2 - zi;
    if (!viewerState.field.signi[frontZi]?.at(-1)) continue; // 正面にシグニがいなければ対象なし
    for (const eff of (effectsMap.get(hostTop) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action.type !== 'FORCE_FRONT_SIGNI_ATTACK') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, viewerState, !isViewerTurn, cardMap, hostTop)) continue;
      zones.add(frontZi);
    }
  }
  return zones;
}

/**
 * 🆕2026-12-05（レガシー Lv4/5 確認・`WX19-077`）＝「対戦相手の感染状態のシグニはアップフェイズにアップしない」。
 *
 * アップフェイズを迎える `recipient` の各シグニゾーンのうち、**このアップフェイズでアップしない**ゾーン（感染状態＝【ウィルス】と同じゾーン）。
 * 🔴**凍結ではない**＝旧は CONTINUOUS `FREEZE{infected}` で感染シグニを常に**凍結状態**にしていた＝
 *   「凍結状態のシグニ」を参照する効果（`WXEX1-30` のトラッシュ置換など）まで当たり、
 *   ウィルスが取り除かれても凍結が次のアップフェイズまで残ってアップしなかった。
 *   ⇒ **アップフェイズの時点の感染状態**だけで決める（`applyUpPhaseToField` の第3引数へ渡す）。
 * ⚠宣言の持ち主（`other`）は**ターンプレイヤーではない**側（アップフェイズは `recipient` のターン）。
 */
export function collectInfectedNoUpZones(
  recipient: PlayerState,
  other: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): boolean[] {
  const none = recipient.field.signi.map(() => false);
  if (other.all_cont_effects_negated) return none;
  const removed = collectContinuousAbilitiesRemovedSigni(other, recipient, false, effectsMap, cardMap, '常');
  const active = fieldSigniStacks(other).some(stack => {
    const top = stack?.at(-1);
    if (!top || removed.has(top)) return false;
    return (effectsMap.get(top) ?? effectsMap.get(top.split('#')[0]) ?? []).some(eff =>
      eff.effectType === 'CONTINUOUS'
      && eff.action.type === 'STUB' && (eff.action as import('../types/effects').StubAction).id === 'INFECTED_NO_UP'
      && checkActiveCondition(eff.activeCondition, other, recipient, false, cardMap, top));
  });
  if (!active) return none;
  return recipient.field.signi.map((stack, zi) => !!stack?.length && (recipient.field.signi_virus?.[zi] ?? 0) > 0);
}

/** resolveForcedSigniAttack の結果。`forced=false` のとき `infectedOnly` は意味を持たない。 */
export interface ForcedSigniAttackResult {
  /** viewerState のシグニが「可能ならばアタックしなければならない」か。 */
  forced: boolean;
  /** 強制対象が感染状態のシグニだけか（WX16-047）。強制源が1つでも全体強制なら false。 */
  infectedOnly: boolean;
}

/**
 * resolveForcedSigniAttack: 「（対戦相手の）シグニは可能ならばアタックしなければならない」を**1か所で**解決する。
 *
 * ⚠**軸が2本ある**のが要点。
 *  - (1) ターン限定フラグ `must_attack_signi` … 【起】【出】の `FORCE_SIGNI_ATTACK` を `execForceSigniAttack` が
 *        立てる（WXK01-035／WXDi-P08-010／WX15-003／WXEX2-19／WX16-047）。
 *  - (2) 印字/付与の **CONTINUOUS** `FORCE_SIGNI_ATTACK` … こちらは**実行されない**（CONTINUOUS は宣言型で
 *        `executeAction` を通らない）ため、フラグは永久に立たない。**読む側がここで拾わないと恒久 no-op** になる。
 *        実際 `WD07-004-E1`／`WX14-018-E1`／`WX20-Re07〜09-E1`（＋復活させた `WX12-010-E1`）の【常】は
 *        live に構造としては入っているのに engine のどこからも読まれていなかった（§6.4「強制アタック機構」）。
 *
 * ⚠**呼び出し元は必ずこの関数を使う**（フラグを直接読まない）。フラグだけを見ると【常】が効かず、
 *   CONTINUOUS だけを見ると【起】由来が効かない、という軸ズレが即座に発生する。
 *
 * 走査軸は「印字（シグニ＋センター/アシストルリグ）＋付与2ストア」。付与ストアを見ないと
 * `GRANT_EFFECT` で配られた【常】が落ちる（`effectsMap` には載らないため）。
 *
 * @param viewerState 強制されるか判定したいプレイヤー（＝いまアタックする側）
 */
export function resolveForcedSigniAttack(
  viewerState: PlayerState,
  opponentState: PlayerState,
  isViewerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): ForcedSigniAttackResult {
  let forced = false;
  let infectedOnly = true; // 「全ての強制源が感染限定」のときだけ true で返す

  const note = (isInfectedOnly: boolean) => {
    forced = true;
    if (!isInfectedOnly) infectedOnly = false;
  };

  // 軸(1) ターン限定フラグ
  if (viewerState.must_attack_signi) note(viewerState.must_attack_infected_only ?? false);

  // 軸(2) CONTINUOUS（印字＋付与）
  const scan = (holder: PlayerState, other: PlayerState, isHolderTurn: boolean, holderIsViewer: boolean) => {
    // holder の能力が viewer を強制するのは、holder 自身が viewer なら targetOwner:'self'、
    // holder が対戦相手なら targetOwner:'opponent' のときだけ。
    const wantOwner = holderIsViewer ? 'self' : 'opponent';
    const consider = (hostNum: string, effects: readonly import('../types/effects').CardEffect[]) => {
      for (const eff of effects) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').ForceSigniAttackAction;
        if (act?.type !== 'FORCE_SIGNI_ATTACK') continue;
        if (act.thisCardOnly) continue;   // そのシグニだけの強制＝`collectGainedForcedSigni`
        if ((act.targetOwner ?? 'opponent') !== wantOwner) continue;
        if (!checkActiveCondition(eff.activeCondition, holder, other, isHolderTurn, cardMap, hostNum)) continue;
        note(act.infectedOnly ?? false);
      }
    };
    for (const stack of fieldSigniStacks(holder)) {
      const top = stack?.at(-1);
      if (!top) continue;
      consider(top, [
        ...(effectsMap.get(top) ?? []),
        ...grantedEffectsOf(holder, top),
      ]);
    }
    // ルリグ側（この文型の印字は大半がルリグ＝WX14-018／WX20-Re07〜09／WD07-004）。
    // 能力消失（lrig_abilities_disabled）で丸ごと落ちるのは scanLrigSelfBlocks と同じ扱い。
    if (!centerLrigAbilitiesLost(holder)) {
      for (const top of lrigZoneTops(holder.field)) {
        if (!top) continue;
        consider(top, [
          ...(effectsMap.get(top) ?? []),
          ...grantedEffectsOf(holder, top),
        ]);
      }
    }
  };
  scan(viewerState, opponentState, isViewerTurn, true);
  scan(opponentState, viewerState, !isViewerTurn, false);

  return { forced, infectedOnly: forced && infectedOnly };
}

/** 🆕2026-12-22（§5.3 `O-605`・`WX16-047-E1`）＝「【常】：可能ならばアタックしなければならない。」を**得ている**シグニ（自分だけに掛かる強制）。 */
export function collectGainedForcedSigni(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): string[] {
  const removed = collectContinuousAbilitiesRemovedSigni(state, otherState, isOwnerTurn, effectsMap, cardMap, '常');
  return fieldSigniStacks(state).flatMap(stack => {
    const top = stack?.at(-1);
    return top && survivingEffects(removed, top, grantedEffectsOf(state, top)).some(e => e.effectType === 'CONTINUOUS'
      && e.action.type === 'FORCE_SIGNI_ATTACK' && !!e.action.thisCardOnly) ? [top] : [];
  });
}

/**
 * 場に出た viewerState のシグニ自身の【出】を、場の【常】が抑止するか。
 * CONTINUOUS は executeAction を通らないため、印字＋付与2ストアを収集地点から宣言走査する。
 */
export function isSigniOnPlaySuppressedByContinuous(
  placedInstanceId: string,
  viewerState: PlayerState,
  opponentState: PlayerState,
  isViewerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): boolean {
  const baseCardNum = (id: string): string => {
    const hash = id.indexOf('#');
    return hash > 0 ? id.slice(0, hash) : id;
  };
  const placedCard = cardMap.get(baseCardNum(placedInstanceId));
  if (!placedCard) return false;

  const scan = (holder: PlayerState, other: PlayerState, isHolderTurn: boolean, holderIsViewer: boolean): boolean => {
    const wantOwner = holderIsViewer ? 'self' : 'opponent';
    // 🔴2026-12-06（§5.8 `WX14-023-E1`）＝能力を失った宣言者は宣言しない。
    const lost = new Set(holder.abilities_removed ?? []);
    for (const stack of fieldSigniStacks(holder)) {
      const top = stack?.at(-1);
      if (!top) continue;
      const base = baseCardNum(top);
      if (lost.has(top) || lost.has(base)) continue;
      const printed = effectsMap.get(top) ?? effectsMap.get(base) ?? [];
      for (const eff of [...printed, ...grantedEffectsOf(holder, top)]) {
        if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'BLOCK_ACTION') continue;
        const block = eff.action as import('../types/effects').BlockActionAction;
        if (block.actionId !== 'ON_PLAY_ABILITY' || block.target.type !== 'SIGNI') continue;
        if (block.target.owner !== wantOwner) continue;
        if (!checkActiveCondition(eff.activeCondition, holder, other, isHolderTurn, cardMap, top)) continue;
        if (!matchesFilter(placedCard, block.target.filter)) continue;
        return true;
      }
    }
    return false;
  };

  return scan(viewerState, opponentState, isViewerTurn, true)
    || scan(opponentState, viewerState, !isViewerTurn, false);
}

/**
 * collectEffectImmuneSigni: 「対戦相手の、ルリグ／シグニ（等）の効果を受けない」完全効果耐性を持つシグニを返す。
 * GRANT_PROTECTION の from に source-type トークン（ルリグ/シグニ/スペル/アーツ）または 'any'、もしくは
 * fromAll(+exceptSource) を持つCONT効果を対象とし、いま解決中の効果のソースカード種別 `sourceCardType` が
 * 耐性対象に該当する場合のみ、保護シグニを返す。
 *
 * 返り値は呼び出し側で各保護セット（バニッシュ/バウンス/ダウン/トラッシュ/能力消失/能力付与）に union する。
 * これにより「効果を受けない」を既存の個別保護パスへ一括反映し、対象種別（ルリグ/シグニ）のみを遮断する。
 *
 * - state:          保護対象プレイヤー（耐性シグニを持つ側）
 * - opponentState:  効果ソース側（= state の対戦相手）
 * - isOwnerTurn:    state 視点での自ターンか（activeCondition 評価用）
 * - sourceCardType: 解決中効果のソースカードの CardType（'シグニ'/'ルリグ'/'スペル'/'アーツ'/'アシストルリグ' 等）
 */
export function collectEffectImmuneSigni(
  state: PlayerState,
  opponentState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
  sourceCardType: string,
  sourceCardNum?: string,
  sourceEffectType?: import('../types/effects').CardEffect['effectType'],
  effectivePowers?: Map<string, number>,
): Set<string> {
  // タスク12(cxii) と同じ穴＝`activeCondition` に実効パワー参照（`SELF_POWER_THRESHOLD` 等）があると、
  // powers を渡さない限り**表記パワーへフォールバック**して「バフしても耐性が付かない」過小実行になる。
  // (cxii) では耐性系のうち `collectBanishEffectProtectedSigni`（バニッシュ軸）だけを直しており、
  // **汎用の効果耐性を読むこの関数は残っていた**（当時 live 母集団が0件だったため）。
  // `WX09-019`（表記パワー**0**／「パワーが14000以上であるかぎり対戦相手のアーツの効果を受けず」）で顕在化。
  let _powers = effectivePowers;
  const powersOf = (): Map<string, number> =>
    (_powers ??= calcFieldPowers(state, opponentState, isOwnerTurn, effectsMap, cardMap));
  // 実効レベル（`SELF_LEVEL_THRESHOLD`。タスク12(cxvii)）＝`WX20-Re18`「レベルが5以上であるかぎり
  // 対戦相手の効果を受けない」は**表記レベル2**なので、渡さないと一生 false になる。
  let _levels: Map<string, number> | undefined;
  const levelsOf = (): Map<string, number> =>
    (_levels ??= calcSigniLevels(state, opponentState, effectsMap, cardMap));
  const immune = new Set<string>();
  const srcType = sourceCardType ?? '';
  // sourceCostMin（「コストの合計がN以上の、アーツとスペルの効果を受けない」WX15-031）判定用に
  // 解決中ソースカードの使用コスト合計を求める（《色×N》の合計・コイン除く＝matchesFilter.costMin と同基準）。
  // 🆕2026-12-05＝**個体番号を先に引く**（個体ごとの色＝《レゾネーター》の写し・《白羅星　ウラヌス》の白化はそこに載る）。
  const srcCard = sourceCardNum
    ? cardMap.get(sourceCardNum) ?? cardMap.get(sourceCardNum.includes('#') ? sourceCardNum.slice(0, sourceCardNum.indexOf('#')) : sourceCardNum)
    : undefined;
  // アシストルリグも「ルリグ」の効果。レゾナはシグニ扱い。
  const srcIsLrig = srcType.includes('ルリグ');
  const srcIsSigni = srcType.includes('シグニ') || srcType.includes('レゾナ');
  const srcIsSpell = srcType.includes('スペル');
  // 🔴2026-12-06（§5.8 `WX12-018`）＝**ピース・キーはアーツではない**（別のカード種別）。原文も「キーとアーツの効果を受けない」
  //   （`WXEX1-37`）と書き分けている。旧＝アーツに含めていた＝「アーツ以外の効果を受けない」がピース・キーの効果を通し、
  //   「アーツの効果を受けない」がピース・キーの効果まで遮っていた。
  const srcIsArts = srcType.includes('アーツ');
  const srcIsPiece = srcType.includes('ピース');
  const srcIsKey = srcType.includes('キー');

  const sourceMatches = (from: string[] | undefined): boolean => {
    if (!from) return false;
    if (from.includes('any')) return true;
    if (srcIsLrig && from.includes('ルリグ')) return true;
    if (srcIsSigni && from.includes('シグニ')) return true;
    if (srcIsSpell && from.includes('スペル')) return true;
    if (srcIsArts && from.includes('アーツ')) return true;
    if (srcIsPiece && from.includes('ピース')) return true;
    if (srcIsKey && from.includes('キー')) return true;
    return false;
  };
  const exceptMatches = (ex: { sourceType: string } | undefined): boolean => {
    if (!ex) return false;
    return (ex.sourceType === 'ルリグ' && srcIsLrig)
      || (ex.sourceType === 'シグニ' && srcIsSigni)
      || (ex.sourceType === 'スペル' && srcIsSpell)
      || (ex.sourceType === 'アーツ' && srcIsArts)
      || (ex.sourceType === 'ピース' && srcIsPiece)
      || (ex.sourceType === 'キー' && srcIsKey);
  };

  // CONTINUOUS の SEQUENCE は各 step が同時に常在する。POWER_MODIFY 側は既に再帰抽出する一方、
  // 効果耐性だけ action 直下に限定されていたため、引用能力内の複合【常】で保護節が不発になっていた。
  // CONDITIONAL/CHOOSE は分岐条件の評価が必要なので、ここでは意味が自明な SEQUENCE だけを再帰する。
  const EFFECT_SOURCE_TYPES: ReadonlySet<string> = new Set(['シグニ', 'スペル', 'アーツ', 'ルリグ', 'ピース', 'キー']);
  const extractGrantProtections = (action: EffectAction, insideSequence = false): GrantProtectionAction[] => {
    if (action.type === 'GRANT_PROTECTION') {
      const gp = action as GrantProtectionAction;
      if (!insideSequence) return [gp];
      // 🔴2026-12-21（§5.3 `O-603`）＝「パワーは＋Nされ、対戦相手の**スペル／アーツ／ルリグ**の効果を受けない」も読む。
      //   旧＝発生源が「シグニ」の2つの形だけを許していた＝`SP27-002-E2`・`WXK03-041-CB-E1`・`WXK05-035-E1`・`WXEX1-31-E1` の耐性が効いていなかった。
      //   ⚠`BANISH`／`DOWN` など処理の種類を指す `from` はこの収集器の対象外（それぞれの保護の収集器が読む）。
      return gp.from?.every(f => EFFECT_SOURCE_TYPES.has(f)) ? [gp] : [];
    }
    if (action.type === 'SEQUENCE') {
      return (action as import('../types/effects').SequenceAction).steps.flatMap(step => extractGrantProtections(step, true));
    }
    return [];
  };

  // 実効色（`COLOR_INHERIT` 等の追加色）＝`sourceSharedColorWithSelf` の判定に要る。遅延評価。
  let _selfExtraColors: Map<string, string[]> | undefined;
  const selfExtraColors = (): Map<string, string[]> =>
    (_selfExtraColors ??= collectFieldSigniExtraColors(state, cardMap, effectsMap, opponentState, isOwnerTurn));

  const collectFromCard = (sourceNum: string): void => {
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const protections = extractGrantProtections(eff.action);
      if (protections.length === 0) continue;
      if (!checkActiveCondition(eff.activeCondition, state, opponentState, isOwnerTurn, cardMap, sourceNum,
                                eff.activeCondition ? powersOf() : undefined, undefined, undefined,
                                eff.activeCondition ? levelsOf() : undefined)) continue;
      for (const gp of protections) {
        if (gp.sourceOwner && gp.sourceOwner !== 'opponent' && gp.sourceOwner !== 'any') continue;

        // 🆕**§5.3 `O-284`（2026-09-08）＝「自身以外の効果を受けない」の identity 例外。**
        //   ⚠`exceptSource`（型限定）では表せない＝同じ型の**別カード**まで通してしまう。
        //   ⚠両方に instance id（`CardNum#N`）がある実機形は完全一致で比べる。
        //     base 化だけで比べると、同名の別コピー（#1 / #2）まで「自身」に化けて素通りする。
        //     片方が base 番号だけの旧経路では互換のため base 比較へフォールバックする。
        const sourceHasInstance = sourceCardNum?.includes('#') ?? false;
        const holderHasInstance = sourceNum.includes('#');
        const isSelfSource = !!sourceCardNum && (sourceHasInstance && holderHasInstance
          ? sourceCardNum === sourceNum
          : sourceCardNum.split('#')[0] === sourceNum.split('#')[0]);
        if (gp.exceptSelfSource && isSelfSource) continue;

        // この解決中のソース種別が耐性対象に含まれるか判定
        const blocked = gp.fromAll
          ? !exceptMatches(gp.exceptSource)
          : sourceMatches(gp.from);
        if (!blocked) continue;

        // sourceCostMin: 解決中ソースカード（アーツ/スペル）の使用コスト合計が閾値未満なら保護しない（WX15-031）
        if (gp.sourceCostMin !== undefined && !matchesFilter(srcCard, { costMin: gp.sourceCostMin })) continue;

        // sourceFilter: 解決中ソースカードの属性が指定フィルタに非マッチなら保護しない（WXEX2-36 ライズアイコン非所持／WXK11-021 LB非所持）
        if (gp.sourceFilter && !matchesFilter(srcCard, gp.sourceFilter)) continue;
        if (gp.sourceEffectType && gp.sourceEffectType !== sourceEffectType) continue;
        if (gp.sourceEffectTypeNot && gp.sourceEffectTypeNot === sourceEffectType) continue;

        // 🆕`sourceSharedColorWithSelf`＝「**自身と共通する色を持つ**対戦相手のシグニの効果を受けない」
        //   （`WX11-032`・2026-08-27 Sheet1 B13）。無いと**全相手シグニからの無条件保護**になる。
        // ⚠色は**実効色**（印刷色＋`COLOR_INHERIT` 等）で見る＝`WX11-032` は自身の色がエナ依存なので
        //   印刷色だけで見ると保護が実際より薄くなる。
        // ⚠**発生源カードが引けないときは保護しない**（fail-closed）＝引けない＝共通色を確かめられない。
        if (gp.sourceSharedColorWithSelf) {
          const srcColors = new Set([...(srcCard?.Color ?? '')].filter(c => '白赤青緑黒'.includes(c)));
          if (srcColors.size === 0) continue;
          const selfPrinted = cardMap.get(sourceNum)?.Color ?? '';
          const selfColors = new Set([...selfPrinted].filter(c => '白赤青緑黒'.includes(c)));
          for (const c of (selfExtraColors().get(sourceNum) ?? [])) selfColors.add(c);
          if (![...srcColors].some(c => selfColors.has(c))) continue;
        }

        // 保護対象シグニを収集
        if (gp.subjectFilter) {
          const subjState = gp.subjectOwner === 'opponent' ? opponentState : state;
          // カード属性（matchesFilter）に加えゾーン状態（isDown/isDrive 等）も honor する（WXK04-002 血晶武装シグニ保護）。
          // excludeSelf（「あなたの他のレゾナ」WX13-005A）は付与元シグニ自身を除外する。
          fieldSigniStacks(subjState).forEach((s2, zi2) => {
            const top2 = s2?.at(-1);
            if (!top2) return;
            if (gp.subjectFilter?.excludeSelf && top2 === sourceNum) return;
            // 🆕2026-12-06（§5.8 `WX05-024-E2`「あなたのパワー15000以上のシグニは」）＝パワーの範囲は**実効パワー**で見る。
            //   旧＝印刷パワーで判定＝自分の効果で15000に上がったシグニが守られず、下がったシグニが守られたままだった（live はこの1効果）。
            const subjPower = gp.subjectFilter?.powerRange ? (subjState === state ? powersOf() : calcFieldPowers(subjState, state, !isOwnerTurn, effectsMap, cardMap)).get(top2) : undefined;
            const subjCard = cardMap.get(top2);
            const subjCardP = subjCard && subjPower !== undefined ? { ...subjCard, Power: subjPower === Infinity ? "∞" : String(subjPower) } : subjCard;
            if (matchesFilter(subjCardP, gp.subjectFilter) && matchesStateFilter(subjState, zi2, gp.subjectFilter, cardMap)) immune.add(top2);
          });
        } else if (gp.target) {
          // target ベース（一時付与でない CONT は稀）: self/any count:1 → このシグニ自身
          if ((gp.target.owner === 'self' || gp.target.owner === 'any')) immune.add(sourceNum);
        } else {
          immune.add(sourceNum);
        }
      }
    }
  };

  // Share the exact GRANT_PROTECTION evaluation between signi hosts and the
  // center-lrig host. A target-less protection adds only its own sourceNum.
  for (const stack of fieldSigniStacks(state)) {
    const sourceNum = stack?.at(-1);
    if (sourceNum) collectFromCard(sourceNum);
  }
  const lrigTop = state.field.lrig?.at(-1);
  if (lrigTop) collectFromCard(lrigTop);

  // 一時付与（AUTO/ACTIVATED/スペル）の効果耐性: keyword_grants / keyword_grants_until_opp_turn の
  // 'PROTECTION:<種別>:<owner>' を読み、解決中ソース種別が該当する場の自シグニ／センタールリグを免疫に加える。
  // （WX04-064「あなたのセンタールリグとあなたのシグニはアーツの効果を受けない」UNTIL_OPP_TURN_END 等）
  const protMatches = (kw: string): boolean => {
    if (kw.startsWith('PROTECTION_FILTERED:')) {
      try {
        const spec = JSON.parse(kw.slice('PROTECTION_FILTERED:'.length)) as {
          from?: string[];
          sourceOwner?: string;
          sourceFilter?: import('../types/effects').TargetFilter;
          sourceCostMin?: number;
          sourceEffectType?: import('../types/effects').CardEffect['effectType'];
          sourceEffectTypeNot?: import('../types/effects').CardEffect['effectType'];
          duringOppTurn?: boolean;
        };
        // 🆕「対戦相手のターンの間」限定の耐性（`WX16-Re09-E1`）＝自分のターンでは効かない。
        //   ⚠`isOwnerTurn` は**保護される側から見たターン**（この関数の引数）＝そのまま使える。
        if (spec.duringOppTurn && isOwnerTurn) return false;
        if (spec.sourceOwner && spec.sourceOwner !== 'opponent' && spec.sourceOwner !== 'any') return false;
        if (!sourceMatches(spec.from)) return false;
        if (spec.sourceFilter && !matchesFilter(srcCard, spec.sourceFilter)) return false;
        if (spec.sourceCostMin !== undefined && !matchesFilter(srcCard, { costMin: spec.sourceCostMin })) return false;
        if (spec.sourceEffectType && spec.sourceEffectType !== sourceEffectType) return false;
        if (spec.sourceEffectTypeNot && spec.sourceEffectTypeNot === sourceEffectType) return false;
        return true;
      } catch {
        return false;
      }
    }
    if (!kw.startsWith('PROTECTION:')) return false;
    const parts = kw.split(':');
    const ownerStr = parts[2] ?? '';
    if (ownerStr && ownerStr !== 'opponent') return false; // 相手効果からの保護のみ対象
    const fromList = (parts[1] ?? '').split(',').filter(Boolean);
    return fromList.includes('any') || sourceMatches(fromList);
  };
  // 能力を失った札は、得ていた耐性も失う（`O-604`）。能力ではない耐性（「〜の間、効果を受けない」）は残る。
  for (const top of [...fieldSigniStacks(state).map(stack => stack?.at(-1)), lrigTop]) {
    if (top && aliveGrantedKeywords(state, top, directLossOf(state, opponentState, top, cardMap)).some(protMatches)) immune.add(top);
  }
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top && activeFieldGrantKeywordsForSigni(state, opponentState, top, cardMap).some(protMatches)) immune.add(top);
  }
  return immune;
}

/**
 * PREVENT_POWER_MINUS_BY_OPP: 対戦相手の効果によるパワーマイナスから保護されているシグニを返す。
 */
export function collectPowerProtectedSigni(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): string[] {
  const protected_ = new Set<string>();
  for (const stack of fieldSigniStacks(state)) {
    if (!stack || stack.length === 0) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      for (const act of extractContinuousStubs(eff.action)) {
        if (act.id === 'PREVENT_POWER_MINUS_BY_OPP') protected_.add(topNum);
        // CONTINUOUS GRANT_ABILITY_INNER_TEXT: 「〜パワーは－されない」テキスト検出
        if (act.id === 'GRANT_ABILITY_INNER_TEXT') {
          const card = cardMap.get(topNum);
          const txt = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
          const qm = txt.match(/「([^」]+)」(?:の能力)?(?:を得る|として扱う)/);
          if (qm?.[1]?.match(/対戦相手の効果によって.{0,15}パワーは?[－-]/)) protected_.add(topNum);
        }
      }
    }
    // keyword_grants 経由のパワー弱体保護（AUTO/ACTIVATED で付与）
    if (state.keyword_grants?.[topNum]?.includes('__power_minus_protect__')) protected_.add(topNum);
  }
  return [...protected_];
}

/**
 * SIGNI_CANT_BOUNCE_FROM_FIELD: フィールドのシグニがバウンス（場→手札）から保護されているシグニを返す。
 * stateのフィールドに SIGNI_CANT_BOUNCE_FROM_FIELD STUB がある場合、
 * カードテキストのクラス（例：＜悪魔＞）に一致する全シグニを保護対象として返す。
 */
export function collectBounceProtectedSigni(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  // 🆕`O-65`：同上。`WXK07-031-E1`＝「あなたのアタックフェイズの間、対戦相手の効果はバニッシュ以外で
  // あなたの＜宇宙＞のシグニを場から移動させない」が**常時保護**になっていた。
  turnPhase?: TurnPhase,
): string[] {
  const protected_ = new Set<string>();

  // ルリグ含む全候補
  const candidates: string[] = [];
  for (const stack of fieldSigniStacks(state)) {
    if (stack?.length) candidates.push(stack[stack.length - 1]);
  }
  if (state.field.lrig.length) candidates.push(state.field.lrig[state.field.lrig.length - 1]);

  for (const topNum of candidates) {
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum, undefined, undefined, turnPhase)) continue;

      // GRANT_PROTECTION from=['BOUNCE'|'any']
      if (eff.action.type === 'GRANT_PROTECTION') {
        const gp = eff.action as GrantProtectionAction;
        if (gp.from?.includes('BOUNCE') || gp.from?.includes('any')) {
          if (gp.target?.count === 'ALL') {
            for (const s of fieldSigniStacks(state)) {
              if (!s?.length) continue;
              protected_.add(s[s.length - 1]);
            }
          } else if (gp.target?.count === 1) {
            if (gp.target.filter) {
              for (const s of fieldSigniStacks(state)) {
                if (!s?.length) continue;
                const sTop = s[s.length - 1];
                if (matchesFilter(cardMap.get(sTop), gp.target.filter)) protected_.add(sTop);
              }
            } else {
              protected_.add(topNum);
            }
          }
        }
        continue;
      }

      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;

      // 🆕§5.3 `O-66`③：保護対象は **payload（`moveProtectFilter`）** で読む。
      // ⚠ここは**省略＝あなたのシグニ全部**が原文どおり（`WX13-029-E1`②）＝`underAbilityGrant` とは
      //   fail の向きが逆。旧実装は `EffectText` を regex で読んでいた（`O-60` 同型）。
      // 🆕**§5.3 `O-60` 第64バッチ（2026-09-04）＝`excludeSelf`（「あなたの**他の**＜X＞のシグニ」）を効かせる。**
      //   ⚠`matchesFilter` は `excludeSelf` を**見ない**（自己参照を持たない）ので、
      //   ここで宣言元（`topNum`）を明示的に外す。落とすと原文より広い**自己保護つき**になる。
      if (act.id === 'SIGNI_CANT_BOUNCE_FROM_FIELD') {
        for (const s of fieldSigniStacks(state)) {
          if (!s?.length) continue;
          const sTop = s[s.length - 1];
          if (act.moveProtectFilter?.excludeSelf && sTop === topNum) continue;
          const sBase = sTop.includes('#') ? sTop.slice(0, sTop.indexOf('#')) : sTop;
          if (matchesFilter(cardMap.get(sBase), act.moveProtectFilter)) protected_.add(sTop);
        }
      }

      // PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH / PREVENT_SELF_MOVE_BY_OPP: このシグニ自身がバウンス不可
      if (act.id === 'PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH' || act.id === 'PREVENT_SELF_MOVE_BY_OPP') {
        const inSigniField = fieldSigniStacks(state).some(s => s?.at(-1) === topNum);
        if (inSigniField) protected_.add(topNum);
      }

      // PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH: 指定クラスの全シグニがバウンス不可
      // 🆕§5.3 `O-66`③：保護対象は **payload（`moveProtectFilter`）** で読む。
      // 🔴旧実装は `EffectText`/`BurstText` を regex で読み、外れると**発生源自身の `CardClass`** へ
      //   フォールバックしていた＝原文と無関係なクラスを守りうる（`O-60` 同型の「JSON を見ても分からない」形）。
      if (act.id === 'PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH') {
        for (const s of fieldSigniStacks(state)) {
          if (!s?.length) continue;
          const sTop = s[s.length - 1];
          const sBase = sTop.includes('#') ? sTop.slice(0, sTop.indexOf('#')) : sTop;
          if (matchesFilter(cardMap.get(sBase), act.moveProtectFilter)) protected_.add(sTop);
        }
      }

      // SIGNI_PROTECT_MOVE_EXCEPT_ENERGY: このシグニ自身がバウンス不可（エナへは移動可）
      if (act.id === 'SIGNI_PROTECT_MOVE_EXCEPT_ENERGY') {
        const inSigniField = fieldSigniStacks(state).some(s => s?.at(-1) === topNum);
        if (inSigniField) protected_.add(topNum);
      }
    }
  }
  // 🆕2026-12-06（§5.8 `WX13-029-E1`②）＝「このターン、あなたのシグニは場から手札に戻らない」（あとから出たシグニも）
  if (state.signi_bounce_blocked_this_turn) {
    for (const s of fieldSigniStacks(state)) { const t = s?.at(-1); if (t) protected_.add(t); }
  }
  return [...protected_];
}

/**
 * SELF_TRASH_PREVENT（§6.1・WX07-033「あなたは、自分でこのシグニを場からトラッシュに置くことができない」）:
 * 効果オーナー自身の効果/コストで場からトラッシュに置けないシグニ番号を返す（自己トラッシュ制限）。
 * 相手効果によるトラッシュ・バニッシュ（→トラッシュ）は対象外＝あくまで「自分で置く」ことの禁止。
 */
export function collectSelfTrashPreventNums(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): Set<string> {
  const result = new Set<string>();
  for (const stack of fieldSigniStacks(state)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      if ((eff.action as { type: string }).type === 'SELF_TRASH_PREVENT') result.add(topNum);
    }
  }
  return result;
}

/**
 * PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH / PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH /
 * SIGNI_PROTECT_MOVE_EXCEPT_ENERGY:
 * 相手効果によって場から他の領域（トラッシュ・デッキ・除外・ライフクロス・チェックゾーン）へ移動しないシグニを返す（手札は `collectBounceProtectedSigni`）。
 */
export function collectTrashFieldProtectedSigni(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  turnPhase?: TurnPhase,
  /** `'energy'`＝エナゾーンへも移動しないシグニだけ（「エナゾーン以外の領域に移動しない」＝`WXDi-P03-043` を除く）。 */
  dest?: 'energy',
): string[] {
  const protected_ = new Set<string>();
  for (const stack of fieldSigniStacks(state)) {
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum, undefined, undefined, turnPhase)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;

      if (act.id === 'PREVENT_SELF_MOVE_BY_OPP_EXCEPT_BANISH' || act.id === 'PREVENT_SELF_MOVE_BY_OPP') {
        protected_.add(topNum);
      }

      if (act.id === 'PREVENT_SIGNI_MOVE_BY_OPP_EXCEPT_BANISH') {
        for (const s of fieldSigniStacks(state)) {
          if (!s?.length) continue;
          const sTop = s[s.length - 1];
          if (matchesFilter(cardMap.get(sTop), act.moveProtectFilter)) protected_.add(sTop);
        }
      }

      // SIGNI_PROTECT_MOVE_EXCEPT_ENERGY: エナ以外への移動不可（トラッシュも不可）
      if (act.id === 'SIGNI_PROTECT_MOVE_EXCEPT_ENERGY' && dest !== 'energy') {
        protected_.add(topNum);
      }
    }
  }
  return [...protected_];
}

/** `collectContinuousAbilitiesRemovedSigni` → 耐性の判定 → パワー計算 → … の再入を断つ印。 */
let removedImmuneGuard = false;

/**
 * CONTINUOUS REMOVE_ABILITIES: stateのシグニのうち、能力を失っているシグニのCardNum集合を返す。
 * 自シグニのCONT(owner:'self')と相手シグニのCONT(owner:'opponent')の両方をスキャンする。
 * owner:'opponent', count:1 → 相手フィールド上の同ゾーンインデックスのシグニ（対面シグニ）を対象とする。
 */
export function collectContinuousAbilitiesRemovedSigni(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  abilityType?: '常' | '自' | '起' | '出',
): RemovedSet {
  // 🆕2026-12-06（§5.8 `WX05-019`）＝それぞれの喪失の時点も持つ（`lossOf`）＝喪失の後に得た能力は残す（`abilityStamps.ts`）。
  const removed: RemovedSet = new Set<string>();
  const RemoveAbilitiesType = 'REMOVE_ABILITIES';

  // 🆕2026-12-06（§5.8 `WX02-021`・公式FAQ④）＝「対戦相手の〜の効果を受けない」シグニは能力を失わない（テキストの変化を受けない）。
  //   ⚠耐性の判定（`collectEffectImmuneSigni`）はパワー計算を呼び、パワー計算はここを呼ぶ＝再入中は耐性を見ない（循環を断つ）。
  const immuneCache = new Map<string, Set<string>>();
  const immuneTo = (target: string, src: string, effType: import('../types/effects').CardEffect['effectType'] | undefined = 'CONTINUOUS'): boolean => {
    if (removedImmuneGuard) return false;
    let set = immuneCache.get(src + '|' + (effType ?? ''));
    if (!set) {
      removedImmuneGuard = true;
      try { set = collectEffectImmuneSigni(state, otherState, cardMap, effectsMap, isOwnerTurn, cardMap.get(src.split('#')[0])?.Type ?? '', src, effType); }
      finally { removedImmuneGuard = false; }
      immuneCache.set(src + '|' + (effType ?? ''), set);
    }
    return set.has(target);
  };

  // 🆕2026-12-26（§5.3 `O-622`）＝「効果を受けない」シグニは能力を失わないが、「新たに得られない」は受ける。
  // 🔴2026-12-26（`census:combos` D3）＝「能力を失わない」シグニ（`abilityLossProtectors`）も同じ。守っている側が能力を失うなら守れない＝最後にまとめて決める。
  let protectors: Map<string, string[]> | undefined;
  const heldLosses: { num: string; t: number; ng: boolean }[] = [];
  const loseUnlessProtected = (num: string, t: number, ng: boolean): void => {
    protectors ??= abilityLossProtectors(state, otherState, cardMap, effectsMap, isOwnerTurn);
    if (protectors.has(num)) heldLosses.push({ num, t, ng });
    else addLoss(removed, num, { t, ng });
  };
  const loseUnlessImmune = (num: string, src: string, t: number, ng: boolean): void => {
    if (!immuneTo(num, src)) loseUnlessProtected(num, t, ng);
    else if (ng) addGainBlock(removed, num, t);
  };
  for (const [cn, t] of Object.entries(state.abilities_gain_blocked ?? {})) addGainBlock(removed, cn, t);

  // 一過性 REMOVE_ABILITIES（ACTIVATED/AUTO で「ターン終了時まで能力を失う」。WX05-001-E2/G085-E2 等）。
  // state.abilities_removed に記録された分も能力喪失として扱う（ターン終了時にクリアされる）。
  for (const cn of state.abilities_removed ?? []) addLoss(removed, cn, perCardLossOf(state, cn)!);
  // 場／ゾーンレベルの能力喪失（§6.4 O-16）。instanceId ではなく**ゾーン**に紐づくので、
  // このゾーンに後から出たシグニも毎回ここで拾われる（＝「新たに得られない」の忠実表現）。
  for (let zi = 0; zi < fieldSigniStacks(state).length; zi++) {
    const top = fieldSigniStacks(state)[zi]?.at(-1);
    if (!top) continue;
    for (const g of activeFieldGrantsForSigni(state, otherState, top, cardMap)) {
      if (g.kind !== 'abilityLoss') continue;
      if (g.byOpponent && g.srcCardNum && immuneTo(top, g.srcCardNum, undefined)) {
        if (g.noNewGain) addGainBlock(removed, top, g.t ?? Infinity);
        continue;
      }
      if (g.byOpponent) loseUnlessProtected(top, g.t ?? Infinity, !!g.noNewGain);
      else addLoss(removed, top, { t: g.t ?? Infinity, ng: !!g.noNewGain });
    }
  }

  // 自フィールドの CONTINUOUS REMOVE_ABILITIES(owner:'self') — 自分自身が能力を失う
  for (let zi = 0; zi < fieldSigniStacks(state).length; zi++) {
    const stack = fieldSigniStacks(state)[zi];
    if (!stack?.length) continue;
    const sourceNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if ((eff.action as { type: string }).type !== RemoveAbilitiesType) continue;
      const act = eff.action as import('../types/effects').RemoveAbilitiesAction;
      if (act.keywords?.length) continue;
      if (abilityType && act.abilityTypes && !act.abilityTypes.includes(abilityType)) continue;
      if (act.target.owner !== 'self') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
      if (act.target.count === 1 || act.target.count === 'ALL') addLoss(removed, sourceNum, { t: enteredAt(state, sourceNum), ng: !!act.noNewGain });
    }
  }

  // 相手フィールドの CONTINUOUS REMOVE_ABILITIES(owner:'opponent') — 対面シグニが能力を失う
  for (let zi = 0; zi < fieldSigniStacks(otherState).length; zi++) {
    const stack = fieldSigniStacks(otherState)[zi];
    if (!stack?.length) continue;
    const sourceNum = stack[stack.length - 1];
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if ((eff.action as { type: string }).type !== RemoveAbilitiesType) continue;
      const act = eff.action as import('../types/effects').RemoveAbilitiesAction;
      if (act.keywords?.length) continue;
      if (abilityType && act.abilityTypes && !act.abilityTypes.includes(abilityType)) continue;
      if (act.target.owner !== 'opponent') continue;
      if (!checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, sourceNum)) continue;
      // count:1 は対面のシグニを対象とする。
      // §6.3「正面」サブ機構(b)(e)＝**原文が「正面」と明示する効果（filter.frontOfSelf）だけ** engine 共通規約の
      //   **2 - zi**（`resolveFrontOfSelfCardNum`／バトルの `opZone = 2 - attackZone` と同じ）で解決する。
      // ⚠ frontOfSelf を持たない count:1 は従来どおり same-zi のまま据置＝この分岐に落ちている残り8効果は
      //   そもそも「正面」ではなく「対戦相手の〈状態〉のシグニすべて」等の**誤 parse**（count:'ALL'+filter が正）で、
      //   facing 解決自体が近似。規約統一のついでに挙動を変えると未検証の退化になるためタスク12 へ登録して別途消化する。
      if (act.target.count === 1) {
        const facing = state.field.signi[act.target.filter?.frontOfSelf ? 2 - zi : zi]?.at(-1);
        if (facing) loseUnlessImmune(facing, sourceNum, enteredAt(otherState, sourceNum), !!act.noNewGain);
      } else if (act.target.count === 'ALL') {
        for (let targetZi = 0; targetZi < state.field.signi.length; targetZi++) {
          const s = state.field.signi[targetZi];
          const top = s?.at(-1);
          if (!top) continue;
          if (act.target.filter && (!matchesFilter(cardMap.get(top), act.target.filter)
            || !matchesStateFilter(state, targetZi, act.target.filter, cardMap))) continue;
          loseUnlessImmune(top, sourceNum, enteredAt(otherState, sourceNum), !!act.noNewGain);
        }
      }
    }
  }

  // 相手フィールドのセンタールリグ由来 CONTINUOUS REMOVE_ABILITIES。
  // ルリグには facing を決めるシグニゾーン index が無いため count:'ALL' だけを扱う。
  // count:1 は既存の facing 規約の対象外とし、シグニ由来の走査だけに残す。
  // 🆕2026-12-22（§5.3 `O-605`・`WXDi-P16-044-E2`）＝相手のルリグが得ている「【常】：対戦相手のシグニの【自】能力は発動しない。」。
  //   アイコン【自】の能力だけ（公式FAQ）＝種類を【自】に絞った問い合わせのときだけ答える（「能力を失った」ではない）。
  if (abilityType === '自' && gainedStubsOfLrigs(otherState, state, !isOwnerTurn, 'BLOCK_OPP_SIGNI_AUTO', cardMap).length > 0) {
    for (const stack of fieldSigniStacks(state)) { const t = stack?.at(-1); if (t) addLoss(removed, t, { t: Infinity, ng: true }); }
  }

  const otherLrigTop = centerLrigAbilitiesLost(otherState) ? undefined : otherState.field.lrig.at(-1);
  if (otherLrigTop) {
    for (const eff of lrigOwnContinuous(otherState, otherLrigTop, effectsMap)) {
      if ((eff.action as { type: string }).type !== RemoveAbilitiesType) continue;
      const act = eff.action as import('../types/effects').RemoveAbilitiesAction;
      if (act.keywords?.length) continue;
      if (abilityType && act.abilityTypes && !act.abilityTypes.includes(abilityType)) continue;
      if (act.target.owner !== 'opponent' || act.target.count !== 'ALL') continue;
      if (!checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, otherLrigTop)) continue;
      for (let targetZi = 0; targetZi < state.field.signi.length; targetZi++) {
        const top = state.field.signi[targetZi]?.at(-1);
        if (!top) continue;
        if (act.target.filter && (!matchesFilter(cardMap.get(top), act.target.filter)
          || !matchesStateFilter(state, targetZi, act.target.filter, cardMap))) continue;
        loseUnlessImmune(top, otherLrigTop, eff.grantedAt ?? enteredAt(otherState, otherLrigTop), !!act.noNewGain);
      }
    }
  }

  for (let open = heldLosses, again = true; again && open.length > 0;) {
    const lost = open.filter(h => !protectors!.get(h.num)!.some(p => !removed.has(p)));
    for (const h of lost) addLoss(removed, h.num, { t: h.t, ng: h.ng });
    again = lost.length > 0;
    open = open.filter(h => !lost.includes(h));
    if (!again) for (const h of open) if (h.ng) addGainBlock(removed, h.num, h.t);
  }
  return removed;
}

/** ルリグの【常】＝効果表の分＋得た能力（`effectsMap` が合成前の表でも、付与の表から拾う）。 */
function lrigOwnContinuous(state: PlayerState, num: string, effectsMap: Map<string, CardEffect[]>): CardEffect[] {
  const base = effectsMap.get(num) ?? [];
  const granted = grantedEffectsOf(state, num).filter(e => !base.includes(e));
  return [...base, ...granted].filter(e => e.effectType === 'CONTINUOUS');
}

/**
 * 🆕2026-12-22（§5.3 `O-605`・`WXEX2-03-E1`）＝相手のセンタールリグの【常】による能力の喪失のうち、場のシグニ以外：
 *   `lrig`＝センタールリグ（「対戦相手のセンタールリグは能力を失う」）／`trash`＝トラッシュのシグニ（「場とトラッシュにあるシグニは能力を失う」）。
 *   読み手は合成済みの効果表（`buildAugmentedEffectsMap`）と盤面の印。
 */
export function collectContinuousLossOutsideSigni(
  state: PlayerState, otherState: PlayerState, isOwnerTurn: boolean, effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { lrig?: LossStamp; trash: string[] } {
  const out: { lrig?: LossStamp; trash: string[] } = { trash: [] };
  // ⚠効果元の喪失は1回きりの印だけを見る（盤面の写し `lrig_abilities_lost_cont` を見ると、互いに失わせ合う2枚で写しが振動する）。
  const src = otherState.lrig_abilities_disabled ? undefined : otherState.field.lrig.at(-1);
  if (!src) return out;
  for (const eff of lrigOwnContinuous(otherState, src, effectsMap)) {
    if (eff.action.type !== 'REMOVE_ABILITIES' || eff.action.keywords?.length || eff.action.target.owner !== 'opponent') continue;
    const { target } = eff.action;
    if (target.type !== 'LRIG' && !target.extraZones?.includes('trash')) continue;
    if (!checkActiveCondition(eff.activeCondition, otherState, state, !isOwnerTurn, cardMap, src)) continue;
    if (target.type === 'LRIG') {
      out.lrig = mergeLoss(out.lrig, { t: eff.grantedAt ?? enteredAt(otherState, src), ng: !!eff.action.noNewGain });
    } else {
      out.trash = state.trash.filter(n => isSigniCard(cardMap.get(n)) && (!target.filter || matchesFilter(cardMap.get(n), target.filter)));
    }
  }
  return out;
}

/**
 * 🆕2026-12-22（§5.3 `O-606`）＝対戦相手の【常】によるセンタールリグの喪失（`collectContinuousLossOutsideSigni` の `lrig`）を
 *   盤面へ写す（`lrig_abilities_lost_cont`）。変わらなければ同じオブジェクトを返す。
 *   🔑**なぜ写すか**＝喪失を読む箇所（プレイヤー単位の付与・ルリグの宣言・ライフクラッシュの防止 …）の大半は
 *   効果表もカード情報も持たない＝【常】の条件（「＜天使＞のシグニがあるかぎり」）をその場で測れない。
 *   書くのはルール処理（`checkAndApplyContMutations`）と効果の解決の直後（`collectBoardDiffTriggers`）。
 */
export function settleContinuousLrigLoss(
  host: PlayerState, guest: PlayerState, hostIsActive: boolean,
  effectsMap: Map<string, CardEffect[]>, cardMap: Map<string, CardData>,
): { host: PlayerState; guest: PlayerState; changed: boolean } {
  const settle = (st: PlayerState, other: PlayerState, isTurn: boolean): PlayerState => {
    const center = st.field.lrig.at(-1);
    const loss = center ? collectContinuousLossOutsideSigni(st, other, isTurn, effectsMap, cardMap).lrig : undefined;
    const cur = st.lrig_abilities_lost_cont;
    if (!loss || !center) {
      if (!cur) return st;
      const { lrig_abilities_lost_cont: _drop, ...rest } = st;
      void _drop;
      return rest as PlayerState;
    }
    if (cur && cur.lrig === center && cur.t === loss.t && cur.ng === loss.ng) return st;
    return { ...st, lrig_abilities_lost_cont: { lrig: center, t: loss.t, ng: loss.ng } };
  };
  const h = settle(host, guest, hostIsActive);
  const g = settle(guest, host, !hostIsActive);
  return { host: h, guest: g, changed: h !== host || g !== guest };
}

/**
 * 🆕2026-12-06（§5.8 `WX14-023-E2`）＝「対戦相手のシグニは、対戦相手の効果によって新たに能力を得られない」（《コードキャッスル　ヴェルサ》）。
 *   `holder` のシグニが**`holder` 自身の効果で**能力を得ようとしたとき、対面（`declarer`）の場にこの【常】があれば得られない（公式FAQ③）。
 *   能力を失った宣言者・条件を満たさない宣言は効かない。
 */
export function isAbilityGainLockedByOpp(
  declarer: PlayerState, holder: PlayerState, isDeclarerTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): boolean {
  const lost = new Set(declarer.abilities_removed ?? []);
  const lrigTop = centerLrigAbilitiesLost(declarer) ? undefined : declarer.field.lrig.at(-1);
  const cands = [
    ...fieldSigniStacks(declarer).map(st => st?.at(-1)),
    lrigTop,
  ].filter((n): n is string => !!n && !lost.has(n) && !lost.has(n.includes('#') ? n.slice(0, n.indexOf('#')) : n));
  for (const cn of cands) {
    const base = cn.includes('#') ? cn.slice(0, cn.indexOf('#')) : cn;
    for (const eff of [...(effectsMap.get(cn) ?? effectsMap.get(base) ?? cardMap.get(base)?.effects ?? []), ...grantedEffectsOf(declarer, cn)]) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'PREVENT_OPP_SIGNI_ABILITY_GAIN') continue;
      if (!checkActiveCondition(eff.activeCondition, declarer, holder, isDeclarerTurn, cardMap, cn)) continue;
      return true;
    }
  }
  return false;
}

/**
 * `holder` の場のシグニがすべて新たに能力を得られないか（ノーザンセブン③＝発生源を問わない／ヴェルサ＝`holder` 自身の効果のとき）。
 * ⚠個別の保護（`PREVENT_ABILITY_CHANGE_BY_OPP` など）は `collectAbilityGainProtectedSigni` が受け持つ。
 */
export function isAllSigniAbilityGainBlocked(
  holder: PlayerState, other: PlayerState, byHolderEffect: boolean, isHolderTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): boolean {
  if (holder.ability_gain_blocked_this_turn) return true;
  return byHolderEffect && isAbilityGainLockedByOpp(other, holder, !isHolderTurn, cardMap, effectsMap);
}

/**
 * PREVENT_OPP_SIGNI_ABILITY_GAIN / PREVENT_ABILITY_CHANGE_BY_OPP:
 * 相手効果によって能力を得られないシグニ番号を返す。
 * ownerState = 保護される側（自分）、otherState = 保護する効果を持つ側 or 効果を使う側
 * perspective: 'protect_opp' (相手シグニを保護, WX14-023) or 'protect_self' (自シグニを保護, WXEX2-49)
 */
export function collectAbilityGainProtectedSigni(
  ownerState: PlayerState,
  otherState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): string[] {
  const protected_ = new Set<string>();

  // 🔴2026-12-06（§5.8 `WX14-023`）＝ここに在った `PREVENT_OPP_SIGNI_ABILITY_GAIN`（ヴェルサ）の節は**向きが逆**だった＝
  //   「効果を使う側がヴェルサを持つと、相手のシグニがその効果で能力を得られない」と読んでいた。公式FAQ③（《打突》）＝
  //   止めるのは**シグニの持ち主自身の効果**。⇒ `isAbilityGainLockedByOpp`（持ち主の対面にヴェルサがあるか）へ移した。
  // 🆕§5.3 `O-159`＝「**このターン**、あなたのシグニは新たに能力を得られない」（`WX13-029-E1`③）。
  // 恒久版（下の CONTINUOUS 群）と違い**一度きりのフラグ**なので状態から読む。
  // ⚠フラグは効果を使った側（`ownerState`）に立つので、保護するのも `ownerState` の場のシグニ。
  if (ownerState.ability_gain_blocked_this_turn) {
    for (const s of fieldSigniStacks(ownerState)) { const top = s?.at(-1); if (top) protected_.add(top); }
  }

  // ownerState（自分）がPREVENT_ABILITY_CHANGE_BY_OPP CONTを持つ場合、自分の対象クラスシグニが保護
  const selfCands: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) { if (stack?.length) selfCands.push(stack[stack.length - 1]); }
  for (const cn of selfCands) {
    const effects = [...(effectsMap.get(cn) ?? []), ...grantedEffectsOf(ownerState, cn)];
    for (const eff of effects) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'PREVENT_ABILITY_CHANGE_BY_OPP') {
        for (const s of fieldSigniStacks(ownerState)) {
          const top = s?.at(-1);
          if (top && matchesFilter(cardMap.get(top), act.moveProtectFilter)) protected_.add(top);
        }
      }
      // PREVENT_ABILITY_GAIN_BY_OPP: このシグニ自身が相手効果による能力付与を受けない
      if (act.type === 'STUB' && act.id === 'PREVENT_ABILITY_GAIN_BY_OPP') {
        protected_.add(cn);
      }
      // CONTINUOUS GRANT_ABILITY_INNER_TEXT: 「対戦相手の効果によって新たに能力を得られない」テキスト検出（シグニ自身）
      if (act.type === 'STUB' && act.id === 'GRANT_ABILITY_INNER_TEXT') {
        const card = cardMap.get(cn);
        const txt = (card?.EffectText ?? '') + ' ' + (card?.BurstText ?? '');
        const qm = txt.match(/「([^」]+)」(?:の能力)?(?:を得る|として扱う)/);
        if (qm?.[1]?.match(/対戦相手の効果によって新たに能力を得られない/)) protected_.add(cn);
      }
    }
  }
  // keyword_grants 経由の能力取得禁止（AUTO/ACTIVATED で付与）
  for (const s of fieldSigniStacks(ownerState)) {
    const top = s?.at(-1);
    if (top && ownerState.keyword_grants?.[top]?.includes('__ability_gain_block__')) protected_.add(top);
  }
  return [...protected_];
}

/**
 * PREVENT_INFECTED_SIGNI_ACTIVATE:
 * 感染状態（ウィルス数 > 0）のシグニのうち、相手の CONT 効果でアクティブ能力を使えないシグニを返す。
 */
export function collectInfectedActivateBlockedSigni(
  infectedState: PlayerState,
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
): string[] {
  // ownerState（相手）がPREVENT_INFECTED_SIGNI_ACTIVATEを持つかチェック
  let hasBlock = false;
  const ownerCands: string[] = [];
  for (const stack of fieldSigniStacks(ownerState)) { if (stack?.length) ownerCands.push(stack[stack.length - 1]); }
  for (const cn of ownerCands) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, infectedState, isOwnerTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'PREVENT_INFECTED_SIGNI_ACTIVATE') { hasBlock = true; break; }
    }
    if (hasBlock) break;
  }
  if (!hasBlock) return [];

  // 感染状態（virusCount > 0）のシグニを返す
  const virusCounts = infectedState.field.signi_virus ?? [0, 0, 0];
  const result: string[] = [];
  for (let zi = 0; zi < 3; zi++) {
    if ((virusCounts[zi] ?? 0) > 0) {
      const top = infectedState.field.signi[zi]?.at(-1);
      if (top) result.push(top);
    }
  }
  return result;
}

/**
 * PREVENT_OPP_POWER_PLUS:
 * 相手の CONT 効果によるシグニへの正パワー修正がブロックされているかを返す。
 * 返り値 true の場合、applyEffects で相手 CONT の正デルタをスキップ。
 * protectedState = 保護される側、opponentState = 保護効果を持つ側
 */
export function hasPowerPlusBlocked(
  protectedState: PlayerState,
  opponentState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isProtectedTurn: boolean,
): boolean {
  const cands: string[] = [];
  for (const stack of fieldSigniStacks(opponentState)) { if (stack?.length) cands.push(stack[stack.length - 1]); }
  for (const cn of cands) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, opponentState, protectedState, !isProtectedTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'PREVENT_OPP_POWER_PLUS') return true;
    }
  }
  return false;
}

/**
 * RISE_BANISH_SUBSTITUTE / BANISH_SUBSTITUTE_RISE_STACK:
 * このシグニがライズスタック（複数枚スタック）かつ、バニッシュ代替 CONT が有効かチェックする。
 * 有効であれば、バニッシュ時に下2枚をトラッシュしてバニッシュを回避できる。
 * stateがこのシグニのオーナー側（保護される側）。
 */
/**
 * **バニッシュされる代わりに「下からカードN枚」をトラッシュする置換**の候補（§5.3 `O-531`・2026-09-17）。
 *
 * 🔴**旧実装（`collectRiseBanishSubstituteSigni`）の3つの欠陥**＝
 *   ①**バニッシュされるシグニ自身の効果しか見ていなかった**＝`WX16-002-E1` は**ルリグ**（`救念の記憶　リル`）
 *     が宣言する能力なので、**一度も発火しない恒久 no-op** だった。
 *   ②**枚数を見ていなかった**＝「下からカード**2**枚」でも「**1**枚」でも**スタックの下を全部**トラッシュしていた。
 *   ③**任意（「〜してもよい」）を問わなかった**＝「下のカードを残す」選択が持ち主から奪われていた。
 *
 * ⚠**枚数が足りなければ置換は成立しない**（原文が2枚を要求するのに下が1枚なら置き換えられない）＝
 *   ここで落とす（呼び出し側の `length >= 2` だけでは足りない）。
 * ⚠`RISE_BANISH_SUBSTITUTE`（ルリグ宣言）は**《ライズアイコン》を持つシグニ限定**。
 */
export interface RiseBanishSubstitute {
  /** バニッシュされるシグニ（スタックのトップ）。 */
  cardNum: string;
  zoneIndex: number;
  /** 下からトラッシュに置く枚数（原文どおり）。 */
  count: number;
  /** 「〜してもよい」＝持ち主に問う。 */
  optional: boolean;
  /** 宣言元（ログ・選択肢のラベル用）。 */
  sourceNum: string;
  /** 🆕2026-11-27（`O-548`）＝下を捨てるシグニのゾーン（省略＝victim 自身の `zoneIndex`）。 */
  underZoneIndex?: number;
  /** 🆕2026-12-24＝「場を離れる場合」の宣言（`REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER`）＝効果経路は別軸が扱う。 */
  anyLeave?: boolean;
}

/**
 * 🆕2026-11-28（§5.3 `O-548`・`WX26-P2-058-E1`）＝「対戦相手のライフクロスが０枚であるかぎり、このシグニが
 * 対戦相手にダメージを与える場合、そのダメージは置き換えられない」。
 * ダメージ源（`attackerNum`）が CONTINUOUS STUB `DAMAGE_NOT_REPLACEABLE` を持ち、その `activeCondition` が
 * 成立していれば true。読み手は `resolveSigniBattle` の `crashOneLife`（防止・バリア・置換を飛ばす）。
 * ⚠**「敗北しない」（`prevent_defeat`）は置換ではない**＝呼び出し側はそちらを飛ばさない。
 */
export function isDamageUnreplaceable(
  attackerNum: string | undefined,
  attackerState: PlayerState,
  victimState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): boolean {
  if (!attackerNum) return false;
  const base = attackerNum.includes('#') ? attackerNum.slice(0, attackerNum.indexOf('#')) : attackerNum;
  return (effectsMap.get(attackerNum) ?? effectsMap.get(base) ?? []).some(eff => {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') return false;
    if ((eff.action as import('../types/effects').StubAction).id !== 'DAMAGE_NOT_REPLACEABLE') return false;
    return checkActiveCondition(eff.activeCondition, attackerState, victimState, true, cardMap, attackerNum);
  });
}

export function collectRiseBanishSubstitutes(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): RiseBanishSubstitute[] {
  const base = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const riseHolder = (n: string) => hasRiseIcon(cardOf(cardMap, n));
  const lrigSources = [
    state.field.lrig.at(-1),
    ...(state.field.assist_lrig_l ?? []).slice(-1),
    ...(state.field.assist_lrig_r ?? []).slice(-1),
  ].filter((n): n is string => !!n);
  const result: RiseBanishSubstitute[] = [];
  for (let zi = 0; zi < state.field.signi.length; zi++) {
    const stack = state.field.signi[zi];
    if (!stack || stack.length < 2) continue; // 下にカードがあるスタックだけが対象
    const topNum = stack[stack.length - 1];
    const under = stack.length - 1;
    const push = (sourceNum: string, act: import('../types/effects').StubAction) => {
      const count = act.count ?? 1;
      if (under < count) return;   // ⚠枚数が足りなければ置換できない
      result.push({ cardNum: topNum, zoneIndex: zi, count, optional: act.optional === true, sourceNum });
    };
    // (a) バニッシュされるシグニ自身の宣言（`BANISH_SUBSTITUTE_RISE_STACK`）。
    for (const eff of (effectsMap.get(topNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'BANISH_SUBSTITUTE_RISE_STACK') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
      push(topNum, act);
      break;
    }
    // (a') 🆕§5.3 `O-543`（`WX26-P1-102-E1`）＝「下にカードが1枚以上あるこのシグニが場を離れる場合、代わりに
    //   下からすべてのカードをトラッシュに置いてもよい」＝**原因を限定しない**離場置換はバトルでも効く。
    //   効果による離場は `applyEffectLeaveUnderCardsTrashSubstitute` が同じ payload で担う。
    //   ⚠`includeBattle` の無い宣言（`WXDi-P05-038`＝「対戦相手の効果によって」）はバトルでは効かない。
    if (!result.some(r => r.zoneIndex === zi)) {
      for (const eff of (effectsMap.get(topNum) ?? effectsMap.get(base(topNum)) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER') continue;
        const spec = act.leaveUnderCardsTrash;
        if (!spec?.includeBattle || spec.victimScope !== 'self') continue;
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) continue;
        const minimum = spec.minUnderCards ?? (spec.count === 'ALL' ? 1 : spec.count);
        if (under < minimum) continue;
        const count = spec.count === 'ALL' ? under : spec.count;
        if (under < count) continue;
        result.push({ cardNum: topNum, zoneIndex: zi, count, optional: true, sourceNum: topNum, anyLeave: true });
        break;
      }
    }
    // (b) ルリグの宣言（`RISE_BANISH_SUBSTITUTE`）＝《ライズアイコン》を持つ自分のシグニが対象。
    if (!riseHolder(topNum)) continue;
    for (const sourceNum of lrigSources) {
      for (const eff of (effectsMap.get(sourceNum) ?? effectsMap.get(base(sourceNum)) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'RISE_BANISH_SUBSTITUTE') continue;
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        push(sourceNum, act);
        break;
      }
    }
  }
  // (c) 🆕2026-11-27（`O-548`・`WX26-P2-057-E1`）＝「あなたのシグニ１体が場を離れる場合、『**このシグニの下から**
  //   すべてのカードをトラッシュに置く』を行ってもよい」＝**宣言者の下**を捨てて victim を守る。
  //   ⚠victim に下のカードが無くても成立する＝上のループ（下のあるスタックだけ）の外で全ゾーンを見る。
  for (let dz = 0; dz < state.field.signi.length; dz++) {
    const dStack = state.field.signi[dz];
    if (!dStack || dStack.length < 2) continue;
    const declarer = dStack[dStack.length - 1];
    for (const eff of (effectsMap.get(declarer) ?? effectsMap.get(base(declarer)) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'REPLACE_LEAVE_FIELD_WITH_TRASH_UNDER') continue;
      const spec = act.leaveUnderCardsTrash;
      if (!spec?.includeBattle || spec.underOf !== 'declarer') continue;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, declarer)) continue;
      const under = dStack.length - 1;
      const minimum = spec.minUnderCards ?? (spec.count === 'ALL' ? 1 : spec.count);
      if (under < minimum) continue;
      const count = spec.count === 'ALL' ? under : spec.count;
      for (let vz = 0; vz < state.field.signi.length; vz++) {
        const victim = state.field.signi[vz]?.at(-1);
        if (!victim || result.some(r => r.zoneIndex === vz)) continue;
        if (spec.victimScope === 'self' && vz !== dz) continue;
        if (spec.victimFilter && !matchesFilter(cardOf(cardMap, victim), spec.victimFilter)) continue;
        result.push({ cardNum: victim, zoneIndex: vz, count, optional: true, sourceNum: declarer, underZoneIndex: dz, anyLeave: true });
      }
      break;
    }
  }
  return result;
}

/**
 * バトルバニッシュの任意身代わり置換オプション（F-3）。defender がバトルでバニッシュされる victim を守る選択肢。
 *   - kind:'sacrifice' … 代わりに sacrificeNum をバニッシュ（victim は残る）
 *   - kind:'pay_cost'  … コスト（スペル捨て/下スペルトラッシュ）を払って victim を場に残す（誰もバニッシュしない）
 */
export type BanishSubstituteOption =
  | { kind: 'sacrifice'; sourceNum: string; sacrificeNum: string }
  | { kind: 'pay_cost'; sourceNum: string; costType: 'discardSpell' | 'trashStackSpell' | 'lifeCrash'; amount: number;
      /** 🆕2026-12-24＝捨てる／置くスペル（選択肢ごとに1組。省略＝先頭から）。 */ cardNums?: string[] }
  /** 🆕2026-12-24＝`WXDi-P06-034`「アップ状態のこのシグニをダウンし、下から1枚とエナゾーンから1枚をトラッシュに置く」をしてもよい。 */
  | { kind: 'down_under_energy'; sourceNum: string; zoneIndex: number; underNum: string; energyNum: string }
  /** 🆕§5.3 `O-58` 段2＝victim の【チャーム】1枚をトラッシュして回避（`WX04-052-E1`）。 */
  | { kind: 'trash_charm'; sourceNum: string; charmNum: string; zoneIndex: number }
  /** 🆕§5.3 `O-58` 段2＝victim の【アクセ】をゲームから除外して回避し、そのシグニをダウン（`WXDi-P09-TK03A-E1`）。 */
  | { kind: 'exile_acce'; sourceNum: string; acceNum: string; zoneIndex: number }
  /** 🆕2026-12-24＝「代わりにこのシグニをダウンしてもよい」（`WXDi-CP02-TK01A-E2`）。 */
  | { kind: 'self_down'; sourceNum: string; zoneIndex: number }
  /** 🆕2026-12-24＝「代わりにそのシグニに付いている【アクセ】１枚をトラッシュに置いてもよい」（`WX17-048-E1`）。 */
  | { kind: 'trash_acce'; sourceNum: string; acceNum: string; zoneIndex: number }
  /** 🆕§5.3 `O-531`＝victim の**下からカードN枚**をトラッシュして回避（`WX16-002-E1`＝ルリグ宣言・2枚・任意）。 */
  | { kind: 'trash_under'; sourceNum: string; count: number; zoneIndex: number;
      /** 🆕2026-12-24＝置くカード（選択肢ごとに1組）。 */ cardNums?: string[];
      /** 🆕2026-12-24＝強制の置換（`WX22-034-E2`）＝どれを置くかだけを選ぶ。 */ mandatory?: boolean;
      /** 🆕2026-12-24＝「場を離れる場合」の宣言＝効果による離場は `underCardsTrash` 軸が扱う（二重に並べない）。 */ anyLeave?: boolean;
      /** 🆕2026-11-27＝下を捨てるシグニのゾーン（省略＝victim 自身）。 */ underZoneIndex?: number };

/** `cards` から `n` 枚の選び方（同じカード名の組は1つにまとめる＝選択肢を増やしすぎない）。 */
export function distinctCardPicks(cards: string[], n: number, cardMap: Map<string, CardData>): string[][] {
  const out: string[][] = [];
  const seen = new Set<string>();
  const walk = (from: number, acc: string[]) => {
    if (acc.length === n) {
      const key = acc.map(c => cardOf(cardMap, c)?.CardName ?? c).sort().join('\n');
      if (!seen.has(key)) { seen.add(key); out.push(acc); }
      return;
    }
    for (let i = from; i < cards.length; i++) walk(i + 1, [...acc, cards[i]]);
  };
  walk(0, []);
  return out;
}

/** 身代わりの選択肢の説明（払うカード名つき）＝バトルの画面と効果の問いの両方で使う。 */
export function banishSubstitutePaidNames(o: BanishSubstituteOption, cardMap: Map<string, CardData>): string {
  const nums = o.kind === 'pay_cost' ? (o.cardNums ?? []) : o.kind === 'trash_under' ? (o.cardNums ?? []) : o.kind === 'down_under_energy' ? [o.underNum, o.energyNum] : [];
  return nums.map(n => `《${cardOf(cardMap, n)?.CardName ?? n}》`).join('と');
}

/**
 * BANISH_SUBSTITUTE (F-3): 防御側 state のシグニ victimNum がバニッシュされる場合に使える
 * 任意の身代わり置換オプションを列挙する純関数。バトルバニッシュ経路で対話適用する。
 *   STUB BANISH_SUBSTITUTE（犠牲型）:
 *     - self_sacrifice_other: victim 自身が持ち、別クラスの他シグニを犠牲にできる（WX12-024/WXEX2-60）
 *     - protect_other_sacrifice_self: 別シグニ(source)が持ち、victim が条件を満たすとき source 自身を犠牲（WX20-055/CP01-032/P10-052近似）
 *   action.type BANISH_SUBSTITUTE（コスト払い型）:
 *     - discardSpell N: source が持ち、手札からスペルN枚を捨てて victim を残す（WX10-033=自身限定／trigger.filter.thisCardOnly）
 *     - trashStackSpell N: source の下からスペルN枚をトラッシュして victim を残す（WX11-029=任意の自シグニ）
 * isOwnerTurn=victim オーナーのターンか（バトルでは常に false=相手ターン）。
 */
export function collectBanishSubstitutes(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  victimNum: string,
): BanishSubstituteOption[] {
  const result: BanishSubstituteOption[] = [];
  const baseNum = (n: string) => n.includes('#') ? n.slice(0, n.indexOf('#')) : n;
  const isSpell = (n: string) => cardOf(cardMap, n)?.Type === 'スペル';
  const tops: string[] = [];
  const stackOf = new Map<string, string[]>();
  for (const stack of fieldSigniStacks(state)) {
    const t = stack?.at(-1);
    if (t) { tops.push(t); stackOf.set(t, stack!); }
  }
  const victimCard = cardOf(cardMap, victimNum);
  const riseHolder = (n: string) => hasRiseIcon(cardOf(cardMap, n));

  for (const sourceNum of tops) {
    for (const eff of (effectsMap.get(sourceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as any; // STUB（犠牲型）or BanishSubstituteAction（コスト型）

      // ── 犠牲型（STUB BANISH_SUBSTITUTE + banishSubstitute）──
      if (act.type === 'STUB' && act.id === 'BANISH_SUBSTITUTE' && act.banishSubstitute) {
        const bs = act.banishSubstitute;
        if (bs.oppTurnOnly && isOwnerTurn) continue;
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        if (bs.pattern === 'self_sacrifice_other') {
          if (sourceNum !== victimNum) continue;
          const excludeSourceFromSacrifice = bs.sacrificeFilter?.excludeSelf ?? true;
          for (const n of tops) {
            if (excludeSourceFromSacrifice && n === sourceNum) continue;
            if (bs.sacrificeClass && !(cardMap.get(baseNum(n))?.CardClass ?? '').includes(bs.sacrificeClass)) continue;
            result.push({ kind: 'sacrifice', sourceNum, sacrificeNum: n });
          }
        } else if (bs.pattern === 'protect_other_sacrifice_self') {
          const excludeSourceFromVictims = bs.victimTarget?.filter?.excludeSelf ?? true;
          if (excludeSourceFromVictims && sourceNum === victimNum) continue;
          if (bs.victimFilter === 'riseIcon' && !riseHolder(victimNum)) continue;
          // 🆕§5.3 `O-311`＝「このシグニの【出】能力で選んだシグニ」（`WXDi-P10-052-E2`）＝**選んだ1体だけ**を守る。
          //   🔴旧＝`otherAny`（他の味方シグニ全部）に近似しており、選んでいないシグニまで身代わりで守れた。
          //   ⚠記録が無い（【出】で選んでいない）なら誰も守らない（fail-closed）。
          if (bs.victimFilter === 'chosenByOnPlay' && state.on_play_chosen_signi?.[sourceNum] !== victimNum) continue;
          if (!victimCard) continue;
          result.push({ kind: 'sacrifice', sourceNum, sacrificeNum: sourceNum });
        }
        continue;
      }

      // ── アップ状態のこのシグニをダウンし、下1枚とエナ1枚をトラッシュ（`WXDi-P06-034`）──
      // 🔴2026-12-24＝旧はバトルのときだけ、しかも確認なしで一番下のカードと先頭のエナを自動で払っていた（原文は「してもよい」・効果によるバニッシュにも使える）。
      if (act.type === 'STUB' && act.id === 'BATTLE_LEAVE_REPLACE_DOWN_TRASH_UNDER_ENERGY') {
        if (sourceNum !== victimNum) continue;
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        const zoneDUE = state.field.signi.findIndex(z => z?.at(-1) === victimNum);
        if (zoneDUE < 0 || state.field.signi_down?.[zoneDUE]) continue;
        for (const [underNum] of distinctCardPicks((stackOf.get(sourceNum) ?? []).slice(0, -1), 1, cardMap)) {
          for (const [energyNum] of distinctCardPicks(state.energy, 1, cardMap)) {
            result.push({ kind: 'down_under_energy', sourceNum, zoneIndex: zoneDUE, underNum, energyNum });
          }
        }
        continue;
      }

      // ── アップ状態のこのシグニをダウンしてもよい（`WXDi-CP02-TK01A-E2`）──
      // 🔴2026-12-24＝旧はバトルのとき確認なしで自動適用していた。効果による離場は `selfDown` 軸が問う（ここの候補は使わない）。
      if (act.type === 'STUB' && act.id === 'BATTLE_LEAVE_REPLACE_WITH_DOWN') {
        if (sourceNum !== victimNum) continue;
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        const zoneSD = state.field.signi.findIndex(z => z?.at(-1) === victimNum);
        if (zoneSD >= 0 && !state.field.signi_down?.[zoneSD]) result.push({ kind: 'self_down', sourceNum, zoneIndex: zoneSD });
        continue;
      }

      // ── コスト払い型（action.type BANISH_SUBSTITUTE）──
      if (act.type === 'BANISH_SUBSTITUTE' && act.substituteCost) {
        if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
        // trigger フィルタ: thisCardOnly なら victim=source のみ。それ以外は自分の任意シグニ。
        const tf = act.trigger?.filter ?? {};
        if (tf.thisCardOnly && sourceNum !== victimNum) continue;
        if (tf.story && !(victimCard?.CardClass ?? '').includes(tf.story)) continue;
        if (tf.excludeSelf && victimNum === sourceNum) continue;
        const cost = act.substituteCost;
        if (cost.discardSpell) {
          for (const cardNums of distinctCardPicks(state.hand.filter(isSpell), cost.discardSpell, cardMap)) {
            result.push({ kind: 'pay_cost', sourceNum, costType: 'discardSpell', amount: cost.discardSpell, cardNums });
          }
        } else if (cost.trashStackSpell) {
          const under = (stackOf.get(sourceNum) ?? []).slice(0, -1); // 下のカード（トップ以外）
          for (const cardNums of distinctCardPicks(under.filter(isSpell), cost.trashStackSpell, cardMap)) {
            result.push({ kind: 'pay_cost', sourceNum, costType: 'trashStackSpell', amount: cost.trashStackSpell, cardNums });
          }
        } else if (cost.lifeCrash) {
          // §3タスク6 D（WX14-026）: 自分のライフクロスを割ってバニッシュを回避。ライフが足りなければ選べない。
          if (state.life_cloth.length >= cost.lifeCrash) result.push({ kind: 'pay_cost', sourceNum, costType: 'lifeCrash', amount: cost.lifeCrash });
        }
        // 🔑**`powerReduction`（`WX06-019-E1`）をここに足してはいけない**（§5.3 `O-276`・2026-09-08 に確認）。
        //   この collector は**バトルのバニッシュ経路**（`BattleScreen` の battle ladder）が読む。
        //   `WX06-019-E1` の原文は「**対戦相手の効果によって**場を離れる場合」＝**バトルでは発動しない**。
        //   実装は別軸に在る＝`collectLeaveSubstituteOptions` の `powerReduction` 軸
        //   （`applyEffectLeavePowerReductionSubstitute`＝`effectExecutor.ts`）で、**効果による離場全般**
        //   （バニッシュ／バウンス／エナ送り／トラッシュ）を `victimOwner === 'opponent'` の一点で
        //   「相手の効果起因」に絞っている。⚠旧コメント「バトル外のため未対応」は**未実装の意味に読める誤記**だった。
        continue;
      }
    }
  }

  // 🆕§5.3 `O-58` 段2（2026-09-02）＝**victim に付いている札を対価にする任意置換**。
  // 🔴旧はどちらも防御側の battle ladder が**無条件で自動適用**しており、原文の「〜して**もよい**」＝
  //   「チャーム／アクセを残してバニッシュを受ける」という選択が player から奪われていた
  //   （しかもアタッカー側には1本も無い＝`O-58` の非対称そのもの）。
  // ⚠**victim のゾーンを引いてから**候補にする（付いている札はゾーンに紐づく）。
  const victimZone = state.field.signi.findIndex(stack => stack?.at(-1) === victimNum);
  if (victimZone >= 0) {
    // ① CHARM_PROTECTION（`WX04-052-E1`）＝盤面の別シグニが持つ【常】。victim が filter に合うときだけ。
    const charmNum = state.field.signi_charms?.[victimZone] ?? null;
    if (charmNum) {
      for (const sourceNum of tops) {
        for (const eff of (effectsMap.get(sourceNum) ?? [])) {
          if (eff.effectType !== 'CONTINUOUS' || eff.action?.type !== 'CHARM_PROTECTION') continue;
          if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, sourceNum)) continue;
          const filter = (eff.action as { signiFilter?: import('../types/effects').TargetFilter }).signiFilter;
          if (filter && !matchesFilter(cardMap.get(victimNum) ?? cardMap.get(baseNum(victimNum)), filter)) continue;
          result.push({ kind: 'trash_charm', sourceNum, charmNum, zoneIndex: victimZone });
          break;
        }
      }
    }
    // ①' COOKING_BANISH_SUBSTITUTE（`WX17-048-E1`）＝victim に付いている【アクセ】1枚をトラッシュ。
    // 🔴2026-12-24＝旧はバトルのときだけ・確認なしで先頭のアクセを自動で置いていた（原文は「してもよい」・原因を限定しない）。
    if ((victimCard?.CardClass ?? '').includes('調理')) {
      const cookSrc = tops.find(n => (effectsMap.get(n) ?? []).some(eff => eff.effectType === 'CONTINUOUS'
        && eff.action?.type === 'STUB' && (eff.action as import('../types/effects').StubAction).id === 'COOKING_BANISH_SUBSTITUTE'
        && checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, n)));
      if (cookSrc) for (const [acceNum] of distinctCardPicks(state.field.signi_acce?.[victimZone] ?? [], 1, cardMap)) {
        result.push({ kind: 'trash_acce', sourceNum: cookSrc, acceNum, zoneIndex: victimZone });
      }
    }
    // ② ACCE_BANISH_SUBSTITUTE（`WXDi-P09-TK03A-E1`）＝**アクセ自身**が持つ【常】。
    //    ⚠行き先は**ゲーム外**（障害③）。回避が成立すると victim はダウンする。
    for (const acceNum of (state.field.signi_acce?.[victimZone] ?? [])) {
      const hasAcceSub = (effectsMap.get(acceNum) ?? effectsMap.get(baseNum(acceNum)) ?? []).some(eff => {
        const act = eff.action as import('../types/effects').StubAction;
        return eff.effectType === 'CONTINUOUS' && act?.type === 'STUB' && act.id === 'ACCE_BANISH_SUBSTITUTE';
      });
      if (hasAcceSub) result.push({ kind: 'exile_acce', sourceNum: acceNum, acceNum, zoneIndex: victimZone });
    }
    // ③ 🆕§5.3 `O-531`（2026-09-17）＝**下からカードN枚をトラッシュして回避**の**任意版**（`WX16-002-E1`）。
    //    🔴2026-12-24＝どのカードを置くかは持ち主が選ぶ（旧＝一番下から自動）。強制版（`WX22-034-E2`）も
    //      `mandatory` を付けて出す＝断れず、置くカードだけを選ぶ。
    for (const sub of collectRiseBanishSubstitutes(state, cardMap, effectsMap, otherState, isOwnerTurn)) {
      if (sub.zoneIndex !== victimZone || sub.cardNum !== victimNum) continue;
      for (const cardNums of distinctCardPicks((state.field.signi[sub.underZoneIndex ?? victimZone] ?? []).slice(0, -1), sub.count, cardMap)) {
        result.push({ kind: 'trash_under', sourceNum: sub.sourceNum, count: sub.count, zoneIndex: victimZone, cardNums,
          ...(sub.optional ? {} : { mandatory: true }), ...(sub.anyLeave ? { anyLeave: true } : {}),
          ...(sub.underZoneIndex !== undefined ? { underZoneIndex: sub.underZoneIndex } : {}) });
      }
    }
  }
  return result;
}

/**
 * ALL_ZONE_BLACK: effectsMap 中のすべてのカードを走査し、
 * CONTINUOUS STUB 'ALL_ZONE_BLACK' を持つカードの CardNum 集合を返す。
 * これらのカードはすべての領域（手札・エナ・トラッシュ等）で黒でもある。
 */
export function collectAllZoneBlackCardNums(
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): Set<string> {
  const result = new Set<string>();
  for (const [cardNum, effs] of effectsMap) {
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ALL_ZONE_BLACK') { result.add(cardNum); break; }
    }
  }
  return result;
}

/**
 * ALL_COLOR: フィールド上のシグニが ALL_COLOR CONTINUOUS 効果を持ち、かつ条件（トラッシュ内の種類数）を満たすなら
 * そのシグニ CardNum のセットを返す。これらのシグニはすべての色を持つ。
 */
export function collectAllColorSigni(
  ownerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  otherState?: PlayerState,
  isOwnerTurn = true,
): Set<string> {
  // 🆕🏁**§5.3 `O-344`（2026-09-14・第317バッチ）＝条件は `activeCondition` から読む。**
  // 🔴**旧実装はカード原文の regex（`([０-９\d]+)種類以上` / `カード名に《X》を含む`）で条件を復元**しており、
  //   ①`activeCondition` が live に無いので**逆翻訳に条件が出ない**（原文照合が効かない）
  //   ②外れると `required = 10` / `nameFilter = ''` の**既定値**へ落ちる。
  //   ⚠その既定値は**無条件の札にも掛かる**＝`WX22-025-E3`（原文「このシグニはすべての色を得る」＝条件なし）は
  //     「トラッシュにシグニが10種類以上」を勝手に要求されていた＝**過少実行**（これが A群 miss 1 の正体）。
  // 🔑受け皿は既存＝`TRASH_HAS_CARD{filter, minCount, distinctName}` は両 union・両評価器とも実装済み。
  const result = new Set<string>();
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    const effs = effectsMap.get(top) ?? [];
    for (const eff of effs) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'ALL_COLOR') continue;
      // ⚠`activeCondition` が無い＝原文に条件が無い（`WX22-025-E3`）＝常に成立でよい。
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState ?? ownerState, isOwnerTurn, cardMap, top)) continue;
      result.add(top);
    }
  }
  return result;
}

/**
 * GRANT_FIELD_SIGNI_ABILITY（【レイヤー】の《レイヤーアイコン》能力付与等）:
 * 場のシグニが持つ CONTINUOUS の GRANT_FIELD_SIGNI_ABILITY 宣言を読み、
 * フィルタに合う自分の場のシグニ全員（付与元自身を含む）へ abilities を付与する。
 * 同型の付与元が複数あればそれぞれ別ソースとして重複付与される（ルール通り）。
 * Returns: signiInstanceId → 追加 CardEffect[] のマップ
 */
export function collectGrantedFromLayer(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  effectivePowers?: Map<string, number>,
): Map<string, CardEffect[]> {
  // 付与宣言のゲート（activeCondition）に実効パワー参照があると、渡さないと**表記パワーへフォールバック**して
  // 「バフしても付与されない」過小実行になる（タスク12(cxii)）。渡されなければ**受け取った effectsMap から計算**する。
  // ⚠この effectsMap は「レイヤー付与を足す前」なので循環しない（付与の中身がパワーを変えても、
  //   ゲート判定に使うのは付与前のパワー＝同時適用の1段近似）。activeCondition が無ければ計算しない。
  let _powers = effectivePowers;
  const powersOf = (): Map<string, number> =>
    (_powers ??= calcFieldPowers(ownerState, otherState, isOwnerTurn, effectsMap, cardMap));
  const result = new Map<string, CardEffect[]>();
  type GrantAction = import('../types/effects').GrantFieldSigniAbilityAction;

  // 1) 場のシグニから付与宣言を収集（付与先オーナーごとに分ける）。thisCardOnly の判定に付与元 top を保持。
  const selfGrants: Array<{ g: GrantAction; src: string; fromPlayer?: boolean }> = [];   // targetOwner 省略/self: 自分の場へ付与
  const oppGrants: Array<{ g: GrantAction; src: string; fromPlayer?: boolean }> = [];    // targetOwner:'opponent': 対戦相手の場へ付与
  // 🆕2026-12-05（バグ報告 9c6a202a）＝チアゾーンのシグニも「場のシグニ」＝付与元にも付与先にもなる（`fieldSigniStacks`）。
  //   🔴旧＝シグニゾーン3つだけを見ていた＝チアゾーンからアタックした《獅子の栄光　ヘラクレース》に《先導の堕天使　シェムハザ》の【自】が付かなかった。
  for (const stackG of fieldSigniStacks(ownerState)) {
    const top = stackG?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      // SEQUENCE 直下も走査する（「パワーは＋Nされ、このシグニは「Q」を得る」＝
      // SEQUENCE[POWER_MODIFY, GRANT_FIELD_SIGNI_ABILITY] の連用中止形。WXDi-P11-046 等）
      const actions = eff.action.type === 'SEQUENCE'
        ? (eff.action as import('../types/effects').SequenceAction).steps
        : [eff.action];
      if (eff.activeCondition && !checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, top, powersOf())) continue;
      for (const act of actions) {
        if (act.type === 'GRANT_FIELD_SIGNI_ABILITY') {
          const g = act as GrantAction;
          (g.targetOwner === 'opponent' ? oppGrants : selfGrants).push({ g, src: top });
          continue;
        }
        // 🏁**§5.3 `O-60` 第70バッチ（2026-09-04）＝引用付与 catch-all の第2の消費地点を撤去した。**
        //   🔴ここは CONTINUOUS の `GRANT_ABILITY_INNER_TEXT` / `GRANT_QUOTED_AUTO_ABILITY` /
        //     `GRANT_QUOTED_ABILITY` を受け、`abilityBlockTextOf` で**原文のブロックを読み直して**
        //     引用【自】を `parseCardEffects` に食わせ直していた（`census:enginetext` A群の2行目）。
        //   ⇒ 第64〜68で live 27効果を全部受け皿か明示 defer へ移し、第69で parser の生成地点を畳んだので
        //     この分岐に来る木はもう存在しない（`execStubPart1` の本体側と同時に撤去）。
        //   ⚠**引用付与は parser 側で構造化する**＝CONTINUOUS の付与は
        //     `GRANT_FIELD_SIGNI_ABILITY{rawText}` / `GRANT_SIGNI_ABOVE_ABILITY{rawText}` が受け皿。
      }
    }
  }

  // プレイヤー自身へゲーム中付与されたCONTINUOUSも、同じシグニ能力付与レイヤーへ載せる。
  for (const eff of (ownerState.game_granted_effects ?? [])) {
    if (eff.effectType !== 'CONTINUOUS') continue;
    if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, '', powersOf())) continue;
    const actions = eff.action.type === 'SEQUENCE' ? eff.action.steps : [eff.action];
    for (const act of actions) {
      if (act.type !== 'GRANT_FIELD_SIGNI_ABILITY') continue;
      const g = act as GrantAction;
      (g.targetOwner === 'opponent' ? oppGrants : selfGrants).push({ g, src: '', fromPlayer: true });
    }
  }
  if (selfGrants.length === 0 && oppGrants.length === 0) return result;

  // 2) フィルタに合う付与先の場のシグニへ付与（thisCardOnly は付与元自身のみ）
  const apply = (grants: Array<{ g: GrantAction; src: string; fromPlayer?: boolean }>, tgtState: PlayerState) => {
    if (grants.length === 0) return;
    const stacksT = fieldSigniStacks(tgtState);
    for (let zi = 0; zi < stacksT.length; zi++) {
      const top = stacksT[zi]?.at(-1);
      if (!top) continue;
      const card = cardOf(cardMap, top);
      for (const { g, src, fromPlayer } of grants) {
        if (g.thisCardOnly && top !== src) continue;
        if (g.filter && !matchesFilter(card, g.filter)) continue;
        if (fromPlayer && g.filter && !matchesStateFilter(tgtState, zi, g.filter, cardMap)) continue;
        // 🆕2026-12-06（§5.8 `WX05-019`）＝【常】の付与の時点＝付与元が場に出た時点（能力を失った後に出た付与元の付与は残る）。
        const t = fromPlayer ? undefined : enteredAt(src && fieldSigniStacks(ownerState).some(s => s?.at(-1) === src) ? ownerState : otherState, src);
        result.set(top, [...(result.get(top) ?? []), ...(t === undefined ? g.abilities : g.abilities.map(a => ({ ...a, grantedAt: t })))]);
      }
    }
  };
  // 🆕2026-12-06（§5.8 `WX14-023-E2`・`WX13-029-E1`③）＝「新たに能力を得られない」側には付与しない
  //   （自分の場への付与＝自分の効果＝ヴェルサも効く／相手の場への付与＝③だけ）。
  if (!isAllSigniAbilityGainBlocked(ownerState, otherState, true, isOwnerTurn, cardMap, effectsMap)) apply(selfGrants, ownerState);
  if (!otherState.ability_gain_blocked_this_turn) apply(oppGrants, otherState);
  return result;
}

/**
 * GRANT_ACCE_HOST_ABILITY:
 * 【アクセ】として付いているカードが持つ CONTINUOUS の GRANT_ACCE_HOST_ABILITY 宣言を読み、
 * フィルタに合うホストシグニ（アクセが付いているシグニ）へ abilities を付与する。
 * Returns: hostSigniInstanceId → 追加 CardEffect[] のマップ
 */
export function collectGrantedFromAcce(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): Map<string, CardEffect[]> {
  const result = new Map<string, CardEffect[]>();
  type GrantAcce = import('../types/effects').GrantAcceHostAbilityAction;
  for (let zi = 0; zi < 3; zi++) {
    const acceNums = acceCardsAt(ownerState.field, zi);
    if (acceNums.length === 0) continue;
    const hostTop = ownerState.field.signi[zi]?.at(-1);
    if (!hostTop) continue;
    const hostCard = cardOf(cardMap, hostTop);
    for (const acceNum of acceNums) for (const eff of (effectsMap.get(acceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action.type !== 'GRANT_ACCE_HOST_ABILITY') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, acceNum)) continue;
      const g = eff.action as GrantAcce;
      if (g.filter && !matchesFilter(hostCard, g.filter)) continue;
      // byChoice（SPK01-11 ラズベリー）: 装着時に選んだ1能力（acce_choice[acceNum]）だけを付与する。
      // 未選択（インデックス未登録）の間は付与しない。
      if (g.byChoice) {
        const idx = ownerState.acce_choice?.[acceNum];
        if (idx === undefined || idx < 0 || idx >= g.abilities.length) continue;
        result.set(hostTop, [...(result.get(hostTop) ?? []), g.abilities[idx]]);
        continue;
      }
      result.set(hostTop, [...(result.get(hostTop) ?? []), ...g.abilities]);
    }
  }
  return result;
}

/**
 * GRANT_SOUL_HOST_ABILITY:
 * 【ソウル】として付いているカードが持つ CONTINUOUS の GRANT_SOUL_HOST_ABILITY 宣言を読み、
 * フィルタに合うホストシグニ（ソウルが付いているシグニ）へ abilities を付与する。
 * Returns: hostSigniInstanceId → 追加 CardEffect[] のマップ
 */
export function collectGrantedFromSoul(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): Map<string, CardEffect[]> {
  const result = new Map<string, CardEffect[]>();
  type GrantSoul = import('../types/effects').GrantSoulHostAbilityAction;
  for (let zi = 0; zi < 3; zi++) {
    const soulNum = (ownerState.field.signi_soul ?? [])[zi] ?? null;
    if (!soulNum) continue;
    const hostTop = ownerState.field.signi[zi]?.at(-1);
    if (!hostTop) continue;
    const hostCard = cardOf(cardMap, hostTop);
    for (const eff of (effectsMap.get(soulNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (eff.action.type !== 'GRANT_SOUL_HOST_ABILITY') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, soulNum)) continue;
      const g = eff.action as GrantSoul;
      if (g.filter && !matchesFilter(hostCard, g.filter)) continue;
      result.set(hostTop, [...(result.get(hostTop) ?? []), ...g.abilities]);
    }
  }
  return result;
}

/**
 * GRANT_UNDER_SIGNI_* / GRANT_SIGNI_ABOVE_ABILITY:
 * スタック（ライズ状態）シグニ間の CONTINUOUS 能力付与を収集する。
 * - トップシグニが GRANT_UNDER_SIGNI_* スタブを持つ → 下のカードの効果をトップに付与
 * - 下のカードが GRANT_SIGNI_ABOVE_ABILITY アクションを持つ → 指定効果をトップに付与
 * Returns: topSigniInstanceId → 追加 CardEffect[] のマップ
 */
export function collectGrantedFromUnderSigni(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
  // 🆕`O-65`：`activeCondition` のフェイズ限定を効かせるために必要（渡さないと `checkActiveCondition` が
  // true を返して**恒久 no-op** になる）。`WXK08-048-E1`＝「あなたのアタックフェイズの間、このシグニは
  // このカードの下にある…シグニの【自】能力を得る」が**常時付与**になっていた。
  turnPhase?: TurnPhase,
): Map<string, CardEffect[]> {
  const result = new Map<string, CardEffect[]>();
  // 🆕§5.3 `O-66`③：**この関数はもう `EffectText` を読まない**（全角→半角の `toHW` も不要になった）。
  //   付与の中身は `StubAction.underAbilityGrant` が運ぶ。

  for (let zi = 0; zi < 3; zi++) {
    const stack = ownerState.field.signi[zi];
    if (!stack || stack.length < 2) continue;

    const topNum = stack[stack.length - 1];
    const underNums = stack.slice(0, -1);
    const topBaseNum = topNum.includes('#') ? topNum.slice(0, topNum.indexOf('#')) : topNum;
    const topCard = cardMap.get(topBaseNum);

    // Pattern A: トップシグニの CONTINUOUS スタブ → 下のカードから効果を収集
    // 🔴**`topNum` は実戦では必ずインスタンスID（`WX21-024#1`）**だが、`effectsMap` は**カード番号キー**が基本
    //   （インスタンスIDのエントリは card_identity_overrides / granted_effects が作った分だけ）。
    //   そのため旧実装は **実機で Pattern A が一度も見つからず、この付与は丸ごと no-op** だった
    //   （golden は素のカード番号で盤面を作るので緑のまま通っていた＝§5.3 `O-66`③ の実機検証で発覚）。
    //   ⚠下のカード側（`unBase`）は最初から番号へ落としていたので、**上側だけが穴**だった。
    for (const eff of (effectsMap.get(topNum) ?? effectsMap.get(topBaseNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, topNum, undefined, undefined, turnPhase)) continue;
      if (eff.action.type !== 'STUB') continue;
      const stub = eff.action as import('../types/effects').StubAction;

      // 🆕**§5.3 `O-66`③（2026-08-25）＝「下のカードの能力を得る」3種は payload で読む。**
      // 🔴**旧実装は `cardMap` の `EffectText`（＋`BurstText`）を regex で読んでいた**（`O-60` と同型）＝
      //   ①**JSON を見ても何が付与されるか分からない** ②`txt.includes('【常】')` のように**カード全文**を
      //   見るので、**同じカードの別の能力**に書かれた【常】【自】【起】まで拾って種別を広げていた
      //   （`WX21-024` は【出】と【常】を持つので、下のカードの【自】【起】まで得る形に化けうる）。
      // ⚠**ペイロードが無い宣言は何も付与しない（fail-closed）**＝parser が落としても「効かない」で済み、
      //   「下の全カードの全能力を得る」には**ならない**。
      const grantSpec = (stub as import('../types/effects').StubAction).underAbilityGrant;
      if (grantSpec && (stub.id === 'GRANT_UNDER_SIGNI_ALL_ABILITIES'
        || stub.id === 'GRANT_UNDER_SIGNI_CONSTANT_ABILITY'
        || stub.id === 'GRANT_UNDER_SIGNI_AUTO_ABILITY_ATTACK_PHASE')) {
        const kinds = new Set(grantSpec.kinds);
        for (const un of underNums) {
          const unBase = un.includes('#') ? un.slice(0, un.indexOf('#')) : un;
          const unCard = cardMap.get(unBase);
          if (!unCard) continue;
          if (grantSpec.filter && !matchesFilter(unCard, grantSpec.filter)) continue;
          // ⚠効果の引き先は**インスタンスID優先・無ければ番号**（`GRANT_UNDER_SIGNI_ALL_ABILITIES` だけ
          //   旧実装がインスタンス側を引いていた＝両方見る形に揃えて挙動差を消す）。
          const src = effectsMap.get(un) ?? effectsMap.get(unBase) ?? [];
          const extra = src.filter(e => {
            if (!kinds.has(e.effectType as 'CONTINUOUS' | 'AUTO' | 'ACTIVATED')) return false;
            if (grantSpec.eichiOnly && e.activeCondition?.type !== 'EICHI_LEVEL_SUM') return false;
            return true;
          });
          const existing = result.get(topNum) ?? [];
          result.set(topNum, [...existing, ...extra]);
        }
      }
    }

    // Pattern B: 下のカードが GRANT_SIGNI_ABOVE_ABILITY → トップに指定効果を付与
    for (const un of underNums) {
      const unBase = un.includes('#') ? un.slice(0, un.indexOf('#')) : un;
      // ⚠インスタンス側を先に引く＝能力を失った下のカード（「すべての領域にあるシグニは能力を失う」）は空になっている。
      for (const eff of (effectsMap.get(un) ?? effectsMap.get(unBase) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (eff.action.type !== 'GRANT_SIGNI_ABOVE_ABILITY') continue;
        const gsa = eff.action as GrantSigniAboveAbilityAction;
        if (gsa.filter && !matchesFilter(topCard, gsa.filter)) continue;
        const existing = result.get(topNum) ?? [];
        result.set(topNum, [...existing, ...gsa.abilities]);
      }
    }
  }

  return result;
}

/**
 * 「このシグニはこのカードの下にある〜のシグニの…能力と、**限定条件を得る**」（`WX21-024-E2`・`underAbilityGrant.grantRestriction`）で
 * 得ている限定条件（`Restriction` 列の文字列）。公式FAQ＝＜タウィル＞のルリグで「タマ限定」の《アークゲイン》を下に置くと、
 * 得た限定条件を満たさないのでルール処理でトラッシュに置かれる（`limitExcess.planRestrictionLoss` が読む）。
 */
export function gainedRestrictionsFromUnder(
  stack: readonly string[] | null | undefined,
  effectsMap: Map<string, CardEffect[]>,
  cardMap: Map<string, CardData>,
): string[] {
  if (!stack || stack.length < 2) return [];
  const base = (n: string) => (n.includes('#') ? n.slice(0, n.indexOf('#')) : n);
  const top = stack[stack.length - 1];
  const out: string[] = [];
  for (const eff of (effectsMap.get(top) ?? effectsMap.get(base(top)) ?? [])) {
    if (eff.effectType !== 'CONTINUOUS' || eff.action.type !== 'STUB') continue;
    const spec = (eff.action as import('../types/effects').StubAction).underAbilityGrant;
    if (!spec?.grantRestriction) continue;
    for (const un of stack.slice(0, -1)) {
      const card = cardMap.get(un) ?? cardMap.get(base(un));
      if (!card || (spec.filter && !matchesFilter(card, spec.filter))) continue;
      if (card.Restriction && card.Restriction !== '-') out.push(card.Restriction);
    }
  }
  return out;
}

/**
 * ALL_CARDS_COLOR_CHANGE_BLACK: フィールド上のシグニが ALL_CARDS_COLOR_CHANGE_BLACK CONTINUOUS 効果を
 * 持ちアクティブであれば true を返す。そのプレイヤーのすべてのカードは黒でもある。
 */
export function hasAllCardsColorBlack(
  state: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): boolean {
  for (const top of [...fieldSigniStacks(state).map(s => s?.at(-1)), ...activeKeyAbilitySources(state)]) {   // 🔴2026-12-23＝キーも（WXK07-005）
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'ALL_CARDS_COLOR_CHANGE_BLACK') continue;
      if (checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, top)) return true;
    }
  }
  return false;
}

// 🏁§5.3 `O-94`②＝`OPP_ZONE_PLACEMENT_RESTRICT` の判定は `deployLimit.ts` の `deployLimitBlockReason` へ移した
//   （旧 `collectCenterZoneDeployRestrict` は呼び出しが通常召喚UIの1箇所だけで、CPU 配置・効果配置が素通りしていた。
//    レベル3とゾーン1のハードコードも `StubAction.zonePlacementRestrict` のペイロードへ移した）。

/**
 * DEPLOY_RESTRICT（配置数制限・CONTINUOUS）: 「対戦相手はシグニをN体までしか場に出せない」を
 * 持つシグニ/ルリグが opponentState の場にある場合、myState（配置しようとする側）のシグニ配置数上限 N を返す。
 * WX07-006（レゾナ・【常】）等の恒久版。AUTO版（このターン限定）は PlayerState.signi_deploy_count_limit フラグで別途処理。
 * 見つからなければ undefined。cap は原文 EffectText の「N体まで」から読む（DEPLOY_RESTRICT stub と同じ text ベース）。
 */
export function collectDeployCountLimit(
  opponentState: PlayerState,
  myState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOpponentTurn: boolean,
): number | undefined {
  const candidates: string[] = [
    ...fieldSigniStacks(opponentState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    ...(opponentState.field.lrig?.at(-1) ? [opponentState.field.lrig.at(-1)!] : []),
  ];
  let cap: number | undefined;
  for (const cn of candidates) {
    const base = cn.split('#')[0]; // instance id（CARDNUM#N）→ base cardNum

    for (const eff of (effectsMap.get(base) ?? effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, opponentState, myState, isOpponentTurn, cardMap, cn)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'DEPLOY_RESTRICT') continue;
      // §5.3 `O-60` 第4バッチ＝**payload だけを読む**（旧実装はここでも `EffectText` を regex で読んでおり、
      // execStubPart3 の同じ判定と二重管理になっていた）。⚠**主語が相手側でない宣言はここでは効かない**
      // （この関数は「相手の場にある札が myState の配置数を縛る」経路）。
      const specDR = act.deployRestrict;
      if (!specDR || specDR.kind !== 'count' || specDR.cap === undefined) continue;
      if (specDR.subject === 'self') continue;
      cap = cap === undefined ? specDR.cap : Math.min(cap, specDR.cap);
    }
  }
  return cap;
}

/**
 * FORCE_PLACE_FRONT (CONTINUOUS): 「対戦相手がシグニを配置する場合、可能ならばこのシグニの正面に配置しなければならない」。
 * opponentState = この能力を持つシグニのプレイヤー（配置を強制する側）
 * myState       = シグニを配置しようとしているプレイヤー（強制される側）
 * 戻り値: myState が配置を強制されるゾーン番号の集合（該当シグニの正面＝2-j。空きゾーンのみ）。
 *   空集合 = 強制なし（該当シグニなし、または正面ゾーンがすべて埋まっている＝「可能ならば」不成立）。
 */
export function collectForcePlaceFrontZones(
  opponentState: PlayerState,
  myState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOpponentTurn: boolean,
  /** 🆕2026-12-21（PLAN `O-600`・ユーザー決定）＝「配置し直す」用＝いま埋まっている正面も数える（全部を置き直すので）。 */
  ignoreOccupancy = false,
): Set<number> {
  const zones = new Set<number>();
  let freeFront = false;
  for (let j = 0; j < opponentState.field.signi.length; j++) {
    const cn = opponentState.field.signi[j]?.at(-1);
    if (!cn) continue;
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').BlockActionAction;
      if (act.type !== 'BLOCK_ACTION' || act.actionId !== 'FORCE_PLACE_FRONT') continue;
      if (!checkActiveCondition(eff.activeCondition, opponentState, myState, isOpponentTurn, cardMap, cn)) continue;
      const front = 2 - j; // 盤面ミラー：相手ゾーンjの正面は自分ゾーン2-j
      if (!ignoreOccupancy && myState.field.signi[front]?.length) continue; // 正面が空きのときのみ強制
      // 🆕2026-12-21（PLAN `O-599`・公式FAQ `WXDi-P03-043`）＝「可能ならば」＝**置けない正面は強制しない**。
      //   《無》×N を払えば置ける正面（《ミュウ＝ブロッサム》）は「支払いは強制しない」＝払わずに別のゾーンを選べる。
      //   🔴旧＝空きしか見ず、正面が「消された」ゾーンでも強制してどこにも置けなかった。
      const block = findSigniZoneBlock(myState, front);
      if (block && !(block.colorless && block.colorless > 0)) continue;   // 置けない（消されたゾーン等）
      zones.add(front);
      if (!block) freeFront = true;
    }
  }
  // 払わずに置ける正面が1つも無ければ強制しない。1つでもあれば、払えば置ける正面も選べる（2体なら「どちらかの正面」＝FAQ）。
  return freeFront ? zones : new Set<number>();
}

/**
 * 🆕2026-12-21（PLAN `O-600`・ユーザー決定）＝「あなたのすべてのシグニを好きなように配置し直す」で、
 * 相手の《ギロッポン》の正面（`requireFrontZones`）に1体も置いていない配置を直す。
 * ■ 配置し直さない（任意で今の並びのまま）ときは置いていないので掛けない。
 * ■ 置ける正面が無い・動かせるシグニが無いならそのまま。直すときは正面の若いゾーンへ、正面の外の動かせるシグニを入れ替えで移す。
 */
export function applyRearrangeFrontRequirement(
  arrangement: string[], requireFrontZones: number[] | undefined, movable: string[], currentTops: string[], optional: boolean,
): string[] {
  const req = requireFrontZones ?? [];
  if (req.length === 0) return arrangement;
  if (optional && [0, 1, 2].every(i => (arrangement[i] ?? '') === (currentTops[i] ?? ''))) return arrangement;
  if (req.some(z => !!arrangement[z])) return arrangement;
  const from = [0, 1, 2].find(i => !req.includes(i) && !!arrangement[i] && movable.includes(arrangement[i]));
  if (from === undefined) return arrangement;
  const to = [...req].sort((a, b) => a - b)[0];
  const next = [...arrangement];
  [next[from], next[to]] = [next[to] ?? '', next[from]];
  return next;
}

/**
 * FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM / FROZEN_SIGNI_TO_TRASH_ON_LEAVE:
 * フィールド上のCONT効果を検査し、凍結シグニバニッシュの置換先を返す。
 * - frozenBanishToDeckBottom: 相手の凍結シグニのバニッシュ先をデッキ下に変更
 * - frozenLeaveToTrash: 相手の凍結シグニが場を離れる場合トラッシュへ
 *
 * どちらも ownerState が置換能力の holder 側。FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM の原文は
 * 「このシグニとのバトルによって」だが StubAction に bySource を持たないため、新語彙は足さず
 * battlingHolderNum と holder instance の一致を追加ガードにする。
 */
/**
 * 🆕`OPP_SIGNI_LEAVE_TO_TRASH`（§5.3 `O-299` 第261バッチ・2026-09-11・`WXDi-P04-037-E1`）＝
 * 「【常】：**対戦相手のターンの間**、対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる。」
 *
 * 🔴**旧実装は宣言を1度も読んでいなかった**＝この効果は `CONTINUOUS` なので `executeAction` を通らず、
 *   同名 STUB のハンドラ2本（`execStubPart2`＝`banish_redirect` を立てる／`execStubPart3`＝対象を選んで
 *   トラッシュする**能動効果**）は**どちらも呼ばれない**。⇒ 真 no-op（`census:stubs` A群は
 *   「ハンドラが在る」ので緑・逆翻訳も原文どおり＝**どの計器にも映らない**型）。
 *
 * 🔑**宣言者は「離場させた側」**＝原文の「対戦相手」は宣言者から見た相手なので、
 *   funnel では `ctx.ownerState`（効果のコントローラー）側を走査する。
 *   ⚠victim の盤面を守る既存軸（`downProtector` 等）とは**走査する側が逆**。
 * ⚠期間（「対戦相手のターンの間」）は `activeCondition` が持つ＝`isOwnerTurn` は**宣言者視点**で渡す。
 */
/**
 * 🆕**「〈期間〉、〈フィルタ〉対戦相手のシグニが場を離れる場合、代わりにトラッシュに置かれる」の唯一の述語**
 * （§5.3 `O-299` 第262バッチ・2026-09-11・`WX24-P4-002-E1`③）。
 *
 * 🔑**バトル経路（`BattleScreen`）と効果経路（`banishDestination` / `collectLeaveSubstituteOptions`）が
 *   この1本を読む**＝片側だけに書くと「バトルでは効くのに効果では効かない」型に戻る（`O-299` の共通の壊れ方）。
 *
 * ⚠**「能力を持たない」は印刷能力だけでは足りない**＝同じアーツの②が `REMOVE_ABILITIES` で能力を奪うので、
 *   `abilities_removed` に載っている個体も「能力を持たない」に含める（原文の括弧書き
 *   「このアーツの使用後に場に出たシグニにもこの効果の影響を与える」＝**その時点で**判定する）。
 */
export function leaveToTrashWindowApplies(
  declarer: PlayerState,
  victimState: PlayerState,
  victimNum: string,
  cardMap: Map<string, CardData>,
  /** 🆕2026-12-22（§5.3 `O-605`）＝【常】で得ているキーワード能力を見る材料（`isOwnerTurn`＝場を離れるシグニの持ち主のターンか）。場を離れる**前**の盤面で渡す。 */
  env?: { isOwnerTurn: boolean; effectsMap: Map<string, CardEffect[]>; effectivePowers?: Map<string, number> },
): boolean {
  const windows = declarer.leave_to_trash_windows ?? [];
  if (windows.length === 0) return false;
  const baseVictim = victimNum.includes('#') ? victimNum.slice(0, victimNum.indexOf('#')) : victimNum;
  const card = cardOf(cardMap, victimNum);
  // 🔑**「能力を持たない」の定義は1本に寄せる**＝`matchesFilter({noAbilities:true})`（同ファイル）。
  //   自前で `EffectText` を見ると **CSV が素のシグニを `'-'` で持つ**規約や
  //   「解析済み効果が1件でもあれば能力あり」を落として基準がずれる。
  const printedNoAbilities = !!card && matchesFilter(card, { noAbilities: true });
  // 🆕2026-12-06（§5.8 `WX05-019`）＝失った後に能力を得ていれば「能力を持つ」。
  const lostAbilities = (victimState.abilities_removed ?? []).includes(victimNum)
    || (victimState.abilities_removed ?? []).includes(baseVictim);
  // 🔴2026-12-22（公式FAQ PR-289）＝印刷の能力が無いシグニでも、効果で能力を得ていれば「能力を持つ」（旧＝喪失した札でしか見ていなかった）。
  const hasNoAbilities = (printedNoAbilities || lostAbilities) && !hasGainedAbility(victimNum, victimState)
    && !(card?.gainedLifeBurstAt !== undefined && grantSurvives(perCardLossOf(victimState, victimNum), card.gainedLifeBurstAt))
    && !(env && gainsKeywordAbilityContinuously(victimState, declarer, env.isOwnerTurn, victimNum, env.effectsMap, cardMap, env.effectivePowers));
  return windows.some(w => w.turnsRemaining > 0 && (!w.requiresNoAbilities || hasNoAbilities));
}

export function collectOppSigniLeaveToTrash(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  effectivePowers?: Map<string, number>,
): boolean {
  const candidates: string[] = [
    ...fieldSigniStacks(ownerState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    ...(ownerState.field.lrig.at(-1) ? [ownerState.field.lrig.at(-1)!] : []),
    ...activeKeyAbilitySources(ownerState),
  ];
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'OPP_SIGNI_LEAVE_TO_TRASH') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cn, effectivePowers)) continue;
      return true;
    }
  }
  return false;
}
export function collectFrozenBanishOverrides(
  ownerState: PlayerState,
  otherState: PlayerState,
  isOwnerTurn: boolean,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  battlingHolderNum: string,
  effectivePowers?: Map<string, number>,
): { frozenBanishToDeckBottom: boolean; frozenLeaveToTrash: boolean } {
  let frozenBanishToDeckBottom = false;
  let frozenLeaveToTrash = false;
  const candidates: string[] = [
    ...fieldSigniStacks(ownerState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    ...(ownerState.field.lrig.at(-1) ? [ownerState.field.lrig.at(-1)!] : []),
    ...activeKeyAbilitySources(ownerState),
  ];
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, cn, effectivePowers)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB') continue;
      if (act.id === 'FROZEN_SIGNI_BANISH_TO_DECK_BOTTOM' && cn === battlingHolderNum) frozenBanishToDeckBottom = true;
      if (act.id === 'FROZEN_SIGNI_TO_TRASH_ON_LEAVE') frozenLeaveToTrash = true;
    }
  }
  return { frozenBanishToDeckBottom, frozenLeaveToTrash };
}

/**
 * ACCE_COST_REDUCTION: フィールド上にACCE_COST_REDUCTION効果を持つシグニがある場合、
 * アクセ取り付けコストの緑エナを1枚減らす。
 * ownerState のフィールドを走査して軽減量（緑色N枚分）を返す。
 */
export function collectAcceCostReduction(
  ownerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): number {
  let reduction = 0;
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ACCE_COST_REDUCTION') reduction += 1;
    }
  }
  return reduction;
}

/**
 * FIRST_SPELL_COST_UP: 各ターン、対戦相手が最初に使用するスペルの使用コストを《無×N》増加。
 * opponentState のフィールドを走査して合計増加量を返す。
 * 呼び出し側で ownerState.actions_done に 'USE_SPELL' がなければ適用する。
 */
export function collectFirstSpellCostUp(
  opponentState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): number {
  const candidates: string[] = [
    ...fieldSigniStacks(opponentState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    ...(opponentState.field.lrig.at(-1) ? [opponentState.field.lrig.at(-1)!] : []),
    ...activeKeyAbilitySources(opponentState),
  ];
  let extra = 0;
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'FIRST_SPELL_COST_UP') extra += 1;
    }
  }
  return extra;
}

/**
 * INCREASE_ACT_ABILITY_COST: 相手ターン中（= 自分のターン中）、
 * 対戦相手（= 自分）のセンタールリグとシグニの【起】能力の使用コストを《無×N》増加。
 * opponentState（カード所有者 = 相手）のフィールドを走査して合計増加量を返す。
 * isMyTurn=true（自分のターン中）のときのみ適用。
 */
export function collectIncreaseActCost(
  opponentState: PlayerState,
  isMyTurn: boolean,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): number {
  if (!isMyTurn) return 0; // カードの「相手ターン」条件 = 自分のターン中のみ
  const candidates: string[] = [
    ...fieldSigniStacks(opponentState).flatMap(s => s?.at(-1) ? [s.at(-1)!] : []),
    // 🆕2026-12-22（§5.3 `O-605`・`WXDi-P15-033-E2`）＝アシストルリグが得た能力も数える。能力を失ったルリグは数えない。
    ...lrigZoneTops(opponentState.field).filter((n): n is string => !!n && !lrigLossOf(opponentState, n)),
    ...activeKeyAbilitySources(opponentState),
  ];
  let extra = 0;
  for (const cn of candidates) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'INCREASE_ACT_ABILITY_COST') extra += act.oppActivateCostPlus ?? 1;
    }
  }
  return extra;
}

/**
 * ALL_COLOR / ALL_ZONE_BLACK / ACCE_SIGNI_ALL_COLOR / INHERIT_UNDER_SIGNI_COLOR:
 * フィールド上のシグニで「すべての色を持つ（色フィルターをバイパスできる）」シグニのCardNum集合を返す。
 * BattleScreenがExecCtxのallColorSigniNumsに渡すことで、effectExecutor/execStubのfieldCandidatesに反映。
 */
export function collectAllColorSigniForField(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  _otherState: PlayerState,
  _isOwnerTurn: boolean,
): Set<string> {
  const result = new Set<string>();

  // ALL_COLOR CONT: 条件付き全色（collectAllColorSigniと同ロジック）
  const allColorSigni = collectAllColorSigni(state, effectsMap, cardMap, _otherState, _isOwnerTurn);
  for (const cn of allColorSigni) result.add(cn);

  // ALL_ZONE_BLACK CONT: このシグニはすべての領域で黒でもある（フィールドでも黒として扱う）
  // → 黒シグニ候補扱いだが「すべての色」ではない。フィールドフィルターでは黒として扱えばよい
  // （完全全色ではなく黒追加なので別扱い。ここでは all-color バイパスには含めない）

  // story_overrides 'ALL_COLOR': ACCE_SIGNI_ALL_COLOR で既にセット済み
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (top && state.story_overrides?.[top] === 'ALL_COLOR') result.add(top);
  }

  // アクセカードの CONTINUOUS ACCE_SIGNI_ALL_COLOR：装着先ホストシグニを全色にする
  // （「これにアクセされている＜調理＞のシグニはすべての色を得る」WX22-043 クギニ）。
  // アクセカードは場のシグニではないため CONTINUOUS STUB が発火せず story_overrides に乗らない。
  // ここで signi_acce を直接走査し、ホストへ全色バイパスを付与する。
  for (let zi = 0; zi < (state.field.signi_acce?.length ?? 0); zi++) {
    const acceNums = acceCardsAt(state.field, zi);
    if (acceNums.length === 0) continue;
    const hostTop = state.field.signi[zi]?.at(-1);
    if (!hostTop) continue;
    for (const acceNum of acceNums) for (const eff of (effectsMap.get(acceNum) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ACCE_SIGNI_ALL_COLOR') result.add(hostTop);
    }
  }

  // INHERIT_UNDER_SIGNI_COLOR: スタック下の天使シグニの色を得る（色は固定ではないので全色バイパスではない）
  // → 特定色継承のため here では all-color バイパスに含めない（色条件に応じた別処理が必要）

  return result;
}

/**
 * collectAllZoneBlackSigniColors:
 * ALL_ZONE_BLACK CONTを持つカードのCardNumと黒マッピングを返す（フィールド上）。
 * シグニの色として'黒'を追加すべき対象を返す。
 */
export function collectFieldSigniExtraColors(
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  otherState: PlayerState,
  isOwnerTurn: boolean,
): Map<string, string[]> {
  const result = new Map<string, string[]>();

  for (let zi = 0; zi < fieldSigniStacks(state).length; zi++) {
    const stack = fieldSigniStacks(state)[zi];
    if (!stack?.length) continue;
    const topNum = stack[stack.length - 1];
    const extraColors: string[] = [];

    // 🆕**§5.3 `O-320`（2026-09-12）＝実行時に宣言した色の追加分**（`SPDi43-22-E1`「追加で宣言した色を得る」）。
    // 🔴ここまでの分岐はすべて **`effectsMap` の静的な宣言**から色を決めており、
    //   **実行時に決まる色を受ける口が1つも無かった**（＝原文の「宣言した色」は一度も付かなかった）。
    for (const c of [...(state.signi_extra_colors_until_opp_turn?.[topNum] ?? []), ...(state.signi_extra_colors_this_turn?.[topNum] ?? [])]) {
      if (!extraColors.includes(c)) extraColors.push(c);
    }

    // ALL_ZONE_BLACK: すべての領域で黒でもある
    const allZoneBlack = [...(effectsMap.get(topNum) ?? [])].some(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      const act = eff.action as import('../types/effects').StubAction;
      return act.type === 'STUB' && act.id === 'ALL_ZONE_BLACK';
    });
    if (allZoneBlack) extraColors.push('黒');

    // GAIN_LRIG_COLOR: ルリグの色を得る
    const hasGainLrigColor = [...(effectsMap.get(topNum) ?? [])].some(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) return false;
      const act = eff.action as import('../types/effects').StubAction;
      return act.type === 'STUB' && act.id === 'GAIN_LRIG_COLOR';
    });
    if (hasGainLrigColor) {
      const lrigTop = state.field.lrig.at(-1);
      if (lrigTop) {
        const lrigColor = cardMap.get(lrigTop)?.Color ?? '';
        // ルリグの色をすべて追加（Color列は「黒青」のような連結形式のため1文字ずつ分解）
        for (const c of [...lrigColor].filter(s => '白赤青緑黒'.includes(s))) {
          // lrig_extra_colors も含める
          if (!extraColors.includes(c)) extraColors.push(c);
        }
        for (const c of (state.lrig_extra_colors ?? [])) {
          if (!extraColors.includes(c)) extraColors.push(c);
        }
      }
    }

    // INHERIT_UNDER_SIGNI_COLOR: スタック下の天使シグニの色を得る
    const inheritUnderSpec = [...(effectsMap.get(topNum) ?? [])].map(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) return false;
      const act = eff.action as import('../types/effects').StubAction;
      return act.type === 'STUB' && act.id === 'INHERIT_UNDER_SIGNI_COLOR' ? act.inheritUnderSigniColor : false;
    }).find((spec): spec is NonNullable<import('../types/effects').StubAction['inheritUnderSigniColor']> => !!spec);
    if (inheritUnderSpec && stack.length > 1) {
      // スタック下のカード（天使）の色を得る
      for (const underCn of stack.slice(0, -1)) {
        const underCard = cardMap.get(underCn);
        if ((underCard?.CardClass ?? '').includes(inheritUnderSpec.story)) {
          const underColor = underCard?.Color ?? '';
          // Color列は連結形式のため1文字ずつ分解
          for (const c of [...underColor].filter(s => '白赤青緑黒'.includes(s))) {
            if (!extraColors.includes(c)) extraColors.push(c);
          }
        }
      }
    }

    // COLOR_INHERIT (source:'energy'): このシグニはあなたのエナゾーンにあるカードの色を追加で持つ（WX11-032・§6.1）
    const hasColorInheritEnergy = [...(effectsMap.get(topNum) ?? [])].some(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      if (!checkActiveCondition(eff.activeCondition, state, otherState, isOwnerTurn, cardMap, topNum)) return false;
      const act = eff.action as import('../types/effects').ColorInheritAction;
      return act.type === 'COLOR_INHERIT' && act.source === 'energy';
    });
    if (hasColorInheritEnergy) {
      for (const enCn of state.energy) {
        const enColor = cardMap.get(enCn)?.Color ?? '';
        for (const c of [...enColor].filter(s => '白赤青緑黒'.includes(s))) {
          if (!extraColors.includes(c)) extraColors.push(c);
        }
      }
    }

    if (extraColors.length > 0) result.set(topNum, extraColors);
  }

  // 🗑2026-12-23＝CHANGE_ALL_SIGNI_COLOR_TO_BLACK（WX05-005）の加色も外した＝「黒になる」は置き換え＝`colorChange.ts` が当てる。
  // 🗑2026-12-05＝CARDS_OUTSIDE_ENERGY_BECOME_WHITE（《白羅星　ウラヌス》）の加色はここから外した＝
  //   「白になる」は**色の置き換え**で**両者のカード**に効く＝個体ごとの色の funnel `buildBattleCardMap`（`colorChange.ts`）が当てる。

  // FIELD_ENERGY_SIGNI_GAIN_COLOR: フィールド上のシグニが「場とエナゾーンにあるシグニは追加でX色を得る」を持つ場合
  // fieldSigniExtraColors に対象フィールドシグニ分を追加する
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'FIELD_ENERGY_SIGNI_GAIN_COLOR') continue;
      // 🆕§5.3 `O-356`＝payload から読む（旧はカード原文を regex で読んでいた）。
      const gainColor = act.gainColor;
      if (!gainColor) continue;
      const isDisonaFilter = !!act.gainColorDissonaOnly;
      // フィールドの全シグニに追加色を付与（フィルタ付きは条件チェック）
      for (const targetStack of fieldSigniStacks(state)) {
        const t = targetStack?.at(-1);
        if (!t) continue;
        if (isDisonaFilter && (cardMap.get(t)?.Story ?? '') !== 'Dissona') continue;
        const existing = result.get(t) ?? [];
        if (!existing.includes(gainColor)) { existing.push(gainColor); result.set(t, existing); }
      }
    }
  }

  return result;
}

/**
 * collectAltAttackFlipSigni: WXDi-P05-069 翠将　リトルジョン
 * 場のシグニに「あなたの《X》は「【常】：このシグニがアタックする場合、代わりにあなたのシグニをN体まで
 * 裏向きにしてアタックし、…」を得る」＝`STUB{GRANT_QUOTED_ATTACK_FLIP}` があれば、
 * 付与先のカード名と最大フリップ数を返す（§5.3 `O-238`）。
 */
export function collectAltAttackFlipSigni(
  state: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { targetSigniName: string; maxFlip: number } | null {
  for (const stack of fieldSigniStacks(state)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      // 🆕**§5.3 `O-238`（2026-09-05）＝payload 読みへ移行。**
      //   🔴従来は旧 catch-all の id（`GRANT_ABILITY_INNER_TEXT`）＋**原文 regex** で拾っていたので、
      //     parser 側でこの語形の id が変わった日（第66バッチ）から**1枚も当たらず恒久 no-op** になっていた。
      //     ⚠この行は `census:enginetext` では **B群（他カードの属性判定）** に分類されており、
      //     A群の worklist には出ない＝**B群にも「壊れて静か」な原文 regex は居る**。
      if (act.type !== 'STUB' || act.id !== 'GRANT_QUOTED_ATTACK_FLIP' || !act.altAttackFlip) continue;
      return { targetSigniName: act.altAttackFlip.grantedToCardName, maxFlip: act.altAttackFlip.maxFlip };
    }
  }
  return null;
}

/**
 * GROW_COST_SUBSTITUTE_TRASH_SIGNI: 「《このルリグ》のグロウコストとして《白》を支払う際、代わりにあなたのエナゾーンから＜美巧＞のシグニ１枚を
 * トラッシュに置いてもよい」（SP07-001《天啓の天恵　アン=フォース》）＝**エナの＜美巧＞のシグニは、このグロウでは《白》としても払える**。
 * 🔴2026-12-24＝旧は**場のシグニ**から宣言を探していた。持ち主はグロウ先のルリグ自身なので、人間でも CPU でも一度も効いていなかった。
 * @returns エナの instance ID → 追加で払える色（宣言が無ければ空）
 */
export function growTargetSubstituteColors(
  growTargetCardNum: string,
  state: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): Map<string, string> {
  const out = new Map<string, string>();
  const num = growTargetCardNum.split('#')[0];
  const sub = (effectsMap.get(num) ?? []).filter(e => e.effectType === 'CONTINUOUS' && e.action.type === 'STUB')
    .map(e => (e.action as import('../types/effects').StubAction).growCostSubstitute).find(x => !!x);
  if (!sub) return out;
  for (const id of state.energy) {
    const c = cardMap.get(id) ?? cardMap.get(id.split('#')[0]);
    if (isSigniCard(c) && (c.CardClass ?? '').includes(sub.story)) out.set(id, sub.color);
  }
  return out;
}

/**
 * `ENERGY_COST_SUBSTITUTE_WHOLE` の常在宣言と、現在エナゾーンにある代替可能カードを収集する。
 * §5.3 `O-338`＝payload だけを読み、カード原文は再解析しない。
 */
export function collectEnergyCostSubstitutes(
  ownerState: PlayerState,
  cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): Array<{
  spec: import('../types/effects').WholeEnergyCostSubstituteSpec;
  sourceCardNum: string;
  eligibleEnergyInstIds: Set<string>;
}> {
  const result: Array<{
    spec: import('../types/effects').WholeEnergyCostSubstituteSpec;
    sourceCardNum: string;
    eligibleEnergyInstIds: Set<string>;
  }> = [];
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of effectsMap.get(top) ?? []) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'ENERGY_COST_SUBSTITUTE_WHOLE' || !act.energyCostSubstitute) continue;
      const eligibleEnergyInstIds = new Set(ownerState.energy.filter(instId =>
        (cardMap.get(instId)?.CardName ?? '').includes(act.energyCostSubstitute!.nameContains)));
      result.push({ spec: act.energyCostSubstitute, sourceCardNum: top, eligibleEnergyInstIds });
    }
  }
  return result;
}

/**
 * GUARD_ALTERNATIVE_COST: ガード時に《ガードアイコン》を持つカードを捨てる代わりに
 * エナゾーンから指定クラスのシグニ1枚をトラッシュに置いてもよい。
 * @returns { signiClass: string; sourceCardNum: string } | null
 */
export function collectGuardAlternativeCost(
  ownerState: PlayerState,
  /** ⚠**もう読まない**（payload 化で原文参照が消えた）。呼び出し側の引数順を壊さないために残してある。 */
  _cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): { spec: NonNullable<import('../types/effects').StubAction['guardAltCost']>; sourceCardNum: string } | null {
  // シグニゾーンに加え、センタールリグも走査（COPY_LRIG_NAME_ABILITY でルリグが【常】コピーした場合に対応）。
  const lrigTop = ownerState.field.lrig.at(-1);
  const holders = [...fieldSigniStacks(ownerState).map(s => s?.at(-1)), lrigTop];
  for (const top of holders) {
    if (!top) continue;
    // 期間つき GRANT_EFFECT は effectsMap ではなく granted_effects_until_opp_turn に入る。
    for (const eff of [...(effectsMap.get(top) ?? []), ...grantedEffectsOf(ownerState, top)]) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'GUARD_ALTERNATIVE_COST') continue;
      // 🆕**§5.3 `O-230`（2026-09-04）＝中身は payload で受け取る。**
      //   🔴旧はここで**カード全文 regex**（`/代わりにあなたのエナゾーンから＜X＞のシグニ/`）を当てており、
      //     別の言い回し（`WXDi-CP01-005-E1`＝「《無》を支払いコラボライバー1人とコラボしてもよい」）は
      //     **1本も当たらず黙って「代替コスト無し」**に落ちていた。
      //   ⚠**payload が無ければ代替コスト無し**（fail-closed）＝原文に無い代替を勝手に生やさない。
      // ⚠`trash_self_signi` は**能力を持つシグニごと**に別の候補＝下の `collectGuardTrashSelfSigni` が返す。
      if (act.guardAltCost && act.guardAltCost.kind !== 'trash_self_signi') return { spec: act.guardAltCost, sourceCardNum: top };
    }
  }
  return null;
}

/**
 * 🆕§5.3 `O-543`＝「【ガード】する際、…代わりに**このシグニを場からトラッシュに置いて**もよい」を持つ自分のシグニ
 * （`WX26-P1-073-E1` が場のシグニへ付与する能力）。🔑**effectsMap はレイヤー付与を合成済み**（`battleMaterials`）なので
 *   付与された能力もここで見える＝付与元が場を離れれば候補も消える。
 */
export function collectGuardTrashSelfSigni(
  ownerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): string[] {
  const out: string[] = [];
  for (const top of fieldSigniStacks(ownerState).map(s => s?.at(-1))) {
    if (!top) continue;
    const has = [...(effectsMap.get(top) ?? []), ...grantedEffectsOf(ownerState, top)].some(eff => {
      if (eff.effectType !== 'CONTINUOUS') return false;
      const act = eff.action as import('../types/effects').StubAction;
      return act.type === 'STUB' && act.id === 'GUARD_ALTERNATIVE_COST' && act.guardAltCost?.kind === 'trash_self_signi';
    });
    if (has) out.push(top);
  }
  return out;
}

/**
 * ADD_RESONANCE_CONDITION: 自分のルリグデッキのレゾナが、出現条件に追加で《アタックフェイズアイコン》を持つか（`resonaSummon.ts` が読む）。
 * ownerState のフィールドを走査してフラグを返す。
 */
export function collectResonanceExtraAttackPhaseCondition(
  ownerState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): boolean {
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'ADD_RESONANCE_CONDITION') return true;
    }
  }
  return false;
}

/**
 * OPP_TRASH_LOSE_COLOR_AND_CLASS: 自ターン中、相手トラッシュのカードは色とクラスを失う。
 * ownerState のフィールドを走査してフラグを返す（isOwnerTurn チェックは呼び出し側で行う）。
 */
export function collectOppTrashLoseColorClass(
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
  isOwnerTurn: boolean,
): boolean {
  if (!isOwnerTurn) return false;
  for (const stack of fieldSigniStacks(ownerState)) {
    const top = stack?.at(-1);
    if (!top) continue;
    for (const eff of (effectsMap.get(top) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, top)) continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'OPP_TRASH_LOSE_COLOR_AND_CLASS') return true;
    }
  }
  return false;
}

/**
 * LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT: デッキ/手札/トラッシュにあるカードがLv4として扱われるかチェック。
 * @returns Set of CardNum values that are treated as level 4
 */
export function collectLevelRefOverridesFromNonField(
  ownerState: PlayerState,
  _cardMap: Map<string, CardData>,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
): Set<string> {
  const result = new Set<string>();
  const allNonField = [...ownerState.hand, ...ownerState.deck, ...ownerState.trash];
  for (const cn of allNonField) {
    for (const eff of (effectsMap.get(cn) ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type === 'STUB' && act.id === 'LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT') {
        result.add(cn);
      }
    }
  }
  return result;
}

// TREAT_AS_LEVEL1_IN_DECK_TRASH: デッキ/トラッシュでレベル1シグニとして扱うカードのSetを収集
/** instanceId（`WX01-001#3`）から素のカード番号を取る。⚠`execUtils` を import すると循環参照になるのでローカルに置く。 */
const baseNumOf = (id: string): string => { const h = id.indexOf('#'); return h > 0 ? id.slice(0, h) : id; };

export function collectDeckTrashLevel1Nums(
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap?: Map<string, CardData>,
): Set<string> {
  const result = new Set<string>();
  for (const state of [ownerState, otherState]) {
    // ① 旧来＝**デッキ/トラッシュのカード自身**が「自分はレベル1として扱う」と宣言する形。
    //    ⚠生成側は現在0（live に1件も無い）が、受け皿として温存する。
    for (const cn of [...state.deck, ...state.trash]) {
      if (result.has(cn)) continue;
      for (const eff of (effectsMap.get(cn) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type === 'STUB' && act.id === 'TREAT_AS_LEVEL1_IN_DECK_TRASH' && !act.deckTrashLevel1Filter) {
          result.add(cn);
          break;
        }
      }
    }
    // ② 🆕**場のシグニが宣言する**形（§5.3 `O-270`・2026-09-07・`WXDi-P01-039-E1`）＝
    //    「【常】：あなたのデッキとトラッシュにあるレベル３とレベル２のシグニの基本レベルは１になる」。
    //    🔴**主語が①と逆**＝宣言するのは場にいるカードで、効くのは**同じプレイヤーの**デッキ/トラッシュ。
    //    ⚠`deckTrashLevel1Filter` が無い宣言はここでは何も集めない（fail-closed＝範囲が落ちても
    //      デッキ全部がレベル1に化けない）。①が `!act.deckTrashLevel1Filter` で受け持つ。
    if (!cardMap) continue;
    for (const stack of fieldSigniStacks(state)) {
      const top = stack?.at(-1);
      if (!top) continue;
      // 🆕2026-12-06＝個体番号を先に引く（能力を失った個体は空＝`AbilityAwareEffects`）。旧＝基本番号で引いて能力の喪失を素通りしていた。
      for (const eff of (effectsMap.get(top) ?? effectsMap.get(baseNumOf(top)) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'TREAT_AS_LEVEL1_IN_DECK_TRASH') continue;
        if (!act.deckTrashLevel1Filter) continue;
        for (const cn of [...state.deck, ...state.trash]) {
          if (result.has(cn)) continue;
          if (matchesFilter(cardMap.get(baseNumOf(cn)), act.deckTrashLevel1Filter)) result.add(cn);
        }
      }
    }
    // ③ §5.3 `O-369`＝**プレイヤーがゲーム中に得た**宣言（`GRANT_PLAYER_ABILITY`→`game_granted_effects`・`WXDi-P05-004-E1`）。
    //    ⚠②と同じく `deckTrashLevel1Filter` が無ければ何も集めない（fail-closed）。
    for (const eff of (state.game_granted_effects ?? [])) {
      if (eff.effectType !== 'CONTINUOUS') continue;
      const act = eff.action as import('../types/effects').StubAction;
      if (act.type !== 'STUB' || act.id !== 'TREAT_AS_LEVEL1_IN_DECK_TRASH' || !act.deckTrashLevel1Filter) continue;
      for (const cn of [...state.deck, ...state.trash]) {
        if (result.has(cn)) continue;
        if (matchesFilter(cardMap.get(baseNumOf(cn)), act.deckTrashLevel1Filter)) result.add(cn);
      }
    }
  }
  return result;
}

// TREAT_AS_CLASS_ALL_ZONES: 全ゾーンで特定クラスとして扱うカードのマップを収集
export function collectTreatAsClassAllZones(
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  cardMap: Map<string, CardData>,
): Record<string, string> {
  const result: Record<string, string> = {};
  // 🆕§5.3 `O-356`＝クラス名は payload（`treatAsClass`）から読む（旧はカード原文を regex で読んでいた）。
  void cardMap;
  for (const state of [ownerState, otherState]) {
    const allZones = [
      ...fieldSigniStacks(state).flatMap(s => s ?? []),
      ...state.field.lrig,
      ...state.hand,
      ...state.trash,
      ...state.energy,
      ...state.deck,
      ...(state.lrig_trash ?? []),
      ...(state.lrig_deck ?? []),
      ...state.life_cloth,
    ];
    for (const cn of allZones) {
      if (result[cn]) continue;
      for (const eff of (effectsMap.get(cn) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        const act = eff.action as import('../types/effects').StubAction;
        if (act.type !== 'STUB' || act.id !== 'TREAT_AS_CLASS_ALL_ZONES') continue;
        if (act.treatAsClass) { result[cn] = act.treatAsClass; break; }
      }
    }
  }
  return result;
}

// DECLARE_ZONE_FOR_CLASS_CHANGE（《サーバント　∞》`WX14-032`）: 指定領域にある相手のシグニであるカードはクラスと色を失い＜精元＞を得る。
// 🔴2026-12-06（§5.8 `WX14-032`）＝旧＝①**サーバントの相手が解決する効果にしか掛からなかった**（`otherState` の宣言 → `ownerState` の領域の一方向だけ）＝
//   サーバントを持つ側の効果（「対戦相手の赤のシグニ」）・盤面の材料（`battleCardMap`）では色もクラスも残っていた
//   ②`new Map(cardMap)` で作り直して **InstanceMap の個体番号の引き当てが消えた**（指定した瞬間から解決中の参照が壊れる）
//   ③重なりの下のサーバント・能力を失ったサーバントでも効いた。⇒ 両方向・場の一番上・能力を失っていない宣言だけ・型を保つ。
export function applyDeclaredZoneClassOverride(
  cardMap: Map<string, CardData>,
  ownerState: PlayerState,
  otherState: PlayerState,
): Map<string, CardData> {
  // 対戦のカード表は、ほかの色の変化と**適用された順**に重ねてある（`controller/colorChange.ts`）＝ここで最後に当て直さない。
  if ((cardMap as ZoneColoredMap).zoneColors) return cardMap;
  const affectedNums = new Set<string>();
  const collect = (declarer: PlayerState, victim: PlayerState) => {
    const lost = new Set(declarer.abilities_removed ?? []);
    for (const decl of declarer.declared_class_zones ?? []) {
      const onField = fieldSigniStacks(declarer).some(st => st?.at(-1) === decl.sourceCardNum);
      if (!onField || lost.has(decl.sourceCardNum)) continue;
      let pool: string[];
      switch (decl.zone) {
        case 'deck':  pool = victim.deck; break;
        case 'hand':  pool = victim.hand; break;
        case 'signi': pool = fieldSigniStacks(victim).flatMap(st => st ?? []); break;
        case 'trash': pool = victim.trash; break;
        default: pool = [];
      }
      for (const cn of pool) {
        const t = cardMap.get(cn)?.Type;
        if (isSigniType(t)) affectedNums.add(cn);
      }
    }
  };
  collect(otherState, ownerState);
  collect(ownerState, otherState);
  if (affectedNums.size === 0) return cardMap;
  const MapCtor = cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>;
  const newMap = new MapCtor(cardMap);
  for (const cn of affectedNums) {
    const card = cardMap.get(cn);
    if (card) newMap.set(cn, { ...card, CardClass: '精元', Color: '' });
  }
  return newMap;
}

/**
 * CONTINUOUS SET_BASE_LEVEL（「このシグニの基本レベルはNになる」WX04-049-E1）を cardMap に反映する。
 * 両プレイヤーの場のシグニを走査し、条件を満たす効果元シグニの Level を上書きした cardMap を返す。
 * cardMap の Level を直接上書きするため、matchesFilter のレベルフィルタ等すべてのレベル参照に反映される。
 */
export function applyContinuousBaseLevelOverride(
  cardMap: Map<string, CardData>,
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
  /** 公開中・見ている最中の自分のデッキのカード（`LOOK_AND_REORDER` の間は `deck` から抜けている）。 */
  lookingCards: string[] = [],
): Map<string, CardData> {
  const overrides: { cn: string; level: number }[] = [];
  const scan = (state: PlayerState, opp: PlayerState, myTurn: boolean) => {
    for (const stack of fieldSigniStacks(state)) {
      const top = stack?.at(-1);
      if (!top) continue;
      for (const eff of (effectsMap.get(top) ?? [])) {
        if (eff.effectType !== 'CONTINUOUS') continue;
        if (eff.action?.type !== 'SET_BASE_LEVEL') continue;
        if (!checkActiveCondition(eff.activeCondition, state, opp, myTurn, cardMap, top)) continue;
        // ⚠`value` は `valueRef` を書いた効果だけ省略可（§5.3 `O-312`）＝【常】宣言は静的な値しか扱わない。
        const sblLv = (eff.action as import('../types/effects').SetBaseLevelAction).value;
        if (typeof sblLv !== 'number') continue;
        overrides.push({ cn: top, level: sblLv });
      }
    }
  };
  scan(ownerState, otherState, isOwnerTurn);
  scan(otherState, ownerState, !isOwnerTurn);
  // 🔴**一時的な基本レベル変更**（`SET_BASE_LEVEL{until:'END_OF_TURN'}`／`CHANGE_BASE_LEVEL` 系が書く
  //   `attack_phase_level_overrides`）も**ここで cardMap へ反映する**（§6.4 O-10・続き509）。
  //   従来この store の読み手は `EICHI_LEVEL_SUM` の1箇所だけで、レベル参照の funnel（cardMap 上書き）に
  //   載っていなかった＝「基本レベルを1にする」がフィルタにもレベル比較にも一切効かない**ほぼ死んだ store**だった。
  // ⚠CONTINUOUS 宣言（上の scan）より**後**に適用する＝一時変更が恒久宣言を上書きする（後勝ち）。
  // 🆕§5.3 `O-296`＝場レベル grant（`FieldGrant{kind:'baseLevel'}`＝「次のターンの間、対戦相手の場にあるシグニの
  //   基本レベルは１になる」`WX11-051-BURST`）＝**その state の場にいまいるシグニ**へ当てる（後から出たシグニにも効く）。
  for (const [state, opp] of [[ownerState, otherState], [otherState, ownerState]] as const) {
    for (const stack of fieldSigniStacks(state)) {
      const top = stack?.at(-1);
      if (!top) continue;
      for (const grant of activeFieldGrantsForSigni(state, opp, top, cardMap)) {
        if (grant.kind === 'baseLevel') overrides.push({ cn: top, level: grant.level });
      }
    }
  }
  overrides.push(...timedBaseLevelOverrideEntries(ownerState), ...timedBaseLevelOverrideEntries(otherState));
  return applyLevelReferenceAliases(writeLevelOverrides(cardMap, overrides), ownerState, otherState, effectsMap, isOwnerTurn, lookingCards);
}

/**
 * 🆕2026-12-06（§5.8 `WX19-024`）＝「あなたの能力か効果１つによって〜のレベルを参照する場合、レベル４（１～４いずれか）として扱ってもよい」。
 *   **解決する側（`ownerState`）のデッキ・手札・トラッシュ**のカードに、扱ってよいレベルを `levelAliases` として載せる
 *   （＝相手の効果・場のカードには載らない）。宣言は2形＝①「このカードがデッキか手札かトラッシュにあるかぎり」（自身・
 *   `levelReferenceFilter` 無し）②場の【常】が範囲を指す（《チドウ》`WD21-012`＝`levelReferenceFilter`）。
 *   🔴旧＝公開して選ぶ（`REVEAL_AND_PICK`）と一番上の判定（原文 regex）の2か所だけ＝ラアー自身の E2・探す・トラッシュの対象・
 *     「それぞれレベルの異なる」に届かず、《チドウ》は自身にしか効かなかった。
 */
export function applyLevelReferenceAliases(
  cardMap: Map<string, CardData>,
  ownerState: PlayerState,
  otherState: PlayerState,
  effectsMap: Map<string, import('../types/effects').CardEffect[]>,
  isOwnerTurn: boolean,
  lookingCards: string[] = [],
): Map<string, CardData> {
  const zones = [...lookingCards, ...ownerState.deck, ...ownerState.hand, ...ownerState.trash];
  if (zones.length === 0) return cardMap;
  const specOf = (eff: import('../types/effects').CardEffect): { min: number; max: number; filter?: TargetFilter } | null => {
    if (eff.effectType !== 'CONTINUOUS') return null;
    const act = eff.action as import('../types/effects').StubAction;
    if (act.type !== 'STUB') return null;
    if (act.id === 'LEVEL_REFERENCE_OVERRIDE' && act.levelReferenceOverride) return { ...act.levelReferenceOverride, filter: act.levelReferenceFilter };
    if (act.id === 'LEVEL_REFERENCE_OVERRIDE_BY_OWN_EFFECT') return { min: 4, max: 4 };
    return null;
  };
  const base = (n: string) => (n.includes('#') ? n.slice(0, n.indexOf('#')) : n);
  const effsOf = (n: string) => effectsMap.get(n) ?? effectsMap.get(base(n)) ?? [];
  // ② 場の宣言（範囲つき）
  const fieldSpecs: { min: number; max: number; filter: TargetFilter }[] = [];
  const lost = new Set(ownerState.abilities_removed ?? []);
  for (const st of fieldSigniStacks(ownerState)) {
    const top = st?.at(-1);
    if (!top || lost.has(top)) continue;
    for (const eff of effsOf(top)) {
      const sp = specOf(eff);
      if (!sp?.filter) continue;
      if (!checkActiveCondition(eff.activeCondition, ownerState, otherState, isOwnerTurn, cardMap, top)) continue;
      fieldSpecs.push({ min: sp.min, max: sp.max, filter: sp.filter });
    }
  }
  const aliasOf = new Map<string, number[]>();
  for (const n of zones) {
    const card = cardMap.get(n);
    if (!card || !isSigniCard(card)) continue;
    const lv: number[] = [];
    const add = (min: number, max: number) => { for (let v = min; v <= max; v++) lv.push(v); };
    for (const eff of effsOf(n)) { const sp = specOf(eff); if (sp && !sp.filter) add(sp.min, sp.max); }
    for (const fs of fieldSpecs) if (matchesFilter(card, fs.filter)) add(fs.min, fs.max);
    const printed = parseInt(card.Level ?? '', 10);
    const uniq = [...new Set(lv)].filter(v => v !== printed);
    if (uniq.length > 0) aliasOf.set(n, uniq);
  }
  if (aliasOf.size === 0) return cardMap;
  const MapCtor = cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>;
  const out = new MapCtor(cardMap);
  for (const [n, lv] of aliasOf) { const card = cardMap.get(n)!; out.set(n, { ...card, levelAliases: lv }); }
  return out;
}

/** 🔴§5.3 `O-296`＝**写し先の型を保つ**（`InstanceMap` のフォールバックを消さない）。上書きが無ければ元の map を返す。 */
function writeLevelOverrides(cardMap: Map<string, CardData>, overrides: Array<{ cn: string; level: number }>): Map<string, CardData> {
  if (overrides.length === 0) return cardMap;
  //   本番の `cardMap` は `InstanceMap`（instanceId → CardNum へフォールバックする派生クラス）で、素の `new Map` へ写すと
  //   **フォールバックが消え**、instanceId（`WX..#3`）キーの上書きが1つも当たらない（LESSONS §4.1）。
  const MapCtorBL = cardMap.constructor as new (src: Map<string, CardData>) => Map<string, CardData>;
  const newMap = new MapCtorBL(cardMap);
  for (const { cn, level } of overrides) {
    const card = newMap.get(cn) ?? newMap.get(baseNumOf(cn));
    if (card) newMap.set(cn, { ...card, Level: String(level) });
  }
  return newMap;
}

/** いまのセンタールリグに効いている「基本レベルと基本リミットの写し」（`WXK03-003A`）。別のルリグ・裏返った後は無い。 */
export function copiedLevelLimitOf(state: PlayerState): PlayerState['lrig_copied_level_limit'] {
  const copied = state.lrig_copied_level_limit, center = state.field?.lrig?.at(-1);
  if (!copied || !center || baseNumOf(center) !== copied.cardNum || state.card_identity_overrides?.[center]) return undefined;
  return copied;
}

/**
 * 🆕§5.3 `O-375`＝**state に積まれた期間つきの基本レベル上書き**（効果の解決で書かれる store）だけを列挙する。
 * - `attack_phase_level_overrides`（ターン終了時まで）
 * - `base_level_overrides_until_opp_turn`（次の対戦相手のターン終了時まで・`O-296`）
 * - `base_level_overrides_until_next_own_turn`（次のあなたのターン終了時まで・`O-331`）
 * ⚠【常】の宣言（`SET_BASE_LEVEL` CONTINUOUS）と場レベル grant は**含めない**＝盤面から毎回評価し直すもので、
 *   UI 用の写し（`battleCardMap`）へ焼くと解決中に条件が外れても戻らない（上書きは「設定」だけで「復元」をしない）。
 */
export function timedBaseLevelOverrideEntries(state: PlayerState): Array<{ cn: string; level: number }> {
  const out: Array<{ cn: string; level: number }> = [];
  // 🔴2026-12-27（CPU観戦の報告 `771ed008`）＝相手のセンタールリグから写した基本レベル（`WXK03-003A`）。旧＝リミットだけ写り、レベル1のままでシグニを出せなかった。
  const copied = copiedLevelLimitOf(state);
  if (copied) out.push({ cn: state.field.lrig.at(-1)!, level: copied.level });
  for (const [cn, level] of Object.entries(state.attack_phase_level_overrides ?? {})) {
    if (typeof level === 'number') out.push({ cn, level });
  }
  for (const [cn, level] of Object.entries(state.base_level_overrides_until_opp_turn ?? {})) {
    if (typeof level === 'number') out.push({ cn, level });
  }
  for (const [cn, entry] of Object.entries(state.base_level_overrides_until_next_own_turn ?? {})) {
    if (entry && typeof entry.level === 'number') out.push({ cn, level: entry.level });
  }
  return out;
}

/**
 * `deck_signi_level_override`（「このターン、あなたのデッキにある〈クラス〉のシグニのレベルは N になる」）を
 * 適用した**デッキ内シグニの実効レベル**。該当しなければ `undefined`（＝素の `card.Level` を使う）。
 *
 * 🔴**この関数が入るまで `deck_signi_level_override` は setter しか無い死フィールドだった**（§6.4 O-34(c)）＝
 *   3枚のカードが書き込むのに読み手が1つも無く、デッキ探索/公開のレベルフィルタが一切見ていなかった。
 *   `WXK07-034-E1` は①でレベルを4にしてから②で「レベル4のシグニが2枚めくれるまで公開」する**自己完結の
 *   コンボ**なので、読み手が無いと②が本来の当たり札を素通りする（＝過少）。
 * ⚠**クラス `'*'` は全シグニ**（`WXK07-034-E1`＝クラス指定なし）。それ以外は `CardClass` の部分一致で、
 *   `card_class_overrides`（場のカード向け）はデッキ内カードには効かないので見ない。
 * ⚠適用先は**そのプレイヤーのデッキにあるシグニだけ**＝場・手札・トラッシュのレベル参照には効かない
 *   （原文が「デッキにある」と限定しているため）。呼び出し側は必ず deck 由来のカードで呼ぶこと。
 */
export function deckSigniOverrideLevel(state: PlayerState, card: CardData | undefined): number | undefined {
  const ov = state.deck_signi_level_override;
  if (!ov || !card || !isSigniCard(card)) return undefined;
  if (ov.class !== '*' && !(card.CardClass ?? '').includes(ov.class)) return undefined;
  return ov.level;
}

/**
 * 🆕2026-12-12＝**これから場に出すカード1枚**の期間つき基本レベル上書きだけを cardMap へ写す
 * （「それの基本レベルを１にする。それをレベル１のシグニとして場に出す」＝`WXK08-002-E1` ①）。
 * ⚠配置の関所（`deployLimitBlockReason`）がセンタールリグのレベル・リミットを数える前に使う＝上書きが無ければ元の cardMap のまま。
 */
export function withPlacingCardLevelOverride(cardMap: Map<string, CardData>, placingState: PlayerState, cardNum: string): Map<string, CardData> {
  const own = timedBaseLevelOverrideEntries(placingState).filter(e => e.cn === cardNum);
  // 🔴2026-12-26（公式FAQ `WXK07-034`・`WXK07-056`）＝「デッキにあるシグニのレベルは４になる」間は、デッキから直接出すときもそのレベルで数える
  //   （旧＝印刷レベルで数えた＝レベル3のルリグでもデッキから出せていた）。
  if (own.length === 0 && placingState.deck_signi_level_override && placingState.deck.includes(cardNum)) {
    const card = cardOf(cardMap, cardNum), level = deckSigniOverrideLevel(placingState, card);
    if (card && level !== undefined) {
      const next = new (cardMap.constructor as MapConstructor)<string, CardData>(cardMap);
      next.set(cardNum, { ...card, Level: String(level) });
      return next;
    }
  }
  return own.length > 0 ? writeLevelOverrides(cardMap, own) : cardMap;
}

/**
 * 🆕§5.3 `O-375`＝期間つきの基本レベル上書き**だけ**を cardMap へ写す（`effectsMap` 不要）。
 * 🔴**なぜ要るか**＝`applyContinuousBaseLevelOverride` は engine の解決 ctx（BattleScreen の declaredCardMap）でしか通らず、
 *   `battleCardMap` を直接読む UI（グロウ候補・シグニ配置のレベル上限・アーツ使用条件…）には**一時レベル変更が1つも届いていなかった**
 *   （`SP38-005-E1` の「対戦相手のルリグのレベルを－1」／`SET_BASE_LEVEL{until}` 9効果ほか）。
 * ⚠**冪等**＝値は「設定」なので、この写しへ後から `applyContinuousBaseLevelOverride` を重ねても同じ結果になる。
 */
export function applyTimedBaseLevelOverrides(
  cardMap: Map<string, CardData>, ownerState: PlayerState, otherState: PlayerState,
): Map<string, CardData> {
  return writeLevelOverrides(cardMap, [...timedBaseLevelOverrideEntries(ownerState), ...timedBaseLevelOverrideEntries(otherState)]);
}
