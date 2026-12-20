import { isSigniCard } from '../utils/cardType';
import type { CardData, PlayerState } from '../types';
import type { CardEffect, StubAction } from '../types/effects';
import { signiClassesOf } from './cardClasses';
import { fieldSigniStacks } from './cheerZoneView';

/**
 * 🆕**§5.3 `O-550`（2026-11-30）＝《レゾネーター》（`PR-K065B`）の写し。**
 *
 * 《Ｓｔｉｒｒｅｄ　Ｈｅｒｏｉｎｅｓ》（`PR-K065A`・両面カードの表）の【起】は、トラッシュから
 * 「レベルの合計が６以下になるように共通する色とクラスを持つシグニ２枚」を除外して、裏の《レゾネーター》を
 * レゾナとして場に出す。《レゾネーター》の【常】2つ＝
 *   E1「基本レベルと基本パワーは、除外されているシグニが持つ最も大きい値になる」
 *   E2「除外されているシグニが持つ、色と限定条件とクラスと【常】【自】【起】能力を得る」。
 *
 * ■ 在庫＝`PlayerState.resonator_sources`（《レゾネーター》の個体番号 → 除外した2枚）。出す処理
 *   （`execStubPart3.ts` の `INTERNAL_RESONATOR_FINISH`）だけが書く。
 * ■ 読み手＝**材料の組み立て2本だけ**（`screens/battle/controller/battleMaterials.ts`）：
 *   - `buildBattleCardMap` が `resonatorCardOverride` で**個体番号のカードデータ**を差し替える
 *     （レベル・パワー・色・クラス・限定条件を読む地点すべてに届く）。
 *   - `buildAugmentedEffectsMap` が `resonatorCopiedEffects` で能力を足す（付与と同じ読み口）。
 * ⚠「除外されている」＝**いまも除外ゾーンに居る**カードだけを数える（除外から離れたら写さない）。
 * ⚠【出】（`onPlayIcon`）と【ライフバースト】は【常】【自】【起】ではないので写さない。
 */

export interface ResonatorSourceEntry {
  /** この効果で除外したシグニの個体番号（2枚）。 */
  sources: string[];
  /** 《レゾネーター》が E1（レベル・パワー）を持っていたか。 */
  copyLevelPower: boolean;
  /** 《レゾネーター》が E2（色・限定条件・クラス・能力）を持っていたか。 */
  copyAbilities: boolean;
}

const baseNum = (id: string): string => id.split('#')[0];

/** 《レゾネーター》の【常】の宣言（STUB）を読む。出す処理が在庫へ写すときに使う。 */
export function resonatorCopyFlags(effects: readonly CardEffect[] | undefined): { copyLevelPower: boolean; copyAbilities: boolean } {
  const ids = new Set((effects ?? [])
    .filter(e => e.effectType === 'CONTINUOUS' && e.action.type === 'STUB')
    .map(e => (e.action as StubAction).id));
  return { copyLevelPower: ids.has('RESONATOR_COPY_LEVEL_POWER'), copyAbilities: ids.has('RESONATOR_COPY_ABILITIES') };
}

/** 場に居る《レゾネーター》について、いまも除外ゾーンに居る写し元を返す。 */
export function activeResonatorSources(state: PlayerState, inst: string): { entry: ResonatorSourceEntry; sources: string[] } | null {
  const entry = state.resonator_sources?.[inst];
  if (!entry) return null;
  const onField = fieldSigniStacks(state).some(stack => stack?.at(-1) === inst);
  if (!onField) return null;
  const excluded = new Set(state.excluded ?? []);
  const sources = entry.sources.filter(s => excluded.has(s));
  return sources.length > 0 ? { entry, sources } : null;
}

const joinUnique = (parts: string[], sep: string): string => [...new Set(parts.filter(p => p && p !== '-'))].join(sep);

/** 《レゾネーター》の個体番号に当てるカードデータ（写しが無ければ null）。 */
export function resonatorCardOverride(state: PlayerState, inst: string, cardMap: Map<string, CardData>): CardData | null {
  const act = activeResonatorSources(state, inst);
  if (!act) return null;
  const self = cardMap.get(inst) ?? cardMap.get(baseNum(inst));
  if (!self) return null;
  const srcCards = act.sources.map(s => cardMap.get(s) ?? cardMap.get(baseNum(s))).filter((c): c is CardData => !!c);
  if (srcCards.length === 0) return null;
  const out: CardData = { ...self };
  if (act.entry.copyLevelPower) {
    const maxOf = (k: 'Level' | 'Power') => Math.max(...srcCards.map(c => parseInt(c[k] ?? '', 10)).filter(Number.isFinite));
    const lv = maxOf('Level');
    const pw = maxOf('Power');
    if (Number.isFinite(lv)) out.Level = String(lv);
    if (Number.isFinite(pw)) out.Power = String(pw);
  }
  if (act.entry.copyAbilities) {
    // 色＝写し元の色を得る（色を得たカードは無色ではなくなる）。Color 列は連結形式（`赤緑`）。
    const colors = [...new Set(srcCards.flatMap(c => [...(c.Color ?? '')].filter(ch => '白赤青緑黒'.includes(ch))))];
    if (colors.length > 0) out.Color = colors.join('');
    // クラス＝印刷のクラスに足す（`/` 区切り）。⚠「精武：アーム/ウェポン」の頭は補って運ぶ（分けたあと並べ替わると別の頭が付く）。
    out.CardClass = joinUnique([self.CardClass ?? '', ...srcCards.map(c => c.CardClass ?? '')].flatMap(c => signiClassesOf(c)), '/');
    const restriction = joinUnique(srcCards.map(c => c.Restriction ?? ''), '');
    if (restriction) out.Restriction = restriction;
  }
  return out;
}

/** 《レゾネーター》が写し元から得る能力（【常】【自】【起】だけ）。 */
export function resonatorCopiedEffects(
  state: PlayerState, inst: string, baseEffectsMap: Map<string, CardEffect[]>,
): CardEffect[] {
  const act = activeResonatorSources(state, inst);
  if (!act || !act.entry.copyAbilities) return [];
  const out: CardEffect[] = [];
  for (const s of act.sources) {
    for (const e of baseEffectsMap.get(baseNum(s)) ?? []) {
      if (!['CONTINUOUS', 'AUTO', 'ACTIVATED'].includes(e.effectType)) continue;
      if (e.onPlayIcon) continue;                  // 【出】は【自】ではない
      if (/-BURST/.test(e.effectId)) continue;     // 【ライフバースト】
      out.push(e);
    }
  }
  return out;
}

/** トラッシュのシグニ2枚の組で「レベルの合計が `maxLevelSum` 以下・共通する色とクラスを持つ」ものか。 */
export function isResonatorPair(a: CardData, b: CardData, maxLevelSum = 6): boolean {
  if (!isSigniCard(a) || !isSigniCard(b)) return false;
  const lv = (c: CardData) => parseInt(c.Level ?? '', 10) || 0;
  if (lv(a) + lv(b) > maxLevelSum) return false;
  const colorsA = [...(a.Color ?? '')].filter(ch => '白赤青緑黒'.includes(ch));
  if (!colorsA.some(ch => (b.Color ?? '').includes(ch))) return false;
  const classesB = new Set(signiClassesOf(b.CardClass));
  return signiClassesOf(a.CardClass).some(c => classesB.has(c));
}

/** `first` と組になれるトラッシュのシグニ（`first` 未指定＝どれかと組になれるもの全部）。 */
export function resonatorPairCandidates(
  trash: readonly string[], cardMap: Map<string, CardData>, first?: string,
): string[] {
  const card = (id: string) => cardMap.get(id) ?? cardMap.get(baseNum(id));
  const out: string[] = [];
  const pool = trash.filter(id => isSigniCard(card(id)));
  for (const id of pool) {
    if (id === first) continue;
    const partners = first ? [first] : pool.filter(o => o !== id);
    if (partners.some(o => isResonatorPair(card(id)!, card(o)!))) out.push(id);
  }
  return out;
}
