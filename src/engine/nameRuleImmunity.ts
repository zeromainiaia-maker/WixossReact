import type { CardData, PlayerState } from '../types';
import type { CardEffect } from '../types/effects';
import { fieldSigniStacks } from './cheerZoneView';
import { collectEffectImmuneSigni } from './effectEngine';
import { resonatorCardOverride, resonatorCopiedEffects } from './resonator';
import { effectiveIdentityOverrides, type NameIdentityRule } from './nameIdentityRules';

/**
 * 🆕2026-12-23（公式FAQ `WXK03-002`）＝**いま場に出たカードを、変身の規則を当てた後の姿で見る材料**。
 * カード表・効果表は「出す前の盤面」から作られている＝場でだけ変わるカードは元の姿のまま載っている。
 * 🔴旧＝そのまま【出】を集めていたので、宣言された名前のシグニが《サーバント　ＺＥＲＯ》として場に出ても元の【出】が発動した
 *   （公式＝先に「なる」を適用してから、トリガーするかを見る）。
 * @param state 出した**後**の、出した側の盤面。変わらなければ渡された表をそのまま返す。
 */
export function arrivedIdentityMaps(p: {
  state: PlayerState; opponent: PlayerState; isOwnerTurn: boolean; placed: readonly string[];
  cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]>;
}): { cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]> } {
  const { state, cardMap, effectsMap } = p;
  const same = { cardMap, effectsMap };
  // 🆕2026-12-28＝**同じ解決の中で**裏返った（《UNKNOWN》→《UNKNOWN-CODE-RU-》）・写しを得た（《レゾネーター》）シグニも、
  //   表は「出す前の盤面」から作られている＝元の姿のまま。🔴旧＝置くゾーンが1つで選ばせないとき、裏面の【出】が発動しなかった。
  const resonators = p.placed.filter(n => state.resonator_sources?.[n]
    && resonatorCopiedEffects(state, n, effectsMap).some(e => !(effectsMap.get(n) ?? []).includes(e)));
  const flipped = p.placed.some(n => state.card_identity_overrides?.[n] && cardMap.get(n)?.CardNum !== state.card_identity_overrides[n]);
  if (!flipped && resonators.length === 0
    && !(state.name_identity_rules?.length || state.name_identity_rules_this_turn?.length)) return same;
  const overrides = effectiveIdentityOverrides(state, cardMap, nameRuleImmuneFn(p));
  const explicit = { ...(state.card_identity_overrides ?? {}), ...(state.card_identity_overrides_this_turn ?? {}) };
  const changed = p.placed.filter(n => overrides[n] && cardMap.get(overrides[n])
    && (overrides[n] !== explicit[n] || cardMap.get(n)?.CardNum !== overrides[n]));
  if (changed.length === 0 && resonators.length === 0) return same;
  // 写しは同じ種類の Map で作る（個体番号 → カード番号の引き当てを保つ）。
  const cards = new (cardMap.constructor as new (m: Map<string, CardData>) => Map<string, CardData>)(cardMap);
  const effects = new (effectsMap.constructor as new (m: Map<string, CardEffect[]>) => Map<string, CardEffect[]>)(effectsMap);
  for (const n of changed) {
    cards.set(n, cardMap.get(overrides[n])!);
    effects.set(n, effectsMap.get(overrides[n]) ?? []);
  }
  for (const n of resonators) {
    const card = resonatorCardOverride(state, n, cardMap);
    if (card) cards.set(n, card);
    effects.set(n, [...(effectsMap.get(n) ?? []), ...resonatorCopiedEffects(state, n, effectsMap)]);
  }
  return { cardMap: cards, effectsMap: effects };
}

/**
 * 🆕2026-12-23（公式FAQ `WXK03-002`）＝「宣言されたカード名のカードは《サーバント　ＺＥＲＯ》になる」を**受けないシグニ**の判定。
 * ① 「効果を受けない」シグニ（《不可解な誇超　コンテンポラ》・条件を満たした《極盾　アイアース》）は、後から場に出ても変わらない。
 * ② 「『効果を受けない』を**得る**」シグニ（レベル５以上の《幻獣　アカズキン》＝`gainedByOwnContinuous`）は順番で決まる＝
 *    規則より先に場に居れば変わらず、後から出たものは（得る前に）変わる。
 * ⚠場のシグニだけ（手札・デッキ等のカードは「効果を受けない」を持たない）。
 * ⚠`effectsMap` は**変身を当てる前の表**（変身後の表で見ると、変わったシグニは能力を持たない＝常に受ける側に倒れる）。
 */
export function nameRuleImmuneFn(p: {
  state: PlayerState; opponent: PlayerState; isOwnerTurn: boolean;
  cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]> | undefined;
}): ((instanceId: string, rule: NameIdentityRule) => boolean) | undefined {
  const { state, opponent, isOwnerTurn, cardMap, effectsMap } = p;
  if (!effectsMap || !(state.name_identity_rules?.length || state.name_identity_rules_this_turn?.length)) return undefined;
  const tops = fieldSigniStacks(state).map(s => s?.at(-1)).filter((n): n is string => !!n);
  const base = (n: string) => (n.includes('#') ? n.slice(0, n.indexOf('#')) : n);
  // 実効パワーの計算はこの判定を呼ぶ側（循環する）＝印刷パワーを渡す。
  const powers = new Map(tops.map(n => [n, parseInt((cardMap.get(n) ?? cardMap.get(base(n)))?.Power ?? '', 10) || 0]));
  const cache = new Map<string, Set<string>>();
  return (inst, rule) => {
    if (!rule.srcCardNum || !tops.includes(inst)) return false;
    const own = effectsMap.get(inst) ?? effectsMap.get(base(inst)) ?? [];
    const dropGained = !rule.onFieldBefore?.includes(inst) && own.some(e => e.gainedByOwnContinuous);
    const key = `${rule.srcCardNum}|${dropGained ? inst : ''}`;
    let set = cache.get(key);
    if (!set) {
      let em = effectsMap;
      if (dropGained) {
        // 素のカード番号でも引かれるので、この盤面のカードだけの写しに両方のキーで載せる。
        em = new Map(tops.map(n => [n, effectsMap.get(n) ?? effectsMap.get(base(n)) ?? []] as [string, CardEffect[]]));
        for (const n of [...state.field.lrig, ...opponent.field.lrig]) em.set(n, effectsMap.get(n) ?? effectsMap.get(base(n)) ?? []);
        em.set(inst, own.filter(e => !e.gainedByOwnContinuous));
      }
      set = collectEffectImmuneSigni(state, opponent, cardMap, em, isOwnerTurn, rule.srcType ?? 'ルリグ', rule.srcCardNum, undefined, powers);
      cache.set(key, set);
    }
    return set.has(inst);
  };
}
