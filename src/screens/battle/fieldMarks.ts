import type { CardData, PlayerState } from '../../types';
import type { CardEffect } from '../../types/effects';
import { calcSigniLevels, collectLrigGrantedEffects, collectContinuousAbilitiesRemovedSigni, collectContinuousLossOutsideSigni, nonAbilityFieldKeywords } from '../../engine/effectEngine';
import { effectsSurvivingLoss, grantSurvives, keywordGrantAt, lossOfRemoved, lrigLossOf, mergeLoss, perCardLossOf, type LossStamp } from '../../engine/abilityStamps';
import { isAbilityGrant, isAbilityKeywordGrant, lrigStoreEffects } from '../../engine/grantedStore';
import { fieldSigniStacks } from '../../engine/cheerZoneView';
import { continuousLossSourceMap } from './controller/battleMaterials';
import { computeEffectiveLrigLimit } from './lrigLimit';
import { unkeyedEffect } from '../../engine/usageKey';
import { activateCostZeroApplies } from './activateCostZero';
import { allZoneTrapGrantOf, matchesFilter } from '../../engine/execUtils';

/** 盤面のカードに重ねる「変動」の印の材料（印字と違うときだけ値が入る）。 */
export interface FieldMarks {
  /** 印字と違うレベルになっているシグニ（instance → 今のレベルと上がったか）。 */
  levels: Record<string, { now: number; up: boolean }>;
  /** センタールリグの今のレベル／リミットが印字と違うとき。 */
  lrigLevel?: { now: number; up: boolean };
  limit?: { now: number; up: boolean };
}

/** 能力の印（シグニ＝チアゾーンも／センタールリグ・アシストルリグの一番上／エナゾーン・トラッシュの instance → 失っているか・得ているか）。 */
export interface AbilityMark {
  /** 能力消去＝能力を失っている。 */
  lost: boolean;
  /** 能力取得＝効果で得た能力を（失わずに）持っている。 */
  gained: boolean;
  /** 効果で得たキーワードのうち、能力を失った後も残っているもの（キーワードの印の材料）。 */
  keywords: string[];
}

/**
 * 効果テキストにもともと書かれているキーワード（文頭か「【常】：」の直後に並ぶもの）。括弧の説明文と「」の中は見ない。
 * `conditional`＝【ドライブ常】【絆常】など条件つきの【常】に並ぶものも含める（どれも「得る」ではなく印刷の能力）。
 */
export function innateKeywordsOf(effectText: string | undefined, conditional = false): string[] {
  const text = (effectText ?? '').replace(/（[^（）]*）|「[^「」]*」/g, '');
  const out: string[] = [];
  const re = conditional
    ? /(?:^|常】：)((?:【(?![^】]*[常自出起]】)[^】]+】[と、。]?)+)(?=(.?))/g
    : /(?:^|【常】：)((?:【(?![^】]*[常自出起]】)[^】]+】[と、。]?)+)(?=(.?))/g;
  for (const m of text.matchAll(re)) {
    if (m[2] !== '' && !/[【《\s]/.test(m[2])) continue;   // 「【ランサー】を得る」「【出】：」など
    for (const k of m[1].matchAll(/【([^】]+)】/g)) out.push(k[1].replace('Ｓ', 'S'));
  }
  return out;
}

/**
 * 🆕2026-12-22（ユーザー要望）＝「能力消去」「能力取得」の印。
 * - 失っている＝一過性（`abilities_removed`）・ゾーンの喪失・【常】による喪失／ルリグは `lrig_abilities_disabled`。
 * - 得ている＝付与キーワード・付与された効果・【常】による付与（レイヤー・アクセ・ソウル・下のカード＝合成済みの効果表と素の効果表の差）。
 *   能力を失った後に得たものは数え、失う前に得たものは数えない（`abilityStamps.ts`）。
 * - 🆕2026-12-28（ユーザー要望）＝エナゾーン・トラッシュのカードは「能力取得」だけを出す（`offFieldGained`）。
 * ⚠効果への耐性（「効果を受けない」）は能力に数えない（`isGainedAbilityKeyword`）。【常】で条件つきに集計される「アタックできない」等も数えない。
 */
export function collectAbilityMarks(
  owner: PlayerState, other: PlayerState, ownerTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, baseEffectsMap: Map<string, CardEffect[]>,
  dynamicKeywords: Record<string, string[]>,
): Record<string, AbilityMark> {
  const out: Record<string, AbilityMark> = {};
  const mark = (num: string, loss: LossStamp | undefined, extraGained = false) => {
    const kept = (store: 'keyword_grants' | 'keyword_grants_until_opp_turn') =>
      (owner[store]?.[num] ?? []).filter(kw => grantSurvives(loss, keywordGrantAt(owner, store, num, kw)));
    const own = kept('keyword_grants'), long = kept('keyword_grants_until_opp_turn');
    const keywords = [...new Set([...own, ...long])];
    const notAb = nonAbilityFieldKeywords(owner, other, num, cardMap);   // 「このターン、〜されない」＝能力ではない制限
    // もともと持つキーワードは【常】の付与としても集計されるので除く。差し替え（ZERO 化等）後の札は cardMap が返す。
    const innate = new Set(innateKeywordsOf(cardMap.get(num)?.EffectText, true));
    const dynamic = (dynamicKeywords[num] ?? []).filter(kw => isAbilityKeywordGrant(kw) && !notAb.has(kw)
      && kw !== '側面アタック'   // 「このシグニは正面の１つ隣にもアタックできる」＝得るのではなく印刷の【常】そのもの
      && !innate.has(kw.split(':')[0]));
    const printed = new Set([...(baseEffectsMap.get(num) ?? []), ...(baseEffectsMap.get(cardMap.get(num)?.CardNum ?? num) ?? [])]);
    const gained = extraGained || own.some(kw => isAbilityGrant(owner, 'keyword_grants', num, kw))
      || long.some(kw => isAbilityGrant(owner, 'keyword_grants_until_opp_turn', num, kw)) || dynamic.length > 0
      || effectsSurvivingLoss(effectsMap.get(num) ?? [], loss).some(e => !printed.has(unkeyedEffect(e)));   // 合成表は能力を失ったルリグの付与も載せている（読み手が時点で絞る）
    if (loss || gained || keywords.length > 0) out[num] = { lost: !!loss, gained, keywords };
  };
  const lostSigni = collectContinuousAbilitiesRemovedSigni(
    owner, other, ownerTurn, continuousLossSourceMap(baseEffectsMap, owner, other), cardMap);
  for (const stack of fieldSigniStacks(owner)) {
    const top = stack?.at(-1);
    if (top) mark(top, lossOfRemoved(lostSigni, top));
  }
  const center = owner.field.lrig.at(-1);
  if (center) {
    // 相手のルリグの【常】による喪失（`WXEX2-03`「対戦相手のセンタールリグは能力を失う」）も含める（盤面の写しより先に印へ出す）。
    const contLoss = collectContinuousLossOutsideSigni(owner, other, ownerTurn, baseEffectsMap, cardMap).lrig;
    const direct = lrigLossOf(owner, center);
    const loss = contLoss ? mergeLoss(direct, contLoss) : direct;
    // プレイヤー単位の表で得た能力は、喪失の後に得たものだけ残る（`lrigStoreEffects`＝`grantedStoreWatchers` と同じ）。
    const storeAlive = lrigStoreEffects(owner).filter(e => grantSurvives(loss, e.grantedAt));
    // 🔴2026-12-27（報告 `e68c5e1b`）＝場のシグニ・キーの【常】で得ている能力（`WXDi-P05-032`）。能力を失っているルリグは持たない（`contGrantedLrigAutos` と同じ）。
    const contGained = !loss && collectLrigGrantedEffects(owner, other, ownerTurn, effectsMap, cardMap).length > 0;
    mark(center, loss, storeAlive.length > 0 || contGained);
  }
  for (const top of [owner.field.assist_lrig_l?.at(-1), owner.field.assist_lrig_r?.at(-1)]) if (top) mark(top, lrigLossOf(owner, top));
  const trap = allZoneTrapGrantOf(owner, effectsMap);
  for (const num of [...owner.energy, ...owner.trash]) if (offFieldGained(owner, num, trap, cardMap, effectsMap)) out[num] = { lost: false, gained: true, keywords: [] };
  return out;
}

/** 効果で【マルチエナ】を得ているエナのカードか（盤面のカード表の `multiEna`＝印刷と違うときだけ値が入る）。支払い画面のカード画像も読む。 */
export const gainsMultiEna = (card: CardData | null | undefined): boolean => card?.multiEna === true;

/**
 * 🆕2026-12-28（ユーザー要望）＝エナゾーン・トラッシュのカードが効果で能力を得ているか。
 * - 【マルチエナ】（《原槍　エナジェ》ほか）／使用コストが《黒×0》になる【起】（`WD08-001`・トラッシュ）
 * - 「すべての領域にあるカードは【ライフバースト】《トラップアイコン》を持つ／得る」
 * ⚠色・クラス・レベルの変化は能力ではない＝出さない。
 */
function offFieldGained(
  owner: PlayerState, num: string, trap: ReturnType<typeof allZoneTrapGrantOf>, cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>,
): boolean {
  const card = cardMap.get(num), burstAt = card?.gainedLifeBurstAt;
  return gainsMultiEna(card) || (owner.trash.includes(num) && activateCostZeroApplies(owner, num))
    || (burstAt !== undefined && grantSurvives(perCardLossOf(owner, num), burstAt))
    || (!!trap && !effectsMap.get(num)?.some(e => e.effectType === 'TRAP_ICON') && (!trap.trapGrantFilter || matchesFilter(card, trap.trapGrantFilter)));
}

const numOf = (v: string | undefined): number => v === '∞' ? Infinity : parseInt(v ?? '', 10);
const changed = (now: number, printed: number): { now: number; up: boolean } | undefined =>
  Number.isNaN(now) || Number.isNaN(printed) || now === printed ? undefined : { now, up: now > printed };

/**
 * 🆕2026-12-19（報告 `8ecac206`）＝レベル・リミットが印字から変わっている札を出す。
 * ⚠印字は `printed`（素のカード表）から読む＝`cardMap` は期間つきのレベル上書きが載っている。
 */
export function collectFieldMarks(
  owner: PlayerState, other: PlayerState, ownerTurn: boolean,
  cardMap: Map<string, CardData>, effectsMap: Map<string, CardEffect[]>, printed: (num: string) => CardData | undefined,
): FieldMarks {
  const levels: FieldMarks['levels'] = {};
  const now = calcSigniLevels(owner, other, effectsMap, cardMap);
  for (const stack of owner.field.signi) {
    const top = stack?.at(-1);
    const lv = top ? now.get(top) : undefined;
    if (!top || lv === undefined) continue;
    const c = changed(lv, numOf(printed(top)?.Level));
    if (c) levels[top] = c;
  }
  const lrig = owner.field.lrig.at(-1);
  if (!lrig) return { levels };
  const lrigLevel = changed(numOf(cardMap.get(lrig)?.Level), numOf(printed(lrig)?.Level));
  const limit = changed(computeEffectiveLrigLimit(owner, other, cardMap, effectsMap, ownerTurn), numOf(printed(lrig)?.Limit));
  return { levels, ...(lrigLevel ? { lrigLevel } : {}), ...(limit ? { limit } : {}) };
}
