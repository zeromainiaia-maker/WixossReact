import type { CardData, LifeCrashReplaceOptionState, PlayerState } from '../../../types';
import type { CardEffect } from '../../../types/effects';
import { isEffectDamagePreventedByOpp } from '../../../engine/effectEngine';
import { LRIG_BARRIER_CARD, SIGNI_BARRIER_CARD, countBarrierTokens, removeOneBarrierToken } from '../../../engine/execUtils';
import { hasActivePreventDamageWindow } from '../battleUtils';
import { consumeNextDamagePrevention, type DamageSourceContext } from './damagePrevention';
import {
  applyMillReplacement, applyPayCostReplacement, consumeLifeCrashReplacement, lifeCrashReplaceAskOptions, lifeCrashReplaceLog,
  lifeCrashReplaceOptionLabel, pickLifeCrashReplacement, viableLifeCrashReplacements,
  type LifeCrashReplaceContext,
} from './lifeCrashReplace';

/**
 * **効果によるダメージ（「対戦相手にダメージを与える」）の防御**（2026-12-21・RULES `R-93`）。
 *
 * 🔴旧＝アタックの2経路（`crashOneLife`／ルリグアタック）だけが防御を見ており、効果のダメージは
 *   【シグニバリア】【ルリグバリア】・「次にダメージを受ける場合、代わりに〜」・「このターン、ダメージを受けない」を
 *   **全部すり抜けた**（《轟中砲　ヘッケラ》`WX25-P1-054`・《コードアート　§Ｔ・Ａ・Ｐ§》系の約25効果）。
 * 🔑ダメージ源は**効果を持つカード**＝シグニなら【シグニバリア】、ルリグなら【ルリグバリア】。アーツ・スペル・キーはどちらにも当たらない。
 * ⚠「アタックによって」と書く置換（`byAttack`）には乗らない（`byEffect` で外す）。
 */

/** 効果を持つカードの種別から、ダメージ源を決める（アーツ・スペル・キー＝`undefined`）。 */
export function effectDamageSourceOf(card: CardData | undefined): 'lrig' | 'signi' | undefined {
  const type = card?.Type ?? '';
  if (/ルリグ/.test(type)) return 'lrig';
  return /シグニ|レゾナ/.test(type) ? 'signi' : undefined;
}

/** 置換 funnel に渡す文脈（問い・適用の両方で同じ値を使う）。 */
export function effectDamageReplaceContext(p: {
  sourceType: 'lrig' | 'signi' | undefined;
  cardMap: Map<string, CardData>;
  effectsMap: Map<string, CardEffect[]>;
}): LifeCrashReplaceContext {
  return { damageSource: p.sourceType, byEffect: true, cardMap: p.cardMap, effectsMap: p.effectsMap };
}

/** 受ける側の答えのうち、置換の宣言ではないもの（`LifeCrashReplaceOptionState.index`）＝バリア／「次にダメージを受ける場合、代わりにダメージを受けない」。 */
export const DEFENSE_BARRIER = -1;
export const DEFENSE_NEXT_PREVENTION = -2;

const barrierCardOf = (type: 'lrig' | 'signi' | undefined) =>
  type === 'signi' ? SIGNI_BARRIER_CARD : type === 'lrig' ? LRIG_BARRIER_CARD : undefined;

/**
 * 🆕2026-12-21（RULES `R-93`）＝**ダメージを防ぐ手段が複数あるとき、どれを使うかは受ける側が選ぶ**（バリア・「代わりにダメージを受けない」・置換）。
 * 空なら問わない（使える手段が1つ以下で、断れもしない）。アタックの2経路と効果のダメージが同じ口を通る。
 * 🔴旧＝順番が固定（バリア→「受けない」→置換）で、しかも先に置換だけを問うていた＝「手札を捨てる」を選んでもバリアが減った。
 */
export function damageDefenseAskOptions(
  state: PlayerState, source: DamageSourceContext | undefined, ctx: LifeCrashReplaceContext,
): LifeCrashReplaceOptionState[] {
  const base = lifeCrashReplaceAskOptions(state, ctx);
  if (ctx.notDamage) return base;
  if (hasActivePreventDamageWindow(state, 'ALL', source?.power, source?.level)) return [];
  const forced: LifeCrashReplaceOptionState[] = [];
  const barrier = barrierCardOf(source?.type);
  if (barrier && countBarrierTokens(state.field.free_zone, barrier) > 0) {
    forced.push({ index: DEFENSE_BARRIER, mandatory: true, label: `【${source?.type === 'signi' ? 'シグニ' : 'ルリグ'}バリア】を１つ消費してダメージを受けない` });
  }
  if (consumeNextDamagePrevention(state, source)) {
    forced.push({ index: DEFENSE_NEXT_PREVENTION, mandatory: true, label: '代わりにダメージを受けない（「次に」の効果を使う）' });
  }
  if (forced.length === 0) return base;
  // 強制の置換（「代わりにデッキの上から３枚トラッシュ」など）は `base` に出ないことがある＝ここで並べる。
  const listed = new Set(base.map(o => o.index));
  // 🆕ダメージを受けるかどうかが先＝防ぐ手段があれば「クラッシュされる場合」（`onCrash`）までは進まない（公式FAQ `WX25-P3-004`＝【シグニバリア】が先）。
  const viable = viableLifeCrashReplacements(state, ctx).filter(e => !e.repl.onCrash);
  const damageIdx = new Set(viable.map(e => e.index));
  const others = viable.filter(e => !listed.has(e.index)).map((e): LifeCrashReplaceOptionState => ({
    index: e.index, label: lifeCrashReplaceOptionLabel(e.repl), ...(e.repl.sourceCardNum ? { sourceCardNum: e.repl.sourceCardNum } : {}) }));
  const all = [...forced, ...[...base.filter(o => damageIdx.has(o.index)), ...others].map(o => ({ ...o, mandatory: true }))];
  return all.length > 1 ? all : [];
}

/** `replacedCards`＝「ライフクロス１枚が」の置換が止めた枚数（省略＝そのダメージ／クラッシュ全部を止めた）。 */
export interface DamageDefenseResult { state: PlayerState; log: string; crashOpponent?: number; replacedCards?: number }

/**
 * ダメージを防ぐ手段を1つ使う（`null`＝防げない＝ダメージが通る）。
 * `decision`＝受ける側の答え。無ければ従来の順（「受けない」期間 → バリア → 「次に受けない」 → 置換）。
 * ⚠ルリグの「ダメージを受けない」（`resolveLrigDamageShield`）と「置き換えられない」は呼び出し側が先に見る。
 */
export function resolveDamageDefense(p: {
  victim: PlayerState;
  source: DamageSourceContext | undefined;
  ctx: LifeCrashReplaceContext;
}): DamageDefenseResult | null {
  const { victim, source, ctx } = p;
  if (ctx.notDamage) return applyEffectCrashReplacement(victim, ctx);
  if (hasActivePreventDamageWindow(victim, 'ALL', source?.power, source?.level)) {
    return { state: victim, log: 'ダメージ無効（ダメージを受けない）' };
  }
  const want = ctx.decision?.option?.index;
  if (want !== undefined && want >= 0) {
    const chosen = applyEffectCrashReplacement(victim, ctx);
    if (chosen) return chosen;
  }
  const barrier = barrierCardOf(source?.type);
  if (want !== DEFENSE_NEXT_PREVENTION && barrier && countBarrierTokens(victim.field.free_zone, barrier) > 0) {
    const free_zone = removeOneBarrierToken(victim.field.free_zone, barrier);
    return {
      state: { ...victim, field: { ...victim.field, free_zone } },
      log: `${source?.type === 'signi' ? 'シグニ' : 'ルリグ'}バリア発動（残${countBarrierTokens(free_zone, barrier)}）ダメージ無効`,
    };
  }
  const prevented = consumeNextDamagePrevention(victim, source);
  if (prevented) return { state: prevented, log: 'ダメージ無効（代わりにダメージを受けない）' };
  return applyEffectCrashReplacement(victim, ctx);
}

/** 成立している置換を1つ適用する（`crashOpponent`＝代わりに対戦相手のライフクロスを割る枚数）。 */
export function applyEffectCrashReplacement(
  victim: PlayerState, ctx: LifeCrashReplaceContext,
): DamageDefenseResult | null {
  const picked = pickLifeCrashReplacement(victim, ctx);
  if (!picked) return null;
  if (picked.repl.kind === 'pay_cost') {
    const paid = ctx.cardMap
      ? applyPayCostReplacement(victim, picked.index, picked.repl, ctx.cardMap, picked.payIndex, picked.paidCards) : null;
    return paid ? { state: paid.state, log: lifeCrashReplaceLog(picked.repl, paid.paidJa) } : null;
  }
  if (picked.repl.kind === 'mill') {
    const times = picked.times ?? 1;
    const count = picked.repl.count * times;
    return { state: applyMillReplacement(victim, picked.index, count, picked.repl.sourceCardNum).state, log: lifeCrashReplaceLog({ ...picked.repl, count }),
      ...(picked.repl.perCard ? { replacedCards: times } : {}) };
  }
  return { state: consumeLifeCrashReplacement(victim, picked.index), log: lifeCrashReplaceLog(picked.repl), crashOpponent: picked.repl.count,
    ...(picked.repl.perCard ? { replacedCards: 1 } : {}) };
}

/** 「対戦相手の効果によってダメージを受けない」（期間つき＋【常】）。効果のダメージと【Ｓランサー】のダメージが読む。 */
export function oppEffectDamagePrevented(p: {
  victim: PlayerState; attacker: PlayerState; cardMap: Map<string, CardData>; effectsMap: Map<string, CardEffect[]>;
  isVictimTurn?: boolean;
}): boolean {
  return (p.victim.prevent_damage_windows ?? []).some(w => w.scope === 'OPP_EFFECT' && w.expires !== 'NEXT_TURN_START')
    || isEffectDamagePreventedByOpp({ defender: p.victim, attacker: p.attacker, cardMap: p.cardMap, effectsMap: p.effectsMap, isDefenderTurn: p.isVictimTurn });
}
